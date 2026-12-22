import {
  abandonImport, consumeRecording, createImport, deliverRecording, importVideo, recoverImports, terminateImport, withPlanRemoval,
} from '../captureImport';
import type { ImportOrigin } from '../../domain/types';
import { File } from 'expo-file-system';
import { ROOT, PLANS_DIR } from '../fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { files, gallery, alert, add, materials, shots } = vi.hoisted(() => ({
  files: new Map<string, string>(), gallery: vi.fn(), alert: vi.fn(), add: vi.fn(),
  materials: [] as { id: string; requestId: string; shotId: string; uri: string; sizeBytes?: number; importOrigin?: ImportOrigin }[],
  shots: [{ planId: 'p1', id: 's1' },{planId:'p2',id:'s2'}],
}));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Alert: { alert } }));
vi.mock('../capture', () => ({ saveRecordingToGallery: gallery }));
vi.mock('../../store', () => ({
  useStore: { getState: () => ({ db: { plans: [{ id: 'p1' },{id:'p2'}], shots, materials }, addMaterials: add }) },
}));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: (File | string)[]) {
      this.uri = parts.map((p) => typeof p === 'string' ? p : p.uri).join('/');
    }
    get parentDirectory(): Directory { return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/'))); }
    get name() { return this.uri.split('/').pop(); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    get exists() { return files.has(this.uri); }
    create() { files.set(this.uri, ''); }
    delete() { files.delete(this.uri); }
    textSync() { return files.get(this.uri); }
    writeSync(text: string) { files.set(this.uri, text); }
    async copy(dest: File) {
      if (!this.exists) throw Error('no source');
      dest.writeSync(files.get(this.uri)!);
    }
    moveSync(dest: File) { dest.writeSync(this.textSync()!); this.delete(); this.uri = dest.uri; }
    async move(dest: File) { this.moveSync(dest); }
  }
  class Directory extends File {
    list() { return [...files.keys()].filter((key) => key.startsWith(this.uri + '/')).map((key) => new File(key)); }
  }
  return { File, Directory, Paths: { document: 'file:///doc', cache: 'file:///cache' } };
});



const video = { uri: 'file:///tmp/capture-1.mov', fileName: 'capture-1.mov', durationMs: 2000, width: 1080, height: 1920, fileSize: 4 };
const journal = (id: string) => 'file:///doc/Slate/imports/' + id + '.json';

beforeEach(() => {
  vi.clearAllMocks();
  files.clear();
  files.set('file:///doc/Slate/imports', '');
  materials.length = 0;
  files.set(video.uri, 'abcd');
  gallery.mockResolvedValue(undefined);
  add.mockImplementation(async (shotId, [{ requestId, stagedUri, importOrigin, sizeBytes }]) => {
    const item = { shotId, requestId, id: requestId, uri: stagedUri, importOrigin, sizeBytes };
    materials.push(item);
    return { added: [item] };
  });
});

