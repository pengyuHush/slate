import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Material, PkPosition } from '../../domain/types';
import { colors, radius, space, typography } from '../../theme/design';
import { PkCard } from './PkCard';
import { takeName } from './PkResult';
import { usePkPlayback } from './usePkPlayback';
import type { PkStatus } from './usePkPlayer';

type Pair = { top: Material; bottom: Material | null };
type Positions = (PkPosition & { id: string })[];
export type PkStageStatus = { top: PkStatus; bottom: PkStatus; expanded: boolean };
export type PkTransitionKind = 'keep' | 'promote' | 'skip' | 'undoKeep' | 'undoPromote' | 'undoSkip';
export type PkStageHandle = {
  snapshot(): Positions;
  pause(): void;
  clear(): Promise<void>;
  collapse(): void;
  transition(kind: PkTransitionKind, next: Pair): Promise<void>;
};
export type PkStageProps = Pair & {
  topLabel: string;
  bottomLabel: string;
  positions: Positions;
  active: boolean;
  busy: boolean;
  muted: boolean;
  autoPlayBottom: boolean;
  result: ReactNode;
  onMute: (muted: boolean) => void;
  onCheckpoint: () => void;
  onStatus: (status: PkStageStatus) => void;
  onInterrupt: () => void;
};

type Move = {
  kind: PkTransitionKind;
  next: Pair;
  flipped: boolean;
  captured: Positions;
  entered: boolean;
};

const motion = (row: number) => ({
  x: new Animated.Value(0), row: new Animated.Value(row), opacity: new Animated.Value(1),
});
const slide = (v: Animated.Value, toValue: number, duration: number) => Animated.timing(v, {
  toValue, duration, easing: Easing.inOut(Easing.cubic), useNativeDriver: true,
});

