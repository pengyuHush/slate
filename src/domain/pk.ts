import { candidate, effectivePreferred } from './field';
import type { Availability, Db, Material, PkPosition, PkSession, PkTurn, Shot } from './types';

export class PkError extends Error {
  constructor(readonly code: 'conflict' | 'stale' | 'insufficient' | 'unreadable', message: string) {
    super(message);
  }
}

export type PkIntent = {
  type: PkTurn['move'] | 'retry' | 'backToResult' | 'finish' | 'continue' | 'undo' | 'checkpoint' | 'mute';
  top?: string;
  bottom?: string;
  positions?: PkSession['positions'];
  retryId?: string;
  muted?: boolean;
  ready?: boolean;
};

export function pkCandidates(db: Db, shotId: string) {
  return db.materials.filter(m => m.shotId === shotId && candidate(m)).sort((a,b) => a.takeNo - b.takeNo);
}

export function newPkCount(db: Db, s: PkSession) {
  return db.materials.filter(m => m.shotId === s.shotId && m.takeNo > s.startLastTakeNo && candidate(m)).length;
}

// Include identity and confirmation for old preferences even when excluded by the file probe.
function snapshot(shot: Shot, m: Material) {
  const { id, requestId, takeNo, rating, ratingBeforeLoss } = m;
  return { id, requestId, takeNo, rating, ratingBeforeLoss, confirmed:shot.confirmedIds.includes(id) };
}

function oldRatings(db: Db, shot: Shot) {
  return db.materials.filter(m => m.shotId === shot.id && (m.rating === 'preferred' || m.ratingBeforeLoss))
    .sort((a,b) => a.takeNo - b.takeNo).map(m => snapshot(shot,m));
}

export function samePkRating(a: PkSession['oldRatings'][number], b: PkSession['oldRatings'][number]) {
  return a.id === b.id && a.requestId === b.requestId && a.takeNo === b.takeNo &&
    a.rating === b.rating && a.ratingBeforeLoss === b.ratingBeforeLoss && a.confirmed === b.confirmed;
}

export function pkSize(bytes: number) {
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0;
}

// Business conflicts keep the original, replayable session for an explicit restart or discard.
export function pkConflict(db: Db, s: PkSession): string | null {
  const shot = db.shots.find(row => row.id === s.shotId && row.planId === s.planId);
  if (!shot || !db.plans.some(p => p.id === s.planId)) return '镜头或计划已删除';
  if (shot.cancelled) return '镜头已取消';
  if (shot.retakeRequested !== s.retake) return '本镜补拍状态已变化';
  const current = new Map(db.materials.filter(m => m.shotId === shot.id).map(m => [m.id,m]));
  for (const member of s.roster) {
    const m = current.get(member.id);
    if (!m || !candidate(m) || !samePkRating(snapshot(shot,m),member) || pkSize(m.sizeBytes) !== member.sizeBytes)
      return '第 ' + String(member.takeNo).padStart(2,'0') + ' 条原片或评级已变化';
  }
  const preferred = db.materials.find(m => effectivePreferred(shot,m))?.id ?? null;
  const old = oldRatings(db,shot);
  if (preferred !== s.basePreferredId || s.oldRatings.length !== old.length ||
      old.some((m,i) => !samePkRating(m,s.oldRatings[i]))) return '本镜原首选已变化';
  return null;
}

export function createPk(db: Db, planId: string, shotId: string, id: string,
                         probes: ReadonlyMap<string,Availability>): PkSession {
  const shot = db.shots.find(row => row.id === shotId && row.planId === planId);
  if (!shot || shot.cancelled) throw new PkError('conflict','镜头已取消或不存在');
  const candidates = pkCandidates(db,shotId);
  const basePreferredId = candidates.find(m => effectivePreferred(shot,m))?.id ?? null;
  const roster = candidates.filter(m => {
    const status = probes.get(m.id);
    if (!status) throw new PkError('unreadable','尚未检查全部原片');
    return status === 'present' || status === 'unknown';
  }).map(m => ({ ...snapshot(shot,m), sizeBytes:pkSize(m.sizeBytes) }));
  if (roster.length < 2) throw new PkError('insufficient','本镜可用原片不足两条');
  return {
    planId, shotId, id, seq:0, version:1, roster, startLastTakeNo:shot.lastTakeNo,
    basePreferredId, starId:roster.some(m => m.id === basePreferredId) ? basePreferredId : null,
    retake:shot.retakeRequested, oldRatings:oldRatings(db,shot), turns:[], mode:'duel', retryId:null,
    positions:roster.map(m => ({id:m.id, ms:0, ended:false})), muted:false,
  };
}

function stale(): never {
  throw new PkError('stale','本轮 PK 已变化，请重新查看');
}

// All visible state comes from one replay, including the pair restored by undo.
export function derivePk(s: PkSession) {
  let top = s.starId ?? s.roster[0].id;
  const queue = s.roster.map(m => m.id).filter(id => id !== top);
  const skipped = new Set<string>();
  let cursor = 0;
  let played = 0;
  for (const turn of s.turns) {
    if (turn.top !== top) stale();
    if (turn.fromRetry) {
      if (turn.move === 'skip' || !skipped.delete(turn.bottom)) stale();
    } else if (turn.bottom !== queue[cursor++]) stale();
    if (turn.move === 'skip') skipped.add(turn.bottom);
    else {
      if (turn.move === 'promote') top = turn.bottom;
      played++;
    }
  }
  if (s.mode === 'retry' ? !s.retryId || !skipped.has(s.retryId) : s.retryId !== null) stale();
  if (s.mode === 'duel' && cursor >= queue.length) stale();
  const remaining = queue.slice(cursor);
  const bottom = s.mode === 'duel' ? remaining[0] : s.retryId;
  return { top, bottom, remaining, skipped:[...skipped], played, untested:queue.length - played };
}

