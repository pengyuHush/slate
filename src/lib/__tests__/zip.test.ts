/* eslint-disable import/first -- vi.mock 必须写在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';

/**
 * writeZip 的行为测试：用内存文件系统驱动真实的 fflate 流式打包，
 * 再把产物解回来校验——覆盖分块读取、最终的 0 字节收尾、空目录条目、缺失源文件失败。
 * 真实设备上的大文件内存占用与速度仍属真机 Self Test 范围。
 */

const memory = vi.hoisted(() => ({ files: new Map<string, Uint8Array>(), failStream: false, failClose: false, truncate: false }));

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
    async bytes() {
      return files.get(this.uri) ?? new Uint8Array(0);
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
      const chunkSize = 7; // 故意用非 2 的幂，验证分块循环
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (offset >= bytes.length) {
            controller.close();
            return;
          }
          controller.enqueue(bytes.slice(offset, offset + chunkSize - Number(memory.truncate)));
          offset += chunkSize;
        },
      });
    }
    writableStream() {
      if (memory.failStream) throw new Error('writableStream unsupported');
      const uri = this.uri;
      const parts: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          parts.push(chunk.slice());
        },
        close() {
          if (memory.failClose) throw new Error('close failed');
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

import { File } from 'expo-file-system';
import { writeZip, type ZipEntry } from '../zip';

const seed = (uri: string, bytes: Uint8Array) => {
  memory.files.set(uri, bytes);
};

const readBack = (uri: string): Uint8Array => memory.files.get(uri) ?? new Uint8Array(0);

describe('writeZip', () => {
  beforeEach(() => memory.files.clear());

  it('打包多个文件与空目录，产物可被解压且内容一致', async () => {
    const videoA = new Uint8Array(Array.from({ length: 500 }, (_, i) => i % 251));
    const videoB = new Uint8Array(Array.from({ length: 23 }, (_, i) => 255 - i));
    seed('file:///docs/a.mp4', videoA);
    seed('file:///docs/b.mov', videoB);

    const entries: ZipEntry[] = [
      { name: '计划/' },
      { name: '计划/01_开场/' },
      { name: '计划/01_开场/01_01.mp4', uri: 'file:///docs/a.mp4' },
      { name: '计划/02_空镜/' },
      { name: '计划/02_空镜/01_01.mov', uri: 'file:///docs/b.mov' },
    ];

    const out = new File('file:///docs/out.zip');
    const progress: number[] = [];
    await writeZip(out, entries, (done, total) => progress.push(done / total));

    const bytes = readBack('file:///docs/out.zip');
    expect(bytes.length).toBeGreaterThan(0);
    // 本地文件头魔数 PK\x03\x04
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const unzipped = unzipSync(bytes);
    // 目录条目也要落在包里，这样「没有素材的镜头」在 PC 上仍是空文件夹
    expect(Object.keys(unzipped).sort()).toEqual(
      ['计划/', '计划/01_开场/', '计划/01_开场/01_01.mp4', '计划/02_空镜/', '计划/02_空镜/01_01.mov'].sort(),
    );
    expect(Array.from(unzipped['计划/01_开场/01_01.mp4'])).toEqual(Array.from(videoA));
    expect(Array.from(unzipped['计划/02_空镜/01_01.mov'])).toEqual(Array.from(videoB));
    expect(progress.at(-1)).toBe(1);
  });

  it.each([true, false])('内联字节与视频共存并核对长度，内存模式 %s', async fallback => {
    memory.failStream = fallback;
    try {
      const data = new TextEncoder().encode('清单');
      const csv = { name: '清单.csv', data, size: data.length };
      const video = { name: 'a.mp4', uri: 'file:///docs/a.mp4' };
      seed(video.uri, new Uint8Array([1]));
      const out = new File('out.zip');
      await expect(writeZip(out, [csv])).rejects.toThrow('空包');
      await expect(writeZip(out, [video, { ...csv, size: 1 }])).rejects.toThrow('内联');
      await writeZip(out, [video, csv]);
      expect(unzipSync(readBack(out.uri))[csv.name]).toEqual(data);
    } finally {
      memory.failStream = false;
    }
  });

  it('源文件缺失时失败', async () => {
    seed('file:///docs/ok.mp4', new Uint8Array([1, 2, 3]));
    const entries: ZipEntry[] = [
      { name: '计划/' },
      { name: '计划/01_有素材/01.mp4', uri: 'file:///docs/ok.mp4' },
      { name: '计划/02_缺文件/01.mp4', uri: 'file:///docs/missing.mp4' },
    ];
    const out = new File('file:///docs/out2.zip');
    await expect(writeZip(out, entries)).rejects.toThrow('缺失');
    expect(out.exists).toBe(false);
  });

  it('拒绝覆盖已有包', async () => {
    seed('file:///docs/out3.zip', new Uint8Array([1, 2]));
    const out = new File('file:///docs/out3.zip');
    await expect(writeZip(out, [])).rejects.toThrow('已存在');
    expect([...readBack(out.uri)]).toEqual([1, 2]);
  });

  it.each(['failClose', 'truncate'] as const)('流式 %s 不能回退为内存成功', async key => {
    const uri = 'file:///docs/vid.mp4';
    seed(uri, new Uint8Array(10));
    memory[key] = true;
    try {
      await expect(writeZip(new File('out.zip'), [{ name: 'v.mov', uri }])).rejects.toThrow();
    } finally {
      memory[key] = false;
    }
  });

  it.each([true, false])('拒绝空源与长度变化，内存模式 %s', async fallback => {
    memory.failStream = fallback;
    const uri = 'file:///docs/vid.mp4';
    try {
      for (const size of [0, 5]) {
        seed(uri, new Uint8Array(size));
        await expect(writeZip(new File('out.zip'), [{ name: 'v.mov', uri, size: 8 }])).rejects.toThrow('大小变化');
      }
    } finally {
      memory.failStream = false;
    }
  });

  it('writableStream 不可用时退化为整包写入，产物仍然可解压', async () => {
    memory.failStream = true;
    try {
      const video = new Uint8Array(Array.from({ length: 64 }, (_, i) => i));
      seed('file:///docs/f.mp4', video);
      const out = new File('file:///docs/fallback.zip');
      await writeZip(out, [
        { name: '计划/' },
        { name: '计划/01_镜头/01_01.mp4', uri: 'file:///docs/f.mp4' },
      ]);

      const unzipped = unzipSync(readBack('file:///docs/fallback.zip'));
      expect(Array.from(unzipped['计划/01_镜头/01_01.mp4'] ?? [])).toEqual(Array.from(video));
      // 目录条目在退化路径里也要保留
      expect(Object.keys(unzipped)).toContain('计划/');
    } finally {
      memory.failStream = false;
    }
  });
});
