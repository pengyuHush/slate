# Slate 首版现场拍摄 Implementation Plan

> **实施进度**　T01–T13 已接入 App，T14 已通过自动化回归。勾选表示已执行的工作，未勾选的复合项目仍有专项场景或设备操作待核对。实际测试文件、结果与限制见[验证记录](../../ux/07-field-shooting-validation.md)。

**Goal**　让同一份拍摄计划支持按人连续拍摄、收工核查和按固定条次交付，保留无标签、无评价的直接拍摄路径。

**Architecture**　纯函数负责状态、排序、队列和交付清单。Zustand 串行提交，文件服务维护可恢复的原片入库，路由只在提交成功后改变。

**Tech Stack**　Expo Router、React Native、TypeScript、Zustand、expo-file-system、expo-video、fflate、Vitest、Jest。沿用现有原生相机模块。

---

基线 `3e0c035`。先读 [需求](../../ux/05-field-shooting-requirements.md)、[技术设计](../../ux/06-field-shooting-technical-design.md) 与 [验收样例](../../ux/05-field-shooting-acceptance.md)。下文保留规划时的文件名与测试命令，部分用例在实现时并入已有套件。

## 交付顺序

| 阶段 | 顺序 | 可以上手验证的内容 |
| --- | --- | --- |
| 准备 | T01 → T02 → T03 | 验证全新初始化、数据约束和写入失败保护 |
| 第一次试用 | T04 → T05 → T06 → T07 → T08 | 在测试副本上启用新格式，筛选、调序、确认可用、跳过、继续、直接导出 |
| 第二次试用 | T09 → T10 → T11 → T12 → T13 | 完整双端拍摄、回放、收工、评级、缺失检查和交付 |
| 回归 | T14 | 全量自动化与三端实际文件核对 |

T01–T05 的新类型与纯函数可并存于旧运行路径。T06 同步切换存储、读写入口、页面和测试样例。未完成 T08 前不分发测试包。第一次试用即可按人物查遗漏数量，完整收工操作在 T11 接入。两个试用版共用同一份 V2 格式。

每个任务先补最小失败用例，确认失败原因，再实现并复跑同一命令。涉及已有行为变化的测试需替换旧业务断言，保留异常、边界和路径检查。任务结束执行 `npm run typecheck`。以下命令为后续实施时的验证步骤，预期通过，不代表已运行。

## 准备工作

### T01　准备独立测试样例

涉及 `src/domain/__tests__/fixtures/field.ts` 和 `src/domain/__tests__/exportTree.test.ts`。

- [ ] 按验收文档建立现场 A、另一计划 B、交付 C 和新库 D。加入同名镜头、相同时间的不同条次、物理数组与成片顺序不一致的样例。
- [x] 固定拍摄轮次和交付文件预期。运行 `npm run test -- exportTree` 核对基线。故障注入只用独立测试数据。

### T02　定义新库和唯一顺序来源

涉及 `src/domain/types.ts`、`src/domain/validateDb.ts`、`src/domain/__tests__/validateDb.test.ts`。

- [x] 按设计第 1 节定义全新 V2 和内置标签。空计划 editOrder 为空，shootOrder 为 null。不做旧库迁移和降级。新结构无 Shot.index。
- [x] 校验 ID 唯一、引用同计划、顺序为排列、确认归属、条次上界与单首选。模拟数组乱序、重复 ID 和跨计划引用。运行 `npm run test -- validateDb`。

### T03　保护新数据启动与写入

涉及 `src/lib/fs.ts`、`src/lib/db.ts`、`src/lib/__tests__/atomicWrite.test.ts`、`src/lib/__tests__/dbStartup.test.ts`。

- [x] 区分全新安装、正常 V2、文件不可读、版本不支持与残留数据。不能把读取失败当空库，不能自动清除或转换已有数据。
- [ ] 模拟替换前后中断并重启。运行 `npm run test -- dbStartup atomicWrite validateDb`，保留 File.move 改写实例 URI 的回归，核对 D01、D02 的存储部分。

## 第一次试用

### T04　统一判断镜头状态、评价和进度

涉及 `src/domain/field.ts`、`src/domain/__tests__/field.test.ts`。

- [ ] 表驱动覆盖五种镜头状态、取消后恢复、主动与自动补拍、删除最后一条、删除首选还有候选、多人同框去重和零目标。覆盖 B03、B04、B11 的纯逻辑。主动标补拍时清空 confirmedIds，保留评级。确认状态只认当前有效确认，旧首选不能自动复活。
- [x] 实现 `statusOf(db, shot)`、`summarizeScope(db, shots)` 及确认、评级、更换首选、失效和恢复操作。独立计算 captured、approved、target、remaining。禁止把待筛选、备选直接计为通过。
- [ ] 运行 `npm run test -- field.test`，断言 A 的初始工人通过 1/6，取消 05 后 0/5，全部取消时不报完成。

