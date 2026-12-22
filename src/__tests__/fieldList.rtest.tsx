import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import PlanDetailScreen from '../../app/plan/[planId]/index';
import HomeScreen from '../../app/(tabs)/index';
import { emptyDb } from '../domain/types';
import { saveDb } from '../lib/db';
import { useStore } from '../store';

jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => {}) }));
jest.mock('../lib/mediaAvailability', () => ({ probeMedia: () => 'present' }));
jest.mock('../lib/exportMedia', () => ({
  inspectMedia: ({sizeBytes}: {sizeBytes:number}) => ({status:'present', size:sizeBytes}),
}));
jest.mock('../lib/pkMedia', () => ({ probePkMember: () => 'present', canReadPkFile: () => true }));

jest.setTimeout(20000);

const worker = 'tag-builtin-1';
const light = 'tag-builtin-5';
const getPlan = () => useStore.getState().db.plans[0]!;

beforeEach(() => {
  jest.clearAllMocks();
  (jest.requireMock('expo-router') as { __setParams(p: { planId: string }): void }).__setParams({ planId: 'p' });
  const db = emptyDb(0);
  const editOrder = ['1', '2', '3', '4'];
  db.plans.push({ id: 'p', title: '验收', editOrder, shootOrder: null, round: null, createdAt: 0, updatedAt: 0 });
  db.references.push({ id: 'r', planId: 'p', title: '原片', uri: 'file:///r', thumbUri: null, durationMs: 100, width: 1, height: 1, createdAt: 0 });
  for (const id of editOrder) {
    db.shots.push({ id, name: '镜头' + id, referenceId: 'r', planId: 'p', startMs: 0, endMs: 10, createdAt: 0,
      tagIds: id === '2' ? [worker, light] : id === '4' ? [worker] : [],
      confirmedIds: [], lastTakeNo: 0, cancelled: false, retakeRequested: false });
  }
  useStore.setState({ db, ready: true, undo: null });
});

async function setup() {
  const view = await render(<PlanDetailScreen />);
  const press = async (...labels: string[]) => {
    for (const label of labels) await fireEvent.press(view.getByLabelText(label));
  };
  return { view, press };
}

