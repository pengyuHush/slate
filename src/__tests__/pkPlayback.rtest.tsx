import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { usePkPlayer } from '../components/pk/usePkPlayer';
import { pkPlayers, resetPkPlayers, take } from './fixtures/pkPlayers';

jest.mock('expo-video', () => jest.requireActual('./fixtures/pkPlayers'));

beforeEach(resetPkPlayers);
afterEach(() => { jest.useRealTimers(); });

async function mount() {
  const callbacks = { onEnd: jest.fn(), onInterrupt: jest.fn(), onExhausted: jest.fn() };
  const view = await renderHook(() => [usePkPlayer(callbacks), usePkPlayer(callbacks)]);
  const [a, b] = view.result.current;
  return { ...view, ...callbacks, a, b };
}

test('两路独立配置，当前源首帧、可播、媒体信息和定位全部就绪后才能判断', async () => {
  const { a, b, rerender } = await mount();
  const [p, q] = pkPlayers;
  expect(p).not.toBe(q);
  expect(p).toMatchObject({
    uri: null, muted: true, loop: false, staysActiveInBackground: false, timeUpdateEventInterval: 0.1,
    bufferOptions: { preferredForwardBufferDuration: 8 },
  });
  await Promise.all([a.bind(take(1), { ms: 2000, ended: false }), b.bind(take(2), { ms: 9000, ended: false })]);
  const frame = a.state.onFrame;
  frame();
  p.setStatus('readyToPlay');
  p.capture('sourceLoad')({ videoSource: { uri: q.uri }, duration: 20 });
  expect(a.state.status).toBe('loading');
  p.load();
  q.setStatus('readyToPlay');
  q.load();
  expect(b.state.status).toBe('loading');
  b.state.onFrame();
  expect([a.state.status, b.state.status]).toEqual(['ready', 'ready']);
  await rerender(undefined);
  expect(pkPlayers).toHaveLength(2);
  expect([p.currentTime, q.currentTime]).toEqual([2, 9]);
  expect([a.snapshot(), b.snapshot()]).toEqual([{ ms: 2000, ended: false }, { ms: 9000, ended: false }]);
});

test('换源和清空串行，旧首帧、时间、结束和报错在换源和卸载后失效', async () => {
  const { a, onEnd, unmount } = await mount();
  const [p] = pkPlayers;
  await a.bind(take(1));
  const oldFrame = a.state.onFrame;
  const oldTime = p.capture('timeUpdate');
  const oldEnd = p.capture('playToEnd');
  const oldStatus = p.capture('statusChange');
  let finish!: () => void;
  p.replaceAsync.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const pending = a.bind(take(2));
  await act(async () => {});
  const next = a.bind(take(3));
  // 放进队列，但仍是旧源时，旧画面不计入新一代首帧。
  a.state.onFrame();
  expect(p.replaceAsync).toHaveBeenCalledTimes(2);
  finish();
  await Promise.all([pending, next]);
  expect(p.uri).toBe(take(3).uri);
  p.ready();
  oldFrame();
  expect(a.state.status).toBe('loading');
  a.state.onFrame();
  oldTime({ currentTime: 9 });
  oldEnd();
  oldStatus({ status: 'error' });
  expect(a.snapshot()).toEqual({ ms: 0, ended: false });
  expect(a.state.status).toBe('ready');
  const endAfterUnmount = p.capture('playToEnd');
  a.play();
  await a.clear();
  expect(p).toMatchObject({ muted: true, playing: false, uri: null });
  await unmount();
  endAfterUnmount();
  expect(onEnd).not.toHaveBeenCalled();
});

test('同源拖动只等最后一次实际定位，不等第二次首帧，失败和首帧超时均可重试', async () => {
  jest.useFakeTimers();
  const { a } = await mount();
  const [p] = pkPlayers;
  p.replaceAsync.mockRejectedValueOnce(new Error('file unavailable'));
  await a.bind(take(1));
  expect(a.state.status).toBe('error');
  await a.bind(take(1));
  p.ready();
  jest.advanceTimersByTime(15000);
  expect(a.state.status).toBe('error');
  await a.bind(take(1));
  p.ready();
  a.state.onFrame();
  let time = 0;
  Object.defineProperty(p, 'currentTime', { get: () => time, set: () => {} });
  a.seekTo(2000);
  a.seekTo(9000);
  time = 2;
  jest.advanceTimersByTime(100);
  expect(a.state.status).toBe('loading');
  time = 9;
  jest.advanceTimersByTime(100);
  expect(a.state.status).toBe('ready');
  expect(a.snapshot()).toEqual({ ms: 9000, ended: false });
});

test('短暂缓冲恢复会撤销中断定时器，持续停播只报一次，自然结束不误报', async () => {
  jest.useFakeTimers();
  const { a, onEnd, onInterrupt } = await mount();
  const [p] = pkPlayers;
  await a.bind(take(1));
  p.ready();
  a.state.onFrame();
  a.play();
  p.setPlaying(false);
  jest.advanceTimersByTime(30);
  p.setPlaying(true);
  jest.advanceTimersByTime(150);
  expect(onInterrupt).not.toHaveBeenCalled();
  p.setPlaying(false);
  jest.advanceTimersByTime(150);
  expect(onInterrupt).toHaveBeenCalledTimes(1);
  p.setPlaying(true);
  p.end();
  jest.advanceTimersByTime(150);
  expect(onInterrupt).toHaveBeenCalledTimes(1);
  expect(onEnd).toHaveBeenCalledTimes(1);
});

test('资源占用时等待同槽清空后重试一次，再失败才请求单路查看', async () => {
  const { a, onExhausted } = await mount();
  const [p] = pkPlayers;
  await a.bind(take(1));
  let release!: () => void;
  p.replaceAsync.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  p.setStatus('error', 'MediaCodec insufficient resource');
  await act(async () => {});
  expect(p.replaceAsync.mock.calls).toEqual([[take(1).uri], [null]]);
  await act(async () => { release(); });
  expect(p.replaceAsync.mock.calls).toEqual([[take(1).uri], [null], [take(1).uri]]);
  p.setStatus('error', 'MediaCodec insufficient resource');
  expect(onExhausted).toHaveBeenCalledTimes(1);
  expect(pkPlayers).toHaveLength(2);
});

test('PK11 400 ms 自然结束后 idle 仍能判断，重新加载恢复末帧，主动重播回到零', async () => {
  const { a, onEnd } = await mount();
  const [p] = pkPlayers;
  await a.bind(take(1, 400));
  p.ready(0.4);
  a.state.onFrame();
  a.play();
  p.end();
  expect(a.state.status).toBe('ready');
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(a.snapshot()).toEqual({ ms: 399, ended: true });
  await a.bind(take(1, 400), a.snapshot());
  p.ready(0.4);
  a.state.onFrame();
  expect(p.currentTime).toBe(0.399);
  expect(p.playing).toBe(false);
  expect(a.snapshot().ended).toBe(true);
  a.play();
  expect(p.currentTime).toBe(0);
  expect(a.snapshot().ended).toBe(false);
  p.end();
  a.seekTo(200);
  expect(a.snapshot()).toEqual({ ms: 200, ended: false });
});
