#!/usr/bin/env python3
"""extract_figures_v2.py — 提取 PDF 图示,按 Figure 编号命名,建图片-图注映射。

用法:
  python extract_figures_v2.py --pdf <PDF路径> --out <images目录>

写到 --out/:
  fig_NN.jpg            按 Figure 编号命名的图(JPEG, quality=95)
  fig_NN_MM.jpg         单图多图注的合并图
  figure_mapping.json   {figures: {N: {page,image_file,caption,...}}, skipped_logos}

匹配策略:双栏布局下用图片中心↔图注中心欧氏距离(x 权重高,优先图注在图下方);
过滤页眉/页脚小 logo。机械环节,参数化 per-article。
"""
import sys
import re
import json
from pathlib import Path
from collections import OrderedDict

sys.stdout.reconfigure(encoding="utf-8")

try:
    import fitz  # PyMuPDF
except ImportError as e:
    print(f"缺少依赖: {e}\n请 pip install PyMuPDF", file=sys.stderr)
    sys.exit(1)

FIGURE_RE = re.compile(r"^(Fig(?:ure)?\.?\s*(\d+)\s*[:.|–—\-])\s*(.*)", re.IGNORECASE | re.DOTALL)
TABLE_RE = re.compile(r"^(Table\s*(\d+)\s*[:.|–—\-])\s*(.*)", re.IGNORECASE | re.DOTALL)
# 注:数字后(允许空格)跟 `.`/`:`/`|`/`-`/`–`/`—`,排除正文 "Fig. 3 shows..." / "Table 5 shows..." 这类伪图注;
# 兼容 SPIE/Word 常用 "Figure 8 – caption" / "Table 4 – caption" 短横线与 en-dash / em-dash（v0.1.10/v0.1.12 修复）。
# `\s*` 兜 "Figure 1 | caption"(DeepMind/Google 白皮书风格,空格-竖线-空格,2025 AlphaEvolve 等用此格式);
# 点后 `\s*`(而非 `\s+`)兜 "Fig.1."/"Fig.5." 无空格图注(2022 CSTIC Sun FIN bowing 实测漏检)。

# 渲染参数:改用 page.get_pixmap(clip=rect) 渲染整块图区域(含矢量文字层),
# 而非 doc.extract_image(xref) 仅抽 raster XObject——后者会丢掉出版商叠在图上的
# 矢量文字(坐标轴/刻度/图例/(a)(b) 子图标号)。详见 CLAUDE.md 教训。
DPI = 200          # 渲染分辨率
MARGIN = 10        # 图 bbox 四周扩展点数（自 6→10 提升，防描边/斜体/角标切边）
CAP_GAP = 1.5      # 与图注间距(自 3→1.5 提升,防 fig_12 紧贴底轴 WL[nm] 被啃)
EDGE_PROBE_MAX = 12  # 像素级边缘墨水探测最大外扩点数（逢白缝即停）
EDGE_INK_THRESH = 235  # 低于此灰度视为内容像素


def _long_path(p) -> str:
    """Windows MAX_PATH(260)规避:先 resolve 成绝对路径,>240 字符加 \\\\?\\ 前缀。
    老论文 slug>80 时绝对路径可达 270+ 字符,exists()/普通 open 均失败。
    注意:必须先 resolve 再判长度——相对路径 224 字符可能对应绝对 273 字符。
    """
    s = str(p)
    if sys.platform == "win32":
        try:
            s = str(Path(s).resolve())
        except Exception:
            pass
        if len(s) > 240 and not s.startswith("\\\\?\\"):
            s = "\\\\?\\" + s
    return s


