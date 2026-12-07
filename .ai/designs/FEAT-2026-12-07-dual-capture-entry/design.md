# Design: FEAT-2026-12-07-dual-capture-entry

- spec_id: FEAT-2026-12-07-dual-capture-entry
- version: 0.2.0
- status: DESIGN_DRAFT

## 0. 元信息

- 作者：session-20261207-dual-capture
- 日期：2026-12-07
- 依据：`.ai/specs/FEAT-2026-12-07-dual-capture-entry.yaml`、`.ai/clarification/FEAT-2026-12-07-dual-capture-entry.context.yaml`
- 父规格：`.ai/specs/FEAT-2026-12-07-native-camera-original-footage.yaml`（已完成，不改旧文件）
- 相关教训：`LESSON-2026-12-07-system-camera-original-footage`、`LESSON-2026-12-02-local-player-heap-cap`

## 1. 背景与目标

拍摄页要把「一个导入入口」改成「去拍摄 + 从相册中选取」两个入口：Android 用系统相机默认参数直拍并自动入库；iOS 用 AVFoundation 自建相机默认 4K 60fps，支持少量参数，拍完自动入库；相册入口支持最多 10 条多选并保持原字节。

IN：

- 拍摄页底部两个入口按钮，两端一致。
- Android 系统相机直写 App 文件、自动入库。
- iOS AVFoundation 相机：格式探测与降档、简单参数、录制、自动入库。
- 相册多选（≤10）与批量入库。
- 权限、失败提示、部分成功、临时文件清理。

OUT：

- 不改参考视频 / 参考镜头模型、拆解页、归档导出结构。
- 不引入云端转码、上传、账号。
- 不在 Android 内自绘相机。
- 不做 iOS 相册保存副本、不做拍摄画面提词。

## 2. 技术选型与权衡

### D1 iOS 相机实现

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. `expo-camera` + `recordAsync` | 依赖现成、代码少 | 只有 `videoQuality` / `videoBitrate`，无法稳定指定 4K60 与 activeFormat；HDR/防抖不可控 |
| B. 新建 Expo Module（Swift + AVFoundation），原生预览 View + RN 覆盖层 | 完全控制格式、帧率、HDR、防抖、编码、镜像；UI 与现有 RN 设计一致 | 要维护 Swift 与桥接，Expo Go 不可用 |
| C. 原生全屏相机 UI（Swift 画全部控件） | 预览性能最好，Swift 内闭环 | UI 与 RN 设计割裂，参数面板、文案、无障碍要重做一套 |
| D. `UIImagePickerController` 相机模式 | 系统 UI 现成 | 不能保证 4K60，不能做参数面板，等于回到旧方案 |

选择 **B**。原生只负责 `AVCaptureSession`、预览层、录制和硬件参数；控件、参数面板、提示文案留在 RN，复用现有 design token。原生 View 通过 Expo Modules 的 `View` 定义导出，录制方法挂在 View 上，事件回传 JS。

### D2 Android 拍摄结果回传

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. `expo-intent-launcher.startActivityAsync` + `EXTRA_OUTPUT` | 不加原生代码 | `IntentLauncherParams.extra` 只能传基本类型，`EXTRA_OUTPUT` 需要 `Uri`，多数相机会忽略；返回 `data` 也不保证有值 |
| B. 新建 Android 原生模块：`ACTION_VIDEO_CAPTURE` + `FileProvider` 输出 + `startActivityForResult` | 文件落点确定、可校验、可拿时长/宽高；相机仍用系统默认参数 | 需要 FileProvider、ActivityResult 与 OEM 兼容处理 |
| C. 录制到 `MediaStore` 系统相册，再自动挑最新一条 | 相机最兼容 | 污染相册、需要存储权限、可能挑错；与「只入 App」冲突 |

选择 **B**。输出 URI 指向 App `cacheDir/capture/<timestamp>.mp4`，通过 `FileProvider` 授权给相机 App；`RESULT_OK` 后校验文件存在且大小 > 0，再用 `MediaMetadataRetriever` 读时长与宽高。相机 App 忽略 `EXTRA_OUTPUT` 时，优先读返回的 `data` URI 走现有 `copyAndroidOriginal`，两者都没有则报错并引导走相册。

### D3 iOS 相机 UI 形态

选择 **原生预览 + RN 覆盖层**。预览层 `AVCaptureVideoPreviewLayer` 铺满 9:16，RN 负责顶栏、参数面板、网格、水平仪、录制按钮与计时。理由：与现有深色设计一致，参数面板可复用 RN 组件；原生只处理 `zoom` / `exposure` / `focus` / `torch` / `format` 这类无法用 RN 完成的部分。

