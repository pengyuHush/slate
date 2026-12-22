import { beforeEach, describe, expect, it, vi } from 'vitest';
import { choose, pkFixture } from '../../domain/__tests__/fixtures/pk';
import { addTake } from '../../domain/__tests__/fixtures/review';
import { derivePk, newPkCount } from '../../domain/pk';
import { buildManifest, type Scope } from '../../domain/exportTree';
import { effectivePreferred, statusOf, summarizeScope } from '../../domain/field';
import { wrapScope } from '../../domain/shootingRound';
import { validateDb } from '../../domain/validateDb';
import type { Availability, Db, Material, PkKey } from '../../domain/types';
import { useStore } from '../index';
import { saveDb } from '../../lib/db';

const files = vi.hoisted(() => ({
  statuses:new Map<string,Availability>(),
  probe:vi.fn((m: Material): Availability => files.statuses.get(m.id) ?? 'present'),
  read:vi.fn((_uri: string) => true),
}));
vi.mock('../../lib/db', () => ({saveDb:vi.fn(async () => {})}));
vi.mock('../../lib/pkMedia', () => ({probePkMember:files.probe,canReadPkFile:files.read}));
vi.mock('expo-file-system', () => ({File:class {delete() {}}}));
vi.mock('../../lib/captureImport', () => ({terminateImport:async () => {}}));
vi.mock('../../lib/fs', () => ({deleteQuietly:vi.fn(),THUMBS_DIR:'thumbs'}));
vi.mock('../../lib/thumbs', () => ({}));
vi.mock('../../lib/video', () => ({}));
vi.mock('../../lib/camera', () => ({}));

const state = useStore.getState;
const planId = 'demo-plan-1', shotId = 'demo-shot-2';
const shot = () => state().db.shots.find(row => row.id === shotId)!;
const take = (id: string) => state().db.materials.find(row => row.id === id)!;
const open = () => state().openPk(planId,shotId);
function edit(fn: (db: Db) => void) {
  const db = structuredClone(state().db);
  fn(db);
  expect(validateDb(db)).toBe(true);
  useStore.setState({db});
}
beforeEach(() => {
  vi.clearAllMocks();
  files.statuses.clear();
  files.read.mockReturnValue(true);
  useStore.setState({db:pkFixture().db, ready:true, saveError:null, undo:null, reviewUndo:null});
});

