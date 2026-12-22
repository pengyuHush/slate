import { Directory, File, Paths } from 'expo-file-system';
import { Alert } from 'react-native';
import { ownerOf, reserved, sameOrigin, sameTarget, type CaptureTarget } from '../domain/extra';
import { newId } from '../domain/ids';
import type { Db, ExtraCleanup, ImportOrigin, Material } from '../domain/types';
import { useStore } from '../store';
import { captureFiles, storeCapture, validCopy } from './camera';
import { saveRecordingToGallery } from './capture';
import { deleteQuietly, ensureDir, fileSize, publishStaged, ROOT, THUMBS_DIR } from './fs';
import { parseLocal, resolveLocalUri, stringifyLocal } from './slatePaths';
import type { PickedVideo } from './video';

const stages = ['received','copied','committed','publishing','saved','failed','unknown','skipped'] as const;
type Stage = typeof stages[number];
export type ImportRequest = CaptureTarget & {
  source: ImportOrigin['source'];
  video: PickedVideo;
  requestId: string;
  targetUri: string;
  expected: number;
  stage: Stage;
};

const pending = new Directory(ROOT, 'imports');
const active = new Map<string, { request: ImportRequest; promise: Promise<string> }>();
const publishing = new Set<string>();
const terminated = new Set<string>();
const removingPlans = new Set<string>();
const recordings = new Map<string, { request: ImportRequest; materialId: string; launchId: string }>();

function conflict(): never {
  throw Error('原片请求冲突，已保留原有记录');
}

function journal(id: string) {
  if (!id || !/^[\w-]+$/.test(id)) conflict();
  return new File(pending, id + '.json');
}

const previous = (id:string) => new File(pending,'.prev-'+id);
const writing = (id:string) => new File(pending,'.writing-'+id);

function removeJournal(id:string) {
  // 即使在清理期间中断，也不能让旧阶段复活并再次保存到相册。
  for (const file of [writing(id),previous(id),journal(id)]) if (file.exists) file.delete();
}

function journalIds() {
  const ids = new Set<string>();
  if (pending.exists) for (const file of pending.list()) {
    if (!(file instanceof File)) continue;
    const id = file.name.match(/^([\w-]+)\.json$/)?.[1] ?? file.name.match(/^\.(?:prev|writing)-([\w-]+)$/)?.[1];
    if (id) ids.add(id);
  }
  return ids;
}

function paths(req: CaptureTarget & { requestId: string; video: PickedVideo }) {
  return captureFiles(req.planId, req.kind === 'shot' ? req.shotId : null, req.requestId, req.video);
}

function origin(req: ImportRequest): ImportOrigin {
  return {source:req.source, sourceUri:req.video.uri};
}

function createRequest(target: CaptureTarget, source: ImportOrigin['source'], video: PickedVideo, requestId: string): ImportRequest {
  // 原生模块的 /private/var 和 Expo 的 /var 可能指向同一个临时文件。
  video = {...video, uri:resolveLocalUri(video.uri, ROOT.uri)};
  const targetUri = paths({ ...target, requestId, video }).target.uri;
  return { ...target, source, video, requestId, targetUri, expected:video.fileSize || fileSize(video.uri), stage:'received' };
}

export function createImport(planId: string, shotId: string, source: ImportOrigin['source'], video: PickedVideo, requestId = newId('mat')) {
  return createRequest({kind:'shot',planId,shotId},source,video,requestId);
}

export function createExtraImport(planId:string, video:PickedVideo, requestId = newId('mat')) {
  return createRequest({kind:'extra',planId},'camera',video,requestId);
}

function checkRequest(req: ImportRequest) {
  if (!req || !req.planId || !req.requestId || typeof req.video?.uri !== 'string' || !req.video.uri ||
    !stages.includes(req.stage) || !['camera','album'].includes(req.source) ||
    (req.kind === 'extra' ? ('shotId' in req || req.source !== 'camera') : (req.kind !== 'shot' || !req.shotId)) ||
    !Number.isSafeInteger(req.expected) || req.expected < 0 || (req.video.fileSize && req.expected !== req.video.fileSize) ||
    paths(req).target.uri !== req.targetUri || req.video.uri === req.targetUri) conflict();
}

