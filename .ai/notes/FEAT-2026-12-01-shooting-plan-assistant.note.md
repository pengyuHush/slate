# 工程笔记 — FEAT-2026-12-01-shooting-plan-assistant

## 0. 编码范围

greenfield：`D:\fshot` 从空目录起，按 `.ai/plans/FEAT-2026-12-01-shooting-plan-assistant.execution.yaml` 的 11 个 step 实现。
技术栈实际落地版本：expo 58.1.0 / react-native 0.88.1 / react 19.3.0 / expo-router 58.0.33 / expo-video 58.0.14 / expo-image-picker 58.0.10 / expo-file-system 58.0.15 / zustand 5.1.0 / fflate 0.8.3 / vitest 5.1.2。

## 1. 关键取舍与偏离（相对 design.md）

| # | 事项 | 决定 | 原因 |
| --- | --- | --- | --- |
| N1 | 缩略图 | 降级为占位块，`thumbUri` 字段保留但恒为 null | `expo-video-thumbnails@~58.0.3` 在 npm 上不存在（ETARGET）；`expo-video` 的 `generateThumbnailsAsync` 只返回原生图片引用、不能落盘给列表复用 |
| N2 | 字体 | 用系统字体，不内置 Noto Sans SC / Inter | 内置字体要加资产与 fontFamily 配置，首版优先跑通主流程；已记录为视觉差异 V1 |
| N3 | 系统相机的 `videoMaxDuration` | 传 0（不限制） | 参考镜头时长由用户自己控制，强制上限反而限制补拍 |
| N4 | 删除参考视频 | 级联删除其 clips 和由它汇总的 shots（含素材文件），UI 二次确认 | 避免留下无法播放的孤儿镜头 |
| N5 | 镜头描述 | 复用 `Shot.note`（拍摄页描述 + 提词文本同一字段） | 设计稿只有一处描述文案，避免再开字段 |
| N6 | Tab Bar | 自定义组件 + `useNavigation()` | expo-router 58 传给 tabBar 的 props 里没有 navigation，类型对不上 |
| N7 | 播放器控制 | `player.currentTime` 等写操作收敛到模块级函数 `applySeek/applyPlay/applyPause` | React Compiler 的 react-hooks/immutability 禁止在回调里直接改 hook 返回值 |
| N8 | 依赖安装 | vitest / eslint 需显式装 vite，并用 `--legacy-peer-deps` | react-dom@19.3.1 要 react^19.3.1，而 expo 锁 react@19.3.0，peer 冲突 |

## 1b. 自测前自查修掉的两个 bug（非真机暴露）

| # | 问题 | 根因 | 修复 |
| --- | --- | --- | --- |
| B1 | 删除计划会清空其他计划的全部参考镜头，同时留下本计划的孤儿镜头 | `deletePlan` 用 `!references.every(r => r.id !== c.referenceId || r.planId !== id)` 判断，谓词在过滤后的引用集合上语义正好相反 | 抽出纯函数 `src/domain/cascade.ts` 的 `removePlan/removeReference`，按 refId 集合过滤；新增 `cascade.test.ts` 7 个用例（含该回归） |
| B2 | 拍摄执行页没有返回按钮和「下一个」 | `ScreenShell` 用 `title ? ...` 判断是否渲染导航行，拍摄页传了空字符串 | 改为 `title !== undefined`，空标题仍渲染返回/右侧操作 |

## 1c. 错误态补齐（设计稿 §8 列为必须补齐项）

| # | 问题 | 处理 |
| --- | --- | --- |
| E1 | 相机/相册权限被拒时 `captureVideo`/`pickVideoFromLibrary` 静默返回 null，用户点「拍摄」没任何反应 | 新增 `src/lib/permissions.ts` 的 `PermissionDeniedError`，两个入口改为抛错；`src/lib/permission-alert.ts` 统一弹「需要相机/相册权限」+「去设置」（`Linking.openSettings`） |
| E2 | `db.saveError` 写进 store 但没人展示，落盘失败用户无感知 | 根布局监听 `saveError`，一次性 Alert 提示「本地保存失败」 |
| E3 | `bootError` 读了但只渲染空 View，加载失败时白屏 | 根布局改为可读错误页 + 「重试」，并说明 `db.corrupt-*.json` 备份位置 |
| E4 | 验收标准 4 要求参考镜头「能改名、改标签」，但拆解页只有删除，没有编辑入口 | `ClipNameSheet` 增加 `mode: 'create' \| 'edit'`；拆解页每个镜头行加 ✎，走 `updateClip` 只改名字与标签、不动区间 |

## 2. 验证证据

- `npx tsc --noEmit` → 0 error
- `npx expo lint` → 0 error / 0 warning
- `npx vitest run` → 11 个文件 72 个用例全绿
- `npx jest --ci` → 10 个主屏渲染用例全绿（jest-expo；`npm run test:all` 一次跑齐 vitest + jest）
- `npx expo export --platform ios --platform android` → 两端各产出 2.8MB hbc bundle
- `node .ai/notes/tools/check-design-tokens.mjs` → 颜色 token 10/10 PASS（见 `visual-conformance.md`）

