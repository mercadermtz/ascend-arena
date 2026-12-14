"""Style lab v3 characters (ascend-arena-50z): knight, mage, golem, minion, swordswoman.

Imported after `import build_styled as K`. Every part goes into K.GROUPS["Hero"] / ["HeroGlow"].
Each character is built at true metres around its feet (origin), front = +X, then placed with
loc=at, rot=(0, 0, facing). Style-native through K.STYLE:
  painted  chunky exaggerated forms, slight wonk, soft subdivision, rounded bevels on hard parts
  toon     smooth rounded shapes, clean big masses, higher ring counts
  pixel    fewer segments, subsurf 1, crisp flat-shaded armour plates
"""
import math

import bmesh
from mathutils import Matrix, Vector

import aa
import build_styled as K

STYLE = K.STYLE
PIX = STYLE == "pixel"
SM = 1 if PIX else 2                      # skin subdivision
SEG = 10 if PIX else (20 if STYLE == "toon" else 16)   # lathe ring segments
ICO = 1 if PIX else 2                     # icosphere subdivisions for small balls
HARD = {"painted": (0.025, 2, 0.6), "toon": (0.02, 3, 0.5), "pixel": (0.008, 1, 0.5)}[STYLE]
WONK = 0.025 if STYLE == "painted" else 0.0
EX = 1.22 if STYLE == "painted" else 1.0   # painted: exaggerated extremities (shoulders, fists, weapon heads, hats)

L = K.lin
TEAM = {"blue": L(0x3f78e0), "red": L(0xd8483a)}
TEAM_D = {"blue": L(0x24407e), "red": L(0x7a2420)}
GOLD = L(0xe0b04a)
C = {k: L(v) for k, v in dict(
    steel=0xb4bccb, steel_d=0x6c7486, iron=0x3d4252, leather=0x6b4a36, leather_d=0x45301f, skin=0xf0c4a8,
    wood=0x7a5536, cloth=0x3e4760, dark=0x16181f, eye=0x1d2f6e, white=0xffffff, beard=0xd9d4cc,
    rock=0x9a948a, rock_d=0x625c56, moss=0x6f9a4a, visor=0xbfe6ff, mouth=0x8a4a48, robe_in=0x2a2f45).items()}


class Rig:
    """Collects parts of one character, then puts them in place."""

    def __init__(self):
        self.parts = []     # (bm, kind, glow, flat)

    def add(self, bm, kind="plain", glow=False, flat=False):
        if WONK and kind in ("hard", "solid") and not glow:
            K.wonk(bm, WONK, 2.2)
        self.parts.append((bm, kind, glow, flat))
        return bm

    def emit(self, at, facing, scale=1.0):
        for bm, kind, glow, flat in self.parts:
            K.put(bm, "HeroGlow" if glow else "Hero", loc=at, rot=(0, 0, facing), scale=(scale,) * 3,
                  bevel=HARD if kind == "hard" else None,
                  solidify=0.02 if kind == "solid" else 0.0, flat=flat and PIX)


def V(*a):
    return Vector(a)


def ball(r, at, subdiv=None, sx=1.0, sy=1.0, sz=1.0):
    bm = aa.ico(1.0, subdiv if subdiv is not None else ICO + 1)
    return K.xf(bm, Matrix.Translation(at) @ Matrix.Diagonal((r * sx, r * sy, r * sz, 1)))


def uvball(r, at, u=None, v=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u or SEG, v_segments=v or max(6, SEG * 2 // 3), radius=r)
    return K.xf(bm, Matrix.Translation(at))


def dome(r, at, cut=0.0, sx=1.0, sy=1.0, sz=1.0, rot=None):
    """Upper part of a sphere (z > cut*r)."""
    bm = uvball(r, (0, 0, 0))
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < cut * r - 1e-4], context="VERTS")
    m = Matrix.Translation(at) @ (rot or Matrix()) @ Matrix.Diagonal((sx, sy, sz, 1))
    return K.xf(bm, m)


