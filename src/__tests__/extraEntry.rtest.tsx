import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { AppState, PermissionsAndroid, Platform, ScrollView, Text, type AppStateStatus } from 'react-native';

jest.unmock('expo-router');
jest.unmock('react-native-safe-area-context');
jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => {}) }));
jest.mock('../lib/mediaAvailability', () => ({ probeMedia: () => 'present' }));
jest.mock('../../modules/offline-speech', () => ({
  __esModule: true,
  default: { requestPermission: jest.fn(async () => true), reserve: jest.fn(() => true), listen: jest.fn(),
    stop: jest.fn(), addListener: jest.fn(() => ({ remove: jest.fn() })) },
}));

function mockPlayer() {
  const player = {
    status: mockStatus, playing: false, currentTime: 0, playbackRate: 1,
    play: jest.fn(() => { player.playing = true; }),
    pause: jest.fn(() => { player.playing = false; }),
    addListener: jest.fn((_name: string, _callback: (event: { status: string }) => void) => ({ remove: jest.fn() })),
    ready() {
      player.status = 'readyToPlay';
      // 模拟已进入队列、移除监听后仍可能到达的原生事件。
      for (const [event, callback] of player.addListener.mock.calls) {
        if (event === 'statusChange') callback({ status: player.status });
      }
    },
  };
  return player;
}
let mockStatus = 'readyToPlay';
const mockPlayers: ReturnType<typeof mockPlayer>[] = [];
jest.mock('expo-video', () => {
  const { useState } = jest.requireActual<typeof import('react')>('react');
  return {
    VideoView: () => null,
    useVideoPlayer: (_uri: string, setup: (player: ReturnType<typeof mockPlayer>) => void) =>
      useState(() => {
        const player = mockPlayer();
        mockPlayers.push(player);
        setup(player);
        return player;
      })[0],
  };
});

/* eslint-disable @typescript-eslint/no-require-imports */
const { Stack, router, useLocalSearchParams } = require('expo-router') as typeof import('expo-router');
const { renderRouter, act } = require('expo-router/testing-library') as typeof import('expo-router/testing-library');
const { fireEvent, waitFor } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
const { demoDb } = require('../lib/web-demo') as typeof import('../lib/web-demo');
const { useStore } = require('../store') as typeof import('../store');
const capture = require('../lib/capture') as typeof import('../lib/capture');
const imports = require('../lib/captureImport') as typeof import('../lib/captureImport');
const { startRound } = require('../domain/shootingRound') as typeof import('../domain/shootingRound');
const speech = (require('../../modules/offline-speech') as typeof import('../../modules/offline-speech')).default!;
const planId = 'demo-plan-1';
const shotId = 'demo-shot-2';
const opened = jest.fn();
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  'plan/[planId]/index': require('../../app/plan/[planId]/index').default,
  'plan/[planId]/shoot/[shotId]': require('../../app/plan/[planId]/shoot/[shotId]').default,
  'plan/[planId]/extra-capture': function Extra() {
    const params = useLocalSearchParams<{ ticket: string }>();
    opened();
    return <Text>加拍请求 {params.ticket}</Text>;
  },
};
const current = () => mockPlayers[mockPlayers.length - 1]!;
const prepare = (query = '') => renderRouter(routes, { initialUrl: `/plan/${planId}/shoot/${shotId}${query}` });
const back = () => act(async () => router.back());
const os = Platform.OS;
const previousState = AppState.currentState;
beforeEach(() => {
  jest.clearAllMocks();
  mockStatus = 'readyToPlay';
  mockPlayers.length = 0;
  Object.assign(AppState, { currentState: 'active' });
  const db = demoDb(0);
  db.shots[1]!.note = '准备镜头台词'.repeat(60);
  db.plans[0]!.round = startRound(db, planId, { tagIds: [], statuses: [] }, 'shoot', shotId);
  db.lastRoundPlanId = planId;
  useStore.setState({ db, ready: true, undo: null });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  Platform.OS = os;
  Object.assign(AppState, { currentState: previousState });
});

