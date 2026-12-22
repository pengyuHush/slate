import { describe, expect, it } from 'vitest';
import { buildManifest, type Scope } from '../exportTree';
import { emptyDb, type ExtraTake, type Rating } from '../types';
import { planParts } from '../exportParts';

function fixture() {
  const db = emptyDb(0);
  const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
  db.plans.push({ id: 'p', title: '厨房快手菜 / 第3期', createdAt: 0, updatedAt: 0, editOrder: ids, shootOrder: [...ids].reverse(), round: null });
  for (const id of ids) {
    db.shots.unshift({
      id, planId: 'p', name: '开场:切菜/特写', tagIds: [], referenceId: 'r',
      startMs: 0, endMs: 1000, createdAt: 0, cancelled: id === '12', retakeRequested: false,
      confirmedIds: [], lastTakeNo: id === '8' ? 3 : ['10', '12', '2'].includes(id) ? 1 : 0,
    });
  }
  function add(shotId: string, takeNo: number, rating: Rating) {
    const id = shotId + '-' + takeNo;
    db.materials.push({
      id, shotId, takeNo, rating, uri: 'file:///' + id + (takeNo === 3 ? '.MOV?x=1' : '.mp4'),
      thumbUri: null, durationMs: 1000, sizeBytes: 1, createdAt: 0,
      requestId: id, availability: 'unknown', reviewed: false,
    });
  }
  add('12', 1, 'backup');
  add('10', 1, 'preferred');
  add('8', 3, 'pending');
  add('8', 1, 'backup');
  add('8', 2, 'rejected');
  return db;
}

function manifest(scope: Scope = 'default', missing = '') {
  return buildManifest(fixture(), 'p', scope, m => ({ size: m.id === missing ? 0 : 30 }));
}

