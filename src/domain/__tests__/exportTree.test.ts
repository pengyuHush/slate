import { describe, expect, it } from 'vitest';
import { buildExportTree } from '../exportTree';
import { emptyDb, type Db } from '../types';

function dbWith(
  shots: { id: string; index: number; name: string }[],
  mats: { id: string; shotId: string; uri: string; size: number; createdAt: number }[],
): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'plan-1', title: '厨房快手菜 / 第3期', createdAt: 0, updatedAt: 0 });
  for (const s of shots) {
    db.shots.push({
      id: s.id,
      planId: 'plan-1',
      index: s.index,
      name: s.name,
      tagId: null,
      referenceId: 'ref-1',
      startMs: 0,
      endMs: 1000,
      createdAt: 0,
    });
  }
  for (const m of mats) {
    db.materials.push({
      id: m.id,
      shotId: m.shotId,
      uri: m.uri,
      thumbUri: null,
      durationMs: 1000,
      sizeBytes: m.size,
      favorite: false,
      createdAt: m.createdAt,
    });
  }
  return db;
}

describe('buildExportTree', () => {
  it('用「序号_镜头名」建目录，脏字符被清掉', () => {
    const db = dbWith([{ id: 's1', index: 1, name: '开场:切菜/特写' }], []);
    const tree = buildExportTree(db, 'plan-1');
    expect(tree.rootName).toBe('厨房快手菜 第3期');
    expect(tree.dirs[0]?.dirName).toBe('01_开场切菜特写');
  });

  it('没有素材的镜头也输出空目录', () => {
    const db = dbWith(
      [
        { id: 's1', index: 1, name: '开场' },
        { id: 's2', index: 2, name: '空镜' },
      ],
      [{ id: 'm1', shotId: 's1', uri: 'file:///a/1.mp4', size: 10, createdAt: 1 }],
    );
    const tree = buildExportTree(db, 'plan-1');
    expect(tree.dirs).toHaveLength(2);
    expect(tree.dirs[1]?.files).toHaveLength(0);
    expect(tree.fileCount).toBe(1);
  });

  it('同一镜头内素材按创建时间排序并连续编号', () => {
    const db = dbWith(
      [{ id: 's1', index: 3, name: '收尾' }],
      [
        { id: 'm2', shotId: 's1', uri: 'file:///a/b.mov', size: 5, createdAt: 200 },
        { id: 'm1', shotId: 's1', uri: 'file:///a/a.mp4', size: 7, createdAt: 100 },
      ],
    );
    const tree = buildExportTree(db, 'plan-1');
    expect(tree.dirs[0]?.files.map((f) => f.name)).toEqual(['03_01.mp4', '03_02.mov']);
    expect(tree.totalBytes).toBe(12);
  });
});
