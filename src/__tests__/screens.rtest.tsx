/**
 * 主屏渲染冒烟测试（jest-expo + @testing-library/react-native）。
 * 目的是在真机之前发现「渲染就崩」的问题：hooks 顺序、空数据、缺字段、条件渲染分支。
 * 不验证像素与交互手势，那些属于真机 Self Test。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { emptyDb, type Db } from '../domain/types';
import { useStore } from '../store';

import HomeScreen from '../../app/(tabs)/index';
import PlanDetailScreen from '../../app/plan/[planId]/index';
import ReferenceScreen from '../../app/plan/[planId]/reference/[refId]';
import ShootScreen from '../../app/plan/[planId]/shoot/[shotId]';
import ArchiveScreen from '../../app/plan/[planId]/archive';
import SelectClipsScreen from '../../app/plan/[planId]/select-clips';
import LibraryScreen from '../../app/(tabs)/library';
import MaterialsScreen from '../../app/(tabs)/materials';
import MeScreen from '../../app/(tabs)/me';
import { pickVideoFromLibrary } from '../lib/video';
import * as captureApi from '../lib/capture';
import { Alert, Platform } from 'react-native';

jest.mock('../lib/video', () => {
  const actual = jest.requireActual('../lib/video') as typeof import('../lib/video');
  return {
    ...actual,
    pickVideoFromLibrary: jest.fn(async () => null),
  };
});

type RouterMock = { __setParams: (next: Record<string, string>) => void };
const routerMock = jest.requireMock('expo-router') as RouterMock;

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: '厨房快手菜 · 第 3 期', episode: '第 3 期', createdAt: 0, updatedAt: 0 });
  db.references.push({
    id: 'r1',
    planId: 'p1',
    title: '抖音原视频',
    uri: 'file:///docs/r1.mp4',
    thumbUri: null,
    durationMs: 84000,
    width: 1080,
    height: 1920,
    createdAt: 0,
  });
  db.clips.push({
    id: 'c1',
    referenceId: 'r1',
    name: '开场 · 切菜特写',
    startMs: 12000,
    endMs: 20000,
    tagId: 'tag-builtin-1',
    createdAt: 0,
  });
  db.shots.push({
    id: 's1',
    planId: 'p1',
    index: 1,
    name: '开场 · 切菜特写',
    tagId: 'tag-builtin-1',
    referenceId: 'r1',
    startMs: 12000,
    endMs: 20000,
    createdAt: 0,
  });
  db.materials.push({
    id: 'm1',
    shotId: 's1',
    uri: 'file:///docs/m1.mp4',
    thumbUri: null,
    durationMs: 8000,
    sizeBytes: 1024,
    favorite: true,
    createdAt: 0,
  });
  return db;
}

function setDb(db: Db) {
  useStore.setState({ db, ready: true, saveError: null });
}

beforeEach(() => {
  routerMock.__setParams({});
  setDb(emptyDb(0));
});

describe('首页', () => {
  it('空库渲染空态，不崩', async () => {
    const view = await render(<HomeScreen />);
    expect(view.getByText('拍摄计划')).toBeTruthy();
    expect(view.getByText('还没有拍摄计划')).toBeTruthy();
    expect(view.getAllByText('新建拍摄计划').length).toBeGreaterThan(0);
  });

  it('有计划时渲染计划名与进度文案', async () => {
    setDb(seed());
    const view = await render(<HomeScreen />);
    expect(view.getAllByText('厨房快手菜 · 第 3 期').length).toBeGreaterThan(0);
    expect(view.getByText(/1 个镜头 · 已完成/)).toBeTruthy();
  });

  it('进行中的计划把参考封面铺到顶部卡片', async () => {
    const db = seed();
    db.references[0].thumbUri = 'file:///docs/cover.jpg';
    db.shots.push({
      id: 's2',
      planId: 'p1',
      index: 2,
      name: '未拍镜头',
      tagId: null,
      referenceId: 'r1',
      startMs: 20000,
      endMs: 28000,
      createdAt: 1,
    });
    setDb(db);
    const view = await render(<HomeScreen />);
    expect(view.getByTestId('hero-cover', { includeHiddenElements: true }).props.source).toEqual({
      uri: 'file:///docs/cover.jpg',
    });
  });

  it('没有封面时顶部卡片不渲染图片', async () => {
    const db = seed();
    db.shots.push({
      id: 's2',
      planId: 'p1',
      index: 2,
      name: '未拍镜头',
      tagId: null,
      referenceId: 'r1',
      startMs: 20000,
      endMs: 28000,
      createdAt: 1,
    });
    setDb(db);
    const view = await render(<HomeScreen />);
    expect(view.getByLabelText(/继续拍摄/)).toBeTruthy();
    expect(view.queryByTestId('hero-cover')).toBeNull();
  });
});

describe('拍摄计划详情', () => {
  it('渲染统计、参考视频与镜头清单', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<PlanDetailScreen />);
    expect(view.getByText('厨房快手菜 · 第 3 期')).toBeTruthy();
    expect(view.getByText('抖音原视频')).toBeTruthy();
    expect(view.getByText('参考镜头清单')).toBeTruthy();
    expect(view.getByText('开场 · 切菜特写')).toBeTruthy();
    expect(view.getByText('开始拍摄')).toBeTruthy();
    expect(view.getByLabelText('修改视频名称 抖音原视频')).toBeTruthy();
  });

  it('选完视频后弹出命名窗口，默认显示文件名', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    jest.mocked(pickVideoFromLibrary).mockResolvedValueOnce({
      uri: 'file:///cache/8062.mp4',
      durationMs: 19000,
      width: 1080,
      height: 1920,
      fileName: '8062.mp4',
    });
    const view = await render(<PlanDetailScreen />);
    await fireEvent.press(view.getByText('导入视频'));
    expect(await view.findByText('命名参考视频')).toBeTruthy();
    expect(view.getByDisplayValue('8062')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('取消'));
    expect(view.queryByText('命名参考视频')).toBeNull();
  });

  it('参考视频列表可以修改名称', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<PlanDetailScreen />);
    await fireEvent.press(view.getByLabelText('修改视频名称 抖音原视频'));
    const input = await view.findByDisplayValue('抖音原视频');
    await fireEvent.changeText(input, '厨房原片');
    expect(view.getByDisplayValue('厨房原片')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('保存'));
    expect(await view.findByLabelText('修改视频名称 厨房原片')).toBeTruthy();
  });

  it('计划不存在时渲染兜底，不崩', async () => {
    routerMock.__setParams({ planId: 'nope' });
    const view = await render(<PlanDetailScreen />);
    expect(view.getByText('计划不存在')).toBeTruthy();
  });
});

/** 设入点 → 移一帧 → 设出点，打开新建镜头的命名卡 */
async function openCreateSheet(view: Awaited<ReturnType<typeof render>>) {
  await fireEvent.press(view.getByText('设为入点'));
  await fireEvent.press(view.getByLabelText('下一帧'));
  await fireEvent.press(view.getByText('设为出点'));
  expect(await view.findByText('命名这个镜头')).toBeTruthy();
}

