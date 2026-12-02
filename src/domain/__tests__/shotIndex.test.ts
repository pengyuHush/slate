import { describe, expect, it } from 'vitest';
import { clipAlreadyInPlan, nextShotIndex, nextShootingShot, planStats, shotCoverUri } from '../shot';
import { emptyDb, type Db } from '../types';

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: 'P1', createdAt: 0, updatedAt: 0 });
  db.shots.push(
    { id: 's1', planId: 'p1', index: 1, name: 'A', tagId: null, referenceId: 'r1', startMs: 0, endMs: 1, createdAt: 0 },
    { id: 's2', planId: 'p1', index: 2, name: 'B', tagId: null, referenceId: 'r1', startMs: 0, endMs: 1, createdAt: 0 },
  );
  db.materials.push(
    { id: 'm1', shotId: 's1', uri: 'file:///a.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 100, favorite: true, createdAt: 2 },
  );
  return db;
}

describe('clipAlreadyInPlan', () => {
  const clip = { id: 'c1', referenceId: 'r1', name: '镜头 01', startMs: 0, endMs: 1000 };

  it('认 clipId，不认别的计划', () => {
    const db = seed();
    db.shots[0] = { ...db.shots[0]!, clipId: 'c1' };
    expect(clipAlreadyInPlan(db.shots, 'p1', clip)).toBe(true);
    expect(clipAlreadyInPlan(db.shots, 'p2', clip)).toBe(false);
  });

  it('旧镜头没有 clipId 时，同名同区间算已加入', () => {
    const db = seed();
    db.shots[0] = { ...db.shots[0]!, name: '镜头 01', referenceId: 'r1', startMs: 0, endMs: 1000 };
    expect(clipAlreadyInPlan(db.shots, 'p1', clip)).toBe(true);
    expect(clipAlreadyInPlan(db.shots, 'p1', { ...clip, id: 'c2', name: '镜头 02' })).toBe(false);
  });
});

describe('shotCoverUri', () => {
  const shot = {
    id: 's1',
    planId: 'p1',
    index: 1,
    name: '镜头 01',
    tagId: null,
    referenceId: 'r1',
    startMs: 0,
    endMs: 1000,
    createdAt: 0,
  };

  it('用 clipId 对应镜头的第一帧', () => {
    const clips = [
      {
        id: 'c1',
        referenceId: 'r1',
        name: '镜头 01',
        startMs: 0,
        endMs: 1000,
        tagId: null,
        thumbUri: 'file:///c1.jpg',
        createdAt: 0,
      },
    ];
    expect(shotCoverUri(clips, { ...shot, clipId: 'c1' })).toBe('file:///c1.jpg');
  });

  it('旧镜头没有 clipId 时，用同名同区间的第一帧', () => {
    const clips = [
      {
        id: 'c1',
        referenceId: 'r1',
        name: '镜头 01',
        startMs: 0,
        endMs: 1000,
        tagId: null,
        thumbUri: 'file:///first.jpg',
        createdAt: 0,
      },
    ];
    expect(shotCoverUri(clips, shot)).toBe('file:///first.jpg');
  });

  it('对不上来源镜头时没有封面', () => {
    expect(shotCoverUri([], shot)).toBeNull();
  });
});

describe('nextShotIndex', () => {
  it('从 1 开始', () => {
    expect(nextShotIndex([], 'p1')).toBe(1);
  });

  it('取最大值 +1，删除中间序号后不复用', () => {
    const db = seed();
    db.shots = db.shots.filter((s) => s.id !== 's2');
    expect(nextShotIndex(db.shots, 'p1')).toBe(2);
  });
});

describe('planStats', () => {
  it('统计镜头、已拍、素材与收藏', () => {
    const db = seed();
    const stats = planStats(db, 'p1');
    expect(stats.shotCount).toBe(2);
    expect(stats.shotDone).toBe(1);
    expect(stats.materialCount).toBe(1);
    expect(stats.favoriteCount).toBe(1);
    expect(stats.totalBytes).toBe(100);
    expect(stats.completed).toBe(false);
  });

  it('全部镜头都有素材时 completed 为 true', () => {
    const db = seed();
    db.materials.push({ id: 'm2', shotId: 's2', uri: 'file:///b.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 100, favorite: false, createdAt: 3 });
    expect(planStats(db, 'p1').completed).toBe(true);
  });
});

describe('nextShootingShot', () => {
  it('返回第一个没有素材的镜头', () => {
    const db = seed();
    expect(nextShootingShot(db, 'p1')?.id).toBe('s2');
  });

  it('全部拍完返回 null', () => {
    const db = seed();
    db.materials.push({ id: 'm2', shotId: 's2', uri: 'file:///b.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 100, favorite: false, createdAt: 3 });
    expect(nextShootingShot(db, 'p1')).toBeNull();
  });
});
