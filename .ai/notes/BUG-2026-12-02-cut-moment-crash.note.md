# BUG-2026-12-02-cut-moment-crash

状态：DONE。

## 自测（2026-12-02 20:47，pid 23936）

修复包覆盖安装后，用户按原路径操作。进程从 20:46:38 启动后一直活着。20:47:23 第二个 ExoPlayer 创建时，前一个还在。随后约 5 秒内连续创建并释放多路播放器。崩溃缓冲为空，进程日志里没有 OutOfMemoryError、LoadTask 分配失败，也没有把堆夹到 256MB 的记录。20:47:37 用户把 App 切到后台，进程仍在。

## 已确认

- 环境：今天的 Android APK `D:\slate\dist\app-release.apk`，版本 0.1.0。
- 「泵快」是笔误。点「截取此刻」是闪退，不是快进。
- 杀掉 App 再进同一拆解页，拖主视频下方时间轴也闪退。
- 20:33 已用 adb 抓到崩溃缓冲。本机原先没有设备，连上小米 17 之后才读到。

## 代码位置

- 点「截取此刻」：`app/plan/[planId]/reference/[refId].tsx` 的 `onCut`。
  区间合法时会 `pause()`，然后打开 `ClipNameSheet`。
  这张命名卡是 Modal，里面 `ClipTrimControls` 会再创建一个 `LoopVideo`，和主播放器用同一个视频文件。
- 拖主时间轴：`Timeline` 的 `onSeek` → `LoopVideo.seekTo` → `player.currentTime =`。
  `Timeline` 只有 `onPress`，没有按住拖动的处理。手指移动超过阈值时，这次点击可能根本不会 seek。
- 主播放器在 `ScrollView` 里，`expo-video` 默认是 SurfaceView，没有设置 `surfaceType="textureView"`。

## 补充复现（用户点选）

- 点「截取此刻」：手指按下就回桌面，命名卡一帧都看不到。
- 拖主时间轴：手指一动就回桌面，不是松手才崩。

## 由此能排除的

- 不是命名卡里拖终点。命名卡根本没画出来。
- 不是时间轴 `onPress` → `seekTo`。`Timeline` 只在松手且移动很小时才 `onPress`，手指一动就崩发生在 seek 之前。

## 系统日志（2026-12-02 20:33，adb）

设备：小米 17，`com.slate.app` 0.1.0。崩溃缓冲和 dropbox 里，今天这个包的闪退都是 `java.lang.OutOfMemoryError`。Java 堆增长上限 268435456（256MB），死亡时 footprint 已经顶到这个上限，剩余不足 1%。

和两次弹窗对得上的记录：

- 20:18:50 主线程。`expo.modules.video.player.VideoPlayer` 在 `expo.modules.MainQueue` 上。弹窗最后一条是 20:18:49.713 的 `player:setup-done preview-player`。
- 20:25:17 `ExoPlayer:Playback`，`MediaCodec.getOutputBuffer`。进程只活了 10.8 秒。弹窗最后一批是 20:25:17.588 的预览 `startMs`。
- 20:31:18 `ExoPlayer:Loader:ProgressiveMediaPeriod`。`OutOfMemoryError thrown while trying to throw OutOfMemoryError`。进程从约 20:25:22 活到 20:31:18（约 6 分钟）。

这三处堆栈都是堆已经满了之后，下一次几十到一千字节的分配失败。

## 20:36 这次（pid 15508）把填堆的路径对上了

进程 20:36:06 创建，20:36:25 死亡。

- 20:36:10 第一个 `ExoPlayerImpl` 初始化（拆解页主播放器）。
- 20:36:16 第二个 `ExoPlayerImpl` 初始化（点「截取此刻」后的预览播放器）。随后出现两个 AVC 解码器 `avcD_612`、`avcD_613`。
- 20:36:17 堆已经是 254MB/256MB，GC 几乎收不回。`LoadTask: OutOfMemory error loading stream`，失败的分配正好是 65548 字节（Media3 的 64KB 缓冲块）。ART 想把堆涨到 351MB，被增长上限夹回 256MB。
- 20:36:25 主线程在 `VideoPlayer` 发送 `timeUpdate` 时再次分配失败，进程退出。

Media3 1.9.1 的 `DefaultLoadControl` 对 `file` / `content` 本地源使用 `DEFAULT_VIDEO_BUFFER_SIZE_FOR_LOCAL_PLAYBACK`，静态初始化里的本地视频缓冲目标是 210239488 字节（约 200MB）。应用 Java 堆上限是 256MB。主播放器把本地视频读进这些仍被引用的 64KB 块之后，命名卡里的第二个播放器再要下一块就失败。

拖主时间轴时堆已经顶满，下一次分配同样会把进程打死，所以和点「截取此刻」是同一条堆上限，不是另一套崩溃。

包不是 debuggable，读不到应用目录里的视频体积。

## 第二次取证（2026-12-02 20:25 截图）

弹窗只有 8 行，全是 `player:before-native preview-player`，`startMs` 在 67ms 内从 40698 增到 41583。
旧实现把 `startMs` 放进「只写一次」的键里，每次起点变化都占一行，再只显示最后 8 行，所以第一次挂载步骤被盖掉了。

预览播放器的 `startMs` 取区间终点（默认拖的是终点）。代码里会改这个数的只有终点滑杆的 `onRangeChange`。
`useVideoPlayer` 不会因为 `startMs` 变化而重建播放器，变化后走的是再次 `seekTo`。

这次不能和第一次的 `setup-done` 并成同一个根因：第一次停在预览播放器创建回调返回后；这一次停在终点数值连续变化时。

## 第三次取证

关键步骤单独保留，高频变化只留最后一条，弹窗全文展示，最后一条放在最上面。
主播放器不再写标记。


最后一行是 `player:setup-done preview-player`，`startMs=2096`。
从 `cut:enter` 到这一行大约 12ms。

已走到：区间检查通过、`pause()` 返回、命名卡开始渲染、微调控件渲染、第二个播放器的 JS 初始化回调返回。
还没走到：命名卡画出来。这次记录里没有 `timeline:`，所以不是拖时间轴那次。

`setup-done` 写在 `currentTime =` 之后。这个赋值只是把 `seekTo` 丢到主线程，回调返回不等于跳转完成。
回调返回后、下一帧绘制前，还会发生：函数返回、原生 `VideoView` 挂上、`useLayoutEffect`、再次 `seek`。
这几步还没分开，不能写成根因。

## 取证包

用户同意后加了同步落盘标记，尚未改播放和截取行为。
安装包：`D:\slate\dist\app-release-trace.apk`。
闪退后再打开，弹窗「上次停在」就是进程死前写下的最后几步。


## 和代码对得上的两条路径

1. 「截取此刻」在区间合法时会 `setPending`，同一轮渲染里打开 Modal，并新建第二个 `LoopVideo`（同一个视频文件）。播放器默认是 SurfaceView。进程若死在这次挂载，用户就看不到命名卡。
2. 主播放器铺满画面，时间轴叠在上面，整页在 `ScrollView` 里。手指在时间轴上移动时，要么碰到这块 SurfaceView，要么带动 ScrollView。`Timeline` 自己没有移动处理。

两条都碰到 SurfaceView，但触发不一样：一个是新建第二个画面，一个是手指在现有画面上移动。没有堆栈之前不能写成同一个根因。

相近的旧记录 `LESSON-2026-12-02-slider-locationx-jumps` 只解释命名卡里向后拖终点会跳回开头，不解释闪退。