### T05　两种顺序和连续拍摄

涉及 `src/domain/shootingRound.ts`、`src/domain/__tests__/shootingRound.test.ts`。

- [ ] 先写 A02、A04、A05、A06 及 B05、B06 的范围测试。序列化后重载两份已通过的 08，一份由手动点行重拍产生，另一份由检查面板完成。断言前者继续 08，后者接 10。补末镜跳过和当前位置被删除。
- [x] 实现 `filterShots`、`reorderVisible`、`startRound`、`advanceRound`、`resumeRound`、`wrapScope`。顺序、轮次和已跳过项只存 ID。检查模式不改轮次，只核销已解决的遗漏。已通过的主动起拍项要能在中断后恢复。
- [ ] 运行 `npm run test -- shootingRound`，用验收示例核对整个 ID 序列和隐藏位置，动态筛选消失时仍从原 cursor 推进。

### T06　统一切换读写、入库与既有页面

涉及 `src/store/index.ts`、`src/store/commit.ts`、`src/domain/types.ts`、`src/domain/shot.ts`、`src/domain/cascade.ts`、`src/lib/camera.ts`、`src/lib/db.ts`、`src/lib/web-demo.ts`、`app/_layout.tsx`。测试在 `src/store/__tests__/store.test.ts`、`src/domain/__tests__/shotIndex.test.ts`、`src/domain/__tests__/cascade.test.ts`。

- [ ] 移除旧创建序号测试，改测两种顺序独立、同名行、删除及追加。用延迟写入、失败后重试、封面晚到、刚通过即重启构造失败用例。将「有素材即完成」改为分别断言已拍与已通过。新增计划删除后无悬空轮次、删除最高条次后仍递增的断言。
- [x] 切换 Db、emptyDb、loadDb、Web 演示数据和测试工厂。根页加载成功前不回填封面。复用现有启动错误页，替换「空库启动」旧提示，不兼容时提示需全新安装，禁止自动覆盖。
- [x] 以串行 `commit(command)` 替换延时保存。队首读取最新数据，校验、生成、写入、发布。所有变更路径走同一入口，重试不写旧快照。先提交删除，再清文件。
- [x] 让新建、拆镜、选镜、批量入库与级联删除同步维护两种顺序。更新 `app/plan/new.tsx`、`app/plan/[planId]/reference/[refId].tsx`、`app/plan/[planId]/select-clips.tsx`、`app/(tabs)/library.tsx` 的异步返回处理。手动保存且加入清单须一次提交，失败重试不重复创建。对其他调用方逐一检查等待、错误提示和防双击。
- [x] 同步更新 `app/(tabs)/index.tsx`、`app/(tabs)/materials.tsx`、`app/tags.tsx`、`app/capture.tsx`、`app/plan/[planId]/index.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`、`app/plan/[planId]/archive.tsx`、`src/components/MaterialRow.tsx` 和 `src/components/FolderCard.tsx` 的字段读取。移除 Shot.index、nextShotIndex 和所有按 index 排序的依赖，成片编号统一来自 editOrder，素材行统一来自 takeNo，旧收藏按钮改为可设或取消备选。参考 Clip 保留 tagId。
- [x] 同步修改 `src/domain/exportTree.ts` 与 `src/lib/export.ts` 的读模型，第一轮只用完整可读的样例验证成片序、固定条次和直接导出。把 `src/domain/__tests__/exportTree.test.ts`、`src/lib/__tests__/export.test.ts` 的旧文件名预期改为评级与条次，保留空目录、扩展名和名称清理用例。
- [ ] 运行 `npm run test:all -- --runInBand`，核对所有变更过的运行类型、Web 样例和测试桩。在测试副本执行 D01、D02。新库未通过保护测试时不得进入试用。

### T07　清单、分组和编辑

涉及 `app/plan/[planId]/index.tsx`、`app/tags.tsx`、`src/components/ShotList.tsx`、`src/components/FieldFilters.tsx`、`src/__tests__/screens.rtest.tsx`。

