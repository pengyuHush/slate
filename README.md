# 成片 · Slate

原生构建前请先[准备 VoxNexus 中文模型与双端运行库](modules/offline-speech/README.md)。轻点输入框打字，长按说话，松手结束。

用热点短视频当参考，把长视频拆成一个个**参考镜头**，再按镜头逐个拍自己的素材，最后按镜头名归档、打包导出到电脑剪辑。
iOS / Android 通用，单机运行，没有账号也没有云同步。

## 现在能做什么

1. **建拍摄计划**：名称、期数、描述；首页显示「进行中」与每个计划拍了几个镜头。
2. **导入参考视频**：从相册选竖版视频，导入时复制一份到 App 内部，原文件删了也不影响。
3. **拆参考镜头**：播放中点「标记起点」，播到想要的位置点「截取此刻」。视频会立刻暂停。命名时可以拖起点和终点，上方 9:16 预览显示正在拖的那一帧。保存后从这次终点继续播放；取消则保持暂停。可以命名并打标签（工人出镜 / 博主出镜 / 网络素材，可自定义）。命名卡上「加入待拍摄列表」默认勾选，保存后镜头直接进入计划的镜头清单；取消勾选则只存参考镜头。
4. **多选汇总**：跨多个参考视频勾选镜头，一次性加入计划，序号自动连续。
5. **按镜头拍摄**：上半屏循环播放该镜头的参考区间，底部固定「去拍摄」「从相册中选取」两个入口。Android 用系统相机默认参数录制，确认后自动展开当前镜头素材，最新一条在顶部；同时将原片另存到手机相册 Movies/Slate。两份视频独立占用存储空间，删除一份不影响另一份。相册保存失败时仍可在镜头里播放。Android 9 及以下需允许写入存储。已有素材不会自动导出。iOS 停止录制后也会自动展开当前镜头素材，并将原始 .mov 文件保存到系统相册。首次保存时申请仅添加照片的权限，拒绝后镜头素材仍可用。iOS 用 App 内 AVFoundation 相机，默认 4K 60fps（不支持时自动降档），支持前后摄、闪光灯、变焦、曝光、网格、水平仪和点按对焦。相册一次最多选 10 条，按选择顺序入库；素材可播放、收藏、删除；可开小窗提词。
6. **归档导出**：归档页按「01_开场-切菜特写」列文件夹，一键打成 zip 调系统分享（隔空投送 / 微信 / 存到文件）。

## 跑起来

需要 Node 18+。日常预览可以装 **Expo Go**（应用商店搜索，需支持 SDK 58）；但 iOS 自建相机和 Android 原片复制依赖自定义原生模块，必须用 development build / APK，Expo Go 里只能跑其余页面。

```powershell
cd D:\slate
npm install
npx expo start
```

- iPhone 用系统相机扫码；Android 用 Expo Go 里的「Scan QR code」。
- 电脑与手机要同一 Wi-Fi；不通就 `npx expo start --tunnel`。
- iOS 拍摄需要相机和麦克风权限。若拒绝，可点「去设置」授权后返回。相册导入和保存原片分别按需申请权限。

## 测试

```powershell
npm run typecheck   # tsc --noEmit
npm run lint        # expo lint
npm run test        # vitest：领域纯函数 / store action / 流式 zip / 导出结构 / 权限
npm run test:ui     # jest-expo：6 个主屏渲染冒烟
npm run test:all    # 两条一起跑
```

真机手工清单见 `.ai/notes/self-test-manual.md`（11 组，相机往返、导出分享、视觉对照需要人工）。

## 在电脑上预览（Web）

同一套 React Native 组件可以渲染到浏览器，不用装手机：

`powershell
npx expo start --web
`

浏览器打开终端里给出的 http://localhost:8081，可以用鼠标点流程（新建计划、拆镜头、看镜头清单等）。
为方便预览，web 端做了三件事（**原生代码不受影响**）：

| 位置 | 作用 |
| --- | --- |
| metro.config.js | 仅 web 平台把 xpo-file-system / xpo-video-thumbnails 换成垫片 |
| src/lib/web-file-system.ts | 浏览器里的假文件系统（文本存 localStorage，刷新不丢） |
| src/lib/web-demo.ts | 空库时自动塞一份演示数据（1 个计划 / 6 个镜头 / 2 条素材） |
| pp/+html.tsx | 预览外壳，深色底 + 手机宽度 |

**Web 预览的局限**（真机才准）：视频播放/抽帧/相册导入/系统相机/分享面板都用不了，
封面与视频区域是占位块；布局是 React Native Web 的近似渲染，个别间距与真机有差异。
想删掉演示数据：浏览器控制台执行 localStorage.clear() 后刷新。

## 打包成可安装的 APK

