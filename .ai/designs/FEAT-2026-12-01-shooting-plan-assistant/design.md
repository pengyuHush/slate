# Design: FEAT-2026-12-01-shooting-plan-assistant

- spec_id: FEAT-2026-12-01-shooting-plan-assistant
- version: 0.1.0
- status: DESIGN_IN_REVIEW
- author: lead（AI）
- date: 2026-12-01
- 设计依据：`.ai/specs/FEAT-2026-12-01-shooting-plan-assistant.yaml`、`.ai/clarification/FEAT-2026-12-01-shooting-plan-assistant.context.yaml`、`.ai/spec-assets/FEAT-2026-12-01-shooting-plan-assistant/{manifest.yaml,ui-design/design-spec.md,ui-design/design-variables.json}`

## 1. 背景与目标

一句话：做一个 iOS/Android 通用的单机 App，把「热点视频 → 参考镜头 → 按镜头拍摄 → 素材按镜头归档导出」串成一条流水线。

设计范围 IN：

- 6 个主屏 + 4 个补齐页的路由、组件、交互。
- 本地数据模型与持久化。
- 参考视频导入与副本管理、参考镜头区间模型、多选汇总。
- 系统相机拍摄往返、素材落盘与归档目录结构、zip 导出。
- 设计 token 落地。

设计范围 OUT（不重复 Spec 的功能描述，只列设计边界）：

- 不做视频转码/物理裁剪，不引入 ffmpeg。
- 不做后端/云同步/账号。
- 不做 Android/iOS 原生工程提交（走 Expo CNG，`ios/`、`android/` 不入库）。
- 不做单元测试框架选型以外的 CI。

**现状基线（强制声明）**：`D:\fshot` 在 Spec 创建时为空目录（只有本次新建的 `.ai/`）。因此本文所有路径均为「新建」，没有任何「现有代码」可复用。这一点已在第 4、5 章逐项标注。

## 2. 技术选型与权衡

### 2.1 跨端框架：React Native + Expo（已由用户确认）

| 方案 | 优 | 劣 | 结论 |
| --- | --- | --- | --- |
| **Expo SDK 58 + TypeScript** | 本机只有 Node，`npx expo start` + Expo Go 即可真机跑；CNG 出包；`expo-video`/`expo-image-picker`/`expo-file-system` 都在 Expo Go 内置 | 退出 Expo Go（如自研原生模块）需要 dev build | **采用** |
| Flutter | 性能与自绘一致性好 | 本机无 Flutter/Java/Android SDK，装环境成本高；录像与文件 API 同样要写 platform channel | 否 |
| Capacitor + Web | Web 复用 | 本地大视频 seek、文件系统、相册导入在 WebView 里受限 | 否 |

### 2.2 参考镜头存储：元数据区间 vs 物理裁剪

| 方案 | 优 | 劣 |
| --- | --- | --- |
| **元数据区间**（`sourceId + startMs + endMs`） | 零转码、秒级生成、不占额外空间、可反复微调 | 依赖源视频副本；跨 App 分享单个镜头需另做导出 |
| 物理裁剪（ffmpeg） | 镜头是独立文件 | 需 `ffmpeg-kit` 类原生库（Expo Go 不可用）、每个镜头转码耗时与发热、体积翻倍 |

**决策：元数据区间。** 依据：澄清结论 F2「不物理裁剪」，且首版没有「单独导出参考镜头」需求。播放侧用 `player.currentTime` seek 到 `startMs`，`timeUpdate` 事件到 `endMs` 时回跳，实现「循环播放该区间」。

### 2.3 本地持久化：JSON 快照 vs SQLite vs AsyncStorage

| 方案 | 优 | 劣 |
| --- | --- | --- |
| **JSON 快照 + 原子替换** | 零 schema 迁移成本、可直接肉眼检查、`expo-file-system` 即可 | 全量重写；并发写需串行化 |
| expo-sqlite | 事务、部分更新、大数据量 | 首版数据量（百级记录）用不到；多一层 SQL 与迁移代码 |
| AsyncStorage | 简单 KV | Android 单值有大小限制，不适合整库快照；也不适合二进制 |

