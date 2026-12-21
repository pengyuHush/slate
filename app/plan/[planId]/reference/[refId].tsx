import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, Pressable, FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ShotCandidates } from '../../../../src/components/ShotCandidates';
import { FrameStrip } from '../../../../src/components/FrameStrip';
import { analyze } from '../../../../src/lib/shotAnalysis';
import { alignEdge, candidates, frameAt, snapCut, type ShotIndex } from '../../../../src/domain/shotAnalysis';
import { ClipNameSheet } from '../../../../src/components/ClipNameSheet';
import { Filmstrip } from '../../../../src/components/Filmstrip';
import { LoopVideo, type LoopVideoHandle } from '../../../../src/components/LoopVideo';
import { PrimaryButton } from '../../../../src/components/PrimaryButton';
import { ScreenShell } from '../../../../src/components/ScreenShell';
import { TagChip } from '../../../../src/components/TagChip';
import { Timeline } from '../../../../src/components/Timeline';
import {
  canResumePlayback,
  checkRange,
  nextClipOrdinal,
  playbackAfterNaming,
  spanRange,
  adjustBoundary,
  NOMINAL_FRAME_MS,
  type TrimEdge,
  type ClipRange,
  type RangeProblem,
} from '../../../../src/domain/clip';
import { createClipThumb } from '../../../../src/lib/thumbs';
import { formatClipTime } from '../../../../src/domain/format';
import { useStore } from '../../../../src/store';
import { colors, fontSize, radius, space } from '../../../../src/theme/design';

