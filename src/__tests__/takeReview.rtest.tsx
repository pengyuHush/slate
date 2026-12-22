import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import ShootScreen from '../../app/plan/[planId]/shoot/[shotId]';
import { startRound } from '../domain/shootingRound';
import * as capture from '../lib/capture';
import * as videos from '../lib/video';
import * as imports from '../lib/captureImport';
import { saveDb } from '../lib/db';
import { demoDb } from '../lib/web-demo';
import { useStore } from '../store';

jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => undefined) }));

const router = jest.requireMock('expo-router') as {
  __setParams: (params: Record<string, string>) => void;
  router: { replace: ReturnType<typeof jest.fn>; dismissTo: ReturnType<typeof jest.fn> };
};
const os = Platform.OS;
const planId = 'demo-plan-1';
const shotId = 'demo-shot-1';
const replayId = 'demo-material-1';

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
  const db = demoDb();
  db.materials[0]!.rating = 'pending';
  db.plans[0]!.round = startRound(db, planId, { tagIds: [], statuses: [] }, 'shoot');
  useStore.setState({ db, undo: null, ready: true });
  router.__setParams({ planId, shotId, replayId });
});

afterEach(() => {
  Platform.OS = os;
  jest.restoreAllMocks();
});

describe('现场回放', () => {
  it('Android 再保一条写入失败，收到其他通知后仍能重试同一视频或退出回到原条', async () => {
    const camera = jest.spyOn(capture,'recordWithSystemCamera').mockResolvedValue({
      uri:'file:///cache/capture/capture-2.mp4',durationMs:100,fileSize:123,
      width:720,height:1280,fileName:'capture-2.mp4',codec:'h264',
    });
    const save = jest.spyOn(imports,'importVideo').mockRejectedValue(Error('storage full'));
    jest.spyOn(Alert,'alert').mockImplementation(()=>{});
    const view=await render(<ShootScreen />);
    await fireEvent.press(view.getByText('再保一条'));
    Alert.alert('本地保存失败');
    expect(await view.findByText('尚未存入当前镜头')).toBeTruthy();
    await fireEvent.press(view.getByText('重试'));
    expect(save.mock.calls[1][0]).toBe(save.mock.calls[0][0]);
    await fireEvent.press(view.getByText('退出'));
    expect(view.getByText(/第 01 条 · 备选/)).toBeTruthy();
    expect(view.getByLabelText('再保一条')).toBeEnabled();
    expect(camera).toHaveBeenCalledTimes(1);
  });

  it.each(['淘汰重拍', '再保一条'])('取消相机后保留%s的结果，原回放可以撤销', async (label) => {
    jest.spyOn(capture, 'recordWithSystemCamera').mockResolvedValue(null);
    const view = await render(<ShootScreen />);
    await fireEvent.press(view.getByText(label));
    expect(await view.findByText(label === '淘汰重拍' ? /第 01 条 · 淘汰/ : /第 01 条 · 备选/)).toBeTruthy();
    await fireEvent.press(view.getByText('撤销'));
    expect(await view.findByText(/第 01 条 · 待筛选/)).toBeTruthy();
    expect(useStore.getState().db.materials).toHaveLength(2);
    expect(router.router.replace).not.toHaveBeenCalled();
  });

  it('再保一条，第二条通过只推进一次，下一镜撤销还原第二条', async () => {
    jest.spyOn(capture, 'recordWithSystemCamera').mockResolvedValue({
      uri: 'file:///cache/capture/capture-1.mp4', durationMs: 100, fileSize: 123,
      width: 720, height: 1280, fileName: 'capture-1.mp4', codec: 'h264',
    });
    jest.spyOn(imports, 'importVideo').mockImplementation(async () => {
      const { db } = useStore.getState();
      const second = { ...db.materials[0]!, id: 'take2', requestId: 'take2', takeNo: 2, rating: 'pending' as const };
      useStore.setState({ db: { ...db, materials: [second, ...db.materials] } });
      return second.id;
    });
    const view = await render(<ShootScreen />);
    await fireEvent.press(view.getByText('再保一条'));
    expect(await view.findByText(/第 02 条 · 待筛选/)).toBeTruthy();
    await fireEvent.press(view.getByText('通过并下一镜'));
    await waitFor(() => expect(router.router.replace).toHaveBeenCalledTimes(1));
    const { db } = useStore.getState();
    expect(db.shots[0]?.confirmedIds).toEqual(['take2']);
    expect(db.materials.slice(0, 2).map((m) => [m.rating, m.reviewed])).toEqual([['backup', false], ['backup', false]]);
    await view.unmount();
    router.__setParams({ planId, shotId: 'demo-shot-2' });
    const next = await render(<ShootScreen />);
    await fireEvent.press(next.getByText('撤销'));
    await waitFor(() => expect(router.router.replace).toHaveBeenLastCalledWith(expect.objectContaining({
      params: { mode: 'round', planId, shotId, replayId: 'take2' },
    })));
    expect(useStore.getState().db.materials.slice(0, 2).map((m) => m.rating)).toEqual(['pending', 'backup']);
    expect(useStore.getState().db.plans[0]?.round?.cursor).toBe(0);
  });

  it('检查补拍确认后返回原面板，不推进原轮次', async () => {
    router.__setParams({ planId, shotId, replayId, mode: 'wrap' });
    const view = await render(<ShootScreen />);
    expect(view.queryByText('通过并下一镜')).toBeNull();
    await fireEvent.press(view.getByText('通过并返回检查'));
    await waitFor(() => expect(router.router.dismissTo).toHaveBeenCalledWith('/plan/' + planId));
    expect(useStore.getState().db.plans[0]?.round?.cursor).toBe(0);
  });

  it('提交未完成时连点通过仅提交一次', async () => {
    const decision = jest.spyOn(useStore.getState(), 'decideTake');
    const view = await render(<ShootScreen />);
    const button = view.getByLabelText('通过并下一镜');
    let release!: () => void;
    jest.mocked(saveDb).mockImplementationOnce(() => new Promise<void>((done) => { release = done; }));
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(router.router.replace).not.toHaveBeenCalled();
    await act(async () => { release(); });
    expect(decision).toHaveBeenCalledTimes(1);
    expect(router.router.replace).toHaveBeenCalledTimes(1);
  });

  it('相册导入按顺序处理，仅重试失败请求，不进入回放', async () => {
    router.__setParams({ planId, shotId });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    jest.spyOn(videos, 'pickVideosFromLibrary').mockResolvedValue([1, 2, 3].map((i) => ({
      uri: 'file:///library/' + i + '.mov', durationMs: 100, fileSize: 20, width: 720, height: 1280,
    })));
    const importOne = jest.spyOn(imports, 'importVideo')
      .mockResolvedValueOnce('one').mockRejectedValueOnce(Error('disk full'))
      .mockResolvedValueOnce('three').mockResolvedValueOnce('two');
    const view = await render(<ShootScreen />);
    await fireEvent.press(view.getByText('从相册中选取'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith('部分导入成功', '成功 2 条，失败 1 条', expect.any(Array)));
    const retry = alert.mock.calls[0]?.[2]?.find((b) => b.text === '重试失败项');
    await act(async () => { retry?.onPress?.(); });
    expect(importOne.mock.calls.map(([r]) => r.video.uri)).toEqual([1, 2, 3, 2].map((i) => 'file:///library/' + i + '.mov'));
    expect(importOne.mock.calls[1]?.[0].requestId).toBe(importOne.mock.calls[3]?.[0].requestId);
    expect(view.queryByText('再保一条')).toBeNull();
    expect(router.router.replace).not.toHaveBeenCalled();
  });
});
