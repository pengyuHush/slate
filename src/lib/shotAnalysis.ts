import { File, Paths } from 'expo-file-system';
import native from '../../modules/shot-analysis';
import { detectShots, frameAt, type ShotIndex } from '../domain/shotAnalysis';
import type { ReferenceVideo } from '../domain/types';

const jobs = new Map<string, Promise<ShotIndex>>();
let queue = Promise.resolve();

export function analyze(video: ReferenceVideo): Promise<ShotIndex> {
  const key = video.id + '-' + video.createdAt;
  const existing = jobs.get(key);
  if (existing) return existing;
  const task = queue.then(async () => {
    const cache = new File(Paths.cache, 'shots-v2-' + key + '.json');
    try {
      if (cache.exists) {
        const result: ShotIndex = JSON.parse(await cache.text());
        const { frames, cuts } = result;
        if (frames.length > 2 && frames[frames.length - 1] === video.durationMs &&
            frames.every((v, i) => Number.isInteger(v) && v >= 0 && (!i || v > frames[i - 1])) &&
            cuts.every((v, i) => v > (i ? cuts[i - 1] : frames[0]) && v < video.durationMs && frameAt(frames, v) === v)) return result;
      }
    } catch { /* Cache files can be purged while the app is running. */ }
    if (!native) throw Error('需要包含离线分析模块的新版安装包');
    const result = detectShots(await native.scan(video.uri), video.durationMs);
    try {
      cache.create({ overwrite: true });
      await cache.write(JSON.stringify(result));
    } catch { /* Continue with the in-memory result when storage is full. */ }
    return result;
  }).finally(() => jobs.delete(key));
  jobs.set(key, task);
  queue = task.then(() => undefined, () => undefined);
  return task;
}
