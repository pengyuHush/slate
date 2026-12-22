import { useFocusEffect, useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PkEntry } from '../../../src/components/pk/PkEntry';
import { PkHost, usePkHost } from '../../../src/components/pk/PkHost';
import { twoDigits } from '../../../src/components/ReviewEntry';
import { ReviewPlayer, type ReviewPlayerHandle, type ReviewPosition } from '../../../src/components/ReviewPlayer';
import { ReviewSummary } from '../../../src/components/ReviewSummary';
import { candidate, effectivePreferred } from '../../../src/domain/field';
import { getReview, sessions } from '../../../src/domain/review';
import type { SwipeAction } from '../../../src/domain/reviewGesture';
import type { Material, ReviewSession } from '../../../src/domain/types';
import { useStore } from '../../../src/store';
import { ConfirmDemotion, type PkReviewReceipt } from '../../../src/store/reviewActions';
import { colors, space, typography } from '../../../src/theme/design';

type Origin = { key: string; position: ReviewPosition };
const originKey = (s: ReviewSession, m: Material) => JSON.stringify([s.id,s.step,m.shotId,m.id,m.uri]);

function confirmChange(title: string, message: string, action: string) {
  return new Promise<boolean>(resolve => Alert.alert(title, message, [
    { text: '取消', style: 'cancel', onPress: () => resolve(false) },
    { text: action, onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) }));
}

