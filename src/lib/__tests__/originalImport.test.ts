import { describe, expect, it } from 'vitest';
import {
  CAPTURE_ENTRY_LABELS,
  libraryMultiVideoOptions,
  libraryOriginalOptions,
  MAX_LIBRARY_VIDEO_SELECTION,
} from '../originalImport';

describe('拍摄取素材契约', () => {
  it('拍摄页两个入口文案固定', () => {
    expect(CAPTURE_ENTRY_LABELS).toEqual({ shoot: '去拍摄', album: '从相册中选取' });
  });

  it('参考视频导入仍是单选、不裁剪、不转码', () => {
    expect(libraryOriginalOptions()).toMatchObject({
      mediaTypes: ['videos'],
      allowsMultipleSelection: false,
      selectionLimit: 1,
      orderedSelection: false,
      allowsEditing: false,
      quality: 1,
      videoExportPresetName: 'Passthrough',
    });
  });

  it('相册多选最多 10 条，按选择顺序，保持 Passthrough', () => {
    expect(MAX_LIBRARY_VIDEO_SELECTION).toBe(10);
    expect(libraryMultiVideoOptions()).toMatchObject({
      mediaTypes: ['videos'],
      allowsMultipleSelection: true,
      selectionLimit: 10,
      orderedSelection: true,
      allowsEditing: false,
      quality: 1,
      videoExportPresetName: 'Passthrough',
      preferredAssetRepresentationModeName: 'current',
      shouldDownloadFromNetwork: true,
    });
  });

  it('多选上限被夹在 1 到 10 之间', () => {
    expect(libraryMultiVideoOptions(0).selectionLimit).toBe(1);
    expect(libraryMultiVideoOptions(99).selectionLimit).toBe(10);
    expect(libraryMultiVideoOptions(Number.NaN).selectionLimit).toBe(10);
  });
});