describe('PK04 暂存、重开、续比', () => {
  it('两镜独立，重开已保存的会话不写库，旧事件与双击不能覆盖最新进度', async () => {
    edit(db => {addTake(db,5);});
    const other = await state().openPk(planId,'demo-shot-5');
    const s = await open();
    const {stepPk,discardPk,restartPk} = state();
    const attempts = await Promise.allSettled([stepPk(s,choose(s)), stepPk(s,choose(s,'keep'))]);
    expect(attempts.map(a => a.status)).toEqual(['fulfilled','rejected']);
    const current = await open();
    expect(current).toMatchObject({id:s.id, seq:1});
    expect(validateDb(state().db)).toBe(true);
    expect(derivePk(current).top).toBe('m2-1');
    expect(saveDb).toHaveBeenCalledTimes(3);
    await expect(discardPk(s)).rejects.toMatchObject({code:'stale'});
    const fresh = await restartPk(current);
    expect(fresh.id).not.toBe(s.id);
    await expect(stepPk(current,{type:'checkpoint',positions:choose(current).positions})).rejects.toMatchObject({code:'stale'});
    await expect(discardPk(current)).rejects.toMatchObject({code:'stale'});
    await discardPk(fresh);
    await expect(stepPk(fresh,choose(fresh))).rejects.toMatchObject({code:'stale'});
    expect(shot().pk).toBeUndefined();
    expect(await state().openPk(planId,other.shotId)).toEqual(other);
  });
  it('先探测全部候选，明确失效可重开，旧条找回不插队，新增条次只计下次', async () => {
    const s = await open();
    expect(files.probe).toHaveBeenCalledTimes(6);
    files.statuses.set('m2-4','missing');
    await expect(open()).rejects.toMatchObject({code:'conflict'});
    await expect(state().stepPk(s,choose(s))).rejects.toMatchObject({code:'conflict'});
    files.statuses.set('m2-3','unknown');
    for (const id of ['m2-5','m2-6','m2-8']) files.statuses.set(id,'corrupt');
    const restart = await state().restartPk(s);
    expect(restart.roster.map(m => m.id)).toEqual(['m2-1','m2-3']);
    expect(restart).toMatchObject({starId:null,basePreferredId:'m2-4'});
    files.statuses.clear();
    expect(newPkCount(state().db,restart)).toBe(0);
    edit(db => {
      addTake(db,2);
      const extra = addTake(db,2);
      const m = db.materials.find(row => row.id === extra)!;
      m.originExtraNo = 1;
      m.uri = 'file:///docs/Slate/plans/' + planId + '/extras/' + m.requestId + '.mov';
      db.plans[0].lastExtraNo = 1;
      const old = db.materials.find(row => row.id === 'm2-1')!;
      old.reviewed = true;
      old.thumbUri = 'late';
    });
    expect(newPkCount(state().db,restart)).toBe(2);
    expect(await open()).toEqual(restart);
  });
  it('明确失效后仅余一条，拒绝重开且保留旧暂存供放弃', async () => {
    const s = await open();
    for (const m of s.roster.slice(1)) files.statuses.set(m.id,'missing');
    await expect(state().restartPk(s)).rejects.toMatchObject({code:'insufficient'});
    expect(shot().pk).toEqual(s);
    await state().discardPk(s);
    await expect(open()).rejects.toMatchObject({code:'insufficient'});
    expect(shot().pk).toBeUndefined();
  });
  it('新上场的候选已失效时停止换轮，首帧就绪前不把未知文件判为坏片', async () => {
    const s = await open();
    files.statuses.set('m2-3','missing');
    await expect(state().stepPk(s,choose(s))).rejects.toMatchObject({code:'conflict'});
    expect(shot().pk).toEqual(s);
    files.statuses.set('m2-3','unknown');
    const next = await state().stepPk(s,choose(s));
    expect(derivePk(next).bottom).toBe('m2-3');
    expect(take('m2-3').availability).toBe('present');
  });
  it('取消后旧结果失效，恢复也只能重开或放弃', async () => {
    const s = await open();
    await state().setCancelled(shotId,true);
    const blocked = shot().pk!;
    expect(blocked).toMatchObject({blocked:'cancelled'});
    expect(blocked.id).not.toEqual(s.id);
    await expect(state().discardPk(blocked)).rejects.toMatchObject({code:'conflict'});
    await state().setCancelled(shotId,false);
    await expect(open()).rejects.toMatchObject({code:'conflict'});
    await expect(state().stepPk(s,choose(s))).rejects.toMatchObject({code:'stale'});
    expect((await state().restartPk(blocked)).seq).toBe(0);
  });
  it.each(['换首选','主动补拍','请求身份','大小变化','撤销确认','淘汰','删除'])('%s 必须阻止继续且不覆盖新状态', async reason => {
    const s = await open();
    if (reason === '换首选') await state().rateTake('m2-5','preferred');
    if (reason === '主动补拍') await state().requestRetake(shotId);
    if (reason === '淘汰') await state().rateTake('m2-8','rejected');
    if (reason === '删除') await state().deleteMaterial('m2-8');
    if (reason === '请求身份') edit(db => db.materials.find(m => m.id === 'm2-8')!.requestId = 'new');
    if (reason === '大小变化') edit(db => db.materials.find(m => m.id === 'm2-8')!.sizeBytes++);
    if (reason === '撤销确认') edit(db => db.shots.find(row => row.id === shotId)!.confirmedIds = []);
    const before = state().db;
    await expect(open()).rejects.toMatchObject({code:'conflict'});
    await expect(state().stepPk(s,choose(s))).rejects.toMatchObject({code:'conflict'});
    expect(state().db).toBe(before);
    expect(shot().pk).toEqual(s);
  });
  it('损坏占位可重开，过期放弃与旧位置都不能作用于新会话', async () => {
    const key: PkKey = {planId,shotId,id:'broken',seq:0};
    edit(db => db.shots.find(row => row.id === shotId)!.pk = {...key, blocked:'damaged'});
    await expect(open()).rejects.toMatchObject({code:'conflict'});
    const s = await state().restartPk(key);
    await expect(state().discardPk(key)).rejects.toMatchObject({code:'stale'});
    expect(shot().pk).toEqual(s);
  });
  it('写入失败能从同一序号重试，不动评级', async () => {
    const s = await open();
    vi.mocked(saveDb).mockRejectedValueOnce(Error('disk'));
    await expect(state().stepPk(s,choose(s))).rejects.toThrow('disk');
    expect(shot().pk).toEqual(s);
    expect((await state().stepPk(s,choose(s))).seq).toBe(1);
    expect(take('m2-4').rating).toBe('preferred');
  });
});

