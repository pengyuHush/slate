import { expect, jest, test } from '@jest/globals';
import React from 'react';
import { Text } from 'react-native';

jest.unmock('expo-router');
jest.unmock('react-native-safe-area-context');

/* eslint-disable @typescript-eslint/no-require-imports */
const { Stack, router } = require('expo-router') as typeof import('expo-router');
const { renderRouter, act } = require('expo-router/testing-library') as typeof import('expo-router/testing-library');
const { useVideoPlayer } = require('expo-video') as typeof import('expo-video');
const { LoopVideo } = require('../components/LoopVideo') as typeof import('../components/LoopVideo');

const Screen = (name: string) => {
  const Named = () => <Text>{name}</Text>;
  Named.displayName = name;
  return Named;
};

const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/index': Screen('home'),
  'plan/[planId]/index': Screen('plan'),
  'plan/[planId]/reference/[refId]': () => <LoopVideo uri="file:///ref.mp4" autoPlay loopRange={false} />,
  'plan/[planId]/select-clips': Screen('select'),
  'plan/[planId]/shoot/[shotId]': Screen('shoot'),
  'plan/[planId]/extra-capture': Screen('extra'),
  'plan/[planId]/archive': Screen('archive'),
  tags: Screen('tags'),
};

type Result = Awaited<ReturnType<typeof renderRouter>>;

function rootStack(result: Result): string[] {
  type Node = { routes?: { name: string; state?: Node }[] };
  let state = result.getRouterState() as Node | undefined;
  while (state?.routes?.length === 1 && state.routes[0].name === '__root') state = state.routes[0].state;
  return (state?.routes ?? []).map((route) => route.name);
}

async function run(step: () => void) {
  await act(async () => {
    step();
  });
}

test('拆解 → 选择镜头 → 去计划 反复多轮后，进拍摄页的栈不叠计划详情和拆解页', async () => {
  const result = await renderRouter(routes, { initialUrl: '/' });
  await run(() => router.push('/plan/p1'));
  for (let i = 0; i < 2; i += 1) {
    await run(() => router.push('/plan/p1/reference/r1'));
    await run(() => router.push('/plan/p1/select-clips'));
    await run(() => router.dismissTo('/plan/p1'));
  }
  await run(() => router.push('/plan/p1/shoot/s1'));
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index', 'plan/[planId]/shoot/[shotId]']);
});

test('归档页返回计划：栈里有计划详情就回到它，没有就换成计划详情', async () => {
  const result = await renderRouter(routes, { initialUrl: '/' });
  await run(() => router.push('/plan/p1'));
  await run(() => router.push('/plan/p1/shoot/s1'));
  await run(() => router.replace('/plan/p1/archive'));
  await run(() => router.dismissTo('/plan/p1'));
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index']);

  await run(() => router.dismissTo('/(tabs)'));
  await run(() => router.push('/plan/p1/archive'));
  await run(() => router.dismissTo('/plan/p1'));
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index']);
});

test('删除计划后回首页，栈里只有一份首页', async () => {
  const result = await renderRouter(routes, { initialUrl: '/' });
  await run(() => router.push('/plan/p1'));
  await run(() => router.dismissTo('/(tabs)'));
  expect(rootStack(result)).toEqual(['(tabs)']);
});

test('拆解页被盖住时原视频暂停，回来后按离开前的状态继续播', async () => {
  await renderRouter(routes, { initialUrl: '/' });
  await run(() => router.push('/plan/p1/reference/r1'));
  const player = useVideoPlayer('file:///ref.mp4') as unknown as {
    playing: boolean;
    play: jest.Mock;
    pause: jest.Mock;
  };
  player.playing = true;
  player.play.mockClear();
  player.pause.mockClear();

  await run(() => router.push('/plan/p1/select-clips'));
  expect(player.pause).toHaveBeenCalled();
  expect(player.play).not.toHaveBeenCalled();

  await run(() => router.back());
  expect(player.play).toHaveBeenCalled();
  player.playing = false;
});

