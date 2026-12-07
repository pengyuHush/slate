# Design: FEAT-2026-12-07-frame-accurate-reference-cut

- spec_id: FEAT-2026-12-07-frame-accurate-reference-cut
- version: 0.1.0
- status: DESIGN_APPROVED

## 0. 元信息

- 作者：slate-2026-12-07
- 日期：2026-12-07
- 依据：`.ai/specs/FEAT-2026-12-07-frame-accurate-reference-cut.yaml`、`.ai/clarification/FEAT-2026-12-07-frame-accurate-reference-cut.context.yaml`
- 附件：无
- 相关教训：`LESSON-2026-12-02-local-player-heap-cap`、`LESSON-2026-12-02-slider-locationx-jumps`

## 1. 背景与目标

拆解页要能在暂停后把入点和出点定到某一帧。镜头仍只存 `startMs` / `endMs`。

IN：

- 新建截取改为固定播放头 + 可缩放胶片条 + 入点 / 出点 + 逐帧
- 最短可保存时长改为一帧
- 保存后从出点继续播放，下一段入点不自动接上

OUT：

- 编辑已保存镜头的起止时间
- 拍摄、归档、导出、标签、计划
- 为每一格胶片再开一路播放器

## 2. 技术选型与权衡

### D1 帧长

现状：`ReferenceVideo`（`src/domain/types.ts`）只有 `durationMs`，没有帧率。`toPickedVideo`（`src/lib/video.ts`）也只读相册资源的时长、宽高。本机 `expo-video` 类型里没有 `frameRate`。

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 名义帧 33ms，约 30fps | 不改数据模型，逐帧和最短时长都能落地 | 和真实帧率可能差一帧 |
| B. 先解析真实帧率再步进 | 更准 | 现有导入链路没有这个字段，要新依赖或新解析 |
| C. 继续用 0.8 秒 | 和旧校验一致 | 澄清已否决 |

选择 A。常量放在 `src/domain/clip.ts`，命名 `NOMINAL_FRAME_MS = 33`。`checkRange` 的最短时长改为这个值。显示帧号用 `floor((ms % 1000) / 33)`，范围 00–29。

### D2 精修入口

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 只在拆解主画面精修，命名卡只命名 | 主播放器只有一路，避开堆上限 | 打开命名卡后不能再拖 |
| B. 命名卡继续放整段滑杆和第二路播放器 | 和现在接近 | 整段滑杆对不准帧；第二路播放器曾把堆打满 |
| C. 命名卡保留微调，但复用胶片条和缩略图 | 命名时仍能逐帧改入出点；仍然只有一路播放器 | 命名卡里的预览是静帧，不是实时播放器 |

选择 C（评审 round-1）。主画面和命名卡都使用 `Filmstrip`。命名卡里的当前帧用 `captureFrame` 的图片，不创建第二路 `LoopVideo`。编辑已保存镜头仍不改起止，不传 `trim`。

### D3 胶片格画面

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 只给可见窗口生成静态缩略图 | 不新增播放器；失败时主画面仍能定位 | 快滑时格子会晚一拍出现 |
| B. 每格一个 `LoopVideo` | 画面实时 | 违反堆上限教训 |
| C. 事先生成全片胶片 | 滑动最顺 | 长视频解码成本和内存都不可控 |

选择 A。复用 `src/lib/thumbs.ts` 的 `captureFrame`。可见窗口最多 8 张，滚动停下再补，按量化时间做内存缓存。失败则该格留空，主播放器仍然 seek。

### D4 定位手势

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 播放头固定在胶片条中央，条本身滚动；慢拖按帧吸附，快拖按秒吸附 | 和已确认方案一致；长视频可放大 | 要自己算速度 |
| B. 播放头在固定条上移动 | 实现短 | 长视频一屏仍然对不准 |

选择 A。拖动坐标用现有 `scrubMsFromPageX`（`src/domain/clip.ts`）：`pageX` 减去轨道窗口起点。格子和把手 `pointerEvents` 为 `none`。不新增手势库；捏合用 React Native 双指距离。

