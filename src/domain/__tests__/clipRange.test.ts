import { describe, expect, it } from 'vitest';
import {
  canResumePlayback,
  checkRange,
  MIN_CLIP_MS,
  moveTrimEdge,
  nextClipOrdinal,
  playbackAfterNaming,
  reachedEnd,
  resolveCutRange,
} from '../clip';
import type { Clip } from '../types';

const clip = (id: string, referenceId: string): Clip => ({
  id,
  referenceId,
  name: id,
  startMs: 0,
  endMs: 1000,
  tagId: null,
  createdAt: 0,
});

describe('resolveCutRange', () => {
  it('标记过起点时用起点', () => {
    expect(resolveCutRange(20000, 12000, 0)).toEqual({ startMs: 12000, endMs: 20000 });
  });

  it('没标记起点时回退到上一次截取终点', () => {
    expect(resolveCutRange(9000, null, 4000)).toEqual({ startMs: 4000, endMs: 9000 });
  });

  it('首个镜头从 0 开始', () => {
    expect(resolveCutRange(5000, null, 0)).toEqual({ startMs: 0, endMs: 5000 });
  });
});

describe('checkRange', () => {
  it('正常区间通过', () => {
    expect(checkRange({ startMs: 1000, endMs: 5000 }, 84000)).toMatchObject({ ok: true, durationMs: 4000 });
  });

  it('低于最小时长被拒', () => {
    expect(checkRange({ startMs: 0, endMs: MIN_CLIP_MS - 1 }, 84000)).toMatchObject({ ok: false, problem: 'too-short' });
  });

  it('起止倒置被拒', () => {
    expect(checkRange({ startMs: 5000, endMs: 5000 }, 84000)).toMatchObject({ ok: false, problem: 'negative' });
  });

  it('超出源视频时长（含 50ms 容差）被拒', () => {
    expect(checkRange({ startMs: 1000, endMs: 90000 }, 84000)).toMatchObject({ ok: false, problem: 'out-of-bounds' });
    expect(checkRange({ startMs: 1000, endMs: 84040 }, 84000)).toMatchObject({ ok: true });
  });
});

describe('nextClipOrdinal', () => {
  it('按参考视频分别计数', () => {
    const clips = [clip('c1', 'ref-1'), clip('c2', 'ref-1'), clip('c3', 'ref-2')];
    expect(nextClipOrdinal(clips, 'ref-1')).toBe(3);
    expect(nextClipOrdinal(clips, 'ref-2')).toBe(2);
    expect(nextClipOrdinal(clips, 'ref-9')).toBe(1);
  });
});

describe('moveTrimEdge', () => {
  const range = { startMs: 12000, endMs: 20000 };

  it('拖起点时停在终点前 0.8 秒', () => {
    expect(moveTrimEdge(range, 'start', 19900, 84000)).toEqual({ startMs: 19200, endMs: 20000 });
  });

  it('拖起点可以提前，终点不动', () => {
    expect(moveTrimEdge(range, 'start', 1000, 84000)).toEqual({ startMs: 1000, endMs: 20000 });
  });

  it('拖终点不能越过视频末尾', () => {
    expect(moveTrimEdge(range, 'end', 90000, 84000)).toEqual({ startMs: 12000, endMs: 84000 });
  });

  it('拖终点不能把区间收得短于 0.8 秒', () => {
    expect(moveTrimEdge(range, 'end', 12100, 84000)).toEqual({ startMs: 12000, endMs: 12800 });
  });
});

describe('playbackAfterNaming', () => {
  it('保存后停在本次终点', () => {
    expect(playbackAfterNaming('save', 20000.4)).toEqual({ playing: false, seekToMs: 20000 });
  });

  it('取消后不移动播放头', () => {
    expect(playbackAfterNaming('cancel', 20000)).toEqual({ playing: false, seekToMs: null });
  });
});

describe('canResumePlayback', () => {
  it('命名期间不能继续播放', () => {
    expect(canResumePlayback(true)).toBe(false);
    expect(canResumePlayback(false)).toBe(true);
  });
});

describe('reachedEnd', () => {
  it('到达区间末尾返回 true', () => {
    expect(reachedEnd(8000, 8000)).toBe(true);
    expect(reachedEnd(7980, 8000)).toBe(true);
    expect(reachedEnd(7000, 8000)).toBe(false);
  });
});
