import { File } from 'expo-file-system';
import { MAX_PACKAGE, planParts, type Part } from '../domain/exportParts';
import { includesExtras, type Manifest, type Scope } from '../domain/exportTree';
import { newId } from '../domain/ids';
import { deleteQuietly, ensureDir, exportDir, publishStaged, readJson, ROOT } from './fs';
import { parseLocal, stringifyLocal } from './slatePaths';

export interface RecordItem {
  sharedName?: string;
  status: '待生成' | '已生成' | '已发起分享' | '已确认收到';
  bytes?: number;
  original?: boolean;
  released?: boolean;
  releasing?: boolean;
  retry?: number;
}

export interface Batch {
  format: 2;
  fileIds: string[][];
  id: string;
  tree: Manifest;
  budget: number;
  items: RecordItem[];
}

const scopes: Scope[] = ['default', 'all', 'picks', 'preferred'];
const batchId = /^b-[a-z0-9]+$/;
const drafts = new WeakSet<Batch>();
const queues = new Map<string, Promise<void>>();
export const changed = () => new Error('原片或清单已变化，请核对新预览');
const invalid = () => new Error('无法核对交付记录');

// Serialize read/modify/write per plan, including migration across all four scopes.
// Do not wait for the system share sheet to close while holding this queue.
export async function inDeliveryQueue<T>(planId: string, task: () => Promise<T>) {
  if (!/^[a-zA-Z0-9_-]+$/.test(planId)) throw invalid();
  const result = (queues.get(planId) ?? Promise.resolve()).then(task);
  const tail = result.then(() => {}, () => {});
  queues.set(planId, tail);
  try {
    return await result;
  } finally {
    if (queues.get(planId) === tail) queues.delete(planId);
  }
}

export function createBatch(tree: Manifest, budget = MAX_PACKAGE): Batch {
  const parts = planParts(tree, budget);
  const batch: Batch = {
    format: 2, fileIds: parts.map(p => p.files.map(f => f.id)),
    id: newId('b'), tree, budget,
    items: parts.map(() => ({ status: '待生成' })),
  };
  drafts.add(batch);
  return batch;
}

export function outputName(batch: Pick<Batch, 'id' | 'tree' | 'items'>, part: Part, i: number) {
  const seq = String(i + 1).padStart(2, '0') + '-of-' + String(batch.items.length).padStart(2, '0');
  const retry = batch.items[i]?.retry;
  const suffix = `_${batch.id}_${seq}${retry && Number.isSafeInteger(retry) ? '-r' + retry : ''}`;
  if (part.kind === 'zip') return batch.tree.rootName + suffix + '.zip';
  const file = part.files[0];
  const dir = batch.tree.dirs.find(d => d.files.some(f => f.id === file.id))!;
  return dir.dirName.split('_')[0] + suffix + '_' + file.name;
}

