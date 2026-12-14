"""Character check for style lab v3: five characters in a row, exported + workbench previews."""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(os.path.dirname(HERE), "lib")]
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import aa  # noqa: E402
import build_styled as K  # noqa: E402
import chars  # noqa: E402

OUT = os.path.join(aa.OUT, "style_v3")
os.makedirs(OUT, exist_ok=True)


def tris_of(group_len_before):
    return sum(sum(len(p.vertices) - 2 for p in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh().polygons)
               for o in K.GROUPS["Hero"][group_len_before:] + K.GROUPS["HeroGlow"])


aa.reset()
K.put(K.paint(K.box(16, 6, 0.1, (0, 0, -0.1)), K.lin(0x6f8a5a), 0), "ground")
counts = {}
row = [("knight", lambda p: chars.knight(p, 0.5, "blue")), ("mage", lambda p: chars.mage(p, 0.5, "red")),
       ("golem", lambda p: chars.golem(p, 0.5)), ("minion", lambda p: chars.minion(p, 0.5, "blue")),
       ("swordswoman", lambda p: chars.swordswoman(p, 0.5, "red"))]
dg = None
for i, (name, fn) in enumerate(row):
    h0, g0 = len(K.GROUPS["Hero"]), len(K.GROUPS["HeroGlow"])
    fn((0, -6 + i * 3.0, 0))
    dg = bpy.context.evaluated_depsgraph_get()
    t = 0
    for o in K.GROUPS["Hero"][h0:] + K.GROUPS["HeroGlow"][g0:]:
        me = o.evaluated_get(dg).to_mesh()
        t += sum(len(p.vertices) - 2 for p in me.polygons)
        o.evaluated_get(dg).to_mesh_clear()
    counts[name] = t
print("CHAR_TRIS", K.STYLE, counts)
joined = K.finalize()
K.bake_ao(joined)
K.export(joined, os.path.join(OUT, f"chars_{K.STYLE}.glb"))

# workbench previews with the baked vertex colours
sc = bpy.context.scene
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "VERTEX"
sc.display.shading.show_shadows = True
sc.display.shading.show_cavity = False
sc.view_settings.view_transform = "Standard"
sc.render.resolution_x, sc.render.resolution_y = 1600, 700
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
sc.camera = cam
for v, pos, tgt, fov in (("front", (15.5, 0, 2.0), (0, 0, 1.3), 50), ("top", (12.0, 0, 18.5), (0, 0, 0.8), 50)):
    cam.location = pos
    cam.data.angle = math.radians(fov)
    d = Vector(tgt) - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    sc.render.filepath = os.path.join(OUT, f"chars_{K.STYLE}_{v}.png")
    bpy.ops.render.render(write_still=True)
print("CHARS_OK")
