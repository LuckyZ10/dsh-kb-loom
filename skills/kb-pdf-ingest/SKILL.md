---
name: kb-pdf-ingest
description: PDF 论文与技术文档的确定性解析、图表抽取、完整性硬闸门校验、Unicode 污染扫描与统一 slug 生成。自只读盘点中去重迁入，所有脚本收拢于本 Skill 的 scripts/ 下。
---

# `kb-pdf-ingest` · PDF 解析与图表抽取硬闸门

> 来源：从本地成熟工作流只读去重迁入（无硬编码路径、零孤儿脚本）。

## Inputs / Outputs 契约

- **Inputs**：原始 PDF 文件路径（位于只读 `raw/` 或测试 Vault）、目标输出目录。
- **Outputs**：`pdf_info.json`、`extracted_text.txt`、`pages/*.png`、`images/fig_NN.jpg`、`figure_mapping.json`（并由 `verify_figures.py` 以退出码 `0` 放行）。

## 脚本清单

| 脚本 | 作用 | 依赖提示 |
| --- | --- | --- |
| `scripts/analyze_pdf.py` | 解析 PDF 元信息、双引擎全文与高清页图 | PyMuPDF / pdfplumber |
| `scripts/extract_figures_v2.py` | 按 Figure 编号抽取图表并生成图片-图注映射 | PyMuPDF |
| `scripts/verify_figures.py` | 图完整性独立硬闸门（阻断缺漏/空图/错合并，退出码 `0`/`1`） | PyMuPDF |
| `scripts/extract_references.py` | 从 `extracted_text.txt` 锚定 References 段原样导出参考文献 | 纯标准库 |
| `scripts/verify_article.py` | 验证精读文章质量（图表覆盖/公式/引用核对/结构） | 纯标准库 |
| `scripts/scan_unicode.py` | 扫描 Markdown 中非数学块外的异常 Unicode 字符 | 纯标准库（已移除硬编码默认路径） |
| `scripts/slug.py` | 统一中英文 slugify（≤80 字符，防 Windows MAX_PATH） | 纯标准库 |

## 变更日志

| 版本 | 日期 | 变更摘要 |
| --- | --- | --- |
| v1.0 | 2026-12-27 | 首批迁入 5 个核心确定性脚本，清理 `scan_unicode.py` 硬编码默认路径。 |