def along(bm, a, b):
    """Map a mesh built along +Z (z in 0..len) onto segment a->b."""
    a, b = Vector(a), Vector(b)
    d = b - a
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    return K.xf(bm, Matrix.Translation(a) @ q.to_matrix().to_4x4())


def rod(r, a, b, n=None):
    bm = K.cyl(r, r, (Vector(b) - Vector(a)).length, n or (6 if PIX else 10), 0)
    return along(bm, a, b)


def eyes(rig, head_c, head_r, spread, z_off, iris=None, size=1.0, glow=False, col=None):
    """Anime eyes on a head sphere: dark oval + white catch-light (or two glowing slits)."""
    for s in (-1, 1):
        ey, ez = s * spread, head_c[2] + z_off
        dx = math.sqrt(max(0.0, head_r ** 2 - spread ** 2 - z_off ** 2))
        ex = head_c[0] + dx * 0.97
        e = K.xf(aa.ico(1.0, ICO), Matrix.Translation((ex, head_c[1] + ey, ez)) @ Matrix.Rotation(s * -0.35, 4, "Z")
                 @ Matrix.Diagonal((0.02 * size, 0.04 * size, 0.058 * size, 1)))
        rig.add(K.paint(e, col or iris or C["eye"], 0), kind="glow", glow=glow)
        if not glow:
            hl = K.xf(aa.ico(1.0, 1), Matrix.Translation((ex + 0.014 * size, head_c[1] + ey - s * 0.01 * size, ez + 0.022 * size))
                      @ Matrix.Diagonal((0.01 * size, 0.014 * size, 0.014 * size, 1)))
            rig.add(K.paint(hl, C["white"], 0), kind="glow")


