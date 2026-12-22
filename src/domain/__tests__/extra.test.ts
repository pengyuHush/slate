import { expect, it } from 'vitest';
import { extraFixture } from './fixtures/extra';
import { validateDb } from '../validateDb';
import { planStats } from '../shot';
import { removePlan, removeReference } from '../cascade';

it('加拍只增加计划素材总量，不增加拍摄目标和通过数', () => {
  const db = extraFixture(), plan = db.plans[0]!;
  const old = planStats(extraFixture(0), plan.id);
  expect(validateDb(db)).toBe(true);
  expect(planStats(db, plan.id)).toEqual({ ...old, materialCount: old.materialCount + 2,
    totalBytes: old.totalBytes + 8, totalDurationMs: old.totalDurationMs + 1200 });
  const noShots = removeReference(db, db.references[0]!.id).db;
  expect(noShots.plans[0]?.extras).toEqual(plan.extras);
  expect(planStats(noShots, plan.id)).toMatchObject({ materialCount: 2, target: 0 });
  expect(removePlan(noShots, plan.id).db.plans.map(p => p.id)).toEqual(['other']);
});

it('拒绝重号、跨计划、越界路径、非法来源和重复归属', () => {
  for (const patch of [{ extraNo: 0 }, { extraNo: 2 }, { extraNo: 3 }, { id: 'demo-material-1' },
    { requestId: 'demo-material-1' }, { uri: 'file:///doc/Slate/plans/other/extras/extra-1.mov' },
    { uri: 'file:///doc/Slate/plans/demo-plan-1/extras/../extra-1.mov' }, { importOrigin: { source:'alien' } },
    { sizeBytes: 0 }, { availability:'broken' }]) {
    const db = extraFixture();
    Object.assign(db.plans[0]!.extras![0]!, patch);
    expect(validateDb(db, true), JSON.stringify(patch)).toBe(false);
  }
  const db = extraFixture();
  Object.assign(db.materials[0]!, db.plans[0]!.extras!.shift(), { originExtraNo: 2 });
  expect(validateDb(db)).toBe(false);
  db.materials[0]!.originExtraNo = 1;
  expect(validateDb(db)).toBe(true);
  db.plans[0]!.lastExtraNo = 0;
  expect(validateDb(db)).toBe(false);
});

it('待清理项不得引用在库原片或拼接任意路径', () => {
  const db = extraFixture();
  const item = { planId:'demo-plan-1', id:'extra-1', requestId:'extra-1', ext:'mov',
    sizeBytes: 4, importOrigin: db.plans[0]!.extras![0]!.importOrigin! };
  db.pendingExtraCleanup = [item];
  expect(validateDb(db)).toBe(false);
  db.plans[0]!.extras!.shift();
  expect(validateDb(db)).toBe(true);
  item.ext = '../mov';
  expect(validateDb(db)).toBe(false);
});
