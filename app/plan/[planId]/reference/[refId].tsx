import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  stepFrame,
  type ClipRange,
  type RangeProblem,
} from '../../../../src/domain/clip';
import { createClipThumb } from '../../../../src/lib/thumbs';
import { formatDuration, formatFrameClock } from '../../../../src/domain/format';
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
  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);

  const playerRef = useRef<LoopVideoHandle>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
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

  const onTimeUpdate = useCallback(
    (ms: number) => {
      if (pending || !playing) return;
      setCurrentMs(ms);
    },
    [pending, playing],
  );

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
    if (playing) player.pause();
    else player.play();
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

  const onSetIn = () => {
    if (pending) return;
    setMarkStartMs(Math.round(currentMs));
  };

  const onSetOut = () => {
    if (pending) return;
    if (markStartMs == null) {
      Alert.alert('先设入点', '入点和出点分开设置，不会沿用上一段的出点。');
      return;
    }
    const range = spanRange({ startMs: markStartMs, endMs: currentMs });
    const result = checkRange(range, reference.durationMs);
    if (!result.ok) {
      Alert.alert('还不能保存', rangeProblemMessage(result.problem));
      return;
    }
    playerRef.current?.pause();
    setPlaying(false);
    setMarkEndMs(range.endMs);
    setSheetError(null);
    setPending(range);
  };

  const onStep = (direction: -1 | 1) => {
    if (pending) return;
    onScrubStart();
    seekTo(stepFrame(currentMs, direction, reference.durationMs));
  };

  const scrollToClips = () => {
    const y = listAnchorY.current;
    if (y > 0) scrollRef.current?.scrollTo({ y, animated: true });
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
    const result = checkRange(range, reference.durationMs);
    if (!result.ok) {
      setSheetError(rangeProblemMessage(result.problem));
      return;
    }
    setSaving(true);
    try {
      const thumbUri = await createClipThumb(reference.uri, range.startMs);
      const clipId = createClip(refId, { startMs: range.startMs, endMs: range.endMs, name, tagId, thumbUri });
      if (addToShootList) promoteClips(planId, [clipId]);
      setMarkStartMs(null);
      setMarkEndMs(null);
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
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        onLayout={(event) => {
          const next = event.nativeEvent.layout.height;
          setStageHeight((prev) => (prev === next ? prev : next));
        }}
      >
        <View style={[styles.stage, stageHeight > 0 ? { height: stageHeight } : null]}>
          <View style={styles.playerWrap}>
          <LoopVideo
            uri={reference.uri}
            startMs={0}
            loopRange={false}
            autoPlay
            handleRef={playerRef}
            onTimeUpdate={onTimeUpdate}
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
            <View style={styles.timeRow}>
              <Text style={styles.timeText}>
                当前 {formatFrameClock(currentMs)}
                {markStartMs != null ? ` · 入点 ${formatFrameClock(markStartMs)}` : ''}
                {markEndMs != null ? ` · 出点 ${formatFrameClock(markEndMs)}` : ''}
              </Text>
            </View>
            <Timeline
              durationMs={reference.durationMs}
              segments={clips.map((c) => ({ id: c.id, startMs: c.startMs, endMs: c.endMs }))}
              currentMs={currentMs}
              markStartMs={markStartMs}
              interactive={false}
              onSeek={() => undefined}
            />
          </View>
          </View>

          <View style={styles.filmstrip}>
          <Filmstrip
            uri={reference.uri}
            durationMs={reference.durationMs}
            currentMs={currentMs}
            inMs={markStartMs}
            outMs={markEndMs}
            segments={clips.map((clip) => ({ id: clip.id, startMs: clip.startMs, endMs: clip.endMs }))}
            onScrubStart={onScrubStart}
            onScrub={(ms) => {
              if (pending) return;
              seekTo(ms);
            }}
            onSetIn={onSetIn}
            onSetOut={onSetOut}
            onStep={onStep}
            onEdgeChange={(edge, ms) => {
              if (pending) return;
              if (edge === 'in') setMarkStartMs(ms);
              else setMarkEndMs(ms);
            }}
          />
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
          ) : (
            clips.map((clip, index) => {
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
                  <Text style={styles.clipDuration}>{formatDuration(clip.endMs - clip.startMs)}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`编辑镜头 ${clip.name}`}
                    hitSlop={8}
                    onPress={() => {
                      setSheetError(null);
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
            })
          )}

          <PrimaryButton
            label="加入计划镜头清单"
            variant="outline"
            onPress={() => router.push(`/plan/${planId}/select-clips`)}
          />
        </View>
      </ScrollView>

      {pending ? (
        <ClipNameSheet
          key="clip-create"
          visible
          mode="create"
          defaultName={draftName}
          durationMs={Math.abs(pending.endMs - pending.startMs)}
          ordinal={ordinal}
          tags={db.tags}
          trim={{
            uri: reference.uri,
            videoDurationMs: reference.durationMs,
            range: pending,
            onRangeChange: (range) => {
              setPending(range);
              setMarkStartMs(range.startMs);
              setMarkEndMs(range.endMs);
            },
          }}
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
  timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  timeText: { color: colors.white, fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  filmstrip: { paddingHorizontal: space.lg, marginTop: space.md },
  cutRow: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, marginTop: space.lg },
  markBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 48,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  markGlyph: { color: colors.textPrimary, fontSize: 13 },
  markLabel: { color: colors.textPrimary, fontSize: fontSize.body, fontWeight: '600' },
  cutBtn: { flex: 1, height: 48, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  cutLabel: { color: colors.onAccent, fontSize: fontSize.lg, fontWeight: '700' },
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
  clipRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  clipThumb: { width: 44, height: 58, borderRadius: radius.sm, backgroundColor: colors.surface2, overflow: 'hidden' },
  clipName: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  clipDuration: { fontSize: fontSize.xs, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  clipEdit: { color: colors.textSecondary, fontSize: 15 },
  clipDelete: { color: colors.textTertiary, fontSize: 14 },
});
