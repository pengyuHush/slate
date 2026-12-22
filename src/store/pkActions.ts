import { newId } from '../domain/ids';
import { changeTake } from '../domain/field';
import { createPk, derivePk, describePkResult, pkCandidates, pkConflict, PkError, reducePk, type PkIntent } from '../domain/pk';
import type { Availability, Db, Material, PkKey, PkMember, PkSession, Shot } from '../domain/types';
import type { makeCommit } from './commit';
import { resolveSkip, undoAfterPk, type Undo } from './fieldActions';
import type { ReviewUndo } from './reviewActions';

type Media = {
  probe(m: Material, member?: PkMember): Availability;
  read(uri: string): boolean;
};

function editable(db: Db, planId: string, shotId: string) {
  const shot = db.shots.find(s => s.planId === planId && s.id === shotId);
  if (!shot || shot.cancelled || !db.plans.some(p => p.id === planId))
    throw new PkError('conflict','镜头已取消或已删除');
  return shot;
}

function matching(db: Db, key: PkKey) {
  const shot = editable(db,key.planId,key.shotId);
  const current = shot.pk;
  if (!current || current.id !== key.id || current.seq !== key.seq ||
    current.planId !== key.planId || current.shotId !== key.shotId)
    throw new PkError('stale','PK 进度已变化，请重新打开');
  return shot;
}

function active(db: Db, shot: Shot) {
  const pk = shot.pk!;
  if ('blocked' in pk) throw new PkError('conflict',pk.blocked === 'damaged'
    ? '本镜 PK 暂存已损坏，请重新比较' : '本镜曾取消，原 PK 已失效');
  const problem = pkConflict(db,pk);
  if (problem) throw new PkError('conflict',problem);
  return pk;
}

type UndoState = { undo: Undo | null; reviewUndo: ReviewUndo | null };

export function pkActions(commit: ReturnType<typeof makeCommit>, media: Media,
  readUndo: () => UndoState, afterConfirm: (before: UndoState, next: UndoState) => void) {
  function start(db: Db, shot: Shot) {
    const probes = new Map(pkCandidates(db,shot.id).map(m => [m.id,media.probe(m)]));
    const session = createPk(db,shot.planId,shot.id,newId('pk'),probes);
    shot.pk = session;
    return session;
  }

  function checkFiles(db: Db, s: PkSession, visible?: Set<string | null>) {
    const rows = new Map(db.materials.filter(m => m.shotId === s.shotId).map(m => [m.id,m]));
    const files = new Map<string,{ uri: string; status: Availability }>();
    for (const member of s.roster) {
      if (visible && !visible.has(member.id)) continue;
      const m = rows.get(member.id)!;
      const status = media.probe(m,member);
      if (status === 'missing' || status === 'corrupt')
        throw new PkError('conflict','第 ' + String(member.takeNo).padStart(2,'0') + ' 条原片已失效，请重新比较');
      files.set(member.id,{uri:m.uri,status});
    }
    return files;
  }

  return {
    openPk: (planId: string, shotId: string) => commit(db => {
      const shot = editable(db,planId,shotId);
      if (!shot.pk) return start(db,shot);
      const session = active(db,shot);
      checkFiles(db,session);
      return session;
    }),
    restartPk: (key: PkKey) => commit(db => start(db,matching(db,key))),
    discardPk: (key: PkKey) => commit(db => { delete matching(db,key).pk; }),
    stepPk: (key: PkKey, intent: PkIntent) => commit(db => {
      const shot = matching(db,key);
      const session = active(db,shot);
      const next = reducePk(session,intent);
      const from = derivePk(session), to = derivePk(next);
      checkFiles(db,session,new Set([from.top,from.bottom,to.top,to.bottom]));
      shot.pk = next;
      return next;
    }),
    confirmPk: (key: PkKey, expectedWinnerId: string) => {
      let before: UndoState;
      let next: UndoState;
      return commit(db => {
        const shot = matching(db,key);
        const s = active(db,shot);
        const { winnerId, canConfirm, played } = describePkResult(s);
        if (s.mode !== 'result' || winnerId !== expectedWinnerId) throw new PkError('stale','PK 结果已变化');
        if (!canConfirm) throw new PkError('unreadable','还没有完成比较，请重试或撤回');

        const files = checkFiles(db,s);
        const required = new Set([winnerId]);
        for (const turn of s.turns) {
          if (turn.move === 'skip') continue;
          required.add(turn.top);
          required.add(turn.bottom);
        }
        if (!played) required.add(derivePk(s).remaining[0]);
        for (const id of required) {
          const file = files.get(id)!;
          if (file.status !== 'present' || !media.read(file.uri)) {
            const no = s.roster.find(m => m.id === id)!.takeNo;
            throw new PkError('unreadable','第 ' + String(no).padStart(2,'0') + ' 条暂时无法读取，请重试');
          }
        }
        before = readUndo();
        next = { undo:undoAfterPk(db,shot,before.undo),
          reviewUndo:before.reviewUndo?.shotId === shot.id ? null : before.reviewUndo };
        changeTake(db,winnerId,'preferred');
        resolveSkip(db,shot);
        delete shot.pk;
        return { winnerId, previousPreferredId:s.basePreferredId };
      }, () => afterConfirm(before,next));
    },
  };
}
