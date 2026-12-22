import { File } from 'expo-file-system';
export function probeMedia(uri: string): 'present' | 'missing' | 'unknown' {
  try {
    if (uri.startsWith('demo:')) return 'unknown';
    const file = new File(uri);
    const info = file.info();
    if (!info.exists) return 'missing';
    return typeof info.size !== 'number' ? 'unknown' : info.size > 0 ? 'present' : 'missing';
  } catch {
    return 'unknown';
  }
}
