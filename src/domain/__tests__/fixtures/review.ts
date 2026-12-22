import { demoDb } from '../../../lib/web-demo';
import type { Db, Rating } from '../../types';

export function addTake(db: Db, shotNo: number, rating: Rating = 'pending') {
  const shot = db.shots.find(s => s.id === 'demo-shot-' + shotNo)!;
  const takeNo = ++shot.lastTakeNo;
  const id = 'm' + shotNo + '-' + takeNo;
  db.materials.unshift({ id, requestId: id, shotId: shot.id, takeNo, rating, reviewed: false,
    uri: 'file:///' + id + '.mov', thumbUri: null, durationMs: 800, sizeBytes: 1024,
    availability: 'present', createdAt: db.materials.length });
  return id;
}

export function reviewFixture() {
  const db = demoDb(100);
  const plan = db.plans[0]!;
  plan.shootOrder = [...plan.editOrder].reverse();
  db.plans.push({ ...plan, id: 'other', editOrder: [], shootOrder: null });
  db.materials = [];
  for (const shot of db.shots) shot.lastTakeNo = 0;
  for (let i = 1; i <= 15; i++) {
    addTake(db, 2, [2, 6, 11].includes(i) ? 'rejected' : i === 8 ? 'backup' : 'pending');
    if (i === 1) db.shots[4]!.confirmedIds.push(addTake(db, 5, 'backup'));
  }
  db.shots.reverse();
  return db;
}
