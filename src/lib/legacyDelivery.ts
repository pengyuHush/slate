import { File } from 'expo-file-system';
import { legacyParts, MAX_PACKAGE } from '../domain/exportParts';
import { outputName, type Batch } from './export';
import { exportDir, readJson } from './fs';

const scopes = ['default', 'all'] as const;
type OldScope = typeof scopes[number];
type OldRecord = Omit<Batch, 'format' | 'fileIds'> & { format?: never };

export interface LegacyCopy {
  planId: string;
  scope: OldScope;
  batchId: string;
  index: number;
  name: string;
  bytes: number;
}

function safeSegment(name: string) {
  return typeof name === 'string' && !!name && name !== '.' && name !== '..' &&
    !/[/\\:*?"<>|#\u0000-\u001f]|%[0-9a-f]{2}/i.test(name);
}

function identify(planId: string, scope: OldScope, record: OldRecord): LegacyCopy[] {
  const { id, items, tree, budget } = record;
  if (record.format !== undefined || typeof id !== 'string' || !/^b-[a-z0-9]+$/.test(id) ||
    tree.planId !== planId || tree.scope !== scope || !safeSegment(tree.rootName) ||
    !Number.isSafeInteger(budget) || budget < 0 || budget > MAX_PACKAGE || !Array.isArray(items)) return [];
  const folder = exportDir(planId);
  const prefix = decodeURIComponent(folder.uri).replace(/\/$/, '') + '/';
  const ids = new Set<string>();
  let total = 0;
  for (const [index, dir] of tree.dirs.entries()) {
    if (!safeSegment(dir.dirName) || !dir.dirName.startsWith(String(index + 1).padStart(2, '0') + '_')) return [];
    for (const file of [...dir.files, ...dir.missing]) {
      if (!file.id || ids.has(file.id) || !file.uri || !safeSegment(file.name)) return [];
      ids.add(file.id);
      // Originals never live under exports. Reject aliases and ambiguous paths too.
      const source = decodeURIComponent(new File(file.uri).uri).replace(/\\/g, '/');
      if (source.split('/').includes('..') || source.toLowerCase().startsWith(prefix.toLowerCase())) return [];
    }
    for (const file of dir.files) {
      if (!Number.isSafeInteger(file.size) || file.size <= 0) return [];
      total += file.size;
    }
  }
  if (tree.fileCount + tree.missingCount !== ids.size || total !== tree.totalBytes) return [];
  const parts = legacyParts(tree, budget);
  if (parts.length !== items.length) return [];
  const copies: LegacyCopy[] = [];
  for (const [index, part] of parts.entries()) {
    const item = items[index];
    if (!item || item.status !== '已确认收到' || item.original || item.released ||
      (item.retry !== undefined && (!Number.isSafeInteger(item.retry) || item.retry < 0))) continue;
    const bytes = item.bytes;
    if (!bytes || !Number.isSafeInteger(bytes) || bytes < 1) continue;
    // zipSync omits the 16-byte streaming descriptor per entry.
    if (bytes !== part.bytes && !(part.kind === 'zip' && bytes === part.bytes - 16 * part.entries.length)) continue;
    const name = outputName(record, part, index);
    if (!safeSegment(name)) continue;
    const target = new File(folder, name);
    const path = decodeURIComponent(target.uri);
    if (path !== prefix + name) continue;
    copies.push({ planId, scope, batchId: id, name, index, bytes });
  }
  return copies;
}

async function load(planId: string, scope: OldScope) {
  if (!/^[a-zA-Z0-9_-]+$/.test(planId) || !scopes.includes(scope)) throw new Error('无效的交付记录');
  const file = new File(exportDir(planId), 'delivery-' + scope + '.json');
  const record = await readJson<OldRecord>(file);
  try {
    return { hasRecords: file.exists, copies: record ? identify(planId, scope, record) : [] };
  } catch {
    // A damaged 0.2.4 record must not authorize deletion or hide the other scope.
    return { hasRecords: true, copies: [] };
  }
}

export async function listLegacyCopies(planId: string) {
  const records = await Promise.all(scopes.map(scope => load(planId, scope)));
  const copies = records.flatMap(record => record.copies).filter(copy => {
    const file = new File(exportDir(planId), copy.name);
    return file.exists && file.size === copy.bytes;
  });
  return { hasRecords: records.some(record => record.hasRecords), copies };
}

export async function releaseLegacyCopy(copy: LegacyCopy) {
  const record = await load(copy.planId, copy.scope);
  const match = record.copies.find(item => item.batchId === copy.batchId && item.index === copy.index &&
    item.name === copy.name && item.bytes === copy.bytes);
  if (!match) throw new Error('无法核对旧版交付记录');
  const target = new File(exportDir(match.planId), match.name);
  if (!target.exists) return;
  if (target.size !== match.bytes) throw new Error('旧版副本大小发生变化');
  target.delete();
  if (target.exists) throw new Error('释放失败，请重试');
}
