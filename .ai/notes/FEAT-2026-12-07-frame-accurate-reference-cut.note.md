# Engineering Note: FEAT-2026-12-07-frame-accurate-reference-cut

- spec: FEAT-2026-12-07-frame-accurate-reference-cut
- version: 0.1.0
- author: slate-2026-12-07
- date: 2026-12-07

## Decision

新建截取改成固定播放头的胶片条。命名卡复用同一套胶片条，当前帧用缩略图，不创建第二路播放器。编辑已保存镜头只改名称和标签。最短时长改为一帧，名义帧 33ms。

胶片格直接用 `expo-video-thumbnails` 的缓存地址，不把每一格再写成永久 jpg，避免滑动时铺满缩略图目录。

## applied_lessons

```yaml
applied_lessons:
  - id: LESSON-2026-12-02-local-player-heap-cap
    checklist_results:
      - item: 新建或再挂一路播放器时，bufferOptions.maxBufferBytes 是否为明确的正数
        status: pass
        evidence: Filmstrip.tsx 与 ClipNameSheet.tsx 没有 useVideoPlayer。拆解页仍只有 LoopVideo，其 PLAYER_BUFFER 未改。
      - item: prioritizeTimeOverSizeThreshold 是否为 false
        status: not_applicable
        evidence: 本轮没有新的播放器。
      - item: 同一屏幕播放器缓冲之和是否低于 256MB
        status: pass
        evidence: 新建截取和命名卡都不再挂第二路播放器。
      - item: 真机 logcat 是否没有 OutOfMemoryError
        status: not_applicable
        evidence: 本环境没有真机播放。计划里的 test-heap-manual 仍待人工。
  - id: LESSON-2026-12-02-slider-locationx-jumps
    checklist_results:
      - item: 拖动是否用 pageX 减去起点，而不是用 locationX 当进度
        status: pass
        evidence: Filmstrip 用按下时的 pageX 与后续 pageX 的差值换算时间。
      - item: 子视图 pointerEvents 是否为 none
        status: pass
        evidence: Filmstrip 的格子、区间、把手和播放头都是 pointerEvents none。
      - item: 轨道宽度为 0 时是否拒绝这次换算
        status: pass
        evidence: onTouchMove 在 width 或 zoom 不大于 0 时直接返回。
      - item: 是否有单测锁住圆点中心仍对应该时间
        status: pass
        evidence: 既有 scrubMsFromPageX 单测仍在 clipRange.test.ts，本轮未改坏。
```