const plan = () => state().db.plans[0];
const finish = async () => state().stepPk(await open(),{type:'finish',ready:true});
const confirm = (key: PkKey,id = 'm2-4') => state().confirmPk(key,id);
function exportsForShot() {
  return (['default','all','picks','preferred'] as Scope[]).map(scope =>
    buildManifest(state().db,planId,scope,m => ({size:m.sizeBytes})).dirs
      .find(dir => dir.id === shotId)!.files.map(f => f.takeNo));
}

describe('PK02、PK03 一次确认', () => {
  it('PK03 补拍中 01 起始，03 晋级后撤回再晋级，提前确认也会处理未比的原首选 04', async () => {
    const {requestRetake,openReview,stepPk}=state();
    await requestRetake(shotId);
    await openReview(planId,shotId,'unseen');
    const before=state().db;
    const wrap=(db:Db)=>summarizeScope(db,wrapScope(db,planId,{tagIds:[],statuses:[]}));
    const start=await open();
    expect(start.starId).toBeNull();
    expect(derivePk(start)).toMatchObject({top:'m2-1',bottom:'m2-3'});
    const undo=await stepPk(await stepPk(start,choose(start)),{type:'undo'});
    const next=await stepPk(undo,choose(undo));
    expect(derivePk(next)).toMatchObject({top:'m2-3',bottom:'m2-4',played:1});
    const result=await stepPk(next,{type:'finish'});
    expect(statusOf(state().db,shot())).toBe('需补拍');
    expect(state().db.materials).toEqual(before.materials);
    await confirm(result,'m2-3');
    expect(state().db.materials).toEqual(before.materials.map(m => m.id==='m2-4' ? {...m,rating:'backup'}
      : m.id==='m2-3' ? {...m,rating:'preferred'} : m));
    expect(take('m2-1').rating).toBe('pending');
    expect(state().db.materials.filter(m=>effectivePreferred(shot(),m))).toEqual([take('m2-3')]);
    expect(plan().reviews).toEqual(before.plans[0].reviews);
    expect(statusOf(state().db,shot())).toBe('已通过');
    expect(wrap(state().db).remaining).toBe(wrap(before).remaining-1);
    const all=[1,3,4,5,6,8];
    expect(exportsForShot()).toEqual([all,all,[3,4],[3]]);
  });
  it('04 → 01 → 03 只改赢家和原首选，初筛、复看、通过确认、四种交付及拍摄位置保持一致', async () => {
    const {openReview,reviewStep,startRound,stepPk} = state();
    const id = await openReview(planId,null,'unseen');
    await reviewStep(id,0,'m2-1','skip');
    await openReview(planId,shotId,'replay');
    await openReview(planId,shotId,'unseen');
    await startRound(planId,{tagIds:[],statuses:[]},'edit',shotId);
    edit(db => {
      db.plans[0].round!.skippedIds = [shotId,'demo-shot-1'];
      db.materials.find(m => m.id === 'm2-5')!.reviewed = true;
    });
    const before = state().db;
    const exports = exportsForShot();
    const read = () => state().db.materials.map(m => [m.id,m.reviewed]);
    const seen = read();
    const first = await open();
    const second = await stepPk(first,choose(first));
    const third = await stepPk(second,choose(second));
    const result = await stepPk(third,{type:'finish'});
    expect(state().db.materials).toEqual(before.materials);
    expect(exportsForShot()).toEqual(exports);
    expect(exports[3]).toEqual([4]);
    await expect(confirm(result,'m2-1')).rejects.toMatchObject({code:'stale'});
    vi.mocked(saveDb).mockClear();
    const done = await Promise.allSettled([confirm(result,'m2-3'),confirm(result,'m2-3')]);
    expect(done[0]).toMatchObject({status:'fulfilled',value:{winnerId:'m2-3',previousPreferredId:'m2-4'}});
    expect(done[1]).toMatchObject({status:'rejected',reason:{code:'stale'}});
    expect(saveDb).toHaveBeenCalledTimes(1);
    expect(shot().pk).toBeUndefined();
    expect(plan().round).toEqual({...before.plans[0].round, skippedIds:['demo-shot-1'], manualRetakeId:null});
    expect(state().db.lastRoundPlanId).toBe(before.lastRoundPlanId);
    expect(plan().reviews).toEqual(before.plans[0].reviews);
    expect(read()).toEqual(seen);
    expect(shot().confirmedIds).toEqual(['m2-4','m2-3']);
    expect(statusOf(state().db,shot())).toBe('已通过');
    expect(state().db.materials).toEqual(before.materials.map(m => m.id === 'm2-3' ? {...m,rating:'preferred'}
      : m.id === 'm2-4' ? {...m,rating:'backup'} : m));
    expect(exportsForShot()).toEqual([exports[0],exports[1],[3,4],[3]]);
    await expect(stepPk(result,{type:'checkpoint',positions:[{id:'m2-3',ms:1000,ended:false}]}))
      .rejects.toMatchObject({code:'stale'});
    expect(shot().pk).toBeUndefined();
  });
  it('仅确认时解除补拍，找回后的旧首选可重新获得资格', async () => {
    await state().setAvailability('m2-4','missing');
    await state().setAvailability('m2-4','present');
    await state().requestRetake(shotId);
    const s = await open();
    expect(s.starId).toBeNull();
    const second = await state().stepPk(s,choose(s,'keep'));
    const third = await state().stepPk(second,choose(second));
    const result = await state().stepPk(third,{type:'finish'});
    expect(statusOf(state().db,shot())).toBe('需补拍');
    expect(exportsForShot()[3]).toEqual([]);
    await confirm(result);
    expect(take('m2-4').ratingBeforeLoss).toBeUndefined();
    expect(statusOf(state().db,shot())).toBe('已通过');
    expect(exportsForShot()[3]).toEqual([4]);
  });
  it('保留首选也会清理本镜现场撤销和初筛撤销，写失败、暂离都保留两者', async () => {
    const id = await state().openReview(planId,null,'unseen');
    await state().reviewStep(id,0,'m2-1','skip');
    await state().decideTake('m2-3','backup','wrap');
    const before = state();
    expect(before.undo?.shotId).toBe(shotId);
    expect(before.reviewUndo?.shotId).toBe(shotId);
    const result = await finish();
    const old = state().db;
    vi.mocked(saveDb).mockRejectedValueOnce(Error('disk'));
    await expect(confirm(result)).rejects.toThrow('disk');
    expect(state().db).toBe(old);
    expect(state().undo).toBe(before.undo);
    expect(state().reviewUndo).toBe(before.reviewUndo);
    await confirm(result);
    expect(state().undo).toBeNull();
    expect(state().reviewUndo).toBeNull();
    await expect(state().undoReview(id,1)).rejects.toThrow();
    expect(take('m2-4').rating).toBe('preferred');
  });
  it('另一镜的初筛撤销和现场撤销仍可用，不复活已解决的跳过和补拍', async () => {
    await state().startRound(planId,{tagIds:[],statuses:[]},'edit',shotId);
    edit(db => db.plans[0].round!.skippedIds.push(shotId,'demo-shot-3'));
    const review = await state().openReview(planId,'demo-shot-5','unseen');
    await state().reviewStep(review,0,'m5-1','skip');
    await state().decideTake('m5-1','reject','wrap');
    const oldReview = state().reviewUndo;
    await confirm(await finish());
    expect(state().reviewUndo).toBe(oldReview);
    await state().undoDecision();
    expect(take('m5-1').rating).toBe('backup');
    expect(plan().round).toMatchObject({manualRetakeId:null,skippedIds:['demo-shot-3']});
    await state().undoReview(review,1);
    expect(plan().reviews?.shots?.[0].queue).toEqual(['m5-1']);
    expect(take('m2-4').rating).toBe('preferred');
  });
  it('不能给另一镜已失效的撤销重新授权', async () => {
    await state().startRound(planId,{tagIds:[],statuses:[]},'edit',shotId);
    await state().decideTake('m5-1','reject','wrap');
    edit(db => db.plans[0].round!.cursor++);
    await confirm(await finish());
    await expect(state().undoDecision()).rejects.toThrow('无法撤销');
    expect(take('m5-1').rating).toBe('rejected');
  });
  it('落盘途中已主动清空撤销，成功回调不能恢复旧对象', async () => {
    await state().startRound(planId,{tagIds:[],statuses:[]},'edit',shotId);
    await state().decideTake('m5-1','reject','wrap');
    const result = await finish();
    vi.mocked(saveDb).mockImplementationOnce(async () => {state().clearUndo();});
    await confirm(result);
    expect(state().undo).toBeNull();
  });
});

