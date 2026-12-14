"""Stone lane bridge over the river as a GLB (replaces the box deck + rails + posts in map.ts).

blender -b --factory-startup --python art/build_bridge.py [-- --no-render]

Same footprint as the code bridge: 11 m long (Blender X, the crossing direction) by 7 m wide
(Blender Y), deck top at 0.5 m so units still walk level over it. Original design: paved deck with
seams, dark curbs, stone posts with lotus caps, red lacquered rails between them, an arch fascia
along each side that dips into the water.

Export contract (map.ts upgradeProps):
  Bridge              root, origin at the deck centre on the ground plane
    Bridge_Deck       paver slabs (AA_Stone)
    Bridge_Curb       curbs + arch fascia (AA_StoneDark)
    Bridge_Posts      posts + lotus caps (AA_Stone)
    Bridge_Rails      lacquered rails (AA_Lacquer)
    Bridge_Trim       gold cap jewels on the four end posts (AA_Gold)
Materials: AA_Stone AA_StoneDark AA_Lacquer AA_Gold
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "bridge"
SPEC = {"max_radius": 6.6, "height": (1.5, 2.4)}
L, W, TOP = 11.0, 7.0, 0.5
POST_X = [-5.0, -3.0, -1.0, 1.0, 3.0, 5.0]
SIDE_Y = 3.15


def arch_fascia(sy):
    """Shallow arch band along one side: a row of blocks whose bottom follows a cosine dip."""
    parts = []
    n = 11
    for i in range(n):
        x0 = -L / 2 + i * L / n
        xm = x0 + L / n / 2
        # the band is deepest at the ends (piers) and thinnest mid-span, so the arch reads above water
        h = 0.16 + 0.34 * (abs(xm) / (L / 2)) ** 2
        parts.append(aa.block(L / n - 0.04, 0.32, h, at=(xm, sy * (W / 2 - 0.16), TOP - h)))
    return parts


def build():
    aa.reset()
    M = {
        "stone": aa.mat("Stone", 0xA9A294),
        "dark": aa.mat("StoneDark", 0x6E675C),
        "lacquer": aa.mat("Lacquer", 0x9C3224, rough=0.4),
        "gold": aa.mat("Gold", 0xD9A93E, rough=0.35, metal=0.5),
    }
    root = aa.empty("Bridge")

    # deck: 5 paver slabs with 6 cm seams, sitting on a dark bed so the seams read
    slabs = []
    n = 5
    for i in range(n):
        xm = -L / 2 + (i + 0.5) * L / n
        slabs.append(aa.block(L / n - 0.06, W - 0.9, 0.12, at=(xm, 0, TOP - 0.12)))
    aa.mesh_obj("Bridge_Deck", aa.merge(*slabs), M["stone"], root)

    curb = [aa.block(L, W - 0.86, 0.4, at=(0, 0, 0.0))]  # bed under the slabs
    for sy in (-1, 1):
        curb.append(aa.block(L, 0.42, 0.22, at=(0, sy * (W / 2 - 0.21), TOP)))
        curb += arch_fascia(sy)
    aa.mesh_obj("Bridge_Curb", aa.merge(*curb), M["dark"], root)

    posts, trim = [], []
    for sy in (-1, 1):
        for x in POST_X:
            posts.append(aa.block(0.42, 0.42, 1.05, at=(x, sy * SIDE_Y, TOP + 0.22)))
            posts.append(aa.prism(0.3, 0.2, 0.22, 6, z0=TOP + 1.27))
            bmesh.ops.translate(posts[-1], verts=posts[-1].verts, vec=(x, sy * SIDE_Y, 0))
            if abs(x) == 5.0:
                trim.append(aa.ico(0.14, 0, at=(x, sy * SIDE_Y, TOP + 1.58)))
    aa.mesh_obj("Bridge_Posts", aa.merge(*posts), M["stone"], root)

    rails = []
    for sy in (-1, 1):
        for a, b in zip(POST_X, POST_X[1:]):
            xm, span = (a + b) / 2, b - a - 0.42
            rails.append(aa.block(span, 0.16, 0.14, at=(xm, sy * SIDE_Y, TOP + 1.0)))
            rails.append(aa.block(span, 0.12, 0.1, at=(xm, sy * SIDE_Y, TOP + 0.5)))
            for k in (-1, 1):  # two short balusters per bay
                rails.append(aa.block(0.1, 0.1, 0.4, at=(xm + k * 0.45, sy * SIDE_Y, TOP + 0.6)))
    aa.mesh_obj("Bridge_Rails", aa.merge(*rails), M["lacquer"], root)
    aa.mesh_obj("Bridge_Trim", aa.merge(*trim), M["gold"], root)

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
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 0.8))]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
