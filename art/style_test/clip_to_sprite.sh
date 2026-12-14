#!/bin/zsh
# clip_to_sprite.sh NAME [finish args...]  (run inside the pixel_v6 folder)
# NAME.mp4 + NAME_job/ -> NAME_frames/ (every frame on the sprite grid) -> NAME_clip/ (picked drawings) + NAME.gif
set -e
n=$1; shift
PM(){ ~/Development/_tools/asf/env/bin/python ~/Development/_tools/asf/skills/video2dsprite/scripts/pixel_motion.py "$@"; }
# Seedance answers 864x496 for a 16:9 ask: back onto the job's 1280x720 canvas
ffmpeg -loglevel error -y -i $n.mp4 -vf scale=1280:720:flags=bicubic -c:v libx264 -crf 10 -pix_fmt yuv420p ${n}_720.mp4
rm -rf ${n}_frames ${n}_clip
PM frames --clip ${n}_720.mp4 --job ${n}_job --output-dir ${n}_frames | python3 -c "import json,sys; d=json.load(sys.stdin); print('$n frames', d['frames'], d.get('cycle'), d['warnings'])"
PM finish --frames-dir ${n}_frames --name $n --output-dir ${n}_clip "$@" | python3 -c "import json,sys; d=json.load(sys.stdin); print('$n clip', d['frames'], d['durationsMs'], d['frameSize'], d['warnings'])"
~/Development/_tools/asf/env/bin/python - $n <<'PY'
import sys, json, glob
from PIL import Image
n = sys.argv[1]; m = json.load(open(f"{n}_clip/motion.json"))
fr = []
for f in sorted(glob.glob(f"{n}_clip/clean/*.png")):
    im = Image.open(f).convert("RGBA"); bg = Image.new("RGBA", im.size, (58, 64, 74, 255)); bg.alpha_composite(im)
    fr.append(bg.resize((im.width * 4, im.height * 4), Image.NEAREST).convert("RGB"))
fr[0].save(f"{n}.gif", save_all=True, append_images=fr[1:], duration=m["durationsMs"], loop=0)
PY
