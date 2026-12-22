import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../domain/format';
import type { ExtraTake } from '../domain/types';
import { colors, radius, space, typography } from '../theme/design';

type Props = { take: ExtraTake; active: boolean; autoPlay?: boolean };

function seekPlayer(player: VideoPlayer, ms: number) {
  player.currentTime = ms / 1000;
}

/** 续拍期间保留同一实例和进度。仅换原片或主动重试时创建新播放器。 */
export function ExtraPlayback(props: Props) {
  const [attempt, retry] = useState(0);
  return <Playback key={props.take.id + ':' + attempt} {...props} retry={() => retry(n => n + 1)} />;
}

function Playback({ take, active, autoPlay = true, retry }: Props & { retry: () => void }) {
  const player = useVideoPlayer(take.uri, p => {
    p.loop = true;
    p.timeUpdateEventInterval = 0.1;
    p.bufferOptions = { preferredForwardBufferDuration: 8, maxBufferBytes: 33554432,
      prioritizeTimeOverSizeThreshold: false, minBufferForPlayback: 1 };
  });
  const [paused, setPaused] = useState(!active || !autoPlay);
  const [elapsed, setElapsed] = useState(0);
  const [failed, setFailed] = useState(() => player.status === 'error');
  const track = useRef(0);
  const duration = take.durationMs || player.duration * 1000 || 0;
  if (!active && !paused) setPaused(true);

  // 在容器的打开相机 effect 之前暂停，避免失焦后和原生相机争夺音频。
  const playing = active && !paused && !failed;
  useLayoutEffect(() => {
    let live = true;
    if (playing) player.play();
    else player.pause();
    const subscription = player.addListener('playingChange', ({ isPlaying }) => {
      if (live && isPlaying && !playing) player.pause();
    });
    return () => {
      live = false;
      subscription.remove();
      if (playing) player.pause();
    };
  }, [playing, player]);

  useEffect(() => {
    let live = true;
    const time = player.addListener('timeUpdate', ({ currentTime }) => {
      if (live) setElapsed(currentTime * 1000);
    });
    const status = player.addListener('statusChange', e => {
      if (live && e.status === 'error') setFailed(true);
    });
    if (player.status === 'error') queueMicrotask(() => { if (live) setFailed(true); });
    return () => {
      live = false;
      time.remove();
      status.remove();
    };
  }, [player]);

  function seek(x: number) {
    if (!active || !track.current) return;
    const ms = Math.max(0, Math.min(1, x / track.current)) * duration;
    seekPlayer(player, ms);
    setElapsed(ms);
  }

  if (failed) return <View style={styles.stage}>
    <Text style={typography.sectionTitle}>无法播放这条加拍</Text>
    <Pressable accessibilityRole="button" onPress={retry} disabled={!active} style={styles.retry}>
      <Text style={typography.rowTitle}>重试播放</Text>
    </Pressable>
  </View>;

  return <>
    <View style={styles.stage}>
      <VideoView player={player} pointerEvents="none" style={StyleSheet.absoluteFill} nativeControls={false} contentFit="contain" />
    </View>
    <View style={styles.controls}>
      <Pressable accessibilityRole="button" accessibilityLabel={paused ? '继续播放' : '暂停播放'}
        disabled={!active} onPress={() => setPaused(!paused)} style={styles.button}>
        <Text style={typography.rowTitle}>{paused ? '▶' : 'Ⅱ'}</Text>
      </Pressable>
      <Text style={typography.numeric}>{formatDuration(elapsed)}</Text>
      <View style={styles.seek} accessibilityLabel="播放进度"
        onLayout={e => { track.current = e.nativeEvent.layout.width; }}
        onStartShouldSetResponder={() => active}
        onResponderGrant={e => seek(e.nativeEvent.locationX)}
        onResponderMove={e => seek(e.nativeEvent.locationX)}>
        <View style={styles.bar} pointerEvents="none">
          <View style={{ height: 4, backgroundColor: colors.accent,
            width: `${duration ? Math.min(100, elapsed * 100 / duration) : 0}%` }} />
        </View>
      </View>
      <Text style={typography.numeric}>{formatDuration(duration)}</Text>
    </View>
  </>;
}

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', gap: space.lg },
  retry: { padding: space.md, borderRadius: radius.md, backgroundColor: colors.surface2 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  button: { padding: space.md, minWidth: 44, alignItems: 'center' },
  seek: { flex: 1, height: 44, justifyContent: 'center' },
  bar: { backgroundColor: colors.border, height: 4, borderRadius: 2 },
});
