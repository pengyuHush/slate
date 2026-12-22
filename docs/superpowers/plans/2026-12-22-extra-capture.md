# Slate 第三版 · 临时加拍 Implementation Plan

> **For agentic workers**　执行时按环境使用 superpowers:subagent-driven-development 或 superpowers:executing-plans。仅在实际完成后勾选。

**Goal**　现场点一次打开相机，连拍后回到原位。临时原片可以保留、归类或直接交付。

**Architecture**　计划独立持有加拍记录。共用入库日志和串行提交，以稳定原片 ID 贯穿回放、归类、初筛和导出。

**Tech Stack**　Expo Router、React Native、TypeScript、Zustand、expo-video、expo-file-system、fflate、Vitest、Jest。复用已有 Android 系统相机和 iOS 原生相机。

基线为工作区 0.2.5（build 8）。[交互与 E01–E16](../../ux/11-extra-capture.md) · [技术设计](../../ux/12-extra-capture-technical-design.md)。0.2.6 的执行证据见[第三版验证记录](../../ux/13-extra-capture-validation.md)。路径相对仓库根目录。每项按测试先行的顺序实施，分组与全量执行结果见验证记录。任务顺序为 T01–T04 数据，T05–T07 现场，T08–T10 整理与交付，T11 联验。

## 独立审核后的四项调整

| 编号 | 应保证的结果 | 任务 | 验收 |
| --- | --- | --- | --- |
| P0-01 | 写库失败后仍能恢复原请求，同号异源不能覆盖、放弃或消费 | T01、T03、T04 | E13 |
| P0-02 | 恢复的原片归类后立即可初筛，核验失败不占条次 | T02、T09 | E14 |
| P0-03 | iOS 从启动录制到入库完成保护相机页，终态只处理一次 | T05 | E15 |
| P1-01 | 旧交付可确认、可释放已核验副本，过期清单不能再分享 | T10 | E16 |

## 数据与原片

### T01　兼容 V2 与测试样例

- [x] 新建 `src/domain/__tests__/fixtures/extra.ts`、`src/domain/__tests__/extra.test.ts`。用同名计划和演示镜头建立样例。第 03 镜在工人轮次中，历史上界为 04，当前没有留存正式条。另试无镜头计划。保留一份无新字段的 0.2.5 V2 数据和一份旧镜头入库日志。
- [x] 按设计第 2 节修改 `src/domain/types.ts`、`src/domain/validateDb.ts` 和 `src/lib/fs.ts`。增加可选计划字段、正式条来源、加拍目录和两类 ID 唯一性校验。按 P0-01 给新入库的两类记录保存 importOrigin，旧库缺省时仍能加载。
- [x] 在 `src/lib/__tests__/atomicWrite.test.ts` 加两次重开，运行 `npm run test -- extra.test atomicWrite`。预期旧库无需重建，重复所有者、跨计划路径和临时 ID 进入确认列表均拒绝。

### T02　加拍入库与一次归类（依赖 T01）

- [x] 新建 `src/store/__tests__/extraActions.test.ts`，覆盖 E07、E08。并发提交相同请求、重复点击同目标和竞争不同目标，注入写库失败及目标取消。
- [x] E14 先把临时条记为 missing，再恢复同大小原片。断言归类写入 present，未拍镜头变待确认。再试文件仍缺失、大小不符、无法核实和已标 corrupt。失败不删临时条、不分配正式条次。对同一目标的重复调用不得重置已更新的评级和可用性。
- [x] 新建 `src/domain/extra.ts`、`src/store/extraActions.ts`，在 `src/store/index.ts` 注入已有 commit。实现查找实际所有者、提交已核验原片和 moveExtra(planId, extraId, shotId)。按 P0-02 在同一串行提交内重新核查可读性与大小，移除临时行并创建正式条。展开原记录后显式赋值 `availability: 'present'`。
- [x] 运行 `npm run test -- extraActions store`。断言第 05 条只分配一次，临时 02 不改号，下一条为 03。移动前后 URI、素材 ID、相册写入次数和总字节不变。核对已通过、主动补拍、未拍和只读目标。

