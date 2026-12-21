/* eslint-disable import/first -- vi.mock 必须写在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * store action 的行为测试。
 * 这里把原生模块全部替换成内存桩，验证的是「数据一致性 + 文件清理调用」，
 * 不验证真实文件系统与相机（那部分只能在真机 Self Test 里验）。
 */

const deletedPaths: string[] = [];

vi.mock('../../lib/shotAnalysis', () => ({ analyze: vi.fn() }));

vi.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    exists = true;
    size = 0;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
    }
    create() {}
    delete() {
      deletedPaths.push(this.uri);
    }
    async write() {}
    async text() {
      return '';
    }
    async copy() {}
    async move() {}
    copySync() {}
    readableStream() {
      throw new Error('not used in unit test');
    }
    writableStream() {
      throw new Error('not used in unit test');
    }
  }
  class MockDirectory {
    uri: string;
    exists = true;
    size = 0;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
    }
    create() {}
    delete() {
      deletedPaths.push(this.uri);
    }
    list() {
      return [];
    }
  }
  const document = new MockDirectory('file:///documents');
  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: { document, cache: new MockDirectory('file:///cache'), availableDiskSpace: 1024 * 1024 * 1024 },
  };
});

vi.mock('../../lib/thumbs', () => ({
  createReferenceThumb: vi.fn(async () => 'file:///documents/Slate/thumbs/ref.jpg'),
  createClipThumb: vi.fn(async () => 'file:///documents/Slate/thumbs/clip.jpg'),
  createMaterialThumb: vi.fn(async () => 'file:///documents/Slate/thumbs/mat.jpg'),
  backfillThumbnails: vi.fn(async () => 0),
  captureFrame: vi.fn(async () => null),
}));

vi.mock('../../lib/camera', () => ({
  storeCapture: vi.fn(async () => ({ uri: 'file:///documents/Slate/plans/p1/shots/s1/cap.mp4', sizeBytes: 1234, durationMs: 5000 })),
  captureVideo: vi.fn(async () => null),
  recoverPendingCapture: vi.fn(async () => null),
  requestCameraPermission: vi.fn(async () => true),
}));

vi.mock('../../lib/video', () => ({
  importReferenceFile: vi.fn(async (_planId: string, referenceId: string) => ({
    uri: `file:///documents/Slate/plans/p1/references/${referenceId}.mp4`,
    sizeBytes: 999,
  })),
  pickVideoFromLibrary: vi.fn(async () => null),
  referenceTitleFromFileName: (fileName?: string) => {
    const base = fileName?.replace(/\.[^.]+$/, '').trim();
    return base || '参考视频';
  },
}));

import { useStore } from '../index';
import { emptyDb, type Db } from '../../domain/types';
import { storeCapture } from '../../lib/camera';

const resetStore = () => {
  deletedPaths.length = 0;
  useStore.setState({ db: emptyDb(0), ready: true, saveError: null });
};

const seedDb = (mutate: (db: Db) => void) => {
  const db = emptyDb(0);
  mutate(db);
  useStore.setState({ db });
};

