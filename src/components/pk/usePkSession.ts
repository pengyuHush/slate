import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { derivePk, PkError, reducePk, type PkIntent } from '../../domain/pk';
import type { PkSession, Shot } from '../../domain/types';
import { useStore } from '../../store';
import type { PkStageHandle, PkStageStatus, PkTransitionKind } from './PkStage';

const initialStatus: PkStageStatus = { top:'loading', bottom:'loading', expanded:false };
type Action = PkIntent['type'] | 'confirm' | 'leave' | 'restart' | 'close';
type Options = {
  origin: Shot;
  focused: boolean;
  onClose: (interrupted: boolean, winnerId?: string) => void;
};
type Problem = { message: string; action: Action; conflict: boolean; stale: boolean; retryId?: string };
type Sample = { positions: PkSession['positions']; muted: boolean };

function transitionKind(s: PkSession, action: Action): PkTransitionKind | undefined {
  if (action === 'undo') {
    const move = s.turns.at(-1)?.move;
    if (move) return move === 'keep' ? 'undoKeep' : move === 'promote' ? 'undoPromote' : 'undoSkip';
  }
  if (action === 'keep' || action === 'promote' || action === 'skip') return action;
}

function sample(stage: PkStageHandle | null, s: PkSession) {
  const { top, bottom } = derivePk(s);
  const current = stage?.snapshot() ?? [];
  return s.positions.filter(p => p.id === top || p.id === bottom)
    .map(p => current.find(c => c.id === p.id) ?? p);
}

