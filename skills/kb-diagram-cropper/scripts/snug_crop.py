# -*- coding: utf-8 -*-
"""snug_crop.py — 像素级收敛裁图:测每条边白边 → 调到目标 margin → 1-2 轮收敛。

用法:python .claude/skills/diagram-cropper/scripts/snug_crop.py --page pNNN.png \
        --bbox L,T,R,B(%) --output figX.Y.png [--target 1.2] [--rounds 2] \
        [--cap-bottom B%(图注顶,防向下扩进图注)] [--cap-top T%(图上限)]

原理:kilo/几何 bbox 系统性偏紧(切边)或偏松(多白),像素分析直接量出图实际边界,
把四边调到统一的窄白边 margin(target% of page)。比固定 pad 精确,不依赖 kilo 自检。
"宁多勿少"——target 给到 1.2% 既能修切边、又不留大多白。

移植自 2.Book-close-reading 项目,新增 --cap-bottom/--cap-top 以适应论文图(图下紧接图注,
否则 snug 会把图注当内容向下扩)。
"""
import argparse, sys
from pathlib import Path
try:
    from PIL import Image
    import numpy as np
except ImportError:
    print("ERROR: 需要 Pillow + numpy(pip install numpy)", file=sys.stderr); sys.exit(1)


def margins(arr, thresh=235, frac=0.01):
    """返回 (top, bottom, left, right) 各边到首个内容行的像素距离;全空白返回 None。"""
    h, w = arr.shape[:2]
    nw = np.any(arr[:, :, :3] < thresh, axis=2) if arr.ndim == 3 else arr < thresh
    row, col = nw.sum(axis=1), nw.sum(axis=0)
    rt, ct = max(1, int(frac * w)), max(1, int(frac * h))
    rows = [i for i in range(h) if row[i] > rt]
    cols = [j for j in range(w) if col[j] > ct]
    if not rows or not cols:
        return None
    return rows[0], h - 1 - rows[-1], cols[0], w - 1 - cols[-1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--page", required=True)
    ap.add_argument("--bbox", required=True, help="L,T,R,B 当前百分比")
    ap.add_argument("--output", required=True)
    ap.add_argument("--target", type=float, default=1.2, help="目标白边 margin(页面百分比)")
    ap.add_argument("--rounds", type=int, default=2)
    ap.add_argument("--thresh", type=int, default=235)
    ap.add_argument("--cap-bottom", type=float, default=100.0, help="B 不得越过(图注顶,页面百分比)")
    ap.add_argument("--cap-top", type=float, default=0.0, help="T 不得越过(图上限,页面百分比)")
    args = ap.parse_args()

    page = Image.open(args.page).convert("RGB")
    arr = np.array(page)
    PH, PW = arr.shape[:2]
    L, T, R, B = map(float, args.bbox.split(","))

    for r in range(args.rounds):
        Lpx, Rpx = int(L / 100 * PW), int(R / 100 * PW)
        Tpx, Bpx = int(T / 100 * PH), int(B / 100 * PH)
        m = margins(arr[Tpx:Bpx, Lpx:Rpx], args.thresh)
        if m is None:
            print(f"round {r}: 空白裁剪,保留 bbox {L:.1f},{T:.1f},{R:.1f},{B:.1f}")
            break
        mt, mb, ml, mr = m
        tv, th = args.target / 100 * PH, args.target / 100 * PW
        nT = max(args.cap_top, Tpx + mt - tv)
        nB = min(args.cap_bottom / 100 * PH, Bpx - mb + tv)
        nL = max(0, Lpx + ml - th)
        nR = min(PW, Rpx - mr + th)
        if nB - nT < 10:
            nB = min(args.cap_bottom / 100 * PH, nT + 10)
        if nR - nL < 10:
            nR = min(PW, nL + 10)
        nL, nT, nR, nB = nL / PW * 100, nT / PH * 100, nR / PW * 100, nB / PH * 100
        conv = (abs(mt - tv) < tv and abs(mb - tv) < tv and abs(ml - th) < th and abs(mr - th) < th)
        print(f"round {r}: 白边(px) t{mt:.0f} b{mb:.0f} l{ml:.0f} r{mr:.0f} | 目标 v{tv:.0f} h{th:.0f} | "
              f"{L:.1f},{T:.1f},{R:.1f},{B:.1f} -> {nL:.1f},{nT:.1f},{nR:.1f},{nB:.1f}" + ("  收敛" if conv else ""))
        L, T, R, B = nL, nT, nR, nB
        if conv:
            break

    Lpx, Rpx = int(L / 100 * PW), int(R / 100 * PW)
    Tpx, Bpx = int(T / 100 * PH), int(B / 100 * PH)
    page.crop((Lpx, Tpx, Rpx, Bpx)).save(args.output)
    print(f"snug -> {args.output} (final bbox {L:.1f},{T:.1f},{R:.1f},{B:.1f})")


if __name__ == "__main__":
    main()