describe('PK09 首页续拍', () => {
  beforeEach(() => { jest.mocked(saveDb).mockReset().mockResolvedValue(undefined); });

  async function origin() {
    const {db, startRound, openPk, stepPk, confirmPk} = useStore.getState();
    for (const [id, shotId, takeNo] of [['a1','1',1], ['a2','1',2], ['b1','2',1]] as const) {
      db.materials.push({id, shotId, takeNo, requestId:id, uri:'file:///' + id, thumbUri:null, durationMs:800,
        reviewed:false, sizeBytes:1, availability:'present', rating:'pending', createdAt:0});
      db.shots.find(s => s.id === shotId)!.lastTakeNo = takeNo;
    }
    await startRound('p', {tagIds:[],statuses:[]}, 'shoot', '1');
    const pk = await openPk('p','1');
    const result = await stepPk(pk, {type:'promote', ready:true, top:'a1', bottom:'a2', positions:pk.positions});
    await confirmPk(result,'a2');
    const params = { planId: 'p', resumeRoundId: getPlan().round!.id, resume: '2' };
    (jest.requireMock('expo-router') as { __setParams(p: typeof params): void }).__setParams(params);
    return params;
  }

  test('连续点按首页只进入一次，同时传入轮次和目标', async () => {
    const params = await origin();
    const view = await render(<HomeScreen />);
    const hero = view.getByLabelText('继续拍摄 验收');
    await fireEvent.press(hero);
    await fireEvent.press(hero);
    expect(router.push).toHaveBeenCalledWith({pathname:'/plan/[planId]',params});
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  test.each(['跳过', '通过'])('恢复后先同步游标，%s B 到 C', async action => {
    await origin();
    useStore.setState({db: JSON.parse(JSON.stringify(useStore.getState().db))});
    const {view} = await setup();
    await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1));
    expect(getPlan().round).toMatchObject({cursor:1,anchorId:'2'});
    expect(router.push).toHaveBeenCalledWith('/plan/p/shoot/2');
    await act(async () => {
      const store = useStore.getState();
      const next = action === '跳过' ? await store.skipShot('p','2') : await store.decideTake('b1','pass','round');
      expect(next).toBe('3');
    });
    await view.rerender(<PlanDetailScreen />);
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  test.each(['轮次变更','目标变更','无下一镜','保存失败'])('%s 时停在清单', async reason => {
    await origin();
    const store = useStore.getState();
    if (reason === '轮次变更') await store.startRound('p',{tagIds:[],statuses:[]},'shoot','2');
    if (reason === '目标变更') await store.rateTake('b1','preferred');
    if (reason === '无下一镜') await store.endRound('p');
    if (reason === '保存失败') jest.mocked(saveDb).mockRejectedValueOnce(Error('disk'));
    const before = getPlan().round;
    const { view } = await setup();
    expect(view.getByText('参考镜头清单')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    expect(getPlan().round).toBe(before);
    if (reason === '保存失败') expect(useStore.getState().saveError).toBe('disk');
  });

  test('等待写盘时拦截重复请求，页面退出后不再自动跳转', async () => {
    await origin();
    let finish!: () => void;
    jest.mocked(saveDb).mockClear().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const {view,press} = await setup();
    await press('继续拍摄 · 02');
    expect(router.push).not.toHaveBeenCalled();
    expect(saveDb).toHaveBeenCalledTimes(1);
    await view.unmount();
    await act(async () => finish());
    expect(router.push).not.toHaveBeenCalled();
  });
});

test('空计划能直接加拍，首条保存后才有临时列表，移走最后一条隐藏', async () => {
  const db = useStore.getState().db;
  db.shots = [];
  db.references = [];
  getPlan().editOrder = [];
  const { view, press } = await setup();
  expect(view.queryByText(/临时加拍/)).toBeNull();
  await press('加拍', '加拍');
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/plan\/p\/extra-capture\?ticket=.+/));
  expect(getPlan().round).toBeNull();
  expect(getPlan().extras).toBeUndefined();
  const extra = { id: 'm', requestId: 'm', uri: 'file:///extras/m.mov', availability: 'present' as const, extraNo: 2,
    sizeBytes: 10, durationMs: 10, createdAt: 0, thumbUri: null };
  const refresh = async (extras: typeof extra[]) => act(async () => {
    useStore.setState({ db: { ...db, plans: [{ ...getPlan(), extras, lastExtraNo: 2 }] } });
  });
  await refresh([extra]);
  await press('临时加拍 · 1 条');
  expect(router.push).toHaveBeenCalledWith('/plan/p/extras');
  await refresh([]);
  expect(view.queryByText(/临时加拍/)).toBeNull();
});

test.each(['拍摄顺序', '成片顺序'])('%s有筛选和无匹配均可加拍，编辑和排序时隐藏', async order => {
  const { view, press } = await setup();
  await press(order, '工人出镜', '更多筛选', '自然光');
  expect(view.queryByText('镜头4')).toBeNull();
  for (const label of ['调整顺序', '批量标记']) {
    await press(label);
    expect(view.queryByLabelText('加拍')).toBeNull();
    await press('放弃');
    expect(view.getByLabelText('加拍')).toBeTruthy();
  }
  await press('镜头操作 镜头2');
  expect(view.queryByLabelText('加拍')).toBeNull();
  await press('镜头操作 镜头2', '更多筛选', '已通过');
  expect(view.getByText(/没有匹配/)).toBeTruthy();
  await press('加拍');
  expect(router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/plan\/p\/extra-capture\?ticket=.+/));
  expect(view.getByLabelText(order).props.accessibilityState.selected).toBe(true);
  expect(getPlan().round).toBeNull();
  expect(getPlan().editOrder).toEqual(['1', '2', '3', '4']);
});

