"""Gemeinsame Blender-Helfer: Szene, Materialien, UVs, LODs, Export (GLB + FBX).

Konventionen (für Unity / Unreal / Godot):
  * Einheiten: Meter, Blender Z-up. Modell-"Vorderseite" zeigt nach -Y (Blender-Front-Ansicht).
    glTF-Export wandelt automatisch nach Y-up / +Z-vorne; FBX wird mit -Z forward / Y up exportiert.
  * Ursprung am Boden / Drehpunkt des Objekts, Skalierung angewendet, Normalen konsistent.
  * Dateinamen: SM_<Name>.glb (statisch), SK_<Name>.glb (Skelett), LODs als _LOD1/_LOD2.
  * Kollision: Objekte mit Präfix UCX_ (Unreal) bzw. Suffix -colonly (Godot) werden mit exportiert.
"""
import os
import math
import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(ROOT, 'textures')
OUT = os.path.join(os.path.dirname(ROOT), 'assets', 'models')
OUT_FBX = os.path.join(os.path.dirname(ROOT), 'assets', 'fbx')

_img_cache = {}
_mat_cache = {}


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _img_cache.clear()
    _mat_cache.clear()
    sc = bpy.context.scene
    sc.unit_settings.system = 'METRIC'
    sc.unit_settings.scale_length = 1.0


def img(name, noncolor=False):
    key = (name, noncolor)
    if key not in _img_cache:
        im = bpy.data.images.load(os.path.join(TEX, name), check_existing=True)
        im.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
        _img_cache[key] = im
    return _img_cache[key]


def pbr(name, tex=None, color=(0.8, 0.8, 0.8, 1), rough=0.6, metal=0.0, tile=1.0, emission=None, emit_strength=0.0,
        alpha_clip=False, double_sided=False, albedo_file=None, normal_file=None, rough_file=None, metal_file=None, normal_strength=1.0,
        coat=0.0, sheen=0.0, spec=0.5, transmission=0.0, ior=1.45):
    """Principled-Material mit Texturen aus TEX (<tex>_albedo/_normal/_rough/_metal.png)."""
    key = (name, tex, albedo_file)
    if key in _mat_cache:
        return _mat_cache[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    out = nt.nodes.get('Material Output')
    bsdf.inputs['Base Color'].default_value = color
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    for k, v in (('Coat Weight', coat), ('Sheen Weight', sheen), ('Transmission Weight', transmission), ('IOR', ior)):
        if k in bsdf.inputs:
            bsdf.inputs[k].default_value = v
    if tex or albedo_file:
        uv = nt.nodes.new('ShaderNodeTexCoord')
        mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (tile, tile, tile)
        nt.links.new(uv.outputs['UV'], mp.inputs['Vector'])

        def tnode(fname, nc):
            n = nt.nodes.new('ShaderNodeTexImage')
            n.image = img(fname, nc)
            n.interpolation = 'Smart' if False else 'Linear'
            nt.links.new(mp.outputs['Vector'], n.inputs['Vector'])
            return n
        af = albedo_file or f'{tex}_albedo.png'
        if os.path.exists(os.path.join(TEX, af)):
            a = tnode(af, False)
            nt.links.new(a.outputs['Color'], bsdf.inputs['Base Color'])
            if alpha_clip:
                nt.links.new(a.outputs['Alpha'], bsdf.inputs['Alpha'])
        nf = normal_file or (f'{tex}_normal.png' if tex else None)
        if nf and os.path.exists(os.path.join(TEX, nf)):
            n = tnode(nf, True)
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nm.inputs['Strength'].default_value = normal_strength
            nt.links.new(n.outputs['Color'], nm.inputs['Color'])
            nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
        rf = rough_file or (f'{tex}_rough.png' if tex else None)
        if rf and os.path.exists(os.path.join(TEX, rf)):
            r = tnode(rf, True)
            nt.links.new(r.outputs['Color'], bsdf.inputs['Roughness'])
        mf = metal_file or (f'{tex}_metal.png' if tex else None)
        if mf and os.path.exists(os.path.join(TEX, mf)):
            r = tnode(mf, True)
            nt.links.new(r.outputs['Color'], bsdf.inputs['Metallic'])
    if emission is not None:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1)
        bsdf.inputs['Emission Strength'].default_value = emit_strength
    if alpha_clip:
        m.blend_method = 'CLIP' if hasattr(m, 'blend_method') else None
        try:
            m.surface_render_method = 'DITHERED'
        except Exception:
            pass
    m.use_backface_culling = not (double_sided or alpha_clip)
    _mat_cache[key] = m
    return m