describe('参考视频拆解', () => {  it('渲染镜头数与已拆镜头行', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);
    expect(view.getByText('已拆出 1 个镜头')).toBeTruthy();
    expect(view.getByText(/开场 · 切菜特写/)).toBeTruthy();
    expect(view.getByText(/设为入点/)).toBeTruthy();
    expect(view.getByText(/设为出点/)).toBeTruthy();
    expect(view.getByLabelText('查看已拆解列表')).toBeTruthy();
    expect(view.queryByLabelText('截点预览')).toBeNull();
  });

  it('参考视频不存在时渲染兜底', async () => {
    routerMock.__setParams({ planId: 'p1', refId: 'nope' });
    const view = await render(<ReferenceScreen />);
    expect(view.getByText('参考视频不存在或已被删除')).toBeTruthy();
  });

  it('保存参考镜头时默认勾选，直接进入计划镜头清单', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);

    await openCreateSheet(view);

    const checkbox = view.getByLabelText('加入待拍摄列表');
    expect(checkbox.props.accessibilityState.checked).toBe(true);

    await fireEvent.press(view.getByText('保存镜头'));

    await waitFor(() => expect(useStore.getState().db.shots).toHaveLength(2));
    const added = useStore.getState().db.shots.find((shot) => shot.index === 2);
    expect(added?.name).toBe('镜头 02');
    expect(added?.clipId).toBeTruthy();
    expect(useStore.getState().db.clips).toHaveLength(2);
  });

  it('取消勾选后只保存参考镜头，不进入待拍摄列表', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);

    await openCreateSheet(view);
    await fireEvent.press(view.getByLabelText('加入待拍摄列表'));
    expect(view.getByLabelText('加入待拍摄列表').props.accessibilityState.checked).toBe(false);

    await fireEvent.press(view.getByText('保存镜头'));

    await waitFor(() => expect(useStore.getState().db.clips).toHaveLength(2));
    expect(useStore.getState().db.shots).toHaveLength(1);
  });

  it('编辑已有镜头时不显示加入待拍摄列表', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);

    await fireEvent.press(view.getByLabelText('编辑镜头 开场 · 切菜特写'));

    expect(await view.findByText('编辑这个镜头')).toBeTruthy();
    expect(view.queryByLabelText('加入待拍摄列表')).toBeNull();
  });
});

