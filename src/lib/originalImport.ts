/**
 * 拍摄取素材的参数契约。
 * 这里只放纯数据，方便单测锁住「两个入口」和「相册多选上限」，
 * 不依赖原生模块。
 */

/** 拍摄页底部的两个入口 */
export const CAPTURE_ENTRY_LABELS = {
  shoot: '去拍摄',
  album: '从相册中选取',
} as const;

/** 相册一次最多选 10 条，和澄清结论一致 */
export const MAX_LIBRARY_VIDEO_SELECTION = 10;

interface LibraryBaseOptions {
  mediaTypes: ['videos'];
  allowsEditing: false;
  quality: 1;
  /** 不转码，保留原文件字节 */
  videoExportPresetName: 'Passthrough';
  /** iOS：尽量取当前表示，避免 iCloud 兼容转码 */
  preferredAssetRepresentationModeName: 'current';
  /** iOS：允许从 iCloud 拉取未下载的视频 */
  shouldDownloadFromNetwork: true;
}

export interface SingleLibraryOptions extends LibraryBaseOptions {
  allowsMultipleSelection: false;
  selectionLimit: 1;
  orderedSelection: false;
}

export interface MultiLibraryOptions extends LibraryBaseOptions {
  allowsMultipleSelection: true;
  selectionLimit: number;
  orderedSelection: true;
}

export type LibraryOptions = SingleLibraryOptions | MultiLibraryOptions;

/** 参考视频导入仍保持单选、Passthrough、不裁剪 */
export function libraryOriginalOptions(): SingleLibraryOptions {
  return {
    mediaTypes: ['videos'],
    allowsMultipleSelection: false,
    selectionLimit: 1,
    orderedSelection: false,
    allowsEditing: false,
    quality: 1,
    videoExportPresetName: 'Passthrough',
    preferredAssetRepresentationModeName: 'current',
    shouldDownloadFromNetwork: true,
  };
}

/** 拍摄页「从相册中选取」：最多 10 条，按选择顺序返回 */
export function libraryMultiVideoOptions(limit: number = MAX_LIBRARY_VIDEO_SELECTION): MultiLibraryOptions {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(MAX_LIBRARY_VIDEO_SELECTION, Math.floor(limit)))
    : MAX_LIBRARY_VIDEO_SELECTION;
  return {
    mediaTypes: ['videos'],
    allowsMultipleSelection: true,
    selectionLimit: safeLimit,
    orderedSelection: true,
    allowsEditing: false,
    quality: 1,
    videoExportPresetName: 'Passthrough',
    preferredAssetRepresentationModeName: 'current',
    shouldDownloadFromNetwork: true,
  };
}
