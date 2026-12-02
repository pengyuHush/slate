import { Alert, Linking } from 'react-native';
import { isPermissionDenied, openAppSettings, permissionCopy } from '../lib/permissions';

/**
 * 统一的「权限被拒」提示：给出「去设置」按钮，而不是让操作静默失败。
 * 返回 true 表示这次错误已经被处理（调用方不要再弹通用错误）。
 */
export function handlePermissionError(error: unknown): boolean {
  if (!isPermissionDenied(error)) return false;
  const copy = permissionCopy[error.kind];
  Alert.alert(copy.title, copy.message, [
    { text: '取消', style: 'cancel' },
    {
      text: '去设置',
      onPress: () => {
        void openAppSettings();
      },
    },
  ]);
  return true;
}

/** 方便单测与调试时确认 Linking 可用 */
export const settingsLinkAvailable = typeof Linking.openSettings === 'function';
