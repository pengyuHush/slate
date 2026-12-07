/* eslint-disable import/first -- vi.mock 必须写在被 mock 的 import 之前（vitest 会提升 mock） */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { launchImageLibraryAsync } = vi.hoisted(() => ({ launchImageLibraryAsync: vi.fn() }));

vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: vi.fn(async () => ({ granted: true })),
  launchImageLibraryAsync,
  VideoExportPreset: { Passthrough: 0 },
  UIImagePickerPreferredAssetRepresentationMode: { Current: 'current' },
}));

vi.mock('react-native', () => ({
  Linking: { openSettings: vi.fn(async () => undefined) },
}));

vi.mock('expo-file-system', () => {
  class MockFile {
    uri: string;
    exists = true;
    size = 0;
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
    }
    create() {}
    delete() {}
    async write() {}
    async text() {
      return '';
    }
    async copy() {}
    async move() {}
    copySync() {}
    readableStream() {
      throw new Error('not used');
    }
    writableStream() {
      throw new Error('not used');
    }
  }
  class MockDirectory {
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
    File: MockFile,
    Directory: MockDirectory,
    Paths: { document: new MockDirectory('file:///documents'), cache: new MockDirectory('file:///cache'), availableDiskSpace: 1 },
  };
});

import { pickVideosFromLibrary } from '../video';

function asset(index: number) {
  return {
    uri: `file:///cache/v${index}.mp4`,
    duration: 1000 * index,
    width: 2160,
    height: 3840,
    fileName: `v${index}.mp4`,
    fileSize: 100 * index,
  };
}

describe('相册多选入口', () => {
  beforeEach(() => {
    launchImageLibraryAsync.mockReset();
    launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [asset(1), asset(2), asset(3)] });
  });

  it('把多选参数原样交给系统选择器', async () => {
    await pickVideosFromLibrary();
    expect(launchImageLibraryAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsMultipleSelection: true,
        selectionLimit: 10,
        orderedSelection: true,
        allowsEditing: false,
        quality: 1,
      }),
    );
  });

  it('按返回顺序映射为 PickedVideo，并尊重 limit', async () => {
    const picked = await pickVideosFromLibrary(2);
    expect(picked.map((item) => item.fileName)).toEqual(['v1.mp4', 'v2.mp4']);
    expect(picked[0]).toMatchObject({ durationMs: 1000, width: 2160, height: 3840, fileSize: 100 });
  });

  it('用户取消返回空数组', async () => {
    launchImageLibraryAsync.mockResolvedValueOnce({ canceled: true, assets: null });
    await expect(pickVideosFromLibrary()).resolves.toEqual([]);
  });
});
