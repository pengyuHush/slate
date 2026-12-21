---
schema_version: kdd-knowledge/v1
id: OVERVIEW-slate
version: 0.2.3
title: 成片 · Slate 项目总览
document_type: overview
summary: 更新本地存储、原生模块与双端构建方式。
repos:
- slate
modules:
- app
- src/store/index.ts
- src/lib/fs.ts
- modules
- scripts
symbols:
- src/lib/fs.ts#writeJsonAtomic
contracts:
- 计划数据库与相册副本分别管理
tags:
- slate
- video
authority: draft
valid_from: 0.2.3
valid_until: null
supersedes: []
refs:
- .ai/specs/DOC-2026-12-21-slate-0-2-3.yaml
evidence:
- git main@0985b2a
- .ai/plans/DOC-2026-12-21-slate-0-2-3.execution.yaml
content_hash: sha256:ff9c38fae672f4701d66db95df943c2e3550817f3d003e9e463eb78f2f591d4f
scope: single-repo
---

# 成片 · Slate 项目总览

更新于 2026-12-21，关联 DOC-2026-12-21-slate-0-2-3。依据本地 main 的 `0985b2a`（0.2.3）核对。本文为未合并的 draft，历史 Spec 保留当时的设计与验证记录。

成片帮助个人把参考视频拆成镜头，按计划逐条拍摄，再将素材整理成 ZIP 交给电脑剪辑。无需账号，计划和媒体保存在本机。详见[功能索引](../feature-introduction/feature-index.md)。

## 从页面到文件

| 层次 | 实现 | 维护时关注 |
| --- | --- | --- |
| 页面 | Expo SDK 58、React Native、TypeScript、Expo Router | `app/(tabs)` 提供四个主入口，计划流程在 `app/plan/[planId]`，iOS 录制在 `app/capture.tsx` |
| 业务 | `src/domain`、`src/store/index.ts` | Zustand 协调操作。区间校验、镜头序号、删除范围与导出树由领域逻辑处理 |
| 持久化 | `src/lib/fs.ts`、expo-file-system | `Documents/Slate/db.json` 存元数据，先写临时文件，再把旧库移到 `db.prev.json`，最后替换正式库 |
| 媒体 | expo-image-picker、expo-video、`src/lib/thumbs.ts` | 参考视频复制进沙盒，参考镜头只记时间区间。分析缓存可重建，系统相册里的录像副本独立占用空间 |
| 导出 | `src/lib/zip.ts`、fflate、expo-sharing | 优先流式写入，失败时仅对不超过 150 MiB 的素材回退到内存打包。按计划名和镜头序号组织文件，保留空目录 |

## 原生能力与降级

- `modules/capture-kit` 负责 Android 系统录像、iOS 内置相机及相册写入。手动导入独立于录制，Android 原始媒体复制见 `modules/original-media-copy`。
- [离线拆镜](../../../modules/shot-analysis/README.md)在设备上解码并提取帧差，JS 检测切点。分析不可用时仍能手动选区。
- [离线语音](../../../modules/offline-speech/README.md)使用 sherpa-onnx 和 VoxNexus 中文模型。缺少原生能力时可用键盘。模型与许可文件由构建者本地准备。
- Expo Go 和 Web 可用于部分界面预览。验证上述能力要安装包含对应模块的原生包。

## 构建与排障

完整命令见[仓库 README](../../../README.md)。先核对 `app.json` 与 `package.json` 的版本，再根据目标选择流程。

| 目标 | 操作与检查 |
| --- | --- |
| Android | 准备模型后在 Windows 运行 `npm run build:apk:wsl`，由 `scripts/build-apk.ps1` 调用 WSL 脚本。默认递增版本，同版本重打用 `npm run build:apk:wsl -- -NoBump`，会覆盖同名 APK |
| iPhone 基础包 | `.github/workflows/ios-unsigned.yml` 调用 `scripts/build-ios.sh`，云端只准备运行库。下载 `slate-ios-base-编号` 原始 ZIP，尚缺授权资源和签名 |
| iPhone 安装包 | Windows 执行 `python scripts/finish-ios.py <基础包路径>`，校验并补入本地模型和许可，得到 `release/slate-<版本>-ios-unsigned.ipa`。本地签名后才能安装，签名凭据、模型和完整 IPA 不提交 Git |

若 iOS 静态库检查失败，先看 `scripts/ios-libraries.py` 选出的 XCFramework 条目是否为 iPhoneOS arm64 真机库。脚本对已是普通归档的库直接复制，对通用库先用 `lipo` 提取 arm64，再用 `ar -t` 检查。链接阶段检查 `OfflineSpeech.podspec` 引用的 sherpa、ort 和 CoreML。构建脚本存在不代表已通过签名安装或真机验收。

## 验证入口

运行 `npm run typecheck`、`npm run lint` 和 `npm run test:all`。权限、解码性能、相册写入与分享按[真机清单](../../notes/self-test-manual.md)另验。
