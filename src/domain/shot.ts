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

/** 下一个镜头序号：max(index)+1，删除后不复用（不变量 1） */
export function nextShotIndex(shots: Shot[], planId: string): number {
  const own = shots.filter((s) => s.planId === planId);
  if (!own.length) return 1;
  return own.reduce((max, s) => (s.index > max ? s.index : max), 0) + 1;
}

export interface PlanStats {
  shotCount: number;
  shotDone: number;
  referenceCount: number;
  materialCount: number;
  favoriteCount: number;
  totalBytes: number;
  totalDurationMs: number;
  completed: boolean;
  shotIds: string[];
}

export function planShots(db: Db, planId: string): Shot[] {
  return db.shots.filter((s) => s.planId === planId).sort((a, b) => a.index - b.index);
}

export function shotMaterials(db: Db, shotId: string) {
  return db.materials
    .filter((m) => m.shotId === shotId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function planStats(db: Db, planId: string): PlanStats {
  const shots = planShots(db, planId);
  const shotIds = new Set(shots.map((s) => s.id));
  const materials = db.materials.filter((m) => shotIds.has(m.shotId));
  const references = db.references.filter((r) => r.planId === planId);
  const shotDone = shots.filter((s) => materials.some((m) => m.shotId === s.id)).length;
  return {
    shotCount: shots.length,
    shotDone,
    referenceCount: references.length,
    materialCount: materials.length,
    favoriteCount: materials.filter((m) => m.favorite).length,
    totalBytes: materials.reduce((sum, m) => sum + m.sizeBytes, 0),
    totalDurationMs: materials.reduce((sum, m) => sum + m.durationMs, 0),
    completed: shots.length > 0 && shotDone === shots.length,
    shotIds: shots.map((s) => s.id),
  };
}

export function shotMaterialCount(db: Db, shotId: string): number {
  return db.materials.reduce((n, m) => (m.shotId === shotId ? n + 1 : n), 0);
}

/** 第一个未拍镜头；全部拍完返回 null */
export function nextShootingShot(db: Db, planId: string): Shot | null {
  for (const shot of planShots(db, planId)) {
    if (shotMaterialCount(db, shot.id) === 0) return shot;
  }
  return null;
}
