"""Sect gate in front of each base as a GLB (replaces the box-built "torii" in map.ts).

blender -b --factory-startup --python art/build_gate.py [-- --no-render]

Original design: twin lacquered columns on stone drums, two cross beams, a small tiled roof with
upturned ends, a gold name plaque between the beams. Spans Blender Y (three.js z), like the old
gate (pillars at +-3.2 m, top beam 8.6 m long at 5.6 m).

Export contract (map.ts upgradeProps):
  Gate                 root, origin on the ground at the gate centre
    Gate_Columns       the two columns (AA_Team: team colour in game)
    Gate_Drums         stone column bases
    Gate_Beams         two cross beams (AA_Lacquer)
    Gate_Roof          tiled roof over the top beam (AA_Roof)
    Gate_Trim          gold caps, brackets, plaque frame (AA_Gold)
    Gate_Plaque        the plaque face (AA_Plaque)
Materials: AA_Team AA_Stone AA_Lacquer AA_Roof AA_Gold AA_Plaque
"""
import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

NAME = "gate"
SPEC = {"max_radius": 4.95, "height": (6.2, 7.4)}
COL_Y = 3.2


def roof_ridge(length, depth, z0, h, curl):
    """Gable-ish roof along Y: a trapezoid prism plus upturned end horns."""
    bm = bmesh.new()
    hl, hd = length / 2, depth / 2
    # bottom eave rectangle and ridge line (slightly shorter)
    v = [bm.verts.new(p) for p in [(-hd, -hl, z0), (hd, -hl, z0), (hd, hl, z0), (-hd, hl, z0),
                                   (0, -hl * 0.92, z0 + h), (0, hl * 0.92, z0 + h)]]
    for f in [(v[0], v[1], v[2], v[3]), (v[1], v[0], v[4]), (v[3], v[2], v[5]), (v[0], v[3], v[5], v[4]), (v[2], v[1], v[4], v[5])]:
        bm.faces.new(f)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    parts = [bm]
    for sy in (-1, 1):
        for sx in (-1, 1):
            horn = aa.prism(0.13, 0.02, curl, 4)
            bmesh.ops.transform(horn, verts=horn.verts, matrix=(
                Matrix.Translation((sx * (hd - 0.08), sy * (hl - 0.08), z0 + 0.02))
                @ Matrix.Rotation(-sy * 0.6, 4, "X") @ Matrix.Rotation(sx * 0.35, 4, "Y")))
            parts.append(horn)
    ridge = aa.block(0.16, length * 0.95, 0.16, at=(0, 0, z0 + h - 0.06))
    parts.append(ridge)
    return aa.merge(*parts)


def build():
    aa.reset()
    M = {
        "team": aa.mat("Team", 0x2B6CB0, rough=0.45),
        "stone": aa.mat("Stone", 0x9C978D),
        "lacquer": aa.mat("Lacquer", 0x9C3224, rough=0.4),
        "roof": aa.mat("Roof", 0x3F7D6B, rough=0.45),
        "gold": aa.mat("Gold", 0xD9A93E, rough=0.35, metal=0.5),
        "plaque": aa.mat("Plaque", 0x1E2A3A, rough=0.5),
    }
    root = aa.empty("Gate")

    cols, drums, trim = [], [], []
    for sy in (-1, 1):
        cols.append(aa.prism(0.34, 0.3, 5.25, 12, z0=0.55))
        bmesh.ops.translate(cols[-1], verts=cols[-1].verts, vec=(0, sy * COL_Y, 0))
        d = aa.merge(aa.prism(0.72, 0.62, 0.3, 8, z0=0.0), aa.prism(0.55, 0.45, 0.25, 8, z0=0.3))
        bmesh.ops.translate(d, verts=d.verts, vec=(0, sy * COL_Y, 0))
        drums.append(d)
        # gold collar rings near the top and bottom of each column
        for z in (0.62, 4.3):
            r = aa.prism(0.37, 0.37, 0.1, 12, z0=z)
            bmesh.ops.translate(r, verts=r.verts, vec=(0, sy * COL_Y, 0))
            trim.append(r)
        # bracket blocks under the top beam
        trim.append(aa.block(0.5, 0.7, 0.18, at=(0, sy * COL_Y, 5.62)))
    aa.mesh_obj("Gate_Columns", aa.merge(*cols), M["team"], root)
    dr = aa.mesh_obj("Gate_Drums", aa.merge(*drums), M["stone"], root)
    aa.bevel(dr, 0.02)

    beams = [aa.block(0.48, 8.6, 0.42, at=(0, 0, 5.8)), aa.block(0.34, 7.2, 0.28, at=(0, 0, 4.55))]
    b = aa.mesh_obj("Gate_Beams", aa.merge(*beams), M["lacquer"], root)
    aa.bevel(b, 0.02)

    aa.mesh_obj("Gate_Roof", roof_ridge(9.4, 1.5, 6.22, 0.62, 0.5), M["roof"], root)

    # plaque between the beams: gold frame + dark face (sect name painted in-game later, if ever)
    trim.append(aa.block(0.12, 1.7, 0.95, at=(0, 0, 4.83)))
    aa.mesh_obj("Gate_Trim", aa.merge(*trim), M["gold"], root)
    aa.mesh_obj("Gate_Plaque", aa.block(0.16, 1.45, 0.72, at=(0, 0, 4.95)), M["plaque"], root)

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
        stats["previews"] = [os.path.relpath(p, aa.ROOT) for p in aa.preview(NAME, target=(0, 0, 3.4))]
    aa.write_stats(NAME, stats)
    print("BUILD_OK", stats["tris"], "tris", stats["glb_bytes"], "bytes")


main()
