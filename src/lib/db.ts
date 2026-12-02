import { Directory, File } from 'expo-file-system';
import { emptyDb, type Db } from '../domain/types';
import { dbFile, dbPrevFile, ensureRoot, readJson, ROOT, writeJsonAtomic } from './fs';

export interface LoadResult {
  db: Db;
  /** 读到了损坏的 db.json 时的备份路径 */
  corruptedBackup?: string;
}

function isDbLike(value: unknown): value is Db {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Db>;
  return (
    candidate.schemaVersion === 1 &&
    Array.isArray(candidate.plans) &&
    Array.isArray(candidate.references) &&
    Array.isArray(candidate.clips) &&
    Array.isArray(candidate.shots) &&
    Array.isArray(candidate.materials) &&
    Array.isArray(candidate.tags)
  );
}

function backupCorrupted(): string | undefined {
  const file = dbFile();
  if (!file.exists) return undefined;
  try {
    const target = new File(ROOT, `db.corrupt-${Date.now()}.json`);
    file.copySync(target, { overwrite: true });
    return target.uri;
  } catch {
    return undefined;
  }
}

export async function loadDb(): Promise<LoadResult> {
  ensureRoot();
  const parsed = await readJson<unknown>(dbFile());
  if (parsed === null) return { db: emptyDb(Date.now()) };
  if (!isDbLike(parsed)) {
    const corruptedBackup = backupCorrupted();
    return { db: emptyDb(Date.now()), corruptedBackup };
  }
  const db = parsed;
  // 兜底：老数据缺字段时补齐，不静默丢整库
  return {
    db: {
      ...emptyDb(Date.now()),
      ...db,
      lastShootShotId: db.lastShootShotId ?? null,
      tags: db.tags.length ? db.tags : emptyDb(Date.now()).tags,
    },
  };
}

let chain: Promise<void> = Promise.resolve();

/** 串行化写入，避免并发覆盖；失败只抛给调用方，不阻塞后续写 */
export function saveDb(db: Db): Promise<void> {
  const task = chain.then(() => writeJsonAtomic(db));
  chain = task.catch(() => undefined);
  return task;
}

export async function restorePrev(): Promise<Db | null> {
  const prev = await readJson<unknown>(dbPrevFile());
  if (!isDbLike(prev)) return null;
  await writeJsonAtomic(prev);
  return prev;
}

export function storageRootUri(): string {
  return (ROOT as unknown as Directory).uri;
}
