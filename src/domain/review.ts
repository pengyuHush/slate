import type { Db, Plan, ReviewSession, Material } from './types';
import { newId } from './ids';
import { candidate, effectivePreferred } from './field';
import { planShots } from './shot';

export function sessions(plan: Plan): ReviewSession[] {
  const reviews = plan.reviews;
  return [...(reviews?.plan ? [reviews.plan] : []), ...(reviews?.shots ?? [])];
}

export function getReview(db: Db, id: string) {
  for (const plan of db.plans) {
    const session = sessions(plan).find(s => s.id === id);
    if (session) return session;
  }
  return undefined;
}

export function setReview(plan: Plan, previous: ReviewSession | undefined, next?: ReviewSession) {
  const reviews = plan.reviews ??= {};
  if ((next ?? previous)?.shotId === null) reviews.plan = next;
  else {
    reviews.shots = (reviews.shots ?? []).filter(s => s.id !== previous?.id);
    if (next) reviews.shots.push(next);
  }
}

function inScope(db: Db, planId: string, session: ReviewSession) {
  const shots = planShots(db,planId).filter(s => !s.cancelled && (!session.shotId || session.shotId === s.id));
  const positions = new Map(shots.map((s,i) => [s.id, i]));
  return db.materials.filter(m => positions.has(m.shotId) && m.rating !== 'rejected'
    && (session.mode === 'replay' || !m.reviewed))
    .sort((a,b) => positions.get(a.shotId)! - positions.get(b.shotId)! || a.takeNo - b.takeNo);
}

export function newReviewIds(db: Db, planId: string, s: ReviewSession) {
  if (s.mode === 'replay') return [];
  const old = new Set(s.order);
  return inScope(db, planId, s).filter(m => !old.has(m.id)).map(m => m.id);
}

function splitUnreadable(s: ReviewSession, rows: Map<string, Material>) {
  s.queue = s.queue.filter(id => {
    const m = rows.get(id);
    if (!m) return false;
    if (candidate(m)) return true;
    s.deferred.push({ id, reason: 'unreadable' });
    return false;
  });
}

export function normalizeReview(db: Db, planId: string, s: ReviewSession) {
  const rows = new Map(inScope(db,planId,s).map(m => [m.id, m]));
  s.deferred = s.deferred.filter(d => rows.has(d.id));
  splitUnreadable(s,rows);
  const shot = db.shots.find(x => x.id === s.shortcutShotId);
  if (!shot || rows.get(s.queue[0]!)?.shotId !== shot.id ||
      !db.materials.some(m => effectivePreferred(shot,m))) s.shortcutShotId = null;
  s.step++;
}

export function createReview(db: Db, planId: string, shotId: string | null, mode: ReviewSession['mode']) {
  const plan = db.plans.find(p => p.id === planId);
  if (!plan || (!shotId && mode === 'replay') ||
      (shotId !== null && !db.shots.some(x => x.planId === planId && x.id === shotId && !x.cancelled))) {
    throw Error('该初筛范围不可用');
  }
  const previous = sessions(plan).find(s => s.shotId === shotId && s.mode === mode);
  if (previous) {
    normalizeReview(db,planId,previous);
    return previous;
  }
  const s: ReviewSession = {
    id: newId('review'), step: 0, shotId, mode, order: [], queue: [], deferred: [], shortcutShotId: null,
  };
  const rows = inScope(db,planId,s);
  s.order = rows.map(m => m.id);
  s.queue = [...s.order];
  splitUnreadable(s,new Map(rows.map(m => [m.id,m])));
  setReview(plan,undefined,s);
  return s;
}

export function startNext(db: Db, planId: string, s: ReviewSession) {
  const plan = db.plans.find(p => p.id === planId);
  if (!plan || s.queue.length || s.mode !== 'unseen') throw Error('请先完成本轮');
  const old = new Set(s.order);
  const rows = inScope(db,planId,s);
  const retained = new Set(s.deferred.map(d => d.id));
  const next: ReviewSession = {
    ...s, id: newId('review'), step: 0, shortcutShotId: null,
    order: rows.filter(m => !old.has(m.id) || retained.has(m.id)).map(m => m.id),
    queue: rows.filter(m => !old.has(m.id)).map(m => m.id),
    deferred: [...s.deferred],
  };
  normalizeReview(db,planId,next);
  setReview(plan,s,next);
  return next;
}

// Cascade only the affected IDs. Other sessions may still be resumed or undone.
export function pruneReviews(plan: Plan, deleted: Set<string>, shots = new Set<string>()) {
  if (!plan.reviews) return;
  for (const s of sessions(plan)) {
    if (s.shotId && shots.has(s.shotId)) {
      setReview(plan,s);
      continue;
    }
    const order = s.order.filter(id => !deleted.has(id));
    if (order.length === s.order.length && !shots.has(s.shortcutShotId ?? '')) continue;
    s.order = order;
    s.queue = s.queue.filter(id => !deleted.has(id));
    s.deferred = s.deferred.filter(d => !deleted.has(d.id));
    s.shortcutShotId = null;
    s.step++;
  }
}
