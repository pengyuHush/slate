import { VideoView } from 'expo-video';
import { useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatClipTime } from '../../domain/format';
import type { Material } from '../../domain/types';
import { colors, radius, space, typography } from '../../theme/design';
import { takeName } from './PkResult';
import type { PkPlayer } from './usePkPlayer';

type Props = {
  slot: PkPlayer;
  material: Material;
  upper: boolean;
  label: string;
  disabled: boolean;
  expanded: boolean;
  audible: boolean;
  onToggle: () => void;
  onAudio: () => void;
  onExpand: () => void;
  onRetry: () => void;
  onSingle?: () => void;
  onSeek: (ms: number) => void;
};

const clock = (ms: number) => formatClipTime(ms).slice(0, -2);

function SeekBar({ title, duration, ms, disabled, onSeek, slot }: Pick<Props, 'onSeek' | 'disabled' | 'slot'> & {
  title: string; duration: number; ms: number;
}) {
  const [width, setWidth] = useState(0);
  const [preview, setPreview] = useState<number>();
  const position = preview ?? ms;
  const value = (x: number) => Math.max(0, Math.min(duration - 1, Math.round(x / width * duration)));
  const gesture = PanResponder.create({
    onStartShouldSetPanResponder: () => !disabled && duration > 0,
    onPanResponderGrant: e => {
      if (!width) return;
      slot.pause();
      setPreview(value(e.nativeEvent.locationX));
    },
    onPanResponderMove: e => { if (width) setPreview(value(e.nativeEvent.locationX)); },
    onPanResponderRelease: e => {
      setPreview(undefined);
      if (!disabled && width) onSeek(value(e.nativeEvent.locationX));
    },
    onPanResponderTerminate: () => setPreview(undefined),
    onPanResponderTerminationRequest: () => false,
  });
  return <View style={styles.time}>
    <Text maxFontSizeMultiplier={1.3} style={[styles.numeric, styles.current]}>{clock(position)}</Text>
    <View accessible accessibilityRole="adjustable" accessibilityLabel={title + '进度'}
      accessibilityValue={{ min: 0, max: duration, now: position, text: clock(position) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        if (!disabled) onSeek(Math.max(0, Math.min(duration - 1, ms + (nativeEvent.actionName === 'increment' ? 100 : -100))));
      }}
      style={styles.track} onLayout={e => setWidth(e.nativeEvent.layout.width)}
      {...gesture.panHandlers}>
      <View pointerEvents="none" style={styles.rail}>
        <View style={[styles.fill, { width: duration ? `${Math.min(100, 100 * position / duration)}%` : '0%' }]}>
          <View style={styles.thumb} />
        </View>
      </View>
    </View>
    <Text maxFontSizeMultiplier={1.3} style={styles.numeric}>{clock(duration)}</Text>
  </View>;
}

export function PkCard({ slot, material, upper, label, audible, disabled, expanded,
  onToggle, onAudio, onRetry, onSingle, onExpand, onSeek }: Props) {
  const state = useSyncExternalStore(slot.subscribe, () => slot.state);
  const same = state.id === material.id;
  const status = same ? state.status : 'loading';
  const locked = disabled || status !== 'ready';
  const title = (upper ? '上方' : '下方') + takeName(material.takeNo);
  const duration = same ? state.duration : material.durationMs;
  const action = state.ended ? '重播' : state.playing ? '暂停' : '播放';
  const zoom = expanded ? '收起' : '放大';
  return <View style={styles.card}>
    <View style={styles.header}>
      <Text style={typography.rowTitle}>{takeName(material.takeNo)}</Text>
      <Text style={[styles.label, upper && styles.highlight, label.startsWith('★') && styles.star]}
        numberOfLines={1}>{label}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={title + zoom} disabled={disabled} onPress={onExpand}
        style={({ pressed }) => [styles.zoom, pressed && styles.dim]}>
        <Text style={typography.microStrong}>{zoom}</Text>
      </Pressable>
    </View>
    <View style={styles.picture}>
      <VideoView player={slot.player} nativeControls={false} contentFit="contain" surfaceType="textureView"
        onFirstFrameRender={state.onFrame} style={StyleSheet.absoluteFill} pointerEvents="none" />
      {status !== 'ready' && <View style={styles.cover}>
        {status === 'error' ? <>
          <Text style={typography.caption}>暂时无法播放</Text>
          <View style={styles.actions}>
            <Pressable accessibilityRole="button" accessibilityLabel={title + '重试'}
              disabled={disabled} style={styles.retry} onPress={onRetry}>
              <Text style={styles.highlight}>重试</Text>
            </Pressable>
            {onSingle && <Pressable accessibilityRole="button" accessibilityLabel={title + '单路查看'}
              disabled={disabled} style={styles.retry} onPress={onSingle}>
              <Text style={styles.highlight}>单路查看</Text>
            </Pressable>}
          </View>
        </> : <ActivityIndicator color={colors.textSecondary} accessibilityLabel={title + '加载中'} />}
      </View>}
    </View>
    <View style={styles.toolbar}>
      <Pressable accessibilityRole="button" accessibilityLabel={title + action} onPress={onToggle}
        disabled={locked} style={({ pressed }) => [styles.control, (locked || pressed) && styles.dim]}>
        <Text style={styles.play}>{state.ended ? '↻' : state.playing ? 'Ⅱ' : '▶'}</Text>
      </Pressable>
      <SeekBar key={material.id} title={title} slot={slot} duration={duration} ms={same ? state.ms : 0}
        disabled={locked} onSeek={onSeek} />
      <Pressable accessibilityRole="button" accessibilityLabel={title + (audible ? '静音' : '收听')}
        disabled={locked} onPress={onAudio} style={({ pressed }) => [styles.sound, (locked || pressed) && styles.dim]}>
        <View style={styles.level}>
          {[6, 13, 9].map(h => <View key={h} style={[styles.line, audible ? { height: h } : styles.quiet]} />)}
        </View>
        <Text style={[typography.caption, audible && styles.highlight]}>{audible ? '声音' : '静音'}</Text>
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { flex: 1, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: space.md, gap: space.sm },
  label: { ...typography.caption, flex: 1 },
  highlight: { ...typography.microStrong, color: colors.accent },
  star: { color: colors.tagAmber },
  zoom: { minWidth: 56, height: 36, paddingHorizontal: space.md, alignItems: 'center', justifyContent: 'center' },
  picture: { flex: 1, backgroundColor: '#000' },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: '#070708', alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', gap: space.md },
  retry: { minHeight:44, justifyContent:'center', paddingHorizontal:space.md },
  toolbar: { flexDirection: 'row', alignItems: 'center' },
  control: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  play: { ...typography.sectionTitle, color: colors.textPrimary },
  time: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  numeric: { ...typography.numeric, fontSize: 11, fontVariant: ['tabular-nums'] },
  current: { color: colors.textPrimary },
  track: { flex: 1, height: 44, justifyContent: 'center' },
  rail: { backgroundColor: '#3E3E46', height: 3, borderRadius: 2 },
  fill: { backgroundColor: colors.accent, height: 3, borderRadius: 2, justifyContent: 'center' },
  thumb: { position: 'absolute', right: -5, width: 10, height: 10, borderRadius: 5, backgroundColor: colors.white },
  sound: { flexDirection: 'row', height: 44, minWidth: 62, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  level: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  line: { backgroundColor: colors.accent, width: 2, borderRadius: 1 },
  quiet: { backgroundColor: colors.textSecondary, height: 3 },
  dim: { opacity: 0.45 },
});
