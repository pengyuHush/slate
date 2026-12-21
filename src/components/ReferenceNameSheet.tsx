import { VoiceInput } from './VoiceInput';
import React, { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fontSize, radius, space } from '../theme/design';
import { PrimaryButton } from './PrimaryButton';

/**
 * 命名卡盖在当前页上，而不是独立 Modal。
 * Android 弹窗是另一扇窗口，输入法的高度事件到不了那一层，卡片会沉到键盘下面。
 * 窗口本身已经被输入法压缩时不再重复垫高。
 */
function useSheetLift() {
  const [lift, setLift] = useState(0);
  const fullHeight = useRef(0);
  const layoutHeight = useRef(0);
  const keyboardHeight = useRef(0);

  const sync = () => {
    const shrunk = fullHeight.current > 0 ? Math.max(0, fullHeight.current - layoutHeight.current) : 0;
    setLift(Math.max(0, keyboardHeight.current - shrunk));
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    layoutHeight.current = height;
    if (keyboardHeight.current === 0) fullHeight.current = height;
    sync();
  };

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const metrics = typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : undefined;
    if (metrics && metrics.height > 0) {
      keyboardHeight.current = metrics.height;
      sync();
    }
    const show = Keyboard.addListener(showEvent, (event) => {
      keyboardHeight.current = Math.max(0, event.endCoordinates.height);
      sync();
    });
    const hide = Keyboard.addListener(hideEvent, () => {
      keyboardHeight.current = 0;
      setLift(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return { lift, onLayout };
}

export interface ReferenceNameSheetProps {
  visible: boolean;
  heading: string;
  kind?: 'video' | 'clip';
  defaultName: string;
  saving?: boolean;
  onCancel: () => void;
  onSave: (name: string) => void;
}

/** 导入或修改参考视频时的命名卡：默认名称可改 */
export function ReferenceNameSheet({
  visible,
  heading,
  kind = 'video',
  defaultName,
  saving = false,
  onCancel,
  onSave,
}: ReferenceNameSheetProps) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);
  const { lift, onLayout } = useSheetLift();
  const insets = useSafeAreaInsets();
  // Android 上报的键盘高度已经扣过导航栏，全屏卡片要加回去，否则输入框还是贴着键盘。
  const liftWithBar = lift > 0 && Platform.OS === 'android' ? lift + insets.bottom : lift;

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!saving) onCancel();
      return true;
    });
    return () => sub.remove();
  }, [onCancel, saving, visible]);

  const submit = () => {
    const next = name.trim();
    if (!next) {
      setError(kind === 'clip' ? '给镜头起个名字' : '给视频起个名字');
      return;
    }
    onSave(next);
  };

  if (!visible) return null;

  return (
      <View style={[styles.backdrop, liftWithBar > 0 && { paddingBottom: liftWithBar }]} onLayout={onLayout} accessibilityViewIsModal>
        <Pressable style={styles.backdropTouch} onPress={saving ? undefined : onCancel} accessibilityLabel="关闭命名窗口" />
        <View style={[styles.sheet, liftWithBar > 0 && { paddingBottom: space.lg }]}>
          <Text style={styles.title}>{heading}</Text>
          <Text style={styles.hint}>{kind === 'clip' ? '修改后同步更新镜头库和参考镜头清单' : '默认使用相册里的文件名，可以改成更好认的名字'}</Text>
          <VoiceInput voiceLabel={kind === 'clip' ? '镜头名称' : '参考视频名称'}
            value={name}
            onChangeText={(value) => {
              setName(value);
              setError(null);
            }}
            placeholder={kind === 'clip' ? '参考镜头名称' : '参考视频名称'}
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            autoFocus
            editable={!saving}
            returnKeyType="done"
            onSubmitEditing={submit}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.footer}>
            <PrimaryButton label="取消" variant="outline" size="sm" disabled={saving} onPress={onCancel} />
            <PrimaryButton label="保存" size="sm" loading={saving} disabled={saving} onPress={submit} />
          </View>
        </View>
      </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFill,
    zIndex: 30,
    elevation: 30,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  backdropTouch: { flex: 1 },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.panel,
    borderTopRightRadius: radius.panel,
    padding: space.lg,
    paddingBottom: space.xxl,
    gap: space.md,
  },
  title: { fontSize: fontSize.xl, fontWeight: '600', color: colors.textPrimary },
  hint: { fontSize: fontSize.sm, color: colors.textTertiary },
  input: {
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    paddingHorizontal: space.md,
    color: colors.textPrimary,
    fontSize: fontSize.lg,
  },
  error: { color: colors.danger, fontSize: fontSize.sm },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.sm },
});
