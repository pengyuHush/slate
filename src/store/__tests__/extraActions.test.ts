import { beforeEach, expect, it, vi } from 'vitest';
import { extraFixture, extraTake } from '../../domain/__tests__/fixtures/extra';
import { newReviewIds, createReview, startNext } from '../../domain/review';
import { startRound } from '../../domain/shootingRound';
import { statusOf } from '../../domain/field';
import { validateDb } from '../../domain/validateDb';
import { useStore } from '../index';
import { createExtraImport, importVideo, recoverImports } from '../../lib/captureImport';

const { files, save, gallery, failDelete } = vi.hoisted(() => ({
  files: new Map<string,string>(), save: vi.fn(), gallery: vi.fn(), failDelete: new Set<string>(),
}));
vi.mock('../../lib/db', () => ({ saveDb: save }));
vi.mock('../../lib/capture', () => ({ saveRecordingToGallery: gallery }));
vi.mock('react-native', () => ({ Platform:{ OS:'ios' }, Alert:{alert:vi.fn()} }));
vi.mock('../../lib/video', () => ({}));
vi.mock('../../lib/thumbs', () => ({ createMaterialThumb: async () => null }));
vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...args: (string|File)[]) { this.uri=args.map(p => typeof p === 'string' ? p : p.uri).join('/'); }
    get name() { return this.uri.split('/').pop(); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    get exists() { return files.has(this.uri); }
    get parentDirectory(): Directory { return new Directory(this.uri.slice(0, this.uri.lastIndexOf('/'))); }
    info() { return {exists:this.exists,size:this.size}; }
    open() {
      if(this.textSync() === 'lock') throw Error('unreadable');
      return { readBytesSync: () => new Uint8Array(1), close: vi.fn() };
    }
    create() { files.set(this.uri,''); }
    delete() { if (failDelete.has(this.uri)) throw Error('busy'); files.delete(this.uri); }
    writeSync(text:string) { files.set(this.uri,text); }
    textSync() { return files.get(this.uri); }
    async copy(to:File) { if (!this.exists) throw Error(); to.writeSync(this.textSync()!); }
    moveSync(to:File) { to.writeSync(this.textSync()!); this.delete(); this.uri = to.uri; }
    async move(to:File) { this.moveSync(to); }
  }
  class Directory extends File {
    list() { return [...files.keys()].filter(k => k.startsWith(this.uri+'/')).map(k => new File(k)); }
    delete() { for (const k of files.keys()) if (k.startsWith(this.uri+'/')) files.delete(k); super.delete(); }
  }
  return {File,Directory,FileMode:{ReadOnly:'r'},Paths:{document:'file:///doc', cache:'file:///cache'}};
});

const read = useStore.getState;
const planId = 'demo-plan-1', shot = 'demo-shot-3';
beforeEach(() => {
  files.clear();
  failDelete.clear();
  vi.clearAllMocks();
  const db = extraFixture();
  for (const e of db.plans[0]!.extras!) files.set(e.uri, 'abcd');
  db.plans[0]!.round = startRound(db,planId,{tagIds:['tag-builtin-1'],statuses:[]},'edit',shot);
  db.lastRoundPlanId = planId;
  useStore.setState({db,ready:true,undo:null,reviewUndo:null,saveError:null});
});

it('E07 同目标重复和竞争归类只分配一次，新增临时条不复用编号', async () => {
  const round = read().db.plans[0]!.round;
  const move = () => read().moveExtra(planId,'extra-1',shot);
  const [a,b,c] = await Promise.allSettled([move(), move(), read().moveExtra(planId,'extra-1','demo-shot-1')]);
  expect(a).toMatchObject({status:'fulfilled',value:{takeNo:5,shotNo:3}});
  expect(b).toEqual(a);
  expect(c.status).toBe('rejected');
  expect(read().db.materials[0]).toMatchObject({ id:'extra-1', uri:extraTake().uri, originExtraNo:1, rating:'pending', reviewed:false });
  expect(read().db.plans[0]!.extras).toEqual([extraTake(2)]);
  expect(read().db.plans[0]!.round).toEqual(round);
  expect(gallery).not.toHaveBeenCalled();
  const video = {uri:'file:///tmp/capture-3.mov',durationMs:1000,width:10,height:10,fileSize:4};
  files.set(video.uri,'1234');
  const request = createExtraImport(planId,video,'new-extra');
  expect(await Promise.all([importVideo(request),importVideo(request)])).toEqual(['new-extra','new-extra']);
  expect(read().db.plans[0]?.lastExtraNo).toBe(3);
  expect(read().db.plans[0]?.extras?.map(e=>e.extraNo)).toEqual([2,3]);
  expect(read().db.plans[0]?.round).toEqual(round);
  expect(gallery).toHaveBeenCalledTimes(1);
  expect(validateDb(read().db)).toBe(true);
});

