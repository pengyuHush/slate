import { useFocusEffect, usePreventRemove, useRouter } from 'expo-router';
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Image, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { statusOf, summarizeScope } from '../domain/field';
import { orderedShots, planShots, shotCoverUri } from '../domain/shot';
import { filterShots, reorderVisible, resumeRound, shootingOrder, wrapScope } from '../domain/shootingRound';
import type { FieldFilter, OrderView, Plan, Shot } from '../domain/types';
import { useStore } from '../store';
import { colors, fontSize, radius, space } from '../theme/design';
import { allShots, Choice, FieldFilters, scopeName, toggle } from './FieldFilters';
import { PrimaryButton } from './PrimaryButton';
import { WrapSheet } from './WrapSheet';

type Draft = { mode: 'sort'; ids: string[]; version: number } |
  { mode: 'tags'; ids: string[]; add: string[]; remove: string[] };

function Handle({ move }: { move: (delta: number) => void }) {
  const [delta, setDelta] = useState(0);
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderMove: (_, gesture) => setDelta(gesture.dy),
    onPanResponderRelease: (_, gesture) => {
      move(Math.round(gesture.dy / 92));
      setDelta(0);
    },
    onPanResponderTerminate: () => setDelta(0),
  }), [move]);
  return (
    <View {...responder.panHandlers} style={{ padding: 10, transform: [{ translateY: delta }] }}>
      <Text style={{ color: delta ? colors.accent : colors.textSecondary, fontSize: 24 }}>≡</Text>
    </View>
  );
}

