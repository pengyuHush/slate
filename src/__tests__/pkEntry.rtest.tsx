import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { router } from 'expo-router';
import Materials from '../../app/(tabs)/materials';
import Shoot from '../../app/plan/[planId]/shoot/[shotId]';
import { demoDb } from '../lib/web-demo';
import { saveDb } from '../lib/db';
import { pickVideosFromLibrary } from '../lib/video';
import * as capture from '../lib/capture';
import { useStore } from '../store';
import { pkPlayers, readyPkPlayers, resetPkPlayers } from './fixtures/pkPlayers';

jest.setTimeout(20000);
jest.mock('expo-video', () => jest.requireActual('./fixtures/pkPlayers'));
jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => {}) }));
jest.mock('../lib/video', () => ({pickVideosFromLibrary:jest.fn(async()=>[])}));
jest.mock('../lib/pkMedia', () => ({ probePkMember: () => 'present', canReadPkFile: () => true }));

function prepare() {
  const db = demoDb(0);
  const first = db.materials[0]!;
  first.reviewed = true;
  first.rating = 'preferred';
  first.availability = 'present';
  db.materials.push({...first, id:'b', requestId:'b', takeNo:2, rating:'backup', uri:'file:///b.mp4'});
  db.shots[0]!.lastTakeNo = 2;
  db.shots[0]!.confirmedIds = [first.id];
  useStore.setState({db,ready:true,undo:null,reviewUndo:null});
  (jest.requireMock('expo-router') as { __setParams(p:Record<string,string>):void }).__setParams({
    planId:db.plans[0]!.id, shotId:first.shotId,
  });
}
beforeEach(() => { jest.clearAllMocks(); resetPkPlayers(); prepare(); });
afterEach(() => { jest.restoreAllMocks(); });

test('PK01 只有全筛镜头的 2 条可用原片也能直接进，取消镜头不可用',async()=>{
  const view = await render(<Materials />);
  expect(view.getAllByText('同镜 PK')).toHaveLength(1);
  await act(async()=>useStore.getState().setCancelled('demo-shot-1',true));
  expect(view.queryByText('同镜 PK')).toBeNull();
});

test('PK01 评级、预览、初筛占用时不能同时开启 PK',async()=>{
  const view = await render(<Materials />);
  const entry = view.getByText('同镜 PK');
  await act(async()=>{
    await fireEvent.press(view.getByLabelText(/^第 02 条，/));
    await fireEvent.press(entry);
  });
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
  await fireEvent.press(view.getByLabelText('关闭预览'));
  const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
  await act(async()=>{
    await fireEvent.press(view.getAllByLabelText('删除素材')[0]);
    await fireEvent.press(entry);
  });
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
  await act(async()=>alert.mock.calls[0]?.[2]?.find(b=>b.style==='cancel')?.onPress?.());
  await act(async()=>{
    await fireEvent.press(view.getByLabelText('第 02 条评级'));
    await fireEvent.press(entry);
  });
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
  await fireEvent.press(view.getByText('取消'));
  await act(async()=>{
    await fireEvent.press(view.getByText('快速初筛'));
    await fireEvent.press(entry);
  });
  expect(router.push).toHaveBeenCalledTimes(1);
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
});

test('PK01 抽屉导入和 PK 同帧只接受先到的操作，PK 期间回放与删除也被拦住',async()=>{
  const v=await render(<Shoot/>);
  await fireEvent.press(v.getByLabelText('上滑看素材'));
  const pk=v.getByText('同镜 PK');
  const album=v.getByLabelText('从相册中选取');
  let finish!:()=>void;
  jest.mocked(pickVideosFromLibrary).mockReturnValueOnce(new Promise(resolve=>{finish=()=>resolve([]);}));
  await act(async()=>{
    await fireEvent.press(album);
    await fireEvent.press(pk);
  });
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
  await act(async()=>finish());
  const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
  const camera=jest.spyOn(capture,'recordWithSystemCamera').mockResolvedValue(null);
  const buttons=[album,v.getByLabelText('去拍摄'),v.getByLabelText(/^第 02 条，/),v.getAllByLabelText('删除素材')[0],
    v.getByLabelText('第 02 条评级'),v.getByText('只筛本镜')];
  await act(async()=>{
    await fireEvent.press(pk);
    for (const button of buttons) await fireEvent.press(button);
  });
  await v.findByText('PK 台');
  expect(pickVideosFromLibrary).toHaveBeenCalledTimes(1);
  expect(camera).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
  await fireEvent.press(v.getByLabelText('返回素材抽屉'));
  await fireEvent.press(await v.findByText('继续 PK'));
  await v.findByText('PK 台');
});

