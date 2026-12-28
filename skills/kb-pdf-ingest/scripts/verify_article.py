#!/usr/bin/env python3
"""verify_article.py — 验证精读文章是否满足质量标准。

用法:
  python verify_article.py <slug.md> [--images <figure_mapping.json>] [--require-tags]

5 项检查:
  1. Figure 覆盖(对照 figure_mapping.json)
  2. 公式存在且不使用裸 Unicode 数学符号(+ 单行块级公式告警)
  3. 标签使用(默认可选,--require-tags 时强制四类标签)
  4. 引用核对(正文引用 vs references.txt:numeric [n] 含 en-dash/逗号展开 + author-year;numeric 硬阻断)
  5. 结构关键词(导读/元信息/参考文献/补充说明/公式/Figure 等)
"""
import sys
import re
import json
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

STRUCTURE_KEYWORDS = [
    "导读", "元信息", "参考文献", "补充说明", "公式", "Figure", "图", "doi", "DOI"
]


def load_article(p: Path) -> str:
    return p.read_text(encoding="utf-8")


def load_mapping(p: Path) -> dict:
    if not p or not p.exists():
        return {}
    figs = json.loads(p.read_text(encoding="utf-8")).get("figures", {})
    out = {}
    for k, v in figs.items():
        try:
            out[int(k)] = v
        except ValueError:
            out[str(k)] = v  # HTML 文档等无编号图注的键(p2_1 风格)原样保留
    return out


def check_figures(article, figures):
    missing = []
    for n in sorted(figures, key=lambda x: str(x)):
        info = figures[n]
        f = info.get("image_file", "")
        if f and f in article:
            continue
        if f"图{n}" in article or f"Figure {n}" in article or f"Fig. {n}" in article:
            continue
        missing.append(n)
    print(f"  Figure 覆盖: {len(figures) - len(missing)}/{len(figures)}" + (f"  缺失 {missing}" if missing else "  ✓"))
    return len(missing) == 0


def check_formulas(article):
    # Only check the main text (before "## 参考文献")
    ref_marker = "\n## 参考文献"
    ref_pos = article.find(ref_marker)
    main_text = article[:ref_pos] if ref_pos >= 0 else article

    # LaTeX $...$ and $$...$
    inline = len(re.findall(r"\$[^$\n]+\$", main_text))
    block = len(re.findall(r"\$\$[\s\S]*?\$\$", main_text))
    # Detect bare Unicode math symbols that should be wrapped in $...$
    unicode_patterns = [
        r"[ΔγΓθαβλμσΣΩωετφκπ]",  # Greek symbols
        r"∝",                     # proportional
        r"⟨.*?⟩",                 # expectation brackets
        r"∫",                     # integral
        r"∂",                     # partial derivative
        r"√",                     # square root
        r"×",                     # multiplication
        r"÷",                     # division (2026-08-28 固化)
        r"±",                     # plus-minus (2026-08-28 固化: Kanarik 文章漏检 ±2 nm)
        r"[←→↔⇒⇐⇔]",             # arrows (2026-08-28 固化: CLAUDE.md 要求箭头 LaTeX 化)
        r"≈",                     # approximately
        r"≠",                     # not equal
        r"≤",                     # less than or equal
        r"≥",                     # greater than or equal
        r"[₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]",  # unicode sub/superscripts
    ]
    unicode_count = sum(len(re.findall(p, main_text)) for p in unicode_patterns)
    # 单行块级公式告警(2026-07-19): $$...$$ 同行写法在 GFM/部分 Typora 下不被识别为块级,
    # 应转为多行(开/闭 $$ 各占一行)。软警告不阻断——历史文章可能仍是单行。
    single_line_block = len(re.findall(r"(?m)^\$\$.+\$\$$", main_text))
    formula_note = "  ✓" if unicode_count == 0 else "  ✗ 必须转为 $...$"
    if single_line_block:
        formula_note += f"  [WARN] {single_line_block} 个单行块级公式,建议转多行 $$"
    print(f"  公式: 行内 {inline}, 块级 {block}, Unicode 数学符号 {unicode_count} 处" + formula_note)
    return (inline + block > 0) and (unicode_count == 0)


