import type { Db, FieldFilter, OrderView, Round, Shot } from './types';
import { newId } from './ids';
import { orderedShots, planShots } from './shot';
import { statusOf } from './field';

export function shootingOrder(db: Db, planId: string) {
  const plan = db.plans.find(p => p.id === planId);
  return orderedShots(db, planId, plan?.shootOrder ?? plan?.editOrder ?? []);
}

export function filterShots(db: Db, shots: Shot[], filter: FieldFilter) {
  const groups = new Map<string, string[]>();
  for (const id of filter.tagIds) {
    const dim = db.tags.find(t => t.id === id)?.dimension;
    if (!dim) return [];
    groups.set(dim, [...(groups.get(dim) ?? []),id]);
  }
  return shots.filter(shot => [...groups.values()].every(ids => ids.some(id => shot.tagIds.includes(id))) &&
    (!filter.statuses.length || filter.statuses.includes(statusOf(db, shot))));
}

export function wrapScope(db: Db, planId: string, filter: FieldFilter) {
  const people = db.tags.filter(t => t.dimension === 'person' && t.role !== 'empty' && filter.tagIds.includes(t.id));
  return filterShots(db, shootingOrder(db, planId), { tagIds: people.map(t => t.id), statuses: [] })
    .filter(s => !s.cancelled);
}

export function reorderVisible(order: string[], visibleAfter: string[]) {
  const ids = new Set(visibleAfter);
  if (ids.size !== visibleAfter.length || order.filter(id => ids.has(id)).length !== ids.size) throw Error('清单已变化，请重试');
  let pos = 0;
  return order.map(id => ids.has(id) ? visibleAfter[pos++]! : id);
}

export function startRound(db: Db, planId: string, filter: FieldFilter, view: OrderView, startId?: string): Round | null {
  const shots = filterShots(db, shootingOrder(db, planId), filter).filter(s => !s.cancelled);
  const i = shots.findIndex(s => startId ? s.id === startId : statusOf(db,s) !== '已通过');
  const first = shots[i];
  if (!first) return null;
  return {
    id: newId('round'), filter, view, anchorId: first.id, cursor: 0, skippedIds: [],
    manualRetakeId: statusOf(db,first) === '已通过' ? first.id : null,
    orderedIds: [...shots.slice(i), ...shots.slice(0,i)].map(s => s.id),
  };
}

function findNext(db: Db, planId: string, round: Round, offset: number): Shot | null {
  const shots = new Map(planShots(db, planId).map(s => [s.id, s]));
  for (let i = offset; i < round.orderedIds.length; i++) {
    const s = shots.get(round.orderedIds[i]!);
    if (!s || s.cancelled || round.skippedIds.includes(s.id)) continue;
    if (round.manualRetakeId === s.id || statusOf(db,s) !== '已通过') return s;
  }
  return null;
}

export function resumeRound(db: Db, planId: string) {
  const round = db.plans.find(p => p.id === planId)?.round;
  return round ? findNext(db, planId, round, round.cursor) : null;
}

export function nextInRound(db: Db, planId: string, shotId: string) {
  const round = db.plans.find(p => p.id === planId)?.round;
  if (!round) return null;
  const pos = round.orderedIds.indexOf(shotId);
  return pos < round.cursor ? null : findNext(db, planId, round, pos + 1);
}

export function advanceRound(db: Db, planId: string, shotId: string, skip: boolean) {
  const round = db.plans.find(p => p.id === planId)?.round;
  if (!round || round.orderedIds.indexOf(shotId) < round.cursor) throw Error('本轮已变化，请回到清单');
  const next = nextInRound(db, planId, shotId);
  if (skip && !round.skippedIds.includes(shotId)) round.skippedIds.push(shotId);
  round.manualRetakeId = null;
  round.cursor = next ? round.orderedIds.indexOf(next.id) : round.orderedIds.length;
  round.anchorId = next?.id ?? shotId;
  if (!next && db.lastRoundPlanId === planId) db.lastRoundPlanId = null;
  return next?.id ?? null;
}
