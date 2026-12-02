/* eslint-disable import/first -- vi.mock 必须先于被 mock 的 import */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 回归 B2：写库必须用「不是目标名前缀」的临时文件名，且每次调用重新构造 File。
 * 线上 bug：tmp 叫 db.json.tmp，expo-file-system 的 move 保护把 db.json 判成「包含源」直接拒绝，
 * 导致第一次之后的每次保存都失败；另外模块级 File 常量被 move 改写 uri 后会自己移动到自己。
 */

const memory = vi.hoisted(() => ({ files: new Map<string, string>(), moves: [] as { from: string; to: string }[] }));

vi.mock('expo-file-system', () => {
  const files = memory.files;
  const moves = memory.moves;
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
    create() {
      if (!files.has(this.uri)) files.set(this.uri, '');
    }
    async write(data: string) {
      files.set(this.uri, data);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    async copy(dest: File) {
      if (!files.has(this.uri)) throw new Error('source missing');
      files.set(dest.uri, files.get(this.uri) ?? '');
    }
    copySync(dest: File) {
      files.set(dest.uri, files.get(this.uri) ?? '');
    }
    async move(dest: File) {
      // 复刻原生保护：目标路径是源路径前缀时拒绝
      if (this.uri === dest.uri || this.uri.startsWith(dest.uri)) {
        throw new Error('Destination is the source or contains it');
      }
      files.set(dest.uri, files.get(this.uri) ?? '');
      files.delete(this.uri);
      moves.push({ from: this.uri, to: dest.uri });
      this.uri = dest.uri; // 原生实现同样会改写实例 uri
    }
    delete() {
      files.delete(this.uri);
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

import { dbFile, dbTmpFile, writeJsonAtomic } from '../fs';

describe('writeJsonAtomic', () => {
  beforeEach(() => {
    memory.files.clear();
    memory.moves.length = 0;
  });

  it('临时文件名不是目标名的前缀（线上 bug 回归）', () => {
    const target = 'db.json';
    const tmpName = dbTmpFile().uri.split('/').pop() ?? '';
    expect(tmpName).not.toBe(target);
    expect(tmpName.startsWith(target)).toBe(false);
    expect(target.startsWith(tmpName)).toBe(false);
  });

  it('连续两次写入都成功，且第二次生成了 prev 备份', async () => {
    await writeJsonAtomic({ n: 1 });
    expect(memory.files.get(dbFile().uri)).toContain('"n":1');

    await writeJsonAtomic({ n: 2 });
    expect(memory.files.get(dbFile().uri)).toContain('"n":2');

    const prev = [...memory.files.entries()].find(([uri]) => uri.endsWith('db.prev.json'));
    expect(prev?.[1]).toContain('"n":1');

    expect(memory.moves).toHaveLength(2);
    expect(memory.moves.every((move) => move.to.endsWith('db.json'))).toBe(true);
  });

  it('第三次写入仍然成功（防止实例 uri 被 move 改写后自我移动）', async () => {
    for (const n of [1, 2, 3]) {
      await expect(writeJsonAtomic({ n })).resolves.toBeUndefined();
    }
    expect(memory.files.get(dbFile().uri)).toContain('"n":3');
  });
});
