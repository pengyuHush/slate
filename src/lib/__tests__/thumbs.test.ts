/* eslint-disable import/first -- vi.mock 必须先于被 mock 的 import */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 封面生成与历史数据补封面 */

const memory = vi.hoisted(() => ({ files: new Map<string, Uint8Array>(), failGenerate: false }));

vi.mock('../../../modules/shot-analysis', () => ({ default: null }));

vi.mock('expo-file-system', () => {
  const files = memory.files;
  const keyOf = (parts: unknown[]) =>
    parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = keyOf(parts);
    }
    get parentDirectory() {
      const parent = this.uri.slice(0, this.uri.lastIndexOf('/'));
      return new Directory(parent);
    }
    get exists() {
      return files.has(this.uri);
    }
    create() {
      if (!files.has(this.uri)) files.set(this.uri, new Uint8Array(0));
    }
    delete() {
      files.delete(this.uri);
    }
    async copy(dest: File) {
      files.set(dest.uri, files.get(this.uri) ?? new Uint8Array(0));
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = keyOf(parts);
    }
    get exists() {
      return true;
    }
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  return {
    File,
    Directory,
    Paths: { document: new Directory('file:///doc'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

vi.mock('expo-video-thumbnails', () => ({
  getThumbnailAsync: vi.fn(async (uri: string, options: { time: number }) => {
    if (memory.failGenerate) throw new Error('decode failed');
    return { uri: `${uri}#frame@${options.time}`, width: 100, height: 178 };
  }),
}));

import { getThumbnailAsync } from 'expo-video-thumbnails';
import { backfillThumbnails, captureFrame, createClipThumb, createReferenceThumb } from '../thumbs';
import { extraFixture } from '../../domain/__tests__/fixtures/extra';
import { emptyDb, type Db } from '../../domain/types';
import { File } from 'expo-file-system';

const seedDb = (): Db => {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: 'P', createdAt: 0, updatedAt: 0, editOrder:['s1'],shootOrder:null,round:null });
  db.references.push(
    { id: 'r1', planId: 'p1', title: 'A', uri: 'file:///doc/a.mp4', thumbUri: null, durationMs: 1000, width: 0, height: 0, createdAt: 0 },
    { id: 'r2', planId: 'p1', title: 'B', uri: 'file:///doc/b.mp4', thumbUri: 'file:///doc/existing.jpg', durationMs: 1000, width: 0, height: 0, createdAt: 0 },
  );
  db.clips.push(
    { id: 'c1', referenceId: 'r1', name: 'c1', startMs: 3200, endMs: 5000, tagId: null, createdAt: 0 },
    { id: 'c2', referenceId: 'r1', name: 'c2', startMs: 0, endMs: 1000, tagId: null, thumbUri: 'file:///doc/c2.jpg', createdAt: 0 },
  );
  return db;
};

describe('captureFrame', () => {
  beforeEach(() => {
    memory.files.clear();
    memory.failGenerate = false;
    vi.mocked(getThumbnailAsync).mockClear();
  });

  it('按指定时间点抽帧并落到目标文件', async () => {
    const dest = new File('file:///doc/Slate/thumbs/t1.jpg');
    const uri = await captureFrame('file:///doc/a.mp4', 3200, dest);
    expect(uri).toBe('file:///doc/Slate/thumbs/t1.jpg');
    expect(memory.files.has('file:///doc/Slate/thumbs/t1.jpg')).toBe(true);
    expect(vi.mocked(getThumbnailAsync).mock.calls[0]?.[1]).toMatchObject({ time: 3200 });
  });

  it('抽帧失败返回 null，不抛错（封面不能阻断主流程）', async () => {
    memory.failGenerate = true;
    const uri = await captureFrame('file:///doc/a.mp4', 0, new File('file:///doc/x.jpg'));
    expect(uri).toBeNull();
  });
});

describe('reference / clip 封面入口', () => {
  beforeEach(() => {
    memory.files.clear();
    memory.failGenerate = false;
  });

  it('参考视频封面取第 0 帧，文件名带 referenceId', async () => {
    const uri = await createReferenceThumb('p1', 'r1', 'file:///doc/a.mp4');
    expect(uri).toMatch(/references\/r1\.jpg$/);
    expect(vi.mocked(getThumbnailAsync).mock.calls.at(-1)?.[1]).toMatchObject({ time: 0 });
  });

  it('参考镜头封面取区间起点那一帧', async () => {
    await createClipThumb('file:///doc/a.mp4', 3200);
    expect(vi.mocked(getThumbnailAsync).mock.calls.at(-1)?.[1]).toMatchObject({ time: 3200 });
  });
});

describe('backfillThumbnails', () => {
  beforeEach(() => {
    memory.files.clear();
    memory.failGenerate = false;
  });

  it('只补缺失的封面，已有封面的不动', async () => {
    const db = seedDb();
    const setReferenceThumb = vi.fn();
    const setClipThumb = vi.fn();
    const setMaterialThumb = vi.fn();

    const created = await backfillThumbnails(db, { setReferenceThumb, setClipThumb, setMaterialThumb });

    expect(created).toBe(2);
    expect(setMaterialThumb).not.toHaveBeenCalled();
    expect(setReferenceThumb).toHaveBeenCalledTimes(1);
    expect(setReferenceThumb).toHaveBeenCalledWith('r1', expect.stringContaining('r1.jpg'));
    expect(setClipThumb).toHaveBeenCalledTimes(1);
    expect(setClipThumb).toHaveBeenCalledWith('c1', expect.any(String));
  });

  it('全部已有封面时不产生任何写入', async () => {
    const db = seedDb();
    db.references.forEach((reference) => {
      reference.thumbUri = 'file:///doc/t.jpg';
    });
    db.clips.forEach((clip) => {
      clip.thumbUri = 'file:///doc/t.jpg';
    });
    const setReferenceThumb = vi.fn();
    const setClipThumb = vi.fn();
    const setMaterialThumb = vi.fn();
    expect(await backfillThumbnails(db, { setReferenceThumb, setClipThumb, setMaterialThumb })).toBe(0);
    expect(setReferenceThumb).not.toHaveBeenCalled();
    expect(setClipThumb).not.toHaveBeenCalled();
  });

  it('拍摄素材也补封面（取素材视频第 0 帧）', async () => {
    const db = seedDb();
    db.references.forEach((reference) => {
      reference.thumbUri = 'file:///doc/t.jpg';
    });
    db.clips.forEach((clip) => {
      clip.thumbUri = 'file:///doc/t.jpg';
    });
    db.materials.push(
      { id: 'm1', shotId: 's1', uri: 'file:///doc/shot.mp4', thumbUri: null, durationMs: 5000, sizeBytes: 10, takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present', createdAt: 0 },
      { id: 'm2', shotId: 's1', uri: 'file:///doc/shot2.mp4', thumbUri: 'file:///doc/has.jpg', durationMs: 5000, sizeBytes: 10, takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present', createdAt: 0 },
    );
    const setMaterialThumb = vi.fn();
    const created = await backfillThumbnails(db, {
      setReferenceThumb: vi.fn(),
      setClipThumb: vi.fn(),
      setMaterialThumb,
    });
    expect(created).toBe(1);
    expect(setMaterialThumb).toHaveBeenCalledTimes(1);
    expect(setMaterialThumb).toHaveBeenCalledWith('m1', expect.any(String));
    expect(vi.mocked(getThumbnailAsync).mock.calls.at(-1)?.[1]).toMatchObject({ time: 0 });
  });

  it('未整理原片按稳定 ID 补封面', async () => {
    const setMaterialThumb = vi.fn();
    await backfillThumbnails(extraFixture(), {setMaterialThumb,setReferenceThumb:vi.fn(),setClipThumb:vi.fn()});
    expect(setMaterialThumb).toHaveBeenCalledWith('extra-2',expect.stringContaining('extra-2.jpg'));
  });

  it('引用的参考视频不存在时跳过该镜头，不崩', async () => {
    const db = seedDb();
    db.clips.push({ id: 'c3', referenceId: 'missing', name: 'c3', startMs: 0, endMs: 900, tagId: null, createdAt: 0 });
    const setClipThumb = vi.fn();
    const created = await backfillThumbnails(db, { setReferenceThumb: vi.fn(), setClipThumb, setMaterialThumb: vi.fn() });
    expect(created).toBe(2);
    expect(setClipThumb).not.toHaveBeenCalledWith('c3', expect.anything());
  });
});
