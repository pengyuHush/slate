import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { planParts } from '../domain/exportParts';
import { buildManifest, type Manifest, type Scope } from '../domain/exportTree';
import { batchCsv } from '../domain/exportCsv';
import { newId } from '../domain/ids';
import type { Db } from '../domain/types';
import { availableBytes, deleteQuietly, exportDir } from './fs';
import { writeZip } from './zip';
import { inspectMedia } from './exportMedia';
import {
  changed, inDeliveryQueue, originalName, output, outputName, readSaved, requireCurrent, saveSnapshot, sharedCopyUnavailable,
  type Batch, type RecordItem,
} from './deliveryHistory';

export { createBatch, listDeliveryHistory, outputName, restoreBatch, type Batch, type RecordItem } from './deliveryHistory';
export const RESERVE = 100 * 1024 ** 2;

export function inspect(db: Db, planId: string, scope: Scope): Manifest {
  return buildManifest(db, planId, scope, inspectMedia);
}

export type Action = 'share' | 'receive' | 'release';

function checkPreview(batch: Batch, current: () => Manifest) {
  if (batch.tree.needsVerification) throw new Error('请先核实原片');
  if (JSON.stringify(batch.tree) !== JSON.stringify(current())) throw changed();
}

async function update(batch: Batch, index: number, item: RecordItem) {
  const next = { ...batch, items: [...batch.items] };
  next.items[index] = item;
  await saveSnapshot(next);
  return next;
}

// Only the persisted batch and the exact retry the user saw may authorize receipt or deletion.
async function finishItem(batch: Batch, index: number, action: 'receive' | 'release') {
  const saved = await readSaved(batch);
  const item = saved.items[index];
  const expected = batch.items[index];
  if (!item || !expected || item.retry !== expected.retry || item.sharedName !== expected.sharedName ||
    item.original !== expected.original || item.bytes !== expected.bytes) throw changed();
  if (action === 'receive') {
    if (item.status !== '已发起分享') throw new Error('请先分享');
    return update(saved, index, { ...item, status: '已确认收到' });
  }
  if (item.status !== '已确认收到' || item.original) throw new Error('请先确认收到导出副本');
  if (item.released) return saved;
  const part = planParts(saved.tree, saved.budget)[index];
  const target = output(saved, part, index);
  const exists = () => {
    const info = typeof target.info === 'function' ? target.info() : target;
    if (info.exists && info.size !== item.bytes) throw new Error('导出副本已变化');
    return info.exists;
  };
  if (!item.releasing) {
    if (!exists()) throw new Error('无法核对导出副本');
    // A crash after deletion may only complete this specific, previously verified release.
    await update(saved, index, { ...item, releasing: true });
  }
  if (exists()) target.delete();
  if (exists()) throw new Error('释放失败，请重试');
  return update(saved, index, { ...item, releasing: undefined, released: true });
}

async function startShare(
  batch: Batch, index: number, current: () => Manifest,
  onProgress?: (done: number, total: number) => void,
) {
  checkPreview(batch, current);
  const part = planParts(batch.tree, batch.budget)[index];
  const item = batch.items[index];
  if (!part || !item || item.status === '已确认收到') throw new Error('请选择有效的交付项');
  const direct = part.kind === 'original';
  const source = part.files[0];
  const free = availableBytes();
  const insufficient = !Number.isFinite(free) || free < part.bytes + RESERVE;
  if (item.status === '待生成' && insufficient && !direct) {
    throw new Error('空间不足，请释放已收到的临时包、缩小分包或直传');
  }
  await requireCurrent(batch, true);
  checkPreview(batch, current);
  const target = output(batch, part, index);
  let next = batch;
  if (item.status === '待生成') {
    if (direct && insufficient) {
      next = await update(batch, index, { status: '已生成', original: true, sharedName: originalName(source.uri), retry: item.retry });
    } else {
      const tmp = new File(exportDir(batch.tree.planId), newId('partial'));
      try {
        if (direct) await new File(source.uri).copy(tmp);
        else await writeZip(tmp, part.entries, onProgress);
        checkPreview(batch, current);
        if (direct && tmp.size !== source.size) throw new Error('原片复制不完整');
        if (target.exists) throw new Error('已有同名文件，请重新创建批次');
        await tmp.move(target, { overwrite: false });
      } catch (error) {
        deleteQuietly(tmp);
        throw error;
      }
      next = await update(batch, index, { status: '已生成', bytes: target.size, sharedName: outputName(batch, part, index), retry: item.retry });
    }
  }
  if (!await Sharing.isAvailableAsync()) throw new Error('本设备不支持系统分享');
  await requireCurrent(next);
  checkPreview(next, current);
  const ready = next.items[index];
  if (sharedCopyUnavailable(next, part, index)) throw Error('本机副本已变化，请新建批次补发');
  const sharing = Sharing.shareAsync(ready.original ? source.uri : target.uri, direct
    ? { dialogTitle: ready.sharedName }
    : { mimeType: 'application/zip', dialogTitle: '导出拍摄素材', UTI: 'public.zip-archive' });
  return { next, sharing };
}

export async function deliver(
  batch: Batch, index: number, action: Action, current: () => Manifest,
  onProgress?: (done: number, total: number) => void,
): Promise<Batch> {
  const { planId } = batch.tree;
  if (action !== 'share') return inDeliveryQueue(planId, () => finishItem(batch, index, action));
  const { next, sharing } = await inDeliveryQueue(planId, () => startShare(batch, index, current, onProgress));
  await sharing;
  return inDeliveryQueue(planId, async () => {
    const saved = await readSaved(next);
    const item = saved.items[index];
    // A delayed share result cannot undo another receipt, a retry or a release.
    if (item.status !== '已生成' || item.retry !== next.items[index].retry ||
        item.sharedName !== next.items[index].sharedName) return saved;
    return update(saved, index, { ...item, status: '已发起分享' });
  });
}

function changedCopy(batch: Batch) {
  return planParts(batch.tree, batch.budget).some((part,i) => sharedCopyUnavailable(batch,part,i));
}

export function canShareCsv(batch: Batch) {
  return !batch.tree.needsVerification && batch.items.length > 0 &&
    batch.items.every(item => item.status !== '待生成' && !!item.sharedName) && !changedCopy(batch);
}

export async function shareBatchCsv(batch: Batch, current: () => Manifest): Promise<void> {
  if (!canShareCsv(batch)) throw changedCopy(batch) ? changed() : new Error('请先确定全部分享文件名');
  if (!await Sharing.isAvailableAsync()) throw new Error('本设备不支持系统分享');
  let file: File | undefined;
  try {
    const { sharing } = await inDeliveryQueue(batch.tree.planId, async () => {
      await requireCurrent(batch);
      checkPreview(batch, current);
      const parts = planParts(batch.tree, batch.budget);
      const data = batchCsv(batch.tree.dirs, parts, batch.items.map(item => item.sharedName!));
      // The receiving app may still need the file after Android returns from sharing.
      file = new File(Paths.cache, '整批清单_' + batch.id + '_' + newId('csv') + '.csv');
      file.create({ overwrite: false });
      await file.write(data);
      if (file.size !== data.length) throw new Error('清单写入不完整');
      await requireCurrent(batch);
      checkPreview(batch, current);
      if (changedCopy(batch)) throw changed();
      return { sharing: Sharing.shareAsync(file.uri, {
        mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: '分享整批清单',
      }) };
    });
    await sharing;
  } catch (error) {
    if (file) deleteQuietly(file);
    throw error;
  }
}
