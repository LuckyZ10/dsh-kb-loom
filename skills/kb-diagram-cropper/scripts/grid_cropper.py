#!/usr/bin/env python3
"""
Grid-based diagram cropping tool.
Generates a grid overlay on the source image to help identify
the bounding box of the target diagram, then crops precisely.

Usage:
    python grid_cropper.py <input_image> --left L --right R --top T --bottom B [--output OUT]

    Coordinates are percentages (0-100).

Example:
    # Step 1: Generate grid overlay for visual inspection
    python grid_cropper.py photo.jpg --grid-only --output grid.jpg

    # Step 2: Crop with estimated bounds (will show preview)
    python grid_cropper.py photo.jpg --left 17.5 --right 44.8 --top 20 --bottom 37.5

    # Step 3: Adjust and re-crop until the diagram is perfectly isolated
    python grid_cropper.py photo.jpg --left 18 --right 45 --top 19 --bottom 38
"""

import argparse
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    print("ERROR: Pillow is required. Install: pip install Pillow")
    sys.exit(1)


def draw_grid(image_path, output_path, step=5):
    """Generate a grid overlay image for visual coordinate estimation."""
    img = Image.open(image_path)
    w, h = img.size
    draw = ImageDraw.Draw(img)

    # Grid lines every `step` percent
    for i in range(step, 100, step):
        x = int(w * i / 100)
        draw.line([(x, 0), (x, h)], fill="red", width=1)
        draw.text((x + 3, 5), f"{i}%", fill="red")

    for i in range(step, 100, step):
        y = int(h * i / 100)
        draw.line([(0, y), (w, y)], fill="blue", width=1)
        draw.text((5, y + 3), f"{i}%", fill="blue")

    # Border
    draw.rectangle([0, 0, w - 1, h - 1], outline="green", width=2)

    img.save(output_path)
    print(f"Grid overlay saved: {output_path} ({w}x{h})")
    return img


def crop_diagram(image_path, left, right, top, bottom, output_path=None, preview=True):
    """Crop diagram region by percentage coordinates."""
    img = Image.open(image_path)
    w, h = img.size

    # Convert percentages to pixels
    left_px = int(w * left / 100)
    right_px = int(w * right / 100)
    top_px = int(h * top / 100)
    bottom_px = int(h * bottom / 100)

    # Ensure valid bounds
    left_px = max(0, min(left_px, w - 1))
    right_px = max(left_px + 1, min(right_px, w))
    top_px = max(0, min(top_px, h - 1))
    bottom_px = max(top_px + 1, min(bottom_px, h))

    cropped = img.crop((left_px, top_px, right_px, bottom_px))

    if output_path is None:
        stem = Path(image_path).stem
        output_path = f"{stem}_cropped_{left}-{right}_{top}-{bottom}.png"

    cropped.save(output_path)
    cw, ch = cropped.size
    print(f"Cropped: {output_path} ({cw}x{ch})")
    print(f"  Coordinates: left={left}%, right={right}%, top={top}%, bottom={bottom}%")
    print(f"  Pixels: ({left_px}, {top_px}, {right_px}, {bottom_px})")

    if preview:
        # Generate preview with border and label
        preview_img = cropped.copy()
        draw = ImageDraw.Draw(preview_img)
        draw.rectangle([0, 0, cw - 1, ch - 1], outline="green", width=2)
        draw.text((5, 5), f"{cw}x{ch} | {left},{right},{top},{bottom}%", fill="green")
        preview_path = str(Path(output_path).with_suffix('.preview.png'))
        preview_img.save(preview_path)
        print(f"Preview saved: {preview_path}")

    return cropped, output_path


def iterative_crop(image_path, initial_bounds, output_path=None):
    """Interactive iterative cropping with preview feedback."""
    left, right, top, bottom = initial_bounds
    iteration = 0

    while True:
        iteration += 1
        print(f"\n--- Iteration {iteration} ---")
        crop_diagram(image_path, left, right, top, bottom, output_path)

        feedback = input(
            "\nAdjust? (l+/l-/r+/r-/t+/t-/b+/b-/done): "
        ).strip().lower()

        if feedback in ('done', 'd', ''):
            break
        elif feedback == 'l+':
            left += 0.5
        elif feedback == 'l-':
            left -= 0.5
        elif feedback == 'r+':
            right += 0.5
        elif feedback == 'r-':
            right -= 0.5
        elif feedback == 't+':
            top += 0.5
        elif feedback == 't-':
            top -= 0.5
        elif feedback == 'b+':
            bottom += 0.5
        elif feedback == 'b-':
            bottom -= 0.5
        else:
            print("Invalid input. Use: l+, l-, r+, r-, t+, t-, b+, b-, done")

    print(f"\nFinal bounds: left={left}, right={right}, top={top}, bottom={bottom}")
    return left, right, top, bottom


def main():
    parser = argparse.ArgumentParser(description="Grid-based diagram cropper")
    parser.add_argument("input", help="Input image path")
    parser.add_argument("--left", type=float, help="Left boundary (percentage 0-100)")
    parser.add_argument("--right", type=float, help="Right boundary (percentage 0-100)")
    parser.add_argument("--top", type=float, help="Top boundary (percentage 0-100)")
    parser.add_argument("--bottom", type=float, help="Bottom boundary (percentage 0-100)")
    parser.add_argument("--output", "-o", help="Output path")
    parser.add_argument("--grid-only", action="store_true", help="Only generate grid overlay")
    parser.add_argument("--interactive", "-i", action="store_true", help="Interactive mode")
    parser.add_argument("--grid-step", type=int, default=5, help="Grid step percentage (default: 5)")

    args = parser.parse_args()

    if args.grid_only:
        out = args.output or f"{Path(args.input).stem}_grid.jpg"
        draw_grid(args.input, out, step=args.grid_step)
        return

    # Validate required bounds
    missing = []
    for name, val in [("left", args.left), ("right", args.right),
                      ("top", args.top), ("bottom", args.bottom)]:
        if val is None:
            missing.append(name)

    if missing:
        print(f"ERROR: Missing required bounds: {', '.join(missing)}")
        print("Tip: Use --grid-only first to estimate coordinates")
        sys.exit(1)

    if args.interactive:
        iterative_crop(args.input, (args.left, args.right, args.top, args.bottom), args.output)
    else:
        crop_diagram(args.input, args.left, args.right, args.top, args.bottom, args.output)


if __name__ == "__main__":
    main()
