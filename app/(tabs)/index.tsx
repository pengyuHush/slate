import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useRef } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, SectionHeader } from '../../src/components/SectionHeader';
import { PlanRow } from '../../src/components/PlanRow';
import { resumeRound } from '../../src/domain/shootingRound';
import { allShots, scopeName } from '../../src/components/FieldFilters';
import { planStats } from '../../src/domain/shot';
import { useStore } from '../../src/store';
import { colors, fontSize, radius, space } from '../../src/theme/design';

function weekdayLabel(now: Date): string {
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()] ?? '';
}

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const db = useStore((state) => state.db);
  const opening = useRef(false);
  useFocusEffect(useCallback(() => { opening.current = false; }, []));

  const plans = useMemo(() => [...db.plans].sort((a, b) => b.updatedAt - a.updatedAt), [db.plans]);

  const summaries = useMemo(
    () =>
      plans.map((plan) => {
        const stats = planStats(db, plan.id);
        const thumbUri = db.references.find((r) => r.planId === plan.id && r.thumbUri)?.thumbUri ?? plan.extras?.find(e => e.thumbUri)?.thumbUri ?? null;
        return { plan, stats, thumbUri };
      }),
    [plans, db],
  );

  const active = summaries.filter((item) => item.stats.shotCount > 0 && !item.stats.completed);
  const recent = summaries.find(item => item.plan.id === db.lastRoundPlanId);
  const current = recent && resumeRound(db, recent.plan.id);
  const hero = current ? recent : active[0];
  const remainingShots = active.reduce((sum, item) => sum + (item.stats.shotCount - item.stats.shotDone), 0);

  const subtitle = (() => {
    const today = weekdayLabel(new Date());
    if (!summaries.length) return '还没有拍摄计划，先建一个';
    if (!summaries.some(item => item.stats.shotCount)) return '暂无拍摄目标';
    if (!remainingShots) return `${today} · 所有拍摄目标已通过`;
    return `${today} · 还有 ${remainingShots} 个镜头待处理`;
  })();

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.md, paddingBottom: 110 + insets.bottom }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>拍摄计划</Text>
            <Text style={styles.subtitle}>{subtitle}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="新建拍摄计划"
            onPress={() => router.push('/plan/new')}
            style={styles.addButton}
          >
            <Text style={styles.addGlyph}>＋</Text>
          </Pressable>
        </View>

        {hero ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`继续拍摄 ${hero.plan.title}`}
            onPress={() => {
              if (opening.current) return;
              opening.current = true;
              router.push(current && hero.plan.round
                ? { pathname: '/plan/[planId]', params: { planId: hero.plan.id, resume: current.id, resumeRoundId: hero.plan.round.id } }
                : `/plan/${hero.plan.id}`);
            }}
            style={styles.hero}
          >
            {hero.thumbUri ? (
              <>
                <Image
                  testID="hero-cover"
                  source={{ uri: hero.thumbUri }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="cover"
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                />
                <LinearGradient
                  colors={['#0C0C0E00', '#0C0C0E', '#0C0C0EEB']}
                  locations={[0, 0.75, 1]}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 1 }}
                  style={styles.heroScrim}
                  pointerEvents="none"
                />
              </>
            ) : null}
            <View style={styles.heroBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.heroBadgeText} numberOfLines={1}>
                {current ? scopeName(db.tags, hero.plan.round?.filter ?? allShots) : '进行中'} · 全片剩 {hero.stats.shotCount - hero.stats.shotDone} 镜
              </Text>
            </View>
            <View style={styles.heroRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.heroTitle} numberOfLines={1}>
                  {hero.plan.title}
                </Text>
                <Text style={styles.heroMeta} numberOfLines={1}>
                  {current
                    ? `继续拍摄 · ${String(hero.plan.editOrder.indexOf(current.id) + 1).padStart(2, '0')} ${current.name}`
                    : `已拍 ${hero.stats.captured} · 已通过 ${hero.stats.shotDone}/${hero.stats.shotCount}`}
                </Text>
              </View>
              <View style={styles.heroPlay}>
                <Text style={styles.heroPlayGlyph}>▶</Text>
              </View>
            </View>
          </Pressable>
        ) : null}

        <SectionHeader title="全部计划" actionLabel={plans.length ? `全部 ${plans.length} 个` : undefined} />

        {summaries.length === 0 ? (
          <EmptyState
            title="还没有拍摄计划"
            hint="建一个计划，导入参考视频，拆出镜头后就能按镜头拍摄了"
            actionLabel="新建拍摄计划"
            onAction={() => router.push('/plan/new')}
          />
        ) : (
          <View style={styles.list}>
            {summaries.map(({ plan, stats, thumbUri }) => (
              <PlanRow
                key={plan.id}
                title={plan.title}
                meta={stats.shotCount ? `${stats.shotCount} 个镜头 · ${stats.completed ? '已完成 · ' : ''}已拍 ${stats.captured} · 已通过 ${stats.shotDone}`
                  : plan.extras?.length ? `临时加拍 · ${plan.extras.length} 条` : '暂无拍摄目标'}
                progress={stats.shotCount ? stats.shotDone / stats.shotCount : 0}
                thumbUri={thumbUri}
                onPress={() => router.push(`/plan/${plan.id}`)}
              />
            ))}
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="新建拍摄计划"
          onPress={() => router.push('/plan/new')}
          style={styles.newField}
        >
          <Text style={styles.newGlyph}>＋</Text>
          <Text style={styles.newLabel}>新建拍摄计划</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: space.lg, gap: space.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  title: { fontSize: fontSize.hero, fontWeight: '700', color: colors.textPrimary, letterSpacing: -0.4 },
  subtitle: { fontSize: fontSize.body, color: colors.textSecondary, marginTop: 4 },
  addButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addGlyph: { color: colors.textPrimary, fontSize: 20, marginTop: -2 },
  hero: {
    height: 186,
    borderRadius: radius.panel,
    backgroundColor: colors.surface,
    padding: space.lg,
    justifyContent: 'flex-end',
    gap: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  heroScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 60,
    bottom: 0,
  },
  heroBadge: {
    position: 'absolute',
    top: space.lg,
    left: space.lg,
    maxWidth: '90%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(12,12,14,0.72)',
  },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  heroBadgeText: { fontSize: fontSize.xs, color: colors.textPrimary },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.md },
  heroTitle: { fontSize: 20, fontWeight: '600', color: colors.textPrimary },
  heroMeta: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 4 },
  heroPlay: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroPlayGlyph: { color: colors.onAccent, fontSize: 15 },
  list: { gap: space.md },
  newField: {
    height: 54,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  newGlyph: { color: colors.textSecondary, fontSize: 16 },
  newLabel: { color: colors.textSecondary, fontSize: fontSize.body },
});