# ================================================================== knight
def knight(at, facing, team):
    rig = Rig()
    T, TD = TEAM[team], TEAM_D[team]
    pts = [
        (V(0, 0, 0.88), (0.24, 0.27)),    # 0 pelvis (root)
        (V(0, 0, 1.04), (0.24, 0.29)),    # 1 waist
        (V(0.02, 0, 1.28), (0.31, 0.38)),  # 2 chest (barrel)
        (V(0.02, 0, 1.52), 0.12),          # 3 neck
    ]
    edges = [(0, 1), (1, 2), (2, 3)]
    for s in (-1, 1):                    # legs: thick, short, wide stance
        b = len(pts)
        pts += [(V(0, s * 0.15, 0.82), 0.15), (V(0.06, s * 0.2, 0.46), 0.14), (V(0, s * 0.22, 0.14), 0.13), (V(0.2, s * 0.22, 0.07), 0.1)]
        edges += [(0, b), (b, b + 1), (b + 1, b + 2), (b + 2, b + 3)]
    hand_r, hand_l = V(0.28, -0.56, 0.98), V(0.34, 0.5, 1.08)
    for s, hand in ((-1, hand_r), (1, hand_l)):
        b = len(pts)
        pts += [(V(0, s * 0.36, 1.4), 0.13), (V(0.02, s * 0.56, 1.16), 0.12), (hand, 0.1)]
        edges += [(2, b), (b, b + 1), (b + 1, b + 2)]

    def body_col(co, n):
        x, y, z = co
        if z < 0.2:
            return C["iron"]
        if 0.4 < z < 0.52 and abs(y) < 0.4:   # knee cops
            return C["steel"]
        if abs(y) > 0.3 and z > 0.85:         # arms
            return C["steel_d"] if z < 1.25 else C["steel"]
        if 0.96 < z < 1.04:
            return C["leather"]
        return K.mix(C["steel_d"], C["steel"], (z - 0.2) / 1.1)
    body = K.skin(pts, edges, SM)
    rig.add(K.paint(body, None, per_vertex=body_col))

    # tabard: front + back panels in team colour with gold hem
    for sx in (1, -1):
        tb = K.box(0.06, 0.4, 0.7, (sx * 0.27, 0, 0.42))
        for v in tb.verts:
            if v.co.z < 0.6:
                v.co.y *= 0.82
            v.co.x += sx * 0.03 * (1 - (v.co.z - 0.42) / 0.7)
        K.densify(tb, 0.15)
        rig.add(K.paint(tb, None, per_vertex=lambda co, n: GOLD if co.z < 0.5 else T), kind="hard")
    belt = K.lathe([(0.29, 0.98), (0.31, 1.0), (0.31, 1.05), (0.29, 1.07)], SEG)
    K.xf(belt, Matrix.Diagonal((1.0, 1.18, 1, 1)))
    rig.add(K.paint(belt, C["leather_d"], 0))
    rig.add(K.paint(K.box(0.07, 0.16, 0.12, (0.33, 0, 0.97)), GOLD, 0), kind="hard")

    # gorget + huge layered pauldrons with team rims
    gor = K.lathe([(0.22, 1.44), (0.24, 1.48), (0.2, 1.6), (0.0, 1.6)], SEG, cap=False)
    rig.add(K.paint(gor, C["steel"], 0), kind="solid")
    for s in (-1, 1):
        for k, (r, z, w) in enumerate(((0.3, 1.5, 1.0), (0.26, 1.38, 1.0))):
            pd = dome(r * EX, (0, s * (0.42 + 0.05 * k) * EX, z), cut=-0.15, sx=1.05, sy=1.15, sz=0.78 * w,
                      rot=Matrix.Rotation(s * (0.35 + 0.2 * k), 4, "X"))
            rig.add(K.paint(pd, None, per_vertex=lambda co, n, z=z: T if co.z < z - 0.02 else C["steel"]),
                    kind="solid", flat=True)
        rig.add(K.paint(ball(0.05, (0.02, s * 0.5, 1.68)), GOLD, 0))       # rivet stud on top

    # great helm: barrel helm with domed top, visor slit, glowing eyes, crest + plume
    hz = 1.56
    helm = K.lathe([(0.0, hz), (0.2, hz), (0.23, hz + 0.08), (0.24, hz + 0.24), (0.23, hz + 0.33), (0.18, hz + 0.42), (0.09, hz + 0.47), (0.0, hz + 0.48)], SEG)
    K.xf(helm, Matrix.Translation((0.04, 0, hz)) @ Matrix.Diagonal((1.12, 1.02, 1.08, 1)) @ Matrix.Translation((0, 0, -hz)))
    rig.add(K.paint(helm, None, per_vertex=lambda co, n: GOLD if abs(co.y) < 0.035 and co.z > hz + 0.3 else C["steel"]), flat=True)
    slit = K.box(0.07, 0.32, 0.07, (0.305, 0, hz + 0.22))
    for v in slit.verts:
        v.co.x -= 0.06 * (v.co.y / 0.15) ** 2
    rig.add(K.paint(slit, C["dark"], 0))
    for s in (-1, 1):
        rig.add(K.paint(ball(0.036, (0.33, s * 0.075, hz + 0.255), sx=0.5, sz=0.6), C["visor"], 0), glow=True)
    vent = K.box(0.05, 0.035, 0.13, (0.31, 0, hz + 0.05))
    rig.add(K.paint(vent, C["dark"], 0))
    crest = K.box(0.4, 0.05, 0.06, (0.02, 0, hz + 0.45))
    rig.add(K.paint(crest, GOLD, 0), kind="hard")
    plume = [(V(0.12, 0, hz + 0.54), 0.09), (V(-0.08, 0, hz + 0.72), 0.14), (V(-0.34, 0, hz + 0.66), 0.13),
             (V(-0.54, 0, hz + 0.42), 0.09), (V(-0.62, 0, hz + 0.16), 0.03)]
    pl = K.skin(plume, [(i, i + 1) for i in range(len(plume) - 1)], SM)
    rig.add(K.paint(pl, None, per_vertex=lambda co, n: K.mix(TD, T, (co.z - hz) / 0.6)))

    # gauntlets
    for hand in (hand_r, hand_l):
        rig.add(K.paint(ball(0.12 * EX, hand, sx=1.1, sy=0.95, sz=0.9), C["steel_d"], 0), flat=True)
        cuff = K.lathe([(0.12, -0.08), (0.135, 0.0), (0.12, 0.06)], SEG)
        along(cuff, hand + V(-0.04, 0, 0.1), hand + V(-0.06, 0, 0.3))
        rig.add(K.paint(cuff, C["steel"], 0))

    # warhammer: shaft through the right fist, angled forward/up; heavy head with gold bands
    d = V(0.35, -0.08, 1.0).normalized()
    a, b = hand_r - d * 0.35, hand_r + d * 0.95
    rig.add(K.paint(rod(0.04, a, b), C["wood"], 0))
    rig.add(K.paint(ball(0.06, a), GOLD, 0))
    hd = K.box(0.26 * EX, 0.26 * EX, 0.48 * EX, (0, 0, -0.24 * EX))
    hm = Matrix.Translation(b) @ d.to_track_quat("Z", "X").to_matrix().to_4x4() @ Matrix.Rotation(math.pi / 2, 4, "Y")
    K.xf(hd, hm)
    rig.add(K.paint(hd, None, per_vertex=lambda co, n: C["iron"]), kind="hard", flat=True)
    for o in (-0.15, 0.15):
        band = K.box(0.3, 0.3, 0.06, (0, 0, o - 0.03))
        K.xf(band, hm)
        rig.add(K.paint(band, GOLD, 0), kind="hard")
    spike = K.cyl(0.07, 0.0, 0.22, 4 if PIX else 6, 0)
    along(spike, b + d * 0.1, b + d * 0.32)
    rig.add(K.paint(spike, C["steel"], 0), flat=True)

    # tower-kite shield strapped to the left forearm, facing forward-left
    outline = [(0.0, 0.58), (0.3, 0.5), (0.34, 0.1), (0.24, -0.35), (0.0, -0.62), (-0.24, -0.35), (-0.34, 0.1), (-0.3, 0.5)]
    def shield_plate(scale, thick, col, dx):
        bm = bmesh.new()
        vs = [bm.verts.new((0, u * scale, w * scale)) for u, w in outline]
        f = bm.faces.new(vs)
        bmesh.ops.poke(bm, faces=[f])
        for v in bm.verts:   # slight convex bow
            v.co.x += 0.08 * (1 - (v.co.y / 0.4) ** 2) * (1 if v.co.x >= 0 else 1)
        ex = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
        for v in [g for g in ex["geom"] if isinstance(g, bmesh.types.BMVert)]:
            v.co.x -= thick
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        K.xf(bm, Matrix.Translation((dx, 0, 0)))
        return K.paint(bm, col, 0)
    sm = Matrix.Translation(hand_l + V(0.12, 0.1, -0.02)) @ Matrix.Rotation(0.55, 4, "Z") @ Matrix.Rotation(-0.08, 4, "Y")
    rig.add(K.xf(shield_plate(1.0, 0.07, C["steel_d"], 0), sm), kind="hard", flat=True)
    rig.add(K.xf(shield_plate(0.86, 0.03, T, 0.03), sm), kind="hard", flat=True)
    em = bmesh.new()   # gold sun emblem: diamond + bar
    for (u, w, su, sw) in ((0, 0.05, 0.13, 0.22), (0, 0.12, 0.3, 0.05)):
        e = K.box(0.03, su, sw, (0.11, u, w - sw / 2))
        K.xf(e, sm)
        rig.add(K.paint(e, GOLD, 0), kind="hard")
    em.free()

    rig.emit(at, facing, 1.12)     # the tank reads as the biggest hero (~2.3 m to the plume)


