import { useVideoPlayer, type VideoPlayer, type VideoSource } from 'expo-video';
import { useLayoutEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import type { Material, PkPosition } from '../../domain/types';

export type PkStatus = 'loading' | 'ready' | 'error';
type Callbacks = {
  onEnd: () => void;
  onInterrupt: () => void;
  onExhausted: (slot: PkPlayer) => void;
};
type State = PkPosition & {
  id: string | null;
  duration: number;
  status: PkStatus;
  playing: boolean;
  onFrame: () => void;
};

const start = { ms: 0, ended: false };
const empty: State = { ...start, id: null, duration: 0, status: 'loading', playing: false, onFrame: () => {} };
const millis = (s: number) => Number.isFinite(s) ? Math.max(0, Math.round(s * 1000)) : 0;
const uriOf = (s: VideoSource) => typeof s === 'string' ? s : typeof s === 'object' ? s?.uri : null;
const resourceError = /insufficient.resource|resource.busy|decoder.init|OMX_ErrorInsufficientResources|error_reclaimed|MediaCodec.*resource|no.available.video.decoder|cannot create.*decoder|decoder.*unavailable|AVFoundationErrorDomain.*-11839/i;

function setup(player: VideoPlayer) {
  player.loop = false;
  player.muted = true;
  player.staysActiveInBackground = false;
  player.timeUpdateEventInterval = 0.1;
  player.bufferOptions = {
    preferredForwardBufferDuration: 8, maxBufferBytes: 33_554_432,
    prioritizeTimeOverSizeThreshold: false, minBufferForPlayback: 1,
  };
}

/** 一条固定的原生解码通道。换源和清源共用队列，UI 只订阅当前代。 */
export class PkPlayer {
  state = empty;
  private listeners = new Set<() => void>();
  private generation = 0;
  private queue = Promise.resolve();
  private subscriptions: { remove(): void }[] = [];
  private deadline?: ReturnType<typeof setTimeout>;
  private interrupted?: ReturnType<typeof setTimeout>;
  private poll?: ReturnType<typeof setInterval>;
  private frame = false;
  private target?: number;
  private resume = false;

  private handlers!: Callbacks;
  private disposed = false;
  constructor(readonly player: VideoPlayer) {}
  attach(callbacks: Callbacks) {
    this.disposed = false;
    this.handlers = callbacks;
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };

  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(fn => fn());
  }

  snapshot(): PkPosition {
    const { ms, ended, status, duration } = this.state;
    if (ended || status !== 'ready') return { ms, ended };
    const current = millis(this.player.currentTime);
    return { ms: duration ? Math.min(current, duration - 1) : current, ended };
  }

  private detach() {
    ++this.generation;
    this.subscriptions.forEach(sub => sub.remove());
    this.subscriptions = [];
    clearInterval(this.poll);
    clearTimeout(this.deadline);
    clearTimeout(this.interrupted);
    this.target = undefined;
    this.frame = false;
    this.resume = false;
    this.player.muted = true;
    this.player.pause();
  }

  dispose() {
    this.detach();
    this.disposed = true;
    this.state = empty;
  }

  clear() {
    this.detach();
    this.update(empty);
    this.queue = this.queue.then(() => {
      if (!this.disposed) return this.player.replaceAsync(null);
    }).catch(() => {});
    return this.queue;
  }

  bind(material: Material, position: PkPosition = start, retry = false): Promise<void> {
    this.detach();
    const gen = this.generation;
    const current = () => this.generation === gen;
    let started = false, loaded = false, canPlay = false, replaced = false, located = false;
    const locate = () => {
      if (!current() || !loaded || !canPlay || !replaced || located) return;
      if (position.ended && !this.state.duration) return;
      located = true;
      this.locate(position);
    };
    const fail = (error: unknown) => {
      if (!current()) return;
      const saved = this.snapshot();
      if (resourceError.test(String(error)) && !retry) {
        void this.clear();
        void this.bind(material, saved, true);
        return;
      }
      this.fail();
      if (resourceError.test(String(error))) this.handlers.onExhausted(this);
    };
    this.update({ ...empty, ...position, duration: material.durationMs, id: material.id, onFrame: () => {
      if (!current() || !started) return;
      this.frame = true;
      this.checkPosition();
    } });
    this.watch();
    this.queue = this.queue.then(async () => {
      if (!current()) return;
      const p = this.player;
      this.subscriptions = [
        p.addListener('sourceLoad', e => {
          if (!current() || uriOf(e.videoSource) !== material.uri) return;
          loaded = true;
          this.update({ duration: millis(e.duration) || millis(p.duration) || material.durationMs });
          locate();
        }),
        p.addListener('statusChange', e => {
          if (!current()) return;
          if (e.status === 'error') return fail(e.error?.message);
          if (e.status !== 'readyToPlay') return;
          canPlay = true;
          // expo-video web 只有 canplay，没有原生 sourceLoad 事件。
          if (Platform.OS === 'web') loaded = true;
          if (!this.state.duration && p.duration) this.update({ duration: millis(p.duration) });
          locate();
        }),
        p.addListener('timeUpdate', () => {
          if (!current()) return;
          if (this.target != null) this.checkPosition();
          else if (this.state.playing) this.update(this.snapshot());
        }),
        p.addListener('playToEnd', () => {
          if (!current() || !this.state.playing) return;
          this.pause();
          this.update({ ended: true, ms: Math.max(0, this.state.duration - 1) });
          this.handlers.onEnd();
        }),
        p.addListener('playingChange', ({ isPlaying }) => {
          if (!current()) return;
          clearTimeout(this.interrupted);
          if (isPlaying && !this.state.playing) p.pause();
          if (isPlaying || !this.state.playing) return;
          // 自然结束可能先发 playingChange(false)，再发 playToEnd。
          this.interrupted = setTimeout(() => {
            if (current() && this.state.playing && !p.playing) this.handlers.onInterrupt();
          }, 100);
        }),
      ];
      started = true;
      await p.replaceAsync(material.uri);
      if (!current()) return;
      replaced = true;
      p.pause();
      canPlay ||= p.status === 'readyToPlay';
      locate();
    }).catch(fail);
    return this.queue;
  }

  private watch() {
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => this.fail(), 10000);
  }

  private fail() {
    const saved = this.snapshot();
    this.detach();
    this.update({ ...saved, status: 'error', playing: false });
  }

  private checkPosition() {
    if (this.target == null || !this.frame) return;
    const actual = this.player.currentTime;
    if (!Number.isFinite(actual) || Math.abs(millis(actual) - this.target) > 100) return;
    clearTimeout(this.deadline);
    clearInterval(this.poll);
    this.target = undefined;
    this.update({ status: 'ready' });
    if (this.resume) this.play();
  }

  private locate({ ms, ended }: PkPosition) {
    const last = this.state.duration ? this.state.duration - 1 : Infinity;
    this.target = ended ? last : Math.max(0, Math.min(last, ms));
    this.update({ ms: this.target, ended, status: 'loading' });
    clearInterval(this.poll);
    this.watch();
    this.poll = setInterval(() => this.checkPosition(), 50);
    this.player.currentTime = this.target / 1000;
    this.checkPosition();
  }

  seekTo(ms: number, ended = false) {
    this.pause();
    this.locate({ ms, ended });
  }

  play() {
    if (this.state.status !== 'ready') return;
    if (this.state.ended) {
      this.resume = true;
      this.locate(start);
      return;
    }
    this.resume = false;
    this.update({ playing: true });
    this.player.play();
  }

  pause() {
    this.resume = false;
    clearTimeout(this.interrupted);
    if (this.state.playing) this.update({ ...this.snapshot(), playing: false });
    this.player.pause();
  }

  setMuted(muted: boolean) {
    this.player.muted = muted;
  }
}

export function usePkPlayer(callbacks: Callbacks) {
  const player = useVideoPlayer(null, setup);
  const slot = useMemo(() => new PkPlayer(player), [player]);
  useLayoutEffect(() => { slot.attach(callbacks); });
  useLayoutEffect(() => () => slot.dispose(), [slot]);
  return slot;
}
