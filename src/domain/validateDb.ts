import type { Db, ExtraTake, ImportOrigin, Material } from './types';
import { sessions } from './review';
import { candidate } from './field';
import { validShotPk } from './pkValidation';

const id = (value: unknown) => typeof value === 'string' && /^[\w-]+$/.test(value);
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
const ids = (list: string[]) => Array.isArray(list) && list.every(id) && new Set(list).size === list.length;

function validOrigin(origin: ImportOrigin) {
  return !!origin && ['album','camera'].includes(origin.source)
    && typeof origin.sourceUri === 'string' && !!origin.sourceUri;
}

function validExtras(db: Db) {
  const shots = new Map(db.shots.map(s => [s.id, s.planId]));
  const plans = new Map(db.plans.map(p => [p.id, p]));
  const extraNos = new Set<string>();
  const rows: Pick<Material, 'id' | 'requestId'>[] = [...db.materials];
  function validTake(planId: string, m: Material | ExtraTake, no: number) {
    const key = planId + '/' + no;
    if (!count(no) || !no || no > (plans.get(planId)?.lastExtraNo ?? 0) || extraNos.has(key)) return false;
    extraNos.add(key);
    const suffix = '/Slate/plans/' + planId + '/extras/' + m.requestId;
    const ext = /\.([a-z0-9]{2,5})$/.exec(m.uri)?.[0];
    return !!ext && m.uri.startsWith('file:///') && m.uri.endsWith(suffix + ext)
      && !/\/\.\.?\/|[?#]|%2[fFeE]|%5[cC]/.test(m.uri)
      && count(m.sizeBytes) && m.sizeBytes > 0 && count(m.durationMs) && count(m.createdAt)
      && ['unknown','present','missing','corrupt'].includes(m.availability)
      && (m.importOrigin === undefined || (validOrigin(m.importOrigin) && m.importOrigin.source === 'camera'));
  }
  for (const p of db.plans) {
    if (p.lastExtraNo !== undefined && !count(p.lastExtraNo)) return false;
    if (p.extras === undefined) continue;
    if (!Array.isArray(p.extras)) return false;
    for (const e of p.extras) {
      if (!validTake(p.id, e, e.extraNo)) return false;
      rows.push(e);
    }
  }
  for (const m of db.materials) {
    if (m.importOrigin !== undefined && !validOrigin(m.importOrigin)) return false;
    if (m.originExtraNo !== undefined) {
      if (!validTake(shots.get(m.shotId)!, m, m.originExtraNo)) return false;
    } else if (m.uri.includes('/extras/')) return false;
  }
  if (db.pendingExtraCleanup !== undefined) {
    if (!Array.isArray(db.pendingExtraCleanup)) return false;
    for (const item of db.pendingExtraCleanup) {
      if (!id(item.planId) || !/^[a-z0-9]{2,5}$/.test(item.ext)
        || !count(item.sizeBytes) || !item.sizeBytes || !validOrigin(item.importOrigin)
        || item.importOrigin.source !== 'camera') return false;
      rows.push(item);
    }
  }
  return ids(rows.map(m => m.id)) && ids(rows.map(m => m.requestId));
}

export function validateDb(input: unknown, coreOnly = false): input is Db {
  try {
    const db = input as Db;
    if (db.schemaVersion !== 2 || !count(db.revision)) return false;
    for (const rows of [db.plans, db.references, db.clips, db.shots, db.materials, db.tags]) {
      if (!Array.isArray(rows) || !ids(rows.map(row => row.id))) return false;
    }
    const plans = new Set(db.plans.map(p => p.id));
    const refs = new Map(db.references.map(r => [r.id,r]));
    const shots = new Map(db.shots.map(s => [s.id,s]));
    const materials = new Map(db.materials.map(m => [m.id,m]));
    const tags = new Set(db.tags.map(t => t.id));
    if (db.lastRoundPlanId !== null && !db.plans.some(p => p.id === db.lastRoundPlanId && p.round)) return false;
    if (db.references.some(r => !plans.has(r.planId) || !r.uri) || db.clips.some(c => !refs.has(c.referenceId))) return false;
    for (const plan of db.plans) {
      const own = new Set(db.shots.filter(s => s.planId === plan.id).map(s => s.id));
      const valid = (list:string[]) => ids(list) && list.every(key => own.has(key));
      if (!valid(plan.editOrder) || plan.editOrder.length !== own.size) return false;
      if (plan.shootOrder !== null && (!valid(plan.shootOrder) || plan.shootOrder.length !== own.size)) return false;
      const r = plan.round;
      if (r !== null && (!id(r.id) || !valid(r.orderedIds) || !valid(r.skippedIds) || !own.has(r.anchorId)
        || !count(r.cursor) || r.cursor > r.orderedIds.length || !ids(r.filter.tagIds)
        || !Array.isArray(r.filter.statuses) || !['edit','shoot'].includes(r.view))) return false;
    }
    for (const s of db.shots) {
      if (!plans.has(s.planId) || refs.get(s.referenceId)?.planId !== s.planId || !count(s.lastTakeNo)
        || !ids(s.tagIds) || s.tagIds.some(t => !tags.has(t)) || !ids(s.confirmedIds)
        || typeof s.cancelled !== 'boolean' || typeof s.retakeRequested !== 'boolean'
        || (s.retakeRequested && s.confirmedIds.length)) return false;
      if (s.confirmedIds.some(key => {
        const m = materials.get(key);
        return !m || m.shotId !== s.id || !candidate(m);
      })) return false;
    }
    const preferred = new Set<string>();
    const numbers = new Set<string>();
    if (!validExtras(db)) return false;
    for (const m of db.materials) {
      const key = m.shotId + '/' + m.takeNo;
      if (!m.uri || !count(m.takeNo) || !m.takeNo || (shots.get(m.shotId)?.lastTakeNo ?? 0) < m.takeNo
        || numbers.has(key) || !['pending','backup','preferred','rejected'].includes(m.rating)
        || !['unknown','present','missing','corrupt'].includes(m.availability)) return false;
      numbers.add(key);
      if (m.rating === 'preferred') {
        if (preferred.has(m.shotId)) return false;
        preferred.add(m.shotId);
      }
    }
    return coreOnly || (!invalidReviews(db).length && db.shots.every(validShotPk));
  } catch {
    return false;
  }
}

export function invalidReviews(db: Db) {
  const materials = new Map(db.materials.map(m => [m.id,m.shotId]));
  const sessionIds = new Set<string>();
  return db.plans.filter(plan => {
    const r = plan.reviews;
    if (r === undefined) return false;
    try {
      const shots = new Set(plan.editOrder);
      if (!r || typeof r !== 'object' || Array.isArray(r) ||
          (r.shots !== undefined && !Array.isArray(r.shots)) ||
          (r.plan !== undefined && (r.plan.shotId !== null || r.plan.mode !== 'unseen'))) return true;
      const scopes = new Set<string>();
      for (const s of sessions(plan)) {
        const key = JSON.stringify([s.shotId,s.mode]);
        if (!id(s.id) || sessionIds.has(s.id) || !count(s.step) || scopes.has(key) ||
            !['unseen','replay'].includes(s.mode) ||
            (s !== r.plan && !shots.has(s.shotId!)) ||
            (s.shortcutShotId !== null && !shots.has(s.shortcutShotId)) ||
            !ids(s.order) || !ids(s.queue) || !Array.isArray(s.deferred) ||
            s.deferred.some(d => !['skip','later','unreadable'].includes(d.reason))) return true;
        sessionIds.add(s.id);
        scopes.add(key);
        const order = new Set(s.order);
        const pending = [...s.queue, ...s.deferred.map(d => d.id)];
        if (!ids(pending) || pending.some(k => !order.has(k)) ||
            s.order.some(k => !shots.has(materials.get(k)!) ||
              (s.shotId !== null && materials.get(k) !== s.shotId))) return true;
      }
      return false;
    } catch {
      return true;
    }
  });
}