def new_obj(name, mesh=None, collection=None):
    mesh = mesh or bpy.data.meshes.new(name)
    o = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(o)
    return o


def from_bmesh(name, bm, mat=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = new_obj(name, me)
    if mat is not None:
        if isinstance(mat, (list, tuple)):
            for m in mat:
                o.data.materials.append(m)
        else:
            o.data.materials.append(mat)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def select_only(objs):
    bpy.ops.object.select_all(action='DESELECT')
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


def prim(kind, name, mat=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), **kw):
    """Primitive erzeugen und Transform bake'n."""
    ops = bpy.ops.mesh
    if kind == 'cube':
        ops.primitive_cube_add(size=kw.get('size', 1), location=loc)
    elif kind == 'cyl':
        ops.primitive_cylinder_add(vertices=kw.get('verts', 24), radius=kw.get('r', 0.5), depth=kw.get('depth', 1), location=loc, end_fill_type=kw.get('fill', 'NGON'))
    elif kind == 'cone':
        ops.primitive_cone_add(vertices=kw.get('verts', 24), radius1=kw.get('r1', 0.5), radius2=kw.get('r2', 0), depth=kw.get('depth', 1), location=loc)
    elif kind == 'sphere':
        ops.primitive_uv_sphere_add(segments=kw.get('seg', 32), ring_count=kw.get('rings', 16), radius=kw.get('r', 0.5), location=loc)
    elif kind == 'ico':
        ops.primitive_ico_sphere_add(subdivisions=kw.get('sub', 3), radius=kw.get('r', 0.5), location=loc)
    elif kind == 'torus':
        ops.primitive_torus_add(major_radius=kw.get('R', 0.5), minor_radius=kw.get('r', 0.05), major_segments=kw.get('ms', 32), minor_segments=kw.get('mn', 12), location=loc)
    elif kind == 'plane':
        ops.primitive_plane_add(size=kw.get('size', 1), location=loc)
    o = bpy.context.active_object
    o.name = name
    o.rotation_euler = tuple(math.radians(a) for a in rot)
    o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if mat is not None:
        o.data.materials.append(mat)
    if kw.get('smooth', True):
        for p in o.data.polygons:
            p.use_smooth = True
    return o


def bevel(o, width=0.01, segments=2, angle=35):
    m = o.modifiers.new('Bevel', 'BEVEL')
    m.width = width
    m.segments = segments
    m.limit_method = 'ANGLE'
    m.angle_limit = math.radians(angle)
    m.harden_normals = True
    return m


def subsurf(o, levels=2):
    m = o.modifiers.new('Subsurf', 'SUBSURF')
    m.levels = levels
    m.render_levels = levels
    m.uv_smooth = 'PRESERVE_BOUNDARIES'
    return m


def apply_modifiers(o):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = o.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = o.data
    o.modifiers.clear()
    o.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


