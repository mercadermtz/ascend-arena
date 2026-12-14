"""Shared headless-Blender helpers for Ascend Arena asset scripts.

Run only inside Blender: blender -b --factory-startup --python art/build_<asset>.py
"""
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

ART = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ROOT = os.path.dirname(ART)
OUT = os.path.join(ART, "out")
MODELS = os.path.join(ROOT, "public", "models")


def args():
    """Arguments after `--` on the blender command line."""
    return sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0


# ------------------------------------------------------------------ materials
_MATS = {}


def mat(role, color, rough=0.8, metal=0.0, emit=None, emit_strength=0.0, alpha=1.0):
    """Flat Principled material named AA_<role>. Colour is a preview; the game re-skins by name."""
    name = f"AA_{role}"
    if name in _MATS:
        return _MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    r, g, bl = ((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in (r, g, bl)]
    b.inputs["Base Color"].default_value = (*lin, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit is not None:
        er, eg, eb = ((emit >> 16) & 255) / 255, ((emit >> 8) & 255) / 255, (emit & 255) / 255
        b.inputs["Emission Color"].default_value = (er, eg, eb, 1)
        b.inputs["Emission Strength"].default_value = emit_strength
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    m.diffuse_color = (*lin, alpha)
    _MATS[name] = m
    return m


# ------------------------------------------------------------------ objects
def empty(name, parent=None, loc=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    o.empty_display_size = 0.3
    o.location = loc
    bpy.context.scene.collection.objects.link(o)
    if parent:
        o.parent = parent
    return o


def mesh_obj(name, bm, material, parent=None, loc=(0, 0, 0), rot=(0, 0, 0), smooth_angle=None):
    """Flat-shaded by default. smooth_angle (radians): shade smooth, but keep edges whose faces meet at more
    than that angle sharp (exported as split normals), e.g. a curved roof sweep with crisp hip ridges."""
    if smooth_angle is not None:
        for e in bm.edges:
            e.smooth = not (len(e.link_faces) == 2 and e.calc_face_angle(0.0) > smooth_angle)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = smooth_angle is not None
    o = bpy.data.objects.new(name, me)
    o.data.materials.append(material)
    o.location = loc
    o.rotation_euler = rot
    bpy.context.scene.collection.objects.link(o)
    if parent:
        o.parent = parent
    return o


def _xf(bm, m):
    bmesh.ops.transform(bm, matrix=m, verts=bm.verts)
    return bm


def prism(r_bottom, r_top, h, sides=8, z0=0.0, twist=0.0):
    """Closed n-gon frustum standing on z0 (flat side faces)."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=sides,
                          radius1=r_bottom, radius2=r_top, depth=h)
    _xf(bm, Matrix.Translation((0, 0, z0 + h / 2)) @ Matrix.Rotation(math.pi / sides + twist, 4, "Z"))
    return bm


def block(sx, sy, sz, at=(0, 0, 0), rz=0.0):
    """Box sized sx*sy*sz with its base centre at `at`."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    _xf(bm, Matrix.Translation((at[0], at[1], at[2] + sz / 2)) @ Matrix.Rotation(rz, 4, "Z")
        @ Matrix.Diagonal((sx, sy, sz, 1)))
    return bm


def ico(r, subdiv=1, at=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=r)
    _xf(bm, Matrix.Translation(at))
    return bm


def merge(*bms):
    """Join several bmeshes into one."""
    out = bmesh.new()
    for b in bms:
        me = bpy.data.meshes.new("_tmp")
        b.to_mesh(me)
        b.free()
        out.from_mesh(me)
        bpy.data.meshes.remove(me)
    return out


def bevel(obj, width=0.04, segments=1, angle_deg=35):
    md = obj.modifiers.new("Bevel", "BEVEL")
    md.width = width
    md.segments = segments
    md.limit_method = "ANGLE"
    md.angle_limit = math.radians(angle_deg)
    return md


def apply_all():
    """Apply modifiers + scale/rotation on every mesh (keeps hierarchy and locations)."""
    dg = bpy.context.evaluated_depsgraph_get()
    for o in [o for o in bpy.context.scene.objects if o.type == "MESH"]:
        if o.modifiers:
            ev = o.evaluated_get(dg)
            me = bpy.data.meshes.new_from_object(ev)
            o.modifiers.clear()
            old = o.data
            o.data = me
            bpy.data.meshes.remove(old)
        if o.rotation_euler != (0, 0, 0) or tuple(o.scale) != (1, 1, 1):
            m = Matrix.LocRotScale(None, o.rotation_euler.to_quaternion(), o.scale)
            o.data.transform(m)
            o.rotation_euler = (0, 0, 0)
            o.scale = (1, 1, 1)


def tri_count(objs=None):
    objs = objs or [o for o in bpy.context.scene.objects if o.type == "MESH"]
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs)


def world_bounds(objs=None):
    objs = objs or [o for o in bpy.context.scene.objects if o.type == "MESH"]
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


# ------------------------------------------------------------------ export
def export_glb(name, root, normals=False):
    """normals=True only for assets with smooth_angle meshes; flat-shaded game materials ignore normals anyway."""
    os.makedirs(MODELS, exist_ok=True)
    path = os.path.join(MODELS, f"{name}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    for o in [root, *root.children_recursive]:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=normals,  # off by default: the game uses flat shading
        export_texcoords=False,
        export_cameras=False,
        export_lights=False,
        export_extras=True,
    )
    return path


# ------------------------------------------------------------------ preview renders
GAME_CAM = (0.0, -15.05, 23.22)  # three.js offset (0, 27, 17.5) * zoom 0.86, converted to Z-up


def _look(cam, target):
    d = Vector(target) - cam.location
    cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def preview(name, target=(0, 0, 3.5), size=640, extra_hide=()):
    """Eevee previews from the game camera, front and 3/4. Returns the PNG paths."""
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x = size
    sc.render.resolution_y = size
    sc.render.film_transparent = False
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Medium High Contrast"
    world = bpy.data.worlds.new("W")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.32, 0.4, 0.36, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    sc.world = world
    ground = mesh_obj("_ground", block(60, 60, 0.02, at=(0, 0, -0.02)), mat("_Ground", 0x6f8f4e))
    sun = bpy.data.objects.new("_sun", bpy.data.lights.new("_sun", "SUN"))
    sun.data.energy = 3.2
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    sc.collection.objects.link(sun)
    cam = bpy.data.objects.new("_cam", bpy.data.cameras.new("_cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    for o in extra_hide:
        o.hide_render = True
    out = os.path.join(OUT, name)
    os.makedirs(out, exist_ok=True)
    views = {
        # game camera, fov 42 deg vertical, aimed at the model's middle
        "game": (Vector(GAME_CAM) * 0.55 + Vector(target), 42),
        "front": (Vector((22, 0, 4.5)) + Vector((0, 0, target[2] - 3.5)), 30),
        "three_quarter": (Vector((15, -15, 9)) + Vector((0, 0, target[2] - 3.5)), 30),
    }
    paths = []
    for v, (pos, fov) in views.items():
        cam.location = pos
        cam.data.lens_unit = "FOV"
        cam.data.angle = math.radians(fov)
        _look(cam, target)
        p = os.path.join(out, f"{v}.png")
        sc.render.filepath = p
        bpy.ops.render.render(write_still=True)
        paths.append(p)
    for o in (ground, sun, cam):
        bpy.data.objects.remove(o, do_unlink=True)
    return paths


def write_stats(name, data):
    out = os.path.join(OUT, name)
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "build.json"), "w") as f:
        json.dump(data, f, indent=2)