describe('store: 计划', () => {
  beforeEach(resetStore);

  it('createPlan 写入计划并按标题回退', () => {
    const id = useStore.getState().createPlan({ title: '  厨房快手菜  ', episode: '第 1 期' });
    const plan = useStore.getState().db.plans.find((p) => p.id === id);
    expect(plan?.title).toBe('厨房快手菜');
    expect(plan?.episode).toBe('第 1 期');
  });

  it('createPlan 空标题回退为默认名', () => {
    const id = useStore.getState().createPlan({ title: '   ' });
    expect(useStore.getState().db.plans.find((p) => p.id === id)?.title).toBe('未命名拍摄计划');
  });

  it('updatePlan 更新内容与 updatedAt', () => {
    const id = useStore.getState().createPlan({ title: 'A' });
    const before = useStore.getState().db.plans.find((p) => p.id === id)!.updatedAt;
    useStore.getState().updatePlan(id, { title: 'B' });
    const after = useStore.getState().db.plans.find((p) => p.id === id)!;
    expect(after.title).toBe('B');
    expect(after.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('deletePlan 清数据并调用计划目录清理', async () => {
    const id = useStore.getState().createPlan({ title: 'A' });
    await useStore.getState().deletePlan(id);
    expect(useStore.getState().db.plans).toHaveLength(0);
    expect(deletedPaths.some((p) => p.includes(id))).toBe(true);
  });
});

describe('store: 参考视频与镜头', () => {
  beforeEach(resetStore);

  it('importReference 落库副本 uri 与时长', async () => {
    const planId = useStore.getState().createPlan({ title: 'P' });
    const refId = await useStore.getState().importReference(planId, {
      uri: 'file:///cache/picked.mp4',
      durationMs: 84000,
      width: 1080,
      height: 1920,
      fileName: '抖音原视频.mp4',
    });
    const reference = useStore.getState().db.references.find((r) => r.id === refId);
    expect(reference?.durationMs).toBe(84000);
    expect(reference?.title).toBe('抖音原视频');
    expect(reference?.thumbUri).toBe('file:///documents/Slate/thumbs/ref.jpg');
  });

  it('importReference 使用命名窗口里的名称，空名称回退到文件名', async () => {
    const planId = useStore.getState().createPlan({ title: 'P' });
    const video = {
      uri: 'file:///cache/picked.mp4',
      durationMs: 19000,
      width: 1080,
      height: 1920,
      fileName: '8062.mp4',
    };
    const named = await useStore.getState().importReference(planId, video, '  开场原片  ');
    expect(useStore.getState().db.references.find((r) => r.id === named)?.title).toBe('开场原片');
    const fallback = await useStore.getState().importReference(planId, video, '   ');
    expect(useStore.getState().db.references.find((r) => r.id === fallback)?.title).toBe('8062');
  });

  it('updateReference 修改名称，空名称不写入', () => {
    seedDb((db) => {
      db.references.push({
        id: 'r1',
        planId: 'p1',
        title: '8062',
        uri: 'file:///a.mp4',
        thumbUri: null,
        durationMs: 19000,
        width: 1080,
        height: 1920,
        createdAt: 0,
      });
    });
    expect(useStore.getState().updateReference('r1', '  厨房原片  ')).toBe(true);
    expect(useStore.getState().db.references[0]?.title).toBe('厨房原片');
    expect(useStore.getState().updateReference('r1', '   ')).toBe(false);
    expect(useStore.getState().db.references[0]?.title).toBe('厨房原片');
  });

  it('createClip 拒绝短于一帧的区间', () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.references.push({
        id: 'r1',
        planId: 'p1',
        title: 'ref',
        uri: 'file:///a.mp4',
        thumbUri: null,
        durationMs: 60000,
        width: 0,
        height: 0,
        createdAt: 0,
      });
    });
    expect(() => useStore.getState().createClip('r1', { startMs: 1000, endMs: 1020, name: 'x', tagId: null })).toThrow(
      '镜头太短了，至少一帧',
    );
    expect(useStore.getState().db.clips).toHaveLength(0);
    const id = useStore.getState().createClip('r1', { startMs: 1000, endMs: 1033, name: 'ok', tagId: null });
    expect(useStore.getState().db.clips.find((clip) => clip.id === id)?.endMs).toBe(1033);
  });

  it('createClip 拒绝超出源视频的区间', () => {
    seedDb((db) => {
      db.references.push({
        id: 'r1',
        planId: 'p1',
        title: 'ref',
        uri: 'file:///a.mp4',
        thumbUri: null,
        durationMs: 10000,
        width: 0,
        height: 0,
        createdAt: 0,
      });
    });
    expect(() => useStore.getState().createClip('r1', { startMs: 0, endMs: 20000, name: 'x', tagId: null })).toThrow(
      '镜头超出视频范围',
    );
  });

  it('createClip 空名称使用自动编号', () => {
    seedDb((db) => {
      db.references.push({
        id: 'r1',
        planId: 'p1',
        title: 'ref',
        uri: 'file:///a.mp4',
        thumbUri: null,
        durationMs: 60000,
        width: 0,
        height: 0,
        createdAt: 0,
      });
    });
    const id = useStore.getState().createClip('r1', { startMs: 0, endMs: 2000, name: '  ', tagId: null });
    expect(useStore.getState().db.clips.find((c) => c.id === id)?.name).toBe('1 未命名镜头');
  });

  it('promoteClips 连续编号、跳过不存在的镜头、第二次继续递增', () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.clips.push(
        { id: 'c1', referenceId: 'r1', name: '镜头一', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
        { id: 'c2', referenceId: 'r1', name: '镜头二', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
        { id: 'c3', referenceId: 'r1', name: '镜头三', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
      );
    });
    const first = useStore.getState().promoteClips('p1', ['c1', 'missing', 'c2']);
    expect(first).toEqual({ added: 2, skipped: 1 });
    const second = useStore.getState().promoteClips('p1', ['c3']);
    const shots = useStore.getState().db.shots;
    expect(second.added).toBe(1);
    expect(shots.map((s) => s.index)).toEqual([1, 2, 3]);
    expect(shots.map((s) => s.name)).toEqual(['镜头一', '镜头二', '镜头三']);
    expect(shots.map((s) => s.clipId)).toEqual(['c1', 'c2', 'c3']);
  });

  it('promoteClips 同一个参考镜头不能重复加入', () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.clips.push(
        { id: 'c1', referenceId: 'r1', name: '镜头 01', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
        { id: 'c2', referenceId: 'r1', name: '镜头 02', startMs: 1000, endMs: 2000, tagId: null, createdAt: 0 },
      );
    });
    expect(useStore.getState().promoteClips('p1', ['c1', 'c1', 'c2'])).toEqual({ added: 2, skipped: 1 });
    const again = useStore.getState().promoteClips('p1', ['c1', 'c2']);
    expect(again).toEqual({ added: 0, skipped: 2 });
    const shots = useStore.getState().db.shots;
    expect(shots.map((s) => s.clipId)).toEqual(['c1', 'c2']);
    expect(shots.map((s) => s.index)).toEqual([1, 2]);
  });

  it('promoteClips 把没有 clipId 的旧镜头也视为已加入', () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.clips.push(
        { id: 'c1', referenceId: 'r1', name: '镜头 01', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
        { id: 'c2', referenceId: 'r1', name: '镜头 02', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
      );
      db.shots.push({
        id: 's1',
        planId: 'p1',
        index: 1,
        name: '镜头 01',
        tagId: null,
        referenceId: 'r1',
        startMs: 0,
        endMs: 1000,
        createdAt: 0,
      });
    });
    const result = useStore.getState().promoteClips('p1', ['c1', 'c2']);
    expect(result).toEqual({ added: 1, skipped: 1 });
    expect(useStore.getState().db.shots.map((s) => s.clipId ?? s.id)).toEqual(['s1', 'c2']);
  });
  it('自动提取复用已保存片段，按来源计划加入并去重', () => {
    seedDb((db) => {
      db.references.push({ id: 'r1', planId: 'p1', uri: 'file:///r1.mp4', title: '测试', width: 100,
        height: 160, durationMs: 800, createdAt: 0, thumbUri: null });
      db.clips.push({ id: 'c1', referenceId: 'r1', name: '原来的名字', startMs: 0, endMs: 400, createdAt: 0, tagId: null });
    });
    const ranges = [{ startMs: 0, endMs: 400 }, { startMs: 400, endMs: 800 }];
    const save = () => useStore.getState().saveCandidates('r1', ranges, [0, 400, 800]);
    expect(save().added).toBe(2);
    expect(save().added).toBe(0);
    const { shots, clips } = useStore.getState().db;
    expect(shots).toHaveLength(2);
    expect(clips).toHaveLength(2);
    expect(shots[0]).toMatchObject({ planId: 'p1', clipId: 'c1', name: '原来的名字' });
  });

  it('updateClip 改名与改标签，不影响区间', () => {
    seedDb((db) => {
      db.clips.push({
        id: 'c1',
        referenceId: 'r1',
        name: '旧名字',
        startMs: 1000,
        endMs: 4000,
        tagId: null,
        createdAt: 0,
      });
    });
    useStore.getState().updateClip('c1', { name: '成品特写 · 出餐', tagId: 'tag-builtin-1' });
    const clip = useStore.getState().db.clips[0]!;
    expect(clip.name).toBe('成品特写 · 出餐');
    expect(clip.tagId).toBe('tag-builtin-1');
    expect(clip.startMs).toBe(1000);
    expect(clip.endMs).toBe(4000);
  });

  it('deleteClip 只删该镜头，不影响同视频其它镜头', () => {
    seedDb((db) => {
      db.clips.push(
        { id: 'c1', referenceId: 'r1', name: 'a', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
        { id: 'c2', referenceId: 'r1', name: 'b', startMs: 0, endMs: 1000, tagId: null, createdAt: 0 },
      );
    });
    useStore.getState().deleteClip('c1');
    expect(useStore.getState().db.clips.map((c) => c.id)).toEqual(['c2']);
  });
});

