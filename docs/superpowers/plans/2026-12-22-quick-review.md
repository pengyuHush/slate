# Slate 第二版 · 快速初筛与精简交付 Implementation Plan

> **0.2.5 实施状态**　两个阶段的代码和自动化回归已完成。真机与 Mac 联验仍待执行。部分路由与评级测试合并到 review.rtest、review.test 及 store 套件，详见[验证记录](../../ux/10-quick-review-validation.md)。

**Goal**　让用户分镜筛完 15 条原片，随时中断、继续或撤销，并按固定条次把指定候选交给剪辑。

**Architecture**　初筛独立会话接入现有串行提交。首选有效性由领域层统一判断。归档范围、CSV、分包与写入共享同一份清单。

**Tech Stack**　Expo Router、React Native、expo-video、Zustand、expo-file-system、fflate、Vitest、Jest。沿用 0.2.4 的 V2 库。

[试用题 R01–R17](../../ux/08-quick-review.md) · [技术设计与接口](../../ux/09-quick-review-technical-design.md)。已纳入独立审核五项决策。两个阶段可分别试用。以下路径均相对仓库根目录。每项先运行列出的测试验证缺失行为，再实现并复跑同一命令。保留现场回放、普通预览和既有导出回归。

| 审核项 | 实施位置 | 验收 |
| --- | --- | --- |
| P0-01 暂留项不阻断新增 | T03、T04、T05 | R14 |
| P0-02 复看断点可找回 | T02、T05 | R15 |
| P0-03 缺片保留原首选信息 | T04、T07、T10 | R16 |
| P0-04 B 统一淘汰规则 | T04、T05、T07 | R13 |
| P1-01 旧包可安全释放 | T09、T10 | R17 |

## 第一阶段 · 初筛可独立使用

### T01　固定 0.2.4 样例和预期

- [x] 新建 `src/domain/__tests__/fixtures/review.ts`，建立两个计划。主计划保留 01、03、04 三个无原片占位镜头，按 02、05、02 交替导入，确保 editOrder 中的实际编号可重现。02 共 15 条，02、06、11 淘汰，08 为现场备选。05 有已确认备选、无首选。物理数组倒序，成片顺序 02 在 05 前，拍摄顺序相反。保留真实 V2 结构，先无 reviews。趁旧分包算法仍在，用隔离测试数据生成 T09 所需旧记录和预期文件名，禁止使用用户原片。
- [x] 在 `src/domain/__tests__/review.test.ts` 固定期望 `[1,3,4,5,7,8,9,10,12,13,14,15]`，再接 05。增加未确认的旧首选、已取消、已删除最高条次与同名镜头变体。
- [x] 运行 `npm run test -- review.test`。先确认样例通过 validateDb，队列用例在 T03 前应失败。

### T02　会话存储与兼容

- [x] 为 `src/lib/__tests__/atomicWrite.test.ts` 和 `src/domain/__tests__/cascade.test.ts` 增加无 reviews 的 V2 读取、同时存全计划未筛、同一镜未筛及复看三个断点、两次重开、非法互引和删除参考测试。
- [x] 依设计第 2 节改 `src/domain/types.ts`、`src/domain/validateDb.ts`、`src/lib/db.ts`。核心库先校验。可选进度错误单独提示，用户重建前不静默覆盖损坏记录。补 `app/_layout.tsx` 的提示和重建入口。
- [x] 修改 `src/domain/cascade.ts`、`src/store/index.ts`，删除素材或参考时在原提交内清掉相关 ID。运行 `npm run test -- atomicWrite cascade`，预期其余计划、现场轮次、评级均不变。

### T03　组内顺序、断点与汇总

- [x] 在 `src/domain/__tests__/review.test.ts` 补 R01、R04、R09、R11、R12、R14，包含休眠时其他范围已处理、新录、取消及缺失。运行 `npm run test -- review.test`。
- [x] 新建 `src/domain/review.ts`，实现创建、恢复、推进、整组暂留、按原因取回和完成判断。以 planShots 取组，组内升序，冻结 order，queue 首位为当前项。实现 startNextReview，汇总按当前范围计算新增集合，旧未决项保留原因，新增可播条独立排队。保持 `src/domain/shot.ts` 原列表倒序。
- [x] 复跑验证 08 后续为 09，提前跳转留下 6 条，单镜不能越界，暂跳与无法读取互斥。永久缺片、整组暂留、跳过各留一条，录两条再重启，主动换轮后只播新增，重复点击只换一次。

### T04　统一评级、一次提交与跨镜撤销

