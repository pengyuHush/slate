import { VoiceInput } from '../src/components/VoiceInput';
import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenShell } from '../src/components/ScreenShell';
import { TagChip } from '../src/components/TagChip';
import { useStore } from '../src/store';
import { colors, fontSize, radius, space } from '../src/theme/design';

export default function TagManagerScreen() {
  const db = useStore((state) => state.db);
  const createTag = useStore((state) => state.createTag);
  const updateTag = useStore((state) => state.updateTag);
  const deleteTag = useStore((state) => state.deleteTag);
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const usage = (tagId: string) =>
    db.clips.filter((c) => c.tagId === tagId).length + db.shots.filter((s) => s.tagId === tagId).length;

  const onAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const id = createTag(trimmed);
    if (!id) {
      Alert.alert('标签已存在', '换一个名字试试');
      return;
    }
    setDraft('');
  };

  return (
    <ScreenShell title="标签管理" back>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.addRow}>
          <VoiceInput voiceLabel="新增标签" grow
            value={draft}
            onChangeText={setDraft}
            placeholder="新增标签，例如：家人出镜"
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            onSubmitEditing={onAdd}
            returnKeyType="done"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="添加标签"
            accessibilityState={{ disabled: !draft.trim() }}
            disabled={!draft.trim()}
            onPress={onAdd}
            style={[styles.addBtn, !draft.trim() && styles.addBtnDisabled]}
          >
            <Text style={styles.addBtnText}>添加</Text>
          </Pressable>
        </View>

        <View style={styles.list}>
          {db.tags.map((tag) => (
            <View key={tag.id} style={styles.row}>
              {editingId !== tag.id && <TagChip name={tag.name} color={tag.color} />}
              {editingId !== tag.id && <Text style={styles.usage}>被 {usage(tag.id)} 处引用</Text>}
              {editingId === tag.id ? (
                <>
                  <VoiceInput voiceLabel="标签名称" grow
                    value={editingName}
                    onChangeText={setEditingName}
                    style={styles.renameInput}
                    autoFocus
                    onSubmitEditing={() => {
                      if (!updateTag(tag.id, editingName)) Alert.alert('改名失败', '名字为空或已存在');
                      setEditingId(null);
                    }}
                  />
                  <Pressable
                    onPress={() => {
                      if (!updateTag(tag.id, editingName)) Alert.alert('改名失败', '名字为空或已存在');
                      setEditingId(null);
                    }}
                    hitSlop={8}
                  >
                    <Text style={styles.action}>保存</Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    onPress={() => {
                      setEditingId(tag.id);
                      setEditingName(tag.name);
                    }}
                    hitSlop={8}
                  >
                    <Text style={styles.action}>改名</Text>
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      Alert.alert('删除标签？', `「${tag.name}」被 ${usage(tag.id)} 处引用，删除后这些镜头会变成无标签。`, [
                        { text: '取消', style: 'cancel' },
                        { text: '删除', style: 'destructive', onPress: () => deleteTag(tag.id) },
                      ])
                    }
                    hitSlop={8}
                  >
                    <Text style={[styles.action, styles.danger]}>删除</Text>
                  </Pressable>
                </>
              )}
            </View>
          ))}
        </View>

        <Text style={styles.note}>内置标签可以改名或删除；删除后引用它的镜头会回到「无标签」，不会删镜头。</Text>
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  addRow: { flexDirection: 'row', gap: space.sm },
  input: {
    flex: 1,
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.md,
    color: colors.textPrimary,
    fontSize: fontSize.body,
  },
  addBtn: { height: 46, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  addBtnDisabled: { backgroundColor: colors.surface2 },
  addBtnText: { color: colors.onAccent, fontSize: fontSize.body, fontWeight: '600' },
  list: { gap: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  usage: { flex: 1, fontSize: fontSize.xs, color: colors.textTertiary },
  renameInput: {
    flex: 1,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.surface2,
    paddingHorizontal: 8,
    color: colors.textPrimary,
    fontSize: fontSize.body,
  },
  action: { fontSize: fontSize.sm, color: colors.accent },
  danger: { color: colors.danger },
  note: { fontSize: fontSize.xs, color: colors.textTertiary, lineHeight: 18 },
});