### D4 相册多选

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. `expo-image-picker` 多选模式 | 现成、两端系统选择器、支持 `selectionLimit` / `orderedSelection` | iOS 多选与部分导出参数组合需要验证 |
| B. 自写 PHPicker / Android Photo Picker | 完全可控 | 重复造轮子，维护成本高 |

选择 **A**。`allowsMultipleSelection: true`、`selectionLimit: 10`、`allowsEditing: false`、`orderedSelection: true`、`videoExportPreset: Passthrough`、`preferredAssetRepresentationMode: Current`（iOS），并开启 `shouldDownloadFromNetwork` 处理 iCloud 视频。返回数组顺序即入库顺序；Android 若系统选择器不保证顺序，以返回顺序为准并在验收记录中注明。

### D5 批量入库

| 方案 | 优点 | 缺点 |
|---|---|---|
| A. 循环调用现有 `addMaterial` | 改动最小 | 每条一次 commit，列表连续闪动，中间态可见 |
| B. 新增 `addMaterials` 批量 action：先逐条复制，再单次 commit | 列表一次刷新，失败可统计，缩略图仍异步补 | 需要新的 store action |
| C. `Promise.all` 并发复制 | 快 | 多路 4K 复制打满 IO / 内存，失败回滚复杂 |

选择 **B**。`storeCapture` 逐条顺序执行，成功的收集为 `Material`，最后一次性 commit；部分成功时保留成功项并返回失败数，UI 提示「成功 X 条，失败 Y 条」。缩略图在 commit 后逐条异步生成。

### D6 格式探测与降档

选择「能力列表 + 首选顺序」：从 `AVCaptureDevice.formats` 过滤 `3840×2160@60`、`3840×2160@30`、`1920×1080@60`、`1920×1080@30`，按此顺序选第一个可用档；用户可在参数面板改选。**4K 60fps 绝对优先**：只要设备存在 `3840×2160@60` 格式，就锁定它，不因为 HDR 或防抖不可用而降帧率；只有设备完全没有 4K60 时，才按后续顺序降档。当前档显示为「4K · 60」这类文案，不显示原始像素。设置 `activeFormat` 前把 session 设为 `.inputPriority`，并同步 `activeVideoMinFrameDuration` / `activeVideoMaxFrameDuration`。

### D7 录制参数

- 编码：`AVCaptureMovieFileOutput.availableVideoCodecTypes` 含 `.hevc` 时用 HEVC，否则 H.264。
- 防抖：`connection.preferredVideoStabilizationMode = .auto`；当前 4K60 格式不支持 `cinematic` 时退回 `.standard`，仍不支持则关闭，**不降帧率**。
- HDR：`device.automaticallyAdjustsVideoHDREnabled = true`，由系统按格式决定；4K60 格式不支持 HDR 时关闭 HDR，**不降帧率**。
- 音频：加入默认音频输入，`automaticallyConfiguresApplicationAudioSession = true`。
- 镜像：前置预览 `isVideoMirrored = true`；录制 connection `isVideoMirrored = false`。
- 方向：连接固定 `.portrait`，App 本身锁竖屏。
- 时长：不设上限，界面显示已录时长；剩余空间不足时由系统录制错误兜底并提示。

## 3. 整体架构

```mermaid
flowchart LR
  Shoot["app/plan/[planId]/shoot/[shotId].tsx"] --> CaptureFacade["src/lib/capture.ts"]
  Shoot --> Picker["src/lib/video.ts pickVideosFromLibrary"]
  CaptureFacade --> IOS["modules/capture-kit (iOS AVFoundation)"]
  CaptureFacade --> AND["modules/capture-kit (Android system camera)"]
  IOS --> Route["app/capture.tsx 相机页"]
  Route --> Store["src/store addMaterials"]
  Picker --> Store
  Store --> FS["src/lib/fs + camera.storeCapture"]
  Store --> DB["documents/Slate/db.json"]
```

| 模块 | 职责 | 归属 |
|---|---|---|
| `app/plan/[planId]/shoot/[shotId].tsx` | 两个入口、暂停/恢复参考、导入进度与错误提示 | 改现有 |
| `app/capture.tsx` | iOS 全屏相机页：原生预览 + RN 控件 + 参数面板 | 新建 |
| `src/lib/capture.ts` | 平台门面：iOS 走原生 View，Android 走系统相机，统一返回 `RecordedVideo` | 新建 |
| `src/lib/video.ts` | 新增多选入口 `pickVideosFromLibrary`，保留单选入口 | 改现有 |
| `src/lib/originalImport.ts` | 平台能力、按钮文案、选择器参数契约 | 改现有 |
| `src/store/index.ts` | 新增 `addMaterials` 批量入库 | 改现有 |
| `src/lib/camera.ts` | `storeCapture` 继续做字节复制；删除 `openSystemCamera` | 改现有 |
| `modules/capture-kit/ios` | AVFoundation 会话、格式、预览、录制、水平仪 | 新建 |
| `modules/capture-kit/android` | 系统相机 Intent + FileProvider + 结果校验 | 新建 |

