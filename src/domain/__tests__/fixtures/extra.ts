import { demoDb } from '../../../lib/web-demo';
import type { ExtraTake } from '../../types';

export function extraTake(extraNo = 1, planId = 'demo-plan-1'): ExtraTake {
  const id = 'extra-' + extraNo;
  return { id, requestId: id, extraNo, thumbUri: null, availability: 'present',
    uri: 'file:///doc/Slate/plans/' + planId + '/extras/' + id + '.mov',
    sizeBytes: 4, durationMs: 600, createdAt: 100 + extraNo,
    importOrigin: { source: 'camera', sourceUri: 'file:///tmp/capture-' + id + '.mov' } };
}

export function extraFixture(count = 2) {
  const db = demoDb(100);
  const plan = db.plans[0]!;
  db.plans.push({ ...plan, id: 'other', editOrder: [] });
  plan.extras = Array.from({ length: count }, (_, i) => extraTake(i + 1));
  plan.lastExtraNo = count;
  db.shots[2]!.lastTakeNo = 4;
  return db;
}
