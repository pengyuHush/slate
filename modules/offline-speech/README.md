# Android 和 iOS 中文离线输入

使用 [VoxNexus-ASR-zh-28M-v1](https://huggingface.co/voxnexusai/VoxNexus-ASR-zh-28M-v1) 流式 INT8 与 sherpa-onnx 2.0.2。安装后本地识别，无需联网，录音只在内存中处理。

轻点输入框打字，长按 380 毫秒后开始录音，松手结束。首次授权打断手势时，请再长按一次。最长 60 秒，可取消、替换、追加，提词和简介追加会换行。没有原生模块时保留键盘输入。

## 构建前准备

1. 在官方模型页完成授权后将 LICENSE、NOTICE 放到本模块的 model/，将流式 int8/ 的 5 个文件原样放到 model/int8/。不要使用 offline-int8 或 MNN 包。按随附许可确认分发条件。受限文件不进入 Git。
2. 在仓库根目录安装 npm 依赖，运行 `node modules/offline-speech/prepare.mjs android` 或在 Mac 运行 `node modules/offline-speech/prepare.mjs ios`。脚本下载官方运行库并验证校验值。模型清单和词表按 Hugging Face 文件标识校验，权重按清单校验。
3. Android 沿用 WSL 构建脚本，iOS 在准备好文件后执行 pod install 并用 Xcode 构建。项目的 [GitHub Actions 个人测试流程](../../README.md#iphone-自用版windows) 在云端只下载运行库，回到 Windows 后再合并授权文件。不要把令牌放入客户端。

## 输入位置

- 新建与编辑计划中的计划名称、期数或备注、描述。
- 导入及修改参考视频名称。
- 拆解页中的镜头命名和编辑、镜头库改名、计划参考镜头清单改名。
- 标签新建与改名。
- 拍摄页面的提词编辑。

## 真机检查

在断网条件下打开计划名称，授权后等到“正在听”再说话。检查取消不覆盖原文字、结束后可替换或追加、切后台停止采集、拒绝授权仍可打字，以及提词时参考视频会暂停。语音识别不自动加入标点，数字和专有名词可能需要手动修正。
