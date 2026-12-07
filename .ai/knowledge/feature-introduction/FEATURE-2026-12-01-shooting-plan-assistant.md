---
schema_version: kdd-knowledge/v1
id: FEATURE-2026-12-01-shooting-plan-assistant
version: 0.1.1
title: 成片 Slate 拍摄计划助手
document_type: feature
summary: 单机拍摄计划助手。导入参考视频后用固定播放头的胶片条拆镜头，最短一帧。拍摄页参考镜头全屏循环，可清屏并调节倍速。
repos:
  - slate
modules:
  - app/plan/[planId]/reference/[refId].tsx
  - app/plan/[planId]/shoot/[shotId].tsx
  - src/components/Filmstrip.tsx
  - src/components/ClipNameSheet.tsx
  - src/components/LoopVideo.tsx
symbols:
  - src/domain/clip.ts#spanRange
  - src/domain/clip.ts#checkRange
  - src/components/Filmstrip.tsx#Filmstrip
  - src/components/LoopVideo.tsx#applyRate
contracts:
  - 参考镜头仍是源视频上的 startMs/endMs，不重新编码
  - LoopVideo 的 playbackRate 可选，默认 1。只有拍摄页参考画面传入非默认倍速。
tags:
  - clip-extraction
  - reference-video
authority: draft
valid_from: 0.1.0
valid_until: null
supersedes: []
refs:
  - .ai/specs/BUG-2026-12-02-trim-end-scrub-flicker.yaml
  - .ai/specs/FEAT-2026-12-07-frame-accurate-reference-cut.yaml
  - .ai/specs/FEAT-2026-12-07-native-camera-original-footage.yaml
evidence:
  - npx vitest run src/domain/__tests__/clipRange.test.ts 与 store.test.ts：45 passed
  - Review result pass。TRACE-001 与 TRACE-002 已接受：一帧镜头按秒显示为 00:00，拍摄页可能反复跳回入点。
  - 拍摄页全屏对照：screens 20 passed，navStack 4 passed，用户确认真机符合预期。
content_hash: sha256:23aecac974cda2b9a07ab4df0beedd9059c72d9e2dd985014acab04b01f3bc4c
scope: single-repo
---

# 成片 · Slate 拍摄计划助手

> 功能技术说明。更新于 2026-12-07，关联 FEAT-2026-12-07-native-camera-original-footage。该知识仍是 draft，尚未进入目标分支。

## 业务目标

把「看热点视频 → 记时间点 → 拍 → 存文件 → 找文件」的分散流程收进一个单机 App：
导入参考视频 → 拆成参考镜头并打标签 → 多选汇总成拍摄计划的镜头清单 → 逐镜头看参考、开系统相机拍 →
素材按镜头名归档并打包导出到 PC 剪辑。

## 入口与路由

| 路由 | 文件 | 作用 |
| --- | --- | --- |
| `/(tabs)` | `app/(tabs)/index.tsx` | 首页：进行中 Hero、计划列表、新建入口 |
| `/(tabs)/library` | `app/(tabs)/library.tsx` | 镜头库：跨计划只读聚合 |
| `/(tabs)/materials` | `app/(tabs)/materials.tsx` | 素材：跨计划聚合，可播放/取消收藏 |
| `/(tabs)/me` | `app/(tabs)/me.tsx` | 存储占用、标签管理、导出入口 |
| `/plan/new` | `app/plan/new.tsx` | 新建 / 编辑计划 |
| `/plan/[planId]` | `app/plan/[planId]/index.tsx` | 计划详情：统计、参考视频、镜头清单 |
| `/plan/[planId]/reference/[refId]` | 同名文件 | 参考视频拆解：胶片条设入点/出点、命名；编辑只改名称和标签 |
| `/plan/[planId]/select-clips` | 同名文件 | 多选参考镜头并汇总进计划 |
| `/plan/[planId]/shoot/[shotId]` | 同名文件 | 拍摄执行：参考全屏循环、清屏、八档倍速、上滑看素材、系统相机、小窗提词 |
| `/plan/[planId]/archive` | 同名文件 | 归档与导出 |
| `/tags` | `app/tags.tsx` | 标签增删改查 |

## 核心流程

1. **建计划**：`store.createPlan` → `db.plans` 头部插入 → 首页 Hero/列表读 `planStats`。
2. **导入参考视频**：`lib/video.pickVideoFromLibrary` 取相册视频 → `importReferenceFile` 复制到
   `Documents/Slate/plans/<planId>/references/<refId>.<ext>` → 入库。