- [x] 写清单折叠与展开参考区、无筛选开拍、零结果、批量增减标签、取消编辑和隐藏行原位保留的交互测试。保留原参考改名、选择镜头、空计划导入用例。
- [x] 使用同一份清单和独立草稿实现顺序切换、手柄拖动与上下移动按钮。只在编辑态响应拖动，批量标签编辑与排序互斥。拍摄排序保留当前筛选，仅交换可见位置。成片排序临时展开全片，保存或放弃后恢复原条件。人物快捷筛选，其他条件按需展示。显示整片及当前范围进度、全部人物遗漏数。
- [x] 行菜单实现改名、单镜标签、主动补拍、取消与恢复拍摄。A07 先取消已通过的 05，确认保留原片与原确认，已取消只能查看或恢复，禁止开拍或确认。由「已取消」找回 05，恢复后仍通过。再全部取消，验证零目标提示与恢复入口。
- [ ] 运行 `npm run test:ui -- --runInBand screens`，核对 A02–A04、A07。仅切查看视图不改变队列。

### T08　连续推进、手动确认、恢复与第一次试用

涉及 `app/(tabs)/index.tsx`、`app/plan/[planId]/index.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`、`src/store/index.ts`、`src/__tests__/navStack.rtest.tsx`、`src/__tests__/screens.rtest.tsx`。

- [ ] 写明从首页继续、当前清单点行、切后台重启、删目标、跨计划切换和到轮尾的路由栈预期。测试实际页面消费一次继续指令，不能只测静态路由。
- [x] 接通手动「确认可用」和「跳过」。连续模式确认提交后推进，普通素材查看只确认。相邻镜头替换当前页，末镜回清单，恢复锚点与筛选。首页和清单共用恢复函数，持久化主动重拍标记 manualRetakeId。重启再点继续仍是主动重拍的 08，推进后清除标记，禁止误进另一计划的同号镜头。
- [ ] 运行 `npm run test:ui -- --runInBand navStack screens`，再执行 A01–A07。A02 用全部人物的遗漏计数核对收工范围，T11 再从真实面板复测。取消 05 后恢复、零条件直接导出、从 08 起拍并跳过 10 均通过才算完成第一次试用。

## 第二次试用

### T09　入库、失败重试与系统相册

涉及 `src/lib/camera.ts`、`src/lib/capture.ts`、`src/lib/captureImport.ts`、`src/store/index.ts`、`app/capture.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`、`src/lib/__tests__/captureImport.test.ts`、`src/__tests__/capture.rtest.tsx`。

- [x] 模拟重复回调、临时文件复制中断、库写入失败、相册独立失败、同一镜头连续录制、相册多选部分失败和请求所属计划已删除。断言不会提前清理唯一源或重复生成素材。
- [x] 让两个平台共用 requestId 对应的目标和 materialId。按技术设计第 5 节完成待处理记录、文件就位、入库和相册清理。仅相机源调用系统相册，保留平台要求的临时路径。重启只检查待恢复请求，不自动重放录制或重复发布。
- [ ] 运行 `npm run test -- captureImport capture originalImport videoMultiSelect store` 和 `npm run test:ui -- --runInBand capture screens`。保留权限、画质、临时文件、相册原格式与最多 10 条的原有用例，验证 B08、B09、B10。按技术设计第 5 节逐阶段注入崩溃，验证幂等重试、相册结果未知和终结请求清理。

### T10　拍后回放与一次撤销

涉及 `src/components/TakeReview.tsx`、`src/components/MaterialRow.tsx`、`src/components/LoopVideo.tsx`、`src/store/index.ts`、`app/(tabs)/materials.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`、`src/__tests__/screens.rtest.tsx`。

- [ ] 先写 B01–B04、B07，明确相机成功自动回放和手动相册批量结果两种预期。替换录后仅展开列表的断言，保留原片归属和相册失败仍可播放的断言。
- [x] 新录成功消费一次精确原片 ID，底部保留「淘汰重拍」「再保一条」「通过并下一镜」。根据模式切换末镜文案和目标。双击只提交一次。错误或重拍取消保留评价，撤销只恢复相关变更。
- [x] 接入完整四档评级、首选更换提示、确认删除、主动补拍、未选首选筛选。同步素材抽屉与列表。上滑只在准备页生效，回放和参考切换时检查音频互斥。
- [ ] 运行 `npm run test:ui -- --runInBand screens navStack capture`。复测相册导入、清屏与倍速，复测 B11 的主动补拍失效，核对连续录制两条后两个备选、一次通过，原首选不丢。

### T11　收工面板与单镜补拍

涉及 `src/components/WrapSheet.tsx`、`app/plan/[planId]/index.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`、`src/lib/mediaAvailability.ts`、`src/__tests__/navStack.rtest.tsx`、`src/__tests__/screens.rtest.tsx`。

