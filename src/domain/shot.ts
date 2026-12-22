import { summarizeScope } from './field';
import type { Clip, Db, Shot } from './types';

export interface ClipIdentity {
  id: string;
  referenceId: string;
  name: string;
  startMs: number;
  endMs: number;
}

/**
 * 参考镜头是否已经在该计划的镜头清单里。
 * 新镜头认 clipId；没有 clipId 的旧镜头认同一参考视频上的同名同区间。
 */
export function clipAlreadyInPlan(shots: Shot[], planId: string, clip: ClipIdentity): boolean {
  return shots.some((shot) => {
    if (shot.planId !== planId) return false;
    if (shot.clipId) return shot.clipId === clip.id;
    return (
      shot.referenceId === clip.referenceId &&
      shot.name === clip.name &&
      shot.startMs === clip.startMs &&
      shot.endMs === clip.endMs
    );
  });
}

/**
 * 参考镜头清单的封面：来源镜头区间的第一帧。
 * 新镜头认 clipId；没有 clipId 的旧镜头认同一参考视频上的同名同区间。
 */
export function shotCoverUri(clips: Clip[], shot: Shot): string | null {
  const clip = shot.clipId
    ? clips.find((item) => item.id === shot.clipId)
    : clips.find(
        (item) =>
          item.referenceId === shot.referenceId &&
          item.name === shot.name &&
          item.startMs === shot.startMs &&
          item.endMs === shot.endMs,
      );
  return clip?.thumbUri || null;
}

export function orderedShots(db: Db, planId: string, ids: string[]): Shot[] {
  const byId = new Map(db.shots.filter(s => s.planId === planId).map(s => [s.id, s]));
  return ids.flatMap(id => byId.get(id) ?? []);
}

export function planShots(db: Db, planId: string): Shot[] {
  return orderedShots(db, planId, db.plans.find(p => p.id === planId)?.editOrder ?? []);
}

export function shotMaterials(db: Db, shotId: string) {
  return db.materials.filter(m => m.shotId === shotId).sort((a,b) => b.takeNo - a.takeNo);
}

export function planStats(db: Db, planId: string) {
  const shots = planShots(db, planId);
  const shotIds = new Set(shots.map(s => s.id));
  const materials = [...db.materials.filter(m => shotIds.has(m.shotId)),
    ...(db.plans.find(p => p.id === planId)?.extras ?? [])];
  const scope = summarizeScope(db, shots);
  return {
    ...scope, shotCount: scope.target, shotDone: scope.approved,
    referenceCount: db.references.filter(r => r.planId === planId).length,
    materialCount: materials.length,
    totalBytes: materials.reduce((sum, m) => sum + m.sizeBytes, 0),
    totalDurationMs: materials.reduce((sum, m) => sum + m.durationMs, 0),
    completed: scope.target > 0 && !scope.remaining,
    shotIds: [...shotIds],
  };
}

export type PlanStats = ReturnType<typeof planStats>;
export function shotMaterialCount(db: Db, shotId: string): number {
  return db.materials.reduce((n, m) => m.shotId === shotId ? n+1 : n, 0);
}