export function ShotList({ plan, resume, resumeRoundId, header, rename, onBlockedChange }: {
  plan: Plan;
  resume?: string;
  resumeRoundId?: string;
  header: React.ReactNode;
  rename: (shot: Shot) => void;
  onBlockedChange: (blocked: boolean) => void;
}) {
  const db = useStore(state => state.db);
  const undo = useStore(state => state.undo);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<OrderView>(plan.round?.view ?? 'shoot');
  const [filter, setFilter] = useState(plan.round?.filter ?? allShots);
  const [menu, setMenu] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [wrap, setWrap] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const focused = useRef(false);
  const consumed = useRef(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const anchor = useRef(plan.round?.anchorId);
  const shots = view === 'edit' ? planShots(db, plan.id) : shootingOrder(db, plan.id);
  const visible = filterShots(db, shots, filter);
  const rows = draft?.mode === 'sort' ? orderedShots(db, plan.id, draft.ids) : visible;
  const stats = summarizeScope(db, visible);
  const group = summarizeScope(db, wrapScope(db, plan.id, filter));
  const current = resumeRound(db, plan.id);
  const positions = new Map(plan.editOrder.map((id, i) => [id, i + 1]));
  const number = (id: string) => String(positions.get(id)).padStart(2, '0');
  const counts = new Map<string, number>();
  for (const take of db.materials) counts.set(take.shotId, (counts.get(take.shotId) ?? 0) + 1);

  function closeWrap() {
    if (undo?.mode === 'wrap' && undo.planId === plan.id) useStore.getState().clearUndo();
    setWrap(false);
  }
  const editing = !!draft || !!menu || wrap;
  useLayoutEffect(() => {
    if (!editing && !busy) return;
    onBlockedChange(true);
    return () => onBlockedChange(false);
  }, [editing, busy, onBlockedChange]);
  usePreventRemove(editing, () => {
    if (wrap) closeWrap();
    else if (draft) setDraft(undefined);
    else setMenu(undefined);
  });
  useFocusEffect(useCallback(() => {
    focused.current = true;
    setHidden(false);
    return () => { focused.current = false; };
  }, []));

  const run = useCallback(async (action: () => Promise<void>) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (focused.current && !useStore.getState().saveError) Alert.alert('操作失败', String(error));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    if (consumed.current || !resume || !resumeRoundId) return;
    consumed.current = true;
    void run(async () => {
      const id = await useStore.getState().activateRound(plan.id, { roundId: resumeRoundId, shotId: resume });
      if (id && focused.current) router.push(`/plan/${plan.id}/shoot/${id}`);
    });
  }, [plan.id, resumeRoundId, resume, router, run]));

  function change(next: FieldFilter) {
    if (JSON.stringify(next) === JSON.stringify(filter)) return;
    void run(async () => {
      if (plan.round) await useStore.getState().endRound(plan.id);
      setFilter(next);
      setMenu(undefined);
    });
  }

  function enter(id: string, mode: 'round' | 'view' | 'wrap', replayId?: string) {
    setMenu(undefined);
    if (!replayId && undo) useStore.getState().clearUndo();
    if (mode === 'wrap') setHidden(true);
    router.push({ pathname: '/plan/[planId]/shoot/[shotId]', params: {
      planId: plan.id, shotId: id, mode, ...(replayId && { replayId }),
    } });
  }

  function start(shot?: Shot) {
    void run(async () => {
      if (shot?.cancelled) return enter(shot.id, 'view');
      const id = (!shot && current) ? await useStore.getState().activateRound(plan.id) :
        await useStore.getState().startRound(plan.id, filter, view, shot?.id);
      if (id) enter(id, 'round');
    });
  }

  const undoAction = undo?.planId === plan.id ? () => run(async () => {
    await useStore.getState().undoDecision();
    enter(undo.shotId, undo.mode, undo.materialId);
  }) : undefined;

  const sort = () => setDraft({ mode: 'sort', version: db.revision, ids: (view === 'edit' ? shots : visible).map(s => s.id) });
  function move(index: number, delta: number) {
    if (draft?.mode !== 'sort') return;
    const ids = [...draft.ids];
    const [id] = ids.splice(index, 1);
    if (!id) return;
    ids.splice(Math.max(0, index + delta), 0, id);
    setDraft({ ...draft, ids });
  }

  function tag(ids: string[]) {
    setMenu(undefined);
    setDraft({ mode: 'tags', ids, add: [], remove: [] });
  }

  function save() {
    if (!draft) return;
    void run(async () => {
      const store = useStore.getState();
      if (draft.mode === 'sort') {
        if (db.revision !== draft.version) {
          sort();
          throw Error('计划已变化，已刷新排序草稿');
        }
        await store.saveOrder(plan.id, view, reorderVisible(shots.map(s => s.id), draft.ids));
      } else {
        await store.editTags(draft.ids, draft.add, draft.remove);
      }
      setDraft(undefined);
    });
  }

  const subject = db.tags.find(t => t.id === filter.tagIds[0])?.name.replace(/出镜$/, '');
  const label = current ? `继续拍摄 · ${number(current.id)}`
    : !rows.length ? '清除筛选' : !stats.target ? '无拍摄目标'
    : !stats.remaining ? '查看收工检查' : filter.tagIds.length || filter.statuses.length
    ? `拍${subject && subject.length <= 3 && filter.tagIds.length === 1 ? subject : '摄'} · 剩 ${stats.remaining} 镜` : '开始拍摄';
  const openWrap = () => { setMenu(undefined); setWrap(true); };
  const orderName = view === 'edit' ? '成片顺序' : '拍摄顺序';
  const people = db.tags.filter(t => filter.tagIds.includes(t.id) && t.dimension === 'person' && t.role !== 'empty');
  const skipped = shots.filter(s => plan.round?.skippedIds.includes(s.id) && !s.cancelled && statusOf(db, s) !== '已通过');
  const target = plan.round?.anchorId;
  const nearest = target === undefined ? undefined : rows.reduce<Shot | undefined>((prev, row) => {
    const dist = (s: Shot) => Math.abs(Number(number(target)) - Number(number(s.id)));
    return !prev || dist(row) < dist(prev) ? row : prev;
  }, undefined);

  return <>
    <ScrollView ref={scroll} accessibilityLabel="计划镜头清单" contentContainerStyle={styles.content}
      maintainVisibleContentPosition={{ minIndexForVisible: 0 }}>
      {!draft && header}
      <Text style={styles.title}>参考镜头清单</Text>
      {!draft ? <>
        <View style={styles.row}>
          <Choice label="拍摄顺序" active={view === 'shoot'} onPress={() => setView('shoot')} />
          <Choice label="成片顺序" active={view === 'edit'} onPress={() => setView('edit')} />
          <Choice label="调整顺序" onPress={sort} />
          <Choice label="批量标记" onPress={() => tag([])} />
        </View>
        <FieldFilters tags={db.tags} filter={filter} change={change} />
        <Text style={styles.note}>{scopeName(db.tags, filter)} · {stats.target
          ? `已拍 ${stats.captured} · 已通过 ${stats.approved}/${stats.target}` : rows.length ? '无拍摄目标，可恢复已取消的镜头' : '没有匹配的镜头'}</Text>
        {people.length > 0 && <Text style={styles.note}>全部{people.map(t => t.name).join('、')}镜头 · 还剩 {group.remaining} 镜</Text>}
        {skipped.length > 0 && <Text style={styles.warn}>本轮跳过 · {skipped.map(s => number(s.id) + ' ' + statusOf(db, s)).join('、')}</Text>}
        {shots.some(s => s.cancelled) && <Choice label="查看已取消" onPress={() => change({ tagIds: [], statuses: ['已取消'] })} />}
      </> : draft.mode === 'sort' ? (
        <Text style={styles.note}>调整{orderName} · {view === 'edit' ? '显示全片' : '只移动可见镜头'} · 拖动 ≡ 或点箭头</Text>
      ) : <>
        <Text style={styles.note}>已选 {draft.ids.length} 镜 · 点标签添加，再点移除，第三次取消</Text>
        <View style={styles.row}>
          {db.tags.map(t => {
            const add = draft.add.includes(t.id);
            const remove = draft.remove.includes(t.id);
            return <Choice key={t.id} active={add || remove} label={(add ? '＋' : remove ? '－' : '') + t.name} onPress={() => {
              const keep = draft.add.filter(id => {
                const other = db.tags.find(item => item.id === id);
                return id !== t.id && (t.dimension !== 'person' || other?.dimension !== 'person' ||
                  (t.role === 'empty') === (other.role === 'empty'));
              });
              setDraft({ ...draft,
                add: add || remove ? draft.add.filter(id => id !== t.id) : [...keep, t.id],
                remove: add || remove ? toggle(draft.remove, t.id) : draft.remove });
            }} />;
          })}
          <Choice label="管理标签" onPress={() => router.push('/tags')} />
        </View>
      </>}
      {rows.map((shot, index) => {
        const id = shot.id;
        const uri = shotCoverUri(db.clips, shot);
        const state = statusOf(db, shot);
        const selected = draft?.mode === 'tags' && draft.ids.includes(id);
        return (
          <View key={id} onLayout={event => {
            if (anchor.current && nearest?.id === id) {
              anchor.current = undefined;
              scroll.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 170), animated: false });
            }
          }}>
            <View style={[styles.card, selected && styles.selected]}>
              <Pressable accessibilityRole="button" disabled={draft?.mode === 'sort' || (!!draft && shot.cancelled)} style={styles.main}
                onPress={() => draft?.mode === 'tags' ? setDraft({ ...draft, ids: toggle(draft.ids, id) }) : start(shot)}>
                <Text style={styles.note}>{selected ? '✓' : number(id)}</Text>
                <View style={styles.thumb}>{uri && <Image source={{ uri }} style={StyleSheet.absoluteFill} />}</View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} numberOfLines={1}>{shot.name}</Text>
                  <Text style={styles.meta} numberOfLines={1}>{db.tags.filter(t => shot.tagIds.includes(t.id)).map(t => t.name).join(' · ') || '无标签'}</Text>
                  <Text style={[styles.meta, state === '已通过' && { color: colors.success }]}>{state} · {counts.get(id) ?? 0} 条原片</Text>
                </View>
              </Pressable>
              {draft?.mode === 'sort' ? <>
                <Choice label="↑" accessibilityLabel={`上移 ${shot.name}`} onPress={() => move(index, -1)} />
                <Choice label="↓" accessibilityLabel={`下移 ${shot.name}`} onPress={() => move(index, 1)} />
                <Handle move={delta => move(index, delta)} />
              </> : !draft ? <Choice label="•••" accessibilityLabel={`镜头操作 ${shot.name}`} onPress={() => setMenu(menu === id ? undefined : id)} /> : null}
            </View>
            {!draft && menu === id && <View style={styles.row}>
              {!shot.cancelled && <>
                <Choice label="改名" accessibilityLabel={`修改镜头名称 ${shot.name}`} onPress={() => { setMenu(undefined); rename(shot); }} />
                <Choice label="编辑标签" onPress={() => tag([id])} />
                <Choice label="标记补拍" onPress={() => run(async () => { await useStore.getState().requestRetake(id); setMenu(undefined); })} />
              </>}
              <Choice label={shot.cancelled ? '恢复拍摄' : '取消拍摄'} onPress={() => run(async () => {
                await useStore.getState().setCancelled(id, !shot.cancelled);
                setMenu(undefined);
              })} />
            </View>}
          </View>
        );
      })}
    </ScrollView>
    <View style={[styles.footer, { paddingBottom: insets.bottom + space.sm }]}>
      {draft ? <>
        <PrimaryButton label="放弃" variant="outline" disabled={busy} onPress={() => setDraft(undefined)} />
        <PrimaryButton label="保存" style={{ flex: 1 }} onPress={save} disabled={busy || !draft.ids.length} />
      </> : <>
        {undo?.planId === plan.id && <Choice label="撤销" onPress={() => undoAction?.()} />}
        <PrimaryButton label={label} style={{ flex: 1 }} disabled={busy || (!current && !!rows.length && !stats.target)}
          onPress={() => current ? start() : !rows.length ? change(allShots) : !stats.remaining ? openWrap() : start()} />
        <PrimaryButton label="收工" variant="outline" onPress={openWrap} />
      </>}
    </View>
    {wrap && <WrapSheet visible={!hidden} plan={plan} filter={filter} shoot={id => enter(id, 'wrap')}
      close={closeWrap} undo={undo?.mode === 'wrap' ? undoAction : undefined} />}
  </>;
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.lg, gap: space.sm, paddingBottom: space.xl },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, alignItems: 'center' },
  footer: { flexDirection: 'row', padding: space.md, gap: space.sm, alignItems: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderRadius: radius.lg, backgroundColor: colors.surface, padding: space.sm, height: 84 },
  selected: { backgroundColor: colors.accentSoft },
  main: { flexDirection: 'row', flex: 1, gap: space.sm, alignItems: 'center' },
  thumb: { width: 42, height: 64, borderRadius: radius.sm, backgroundColor: colors.surface2, overflow: 'hidden' },
  title: { fontSize: fontSize.lg, fontWeight: '600', marginTop: space.md, color: colors.textPrimary },
  name: { fontSize: fontSize.body, fontWeight: '600', color: colors.textPrimary },
  meta: { fontSize: fontSize.xs, color: colors.textSecondary },
  note: { fontSize: fontSize.sm, color: colors.textSecondary },
  warn: { fontSize: fontSize.sm, color: colors.tagAmber },
});
