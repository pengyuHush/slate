import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import type { ImportOrigin } from '../domain/types';
import { newId } from '../domain/ids';
import { copyAndroidOriginal, copyInto, deleteQuietly, ensureDir, extraDir, shotDir } from './fs';
import type { PickedVideo } from './video';

export interface CaptureResult extends PickedVideo {
  sizeBytes: number;
  requestId?: string;
  stagedUri?: string;
  importOrigin?: ImportOrigin;
  isCancelled?: () => boolean;
}

export interface StoredCapture {
  uri: string;
  sizeBytes: number;
  durationMs: number;
}

export function captureFiles(planId: string, shotId: string | null, id: string, video: PickedVideo) {
  if (![planId, shotId ?? 'extra', id].every((key) => /^[a-zA-Z0-9_-]+$/.test(key))) throw new Error('无效的入库路径');
  const ext = /\.([a-z0-9]{2,5})$/i.exec(video.fileName || video.uri)?.[1].toLowerCase() ?? 'mp4';
  const dir = shotId === null ? extraDir(planId) : shotDir(planId, shotId);
  const name = id + '.' + ext;
  return { dir, target: new File(dir, name), temp: new File(dir, '.copy-' + name), retry: new File(dir, '.retry-' + name) };
}

export function validCopy(file: File, expected: number) {
  return file.exists && file.size > 0 && (!expected || file.size === expected);
}

/** 只有完成复制、核验和记录长度后，才把副本移动到固定路径。 */
export async function storeCapture(
  planId: string, shotId: string | null, capture: CaptureResult, copied?: (size: number) => void,
): Promise<StoredCapture> {
  const { dir, target, temp, retry } = captureFiles(planId, shotId, capture.requestId ?? newId('mat'), capture);
  const expected = capture.sizeBytes || capture.fileSize || 0;
  if (capture.stagedUri && target.uri !== capture.stagedUri) throw new Error('原片归属不符');
  if (!target.exists && !capture.stagedUri) {
    ensureDir(dir);
    // 未核实的临时副本可能是仅存的一份。用另一路径重新复制，成功就位前不删除它。
    let staged = expected && validCopy(temp, expected) ? temp : expected && validCopy(retry, expected) ? retry : null;
    if (!staged) {
      staged = temp.exists ? retry : temp;
      if (Platform.OS === 'android' && capture.uri.startsWith('content:')) await copyAndroidOriginal(capture.uri, staged);
      else await copyInto(capture.uri, staged);
    }
    if (!validCopy(staged, expected)) throw new Error('原片复制不完整');
    if (capture.isCancelled?.()) throw new Error('请求已取消');
    copied?.(staged.size);
    await staged.move(target);
    if (validCopy(target, expected)) deleteQuietly(staged === temp ? retry : temp);
  }
  if (!validCopy(target, expected)) throw new Error('原片校验失败');
  return { uri: target.uri, sizeBytes: target.size, durationMs: capture.durationMs };
}