- [ ] 写 B05–B07，分别覆盖待确认预览、补拍取消、完成、撤销、系统返回与双音源。增加暂时读不到和确实缺片的区别测试。
- [x] 收工按人物另取范围，核对原片存在性并更新失效状态。补拍走单镜来源，返回刷新问题行，保留未解决跳过项。检查完成当前 08 时同步清除该镜的主动重拍标记，重启后首页与清单都接 10。检查其他镜头时原重拍位置不变。重开面板时不触发首页继续。组清零同时显示全片剩余数。
- [ ] 运行 `npm run test:ui -- --runInBand navStack screens`，复跑 A02、A06 和 B05–B07 的实际面板操作。

### T12　归档预览与导出范围

涉及 `src/domain/exportTree.ts`、`src/lib/mediaAvailability.ts`、`src/components/FolderCard.tsx`、`app/plan/[planId]/archive.tsx`、`app/(tabs)/materials.tsx`、`app/(tabs)/me.tsx`、`src/domain/__tests__/exportTree.test.ts`、`src/__tests__/screens.rtest.tsx`。

- [ ] 写 C01、C02、C04。旧空目录必须仍可表示，已过滤、已移除、未拍和丢失要区分。包含同名、中文、保留字符和多计划选择。
- [x] 改为 `buildManifest(db, planId, scope, availability)`，预览显示清单的准确路径、大小、遗漏及范围。零文件禁用，缺片需明确仅导其余。数据或范围变化使旧分享句柄失效。移除虚拟收藏目录。
- [ ] 运行 `npm run test -- exportTree` 和 `npm run test:ui -- --runInBand screens`，按暂定策略 C 默认 4 条，全部 5 条，默认缺 08 第 03 条时可明确选择导出 3 条。

### T13　可靠打包和分享

涉及 `src/domain/exportParts.ts`、`src/domain/__tests__/exportParts.test.ts`、`src/lib/export.ts`、`src/lib/zip.ts`、`app/plan/[planId]/archive.tsx`、`src/lib/__tests__/export.test.ts`、`src/lib/__tests__/zip.test.ts`、`src/lib/__tests__/zip-nodefs.test.ts`。

- [ ] 将「源文件缺失时写成 0 字节」旧断言改为明确失败并保留上次成功包。分别模拟预检后丢源、长度变化、流关闭失败、空间不足、同一分钟重复导出与取消分享。保留真实磁盘分块读写和解包内容一致测试。
- [x] 入口只接受已确认的同一清单。校验源尺寸、总量、目录开销和写入器格式能力，流式与内存路径均核对字节数。独立临时文件关闭成功才发布，重试不覆盖其他包。仅流不可用且小包符合上限时允许回退。
- [ ] 按技术设计第 7 节实现独立 ZIP 规划和超限原片直传。为 T12 归档页补充分包预览、批次标识、逐包状态和显式确认释放临时包。小预算模拟边界，再实测大文件。
- [ ] 运行 `npm run test -- zip export`，逐项比较 C01–C06 的手机预览、解包视频数量、名称、扩展名、条次与内容。确认缺片不能产生成功空文件。

## T14　完整回归与放行记录

验收依据为 `docs/ux/05-field-shooting-acceptance.md`，执行结果另记入 `docs/ux/07-field-shooting-validation.md`，不覆盖原样例。

- [x] 依次执行 `npm run typecheck`、`npm run lint`、`npm run test:all -- --runInBand`。预期全部通过，记录失败及重跑结果。
- [ ] 使用专用测试数据在 Android 与 iOS 分别跑 A01–A07、B01–B11、D01–D02。C01–C06 各导出一次，在 Mac 解包核对。录制步骤与系统确认步数分开记。真实设备不可用时标注未验证。
- [ ] 记录旧版和试用版的准备时间、到场后开拍时间、每次通过的点击次数、遗漏及错误镜头数。要求无强制标签、无强制评价、一次通过、零跨组、零误报交付。发现数据丢失、错误归属或假成功要先修复再复验。

| 场景 | 首次负责的任务 | 需复测的关联点 |
| --- | --- | --- |
| A01 | T08 | T12、T13 无评价交付 |
| A02、A03、A04、A07 | T07 | T11 人物范围，T12 成片顺序 |
| A05、A06 | T08 | T10 回放推进，T11 单镜返回 |
| B01、B02、B03、B04 | T10 | T11 撤销，T12 首选失效 |
| B05、B06、B07 | T11 | T14 两端系统返回与音频 |
| B08、B09、B10 | T09 | T10、T14 权限与中断恢复 |
| C01、C02、C04 | T12 | T13、T14 实际 ZIP 和 Mac |
| B11 | T04 | T10 补拍后淘汰与恢复 |
| C03、C05、C06 | T13 | T14 故障后重试 |
| D01、D02 | T03 | T06、T14 新装与重启 |
