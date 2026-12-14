"""Record the style viewer by stepping its clock (window.__t), one screenshot a frame.
   capture_gif.py URL OUT.gif --from 0 --to 4 --fps 12 [--crop x,y,w,h] [--scale 0.5] [--mp4] [--session cap]
   --scale shrinks the GIF (nearest, keeps the pixels square); --mp4 also writes OUT.mp4 at full crop size."""
import argparse, os, subprocess, tempfile
from PIL import Image
ap = argparse.ArgumentParser()
ap.add_argument("url"); ap.add_argument("out")
ap.add_argument("--from", dest="t0", type=float, default=0); ap.add_argument("--to", dest="t1", type=float, default=4)
ap.add_argument("--fps", type=float, default=12); ap.add_argument("--crop", default=None); ap.add_argument("--session", default="cap")
ap.add_argument("--scale", type=float, default=1.0); ap.add_argument("--mp4", action="store_true")
a = ap.parse_args()
tmp = tempfile.mkdtemp(prefix="cap_", dir=os.environ.get("CAP_TMP"))
n = int((a.t1 - a.t0) * a.fps)
cmds = ["set viewport 1600 900", f"open {a.url} --wait-until domcontentloaded", "wait --fn window.__ready===true"]
for i in range(n):
    t = a.t0 + i / a.fps
    # set the clock, then wait two rendered frames so the screenshot shows it
    cmds += [f"eval \"window.__t={t:.4f}; window.__mark=window.__frame\"", "wait --fn window.__frame>=window.__mark+2",
             f"screenshot {tmp}/f{i:04d}.png"]
r = subprocess.run(["agent-browser", "--session", a.session, "batch", "--bail", *cmds], capture_output=True, text=True)
subprocess.run(["agent-browser", "--session", a.session, "close"], capture_output=True)
frames = []
for i in range(n):
    p = f"{tmp}/f{i:04d}.png"
    if not os.path.exists(p): break
    im = Image.open(p).convert("RGB")
    if a.crop:
        x, y, w, h = map(int, a.crop.split(",")); im = im.crop((x, y, x + w, y + h))
    if a.mp4: im.save(f"{tmp}/c{len(frames):04d}.png")
    if a.scale != 1.0: im = im.resize((round(im.width * a.scale), round(im.height * a.scale)), Image.NEAREST)
    frames.append(im.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
if not frames:
    print("no frames", r.stdout[-500:], r.stderr[-500:]); raise SystemExit(1)
frames[0].save(a.out, save_all=True, append_images=frames[1:], duration=int(1000 / a.fps), loop=0, optimize=False)
print(a.out, len(frames), "frames", os.path.getsize(a.out) // 1024, "KB")
if a.mp4:
    mp4 = os.path.splitext(a.out)[0] + ".mp4"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-framerate", str(a.fps), "-i", f"{tmp}/c%04d.png",
                    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-crf", "24", "-pix_fmt", "yuv420p", mp4], check=True)
    print(mp4, os.path.getsize(mp4) // 1024, "KB")