export function validPkPosition(p: PkPosition) {
  return Number.isSafeInteger(p.ms) && p.ms >= 0 && typeof p.ended === 'boolean';
}

function setPositions(s: PkSession, updates: PkSession['positions']) {
  if (!updates.length) return s;
  let changed = false;
  const positions = s.positions.map(old => {
    const pos = updates.find(p => p.id === old.id);
    if (!pos || (pos.ms === old.ms && pos.ended === old.ended)) return old;
    changed = true;
    return {id:old.id, ms:pos.ms, ended:pos.ended};
  });
  return changed ? {...s,positions} : s;
}

function snapshotPosition(s: PkSession, id: string): PkPosition {
  const { ms, ended } = s.positions.find(p => p.id === id)!;
  return { ms, ended };
}

function transition(s: PkSession, intent: PkIntent) {
  const { top, bottom, skipped, remaining, played } = derivePk(s);
  if ((intent.top !== undefined && intent.top !== top) ||
      (intent.bottom !== undefined && intent.bottom !== bottom)) stale();
  const positions = intent.positions ?? [];
  if (new Set(positions.map(p => p.id)).size !== positions.length ||
      positions.some(p => !validPkPosition(p) || (p.id !== top && p.id !== bottom))) stale();
  const saved = setPositions(s,positions);
  const result = (): PkSession => ({...saved, mode:'result', retryId:null});
  switch (intent.type) {
    case 'keep':
    case 'promote':
    case 'skip': {
      if (!bottom || intent.top !== top || intent.bottom !== bottom || positions.length !== 2) stale();
      const fromRetry = s.mode === 'retry';
      if (intent.type === 'skip' && intent.ready) stale();
      if (fromRetry && intent.type === 'skip') return result();
      if (intent.type !== 'skip' && !intent.ready) throw new PkError('unreadable','请等待两条原片就绪');
      const turn: PkTurn = { top, bottom, fromRetry, move:intent.type,
        topPosition:snapshotPosition(saved,top), bottomPosition:snapshotPosition(saved,bottom) };
      return {...(fromRetry || remaining.length === 1 ? result() : saved), turns:[...s.turns,turn]};
    }
    case 'finish':
      if (s.mode !== 'duel') stale();
      if (!played && !skipped.length && !intent.ready) throw new PkError('unreadable','请等待两条原片就绪');
      return result();
    case 'continue':
      if (s.mode !== 'result' || !remaining.length) stale();
      return {...saved,mode:'duel' as const};
    case 'retry':
      if (s.mode !== 'result' || !intent.retryId || !skipped.includes(intent.retryId)) stale();
      return {...saved, mode:'retry' as const, retryId:intent.retryId};
    case 'backToResult':
      if (s.mode !== 'retry') stale();
      return result();
    case 'undo': {
      const last = s.turns[s.turns.length - 1];
      if (!last) stale();
      const restored = setPositions(saved, [
        {id:last.top, ...last.topPosition}, {id:last.bottom, ...last.bottomPosition},
      ]);
      const mode: PkSession['mode'] = last.fromRetry ? 'retry' : 'duel';
      return {...restored, turns:s.turns.slice(0,-1), mode, retryId:last.fromRetry ? last.bottom : null};
    }
    case 'checkpoint':
      return saved;
    case 'mute':
      if (typeof intent.muted !== 'boolean') stale();
      return saved.muted === intent.muted ? saved : {...saved, muted:intent.muted};
    default:
      return stale();
  }
}

export function reducePk(s: PkSession, intent: PkIntent): PkSession {
  const next = transition(s,intent);
  if (next === s) return s;
  if (!Number.isSafeInteger(s.seq + 1)) stale();
  return {...next, seq:s.seq + 1};
}

export function describePkResult(s: PkSession) {
  const {top:winnerId, played, untested, skipped} = derivePk(s);
  const canConfirm = s.mode === 'result' && (played > 0 || !skipped.length);
  const messages: string[] = [];
  if (!canConfirm) {
    if (s.mode === 'result') messages.push('还没有完成比较，请重试或撤回');
  } else {
    for (const old of s.oldRatings) {
      const take = '第 ' + String(old.takeNo).padStart(2,'0') + ' 条';
      if (old.id === winnerId) {
        if (old.id !== s.basePreferredId) messages.push(take + '将恢复首选资格');
      } else if (old.rating === 'preferred') messages.push('原首选' + take + '将转为备选');
      else messages.push(take + '评级不变，清除待复核标记');
    }
    if (!messages.length) messages.push(s.starId === winnerId ? '保留当前首选，其他评级不变' : '其他评级不变');
    if (s.retake) messages.push('确认后本镜通过，解除补拍');
  }
  return { winnerId, played, untested, canConfirm, messages };
}