### 回滚

胶片条是界面层。镜头数据仍是 `startMs` / `endMs`。回滚时恢复「标记起点 / 截取此刻」和命名卡滑杆，不迁移已保存镜头。

## 3. 整体架构

```mermaid
flowchart LR
  screen[ReferenceBreakdownScreen]
  film[Filmstrip]
  player[LoopVideo]
  domain[clip.ts]
  thumbs[thumbs.ts]
  sheet[ClipNameSheet]
  screen --> film
  screen --> player
  film --> domain
  film --> thumbs
  screen --> sheet
```

| 模块 | 职责 |
|---|---|
| `app/plan/[planId]/reference/[refId].tsx` | 现有。接胶片条、入点、出点、保存和播放 |
| `src/components/Filmstrip.tsx` | 新建。固定播放头、滚动、捏合、逐帧、把手和手指上方的帧 |
| `src/components/LoopVideo.tsx` | 现有。拆解页只保留这一路主播放器 |
| `src/components/Timeline.tsx` | 现有。本页只展示已拆区间，不再负责精确定位 |
| `src/components/ClipNameSheet.tsx` | 现有。新建截取时嵌入同一套 `Filmstrip`，预览用缩略图。编辑不传 `trim` |
| `src/domain/clip.ts` | 现有。帧长、吸附、最短一帧 |
| `src/domain/format.ts` | 现有。补「分:秒:帧」 |
| `src/lib/thumbs.ts` | 现有。按时间抽一帧 jpg |
| `src/store/index.ts` | 现有。`createClip` 的过短文案改成一帧 |

## 4. 核心接口契约

现有 `checkRange`（`src/domain/clip.ts`）：区间短于 `MIN_CLIP_MS` 时 `problem: 'too-short'`。本设计把比较值改成 `NOMINAL_FRAME_MS`。`endMs <= startMs` 仍为 `negative`。超出视频时长的判断不变。

现有 `scrubMsFromPageX(pageX, originX, trackWidth, durationMs)`：轨道宽度不大于 0 时返回 `null`。胶片条继续用它，不使用 `locationX`。

现有 `spanRange`：入点可以晚于出点，保存前收成两点之间的区间。

现有 `playbackAfterNaming('save', endMs)`：保存后 `playing: true`，`seekToMs` 为出点。保持。

现有 `captureFrame(uri, timeMs, dest)`（`src/lib/thumbs.ts`）：失败返回 `null`。

新增，放在 `src/domain/clip.ts`：

```ts
export const NOMINAL_FRAME_MS = 33

export function stepFrame(ms: number, direction: -1 | 1, durationMs: number): number

export function snapUnit(ms: number, velocityPxPerSec: number): number
```

`stepFrame` 把时间加减一帧，并夹在 `[0, durationMs]`。`snapUnit` 在速度绝对值低于 400 px/s 时返回 `NOMINAL_FRAME_MS`，否则返回 `1000`。拖动过程中按这个步长吸附。松手后若当时是慢拖，再吸附到帧边界。

新增，放在 `src/domain/format.ts`：

```ts
export function formatFrameClock(ms: number): string
```

输出 `mm:ss:ff`。超过一小时时为 `h:mm:ss:ff`。`ff` 为秒内帧序号，两位。

`Filmstrip` 新建组件，对上只暴露：

- 当前播放头毫秒
- 可见窗口的起止毫秒
- 入点、出点
- 缩放后的每毫秒像素
- 回调：滚动、设入点、设出点、上一帧、下一帧、拖把手

缩放范围：最小能把整段视频放进轨道；最大时一帧至少 24 像素宽。捏合时保持播放头对应的时间不变。

## 5. 数据模型

现有 `Clip.startMs` / `Clip.endMs`（`src/domain/types.ts`）不变，不新增帧率字段，不新增表。

入点、出点、缩放和胶片缓存只存在拆解页内存。保存时仍调用现有 `createClip`。

