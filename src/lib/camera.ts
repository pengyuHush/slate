import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import { copyAndroidOriginal, copyInto, ensureDir, fileSize, shotDir } from './fs';
import { ANDROID_VIDEO_CAMERA_ACTION, systemCameraAccess } from './originalImport';
import type { PickedVideo } from './video';

export interface CaptureResult extends PickedVideo {
  sizeBytes: number;
}

/** 只在 Android 拉起系统相机 App。不会接收录像结果，正片仍要用户从相册手选。 */
export async function openSystemCamera(): Promise<'opened' | 'instructions-only'> {
  if (systemCameraAccess(Platform.OS) !== 'open-app') return 'instructions-only';
  const { startActivityAsync } = await import('expo-intent-launcher');
  await startActivityAsync(ANDROID_VIDEO_CAMERA_ACTION);
  return 'opened';
}

export interface StoredCapture {
  uri: string;
  sizeBytes: number;
  durationMs: number;
}

/** 把用户选中的原片按字节搬到该镜头的素材目录 */
export async function storeCapture(planId: string, shotId: string, capture: CaptureResult): Promise<StoredCapture> {
  const dir = ensureDir(shotDir(planId, shotId));
  const stamp = new Date();
  const name = [
    stamp.getFullYear(),
    String(stamp.getMonth() + 1).padStart(2, '0'),
    String(stamp.getDate()).padStart(2, '0'),
    '-',
    String(stamp.getHours()).padStart(2, '0'),
    String(stamp.getMinutes()).padStart(2, '0'),
    String(stamp.getSeconds()).padStart(2, '0'),
    '-',
    String(stamp.getMilliseconds()).padStart(3, '0'),
  ].join('');
  const ext = capture.fileName?.split('.').pop()?.toLowerCase();
  const safeExt = ext && /^[a-z0-9]{2,5}$/.test(ext) ? ext : 'mp4';
  const target = new File(dir, `${name}.${safeExt}`);
  const uri =
    Platform.OS === 'android' && capture.uri.startsWith('content:')
      ? await copyAndroidOriginal(capture.uri, target)
      : await copyInto(capture.uri, target);
  const size = capture.sizeBytes || capture.fileSize || fileSize(uri);
  return { uri, sizeBytes: size, durationMs: capture.durationMs };
}
