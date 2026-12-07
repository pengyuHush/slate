import { useRouter } from 'expo-router';
import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState } from '../../src/components/SectionHeader';
import { TagChip } from '../../src/components/TagChip';
import { formatDuration } from '../../src/domain/format';
import { useStore } from '../../src/store';
import { colors, fontSize, radius, space } from '../../src/theme/design';

/** 镜头库：跨计划只读聚合（评审 Q1 最小版，不支持跨计划汇总） */
export default function LibraryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);

  const groups = useMemo(() => {
    const planTitle = new Map(db.plans.map((p) => [p.id, p.title]));
    return db.references
      .map((reference) => ({
        reference,
        planId: reference.planId,
        planTitle: planTitle.get(reference.planId) ?? '未知计划',
        clips: db.clips.filter((c) => c.referenceId === reference.id).sort((a, b) => a.startMs - b.startMs),
      }))
      .filter((group) => group.clips.length > 0);
  }, [db]);

  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.title}>镜头库</Text>
      <Text style={styles.subtitle}>所有计划拆出来的参考镜头，只读浏览</Text>

      {groups.length === 0 ? (
        <EmptyState glyph="🎞" title="还没有参考镜头" hint="在计划里导入参考视频并拆镜头后，这里会汇总展示" />
      ) : (
        groups.map((group) => (
          <View key={group.reference.id} style={styles.group}>
            <Pressable
              onPress={() => router.push(`/plan/${group.planId}/reference/${group.reference.id}`)}
              style={styles.groupHeader}
            >
              <Text style={styles.groupName} numberOfLines={1}>
                {group.reference.title}
              </Text>
              <Text style={styles.groupMeta}>
                {group.planTitle} · {group.clips.length} 个镜头
              </Text>
            </Pressable>
            {group.clips.map((clip) => {
              const tag = clip.tagId ? tagById.get(clip.tagId) : undefined;
              return (
                <View key={clip.id} style={styles.row}>
                  <View style={styles.thumb} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.rowName} numberOfLines={1}>
                      {clip.name}
                    </Text>
                    {tag ? <TagChip name={tag.name} color={tag.color} compact /> : null}
                  </View>
                  <Text style={styles.duration}>{formatDuration(clip.endMs - clip.startMs)}</Text>
                </View>
              );
            })}
          </View>
        ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  subtitle: { fontSize: fontSize.body, color: colors.textSecondary, marginTop: -8 },
  group: { gap: space.sm },
  groupHeader: { gap: 2 },
  groupName: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  groupMeta: { fontSize: fontSize.xs, color: colors.textTertiary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  thumb: { width: 40, height: 52, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  rowName: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  duration: { fontSize: fontSize.xs, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
