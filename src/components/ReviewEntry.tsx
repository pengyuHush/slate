import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import type { PageGate } from './pk/PkHost';
import type { Plan, ReviewSession } from '../domain/types';
import { useStore } from '../store';
import { colors, space } from '../theme/design';

export const twoDigits = (n: number) => String(n).padStart(2, '0');

export function ReviewEntry({ plan, shotId = null, replay = false, gate, children }: {
  plan: Plan; shotId?: string | null; replay?: boolean;
  gate?: PageGate; children?: ReactNode;
}) {
  const router = useRouter();
  const focused = useRef(false);
  const locked = useRef(false);
  const release = useRef<(() => void) | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; release.current?.(); release.current=undefined; };
  }, []));
  const materials = useStore(s => s.db.materials);
  const sessions = plan.reviews?.shots?.filter(r => r.shotId === shotId);
  const unseen = shotId ? sessions?.find(r => r.mode === 'unseen') : plan.reviews?.plan;
  const again = sessions?.find(r => r.mode === 'replay');

  async function open(mode: ReviewSession['mode']) {
    if (locked.current || !focused.current) return;
    const done=gate?.acquire();
    if (gate && !done) return;
    release.current=done;
    locked.current = true;
    setBusy(true);
    try {
      const sessionId = await useStore.getState().openReview(plan.id, shotId, mode);
      if (focused.current) router.push({ pathname: '/plan/[planId]/review', params: { planId: plan.id, sessionId } });
    } catch (e) {
      done?.();
      if (focused.current) Alert.alert('无法打开初筛', e instanceof Error ? e.message : '请重试');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function entry(mode: ReviewSession['mode'], session: ReviewSession | undefined) {
    const current = session && materials.find(m => m.id === session.queue[0]);
    const name = mode === 'replay' ? '复看' : '初筛';
    const prefix = !shotId && current ? twoDigits(plan.editOrder.indexOf(current.shotId) + 1) + ' 镜' : '';
    const label = current ? `继续${name} · ${prefix}第 ${twoDigits(current.takeNo)} 条`
      : session ? name + '汇总' : mode === 'replay' ? '复看本镜' : shotId ? '只筛本镜' : '快速初筛';
    return <Pressable accessibilityRole="button" disabled={busy} onPress={() => void open(mode)}
      style={{ paddingVertical: space.md }}>
      <Text style={{ color: colors.accent }}>{label}</Text>
    </Pressable>;
  }

  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.lg }}>
    {!shotId && <Text style={{ color: colors.textSecondary }}>全计划初筛</Text>}
    {entry('unseen', unseen)}
    {(again || replay) && entry('replay', again)}
    {children}
  </View>;
}