### T03　复用入库日志（依赖 T02）

- [x] 扩展 `src/lib/__tests__/captureImport.test.ts`，加入 E06 的复制中断、目标已就位、入库成功未更新日志、相册回执未知、发布中归类后重启、跨目标重复回调和旧日志恢复。并发测试同号异源，失败后串行测试跨计划、跨镜头及加拍与正式目标冲突。只有同身份可复用在途结果，冲突方必须失败且不能消费回放。
- [x] E13 先让 A 复制就位、写库失败，等 active 释放。用同号的 B 分别变更计划、镜头、目标类型、source、同大小不同源 URI 或已知长度，尝试重试、放弃、取回放。断言 A 日志内容、进度和文件字节不变，B 不拿到素材 ID、不发相册。清空内存重启，恢复 A，精确比对入库和相册各一次且都是 A，再试迟到的 B。
- [x] 改 `src/lib/camera.ts`、`src/lib/captureImport.ts`。按 P0-01 统一比较在途请求、持久日志和已入库身份。先登记 active 再启动异步工作，复用副本、写删日志和发布前后核对身份与最新阶段。禁止仅按 ID 覆盖、清理或消费。覆盖最初长度未知后补实测值、损坏日志、无日志孤立副本及旧普通日志。按明确的 CaptureTarget 选路径，错误提示区分同号冲突和可重试失败。
- [x] 改 `src/lib/thumbs.ts`、`src/store/index.ts`，按 ID 回填移动前后缩略图。运行 `npm run test -- captureImport thumbs extraActions`。预期重复恢复至多一条，发布结果未知不重发，迟到封面不创建新记录。

### T04　删除与清理（依赖 T03）

- [x] 在 `src/domain/__tests__/extra.test.ts`、`src/store/__tests__/extraActions.test.ts`、`src/lib/__tests__/captureImport.test.ts` 覆盖 E10。包括删除参考时同目录有已归类 01 和未归类 02，删除提交失败、清理失败、重启及在途回调。
- [x] 复用 `src/domain/cascade.ts` 的级联结果和 `src/lib/db.ts` 的原子写入，修改 `src/domain/extra.ts`、`src/store/index.ts`、`src/store/extraActions.ts`、`src/lib/captureImport.ts`、`src/domain/types.ts`、`src/domain/validateDb.ts`。按设计第 3 节与删除一起持久化终止信息，启动先处理待清理记录。只删除可验证的应用内副本。补 E13，持久终止信息仅能清理匹配原身份的文件、日志和回放，冲突时保留待核实项。普通镜头回归原有删除和初筛引用清理。
- [x] 运行 `npm run test -- cascade extraActions captureImport atomicWrite`。核对删除目标镜头的参考后 02 可播，已归类的 01 不残留、不复活。删计划不影响同名计划和系统相册。

## 现场录制

### T05　双端相机与无评级回放（依赖 T03、T04）

- [x] 新建 `src/__tests__/extraCapture.rtest.tsx`，并扩展 `src/__tests__/capture.rtest.tsx`。模拟 E01、E05、E06，分别从 Android 返回值和 iOS 回执进入，覆盖首次取消、续拍取消、拒权、保存中返回及重复聚焦。测试切后台、续拍前停止回放、续拍取消回上条暂停位置及旧事件不抢播。
- [x] 新建 `app/plan/[planId]/extra-capture.tsx`、`src/components/ExtraPlayback.tsx`、`src/lib/extraCapture.ts`。仅用户手势生成一次启动凭据。按设计第 4 节实现打开、保存、回放与续拍。修改 `app/capture.tsx` 增加计划级目标验证，保留普通拍摄的 shotId 检查。
- [x] E15 在 `src/__tests__/capture.rtest.tsx` 分别延迟开始事件、停录回执和写库，普通拍摄与加拍各跑一遍。触发移除路由、关闭、重复按键、过期放弃确认、旧回执、切后台和重复成功事件。断言仅一次停录、一次入库、一次返回，等待回执时原生视图仍挂载。再验证确认放弃、启动失败、停录失败、通用错误、录制终止错误及入库重试。
- [x] 按 P0-03 修改 `app/capture.tsx`，配置相机页原生手势、usePreventRemove 和同步操作锁。等待回执早于 importing，先锁定停录意图再调用原生。更新 `modules/capture-kit/index.ts`、`modules/capture-kit/ios/CaptureKitModule.swift`、`modules/capture-kit/ios/CapturePreviewView.swift` 和 `modules/capture-kit/ios/CaptureSessionController.swift`，按文件绑定单次录制标识并区分录制终止错误和设备提示。仅处理本次终态，解锁生效后再执行一次返回。
- [x] 运行 `npm run test:ui -- --runInBand extraCapture capture takeReview`。连续三条返回一次即可离开，未保存不提示成功，恢复前台不重复启动。普通拍后「再保一条」仍可用。

