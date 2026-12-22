import { File } from 'expo-file-system';
import { zipSync, Zip, ZipPassThrough } from 'fflate';
import { entryBytes, MAX_ENTRIES, MAX_PACKAGE, type ZipEntry } from '../domain/exportParts';

export type { ZipEntry };
export const MAX_IN_MEMORY_BYTES = 150 * 1024 * 1024;

export async function writeZip(
  outFile: File,
  entries: ZipEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (outFile.exists) throw new Error('导出文件已存在');
  const names = new Set<string>();
  let expected = 22;
  let videos = 0;
  let sourceBytes = 0;
  let canStream = typeof outFile.writableStream === 'function';
  const checked = entries.map(({ name, uri, size, data }) => {
    if (data !== undefined && (!(data instanceof Uint8Array) || !data.length || data.length !== size || uri !== undefined)) {
      throw new Error('内联文件长度或来源无效');
    }
    const directory = uri === undefined && data === undefined;
    if ((uri !== undefined && !uri) || (directory && size !== undefined)) throw new Error('无效的导出条目');
    const path = directory ? name.replace(/\/$/, '') : name;
    if (names.has(name) || directory !== name.endsWith('/') || path.split('/').some(s => !s || s === '.' || s === '..' || s.includes('\\'))) {
      throw new Error('无效或重复的导出路径');
    }
    names.add(name);
    const source = uri ? new File(uri) : null;
    const bytes = source?.size ?? data?.length ?? 0;
    if (source) {
      videos++;
      if (!source.exists || !Number.isSafeInteger(bytes) || bytes <= 0 || (size !== undefined && bytes !== size)) {
        throw new Error(`${name} 原片缺失或大小变化`);
      }
      canStream &&= typeof source.readableStream === 'function';
    }
    sourceBytes += bytes;
    expected += entryBytes(name, bytes);
    return { source, name, bytes, inline: data };
  });
  if (!videos || expected > MAX_PACKAGE || entries.length > MAX_ENTRIES) throw new Error('空包或超出普通 ZIP 限制');
  outFile.create({ intermediates: true, overwrite: false });
  let writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  if (canStream) {
    try {
      writer = outFile.writableStream().getWriter();
    } catch (error) {
      if (!(error instanceof Error && /unsupported|not implemented|not supported/i.test(error.message))) throw error;
    }
  }
  let done = 0;
  if (!writer) {
    if (sourceBytes > MAX_IN_MEMORY_BYTES) throw new Error('此设备不支持大包写入，请缩小分包或直传');
    const payload: Record<string, Uint8Array> = Object.create(null);
    for (const { source, name, bytes, inline } of checked) {
      const data = source ? await source.bytes() : inline ?? new Uint8Array(0);
      if (data.length !== bytes || (source && source.size !== bytes)) throw new Error(`${name} 读取不完整`);
      payload[name] = data;
      onProgress?.(++done, entries.length);
    }
    const zipped = zipSync(payload, { level: 0 });
    if (zipped.length > expected) throw new Error('超出预计大小');
    await outFile.write(zipped);
    if (outFile.size !== zipped.length) throw new Error('压缩包写入不完整');
    return;
  }
  const stream = writer;
  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else if (chunk?.length) chunks.push(chunk);
  });
  async function flush() {
    if (failure) throw failure;
    for (const chunk of chunks) await stream.write(chunk);
    chunks.length = 0;
  }
  try {
    for (const { source, name, bytes, inline } of checked) {
      const pass = new ZipPassThrough(name);
      zip.add(pass);
      if (source) {
        const reader = source.readableStream().getReader();
        let read = 0;
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            read += next.value.length;
            if (read > bytes) throw new Error(`${name} 大小变化`);
            pass.push(next.value, false);
            await flush();
          }
        } finally {
          await reader.cancel();
          reader.releaseLock();
        }
        if (read !== bytes || source.size !== bytes) throw new Error(`${name} 读取不完整`);
      }
      if (inline && inline.length !== bytes) throw new Error('内联文件长度变化');
      pass.push(inline ?? new Uint8Array(0), true);
      await flush();
      onProgress?.(++done, entries.length);
    }
    zip.end();
    await flush();
  } finally {
    await stream.close();
  }
  if (outFile.size !== expected) throw new Error('压缩包写入不完整');
}
