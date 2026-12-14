"""Style test (ascend-arena-50z.6): Sunken Cathedral vignette + one stylized hero.

Not a game asset. Builds a ~28 x 20 m corner of the Cathedral biome, then exports two GLBs:
  vignette_flat.glb     per-face flat colours only (today's look)
  vignette_painted.glb  same colours x baked AO x height/moonlight tint, written into vertex colours
and renders one Cycles still (best-case offline reference, e.g. for splash art).

Run: blender -b --factory-startup --python art/style_test/build_vignette.py [-- --no-render]
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import aa  # noqa: E402

OUT = os.path.join(aa.OUT, "style_test")
os.makedirs(OUT, exist_ok=True)
NO_RENDER = "--no-render" in aa.args()
R = random.Random(7)


# ------------------------------------------------------------------ colour helpers
def lin(hexc):
    c = [((hexc >> s) & 255) / 255 for s in (16, 8, 0)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def jit(rgb, j):
    k = 1 + R.uniform(-j, j)
    return [min(1.0, x * k) for x in rgb]


def mix(a, b, t):
    return [x + (y - x) * t for x, y in zip(a, b)]


PAL = {
    "grass": 0x4c6a4b, "grass2": 0x587a46, "moss": 0x6d8a3e, "dirt": 0x5d5546, "mud": 0x363830,
    "stone": 0x7c818b, "stone_l": 0x92959d, "stone_d": 0x5e636d, "stone_m": 0x6c7856,
    "slate": 0x4b5670, "wood": 0x5b4636, "gold": 0xc9a14a, "iron": 0x3a3d44,
    "flame": 0xffb050, "crystal": 0x86d8ff, "team": 0x3f78e0, "water": 0x1f3a44, "reed": 0x7d8a4a,
    "skin": 0xe3b79e, "hair": 0xd9e2ee, "steel": 0x8d95a1, "steel_d": 0x5c636e, "leather": 0x6b4e3a,
    "cloth": 0x4a5263, "blade": 0xd5ecff,
}
P = {k: lin(v) for k, v in PAL.items()}

GROUPS = {"Static": [], "Glow": [], "Water": [], "Hero": [], "HeroGlow": []}


def paint(bm, rgb, j=0.05, fn=None):
    """Per-face colour into a float corner layer 'Col'. fn(face)->rgb overrides."""
    lay = bm.loops.layers.float_color.get("Col") or bm.loops.layers.float_color.new("Col")
    for f in bm.faces:
        c = fn(f) if fn else jit(rgb, j)
        for l in f.loops:
            l[lay] = (*c, 1.0)
    return bm


def put(bm, group, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    me = bpy.data.meshes.new(f"{group}_{len(GROUPS[group])}")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(me.name, me)
    o.location, o.rotation_euler, o.scale = loc, rot, scale
    bpy.context.scene.collection.objects.link(o)
    GROUPS[group].append(o)
    return o


def xf(bm, m):
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def box(sx, sy, sz, at=(0, 0, 0), rz=0.0):
    return aa.block(sx, sy, sz, at, rz)


def cyl(r1, r2, h, n=8, z0=0.0):
    return aa.prism(r1, r2, h, n, z0)


def rock(r, at, squash=0.7):
    bm = aa.ico(r, 1)
    for v in bm.verts:
        v.co *= 1 + R.uniform(-0.22, 0.22)
        v.co.z *= squash
    return xf(bm, Matrix.Translation(at))


# ------------------------------------------------------------------ layout (Blender Z up, metres)
ROAD_K, ROAD_W = 0.45, 2.3                       # road centre line y = 0.45 x, half width
RD = Vector((1, ROAD_K, 0)).normalized()
RN = Vector((-RD.y, RD.x, 0))
CH_A, CH_B, CH_X0, CH_W = -0.8, 3.0, 6.0, 1.0    # water channel y = -0.8 x + 3 for x > 6
CORE = Vector((-11.0, -4.95, 0))


def road_d(x, y):
    return abs(y - ROAD_K * x) * math.cos(math.atan(ROAD_K))


def chan_d(x, y):
    if x < CH_X0 - 0.5:
        return 99
    return abs(y - (CH_A * x + CH_B)) * math.cos(math.atan(CH_A))


# ------------------------------------------------------------------ ground
def ground():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=46, y_segments=34, size=1.0)
    xf(bm, Matrix.Diagonal((15, 11, 1, 1)))
    for v in bm.verts:
        x, y = v.co.x, v.co.y
        v.co.x += R.uniform(-0.15, 0.15)
        v.co.y += R.uniform(-0.15, 0.15)
        v.co.z = R.uniform(-0.05, 0.12) + 0.12 * math.sin(x * 0.7) * math.cos(y * 0.5)
        if road_d(x, y) < ROAD_W + 0.2 or (Vector((x, y, 0)) - CORE).length < 3.6:
            v.co.z = -0.04
        cd = chan_d(x, y)
        if cd < CH_W + 0.35:
            v.co.z = -0.55 if cd < CH_W else -0.2
        if abs(x) > 14.9 or abs(y) > 10.9:      # slab skirt drops into the marsh fog
            v.co.z = -0.9

    def col(f):
        c = f.calc_center_median()
        n = math.sin(c.x * 0.9 + 1.3) * math.cos(c.y * 0.8) + 0.6 * math.sin(c.x * 2.1 - c.y * 1.7)
        if chan_d(c.x, c.y) < CH_W + 0.4:
            return jit(P["mud"], 0.06)
        if road_d(c.x, c.y) < ROAD_W + 0.5:
            return jit(mix(P["dirt"], P["mud"], 0.4), 0.06)
        t = min(1.0, max(0.0, (n + 0.6) / 2.2))
        base = mix(P["grass"], P["grass2"], t * 2) if t < 0.5 else mix(P["grass2"], P["moss"], (t - 0.5) * 2)
        d = math.sin(c.x * 0.35 - 2.0) * math.sin(c.y * 0.45 + 1.0)
        if d > 0.75:
            base = mix(base, P["dirt"], min(1.0, (d - 0.75) * 4))
        return jit(base, 0.025)

    paint(bm, None, fn=col)
    put(bm, "Static")


def flagstones():
    t = 0.92
    for i in range(-20, 21):
        for j in range(-2, 3):
            if R.random() < 0.09:
                continue                              # missing stones
            u = i * t + (0.45 if j % 2 else 0)
            p = RD * u + RN * (j * t * 0.98)
            if abs(p.x) > 14.2 or abs(p.y) > 10.2:
                continue
            h = R.uniform(0.07, 0.16)
            bm = box(t - 0.09, t * 0.98 - 0.09, h, (0, 0, -0.06))
            xf(bm, Matrix.Rotation(R.uniform(-0.05, 0.05), 4, "X") @ Matrix.Rotation(R.uniform(-0.05, 0.05), 4, "Y"))
            mossy = R.random() < 0.22
            base = P["stone_m"] if mossy else (P["stone_l"] if R.random() < 0.3 else P["stone"])
            paint(bm, None, fn=lambda f, b=base: jit(b if f.normal.z > 0.5 else P["stone_d"], 0.05))
            put(bm, "Static", loc=(p.x, p.y, 0), rot=(0, 0, math.atan(ROAD_K) + R.uniform(-0.06, 0.06)))
    # plaza ring around the core
    for ring, (r0, n) in enumerate(((1.6, 10), (2.6, 16), (3.4, 22))):
        for k in range(n):
            if ring == 2 and R.random() < 0.25:
                continue
            a = (k + 0.5 * ring) / n * math.tau
            bm = box(0.85, r0 * math.tau / n - 0.1, R.uniform(0.08, 0.14), (0, 0, -0.06))
            paint(bm, None, fn=lambda f: jit(P["stone"] if f.normal.z > 0.5 else P["stone_d"], 0.05))
            put(bm, "Static", loc=(CORE.x + math.cos(a) * r0, CORE.y + math.sin(a) * r0, 0), rot=(0, 0, a))


def channel():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    put(paint(xf(bm, Matrix.Diagonal((CH_W * 2.1, 14, 1, 1))), P["water"], 0), "Water",
        loc=(10.2, CH_A * 10.2 + CH_B, -0.33), rot=(0, 0, math.atan(CH_A) + math.pi / 2))
    # stone kerb + reeds
    d = Vector((1, CH_A, 0)).normalized()
    nrm = Vector((-d.y, d.x, 0))
    for s in (-1, 1):
        for i in range(12):
            p = Vector((CH_X0, CH_A * CH_X0 + CH_B, 0)) + d * (i * 0.95) + nrm * s * (CH_W + 0.25)
            if abs(p.x) > 14.3 or abs(p.y) > 10.3 or R.random() < 0.2:
                continue
            bm = box(0.85, 0.45, R.uniform(0.25, 0.4), (0, 0, -0.2))
            paint(bm, None, fn=lambda f: jit(P["stone_d"] if f.normal.z < 0.5 else P["stone"], 0.06))
            put(bm, "Static", loc=p, rot=(0, 0, math.atan(CH_A) + R.uniform(-0.1, 0.1)))
            if R.random() < 0.5:
                reeds(p + nrm * s * 0.6)


def reeds(at):
    bm = bmesh.new()
    for k in range(7):
        a = R.uniform(0, math.tau)
        h = R.uniform(0.6, 1.1)
        b = Vector((math.cos(a) * 0.25, math.sin(a) * 0.25, 0))
        lean = Vector((math.cos(a) * 0.25, math.sin(a) * 0.25, h))
        side = Vector((-math.sin(a), math.cos(a), 0)) * 0.05
        v = [bm.verts.new(b - side), bm.verts.new(b + side), bm.verts.new(b + lean)]
        bm.faces.new(v)
    paint(bm, P["reed"], 0.12)
    put(bm, "Static", loc=at)


# ------------------------------------------------------------------ gothic pieces
def pointed_arch(span, rise_z, thick, depth, segs=7):
    """Lancet arch of voussoir blocks in the XZ plane, centred on x=0, springing at z=rise_z."""
    out = []
    r = span                                 # equilateral gothic arch: radius = span
    for side in (-1, 1):
        cx = -side * span / 2                # each half is an arc centred on the opposite springer
        a0 = 0.0
        a1 = math.acos(0.5)                  # meets at the apex
        for k in range(segs):
            t0, t1 = a0 + (a1 - a0) * k / segs, a0 + (a1 - a0) * (k + 1) / segs
            pts = []
            for t in (t0, t1):
                for rr in (r - thick / 2, r + thick / 2):
                    pts.append((cx + side * rr * math.cos(t), rise_z + rr * math.sin(t)))
            bm = bmesh.new()
            vs = []
            for y in (-depth / 2, depth / 2):
                for (x, z) in (pts[0], pts[1], pts[3], pts[2]):
                    vs.append(bm.verts.new((x, y, z)))
            for f in ((0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
                bm.faces.new([vs[i] for i in f])
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            # shrink each voussoir a hair so joints read
            c = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
            for v in bm.verts:
                v.co = c + (v.co - c) * 0.94
            out.append(bm)
    return out


def arch_gate(at, rz, broken=False):
    span, pier_h = 4.6, 3.2
    pieces = []
    for s in (-1, 1):
        h = pier_h * (0.55 if broken and s > 0 else 1.0)
        n = 4
        for k in range(n):
            hh = h / n
            pieces.append(box(0.9 - k * 0.03, 0.9 - k * 0.03, hh * 0.96, (s * (span / 2), 0, k * hh)))
        pieces.append(box(1.15, 1.15, 0.3, (s * span / 2, 0, 0)))         # plinth
    arch = pointed_arch(span, pier_h, 0.55, 0.8)
    if broken:
        arch = arch[:4] + arch[7:9]
    pieces += arch
    for bm in pieces:
        paint(bm, None, fn=lambda f: jit(P["stone_m"] if (f.normal.z > 0.6 and R.random() < 0.6) else
                                         (P["stone"] if R.random() < 0.7 else P["stone_l"]), 0.05))
        put(bm, "Static", loc=at, rot=(0, 0, rz))
    if broken:
        for k in range(5):
            put(paint(rock(R.uniform(0.25, 0.45), (R.uniform(0.5, 3), R.uniform(-1.5, 1.5), 0.1)),
                      P["stone"], 0.08), "Static", loc=at, rot=(0, 0, rz))


def bell_tower(at):
    x, y = at
    parts = []
    parts.append(box(3.6, 3.6, 0.5, (0, 0, 0)))
    parts.append(box(3.0, 3.0, 4.2, (0, 0, 0.5)))
    parts.append(box(3.3, 3.3, 0.3, (0, 0, 4.7)))               # string course
    for sx in (-1, 1):                                          # corner buttresses
        for sy in (-1, 1):
            parts.append(box(0.7, 0.7, 4.0, (sx * 1.45, sy * 1.45, 0.5)))
            parts.append(cyl(0.32, 0.0, 1.2, 4, 4.5).copy() if False else
                         xf(cyl(0.3, 0.0, 1.1, 4, 0), Matrix.Translation((sx * 1.45, sy * 1.45, 4.5))))
    # belfry: four piers + open lancets
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(box(0.6, 0.6, 2.6, (sx * 1.1, sy * 1.1, 5.0)))
    for k in range(2):
        for bm in pointed_arch(1.6, 6.9, 0.3, 2.8, 4):
            parts.append(xf(bm, Matrix.Translation((0, 0, 0)) @ Matrix.Rotation(k * math.pi / 2, 4, "Z")))
    parts.append(box(2.9, 2.9, 0.35, (0, 0, 7.75)))
    for bm in parts:
        paint(bm, None, fn=lambda f: jit(P["stone_l"] if f.normal.z > 0.6 else P["stone"], 0.05))
        put(bm, "Static", loc=(x, y, 0))
    spire = cyl(2.2, 0.05, 3.3, 8, 8.1)
    put(paint(spire, P["slate"], 0.06), "Static", loc=(x, y, 0))
    put(paint(cyl(0.12, 0.06, 0.9, 6, 11.35), P["iron"], 0), "Static", loc=(x, y, 0))
    bell = cyl(0.35, 0.75, 1.1, 10, 5.6)
    put(paint(bell, P["gold"], 0.04), "Static", loc=(x, y, 0))
    put(paint(box(1.9, 0.18, 0.18, (0, 0, 6.75)), P["wood"], 0.05), "Static", loc=(x, y, 0))
    # team banner (blue accent) hanging on the road-facing side
    bn = box(0.9, 0.06, 2.2, (0, 0, 0))
    for v in bn.verts:
        if v.co.z < 0.05:
            v.co.x *= 0.15 if abs(v.co.x) > 0.3 else 1.0
            v.co.z -= 0.35 if abs(v.co.x) < 0.1 else 0.0
    put(paint(bn, P["team"], 0.04), "Static", loc=(x, y - 1.55, 2.0))
    # windows glow (warm)
    for sx in (-1, 1):
        put(paint(box(0.18, 0.05, 0.6, (sx * 0.55, 0, 0)), P["flame"], 0), "Glow", loc=(x, y - 1.52, 2.8))


def reliquary_core(at):
    x, y = at
    for bm, c in ((cyl(1.6, 1.4, 0.4, 8, 0), "stone"), (cyl(1.15, 1.0, 0.5, 8, 0.4), "stone_l"),
                  (cyl(0.7, 0.85, 0.35, 8, 0.9), "stone")):
        put(paint(bm, P[c], 0.05), "Static", loc=(x, y, 0))
    for k in range(4):                                         # iron cage ribs
        a = k / 4 * math.tau + math.pi / 4
        rib = box(0.12, 0.12, 2.4, (0, 0, 0))
        xf(rib, Matrix.Rotation(-0.25, 4, "Y"))
        put(paint(rib, P["iron"], 0), "Static", loc=(x + math.cos(a) * 0.95, y + math.sin(a) * 0.95, 1.1),
            rot=(0, 0, a))
    cr = bmesh.new()
    bmesh.ops.create_cone(cr, cap_ends=True, segments=6, radius1=0.45, radius2=0.0, depth=1.2)
    xf(cr, Matrix.Translation((0, 0, 0.6)))
    bot = bmesh.new()
    bmesh.ops.create_cone(bot, cap_ends=True, segments=6, radius1=0.0, radius2=0.45, depth=0.6)
    xf(bot, Matrix.Translation((0, 0, -0.3)))
    put(paint(aa.merge(cr, bot), P["crystal"], 0.08), "Glow", loc=(x, y, 2.0))


def brazier(at):
    x, y = at
    put(paint(cyl(0.18, 0.12, 0.9, 6, 0), P["iron"], 0), "Static", loc=(x, y, 0))
    put(paint(cyl(0.22, 0.42, 0.3, 8, 0.9), P["iron"], 0), "Static", loc=(x, y, 0))
    fl = bmesh.new()
    bmesh.ops.create_cone(fl, cap_ends=True, segments=5, radius1=0.28, radius2=0.0, depth=0.7)
    xf(fl, Matrix.Translation((0, 0, 1.45)))
    put(paint(fl, P["flame"], 0.05), "Glow", loc=(x, y, 0))


def candles(at):
    for k in range(R.randint(3, 5)):
        p = Vector((at[0], at[1], 0)) + Vector((R.uniform(-0.4, 0.4), R.uniform(-0.4, 0.4), 0))
        h = R.uniform(0.2, 0.5)
        put(paint(cyl(0.06, 0.06, h, 6, 0), lin(0xe8dcc0), 0.03), "Static", loc=p)
        put(paint(cyl(0.05, 0.0, 0.14, 4, h), P["flame"], 0), "Glow", loc=p)


def ruin_wall(x0, x1, y, h):
    x = x0
    while x < x1:
        w = R.uniform(1.4, 2.2)
        hh = h * R.uniform(0.35, 1.0)
        bm = box(w - 0.05, 0.7, hh, (0, 0, 0))
        for v in bm.verts:                                    # jagged broken top
            if v.co.z > hh - 0.01:
                v.co.z += R.uniform(-0.5, 0.3)
        paint(bm, None, fn=lambda f: jit(P["stone_m"] if f.normal.z > 0.6 else P["stone"], 0.06))
        put(bm, "Static", loc=(x + w / 2, y, 0))
        x += w
    for k in range(2):                                        # lancet window frames on the wall
        for bm in pointed_arch(1.0, 1.2 + h * 0.15, 0.22, 0.8, 3):
            paint(bm, P["stone_l"], 0.05)
            put(bm, "Static", loc=(x0 + 2.5 + k * 4, y, 0))


def gravestone(at, rz):
    bm = box(0.6, 0.18, 0.75, (0, 0, 0))
    for v in bm.verts:
        if v.co.z > 0.7:
            v.co.z += 0.12 * (1 - abs(v.co.x) / 0.3)
    xf(bm, Matrix.Rotation(R.uniform(-0.2, 0.2), 4, "Y"))
    put(paint(bm, P["stone_d"], 0.08), "Static", loc=at, rot=(0, 0, rz))


def dead_tree(at):
    def branch(p, d, l, r, depth):
        bm = cyl(r, r * 0.6, l, 5, 0)
        q = Vector((0, 0, 1)).rotation_difference(d)
        xf(bm, Matrix.Translation(p) @ q.to_matrix().to_4x4())
        put(paint(bm, lin(0x4a4038), 0.08), "Static", loc=at)
        end = p + d * l
        if depth:
            for k in range(2):
                nd = (d + Vector((R.uniform(-0.8, 0.8), R.uniform(-0.8, 0.8), R.uniform(0, 0.4)))).normalized()
                branch(end, nd, l * 0.65, r * 0.6, depth - 1)
    branch(Vector(), Vector((0.1, 0, 1)).normalized(), 2.2, 0.22, 3)


# ------------------------------------------------------------------ stylized hero (frost swordswoman)
def hero(at, facing):
    H = []
    G = []
    def add(bm, c, j=0.03, glow=False):
        (G if glow else H).append(paint(bm, P[c] if isinstance(c, str) else c, j))
    # legs + boots
    for s in (-1, 1):
        add(cyl(0.13, 0.11, 0.55, 6, 0.0) if False else xf(cyl(0.12, 0.1, 0.5, 6, 0), Matrix.Translation((0, s * 0.14, 0.18))), "cloth")
        add(box(0.3, 0.18, 0.2, (0.04, s * 0.14, 0)), "leather")
    # torso: armoured, slightly flared hips
    add(cyl(0.28, 0.34, 0.5, 8, 0.62), "steel")
    add(cyl(0.3, 0.26, 0.12, 8, 0.62), "leather")                       # belt
    add(xf(cyl(0.36, 0.28, 0.35, 8, 0), Matrix.Translation((0, 0, 0.35))), "cloth")   # skirt
    # pauldrons
    for s in (-1, 1):
        sp = aa.ico(0.17, 1, (0, s * 0.38, 1.08))
        for v in sp.verts:
            v.co.z = max(v.co.z, 1.02)
        add(sp, "steel_d")
        add(xf(cyl(0.07, 0.06, 0.5, 6, 0), Matrix.Translation((0, s * 0.42, 0.58))), "cloth")   # arms
        add(aa.ico(0.08, 1, (0.02, s * 0.42, 0.56)), "skin")                                      # hands
    # head: big (chibi), hair helmet, face
    add(cyl(0.08, 0.08, 0.1, 6, 1.1), "skin")
    head = aa.ico(0.3, 2, (0.02, 0, 1.45))
    add(head, "skin")
    hair = aa.ico(0.33, 2, (-0.04, 0, 1.5))
    bmesh.ops.delete(hair, geom=[v for v in hair.verts if v.co.x > 0.12 and v.co.z < 1.62], context="VERTS")
    add(hair, "hair")
    tail = xf(cyl(0.1, 0.03, 0.55, 6, 0), Matrix.Translation((-0.32, 0, 1.0)) @ Matrix.Rotation(0.5, 4, "Y"))
    add(tail, "hair")
    for s in (-1, 1):                                                     # eyes (team glow)
        add(box(0.03, 0.06, 0.07, (0.31, s * 0.1, 1.42)), "team", 0, glow=True)
    # cape: back panel with blue lining visible at the hem
    cape = box(0.05, 0.5, 0.78, (-0.31, 0, 0.36))
    for v in cape.verts:
        if v.co.z < 0.5:
            v.co.y *= 1.2
            v.co.x -= 0.1
    add(cape, "cloth")
    lining = box(0.03, 0.56, 0.12, (-0.4, 0, 0.36))
    add(lining, "team", 0)
    add(box(0.3, 0.5, 0.05, (0.02, 0, 1.13)), "team", 0)              # team collar, reads from above
    # long thin sword held low and forward, edge glows
    blade = box(1.35, 0.05, 0.09, (0, 0, 0))
    for v in blade.verts:
        if v.co.x > 0.6:
            v.co.z *= 0.2
    xf(blade, Matrix.Translation((0.75, 0.42, 0.52)) @ Matrix.Rotation(-0.35, 4, "Y"))
    add(blade, "blade", 0, glow=True)
    add(box(0.08, 0.32, 0.06, (0.05, 0.42, 0.62)), "gold", 0)
    add(xf(cyl(0.035, 0.035, 0.28, 6, 0), Matrix.Translation((-0.08, 0.42, 0.5)) @ Matrix.Rotation(-1.92, 4, "Y")), "leather")
    for bm in H:
        put(bm, "Hero", loc=at, rot=(0, 0, facing), scale=(1.45, 1.45, 1.45))
    for bm in G:
        put(bm, "HeroGlow", loc=at, rot=(0, 0, facing), scale=(1.45, 1.45, 1.45))


# ------------------------------------------------------------------ build
def build():
    aa.reset()
    ground()
    flagstones()
    channel()
    bell_tower((-6.5, 4.6))
    reliquary_core((CORE.x, CORE.y))
    arch_gate((3.2, ROAD_K * 3.2, 0), math.atan(ROAD_K) + math.pi / 2)
    arch_gate((11.0, 7.6, 0), 0.4, broken=True)
    ruin_wall(-3.5, 6.5, 9.4, 3.2)
    ruin_wall(-14.4, -10.5, 2.5, 2.4)
    for x in (-4.5, 1.0, 7.5):
        for s in (-1, 1):
            if (x, s) in ((1.0, 1), (7.5, -1)):
                continue
            p = RD * (x / RD.x) + RN * s * (ROAD_W + 0.7)
            brazier((p.x, p.y))
    candles((-2.0, 7.6))
    candles((-8.3, 1.2))
    candles((5.8, 7.9))
    for k in range(18):                                     # rubble, off-road
        while True:
            x, y = R.uniform(-14, 14), R.uniform(-10, 10)
            if road_d(x, y) > ROAD_W + 1 and chan_d(x, y) > CH_W + 1 and (Vector((x, y, 0)) - CORE).length > 4:
                break
        put(paint(rock(R.uniform(0.2, 0.55), (x, y, 0.05)), P["stone_d"] if R.random() < 0.5 else P["stone"], 0.08), "Static")
    for k, (x, y) in enumerate(((-11.5, 6.5), (-10.2, 7.8), (-12.6, 8.4), (-9.0, 6.2), (-13.2, 5.6))):
        gravestone((x, y, 0), R.uniform(-0.3, 0.3))
    dead_tree((12.3, 1.5, 0))
    dead_tree((-2.6, -8.2, 0))
    hero((-1.2, ROAD_K * -1.2 - 0.3, 0), math.atan(ROAD_K))

    # join each group into one object (one draw per material in three.js)
    joined = {}
    for g, objs in GROUPS.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        o.name = o.data.name = g
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
        joined[g] = o
    return joined


def materials(joined):
    def vmat(name, emit=0.0, rough=0.85):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        b = nt.nodes["Principled BSDF"]
        ca = nt.nodes.new("ShaderNodeVertexColor")
        ca.layer_name = "Col"
        nt.links.new(ca.outputs["Color"], b.inputs["Base Color"])
        b.inputs["Roughness"].default_value = rough
        if emit:
            nt.links.new(ca.outputs["Color"], b.inputs["Emission Color"])
            b.inputs["Emission Strength"].default_value = emit
        return m
    m_v, m_g, m_w = vmat("AA_Vertex"), vmat("AA_Glow", emit=6.0), vmat("AA_Water", rough=0.12)
    for g, o in joined.items():
        o.data.materials.clear()
        o.data.materials.append({"Glow": m_g, "HeroGlow": m_g, "Water": m_w}.get(g, m_v))


def bake_ao_and_paint(joined):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 48
    sc.render.bake.target = "VERTEX_COLORS"
    sc.world = sc.world or bpy.data.worlds.new("W")
    sc.world.light_settings.distance = 2.5
    targets = [joined["Static"], joined["Hero"]]
    me = joined["Static"].data
    bm = bmesh.new()
    bm.from_mesh(me)
    for _ in range(3):
        long_e = [e for e in bm.edges if e.calc_length() > 0.9 and all(abs(f.normal.z) < 0.7 for f in e.link_faces)]
        if long_e:
            bmesh.ops.subdivide_edges(bm, edges=long_e, cuts=1, use_grid_fill=True)
    bm.to_mesh(me)
    bm.free()
    for o in targets:
        ao = o.data.color_attributes.new("AO", "FLOAT_COLOR", "CORNER")
        o.data.color_attributes.active_color = ao
    bpy.ops.object.select_all(action="DESELECT")
    for o in targets:
        o.select_set(True)
    bpy.context.view_layer.objects.active = targets[0]
    bpy.ops.object.bake(type="AO")
    moon = lin(0xb9c8ff)
    for o in joined.values():
        me = o.data
        col = me.color_attributes["Col"].data
        ao = me.color_attributes["AO"].data if "AO" in me.color_attributes else None
        lit = me.color_attributes.new("Lit", "FLOAT_COLOR", "CORNER")
        for p in me.polygons:
            nz = p.normal.z
            for li in p.loop_indices:
                c = list(col[li].color[:3])
                if ao is not None:
                    a = ao[li].color[0]
                    z = me.vertices[me.loops[li].vertex_index].co.z
                    k = (0.30 + 0.70 * a ** 0.85) * (0.86 + 0.14 * min(1.0, max(0.0, z / 6)))
                    c = [x * k for x in c]
                    if nz > 0.7:
                        c = mix(c, [x * max(c) for x in moon], 0.10)
                lit.data[li].color = (*c, 1.0)


def export(joined, attr, path):
    for o in joined.values():
        me = o.data
        me.color_attributes.active_color = me.color_attributes[attr]
        me.color_attributes.render_color_index = list(me.color_attributes).index(me.color_attributes[attr])
    kw = dict(filepath=path, export_format="GLB", export_apply=True, export_yup=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color="ACTIVE")
    except TypeError:
        bpy.ops.export_scene.gltf(**kw, export_colors=True)
    print("EXPORTED", path, os.path.getsize(path))


def cycles_still(joined):
    sc = bpy.context.scene
    for o in joined.values():                               # Cycles does its own GI: render from flat colours
        o.data.color_attributes.active_color = o.data.color_attributes["Col"]
    w = sc.world
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (*lin(0x1b2533), 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.9
    sun = bpy.data.objects.new("Moon", bpy.data.lights.new("Moon", "SUN"))
    sun.data.energy, sun.data.angle, sun.data.color = 2.6, math.radians(3), lin(0xc9d6ff)
    sun.rotation_euler = Vector((38, -16, 28)).normalized().to_track_quat("Z", "Y").to_euler()
    sc.collection.objects.link(sun)
    me = joined["Glow"].data                                # warm point light at every flame cluster
    seen = []
    for v in me.vertices:
        if v.co.z > 0.4 and all((v.co - s).length > 2.0 for s in seen):
            seen.append(v.co.copy())
    for s in seen:
        L = bpy.data.objects.new("F", bpy.data.lights.new("F", "POINT"))
        L.data.energy, L.data.color, L.data.shadow_soft_size = 60, lin(0xffb46a), 0.2
        L.location = s + Vector((0, 0, 0.3))
        sc.collection.objects.link(L)
    for name, tgt, dist in (("wide", Vector((0.5, 0.5, 0)), 31.5), ("close", Vector((-1.4, -0.9, 0.6)), 9.0)):
        cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
        cam.data.angle_y = math.radians(42)
        cam.data.sensor_fit = "VERTICAL"
        off = Vector((0, -17.5, 27)).normalized() * dist
        cam.location = tgt + off
        cam.rotation_euler = (-off).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(cam)
        sc.camera = cam
        sc.render.resolution_x, sc.render.resolution_y = 1600, 900
        sc.cycles.samples = 96
        sc.cycles.use_denoising = True
        sc.view_settings.view_transform = "AgX"
        sc.render.filepath = os.path.join(OUT, f"cycles_{name}.png")
        bpy.ops.render.render(write_still=True)
        print("RENDERED", sc.render.filepath)


def main():
    joined = build()
    materials(joined)
    bake_ao_and_paint(joined)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in joined.values())
    print("TRIS", tris, {g: len(o.data.polygons) for g, o in joined.items()})
    export(joined, "Col", os.path.join(OUT, "vignette_flat.glb"))
    export(joined, "Lit", os.path.join(OUT, "vignette_painted.glb"))
    if not NO_RENDER:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        try:
            prefs.compute_device_type = "METAL"
            prefs.get_devices()
            for d in prefs.devices:
                d.use = True
            bpy.context.scene.cycles.device = "GPU"
        except Exception as e:  # noqa: BLE001
            print("GPU unavailable, CPU render:", e)
        cycles_still(joined)
    print("BUILD_OK")


main()
