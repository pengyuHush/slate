import { Tabs } from 'expo-router';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabItem } from '../../src/components/TabItem';
import { colors, radius } from '../../src/theme/design';

const META: Record<string, { label: string; glyph: string }> = {
  index: { label: '首页', glyph: '⌂' },
  library: { label: '镜头库', glyph: '◎' },
  materials: { label: '素材', glyph: '▤' },
  me: { label: '我的', glyph: '☺' },
};

type TabRoute = { key: string; name: string; params?: object };
type TabBarProps = {
  state: { index: number; routes: TabRoute[] };
  /**
   * expo-router 58 的自定义 tabBar 只给 `navigateToTab(routeKey)`，
   * 没有 navigation 对象；早期版本误用 useNavigation().navigate(route.name) 导致点击无反应。
   */
  navigateToTab: (routeKey: string) => void;
};

export function FloatingTabBar({ state, navigateToTab }: TabBarProps) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.bar}>
        {state.routes.map((route, index) => {
          const meta = META[route.name] ?? { label: route.name, glyph: '•' };
          const active = state.index === index;
          return (
            <TabItem
              key={route.key}
              label={meta.label}
              glyph={meta.glyph}
              active={active}
              onPress={() => {
                if (!active) navigateToTab(route.key);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg }, tabBarShowLabel: false }}
      tabBar={(props) => (
        <FloatingTabBar
          state={props.state as unknown as TabBarProps['state']}
          navigateToTab={(props as unknown as TabBarProps).navigateToTab}
        />
      )}
    >
      <Tabs.Screen name="index" options={{ title: '首页' }} />
      <Tabs.Screen name="library" options={{ title: '镜头库' }} />
      <Tabs.Screen name="materials" options={{ title: '素材' }} />
      <Tabs.Screen name="me" options={{ title: '我的' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 0,
    alignItems: 'center',
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    height: 58,
    padding: 5,
    gap: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(23,23,27,0.96)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOpacity: 0.45,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 8 },
      },
      android: { elevation: 12 },
    }),
  },
});