def _strip_has_ink(pix, side: str) -> bool:
    """检查 1px 外边是否仍压在内容墨水上（无 numpy 依赖，纯 PyMuPDF samples）。"""
    w, h, n = pix.width, pix.height, pix.n
    if w <= 0 or h <= 0 or n <= 0:
        return False
    buf = pix.samples
    if side in ("top", "bottom"):
        y = 0 if side == "top" else h - 1
        row_off = y * w * n
        step = max(1, w // 240)
        for x in range(0, w, step):
            i = row_off + x * n
            if min(buf[i], buf[i + 1], buf[i + 2]) < EDGE_INK_THRESH:
                return True
        return False
    x = 0 if side == "left" else w - 1
    step = max(1, h // 240)
    for y in range(0, h, step):
        i = (y * w + x) * n
        if min(buf[i], buf[i + 1], buf[i + 2]) < EDGE_INK_THRESH:
            return True
    return False


def _render_region(page, img_rect: fitz.Rect, output_path: Path,
                   page_rect: fitz.Rect, clamp_below: float = None,
                   clamp_above: float = 0.0) -> tuple[list[float], list[str]]:
    """渲染 img_rect 区域(含矢量文字层 + 像素级防切边外探)并保存为 JPEG。

    返回 (final_clip_bbox, edge_warnings)。
    """
    x0 = max(0.0, img_rect.x0 - MARGIN)
    y0 = max(float(clamp_above), img_rect.y0 - MARGIN)
    x1 = min(page_rect.width, img_rect.x1 + MARGIN)
    y1 = min(page_rect.height, img_rect.y1 + MARGIN)
    if clamp_below is not None:
        # 不切入图内容:图注间隙 < CAP_GAP 时贴齐图底,不为避图注切图(宁多勿少)
        y1 = min(y1, max(clamp_below - CAP_GAP, img_rect.y1))

    matrix = fitz.Matrix(DPI / 72, DPI / 72)

    # 像素级防切边：若左/右/顶边缘仍碰到墨水像素，则逐 2pt 外探至白缝或边界上限
    # （底边仅在未触及 clamp_below 图注线前外探，防止把图注吃进图）
    edge_warnings: list[str] = []
    max_bottom = (clamp_below - CAP_GAP) if clamp_below is not None else page_rect.height
    for side in ("left", "right", "top", "bottom"):
        grown = 0
        while grown < EDGE_PROBE_MAX:
            clip = fitz.Rect(x0, y0, x1, y1)
            pix = page.get_pixmap(matrix=matrix, clip=clip, alpha=False)
            if not _strip_has_ink(pix, side):
                break
            if side == "left":
                nx = max(0.0, x0 - 2.0)
                if nx == x0:
                    edge_warnings.append("left_at_page_edge")
                    break
                x0 = nx
            elif side == "right":
                nx = min(page_rect.width, x1 + 2.0)
                if nx == x1:
                    edge_warnings.append("right_at_page_edge")
                    break
                x1 = nx
            elif side == "top":
                ny = max(float(clamp_above), y0 - 2.0)
                if ny == y0:
                    edge_warnings.append("top_at_limit")
                    break
                y0 = ny
            else:
                ny = min(max_bottom, y1 + 2.0)
                if ny <= y1:
                    edge_warnings.append("bottom_at_caption_limit")
                    break
                y1 = ny
            grown += 2
        else:
            edge_warnings.append(f"{side}_still_ink_after_{EDGE_PROBE_MAX}pt")

    clip = fitz.Rect(x0, y0, x1, y1)
    page.get_pixmap(matrix=matrix, clip=clip, alpha=False).save(str(output_path), jpg_quality=95)
    return [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)], edge_warnings


def _collect_drawings(page) -> list:
    """页内矢量绘制 rect 列表,过滤噪声(极小路径 / 全宽细线 / 全高细线)。

    pgfplots 热力图、TikZ 流程图、ResNet 结构图等纯矢量图靠它检出——
    这些图无 raster XObject,get_image_rects 找不到,必须用 get_drawings。
    """
    pr = page.rect
    out = []
    for d in page.get_drawings():
        r = d.get("rect")
        if r is None:
            continue
        if r.width < 2 or r.height < 2:
            continue
        if r.width > pr.width * 0.85 and r.height < 3:
            continue
        if r.height > pr.height * 0.85 and r.width < 3:
            continue
        # 全页背景/边框(Chrome 打印的 PDF 每页有一个 [0,0,pagew,pageh] 底色矩形):
        # 单个覆盖 >85% 宽且 >85% 高的 drawing 必为页面背景,非图内容。若不排除,它会
        # 被每个图注的 band 匹配,把 content_rect 撑成整页顶部,进而污染矢量文字并入
        # (Fig4 实测区域被撑成 [88,0,276,391] 窄高条)。复杂矢量图(TikZ/ResNet)是
        # 许多小 drawing 的集合,不会被这条误伤。
        if r.width > pr.width * 0.85 and r.height > pr.height * 0.85:
            continue
        # 计入描边半宽（防粗边框/坐标轴线被紧 bbox 切掉一半）
        lw = float(d.get("width") or 0.0)
        pad = max(1.0, lw / 2.0 + 0.5) if lw > 0 else 0.0
        if pad > 0:
            r = fitz.Rect(r.x0 - pad, r.y0 - pad, r.x1 + pad, r.y1 + pad)
        out.append(fitz.Rect(r))
    return out


def _content_for_caption(cap_bbox, rasters, drawings, text_lines, page_rect, page_caps):
    """返回属于该图注的图区域(raster ∪ drawings ∪ 同侧邻近矢量文字)bbox,无匹配返回 None。

    匹配规则:取与"图注正上方 band([ceiling, cap_y0])"有重叠、且 x 与图注同列
    (或跨整页宽)的内容,求并集;y 夹到 band 内、x 在全宽 raster 时夹到图注列。
    同列天花板只认 x 重叠或跨整页宽的图注(避免双栏下另一列宽图注误当本列天花板)。

    矢量文字并入(2026-07-19 进化,双栏修订):坐标轴刻度/图例/(a)(b) 子图标号常落在
    raster bbox 外侧,旧版只并 raster+drawings、靠 MARGIN(6pt)兜底,超过 6pt 被切——
    "带轴图 y 轴刻度看不清"根因。并入判据:**与图在页面中线 W/2 同侧(挡双栏邻列正文;
    用中线而非栏缝检测——栏缝易被全宽行/窄缝误判)+ 与 raster 纵向重叠或在其正下方 18pt
    内(兜 x 轴刻度,挡同栏图上/下方正文) + 短行(≤25 字)**。
    """
    cb = fitz.Rect(cap_bbox)
    cap_y0 = cb.y0
    ceiling = 0
    for other in page_caps:
        ob = fitz.Rect(other["bbox"])
        if ob.y1 <= cap_y0 and ob.y1 > ceiling:
            ox = min(ob.x1, cb.x1) - max(ob.x0, cb.x0)
            full_page_cap = ob.width > page_rect.width * 0.6
            if ox > 0 or full_page_cap:
                ceiling = ob.y1

    def _overlaps(r):
        # 与 band 有重叠即可(不要求完全在 band 内——扫描页整页 raster / 略伸过图注的图都算)
        if r.y0 >= cap_y0 - 2 or r.y1 <= ceiling + 2:
            return False
        ox = min(r.x1, cb.x1) - max(r.x0, cb.x0)
        full_width = r.width > page_rect.width * 0.6
        return ox > 0 or full_width

    matched = [im["rect"] for im in rasters if _overlaps(im["rect"])]
    matched += [r for r in drawings if _overlaps(r)]
    if not matched:
        return None
    y0 = max(min(r.y0 for r in matched), ceiling)
    y1 = min(max(r.y1 for r in matched), cap_y0)
    x0 = min(r.x0 for r in matched)
    x1 = max(r.x1 for r in matched)
    # 整页 raster(扫描页)或跨栏图:x 夹到图注列,避免并集横跨两栏
    if x1 - x0 > page_rect.width * 0.8:
        x0 = max(0, cb.x0 - 30)
        x1 = min(page_rect.width, cb.x1 + 30)
    content_rect = fitz.Rect(x0, y0, x1, y1)  # 固定的图内容(raster+drawings)区域,作邻近判据
    result = fitz.Rect(content_rect)

    # 矢量文字并入(2026-07-19 进化,双栏修订):把"与图同侧 + 纵向紧贴图内容"的短文字行
    # (坐标轴刻度/图例/子图标号)并入区域,防止 y/x 轴刻度被 MARGIN 切掉。
    # 双栏防泄漏用"页面中线 W/2 同侧"判据(而非栏缝检测)——栏缝检测易被全宽行/窄缝
    # 误判(DTWAN p6 栏缝<12pt 漏检,导致 Fig5 把左列正文 x=38 也并进来);中线对平衡
    # 双栏永远有效:单列图的轴标必与其 raster 在中线同侧,邻列正文在异侧被挡。
    # 同栏图上方/下方正文不与 raster 纵向重叠(或仅在正下方 18pt 内= x 轴刻度)被挡。
    is_full_width = (content_rect.x1 - content_rect.x0) > page_rect.width * 0.7
    mid = page_rect.width / 2.0
    if not is_full_width:
        fig_side = 1 if ((content_rect.x0 + content_rect.x1) / 2.0) > mid else -1

    MAX_TEXT_LEN = 25   # 排除长行(正文段落/公式)
    VBELOW = 18         # 图正下方容 18pt,兜 x 轴刻度
    VABOVE = 14         # 图正上方容 14pt,兜子图标号 (a)(b) / 顶部刻度 / 图例
    for tl in text_lines:
        tb = fitz.Rect(tl["bbox"])
        # 排除图注及以下、天花板及以上(图注本身不应并入图)
        if tb.y0 >= cap_y0 - 2 or tb.y1 <= ceiling + 2:
            continue
        # 栏:非全宽图时,文字须与图在页面中线同一侧,挡双栏邻列正文
        if not is_full_width:
            tlxc = (tb.x0 + tb.x1) / 2.0
            tl_side = 1 if tlxc > mid else -1
            if tl_side != fig_side:
                continue
        # 纵向:与图内容重叠,或正下方 VBELOW 内 / 正上方 VABOVE 内(短标签,防切顶部标号)
        v_top = max(tb.y0, content_rect.y0 - VABOVE)
        v_bot = min(tb.y1, content_rect.y1 + VBELOW)
        if v_bot - v_top <= 0:
            continue
        # 若落在图上方,必须水平也在图范围附近(+16pt)且非句号结尾正文
        t_str = tl.get("text", "")
        if tb.y1 < content_rect.y0:
            hx_overlap = min(tb.x1, content_rect.x1 + 16) - max(tb.x0, content_rect.x0 - 16)
            if hx_overlap <= 0 or t_str.endswith("."):
                continue
        # 排除长行(正文段落/公式)
        if len(t_str) > MAX_TEXT_LEN:
            continue
        result = result | tb
    return result


def _extract_table_region(
    cap: dict,
    all_caps: list[dict],
    rasters: list[dict],
    drawings: list[fitz.Rect],
    page_rect: fitz.Rect,
    used_raster_xrefs: set[int],
) -> tuple[fitz.Rect | None, float, float]:
    """双向探测整表 bbox（优先无碰撞且含最多 raster/表格线框的一侧），返回 (rect, clamp_above, clamp_below)。

    遵守邻近 Figure/Table 图注作为硬围栏，绝不把别的图/表串进同一张表截图。
    """
    cb = fitz.Rect(cap["bbox"])

    # Compute hard vertical fences from all OTHER captions (Figure or Table) overlapping horizontally or full-width
    ceiling = 0.0
    floor = page_rect.height
    for other in all_caps:
        if other is cap:
            continue
        ob = fitz.Rect(other["bbox"])
        ox = min(ob.x1, cb.x1) - max(ob.x0, cb.x0)
        wide = ob.width > page_rect.width * 0.55 or cb.width > page_rect.width * 0.55
        if ox <= 0 and not wide:
            continue
        if ob.y1 <= cb.y0 + 1 and ob.y1 > ceiling:
            ceiling = ob.y1
        if ob.y0 >= cb.y1 - 1 and ob.y0 < floor:
            floor = ob.y0

    def _band_items(y_lo: float, y_hi: float) -> tuple[list[fitz.Rect], list[fitz.Rect]]:
        if y_hi - y_lo < 24:
            return [], []
        r_hits = [
            im["rect"]
            for im in rasters
            if im["xref"] not in used_raster_xrefs
            and im["rect"].y0 < y_hi - 1
            and im["rect"].y1 > y_lo + 1
            and (min(im["rect"].x1, cb.x1) - max(im["rect"].x0, cb.x0) > 0 or im["rect"].width > page_rect.width * 0.5 or cb.width > page_rect.width * 0.5)
        ]
        # Grid/border drawings inside band (exclude thin page-header rules near top/bottom)
        d_hits = [
            r
            for r in drawings
            if r.y0 >= y_lo - 2
            and r.y1 <= y_hi + 2
            and r.height >= 8
            and r.width >= 30
            and r.width <= page_rect.width * 0.92
            and r.height <= (y_hi - y_lo) + 4
        ]
        return r_hits, d_hits

    above_lo, above_hi = ceiling + CAP_GAP, cb.y0 - CAP_GAP
    below_lo, below_hi = cb.y1 + 0.5, floor - CAP_GAP

    ab_r, ab_d = _band_items(above_lo, above_hi)
    be_r, be_d = _band_items(below_lo, below_hi)

    def _score(r_hits: list[fitz.Rect], d_hits: list[fitz.Rect], cap_edge: float, is_below: bool) -> float:
        if not r_hits and len(d_hits) < 3:
            return 0.0
        rects = r_hits + d_hits
        nearest = (min(r.y0 for r in rects) - cap_edge) if is_below else (cap_edge - max(r.y1 for r in rects))
        proximity_bonus = max(0.0, 120.0 - max(0.0, nearest))
        return len(r_hits) * 100.0 + min(len(d_hits), 40) * 6.0 + proximity_bonus

    ab_score = _score(ab_r, ab_d, cb.y0, is_below=False)
    be_score = _score(be_r, be_d, cb.y1, is_below=True)
    if ab_score <= 0 and be_score <= 0:
        return None, 0.0, page_rect.height

    use_below = be_score >= ab_score
    chosen_r, chosen_d = (be_r, be_d) if use_below else (ab_r, ab_d)
    clamp_above = below_lo if use_below else above_lo
    clamp_below = below_hi if use_below else above_hi

    all_rects = chosen_r + chosen_d
    # Include the table header zone directly between caption and rasters when caption sits above the table
    x0 = min(r.x0 for r in all_rects)
    x1 = max(r.x1 for r in all_rects)
    y0 = min(r.y0 for r in all_rects)
    y1 = max(r.y1 for r in all_rects)
    if use_below and (y0 - cb.y1) <= 95:
        y0 = below_lo
    elif not use_below and (cb.y0 - y1) <= 50:
        y1 = above_hi

    # Also expand horizontally to table column borders from drawings near the same y-range
    table_borders = [
        r for r in drawings
        if r.y0 >= y0 - 8 and r.y1 <= y1 + 8 and r.width > 120 and r.width < page_rect.width * 0.92
    ]
    if table_borders:
        x0 = min(x0, min(r.x0 for r in table_borders))
        x1 = max(x1, max(r.x1 for r in table_borders))

    # Give slight breathing room on x0/x1 to include outer cell row-labels (e.g. "Original Chuck" / "DRAM")
    row_margin = 48.0 if chosen_r else 12.0
    x0 = max(18.0, min(x0, cb.x0) - (row_margin if x0 > 90 else 8.0))
    x1 = min(page_rect.width - 18.0, max(x1, cb.x1) + 14.0)
    y0 = max(clamp_above, y0)
    y1 = min(clamp_below, y1)
    if y1 - y0 < 20 or x1 - x0 < 40:
        return None, 0.0, page_rect.height
    return fitz.Rect(x0, y0, x1, y1), clamp_above, clamp_below


def extract(pdf_path: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(_long_path(pdf_path))
    figures = OrderedDict()
    tables = OrderedDict()
    skipped_logos = 0

    for page_num in range(doc.page_count):
        page = doc[page_num]

        # 图注与表注(强制数字后标点,排除正文 "Figure 3 shows..." / "Table 5 shows..." 伪注)
        captions = []
        table_captions = []
        for blk in page.get_text("dict")["blocks"]:
            if blk.get("type") != 0 or not blk.get("lines"):
                continue
            # 逐行检查：防止 PyMuPDF 把正文段落和紧接的 Table/Figure caption 粘进同一 block
            blk_lines = [
                ("".join(s["text"] for s in ln["spans"]).strip(), ln["bbox"])
                for ln in blk["lines"]
                if "".join(s["text"] for s in ln["spans"]).strip()
            ]
            if not blk_lines:
                continue
            t = " ".join(x[0] for x in blk_lines).strip()
            m_fig = FIGURE_RE.match(t)
            m_tbl = TABLE_RE.match(t) if not m_fig else None
            if m_fig:
                # 图注锚 y0 用 block 内首个非空行的 y0,不用 block y0（防前导空行啃底）
                anchor_y0 = blk_lines[0][1][1]
                captions.append(
                    {
                        "kind": "figure",
                        "num": int(m_fig.group(2)),
                        "caption": " ".join(m_fig.group(3).strip().split()),
                        "bbox": (blk["bbox"][0], anchor_y0, blk["bbox"][2], blk["bbox"][3]),
                        "text": t,
                    }
                )
            elif m_tbl:
                anchor_y0 = blk_lines[0][1][1]
                table_captions.append(
                    {
                        "kind": "table",
                        "num": int(m_tbl.group(2)),
                        "caption": " ".join(m_tbl.group(3).strip().split()),
                        "bbox": (blk["bbox"][0], anchor_y0, blk["bbox"][2], blk["bbox"][3]),
                        "text": t,
                    }
                )
            else:
                # Fallback: scan individual lines inside a merged block (e.g., prose + Table 3 caption on KLA p.10)
                for li, (lt, lb) in enumerate(blk_lines):
                    mf = FIGURE_RE.match(lt)
                    mt = TABLE_RE.match(lt) if not mf else None
                    if mf:
                        tail = " ".join(x[0] for x in blk_lines[li:min(len(blk_lines), li + 3)])
                        mfull = FIGURE_RE.match(tail) or mf
                        captions.append(
                            {
                                "kind": "figure",
                                "num": int(mfull.group(2)),
                                "caption": " ".join(mfull.group(3).strip().split()),
                                "bbox": (lb[0], lb[1], blk["bbox"][2], lb[3]),
                                "text": tail,
                            }
                        )
                    elif mt:
                        tail = " ".join(x[0] for x in blk_lines[li:min(len(blk_lines), li + 3)])
                        mfull = TABLE_RE.match(tail) or mt
                        table_captions.append(
                            {
                                "kind": "table",
                                "num": int(mfull.group(2)),
                                "caption": " ".join(mfull.group(3).strip().split()),
                                "bbox": (lb[0], lb[1], blk["bbox"][2], lb[3]),
                                "text": tail,
                            }
                        )
        captions.sort(key=lambda c: c["bbox"][1])
        table_captions.sort(key=lambda c: c["bbox"][1])
        all_caps = sorted(captions + table_captions, key=lambda c: c["bbox"][1])

        # 页内 raster(用 get_images 取尺寸,不再 extract_image 抽 raster 字节)
        page_images = []
        for img in page.get_images(full=True):
            xref = img[0]
            try:
                rects = page.get_image_rects(xref)
                rect = rects[0] if rects else fitz.Rect(0, 0, 1, 1)
            except Exception:
                rect = fitz.Rect(0, 0, 1, 1)
            page_images.append({"xref": xref, "rect": rect, "width": img[2], "height": img[3]})
        page_images.sort(key=lambda im: im["rect"].y0)

        # 过滤页眉/页脚小 logo(高度 <3% 且位于页面顶部/底部 10%)
        ph = page.rect.height
        content = []
        for im in page_images:
            yc = (im["rect"].y0 + im["rect"].y1) / 2
            is_top_or_bottom = yc < ph * 0.10 or yc > ph * 0.90
            if im["rect"].height / ph < 0.03 and is_top_or_bottom:
                skipped_logos += 1
                continue
            content.append(im)

        # 矢量绘制(纯矢量图与表格线框靠它检出)
        drawings = _collect_drawings(page)

        # 矢量文字行(坐标轴刻度/图例/子图标号——并入图区域防轴标被切,2026-07-19 进化)
        text_lines = []
        for b in page.get_text("dict").get("blocks", []):
            if b.get("type") != 0:
                continue
            for l in b.get("lines", []):
                txt = "".join(s.get("text", "") for s in l.get("spans", []))
                if txt.strip():
                    text_lines.append({"bbox": l["bbox"], "text": txt.strip()})

        # 逐图注求图区域(Pass 1: raster ∪ drawings ∪ 同侧邻近矢量文字)并渲染
        claimed_xrefs: set[int] = set()
        pending_missing: list[dict] = []
        for cap in captions:
            region = _content_for_caption(cap["bbox"], content, drawings, text_lines, page.rect, all_caps)
            if region is None:
                pending_missing.append(cap)
                continue
            # 认领 region 内所有相交 raster（防止多子图整图被误认为未认领碎片）
            rasters_in = [im for im in content if im["rect"].intersects(region)]
            for rim in rasters_in:
                claimed_xrefs.add(rim["xref"])
            raster_in = rasters_in[0] if rasters_in else None
            fname = f"fig_{cap['num']:02d}.jpg"
            cb = fitz.Rect(cap["bbox"])
            ceiling = 0.0
            for other in all_caps:
                ob = fitz.Rect(other["bbox"])
                if ob.y1 <= cb.y0 and ob.y1 > ceiling:
                    ox = min(ob.x1, cb.x1) - max(ob.x0, cb.x0)
                    if ox > 0 or ob.width > page.rect.width * 0.6:
                        ceiling = ob.y1
            clamp_above = ceiling + CAP_GAP if ceiling > 0 else 0.0
            source_bbox, edge_warnings = _render_region(
                page, region, out_dir / fname, page.rect, clamp_below=cap["bbox"][1], clamp_above=clamp_above
            )
            entry = {
                "page": page_num + 1,
                "image_file": fname,
                "caption": cap["caption"],
                "source_bbox": source_bbox,
            }
            if edge_warnings:
                entry["edge_warnings"] = edge_warnings
            if raster_in:
                entry["width"] = raster_in["width"]
                entry["height"] = raster_in["height"]
            else:
                entry["vector_only"] = True
            figures[cap["num"]] = entry
            tag = " [vector]" if not raster_in else ""
            warn_tag = f" [edge:{','.join(edge_warnings)}]" if edge_warnings else ""
            print(f"Figure {cap['num']:2d} (p.{page_num+1:2d}): {fname}{tag}{warn_tag}")

        # 整表截图提取（Table 1..N → tbl_NN.jpg，先于 Figure Pass 2 避免 table 内嵌图被误当孤图）
        for tcap in table_captions:
            t_region, t_above, t_below = _extract_table_region(
                tcap, all_caps, content, drawings, page.rect, claimed_xrefs
            )
            if t_region is None:
                print(f"Table  {tcap['num']:2d} (p.{page_num+1:2d}): [未检测到表体,跳过]", file=sys.stderr)
                continue
            for rim in content:
                if rim["rect"].intersects(t_region):
                    claimed_xrefs.add(rim["xref"])
            fname = f"tbl_{tcap['num']:02d}.jpg"
            source_bbox, edge_warnings = _render_region(
                page, t_region, out_dir / fname, page.rect, clamp_below=t_below, clamp_above=t_above
            )
            tentry = {
                "page": page_num + 1,
                "image_file": fname,
                "caption": tcap["caption"],
                "source_bbox": source_bbox,
                "kind": "table",
            }
            if edge_warnings:
                tentry["edge_warnings"] = edge_warnings
            tables[tcap["num"]] = tentry
            warn_tag = f" [edge:{','.join(edge_warnings)}]" if edge_warnings else ""
            print(f"Table  {tcap['num']:2d} (p.{page_num+1:2d}): {fname}{warn_tag}")

        # Pass 2 兜底（IEEE 双栏/跨栏图注与图异栏排版）:
        # 仅对 Pass 1 未匹配的同页图注，按欧氏中心距离认领本页尚未被占用的有效 raster
        unclaimed = [
            im for im in content
            if im["xref"] not in claimed_xrefs and im["rect"].width >= 40 and im["rect"].height >= 40
        ]
        for cap in pending_missing:
            if unclaimed:
                cb = fitz.Rect(cap["bbox"])
                cxc, cyc = (cb.x0 + cb.x1) / 2.0, (cb.y0 + cb.y1) / 2.0
                best = min(
                    unclaimed,
                    key=lambda im: ((im["rect"].x0 + im["rect"].x1) / 2.0 - cxc) ** 2
                    + ((im["rect"].y0 + im["rect"].y1) / 2.0 - cyc) ** 2,
                )
                unclaimed.remove(best)
                claimed_xrefs.add(best["xref"])
                fname = f"fig_{cap['num']:02d}.jpg"
                source_bbox, edge_warnings = _render_region(page, best["rect"], out_dir / fname, page.rect)
                entry = {
                    "page": page_num + 1,
                    "image_file": fname,
                    "caption": cap["caption"],
                    "source_bbox": source_bbox,
                    "width": best["width"],
                    "height": best["height"],
                    "matched_by": "unclaimed_same_page_fallback",
                }
                if edge_warnings:
                    entry["edge_warnings"] = edge_warnings
                figures[cap["num"]] = entry
                warn_tag = f" [edge:{','.join(edge_warnings)}]" if edge_warnings else ""
                print(f"Figure {cap['num']:2d} (p.{page_num+1:2d}): {fname} [unclaimed-fallback]{warn_tag}")
            else:
                # 本页确实没有任何未认领图像 → 记缺口,由 verify_figures.py 闸门阻断
                figures[cap["num"]] = {
                    "page": page_num + 1,
                    "image_file": None,
                    "caption": cap["caption"],
                    "missing": True,
                }
                print(f"Figure {cap['num']:2d} (p.{page_num+1:2d}): [无图内容,留待闸门]", file=sys.stderr)

    doc.close()

    # Fallback：如果按 caption 匹配未提取到任何图，直接按页面/y 坐标输出所有内嵌图片
    if not figures:
        print("[warn] 按图注匹配未提取到任何图，启用 fallback 全量提取", file=sys.stderr)
        doc = fitz.open(_long_path(pdf_path))
        for page_num in range(doc.page_count):
            page = doc[page_num]
            image_list = page.get_images(full=True)
            page_images = []
            for idx, img in enumerate(image_list, start=1):
                xref = img[0]
                try:
                    rects = page.get_image_rects(xref)
                    rect = rects[0] if rects else fitz.Rect(0, 0, 1, 1)
                except Exception:
                    rect = fitz.Rect(0, 0, 1, 1)
                try:
                    base = doc.extract_image(xref)
                except Exception:
                    continue
                if not base:
                    continue
                page_images.append({
                    "xref": xref,
                    "rect": rect,
                    "ext": base["ext"],
                    "image_data": base["image"],
                })
            page_images.sort(key=lambda im: im["rect"].y0)
            for i, im in enumerate(page_images, start=1):
                fname = f"fig_{page_num+1:02d}_{i:02d}.jpg"
                _render_region(page, im["rect"], out_dir / fname, page.rect)
                figures[f"p{page_num+1}_{i}"] = {
                    "page": page_num + 1,
                    "image_file": fname,
                    "caption": "",
                    "fallback": True,
                }
                print(f"Fallback (p.{page_num+1:2d}): {fname}")
        doc.close()

    mapping = {
        "figures": {str(k): v for k, v in figures.items()},
        "tables": {str(k): v for k, v in tables.items()},
        "skipped_logos": skipped_logos,
    }
    (out_dir / "figure_mapping.json").write_text(
        json.dumps(mapping, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"\n[ok] 提取 {len(figures)} 张图 + {len(tables)} 张表,过滤 {skipped_logos} 个 logo → {out_dir}/figure_mapping.json")
    return figures


def main():
    import argparse

    ap = argparse.ArgumentParser(description="提取 PDF 图示并建图注映射")
    ap.add_argument("--pdf", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path, help="images 输出目录")
    args = ap.parse_args()
    if not args.pdf.exists():
        # 中文工作目录下 pathlib.exists 可能因 os.getcwd 编码损坏而误判,或路径超 Windows MAX_PATH 260
        # 用 fitz.open 二次验证(含 \\?\ 长路径前缀)
        try:
            import fitz
            fitz.open(_long_path(args.pdf)).close()
        except Exception:
            print(f"PDF 不存在或无法打开: {args.pdf}", file=sys.stderr)
            sys.exit(1)
    extract(args.pdf, args.out)


if __name__ == "__main__":
    main()
