import { describe, expect, it } from 'vitest';
import { markAvailability } from '../field';
import { createPk, derivePk, describePkResult, newPkCount, pkCandidates, reducePk } from '../pk';
import type { PkSession } from '../types';
import { choose, pkFixture, pkStart } from './fixtures/pk';
import { addTake } from './fixtures/review';

describe('PK03 固定名单与结果', () => {
  it('全筛仍按条次参赛，冻结开局历史最大条次，排除淘汰、缺失和坏片，不碰正式数据', () => {
    const {db,shot} = pkFixture();
    for (const m of db.materials) m.reviewed = true;
    db.materials.find(m => m.id === 'm2-8')!.rating = 'rejected';
    db.materials.find(m => m.id === 'm2-6')!.availability = 'missing';
    db.materials.find(m => m.id === 'm2-5')!.availability = 'corrupt';
    const before = JSON.stringify(db);
    const s = pkStart({db,shot}, {'m2-3':'unknown'});
    expect(s).toMatchObject({seq:0, mode:'duel', starId:'m2-4', startLastTakeNo:15});
    expect(s.roster.map(m => m.takeNo)).toEqual([1,3,4]);
    expect(derivePk(s)).toEqual({top:'m2-4',bottom:'m2-1',remaining:['m2-1','m2-3'],skipped:[],played:0,untested:2});
    expect(JSON.stringify(db)).toBe(before);
    db.materials.find(m => m.id === 'm2-6')!.availability = 'present';
    expect(newPkCount(db,s)).toBe(0);
    addTake(db,2);
    addTake(db,2,'rejected');
    expect(newPkCount(db,s)).toBe(1);
  });
  it('漏探、仅余一条、取消镜头都不可新开', () => {
    const {db,shot} = pkFixture();
    expect(() => createPk(db,shot.planId,shot.id,'p',new Map())).toThrow();
    const probes = new Map(pkCandidates(db,shot.id).map(m => [m.id, m.takeNo === 3 ? 'present' as const : 'missing' as const]));
    expect(() => createPk(db,shot.planId,shot.id,'p',probes)).toThrow(expect.objectContaining({code:'insufficient'}));
    shot.cancelled = true;
    expect(() => pkStart({db,shot})).toThrow(expect.objectContaining({code:'conflict'}));
  });
  it('原首选文件被排除则不戴星，结果仍说明旧条次去向', () => {
    const s = pkStart(pkFixture(), {'m2-4':'missing'});
    expect(s).toMatchObject({starId:null,basePreferredId:'m2-4'});
    expect(derivePk(s)).toMatchObject({top:'m2-1', bottom:'m2-3'});
    expect(describePkResult(reducePk(s,{type:'finish',ready:true})).messages).toContain('原首选第 04 条将转为备选');
  });
  it.each(['补拍','已找回','无星'])('%s 的旧条不戴星，再选时列出实际变化', kind => {
    const {db,shot} = pkFixture();
    const m = db.materials.find(t => t.id === 'm2-4')!;
    shot.confirmedIds = [];
    if (kind === '已找回') { markAvailability(db,m,'missing'); markAvailability(db,m,'present'); }
    if (kind === '补拍') shot.retakeRequested = true;
    if (kind === '无星') m.rating = 'pending';
    let s = pkStart({db,shot});
    expect(s.starId).toBeNull();
    s = reducePk(s,choose(s,'keep'));
    s = reducePk(s,choose(s));
    const result = describePkResult(reducePk(s,{type:'finish'}));
    expect(result.winnerId).toBe('m2-4');
    expect(result.messages.join()).toMatch(kind === '无星' ? /其他评级不变/ : /恢复首选资格/);
    if (kind === '补拍') expect(result.messages).toContain('确认后本镜通过，解除补拍');
  });
});

