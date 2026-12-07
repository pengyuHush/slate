# 工程笔记

## 取舍

拍摄正片不再走 `launchCameraAsync`，也不再在启动时收 `getPendingResultAsync`。那条恢复路径会把系统录像面板的成片写进镜头目录，和原片规则冲突。

Android 原样拷贝放在 `modules/original-media-copy`。它用 `MediaStore.setRequireOriginal` 和 `EXTRA_ACCEPT_ORIGINAL_MEDIA_FORMAT` 打开 content URI，先写入 `.partial`，成功后再改名。Expo Go 没有这个模块，Android 验收必须用 development build。iOS 仍按 Passthrough 拿到文件后做字节复制，可以继续用 Expo Go。

`package.json` 增加 `expo-intent-launcher@~58.0.3`。安装时仓库原有的 `react-test-renderer` peer 冲突还在，这次用 `--legacy-peer-deps` 装上。

## 调用方

计划最初没列出，但编码时必须改，否则旧入口还在：

- `app/_layout.tsx` 去掉 pending 录像入库
- `src/lib/__tests__/permissions.test.ts` 改为验证 iOS 不拉起相机
- `src/lib/permissions.ts` 相册权限文案改为包含原片导入
- `app.json` 相册和相机权限说明

## 已跑的自动检查

- `npx vitest run src/lib/__tests__/originalImport.test.ts src/lib/__tests__/permissions.test.ts src/lib/__tests__/zip.test.ts src/domain/__tests__/exportTree.test.ts src/store/__tests__/store.test.ts`：37 通过
- `npm run test:ui -- src/__tests__/screens.rtest.tsx`：20 通过
- `npx tsc --noEmit`：通过

真机大小对比还没做。

## applied_lessons

```yaml
applied_lessons:
  - id: LESSON-2026-12-02-local-player-heap-cap
    checklist_results:
      - item: 新建或再挂一路播放器时，bufferOptions.maxBufferBytes 是否为明确的正数
        status: not_applicable
        evidence: 拍摄页仍是原有两处 LoopVideo，没有新增播放器。原片契约测试锁定 JSX 上的 LoopVideo 数量为 2。
      - item: prioritizeTimeOverSizeThreshold 是否为 false
        status: not_applicable
        evidence: 没有改 LoopVideo 的缓冲设置。
      - item: 同一屏幕播放器缓冲之和是否低于 256MB
        status: not_applicable
        evidence: 播放器数量和缓冲配置都没变。
      - item: 真机打开本地视频后 logcat 是否没有 OutOfMemoryError
        status: not_applicable
        evidence: 本轮没有真机播放验证。该教训 authority 为 draft。
```