test('系统相机取消和连拍后都回到第 15 秒，重聚焦不再开相机，不改原片、通过状态和队列', async () => {
  Platform.OS = 'android';
  const video = { uri: 'file:///cache/capture/capture-1.mp4', durationMs: 8000, fileSize: 456,
    width: 720, height: 1280, fileName: 'capture-1.mp4', codec: 'h264' as const };
  const camera = jest.spyOn(capture, 'recordWithSystemCamera').mockResolvedValueOnce(null).mockResolvedValue(video);
  const save = jest.spyOn(imports, 'importVideo').mockImplementation(async request => {
    const { db } = useStore.getState();
    const plan = db.plans[0]!;
    const extraNo = (plan.lastExtraNo ?? 0) + 1;
    const row = { id: request.requestId, requestId: request.requestId, extraNo, uri: request.targetUri, thumbUri: null,
      durationMs: video.durationMs, sizeBytes: video.fileSize, createdAt: 0, availability: 'present' as const };
    useStore.setState({ db: { ...db, plans: [{ ...plan, lastExtraNo: extraNo, extras: [...plan.extras ?? [], row] }] } });
    return row.id;
  });
  const view = await renderRouter({
    ...routes, cover: () => <Text>遮盖层</Text>,
    'plan/[planId]/extra-capture': require('../../app/plan/[planId]/extra-capture').default,
  }, { initialUrl: `/plan/${planId}/shoot/${shotId}` });
  const db = useStore.getState().db;
  const original = JSON.stringify([db.plans[0]?.round, db.shots, db.materials]);
  const first = current();
  first.currentTime = 15;
  // 播放器被系统音频中断时，按钮状态可能仍是播放中。
  first.pause();
  await fireEvent.press(view.getByLabelText('加拍'));
  await view.findByLabelText('加拍');
  expect(camera).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(current()).not.toBe(first);
  expect(current().currentTime).toBe(15);
  expect(current().playing).toBe(false);
  await fireEvent.press(view.getByLabelText('播放或暂停参考镜头'));
  await fireEvent.press(view.getByLabelText('播放或暂停参考镜头'));
  await fireEvent.press(view.getByLabelText('加拍'));
  await view.findByText('临时加拍 · 第 01 条');
  await act(async () => router.push('/cover'));
  await back();
  expect(camera).toHaveBeenCalledTimes(2);
  await fireEvent.press(view.getByText('继续加拍'));
  await view.findByText('临时加拍 · 第 02 条');
  expect(camera).toHaveBeenCalledTimes(3);
  expect(save.mock.calls.map(([request]) => request.kind)).toEqual(['extra', 'extra']);
  const replay = current();
  mockStatus = 'loading';
  await fireEvent.press(view.getByText('回到第 02 镜'));
  await view.findByLabelText('加拍');
  expect(replay.playing).toBe(false);
  const restored = current();
  expect(restored).not.toBe(replay);
  restored.ready();
  expect(restored.currentTime).toBe(15);
  expect(restored.play).not.toHaveBeenCalled();
  await fireEvent.press(view.getByLabelText('播放或暂停参考镜头'));
  restored.currentTime = 16;
  restored.ready();
  expect(restored.currentTime).toBe(16);
  expect(restored.playing).toBe(true);
  const after = useStore.getState().db;
  expect(JSON.stringify([after.plans[0]?.round, after.shots, after.materials])).toBe(original);
  expect(after.lastRoundPlanId).toBe(planId);
  expect(view.getByText('下一镜 · 03')).toBeTruthy();
});

test('取消加拍后播放器就绪才恢复倍速和进度，后台与迟到的就绪事件都不抢播', async () => {
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((name, callback) => {
    const handler = callback as (status: AppStateStatus) => void;
    if (name === 'change') listeners.add(handler);
    return { remove: () => listeners.delete(handler) };
  });
  const change = (status: AppStateStatus) => act(async () => {
    Object.assign(AppState, { currentState: status });
    listeners.forEach(listener => listener(status));
  });
  const view = await prepare();
  await fireEvent.press(view.getByLabelText('播放倍速'));
  await fireEvent.press(view.getByLabelText('倍速 1.5x'));
  const first = current();
  first.currentTime = 15.125;
  await fireEvent.press(view.getByLabelText('加拍'));
  expect(first.playing).toBe(false);
  expect(first.pause.mock.invocationCallOrder[0]).toBeLessThan(opened.mock.invocationCallOrder[0]!);
  mockStatus = 'loading';
  await back();
  const restored = current();
  expect(restored.play).not.toHaveBeenCalled();
  restored.ready();
  expect(restored.play).toHaveBeenCalledTimes(1);
  expect(restored.currentTime).toBe(15.125);
  expect(restored.playbackRate).toBe(1.5);
  await fireEvent.press(view.getByLabelText('加拍'));
  await back();
  const interrupted = current();
  await change('inactive');
  interrupted.ready();
  expect(interrupted.play).not.toHaveBeenCalled();
  await change('active');
  current().ready();
  expect(current().playing).toBe(false);
  expect(current().currentTime).toBe(15.125);
  expect(view.queryByText('再保一条')).toBeNull();
});

