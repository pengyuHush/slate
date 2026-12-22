import { reviewFixture } from './review';
import { createPk, derivePk, pkCandidates, type PkIntent } from '../../pk';
import type { Availability, Db, PkSession, Shot } from '../../types';

export function pkFixture(all = false) {
  const db = reviewFixture();
  const shot = db.shots.find(s => s.id === 'demo-shot-2')!;
  const keep = new Set([1, 3, 4, 5, 6, 8]);
  if (!all) db.materials = db.materials.filter(m => m.shotId !== shot.id || keep.has(m.takeNo));
  for (const m of db.materials.filter(m => m.shotId === shot.id)) {
    m.durationMs = 21500;
    m.rating = m.takeNo === 4 ? 'preferred' : 'pending';
  }
  shot.confirmedIds = ['m2-4'];
  return { db, shot };
}

export function pkStart({db, shot}: {db: Db; shot: Shot} = pkFixture(), changes: Record<string,Availability> = {}) {
  const probes = new Map(pkCandidates(db, shot.id).map(m => [m.id, changes[m.id] ?? 'present']));
  return createPk(db, shot.planId, shot.id, 'pk-' + shot.id, probes);
}

export function choose(s: PkSession, type: 'keep'|'promote'|'skip' = 'promote'): PkIntent {
  const { top, bottom } = derivePk(s);
  return { type, top, bottom:bottom!, ready: type !== 'skip', positions: [
    {id:top, ms:2000, ended:false}, {id:bottom!, ms:9000, ended:true},
  ] };
}
