# 工程笔记 FEAT-2026-12-07-dual-capture-entry

## 取舍

- 拍摄页从「一个导入入口」改成「去拍摄 + 从相册中选取」。
- Android「去拍摄」不内嵌相机：新建 `modules/capture-kit` Android 模块，用
  `ACTION_VIDEO_CAPTURE` + FileProvider `EXTRA_OUTPUT` 让系统相机直接写进 App cache。
  `expo-intent-launcher` 的 `extra` 只能传基本类型，无法可靠传 `Uri`，所以没有沿用旧方案。
- iOS「去拍摄」是 App 内 AVFoundation 相机：原生 `AVCaptureSession` 只负责预览、格式、
  录制和硬件参数，控件与参数面板留在 RN（`app/capture.tsx` 与 `src/components/capture/*`）。
  `expo-camera` 无法稳定指定 4K60 / activeFormat，因此没有采用。
- 4K60 绝对优先：`CaptureFormatCatalog` 先找 3840×2160@60；HDR / 防抖不支持时关闭对应
  特性，不回退帧率。
- 相册多选最多 10 条，`expo-image-picker` 的 `allowsMultipleSelection` +
  `selectionLimit` + `orderedSelection` + `Passthrough`。
- 入库新增 `addMaterials`：逐条 `storeCapture`，成功项一次 commit，部分失败保留成功项。
- 仓库规则 `.cursor/rules/native-camera-original-footage.mdc` 已改写：允许上两种相机来源，
  但仍禁止转码、改分辨率/码率、物理裁剪，导出仍为 zip store。旧 Lesson 的
  「禁止 App 内录像」与本期方案冲突，已在本 Spec 的 Design 阶段由人工批准取代。

## 调用方

- `app/plan/[planId]/shoot/[shotId].tsx`：两个入口、暂停/恢复参考、多选导入进度与失败提示。
- `app/capture.tsx`：iOS 相机页，负责权限、格式、参数、录制、自动入库、临时文件清理。
- `src/lib/capture.ts`：平台门面，统一 `CaptureFormat` / `RecordedVideo` / `CaptureError`。
- `src/lib/video.ts`：新增 `pickVideosFromLibrary`，保留单选 `pickVideoFromLibrary` 给参考视频。
- `src/store/index.ts`：新增 `addMaterials`，`addMaterial` 改为单条分支。
- `src/lib/camera.ts`：删除 `openSystemCamera`，保留 `storeCapture`。

## 已跑的自动检查

- `npm run typecheck`：通过。
- `npx eslint app src`：通过。
- `npx vitest run`（threads pool）：全部通过。
- `npx jest --runInBand`：主屏 + 相机页渲染测试通过。

## 真机待验

- iOS：4K60 实际分辨率/帧率、HDR/防抖实际生效组合、权限、自动入库、系统相册无副本。
- Android：FileProvider 输出、取消、部分 OEM 忽略 EXTRA_OUTPUT 的回退、相册多选 10 条。
- 两端：10 条 4K 批量导入的耗时、剩余空间、部分失败提示。

## applied_lessons

```yaml
applied_lessons:
  - id: LESSON-2026-12-07-system-camera-original-footage
    checklist_results:
      - item: 拍摄入口是否还调用 launchCameraAsync、ACTION_VIDEO_CAPTURE 或 App 内录像？
        status: not_applicable
        evidence: 本期 Spec/Design 由人工批准改为 Android 系统相机 + iOS AVFoundation 自建相机；仓库规则已同步改写。旧的「只允许系统相机手选」约束被取代。
      - item: iOS 相册导入是否显式使用 Passthrough，并且 allowsEditing 为 false？
        status: pass
        evidence: src/lib/video.ts 与 originalImport.ts 均保持 Passthrough / allowsEditing false。
      - item: Android 的 content 地址是否请求原始格式，失败时是否删除半截文件？
        status: pass
        evidence: src/lib/fs.ts copyAndroidOriginal 仍走 original-media-copy；capture-kit Android 输出失败会删除文件。
      - item: 导出是否仍是 store，缩略图有没有替换正片文件？
        status: pass
        evidence: 未改 export.ts / zip.ts；store 仍单独异步补 thumbUri。
  - id: LESSON-2026-12-02-local-player-heap-cap
    checklist_results:
      - item: 新建或再挂一路播放器时，bufferOptions.maxBufferBytes 是否为明确的正数？
        status: not_applicable
        evidence: 相机页用原生预览，不创建 expo-video 播放器；拍摄页仍只有原来的参考片播放器。
      - item: prioritizeTimeOverSizeThreshold 是否为 false？
        status: not_applicable
        evidence: 未改 LoopVideo 的缓冲配置。
      - item: 同一屏幕播放器缓冲之和是否低于 256MB？
        status: pass
        evidence: 没有新增 expo-video 播放器。
```