function sameRequest(a: ImportRequest, b: ImportRequest) {
  return a.requestId === b.requestId && sameTarget(a,b) && sameOrigin(origin(a), origin(b))
    && a.targetUri === b.targetUri && (!a.expected || !b.expected || a.expected === b.expected);
}

function parseRequest(file:File, id:string): ImportRequest {
  const data = parseLocal<ImportRequest>(file.textSync(), ROOT.uri);
  const legacy: {kind?:string;shotId?:string} = data;
  if (legacy.kind === undefined && legacy.shotId) legacy.kind = 'shot';
  checkRequest(data);
  if (id !== data.requestId) conflict();
  return data;
}

// A failed operation releases its Promise but still owns its journal and both copies.
function readRequest(id: string, expected?: ImportRequest) {
  const target = journal(id);
  const prev = previous(id);
  const tmp = writing(id);
  const file = target.exists ? target : prev.exists ? prev : tmp;
  if (!file.exists) return;
  try {
    const data = parseRequest(file,id);
    if (expected && !sameRequest(expected,data)) conflict();
    // 首次复制完成后才知道长度。仅采纳同一请求已核实的长度，不跨过发布相册的阶段。
    if (file === prev && !data.expected && data.stage === 'received' && tmp.exists) {
      const measured = parseRequest(tmp,id);
      if (!sameRequest(data,measured) || (expected && !sameRequest(expected,measured))) conflict();
      if (measured.stage === 'copied' && measured.expected) {
        tmp.moveSync(target,{overwrite:false});
        return measured;
      }
    }
    // 兼容旧版覆盖中断只剩 .writing 的情况，先核验身份，再恢复到空路径。
    if (file === tmp) file.moveSync(target,{overwrite:false});
    return data;
  } catch { return conflict(); }
}

function guard(req: ImportRequest) {
  const db = useStore.getState().db;
  if (terminated.has(req.requestId) || db.pendingExtraCleanup?.some(job => job.requestId === req.requestId))
    throw Error('请求已终止');
  const saved = readRequest(req.requestId,req);
  if (!saved || saved.stage !== req.stage) conflict();
}

function persist(req: ImportRequest, stage: Stage, initial = false) {
  const id = req.requestId;
  if (initial) {
    if (terminated.has(id) || readRequest(id) || req.stage !== 'received') conflict();
  } else guard(req);
  ensureDir(pending);
  const tmp = writing(id);
  try {
    tmp.create({overwrite:true});
    tmp.writeSync(stringifyLocal({...req,stage}, ROOT.uri));
  } catch (error) {
    deleteQuietly(tmp);
    throw error;
  }
  publishStaged(tmp,journal(id),previous(id));
  req.stage = stage;
}

function checkedOwner(req: ImportRequest, legacyJournal = false) {
  const owner = ownerOf(useStore.getState().db,req.requestId);
  if (!owner) return;
  const {row,target} = owner;
  if (!sameTarget(req,target) || row.uri !== req.targetUri ||
    (row.sizeBytes && req.expected && row.sizeBytes !== req.expected) ||
    (row.importOrigin ? !sameOrigin(row.importOrigin,origin(req)) : !legacyJournal)) conflict();
  return row;
}

export function deliverRecording(request: ImportRequest, materialId: string, launchId: string) {
  const current = recordings.get(request.requestId);
  if (!launchId || checkedOwner(request)?.id !== materialId ||
    (current && (current.launchId !== launchId || !sameRequest(current.request,request)))) conflict();
  recordings.set(request.requestId,{request:{...request,video:{...request.video}},materialId,launchId});
}

export function consumeRecording(requestId:string, target:ImportRequest | (CaptureTarget & { launchId:string })) {
  const result = recordings.get(requestId);
  if (!result || !sameTarget(result.request,target)) return;
  if ('video' in target ? !sameRequest(result.request,target) : result.launchId !== target.launchId) return;
  try {
    if (checkedOwner(result.request)?.id !== result.materialId) return;
  } catch { return; }
  recordings.delete(requestId);
  return result.materialId;
}

