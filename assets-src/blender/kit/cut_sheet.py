"""Cuts a Deep Pull reference sheet into one image per view and measures each view.

  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup
      --python-exit-code 1 --python cut_sheet.py -- <sheet.png> <output folder>

Writes into <output folder>:
  ref-<view>.png    the view without its label, full panel width (front, right, back, left,
                    top, three-quarter, then extra-1 and on for a third row)
  grid-<view>.png   the same view at twice the size with a pixel grid: thin lines every 10 px,
                    thick lines with numbers every 50 px, all in ref-<view>.png pixels
  measure.json      per view: size, the box of the object inside the crop, the ground line,
                    and the sheet's main colors (hex, share) sampled from the object pixels
Sheets are grids of panels separated by thin white lines, with a label under each panel.
"""

import json
import os
import sys

import bpy
import numpy as np

VIEWS = ["front", "right", "back", "left", "top", "three-quarter", "extra-1", "extra-2", "extra-3"]

DIGITS = {
    "0": ("111", "101", "101", "101", "111"),
    "1": ("010", "110", "010", "010", "111"),
    "2": ("111", "001", "111", "100", "111"),
    "3": ("111", "001", "111", "001", "111"),
    "4": ("101", "101", "111", "001", "001"),
    "5": ("111", "100", "111", "001", "111"),
    "6": ("111", "100", "111", "101", "111"),
    "7": ("111", "001", "001", "001", "001"),
    "8": ("111", "101", "111", "101", "111"),
    "9": ("111", "101", "111", "001", "111"),
}


def load(path):
    """Top-down float RGBA array."""
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1].copy()


def save(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new("cut_sheet_tmp", w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(arr[::-1]).astype(np.float32).ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def runs(flags):
    """(start, end) of each run of True values, end exclusive."""
    out, start = [], None
    for i, f in enumerate(flags):
        if f and start is None:
            start = i
        if not f and start is not None:
            out.append((start, i))
            start = None
    if start is not None:
        out.append((start, len(flags)))
    return out


def spans(white_fraction, min_size):
    """Panel spans between gutters (lines that are mostly white)."""
    gaps = runs(white_fraction > 0.8)
    edges = [0] + [x for g in gaps for x in g] + [len(white_fraction)]
    pairs = [(edges[i], edges[i + 1]) for i in range(0, len(edges) - 1, 2)]
    return [(a, b) for a, b in pairs if b - a >= min_size]


def hexcode(rgb):
    return "#" + "".join(f"{int(round(min(max(c, 0.0), 1.0) * 255)):02X}" for c in rgb)


def draw_text(arr, x, y, text, scale=2, color=(1.0, 0.0, 0.8)):
    w = len(text) * 4 * scale + scale
    h = 7 * scale
    arr[y : y + h, x : x + w, :3] = arr[y : y + h, x : x + w, :3] * 0.25 + 0.75
    for i, ch in enumerate(text):
        for r, row in enumerate(DIGITS[ch]):
            for c, bit in enumerate(row):
                if bit == "1":
                    yy, xx = y + scale + r * scale, x + scale + (i * 4 + c) * scale
                    arr[yy : yy + scale, xx : xx + scale, :3] = color


def grid(crop, zoom=2):
    big = np.repeat(np.repeat(crop, zoom, axis=0), zoom, axis=1).copy()
    h, w = crop.shape[:2]
    for x in range(0, w, 10):
        major = x % 50 == 0
        col, a = ((1.0, 0.0, 0.8), 0.75) if major else ((0.0, 0.6, 1.0), 0.3)
        big[:, x * zoom, :3] = big[:, x * zoom, :3] * (1 - a) + np.array(col) * a
    for y in range(0, h, 10):
        major = y % 50 == 0
        col, a = ((1.0, 0.0, 0.8), 0.75) if major else ((0.0, 0.6, 1.0), 0.3)
        big[y * zoom, :, :3] = big[y * zoom, :, :3] * (1 - a) + np.array(col) * a
    for x in range(50, w, 50):
        draw_text(big, x * zoom + 2, 2, str(x))
    for y in range(50, h, 50):
        draw_text(big, 2, y * zoom + 2, str(y))
    return big


def kmeans(pixels, k=10, iters=14, seed=7):
    rng = np.random.default_rng(seed)
    centers = pixels[rng.choice(len(pixels), size=min(k, len(pixels)), replace=False)].copy()
    for _ in range(iters):
        d = ((pixels[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2)
        lab = d.argmin(axis=1)
        for i in range(len(centers)):
            sel = pixels[lab == i]
            if len(sel):
                centers[i] = sel.mean(axis=0)
    share = np.bincount(lab, minlength=len(centers)) / len(lab)
    order = np.argsort(-share)
    return [[hexcode(centers[i]), round(float(share[i]), 3)] for i in order if share[i] > 0.01]


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :]
    sheet_path, out = argv[0], argv[1]
    os.makedirs(out, exist_ok=True)
    img = load(sheet_path)
    h, w = img.shape[:2]
    white = img[:, :, :3].min(axis=2) > 0.95
    cols = spans(white.mean(axis=0), w // 8)
    rows = spans(white.mean(axis=1), h // 8)
    panels, samples = [], []
    for r, (y0, y1) in enumerate(rows):
        for c, (x0, x1) in enumerate(cols):
            index = r * len(cols) + c
            view = VIEWS[index] if index < len(VIEWS) else f"panel-{r}-{c}"
            inset = 3
            p = img[y0 + inset : y1 - inset, x0 + inset : x1 - inset]
            border = np.concatenate([p[:4].reshape(-1, 4), p[-4:].reshape(-1, 4), p[:, :4].reshape(-1, 4), p[:, -4:].reshape(-1, 4)])
            bg = np.median(border[:, :3], axis=0)
            fg = np.abs(p[:, :, :3] - bg).sum(axis=2) > 0.10
            ph = p.shape[0]
            cut = ph
            bands = runs(fg.any(axis=1))
            if bands:
                last = bands[-1]
                small = last[1] - last[0] < ph * 0.09
                apart = len(bands) == 1 or last[0] - bands[-2][1] >= 3
                if last[0] > ph * 0.78 and small and apart:
                    cut = last[0] - 3  # drop the label under the view
            crop, fgc = p[:cut], fg[:cut]
            if not fgc.any():
                continue  # an empty cell of a third row
            ys, xs = np.nonzero(fgc)
            box = [int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())]
            name = f"ref-{view}.png"
            save(crop, os.path.join(out, name))
            save(grid(crop), os.path.join(out, f"grid-{view}.png"))
            panels.append(
                {
                    "view": view,
                    "file": name,
                    "sheet_origin": [int(x0 + inset), int(y0 + inset)],
                    "size": [int(crop.shape[1]), int(crop.shape[0])],
                    "object_box": box,
                    "object_size_px": [box[2] - box[0] + 1, box[3] - box[1] + 1],
                    "ground_y": box[3],
                    "center_x": (box[0] + box[2]) / 2,
                    "background": hexcode(bg),
                }
            )
            if view in ("front", "right", "left", "three-quarter"):
                samples.append(crop[:, :, :3][fgc][:: max(1, int(fgc.sum() // 6000))])
    colors = kmeans(np.concatenate(samples)) if samples else []
    result = {"sheet": sheet_path, "sheet_size": [w, h], "grid": [len(cols), len(rows)], "panels": panels, "colors": colors}
    with open(os.path.join(out, "measure.json"), "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    print("cut", len(panels), "views from", sheet_path, "grid", len(cols), "x", len(rows))


main()