def check_tags(article, require):
    tags = {
        "原文": len(re.findall(r"【原文】|【原文:", article)),
        "延伸·弱": len(re.findall(r"【延伸·弱】|延伸·弱", article)),
        "延伸·强": len(re.findall(r"【延伸·强】|延伸·强", article)),
        "批判": len(re.findall(r"【批判】", article)),
    }
    total = sum(tags.values())
    print(f"  标签: {tags}  (合计 {total})" + ("  [可选,不强制]" if not require else ""))
    return (total > 0) if require else True


def _extract_body_citations(body):
    """返回 (numeric_set, author_year_set)。支持 numeric [n]/[n,m]/[n–m] 与 author-year。"""
    # 先剥离数学环境(2026-08-24 固化:$..$/$$..$$ 内的下标如 s[0] 会被误判成引用 [0])
    body = re.sub(r"\$\$.*?\$\$", " ", body, flags=re.S)
    body = re.sub(r"\$[^$]*\$", " ", body)
    numeric = set()
    for m in re.finditer(r"\[([\d\s,–\-]+)\]", body):
        for part in re.split(r"[,，]", m.group(1)):
            part = part.strip()
            rng = re.match(r"(\d+)\s*[–-]\s*(\d+)", part)
            if rng:
                a, b = sorted((int(rng.group(1)), int(rng.group(2))))
                numeric.update(range(a, b + 1))
            elif part.isdigit():
                numeric.add(int(part))
    ay = set()
    ay_pat = re.compile(r"([A-Z][A-Za-z]+)(?:\s+(?:et al\.|and\s+[A-Z][A-Za-z]+))?[,\s]+(\d{4}[a-z]?)")
    # 括号式:抽所有 (...) 内容,按 ; 分割(处理多引用括号 (A, Y; B, Y)),每段抽 Author...year
    for paren in re.finditer(r"[（(]([^()（）]*)[)）]", body):
        for seg in re.split(r";|；", paren.group(1)):
            m = ay_pat.search(seg)
            if m:
                ay.add(f"{m.group(1)} {m.group(2)}")
    # 叙述式 Author et al. (YYYY) / Author (YYYY)
    for m in re.finditer(r"\b([A-Z][A-Za-z]+)(?:\s+et al\.?)?\s*\((\d{4}[a-z]?)\)", body):
        ay.add(f"{m.group(1)} {m.group(2)}")
    return numeric, ay


def _extract_ref_keys(ref_text):
    """从 references.txt 返回 (numeric_set, ay_set, format)。"""
    numeric, ay = set(), set()
    # numeric:优先找所有 [n] 方括号(兼容一行多条 [1]...[2]...);无方括号则按行首 n./n)
    bracketed = re.findall(r"\[(\d{1,3})\]", ref_text)
    if bracketed:
        numeric = set(int(x) for x in bracketed)
    else:
        for line in ref_text.splitlines():
            m = re.match(r"\s*\[?(\d{1,3})\]?[\.\):]\s", line)
            if m:
                numeric.add(int(m.group(1)))
    # author-year:每行首词为姓 + 行内首个 4 位年份
    for line in ref_text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        m = re.match(r"([A-Z][A-Za-z]+).*?(\d{4})\b", line)
        if m:
            ay.add(f"{m.group(1)} {m.group(2)}")
    fmt = "numeric" if len(numeric) >= 3 else ("author-year" if len(ay) >= 3 else "unknown")
    if fmt == "unknown":
        # 回退判据:首词为姓氏缩写(如 "J. Baek")时 ay 正则不命中,按行形判 author-year
        plausible = sum(
            1 for line in ref_text.splitlines()
            if line.strip() and not line.startswith("#")
            and re.match(r"[A-Za-z]", line) and re.search(r"(?<!\d)(19|20)\d{2}(?!\d)", line)
        )
        if plausible >= 3:
            fmt = "author-year"
    return numeric, ay, fmt


