import { beforeEach, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { File } from 'expo-file-system';
import ArchiveScreen from '../../app/plan/[planId]/archive';
import { emptyDb, type Db } from '../domain/types';
import { saveDb } from '../lib/db';
import * as delivery from '../lib/export';
import * as history from '../lib/deliveryHistory';
import { listLegacyCopies, releaseLegacyCopy } from '../lib/legacyDelivery';
import { useStore } from '../store';

jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => {}) }));
jest.mock('../lib/legacyDelivery', () => ({
  listLegacyCopies: jest.fn(async () => ({ hasRecords: false, copies: [] })),
  releaseLegacyCopy: jest.fn(async () => {}),
}));

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p', title: '归档', createdAt: 0, updatedAt: 0, editOrder: ['s'], shootOrder: null, round: null });
  db.shots.push({ id: 's', name: '开场', tagIds: [], planId: 'p', referenceId: 'r', startMs: 0, endMs: 1,
    createdAt: 0, cancelled: false, retakeRequested: false, confirmedIds: ['m'], lastTakeNo: 8 });
  db.materials.push({ id: 'm', shotId: 's', takeNo: 8, rating: 'preferred', uri: 'file:///take.mp4',
    thumbUri: null, durationMs: 1000, sizeBytes: 30, createdAt: 0, requestId: 'm', availability: 'present', reviewed: false });
  return db;
}

jest.setTimeout(20000);
let exists = false;
beforeEach(() => {
  jest.clearAllMocks();
  exists = false;
  Object.assign(File.prototype, {
    info(this: File) {
      const present = this.uri === 'file:///take.mp4' && exists;
      return { exists: present, size: present ? 30 : 0 };
    },
  });
  jest.requireMock<{ __setParams(params: object): void }>('expo-router').__setParams({ planId: 'p' });
  useStore.setState({ db: seed() });
});

function withExtra(only = false) {
  const db = seed();
  const plan = db.plans[0];
  plan.lastExtraNo = 2;
  plan.extras = [{ id: 'e', requestId: 'e', uri: 'file:///plans/p/extras/e.mov', thumbUri: null, extraNo: 2,
    durationMs: 200, availability: 'present', createdAt: 1, sizeBytes: 10 }];
  if (only) {
    plan.editOrder = [];
    db.materials = [];
    db.shots = [];
  }
  return db;
}

it('加拍缺片持久化，正式确认仍有效，精简范围不因加拍暂不可读而受阻', async () => {
  exists = true;
  useStore.setState({ db: withExtra() });
  const view = await render(<ArchiveScreen />);
  expect(await view.findByText(/临时加拍 · 第 02 条 · 原片缺失/)).toBeTruthy();
  expect(useStore.getState().db.plans[0].extras?.[0].availability).toBe('missing');
  expect(useStore.getState().db.shots[0].confirmedIds).toEqual(['m']);
  expect(view.getByText('仅导出其余 1 条')).toBeTruthy();
  expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeDisabled();
  Object.assign(File.prototype, {
    info(this: File) {
      if (this.uri.endsWith('/e.mov')) throw Error('暂不可读');
      return { exists: true, size: 30 };
    },
  });
  await fireEvent.press(view.getByText('重新检查原片'));
  expect(await view.findByText(/临时加拍 · 第 02 条 原片暂时无法核实/)).toBeTruthy();
  await fireEvent.press(view.getByText('仅首选'));
  expect(await view.findByText('未包含 1 条临时加拍')).toBeTruthy();
  expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeEnabled();
});

it('只有临时加拍时，精简或全缺片范围不生成空批次，切回全部可导出找回的原片', async () => {
  useStore.setState({ db: withExtra(true) });
  const view = await render(<ArchiveScreen />);
  expect(await view.findByText(/缺失或损坏 1 条/)).toBeTruthy();
  const empty = () => {
    expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeDisabled();
    expect(view.queryByText(/本批全部已收到|新建标准批次|分享整批清单|逐条直传/)).toBeNull();
  };
  empty();
  await fireEvent.press(view.getByText('首选和备选'));
  expect(await view.findByText('未包含 1 条临时加拍')).toBeTruthy();
  empty();
  Object.assign(File.prototype, { info: () => ({ exists: true, size: 10 }) });
  await fireEvent.press(view.getByText('全部原片'));
  expect(await view.findByText(/加拍_第02条.mov/)).toBeTruthy();
  expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeEnabled();
  expect(useStore.getState().db.plans[0].extras?.[0].availability).toBe('present');
});

