import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render } from '@testing-library/react-native';
import { createRef } from 'react';
import { AccessibilityInfo, Animated, Text } from 'react-native';
import { PkStage, type PkStageHandle, type PkStageProps, type PkStageStatus, type PkTransitionKind } from '../components/pk/PkStage';
import { pkPlayers, readyPkPlayers, resetPkPlayers, take } from './fixtures/pkPlayers';

jest.mock('expo-video', () => jest.requireActual('./fixtures/pkPlayers'));

beforeEach(resetPkPlayers);
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

const ready = { top: 'ready', bottom: 'ready', expanded: false };

async function open(patch: Partial<PkStageProps> = {}) {
  const ref = createRef<PkStageHandle>();
  const onStatus = jest.fn<(s: PkStageStatus) => void>();
  const onMute = jest.fn(), onInterrupt = jest.fn(), onCheckpoint = jest.fn();
  let props: PkStageProps = {
    top: take(1), bottom: take(2), topLabel: '起始条', bottomLabel: '候选', positions: [],
    active: true, busy: false, autoPlayBottom: false, muted: false, result: <Text>选出结果</Text>,
    onStatus, onMute, onInterrupt, onCheckpoint, ...patch,
  };
  const view = await render(<PkStage ref={ref} {...props} />);
  async function update(p: Partial<PkStageProps>) {
    props = { ...props, ...p };
    await view.rerender(<PkStage ref={ref} {...props} />);
  }
  async function move(kind: PkTransitionKind, top: number, bottom: number | null, autoPlayBottom = false) {
    await update({ busy: true, autoPlayBottom: false });
    const next = { top: take(top), bottom: bottom ? take(bottom) : null };
    await act(async () => { await ref.current!.transition(kind, next); });
    await update({ ...next, busy: false, autoPlayBottom });
    await readyPkPlayers();
  }
  const press = (name: string) => fireEvent.press(view.getByLabelText(name));
  const status = () => onStatus.mock.calls.at(-1)?.[0];
  return { view, update, press, move, ref, status, onStatus, onMute, onInterrupt, onCheckpoint };
}

test('首对依次加载且暂停，拖动互不影响，放大和切换只暂停隐藏者', async () => {
  const { ref, view, status, press, onCheckpoint } = await open();
  const [a, b] = pkPlayers;
  expect([a.uri, b.uri]).toEqual([take(1).uri, null]);
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  expect([a.playing, b.playing, a.muted, b.muted]).toEqual([false, false, false, true]);
  for (const [label, x] of [['上方第 01 条进度', 10], ['下方第 02 条进度', 45]] as const) {
    const bar = view.getByLabelText(label);
    await fireEvent(bar, 'layout', { nativeEvent: { layout: { width: 100 } } });
    const event = { nativeEvent: { locationX: x, touches: [{}] },
      touchHistory: { numberActiveTouches: 1, indexOfSingleActiveTouch: 0, mostRecentTimeStamp: 1,
        touchBank: [{ touchActive: true, currentTimeStamp: 1, currentPageX: x, currentPageY: 0 }] } };
    await fireEvent(bar, 'responderGrant', event);
    await fireEvent(bar, 'responderRelease', event);
  }
  expect(ref.current!.snapshot()).toEqual([
    { id: take(1).id, ms: 2000, ended: false }, { id: take(2).id, ms: 9000, ended: false },
  ]);
  expect(onCheckpoint).toHaveBeenCalledTimes(2);
  await press('上方第 01 条播放');
  await press('下方第 02 条播放');
  expect([a.playing, b.playing, a.muted, b.muted]).toEqual([true, true, true, false]);
  await press('下方第 02 条放大');
  expect(status()?.expanded).toBe(true);
  expect([a.playing, b.playing]).toEqual([false, true]);
  await press('切换到上方第 01 条');
  expect(b.playing).toBe(false);
  await act(async () => ref.current!.collapse());
  expect(status()).toEqual(ready);
  expect([a.currentTime, b.currentTime]).toEqual([2, 9]);
  expect(pkPlayers).toHaveLength(2);
});

test('PK06 扬声器唯一，主动静音跨补位、撤回和重播，只有主动收听能开声', async () => {
  const { update, move, press, onMute } = await open();
  const [a, b] = pkPlayers;
  await readyPkPlayers();
  await press('上方第 01 条静音');
  expect(onMute).toHaveBeenLastCalledWith(true);
  await update({ muted: true });
  await press('下方第 02 条播放');
  await act(async () => b.end());
  await press('下方第 02 条重播');
  expect([a.muted, b.muted]).toEqual([true, true]);
  await move('keep', 1, 3, true);
  expect([a.playing, b.playing, a.muted, b.muted]).toEqual([false, true, true, true]);
  await move('undoKeep', 1, 2);
  expect([a.playing, b.playing, a.muted, b.muted]).toEqual([false, false, true, true]);
  await press('下方第 02 条收听');
  expect(onMute).toHaveBeenLastCalledWith(false);
  await update({ muted: false });
  expect([a.muted, b.muted]).toEqual([true, false]);
});