# ================================================================== mage
def mage(at, facing, team):
    rig = Rig()
    T, TD = TEAM[team], TEAM_D[team]
    robe_c = L(0x4a3f78) if team == "blue" else L(0x5a2f44)
    # flowing robe: flared bell with a hem wave, slightly swept back
    prof = [(0.44, 0.02), (0.42, 0.12), (0.33, 0.45), (0.24, 0.8), (0.19, 1.05), (0.2, 1.18), (0.12, 1.28)]
    robe = K.lathe(prof, SEG * 2 if not PIX else SEG)
    for v in robe.verts:
        a = math.atan2(v.co.y, v.co.x)
        t = 1 - min(1, v.co.z / 0.9)
        v.co.z += 0.05 * math.sin(a * 6) * t * t
        v.co.x -= 0.12 * t * t
    rig.add(K.paint(robe, None, per_vertex=lambda co, n: T if co.z < 0.16 else (GOLD if co.z < 0.2 else robe_c)))
    # front opening panel (inner robe) + sash
    pan = K.box(0.05, 0.18, 0.85, (0.3, 0, 0.12))
    for v in pan.verts:
        v.co.x -= 0.17 * ((v.co.z - 0.12) / 0.85)
        v.co.y *= 1.0 - 0.3 * ((v.co.z - 0.12) / 0.85)
    K.densify(pan, 0.2)
    rig.add(K.paint(pan, None, per_vertex=lambda co, n: GOLD if co.z < 0.22 else C["robe_in"]))
    sash = K.lathe([(0.205, 0.9), (0.225, 0.93), (0.225, 0.99), (0.205, 1.02)], SEG)
    rig.add(K.paint(sash, T, 0))
    tail = [(V(0.18, 0.1, 0.94), 0.04), (V(0.24, 0.16, 0.7), 0.035), (V(0.22, 0.2, 0.5), 0.015)]
    rig.add(K.paint(K.skin(tail, [(0, 1), (1, 2)], SM), T, 0))
    # mantle / collar over the shoulders
    man = dome(0.3, (0, 0, 1.2), cut=-0.2, sx=0.9, sy=1.25, sz=0.55)
    rig.add(K.paint(man, None, per_vertex=lambda co, n: T if co.z < 1.18 else robe_c), kind="solid")

    # arms in bell sleeves; right hand holds the staff, left hand raised casting
    hand_r, hand_l = V(0.22, -0.4, 0.98), V(0.42, 0.3, 1.18)
    for s, hand in ((-1, hand_r), (1, hand_l)):
        sh = V(0, s * 0.24, 1.22)
        el = V(0.08, s * 0.36, 1.0) if s < 0 else V(0.18, s * 0.38, 1.02)
        arm = K.skin([(sh, 0.075), (el, 0.08), (hand - (hand - el).normalized() * 0.07, 0.13)], [(0, 1), (1, 2)], SM)
        rig.add(K.paint(arm, None, per_vertex=lambda co, n, h=hand: T if (co - h).length < 0.13 else robe_c))
        rig.add(K.paint(ball(0.06, hand, sx=1.2), C["skin"], 0))

    # head: face, eyes, long white beard
    hc, hr = V(0.03, 0, 1.43), 0.17
    rig.add(K.paint(uvball(hr, hc), C["skin"], 0))
    eyes(rig, hc, hr, 0.065, 0.01, size=0.8)
    rig.add(K.paint(ball(0.035, hc + V(hr * 0.98, 0, -0.03), sx=1.0, sz=0.9), L(0xe8a88c), 0))   # nose
    for s in (-1, 1):
        brow = K.box(0.03, 0.08, 0.025, (hc.x + 0.155, s * 0.065, hc.z + 0.065))
        rig.add(K.paint(brow, C["beard"], 0))
    beard = [(V(0.13, 0, 1.36), 0.11), (V(0.17, 0, 1.22), 0.1), (V(0.17, 0, 1.06), 0.06), (V(0.13, 0, 0.94), 0.015)]
    rig.add(K.paint(K.skin(beard, [(0, 1), (1, 2), (2, 3)], SM), None,
                    per_vertex=lambda co, n: K.mix(L(0xa8a29a), C["beard"], (co.z - 0.94) / 0.4)))
    # tall pointed hat: wide floppy brim + cone bending back, gold band, team star
    brim = K.lathe([(0.0, 1.55), (0.36, 1.52), (0.4, 1.545), (0.36, 1.575), (0.0, 1.585)], SEG * 2 if not PIX else SEG)
    for v in brim.verts:
        a = math.atan2(v.co.y, v.co.x)
        v.co.z += 0.03 * math.sin(a * 3) * (math.hypot(v.co.x, v.co.y) / 0.4)
    K.xf(brim, Matrix.Translation((0.02, 0, 0)))
    rig.add(K.paint(brim, robe_c, 0))
    hat = K.lathe([(0.21, 1.56), (0.19, 1.72), (0.14, 1.9), (0.09, 2.06), (0.045, 2.2), (0.0, 2.3)], SEG)
    K.xf(hat, Matrix.Translation((0, 0, 1.56)) @ Matrix.Diagonal((EX, EX, EX, 1)) @ Matrix.Translation((0, 0, -1.56)))
    for v in hat.verts:
        t = max(0.0, (v.co.z - 1.6) / 0.7)
        v.co.x -= 0.32 * t ** 2.2
        v.co.z -= 0.08 * t ** 3
    K.xf(hat, Matrix.Translation((0.02, 0, 0)))
    rig.add(K.paint(hat, None, per_vertex=lambda co, n: GOLD if co.z < 1.66 else robe_c))
    star = ball(0.05, (0.2, 0, 1.68), subdiv=0, sx=0.4)
    rig.add(K.paint(star, T, 0), glow=True)

    # staff: gnarled shaft through the right hand, crescent cradle, glowing orb
    a, b = hand_r + V(0.02, 0, -0.93), hand_r + V(-0.02, 0, 1.0)
    st = K.skin([(a, 0.03), (hand_r + V(0, 0, 0.2), 0.035), (b - V(0, 0, 0.1), 0.04), (b, 0.06)], [(0, 1), (1, 2), (2, 3)], 1)
    rig.add(K.paint(st, C["wood"], 0))
    for s in (-1, 1):
        horn = K.skin([(b, 0.04), (b + V(0, s * 0.14, 0.12), 0.03), (b + V(0, s * 0.09, 0.3), 0.01)], [(0, 1), (1, 2)], SM)
        rig.add(K.paint(horn, GOLD, 0))
    orb_c = L(0x8fd8ff) if team == "blue" else L(0xff9a5a)
    rig.add(K.paint(ball(0.11, b + V(0, 0, 0.19)), orb_c, 0), glow=True)
    # floating rune book by the casting hand + a spark
    bk = K.box(0.2, 0.26, 0.05, (0, 0, 0))
    K.xf(bk, Matrix.Translation(hand_l + V(0.12, 0.04, 0.12)) @ Matrix.Rotation(-0.5, 4, "Y") @ Matrix.Rotation(0.3, 4, "Z"))
    rig.add(K.paint(bk, None, per_vertex=lambda co, n: L(0xefe2c0) if abs(n.z) < 0.5 else L(0x6a3a2a)), kind="hard")
    rig.add(K.paint(ball(0.05, hand_l + V(0.1, 0, 0.32), subdiv=1), orb_c, 0), glow=True)

    rig.emit(at, facing)


