import { useFocusEffect, useLocalSearchParams, useNavigation, usePreventRemove, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { File } from 'expo-file-system';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CaptureFormatSheet, formatLabel } from '../src/components/capture/CaptureFormatSheet';
import { CaptureGrid } from '../src/components/capture/CaptureGrid';
import {
  CAPTURE_ERROR_MESSAGES,
  capturePreviewSupported,
  getCapturePreview,
  requestCapturePermissions,
  toCaptureError,
  type CaptureFormat,
  type CapturePreviewHandle,
  type CapturePreviewProps,
  type CapturePosition,
  type RecordedVideo,
} from '../src/lib/capture';
import { openAppSettings } from '../src/lib/permissions';
import { createExtraImport, createImport, deliverRecording } from '../src/lib/captureImport';
import { saveCapture, takeExtraCamera } from '../src/lib/extraCapture';
import { newId } from '../src/domain/ids';
import { useStore } from '../src/store';
import { colors, fontSize, radius, space } from '../src/theme/design';

type NativePreviewComponent = React.ComponentType<
  CapturePreviewProps & { ref?: React.Ref<CapturePreviewHandle> }
>;
type Phase = 'ready' | 'starting' | 'recording' | 'saving' | 'discarding' | 'checking' | 'importing' | 'leaving';

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export default function CaptureScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const params = useLocalSearchParams<{ planId: string; shotId?: string; requestId?: string; kind?: string; launchId?:string }>();
  const [{ planId, shotId = '', kind, requestId, launchId = '' }] = useState(() => ({ ...params, requestId: params.requestId ?? newId('mat') }));
  const extra = kind === 'extra' && !shotId;
  const plan = useStore(state => state.db.plans.find(p => p.id === planId));
  const shot = useStore(state => state.db.shots.find(s => s.id === shotId && s.planId === planId && !s.cancelled));
  const number = (plan?.editOrder.indexOf(shotId) ?? -1) + 1;
  const valid = capturePreviewSupported() && !!plan && (extra || ((!kind || kind === 'shot') && !!shot && number > 0));
  const clearUndo = useStore((state) => state.clearUndo);

  const NativePreview = useMemo<NativePreviewComponent | null>(() => {
    if (!capturePreviewSupported()) return null;
    return getCapturePreview() as unknown as NativePreviewComponent;
  }, []);

  const previewRef = useRef<CapturePreviewHandle>(null);
  const authorized = useRef(false);
  const recordingId = useRef<string | null>(null);
  const issued = useRef<string | null>(null);
  const stopSequence = useRef(0);
  const returned = useRef(false);
  const [phase, setPhase] = useState<Phase>('ready');
  const current = useRef<Phase>('ready');
  const transition = useCallback((next: Phase) => {
    current.current = next;
    setPhase(next);
  }, []);
  const locked = phase !== 'ready' && phase !== 'leaving';
  const recording = phase === 'recording';
  const saving = phase === 'saving' || phase === 'importing';
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [ready, setReady] = useState(false);
  const [focused, setFocused] = useState(false);
  const inFront = useRef(false);
  const [sessionError, setSessionError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [suspect, setSuspect] = useState<RecordedVideo | null>(null);
  const [formats, setFormats] = useState<CaptureFormat[]>([]);
  const [activeFormatId, setActiveFormatId] = useState<string | null>(null);
  const [position, setPosition] = useState<CapturePosition>('back');
  const [torch, setTorch] = useState(false);
  const [grid, setGrid] = useState(false);
  const [level, setLevel] = useState(true);
  const [roll, setRoll] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [exposure, setExposure] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [active, setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const [formatOpen, setFormatOpen] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);

  // 导航拦截与手势配置在 layout 阶段生效。启动和最终返回放在之后的 effect。
  usePreventRemove(locked, () => {});
  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: !locked });
  }, [navigation, locked]);

  useFocusEffect(useCallback(() => {
    inFront.current = true;
    setFocused(true);
    return () => {
      inFront.current = false;
      setFocused(false);
    };
  }, []));

  useEffect(() => {
    if (phase !== 'leaving' || !active || !focused || !inFront.current || returned.current) return;
    returned.current = true;
    if ((extra && !authorized.current) || !router.canGoBack()) router.dismissTo(plan ? `/plan/${planId}` : '/');
    else router.back();
  }, [active, focused, extra, phase, plan, planId, router]);

  useEffect(() => {
    let backgrounded = false;
    const subscription = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      if (state === 'background') backgrounded = true;
      if (backgrounded && state === 'active' && !extra) {
        backgrounded = false;
        setPermission(p => p === 'denied' ? 'checking' : p);
      }
    });
    return () => subscription.remove();
  }, [extra]);

  useEffect(() => {
    if (permission !== 'checking' || !valid) return;
    let cancelled = false;
    const check = async () => {
      if (extra && !authorized.current) {
        if (!takeExtraCamera(planId, requestId, launchId)) return transition('leaving');
        authorized.current = true;
      }
      const granted = await requestCapturePermissions().catch(() => false);
      if (cancelled || current.current !== 'ready') return;
      setPermission(granted ? 'granted' : 'denied');
      if (granted) return;
      if (extra) transition('leaving');
      Alert.alert('需要相机和麦克风权限', CAPTURE_ERROR_MESSAGES['permission-denied'], [
        { text: '返回', onPress: () => { if (current.current === 'ready') transition('leaving'); } },
        { text: '去设置', onPress: () => void openAppSettings() },
      ]);
    };
    void check();
    return () => {
      cancelled = true;
    };
  }, [extra, launchId, permission, planId, requestId, transition, valid]);

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  const cleanupTemp = (uri: string) => {
    if (!/^file:\/\/[^?#]*\/tmp\/capture-[\w-]+\.mov$/.test(uri)) return;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // 临时文件清理失败不影响入库结果
    }
  };

  const finishRecording = ({ recordingId: id, ...video }: RecordedVideo & { recordingId: string }) => {
    if (!id || id !== recordingId.current) return;
    recordingId.current = null;
    if (current.current === 'discarding') {
      cleanupTemp(video.uri);
      return transition('leaving');
    }
    if (current.current === 'starting') clearUndo();
    if (video.warning) {
      setSuspect(video);
      return transition('checking');
    }
    importRecording(video);
  };

  const importRecording = (video: RecordedVideo) => {
    transition('importing');
    saveCapture(
      () => extra ? createExtraImport(planId, video, requestId) : createImport(planId, shotId, 'camera', video, requestId),
      (materialId, request) => {
        try {
          deliverRecording(request, materialId, launchId);
        } catch {
          Alert.alert('未能打开回放', '原片归属已变化，请回到原计划核对。');
        }
        transition('leaving');
      },
      () => transition('leaving'),
    );
  };

  const resolveWarning = (keep: boolean) => {
    if (!suspect || current.current !== 'checking' || !active || !inFront.current) return;
    setSuspect(null);
    if (keep) return importRecording(suspect);
    cleanupTemp(suspect.uri);
    transition('ready');
  };

  const onReady = (event: { formats: CaptureFormat[]; activeFormatId: string | null; position?: CapturePosition }) => {
    if (event.position && event.position !== position) return;
    setSessionError('');
    setFormats(event.formats);
    setActiveFormatId((current) => {
      if (current && event.formats.some((format) => format.id === current)) return current;
      return event.activeFormatId ?? event.formats[0]?.id ?? null;
    });
    setReady(true);
  };

  const onError = (event: { code: string; message: string }) => {
    const mapped = toCaptureError({ code: event.code, message: event.message });
    setReady(false);
    setFormatOpen(false);
    setSessionError(event.message || CAPTURE_ERROR_MESSAGES[mapped.code]);
  };

  useEffect(() => {
    const id = recordingId.current;
    const preview = previewRef.current;
    if (phase !== 'starting' || !id || issued.current === id || !preview) return;
    issued.current = id;
    const start = async () => {
      try {
        await preview.startRecording(id, activeFormatId ?? undefined);
      } catch (error) {
        if (recordingId.current !== id || current.current !== 'starting') return;
        recordingId.current = null;
        transition('ready');
        const mapped = toCaptureError(error);
        Alert.alert('无法开始录制', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
      }
    };
    void start();
  }, [activeFormatId, phase, transition]);

  const stop = async (id: string, intent: 'saving' | 'discarding') => {
    const preview = previewRef.current;
    if (current.current !== 'recording' || recordingId.current !== id || !preview) return;
    const sequence = ++stopSequence.current;
    transition(intent);
    try {
      await preview.stopRecording(id);
    } catch {
      // 原生可能已结束甚至已经投递终态。只有核实仍在录制才允许重新停录。
      const waiting = () => recordingId.current === id && sequence === stopSequence.current && current.current === intent;
      const check = async () => {
        if (!waiting()) return;
        try {
          const stillRecording = await preview.isRecording(id);
          if (!waiting() || !stillRecording) return;
          transition('recording');
          Alert.alert('未能停止录制', '相机仍在录制，请再点一次停止。');
        } catch {
          if (waiting()) Alert.alert('暂时无法确认录制状态', '请重新确认相机是否仍在录制。', [
            { text: '重新确认', onPress: () => void check() },
          ]);
        }
      };
      await check();
    }
  };

  const toggleRecord = () => {
    if (current.current === 'recording' && recordingId.current) return void stop(recordingId.current, 'saving');
    if (!active || !inFront.current || !ready || !valid || current.current !== 'ready' || !previewRef.current) return;
    recordingId.current = newId('rec');
    setDurationMs(0);
    transition('starting');
  };

  const close = () => {
    const id = recordingId.current;
    if (current.current === 'recording' && id) {
      const sequence = stopSequence.current;
      Alert.alert('放弃这段录制？', '正在录制，关闭会丢弃这段视频。', [
        { text: '继续拍', style: 'cancel' },
        { text: '放弃', style: 'destructive', onPress: () => {
          if (sequence === stopSequence.current) void stop(id, 'discarding');
        } },
      ]);
      return;
    }
    if (current.current === 'ready') transition('leaving');
  };

  const switchCamera = () => {
    if (current.current !== 'ready' || (!ready && !sessionError)) return;
    setReady(false);
    setSessionError('');
    setTorch(false);
    setZoom(1);
    setExposure(0);
    setPosition((current) => (current === 'back' ? 'front' : 'back'));
  };

  const toggleTorch = () => {
    if (position === 'front' || current.current !== 'ready') return;
    const next = !torch;
    setTorch(next);
    void previewRef.current?.setTorch(next).catch(() => setTorch(false));
  };

  const changeZoom = (next: number) => {
    setZoom(next);
    void previewRef.current?.setZoom(next).catch(() => undefined);
  };

  const changeExposure = (delta: number) => {
    const next = Math.max(-2, Math.min(2, Math.round((exposure + delta) * 10) / 10));
    setExposure(next);
    void previewRef.current?.setExposureBias(next).catch(() => undefined);
  };

  const focusAt = (x: number, y: number) => {
    setFocusPoint({ x, y });
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocusPoint(null), 900);
    void previewRef.current?.focusAt(x, y).catch(() => undefined);
  };

  if (!valid && !locked) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>这个页面只在 iOS 拍摄页可用</Text>
        <Pressable accessibilityRole="button" onPress={close} style={styles.missingBtn}>
          <Text style={styles.missingBtnText}>返回</Text>
        </Pressable>
      </View>
    );
  }

  const top = Math.max(insets.top, 12);
  const bottom = Math.max(insets.bottom, 16);
  const activeFormat = formats.find((format) => format.id === activeFormatId);
  const formatText = ready && activeFormat ? formatLabel(activeFormat) : '画质';

  return (
    <View style={styles.root}>
      <StatusBar hidden />
      {permission === 'granted' && NativePreview ? (
        <NativePreview
          key={attempt}
          ref={previewRef}
          style={StyleSheet.absoluteFill}
          position={position}
          onReady={({ nativeEvent }) => onReady(nativeEvent)}
          onFormatChanged={({ nativeEvent }) => setActiveFormatId(nativeEvent.formatId)}
          onRecordingStarted={({ nativeEvent }) => {
            if (nativeEvent.recordingId !== recordingId.current || current.current !== 'starting') return;
            clearUndo();
            transition('recording');
          }}
          onRecordingTick={({ nativeEvent }) => {
            if (nativeEvent.recordingId === recordingId.current) setDurationMs(nativeEvent.durationMs);
          }}
          onRecordingFinished={({ nativeEvent }) => finishRecording(nativeEvent)}
          onRecordingFailed={({ nativeEvent }) => {
            if (!nativeEvent.recordingId || nativeEvent.recordingId !== recordingId.current) return;
            recordingId.current = null;
            if (current.current === 'discarding') return transition('leaving');
            transition('ready');
            Alert.alert('录制失败', nativeEvent.message || '请重新录制。');
          }}
          onError={({ nativeEvent }) => onError(nativeEvent)}
          onTilt={({ nativeEvent }) => setRoll(nativeEvent.rollDegrees)}
        />
      ) : (
        <View style={styles.permissionBox}>
          {permission === 'checking' ? (
            <>
              <ActivityIndicator color={colors.accent} />
              <Text style={styles.permissionText}>正在打开相机…</Text>
            </>
          ) : (
            <>
              <Text style={styles.permissionText}>需要相机和麦克风权限才能拍摄</Text>
              <Pressable accessibilityRole="button" onPress={() => void openAppSettings()} style={styles.permissionBtn}>
                <Text style={styles.permissionBtnText}>去设置</Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      <CaptureGrid grid={grid} level={level} rollDegrees={roll} />

      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={(event) => {
          const { locationX, locationY } = event.nativeEvent;
          focusAt(locationX / Math.max(1, window.width), locationY / Math.max(1, window.height));
        }}
        accessibilityLabel="点按对焦"
      />

      {focusPoint ? (
        <View pointerEvents="none" style={[styles.focusReticle, { left: focusPoint.x - 28, top: focusPoint.y - 28 }]} />
      ) : null}

      <View style={[styles.topBar, { top }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="关闭相机" onPress={close} style={styles.roundBtn}>
          <Text style={styles.roundGlyph}>✕</Text>
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {extra ? `临时加拍 · ${plan?.title ?? ''}` : `镜头 ${String(number).padStart(2, '0')} · ${shot?.name ?? ''}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="选择画质"
          onPress={() => setFormatOpen(true)}
          disabled={!ready || phase !== 'ready'}
          style={styles.formatChip}
        >
          <Text style={styles.formatText}>{formatText}</Text>
        </Pressable>
      </View>

      <View style={[styles.sideRail, { top: top + 58 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="切换前后摄" onPress={switchCamera}
          disabled={phase !== 'ready' || (!ready && !sessionError)} style={styles.roundBtn}>
          <Text style={styles.sideGlyph}>⟳</Text>
        </Pressable>
        {position === 'back' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="闪光灯"
            onPress={toggleTorch}
            style={[styles.roundBtn, torch && styles.roundBtnOn]}
          >
            <Text style={[styles.sideGlyph, torch && styles.sideGlyphOn]}>⚡︎</Text>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="网格"
          onPress={() => setGrid((value) => !value)}
          style={[styles.roundBtn, grid && styles.roundBtnOn]}
        >
          <Text style={[styles.sideGlyph, grid && styles.sideGlyphOn]}>▦</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="水平仪"
          onPress={() => setLevel((value) => !value)}
          style={[styles.roundBtn, level && styles.roundBtnOn]}
        >
          <Text style={[styles.sideGlyph, level && styles.sideGlyphOn]}>━</Text>
        </Pressable>
      </View>

      <View style={[styles.bottomBar, { bottom }]}>
        <View style={styles.zoomRow}>
          {[1, 2].map((factor) => (
            <Pressable
              key={factor}
              accessibilityRole="button"
              accessibilityLabel={`变焦 ${factor}x`}
              onPress={() => changeZoom(factor)}
              style={[styles.zoomChip, zoom === factor && styles.zoomChipOn]}
            >
              <Text style={[styles.zoomText, zoom === factor && styles.zoomTextOn]}>{factor}x</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.exposureRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="降低曝光" onPress={() => changeExposure(-0.5)} style={styles.exposureBtn}>
            <Text style={styles.exposureGlyph}>−</Text>
          </Pressable>
          <Text style={styles.exposureText}>EV {exposure > 0 ? `+${exposure.toFixed(1)}` : exposure.toFixed(1)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="提高曝光" onPress={() => changeExposure(0.5)} style={styles.exposureBtn}>
            <Text style={styles.exposureGlyph}>＋</Text>
          </Pressable>
        </View>

        <Text style={styles.duration}>{recording ? formatClock(durationMs) : ' '}</Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={recording || saving || phase === 'discarding' ? '停止录制' : '开始录制'}
          accessibilityState={{ busy: locked && !recording }}
          disabled={!active || !focused || (!recording && (!ready || phase !== 'ready'))}
          onPress={() => void toggleRecord()}
          style={styles.recordOuter}
        >
          <View style={[styles.recordInner, recording && styles.recordInnerOn]} />
        </Pressable>

        <Text style={styles.hint}>
          {saving ? '正在保存原片…' : phase === 'discarding' ? '正在放弃录制…' : phase === 'starting' ? '正在启动录制…'
            : recording ? '再点一下停止' : !ready ? '正在等待相机就绪…' : '点按对焦 · 点录制键开始录制'}
        </Text>
      </View>

      {sessionError && phase === 'ready' ? (
        <View style={styles.notice}>
          <Text style={styles.permissionText}>{sessionError}</Text>
          <Pressable accessibilityRole="button" style={styles.permissionBtn} onPress={() => {
            if (current.current !== 'ready') return;
            setSessionError('');
            setTorch(false);
            setAttempt(value => value + 1);
          }}>
            <Text style={styles.permissionBtnText}>重试相机</Text>
          </Pressable>
        </View>
      ) : null}
      {suspect ? (
        <View style={[styles.permissionBox, styles.warning]} accessibilityViewIsModal>
          <Text style={styles.title}>这条录制需要检查</Text>
          <Text style={styles.permissionText}>{suspect.warning}</Text>
          <Pressable accessibilityRole="button" style={styles.permissionBtn} onPress={() => resolveWarning(true)}>
            <Text style={styles.permissionBtnText}>保留原片</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.missingBtn} onPress={() => resolveWarning(false)}>
            <Text style={styles.missingBtnText}>放弃并重拍</Text>
          </Pressable>
        </View>
      ) : null}

      <CaptureFormatSheet
        visible={formatOpen}
        formats={formats}
        activeFormatId={activeFormatId}
        disabled={phase !== 'ready'}
        onClose={() => setFormatOpen(false)}
        onSelect={(format) => {
          setActiveFormatId(format.id);
          setFormatOpen(false);
          void previewRef.current?.setFormat(format.id).catch((error) => {
            const mapped = toCaptureError(error);
            Alert.alert('切换失败', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  warning: { zIndex: 5, backgroundColor: 'rgba(0,0,0,0.93)', padding: space.xl },
  notice: { position:'absolute', top:'32%', left:space.xl, right:space.xl, alignItems:'center',
    backgroundColor:'rgba(0,0,0,0.84)', padding:space.lg, borderRadius:radius.md, gap:space.md, zIndex:4 },
  missing: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, backgroundColor: colors.bg },
  missingText: { color: colors.textSecondary, fontSize: fontSize.body },
  missingBtn: { paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: colors.surface },
  missingBtnText: { color: colors.textPrimary, fontSize: fontSize.body },
  permissionBox: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: space.md },
  permissionText: { color: colors.textSecondary, fontSize: fontSize.body },
  permissionBtn: { paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: colors.accent },
  permissionBtnText: { color: colors.onAccent, fontSize: fontSize.body, fontWeight: '700' },
  topBar: { position: 'absolute', left: space.lg, right: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm, zIndex: 3 },
  title: { flex: 1, color: colors.white, fontSize: fontSize.body, fontWeight: '600', textAlign: 'center' },
  roundBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundBtnOn: { backgroundColor: colors.accentSoft },
  roundGlyph: { color: colors.white, fontSize: 18 },
  sideGlyph: { color: colors.white, fontSize: 17 },
  sideGlyphOn: { color: colors.accent },
  formatChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.45)' },
  formatText: { color: colors.white, fontSize: fontSize.xs, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sideRail: { position: 'absolute', right: space.lg, gap: space.sm, zIndex: 3 },
  focusReticle: { position: 'absolute', width: 56, height: 56, borderRadius: 6, borderWidth: 1.5, borderColor: colors.tagAmber },
  bottomBar: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: space.sm, zIndex: 3 },
  zoomRow: { flexDirection: 'row', gap: space.sm },
  zoomChip: { width: 44, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  zoomChipOn: { backgroundColor: colors.accent },
  zoomText: { color: colors.white, fontSize: fontSize.xs, fontWeight: '600' },
  zoomTextOn: { color: colors.onAccent },
  exposureRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  exposureBtn: { width: 34, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  exposureGlyph: { color: colors.white, fontSize: 16, fontWeight: '700' },
  exposureText: { color: colors.white, fontSize: fontSize.xs, fontVariant: ['tabular-nums'], minWidth: 64, textAlign: 'center' },
  duration: { color: colors.white, fontSize: fontSize.body, fontVariant: ['tabular-nums'], height: 18 },
  recordOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: colors.accent },
  recordInnerOn: { width: 28, height: 28, borderRadius: 6, backgroundColor: colors.danger },
  hint: { color: colors.textSecondary, fontSize: fontSize.xs },
});
