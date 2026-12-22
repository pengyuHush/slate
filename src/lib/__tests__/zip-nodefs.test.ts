/* eslint-disable import/first -- vi.mock 必须先于被 mock 的 import */
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';

/**
 * 用真实磁盘（Node fs）替代内存桩跑 writeZip：
 * 5MB 级别的文件、真实 chunked 读写、真实的关闭顺序。
 * 这比之前的内存桩更接近真机行为（内存桩只用了 7 字节的块）。
 */

const root = mkdtempSync(path.join(tmpdir(), 'slate-zip-'));

const toPath = (uri: string) => path.join(root, uri.replace(/^file:\/\/\//, ''));

vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      const joined = parts
        .map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? '')))
        .join('/');
      this.uri = joined;
    }
    get path() {
      return toPath(this.uri);
    }
    get exists() {
      return existsSync(this.path);
    }
    get size() {
      return this.exists ? statSync(this.path).size : 0;
    }
    create() {
      mkdirSync(path.dirname(this.path), { recursive: true });
      if (!this.exists) writeFileSync(this.path, Buffer.alloc(0));
    }
    delete() {
      if (this.exists) unlinkSync(this.path);
    }
    async bytes() {
      return new Uint8Array(readFileSync(this.path));
    }
    async write(data: string | Uint8Array) {
      writeFileSync(this.path, data as never);
    }
    readableStream() {
      const filePath = this.path;
      const total = statSync(filePath).size;
      const chunkSize = 64 * 1024;
      let offset = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= total) {
            controller.close();
            return;
          }
          const length = Math.min(chunkSize, total - offset);
          const fd = readFileSync(filePath, { flag: 'r' });
          controller.enqueue(new Uint8Array(fd.subarray(offset, offset + length)));
          offset += length;
        },
      });
    }
    writableStream() {
      const filePath = this.path;
      const chunks: Buffer[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          chunks.push(Buffer.from(chunk));
        },
        close() {
          writeFileSync(filePath, Buffer.concat(chunks));
        },
      });
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = parts
        .map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? '')))
        .join('/');
    }
    get path() {
      return toPath(this.uri);
    }
    get exists() {
      return existsSync(this.path);
    }
    create() {
      mkdirSync(this.path, { recursive: true });
    }
    delete() {
      rmSync(this.path, { recursive: true, force: true });
    }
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

import { File } from 'expo-file-system';
import { writeZip } from '../zip';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('writeZip 真实磁盘', () => {
  beforeAll(() => {
    mkdirSync(path.join(root, 'src'), { recursive: true });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('5MB 文件按 64KB 分块读写后内容完全一致', async () => {
    const payload = Buffer.alloc(5 * 1024 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 31) % 251;
    const sourcePath = path.join(root, 'src', 'big.mp4');
    writeFileSync(sourcePath, payload);

    const out = new File('file:///out/big.zip');
    await writeZip(out, [
      { name: '计划/' },
      { name: '计划/01_镜头/big.mp4', uri: `file:///src/big.mp4` },
    ]);

    const zipBytes = new Uint8Array(readFileSync(toPath('file:///out/big.zip')));
    const unzipped = unzipSync(zipBytes);
    const restored = unzipped['计划/01_镜头/big.mp4']!;
    expect(restored.length).toBe(payload.length);
    expect(sha(restored)).toBe(sha(new Uint8Array(payload)));
  });

  it('多个文件 + 空目录：目录条目保留，文件互不串内容', async () => {
    writeFileSync(path.join(root, 'src', 'a.bin'), Buffer.from([1, 2, 3, 4, 5]));
    writeFileSync(path.join(root, 'src', 'b.bin'), Buffer.from([9, 9, 9]));

    const out = new File('file:///out/multi.zip');
    await writeZip(out, [
      { name: '计划/' },
      { name: '计划/清单.csv', data: new Uint8Array([1, 2]), size: 2 },
      { name: '计划/01_a/a.bin', uri: 'file:///src/a.bin' },
      { name: '计划/02_空目录/' },
      { name: '计划/03_b/b.bin', uri: 'file:///src/b.bin' },
    ]);

    const unzipped = unzipSync(new Uint8Array(readFileSync(toPath('file:///out/multi.zip'))));
    expect([...unzipped['计划/清单.csv']]).toEqual([1, 2]);
    expect(Array.from(unzipped['计划/01_a/a.bin'] ?? [])).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(unzipped['计划/03_b/b.bin'] ?? [])).toEqual([9, 9, 9]);
    expect(Object.keys(unzipped)).toContain('计划/02_空目录/');
  });

  it('同名冲突保留原包', async () => {
    writeFileSync(path.join(root, 'src', 'c.bin'), Buffer.from([7]));
    const out = new File('file:///out/repeat.zip');
    await writeZip(out, [
      { name: '计划/' },
      { name: '计划/01/c.bin', uri: 'file:///src/c.bin' },
    ]);
    await expect(writeZip(out, [{ name: '计划/02/重新导出.bin', uri: 'file:///src/c.bin' }])).rejects.toThrow('已存在');
    const unzipped = unzipSync(new Uint8Array(readFileSync(toPath('file:///out/repeat.zip'))));
    expect(Object.keys(unzipped)).not.toContain('计划/02/重新导出.bin');
    expect(Object.keys(unzipped)).toContain('计划/01/c.bin');
  });
});
