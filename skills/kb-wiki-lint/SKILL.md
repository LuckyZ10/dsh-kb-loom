---
name: kb-wiki-lint
description: 知识库确定性体检脚本集合（断链扫描、孤岛检测、重复标题、坏图与坏引用审计、human_locked 保护与 Growth Top 统计）。
---

# `kb-wiki-lint` · 知识库确定性体检

> 零孤儿脚本收拢：自远端强化版 `lint_wiki.py` 迁入本 Skill 的 `scripts/` 下，由 `backend/scripts_runner.py` 统一调用。

## 脚本清单

| 脚本 | 作用 | 调用示例 |
| --- | --- | --- |
| `scripts/lint_wiki.py` | 扫描 Vault 断链、孤岛、重复标题、坏图/坏引、`human_locked` 状态并输出 JSON 报告 | `python skills/kb-wiki-lint/scripts/lint_wiki.py <vault_root>` |

## 变更日志

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| v1.0 | 2026-12-27 | 自远端 `4e56dfb` 迁入 `lint_wiki.py` 并纳入零孤儿 Skill 治理。 |
