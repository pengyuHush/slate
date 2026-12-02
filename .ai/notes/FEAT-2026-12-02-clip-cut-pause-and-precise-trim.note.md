# Engineering Note: FEAT-2026-12-02-clip-cut-pause-and-precise-trim

- spec: FEAT-2026-12-02-clip-cut-pause-and-precise-trim
- version: 0.1.1
- author: session-f357bad0-004d-413a-8c71-0381a4c7be08
- date: 2026-12-02

## Context

参考视频拆解页在截取成功后继续播放，起止时间只能靠点击瞬间决定。本轮按已批准计划补上暂停和起止微调。

## Findings

- 渲染期间给 ref 赋值会被 `react-hooks/refs` 拦住。播放状态直接放进 `onTimeUpdate` 的闭包，由 `LoopVideo` 在 effect 里换成最新回调。
- 拖动位置是绝对坐标，不依赖上一帧的起点或终点，所以滑块不必用 ref 记住区间。
- 小窗复用暂停的 `LoopVideo`，靠 `startMs` 变化去 seek。没有新增缩略图依赖。

## Decision

新建命名卡里放预览小窗和两条滑块。编辑已有镜头不传入 `trim`。合法截取后立刻 `pause`。命名卡打开时播放按钮和主时间轴不再改主画面。保存后把播放头和下一刀起点放到本次终点，并保持暂停。取消时只暂停，不移动播放头。保存过程中忽略取消，避免抽帧未完成时把区间丢掉又写入镜头。

## Alternatives Considered

- 拖动时让主播放器跟着跳：和澄清结论相反，主画面要停在暂停帧。
- 引入原生 Slider 依赖：计划不允许为这个交互加依赖。
- 在渲染期同步 ref：lint 不通过。

## Open Questions

- 真机上小窗是否能跟上拖动，还没有人工证据。Web 预览不能作为画面验收。

## applied_lessons

```yaml
applied_lessons:
  - id: LESSON-2026-12-01-delete-cascade-predicate
    checklist_results:
      - item: 级联删除必须先算 id 集合再过滤
        status: not_applicable
        evidence: 本轮不改删除计划、删除参考视频或删除镜头。
```
