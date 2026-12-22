import type { Availability, Db, Material, Rating, Shot, ShotStatus } from './types';

export function candidate(m: Material) {
  return m.rating !== 'rejected' && m.availability !== 'missing' && m.availability !== 'corrupt';
}

export function effectivePreferred(shot: Shot, m: Material) {
  return shot.id === m.shotId && m.rating === 'preferred' && candidate(m) && shot.confirmedIds.includes(m.id);
}

// Store publishes a new materials array after each transaction.
const indexes = new WeakMap<Material[], Map<string, Material[]>>();
function takes(db: Db, id: string) {
  let index = indexes.get(db.materials);
  if (!index) {
    index = new Map();
    for (const m of db.materials) {
      const list = index.get(m.shotId);
      if (list) list.push(m);
      else index.set(m.shotId, [m]);
    }
    indexes.set(db.materials, index);
  }
  return index.get(id) ?? [];
}

export function statusOf(db: Db, shot: Shot): ShotStatus {
  if (shot.cancelled) return '已取消';
  if (shot.retakeRequested) return '需补拍';
  const usable = takes(db, shot.id).filter(candidate);
  if (!usable.length) return shot.lastTakeNo ? '需补拍' : '未拍';
  return usable.some(m => shot.confirmedIds.includes(m.id)) ? '已通过' : '待确认';
}

export function summarizeScope(db: Db, shots: Shot[]) {
  const targets = shots.filter(s => !s.cancelled);
  const approved = targets.filter(s => statusOf(db, s) === '已通过').length;
  return { target: targets.length, captured: targets.filter(s => s.lastTakeNo > 0).length,
    approved, remaining: targets.length - approved };
}

export function invalidateTake(shot: Shot, m: Material) {
  if (m.rating === 'preferred' && shot.confirmedIds.includes(m.id)) shot.confirmedIds = [];
  else shot.confirmedIds = shot.confirmedIds.filter(id => id !== m.id);
}

export function markAvailability(db: Db, m: Material, availability: Availability) {
  if (availability === 'missing' || availability === 'corrupt') {
    const shot = db.shots.find(s => s.id === m.shotId)!;
    invalidateTake(shot, m);
    if (m.rating === 'preferred') {
      m.ratingBeforeLoss = m.rating;
      m.rating = 'backup';
    }
  }
  m.availability = availability;
}

export type Decision = 'pass' | 'confirm' | 'reject' | 'backup';
// Mutates a private transaction draft, never a published snapshot.
export function changeTake(db: Db, id: string, action: Rating | Decision) {
  const m = db.materials.find(item => item.id === id);
  const shot = db.shots.find(s => s.id === m?.shotId);
  if (!m || !shot || shot.cancelled) throw Error('镜头已取消或素材不存在');
  if (action === 'confirm' && !candidate(m)) throw Error('请先恢复可用素材');
  if (action === 'preferred' || action === 'pass' || action === 'confirm') {
    if (m.availability === 'missing' || m.availability === 'corrupt') throw Error('原片不可用');
    shot.retakeRequested = false;
    if (!shot.confirmedIds.includes(id)) shot.confirmedIds.push(id);
  }
  if (action === 'preferred') {
    for (const item of db.materials) {
      if (item.shotId !== shot.id) continue;
      if (item.rating === 'preferred') item.rating = 'backup';
      delete item.ratingBeforeLoss;
    }
  }
  // Rejecting a take does not revoke explicit confirmation of a different take.
  if (action === 'reject' || action === 'rejected') {
    shot.confirmedIds = shot.confirmedIds.filter(key => key !== m.id);
  }
  if (m.availability !== 'missing' && m.availability !== 'corrupt') delete m.ratingBeforeLoss;
  if (action !== 'confirm') m.rating = action === 'pass' ? 'backup' : action === 'reject' ? 'rejected' : action;
  indexes.delete(db.materials);
  return shot;
}
