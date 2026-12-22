import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { newId } from '../../../../src/domain/ids';
import { nextInRound } from '../../../../src/domain/shootingRound';
import { TakeReview, type TakeAction } from '../../../../src/components/TakeReview';
import {
  abandonImport, consumeRecording, createImport, importVideo, type ImportRequest,
} from '../../../../src/lib/captureImport';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoopVideo, type LoopVideoHandle } from '../../../../src/components/LoopVideo';
import { MaterialRow } from '../../../../src/components/MaterialRow';
import { ReviewEntry } from '../../../../src/components/ReviewEntry';
import { PkEntry } from '../../../../src/components/pk/PkEntry';
import { PkHost, usePkHost } from '../../../../src/components/pk/PkHost';
import { ScreenShell } from '../../../../src/components/ScreenShell';
import { SectionHeader } from '../../../../src/components/SectionHeader';
import { TagChip } from '../../../../src/components/TagChip';
import { Teleprompter } from '../../../../src/components/Teleprompter';
import { CAPTURE_ENTRY_LABELS } from '../../../../src/lib/originalImport';
import { beginExtraCapture, saveCapture } from '../../../../src/lib/extraCapture';
import { useCaptureRetry } from '../../../../src/components/CaptureRetry';
import { formatDuration } from '../../../../src/domain/format';
import { planShots } from '../../../../src/domain/shot';
import { CAPTURE_ERROR_MESSAGES, recordWithSystemCamera, toCaptureError } from '../../../../src/lib/capture';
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
  const params = useLocalSearchParams<{ planId: string; shotId: string; mode?: string; replayId?: string }>();
  const planId = params.planId;
  const shotId = params.shotId;

  const db = useStore((state) => state.db);
  const mode = params.mode === 'wrap' ? 'wrap' : 'round';
  const undo = useStore((state) => state.undo);
  const clearUndo = useStore((state) => state.clearUndo);
  const deleteMaterial = useStore((state) => state.deleteMaterial);
  const updateShot = useStore((state) => state.updateShot);

  const plan = db.plans.find((p) => p.id === planId);
  const shot = db.shots.find((s) => s.id === shotId && s.planId === planId);
  const shots = useMemo(() => (plan ? planShots(db, plan.id) : []), [db, plan]);
  const materials = useMemo(
    () => db.materials.filter((m) => m.shotId === shotId).sort((a, b) => b.takeNo - a.takeNo),
    [db.materials, shotId],
  );
  const tags = db.tags.filter((t) => shot?.tagIds.includes(t.id));
  const readOnly = shot?.cancelled || params.mode === 'view';
  const reference = shot ? db.references.find((r) => r.id === shot.referenceId && r.planId === planId) : undefined;

  const playerRef = useRef<LoopVideoHandle>(null);
  const source = JSON.stringify([planId, shotId, mode, reference?.id, reference?.uri]);
  const extra = useRef<{ source: string; ms: number; playing: boolean; rate: number; launched: boolean } | null>(null);
  const [extraPath, setExtraPath] = useState<string>();
  const [position, setPosition] = useState<{ source: string; ms: number }>();
  const iosRequest = useRef<{requestId:string; launchId:string} | null>(null);
  const locked = useRef(false);
  const [saving, setSaving] = useState(false);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const [focused, setFocused] = useState(false);
  const [justRecorded, setJustRecorded] = useState(Boolean(params.replayId));
  const [playing, setPlaying] = useState(true);
  const pauseReference = useCallback(() => setPlaying(false), [setPlaying]);
  const [importing, setImporting] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const { showRetry, retryPanel } = useCaptureRetry();
  const [showPrompt, setShowPrompt] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(params.replayId ?? null);
  const [cleared, setCleared] = useState(false);
  const [rate, setRate] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [materialsOpen, showMaterials] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const setMaterialsOpen = useCallback((open:boolean) => {
    showMaterials(open);
    if (!open) setSuspended(false);
  }, []);
  const previewLock = useRef<(() => void) | undefined>(undefined);
  const pk = usePkHost({
    source:'素材抽屉',
    blocked:()=>locked.current || !!previewId || importing || openingCamera || !!extraPath || saving,
    beforeOpen:target=>{
      if(!active || !materialsOpen || readOnly || target.id!==shotId) return false;
      if(!suspended) {
        const handle=playerRef.current;
        setPosition({source,ms:handle?.positionMs() ?? shot?.startMs ?? 0});
        handle?.pause();
        setSuspended(true);
      }
      return true;
    },
    onReturn:({interrupted})=>{if(interrupted) setPlaying(false);},
  });
  const pageLocked=pk.locked;
  useEffect(()=>{
    if(previewId) {
      previewLock.current?.();
      previewLock.current=undefined;
    }
  },[previewId]);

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
          if (gesture.dy > 40 && !pageLocked()) setMaterialsOpen(false);
        },
      }),
    [setMaterialsOpen,pageLocked],
  );

  const currentIndex = shots.findIndex((s) => s.id === shotId);
  const previewMaterial = materials.find((m) => m.id === previewId);

  const ready = focused && active && !openingCamera && !importing && !extraPath && !pk.opened;
  const showReference = ready && !materialsOpen && !previewMaterial;

  const replay = useCallback((id: string) => {
    setMaterialsOpen(false);
    setJustRecorded(true);
    setPreviewId(id);
  }, [setMaterialsOpen, setJustRecorded, setPreviewId]);

  const restoreExtra = useCallback((foreground: boolean) => {
    const saved = extra.current;
    if (!saved?.launched) return;
    extra.current = null;
    locked.current = false;
    setExtraPath(undefined);
    if (source !== saved.source) {
      setPlaying(false);
      return;
    }
    setRate(saved.rate);
    setPlaying(foreground && saved.playing);
    setPosition({ source, ms: saved.ms });
  }, [source, setPlaying, setPosition, setRate, setExtraPath]);

  // 先提交暂停和语音控件卸载，再推入加拍容器。返回只消费本次快照。
  useEffect(() => {
    if (!extraPath || !extra.current || extra.current.launched) return;
    extra.current.launched = true;
    try {
      router.push(extraPath);
    } catch {
      restoreExtra(active);
      Alert.alert('无法打开临时加拍，请重试');
    }
  }, [extraPath, router, restoreExtra, active]);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    const foreground = AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
    restoreExtra(foreground);
    if (iosRequest.current) {
      const {requestId, launchId} = iosRequest.current;
      iosRequest.current = null;
      const id = consumeRecording(requestId, { kind: 'shot', planId, shotId, launchId });
      if (id) replay(id);
      setOpeningCamera(false);
      locked.current = false;
    }
    const change = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        if (playerRef.current) {
          setPosition({ source, ms: playerRef.current.positionMs() });
          playerRef.current.pause();
        }
        setPlaying(false);
      }
      setActive(state === 'active');
    });
    setActive(foreground);
    return () => {
      setFocused(false);
      change.remove();
    };
  }, [replay, planId, shotId, source, restoreExtra, setPlaying, setPosition, setActive, setFocused, setOpeningCamera]));

  useEffect(() => {
    if (showReference && playing) playerRef.current?.play();
    else playerRef.current?.pause();
  }, [showReference, playing, source]);

  const exit = useCallback(() => {
    clearUndo();
    router.dismissTo(`/plan/${planId}`);
  }, [clearUndo, router, planId]);

  const closePreview = useCallback(() => {
    setPreviewId(null);
    setJustRecorded(false);
  }, [setPreviewId, setJustRecorded]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (locked.current || pageLocked()) return true;
      if (previewMaterial) closePreview();
      else if (materialsOpen) setMaterialsOpen(false);
      else if (speedOpen) setSpeedOpen(false);
      else if (showPrompt) setShowPrompt(false);
      else if (cleared) setCleared(false);
      else exit();
      return true;
    });
    return () => subscription.remove();
  }, [pageLocked, setMaterialsOpen, setSpeedOpen, setShowPrompt, setCleared, previewMaterial, closePreview, materialsOpen, speedOpen, showPrompt, cleared, exit]));

  if (!plan || !shot || !reference) {
    return (
      <ScreenShell title="拍摄" back>
        <View style={styles.center}>
          <Text style={styles.missing}>镜头或参考视频不存在</Text>
        </View>
      </ScreenShell>
    );
  }

  const next = mode === 'round' && !readOnly ? nextInRound(db, planId, shotId) : null;
  const title = `镜头 ${String(currentIndex + 1).padStart(2, '0')} · ${shot.name}`;
  const allowExtra = showReference && !cleared && !readOnly && !speedOpen && !saving;
  const onExtra = () => {
    if (!allowExtra || locked.current || pageLocked()) return;
    locked.current = true;
    const handle = playerRef.current;
    // 已就绪时也可能被系统音频中断。加载期间保留用户的播放意图。
    const wasPlaying = playing && (handle?.player.status !== 'readyToPlay' || handle.player.playing);
    extra.current = { source, ms: handle?.positionMs() ?? shot.startMs, playing: wasPlaying, rate, launched: false };
    handle?.pause();
    setExtraPath(beginExtraCapture(planId, shotId));
  };
  const unlock = () => {
    locked.current = false;
    setOpeningCamera(false);
    setImporting(false);
    setSaving(false);
  };

  const onOpenCamera = async () => {
    if (locked.current || pageLocked() || readOnly) return;
    locked.current = true;
    setPosition(undefined);
    playerRef.current?.pause();
    setOpeningCamera(true);
    setShowPrompt(false);
    const requestId = newId('mat');
    try {
      if (Platform.OS === 'ios') {
        iosRequest.current = { requestId, launchId:newId('launch') };
        router.push({ pathname: '/capture', params: { planId, shotId, ...iosRequest.current } });
        return;
      }
      const video = await recordWithSystemCamera();
      if (!video) return unlock();
      clearUndo();
      saveCapture(
        () => createImport(planId, shotId, 'camera', video, requestId),
        id => { replay(id); unlock(); },
        unlock,
        showRetry,
      );
    } catch (error) {
      iosRequest.current = null;
      unlock();
      if (!handlePermissionError(error)) {
        const mapped = toCaptureError(error);
        Alert.alert('拍摄失败', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
      }
    }
  };

  const importBatch = async (requests: ImportRequest[]) => {
    const failed: ImportRequest[] = [];
    for (const request of requests) {
      try { await importVideo(request); }
      catch { failed.push(request); }
    }
    unlock();
    const message = `成功 ${requests.length - failed.length} 条，失败 ${failed.length} 条`;
    if (!failed.length) Alert.alert('导入完成', message);
    else Alert.alert(failed.length === requests.length ? '尚未存入当前镜头' : '部分导入成功', message, [
      { text: '稍后处理', style: 'cancel' },
      { text: '放弃失败项', style: 'destructive', onPress: () => {
        void Promise.all(failed.map(abandonImport)).catch(() => Alert.alert('未能清理临时文件'));
      } },
      { text: '重试失败项', onPress: () => {
        if (locked.current || pageLocked()) return;
        locked.current = true;
        setImporting(true);
        void importBatch(failed);
      } },
    ]);
  };

  const onImportOriginal = async () => {
    if (locked.current || pageLocked() || readOnly) return;
    locked.current = true;
    setPosition(undefined);
    setImporting(true);
    playerRef.current?.pause();
    try {
      const picked = await pickVideosFromLibrary();
      if (!picked.length) return unlock();
      await importBatch(picked.map((video) => createImport(planId, shotId, 'album', video)));
    } catch (error) {
      unlock();
      if (!handlePermissionError(error)) Alert.alert('导入失败', error instanceof Error ? error.message : '无法保存这些原片，请重试');
    }
  };

  const advance = (id: string | null) => {
    if (id) router.replace(`/plan/${planId}/shoot/${id}`);
    else router.dismissTo(`/plan/${planId}`);
  };

  const commit = async (operation: () => Promise<void>) => {
    if (locked.current || pageLocked() || readOnly) return;
    locked.current = true;
    setSaving(true);
    try {
      await operation();
    } catch (error) {
      unlock();
      Alert.alert('保存失败', error instanceof Error ? error.message : '请重试');
    }
  };

  const decide = (action: TakeAction) => commit(async () => {
    if (!previewMaterial) return unlock();
    const id = await useStore.getState().decideTake(previewMaterial.id, action, mode);
    if (action === 'pass' || action === 'confirm') advance(id);
    else {
      unlock();
      await onOpenCamera();
    }
  });

  const canUndo = undo && undo.planId === planId && undo.mode === mode && !readOnly;
  const undoLast = () => commit(async () => {
    if (!undo) return unlock();
    await useStore.getState().undoDecision();
    if (undo.shotId === shotId) {
      replay(undo.materialId);
      unlock();
    } else router.replace({ pathname: '/plan/[planId]/shoot/[shotId]',
      params: { planId, shotId: undo.shotId, mode, replayId: undo.materialId } });
  });

  if (previewMaterial) return (<>
    <TakeReview key={previewMaterial.id} material={previewMaterial} title={title}
      active={ready} busy={saving || openingCamera} justRecorded={justRecorded}
      retake={shot.retakeRequested} wrap={mode === 'wrap'} last={!next}
      onClose={closePreview} onExit={exit} onUndo={canUndo && undo?.materialId === previewId ? undoLast : undefined}
      onDecision={readOnly || ['missing', 'corrupt'].includes(previewMaterial.availability) ? undefined : decide} />
    {retryPanel}
  </>);

  const enterClear = () => {
    setCleared(true);
    setShowPrompt(false);
    setSpeedOpen(false);
    setMaterialsOpen(false);
  };

  const top = Math.max(insets.top, 12);
  const bottom = Math.max(insets.bottom, 16);

  return (
    <View style={styles.root} {...(!showReference || showPrompt || speedOpen || retryPanel ? {} : openPan.panHandlers)}>
      {retryPanel}
      {ready && !(materialsOpen && suspended) && <LoopVideo key={source}
        uri={reference.uri}
        startMs={shot.startMs}
        endMs={shot.endMs}
        initialPositionMs={position?.source === source ? position.ms : undefined}
        onError={position?.source === source ? pauseReference : undefined}
        autoPlay={false}
        loopRange={playing && showReference}
        playbackRate={rate}
        contentFit="cover"
        handleRef={playerRef}
        style={StyleSheet.absoluteFill}
      />}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => setPlaying((value) => !value)}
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
              onPress={exit} disabled={saving || openingCamera || importing || !!extraPath}
              hitSlop={8}
              style={styles.backBtn}
            >
              <Text style={styles.backGlyph}>‹</Text>
            </Pressable>
            <Text style={styles.loopText} numberOfLines={1}>
              {readOnly ? '已取消 · 仅查看' : mode === 'wrap' ? '收工检查 · 单镜补拍' :
                next ? `下一镜 · ${String(shots.indexOf(next) + 1).padStart(2, '0')}` : '本轮末镜'}
            </Text>
            {canUndo && <Pressable accessibilityRole="button" onPress={undoLast} hitSlop={8}>
              <Text style={styles.next}>撤销</Text>
            </Pressable>}
            {!readOnly && <Pressable accessibilityRole="button" accessibilityLabel={mode === 'wrap' ? '返回检查' : '跳过'}
              onPress={mode === 'wrap' ? exit : () => void commit(async () => advance(await useStore.getState().skipShot(planId, shotId)))} hitSlop={8}>
              <Text style={styles.next}>{mode === 'wrap' ? '返回检查' : '跳过'}</Text>
            </Pressable>}
          </View>

          <View style={[styles.sideTools, { top: top + 52, right: space.lg }]}>
            {allowExtra && <Pressable accessibilityRole="button" accessibilityLabel="加拍" onPress={onExtra}
              style={[styles.chip, styles.extra]}>
              <Text style={styles.extraText}>＋ 加拍</Text>
            </Pressable>}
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
            <Text style={styles.durationText}>{formatDuration(shot.endMs - shot.startMs)}</Text>
          </View>
          <View style={styles.playerBottom} pointerEvents="none">
            <View style={styles.titleRow}>
              <Text style={styles.refLabel} numberOfLines={1}>
                {title}
              </Text>
              {tags.slice(0, 2).map((tag) => <TagChip key={tag.id} name={tag.name} color={tag.color} />)}
            </View>
            <Text style={styles.refHint} numberOfLines={2}>
              {shot.note?.trim() ? shot.note : `参考：${reference.title} 的 ${formatDuration(shot.startMs)} – ${formatDuration(shot.endMs)}`}
            </Text>
          </View>

          {showPrompt ? (
            <View style={[styles.promptDock, { bottom: bottom + 132 }]}>
              <Teleprompter active={ready} onVoiceStart={() => { playerRef.current?.pause(); setPlaying(false); }}
                text={shot.note ?? ''} onChangeText={(text) => void updateShot(shot.id, { note: text }).catch(() => Alert.alert('提词保存失败'))}
                onClose={() => setShowPrompt(false)} />
            </View>
          ) : null}
        </>
      )}

      {!readOnly && <View style={[styles.shootArea, { bottom: bottom + (cleared ? 8 : 36) }]}>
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
      </View>}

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
          <Pressable accessibilityRole="button" accessibilityLabel="关闭素材列表" onPress={() => {if(!pageLocked()) setMaterialsOpen(false);}} style={styles.sheetScrim} />
          <View style={[styles.sheet, { paddingBottom: bottom }]}>
            <View style={styles.sheetHandle} {...closePan.panHandlers}>
              <View style={styles.handleBar} />
            </View>
            <SectionHeader title={`该镜头素材 ${materials.length}`} actionLabel="按时间排序" />
            {!readOnly && (materials.length > 0 ? <ReviewEntry plan={plan} shotId={shotId} gate={pk}>
              <PkEntry shot={shot} materials={materials} host={pk}/>
            </ReviewEntry> : <PkEntry shot={shot} materials={materials} host={pk}/>)}
            <ScrollView style={styles.sheetList} showsVerticalScrollIndicator={false}>
              {materials.length === 0 ? (
                <Text style={styles.emptyHint}>还没有素材。点「去拍摄」录一条，或点「从相册中选取」一次导入多条。</Text>
              ) : (
                materials.map((material) => (
                  <MaterialRow
                    key={material.id}
                    material={material}
                    gate={pk}
                    onPress={() => {
                      const release=pk.acquire();
                      if(!release) return;
                      previewLock.current=release;
                      if(!suspended) setPosition(undefined);
                      setJustRecorded(false);
                      setPreviewId(material.id);
                    }}
                    onDelete={readOnly ? undefined : () => {
                      const release=pk.acquire();
                      if(!release) return;
                      Alert.alert('删除素材？', '删除后文件也会从本地移除，不能恢复。', [
                        { text: '取消', style: 'cancel',onPress:release },
                        { text: '删除', style: 'destructive', onPress: () => void deleteMaterial(material.id).catch(() => Alert.alert('删除失败')).finally(release) },
                      ]);
                    }}
                  />
                ))
              )}
            </ScrollView>
          </View>
        </View>
      ) : null}

      <PkHost host={pk}/>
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
  sideTools: { position: 'absolute', alignItems: 'flex-end', gap: space.sm, zIndex: 2 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
  },
  chipText: { color: colors.white, fontSize: fontSize.xs },
  extra: { paddingVertical: space.sm, borderWidth: 1, borderColor: colors.accent },
  extraText: { color: colors.accent, fontSize: fontSize.sm, fontWeight: '600' },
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
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    top: '18%',
    left: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.overlay,
  },
  loopText: { color: colors.white, fontSize: fontSize.xs },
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
});