# ================================================================== golem
def golem(at, facing, glow=(1.0, 0.45, 0.08)):
    rig = Rig()
    glow = list(glow)
    seed = [0.0]

    def rock(r, c, sq=1.0, sx=1.0, sy=1.0, amp=0.22, moss=True):
        seed[0] += 7.3
        bm = K.blob(r, (0, 0, 0), 2 if PIX else 3, amp, 1.3, sq, seed[0])
        K.xf(bm, Matrix.Translation(c) @ Matrix.Diagonal((sx, sy, 1, 1)))

        def col(co, n, c=Vector(c)):
            up = (co - c).normalized().z
            if moss and up > 0.62 + 0.12 * math.sin(co.x * 9 + co.y * 7):
                return C["moss"]
            return K.mix(C["rock_d"], C["rock"], 0.55 + 0.45 * math.sin(co.x * 5 + co.y * 3 + co.z * 4))
        rig.parts.append((K.paint(bm, None, per_vertex=col), "plain", False, True))
        return bm

    # hunched torso, heavy shoulders, small low head
    rock(0.85, V(0, 0, 1.75), sq=0.9, sx=1.0, sy=1.15)
    rock(0.6, V(-0.15, 0, 2.3), sq=0.8, sy=1.3)
    rock(0.45, V(0.1, 0, 1.05), sq=0.8)
    for s in (-1, 1):
        rock(0.5 * EX, V(0.05, s * 0.95, 2.25), sq=0.85)                 # shoulders
        rock(0.36, V(0.2, s * 1.2, 1.6), sq=1.2)                         # upper arm
        rock(0.34, V(0.35, s * 1.28, 1.05), sq=1.2)                      # forearm
        rock(0.5 * EX, V(0.45, s * 1.3, 0.48 * EX), sq=0.85, sx=1.1)     # huge fist on the ground
        rock(0.36, V(-0.05, s * 0.5, 0.42), sq=1.1)                      # stubby legs
        rock(0.3, V(0.08, s * 0.52, 0.14), sq=0.6, sx=1.3, moss=False)   # feet
    hc = V(0.72, 0, 2.15)
    rock(0.3, hc, sq=0.85, sx=1.1, moss=False)
    # face: glowing eyes and brow ridge
    for s in (-1, 1):
        rig.add(K.paint(ball(0.06, hc + V(0.27, s * 0.12, 0.03), sx=0.6, sz=0.7), glow, 0), glow=True)
    rock(0.17, hc + V(0.16, 0, 0.16), sq=0.55, sy=1.7, amp=0.12, moss=False)   # heavy brow ridge
    # glowing heart core + cracks radiating from it
    core = hc + V(0.1, 0, -0.55)
    rig.add(K.paint(ball(0.22, core + V(0.04, 0, 0)), glow, 0), glow=True)
    sock = K.lathe([(0.2, -0.06), (0.29, -0.02), (0.3, 0.04), (0.23, 0.08)], SEG, cap=False)
    K.xf(sock, Matrix.Translation(core + V(0.02, 0, 0)) @ Matrix.Rotation(math.pi / 2, 4, "Y"))
    rig.add(K.paint(sock, C["rock_d"], 0), kind="solid")
    for k in range(7):                    # glowing chips in the rock seams
        a = k / 7 * math.tau
        p = V(0.7, 0.55 * math.cos(a) * 1.1, 1.75 + 0.5 * math.sin(a))
        rig.add(K.paint(ball(0.05, p, subdiv=0, sx=0.5, sy=1.4, sz=0.6), glow, 0), glow=True)
    # crystals growing out of the back
    for k, (y, z, lean, h) in enumerate(((0.0, 2.75, -0.3, 0.6), (0.35, 2.55, -0.5, 0.45), (-0.4, 2.6, -0.45, 0.5), (0.7, 2.5, 0.2, 0.35), (-0.75, 2.45, -0.2, 0.4))):
        cr = K.cyl(0.11, 0.0, h, 5 if PIX else 6, 0)
        K.xf(cr, Matrix.Translation((-0.35 + 0.1 * k % 2, y, z - 0.15)) @ Matrix.Rotation(lean, 4, "Y") @ Matrix.Rotation(y * 0.6, 4, "X"))
        rig.add(K.paint(cr, K.mix(glow, C["white"], 0.25), 0), glow=True, kind="glow")

    rig.emit(at, facing)