## 4. 核心接口契约

### 4.1 JS 门面（新建 `src/lib/capture.ts`）

```ts
export type CapturePosition = 'back' | 'front';
export type CaptureResolution = '2160p' | '1080p';
export type CaptureFps = 30 | 60;

export interface CaptureFormat {
  id: string;              // e.g. "2160p60"
  width: number;
  height: number;
  fps: number;
  hdr: boolean;
}

export interface RecordedVideo {
  uri: string;             // 临时文件，导入后删除
  durationMs: number;
  width: number;
  height: number;
  fileName: string;
  fileSize: number;
  codec: 'hevc' | 'h264';
}

export type CaptureErrorCode =
  | 'permission-denied'
  | 'no-camera'
  | 'no-camera-app'
  | 'empty-output'
  | 'session-failed'
  | 'interrupted';

export class CaptureError extends Error {
  code: CaptureErrorCode;
}

/** iOS 能力；Android 返回空数组 */
export function getCaptureFormats(): Promise<{ formats: CaptureFormat[]; defaultFormatId: string | null }>;

/** Android：系统相机默认参数直拍；取消返回 null；失败抛 CaptureError */
export function recordWithSystemCamera(): Promise<RecordedVideo | null>;

/** iOS：由 app/capture.tsx 里的原生 View 完成录制，门面只负责结果映射 */
export function importRecordedVideo(
  planId: string,
  shotId: string,
  video: RecordedVideo,
): Promise<string>;
```

### 4.2 iOS 原生 View（新建 `modules/capture-kit/ios/CapturePreviewView.swift`）

```swift
// JS 侧：<CapturePreview ref={ref} position="back" ... />
// 方法（AsyncFunction，挂在 View 上）
startRecording(formatId: String)
stopRecording()
setPosition(position: "back" | "front")
setTorch(enabled: Bool)
setZoom(factor: Double)
setExposureBias(bias: Double)
focusAt(x: Double, y: Double)   // 0...1 归一化坐标
setFormat(formatId: String)

// 事件
onReady({ formats, activeFormatId })
onFormatChanged({ formatId })
onRecordingStarted({ startedAt })
onRecordingTick({ durationMs })
onRecordingFinished(RecordedVideo)
onError({ code, message })
onTilt({ rollDegrees })
```

现有能力对照：

- `AVCaptureSession` / `AVCaptureVideoPreviewLayer` / `AVCaptureMovieFileOutput` 均为系统框架，无新增三方依赖。
- 现有 `src/lib/thumbs.ts` 的 `createClipThumb` 不参与相机；素材封面继续用 `createMaterialThumb`。
- 现有 `src/lib/camera.ts:storeCapture` 继续作为唯一入库复制入口。

### 4.3 Android 原生模块（新建 `modules/capture-kit/android`）

```kotlin
// AsyncFunction("recordWithSystemCamera")
// 返回 { uri, durationMs, width, height, fileName, fileSize, codec: "h264" }
// 取消返回 null
```

实现要点：

- `FileProvider` authority `${applicationId}.fileprovider`，paths 暴露 `cache/capture`。
- `Intent(MediaStore.ACTION_VIDEO_CAPTURE)`，`putExtra(MediaStore.EXTRA_OUTPUT, contentUri)`，`addFlags(FLAG_GRANT_WRITE_URI_PERMISSION or FLAG_GRANT_READ_URI_PERMISSION)`。
- `OnActivityResult`：`RESULT_OK` 且文件存在 → `MediaMetadataRetriever` 读时长/宽高；文件为空 → `empty-output`；`RESULT_CANCELED` → null。
- 相机 App 未安装 → `no-camera-app`；`data` 有 URI 而输出文件为空 → 交给 JS 用 `copyAndroidOriginal` 复制。

### 4.4 相册多选（改现有 `src/lib/video.ts`）

```ts
export function libraryMultiVideoOptions(limit = 10) {
  return {
    mediaTypes: ['videos'] as const,
    allowsMultipleSelection: true,
    selectionLimit: limit,
    orderedSelection: true,
    allowsEditing: false,
    quality: 1,
    videoExportPreset: 'Passthrough' as const,
    preferredAssetRepresentationMode: 'current' as const,
    shouldDownloadFromNetwork: true,
  };
}

export async function pickVideosFromLibrary(limit = 10): Promise<PickedVideo[]>;
```

