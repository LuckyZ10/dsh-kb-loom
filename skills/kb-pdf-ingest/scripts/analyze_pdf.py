#!/usr/bin/env python3
"""analyze_pdf.py — 解析 PDF:元信息 + 页面高清图 + 全文(含角标)。

用法:
  python analyze_pdf.py --pdf <PDF路径> --out <work目录> [--no-images] [--no-text]

写到 --out 目录:
  pdf_info.json          元信息(页数、metadata、各页尺寸)
  extracted_text.txt     PyMuPDF 全文(带 --- Page N --- 分页,保留角标)
  extracted_text_plumber.txt  pdfplumber 文本(更精确,作对照)
  pages/page_NN.png      每页 2x 高清图

机械环节,参数化 per-article;不做推理。
"""
import sys
import json
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

try:
    import fitz  # PyMuPDF
    import pdfplumber
except ImportError as e:
    print(f"缺少依赖: {e}\n请 pip install PyMuPDF pdfplumber Pillow", file=sys.stderr)
    sys.exit(1)


def analyze_pdf(pdf_path: Path) -> dict:
    doc = fitz.open(str(pdf_path))
    info = {
        "page_count": doc.page_count,
        "metadata": {k: str(v) for k, v in doc.metadata.items() if v},
        "pages": [],
    }
    for i in range(doc.page_count):
        page = doc[i]
        info["pages"].append(
            {"page": i + 1, "width": page.rect.width, "height": page.rect.height}
        )
    doc.close()
    return info


def export_pages(pdf_path: Path, pages_dir: Path):
    pages_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(str(pdf_path))
    mat = fitz.Matrix(2, 2)  # 2x 高清
    for i in range(doc.page_count):
        pix = doc[i].get_pixmap(matrix=mat)
        pix.save(str(pages_dir / f"page_{i + 1:02d}.png"))
    doc.close()


def extract_text_fitz(pdf_path: Path) -> str:
    doc = fitz.open(str(pdf_path))
    parts = []
    for i in range(doc.page_count):
        parts.append(f"--- Page {i + 1} ---\n{doc[i].get_text()}")
    doc.close()
    return "\n\n".join(parts)


def extract_text_plumber(pdf_path: Path) -> str:
    parts = []
    with pdfplumber.open(str(pdf_path)) as pdf:
        for i, page in enumerate(pdf.pages):
            t = page.extract_text()
            if t:
                parts.append(f"--- Page {i + 1} ---\n{t}")
    return "\n\n".join(parts)


def main():
    import argparse

    ap = argparse.ArgumentParser(description="解析 PDF:元信息+页面图+全文")
    ap.add_argument("--pdf", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path, help="work 目录")
    ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--no-text", action="store_true")
    args = ap.parse_args()

    if not args.pdf.exists():
        print(f"PDF 不存在: {args.pdf}", file=sys.stderr)
        sys.exit(1)
    args.out.mkdir(parents=True, exist_ok=True)

    info = analyze_pdf(args.pdf)
    (args.out / "pdf_info.json").write_text(
        json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[ok] pdf_info.json  页数={info['page_count']}  title={info['metadata'].get('title','')!r}")

    if not args.no_images:
        export_pages(args.pdf, args.out / "pages")
        print(f"[ok] pages/  {info['page_count']} 页 PNG")

    if not args.no_text:
        txt = extract_text_fitz(args.pdf)
        (args.out / "extracted_text.txt").write_text(txt, encoding="utf-8")
        print(f"[ok] extracted_text.txt  {len(txt)} chars")
        try:
            ptxt = extract_text_plumber(args.pdf)
            (args.out / "extracted_text_plumber.txt").write_text(ptxt, encoding="utf-8")
            print(f"[ok] extracted_text_plumber.txt  {len(ptxt)} chars")
        except Exception as e:
            print(f"[warn] pdfplumber 提取失败(可忽略): {e}", file=sys.stderr)


if __name__ == "__main__":
    main()