### T06　清单入口和返回（依赖 T05）

- [x] 在 `src/__tests__/fieldList.rtest.tsx` 和 `src/__tests__/navStack.rtest.tsx` 加入 E01、E02。覆盖空计划、无匹配、工人和自然光、两种查看顺序及排序草稿。
- [x] 改 `app/plan/[planId]/index.tsx`、`src/components/ShotList.tsx`。标题栏入口不依赖镜头数量，排序或批量编辑时隐藏。复用原清单实例，不重复消费首页继续指令。
- [x] 运行 `npm run test:ui -- --runInBand fieldList navStack extraCapture`。核对原过滤、锚点、继续目标和成片顺序，零镜头也能加拍。

### T07　恢复参考与提词（依赖 T05）

- [x] 新增 `src/__tests__/extraEntry.rtest.tsx`，以 12–18 秒片段验证 E03、E04。模拟播放器重新挂载、来电、迟到的准备完成事件、收工单镜补拍与提词手动滚动。
- [x] 改 `app/plan/[planId]/shoot/[shotId].tsx`、`src/components/LoopVideo.tsx`、`src/components/Teleprompter.tsx`。录前读取绝对进度，捕获倍速和播放状态。冻结滚动、停止语音，回到同一参考后只恢复一次。原来暂停的 3 秒对应源文件 15 秒。检查 `src/components/VoiceInput.tsx` 卸载取消逻辑，补测语音输入不抢占相机麦克风。
- [x] 运行 `npm run test:ui -- --runInBand extraCapture takeReview navStack screens`。断言无重叠音源、旧事件不抢播、回收工不核销遗漏、原镜条次不变。

## 整理与交付

### T08　临时列表和计划统计（依赖 T02、T06）

- [x] 新建 `src/__tests__/extras.rtest.tsx`。扩展 `src/domain/__tests__/shotIndex.test.ts`，验证仅加拍计划、移入后总量守恒、无可选镜头、同名目标与取消选择。
- [x] 新建 `app/plan/[planId]/extras.tsx`。改 `app/plan/[planId]/index.tsx`、`app/(tabs)/materials.tsx`、`app/(tabs)/me.tsx`、`app/(tabs)/index.tsx`、`src/domain/shot.ts`。临时列表只预览和归类，不复用评级手势。测失焦、锁屏、后台和打开目标选择器立即暂停，前台不自动出声。按成片顺序列本计划可拍目标。仅加拍计划展示交付入口。
- [x] 运行 `npm run test -- shotIndex extraActions` 和 `npm run test:ui -- --runInBand extras screens`。核对 E01、E07、E08、E10。空列表自动隐藏入口，镜头进度不计入临时原片。

### T09　全计划初筛汇总（依赖 T08）

- [x] 在 `src/__tests__/extras.rtest.tsx` 与 `src/store/__tests__/extraActions.test.ts` 加 E11、E12，保留 `src/__tests__/review.rtest.tsx` 与 `src/store/__tests__/reviewActions.test.ts` 回归。
- [x] 修改 `src/components/ReviewSummary.tsx`、`app/plan/[planId]/review.tsx`。只在全计划汇总展示「查看临时加拍 · N 条」，进入列表不关闭初筛会话，返回使用 newReviewIds 重新统计。
- [x] 运行 `npm run test -- reviewActions`、`npm run test:ui -- --runInBand review extras`。预期临时条数 2→1→0，新增 0→1→2。未点「初筛新增」不播放，原暂留项保留，单镜不显示入口。
- [x] 用 E14 的预检后样例（临时条已标为 missing）恢复文件，直接从汇总归类。断言 newReviewIds 只新增该 ID 一次，「初筛新增」后该条进入可播放队列，不进 unreadable。重开后状态一致。运行 `npm run test -- extraActions reviewActions` 和 `npm run test:ui -- --runInBand review extras`。