describe('PK04、PK11 可重放的判断和位置', () => {
  it('04 → 01 → 03 提前结束，继续、撤回还原两条的位置与片尾标记，保留静音', () => {
    const start = pkStart();
    const first = reducePk(start,choose(start));
    expect(derivePk(first)).toMatchObject({top:'m2-1', bottom:'m2-3'});
    expect(first.positions).toContainEqual({id:'m2-1', ms:9000, ended:true});
    const second = reducePk(first,choose(first));
    const result = reducePk(second,{type:'finish'});
    expect(derivePk(result)).toMatchObject({top:'m2-3', bottom:null, played:2, untested:3});
    expect(describePkResult(result)).toMatchObject({canConfirm:true, winnerId:'m2-3', played:2, untested:3});
    expect(derivePk(reducePk(result,{type:'continue'}))).toEqual(derivePk(second));
    const mute = reducePk(result,{type:'mute',muted:true,positions:[{id:'m2-3',ms:100,ended:false}]});
    const undo = reducePk(mute,{type:'undo'});
    expect(undo).toMatchObject({seq:5, muted:true, mode:'duel'});
    expect(derivePk(undo)).toEqual(derivePk(first));
    expect(undo.positions).toEqual(expect.arrayContaining(choose(first).positions!));
    expect(start.turns).toEqual([]);
    expect(reducePk(undo,{type:'mute',muted:true})).toBe(undo);
    const rewind = reducePk(undo,{type:'undo'});
    expect(rewind.positions).toEqual(expect.arrayContaining(choose(start).positions!));
  });
  it('未就绪和错误配对不可判断，错误位置不落盘，零轮需主动完成且首对可看', () => {
    const s = pkStart();
    const move = choose(s);
    for (const patch of [{top:'other'},{ready:false},{positions:[]},{positions:[...move.positions!,move.positions![0]]}]) {
      expect(() => reducePk(s,{...move,...patch})).toThrow();
    }
    for (const patch of [{id:'m2-3'},{ms:-1},{ms:0.5},{ms:Infinity},{ended:1 as unknown as boolean}]) {
      expect(() => reducePk(s,{type:'checkpoint', positions:[{...move.positions![0],...patch}]})).toThrow();
    }
    const saved = reducePk(s,{type:'checkpoint', positions:move.positions});
    expect(saved.seq).toBe(1);
    expect(reducePk(saved,{type:'checkpoint', positions:move.positions})).toBe(saved);
    expect(() => reducePk(s,{type:'finish'})).toThrow();
    expect(() => reducePk(s,{...move,type:'skip'})).toThrow();
    expect(describePkResult(reducePk(s,{type:'finish',ready:true})).canConfirm).toBe(true);
    expect(() => reducePk(s,{type:'undo'})).toThrow();
    expect(() => reducePk(s,{type:'continue'})).toThrow();
    expect(() => reducePk(s,{type:'mute'})).toThrow();
  });
  it('跳过项不判负，全部跳过无确认，重试失败、成功及撤回都不重复计数', () => {
    let s = pkStart();
    const all = derivePk(s).remaining;
    for (const id of all) {
      expect(derivePk(s).bottom).toBe(id);
      s = reducePk(s,choose(s,'skip'));
    }
    expect(s.mode).toBe('result');
    expect(derivePk(s)).toMatchObject({skipped:all, played:0, untested:5});
    expect(describePkResult(s).canConfirm).toBe(false);
    expect(() => reducePk(s,{type:'continue'})).toThrow();
    expect(() => reducePk(s,{type:'retry',retryId:'m2-4'})).toThrow();
    const retry = reducePk(s,{type:'retry',retryId:all[2]});
    expect(reducePk(retry,choose(retry,'skip')).turns).toEqual(s.turns);
    expect(reducePk(retry,{type:'backToResult'}).mode).toBe('result');
    const won = reducePk(retry,choose(retry));
    expect(won.mode).toBe('result');
    expect(derivePk(won)).toMatchObject({top:all[2], skipped:all.filter(id => id !== all[2]), played:1, untested:4});
    expect(describePkResult(won).canConfirm).toBe(true);
    const undo = reducePk(won,{type:'undo'});
    expect(undo).toMatchObject({mode:'retry',retryId:all[2]});
    expect(derivePk(undo)).toEqual(derivePk(retry));
    expect(derivePk(reducePk(undo,{type:'undo'})).bottom).toBe(all[4]);
  });
  it('提前结束后重试一条，成功后仍可继续剩余普通队列', () => {
    const s = pkStart();
    const result = reducePk(reducePk(s,choose(s,'skip')),{type:'finish',ready:true});
    expect(describePkResult(result).canConfirm).toBe(false);
    const retry = reducePk(result,{type:'retry',retryId:'m2-1'});
    const won = reducePk(retry,choose(retry));
    expect(won.mode).toBe('result');
    expect(derivePk(reducePk(won,{type:'continue'}))).toMatchObject({top:'m2-1',bottom:'m2-3',played:1});
  });
  it('六条全部选择及提前结束路径可逆，十五条连续判断后退到底', () => {
    function visit(s: PkSession, history: PkSession[], exhaustive: boolean) {
      const view = derivePk(s);
      expect(view.played + view.untested).toBe(s.roster.length - 1);
      expect(new Set([view.top,...view.remaining]).size).toBe(1 + view.remaining.length);
      expect(s.mode).toBe(view.remaining.length ? 'duel' : 'result');
      let result = s.mode === 'result' ? s : reducePk(s,{type:'finish',ready:true});
      for (const before of [...history].reverse()) {
        result = reducePk(result,{type:'undo'});
        expect(derivePk(result)).toEqual(derivePk(before));
      }
      if (!view.remaining.length) return;
      visit(reducePk(s,choose(s)), [...history,s], exhaustive);
      if (exhaustive) visit(reducePk(s,choose(s,'keep')), [...history,s], exhaustive);
    }
    visit(pkStart(),[],true);
    visit(pkStart(pkFixture(true)),[],false);
  });
});
