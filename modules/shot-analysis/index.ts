import { requireOptionalNativeModule } from 'expo-modules-core';

interface ShotAnalysis {
  scan(uri: string): Promise<number[]>;
  preview(uri: string, ms: number): Promise<string>;
}

const nativePreview = requireOptionalNativeModule<ShotAnalysis>('ShotAnalysis');

export default nativePreview;

// All thumbnail consumers share one decoder slot. Recheck visibility after waiting.
let pending = Promise.resolve();

export function readPreview(uri: string, ms: number, needed: () => boolean = () => true) {
  const job = pending.then(() => needed() && nativePreview ? nativePreview.preview(uri, ms) : null);
  pending = job.then(() => undefined, () => undefined);
  return job;
}
