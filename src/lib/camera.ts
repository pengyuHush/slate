import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system';
import { copyInto, ensureDir, fileSize, shotDir } from './fs';
import { PermissionDeniedError } from './permissions';
import { toPickedVideo, type PickedVideo } from './video';

export interface CaptureResult extends PickedVideo {
  sizeBytes: number;
}

export async function requestCameraPermission(): Promise<boolean> {
  const result = await ImagePicker.requestCameraPermissionsAsync();
  return result.granted;
}

/**
 * 调系统相机录像（design.md 2.5）。
 * iOS 用系统相机面板（UIImagePicker 系），Android 拉起系统相机 App；两端都能拿回文件。
 * 录制时长不设上限（videoMaxDuration: 0）。
 */
export async function captureVideo(): Promise<CaptureResult | null> {
  const granted = await requestCameraPermission();
  if (!granted) throw new PermissionDeniedError('camera');
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['videos'],
    allowsEditing: false,
    videoMaxDuration: 0,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.High,
  });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  const picked = toPickedVideo(asset);
  return { ...picked, sizeBytes: asset.fileSize ?? 0 };
}

/**
 * Android 上系统相机可能把 MainActivity 挤掉，返回时 App 被重建。
 * 重建后通过 getPendingResultAsync 取回结果（design.md 8 / R3）。
 */
export async function recoverPendingCapture(): Promise<CaptureResult | null> {
  try {
    const pending = await ImagePicker.getPendingResultAsync();
    if (!pending) return null;
    if (!('canceled' in pending)) return null;
    const result = pending as ImagePicker.ImagePickerResult;
    if (result.canceled || !result.assets?.length) return null;
    const asset = result.assets[0];
    if (!asset) return null;
    const picked = toPickedVideo(asset);
    return { ...picked, sizeBytes: asset.fileSize ?? 0 };
  } catch {
    return null;
  }
}

export interface StoredCapture {
  uri: string;
  sizeBytes: number;
  durationMs: number;
}

/** 把相机产出的临时文件搬到该镜头的素材目录 */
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
  const uri = await copyInto(capture.uri, target);
  const size = capture.sizeBytes || fileSize(uri);
  return { uri, sizeBytes: size, durationMs: capture.durationMs };
}
