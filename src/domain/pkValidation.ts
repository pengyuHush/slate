import { derivePk, samePkRating, validPkPosition } from './pk';
import type { PkSession, Shot } from './types';

const id = (value: string) => typeof value === 'string' && /^[\w-]+$/.test(value);
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const rating = (value: string) => ['preferred','pending','backup','rejected'].includes(value);
type Snapshot = PkSession['oldRatings'][number];

function validRoster(s: PkSession) {
  if (!Array.isArray(s.roster) || s.roster.length < 2 || !Array.isArray(s.oldRatings)) return false;
  const byId = new Map<string,Snapshot>();
  const requests = new Set<string>();
  const takes = new Set<number>();
  function add(m: Snapshot) {
    if (!id(m.id) || !id(m.requestId) || byId.has(m.id) || requests.has(m.requestId) || takes.has(m.takeNo)
      || !count(m.takeNo) || !m.takeNo || m.takeNo > s.startLastTakeNo
      || !rating(m.rating) || (m.ratingBeforeLoss !== undefined && !rating(m.ratingBeforeLoss))
      || typeof m.confirmed !== 'boolean' || (m.confirmed && (m.rating === 'rejected' || s.retake))) return false;
    byId.set(m.id,m);
    requests.add(m.requestId);
    takes.add(m.takeNo);
    return true;
  }
  const historical = new Set<string>();
  for (const [i,m] of s.roster.entries()) {
    if (!add(m) || m.rating === 'rejected' || !count(m.sizeBytes) || (i && s.roster[i-1].takeNo >= m.takeNo)) return false;
    if (m.rating === 'preferred' || m.ratingBeforeLoss) historical.add(m.id);
  }
  const members = new Set(byId.keys());
  let preferred: Snapshot | undefined;
  for (const [i,old] of s.oldRatings.entries()) {
    if (i && s.oldRatings[i-1].takeNo >= old.takeNo) return false;
    const m = byId.get(old.id);
    if (m ? !samePkRating(m,old) : !add(old)) return false;
    if (old.rating === 'preferred') {
      if (preferred) return false;
      preferred = old;
    } else if (!old.ratingBeforeLoss) return false;
    historical.delete(old.id);
  }
  const base = preferred?.confirmed ? preferred.id : null;
  if (historical.size || s.basePreferredId !== base || s.starId !== (base && members.has(base) ? base : null)) return false;
  return Array.isArray(s.positions) && s.positions.length === members.size &&
    s.positions.every(p => validPkPosition(p) && members.delete(p.id));
}

// Count the minimum steps needed to reach this history. A retry needs an intervening
// result screen, and regular play after a retry needs an explicit continue.
function validTurns(s: PkSession) {
  if (!Array.isArray(s.turns) || s.turns.length > 2*(s.roster.length - 1)) return false;
  let ordinary = s.roster.length - 1;
  let result = false;
  let steps = s.turns.length + (s.muted ? 1 : 0);
  for (const t of s.turns) {
    if (!id(t.top) || !id(t.bottom) || !['keep','promote','skip'].includes(t.move)
      || typeof t.fromRetry !== 'boolean' || !validPkPosition(t.topPosition) || !validPkPosition(t.bottomPosition)
      || 'id' in t.topPosition || 'id' in t.bottomPosition) return false;
    if (t.fromRetry) steps += result ? 1 : 2;
    else {
      if (result) steps++;
      ordinary--;
    }
    result = t.fromRetry || !ordinary;
  }
  if (result !== (s.mode !== 'duel')) steps++;
  if (s.mode === 'retry') steps++;
  if (s.seq < steps) return false;
  derivePk(s);
  return true;
}

// Deliberately independent of live materials. A removed file is a conflict, not a damaged record.
export function validShotPk(shot: Shot) {
  const s = shot.pk;
  if (s === undefined) return true;
  try {
    if (!s || s.shotId !== shot.id || s.planId !== shot.planId || !id(s.id) || !count(s.seq)) return false;
    if ('blocked' in s) return ['cancelled','damaged'].includes(s.blocked) && Object.keys(s).length === 5;
    return s.version === 1 && count(s.startLastTakeNo) && typeof s.retake === 'boolean' &&
      typeof s.muted === 'boolean' && ['duel','retry','result'].includes(s.mode) && validRoster(s) && validTurns(s);
  } catch {
    return false;
  }
}
