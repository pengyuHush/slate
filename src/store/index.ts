import { File } from 'expo-file-system';
import { create } from 'zustand';
import { removePlan, removeReference } from '../domain/cascade';
import { nextClipOrdinal, checkRange } from '../domain/clip';
import { newId } from '../domain/ids';
import { clipAlreadyInPlan } from '../domain/shot';
import { emptyDb, type Clip, type Db, type Material, type Plan, type ReferenceVideo, type Shot, type Tag } from '../domain/types';
import { loadDb } from '../lib/db';
import { storeCapture, type CaptureResult } from '../lib/camera';
import { deletePlanFiles, deleteQuietly, shotDir, THUMBS_DIR } from '../lib/fs';
import { createMaterialThumb, createReferenceThumb } from '../lib/thumbs';
import { importReferenceFile, referenceTitleFromFileName, type PickedVideo } from '../lib/video';

import { ownerOf, queueExtraCleanup, reserved, sameOrigin } from '../domain/extra';
import { extraActions } from './extraActions';
import { invalidateTake } from '../domain/field';
import { reviewActions, type ReviewUndo } from './reviewActions';
import { probeMedia } from '../lib/mediaAvailability';
import { pruneReviews } from '../domain/review';
import { makeCommit } from './commit';
import { pkActions } from './pkActions';
import { canReadPkFile, probePkMember } from '../lib/pkMedia';
import { fieldActions, getPlan, endRound, type Undo } from './fieldActions';

function appendShot(db:Db, planId:string, clip:Clip) {
  const plan = getPlan(db,planId);
  if (!db.references.some(r=>r.id===clip.referenceId && r.planId===planId)) throw Error('参考不属于当前计划');
  if (clipAlreadyInPlan(db.shots,planId,clip)) return false;
  const id = newId('shot');
  db.shots.push({
    id, planId, referenceId:clip.referenceId, clipId:clip.id, name:clip.name,
    startMs:clip.startMs, endMs:clip.endMs, tagIds:clip.tagId ? [clip.tagId] : [],
    lastTakeNo:0, cancelled:false, retakeRequested:false, confirmedIds:[], createdAt:Date.now(),
  });
  plan.editOrder.push(id);
  plan.shootOrder?.push(id);
  endRound(db,planId);
  return true;
}

interface State {
  db:Db;
  undo:Undo|null;
  reviewUndo: ReviewUndo | null;
  ready:boolean;
  saveError:string|null;
}
type StoreState = State & ReturnType<typeof actions>;
export type {StoreState};

