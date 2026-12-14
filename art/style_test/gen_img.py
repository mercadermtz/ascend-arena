"""gen_img.py OUT.png ASPECT PROMPT_FILE [REF.png ...] -> OpenRouter gemini image (key from env, never printed)."""
import base64, json, os, sys, urllib.request
out, aspect, pf, refs = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:]
content = [{"type": "text", "text": open(pf).read()}]
for r in refs:
    content.append({"type": "image_url", "image_url": {"url": "data:image/png;base64," + base64.b64encode(open(r, "rb").read()).decode()}})
body = {"model": "google/gemini-3.1-flash-image", "modalities": ["image", "text"], "messages": [{"role": "user", "content": content}],
        "image_config": {"aspect_ratio": aspect}, "usage": {"include": True}}
req = urllib.request.Request("https://openrouter.ai/api/v1/chat/completions", json.dumps(body).encode(),
                             {"Authorization": "Bearer " + os.environ["OPENROUTER_API_KEY"], "Content-Type": "application/json"})
try:
    d = json.load(urllib.request.urlopen(req, timeout=240))
except urllib.error.HTTPError as e:
    print(out, "HTTP", e.code, e.read()[:300].decode()); sys.exit(1)
imgs = d["choices"][0]["message"].get("images") or []
if not imgs:
    print(out, "NO IMAGE", (d["choices"][0]["message"].get("content") or "")[:200]); sys.exit(1)
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, "wb").write(base64.b64decode(imgs[0]["image_url"]["url"].split(",", 1)[1]))
print(out, "cost", d.get("usage", {}).get("cost"))
