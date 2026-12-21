import { describe, expect, it } from 'vitest';
import {
  canResumePlayback,
  checkRange,
  moveTrimEdge,
  NOMINAL_FRAME_MS,
  scrubMsFromPageX,
  dragTime,
  localScale,
  adjustBoundary,
  stepFrame,
  nextClipOrdinal,
  playbackAfterNaming,
  reachedEnd,
  resolveCutRange,
  spanRange,
} from '../clip';
import { formatFrameClock } from '../format';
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
  it('标记过起点时只用这次起点', () => {
    expect(resolveCutRange(20000, 12000)).toEqual({ startMs: 12000, endMs: 20000 });
  });

  it('没标记起点时从 0 开始，不沿用上一段终点', () => {
    expect(resolveCutRange(9000, null)).toEqual({ startMs: 0, endMs: 9000 });
  });
});

describe('spanRange', () => {
  it('起点晚于终点时仍覆盖两点之间的画面', () => {
    expect(spanRange({ startMs: 20000, endMs: 12000 })).toEqual({ startMs: 12000, endMs: 20000 });
  });

  it('两点落在同一帧时区间长度为 0', () => {
    expect(spanRange({ startMs: 12000.4, endMs: 12000 })).toEqual({ startMs: 12000, endMs: 12000 });
  });
});

describe('checkRange', () => {
  it('正常区间通过', () => {
    expect(checkRange({ startMs: 1000, endMs: 5000 }, 84000)).toMatchObject({ ok: true, durationMs: 4000 });
  });

  it('低于一帧被拒', () => {
    expect(checkRange({ startMs: 0, endMs: NOMINAL_FRAME_MS - 1 }, 84000)).toMatchObject({ ok: false, problem: 'too-short' });
  });

  it('刚好一帧可以通过', () => {
    expect(checkRange({ startMs: 1000, endMs: 1000 + NOMINAL_FRAME_MS }, 84000)).toMatchObject({
      ok: true,
      durationMs: NOMINAL_FRAME_MS,
    });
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

describe('scrubMsFromPageX', () => {
  it('按轨道窗口坐标换算，手指在圆点中心对应该时间', () => {
    const originX = 100;
    const width = 200;
    const duration = 53000;
    const atMs = 22000;
    const thumbCenter = originX + (atMs / duration) * width;
    expect(scrubMsFromPageX(originX, originX, width, duration)).toBe(0);
    expect(scrubMsFromPageX(200, originX, width, duration)).toBeCloseTo(26500, 5);
    expect(scrubMsFromPageX(thumbCenter, originX, width, duration)).toBeCloseTo(atMs, 5);
  });

  it('轨道还没测量到时不把触摸当成 0 秒', () => {
    expect(scrubMsFromPageX(120, 0, 0, 53000)).toBeNull();
  });
});

describe('moveTrimEdge', () => {
  const range = { startMs: 12000, endMs: 20000 };

  it('拖起点可以落到和终点同一帧，终点不动', () => {
    expect(moveTrimEdge(range, 'start', 20000, 84000)).toEqual({ startMs: 20000, endMs: 20000 });
  });

  it('拖起点可以越过终点，终点不动', () => {
    expect(moveTrimEdge(range, 'start', 30000, 84000)).toEqual({ startMs: 30000, endMs: 20000 });
  });

  it('拖起点可以提前，终点不动', () => {
    expect(moveTrimEdge(range, 'start', 1000, 84000)).toEqual({ startMs: 1000, endMs: 20000 });
  });

  it('拖终点不能越过视频末尾', () => {
    expect(moveTrimEdge(range, 'end', 90000, 84000)).toEqual({ startMs: 12000, endMs: 84000 });
  });

  it('拖终点可以落到和起点同一帧，起点不动', () => {
    expect(moveTrimEdge(range, 'end', 12000, 84000)).toEqual({ startMs: 12000, endMs: 12000 });
  });
});

describe('stepFrame', () => {
  it('向后一帧，到视频末尾时夹住', () => {
    expect(stepFrame(1000, 1, 84000)).toBe(1033);
    expect(stepFrame(83990, 1, 84000)).toBe(84000);
  });

  it('向前一帧，到开头时夹住', () => {
    expect(stepFrame(10, -1, 84000)).toBe(0);
  });
});

describe('局部胶片条', () => {
  it('默认两秒一屏，拖动保留毫秒，短视频不越界', () => {
    const scale = localScale(360, 30000);
    expect(dragTime(5100, 54, scale, 30000)).toBe(5400);
    expect(dragTime(5100, -54, scale, 30000)).toBe(4800);
    expect(localScale(360, 900)).toBe(0.4);
    expect(dragTime(0, -1, scale, 900)).toBe(0);
    expect(dragTime(899, 45, scale, 900)).toBe(900);
  });

  it('单独拖动一端至少保留一个步长', () => {
    const range = { startMs: 5100, endMs: 5400 };
    expect(adjustBoundary(range, 'start', 5500, 8000)).toEqual({ startMs: 5367, endMs: 5400 });
    expect(adjustBoundary(range, 'end', 100, 8000)).toEqual({ startMs: 5100, endMs: 5133 });
  });
});

describe('formatFrameClock', () => {
  it('秒内第 8 帧显示为 00:12:08', () => {
    expect(formatFrameClock(12000 + 8 * NOMINAL_FRAME_MS)).toBe('00:12:08');
  });
});

describe('playbackAfterNaming', () => {
  it('保存后从本次终点继续播放', () => {
    expect(playbackAfterNaming('save', 20000.4)).toEqual({ playing: true, seekToMs: 20000 });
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
