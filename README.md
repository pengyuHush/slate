# 成片 · Slate

一款离线拍摄助手（Android / iOS）。把参考视频手动或[自动拆成镜头](modules/shot-analysis/README.md)，按人物、光线等条件筛选清单，连续拍摄或导入素材。临时加拍可直接交付，也可移入镜头后初筛。同一镜头有多条素材时，用「同镜 PK」逐轮对比，最后确认首选。收工时检查遗漏，按评级和固定条次分包交付，每包附 CSV 清单。

**从 0.2.4 至 0.2.7 升级保留 V2 计划和素材，无需卸载。** 更早的 V1 数据库不支持迁移，请先用原版导出并核对原片。卸载会删除本机应用数据，导出包不能还原计划。

## 开发

推荐 Node.js 22.13+（22.x）。在仓库根目录运行：

```sh
npm ci --legacy-peer-deps
npm start
```

Expo Go 仅供部分页面预览。拍摄、自动拆镜和离线语音需原生包。检查代码用 `npm run typecheck`、`npm run lint` 和 `npm run test:all`。

## Android APK（Windows + WSL2）

首次构建前，在 Windows 按[离线语音说明](modules/offline-speech/README.md)准备模型和 Android 运行库。WSL 中需备好 `~/tools/node`、`~/tools/jdk`（17）和 `~/tools/android-sdk`，并将 Node 加入 PATH。

在 WSL 的仓库根目录初始化一次：

```bash
mkdir -p ~/slate
tar --exclude=node_modules --exclude=.git --exclude=android --exclude=release --exclude=.expo --exclude=.ai -cf - . | tar -C ~/slate -xf -
cd ~/slate
npm ci --legacy-peer-deps
node modules/offline-speech/prepare.mjs android
npx expo prebuild --platform android --no-install
```

之后在 Windows 仓库根目录任选一条命令打包：

```powershell
npm run build:apk:wsl               # 递增补丁版本和 versionCode
npm run build:apk:wsl -- -NoBump    # 保持版本，覆盖同名 APK
```

产物为 `release/slate-<版本>-arm64-release.apk`。脚本复用 WSL 的原生工程和依赖，依赖变更后需在 `~/slate` 同步更新。

## iPhone 自用版（Windows）

0.2.6 更新了 iOS 相机接口，请使用本版源码重新构建基础包。

1. 在 [GitHub Actions](https://github.com/pengyuHush/slate/actions/workflows/ios-unsigned.yml) 运行工作流，下载 `slate-ios-base-编号.zip`。
2. 在同版本源码中放好[授权模型和许可文件](modules/offline-speech/README.md)，用 Python 3.10+ 执行 `python scripts/finish-ios.py "<基础包 ZIP 路径>"`。
3. 用 [Sideloadly](https://sideloadly.io/) 在本机签名并安装 `release/slate-<版本>-ios-unsigned.ipa`。

请勿提交模型、签名凭据或完整 IPA。
