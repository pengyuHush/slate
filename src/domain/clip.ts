import type { Clip } from './types';

/** 参考镜头最短时长：短于这个值的区间视为误触 */
export const MIN_CLIP_MS = 800;
/** 允许区间末尾超出源视频时长的容差（视频元数据与解码时长常有几十毫秒差） */
export const CLIP_END_TOLERANCE_MS = 50;

export interface ClipRange {
  startMs: number;
  endMs: number;
}

export const emptyRange = (): ClipRange => ({ startMs: 0, endMs: 0 });

/**
 * 计算「截取此刻」的区间。
 * 规则（design.md 6.2 / 评审 Q5）：
 * - 已标记起点：区间 = [markStartMs, nowMs]
 * - 未标记起点：起点回退为上一次截取的终点（首个从 0 开始）
 */
export function resolveCutRange(nowMs: number, markStartMs: number | null, lastEndMs: number): ClipRange {
  const startMs = markStartMs ?? lastEndMs;
  return { startMs: Math.max(0, Math.round(startMs)), endMs: Math.max(0, Math.round(nowMs)) };
}

export type RangeProblem = 'empty' | 'too-short' | 'negative' | 'out-of-bounds';

export interface RangeCheck {
  ok: boolean;
  problem?: RangeProblem;
  durationMs: number;
}

export function checkRange(range: ClipRange, durationMs: number): RangeCheck {
  const { startMs, endMs } = range;
  const duration = endMs - startMs;
  if (endMs <= startMs) return { ok: false, problem: 'negative', durationMs: duration };
  if (duration < MIN_CLIP_MS) return { ok: false, problem: 'too-short', durationMs: duration };
  if (startMs < 0 || endMs > durationMs + CLIP_END_TOLERANCE_MS) {
    return { ok: false, problem: 'out-of-bounds', durationMs: duration };
  }
  return { ok: true, durationMs: duration };
}

/** 同一参考视频下一个镜头编号（1 基，不复用已删除编号） */
export function nextClipOrdinal(clips: Clip[], referenceId: string): number {
  const used = clips.filter((c) => c.referenceId === referenceId).length;
  return used + 1;
}

/** 参考区间是否已经播放到末尾（用于循环播放守卫，容差 32ms ≈ 2 帧） */
export const LOOP_END_TOLERANCE_MS = 32;

export function reachedEnd(currentMs: number, endMs: number): boolean {
  return currentMs >= endMs - LOOP_END_TOLERANCE_MS;
}

export type TrimEdge = 'start' | 'end';

/**
 * 把手指的屏幕横坐标换成视频时间。
 * 用轨道在窗口中的起点，不用相对圆点的 locationX，避免向后拖时跳回 0 秒。
 * 轨道还没测量到时返回 null，不能把这次触摸当成 0 秒。
 */
export function scrubMsFromPageX(
  pageX: number,
  originX: number,
  trackWidth: number,
  durationMs: number,
): number | null {
  if (!Number.isFinite(pageX) || !Number.isFinite(originX) || !(trackWidth > 0) || !(durationMs > 0)) return null;
  const ratio = Math.max(0, Math.min(1, (pageX - originX) / trackWidth));
  return ratio * durationMs;
}

/**
 * 拖动截取区间的一端。被拖的那一端停住，另一端不动。
 * 结果不会短于最短时长，也不会超出视频范围。
 */
export function moveTrimEdge(range: ClipRange, edge: TrimEdge, nextMs: number, durationMs: number): ClipRange {
  const duration = Math.max(0, Math.round(durationMs));
  const target = Math.max(0, Math.min(duration, Math.round(nextMs)));
  if (edge === 'start') {
    const maxStart = Math.max(0, Math.min(range.endMs - MIN_CLIP_MS, duration - MIN_CLIP_MS));
    return { startMs: Math.min(target, maxStart), endMs: range.endMs };
  }
  const minEnd = Math.min(duration, range.startMs + MIN_CLIP_MS);
  return { startMs: range.startMs, endMs: Math.max(target, minEnd) };
}

/** 命名卡打开时不允许把参考视频点成继续播放。 */
export function canResumePlayback(namingOpen: boolean): boolean {
  return !namingOpen;
}

/**
 * 命名结束后的播放头。
 * 保存：从本次终点继续自动播放，方便接着截下一段。
 * 取消：保持暂停，播放头留在原地。
 */
export function playbackAfterNaming(
  action: 'save' | 'cancel',
  endMs: number,
): { playing: boolean; seekToMs: number | null } {
  if (action === 'save') return { playing: true, seekToMs: Math.max(0, Math.round(endMs)) };
  return { playing: false, seekToMs: null };
}