function actions(read:()=>State, set:(next:Partial<State>)=>void) {
  const remember=(undo:Undo|null)=>set({undo});
  const commit=makeCommit(()=>read().db, db=>set({db,saveError:null}),saveError=>set({saveError}));
  const field=fieldActions(commit,read,remember);
  let loading:Promise<void>|undefined;
  const thumb=(table:'clips'|'references'|'materials',id:string,thumbUri:string)=>{
    void commit(db=>{
      const row=db[table].find(r=>r.id===id) ?? (table === 'materials'
        ? db.plans.flatMap(p => p.extras ?? []).find(m => m.id === id) : undefined);
      if(row) row.thumbUri=thumbUri;
      else if(table==='materials') deleteQuietly(new File(THUMBS_DIR,id+'.jpg'));
    }).catch(()=>{ /* Next startup can regenerate thumbnails. */ });
  };
  function makeThumb(row: Pick<Material, 'id' | 'uri'>) {
    void createMaterialThumb(row.id,row.uri).then(uri=>{
      if(uri) thumb('materials',row.id,uri);
    }).catch(()=>undefined);
  }
  const extras = extraActions(commit,()=>read().db, row => {
    field.clearUndo();
    makeThumb(row);
  }, shotId => {
    if(read().undo?.shotId === shotId) field.clearUndo();
    if(read().reviewUndo?.shotId === shotId) set({reviewUndo:null});
  });
  async function afterRemoval(planId:string,rows:Material[]) {
    if (rows.length) {
      const {terminateImport}=await import('../lib/captureImport');
      for(const m of rows) {
        if (m.originExtraNo) continue;
        await terminateImport(planId,m);
        deleteQuietly(new File(THUMBS_DIR,m.id+'.jpg'));
      }
    }
    await extras.cleanupExtras();
  }
  const addMaterials=async (shotId:string,captures:CaptureResult[])=>{
    const added:Material[]=[];
    const failedItems:CaptureResult[]=[];
    for(const capture of captures) {
      const requestId=capture.requestId ?? newId('mat');
      try {
        const shot=read().db.shots.find(s=>s.id===shotId);
        if(!shot || shot.cancelled || capture.isCancelled?.()) throw Error('镜头不可用');
        const existing=ownerOf(read().db,requestId)?.row;
        if (!existing && reserved(read().db,requestId)) throw Error('请求已终止');
        if(existing){
          if(!('shotId' in existing) || existing.originExtraNo || existing.shotId!==shotId
            || !sameOrigin(existing.importOrigin,capture.importOrigin)) throw Error('原片归属不符');
          added.push(existing);
          continue;
        }
        const stored=await storeCapture(shot.planId,shotId,{...capture,requestId});
        const material=await commit(db=>{
          const current=db.shots.find(s=>s.id===shotId && s.planId===shot.planId);
          if (!current || current.cancelled || capture.isCancelled?.()) throw Error('请求已取消');
          const prior=ownerOf(db,requestId)?.row;
          if (prior && (!('shotId' in prior) || prior.originExtraNo || prior.shotId!==shotId
            || !sameOrigin(prior.importOrigin,capture.importOrigin))) throw Error('原片归属不符');
          if(prior) return prior;
          if(reserved(db,requestId)) throw Error('请求已终止');
          const row:Material={
            ...stored,id:requestId,requestId,shotId,importOrigin:capture.importOrigin,thumbUri:null,createdAt:Date.now(),
            takeNo:++current.lastTakeNo,rating:'pending',reviewed:false,availability:'present',
          };
          db.materials.unshift(row);
          return row;
        },field.clearUndo);
        added.push(material);
        makeThumb(material);
      } catch {
        failedItems.push({...capture,requestId});
      }
    }
    return {added,failed:failedItems.length,failedItems};
  };

  return {
    ...field,
    ...extras,
    ...pkActions(commit,{probe:probePkMember,read:canReadPkFile},read,(before,next) => {
      const current = read();
      const update: Partial<State> = {};
      if (current.undo === before.undo && next.undo !== before.undo) update.undo = next.undo;
      if (current.reviewUndo === before.reviewUndo && next.reviewUndo !== before.reviewUndo) update.reviewUndo = next.reviewUndo;
      if (Object.keys(update).length) set(update);
    }),
    ...reviewActions(commit, () => read().reviewUndo, reviewUndo => set({reviewUndo}), shotId => {
      if (read().undo?.shotId === shotId) field.clearUndo();
    }, uri => probeMedia(uri) === 'present'),
    init:(rebuildReviews = false)=>{
      if(!loading) loading=loadDb(rebuildReviews).then(({db})=>{
        set({db,ready:true,undo:null,reviewUndo:null,saveError:null});
        void extras.cleanupExtras().then(()=>import('../lib/captureImport')).then(m=>m.recoverImports()).catch(()=>set({saveError:'有原片尚未恢复，请重启后重试'}));
      }).catch(error=>{loading=undefined;throw error;});
      return loading;
    },
    createPlan:(input:Pick<Plan,'title'|'episode'|'description'>)=>commit(db=>{
      const id=newId('plan'), now=Date.now();
      db.plans.unshift({id,title:input.title.trim()||'未命名拍摄计划',episode:input.episode?.trim()||undefined,
        description:input.description?.trim()||undefined,createdAt:now,updatedAt:now,editOrder:[],shootOrder:null,round:null});
      return id;
    }),
    updatePlan:(id:string,patch:Partial<Pick<Plan,'title'|'episode'|'description'>>)=>commit(db=>{
      const plan=getPlan(db,id);
      Object.assign(plan,patch,{title:patch.title?.trim()||plan.title,updatedAt:Date.now()});
    }),
    deletePlan:async(id:string)=>{
      const {withPlanRemoval}=await import('../lib/captureImport');
      const removed=await withPlanRemoval(id,()=>commit(db=>{
        const plan = getPlan(db,id);
        const result=removePlan(db,id);
        const rows=db.materials.filter(m=>result.removedShotIds.includes(m.shotId));
        for(const m of [...rows,...(plan.extras ?? [])]) queueExtraCleanup(result.db,id,m);
        Object.assign(db,result.db);
        return rows;
      },field.clearUndo));
      await afterRemoval(id,removed);
      deletePlanFiles(id);
    },
    importReference:async (planId:string, video:PickedVideo, title?:string)=>{
      const id=newId('ref');
      const stored=await importReferenceFile(planId,id,video);
      const thumbUri=await createReferenceThumb(planId,id,stored.uri);
      const reference:ReferenceVideo={...stored,id,planId,title:title?.trim()||referenceTitleFromFileName(video.fileName),
        thumbUri,durationMs:video.durationMs,width:video.width,height:video.height,sourceName:video.fileName,createdAt:Date.now()};
      await commit(db=>{getPlan(db,planId);db.references.push(reference);});
      void import('../lib/shotAnalysis').then(({analyze})=>analyze(reference)).catch(()=>undefined);
      return id;
    },
    updateReference:(id:string,title:string)=>commit(db=>{
      const ref=db.references.find(r=>r.id===id);
      if(!ref || !title.trim()) return false;
      ref.title=title.trim();
      return true;
    }),
    deleteReference:async(id:string)=>{
      const result=await commit(async db=>{
        const ref=db.references.find(r=>r.id===id);
        if(!ref) return;
        const removal=removeReference(db,id);
        const rows = db.materials.filter(m=>removal.removedShotIds.includes(m.shotId));
        for (const m of rows) queueExtraCleanup(removal.db,ref.planId,m);
        Object.assign(db,removal.db);
        return {ref,shots:removal.removedShotIds,rows};
      },field.clearUndo);
      if(!result) return;
      await afterRemoval(result.ref.planId,result.rows);
      result.shots.forEach(key=>deleteQuietly(shotDir(result.ref.planId,key)));
      deleteQuietly(new File(result.ref.uri));
    },
    createClip:(referenceId:string,input:Pick<Clip,'startMs'|'endMs'|'name'|'tagId'|'thumbUri'>,frames?:number[],include=false)=>commit(db=>{
      const reference=db.references.find(r=>r.id===referenceId);
      if(!reference) throw Error('参考视频已删除');
      const range = checkRange({ startMs: input.startMs, endMs: input.endMs }, reference?.durationMs ?? 0, frames);
      if (!range.ok) {
        const reason =
          range.problem === 'too-short'
            ? '镜头太短了，至少一帧'
            : range.problem === 'out-of-bounds'
              ? '镜头超出视频范围'
              : '起止时间不合法';
        throw new Error(reason);
      }
      const clip: Clip = {
        id: newId('clip'),
        referenceId,
        name: input.name.trim() || `${nextClipOrdinal(db.clips, referenceId)} 未命名镜头`,
        startMs: input.startMs,
        endMs: input.endMs,
        tagId: input.tagId,
        thumbUri: input.thumbUri ?? null,
        createdAt: Date.now(),
      };

      db.clips.push(clip);
      if(include) appendShot(db,reference.planId,clip);
      return clip.id;
    }),
    saveCandidates:(referenceId:string,ranges:{startMs:number;endMs:number}[],frames:number[])=>commit(db=>{
      const source = db.references.find((r) => r.id === referenceId);
      if (!source) throw Error('参考视频已删除');
      const existing = new Map(db.clips.filter((c) => c.referenceId === referenceId).map((c) => [c.startMs + '-' + c.endMs, c]));
      const planned = new Set(db.shots.filter((s) => s.planId === source.planId && s.referenceId === referenceId)
        .map((s) => s.startMs + '-' + s.endMs));
      const created: Clip[] = [];
      let added = 0;
      const ordinal = nextClipOrdinal(db.clips, referenceId);
      for (const range of ranges) {
        const key = range.startMs + '-' + range.endMs;
        if (planned.has(key)) continue;
        if (!checkRange(range, source.durationMs, frames).ok) throw Error('候选镜头时间异常');
        let clip = existing.get(key);
        if (!clip) {
          clip = {
            ...range, id: newId('clip'), referenceId, tagId: null, createdAt: Date.now(),
            name: '镜头 ' + String(ordinal + created.length).padStart(2, '0'),
          };
          created.push(clip);
        }
        planned.add(key);

        if(appendShot(db,source.planId,clip)) added++;
      }
      db.clips.push(...created);
      return {created,added};
    }),
    setClipThumb:(id:string,uri:string)=>thumb('clips',id,uri),
    setReferenceThumb:(id:string,uri:string)=>thumb('references',id,uri),
    setMaterialThumb:(id:string,uri:string)=>thumb('materials',id,uri),
    updateClip:(id:string,patch:Partial<Pick<Clip,'name'|'tagId'|'startMs'|'endMs'>>)=>commit(db=>{
      const clip=db.clips.find(c=>c.id===id);
      if(!clip) return;
      const name=patch.name?.trim()||clip.name;
      if(name!==clip.name) for(const shot of db.shots) {
        if(clipAlreadyInPlan([shot],shot.planId,clip)) Object.assign(shot,{name,clipId:id});
      }
      Object.assign(clip,patch,{name});
    }),
    deleteClip:(id:string)=>commit(db=>{db.clips=db.clips.filter(c=>c.id!==id);}),
    promoteClips:(planId:string,clipIds:string[])=>commit(db=>{
      let added=0;
      for(const id of clipIds){
        const clip=db.clips.find(c=>c.id===id);
        if(clip && appendShot(db,planId,clip)) added++;
      }
      return {added,skipped:clipIds.length-added};
    }),
    updateShot:(id:string,patch:Partial<Pick<Shot,'name'|'note'>>)=>commit(db=>{
      const shot=db.shots.find(s=>s.id===id);
      if(shot) Object.assign(shot,patch);
    }),
    addMaterials,
    addMaterial:async (id:string,capture:CaptureResult)=>(await addMaterials(id,[capture])).added[0]?.id??null,
    deleteMaterial:async (id:string)=>{
      const removed=await commit(db=>{
        const m=db.materials.find(t=>t.id===id);
        const shot=db.shots.find(s=>s.id===m?.shotId);
        if(!m || !shot || shot.cancelled) return;
        queueExtraCleanup(db,shot.planId,m);
        pruneReviews(getPlan(db,shot.planId),new Set([id]));
        invalidateTake(shot,m);
        db.materials=db.materials.filter(t=>t.id!==id);
        return {row:m,planId:shot.planId};
      },field.clearUndo);
      if(removed) {
        await afterRemoval(removed.planId,[removed.row]);
        if (!removed.row.originExtraNo) deleteQuietly(new File(removed.row.uri));
      }
    },
    createTag:(name:string,dimension:Tag['dimension']='other')=>commit(db=>{
      const trimmed=name.trim();
      if(!trimmed||db.tags.some(t=>t.name===trimmed)) return null;
      const id=newId('tag');
      const palette=['#FF6B4A','#60A5FA','#34D399','#FBBF24','#C084FC','#F472B6'];
      db.tags.push({id,name:trimmed,dimension,color:palette[db.tags.length%palette.length]!,builtin:false,createdAt:Date.now()});
      return id;
    }),
    updateTag:(id:string,name:string)=>commit(db=>{
      const tag=db.tags.find(t=>t.id===id);
      if(!tag||!name.trim()||db.tags.some(t=>t.id!==id && t.name===name.trim())) return false;
      tag.name=name.trim();
      return true;
    }),
    deleteTag:(id:string)=>commit(db=>{
      db.tags=db.tags.filter(t=>t.id!==id);
      for(const c of db.clips) if(c.tagId===id) c.tagId=null;
      for(const shot of db.shots) shot.tagIds=shot.tagIds.filter(t=>t!==id);
      for(const plan of db.plans) if(plan.round?.filter.tagIds.includes(id)) endRound(db,plan.id);
    },field.clearUndo),
  };
}

export const useStore = create<StoreState>((set,get)=>({
  db:emptyDb(Date.now()),ready:false,saveError:null,undo:null,reviewUndo:null,...actions(get,set),
}));
