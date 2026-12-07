import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  libraryOriginalOptions,
  shootImportLabel,
  shootOpenCameraLabel,
  systemCameraAccess,
} from '../originalImport';

describe('原片导入契约', () => {
  it('相册导入不裁剪、不再压缩', () => {
    expect(libraryOriginalOptions()).toEqual({
      mediaTypes: ['videos'],
      allowsMultipleSelection: false,
      allowsEditing: false,
      quality: 1,
      videoExportPresetName: 'Passthrough',
    });
  });

  it('只有 Android 打开系统相机 App', () => {
    expect(systemCameraAccess('android')).toBe('open-app');
    expect(systemCameraAccess('ios')).toBe('instructions-only');
    expect(shootOpenCameraLabel('android')).toBe('打开相机');
    expect(shootOpenCameraLabel('ios')).toBeNull();
    expect(shootImportLabel()).toBe('去系统相机拍摄后导入');
  });

  it('拍摄实现不再调用系统录像面板', () => {
    const camera = readFileSync(resolve(__dirname, '../camera.ts'), 'utf8');
    const shoot = readFileSync(resolve(__dirname, '../../../app/plan/[planId]/shoot/[shotId].tsx'), 'utf8');
    const layout = readFileSync(resolve(__dirname, '../../../app/_layout.tsx'), 'utf8');
    for (const source of [camera, shoot, layout]) {
      expect(source).not.toContain('launchCameraAsync');
      expect(source).not.toContain('ACTION_VIDEO_CAPTURE');
      expect(source).not.toContain('recoverPendingCapture');
    }
    expect(camera).toContain('ANDROID_VIDEO_CAMERA_ACTION');
    const contract = readFileSync(resolve(__dirname, '../originalImport.ts'), 'utf8');
    expect(contract).toContain('android.media.action.VIDEO_CAMERA');
    expect(shoot.match(/<LoopVideo[\s>]/g)?.length ?? 0).toBe(2);
  });
});