test('首页继续由目标清单消费一次，准备页返回不重复跳转', async () => {
  const { emptyDb } = require('../domain/types') as typeof import('../domain/types');
  const { useStore } = require('../store') as typeof import('../store');
  const { startRound } = require('../domain/shootingRound') as typeof import('../domain/shootingRound');
  const { fireEvent, waitFor } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
  const db = emptyDb(0);
  db.plans.push({ id: 'p1', title: '验收', editOrder: ['s1'], shootOrder: null, round: null, createdAt: 0, updatedAt: 0 });
  db.shots.push({ id: 's1', name: '水管', planId: 'p1', referenceId: 'r1', startMs: 0, endMs: 1000, createdAt: 0,
    tagIds: [], cancelled: false, retakeRequested: false, lastTakeNo: 0, confirmedIds: [] });
  db.plans[0]!.round = startRound(db, 'p1', { tagIds: [], statuses: [] }, 'shoot');
  db.lastRoundPlanId = 'p1';
  useStore.setState({ db, ready: true });
  const result = await renderRouter({
    ...routes,
    '(tabs)/index': require('../../app/(tabs)/index').default,
    'plan/[planId]/index': require('../../app/plan/[planId]/index').default,
  }, { initialUrl: '/' });
  await fireEvent.press(result.getByLabelText('继续拍摄 验收'));
  await waitFor(() => expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index', 'plan/[planId]/shoot/[shotId]']));
  await run(() => router.back());
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index']);
  expect(result.getByText('继续拍摄 · 01')).toBeTruthy();
  await fireEvent.press(result.getByLabelText('成片顺序'));
  await fireEvent.press(result.getByLabelText('加拍'));
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index', 'plan/[planId]/extra-capture']);
  await run(() => router.back());
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index']);
  expect(result.getByText('继续拍摄 · 01')).toBeTruthy();
  expect(result.getByLabelText('成片顺序').props.accessibilityState.selected).toBe(true);
  await fireEvent.press(result.getByText('调整顺序'));
  await run(() => router.back());
  expect(rootStack(result)).toEqual(['(tabs)', 'plan/[planId]/index']);
  expect(result.getByText('调整顺序')).toBeTruthy();
});

test('加拍后原清单保留工人和自然光筛选、滚动容器和继续目标', async () => {
  const { demoDb } = require('../lib/web-demo') as typeof import('../lib/web-demo');
  const { useStore } = require('../store') as typeof import('../store');
  const { startRound } = require('../domain/shootingRound') as typeof import('../domain/shootingRound');
  const { fireEvent } = require('@testing-library/react-native') as typeof import('@testing-library/react-native');
  const db = demoDb(0);
  const plan = db.plans[0]!;
  const filter = { tagIds: ['tag-builtin-1', 'tag-builtin-5'], statuses: [] };
  db.shots[2]!.tagIds = filter.tagIds;
  plan.round = startRound(db, plan.id, filter, 'shoot');
  db.lastRoundPlanId = plan.id;
  useStore.setState({ db, ready: true });
  const result = await renderRouter({
    ...routes, 'plan/[planId]/index': require('../../app/plan/[planId]/index').default,
  }, { initialUrl: '/' });
  await run(() => router.push('/plan/' + plan.id));
  await fireEvent.press(result.getByLabelText('更多筛选'));
  const scroll = result.getByLabelText('计划镜头清单');
  await fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { x: 0, y: 430 } } });
  await fireEvent.press(result.getByLabelText('加拍'));
  await run(() => useStore.setState({ db: { ...db, plans: [{ ...plan, lastExtraNo: 1,
    extras: [{ id: 'e', extraNo: 1, uri: 'file:///extras/e.mov', thumbUri: null, createdAt: 0, requestId: 'e',
      durationMs: 10, sizeBytes: 10, availability: 'present' }] }] } }));
  await run(() => router.back());
  expect(result.getByLabelText('计划镜头清单')).toBe(scroll);
  expect(result.getByLabelText('工人出镜').props.accessibilityState.selected).toBe(true);
  expect(result.getByLabelText('自然光').props.accessibilityState.selected).toBe(true);
  expect(result.getByText('继续拍摄 · 03')).toBeTruthy();
  expect(result.getByText('临时加拍 · 1 条')).toBeTruthy();
  expect(useStore.getState().db.plans[0]?.round).toEqual(plan.round);
  expect(useStore.getState().db.lastRoundPlanId).toBe(plan.id);
});
