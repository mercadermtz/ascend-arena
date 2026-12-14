"""Pack the pixel character sets into one atlas per character and team for the game (public/pixel/).

   pack_pixel_atlas.py [--out public/pixel]

   Reads the viewer sets (<char>_set.json: clips -> files, ms, anchor, size, loop), shelf-packs every frame
   into <char>_0.png (blue team), writes <char>_1.png (red: blue hues swapped to red, same rects) and
   <char>.json:
     {"w", "h", "frames": [[x, y, w, h], ...],
      "clips": {name: {"frames": [i...], "ms": [...], "anchor": [ax, ay], "size": [w, h], "loop": bool}}}
   Frame rects are in atlas pixels with y down (image space); the game flips v itself.
   Run with the ASF venv python (numpy)."""
import argparse, colorsys, json, os
import numpy as np
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), "..", "out")
SETS = {
    "swordswoman": "pixel_v6/hero_set.json",
    "knight": "pixel_v8/knight/knight_set.json",
    "mage": "pixel_v8/mage/mage_set.json",
    "minion": "pixel_v8/minion/minion_set.json",
    "hua": "pixel_v12/hua/hua_set.json",
}


# extra hue bands that also turn red on the red team: the mage's robe is purple, not blue, and stayed purple
RED_EXTRA = {"mage": [(0.72, 0.90)]}


def red_swap(im: Image.Image, extra=()) -> Image.Image:
    """Team red: blue hues (0.52-0.72, saturation > 0.25), plus any extra bands, turned to red, value kept."""
    a = np.asarray(im.convert("RGBA")).astype(np.float32) / 255.0
    rgb = a[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = mx - mn + 1e-6
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6.0
    l = (mx + mn) / 2
    s = np.where(l < 0.5, d / (mx + mn + 1e-6), d / (2 - mx - mn + 1e-6))
    band = (h > 0.52) & (h < 0.72)
    for lo, hi in extra: band |= (h > lo) & (h < hi)
    m = band & (s > 0.25) & (a[..., 3] > 0)
    out = a.copy()
    ys, xs = np.nonzero(m)
    for y, x in zip(ys, xs):
        _, ll, ss = colorsys.rgb_to_hls(*rgb[y, x])
        out[y, x, :3] = colorsys.hls_to_rgb(0.995, ll, ss)
    return Image.fromarray((out * 255 + 0.5).astype(np.uint8), "RGBA")


def pack(char: str, rel: str, out_dir: str):
    src = os.path.join(ROOT, rel)
    base = os.path.dirname(src)
    s = json.load(open(src))
    imgs, clips = [], {}
    for name, c in s["clips"].items():
        idx = []
        for f in c["files"]:
            idx.append(len(imgs))
            imgs.append(Image.open(os.path.join(base, f)).convert("RGBA"))
        clips[name] = {"frames": idx, "ms": c["ms"], "anchor": c["anchor"], "size": c["size"], "loop": c["loop"]}
    # shelf pack, tallest first, 1 px gutter so nearest sampling never bleeds a neighbour in
    W = 1024
    order = sorted(range(len(imgs)), key=lambda i: -imgs[i].height)
    rects = [None] * len(imgs)
    x = y = shelf = 0
    for i in order:
        w, h = imgs[i].size
        if x + w + 1 > W: x, y, shelf = 0, y + shelf + 1, 0
        rects[i] = [x, y, w, h]
        x += w + 1
        shelf = max(shelf, h)
    H = 1 << (y + shelf).bit_length()
    atlas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for i, im in enumerate(imgs): atlas.paste(im, tuple(rects[i][:2]))
    atlas.save(os.path.join(out_dir, f"{char}_0.png"), optimize=True)
    red_swap(atlas, RED_EXTRA.get(char, ())).save(os.path.join(out_dir, f"{char}_1.png"), optimize=True)
    json.dump({"w": W, "h": H, "frames": rects, "clips": clips}, open(os.path.join(out_dir, f"{char}.json"), "w"))
    kb = os.path.getsize(os.path.join(out_dir, f"{char}_0.png")) // 1024
    print(char, len(imgs), "frames", f"{W}x{H}", kb, "KB", sorted(clips))


def pack_fx(out_dir: str):
    """The codeart2d effects (art/out/pixel_v9/fx, all 144x144 with the anchor at 72,108) into fx.png + fx.json."""
    src = os.path.join(ROOT, "pixel_v9", "fx")
    cj = json.load(open(os.path.join(src, "clips.json")))
    names = sorted({f for c in cj["clips"].values() for f in c["frames"]})
    S, W = 144, 1024
    per = W // (S + 1)
    rects, idx = [], {}
    for i, n in enumerate(names):
        idx[n] = i
        rects.append([(i % per) * (S + 1), (i // per) * (S + 1), S, S])
    H = 1 << ((len(names) + per - 1) // per * (S + 1)).bit_length()
    atlas = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for n, r in zip(names, rects): atlas.paste(Image.open(os.path.join(src, "frames", n + ".png")).convert("RGBA"), tuple(r[:2]))
    atlas.save(os.path.join(out_dir, "fx.png"), optimize=True)
    clips = {}
    for k, c in cj["clips"].items():
        ms = c["duration_ms"] if isinstance(c["duration_ms"], list) else [c["duration_ms"]] * len(c["frames"])
        clips[k] = {"frames": [idx[f] for f in c["frames"]], "ms": ms, "anchor": [72, 108], "size": [S, S], "loop": bool(c["loop"])}
    json.dump({"w": W, "h": H, "frames": rects, "clips": clips}, open(os.path.join(out_dir, "fx.json"), "w"))
    print("fx", len(names), "frames", f"{W}x{H}", os.path.getsize(os.path.join(out_dir, "fx.png")) // 1024, "KB", sorted(clips))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(os.path.dirname(__file__), "..", "..", "public", "pixel"))
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    for c, rel in SETS.items(): pack(c, rel, a.out)
    pack_fx(a.out)