test('PK01 先点抽屉回放，PK 不抢占，关回放仍能进入',async()=>{
  const v=await render(<Shoot/>);
  await fireEvent.press(v.getByLabelText('上滑看素材'));
  const pk=v.getByText('同镜 PK');
  await act(async()=>{
    await fireEvent.press(v.getByLabelText(/^第 02 条，/));
    await fireEvent.press(pk);
  });
  expect(useStore.getState().db.shots[0]!.pk).toBeUndefined();
  expect(v.getByText('确认可用')).toBeTruthy();
  await fireEvent.press(v.getByLabelText('关闭'));
  await fireEvent.press(await v.findByText('同镜 PK'));
  await v.findByText('PK 台');
});

test('PK04 暂存未完成时判断等待最新位置，系统返回先收起放大再离开',async()=>{
  const view=await render(<Materials/>);
  await fireEvent.press(view.getByText('同镜 PK'));
  await view.findByText('PK 台');
  await readyPkPlayers();
  const back=()=>fireEvent(view.getByTestId('pk-modal'),'requestClose');
  await fireEvent.press(view.getByLabelText('上方第 01 条放大'));
  await back();
  await view.findByText('保留上方');
  const [a,b]=pkPlayers;
  let finish!:()=>void;
  jest.mocked(saveDb).mockReturnValueOnce(new Promise(resolve=>{finish=()=>resolve();}));
  a.currentTime=2;
  await fireEvent.press(view.getByLabelText('上方第 01 条静音'));
  b.currentTime=9;
  await fireEvent.press(view.getByText('改选下方'));
  const pk=()=>useStore.getState().db.shots[0]!.pk;
  expect(pk()).toMatchObject({turns:[]});
  await act(async()=>finish());
  await view.findByText('确认第 02 条为首选',{}, {timeout:3000});
  expect(pk()).toMatchObject({muted:true,turns:[{topPosition:{ms:2000},bottomPosition:{ms:9000}}]});
  await back();
  await waitFor(()=>expect(view.queryByText('PK 台')).toBeNull());
  expect(pk()).toMatchObject({mode:'result'});
  expect(pkPlayers.every(p=>p.released)).toBe(true);
});

test('PK09 抽屉能直接续比，暂离后仍开着，不触发拍摄导航',async()=>{
  await useStore.getState().openPk('demo-plan-1','demo-shot-1');
  const view = await render(<Shoot />);
  await fireEvent.press(view.getByLabelText('上滑看素材'));
  const reference=pkPlayers[0];
  reference.currentTime=3.2;
  await fireEvent.press(view.getByText('继续 PK'));
  await fireEvent.press(await view.findByLabelText('返回素材抽屉'));
  await waitFor(()=>expect(view.queryByText('PK 台')).toBeNull());
  expect(view.getByLabelText('关闭素材列表')).toBeTruthy();
  expect(view.getByText('继续 PK')).toBeTruthy();
  expect(reference.released).toBe(true);
  expect(pkPlayers.filter(p=>!p.released)).toHaveLength(0);
  await fireEvent.press(view.getByText('继续 PK'));
  await fireEvent.press(await view.findByLabelText('返回素材抽屉'));
  await waitFor(()=>expect(view.queryByText('PK 台')).toBeNull());
  expect(pkPlayers.filter(p=>!p.released)).toHaveLength(0);
  await fireEvent.press(view.getByLabelText('关闭素材列表'));
  const resumed=pkPlayers.at(-1)!;
  let actual=0,requested=0;
  Object.defineProperty(resumed,'currentTime',{
    get:()=>actual,set:(seconds:number)=>{requested=seconds;},
  });
  await act(async()=>resumed.ready());
  expect(requested).toBe(3.2);
  expect(resumed.playing).toBe(false);
  actual=requested;
  await waitFor(()=>expect(resumed.playing).toBe(true));
  expect(resumed.currentTime).toBe(3.2);
  expect(router.push).not.toHaveBeenCalled();
  expect(useStore.getState().db.shots[0]!.pk).toBeDefined();
});

