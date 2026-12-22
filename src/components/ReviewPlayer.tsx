import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { candidate } from '../domain/field';
import { formatDuration } from '../domain/format';
import { reviewGesture, validReviewStart, type ReviewStart, type SwipeAction } from '../domain/reviewGesture';
import type { Material } from '../domain/types';
import { colors, radius, space, typography } from '../theme/design';

const labels = {
  rejected: ['←', '淘汰', colors.danger],
  skip: ['↓', '跳过', colors.textSecondary],
  backup: ['→', '备选', colors.tagBlue],
  preferred: ['↑', '首选', colors.success],
} as const;

export type ReviewPosition = { ms: number; playing: boolean; failed: boolean };
export type ReviewPlayerHandle = { pauseAndSnapshot: () => ReviewPosition };

type Props = {
  material: Material;
  active: boolean;
  busy: boolean;
  preferred: boolean;
  handleRef: Ref<ReviewPlayerHandle>;
  restore?: ReviewPosition;
  submit: (action: SwipeAction | 'unreadable') => void;
};

function seekPlayer(player: VideoPlayer, ms: number) {
  player.currentTime = ms / 1000;
}

export function ReviewPlayer(props: Props) {
  const [attempt, retry] = useState(0);
  return <Playback key={attempt} {...props} restore={attempt ? undefined : props.restore} retry={() => retry(n => n + 1)} />;
}

function createGesture(blocked: boolean, submit: Props['submit'], size: { width: number; height: number }, setPreview: (action: SwipeAction | null) => void) {
  let start: ReviewStart | null = null;
  function cancel() {
    start = null;
    setPreview(null);
  }
  return PanResponder.create({
    onStartShouldSetPanResponder: ({ nativeEvent: e }) => !blocked && validReviewStart({
      ...size, x: e.locationX, y: e.locationY, fingers: e.touches.length,
    }),
    onPanResponderGrant: ({ nativeEvent: e }) => {
      start = { ...size, x: e.locationX, y: e.locationY, fingers: e.touches.length };
    },
    onPanResponderStart: (_, g) => { if (g.numberActiveTouches > 1) cancel(); },
    onPanResponderMove: (_, g) => {
      if (g.numberActiveTouches !== 1) return cancel();
      setPreview(reviewGesture(start, g.dx, g.dy));
    },
    onPanResponderRelease: (_, g) => {
      const action = reviewGesture(start, g.dx, g.dy);
      cancel();
      if (action && !blocked) submit(action);
    },
    onPanResponderTerminate: cancel,
  });
}

function silence(player: VideoPlayer) {
  player.muted = true;
  player.pause();
}

function playWithSound(player: VideoPlayer) {
  player.muted = false;
  player.play();
}

