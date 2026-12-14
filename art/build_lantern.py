"""Stone sect lantern (the `pillar` obstacle) as a GLB.

blender -b --factory-startup --python art/build_lantern.py [-- --no-render]

Replaces the code-built pillar (box base, cylinder shaft, cylinder lantern, cone roof) that critics
read as "a grey post". Same envelope: collision radius 2.2 m in the sim, so the visual footprint
stays inside 1.75 m; lantern light at ~5.4 m like before.

Export contract (map.ts upgradeProps):
  Lantern                  root, origin on the ground at the obstacle centre
    Lantern_Base           stepped plinth + lotus drum
    Lantern_Shaft          octagonal shaft with carved rings
    Lantern_Cage           platform, corner posts, lintel
    Lantern_Glow           the light inside the cage (emissive in game)
    Lantern_Roof           hipped roof with upturned corners
    Lantern_Finial         gold jewel on top
Materials: AA_Stone AA_StoneDark AA_Glow AA_Roof AA_Gold
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "lantern"
SPEC = {"max_radius": 1.75, "height": (5.8, 7.2)}


def square(half, h, z0, top_half=None):
    """Square frustum, flat faces on the axes (prism with 4 sides is rotated 45 deg)."""
    th = half if top_half is None else top_half
    bm = aa.prism(half * math.sqrt(2), th * math.sqrt(2), h, 4, z0=z0)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 4, 3, "Z"))
    return bm


def roof(half, z0, h, curl):
    """Hipped roof: a flattened square pyramid frustum plus four upturned corner horns."""
    parts = [square(half, h * 0.35, z0, half * 0.82), square(half * 0.82, h * 0.65, z0 + h * 0.35, half * 0.18)]
    for k in range(4):
        a = k * math.pi / 2  # square() puts the corners on the axes
        d = half * math.sqrt(2)
        horn = aa.prism(0.11, 0.02, curl, 4, z0=0)
        bmesh.ops.transform(horn, verts=horn.verts, matrix=(
            Matrix.Translation((math.cos(a) * (d - 0.12), math.sin(a) * (d - 0.12), z0 + 0.02))
            @ Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(0.55, 4, "Y")))
        parts.append(horn)
    return aa.merge(*parts)


def build():
    aa.reset()
    M = {
        "stone": aa.mat("Stone", 0xA7A196),
        "dark": aa.mat("StoneDark", 0x6A655D),
        "glow": aa.mat("Glow", 0xFFD58A, emit=0xFFC860, emit_strength=2.0),
        "roof": aa.mat("Roof", 0x5E2A20, rough=0.6),
        "gold": aa.mat("Gold", 0xD9A93E, rough=0.35, metal=0.5),
    }
    root = aa.empty("Lantern")

    # plinth: two stepped slabs + lotus drum
    base = [square(1.2, 0.28, 0.0), square(0.95, 0.24, 0.28)]
    base.append(aa.prism(0.72, 0.58, 0.34, 8, z0=0.52))
    for i in range(8):  # lotus petals around the drum, flat wedges
        a = i * math.tau / 8 + math.pi / 8
        p = aa.block(0.36, 0.3, 0.14, at=(0, 0, 0.55))
        bmesh.ops.transform(p, verts=p.verts, matrix=Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((0.62, 0, 0)) @ Matrix.Rotation(-0.45, 4, "Y"))
        base.append(p)
    b = aa.mesh_obj("Lantern_Base", aa.merge(*base), M["stone"], root)
    aa.bevel(b, 0.02)

    # shaft: octagonal, slightly tapered, two dark carved rings
    shaft = [aa.prism(0.36, 0.3, 2.55, 8, z0=0.86)]
    aa.mesh_obj("Lantern_Shaft", aa.merge(*shaft), M["stone"], root)
    rings = [aa.prism(0.42, 0.42, 0.12, 8, z0=z) for z in (1.45, 2.65)]
    rings.append(aa.prism(0.5, 0.62, 0.22, 8, z0=3.41))  # collar under the platform
    aa.mesh_obj("Lantern_Rings", aa.merge(*rings), M["dark"], root)

    # cage: platform slab, four corner posts, lintel frame
    cage = [square(0.78, 0.2, 3.63)]
    for sx in (-1, 1):
        for sy in (-1, 1):
            cage.append(aa.block(0.16, 0.16, 1.02, at=(sx * 0.5, sy * 0.5, 3.83)))
    cage.append(square(0.66, 0.14, 4.85))
    c = aa.mesh_obj("Lantern_Cage", aa.merge(*cage), M["stone"], root)
    aa.bevel(c, 0.015)
    aa.mesh_obj("Lantern_Glow", square(0.4, 0.92, 3.88), M["glow"], root)

    # roof + finial
    aa.mesh_obj("Lantern_Roof", roof(1.05, 4.99, 0.95, 0.42), M["roof"], root)
    fin = [aa.prism(0.16, 0.1, 0.22, 8, z0=5.92), aa.ico(0.2, 1, at=(0, 0, 6.3))]
    aa.mesh_obj("Lantern_Finial", aa.merge(*fin), M["gold"], root)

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
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 3.2))]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