def check_citations(article, references_path):
    """交叉核对正文引用 vs references.txt(2026-07-19 固化,替代 4 条 prose 教训)。
    全引用:文末列多少、正文引多少。numeric 硬阻断;author-year 软告警(姓名解析有噪声)。"""
    ref_marker = "\n## 参考文献"
    ref_pos = article.find(ref_marker)
    body = article[:ref_pos] if ref_pos >= 0 else article

    if not references_path or not references_path.exists():
        print("  引用核对: 跳过(未找到 references.txt)")
        return True

    ref_text = references_path.read_text(encoding="utf-8")
    body_num, body_ay = _extract_body_citations(body)
    ref_num, ref_ay, fmt = _extract_ref_keys(ref_text)
    print(f"  引用核对 [{fmt}]: 正文 n={len(body_num)}/ay={len(body_ay)} | 参考文献 n={len(ref_num)}/ay={len(ref_ay)}")

    if fmt == "numeric":
        unreferenced = sorted(ref_num - body_num)
        undefined = sorted(body_num - ref_num)
        coverage = len(body_num) / len(ref_num) if ref_num else 1.0
        # 本流水线规定参考文献段"全量、自包含"(CLAUDE.md 文章模板),未引条目属预期,
        # unreferenced 恒为 WARN(2026-08-24 固化:原"综述类软通过"阈值会在覆盖率
        # 恰好越过 50% 时误硬失败,如 [17-37] 范围引用展开后);undefined 仍硬阻断。
        is_review_like = len(ref_num) >= 50 and coverage < 0.5
        if undefined:
            print(f"    ✗ 正文引了但参考文献无定义: {undefined}")
        if unreferenced:
            if is_review_like:
                print(f"    [WARN] 综述类({len(ref_num)} 条参考,正文引 {len(body_num)} 条,覆盖率 {coverage:.0%}): "
                      f"{len(unreferenced)} 条参考正文未引——综述常规,软通过(参考文献仍全量自包含)")
            else:
                print(f"    [WARN] {len(unreferenced)} 条参考正文未引(参考文献段按流水线为全量自包含,属预期): {unreferenced}")
        if not unreferenced and not undefined:
            print("    ✓ 全引用一致")
        return not undefined
    if fmt == "author-year":
        unreferenced = sorted(ref_ay - body_ay)
        undefined = sorted(body_ay - ref_ay)
        if unreferenced or undefined:
            print(f"    [WARN] author-year 解析有噪声,人工复核: 未引={unreferenced[:8]} 未定义={undefined[:8]}")
        else:
            print("    ✓ 全引用一致(author-year)")
        return True  # author-year 软通过(姓名解析噪声大,不硬阻断)

    print("    [WARN] 引用格式未识别(<3 条),跳过全引用核对")
    return True


def check_structure(article):
    article_lower = article.lower()
    found = [k for k in STRUCTURE_KEYWORDS if k.lower() in article_lower]
    missing = [k for k in STRUCTURE_KEYWORDS if k.lower() not in article_lower]
    print(f"  结构关键词 命中 {len(found)}/{len(STRUCTURE_KEYWORDS)}" + (f"  缺 {missing}" if missing else "  ✓"))
    return len(missing) <= 2


