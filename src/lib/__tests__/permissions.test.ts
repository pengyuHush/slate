/* eslint-disable import/first -- vi.mock 必须在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 权限被拒必须有明确反馈，不能静默失败（设计稿 §8 错误态） */

const picker = vi.hoisted(() => ({
  cameraGranted: true,
  libraryGranted: true,
  cameraResult: { canceled: true, assets: null } as unknown,
  libraryResult: { canceled: true, assets: null } as unknown,
  pendingResult: null as unknown,
}));

vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn(async () => ({ granted: picker.cameraGranted })),
  requestMediaLibraryPermissionsAsync: vi.fn(async () => ({ granted: picker.libraryGranted })),
  launchImageLibraryAsync: vi.fn(async () => picker.libraryResult),
  VideoExportPreset: { Passthrough: 'passthrough' },
}));

vi.mock('expo-file-system', () => {
  class File {
    uri: string;
    exists = true;
    size = 0;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
    }
    create() {}
    delete() {}
    async copy() {}
    async write() {}
    async text() {
      return '';
    }
  }
  class Directory {
    uri: string;
    exists = true;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
    }
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  return {
    File,
    Directory,
    Paths: { document: new Directory('file:///document'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

const intent = vi.hoisted(() => ({
  startActivityAsync: vi.fn(async () => ({ resultCode: 0 })),
}));

vi.mock('expo-intent-launcher', () => ({
  startActivityAsync: intent.startActivityAsync,
}));

vi.mock('react-native', () => ({
  Linking: { openSettings: vi.fn(async () => undefined) },
  Alert: { alert: vi.fn() },
  Platform: { OS: 'ios' },
}));

import { openSystemCamera } from '../camera';
import { pickVideoFromLibrary } from '../video';
import { PermissionDeniedError } from '../permissions';
import { handlePermissionError } from '../permission-alert';
import { Alert } from 'react-native';

const videoAsset = {
  uri: 'file:///cache/cap.mp4',
  duration: 5000,
  width: 1080,
  height: 1920,
  fileName: 'cap.mp4',
  fileSize: 1024,
};

describe('系统相机入口', () => {
  beforeEach(() => {
    intent.startActivityAsync.mockClear();
  });

  it('iOS 不拉起相机', async () => {
    await expect(openSystemCamera()).resolves.toBe('instructions-only');
    expect(intent.startActivityAsync).not.toHaveBeenCalled();
  });
});

describe('相册权限', () => {
  beforeEach(() => {
    picker.cameraGranted = true;
    picker.libraryGranted = true;
    picker.cameraResult = { canceled: true, assets: null };
    picker.libraryResult = { canceled: true, assets: null };
    picker.pendingResult = null;
  });

  it('拒绝相册权限时抛 PermissionDeniedError(library)', async () => {
    picker.libraryGranted = false;
    await expect(pickVideoFromLibrary()).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(pickVideoFromLibrary()).rejects.toMatchObject({ kind: 'library' });
  });

  it('选中视频时返回时长与文件名', async () => {
    picker.libraryResult = { canceled: false, assets: [videoAsset] };
    await expect(pickVideoFromLibrary()).resolves.toMatchObject({ durationMs: 5000, fileName: 'cap.mp4' });
  });
});

describe('handlePermissionError', () => {
  beforeEach(() => {
    vi.mocked(Alert.alert).mockClear();
  });

  it('权限错误弹出「去设置」引导并返回 true', () => {
    expect(handlePermissionError(new PermissionDeniedError('camera'))).toBe(true);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(title).toBe('需要相机权限');
    expect(String(message)).toContain('系统设置');
    expect((buttons ?? []).map((b) => b.text)).toEqual(['取消', '去设置']);
  });

  it('相册权限用不同文案', () => {
    handlePermissionError(new PermissionDeniedError('library'));
    expect(vi.mocked(Alert.alert).mock.calls[0]?.[0]).toBe('需要相册权限');
  });

  it('普通错误不接管，返回 false', () => {
    expect(handlePermissionError(new Error('disk full'))).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('非错误值返回 false', () => {
    expect(handlePermissionError(undefined)).toBe(false);
    expect(handlePermissionError('boom')).toBe(false);
  });
});