export default function ReferenceBreakdownScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string; refId: string }>();
  const planId = params.planId;
  const refId = params.refId;

  const db = useStore((state) => state.db);
  const createClip = useStore((state) => state.createClip);
  const updateClip = useStore((state) => state.updateClip);
  const deleteClip = useStore((state) => state.deleteClip);
  const promoteClips = useStore((state) => state.promoteClips);

  const reference = db.references.find((r) => r.id === refId);
  const clips = useMemo(
    () => db.clips.filter((c) => c.referenceId === refId).sort((a, b) => a.startMs - b.startMs),
    [db.clips, refId],
  );
  const planned = useMemo(() => db.shots.filter((s) => s.planId === planId && s.referenceId === refId),
    [db.shots, planId, refId]);
  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);

  const [index, setIndex] = useState<ShotIndex | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const ranges = useMemo(() => index ? candidates(index) : [], [index]);
  const frames = index?.frames;
  useEffect(() => {
    if (!reference) return;
    let valid = true;
    analyze(reference).then((result) => {
      if (valid) setIndex(result);
    }).catch(() => {
      if (valid) setFailed(true);
    });
    return () => { valid = false; };
  }, [reference, retry]);

  const playerRef = useRef<LoopVideoHandle>(null);
  const [gridPlayer, setGridPlayer] = useState<LoopVideoHandle | null>(null);
  const scrollRef = useRef<FlatList<(typeof clips)[number]>>(null);
  const listAnchorY = useRef(0);
  const insets = useSafeAreaInsets();
  const [stageHeight, setStageHeight] = useState(0);
  const [currentMs, setCurrentMs] = useState(0);
  const [markStartMs, setMarkStartMs] = useState<number | null>(null);
  const [markEndMs, setMarkEndMs] = useState<number | null>(null);
  const [playing, setPlaying] = useState(true);
  const [pending, setPending] = useState<ClipRange | null>(null);
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const editingClip = editingClipId ? clips.find((c) => c.id === editingClipId) : undefined;
  const editingOrdinal = editingClip ? clips.findIndex((c) => c.id === editingClip.id) + 1 : 0;

  const [rate, setRate] = useState(1);
  const [active, setActive] = useState<TrimEdge | null>(null);
  const [looping, setLooping] = useState(false);
  const selection = markStartMs != null && markEndMs != null ? { startMs: markStartMs, endMs: markEndMs } : null;
  const loopStart = looping ? selection?.startMs : undefined;
  const loopEnd = looping ? selection?.endMs : undefined;

  const onTimeUpdate = useCallback((ms: number) => {
    if (!playing || pending) return;
    if (loopStart != null && loopEnd != null && ms >= loopEnd) {
      playerRef.current?.seekTo(loopStart);
      setCurrentMs(loopStart);
    } else {
      setCurrentMs(Math.round(ms));
    }
  }, [playing, pending, loopStart, loopEnd]);

  const onEnd = useCallback(() => {
    if (!playing || pending) return;
    if (loopStart != null) {
      playerRef.current?.seekTo(loopStart);
      playerRef.current?.play();
      setCurrentMs(loopStart);
    } else {
      setPlaying(false);
      setCurrentMs(reference?.durationMs ?? 0);
    }
  }, [playing, pending, loopStart, reference?.durationMs]);

  if (!reference) {
    return (
      <ScreenShell title="拆解参考视频" back>
        <View style={styles.missing}>
          <Text style={styles.missingText}>参考视频不存在或已被删除</Text>
        </View>
      </ScreenShell>
    );
  }

  const holdPlayback = (action: 'save' | 'cancel', endMs: number) => {
    const next = playbackAfterNaming(action, endMs);
    if (next.seekToMs != null) {
      playerRef.current?.seekTo(next.seekToMs);
      setCurrentMs(next.seekToMs);
    }
    if (next.playing) playerRef.current?.play();
    else playerRef.current?.pause();
    setPlaying(next.playing);
  };

  const togglePlay = () => {
    const player = playerRef.current;
    if (!player || !canResumePlayback(pending != null)) return;
    if (playing) {
      player.pause();
      setCurrentMs(Math.round(player.player.currentTime * 1000));
    } else {
      if (looping && selection && (currentMs < selection.startMs || currentMs >= selection.endMs)) seekTo(selection.startMs);
      else if (currentMs >= reference.durationMs) seekTo(0);
      setActive(null);
      player.play();
    }
    setPlaying(!playing);
  };

  const seekTo = (ms: number) => {
    const next = Math.max(0, Math.min(reference.durationMs, Math.round(ms)));
    playerRef.current?.seekTo(next);
    setCurrentMs(next);
  };

  const onScrubStart = () => {
    if (pending) return;
    playerRef.current?.pause();
    setPlaying(false);
  };

  const scrub = (ms: number) => {
    if (pending) return;
    onScrubStart();
    setLooping(false);
    setActive(null);
    seekTo(ms);
  };

  const position = () => playing && playerRef.current
    ? Math.min(reference.durationMs, Math.round(playerRef.current.player.currentTime * 1000))
    : currentMs;

  const onSetIn = () => {
    if (pending) return;
    const ms = frames ? frameAt(frames, position()) : position();
    scrub(ms);
    setMarkStartMs(ms);
  };

  const preview = (range: ClipRange) => {
    setActive(null);
    setLooping(true);
    seekTo(range.startMs);
    playerRef.current?.play();
    setPlaying(true);
  };

  const onSetOut = () => {
    if (pending) return;
    if (markStartMs == null) {
      Alert.alert('先设入点', '每个镜头单独设置入点和出点。');
      return;
    }
    const range = spanRange({
      startMs: frames ? frameAt(frames, markStartMs) : markStartMs,
      endMs: frames ? frameAt(frames, position()) : position(),
    });
    const result = checkRange(range, reference.durationMs, frames);
    if (!result.ok) {
      Alert.alert('还不能预览', rangeProblemMessage(result.problem));
      return;
    }
    setMarkStartMs(range.startMs);
    setMarkEndMs(range.endMs);
    preview(range);
  };

  const adjust = (edge: TrimEdge, ms: number) => {
    if (!selection || pending) return;
    const range = frames ? alignEdge(frames, selection, edge, ms)
      : adjustBoundary(selection, edge, ms, reference.durationMs);
    onScrubStart();
    setLooping(false);
    setActive(edge);
    setMarkStartMs(range.startMs);
    setMarkEndMs(range.endMs);
    seekTo(edge === 'start' ? range.startMs : range.endMs);
  };

  const step = (delta: number) => {
    const move = (ms: number) => frames ? frameAt(frames, ms, delta) : ms + delta * NOMINAL_FRAME_MS;
    if (selection && active) adjust(active, move(active === 'start' ? selection.startMs : selection.endMs));
    else scrub(move(position()));
  };

  const choose = (range: ClipRange) => {
    setMarkStartMs(range.startMs);
    setMarkEndMs(range.endMs);
    preview(range);
  };

  const saveBatch = async (items: ClipRange[]) => {
    if (!frames) return 0;
    const { created, added } = useStore.getState().saveCandidates(refId, items, frames);
    // Backfill sequentially without holding the modal open or decoding in parallel.
    void (async () => {
      for (const clip of created) {
        if (!useStore.getState().db.references.some((r) => r.id === refId)) break;
        const uri = await createClipThumb(reference.uri, clip.startMs);
        if (uri) useStore.getState().setClipThumb(clip.id, uri);
      }
    })().catch(() => { /* App startup retries missing covers. */ });
    return added;
  };

  const resetSelection = () => {
    setMarkStartMs(null);
    setMarkEndMs(null);
    setLooping(false);
    setActive(null);
  };

  const scrollToClips = () => {
    const y = listAnchorY.current;
    if (y > 0) scrollRef.current?.scrollToOffset({ offset: y, animated: true });
    else scrollRef.current?.scrollToEnd({ animated: true });
  };

  const ordinal = nextClipOrdinal(db.clips, refId);
  const draftName = `镜头 ${String(ordinal).padStart(2, '0')}`;

  const onSaveClip = async ({
    name,
    tagId,
    addToShootList,
  }: {
    name: string;
    tagId: string | null;
    addToShootList: boolean;
  }) => {
    if (!pending || saving) return;
    const range = spanRange(pending);
    const result = checkRange(range, reference.durationMs, frames);
    if (!result.ok) {
      setSheetError(rangeProblemMessage(result.problem));
      return;
    }
    setSaving(true);
    try {
      const thumbUri = await createClipThumb(reference.uri, range.startMs);
      const clipId = createClip(refId, { startMs: range.startMs, endMs: range.endMs, name, tagId, thumbUri }, frames);
      if (addToShootList) promoteClips(planId, [clipId]);
      resetSelection();
      holdPlayback('save', range.endMs);
      setPending(null);
      setSheetError(null);
    } catch (error) {
      setSheetError(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScreenShell
      title="拆解参考视频"
      back
      right={
        <Pressable accessibilityRole="button" accessibilityLabel="完成拆解" onPress={() => router.back()} hitSlop={8}>
          <Text style={styles.doneText}>完成</Text>
        </Pressable>
      }
    >
      <FlatList
        ref={scrollRef}
        data={clips}
        keyExtractor={(item) => item.id}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={3}
        removeClippedSubviews={false}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          setStageHeight((prev) => (prev === next ? prev : next));
        }}
        ListHeaderComponent={
          <View>
            <View style={[styles.stage, stageHeight > 0 ? { height: Math.max(stageHeight, 552 + (index ? 42 : 0) + (frames && !playing ? 58 : 0) + insets.bottom) } : null]}>
              <View style={styles.playerWrap}>
                <LoopVideo
                  uri={reference.uri}
                  startMs={0}
                  loopRange={false}
                  autoPlay
                  handleRef={playerRef}
                  onTimeUpdate={onTimeUpdate}
                  onEnd={onEnd}
                  playbackRate={rate}
                  detached={!!gridPlayer}
                  updateInterval={looping || gridPlayer ? 0.016 : 0.05}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.sourceChip}>
                  <Text style={styles.sourceText} numberOfLines={1}>
                    {reference.title} 原视频
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={playing ? '暂停' : '播放'}
                  accessibilityState={{ disabled: pending != null }}
                  onPress={togglePlay}
                  style={styles.playBtn}
                >
                  <Text style={styles.playGlyph}>{playing ? '❚❚' : '▶'}</Text>
                </Pressable>
                <View style={styles.bottomBar}>
                  <Timeline
                    durationMs={reference.durationMs}
                    segments={clips}
                    currentMs={currentMs}
                    markStartMs={markStartMs}
                    markEndMs={markEndMs}
                    cuts={index?.cuts}
                    onSeek={scrub}
                  />
                </View>
              </View>

              <View style={styles.filmstrip}>
                <View style={styles.row}>
                  {[0.25, 0.5, 1].map((speed) => (
                    <Control key={speed} label={speed + '×'} selected={rate === speed} onPress={() => setRate(speed)} />
                  ))}
                  <Control label={looping ? '停止循环' : '循环预览'} disabled={!selection} selected={looping}
                    onPress={() => {
                      if (looping) {
                        onScrubStart();
                        setLooping(false);
                      } else if (selection) preview(selection);
                    }} />
                </View>
                {index ? (
                  <ShotCandidates ranges={ranges} saved={planned} currentMs={currentMs} onChoose={choose}
                    uri={reference.uri} player={gridPlayer} onBatch={saveBatch}
                    onOpen={() => {
                      onScrubStart();
                      setGridPlayer(playerRef.current);
                    }}
                    onClose={() => {
                      gridPlayer?.pause();
                      gridPlayer?.seekTo(currentMs);
                      setGridPlayer(null);
                    }} />
                ) : failed ? (
                  <Pressable onPress={() => { setFailed(false); setRetry((n) => n + 1); }}>
                    <Text style={styles.tip}>自动分析不可用 · 手动拆解 · 点此重试</Text>
                  </Pressable>
                ) : <Text style={styles.tip}>正在本机识别镜头，可先手动拆解</Text>}
                {frames && !playing && !gridPlayer && (
                  <FrameStrip uri={reference.uri} frames={frames} currentMs={currentMs}
                    onChoose={(ms) => active ? adjust(active, ms) : scrub(ms)} />
                )}
                <Filmstrip
                  suspended={!!gridPlayer}
                  frames={frames}
                  cuts={index?.cuts}
                  uri={reference.uri}
                  durationMs={reference.durationMs}
                  currentMs={currentMs}
                  inMs={markStartMs}
                  outMs={markEndMs}
                  active={active}
                  segments={clips}
                  onScrubStart={onScrubStart}
                  onScrub={(ms) => scrub(index ? snapCut(index, ms) : ms)}
                  onEdgeChange={(edge, ms) => adjust(edge, index ? snapCut(index, ms) : ms)}
                />
                <View style={styles.row}>
                  {selection ? (
                    <>
                      <Control label={'入点 ' + formatClipTime(selection.startMs)} selected={active === 'start'}
                        onPress={() => adjust('start', selection.startMs)} />
                      <Control label={'出点 ' + formatClipTime(selection.endMs)} selected={active === 'end'}
                        onPress={() => adjust('end', selection.endMs)} />
                    </>
                  ) : (
                    <>
                      <Control label={markStartMs == null ? '设为入点' : '重设入点 ' + formatClipTime(markStartMs)} onPress={onSetIn} />
                      <Control label="设为出点" selected={markStartMs != null} onPress={onSetOut} />
                    </>
                  )}
                </View>
                <View style={styles.row}>
                  <Control label="−5帧" onPress={() => step(-5)} />
                  <Control label="−1帧" hint="上一帧" onPress={() => step(-1)} />
                  <Control label="+1帧" hint="下一帧" onPress={() => step(1)} />
                  <Control label="+5帧" onPress={() => step(5)} />
                </View>
                {selection ? (
                  <View style={styles.row}>
                    <Control label="重选" onPress={() => { onScrubStart(); resetSelection(); }} />
                    <Text style={styles.timeText}>已选 {formatClipTime(selection.endMs - selection.startMs)}</Text>
                    <Control label="确认选区" selected onPress={() => {
                      onScrubStart();
                      setLooping(false);
                      setSheetError(null);
                      setPending(selection);
                    }} />
                  </View>
                ) : <Text style={styles.tip}>{frames ? '白线为候选切点 · 暂停可选连续帧' : '拖动胶片定位 · 双指缩放 · 每步约 33 毫秒'}</Text>}
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="查看已拆解列表"
                onPress={scrollToClips}
                style={[styles.listJump, { marginBottom: Math.max(insets.bottom, space.md) }]}
              >
                <Text style={styles.listJumpLabel}>查看已拆解列表</Text>
                <Text style={styles.listJumpChevron}>↓</Text>
              </Pressable>
            </View>

            <View
              style={styles.clipSection}
              onLayout={(event) => {
                listAnchorY.current = event.nativeEvent.layout.y;
              }}
            >
              <View style={styles.clipHeader}>
                <Text style={styles.clipTitle}>已拆出 {clips.length} 个镜头</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push(`/plan/${planId}/select-clips`)}
                  hitSlop={8}
                >
                  <Text style={styles.clipAction}>多选汇总</Text>
                </Pressable>
              </View>

              {clips.length === 0 ? (
                <Text style={styles.emptyHint}>
                  滑动胶片条找到画面，设入点后再设出点。每段单独定，可以和已有镜头盖住同一段画面。
                </Text>
              ) : null}
            </View>
          </View>
        }
        renderItem={({ item: clip, index }) => {
          const tag = clip.tagId ? tagById.get(clip.tagId) : undefined;
          return (
            <View key={clip.id} style={styles.clipRow}>
              <View style={styles.clipThumb}>
                {clip.thumbUri ? (
                  <Image source={{ uri: clip.thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                ) : null}
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.clipName} numberOfLines={1}>
                  {String(index + 1).padStart(2, '0')} {clip.name}
                </Text>
                {tag ? <TagChip name={tag.name} color={tag.color} compact /> : null}
              </View>
              <Text style={styles.clipDuration}>{formatClipTime(clip.endMs - clip.startMs)}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`编辑镜头 ${clip.name}`}
                hitSlop={8}
                onPress={() => {
                  setSheetError(null);
                  onScrubStart();
                  setEditingClipId(clip.id);
                }}
              >
                <Text style={styles.clipEdit}>✎</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`删除镜头 ${clip.name}`}
                hitSlop={8}
                onPress={() =>
                  Alert.alert('删除镜头？', clip.name, [
                    { text: '取消', style: 'cancel' },
                    { text: '删除', style: 'destructive', onPress: () => deleteClip(clip.id) },
                  ])
                }
              >
                <Text style={styles.clipDelete}>✕</Text>
              </Pressable>
            </View>
          );
        }}
        ListFooterComponent={
          <View style={styles.clipSection}>
            <PrimaryButton
              label="加入计划镜头清单"
              variant="outline"
              onPress={() => router.push(`/plan/${planId}/select-clips`)}
            />
          </View>
        }
      />

      {pending ? (
        <ClipNameSheet
          key="clip-create"
          visible
          mode="create"
          defaultName={draftName}
          durationMs={Math.abs(pending.endMs - pending.startMs)}
          ordinal={ordinal}
          tags={db.tags}
          onCancel={() => {
            if (saving) return;
            holdPlayback('cancel', spanRange(pending).endMs);
            setPending(null);
            setSheetError(null);
          }}
          onSave={(input) => {
            void onSaveClip(input);
          }}
          onManageTags={() => router.push('/tags')}
          errorMessage={sheetError}
          saving={saving}
        />
      ) : null}

      {editingClip ? (
        <ClipNameSheet
          key={editingClip.id}
          visible
          mode="edit"
          defaultName={editingClip.name}
          defaultTagId={editingClip.tagId}
          durationMs={editingClip.endMs - editingClip.startMs}
          ordinal={editingOrdinal}
          tags={db.tags}
          onCancel={() => {
            setEditingClipId(null);
            setSheetError(null);
          }}
          onSave={({ name, tagId }) => {
            updateClip(editingClip.id, { name: name.trim() || editingClip.name, tagId });
            setEditingClipId(null);
            setSheetError(null);
          }}
          onManageTags={() => router.push('/tags')}
          errorMessage={sheetError}
          saving={saving}
        />
      ) : null}
    </ScreenShell>
  );
}

