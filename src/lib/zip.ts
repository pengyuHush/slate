import { File } from 'expo-file-system';
import { zipSync, Zip, ZipPassThrough } from 'fflate';

export interface ZipEntry {
  /** zip 内路径，用 `/` 分隔 */
  name: string;
  /** 源文件 uri；为空表示目录占位 */
  uri?: string;
}

/** 退化路径的内存上限：超过就不走整包写入，避免把手机内存打爆 */
export const MAX_IN_MEMORY_BYTES = 150 * 1024 * 1024;

/**
 * 流式 ZIP（store 模式）：视频本身已压缩，不再 deflate，避免 CPU 与内存峰值。
 * 每块读出后立刻喂给 fflate，再把 fflate 产出的 chunk 写入文件流，
 * 内存峰值 ≈ 单个 chunk（design.md 2.4）。
 *
 * 兜底：某些平台/版本上 `File.writableStream()` 不可用或中途失败时，
 * 若素材总量不超过 MAX_IN_MEMORY_BYTES，就退化为整包一次写入，
 * 保证「导出」这个核心动作不会因为流式实现差异直接失败。
 */
export async function writeZip(
  outFile: File,
  entries: ZipEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  try {
    await writeZipStreaming(outFile, entries, onProgress);
  } catch (error) {
    const totalBytes = totalSourceBytes(entries);
    if (totalBytes > MAX_IN_MEMORY_BYTES) throw error;
    await writeZipInMemory(outFile, entries, onProgress);
  }
}

function totalSourceBytes(entries: ZipEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    if (!entry.uri) continue;
    try {
      const source = new File(entry.uri);
      total += source.exists ? source.size : 0;
    } catch {
      // 读不到大小就当作 0，宁可尝试内存路径
    }
  }
  return total;
}

async function writeZipStreaming(
  outFile: File,
  entries: ZipEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  if (outFile.exists) outFile.delete();
  outFile.create({ intermediates: true, overwrite: true });

  const writer = outFile.writableStream().getWriter();
  const pendingChunks: Uint8Array[] = [];
  let failure: Error | null = null;

  const zip = new Zip((err, chunk) => {
    if (err) {
      failure = err instanceof Error ? err : new Error(String(err));
      return;
    }
    if (chunk && chunk.length) pendingChunks.push(chunk);
  });

  const flush = async () => {
    while (pendingChunks.length) {
      const chunk = pendingChunks.shift();
      if (chunk) await writer.write(chunk);
    }
    if (failure) throw failure;
  };

  let done = 0;
  try {
    for (const entry of entries) {
      const passThrough = new ZipPassThrough(entry.name);
      zip.add(passThrough);

      if (!entry.uri) {
        passThrough.push(new Uint8Array(0), true);
        await flush();
      } else {
        const source = new File(entry.uri);
        if (!source.exists) {
          // 源文件丢失时写一个 0 字节条目，保证目录结构完整，不整体失败
          passThrough.push(new Uint8Array(0), true);
          await flush();
        } else {
          const reader = source.readableStream().getReader();
          for (;;) {
            const { done: finished, value } = await reader.read();
            if (finished) break;
            if (value && value.length) {
              passThrough.push(value, false);
              await flush();
            }
          }
          passThrough.push(new Uint8Array(0), true);
          await flush();
        }
      }
      done += 1;
      onProgress?.(done, entries.length);
    }
    zip.end();
    await flush();
  } finally {
    try {
      await writer.close();
    } catch {
      // 关闭失败说明写入已中断，交给上层清理半成品
    }
  }
}

async function writeZipInMemory(
  outFile: File,
  entries: ZipEntry[],
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const payload: Record<string, Uint8Array> = {};
  let done = 0;
  for (const entry of entries) {
    if (!entry.uri) {
      payload[entry.name] = new Uint8Array(0);
    } else {
      const source = new File(entry.uri);
      payload[entry.name] = source.exists ? await source.bytes() : new Uint8Array(0);
    }
    done += 1;
    onProgress?.(done, entries.length);
  }

  const zipped = zipSync(payload, { level: 0 });
  if (outFile.exists) outFile.delete();
  outFile.create({ intermediates: true, overwrite: true });
  await outFile.write(zipped);
}
