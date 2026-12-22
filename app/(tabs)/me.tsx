import appConfig from '../../app.json';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatBytes, formatDuration } from '../../src/domain/format';
import { useStore } from '../../src/store';
import { colors, fontSize, radius, space } from '../../src/theme/design';

export default function MeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);

  const [choosing, setChoosing] = useState(false);
  const summary = useMemo(() => {
    const all = [...db.materials, ...db.plans.flatMap(p => p.extras ?? [])];
    const bytes = all.reduce((sum, m) => sum + m.sizeBytes, 0);
    const duration = all.reduce((sum, m) => sum + m.durationMs, 0);
    return {
      plans: db.plans.length,
      shots: db.shots.length,
      materials: all.length,
      tags: db.tags.length,
      bytes,
      duration,
    };
  }, [db]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={styles.title}>我的</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>本地存储</Text>
        <Text style={styles.cardValue}>{formatBytes(summary.bytes)}</Text>
        <Text style={styles.cardHint}>
          {summary.plans} 个计划 · {summary.shots} 个镜头 · {summary.materials} 条素材 · 共 {formatDuration(summary.duration)}
        </Text>
      </View>

      <View style={styles.list}>
        <Row label="标签管理" value={`${summary.tags} 个`} onPress={() => router.push('/tags')} />
        <Row
          label="导出与归档"
          value="按计划导出"
          onPress={() => {
            if (db.plans.length > 1) {
              setChoosing(!choosing);
              return;
            }
            const plan = db.plans[0];
            if (!plan) {
              Alert.alert('还没有拍摄计划', '先建一个计划并拍点素材，再来导出。');
              return;
            }
            router.push(`/plan/${plan.id}/archive`);
          }}
        />
        {choosing && db.plans.length > 1 && (
          <>
            <Text style={styles.cardTitle}>选择要归档的计划</Text>
            {db.plans.map(plan => (
              <Row key={plan.id} label={plan.title} value={`${plan.editOrder.length} 个镜头`} onPress={() => {
                setChoosing(false);
                router.push(`/plan/${plan.id}/archive`);
              }} />
            ))}
          </>
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>关于成片</Text>
        <Text style={styles.aboutText}>
          用热点视频当参考，把长视频拆成一个个参考镜头，再按镜头逐个拍。所有数据只存在这台手机上，没有账号、没有云同步。
        </Text>
        <Text style={styles.aboutText}>版本 {appConfig.expo.version} · 参考镜头按时间区间保存，不重新编码视频。</Text>
        <Text style={styles.aboutText}>离线中文输入 · Powered by VoxNexus</Text>
        <Text style={styles.aboutText}>商用前需向 VoxNexus 注册。</Text>
        <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(
          'https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1/blob/main/LICENSE'
        )}>
          <Text style={styles.aboutText}>查看 VoxNexus 模型许可 ↗</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function Row({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary },
  card: { backgroundColor: colors.surface, borderRadius: radius.panel, padding: space.lg, gap: 6 },
  cardTitle: { fontSize: fontSize.body, color: colors.textSecondary },
  cardValue: { fontSize: 26, fontWeight: '700', color: colors.textPrimary },
  cardHint: { fontSize: fontSize.xs, color: colors.textTertiary, lineHeight: 18 },
  list: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.xl, paddingHorizontal: space.md, paddingVertical: space.md },
  rowLabel: { flex: 1, fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  rowValue: { fontSize: fontSize.xs, color: colors.textTertiary },
  chevron: { fontSize: 18, color: colors.textTertiary },
  aboutText: { fontSize: fontSize.sm, color: colors.textSecondary, lineHeight: 19 },
});