it('E14 恢复后写 present，只有新增项进入初筛播放队列',async()=>{
  const db = read().db;
  db.materials.forEach(m => { m.reviewed = true; });
  db.plans[0]!.extras![0]!.availability = 'missing';
  createReview(db,planId,null,'unseen');
  await read().moveExtra(planId,'extra-1','demo-shot-4');
  const current = read().db;
  expect(statusOf(current,current.shots[3]!)).toBe('待确认');
  expect(current.materials[0]!.availability).toBe('present');
  const s = current.plans[0]!.reviews!.plan!;
  expect(newReviewIds(current,planId,s)).toEqual(['extra-1']);
  expect(startNext(current,planId,s)).toMatchObject({queue:['extra-1'],deferred:[]});
  current.materials[0]!.rating = 'backup';
  await read().moveExtra(planId,'extra-1','demo-shot-4');
  expect(read().db.materials[0]!.rating).toBe('backup');
});

it('E08 不影响通过与主动补拍',async()=>{
  read().db.shots[0]!.confirmedIds = ['demo-material-1'];
  read().db.shots[1]!.retakeRequested = true;
  for (const i of [1,2]) await read().moveExtra(planId,'extra-'+i,'demo-shot-'+i);
  const db = read().db;
  expect(db.shots.slice(0,2).map(s => statusOf(db,s))).toEqual(['已通过','需补拍']);
  expect(db.plans[0]?.lastExtraNo).toBe(2);
});

it.each(['跨计划','取消','丢失','不完整','暂不可读','损坏','写失败'])('%s 时保留原条和号码', async failure => {
  const db = read().db;
  if (failure === '取消') db.shots[2]!.cancelled = true;
  if (failure === '丢失') files.delete(extraTake().uri);
  if (failure === '不完整') files.set(extraTake().uri,'abc');
  if (failure === '暂不可读') files.set(extraTake().uri,'lock');
  if (failure === '损坏') db.plans[0]!.extras![0]!.availability = 'corrupt';
  if (failure === '写失败') save.mockRejectedValueOnce(Error('full'));
  await expect(read().moveExtra(failure==='跨计划'?'other':planId,'extra-1',shot)).rejects.toThrow();
  expect(read().db.plans[0]?.extras).toHaveLength(2);
  expect(read().db.shots[2]?.lastTakeNo).toBe(4);
});

it('E10 删参考写失败不删片，重启续清已归类文件，不误删同目录其他条', async()=>{
  await read().moveExtra(planId,'extra-1',shot);
  save.mockRejectedValueOnce(Error('full'));
  await expect(read().deleteReference('demo-ref-1')).rejects.toThrow();
  expect(files.get(extraTake().uri)).toBe('abcd');
  failDelete.add(extraTake().uri);
  await read().deleteReference('demo-ref-1');
  expect(read().db.pendingExtraCleanup).toHaveLength(1);
  expect(validateDb(read().db)).toBe(true);
  failDelete.clear();
  await read().cleanupExtras();
  expect(read().db.pendingExtraCleanup ?? []).toHaveLength(0);
  expect(files.has(extraTake().uri)).toBe(false);
  expect(files.get(extraTake(2).uri)).toBe('abcd');
  expect(read().db.plans[0]?.extras).toEqual([extraTake(2)]);
});

it('发布中归类后回执不复活记录，缩略图归入最新所有者', async () => {
  const video = {uri:'file:///tmp/capture-4.mov',durationMs:1200,width:10,height:10,fileSize:4};
  files.set(video.uri,'late');
  const req = createExtraImport(planId,video,'late');
  let finish!: () => void;
  gallery.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  await importVideo(req);
  await read().moveExtra(planId,'late',shot);
  read().setMaterialThumb('late','file:///doc/Slate/thumbs/late.jpg');
  finish();
  await vi.waitFor(() => expect(read().db.materials[0]?.thumbUri).toContain('late.jpg'));
  await recoverImports();
  expect(await importVideo(req)).toBe('late');
  expect(gallery).toHaveBeenCalledTimes(1);
  expect(read().db.plans[0]?.extras).toHaveLength(2);
  expect(read().db.materials.filter(m => m.id==='late')).toHaveLength(1);
  await read().deleteMaterial('late');
  expect(files.has(req.targetUri)).toBe(false);
  await expect(importVideo(req)).rejects.toThrow();
});