describe('store: 素材与标签', () => {
  beforeEach(resetStore);

  it('addMaterial 置顶并记录 lastShootShotId', async () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.shots.push({
        id: 's1',
        planId: 'p1',
        index: 1,
        name: 's',
        tagId: null,
        referenceId: 'r1',
        startMs: 0,
        endMs: 1000,
        createdAt: 0,
      });
      db.materials.push({
        id: 'old',
        shotId: 's1',
        uri: 'file:///old.mp4',
        thumbUri: null,
        durationMs: 1000,
        sizeBytes: 1,
        favorite: false,
        createdAt: 1,
      });
    });
    const id = await useStore.getState().addMaterial('s1', {
      uri: 'file:///cache/new.mp4',
      durationMs: 5000,
      width: 0,
      height: 0,
      sizeBytes: 1234,
    });
    const db = useStore.getState().db;
    expect(db.materials[0]?.id).toBe(id);
    expect(db.materials[0]?.sizeBytes).toBe(1234);
    expect(db.lastShootShotId).toBe('s1');
  });

  it('addMaterials 按顺序入库，部分失败保留成功项', async () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.shots.push({
        id: 's1',
        planId: 'p1',
        index: 1,
        name: 's',
        tagId: null,
        referenceId: 'r1',
        startMs: 0,
        endMs: 1000,
        createdAt: 0,
      });
    });
    const mock = vi.mocked(storeCapture);
    mock
      .mockResolvedValueOnce({ uri: 'file:///cap-1.mp4', sizeBytes: 10, durationMs: 1000 })
      .mockRejectedValueOnce(new Error('copy failed'))
      .mockResolvedValueOnce({ uri: 'file:///cap-3.mp4', sizeBytes: 30, durationMs: 3000 });

    const result = await useStore.getState().addMaterials('s1', [
      { uri: 'file:///cache/1.mp4', durationMs: 1000, width: 0, height: 0, sizeBytes: 10 },
      { uri: 'file:///cache/2.mp4', durationMs: 2000, width: 0, height: 0, sizeBytes: 20 },
      { uri: 'file:///cache/3.mp4', durationMs: 3000, width: 0, height: 0, sizeBytes: 30 },
    ]);

    expect(result.failed).toBe(1);
    expect(result.added.map((material) => material.uri)).toEqual([
      'file:///cap-1.mp4',
      'file:///cap-3.mp4',
    ]);
    const db = useStore.getState().db;
    expect(db.materials.map((material) => material.uri)).toEqual([
      'file:///cap-1.mp4',
      'file:///cap-3.mp4',
    ]);
    expect(db.materials[0]!.createdAt).toBeLessThan(db.materials[1]!.createdAt);
    expect(db.lastShootShotId).toBe('s1');
  });

  it('addMaterials 全部失败时不写库', async () => {
    seedDb((db) => {
      db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0 });
      db.shots.push({
        id: 's1',
        planId: 'p1',
        index: 1,
        name: 's',
        tagId: null,
        referenceId: 'r1',
        startMs: 0,
        endMs: 1000,
        createdAt: 0,
      });
    });
    vi.mocked(storeCapture).mockRejectedValueOnce(new Error('copy failed'));

    const result = await useStore.getState().addMaterials('s1', [
      { uri: 'file:///cache/1.mp4', durationMs: 1000, width: 0, height: 0, sizeBytes: 10 },
    ]);

    expect(result).toEqual({ added: [], failed: 1 });
    expect(useStore.getState().db.materials).toHaveLength(0);
  });

  it('toggleFavorite 切换收藏', () => {
    seedDb((db) => {
      db.materials.push({
        id: 'm1',
        shotId: 's1',
        uri: 'file:///m.mp4',
        thumbUri: null,
        durationMs: 1,
        sizeBytes: 1,
        favorite: false,
        createdAt: 0,
      });
    });
    useStore.getState().toggleFavorite('m1');
    expect(useStore.getState().db.materials[0]?.favorite).toBe(true);
    useStore.getState().toggleFavorite('m1');
    expect(useStore.getState().db.materials[0]?.favorite).toBe(false);
  });

  it('deleteTag 把引用它的镜头标签置空，但不删镜头', () => {
    seedDb((db) => {
      db.tags.push({ id: 't1', name: '家人出镜', color: '#fff', builtin: false, createdAt: 0 });
      db.clips.push({ id: 'c1', referenceId: 'r1', name: 'c', startMs: 0, endMs: 1000, tagId: 't1', createdAt: 0 });
      db.shots.push({
        id: 's1',
        planId: 'p1',
        index: 1,
        name: 's',
        tagId: 't1',
        referenceId: 'r1',
        startMs: 0,
        endMs: 1000,
        createdAt: 0,
      });
    });
    useStore.getState().deleteTag('t1');
    const db = useStore.getState().db;
    expect(db.tags.map((tag) => tag.id)).not.toContain('t1');
    expect(db.tags.length).toBeGreaterThanOrEqual(3);
    expect(db.clips[0]?.tagId).toBeNull();
    expect(db.shots[0]?.tagId).toBeNull();
    expect(db.clips).toHaveLength(1);
  });

  it('createTag 拒绝重名与空名', () => {
    expect(useStore.getState().createTag('   ')).toBeNull();
    const id = useStore.getState().createTag('家人出镜');
    expect(id).not.toBeNull();
    expect(useStore.getState().createTag('家人出镜')).toBeNull();
  });

  it('updateTag 拒绝与其它标签重名', () => {
    const a = useStore.getState().createTag('甲')!;
    useStore.getState().createTag('乙');
    expect(useStore.getState().updateTag(a, '乙')).toBe(false);
    expect(useStore.getState().updateTag(a, '丙')).toBe(true);
  });
});
