import { advanceRound, resumeRound, startRound } from '../domain/shootingRound';
import { newId } from '../domain/ids';
import { candidate, changeTake, markAvailability, statusOf, type Decision } from '../domain/field';
import type { Availability, Db, FieldFilter, Material, OrderView, Plan, Rating, Shot } from '../domain/types';
import { includesExtras, type Scope } from '../domain/exportTree';
import { inspectMedia } from '../lib/exportMedia';
import type { makeCommit } from './commit';

type Mode = 'wrap' | 'round';
export interface Undo {
  planId:string;
  shotId:string;
  materialId:string;
  mode:Mode;
  rating:Rating;
  ratingBeforeLoss?: Rating;
  confirmedIds:string[];
  retakeRequested:boolean;
  round:Plan['round'];
  recent:string|null;
  guard:string;
}

export function getPlan(db:Db, id:string) {
  const plan = db.plans.find(p => p.id === id);
  if (!plan) throw Error('计划已删除');
  return plan;
}
function getShot(db:Db,id:string) {
  const shot = db.shots.find(s => s.id === id);
  if (!shot) throw Error('镜头已删除');
  return shot;
}
function guard(shot:Shot, m:Material, plan:Plan) {
  return JSON.stringify([shot.confirmedIds,shot.cancelled,shot.lastTakeNo,shot.retakeRequested,m.rating,m.ratingBeforeLoss,candidate(m),plan.round]);
}
export function endRound(db:Db, planId:string) {
  getPlan(db,planId).round = null;
  if (db.lastRoundPlanId === planId) db.lastRoundPlanId = null;
}
function resolvedRound(round: Plan['round'], shotId: string): Plan['round'] {
  if (!round || (round.manualRetakeId !== shotId && !round.skippedIds.includes(shotId))) return round;
  return {...round, skippedIds:round.skippedIds.filter(id => id !== shotId),
    manualRetakeId:round.manualRetakeId === shotId ? null : round.manualRetakeId};
}
export function resolveSkip(db:Db,shot:Shot) {
  const plan = getPlan(db,shot.planId);
  if (plan.round && (shot.cancelled || statusOf(db,shot) === '已通过')) plan.round = resolvedRound(plan.round,shot.id);
}

// Validate against the round before PK resolves this shot. An undo restores a whole
// saved round, so update both the saved round and the guard for the published one.
export function undoAfterPk(db: Db, shot: Shot, undo: Undo | null): Undo | null {
  if (!undo || undo.planId !== shot.planId) return undo;
  if (undo.shotId === shot.id) return null;
  const plan = getPlan(db,shot.planId);
  const target = db.shots.find(s => s.id === undo.shotId);
  const m = db.materials.find(row => row.id === undo.materialId && row.shotId === undo.shotId);
  if (!target || !m || guard(target,m,plan) !== undo.guard) return {...undo, guard:''};
  const round = resolvedRound(undo.round,shot.id);
  const current = resolvedRound(plan.round,shot.id);
  if (round === undo.round && current === plan.round) return undo;
  return {...undo, round, guard:guard(target,m,{...plan,round:current})};
}

// Probe on the latest draft so an outdated preview cannot change another take.
function verifyMedia(db: Db, ids: string[]) {
  const shots = new Set(ids);
  let verified = true;
  for (const m of db.materials) {
    if (!shots.has(m.shotId) || m.availability === 'corrupt' || m.rating === 'rejected') continue;
    const result = inspectMedia(m).status;
    if (result === 'unknown') verified = false;
    else if (result !== m.availability) markAvailability(db, m, result);
  }
  return verified;
}

