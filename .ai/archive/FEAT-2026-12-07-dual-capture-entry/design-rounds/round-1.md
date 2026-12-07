# Round 1

- spec_id: FEAT-2026-12-07-dual-capture-entry
- status: converged

## 待确认（Agent 提问）

1. iOS 相机 UI 形态：原生预览 + RN 覆盖层，还是原生全屏 Swift UI？
2. Android 拍摄结果：FileProvider + EXTRA_OUTPUT，还是只读 data URI？
3. 4K60 与 HDR / 防抖冲突时优先谁？
4. 多选部分失败：保留成功并提示，还是整批回滚？
5. 录制最长时长：不限制、固定 10 分钟，还是按磁盘动态限制？

## 人工反馈

- Q1：原生预览 + RN 覆盖（推荐）
- Q2：FileProvider + EXTRA_OUTPUT（推荐）
- Q3：**4k60 是绝对优先的**
- Q4：保留成功并提示（推荐）
- Q5：不限制，只显示时长（推荐）

## Agent 理解

- Q1 / Q2 / Q4 / Q5：确认 design.md 初稿的技术选型，属于技术确认，不改范围。
- Q3：技术修订。初稿写的是「跟随系统默认（HDR auto、防抖 auto）」，需要改为 **4K60 绝对优先**：设备支持 4K60 时锁定 4K60；HDR / 防抖在当前格式不支持就关闭对应特性，不能为了 HDR 或防抖把帧率降到 30。只有设备完全没有 4K60 时，才按 4K30 → 1080p60 → 1080p30 降档。
- 不属于范围变更：没有新增/删除验收项，只收紧了 AC #3 的优先级表述。

## 处理

- design.md D6：补「4K60 绝对优先，HDR/防抖不可用不回退帧率」。
- design.md D7：防抖按当前格式 `auto → standard → off`；HDR 不支持则关闭；两者都不降帧率；补「不设录制时长上限」。
- design.md 第 8 节：重写 iOS 降档边界。
- design.md 第 9 节：AC #3 映射改为「优先保帧率」。
- design.md 第 10 节：风险 1 改为 4K60 绝对优先并记录实际生效组合；风险 7 改为不设上限。
- Spec：AC #3 同步更新，`spec_synced: true`。
- design.yaml：ADR-003 记录本次修订，open_issues 去掉「最长录制时长」。

## ADR

- ADR-001：iOS 采用 Expo Module 原生预览 View + RN 覆盖层。
- ADR-002：Android 采用 `ACTION_VIDEO_CAPTURE` + FileProvider + `startActivityForResult`。
- ADR-003：4K60 绝对优先；HDR / 防抖按格式能力降级，不降帧率。推翻初稿「跟随系统默认」的隐含优先级。
- ADR-004：多选部分失败保留成功项并提示失败数量。
- ADR-005：录制不设最长时长，只显示已录时长。

## 下一步

用户确认本轮收敛，进入 `@kdd-design-approve` 方案审批。
