import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import type { ComponentType } from 'react';
import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';

export type CapturePosition = 'back' | 'front';

export interface CaptureFormat {
  id: string;
  width: number;
  height: number;
  fps: number;
  hdr: boolean;
}

export interface RecordedVideo {
  uri: string;
  durationMs: number;
  width: number;
  height: number;
  fileName: string;
  fileSize: number;
  codec: 'hevc' | 'h264';
}

export interface CaptureReadyEvent {
  formats: CaptureFormat[];
  activeFormatId: string | null;
}

export interface CaptureErrorEvent {
  code: string;
  message: string;
}

export interface CapturePreviewProps extends Pick<ViewProps, 'style'> {
  position?: CapturePosition;
  onReady?: (event: NativeSyntheticEvent<CaptureReadyEvent>) => void;
  onFormatChanged?: (event: NativeSyntheticEvent<{ formatId: string }>) => void;
  onRecordingStarted?: (event: Record<string, never>) => void;
  onRecordingTick?: (event: NativeSyntheticEvent<{ durationMs: number }>) => void;
  onRecordingFinished?: (event: NativeSyntheticEvent<RecordedVideo>) => void;
  onError?: (event: NativeSyntheticEvent<CaptureErrorEvent>) => void;
  onTilt?: (event: NativeSyntheticEvent<{ rollDegrees: number }>) => void;
}

/** 原生 View 暴露给 ref 的方法 */
export interface CapturePreviewHandle {
  startRecording(formatId?: string): Promise<void>;
  stopRecording(): Promise<void>;
  setFormat(formatId: string): Promise<void>;
  setTorch(enabled: boolean): Promise<void>;
  setZoom(factor: number): Promise<void>;
  setExposureBias(bias: number): Promise<void>;
  focusAt(x: number, y: number): Promise<void>;
}

interface CaptureKitNativeModule {
  saveToGallery(uri: string): Promise<void>;
  recordWithSystemCamera(): Promise<RecordedVideo | null>;
  getCaptureFormats(): Promise<{ formats: CaptureFormat[]; defaultFormatId: string | null }>;
  requestPermissions(): Promise<boolean>;
}

let nativeModule: CaptureKitNativeModule | null = null;
let previewComponent: ComponentType<CapturePreviewProps> | null = null;

export function getCaptureKitNative(): CaptureKitNativeModule {
  if (!nativeModule) {
    nativeModule = requireNativeModule<CaptureKitNativeModule>('CaptureKit');
  }
  return nativeModule;
}

/** 只有 iOS 需要原生预览 View；延迟创建，避免 Android 启动时去找 iOS 视图。 */
export function getCapturePreview(): ComponentType<CapturePreviewProps> {
  if (!previewComponent) {
    previewComponent = requireNativeViewManager<CapturePreviewProps>('CaptureKit', 'CapturePreviewView');
  }
  return previewComponent;
}
