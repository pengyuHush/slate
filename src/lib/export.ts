import * as Sharing from 'expo-sharing';
import { File } from 'expo-file-system';
import { buildExportTree } from '../domain/exportTree';
import { sanitizeName } from '../domain/format';
import type { Db } from '../domain/types';
import { availableBytes, ensureDir, exportDir } from './fs';
import { writeZip, type ZipEntry } from './zip';

export interface ExportResult {
  zipUri: string;
  bytes: number;
  fileCount: number;
}

export class ExportSpaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportSpaceError';
  }
}

const RESERVE_BYTES = 100 * 1024 * 1024;

/** 导出前粗检磁盘空间，避免写到一半失败留下半成品 */
export function assertSpace(totalBytes: number): void {
  const free = availableBytes();
  if (Number.isFinite(free) && free < totalBytes + RESERVE_BYTES) {
    throw new ExportSpaceError('设备可用空间不足，请先清理后重试');
  }
}

export function zipEntriesOf(db: Db, planId: string): ZipEntry[] {
  const tree = buildExportTree(db, planId);
  const entries: ZipEntry[] = [{ name: `${tree.rootName}/` }];
  for (const dir of tree.dirs) {
    entries.push({ name: `${tree.rootName}/${dir.dirName}/` });
    for (const file of dir.files) {
      entries.push({ name: `${tree.rootName}/${dir.dirName}/${file.name}`, uri: file.uri });
    }
  }
  return entries;
}

export async function exportPlanToZip(
  db: Db,
  planId: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ExportResult> {
  const tree = buildExportTree(db, planId);
  assertSpace(tree.totalBytes);

  const dir = ensureDir(exportDir(planId));
  const stamp = new Date();
  const stampText = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}-${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}`;
  const fileName = `${sanitizeName(tree.rootName)}-${stampText}.zip`;
  const outFile = new File(dir, fileName);

  const entries = zipEntriesOf(db, planId);
  try {
    await writeZip(outFile, entries, onProgress);
  } catch (error) {
    try {
      if (outFile.exists) outFile.delete();
    } catch {
      // 半成品清理失败不覆盖原始错误
    }
    throw error;
  }

  const bytes = outFile.size;
  return { zipUri: outFile.uri, bytes, fileCount: tree.fileCount };
}

export async function shareZip(zipUri: string): Promise<boolean> {
  const available = await Sharing.isAvailableAsync();
  if (!available) return false;
  await Sharing.shareAsync(zipUri, {
    mimeType: 'application/zip',
    dialogTitle: '导出拍摄素材',
    UTI: 'public.zip-archive',
  });
  return true;
}