# ================================================================== minion
def minion(at, facing, team):
    rig = Rig()
    T, TD = TEAM[team], TEAM_D[team]
    pts = [(V(0, 0, 0.36), (0.14, 0.16)), (V(0.01, 0, 0.54), (0.17, 0.19)), (V(0.02, 0, 0.66), 0.08)]
    edges = [(0, 1), (1, 2)]
    for s in (-1, 1):
        b = len(pts)
        pts += [(V(0, s * 0.08, 0.32), 0.075), (V(0.03, s * 0.11, 0.15), 0.065), (V(0.0, s * 0.12, 0.05), 0.06), (V(0.1, s * 0.12, 0.03), 0.05)]
        edges += [(0, b), (b, b + 1), (b + 1, b + 2), (b + 2, b + 3)]
    hand_r, hand_l = V(0.17, -0.25, 0.4), V(0.2, 0.24, 0.46)
    for s, hand in ((-1, hand_r), (1, hand_l)):
        b = len(pts)
        pts += [(V(0, s * 0.19, 0.6), 0.06), (V(0.05, s * 0.25, 0.48), 0.05), (hand, 0.055)]
        edges += [(1, b), (b, b + 1), (b + 1, b + 2)]
    body = K.skin(pts, edges, SM)
    rig.add(K.paint(body, None, per_vertex=lambda co, n: C["leather_d"] if co.z < 0.1 else (TD if 0.25 < co.z < 0.62 and abs(co.y) < 0.2 else C["leather"])))
    # oversized bucket helmet: dark face opening + two glowing eyes, team colour, crest fin
    hz = 0.62
    helm = K.lathe([(0.0, hz), (0.22, hz), (0.25, hz + 0.08), (0.25, hz + 0.24), (0.2, hz + 0.36), (0.1, hz + 0.42), (0.0, hz + 0.43)], SEG)
    rig.add(K.paint(helm, None, per_vertex=lambda co, n: GOLD if co.z < hz + 0.07 else T), flat=True)
    face = K.box(0.06, 0.26, 0.16, (0.225, 0, hz + 0.08))
    rig.add(K.paint(face, C["dark"], 0))
    for s in (-1, 1):
        rig.add(K.paint(ball(0.035, (0.255, s * 0.06, hz + 0.17), sx=0.5), L(0xffe27a), 0), glow=True)
    fin = K.box(0.36, 0.04, 0.12, (-0.02, 0, hz + 0.38))
    rig.add(K.paint(fin, GOLD, 0), kind="hard")
    # spear in the right hand, round shield on the left
    a, b = hand_r + V(-0.05, 0, -0.38), hand_r + V(0.06, 0, 0.75)
    rig.add(K.paint(rod(0.022, a, b), C["wood"], 0))
    tip = K.cyl(0.05, 0.0, 0.2, 4, 0)
    along(tip, b, b + (b - a).normalized() * 0.2)
    rig.add(K.paint(tip, C["steel"], 0), flat=True)
    sh = K.lathe([(0.0, 0.0), (0.2, 0.0), (0.22, 0.03), (0.18, 0.07), (0.0, 0.08)], SEG)
    K.xf(sh, Matrix.Translation(hand_l + V(0.07, 0.04, 0)) @ Matrix.Rotation(0.5, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "Y"))
    rig.add(K.paint(sh, None, per_vertex=lambda co, n: T if n.x > 0.3 or True else T), kind="hard", flat=True)
    boss = ball(0.06, hand_l + V(0.07, 0.04, 0) + Matrix.Rotation(0.5, 3, "Z") @ V(0.08, 0, 0), sx=0.6)
    rig.add(K.paint(boss, GOLD, 0))
    rim = K.lathe([(0.2, -0.01), (0.23, 0.0), (0.23, 0.03), (0.2, 0.04)], SEG, cap=False)
    K.xf(rim, Matrix.Translation(hand_l + V(0.07, 0.04, 0)) @ Matrix.Rotation(0.5, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "Y"))
    rig.add(K.paint(rim, C["steel_d"], 0), kind="solid")

    rig.emit(at, facing)


# ================================================================== swordswoman (v2 hero, team-coloured)
def swordswoman(at, facing, team):
    old = K.HERO["team"]
    K.HERO["team"] = TEAM[team]
    try:
        K.hero(at, facing)
    finally:
        K.HERO["team"] = old