def box_uv(o, size=1.0):
    """Würfelprojektion in Metern -> kachelnde Texturen mit konstanter Texeldichte."""
    select_only(o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.cube_project(cube_size=size, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')


def smart_uv(o, angle=66, margin=0.02):
    select_only(o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin)
    bpy.ops.object.mode_set(mode='OBJECT')


def cyl_uv(o, tex_m=1.0, axis='Z'):
    """Zylinder-UV: U = Umfang (in Texturwiederholungen), V = Höhe in Metern / tex_m."""
    me = o.data
    uv = me.uv_layers.new(name='UVMap') if not me.uv_layers else me.uv_layers[0]
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            ang = math.atan2(v.y, v.x) / (2 * math.pi) + 0.5
            uv.data[li].uv = (ang * max(1, round(2 * math.pi * 0.2 / tex_m)), v.z / tex_m)
    # Naht korrigieren: Polygone, die den Wrap überspannen
    for poly in me.polygons:
        us = [uv.data[li].uv[0] for li in poly.loop_indices]
        if max(us) - min(us) > 0.5 * max(1, round(2 * math.pi * 0.2 / tex_m)):
            m = max(1, round(2 * math.pi * 0.2 / tex_m))
            for li in poly.loop_indices:
                if uv.data[li].uv[0] < 0.5 * m:
                    uv.data[li].uv[0] += m


def join(objs, name):
    select_only(objs)
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    return o


def recalc_normals(o):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()


def set_origin_bottom(o):
    """Ursprung auf Unterkante der Bounding Box (XY-Mitte)."""
    bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
    minz = min(v.z for v in bb)
    cx = sum(v.x for v in bb) / 8
    cy = sum(v.y for v in bb) / 8
    off = Vector((cx, cy, minz))
    o.data.transform(__import__('mathutils').Matrix.Translation(-off))
    o.location = (0, 0, 0)


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def make_lods(o, ratios=(0.35, 0.12)):
    """Dupliziert o als LOD1/LOD2 mit Decimate (Collapse)."""
    lods = []
    for i, r in enumerate(ratios, 1):
        d = o.copy()
        d.data = o.data.copy()
        d.name = f'{o.name}_LOD{i}'
        bpy.context.scene.collection.objects.link(d)
        m = d.modifiers.new('Dec', 'DECIMATE')
        m.ratio = r
        m.use_collapse_triangulate = False
        apply_modifiers(d)
        lods.append(d)
    return lods


def export(name, objs, fbx=True, lods=True, collision=None):
    """Exportiert Objekte als SM_<name>.glb (+ FBX). LOD-Varianten als eigene Dateien."""
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(OUT_FBX, exist_ok=True)
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    sets = [(name, objs)]
    extra = []
    if lods and len(objs) == 1 and tris(objs[0]) > 1500:
        for i, d in enumerate(make_lods(objs[0]), 1):
            sets.append((f'{name}_LOD{i}', [d]))
            extra.append(d)
    for nm, os_ in sets:
        allobjs = list(os_) + (collision or [])
        select_only(allobjs)
        path = os.path.join(OUT, f'{nm}.glb')
        bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
                                  export_materials='EXPORT', export_image_format='AUTO', export_texcoords=True, export_normals=True,
                                  export_tangents=True, export_animations=True, export_cameras=False, export_lights=False)
        if fbx:
            bpy.ops.export_scene.fbx(filepath=os.path.join(OUT_FBX, f'{nm}.fbx'), use_selection=True, apply_scale_options='FBX_SCALE_ALL',
                                     axis_forward='-Z', axis_up='Y', path_mode='COPY', embed_textures=True, bake_anim=True, add_leaf_bones=False,
                                     mesh_smooth_type='FACE')
    for d in extra:
        bpy.data.objects.remove(d, do_unlink=True)
    return tris(objs[0])


def collision_box(name, size, loc=(0, 0, 0)):
    """Unreal-kompatible Box-Kollision (UCX_<name>)."""
    o = prim('cube', f'UCX_{name}_01', loc=loc, scale=size, smooth=False)
    o.display_type = 'WIRE'
    return o


def lights_and_camera(target=(0, 0, 0.5), dist=3.0, elev=18, azim=-35, sun=4.0):
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type in ('LIGHT', 'CAMERA'):
            bpy.data.objects.remove(o, do_unlink=True)
    world = bpy.data.worlds.new('W')
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs['Color'].default_value = (0.55, 0.62, 0.72, 1)
    bg.inputs['Strength'].default_value = 0.9
    sc.world = world
    ld = bpy.data.lights.new('Sun', 'SUN')
    ld.energy = sun
    ld.angle = math.radians(5)
    lo = bpy.data.objects.new('Sun', ld)
    sc.collection.objects.link(lo)
    lo.rotation_euler = (math.radians(50), 0, math.radians(35))
    fl = bpy.data.lights.new('Fill', 'AREA')
    fl.energy = 120
    fl.size = 4
    fo = bpy.data.objects.new('Fill', fl)
    sc.collection.objects.link(fo)
    fo.location = (-3, -3, 2.5)
    fo.rotation_euler = (math.radians(65), 0, math.radians(-40))
    cd = bpy.data.cameras.new('Cam')
    cd.lens = 50
    co = bpy.data.objects.new('Cam', cd)
    sc.collection.objects.link(co)
    t = Vector(target)
    az, el = math.radians(azim), math.radians(elev)
    co.location = t + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * dist
    d = t - co.location
    co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.camera = co
    return co


def render(path, res=(900, 600), samples=24, transparent=False):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.filepath = path
    sc.render.film_transparent = transparent
    sc.view_settings.view_transform = 'AgX' if 'AgX' in [v.identifier for v in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
    bpy.ops.render.render(write_still=True)
