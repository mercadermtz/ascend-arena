"""Guardian Pagoda (the `tower` unit) as a GLB.

blender -b --factory-startup --python art/build_pagoda.py [-- --no-render]

Export contract (the game relies on these names, see src/render/assets.ts + buildTower):
  Pagoda                      root, origin on the ground at the tower centre
    Base                      static plinth, terrace, stairs, balustrade
    Tier0, Tier1, Tier2       empties at each tier's floor height (collapse animation moves them)
      Tier2 also holds Finial*, Orb, Halo
    Rubble_0 .. Rubble_6      hidden until the tower falls
Materials: AA_Stone AA_StoneDark AA_Wood AA_Beam AA_Gold AA_Roof AA_RoofDark AA_Orb AA_Halo
Envelope matches the old procedural tower: footprint radius 2.9 m, orb centre at 8.95 m.
"""
import math
import os
import random
import sys

import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "pagoda"
SPEC = {
    "max_radius": 2.95,       # footprint, metres
    "height": (9.3, 9.9),     # top of the halo
    "orb_z": 8.95,
    "tiers": 3,
}

# tier dimensions shared with the old procedural model
W = [1.35, 1.1, 0.85]         # body radius (octagon, to vertices)
HH = [1.6, 1.35, 1.15]        # body height
R = [2.55, 1.95, 1.4]         # roof corner distance from the axis
TERRACE_TOP = 1.25
GAP = 0.55

TAU = math.tau


