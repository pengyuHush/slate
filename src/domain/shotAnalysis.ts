import type { ClipRange, TrimEdge } from './clip';

export interface ShotIndex {
  // Presentation timestamps in ms, followed by the exclusive end of the video.
  frames: number[];
  cuts: number[];
}

// Native decoders emit triples: PTS, difference from previous frame, difference from two frames ago.
export function detectShots(samples: number[], duration: number): ShotIndex {
  if (samples.length < 6 || samples.length % 3 || !samples.every(Number.isFinite)) throw Error('无法读取视频帧');
  const frames: number[] = [];
  const cuts: number[] = [];
  for (let i = 0; i < samples.length; i += 3) {
    const ms = Math.round(samples[i]);
    if (ms >= duration) break;
    if (frames.length && ms < frames[frames.length - 1]) throw Error('帧时间顺序异常');
    if (frames[frames.length - 1] === ms) continue;
    frames.push(ms);
    const score = samples[i + 1];
    if (!i || score < 18) continue;
    // A -> flash -> A should produce neither boundary.
    if ((i >= 6 && samples[i - 2] >= 18 && samples[i + 2] < 9) ||
        (samples[i + 4] >= 18 && samples[i + 5] < 9)) continue;
    const nearby: number[] = [];
    for (let j = Math.max(3, i - 12); j <= Math.min(i + 12, samples.length - 3); j += 3) {
      if (j !== i) nearby.push(samples[j + 1]);
    }
    nearby.sort((a, b) => a - b);
    // A cut can lead into a fast pan. Estimate noise from the quieter side of the window.
    const baseline = nearby[Math.floor(nearby.length / 4)] ?? 0;
    const motion = nearby[Math.floor(nearby.length / 2)] ?? 0;
    if (score < baseline * 2.3 + 6 || score < motion * 1.35) continue;
    // A single cut may produce a two-frame spike. Keep the stronger boundary.
    if (cuts.length && samples[i - 3] != null && cuts[cuts.length - 1] === Math.round(samples[i - 3])) {
      if (score > samples[i - 2]) cuts[cuts.length - 1] = ms;
    } else cuts.push(ms);
  }
  if (frames.length < 2 || frames[0] > 250 || duration - frames[frames.length - 1] > 1000) {
    throw Error('帧索引不完整');
  }
  frames.push(duration);
  return { frames, cuts };
}

export function candidates({ frames, cuts }: ShotIndex): ClipRange[] {
  const bounds = [frames[0], ...cuts, frames[frames.length - 1]];
  return bounds.slice(1).map((endMs, i) => ({ startMs: bounds[i], endMs }));
}

export function nearestIndex(times: number[], ms: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo && ms - times[lo - 1] <= times[lo] - ms ? lo - 1 : lo;
}

export function frameAt(frames: number[], ms: number, delta = 0): number {
  return frames[Math.min(frames.length - 1, Math.max(0, nearestIndex(frames, ms) + delta))];
}

export function alignEdge(frames: number[], range: ClipRange, edge: TrimEdge, ms: number): ClipRange {
  const target = frameAt(frames, ms);
  if (edge === 'start') {
    return { ...range, startMs: target < range.endMs ? target : frameAt(frames, range.endMs, -1) };
  }
  return { ...range, endMs: target > range.startMs ? target : frameAt(frames, range.startMs, 1) };
}

export function snapCut(index: ShotIndex, ms: number): number {
  const cut = index.cuts[nearestIndex(index.cuts, ms)];
  return Math.abs(cut - ms) <= 40 ? cut : frameAt(index.frames, ms);
}