### T10　四种交付范围、CSV、分包与历史交付（依赖 T02、T08）

- [x] 在 `src/domain/__tests__/exportTree.test.ts`、`src/domain/__tests__/exportParts.test.ts`、`src/lib/__tests__/export.test.ts` 与 `src/__tests__/delivery.rtest.tsx` 加 E09。覆盖仅加拍、混合、缺片、分包边界、单条直传、预览后归类和 0.2.5 旧批次。
- [x] 沿用 `src/domain/exportCsv.ts`，修改 `src/domain/exportTree.ts`、`src/lib/export.ts`、`src/lib/exportMedia.ts`、`src/store/fieldActions.ts`，按设计第 6 节区分正式和临时目录的清单、文件核实及直传名。沿用 planParts 算法。改 `app/plan/[planId]/archive.tsx` 与 `src/components/FolderCard.tsx` 展示排除数量和无镜号缺片提示。
- [x] E16 在 `src/lib/__tests__/export.test.ts`、`src/__tests__/delivery.rtest.tsx` 覆盖「旧包已发未确认 → 归类 → 重启 → 同范围新包保存 → 旧包确认 → 释放旧副本 → 重启」。再试 0.2.5 旧快照首次加载时已过期、快照落盘后切指针失败、旧分享迟到、空范围查看历史、原件直传、路径及大小不符、重复释放。确认旧包和旧 CSV 均拒绝重发，新批次、正式和临时原片不变。
- [x] 新建 `src/lib/deliveryHistory.ts`，按 P1-01 分批次存取 format 2 快照、维护当前指针并幂等读取旧记录。调整 `src/lib/export.ts` 的 restoreBatch、deliver、shareBatchCsv，分享检查当前批次和清单，历史收件及释放按批次重新核验。改 `app/plan/[planId]/archive.tsx`，在当前批次分支外按需展示「历史交付」。保留 0.2.4 的 `src/lib/legacyDelivery.ts` 清理路径。
- [x] 保留空批次回归。仅加拍切到精简范围、所有文件缺失分别验证，无可交付文件时不显示「本批全部已收到」、重建、分享或生成空包，仍能核对排除或缺片数量、切换范围并处理历史。
- [x] 运行 `npm run test -- export zip legacyDelivery`、`npm run test:ui -- --runInBand delivery`。实际解压小预算多包，按 ID 和字节比对临时与正式文件、CSV 及直传。旧预览拒绝分享，未变动的旧包仍能续传。

## T11　回归与试用

- [x] 依次执行 `npm run typecheck`、`npm run lint`、`npm run test:all -- --runInBand`。要求全部通过，记录失败及复测。第二版的 196 个单元与 72 个界面测试只作基线。
- [x] 新建 [第三版验证记录](../../ux/13-extra-capture-validation.md)，对照 E01–E16 记录自动化覆盖和未验证项。E13 用故障注入比对来源和恢复，E14 以缺片样例联查镜头状态与初筛。
- [x] Android 生成 0.2.6 试用包，核对签名、版本、架构、对齐和 CRC。iOS 离线导出 Hermes 包。
- [ ] 在 Android 和 iPhone 上实测适用场景。E14 从真实交付预检开始。E15 需重建 iOS 原生包，在 iPhone 实测停录后立即侧滑、关闭和连按，记录回执与返回次数。E09、E16 在 Mac 核对解包内容、实际文件名与释放前后的副本。
- [x] 根据已验证行为更新 `README.md`。保持 0.2.5 V2 升级路径。不要清空用户设备或覆盖唯一旧包。
