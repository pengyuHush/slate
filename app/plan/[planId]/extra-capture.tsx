import { useFocusEffect, useLocalSearchParams, useNavigation, usePreventRemove, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ExtraPlayback } from '../../../src/components/ExtraPlayback';
import { useCaptureRetry } from '../../../src/components/CaptureRetry';
import { newId } from '../../../src/domain/ids';
import { CAPTURE_ERROR_MESSAGES, recordWithSystemCamera, toCaptureError } from '../../../src/lib/capture';
import { consumeRecording, createExtraImport } from '../../../src/lib/captureImport';
import { openExtraCamera, saveCapture, takeExtraCamera, takeExtraCapture } from '../../../src/lib/extraCapture';
import { handlePermissionError } from '../../../src/lib/permission-alert';
import { useStore } from '../../../src/store';
import { colors, radius, space, typography } from '../../../src/theme/design';

type Session = {
  step: 'initial' | 'camera' | 'saving' | 'playback' | 'exit';
  shotId?: string;
  referenceId?: string;
  requestId?: string;
  takeId?: string;
  expired?: boolean;
};

function foreground() {
  return AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
}

export default function ExtraCaptureScreen() {
  const params = useLocalSearchParams<{ planId: string; ticket?: string }>();
  const [{ planId, ticket }] = useState(() => ({ ...params }));
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const db = useStore(state => state.db);
  const plan = db.plans.find(p => p.id === planId);
  const [session, setSession] = useState<Session>({ step: 'initial' });
  const { showRetry, retryPanel } = useCaptureRetry();
  const [active, setActive] = useState(foreground);
  const [focused, setFocused] = useState(false);
  const entered = useRef(false);
  const opened = useRef<string | null>(null);
  const waitingIOS = useRef<ReturnType<typeof openExtraCamera> | null>(null);
  const returned = useRef(false);
  const { shotId, referenceId, step, takeId, requestId } = session;
  const take = plan?.extras?.find(t => t.id === takeId);
  const number = shotId && plan ? plan.editOrder.indexOf(shotId) + 1 : 0;
  const sourceLost = !plan || session.expired || (!!shotId && (!number ||
    !db.shots.some(s => s.id === shotId && s.planId === planId && !s.cancelled && s.referenceId === referenceId) ||
    !db.references.some(r => r.id === referenceId && r.planId === planId)));
  const backLabel = number ? `回到第 ${String(number).padStart(2, '0')} 镜` : '回清单';
  const blocked = step !== 'playback' && step !== 'exit';
  const playing = step === 'playback' && focused && active && !sourceLost;

  usePreventRemove(blocked, () => {});
  useLayoutEffect(() => {
    navigation.setOptions({ gestureEnabled: !blocked });
  }, [navigation, blocked]);

  const complete = useCallback((id: string, savedId?: string) => {
    setSession(s => {
      if (s.requestId !== id) return s;
      const next = savedId ?? s.takeId;
      return { ...s, requestId: undefined, takeId: next, step: next ? 'playback' : 'exit' };
    });
  }, [setSession]);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    setActive(foreground());
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    if (!entered.current) {
      entered.current = true;
      const entry = takeExtraCapture(planId, ticket);
      const source = useStore.getState().db.shots.find(s => s.planId === planId && s.id === entry?.shotId);
      if (entry && foreground()) {
        setSession({ step: 'camera', requestId: newId('mat'), shotId: entry.shotId, referenceId: source?.referenceId });
      } else setSession({ step: 'exit', expired: !entry });
    } else if (waitingIOS.current) {
      const {requestId:id,launchId} = waitingIOS.current;
      waitingIOS.current = null;
      takeExtraCamera(planId, id, launchId);
      complete(id, consumeRecording(id, { kind: 'extra', planId, launchId }));
    }
    return () => {
      subscription.remove();
      setFocused(false);
    };
  }, [complete, planId, ticket, setActive, setFocused, setSession]));

  // 先让旧回放进入暂停态，再打开相机。每次续拍使用新请求，失焦或切前台不会重开。
  useEffect(() => {
    if (step !== 'camera' || !requestId || opened.current === requestId) return;
    opened.current = requestId;
    const cancel = () => complete(requestId);
    const launch = async () => {
      if (!focused || !active || sourceLost) return cancel();
      if (Platform.OS === 'ios') {
        waitingIOS.current = openExtraCamera(planId, requestId);
        router.push({ pathname: '/capture', params: waitingIOS.current });
        return;
      }
      const video = await recordWithSystemCamera();
      if (!video) return cancel();
      useStore.getState().clearUndo();
      setSession(s => ({ ...s, step: 'saving' }));
      saveCapture(
        () => createExtraImport(planId, video, requestId),
        id => complete(requestId, id),
        cancel,
        showRetry,
      );
    };
    void launch().catch(error => {
      if (waitingIOS.current) takeExtraCamera(planId, requestId, waitingIOS.current.launchId);
      waitingIOS.current = null;
      if (!handlePermissionError(error)) {
        const mapped = toCaptureError(error);
        Alert.alert('拍摄失败', CAPTURE_ERROR_MESSAGES[mapped.code] ?? mapped.message);
      }
      cancel();
    });
  }, [active, complete, focused, planId, requestId, router, showRetry, sourceLost, step]);

  useEffect(() => {
    if (blocked || !focused || !active || returned.current) return;
    if (step !== 'exit' && take && !sourceLost) return;
    returned.current = true;
    if (!plan) router.dismissTo('/');
    else if (sourceLost) router.dismissTo(`/plan/${planId}`);
    else router.back();
  }, [active, blocked, focused, plan, planId, router, sourceLost, step, take]);

  const leave = () => setSession(s => s.step === 'playback' ? { ...s, step: 'exit' } : s);
  const continueCapture = () => {
    const id = newId('mat');
    setSession(s => s.step === 'playback' ? { ...s, step: 'camera', requestId: id } : s);
  };

  return <View style={[styles.root, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.md }]}>
    <StatusBar hidden />
    {take && <>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel={backLabel} disabled={!playing} onPress={leave}
          style={styles.back} hitSlop={8}>
          <Text style={typography.rowTitle}>‹ {backLabel}</Text>
        </Pressable>
        <Text style={typography.rowTitle}>临时加拍 · 第 {String(take.extraNo).padStart(2, '0')} 条</Text>
      </View>
      <ExtraPlayback take={take} active={playing} />
      {step === 'playback' && <>
        <Text style={styles.saved}>已存入临时加拍</Text>
        <View style={styles.row}>
          <Pressable accessibilityRole="button" disabled={!playing} onPress={continueCapture}
            style={[styles.button, styles.primary]}>
            <Text style={[typography.rowTitle, { color: colors.onAccent }]}>继续加拍</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={!playing} onPress={leave} style={styles.button}>
            <Text style={typography.rowTitle}>{backLabel}</Text>
          </Pressable>
        </View>
      </>}
    </>}
    {retryPanel}
    {blocked && !retryPanel && <View style={styles.waiting}>
      <ActivityIndicator color={colors.accent} />
      <Text style={typography.body}>{step === 'saving' ? '正在保存原片…' : '正在打开相机…'}</Text>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, paddingHorizontal: space.lg },
  back: { minHeight: 44, justifyContent: 'center' },
  button: { flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: colors.surface2 },
  primary: { backgroundColor: colors.accent },
  saved: { ...typography.body, textAlign: 'center', marginBottom: space.sm },
  waiting: { ...StyleSheet.absoluteFill, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center', gap: space.md },
});
