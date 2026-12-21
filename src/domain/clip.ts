import type { Clip } from './types';

/** 名义帧长。素材没有帧率字段时，逐帧和最短时长都按约 30fps。 */
export const NOMINAL_FRAME_MS = 33;
/** 参考镜头最短时长：短于一帧的区间不能保存 */
export const MIN_CLIP_MS = NOMINAL_FRAME_MS;
/** 允许区间末尾超出源视频时长的容差（视频元数据与解码时长常有几十毫秒差） */
export const CLIP_END_TOLERANCE_MS = 50;

export interface ClipRange {
  startMs: number;
  endMs: number;
}

export const emptyRange = (): ClipRange => ({ startMs: 0, endMs: 0 });

/**
 * 计算「截取此刻」的区间。
 * 每段镜头的起点只来自这次「标记起点」，不沿用上一段的终点，所以多段可以盖住同一帧。
 * 没标记起点时从 0 开始；界面在没标记时不会直接截取。
 */
export function resolveCutRange(nowMs: number, markStartMs: number | null): ClipRange {
  const startMs = markStartMs ?? 0;
  return { startMs: Math.max(0, Math.round(startMs)), endMs: Math.max(0, Math.round(nowMs)) };
}

/** 起点和终点不分先后。覆盖的是两点之间的画面，两点落在同一帧时区间长度为 0。 */
export function spanRange(range: ClipRange): ClipRange {
  const a = Math.max(0, Math.round(range.startMs));
  const b = Math.max(0, Math.round(range.endMs));
  return a <= b ? { startMs: a, endMs: b } : { startMs: b, endMs: a };
}

export type RangeProblem = 'empty' | 'too-short' | 'negative' | 'out-of-bounds';

export interface RangeCheck {
  ok: boolean;
  problem?: RangeProblem;
  durationMs: number;
}

export function checkRange(range: ClipRange, durationMs: number, frames?: number[]): RangeCheck {
  const { startMs, endMs } = range;
  const duration = endMs - startMs;
  if (endMs <= startMs) return { ok: false, problem: 'negative', durationMs: duration };
  if (duration < NOMINAL_FRAME_MS && !(frames?.includes(startMs) && frames.includes(endMs))) return { ok: false, problem: 'too-short', durationMs: duration };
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

/** 把时间移动一帧，并夹在视频范围内。 */
export function stepFrame(ms: number, direction: -1 | 1, durationMs: number): number {
  const duration = Math.max(0, Math.round(durationMs));
  const next = Math.round(ms) + direction * NOMINAL_FRAME_MS;
  return Math.max(0, Math.min(duration, next));
}

export function localScale(width: number, durationMs: number): number {
  return width / Math.max(1, Math.min(2000, durationMs));
}

/** 缩放只影响手指位移对应的时间，不按速度吸附整秒。 */
export function dragTime(originMs: number, dx: number, scale: number, durationMs: number): number {
  if (scale <= 0) return originMs;
  return Math.max(0, Math.min(durationMs, Math.round(originMs + dx / scale)));
}

export function adjustBoundary(range: ClipRange, edge: TrimEdge, ms: number, durationMs: number): ClipRange {
  const limit = edge === 'start' ? Math.min(ms, range.endMs - MIN_CLIP_MS) : Math.max(ms, range.startMs + MIN_CLIP_MS);
  return moveTrimEdge(range, edge, limit, durationMs);
}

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
 * 两端互不限制，可以落在同一帧；只夹在视频范围内。最短时长在保存时再校验。
 */
export function moveTrimEdge(range: ClipRange, edge: TrimEdge, nextMs: number, durationMs: number): ClipRange {
  const duration = Math.max(0, Math.round(durationMs));
  const target = Math.max(0, Math.min(duration, Math.round(nextMs)));
  if (edge === 'start') return { startMs: target, endMs: range.endMs };
  return { startMs: range.startMs, endMs: target };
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
