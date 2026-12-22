import { VoiceInput } from '../../src/components/VoiceInput';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { ScreenShell } from '../../src/components/ScreenShell';
import { useStore } from '../../src/store';
import { colors, fontSize, radius, space } from '../../src/theme/design';

export default function PlanFormScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const editingId = typeof params.id === 'string' ? params.id : undefined;

  const db = useStore((state) => state.db);
  const createPlan = useStore((state) => state.createPlan);
  const updatePlan = useStore((state) => state.updatePlan);

  const existing = editingId ? db.plans.find((p) => p.id === editingId) : undefined;
  const [title, setTitle] = useState(existing?.title ?? '');
  const [episode, setEpisode] = useState(existing?.episode ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [error, setError] = useState<string | null>(null);


  const [busy,setBusy]=useState(false);
  const submit = async () => {
    if (busy) return;
    if (!title.trim()) {
      setError('给计划起个名字吧');
      return;
    }
    setBusy(true);
    try {
    if (editingId) {
      await updatePlan(editingId, { title, episode, description });
      router.back();
      return;
    }
    const id = await createPlan({ title, episode, description });
    router.replace(`/plan/${id}`);
    } catch { setError('计划保存失败，请重试'); } finally { setBusy(false); }
  };

  return (
    <ScreenShell title={editingId ? '编辑计划' : '新建拍摄计划'} back>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.field}>
            <Text style={styles.label}>计划名称</Text>
            <VoiceInput voiceLabel="计划名称"
              value={title}
              onChangeText={(value) => {
                setTitle(value);
                setError(null);
              }}
              placeholder="例如：厨房快手菜"
              placeholderTextColor={colors.textTertiary}
              style={styles.input}
              autoFocus={!editingId}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>期数 / 备注标签</Text>
            <VoiceInput voiceLabel="期数或备注"
              value={episode}
              onChangeText={setEpisode}
              placeholder="例如：第 3 期"
              placeholderTextColor={colors.textTertiary}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>描述</Text>
            <VoiceInput voiceLabel="计划描述"
              value={description}
              onChangeText={setDescription}
              placeholder="这条视频想怎么拍？例如：开头钩子用切菜特写"
              placeholderTextColor={colors.textTertiary}
              style={[styles.input, styles.multiline]}
              multiline
            />
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>

        <View style={styles.footer}>
          <PrimaryButton label={editingId ? '保存修改' : '创建计划'} loading={busy} onPress={submit} />
        </View>
      </KeyboardAvoidingView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  field: { gap: space.sm },
  label: { fontSize: fontSize.sm, color: colors.textSecondary },
  input: {
    minHeight: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    color: colors.textPrimary,
    fontSize: fontSize.lg,
  },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: fontSize.sm },
  footer: { padding: space.lg },
});
