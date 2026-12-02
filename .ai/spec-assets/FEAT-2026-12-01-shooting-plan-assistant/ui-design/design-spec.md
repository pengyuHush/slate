# 拍摄计划 App — 设计稿实现说明（派生自 shooting-plan.pen）

> 源：`ui-design/shooting-plan.pen`（pen.dev 画布，JSON 2.26）。冲突时以源文件为准。
> 画板统一宽 390；深色主题；主色 `#FF6B4A`。

## 0. Design variables（必须落成 theme token）

| token | 值 | 用途 |
| --- | --- | --- |
| bg | `#0C0C0E` | 页面背景 |
| surface | `#17171B` | 卡片 / 面板 |
| surface-2 | `#22222A` | 次级卡片 / 输入框 |
| border | `#2E2E36` | 分割线 / 描边 |
| text-primary | `#F6F5F3` | 主文本 |
| text-secondary | `#9C9CA6` | 次文本 |
| text-tertiary | `#6E6E78` | 弱提示 |
| accent | `#FF6B4A` | 主按钮 / 强调 / 录制 |
| accent-soft | `#FF6B4A24` | 强调底色（14% alpha） |
| on-accent | `#17100E` | 主色上的文字 |
| font-ui | Noto Sans SC | 中文 UI 字体 |
| font-num | Inter | 数字 / 时长 |

圆角：卡片 14–18，缩略图 6–12，胶囊 99（圆/胶囊按钮), 面板 22–23。
字级：标题 26/700、页面标题 22/600、区块标题 17/600、行标题 15/600、正文 13/500、辅助 11–12/400。

## 1. 首页 · 拍摄计划 (`I2zIO`)

结构：StatusBar(62) → Header(`WbhJ9`) → Continue Hero(`E2NMU2`, h186 r22) → SectionHeader(`EKNC0`) → PlanList(`mAN4p`) → NewPlanField(`R600rO`, h54 虚线边框) → TabBar(`KV974`, 358x58 r29)。

- Header：标题「拍摄计划」(`jEUTL`, 26/700)；副标题「周三 · 还有 2 个镜头没拍」(`lX8XA`)；右侧圆形「+」按钮(`HOVU7`)。
- Hero：背景图 + 渐变遮罩(`qeWkf`)；徽标「进行中 · 剩 2 个镜头」(`RCamA`)；标题「厨房快手菜 · 第 3 期」；元信息「6 个镜头 · 已拍 4 · 约 3 分钟」；右侧圆形播放按钮(`PyGZh`)。
- SectionHeader：「进行中」(`iFez1`) + 「全部 3 个」(`D99ewX`)。
- Plan Row(`V44Nwd`, 350 宽)：缩略图 60x78 → 标题 / 「6 个镜头 · 已拍 4」/ 进度条(`jaBBJ`)→ 右侧 chevron。
- NewPlanField：「新建拍摄计划」+「+」图标。
- TabBar：首页 / 镜头库 / 素材 / 我的（激活态用 accent 前景）。

交互：点 Plan Row → 计划详情；点 Hero → 回到该计划最近未完成镜头；点「+」或新建字段 → 新建计划弹层；长按 Plan Row → 重命名 / 删除（设计稿未表达，需澄清后实现）。

## 2. 拍摄计划详情 (`HUZCI`)

StatusBar → NavBar(`gmSAr`: back / 标题「拍摄计划」/ more) → Content(`HRoLm`) → 底部固定 CTA「开始拍摄」(`k9mFh6`)。

Content 区块：
1. TitleBlock(`QOpZO`)：eyebrow「第 3 期 · 竖版 9:16」；大标题「厨房快手菜 · 第 3 期」；描述「三道家常菜的快手做法，开头钩子用切菜特写。」
2. StatsStrip(`Zm2fb`)：6 镜头 / 2 参考视频 / 4 已拍，中间竖分割线。
3. ReferenceSection(`vlA0C`)：标题「参考视频」+「导入视频」按钮(`wuguG`)；Reference Row ×2（缩略图 + 信息 + 播放按钮），点击进入「参考视频拆解」。
4. ShotSection(`n1RDp`)：标题「镜头清单」+「全部 6 个」；Shot Row ×6：
   - 序号 `01`（font-num）
   - 镜头名（如「开场 · 切菜特写」）
   - 标签 chip（工人出镜 / 网络素材 / 博主出镜）
   - 已拍 4 个显示完成勾「Done Icon」；未拍（05/06）显示「拍摄」按钮(`hDWOs`/`WLSmm`)
5. CTA「开始拍摄」→ 进入第一个未拍镜头。

## 3. 参考视频拆解 (`yT7GK`)

