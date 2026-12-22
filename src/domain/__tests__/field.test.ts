import { expect, it } from 'vitest';
import { emptyDb, type Material } from '../types';
import { statusOf, summarizeScope, changeTake } from '../field';
import { advanceRound, filterShots, reorderVisible, resumeRound, startRound, wrapScope } from '../shootingRound';
import { planShots } from '../shot';
import { validateDb } from '../validateDb';

function fixture() {
  const db = emptyDb(0);
  const editOrder = Array.from({length:12},(_,i)=>String(i+1));
  db.plans.push({id:'p', title:'验收',editOrder, shootOrder:null, round:null, createdAt:0, updatedAt:0});
  db.references.push({id:'r',planId:'p',title:'r',uri:'file:///r',thumbUri:null,durationMs:100,width:1,height:1,createdAt:0});
  for(const id of editOrder) {
    const tagIds = ['2','5','6','8','10','12'].includes(id) ? ['tag-builtin-1'] : [];
    if(id!=='10') tagIds.push('tag-builtin-5');
    if(id==='6') tagIds.push('tag-builtin-2');
    db.shots.unshift({id,planId:'p',tagIds,referenceId:'r',name:id,startMs:0,endMs:10,createdAt:0,confirmedIds:[],lastTakeNo:0,cancelled:false,retakeRequested:false});
  }
  return db;
}
function add(db:ReturnType<typeof fixture>,shotId:string) {
  const shot=db.shots.find(s=>s.id===shotId)!;
  const id=shotId+'-'+ ++shot.lastTakeNo;
  const m:Material={id,requestId:id,shotId,takeNo:shot.lastTakeNo,uri:'file:///'+id,createdAt:1,durationMs:1,sizeBytes:1,thumbUri:null,reviewed:false,availability:'present',rating:'pending'};
  db.materials.push(m);
  return m;
}
it('A04 只交换可见位置',()=>{
  expect(reorderVisible(['1','2','3','4','5','6'],['5','2'])).toEqual(['1','5','3','4','2','6']);
});
it('A05 B05 同镜去重、起点绕回、已通过与跳过不重现',()=>{
  const db=fixture();
  const plan=db.plans[0]!;
  const filter={tagIds:['tag-builtin-1','tag-builtin-2'],statuses:[]};
  changeTake(db,add(db,'5').id,'confirm');
  plan.round=startRound(db,'p',filter,'shoot','8');
  const visited=[];
  while(resumeRound(db,'p')) {
    const id=resumeRound(db,'p')!.id;
    visited.push(id);
    if(id!=='10') changeTake(db,add(db,id).id,'pass');
    advanceRound(db,'p',id,id==='10');
  }
  expect(visited).toEqual(['8','10','12','2','6']);
  expect(plan.round?.skippedIds).toEqual(['10']);
  const light={...filter,tagIds:[...filter.tagIds,'tag-builtin-5']};
  expect(summarizeScope(db,filterShots(db,planShots(db,'p'),light)).remaining).toBe(0);
  expect(summarizeScope(db,wrapScope(db,'p',light))).toEqual({target:6,captured:5,approved:5,remaining:1});
});
it('A06 手动点入通过镜头可以重启续拍，收工确认则推进',()=>{
  const db=fixture(),plan=db.plans[0]!;
  const take=add(db,'8');
  const filter={tagIds:['tag-builtin-1'],statuses:[]};
  plan.round=startRound(db,'p',filter,'shoot','8');
  changeTake(db,take.id,'confirm');
  expect(resumeRound(JSON.parse(JSON.stringify(db)),'p')?.id).toBe('10');
  plan.round=startRound(db,'p',filter,'shoot','8');
  expect(resumeRound(JSON.parse(JSON.stringify(db)),'p')?.id).toBe('8');
});
it('B11 主动补拍使旧首选的确认失效',()=>{
  const db=fixture(),shot=db.shots[0]!;
  const m=add(db,shot.id);
  changeTake(db,m.id,'preferred');
  shot.confirmedIds=[]; shot.retakeRequested=true;
  const next=add(db,shot.id);
  expect(statusOf(db,shot)).toBe('需补拍');
  changeTake(db,next.id,'pass');
  expect(statusOf(db,shot)).toBe('已通过');
  changeTake(db,next.id,'rejected');
  expect(m.rating).toBe('preferred');
  expect(statusOf(db,shot)).toBe('待确认');
  changeTake(db,m.id,'rejected');
  expect(statusOf(db,shot)).toBe('需补拍');
});
it('D01 拒绝重复顺序、跨镜确认和未知格式',()=>{
  const db=fixture();
  expect(validateDb(db)).toBe(true);
  expect(validateDb({...db,schemaVersion:1})).toBe(false);
  db.shots[0]!.confirmedIds=[add(db,'5').id];
  expect(validateDb(db)).toBe(false);
  db.shots[0]!.confirmedIds=[];
  db.plans[0]!.editOrder[0]='2';
  expect(validateDb(db)).toBe(false);
});
