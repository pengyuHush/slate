# BUG-2026-12-07-back-follows-history-not-hierarchy 调查笔记

## 证据

- 录屏 `back-press.mp4`（17.5 秒）每秒抽一帧，返回顺序：拍摄页 → 计划详情 → 拆解页 → 计划详情 → 拆解页 → 计划详情 → 首页（中间有动画重复帧）。
- 代码里所有跳转用 `router.push`；「回上级」的三处用 `router.replace`：
  - `app/plan/[planId]/select-clips.tsx`「去计划」：`router.replace('/plan/${planId}')`
  - `app/plan/[planId]/archive.tsx`「返回计划」：`router.replace('/plan/${plan.id}')`
  - `app/plan/[planId]/index.tsx` 删除计划后：`router.replace('/(tabs)')`
- `src/components/LoopVideo.tsx` 没有监听页面焦点，`autoPlay` 的播放器在页面被盖住后照常播放。

## 假设验证（真实 expo-router 58，`renderRouter`）

临时取证测试 `src/__diag__/nav-stack.rtest.tsx`（验证后删除），运行时需要把 `standard-navigation` 加入 Jest 转译白名单，并在文件内 `jest.unmock('expo-router')`、`jest.unmock('react-native-safe-area-context')`。

| 场景 | 结果根栈 |
| --- | --- |
| 计划 → 拆解 → 选择 → `replace` 计划，两轮后进拍摄 | `(tabs) / plan / reference / plan / reference / plan / shoot` |
| 同上改用 `router.dismissTo('/plan/p1')` | `(tabs) / plan / shoot` |
| 计划详情 `replace('/(tabs)')` | `(tabs) / (tabs)` |

结论：假设成立，一次验证通过。

## 排除的方案

- `Stack.Screen` 的 `dangerouslySingular`：配合 `push` 时只把已有页面挪到栈顶，它上面的页面仍留在历史里（StackRouter `PUSH` 分支 `activeRoutes.filter(r => r.key !== route.key)`），不符合「去重返回」。
