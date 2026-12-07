# Engineering Note: FEAT-2026-12-07-reference-fullscreen-compare-speed

- spec: FEAT-2026-12-07-reference-fullscreen-compare-speed
- version: 0.1.1
- author: slate-2026-12-07
- date: 2026-12-07

## Context

拍摄页要把参考镜头铺满屏幕，浮层按钮可清屏，并能调节参考播放倍速。计划已批准。ScreenShell 的顶栏仍被其他页面使用，所以拍摄页自己铺视频，不改公共顶栏。

## Findings

- 当前 expo-video 58.0.14 的 `VideoPlayer.playbackRate` 是 0 到 16 的数字，默认 1。`preservesPitch` 默认 true，慢放不会变调。
- React Compiler 不允许在组件里直接写 `player.playbackRate`。跟现有的 `applyPlay` 一样，放到 `applyRate` 里再由 effect 调用。
- Jest 30 不再接受 `--testPathPattern`，实际命令是 `--testPathPatterns`。
- 素材列表默认不挂载。底部「上滑看素材」和上滑手势打开同一层抽屉，测试可以点开它。

## Decision

进入拍摄页即全屏。清屏只留「退出清屏」和「拍摄」。倍速是页面内状态，默认 1，不写入存储。打开系统相机再回来时组件还在，倍速保持。换镜头会重新挂载，回到 1。素材预览不传 `playbackRate`。

## Alternatives Considered

- 给 ScreenShell 加沉浸式顶栏：会碰到所有页面的公共组件，计划明确不改。
- 清屏时也藏起拍摄按钮：和用户确认的结果相反。

## Open Questions

- 真机上全屏裁切、0.5 倍是否保持、上滑抽屉手感还没有人工证据。

## applied_lessons

```yaml
applied_lessons:
  - id: LESSON-2026-12-02-local-player-heap-cap
    checklist_results:
      - item: 新建播放器时 maxBufferBytes 是否为正数
        status: pass
        evidence: 没有新的 useVideoPlayer。素材预览仍用 LoopVideo，缓冲仍是 PLAYER_BUFFER。
      - item: prioritizeTimeOverSizeThreshold 是否为 false
        status: pass
        evidence: 未改 PLAYER_BUFFER。
      - item: 同一屏幕播放器缓冲是否低于 256MB
        status: pass
        evidence: 仍是参考一路加预览一路，各 32MB。抽屉本身不创建播放器。
      - item: 真机 logcat 是否没有 OutOfMemoryError
        status: not_applicable
        evidence: 编码阶段没有真机。留到自测的真机步骤。
  - id: LESSON-2026-12-07-back-to-parent-use-dismissto
    checklist_results:
      - item: 返回是否仍用 router.back，而不是 replace 或 push
        status: pass
        evidence: 拍摄页浮层返回调用 router.back()。下一个镜头仍沿用原来的 replace。
      - item: 视频是否走 LoopVideo
        status: pass
        evidence: 参考镜头和素材预览都仍是 LoopVideo，失焦暂停逻辑没绕开。
  - id: LESSON-2026-12-02-slider-locationx-jumps
    checklist_results:
      - item: 滑动是否用 locationX 计算时间
        status: not_applicable
        evidence: 上滑只用手势的 dy 打开抽屉，不换算播放时间。
```
