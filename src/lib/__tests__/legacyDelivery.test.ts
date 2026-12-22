import { beforeEach, expect, it, vi } from 'vitest';
import fixtures from './legacy024.json';
import { listLegacyCopies, releaseLegacyCopy } from '../legacyDelivery';

const disk = vi.hoisted(() => ({ files: new Map<string, string | number>(), fail: false }));
vi.mock('expo-sharing', () => ({}));
vi.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (Entry | string)[]) {
      this.uri = parts.map(p => typeof p === 'string' ? p : p.uri).join('/');
    }
    get exists() { return disk.files.has(this.uri); }
    get size() { return disk.files.get(this.uri); }
    async text() { return disk.files.get(this.uri); }
    delete() {
      if (disk.fail) throw new Error('busy');
      disk.files.delete(this.uri);
    }
  }
  return { File: Entry, Directory: Entry, Paths: { document: 'file:///docs' } };
});

const root = 'file:///docs/Slate/plans/p1/exports/';
const record = root + 'delivery-default.json';
const target = root + fixtures[0].names[0];
const list = () => listLegacyCopies('p1');

beforeEach(() => {
  disk.files.clear();
  disk.fail = false;
  for (const { batch, names } of fixtures) {
    disk.files.set(root + 'delivery-' + batch.tree.scope + '.json', JSON.stringify(batch));
    names.forEach((name, i) => disk.files.set(root + name, batch.items[i].bytes ?? 2000));
  }
});

it('按旧算法还原两范围、重试和直传副本，保留未确认、原 URI、同序号其他批次与旧记录', async () => {
  const { copies } = await list();
  const [a, b] = fixtures.map(f => f.names);
  expect(copies.map(copy => copy.name)).toEqual([a[0], a[2], b[0], b[2], b[4]]);
  disk.files.set(target.replace('olddefault', 'new'), copies[0].bytes);
  const expected = new Map(disk.files);
  expected.delete(target);
  await releaseLegacyCopy(copies[0]);
  await releaseLegacyCopy(copies[0]);
  expect(disk.files).toEqual(expected);
  expect((await list()).copies).toEqual(copies.slice(1));
});

it.each(['plan', 'scope', 'id', 'count', 'path', 'original', 'source', 'status', 'released', 'missing', 'size', 'invalid'])(
  '确认后重读并拒绝异常 %s', async problem => {
    const copy = (await list()).copies[0];
    const batch = JSON.parse(String(disk.files.get(record)));
    switch (problem) {
      case 'plan': batch.tree.planId = 'p2'; break;
      case 'scope': batch.tree.scope = 'all'; break;
      case 'id': batch.id = 'b-other'; break;
      case 'count': batch.items.pop(); break;
      case 'path': batch.tree.rootName = '../x'; break;
      case 'original': batch.items[0].original = true; break;
      case 'source': batch.tree.dirs[0].files[1].uri = encodeURI(target); break;
      case 'status': batch.items[0].status = '已发起分享'; break;
      case 'released': batch.items[0].released = true; break;
      case 'size': disk.files.set(target, 12); break;
    }
    disk.files.set(record, JSON.stringify(batch));
    if (problem === 'missing') disk.files.delete(record);
    if (problem === 'invalid') disk.files.set(record, '{');
    const expected = new Map(disk.files);
    await expect(releaseLegacyCopy(copy)).rejects.toThrow();
    expect(disk.files).toEqual(expected);
    expect((await list()).copies).not.toContainEqual(copy);
  },
);

it('删除失败允许重试，拒绝伪造文件名', async () => {
  const copy = (await list()).copies[0];
  await expect(releaseLegacyCopy({ ...copy, name: '../x' })).rejects.toThrow();
  disk.fail = true;
  await expect(releaseLegacyCopy(copy)).rejects.toThrow('busy');
  expect(disk.files.has(target)).toBe(true);
  disk.fail = false;
  await releaseLegacyCopy(copy);
  expect(disk.files.has(target)).toBe(false);
});
