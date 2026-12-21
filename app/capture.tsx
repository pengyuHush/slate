import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { File } from 'expo-file-system';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CaptureFormatSheet, formatLabel } from '../src/components/capture/CaptureFormatSheet';
import { CaptureGrid } from '../src/components/capture/CaptureGrid';
import {
  CAPTURE_ERROR_MESSAGES,
  capturePreviewSupported,
  getCapturePreview,
  requestCapturePermissions,
  saveRecordingToGallery,
  toCaptureError,
  type CaptureFormat,
  type CapturePreviewHandle,
  type CapturePreviewProps,
  type CapturePosition,
  type RecordedVideo,
} from '../src/lib/capture';
import { openAppSettings } from '../src/lib/permissions';
import { useStore } from '../src/store';
import { colors, fontSize, radius, space } from '../src/theme/design';

type NativePreviewComponent = React.ComponentType<
  CapturePreviewProps & { ref?: React.Ref<CapturePreviewHandle> }
>;

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export default function CaptureScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const params = useLocalSearchParams<{ planId: string; shotId: string }>();
  const shotId = params.shotId;
  const shot = useStore((state) => state.db.shots.find((item) => item.id === shotId));
  const addMaterials = useStore((state) => state.addMaterials);

  const NativePreview = useMemo<NativePreviewComponent | null>(() => {
    if (!capturePreviewSupported()) return null;
    return getCapturePreview() as unknown as NativePreviewComponent;
  }, []);

  const previewRef = useRef<CapturePreviewHandle>(null);
  const finishingRef = useRef(false);
  const closeAfterStopRef = useRef(false);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied'>('checking');
  const [ready, setReady] = useState(false);
  const [formats, setFormats] = useState<CaptureFormat[]>([]);
  const [activeFormatId, setActiveFormatId] = useState<string | null>(null);
  const [position, setPosition] = useState<CapturePosition>('back');
  const [torch, setTorch] = useState(false);
  const [grid, setGrid] = useState(false);
  const [level, setLevel] = useState(true);
  const [roll, setRoll] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [exposure, setExposure] = useState(0);
  const [recording, setRecording] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [importing, setImporting] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (permission !== 'denied') return;
    let backgrounded = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') backgrounded = true;
      if (backgrounded && state === 'active') setPermission('checking');
    });
    return () => subscription.remove();
  }, [permission]);

  useEffect(() => {
    if (permission !== 'checking' || !capturePreviewSupported()) return;
    let cancelled = false;
    void requestCapturePermissions()
      .then((granted) => {
        if (cancelled) return;
        setPermission(granted ? 'granted' : 'denied');
      })
      .catch(() => {
        if (!cancelled) setPermission('denied');
      });
    return () => {
      cancelled = true;
    };
  }, [permission]);

  useEffect(() => {
    if (permission !== 'denied') return;
    Alert.alert('需要相机和麦克风权限', CAPTURE_ERROR_MESSAGES['permission-denied'], [
      { text: '返回', onPress: () => router.back() },
      { text: '去设置', onPress: () => void openAppSettings() },
    ]);
  }, [permission, router]);

  useEffect(
    () => () => {
      if (focusTimer.current) clearTimeout(focusTimer.current);
    },
    [],
  );

  const cleanupTemp = useCallback((uri: string | undefined) => {
    if (!uri) return;
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // 临时文件清理失败不影响入库结果
    }
  }, []);

  const finishRecording = useCallback(
    async (video: RecordedVideo) => {
      if (finishingRef.current) return;
      finishingRef.current = true;

      if (closeAfterStopRef.current) {
        cleanupTemp(video.uri);
        closeAfterStopRef.current = false;
        finishingRef.current = false;
        router.back();
        return;
      }

      setImporting(true);
      try {
        const result = await addMaterials(shotId, [{ ...video, sizeBytes: video.fileSize }]);
        if (result.added.length === 0) {
          throw new Error('入库失败，请重试');
        }
        try {
          await saveRecordingToGallery(video.uri);
        } catch {
          Alert.alert('未能保存到系统相册', '原片已保存到当前镜头。请检查照片添加权限和可用空间。', [
            { text: '知道了' },
            { text: '去设置', onPress: () => void openAppSettings() },
          ]);
        }
        router.back();
      } catch (error) {
        Alert.alert('保存失败', error instanceof Error ? error.message : '这段视频没有存进当前镜头，请重试');
      } finally {
        cleanupTemp(video.uri);
        setImporting(false);
        finishingRef.current = false;
      }
    },
    [addMaterials, cleanupTemp, router, shotId],
  );

  const onReady = (event: { formats: CaptureFormat[]; activeFormatId: string | null }) => {
    setFormats(event.formats);
    setActiveFormatId((current) => {
      if (current && event.formats.some((format) => format.id === current)) return current;
      return event.activeFormatId ?? event.formats[0]?.id ?? null;
    });
    setReady(true);
  };

  const onError = useCallback((event: { code: string; message: string }) => {
    const mapped = toCaptureError({ code: event.code, message: event.message });
    Alert.alert('相机出错', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
  }, []);

  const toggleRecord = async () => {
    if (importing) return;
    if (recording) {
      await previewRef.current?.stopRecording();
      return;
    }
    try {
      setDurationMs(0);
      await previewRef.current?.startRecording(activeFormatId ?? undefined);
    } catch (error) {
      const mapped = toCaptureError(error);
      Alert.alert('无法开始录制', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
    }
  };

  const close = () => {
    if (importing) return;
    if (recording) {
      Alert.alert('放弃这段录制？', '正在录制，关闭会丢弃这段视频。', [
        { text: '继续拍', style: 'cancel' },
        {
          text: '放弃',
          style: 'destructive',
          onPress: () => {
            closeAfterStopRef.current = true;
            void previewRef.current?.stopRecording();
          },
        },
      ]);
      return;
    }
    router.back();
  };

  const switchCamera = () => {
    if (recording || importing) return;
    setTorch(false);
    setPosition((current) => (current === 'back' ? 'front' : 'back'));
  };

  const toggleTorch = () => {
    if (position === 'front' || recording) return;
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

  if (!capturePreviewSupported() || !shot) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>这个页面只在 iOS 拍摄页可用</Text>
        <Pressable accessibilityRole="button" onPress={() => router.back()} style={styles.missingBtn}>
          <Text style={styles.missingBtnText}>返回</Text>
        </Pressable>
      </View>
    );
  }

  const top = Math.max(insets.top, 12);
  const bottom = Math.max(insets.bottom, 16);
  const activeFormat = formats.find((format) => format.id === activeFormatId);
  const formatText = activeFormat ? formatLabel(activeFormat) : '4K · 60';

  return (
    <View style={styles.root}>
      <StatusBar hidden />
      {permission === 'granted' && NativePreview ? (
        <NativePreview
          ref={previewRef}
          style={StyleSheet.absoluteFill}
          position={position}
          onReady={({ nativeEvent }) => onReady(nativeEvent)}
          onFormatChanged={({ nativeEvent }) => setActiveFormatId(nativeEvent.formatId)}
          onRecordingStarted={() => {
            setRecording(true);
            setDurationMs(0);
          }}
          onRecordingTick={({ nativeEvent }) => setDurationMs(nativeEvent.durationMs)}
          onRecordingFinished={({ nativeEvent: video }) => {
            setRecording(false);
            void finishRecording(video);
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
          镜头 {String(shot.index).padStart(2, '0')} · {shot.name}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="选择画质"
          onPress={() => setFormatOpen(true)}
          disabled={recording}
          style={styles.formatChip}
        >
          <Text style={styles.formatText}>{formatText}</Text>
        </Pressable>
      </View>

      <View style={[styles.sideRail, { top: top + 58 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="切换前后摄" onPress={switchCamera} style={styles.roundBtn}>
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
          accessibilityLabel={recording ? '停止录制' : '开始录制'}
          accessibilityState={{ busy: importing }}
          disabled={!ready || importing}
          onPress={() => void toggleRecord()}
          style={styles.recordOuter}
        >
          <View style={[styles.recordInner, recording && styles.recordInnerOn]} />
        </Pressable>

        <Text style={styles.hint}>
          {importing ? '正在保存原片…' : recording ? '再点一下停止' : '点按对焦 · 双击空白处开始录制'}
        </Text>
      </View>

      <CaptureFormatSheet
        visible={formatOpen}
        formats={formats}
        activeFormatId={activeFormatId}
        disabled={recording}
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