it('归类后原片变短，交付核验撤销原首选确认，恢复原长才重新可用',async()=>{
  await read().moveExtra(planId,'extra-1',shot);
  await read().rateTake('extra-1','preferred');
  files.set(extraTake().uri,'ab');
  await read().verifyDeliveryMedia(planId);
  expect(read().db.materials[0]).toMatchObject({availability:'missing',ratingBeforeLoss:'preferred'});
  expect(read().db.shots[2].confirmedIds).not.toContain('extra-1');
  files.set(extraTake().uri,'abcd');
  await read().verifyDeliveryMedia(planId);
  expect(read().db.materials[0]).toMatchObject({availability:'present',rating:'backup'});
});

it('入库后选稍后处理，删计划失败时保留日志和原片，成功后仅清理本计划的待处理记录',async()=>{
  const video={uri:'file:///tmp/capture-later.mov',durationMs:400,width:10,height:10,fileSize:4};
  const req=createExtraImport(planId,video,'later');
  files.set(video.uri,'abcd');
  const file='file:///doc/Slate/imports/later.json';
  const other=createExtraImport(read().db.plans[1].id,{...video,uri:'file:///tmp/capture-other.mov'},'other');
  const kept='file:///doc/Slate/imports/other.json';
  files.set(kept,JSON.stringify(other));
  save.mockRejectedValueOnce(Error('disk full'));
  await expect(importVideo(req)).rejects.toThrow();
  save.mockRejectedValueOnce(Error('disk full'));
  await expect(read().deletePlan(planId)).rejects.toThrow();
  expect(files.get(req.targetUri)).toBe('abcd');
  expect(files.has(file)).toBe(true);
  await read().deletePlan(planId);
  expect(files.has(file)).toBe(false);
  expect(files.has(req.targetUri)).toBe(false);
  expect(files.has(video.uri)).toBe(false);
  expect(files.get(kept)).toBe(JSON.stringify(other));
  await recoverImports();
  expect(gallery).not.toHaveBeenCalled();
});

it('E10 删计划之后拒绝迟到加拍，保留同名计划与外部相册',async()=>{
  const req = createExtraImport(planId,{uri:'file:///tmp/capture-7.mov',durationMs:1400,width:10,height:10,fileSize:4},'gone');
  files.set(req.video.uri,'abcd');
  const other = extraTake(7,'other');
  Object.assign(read().db.plans[1]!,{extras:[other], lastExtraNo:7});
  files.set(other.uri,'kept');
  await read().deletePlan(planId);
  await expect(importVideo(req)).rejects.toThrow();
  expect(files.has(extraTake().uri)).toBe(false);
  expect(files.get(other.uri)).toBe('kept');
  expect(files.get(req.video.uri)).toBe('abcd');
  expect(gallery).not.toHaveBeenCalled();
  expect(validateDb(read().db)).toBe(true);
});

it('E07 写库失败重试只递增一次，临时和正式目标同号不能互认',async()=>{
  const video = {uri:'file:///tmp/capture-8.mov',durationMs:1200,width:10,height:10,fileSize:4};
  files.set(video.uri,'1234');
  const req = createExtraImport(planId,video,'extra-retry');
  save.mockRejectedValueOnce(Error('disk full'));
  await expect(importVideo(req)).rejects.toThrow();
  expect(read().db.plans[0]?.lastExtraNo).toBe(2);
  expect(files.get(req.targetUri)).toBe('1234');
  const {createImport,abandonImport} = await import('../../lib/captureImport');
  const collision = createImport(planId,shot,'camera',video,req.requestId);
  await expect(importVideo(collision)).rejects.toThrow('冲突');
  await expect(abandonImport(collision)).rejects.toThrow('冲突');
  await importVideo(req);
  await read().moveExtra(planId,req.requestId,shot);
  await expect(importVideo(collision)).rejects.toThrow('冲突');
  expect(read().db.plans[0]?.lastExtraNo).toBe(3);
  expect(gallery).toHaveBeenCalledTimes(1);
  expect(read().db.materials[0]?.takeNo).toBe(5);
  expect(validateDb(read().db)).toBe(true);
});