function rangeProblemMessage(problem: RangeProblem | undefined): string {
  if (problem === 'too-short') return '截取太短了，至少一帧。先设入点，再移到出点。';
  if (problem === 'out-of-bounds') return '这个区间超出了视频范围，请重新设入点。';
  return '入点和出点还没分开，先移开一帧再截取。';
}

function Control({ label, hint, selected, disabled, onPress }: {
  label: string;
  hint?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hint ?? label}
      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.control, selected && styles.selected, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.controlText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: space.xxl },
  scroll: { flex: 1 },
  stage: { width: '100%' },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  missingText: { color: colors.textSecondary },
  doneText: { color: colors.accent, fontSize: fontSize.lg, fontWeight: '600' },
  playerWrap: { flex: 1, width: '100%', minHeight: 220, overflow: 'hidden', backgroundColor: colors.surface2 },
  sourceChip: {
    position: 'absolute',
    top: 12,
    left: space.lg,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
    maxWidth: '70%',
  },
  sourceText: { color: colors.white, fontSize: fontSize.xs },
  playBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -27,
    alignSelf: 'center',
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playGlyph: { color: colors.white, fontSize: 16 },
  bottomBar: { position: 'absolute', left: space.lg, right: space.lg, bottom: 8, gap: 6 },
  timeText: { color: colors.white, fontSize: fontSize.sm, fontVariant: ['tabular-nums'] },
  tip: { color: colors.textSecondary, fontSize: fontSize.xs, textAlign: 'center' },
  filmstrip: { paddingHorizontal: space.lg, marginTop: space.sm, gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  control: { flex: 1, height: 40, paddingHorizontal: 4, borderRadius: radius.md, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  selected: { backgroundColor: colors.accent },
  controlText: { color: colors.textPrimary, fontSize: fontSize.body, fontWeight: '600', fontVariant: ['tabular-nums'] },
  selectedText: { color: colors.onAccent },
  listJump: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: space.lg,
    paddingHorizontal: space.lg,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  listJumpLabel: { color: colors.textPrimary, fontSize: fontSize.md, fontWeight: '600' },
  listJumpChevron: { color: colors.accent, fontSize: fontSize.md, fontWeight: '700' },
  clipSection: { paddingHorizontal: space.lg, marginTop: space.xl, gap: space.md },
  clipHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  clipTitle: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  clipAction: { fontSize: fontSize.sm, color: colors.accent },
  emptyHint: { fontSize: fontSize.body, color: colors.textSecondary, lineHeight: 20 },
  clipRow: { marginHorizontal: space.lg, marginTop: space.md, flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  clipThumb: { width: 44, height: 58, borderRadius: radius.sm, backgroundColor: colors.surface2, overflow: 'hidden' },
  clipName: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  clipDuration: { fontSize: fontSize.xs, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  clipEdit: { color: colors.textSecondary, fontSize: 15 },
  clipDelete: { color: colors.textTertiary, fontSize: 14 },
});
