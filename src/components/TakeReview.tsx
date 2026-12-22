import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Material } from '../domain/types';
import { colors, radius, space } from '../theme/design';
import { LoopVideo, type LoopVideoHandle } from './LoopVideo';

export type TakeAction = 'reject' | 'backup' | 'pass' | 'confirm';
interface Props {
  material: Material;
  title: string;
  active: boolean;
  justRecorded: boolean;
  retake: boolean;
  wrap: boolean;
  last: boolean;
  busy: boolean;
  onClose: () => void;
  onExit: () => void;
  onUndo?: () => void;
  onDecision?: (action: TakeAction) => void;
}

const labels = { pending: '待筛选', backup: '备选', rejected: '淘汰', preferred: '首选' };

export function TakeReview({ material, title, active, justRecorded, retake, wrap, last, busy,
  onClose, onExit, onUndo, onDecision }: Props) {
  const insets = useSafeAreaInsets();
  const player = useRef<LoopVideoHandle>(null);
  const [error, setError] = useState(false);
  const [paused, setPaused] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (active && !paused) player.current?.play();
    else player.current?.pause();
  }, [active, paused, attempt]);
  const pass = wrap ? '通过并返回检查' : last ? '通过并回清单' : '通过并下一镜';
  const button = (label: string, action: () => void, primary = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={busy} onPress={() => { action(); }}
      style={[styles.button, primary && styles.primary, busy && { opacity: 0.55 }]}>
      <Text style={[styles.text, primary && { color: colors.onAccent }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={[styles.root, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.md }]}>
      <View style={styles.row}>
        {button(justRecorded ? '暂不评价' : '关闭', onClose)}
        {justRecorded && button(wrap ? '返回检查' : '回清单', onExit)}
      </View>
      <View style={styles.player}>
        {active && !error && (
          <LoopVideo key={attempt} uri={material.uri} loopRange={false} handleRef={player}
            autoPlay={false} onError={() => setError(true)} onEnd={() => {
              player.current?.seekTo(0);
              setPaused(true);
            }} style={StyleSheet.absoluteFill} />
        )}
        {error ? button('暂时无法播放，点此重试', () => {
          setAttempt((value) => value + 1);
          setPaused(false);
          setError(false);
        }) : (
          <Pressable accessibilityRole="button" accessibilityLabel="播放或暂停原片"
            style={[StyleSheet.absoluteFill, styles.center]} onPress={() => {
              setPaused(!paused);
            }}>
            {paused && <Text style={styles.text}>▶</Text>}
          </Pressable>
        )}
      </View>
      <Text numberOfLines={1} style={styles.text}>{title}</Text>
      <View style={styles.row}>
        <Text style={styles.text}>第 {String(material.takeNo).padStart(2, '0')} 条 · {labels[material.rating]}{retake ? ' · 需补拍' : ''}</Text>
        {onUndo && button('撤销', onUndo)}
      </View>
      {onDecision && !error && (justRecorded ? (
        <View style={styles.row}>
          {button('淘汰重拍', () => onDecision('reject'))}
          {button('再保一条', () => onDecision('backup'))}
          {button(pass, () => onDecision('pass'), true)}
        </View>
      ) : material.rating !== 'rejected' && button('确认可用', () => onDecision('confirm'), true))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', gap: space.sm, paddingHorizontal: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, flexWrap: 'wrap' },
  button: { paddingHorizontal: space.sm, paddingVertical: 14, borderRadius: radius.pill, backgroundColor: colors.surface2 },
  text: { color: colors.white, fontWeight: '600', fontSize: 14 },
  primary: { backgroundColor: colors.accent },
  center: { alignItems: 'center', justifyContent: 'center' },
  player: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
