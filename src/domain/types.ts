export type Id = string;

export interface Tag {
  id: Id;
  name: string;
  color: string;
  builtin: boolean;
  createdAt: number;
}

export interface Plan {
  id: Id;
  title: string;
  episode?: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ReferenceVideo {
  id: Id;
  planId: Id;
  title: string;
  /** 沙盒内副本，file:// 绝对路径 */
  uri: string;
  thumbUri: string | null;
  durationMs: number;
  width: number;
  height: number;
  sourceName?: string;
  createdAt: number;
}

export interface Clip {
  id: Id;
  referenceId: Id;
  name: string;
  startMs: number;
  endMs: number;
  tagId: Id | null;
  /** 该镜头区间起点的缩略图，null 表示还没生成 */
  thumbUri?: string | null;
  createdAt: number;
}

export interface Shot {
  id: Id;
  planId: Id;
  /** 同一 planId 内唯一、从 1 递增、删除后不复用 */
  index: number;
  name: string;
  tagId: Id | null;
  referenceId: Id;
  /** 来源参考镜头。同一计划里同一个 clipId 只能进清单一次 */
  clipId?: Id;
  startMs: number;
  endMs: number;
  note?: string;
  createdAt: number;
}

export interface Material {
  id: Id;
  shotId: Id;
  /** 必须位于该 shotId 的素材目录内 */
  uri: string;
  thumbUri: string | null;
  durationMs: number;
  sizeBytes: number;
  favorite: boolean;
  createdAt: number;
}

export interface Db {
  schemaVersion: 1;
  plans: Plan[];
  references: ReferenceVideo[];
  clips: Clip[];
  shots: Shot[];
  materials: Material[];
  tags: Tag[];
  /** Android 拍摄返回补偿用 */
  lastShootShotId: Id | null;
}

export const DB_SCHEMA_VERSION = 1 as const;

export const emptyDb = (now: number): Db => ({
  schemaVersion: DB_SCHEMA_VERSION,
  plans: [],
  references: [],
  clips: [],
  shots: [],
  materials: [],
  tags: defaultTags(now),
  lastShootShotId: null,
});

export const BUILTIN_TAG_NAMES = ['工人出镜', '博主出镜', '网络素材'] as const;

export function defaultTags(now: number): Tag[] {
  const colors = ['#FF6B4A', '#60A5FA', '#34D399'];
  return BUILTIN_TAG_NAMES.map((name, i) => ({
    id: `tag-builtin-${i + 1}`,
    name,
    color: colors[i] ?? '#9C9CA6',
    builtin: true,
    createdAt: now,
  }));
}
