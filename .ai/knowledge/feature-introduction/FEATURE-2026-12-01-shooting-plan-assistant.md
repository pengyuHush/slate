---
schema_version: kdd-knowledge/v1
id: FEATURE-2026-12-01-shooting-plan-assistant
version: 0.2.3
title: 成片 · Slate 拍摄计划助手
document_type: feature
summary: 同步逐帧拆解、候选批量提取、拍摄入库、预览与离线输入。
repos:
- slate
modules:
- app/plan/[planId]/reference/[refId].tsx
- app/plan/[planId]/shoot/[shotId].tsx
- app/capture.tsx
- src/store/index.ts
- src/components/VoiceInput.tsx
symbols:
- src/domain/clip.ts#checkRange
- src/lib/shotAnalysis.ts#analyze
- src/store/index.ts#saveCandidates
- src/store/index.ts#addMaterials
contracts:
- 参考镜头只存区间，不转码
- 保存相册失败仍保留已入库录像
tags:
- slate
- video
authority: draft
valid_from: 0.2.3
valid_until: null
supersedes: []
refs:
- .ai/specs/DOC-2026-12-21-slate-0-2-3.yaml
- .ai/specs/BUG-2026-12-02-trim-end-scrub-flicker.yaml
- .ai/specs/BUG-2026-12-07-android-system-camera-permission-denied.yaml
- .ai/specs/BUG-2026-12-07-back-follows-history-not-hierarchy.yaml
- .ai/specs/BUG-2026-12-18-android-capture-gallery.yaml
- .ai/specs/FEAT-2026-12-07-dual-capture-entry.yaml
- .ai/specs/FEAT-2026-12-07-frame-accurate-reference-cut.yaml
- .ai/specs/FEAT-2026-12-07-native-camera-original-footage.yaml
- .ai/specs/FEAT-2026-12-07-reference-fullscreen-compare-speed.yaml
evidence:
- git main@0985b2a
- .ai/plans/DOC-2026-12-21-slate-0-2-3.execution.yaml
content_hash: sha256:89c9ae103fc333b6d0c805c5c3b401c9015020923ede6befc78a32f2d7be44fb
scope: single-repo
---

# 成片 · Slate 拍摄计划助手

更新于 2026-12-21，关联 DOC-2026-12-21-slate-0-2-3。依据本地 main 的 `0985b2a`（0.2.3）核对。本文为未合并的 draft，历史 Spec 保留当时的设计与验证记录。

从参考视频中选出想拍的片段，按计划逐镜头对照拍摄。参考镜头依赖沙盒内的源视频，拍摄素材有独立文件。归档时按镜头名组织目录。

## 入口与路由

| 路由 | 文件 | 作用 |
| --- | --- | --- |
| `/(tabs)` | `app/(tabs)/index.tsx` | 首页：进行中 Hero、计划列表、新建入口 |
| `/(tabs)/library` | `app/(tabs)/library.tsx` | 镜头库：跨计划预览、改名 |
| `/(tabs)/materials` | `app/(tabs)/materials.tsx` | 素材：跨计划聚合，可播放/取消收藏 |
| `/(tabs)/me` | `app/(tabs)/me.tsx` | 存储占用、标签管理、导出入口 |
| `/plan/new` | `app/plan/new.tsx` | 新建 / 编辑计划 |
| `/plan/[planId]` | `app/plan/[planId]/index.tsx` | 计划详情：统计、参考视频、镜头清单 |
| `/plan/[planId]/reference/[refId]` | 同名文件 | 参考视频拆解：手动选区、离线拆镜与批量提取、命名；编辑只改名称和标签 |
| `/plan/[planId]/select-clips` | 同名文件 | 多选参考镜头并汇总进计划 |
| `/plan/[planId]/shoot/[shotId]` | 同名文件 | 拍摄执行：参考全屏循环、清屏、八档倍速、上滑看素材、拍摄、相册多选、小窗提词 |
| `/plan/[planId]/archive` | 同名文件 | 归档与导出 |
| `/tags` | `app/tags.tsx` | 标签增删改查 |

