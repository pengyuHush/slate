import { describe, expect, it } from 'vitest';
import { alignEdge, candidates, detectShots, frameAt, snapCut } from '../shotAnalysis';
import { checkRange } from '../clip';

describe('离线切镜', () => {
  it('保留短镜头，忽略单帧闪白及连续运镜', () => {
    const scores = [0, 2, 2, 2, 61, 3, 3, 63, 2, 2, 95, 95, 2, 2, 2, 2, 25, 27, 23, 26, 22];
    const index = detectShots(scores.flatMap((score, i) => [i * 33, score, i === 11 ? 3 : 40]), 693);
    expect(index.cuts).toEqual([132, 231]);
    expect(candidates(index)).toEqual([
      { startMs: 0, endMs: 132 }, { startMs: 132, endMs: 231 }, { startMs: 231, endMs: 693 },
    ]);
    expect(snapCut(index, 160)).toBe(132);
    expect(snapCut(index, 178)).toBe(165);
  });

  it('可变帧率按显示时间移动，60fps 的单帧可保存，边界不交叉', () => {
    const frames = [0, 17, 33, 50, 91, 132, 149];
    expect(frameAt(frames, 0, 5)).toBe(132);
    expect(frameAt(frames, 91, -1)).toBe(50);
    const range = { startMs: 17, endMs: 33 };
    expect(alignEdge(frames, range, 'end', 0)).toEqual(range);
    expect(alignEdge(frames, range, 'start', 149)).toEqual(range);
    expect(checkRange(range, 149, frames).ok).toBe(true);
    expect(checkRange({ ...range, startMs: 18 }, 149, frames).ok).toBe(false);
  });

  it('不对不完整、无序的解码结果生成候选', () => {
    expect(() => detectShots([], 100)).toThrow();
    expect(() => detectShots([0, 0, 0, 50, 1, 1, 33, 1, 1], 100)).toThrow();
    expect(() => detectShots([0, 0, 0, 17, 1, 1], 84000)).toThrow();
  });
});
