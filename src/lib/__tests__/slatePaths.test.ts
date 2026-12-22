import { expect, it } from 'vitest';
import { parseLocal, stringifyLocal } from '../slatePaths';

const base = 'file:///var/mobile/Containers/Data/Application/';
const old = base + 'ABCD-1234/Documents/Slate/';
const current = base + '5678-EFAB/Documents/Slate/';
const paths = ['plans/p/shots/s/m.mov','plans/p/extras/m.mp4','plans/p/references/r.m4v',
  'plans/p/references/r.jpg','thumbs/thumb-123.jpg'];

it('旧绝对路径和新相对路径都跟随 iOS 容器变更，原文和评级不变', () => {
  const record = (root: string) => ({
    title:old + paths[0], confirmedIds:['m'], rating:'preferred',
    materials:paths.map(path => ({uri:root + path, thumbUri:root + paths[4]})),
    tree:{dirs:[{files:[{uri:root + paths[1]}]}]},
  });
  const disk = stringifyLocal(record(old),old);
  expect(JSON.parse(disk).materials[0].uri).toBe('slate:/'+paths[0]);
  for (const text of [disk, JSON.stringify(record(old))]) {
    expect(parseLocal(text,current)).toEqual(record(current));
  }
});

it('重启后待入库目标与原片来源保持一致，包含系统的 private 别名', () => {
  const entry = (root:string) => {
    const uri = root.replace('Documents/Slate/', 'tmp/capture-1.mov');
    return {video:{uri}, importOrigin:{sourceUri:uri}, targetUri:root + paths[1]};
  };
  const data = entry(old.replace('/var/', '/private/var/'));
  expect(parseLocal(JSON.stringify(data),current)).toEqual(entry(current));
  expect(parseLocal(stringifyLocal(data,old),current)).toEqual(entry(current));
});

it('相册中断后仅恢复 ImagePicker 生成的本地视频缓存', () => {
  const relative = 'Library/Caches/ImagePicker/8A6A0CC1-3767-46FD-B9F2-D743B49BD03F.MOV';
  const entry = (root:string) => ({video:{uri:root.replace('Documents/Slate/',relative)}});
  const disk = stringifyLocal(entry(old),old);
  expect(disk).not.toContain('ABCD-1234');
  expect(parseLocal(disk,current)).toEqual(entry(current));
  expect(parseLocal(JSON.stringify(entry(old)),current)).toEqual(entry(current));
});

it('不重写外部或越界路径，不改变 Android 数据', () => {
  const other = [old+'plans/../shots/s/m.mov', old+'plans/p/extras/%2e%2e.mov',
    old+'plans/p/exports/m.mov', 'file:///else/Documents/Slate/'+paths[0], 'content://a',
    'slate:/../a', old+'thumbs/t.jpg?text=1', base+'abc/tmp/photo.mov',
    base+'abc/Library/Caches/ImagePicker/original.mov'].map(uri=>({uri}));
  expect(parseLocal(stringifyLocal(other,old),current)).toEqual(other);
  const android = 'file:///data/user/0/app/files/Slate/';
  const data = [{uri:android + paths[0]}, {uri:old + paths[0]}];
  expect(stringifyLocal(data,android)).toBe(JSON.stringify(data));
  expect(parseLocal(JSON.stringify(data),android)).toEqual(data);
});
