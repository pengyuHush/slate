/**
 * 主屏渲染冒烟测试（jest-expo + @testing-library/react-native）。
 * 目的是在真机之前发现「渲染就崩」的问题：hooks 顺序、空数据、缺字段、条件渲染分支。
 * 不验证像素与交互手势，那些属于真机 Self Test。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { File } from 'expo-file-system';
import { extraTake } from '../domain/__tests__/fixtures/extra';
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
import * as imports from '../lib/captureImport';
import * as captureApi from '../lib/capture';
import * as shotAnalysis from '../lib/shotAnalysis';
import { Alert, Platform } from 'react-native';

jest.mock('../lib/video', () => {
  const actual = jest.requireActual('../lib/video') as typeof import('../lib/video');
  return {
    ...actual,
    pickVideoFromLibrary: jest.fn(async () => null),
  };
});

type RouterMock = { useFocusEffect: (effect: () => void) => void; __setParams: (next: Record<string, string>) => void };
const routerMock = jest.requireMock('expo-router') as RouterMock;

function seed(): Db {
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: '厨房快手菜 · 第 3 期', episode: '第 3 期', createdAt: 0, updatedAt: 0, editOrder:['s1'],shootOrder:null,round:null });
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
    name: '开场 · 切菜特写',tagIds:['tag-builtin-1'],cancelled:false,retakeRequested:false,confirmedIds:['m1'],lastTakeNo:1,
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
    takeNo:1,requestId:'req',reviewed:false,rating:'backup',availability:'present',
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

  it('只有加拍的计划显示条数，但不生成继续拍摄目标',async()=>{
    const db = emptyDb(0);
    db.plans.push({ ...seed().plans[0]!, editOrder:[], extras:[extraTake(1,'p1')], lastExtraNo:1 });
    setDb(db);
    const view = await render(<HomeScreen />);
    expect(view.getByText('临时加拍 · 1 条')).toBeTruthy();
    expect(view.queryByLabelText(/继续拍摄/)).toBeNull();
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
    db.plans[0].editOrder.push('s2');
    db.shots.push({
      id: 's2',
      planId: 'p1',
      name: '未拍镜头',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0,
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
    db.plans[0].editOrder.push('s2');
    db.shots.push({
      id: 's2',
      planId: 'p1',
      name: '未拍镜头',tagIds:[],cancelled:false,retakeRequested:false,confirmedIds:[],lastTakeNo:0,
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
    if(view.queryByLabelText('展开参考视频')) await fireEvent.press(view.getByLabelText('展开参考视频'));
    expect(view.getByText('厨房快手菜 · 第 3 期')).toBeTruthy();
    expect(view.getByText('抖音原视频')).toBeTruthy();
    expect(view.getByText('参考镜头清单')).toBeTruthy();
    expect(view.getByText('开场 · 切菜特写')).toBeTruthy();
    expect(view.getByText('查看收工检查')).toBeTruthy();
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
    if(view.queryByLabelText('展开参考视频')) await fireEvent.press(view.getByLabelText('展开参考视频'));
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
    if(view.queryByLabelText('展开参考视频')) await fireEvent.press(view.getByLabelText('展开参考视频'));
    await fireEvent.press(view.getByLabelText('修改视频名称 抖音原视频'));
    const input = await view.findByDisplayValue('抖音原视频');
    await fireEvent.changeText(input, '厨房原片');
    expect(view.getByDisplayValue('厨房原片')).toBeTruthy();
    await fireEvent.press(view.getByLabelText('保存'));
    expect(await view.findByLabelText('修改视频名称 厨房原片')).toBeTruthy();
  });

  it('在计划清单改名同步来源镜头，保留已有素材', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1' });
    const view = await render(<PlanDetailScreen />);
    if(view.queryByLabelText('展开参考视频')) await fireEvent.press(view.getByLabelText('展开参考视频'));
    await fireEvent.press(view.getByLabelText('镜头操作 开场 · 切菜特写'));
    await fireEvent.press(view.getByLabelText('修改镜头名称 开场 · 切菜特写'));
    await fireEvent.changeText(view.getByPlaceholderText('参考镜头名称'), '切菜近景');
    await fireEvent.press(view.getByLabelText('保存'));
    const { clips, shots, materials } = useStore.getState().db;
    expect(clips[0].name).toBe('切菜近景');
    expect(shots[0].name).toBe('切菜近景');
    expect(materials[0].shotId).toBe(shots[0].id);
  });

  it('计划不存在时渲染兜底，不崩', async () => {
    routerMock.__setParams({ planId: 'nope' });
    const view = await render(<PlanDetailScreen />);
    if(view.queryByLabelText('展开参考视频')) await fireEvent.press(view.getByLabelText('展开参考视频'));
    expect(view.getByText('计划不存在')).toBeTruthy();
  });
});

/** 设入点 → 移一帧 → 设出点 → 保存，打开新建镜头的命名卡 */
async function openCreateSheet(view: Awaited<ReturnType<typeof render>>) {
  await fireEvent.press(view.getByText('设为入点'));
  await fireEvent.press(view.getByLabelText('下一帧'));
  await fireEvent.press(view.getByText('设为出点'));
  expect(view.getByText('停止循环')).toBeTruthy();
  await fireEvent.press(view.getByText('确认选区'));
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

  it('按实际时间戳逐帧移动，选择候选预览后批量保存并去重', async () => {
    const analysis = jest.spyOn(shotAnalysis, 'analyze')
      .mockResolvedValue({ frames: [0, 17, 33, 50, 67, 84, 84000], cuts: [17, 67] });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      setDb(seed());
      routerMock.__setParams({ planId: 'p1', refId: 'r1' });
      const view = await render(<ReferenceScreen />);
      await fireEvent.press(await view.findByText('选中 1/3'));
      expect(view.getByText('已选 00:00.017')).toBeTruthy();
      await fireEvent.press(view.getByText('下一镜头 ›'));
      await fireEvent.press(view.getByText('入点 00:00.017'));
      await fireEvent.press(view.getByText('+1帧'));
      expect(view.getByText('入点 00:00.033')).toBeTruthy();
      await fireEvent.press(view.getByLabelText('第4帧'));
      expect(view.getByText('入点 00:00.050')).toBeTruthy();
      await fireEvent.press(view.getByText('批量提取'));
      await fireEvent.press(view.getByText('全选'));
      await fireEvent.press(view.getByText('加入参考镜头清单（3）'));
      await waitFor(() => expect(useStore.getState().db.clips).toHaveLength(4));
      expect(useStore.getState().db.shots).toHaveLength(4);
      expect(useStore.getState().db.shots.slice(1).map((shot) => shot.startMs)).toEqual([0, 17, 67]);
      await fireEvent.press(view.getByText('批量提取'));
      expect(view.getAllByText('已加入')).toHaveLength(3);
    } finally {
      analysis.mockRestore();
      alert.mockRestore();
    }
  });

  it('300 个候选只挂载附近卡片，点按切换播放和暂停，不影响选择或原片位置', async () => {
    const analysis = jest.spyOn(shotAnalysis, 'analyze').mockResolvedValue({
      frames: Array.from({ length: 301 }, (_, i) => i * 280),
      cuts: Array.from({ length: 299 }, (_, i) => (i + 1) * 280),
    });
    try {
      setDb(seed());
      routerMock.__setParams({ planId: 'p1', refId: 'r1' });
      const view = await render(<ReferenceScreen />);
      await fireEvent.press(await view.findByText('批量提取'));
      expect(view.getByText('候选镜头 · 300')).toBeTruthy();
      expect(view.getAllByLabelText(/^预览镜头 /).length).toBeLessThan(20);
      const video = jest.requireMock('expo-video') as {
        createVideoPlayer: () => { currentTime: number; play: jest.Mock;
          addListener: { mock: { calls: [string, (event: { currentTime: number }) => void][] } } };
      };
      const player = video.createVideoPlayer();
      const tick = player.addListener.mock.calls.filter(([name]) => name === 'timeUpdate').pop()![1];
      await fireEvent.press(view.getByLabelText('预览镜头 2'));
      expect(player.currentTime).toBe(0.28);
      expect(player.play).toHaveBeenCalled();
      player.currentTime = 0.4;
      await fireEvent.press(view.getByLabelText('暂停镜头 2'));
      await act(() => tick({ currentTime: 0.56 }));
      expect(player.currentTime).toBe(0.4);
      await fireEvent.press(view.getByLabelText('预览镜头 2'));
      expect(player.currentTime).toBe(0.4);
      await act(() => tick({ currentTime: 0.56 }));
      expect(player.currentTime).toBe(0.28);
      await fireEvent.press(view.getByLabelText('选择候选镜头 2'));
      await fireEvent.press(view.getByLabelText('预览镜头 3'));
      expect(view.getAllByLabelText(/^暂停镜头 /)).toHaveLength(1);
      await fireEvent(view.getByLabelText('暂停镜头 3'), 'viewableItemsChanged', {
        viewableItems: [{ index: 8 }, { index: 9 }], changed: [],
      });
      expect(view.queryByLabelText('暂停镜头 3')).toBeNull();
      expect(view.getByText('加入参考镜头清单（1）')).toBeTruthy();
      await fireEvent.press(view.getByText('取消'));
      expect(player.currentTime).toBe(0);
      expect(view.queryByText('候选镜头 · 300')).toBeNull();
      await fireEvent.press(view.getByText('批量提取'));
      await fireEvent.press(view.getByLabelText('微调镜头 2'));
      expect(view.getByText('入点 00:00.280')).toBeTruthy();
      expect(view.getByText('出点 00:00.560')).toBeTruthy();
    } finally {
      analysis.mockRestore();
    }
  });

  it('全局拖动定位后，局部胶片移动 54 个布局单位选出 300ms', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);
    const timeline = view.getByLabelText('全局时间轴');
    const local = view.getByLabelText('胶片条');
    const layout = { nativeEvent: { layout: { width: 360 } } };
    await fireEvent(timeline, 'layout', layout);
    await fireEvent(local, 'layout', layout);
    await fireEvent(timeline, 'responderGrant', { nativeEvent: { locationX: 30 } });
    await fireEvent(timeline, 'responderMove', { nativeEvent: { locationX: 90 } });
    await fireEvent.press(view.getByText('设为入点'));
    await fireEvent(local, 'responderGrant', { nativeEvent: { pageX: 200, locationX: 180 } });
    await fireEvent(local, 'responderMove', { nativeEvent: { pageX: 146, touches: [{}] } });
    await fireEvent(local, 'responderRelease');
    await fireEvent.press(view.getByText('设为出点'));
    expect(view.getByText('入点 00:21.000')).toBeTruthy();
    expect(view.getByText('出点 00:21.300')).toBeTruthy();
    expect(view.getByText('已选 00:00.300')).toBeTruthy();
  });

  it('短镜头循环、单边微调、退出命名再保存', async () => {
    setDb(seed());
    routerMock.__setParams({ planId: 'p1', refId: 'r1' });
    const view = await render(<ReferenceScreen />);
    const tap = (label: string) => fireEvent.press(view.getByText(label));
    await tap('0.25×');
    await tap('设为入点');
    await tap('+5帧');
    await tap('+5帧');
    await tap('设为出点');
    expect(view.getByText('已选 00:00.330')).toBeTruthy();
    expect(view.queryByText('命名这个镜头')).toBeNull();
    await tap('入点 00:00.000');
    await tap('+1帧');
    await tap('出点 00:00.330');
    await tap('−1帧');
    expect(view.getByText('已选 00:00.264')).toBeTruthy();
    await tap('循环预览');
    const video = jest.requireMock('expo-video') as {
      createVideoPlayer: () => {
        playbackRate: number;
        currentTime: number;
        addListener: { mock: { calls: [string, (event: { currentTime: number }) => void][] } };
      };
    };
    const player = video.createVideoPlayer();
    expect(player.playbackRate).toBe(0.25);
    const tick = player.addListener.mock.calls.filter(([event]) => event === 'timeUpdate').pop()![1];
    await act(() => tick({ currentTime: 0.297 }));
    expect(player.currentTime).toBe(0.033);
    await tap('停止循环');
    player.currentTime = 0.32;
    await act(() => tick({ currentTime: 0.32 }));
    expect(player.currentTime).toBe(0.32);
    await tap('确认选区');
    await fireEvent.press(view.getByLabelText('关闭命名卡'));
    await tap('出点 00:00.297');
    await tap('+1帧');
    await tap('确认选区');
    await tap('保存镜头');
    await waitFor(() => expect(useStore.getState().db.clips).toContainEqual(
      expect.objectContaining({ startMs: 33, endMs: 330 }),
    ));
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
    const added = useStore.getState().db.shots.find((shot) => shot.id !== 's1');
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
  it.each(['新增原片', '取消'])('iOS 拍摄返回仅在本镜头新增素材时回放：%s', async (mode) => {
    const os = Platform.OS;
    const focus = jest.spyOn(routerMock, 'useFocusEffect');
    try {
      Platform.OS = 'ios';
      const db = seed();
      setDb(db);
      routerMock.__setParams({ planId: 'p1', shotId: 's1' });
      const view = await render(<ShootScreen />);
      await fireEvent.press(view.getByText('去拍摄'));
      await act(async () => {
        if (mode === '新增原片') {
          jest.spyOn(imports,'consumeRecording').mockReturnValue('new');
          const fresh = { ...db.materials[0], takeNo:2,id: 'new', shotId: 's1', createdAt: Date.now() };
          setDb({ ...db, materials: [fresh, ...db.materials] });
        }
        for (const [onFocus] of focus.mock.calls) onFocus();
      });
      if (mode==='新增原片') expect(view.getByText('再保一条')).toBeTruthy();
      else expect(view.queryByText('再保一条')).toBeNull();
    } finally {
      focus.mockRestore();
      jest.restoreAllMocks();
      Platform.OS = os;
    }
  });

  it.each(['成功','取消'])('Android 录制%s后只回放成功入库的原片', async mode=>{
    const os=Platform.OS;
    try {
      Platform.OS='android';
      setDb(seed());
      routerMock.__setParams({planId:'p1',shotId:'s1'});
      const video={uri:'file:///cache/capture/test.mp4',fileName:'test.mp4',fileSize:123,durationMs:1000,width:720,height:1280,codec:'h264' as const};
      jest.spyOn(captureApi,'recordWithSystemCamera').mockResolvedValue(mode==='取消'?null:video);
      const add=jest.spyOn(imports,'importVideo').mockResolvedValue('m1');
      const view=await render(<ShootScreen/>);
      await fireEvent.press(view.getByText('去拍摄'));
      if(mode==='取消'){
        expect(add).not.toHaveBeenCalled();
        expect(view.queryByText('再保一条')).toBeNull();
      }else{
        expect(add).toHaveBeenCalledWith(expect.objectContaining({shotId:'s1',planId:'p1',source:'camera',video}));
        expect(view.getByText('再保一条')).toBeTruthy();
      }
    }finally{Platform.OS=os;jest.restoreAllMocks();}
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
    expect(view.getByText('跳过')).toBeTruthy();
    expect(view.getByText('清屏')).toBeTruthy();
    expect(view.getByLabelText('播放倍速')).toBeTruthy();
    expect(view.getByText('1x')).toBeTruthy();
    expect(view.queryByText(/第 01 条/)).toBeNull();

    await fireEvent.press(view.getByLabelText('上滑看素材'));
    expect(view.getByText(/第 01 条/)).toBeTruthy();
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
    expect(view.getByText('跳过')).toBeTruthy();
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
    const info = jest.spyOn(File.prototype,'info').mockReturnValue({exists:true,size:1024,uri:'file:///docs/m1.mp4'});
    const view = await render(<ArchiveScreen />);
    try {
      expect(await view.findByText('本地文件夹')).toBeTruthy();
      expect(view.getByText('1 / 1 个镜头已通过')).toBeTruthy();
    } finally {
      info.mockRestore();
    }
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

  it('镜头库打开选区、暂停、继续、关闭，并支持改名', async () => {
    setDb(seed());
    const view = await render(<LibraryScreen />);
    await fireEvent.press(view.getByText('开场 · 切菜特写'));
    const video = jest.requireMock('expo-video') as {
      createVideoPlayer: () => { currentTime: number;
        addListener: { mock: { calls: [string, (event: { currentTime: number }) => void][] } } };
    };
    const player = video.createVideoPlayer();
    expect(player.currentTime).toBe(12);
    const tick = player.addListener.mock.calls.filter(([name]) => name === 'timeUpdate').pop()![1];
    player.currentTime = 20;
    await act(() => tick({ currentTime: 20 }));
    expect(player.currentTime).toBe(12);
    await fireEvent.press(view.getByLabelText('暂停预览'));
    await fireEvent.press(view.getByLabelText('继续预览'));
    await fireEvent.press(view.getByLabelText('关闭预览'));
    expect(view.queryByLabelText('暂停预览')).toBeNull();
    await fireEvent.press(view.getByText('改名'));
    await fireEvent.changeText(view.getByPlaceholderText('参考镜头名称'), '开场新名字');
    await fireEvent.press(view.getByLabelText('保存'));
    expect(useStore.getState().db.shots[0].name).toBe('开场新名字');
  });

  it('镜头库无数据时渲染空态', async () => {
    const view = await render(<LibraryScreen />);
    expect(view.getByText('还没有参考镜头')).toBeTruthy();
  });

  it('素材页渲染已拍素材与删除入口', async () => {
    setDb(seed());
    const view = await render(<MaterialsScreen />);
    expect(view.getByText('素材')).toBeTruthy();
    expect(view.getAllByText(/第 01 条/).length).toBeGreaterThan(0);
    await fireEvent.press(view.getByText('第 01 条'));
    await fireEvent.press(view.getByLabelText('暂停预览'));
    await fireEvent.press(view.getByLabelText('继续预览'));
    await fireEvent.press(view.getByLabelText('关闭预览'));
    expect(view.queryByLabelText('暂停预览')).toBeNull();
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