it('仅交付发现首选缺失也会持久化，重启后找回不恢复首选和确认', async () => {
  const view = await render(<ArchiveScreen />);
  expect(await view.findByText(/01 镜第 08 条 · 原首选缺失/)).toBeTruthy();
  await fireEvent.press(view.getByText('仅首选'));
  expect(await view.findByText(/01 镜第 08 条 · 原首选缺失/)).toBeTruthy();
  expect(saveDb).toHaveBeenCalledTimes(1);
  await view.unmount();
  exists = true;
  useStore.setState({ db: JSON.parse(JSON.stringify(jest.mocked(saveDb).mock.calls[0][0])) });
  const next = await render(<ArchiveScreen />);
  await fireEvent.press(next.getByText('首选和备选'));
  expect(await next.findByText(/原首选待复核/)).toBeTruthy();
  expect(next.getByRole('button', { name: '导出到电脑（zip）' })).toBeDisabled();
  expect(useStore.getState().db.shots[0].confirmedIds).toEqual([]);
  expect(useStore.getState().db.materials[0]).toMatchObject({ availability: 'present', ratingBeforeLoss: 'preferred', rating: 'backup' });
  await fireEvent.press(next.getByText('全部原片'));
  expect(await next.findByText(/备选_第08条.mp4/)).toBeTruthy();
  expect(next.getByRole('button', { name: '分享整批清单（CSV）' })).toBeDisabled();
});

it('保存失败不放行，重试成功才显示缺失', async () => {
  jest.mocked(saveDb).mockRejectedValueOnce(Error('无法保存'));
  const view = await render(<ArchiveScreen />);
  expect(await view.findByText(/无法保存/)).toBeTruthy();
  expect(view.queryByText(/原首选缺失/)).toBeNull();
  expect(view.queryByText('本地文件夹')).toBeNull();
  await fireEvent.press(view.getByText('重新检查原片'));
  expect(await view.findByText(/原首选缺失/)).toBeTruthy();
});

it('切换范围后旧检查完成不会覆盖新清单', async () => {
  exists = true;
  const db = seed();
  db.materials[0].rating = 'backup';
  let resolve!: (value: boolean) => void;
  const verify = useStore.getState().verifyDeliveryMedia;
  const pending = new Promise<boolean>(done => { resolve = done; });
  useStore.setState({ db, verifyDeliveryMedia: jest.fn(verify).mockReturnValueOnce(pending) });
  try {
    const view = await render(<ArchiveScreen />);
    await fireEvent.press(view.getByText('仅首选'));
    expect(await view.findByText(/已通过 · 未选首选/)).toBeTruthy();
    await act(async () => { resolve(true); });
    expect(view.getByText(/已通过 · 未选首选/)).toBeTruthy();
    expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeDisabled();
  } finally {
    useStore.setState({ verifyDeliveryMedia: verify });
  }
});

it('缺片确认仅在当前范围有效', async () => {
  const db = seed();
  db.materials.push({ ...db.materials[0], id: 'b', rating: 'backup', takeNo: 7, uri: 'file:///backup.mp4' });
  exists = true;
  useStore.setState({ db });
  const view = await render(<ArchiveScreen />);
  await fireEvent.press(await view.findByText('仅导出其余 1 条'));
  expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeEnabled();
  await fireEvent.press(view.getByText('全部原片'));
  expect(await view.findByText('仅导出其余 1 条')).toBeTruthy();
  expect(view.getByRole('button', { name: '导出到电脑（zip）' })).toBeDisabled();
});

it('零视频、切换范围后仍可单独确认释放旧副本', async () => {
  const copy = { planId: 'p', batchId: 'old', name: 'old.zip', bytes: 100, index: 0, scope: 'all' as const };
  jest.mocked(listLegacyCopies).mockResolvedValue({ hasRecords: true, copies: [copy] });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = await render(<ArchiveScreen />);
  await fireEvent.press(view.getByText('仅首选'));
  await fireEvent.press(await view.findByText('旧版交付副本'));
  await fireEvent.press(view.getByText('释放旧版副本'));
  expect(releaseLegacyCopy).not.toHaveBeenCalled();
  jest.mocked(listLegacyCopies).mockResolvedValue({ hasRecords: true, copies: [] });
  await act(async () => { alert.mock.calls[0][2]?.[1].onPress?.(); });
  await waitFor(() => expect(view.queryByText('释放旧版副本')).toBeNull());
  expect(releaseLegacyCopy).toHaveBeenCalledWith(copy);
  alert.mockRestore();
});

