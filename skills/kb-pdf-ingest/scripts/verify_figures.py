#!/usr/bin/env python3
"""verify_figures.py — 图完整性闸门(Step 4b)。

跑在 extract_figures_v2.py(Step 4)之后、多模态读图(Step 6)之前。
独立从 PDF 重新枚举图注,断言每张图都被正确提取——不信任 extract 的输出。

三类失效模式(均会被本闸门阻断):
  ① raster + 矢量文字层 → 由 extract 渲染整块区域覆盖(文字进图)
  ② 纯矢量图(无 raster) → 由 extract 经 get_drawings 检出并渲染
  ③ 1 raster + 多图注错误合并 → 由 extract 逐图注认领各自区域

断言(每个图注 Fig N):
  1. mapped    — figure_mapping 有 N 且 image_file 非空
  2. file_ok   — 输出文件存在且 >2KB(非空渲染)
  3. coverage  — PDF 图注上方有图内容(raster/drawings)时,N 必须已映射且文件有效
  4. no_flag   — 条目不得带 extract 留下的 missing 标记

退出码:0=通过可进入 Step 6,1=阻断。本脚本不修改任何文件。

用法:
  python verify_figures.py --pdf <PDF> --images <figure_mapping.json> --work <work目录>
"""
import sys
import re
import json
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

try:
    import fitz  # PyMuPDF
except ImportError as e:
    print(f"缺少依赖: {e}\n请 pip install PyMuPDF", file=sys.stderr)
    sys.exit(1)

FIGURE_RE = re.compile(r"^(Fig(?:ure)?\.?\s*(\d+)\s*[.:|])\s*(.*)", re.IGNORECASE | re.DOTALL)  # 点后 \s* 兜 "Fig.1." 无空格图注
MIN_FILE_BYTES = 2048


def _long_path(p) -> str:
    """Windows MAX_PATH(260)规避:先 resolve 成绝对路径,>240 字符加 \\\\?\\ 前缀。"""
    s = str(p)
    if sys.platform == "win32":
        try:
            s = str(Path(s).resolve())
        except Exception:
            pass
        if len(s) > 240 and not s.startswith("\\\\?\\"):
            s = "\\\\?\\" + s
    return s


def _file_readable(path: Path) -> bool:
    """中文工作目录下 pathlib.exists 可能误判,用 open() 二次验证。"""
    if path.exists():
        return True
    try:
        open(path, "rb").close()
        return True
    except OSError:
        return False


def load_mapping(p: Path) -> dict:
    """读 figure_mapping.json,int(k) 强转键;缺失返回 {}。

    非整型键(如 fallback 路径产生的 "p2_1")原样保留——闸门按 PDF 图注 Fig N
    (整型)查覆盖,fallback 键不对应任何图注,自动忽略,不应当 ValueError 崩溃。
    """
    if not p or not _file_readable(p):
        return {}
    out = {}
    for k, v in json.loads(p.read_text(encoding="utf-8")).get("figures", {}).items():
        try:
            out[int(k)] = v
        except (ValueError, TypeError):
            out[k] = v
    return out


def _pdf_figure_caps(pdf_path: Path) -> list:
    """独立枚举 PDF 全部图注,逐个判断其上方有无图内容(raster/drawings)。

    返回 [{num, page, cap_bbox, has_raster, has_drawings}, ...]。
    内容检测复用 extract 的 x-重叠/全宽规则,保持一致。
    """
    doc = fitz.open(_long_path(pdf_path))
    out = []
    for pno in range(doc.page_count):
        page = doc[pno]
        pr = page.rect
        caps = []
        for block in page.get_text("blocks"):
            if len(block) >= 7 and isinstance(block[4], str):
                m = FIGURE_RE.match(block[4].strip())
                if m:
                    caps.append(
                        {"num": int(m.group(2)), "page": pno + 1, "bbox": fitz.Rect(block[:4])}
                    )
        caps.sort(key=lambda c: c["bbox"].y0)

        rasters = []
        for img in page.get_images(full=True):
            for r in page.get_image_rects(img[0]):
                rasters.append(fitz.Rect(r))
        drawings = [
            fitz.Rect(d["rect"])
            for d in page.get_drawings()
            if d.get("rect") and d["rect"].width >= 2 and d["rect"].height >= 2
        ]

        for cap in caps:
            cb = cap["bbox"]
            # 同列天花板:只认 x 重叠 或 跨整页宽的图注(避免双栏另一列宽图注误当本列天花板)
            same_col_ceilings = [o["bbox"].y1 for o in caps
                                 if o["bbox"].y1 <= cb.y0 and
                                 (min(o["bbox"].x1, cb.x1) - max(o["bbox"].x0, cb.x0) > 0
                                  or o["bbox"].width > pr.width * 0.6)]
            ceiling = max(same_col_ceilings, default=0)

            def _belongs(r, cb=cb, ceiling=ceiling):
                # 与 band 有重叠即可(扫描页整页 raster / 略伸过图注都算)
                if r.y0 >= cb.y0 - 2 or r.y1 <= ceiling + 2:
                    return False
                ox = min(r.x1, cb.x1) - max(r.x0, cb.x0)
                full_width = r.width > pr.width * 0.6
                return ox > 0 or full_width
                return ox > 0 or full_width

            cap["has_raster"] = any(_belongs(r) for r in rasters)
            cap["has_drawings"] = any(_belongs(r) for r in drawings)
            out.append(cap)
    doc.close()
    return out


