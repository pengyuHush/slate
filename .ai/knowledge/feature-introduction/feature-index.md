---
schema_version: kdd-knowledge/v1
id: INDEX-slate-features
version: 0.2.3
title: 功能文档索引
document_type: overview
summary: 替换初始化占位信息，按任务连接当前实现与历史记录。
repos:
- slate
modules:
- app
- src
- modules
symbols: []
contracts: []
tags:
- slate
- video
authority: draft
valid_from: 0.2.3
valid_until: null
supersedes: []
refs:
- .ai/specs/DOC-2026-12-21-slate-0-2-3.yaml
evidence:
- git main@0985b2a
- .ai/plans/DOC-2026-12-21-slate-0-2-3.execution.yaml
content_hash: sha256:cf251c33bd96318f3f014747430a406220aab5bc94b1b9f102986e9ba23d8d05
scope: single-repo
---

# 功能文档索引

更新于 2026-12-21，关联 DOC-2026-12-21-slate-0-2-3。依据本地 main 的 `0985b2a`（0.2.3）核对。本文为未合并的 draft，历史 Spec 保留当时的设计与验证记录。

以下均为 main 工作区待合并草稿，尚未确认为长期知识。版本基线见[项目总览](../overall-content/project-overview.md)。

| 想了解的内容 | 入口 | 关键实现 |
| --- | --- | --- |
| 计划、参考视频、镜头和导出 | [拍摄计划助手](FEATURE-2026-12-01-shooting-plan-assistant.md) | `src/store/index.ts`、`src/domain/exportTree.ts` |
| 手动选区、自动切点、批量提取 | [拆镜流程](FEATURE-2026-12-01-shooting-plan-assistant.md#建计划与拆镜) · [算法与评测](../../../modules/shot-analysis/README.md) | `src/domain/shotAnalysis.ts`、`ShotCandidates.tsx` |
| 录像、相册导入、播放 | [拍摄与素材](FEATURE-2026-12-01-shooting-plan-assistant.md#拍摄与素材) | `src/lib/capture.ts`、`modules/capture-kit` |
| 长按语音、模型准备 | [输入交互](FEATURE-2026-12-01-shooting-plan-assistant.md#离线中文输入) · [模型说明](../../../modules/offline-speech/README.md) | `VoiceInput.tsx`、`modules/offline-speech` |
| APK、未签名 IPA | [构建与排障](../overall-content/project-overview.md#构建与排障) | `scripts/`、`.github/workflows/ios-unsigned.yml` |

[补录范围与验证](../../plans/DOC-2026-12-21-slate-0-2-3.execution.yaml) · [真机回归清单](../../notes/self-test-manual.md)

历史设计按其提交时间查阅。12 月 7 日的手选原片方案后续增加了双入口，12 月 18 日又增加录像自动展示和相册副本。排查当前行为请从上表进入。
