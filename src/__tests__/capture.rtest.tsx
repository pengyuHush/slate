import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert, AppState } from 'react-native';
import { saveRecordingToGallery } from '../lib/capture';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import CaptureScreen from '../../app/capture';

const mockAdd = jest.fn<(shotId: string, captures: unknown[]) => Promise<{ added: { id: string }[]; failed: number }>>();
const permissions = { granted: true };

jest.mock('../lib/capture', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react') as typeof import('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native') as typeof import('react-native');

  const MockPreview = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({
      startRecording: jest.fn(async () => undefined),
      stopRecording: jest.fn(async () => undefined),
      setFormat: jest.fn(async () => undefined),
      setTorch: jest.fn(async () => undefined),
      setZoom: jest.fn(async () => undefined),
      setExposureBias: jest.fn(async () => undefined),
      focusAt: jest.fn(async () => undefined),
    }));
    React.useEffect(() => {
      (props.onReady as any)?.({ nativeEvent: {
        formats: [{ id: '2160p60', width: 3840, height: 2160, fps: 60, hdr: false }],
        activeFormatId: '2160p60',
      } });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement(View, { ...props, testID: 'mock-capture-preview' });
  });

  MockPreview.displayName = 'MockPreview';

  return {
    CAPTURE_ERROR_MESSAGES: {
      'permission-denied': '需要相机和麦克风权限',
      'no-camera': '没有摄像头',
      'no-camera-app': '没有系统相机',
      'empty-output': '相机没有返回视频',
      'session-failed': '相机启动失败',
      interrupted: '录制中断',
    },
    capturePreviewSupported: () => true,
    getCapturePreview: () => MockPreview,
    saveRecordingToGallery: jest.fn(async () => undefined),
    requestCapturePermissions: jest.fn(async () => permissions.granted),
    toCaptureError: (error: { code?: string; message?: string }) => {
      const next = new Error(error.message ?? '拍摄失败') as Error & { code?: string };
      next.code = error.code;
      return next;
    },
  };
});

jest.mock('../store', () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({
      db: {
        shots: [{ id: 's1', planId: 'p1', index: 1, name: '开场 · 切菜特写', referenceId: 'r1' }],
      },
      addMaterials: mockAdd,
    }),
}));

type RouterMock = { router: { back: ReturnType<typeof jest.fn> }; __setParams: (next: Record<string, string>) => void };
const routerMock = jest.requireMock('expo-router') as RouterMock;

beforeEach(() => {
  jest.clearAllMocks();
  mockAdd.mockResolvedValue({ added: [{ id: 'm1' }], failed: 0 });
  permissions.granted = true;
  routerMock.__setParams({ planId: 'p1', shotId: 's1' });
});

describe('iOS 自建相机页', () => {
  it.each(['成功', '相册拒绝', '入库失败'])('录制结束时处理原片：%s', async (mode) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const video = { uri: 'file:///tmp/capture-1.mov', fileName: 'capture-1.mov', fileSize: 456 };
    if (mode === '相册拒绝') jest.mocked(saveRecordingToGallery).mockRejectedValueOnce(new Error('denied'));
    if (mode === '入库失败') mockAdd.mockResolvedValueOnce({ added: [], failed: 1 });
    try {
      const view = await render(<CaptureScreen />);
      await fireEvent(view.getByTestId('mock-capture-preview'), 'recordingFinished', { nativeEvent: video });
      await waitFor(() => expect(mockAdd).toHaveBeenCalledWith('s1', [{ ...video, sizeBytes: 456 }]));
      if (mode === '入库失败') {
        expect(saveRecordingToGallery).not.toHaveBeenCalled();
        expect(routerMock.router.back).not.toHaveBeenCalled();
        expect(alert).toHaveBeenCalledWith('保存失败', expect.any(String));
      } else {
        expect(saveRecordingToGallery).toHaveBeenCalledWith(video.uri);
        expect(routerMock.router.back).toHaveBeenCalledTimes(1);
        if (mode === '相册拒绝') {
          expect(alert).toHaveBeenCalledWith('未能保存到系统相册', expect.any(String), expect.any(Array));
        } else expect(alert).not.toHaveBeenCalled();
      }
    } finally {
      alert.mockRestore();
    }
  });

  it('去设置授权后返回时重新打开预览', async () => {
    permissions.granted = false;
    const original = AppState.addEventListener;
    const listen = jest.fn(original);
    AppState.addEventListener = listen;
    try {
      const view = await render(<CaptureScreen />);
      const handler = listen.mock.calls.find(([event]) => event === 'change')?.[1];
      permissions.granted = true;
      await act(async () => {
        handler?.('background');
        handler?.('active');
      });
      expect(await view.findByTestId('mock-capture-preview')).toBeTruthy();
    } finally {
      AppState.addEventListener = original;
    }
  });

  it('渲染原生预览并显示当前 4K60 档位', async () => {
    const view = await render(<CaptureScreen />);
    expect(view.getByTestId('mock-capture-preview')).toBeTruthy();
    expect(view.getByText(/镜头 01 · 开场 · 切菜特写/)).toBeTruthy();
    expect(view.getByText('4K · 60')).toBeTruthy();
    expect(view.getByLabelText('开始录制')).toBeTruthy();
  });

  it('画质面板列出设备档位', async () => {
    const view = await render(<CaptureScreen />);
    await fireEvent.press(view.getByLabelText('选择画质'));
    expect(await view.findByText('画质')).toBeTruthy();
    expect(view.getAllByText('4K · 60').length).toBeGreaterThanOrEqual(2);
  });

  it('权限被拒时显示去设置引导', async () => {
    permissions.granted = false;
    const view = await render(<CaptureScreen />);
    expect(await view.findByText('需要相机和麦克风权限才能拍摄')).toBeTruthy();
    expect(view.getByText('去设置')).toBeTruthy();
    expect(view.queryByTestId('mock-capture-preview')).toBeNull();
  });
});
