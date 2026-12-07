/** 拍摄正片只从相册原样导入。这些参数不依赖原生模块，方便单测锁住契约。 */

export const ANDROID_VIDEO_CAMERA_ACTION = 'android.media.action.VIDEO_CAMERA';

export interface LibraryOriginalOptions {
  mediaTypes: ['videos'];
  allowsMultipleSelection: false;
  allowsEditing: false;
  quality: 1;
  videoExportPresetName: 'Passthrough';
}

export function libraryOriginalOptions(): LibraryOriginalOptions {
  return {
    mediaTypes: ['videos'],
    allowsMultipleSelection: false,
    allowsEditing: false,
    quality: 1,
    videoExportPresetName: 'Passthrough',
  };
}

/** Android 可以打开系统相机 App。iOS 没有把成片交回的公开接口，只做说明。 */
export function systemCameraAccess(platform: string): 'open-app' | 'instructions-only' {
  return platform === 'android' ? 'open-app' : 'instructions-only';
}

export function shootImportLabel(): string {
  return '去系统相机拍摄后导入';
}

export function shootOpenCameraLabel(platform: string): string | null {
  return systemCameraAccess(platform) === 'open-app' ? '打开相机' : null;
}