**Windows 本机直接构建走不通**（已实测）：React Native 新架构的 C++ codegen 会生成很长的对象目录，
`ninja` 在 Windows 上撞到 260 字符路径上限，报
`ninja: error: mkdir(...react_codegen_safeareacontext.dir/D_/slate/node_modules/...)`。
换 `subst` 短盘符、把工程拷到 `D:\a` 都试过，仍然失败。

### 方案 A：WSL 本机构建（已跑通，推荐）

前提：WSL2 + Ubuntu，**不需要 sudo**（工具链全装在 `~/tools`）。

```bash
# 1. 装 Node 22 / JDK 17 / Android SDK 到 ~/tools（一次性）
#    Node:   https://nodejs.org/dist/latest-v22.x/ 的 linux-x64 tar.gz
#    JDK:    https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse
#    SDK:    https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
#            → ~/tools/android-sdk/cmdline-tools/latest，chmod +x bin/*
#    sdkmanager 装：platform-tools、platforms;android-37.0、build-tools;37.0.0、cmake;3.22.1、ndk;27.1.12297006

# 2. 源码同步到 WSL 并安装依赖（官方 registry，npmmirror 缺 expo-video-thumbnails）
tar -C /mnt/d/slate --exclude=node_modules --exclude=.git --exclude=dist --exclude=android --exclude=.expo -cf - . \
  | tar -C ~/slate -xf -
cd ~/slate && npm install --registry=https://registry.npmjs.org/ --legacy-peer-deps

# 3. 生成原生工程并把 Maven 仓库换成阿里云（WSL 连不上 repo1/plugins.gradle.org）
npx expo prebuild --platform android --no-install --clean
#    在 android/settings.gradle 与 android/build.gradle 的每个 repositories{} 里插入：
#      maven { url 'https://maven.aliyun.com/repository/google' }
#      maven { url 'https://maven.aliyun.com/repository/public' }
#      maven { url 'https://maven.aliyun.com/repository/gradle-plugin' }

# 4. 出包（只编 arm64，省一半时间）
cd ~/slate/android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
#    产物：android/app/build/outputs/apk/release/app-release.apk
```

产出的 APK 用 debug 签名（Expo 模板 release 也签名成 debug），可直接装、可覆盖升级，
但不能上架或长期分发。

发版前先改 `app.json` 的 `expo.version`（显示版本）和 `expo.android.versionCode`（整数，每次发版必须 +1，否则装不上），
再同步到 WSL 的 `android/app/build.gradle` 并构建。当前产物：`release/slate-<version>-arm64-release.apk`。

### 一键打包（推荐）

WSL 已经按上面的步骤跑通过一次后，在 Windows 仓库根目录执行：

```powershell
npm run build:apk:wsl                  # 自动 patch +1 版本、versionCode +1，构建并校验
npm run build:apk:wsl -- -NoBump       # 不升版本，按当前版本重建
npm run build:apk:wsl -- -Version 0.3.0
npm run build:apk:wsl -- -VersionCode 10
```

脚本会：

1. 更新 `app.json` / `package.json` / `package-lock.json` 的版本号；
2. 同步源码到 WSL，保留 WSL 里的 `android/` 工程、阿里云 Maven 配置和 `node_modules`；
3. 写入 `versionCode` / `versionName`，执行 `./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a`；
4. 把 APK 复制到 `release/slate-<version>-arm64-release.apk`，用 `aapt2` 打印版本和 sha256。

实现：`scripts/build-apk.ps1`（Windows 入口）、`scripts/build-apk.sh`（WSL 构建）、`scripts/bump-version.mjs`（版本号）。

### 方案 B：EAS 云构建

```powershell
git add -A
git commit -m "feat(app): 新增成片 Slate 拍摄计划助手（Expo/RN 双端）"
npx eas-cli login          # 没有 Expo 账号就免费注册
npm run build:apk          # 见 eas.json 的 preview profile → APK
```

- 想要 AAB（上架 Google Play）用 `npx eas-cli build -p android --profile production`。
- EAS 为 iPhone 生成可直接安装的内部测试包需要付费开发者会员及设备注册。个人免费签名使用下方流程。

## iPhone 自用版（Windows）

### 生成完整的未签名 IPA

