import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Alert, AppState, Platform } from 'react-native';
import { useEffect } from 'react';
import ExtraCapture from '../../app/plan/[planId]/extra-capture';
import { beginExtraCapture, takeExtraCapture } from '../lib/extraCapture';
import { recordWithSystemCamera } from '../lib/capture';
import { consumeRecording, createExtraImport, importVideo, promptRetry } from '../lib/captureImport';
import { PermissionDeniedError } from '../lib/permissions';
import { demoDb } from '../lib/web-demo';
import { useStore } from '../store';

jest.mock('../lib/capture', () => ({
  ...jest.requireActual<typeof import('../lib/capture')>('../lib/capture'),
  recordWithSystemCamera: jest.fn(),
}));
jest.mock('../lib/captureImport', () => ({
  createExtraImport: jest.fn((planId: string, video: unknown, requestId: string) =>
    ({ kind: 'extra', planId, source: 'camera', video, requestId })),
  importVideo: jest.fn(),
  consumeRecording: jest.fn(),
  promptRetry: jest.fn(),
}));
jest.mock('expo-video', () => ({
  useVideoPlayer: (uri: string) => {
    if (!mockPlayers.has(uri)) mockPlayers.set(uri, mockPlayer());
    return mockPlayers.get(uri);
  },
  VideoView: () => null,
}));

function mockPlayer() {
  const events = new Map<string, (value: object) => void>();
  return {
    currentTime: 0, duration: 8, status: 'readyToPlay', events,
    play: jest.fn(), pause: jest.fn(),
    addListener: (event: string, callback: (value: object) => void) => {
      events.set(event, callback);
      return { remove: jest.fn() };
    },
  };
}

const mockPlayers = new Map<string, ReturnType<typeof mockPlayer>>();
const camera = jest.mocked(recordWithSystemCamera);
const save = jest.mocked(importVideo);
const video = { uri: 'file:///cache/capture/capture-1.mp4', fileName: 'capture-1.mp4', fileSize: 456,
  codec: 'h264' as const, width: 720, height: 1280, durationMs: 8000 };
const os = Platform.OS;
type Focus = () => void | (() => void);
const router = jest.requireMock('expo-router') as {
  __setParams: (params: Record<string, string>) => void;
  router: { push: ReturnType<typeof jest.fn>; back: ReturnType<typeof jest.fn>; dismissTo: ReturnType<typeof jest.fn> };
  usePreventRemove: ReturnType<typeof jest.fn>;
  useFocusEffect: (cb: Focus) => void;
};
let focus: Focus;
let blur: void | (() => void);

const planId = 'demo-plan-1';
const shotId = 'demo-shot-1';

function ticket(shot?: string) {
  const path = beginExtraCapture(planId, shot);
  expect(path).toContain('/plan/' + planId + '/extra-capture?ticket=');
  return path.split('ticket=')[1]!;
}

function addExtra(requestId: string) {
  const { db } = useStore.getState();
  const plan = db.plans[0]!;
  const extraNo = (plan.lastExtraNo ?? 0) + 1;
  const row = { id: requestId, requestId, uri: 'file:///extras/' + extraNo + '.mp4', extraNo, durationMs: 8000,
    sizeBytes: 456, createdAt: Date.now(), thumbUri: null, availability: 'present' as const };
  useStore.setState({ db: { ...db, plans: [{ ...plan, lastExtraNo: extraNo, extras: [...plan.extras ?? [], row] }] } });
  return requestId;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPlayers.clear();
  Platform.OS = 'android';
  useStore.setState({ db: demoDb(), ready: true });
  router.__setParams({ planId, ticket: ticket() });
  camera.mockResolvedValue(video);
  save.mockImplementation(async request => addExtra(request.requestId));
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.spyOn(router, 'useFocusEffect').mockImplementation(function useTestFocus(callback) {
    useEffect(() => {
      focus = callback;
      blur = focus();
      return () => { blur?.(); };
    }, [callback]);
  });
});

afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
});

async function refocus() {
  await act(async () => { blur?.(); });
  await act(async () => { blur = focus(); });
}