test('PK07 晋级和撤回复用胜者实例；慢写时不得抢播，撤回回到决策前的位置', async () => {
  const positions = [{ id: take(1).id, ms: 2000, ended: false }, { id: take(2).id, ms: 9000, ended: false }];
  const { ref, update, press, move, status } = await open({ positions });
  await readyPkPlayers();
  const [a, b] = pkPlayers;
  await press('上方第 01 条播放');
  await update({ busy: true });
  const next = { top: take(2), bottom: take(3) };
  await act(async () => ref.current!.transition('promote', next));
  await readyPkPlayers();
  expect([a.uri, b.uri, a.playing, b.playing, a.muted]).toEqual([take(3).uri, take(2).uri, false, false, true]);
  await update({ ...next, busy: false, autoPlayBottom: true });
  expect(a.playing).toBe(true);
  expect(b.replaceAsync).toHaveBeenCalledTimes(1);
  expect([b.currentTime, a.currentTime]).toEqual([9, 0]);
  await press('上方第 02 条播放');
  await act(async () => b.tick(11));
  await move('undoPromote', 1, 2);
  expect(status()).toEqual(ready);
  expect(ref.current!.snapshot()).toEqual(positions);
  expect(b.replaceAsync).toHaveBeenCalledTimes(1);
  expect([a.playing, b.playing]).toEqual([false, false]);
});

test('PK08 连续晋级 14 轮后留结果，再逆向逐轮回到首对，始终只用两路', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const { move, status, view } = await open();
  await readyPkPlayers();
  for (let n = 2; n <= 15; n++) {
    await move('promote', n, n === 15 ? null : n + 1, n < 15);
    expect(status()?.top).toBe('ready');
  }
  expect(view.getByText('选出结果')).toBeTruthy();
  expect(pkPlayers.filter(p => !!p.uri)).toHaveLength(1);
  expect(pkPlayers.flatMap(p => p.replaceAsync.mock.calls).filter(([uri]) => uri !== null)).toHaveLength(15);
  for (let n = 15; n >= 2; --n) {
    await move('undoPromote', n - 1, n);
    expect(status()).toEqual(ready);
  }
  expect(pkPlayers).toHaveLength(2);
  expect(pkPlayers.map(p => p.uri)).toEqual([take(1).uri, take(2).uri]);
});

test('PK11 400ms 副片自动播完可晋级、撤回、重播，结果页清空闲槽', async () => {
  const { update, ref, status, move, press } = await open();
  await readyPkPlayers();
  const [a, b] = pkPlayers;
  await move('keep', 1, 3, true);
  await act(async () => { b.load(0.4); b.end(); });
  expect(status()).toEqual(ready);
  const positions = ref.current!.snapshot();
  expect(positions[1]).toEqual({ id: take(3).id, ms: 399, ended: true });
  await update({ positions });
  await move('promote', 3, null);
  expect(a.uri).toBeNull();
  expect(b.currentTime).toBe(0.4);
  await move('undoPromote', 1, 3);
  expect(status()).toEqual(ready);
  expect(ref.current!.snapshot()).toEqual(positions);
  await press('下方第 03 条重播');
  expect(b.currentTime).toBe(0);
});

test('原片失败允许重试和下方暂跳，领先条保持原位；提前结束后可以继续', async () => {
  const { update, status, press, move, view } = await open();
  await readyPkPlayers();
  const [a, b] = pkPlayers;
  await act(async () => b.setStatus('error', 'file unreadable'));
  expect(status()?.bottom).toBe('error');
  await press('下方第 02 条重试');
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  await act(async () => b.setStatus('error', 'file unreadable'));
  await move('skip', 1, 3);
  expect(status()).toEqual(ready);
  await update({ bottom: null });
  expect(view.getByText('选出结果')).toBeTruthy();
  await update({ bottom: take(3) });
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  expect(a.replaceAsync).toHaveBeenCalledTimes(1);
});

test('本地化错误可手动转单路，保留两条独立位置并等待重新查看', async () => {
  const { press, status, ref, view } = await open();
  await readyPkPlayers();
  const [a,b] = pkPlayers;
  await act(async () => {
    a.tick(2);
    b.tick(9);
    b.setStatus('error', 'Failed to load the player item: 解码器暂时不可用。');
  });
  expect(status()?.bottom).toBe('error');
  await press('下方第 02 条单路查看');
  expect(b.uri).toBeNull();
  expect(status()).not.toEqual(ready);
  await press('切换到下方第 02 条');
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  expect(ref.current!.snapshot().map(p => p.ms)).toEqual([2000,9000]);
  await act(async () => a.setStatus('error', '无法播放'));
  expect(view.queryByLabelText('下方第 02 条单路查看')).toBeNull();
  expect(view.getByLabelText('下方第 02 条重试')).toBeTruthy();
});

