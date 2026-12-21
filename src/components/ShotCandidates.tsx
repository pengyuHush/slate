import { VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { readPreview } from '../../modules/shot-analysis';
import type { ClipRange } from '../domain/clip';
import { formatClipTime } from '../domain/format';
import { colors, radius, space } from '../theme/design';
import type { LoopVideoHandle } from './LoopVideo';

interface Props {
  uri: string;
  player: LoopVideoHandle | null;
  ranges: ClipRange[];
  saved: ClipRange[];
  currentMs: number;
  onChoose: (range: ClipRange) => void;
  onBatch: (ranges: ClipRange[]) => Promise<number>;
  onOpen: () => void;
  onClose: () => void;
}

const key = (r: ClipRange) => r.startMs + '-' + r.endMs;
const visibility = { itemVisiblePercentThreshold: 10 };
const COVER_LIMIT = 24;

export function ShotCandidates(props: Props) {
  const { ranges, currentMs, onChoose, player, onOpen } = props;
  const found = ranges.findIndex((r) => r.endMs > currentMs);
  const index = found < 0 ? ranges.length - 1 : found;
  return (
    <View style={styles.row}>
      <Pressable disabled={!index} onPress={() => onChoose(ranges[index - 1])}>
        <Text style={[styles.link, !index && styles.dim]}>‹ 上一镜头</Text>
      </Pressable>
      <Pressable onPress={() => onChoose(ranges[index])}>
        <Text style={styles.link}>选中 {index + 1}/{ranges.length}</Text>
      </Pressable>
      <Pressable disabled={index + 1 >= ranges.length} onPress={() => onChoose(ranges[index + 1])}>
        <Text style={[styles.link, index + 1 >= ranges.length && styles.dim]}>下一镜头 ›</Text>
      </Pressable>
      <Pressable onPress={onOpen}><Text style={styles.link}>批量提取</Text></Pressable>
      {player && <CandidateGrid {...props} player={player} />}
    </View>
  );
}

// The cache lives only as long as the modal. Fast scrolls cancel queued work before decoding.
function useCovers(uri: string, ranges: ClipRange[], visible: number[]) {
  const cache = useRef(new Map<number, string>());
  const [covers, setCovers] = useState<Record<number, string>>({});
  useEffect(() => {
    let valid = true;
    const timer = setTimeout(async () => {
      const next: Record<number, string> = {};
      for (const i of visible) {
        const cached = cache.current.get(i);
        if (cached) {
          cache.current.delete(i);
          cache.current.set(i, cached);
          next[i] = cached;
        }
      }
      setCovers(next);
      for (const i of visible) {
        if (!valid) return;
        if (next[i]) continue;
        try {
          const image = await readPreview(uri, ranges[i].startMs, () => valid);
          if (!valid) return;
          if (!image) continue;
          if (cache.current.size >= COVER_LIMIT) cache.current.delete(cache.current.keys().next().value!);
          cache.current.set(i, image);
          setCovers((old) => ({ ...old, [i]: image }));
        } catch { /* A failed cover does not prevent video playback. */ }
      }
    }, 90);
    return () => { valid = false; clearTimeout(timer); };
  }, [uri, ranges, visible]);
  return covers;
}

type Playback = { index: number; playing: boolean };
type GridProps = Props & { player: LoopVideoHandle };

function CandidateGrid({ uri, player, ranges, saved, onChoose, onBatch, onClose }: GridProps) {
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(new Set<number>());
  const [visible, setVisible] = useState<number[]>([]);
  const covers = useCovers(uri, ranges, visible);
  const [active, setActive] = useState<Playback | null>(null);
  const playback = useRef<Playback | null>(null);
  const savedKeys = useMemo(() => new Set(saved.map(key)), [saved]);
  const available = useMemo(() => ranges.map((r, i) => savedKeys.has(key(r)) ? -1 : i).filter((i) => i >= 0),
    [ranges, savedKeys]);

  const stop = useCallback(() => {
    playback.current = null;
    player.pause();
    setActive(null);
  }, [player]);

  const toggle = (i: number) => {
    const previous = playback.current;
    const range = ranges[i];
    const playing = previous?.index !== i || !previous.playing;
    const next = { index: i, playing };
    playback.current = next;
    setActive(next);
    if (!playing) {
      player.pause();
      return;
    }
    const ms = player.player.currentTime * 1000;
    if (previous?.index !== i || ms < range.startMs || ms >= range.endMs) player.seekTo(range.startMs);
    player.play();
  };

  useEffect(() => {
    const tick = player.player.addListener('timeUpdate', ({ currentTime }) => {
      const state = playback.current;
      if (!state?.playing) return;
      const range = ranges[state.index];
      if (currentTime * 1000 >= range.endMs) player.seekTo(range.startMs);
    });
    const end = player.player.addListener('playToEnd', () => {
      const state = playback.current;
      if (!state?.playing) return;
      player.seekTo(ranges[state.index].startMs);
      player.play();
    });
    const app = AppState.addEventListener('change', (status) => {
      if (status !== 'active') stop();
    });
    return () => { tick.remove(); end.remove(); app.remove(); };
  }, [player, ranges, stop]);

  const viewChanged = useCallback(({ viewableItems }: { viewableItems: readonly { index?: number | null }[] }) => {
    const indices = viewableItems.flatMap((item) => item.index == null ? [] : [item.index]);
    if (playback.current && !indices.includes(playback.current.index)) stop();
    setVisible(indices);
  }, [stop]);

  const close = () => {
    if (busy) return;
    stop();
    onClose();
  };

  const submit = async () => {
    if (busy || !selected.size) return;
    stop();
    setBusy(true);
    try {
      const count = await onBatch(available.filter((i) => selected.has(i)).map((i) => ranges[i]));
      onClose();
      Alert.alert('已加入 ' + count + ' 个镜头', '已同步到镜头库和当前计划的参考镜头清单。');
    } catch {
      Alert.alert('提取失败', '请检查素材是否存在后再试。');
      setBusy(false);
    }
  };

  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={styles.sheet}>
        <View style={styles.row}>
          <Pressable disabled={busy} onPress={close}><Text style={styles.link}>取消</Text></Pressable>
          <Text style={styles.title}>候选镜头 · {ranges.length}</Text>
          <Pressable disabled={busy || !available.length}
            onPress={() => setSelected(new Set(selected.size === available.length ? [] : available))}>
            <Text style={[styles.link, !available.length && styles.dim]}>
              {selected.size && selected.size === available.length ? '清空' : '全选'}
            </Text>
          </Pressable>
        </View>
        <Text style={styles.note}>轻点画面循环预览，再点暂停。勾选后确认加入当前计划。</Text>
        <FlatList
          data={ranges}
          numColumns={2}
          keyExtractor={key}
          columnWrapperStyle={styles.columns}
          initialNumToRender={3}
          maxToRenderPerBatch={2}
          windowSize={3}
          viewabilityConfig={visibility}
          onViewableItemsChanged={viewChanged}
          renderItem={({ item, index: i }) => {
            const exists = savedKeys.has(key(item));
            const checked = selected.has(i);
            const current = active?.index === i;
            const playing = current && active.playing;
            return (
              <View style={[styles.card, checked && styles.checked]}>
                <Pressable accessibilityRole="button" disabled={busy}
                  accessibilityLabel={(playing ? '暂停镜头 ' : '预览镜头 ') + (i + 1)}
                  style={styles.picture} onPress={() => toggle(i)}>
                  {current ? (
                    <VideoView player={player.player} pointerEvents="none" nativeControls={false}
                      surfaceType="textureView" contentFit="contain" style={StyleSheet.absoluteFill} />
                  ) : covers[i] ? (
                    <Image source={{ uri: covers[i] }} style={StyleSheet.absoluteFill} resizeMode="contain" />
                  ) : null}
                  <Text style={styles.badge}>{String(i + 1).padStart(2, '0')}</Text>
                  {!playing && <Text style={styles.play}>▶</Text>}
                  <Text style={styles.duration}>{playing ? 'Ⅱ  ' : ''}{formatClipTime(item.endMs - item.startMs)}</Text>
                </Pressable>
                <Pressable disabled={exists || busy} accessibilityRole="checkbox" accessibilityLabel={'选择候选镜头 ' + (i + 1)}
                  accessibilityState={{ checked, disabled: exists || busy }} style={styles.checkArea}
                  onPress={() => setSelected((old) => {
                    const next = new Set(old);
                    if (checked) next.delete(i);
                    else next.add(i);
                    return next;
                  })}>
                  {exists ? <Text style={styles.saved}>已加入</Text> :
                    <Text style={[styles.check, checked && styles.checkOn]}>{checked ? '✓' : ''}</Text>}
                </Pressable>
                <Pressable accessibilityLabel={'微调镜头 ' + (i + 1)} disabled={busy} style={styles.adjust}
                  onPress={() => { close(); onChoose(item); }}>
                  <Text style={styles.time}>{formatClipTime(item.startMs)}</Text>
                  <Text style={styles.link}>微调 ›</Text>
                </Pressable>
              </View>
            );
          }}
        />
        <Pressable disabled={busy || !selected.size} onPress={submit} style={[styles.save, !selected.size && styles.dim]}>
          <Text style={styles.saveText}>{busy ? '提取中…' : '加入参考镜头清单（' + selected.size + '）'}</Text>
        </Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sheet: { flex: 1, backgroundColor: colors.bg, padding: space.lg },
  link: { color: colors.accent, fontSize: 13, paddingVertical: 12, fontWeight: '600' },
  title: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
  note: { color: colors.textSecondary, fontSize: 12, paddingBottom: 14 },
  columns: { gap: space.md, marginBottom: space.md },
  card: { flex: 1, maxWidth: '49%', borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surface },
  checked: { borderColor: colors.accent },
  picture: { aspectRatio: 3 / 4, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', left: 8, top: 9, color: colors.white, fontWeight: '600', fontSize: 12, backgroundColor: colors.overlay, padding: 4, borderRadius: radius.sm },
  play: { color: colors.white, backgroundColor: colors.overlay, width: 40, lineHeight: 40, textAlign: 'center', borderRadius: 20, overflow: 'hidden' },
  duration: { position: 'absolute', bottom: 8, right: 8, fontVariant: ['tabular-nums'], fontSize: 11, color: colors.white, padding: 4, borderRadius: radius.sm, backgroundColor: colors.overlay },
  checkArea: { position: 'absolute', top: 0, right: 0, minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  check: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.overlay, borderWidth: 1.5, borderColor: colors.white, textAlign: 'center', color: colors.onAccent, fontWeight: '700', lineHeight: 21 },
  checkOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  saved: { color: colors.white, backgroundColor: colors.overlay, fontSize: 12, padding: 5, marginRight: 6, borderRadius: radius.sm },
  adjust: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 9 },
  time: { color: colors.textSecondary, fontVariant: ['tabular-nums'], fontSize: 12 },
  save: { backgroundColor: colors.accent, padding: space.lg, alignItems: 'center', borderRadius: radius.md, marginTop: space.md },
  saveText: { color: colors.onAccent, fontWeight: '700' },
  dim: { opacity: 0.4 },
});
