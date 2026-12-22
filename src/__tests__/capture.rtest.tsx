import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Alert, AppState } from 'react-native';
import * as Router from 'expo-router';
import { importVideo, deliverRecording, promptRetry } from '../lib/captureImport';
import { openExtraCamera } from '../lib/extraCapture';
import { requestCapturePermissions } from '../lib/capture';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import CaptureScreen from '../../app/capture';

jest.mock('../lib/captureImport', () => ({
  createExtraImport: (planId: string, video: unknown, requestId: string) =>
    ({ kind: 'extra', planId, source: 'camera', video, requestId }),
  createImport: (planId: string, shotId: string, source: string, video: unknown, requestId: string) =>
    ({ planId, shotId, source, video, requestId }),
  deliverRecording: jest.fn(),
  importVideo: jest.fn(),
  promptRetry: jest.fn(),
}));
const permissions = { granted: true };
const mockStart = jest.fn<(id: string, format?: string) => Promise<void>>();
const mockStop = jest.fn<(id: string) => Promise<void>>();
const mockRecording = jest.fn<(id: string) => Promise<boolean>>();
const mockClearUndo = jest.fn();

jest.mock('../lib/capture', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react') as typeof import('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native') as typeof import('react-native');

  const MockPreview = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({
      startRecording: mockStart,
      stopRecording: mockStop,
      isRecording: mockRecording,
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
        plans: [{ id: 'p1', title: '我的计划', editOrder: ['s1'] }],
        shots: [{ id: 's1', planId: 'p1', name: '开场 · 切菜特写', referenceId: 'r1' }],
      },
      clearUndo: mockClearUndo,
    }),
}));

type RouterMock = {
  router: { back: ReturnType<typeof jest.fn>; dismissTo: ReturnType<typeof jest.fn> };
  __setParams: (next: Record<string, string>) => void;
  usePreventRemove: ReturnType<typeof jest.fn>;
  useNavigation: () => { setOptions: ReturnType<typeof jest.fn> };
};
const routerMock = jest.requireMock('expo-router') as RouterMock;
const setOptions = routerMock.useNavigation().setOptions;
const video = { uri: 'file:///tmp/capture-1.mov', fileName: 'capture-1.mov', fileSize: 456, width: 720, height: 1280, durationMs: 1234 };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockStart.mockResolvedValue(undefined);
  mockStop.mockResolvedValue(undefined);
  mockRecording.mockResolvedValue(true);
  jest.mocked(importVideo).mockResolvedValue('m1');
  permissions.granted = true;
  routerMock.__setParams({ planId: 'p1', shotId: 's1', requestId: 'req1', launchId:'launch-1' });
});
afterEach(() => { jest.restoreAllMocks(); });

function guard(expected: boolean) {
  const [enabled, blocked] = routerMock.usePreventRemove.mock.calls.at(-1)!;
  expect(enabled).toBe(expected);
  if (expected) {
    const repeat = jest.fn();
    (blocked as (event: object) => void)({ data: { action: { type: 'GO_BACK' } }, repeat });
    expect(repeat).not.toHaveBeenCalled();
  }
  expect(setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ gestureEnabled: !expected }));
}

type View = Awaited<ReturnType<typeof render>>;
async function begin(view: View) {
  await fireEvent.press(view.getByLabelText('开始录制'));
  const recordingId = mockStart.mock.calls.at(-1)?.[0];
  expect(recordingId).toEqual(expect.stringMatching(/^rec-/));
  return recordingId!;
}
async function event(view: View, name: string, recordingId: string) {
  const payload = name === 'recordingFinished' ? video : { code: 'interrupted', message: '设备异常' };
  await fireEvent(view.getByTestId('mock-capture-preview', {includeHiddenElements:true}), name, { nativeEvent: { ...payload, recordingId } });
}

function discardPrompt() {
  const buttons = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2];
  return buttons!.find((b) => b.text === '放弃')!.onPress!;
}