| `/capture` | `app/capture.tsx` | iOS 内置相机，接收 planId 与 shotId |

## 建计划与拆镜

1. `createPlan` 创建计划。从相册选择视频后，`importReferenceFile` 复制到 `plans/<planId>/references/`。修改参考名称不改变文件路径。
2. 导入或首次打开已有视频时，`src/lib/shotAnalysis.ts#analyze` 按视频 ID 和创建时间复用任务，串行分析。缓存文件为 `shots-v2-<id>-<createdAt>.json`。原生解码返回帧时间与差异，`detectShots` 计算候选切点。分析中、缺模块、解码失败或超过 180000 帧时可手动拆解。
3. **手动选区**。时间轴粗定位，胶片条靠近切点 40 ms 内吸附。用逐帧按钮或帧小图越过吸附区。设入点、出点后可单独微调一端。区间采用 `[startMs, endMs)`，同一时刻不能成段。`checkRange` 对短于 33 ms 的正区间要求两端都在帧时间表内。
4. **单段保存**。选中候选可循环预览，和手动选区一样通过「确认选区」命名、加标签。`createClip` 保存区间和封面，勾选加入计划时再调用 `promoteClips`。只存参考镜头的片段可稍后跨视频多选汇总。同一计划内同一 clipId 只加入一次。
5. **批量提取**。双列候选复用拆解播放器，点画面预览，勾选决定保存范围，微调返回拆解页。`saveCandidates` 按原片顺序复用相同区间的镜头，补入尚未加入计划的项。新建项异步补封面。候选、胶片和帧小图共享串行抽帧队列，真机仍要观察长视频内存与解码耗时。

## 拍摄与素材

参考画面用 `LoopVideo` 循环播放，可清屏、调倍速或打开提词。倍速只影响本页参考播放。页面失焦时检查视频是否暂停，避免进入录制页后混入参考声音。

| 入口 | 文件来源 | 返回后 |
| --- | --- | --- |
| Android 去拍摄 | `recordWithSystemCamera` 先申请相机权限，再调用系统相机接收录像 | 确认后加入当前镜头，再用 MediaStore 写入 Movies/Slate。Android 9 及以下写相册需存储权限 |
| iOS 去拍摄 | `/capture` 用 AVFoundation 录制 MOV，需相机和麦克风权限 | 先加入镜头，再通过 PhotoKit 请求仅添加权限，保存原片后清理临时文件并返回 |
| 从相册中选取 | `pickVideosFromLibrary` 一次最多 10 条 | 按选择顺序导入，检查失败条数，不重复写回相册 |

两端都通过 `addMaterials` 将录像复制到当前镜头目录。新录像在列表顶部自动展示。取消录制不新增素材。相机权限被拒时可去设置，仍保留手动导入入口。`saveRecordingToGallery` 失败时提示用户，保留已入库的素材。删除镜头素材不删除独立的相册副本。

镜头库与素材页用 `MediaPreview` 分别预览参考区间和素材。归档时 `buildExportTree` 生成 `计划名/序号_镜头名/序号_序号.ext`，`writeZip` 打包后交给系统分享。检查实际文件扩展名，尤其是 MOV。

## 离线中文输入

计划、参考视频、镜头、标签和提词编辑复用 `VoiceInput`。轻点打字，长按 380 ms 启动识别，松手结束，最长 60 秒。首次授权打断手势后重新长按。识别结果先预览，再确认替换或追加，描述和提词追加时换行。取消后丢弃迟到结果，拒绝麦克风权限仍可打字。录音在内存中处理，模型准备见[项目总览](../overall-content/project-overview.md)。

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

## 回归入口

- `npm test` 覆盖区间边界、候选去重、队列、素材和导出。
- `npm run test:ui -- --ci --runInBand` 检查交互、拍摄返回与语音确认。
- [真机清单](../../notes/self-test-manual.md)覆盖系统权限、相册副本、逐帧效果和 ZIP 分享。
