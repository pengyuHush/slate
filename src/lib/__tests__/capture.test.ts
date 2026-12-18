/* eslint-disable import/first -- vi.mock 必须在被导入模块之前 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.hoisted(() => ({
  cameraGranted: true,
  recordWithSystemCamera: vi.fn(async () => ({
    uri: 'file:///cache/capture.mp4',
    durationMs: 1000,
    width: 1080,
    height: 1920,
    fileName: 'capture.mp4',
    fileSize: 1024,
    codec: 'h264',
  })),
}));

vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn(async () => ({ granted: capture.cameraGranted })),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

vi.mock('../../../modules/capture-kit', () => ({
  getCaptureKitNative: () => ({
    recordWithSystemCamera: capture.recordWithSystemCamera,
  }),
  getCapturePreview: vi.fn(),
}));

import { recordWithSystemCamera, requestCapturePermissions } from '../capture';
import { PermissionDeniedError } from '../permissions';

beforeEach(() => {
  capture.cameraGranted = true;
  capture.recordWithSystemCamera.mockClear();
});

describe('Android 系统相机权限', () => {
  it('通过系统相机权限 API 请求 CAMERA', async () => {
    await expect(requestCapturePermissions()).resolves.toBe(true);
  });

  it('拒绝权限时抛 PermissionDeniedError，不启动系统相机', async () => {
    capture.cameraGranted = false;

    await expect(recordWithSystemCamera()).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(recordWithSystemCamera()).rejects.toMatchObject({ kind: 'camera' });
    expect(capture.recordWithSystemCamera).not.toHaveBeenCalled();
  });

  it('授权后才调用原生系统相机', async () => {
    await expect(recordWithSystemCamera()).resolves.toMatchObject({ fileName: 'capture.mp4' });
    expect(capture.recordWithSystemCamera).toHaveBeenCalledTimes(1);
  });
});
