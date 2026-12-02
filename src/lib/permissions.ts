import { Linking } from 'react-native';

/** 权限被拒时不再静默返回 null，而是抛这个错误，让 UI 能给出「去设置」引导 */
export class PermissionDeniedError extends Error {
  readonly kind: 'camera' | 'library';

  constructor(kind: 'camera' | 'library') {
    super(kind === 'camera' ? '没有相机权限' : '没有相册权限');
    this.name = 'PermissionDeniedError';
    this.kind = kind;
  }
}

export function isPermissionDenied(error: unknown): error is PermissionDeniedError {
  return error instanceof PermissionDeniedError;
}

export const permissionCopy: Record<'camera' | 'library', { title: string; message: string }> = {
  camera: {
    title: '需要相机权限',
    message: '拍摄要打开系统相机，请在系统设置里允许 FShot 使用相机和麦克风。',
  },
  library: {
    title: '需要相册权限',
    message: '导入参考视频需要读取相册，请在系统设置里允许 FShot 访问照片。',
  },
};

/** 打开系统设置页；部分安卓机不支持直接跳转，失败时静默（用户可手动去设置） */
export async function openAppSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    // 忽略：不同 ROM 行为不一致，不额外打扰用户
  }
}