- [x] 新建 `src/store/__tests__/reviewActions.test.ts`，覆盖 R02、R03、R06、R10、R13、连点、旧回调、保存失败、无关封面更新、外部更改首选及删除后的撤销。运行 `npm run test -- reviewActions store`。
- [x] 在 `src/domain/field.ts` 提取有效首选判定。新建 `src/store/reviewActions.ts` 并从 `src/store/index.ts` 注入现有 commit。按设计第 3 节实现 openReview、reviewStep、revisit、startNextReview、undoReview 和结束会话。换首选校验原首选 ID。全部入口使用 changeTake，reject 与 rejected 只移除当前条确认。删除和实际缺片保留 invalidateTake 原逻辑。已筛仅写当前条。
- [x] 在 `src/domain/__tests__/field.test.ts`、`src/store/__tests__/store.test.ts` 补 R13。跑 `npm run test -- field.test store reviewActions`。同时覆盖双确认仍通过、普通备选待确认、零候选需补拍、主动补拍不恢复旧确认，以及删除和缺片的既有断言。
- [x] 修改 `src/domain/field.ts`、`src/store/fieldActions.ts`、`src/store/reviewActions.ts`，落实 ratingBeforeLoss 的保留、复核、替换和撤销。新增 R16 的降级后恢复、替换撤销及冲突测试。不得凭历史标记补写 confirmedIds。
- [x] 复跑，断言 08→09 换首选后撤销恢复两条，09→05 整组跳转撤销只恢复队列。保存失败后同一请求能重试，round 与 lastRoundPlanId 保持原值。

### T05　入口、全屏播放器和汇总

- [x] 在 `src/__tests__/navStack.rtest.tsx` 和新建 `src/__tests__/review.rtest.tsx` 用 R13、R14、R15 和真实路由验证素材、已通过未选首选、拍摄抽屉三种入口。运行 `npm run test:ui -- --runInBand review navStack`。
- [x] 修改 `app/(tabs)/materials.tsx`、`app/plan/[planId]/shoot/[shotId].tsx`。新建 `app/plan/[planId]/review.tsx`、`src/components/ReviewPlayer.tsx`、`src/components/ReviewSummary.tsx`。按设计第 4 节接入播放器、四按钮、下一镜、替换确认、撤销与分组汇总。接通「初筛新增」与会话切换，列表和抽屉按会话独立展示「继续复看」和「继续初筛」。
- [x] 复跑并验证失焦静音、旧加载回调被丢弃、保存中防返回、单次退出回原抽屉和无效深链。设首选后从原筛选移除，重启后普通列表和抽屉均可续看第二条。对照各淘汰入口的通过状态与收工遗漏。首选后无继续询问，末条自然换镜不遗留按钮。

### T06　手势和第一阶段回归

- [x] 新建 `src/domain/__tests__/reviewGesture.test.ts` 和 `src/domain/reviewGesture.ts`。以最终位移与起点校验方向。运行 `npm run test -- reviewGesture`，覆盖主轴阈值两侧、回拖、取消、边缘、多指和进度条。
- [x] 在 `src/components/ReviewPlayer.tsx` 绑定画面专用 PanResponder，与按钮共用一次提交。补 `src/__tests__/review.rtest.tsx` 的 R05 和播放器重试，运行 `npm run test:ui -- --runInBand review takeReview capture`。
- [ ] 用独立测试库在真机上试 R01–R06、R09–R15，核对普通预览、拍后回放和直接归档不受影响。记录第一阶段结果。

## 第二阶段 · 精简交付

### T07　四种范围共用清单（依赖 T04）

- [x] 在 `src/domain/__tests__/exportTree.test.ts` 写 R07、R13、R16。覆盖取消、旧首选待复核、已通过无首选、筛空、已移除、缺片和多计划。运行 `npm run test -- exportTree`。
- [x] 修改 `src/domain/exportTree.ts`，将 Scope 扩展到 default、all、picks、preferred。加入镜号、原名、提示原因和实际路径。在筛选前核查当前及历史首选，按 ID 合并缺失原因，再计算范围内文件。改 `src/lib/export.ts` 的 inspect，在探测结果中区分确认缺失、已损坏、恢复可读与暂不可读。保留缺片明细和 takeNo。
- [x] 在 `src/store/fieldActions.ts` 接入 verifyDeliveryMedia，复用 markAvailability。用 `src/store/__tests__/store.test.ts` 和 `src/lib/__tests__/atomicWrite.test.ts` 覆盖 R16 全程不进收工、零可交付视频、已保存后找回再重启、过期回调、暂不可读及写失败重试。运行 `npm run test -- store atomicWrite exportTree`，断言重启后 08 无有效确认、保留原首选标记且不进入精简包。
- [x] 复跑核对 02 第 08 条在全部与仅首选中名称一致，05 备选进入 picks，在 preferred 提示遗漏。现场筛选不改变范围。先收工或先交付均提示同一缺片一次。复核及改选后核对四范围，警告不能进入 CSV。

