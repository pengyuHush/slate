import * as ImagePicker from 'expo-image-picker';
import { PermissionsAndroid, Platform } from 'react-native';
import {
  getCaptureKitNative,
  type CaptureFormat,
  type CapturePosition,
  type RecordedVideo,
} from '../../modules/capture-kit';
import { PermissionDeniedError } from './permissions';

export type { CaptureFormat, CapturePosition, RecordedVideo };
export type { CapturePreviewHandle, CapturePreviewProps } from '../../modules/capture-kit';
export { getCapturePreview } from '../../modules/capture-kit';

export type CaptureErrorCode =
  | 'permission-denied'
  | 'no-camera'
  | 'no-camera-app'
  | 'empty-output'
  | 'session-failed'
  | 'interrupted';

export class CaptureError extends Error {
  readonly code: CaptureErrorCode;

  constructor(code: CaptureErrorCode, message: string) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
  }
}

export function isCaptureError(error: unknown): error is CaptureError {
  return error instanceof CaptureError;
}

/** 把原生 Promise 的拒绝映射成带 code 的 CaptureError */
export function toCaptureError(error: unknown): CaptureError {
  if (isCaptureError(error)) return error;
  const record = error as { code?: string; message?: string } | null;
  const code = record?.code;
  const known: CaptureErrorCode[] = [
    'permission-denied',
    'no-camera',
    'no-camera-app',
    'empty-output',
    'session-failed',
    'interrupted',
  ];
  const safeCode = known.includes(code as CaptureErrorCode) ? (code as CaptureErrorCode) : 'session-failed';
  return new CaptureError(safeCode, record?.message ?? '拍摄失败，请重试');
}

export const CAPTURE_ERROR_MESSAGES: Record<CaptureErrorCode, string> = {
  'permission-denied': '需要相机和麦克风权限，请在系统设置里允许成片使用相机与麦克风。',
  'no-camera': '没有找到可用的摄像头。',
  'no-camera-app': '没有可用的系统相机，请改用相册选取。',
  'empty-output': '相机没有返回可用的视频，请重试或改用相册。',
  'session-failed': '相机启动失败，请重试。',
  interrupted: '录制已中断，请重拍。',
};

export function capturePreviewSupported(): boolean {
  return Platform.OS === 'ios';
}

export async function requestCapturePermissions(): Promise<boolean> {
  if (Platform.OS === 'ios') return getCaptureKitNative().requestPermissions();
  if (Platform.OS === 'android') {
    const result = await ImagePicker.requestCameraPermissionsAsync();
    return result.granted;
  }
  return true;
}

export async function getCaptureFormats(): Promise<{ formats: CaptureFormat[]; defaultFormatId: string | null }> {
  if (Platform.OS !== 'ios') return { formats: [], defaultFormatId: null };
  return getCaptureKitNative().getCaptureFormats();
}

export async function saveRecordingToGallery(uri: string): Promise<void> {
  if (Platform.OS === 'ios') return getCaptureKitNative().saveToGallery(uri);
  if (Platform.OS !== 'android') return;
  if (Platform.Version < 29) {
    const access = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);
    if (access !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('未获得相册写入权限');
  }
  await getCaptureKitNative().saveToGallery(uri);
}

/** Android：系统相机默认参数录制，写完 App 文件后返回；取消返回 null */
export async function recordWithSystemCamera(): Promise<RecordedVideo | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const granted = await requestCapturePermissions();
    if (!granted) throw new PermissionDeniedError('camera');
    return await getCaptureKitNative().recordWithSystemCamera();
  } catch (error) {
    if (error instanceof PermissionDeniedError) throw error;
    throw toCaptureError(error);
  }
}
