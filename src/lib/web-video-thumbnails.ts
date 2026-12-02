// Web 预览用的 expo-video-thumbnails 垫片：web 上不抽帧，封面统一回落到占位块。
export async function getThumbnailAsync(): Promise<{ uri: string; width: number; height: number }> {
  throw new Error('video thumbnails are not supported on web');
}
