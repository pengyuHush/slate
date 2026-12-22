import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reviewFixture, addTake } from '../../domain/__tests__/fixtures/review';
import { makeCommit } from '../commit';
import { reviewActions, type ReviewUndo } from '../reviewActions';
import { getReview } from '../../domain/review';
import { validateDb } from '../../domain/validateDb';
import { changeTake, markAvailability } from '../../domain/field';
import { saveDb } from '../../lib/db';

vi.mock('../../lib/db', () => ({ saveDb: vi.fn(async () => {}) }));
beforeEach(() => vi.clearAllMocks());

async function setup(at = 'm2-8', short = false) {
  let db = reviewFixture();
  const p = db.plans[0]!.id;
  for (const m of db.materials) if (m.shotId === 'demo-shot-2' && m.takeNo < Number(at.split('-')[1])) m.reviewed=true;
  if (short) for (const m of db.materials) if (m.shotId === 'demo-shot-2' && m.takeNo >= 12) m.reviewed = true;
  let undo: ReviewUndo | null = null;
  const commit = makeCommit(() => db, value => {
    expect(validateDb(value)).toBe(true);
    db = value;
  }, () => {});
  const actions = reviewActions(commit, () => undo, u => {undo=u;}, vi.fn());
  const id = await actions.openReview(p,null,'unseen');
  const session = () => getReview(db,id)!;
  const take = (key: string) => db.materials.find(m => m.id === key)!;
  const act = (action: Parameters<typeof actions.reviewStep>[3], old?: string) =>
    actions.reviewStep(id,session().step,session().queue[0]!,action,old);
  return { actions, p, id, session, take, act, commit, db: () => db };
}

it('R02 首选替换冲突不推进，撤销恢复两条和确认', async () => {
  const {act,take,actions,id,session,db} = await setup();
  await act('preferred');
  expect(session().queue[0]).toBe('m2-9');
  await expect(act('preferred')).rejects.toMatchObject({preferredId:'m2-8'});
  expect(session().step).toBe(1);
  await act('preferred','m2-8');
  expect(take('m2-8').rating).toBe('backup');
  await actions.undoReview(id,session().step);
  expect(take('m2-8')).toMatchObject({rating:'preferred',reviewed:true});
  expect(take('m2-9')).toMatchObject({rating:'pending',reviewed:false});
  expect(db().shots.find(s => s.id==='demo-shot-2')?.confirmedIds).toEqual(['m2-8']);
});

it('R03 跨镜撤销仅一次，单条跳过可以主动取回', async () => {
  const {act,actions,id,session} = await setup('m2-15');
  await act('skip');
  expect(session().queue[0]).toBe('m5-1');
  await actions.undoReview(id,session().step);
  await expect(actions.undoReview(id,session().step)).rejects.toThrow();
  expect(session().queue[0]).toBe('m2-15');
  await act('skip');
  await act('backup');
  await actions.revisit(id,session().step,'skip');
  expect(session().queue).toEqual(['m2-15']);
});

it('R05 双击、旧事件与写失败不会重复推进', async () => {
  const {act,take,session,actions,id} = await setup();
  vi.mocked(saveDb).mockRejectedValueOnce(Error('disk'));
  await expect(act('preferred')).rejects.toThrow('disk');
  expect(take('m2-8').reviewed).toBe(false);
  const attempts = await Promise.allSettled([act('backup'),act('backup')]);
  expect(attempts.map(a => a.status)).toEqual(['fulfilled','rejected']);
  await actions.undoReview(id,session().step);
  await expect(actions.reviewStep(id,0,'m2-8','backup')).rejects.toThrow();
  expect(session().queue[0]).toBe('m2-8');
});

it('R06 主动补拍、原首选降级和历史缺失标记一起撤销', async () => {
  const {act,actions,id,session,commit,db,take} = await setup();
  await commit(d => {
    const shot = changeTake(d,'m2-7','preferred');
    markAvailability(d,d.materials.find(m=>m.id==='m2-7')!,'missing');
    shot.retakeRequested = true;
  });
  await act('preferred');
  expect(take('m2-7').ratingBeforeLoss).toBeUndefined();
  await commit(d => { d.materials[0]!.thumbUri = 'late'; });
  await actions.undoReview(id,session().step);
  expect(take('m2-7').ratingBeforeLoss).toBe('preferred');
  expect(db().shots.find(s=>s.id==='demo-shot-2')?.retakeRequested).toBe(true);
  expect(db().materials[0]!.thumbUri).toBe('late');
});

