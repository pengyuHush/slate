import { describe, expect, it } from 'vitest';
import { removePlan, removeReference } from '../cascade';
import { emptyDb, type Db } from '../types';
import { pkFixture, pkStart } from './fixtures/pk';

it('PK04 删除参考或计划会连同镜头移除暂存，原数据仍可读取', () => {
  const f = pkFixture();
  f.shot.pk = pkStart(f);
  for (const result of [removePlan(f.db,f.shot.planId),removeReference(f.db,f.shot.referenceId)]) {
    expect(result.removedShotIds).toContain(f.shot.id);
    expect(result.db.shots.some(s => s.pk)).toBe(false);
    expect(f.shot.pk).toBeDefined();
  }
});

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push(
    { id: 'p1', title: '计划一', createdAt: 0, updatedAt: 0, editOrder:['s1'],shootOrder:null,round:null },
    { id: 'p2', title: '计划二', createdAt: 0, updatedAt: 0, editOrder:['s2'],shootOrder:null,round:null },
  );
  db.references.push(
    { id: 'r1', planId: 'p1', title: 'A', uri: 'file:///a.mp4', thumbUri: null, durationMs: 1000, width: 0, height: 0, createdAt: 0 },
    { id: 'r2', planId: 'p2', title: 'B', uri: 'file:///b.mp4', thumbUri: null, durationMs: 1000, width: 0, height: 0, createdAt: 0 },
  );
  db.clips.push(
    { id: 'c1', referenceId: 'r1', name: 'c1', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
    { id: 'c2', referenceId: 'r2', name: 'c2', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
  );
  db.shots.push(
    { id: 's1', planId: 'p1', name: 's1',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
    { id: 's2', planId: 'p2', name: 's2',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0, referenceId: 'r2', startMs: 0, endMs: 1000, createdAt: 0 },
  );
  db.materials.push(
    { id: 'm1', shotId: 's1', uri: 'file:///m1.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 10, takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present', createdAt: 0 },
    { id: 'm2', shotId: 's2', uri: 'file:///m2.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 10, takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present', createdAt: 0 },
  );
  db.lastRoundPlanId = 'p1';
  return db;
}

describe('removePlan', () => {
  it('只清掉目标计划的参考视频、镜头与素材', () => {
    const result = removePlan(seed(), 'p1');
    expect(result.db.plans.map((p) => p.id)).toEqual(['p2']);
    expect(result.db.references.map((r) => r.id)).toEqual(['r2']);
    expect(result.db.shots.map((s) => s.id)).toEqual(['s2']);
    expect(result.db.materials.map((m) => m.id)).toEqual(['m2']);
    expect(result.removedReferenceIds).toEqual(['r1']);
    expect(result.removedShotIds).toEqual(['s1']);
  });

  it('回归：删 A 计划不能动 B 计划的镜头（历史 bug）', () => {
    const result = removePlan(seed(), 'p1');
    expect(result.db.clips.map((c) => c.id)).toEqual(['c2']);
    expect(result.db.clips.some((c) => c.id === 'c2')).toBe(true);
  });

  it('删除计划后清空指向被删镜头的 lastRoundPlanId', () => {
    expect(removePlan(seed(), 'p1').db.lastRoundPlanId).toBeNull();
  });

  it('保留另一个计划的 lastRoundPlanId', () => {
    const db = seed();
    db.lastRoundPlanId = 'p2';
    expect(removePlan(db, 'p1').db.lastRoundPlanId).toBe('p2');
  });

  it('删不存在的计划是 no-op', () => {
    const db = seed();
    const result = removePlan(db, 'p9');
    expect(result.db.plans).toHaveLength(2);
    expect(result.db.shots).toHaveLength(2);
    expect(result.removedShotIds).toEqual([]);
  });
});

describe('removeReference', () => {
  it('清掉该参考视频的镜头与它汇总出的 shot 和素材，保留同计划其它参考视频', () => {
    const db = seed();
    db.references.push({
      id: 'r3',
      planId: 'p1',
      title: 'C',
      uri: 'file:///c.mp4',
      thumbUri: null,
      durationMs: 1000,
      width: 0,
      height: 0,
      createdAt: 0,
    });
    db.clips.push({ id: 'c3', referenceId: 'r3', name: 'c3', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 });
    const result = removeReference(db, 'r1');
    expect(result.db.references.map((r) => r.id).sort()).toEqual(['r2', 'r3']);
    expect(result.db.clips.map((c) => c.id).sort()).toEqual(['c2', 'c3']);
    expect(result.db.shots.map((s) => s.id)).toEqual(['s2']);
    expect(result.db.materials.map((m) => m.id)).toEqual(['m2']);
    expect(result.removedShotIds).toEqual(['s1']);
  });

  it('不删其它参考视频下同序号镜头', () => {
    const result = removeReference(seed(), 'r1');
    expect(result.db.shots.some((s) => s.id === 's2')).toBe(true);
  });
});
