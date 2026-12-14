"""Spirit Core altar (the `core` unit) as a GLB: the static stonework only.

blender -b --factory-startup --python art/build_core.py [-- --no-render]

The floating crystal, its glow, the two orbit rings and the death shards stay in code
(src/render/models.ts buildCore): they animate every frame and are re-coloured per team.

Export contract (see buildCore):
  Altar                      root, origin on the ground at the core centre
    Altar_*                  static meshes
Materials: AA_Stone AA_StoneLight AA_StoneDark AA_Inlay AA_Gold AA_Jade
  AA_Inlay is the team-coloured glowing inlay (code swaps in the team material).
Envelope matches the old procedural altar: radius 3.75 m, top platform at 1.2 m,
pillar orbs at radius 3.05 m, height 2.55 m; crystal floats at 3.7 m (code).
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "core"
SPEC = {
    "max_radius": 3.98,
    "height": (2.6, 3.4),     # top of the pillar caps
    "top_z": 1.2,
    "tiers": 3,
}
TOP = 1.2
TAU = math.tau


def torus(R, r, seg=32, rings=4, z=0.0):
    bm = bmesh.new()
    verts = []
    for i in range(seg):
        a = TAU * i / seg
        ring = []
        for j in range(rings):
            b = TAU * j / rings + math.pi / rings
            d = R + r * math.cos(b)
            ring.append(bm.verts.new((d * math.cos(a), d * math.sin(a), z + r * math.sin(b))))
        verts.append(ring)
    for i in range(seg):
        a, b = verts[i], verts[(i + 1) % seg]
        for j in range(rings):
            k = (j + 1) % rings
            bm.faces.new((a[j], b[j], b[k], a[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def petal(length, width, lift, at, ang):
    """A flat lotus petal: diamond in plan, tip curled up."""
    bm = bmesh.new()
    v = [bm.verts.new(p) for p in [(0, 0, 0), (length * 0.45, width / 2, lift * 0.3),
                                   (length, 0, lift), (length * 0.45, -width / 2, lift * 0.3)]]
    top = [bm.verts.new((p.co.x, p.co.y, p.co.z + 0.05)) for p in v]
    bm.faces.new(v[::-1])
    bm.faces.new(top)
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((v[i], v[j], top[j], top[i]))
    bmesh.ops.transform(bm, matrix=Matrix.Translation(at) @ Matrix.Rotation(ang, 4, "Z"), verts=bm.verts)
    return bm


def ring_points(r, n, offset=0.0):
    return [(math.cos(offset + i * TAU / n) * r, math.sin(offset + i * TAU / n) * r) for i in range(n)]


def build():
    aa.reset()
    M = {
        "stone": aa.mat("Stone", 0xA8A397),
        "light": aa.mat("StoneLight", 0xCFC8B8),
        "dark": aa.mat("StoneDark", 0x6E6A64),
        "inlay": aa.mat("Inlay", 0x3FA9F5, emit=0x3FA9F5, emit_strength=1.4),
        "gold": aa.mat("Gold", 0xE0B347, rough=0.35, metal=0.55),
        "jade": aa.mat("Jade", 0x5FBF9A, rough=0.4),
    }
    root = aa.empty("Altar")

    # three octagonal tiers, 0.4 m each, with a dark plinth lip and a light cap band
    tiers = [(3.75, 3.6, 0.0), (3.15, 3.0, 0.4), (2.45, 2.3, 0.8)]
    for i, (rb, rt, z0) in enumerate(tiers):
        body = aa.mesh_obj(f"Altar_Tier{i}", aa.prism(rb, rt, 0.32, 8, z0=z0), M["stone"], root)
        aa.bevel(body, 0.03)
        cap = aa.mesh_obj(f"Altar_Cap{i}", aa.prism(rt + 0.04, rt - 0.02, 0.08, 8, z0=z0 + 0.32), M["light"], root)
        aa.bevel(cap, 0.015)
    aa.mesh_obj("Altar_Plinth", aa.prism(3.95, 3.85, 0.12, 8, z0=0.0), M["dark"], root)
    # gold band at the top of the bottom tier: the objective reads off the plaza from the game camera
    aa.mesh_obj("Altar_Band", aa.prism(3.62, 3.62, 0.07, 8, z0=0.3), M["gold"], root)

    # carved panels on each face of the bottom two tiers (dark recesses read from the game camera)
    panels = []
    for i, (rb, rt, z0) in enumerate(tiers[:2]):
        apo = (rb + rt) / 2 * math.cos(math.pi / 8)
        for k in range(8):
            if k % 2 == 0:
                continue  # axis faces carry the stairs
            ang = k * TAU / 8
            bm = aa.block(0.04, rt * 0.55, 0.18, at=(0, 0, z0 + 0.07))
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z") @ Matrix.Translation((apo + 0.005, 0, 0)), verts=bm.verts)
            panels.append(bm)
    aa.mesh_obj("Altar_Panels", aa.merge(*panels), M["dark"], root)

    # stairs on the four axis faces, ground to top platform
    steps = []
    for k in range(4):
        ang = k * math.pi / 2
        for s in range(6):
            h = 0.2 * (s + 1)
            run = 3.75 - s * 0.26
            bm = aa.block(0.3, 1.1 - s * 0.03, h, at=(0, 0, 0))
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z") @ Matrix.Translation((run - 0.13, 0, 0)), verts=bm.verts)
            steps.append(bm)
    aa.mesh_obj("Altar_Stairs", aa.merge(*steps), M["light"], root)
    # gold stair stringers
    rails = []
    for k in range(4):
        ang = k * math.pi / 2
        for side in (-1, 1):
            # from the bottom step (x 3.75, z 0.2) up to the platform edge (x 2.3, z 1.2)
            run, rise = 3.75 - 2.3, 1.2 - 0.2
            bm = aa.block(math.hypot(run, rise), 0.08, 0.1, at=(0, 0, -0.05))
            m = (Matrix.Rotation(ang, 4, "Z") @ Matrix.Translation(((3.75 + 2.3) / 2, side * 0.6, 0.7 + 0.12))
                 @ Matrix.Rotation(math.atan2(rise, run), 4, "Y"))
            bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
            rails.append(bm)
    aa.mesh_obj("Altar_StairRails", aa.merge(*rails), M["gold"], root)

    # top platform: inlay ring, 8 inlay spokes, jade floor disc, gold lotus socket for the crystal
    aa.mesh_obj("Altar_Floor", aa.prism(2.2, 2.2, 0.03, 16, z0=TOP), M["jade"], root)
    inlay = [torus(1.85, 0.07, 40, 4, z=TOP + 0.03)]
    for (x, y) in ring_points(1.0, 8, math.pi / 8):
        ang = math.atan2(y, x)
        inlay.append(aa.block(1.15, 0.07, 0.03, at=(x * 1.12, y * 1.12, TOP + 0.03), rz=ang))
    inlay.append(torus(0.55, 0.05, 24, 4, z=TOP + 0.05))
    aa.mesh_obj("Altar_Inlay", aa.merge(*inlay), M["inlay"], root)
    lotus = [aa.prism(0.5, 0.42, 0.18, 16, z0=TOP + 0.03)]
    for i in range(10):
        a = i * TAU / 10
        lotus.append(petal(0.72, 0.36, 0.38, (math.cos(a) * 0.3, math.sin(a) * 0.3, TOP + 0.12), a))
    aa.mesh_obj("Altar_Lotus", aa.merge(*lotus), M["gold"], root)

    # four guardian pillars on the diagonals with lotus caps holding inlay orbs
    pil, caps, orbs = [], [], []
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        x, y = math.cos(a) * 3.05, math.sin(a) * 3.05
        base = aa.prism(0.42, 0.38, 0.22, 8, z0=0.8)
        shaft = aa.prism(0.26, 0.22, 1.2, 8, z0=1.02)
        for bm in (base, shaft):
            bmesh.ops.translate(bm, vec=(x, y, 0), verts=bm.verts)
        pil += [base, shaft]
        cap = [aa.prism(0.3, 0.38, 0.12, 8, z0=2.2)]
        for i in range(8):
            pa = i * TAU / 8
            cap.append(petal(0.32, 0.2, 0.2, (math.cos(pa) * 0.12, math.sin(pa) * 0.12, 2.3), pa))
        for bm in cap:
            bmesh.ops.translate(bm, vec=(x, y, 0), verts=bm.verts)
        caps += cap
        orbs.append(aa.ico(0.24, 1, at=(x, y, 2.6)))
    aa.mesh_obj("Altar_Pillars", aa.merge(*pil), M["stone"], root)
    aa.mesh_obj("Altar_PillarCaps", aa.merge(*caps), M["gold"], root)
    aa.mesh_obj("Altar_PillarOrbs", aa.merge(*orbs), M["inlay"], root)

    aa.apply_all()
    return root


def main():
    root = build()
    meshes = [o for o in root.children_recursive if o.type == "MESH"]
    lo, hi = aa.world_bounds(meshes)
    stats = {
        "asset": NAME, "tris": aa.tri_count(meshes), "objects": len(meshes),
        "materials": sorted({s.material.name for o in meshes for s in o.material_slots}),
        "bounds_min": list(lo), "bounds_max": list(hi), "spec": SPEC,
    }
    path = aa.export_glb(NAME, root)
    stats["glb"] = os.path.relpath(path, aa.ROOT)
    stats["glb_bytes"] = os.path.getsize(path)
    if "--no-render" not in aa.args():
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 1.6))]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