export const PkStage = forwardRef<PkStageHandle, PkStageProps>(function PkStage(props, ref) {
  const [{ width, height }, measure] = useState({ width: 0, height: 0 });
  const [tracks] = useState(() => [motion(0), motion(1)]);
  const [reversed, reverse] = useState(false);
  const [move, setMove] = useState<Move>();
  const cancel = useRef<(() => void) | undefined>(undefined);
  const reduced = useRef(false);
  const accepted = move && props.top.id === move.next.top.id && props.bottom?.id === move.next.bottom?.id;
  const preview = !!(props.busy && move?.entered);
  const flipped = move?.entered && (preview || accepted) ? move.flipped : reversed;
  const rollback = !!(move?.entered && !props.busy && !accepted);
  const restore = rollback || !!(move?.entered && !props.busy && move.kind.startsWith('undo'));
  const stage = preview ? { ...props, ...move.next, autoPlayBottom: false } :
    rollback ? { ...props, positions: move.captured } : props;
  const playback = usePkPlayback(stage, flipped, restore);
  const { top, bottom } = stage;
  const focus = playback.expandedId ?? (bottom ? playback.singleId : undefined);
  const expanded = !!playback.expandedId;
  const cardHeight = Math.max(0, (height - space.sm) / 2);
  const distance = cardHeight + space.sm;
  const blocked = !props.active || props.busy || !!move;

  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled()?.then(value => { if (live) reduced.current = value; });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', v => { reduced.current = v; });
    return () => { live = false; sub?.remove(); };
  }, []);
  useLayoutEffect(() => () => cancel.current?.(), []);
  useLayoutEffect(() => {
    if (!props.active) cancel.current?.();
  }, [props.active]);
  useLayoutEffect(() => {
    // 旧组合一直保留到宿主完成落盘。失败时无须反写数据库，直接回到原槽。
    if (!move?.entered || props.busy) return;
    tracks.forEach((track, index) => {
      track.x.setValue(0);
      track.row.setValue(Number(index !== Number(flipped)));
      track.opacity.setValue(1);
    });
    reverse(flipped);
    setMove(undefined);
  }, [flipped, move, props.busy, tracks]);

  async function transition(kind: PkTransitionKind, next: Pair) {
    if (cancel.current || move) return;
    playback.pause();
    const undo = kind.startsWith('undo');
    const promote = kind === 'promote' || kind === 'undoPromote';
    const exitUpper = kind === 'promote';
    const outgoing = tracks[Number(exitUpper === flipped)];
    const kept = tracks[Number(exitUpper !== flipped)];
    const fade = reduced.current || !!playback.singleId;
    const direction = undo ? 1 : -1;
    const change = { kind, next, flipped: flipped !== promote, entered: false, captured: playback.snapshot() };
    setMove(change);
    let stopped = false;
    let finish: (() => void) | undefined;
    let animation: Animated.CompositeAnimation;
    cancel.current = () => {
      stopped = true;
      animation?.stop();
      finish?.();
    };
    function run(...parts: Animated.CompositeAnimation[]) {
      return new Promise<void>(resolve => {
        finish = resolve;
        animation = Animated.parallel(parts);
        animation.start(() => resolve());
      });
    }
    const shift = fade ? 0 : direction * (width + space.md);
    const leaveMs = fade ? 80 : undo && promote ? 135 : 210;
    const enterMs = fade ? 100 : undo ? promote ? 155 : 270 : promote ? 210 : 260;
    await run(slide(outgoing.x, shift, leaveMs), slide(outgoing.opacity, 0, leaveMs),
      ...(promote && fade ? [slide(kept.opacity, 0, leaveMs)] : []));
    if (!stopped && promote && !fade) await run(slide(kept.row, undo ? 1 : 0, undo ? 190 : 240));
    if (!stopped) {
      outgoing.row.setValue(kind === 'undoPromote' ? 0 : 1);
      outgoing.x.setValue(-shift);
      if (promote && fade) kept.row.setValue(undo ? 1 : 0);
      setMove({ ...change, entered: true });
      await run(slide(outgoing.x, 0, enterMs), slide(outgoing.opacity, 1, enterMs),
        ...(promote && fade ? [slide(kept.opacity, 1, enterMs)] : []));
    }
    if (stopped) setMove({ ...change, entered: true });
    cancel.current = undefined;
  }

  useImperativeHandle(ref, () => ({
    snapshot: () => move?.captured ?? playback.snapshot(),
    pause: playback.pause,
    clear: playback.clear,
    collapse: () => { if (expanded) playback.toggleView(); },
    transition,
  }));

  const other = focus && bottom ? (focus === top.id ? bottom : top) : null;
  const switchLabel = other && (other === top ? '上方' : '下方') + takeName(other.takeNo);
  return <View style={styles.stage}>
    {other && <View style={styles.switcher}>
      <Text style={typography.caption}>{playback.singleId ? '单路查看' : '放大查看'}</Text>
      <Pressable accessibilityRole="button" disabled={blocked} accessibilityLabel={'切换到' + switchLabel}
        style={styles.switch} onPress={() => playback.toggleView(other.id)}>
        <Text style={typography.bodyStrong}>切换到{switchLabel}</Text>
      </Pressable>
    </View>}
    <View style={styles.stage} onLayout={e => {
      const layout = e.nativeEvent.layout;
      measure({ width: layout.width, height: layout.height });
    }}>
      {tracks.map((track, index) => {
        const upper = playback.singleId ? top.id === playback.singleId : index === Number(flipped);
        const material = upper ? top : bottom;
        if (!material || (playback.singleId && index === 1)) return null;
        const slot = index === 0 ? playback.a : playback.b;
        const hidden = !!focus && material.id !== focus;
        let label = upper ? props.topLabel : props.bottomLabel;
        if (move && !move.entered) {
          if (move.kind === 'promote') label = upper ? '退出本轮' : '↑ 晋级';
          else if (move.kind === 'undoPromote' && upper) label = '↓ 回到下方';
          else if (!upper) label = move.kind === 'skip' ? '暂跳' : '退出本轮';
        } else if (preview) {
          label = upper ? move.kind === 'promote' ? '暂时领先' :
            move.kind === 'undoPromote' ? '回到上一轮' : props.topLabel : '候选';
        }
        return <Animated.View key={index} pointerEvents={hidden || blocked ? 'none' : 'auto'}
          importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={hidden}
          style={[styles.card, {
            height: focus ? '100%' : cardHeight,
            opacity: hidden ? 0 : track.opacity,
            transform: [{ translateX: track.x }, { translateY: focus || playback.singleId ? 0 : Animated.multiply(track.row, distance) }],
          }]}>
          <PkCard slot={slot} material={material} label={label} upper={upper} expanded={expanded}
            disabled={blocked || hidden} onExpand={() => playback.toggleView(expanded ? undefined : material.id)}
            {...playback.controls(slot, material)} />
        </Animated.View>;
      })}
      {!bottom && !focus && <View style={[styles.result, { height: cardHeight }]}>{props.result}</View>}
    </View>
  </View>;
});

const styles = StyleSheet.create({
  stage: { flex: 1, overflow: 'hidden' },
  card: { position: 'absolute', top: 0, left: 0, right: 0 },
  result: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  switcher: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: space.sm },
  switch: { backgroundColor: colors.surface2, paddingHorizontal: space.md, borderRadius: radius.pill,
    height: 44, justifyContent: 'center' },
});
