import { File } from 'expo-file-system';
import * as VideoThumbnails from 'expo-video-thumbnails';
import { newId } from '../domain/ids';
import type { Db } from '../domain/types';
import { ensureDir, refDir, THUMBS_DIR } from './fs';

/**
 * 视频封面：取指定时间点的那一帧存成 jpg。
 * 参考视频取第 0 帧，参考镜头取区间起点那一帧（「封面用第一个画面」）。
 * 失败一律返回 null，UI 回落到占位块，不影响主流程。
 */
export async function captureFrame(uri: string, timeMs: number, dest: File): Promise<string | null> {
  try {
    const { uri: cacheUri } = await VideoThumbnails.getThumbnailAsync(uri, {
      time: Math.max(0, Math.round(timeMs)),
      quality: 0.7,
    });
    ensureDir(dest.parentDirectory);
    if (dest.exists) dest.delete();
    await new File(cacheUri).copy(dest);
    return dest.uri;
  } catch {
    return null;
  }
}

export async function createReferenceThumb(planId: string, referenceId: string, videoUri: string): Promise<string | null> {
  return captureFrame(videoUri, 0, new File(refDir(planId), `${referenceId}.jpg`));
}

export async function createClipThumb(videoUri: string, startMs: number): Promise<string | null> {
  const dest = new File(THUMBS_DIR, `${newId('thumb')}.jpg`);
  try {
    const { default: native, readPreview } = await import('../../modules/shot-analysis');
    if (native) {
      const data = await readPreview(videoUri, startMs);
      if (!data) return null;
      ensureDir(THUMBS_DIR);
      dest.create();
      await dest.write(data.split(',')[1], { encoding: 'base64' });
      return dest.uri;
    }
  } catch { /* Older builds and unsupported codecs still have the Expo fallback. */ }
  return captureFrame(videoUri, startMs, dest);
}

/** 拍摄素材的封面：取录到的那段视频第 0 帧 */
export async function createMaterialThumb(materialId: string, videoUri: string): Promise<string | null> {
  return captureFrame(videoUri, 0, new File(THUMBS_DIR, `${materialId}.jpg`));
}

export interface ThumbBackfillActions {
  setReferenceThumb: (id: string, thumbUri: string) => void;
  setClipThumb: (id: string, thumbUri: string) => void;
  setMaterialThumb: (id: string, thumbUri: string) => void;
}

/**
 * 给历史数据补封面：老版本导入的视频与已拆镜头没有 thumbUri，启动后在后台逐条补。
 * 顺序执行，避免一次性开一堆解码任务把内存打满。
 */
export async function backfillThumbnails(db: Db, actions: ThumbBackfillActions): Promise<number> {
  let created = 0;

  for (const reference of db.references) {
    if (reference.thumbUri) continue;
    const uri = await createReferenceThumb(reference.planId, reference.id, reference.uri);
    if (uri) {
      actions.setReferenceThumb(reference.id, uri);
      created += 1;
    }
  }

  const referenceById = new Map(db.references.map((reference) => [reference.id, reference]));
  for (const clip of db.clips) {
    if (clip.thumbUri) continue;
    const reference = referenceById.get(clip.referenceId);
    if (!reference) continue;
    const uri = await createClipThumb(reference.uri, clip.startMs);
    if (uri) {
      actions.setClipThumb(clip.id, uri);
      created += 1;
    }
  }

  for (const material of [...db.materials, ...db.plans.flatMap(plan => plan.extras ?? [])]) {
    if (material.thumbUri) continue;
    const uri = await createMaterialThumb(material.id, material.uri);
    if (uri) {
      actions.setMaterialThumb(material.id, uri);
      created += 1;
    }
  }

  return created;
}
