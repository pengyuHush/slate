import { pruneReviews } from './review';
import type { Db } from './types';

/**
 * 级联删除的纯函数实现（design.md 4.2 / ADR-01 硬删除）。
 * 抽成纯函数的原因：删除是最容易写错外键的地方（曾出现「删 A 计划把 B 计划的镜头一起删掉」），
 * 这里可以被单元测试直接覆盖，不依赖 Expo 运行时。
 */

export interface PlanCascadeResult {
  db: Db;
  removedReferenceIds: string[];
  removedShotIds: string[];
}

/** 删除一个拍摄计划：计划 + 其参考视频 + 这些参考视频下的镜头 + 计划的镜头与素材 */
export function removePlan(db: Db, planId: string): PlanCascadeResult {
  const removedReferenceIds = db.references.filter((r) => r.planId === planId).map((r) => r.id);
  const removedShotIds = db.shots.filter((s) => s.planId === planId).map((s) => s.id);
  const refIds = new Set(removedReferenceIds);
  const shotIds = new Set(removedShotIds);
  return {
    db: {
      ...db,
      plans: db.plans.filter((p) => p.id !== planId),
      references: db.references.filter((r) => !refIds.has(r.id)),
      clips: db.clips.filter((c) => !refIds.has(c.referenceId)),
      shots: db.shots.filter((s) => !shotIds.has(s.id)),
      materials: db.materials.filter((m) => !shotIds.has(m.shotId)),
      lastRoundPlanId: db.lastRoundPlanId === planId ? null : db.lastRoundPlanId,
    },
    removedReferenceIds,
    removedShotIds,
  };
}

export interface ReferenceCascadeResult {
  db: Db;
  removedShotIds: string[];
}

/** 删除一条参考视频：参考视频 + 它拆出的镜头 + 这些镜头汇总进计划的 shot 与素材 */
export function removeReference(db: Db, referenceId: string): ReferenceCascadeResult {
  const removedShotIds = db.shots.filter((s) => s.referenceId === referenceId).map((s) => s.id);
  const shotIds = new Set(removedShotIds);
  const deleted = new Set(db.materials.filter(m => shotIds.has(m.shotId)).map(m => m.id));
  return {
    db: {
      ...db,
      references: db.references.filter((r) => r.id !== referenceId),
      clips: db.clips.filter((c) => c.referenceId !== referenceId),
      shots: db.shots.filter((s) => !shotIds.has(s.id)),
      materials: db.materials.filter((m) => !shotIds.has(m.shotId)),
      plans: db.plans.map(p => {
        if (!p.editOrder.some(id => shotIds.has(id))) return p;
        const updated = {
          ...p, reviews: p.reviews && JSON.parse(JSON.stringify(p.reviews)),
          editOrder: p.editOrder.filter(id => !shotIds.has(id)),
          shootOrder: p.shootOrder?.filter(id => !shotIds.has(id)) ?? null, round: null,
        };
        pruneReviews(updated, deleted, shotIds);
        return updated;
      }),
      lastRoundPlanId: db.plans.find(p => p.id === db.lastRoundPlanId)?.editOrder.some(id => shotIds.has(id))
        ? null : db.lastRoundPlanId,
    },
    removedShotIds,
  };
}