// Keep the displayed pair stable until its animation and its durable write both finish.
export function usePkSession({origin, focused, onClose}: Options) {
  const [session, display] = useState<PkSession>();
  const [problem, setProblem] = useState<Problem>();
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(true);
  const [autoId, setAutoId] = useState<string>();
  const [muted, setMuted] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const active = focused && foreground;
  const stage = useRef<PkStageHandle>(null);
  const latest = useRef<PkSession | undefined>(undefined);
  const live = useRef(false);
  const locked = useRef(true);
  const closed = useRef(false);
  const interrupted = useRef(false);
  const interruptionId = useRef(0);
  const preference = useRef(false);
  const pending = useRef<Sample | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const started = useRef(false);

  const report = useCallback((error: unknown, action: Action, retryId?: string) => {
    if (!live.current || closed.current) return;
    const message = error instanceof Error ? error.message : '保存未完成，请重试';
    const conflict = error instanceof PkError && (error.code === 'conflict' || error.code === 'stale');
    setProblem({message, action, conflict, stale:error instanceof PkError && error.code==='stale', retryId});
  }, []);

  const close = useCallback(async (winner?: string) => {
    if (closed.current) return;
    closed.current = true;
    pending.current = null;
    // A stalled native source replacement must not trap the user after a durable save.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([stage.current?.clear(), new Promise<void>(resolve=>{
        timer=setTimeout(resolve,1500);
      })]);
    } catch { /* Unmount still releases both slots. */ }
    finally { clearTimeout(timer); }
    if (live.current) onClose(interrupted.current, winner);
  },[onClose]);

  useEffect(() => {
    live.current = true;
    if (!started.current) {
      started.current = true;
      void useStore.getState().openPk(origin.planId,origin.id).then(s => {
        if (!live.current) return;
        latest.current = s;
        preference.current = s.muted;
        setMuted(s.muted);
        display(s);
      }).catch(error => report(error,'close')).finally(() => {
        locked.current = false;
        if (live.current) setBusy(false);
      });
    }
    return () => { live.current = false; };
  }, [origin.id, origin.planId, report]);

  // Only one checkpoint is in flight. New samples replace the pending one.
  const checkpoint = useCallback((newMute?: boolean) => {
    const s = latest.current;
    if (!s || locked.current || closed.current || !live.current) return;
    if (typeof newMute === 'boolean') {
      preference.current = newMute;
      setMuted(newMute);
    }
    pending.current = {positions:sample(stage.current,s), muted:preference.current};
    if (saving.current) return;
    saving.current = (async () => {
      while (pending.current && latest.current && !closed.current) {
        const data = pending.current;
        pending.current = null;
        const current = latest.current;
        const intent: PkIntent = {type:'mute', ...data};
        if (reducePk(current,intent) === current) continue;
        latest.current = await useStore.getState().stepPk(current,intent);
        if (live.current && !locked.current) display(latest.current);
      }
    })().catch(error => report(error,'checkpoint')).finally(() => {
      saving.current = null;
    });
  },[report]);

  const interrupt = useCallback(() => {
    interrupted.current = true;
    interruptionId.current++;
    setAutoId(undefined);
    stage.current?.pause();
    checkpoint();
  },[checkpoint]);

  useFocusEffect(useCallback(() => () => {
    if (live.current && !closed.current) interrupt();
  }, [interrupt]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') interrupt();
      setForeground(state === 'active');
    });
    return () => sub.remove();
  }, [interrupt]);

  async function perform(action: Action, retryId?: string) {
    if (locked.current || closed.current || !live.current || !active) return;
    locked.current = true;
    const startInterruption = interruptionId.current;
    setBusy(true);
    setProblem(undefined);
    setAutoId(undefined);
    try {
      stage.current?.pause();
      const captured = session && sample(stage.current,session);
      await saving.current;
      pending.current = null;
      const store = useStore.getState();
      if (action === 'close') return await close();
      if (action === 'restart') {
        const key = latest.current ?? origin.pk;
        if (!key) return await close();
        const next = await store.restartPk(key);
        if (!live.current) return;
        latest.current = next;
        setMuted(preference.current = next.muted);
        setStatus(initialStatus);
        display(next);
        return;
      }
      let s = latest.current;
      if (!s || !session) return await close();
      if (s.muted !== preference.current) {
        s = await store.stepPk(s,{ type:'mute', muted:preference.current });
        latest.current = s;
      }
      const {top,bottom} = derivePk(s);
      if (action === 'confirm') {
        if (status.top !== 'ready' || s.mode !== 'result') return;
        const answer = await store.confirmPk(s,top);
        return await close(answer.winnerId);
      }
      if (action === 'leave' || action === 'checkpoint') {
        const saved = await store.stepPk(s,{type:'checkpoint',positions:captured});
        latest.current = saved;
        if (action === 'leave') return await close();
        if (live.current) display(saved);
        return;
      }
      const ready = status.top === 'ready' && status.bottom === 'ready';
      const intent: PkIntent = {type:action, top,bottom:bottom ?? undefined,
        positions:captured,ready,retryId};
      const preview = reducePk(s,intent);
      const pair = derivePk(preview);
      const find = (id: string) => store.db.materials.find(m=>m.id===id);
      const nextTop = find(pair.top);
      const nextBottom = pair.bottom ? find(pair.bottom) : null;
      const kind = transitionKind(s,action);
      const animation = kind && nextTop && nextBottom !== undefined
        ? stage.current?.transition(kind,{top:nextTop,bottom:nextBottom}) : undefined;
      const [write] = await Promise.allSettled([store.stepPk(s,intent),animation] as const);
      if (write.status === 'rejected') throw write.reason;
      latest.current = write.value;
      if (!live.current) return;
      const nextId = pair.bottom;
      if ((action==='keep' || action==='promote' || action==='skip') && nextId && startInterruption===interruptionId.current &&
          AppState.currentState !== 'inactive' && AppState.currentState !== 'background') setAutoId(nextId);
      setStatus(old=>({...old,top:pair.top===top ? old.top : 'loading', bottom:'loading'}));
      display(write.value);
    } catch (e) {
      report(e,action,retryId);
    } finally {
      if (live.current && !closed.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  return { session, problem, stage, status, setStatus, active, autoId, muted, busy, perform,
    checkpoint, interrupt, dismissProblem:()=>setProblem(undefined) };
}