describe('选择参考镜头', () => {
  it('渲染分组与合计条', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<SelectClipsScreen />);
    expect(view.getByText('已选 0 个镜头')).toBeTruthy();
    expect(view.getAllByText(/抖音原视频/).length).toBeGreaterThan(0);
    expect(view.getByText('已加入')).toBeTruthy();
    expect(view.getByLabelText('开场 · 切菜特写，已在镜头清单中')).toBeTruthy();
  });
});

describe('拍摄执行', () => {
  it.each(['成功', '失败', '取消'])('Android 相册保存%s时处理当前镜头素材', async (mode) => {
    const os = Platform.OS;
    const original = useStore.getState().addMaterials;
    const db = seed();
    const video = { uri: 'file:///cache/capture/test.mp4', fileName: 'test.mp4', fileSize: 123,
      durationMs: 1000, width: 720, height: 1280, codec: 'h264' as const };
    try {
      Platform.OS = 'android';
      setDb(db);
      const add = jest.fn<typeof original>().mockResolvedValue({ added: [db.materials[0]], failed: 0 });
      useStore.setState({ addMaterials: add });
      routerMock.__setParams({ planId: 'p1', shotId: 's1' });
      jest.spyOn(captureApi, 'recordWithSystemCamera').mockResolvedValue(mode === '取消' ? null : video);
      const save = jest.spyOn(captureApi, 'saveRecordingToGallery').mockResolvedValue(undefined);
      if (mode === '失败') save.mockRejectedValueOnce(new Error('disk full'));
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      const view = await render(<ShootScreen />);
      await fireEvent.press(view.getByText('去拍摄'));
      if (mode === '取消') {
        expect(add).not.toHaveBeenCalled();
        expect(save).not.toHaveBeenCalled();
        expect(view.queryByText(/素材 01/)).toBeNull();
      } else {
        expect(add).toHaveBeenCalledWith('s1', [{ ...video, sizeBytes: 123 }]);
        expect(save).toHaveBeenCalledWith(video.uri);
        expect(view.getByText(/素材 01/)).toBeTruthy();
      }
      if (mode === '失败') expect(alert).toHaveBeenCalledWith('未能保存到手机相册', expect.any(String));
      else expect(alert).not.toHaveBeenCalled();
    } finally {
      Platform.OS = os;
      useStore.setState({ addMaterials: original });
      jest.restoreAllMocks();
    }
  });
  it('全屏浮层默认可见，素材列表先收起', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', shotId: 's1' });
    const view = await render(<ShootScreen />);
    expect(view.getByText(/镜头 01 · 开场 · 切菜特写/)).toBeTruthy();
    expect(view.getByText('去拍摄')).toBeTruthy();
    expect(view.getByText('从相册中选取')).toBeTruthy();
    expect(view.queryByText('打开相机')).toBeNull();
    expect(view.queryByText('拍摄 · 打开原相机')).toBeNull();
    expect(view.getByText('下一个')).toBeTruthy();
    expect(view.getByText('清屏')).toBeTruthy();
    expect(view.getByLabelText('播放倍速')).toBeTruthy();
    expect(view.getByText('1x')).toBeTruthy();
    expect(view.queryByText(/素材 01/)).toBeNull();

    await fireEvent.press(view.getByLabelText('上滑看素材'));
    expect(view.getByText(/素材 01/)).toBeTruthy();
  });

  it('清屏只留退出和拍摄，倍速只改参考镜头的显示', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', shotId: 's1' });
    const view = await render(<ShootScreen />);

    await fireEvent.press(view.getByLabelText('播放倍速'));
    await fireEvent.press(view.getByLabelText('倍速 0.5x'));
    expect(view.getByText('0.5x')).toBeTruthy();
    expect(view.queryByLabelText('倍速 1x')).toBeNull();

    await fireEvent.press(view.getByLabelText('清屏播放'));
    expect(view.getByText('退出清屏')).toBeTruthy();
    expect(view.getByText('去拍摄')).toBeTruthy();
    expect(view.getByText('从相册中选取')).toBeTruthy();
    expect(view.queryByText('打开相机')).toBeNull();
    expect(view.queryByText('拍摄 · 打开原相机')).toBeNull();
    expect(view.queryByText('下一个')).toBeNull();
    expect(view.queryByText('重看参考')).toBeNull();
    expect(view.queryByText('提词')).toBeNull();
    expect(view.queryByLabelText('播放倍速')).toBeNull();

    await fireEvent.press(view.getByLabelText('退出清屏'));
    expect(view.getByText('下一个')).toBeTruthy();
    expect(view.getByText('0.5x')).toBeTruthy();
  });

  it('镜头不存在时渲染兜底', async () => {
    routerMock.__setParams({ planId: 'p1', shotId: 'nope' });
    const view = await render(<ShootScreen />);
    expect(view.getByText('镜头或参考视频不存在')).toBeTruthy();
  });
});

