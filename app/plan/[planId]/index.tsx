import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState, SectionHeader } from '../../../src/components/SectionHeader';
import { PrimaryButton } from '../../../src/components/PrimaryButton';
import { ReferenceNameSheet } from '../../../src/components/ReferenceNameSheet';
import { ScreenShell } from '../../../src/components/ScreenShell';
import { TagChip } from '../../../src/components/TagChip';
import { formatDuration } from '../../../src/domain/format';
import { clipAlreadyInPlan, nextShootingShot, planShots, planStats, shotCoverUri, shotMaterialCount } from '../../../src/domain/shot';
import { pickVideoFromLibrary, referenceTitleFromFileName, type PickedVideo } from '../../../src/lib/video';
import { handlePermissionError } from '../../../src/lib/permission-alert';
import { useStore } from '../../../src/store';
import { colors, fontSize, radius, space } from '../../../src/theme/design';

export default function PlanDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string }>();
  const planId = params.planId;
  const db = useStore((state) => state.db);
  const importReference = useStore((state) => state.importReference);
  const updateReference = useStore((state) => state.updateReference);
  const deletePlan = useStore((state) => state.deletePlan);
  const [importing, setImporting] = useState(false);
  const [naming, setNaming] = useState<
    | { mode: 'import'; video: PickedVideo; defaultName: string }
    | { mode: 'shot'; shotId: string; defaultName: string }
    | { mode: 'edit'; referenceId: string; defaultName: string }
    | null
  >(null);

  const plan = db.plans.find((p) => p.id === planId);
  const stats = useMemo(() => (plan ? planStats(db, plan.id) : null), [db, plan]);
  const shots = useMemo(() => (plan ? planShots(db, plan.id) : []), [db, plan]);
  const references = useMemo(() => db.references.filter((r) => r.planId === planId), [db.references, planId]);
  const tagById = useMemo(() => new Map(db.tags.map((t) => [t.id, t])), [db.tags]);
  const nextShot = plan ? nextShootingShot(db, plan.id) : null;

  if (!plan || !stats) {
    return (
      <ScreenShell title="拍摄计划" back>
        <EmptyState title="计划不存在" hint="它可能已经被删除了" />
      </ScreenShell>
    );
  }

  const onImport = async () => {
    try {
      const picked = await pickVideoFromLibrary();
      if (!picked) return;
      if (!picked.durationMs) {
        Alert.alert('读取失败', '这个视频没有可用的时长信息，换一个试试');
        return;
      }
      setNaming({ mode: 'import', video: picked, defaultName: referenceTitleFromFileName(picked.fileName) });
    } catch (error) {
      if (handlePermissionError(error)) return;
      Alert.alert('导入失败', error instanceof Error ? error.message : '无法打开相册，请重试');
    }
  };

  const onSaveName = async (name: string) => {
    if (!naming) return;
    if (naming.mode === 'shot') {
      const shot = shots.find((item) => item.id === naming.shotId);
      if (shot) {
        const clip = db.clips.find((item) => clipAlreadyInPlan([shot], planId, item));
        if (clip) useStore.getState().updateClip(clip.id, { name });
        else useStore.getState().updateShot(shot.id, { name });
      }
      setNaming(null);
      return;
    }
    if (naming.mode === 'edit') {
      updateReference(naming.referenceId, name);
      setNaming(null);
      return;
    }
    setImporting(true);
    try {
      await importReference(plan.id, naming.video, name);
      setNaming(null);
    } catch (error) {
      if (handlePermissionError(error)) return;
      Alert.alert('导入失败', error instanceof Error ? error.message : '无法复制这个视频，请重试');
    } finally {
      setImporting(false);
    }
  };

  const onMore = () => {
    Alert.alert(plan.title, '选择操作', [
      { text: '编辑计划', onPress: () => router.push(`/plan/new?id=${plan.id}`) },
      { text: '素材归档 / 导出', onPress: () => router.push(`/plan/${plan.id}/archive`) },
      {
        text: '删除计划',
        style: 'destructive',
        onPress: () => {
          Alert.alert('删除计划？', '会同时删除这个计划下的参考视频副本、镜头和已拍素材，且不可恢复。', [
            { text: '取消', style: 'cancel' },
            {
              text: '删除',
              style: 'destructive',
              onPress: async () => {
                await deletePlan(plan.id);
                router.dismissTo('/(tabs)');
              },
            },
          ]);
        },
      },
      { text: '取消', style: 'cancel' },
    ]);
  };

  return (
    <View style={styles.screen}>
      <ScreenShell
      title="拍摄计划"
      back
      right={
        <Pressable accessibilityRole="button" accessibilityLabel="更多操作" onPress={onMore} hitSlop={8}>
          <Text style={styles.moreGlyph}>⋯</Text>
        </Pressable>
      }
      footer={
        <PrimaryButton
          label="开始拍摄"
          onPress={() => {
            if (nextShot) router.push(`/plan/${plan.id}/shoot/${nextShot.id}`);
            else if (shots[0]) router.push(`/plan/${plan.id}/shoot/${shots[0].id}`);
            else Alert.alert('还没有镜头', '先从参考视频里拆出镜头，再开始拍摄');
          }}
        />
      }
    >
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>{plan.episode ? `${plan.episode} · 竖版 9:16` : '竖版 9:16'}</Text>
          <Text style={styles.planTitle}>{plan.title}</Text>
          {plan.description ? <Text style={styles.planDesc}>{plan.description}</Text> : null}
        </View>

        <View style={styles.stats}>
          <Stat value={String(stats.shotCount)} label="镜头" />
          <View style={styles.divider} />
          <Stat value={String(stats.referenceCount)} label="参考视频" />
          <View style={styles.divider} />
          <Stat value={String(stats.shotDone)} label="已拍" />
        </View>

        <View style={styles.section}>
          <SectionHeader
            title="参考视频"
            actionLabel={importing ? '导入中…' : '导入视频'}
            onAction={importing ? undefined : onImport}
          />
          {references.length === 0 ? (
            <EmptyState
              glyph="🎞"
              title="还没有参考视频"
              hint="导入一条热点竖版视频，播放时把它拆成一个个参考镜头"
              actionLabel={importing ? undefined : '导入视频'}
              onAction={importing ? undefined : onImport}
            />
          ) : (
            <View style={styles.list}>
              {references.map((reference) => {
                const clipCount = db.clips.filter((c) => c.referenceId === reference.id).length;
                const openReference = () => router.push(`/plan/${plan.id}/reference/${reference.id}`);
                return (
                  <View key={reference.id} style={styles.refRow}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`拆解 ${reference.title}`}
                      onPress={openReference}
                      style={styles.refMain}
                    >
                      <View style={styles.refThumb}>
                        {reference.thumbUri ? (
                          <Image source={{ uri: reference.thumbUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={styles.refTitle} numberOfLines={1}>
                          {reference.title}
                        </Text>
                        <Text style={styles.refMeta}>
                          {formatDuration(reference.durationMs)} · {clipCount} 个镜头
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`修改视频名称 ${reference.title}`}
                      hitSlop={8}
                      onPress={() =>
                        setNaming({ mode: 'edit', referenceId: reference.id, defaultName: reference.title })
                      }
                      style={styles.refEdit}
                    >
                      <Text style={styles.refEditText}>修改</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`打开 ${reference.title}`}
                      onPress={openReference}
                      style={styles.refPlay}
                    >
                      <Text style={styles.refPlayGlyph}>▶</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        <View style={styles.section}>
          <SectionHeader title="参考镜头清单" />
          {shots.length === 0 ? (
            <EmptyState
              glyph="✂️"
              title="还没有镜头"
              hint="去参考视频里标记起点、截取此刻，再把镜头汇总进计划"
              actionLabel="去拆解参考视频"
              onAction={() =>
                references[0]
                  ? router.push(`/plan/${plan.id}/reference/${references[0].id}`)
                  : Alert.alert('先导入参考视频', '导入一条视频后才能拆镜头')
              }
            />
          ) : (
            <View style={styles.list}>
              {shots.map((shot) => {
                const tag = shot.tagId ? tagById.get(shot.tagId) : undefined;
                const done = shotMaterialCount(db, shot.id) > 0;
                const coverUri = shotCoverUri(db.clips, shot);
                return (
                  <View key={shot.id} style={styles.shotRow}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push(`/plan/${plan.id}/shoot/${shot.id}`)}
                      style={styles.shotMain}
                    >
                      <Text style={styles.shotNo}>{String(shot.index).padStart(2, '0')}</Text>
                      <View style={styles.shotThumb} accessible={false}>
                        {coverUri ? (
                          <Image source={{ uri: coverUri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessible={false} />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, gap: 5 }}>
                        <Text style={styles.shotName} numberOfLines={1}>
                          {shot.name}
                        </Text>
                        {tag ? <TagChip name={tag.name} color={tag.color} compact /> : null}
                      </View>
                      {done ? (
                        <Text style={styles.doneIcon}>✓</Text>
                      ) : (
                        <View style={styles.shootBtn}>
                          <Text style={styles.shootBtnText}>拍摄</Text>
                        </View>
                      )}
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel={`修改镜头名称 ${shot.name}`}
                      style={styles.refEdit} hitSlop={6}
                      onPress={() => setNaming({ mode: 'shot', shotId: shot.id, defaultName: shot.name })}>
                      <Text style={styles.refEditText}>改名</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>
      </ScreenShell>
      {naming ? (
        <ReferenceNameSheet
          key={naming.mode === 'import' ? naming.video.uri : naming.mode === 'shot' ? naming.shotId : naming.referenceId}
          visible
          kind={naming.mode === 'shot' ? 'clip' : 'video'}
          heading={naming.mode === 'shot' ? '修改镜头名称' : naming.mode === 'import' ? '命名参考视频' : '修改视频名称'}
          defaultName={naming.defaultName}
          saving={importing}
          onCancel={() => {
            if (importing) return;
            setNaming(null);
          }}
          onSave={(name) => {
            void onSaveName(name);
          }}
        />
      ) : null}
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.statItem}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: space.lg, gap: space.xl, paddingBottom: space.xxl },
  moreGlyph: { color: colors.textSecondary, fontSize: 20 },
  titleBlock: { gap: 6 },
  eyebrow: { fontSize: fontSize.xs, color: colors.textTertiary },
  planTitle: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary, letterSpacing: -0.4 },
  planDesc: { fontSize: fontSize.body, color: colors.textSecondary, lineHeight: 20 },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    paddingVertical: space.md,
  },
  statItem: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontSize: 20, fontWeight: '700', color: colors.textPrimary },
  statLabel: { fontSize: fontSize.xs, color: colors.textTertiary },
  divider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: colors.border },
  section: { gap: space.md },
  list: { gap: space.sm },
  refRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  refMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  refThumb: { width: 52, height: 68, borderRadius: radius.md, backgroundColor: colors.surface2, overflow: 'hidden' },
  refEdit: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surface2 },
  refEditText: { color: colors.textSecondary, fontSize: fontSize.sm, fontWeight: '600' },
  refTitle: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  refMeta: { fontSize: fontSize.xs, color: colors.textSecondary },
  refPlay: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  refPlayGlyph: { color: colors.accent, fontSize: 11 },
  shotMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  shotRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, padding: space.sm },
  shotNo: { fontSize: fontSize.body, color: colors.textTertiary, width: 22, fontVariant: ['tabular-nums'] },
  shotThumb: { width: 52, height: 68, borderRadius: radius.md, backgroundColor: colors.surface2, overflow: 'hidden' },
  shotName: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  doneIcon: { color: colors.success, fontSize: 15 },
  shootBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.accentSoft },
  shootBtnText: { color: colors.accent, fontSize: fontSize.sm, fontWeight: '600' },
});