it('R09–R11 快捷跳转后撤销不撤首选，关闭后保留断点', async () => {
  const {act,take,actions,id,session,p} = await setup();
  await act('preferred');
  await act('later');
  expect(session().queue[0]).toBe('m5-1');
  expect(session().deferred).toHaveLength(6);
  await actions.undoReview(id,session().step);
  expect(session().queue[0]).toBe('m2-9');
  expect(take('m2-8').rating).toBe('preferred');
  await act('later');
  await actions.closeReview(id);
  expect(await actions.openReview(p,null,'unseen')).toBe(id);
  expect(session().queue[0]).toBe('m5-1');
  await expect(actions.undoReview(id,session().step)).rejects.toThrow();
});

it('R14 旧会话不能重复换轮，新增队列不重播缺片', async () => {
  const {act,actions,id,session,commit,db} = await setup('m2-15');
  await act('unreadable');
  await act('skip');
  await commit(d => addTake(d,2));
  const step = session().step;
  const next = await actions.startNextReview(id,step);
  await expect(actions.startNextReview(id,step)).rejects.toThrow();
  expect(getReview(db(),next)?.queue).toEqual(['m2-16']);
  expect(getReview(db(),next)?.deferred).toHaveLength(2);
});

it('外部改评后不能覆盖新选择', async () => {
  const {act,actions,id,session,commit,take} = await setup();
  await act('preferred');
  await commit(d => changeTake(d,'m2-9','preferred'));
  await expect(actions.undoReview(id,session().step)).rejects.toThrow();
  expect(take('m2-9').rating).toBe('preferred');
});

