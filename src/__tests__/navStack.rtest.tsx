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
