import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { refDir, copyInto, ensureDir, fileSize } from './fs';
import {
  libraryMultiVideoOptions,
  libraryOriginalOptions,
  MAX_LIBRARY_VIDEO_SELECTION,
  type LibraryOptions,
} from './originalImport';
import { PermissionDeniedError } from './permissions';

export interface PickedVideo {
  uri: string;
  durationMs: number;
  width: number;
  height: number;
  fileName?: string;
  fileSize?: number;
}

const EXT_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/webm': 'webm',
  'video/3gpp': '3gp',
};

function extensionOf(candidate: { fileName?: string | null; mimeType?: string | null; uri: string }): string {
  const name = candidate.fileName ?? candidate.uri.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot > 0) {
    const ext = name.slice(dot + 1).toLowerCase();
    if (/^[a-z0-9]{2,5}$/.test(ext)) return ext;
  }
  const byMime = candidate.mimeType ? EXT_BY_MIME[candidate.mimeType] : undefined;
  return byMime ?? 'mp4';
}

/** 相册文件名去掉扩展名，作为参考视频的默认名称 */
export function referenceTitleFromFileName(fileName?: string): string {
  const base = fileName?.replace(/\.[^.]+$/, '').trim();
  return base || '参考视频';
}

export function toPickedVideo(asset: ImagePicker.ImagePickerAsset): PickedVideo {
  return {
    uri: asset.uri,
    durationMs: Math.max(0, Math.round(asset.duration ?? 0)),
    width: asset.width ?? 0,
    height: asset.height ?? 0,
    fileName: asset.fileName ?? undefined,
    fileSize: asset.fileSize,
  };
}

export async function requestLibraryPermission(): Promise<boolean> {
  const result = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return result.granted;
}

/**
 * 打开系统相册选择视频（design.md 2.5 / ADR：只支持视频）。
 * iOS SDK54+ 在 Passthrough 下需要相册权限，所以先请求再打开。
 */
export async function pickVideoFromLibrary(): Promise<PickedVideo | null> {
  const granted = await requestLibraryPermission();
  if (!granted) throw new PermissionDeniedError('library');
  const result = await launchLibrary(libraryOriginalOptions());
  if (result.canceled || !result.assets?.length) return null;
  const first = result.assets[0];
  return first ? toPickedVideo(first) : null;
}

/** 拍摄页「从相册中选取」：最多 10 条，返回顺序与选择顺序一致 */
export async function pickVideosFromLibrary(limit: number = MAX_LIBRARY_VIDEO_SELECTION): Promise<PickedVideo[]> {
  const granted = await requestLibraryPermission();
  if (!granted) throw new PermissionDeniedError('library');
  const result = await launchLibrary(libraryMultiVideoOptions(limit));
  if (result.canceled || !result.assets?.length) return [];
  return result.assets.slice(0, limit).map(toPickedVideo);
}

function launchLibrary(options: LibraryOptions) {
  return ImagePicker.launchImageLibraryAsync({
    mediaTypes: options.mediaTypes as ImagePicker.MediaType[],
    allowsMultipleSelection: options.allowsMultipleSelection,
    selectionLimit: options.selectionLimit,
    orderedSelection: options.orderedSelection,
    allowsEditing: options.allowsEditing,
    quality: options.quality,
    videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    shouldDownloadFromNetwork: options.shouldDownloadFromNetwork,
  });
}

export function videoExtension(video: PickedVideo): string {
  return extensionOf({ fileName: video.fileName, uri: video.uri });
}

export interface ImportedReferenceFile {
  uri: string;
  sizeBytes: number;
}

/** 把选中的视频复制一份到计划目录（ADR：副本策略，源文件删除不影响计划） */
export async function importReferenceFile(
  planId: string,
  referenceId: string,
  video: PickedVideo,
): Promise<ImportedReferenceFile> {
  const dir = ensureDir(refDir(planId));
  const ext = videoExtension(video);
  const target = new File(dir, `${referenceId}.${ext}`);
  const uri = await copyInto(video.uri, target);
  return { uri, sizeBytes: fileSize(uri) };
}