export default function ReviewScreen() {
  const router = useRouter();
  const { planId, sessionId: initialId } = useLocalSearchParams<{ planId: string; sessionId: string }>();
  // Publishing the new round removes the old ID before navigation applies setParams.
  const [sessionId, setSessionId] = useState(initialId);
  const db = useStore(s => s.db);
  const ready = useStore(s => s.ready);
  const undo = useStore(s => s.reviewUndo);
  const plan = db.plans.find(p => p.id === planId);
  const session = plan && sessions(plan).find(s => s.id === sessionId);
  const byId = new Map(db.materials.map(m => [m.id, m]));
  const current = session && byId.get(session.queue[0] ?? '');
  const shot = current && db.shots.find(s => s.planId === planId && s.id === current.shotId);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<boolean | null>(null);
  const focused = useRef(false);
  const locked = useRef(false);
  const closing = useRef(false);
  const opened = useRef<string | null>(null);
  const player = useRef<ReviewPlayerHandle>(null);
  const origin = useRef<Origin | null>(null);
  const [restore, setRestore] = useState<Origin>();
  const [receipt, setReceipt] = useState<PkReviewReceipt>();
  const winner = receipt && shot && receipt.sessionId === session?.id && receipt.shotId === shot.id
    ? byId.get(receipt.winnerId) : undefined;
  const validReceipt = winner && shot && !shot.cancelled && effectivePreferred(shot,winner);
  if (receipt && !validReceipt) setReceipt(undefined);

  const pk = usePkHost({
    source: session?.mode === 'replay' ? '复看' : '初筛',
    beforeOpen: target => {
      if (!active || !focused.current || locked.current || closing.current || !session || !current ||
          target.id !== shot?.id || !player.current) return false;
      origin.current = { key: originKey(session,current), position: player.current.pauseAndSnapshot() };
      return true;
    },
    onReturn: ({shotId,winnerId,interrupted}) => {
      const saved = origin.current;
      origin.current = null;
      const latest = useStore.getState().db;
      const s = getReview(latest,sessionId);
      const m = latest.materials.find(row => row.id === s?.queue[0]);
      if (!saved || !s || !m) return;
      const key = originKey(s,m);
      const matches = saved.key === key && shotId === m.shotId;
      const position = matches && candidate(m)
        ? { ...saved.position, playing: saved.position.playing && !interrupted }
        : { ms: 0, playing: false, failed: !candidate(m) };
      setRestore({key,position});
      if (matches && winnerId && focused.current) setReceipt({sessionId,shotId,winnerId});
    },
  });
  const blocked = busy || pk.shield;
  usePreventRemove(blocked, () => {});
  useFocusEffect(useCallback(() => {
    focused.current = true;
    setActive(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
    const sub = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => {
      focused.current = false;
      setActive(false);
      setReceipt(undefined);
      sub.remove();
    };
  }, []));
  useEffect(() => {
    if (session) opened.current = session.id;
  }, [session]);
  useEffect(() => () => {
    if (opened.current) void useStore.getState().closeReview(opened.current).catch(() => Alert.alert('无法清理初筛进度'));
  }, []);

  const pkLocked = pk.locked;
  const exit = useCallback(() => {
    if (pkLocked() || locked.current || closing.current || !focused.current) return;
    closing.current = true;
    setActive(false);
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/materials');
  }, [router, pkLocked]);
  const invalid = !session || (!!session.queue.length && (!shot || shot.cancelled || current?.rating === 'rejected'));
  useEffect(() => {
    if (ready && invalid && !blocked && active && !pk.opened) exit();
  }, [ready, invalid, blocked, active, exit, pk.opened]);

  if (!ready || !plan || !session || active === null || pk.opened || invalid) return <PkHost host={pk} />;
  const { id, step, queue, order, shortcutShotId } = session;
  const canUndo = undo?.sessionId === id && undo.step === step;
  const group = shot ? order.filter(key => byId.get(key)?.shotId === shot.id) : [];
  const materials = shot ? db.materials.filter(m => m.shotId === shot.id) : [];
  const preferred = !!(current && shot && effectivePreferred(shot,current));
  const moreShots = queue.some(key => byId.get(key)?.shotId !== shot?.id);
  const title = shot ? `${twoDigits(plan.editOrder.indexOf(shot.id) + 1)} · ${shot.name}`
    : session.mode === 'replay' ? '复看汇总' : '初筛汇总';
  const rating = current && shot && (current.rating === 'preferred'
    ? preferred ? '首选' : '待复核'
    : current.ratingBeforeLoss === 'preferred' ? '待复核'
    : current.rating === 'backup' ? current.reviewed ? '备选' : '现场备选' : '待筛选');

  async function save(operation: () => Promise<void>) {
    if (pkLocked() || locked.current || closing.current || !focused.current || !active) return;
    locked.current = true;
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      if (focused.current) Alert.alert('初筛未保存', error instanceof Error ? error.message : '请重试');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function submit(input: SwipeAction | 'later' | 'unreadable') {
    if (!current) return;
    const action = input === 'preferred' && preferred ? 'keepPreferred' : input;
    void save(async () => {
      let expected: string | null = null;
      let demotion: ConfirmDemotion['demotion'] | undefined;
      while (focused.current) {
        try {
          await useStore.getState().reviewStep(id, step, current.id, action, expected, {
            receipt: action === 'later' ? receipt : undefined, demotion,
          });
          if (action === 'later') setReceipt(undefined);
          return;
        } catch (e) {
          if (e instanceof ConfirmDemotion && focused.current) {
            if (!await confirmChange('取消首选？', e.message, action === 'backup' ? '改为备选' : '淘汰')) return;
            demotion = e.demotion;
            continue;
          }
          if (action !== 'preferred' || !(e instanceof Error) || !('preferredId' in e)
              || typeof e.preferredId !== 'string' || !focused.current) throw e;
          const previous = useStore.getState().db.materials.find(m => m.id === e.preferredId);
          const ok = await confirmChange('更换首选？',
            `${previous ? '第 ' + twoDigits(previous.takeNo) + ' 条' : '原首选'}将转为备选。`, '更换');
          if (!ok) return;
          expected = e.preferredId;
        }
      }
    });
  }

  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="返回" disabled={blocked} onPress={exit} style={styles.button}>
        <Text style={typography.rowTitle}>‹ 返回</Text>
      </Pressable>
      <Text numberOfLines={1} style={styles.title}>{title}</Text>
      <Pressable accessibilityRole="button" disabled={!canUndo || blocked}
        onPress={() => void save(() => useStore.getState().undoReview(id, step))} style={styles.button}>
        <Text style={{ color: canUndo ? colors.accent : colors.textTertiary }}>撤销</Text>
      </Pressable>
    </View>
    {current && shot ? <>
      <View style={styles.detailRow}>
        <Text style={styles.detail}>本镜 {group.indexOf(current.id) + 1} / {group.length} · 第 {twoDigits(current.takeNo)} 条 · {rating}</Text>
        <PkEntry shot={shot} materials={materials} host={pk} compact disabled={blocked || !active} />
      </View>
      {(validReceipt || (shortcutShotId === shot.id && materials.some(m => effectivePreferred(shot,m)))) &&
        <Pressable accessibilityRole="button" disabled={blocked} onPress={() => submit('later')} style={styles.shortcut}>
        {validReceipt && winner && <Text style={typography.body}>第 {twoDigits(winner.takeNo)} 条已设为首选</Text>}
        <Text style={{ color: colors.accent }}>{validReceipt ? '' : '已设首选 · '}{moreShots ? '下一镜' : '查看汇总'}</Text>
      </Pressable>}
      <ReviewPlayer key={originKey(session,current)} material={current} active={active} busy={blocked} submit={submit}
        preferred={preferred} handleRef={player} restore={restore?.key === originKey(session,current) ? restore.position : undefined} />
    </> : !queue.length && <ReviewSummary db={db} plan={plan} session={session} busy={blocked}
      showExtras={() => {
        if (active && focused.current && !closing.current && !locked.current)
          router.push(`/plan/${planId}/extras`);
      }}
      revisit={(reason, shotId) => void save(() => useStore.getState().revisit(id, step, reason, shotId))}
      next={() => void save(async () => {
        const next = await useStore.getState().startNextReview(id, step);
        opened.current = next;
        setSessionId(next);
        router.setParams({ sessionId: next });
      })} />}
    <PkHost host={pk} />
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { ...typography.sectionTitle, flex: 1, textAlign: 'center' },
  detailRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.md,
    paddingHorizontal: space.md, marginBottom: space.sm },
  detail: { ...typography.body, flexShrink: 1, textAlign: 'center' },
  shortcut: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md, minHeight: 44 },
  button: { padding: space.md, minWidth: 68, alignItems: 'center' },
});
