#!/usr/bin/env python3
"""check_evolution.py — 进化反思闸门:验证自我进化反思已结构化完成。

用法:
  python check_evolution.py --work articles/<slug>/work/

写到: 退出码(0=通过可记log,1=阻断)。本脚本不修改任何文件。

机械环节,参数化 per-article。闸门只验「结构完整 + 决策字段已填」,
不验内容真伪(内容质量靠 CLAUDE.md 经验教训节本身的可读性约束)。
"""
import sys
import re
import argparse
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

# 必填二值标记字段:(标签, 正则)。取值必须命中 是|否。
BINARY_FIELDS = [
    ("14a 任务清理", r"完成:\s*(是|否)"),
    ("14c 有新教训", r"有新教训:\s*(是|否)"),
    ("14d 已写入 memory", r"已写入 memory:\s*(是|否)"),
]


def segment_from(text: str, start: int) -> str:
    """从 start 位置到下一个二级标题之间的文本(用于段内查找处置行)。"""
    nxt = text.find("\n## ", start)
    return text[start : nxt if nxt >= 0 else len(text)]


def _file_readable(path: Path) -> bool:
    """exists 失败时用 try-open 二次验证。

    中文工作目录下 pathlib.exists 可能因 os.getcwd 编码损坏而误判返回 False，
    但文件实际可读，用 open() 二次确认更可靠。
    """
    if path.exists():
        return True
    try:
        open(path, "r", encoding="utf-8").close()
        return True
    except OSError:
        return False


def main():
    ap = argparse.ArgumentParser(description="进化反思闸门:验证 reflection.md")
    ap.add_argument("--work", type=Path, required=True, help="articles/<slug>/work/ 目录")
    args = ap.parse_args()

    reflection = args.work / "reflection.md"
    print(f"=== 进化反思闸门: {reflection} ===")

    if not _file_readable(reflection):
        print(f"✗ 阻断: 缺失 {reflection}\n  必须先执行步骤 14 自我进化反思并产出该文件。", file=sys.stderr)
        sys.exit(1)

    text = reflection.read_text(encoding="utf-8")
    problems = []
    values = {}
    for label, pattern in BINARY_FIELDS:
        m = re.search(pattern, text)
        if not m:
            problems.append(f"缺必填决策字段「{label}」(模板格式应为对应 '- ...: 是|否' 标记行)")
        else:
            values[label] = m.group(1)

    # 路由规则(2026-07-19 重构):教训必须声明去向路径;skill 专属教训不得塞 CLAUDE.md;
    # 可检查模式的教训应固化成脚本(固化优先)。防止 CLAUDE.md 单向变胖。
    DEST_TOKENS = ["CLAUDE.md", "SKILL.md", "docs/", ".py"]
    # skill 专属关键词 → 推荐下沉站点(出现这些词的教训应下沉,而非塞 CLAUDE.md)
    SKILL_SITES = {
        "paper-reader/docs/figure_extraction.md": ["图提取", "裁剪", "snug", "verify_figures", "extract_figures", "中线", "栏缝", "figure_mapping", "get_drawings", "全页背景", "FIGURE_RE"],
        "figure-reader/SKILL.md": ["kilo", "读图", "多模态", "k3", "k2p6", "ANSI", "读图数值"],
        "paper-reader/docs/references.md": ["参考文献抽取", "extract_references", "references.txt", "author-year", "引用展开", "相关工作地图", "全引用", "双栏 references"],
    }
    # 跨阶段 override 标记:agent 显式声明"这是跨阶段不变量"时,允许进 CLAUDE.md
    CROSSCut_MARKERS = ["跨阶段", "宪法", "写作不变量", "精度校验", "进程不变量", "cross-cutting", "Token 效率"]
    # 固化优先(2026-07-19):可检查模式的教训应固化成脚本
    AUTOMATABLE_KW = ["核对", "检查", "scan", "全引用", "全引", "覆盖", "完整性", "裸 unicode", "裸符号", "格式性", "缺失", "一致性"]
    SCRIPT_TOKENS = [".py", "verify_article", "verify_figures", "check_evolution", "check_citations", "extract_", "snug_crop"]
    NOT_AUTOMATABLE_MARKERS = ["无法自动化", "语义", "语义级", "不能自动", "人工判断", "直觉", "无法机器"]

    if values.get("14c 有新教训") == "是":
        m_anchor = re.search(r"有新教训:\s*是", text)
        seg = segment_from(text, m_anchor.start()) if m_anchor else ""
        m_disp = re.search(r"处置:\s*(.+)", seg)
        disp = m_disp.group(1).strip() if m_disp else ""
        # 扫描 14b(本次问题)+ 14c 段
        scan_text = seg
        m14b = re.search(r"## 14b", text)
        if m14b:
            scan_text += "\n" + segment_from(text, m14b.start())
        scan_lower = scan_text.lower()

        # (1) 必须声明去向路径
        if not disp or not any(tok in disp for tok in DEST_TOKENS):
            problems.append("14c 处置行必须声明去向路径(.py 脚本[固化优先] / <skill>/SKILL.md / <skill>/docs/*.md / CLAUDE.md[跨阶段]),见 CLAUDE.md「新教训路由规则」")
        else:
            # (2) skill 专属教训不得只塞 CLAUDE.md(除非显式声明跨阶段)
            suggested = [doc for doc, kws in SKILL_SITES.items() if any(kw in scan_text for kw in kws)]
            only_claude = "CLAUDE.md" in disp and not (
                "SKILL.md" in disp or "docs/" in disp or ".py" in disp
            )
            declared_crosscut = any(m in disp for m in CROSSCut_MARKERS)
            if suggested and only_claude and not declared_crosscut:
                problems.append(
                    f"14c 该教训含 skill 专属关键词,应下沉到 {suggested[0]} 等,不应只塞 CLAUDE.md(防变胖)。"
                    f"若确属跨阶段不变量,处置行须显式标注(如'CLAUDE.md 写作不变量节(跨阶段)')。"
                )
            # (3) 固化优先:可检查模式的教训应固化成脚本,即使声明跨阶段也不应只塞 CLAUDE.md prose
            #     (固化 ① > 下沉 ② > CLAUDE.md ③;automatable 的正确去向是脚本,不是 CLAUDE.md)
            looks_automatable = any(kw in scan_lower for kw in [k.lower() for k in AUTOMATABLE_KW])
            declared_not_automatable = any(m in disp for m in NOT_AUTOMATABLE_MARKERS)
            if looks_automatable and only_claude and not declared_not_automatable:
                problems.append(
                    "14c 该教训含'可检查模式'关键词(核对/覆盖/Unicode/一致性等),应固化成脚本检查"
                    "(verify_article/check_*/extract_*.py)而非塞 CLAUDE.md prose——脚本不会忘执行,"
                    "prose 会被忘读。若确属语义级无法自动化,处置行须标注'无法自动化';否则下沉到 skill/docs。"
                )

    if problems:
        print("✗ 阻断: reflection.md 不完整", file=sys.stderr)
        for p in problems:
            print(f"  - {p}", file=sys.stderr)
        print("回步骤 14 补全后再验,通过后方可记 log。", file=sys.stderr)
        sys.exit(1)

    print(f"  14a 完成: {values.get('14a 任务清理')}")
    print(f"  14c 有新教训: {values.get('14c 有新教训')}")
    print(f"  14d 已写入 memory: {values.get('14d 已写入 memory')}")
    print("✓ 进化反思完整(reflection.md)")
    sys.exit(0)


if __name__ == "__main__":
    main()