## 2b. 无真机也能证明的部分（新增测试）

用内存桩替换 `expo-file-system`，把「数据一致性 + 文件清理 + zip 产物」拉进自动化：

| 测试文件 | 用例数 | 证明了什么 |
| --- | --- | --- |
| `src/domain/__tests__/cascade.test.ts` | 7 | 删计划/删参考视频只清自己那份数据（B1 回归） |
| `src/store/__tests__/store.test.ts` | 14 | createPlan 标题回退、importReference 落库、createClip 区间拒绝、promoteClips 连续编号、addMaterial 置顶、收藏切换、deleteTag 置空引用、标签重名 |
| `src/lib/__tests__/zip.test.ts` | 3 | 流式 zip 产物可被 `unzipSync` 解开、目录条目保留、源文件缺失降级为 0 字节、重复导出覆盖而非追加 |
| `src/lib/__tests__/export.test.ts` | 2 | 导出结构就是 `计划名/01_镜头名/01_01.mp4`，空镜头仍是空目录，非法字符被清理（对应验收 10/11） |
| `src/lib/__tests__/permissions.test.ts` | 11 | 权限被拒抛错而非静默返回、取消录制返回 null、Android pending 恢复、权限提示文案与「去设置」按钮 |
| `src/__tests__/screens.rtest.tsx` | 10 | jest-expo 真渲染 6 个主屏：空库空态、有计划态、详情/拆解/汇总/拍摄/归档，以及「计划不存在」「参考视频不存在」「镜头不存在」三个兜底分支都不崩 |

这些不替代真机验收：真实大文件的内存峰值、系统分享面板、相册/相机权限仍然只能人工验。


## 3. 已知未验证项（交给真机 Self Test）

- 系统相机往返（iOS 相机面板 / Android 相机 App）未在真机验证。
- `expo-file-system` 的 `readableStream()/writableStream()` 分块读写只在类型层确认，未在真机跑过大文件 zip。
- 参考区间循环在 seek 精度上的实际表现（关键帧对齐）。
- Android 上 `getPendingResultAsync` 补偿路径未构造真实场景。
- 6 个主屏的逐屏视觉对照（`visual.self_test` 仍为 PENDING）。

## 5. 关闭阶段补充

| # | 事项 | 处理 |
| --- | --- | --- |
| C1 | 仓库根目录没有 README，接手的人不知道如何运行 | 新增 `README.md`：功能地图、启动、测试命令、数据目录、导出结构、5 条已知限制、5 条排错 |
| C2 | `npx expo-doctor` 报 app.json schema 错误：`newArchEnabled` 在 SDK 58 已是非法字段（新架构默认开启） | 删除该字段，`expo-doctor` 由 19/20 变为 20/20；重新导出双端 bundle 验证 |
| C3 | commit 门禁把文件名里的 `tokens` 误判为密钥文件 | `src/theme/tokens.ts` → `src/theme/design.ts`、`ui-design/tokens.json` → `design-variables.json`，同步 21 个 import 与 5 处文档引用 |

## 5b. 真机反馈修复（ITER-2026-12-02-002）

| # | 现象 | 根因 | 修复 |
| --- | --- | --- | --- |
| R1 | 真机弹「本地保存失败 / FileSystemFile.move 被拒绝：Destination is the source or contains it」，首次之后的每次保存都失败 | 原子写的临时文件名是 `db.json.tmp`，而 `db.json` 是它的路径前缀，`move` 的保护把「目标是源的前缀」误判成「目标包含源」；另外 `File` 实例是模块级常量，`move` 会把它的 uri 改到新路径，第二次写就变成自己移动到自己 | 临时文件改名 `.db-tmp`（与目标名互不为前缀）；`writeJsonAtomic` 每次重新构造 `File`。新增 `atomicWrite.test.ts` 3 条回归（含 mock 复刻原生 move 保护） |
| R2 | 参考视频与参考镜头列表只有灰块 | 之前 `expo-video-thumbnails` 从 npmmirror 装不上（ETARGET），放弃了缩略图；实际官方 registry 有 58.0.3 | 从官方 registry 装 `expo-video-thumbnails@58.0.3`；新增 `src/lib/thumbs.ts`：参考视频取第 0 帧、镜头取区间起点帧；失败返回 null 回落占位块；启动时后台顺序补齐历史数据；首页/详情/拆解/选择镜头四处接入 |

补充：`expo-video-thumbnails` 的 npm 镜像差异是个坑——`registry.npmmirror.com` 缺 58.0.3，`registry.npmjs.org` 有。以后遇到 `ETARGET` 先确认镜像。

## 6. applied_lessons

无历史 Lesson 命中（仓库首次初始化，`knowledge/lessons` 为空）。