def check_artifacts(article, references_path):
    """(2026-08-28 固化,Kanarik 教训) 两类软警告,不阻断:
    1) 参考文献伪影: 条目粘连 PDF 分页标记 '--- Page N ---' 或致谢残句 'Acknowledgements'——
       拆条目跨页/跨段时带入,定稿文件不应存在;
    2) 货币 $ 高危模式: KaTeX auto-render 会把 '$后非空白开、闭$前非空白' 的两个货币 $ 吞成公式——
       斜杠连写($9,000/$21,000)、'=$'('B=$21,000')、汉字紧贴('约$52k')三类最高危;
    3) 加粗定界符失效: 开定界 '**' 后跟空白('由** RC 延迟**')或闭定界前邻空白,破坏
       left/right-flanking 渲染露出字面星号(2026-09-28 固化,Semiverse 教训:
       L97 `** RC 延迟**` 存活四个版本到 R5 才被抓)。状态机逐行配对,跳过代码围栏。"""
    hits = []
    if re.search(r"\(\d{4}\)\.\s*---\s*Page\s*\d+\s*---", article):
        hits.append("参考文献条目粘连分页标记 '--- Page N ---'")
    if re.search(r"Acknowledgements\s+We\s+thank", article):
        hits.append("参考文献条目粘连致谢残句 'Acknowledgements We thank...'")
    for m in re.finditer(r"\$\d[\d,]*(?:\.\d+)?\s*/\s*\$\d", article):
        hits.append(f"货币 $ 斜杠连写(易被 KaTeX 吞成公式): ...{m.group(0)[:30]}...")
    for m in re.finditer(r"[=一-鿿]\$\d", article):
        ctx = article[max(0, m.start() - 8):m.end() + 8].replace("\n", " ")
        hits.append(f"货币 $ 前紧贴等号/汉字(高危): ...{ctx}...")
    in_fence = False
    for ln, line in enumerate(article.splitlines(), 1):
        if line.lstrip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        expect_open = True
        pos = 0
        while True:
            j = line.find("**", pos)
            if j < 0:
                break
            after = line[j + 2:j + 3]
            before = line[j - 1:j] if j > 0 else ""
            if expect_open and after in (" ", "\t", ""):
                hits.append(f"加粗开定界后跟空白(渲染失效): L{ln} ...{line.strip()[:40]}...")
                break
            if (not expect_open) and before in (" ", "\t"):
                hits.append(f"加粗闭定界前邻空白(渲染失效): L{ln} ...{line.strip()[:40]}...")
                break
            expect_open = not expect_open
            pos = j + 2
    if hits:
        print(f"  伪影/高危格式: [WARN] {len(hits)} 处(不阻断,建议修复)")
        for h in hits[:6]:
            print(f"    - {h}")
    else:
        print("  伪影/高危格式: ✓")
    return True  # 软警告不阻断


def check_refs_section(article):
    """(2026-09-06 固化,Chamber Matching 教训) 参考文献段结构:
    '## 参考文献' 之后的每个非空行必须以 '[' 开头——防止整块复制 references.txt 时
    把其文件头注释(如 '# 参考文献(原样提取自...')带进文章(第二个 H1 + 管线元数据泄漏,
    R4 修引号脚本实际发生过,R5 才抓出)。"""
    ref_marker = "\n## 参考文献"
    idx = article.find(ref_marker)
    if idx < 0:
        return True  # 无参考文献段由结构关键词另行提示
    tail = article[idx + len(ref_marker):]
    lines = [l.strip() for l in tail.splitlines() if l.strip()]
    if not lines:
        return True
    bracketed = sum(1 for l in lines if l.startswith("["))
    if bracketed >= 3:
        # numeric 格式:条目以 '[n]' 开头
        bad = [l for l in lines if not l.startswith("[")]
        hint = "应 '[n]' 开头"
    else:
        # author-year 格式:条目以字母(姓氏/缩写)开头且含 4 位年份
        bad = [l for l in lines if not (re.match(r"[A-Za-z]", l) and re.search(r"\d{4}", l))]
        hint = "应 '姓氏/缩写开头且含年份'(author-year)"
    if bad:
        print(f"  参考文献段结构: ✗ {len(bad)} 个非条目行({hint},疑混入 references.txt 文件头):")
        for b in bad[:4]:
            print(f"    - {b[:60]}")
        return False
    print("  参考文献段结构: ✓")
    return True