**决策：JSON 快照。** 数据量估算：一个计划 ≈ 2 条参考视频 + 12 个镜头 + 60 条素材 ≈ 几十 KB，全量重写代价可忽略。
写入策略：`zustand` 变更 → 300ms debounce → 写 `db.json.tmp` → `move` 覆盖 `db.json`（expo-file-system 的移动是原子替换语义），失败保留旧文件并在 UI 提示。

### 2.4 导出打包：流式 ZIP（store 模式）

| 方案 | 优 | 劣 |
| --- | --- | --- |
| `react-native-zip-archive` | 原生、快、稳 | 需要 prebuild/dev build，Expo Go 不可用，违背「扫码即用」 |
| `fflate` 整包 `zipSync` | 代码最少 | 全部内容进内存，几百 MB 必 OOM |
| **自研/`fflate` 流式 ZIP + `ZipPassThrough`** | 视频已是压缩格式，store 模式无需 deflate；分块读、分块写，内存只占一个 chunk | 需要自己守 CRC32/中央目录（用 fflate 的流式 API 时它已处理） |
| 不打包，直接暴露目录 | 零代码 | Android 无「共享整个目录」能力，体验断裂 |

**决策：`fflate` 流式 `Zip` + `ZipPassThrough`，输出写文件。** 每个素材按 64KB chunk 读入并 push，输出 chunk 落盘，内存峰值 ≈ chunk 大小。
备选回退：若 Coder 阶段发现 `expo-file-system` 的 FileHandle 分块写入不可用，则退化为「单文件 ≤ 80MB 时用整文件缓冲」，并在导出页提示「单次导出上限 500MB」，超限提示分批。

### 2.5 相机：系统相机（已由用户确认）

`ImagePicker.launchCameraAsync({ mediaTypes: ['videos'], videoMaxDuration: 0, allowsEditing: false, videoQuality: HIGH })`。
不选 `expo-camera`：澄清结论要求「原相机」体验；`expo-camera` 是 App 内自绘相机，与决策冲突。
已知代价：录制中无法叠加提词（已记录为限制），且 Android 上 `MainActivity` 可能被系统回收 → 必须处理 `getPendingResultAsync()` 恢复。

### 2.6 缩略图

`expo-video-thumbnails` 的 `getThumbnailAsync(uri, { time })` 生成 JPG 到 cache，再复制到 `FShot/thumbs/` 持久化。
备选：`player.generateThumbnailsAsync()` 只返回原生图片引用，不能落盘给列表复用，故不采用。

## 3. 整体架构

```mermaid
flowchart TD
  subgraph UI["app/ 路由层（expo-router）"]
    T1["(tabs)/index 首页"]
    T2["(tabs)/library 镜头库"]
    T3["(tabs)/materials 素材"]
    T4["(tabs)/me 我的"]
    P1["plan/[planId] 计划详情"]
    P2["plan/[planId]/reference/[refId] 参考视频拆解"]
    P3["plan/[planId]/select-clips 选择参考镜头"]
    P4["plan/[planId]/shoot/[shotId] 拍摄执行"]
    P5["plan/[planId]/archive 素材归档"]
    P6["plan/new 新建/编辑计划"]
    P7["tags 标签管理"]
  end
  subgraph S["src/store（zustand）"]
    ST["useStore：plans / refs / clips / shots / materials / tags"]
  end
  subgraph D["src/domain"]
    DM["纯函数：镜头排序、区间校验、导出目录命名、统计"]
  end
  subgraph L["src/lib"]
    FS["fs.ts 沙盒目录与原子写"]
    VID["video.ts 导入/缩略图/时长"]
    CAM["camera.ts launchCameraAsync + pending 恢复"]
    ZIP["zip.ts 流式打包"]
    FMT["format.ts 秒/字节/日期"]
  end
  UI --> S
  UI --> D
  S --> FS
  L --> S
  VID --> FS
  CAM --> FS
  ZIP --> FS
```

模块职责：

| 模块 | 职责 | 现状 |
| --- | --- | --- |
| `app/` | 路由与页面装配，只做「取数据 + 渲染 + 派发 action」 | 新建 |
| `src/store/` | 单一 store，含持久化中间层；所有写操作走 action | 新建 |
| `src/domain/` | 无副作用的纯函数（排序、schema 校验、导出命名） | 新建 |
| `src/lib/fs.ts` | 目录常量、ensureDir、原子写、递归删、容量统计 | 新建 |
| `src/lib/video.ts` | 导入副本、缩略图、时长兜底探测 | 新建 |
| `src/lib/camera.ts` | 拍摄与 pending 恢复、文件搬运 | 新建 |
| `src/lib/zip.ts` | 流式 ZIP | 新建 |
| `src/components/` | 设计稿组件（TagChip、ClipCard、PrimaryButton、TabItem、PlanRow、MaterialRow、VideoPlayerCard、Timeline…） | 新建 |
| `src/theme/` | tokens + 排版 | 新建 |

