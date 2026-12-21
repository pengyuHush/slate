import { requireOptionalNativeModule } from 'expo-modules-core';

interface SpeechModule {
  addListener(event: 'onSpeech', listener: (event: { id: string; text: string }) => void): { remove: () => void };
  requestPermission(): Promise<boolean>;
  reserve(id: string): boolean;
  listen(id: string): Promise<string>;
  stop(id: string, discard: boolean): void;
}

export default requireOptionalNativeModule<SpeechModule>('OfflineSpeech');
