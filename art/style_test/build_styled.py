"""Style lab v2 (ascend-arena-50z.8): the Sunken Cathedral corner modelled natively per style.

50z.7 ported one blocky vignette to six shaders. Here each style gets its own modelling kit
(same layout, same props, same hero), the way a team committed to that look would build it:

  painted  chunky, slightly wonky bevelled forms; detail lives in tileable hand-painted textures
           (art/out/style_v2/tex, sampled triplanar in tools/style_v2.ts); baked AO in vertex colour
  pixel    lots of small crisp geometry (bricks, cobbles, shingle courses, rubble) for a low-res
           render with 1-px outlines; flat-ish normals so the toon steps land per facet
  toon     smooth rounded shapes (round bevels, subdivision), big clean ashlar, sphere-normal
           foliage for soft cel shadows; colour only, no textures

The hero is built from a skin-modifier skeleton + subdivision (organic limbs, real hair locks).
Grass blades are instanced by the viewer, not built here.

Run: blender -b --factory-startup --python-exit-code 1 --python art/style_test/build_styled.py -- --style toon
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lib"))
import aa  # noqa: E402

ARGS = aa.args()
STYLE = ARGS[ARGS.index("--style") + 1] if "--style" in ARGS else "toon"
assert STYLE in ("painted", "pixel", "toon"), STYLE
OUT = os.path.join(aa.OUT, "style_v2")
os.makedirs(OUT, exist_ok=True)
R = random.Random(7)

# ------------------------------------------------------------------ per-style kit
KIT = {
    #          bevel width/segs/profile   wonk   smooth angle  masonry           cobbles
    "painted": dict(bw=0.13, bs=2, bp=0.6, wonk=0.07, smooth=50, masonry=None, cobbles=None, ao=0.7),
    "pixel":   dict(bw=0.035, bs=1, bp=0.5, wonk=0.025, smooth=28, masonry=(0.62, 0.34), cobbles=0.46, ao=0.5),
    "toon":    dict(bw=0.09, bs=3, bp=0.5, wonk=0.02, smooth=60, masonry=(1.35, 0.72), cobbles=0.95, ao=0.3),
}[STYLE]


def lin(hexc):
    c = [((hexc >> s) & 255) / 255 for s in (16, 8, 0)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


# colours (sRGB hex). painted: surfaces that carry a texture get a near-white tint
PALS = {
    "painted": dict(stone=0xe6e6ea, stone_l=0xf2f0ec, stone_d=0xc4c6cc, moss=0xb8d0a0, flag=0xffffff, slate=0xffffff,
                    bark=0xffffff, leaves=0xffffff, leaves_l=0xffffff, grass=0xffffff, dirt=0xffffff,
                    wood=0x6e5038, gold=0xd9aa4a, iron=0x3b3f4a, crystal=0x86d8ff, flame=0xffb050, team=0x3f78e0,
                    wax=0xeadcc0, reed=0x7d9048),
    "pixel": dict(stone=0x8a8fa0, stone_l=0xa3a7b6, stone_d=0x6c7184, moss=0x6f8f4a, flag=0x8c8478, slate=0x4a5478,
                  bark=0x4f4035, leaves=0x3d6e45, leaves_l=0x5e9452, grass=0x4f7a47, dirt=0x6b5e4b,
                  wood=0x5b4636, gold=0xd2a24a, iron=0x343844, crystal=0x86d8ff, flame=0xffb050, team=0x3f78e0,
                  wax=0xe8dcc0, reed=0x7d8a4a),
    "toon": dict(stone=0xa9adc0, stone_l=0xbfc2d2, stone_d=0x84879e, moss=0x7fae5a, flag=0x9a948c, slate=0x4f5ca8,
                 bark=0x5e4a3e, leaves=0x3c7a52, leaves_l=0x7bb85a, grass=0x5f9a5a, dirt=0x8a7a62,
                 wood=0x6b4f3a, gold=0xf0c050, iron=0x3d4255, crystal=0x8fe0ff, flame=0xffb050, team=0x3f78e0,
                 wax=0xf2e6cc, reed=0x8fa050),
}[STYLE]
P = {k: lin(v) for k, v in PALS.items()}
HERO = {k: lin(v) for k, v in dict(skin=0xf0c4a8, hair=0xcdd8ea, hair_d=0x93a0bb, steel=0xa4adbd, steel_d=0x6a7282,
                                       leather=0x6b4a36, cloth=0x3e4760, team=0x3f78e0, gold=0xe0b04a,
                                       eye=0x1d2f6e, white=0xffffff, blade=0xd5ecff, mouth=0x8a4a48).items()}


def jit(rgb, j):
    k = 1 + R.uniform(-j, j)
    return [min(1.0, x * k) for x in rgb]


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return [x + (y - x) * t for x, y in zip(a, b)]


NO_AO = {"Glow", "HeroGlow", "Water", "Lava", "Ice"}
GROUPS = {g: [] for g in ("ground", "stone", "flag", "slate", "wood", "leaves", "plain", "Glow", "Water", "Hero", "HeroGlow")}
CUSTOM_NORMALS = set()


# ------------------------------------------------------------------ mesh helpers
def xf(bm, m):
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def paint(bm, rgb, j=0.05, fn=None, per_vertex=None):
    """Colour into corner layer 'Col'. fn(face)->rgb per face, or per_vertex(co, normal)->rgb per corner."""
    lay = bm.loops.layers.float_color.get("Col") or bm.loops.layers.float_color.new("Col")
    base = jit(rgb, j) if rgb is not None else None
    for f in bm.faces:
        c = fn(f) if fn else base
        for l in f.loops:
            cc = per_vertex(l.vert.co, f.normal) if per_vertex else c
            l[lay] = (*cc, 1.0)
    return bm


def densify(bm, maxlen):
    for _ in range(4):
        long_e = [e for e in bm.edges if e.calc_length() > maxlen]
        if not long_e:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_e, cuts=1, use_grid_fill=True)
    return bm


def wonk(bm, amt, scale=1.3):
    """Low-frequency hand-built wobble: every vertex moved by smooth noise of its position."""
    off = Vector((R.uniform(0, 99), R.uniform(0, 99), R.uniform(0, 99)))
    for v in bm.verts:
        p = v.co * scale + off
        v.co += Vector((noise.noise(p), noise.noise(p + Vector((17, 0, 0))), noise.noise(p + Vector((0, 31, 0))) * 0.5)) * amt
    return bm


def put(bm, group, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), bevel=None, subsurf=0, solidify=0.0, flat=False):
    """bevel: True for the style kit's bevel, or (width, segments, profile)."""
    me = bpy.data.meshes.new(f"{group}_{len(GROUPS[group])}")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(me.name, me)
    o.location, o.rotation_euler, o.scale = loc, rot, scale
    bpy.context.scene.collection.objects.link(o)
    if solidify:
        m = o.modifiers.new("Sol", "SOLIDIFY")
        m.thickness = solidify
        m.offset = 0
    if bevel:
        w, s, p = (KIT["bw"], KIT["bs"], KIT["bp"]) if bevel is True else bevel
        m = o.modifiers.new("Bev", "BEVEL")
        m.width, m.segments, m.profile = w, s, p
        m.limit_method = "ANGLE"
        m.angle_limit = math.radians(40)
        m.use_clamp_overlap = True
    if subsurf:
        m = o.modifiers.new("Sub", "SUBSURF")
        m.levels = m.render_levels = subsurf
    o["flat"] = flat
    GROUPS[group].append(o)
    return o


def box(sx, sy, sz, at=(0, 0, 0), rz=0.0):
    return aa.block(sx, sy, sz, at, rz)