describe('PK02 初筛与首选相互独立', () => {
  const shotId = 'demo-shot-2';
  it('保留当前赢家只标已筛，撤销回到确认后，同一步只消费一次', async () => {
    const { act, commit, session, actions, id, take, db } = await setup();
    await expect(act('keepPreferred')).rejects.toThrow('首选');
    await commit(d => changeTake(d, 'm2-8', 'preferred'));
    const before = structuredClone(session());
    const shot = db().shots.find(s => s.id === shotId)!;
    const clicks = await Promise.allSettled([act('keepPreferred'), act('keepPreferred')]);
    expect(clicks.map(c => c.status)).toEqual(['fulfilled', 'rejected']);
    expect(take('m2-8')).toMatchObject({ rating: 'preferred', reviewed: true });
    expect(session()).toMatchObject({ step: 1, shortcutShotId: shotId, queue: before.queue.slice(1) });
    expect(db().shots.find(s => s.id === shotId)).toEqual(shot);
    await actions.undoReview(id, session().step);
    expect(session()).toEqual({ ...before, step: 2 });
    expect(take('m2-8')).toMatchObject({ rating: 'preferred', reviewed: false });
  });

  it('队列后面的 09 获胜后仍轮到 09，复看时也可保留已筛的赢家', async () => {
    const { act, commit, session, actions, p, db, take } = await setup();
    await commit(d => changeTake(d, 'm2-9', 'preferred'));
    await act('backup');
    expect(session().queue[0]).toBe('m2-9');
    await act('keepPreferred');
    expect(take('m2-9')).toMatchObject({ rating: 'preferred', reviewed: true });
    const replay = await actions.openReview(p, shotId, 'replay');
    await commit(d => changeTake(d, 'm2-1', 'preferred'));
    await actions.reviewStep(replay, 0, 'm2-1', 'keepPreferred');
    expect(getReview(db(), replay)?.queue[0]).toBe('m2-3');
    expect(take('m2-1')).toMatchObject({ rating: 'preferred', reviewed: true });
    expect(session().queue[0]).toBe('m2-10');
  });

  it.each(['backup', 'rejected'] as const)('%s 降级先说明后果，相关确认变化重新提示，撤销还原确认', async action => {
    const { act, commit, session, actions, id, take, db } = await setup();
    await commit(d => changeTake(d, 'm2-8', 'preferred'));
    const before = db();
    const first = await act(action).catch(e => e);
    expect(first).toMatchObject({demotion: { preferredId: 'm2-8', action }});
    expect(first.message).toContain(action === 'backup' ? '已通过' : '待确认');
    expect(first.message).toContain('交付');
    expect(db()).toBe(before);
    const accept = (demotion: typeof first.demotion) =>
      actions.reviewStep(id, 0, 'm2-8', action, null, { demotion });
    await commit(d => changeTake(d, 'm2-9', 'confirm'));
    const second = await accept(first.demotion).catch(e => e);
    expect(second.message).toContain('已通过');
    expect(session().queue[0]).toBe('m2-8');
    await accept(second.demotion);
    expect(take('m2-8')).toMatchObject({ rating: action, reviewed: true });
    const confirmed = () => db().shots.find(s => s.id === shotId)!.confirmedIds;
    expect(confirmed()).toEqual(action === 'backup' ? ['m2-8','m2-9'] : ['m2-9']);
    await actions.undoReview(id, session().step);
    expect(take('m2-8')).toMatchObject({ rating: 'preferred', reviewed: false });
    expect(confirmed()).toEqual(['m2-8','m2-9']);
  });

  it('换星后旧降级请求不能操作原首选', async () => {
    const { act, commit, session, actions, id, take } = await setup();
    await commit(d => changeTake(d, 'm2-8', 'preferred'));
    const request = await act('rejected').catch(e => e);
    expect(request).toHaveProperty('demotion');
    await commit(d => changeTake(d, 'm2-9', 'preferred'));
    await expect(actions.reviewStep(id, 0, 'm2-8', 'rejected', null, {demotion: request.demotion})).rejects.toThrow('首选');
    expect(session().queue[0]).toBe('m2-8');
    expect(take('m2-8')).toMatchObject({rating:'backup',reviewed:false});
  });

  it.each([false, true])('同镜 10 胜，08 处理后旧点击失效，09 可跳转，短队列 %s', async short => {
    const { act, commit, session, actions, id, take } = await setup('m2-8', short);
    await commit(d => changeTake(d, 'm2-10', 'preferred'));
    const receipt = { sessionId: id, shotId, winnerId: 'm2-10' };
    const later = (step:number, current:string) => actions.reviewStep(id,step,current,'later',null,{receipt});
    await act(short ? 'skip' : 'backup');
    expect(session().queue[0]).toBe('m2-9');
    await expect(later(0, 'm2-8')).rejects.toThrow('进度');
    await expect(later(1, 'm2-8')).rejects.toThrow('本条');
    await later(1, 'm2-9');
    expect(session().queue[0]).toBe('m5-1');
    expect(session().deferred.filter(d => d.reason === 'later').map(d => d.id))
      .toEqual((short ? [9,10] : [9,10,12,13,14,15]).map(n => 'm2-' + n));
    expect(take('m2-8').reviewed).toBe(!short);
    if (short) expect(session().deferred[0]).toEqual({id:'m2-8', reason:'skip'});
  });

  it.each(['m2-7','m2-8'])('已筛或暂跳的 %s 胜出，不插回队列', async winnerId => {
    const { act, commit, session, actions, id, take } = await setup();
    await act('skip');
    await commit(d => changeTake(d, winnerId, 'preferred'));
    await actions.reviewStep(id, 1, 'm2-9', 'later', null, {receipt:{sessionId:id,shotId,winnerId}});
    expect(session().deferred[0]).toEqual({id:'m2-8', reason:'skip'});
    expect(session().queue[0]).toBe('m5-1');
    expect(take(winnerId).reviewed).toBe(winnerId === 'm2-7');
  });

  it('有旧快捷位也不能接受过期 PK 回执', async () => {
    const { act, session, actions, id } = await setup();
    await act('preferred');
    const valid = { sessionId: id, shotId, winnerId: 'm2-8' };
    for (const stale of [{winnerId:'m2-10'}, {shotId:'demo-shot-5'}, {sessionId:'old'}]) {
      const receipt = { ...valid, ...stale };
      await expect(actions.reviewStep(id,1,'m2-9','later',null,{receipt})).rejects.toThrow('首选');
    }
    expect(session().queue[0]).toBe('m2-9');
    await act('later');
    expect(session().queue[0]).toBe('m5-1');
  });
});