依赖方向：`app → components/store/domain/lib`，禁止 `lib → app`、禁止组件直接读写文件系统。

## 4. 核心接口契约

> 全部为新建。路径统一相对仓库根。

### 4.1 领域类型（新建 `src/domain/types.ts`）

```ts
export type Id = string;                 // 本地生成：时间戳36进制 + 随机后缀

export interface Tag { id: Id; name: string; color?: string; builtin: boolean; createdAt: number }

export interface Plan {
  id: Id; title: string; episode?: string; description?: string;
  createdAt: number; updatedAt: number;
}

export interface ReferenceVideo {
  id: Id; planId: Id; title: string; uri: string; thumbUri: string | null;
  durationMs: number; width: number; height: number; createdAt: number;
}

export interface Clip {
  id: Id; referenceId: Id; name: string; startMs: number; endMs: number;
  tagId: Id | null; createdAt: number;
}

export interface Shot {
  id: Id; planId: Id; index: number; name: string; tagId: Id | null;
  referenceId: Id; startMs: number; endMs: number;
  note?: string; createdAt: number;
}

export interface Material {
  id: Id; shotId: Id; uri: string; durationMs: number; sizeBytes: number;
  createdAt: number; favorite: boolean;
}

export interface Db {
  schemaVersion: 1;
  plans: Plan[]; references: ReferenceVideo[]; clips: Clip[];
  shots: Shot[]; materials: Material[]; tags: Tag[];
}
```

### 4.2 store action 契约（新建 `src/store/index.ts`）

| action | 签名 | 副作用 | 失败返回 |
| --- | --- | --- | --- |
| `createPlan` | `(input: {title:string; episode?:string; description?:string}) => Id` | 写 db | 抛 `StoreError` |
| `updatePlan` | `(id, patch) => void` | 写 db | id 不存在时 no-op + 警告日志 |
| `deletePlan` | `(id) => Promise<void>` | 级联删文件（refs/materials/thumbs）+ 写 db | 文件删除失败仍删记录，返回残留路径列表 |
| `importReference` | `(planId, asset:{uri,durationMs,width,height,fileName}) => Promise<Id>` | 复制副本 + 缩略图 + 写 db | 抛错，UI 提示 |
| `deleteReference` | `(id) => Promise<void>` | 删副本 + 其下 clips | — |
| `createClip` | `(refId, {startMs,endMs,name,tagId}) => Id` | 写 db | 区间非法抛错 |
| `updateClip` / `deleteClip` | | 写 db | — |
| `promoteClips` | `(planId, clipIds: Id[]) => {added:number; skipped:number}` | 生成 Shot，序号取 `max(index)+1` 递增，不复用 | — |
| `addMaterial` | `(shotId, file:{uri,durationMs,sizeBytes}) => Id` | 搬文件到镜头目录 + 写 db | 抛错 |
| `toggleFavorite` / `deleteMaterial` | | 写 db（deleteMaterial 同时删文件） | — |
| `createTag` / `updateTag` / `deleteTag` | | 删标签时把引用它的 `clips/shots.tagId` 置 null | 重名抛错 |

### 4.3 导出契约（新建 `src/lib/export.ts`）

```ts
export interface ExportNode { dirName: string; files: { name: string; uri: string; size: number }[] }
export function buildExportTree(db: Db, planId: Id): ExportNode[]   // 纯函数，可单测
export async function exportPlanToZip(planId: Id, onProgress?: (p:number)=>void): Promise<{ zipUri: string; bytes: number }>
```

目录命名规则（纯函数 `buildExportTree`）：

- 根：`<sanitize(plan.title)>`（去掉 `/:*?"<>|` 与首尾空格，空则 `拍摄计划`）
- 子目录：`${String(shot.index).padStart(2,'0')}_${sanitize(shot.name)}`
- 文件名：`${shot.index}_${shotSeq}.mp4`，`shotSeq` 为该镜头内按 `createdAt` 升序的序号
- 没有素材的镜头输出空目录（ZIP 里用 `目录/` 条目表达）