StatusBar → NavBar(back / 「拆解参考视频」/「完成」) → Content：
1. VideoPlayer(`v5zRTh`)：顶部来源 chip「厨房快手菜 原视频」+ 全屏按钮；中间暂停按钮；底部时间行「当前 00:20 · 已选 8s」+ 时间轴(`qWQki`，含 5 个已选 Segment + Playhead)+ 「00:00 / 01:24」。
2. CutControls(`K74N1`)：「标记起点」(`jZoKR`) 与「截取此刻 0:08」(`pAAXQ`)。
3. NameClipCard(`rKw4a`)：「命名这个镜头」+「自动编号 05」；输入框（预填「成品特写 · 出餐」）；标签选项 工人出镜 / 博主出镜 / 网络素材 + 管理图标(`Al3Oa`)；底部「时长 00:08 · 竖版 9:16」+「保存镜头」(`jbkht`)。
4. ClipSection(`okQJv`)：「已拆出 3 个镜头」+「多选汇总」；Clip Row（缩略图 / 「01 开场 · 切菜特写」/ 标签 / 时长 / 编辑图标）。

行为：播放中点「截取此刻」= 取 `当前时间 - 上次标记起点`；点「标记起点」把当前位置设为起点；保存后弹命名卡 → 写入镜头列表。点「多选汇总」→ 选择参考镜头页。

## 4. 选择参考镜头 (`ZdGus`)

NavBar(back /「选择参考镜头」/「取消」) → 当前视频分组头（缩略图 + 视频名 + 「5 个镜头」）→ 2 列网格(`ls8pw`)：Clip Card（缩略图 9:16 / 复选圈 / 时长 / 标题 / 来源）→ 其它视频分组行（「周末备菜 vlog · 4 个镜头 · 未选择」）。

底部 SelectionBar(`n9ptzL`, h64)：「已选 3 个镜头」+「合计 00:14 · 来自 2 个视频」+「加入计划」(`GN67X`)。
行为：多选跨视频；点「加入计划」把所选镜头按选择顺序追加到当前计划镜头清单，生成 shot 序号。

## 5. 拍摄执行 · 镜头05 (`wo6mr`)

NavBar(back / 6 个进度点(`Y80Dzs`) /「下一个」) → ReferencePlayer(`xkmct`, 9:16)：
- 顶部：「参考镜头 · 循环播放」chip + 时长 chip「00:08」
- 中间：播放 / 暂停
- 底部：「镜头 05 · 成品特写 + 出餐」+ 提示「参考：特写停 2 秒后缓慢拉远」+ 重播图标

下方：ShotTitleBlock(标题 + 标签 + 描述) → ShootArea(`VijAu`)：
- 左「重看参考」(`F3ksy`)
- 中：录制大圆按钮(`y1E0h`)+ 文案「拍摄 · 打开原相机」
- 右「提词」(`PCMnO`)

MaterialSection(`nwnip`)：「该镜头素材 3」+「按时间排序」；Material Row（缩略图 + 播放角标 + 「镜头 01 · 开场切菜」+ 「00:12 · 今天 18:20」+ 收藏 / 删除图标）。

行为：进入页面自动循环播放参考区间；点录制 → 系统相机录视频 → 返回后自动刷新素材列表并置顶新素材；点「下一个」进入下一镜头，全部拍完进入归档页。

## 6. 拍摄完成 · 导出 (`sQSpS`)

NavBar(back /「素材归档」/ more) → Content：
1. Head：完成 chip「6 / 6 个镜头已拍完」；标题「厨房快手菜 · 第 3 期」；副标题「素材已按镜头名称自动整理到本地，可直接导到电脑剪辑。」
2. StatPills：14 条素材 / 3 条收藏 / 1.2G 占用空间
3. FolderCard(`Gkycp`)：「本地文件夹」+ 总大小；根行「厨房快手菜-第3期 · 8 个文件夹」；子行「01_开场-切菜特写 · 3 条」「02_食材摆盘空镜 · 2 条」「03_下锅翻炒声 · 3 条」「04_对镜头说开场白 · 2 条」「收藏 · 4 条」。
4. ExportActions：「导出到电脑」+「隔空投送 / 微信发送」+ 提示「导出为 zip，保留「镜头名称 / 素材」的文件夹结构」。
5. TabBar。

## 7. 复用组件（.pen 顶层，独立节点）

| 组件 | 节点 | 说明 |
| --- | --- | --- |
| Tag Chip | `e2RLo` | 圆点 + 标签文本，用于镜头标签 |
| Clip Card | `I0TK6s` | 167 宽，缩略图 9:16 + 复选 + 时长 + 标题 + 来源 |
| Primary Button | `uoIh5` | 300x52，主色按钮带图标 |
| Tab Item | `JN80x` | active / inactive 两个 variant |
| Plan Row | `V44Nwd` | 350 宽计划行 |
| Material Row | `LNAim` | 350 宽素材行，含收藏 / 删除 |

## 8. 设计稿未覆盖、需实现补齐的界面

- 新建 / 编辑拍摄计划表单（名称、期数、描述）
- 标签管理页（增删改查）
- 空状态：无计划、无参考视频、无镜头、无素材
- 错误状态：导入失败、视频格式不支持、相机权限被拒、存储不足
- 导出进度 / 导出完成
- 删除确认弹层
