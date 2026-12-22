# 第二版验证记录 · 0.2.5

对照[交互与试用](08-quick-review.md)、[技术设计](09-quick-review-technical-design.md)和[实施计划](../superpowers/plans/2026-12-22-quick-review.md)。初筛和交付均已接入正式 App。以下验证在 Windows / WSL 上使用隔离数据完成，未在用户手机安装、卸载或改写数据。

## 试用反馈

用户体验后反馈「基本可以接受」，未提供逐项实测结果。下方设备验证状态保持原样。下一阶段见[第三版临时加拍交互稿](11-extra-capture.md)。

## 执行结果

- 0.2.4 基线通过 147 个 Vitest 测试、61 个 Jest 测试。
- 新版通过 `npm run typecheck`、`npm run lint`、`npm run test:all -- --runInBand`。最终为 196 个单元测试（25 个文件）、72 个界面测试（9 个套件）。
- 首轮级联删除在引用不存在的局部变量时失败，已改为在删除参考的事务内计算关联 ID。集成期间修正了缺少统计字段的样例、归档冒烟测试的文件存在性模拟、手势渲染时引用读取和测试重复导入。所有受影响套件均已复跑。
- 使用 0.2.4 结构的 V2 测试库，覆盖无初筛记录、三种断点同时保存、两次重开、错误引用保护及仅重建初筛记录。旧版交付记录使用独立样例。未对真实手机执行覆盖安装。

## 安装包

- Windows 执行 `npm run build:apk:wsl`，Gradle 构建成功。产物 `release/slate-0.2.5-arm64-release.apk` 共 92,311,638 字节。SHA-256 为 `1927eb3cd5b8b9b06c00ae76be1eefabb5be8522629d53ffde9f2b01d216f8b5`。
- 包名 com.slate.app、arm64-v8a，与 0.2.4 的 Android Debug 证书一致，versionCode 从 7 递增到 8，仅供个人试用。APK v2 签名、zipalign、1550 个条目的 CRC 通过，包中含初筛、精简交付和旧副本入口文案。
- iOS 离线导出 Hermes 包成功，未执行 Xcode 原生编译或签名。

## 场景与自动化证据

下表归纳已测试的部分。具体用例见 `src/domain/__tests__`、`src/store/__tests__`、`src/lib/__tests__` 和 `src/__tests__`。播放、分享和设备文件接口含模拟实现，不能代替系统验收。

| 编号 | 核对内容 | 主要套件 |
| --- | --- | --- |
| R01 | 15 条中 3 条被淘汰，按原条次查看其余 12 条，跨镜分组和位置持久化 | review.test、atomicWrite |
| R02 | 取消替换不推进，撤销恢复两条评级和原确认 | reviewActions、review.rtest |
| R03 | 跨镜撤销回到上一镜末条，跳过项可主动取回 | reviewActions |
| R04 | 复看与未筛分开，别处处理过的条目从未筛队列移出 | review.test、review.rtest |
| R05 | 手势方向和边界、播放失败、写入失败、连点和保存中返回 | reviewGesture、reviewActions、review.rtest |
| R06 | 主动补拍要重新确认，撤销恢复补拍和缺片历史 | field、reviewActions |
| R07 | 四个范围的评级、固定条次、未选首选及过滤原因 | exportTree、delivery.rtest |
| R08 | CSV 字节预算、多包解压、同名及特殊字符、直传实际文件名 | exportParts、exportCsv、export、zip-nodefs |
| R09 | 设为首选后自动播放同镜下一条，不强制跳转 | reviewActions、review.rtest |
| R10 | 快捷跳转撤销保留原首选 | reviewActions |
| R11 | 退出继续停在下一镜，原组六条保留 | reviewActions |
| R12 | 单镜范围与自然跨镜，快捷按钮不延续到其他组 | review.test、review.rtest |
| R13 | 两条有效确认时淘汰首选仍通过，仅剩普通备选时回到待确认 | review.test、store、review.rtest |
| R14 | 新增换轮不重播未决项，旧回调失效 | reviewActions、review.rtest |
| R15 | 已选首选的镜头移出筛选后仍可从普通列表及抽屉复看 | review.rtest |
| R16 | 交付单独核实缺片并保存，恢复后保留待复核提示 | store、atomicWrite、exportTree、delivery.rtest |
| R17 | 仅释放能核实的已确认旧副本，未确认、原 URI 和记录不符时保留 | legacyDelivery、delivery.rtest |

## 试用顺序与未验证项

1. 用 0.2.4 测试计划覆盖升级，核对拍摄顺序、已确认条次、待处理入库和旧交付包。不要卸载或清除数据。旧版每种导出范围只有最近的记录，无法核实归属的副本保持原样。
2. Android、iOS 分别用竖屏视频检查「素材 → 快速初筛」。在 02 第 08 条上滑设首选，自动到 09 后点「下一镜」再撤销。核对单手触控、系统侧滑、拖动、锁屏、来电、音频互斥和重启恢复。再从拍摄抽屉单镜复看，返回检查参考视频暂停位置。
3. 切到四种交付范围，测试低空间、多 GiB 视频、分享取消和逐项确认。Mac 解包对照每包 CSV 与实际视频，再核对整批清单和直传文件。编号列建议按文本导入，避免表格软件隐藏前导零。

以上真机与 Mac 场景未实测。
