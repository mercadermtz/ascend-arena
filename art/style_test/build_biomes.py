"""Style lab v3 (ascend-arena-50z): many style examples, each modelled natively per style.

Five scenes x three styles. Reuses the v2 style kit (build_styled.py: bevel/wonk/masonry per style,
skin-modifier organics, AO bake, per-group join) and the v3 characters (chars.py).

  frost   snowy palisade outpost, pines, frozen pond, campfire, watchtower        (overcast day)
  forge   volcanic forge, lava river + bridge, obsidian, charred trees            (night, lava-lit)
  jungle  step-pyramid shrine, palms, giant leaves, pool, glowing mushrooms        (golden hour)
  lane    MOBA lane skirmish: two towers, minion waves, heroes, spell rings        (midday)
  lineup  the five characters on a plinth                                           (studio)

Ground carries a mask in UV.x (0 = base surface, 1 = path/paving) so the painted viewer can blend two
hand-painted textures; Water/Lava ribbons carry edge distance in UV.x for foam/crust.
Grass blade positions and light positions go to scene_<scene>_<style>.json for the viewer.

Run: blender -b --factory-startup --python-exit-code 1 --python art/style_test/build_biomes.py -- --style toon --scene frost
"""
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "lib"))
import aa  # noqa: E402
import build_styled as K  # noqa: E402

try:
    import chars  # noqa: E402
except Exception as e:  # noqa: BLE001
    print("CHARS unavailable:", e)
    chars = None

ARGS = aa.args()
SCENE = ARGS[ARGS.index("--scene") + 1] if "--scene" in ARGS else "frost"
STYLE = K.STYLE
OUT = os.path.join(aa.OUT, "style_v3")
os.makedirs(OUT, exist_ok=True)
R = random.Random({"frost": 3, "forge": 5, "jungle": 8, "lane": 13, "lineup": 1}[SCENE])
lin, mix, paint, put, xf, box, cyl, lathe, blob, skin = K.lin, K.mix, K.paint, K.put, K.xf, K.box, K.cyl, K.lathe, K.blob, K.skin
for g in ("planks", "roof", "Lava", "Ice"):
    K.GROUPS.setdefault(g, [])
HX, HY = 13.5, 9.5
LIGHTS = []          # (x, y, z, hex, intensity, distance) in Blender coords
GRASS = []           # (x, y, z)
SP = lambda **kw: kw[STYLE]  # noqa: E731

TEAM = {"blue": 0x3f78e0, "red": 0xd8483a}


def jit(c, j=0.05):
    k = 1 + R.uniform(-j, j)
    return [min(1.0, x * k) for x in c]


def smooth01(a, b, t):
    t = max(0.0, min(1.0, (t - a) / (b - a)))
    return t * t * (3 - 2 * t)


def n2(x, y, f=1.0, s=0.0):
    return noise.noise(Vector((x * f + s, y * f - s * 0.7, s * 0.3)))


def set_palette(base, painted=None):
    """base: name -> hex used by pixel/toon (and painted when not overridden); painted: near-white tints."""
    for k, v in base.items():
        K.P[k] = lin(v)
    if STYLE == "painted" and painted:
        for k, v in painted.items():
            K.P[k] = lin(v)


# ------------------------------------------------------------------ ground + scatter
def ground(hfn, maskfn, colfn, nx=108, ny=76):
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=nx, y_segments=ny, size=1.0)
    xf(bm, Matrix.Diagonal((HX, HY, 1, 1)))
    for v in bm.verts:
        x, y = v.co.x, v.co.y
        v.co.z = -1.0 if (abs(x) > HX - 0.35 or abs(y) > HY - 0.35) else hfn(x, y)
    uv = bm.loops.layers.uv.new("UVMap")
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (maskfn(lp.vert.co.x, lp.vert.co.y), 0.0)
    paint(bm, None, per_vertex=lambda co, n: colfn(co.x, co.y, co.z, maskfn(co.x, co.y)))
    put(bm, "ground")


def ground_col(base, path, dark=0.55):
    """pixel/toon ground colour: base hue with noise patches, path where masked; painted: soft tint only."""
    def fn(x, y, z, m):
        if STYLE == "painted":
            v = 0.92 + 0.08 * n2(x, y, 0.3)
            c = [v, v, v * 0.98]
        else:
            c = mix(jit(lin(base[0]), 0), lin(base[1]), 0.5 + 0.6 * n2(x, y, 0.22, 1.3))
            if STYLE == "toon":
                c = mix(c, lin(base[2]), 0.2 + 0.25 * n2(x, y, 0.1, 5.0))
            c = mix(c, mix(lin(path[0]), lin(path[1]), 0.5 + 0.5 * n2(x, y, 0.6, 2.0)), m)
        if z < -0.2:
            c = [k * dark for k in c]
        return c
    return fn


def place(ok, tries=400):
    for _ in range(tries):
        x, y = R.uniform(-HX + 1, HX - 1), R.uniform(-HY + 1, HY - 1)
        if ok(x, y):
            return x, y
    return None


def grass_points(ok, hfn, n):
    k = 0
    while len(GRASS) < n and k < n * 8:
        k += 1
        x, y = R.uniform(-HX + 0.5, HX - 0.5), R.uniform(-HY + 0.5, HY - 0.5)
        if not ok(x, y):
            continue
        patch = 0.5 + 0.5 * math.sin(x * 0.55 + 1.3) * math.cos(y * 0.6 - 0.7) + 0.3 * math.sin(x * 1.7 + y * 1.1)
        if R.random() > patch + 0.2:
            continue
        GRASS.append((round(x, 2), round(y, 2), round(hfn(x, y), 3)))


GRASS_N = SP(painted=9000, pixel=24000, toon=55000)


# ------------------------------------------------------------------ shared props
def rock(r, at, colour=None):
    if colour:
        old = K.P["moss"], K.P["stone"], K.P["stone_d"]
        K.P["moss"], K.P["stone"], K.P["stone_d"] = colour
    K.rock(r, at)
    if colour:
        K.P["moss"], K.P["stone"], K.P["stone_d"] = old


def ribbon(group, centre, x0, x1, half_w, z, steps=60, colour=0x1f3a44):
    """Strip along x following centre(x) -> y. UV.x = 0 at the banks, 1 at the centre line; UV.y = x."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    rows = []
    for i in range(steps + 1):
        x = x0 + (x1 - x0) * i / steps
        rows.append([bm.verts.new((x, centre(x) + s * half_w, z)) for s in (-1, -0.5, 0, 0.5, 1)])
    edge = (0.0, 0.5, 1.0, 0.5, 0.0)
    for a, b in zip(rows, rows[1:]):
        for k in range(4):
            f = bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
            for lp in f.loops:
                kk = [a, b][0 if lp.vert in a else 1].index(lp.vert)
                lp[uv].uv = (edge[kk], lp.vert.co.x)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.faces.ensure_lookup_table()
    if bm.faces[0].normal.z < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    put(paint(bm, lin(colour), 0), group)


def disc(group, cx, cy, rx, ry, z, colour, segs=40):
    """Elliptic pool surface; UV.x = 0 at the rim, 1 at the centre."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    c = bm.verts.new((cx, cy, z))
    ring = [bm.verts.new((cx + rx * math.cos(a), cy + ry * math.sin(a), z)) for a in (k / segs * math.tau for k in range(segs))]
    mid = [bm.verts.new((cx + 0.55 * rx * math.cos(a), cy + 0.55 * ry * math.sin(a), z)) for a in (k / segs * math.tau for k in range(segs))]
    for k in range(segs):
        k2 = (k + 1) % segs
        for f, e in ((bm.faces.new((c, mid[k], mid[k2])), {c: 1.0, mid[k]: 0.45, mid[k2]: 0.45}),
                     (bm.faces.new((mid[k], ring[k], ring[k2], mid[k2])), {mid[k]: 0.45, mid[k2]: 0.45, ring[k]: 0.0, ring[k2]: 0.0})):
            for lp in f.loops:
                lp[uv].uv = (e[lp.vert], lp.vert.co.x)
    bm.faces.ensure_lookup_table()
    bm.normal_update()
    if bm.faces[0].normal.z < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    put(paint(bm, lin(colour), 0), group)