describe('PK10 结果区只读复查', () => {
  it('明确失效要求重开，已排除的原首选不再拦截换选但仍要核对身份', async () => {
    const result = await finish();
    files.statuses.set('m2-4','missing');
    await expect(confirm(result)).rejects.toMatchObject({code:'conflict'});
    expect(files.read).not.toHaveBeenCalled();
    const s = await state().restartPk(result);
    const next = await state().stepPk(s,{type:'finish',ready:true});
    edit(db => db.materials.find(m => m.id === 'm2-4')!.requestId = 'changed');
    await expect(confirm(next,'m2-1')).rejects.toMatchObject({code:'conflict'});
    edit(db => db.materials.find(m => m.id === 'm2-4')!.requestId = 'm2-4');
    await confirm(next,'m2-1');
    expect(take('m2-4').rating).toBe('backup');
    expect(take('m2-4').availability).toBe('present');
    expect(take('m2-1').rating).toBe('preferred');
  });
  it('必须结果态，零轮暂跳禁止确认，主动提前结束必须复核首对', async () => {
    const s = await open();
    await expect(confirm(s)).rejects.toMatchObject({code:'stale'});
    const skip = await state().stepPk(s,choose(s,'skip'));
    const noWinner = await state().stepPk(skip,{type:'finish'});
    await expect(confirm(noWinner)).rejects.toMatchObject({code:'unreadable'});
    await state().stepPk(noWinner,{type:'undo'});
    const result = await finish();
    files.statuses.set('m2-1','unknown');
    await expect(confirm(result)).rejects.toMatchObject({code:'unreadable'});
    expect(shot().pk).toEqual(result);
    files.statuses.clear();
    files.read.mockImplementation(uri => uri !== take('m2-1').uri);
    await expect(confirm(result)).rejects.toMatchObject({code:'unreadable'});
    expect(shot().pk).toEqual(result);
    files.read.mockReturnValue(true);
    await confirm(result);
    expect(shot().pk).toBeUndefined();
  });
  it('逐轮实读去重，撤回项、暂跳和未比项临时不可读不拦截，必读项失败可重试', async () => {
    const {stepPk} = state();
    let s = await open();
    s = await stepPk(s,choose(s,'skip'));
    s = await stepPk(s,choose(s));
    s = await stepPk(s,choose(s,'keep'));
    s = await stepPk(s,choose(s));
    s = await stepPk(s,{type:'undo'});
    s = await stepPk(s,{type:'finish'});
    const old = state();
    for (const id of ['m2-1','m2-6','m2-8']) files.statuses.set(id,'unknown');
    files.read.mockImplementation(uri => uri !== take('m2-5').uri);
    await expect(confirm(s,'m2-3')).rejects.toMatchObject({code:'unreadable'});
    expect(state()).toBe(old);
    files.read.mockClear().mockReturnValue(true);
    await confirm(s,'m2-3');
    expect(files.read.mock.calls.map(([uri]) => uri).sort()).toEqual(['m2-3','m2-4','m2-5'].map(id => take(id).uri));
  });
  it('暂跳、未比项明确损坏仍须重开，重试成功项重新纳入必读', async () => {
    let s = await open();
    s = await state().stepPk(s,choose(s,'skip'));
    s = await state().stepPk(s,choose(s,'keep'));
    s = await state().stepPk(s,{type:'finish'});
    files.statuses.set('m2-8','corrupt');
    await expect(confirm(s)).rejects.toMatchObject({code:'conflict'});
    files.statuses.clear();
    s = await state().stepPk(s,{type:'retry',retryId:'m2-1'});
    s = await state().stepPk(s,choose(s,'keep'));
    files.statuses.set('m2-1','unknown');
    await expect(confirm(s)).rejects.toMatchObject({code:'unreadable'});
    files.statuses.clear();
    await confirm(s);
    expect(shot().pk).toBeUndefined();
  });
});
