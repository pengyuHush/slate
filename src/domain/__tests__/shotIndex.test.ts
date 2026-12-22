import { describe, expect, it } from 'vitest';
import { clipAlreadyInPlan, planShots, planStats, shotCoverUri } from '../shot';
import { emptyDb, type Db } from '../types';

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: 'P1', createdAt: 0, updatedAt: 0, editOrder:['s1','s2'],shootOrder:null,round:null });
  db.shots.push(
    { id: 's1', planId: 'p1', name: 'A',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:1, referenceId: 'r1', startMs: 0, endMs: 1, createdAt: 0 },
    { id: 's2', planId: 'p1', name: 'B',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0, referenceId: 'r1', startMs: 0, endMs: 1, createdAt: 0 },
  );
  db.materials.push(
    { id: 'm1', shotId: 's1', uri: 'file:///a.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 100, takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present', createdAt: 2 },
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
    name: '镜头 01',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0,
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

describe('planStats',()=>{
  it('已拍不等于已通过',()=>{
    const db=seed();
    expect(planStats(db,'p1')).toMatchObject({shotCount:2,captured:1,shotDone:0,completed:false,materialCount:1,totalBytes:100});
    db.shots[0]!.confirmedIds=['m1'];
    db.shots[1]!.cancelled=true;
    expect(planStats(db,'p1')).toMatchObject({shotCount:1,shotDone:1,completed:true});
  });
  it('仅由成片顺序决定编号',()=>{
    const db=seed();
    db.plans[0]!.editOrder.reverse();
    expect(planShots(db,'p1').map(s=>s.id)).toEqual(['s2','s1']);
  });
});
