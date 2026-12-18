# Android 去拍摄误报无系统相机

## 真机证据

- 设备：Xiaomi 17 / HyperOS 4
- APK：0.2.0 / versionCode 3
- `ACTION_VIDEO_CAPTURE` 解析到 `com.android.camera/.OneShotVideoCapture`
- `dumpsys package com.slate.app`：`android.permission.CAMERA: granted=false`
- logcat：

```text
Permission Denial: starting Intent { act=android.media.action.VIDEO_CAPTURE ... }
from com.slate.app ... with revoked permission android.permission.CAMERA
```

## 根因

App 启动系统相机前没有请求 Android CAMERA 运行时权限。系统抛出
`SecurityException`，`CaptureKitModule` 又把它统一映射为 `no-camera-app`。

## 修复约束

- 不把 `SecurityException` 当作“无相机 App”
- 拒绝权限时保留相册入口，并提供“去设置”
- 录像文件仍按原字节入库，不改变采集与导出链路
