import { strToU8 } from 'fflate';
import { csvHeader, packageRow } from './exportCsv';
import type { ExportFile, Manifest } from './exportTree';

export const MAX_PACKAGE = 3 * 1024 ** 3;
export const MAX_ENTRIES = 65534; // 0xffff is reserved for ZIP64
export type ZipEntry = { name: string } & (
  | { uri?: never; data?: never; size?: never }
  | { uri: string; data?: never; size?: number }
  | { data: Uint8Array; size: number; uri?: never }
);
export interface Part {
  kind: 'zip' | 'original';
  entries: ZipEntry[];
  files: ExportFile[];
  bytes: number;
}

// fflate ZipPassThrough uses a signed data descriptor even for directories.
export function entryBytes(name: string, size = 0): number {
  const length = strToU8(name).length;
  if (length > 65535) throw new Error('导出路径过长');
  return 30 + 16 + 46 + length * 2 + size;
}

export function planParts(tree: Manifest, budget = MAX_PACKAGE, maxEntries = MAX_ENTRIES): Part[] {
  return split(tree, budget, maxEntries, true);
}

// Only for locating read-only 0.2.4 records. No inline entries in that format.
export function legacyParts(tree: Manifest, budget: number) {
  return split(tree, budget, MAX_ENTRIES, false);
}

function split(tree: Manifest, budget: number, maxEntries: number, csv: boolean): Part[] {
  const limit = Math.min(MAX_PACKAGE, budget);
  const count = Math.min(MAX_ENTRIES, maxEntries);
  const parts: Part[] = [];
  const root = tree.rootName + '/';
  const info = root + '00_拍摄说明/';
  const path = info + '清单.csv';
  const base = csv ? entryBytes(info) + entryBytes(path, csvHeader.length) : 0;
  let rows: Uint8Array[] = [];
  const start = (): Part => ({
    kind: 'zip', entries: [{ name: root }], files: [], bytes: 22 + entryBytes(root) + base,
  });
  let current = start();
  let lastDir = '';
  function finish() {
    if (!current.files.length) return;
    if (csv) {
      const data = new Uint8Array(rows.reduce((n, row) => n + row.length, csvHeader.length));
      data.set(csvHeader);
      let offset = csvHeader.length;
      for (const row of rows) {
        data.set(row, offset);
        offset += row.length;
      }
      current.entries.push({ name: info }, { name: path, data, size: data.length });
      rows = [];
    }
    parts.push(current);
    current = start();
    lastDir = '';
  }
  function fits(bytes: number, n: number) {
    return current.entries.length + (csv ? 2 : 0) + n <= count && current.bytes + bytes <= limit;
  }

  for (const dir of tree.dirs) {
    const folder = root + dir.dirName + '/';
    const overhead = entryBytes(folder);
    for (const file of dir.files) {
      const name = folder + file.name;
      const row = csv ? packageRow(dir, file) : null;
      const bytes = entryBytes(name, file.size) + (row?.length ?? 0);
      if (!fits(bytes + (lastDir === folder ? 0 : overhead), lastDir === folder ? 1 : 2)) finish();
      if (!lastDir && !fits(overhead + bytes, 2)) {
        parts.push({ kind: 'original', files: [file], entries: [], bytes: file.size });
        continue;
      }
      if (lastDir !== folder) {
        current.entries.push({ name: folder });
        current.bytes += overhead;
        lastDir = folder;
      }
      if (row) rows.push(row);
      current.files.push(file);
      current.entries.push({ name, uri: file.uri, size: file.size });
      current.bytes += bytes;
    }
  }
  finish();
  // Empty folders are optional. They must never push a video out of its package.
  let index = 0;
  for (const dir of tree.dirs) {
    if (dir.files.length) continue;
    const name = root + dir.dirName + '/';
    const bytes = entryBytes(name);
    while (index < parts.length) {
      const part = parts[index];
      if (part.kind === 'zip' && part.entries.length < count && part.bytes + bytes <= limit) {
        part.entries.push({ name });
        part.bytes += bytes;
        break;
      }
      index++;
    }
  }
  return parts;
}
