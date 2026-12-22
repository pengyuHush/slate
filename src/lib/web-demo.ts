import type { Db } from '../domain/types';
import { emptyDb } from '../domain/types';

/**
 * 仅用于 web 预览：数据库为空时塞一份演示数据，方便在电脑上直接看 UI 与流程。
 * 原生端不会调用；数据只写进 web 端 localStorage，删掉刷新即恢复空库。
 */
export function demoDb(now: number = Date.now()): Db {
  const db = emptyDb(now);
  const planId = 'demo-plan-1';
  const refId = 'demo-ref-1';

  db.plans.push({
    id: planId,
    title: '厨房快手菜',
    episode: '第 3 期',
    description: '三道家常菜的快手做法，开头钩子用切菜特写。',
    createdAt: now,
    editOrder: [], shootOrder: null, round: null,
    updatedAt: now,
  });

  db.references.push({
    id: refId,
    planId,
    title: '抖音 · 快手菜参考',
    uri: 'demo://reference',
    thumbUri: null,
    durationMs: 84000,
    width: 1080,
    height: 1920,
    createdAt: now,
  });

  const names = ['开场 · 切菜特写', '食材摆盘空镜', '下锅翻炒声', '对镜头说开场白', '成品特写 + 出餐', '封面补拍 · 举菜'];
  const tags = ['tag-builtin-1', 'tag-builtin-3', 'tag-builtin-1', 'tag-builtin-2', 'tag-builtin-1', 'tag-builtin-2'];

  names.forEach((name, index) => {
    const id = `demo-shot-${index + 1}`;
    const startMs = index * 12000;
    db.clips.push({
      id: `demo-clip-${index + 1}`,
      referenceId: refId,
      name,
      startMs,
      endMs: startMs + 6000,
      tagId: tags[index] ?? null,
      thumbUri: null,
      createdAt: now + index,
    });
    db.plans[0]!.editOrder.push(id);
    db.shots.push({
      id,
      planId,
      cancelled:false, retakeRequested:false, confirmedIds:[], lastTakeNo: index < 2 ? 1 : 0,
      name,
      tagIds: [tags[index]!],
      referenceId: refId,
      startMs,
      endMs: startMs + 6000,
      createdAt: now + index,
    });
    if (index < 2) {
      db.materials.push({
        id: `demo-material-${index + 1}`,
        shotId: id,
        uri: 'demo://material',
        thumbUri: null,
        durationMs: 8000 + index * 2000,
        sizeBytes: (index + 1) * 12 * 1024 * 1024,
        rating: index === 0 ? 'backup' : 'pending', takeNo: 1, reviewed:false, availability:'unknown',requestId: id,
        createdAt: now + index * 1000,
      });
    }
  });


  return db;
}
