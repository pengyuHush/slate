# .ai

本目录存放 KDD / AI SDLC 产物。会话焦点见 `state/sessions/<session-id>.json`（本机私有，通常 gitignore）。

正式进度事实源：`.ai/specs/<spec-id>.yaml` + `.ai/state/<spec-id>.state.json`。

## 目录用途

| 目录 | 用途 |
| --- | --- |
| `state/` | `<spec-id>.state.json` 正式状态；`sessions/<session-id>.json` 本机焦点 |
| `specs/` | Spec 事实源 |
| `spec-assets/` | Spec 输入材料 + manifest（见 kdd-asset-intake） |
| `shared-assets/` | 跨 Spec 共享材料 |
| `clarification/` | 热路径只留 `*.context.yaml` |
| `designs/` | 终稿 design.md / design.yaml；rounds 通过后归档 |
| `plans/` | 默认只留 `<spec-id>.execution.yaml` |
| `approvals/` | 审批事实（simple summary / plan approval） |
| `iterations/` | Code/Self-Test/Review 后新 bug 迭代 |
| `ux-scripts/` | Playwright 录制 / 回放 / evidence |
| `notes/` | 工程笔记、排查取舍 |
| `archive/` | 过程产物归档（如 design rounds） |
| `knowledge/` | overall-content / feature-introduction / engineering / lessons |
| `skills/` | 项目级 skills / external registry |

## 维护规则

- 禁止覆盖已确认的 Spec/Plan 字段；用最小修改更新状态。
- `clarification` 只长期保留 `*.context.yaml`；临时 questions/answers 在合并后删除（不归档）。
- design rounds 等过程稿可收尾归档，勿无故删除仍有审计价值的终稿。
- 材料规范见 `kdd-asset-intake`：`.ai/spec-assets/<spec-id>/manifest.yaml` 是输入材料的唯一 manifest。