def main():
    import argparse

    ap = argparse.ArgumentParser(description="图完整性闸门:验证 figure_extraction 覆盖了 PDF 全部图")
    ap.add_argument("--pdf", required=True, type=Path)
    ap.add_argument("--images", required=True, type=Path, help="figure_mapping.json 路径")
    ap.add_argument("--work", required=True, type=Path, help="articles/<slug>/work/ 目录(写报告)")
    args = ap.parse_args()

    # 中文路径兜底
    if not args.pdf.exists():
        try:
            fitz.open(_long_path(args.pdf)).close()
        except Exception:
            print(f"✗ 阻断: PDF 不存在或无法打开: {args.pdf}", file=sys.stderr)
            sys.exit(1)

    images_dir = args.images.parent if args.images.name == "figure_mapping.json" else args.images
    mapping = load_mapping(args.images)
    caps = _pdf_figure_caps(args.pdf)

    print(f"=== 图完整性闸门: {args.pdf.name} ===")
    problems = []
    rows = []
    for cap in caps:
        n = cap["num"]
        entry = mapping.get(n)
        kind = "raster" if cap["has_raster"] else ("vector" if cap["has_drawings"] else "none")
        issues = []

        if not entry or not entry.get("image_file"):
            issues.append("figure_mapping 无输出文件")
        else:
            img_path = images_dir / entry["image_file"]
            if not _file_readable(img_path):
                issues.append(f"输出文件不存在: {entry['image_file']}")
            else:
                size = img_path.stat().st_size
                if size < MIN_FILE_BYTES:
                    issues.append(f"输出文件过小(<{MIN_FILE_BYTES}B,疑空): {entry['image_file']} {size}B")
                size_str = f"{size}B"
            if entry.get("missing"):
                issues.append("extract 标记 missing(图注上方未检出图内容)")

        # PDF 侧有图内容却未映射 → 关键缺口(原 Fig 2 类静默跳过)
        if (cap["has_raster"] or cap["has_drawings"]) and not entry:
            issues.append(f"PDF 有{kind}图内容但映射未覆盖")

        status = "OK" if not issues else "✗"
        if issues:
            problems.append(f"Figure {n} (p.{cap['page']}): {'; '.join(issues)}")
        rows.append((n, cap["page"], kind, entry.get("image_file") if entry else "-",
                     status, issues))
        detail = f"{size_str}" if (entry and entry.get("image_file") and not issues) else ""
        fn = entry.get("image_file") if entry else "-"
        print(f"  Figure {n:2d} (p.{cap['page']}): {kind:7s} {fn or '-':16s} {detail} {status}")

    # 写报告
    args.work.mkdir(parents=True, exist_ok=True)
    report = args.work / "figure_gate_report.md"
    lines = [f"# 图完整性闸门报告 — {args.pdf.name}", "",
             f"- PDF 图注数: {len(caps)}", f"- 映射图数: {len(mapping)}", ""]
    if problems:
        lines.append("## ✗ 阻断(缺口)")
        for p in problems:
            lines.append(f"- {p}")
    else:
        lines.append("## ✓ 全部通过")
    lines += ["", "| Fig | 页 | 类型 | 输出文件 | 状态 |", "|---|---|---|---|---|"]
    for n, pg, kind, fn, status, issues in rows:
        lines.append(f"| {n} | {pg} | {kind} | {fn} | {status} {('; '.join(issues)) if issues else ''} |")
    report.write_text("\n".join(lines), encoding="utf-8")

    print()
    if problems:
        print(f"✗ 阻断: 图完整性未通过 ({len(problems)} 个缺口)", file=sys.stderr)
        for p in problems:
            print(f"  - {p}", file=sys.stderr)
        print("回步骤 4 检查 extract_figures_v2.py 输出后再验。", file=sys.stderr)
        sys.exit(1)
    print(f"✓ 图完整性通过 ({len(caps)} 张图全覆盖) → 报告 {report}")
    sys.exit(0)


if __name__ == "__main__":
    main()