def lathe_r(profile, segs, rfn):
    """Lathe whose radius per (ring, segment) is scaled by rfn(ring_index, seg_index) (scalloped rims)."""
    bm = bmesh.new()
    rings = []
    for j, (r, z) in enumerate(profile):
        rings.append([bm.verts.new((r * rfn(j, k) * math.cos(k / segs * math.tau), r * rfn(j, k) * math.sin(k / segs * math.tau), z)) for k in range(segs)])
    for a, b in zip(rings, rings[1:]):
        for k in range(segs):
            bm.faces.new((a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]))
    bm.faces.new(list(reversed(rings[0])))
    if profile[-1][0] > 1e-4:
        bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def pine(at, h, seed, snow=False):
    rr = random.Random(seed)
    x, y, z = at
    tr = cyl(0.11 * h / 4, 0.06, h * 0.42, SP(painted=6, pixel=6, toon=10), 0)
    paint(tr, K.P["bark"], 0.04)
    put(tr, "wood", loc=(x, y, z - 0.1), flat=STYLE == "pixel")
    tiers = SP(painted=4, pixel=6, toon=3)
    segs = SP(painted=10, pixel=8, toon=18)
    for k in range(tiers):
        t = k / tiers
        z0 = h * (0.2 + 0.68 * t)
        r = h * 0.3 * (1 - t * 0.72) * rr.uniform(0.92, 1.08)
        th = h * (0.42 if STYLE != "pixel" else 0.3) * (1 - t * 0.35)
        if STYLE == "toon":       # soft droopy skirt
            prof = [(0.0, z0 - 0.02), (r * 0.75, z0 - 0.06), (r, z0 - 0.16), (r * 1.04, z0 - 0.04), (r * 0.78, z0 + th * 0.28), (r * 0.3, z0 + th * 0.75), (0.0, z0 + th)]
            rfn = lambda j, kk: 1.0  # noqa: E731
        elif STYLE == "pixel":    # ragged star rim, crisp facets
            prof = [(0.0, z0), (r, z0 - 0.1), (r * 0.55, z0 + th * 0.45), (0.0, z0 + th)]
            rfn = lambda j, kk: (1.0 if kk % 2 == 0 else 0.72) if j == 1 else 1.0  # noqa: E731
        else:                     # painted: chunky scalloped clumps
            prof = [(0.0, z0), (r * 0.8, z0 - 0.05), (r, z0 - 0.2), (r * 0.9, z0 + 0.05), (r * 0.45, z0 + th * 0.6), (0.0, z0 + th)]
            rfn = lambda j, kk: (1.0 if kk % 2 == 0 else 0.84) if j in (1, 2, 3) else 1.0  # noqa: E731
        bm = lathe_r(prof, segs, rfn)
        xf(bm, Matrix.Rotation(rr.uniform(0, 6), 4, "Z"))
        if STYLE == "painted":
            K.wonk(bm, 0.08, 1.5)
        top = z0 + th

        def pc(co, n, z0=z0, top=top):
            c = mix(K.P["leaves"], K.P["leaves_l"], (co.z - z0 + 0.2) / (top - z0 + 0.2) * 0.8)
            if snow and n.z > 0.45 and noise.noise(co * 2.1 + Vector((seed, 0, 0))) > -0.25:
                return lin(0xf2f6ff) if STYLE != "painted" else lin(0xffffff)
            return c
        lay = bm.loops.layers.float_color.new("Col")
        for f in bm.faces:
            for lp in f.loops:
                lp[lay] = (*pc(lp.vert.co, f.normal), 1.0)
        put(bm, "leaves", loc=(x, y, z), subsurf=1 if STYLE == "toon" else 0, flat=STYLE == "pixel")


def palm(at, h, lean, seed):
    rr = random.Random(seed)
    x, y, z = at
    a = rr.uniform(0, math.tau)
    d = Vector((math.cos(a), math.sin(a), 0))
    n = 7
    pts = []
    for k in range(n + 1):
        t = k / n
        p = d * lean * h * t * t + Vector((0, 0, h * t))
        pts.append((p, 0.24 * (1 - t * 0.45)))
    bm = skin(pts, [(i, i + 1) for i in range(n)], 1)
    ringed = STYLE != "toon"
    paint(bm, None, per_vertex=lambda co, nn: mix(K.P["bark"], [c * 0.72 for c in K.P["bark"]],
                                                  (0.5 + 0.5 * math.sin(co.z * 9.0)) if ringed else co.z / h * 0.4))
    put(bm, "wood", loc=at, flat=STYLE == "pixel")
    crown = Vector(at) + pts[-1][0]
    put(paint(blob(0.28, (0, 0, 0), 1, 0.2, 2, 0.8, seed), lin(0x5b4030), 0), "wood", loc=crown)
    nf = SP(painted=8, pixel=9, toon=7)
    for k in range(nf):
        fa = k / nf * math.tau + rr.uniform(-0.2, 0.2)
        frond(crown, fa, rr.uniform(2.2, 2.9) * h / 5.5, rr.uniform(0.28, 0.4), droop=rr.uniform(0.9, 1.3), rise=0.6)
    for k in range(3):                                               # coconuts
        ca = rr.uniform(0, math.tau)
        put(paint(aa.ico(0.13, 1), lin(0x6b4a2c), 0.05), "plain", loc=crown + Vector((math.cos(ca) * 0.2, math.sin(ca) * 0.2, -0.22)))