### T08　CSV 字节与分包上限

- [x] 新建 `src/domain/__tests__/exportCsv.test.ts`、`src/domain/__tests__/exportParts.test.ts`，运行 `npm run test -- exportCsv exportParts`。覆盖 BOM、中文逗号、引号、换行、公式前缀、前导零、恰好装满、多一字节、条目上限和单条直传。
- [x] 新建 `src/domain/exportCsv.ts`，分离包内行和整批行。改 `src/domain/exportParts.ts`，为目录、视频和内联 CSV 定义互斥类型。依设计第 5 节计入 3 个基础条目及逐行字节。预先编码一次，封包时拼接。同步更新 `src/domain/__tests__/exportTree.test.ts` 和 `src/lib/__tests__/export.test.ts`。旧样例以 3 项容纳单视频，加入说明目录与 CSV 后应为 5 项。额外验证上限 4 项时走直传。按清单中的视频路径读取解包内容，不能继续把所有非空文件当作视频。
- [x] 复跑，断言每个 ZIP 有视频，包内 CSV 行与视频 ID 一一对应，直传不占本包行数，无清单独占的空包。

### T09　实际写包与批次恢复

- [x] 修改 `src/lib/__tests__/zip.test.ts`、`src/lib/__tests__/zip-nodefs.test.ts`、`src/lib/__tests__/export.test.ts`，运行 `npm run test -- zip export`。先验证旧写入器不支持内联条目，加入旧批次不能复用、新批次重开、源变更、失败重试和直接分享原 URI。
- [x] 改 `src/lib/zip.ts` 两条写入路径，按类型校验内联字节与文件长度，禁止只含 CSV 的空包。改 `src/lib/export.ts` 的批次格式、恢复、直传实际名和整批清单分享，保留旧文件与收到确认逻辑。
- [x] 新建 `src/lib/legacyDelivery.ts` 与 `src/lib/__tests__/legacyDelivery.test.ts`。使用 T01 固定的旧版两种范围、跨包、重试后缀与直传记录样例。按设计 P1-01 只读还原、校验及释放。运行 `npm run test -- legacyDelivery`，覆盖 R17 的同序号不同批次、越界路径、原片、未确认、大小变化、缺少记录、重复释放和删除失败。
- [x] 复跑并实际解压小预算多包，逐行核对路径、字节和视频数量。写失败不发布半包，重新命名后重建整批清单。

### T10　归档预览与分享

- [x] 新建 `src/__tests__/delivery.rtest.tsx`，验证 R07、R08、R16、R17 的范围切换、缺失确认、零视频、旧记录提示、确认收到及释放。运行 `npm run test:ui -- --runInBand delivery screens`。
- [x] 修改 `app/plan/[planId]/archive.tsx`、`src/components/FolderCard.tsx`，展示四范围、未选首选提醒、包内 CSV 和独立整批清单入口。范围变化使旧异步结果失效。所有去向确定前禁用整批清单分享。交付先发现缺片时独立触发 T07 核实，提交成功后刷新，失败禁用本批分享并允许重试。补测 R16 仅进入交付、未进收工时确认缺失，退出找回重启仍待复核。加入旧版副本入口与逐项释放确认，在零视频或切换范围时仍能打开，释放后刷新空间。
- [x] 复跑，确认 CSV 不增加视频数、不会触发「全部收到」，直传原片不提供释放操作。

### T11　全量回归与放行记录

- [x] 依次运行 `npm run typecheck`、`npm run lint`、`npm run test:all -- --runInBand`。要求均通过。记录失败与复测，不用第一版计数代替本次结果。
- [x] 新建 `docs/ux/10-quick-review-validation.md`，按 R01–R17 记录自动化、Android、iOS、Mac 的实际结果。0.2.4 隔离样例升级后核对原片、拍摄顺序、原确认、条次、待处理入库及旧交付文件。禁止清除用户数据。
- [ ] 真机检查切后台与重启、双音源、系统边缘返回、快滑连点和进度拖动。Mac 逐包解压并核对四范围、超大直传、同名中文目录及清单。无法执行的项目标为未验证。最后按已实现行为更新 `README.md`。