function safeSegment(name: string) {
  return typeof name === 'string' && !!name && name !== '.' && name !== '..' &&
    !/[/\\:*?"<>|\u0000-\u001f]|%[0-9a-f]{2}/i.test(name);
}

export function output(batch: Batch, part: Part, i: number) {
  const dir = exportDir(batch.tree.planId);
  const name = outputName(batch, part, i);
  if (!safeSegment(name)) throw invalid();
  const file = new File(dir, name);
  // Expo URI-encodes path components. The web filesystem keeps plain text.
  const expected = dir.uri.replace(/\/$/, '') + '/' + name;
  if (file.uri !== expected && decodeURIComponent(file.uri) !== decodeURIComponent(dir.uri).replace(/\/$/, '') + '/' + name) {
    throw invalid();
  }
  return file;
}

export function originalName(uri: string) {
  const basename = uri.split(/[?#]/)[0].split('/').pop();
  if (!basename) throw new Error('无法识别原片文件名');
  return decodeURIComponent(basename);
}

function validItem(batch: Batch, part: Part, i: number) {
  const item = batch.items[i];
  if (!item || (item.retry !== undefined && (!Number.isSafeInteger(item.retry) || item.retry < 0))) return false;
  for (const flag of [item.released, item.releasing, item.original]) {
    if (flag !== undefined && typeof flag !== 'boolean') return false;
  }
  if ((item.released || item.releasing) &&
      (item.original || item.status !== '已确认收到' || (item.released && item.releasing))) return false;
  if (item.status === '待生成') return !item.original && item.sharedName === undefined && item.bytes === undefined;
  if (!['已生成', '已发起分享', '已确认收到'].includes(item.status)) return false;
  if (item.original) return part.kind === 'original' && item.bytes === undefined &&
    item.sharedName === originalName(part.files[0].uri);
  if (item.sharedName !== outputName(batch, part, i)) return false;
  // zipSync omits the streaming descriptor on each entry.
  return item.bytes === part.bytes || (part.kind === 'zip' && item.bytes === part.bytes - 16 * part.entries.length);
}

// Check each batch against its own manifest. Never use today's tree to infer an old filename.
function valid(batch: Batch, planId: string, scope: Scope, id: string) {
  const { tree, items, budget } = batch;
  if (batch.format !== 2 || typeof id !== 'string' || !batchId.test(id) || batch.id !== id ||
    tree.planId !== planId || tree.scope !== scope || !scopes.includes(scope) || tree.needsVerification !== false ||
    !safeSegment(tree.rootName) || !Number.isSafeInteger(budget) || budget < 0 || budget > MAX_PACKAGE ||
    !Array.isArray(items) || !items.length || !Array.isArray(tree.dirs)) return false;
  const ids = new Set<string>();
  let total = 0;
  let count = 0;
  for (const [index, dir] of tree.dirs.entries()) {
    if (!safeSegment(dir.dirName) || !Array.isArray(dir.files) || !Array.isArray(dir.missing)) return false;
    if (dir.kind === 'extra') {
      if (!includesExtras(scope) || index !== tree.dirs.length - 1 || dir.shotNo !== '' ||
        dir.dirName !== '临时加拍' || dir.shotName !== '临时加拍') return false;
    } else if (dir.shotNo !== String(index + 1).padStart(2, '0') || !dir.dirName.startsWith(dir.shotNo + '_')) return false;
    for (const file of [...dir.files, ...dir.missing]) {
      if (typeof file.id !== 'string' || !file.id || ids.has(file.id) || !file.uri ||
        !safeSegment(file.name) || file.relativePath !== dir.dirName + '/' + file.name ||
        !Number.isSafeInteger(file.takeNo) || file.takeNo < 1) return false;
      ids.add(file.id);
      const source = decodeURIComponent(new File(file.uri).uri).replace(/\\/g, '/');
      if (/(?:^|\/)(?:\.\.?|exports)(?:\/|$)|%[0-9a-f]{2}/i.test(source)) return false;
    }
    for (const file of dir.files) {
      if (!Number.isSafeInteger(file.size) || file.size <= 0) return false;
      total += file.size;
      count++;
    }
  }
  if (tree.fileCount !== count || ids.size - count !== tree.missingCount || total !== tree.totalBytes) return false;
  const parts = planParts(tree, budget);
  return items.length === parts.length &&
    JSON.stringify(batch.fileIds) === JSON.stringify(parts.map(p => p.files.map(f => f.id))) &&
    parts.every((p, i) => validItem(batch, p, i));
}

function snapshot(planId: string, id: string) {
  if (!batchId.test(id)) throw invalid();
  return new File(exportDir(planId), 'delivery-batch-' + id + '.json');
}

function previous(file: File) {
  return new File(file.uri.replace(/\/([^/]+)$/, '/.prev-$1'));
}

function published(file: File) {
  return file.exists ? file : previous(file);
}

async function readBatch(file: File, planId: string, scope?: Scope, id?: string) {
  file = published(file);
  if (!file.exists) return null;
  const text = await file.text();
  try {
    const batch = parseLocal<Batch>(text, ROOT.uri);
    return valid(batch, planId, scope ?? batch.tree.scope, id ?? batch.id) ? batch : null;
  } catch {
    return null;
  }
}

async function write(planId: string, target: File, data: Batch | { id: string }) {
  const tmp = new File(ensureDir(exportDir(planId)), newId('record'));
  try {
    tmp.create();
    await tmp.write(stringifyLocal(data, ROOT.uri));
    publishStaged(tmp, target, previous(target));
  } catch (error) {
    // 移动成功后原生模块可能改变 tmp.uri，不可据此清理正式文件。
    if (tmp.uri !== target.uri) deleteQuietly(tmp);
    throw error;
  }
}

export function saveSnapshot(batch: Batch) {
  return write(batch.tree.planId, snapshot(batch.tree.planId, batch.id), batch);
}

function pointer(planId: string, scope: Scope) {
  if (!scopes.includes(scope)) throw invalid();
  return new File(exportDir(planId), 'delivery-current-' + scope + '.json');
}

async function migrate(planId: string, scope: Scope) {
  const target = pointer(planId, scope);
  const source = new File(exportDir(planId), 'delivery-v2-' + scope + '.json');
  const old = await readBatch(source, planId, scope);
  if (!old) return;
  const file = snapshot(planId, old.id);
  if (!published(file).exists) await saveSnapshot(old);
  if (!published(target).exists) await write(planId, target, { id: old.id });
}

async function currentId(planId: string, scope: Scope) {
  const ref = await readJson<{ id: string }>(published(pointer(planId, scope)));
  return ref && typeof ref.id === 'string' && batchId.test(ref.id) ? ref.id : null;
}

// 电脑是否收到由用户确认，不能从本机是否还有副本推断。
export function sharedCopyUnavailable(batch: Batch, part: Part, i: number) {
  const item = batch.items[i];
  if (item.status !== '已发起分享' || item.original) return false;
  try {
    const file = output(batch, part, i);
    return !file.exists || file.size !== item.bytes;
  } catch { return true; }
}

function resumable(saved: Batch): Batch {
  const items = planParts(saved.tree, saved.budget).map((part, i): RecordItem => {
    const item = saved.items[i];
    if (item.original || item.status === '已确认收到' || item.status === '已发起分享') return item;
    const file = output(saved, part, i);
    if (file.exists && item.status !== '待生成' && file.size === item.bytes) return item;
    if (!file.exists && item.status === '待生成') return item;
    return { status: '待生成', retry: (item.retry ?? 0) + (file.exists ? 1 : 0) };
  });
  return { ...saved, items };
}

export function restoreBatch(tree: Manifest) {
  const { planId, scope } = tree;
  return inDeliveryQueue(planId, async () => {
    await migrate(planId, scope);
    const id = await currentId(planId, scope);
    const saved = id && await readBatch(snapshot(planId, id), planId, scope, id);
    return saved && JSON.stringify(saved.tree) === JSON.stringify(tree) ? resumable(saved) : createBatch(tree);
  });
}

export async function readSaved(batch: Batch) {
  const { planId, scope } = batch.tree;
  const saved = await readBatch(snapshot(planId, batch.id), planId, scope, batch.id);
  if (!saved || saved.budget !== batch.budget || JSON.stringify(saved.tree) !== JSON.stringify(batch.tree) ||
    JSON.stringify(saved.fileIds) !== JSON.stringify(batch.fileIds)) throw invalid();
  return saved;
}

export async function requireCurrent(batch: Batch, activate = false) {
  const { planId, scope } = batch.tree;
  if (activate && drafts.has(batch)) {
    if (!valid(batch, planId, scope, batch.id) || batch.items.some(item => item.status !== '待生成')) throw invalid();
    await migrate(planId, scope);
    if (published(snapshot(planId, batch.id)).exists) throw changed();
    await saveSnapshot(batch);
    await write(planId, pointer(planId, scope), { id: batch.id });
    drafts.delete(batch);
    return;
  }
  if (await currentId(planId, scope) !== batch.id) throw changed();
  const saved = await readSaved(batch);
  if (JSON.stringify(resumable(saved)) !== JSON.stringify(batch)) throw changed();
}

export function needsReceiptOrRelease(item: RecordItem) {
  return item.status === '已发起分享' || (item.status === '已确认收到' && !item.original && !item.released);
}

export function listDeliveryHistory(planId: string) {
  return inDeliveryQueue(planId, async () => {
    for (const scope of scopes) await migrate(planId, scope);
    const dir = exportDir(planId);
    const batches: Batch[] = [];
    if (!dir.exists) return batches;
    const seen = new Set<string>();
    for (const file of dir.list()) {
      const id = file.uri.match(/\/(?:\.prev-)?delivery-batch-(b-[a-z0-9]+)\.json$/)?.[1];
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const batch = await readBatch(snapshot(planId, id), planId, undefined, id);
      if (batch?.items.some(needsReceiptOrRelease)) batches.push(batch);
    }
    return batches.sort((a, b) => b.id.localeCompare(a.id));
  });
}
