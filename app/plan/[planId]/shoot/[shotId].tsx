import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { File } from 'expo-file-system';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoopVideo, type LoopVideoHandle } from '../../../../src/components/LoopVideo';
import { MaterialRow } from '../../../../src/components/MaterialRow';
import { ScreenShell } from '../../../../src/components/ScreenShell';
import { SectionHeader } from '../../../../src/components/SectionHeader';
import { TagChip } from '../../../../src/components/TagChip';
import { Teleprompter } from '../../../../src/components/Teleprompter';
import { CAPTURE_ENTRY_LABELS } from '../../../../src/lib/originalImport';
import { formatDuration } from '../../../../src/domain/format';
import { planShots } from '../../../../src/domain/shot';
import { CAPTURE_ERROR_MESSAGES, recordWithSystemCamera, saveRecordingToGallery, toCaptureError } from '../../../../src/lib/capture';
import { handlePermissionError } from '../../../../src/lib/permission-alert';
import { pickVideosFromLibrary } from '../../../../src/lib/video';
import { useStore } from '../../../../src/store';
import { colors, fontSize, radius, space } from '../../../../src/theme/design';

const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function formatRate(rate: number): string {
  return `${rate}x`;
}

export default function ShootScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ planId: string; shotId: string }>();
  const planId = params.planId;
  const shotId = params.shotId;

  const db = useStore((state) => state.db);
  const addMaterials = useStore((state) => state.addMaterials);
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
  const resumeOnReturn = useRef(false);
  const previousMaterials = useRef(materials);
  const [playing, setPlaying] = useState(true);
  const [importing, setImporting] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [cleared, setCleared] = useState(false);
  const [rate, setRate] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [materialsOpen, setMaterialsOpen] = useState(false);

  const openPan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => gesture.dy < -18 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy < -48) setMaterialsOpen(true);
        },
      }),
    [setMaterialsOpen],
  );
  const closePan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => gesture.dy > 18 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy > 40) setMaterialsOpen(false);
        },
      }),
    [setMaterialsOpen],
  );

  const currentIndex = shots.findIndex((s) => s.id === shotId);
  const previewMaterial = db.materials.find((m) => m.id === previewId);

  const onTogglePlay = () => {
    const handle = playerRef.current;
    if (!handle) return;
    if (playing) handle.pause();
    else handle.play();
    setPlaying((value) => !value);
  };

  useFocusEffect(
    useCallback(() => {
      if (!resumeOnReturn.current) return;
      resumeOnReturn.current = false;
      // 直接读取最新状态，避免导航恢复时仍持有拍摄前的素材列表。
      const before = new Set(previousMaterials.current.map((item) => item.id));
      const added = useStore.getState().db.materials.some((item) => item.shotId === shotId && !before.has(item.id));
      if (added) setMaterialsOpen(true);
      playerRef.current?.play();
      setPlaying(true);
    }, [shotId, setPlaying, setMaterialsOpen]),
  );

  if (!plan || !shot || !reference) {
    return (
      <ScreenShell title="拍摄" back>
        <View style={styles.center}>
          <Text style={styles.missing}>镜头或参考视频不存在</Text>
        </View>
      </ScreenShell>
    );
  }

  const onOpenCamera = async () => {
    if (openingCamera || importing) return;
    playerRef.current?.pause();
    setPlaying(false);

    if (Platform.OS === 'ios') {
      previousMaterials.current = materials;
      resumeOnReturn.current = true;
      router.push({ pathname: '/capture', params: { planId: plan.id, shotId: shot.id } });
      return;
    }

    setOpeningCamera(true);
    try {
      const video = await recordWithSystemCamera();
      if (!video) return;
      try {
        const result = await addMaterials(shot.id, [{ ...video, sizeBytes: video.fileSize }]);
        if (result.added.length === 0) {
          Alert.alert('拍摄失败', '这段视频没有存进当前镜头，请重试');
          return;
        }
        setMaterialsOpen(true);
        try {
          await saveRecordingToGallery(video.uri);
        } catch {
          Alert.alert('未能保存到手机相册', '视频已保存在当前镜头中，可在素材列表播放。请检查手机存储空间和权限。');
        }
      } finally {
        try {
          const temp = new File(video.uri);
          if (temp.exists) temp.delete();
        } catch {
          // 临时文件清理失败不阻断入库
        }
      }
    } catch (error) {
      if (!handlePermissionError(error)) {
        const mapped = toCaptureError(error);
        Alert.alert('拍摄失败', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
      }
    } finally {
      setOpeningCamera(false);
      if (!resumeOnReturn.current) {
        playerRef.current?.play();
        setPlaying(true);
      }
    }
  };

  const onImportOriginal = async () => {
    if (importing || openingCamera) return;
    setImporting(true);
    playerRef.current?.pause();
    setPlaying(false);
    try {
      const picked = await pickVideosFromLibrary();
      if (!picked.length) return;
      const result = await addMaterials(
        shot.id,
        picked.map((item) => ({ ...item, sizeBytes: item.fileSize ?? 0 })),
      );
      if (result.added.length === 0) {
        Alert.alert('导入失败', '这些视频没有存进当前镜头，请重试');
      } else if (result.failed > 0) {
        Alert.alert('部分导入成功', `成功 ${result.added.length} 条，失败 ${result.failed} 条`);
      }
    } catch (error) {
      if (!handlePermissionError(error)) {
        Alert.alert('导入失败', error instanceof Error ? error.message : '无法保存这些原片，请重试');
      }
    } finally {
      setImporting(false);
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

  const enterClear = () => {
    setCleared(true);
    setShowPrompt(false);
    setSpeedOpen(false);
    setMaterialsOpen(false);
  };

  const top = Math.max(insets.top, 12);
  const bottom = Math.max(insets.bottom, 16);

  return (
    <View style={styles.root} {...(materialsOpen ? {} : openPan.panHandlers)}>
      <LoopVideo
        uri={reference.uri}
        startMs={shot.startMs}
        endMs={shot.endMs}
        autoPlay
        playbackRate={rate}
        contentFit="cover"
        handleRef={playerRef}
        style={StyleSheet.absoluteFill}
      />
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onTogglePlay}
        accessibilityRole="button"
        accessibilityLabel="播放或暂停参考镜头"
      />

      {!playing ? (
        <View style={styles.centerPlay} pointerEvents="none">
          <Text style={styles.centerPlayGlyph}>▶</Text>
        </View>
      ) : null}

      {cleared ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="退出清屏"
          onPress={() => setCleared(false)}
          style={[styles.chip, styles.clearExit, { top: top + 4, right: space.lg }]}
        >
          <Text style={styles.chipText}>退出清屏</Text>
        </Pressable>
      ) : (
        <>
          <View style={[styles.topBar, { top }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="返回"
              onPress={() => router.back()}
              hitSlop={8}
              style={styles.backBtn}
            >
              <Text style={styles.backGlyph}>‹</Text>
            </Pressable>
            <View style={styles.steps}>
              {shots.map((item, index) => (
                <View
                  key={item.id}
                  style={[styles.step, index < currentIndex && styles.stepDone, index === currentIndex && styles.stepActive]}
                />
              ))}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="下一个镜头" onPress={goNext} hitSlop={8}>
              <Text style={styles.next}>下一个</Text>
            </Pressable>
          </View>

          <View style={[styles.sideTools, { top: top + 52, right: space.lg }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="播放倍速"
              onPress={() => setSpeedOpen((value) => !value)}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{formatRate(rate)}</Text>
            </Pressable>
            {speedOpen ? (
              <View style={styles.rateMenu}>
                {PLAYBACK_RATES.map((item) => (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityLabel={`倍速 ${formatRate(item)}`}
                    onPress={() => {
                      setRate(item);
                      setSpeedOpen(false);
                    }}
                    style={[styles.rateItem, item === rate && styles.rateItemOn]}
                  >
                    <Text style={[styles.chipText, item === rate && styles.rateTextOn]}>{formatRate(item)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel="清屏播放" onPress={enterClear} style={styles.chip}>
              <Text style={styles.chipText}>清屏</Text>
            </Pressable>
          </View>

          <View style={styles.loopChip} pointerEvents="none">
            <Text style={styles.loopText}>参考镜头 · 循环播放</Text>
          </View>
          <View style={styles.durationChip} pointerEvents="none">
            <Text style={styles.durationText}>{formatDuration(shot.endMs - shot.startMs)}</Text>
          </View>
          <View style={styles.playerBottom} pointerEvents="none">
            <View style={styles.titleRow}>
              <Text style={styles.refLabel} numberOfLines={1}>
                镜头 {String(shot.index).padStart(2, '0')} · {shot.name}
              </Text>
              {tag ? <TagChip name={tag.name} color={tag.color} /> : null}
            </View>
            <Text style={styles.refHint} numberOfLines={2}>
              {shot.note?.trim() ? shot.note : `参考：${reference.title} 的 ${formatDuration(shot.startMs)} – ${formatDuration(shot.endMs)}`}
            </Text>
          </View>

          {showPrompt ? (
            <View style={[styles.promptDock, { bottom: bottom + 132 }]}>
              <Teleprompter onVoiceStart={() => { playerRef.current?.pause(); setPlaying(false); }} text={shot.note ?? ''} onChangeText={(text) => updateShot(shot.id, { note: text })} onClose={() => setShowPrompt(false)} />
            </View>
          ) : null}
        </>
      )}

      <View style={[styles.shootArea, { bottom: bottom + (cleared ? 8 : 36) }]}>
        {cleared ? <View style={styles.sideBtn} /> : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重看参考"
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
        )}

        <View style={styles.captureButtons}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={CAPTURE_ENTRY_LABELS.shoot}
            accessibilityState={{ busy: openingCamera }}
            disabled={openingCamera || importing}
            onPress={() => void onOpenCamera()}
            style={({ pressed }) => [styles.captureBtn, styles.shootBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.shootBtnText} numberOfLines={1}>
              {openingCamera ? '正在打开…' : CAPTURE_ENTRY_LABELS.shoot}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={CAPTURE_ENTRY_LABELS.album}
            accessibilityState={{ busy: importing }}
            disabled={importing || openingCamera}
            onPress={() => void onImportOriginal()}
            style={({ pressed }) => [styles.captureBtn, styles.albumBtn, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.albumBtnText} numberOfLines={1}>
              {importing ? '导入中…' : CAPTURE_ENTRY_LABELS.album}
            </Text>
          </Pressable>
        </View>

        {cleared ? <View style={styles.sideBtn} /> : (
          <Pressable accessibilityRole="button" accessibilityLabel="提词" onPress={() => setShowPrompt((value) => !value)} style={styles.sideBtn}>
            <Text style={styles.sideGlyph}>≡</Text>
            <Text style={styles.sideLabel}>提词</Text>
          </Pressable>
        )}
      </View>

      {!cleared && !materialsOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="上滑看素材"
          onPress={() => setMaterialsOpen(true)}
          style={[styles.swipeHint, { bottom }]}
        >
          <Text style={styles.swipeHintText}>上滑看素材</Text>
        </Pressable>
      ) : null}

      {materialsOpen ? (
        <View style={styles.sheetWrap}>
          <Pressable accessibilityRole="button" accessibilityLabel="关闭素材列表" onPress={() => setMaterialsOpen(false)} style={styles.sheetScrim} />
          <View style={[styles.sheet, { paddingBottom: bottom }]}>
            <View style={styles.sheetHandle} {...closePan.panHandlers}>
              <View style={styles.handleBar} />
            </View>
            <SectionHeader title={`该镜头素材 ${materials.length}`} actionLabel="按时间排序" />
            <ScrollView style={styles.sheetList} showsVerticalScrollIndicator={false}>
              {materials.length === 0 ? (
                <Text style={styles.emptyHint}>还没有素材。点「去拍摄」录一条，或点「从相册中选取」一次导入多条。</Text>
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
            </ScrollView>
          </View>
        </View>
      ) : null}

      <Modal visible={previewMaterial !== undefined} animationType="fade" onRequestClose={() => setPreviewId(null)}>
        <View style={styles.previewScreen}>
          {previewMaterial ? <LoopVideo uri={previewMaterial.uri} autoPlay loopRange={false} style={styles.previewPlayer} /> : null}
          <Pressable accessibilityRole="button" onPress={() => setPreviewId(null)} style={styles.previewClose}>
            <Text style={styles.previewCloseText}>关闭</Text>
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  missing: { color: colors.textSecondary },
  topBar: {
    zIndex: 2,
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backGlyph: { color: colors.white, fontSize: 24, lineHeight: 26, marginTop: -2 },
  next: { color: colors.white, fontSize: fontSize.body },
  steps: { flex: 1, flexDirection: 'row', gap: 5, justifyContent: 'center' },
  step: { width: 14, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.28)' },
  stepDone: { backgroundColor: colors.accent, opacity: 0.55 },
  stepActive: { backgroundColor: colors.accent, width: 22 },
  sideTools: { position: 'absolute', alignItems: 'flex-end', gap: space.sm, zIndex: 2 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
  },
  chipText: { color: colors.white, fontSize: fontSize.xs },
  clearExit: { zIndex: 2, position: 'absolute' },
  rateMenu: {
    backgroundColor: 'rgba(12,12,14,0.92)',
    borderRadius: radius.md,
    overflow: 'hidden',
    minWidth: 72,
  },
  rateItem: { paddingHorizontal: 12, paddingVertical: 8 },
  rateItemOn: { backgroundColor: colors.accentSoft },
  rateTextOn: { color: colors.accent },
  loopChip: {
    position: 'absolute',
    top: '18%',
    left: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
  },
  loopText: { color: colors.white, fontSize: fontSize.xs },
  durationChip: {
    position: 'absolute',
    top: '18%',
    right: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
  },
  durationText: { color: colors.white, fontSize: fontSize.xs, fontVariant: ['tabular-nums'] },
  playerBottom: { position: 'absolute', left: 16, right: 16, bottom: 168, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  refLabel: { flex: 1, color: colors.textPrimary, fontSize: fontSize.body, fontWeight: '600' },
  refHint: { color: colors.textSecondary, fontSize: fontSize.xs },
  centerPlay: {
    position: 'absolute',
    alignSelf: 'center',
    top: '44%',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerPlayGlyph: { color: colors.white, fontSize: 18 },
  promptDock: { position: 'absolute', left: space.lg, right: space.lg },
  shootArea: {
    zIndex: 2,
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sideBtn: { alignItems: 'center', gap: 4, width: 48 },
  sideGlyph: { color: colors.white, fontSize: 20 },
  sideLabel: { color: colors.textSecondary, fontSize: fontSize.xs },
  captureButtons: { flex: 1, flexDirection: 'row', gap: space.sm, paddingHorizontal: space.sm },
  captureBtn: { flex: 1, height: 52, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  shootBtn: { backgroundColor: colors.accent },
  shootBtnText: { color: colors.onAccent, fontSize: fontSize.body, fontWeight: '700' },
  albumBtn: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  albumBtnText: { color: colors.textPrimary, fontSize: fontSize.body, fontWeight: '600' },
  swipeHint: { zIndex: 2, position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  swipeHintText: { color: colors.textSecondary, fontSize: fontSize.xs },
  sheetWrap: { zIndex: 3, position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'flex-end' },
  sheetScrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.28)' },
  sheet: {
    maxHeight: '62%',
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.panel,
    borderTopRightRadius: radius.panel,
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  sheetHandle: { alignItems: 'center', paddingVertical: space.sm },
  handleBar: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetList: { flexGrow: 0 },
  emptyHint: { fontSize: fontSize.body, color: colors.textSecondary, paddingBottom: space.lg },
  previewScreen: { flex: 1, backgroundColor: '#000', justifyContent: 'center' },
  previewPlayer: { width: '100%', aspectRatio: 9 / 16 },
  previewClose: {
    position: 'absolute',
    top: 56,
    right: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 99,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  previewCloseText: { color: colors.white, fontSize: fontSize.body },
});
