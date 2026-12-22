import { Pressable, ScrollView, Text } from 'react-native';
import { newReviewIds } from '../domain/review';
import type { Db, Plan, ReviewReason, ReviewSession } from '../domain/types';
import { colors, radius, space, typography } from '../theme/design';
import { twoDigits } from './ReviewEntry';

export function ReviewSummary({ db, plan, session, busy, revisit, next, showExtras }: {
  db: Db; plan: Plan; session: ReviewSession; busy: boolean;
  revisit: (reason: ReviewReason, shotId?: string) => void;
  next: () => void;
  showExtras: () => void;
}) {
  const added = newReviewIds(db, plan.id, session).length;
  const pending = session.deferred;
  const skipped = pending.filter(d => d.reason === 'skip').length;
  const unreadable = pending.filter(d => d.reason === 'unreadable').length;
  const later = new Set(pending.filter(d => d.reason === 'later').map(d => d.id));
  const groups = new Map<string, number>();
  for (const m of db.materials) {
    if (later.has(m.id)) groups.set(m.shotId, (groups.get(m.shotId) ?? 0) + 1);
  }
  function row(label: string, action: () => void) {
    return <Pressable key={label} accessibilityRole="button" disabled={busy} onPress={action}
      style={{ backgroundColor: colors.surface2, padding: space.lg, borderRadius: radius.md }}>
      <Text style={[typography.rowTitle, { color: colors.accent }]}>{label}</Text>
    </Pressable>;
  }
  return <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.md }}>
    <Text style={typography.screenTitle}>{pending.length || added ? `待复查 ${pending.length + added} 条` : '本轮已筛完'}</Text>
    {added > 0 && row(`初筛新增 ${added} 条`, next)}
    {skipped > 0 && row(`跳过 ${skipped} 条 · 再看跳过项`, () => revisit('skip'))}
    {unreadable > 0 && row(`无法读取 ${unreadable} 条 · 重试`, () => revisit('unreadable'))}
    {groups.size > 0 && <Text style={typography.body}>本镜余下未筛</Text>}
    {plan.editOrder.map((id, i) => groups.has(id) &&
      row(`${twoDigits(i + 1)} 镜 · 看余下 ${groups.get(id)} 条`, () => revisit('later', id)))}
    {session.shotId === null && !session.queue.length && !!plan.extras?.length &&
      row(`查看临时加拍 · ${plan.extras.length} 条`, showExtras)}
  </ScrollView>;
}
