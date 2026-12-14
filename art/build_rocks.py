"""Rock obstacle kit as one GLB with three variants (replaces the dodecahedron clusters in map.ts).

blender -b --factory-startup --python art/build_rocks.py [-- --no-render]

Each variant is a cluster built for the sim's default rock (collision radius 2.2 m at scale 1; the
game scales by o.r / 2.2). Faceted boulders with a flattened base, a few strata ledges cut in as
darker slabs, and a moss cap on the top surface, so a rock reads as a weathered outcrop, not a blob.

Export contract (map.ts upgradeProps):
  Rocks                    root
    Rock_A / Rock_B / Rock_C       variant roots, origin on the ground at the cluster centre
      Rock_X_Stone   (AA_Stone)    boulders
      Rock_X_Ledge   (AA_StoneDark) strata ledges + base stones
      Rock_X_Moss    (AA_Moss)     moss caps
Materials: AA_Stone AA_StoneDark AA_Moss
"""
import math
import os
import random
import sys

import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "rocks"
SPEC = {"max_radius": 2.6, "height": (1.6, 3.0)}


def boulder(rng, r, at, squash=0.75, rz=0.0):
    """Icosphere with seeded vertex jitter, squashed, base flattened to the ground."""
    bm = aa.ico(r, 1)
    for v in bm.verts:
        k = 1.0 + (rng.random() - 0.5) * 0.36
        v.co = Vector((v.co.x * k, v.co.y * k * (0.85 + rng.random() * 0.3), v.co.z * k * squash))
    bmesh.ops.transform(bm, verts=bm.verts, matrix=Matrix.Rotation(rz, 4, "Z"))
    lift = r * squash * 0.7
    for v in bm.verts:
        v.co.z = max(v.co.z + lift, 0.0)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector(at))
    return bm


def cap(rng, r, at, h=0.18):
    bm = aa.ico(r, 1)
    for v in bm.verts:
        k = 1.0 + (rng.random() - 0.5) * 0.25
        v.co = Vector((v.co.x * k, v.co.y * k, v.co.z * h / r))
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector(at))
    return bm


def variant(key, seed, M, root):
    rng = random.Random(seed)
    node = aa.empty(f"Rock_{key}", root)
    stones, ledges, moss = [], [], []
    main_r = 1.25 + rng.random() * 0.25
    stones.append(boulder(rng, main_r, (0, 0, 0), squash=0.95, rz=rng.random() * 6))
    top = main_r * 0.95 * 1.45
    n = 2 + seed % 2
    for i in range(n):
        a = i / n * math.tau + rng.random() * 0.8
        r = 0.6 + rng.random() * 0.35
        d = main_r * 0.7 + r * 0.15  # >= 30% overlap with the main mass (critic r1 #3)
        stones.append(boulder(rng, r, (math.cos(a) * d, math.sin(a) * d, 0), squash=0.8, rz=rng.random() * 6))
    # strata ledges: thin dark slabs sticking out of the main boulder at two heights
    # strata: irregular, thick (0.25 m), tilted 5-10 deg, overhang <= 0.15 m (critic r1 #2)
    for j, z in enumerate((top * 0.22, top * 0.45, top * 0.66)):
        r = main_r * (1.16 - j * 0.16) + 0.1  # boulder jitter reaches ~1.18 r: bands must clear it to show
        sl = aa.ico(r, 1)
        for v in sl.verts:
            k = 1.0 + (rng.random() - 0.5) * 0.22
            v.co = Vector((v.co.x * k, v.co.y * k * 0.9, v.co.z * 0.125 / r * (0.8 + rng.random() * 0.4)))
        tilt = Matrix.Rotation(math.radians(8 + rng.random() * 4), 4, Vector((math.cos(rng.random() * 6), math.sin(rng.random() * 6), 0)))
        bmesh.ops.transform(sl, verts=sl.verts, matrix=Matrix.Translation((0, 0, z)) @ tilt)
        ledges.append(sl)
    # moss: smaller top patch + 3 uneven tongues hanging down one side (critic r1 #1)
    moss.append(cap(rng, main_r * 0.55, (0.05, -0.05, top - 0.1), h=0.2))
    side = rng.random() * math.tau
    for t in range(3):
        a = side + (t - 1) * 0.45
        moss.append(cap(rng, 0.28 + rng.random() * 0.1, (math.cos(a) * main_r * 0.6, math.sin(a) * main_r * 0.6, top - 0.35 - rng.random() * 0.2), h=0.16))
    aa.mesh_obj(f"Rock_{key}_Stone", aa.merge(*stones), M["stone"], node)
    aa.mesh_obj(f"Rock_{key}_Ledge", aa.merge(*ledges), M["dark"], node)
    aa.mesh_obj(f"Rock_{key}_Moss", aa.merge(*moss), M["moss"], node)
    return node


def build():
    aa.reset()
    M = {
        "stone": aa.mat("Stone", 0x7F8079),
        "dark": aa.mat("StoneDark", 0x6C6A64),
        "moss": aa.mat("Moss", 0x7A9440, rough=0.95),
    }
    root = aa.empty("Rocks")
    for i, key in enumerate("ABC"):
        variant(key, 11 + i * 7, M, root)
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
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 1.0))]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
