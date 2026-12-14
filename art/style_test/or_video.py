"""Usage: or_video.py OUT.mp4 MODEL PROMPT_FILE FIRST.png [LAST.png] [--res 480p --dur 4 --ar 16:9]
Submit an OpenRouter image-to-video job, poll, download. Never prints the key."""
import base64, json, os, sys, time, urllib.request
a = sys.argv[1:]
opt = {"--res": "480p", "--dur": "4", "--ar": "16:9"}
pos = []
i = 0
while i < len(a):
    if a[i] in opt: opt[a[i]] = a[i + 1]; i += 2
    else: pos.append(a[i]); i += 1
out, model, pf, first = pos[:4]
last = pos[4] if len(pos) > 4 else None
K = os.environ["OPENROUTER_API_KEY"]
H = {"Authorization": f"Bearer {K}", "Content-Type": "application/json"}
def durl(p): return "data:image/png;base64," + base64.b64encode(open(p, "rb").read()).decode()
fr = [{"type": "image_url", "image_url": {"url": durl(first)}, "frame_type": "first_frame"}]
if last: fr.append({"type": "image_url", "image_url": {"url": durl(last)}, "frame_type": "last_frame"})
body = {"model": model, "prompt": open(pf).read().strip(), "frame_images": fr, "resolution": opt["--res"],
        "duration": int(opt["--dur"]), "aspect_ratio": opt["--ar"], "generate_audio": False}
def req(url, data=None, raw=False):
    r = urllib.request.Request(url, data=json.dumps(data).encode() if data else None, headers=H, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(r, timeout=120) as f: b = f.read()
    except urllib.error.HTTPError as e:
        print("HTTP", e.code, e.read()[:600].decode(errors="replace")); sys.exit(1)
    return b if raw else json.loads(b)
j = req("https://openrouter.ai/api/v1/videos", body)
jid = j.get("id"); print("job", jid, j.get("status")); t0 = time.time()
while True:
    s = req(f"https://openrouter.ai/api/v1/videos/{jid}")
    st = s.get("status")
    if st in ("completed", "failed", "cancelled", "expired"): break
    if time.time() - t0 > 900: print("timeout"); sys.exit(1)
    time.sleep(8)
print("status", st, "after", int(time.time() - t0), "s", {k: s.get(k) for k in ("usage", "cost", "error") if s.get(k)})
if st != "completed": sys.exit(1)
open(out, "wb").write(req(f"https://openrouter.ai/api/v1/videos/{jid}/content", raw=True))
print("saved", out, os.path.getsize(out))