一帧的判定：`endMs - startMs >= NOMINAL_FRAME_MS`。同一帧被两段镜头覆盖，指两段区间相交，不是一段的时长为 0。

## 6. 关键流程

```mermaid
sequenceDiagram
  participant U as 用户
  participant F as Filmstrip
  participant P as LoopVideo
  participant S as store
  U->>F: 滑动胶片条
  F->>P: seek 到中央播放头
  U->>F: 暂停后设入点
  U->>F: 放大后上一帧或拖出点
  F->>F: 手指上方显示该帧缩略图
  U->>F: 设出点
  F->>S: 区间不少于一帧则打开命名
  U->>S: 保存
  S->>P: 从出点继续播放
```

播放中胶片条跟随主播放器。手指按下胶片条时暂停。设入点只写本次入点。设出点时用 `spanRange` 再 `checkRange`。通过后暂停并打开命名卡。命名卡内可以继续用同一套胶片条改入点和出点，当前帧用缩略图显示。保存成功后清空入点，并按 `playbackAfterNaming('save')` 从出点播放。

已保存区间画在胶片条上，颜色沿用 `Timeline` 的强调色。它们不限制本次入点和出点。

## 7. 可扩展点

`NOMINAL_FRAME_MS` 集中在一处。以后若导入链路有了真实帧率，只替换这个常量的来源，不改 `Clip` 字段。

胶片格数量上限为 8。要更密时只改 `Filmstrip` 的窗口参数。

## 8. 降级、边界、异常

- 缩略图失败：格子留空，主播放器仍停在该时间。
- 轨道宽度还是 0：忽略这次触摸，不把时间当成 0。
- 入点出点落在同一时间：`checkRange` 拒绝，提示至少一帧。
- 入点晚于出点：保存前用 `spanRange` 调换。
- 视频时长为 0：不生成胶片，设入点和出点不可用。
- 编辑镜头：命名卡不出现胶片条，也不写 `startMs` / `endMs`。
- 新建命名卡：可以改入点和出点。预览是缩略图。同一屏幕只有主 `LoopVideo` 这一路播放器。`bufferOptions` 继续用 `PLAYER_BUFFER`。

## 9. 验收映射

| 验收 | 设计 |
|---|---|
| 滑动胶片条时播放头不动，画面跟着变 | 第 4、6 节，固定中央播放头并 seek 主播放器 |
| 暂停后分别设入点和出点，两段可以覆盖同一帧 | 第 6 节，入点出点互不钳制，已保存区间只作展示 |
| 捏合放大；放大后可上一帧 / 下一帧 | 第 4 节缩放上限与 `stepFrame` |
| 拖动时手指上方显示正在定的那一帧 | 第 3、6 节，缩略图浮层，不是第二路播放器 |
| 时间显示到帧 | `formatFrameClock` |
| 保存时间与入出点一致；保存后从出点继续播放，下一段不自动接上 | 第 6 节，沿用 `playbackAfterNaming`，保存后清空入点 |
| 短于一帧不能保存，一帧可以 | `NOMINAL_FRAME_MS` 与 `checkRange` |
| 编辑已保存镜头只改名称和标签 | 第 2 节 D2，编辑不传 `trim` |
| 新建命名卡可以继续把入点和出点调到某一帧，且不新增播放器 | 第 2 节 D2 方案 C，命名卡内 `Filmstrip` + 缩略图 |
| 拍摄、归档、导出不变 | 第 1 节 OUT |

## 10. 风险与未决

- 33ms 和素材真实帧率不一致时，逐帧可能落在帧中间。见 round-1。
- 快滑时缩略图会晚到。主播放器是定位依据。
- 慢拖 / 快拖的速度阈值 400 px/s 需要在真机上再看手感，不改变契约。

## 11. 非本期

- 编辑已保存镜头的入点和出点
- 把真实帧率写入参考视频
- 给旧时间轴恢复点击跳转。本页精确定位只留胶片条