### 4.4 文件系统契约（新建 `src/lib/fs.ts`）

| 常量 | 值 | 说明 |
| --- | --- | --- |
| `ROOT` | `Paths.document/FShot` | App 文档目录 |
| `DB_FILE` | `ROOT/db.json` | 数据快照 |
| `PLANS_DIR` | `ROOT/plans` | 按计划隔离 |
| `planDir(planId)` | `PLANS_DIR/<planId>` | |
| `refDir(planId)` | `<planDir>/references` | 参考视频副本 + 同名 .jpg 缩略图 |
| `shotDir(planId, shotId)` | `<planDir>/shots/<shotId>` | 拍摄素材 |
| `exportDir(planId)` | `<planDir>/exports` | zip 输出 |
| `THUMBS_DIR` | `ROOT/thumbs` | 素材缩略图 |

## 5. 数据模型

### 5.1 存储形态

单文件 `FShot/db.json`，结构即 `Db`。无索引（数组遍历，规模 ≤ 千级）。外键用字符串 id；不做级联约束，由 store action 维护一致性。

### 5.2 不变量（store 必须保证，自测要覆盖）

1. `Shot.index` 在同一 `planId` 内唯一且从 1 递增；删除镜头不重排已有序号。
2. `Shot` 引用 `Clip` 的区间是创建时的快照，之后改 clip 不影响已汇总 shot。
3. `Clip` 的 `0 ≤ startMs < endMs ≤ reference.durationMs`（允许 50ms 容差）。
4. `Material` 的 `uri` 必须位于 `shotDir` 内。
5. 所有 `uri` 都是 `file://` 绝对路径，不存 `content://` 或 `ph://`。

### 5.3 目录与数据的对应关系

```text
Documents/FShot/
  db.json
  thumbs/<materialId>.jpg
  plans/<planId>/
    references/<refId>.<ext>
    references/<refId>.jpg
    shots/<shotId>/<ts>.mp4
    exports/<planTitle>.zip
```

设计取舍：**磁盘用 id 命名，导出才用「序号_镜头名」**。理由：镜头改名是高频操作，改名即移动目录会带来大批 IO 失败点；验收要求的「按镜头名称保存」在导出产物与归档页展示层满足。

### 5.4 Schema 版本

`Db.schemaVersion = 1`。启动时若读到更大版本或解析失败 → 备份为 `db.corrupt-<ts>.json` 并以空库启动，同时弹出恢复提示（不静默丢数据）。

## 6. 关键流程时序

### 6.1 导入参考视频

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as 计划详情页
  participant M as lib/video
  participant FS as lib/fs
  participant T as expo-video-thumbnails
  participant S as store
  U->>P: 点击「导入视频」
  P->>P: requestMediaLibraryPermissionsAsync()
  P->>U: launchImageLibraryAsync({mediaTypes:['videos']})
  U-->>P: asset{uri,duration,width,height,fileName}
  P->>M: importReferenceFile(planId, asset)
  M->>FS: ensureDir(refDir) + copy(asset.uri → refDir/<id>.<ext>)
  M->>T: getThumbnailAsync(copyUri,{time:300})
  T-->>M: thumbUri(cache)
  M->>FS: copy(thumbUri → refDir/<id>.jpg)
  M-->>S: dispatch addReference(record)
  S-->>P: 列表刷新
```

### 6.2 截取参考镜头（循环播放 + 区间落库）

```mermaid
sequenceDiagram
  participant U as 用户
  participant V as VideoPlayerCard
  participant PL as expo-video player
  participant S as store
  U->>V: 点「标记起点」
  V->>PL: 读 currentTime*1000 → markStartMs
  U->>V: 点「截取此刻」
  V->>PL: 读 currentTime*1000 → nowMs
  V->>V: 校验 nowMs-markStartMs ≥ 800ms
  V->>U: 弹出命名卡（自动编号 = 现有 clips+1）
  U->>V: 输入名称 / 选标签 / 保存
  V->>S: createClip({startMs:markStartMs,endMs:nowMs,name,tagId})
  S-->>V: 时间轴新增 Segment，markStartMs 重置为 nowMs