def frond(base, ang, length, width, droop=1.0, rise=0.5, notch=None):
    """A leaf blade: arcing strip with tapered width (and notched edges for painted/pixel), solidified."""
    notch = (STYLE != "toon") if notch is None else notch
    n = SP(painted=9, pixel=7, toon=10)
    d = Vector((math.cos(ang), math.sin(ang), 0))
    side = Vector((-d.y, d.x, 0))
    bm = bmesh.new()
    rows = []
    for i in range(n + 1):
        t = i / n
        p = d * length * t + Vector((0, 0, length * (rise * t - droop * t * t)))
        w = width * math.sin(math.pi * min(1.0, t * 1.05)) ** 0.7
        if notch and 0.15 < t < 0.9 and i % 2:
            w *= 0.55
        fold = Vector((0, 0, w * 0.25))                              # V-fold along the midrib
        rows.append([bm.verts.new(p - side * w + fold * 0.0), bm.verts.new(p + Vector((0, 0, -0.03 * width))), bm.verts.new(p + side * w)])
    for a, b in zip(rows, rows[1:]):
        bm.faces.new((a[0], a[1], b[1], b[0]))
        bm.faces.new((a[1], a[2], b[2], b[1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        if f.normal.z < 0:
            f.normal_flip()
    lay = bm.loops.layers.float_color.new("Col")
    L = length
    for f in bm.faces:
        for lp in f.loops:
            t = (lp.vert.co - Vector((0, 0, 0))).length / L
            lp[lay] = (*mix(K.P["leaves"], K.P["leaves_l"], 0.3 + 0.7 * min(1, t)), 1.0)
    put(bm, "leaves", loc=base, solidify=0.03, flat=STYLE == "pixel")


def leaf_plant(at, r, seed):
    rr = random.Random(seed)
    n = SP(painted=6, pixel=7, toon=5)
    for k in range(n):
        frond(Vector(at) + Vector((0, 0, 0.05)), k / n * math.tau + rr.uniform(-0.3, 0.3), r * rr.uniform(0.8, 1.15), r * 0.36,
              droop=rr.uniform(0.7, 1.0), rise=rr.uniform(0.9, 1.3), notch=STYLE == "pixel")


def crate(at, rz, s=0.7):
    if STYLE == "pixel":                                             # individual slats
        for k in range(4):
            bm = box(s, s * 0.22, s, (0, -s * 0.375 + k * s * 0.25, 0))
            paint(bm, jit(K.P["wood"], 0.08), 0)
            put(bm, "planks", loc=at, rot=(0, 0, rz), bevel=True)
        put(paint(box(s * 1.04, s * 1.04, 0.08, (0, 0, s * 0.45)), lin(0x3a3a40), 0), "plain", loc=at, rot=(0, 0, rz))
        return
    bm = box(s, s, s, (0, 0, 0))
    if STYLE == "painted":
        K.wonk(bm, 0.03)
    paint(bm, K.P["wood"] if STYLE != "painted" else lin(0xffffff), 0.05)
    put(bm, "planks", loc=at, rot=(0, 0, rz), bevel=(SP(painted=0.07, pixel=0.02, toon=0.06), SP(painted=2, pixel=1, toon=3), 0.5))
    for zz in (0.06, s - 0.12):
        put(paint(box(s * 1.03, s * 1.03, 0.07, (0, 0, zz)), K.P["iron"], 0), "plain", loc=at, rot=(0, 0, rz))


def barrel(at, s=1.0):
    seg = SP(painted=12, pixel=8, toon=20)
    prof = [(0.3 * s, 0), (0.36 * s, 0.25 * s), (0.38 * s, 0.45 * s), (0.36 * s, 0.65 * s), (0.3 * s, 0.9 * s), (0.0, 0.9 * s)]
    bm = lathe(prof, seg)
    paint(bm, None, per_vertex=lambda co, n: K.P["iron"] if any(abs(co.z - zz) < 0.05 * s for zz in (0.15 * s, 0.75 * s)) else (
        K.P["wood"] if STYLE != "painted" else lin(0xffffff)))
    put(bm, "planks", loc=at, flat=STYLE == "pixel")


def campfire(at):
    x, y, z = at
    for k in range(SP(painted=8, pixel=11, toon=8)):
        a = k / SP(painted=8, pixel=11, toon=8) * math.tau
        rock(0.18 if STYLE != "pixel" else 0.13, (x + math.cos(a) * 0.62, y + math.sin(a) * 0.62, z))
    for k in range(4):
        a = k / 4 * math.pi + 0.3
        lg = cyl(0.08, 0.07, 1.0, SP(painted=6, pixel=5, toon=10), -0.5)
        xf(lg, Matrix.Rotation(math.pi / 2 - 0.35, 4, "Y"))
        paint(lg, lin(0x4a3428), 0.05)
        put(lg, "wood", loc=(x, y, z + 0.18), rot=(0, 0, a))
    put(paint(blob(0.3, (0, 0, 0.12), 1, 0.25, 2.0, 0.5, 2), lin(0xff7a2a), 0), "Glow", loc=(x, y, z))
    for k, (dx, dy, r) in enumerate(((0, 0, 0.24), (0.14, 0.08, 0.15), (-0.12, 0.1, 0.14), (0.02, -0.14, 0.13))):
        put(paint(K.flame((dx, dy, 0.38), r), K.P["flame"], 0), "Glow", loc=(x, y, z))
    LIGHTS.append((x, y, z + 1.0, 0xffa050, 7.0, 9.0))


def tent(at, rz, colour):
    x, y, z = at
    L, W, Hh = 2.4, 1.9, 1.5
    bm = bmesh.new()
    n = SP(painted=4, pixel=3, toon=6)
    vs = []
    for i in range(n + 1):
        u = i / n
        xx = (u - 0.5) * L
        sag = 0.08 * math.sin(u * math.pi) if STYLE != "pixel" else 0
        vs.append([bm.verts.new((xx, -W / 2, 0.02)), bm.verts.new((xx, 0, Hh - sag)), bm.verts.new((xx, W / 2, 0.02))])
    for a, b in zip(vs, vs[1:]):
        bm.faces.new((a[0], b[0], b[1], a[1]))
        bm.faces.new((a[1], b[1], b[2], a[2]))
    paint(bm, None, per_vertex=lambda co, nn: lin(colour) if co.z > 0.25 else [c * 0.75 for c in lin(colour)])
    put(bm, "plain", loc=at, rot=(0, 0, rz), solidify=0.05)
    back = bmesh.new()
    vb = [back.verts.new(p) for p in ((L / 2, -W / 2, 0.02), (L / 2, W / 2, 0.02), (L / 2, 0, Hh))]
    back.faces.new(vb)
    put(paint(back, [c * 0.6 for c in lin(colour)], 0), "plain", loc=at, rot=(0, 0, rz), solidify=0.04)
    for s in (-1, 1):
        pole = cyl(0.04, 0.035, Hh + 0.25, 6, 0)
        put(paint(pole, K.P["wood"], 0), "plain", loc=Vector(at) + Matrix.Rotation(rz, 3, "Z") @ Vector((s * L / 2 * 1.02, 0, 0)))


def stake_row(x0, x1, y, h, gap=None, lean=0.0):
    x = x0
    k = 0
    while x < x1:
        if gap and gap[0] < x < gap[1]:
            x += 0.3
            continue
        hh = h * R.uniform(0.85, 1.1)
        r = SP(painted=0.24, pixel=0.17, toon=0.22)
        seg = SP(painted=6, pixel=6, toon=10)
        prof = [(r, 0), (r * 1.02, hh * 0.85), (r * 0.6, hh * 0.93), (0.0, hh)]
        if STYLE == "toon":
            prof = [(r, 0), (r, hh * 0.86), (r * 0.8, hh * 0.92), (r * 0.35, hh * 0.98), (0.0, hh)]
        bm = lathe(prof, seg)
        if STYLE == "painted":
            K.wonk(bm, 0.04, 2.0)
        z = 0.0
        paint(bm, None, per_vertex=lambda co, n: lin(0xf4f7ff) if (n.z > 0.5 and SCENE == "frost") else mix(
            [c * 0.75 for c in K.P["bark"]], K.P["bark"], co.z / h))
        put(bm, "wood", loc=(x, y + R.uniform(-0.05, 0.05), z), rot=(R.uniform(-0.04, 0.04) + lean, R.uniform(-0.04, 0.04), R.uniform(0, 3)),
            flat=STYLE == "pixel")
        x += r * 2.0
        k += 1
    for zz in (0.6, h * 0.72):                                       # cross beams behind
        segs = [(x0, gap[0]), (gap[1], x1)] if gap else [(x0, x1)]
        for a, b in segs:
            bm = box(b - a, 0.16, 0.18, ((a + b) / 2, 0, zz))
            paint(bm, [c * 0.8 for c in K.P["bark"]], 0.05)
            put(bm, "wood", loc=(0, y + 0.3, 0), bevel=True)


def watchtower(at):
    x, y, z = at
    for sx in (-1, 1):
        for sy in (-1, 1):
            pts = [(Vector((sx * 1.15, sy * 1.15, 0)), 0.17), (Vector((sx * 0.95, sy * 0.95, 4.2)), 0.14)]
            bm = skin(pts, [(0, 1)], 0 if STYLE == "pixel" else 1)
            paint(bm, K.P["bark"], 0.05)
            put(bm, "wood", loc=at, flat=STYLE == "pixel")
    for zz in (1.4, 2.8):                                            # cross braces
        for k in range(4):
            a = k * math.pi / 2
            bm = box(2.2, 0.12, 0.14, (0, 0, 0))
            xf(bm, Matrix.Rotation(0.5 if k % 2 else -0.5, 4, "Y"))
            xf(bm, Matrix.Translation((0, 1.05, zz)))
            xf(bm, Matrix.Rotation(a, 4, "Z"))
            put(paint(bm, [c * 0.8 for c in K.P["bark"]], 0.05), "wood", loc=at)
    if STYLE == "painted":
        bm = box(2.8, 2.8, 0.25, (0, 0, 4.1))
        K.wonk(bm, 0.04)
        put(paint(bm, lin(0xffffff), 0.05), "planks", loc=at, bevel=True)
    else:
        n = SP(painted=1, pixel=9, toon=6)
        for k in range(n):
            bm = box(2.8 / n - 0.03, 2.8, 0.22, (-1.4 + (k + 0.5) * 2.8 / n, 0, 4.1))
            put(paint(bm, jit(K.P["wood"], 0.07), 0), "planks", loc=at, bevel=True)
    for k in range(4):                                               # railing
        a = k * math.pi / 2
        bm = box(2.7, 0.1, 0.7, (0, 1.35, 4.35))
        xf(bm, Matrix.Rotation(a, 4, "Z"))
        put(paint(bm, K.P["wood"] if STYLE != "painted" else lin(0xffffff), 0.05), "planks", loc=at, bevel=True)
    for sx in (-1, 1):
        for sy in (-1, 1):
            put(paint(cyl(0.09, 0.09, 1.6, 6, 4.3), K.P["bark"], 0), "wood", loc=(x + sx * 1.2, y + sy * 1.2, z))
    seg = SP(painted=4, pixel=4, toon=4)
    roof = lathe([(2.35, 0), (2.25, 0.12), (0.0, 1.7)], seg)
    xf(roof, Matrix.Rotation(math.pi / 4, 4, "Z"))
    snowy = SCENE == "frost"
    paint(roof, None, per_vertex=lambda co, n: lin(0xf4f7ff) if (snowy and n.z > 0.3) else K.P["slate"])
    put(roof, "roof", loc=(x, y, z + 5.85), bevel=True)
    if snowy:                                                         # snow cap overhang
        cap = lathe([(2.42, 0.02), (2.3, 0.2), (1.0, 1.0), (0.0, 1.75)], seg * (4 if STYLE == "toon" else 1))
        xf(cap, Matrix.Rotation(math.pi / 4, 4, "Z"))
        put(paint(cap, lin(0xf4f7ff) if STYLE != "painted" else lin(0xffffff), 0), "roof", loc=(x, y, z + 5.86), subsurf=1 if STYLE == "toon" else 0)
    K.P["team"] = lin(TEAM["blue"])
    K.banner(Vector((x, y - 1.25, z + 3.9)))
    put(paint(K.flame((0, 0, 0), 0.12), K.P["flame"], 0), "Glow", loc=(x + 1.05, y - 1.05, z + 4.95))
    LIGHTS.append((x + 1.0, y - 1.2, z + 5.0, 0xffa050, 4.0, 6.0))


def ice_cluster(at, n, seed, scale=1.0):
    rr = random.Random(seed)
    for k in range(n):
        h = rr.uniform(0.8, 2.2) * scale * (1.3 if k == 0 else 1)
        r = h * rr.uniform(0.16, 0.22)
        seg = 6
        prof = [(r, 0), (r, h * 0.7), (0.0, h)]
        bm = lathe(prof, seg)
        tilt = (rr.uniform(-0.5, 0.5), rr.uniform(-0.5, 0.5), rr.uniform(0, 3)) if k else (0, 0, 0)
        paint(bm, None, per_vertex=lambda co, nn: mix(lin(0x3f8fd8), lin(0xc8f0ff), co.z / h))
        put(bm, "Ice", loc=Vector(at) + Vector((rr.uniform(-0.5, 0.5), rr.uniform(-0.5, 0.5), -0.15)) * (0 if k == 0 else 1),
            rot=tilt, flat=True)
    LIGHTS.append((at[0], at[1], at[2] + 1.6, 0x7fd0ff, 3.0, 5.0))


def stone_tower_moba(at, team):
    """MOBA defence tower: plinth, drum column, team canopy, floating crystal."""
    x, y, z = at
    smooth = STYLE != "pixel"
    seg = SP(painted=10, pixel=8, toon=24)
    base = lathe([(2.1, 0), (2.1, 0.35), (1.8, 0.45), (1.75, 0.85), (1.55, 0.95), (0.0, 0.95)], seg)
    if STYLE == "painted":
        K.wonk(base, 0.06)
    paint(base, None, fn=lambda f: jit(K.P["stone_l"] if f.normal.z > 0.6 else K.P["stone"], 0.04))
    put(base, "stone", loc=at, bevel=(0.05, 2, 0.5) if smooth else None, flat=not smooth)
    if STYLE == "painted":
        col = lathe([(1.25, 0.9), (1.15, 2.5), (1.0, 4.6), (0.0, 4.6)], 10)
        K.densify(col, 0.7)
        K.wonk(col, 0.07)
        paint(col, None, fn=lambda f: jit(K.P["stone"], 0.04))
        put(col, "stone", loc=at)
    else:
        n = SP(painted=1, pixel=9, toon=5)
        for k in range(n):
            t = k / n
            r = 1.2 - 0.25 * t
            hh = 3.7 / n
            d = lathe([(r, 0.9 + k * hh), (r, 0.9 + (k + 1) * hh - 0.05), (0.0, 0.9 + (k + 1) * hh - 0.05)], seg)
            paint(d, jit(K.P["stone"] if k % 2 else K.P["stone_l"], 0.03), 0)
            put(d, "stone", loc=at, bevel=True, flat=not smooth)
    ring = lathe([(1.55, 4.55), (1.7, 4.75), (1.6, 4.95), (0.0, 4.95)], seg)
    paint(ring, None, fn=lambda f: jit(K.P["stone_l"], 0.03))
    put(ring, "stone", loc=at, bevel=True, flat=not smooth)
    tc = lin(TEAM[team])
    for k in range(6):                                               # canopy fins in team colour
        a = k / 6 * math.tau
        pts = [(Vector((math.cos(a) * 1.4, math.sin(a) * 1.4, 4.9)), 0.12), (Vector((math.cos(a) * 1.6, math.sin(a) * 1.6, 5.8)), 0.1),
               (Vector((math.cos(a) * 1.0, math.sin(a) * 1.0, 6.9)), 0.05)]
        put(paint(skin(pts, [(0, 1), (1, 2)], 1 if smooth else 0), K.P["gold"], 0), "plain", loc=at, flat=not smooth)
        fin = bmesh.new()
        v = [fin.verts.new(p) for p in ((math.cos(a - 0.35) * 1.45, math.sin(a - 0.35) * 1.45, 4.95), (math.cos(a + 0.35) * 1.45, math.sin(a + 0.35) * 1.45, 4.95),
                                        (math.cos(a) * 1.25, math.sin(a) * 1.25, 6.1))]
        fin.faces.new(v)
        put(paint(fin, tc, 0), "plain", loc=at, solidify=0.06)
    cr = bmesh.new()
    bmesh.ops.create_cone(cr, cap_ends=True, segments=6, radius1=0.55, radius2=0.0, depth=1.5)
    xf(cr, Matrix.Translation((0, 0, 0.75)))
    bot = bmesh.new()
    bmesh.ops.create_cone(bot, cap_ends=True, segments=6, radius1=0.0, radius2=0.55, depth=0.8)
    xf(bot, Matrix.Translation((0, 0, -0.4)))
    put(paint(aa.merge(cr, bot), mix(tc, [1, 1, 1], 0.35), 0), "Glow", loc=(x, y, z + 7.0), flat=True)
    LIGHTS.append((x, y, z + 7.0, TEAM[team], 6.0, 10.0))
    K.P["team"] = tc
    K.banner(Vector((x, y - 1.25, z + 4.4)))


def aoe_ring(at, r, colour, w=0.08):
    seg = 48
    bm = bmesh.new()
    ins = [bm.verts.new(((r - w) * math.cos(a), (r - w) * math.sin(a), 0)) for a in (k / seg * math.tau for k in range(seg))]
    out = [bm.verts.new(((r + w) * math.cos(a), (r + w) * math.sin(a), 0)) for a in (k / seg * math.tau for k in range(seg))]
    for k in range(seg):
        bm.faces.new((ins[k], out[k], out[(k + 1) % seg], ins[(k + 1) % seg]))
    for k in range(8):                                               # rune ticks
        a = k / 8 * math.tau
        t = [bm.verts.new(((r - 0.35) * math.cos(a + s * 0.05), (r - 0.35) * math.sin(a + s * 0.05), 0)) for s in (-1, 1)]
        t += [bm.verts.new(((r - 0.1) * math.cos(a + s * 0.09), (r - 0.1) * math.sin(a + s * 0.09), 0)) for s in (1, -1)]
        bm.faces.new(t)
    put(paint(bm, lin(colour), 0), "Glow", loc=(at[0], at[1], at[2] + 0.06), solidify=0.02)


def obsidian(at, seed, scale=1.0):
    rr = random.Random(seed)
    for k in range(rr.randint(3, 5)):
        h = rr.uniform(0.7, 2.0) * scale
        r = h * 0.22
        bm = lathe([(r, 0), (r * 0.8, h * 0.55), (0.0, h)], SP(painted=5, pixel=4, toon=5))
        paint(bm, None, per_vertex=lambda co, nn: mix(lin(0x1c1626), lin(0x5a3f7a), max(0.0, nn.z) * 0.6 + co.z / h * 0.4))
        put(bm, "plain", loc=Vector(at) + Vector((rr.uniform(-0.6, 0.6), rr.uniform(-0.6, 0.6), -0.1)),
            rot=(rr.uniform(-0.45, 0.45), rr.uniform(-0.45, 0.45), rr.uniform(0, 3)), flat=True)


def pillar(at, h, broken=False, top_moss=True):
    seg = SP(painted=8, pixel=8, toon=16)
    if STYLE == "painted":
        bm = lathe([(0.55, 0), (0.42, 0.25), (0.38, h - 0.3), (0.5, h - 0.15), (0.5, h), (0.0, h)], seg)
        K.densify(bm, 0.6)
        K.wonk(bm, 0.05)
        paint(bm, None, fn=K.stone_colour(top_moss))
        put(bm, "stone", loc=at, bevel=True)
        return
    put(paint(lathe([(0.6, 0), (0.6, 0.28), (0.45, 0.32), (0.0, 0.32)], seg), K.P["stone_l"], 0.04), "stone", loc=at, bevel=True, flat=STYLE == "pixel")
    n = max(2, round(h / SP(painted=1, pixel=0.45, toon=0.9)))
    for k in range(n):
        hh = (h - 0.6) / n
        r = 0.4 * R.uniform(0.95, 1.02)
        d = lathe([(r, 0.32 + k * hh), (r, 0.32 + (k + 1) * hh - 0.04), (0.0, 0.32 + (k + 1) * hh - 0.04)], seg)
        xf(d, Matrix.Translation((R.uniform(-0.02, 0.02), R.uniform(-0.02, 0.02), 0)))
        paint(d, None, fn=K.stone_colour(top_moss))
        put(d, "stone", loc=at, bevel=True, flat=STYLE == "pixel")
    if not broken:
        put(paint(box(1.1, 1.1, 0.28, (0, 0, h - 0.28)), K.P["stone_l"], 0.04), "stone", loc=at, bevel=True)


def mushrooms(at, seed, colour=0x5fe0ff):
    rr = random.Random(seed)
    for k in range(rr.randint(4, 6)):
        h = rr.uniform(0.2, 0.55)
        p = Vector(at) + Vector((rr.uniform(-0.5, 0.5), rr.uniform(-0.5, 0.5), 0))
        put(paint(cyl(0.04, 0.035, h, 6, 0), lin(0xe8e0d0), 0), "plain", loc=p)
        cap = lathe([(0.0, h - 0.02), (h * 0.45, h - 0.02), (h * 0.4, h + 0.06), (h * 0.2, h + h * 0.28), (0.0, h + h * 0.3)], SP(painted=10, pixel=6, toon=16))
        put(paint(cap, lin(colour), 0), "Glow", loc=p)
    LIGHTS.append((at[0], at[1], at[2] + 0.6, colour, 2.0, 3.5))


# ------------------------------------------------------------------ characters (chars.py; skipped if absent)
NOCHARS = "--nochars" in ARGS
CHARS = []       # (kind, team, x, y, z, facing) for sprite billboards in the viewer


def ch(fn, *a):
    at, facing = a[0], a[1]
    team = a[2] if len(a) > 2 and isinstance(a[2], str) else "neutral"
    CHARS.append((fn, team, round(at[0], 3), round(at[1], 3), round(at[2], 3), round(facing, 3)))
    if NOCHARS:
        return
    if chars is None or not hasattr(chars, fn):
        print("CHAR missing:", fn)
        return
    getattr(chars, fn)(*a)


FACE_CAM = -math.pi / 2          # front (+X) turned toward the camera (Blender -Y)


# ------------------------------------------------------------------ scenes
def scene_frost():
    set_palette(dict(stone=0x8e96ad, stone_l=0xa9b0c4, stone_d=0x666d82, moss=0xf2f6ff, bark=0x5c4436, leaves=0x2d5a52, leaves_l=0x4f8a74,
                     wood=0x7a5a40, slate=0x5a6478, iron=0x3b3f4a, gold=0xd9aa4a, flame=0xffb050, team=TEAM["blue"]),
                dict(stone=0xe8ecf4, stone_l=0xf2f4fa, stone_d=0xc8ccd8, moss=0xffffff, bark=0xffffff, leaves=0xd8e4e0, leaves_l=0xffffff,
                     slate=0xffffff))
    path_y = lambda x: 0.9 * math.sin(x * 0.25) - 0.6  # noqa: E731
    POND, FIRE = (7.6, -4.6, 3.3, 2.2), (-3.0, -2.0)

    def pond_d(x, y):
        return math.hypot((x - POND[0]) / POND[2], (y - POND[1]) / POND[3])

    def mask(x, y):
        m = smooth01(1.9, 1.1, abs(y - path_y(x)) + 0.35 * n2(x, y, 0.8))
        return max(m, smooth01(3.0, 2.2, math.hypot(x - FIRE[0], y - FIRE[1])))

    def h(x, y):
        z = 0.28 * n2(x, y, 0.18, 3) + 0.12 * n2(x, y, 0.5, 7)
        z += 0.5 * smooth01(5.5, 9.0, abs(y - 0.5)) * (0.5 + 0.5 * n2(x, y, 0.3, 1))     # drifts toward the edges
        z *= 1 - mask(x, y) * 0.85
        pd = pond_d(x, y)
        if pd < 1.25:
            z = mix([z], [-0.3], smooth01(1.25, 0.95, pd))[0]
        return z

    ground(h, mask, ground_col((0xe6ecf6, 0xc9d4ea, 0xf4f6ff), (0x8a7058, 0x6e5a48)))
    disc("Ice", POND[0], POND[1], POND[2] * 1.02, POND[3] * 1.02, -0.17, 0x7fc4e8)
    for k in range(16):
        a = k / 16 * math.tau + R.uniform(-0.1, 0.1)
        x, y = POND[0] + math.cos(a) * POND[2] * 1.05, POND[1] + math.sin(a) * POND[3] * 1.05
        if R.random() < 0.7:
            rock(R.uniform(0.2, 0.42) * (0.7 if STYLE == "pixel" else 1), (x, y, h(x, y) - 0.05))
    stake_row(-13.0, 13.0, 6.4, 2.6, gap=(1.0, 3.6))
    for gx in (0.75, 3.85):                                          # gate posts with banners
        put(paint(cyl(0.3, 0.26, 3.6, SP(painted=6, pixel=6, toon=12), 0), K.P["bark"], 0.05), "wood", loc=(gx, 6.4, 0))
        put(paint(K.flame((0, 0, 0), 0.13), K.P["flame"], 0), "Glow", loc=(gx, 6.4, 3.75))
    LIGHTS.append((2.3, 6.0, 3.6, 0xffa050, 4.0, 6.0))
    K.P["team"] = lin(TEAM["blue"])
    K.banner(Vector((0.75, 6.05, 3.3)))
    K.banner(Vector((3.85, 6.05, 3.3)))
    watchtower((-8.6, 8.0, 0))
    campfire((FIRE[0], FIRE[1], 0.0))
    tent((-6.4, -3.8, 0), 0.5, 0x3f6fc8)
    tent((-0.3, 0.9, 0), -0.4, 0x8a4038)
    for p, rz in (((-5.2, -0.9, 0), 0.3), ((-4.6, -0.3, 0), 0.9), ((-0.8, -3.9, 0), 0.2)):
        crate(p, rz)
    for p in ((-5.8, -1.4, 0), (-1.6, 2.2, 0), (0.2, -4.2, 0)):
        barrel(p)
    ice_cluster((10.8, 2.6, h(10.8, 2.6)), 6, 4, 1.1)
    ice_cluster((-11.0, -6.0, h(-11.0, -6.0)), 5, 9, 0.9)
    ice_cluster((5.0, 4.6, h(5.0, 4.6)), 3, 2, 0.7)
    ok_tree = lambda x, y: mask(x, y) < 0.05 and pond_d(x, y) > 1.45 and abs(y - 6.4) > 1.2 and not (-11 < x < -6 and 6 < y) and math.hypot(x - 10.8, y - 2.6) > 2  # noqa: E731
    for k in range(SP(painted=12, pixel=14, toon=11)):
        p = place(lambda x, y: ok_tree(x, y) and (abs(y) > 3.0 or abs(x) > 9) and math.hypot(x + 3, y + 2) > 4.5
                  and not (-8.5 < x < 2.5 and y < -2.5))                 # keep the close camera's view of the camp clear
        if p:
            pine((p[0], p[1], h(*p)), R.uniform(3.2, 5.4), R.randint(0, 999), snow=True)
    for x in (-12.0, -9.5, -5.0, -2.0, 6.0, 8.5, 11.5):                # dense pine row behind the palisade
        pine((x + R.uniform(-0.5, 0.5), 8.3 + R.uniform(-0.3, 0.6), 0.3), R.uniform(4.5, 6.0), R.randint(0, 999), snow=True)
    for k in range(SP(painted=10, pixel=22, toon=10)):
        p = place(lambda x, y: ok_tree(x, y))
        if p:
            rock(R.uniform(0.25, 0.6) if STYLE != "pixel" else R.uniform(0.15, 0.4), (p[0], p[1], h(*p) - 0.05))
    ch("knight", (-1.8, -3.4, 0.0), FACE_CAM + 0.55, "blue")
    ch("mage", (-4.7, -1.2, 0.0), FACE_CAM - 0.3, "blue")
    return h


def scene_forge():
    set_palette(dict(stone=0x5a5662, stone_l=0x726c78, stone_d=0x3a3640, moss=0x6a4a3a, bark=0x2a2422, leaves=0x3a3030, leaves_l=0x4a3a36,
                     wood=0x5a4030, slate=0x3a3448, iron=0x2a2c34, gold=0xd9aa4a, flame=0xffa040, team=TEAM["red"]),
                dict(stone=0x9a929c, stone_l=0xaaa2ac, stone_d=0x7a7480, moss=0xa08070, bark=0x5a5050, slate=0x9a92a8))
    riv = lambda x: 1.4 + 1.6 * math.sin(x * 0.22 + 0.4) - 0.12 * x  # noqa: E731
    RW = 1.35
    path_y = lambda x: 0.55 * x - 0.6  # noqa: E731

    def mask(x, y):
        return smooth01(1.8, 1.0, abs(y - path_y(x)) * 0.876 + 0.3 * n2(x, y, 0.9))

    def h(x, y):
        z = 0.3 * n2(x, y, 0.2, 2) + 0.1 * n2(x, y, 0.7, 9)
        z += 0.4 * smooth01(6, 9.5, abs(y)) + 0.3 * smooth01(10, 13, abs(x))
        z *= 1 - mask(x, y) * 0.8
        d = abs(y - riv(x))
        if d < RW + 0.9:
            z = mix([z], [-0.6], smooth01(RW + 0.9, RW - 0.2, d))[0]
        return z

    ground(h, mask, ground_col((0x34303a, 0x2a2630, 0x3e3844), (0x4a4038, 0x3a322c), dark=0.4))
    ribbon("Lava", riv, -HX + 0.3, HX - 0.3, RW + 0.35, -0.32, 80, 0xff6a20)
    for k in range(9):
        x = -12 + k * 3 + R.uniform(-0.6, 0.6)
        LIGHTS.append((x, riv(x), 0.4, 0xff6a20, 5.0, 6.0))
    # bridge along the path over the river
    bx = 2.55
    for _ in range(20):
        bx = bx - (path_y(bx) - riv(bx)) / (0.55 - (1.6 * 0.22 * math.cos(bx * 0.22 + 0.4) - 0.12))
    by = path_y(bx)
    ang = math.atan(0.55)
    n = SP(painted=5, pixel=9, toon=6)
    L = 5.2
    for k in range(n):
        t = (k + 0.5) / n
        u = (t - 0.5) * L
        zc = 0.55 * math.sin(math.pi * t) + 0.1
        sl = box(L / n - (0.03 if STYLE != "painted" else 0.0), 2.4, 0.4, (u, 0, zc - 0.2))
        xf(sl, Matrix.Translation((0, 0, 0)))
        paint(sl, None, fn=lambda f: jit(K.P["stone_l"] if f.normal.z > 0.6 else K.P["stone"], 0.05))
        put(sl, "stone", loc=(bx, by, 0), rot=(0, -math.cos(math.pi * t) * 0.35 * math.pi / n * 2.0, ang), bevel=True)
        for s in (-1, 1):
            pp = box(L / n - 0.05, 0.3, 0.45, (u, s * 1.1, zc + 0.2))
            paint(pp, None, fn=K.stone_colour(False))
            put(pp, "stone", loc=(bx, by, 0), rot=(0, 0, ang), bevel=True)
    for s in (-1, 1):
        for e in (-1, 1):
            p = Vector((bx, by, 0)) + Matrix.Rotation(ang, 3, "Z") @ Vector((e * (L / 2 + 0.2), s * 1.25, 0))
            put(paint(box(0.5, 0.5, 1.25, (0, 0, 0)), K.P["stone_d"], 0.04), "stone", loc=p, rot=(0, 0, ang), bevel=True)
            put(paint(K.flame((0, 0, 0), 0.12), K.P["flame"], 0), "Glow", loc=p + Vector((0, 0, 1.38)))
    # the forge: three walls, slanted roof, chimney, furnace mouth, anvil
    fx, fy = -7.6, 5.2
    K.wall_piece(5.2, 0.7, 2.8, (fx, fy + 1.6, 0))
    K.wall_piece(3.3, 0.7, 2.8, (fx - 2.6, fy, 0), math.pi / 2)
    K.wall_piece(3.3, 0.7, 2.8, (fx + 2.6, fy, 0), math.pi / 2)
    rf = box(6.0, 4.2, 0.3, (0, 0, 0))
    if STYLE == "painted":
        K.wonk(rf, 0.05)
    paint(rf, K.P["slate"], 0.05)
    put(rf, "roof", loc=(fx, fy + 0.2, 3.05), rot=(-0.28, 0, 0), bevel=True)
    K.wall_piece(1.4, 1.4, 5.6, (fx + 1.3, fy + 1.7, 0))
    put(paint(K.flame((0, 0, 0), 0.32), lin(0xff7a2a), 0), "Glow", loc=(fx + 1.3, fy + 1.7, 5.7))
    mouth = bmesh.new()
    vs = [mouth.verts.new(p) for p in ((-0.6, 0, 0.3), (0.6, 0, 0.3), (0.6, 0, 1.2), (0.0, 0, 1.55), (-0.6, 0, 1.2))]
    mouth.faces.new(vs)
    put(paint(mouth, lin(0xff8a30), 0), "Glow", loc=(fx + 0.0, fy + 1.2, 0), solidify=0.05)
    LIGHTS.append((fx, fy + 0.2, 1.2, 0xff7a30, 9.0, 8.0))
    av = aa.merge(box(0.5, 0.35, 0.5, (0, 0, 0)), box(1.0, 0.42, 0.25, (0.1, 0, 0.5)), box(0.7, 0.5, 0.18, (0, 0, -0.05)))
    for v in av.verts:
        if v.co.x > 0.5 and v.co.z > 0.5:
            v.co.y *= 0.4
    put(paint(av, K.P["iron"], 0), "plain", loc=(fx + 1.6, fy - 1.9, 0.05), rot=(0, 0, 0.4), bevel=(0.02, 1, 0.5))
    put(paint(box(1.1, 0.9, 0.5, (0, 0, 0)), lin(0x5a4030), 0.05), "planks", loc=(fx + 1.6, fy - 1.9, 0.0), rot=(0, 0, 0.4), bevel=True)
    put(paint(K.flame((0, 0, 0), 0.07), lin(0xffc060), 0), "Glow", loc=(fx + 1.75, fy - 1.85, 0.85))
    barrel((fx - 1.2, fy - 1.6, 0))
    crate((fx - 2.3, fy - 2.4, 0), 0.4)
    crate((fx - 1.9, fy - 3.2, 0), 1.1, 0.55)
    # monolith with glowing runes
    ox, oy = 8.4, 5.6
    mono = box(1.3, 1.0, 4.6, (0, 0, 0))
    for v in mono.verts:
        if v.co.z > 4:
            v.co.x *= 0.6
            v.co.y *= 0.6
    K.densify(mono, 0.8)
    if STYLE == "painted":
        K.wonk(mono, 0.06)
    paint(mono, None, fn=K.stone_colour(False))
    put(mono, "stone", loc=(ox, oy, h(ox, oy) - 0.2), rot=(0.05, -0.04, 0.3), bevel=True)
    for k in range(4):
        rn = box(0.5, 0.06, 0.12 if k % 2 else 0.4, (0, -0.52, 0.9 + k * 0.85))
        put(paint(rn, lin(0xff8a30), 0), "Glow", loc=(ox, oy, h(ox, oy) - 0.2), rot=(0.05, -0.04, 0.3))
    LIGHTS.append((ox + 0.3, oy - 1.2, 2.0, 0xff7a30, 3.0, 5.0))
    for p in ((-3.8, -2.7), (0.5, -0.6), (6.8, 3.2), (9.8, 4.6)):
        K.brazier(p)
        LIGHTS.append((p[0], p[1], 1.8, 0xffa050, 3.0, 5.0))
    ok = lambda x, y: mask(x, y) < 0.05 and abs(y - riv(x)) > RW + 1.0 and not (-11 < x < -4 and 3 < y < 8.5) and math.hypot(x - ox, y - oy) > 1.5  # noqa: E731
    for k in range(9):
        p = place(ok)
        if p:
            obsidian((p[0], p[1], h(*p)), R.randint(0, 999), R.uniform(0.8, 1.4))
    for k in range(3):
        p = place(lambda x, y: ok(x, y) and abs(y) > 4)
        if p:
            K.P["bark"] = lin(0x241e1e) if STYLE != "painted" else lin(0x6a5a58)
            K.tree((p[0], p[1], h(*p)), R.uniform(3.0, 4.0), dead=True, seed=R.randint(0, 99))
    for k in range(SP(painted=14, pixel=30, toon=14)):
        p = place(ok)
        if p:
            rock(R.uniform(0.2, 0.55) if STYLE != "pixel" else R.uniform(0.12, 0.38), (p[0], p[1], h(*p) - 0.05))
    ch("knight", (fx + 2.6, fy - 3.4, 0.0), FACE_CAM + 0.8, "red")
    ch("golem", (5.2, -4.6, h(5.2, -4.6)), math.pi * 0.85, (1.0, 0.35, 0.05))
    ch("swordswoman", (1.9, -5.0, 0.0), -0.2, "red")
    return h


def scene_jungle():
    set_palette(dict(stone=0xc89a6a, stone_l=0xd8b080, stone_d=0x9a7050, moss=0x5f9a3a, bark=0x6a5040, leaves=0x2f7a3a, leaves_l=0x8fcc4a,
                     wood=0x6b4f3a, slate=0x3f8a6a, iron=0x3b3f4a, gold=0xf0c050, flame=0xffb050, team=TEAM["red"], reed=0x7d9a48),
                dict(stone=0xffffff, stone_l=0xffffff, stone_d=0xd8d0c8, moss=0xc0dca0, bark=0xffffff, leaves=0xe0f0d0, leaves_l=0xffffff,
                     slate=0xd0f0e0))
    POOL = (-7.4, -3.6, 3.0, 2.0)
    TX, TY = 2.4, 5.6

    def pool_d(x, y):
        return math.hypot((x - POOL[0]) / POOL[2], (y - POOL[1]) / POOL[3])

    def mask(x, y):
        m = smooth01(1.6, 0.9, abs(x - (TX + 0.6 * math.sin(y * 0.3))) + 0.3 * n2(x, y, 0.9)) * smooth01(-9.5, -8.0, y) * smooth01(3.6, 2.6, y)
        return max(m, smooth01(3.4, 2.6, math.hypot((x - TX) / 1.5, y - 1.6)))

    def h(x, y):
        z = 0.22 * n2(x, y, 0.2, 4) + 0.1 * n2(x, y, 0.6, 2)
        z *= 1 - mask(x, y) * 0.9
        pd = pool_d(x, y)
        if pd < 1.3:
            z = mix([z], [-0.55], smooth01(1.3, 0.9, pd))[0]
        return z

    ground(h, mask, ground_col((0x4f8a3a, 0x3f7032, 0x86b65a), (0xb89a72, 0x9a8060)))
    disc("Water", POOL[0], POOL[1], POOL[2] * 1.03, POOL[3] * 1.03, -0.3, 0x1f5a5a)
    for k in range(7):                                               # lily pads
        a, rr_ = R.uniform(0, math.tau), R.uniform(0.2, 0.75)
        x, y = POOL[0] + math.cos(a) * POOL[2] * rr_, POOL[1] + math.sin(a) * POOL[3] * rr_
        pad = lathe([(0.0, 0.0), (R.uniform(0.25, 0.4), 0.0), (0.0, 0.02)], SP(painted=10, pixel=7, toon=16))
        pad.faces.ensure_lookup_table()
        bmesh.ops.delete(pad, geom=[f for f in pad.faces if f.normal.z < -0.5], context="FACES")
        put(paint(pad, lin(0x4f9a3a), 0.08), "plain", loc=(x, y, -0.28))
        if k % 3 == 0:
            put(paint(aa.ico(0.08, 1), lin(0xf0a0c8), 0), "plain", loc=(x, y, -0.2))
    for k in range(14):
        a = k / 14 * math.tau
        x, y = POOL[0] + math.cos(a) * POOL[2] * 1.07, POOL[1] + math.sin(a) * POOL[3] * 1.07
        if R.random() < 0.6:
            rock(R.uniform(0.2, 0.45) * (0.7 if STYLE == "pixel" else 1), (x, y, h(x, y) - 0.05))
        elif R.random() < 0.6:
            K.reeds(Vector((x, y, h(x, y))))
    # step pyramid shrine
    tiers = [(9.0, 6.0, 1.15), (7.2, 4.8, 1.05), (5.4, 3.6, 1.0), (3.6, 2.6, 0.9)]
    z = 0.0
    for k, (sx, sy, sz) in enumerate(tiers):
        K.wall_piece(sx, sy, sz, (TX, TY + k * 0.25, z))
        z += sz
    ztop = z
    steps = SP(painted=8, pixel=14, toon=10)
    for k in range(steps):
        t = k / steps
        st = box(2.4, 0.9 * 4.1 / steps * 1.6, ztop / steps + 0.02, (0, 0, 0))
        paint(st, None, fn=K.stone_colour(False))
        put(st, "stone", loc=(TX, TY - 3.0 - 0.45 + t * 3.8, t * ztop), bevel=True)
    for s in (-1, 1):                                                # stair balustrade
        ramp_ = box(0.55, 4.3, 0.5, (0, 0, 0))
        paint(ramp_, None, fn=K.stone_colour())
        put(ramp_, "stone", loc=(TX + s * 1.5, TY - 1.45, ztop / 2 - 0.1), rot=(math.atan2(ztop, 3.8), 0, 0), bevel=True)
        put(paint(aa.ico(0.35, 2 if STYLE == "toon" else 1), K.P["stone_l"], 0.04), "stone", loc=(TX + s * 1.5, TY - 3.6, 0.45))
    for sx in (-1, 1):                                               # shrine on top
        for sy in (-1, 1):
            pillar((TX + sx * 1.2, TY + 0.75 + sy * 0.8, ztop), 1.9, top_moss=False)
    roof = lathe([(2.3, 0), (2.2, 0.2), (0.0, 1.6)], 4)
    xf(roof, Matrix.Rotation(math.pi / 4, 4, "Z") @ Matrix.Diagonal((1.0, 0.85, 1, 1)))
    paint(roof, None, per_vertex=lambda co, n: mix(K.P["slate"], K.P["moss"], 0.3 * (0.5 + 0.5 * noise.noise(co * 2))))
    put(roof, "roof", loc=(TX, TY + 0.75, ztop + 1.9), bevel=True)
    put(paint(aa.ico(0.45, 2), lin(0x6fffb0), 0), "Glow", loc=(TX, TY + 0.75, ztop + 0.9))
    LIGHTS.append((TX, TY + 0.2, ztop + 1.0, 0x6fffb0, 5.0, 7.0))
    for sx in (-1, 1):                                               # braziers flanking the stairs
        K.brazier((TX + sx * 2.6, TY - 4.6))
        LIGHTS.append((TX + sx * 2.6, TY - 4.6, 1.8, 0xffa050, 3.0, 5.0))
    # idol head
    ix, iy = -9.6, 4.6
    hd = blob(1.2, (0, 0, 0), 2, 0.08, 1.0, 1.15, 3)
    for v in hd.verts:
        if v.co.x > 0.6:
            v.co.x = 0.6 + (v.co.x - 0.6) * 0.35
    paint(hd, None, per_vertex=K.rock_colour)
    put(hd, "stone", loc=(ix, iy, 0.9), rot=(0, 0.1, -1.15), bevel=None, subsurf=1 if STYLE == "toon" else 0, flat=STYLE == "pixel")
    for s in (-1, 1):
        e = Vector((ix, iy, 0.9)) + Matrix.Rotation(-1.15, 3, "Z") @ Vector((0.85, s * 0.42, 0.35))
        put(paint(box(0.12, 0.32, 0.14, (0, 0, 0)), lin(0x6fffb0), 0), "Glow", loc=e, rot=(0, 0, -1.15))
    for p, h_, br in (((-4.6, 2.6), 2.8, False), ((-2.8, 4.4), 1.6, True), ((8.6, 2.2), 2.2, True), ((10.2, -1.6), 3.0, False)):
        pillar((p[0], p[1], h(*p) - 0.05), h_, br)
    fp = box(2.6, 0.8, 0.8, (0, 0, 0))                                 # fallen pillar
    if STYLE == "toon":
        fp = lathe([(0.42, -1.3), (0.42, 1.3), (0.0, 1.3)], 16)
        xf(fp, Matrix.Rotation(math.pi / 2, 4, "Y"))
    paint(fp, None, fn=K.stone_colour())
    put(fp, "stone", loc=(6.2, -0.8, 0.35), rot=(0, 0, 0.6), bevel=True)
    ok = lambda x, y: mask(x, y) < 0.05 and pool_d(x, y) > 1.4 and not (TX - 5.2 < x < TX + 5.2 and TY - 4.8 < y < TY + 3.5) and math.hypot(x - ix, y - iy) > 2.0  # noqa: E731
    for k in range(SP(painted=6, pixel=7, toon=6)):
        p = place(lambda x, y: ok(x, y) and (abs(x) > 6 or abs(y) > 6))
        if p:
            palm((p[0], p[1], h(*p) - 0.05), R.uniform(4.2, 5.8), R.uniform(0.15, 0.35), R.randint(0, 999))
    for p in ((-12.0, 8.0), (12.0, 7.5)):
        K.tree((p[0], p[1], h(*p)), 4.2, seed=R.randint(0, 99))
    for k in range(SP(painted=10, pixel=13, toon=10)):
        p = place(ok)
        if p:
            leaf_plant((p[0], p[1], h(*p)), R.uniform(0.9, 1.5), R.randint(0, 999))
    for p in ((-5.2, -6.4), (7.6, -6.8), (-11.4, 0.6)):
        if ok(*p):
            mushrooms((p[0], p[1], h(*p)), R.randint(0, 99))
    for k in range(SP(painted=8, pixel=20, toon=8)):
        p = place(ok)
        if p:
            rock(R.uniform(0.2, 0.5) if STYLE != "pixel" else R.uniform(0.12, 0.35), (p[0], p[1], h(*p) - 0.05))
    grass_points(lambda x, y: ok(x, y) and mask(x, y) < 0.02, h, GRASS_N)
    ch("golem", (6.6, -3.0, h(6.6, -3.0)), FACE_CAM - 0.6, (0.25, 1.0, 0.45))
    ch("mage", (-2.2, -3.6, h(-2.2, -3.6)), FACE_CAM + 0.7, "red")
    return h


def scene_lane():
    set_palette(dict(stone=0x9aa0b0, stone_l=0xb4b9c6, stone_d=0x707688, moss=0x6f9a4a, bark=0x5e4a3e, leaves=0x3a7a42, leaves_l=0x7cbf52,
                     wood=0x6b4f3a, slate=0x4f5ca8, iron=0x3b3f4a, gold=0xf0c050, flame=0xffb050, team=TEAM["blue"]),
                dict(stone=0xf0f0f2, stone_l=0xffffff, stone_d=0xd0d0d6, moss=0xc0d8a0, bark=0xffffff, leaves=0xffffff, leaves_l=0xffffff,
                     slate=0xffffff))
    LK = 0.42
    lane_d = lambda x, y: abs(y - LK * x) * math.cos(math.atan(LK))  # noqa: E731
    LW = 2.6

    def mask(x, y):
        return smooth01(LW + 0.4, LW - 0.4, lane_d(x, y) + 0.45 * n2(x, y, 0.7, 2))

    def h(x, y):
        z = 0.18 * n2(x, y, 0.25, 6) + 0.08 * n2(x, y, 0.8, 1)
        return z * (1 - mask(x, y) * 0.9)

    ground(h, mask, ground_col((0x5f9a4a, 0x4a8040, 0x8cc05a), (0xb08c62, 0x9a7a56)))
    ln = Vector((1, LK, 0)).normalized()
    nrm = Vector((-ln.y, ln.x, 0))
    tb = ln * -9.0 + nrm * -(LW + 1.6)
    tr = ln * 9.0 + nrm * (LW + 1.6)
    stone_tower_moba((tb.x, tb.y, 0), "blue")
    stone_tower_moba((tr.x, tr.y, 0), "red")
    # jungle walls (low ridges) shaping the lane
    for (x0, y0, rz, L_) in ((-6.0, 4.0, 0.42, 6.0), (1.5, 6.6, 0.3, 5.0), (3.0, -5.8, 0.42, 6.5), (-3.8, -8.0, 0.2, 4.0)):
        K.wall_piece(L_, 1.3, 1.4, (x0, y0, 0), rz, jagged=0.35)
    ok = lambda x, y: lane_d(x, y) > LW + 0.9 and (Vector((x, y, 0)) - tb).length > 3 and (Vector((x, y, 0)) - tr).length > 3  # noqa: E731
    for p in ((-10.5, 6.5), (-3.5, 7.8), (6.5, 8.0), (11.0, -2.0), (9.8, -7.0), (-11.8, -0.2)):
        if ok(*p):
            K.tree((p[0], p[1], h(*p)), R.uniform(3.2, 4.2), seed=R.randint(0, 99))
    for k in range(9):                                               # brush patches
        p = place(lambda x, y: ok(x, y) and lane_d(x, y) < LW + 4 and not (-5 < x < 5 and y < -3))
        if p:
            K.bush((p[0], p[1], h(*p)), R.uniform(0.8, 1.1))
    for k in range(SP(painted=10, pixel=24, toon=10)):
        p = place(ok)
        if p:
            rock(R.uniform(0.2, 0.5) if STYLE != "pixel" else R.uniform(0.12, 0.35), (p[0], p[1], h(*p) - 0.05))
    # skirmish
    for k in range(3):
        p = ln * (-2.6 - k * 0.9) + nrm * (k - 1) * 0.9
        ch("minion", (p.x, p.y, 0.0), math.atan2(ln.y, ln.x), "blue")
        q = ln * (2.0 + k * 0.9) + nrm * (k - 1) * 0.9
        ch("minion", (q.x, q.y, 0.0), math.atan2(-ln.y, -ln.x), "red")
    sw = ln * -1.2 + nrm * -1.4
    ch("swordswoman", (sw.x, sw.y, 0.0), math.atan2(ln.y, ln.x) + 0.3, "blue")
    kn = ln * 3.8 + nrm * 0.4
    ch("knight", (kn.x, kn.y, 0.0), math.atan2(-ln.y, -ln.x) - 0.2, "red")
    mg = ln * -5.6 + nrm * 1.2
    ch("mage", (mg.x, mg.y, 0.0), math.atan2(ln.y, ln.x) - 0.2, "blue")
    rc = ln * 2.9
    aoe_ring((rc.x, rc.y, 0.0), 1.7, 0x5fa8ff)
    put(paint(aa.ico(0.22, 2), lin(0x8fd0ff), 0), "Glow", loc=(ln * -1.0 + nrm * 0.9).to_tuple() if False else ((ln * -1.4 + nrm * 0.9).x, (ln * -1.4 + nrm * 0.9).y, 1.6))
    LIGHTS.append((rc.x, rc.y, 0.6, 0x5fa8ff, 3.0, 4.0))
    rr2 = ln * -2.0 + nrm * -1.0
    aoe_ring((rr2.x, rr2.y, 0.0), 1.0, 0xff6a50, 0.06)
    grass_points(lambda x, y: lane_d(x, y) > LW + 0.3 and (Vector((x, y, 0)) - tb).length > 2.4 and (Vector((x, y, 0)) - tr).length > 2.4, h, GRASS_N)
    return h


def scene_lineup():
    set_palette(dict(stone=0x8a8fa0, stone_l=0xa3a7b6, stone_d=0x6c7184, moss=0x6f8f4a, flag=0x8c8478),
                dict(stone=0xf0f0f2, stone_l=0xffffff, stone_d=0xd8d8dc))
    h = lambda x, y: 0.0  # noqa: E731
    ground(h, lambda x, y: 1.0 if math.hypot(x, y * 1.6) < 8.5 else 0.0, ground_col((0x3a4048, 0x343a42, 0x40464e), (0x8c8478, 0x7a7468)))
    seg = SP(painted=12, pixel=10, toon=32)
    pl = lathe([(7.6, 0), (7.6, 0.25), (7.3, 0.32), (0.0, 0.32)], seg)
    xf(pl, Matrix.Diagonal((1.0, 0.45, 1, 1)))
    paint(pl, None, fn=lambda f: jit(K.P["stone_l"] if f.normal.z > 0.6 else K.P["stone"], 0.03))
    put(pl, "stone", loc=(0, 0.6, 0), bevel=(0.05, 2, 0.5))
    z = 0.32
    ch("minion", (-5.6, -0.4, z), FACE_CAM + 0.35, "blue")
    ch("swordswoman", (-3.2, 0.2, z), FACE_CAM + 0.2, "blue")
    ch("golem", (0.0, 1.4, z), FACE_CAM, (0.25, 1.0, 0.45))
    ch("knight", (3.2, 0.2, z), FACE_CAM - 0.2, "red")
    ch("mage", (5.6, -0.4, z), FACE_CAM - 0.35, "red")
    LIGHTS.append((0, -4, 4, 0xfff0e0, 2.0, 14.0))
    return h


def main():
    aa.reset()
    h = {"frost": scene_frost, "forge": scene_forge, "jungle": scene_jungle, "lane": scene_lane, "lineup": scene_lineup}[SCENE]()
    joined = K.finalize()
    K.bake_ao(joined)
    tris = {g: sum(len(p.vertices) - 2 for p in o.data.polygons) for g, o in joined.items()}
    print("TRIS", SCENE, STYLE, sum(tris.values()), tris)
    base = os.path.join(OUT, f"scene_{SCENE}_{STYLE}" + ("_nochars" if NOCHARS else ""))
    K.export(joined, base + ".glb")
    with open(base + ".json", "w") as f:
        json.dump({"grass": [c for p in GRASS for c in p], "lights": LIGHTS, "chars": CHARS, "tris": sum(tris.values())}, f)
    print("BUILD_OK", len(GRASS), "grass", len(LIGHTS), "lights")


main()
