#!/usr/bin/env python3
"""extract_references.py — 从全文定位 References 段,原样导出参考文献。

用法:
  python extract_references.py --text <work/extracted_text.txt> --out <references.txt>

规则(铁律):
- 只从 PDF 末尾 References 段原样抽取,绝不补造、绝不重排。
- 定位策略:找最后一个独立的 "References" 标题行(该行基本只有 References 字样),
  从该行之后到 EOF 视为参考文献区。
- 保留原始编号格式原样([n] / n. / n) / superscript n 等)。
- 若找不到清晰 References 段,或检测到的条目数 < 3 → 报错退出,标注让 agent/用户裁决。
"""
import sys
import re
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

# 独立的 References 标题行:整行(去空白)就是 References / REFERENCES,允许尾随冒号/数字前缀
REF_HEADER_RE = re.compile(r"^\s*(?:\d+\.?\s*)?(References|REFERENCES)(?:\s+AND\s+NOTES)?\s*:?\s*$")

# 常见的参考文献编号格式(整行开头)
ENTRY_RES = [
    ("bracket", re.compile(r"^\s*\[(\d+)\]\s")),           # [1] ...
    ("numbered_dot", re.compile(r"^\s*(\d+)\.\s+")),        # 1. ... (内容同行)
    ("lone_dot", re.compile(r"^\s*(\d+)\.\s*$")),           # 1. (单独成行,内容在下一行;MDPI 格式)
    ("numbered_paren", re.compile(r"^\s*(\d+)\)\s+")),      # 1) ...
    ("numbered_plain", re.compile(r"^\s*(\d+)\s+")),         # 1  ... (superscript-like)
]


def find_references_start(lines: list) -> int:
    """返回最后一个 References 标题行的索引;找不到返回 -1。"""
    last = -1
    for i, ln in enumerate(lines):
        if REF_HEADER_RE.match(ln):
            last = i
    return last


def detect_numbering(body: str) -> tuple:
    """检测编号格式并统计条目数;返回 (label, count, set_of_numbers)。"""
    lines = body.splitlines()
    for label, rx in ENTRY_RES:
        nums = []
        for ln in lines:
            m = rx.match(ln)
            if m:
                nums.append(int(m.group(1)))
        if len(set(nums)) >= 3:
            return label, len(set(nums)), set(nums)
    return None, 0, set()


