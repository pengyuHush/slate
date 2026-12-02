# 成片 · Slate 拍摄计划助手

> 功能技术说明。Spec：`FEAT-2026-12-01-shooting-plan-assistant`。最后更新：2026-12-01。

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
| `/plan/[planId]/reference/[refId]` | 同名文件 | 参考视频拆解：播放、时间轴、标记起点、截取、命名/编辑镜头 |
| `/plan/[planId]/select-clips` | 同名文件 | 多选参考镜头并汇总进计划 |
| `/plan/[planId]/shoot/[shotId]` | 同名文件 | 拍摄执行：循环参考、系统相机、素材列表、小窗提词 |
| `/plan/[planId]/archive` | 同名文件 | 归档与导出 |
| `/tags` | `app/tags.tsx` | 标签增删改查 |

## 核心流程

1. **建计划**：`store.createPlan` → `db.plans` 头部插入 → 首页 Hero/列表读 `planStats`。
2. **导入参考视频**：`lib/video.pickVideoFromLibrary` 取相册视频 → `importReferenceFile` 复制到
   `Documents/Slate/plans/<planId>/references/<refId>.<ext>` → 入库。
3. **拆参考镜头**：`LoopVideo` 播放（`loopRange=false`），点「标记起点」记录 `markStartMs`，
   点「截取此刻」用 `resolveCutRange` 算区间 → `checkRange` 校验（≥800ms 且不越界）后主视频暂停。
   新建命名卡可拖起止点，小窗用另一个暂停的 `LoopVideo` 显示正在拖的一端 → 命名+标签 → `store.createClip`。
   保存后播放头停在本次终点。区间是**元数据**，不裁剪视频。
   更新于 2026-12-02，关联 FEAT-2026-12-02-clip-cut-pause-and-precise-trim。
4. **汇总镜头**：`select-clips` 多选 → `store.promoteClips` 按 `nextShotIndex` 生成连续 `Shot.index`。
5. **拍摄**：`shoot/[shotId]` 用 `LoopVideo(startMs,endMs)` 循环参考 → `lib/camera.captureVideo`
   调系统相机 → `storeCapture` 复制到 `shots/<shotId>/<时间戳>.mp4` → `store.addMaterial` 置顶。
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

### `captureVideo()`

- 行为：请求相机权限（拒绝抛 `PermissionDeniedError`）→ `launchCameraAsync({ mediaTypes: ['videos'] })`
- 返回：`CaptureResult | null`（取消为 null）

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

- iOS 不允许第三方 App 拉起系统相机后取回文件，因此用 `launchCameraAsync`（系统相机面板）。
- 录制中无法叠加提词，提词只在 App 页内可见。
- 缩略图为占位块（`expo-video-thumbnails` 在 SDK 58 无可用版本）。
- 参考镜头依赖源视频副本；副本被清理则镜头失效。

## last_validated

- date: 2026-12-01
- commit: unknown（尚未提交）