function removeCameraTemp(request: ImportRequest) {
  const uri = request.video.uri;
  if (request.source !== 'camera') return;
  const cameraDir = new Directory(Paths.cache, 'capture').uri.replace(/\/$/, '');
  if (!(uri.startsWith(cameraDir + '/') && /^capture-[\w-]+\.mp4$/.test(uri.slice(cameraDir.length + 1))) &&
      !/^file:\/\/[^?#]*\/tmp\/capture-[\w-]+\.mov$/.test(uri)) return;
  const source = new File(uri);
  if (source.exists) source.delete();
}

type Removal = Pick<Material, 'id'|'shotId'|'requestId'|'uri'|'importOrigin'> & {sizeBytes?:number};

// Called after the database transaction succeeds. Never terminate by request ID alone.
export async function terminateImport(planId:string, row: Removal) {
  const id = row.requestId;
  const running = active.get(id)?.request;
  const saved = readRequest(id);
  const result = recordings.get(id)?.request;
  const owner = ownerOf(useStore.getState().db,id);
  if (owner && (owner.row.id !== row.id || owner.row.uri !== row.uri || owner.target.planId !== planId)) conflict();
  for (const req of [saved,running,result]) {
    if (!req) continue;
    if (req.kind !== 'shot' || req.shotId !== row.shotId || req.planId !== planId || req.targetUri !== row.uri ||
        (row.importOrigin && !sameOrigin(origin(req),row.importOrigin)) ||
        (row.sizeBytes && req.expected && req.expected !== row.sizeBytes)) conflict();
  }
  terminated.add(id);
  recordings.delete(id);
  if (saved) {
    removeJournal(id);
    if (!publishing.has(id)) removeCameraTemp(saved);
  }
}

export function cleanRemovedExtra(job: ExtraCleanup, db: Db) {
  const {requestId:id,planId,ext} = job;
  if (ownerOf(db,id) || active.has(id) || publishing.has(id)) return false;
  const {target,temp,retry} = captureFiles(planId,null,id,{uri:id+'.'+ext,width:0,height:0,durationMs:0});
  const saved = readRequest(id);
  for (const req of [saved,recordings.get(id)?.request]) {
    if (req && (req.kind !== 'extra' || req.planId !== planId || req.targetUri !== target.uri ||
      !sameOrigin(origin(req),job.importOrigin) || (req.expected && req.expected !== job.sizeBytes))) return false;
  }
  if (target.exists && target.size !== job.sizeBytes) return false;
  terminated.add(id);
  recordings.delete(id);
  if (saved) {
    removeCameraTemp(saved);
    removeJournal(id);
  }
  for (const file of [target,temp,retry,new File(THUMBS_DIR,job.id+'.jpg')]) if (file.exists) file.delete();
  return true;
}

export async function abandonImport(req: ImportRequest) {
  checkRequest(req);
  const saved = readRequest(req.requestId,req);
  if (!saved || !['received','copied'].includes(saved.stage) || active.has(req.requestId) ||
      publishing.has(req.requestId) || ownerOf(useStore.getState().db,req.requestId)) conflict();
  guard(saved);
  const {temp,target,retry} = paths(saved);
  terminated.add(saved.requestId);
  recordings.delete(saved.requestId);
  try {
    if (temp.exists) temp.delete();
    if (retry.exists) retry.delete();
    if (target.exists) target.delete();
    removeCameraTemp(saved);
    removeJournal(saved.requestId);
  } catch (error) {
    terminated.delete(saved.requestId);
    throw error;
  }
}

// 拍摄文件可能已经复制完成但尚未写入主库。删除计划期间禁止新请求，
// 旧请求只能在主库确认删除以后清理，失败的日志仍可在下次启动时处理。
export async function withPlanRemoval<T>(planId:string, remove:()=>Promise<T>): Promise<T> {
  if (removingPlans.has(planId) || [...active.values()].some(({request})=>request.planId===planId))
    throw Error('此计划正在保存原片，请稍后重试');
  removingPlans.add(planId);
  try {
    const pendingRemoval: ImportRequest[] = [];
    for (const id of journalIds()) {
      let req: ImportRequest | undefined;
      try { req = readRequest(id); } catch { continue; } // 未核实的记录不推断归属
      if (req?.planId === planId && (req.stage === 'received' || req.stage === 'copied') &&
          !ownerOf(useStore.getState().db,id)) pendingRemoval.push(req);
    }
    const result = await remove();
    for (const req of pendingRemoval) {
      try { await abandonImport(req); } catch { /* 启动恢复会提供再次清理的入口 */ }
    }
    return result;
  } finally {
    removingPlans.delete(planId);
  }
}

async function finish(req: ImportRequest) {
  const { requestId:id, video, source } = req;
  if (publishing.has(id) || terminated.has(id)) return;
  publishing.add(id);
  try {
    guard(req);
    if (!checkedOwner(req,true) || !validCopy(new File(req.targetUri),req.expected)) conflict();
    if (req.stage === 'received' || req.stage === 'copied') persist(req,'committed');
    if (req.stage === 'publishing') persist(req,'unknown');
    if (req.stage === 'committed') {
      if (source === 'album') persist(req,'skipped');
      else if (!validCopy(new File(video.uri),req.expected)) persist(req,'failed');
      else {
        persist(req,'publishing');
        const result = await saveRecordingToGallery(video.uri).then(() => 'saved' as const, () => 'failed' as const);
        if (terminated.has(id)) { removeCameraTemp(req); return; }
        if (!checkedOwner(req,true)) return;
        persist(req,result);
      }
    }
    if (req.stage === 'failed') Alert.alert(req.kind === 'extra'
      ? '已存入临时加拍，未保存到系统相册' : '已存入本镜，未保存到系统相册', '请检查权限和手机剩余空间。');
    if (req.stage === 'unknown') Alert.alert('相册保存结果未知', '请核对系统相册，不会重复保存。');
    guard(req);
    if (!validCopy(new File(req.targetUri),req.expected)) conflict();
    removeCameraTemp(req);
    removeJournal(id);
  } catch {
    Alert.alert('原片已入库，后续处理未完成', '请核对系统相册。下次启动会重新检查。');
  } finally {
    publishing.delete(id);
    const state = useStore.getState();
    if (state.db.pendingExtraCleanup?.some(job => job.requestId === id))
      void state.cleanupExtras().catch(() => undefined);
  }
}

function ensureTarget(req: ImportRequest) {
  const db = useStore.getState().db;
  if (terminated.has(req.requestId) || !db.plans.some(p => p.id === req.planId) ||
    (req.kind === 'shot' && !db.shots.some(s => s.id === req.shotId && s.planId === req.planId && !s.cancelled)))
    throw Error('拍摄目标不可用');
}

async function run(incoming: ImportRequest): Promise<string> {
  ensureTarget(incoming);
  const id = incoming.requestId;
  const prior = readRequest(id,incoming);
  const req = prior ?? incoming;
  if (prior && !prior.expected && incoming.expected) {
    // Keep newly known lengths across retries, even if copying fails again.
    req.expected = incoming.expected;
    persist(req,req.stage);
  }
  const owner = checkedOwner(req, !!prior);
  if (owner) {
    if (prior) void finish(prior);
    return owner.id;
  }
  if (reserved(useStore.getState().db,id) || !['received','copied'].includes(req.stage)) conflict();
  if (!prior) {
    const {target,temp,retry} = paths(req);
    if (target.exists || temp.exists || retry.exists) conflict();
    persist(req,'received',true);
  }
  const isCancelled = () => {
    guard(req);
    return terminated.has(id);
  };
  const stored = await storeCapture(req.planId,req.kind === 'extra' ? null : req.shotId,{
    ...req.video, sizeBytes:req.expected, requestId:id, isCancelled,
  }, size => {
    req.expected = size;
    persist(req,'copied');
  });
  guard(req);
  ensureTarget(req);
  const state = useStore.getState();
  const importOrigin = origin(req);
  if (req.kind === 'extra') {
    await state.addExtra(req.planId,{...stored,requestId:id,importOrigin},isCancelled);
  } else {
    await state.addMaterials(req.shotId,[{
      ...req.video, sizeBytes:stored.sizeBytes, stagedUri:stored.uri, requestId:id, isCancelled, importOrigin,
    }]);
  }
  const row = checkedOwner(req);
  if (!row) throw Error('原片尚未入库');
  void finish(req);
  return row.id;
}

export function importVideo(request: ImportRequest): Promise<string> {
  try {
    checkRequest(request);
    if (removingPlans.has(request.planId)) throw Error('计划正在删除');
    const id = request.requestId;
    const running = active.get(id);
    if (running) {
      if (!sameRequest(running.request,request)) conflict();
      return running.promise.then(id => {
        if (checkedOwner(request)?.id !== id) conflict();
        return id;
      });
    }
    const copy = { ...request, video:{...request.video} };
    const promise = Promise.resolve().then(() => run(copy)).finally(() => active.delete(id));
    active.set(id,{request:copy,promise});
    return promise;
  } catch (error) { return Promise.reject(error); }
}

export interface RetryPrompt {
  title: string;
  message: string;
  buttons: { text:string; style?:'cancel'|'destructive'; onPress:()=>void }[];
}

export function promptRetry(
  request: ImportRequest, retry: () => void, cancel: () => void, show?: (prompt:RetryPrompt)=>void,
) {
  function present(title:string, message:string, buttons:RetryPrompt['buttons']) {
    if (show) show({title,message,buttons});
    else Alert.alert(title,message,buttons);
  }
  let logged: ImportRequest | undefined;
  try {
    checkRequest(request);
    logged = readRequest(request.requestId,request);
    const running = active.get(request.requestId);
    if (running && !sameRequest(request,running.request)) conflict();
    const files = paths(request);
    if (!logged && (files.target.exists || files.temp.exists || files.retry.exists)) conflict();
    if (ownerOf(useStore.getState().db,request.requestId)) conflict();
  } catch {
    present('本次未保存，原有待处理视频已保留','请返回后重新拍摄或检查待处理原片。',[
      { text:'返回',onPress:cancel },
    ]);
    return;
  }
  const title = request.kind === 'extra' ? '尚未存入临时加拍' : '尚未存入当前镜头';
  if (!logged) {
    present(title,'未能保存恢复记录，退出后可能无法找回本次录制。',[
      { text:'退出',style:'destructive',onPress:cancel }, { text:'重试',onPress:retry },
    ]);
    return;
  }
  present(title, '请检查存储空间。重试会复用本次录制或导入的文件。', [
    { text:'稍后处理',style:'cancel',onPress:cancel },
    { text:'放弃',style:'destructive',onPress:() => {
      void abandonImport(request).then(cancel).catch(() => present('未能清理临时文件','请稍后再试。',[
        {text:'返回',onPress:cancel},
      ]));
    } },
    { text:'重试',onPress:retry },
  ]);
}

export async function recoverImports(): Promise<void> {
  if (!pending.exists) return;
  const retry: ImportRequest[] = [];
  for (const id of journalIds()) {
    try {
      const req = readRequest(id);
      if (!req || active.has(req.requestId) || publishing.has(req.requestId)) continue;
      guard(req);
      if (checkedOwner(req,true)) void finish(req);
      else if (req.stage === 'received' || req.stage === 'copied') {
        if (useStore.getState().db.plans.some(p=>p.id===req.planId)) ensureTarget(req);
        retry.push(req);
      } else throw Error('已入库的原片不存在');
    } catch {
      Alert.alert('有待处理原片无法恢复', '请核对原片。已保留请求记录。');
    }
  }
  function next() {
    const request = retry.shift();
    if (!request) return;
    if (!useStore.getState().db.plans.some(p=>p.id===request.planId)) {
      Alert.alert('待处理原片所属计划已删除','清理会删除本条待处理副本和拍摄临时文件，系统相册原片不受影响。',[
        {text:'保留',style:'cancel',onPress:next},
        {text:'清理待处理记录',style:'destructive',onPress:async()=>{
          if (useStore.getState().db.plans.some(p=>p.id===request.planId)) return next();
          try { await abandonImport(request); next(); }
          catch { Alert.alert('清理失败','已保留记录，下次启动时可重试。',[{text:'知道了',onPress:next}]); }
        }},
      ]);
      return;
    }
    const attempt = () => { void importVideo(request).then(next, () => promptRetry(request, attempt, next)); };
    promptRetry(request,attempt,next);
  }
  next();
}
