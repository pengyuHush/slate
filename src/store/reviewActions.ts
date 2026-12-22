import { candidate, changeTake, effectivePreferred, statusOf } from '../domain/field';
import { createReview, normalizeReview, sessions, setReview, startNext } from '../domain/review';
import type { Db, Material, ReviewReason, ReviewSession, Shot } from '../domain/types';
import type { makeCommit } from './commit';

type Action = 'preferred' | 'keepPreferred' | 'backup' | 'rejected' | ReviewReason;
export type PkReviewReceipt = { sessionId: string; shotId: string; winnerId: string };
type Demotion = { preferredId: string; action: 'backup' | 'rejected'; guard: string };
type Options = { receipt?: PkReviewReceipt; demotion?: Demotion };

export class ConfirmDemotion extends Error {
  constructor(readonly demotion: Demotion, status: string) {
    super(demotion.action === 'backup'
      ? `改为备选会取消首选，保留本条的通过确认。本镜为「${status}」，仅首选交付将不含本条。`
      : `淘汰会取消首选并移除本条的通过确认。本镜为「${status}」，默认交付将不含本条，原片保留。`);
  }
}
type Snapshot = Pick<Material, 'id' | 'rating' | 'reviewed' | 'ratingBeforeLoss'>;
export interface ReviewUndo {
  sessionId: string;
  step: number;
  before: ReviewSession;
  shotId: string;
  confirmedIds: string[];
  retakeRequested: boolean;
  materials: Snapshot[];
  guard: string;
}

function locate(db: Db, id: string, step?: number) {
  for (const plan of db.plans) {
    const s = sessions(plan).find(r => r.id === id);
    if (s && (step === undefined || s.step === step)) return { plan, s };
  }
  throw Error('初筛进度已变化，请重新进入');
}

function fingerprint(db: Db, s: ReviewSession, shot: Shot) {
  return JSON.stringify([s, shot.cancelled, shot.confirmedIds, shot.retakeRequested,
    db.materials.filter(m => m.shotId === shot.id)
      .map(m => [m.id,m.rating,m.reviewed,m.ratingBeforeLoss,m.availability])]);
}

