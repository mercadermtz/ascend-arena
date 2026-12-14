"""Write <dir>/<name>_set.json: each finished clip's frames, timing, anchor and size for the viewer (?anim=set).
   build_hero_set.py [--dir art/out/pixel_v6] [--name hero] [--red] [clip=folder ...]
   --red also writes red-team copies of every frame (blue hues turned red) and <name>_red_set.json."""
import json, os, glob, sys, colorsys
import numpy as np
from PIL import Image
args = sys.argv[1:]
def opt(k, d):
    if k in args: i = args.index(k); v = args[i + 1]; del args[i:i + 2]; return v
    return d
D = opt("--dir", os.path.join(os.path.dirname(__file__), "..", "out", "pixel_v6"))
NAME = opt("--name", "hero")
RED = "--red" in args
if RED: args.remove("--red")
pick = {"idle": "idle", "walk": "walk_clip", "attack": "attack_clip", "cast": "cast_clip", "defeat": "defeat_clip",
        "walkF": "walkF_clip", "walkB": "walkB_clip"}
for a in args:                               # override or add, e.g. walkF=walkF2_clip, cast=guard_clip
    k, v = a.split("="); pick[k] = v
pick = {k: v for k, v in pick.items() if os.path.exists(os.path.join(D, v, "motion.json"))}

def to_red(path, out):
    a = np.array(Image.open(path).convert("RGBA")).astype(float) / 255
    for y, x in zip(*np.nonzero(a[..., 3])):
        h, l, s = colorsys.rgb_to_hls(*a[y, x, :3])
        if 0.52 < h < 0.72 and s > 0.25:         # team blue (plume, shield, cloth) -> team red, same light and saturation
            a[y, x, :3] = colorsys.hls_to_rgb(0.995, l, min(1, s * 1.05))
    Image.fromarray((a * 255).round().astype(np.uint8)).save(out)

for team in (["", "_red"] if RED else [""]):
    clips = {}
    for name, folder in pick.items():
        m = json.load(open(os.path.join(D, folder, "motion.json")))
        files = sorted(glob.glob(os.path.join(D, folder, "clean", "*.png")))
        assert len(files) == len(m["durationsMs"]), name
        if team:
            os.makedirs(os.path.join(D, folder, "clean_red"), exist_ok=True)
            reds = []
            for f in files:
                r = os.path.join(D, folder, "clean_red", os.path.basename(f)); to_red(f, r); reds.append(r)
            files = reds
        clips[name] = {"files": [os.path.relpath(f, D) for f in files], "ms": m["durationsMs"], "anchor": m["anchor"],
                       "size": m["frameSize"], "loop": m["loopPolicy"] != "oneshot" and name not in ("attack", "cast", "defeat")}
    json.dump({"clips": clips}, open(os.path.join(D, f"{NAME}{team}_set.json"), "w"), indent=1)
    print(NAME + team, {k: (len(v["files"]), v["size"]) for k, v in clips.items()})
