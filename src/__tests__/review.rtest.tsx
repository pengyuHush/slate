import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Alert, AppState } from 'react-native';

jest.unmock('expo-router');
jest.unmock('react-native-safe-area-context');
jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => undefined) }));
jest.mock('../lib/pkMedia', () => ({probePkMember: () => 'present', canReadPkFile: () => true}));
jest.mock('expo-video', () => jest.requireActual('./fixtures/pkPlayers'));
jest.setTimeout(20000);

/* eslint-disable @typescript-eslint/no-require-imports */
const { Stack, router } = require('expo-router') as typeof import('expo-router');
const { renderRouter, act } = require('expo-router/testing-library') as typeof import('expo-router/testing-library');
const { fireEvent, waitFor } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
const { demoDb } = require('../lib/web-demo') as typeof import('../lib/web-demo');
const { useStore } = require('../store') as typeof import('../store');
const { saveDb } = require('../lib/db') as typeof import('../lib/db');
const { pkPlayers, readyPkPlayers, resetPkPlayers } = require('./fixtures/pkPlayers') as typeof import('./fixtures/pkPlayers');

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/materials': require('../../app/(tabs)/materials').default,
  'plan/[planId]/review': require('../../app/plan/[planId]/review').default,
  'plan/[planId]/shoot/[shotId]': require('../../app/plan/[planId]/shoot/[shotId]').default,
};
beforeEach(() => {
  resetPkPlayers();
  jest.mocked(saveDb).mockReset().mockResolvedValue(undefined);
  const db = demoDb();
  const first = db.materials[0]!;
  db.materials.push({ ...first, id: 'second', requestId: 'second', takeNo: 2 });
  db.shots[0]!.lastTakeNo = 2;
  db.shots[0]!.confirmedIds = [first.id, 'second'];
  useStore.setState({ db, ready: true, reviewUndo: null });
});
afterEach(() => { jest.restoreAllMocks(); });

test('筛选中复看设首选，选完仍能从普通列表和抽屉继续复看', async () => {
  for (const m of useStore.getState().db.materials) m.reviewed = true;
  const view = await renderRouter(routes, { initialUrl: '/materials' });
  await fireEvent.press(view.getByText('已通过 · 未选首选'));
  await fireEvent.press(view.getByText('复看本镜'));
  await fireEvent.press(await view.findByLabelText('首选'));
  expect(await view.findByText('已设首选 · 查看汇总')).toBeTruthy();
  await act(async () => router.back());
  expect(await view.findByText('没有待选首选的镜头')).toBeTruthy();
  await fireEvent.press(view.getByText('显示全部素材'));
  expect(view.getByText('继续复看 · 第 02 条')).toBeTruthy();
  await act(async () => router.push('/plan/demo-plan-1/shoot/demo-shot-1'));
  await fireEvent.press(await view.findByLabelText('上滑看素材'));
  await fireEvent.press(view.getByText('继续复看 · 第 02 条'));
  expect(await view.findByText(/本镜 2 \/ 2 · 第 02 条/)).toBeTruthy();
  await fireEvent.press(view.getByLabelText('返回'));
  await waitFor(() => expect(view.getByLabelText('关闭素材列表')).toBeTruthy());
});

test('无效深链回素材', async () => {
  const view = await renderRouter(routes, { initialUrl: '/plan/demo-plan-1/review?sessionId=invalid' });
  expect(await view.findByText('已通过 · 未选首选')).toBeTruthy();
});