export function reviewActions(
  commit: ReturnType<typeof makeCommit>,
  readUndo: () => ReviewUndo | null,
  remember: (undo: ReviewUndo | null) => void,
  clearFieldUndo: (shotId: string) => void,
  isPresent: (uri: string) => boolean = () => false,
) {
  const clear = () => remember(null);
  return {
    openReview: (planId: string, shotId: string | null, mode: ReviewSession['mode']) =>
      commit(db => createReview(db,planId,shotId,mode).id,clear),

    reviewStep: (id: string, step: number, currentId: string, action: Action,
      expectedPreferredId: string | null = null, { receipt, demotion }: Options = {}) => {
      let undo: ReviewUndo;
      return commit(db => {
        const { plan, s } = locate(db,id,step);
        const m = db.materials.find(row => row.id === currentId);
        const shot = db.shots.find(x => x.id === m?.shotId && x.planId === plan.id);
        if (s.queue[0] !== currentId || !m || !shot || shot.cancelled || m.rating === 'rejected' ||
            (s.mode === 'unseen' && m.reviewed)) throw Error('本条已变化，请重新进入');
        const group = db.materials.filter(row => row.shotId === shot.id);
        const previous = group.find(row => row.rating === 'preferred' && row.id !== m.id);
        const preferred = effectivePreferred(shot,m);
        if ((action === 'keepPreferred' || demotion) && !preferred) throw Error('首选已变化，请重试');
        if (action === 'preferred' && (previous?.id ?? null) !== expectedPreferredId) {
          if (!previous) throw Error('首选已变化，请重试');
          throw Object.assign(Error('更换首选？'), { preferredId: previous.id });
        }

        undo = {
          sessionId: id, step: step + 1, before: JSON.parse(JSON.stringify(s)),
          confirmedIds: [...shot.confirmedIds], shotId: shot.id, retakeRequested: shot.retakeRequested,
          materials: [], guard: '',
        };
        if (action === 'later') {
          const winner = group.find(row => effectivePreferred(shot,row));
          if (!winner || (receipt
            ? receipt.sessionId !== id || receipt.shotId !== shot.id || receipt.winnerId !== winner.id
            : s.shortcutShotId !== shot.id)) {
            throw Error('首选已变化，请重新确认');
          }
          const keys = new Set(group.map(row => row.id));
          const boundary = s.queue.findIndex(key => !keys.has(key));
          const rest = s.queue.splice(0,boundary < 0 ? s.queue.length : boundary);
          for (const key of rest) s.deferred.push({id: key, reason: 'later'});
        } else {
          s.queue.shift();
          if (action === 'skip' || action === 'unreadable') {
            s.deferred.push({id: m.id, reason: action});
          } else {
            if (!candidate(m)) throw Error('原片不可用，请重试或暂跳');
            undo.materials = group.filter(row => row === m ||
              (action === 'preferred' && (row === previous || row.ratingBeforeLoss)))
              .map(({id,rating,reviewed,ratingBeforeLoss}) => ({id,rating,reviewed,ratingBeforeLoss}));
            if (action !== 'keepPreferred') changeTake(db,m.id,action);
            if (preferred && (action === 'backup' || action === 'rejected')) {
              // Read the actual consequence on the private draft. A prompt aborts the entire edit.
              const status = statusOf(db,shot);
              const guard = JSON.stringify([id, step, undo.confirmedIds, status]);
              if (demotion?.preferredId !== m.id || demotion.action !== action || demotion.guard !== guard) {
                throw new ConfirmDemotion({ preferredId: m.id, action, guard }, status);
              }
            }
            m.reviewed = true;
            if (action === 'preferred' || action === 'keepPreferred') s.shortcutShotId = shot.id;
          }
        }
        normalizeReview(db,plan.id,s);
        undo.guard = fingerprint(db,s,shot);
      },() => {
        if (undo.materials.length) clearFieldUndo(undo.shotId);
        remember(undo);
      });
    },

    undoReview: (id: string, step: number) => commit(db => {
      const { plan, s } = locate(db,id,step);
      const undo = readUndo();
      const shot = db.shots.find(x => x.id === undo?.shotId && x.planId === plan.id);
      if (!undo || undo.sessionId !== id || undo.step !== step || !shot ||
          fingerprint(db,s,shot) !== undo.guard) throw Error('素材或进度已变化，无法撤销');
      if (undo.materials.length) {
        for (const row of undo.materials) {
          const m = db.materials.find(item => item.id === row.id)!;
          Object.assign(m,row);
        }
        shot.confirmedIds = [...undo.confirmedIds];
        shot.retakeRequested = undo.retakeRequested;
      }
      setReview(plan,s,{...undo.before,step: step + 1});
    },clear),

    revisit: (id: string, step: number, reason: ReviewReason, shotId?: string) => commit(db => {
      const { plan, s } = locate(db,id,step);
      if (s.queue.length) throw Error('请先完成本轮');
      const group = new Set(db.materials.filter(m => !shotId || m.shotId === shotId).map(m => m.id));
      const keys = new Set(s.deferred.filter(d => d.reason === reason && group.has(d.id)).map(d => d.id));
      // A restored file can be reviewed again. Keep its previous loss marker until an explicit decision.
      for (const m of db.materials) {
        if (keys.has(m.id) && m.availability === 'missing' && isPresent(m.uri)) m.availability = 'present';
      }
      s.queue = s.order.filter(key => keys.has(key));
      s.deferred = s.deferred.filter(d => !keys.has(d.id));
      s.shortcutShotId = null;
      normalizeReview(db,plan.id,s);
      if (!s.queue.length) throw Error('原片仍不可用，请核对文件后重试');
    },clear),

    startNextReview: (id: string, step: number) => commit(db => {
      const { plan, s } = locate(db,id,step);
      return startNext(db,plan.id,s).id;
    },clear),

    closeReview: (id: string) => commit(db => {
      if (!db.plans.some(p => sessions(p).some(s => s.id === id))) return;
      const { plan, s } = locate(db,id);
      if (!s.queue.length && !s.deferred.length) setReview(plan,s);
      else s.step++;
    },() => { if (readUndo()?.sessionId === id) clear(); }),
  };
}
