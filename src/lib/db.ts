import { Directory } from 'expo-file-system';
import { emptyDb, type Db } from '../domain/types';
import { invalidReviews, validateDb } from '../domain/validateDb';
import { newId } from '../domain/ids';
import { parseLocal, stringifyLocal } from './slatePaths';
import { validShotPk } from '../domain/pkValidation';
import { dbFile, dbPrevFile, dbTmpFile, PLANS_DIR, ensureRoot, ROOT, writeJsonAtomic } from './fs';

export interface LoadResult { db: Db }

export async function loadDb(rebuildReviews = false): Promise<LoadResult> {
  ensureRoot();
  const file = dbFile();
  if (!file.exists && (dbPrevFile().exists || dbTmpFile().exists)) {
    // 优先恢复上一次已提交的版本。第一次建库中断时才会只有临时文件。
    const source = dbPrevFile().exists ? dbPrevFile() : dbTmpFile();
    const candidate = parseLocal(await source.text(), ROOT.uri);
    if (!validateDb(candidate, true)) throw Error('数据库恢复记录校验失败，已停止写入。');
    source.moveSync(file, { overwrite: false });
  }
  if (!file.exists) {
    const pending = new Directory(ROOT, 'imports');
    if (dbPrevFile().exists || dbTmpFile().exists || PLANS_DIR.list().length ||
        (pending.exists && pending.list().length) || ROOT.list().some(f => f.name === 'db.json')) {
      throw Error('数据库缺失，仍有本地数据。已停止写入。');
    }
    const db = emptyDb(Date.now());
    await writeJsonAtomic(db);
    return { db };
  }
  const parsed = parseLocal(await file.text(), ROOT.uri);
  if ((parsed as {schemaVersion?:unknown} | null)?.schemaVersion !== 2)
    throw Error('数据版本不兼容。本版需全新安装，请先保留原有素材。');
  if (!validateDb(parsed, true)) throw Error('本地数据校验失败，已停止写入。');
  for (const shot of parsed.shots) {
    if (!validShotPk(shot)) {
      shot.pk = { id:newId('pk'), seq:0, planId:shot.planId, shotId:shot.id, blocked:'damaged' };
    }
  }
  const damaged = invalidReviews(parsed);
  if (damaged.length) {
    if (!rebuildReviews) throw Error('初筛进度损坏。可重建受影响计划的初筛进度，保留原片、评级和拍摄位置。');
    for (const plan of damaged) delete plan.reviews;
    parsed.revision++;
    await saveDb(parsed);
  }
  return { db: parsed };
}

// All callers run in the store's serial queue. A native rename can finish before its promise rejects.
export async function saveDb(db: Db) {
  try {
    await writeJsonAtomic(db);
  } catch (error) {
    const current = await dbFile().text().catch(() => '');
    if (current !== stringifyLocal(db, ROOT.uri)) throw error;
  }
}

export function storageRootUri(): string { return ROOT.uri; }