describe('交付 C', () => {
  function extra(extraNo: number): ExtraTake {
    const id = 'e' + extraNo;
    return { id, requestId: id, uri: 'file:///plans/p/extras/' + id + '.MOV', extraNo, thumbUri: null,
      sizeBytes: 30, durationMs: 1000, createdAt: 0, availability: 'present' };
  }

  it('无加拍时兼容 0.2.5，混合交付按临时原编号追加，精简范围排除且不访问加拍', () => {
    const db = fixture();
    const plan = db.plans[0];
    const build = (scope: Scope) => buildManifest(db, 'p', scope, m => {
      if ('extraNo' in m && (scope === 'preferred' || scope === 'picks')) throw Error('不应探测已排除的加拍');
      return { size: 30 };
    });
    const old = build('default');
    plan.lastExtraNo = 4;
    plan.extras = [];
    expect(JSON.stringify(build('default'))).toBe(JSON.stringify(old));
    expect(old.counts).not.toHaveProperty('excludedExtras');
    expect(old.dirs[0]).not.toHaveProperty('kind');
    plan.extras = [extra(4), extra(2)];
    for (const scope of ['default', 'all'] as const) {
      const tree = build(scope);
      expect(tree.fileCount).toBe(manifest(scope).fileCount + 2);
      expect(tree.totalBytes).toBe(manifest(scope).totalBytes + 60);
      expect(tree.dirs[12]).toMatchObject({ kind: 'extra', shotNo: '', shotName: '临时加拍', files: [
        { takeNo: 2, rating: 'pending', relativePath: '临时加拍/加拍_第02条.mov' },
        { takeNo: 4, rating: 'pending', relativePath: '临时加拍/加拍_第04条.mov' },
      ] });
    }
    expect(plan.extras.map(row => row.extraNo)).toEqual([4, 2]);
    for (const scope of ['preferred', 'picks'] as const) {
      expect(build(scope).dirs).toEqual(manifest(scope).dirs);
      expect(build(scope).counts.excludedExtras).toBe(2);
    }
    plan.extras.push(extra(2));
    expect(() => build('all')).toThrow('重复');
  });

  it('零镜头只有加拍也可独立交付，明确缺失不打包，暂时无法读取阻止分享', () => {
    const db = emptyDb(0);
    db.plans.push({ ...fixture().plans[0], editOrder: [], shootOrder: null, extras: [extra(2)], lastExtraNo: 2 });
    const build = (status: ExtraTake['availability']) =>
      buildManifest(db, 'p', 'default', () => ({ size: status === 'present' ? 30 : 0, status }));
    expect(planParts(build('present'))[0]?.files[0].id).toEqual('e2');
    expect(build('unknown')).toMatchObject({ missingCount: 0, needsVerification: true });
    db.plans[0].extras![0].availability = 'missing';
    expect(build('missing')).toMatchObject({ missingCount: 1, needsVerification: false });
    expect(planParts(build('missing'))).toEqual([]);
    expect(build('present').needsVerification).toBe(true);
  });

  it('精简交付只认已确认首选，并提醒已通过但未选首选的镜头', () => {
    const db = fixture();
    db.shots.find(s => s.id === '8')!.confirmedIds = ['8-1'];
    const build = (scope: Scope) => buildManifest(db, 'p', scope, () => ({ size: 30 }));
    expect(build('preferred').fileCount).toBe(0);
    expect(build('picks').dirs[9].note).toContain('待复核');
    db.shots.find(s => s.id === '10')!.confirmedIds = ['10-1'];
    for (const scope of ['preferred', 'picks'] as const) {
      const tree = build(scope);
      expect(tree.fileCount).toBe(scope === 'preferred' ? 1 : 3);
      expect(tree.dirs[7].note).toContain('已通过 · 未选首选');
      expect(tree.dirs[9]).toMatchObject({ shotNo: '10', shotName: '开场:切菜/特写' });
      expect(tree.dirs[9].files[0].relativePath).toBe('10_开场切菜特写/首选_第01条.mp4');
    }
  });

  it('当前与历史首选缺片只记一次，找回待复核，有新首选后仅全量范围报告旧缺片', () => {
    const db = fixture();
    const shot = db.shots.find(s => s.id === '8')!;
    const old = db.materials.find(m => m.id === '8-1')!;
    shot.confirmedIds = [old.id];
    old.rating = 'preferred';
    const build = (scope: Scope, size = 0) => buildManifest(db, 'p', scope, m => ({ size: m === old ? size : 30 }));
    expect(build('preferred').dirs[7].missing[0].reason).toBe('preferredMissing');
    shot.confirmedIds = [];
    old.rating = 'backup';
    old.ratingBeforeLoss = 'preferred';
    old.availability = 'missing';
    for (const scope of ['default', 'all', 'preferred', 'picks'] as const) {
      expect(build(scope).missingCount).toBe(1);
      expect(build(scope).dirs[7].missing[0].reason).toBe('preferredMissing');
      expect(build(scope, 10).dirs[7].note).toContain('待复核');
    }
    expect(build('picks', 10).dirs[7].files).toEqual([]);
    db.materials.find(m => m.id === '8-3')!.rating = 'preferred';
    shot.confirmedIds = ['8-3'];
    expect(build('preferred').missingCount).toBe(0);
    expect(build('preferred').dirs[7].files.map(f => f.takeNo)).toEqual([3]);
    expect(build('all').dirs[7].missing[0].reason).toBe('missing');
  });

  it('暂不可读阻止交付，不误报已确认缺失', () => {
    const tree = buildManifest(fixture(), 'p', 'default', () => ({ size: 0, status: 'unknown' }));
    expect(tree.needsVerification).toBe(true);
    expect(tree.missingCount).toBe(0);
  });
  it('成片顺序、同名、保留字符、取消镜头和固定条次', () => {
    const tree = manifest();
    expect(tree.rootName).toBe('厨房快手菜 第3期');
    expect(tree.dirs[7].dirName).toBe('08_开场切菜特写');
    expect(tree.dirs[7].files.map(f => f.name)).toEqual(['备选_第01条.mp4', '待筛选_第03条.mov']);
    expect(tree.dirs[11].dirName).toContain('已取消');
    expect(tree.fileCount).toBe(4);
    expect(tree.totalBytes).toBe(120);
    expect(manifest('all').fileCount).toBe(5);
    expect(manifest('all').dirs[7].files[1].name).toBe('淘汰_第02条.mp4');
  });

  it('缺片、移除、未拍和过滤分开，全部缺片不出包', () => {
    const tree = manifest('default', '8-3');
    expect(tree.fileCount).toBe(3);
    expect(tree.dirs[7].missing[0].takeNo).toBe(3);
    expect(tree.dirs[0].note).toBe('未拍');
    expect(tree.dirs[1].note).toBe('已移除');
    const db = fixture();
    db.materials.forEach(m => { m.rating = 'rejected'; });
    const filtered = buildManifest(db, 'p', 'default', () => { throw new Error('不可检查已过滤素材'); });
    expect(filtered.dirs[7].note).toBe('本次全部排除');
    expect(planParts(filtered)).toEqual([]);
    expect(planParts(buildManifest(db, 'p', 'all', () => ({ size: 0 })))).toEqual([]);
  });

  it('点目录和重复条次拒绝交付', () => {
    const db = fixture();
    const build = () => buildManifest(db, 'p', 'all', () => ({ size: 1 }));
    db.plans[0].title = '..';
    expect(build).toThrow('目录');
    db.plans[0].title = 'test';
    db.materials[2].takeNo = 1;
    expect(build).toThrow('重复');
  });

  it('条目上限、精确字节上限与单条超限均不切断视频', () => {
    const tree = manifest();
    tree.dirs = tree.dirs.filter(d => d.files.length);
    expect(planParts(tree, undefined, 4).every(p => p.kind === 'original')).toBe(true);
    const parts = planParts(tree, undefined, 5);
    expect(parts).toHaveLength(4);
    expect(parts.every(p => p.entries.length === 5)).toBe(true);
    const budget = parts[0].bytes;
    expect(planParts(tree, budget)[0].kind).toBe('zip');
    expect(planParts(tree, budget - 1)[0].kind).toBe('original');
    expect(planParts(tree, budget - 1).flatMap(p => p.files.map(f => f.id))).toEqual(['8-1', '8-3', '10-1', '12-1']);
  });
});