```

### 6.3 拍摄往返

```mermaid
sequenceDiagram
  participant U as 用户
  participant P as 拍摄执行页
  participant C as lib/camera
  participant OS as 系统相机
  participant S as store
  U->>P: 点「拍摄 · 打开原相机」
  P->>C: captureVideo({shotId})
  C->>OS: launchCameraAsync({mediaTypes:['videos'],allowsEditing:false})
  OS-->>C: asset{uri,duration,fileSize}
  C->>C: 复制到 shotDir/<ts>.mp4
  C->>S: addMaterial(shotId,{uri,durationMs,sizeBytes})
  S-->>P: 素材列表置顶 + 写入 thumbs/<id>.jpg
  P->>P: 返回前台时 player.play() 继续循环参考
```

Android 冷启动补偿：`app/_layout.tsx` 挂载时调用 `ImagePicker.getPendingResultAsync()`，若拿到视频则补记到「上一次活跃镜头」（存在 `db.lastShootShotId`）。

### 6.4 导出

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as 归档页
  participant E as lib/export
  participant Z as fflate Zip
  participant FS as file handle
  A->>E: exportPlanToZip(planId)
  E->>E: buildExportTree(db) → 目录/文件清单
  loop 每个文件（chunk 64KB）
    E->>FS: read chunk
    E->>Z: push chunk（ZipPassThrough）
    Z-->>FS: ondata chunk 写 zip
  end
  E->>Z: end() → 中央目录
  E->>U: Sharing.shareAsync(zipUri, {mimeType:'application/zip'})
```

## 7. 可扩展点

| 扩展点 | 设计 | 为什么留 |
| --- | --- | --- |
| 存储后端 | `src/lib/fs.ts` 与 `src/store/persist.ts` 之间只有 `loadDb()/saveDb()` 两个函数 | 以后换 SQLite 只改这两个 |
| 相机实现 | `lib/camera.ts` 暴露 `captureVideo(shotId): Promise<CaptureResult>` | 以后换 `expo-camera`（可叠提词）不改页面 |
| 导出格式 | `lib/export.ts` 暴露 `buildExportTree` 纯函数 + `exportPlanToZip` | 以后加「按镜头分卷」「只导收藏」 |
| 标签体系 | `Tag` 表 + `tagId` 外键 | 以后加多标签、颜色、排序 |
| 参考镜头来源 | `Clip.referenceId` 已支持多视频 | 以后接「系统内录屏」也只需新 ReferenceVideo |

## 8. 降级 / 边界 / 异常

| 场景 | 处理 |
| --- | --- |
| 相册权限拒绝 | 顶部 inline 提示 + 「去设置」按钮（`Linking.openSettings()`），不弹空白页 |
| 相机权限拒绝 | 同上；按钮回到可用态，不卡 loading |
| Android MainActivity 被回收 | 启动时 `getPendingResultAsync()` 补偿；`lastShootShotId` 兜底 |
| 视频时长未知（`duration == null`） | 用 silent player 探测 `sourceLoad.duration`；仍失败则拒绝导入并提示 |
| 源视频解码失败 | `statusChange == 'error'` → 在拆解页显示「该视频无法解码（可能是 HEVC/DRM）」并允许换文件 |
| 存储空间不足 | 写入前 `Paths.availableDiskSpace` 粗检（阈值 200MB），不足提示后中止当前操作 |
| db.json 损坏 | 见 5.4，备份后空库启动 |
| 导出中途失败 | 删除半成品 zip，保留源素材，提示重试 |
| 参考视频副本被系统清理 | 列表行标「源文件丢失」，允许重新导入并重建 clips（提示会丢失区间） |
| 同一视频重复导入 | 按 `fileName + size` 去重提示，允许强制导入 |

## 9. 验收映射