test('双路资源耗尽时清掉第二路，单路必须确实看过两条才可判定', async () => {
  const { press, status, ref } = await open();
  const [a, b] = pkPlayers;
  await act(async () => a.ready());
  await act(async () => a.tick(2));
  for (let i = 0; i < 2; i++) await act(async () => b.setStatus('error', 'insufficient resource'));
  expect(pkPlayers.filter(p => p.uri)).toHaveLength(1);
  expect(status()).not.toEqual(ready);
  await readyPkPlayers();
  if (a.uri === take(1).uri) await press('切换到下方第 02 条');
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  expect(pkPlayers.filter(p => p.uri)).toHaveLength(1);
  await act(async () => a.tick(9));
  expect(ref.current!.snapshot().map(p => p.ms)).toEqual([2000, 9000]);
  await press('切换到上方第 01 条');
  await readyPkPlayers();
  expect(a.currentTime).toBe(2);
  expect(pkPlayers).toHaveLength(2);
});

test('单路晋级进入结果时仍显示可播放的赢家，撤回两条重新逐条查看', async () => {
  const { press, status, view, move, update } = await open();
  const [a, b] = pkPlayers;
  await act(async () => a.ready());
  for (let i = 0; i < 2; ++i) await act(async () => b.setStatus('error', 'insufficient resource'));
  await press('切换到下方第 02 条');
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  await move('promote', 2, null);
  expect(status()?.top).toBe('ready');
  expect(view.getByText('选出结果')).toBeTruthy();
  await press('上方第 02 条播放');
  expect(a.playing).toBe(true);
  await update({ positions: [{ id: take(1).id, ms: 2000, ended: false }, { id: take(2).id, ms: 9000, ended: false }] });
  await move('undoPromote', 1, 2);
  expect(status()).toEqual({ top: 'ready', bottom: 'loading', expanded: false });
  expect(a.currentTime).toBe(2);
  await press('上方第 01 条放大');
  expect(status()?.expanded).toBe(true);
  await press('切换到下方第 02 条');
  await readyPkPlayers();
  await press('下方第 02 条收起');
  expect(status()).toEqual(ready);
  expect(a.currentTime).toBe(9);
  expect(b.uri).toBeNull();
});

test('单路重试仍失败时允许暂跳下方，领先者上场失败只能重试', async () => {
  const { press, status, move } = await open();
  const [a, b] = pkPlayers;
  await act(async () => a.ready());
  for (let i = 0; i < 2; ++i) await act(async () => b.setStatus('error', 'insufficient resource'));
  await press('切换到下方第 02 条');
  await act(async () => a.setStatus('error', 'cannot read'));
  expect(status()).toEqual({ top: 'ready', bottom: 'error', expanded: false });
  await move('skip', 1, 3);
  await act(async () => a.setStatus('error', 'cannot read'));
  expect(status()?.top).toBe('error');
  await press('上方第 01 条重试');
  await readyPkPlayers();
  expect(status()).toEqual({ top: 'ready', bottom: 'loading', expanded: false });
  await press('切换到下方第 03 条');
  await readyPkPlayers();
  expect(status()).toEqual(ready);
});

test('失焦和音频中断后静音且禁止系统擅自恢复，迟到的首帧不执行过期自动播放', async () => {
  jest.useFakeTimers();
  const { update, onInterrupt, press, ref } = await open();
  await readyPkPlayers();
  const [a, b] = pkPlayers;
  await press('上方第 01 条播放');
  await act(async () => { a.setPlaying(false); jest.advanceTimersByTime(150); });
  expect(onInterrupt).toHaveBeenCalledTimes(1);
  await act(async () => a.setPlaying(true));
  expect([a.muted, a.playing]).toEqual([true, false]);
  await update({ bottom: take(3), autoPlayBottom: true });
  await update({ active: false });
  await update({ active: true });
  await readyPkPlayers();
  expect([a.playing, b.playing, a.muted, b.muted]).toEqual([false, false, true, true]);
  await act(async () => ref.current!.clear());
  expect([a.uri, b.uri]).toEqual([null, null]);
});

test('慢写失败恢复原两条，卸载会停止动画并且结清等待方', async () => {
  const { update, ref, status, view } = await open();
  await readyPkPlayers();
  await update({ busy: true });
  const next = { top: take(2), bottom: take(3) };
  await act(async () => ref.current!.transition('promote', next));
  await update({ busy: false });
  await readyPkPlayers();
  expect(status()).toEqual(ready);
  expect(pkPlayers.map(p => p.uri)).toEqual([take(1).uri, take(2).uri]);
  const stop = jest.fn();
  jest.spyOn(Animated, 'parallel').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() } as unknown as Animated.CompositeAnimation);
  await update({ busy: true });
  let done!: Promise<void>;
  await act(async () => { done = ref.current!.transition('promote', next); });
  await view.unmount();
  await done;
  expect(stop).toHaveBeenCalled();
  expect(pkPlayers.every(p => p.muted && !p.playing)).toBe(true);
});