test('参考区可收起，未设条件可直接从全片首镜开始', async () => {
  const { view, press } = await setup();
  expect(view.queryByText('原片')).toBeNull();
  await press('展开参考视频');
  expect(view.getByText('选择镜头')).toBeTruthy();
  await press('收起参考视频', '开始拍摄');
  await waitFor(() => expect(getPlan().round?.orderedIds).toEqual(['1', '2', '3', '4']));
  expect(router.push).toHaveBeenCalledTimes(1);
});

test('无匹配不跳组，拍摄排序只交换可见项，成片草稿放弃后恢复筛选', async () => {
  const { view, press } = await setup();
  await press('空镜');
  expect(view.getByText(/没有匹配/)).toBeTruthy();
  await press('清除筛选', '工人出镜', '调整顺序', '上移 镜头4', '保存');
  await waitFor(() => expect(getPlan().shootOrder).toEqual(['1', '4', '3', '2']));
  await press('成片顺序', '调整顺序', '上移 镜头4');
  expect(view.getByText('镜头1')).toBeTruthy();
  await press('放弃');
  expect(view.queryByText('镜头1')).toBeNull();
  expect(getPlan().editOrder).toEqual(['1', '2', '3', '4']);
  expect(router.push).not.toHaveBeenCalled();
});

test('批量增减标签保留未改动的人物和光线', async () => {
  const { view, press } = await setup();
  for (const add of [true, false]) {
    await press('批量标记');
    for (const name of ['镜头2', '镜头4']) await fireEvent.press(view.getByText(name));
    await press('网络素材');
    if (!add) await press('＋网络素材');
    await press('保存');
    await waitFor(() => expect(view.getByText('批量标记')).toBeTruthy());
    const expected = add ? ['tag-builtin-3'] : [];
    expect(useStore.getState().db.shots[1]?.tagIds).toEqual([worker, light, ...expected]);
    expect(useStore.getState().db.shots[3]?.tagIds).toEqual([worker, ...expected]);
  }
});

test('收工忽略光线，待确认预览可通过，后续单镜补拍不改变原轮', async () => {
  const db = useStore.getState().db;
  db.shots[1]!.lastTakeNo = 1;
  db.materials.push({ id: 'm', requestId: 'm', shotId: '2', uri: 'file:///m', availability: 'present', takeNo: 1,
    rating: 'pending', reviewed: false, sizeBytes: 10, durationMs: 10, createdAt: 0, thumbUri: null });
  const { view, press } = await setup();
  await press('工人出镜', '更多筛选', '自然光');
  expect(view.queryByText('镜头4')).toBeNull();
  await press('收工');
  await fireEvent.press(await view.findByText(/看候选/));
  await press('确认可用');
  expect(await view.findByText('已通过 1/2 · 全片剩 3 镜')).toBeTruthy();
  await fireEvent.press(view.getByText(/去拍摄/));
  expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ params: { planId: 'p', shotId: '4', mode: 'wrap' } }));
  expect(getPlan().round).toBeNull();
});

test('已取消镜头只可查看，零目标可恢复，原确认和原片保持不变', async () => {
  const db = useStore.getState().db;
  for (const s of db.shots) s.cancelled = s.id !== '2';
  db.shots[1]!.lastTakeNo = 1;
  db.shots[1]!.confirmedIds = ['m'];
  db.materials.push({ id: 'm', requestId: 'm', shotId: '2', uri: 'file:///m', availability: 'present', takeNo: 1,
    rating: 'backup', reviewed: false, sizeBytes: 10, durationMs: 10, createdAt: 0, thumbUri: null });
  const { view, press } = await setup();
  await press('镜头操作 镜头2', '取消拍摄');
  expect(await view.findByText('无拍摄目标')).toBeTruthy();
  await press('查看已取消', '镜头操作 镜头2');
  expect(view.queryByText('编辑标签')).toBeNull();
  expect(view.queryByText('标记补拍')).toBeNull();
  await press('恢复拍摄', '全部');
  expect(await view.findByText('查看收工检查')).toBeTruthy();
  expect(useStore.getState().db.materials[0]?.rating).toBe('backup');
  expect(useStore.getState().db.shots[1]?.confirmedIds).toEqual(['m']);
});