describe('iOS 自建相机页', () => {
  // 仅首次装载 React Native 组件的渲染用例留出冷启动时间。
  it('渲染原生预览并显示当前 4K60 档位', async () => {
    const view = await render(<CaptureScreen />);
    expect(view.getByTestId('mock-capture-preview')).toBeTruthy();
    expect(view.getByText(/镜头 01 · 开场 · 切菜特写/)).toBeTruthy();
    expect(view.getByText('4K · 60')).toBeTruthy();
    expect(view.getByLabelText('开始录制')).toBeTruthy();
  }, 20000);

  it.each(['保留原片','放弃并重拍'])('轨道异常先等待一次明确选择 %s', async choice => {
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    await fireEvent(view.getByTestId('mock-capture-preview'), 'recordingFinished',
      {nativeEvent:{ ...video, recordingId:id, warning:'未检测到音轨' }});
    await event(view,'recordingFinished',id);
    expect(importVideo).not.toHaveBeenCalled();
    guard(true);
    expect(view.getByText(/未检测到音轨/)).toBeTruthy();
    await fireEvent.press(view.getByText(choice));
    if (choice === '保留原片') {
      expect(importVideo).toHaveBeenCalledTimes(1);
      expect(deliverRecording).toHaveBeenCalledTimes(1);
    } else {
      expect(importVideo).not.toHaveBeenCalled();
      expect(routerMock.router.back).not.toHaveBeenCalled();
      expect(await begin(view)).not.toBe(id);
    }
  });

  it('相机换向和中断后等重新就绪才允许录制',async () => {
    const view = await render(<CaptureScreen />);
    const preview = view.getByTestId('mock-capture-preview');
    await fireEvent.press(view.getByLabelText('切换前后摄'));
    await fireEvent(preview,'ready',{nativeEvent:{position:'back',formats:[],activeFormatId:null}});
    await fireEvent.press(view.getByLabelText('开始录制'));
    expect(mockStart).not.toHaveBeenCalled();
    const ready = () => fireEvent(preview, 'ready', {nativeEvent:{formats:[],activeFormatId:null}});
    await ready();
    await event(view,'error','');
    await fireEvent.press(view.getByLabelText('开始录制'));
    expect(mockStart).not.toHaveBeenCalled();
    await ready();
    await begin(view);
  });

  it('麦克风接入失败时能重开预览，重试本身不开始录制',async () => {
    const view = await render(<CaptureScreen />);
    await fireEvent(view.getByTestId('mock-capture-preview'),'error',
      {nativeEvent:{code:'session-failed',message:'无法接入麦克风'}});
    expect(view.getByText('无法接入麦克风')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('开始录制'));
    await fireEvent.press(view.getByText('重试相机'));
    expect(view.queryByText('无法接入麦克风')).toBeNull();
    expect(mockStart).not.toHaveBeenCalled();
    await begin(view);
  });

  it('原片入库时相机被覆盖，重新聚焦才返回一次',async () => {
    let focus!: () => void | (() => void);
    jest.spyOn(Router,'useFocusEffect').mockImplementation(callback => { focus = callback; });
    const view = await render(<CaptureScreen />);
    let blur: void | (()=>void);
    await act(async () => { blur = focus(); });
    const id = await begin(view);
    await act(async () => { if (typeof blur === 'function') blur(); });
    await event(view,'recordingFinished',id);
    expect(deliverRecording).toHaveBeenCalledTimes(1);
    expect(routerMock.router.back).not.toHaveBeenCalled();
    await act(async () => { focus(); });
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
  });

  it('没有可退页面时回到所属计划',async () => {
    jest.spyOn(Router,'useRouter').mockReturnValue({...routerMock.router, canGoBack:()=>false} as unknown as ReturnType<typeof Router.useRouter>);
    const view = await render(<CaptureScreen />);
    await fireEvent.press(view.getByLabelText('关闭相机'));
    expect(routerMock.router.dismissTo).toHaveBeenCalledWith('/plan/p1');
  });

  it.each(['成功', '入库失败'])('同一录制结果只处理一次，精确回传原片：%s', async (mode) => {
    if (mode === '入库失败') jest.mocked(importVideo).mockRejectedValueOnce(new Error('disk full'));
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    for (let i = 0; i < 2; i++) {
      await event(view, 'recordingFinished', id);
    }
    await waitFor(() => expect(importVideo).toHaveBeenCalledTimes(1));
    expect(importVideo).toHaveBeenCalledWith(expect.objectContaining({ planId: 'p1', shotId: 's1', source: 'camera', video: expect.objectContaining(video), requestId: 'req1' }));
    if (mode === '入库失败') {
      expect(deliverRecording).not.toHaveBeenCalled();
      expect(routerMock.router.back).not.toHaveBeenCalled();
      guard(true);
      const retry = jest.mocked(promptRetry).mock.calls[0]![1];
      await act(async () => { retry(); retry(); });
      expect(importVideo).toHaveBeenCalledTimes(2);
      expect(jest.mocked(importVideo).mock.calls[1]![0]).toBe(jest.mocked(importVideo).mock.calls[0]![0]);
    }
    expect(deliverRecording).toHaveBeenCalledWith(jest.mocked(importVideo).mock.calls[0]![0], 'm1','launch-1');
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
    guard(false);
  });

  it.each(['普通', '加拍'])('%s从启动到回执、入库持续拦截返回，停录、导入和返回各一次', async mode => {
    if (mode === '加拍') routerMock.__setParams(openExtraCamera('p1', 'req1'));
    const listen = jest.spyOn(AppState, 'addEventListener');
    let committed!: (id: string) => void;
    jest.mocked(importVideo).mockImplementationOnce(() => new Promise<string>(done => { committed = done; }));
    const view = await render(<CaptureScreen />);
    if (mode === '加拍') expect(view.getByText('临时加拍 · 我的计划')).toBeTruthy();
    guard(false);
    const id = await begin(view);
    guard(true);
    expect(setOptions.mock.invocationCallOrder.at(-1)!).toBeLessThan(mockStart.mock.invocationCallOrder[0]!);
    expect(routerMock.usePreventRemove.mock.invocationCallOrder.find((_, i) => routerMock.usePreventRemove.mock.calls[i]?.[0])!)
      .toBeLessThan(mockStart.mock.invocationCallOrder[0]!);
    const close = () => fireEvent.press(view.getByLabelText('关闭相机'));
    await close();
    await fireEvent.press(view.getByLabelText('开始录制'));
    await event(view, 'recordingStarted', 'old');
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
    await event(view, 'recordingStarted', id);
    await close();
    const staleDiscard = discardPrompt();
    const stop = view.getByLabelText('停止录制');
    await fireEvent.press(stop);
    expect(view.getByText(/正在保存/)).toBeTruthy();
    await fireEvent.press(stop);
    await close();
    await act(async () => {
      staleDiscard();
      for (const [type, handler] of listen.mock.calls) if (type === 'change') {
        handler('background');
        handler('active');
      }
    });
    await event(view, 'recordingFinished', 'old');
    await event(view, 'recordingFailed', 'old');
    await event(view, 'error', id);
    guard(true);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalledWith(id);
    expect(importVideo).not.toHaveBeenCalled();
    await event(view, 'recordingFinished', id);
    await event(view, 'recordingFinished', id);
    await event(view, 'recordingFailed', id);
    await close();
    guard(true);
    expect(routerMock.router.back).not.toHaveBeenCalled();
    expect(importVideo).toHaveBeenCalledTimes(1);
    const request = jest.mocked(importVideo).mock.calls[0]![0];
    if (mode === '加拍') {
      expect(request).toMatchObject({ kind: 'extra', planId: 'p1' });
      expect(request).not.toHaveProperty('shotId');
    } else expect(request).toMatchObject({ shotId: 's1' });
    await act(async () => { committed('m1'); });
    guard(false);
    expect(deliverRecording).toHaveBeenCalledTimes(1);
    expect(deliverRecording).toHaveBeenCalledWith(request, 'm1', mode==='加拍'?expect.any(String):'launch-1');
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
    expect(routerMock.router.back.mock.invocationCallOrder[0]!).toBeGreaterThan(setOptions.mock.invocationCallOrder.at(-1)!);
  });

  it('明确确认放弃后仍保护相机直至回执，不进入入库', async () => {
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    await fireEvent.press(view.getByLabelText('关闭相机'));
    const discard = discardPrompt();
    await act(async () => { discard(); discard(); });
    guard(true);
    expect(mockStop).toHaveBeenCalledTimes(1);
    await event(view, 'recordingFinished', 'other');
    expect(routerMock.router.back).not.toHaveBeenCalled();
    await event(view, 'recordingFinished', id);
    guard(false);
    expect(importVideo).not.toHaveBeenCalled();
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
  });

  it('启动拒绝和本次明确终止才解锁，旧回执不能终止新录制', async () => {
    mockStart.mockRejectedValueOnce(Error('启动拒绝'));
    const view = await render(<CaptureScreen />);
    const failed = await begin(view);
    guard(false);
    const id = await begin(view);
    expect(id).not.toBe(failed);
    await event(view, 'recordingStarted', id);
    await event(view, 'recordingFinished', failed);
    await event(view, 'recordingFailed', failed);
    await event(view, 'error', id);
    guard(true);
    await event(view, 'recordingFailed', id);
    guard(false);
    await event(view, 'recordingFinished', id);
    expect(importVideo).not.toHaveBeenCalled();
    await fireEvent.press(view.getByLabelText('关闭相机'));
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
  });

  it('停录失败仅在原生仍录制时可重试，已停时等完成回执', async () => {
    mockStop.mockRejectedValueOnce(Error('仍录制')).mockRejectedValueOnce(Error('已停止'));
    mockRecording.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    await fireEvent.press(view.getByLabelText('停止录制'));
    expect(view.queryByText(/正在保存/)).toBeNull();
    await fireEvent.press(view.getByLabelText('停止录制'));
    expect(view.getByText(/正在保存/)).toBeTruthy();
    guard(true);
    await event(view, 'recordingFinished', id);
    expect(mockStop).toHaveBeenCalledTimes(2);
    expect(importVideo).toHaveBeenCalledTimes(1);
    guard(false);
  });

  it('停录后暂时无法核实状态仍保持保护，确认仍在录制后旧放弃弹窗不能丢弃本条', async () => {
    mockStop.mockRejectedValueOnce(Error('bridge'));
    mockRecording.mockRejectedValueOnce(Error('unknown')).mockResolvedValueOnce(true);
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    await fireEvent.press(view.getByLabelText('关闭相机'));
    const staleDiscard = discardPrompt();
    await fireEvent.press(view.getByLabelText('停止录制'));
    guard(true);
    const retry = jest.mocked(Alert.alert).mock.calls.at(-1)?.[2]?.find(b => b.text === '重新确认');
    expect(retry).toBeDefined();
    await act(async () => { retry?.onPress?.(); });
    expect(view.queryByText(/正在保存/)).toBeNull();
    await act(async () => { staleDiscard(); });
    expect(mockStop).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByLabelText('停止录制'));
    await event(view, 'recordingFinished', id);
    expect(importVideo).toHaveBeenCalledTimes(1);
    guard(false);
  });

  it('停录调用尚未返回就收到完成回执，迟到的调用拒绝不影响已入库原片', async () => {
    let reject!: (error: Error) => void;
    mockStop.mockImplementationOnce(() => new Promise<void>((_, fail) => { reject = fail; }));
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingStarted', id);
    await fireEvent.press(view.getByLabelText('停止录制'));
    await event(view, 'recordingFinished', id);
    await act(async () => { reject(Error('late')); });
    expect(mockRecording).not.toHaveBeenCalled();
    expect(importVideo).toHaveBeenCalledTimes(1);
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
    guard(false);
  });

  it('投递前原片归属变化，提示无法回放并正常解锁，不重复入库', async () => {
    jest.mocked(deliverRecording).mockImplementationOnce(() => { throw Error('conflict'); });
    const view = await render(<CaptureScreen />);
    const id = await begin(view);
    await event(view, 'recordingFinished', id);
    expect(Alert.alert).toHaveBeenCalledWith('未能打开回放', expect.any(String));
    expect(importVideo).toHaveBeenCalledTimes(1);
    expect(promptRetry).not.toHaveBeenCalled();
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
    guard(false);
  });

  it('普通目标缺失镜头时不启动预览或询问权限', async () => {
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<CaptureScreen />);
    expect(view.queryByTestId('mock-capture-preview')).toBeNull();
    expect(view.getByText('返回')).toBeTruthy();
    expect(requestCapturePermissions).not.toHaveBeenCalled();
  });

  it('加拍拒权后关闭子页，恢复前台和重建旧路由均不打开预览', async () => {
    permissions.granted = false;
    routerMock.__setParams(openExtraCamera('p1', 'extra-req'));
    const view = await render(<CaptureScreen />);
    expect(Alert.alert).toHaveBeenCalledWith('需要相机和麦克风权限', expect.any(String), expect.any(Array));
    expect(routerMock.router.back).toHaveBeenCalledTimes(1);
    await view.unmount();
    permissions.granted = true;
    const rebuilt = await render(<CaptureScreen />);
    expect(rebuilt.queryByTestId('mock-capture-preview')).toBeNull();
    expect(requestCapturePermissions).toHaveBeenCalledTimes(1);
    expect(routerMock.router.dismissTo).toHaveBeenCalledWith('/plan/p1');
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
