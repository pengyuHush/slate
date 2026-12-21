import { expect, it, vi } from 'vitest';
import { readPreview } from '../../../modules/shot-analysis';

const preview = vi.hoisted(() => vi.fn(async (_uri: string, ms: number) => String(ms)));
vi.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => ({ preview }) }));

it('缩略图共用一个解码槽，跳过滚出屏幕的任务，单帧失败后继续', async () => {
  let release!: (value: string) => void;
  preview.mockImplementationOnce(() => new Promise<string>((resolve) => { release = resolve; }));
  let visible = true;
  const first = readPreview('video', 0);
  const obsolete = readPreview('video', 33, () => visible);
  const second = readPreview('video', 66);
  await Promise.resolve();
  expect(preview).toHaveBeenCalledTimes(1);
  visible = false;
  release('image');
  expect(await Promise.all([first, obsolete, second])).toEqual(['image', null, '66']);
  expect(preview).toHaveBeenCalledTimes(2);
  preview.mockRejectedValueOnce(Error('decode'));
  await expect(readPreview('video', 99)).rejects.toThrow('decode');
  expect(await readPreview('video', 132)).toBe('132');
});