def check_refs_consistency(article, references_path):
    """(2026-10-12 固化,DATAVOYAGER 教训) 参考文献两处一致 + 断行粘连词扫描:
    1) 文章 '## 参考文献' 段与 references.txt 必须逐字一致(非空行逐行比对)——
       本篇终稿比对曾抓出 11 处肉眼难辨漂移(直撇号规范化笔误 Gampa G./A.、双空格),不能靠肉眼;
    2) references.txt 内 >=14 字符无连字符长词 WARN——PDF 断行连字符被吞会留下
       'datarich'式粘连词(回 extracted_text.txt 查行尾真连字符即可恢复,8 处实案:
       data-rich/information-efficient/madden-julian-oscillation/copilot-support/
       advanced-data/apache-spark/transformer-circuits/Pandas-profiling)。"""
    ref_marker = "\n## 参考文献"
    idx = article.find(ref_marker)
    if idx < 0:
        return True
    ref_file = Path(references_path)
    if not ref_file.exists():
        return True
    ref_text = ref_file.read_text(encoding="utf-8")
    lines = ref_text.splitlines()
    if lines and lines[0].lstrip().startswith("#"):
        lines = lines[1:]
    refs_rows = [l.strip() for l in lines if l.strip()]
    md_rows = [l.strip() for l in article[idx + len(ref_marker):].splitlines() if l.strip()]
    ok = True
    if md_rows != refs_rows:
        ok = False
        print(f"  参考文献一致: ✗ 文章段 {len(md_rows)} 行 vs references.txt {len(refs_rows)} 行:")
        shown = 0
        for i, (a, b) in enumerate(zip(md_rows, refs_rows)):
            if a != b:
                for j, (x, y) in enumerate(zip(a, b)):
                    if x != y:
                        print(f"    行{i+1} 位{j}: 文章 {x!r} vs refs {y!r}")
                        break
                else:
                    if len(a) != len(b):
                        print(f"    行{i+1}: 长度 {len(a)} vs {len(b)}")
                shown += 1
                if shown >= 3:
                    break
        if len(md_rows) != len(refs_rows):
            print(f"    (行数差 {len(md_rows) - len(refs_rows)})")
    # 粘连词软警告:长且无连字符的词(合法人名/长术语进白名单,逐篇人工确认后可增)
    suspects = set()
    for m in re.finditer(r"[A-Za-z][A-Za-z]{13,}", ref_text):
        w = m.group()
        if "-" in w:
            continue
        around = ref_text[max(0, m.start() - 2):m.end() + 2]
        if "." in around or "/" in around:
            continue
        suspects.add(w)
    known = {
        "Konstantinidis", "Pipatanangkura", "Sankaranarayanan", "Tunyasuvunakool",
        "Representatives", "Interoperability", "Reproducibility", "reproducibility",
        "Representations", "InstituteforEthicsinAIOxford", "interestingness",
        "transformation", "conversational", "generalization", "demonstrations",
        "contextualized", "semanticscholar",
    }
    hits = sorted(suspects - known)
    if hits:
        print(f"  [WARN] 参考文献疑似断行粘连词 {len(hits)} 个(回 extracted_text.txt 行尾连字符判别): {', '.join(hits[:10])}")
    if ok:
        print("  参考文献一致: ✓")
    return ok


def main():
    import argparse

    ap = argparse.ArgumentParser(description="验证精读文章质量")
    ap.add_argument("article", type=Path)
    ap.add_argument("--images", type=Path, default=None, help="figure_mapping.json")
    ap.add_argument("--references", type=Path, default=None, help="references.txt(默认取文章同目录)")
    ap.add_argument("--require-tags", action="store_true", help="强制四类标签(默认可选)")
    args = ap.parse_args()

    if not args.article.exists():
        print(f"文章不存在: {args.article}", file=sys.stderr)
        sys.exit(1)

    article = load_article(args.article)
    figures = load_mapping(args.images)
    references = args.references or (args.article.parent / "references.txt")

    print(f"=== 验证 {args.article.name} ===")
    results = {
        "Figure 覆盖": check_figures(article, figures),
        "公式存在": check_formulas(article),
        "标签使用": check_tags(article, args.require_tags),
        "引用核对": check_citations(article, references),
        "参考文献段": check_refs_section(article),
        "参考文献一致": check_refs_consistency(article, references),
        "结构完整": check_structure(article),
    }
    check_artifacts(article, references)
    print("\n=== 汇总 ===")
    for k, v in results.items():
        print(f"  {k}: {'通过' if v else '未通过'}")
    print("\n" + ("✓ 全部通过" if all(results.values()) else "✗ 有项未通过"))


if __name__ == "__main__":
    main()