| # | acceptance_criteria | 由谁满足 |
| --- | --- | --- |
| 1 | 创建计划并出现在列表/进行中 | `app/plan/new.tsx` + `store.createPlan` + `(tabs)/index` |
| 2 | 导入 ≥2 个本地视频并显示 | `lib/video.importReferenceFile` + `plan/[planId]` 参考视频区块 |
| 3 | 标记起点/截取此刻生成带区间镜头并可命名选标签 | `plan/[planId]/reference/[refId]` + `store.createClip` |
| 4 | 镜头列表展示/改名/改标签/删除 | `store.updateClip/deleteClip` + ClipRow |
| 5 | 标签管理增查改删并回显 | `app/tags.tsx` + `store.*Tag` |
| 6 | 多选 ≥2 视频的 ≥3 镜头加入计划，序号连续不重复 | `plan/[planId]/select-clips` + `store.promoteClips` + 不变量 1 |
| 7 | 参考区间循环播放、可暂停重播、不越界 | `components/VideoPlayerCard` 的 `timeUpdate` 守卫 |
| 8 | 点拍摄开系统相机，返回后素材置顶 | `lib/camera.captureVideo` + `store.addMaterial` |
| 9 | 素材可播放/收藏/删除（二次确认） | MaterialRow + `store.toggleFavorite/deleteMaterial` |
| 10 | 归档页按「序号_镜头名」列目录，0 素材镜头也显示 | `buildExportTree` + `plan/[planId]/archive` |
| 11 | 导出 zip 并调起分享，结构正确 | `lib/export.exportPlanToZip` + `expo-sharing` |
| 12 | iOS/Android 全流程可跑 | Expo Go 双端自测清单（Self Test 阶段给出步骤） |
| 13 | 六页面视觉与设计稿一致 | `src/theme/design.ts` + 组件规格（design-spec.md） |

## 10. 风险与未决问题

| # | 风险 | 影响 | 缓解 |
| --- | --- | --- | --- |
| R1 | `expo-file-system` 58 的 `FileHandle` 分块读写细节与文档不完全一致 | 导出实现可能需改写 | Coder 第一阶段先看安装后的 `.d.ts` 再定实现；备选见 2.4 |
| R2 | `expo-video` seek 精度（关键帧）导致镜头首帧偏几百毫秒 | 参考循环「起手」画面不准 | 用 `seekTolerance` 收紧；提示可用「标记起点」手动校正 |
| R3 | Android 系统相机 App 差异（部分机型不支持 `videoMaxDuration`、返回 `content://`） | 素材取不到 | `copyAsync` 前后统一 `File` 转换；失败给明确提示 |
| R4 | 大量素材时列表卡顿 | 体验 | `FlatList` + 缩略图落盘，不在列表内挂 VideoView |
| R5 | 首版无自动化 UI 测试，只能靠自测清单 | 回归风险 | Self Test 落一份可复现的手工清单 + 关键纯函数单测（`buildExportTree`、区间校验、序号生成） |

### Round 1 评审结论（已收敛）

| # | 决议 | 影响 |
| --- | --- | --- |
| ADR-01 | 删除为**硬删除** + 二次确认，不做回收站 | 保持第 4.2 `deletePlan/deleteMaterial` 与第 8 章；不引入 `deletedAt` 字段 |
| ADR-02 | 导出包**只含视频与目录结构**，不附带 `plan.json` | 第 4.3 契约不变（`buildExportTree` 只产出视频节点）；第 11 章「导出参考清单」仍属 OUT |
| ADR-03 | 落盘文件名用 **id**，「序号_镜头名」只出现在导出目录与归档页展示 | 保持第 5.3；改名不触发文件移动 |
| ADR-04 | 首版镜头素材**只支持视频**，不支持照片 | `Material` 不引入 `kind` 字段；如后续要加，按第 7 章扩展点新增 |

仍未决（不阻塞编码，Planner/Coder 阶段可定）：

1. 参考镜头最短时长 800ms 与自动编号规则（当前视频镜头数 + 1）是否够用——首版按此实现，后续可调常量。
2. 导出单次上限：首版不设硬上限，但导出页在 `> 500MB` 时给出「可能较慢」提示。

## 11. 非本期（OUT）与扩展占位

- 不做画面裁剪、变速、配乐、字幕。
- 不做多设备同步、导入他人计划包。
- 不做 App 内自建相机（占位 `lib/camera.ts` 已隔离）。
- 不做「参考镜头单独导出为视频文件」（占位 `buildExportTree` 已支持加节点）。

## 回滚预案

- 功能级：`src/lib/camera.ts`、`src/lib/zip.ts` 为独立模块，出问题可整体替换实现而不动页面。
- 数据级：`db.json` 每次写入前保留上一版为 `db.prev.json`；启动失败可手工回退。
- 交付级：本 Spec 不修改任何既有系统（greenfield），回滚 = 删除本轮新增文件，不影响其他仓库。
