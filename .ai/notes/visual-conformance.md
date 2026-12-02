# 视觉一致性证据 — FEAT-2026-12-01-shooting-plan-assistant

生成方式：`node .ai/notes/tools/check-design-tokens.mjs D:\fshot`（可随时重跑）。
参考图：`.ai/spec-assets/FEAT-2026-12-01-shooting-plan-assistant/ui-design/frames/*.png`（由 `.pen` 渲染的近似图）。

## 1. 颜色 token（机器校验，10/10 PASS）

| 设计变量 | 实现 token | 设计值 | 实现值 | 结果 |
| --- | --- | --- | --- | --- |
| bg | bg | #0C0C0E | #0C0C0E | PASS |
| surface | surface | #17171B | #17171B | PASS |
| surface-2 | surface2 | #22222A | #22222A | PASS |
| border | border | #2E2E36 | #2E2E36 | PASS |
| text-primary | textPrimary | #F6F5F3 | #F6F5F3 | PASS |
| text-secondary | textSecondary | #9C9CA6 | #9C9CA6 | PASS |
| text-tertiary | textTertiary | #6E6E78 | #6E6E78 | PASS |
| accent | accent | #FF6B4A | #FF6B4A | PASS |
| accent-soft | accentSoft | rgba(255,107,74,0.141) | rgba(255,107,74,0.14) | PASS（舍入容差 0.01） |
| on-accent | onAccent | #17100E | #17100E | PASS |

圆角：设计稿用到的 18 个数值中，8 个进入 `radius` token（3/6/12/14/16/18/22/99），
其余（2/8/10/15/20/23/27/29/36/44）是圆形按钮或一次性描边的尺寸换算（如 46/2=23），实现中按需内联。

## 2. 版面与字号（人工对照用）

| 设计稿 | 实现 | 关键数值 | 状态 |
| --- | --- | --- | --- |
| 首页 I2zIO | `app/(tabs)/index.tsx` | 标题 26/700、Hero 高 186 r22、计划行 60x78 缩略图 + 3px 进度条、虚线新建字段 54 高 | 已实现 |
| 详情 HUZCI | `app/plan/[planId]/index.tsx` | 22/600 计划名、三段统计带 26 高竖分割线、参考行 52x68、镜头行序号 22 宽 | 已实现 |
| 拆解 yT7GK | `app/plan/[planId]/reference/[refId].tsx` | 播放器 16:10、时间轴 6 高轨道 + 8 高 Segment、切取按钮 48 高 | 已实现 |
| 选择 ZdGus | `app/plan/[planId]/select-clips.tsx` | 162 宽卡片、9:16 缩略图、底部选择条 | 已实现 |
| 拍摄 wo6mr | `app/plan/[planId]/shoot/[shotId].tsx` | 9:13 播放器、84/64 双层录圈、进度点 4 高 | 已实现 |
| 归档 sQSpS | `app/plan/[planId]/archive.tsx` | 三段统计 pill、文件夹卡 r22、主按钮 52 高 | 已实现 |

## 3. 已知可见差异（需人工确认可接受）

| # | 差异 | 原因 | 影响面 |
| --- | --- | --- | --- |
| V1 | 字体为系统字体，非 Noto Sans SC / Inter | 未内置字体资产 | 所有屏的字形 |
| V2 | 参考视频/素材缩略图为深色占位块 | `expo-video-thumbnails` 在 SDK 58 无可用版本 | 首页计划行、详情参考行、镜头卡、素材行 |
| V3 | Hero 背景为纯色 surface，无渐变图 | 设计稿参考图本身是渲染近似图，未提供 hero 位图 | 首页 Hero |
| V4 | Tab Bar 图标用 Unicode 几何字符（⌂ ◎ ▤ ☺） | 未引入图标库 | 四 Tab |
| V5 | 拆解页播放器为 16:10 容器 + contain | 竖版视频会在容器内留黑边 | 拆解页 |

## 4. 人工视觉验收步骤（真机）

1. `cd D:\fshot && npx expo start`，Expo Go 扫码。
2. 按 `frames/06`→`11` 顺序逐屏截图（iPhone 用侧键+音量上，Android 用电源+音量下）。
3. 对照上表第 2 节逐屏看：主色是否 `#FF6B4A`、标题是否明显大于正文、圆角是否为 14–22、卡片是否为 `#17171B`。
4. 确认第 3 节 5 条差异是否可接受。
5. 把结论回填到 `.ai/plans/FEAT-2026-12-01-shooting-plan-assistant.execution.yaml` 的
   `visual.self_test`（`result: PASS` + `evidence` 写截图路径或「用户确认可接受」+ 放行人）。

> 在 `visual.self_test.result` 变为 `PASS` 之前，`validate-visual-handoff --phase self-test-entry` 会阻断，
> 这是设计如此：build 成功不能替代视觉验收。