1. 打开 [Slate iOS unsigned](https://github.com/pengyuHush/slate/actions/workflows/ios-unsigned.yml)，选择 **Run workflow** 和 `main`。工作流、iOS 原生模块或构建脚本变化时也会在推送后触发。只修改页面时手动触发即可。
2. 构建成功后，在该次运行的 **Artifacts** 下载 `slate-ios-base-编号` ZIP，保留原始压缩包。产物保留 3 天，内含真机版程序和推理库，缺少受限语音资源。不要直接安装基础包。
3. 在同版本的 Windows 源码目录准备 [VoxNexus 授权模型](modules/offline-speech/README.md)，只需完成文件放置。使用 Python 3.10 或以上版本运行下方命令，参数替换为实际 ZIP 路径。也可直接传入基础 IPA。

```powershell
python scripts/finish-ios.py "$HOME\Downloads\slate-ios-base-2.zip"
```

最终产物为 `release/slate-<版本>-ios-unsigned.ipa`。脚本保留原始可执行文件和权限，校验平台、应用标识、版本和模型，仅追加指定的权重、词表和许可文件。保留本地模型，不将其、签名凭据或最终 IPA 提交到公开仓库。

### 在 Windows 上签名

1. 按 [Sideloadly 官方说明](https://sideloadly.io/) 安装它要求的 Apple 官网版 iTunes、iCloud 和 Windows 版 Sideloadly。Sideloadly 是第三方软件，账号信息仅在你信任的本机工具中输入。
2. USB 连接并解锁 iPhone，确认信任电脑。将最终的 `-ios-unsigned.ipa` 拖入 Sideloadly，确认设备，填写 Apple 账号，点击 **Start** 并按提示在本机完成验证。保留自动管理应用标识的默认设置。不要把密码或验证码填入 GitHub。
3. 安装后如有提示，在手机「设置 → 通用 → VPN 与设备管理」信任相应开发者。按系统要求进入「设置 → 隐私与安全性 → 开发者模式」，开启后重启并确认。首次安装后该入口才可能显示。
4. 免费描述文件有效期为 [7 天](https://developer.apple.com/help/account/basics/about-your-developer-account/)。到期前用同一账号和应用标识续签，或按 Sideloadly 的指引开启自动刷新。无需每周重编译。更新前先导出重要素材，避免卸载造成数据丢失。
5. 验收时无需连接 Metro。断网打开应用，试用长按语音输入、自动拆镜、录制视频及相册保存。首次出现权限请求时按需授权。

## 目录

```text
app/                    expo-router 路由
  (tabs)/               首页 / 镜头库 / 素材 / 我的
  plan/new.tsx          新建 / 编辑计划
  plan/[planId]/        计划详情
    reference/[refId]   参考视频拆解
    select-clips        多选参考镜头
    shoot/[shotId]      拍摄执行
    archive             归档导出
  capture.tsx           iOS AVFoundation 相机页
  tags.tsx              标签管理
modules/capture-kit/    Android 系统相机输出 + iOS AVFoundation 采集模块
src/
  components/           设计稿组件（TagChip / ClipCard / PlanRow / MaterialRow / LoopVideo …）
  domain/               纯函数：类型、区间校验、序号、导出树、级联删除
  lib/                  文件系统、视频导入、相机、zip、分享、权限
  store/                zustand store（全部写操作）
  theme/design.ts       设计 token（取自设计稿 design variables）
  __tests__/            主屏渲染测试
```

## 数据存在哪

```text
Documents/Slate/                       ← iOS「文件」App 里可见（已开 UIFileSharing）
  db.json                              全部计划 / 镜头 / 素材元数据（写入走 tmp → prev → 正式 原子替换）
  plans/<planId>/references/<id>.mp4   导入的参考视频副本
  plans/<planId>/shots/<shotId>/*.mp4  拍摄素材，按镜头分目录
  plans/<planId>/exports/*.zip         导出的压缩包
```

导出的 zip 内部结构：

```text
厨房快手菜 第3期/
  01_开场 · 切菜特写/
    01_01.mp4
    01_02.mov
  02_空镜摆盘/           ← 没拍到素材的镜头也会保留空文件夹
```

## 已知限制

- **缩略图是深色占位块**：`expo-video-thumbnails` 在 SDK 58 没有可用版本，`expo-video` 生成的缩略图无法落盘复用。
- **字体用系统字体**，不是设计稿的 Noto Sans SC / Inter。
- **录制时看不到提词**：Android 用系统相机时 App 在后台；iOS 自建相机按本期方案也不叠加提词。提词只在拍摄页可见。
- **iOS 自建相机需要 development build / EAS**：`capture-kit` 是本地 Expo Module，Expo Go 不包含，必须用 dev build 或 APK 验收。
- **参考镜头不裁剪视频**：存的是「源视频 + 起止时间」，源副本被删则镜头失效。
- **未提交 git**：当前工作区尚未 `git commit`，见 `.ai/notes/` 下的工程笔记。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| 手机扫码后一直转圈 | 换 `npx expo start --tunnel`；确认手机与电脑同一网络 |
| 点拍摄没反应 | 系统设置里给 Expo Go 开相机 + 麦克风权限；App 内会弹「去设置」 |
| 导入视频失败 | 确认相册权限；个别机型返回的时长为空会提示换一个视频 |
| 导出很慢或失败 | 素材总量大时 zip 会跑一会儿；先确认设备剩余空间 > 素材总量 + 100MB |
| 打开就白屏 | 数据文件可能损坏，App 会备份为 `db.corrupt-*.json` 并提示重试 |

## 研发过程产物

`.ai/` 下保留完整 SDLC 记录：Spec、澄清、技术设计、审批、执行计划、自测报告、Review、知识与 Lesson。
从 `.ai/README.md` 开始看。