describe('素材归档', () => {
  it('渲染完成度、统计与文件夹树', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<ArchiveScreen />);
    expect(view.getByText('1 / 1 个镜头已拍完')).toBeTruthy();
    expect(view.getByText('本地文件夹')).toBeTruthy();
    expect(view.getByText('01_开场 · 切菜特写')).toBeTruthy();
    expect(view.getByText('导出到电脑（zip）')).toBeTruthy();
  });
});

describe('底部三个 Tab', () => {
  it('镜头库渲染参考镜头，并有兜底空态', async () => {
    setDb(seed());
    const view = await render(<LibraryScreen />);
    expect(view.getByText('镜头库')).toBeTruthy();
    expect(view.getByText('开场 · 切菜特写')).toBeTruthy();
  });

  it('镜头库无数据时渲染空态', async () => {
    const view = await render(<LibraryScreen />);
    expect(view.getByText('还没有参考镜头')).toBeTruthy();
  });

  it('素材页渲染已拍素材与删除入口', async () => {
    setDb(seed());
    const view = await render(<MaterialsScreen />);
    expect(view.getByText('素材')).toBeTruthy();
    expect(view.getAllByText(/素材 01/).length).toBeGreaterThan(0);
    // 删除按钮必须真实存在（之前素材页没传 onDelete，点了没反应）
    expect(view.getAllByLabelText('删除素材').length).toBeGreaterThan(0);
  });

  it('素材页无数据时渲染空态', async () => {
    const view = await render(<MaterialsScreen />);
    expect(view.getByText('还没有拍过素材')).toBeTruthy();
  });

  it('我的页渲染存储统计与标签入口', async () => {
    setDb(seed());
    const view = await render(<MeScreen />);
    expect(view.getByText('我的')).toBeTruthy();
    expect(view.getByText('本地存储')).toBeTruthy();
    expect(view.getByText('标签管理')).toBeTruthy();
  });
});
