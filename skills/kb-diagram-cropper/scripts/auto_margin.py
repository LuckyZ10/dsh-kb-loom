# -*- coding: utf-8 -*-
"""auto_margin.py — 给裁图四边自动补留白（book-read crop-qa）：修 margin_check 报的「贴边/切边」。

margin_check 抓「内容贴边」（疑似 clip），本工具修它：对每条边，在【源页】上向外探，
① 先吞回被切掉的图内容（如 y 轴标签、半个字）；② 再补 target% 留白（呼吸感）；
③ 但绝不越过相邻正文/图注——只用图与文字之间的白缝，留 20% 缝不做满，不碰文字。

与 snug_crop 的根本区别：snug【全局】外扩/收紧（密集页回归——项目 4 2026-07-22 实测过扩进正文
而弃用）；本工具【逐边】、【只在白缝里补】、【bounded by text】——补不进就停（贴文字的边本就无法
补，接受紧）。本工厂以 auto_margin 取代 snug 为首选修复（snug 降为兜底，2026-07-27）。

算法（以 LEFT 边为例，bbox 起点 L%，图行范围 [T,B] 内缩 5%）：
  1. 在 [L-recover, L+1] 窗口逐列算墨水占比 → content_left = 最左有内容的列（吞回切掉的标签）
  2. 从 content_left 向左数连续白列直到撞墨（= 文字）或窗口/页边 → free = 白缝宽度
  3. margin = min(target, free*0.8)   # 要 target%，但至多用白缝的 80%，留缝不碰字
  4. new_L = content_left - margin
  RIGHT/TOP/BOTTOM 对称；TOP/BOTTOM 跳过 phase1（紧邻图注/正文，recover 会桥接进图注）。

来源：姊妹项目 4（硅基）diagram-cropper；本工厂 2026-07-27 移植。_walk_recover_then_margin 为纯函数。

用法：
  PYTHONUTF8=1 python .claude/skills/book-read/scripts/auto_margin.py --page <源页> --bbox L,T,R,B --target 1.3 [--recover 4] [--output figX.Y.png]
"""
import argparse

try:
    from PIL import Image
    import numpy as np
except ImportError:
    raise SystemExit("ERROR: 需要 Pillow + numpy")


