import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Image, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MediaPreview } from '../../src/components/MediaPreview';
import { ReferenceNameSheet } from '../../src/components/ReferenceNameSheet';
import type { Clip } from '../../src/domain/types';
import { EmptyState } from '../../src/components/SectionHeader';
import { TagChip } from '../../src/components/TagChip';
import { formatClipTime } from '../../src/domain/format';
import { useStore } from '../../src/store';
import { colors, fontSize, radius, space } from '../../src/theme/design';

export default function LibraryScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);

  const [preview, setPreview] = useState<{ clip: Clip; uri: string } | null>(null);
  const [editing, setEditing] = useState<Clip | null>(null);
  const groups = useMemo(() => {
    const planTitle = new Map(db.plans.map((p) => [p.id, p.title]));
    return db.references
      .map((reference) => ({
        reference,
        planId: reference.planId,
        planTitle: planTitle.get(reference.planId) ?? '未知计划',
        data: db.clips.filter((c) => c.referenceId === reference.id).sort((a, b) => a.startMs - b.startMs),
      }))
      .filter((group) => group.data.length > 0);
  }, [db]);

  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);

  return (
    <View style={styles.screen}>
      <SectionList
        sections={groups}
        keyExtractor={(clip) => clip.id}
        stickySectionHeadersEnabled={false}
        windowSize={3}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
        ListHeaderComponent={<Text style={styles.title}>镜头库</Text>}
        ListEmptyComponent={<EmptyState glyph="🎞" title="还没有参考镜头" hint="在计划里导入参考视频并拆镜头后，这里会汇总展示" />}
        renderSectionHeader={({ section }) => (
          <Pressable onPress={() => router.push(`/plan/${section.planId}/reference/${section.reference.id}`)}
            style={styles.groupHeader}>
            <Text style={styles.groupName} numberOfLines={1}>{section.reference.title}</Text>
            <Text style={styles.groupMeta}>{section.planTitle} · {section.data.length} 个镜头</Text>
          </Pressable>
        )}
        renderItem={({ item: clip, section }) => {
          const tag = clip.tagId ? tagById.get(clip.tagId) : undefined;
          return (
            <View style={styles.row}>
              <Pressable style={styles.main} accessibilityRole="button" accessibilityLabel={'预览镜头 ' + clip.name}
                onPress={() => setPreview({ clip, uri: section.reference.uri })}>
                <View style={styles.thumb}>
                  {clip.thumbUri && <Image source={{ uri: clip.thumbUri }} style={StyleSheet.absoluteFill} />}
                  <Text style={styles.play}>▶</Text>
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.rowName} numberOfLines={1}>{clip.name}</Text>
                  {tag && <TagChip name={tag.name} color={tag.color} compact />}
                </View>
                <Text style={styles.duration}>{formatClipTime(clip.endMs - clip.startMs)}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={'修改镜头名称 ' + clip.name}
                hitSlop={6} onPress={() => setEditing(clip)}>
                <Text style={styles.rename}>改名</Text>
              </Pressable>
            </View>
          );
        }}
      />
      {preview && <MediaPreview title={preview.clip.name} uri={preview.uri} startMs={preview.clip.startMs}
        endMs={preview.clip.endMs} onClose={() => setPreview(null)} />}
      {editing && <ReferenceNameSheet visible kind="clip" heading="修改镜头名称" defaultName={editing.name}
        onCancel={() => setEditing(null)} onSave={async (name) => {
          try { await useStore.getState().updateClip(editing.id, { name }); } catch { return; }
          setEditing(null);
        }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  play: { color: colors.white, fontSize: 14, backgroundColor: colors.overlay, padding: 4 },
  rename: { color: colors.accent, fontSize: 13, paddingVertical: 12 },
  groupHeader: { gap: 2 },
  groupName: { fontSize: fontSize.lg, fontWeight: '600', color: colors.textPrimary },
  groupMeta: { fontSize: fontSize.xs, color: colors.textTertiary },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  thumb: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', width: 40, height: 52, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  rowName: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  duration: { fontSize: fontSize.xs, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
});
