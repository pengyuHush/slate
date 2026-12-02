import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { LoopVideo, type LoopVideoHandle } from '../../../../src/components/LoopVideo';
import { MaterialRow } from '../../../../src/components/MaterialRow';
import { ScreenShell } from '../../../../src/components/ScreenShell';
import { SectionHeader } from '../../../../src/components/SectionHeader';
import { TagChip } from '../../../../src/components/TagChip';
import { Teleprompter } from '../../../../src/components/Teleprompter';
import { formatDuration } from '../../../../src/domain/format';
import { planShots } from '../../../../src/domain/shot';
import { captureVideo } from '../../../../src/lib/camera';
import { handlePermissionError } from '../../../../src/lib/permission-alert';
import { useStore } from '../../../../src/store';
import { colors, fontSize, radius, space } from '../../../../src/theme/design';

export default function ShootScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string; shotId: string }>();
  const planId = params.planId;
  const shotId = params.shotId;

  const db = useStore((state) => state.db);
  const addMaterial = useStore((state) => state.addMaterial);
  const toggleFavorite = useStore((state) => state.toggleFavorite);
  const deleteMaterial = useStore((state) => state.deleteMaterial);
  const updateShot = useStore((state) => state.updateShot);

  const plan = db.plans.find((p) => p.id === planId);
  const shot = db.shots.find((s) => s.id === shotId);
  const shots = useMemo(() => (plan ? planShots(db, plan.id) : []), [db, plan]);
  const materials = useMemo(
    () => db.materials.filter((m) => m.shotId === shotId).sort((a, b) => b.createdAt - a.createdAt),
    [db.materials, shotId],
  );
  const tag = shot?.tagId ? db.tags.find((t) => t.id === shot.tagId) : undefined;
  const reference = shot ? db.references.find((r) => r.id === shot.referenceId) : undefined;

  const playerRef = useRef<LoopVideoHandle>(null);
  const [playing, setPlaying] = useState(true);
  const [recording, setRecording] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const currentIndex = shots.findIndex((s) => s.id === shotId);
  const previewMaterial = db.materials.find((m) => m.id === previewId);

  const onTogglePlay = () => {
    const handle = playerRef.current;
    if (!handle) return;
    if (playing) handle.pause();
    else handle.play();
    setPlaying((value) => !value);
  };

  if (!plan || !shot || !reference) {
    return (
      <ScreenShell title="拍摄" back>
        <View style={styles.center}>
          <Text style={styles.missing}>镜头或参考视频不存在</Text>
        </View>
      </ScreenShell>
    );
  }

  const onRecord = async () => {
    if (recording) return;
    setRecording(true);
    playerRef.current?.pause();
    setPlaying(false);
    try {
      const capture = await captureVideo();
      if (!capture) return;
      await addMaterial(shot.id, capture);
    } catch (error) {
      if (!handlePermissionError(error)) {
        Alert.alert('拍摄失败', error instanceof Error ? error.message : '无法保存这段视频，请重试');
      }
    } finally {
      setRecording(false);
      playerRef.current?.play();
      setPlaying(true);
    }
  };

  const goNext = () => {
    const next = shots[currentIndex + 1];
    if (next) {
      router.replace(`/plan/${plan.id}/shoot/${next.id}`);
      return;
    }
    router.replace(`/plan/${plan.id}/archive`);
  };

  return (
    <ScreenShell
      title=""
      back
      right={
        <Pressable accessibilityRole="button" accessibilityLabel="下一个镜头" onPress={goNext} hitSlop={8}>
          <Text style={styles.next}>下一个</Text>
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.steps}>
          {shots.map((item, index) => (
            <View
              key={item.id}
              style={[
                styles.step,
                index < currentIndex && styles.stepDone,
                index === currentIndex && styles.stepActive,
              ]}
            />
          ))}
        </View>

        <Pressable onPress={onTogglePlay} style={styles.playerWrap} accessibilityRole="button" accessibilityLabel="播放或暂停参考镜头">
          <LoopVideo
            uri={reference.uri}
            startMs={shot.startMs}
            endMs={shot.endMs}
            autoPlay
            handleRef={playerRef}
            style={StyleSheet.absoluteFill}
          />
          <View style={styles.loopChip}>
            <Text style={styles.loopText}>参考镜头 · 循环播放</Text>
          </View>
          <View style={styles.durationChip}>
            <Text style={styles.durationText}>{formatDuration(shot.endMs - shot.startMs)}</Text>
          </View>
          <View style={styles.playerBottom}>
            <Text style={styles.refLabel} numberOfLines={1}>
              镜头 {String(shot.index).padStart(2, '0')} · {shot.name}
            </Text>
            <Text style={styles.refHint} numberOfLines={2}>
              {shot.note?.trim() ? shot.note : `参考：${reference.title} 的 ${formatDuration(shot.startMs)} – ${formatDuration(shot.endMs)}`}
            </Text>
          </View>
          {!playing ? (
            <View style={styles.centerPlay}>
              <Text style={styles.centerPlayGlyph}>▶</Text>
            </View>
          ) : null}
        </Pressable>

        <View style={styles.titleBlock}>
          <View style={styles.titleRow}>
            <Text style={styles.shotTitle} numberOfLines={2}>
              {shot.name}
            </Text>
            {tag ? <TagChip name={tag.name} color={tag.color} /> : null}
          </View>
        </View>

        {showPrompt ? (
          <Teleprompter
            text={shot.note ?? ''}
            onChangeText={(text) => updateShot(shot.id, { note: text })}
            onClose={() => setShowPrompt(false)}
          />
        ) : null}

        <View style={styles.shootArea}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              playerRef.current?.seekTo(shot.startMs);
              playerRef.current?.play();
              setPlaying(true);
            }}
            style={styles.sideBtn}
          >
            <Text style={styles.sideGlyph}>⟲</Text>
            <Text style={styles.sideLabel}>重看参考</Text>
          </Pressable>

          <View style={styles.recordWrap}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="拍摄，打开原相机"
              accessibilityState={{ busy: recording }}
              onPress={onRecord}
              style={({ pressed }) => [styles.recordRing, pressed && { opacity: 0.85 }]}
            >
              <View style={styles.recordInner}>
                <Text style={styles.recordGlyph}>◉</Text>
              </View>
            </Pressable>
            <Text style={styles.recordLabel}>{recording ? '录制中…' : '拍摄 · 打开原相机'}</Text>
          </View>

          <Pressable accessibilityRole="button" onPress={() => setShowPrompt((value) => !value)} style={styles.sideBtn}>
            <Text style={styles.sideGlyph}>≡</Text>
            <Text style={styles.sideLabel}>提词</Text>
          </Pressable>
        </View>

        <View style={styles.materialSection}>
          <SectionHeader title={`该镜头素材 ${materials.length}`} actionLabel="按时间排序" />
          {materials.length === 0 ? (
            <Text style={styles.emptyHint}>还没有素材，点上面的录制按钮用系统相机拍一条。</Text>
          ) : (
            materials.map((material, index) => (
              <MaterialRow
                key={material.id}
                name={`素材 ${String(index + 1).padStart(2, '0')} · ${shot.name}`}
                durationMs={material.durationMs}
                createdAt={material.createdAt}
                thumbUri={material.thumbUri}
                favorite={material.favorite}
                onPress={() => setPreviewId(material.id)}
                onToggleFavorite={() => toggleFavorite(material.id)}
                onDelete={() =>
                  Alert.alert('删除素材？', '删除后文件也会从本地移除，不能恢复。', [
                    { text: '取消', style: 'cancel' },
                    { text: '删除', style: 'destructive', onPress: () => deleteMaterial(material.id) },
                  ])
                }
              />
            ))
          )}
        </View>
      </ScrollView>

      <Modal visible={previewMaterial !== undefined} animationType="fade" onRequestClose={() => setPreviewId(null)}>
        <View style={styles.previewScreen}>
          {previewMaterial ? (
            <LoopVideo uri={previewMaterial.uri} autoPlay loopRange={false} style={styles.previewPlayer} />
          ) : null}
          <Pressable accessibilityRole="button" onPress={() => setPreviewId(null)} style={styles.previewClose}>
            <Text style={styles.previewCloseText}>关闭</Text>
          </Pressable>
        </View>
      </Modal>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.lg, paddingBottom: space.xxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  missing: { color: colors.textSecondary },
  next: { color: colors.textSecondary, fontSize: fontSize.body },
  steps: { flexDirection: 'row', gap: 5, justifyContent: 'center', paddingVertical: 2 },
  step: { width: 14, height: 4, borderRadius: 2, backgroundColor: colors.border },
  stepDone: { backgroundColor: colors.accent, opacity: 0.55 },
  stepActive: { backgroundColor: colors.accent, width: 22 },
  playerWrap: { width: '100%', aspectRatio: 9 / 13, borderRadius: radius.xxl, overflow: 'hidden', backgroundColor: colors.surface2 },
  loopChip: {
    position: 'absolute',
    top: 12,
    left: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  loopText: { color: colors.white, fontSize: fontSize.xs },
  durationChip: {
    position: 'absolute',
    top: 12,
    right: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  durationText: { color: colors.white, fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  playerBottom: { position: 'absolute', left: 12, right: 12, bottom: 12, gap: 3 },
  refLabel: { color: colors.textPrimary, fontSize: fontSize.body, fontWeight: '600' },
  refHint: { color: colors.textSecondary, fontSize: fontSize.xs },
  centerPlay: {
    position: 'absolute',
    alignSelf: 'center',
    top: '44%',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPlayGlyph: { color: colors.white, fontSize: 18 },
  titleBlock: { gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, justifyContent: 'space-between' },
  shotTitle: { flex: 1, fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  shootArea: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.sm },
  sideBtn: { alignItems: 'center', gap: 4, width: 64 },
  sideGlyph: { color: colors.textSecondary, fontSize: 20 },
  sideLabel: { color: colors.textTertiary, fontSize: fontSize.xs },
  recordWrap: { alignItems: 'center', gap: space.sm },
  recordRing: {
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 3,
    borderColor: 'rgba(255,107,74,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordInner: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordGlyph: { color: colors.onAccent, fontSize: 22 },
  recordLabel: { color: colors.textTertiary, fontSize: fontSize.xs },
  materialSection: { gap: space.sm },
  emptyHint: { fontSize: fontSize.body, color: colors.textSecondary },
  previewScreen: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  previewPlayer: { width: '100%', aspectRatio: 9 / 16 },
  previewClose: { position: 'absolute', top: 56, right: 20, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.14)' },
  previewCloseText: { color: colors.white, fontSize: fontSize.body },
});
