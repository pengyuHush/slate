import { expect, it } from 'vitest';
import { reviewGesture } from '../reviewGesture';

const start = { x: 100, y: 100, width: 300, height: 400, fingers: 1 };
it('以释放时的距离和方向判断，回拉和斜滑不提交', () => {
  expect(reviewGesture(start, 56, 0)).toBe('backup');
  expect(reviewGesture(start, -56, 0)).toBe('rejected');
  expect(reviewGesture(start, 0, 56)).toBe('skip');
  expect(reviewGesture(start, 40, -60)).toBe('preferred');
  expect(reviewGesture(start, 41, -60)).toBeNull();
  expect(reviewGesture(start, 55, 0)).toBeNull();
  expect(reviewGesture(start, 0, 0)).toBeNull();
});
it('排除系统边缘、进度条、多指与中断', () => {
  for (const change of [{ x: 23 }, { x: 280 }, { y: 420 }, { fingers: 2 }]) {
    expect(reviewGesture({ ...start, ...change }, 80, 0)).toBeNull();
  }
  expect(reviewGesture(null, 80, 0)).toBeNull();
});