test.each(['原本暂停','后台中断'])('PK09 %s时关抽屉只回位不自动播放',async(mode)=>{
  const listener=jest.spyOn(AppState,'addEventListener');
  const v=await render(<Shoot/>);
  if(mode==='原本暂停') await fireEvent.press(v.getByLabelText('播放或暂停参考镜头'));
  pkPlayers[0].currentTime=2;
  await fireEvent.press(v.getByLabelText('上滑看素材'));
  await fireEvent.press(v.getByText('同镜 PK'));
  await v.findByText('PK 台');
  if(mode==='后台中断') {
    for(const state of ['background','active'] as const) await act(async()=>{
      for(const [event,send] of listener.mock.calls) if(event==='change') send(state);
    });
  }
  await fireEvent.press(v.getByLabelText('返回素材抽屉'));
  await waitFor(()=>expect(v.queryByText('PK 台')).toBeNull());
  expect(pkPlayers.every(p=>p.released)).toBe(true);
  await fireEvent.press(v.getByLabelText('关闭素材列表'));
  const resumed=pkPlayers.at(-1)!;
  await act(async()=>resumed.ready());
  expect(resumed).toMatchObject({currentTime:2,playing:false});
});

test('PK05 通过双播放器实际组件比较后只确认一次，原片仍在',async()=>{
  const view=await render(<Materials/>);
  await fireEvent.press(view.getByText('同镜 PK'));
  await view.findByText('PK 台');
  await readyPkPlayers();
  await fireEvent.press(view.getByText('改选下方'));
  const confirm=await view.findByText('确认第 02 条为首选',{}, {timeout:3000});
  expect(useStore.getState().db.materials[0]!.rating).toBe('preferred');
  await fireEvent.press(confirm);
  await waitFor(()=>expect(view.queryByText('PK 台')).toBeNull());
  const db=useStore.getState().db;
  expect(db.materials[0]!.rating).toBe('backup');
  expect(db.materials.find(m=>m.id==='b')!.rating).toBe('preferred');
  expect(pkPlayers).toHaveLength(2);
});

test.each(['素材页','抽屉'])('PK04 %s删光素材仍可明确放弃暂存',async(source)=>{
  await useStore.getState().openPk('demo-plan-1','demo-shot-1');
  const shot=useStore.getState().db.shots[0]!;
  const db=useStore.getState().db;
  useStore.setState({db:{...db,materials:db.materials.filter(m=>m.shotId!==shot.id),shots:db.shots.map(s=>s===shot?{...s,confirmedIds:[]}:s)}});
  const view = await render(source==='抽屉'?<Shoot/>:<Materials />);
  if(source==='抽屉') await fireEvent.press(view.getByLabelText('上滑看素材'));
  const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
  await fireEvent.press(view.getByLabelText('放弃暂存的 PK'));
  const buttons=alert.mock.calls.at(-1)?.[2];
  await act(async()=>buttons?.find(b=>b.style==='destructive')?.onPress?.());
  await waitFor(()=>expect(useStore.getState().db.shots[0]!.pk).toBeUndefined());
  expect(view.queryByText('查看 PK 暂存')).toBeNull();
});