describe('临时加拍', () => {
  it('启动凭据只属于来源计划，只能消费一次', () => {
    const token = ticket(shotId);
    expect(takeExtraCapture('other', token)).toBeUndefined();
    expect(takeExtraCapture(planId, token)).toMatchObject({ shotId });
    expect(takeExtraCapture(planId, token)).toBeUndefined();
  });

  it('仅有计划也可连续加拍，替换回放且不出现评级，只返回一次', async () => {
    const { db } = useStore.getState();
    db.plans[0]!.editOrder = [];
    db.references = []; db.shots = []; db.materials = [];
    const view = await render(<ExtraCapture />);
    expect(view.getByText('临时加拍 · 第 01 条')).toBeTruthy();
    expect(view.queryByText('通过并下一镜')).toBeNull();
    expect(view.queryByText('首选')).toBeNull();
    for (const no of ['02', '03']) {
      await fireEvent.press(view.getByText('继续加拍'));
      expect(view.getByText('临时加拍 · 第 ' + no + ' 条')).toBeTruthy();
    }
    expect(camera).toHaveBeenCalledTimes(3);
    expect(new Set(save.mock.calls.map(([r]) => r.requestId)).size).toBe(3);
    expect(save.mock.calls[0]![0]).toMatchObject({ planId, kind: 'extra', source: 'camera' });
    expect(save.mock.calls[0]![0]).not.toHaveProperty('shotId');
    expect(useStore.getState().db.materials).toHaveLength(0);
    expect(router.router.push).not.toHaveBeenCalled();
    expect(router.usePreventRemove.mock.calls.at(-1)?.[0]).toBe(false);
    await fireEvent.press(view.getByText('回清单'));
    expect(router.router.back).toHaveBeenCalledTimes(1);
  });

  it.each(['取消', '拒权', '启动失败'])('首次%s退回原处且恢复路由不重启相机', async reason => {
    if (reason === '取消') camera.mockResolvedValueOnce(null);
    else camera.mockRejectedValueOnce(reason === '拒权' ? new PermissionDeniedError('camera') : Error('启动失败'));
    const view = await render(<ExtraCapture />);
    expect(router.router.back).toHaveBeenCalledTimes(1);
    if (reason === '拒权') expect(Alert.alert).toHaveBeenCalledWith('需要相机权限', expect.any(String),
      expect.arrayContaining([expect.objectContaining({ text: '去设置' })]));
    await view.unmount();
    await render(<ExtraCapture />);
    await refocus();
    expect(camera).toHaveBeenCalledTimes(1);
    expect(importVideo).not.toHaveBeenCalled();
    expect(useStore.getState().db.plans[0]?.extras).toBeUndefined();
  });

  it('失焦、后台、续拍均先暂停，取消保留位置，旧回调不能启动或破坏新回放', async () => {
    router.__setParams({ planId, ticket: ticket(shotId) });
    const listen = jest.spyOn(AppState, 'addEventListener');
    const view = await render(<ExtraCapture />);
    const player = mockPlayers.get('file:///extras/1.mp4')!;
    expect(player.play).toHaveBeenCalledTimes(1);
    player.currentTime = 3;
    const change = listen.mock.calls.find(([event]) => event === 'change')![1];
    await act(async () => { change('background'); });
    expect(player.pause).toHaveBeenCalled();
    await act(async () => { change('active'); });
    expect(player.play).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByLabelText('继续播放'));
    await refocus();
    expect(player.play).toHaveBeenCalledTimes(2);
    await fireEvent.press(view.getByLabelText('继续播放'));
    camera.mockResolvedValueOnce(null);
    await fireEvent.press(view.getByText('继续加拍'));
    expect(player.pause.mock.invocationCallOrder.at(-1)!).toBeLessThan(camera.mock.invocationCallOrder[1]!);
    expect(player.currentTime).toBe(3);
    expect(player.play).toHaveBeenCalledTimes(3);
    expect(view.getByText('临时加拍 · 第 01 条')).toBeTruthy();
    expect(view.getByLabelText('继续播放')).toBeTruthy();
    await fireEvent.press(view.getByText('继续加拍'));
    const next = mockPlayers.get('file:///extras/2.mp4')!;
    await act(async () => {
      player.events.get('statusChange')?.({ status: 'error' });
      player.events.get('timeUpdate')?.({ currentTime: 5 });
    });
    expect(next.play).toHaveBeenCalledTimes(1);
    expect(view.getByText('临时加拍 · 第 02 条')).toBeTruthy();
    expect(view.getByLabelText('暂停播放')).toBeTruthy();
    await fireEvent.press(view.getByText('回到第 01 镜'));
    expect(router.router.back).toHaveBeenCalledTimes(1);
  });

  it('保存中拦截返回，失败等待选择，重试复用请求，提交后才回放', async () => {
    let finish!: (id: string) => void;
    save.mockRejectedValueOnce(Error('disk full')).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = await render(<ExtraCapture />);
    expect(view.queryByText('已存入临时加拍')).toBeNull();
    expect(router.usePreventRemove.mock.calls.at(-1)?.[0]).toBe(true);
    expect(router.router.back).not.toHaveBeenCalled();
    const [, retry, cancel] = jest.mocked(promptRetry).mock.calls[0]!;
    await act(async () => { retry(); retry(); cancel?.(); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toBe(save.mock.calls[0]![0]);
    await refocus();
    expect(camera).toHaveBeenCalledTimes(1);
    expect(router.usePreventRemove.mock.calls.at(-1)?.[0]).toBe(true);
    expect(view.queryByText('已存入临时加拍')).toBeNull();
    await act(async () => { finish(addExtra(save.mock.calls[0]![0].requestId)); });
    expect(view.getByText('已存入临时加拍')).toBeTruthy();
    expect(router.usePreventRemove.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it('Android 相册通知覆盖系统弹框后，失败的续拍仍可在页内重试或稍后处理', async () => {
    const view = await render(<ExtraCapture />);
    save.mockRejectedValue(Error('disk full'));
    const present: typeof promptRetry = (_req,retry,cancel,show) => {
      show?.({ title:'尚未存入临时加拍', message:'空间不足', buttons:[
        {text:'稍后处理',onPress:cancel},{text:'重试',onPress:retry},
      ] });
    };
    jest.mocked(promptRetry).mockImplementationOnce(present).mockImplementationOnce(present);
    await fireEvent.press(view.getByText('继续加拍'));
    Alert.alert('上一条未保存到系统相册');
    expect(view.getByText('尚未存入临时加拍')).toBeTruthy();
    await fireEvent.press(view.getByText('重试'));
    expect(save.mock.calls[2]![0]).toBe(save.mock.calls[1]![0]);
    await fireEvent.press(view.getByText('稍后处理'));
    expect(view.getByText('临时加拍 · 第 01 条')).toBeTruthy();
    expect(router.usePreventRemove.mock.calls.at(-1)?.[0]).toBe(false);
    expect(camera).toHaveBeenCalledTimes(2);
  });

  it('尚未建立入库记录时明确提示退出风险，重试同一原片不重开相机', async () => {
    const create = jest.mocked(createExtraImport);
    create.mockImplementationOnce(() => { throw Error('no storage'); });
    const view = await render(<ExtraCapture />);
    expect(view.queryByText('已存入临时加拍')).toBeNull();
    expect(importVideo).not.toHaveBeenCalled();
    expect(promptRetry).not.toHaveBeenCalled();
    expect(view.getByText(/退出后可能无法找回/)).toBeTruthy();
    expect(view.getByText('退出')).toBeTruthy();
    await fireEvent.press(view.getByText('重试'));
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0]);
    expect(camera).toHaveBeenCalledTimes(1);
    expect(view.getByText('已存入临时加拍')).toBeTruthy();
  });

  it('iOS 每次等待仅消费对应计划级请求，续拍取消不多压入回放', async () => {
    Platform.OS = 'ios';
    const view = await render(<ExtraCapture />);
    const first = router.router.push.mock.calls[0]![0] as { params: { requestId: string; launchId: string } };
    expect(first).toMatchObject({ pathname: '/capture', params: { planId, kind: 'extra' } });
    expect(first.params).not.toHaveProperty('shotId');
    expect(consumeRecording).not.toHaveBeenCalled();
    await act(async () => { blur?.(); });
    await act(async () => { addExtra(first.params.requestId); });
    jest.mocked(consumeRecording).mockReturnValueOnce(first.params.requestId);
    await act(async () => { blur = focus(); });
    expect(first.params.launchId).toBeTruthy();
    expect(consumeRecording).toHaveBeenCalledWith(first.params.requestId, { kind: 'extra', planId, launchId:first.params.launchId });
    expect(view.getByText('临时加拍 · 第 01 条')).toBeTruthy();
    await refocus();
    expect(consumeRecording).toHaveBeenCalledTimes(1);
    await fireEvent.press(view.getByText('继续加拍'));
    await refocus();
    expect(consumeRecording).toHaveBeenCalledTimes(2);
    expect(router.router.push).toHaveBeenCalledTimes(2);
    expect(view.getByText('临时加拍 · 第 01 条')).toBeTruthy();
    expect(router.router.back).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
  });

  it('iOS 首次取消自动返回，切前台和重复聚焦不重开', async () => {
    Platform.OS = 'ios';
    await render(<ExtraCapture />);
    await refocus();
    await refocus();
    expect(router.router.push).toHaveBeenCalledTimes(1);
    expect(router.router.back).toHaveBeenCalledTimes(1);
    expect(consumeRecording).toHaveBeenCalledTimes(1);
  });

  it.each(['原参考', '原计划'])('%s删除后回退到仍有效的来源', async reason => {
    router.__setParams({ planId, ticket: ticket(shotId) });
    await render(<ExtraCapture />);
    const { db } = useStore.getState();
    await act(async () => {
      useStore.setState({ db: { ...db, references: [], plans: reason === '原计划' ? [] : db.plans } });
    });
    expect(router.router.dismissTo).toHaveBeenCalledWith(reason === '原计划' ? '/' : '/plan/' + planId);
    expect(router.router.back).not.toHaveBeenCalled();
  });
});