test('iOS 加拍取消后仍可正常拍摄，返回时只消费本次请求对应的目标', async () => {
  Platform.OS = 'ios';
  const consume = jest.spyOn(imports, 'consumeRecording').mockReturnValue(undefined);
  const openedCamera = jest.fn<(params: { requestId: string; launchId: string }) => void>();
  const view = await renderRouter({
    ...routes,
    'plan/[planId]/extra-capture': require('../../app/plan/[planId]/extra-capture').default,
    capture: function Camera() {
      openedCamera(useLocalSearchParams<{ requestId: string; launchId: string }>());
      return <Text>相机预览</Text>;
    },
  }, { initialUrl: `/plan/${planId}/shoot/${shotId}` });
  await fireEvent.press(view.getByLabelText('播放或暂停参考镜头'));
  current().currentTime = 15;
  await fireEvent.press(view.getByLabelText('加拍'));
  await view.findByText('相机预览');
  const {requestId:extraId,launchId:extraLaunch} = openedCamera.mock.calls.at(-1)![0];
  await back();
  await view.findByLabelText('加拍');
  expect(current().currentTime).toBe(15);
  expect(current().playing).toBe(false);
  await fireEvent.press(view.getByLabelText('去拍摄'));
  await view.findByText('相机预览');
  const {requestId:ordinaryId,launchId:ordinaryLaunch} = openedCamera.mock.calls.at(-1)![0];
  await back();
  expect(ordinaryId).not.toBe(extraId);
  expect(consume.mock.calls).toEqual([
    [extraId, { kind: 'extra', planId,launchId:extraLaunch }],
    [ordinaryId, { kind: 'shot', planId, shotId,launchId:ordinaryLaunch }],
  ]);
  expect(extraLaunch).toBeTruthy();
  expect(ordinaryLaunch).toBeTruthy();
  expect(extraLaunch).not.toBe(ordinaryLaunch);
});

test('提词手动滚动和自动滚动都记住位置，加拍期间冻结，返回布局完成后继续', async () => {
  const view = await prepare();
  await fireEvent.press(view.getByLabelText('提词'));
  const scroll = view.getByLabelText('提词内容');
  const scrollTo = jest.mocked(ScrollView.prototype.scrollTo);
  await fireEvent(scroll, 'contentSizeChange', 300, 800);
  await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { y: 87, x: 0 } } });
  jest.useFakeTimers();
  await fireEvent.press(view.getByLabelText('开始提词'));
  await act(async () => { jest.advanceTimersByTime(240); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 91, animated: false });
  await fireEvent.press(view.getByLabelText('加拍'));
  scrollTo.mockClear();
  await act(async () => { jest.advanceTimersByTime(1200); });
  expect(scrollTo).not.toHaveBeenCalled();
  await back();
  await fireEvent(view.getByLabelText('提词内容'), 'contentSizeChange', 300, 800);
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 91, animated: false });
  await act(async () => { jest.advanceTimersByTime(120); });
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 93, animated: false });
});

test('录音中加拍先取消语音会话，返回后不重启、不接收迟到结果', async () => {
  Platform.OS = 'android';
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  let finish!: (value: string) => void;
  jest.mocked(speech.listen).mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
  const view = await prepare();
  await fireEvent.press(view.getByLabelText('提词'));
  await fireEvent.press(view.getByLabelText('编辑提词'));
  await fireEvent(view.getByPlaceholderText(/把要念的台词/), 'touchStart', { nativeEvent: { pageX: 1, pageY: 2 } });
  await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(1));
  await fireEvent.press(view.getByLabelText('加拍'));
  expect(speech.stop).toHaveBeenCalledWith(expect.any(String), true);
  expect(jest.mocked(speech.stop).mock.invocationCallOrder[0]).toBeLessThan(opened.mock.invocationCallOrder[0]!);
  await back();
  await act(async () => finish('迟到的识别结果'));
  expect(view.queryByText('迟到的识别结果')).toBeNull();
  expect(speech.listen).toHaveBeenCalledTimes(1);
  expect(current().playing).toBe(false);
});

test('收工单镜加拍后仍可返回面板，未拍镜头没有核销', async () => {
  const view = await renderRouter(routes, { initialUrl: '/plan/' + planId });
  await fireEvent.press(view.getByLabelText('收工'));
  await fireEvent.press(await view.findByText(/03\s+下锅翻炒声/));
  expect(view.getByText('收工检查 · 单镜补拍')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('加拍'));
  await back();
  await fireEvent.press(view.getByLabelText('返回检查'));
  expect(await view.findByText('收工检查')).toBeTruthy();
  expect(view.getByText(/03\s+下锅翻炒声/)).toBeTruthy();
  expect(useStore.getState().db.plans[0]?.round?.anchorId).toBe(shotId);
});

test('清屏、素材抽屉、原片回放和只读镜头都不叠加录制入口', async () => {
  const view = await prepare();
  expect(view.getByLabelText('加拍')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('清屏播放'));
  expect(view.queryByLabelText('加拍')).toBeNull();
  await fireEvent.press(view.getByLabelText('退出清屏'));
  await fireEvent.press(view.getByLabelText('上滑看素材'));
  expect(view.queryByLabelText('加拍')).toBeNull();
  await fireEvent.press(view.getByLabelText('关闭素材列表'));
  await act(async () => router.push(`/plan/${planId}/shoot/${shotId}?replayId=demo-material-2`));
  expect(view.getByText('再保一条')).toBeTruthy();
  expect(view.queryByLabelText('加拍')).toBeNull();
  await act(async () => router.push(`/plan/${planId}/shoot/${shotId}?mode=view`));
  expect(view.getByText('已取消 · 仅查看')).toBeTruthy();
  expect(view.queryByLabelText('加拍')).toBeNull();
});
