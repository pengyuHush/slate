import { File } from 'expo-file-system';
import { create } from 'zustand';
import { removePlan, removeReference } from '../domain/cascade';
import { nextClipOrdinal, checkRange } from '../domain/clip';
import { newId } from '../domain/ids';
import { clipAlreadyInPlan, nextShotIndex } from '../domain/shot';
import { emptyDb, type Clip, type Db, type Id, type Material, type Plan, type ReferenceVideo, type Shot, type Tag } from '../domain/types';
import { loadDb, saveDb } from '../lib/db';
import { storeCapture, type CaptureResult } from '../lib/camera';
import { deletePlanFiles, deleteQuietly, shotDir } from '../lib/fs';
import { createMaterialThumb, createReferenceThumb } from '../lib/thumbs';
import { importReferenceFile, referenceTitleFromFileName, type PickedVideo } from '../lib/video';

const SAVE_DEBOUNCE_MS = 300;

export interface StoreState {
  db: Db;
  ready: boolean;
  saveError: string | null;
  init: () => Promise<void>;
  persist: (db?: Db) => void;
  createPlan: (input: { title: string; episode?: string; description?: string }) => Id;
  updatePlan: (id: Id, patch: Partial<Pick<Plan, 'title' | 'episode' | 'description'>>) => void;
  deletePlan: (id: Id) => Promise<void>;
  importReference: (planId: Id, video: PickedVideo, title?: string) => Promise<Id>;
  updateReference: (id: Id, title: string) => boolean;
  deleteReference: (id: Id) => Promise<void>;
  createClip: (referenceId: Id, input: { startMs: number; endMs: number; name: string; tagId: Id | null; thumbUri?: string | null }, frames?: number[]) => Id;
  saveCandidates: (referenceId: Id, ranges: { startMs: number; endMs: number }[], frames: number[]) => { created: Clip[]; added: number };
  setClipThumb: (id: Id, thumbUri: string) => void;
  setReferenceThumb: (id: Id, thumbUri: string) => void;
  setMaterialThumb: (id: Id, thumbUri: string) => void;
  updateClip: (id: Id, patch: Partial<Pick<Clip, 'name' | 'tagId' | 'startMs' | 'endMs'>>) => void;
  deleteClip: (id: Id) => void;
  promoteClips: (planId: Id, clipIds: Id[]) => { added: number; skipped: number };
  updateShot: (id: Id, patch: Partial<Pick<Shot, 'name' | 'tagId' | 'note'>>) => void;
  addMaterial: (shotId: Id, capture: CaptureResult) => Promise<Id | null>;
  addMaterials: (shotId: Id, captures: CaptureResult[]) => Promise<{ added: Material[]; failed: number }>;
  toggleFavorite: (id: Id) => void;
  deleteMaterial: (id: Id) => Promise<void>;
  createTag: (name: string) => Id | null;
  updateTag: (id: Id, name: string) => boolean;
  deleteTag: (id: Id) => void;
  setLastShootShot: (id: Id | null) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<StoreState>((set, get) => {
  const schedulePersist = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveDb(get().db).catch((error: unknown) => {
        set({ saveError: error instanceof Error ? error.message : '写入本地数据库失败' });
      });
    }, SAVE_DEBOUNCE_MS);
  };

  const commit = (mutator: (db: Db) => Db) => {
    const next = mutator(get().db);
    set({ db: next, saveError: null });
    schedulePersist();
    return next;
  };

  return {
    db: emptyDb(Date.now()),
    ready: false,
    saveError: null,

    init: async () => {
      const { db } = await loadDb();
      set({ db, ready: true });
    },

    persist: (db) => {
      schedulePersist();
      if (db) set({ db });
    },

    createPlan: ({ title, episode, description }) => {
      const now = Date.now();
      const plan: Plan = {
        id: newId('plan'),
        title: title.trim() || '未命名拍摄计划',
        episode: episode?.trim() || undefined,
        description: description?.trim() || undefined,
        createdAt: now,
        updatedAt: now,
      };
      commit((db) => ({ ...db, plans: [plan, ...db.plans] }));
      return plan.id;
    },

    updatePlan: (id, patch) => {
      commit((db) => ({
        ...db,
        plans: db.plans.map((plan) =>
          plan.id === id ? { ...plan, ...patch, title: (patch.title ?? plan.title).trim() || plan.title, updatedAt: Date.now() } : plan,
        ),
      }));
    },

    deletePlan: async (id) => {
      const result = removePlan(get().db, id);
      commit(() => result.db);
      deletePlanFiles(id);
    },

    importReference: async (planId, video, title) => {
      const id = newId('ref');
      const stored = await importReferenceFile(planId, id, video);
      const thumb = await createReferenceThumb(planId, id, stored.uri);
      const now = Date.now();
      const reference: ReferenceVideo = {
        id,
        planId,
        title: title?.trim() || referenceTitleFromFileName(video.fileName),
        uri: stored.uri,
        thumbUri: thumb,
        durationMs: video.durationMs,
        width: video.width,
        height: video.height,
        sourceName: video.fileName,
        createdAt: now,
      };
      commit((db) => ({ ...db, references: [...db.references, reference] }));
      void import('../lib/shotAnalysis').then(({ analyze }) => analyze(reference)).catch(() => {
        // Opening the breakdown screen retries analysis and exposes manual fallback.
      });
      return id;
    },

    updateReference: (id, title) => {
      const next = title.trim();
      if (!next) return false;
      const exists = get().db.references.some((reference) => reference.id === id);
      if (!exists) return false;
      commit((db) => ({
        ...db,
        references: db.references.map((reference) => (reference.id === id ? { ...reference, title: next } : reference)),
      }));
      return true;
    },

    deleteReference: async (id) => {
      const reference = get().db.references.find((r) => r.id === id);
      if (!reference) return;
      const result = removeReference(get().db, id);
      commit(() => result.db);
      for (const shotId of result.removedShotIds) deleteQuietly(shotDir(reference.planId, shotId));
      deleteQuietly(new File(reference.uri));
    },

    createClip: (referenceId, input, frames) => {
      const db = get().db;
      const reference = db.references.find((r) => r.id === referenceId);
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
      commit((current) => ({ ...current, clips: [...current.clips, clip] }));
      return clip.id;
    },

    saveCandidates: (referenceId, ranges, frames) => {
      const db = get().db;
      const source = db.references.find((r) => r.id === referenceId);
      if (!source) throw Error('参考视频已删除');
      const existing = new Map(db.clips.filter((c) => c.referenceId === referenceId).map((c) => [c.startMs + '-' + c.endMs, c]));
      const planned = new Set(db.shots.filter((s) => s.planId === source.planId && s.referenceId === referenceId)
        .map((s) => s.startMs + '-' + s.endMs));
      const created: Clip[] = [];
      const shots: Shot[] = [];
      const ordinal = nextClipOrdinal(db.clips, referenceId);
      const firstIndex = nextShotIndex(db.shots, source.planId);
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
        shots.push({
          id: newId('shot'), planId: source.planId, index: firstIndex + shots.length,
          referenceId, clipId: clip.id, name: clip.name, tagId: clip.tagId,
          startMs: clip.startMs, endMs: clip.endMs, createdAt: Date.now(),
        });
      }
      if (shots.length) commit((current) => ({
        ...current, clips: [...current.clips, ...created], shots: [...current.shots, ...shots],
      }));
      return { created, added: shots.length };
    },

    setClipThumb: (id, thumbUri) => {
      commit((db) => ({ ...db, clips: db.clips.map((c) => (c.id === id ? { ...c, thumbUri } : c)) }));
    },

    setReferenceThumb: (id, thumbUri) => {
      commit((db) => ({ ...db, references: db.references.map((r) => (r.id === id ? { ...r, thumbUri } : r)) }));
    },

    setMaterialThumb: (id, thumbUri) => {
      commit((db) => ({ ...db, materials: db.materials.map((m) => (m.id === id ? { ...m, thumbUri } : m)) }));
    },

    updateClip: (id, patch) => {
      const original = get().db.clips.find((c) => c.id === id);
      if (!original) return;
      const name = patch.name?.trim() || original.name;
      commit((db) => ({
        ...db,
        clips: db.clips.map((c) => (c.id === id ? { ...c, ...patch, name } : c)),
        shots: name === original.name ? db.shots : db.shots.map((shot) =>
          clipAlreadyInPlan([shot], shot.planId, original) ? { ...shot, clipId: id, name } : shot),
      }));
    },

    deleteClip: (id) => {
      commit((db) => ({ ...db, clips: db.clips.filter((c) => c.id !== id) }));
    },

    promoteClips: (planId, clipIds) => {
      const db = get().db;
      const created: Shot[] = [];
      let skipped = 0;
      let index = nextShotIndex(db.shots, planId);
      for (const clipId of clipIds) {
        const clip = db.clips.find((c) => c.id === clipId);
        if (!clip || clipAlreadyInPlan([...db.shots, ...created], planId, clip)) {
          skipped += 1;
          continue;
        }
        created.push({
          id: newId('shot'),
          planId,
          index,
          name: clip.name,
          tagId: clip.tagId,
          referenceId: clip.referenceId,
          clipId: clip.id,
          startMs: clip.startMs,
          endMs: clip.endMs,
          createdAt: Date.now(),
        });
        index += 1;
      }
      if (created.length) {
        commit((current) => ({ ...current, shots: [...current.shots, ...created] }));
      }
      return { added: created.length, skipped };
    },

    updateShot: (id, patch) => {
      commit((db) => ({
        ...db,
        shots: db.shots.map((shot) => (shot.id === id ? { ...shot, ...patch } : shot)),
      }));
    },

    addMaterial: async (shotId, capture) => {
      const { added } = await get().addMaterials(shotId, [capture]);
      return added[0]?.id ?? null;
    },

    /**
     * 批量入库：逐条复制，成功项汇总后一次 commit。
     * 选 10 条 4K 视频时不能并发复制，否则 IO 和内存会被打满；失败项不阻断其他条。
     */
    addMaterials: async (shotId, captures) => {
      const db = get().db;
      const shot = db.shots.find((s) => s.id === shotId);
      if (!shot || captures.length === 0) return { added: [], failed: shot ? 0 : captures.length };

      const created: Material[] = [];
      const base = Date.now();
      let failed = 0;

      for (const capture of captures) {
        try {
          const stored = await storeCapture(shot.planId, shotId, capture);
          created.push({
            id: newId('mat'),
            shotId,
            uri: stored.uri,
            // 封面在入库之后异步补，避免抽帧拖慢「拍完立刻看到素材」
            thumbUri: null,
            durationMs: stored.durationMs,
            sizeBytes: stored.sizeBytes,
            favorite: false,
            createdAt: base + created.length,
          });
        } catch {
          failed += 1;
        }
      }

      if (!created.length) return { added: [], failed };

      commit((current) => ({
        ...current,
        materials: [...created, ...current.materials],
        lastShootShotId: shotId,
      }));

      for (const material of created) {
        void createMaterialThumb(material.id, material.uri)
          .then((thumbUri) => {
            if (thumbUri) get().setMaterialThumb(material.id, thumbUri);
          })
          .catch(() => undefined);
      }

      return { added: created, failed };
    },


    toggleFavorite: (id) => {
      commit((db) => ({
        ...db,
        materials: db.materials.map((m) => (m.id === id ? { ...m, favorite: !m.favorite } : m)),
      }));
    },

    deleteMaterial: async (id) => {
      const db = get().db;
      const material = db.materials.find((m) => m.id === id);
      if (!material) return;
      commit((current) => ({ ...current, materials: current.materials.filter((m) => m.id !== id) }));
      deleteQuietly(new File(material.uri));
    },

    createTag: (name) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const db = get().db;
      if (db.tags.some((t) => t.name === trimmed)) return null;
      const palette = ['#FF6B4A', '#60A5FA', '#34D399', '#FBBF24', '#C084FC', '#F472B6'];
      const tag: Tag = {
        id: newId('tag'),
        name: trimmed,
        color: palette[db.tags.length % palette.length] ?? '#9C9CA6',
        builtin: false,
        createdAt: Date.now(),
      };
      commit((current) => ({ ...current, tags: [...current.tags, tag] }));
      return tag.id;
    },

    updateTag: (id, name) => {
      const trimmed = name.trim();
      if (!trimmed) return false;
      if (get().db.tags.some((t) => t.name === trimmed && t.id !== id)) return false;
      commit((db) => ({ ...db, tags: db.tags.map((t) => (t.id === id ? { ...t, name: trimmed } : t)) }));
      return true;
    },

    deleteTag: (id) => {
      commit((db) => ({
        ...db,
        tags: db.tags.filter((t) => t.id !== id),
        clips: db.clips.map((c) => (c.tagId === id ? { ...c, tagId: null } : c)),
        shots: db.shots.map((s) => (s.tagId === id ? { ...s, tagId: null } : s)),
      }));
    },

    setLastShootShot: (id) => {
      commit((db) => ({ ...db, lastShootShotId: id }));
    },
  };
});
