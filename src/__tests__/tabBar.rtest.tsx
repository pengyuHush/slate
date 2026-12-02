/**
 * 底部 Tab 点击回归：expo-router 58 的自定义 tabBar 只提供 navigateToTab(routeKey)。
 * 上线 bug：用了 useNavigation().navigate(route.name)，导航器收不到，镜头库/素材/我的点了没反应。
 *
 * 注意：RNTL 14 的 render 是异步的，多个用例各自 render 会产生 act 重叠，所以这里合并成一个用例、
 * 共用一次 render。
 */
import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render } from '@testing-library/react-native';

import { FloatingTabBar } from '../../app/(tabs)/_layout';

const routes = [
  { key: 'index-key', name: 'index' },
  { key: 'library-key', name: 'library' },
  { key: 'materials-key', name: 'materials' },
  { key: 'me-key', name: 'me' },
];

describe('FloatingTabBar', () => {
  it('四个 tab 都渲染，点非当前 tab 走 navigateToTab，点当前 tab 不重复导航', async () => {
    const navigateToTab = jest.fn();
    const view = await render(<FloatingTabBar state={{ index: 0, routes }} navigateToTab={navigateToTab} />);

    for (const label of ['首页', '镜头库', '素材', '我的']) {
      expect(view.getByLabelText(label)).toBeTruthy();
    }

    fireEvent.press(view.getByLabelText('镜头库'));
    expect(navigateToTab).toHaveBeenLastCalledWith('library-key');

    fireEvent.press(view.getByLabelText('素材'));
    expect(navigateToTab).toHaveBeenLastCalledWith('materials-key');

    fireEvent.press(view.getByLabelText('我的'));
    expect(navigateToTab).toHaveBeenLastCalledWith('me-key');
    expect(navigateToTab).toHaveBeenCalledTimes(3);

    fireEvent.press(view.getByLabelText('首页'));
    expect(navigateToTab).toHaveBeenCalledTimes(3);
  });
});
