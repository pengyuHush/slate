# 项目整体说明

## 项目定位

成片（Slate，`D:\slate`）是一款面向个人与家人小范围使用的手机拍摄辅助 App：把热点短视频（抖音竖版视频）拆解成「参考镜头」，再按镜头逐条拍摄，最终把素材按镜头名称在本地归档，方便整体导出到 PC 剪辑。

iOS / Android 通用，单代码库。

## 技术栈（已确认）

| 项目 | 选型 | 说明 |
| --- | --- | --- |
| 框架 | React Native + Expo (SDK 52+) | 单代码库出 iOS / Android；开发期用 Expo Go 真机调试 |
| 语言 | TypeScript (strict) | |
| 路由 | expo-router | 文件式路由 |
| 状态 | zustand + 本地持久化（AsyncStorage 或 expo-sqlite） | 单机、无后端 |
| 视频播放 | expo-video | 参考镜头按时间区间循环播放 |
| 视频导入 | expo-image-picker（library） / expo-document-picker | 读取相册或本地文件 |
| 拍摄 | Android 系统相机直返，iOS 内置相机 | 两端拍完自动展开当前镜头素材并另存系统相册，保留相册手选 |
| 文件系统 | expo-file-system | 素材按镜头名称归档到 App 文档目录 |
| 压缩导出 | archiver 不可用 → 用 expo-file-system + JS zip 库（如 `fflate`） | 导出 zip 到可分享目录 |
| 分享 | expo-sharing | 隔空投送 / 微信发送 |
| 构建 | EAS Build（云构建） | 本机无 Java/Android SDK，本地无法出包 |

## 目录结构（规划）

```text
app/                     expo-router 路由（页面）
  (tabs)/                首页 / 镜头库 / 素材 / 我的
  plan/[id].tsx          拍摄计划详情
  plan/[id]/shoot/[shotId].tsx  拍摄执行
  reference/[id].tsx     参考视频拆解
  select-clips.tsx       选择参考镜头
  archive/[id].tsx       素材归档 / 导出
src/
  components/            UI 原子与业务组件（对应 .pen 组件）
  features/              领域逻辑（plan / reference / clip / shot / material / export）
  store/                 zustand store 与持久化
  lib/                    文件系统、视频、时间格式
  theme/                 设计 token（颜色 / 字体 / 圆角 / 间距）
assets/                  图标、占位图
```

## 核心模块

- **拍摄计划（plan）**：创建的容器，含名称、期数、描述、参考视频、镜头清单。
- **参考视频（reference）**：导入的本地视频文件副本 + 时长 + 缩略图。
- **参考镜头（clip）**：参考视频上的时间区间 `[startMs, endMs]` + 名称 + 标签；不物理裁剪，播放时按区间 seek。
- **标签（tag）**：可增删改查，内置「工人出镜 / 博主出镜 / 网络素材」。
- **镜头（shot）**：进入拍摄计划的参考镜头副本（带序号），承载拍摄素材。
- **素材（material）**：手机拍摄的视频文件，含时长、时间、收藏标记。
- **归档（archive/export）**：`<计划名>/<序号>_<镜头名>/<素材>.mp4` 结构，支持 zip 导出。

## 运行与验证

- 安装：`npm install`
- 启动：`npx expo start`（Expo Go 扫码）
- 类型检查：`npx tsc --noEmit`
- lint：`npx expo lint`
- 测试：`npm test`（Vitest / jest-expo，待 Coder 阶段落地）
- 构建：`eas build -p android --profile preview` / `-p ios`

## 关键约束

- 无后端、无账号体系；所有数据留在本机。
- Android 确认录制后直接接收文件并加入镜头，另存相册失败不影响镜头素材。iOS 使用 AVFoundation 录制 MOV，入库后通过 PhotoKit 仅请求添加权限，原片复制完成后清理临时文件。拒绝相册写入仍保留镜头素材。相册手选只用于导入已有视频。
- 参考镜头按元数据区间存储，不重新编码视频，避免引入 ffmpeg 依赖。
- 竖版 9:16 优先；横版素材按 contain 显示。

## last_validated

- date: 2026-12-01
- commit: unknown（greenfield，尚未 git init）