现有 `pickVideoFromLibrary()`（单选）保留给参考视频导入，不改变其契约。

### 4.5 批量入库（改现有 `src/store/index.ts`）

```ts
addMaterials: (
  shotId: Id,
  captures: CaptureResult[],
) => Promise<{ added: Material[]; failed: number }>;
```

- 先 `storeCapture` 逐条复制；任一失败记 `failed` 并继续。
- 成功的 `Material` 一次性 commit，`createdAt = now + index` 保持入库顺序可追溯。
- `lastShootShotId` 设为当前镜头；缩略图在 commit 后异步补。
- 现有 `addMaterial` 保留，内部可复用批量逻辑的单条分支。

## 5. 数据模型

现有 `Material`（`src/domain/types.ts`）不改字段：

| 字段 | 说明 | 归属 |
|---|---|---|
| `id` | `mat-*` | 现有 |
| `shotId` | 当前镜头 | 现有 |
| `uri` | `plans/<planId>/shots/<shotId>/<timestamp>.<ext>` | 现有 |
| `thumbUri` | 先 null，异步补 | 现有 |
| `durationMs` / `sizeBytes` | 来自录制结果或选择器 | 现有 |
| `favorite` / `createdAt` | 现有 | 现有 |

不新增表、不改 `schemaVersion`。录制临时文件不入库，导入成功后删除；`db.json` 只记录最终素材。

## 6. 关键流程

### 6.1 iOS 自建相机

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as 拍摄页
  participant R as app/capture.tsx
  participant N as capture-kit iOS
  participant St as store

  U->>S: 点「去拍摄」
  S->>S: 暂停参考视频
  S->>R: push /capture?planId&shotId
  R->>N: 请求相机 + 麦克风权限
  N-->>R: onReady(formats, activeFormatId)
  U->>R: 调参数（格式/镜头/闪光/变焦/曝光/网格/水平仪）
  U->>R: 点录制
  R->>N: startRecording(formatId)
  N-->>R: onRecordingTick / onTilt
  U->>R: 再点停止
  N-->>R: onRecordingFinished(RecordedVideo)
  R->>St: addMaterials(shotId, [video])
  St-->>R: 入库完成
  R->>S: 返回拍摄页
  S->>S: 恢复参考视频
```

### 6.2 Android 系统相机

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as 拍摄页
  participant N as capture-kit Android
  participant Cam as 系统相机
  participant St as store

  U->>S: 点「去拍摄」
  S->>S: 暂停参考视频
  S->>N: recordWithSystemCamera()
  N->>Cam: ACTION_VIDEO_CAPTURE + EXTRA_OUTPUT
  U->>Cam: 用相机默认参数录制
  Cam-->>N: RESULT_OK / 输出文件
  N-->>S: RecordedVideo / null
  S->>St: addMaterials(shotId, [video])
  S->>S: 恢复参考视频
```

### 6.3 相册多选

```mermaid
sequenceDiagram
  participant U as 用户
  participant S as 拍摄页
  participant P as pickVideosFromLibrary
  participant St as store

  U->>S: 点「从相册中选取」
  S->>P: selectionLimit 10 / ordered
  U->>P: 勾选多条视频
  P-->>S: PickedVideo[]
  S->>St: addMaterials(shotId, videos)
  St-->>S: { added, failed }
  S->>S: 提示成功/失败并恢复参考
```

## 7. 可扩展点

- 格式列表由原生返回，新增 8K / 120fps 只改格式过滤与 UI 选项，不改 JS 契约。
- 参数面板按 `CaptureFormat` / 设备能力渲染，后续加码率、色彩空间不需要改拍摄页。
- Android 若以后要做内嵌相机，可替换 `capture-kit` 的 Android 实现，JS 门面不变。
- 批量入库对素材类型无假设，未来支持图片素材可复用 `addMaterials`。

## 8. 降级 / 边界 / 异常

