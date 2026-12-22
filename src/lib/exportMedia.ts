import { File } from 'expo-file-system';
import type { Availability, ExtraTake, Material } from '../domain/types';

// Share the same probe between the store transaction and the final pre-share check.
export function inspectMedia(material: ExtraTake | Material): { size: number; status: Availability; modified?: number } {
  if (material.availability === 'corrupt') return { size: 0, status: 'corrupt' };
  if (material.uri.startsWith('demo:')) return { size:0, status:'unknown' };
  try {
    const file = new File(material.uri);
    const info = typeof file.info === 'function' ? file.info() : file;
    if (!info.exists || info.size === 0) return { size: 0, status: 'missing' };
    if (info.size == null || !Number.isSafeInteger(info.size) || info.size < 0) return { size: 0, status: 'unknown' };
    if (Number.isSafeInteger(material.sizeBytes) && material.sizeBytes > 0 && info.size !== material.sizeBytes)
      return { size: 0, status: 'missing' };
    return { size: info.size, modified: info.modificationTime ?? undefined, status: 'present' };
  } catch {
    return { size: 0, status: 'unknown' };
  }
}
