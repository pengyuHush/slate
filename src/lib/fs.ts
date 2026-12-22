import { Directory, File, Paths } from 'expo-file-system';
import { stringifyLocal } from './slatePaths';

/**
 * 沙盒目录约定（design.md 5.3）。
 * 磁盘一律用 id 命名；「序号_镜头名」只出现在导出目录与归档页展示层。
 */
export const ROOT = new Directory(Paths.document, 'Slate');
export const PLANS_DIR = new Directory(ROOT, 'plans');
export const THUMBS_DIR = new Directory(ROOT, 'thumbs');

/**
 * 这些用函数而不是模块级常量，原因有两个：
 * 1. `File.move()` 会把实例自身的 uri 改到新位置，常量复用会导致第二次写库「自己移动到自己」；
 * 2. expo-file-system 的 move 保护会把「目标路径是源路径前缀」判成「目标包含源」，
 *    所以临时文件名不能叫 `db.json.tmp`（db.json 是它的前缀），改用 `.db-tmp`。
 */
export const dbFile = () => new File(ROOT, 'db.json');
export const dbPrevFile = () => new File(ROOT, 'db.prev.json');
export const dbTmpFile = () => new File(ROOT, '.db-tmp');

export const planDir = (planId: string) => new Directory(PLANS_DIR, planId);
export const extraDir = (planId: string) => new Directory(planDir(planId), 'extras');
export const refDir = (planId: string) => new Directory(planDir(planId), 'references');
export const shotsDir = (planId: string) => new Directory(planDir(planId), 'shots');
export const shotDir = (planId: string, shotId: string) => new Directory(shotsDir(planId), shotId);
export const exportDir = (planId: string) => new Directory(planDir(planId), 'exports');

export function ensureDir(dir: Directory): Directory {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function ensureRoot(): void {
  ensureDir(ROOT);
  ensureDir(PLANS_DIR);
}

/** 读取 JSON；文件不存在返回 null（不抛错） */
export async function readJson<T>(file: File): Promise<T | null> {
  if (!file.exists) return null;
  try {
    const text = await file.text();
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

// Expo 的 overwrite 会先删目标。仅在同一目录内改名到空路径，旧版始终可从
// target 或 previous 读取。调用方按记录串行写入，读取时仍须校验内容和归属。
export function publishStaged(tmp: File, target: File, previous: File, keepPrevious = false) {
  if (target.exists) {
    if (previous.exists) previous.delete();
    new File(target.uri).moveSync(previous, { overwrite: false });
  }
  // 不回收失败时的 previous，进程中断或下次重试仍有同一份已提交记录。
  tmp.moveSync(target, { overwrite: false });
  if (!keepPrevious) deleteQuietly(previous);
}

export async function writeJsonAtomic(value: unknown): Promise<void> {
  ensureDir(ROOT);
  const tmp = dbTmpFile();
  const file = dbFile();
  const prev = dbPrevFile();
  const payload = stringifyLocal(value, ROOT.uri);
  if (!tmp.exists) tmp.create({ intermediates: true, overwrite: true });
  await tmp.write(payload);
  publishStaged(tmp, file, prev, true);
}

export function deleteQuietly(target: File | Directory): void {
  try {
    if (target.exists) target.delete();
  } catch {
    // 删除失败不阻断上层清理，调用方记录残留
  }
}

/** 递归删除某个计划的全部文件（references / shots / exports） */
export function deletePlanFiles(planId: string): string[] {
  const failed: string[] = [];
  const dir = planDir(planId);
  if (!dir.exists) return failed;
  try {
    dir.delete();
  } catch {
    failed.push(dir.uri);
  }
  return failed;
}

export function availableBytes(): number {
  try {
    return Paths.availableDiskSpace;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

/** 复制一个外部文件到目标位置，返回目标 uri；已存在则覆盖 */
export async function copyInto(sourceUri: string, target: File): Promise<string> {
  ensureDir(target.parentDirectory);
  if (target.exists) target.delete();
  try {
    const source = new File(sourceUri);
    await source.copy(target);
    return target.uri;
  } catch (error) {
    if (target.exists) target.delete();
    throw error;
  }
}

/**
 * Android content URI 必须向系统声明要原始格式。
 * 失败时删掉半截文件，调用方不得把它记成素材。
 */
export async function copyAndroidOriginal(sourceUri: string, target: File): Promise<string> {
  ensureDir(target.parentDirectory);
  if (target.exists) target.delete();
  try {
    const { copyAndroidOriginalFile } = await import('../../modules/original-media-copy');
    await copyAndroidOriginalFile(sourceUri, target.uri);
    return target.uri;
  } catch (error) {
    if (target.exists) target.delete();
    throw error;
  }
}

export function fileSize(uri: string): number {
  try {
    const file = new File(uri);
    return file.exists ? file.size : 0;
  } catch {
    return 0;
  }
}