it('重启后当前范围为空，历史按原批次和文件名确认、单项释放，不重发旧包或清单', async () => {
  exists = true;
  const old = delivery.createBatch(delivery.inspect(seed(), 'p', 'all'));
  const copy = '归档_' + old.id + '_01-of-01.zip';
  old.items[0] = { sharedName: copy, status: '已发起分享', bytes: 1700 };
  const received: delivery.Batch = { ...old, items: [{ ...old.items[0], status: '已确认收到' }] };
  const released: delivery.Batch = { ...old, items: [{ ...received.items[0], released: true }] };
  const list = jest.spyOn(history, 'listDeliveryHistory').mockResolvedValue([old]);
  const run = jest.spyOn(delivery, 'deliver').mockResolvedValueOnce(received).mockResolvedValueOnce(released);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    useStore.setState({ db: withExtra(true) });
    const view = await render(<ArchiveScreen />);
    await fireEvent.press(view.getByText('仅首选'));
    await view.findByText('未包含 1 条临时加拍');
    const toggle = await view.findByText('历史交付');
    expect(view.queryByText(copy)).toBeNull();
    await fireEvent.press(toggle);
    expect(view.getByText(copy)).toBeTruthy();
    expect(view.getByText(new RegExp('批次 ' + old.id + ' · 全部原片'))).toBeTruthy();
    expect(view.getByText(/包 1 .*已发起分享/)).toBeTruthy();
    expect(view.queryByText(/分享整批清单|重新分享|新建标准批次|本批全部已收到/)).toBeNull();
    list.mockResolvedValue([received]);
    await fireEvent.press(view.getByText('确认电脑已收到'));
    expect(run).toHaveBeenCalledWith(old, 0, 'receive', expect.any(Function));
    await fireEvent.press(await view.findByText('释放此项临时副本'));
    expect(run).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][1]).toContain(copy);
    list.mockResolvedValue([]);
    await act(async () => { alert.mock.calls[0][2]?.[1].onPress?.(); });
    expect(run).toHaveBeenLastCalledWith(received, 0, 'release', expect.any(Function));
    await waitFor(() => expect(view.queryByText('历史交付')).toBeNull());
    expect(view.getByText('未包含 1 条临时加拍')).toBeTruthy();
  } finally {
    run.mockRestore();
    list.mockRestore();
    alert.mockRestore();
  }
});

it('本机副本丢失仍保留当前批次的核对入口，不能重发副本或清单', async()=>{
  exists=true;
  const sent=delivery.createBatch(delivery.inspect(seed(),'p','default'));
  const name='归档_'+sent.id+'_01-of-01.zip';
  sent.items[0]={status:'已发起分享',sharedName:name,bytes:1700};
  const restore=jest.spyOn(history,'restoreBatch').mockResolvedValue(sent);
  const run=jest.spyOn(delivery,'deliver').mockResolvedValueOnce({...sent,items:[{...sent.items[0],status:'已确认收到'}]});
  try {
    const view=await render(<ArchiveScreen />);
    expect(await view.findByText(name)).toBeTruthy();
    expect(view.getByText(/本机副本缺失/)).toBeTruthy();
    expect(view.queryByText('重新分享')).toBeNull();
    expect(view.getByRole('button',{name:'分享整批清单（CSV）'})).toBeDisabled();
    await fireEvent.press(view.getByText('确认电脑已收到'));
    expect(run).toHaveBeenCalledWith(sent,0,'receive',expect.any(Function),expect.any(Function));
    expect(await view.findByText('本批全部已收到')).toBeTruthy();
  } finally {restore.mockRestore();run.mockRestore();}
});

it('历史原件直传只可确认，已确认原件和待生成项不提供释放', async () => {
  exists = true;
  const old = delivery.createBatch(delivery.inspect(seed(), 'p', 'default'), 0);
  old.items[0] = { status: '已发起分享', original: true, sharedName: 'take.mp4' };
  const list = jest.spyOn(history, 'listDeliveryHistory').mockResolvedValue([old]);
  try {
    useStore.setState({ db: withExtra(true) });
    const view = await render(<ArchiveScreen />);
    await fireEvent.press(await view.findByText('历史交付'));
    expect(view.getByText('take.mp4')).toBeTruthy();
    expect(view.getByText(/原片直传 1 .*已发起分享/)).toBeTruthy();
    expect(view.getByText('确认电脑已收到')).toBeTruthy();
    expect(view.queryByText(/释放此项临时副本|重新分享|分享整批清单/)).toBeNull();
  } finally {
    list.mockRestore();
  }
});