test('全计划跳转可撤销，汇总换轮保留暂留与跳过项', async () => {
  const view = await renderRouter(routes, { initialUrl: '/materials' });
  await fireEvent.press(view.getByText('快速初筛'));
  await fireEvent.press(await view.findByLabelText('首选'));
  await fireEvent.press(await view.findByText('已设首选 · 下一镜'));
  expect(view.queryByText('已设首选 · 下一镜')).toBeNull();
  await fireEvent.press(view.getByText('撤销'));
  await fireEvent.press(await view.findByText('已设首选 · 下一镜'));
  await fireEvent.press(await view.findByLabelText('跳过'));
  expect(await view.findByText('01 镜 · 看余下 1 条')).toBeTruthy();
  const db = useStore.getState().db;
  const added = { ...db.materials[1]!, id: 'new', requestId: 'new', takeNo: 2 };
  await act(async () => useStore.setState({ db: { ...db, materials: [...db.materials, added] } }));
  await fireEvent.press(await view.findByText('初筛新增 1 条'));
  expect(await view.findByText(/本镜 2 \/ 2 · 第 02 条/)).toBeTruthy();
  await fireEvent.press(view.getByLabelText('备选'));
  expect(await view.findByText('01 镜 · 看余下 1 条')).toBeTruthy();
  expect(view.getByText('跳过 1 条 · 再看跳过项')).toBeTruthy();
  await fireEvent.press(view.getByLabelText('返回'));
  expect(await view.findByText('已通过 · 未选首选')).toBeTruthy();
});

