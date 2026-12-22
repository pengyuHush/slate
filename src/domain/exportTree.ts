import { sanitizeName } from './format';
import { effectivePreferred, statusOf } from './field';
import { planShots } from './shot';
import type { Availability, Db, ExtraTake, Material } from './types';

export type Scope = 'default' | 'all' | 'picks' | 'preferred';
export const includesExtras = (scope: Scope) => scope === 'default' || scope === 'all';
export const labels = { pending: '待筛选', backup: '备选', preferred: '首选', rejected: '淘汰' };
export const reasons = {
  missing: '原片缺失', corrupt: '原片损坏', unknown: '暂时无法读取',
  preferredMissing: '原首选缺失', preferredCorrupt: '原首选损坏',
};

export interface ExportFile {
  id: string;
  name: string;
  relativePath: string;
  reason?: keyof typeof reasons;
  uri: string;
  size: number;
  rating: Material['rating'];
  takeNo: number;
  modified?: number;
}

export interface ExportDir {
  // Keep the serialized shape of 0.2.5 shot directories.
  kind?: 'extra';
  id: string;
  dirName: string;
  shotNo: string;
  shotName: string;
  note: string;
  files: ExportFile[];
  missing: ExportFile[];
}

export interface Manifest {
  planId: string;
  scope: Scope;
  rootName: string;
  dirs: ExportDir[];
  fileCount: number;
  totalBytes: number;
  missingCount: number;
  counts: { unshot: number; removed: number; noPreferred: number; pendingReview: number; excluded: number; excludedExtras?: number };
  needsVerification: boolean;
}

export function takeLabel(dir: ExportDir, takeNo: number) {
  return (dir.kind === 'extra' ? '临时加拍 · 第 ' : dir.shotNo + ' 镜第 ') + String(takeNo).padStart(2, '0') + ' 条';
}

function safeName(name: string, fallback: string) {
  // 输出组件不能含类似 URI 转义的片段。仅调整导出名称，保留原始标题和普通百分号。
  const value = sanitizeName(name, fallback).replace(/[\u0000-\u001f]|[\ud800-\udbff]$/g, '')
    .replace(/%(?=[0-9a-f]{2})/gi, '％');
  if (!value || value === '.' || value === '..') throw new Error('请修改无效的目录名');
  return value;
}

export function buildManifest(
  db: Db,
  planId: string,
  scope: Scope,
  availability: (material: Material | ExtraTake) => { size: number; modified?: number; status?: Availability },
): Manifest {
  const plan = db.plans.find((p) => p.id === planId);
  if (!plan) throw new Error('计划不存在');
  const tree: Manifest = {
    planId, scope, rootName: safeName(plan.title, '拍摄计划'),
    dirs: [], fileCount: 0, totalBytes: 0, missingCount: 0, needsVerification: false,
    counts: { unshot: 0, removed: 0, noPreferred: 0, pendingReview: 0, excluded: 0 },
  };
  function append(dir: ExportDir, material: Material | ExtraTake, takes: Set<number>,
    selection?: { selected: boolean; historical: boolean; preferred: boolean; notes: string[] }) {
    const { id, uri } = material;
    const extra = 'extraNo' in material;
    const takeNo = extra ? material.extraNo : material.takeNo;
    const rating = extra ? 'pending' : material.rating;
    if (!Number.isSafeInteger(takeNo) || takeNo < 1 || takes.has(takeNo)) throw new Error(`${dir.dirName} 条次无效或重复`);
    takes.add(takeNo);
    const ext = uri.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? 'mp4';
    const name = `${extra ? '加拍' : labels[rating]}_第${String(takeNo).padStart(2, '0')}条.${ext}`;
    const { status, ...info } = availability(material);
    const file: ExportFile = { id, uri, takeNo, rating, name, relativePath: `${dir.dirName}/${name}`, ...info };
    const readable = Number.isSafeInteger(file.size) && file.size > 0;
    const state = status ?? (readable ? 'present' : 'missing');
    const lost = material.availability === 'missing' || material.availability === 'corrupt';
    if (status && (rating !== 'rejected' || selection?.historical) &&
      (state === 'present' ? lost : state !== material.availability)) tree.needsVerification = true;
    if (state === 'unknown' || (state === 'present' && !readable)) {
      tree.needsVerification = true;
      dir.missing.push({ ...file, reason: 'unknown' });
    } else if (state === 'present') {
      if (selection?.historical) {
        tree.counts.pendingReview++;
        selection.notes.push(`第 ${String(takeNo).padStart(2, '0')} 条 · 原首选待复核`);
      }
      if (selection && !selection.selected) return;
      dir.files.push(file);
      tree.fileCount++;
      tree.totalBytes += file.size;
    } else {
      file.reason = selection?.historical || selection?.preferred
        ? state === 'corrupt' ? 'preferredCorrupt' : 'preferredMissing'
        : state;
      dir.missing.push(file);
      tree.missingCount++;
    }
  }
  const groups = new Map<string, Material[]>();
  for (const material of db.materials) {
    const list = groups.get(material.shotId) ?? [];
    list.push(material);
    groups.set(material.shotId, list);
  }
  for (const [i, shot] of planShots(db, planId).entries()) {
    const prefix = String(i + 1).padStart(2, '0');
    const dirName = `${prefix}_${safeName(shot.name, '镜头' + prefix)}${shot.cancelled ? '_已取消' : ''}`;
    const materials = groups.get(shot.id) ?? [];
    const compact = !includesExtras(scope);
    const preferred = materials.find(m => effectivePreferred(shot, m));
    const notes: string[] = [];
    if (shot.retakeRequested && !shot.cancelled) notes.push('需补拍');
    if (!materials.length) {
      tree.counts[shot.lastTakeNo ? 'removed' : 'unshot']++;
      notes.push(shot.lastTakeNo ? '已移除' : '未拍');
    }
    if (compact && !preferred && statusOf(db, shot) === '已通过') {
      tree.counts.noPreferred++;
      notes.push('已通过 · 未选首选');
    }
    const dir: ExportDir = { id: shot.id, shotNo: prefix, shotName: shot.name, dirName, files: [], missing: [], note: '' };
    const takes = new Set<number>();
    for (const material of materials.sort((a, b) => a.takeNo - b.takeNo)) {
      const { rating } = material;
      const historical = !preferred && (material.ratingBeforeLoss === 'preferred' || rating === 'preferred');
      const selected = compact ? material === preferred || (scope === 'picks' && rating === 'backup' && !historical)
        : scope === 'all' || rating !== 'rejected';
      // An old first choice can still be missing after its rating was downgraded.
      if (!selected && !historical) continue;
      append(dir, material, takes, { selected, historical, preferred: preferred === material, notes });
    }
    const excluded = materials.length - dir.files.length - dir.missing.length;
    tree.counts.excluded += excluded;
    if (excluded) notes.push(excluded === materials.length ? '本次全部排除' : `已排除 ${excluded} 条`);
    dir.note = notes.join(' · ');
    tree.dirs.push(dir);
  }
  if (plan.extras?.length) {
    if (includesExtras(scope)) {
      const dir: ExportDir = { kind: 'extra', id: 'extras', shotNo: '', shotName: '临时加拍',
        dirName: '临时加拍', files: [], missing: [], note: '' };
      const takes = new Set<number>();
      for (const extra of [...plan.extras].sort((a, b) => a.extraNo - b.extraNo)) append(dir, extra, takes);
      tree.dirs.push(dir);
    } else {
      tree.counts.excludedExtras = plan.extras.length;
      tree.counts.excluded += plan.extras.length;
    }
  }
  return tree;
}
