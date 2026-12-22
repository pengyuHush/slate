import { File, FileMode } from 'expo-file-system';
import { pkSize } from '../domain/pk';
import type { Availability, Material, PkMember } from '../domain/types';
import { inspectMedia } from './exportMedia';

export function probePkMember(material: Material, member?: PkMember): Availability {
  if (material.availability === 'missing' || material.availability === 'corrupt') return material.availability;
  const expected = pkSize(material.sizeBytes);
  if (member && member.sizeBytes !== expected) return 'missing';
  const info = inspectMedia(material);
  if (info.status !== 'present') return info.status;
  return expected && expected !== info.size ? 'missing' : 'present';
}

export function canReadPkFile(uri: string) {
  try {
    const handle = new File(uri).open(FileMode.ReadOnly);
    try { return handle.readBytesSync(1).length === 1; }
    finally { handle.close(); }
  } catch {
    return false;
  }
}
