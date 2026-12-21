import { beforeEach, describe, expect, it, vi } from 'vitest';
import { analyze } from '../shotAnalysis';

const fixture = vi.hoisted(() => ({
  cache: new Map<string, string>(),
  scan: vi.fn(async () => [0, 0, 0, 17, 3, 0, 33, 67, 68, 50, 2, 65]),
}));

vi.mock('../../../modules/shot-analysis', () => ({ default: { scan: fixture.scan } }));
vi.mock('expo-file-system', () => ({
  Paths: { cache: 'cache' },
  File: class {
    constructor(_dir: string, private key: string) {}
    get exists() { return fixture.cache.has(this.key); }
    async text() { return fixture.cache.get(this.key); }
    create() {}
    async write(value: string) { fixture.cache.set(this.key, value); }
  },
}));

const video = {
  id: 'one', planId: 'plan', uri: 'file:///test.mp4', createdAt: 1, durationMs: 67,
  width: 160, height: 96, title: 'test', thumbUri: null,
};

describe('本机镜头索引', () => {
  beforeEach(() => {
    fixture.cache.clear();
    fixture.scan.mockClear();
  });

  it('导入和打开页面复用同一个任务，再打开读取缓存', async () => {
    const first = analyze(video);
    expect(analyze(video)).toBe(first);
    expect(await first).toEqual({ frames: [0, 17, 33, 50, 67], cuts: [33] });
    expect(await analyze(video)).toEqual(await first);
    expect(fixture.scan).toHaveBeenCalledTimes(1);
  });

  it('解码失败后能重试，损坏缓存能重建', async () => {
    fixture.scan.mockRejectedValueOnce(Error('decode'));
    await expect(analyze(video)).rejects.toThrow('decode');
    await analyze(video);
    fixture.cache.forEach((_, k) => fixture.cache.set(k, '{'));
    expect((await analyze(video)).cuts).toEqual([33]);
    expect(fixture.scan).toHaveBeenCalledTimes(3);
  });
});