def _load_rgb(path):
    """RGBA-safe 读图：RGBA → composite 到白底 → RGB（防透明像素被当黑）。RGB/其余直接转。

    本工厂源页 pages/pNNN.png 多为 RGB（PyMuPDF 渲染），但裁图 figX.Y.png 经 grid_cropper
    可能是 RGBA；裁图落盘前统一走 RGB（白底）避免暗背。"""
    img = Image.open(path)
    if img.mode == "RGBA":
        bg = Image.new("RGB", img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        return bg
    return img.convert("RGB")


def _walk_recover_then_margin(get_strip, start, direction, limit, target_px, gap_min_px, eps, do_recover=True):
    """纯函数：从 start 沿 direction(±1) 走，先【连续】吞回图内容（桥接 <gap_min 的小缝），
    再在白缝里补 margin。撞到真白缝(>gap_min)/文字/边界即停。返回新坐标(px)。

    do_recover=False 时跳过 phase1（用于 top/bottom：上下紧邻图注/正文，recover 会桥接进图注），
    只在现有白缝里补 margin——安全不漏图注。get_strip(px)->float 为某列/行的墨水占比。
    """
    x = start + direction
    last_content = start
    if do_recover:
        cur_gap = 0
        while 0 <= x < limit and abs(x - start) <= target_px * 4 + gap_min_px:
            v = get_strip(x)
            if v > eps:
                last_content = x
                cur_gap = 0
            else:
                cur_gap += 1
                if cur_gap > gap_min_px:
                    break  # 真·白缝 = 图-文边界，停（不跳过去吞文字/图注）
            x += direction
    content_edge = last_content
    free = 0
    x = content_edge + direction
    while 0 <= x < limit and abs(x - content_edge) <= target_px * 4:
        if get_strip(x) <= eps:
            free += 1
            x += direction
        else:
            break  # 撞文字，停
    margin_px = min(target_px, int(free * 0.8))
    return content_edge + direction * margin_px


def _extend(arr, W, H, lo, hi, axis_is_row, start_px, direction, target, recover, eps, ink, do_recover=True):
    """通用逐边扩展。axis_is_row=True 时 lo/hi 是列范围（探顶/底，沿行走）；False 时是行范围（探左/右，沿列走）。
    do_recover=False 跳过 phase1（顶/底紧邻图注/正文，recover 会桥接进图注）。"""
    inset = int(0.05 * (hi - lo)); lo += inset; hi -= inset
    rec_px = int(recover / 100 * (H if axis_is_row else W))
    gap_min_px = max(2, int(0.6 / 100 * (H if axis_is_row else W)))
    target_px = int(target / 100 * (H if axis_is_row else W))
    if axis_is_row:
        strip = lambda p: float((arr[max(0, p):p + 1, lo:hi] < ink).mean()) if 0 <= p < H else 1.0
        limit = H + rec_px
    else:
        strip = lambda p: float((arr[lo:hi, max(0, p):p + 1] < ink).mean()) if 0 <= p < W else 1.0
        limit = W + rec_px
    return _walk_recover_then_margin(strip, start_px, direction, limit, target_px, gap_min_px, eps, do_recover)


def extend_left(arr, W, H, L, T, B, target, recover, eps, ink):
    r0, r1 = int(T / 100 * H), int(B / 100 * H)
    new = _extend(arr, W, H, r0, r1, axis_is_row=False, start_px=int(L / 100 * W),
                  direction=-1, target=target, recover=recover, eps=eps, ink=ink)
    return max(0.0, new / W * 100)


def extend_right(arr, W, H, R, T, B, target, recover, eps, ink):
    r0, r1 = int(T / 100 * H), int(B / 100 * H)
    new = _extend(arr, W, H, r0, r1, axis_is_row=False, start_px=int(R / 100 * W),
                  direction=+1, target=target, recover=recover, eps=eps, ink=ink)
    return min(100.0, new / W * 100)


def extend_top(arr, W, H, L, T, R, target, recover, eps, ink):
    c0, c1 = int(L / 100 * W), int(R / 100 * W)
    new = _extend(arr, W, H, c0, c1, axis_is_row=True, start_px=int(T / 100 * H),
                  direction=-1, target=target, recover=recover, eps=eps, ink=ink, do_recover=False)
    return max(0.0, new / H * 100)


def extend_bottom(arr, W, H, L, R, B, target, recover, eps, ink):
    c0, c1 = int(L / 100 * W), int(R / 100 * W)
    new = _extend(arr, W, H, c0, c1, axis_is_row=True, start_px=int(B / 100 * H),
                  direction=+1, target=target, recover=recover, eps=eps, ink=ink, do_recover=False)
    return min(100.0, new / H * 100)


def main():
    ap = argparse.ArgumentParser(description="给裁图四边自动补留白（修贴边/切边）")
    ap.add_argument("--page", required=True)
    ap.add_argument("--bbox", required=True, help="起点 bbox L,T,R,B（百分比，kilo 内容 bbox）")
    ap.add_argument("--target", type=float, default=1.3, help="目标留白百分比（默认1.3）")
    ap.add_argument("--recover", type=float, default=4.0, help="向外探/吞回的最大百分比（默认4）")
    ap.add_argument("--eps", type=float, default=0.004)
    ap.add_argument("--ink", type=int, default=200)
    ap.add_argument("--output", help="给则按新 bbox 裁图落盘")
    args = ap.parse_args()

    im = _load_rgb(args.page)               # RGBA-safe（白底）
    arr = np.asarray(im.convert("L"))
    H, W = arr.shape
    L, T, R, B = map(float, args.bbox.split(","))
    nL = extend_left(arr, W, H, L, T, B, args.target, args.recover, args.eps, args.ink)
    nR = extend_right(arr, W, H, R, T, B, args.target, args.recover, args.eps, args.ink)
    nT = extend_top(arr, W, H, L, T, R, args.target, args.recover, args.eps, args.ink)
    nB = extend_bottom(arr, W, H, nL, nR, B, args.target, args.recover, args.eps, args.ink)
    print(f"auto_margin -> bbox: {nL:.1f},{nT:.1f},{nR:.1f},{nB:.1f}  "
          f"(Δ L{nL - L:+.1f} R{nR - R:+.1f} T{nT - T:+.1f} B{nB - B:+.1f})")
    if args.output:
        im.crop((int(nL / 100 * W), int(nT / 100 * H), int(nR / 100 * W), int(nB / 100 * H))).save(args.output)
        print(f"  cropped -> {args.output}")


if __name__ == "__main__":
    main()
