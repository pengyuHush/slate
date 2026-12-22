import { jest } from '@jest/globals';
import { act } from '@testing-library/react-native';
import { useLayoutEffect, useState } from 'react';
import type { Material } from '../../domain/types';

type Event = 'sourceChange' | 'sourceLoad' | 'statusChange' | 'playingChange' | 'timeUpdate' | 'playToEnd';
type Listener = (payload: unknown) => void;

export const pkPlayers: TestPlayer[] = [];

export function resetPkPlayers() {
  pkPlayers.length = 0;
}

export function take(n: number, durationMs = 20000): Material {
  const id = 'take-' + n;
  return {
    id, uri: 'file:///' + id + '.mp4', requestId: id, takeNo: n, shotId: 's',
    thumbUri: null, durationMs, sizeBytes: 1234, rating: 'pending', reviewed: false,
    availability: 'present', createdAt: n,
  };
}

/** 由测试控制原生播放器的异步完成顺序，允许重放已取消的监听。 */
export class TestPlayer {
  uri: string | null;
  muted = false;
  loop = false;
  playing = false;
  status = 'idle';
  currentTime = 0;
  duration = 0;
  released = false;
  frame?: () => void;
  private events = new Map<Event, Set<Listener>>();

  constructor(uri: string | null) { this.uri = uri; }

  setFrame(fn?: () => void) { this.frame = fn; }

  addListener(name: Event, fn: Listener) {
    const listeners = this.events.get(name) ?? new Set<Listener>();
    listeners.add(fn);
    this.events.set(name, listeners);
    return { remove: () => listeners.delete(fn) };
  }

  capture(name: Event) {
    const listeners = [...(this.events.get(name) ?? [])];
    return (data?: unknown) => listeners.forEach(fn => fn(data));
  }

  replaceAsync = jest.fn(async (uri: string | null) => {
    this.uri = uri;
    this.duration = this.currentTime = 0;
    this.status = uri ? 'loading' : 'idle';
    this.capture('sourceChange')({ source: uri && { uri } });
  });

  play = jest.fn(() => this.setPlaying(true));
  pause = jest.fn(() => this.setPlaying(false));

  setPlaying(isPlaying: boolean) {
    if (isPlaying === this.playing) return;
    this.playing = isPlaying;
    this.capture('playingChange')({ isPlaying });
  }

  setStatus(status: string, message?: string) {
    this.status = status;
    this.capture('statusChange')({ status, error: message ? { message } : undefined });
  }

  load(duration = 20) {
    this.duration = duration;
    this.capture('sourceLoad')({ videoSource: { uri: this.uri }, duration });
  }

  ready(duration = 20) {
    this.load(duration);
    this.setStatus('readyToPlay');
    this.frame?.();
  }

  tick(currentTime: number) {
    this.currentTime = currentTime;
    this.capture('timeUpdate')({ currentTime });
  }

  end() {
    this.tick(this.duration);
    this.setPlaying(false);
    this.capture('playToEnd')();
    this.setStatus('idle');
  }
}

export function useVideoPlayer(uri: string | null, setup?: (player: TestPlayer) => void) {
  const [player] = useState(() => {
    const instance = new TestPlayer(uri);
    setup?.(instance);
    pkPlayers.push(instance);
    return instance;
  });
  useLayoutEffect(() => () => { player.released = true; }, [player]);
  return player;
}

export function VideoView({ player, onFirstFrameRender }: { player: TestPlayer; onFirstFrameRender?: () => void }) {
  useLayoutEffect(() => {
    player.setFrame(onFirstFrameRender);
    return () => player.setFrame();
  }, [player, onFirstFrameRender]);
  return null;
}

export async function readyPkPlayers() {
  // 上路完成后才允许下路进入换源队列。
  for (let i = 0; i < 3; ++i) {
    await act(async () => {
      for (const player of pkPlayers) {
        if (player.released || !player.uri || !player.frame) continue;
        if (player.status === 'loading') player.ready();
        else if (player.status === 'readyToPlay') player.frame();
      }
    });
  }
}
