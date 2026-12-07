import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FolderCard, StatPill } from '../../../src/components/FolderCard';
import { PrimaryButton } from '../../../src/components/PrimaryButton';
import { ScreenShell } from '../../../src/components/ScreenShell';
import { buildArchiveRows } from '../../../src/domain/exportTree';
import { formatBytes, formatDuration } from '../../../src/domain/format';
import { planStats } from '../../../src/domain/shot';
import { exportPlanToZip, shareZip } from '../../../src/lib/export';
import { useStore } from '../../../src/store';
import { colors, fontSize, radius, space } from '../../../src/theme/design';

export default function ArchiveScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ planId: string }>();
  const planId = params.planId;
  const db = useStore((state) => state.db);

  const plan = db.plans.find((p) => p.id === planId);
  const stats = useMemo(() => (plan ? planStats(db, plan.id) : null), [db, plan]);
  const archive = useMemo(() => (plan ? buildArchiveRows(db, plan.id) : null), [db, plan]);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [lastZip, setLastZip] = useState<string | null>(null);

  if (!plan || !stats || !archive) {
    return (
      <ScreenShell title="素材归档" back>
        <View style={styles.center}>
          <Text style={styles.missing}>计划不存在</Text>
        </View>
      </ScreenShell>
    );
  }

  const onExport = async () => {
    if (busy) return;
    setBusy(true);
    setProgress(0);
    try {
      const result = await exportPlanToZip(db, plan.id, (done, total) => setProgress(total ? done / total : 0));
      setLastZip(result.zipUri);
      const shared = await shareZip(result.zipUri);
      if (!shared) {
        Alert.alert('已生成压缩包', `设备不支持系统分享，文件位于：\n${result.zipUri}`);
      }
    } catch (error) {
      Alert.alert('导出失败', error instanceof Error ? error.message : '打包时出错，请重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenShell title="素材归档" back>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.head}>
          <View style={styles.doneChip}>
            <Text style={styles.doneChipText}>
              {stats.shotDone} / {stats.shotCount} 个镜头已拍完
            </Text>
          </View>
          <Text style={styles.title}>{plan.title}</Text>
          <Text style={styles.sub}>素材已按镜头名称自动整理到本地，可直接导到电脑剪辑。</Text>
        </View>

        <View style={styles.pills}>
          <StatPill value={String(stats.materialCount)} label="条素材" />
          <StatPill value={String(stats.favoriteCount)} label="条收藏" />
          <StatPill value={formatBytes(stats.totalBytes)} label="占用空间" />
        </View>

        <FolderCard
          rootName={plan.title}
          totalBytes={stats.totalBytes}
          rows={archive.rows}
          favoriteCount={archive.favoriteCount}
        />

        <View style={styles.durationRow}>
          <Text style={styles.durationLabel}>素材总时长</Text>
          <Text style={styles.durationValue}>{formatDuration(stats.totalDurationMs)}</Text>
        </View>

        <View style={styles.actions}>
          <PrimaryButton label={busy ? `打包中 ${Math.round(progress * 100)}%` : '导出到电脑（zip）'} onPress={onExport} loading={busy} />
          <PrimaryButton
            label="隔空投送 / 微信发送"
            variant="outline"
            disabled={busy || !lastZip}
            onPress={async () => {
              if (!lastZip) return;
              const shared = await shareZip(lastZip);
              if (!shared) Alert.alert('分享不可用', '这台设备不支持系统分享面板');
            }}
          />
          <Text style={styles.hint}>导出为 zip，保留「镜头名称 / 素材」的文件夹结构</Text>
        </View>

        <PrimaryButton
          label="返回计划"
          variant="ghost"
          onPress={() => router.dismissTo(`/plan/${plan.id}`)}
        />
      </ScrollView>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.lg, paddingBottom: space.xxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  missing: { color: colors.textSecondary },
  head: { gap: space.sm },
  doneChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(74,222,128,0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(74,222,128,0.5)',
  },
  doneChipText: { color: colors.success, fontSize: fontSize.xs },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary, letterSpacing: -0.4 },
  sub: { fontSize: fontSize.body, color: colors.textSecondary, lineHeight: 20 },
  pills: { flexDirection: 'row', gap: space.sm },
  durationRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  durationLabel: { fontSize: fontSize.sm, color: colors.textTertiary },
  durationValue: { fontSize: fontSize.sm, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  actions: { gap: space.sm },
  hint: { fontSize: fontSize.xs, color: colors.textTertiary, textAlign: 'center', marginTop: 2 },
});
