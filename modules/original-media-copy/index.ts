import { requireNativeModule } from 'expo-modules-core';

type OriginalMediaCopyNative = {
  copyOriginal(source: string, destination: string): Promise<string>;
};

/** 用 EXTRA_ACCEPT_ORIGINAL_MEDIA_FORMAT 把 Android content URI 按原字节复制到目标文件。 */
export function copyAndroidOriginalFile(source: string, destination: string): Promise<string> {
  const native = requireNativeModule<OriginalMediaCopyNative>('OriginalMediaCopy');
  return native.copyOriginal(source, destination);
}
