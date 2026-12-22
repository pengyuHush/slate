import { expect, it } from 'vitest';
import { reviewFixture, addTake } from './fixtures/review';
import { createReview, newReviewIds, normalizeReview, startNext } from '../review';
import { validateDb } from '../validateDb';
import { removeReference } from '../cascade';
import { changeTake, statusOf } from '../field';

it('R01 同镜固定条次、跨组，旧 V2 不要求初筛字段', () => {
  const db = reviewFixture();
  expect(validateDb(db)).toBe(true);
  const s = createReview(db, db.plans[0]!.id, null, 'unseen');
  expect(s.queue).toEqual([...[1,3,4,5,7,8,9,10,12,13,14,15].map(n => 'm2-' + n), 'm5-1']);
  expect(s.order).toEqual(s.queue);
  expect(validateDb(db)).toBe(true);
  expect(validateDb(removeReference(db, db.references[0]!.id).db)).toBe(true);
  db.plans[1]!.reviews = db.plans[0]!.reviews;
  expect(validateDb(db)).toBe(false);
});

it('R04 休眠队列剔除别处已处理的原片，单镜复看仍可进入', () => {
  const db = reviewFixture(), p = db.plans[0]!;
  const s = createReview(db, p.id, null, 'unseen');
  db.materials.find(m => m.id === 'm2-1')!.reviewed = true;
  normalizeReview(db, p.id, s);
  expect(s.queue[0]).toBe('m2-3');
  expect(createReview(db,p.id,'demo-shot-2','replay').queue[0]).toBe('m2-1');
  expect(createReview(db,p.id,'demo-shot-2','unseen').queue[0]).toBe('m2-3');
  expect(validateDb(db)).toBe(true);
});

it('R14 汇总保留旧项，仅播放两条新片', () => {
  const db = reviewFixture(), p = db.plans[0]!;
  const s = createReview(db, p.id, null, 'unseen');
  s.deferred = s.queue.splice(0,3).map((id,i) => ({id,reason: i===0?'skip':i===1?'later':'unreadable'}));
  db.materials.find(m => m.id === 'm2-4')!.availability = 'missing';
  db.materials.forEach(m => { if (s.queue.includes(m.id)) m.reviewed = true; });
  s.queue = [];
  const expected = [addTake(db,2),addTake(db,5)];
  expect(newReviewIds(db,p.id,s)).toEqual(expected);
  const next = startNext(db,p.id,s);
  expect(next.queue).toEqual(expected);
  expect(next.deferred).toEqual(s.deferred);
  expect(newReviewIds(db,p.id,next)).toEqual([]);
  expect(validateDb(db)).toBe(true);
});

it.each(['reject','rejected'] as const)('R13 淘汰只移除当条确认 %s', action => {
  const db = reviewFixture();
  const shot = changeTake(db,'m2-8','preferred');
  changeTake(db,'m2-9','pass');
  changeTake(db,'m2-8',action);
  expect(shot.confirmedIds).toEqual(['m2-9']);
  expect(statusOf(db,shot)).toBe('已通过');
  changeTake(db,'m2-9',action);
  expect(statusOf(db,shot)).toBe('待确认');
});
