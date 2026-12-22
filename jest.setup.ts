/**
 * jest-expo 环境下的原生模块桩。
 * 目标不是验证像素，而是保证 6 个主屏在真实 React 渲染下不崩（hooks 顺序、空数据、缺字段）。
 */
import { jest } from '@jest/globals';
import React from 'react';

jest.mock('expo-router', () => {
  const push = jest.fn();
  const replace = jest.fn();
  const back = jest.fn();
  const dismissTo = jest.fn();
  const navigation = { navigate: jest.fn(), setOptions: jest.fn() };
  const params = { value: {} as Record<string, string> };
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    usePreventRemove: jest.fn(),
    useRouter: () => ({ push, replace, back, dismissTo, canGoBack: () => true }),
    useFocusEffect: (effect: () => void | (() => void)) => {
      ReactActual.useEffect(effect, [effect]);
    },
    useLocalSearchParams: () => params.value,
    __setParams: (next: Record<string, string>) => {
      params.value = next;
    },
    useNavigation: () => navigation,
    Stack: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Tabs: ({ children }: { children?: React.ReactNode }) => children ?? null,
    router: { push, replace, back, dismissTo },
  };
});

jest.mock('expo-video', () => {
  const player = {
    currentTime: 0,
    playing: false,
    loop: false,
    muted: false,
    timeUpdateEventInterval: 0.1,
    play: jest.fn(),
    pause: jest.fn(),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  };
  return {
    __esModule: true,
    useVideoPlayer: (_source: unknown, setup?: (p: typeof player) => void) => {
      setup?.(player);
      return player;
    },
    VideoView: () => null,
    createVideoPlayer: () => player,
  };
});

jest.mock('expo-video-thumbnails', () => ({ getThumbnailAsync: jest.fn() }), { virtual: true });

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  getPendingResultAsync: jest.fn(async () => null),
  UIImagePickerControllerQualityType: { High: 0 },
}));

jest.mock('expo-file-system', () => {
  const joined = (parts: unknown[]) =>
    parts.map((part) => (typeof part === 'string' ? part : ((part as { uri?: string }).uri ?? ''))).join('/');
  class File {
    uri: string;
    exists = false;
    size = 0;
    info() { return { exists: this.exists, size: this.size }; }
    constructor(...parts: unknown[]) {
      this.uri = joined(parts);
    }
    create() {}
    delete() {}
    async write() {}
    async text() {
      return '';
    }
    async copy() {}
    async move() {}
    moveSync() {}
    copySync() {}
    readableStream() {
      return new ReadableStream();
    }
    writableStream() {
      return new WritableStream();
    }
  }
  class Directory {
    uri: string;
    exists = false;
    size = 0;
    constructor(...parts: unknown[]) {
      this.uri = joined(parts);
    }
    create() {}
    delete() {}
    list() {
      return [];
    }
  }
  return {
    __esModule: true,
    File,
    Directory,
    Paths: { document: new Directory('file:///document'), cache: new Directory('file:///cache'), availableDiskSpace: 1 << 30 },
  };
});

jest.mock('expo-linear-gradient', () => {
  const React = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return {
    LinearGradient: (props: { children?: React.ReactNode }) => React.createElement(View, props, props.children),
  };
});

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn(async () => true),
  shareAsync: jest.fn(async () => undefined),
}));

jest.mock('react-native-safe-area-context', () => {
  const inset = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children ?? null,
    SafeAreaView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    useSafeAreaInsets: () => inset,
    useSafeAreaFrame: () => ({ x: 0, y: 0, width: 390, height: 844 }),
  };
});
