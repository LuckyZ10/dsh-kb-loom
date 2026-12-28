---
name: kb-diagram-cropper
description: 图表像素级精裁与边缘留白修复工具集合（auto_margin 首选逐边白缝补白、snug_crop 收敛兜底、grid_cropper 网格精裁）。与 kb-pdf-ingest 配合保证论文/书籍图表不切边、不漏轴标。
---

# `kb-diagram-cropper` · 图表精裁与边缘留白修复

> 与 `kb-pdf-ingest` 分工：`kb-pdf-ingest` 负责整篇 PDF 自动抽图与完整性闸门；本 Skill 负责**逐边安全补白与精细复裁**。

## 脚本清单

| 脚本 | 定位 | 核心机制 |
| --- | --- | --- |
| `scripts/auto_margin.py` | **首选修复** | 逐边只在白缝内回吞切边并补留白，绝不越过正文/图注 |
| `scripts/snug_crop.py` | 兜底精裁 | 像素级白边测量 1–2 轮收敛（支持 `--cap-bottom`/`--cap-top`） |
| `scripts/grid_cropper.py` | 网格辅助 | 复杂多面板图网格定位裁剪 |

## 变更日志

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| v1.0 | 2026-12-27 | 自只读盘点迁入 `auto_margin.py`、`snug_crop.py`、`grid_cropper.py`（零孤儿脚本）。 |