describe('原片入库和中断恢复', () => {
  it('iOS 换容器后旧日志可复用已完成的副本，回写相册仅一次',async()=>{
    const root = ROOT.uri, plans = PLANS_DIR.uri;
    const base = 'file:///var/mobile/Containers/Data/Application/BBBB/';
    const current = base + 'Documents/Slate';
    try {
      Object.assign(ROOT,{uri:current});
      Object.assign(PLANS_DIR,{uri:current+'/plans'});
      const source = base+'tmp/capture-2.mov';
      const req = createImport('p1','s1','camera',{...video,uri:source.replace('/var/','/private/var/')});
      expect(req.video.uri).toBe(source);
      files.set(source,'abcd');
      files.set(req.targetUri,'abcd');
      files.set(journal(req.requestId),JSON.stringify({...req,stage:'copied'}).replaceAll('/BBBB/','/AAAA/'));
      await recoverImports();
      const prompt=alert.mock.calls.find(c=>c[0]==='尚未存入当前镜头');
      prompt![2][2].onPress();
      await vi.waitFor(()=>expect(gallery).toHaveBeenCalledWith(source));
      expect(gallery).toHaveBeenCalledTimes(1);
      expect(materials[0].uri).toBe(current+'/plans/p1/shots/s1/'+req.requestId+'.mov');
      expect(files.get(req.targetUri)).toBe('abcd');
    } finally {
      Object.assign(ROOT,{uri:root});
      Object.assign(PLANS_DIR,{uri:plans});
    }
  });
  it('并发和迟到回调只提交一次，精确消费一次回放', async () => {
    const req = createImport('p1', 's1', 'camera', video);
    expect(await Promise.all([importVideo(req), importVideo(req)])).toEqual([req.requestId, req.requestId]);
    await importVideo(req);
    expect(add).toHaveBeenCalledTimes(1);
    expect(gallery).toHaveBeenCalledTimes(1);
    expect(files.has(video.uri)).toBe(false);
    const target = {kind:'shot',planId:'p1',shotId:'s1',launchId:'one'} as const;
    deliverRecording(req, req.requestId,'one');
    expect(consumeRecording(req.requestId,{kind:'extra',planId:'p1',launchId:'one'})).toBeUndefined();
    expect(consumeRecording('other',target)).toBeUndefined();
    expect(consumeRecording(req.requestId,target)).toBe(req.requestId);
    expect(consumeRecording(req.requestId,target)).toBeUndefined();
    await terminateImport('p1', materials[0]!);
    materials.length = 0;
    await expect(importVideo({ ...req, stage: 'received' })).rejects.toThrow();
    expect(add).toHaveBeenCalledTimes(1);
  });

  it('短文件拒绝入库，重试复用已就位原片，相册导入不回写或删除源', async () => {
    const req = createImport('p1', 's1', 'album', video);
    files.set(video.uri, 'a');
    await expect(importVideo(req)).rejects.toThrow();
    expect(add).not.toHaveBeenCalled();
    files.set(video.uri, 'abcd');
    add.mockRejectedValueOnce(Error('disk full'));
    await expect(importVideo(req)).rejects.toThrow();
    expect(files.get(video.uri)).toBe('abcd');
    expect(files.get(req.targetUri)).toBe('abcd');
    expect(gallery).not.toHaveBeenCalled();
    files.set(video.uri, 'xxxx');
    await importVideo(JSON.parse(files.get(journal(req.requestId))!));
    expect(files.get(req.targetUri)).toBe('abcd');
    expect(files.get(video.uri)).toBe('xxxx');
    expect(gallery).not.toHaveBeenCalled();
    expect(materials).toHaveLength(1);
  });

  it('相册失败不阻塞回放，相册读取结束前不清理临时文件', async () => {
    const req = createImport('p1', 's1', 'camera', video);
    let fail!: () => void;
    gallery.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await importVideo(req);
    expect(files.has(video.uri)).toBe(true);
    expect(JSON.parse(files.get(journal(req.requestId))!).stage).toBe('publishing');
    fail();
    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith('已存入本镜，未保存到系统相册', expect.any(String)));
    expect(files.has(video.uri)).toBe(false);
    expect(files.get(req.targetUri)).toBe('abcd');
  });

  it.each(['copied', 'committed', 'publishing', 'saved', 'failed', 'unknown'])('已提交后从 %s 恢复不重复入库', async (stage) => {
    const req = createImport('p1', 's1', 'camera', video);
    const id = req.requestId;
    files.set(req.targetUri, 'abcd');
    files.set(journal(id), JSON.stringify({ ...req, stage }));
    materials.push({ id, requestId: id, shotId: 's1', uri: req.targetUri });
    await recoverImports();
    await recoverImports();
    expect(add).not.toHaveBeenCalled();
    expect(gallery).toHaveBeenCalledTimes(['copied', 'committed'].includes(stage) ? 1 : 0);
    if (stage === 'publishing') expect(alert).toHaveBeenCalledWith('相册保存结果未知', expect.any(String));
    expect(files.has(journal(id))).toBe(false);
  });

  it('复制后中断可由用户重试，无源时仍复用完整临时副本', async () => {
    const req = createImport('p1', 's1', 'camera', video);
    files.set(journal(req.requestId), JSON.stringify(req));
    files.set(req.targetUri.replace(req.requestId, '.copy-' + req.requestId), 'abcd');
    files.delete(video.uri);
    await recoverImports();
    expect(add).not.toHaveBeenCalled();
    alert.mock.calls[0][2][2].onPress();
    await vi.waitFor(() => expect(materials).toHaveLength(1));
    expect(files.get(req.targetUri)).toBe('abcd');
    expect(gallery).not.toHaveBeenCalled();
  });

  it.each(['.writing-', '.prev-'])('中断只剩 %s 日志及拍摄副本，重启可重试且不重复恢复',async prefix=>{
    const req=createImport('p1','s1','camera',video,'rollback');
    const key='file:///doc/Slate/imports/'+prefix+req.requestId;
    files.set(key,JSON.stringify({...req,stage:'copied'}));
    files.set(req.targetUri.replace('rollback','.copy-rollback'),'abcd');
    files.delete(video.uri);
    await recoverImports();
    const prompt=alert.mock.calls.find(c=>c[0]==='尚未存入当前镜头');
    expect(prompt).toBeDefined();
    prompt![2][2].onPress();
    await vi.waitFor(()=>expect(materials).toHaveLength(1));
    alert.mockClear();
    await recoverImports();
    expect(alert).not.toHaveBeenCalled();
    expect(files.has(key)).toBe(false);
    expect(files.get(req.targetUri)).toBe('abcd');
  });

  it('长度起初未知，记录实测值时移动中断，源已清理也能核对完整临时副本',async()=>{
    const req=createImport('p1','s1','camera',{...video,fileSize:0},'measured');
    req.expected=0;
    const move=File.prototype.moveSync;
    const interrupt=vi.spyOn(File.prototype,'moveSync').mockImplementation(function(this:File,dest,options) {
      if(this.uri.endsWith('.writing-measured') && this.textSync().includes('"stage":"copied"')) {
        files.delete(dest.uri);
        throw Error('写入中断');
      }
      move.call(this,dest,options);
    });
    try { await expect(importVideo(req)).rejects.toThrow('写入中断'); }
    finally { interrupt.mockRestore(); }
    files.delete(video.uri);
    await recoverImports();
    const prompt = alert.mock.calls.find(c=>c[0]==='尚未存入当前镜头')!;
    prompt[2][2].onPress();
    await vi.waitFor(()=>expect(materials).toHaveLength(1));
    expect(materials[0]?.sizeBytes).toBe(4);
    expect(files.get(req.targetUri)).toBe('abcd');
  });

  it('删除过程中阻止同计划迟到的录制，写库失败解锁，其他计划可正常保存', async()=>{
    const req=createImport('p1','s1','album',video,'during-delete');
    const other=createImport('p2','s2','album',video,'unrelated');
    await expect(withPlanRemoval('p1',async()=>{
      await expect(importVideo(req)).rejects.toThrow('删除');
      await expect(importVideo(other)).resolves.toBe(other.requestId);
      throw Error('写库失败');
    })).rejects.toThrow('写库失败');
    await expect(importVideo(req)).resolves.toBe(req.requestId);
  });

  it('既无副本长度又无原始源时不把未核实的唯一副本删掉或当成完整原片',async()=>{
    const req=createImport('p1','s1','camera',{...video,fileSize:0},'unknown-size');
    req.expected=0;
    const temp=req.targetUri.replace(req.requestId,'.copy-'+req.requestId);
    files.set(journal(req.requestId),JSON.stringify(req));
    files.set(temp,'abc');
    files.delete(video.uri);
    await expect(importVideo(req)).rejects.toThrow();
    expect(files.get(temp)).toBe('abc');
    expect(materials).toHaveLength(0);
  });

  it('E13 在途和写库失败之后，冲突请求不能复用、覆盖、消费或放弃原请求', async () => {
    const id = 'conflict';
    const request = createImport('p1','s1','camera',video,id);
    const other = {...video, uri:'file:///tmp/capture-2.mov'};
    files.set(other.uri,'efgh');
    const conflicts = [
      createImport('p1','s1','camera',other,id),
      createImport('p2','s2','camera',video,id),
      createImport('p1','s1','album',video,id),
      createImport('p1','s1','camera',{...video,fileSize:8},id),
    ];
    add.mockRejectedValueOnce(Error('disk full'));
    const [a,b] = await Promise.allSettled([importVideo(request),importVideo(conflicts[0]!)]);
    expect(a.status).toBe('rejected');
    expect(b).toMatchObject({status:'rejected',reason:expect.objectContaining({message:expect.stringMatching(/冲突/)})});
    const saved = files.get(journal(id))!;
    for (const req of conflicts) {
      await expect(importVideo(req)).rejects.toThrow('冲突');
      await expect(abandonImport(req)).rejects.toThrow('冲突');
      expect(files.get(journal(id))).toBe(saved);
      expect(files.get(request.targetUri)).toBe('abcd');
    }
    expect(files.get(other.uri)).toBe('efgh');
    expect(gallery).not.toHaveBeenCalled();
    await recoverImports();
    alert.mock.calls.at(-1)![2][2].onPress();
    await vi.waitFor(()=>expect(materials).toHaveLength(1));
    expect(gallery).toHaveBeenCalledExactlyOnceWith(video.uri);
    for (const req of conflicts) await expect(importVideo(req)).rejects.toThrow('冲突');
    deliverRecording(request,id,'page-a');
    for(const req of conflicts) expect(consumeRecording(id,req)).toBeUndefined();
    expect(consumeRecording(id,{kind:'shot',planId:'p1',shotId:'s1',launchId:'page-b'})).toBeUndefined();
    expect(consumeRecording(id,{kind:'shot',planId:'p1',shotId:'s1',launchId:'page-a'})).toBe(id);
    expect(consumeRecording(id,request)).toBeUndefined();
    expect(files.get(other.uri)).toBe('efgh');
  });

  it('同号孤立副本或日志损坏时不接管，不改动磁盘', async()=>{
    const req = createImport('p1','s1','camera',video,'collision');
    files.set(req.targetUri,'efgh');
    await expect(importVideo(req)).rejects.toThrow('冲突');
    files.set(journal(req.requestId),'{');
    await expect(importVideo(req)).rejects.toThrow('冲突');
    expect(files.get(journal(req.requestId))).toBe('{');
    expect(files.get(req.targetUri)).toBe('efgh');
  });

  it('长度未知的失败记录重试时核对后来已知的长度',async()=>{
    const unknown = { ...video, fileSize:0 };
    files.delete(unknown.uri);
    const req = createImport('p1','s1','camera',unknown,'later-size');
    await expect(importVideo(req)).rejects.toThrow();
    files.set(unknown.uri,'abc');
    await expect(importVideo(createImport('p1','s1','camera',video,req.requestId))).rejects.toThrow();
    expect(materials).toHaveLength(0);
    files.set(unknown.uri,'abcd');
    await importVideo(req);
    expect(materials[0]?.sizeBytes).toBe(4);
  });

  it('iOS 结果取用前须重新核对归属，已变化的归属不抛异常也不错误消费', async()=>{
    const req = createImport('p1','s1','camera',video);
    const id = await importVideo(req);
    deliverRecording(req,id,'test');
    materials[0]!.shotId = 's2';
    expect(consumeRecording(req.requestId,req)).toBeUndefined();
    materials[0]!.shotId = 's1';
    expect(consumeRecording(req.requestId,req)).toBe(id);
  });

  it('0.2.5 没有 kind 的普通日志仍可恢复，缺失 shotId 则保留现场',async()=>{
    const req = createImport('p1','s1','camera',video,'v025');
    const old = {...req,kind:undefined};
    files.set(journal(req.requestId),JSON.stringify(old));
    files.set(journal('broken'),JSON.stringify({...old,requestId:'broken',shotId:undefined}));
    await recoverImports();
    expect(alert).toHaveBeenCalledWith('有待处理原片无法恢复',expect.any(String));
    const prompt = alert.mock.calls.find(c => c[0]==='尚未存入当前镜头')!;
    prompt[2][2].onPress();
    await vi.waitFor(()=>expect(materials).toHaveLength(1));
    expect(materials[0]!.shotId).toBe('s1');
    expect(files.has(journal('broken'))).toBe(true);
    expect(files.has(journal(req.requestId))).toBe(false);
  });

  it('旧版已删计划的遗留日志可由用户清理，保留外部相册原片',async()=>{
    const req=createImport('gone','s1','album',video,'old-plan');
    files.set(journal(req.requestId),JSON.stringify(req));
    await recoverImports();
    const cleanup = alert.mock.calls[0]?.[2]?.find((button:{text:string})=>button.text==='清理待处理记录');
    expect(cleanup).toBeDefined();
    await cleanup.onPress();
    expect(files.has(journal(req.requestId))).toBe(false);
    expect(files.get(video.uri)).toBe('abcd');
  });

  it('计划删除后不接受返回结果', async () => {
    await expect(importVideo(createImport('gone', 's1', 'camera', video))).rejects.toThrow();
    expect(add).not.toHaveBeenCalled();
    expect(files.get(video.uri)).toBe('abcd');
  });
});