test('写入失败后原位重试，淘汰不移除其他有效确认', async () => {
  const view = await renderRouter(routes, { initialUrl: '/materials' });
  await fireEvent.press(view.getByText('快速初筛'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(saveDb).mockRejectedValueOnce(Error('写入失败'));
  await fireEvent.press(await view.findByLabelText('淘汰'));
  await waitFor(() => expect(alert).toHaveBeenCalledWith('初筛未保存', '写入失败'));
  expect(view.getByText(/本镜 1 \/ 2 · 第 01 条/)).toBeTruthy();
  await fireEvent.press(view.getByLabelText('淘汰'));
  await waitFor(() => expect(useStore.getState().db.shots[0]!.confirmedIds).toEqual(['second']));
});

test('保存中拦截系统返回与连点，替换首选可取消', async () => {
  const view = await renderRouter(routes, { initialUrl: '/materials' });
  await fireEvent.press(view.getByText('快速初筛'));
  await view.findByLabelText('首选');
  let finish!: () => void;
  const writing = new Promise<void>(resolve => { finish = resolve; });
  jest.mocked(saveDb).mockReturnValueOnce(writing);
  await fireEvent.press(view.getByLabelText('首选'));
  await fireEvent.press(view.getByLabelText('首选'));
  await act(async () => router.back());
  expect(view.getByText(/本镜 1 \/ 2 · 第 01 条/)).toBeTruthy();
  await act(async () => finish());
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await fireEvent.press(await view.findByLabelText('首选'));
  await waitFor(() => expect(alert).toHaveBeenCalled());
  await act(async () => { alert.mock.calls[0]![2]![0]!.onPress?.(); });
  expect(view.getByText(/本镜 2 \/ 2 · 第 02 条/)).toBeTruthy();
  expect(useStore.getState().db.materials[0]!.rating).toBe('preferred');
});

test('播放失败时暂跳不评级，重试忽略过期播放器事件', async () => {
  const view = await renderRouter(routes, { initialUrl: '/materials' });
  await fireEvent.press(view.getByText('快速初筛'));
  await view.findByLabelText('备选');
  const stale = pkPlayers.at(-1)!.capture('statusChange');
  await act(async () => stale({ status: 'error' }));
  await fireEvent.press(await view.findByText('重试'));
  await act(async () => stale({ status: 'error' }));
  expect(view.queryByText('暂跳')).toBeNull();
  await act(async () => pkPlayers.at(-1)!.setStatus('error'));
  await fireEvent.press(await view.findByText('暂跳'));
  expect(await view.findByText(/本镜 2 \/ 2 · 第 02 条/)).toBeTruthy();
  const db = useStore.getState().db;
  expect(db.materials[0]).toMatchObject({ reviewed: false, rating: 'backup' });
  expect(db.plans[0]!.reviews?.plan?.deferred[0]?.reason).toBe('unreadable');
});

async function openReview(mode: 'plan' | 'shot' | 'replay' = 'plan', winner?: 'first' | 'third') {
  const store = useStore.getState();
  const {db} = store;
  const first = db.materials[0]!;
  const second = db.materials[2]!;
  first.takeNo = 8;
  second.takeNo = 9;
  second.uri = 'file:///second.mov';
  db.materials.push({...second, id:'third', requestId:'third', takeNo:10, uri:'file:///third.mov'});
  db.shots[0]!.lastTakeNo = 10;
  if (mode === 'replay') for (const m of db.materials) m.reviewed = true;
  if (winner) await store.rateTake(winner === 'first' ? first.id : winner, 'preferred');
  const id = await store.openReview('demo-plan-1', mode === 'plan' ? null : first.shotId, mode === 'replay' ? 'replay' : 'unseen');
  const view = await renderRouter(routes, { initialUrl: '/plan/demo-plan-1/review?sessionId=' + id });
  await view.findByText(/第 08 条 · /);
  const original = pkPlayers.at(-1)!;
  await act(async () => { original.ready(8); original.tick(3.2); });
  const session = () => {
    const reviews = useStore.getState().db.plans[0]!.reviews!;
    return (reviews.plan ?? reviews.shots?.[0])!;
  };
  return {view, original, session};
}

type ReviewView = Awaited<ReturnType<typeof openReview>>['view'];
async function swipe(view: ReviewView, dx: number, dy: number) {
  const stage = view.getByLabelText('初筛画面');
  // fireEvent probes onStartShouldSetResponder without the touch event PanResponder requires.
  await act(async () => stage.props.onLayout({nativeEvent:{layout:{width:320,height:450}}}));
  const event = (x: number, y: number, t:number) => ({
    nativeEvent:{ locationX:150,locationY:200,touches:[{}] },
    touchHistory:{ numberActiveTouches:1, indexOfSingleActiveTouch:0, mostRecentTimeStamp:t,
      touchBank:[{touchActive:true,currentTimeStamp:t,previousPageX:150,previousPageY:200,currentPageX:x,currentPageY:y}] },
  });
  await act(async () => {
    const handlers = view.getByLabelText('初筛画面').props;
    const start = event(150,200,1);
    expect(handlers.onStartShouldSetResponder(start)).toBe(true);
    handlers.onResponderGrant(start);
    handlers.onResponderMove(event(150+dx,200+dy,2));
    handlers.onResponderRelease(event(150+dx,200+dy,3));
  });
}

async function startPk(view: ReviewView) {
  await fireEvent.press(view.getByLabelText('同镜 PK'));
  await view.findByText('提前结束');
  await readyPkPlayers();
}

async function confirmTop(view: ReviewView, take: string) {
  await fireEvent.press(view.getByText('提前结束'));
  await readyPkPlayers();
  await fireEvent.press(await view.findByText('确认第 ' + take + ' 条为首选'));
  await view.findByText('第 ' + take + ' 条已设为首选');
  const restored = pkPlayers.at(-1)!;
  expect(restored.playing).toBe(false);
  await act(async () => restored.ready(8));
  await waitFor(() => expect(view.getByRole('button',{name:'备选',disabled:false})).toBeTruthy());
  return restored;
}

describe('PK02 初筛选片', () => {
  test('08 胜出后先回暂停的 3.2 秒，主动保留只前进一次，撤销不撤 PK', async () => {
    const {view, original, session} = await openReview();
    const before = JSON.stringify(session());
    await fireEvent.press(view.getByLabelText('暂停播放'));
    await startPk(view);
    expect(original).toMatchObject({muted:true,playing:false,released:true});
    expect(view.queryByLabelText('淘汰')).toBeNull();
    expect(pkPlayers.filter(p=>!p.released).map(p=>p.currentTime)).toEqual([0,0]);
    const restored = await confirmTop(view, '08');
    expect(restored).toMatchObject({playing:false,currentTime:3.2});
    expect(JSON.stringify(session())).toBe(before);
    expect(useStore.getState().db.materials[0]).toMatchObject({reviewed:false,rating:'preferred'});
    await fireEvent.press(view.getByLabelText('保留首选并继续'));
    expect(await view.findByText(/第 09 条 · /)).toBeTruthy();
    expect(session().step).toBe(1);
    await fireEvent.press(view.getByText('撤销'));
    expect(await view.findByLabelText('保留首选并继续')).toBeTruthy();
    expect(useStore.getState().db.materials[0]).toMatchObject({reviewed:false,rating:'preferred'});
  });

  test('有效首选上滑与按钮一致，不重新换星', async () => {
    const {view, session} = await openReview('plan','first');
    expect(view.getByLabelText('保留首选并继续')).toBeTruthy();
    await swipe(view,0,-100);
    expect(session()).toMatchObject({step:1,shortcutShotId:'demo-shot-1'});
    expect(session().queue[0]).toBe('second');
    expect(useStore.getState().db.materials[0]).toMatchObject({reviewed:true,rating:'preferred'});
  });

  test.each(['备选','淘汰'])('%s 按钮可取消，横滑也需确认', async name => {
    const {view, session} = await openReview('plan','first');
    const alerts = jest.spyOn(Alert,'alert').mockImplementation(() => {});
    await fireEvent.press(view.getByLabelText(name));
    await waitFor(() => expect(alerts).toHaveBeenCalledTimes(1));
    expect(alerts.mock.calls[0]![1]).toContain('交付');
    await act(async () => { alerts.mock.calls[0]![2]![0]!.onPress?.(); });
    expect(session().step).toBe(0);
    await swipe(view,name === '备选' ? 100 : -100,0);
    await waitFor(() => expect(alerts).toHaveBeenCalledTimes(2));
    await act(async () => { alerts.mock.calls[1]![2]![1]!.onPress?.(); });
    expect(session().queue[0]).toBe('second');
    expect(useStore.getState().db.materials[0]).toMatchObject({reviewed:true,rating:name === '备选' ? 'backup' : 'rejected'});
  });

  test.each(['plan','shot'] as const)('10 胜出，08 处理后 09 的快捷跳转写失败可重试，%s', async mode => {
    const {view,session} = await openReview(mode,'third');
    await startPk(view);
    const restored = await confirmTop(view,'10');
    expect(restored).toMatchObject({currentTime:3.2,playing:true});
    await fireEvent.press(view.getByLabelText(mode === 'plan' ? '备选' : '跳过'));
    expect(session().queue[0]).toBe('second');
    const shortcut = mode === 'plan' ? '下一镜' : '查看汇总';
    const alerts = jest.spyOn(Alert,'alert').mockImplementation(() => {});
    jest.mocked(saveDb).mockRejectedValueOnce(Error('disk'));
    await fireEvent.press(view.getByText(shortcut));
    await waitFor(() => expect(alerts).toHaveBeenCalledWith('初筛未保存','disk'));
    expect(session().queue[0]).toBe('second');
    await fireEvent.press(view.getByText(shortcut));
    expect(session().deferred.filter(d=>d.reason==='later').map(d=>d.id)).toEqual(['second','third']);
    expect(session().queue).toEqual(mode === 'plan' ? ['demo-material-2'] : []);
    expect(view.queryByText(shortcut)).toBeNull();
    await fireEvent.press(view.getByText('撤销'));
    expect(view.queryByText(shortcut)).toBeNull();
  });
});

describe('PK07 初筛播放器交接', () => {
  test('PK01 在初筛暂离，从拍摄抽屉续比并确认后回到抽屉，初筛仍是原队首',async()=>{
    const {view,session}=await openReview();
    const before=JSON.stringify(session());
    await startPk(view);
    await fireEvent.press(view.getByText('改选下方'));
    await view.findByLabelText('上方第 09 条播放',{}, {timeout:3000});
    await readyPkPlayers();
    await fireEvent.press(view.getByLabelText('返回初筛'));
    await view.findByLabelText('继续 PK');
    await act(async()=>router.push('/plan/demo-plan-1/shoot/demo-shot-1'));
    await fireEvent.press(await view.findByLabelText('上滑看素材'));
    await fireEvent.press(await view.findByLabelText('继续 PK'));
    await view.findByLabelText('返回素材抽屉');
    await readyPkPlayers();
    expect(view.getByLabelText('上方第 09 条播放')).toBeTruthy();
    await fireEvent.press(view.getByText('提前结束'));
    await fireEvent.press(await view.findByText('确认第 09 条为首选'));
    await waitFor(()=>expect(view.queryByText('PK 台')).toBeNull());
    expect(view.getByLabelText('关闭素材列表')).toBeTruthy();
    await act(async()=>router.back());
    await view.findByText(/第 08 条 · /);
    expect(useStore.getState().db.materials.find(m=>m.id==='second')!.rating).toBe('preferred');
    expect(JSON.stringify(session())).toBe(before);
  });
  test('回位超时后可重试或暂跳，迟到的就绪事件不恢复播放', async () => {
    const {view} = await openReview();
    await startPk(view);
    jest.useFakeTimers();
    try {
      await fireEvent.press(view.getByLabelText('返回初筛'));
      const restored = pkPlayers.at(-1)!;
      await act(async () => { jest.advanceTimersByTime(11000); });
      expect(view.queryByText('重试')).toBeTruthy();
      await act(async () => restored.ready(8));
      expect(restored.playing).toBe(false);
      expect(view.getByText('暂跳')).toBeTruthy();
    } finally { jest.useRealTimers(); }
  });

  test('播放器已就绪但原位定位仍在途时不出声，位置到达后才恢复播放', async () => {
    const {view} = await openReview();
    await startPk(view);
    await fireEvent.press(view.getByLabelText('返回初筛'));
    const restored = pkPlayers.at(-1)!;
    let position = 0;
    let requested = 0;
    Object.defineProperty(restored,'currentTime',{
      get: () => position,
      set: (seconds: number) => { requested = seconds; },
    });
    await act(async () => restored.ready(8));
    expect(requested).toBe(3.2);
    expect(restored).toMatchObject({playing:false, muted:true});
    await act(async () => {
      position = requested;
      restored.capture('timeUpdate')({currentTime:position});
    });
    expect(restored).toMatchObject({playing:true, muted:false});
  });

  test('复看退出后先定位再恢复播放，中断后只定位，保留复看进度', async () => {
    const listener = jest.spyOn(AppState,'addEventListener');
    const {view, session} = await openReview('replay');
    await startPk(view);
    await fireEvent.press(view.getByLabelText('返回复看'));
    const restored = pkPlayers.at(-1)!;
    expect(restored.playing).toBe(false);
    await act(async () => restored.ready(8));
    expect(restored).toMatchObject({currentTime:3.2,playing:true});
    await fireEvent.press(view.getByLabelText('继续 PK'));
    await view.findByLabelText('返回复看');
    for (const state of ['background','active'] as const) {
      await act(async () => {
        for (const [event, send] of listener.mock.calls) if (event === 'change') send(state);
      });
    }
    await fireEvent.press(view.getByLabelText('返回复看'));
    const paused = pkPlayers.at(-1)!;
    await act(async () => paused.ready(8));
    expect(paused).toMatchObject({currentTime:3.2,playing:false});
    expect(session().step).toBe(0);
  });

  test('队首变化后不用旧片的位置或播放意图', async () => {
    const {view,session} = await openReview();
    await startPk(view);
    await act(async () => useStore.getState().reviewStep(session().id,0,'demo-material-1','skip'));
    await fireEvent.press(view.getByLabelText('返回初筛'));
    const next = pkPlayers.at(-1)!;
    await act(async () => next.ready(8));
    expect(next).toMatchObject({uri:'file:///second.mov',currentTime:0,playing:false});
    expect(session().queue[0]).toBe('second');
  });

  test('初筛期间失效的原片退出后提示暂跳，不自动播放或评级', async () => {
    const {view,session} = await openReview();
    await startPk(view);
    await act(async () => useStore.getState().setAvailability('demo-material-1','missing'));
    await fireEvent.press(view.getByLabelText('返回初筛'));
    expect(await view.findByText('无法播放这条素材')).toBeTruthy();
    expect(pkPlayers.some(p=>!p.released && p.playing)).toBe(false);
    await fireEvent.press(view.getByText('暂跳'));
    expect(session().deferred).toEqual([{id:'demo-material-1',reason:'unreadable'}]);
  });
});