def roof_bm(Rc, height=0.75, rings=4, per_side=4, lift=0.5):  # critic r2: bigger clean facets, corners not fins; r3: 0.95 -> 0.75 so tiers step on the flanks
    """Square hip roof, corners on the diagonals, concave sweep, upturned eave corners."""
    A = Rc / math.sqrt(2)  # half side
    bm = bmesh.new()
    ring_verts = []
    for k in range(rings + 1):
        s = 1 - k / rings  # 1 = eave, 0 = top
        if s <= 0:
            break
        z = height * (1 - s ** 0.55)
        a = A * s
        ring = []
        for side in range(4):
            for i in range(per_side):
                u = -1 + 2 * i / per_side
                # walk the square: +X side, +Y side, -X side, -Y side
                p = [(a, u * a), (-u * a, a), (-a, -u * a), (u * a, -a)][side]
                corner = abs(u) ** 2.5 if i else 1.0
                droop = -0.05 * s * (1 - u * u)
                ring.append(bm.verts.new((p[0], p[1], z + lift * s ** 3 * corner + droop)))
        ring_verts.append(ring)
    peak = bm.verts.new((0, 0, height))
    n = len(ring_verts[0])
    for k in range(len(ring_verts) - 1):
        a, b = ring_verts[k], ring_verts[k + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    top = ring_verts[-1]
    for i in range(n):
        bm.faces.new((top[i], top[(i + 1) % n], peak))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def corner_tips(Rc, z, lift=0.5):
    """Small gold dragon-tail tips on the four eave corners."""
    parts = []
    for c in range(4):
        ang = math.pi / 4 + c * math.pi / 2
        d = Rc * 0.98
        bm = aa.prism(0.12, 0.0, 0.55, sides=4, z0=0)
        tilt = Matrix.Rotation(-1.25, 4, "Y")  # critic r2: tips point out along the corner, not up like thorns
        m = (Matrix.Translation((math.cos(ang) * d, math.sin(ang) * d, z + lift - 0.05))
             @ Matrix.Rotation(ang, 4, "Z") @ tilt)
        bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
        parts.append(bm)
    return aa.merge(*parts)


def ring_points(r, n, offset=0.0):
    return [(math.cos(offset + i * TAU / n) * r, math.sin(offset + i * TAU / n) * r) for i in range(n)]


def build():
    aa.reset()
    M = {
        "stone": aa.mat("Stone", 0xA9A397),
        "stoneD": aa.mat("StoneDark", 0x6E6A64),
        "wood": aa.mat("Wood", 0x7A3B22),
        "beam": aa.mat("Beam", 0xC08040),
        "gold": aa.mat("Gold", 0xE0B347, rough=0.35, metal=0.55),
        "roof": aa.mat("Roof", 0x2F7FD8, rough=0.6),
        "roofD": aa.mat("RoofDark", 0x1A4F8F, rough=0.7),
        "orb": aa.mat("Orb", 0x3FA9F5, emit=0x3FA9F5, emit_strength=1.6),
        "halo": aa.mat("Halo", 0x3FA9F5, emit=0x3FA9F5, emit_strength=1.0, alpha=0.22),
    }
    root = aa.empty("Pagoda")
    base = aa.empty("Base", root)

    # ---------------------------------------------------------------- base: plinth, terrace, stairs, balustrade
    plinth = aa.mesh_obj("Base_Plinth", aa.prism(2.9, 2.7, 0.35, 8), M["stoneD"], base)
    aa.bevel(plinth, 0.05)
    terrace = aa.mesh_obj("Base_Terrace", aa.prism(2.35, 2.15, 0.9, 8, z0=0.35), M["stone"], base)
    aa.bevel(terrace, 0.04)
    steps = []
    for k in range(4):  # a short stair on each axis side, climbing from plinth to terrace
        ang = k * math.pi / 2
        for s in range(3):
            h = 0.3 * (s + 1)
            depth = 0.5 - s * 0.14
            out = 2.15 + depth / 2 - 0.02
            bm = aa.block(depth, 0.9, h, at=(0, 0, 0.35))
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z") @ Matrix.Translation((out, 0, 0)), verts=bm.verts)
            steps.append(bm)
    aa.mesh_obj("Base_Stairs", aa.merge(*steps), M["stone"], base)
    posts, rails = [], []
    pts = ring_points(2.05, 8, math.pi / 8)
    for i, (x, y) in enumerate(pts):
        posts.append(aa.block(0.2, 0.2, 0.55, at=(x, y, TERRACE_TOP)))
        nx, ny = pts[(i + 1) % 8]
        mx, my = (x + nx) / 2, (y + ny) / 2
        length = math.hypot(nx - x, ny - y)
        ang = math.atan2(ny - y, nx - x)
        if i % 2 == 1:  # odd segments face the axis stairs: leave them open
            continue
        rails.append(aa.block(length, 0.1, 0.12, at=(mx, my, TERRACE_TOP + 0.42), rz=ang))
    aa.mesh_obj("Base_Posts", aa.merge(*posts), M["wood"], base)
    # critic r2: team colour on the base too: rails + a band at the terrace lip, one mesh (0 extra draws)
    rails.append(aa.prism(2.22, 2.22, 0.12, 8, z0=1.1))
    aa.mesh_obj("Base_Rails", aa.merge(*rails), M["roof"], base)

    # ---------------------------------------------------------------- tiers
    z = TERRACE_TOP
    tiers = []
    for i in range(3):
        t = aa.empty(f"Tier{i}", root, (0, 0, z))
        tiers.append(t)
        w, h = W[i], HH[i]
        aa.mesh_obj(f"Tier{i}_Body", aa.prism(w, w * 0.95, h, 8), M["wood"], t)
        # columns at the octagon corners and a beam band under the eave
        cols = [aa.prism(0.1, 0.09, h, 6, z0=0) for _ in range(8)]
        for c, (x, y) in zip(cols, ring_points(w + 0.06, 8, math.pi / 8)):
            bmesh.ops.translate(c, vec=(x, y, 0), verts=c.verts)
        band = aa.prism(w * 1.1, w * 1.1, 0.16, 8, z0=h - 0.22)
        brackets = []
        for (x, y) in ring_points(w * 1.12, 8, math.pi / 8):
            b = aa.block(0.18, 0.18, 0.16, at=(x * 1.05, y * 1.05, h - 0.08))
            brackets.append(b)
        aa.mesh_obj(f"Tier{i}_Beams", aa.merge(*cols, band, *brackets), M["beam"], t)
        # dark doorways / windows on the four axis faces
        doors = []
        dh = h * (0.62 if i == 0 else 0.45)
        for k in range(4):
            ang = k * math.pi / 2
            face_r = w * math.cos(math.pi / 8) * 0.97 + 0.01
            bm = aa.block(0.06, w * 0.42, dh, at=(0, 0, 0.0 if i == 0 else h * 0.25))
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z") @ Matrix.Translation((face_r, 0, 0)), verts=bm.verts)
            doors.append(bm)
        aa.mesh_obj(f"Tier{i}_Openings", aa.merge(*doors), M["stoneD"], t)
        # roof + gold corner tips
        roof_z = h - 0.05
        roof = aa.mesh_obj(f"Tier{i}_Roof", roof_bm(R[i]), M["roof"], t, loc=(0, 0, roof_z), smooth_angle=math.radians(35))  # r3: facet std 18.9 -> smooth sweep, crisp hips
        sol = roof.modifiers.new("Solidify", "SOLIDIFY")
        sol.thickness = 0.18
        sol.offset = -1
        roof.data.materials.append(M["roofD"])
        sol.material_offset_rim = 1  # dark eave rim separates the tiers from the game camera
        aa.mesh_obj(f"Tier{i}_Tips", corner_tips(R[i], roof_z), M["gold"], t)
        z += h + GAP

    # ---------------------------------------------------------------- finial, orb, halo on the top tier
    top = tiers[2]
    fy = HH[2] + 0.75
    fin = aa.merge(
        aa.prism(0.09, 0.05, 1.3, 6, z0=fy - 0.1),
        aa.prism(0.28, 0.28, 0.07, 8, z0=fy + 0.215),
        aa.prism(0.22, 0.22, 0.06, 8, z0=fy + 0.45),
        aa.prism(0.17, 0.17, 0.05, 8, z0=fy + 0.66),
        aa.ico(0.18, 1, at=(0, 0, fy + 1.2)),
    )
    aa.mesh_obj("Finial", fin, M["gold"], top)
    aa.mesh_obj("Orb", aa.ico(0.45, 2), M["orb"], top, loc=(0, 0, fy + 1.75))
    aa.mesh_obj("Halo", aa.ico(0.62, 2), M["halo"], top, loc=(0, 0, fy + 1.75))

    # ---------------------------------------------------------------- rubble (game shows it when the tower falls)
    rnd = random.Random(7)
    for i in range(7):
        a = (i / 7) * TAU + 0.4
        r = 2.4 + rnd.random() * 1.0
        size = 0.35 + rnd.random() * 0.3
        bm = aa.ico(size, 0)
        bmesh.ops.transform(bm, matrix=Matrix.Diagonal((1.3, 0.9 + rnd.random() * 0.4, 0.35, 1)), verts=bm.verts)  # critic r2: tile shards, not boulders
        # three.js (x, z) = (cos a * r, sin a * r)  ->  Blender (x, -z)
        aa.mesh_obj(f"Rubble_{i}", bm, M["roofD"] if i % 2 else M["stoneD"], root,
                    loc=(math.cos(a) * r, -math.sin(a) * r, 0.2),
                    rot=(rnd.random() * 0.3, rnd.random() * 0.3, 0))  # r3: shards lie flat, not tipped into boulders

    aa.apply_all()
    return root, M


def main():
    root, _ = build()
    meshes = [o for o in root.children_recursive if o.type == "MESH"]
    rubble = [o for o in meshes if o.name.startswith("Rubble_")]
    lo, hi = aa.world_bounds([o for o in meshes if o not in rubble])
    stats = {
        "asset": NAME,
        "tris": aa.tri_count(meshes),
        "objects": len(meshes),
        "materials": sorted({s.material.name for o in meshes for s in o.material_slots}),
        "bounds_min": list(lo),
        "bounds_max": list(hi),
        "spec": SPEC,
    }
    path = aa.export_glb(NAME, root, normals=True)  # zjn r3: smooth roof sweep needs exported normals
    stats["glb"] = os.path.relpath(path, aa.ROOT)
    stats["glb_bytes"] = os.path.getsize(path)
    if "--no-render" not in aa.args():
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 4.2), extra_hide=rubble)]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
