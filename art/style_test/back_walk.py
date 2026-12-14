"""A walk-away cycle made from a back-view sprite, for when the video model will not walk straight away from camera.
   back_walk.py SPRITE OUT_DIR --legs N [--mode legs|robe] [--lift 3] [--ms 170,190]
   legs: the bottom N rows are the legs; left and right halves lift in turn while the body bobs one pixel.
   robe: the bottom N rows are a hem; it sways one pixel left then right while the body bobs.
   Writes OUT_DIR/clean/frame_NNN.png, motion.json (anchor, frameSize, durationsMs, loopPolicy) and OUT_DIR.gif."""
import argparse, json, os
import numpy as np
from PIL import Image
ap = argparse.ArgumentParser()
ap.add_argument("sprite"); ap.add_argument("out"); ap.add_argument("--legs", type=int, required=True)
ap.add_argument("--mode", default="legs"); ap.add_argument("--lift", type=int, default=3); ap.add_argument("--ms", default="170,190")
a = ap.parse_args()
s = np.array(Image.open(a.sprite).convert("RGBA")); H, W = s.shape[:2]
cols = np.nonzero(s[-1, :, 3])[0]; cx = int((cols.min() + cols.max()) / 2)
hip, pad, sx = H - a.legs, a.lift + 1, 2
def frame(lift_l, lift_r, bob, sway):
    out = np.zeros((H + pad, W + 2 * sx, 4), np.uint8)
    def put(img, y0, x0):
        r = out[y0:y0 + H, x0:x0 + W]; out[y0:y0 + H, x0:x0 + W] = np.where(img[..., 3:] > 0, img, r)
    body = s.copy(); body[hip:] = 0; low = s.copy(); low[:hip] = 0
    if a.mode == "legs":
        left = low.copy(); left[:, cx:] = 0; right = low.copy(); right[:, :cx] = 0
        put(left, pad - lift_l, sx); put(right, pad - lift_r, sx)
    else:
        put(low, pad, sx + sway)
    if bob: put(body, pad, sx)              # the unmoved body under the bobbed one: no 1 px gap at the waist
    put(body, pad - bob, sx)
    return out
ms = [int(v) for v in a.ms.split(",")]
if a.mode == "legs": frames = [frame(0, 0, 0, 0), frame(a.lift, 0, 1, 0), frame(0, 0, 0, 0), frame(0, a.lift, 1, 0)]
else: frames = [frame(0, 0, 0, 0), frame(0, 0, 1, -1), frame(0, 0, 0, 0), frame(0, 0, 1, 1)]
os.makedirs(os.path.join(a.out, "clean"), exist_ok=True)
for i, f in enumerate(frames): Image.fromarray(f).save(os.path.join(a.out, "clean", f"frame_{i:03d}.png"))
dur = [ms[i % 2] for i in range(4)]
json.dump({"anchor": [cx + sx + 0.5, H + pad], "frameSize": [W + 2 * sx, H + pad], "durationsMs": dur, "loopPolicy": "cycle"},
          open(os.path.join(a.out, "motion.json"), "w"))
gif = []
for f in frames:
    im = Image.fromarray(f); bg = Image.new("RGBA", im.size, (58, 64, 74, 255)); bg.alpha_composite(im)
    gif.append(bg.resize((im.width * 4, im.height * 4), Image.NEAREST).convert("RGB"))
gif[0].save(a.out.rstrip("/") + ".gif", save_all=True, append_images=gif[1:], duration=dur, loop=0)
print(a.out, W, H, "hip", hip)
