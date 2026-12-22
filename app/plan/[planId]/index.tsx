import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState, SectionHeader } from '../../../src/components/SectionHeader';
import { PrimaryButton } from '../../../src/components/PrimaryButton';
import { ReferenceNameSheet } from '../../../src/components/ReferenceNameSheet';
import { ScreenShell } from '../../../src/components/ScreenShell';
import { ShotList } from '../../../src/components/ShotList';
import { formatDuration } from '../../../src/domain/format';
import { clipAlreadyInPlan, planShots, planStats } from '../../../src/domain/shot';
import { pickVideoFromLibrary, referenceTitleFromFileName, type PickedVideo } from '../../../src/lib/video';
import { handlePermissionError } from '../../../src/lib/permission-alert';
import { beginExtraCapture } from '../../../src/lib/extraCapture';
import { useStore } from '../../../src/store';
import { colors, fontSize, radius, space } from '../../../src/theme/design';

export default function PlanDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string; resume?: string; resumeRoundId?: string }>();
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
  const [expanded, setExpanded] = useState(false);
  const [more, setMore] = useState(false);
  const [listBlocked, setListBlocked] = useState(false);
  const openingExtra = useRef(false);
  useFocusEffect(useCallback(() => { openingExtra.current = false; }, []));

  if (!plan || !stats) {
    return (
      <ScreenShell title="拍摄计划" back>
        <EmptyState title="计划不存在" hint="它可能已经被删除了" />
      </ScreenShell>
    );
  }

  const allowExtra = !listBlocked && !importing && !naming && !more;
  const onExtra = () => {
    if (!allowExtra || openingExtra.current) return;
    openingExtra.current = true;
    try {
      router.push(beginExtraCapture(plan.id));
    } catch {
      openingExtra.current = false;
      Alert.alert('无法打开临时加拍，请重试');
    }
  };

  const onImport = async () => {
    if (importing) return;
    setImporting(true);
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
    } finally {
      setImporting(false);
    }
  };

  const onSaveName = async (name: string) => {
    if (!naming) return;
    if (naming.mode === 'shot') {
      const shot = shots.find((item) => item.id === naming.shotId);
      if (shot) {
        const clip = db.clips.find((item) => clipAlreadyInPlan([shot], planId, item));
        if (clip) await useStore.getState().updateClip(clip.id, { name });
        else await useStore.getState().updateShot(shot.id, { name });
      }
      setNaming(null);
      return;
    }
    if (naming.mode === 'edit') {
      await updateReference(naming.referenceId, name);
      setNaming(null);
      return;
    }
    try {
      await importReference(plan.id, naming.video, name);
      setNaming(null);
    } catch (error) {
      if (handlePermissionError(error)) return;
      Alert.alert('导入失败', error instanceof Error ? error.message : '无法复制这个视频，请重试');
    }
  };

  const removePlan = () => {
    setMore(false);
    Alert.alert('删除计划？', '会删除这个计划的参考视频副本、镜头、已拍素材和待处理原片，且不可恢复。系统相册不受影响。', [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: async () => {
        try {
          await deletePlan(plan.id);
          router.dismissTo('/(tabs)');
        } catch (error) {
          Alert.alert('删除失败', String(error));
        }
      } },
    ]);
  };

  const overview = (
    <View style={styles.section}>
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>{plan.episode ? `${plan.episode} · 竖版 9:16` : '竖版 9:16'}</Text>
          <Text style={styles.planTitle}>{plan.title}</Text>
          {plan.description ? <Text style={styles.planDesc}>{plan.description}</Text> : null}
        </View>

        <View style={styles.stats}>
          <Stat value={String(stats.shotCount)} label="拍摄目标" />
          <View style={styles.divider} />
          <Stat value={String(stats.captured)} label="已拍" />
          <View style={styles.divider} />
          <Stat value={`${stats.shotDone}/${stats.shotCount}`} label="已通过" />
        </View>


      {!!plan.extras?.length && (
        <Pressable accessibilityRole="button" accessibilityLabel={`临时加拍 · ${plan.extras.length} 条`}
          style={styles.refRow} onPress={() => router.push(`/plan/${plan.id}/extras`)}>
          <Text style={styles.refTitle}>临时加拍 · {plan.extras.length} 条</Text>
          <Text style={styles.refMeta}>查看 ›</Text>
        </Pressable>
      )}
      {!!shots.length && (
        <Pressable accessibilityRole="button" accessibilityLabel={expanded ? '收起参考视频' : '展开参考视频'}
          onPress={() => setExpanded(!expanded)} style={styles.refRow}>
          <Text style={styles.refTitle}>参考视频 · {references.length}</Text>
          <Text style={styles.refMeta}>{expanded ? '收起 ⌃' : '展开 ⌄'}</Text>
        </Pressable>
      )}
      {(expanded || !shots.length) && (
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
          {references.length > 0 && (
            <PrimaryButton variant="outline" label="选择镜头" onPress={() => router.push(`/plan/${plan.id}/select-clips`)} />
          )}
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      <ScreenShell title="拍摄计划" back right={
        <View style={styles.tools}>
          {allowExtra && <Pressable accessibilityRole="button" accessibilityLabel="加拍" onPress={onExtra} style={styles.extra}>
            <Text style={styles.extraText}>加拍</Text>
          </Pressable>}
          <Pressable accessibilityRole="button" accessibilityLabel="更多操作" onPress={() => setMore(true)} hitSlop={8}>
            <Text style={styles.moreGlyph}>⋯</Text>
          </Pressable>
        </View>
      }>
        {shots.length ? (
          <ShotList key={plan.id} plan={plan} resume={params.resume} resumeRoundId={params.resumeRoundId}
            header={overview} onBlockedChange={setListBlocked}
            rename={shot => setNaming({ mode: 'shot', shotId: shot.id, defaultName: shot.name })} />
        ) : (
          <ScrollView contentContainerStyle={styles.content}>
            {overview}
            {!!references[0] && <EmptyState glyph="✂️" title="还没有镜头" hint="拆解参考视频，或选择已有镜头加入清单"
              actionLabel="去拆解参考视频" onAction={() => router.push(`/plan/${plan.id}/reference/${references[0]!.id}`)} />}
          </ScrollView>
        )}
      </ScreenShell>
      <Modal visible={more} transparent onRequestClose={() => setMore(false)}>
        <View style={styles.modal}>
          <View style={styles.actions}>
            <PrimaryButton variant="ghost" label="编辑计划" onPress={() => { setMore(false); router.push(`/plan/new?id=${plan.id}`); }} />
            <PrimaryButton variant="ghost" label="素材归档 / 导出" onPress={() => { setMore(false); router.push(`/plan/${plan.id}/archive`); }} />
            <PrimaryButton variant="ghost" label="删除计划" onPress={removePlan} />
            <PrimaryButton variant="outline" label="取消" onPress={() => setMore(false)} />
          </View>
        </View>
      </Modal>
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
            if (importing) return;
            setImporting(true);
            void onSaveName(name).catch(error => Alert.alert('保存失败', String(error))).finally(() => setImporting(false));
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
  tools: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  extra: { backgroundColor: colors.accentSoft, borderRadius: radius.pill, paddingVertical: space.sm, paddingHorizontal: space.md },
  extraText: { color: colors.accent, fontSize: fontSize.body, fontWeight: '600' },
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
  modal: { flex: 1, justifyContent: 'center', backgroundColor: colors.scrim, padding: space.xl },
  actions: { backgroundColor: colors.surface, padding: space.md, borderRadius: radius.panel },
});
