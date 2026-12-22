import { expect, it } from 'vitest';
import { pkConflict, reducePk } from '../pk';
import { validateDb } from '../validateDb';
import { choose, pkFixture, pkStart } from './fixtures/pk';
import type { PkSession } from '../types';

it('PK04 旧库无需新增字段，正常重试、撤回、失效占位均可重启', () => {
  const f = pkFixture();
  expect(validateDb(f.db)).toBe(true);
  let s = pkStart(f);
  function check() {
    f.shot.pk = s;
    expect(validateDb(JSON.parse(JSON.stringify(f.db)))).toBe(true);
  }
  check();
  s = reducePk(s,choose(s,'skip')); check();
  s = reducePk(s,{type:'finish'}); check();
  s = reducePk(s,{type:'retry',retryId:'m2-1'}); check();
  s = reducePk(s,choose(s)); check();
  s = reducePk(s,{type:'undo'}); check();
  s = reducePk(s,{type:'backToResult'}); check();
  s = reducePk(s,{type:'continue'}); check();
  f.shot.pk = {id:'changed',seq:0,planId:s.planId,shotId:s.shotId,blocked:'damaged'};
  expect(validateDb(f.db)).toBe(true);
  Object.assign(f.shot.pk,{blocked:'other'});
  expect(validateDb(f.db)).toBe(false);
});

const damage: [string, (s: PkSession) => void][] = [
  ['错误归属', s => s.shotId = 'demo-shot-5'],
  ['错误版本', s => Object.assign(s,{version:2})],
  ['序号倒退', s => s.seq = 0],
  ['静音操作序号倒退', s => s.muted = true],
  ['非安全整数', s => s.seq = 2**53],
  ['上限错误', s => s.startLastTakeNo = 6],
  ['成员重复', s => s.roster[0].id = s.roster[1].id],
  ['请求重复', s => s.roster[0].requestId = s.roster[1].requestId],
  ['顺序错误', s => s.roster.reverse()],
  ['伪造星标', s => s.starId = null],
  ['伪造首选', s => s.basePreferredId = 'other'],
  ['伪造补拍', s => s.retake = true],
  ['旧评级缺失', s => s.oldRatings = []],
  ['无效评级', s => s.roster[0].rating = 'rejected'],
  ['非法文件大小', s => s.roster[0].sizeBytes = -1],
  ['重复位置', s => s.positions.push(s.positions[0])],
  ['位置越界', s => s.positions[0].id = 'other'],
  ['位置异常', s => s.positions[0].ms = 0.1],
  ['结束标记', s => Object.assign(s.turns[0].topPosition,{ended:1})],
  ['伪造重试', s => s.turns[0].fromRetry = true],
  ['虚构重试对象', s => { s.mode = 'retry'; s.retryId = 'm2-3'; }],
  ['旧位置泄漏 ID', s => Object.assign(s.turns[0].topPosition,{id:'m2-8'})],
  ['无法重放', s => s.turns[0].bottom = 'm2-8'],
  ['已跳过的对象不存在', s => { s.turns[0].bottom = 'other'; s.turns[0].move = 'skip'; }],
  ['未知操作', s => Object.assign(s.turns[0],{move:'pass'})],
  ['未知模式', s => Object.assign(s,{mode:'other'})],
  ['终局仍在决斗', s => { s.roster = s.roster.filter(m => m.id === 'm2-4' || m.id === 'm2-1');
    s.positions = s.positions.filter(m => m.id === 'm2-4' || m.id === 'm2-1'); }],
];
it.each(damage)('PK04 %s 只损坏暂存，核心库可读', (_,alter) => {
  const f = pkFixture();
  const s = pkStart(f);
  f.shot.pk = reducePk(s,choose(s));
  alter(f.shot.pk);
  expect(validateDb(f.db,true)).toBe(true);
  expect(validateDb(f.db)).toBe(false);
});

it('外部删除属于业务冲突，保留原会话解释缺失条次', () => {
  const f = pkFixture();
  f.shot.pk = pkStart(f);
  expect(pkConflict(f.db,f.shot.pk)).toBeNull();
  f.db.materials = f.db.materials.filter(m => m.id !== 'm2-3');
  expect(validateDb(f.db)).toBe(true);
  expect(pkConflict(f.db,f.shot.pk)).toContain('03');
});
