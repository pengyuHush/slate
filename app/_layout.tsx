import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { recoverPendingCapture } from '../src/lib/camera';
import { backfillThumbnails } from '../src/lib/thumbs';
import { demoDb } from '../src/lib/web-demo';
import { useStore } from '../src/store';
import { colors, fontSize, radius, space } from '../src/theme/design';

/** 相机回来后 App 可能被重建，只补记一次，避免重复入库 */
let recoveryAttempted = false;
let thumbBackfillStarted = false;

export default function RootLayout() {
  const ready = useStore((state) => state.ready);
  const init = useStore((state) => state.init);
  const saveError = useStore((state) => state.saveError);
  const [bootError, setBootError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const lastSaveError = useRef<string | null>(null);

  useEffect(() => {
    init().catch((error: unknown) => {
      setBootError(error instanceof Error ? error.message : '本地数据加载失败');
    });
  }, [init]);

  // Web 预览：空库时塞演示数据，方便在浏览器里直接看 UI（原生端不执行）
  useEffect(() => {
    if (Platform.OS !== 'web' || !ready) return;
    const state = useStore.getState();
    if (state.db.plans.length > 0) return;
    useStore.setState({ db: demoDb() });
  }, [ready]);

  useEffect(() => {
    if (!ready || recoveryAttempted) return;
    recoveryAttempted = true;
    (async () => {
      const capture = await recoverPendingCapture();
      const state = useStore.getState();
      const shotId = state.db.lastShootShotId;
      if (capture && shotId) {
        await state.addMaterial(shotId, capture);
        state.setLastShootShot(null);
      }
    })().catch(() => undefined);
  }, [ready]);

  // 老数据没有封面时后台补齐（顺序执行，不阻塞启动）
  useEffect(() => {
    if (!ready || thumbBackfillStarted) return;
    thumbBackfillStarted = true;
    const state = useStore.getState();
    void backfillThumbnails(state.db, {
      setReferenceThumb: state.setReferenceThumb,
      setClipThumb: state.setClipThumb,
      setMaterialThumb: state.setMaterialThumb,
    }).catch(() => undefined);
  }, [ready]);

  // 落盘失败不能静默：否则用户以为拍完就存好了
  useEffect(() => {
    if (!saveError || lastSaveError.current === saveError) return;
    lastSaveError.current = saveError;
    Alert.alert('本地保存失败', `${saveError}\n\n请检查设备存储空间，必要时重启 App 后重试。`);
  }, [saveError]);

  const retry = () => {
    setRetrying(true);
    setBootError(null);
    init()
      .catch((error: unknown) => {
        setBootError(error instanceof Error ? error.message : '本地数据加载失败');
      })
      .finally(() => setRetrying(false));
  };

  if (bootError) {
    return (
      <View style={styles.errorScreen}>
        <Text style={styles.errorTitle}>本地数据读不出来</Text>
        <Text style={styles.errorText}>{bootError}</Text>
        <Text style={styles.errorHint}>
          数据文件可能损坏。App 会自动备份损坏的文件并从空库启动，原始文件留在 Slate 目录下的 db.corrupt-*.json。
        </Text>
        <Pressable accessibilityRole="button" onPress={retry} style={styles.retryBtn} disabled={retrying}>
          <Text style={styles.retryText}>{retrying ? '重试中…' : '重试'}</Text>
        </Pressable>
      </View>
    );
  }

  if (!ready) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
          animation: 'slide_from_right',
        }}
      />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  errorScreen: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: space.xl,
    justifyContent: 'center',
    gap: space.md,
  },
  errorTitle: { fontSize: fontSize.title, fontWeight: '700', color: colors.textPrimary },
  errorText: { fontSize: fontSize.body, color: colors.danger, lineHeight: 20 },
  errorHint: { fontSize: fontSize.sm, color: colors.textSecondary, lineHeight: 19 },
  retryBtn: {
    marginTop: space.md,
    alignSelf: 'flex-start',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: radius.xl,
    backgroundColor: colors.accent,
  },
  retryText: { color: colors.onAccent, fontSize: fontSize.lg, fontWeight: '600' },
});
