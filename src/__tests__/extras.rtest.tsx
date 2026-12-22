import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { Alert, AppState } from 'react-native';
import { File } from 'expo-file-system';
import appConfig from '../../app.json';
import { extraFixture } from '../domain/__tests__/fixtures/extra';
import { removeReference } from '../domain/cascade';

jest.unmock('expo-router');
jest.unmock('react-native-safe-area-context');
jest.mock('../lib/db', () => ({ saveDb: jest.fn(async () => undefined) }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { Stack, router } = require('expo-router') as typeof import('expo-router');
const { renderRouter, act } = require('expo-router/testing-library') as typeof import('expo-router/testing-library');
const { fireEvent, waitFor } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
const { useStore } = require('../store') as typeof import('../store');
const { useVideoPlayer } = require('expo-video') as typeof import('expo-video');
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/materials': require('../../app/(tabs)/materials').default,
  '(tabs)/me': require('../../app/(tabs)/me').default,
  'plan/[planId]/review': require('../../app/plan/[planId]/review').default,
  'plan/[planId]/extras': () => {
    const Extras = require('../../app/plan/[planId]/extras').default;
    return <Extras />;
  },
};
const planId = 'demo-plan-1';
beforeEach(() => {
  const db = extraFixture();
  for (const e of db.plans[0]!.extras!) e.uri = e.uri.replace('file:///doc/', 'file:///document/');
  db.materials.forEach(m => { m.reviewed = true; });
  useStore.setState({ db, ready: true, reviewUndo:null, undo:null });
  jest.spyOn(File.prototype,'info').mockReturnValue({exists:true,size:4} as ReturnType<File['info']>);
});
afterEach(()=>{ jest.restoreAllMocks(); });

test('只有临时加拍也能预览、交付及统计，无镜头可以暂留',async()=>{
  const db = removeReference(useStore.getState().db,'demo-ref-1').db;
  useStore.setState({db});
  const view = await renderRouter(routes,{initialUrl:'/materials'});
  expect(view.getByText('交付')).toBeTruthy();
  expect(view.queryByText('快速初筛')).toBeNull();
  expect(view.getByText(/共 8 B/)).toBeTruthy();
  await fireEvent.press(view.getByText('临时加拍 · 2 条'));
  await fireEvent.press(await view.findByLabelText('移入镜头，第 01 条'));
  expect(view.getByText(/暂无可选镜头/)).toBeTruthy();
  await fireEvent.press(view.getByText('取消'));
  await act(async()=>router.back());
  await act(async()=>router.push('/me'));
  expect(await view.findByText(/0 个镜头 · 2 条素材/)).toBeTruthy();
  expect(view.getByText('版本 ' + appConfig.expo.version + ' · 参考镜头按时间区间保存，不重新编码视频。')).toBeTruthy();
});

test('全计划汇总归类后主动初筛新增，保持条次与原会话',async()=>{
  const db = useStore.getState().db;
  db.shots[1]!.cancelled = true;
  db.shots[0]!.name = db.shots[2]!.name;
  db.plans[0]!.extras![0]!.availability = 'missing';
  const view = await renderRouter(routes,{initialUrl:'/materials'});
  await fireEvent.press(view.getByText('快速初筛'));
  expect(await view.findByText('本轮已筛完')).toBeTruthy();
  const session = useStore.getState().db.plans[0]!.reviews!.plan!;
  for (const i of [1,2]) {
    await fireEvent.press(await view.findByText('查看临时加拍 · '+ (3-i) +' 条'));
    await fireEvent.press(await view.findByLabelText('移入镜头，第 0'+i+' 条'));
    expect(view.queryByText(/02 · 食材/)).toBeNull();
    expect(view.getByText('01 · 下锅翻炒声')).toBeTruthy();
    await fireEvent.press(view.getByText('03 · 下锅翻炒声'));
    expect(await view.findByText('已移入 03 · 第 0'+(4+i)+' 条')).toBeTruthy();
    await act(async()=>router.back());
    expect(await view.findByText('初筛新增 '+i+' 条')).toBeTruthy();
    expect(useStore.getState().db.plans[0]!.reviews!.plan).toEqual(session);
  }
  expect(view.queryByText(/查看临时加拍/)).toBeNull();
  await fireEvent.press(view.getByText('初筛新增 2 条'));
  expect(await view.findByText(/本镜 1 \/ 2 · 第 05 条/)).toBeTruthy();
  expect(useStore.getState().db.plans[0]!.reviews!.plan?.queue).toEqual(['extra-1','extra-2']);
});

test('单镜汇总和已通过筛选隐藏加拍',async()=>{
  const view = await renderRouter(routes,{initialUrl:'/materials'});
  await fireEvent.press(view.getAllByText('只筛本镜')[0]!);
  expect(await view.findByText('本轮已筛完')).toBeTruthy();
  expect(view.queryByText(/查看临时加拍/)).toBeNull();
  await act(async()=>router.back());
  await fireEvent.press(await view.findByText('已通过 · 未选首选'));
  expect(view.queryByText(/临时加拍/)).toBeNull();
});

test('预览切后台及挑镜头时暂停，取消与核验失败均不丢原条',async()=>{
  const sub = jest.spyOn(AppState,'addEventListener');
  const view = await renderRouter(routes,{initialUrl:'/plan/'+planId+'/extras'});
  const player = useVideoPlayer('demo://material');
  await fireEvent.press(await view.findByLabelText('预览加拍第 01 条'));
  const pause = jest.mocked(player.pause);
  pause.mockClear();
  const signals = sub.mock.calls.filter(c => c[0]==='change').map(c => c[1] as (v:string)=>void);
  await act(async()=>{ signals.forEach(signal => signal('background')); });
  await waitFor(()=>expect(pause).toHaveBeenCalled());
  await act(async()=>{ signals.forEach(signal => signal('active')); });
  await fireEvent.press(view.getByLabelText('预览中移入镜头'));
  await fireEvent.press(view.getByText('取消'));
  await fireEvent.press(view.getByLabelText('关闭预览'));
  await fireEvent.press(view.getByLabelText('移入镜头，第 01 条'));
  jest.mocked(File.prototype.info).mockReturnValueOnce({exists:false} as ReturnType<File['info']>);
  const warn = jest.spyOn(Alert,'alert').mockImplementation(()=>{});
  await fireEvent.press(view.getByText('03 · 下锅翻炒声'));
  await waitFor(()=>expect(warn).toHaveBeenCalledWith('未能移入镜头',expect.any(String)));
  expect(useStore.getState().db.plans[0]?.extras).toHaveLength(2);
});
