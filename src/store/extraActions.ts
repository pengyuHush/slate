import { File, FileMode } from 'expo-file-system';
import { ownerOf, reserved, sameOrigin } from '../domain/extra';
import type { Db, ExtraTake, ImportOrigin } from '../domain/types';
import { extraDir } from '../lib/fs';
import type { makeCommit } from './commit';
import { getPlan } from './fieldActions';

type NewExtra = Pick<ExtraTake,'requestId' | 'uri' | 'sizeBytes' | 'durationMs'> & { importOrigin: ImportOrigin };

function checkFile(planId: string, row: NewExtra | ExtraTake) {
  const ext = /\.([a-z0-9]{2,5})$/.exec(row.uri)?.[1];
  const file = new File(extraDir(planId), row.requestId + '.' + ext);
  if (!ext || file.uri !== row.uri || ('availability' in row && row.availability === 'corrupt'))
    throw Error('原片路径不符或已损坏，已保留临时条');
  try {
    const info = file.info();
    if (!info.exists || !info.size || info.size !== row.sizeBytes) throw Error();
    // Metadata may still be visible when the actual file cannot be opened.
    if (typeof file.open === 'function') {
      const handle = file.open(FileMode.ReadOnly);
      try {
        if (handle.readBytesSync(1).length !== 1) throw Error();
      } finally { handle.close(); }
    }
  } catch { throw Error('无法读取完整原片，请检查文件后重试'); }
}

export function extraActions(
  commit: ReturnType<typeof makeCommit>,
  current: () => Db,
  onCreated: (row: ExtraTake) => void,
  onMoved: (shotId: string) => void,
) {
  return {
    addExtra: (planId: string, input: NewExtra, cancelled: () => boolean) => commit(db => {
      const plan = getPlan(db, planId);
      const id = input.requestId;
      if (cancelled() || !/^[\w-]+$/.test(id) || input.importOrigin.source !== 'camera') throw Error('加拍请求无效');
      const owner = ownerOf(db,id);
      if (owner) {
        if (owner.target.kind !== 'extra' || owner.target.planId !== planId || owner.row.uri !== input.uri
          || owner.row.sizeBytes !== input.sizeBytes || !sameOrigin(input.importOrigin, owner.row.importOrigin))
          throw Error('原片归属冲突');
        return owner.row.id;
      }
      if (reserved(db,id)) throw Error('原片已删除或编号冲突');
      checkFile(planId,input);
      const extraNo = (plan.lastExtraNo ?? 0) + 1;
      const row: ExtraTake = { ...input, id, extraNo, thumbUri: null, createdAt: Date.now(), availability: 'present' };
      plan.lastExtraNo = extraNo;
      (plan.extras ??= []).push(row);
      return id;
    }, id => {
      const owner = ownerOf(current(),id);
      if (owner && 'extraNo' in owner.row && !owner.row.thumbUri) onCreated(owner.row);
    }),

    moveExtra: (planId: string, id: string, shotId: string) => commit(db => {
      const plan = getPlan(db,planId);
      const shot = db.shots.find(s => s.id === shotId && s.planId === planId);
      const shotNo = plan.editOrder.indexOf(shotId) + 1;
      if (!shot || shot.cancelled || !shotNo) throw Error('镜头不可用，请重新选择');
      const previous = db.materials.find(m => m.id === id);
      if (previous) {
        if (!previous.originExtraNo || previous.shotId !== shotId) throw Error('原片已归入其他镜头');
        return { shotNo, takeNo: previous.takeNo, changed: false };
      }
      const extra = plan.extras?.find(e => e.id === id);
      if (!extra || ownerOf(db,extra.requestId)?.row !== extra) throw Error('未找到当前计划的加拍原片');
      checkFile(planId,extra);
      const { extraNo, ...source } = extra;
      const takeNo = ++shot.lastTakeNo;
      plan.extras = plan.extras!.filter(e => e.id !== id);
      db.materials.unshift({ ...source, originExtraNo:extraNo, shotId, takeNo,
        availability:'present', rating:'pending', reviewed:false });
      return { shotNo, takeNo, changed:true };
    }, result => { if (result.changed) onMoved(shotId); }).then(({shotNo,takeNo}) => ({shotNo,takeNo})),

    cleanupExtras: async () => {
      if (!current().pendingExtraCleanup?.length) return;
      const { cleanRemovedExtra } = await import('../lib/captureImport');
      await commit(db => {
        db.pendingExtraCleanup = db.pendingExtraCleanup?.filter(job => {
          try { return !cleanRemovedExtra(job,db); } catch { return true; }
        });
        if (!db.pendingExtraCleanup?.length) delete db.pendingExtraCleanup;
      });
    },
  };
}
