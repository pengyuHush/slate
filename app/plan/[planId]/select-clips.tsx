import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ClipCard } from '../../../src/components/ClipCard';
import { EmptyState } from '../../../src/components/SectionHeader';
import { PrimaryButton } from '../../../src/components/PrimaryButton';
import { ScreenShell } from '../../../src/components/ScreenShell';
import { formatClipTime } from '../../../src/domain/format';
import { clipAlreadyInPlan } from '../../../src/domain/shot';
import { useStore } from '../../../src/store';
import { colors, fontSize, radius, space } from '../../../src/theme/design';

export default function SelectClipsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string }>();
  const planId = params.planId;

  const db = useStore((state) => state.db);
  const promoteClips = useStore((state) => state.promoteClips);
  const [selected, setSelected] = useState<string[]>([]);

  const references = useMemo(() => db.references.filter((r) => r.planId === planId), [db.references, planId]);
  const groups = useMemo(
    () =>
      references
        .map((reference) => ({
          reference,
          clips: db.clips.filter((c) => c.referenceId === reference.id).sort((a, b) => a.startMs - b.startMs),
        }))
        .filter((group) => group.clips.length > 0),
    [references, db.clips],
  );

  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);
  const addedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const clip of db.clips) {
      if (clipAlreadyInPlan(db.shots, planId, clip)) ids.add(clip.id);
    }
    return ids;
  }, [db.clips, db.shots, planId]);

  const selectedClips = useMemo(
    () => db.clips.filter((c) => selected.includes(c.id)),
    [db.clips, selected],
  );
  const selectedDuration = selectedClips.reduce((sum, c) => sum + (c.endMs - c.startMs), 0);
  const selectedSources = new Set(selectedClips.map((c) => c.referenceId)).size;

  const toggle = (id: string) => {
    if (addedIds.has(id)) return;
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
  };

  const [adding,setAdding]=useState(false);
  const onAdd = async () => {
    if (!selected.length || adding) return;
    setAdding(true);
    const result = await promoteClips(planId, selected).catch(()=>null);
    setAdding(false);
    if (!result) return Alert.alert('加入失败，请重试');
    setSelected([]);
    if (result.added === 0) {
      Alert.alert('没有加入新镜头', '所选参考镜头已经在镜头清单里');
      return;
    }
    const skippedNote = result.skipped > 0 ? `，另有 ${result.skipped} 个已在清单中，未重复添加` : '';
    Alert.alert('已加入计划', `${result.added} 个镜头已汇总到计划的镜头清单${skippedNote}`, [
      { text: '继续选', onPress: () => undefined },
      { text: '去计划', onPress: () => router.dismissTo(`/plan/${planId}`) },
    ]);
  };

  return (
    <ScreenShell
      title="选择参考镜头"
      back
      right={
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={8}>
          <Text style={styles.cancel}>取消</Text>
        </Pressable>
      }
      footer={
        <View style={styles.selectionBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.selectionCount}>已选 {selected.length} 个镜头</Text>
            <Text style={styles.selectionMeta}>
              合计 {formatClipTime(selectedDuration)} · 来自 {selectedSources} 个视频
            </Text>
          </View>
          <PrimaryButton label="加入计划" size="sm" disabled={adding || selected.length === 0} onPress={onAdd} />
        </View>
      }
    >
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {groups.length === 0 ? (
          <EmptyState glyph="✂️" title="还没有可选的参考镜头" hint="先在参考视频里拆出镜头" />
        ) : (
          groups.map((group) => {
            const addedCount = group.clips.filter((clip) => addedIds.has(clip.id)).length;
            return (
              <View key={group.reference.id} style={styles.group}>
                <View style={styles.groupHeader}>
                  <View style={styles.groupThumb} />
                  <Text style={styles.groupName} numberOfLines={1}>
                    {group.reference.title}
                  </Text>
                  <Text style={styles.groupCount}>
                    {group.clips.length} 个镜头{addedCount > 0 ? ` · ${addedCount} 已加入` : ''}
                  </Text>
                </View>
                <View style={styles.grid}>
                  {group.clips.map((clip) => {
                    const tag = clip.tagId ? tagById.get(clip.tagId) : undefined;
                    const added = addedIds.has(clip.id);
                    return (
                      <ClipCard
                        key={clip.id}
                        title={clip.name}
                        source={group.reference.title}
                        thumbUri={clip.thumbUri ?? null}
                        durationMs={clip.endMs - clip.startMs}
                        tagName={tag?.name}
                        tagColor={tag?.color}
                        added={added}
                        selected={!added && selected.includes(clip.id)}
                        onPress={() => toggle(clip.id)}
                        width={162}
                      />
                    );
                  })}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.xl, paddingBottom: 120 },
  cancel: { color: colors.textSecondary, fontSize: fontSize.body },
  group: { gap: space.md },
  groupHeader: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  groupThumb: { width: 28, height: 28, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  groupName: { flex: 1, fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  groupCount: { fontSize: fontSize.xs, color: colors.textTertiary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  selectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  selectionCount: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  selectionMeta: { fontSize: fontSize.xs, color: colors.textSecondary, marginTop: 2 },
});
