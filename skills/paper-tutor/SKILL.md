---
name: paper-tutor
description: 将单篇已入库论文转化为类似 harness-learning 的 4 层可通关微课（L1 前置背景 → L2 核心机制 → L3 实验与证据 → L4 局限与迁移），附一页速查 SUMMARY.md、真实 Figure/Table 引用与进度追踪。挂载于 Writer Bot / Wiki Bot 下，遵循「先 Skill 后 Bot」原则，不新建常驻 Bot。
version: 0.2.0
owner_bot: writer-bot
tier: strong
---

# paper-tutor · 论文课程化学习 Skill

## 1. 定位与准入依据（铁律 1：先 Skill 后 Bot）
- 参照 `docs/reference/chapters/d1-bot-admission-gate.md` 与 `SUMMARY.md`：本能力复用 `Writer Bot`（讲解与结构化表达）与 `Wiki Bot`（概念拆解），**不新建常驻 `Tutor Bot`**。
- 仅当未来演进出独立的「错题本 / 间隔复习记忆库 / 学习者掌握度画像」并干扰现有路由时，才过 3 关审核门申请独立升格。

## 2. 输入与输出契约（自包含于 `raw/papers/<slug>/course/`）

| 方向 | 路径 | 说明 |
| --- | --- | --- |
| 输入 | `raw/papers/<slug>/work/rough_read_packet.json` | 全文、标题、摘要、量化发现、结论、章节目录 |
| 输入 | `assets/<slug>/figure_mapping.json` | 真实提取的 `figures` 与 `tables` 清单 |
| 输入（可选） | `lessons/workflow/feedback_log.jsonl` | 用户对该论文的划选提问与疑虑（自动融入课程讲解） |
| 输出 | `raw/papers/<slug>/course/curriculum.json` | 4 层 DAG 节点（`id`, `tier`, `title`, `summary`, `prereqs`, `lesson_file`）与有向边 |
| 输出 | `raw/papers/<slug>/course/SUMMARY.md` | 一页速查总览与核心心智模型表 |
| 输出 | `raw/papers/<slug>/course/lessons/<id>.md` | 单节微课正文（引用真实 `Figure N` / `Table N` + 通关自测题） |
| 输出 | `raw/papers/<slug>/course/progress.json` | 已通关 `lesson_id` 列表与更新时间 |

## 3. 四层教学结构
1. **L1 · 前置背景（`#2563eb`）**：为什么值得读？解决什么痛点？关键术语表。
2. **L2 · 核心机制（`#ea580c`）**：论文提出的核心设计、算法、硬件或工艺路线。
3. **L3 · 实验与证据（`#9333ea`）**：逐张拆解关键 `Figure N` / `Table N` 与原文量化数据。
4. **L4 · 局限与迁移（`#16a34a`）**：结论边界、待验证假设、可迁移到自身项目的启发。

## 4. 诚实约束
- **无 LLM（`mock` 模式）**：仅基于真实抽取的摘要、章节、量化句、图/表清单与结论组装**结构化骨架课程**，绝不伪造数值或观点。
- **接通 LLM（`live` 模式）**：基于完整 `rough_read_packet.json` + 真实图注生成中文心智模型口诀、逐节微课讲解与自测考例。
