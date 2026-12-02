/* eslint-disable import/first -- vi.mock 必须写在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';

/**
 * 导出链路测试：buildExportTree → zipEntriesOf → writeZip，
 * 断言「计划名/序号_镜头名/序号_序号.ext」的目录结构真的落在 zip 里。
 * 这条链路对应验收标准 10 与 11，属于可以在无真机条件下证明的部分。
 */

const memory = vi.hoisted(() => ({ files: new Map<string, Uint8Array>() }));

const concat = (chunks: Uint8Array[]): Uint8Array => {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
};

vi.mock('expo-file-system', () => {
  const files = memory.files;
  const keyOf = (parts: unknown[]) =>
    parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');

  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = keyOf(parts);
    }
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.length ?? 0;
    }
    create() {
      if (!files.has(this.uri)) files.set(this.uri, new Uint8Array(0));
    }
    delete() {
      files.delete(this.uri);
    }
    async write(data: string | Uint8Array) {
      files.set(this.uri, typeof data === 'string' ? new TextEncoder().encode(data) : data);
    }
    async text() {
      return new TextDecoder().decode(files.get(this.uri) ?? new Uint8Array(0));
    }
    readableStream() {
      const bytes = files.get(this.uri) ?? new Uint8Array(0);
      let offset = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + 16));
          offset += 16;
        },
      });
    }
    writableStream() {
      const uri = this.uri;
      const parts: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          parts.push(chunk.slice());
        },
        close() {
          files.set(uri, concat(parts));
        },
      });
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
    Paths: { document: new Directory('file:///documents'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined),
}));

import { emptyDb, type Db } from '../../domain/types';
import { zipEntriesOf } from '../export';
import { writeZip } from '../zip';
import { File } from 'expo-file-system';

function seedDb(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: '厨房快手菜: 第3期', createdAt: 0, updatedAt: 0 });
  db.shots.push(
    { id: 's1', planId: 'p1', index: 1, name: '开场 · 切菜特写', tagId: null, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
    { id: 's2', planId: 'p1', index: 2, name: '空镜/摆盘', tagId: null, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
    { id: 's3', planId: 'p1', index: 3, name: '还没有素材', tagId: null, referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0 },
  );
  db.materials.push(
    { id: 'm1', shotId: 's1', uri: 'file:///docs/Slate/plans/p1/shots/s1/a.mp4', thumbUri: null, durationMs: 1000, sizeBytes: 3, favorite: false, createdAt: 100 },
    { id: 'm2', shotId: 's1', uri: 'file:///docs/Slate/plans/p1/shots/s1/b.mov', thumbUri: null, durationMs: 1000, sizeBytes: 2, favorite: true, createdAt: 200 },
  );
  return db;
}

describe('导出目录结构', () => {
  beforeEach(() => memory.files.clear());

  it('zip 内为「计划名/序号_镜头名/序号_序号.ext」，空镜头保留空目录', async () => {
    memory.files.set('file:///docs/Slate/plans/p1/shots/s1/a.mp4', new Uint8Array([1, 2, 3]));
    memory.files.set('file:///docs/Slate/plans/p1/shots/s1/b.mov', new Uint8Array([4, 5]));

    const db = seedDb();
    const entries = zipEntriesOf(db, 'p1');
    const out = new File('file:///docs/out.zip');
    await writeZip(out, entries);

    const unzipped = unzipSync(memory.files.get('file:///docs/out.zip') ?? new Uint8Array(0));
    const names = Object.keys(unzipped).sort();

    expect(names).toEqual(
      [
        '厨房快手菜 第3期/',
        '厨房快手菜 第3期/01_开场 · 切菜特写/',
        '厨房快手菜 第3期/01_开场 · 切菜特写/01_01.mp4',
        '厨房快手菜 第3期/01_开场 · 切菜特写/01_02.mov',
        '厨房快手菜 第3期/02_空镜摆盘/',
        '厨房快手菜 第3期/03_还没有素材/',
      ].sort(),
    );
    expect(Array.from(unzipped['厨房快手菜 第3期/01_开场 · 切菜特写/01_01.mp4'] ?? [])).toEqual([1, 2, 3]);
  });

  it('标题与镜头名里的非法字符被清掉，不会破坏 zip 路径', () => {
    const db = seedDb();
    db.plans[0]!.title = 'a/b\\c:d*e?f"g<h>i|j';
    const tree = zipEntriesOf(db, 'p1');
    expect(tree.every((entry) => !/[\\:*?"<>|]/.test(entry.name))).toBe(true);
  });
});
