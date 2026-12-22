export type Id = string;

export type ShotStatus = '未拍' | '已通过' | '待确认' | '需补拍' | '已取消';
export type FieldFilter = { tagIds: Id[]; statuses: ShotStatus[] };
export type OrderView = 'edit' | 'shoot';
export type Rating = 'pending' | 'backup' | 'preferred' | 'rejected';
export type Availability = 'unknown' | 'present' | 'missing' | 'corrupt';

export interface Round {
  id: Id;
  filter: FieldFilter;
  orderedIds: Id[];
  cursor: number;
  manualRetakeId: Id | null;
  skippedIds: Id[];
  anchorId: Id;
  view: OrderView;
}

export interface Tag {
  dimension: 'person' | 'light' | 'location' | 'other';
  role?: 'worker' | 'host' | 'empty' | 'natural';
  id: Id;
  name: string;
  color: string;
  builtin: boolean;
  createdAt: number;
}

export type ReviewReason = 'skip' | 'later' | 'unreadable';
export interface ReviewSession {
  id: Id;
  step: number;
  shotId: Id | null;
  mode: 'unseen' | 'replay';
  order: Id[];
  queue: Id[];
  deferred: { id: Id; reason: ReviewReason }[];
  shortcutShotId: Id | null;
}
export interface Reviews {
  plan?: ReviewSession;
  shots?: ReviewSession[];
}

export interface Plan {
  reviews?: Reviews;
  lastExtraNo?: number;
  extras?: ExtraTake[];
  editOrder: Id[];
  shootOrder: Id[] | null;
  round: Round | null;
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
  pk?: PkSession | PkBlocked;
  id: Id;
  planId: Id;
  name: string;
  tagIds: Id[];
  cancelled: boolean;
  retakeRequested: boolean;
  confirmedIds: Id[];
  lastTakeNo: number;
  referenceId: Id;
  /** 来源参考镜头。同一计划里同一个 clipId 只能进清单一次 */
  clipId?: Id;
  startMs: number;
  endMs: number;
  note?: string;
  createdAt: number;
}

export type PkKey = { planId: Id; shotId: Id; id: Id; seq: number };
export type PkBlocked = PkKey & { blocked: 'damaged' | 'cancelled' };
export type PkMember = Pick<Material, 'id' | 'requestId' | 'takeNo' | 'sizeBytes' | 'rating' | 'ratingBeforeLoss'>
  & { confirmed: boolean };
export type PkPosition = { ms: number; ended: boolean };
export type PkTurn = {
  top: Id;
  bottom: Id;
  topPosition: PkPosition;
  bottomPosition: PkPosition;
  move: 'keep' | 'promote' | 'skip';
  fromRetry: boolean;
};
export type PkSession = PkKey & {
  version: 1;
  roster: PkMember[];
  startLastTakeNo: number;
  basePreferredId: Id | null;
  starId: Id | null;
  retake: boolean;
  oldRatings: Omit<PkMember, 'sizeBytes'>[];
  turns: PkTurn[];
  mode: 'duel' | 'result' | 'retry';
  retryId: Id | null;
  positions: (PkPosition & { id: Id })[];
  muted: boolean;
};

export interface ImportOrigin {
  source: 'camera' | 'album';
  sourceUri: string;
}

export type ExtraTake = Pick<Material, 'id' | 'requestId' | 'uri' | 'thumbUri' | 'durationMs' |
  'sizeBytes' | 'createdAt' | 'availability' | 'importOrigin'> & { extraNo: number };

export interface ExtraCleanup {
  planId: Id;
  id: Id;
  requestId: Id;
  ext: string;
  sizeBytes: number;
  importOrigin: ImportOrigin;
}

export interface Material {
  importOrigin?: ImportOrigin;
  originExtraNo?: number;
  id: Id;
  shotId: Id;
  /** 普通条位于镜头目录，归类的加拍保留在同计划 extras 目录 */
  uri: string;
  thumbUri: string | null;
  durationMs: number;
  sizeBytes: number;
  takeNo: number;
  rating: Rating;
  reviewed: boolean;
  availability: Availability;
  requestId: Id;
  ratingBeforeLoss?: Rating;
  createdAt: number;
}

export interface Db {
  pendingExtraCleanup?: ExtraCleanup[];
  schemaVersion: 2;
  revision: number;
  plans: Plan[];
  references: ReferenceVideo[];
  clips: Clip[];
  shots: Shot[];
  materials: Material[];
  tags: Tag[];
  lastRoundPlanId: Id | null;
}

export const DB_SCHEMA_VERSION = 2 as const;

export const emptyDb = (now: number): Db => ({
  schemaVersion: DB_SCHEMA_VERSION,
  revision: 0,
  plans: [],
  references: [],
  clips: [],
  shots: [],
  materials: [],
  tags: defaultTags(now),
  lastRoundPlanId: null,
});

export const BUILTIN_TAG_NAMES = ['工人出镜', '博主出镜', '网络素材', '空镜', '自然光'] as const;

export function defaultTags(now: number): Tag[] {
  const colors = ['#FF6B4A', '#60A5FA', '#34D399'];
  return BUILTIN_TAG_NAMES.map((name, i) => ({
    id: `tag-builtin-${i + 1}`,
    name,
    color: colors[i] ?? '#9C9CA6',
    dimension: i === 4 ? 'light' : i === 2 ? 'other' : 'person',
    role: (['worker', 'host', undefined, 'empty', 'natural'] as const)[i],
    builtin: true,
    createdAt: now,
  }));
}