function Playback({ material, active, busy, preferred, handleRef, restore, submit, retry }: Props & { retry: () => void }) {
  const player = useVideoPlayer(material.uri, p => {
    p.loop = true;
    p.staysActiveInBackground = false;
    if (restore) {
      p.muted = true;
      p.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    }
    p.timeUpdateEventInterval = 0.1;
    p.bufferOptions = { preferredForwardBufferDuration: 8, maxBufferBytes: 33554432,
      prioritizeTimeOverSizeThreshold: false, minBufferForPlayback: 1 };
  });
  const [elapsed, setElapsed] = useState(restore?.ms ?? 0);
  const [paused, setPaused] = useState(!active || restore?.playing === false);
  const [error, setError] = useState(() => restore?.failed || player.status === 'error');
  const [restoring, setRestoring] = useState(!!restore && !restore.failed);
  const pending = useRef(restore?.failed ? undefined : restore?.ms);
  const leaving = useRef(false);
  const [preview, setPreview] = useState<SwipeAction | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const track = useRef(0);
  const duration = material.durationMs || player.duration * 1000 || 0;
  const failed = error || !candidate(material);
  const blocked = !active || busy || failed || restoring;
  const label = (action: SwipeAction) => action === 'preferred' && preferred ? '保留首选并继续' : labels[action][1];
  if (blocked && preview) setPreview(null);
  if (!active && !paused) setPaused(true);
  useImperativeHandle(handleRef, () => ({
    pauseAndSnapshot() {
      leaving.current = true;
      const ms = pending.current ?? Math.round(player.currentTime * 1000);
      const playing = active && !paused && !failed && (restoring || player.status !== 'readyToPlay' || player.playing);
      silence(player);
      return { ms: Number.isFinite(ms) ? Math.max(0,ms) : 0, playing, failed };
    },
  }), [active, failed, paused, player, restoring]);
  useLayoutEffect(() => () => silence(player), [player]);
  useEffect(() => {
    let live = true;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    function stopWaiting() {
      clearTimeout(deadline);
      clearInterval(poll);
    }
    function fail() {
      if (!live || leaving.current) return;
      live = false;
      stopWaiting();
      setError(true);
    }
    // Native seeks can finish after readyToPlay. Paused players may not emit timeUpdate.
    function checkPosition() {
      if (!live || leaving.current || pending.current === undefined || poll === undefined) return;
      const actual = player.currentTime * 1000;
      if (!Number.isFinite(actual) || Math.abs(actual - pending.current) > 100) return;
      stopWaiting();
      pending.current = undefined;
      setElapsed(actual);
      setRestoring(false);
    }
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      if (!live || leaving.current) return;
      if (pending.current !== undefined) checkPosition();
      else setElapsed(currentTime * 1000);
    });
    function update(state: VideoPlayer['status']) {
      if (!live || leaving.current) return;
      if (state === 'error') return fail();
      if (state !== 'readyToPlay' || pending.current === undefined || poll !== undefined) return;
      if (player.duration > 0) pending.current = Math.min(pending.current, Math.max(0,player.duration * 1000 - 1));
      poll = setInterval(checkPosition,50);
      seekPlayer(player,pending.current);
      checkPosition();
    }
    const status = player.addListener('statusChange', e => update(e.status));
    if (pending.current !== undefined) deadline = setTimeout(fail,10000);
    update(player.status);
    return () => {
      live = false;
      stopWaiting();
      time.remove();
      status.remove();
    };
  }, [player]);

  useEffect(() => {
    if (!blocked && !paused && !leaving.current) playWithSound(player);
    else silence(player);
  }, [blocked, paused, player]);

  const gesture = useMemo(() => createGesture(blocked, submit, size, setPreview), [blocked, submit, size]);

  function seek(x: number) {
    if (blocked || !track.current) return;
    const target = Math.max(0, Math.min(1, x / track.current)) * duration;
    seekPlayer(player, target);
    setElapsed(target);
  }

  if (failed) return <View style={styles.error}>
    <Text style={typography.sectionTitle}>无法播放这条素材</Text>
    <Text style={typography.body}>暂跳后可从汇总重新查看，原评级保留。</Text>
    {candidate(material) && <Pressable accessibilityRole="button" onPress={retry} disabled={busy} style={styles.control}>
      <Text style={typography.rowTitle}>重试</Text>
    </Pressable>}
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => submit('unreadable')} style={styles.control}>
      <Text style={{ color: colors.accent }}>暂跳</Text>
    </Pressable>
  </View>;

  return <>
    <View accessibilityLabel="初筛画面" style={styles.stage} onLayout={e => setSize(e.nativeEvent.layout)} {...gesture.panHandlers}>
      <VideoView pointerEvents="none" style={StyleSheet.absoluteFill} nativeControls={false} player={player} contentFit="contain" />
      {preview && <Text pointerEvents="none" style={[styles.badge, { color: labels[preview][2] }]}>
        {labels[preview][0]} {label(preview)}
      </Text>}
    </View>
    <View style={styles.row}>
      <Pressable accessibilityRole="button" accessibilityLabel={paused ? '继续播放' : '暂停播放'}
        style={styles.control} disabled={blocked} onPress={() => setPaused(!paused)}>
        <Text style={typography.rowTitle}>{paused ? '▶' : 'Ⅱ'}</Text>
      </Pressable>
      <Text style={typography.numeric}>{formatDuration(elapsed)}</Text>
      <View style={styles.seek} accessibilityLabel="播放进度"
        onLayout={e => { track.current = e.nativeEvent.layout.width; }}
        onStartShouldSetResponder={() => !blocked}
        onResponderGrant={e => seek(e.nativeEvent.locationX)}
        onResponderMove={e => seek(e.nativeEvent.locationX)}>
        <View style={styles.bar} pointerEvents="none">
          <View style={{ height: 4, backgroundColor: colors.accent,
            width: `${duration ? Math.min(100, elapsed * 100 / duration) : 0}%` }} />
        </View>
      </View>
      <Text style={typography.numeric}>{formatDuration(duration)}</Text>
    </View>
    <View style={styles.row}>
      {(Object.keys(labels) as SwipeAction[]).map(action => {
        const [icon, , color] = labels[action];
        const name = label(action);
        return <Pressable key={action} accessibilityRole="button" accessibilityLabel={name} disabled={blocked}
          style={({ pressed }) => [styles.action, action === 'preferred' && preferred && { flex: 1.7 },
            { opacity: pressed || blocked ? 0.5 : 1 }]}
          onPress={() => submit(action)}>
          <Text style={{ fontSize: 20, color }}>{icon}</Text>
          <Text style={[typography.rowTitle, { color, textAlign: 'center' }]}>{name}</Text>
        </Pressable>;
      })}
    </View>
  </>;
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' },
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.sm },
  control: { padding: space.md, minWidth: 44, alignItems: 'center' },
  badge: { ...typography.screenTitle, padding: space.xl, backgroundColor: colors.scrim, borderRadius: radius.md },
  seek: { flex: 1, height: 44, justifyContent: 'center' },
  bar: { backgroundColor: colors.border, height: 4, borderRadius: 2 },
  action: { flex: 1, alignItems: 'center', paddingVertical: space.sm, backgroundColor: colors.surface2, borderRadius: radius.md },
});
