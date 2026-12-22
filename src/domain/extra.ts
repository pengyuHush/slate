import type { Db, ExtraTake, ImportOrigin, Material } from './types';

export type CaptureTarget =
  | { kind: 'shot'; planId: string; shotId: string }
  | { kind: 'extra'; planId: string };

export function ownerOf(db: Db, requestId: string) {
  const row = db.materials.find(m => m.requestId === requestId);
  if (row) {
    const planId = db.shots.find(s => s.id === row.shotId)?.planId;
    if (!planId) throw Error('找不到原片所属计划');
    const target: CaptureTarget = row.originExtraNo
      ? { kind: 'extra', planId } : { kind: 'shot', planId, shotId: row.shotId };
    return { target, row };
  }
  for (const plan of db.plans) {
    const extra = plan.extras?.find(e => e.requestId === requestId);
    if (extra) return { target: { kind: 'extra' as const, planId: plan.id }, row: extra };
  }
  return undefined;
}

export function sameTarget(a: CaptureTarget, b: CaptureTarget) {
  return a.planId === b.planId && a.kind === b.kind
    && (a.kind === 'extra' || (b.kind === 'shot' && a.shotId === b.shotId));
}

export function sameOrigin(a: ImportOrigin | undefined, b: ImportOrigin | undefined) {
  return a?.source === b?.source && a?.sourceUri === b?.sourceUri;
}

export function reserved(db: Db, requestId: string) {
  return db.pendingExtraCleanup?.some(m => m.requestId === requestId || m.id === requestId)
    || db.materials.some(m => m.id === requestId)
    || db.plans.some(p => p.extras?.some(m => m.id === requestId));
}

// Persist the identity in the same transaction as removal. Never store a deletion path.
export function queueExtraCleanup(db: Db, planId: string, row: ExtraTake | Material) {
  if ('shotId' in row && !row.originExtraNo) return;
  const ext = /\.([a-z0-9]{2,5})$/.exec(row.uri)?.[1];
  if (!ext || !row.importOrigin || row.importOrigin.source !== 'camera'
    || !row.uri.endsWith('/Slate/plans/' + planId + '/extras/' + row.requestId + '.' + ext))
    throw Error('无法核实加拍原片');
  (db.pendingExtraCleanup ??= []).push({
    planId, id: row.id, requestId: row.requestId, importOrigin: row.importOrigin, ext, sizeBytes: row.sizeBytes,
  });
}
