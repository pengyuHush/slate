import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, AppState, Keyboard, Linking, Modal, PermissionsAndroid, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View, type GestureResponderEvent, type TextInputProps,
} from 'react-native';
import speech from '../../modules/offline-speech';
import { colors, radius, space } from '../theme/design';

type Phase = 'permission' | 'loading' | 'recording' | 'finishing' | 'review' | 'empty' | 'error';
const titles: Record<Phase, string> = {
  permission: '正在申请麦克风权限',
  loading: '正在准备离线中文识别…',
  recording: '正在听 · 最长 60 秒',
  finishing: '正在整理文字…',
  review: '确认识别结果',
  empty: '没听清，请再说一次',
  error: '语音输入失败，请检查麦克风和可用空间',
};
let serial = 0;

type Props = TextInputProps & { voiceLabel: string; onVoiceStart?: () => void; grow?: boolean };

export function VoiceInput({ voiceLabel, onVoiceStart, grow, ...props }: Props) {
  const [phase, setPhase] = useState<Phase | null>(null);
  const [text, setText] = useState('');
  const session = useRef<string | null>(null);

  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const touch = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout>; held: boolean } | null>(null);
  const listening = useRef(false);
  const clearTouch = useCallback(() => {
    if (touch.current) clearTimeout(touch.current.timer);
    touch.current = null;
  }, []);

  const cancel = useCallback(() => {
    clearTouch();
    const id = session.current;
    session.current = null;
    listening.current = false;
    if (id) speech?.stop(id, true);
    setPhase(null);
    setText('');
  }, [clearTouch]);

  useEffect(() => {
    if (!phase) return;
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background' && phase !== 'permission' && phase !== 'review') cancel();
    });
    return () => listener.remove();
  }, [phase, cancel]);

  useEffect(() => () => {
    clearTouch();
    const id = session.current;
    session.current = null;
    listening.current = false;
    if (id) speech?.stop(id, true);
  }, [clearTouch]);

  const start = async () => {
    if (!speech || session.current || phase || props.editable === false) return;
    const gesture = touch.current;
    const id = String(++serial);
    session.current = id;
    setPhase('permission');
    setText('');
    Keyboard.dismiss();
    let listener: { remove: () => void } | undefined;
    try {
      const granted = Platform.OS === 'android'
        ? await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO) === PermissionsAndroid.RESULTS.GRANTED
        : await speech.requestPermission();
      if (id !== session.current) return;
      if (!granted) {
        setPhase(null);
        Alert.alert('需要麦克风权限', '可以继续用键盘输入，也可以在设置里允许使用麦克风。', [
          { text: '继续打字' }, { text: '去设置', onPress: () => void Linking.openSettings() },
        ]);
        return;
      }
      if (touch.current !== gesture || !gesture?.held || AppState.currentState === 'background') {
        setPhase(null);
        return;
      }
      onVoiceStart?.();
      setPhase('loading');
      listener = speech.addListener('onSpeech', (event) => {
        if (event.id !== session.current) return;
        setPhase((old) => old === 'loading' ? 'recording' : old);
        setText(event.text);
      });
      if (!speech.reserve(id)) throw new Error('busy');
      listening.current = true;
      const value = (await speech.listen(id)).trim();
      if (session.current !== id) return;
      clearTouch();
      setText(value);
      setPhase(value ? 'review' : 'empty');
    } catch {
      if (session.current === id) setPhase('error');
    } finally {
      listener?.remove();
      if (session.current === id) {
        listening.current = false;
        session.current = null;
      }
    }
  };

  const apply = (append: boolean) => {
    const prefix = append && props.value ? props.value + (props.multiline ? '\n' : '') : '';
    props.onChangeText?.(prefix + text);
    cancel();
  };

  const begin = ({ nativeEvent }: GestureResponderEvent) => {
    if (touch.current || phase || props.editable === false) return;
    const timer = setTimeout(() => {
      if (!touch.current) return;
      touch.current.held = true;
      void start();
    }, 380);
    touch.current = { x: nativeEvent.pageX, y: nativeEvent.pageY, held: false, timer };
  };
  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const t = touch.current;
    if (t && !t.held && Math.hypot(nativeEvent.pageX - t.x, nativeEvent.pageY - t.y) > 10) clearTouch();
  };
  const end = () => {
    const t = touch.current;
    clearTouch();
    if (!t) return;
    if (!t.held) {
      if (!focused) input.current?.focus();
      return;
    }
    if (!listening.current || !session.current) return;
    setPhase('finishing');
    speech?.stop(session.current, false);
  };

  if (!speech?.reserve || props.editable === false) return <TextInput {...props} />;
  const active = phase === 'loading' || phase === 'recording' || phase === 'finishing';
  return (
    <View style={grow && styles.grow} onTouchStart={begin} onTouchMove={move}
      onTouchEnd={end} onTouchCancel={() => touch.current?.held ? cancel() : clearTouch()}>
      <TextInput {...props} ref={input} style={[props.style, grow && styles.inner, styles.input]}
        accessibilityLabel={props.accessibilityLabel ?? voiceLabel} accessibilityHint="轻点打字，长按说话，松开结束"
        onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); props.onBlur?.(e); }} />
      {!focused && <View style={StyleSheet.absoluteFill} collapsable={false} />}
      <View pointerEvents="none" style={styles.mic}>
        <View style={styles.capsule} /><View style={styles.arc} /><View style={styles.stem} />
      </View>
      {active && (
        <View pointerEvents="none" style={styles.banner}>
          <Text style={styles.hint} numberOfLines={1}>
            {phase === 'recording' ? (text || '正在听') + ' · 松开结束' : titles[phase]}
          </Text>
        </View>
      )}
      {phase && !active && phase !== 'permission' && (
        <Modal visible transparent animationType="fade" onRequestClose={cancel}>
          <View style={styles.overlay}>
            <View style={styles.sheet}>
              <Text style={styles.heading}>{voiceLabel} · {titles[phase]}</Text>
              <ScrollView style={styles.transcript}>
                <Text style={styles.body}>{text || '关闭后长按输入框重试'}</Text>
              </ScrollView>
              <View style={styles.actions}>
                <Pressable onPress={cancel} hitSlop={8}><Text style={styles.body}>取消</Text></Pressable>
                {phase === 'review' && !!props.value &&
                  <Pressable onPress={() => apply(true)}><Text style={styles.label}>追加</Text></Pressable>}
                {phase === 'review' &&
                  <Pressable onPress={() => apply(false)}><Text style={styles.label}>{props.value ? '替换' : '填入'}</Text></Pressable>}
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  inner: { flex: 0 },
  input: { paddingRight: 54 },
  capsule: { width: 8, height: 13, borderRadius: 4, backgroundColor: '#92969E' },
  arc: { width: 16, height: 10, borderWidth: 2, borderTopWidth: 0, borderColor: '#92969E', borderBottomLeftRadius: 8, borderBottomRightRadius: 8, marginTop: -7 },
  stem: { width: 2, height: 4, backgroundColor: '#92969E' },
  banner: { ...StyleSheet.absoluteFill, backgroundColor: colors.surface, borderRadius: 8, justifyContent: 'center', paddingHorizontal: 10 },
  hint: { color: colors.accent, fontSize: 14 },
  mic: { position: 'absolute', right: 0, top: 0, width: 50, height: 44, justifyContent: 'center', alignItems: 'center' },
  label: { color: colors.accent, fontWeight: '600', fontSize: 14, paddingVertical: 9 },
  overlay: { flex: 1, justifyContent: 'center', padding: space.xl, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, padding: space.lg, gap: space.md, borderRadius: radius.xl },
  heading: { color: colors.white, fontSize: 16, fontWeight: '600' },
  transcript: { minHeight: 56, maxHeight: 200 },
  body: { color: colors.textSecondary, fontSize: 15, lineHeight: 23 },
  actions: { flexDirection: 'row', gap: space.lg, alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap' },
});