def cyl(r1, r2, h, n=8, z0=0.0):
    return aa.prism(r1, r2, h, n, z0)


def lathe(profile, segs=16, cap=True):
    """Closed surface of revolution from [(r, z), ...] bottom to top."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        rings.append([bm.verts.new((r * math.cos(a), r * math.sin(a), z))
                      for a in (k / segs * math.tau for k in range(segs))])
    for a, b in zip(rings, rings[1:]):
        for k in range(segs):
            bm.faces.new((a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]))
    if cap:
        if profile[0][0] > 1e-4:
            bm.faces.new(list(reversed(rings[0])))
        if profile[-1][0] > 1e-4:
            bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def blob(r, at, subdiv, amp, freq, squash=1.0, seed=0.0):
    bm = aa.ico(r, subdiv)
    off = Vector((seed, seed * 1.7, seed * 0.3))
    for v in bm.verts:
        n = v.co.normalized()
        v.co *= 1 + amp * noise.noise(n * freq + off)
        v.co.z *= squash
    return xf(bm, Matrix.Translation(at))


def skin(points, edges, subsurf=2):
    """Organic tube mesh: skin modifier over a skeleton, subdivided. points: [(co, r) or (co, (rx, ry))]."""
    me = bpy.data.meshes.new("skel")
    me.from_pydata([p for p, _ in points], edges, [])
    o = bpy.data.objects.new("skel", me)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.modifier_add(type="SKIN")
    for i, (_, r) in enumerate(points):
        rr = r if isinstance(r, tuple) else (r, r)
        me.skin_vertices[0].data[i].radius = rr
    me.skin_vertices[0].data[0].use_root = True
    if subsurf:
        s = o.modifiers.new("Sub", "SUBSURF")
        s.levels = subsurf
    dg = bpy.context.evaluated_depsgraph_get()
    ev = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bm = bmesh.new()
    bm.from_mesh(ev)
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(me)
    bpy.data.meshes.remove(ev)
    return bm


def flame(at, r):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=8, radius=r)
    for v in bm.verts:
        if v.co.z > 0:
            t = v.co.z / r
            v.co.z *= 1 + 1.8 * t
            v.co.x *= 1 - 0.55 * t
            v.co.y *= 1 - 0.55 * t
    return xf(bm, Matrix.Translation(at))


# ------------------------------------------------------------------ layout (Blender Z up, metres) — same as 50z.7
ROAD_K, ROAD_W = 0.45, 2.3
RD = Vector((1, ROAD_K, 0)).normalized()
RN = Vector((-RD.y, RD.x, 0))
CH_A, CH_B, CH_X0, CH_W = -0.8, 3.0, 6.0, 1.0
CORE = Vector((-11.0, -4.95, 0))


def road_d(x, y):
    return abs(y - ROAD_K * x) * math.cos(math.atan(ROAD_K))


def chan_d(x, y):
    if x < CH_X0 - 0.5:
        return 99
    return abs(y - (CH_A * x + CH_B)) * math.cos(math.atan(CH_A))


def ground_h(x, y):
    """Mirrored in tools/style_v2.ts (grass placement): keep in sync."""
    return 0.16 * math.sin(0.7 * x) * math.cos(0.5 * y) + 0.07 * math.sin(1.9 * x + 0.4) * math.sin(1.3 * y)


def smooth01(a, b, t):
    t = max(0.0, min(1.0, (t - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ ground
def ground():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=96, y_segments=72, size=1.0)
    xf(bm, Matrix.Diagonal((15.4, 11.4, 1, 1)))
    for v in bm.verts:
        x, y = v.co.x, v.co.y
        z = ground_h(x, y)
        flat = max(smooth01(ROAD_W + 0.9, ROAD_W + 0.1, road_d(x, y)),
                   smooth01(4.2, 3.5, (Vector((x, y, 0)) - CORE).length))
        z = z * (1 - flat) - 0.03 * flat
        cd = chan_d(x, y)
        if cd < CH_W + 0.5:
            z = -0.6 + 0.5 * smooth01(CH_W - 0.1, CH_W + 0.5, cd)
        if abs(x) > 15.0 or abs(y) > 11.0:      # slab skirt drops into the marsh mist
            z = -1.0
        v.co.z = z

    def col(co, n):
        x, y = co.x, co.y
        if STYLE == "painted":                   # texture carries the look: tint + soft variation only
            v = 0.92 + 0.08 * noise.noise(Vector((x * 0.3, y * 0.3, 0)))
            c = [v, v, v * 0.98]
            if co.z < -0.15:
                c = [x * 0.55 for x in c]
            return c
        nz = noise.noise(Vector((x * 0.25, y * 0.25, 1.3)))
        g = mix(P["grass"], P["moss"], 0.5 + 0.6 * nz)
        if STYLE == "toon":                       # soft painterly gradient patches, brighter toward camera
            g = mix(g, lin(0x86b65a), 0.25 + 0.25 * noise.noise(Vector((x * 0.12, y * 0.12, 5.0))))
        d = road_d(x, y)
        dirt = max(smooth01(ROAD_W + 0.8, ROAD_W - 0.2, d), smooth01(4.3, 3.4, (Vector((x, y, 0)) - CORE).length))
        c = mix(g, P["dirt"], dirt)
        if chan_d(x, y) < CH_W + 0.6:
            c = mix(c, [k * 0.55 for k in P["dirt"]], 0.8)
        if co.z < -0.5:
            c = [k * 0.6 for k in P["dirt"]]
        return c

    paint(bm, None, per_vertex=col)
    put(bm, "ground")


# ------------------------------------------------------------------ paving
def paving():
    if STYLE == "painted":                       # road + plaza are a texture blend in the ground shader;
        for k in range(0):                      # a few heaved slabs break the edge silhouette
            u = R.uniform(-14, 14)
            s = R.choice((-1, 1))
            p = RD * (u / RD.x) + RN * s * (ROAD_W + R.uniform(-0.3, 0.3))
            if abs(p.x) > 14 or abs(p.y) > 10 or chan_d(p.x, p.y) < CH_W + 0.8:
                continue
            bm = wonk(box(R.uniform(0.5, 0.9), R.uniform(0.4, 0.7), R.uniform(0.1, 0.18), (0, 0, -0.06)), 0.04)
            paint(bm, P["stone"], 0.06)
            put(bm, "stone", loc=(p.x, p.y, ground_h(p.x, p.y) * 0.3), rot=(R.uniform(-0.08, 0.08), 0, R.uniform(0, 3)), bevel=True)
        return
    t = KIT["cobbles"]
    bev = (0.04, 1, 0.5) if STYLE == "pixel" else (0.12, 3, 0.5)
    n_i = int(15.5 / (t * RD.x))
    n_j = int(ROAD_W / t)
    for i in range(-n_i, n_i + 1):
        for j in range(-n_j, n_j + 1):
            if R.random() < (0.07 if STYLE == "pixel" else 0.05):
                continue
            u = i * t + (t / 2 if j % 2 else 0) + R.uniform(-0.04, 0.04)
            p = RD * u + RN * (j * t + R.uniform(-0.03, 0.03))
            if abs(p.x) > 14.6 or abs(p.y) > 10.6 or abs(j * t) > ROAD_W - t * 0.3:
                continue
            if chan_d(p.x, p.y) < CH_W + 0.3:
                continue
            w = t * R.uniform(0.78, 0.92)
            h = R.uniform(0.08, 0.16) if STYLE == "pixel" else R.uniform(0.1, 0.16)
            bm = box(w * (R.uniform(0.85, 1.0) if STYLE == "pixel" else 1.0), t * 0.88, h, (0, 0, -0.06))
            if STYLE == "pixel":
                wonk(bm, 0.03, 4.0)
            c = jit(P["flag"] if R.random() < 0.75 else (P["stone_d"] if R.random() < 0.6 else mix(P["flag"], P["moss"], 0.45)), 0.07)
            paint(bm, c, 0)
            put(bm, "flag", loc=(p.x, p.y, 0), rot=(R.uniform(-0.04, 0.04), R.uniform(-0.04, 0.04), math.atan(ROAD_K) + R.uniform(-0.07, 0.07)),
                bevel=bev)
    # plaza rings around the core
    for ring, r0 in enumerate([1.7 + k * t for k in range(int(2.2 / t) + 1)]):
        n = max(6, int(r0 * math.tau / t))
        for k in range(n):
            if ring >= 2 and R.random() < 0.2:
                continue
            a = (k + 0.5 * ring) / n * math.tau
            bm = box(t * 0.88, r0 * math.tau / n * 0.9, R.uniform(0.09, 0.15), (0, 0, -0.06))
            paint(bm, jit(P["flag"], 0.07), 0)
            put(bm, "flag", loc=(CORE.x + math.cos(a) * r0, CORE.y + math.sin(a) * r0, 0), rot=(0, 0, a), bevel=bev)


# ------------------------------------------------------------------ masonry
def masonry(length, height, depth, course, brick_len, jag=0.0, colour=None, gaps=0.0, rows_off=0.0):
    """Bricks on a face along +X from x=0..length, z=0..height, centred on y=0. Returns [bmesh]."""
    out = []
    rows = max(1, round(height / course))
    ch = height / rows
    for r in range(rows):
        z = r * ch
        x = -(R.uniform(0.2, 0.6) * brick_len if (r + rows_off) % 2 else 0)
        while x < length - 0.05:
            bl = brick_len * R.uniform(0.7, 1.25)
            x0, x1 = max(0, x), min(length, x + bl)
            x = x + bl
            if x1 - x0 < 0.15:
                continue
            mid = (x0 + x1) / 2
            # jagged broken top: drop bricks above a noisy skyline
            sky = height - jag * (0.5 + 0.5 * noise.noise(Vector((mid * 0.6 + rows_off * 3.1, 0.5, 0.0)))) * 2
            if z + ch * 0.5 > sky or R.random() < gaps:
                continue
            g = 0.035 if STYLE == "pixel" else 0.05
            bm = box(x1 - x0 - g, depth * R.uniform(0.94, 1.04), ch - g, (mid, R.uniform(-0.03, 0.03), z))
            c = colour(z, mid) if colour else jit(P["stone"] if R.random() < 0.6 else (P["stone_l"] if R.random() < 0.5 else P["stone_d"]), 0.05)
            paint(bm, c, 0)
            out.append(bm)
    return out


def stone_colour(top_moss=True):
    def fn(f):
        if top_moss and f.normal.z > 0.6 and R.random() < 0.55:
            return jit(P["moss"], 0.08)
        return jit(P["stone"] if R.random() < 0.7 else P["stone_l"], 0.05)
    return fn


def wall_piece(sx, sy, sz, at, rz=0.0, jagged=0.0, group="stone"):
    """One mass of wall. painted: one wonky textured block; pixel/toon: coursed masonry over a mortar core."""
    if KIT["masonry"] is None:
        bm = box(sx, sy, sz, (0, 0, 0))
        densify(bm, 0.6)
        for v in bm.verts:
            if v.co.z > sz - 0.01 and jagged:
                v.co.z -= jagged * (0.5 + 0.5 * noise.noise(Vector((v.co.x * 1.1, v.co.y, 3.0)))) * 1.6
        wonk(bm, KIT["wonk"] * (1 + sz * 0.15))
        paint(bm, None, fn=stone_colour())
        put(bm, group, loc=(at[0], at[1], at[2] if len(at) > 2 else 0), rot=(0, 0, rz), bevel=True)
        return
    bl, course = KIT["masonry"]
    core = box(sx - 0.08, sy - 0.12, max(0.2, sz - jagged * 1.2 - 0.1), (0, 0, 0))
    paint(core, lin(0x3d404c) if STYLE == "pixel" else lin(0x6e7184), 0)
    put(core, group, loc=(at[0], at[1], at[2] if len(at) > 2 else 0), rot=(0, 0, rz))
    rot = Matrix.Rotation(rz, 4, "Z")
    base = Vector((at[0], at[1], at[2] if len(at) > 2 else 0))
    for face, (L, D, m) in enumerate(((sx, sy, Matrix.Translation((-sx / 2, 0, 0))),)):
        for bm in masonry(L, sz, D, course, bl, jag=jagged, rows_off=R.uniform(0, 9)):
            xf(bm, m)
            put(bm, group, loc=base, rot=(0, 0, rz), bevel=True)


# ------------------------------------------------------------------ gothic pieces
def pointed_arch(span, rise_z, thick, depth, segs=7):
    out = []
    r = span
    for side in (-1, 1):
        cx = -side * span / 2
        a1 = math.acos(0.5)
        for k in range(segs):
            t0, t1 = a1 * k / segs, a1 * (k + 1) / segs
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
            c = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
            shrink = 0.9 if STYLE != "painted" else 0.97
            for v in bm.verts:
                v.co = c + (v.co - c) * shrink
            out.append(bm)
    return out


def pier(at_local, w, h, out, broken=False):
    """Stacked drums (toon/pixel) or one bevelled wonky mass (painted)."""
    if STYLE == "painted":
        bm = box(w, w, h, at_local)
        densify(bm, 0.6)
        wonk(bm, KIT["wonk"])
        out.append(bm)
        return
    n = max(2, round(h / (KIT["masonry"][1] * (0.9 if STYLE == "pixel" else 1.1))))
    for k in range(n):
        hh = h / n
        ww = w * (1.0 - k * 0.015) * R.uniform(0.96, 1.02)
        out.append(box(ww, ww, hh - (0.03 if STYLE == "pixel" else 0.05), (at_local[0], at_local[1], at_local[2] + k * hh)))


def arch_gate(at, rz, broken=False):
    span, pier_h = 4.6, 3.2
    pieces = []
    for s in (-1, 1):
        h = pier_h * (0.55 if broken and s > 0 else 1.0)
        pieces.append(box(1.25, 1.25, 0.35, (s * span / 2, 0, 0)))
        pier((s * span / 2, 0, 0.35), 0.92, h - 0.35, pieces)
        if not (broken and s > 0):
            pieces.append(box(1.15, 1.15, 0.22, (s * span / 2, 0, h - 0.05)))      # impost cap
    segs = 9 if STYLE == "pixel" else 7
    arch = pointed_arch(span, pier_h + 0.1, 0.6, 0.85, segs)
    if broken:
        arch = arch[:4] + arch[segs:segs + 2]
    pieces += arch
    for bm in pieces:
        paint(bm, None, fn=stone_colour())
        put(bm, "stone", loc=at, rot=(0, 0, rz), bevel=True)
    if broken:
        for k in range(7):
            rock(R.uniform(0.2, 0.5), Vector(at) + Matrix.Rotation(rz, 3, "Z") @ Vector((R.uniform(0.5, 3.2), R.uniform(-1.6, 1.6), 0.05)))


def rock_colour(co, n):
    if n.z > 0.45 and noise.noise(co * 2.3 + Vector((3, 1, 7))) > -0.1:
        return P["moss"]
    return mix(P["stone_d"], P["stone"], 0.5 + 0.5 * noise.noise(co * 1.7))


def rock(r, at, group="stone"):
    if STYLE == "toon":
        bm = blob(r, (0, 0, 0), 2, 0.25, 1.2, 0.65, R.uniform(0, 50))
        paint(bm, None, per_vertex=rock_colour)
        put(bm, group, loc=at)
    elif STYLE == "painted":
        bm = blob(r, (0, 0, 0), 2, 0.3, 1.0, 0.6, R.uniform(0, 50))
        paint(bm, None, per_vertex=rock_colour)
        put(bm, group, loc=at)
    else:
        bm = blob(r, (0, 0, 0), 1, 0.3, 1.5, 0.65, R.uniform(0, 50))
        paint(bm, None, per_vertex=rock_colour)
        put(bm, group, loc=at, flat=True)


def spire(x, y, z0, base_r, h):
    """Bell-tower roof. pixel: stepped shingle courses; toon: smooth curved cone + ribs; painted: flared curved cone."""
    if STYLE == "pixel":
        n = 9
        for k in range(n):
            t0, t1 = k / n, (k + 1) / n
            r0 = base_r * (1 - t0) ** 1.1 + 0.05
            bm = cyl(r0 + 0.12, r0 * 0.92, h / n + 0.04, 8, z0 + t0 * h)
            paint(bm, None, fn=lambda f: jit(P["slate"] if f.normal.z > 0.2 else [c * 0.7 for c in P["slate"]], 0.04))
            put(bm, "slate", loc=(x, y, 0), flat=True)
        return
    segs = 16 if STYLE == "toon" else 12
    prof = []
    for k in range(12):
        t = k / 11
        r = base_r * (1 - t) ** (1.35 if STYLE == "toon" else 1.5) + 0.04
        if STYLE == "painted" and k == 0:
            r += 0.25                                         # flared eave
        prof.append((r, z0 + t * h))
    prof = [(base_r * 0.9, z0 - 0.1)] + prof + [(0.0, z0 + h + 0.05)]
    bm = lathe(prof, segs)
    if STYLE == "painted":
        wonk(bm, 0.05, 0.8)
    paint(bm, P["slate"], 0.02)
    put(bm, "slate", loc=(x, y, 0))
    if STYLE == "toon":                                       # corner ribs catch the rim light
        for k in range(8):
            a = k / 8 * math.tau
            pts = [(Vector((math.cos(a) * r, math.sin(a) * r, z)), 0.06) for r, z in prof[1:-1:2]]
            bm = skin(pts, [(i, i + 1) for i in range(len(pts) - 1)], 1)
            paint(bm, lin(0x6a77c0), 0)
            put(bm, "slate", loc=(x, y, 0))


def bell_tower(at):
    x, y = at
    parts = []
    parts.append(box(3.7, 3.7, 0.55, (0, 0, 0)))
    if KIT["masonry"] is None:
        body = box(3.0, 3.0, 4.2, (0, 0, 0.55))
        densify(body, 0.7)
        wonk(body, 0.06)
        parts.append(body)
    else:                                                     # coursed shell on four faces
        core = box(2.92, 2.92, 4.2, (0, 0, 0.55))
        paint(core, lin(0x3d404c) if STYLE == "pixel" else lin(0x6e7184), 0)
        put(core, "stone", loc=(x, y, 0))
        bl, course = KIT["masonry"]
        for k in range(4):
            m = Matrix.Rotation(k * math.pi / 2, 4, "Z") @ Matrix.Translation((-1.5, 1.5 - 0.12, 0.55))
            for bm in masonry(3.0, 4.2, 0.3, course * 0.85, bl, rows_off=k):
                xf(bm, m)
                put(bm, "stone", loc=(x, y, 0), bevel=True)
    parts.append(box(3.4, 3.4, 0.32, (0, 0, 4.7)))
    for sx in (-1, 1):
        for sy in (-1, 1):
            if STYLE == "painted":
                b = cyl(0.55, 0.42, 4.1, 4, 0.5)
                xf(b, Matrix.Translation((sx * 1.5, sy * 1.5, 0)) @ Matrix.Rotation(math.pi / 4, 4, "Z"))
                wonk(b, 0.05)
                parts.append(b)
            else:
                pier((sx * 1.5, sy * 1.5, 0.5), 0.68, 4.0, parts)
            pin = cyl(0.3, 0.0, 1.2, 4 if STYLE != "toon" else 8, 0)
            parts.append(xf(pin, Matrix.Translation((sx * 1.5, sy * 1.5, 4.6))))
    for sx in (-1, 1):
        for sy in (-1, 1):
            pier((sx * 1.1, sy * 1.1, 5.02), 0.58, 2.65, parts)
    for k in range(2):
        for bm in pointed_arch(1.6, 6.9, 0.32, 2.75, 5):
            parts.append(xf(bm, Matrix.Rotation(k * math.pi / 2, 4, "Z")))
    parts.append(box(3.0, 3.0, 0.38, (0, 0, 7.75)))
    for bm in parts:
        paint(bm, None, fn=lambda f: jit(P["stone_l"] if f.normal.z > 0.6 else P["stone"], 0.05))
        put(bm, "stone", loc=(x, y, 0), bevel=True)
    spire(x, y, 8.1, 2.15, 3.4)
    put(paint(lathe([(0.1, 11.4), (0.1, 11.8), (0.18, 11.9), (0.0, 12.15)], 8), P["gold"], 0), "plain", loc=(x, y, 0))
    bell = lathe([(0.78, 5.6), (0.72, 5.75), (0.55, 6.1), (0.45, 6.45), (0.35, 6.62), (0.0, 6.7)], 16 if STYLE != "pixel" else 10)
    put(paint(bell, P["gold"], 0.03), "plain", loc=(x, y, 0))
    put(paint(box(2.0, 0.2, 0.2, (0, 0, 6.72)), P["wood"], 0.05), "plain", loc=(x, y, 0), bevel=(0.03, 1, 0.5))
    banner(Vector((x, y - 1.62, 4.05)))
    for sx in (-1, 1):                                        # lit lancet windows
        win = bmesh.new()
        pts = [(-0.16, 0), (0.16, 0), (0.16, 0.5), (0.0, 0.78), (-0.16, 0.5)]
        vs = [win.verts.new((px, 0, pz)) for px, pz in pts]
        win.faces.new(vs)
        put(paint(win, P["flame"], 0), "Glow", loc=(x + sx * 0.6, y - 1.53 - (0.15 if STYLE != "painted" else 0.02), 2.5))


def banner(top):
    """Cloth with folds: a grid hanging from a rod, swallowtail hem, team colour + gold trim."""
    bm = bmesh.new()
    nx, nz = 8, 14
    W, Hh = 0.95, 2.3
    vs = []
    for j in range(nz + 1):
        row = []
        for i in range(nx + 1):
            u, t = i / nx, j / nz
            x = (u - 0.5) * W
            z = -t * Hh
            if t > 0.82:                                      # swallowtail
                z += (1 - abs(u - 0.5) * 2) * (t - 0.82) * 2.2
            yv = 0.06 * math.sin(u * math.tau * 1.5 + t * 2) * (0.3 + t)
            row.append(bm.verts.new((x, yv, z)))
        vs.append(row)
    for j in range(nz):
        for i in range(nx):
            bm.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    gold = P["gold"]
    paint(bm, None, per_vertex=lambda co, n: gold if (abs(co.x) > W / 2 - 0.09 or co.z > -0.12) else P["team"])
    put(bm, "plain", loc=top, solidify=0.04)
    put(paint(cyl(0.04, 0.04, 1.2, 6, 0), P["wood"], 0), "plain", loc=top + Vector((-0.6, 0.02, 0)), rot=(0, math.pi / 2, 0))


def reliquary_core(at):
    x, y = at
    smooth = STYLE != "pixel"
    prof = [(1.75, 0.0), (1.75, 0.32), (1.5, 0.38), (1.25, 0.42), (1.2, 0.85), (1.0, 0.9), (0.8, 0.95), (0.85, 1.25), (0.95, 1.32), (0.0, 1.34)]
    bm = lathe(prof, 24 if smooth else 8)
    paint(bm, None, fn=lambda f: jit(P["stone_l"] if f.normal.z > 0.6 else P["stone"], 0.03))
    put(bm, "stone", loc=(x, y, 0), bevel=(0.04, 2, 0.5) if smooth else None, flat=not smooth)
    for k in range(6):                                        # gilded cage ribs
        a = k / 6 * math.tau
        pts = [(Vector((math.cos(a) * r, math.sin(a) * r, z)), 0.07) for r, z in ((0.95, 1.3), (1.05, 1.9), (0.85, 2.6), (0.35, 3.1), (0.0, 3.25))]
        bm = skin(pts, [(i, i + 1) for i in range(4)], 1 if STYLE != "pixel" else 0)
        put(paint(bm, P["gold"] if STYLE != "pixel" else P["iron"], 0), "plain", loc=(x, y, 0))
    cr = bmesh.new()
    bmesh.ops.create_cone(cr, cap_ends=True, segments=6, radius1=0.48, radius2=0.0, depth=1.3)
    xf(cr, Matrix.Translation((0, 0, 0.65)))
    bot = bmesh.new()
    bmesh.ops.create_cone(bot, cap_ends=True, segments=6, radius1=0.0, radius2=0.48, depth=0.6)
    xf(bot, Matrix.Translation((0, 0, -0.3)))
    put(paint(aa.merge(cr, bot), P["crystal"], 0.08), "Glow", loc=(x, y, 2.05), flat=True)
    for k in range(5):                                        # shards orbiting low
        a = k / 5 * math.tau + 0.4
        sh = bmesh.new()
        bmesh.ops.create_cone(sh, cap_ends=True, segments=5, radius1=0.12, radius2=0.0, depth=0.45)
        put(paint(sh, P["crystal"], 0.08), "Glow", loc=(x + math.cos(a) * 1.35, y + math.sin(a) * 1.35, 1.5 + 0.2 * math.sin(k * 2)),
            rot=(R.uniform(-0.4, 0.4), R.uniform(-0.4, 0.4), 0), flat=True)


def brazier(at):
    x, y = at
    seg = 14 if STYLE != "pixel" else 8
    bowl = lathe([(0.12, 0.0), (0.22, 0.05), (0.42, 0.3), (0.5, 0.36), (0.46, 0.4), (0.0, 0.32)], seg)
    put(paint(bowl, P["iron"], 0), "plain", loc=(x, y, 0.92), flat=STYLE == "pixel")
    for k in range(3):                                        # tripod legs
        a = k / 3 * math.tau
        pts = [(Vector((math.cos(a) * 0.12, math.sin(a) * 0.12, 0.95)), 0.05), (Vector((math.cos(a) * 0.28, math.sin(a) * 0.28, 0.45)), 0.045),
               (Vector((math.cos(a) * 0.4, math.sin(a) * 0.4, 0.0)), 0.06)]
        put(paint(skin(pts, [(0, 1), (1, 2)], 1), P["iron"], 0), "plain", loc=(x, y, 0))
    put(paint(blob(0.32, (0, 0, 1.2), 1, 0.25, 2.0, 0.5, R.uniform(0, 9)), lin(0xff7a2a), 0), "Glow", loc=(x, y, 0))   # embers
    for k, (dx, dy, r) in enumerate(((0, 0, 0.22), (0.12, 0.08, 0.14), (-0.1, 0.1, 0.13), (0.02, -0.12, 0.12))):
        put(paint(flame((dx, dy, 1.38 + (0 if k == 0 else -0.05)), r), P["flame"], 0), "Glow", loc=(x, y, 0))


def candles(at):
    for k in range(R.randint(4, 6)):
        p = Vector((at[0], at[1], 0)) + Vector((R.uniform(-0.45, 0.45), R.uniform(-0.45, 0.45), 0))
        h = R.uniform(0.22, 0.55)
        prof = [(0.07, 0), (0.07, h * 0.8), (0.085, h * 0.85), (0.065, h), (0.0, h)] if STYLE != "pixel" else [(0.07, 0), (0.07, h), (0.0, h)]
        put(paint(lathe(prof, 10 if STYLE != "pixel" else 6), P["wax"], 0.03), "plain", loc=p)
        put(paint(flame((0, 0, h + 0.07), 0.045), P["flame"], 0), "Glow", loc=p)


def ruin_wall(x0, x1, y, h):
    x = x0
    while x < x1 - 0.2:
        w = min(x1 - x, R.uniform(1.8, 2.8))
        hh = h * R.uniform(0.5, 1.0)
        wall_piece(w - 0.04, 0.75, hh, (x + w / 2, y, 0), 0.0, jagged=0.5)
        x += w
    for k in range(2):
        for bm in pointed_arch(1.0, 1.2 + h * 0.15, 0.24, 0.85, 3 if STYLE != "pixel" else 4):
            paint(bm, None, fn=stone_colour())
            put(bm, "stone", loc=(x0 + 2.5 + k * 4, y, 0), bevel=True)
    for k in range(4):
        rock(R.uniform(0.18, 0.35), (R.uniform(x0, x1), y + R.choice((-1, 1)) * R.uniform(0.6, 1.0), 0.05))


def gravestone(at, rz, kind):
    if kind == 2:                                             # celtic-ish cross
        bm = aa.merge(box(0.22, 0.16, 1.05, (0, 0, 0)), box(0.62, 0.16, 0.2, (0, 0, 0.66)))
    else:
        bm = bmesh.new()
        pts = [(-0.3, 0), (0.3, 0)]
        n = 7
        for k in range(n + 1):
            a = k / n * math.pi
            if kind == 0:
                pts.append((0.3 * math.cos(a), 0.6 + 0.3 * math.sin(a)))
            else:                                             # pointed gothic top
                pts.append((0.3 * math.cos(a), 0.6 + 0.42 * math.sin(a) ** 0.7 * (1 - abs(math.cos(a)) * 0.2)))
        vs = [bm.verts.new((px, -0.09, pz)) for px, pz in pts]
        f = bm.faces.new(vs)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        ext = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
        bmesh.ops.translate(bm, vec=(0, 0.18, 0), verts=[v for v in ext["geom"] if isinstance(v, bmesh.types.BMVert)])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if STYLE == "painted":
        wonk(bm, 0.03)
    paint(bm, None, fn=lambda f: jit(P["moss"] if (f.normal.z > 0.7 and R.random() < 0.6) else P["stone_d"], 0.06))
    put(bm, "stone", loc=at, rot=(R.uniform(-0.12, 0.12), R.uniform(-0.15, 0.15), rz), bevel=(KIT["bw"] * 0.5, KIT["bs"], 0.5))
    put(paint(box(0.8, 0.5, 0.12, (0, 0.1, 0)), P["stone_d"], 0.05), "stone", loc=at, rot=(0, 0, rz), bevel=(KIT["bw"] * 0.4, KIT["bs"], 0.5))


# ------------------------------------------------------------------ trees
def tree_skel(base, height, spread, depth, seed, dead=False):
    """Gnarled trunk + branches as a skin skeleton. Returns points, edges, branch tips."""
    rr = random.Random(seed)
    pts, edges, tips = [], [], []

    def grow(i0, p, d, length, r, lvl):
        steps = 4 if lvl == 0 else 3
        prev = i0
        for s in range(steps):
            d = (d + Vector((rr.uniform(-0.35, 0.35), rr.uniform(-0.35, 0.35), rr.uniform(-0.1, 0.25)))).normalized()
            p = p + d * (length / steps)
            r2 = r * (1 - 0.5 * (s + 1) / steps)
            pts.append((p.copy(), max(0.025, r2)))
            edges.append((prev, len(pts) - 1))
            prev = len(pts) - 1
            if lvl < depth and s >= (1 if lvl == 0 else 0) and (s == steps - 1 or rr.random() < 0.5):
                for k in range(2 if s == steps - 1 else 1):
                    nd = (d + Vector((rr.uniform(-1, 1), rr.uniform(-1, 1), rr.uniform(-0.1, 0.5))) * spread).normalized()
                    grow(prev, p, nd, length * 0.62, r2 * 0.75, lvl + 1)
        if lvl >= depth - (0 if dead else 1):
            tips.append(p.copy())

    pts.append((Vector(base), 0.5))
    for k in range(4):                                         # root flare
        a = k / 4 * math.tau + rr.uniform(0, 0.5)
        pts.append((Vector(base) + Vector((math.cos(a) * 0.75, math.sin(a) * 0.75, -0.05)), 0.12))
        edges.append((0, len(pts) - 1))
    pts.append((Vector(base) + Vector((0, 0, 0.35)), 0.34))
    edges.append((0, len(pts) - 1))
    grow(len(pts) - 1, pts[-1][0], Vector((0.1, 0.05, 1)).normalized(), height, 0.3, 0)
    return pts, edges, tips


def tree(at, height, dead=False, seed=3):
    pts, edges, tips = tree_skel(Vector((0, 0, 0)), height, 0.9 if dead else 0.7, 3 if dead else 2, seed, dead)
    bm = skin(pts, edges, 1)
    if STYLE == "painted":
        wonk(bm, 0.04, 2.0)
    paint(bm, None, per_vertex=lambda co, n: mix([c * 0.7 for c in P["bark"]], P["bark"], co.z / 4))
    put(bm, "wood", loc=at, flat=STYLE == "pixel")
    if dead:
        return
    # canopy: overlapping clumps at the branch tips
    rr = random.Random(seed + 1)
    for k, tip in enumerate(tips):
        r = rr.uniform(0.9, 1.35)
        canopy_clump(Vector(at) + tip + Vector((0, 0, 0.3)), r, rr.uniform(0, 40))
    canopy_clump(Vector(at) + Vector((0.2, 0, height * 0.95)), 1.7, 3.3)


def canopy_clump(c, r, seed, squash=0.78):
    if STYLE == "pixel":
        bm = blob(r, (0, 0, 0), 2, 0.28, 2.6, squash, seed)
    else:
        bm = blob(r, (0, 0, 0), 3, 0.16, 1.4, squash, seed)
    top = P["leaves_l"]
    paint(bm, None, per_vertex=lambda co, n: mix(P["leaves"], top, 0.35 + 0.65 * (co.z / (r * squash))))
    o = put(bm, "leaves", loc=c, flat=STYLE == "pixel")
    if STYLE != "pixel":
        CUSTOM_NORMALS.add(o.name)                             # sphere normals: one soft shadow per clump


def bush(at, r):
    for k in range(3):
        canopy_clump(Vector(at) + Vector((R.uniform(-r, r) * 0.6, R.uniform(-r, r) * 0.6, r * 0.45)), r * R.uniform(0.6, 0.85), R.uniform(0, 50), 0.7)


# ------------------------------------------------------------------ water channel + reeds
def channel():
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=4, y_segments=40, size=0.5)
    put(paint(xf(bm, Matrix.Diagonal((CH_W * 2.3, 10.2, 1, 1))), lin(0x1f3a44), 0), "Water",
        loc=(10.2, CH_A * 10.2 + CH_B, -0.32), rot=(0, 0, math.atan(CH_A) + math.pi / 2))
    d = Vector((1, CH_A, 0)).normalized()
    nrm = Vector((-d.y, d.x, 0))
    step = 0.55 if STYLE == "pixel" else 0.95
    for s in (-1, 1):
        i = 0
        while i * step < 13:
            p = Vector((CH_X0, CH_A * CH_X0 + CH_B, 0)) + d * (i * step) + nrm * s * (CH_W + 0.22)
            i += 1
            if abs(p.x) > 14.5 or abs(p.y) > 10.5 or R.random() < 0.15:
                continue
            bm = box(step * 0.9, 0.48, R.uniform(0.28, 0.42), (0, 0, -0.22))
            paint(bm, None, fn=lambda f: jit(P["stone_d"] if f.normal.z < 0.5 else P["stone"], 0.06))
            put(bm, "stone", loc=p, rot=(0, 0, math.atan(CH_A) + R.uniform(-0.1, 0.1)), bevel=True)
            if R.random() < 0.45:
                reeds(p + nrm * s * 0.65)


def reeds(at):
    bm = bmesh.new()
    for k in range(9):
        a = R.uniform(0, math.tau)
        h = R.uniform(0.6, 1.2)
        b = Vector((math.cos(a) * 0.22, math.sin(a) * 0.22, 0))
        tip = b + Vector((math.cos(a) * 0.3, math.sin(a) * 0.3, h))
        mid = (b + tip) / 2 + Vector((0, 0, 0.05))
        side = Vector((-math.sin(a), math.cos(a), 0)) * 0.045
        v = [bm.verts.new(b - side), bm.verts.new(b + side), bm.verts.new(mid + side * 0.7), bm.verts.new(mid - side * 0.7), bm.verts.new(tip)]
        bm.faces.new((v[0], v[1], v[2], v[3]))
        bm.faces.new((v[3], v[2], v[4]))
        if k % 3 == 0:                                        # cattail head
            hd = cyl(0.04, 0.04, 0.18, 5, 0)
            xf(hd, Matrix.Translation(mid + (tip - mid) * 0.5))
            paint(hd, lin(0x5a3e2c), 0)
            put(hd, "plain", loc=at)
    paint(bm, None, per_vertex=lambda co, n: mix([c * 0.6 for c in P["reed"]], P["reed"], co.z))
    put(bm, "plain", loc=at)


# ------------------------------------------------------------------ hero: skin-modifier body + sculpted parts
def hero(at, facing):
    H, G = [], []
    sm = 2 if STYLE != "pixel" else 1

    def add(bm, glow=False):
        (G if glow else H).append(bm)

    S = 1.0
    pts = [
        ((0, 0, 0.66), (0.15, 0.17)),       # 0 pelvis (root)
        ((0, 0, 0.82), (0.12, 0.145)),      # 1 waist
        ((0.01, 0, 0.99), (0.155, 0.185)),  # 2 chest
        ((0.01, 0, 1.15), 0.06),            # 3 neck
        ((0.02, 0, 1.24), 0.055),           # 4 head base (inside head)
    ]
    edges = [(0, 1), (1, 2), (2, 3), (3, 4)]
    for s in (-1, 1):
        b = len(pts)
        pts += [((0, s * 0.09, 0.6), 0.085), ((0.04, s * 0.11, 0.35), 0.065), ((0.0, s * 0.12, 0.1), 0.062), ((0.14, s * 0.12, 0.05), 0.05)]
        edges += [(0, b), (b, b + 1), (b + 1, b + 2), (b + 2, b + 3)]
    for s in (-1, 1):
        b = len(pts)
        hand = (0.2, 0.34, 0.68) if s > 0 else (0.06, -0.34, 0.66)
        pts += [((0, s * 0.19, 1.07), 0.06), ((0.03, s * 0.29, 0.86), 0.05), ((hand[0], hand[1], hand[2]), 0.055)]
        edges += [(2, b), (b, b + 1), (b + 1, b + 2)]
    body = skin([(Vector(p), r) for p, r in pts], edges, sm)

    def body_col(co, n):
        x, y, z = co
        if abs(y) > 0.2 and z > 0.6:                          # arms
            if z > 0.92:
                return HERO["cloth"]
            return HERO["leather"] if z < 0.74 else HERO["steel_d"]
        if z < 0.2:
            return HERO["leather"]
        if z < 0.6:
            return HERO["cloth"]
        if z > 1.12:
            return HERO["skin"]
        if 0.63 < z < 0.7:
            return HERO["leather"]
        return mix(HERO["steel"], [c * 1.1 for c in HERO["steel"]], (z - 0.7) / 0.4)
    paint(body, None, per_vertex=body_col)
    add(body)

    # head: slightly squashed sphere with a softer chin
    hd = bmesh.new()
    bmesh.ops.create_uvsphere(hd, u_segments=28 if sm > 1 else 16, v_segments=18 if sm > 1 else 10, radius=0.3)
    for v in hd.verts:
        if v.co.z < -0.05 and v.co.x > -0.1:
            v.co.x *= 0.93
            v.co.y *= 0.9 + 0.1 * (1 + v.co.z / 0.3)
    xf(hd, Matrix.Translation((0.02, 0, 1.46)) @ Matrix.Diagonal((0.98, 1.0, 0.97, 1)))
    paint(hd, HERO["skin"], 0)
    add(hd)
    # anime eyes: dark iris ovals + one white catch-light each, sitting on the face surface
    for s in (-1, 1):
        ey, ez = s * 0.1, 1.43
        ex = 0.02 + math.sqrt(max(0.0, 0.3 ** 2 - ey ** 2 - (ez - 1.46) ** 2)) * 0.98 - 0.012
        e = aa.ico(1.0, 2)
        xf(e, Matrix.Translation((ex, ey, ez)) @ Matrix.Rotation(s * -0.32, 4, "Z") @ Matrix.Diagonal((0.025, 0.05, 0.072, 1)))
        add(paint(e, HERO["eye"], 0))
        hl = aa.ico(1.0, 1)
        xf(hl, Matrix.Translation((ex + 0.017, ey - s * 0.012, ez + 0.03)) @ Matrix.Diagonal((0.012, 0.017, 0.017, 1)))
        add(paint(hl, HERO["white"], 0))
    m = aa.ico(1.0, 1)
    xf(m, Matrix.Translation((0.305, 0, 1.33)) @ Matrix.Diagonal((0.01, 0.03, 0.01, 1)))
    add(paint(m, HERO["mouth"], 0))

    # hair: cap with the face cut out, bangs, side locks, a long ponytail
    cap = bmesh.new()
    bmesh.ops.create_uvsphere(cap, u_segments=28 if sm > 1 else 16, v_segments=18 if sm > 1 else 10, radius=0.335)
    xf(cap, Matrix.Translation((-0.025, 0, 1.5)) @ Matrix.Diagonal((1.0, 1.03, 0.97, 1)))
    bmesh.ops.delete(cap, geom=[v for v in cap.verts if v.co.x > 0.1 and v.co.z < 1.62], context="VERTS")
    hair_col = lambda co, n: mix(HERO["hair_d"], HERO["hair"], (co.z - 1.2) / 0.45)  # noqa: E731
    paint(cap, None, per_vertex=hair_col)
    H.append(("solid", cap))
    locks = []
    for y in (-0.17, -0.06, 0.05, 0.16):
        locks.append([(Vector((0.2, y, 1.76)), 0.075), (Vector((0.3, y * 1.1, 1.62)), 0.055), (Vector((0.33, y * 1.15, 1.5)), 0.02)])
    for s in (-1, 1):
        locks.append([(Vector((0.12, s * 0.28, 1.62)), 0.07), (Vector((0.17, s * 0.31, 1.4)), 0.055), (Vector((0.2, s * 0.29, 1.18)), 0.02)])
    locks.append([(Vector((-0.28, 0, 1.66)), 0.11), (Vector((-0.45, 0, 1.5)), 0.12), (Vector((-0.5, 0, 1.2)), 0.1),
                  (Vector((-0.45, 0, 0.95)), 0.07), (Vector((-0.36, 0, 0.75)), 0.02)])
    for lk in locks:
        bm = skin(lk, [(i, i + 1) for i in range(len(lk) - 1)], sm)
        add(paint(bm, None, per_vertex=hair_col))
    tie = lathe([(0.11, 0), (0.12, 0.03), (0.12, 0.07), (0.11, 0.1)], 12)
    xf(tie, Matrix.Translation((-0.3, 0, 1.62)) @ Matrix.Rotation(-1.0, 4, "Y"))
    add(paint(tie, HERO["team"], 0))

    # armour skirt with a scalloped hem and team trim
    sk = bmesh.new()
    segs, rows = 24 if sm > 1 else 12, 5
    ring = []
    for j in range(rows + 1):
        t = j / rows
        z = 0.74 - t * 0.38
        rr = 0.18 + t * 0.17
        ring.append([sk.verts.new(((rr + (0.025 * t if k % 2 else 0)) * math.cos(k / segs * math.tau),
                                   (rr + (0.025 * t if k % 2 else 0)) * math.sin(k / segs * math.tau), z)) for k in range(segs)])
    for a, b in zip(ring, ring[1:]):
        for k in range(segs):
            sk.faces.new((a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]))
    paint(sk, None, per_vertex=lambda co, n: HERO["team"] if co.z < 0.43 else HERO["cloth"])
    H.append(("solid", sk))

    for s in (-1, 1):                                         # pauldrons with team rims
        pd = bmesh.new()
        bmesh.ops.create_uvsphere(pd, u_segments=16, v_segments=10, radius=0.15)
        bmesh.ops.delete(pd, geom=[v for v in pd.verts if v.co.z < -0.04], context="VERTS")
        xf(pd, Matrix.Translation((0, s * 0.255, 1.08)) @ Matrix.Rotation(s * 0.45, 4, "X") @ Matrix.Diagonal((1.0, 1.05, 0.8, 1)))
        paint(pd, None, per_vertex=lambda co, n: HERO["team"] if co.z < 1.06 else HERO["steel_d"])
        H.append(("solid", pd))
    col = lathe([(0.14, 1.1), (0.15, 1.13), (0.12, 1.19), (0.0, 1.19)], 16, cap=False)
    add(paint(col, HERO["team"], 0))
    belt = lathe([(0.165, 0.64), (0.17, 0.66), (0.17, 0.69), (0.165, 0.71)], 16)
    add(paint(belt, HERO["leather"], 0))
    add(paint(box(0.05, 0.1, 0.08, (0.165, 0, 0.635)), HERO["gold"], 0))

    # cape hanging from the shoulders, blowing back a little
    cp = bmesh.new()
    nx, nz = 8, 10
    vs = []
    for j in range(nz + 1):
        row = []
        for i in range(nx + 1):
            u, t = i / nx, j / nz
            w = 0.5 + 0.28 * t
            y = (u - 0.5) * w
            z = 1.12 - t * 0.98
            x = -0.2 - 0.14 * t - 0.035 * math.sin(u * math.tau * 2.0) * t - 0.08 * t * t
            row.append(cp.verts.new((x, y, z)))
        vs.append(row)
    for j in range(nz):
        for i in range(nx):
            cp.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    paint(cp, None, per_vertex=lambda co, n: HERO["team"] if co.z < 0.26 else lin(0x2e3650))
    H.append(("solid", cp))

    # sword: bevelled tapering blade (glows), gold guard, leather grip, pommel
    blade = box(1.1, 0.085, 0.026, (0.55, 0, -0.013))
    for v in blade.verts:
        if v.co.x > 1.0:
            v.co.y *= 0.05
            v.co.x += 0.12
    blade = densify(blade, 0.3)
    hand = Vector((0.2, 0.34, 0.68))
    M = Matrix.Translation(hand) @ Matrix.Rotation(-0.42, 4, "Y") @ Matrix.Rotation(0.12, 4, "Z")
    xf(blade, M @ Matrix.Translation((0.1, 0, 0)))
    add(paint(blade, HERO["blade"], 0), glow=True)
    gd = box(0.06, 0.34, 0.06, (0.07, 0, -0.03))
    xf(gd, M)
    H.append(("bevel", paint(gd, HERO["gold"], 0)))
    gr = cyl(0.03, 0.03, 0.2, 8, 0)
    xf(gr, M @ Matrix.Translation((0.06, 0, 0)) @ Matrix.Rotation(-math.pi / 2, 4, "Y"))
    add(paint(gr, HERO["leather"], 0))
    pm = aa.ico(0.045, 2, (-0.16, 0, 0))
    xf(pm, M)
    add(paint(pm, HERO["gold"], 0))

    for item in H:
        kind, bm = item if isinstance(item, tuple) else ("plain", item)
        put(bm, "Hero", loc=at, rot=(0, 0, facing), scale=(1.45,) * 3,
            solidify=0.025 if kind == "solid" else 0.0, bevel=(0.012, 2, 0.5) if kind == "bevel" else None)
    for bm in G:
        put(bm, "HeroGlow", loc=at, rot=(0, 0, facing), scale=(1.45,) * 3)


# ------------------------------------------------------------------ build + bake + export
def scatter_ok(x, y, pad=1.0):
    return (road_d(x, y) > ROAD_W + pad and chan_d(x, y) > CH_W + pad and (Vector((x, y, 0)) - CORE).length > 4.2
            and not (-9.0 < x < -4.0 and 2.1 < y < 7.1) and not (-4 < x < 7 and 8.6 < y < 10.2))


def build():
    aa.reset()
    ground()
    paving()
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
    n_rocks = {"pixel": 40, "painted": 18, "toon": 16}[STYLE]
    for k in range(n_rocks):
        for _ in range(200):
            x, y = R.uniform(-14, 14), R.uniform(-10, 10)
            if scatter_ok(x, y):
                break
        rock(R.uniform(0.15, 0.5) if STYLE != "pixel" else R.uniform(0.1, 0.35), (x, y, ground_h(x, y)))
    for k, (x, y) in enumerate(((-11.5, 6.5), (-10.2, 7.8), (-12.6, 8.4), (-9.0, 6.2), (-13.2, 5.6))):
        gravestone((x, y, ground_h(x, y)), R.uniform(-0.3, 0.3), k % 3)
    tree((12.3, 1.5, ground_h(12.3, 1.5)), 3.4, seed=5)
    tree((-2.6, -8.2, ground_h(-2.6, -8.2)), 3.0, dead=True, seed=11)
    for (x, y, r) in ((-13.0, -1.0, 0.9), (13.2, -6.5, 1.0), (-6.5, -9.3, 0.8), (8.5, -8.8, 0.9), (-13.4, 9.4, 0.8), (13.4, 9.5, 0.9)):
        bush((x, y, ground_h(x, y)), r)
    hero((-1.2, ROAD_K * -1.2 - 0.3, 0), -0.75)   # three-quarter view toward the camera
    return finalize()


def finalize():
    """Apply modifiers, shade, then join each group into one object (one draw per group in three.js)."""
    # apply modifiers, shade, then join each group into one object (one draw per group in three.js)
    dg = bpy.context.evaluated_depsgraph_get()
    for g, objs in GROUPS.items():
        for o in objs:
            if o.modifiers:
                me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
                o.modifiers.clear()
                old = o.data
                o.data = me
                bpy.data.meshes.remove(old)
    sphere_normals()
    for g, objs in GROUPS.items():
        bpy.ops.object.select_all(action="DESELECT")
        sel = [o for o in objs if o.name not in CUSTOM_NORMALS]
        for o in sel:
            o.select_set(True)
        if sel:
            bpy.context.view_layer.objects.active = sel[0]
            ang = 1.0 if g in ("Glow", "HeroGlow") and STYLE == "pixel" else KIT["smooth"]
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(ang))
            flat = [o for o in sel if o.get("flat")]
            if flat:
                bpy.ops.object.select_all(action="DESELECT")
                for o in flat:
                    o.select_set(True)
                bpy.context.view_layer.objects.active = flat[0]
                bpy.ops.object.shade_flat()
    joined = {}
    for g, objs in GROUPS.items():
        if not objs:
            continue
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


def sphere_normals():
    """Foliage clumps: every normal points away from the clump centre, so each reads as one soft ball."""
    for g in ("leaves",):
        for o in GROUPS[g]:
            if o.name not in CUSTOM_NORMALS:
                continue
            me = o.data
            c = sum((v.co for v in me.vertices), Vector()) / max(1, len(me.vertices))
            c.z -= 0.15
            for p in me.polygons:
                p.use_smooth = True
            me.normals_split_custom_set_from_vertices([(v.co - c).normalized() for v in me.vertices])


def bake_ao(joined):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    try:
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        sc.cycles.device = "GPU"
    except Exception as e:  # noqa: BLE001
        print("GPU unavailable:", e)
    sc.cycles.samples = 32
    sc.render.bake.target = "VERTEX_COLORS"
    sc.world = sc.world or bpy.data.worlds.new("W")
    sc.world.light_settings.distance = 1.6
    targets = [o for g, o in joined.items() if g not in NO_AO]
    for o in targets:
        ao = o.data.color_attributes.new("AO", "FLOAT_COLOR", "CORNER")
        o.data.color_attributes.active_color = ao
    bpy.ops.object.select_all(action="DESELECT")
    for o in targets:
        o.select_set(True)
    bpy.context.view_layer.objects.active = targets[0]
    bpy.ops.object.bake(type="AO")
    s = KIT["ao"]
    for g, o in joined.items():
        me = o.data
        col = me.color_attributes["Col"].data
        ao = me.color_attributes["AO"].data if "AO" in me.color_attributes else None
        lit = me.color_attributes.new("Lit", "FLOAT_COLOR", "CORNER")
        for li in range(len(me.loops)):
            c = list(col[li].color[:3])
            if ao is not None:
                a = ao[li].color[0]
                k = (1 - s) + s * a ** 0.9
                if STYLE == "painted":                       # painted light: dark feet, lifted heads
                    z = me.vertices[me.loops[li].vertex_index].co.z
                    k *= 0.85 + 0.2 * min(1.0, max(0.0, z / 7))
                c = [x * k for x in c]
            lit.data[li].color = (*c, 1.0)


def export(joined, path):
    for o in joined.values():
        me = o.data
        me.color_attributes.active_color = me.color_attributes["Lit"]
        me.color_attributes.render_color_index = list(me.color_attributes).index(me.color_attributes["Lit"])
    kw = dict(filepath=path, export_format="GLB", export_apply=True, export_yup=True)
    try:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color="ACTIVE", export_all_vertex_colors=False)
    except TypeError:
        bpy.ops.export_scene.gltf(**kw, export_vertex_color="ACTIVE")
    print("EXPORTED", path, os.path.getsize(path))


def main():
    joined = build()
    bake_ao(joined)
    tris = {g: sum(len(p.vertices) - 2 for p in o.data.polygons) for g, o in joined.items()}
    print("TRIS", STYLE, sum(tris.values()), tris)
    export(joined, os.path.join(OUT, f"scene_{STYLE}.glb"))
    print("BUILD_OK")


if __name__ == "__main__":
    main()