export function fieldActions(commit: ReturnType<typeof makeCommit>, read:()=>{db:Db;undo:Undo|null}, remember:(u:Undo|null)=>void) {
  const clearUndo = () => remember(null);
  return {
    clearUndo,
    activateRound: (planId:string, expected?: { roundId:string; shotId:string }) => commit(db=>{
      const shot=resumeRound(db,planId);
      const round = getPlan(db, planId).round;
      if (!shot || !round || (expected && (db.lastRoundPlanId !== planId ||
          round.id !== expected.roundId || shot.id !== expected.shotId))) return null;
      db.lastRoundPlanId = planId;
      round.cursor = round.orderedIds.indexOf(shot.id);
      round.anchorId = shot.id;
      return shot.id;
    },id => { if (id) clearUndo(); }),
    startRound: (planId:string, filter:FieldFilter, view:OrderView, startId?:string) => commit(db => {
      const plan=getPlan(db,planId);
      plan.round=startRound(db,planId,filter,view,startId);
      if(plan.round) db.lastRoundPlanId=planId;
      else if(db.lastRoundPlanId===planId) db.lastRoundPlanId=null;
      return plan.round?.anchorId ?? null;
    },clearUndo),
    endRound: (planId:string) => commit(db => endRound(db,planId),clearUndo),
    saveOrder: (planId:string,view:OrderView,ids:string[]) => {
      const original = getPlan(read().db,planId);
      const order = (p:Plan) => view==='edit' ? p.editOrder : p.shootOrder ?? p.editOrder;
      return commit(db => {
        const plan=getPlan(db,planId);
        const current=order(plan);
        const keys=new Set(ids);
        if (JSON.stringify(order(original))!==JSON.stringify(current) || current.length!==ids.length ||
          keys.size!==ids.length || current.some(id=>!keys.has(id))) throw Error('镜头清单已变化，请重新排序');
        if (ids.every((id,i)=>current[i]===id)) return;
        if(view==='edit') plan.editOrder=ids.slice();
        else plan.shootOrder=ids.slice();
        if(view==='shoot'|| !plan.shootOrder) endRound(db,planId);
      },clearUndo);
    },
    editTags: (shotIds:string[],add:string[],remove:string[]) => commit(db=>{
      const tags=db.tags.filter(t=>add.includes(t.id));
      const empty=tags.some(t=>t.role==='empty');
      const people=tags.some(t=>t.dimension==='person'&&t.role!=='empty');
      if(empty&&people) throw Error('空镜和出镜人物不能同时选择');
      const del=new Set([...remove,...db.tags.filter(t=>empty?t.dimension==='person':people&&t.role==='empty').map(t=>t.id)]);
      for (const id of shotIds) {
        const shot=getShot(db,id);
        const next=[...new Set([...shot.tagIds.filter(t=>!del.has(t)),...tags.map(t=>t.id)])];
        if (next.length===shot.tagIds.length && next.every(t=>shot.tagIds.includes(t))) continue;
        shot.tagIds=next;
        endRound(db,shot.planId);
      }
    },clearUndo),
    setCancelled:(id:string,value:boolean)=>commit(db=>{
      const shot=getShot(db,id);
      if (value && !shot.cancelled && shot.pk) {
        shot.pk = {id:newId('pk'),seq:0,shotId:id,planId:shot.planId,blocked:'cancelled'};
      }
      shot.cancelled=value;
      resolveSkip(db,shot);
    },clearUndo),
    requestRetake:(id:string)=>commit(db=>{
      const shot=getShot(db,id);
      if (shot.cancelled) throw Error('请先恢复拍摄');
      shot.retakeRequested=true;
      shot.confirmedIds=[];
    },clearUndo),
    rateTake:(id:string,rating:Rating)=>commit(db=>{
      const shot=changeTake(db,id,rating);
      if (rating==='preferred') resolveSkip(db,shot);
    },clearUndo),
    setAvailability:(id:string,availability:Availability)=>commit(db=>{
      const m=db.materials.find(t=>t.id===id);
      if(m && availability!=='unknown') markAvailability(db,m,availability);
    }),
    verifyDeliveryMedia: (planId: string, scope: Scope = 'default') => commit(db => {
      const plan = getPlan(db, planId);
      let verified = verifyMedia(db, plan.editOrder);
      if (includesExtras(scope)) {
        for (const extra of plan.extras ?? []) {
          const { status } = inspectMedia(extra);
          if (status === 'unknown') verified = false;
          else extra.availability = status;
        }
      }
      return verified;
    }),
    checkMedia: (ids: string[]) => commit(db => verifyMedia(db,ids)),
    skipShot:(planId:string,shotId:string)=>{
      const expected=getPlan(read().db,planId).round?.id;
      return commit(db=>{
        const round = getPlan(db, planId).round;
        const shot = getShot(db, shotId);
        if (!round || round.id !== expected || round.orderedIds[round.cursor] !== shotId || shot.cancelled) {
          throw Error('请返回清单重新开始');
        }
        return advanceRound(db, planId, shotId, statusOf(db, shot) !== '已通过');
      },clearUndo);
    },
    decideTake:(materialId:string, action:Decision, mode:Mode)=>{
      const before=read().db;
      let undo:Undo;
      return commit(db=>{
        const m=db.materials.find(t=>t.id===materialId);
        if(!m || !candidate(m) && action==='confirm') throw Error('原片不可用');
        const shot=getShot(db,m.shotId);
        const plan=getPlan(db,shot.planId);
        const initial=getPlan(before,plan.id).round;
        if(mode==='round' && (initial?.id!==plan.round?.id || initial?.cursor!==plan.round?.cursor ||
          !plan.round || plan.round.orderedIds[plan.round.cursor] !== shot.id)) throw Error('拍摄进度已变化，请返回清单');
        undo={planId:plan.id,shotId:shot.id,materialId,mode,rating:m.rating,ratingBeforeLoss:m.ratingBeforeLoss,confirmedIds:[...shot.confirmedIds],
          retakeRequested:shot.retakeRequested,round:plan.round && JSON.parse(JSON.stringify(plan.round)),
          recent:db.lastRoundPlanId,guard:''};
        changeTake(db,materialId,action);
        let next=null;
        if(action==='confirm'||action==='pass') {
          if(mode==='round') next=advanceRound(db,plan.id,shot.id,false);
          else resolveSkip(db,shot);
        }
        undo.guard=guard(shot,m,plan);
        return next;
      },()=>remember(undo));
    },
    undoDecision:()=>commit(db=>{
      const u=read().undo;
      if(!u) return;
      const plan=getPlan(db,u.planId);
      const shot=getShot(db,u.shotId);
      const m=db.materials.find(t=>t.id===u.materialId);
      if(!m || guard(shot,m,plan)!==u.guard) throw Error('素材或进度已变化，无法撤销');
      m.rating=u.rating;
      m.ratingBeforeLoss=u.ratingBeforeLoss;
      shot.confirmedIds=u.confirmedIds;
      shot.retakeRequested=u.retakeRequested;
      plan.round=u.round;
      db.lastRoundPlanId=u.recent;
    },clearUndo),
  };
}
