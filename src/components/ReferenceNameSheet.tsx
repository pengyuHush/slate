import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, fontSize, radius, space } from '../theme/design';
import { PrimaryButton } from './PrimaryButton';

export interface ReferenceNameSheetProps {
  visible: boolean;
  heading: string;
  defaultName: string;
  saving?: boolean;
  onCancel: () => void;
  onSave: (name: string) => void;
}

/** 导入或修改参考视频时的命名卡：默认名称可改 */
export function ReferenceNameSheet({
  visible,
  heading,
  defaultName,
  saving = false,
  onCancel,
  onSave,
}: ReferenceNameSheetProps) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const next = name.trim();
    if (!next) {
      setError('给视频起个名字');
      return;
    }
    onSave(next);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={saving ? undefined : onCancel}>
      <View style={styles.backdrop}>
        <Pressable style={styles.backdropTouch} onPress={saving ? undefined : onCancel} accessibilityLabel="关闭命名窗口" />
        <View style={styles.sheet}>
          <Text style={styles.title}>{heading}</Text>
          <Text style={styles.hint}>默认使用相册里的文件名，可以改成更好认的名字</Text>
          <TextInput
            value={name}
            onChangeText={(value) => {
              setName(value);
              setError(null);
            }}
            placeholder="参考视频名称"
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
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