3. **拆参考镜头**：拆解页只有一路 `LoopVideo`。胶片条播放头固定，滑动按 pageX 差值改时间。分别设入点和出点，保存时 `spanRange` 再 `checkRange`（最短 33 毫秒，且不越界）。命名卡复用胶片条，当前帧是缩略图，不创建第二路播放器。保存后从出点继续播放，下一段入点不自动接上。编辑已保存镜头只改名称和标签。区间是**元数据**，不裁剪视频。
   更新于 2026-12-07，关联 FEAT-2026-12-07-frame-accurate-reference-cut。
4. **汇总镜头**：`select-clips` 多选 → `store.promoteClips` 按 `nextShotIndex` 生成连续 `Shot.index`。
5. **拍摄**：进入 `shoot/[shotId]` 后，参考片段用 `LoopVideo(startMs,endMs)` 铺满屏幕循环。倍速只作用于这一路参考，默认 1，离开本页或换镜头回到 1；打开系统相机再回来保持当前倍速。清屏只留「退出清屏」和「拍摄」。素材默认不挂载，上滑打开。拍摄仍走 `lib/camera.captureVideo`，再由 `storeCapture` 复制到 `shots/<shotId>/<时间戳>.mp4` → `store.addMaterial` 置顶。
   更新于 2026-12-07，关联 FEAT-2026-12-07-reference-fullscreen-compare-speed。
6. **归档导出**：`domain/exportTree.buildExportTree` 产出「计划名/序号_镜头名/序号_序号.ext」→
   `lib/zip.writeZip` 流式打包 → `expo-sharing` 调系统分享。

## 数据与契约

- `Db`（`src/domain/types.ts`）：`schemaVersion: 1`，含 plans / references / clips / shots / materials / tags。
- 持久化：`Documents/Slate/db.json`，写入走 `tmp → prev → 正式` 原子替换（`src/lib/fs.ts`）。
- 目录：磁盘用 id 命名；「序号_镜头名」只出现在导出包与归档页展示。
- 导出：ZIP 内保留目录条目（空镜头在 PC 上仍是空文件夹）。

## 关键逻辑

### `removePlan(db, planId)` / `removeReference(db, referenceId)`

- 输入：db 快照 + 目标 id
- 输出：新 db + 被删除的 refIds / shotIds（供上层删文件）
- 副作用：无（纯函数）
- 调用方：`store.deletePlan` / `store.deleteReference`

### `writeZip(outFile, entries, onProgress)`

- 输入：目标 File、条目列表（`name` + 可选 `uri`）
- 行为：`fflate` 的 `Zip` + `ZipPassThrough`，按 64KB 流式读、写；目录条目写 0 字节
- 失败：抛错，调用方删除半成品 zip

### `openSystemCamera()` / `storeCapture()`

- 行为：拍摄页不再调用 `launchCameraAsync`。Android 用 `android.media.action.VIDEO_CAMERA` 打开系统相机 App，不接收录像结果。iOS 只提示去系统相机拍摄。
- 入库：用户从相册亲手选中原片。iOS 使用 `VideoExportPreset.Passthrough`。Android 的 `content` 地址走 `original-media-copy`，请求原始格式。
- 返回：取消选择不入库。拷贝失败会删除半截文件。

更新于 2026-12-07，关联 FEAT-2026-12-07-native-camera-original-footage。

## 自测与回归

```powershell
npm run typecheck   # tsc --noEmit
npm run lint        # expo lint
npm run test        # vitest：领域 + store + zip + export + 权限
npm run test:ui     # jest-expo：6 个主屏渲染
npm run test:all    # 两条一起跑
```

真机清单：`.ai/notes/self-test-manual.md`（11 组，相机/导出/视觉需人工）。

## 风险与注意事项

- iOS 不能从系统相机 App 直接取回原文件。拍摄正片改为用户在系统相机里按参数拍完，再从相册手选导入。Android 可以打开相机 App，但文件同样要手选。
- 录制中无法叠加提词，提词只在 App 页内可见。
- 缩略图为占位块（`expo-video-thumbnails` 在 SDK 58 无可用版本）。
- 参考镜头依赖源视频副本；副本被清理则镜头失效。

## last_validated

- date: 2026-12-01
- commit: unknown（尚未提交）