- iOS 支持 4K60 时锁定 4K60：HDR / 防抖在当前格式不支持就关闭对应特性，**不降帧率**；只有设备完全没有 4K60 时，才按 4K30 → 1080p60 → 1080p30 降档，参数面板显示实际档；全部不支持则报 `no-camera`。
- iOS 相机/麦克风权限拒绝：抛 `permission-denied`，复用现有「去设置」弹窗；麦克风拒绝可只录无声视频还是阻断，按系统相机默认阻断，提示用户开权限。
- iOS 录制被来电/退后台打断：停止会话，删除临时文件，返回拍摄页并提示「录制已中断，请重拍」。
- iOS 存储不足：`AVCaptureMovieFileOutput` 报错，删除半截文件并提示。
- Android 没有相机 App：`no-camera-app`，提示改用相册。
- Android OEM 忽略 `EXTRA_OUTPUT`：读 `data` URI 走原字节复制；都没有则 `empty-output`，提示改用相册。
- Android 用户取消：返回 null，不提示错误，恢复参考播放。
- 相册多选部分失败：保留成功项，提示成功/失败数量；临时文件清理。
- 相册 iCloud 视频下载失败：该条计入失败，不阻断其他条。
- 批量导入期间用户离开页面：导入在后台继续，store 完成后列表更新；页面卸载不取消已开始的复制。
- 旧入口：`shootOpenCameraLabel` / `systemCameraAccess` / `openSystemCamera` 移除或改为新语义；相关单测同步更新。

## 9. 验收映射

| 验收标准 | 设计 | 模块 |
|---|---|---|
| 两端都有「去拍摄」「从相册中选取」 | D3、第 3 节 | 拍摄页底部 |
| Android 系统相机默认参数，自动入库，原字节 | D2、6.2 | capture-kit Android + storeCapture |
| iOS 默认 4K60（优先保帧率），不支持才自动降档并显示 | D6、D7、8 | capture-kit iOS + 参数面板 |
| iOS 录制完成自动入库，字节一致 | 6.1、4.5 | capture-kit iOS + addMaterials |
| 相册多选 ≤10，按选择顺序 | D4、6.3 | video.ts + addMaterials |
| iOS 跟随系统编码/防抖/HDR，锁竖屏，前置仅预览镜像，不提词 | D7 | capture-kit iOS + capture 页 |
| iOS 只写 App，不存系统相册 | 6.1、5 | capture-kit iOS + storeCapture |
| iOS 相机/麦克风权限与去设置引导 | 8 | capture 页 + permissions.ts |
| 原有参考循环/倍速/提词/素材操作/下一个/导出不变 | OUT、8 | 现有页面 |
| 旧入口被替换 | 8 | shoot 页 + originalImport.ts |

## 10. 风险与未决问题

1. **iOS 4K60 绝对优先**：`4K60 + HDR + cinematic stabilization` 不一定同时可用。设计锁定 4K60，HDR / 防抖不支持就关闭对应特性；需在 iPhone 15 / 13 / SE 上实测并记录实际生效组合。
2. **Windows 本机不能编译 iOS**：iOS 原生模块只能通过 EAS 云构建或 Mac 验证；Expo Go 不可用，必须以 dev build / TestFlight 验收。
3. **Expo Modules 原生 View + RN 覆盖层的性能**：预览层由原生渲染，RN 只画控件；若低端机掉帧，退回原生控件方案（D1 C）。
4. **Android FileProvider 与 OEM 相机兼容**：部分 ROM 可能忽略 `EXTRA_OUTPUT` 或不写文件；已设计 `data` URI 与相册回退，但需要在小米/华为/三星真机验证。
5. **4K60 文件体积**：HEVC 约 400MB/分钟，批量导入 10 条可能达到数 GB；需在导入前检查剩余空间，低空间时提示。
6. **多选顺序**：`orderedSelection` 仅 iOS 15+ 保证；Android 以系统返回顺序为准，验收需记录。
7. **录制最长时长**：按评审结论不设上限，界面显示已录时长；剩余空间不足时由系统录制错误兜底并提示。
8. **音频会话**：进入相机时参考视频暂停；退出后恢复播放，需验证蓝牙耳机/静音键行为。

**回滚预案**：本期不涉及数据库结构变更，已入库素材都是普通 `Material`。若 iOS 原生相机在真机验收不通过，回滚只需恢复拍摄页旧入口（大圆环 + Android「打开相机」）与 `originalImport.ts` / `camera.ts` 的旧分支，保留相册多选与 `addMaterials`（它们可独立回滚）。已录制的临时文件在导入成功或失败后都会清理，不产生孤儿数据。

## 11. 非本期（OUT）与扩展占位

- iOS 相机不保存系统相册副本；后续可加开关与 `NSPhotoLibraryAddUsageDescription`。
- 不做拍摄画面提词；后续可在 RN 覆盖层加透明提词。
- 不做 8K / 120fps / ProRes / Log。
- 不做 Android 内嵌相机。
- 不做多选后的裁剪、排序、去重。
- 不做上传、云备份、跨设备同步。
