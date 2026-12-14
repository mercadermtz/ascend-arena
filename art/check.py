"""Re-import an exported GLB and check it against its contract.

blender -b --factory-startup --python art/check.py -- <asset> [--update-budget]

Fails (exit 1) when: the GLB does not load, a required node or material is missing, triangles
exceed art/budgets.json (ratchet), bounds miss the build spec, the base is off Z=0, or
default names (Cube, Cylinder, .001) leak into the file.
"""
import json
import os
import re
import sys

import bpy

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import aa  # noqa: E402

CONTRACTS = {
    "pagoda": {
        "nodes": ["Pagoda", "Base", "Tier0", "Tier1", "Tier2", "Orb", "Halo", "Finial"]
        + [f"Rubble_{i}" for i in range(7)],
        "materials": ["AA_Stone", "AA_StoneDark", "AA_Wood", "AA_Beam", "AA_Gold", "AA_Roof", "AA_RoofDark", "AA_Orb", "AA_Halo"],
        "ignore_bounds": ["Rubble_"],
    },
    "lantern": {
        "nodes": ["Lantern", "Lantern_Base", "Lantern_Shaft", "Lantern_Rings", "Lantern_Cage", "Lantern_Glow", "Lantern_Roof", "Lantern_Finial"],
        "materials": ["AA_Stone", "AA_StoneDark", "AA_Glow", "AA_Roof", "AA_Gold"],
        "ignore_bounds": [],
    },
    "gate": {
        "nodes": ["Gate", "Gate_Columns", "Gate_Drums", "Gate_Beams", "Gate_Roof", "Gate_Trim", "Gate_Plaque"],
        "materials": ["AA_Team", "AA_Stone", "AA_Lacquer", "AA_Roof", "AA_Gold", "AA_Plaque"],
        "ignore_bounds": [],
    },
    "bridge": {
        "nodes": ["Bridge", "Bridge_Deck", "Bridge_Curb", "Bridge_Posts", "Bridge_Rails", "Bridge_Trim"],
        "materials": ["AA_Stone", "AA_StoneDark", "AA_Lacquer", "AA_Gold"],
        "ignore_bounds": [],
    },
    "rocks": {
        "nodes": ["Rocks", "Rock_A", "Rock_B", "Rock_C", "Rock_A_Stone", "Rock_A_Moss"],
        "materials": ["AA_Stone", "AA_StoneDark", "AA_Moss"],
        "ignore_bounds": [],
    },
    "core": {
        "nodes": ["Altar", "Altar_Tier0", "Altar_Inlay", "Altar_Lotus", "Altar_Pillars", "Altar_PillarOrbs", "Altar_Stairs"],
        "materials": ["AA_Stone", "AA_StoneLight", "AA_StoneDark", "AA_Inlay", "AA_Gold", "AA_Jade"],
        "ignore_bounds": [],
    },
}
BAD_NAME = re.compile(r"^(Cube|Cylinder|Sphere|Plane|Cone|Icosphere|Empty|Mesh)(\.\d+)?$|\.\d{3}$")


def main():
    argv = aa.args()
    name = argv[0]
    update = "--update-budget" in argv
    contract = CONTRACTS[name]
    glb = os.path.join(aa.MODELS, f"{name}.glb")
    build = json.load(open(os.path.join(aa.OUT, name, "build.json")))
    spec = build["spec"]
    budgets_path = os.path.join(aa.ART, "budgets.json")
    budgets = json.load(open(budgets_path)) if os.path.exists(budgets_path) else {}

    fails = []
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb)
    objs = list(bpy.context.scene.objects)
    names = {o.name for o in objs}
    meshes = [o for o in objs if o.type == "MESH"]
    mats = {s.material.name for o in meshes for s in o.material_slots if s.material}

    for n in contract["nodes"]:
        if n not in names:
            fails.append(f"missing node {n}")
    for m in contract["materials"]:
        if m not in mats:
            fails.append(f"missing material {m}")
    extra = sorted(mats - set(contract["materials"]))
    if extra:
        fails.append(f"unexpected materials {extra}")
    bad = sorted(n for n in names | mats if BAD_NAME.search(n))
    if bad:
        fails.append(f"default/duplicate names leaked: {bad}")

    tris = aa.tri_count(meshes)
    budget = budgets.get(name)
    if budget is None or update:
        budgets[name] = tris
        with open(budgets_path, "w") as f:
            json.dump(budgets, f, indent=2, sort_keys=True)
            f.write("\n")
        print(f"budget for {name} set to {tris} tris")
    elif tris > budget:
        fails.append(f"{tris} tris > budget {budget} (raise it with --update-budget and say why)")

    body = [o for o in meshes if not any(o.name.startswith(p) for p in contract["ignore_bounds"])]
    lo, hi = aa.world_bounds(body)
    radius = max(abs(lo.x), abs(hi.x), abs(lo.y), abs(hi.y))
    if radius > spec["max_radius"]:
        fails.append(f"footprint radius {radius:.2f} m > {spec['max_radius']} m")
    hmin, hmax = spec["height"]
    if not hmin <= hi.z <= hmax:
        fails.append(f"height {hi.z:.2f} m outside {hmin}-{hmax} m")
    if abs(lo.z) > 0.02:
        fails.append(f"base at z={lo.z:.3f} m, expected 0")
    orb = bpy.data.objects.get("Orb")
    if orb and abs(orb.matrix_world.translation.z - spec["orb_z"]) > 0.05:
        fails.append(f"orb at z={orb.matrix_world.translation.z:.2f}, expected {spec['orb_z']}")

    report = {
        "asset": name, "tris": tris, "budget": budgets.get(name), "radius": round(radius, 3),
        "height": round(hi.z, 3), "base_z": round(lo.z, 4), "materials": sorted(mats),
        "glb_bytes": os.path.getsize(glb), "fails": fails,
    }
    with open(os.path.join(aa.OUT, name, "check.json"), "w") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))
    print("CHECK_OK" if not fails else "CHECK_FAIL")
    sys.exit(1 if fails else 0)


main()
