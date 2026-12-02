import { sanitizeName } from './format';
import { planShots, shotMaterials } from './shot';
import type { Db } from './types';

export interface ExportFile {
  /** 导出包内的文件名（含扩展名） */
  name: string;
  uri: string;
  size: number;
}

export interface ExportDir {
  /** 「01_开场-切菜特写」 */
  dirName: string;
  files: ExportFile[];
}

export interface ExportTree {
  /** 根目录名（计划标题） */
  rootName: string;
  dirs: ExportDir[];
  fileCount: number;
  totalBytes: number;
}

function extensionOf(uri: string): string {
  const clean = uri.split('?')[0] ?? uri;
  const last = clean.split('/').pop() ?? '';
  const dot = last.lastIndexOf('.');
  if (dot <= 0) return 'mp4';
  const ext = last.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : 'mp4';
}

/**
 * 导出目录树：`<计划名>/<序号>_<镜头名>/<序号>_<镜头内序号>.<ext>`
 * 纯函数，供 UI 预览与 zip 打包共用（design.md 4.3）。
 * 没有素材的镜头也返回一个空目录项。
 */
export function buildExportTree(db: Db, planId: string): ExportTree {
  const plan = db.plans.find((p) => p.id === planId);
  const rootName = sanitizeName(plan?.title ?? '', '拍摄计划');
  const dirs: ExportDir[] = [];
  let fileCount = 0;
  let totalBytes = 0;

  for (const shot of planShots(db, planId)) {
    const prefix = String(shot.index).padStart(2, '0');
    const materials = shotMaterials(db, shot.id).slice().sort((a, b) => a.createdAt - b.createdAt);
    const files: ExportFile[] = materials.map((material, i) => {
      const seq = String(i + 1).padStart(2, '0');
      fileCount += 1;
      totalBytes += material.sizeBytes;
      return {
        name: `${prefix}_${seq}.${extensionOf(material.uri)}`,
        uri: material.uri,
        size: material.sizeBytes,
      };
    });
    dirs.push({
      dirName: `${prefix}_${sanitizeName(shot.name, `镜头${prefix}`)}`,
      files,
    });
  }

  return { rootName, dirs, fileCount, totalBytes };
}

/** 归档页展示用的文件夹行（含「收藏」虚拟目录） */
export function buildArchiveRows(db: Db, planId: string) {
  const tree = buildExportTree(db, planId);
  const shots = planShots(db, planId);
  const shotIds = new Set(shots.map((s) => s.id));
  const favorites = db.materials.filter((m) => shotIds.has(m.shotId) && m.favorite);
  return {
    tree,
    rows: tree.dirs.map((dir, i) => ({
      key: shots[i]?.id ?? dir.dirName,
      name: dir.dirName,
      count: dir.files.length,
    })),
    favoriteCount: favorites.length,
    favoriteBytes: favorites.reduce((sum, m) => sum + m.sizeBytes, 0),
  };
}