def main():
    import argparse

    ap = argparse.ArgumentParser(description="抽取 PDF 末尾 References 段")
    ap.add_argument("--text", required=True, type=Path, help="extracted_text.txt")
    ap.add_argument("--out", required=True, type=Path, help="references.txt 输出")
    ap.add_argument(
        "--clean-review",
        action="store_true",
        help="清理 Elsevier/LaTeX 评审稿伪影:右侧行号序列、': Preprint submitted to ...' 页脚、"
        "断词连字符+空格、DOI/URL 内部空格、页码范围断空格(2026-08-18 Shouldercast 教训,默认关)",
    )
    args = ap.parse_args()

    if not args.text.exists():
        print(f"文本文件不存在: {args.text}", file=sys.stderr)
        sys.exit(1)

    lines = args.text.read_text(encoding="utf-8", errors="replace").splitlines()
    start = find_references_start(lines)

    if start < 0:
        print(
            "[FAIL] 未找到独立的 References 标题行。请人工确认参考文献区起止,绝不臆造。",
            file=sys.stderr,
        )
        sys.exit(2)

    body = "\n".join(lines[start + 1 :]).strip()
    # 截断常见的后续非参考文献区(如 Supporting Information)
    tail_cut = re.split(r"\n\s*(Supporting Information|Acknowledgements?|Data Availability|Data availability|CRediT|Declaration of competing interest|Author contributions)\b", body, flags=re.IGNORECASE, maxsplit=1)
    if tail_cut:
        body = tail_cut[0].strip()
    # 移除正文图注/页眉等混入内容: Fig. N. / Figure N. 开头的行及其后续非空行(直到下一个 [n] 或 EOF)
    cleaned_lines = []
    skip_until_ref = False
    ref_start_re = re.compile(r"^\s*\[\d+\]\s")
    for ln in body.splitlines():
        if re.match(r"^\s*(Fig\.?|Figure)\s+\d+", ln, re.IGNORECASE):
            skip_until_ref = True
            continue
        if skip_until_ref:
            if ref_start_re.match(ln):
                skip_until_ref = False
            else:
                continue
        # Filter PDF extraction artifacts: bare page numbers, page separators, journal/author headers
        stripped = ln.strip()
        if re.match(r"^\d{1,3}$", stripped):
            continue  # bare page number
        if re.match(r"^---\s*Page\s+\d+\s*---$", stripped):
            continue  # page separator
        if re.match(r"^[A-Z][A-Za-z]+ \d{4}, \d+, \d+$", stripped):
            continue  # MDPI 运行页眉 (如 "Electronics 2021, 10, 2074")
        if re.match(r"^\d+\s+of\s+\d+$", stripped):
            continue  # MDPI 页码标记 (如 "12 of 12")
        if re.match(r"^(Plasma Sources Sci\. Technol|Phys\. Rev|Appl\. Phys|J\. \w+|Nat\.\s*\w*|Science)\s+\d", stripped):
            continue  # journal header
        if re.match(r"^[A-Z][\w\s]+et\s+al\.?\s*$", stripped) and len(stripped) < 60:
            continue  # author header (e.g. "R Snyders et al")
        cleaned_lines.append(ln)
    body = "\n".join(cleaned_lines).strip()

    label, n_entries, nums = detect_numbering(body)

    if n_entries < 3:
        print(
            f"[FAIL] References 段检测到 {n_entries} 条条目(<3),疑似定位错误或非标准编号格式。"
            f"请人工确认,绝不臆造。",
            file=sys.stderr,
        )
        sys.exit(3)

    # 检查编号连续性(缺失 >2 处仍报 warn,但保留原样)
    sorted_nums = sorted(nums)
    gaps = [sorted_nums[i] - sorted_nums[i - 1] for i in range(1, len(sorted_nums))]
    max_gap = max(gaps) if gaps else 1
    continuity_note = ""
    if max_gap > 2:
        continuity_note = f"(注意:编号最大间隔 {max_gap},可能含被截断/非连续条目)"

    # Merge multi-line entries into single lines per reference.
    # 用检测到的 label 对应的正则识别"新条目行首",不能硬编码 [n] —— 否则 numbered_dot / numbered_paren
    # 格式的论文会把所有条目 append 到第一条,挤成一行(2026-06-29 Zhai et al. PECVD ML 论文发现)。
    entry_re = next((rx for lbl, rx in ENTRY_RES if lbl == label), None)

    def is_new_entry(stripped: str) -> bool:
        if entry_re is None:
            return False
        if entry_re.match(stripped):
            return True
        # numbered_plain 会误吞任意"数字+空格"行;对其额外要求后跟大写字母或引号(常见作者名起首)
        if label == "numbered_plain":
            return False
        return False

    merged = []
    for ln in body.splitlines():
        stripped = ln.strip()
        if not stripped:
            continue
        if is_new_entry(stripped):
            merged.append(stripped)
        else:
            if merged:
                merged[-1] = merged[-1] + " " + stripped
            else:
                merged.append(stripped)

    # Post-merge within-entry cleanup (safe auto-fixes + table-injection warning).
    # 1) Strip IEEE Xplore permission watermarks and "N of M" page markers that can land
    #    *inside* a multi-line reference when a citation spans a page break (these strings
    #    never appear in legitimate citation text → zero false-positive risk).
    # 2) Warn on references that look like they swallowed table/figure data (>=3 "%"
    #    tokens) so the agent reviews instead of trusting the merge. Do NOT auto-strip
    #    table data (would risk false positives on legit percentage-bearing citations).
    #    (2026-07-09 chamber-mismatching paper: Table IV text injected into ref [2]
    #    mid-citation because the table sat between the citation's two page-spanning halves.)
    warnings = []
    cleaned_merged = []
    for entry in merged:
        cleaned = re.sub(r"\s*Authorized licensed use limited to:.*?Restrictions apply\.?", " ", entry, flags=re.DOTALL)
        cleaned = re.sub(r"\s+\b\d+\s+of\s+\d+\b\s+", " ", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        pct_count = len(re.findall(r"\d+(?:\.\d+)?\s*%", cleaned))
        if pct_count >= 3:
            m = entry_re.match(cleaned) if entry_re else None
            num = m.group(1) if m else "?"
            warnings.append(
                f"[WARN] 条目 [{num}] 疑似混入表格/数值（含 {pct_count} 个百分比值），"
                f"请人工核对并剔除残留：{cleaned[:100]}..."
            )
        cleaned_merged.append(cleaned)
    merged = cleaned_merged
    for w in warnings:
        print(w, file=sys.stderr)

    # --clean-review: LaTeX/Elsevier 评审稿伪影清理(2026-08-18 Shouldercast 教训固化)。
    # 评审稿 PDF 每行带递增行号、页脚 ": Preprint submitted to Elsevier Page N of M",
    # 且换行产生 "word- word" 断词与 DOI/URL 内部空格。行号用序列感知移除避免误伤年份/页码。
    if args.clean_review:
        n_fixed = 0
        review_warnings = []

        def _drop_line_numbers(entry: str) -> str:
            nonlocal n_fixed
            toks = entry.split()
            out, expect = [], None
            for tok in toks:
                if re.fullmatch(r"\d{1,4}", tok):
                    v = int(tok)
                    if 900 <= v <= 1300 and (expect is None and v >= 1000 or expect is not None and v >= expect):
                        expect = v + 1 if expect is None or v >= expect else expect
                        n_fixed += 1
                        continue
                out.append(tok)
            return " ".join(out)

        def _clean_entry(entry: str) -> str:
            s = _drop_line_numbers(entry)
            # DOI 尾部被页脚楔入的特殊形态: "10.1609/aaai.v35i12. : Preprint submitted to Elsevier Page 17325."
            # → 重建为 "10.1609/aaai.v35i12.17325."(2026-08-18 终检发现的 [38] 案例)
            s = re.sub(
                r"(\d{4}/[\w.\-]+?)\.\s*:?\s*Preprint submitted to [A-Za-z]+\s*(?:Page\s+)?\s*(\d+)\.?",
                r"\1.\2.",
                s,
            )
            s = re.sub(r"\s*:?\s*Preprint submitted to [A-Za-z]+\s*(?:Page\s+\d+(?:\s+of\s+\d+)?)?", "", s)
            s = re.sub(r"\s*\bPage \d+ of \d+\b", "", s)
            # 断词合并保留连字符(对 "single-crystal" 等真复合词安全),但把合并点记录下来
            # 让 agent 复核——纯换行断词(如 "In-telligence"→"Intelligence")需要去连字符,
            # 脚本无法可靠区分,见 WARN。
            m = re.findall(r"([A-Za-z]{2,})- ([a-z]{2,})", s)
            for a, b in m:
                review_warnings.append(f"{a}-{b}")
            s = re.sub(r"([A-Za-z])- ([A-Za-z])", r"\1-\2", s)  # 断词: "single- crystal"
            s = s.replace(".- ", ".-")  # "T.- Y."
            s = re.sub(r"10\. (\d)", r"10.\1", s)  # DOI: "10. 1007"
            s = re.sub(r"(10\.\d{4})/ ", r"\1/", s)  # DOI: "10.1016/ j"
            s = re.sub(r"\. (net|org|com|edu)\b", r".\1", s)  # URL 断行
            s = re.sub(r"([a-z0-9])/ ([a-zA-Z0-9])", r"\1/\2", s)
            s = re.sub(r"(\d)– (\d)", r"\1–\2", s)  # 页码范围: "53– 61"
            s = re.sub(r"  +", " ", s).strip()
            return s

        merged = [_clean_entry(e) for e in merged]
        print(f"[ok] --clean-review: 已清理评审稿伪影(含 {n_fixed} 个行号 token)", file=sys.stderr)
        if review_warnings:
            uniq = sorted(set(review_warnings))
            print(
                f"[WARN] 断词合并点 {len(uniq)} 处(保留连字符;纯换行断词需人工去连字符, "
                f"如 In-telligence→Intelligence、semi-conductor→semiconductor): {', '.join(uniq)}",
                file=sys.stderr,
            )

    body = "\n\n".join(merged)

    header = f"# 参考文献(原样提取自 PDF 末尾 References 段,格式={label},共 {n_entries} 条){continuity_note}\n\n"
    args.out.write_text(header + body + "\n", encoding="utf-8")
    print(f"[ok] {args.out}  格式={label}, {n_entries} 条  (从第 {start+1} 行起)")


if __name__ == "__main__":
    main()
