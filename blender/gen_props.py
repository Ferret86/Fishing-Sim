"""Requisiten & Umgebungs-Assets (Steg, Boot, Stand, Angel, Bäume, Felsen ...) – alles prozedural in Blender.

Aufruf:  python gen_props.py [asset ...]     (ohne Argumente: alle)
"""
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Vector, noise

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from lib import prim, pbr, join, bevel, subsurf, apply_modifiers, box_uv, smart_uv, cyl_uv

ASSETS = {}


def asset(fn):
    ASSETS[fn.__name__] = fn
    return fn


def finish(name, objs, dist=3.0, target=(0, 0, 0.5), elev=18, azim=-35, lods=True, collision=None, preview=True, res=(900, 700), fbx=True):
    objs = objs if isinstance(objs, (list, tuple)) else [objs]
    o = join(objs, name) if len(objs) > 1 else objs[0]
    o.name = name
    lib.recalc_normals(o)
    tri = lib.export(name, o, lods=lods, collision=collision, fbx=fbx)
    print(f'{name}: {tri} Tris')
    for c in (collision or []):
        c.hide_render = True
        c.hide_viewport = True
    if preview:
        os.makedirs(os.path.join(lib.ROOT, 'previews'), exist_ok=True)
        lib.lights_and_camera(target=target, dist=dist, elev=elev, azim=azim)
        gp = prim('plane', 'Ground', pbr('M_Ground', tex='sand', tile=1), size=40)
        box_uv(gp, 2.0)
        gp.hide_select = True
        lib.render(os.path.join(lib.ROOT, 'previews', f'{name}.png'), res=res, samples=24)
        bpy.data.objects.remove(gp, do_unlink=True)
    return o


def foliage_tex():
    p = os.path.join(lib.TEX, 'foliage_albedo.png')
    if not os.path.exists(p):
        import textures as T
        n = 512
        a = T.fbm(n, 70, 6, 1.5)
        alb = T.ramp(a, [(0, (0.05, 0.14, 0.04)), (0.5, (0.14, 0.32, 0.08)), (1, (0.3, 0.5, 0.15))])
        T.save_set(lib.TEX, 'foliage', alb, 0.7 + 0.2 * a, a, nstrength=2)


# ====================================================================== ANGEL
@asset
def SM_FishingRod():
    lib.reset_scene()
    cork = pbr('M_Cork', tex='cork', tile=3)
    blank = pbr('M_RodBlank', color=(0.04, 0.045, 0.05, 1), rough=0.22, metal=0.0, coat=0.8)
    metal = pbr('M_RodMetal', tex='metal_brushed', metal=1.0, rough=0.3)
    brass = pbr('M_RodBrass', tex='metal_brass', metal=1.0, rough=0.3)
    wrap = pbr('M_RodWrap', color=(0.55, 0.06, 0.05, 1), rough=0.45)
    rub = pbr('M_Rubber', tex='rubber')
    parts = []
    parts.append(prim('cyl', 'Grip', cork, r=0.0185, depth=0.30, verts=28, loc=(0, 0, 0.17)))
    parts.append(prim('cyl', 'ButtCap', rub, r=0.02, depth=0.025, verts=28, loc=(0, 0, 0.0125)))
    parts.append(prim('cyl', 'Seat', metal, r=0.021, depth=0.07, verts=28, loc=(0, 0, 0.36)))
    parts.append(prim('cone', 'Blank', blank, r1=0.0115, r2=0.0028, depth=2.1, verts=20, loc=(0, 0, 0.32 + 1.05)))
    for z, w in ((0.46, 0.03), (0.9, 0.018), (1.4, 0.016), (1.85, 0.014), (2.25, 0.012), (0.34, 0.012)):
        r = 0.0115 - (0.0115 - 0.0028) * (z - 0.32) / 2.1 + 0.001
        parts.append(prim('cyl', 'Wrap', wrap, r=r, depth=w, verts=20, loc=(0, 0, z)))
    for i, z in enumerate((0.52, 0.86, 1.2, 1.55, 1.88, 2.2, 2.4)):
        R = 0.011 - 0.0008 * i
        r = 0.0115 - (0.0115 - 0.0028) * (z - 0.32) / 2.1
        t = prim('torus', 'Guide', metal, R=R, r=0.0012, ms=20, mn=6, loc=(0, -(r + R), z))
        t.rotation_euler = (math.radians(90), 0, 0)
        lib.select_only(t); bpy.ops.object.transform_apply(rotation=True)
        parts.append(t)
        f = prim('cyl', 'Foot', wrap, r=0.0016, depth=0.03, verts=8, loc=(0, -r - 0.004, z))
        f.rotation_euler = (math.radians(90), 0, 0); lib.select_only(f); bpy.ops.object.transform_apply(rotation=True)
        parts.append(f)
    # Rolle (hinten -Y)
    parts.append(prim('cyl', 'ReelBody', metal, r=0.036, depth=0.05, verts=36, loc=(0, -0.075, 0.30), rot=(0, 90, 0)))
    parts.append(prim('cyl', 'Spool', brass, r=0.032, depth=0.034, verts=36, loc=(0.0, -0.075, 0.30), rot=(0, 90, 0)))
    parts.append(prim('cyl', 'ReelFoot', metal, r=0.008, depth=0.065, verts=12, loc=(0, -0.03, 0.34), rot=(0, 0, 0)))
    parts.append(prim('cyl', 'Crank', metal, r=0.004, depth=0.075, verts=10, loc=(0.06, -0.075, 0.30), rot=(0, 0, 0)))
    arm = prim('cube', 'Arm', metal, scale=(0.006, 0.005, 0.07), loc=(0.06, -0.075, 0.27))
    arm.scale = (0.006, 0.005, 0.07)
    parts.append(arm)
    parts.append(prim('sphere', 'Knob', rub, r=0.013, seg=16, rings=10, loc=(0.075, -0.075, 0.235)))
    for p in parts:
        if p.name.startswith(('Seat', 'ReelBody', 'Arm')):
            bevel(p, 0.002, 2); apply_modifiers(p)
    for p in parts:
        smart_uv(p) if p.name not in ('Grip', 'Blank') else cyl_uv(p, 0.3)
    return finish('SM_FishingRod', parts, dist=1.1, target=(0, 0, 0.3), elev=10, azim=-60, lods=False)


@asset
def SM_Bobber():
    lib.reset_scene()
    red = pbr('M_BobberRed', color=(0.85, 0.04, 0.03, 1), rough=0.22, coat=0.8)
    white = pbr('M_BobberWhite', color=(0.95, 0.95, 0.93, 1), rough=0.25, coat=0.8)
    yellow = pbr('M_BobberStem', color=(1.0, 0.75, 0.05, 1), rough=0.3, emission=(1, 0.6, 0), emit_strength=0.4)
    top = prim('sphere', 'Top', red, r=0.03, seg=32, rings=16, scale=(1, 1, 1.35), loc=(0, 0, 0.012))
    bot = prim('sphere', 'Bottom', white, r=0.03, seg=32, rings=16, scale=(1, 1, 1.1), loc=(0, 0, -0.012))
    # obere Hälfte rot / untere weiß: Materialzuweisung per Z
    for o, up in ((top, True), (bot, False)):
        for p in o.data.polygons:
            c = sum((o.data.vertices[v].co.z for v in p.vertices)) / len(p.vertices)
            if (c > 0.0) != up:
                p.hide = False
    stem = prim('cyl', 'Stem', yellow, r=0.0035, depth=0.09, verts=12, loc=(0, 0, 0.075))
    ring = prim('torus', 'Ring', pbr('M_BobberRing', color=(0.2, 0.2, 0.2, 1), rough=0.5, metal=1.0), R=0.007, r=0.0012, ms=16, mn=6, loc=(0, 0, -0.045))
    stem2 = prim('cyl', 'Stem2', yellow, r=0.003, depth=0.04, verts=10, loc=(0, 0, -0.04))
    for p in (top, bot, stem, ring, stem2):
        smart_uv(p)
    return finish('SM_Bobber', [top, bot, stem, ring, stem2], dist=0.35, target=(0, 0, 0.02), elev=15, azim=-30, lods=False)


# ====================================================================== STEG
@asset
def SM_Crate():
    lib.reset_scene()
    wood = pbr('M_CrateWood', tex='wood_crate', tile=1.0)
    parts = []
    W, D, Hh = 0.62, 0.46, 0.42
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(prim('cube', 'Post', wood, scale=(0.045, 0.045, Hh), loc=(sx * (W / 2 - 0.0225), sy * (D / 2 - 0.0225), Hh / 2)))
    for k in range(3):
        z = 0.06 + k * 0.135
        for sy in (-1, 1):
            parts.append(prim('cube', 'SlatX', wood, scale=(W, 0.022, 0.1), loc=(0, sy * D / 2, z + 0.03)))
        for sx in (-1, 1):
            parts.append(prim('cube', 'SlatY', wood, scale=(0.022, D, 0.1), loc=(sx * W / 2, 0, z + 0.03)))
    for i in range(5):
        parts.append(prim('cube', 'Bottom', wood, scale=(W - 0.05, D / 5 - 0.004, 0.02), loc=(0, -D / 2 + D / 10 + i * D / 5, 0.012)))
    for p in parts:
        bevel(p, 0.004, 2); apply_modifiers(p); box_uv(p, 0.5)
    return finish('SM_Crate', parts, dist=1.8, target=(0, 0, 0.2), lods=False, collision=[lib.collision_box('SM_Crate', (W, D, Hh), (0, 0, Hh / 2))])


@asset
def SM_Barrel():
    lib.reset_scene()
    wood = pbr('M_BarrelWood', tex='wood_fresh', tile=1.0)
    iron = pbr('M_BarrelIron', tex='metal_rust', metal=1.0, rough=0.6)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    Hh, R0, bulge = 0.9, 0.28, 0.07
    rings, M = 24, 40
    vs = []
    for i in range(rings + 1):
        z = Hh * i / rings
        t = i / rings
        r = R0 + bulge * math.sin(math.pi * t) ** 1.2
        vs.append([bm.verts.new((r * math.cos(2 * math.pi * j / M), r * math.sin(2 * math.pi * j / M), z)) for j in range(M)])
    for i in range(rings):
        for j in range(M):
            f = bm.faces.new([vs[i][j], vs[i][(j + 1) % M], vs[i + 1][(j + 1) % M], vs[i + 1][j]])
            for lo, uv in zip(f.loops, [(j / M * 3, i / rings), ((j + 1) / M * 3, i / rings), ((j + 1) / M * 3, (i + 1) / rings), (j / M * 3, (i + 1) / rings)]):
                lo[uvl].uv = uv
    bm.faces.new(vs[0])
    bm.faces.new(list(reversed(vs[-1])))
    body = lib.from_bmesh('Barrel', bm, wood)
    parts = [body]
    for z in (0.08, 0.28, 0.62, 0.82):
        t = z / Hh
        r = R0 + bulge * math.sin(math.pi * t) ** 1.2 + 0.006
        h = prim('torus', 'Hoop', iron, R=r, r=0.014, ms=48, mn=8, loc=(0, 0, z))
        h.scale = (1, 1, 1.5)
        lib.select_only(h); bpy.ops.object.transform_apply(scale=True)
        smart_uv(h)
        parts.append(h)
    # Stäbe: Rillen
    for j in range(0, M, 1):
        pass
    return finish('SM_Barrel', parts, dist=2.2, target=(0, 0, 0.45), lods=False, collision=[lib.collision_box('SM_Barrel', (0.7, 0.7, 0.9), (0, 0, 0.45))])


@asset
def SM_Dock_Section():
    lib.reset_scene()
    random.seed(4)
    wood = pbr('M_DockWood', tex='wood_dock', tile=1.0)
    dark = pbr('M_DockPile', tex='wood_dock', color=(0.55, 0.5, 0.45, 1), tile=1.0)
    iron = pbr('M_Nail', tex='metal_rust', metal=1.0, rough=0.5)
    rope = pbr('M_Rope', tex='rope', tile=1.0)
    W, Ln = 2.7, 3.0
    parts = []
    n = 9
    pw = Ln / n
    for i in range(n):
        y = -Ln / 2 + pw / 2 + i * pw
        p = prim('cube', f'Plank{i}', wood, scale=(W + 0.3, pw - 0.025 - random.random() * 0.012, 0.06), loc=(random.uniform(-0.01, 0.01), y, 0.9 - 0.03 + random.uniform(-0.004, 0.004)))
        p.rotation_euler.z = math.radians(random.uniform(-0.6, 0.6))
        lib.select_only(p); bpy.ops.object.transform_apply(rotation=True)
        bevel(p, 0.006, 2); apply_modifiers(p); box_uv(p, 0.6)
        parts.append(p)
        for sx in (-1, 1):
            for off in (-0.1, 0.1):
                nl = prim('cyl', 'Nail', iron, r=0.008, depth=0.006, verts=8, loc=(sx * (W / 2 - 0.1) + off * 0, y + off * 0.3, 0.9 + 0.002))
                parts.append(nl)
    for sx in (-1, 1):
        b = prim('cube', 'Stringer', dark, scale=(0.14, Ln, 0.2), loc=(sx * (W / 2 - 0.12), 0, 0.9 - 0.16))
        bevel(b, 0.01, 2); apply_modifiers(b); box_uv(b, 0.6); parts.append(b)
        for y in (-1.2, 0.0, 1.2):
            pl = prim('cyl', 'Pile', dark, r=0.15, depth=3.2, verts=16, loc=(sx * (W / 2 + 0.02), y, 0.9 - 0.9 + 0.4))
            pl.scale = (1, 1, 1)
            bevel(pl, 0.012, 2); apply_modifiers(pl); cyl_uv(pl, 0.6); parts.append(pl)
            post = prim('cyl', 'Post', dark, r=0.055, depth=1.1, verts=12, loc=(sx * (W / 2 + 0.02), y, 0.9 + 0.55))
            cyl_uv(post, 0.5); parts.append(post)
            cap = prim('sphere', 'Cap', dark, r=0.065, seg=12, rings=8, loc=(sx * (W / 2 + 0.02), y, 0.9 + 1.1))
            parts.append(cap)
        for y0, y1 in ((-1.2, 0.0), (0.0, 1.2)):
            ln = math.hypot(y1 - y0, 0.01)
            r = prim('cyl', 'Rope', rope, r=0.018, depth=ln, verts=10, loc=(sx * (W / 2 + 0.02), (y0 + y1) / 2, 0.9 + 0.95), rot=(90, 0, 0))
            cyl_uv(r, 0.3)
            parts.append(r)
    for y in (-1.0, 1.0):
        cb = prim('cube', 'Crossbeam', dark, scale=(W - 0.1, 0.16, 0.14), loc=(0, y, 0.9 - 0.2))
        bevel(cb, 0.01, 2); apply_modifiers(cb); box_uv(cb, 0.6); parts.append(cb)
    return finish('SM_Dock_Section', parts, dist=7, target=(0, 0, 0.5), elev=25, azim=-40, lods=True, collision=[lib.collision_box('SM_Dock_Section', (W, Ln, 0.1), (0, 0, 0.85))], res=(1000, 700))


@asset
def SM_LampPost():
    lib.reset_scene()
    iron = pbr('M_LampIron', tex='metal_brushed', color=(0.2, 0.2, 0.22, 1), metal=0.9, rough=0.45)
    wood = pbr('M_LampWood', tex='wood_dock')
    glass = pbr('M_LampGlass', color=(1.0, 0.8, 0.45, 1), rough=0.1, emission=(1.0, 0.6, 0.22), emit_strength=6.0)
    parts = [prim('cyl', 'Pole', wood, r=0.045, depth=2.6, verts=16, loc=(0, 0, 1.3))]
    cyl_uv(parts[0], 0.4)
    parts.append(prim('cube', 'Arm', wood, scale=(0.5, 0.05, 0.05), loc=(0.22, 0, 2.55)))
    parts.append(prim('cube', 'Brace', wood, scale=(0.4, 0.04, 0.04), loc=(0.17, 0, 2.3), rot=(0, 40, 0)))
    parts.append(prim('cyl', 'CapTop', iron, r=0.12, depth=0.03, verts=16, loc=(0.47, 0, 2.6)))
    parts.append(prim('cone', 'Roof', iron, r1=0.13, r2=0.02, depth=0.1, verts=16, loc=(0.47, 0, 2.68)))
    parts.append(prim('cyl', 'Glass', glass, r=0.085, depth=0.2, verts=16, loc=(0.47, 0, 2.45)))
    parts.append(prim('cyl', 'Base', iron, r=0.1, depth=0.03, verts=16, loc=(0.47, 0, 2.34)))
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        parts.append(prim('cyl', 'Bar', iron, r=0.006, depth=0.2, verts=6, loc=(0.47 + 0.09 * math.cos(a), 0.09 * math.sin(a), 2.45)))
    parts.append(prim('cyl', 'Chain', iron, r=0.006, depth=0.1, verts=6, loc=(0.47, 0, 2.58)))
    for p in parts:
        if p.name not in ('Pole',):
            smart_uv(p)
    return finish('SM_LampPost', parts, dist=4.2, target=(0.2, 0, 1.4), elev=8, azim=-45, lods=False)


@asset
def SM_RopeCoil():
    lib.reset_scene()
    rope = pbr('M_Rope', tex='rope', tile=1.0)
    parts = []
    for k in range(5):
        R = 0.22 - k * 0.012
        for m in range(3):
            t = prim('torus', 'Turn', rope, R=R + m * 0.035, r=0.018, ms=48, mn=10, loc=(0, 0, 0.018 + k * 0.034))
            smart_uv(t)
            parts.append(t)
    return finish('SM_RopeCoil', parts, dist=1.2, target=(0, 0, 0.1), lods=False)


@asset
def SM_Rowboat():
    lib.reset_scene()
    paint = pbr('M_BoatPaint', tex='boat_paint', tile=1.0)
    wood = pbr('M_BoatWood', tex='wood_fresh', tile=1.0)
    inner = pbr('M_BoatInner', tex='wood_crate', tile=1.0, color=(0.9, 0.85, 0.8, 1))
    metal = pbr('M_Oarlock', tex='metal_brushed', metal=1.0, rough=0.35)
    Ln, Wd = 4.2, 1.5
    stations = 26
    K = 12
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    grid = []
    for i in range(stations + 1):
        t = i / stations                     # 0 = Heck, 1 = Bug
        y = -Ln / 2 + t * Ln
        half = Wd / 2 * (math.sin(math.pi * (0.04 + 0.96 * t) ** 0.9) ** 0.7 if t < 1 else 0.0)
        half = max(half, 0.02) if t > 0.97 else half
        if t < 0.04:
            half = Wd / 2 * 0.62
        sheer = 0.55 + 0.22 * t ** 3 + 0.06 * (1 - t) ** 2
        keel = 0.0 + 0.12 * t ** 2.5 + 0.0
        row = []
        for k in range(K + 1):
            u = k / K
            x = half * math.sin(u * math.pi / 2) ** 0.85
            z = keel + (sheer - keel) * u ** 1.5
            row.append((x, y, z))
        grid.append(row)
    vg = [[[bm.verts.new((s * x, y, z)) for (x, y, z) in row] for row in grid] for s in (-1, 1)]
    for si, s in enumerate((-1, 1)):
        for i in range(stations):
            for k in range(K):
                v = vg[si]
                vs = [v[i][k], v[i + 1][k], v[i + 1][k + 1], v[i][k + 1]]
                if s < 0:
                    vs = vs[::-1]
                try:
                    f = bm.faces.new(vs)
                except ValueError:
                    continue
                for lo in f.loops:
                    p = lo.vert.co
                    lo[uvl].uv = (p.y * 0.8, p.z * 0.8 + abs(p.x) * 0.5)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    hull = lib.from_bmesh('Hull', bm, paint)
    sol = hull.modifiers.new('Solid', 'SOLIDIFY'); sol.thickness = -0.028; sol.offset = 1.0
    apply_modifiers(hull)
    hull.data.materials.append(inner)
    parts = [hull]
    # Planken-Rillen (Klinkerbau) als Leisten
    for z in (0.18, 0.34, 0.5):
        pass
    for y in (-0.9, 0.1, 1.0):
        w = 1.35 - 0.0
        seat = prim('cube', 'Thwart', inner, scale=(w * (1.0 - abs(y) * 0.12), 0.28, 0.035), loc=(0, y, 0.34))
        bevel(seat, 0.006, 2); apply_modifiers(seat); box_uv(seat, 0.5); parts.append(seat)
    rail = prim('cube', 'Keel', wood, scale=(0.05, Ln - 0.2, 0.06), loc=(0, 0, 0.0))
    box_uv(rail, 0.5); parts.append(rail)
    for sx in (-1, 1):
        ol = prim('cyl', 'OarlockPost', metal, r=0.012, depth=0.14, verts=10, loc=(sx * 0.68, -0.15, 0.68))
        smart_uv(ol); parts.append(ol)
        ring = prim('torus', 'Oarlock', metal, R=0.035, r=0.006, ms=16, mn=6, loc=(sx * 0.68, -0.15, 0.76))
        smart_uv(ring); parts.append(ring)
        loom = prim('cyl', 'Oar', wood, r=0.02, depth=2.0, verts=12, loc=(sx * (0.68 + 0.9), -0.15, 0.78), rot=(0, 90, 0))
        cyl_uv(loom, 0.4); parts.append(loom)
        blade = prim('cube', 'Blade', wood, scale=(0.5, 0.17, 0.014), loc=(sx * (0.68 + 1.9), -0.15, 0.78))
        bevel(blade, 0.004, 2); apply_modifiers(blade); box_uv(blade, 0.4); parts.append(blade)
    boat = finish('SM_Rowboat', parts, dist=7.0, target=(0, 0, 0.5), elev=25, azim=-40, lods=True, collision=[lib.collision_box('SM_Rowboat', (1.5, 4.2, 0.6), (0, 0, 0.3))])
    return boat


@asset
def SM_FishStall():
    lib.reset_scene()
    wood = pbr('M_StallWood', tex='wood_dock', tile=1.0, color=(1.0, 0.95, 0.9, 1))
    fresh = pbr('M_StallFresh', tex='wood_fresh', tile=1.0)
    canvas = pbr('M_Awning', tex='canvas_stripes', tile=1.0, double_sided=True)
    iron = pbr('M_StallIron', tex='metal_brushed', metal=1.0, rough=0.4, color=(0.3, 0.3, 0.32, 1))
    ice = pbr('M_Ice', color=(0.8, 0.92, 1.0, 1), rough=0.12, coat=0.6)
    lamp = pbr('M_StallLamp', color=(1.0, 0.8, 0.4, 1), emission=(1, 0.6, 0.2), emit_strength=5)
    parts = []

    def box(name, sx, sy, sz, loc, mat=wood, bev=0.01, uv=0.8):
        o = prim('cube', name, mat, scale=(sx, sy, sz), loc=loc)
        bevel(o, bev, 2); apply_modifiers(o); box_uv(o, uv); parts.append(o); return o
    W, D = 5.0, 3.2
    box('Floor', W, D, 0.18, (0, 0, 0.09), fresh)
    for sx in (-1, 1):
        for sy in (-1, 1):
            box('Post', 0.14, 0.14, 3.1, (sx * (W / 2 - 0.07), sy * (D / 2 - 0.07), 1.65))
    for i in range(14):
        box('BackPlank', W / 14 - 0.01, 0.06, 2.6, (-W / 2 + W / 28 + i * W / 14, -D / 2 + 0.07, 1.5), wood, 0.004)
    for i in range(10):
        for sx in (-1, 1):
            box('SidePlank', 0.05, D / 10 - 0.01, 1.4, (sx * (W / 2 - 0.05), -D / 2 + D / 20 + i * D / 10, 0.9), wood, 0.004)
    box('Counter', W - 0.2, 0.7, 0.95, (0, D / 2 - 0.45, 0.65), wood)
    box('CounterTop', W + 0.1, 0.9, 0.08, (0, D / 2 - 0.45, 1.16), fresh)
    box('Shelf', W - 0.4, 0.4, 0.06, (0, -D / 2 + 0.3, 1.6), fresh)
    box('IceTray', 1.8, 0.62, 0.12, (-1.1, D / 2 - 0.45, 1.26), iron, 0.01)
    box('Ice', 1.7, 0.55, 0.06, (-1.1, D / 2 - 0.45, 1.3), ice, 0.02)
    box('SignBoard', 3.6, 0.1, 0.75, (0, D / 2 + 0.05, 3.15), fresh, 0.012)
    # Markise (gewölbt, mit Zackenkante)
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    nx, ny = 40, 12
    g = []
    for i in range(nx + 1):
        row = []
        for j in range(ny + 1):
            x = -W / 2 - 0.2 + (W + 0.4) * i / nx
            v = j / ny
            y = -D / 2 + 0.2 + (D + 0.9) * v
            z = 3.2 - 0.55 * v ** 1.2 + 0.05 * math.sin(i * 0.8) * v + (-0.06 * math.sin(math.pi * (i % 4) / 4) * v ** 4)
            row.append(bm.verts.new((x, y, z)))
        g.append(row)
    for i in range(nx):
        for j in range(ny):
            f = bm.faces.new([g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]])
            for lo, uv in zip(f.loops, [(i / nx, j / ny), ((i + 1) / nx, j / ny), ((i + 1) / nx, (j + 1) / ny), (i / nx, (j + 1) / ny)]):
                lo[uvl].uv = uv
    parts.append(lib.from_bmesh('Awning', bm, canvas))
    sol = parts[-1].modifiers.new('S', 'SOLIDIFY'); sol.thickness = 0.012
    apply_modifiers(parts[-1])
    # Laterne
    parts.append(prim('sphere', 'LampBulb', lamp, r=0.1, seg=16, rings=10, loc=(1.6, D / 2 - 0.1, 2.7)))
    parts.append(prim('cyl', 'LampChain', iron, r=0.008, depth=0.4, verts=6, loc=(1.6, D / 2 - 0.1, 2.95)))
    # Kisten
    for k, (x, y, s) in enumerate(((2.0, 0.2, 0.7), (1.45, 0.45, 0.55), (-2.0, -0.3, 0.8))):
        box('Crate', s, s * 0.75, s * 0.7, (x, y, 0.18 + s * 0.35), fresh, 0.01, 0.5)
    for p in parts:
        if not p.data.uv_layers:
            smart_uv(p)
    return finish('SM_FishStall', parts, dist=11, target=(0, 0, 1.6), elev=14, azim=-35, lods=True,
                  collision=[lib.collision_box('SM_FishStall', (W, D, 3.2), (0, 0, 1.6))], res=(1100, 800))


# ====================================================================== JUNK
@asset
def SM_Boot():
    lib.reset_scene()
    leather = pbr('M_BootLeather', tex='leather', tile=2.0, color=(0.7, 0.62, 0.55, 1))
    rub = pbr('M_BootSole', tex='rubber', color=(0.3, 0.27, 0.22, 1))
    mud = pbr('M_Mud', tex='sand', color=(0.3, 0.22, 0.14, 1), tile=3)
    shaft = prim('cyl', 'Shaft', leather, r=0.07, depth=0.32, verts=28, loc=(0, 0.04, 0.3))
    shaft.scale = (1, 1.15, 1)
    lib.select_only(shaft); bpy.ops.object.transform_apply(scale=True)
    foot = prim('sphere', 'Foot', leather, r=0.09, seg=28, rings=16, scale=(0.85, 2.0, 0.85), loc=(0, -0.1, 0.1))
    heel = prim('cube', 'Heel', rub, scale=(0.13, 0.09, 0.05), loc=(0, 0.12, 0.022))
    sole = prim('sphere', 'Sole', rub, r=0.1, seg=28, rings=10, scale=(0.82, 2.1, 0.17), loc=(0, -0.09, 0.03))
    cuff = prim('torus', 'Cuff', leather, R=0.075, r=0.014, ms=28, mn=10, loc=(0, 0.04, 0.46), scale=(1, 1.15, 1))
    lib.select_only(cuff); bpy.ops.object.transform_apply(scale=True)
    for p in (shaft, foot, heel, sole, cuff):
        displace_rough(p, 0.006, 8)
        smart_uv(p)
    return finish('SM_Boot', [shaft, foot, heel, sole, cuff], dist=1.4, target=(0, 0, 0.25), lods=False)


def displace_rough(o, amp=0.02, freq=4.0, seed=0):
    me = o.data
    for v in me.vertices:
        n = noise.fractal(Vector(v.co) * freq + Vector((seed, seed, seed)), 0.5, 2.0, 4)
        v.co += v.normal * n * amp
    me.update()


@asset
def SM_Can():
    lib.reset_scene()
    rust = pbr('M_CanRust', tex='metal_rust', metal=0.85, rough=0.6, tile=2.0)
    body = prim('cyl', 'Can', rust, r=0.04, depth=0.11, verts=40, loc=(0, 0, 0.055))
    for z in (0.02, 0.055, 0.09):
        r = prim('torus', 'Rib', rust, R=0.04, r=0.0025, ms=40, mn=6, loc=(0, 0, z))
        smart_uv(r)
        body = join([body, r], 'Can')
    displace_rough(body, 0.004, 14)
    cyl_uv(body, 0.1)
    return finish('SM_Can', [body], dist=0.5, target=(0, 0, 0.05), lods=False)


def half_cut(o, z=0.26):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bm.transform(o.matrix_world)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_inner=True)
    bm.transform(o.matrix_world.inverted())
    bm.to_mesh(o.data); bm.free()


@asset
def SM_Chest():
    lib.reset_scene()
    wood = pbr('M_ChestWood', tex='wood_fresh', tile=1.0, color=(0.85, 0.7, 0.55, 1))
    brass = pbr('M_ChestBrass', tex='metal_brass', metal=1.0, rough=0.28, tile=2.0)
    iron = pbr('M_ChestIron', tex='metal_rust', metal=1.0, rough=0.55)
    parts = []
    base = prim('cube', 'Base', wood, scale=(0.6, 0.38, 0.26), loc=(0, 0, 0.13))
    bevel(base, 0.01, 3); apply_modifiers(base); box_uv(base, 0.5); parts.append(base)
    lid = prim('cyl', 'Lid', wood, r=0.19, depth=0.6, verts=32, loc=(0, 0, 0.26), rot=(0, 90, 0))
    # nur obere Hälfte
    half_cut(lid)
    box_uv(lid, 0.5); parts.append(lid)
    for x in (-0.22, 0.22):
        band = prim('cube', 'BandBase', brass, scale=(0.045, 0.4, 0.27), loc=(x, 0, 0.135))
        bevel(band, 0.004, 2); apply_modifiers(band); smart_uv(band); parts.append(band)
        arc = prim('cyl', 'BandLid', brass, r=0.197, depth=0.045, verts=32, loc=(x, 0, 0.26), rot=(0, 90, 0))
        half_cut(arc); smart_uv(arc); parts.append(arc)
    lockp = prim('cube', 'Lock', brass, scale=(0.07, 0.03, 0.09), loc=(0, -0.2, 0.26))
    bevel(lockp, 0.006, 2); apply_modifiers(lockp); smart_uv(lockp); parts.append(lockp)
    for sx in (-1, 1):
        for sy in (-1, 1):
            c = prim('cube', 'Corner', iron, scale=(0.05, 0.05, 0.05), loc=(sx * 0.29, sy * 0.185, 0.04))
            bevel(c, 0.006, 2); apply_modifiers(c); smart_uv(c); parts.append(c)
    return finish('SM_Chest', parts, dist=1.8, target=(0, 0, 0.2), lods=False)


# ====================================================================== NATUR
def blob_rock(name, seed, size, flat=0.7, mat=None, sub=5, rough=0.35):
    random.seed(seed)
    o = prim('ico', name, mat, r=size, sub=sub, smooth=True)
    me = o.data
    for v in me.vertices:
        p = Vector(v.co)
        n1 = noise.fractal(p * 1.1 + Vector((seed, 0, 0)), 0.5, 2.0, 3)
        n2 = noise.fractal(p * 4.0 + Vector((0, seed, 0)), 0.5, 2.0, 3)
        k = 1 + n1 * 0.22 + n2 * rough * 0.06
        v.co = Vector((p.x * k * 1.15, p.y * k, p.z * k * flat))
        if v.co.z < -size * 0.35 * flat:
            v.co.z = -size * 0.35 * flat
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    zmin = min(v.co.z for v in me.vertices)
    for v in me.vertices:
        v.co.z -= zmin
    me.update()
    o.location = (0, 0, 0)
    box_uv(o, size * 1.2)
    return o


@asset
def SM_Rock_A():
    lib.reset_scene()
    m = pbr('M_Rock', tex='rock', tile=1.0)
    o = blob_rock('SM_Rock_A', 3, 1.0, 0.75, m)
    return finish('SM_Rock_A', [o], dist=4.0, target=(0, 0, 0.4), collision=[lib.collision_box('SM_Rock_A', (2.2, 1.9, 1.0), (0, 0, 0.5))])


@asset
def SM_Rock_B():
    lib.reset_scene()
    m = pbr('M_RockDark', tex='rock_dark', tile=1.0)
    o = blob_rock('SM_Rock_B', 11, 0.7, 0.55, m, rough=0.6)
    return finish('SM_Rock_B', [o], dist=3.2, target=(0, 0, 0.25))


@asset
def SM_Rock_C():
    lib.reset_scene()
    m = pbr('M_Rock', tex='rock', tile=1.0)
    o = blob_rock('SM_Rock_C', 23, 1.6, 0.9, m, rough=0.5)
    return finish('SM_Rock_C', [o], dist=6.0, target=(0, 0, 0.7))


@asset
def SM_Pebble():
    lib.reset_scene()
    m = pbr('M_Pebble', tex='rock', tile=0.5, color=(1.1, 1.05, 1.0, 1))
    o = blob_rock('SM_Pebble', 5, 0.06, 0.6, m, sub=3, rough=0.1)
    return finish('SM_Pebble', [o], dist=0.35, target=(0, 0, 0.02), lods=False)


@asset
def SM_Driftwood():
    lib.reset_scene()
    m = pbr('M_Driftwood', tex='wood_dock', tile=1.0, color=(1.15, 1.1, 1.05, 1))
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    N, M = 40, 16
    random.seed(7)
    rows = []
    for i in range(N + 1):
        t = i / N
        c = Vector((math.sin(t * 3.0) * 0.12, t * 2.6 - 1.3, 0.1 + math.sin(t * 2.2) * 0.05))
        r = 0.11 * (1 - 0.45 * t) + 0.02 * math.sin(t * 17) + 0.015
        rows.append([bm.verts.new(c + Vector((r * math.cos(2 * math.pi * j / M) * (1 + 0.15 * noise.noise(Vector((j, i * 0.3, 0)))), 0, r * math.sin(2 * math.pi * j / M) * 0.85))) for j in range(M)])
    for i in range(N):
        for j in range(M):
            f = bm.faces.new([rows[i][j], rows[i][(j + 1) % M], rows[i + 1][(j + 1) % M], rows[i + 1][j]])
            for lo, uv in zip(f.loops, [(i / N * 3, j / M), (i / N * 3, (j + 1) / M), ((i + 1) / N * 3, (j + 1) / M), ((i + 1) / N * 3, j / M)]):
                lo[uvl].uv = uv
    bm.faces.new(rows[0]); bm.faces.new(list(reversed(rows[-1])))
    o = lib.from_bmesh('SM_Driftwood', bm, m)
    displace_rough(o, 0.012, 5)
    # Astansatz
    br = prim('cyl', 'Branch', m, r=0.035, depth=0.45, verts=12, loc=(0.12, 0.2, 0.28), rot=(35, 0, 40))
    cyl_uv(br, 0.4)
    return finish('SM_Driftwood', [o, br], dist=4.0, target=(0, 0, 0.1), lods=False)


def shell_scallop():
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    nr, na = 14, 36
    g = []
    for i in range(nr + 1):
        r = 0.05 * i / nr
        row = []
        for j in range(na + 1):
            a = -math.pi * 0.42 + math.pi * 0.84 * j / na
            ribs = 0.0045 * math.sin(a * 24) * (i / nr)
            z = (0.018 * (i / nr) ** 1.2 - 0.0 + ribs) + 0.01 * math.sin(math.pi * j / na) * (i / nr)
            row.append(bm.verts.new((r * math.sin(a), -r * math.cos(a) + 0.05 * 0.0, z)))
        g.append(row)
    for i in range(nr):
        for j in range(na):
            f = bm.faces.new([g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]])
            for lo, uv in zip(f.loops, [(i / nr, j / na), ((i + 1) / nr, j / na), ((i + 1) / nr, (j + 1) / na), (i / nr, (j + 1) / na)]):
                lo[uvl].uv = uv
    return bm


@asset
def SM_Shell_Scallop():
    lib.reset_scene()
    m = pbr('M_Shell', color=(0.95, 0.82, 0.7, 1), rough=0.35, coat=0.5, double_sided=True)
    o = lib.from_bmesh('SM_Shell_Scallop', shell_scallop(), m)
    sol = o.modifiers.new('S', 'SOLIDIFY'); sol.thickness = 0.002
    apply_modifiers(o)
    return finish('SM_Shell_Scallop', [o], dist=0.25, target=(0, -0.025, 0.01), elev=35, lods=False)


@asset
def SM_Shell_Spiral():
    lib.reset_scene()
    m = pbr('M_ShellSpiral', color=(0.9, 0.75, 0.6, 1), rough=0.3, coat=0.6)
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    N, M = 70, 20
    rows = []
    for i in range(N + 1):
        t = i / N
        ang = t * 4.2 * 2 * math.pi
        R = 0.012 * math.exp(0.9 * t * 2.4)
        rad = 0.004 + 0.045 * t ** 1.1 * (1 - 0.5 * t) + 0.002
        cen = Vector((math.cos(ang) * R * 1.0, math.sin(ang) * R * 1.0, 0.07 * (1 - t) - 0.06 * t * 0.0 + t * 0.0 + 0.03 * math.sin(ang * 0.0)))
        cen.z = 0.06 * (1 - t) ** 1.0
        rows.append([bm.verts.new(cen + Vector((math.cos(2 * math.pi * j / M) * rad * math.cos(ang), math.cos(2 * math.pi * j / M) * rad * math.sin(ang), math.sin(2 * math.pi * j / M) * rad))) for j in range(M)])
    for i in range(N):
        for j in range(M):
            f = bm.faces.new([rows[i][j], rows[i][(j + 1) % M], rows[i + 1][(j + 1) % M], rows[i + 1][j]])
            for lo, uv in zip(f.loops, [(i / N, j / M), (i / N, (j + 1) / M), ((i + 1) / N, (j + 1) / M), ((i + 1) / N, j / M)]):
                lo[uvl].uv = uv
    bm.faces.new(list(reversed(rows[-1])))
    o = lib.from_bmesh('SM_Shell_Spiral', bm, m)
    return finish('SM_Shell_Spiral', [o], dist=0.45, target=(0, 0, 0.03), elev=40, lods=False)


def tube(name, pts, radii, M, mat, uvscale=1.0):
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    N = len(pts) - 1
    rows = []
    prev_n = Vector((1, 0, 0))
    for i, (p, r) in enumerate(zip(pts, radii)):
        tan = (pts[min(i + 1, N)] - pts[max(i - 1, 0)]).normalized()
        nrm = tan.cross(Vector((0, 0, 1)))
        if nrm.length < 1e-3:
            nrm = prev_n
        nrm.normalize(); prev_n = nrm
        bn = tan.cross(nrm).normalized()
        rows.append([bm.verts.new(p + (nrm * math.cos(2 * math.pi * j / M) + bn * math.sin(2 * math.pi * j / M)) * r) for j in range(M)])
    acc = 0
    ds = [0]
    for i in range(1, N + 1):
        ds.append(ds[-1] + (pts[i] - pts[i - 1]).length)
    for i in range(N):
        for j in range(M):
            f = bm.faces.new([rows[i][j], rows[i][(j + 1) % M], rows[i + 1][(j + 1) % M], rows[i + 1][j]])
            for lo, uv in zip(f.loops, [(j / M, ds[i] * uvscale), ((j + 1) / M, ds[i] * uvscale), ((j + 1) / M, ds[i + 1] * uvscale), (j / M, ds[i + 1] * uvscale)]):
                lo[uvl].uv = uv
    bm.faces.new(list(reversed(rows[0]))); bm.faces.new(rows[-1])
    return lib.from_bmesh(name, bm, mat)


def frond(mat, length=3.2, width=1.3, droop=1.0, n_u=6, n_v=12, name='Frond'):
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    g = []
    for i in range(n_u + 1):
        row = []
        u = i / n_u - 0.5
        for j in range(n_v + 1):
            v = j / n_v
            w = width * u * (math.sin(math.pi * (0.08 + 0.92 * v)) ** 0.6 + 0.12)
            y = -length * v
            z = length * (0.5 * v - droop * 0.55 * v ** 2) + abs(u) * width * 0.35 * v
            row.append(bm.verts.new((w, -y * 0.0 + (0), z)))
            row[-1].co.y = length * v * 0.95
        g.append(row)
    for i in range(n_u):
        for j in range(n_v):
            f = bm.faces.new([g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]])
            for lo, uv in zip(f.loops, [(i / n_u, j / n_v), ((i + 1) / n_u, j / n_v), ((i + 1) / n_u, (j + 1) / n_v), (i / n_u, (j + 1) / n_v)]):
                lo[uvl].uv = uv
    return lib.from_bmesh(name, bm, mat)


@asset
def SM_PalmTree():
    lib.reset_scene()
    random.seed(12)
    bark = pbr('M_PalmBark', tex='bark_palm', tile=1.0)
    leaf = pbr('M_PalmFrond', albedo_file='palm_frond_albedo.png', alpha_clip=True, double_sided=True, rough=0.55, tile=1.0)
    nut = pbr('M_Coconut', tex='bark_palm', color=(0.55, 0.38, 0.2, 1), rough=0.6)
    H = 7.5
    pts, rad = [], []
    N = 24
    for i in range(N + 1):
        t = i / N
        pts.append(Vector((0.9 * t ** 2 + 0.1 * math.sin(t * 6) * 0.3, 0.3 * math.sin(t * 3), H * t)))
        rad.append(0.2 * (1 - 0.35 * t) + 0.07 * math.exp(-t * 20))
    trunk = tube('Trunk', pts, rad, 20, bark, uvscale=0.35)
    parts = [trunk]
    top = pts[-1]
    for i in range(15):
        f = frond(leaf, length=random.uniform(2.9, 3.6), width=1.45, droop=random.uniform(0.7, 1.4))
        f.rotation_euler = (math.radians(random.uniform(-5, 18)), 0, math.radians(i * 360 / 15 + random.uniform(-10, 10)))
        f.location = top + Vector((0, 0, 0.1))
        lib.select_only(f); bpy.ops.object.transform_apply(rotation=True, location=True)
        parts.append(f)
    for i in range(5):
        a = i * 1.26
        c = prim('sphere', 'Coconut', nut, r=0.13, seg=14, rings=10, loc=(top.x + 0.2 * math.cos(a), top.y + 0.2 * math.sin(a), top.z - 0.15 - 0.03 * (i % 2)))
        smart_uv(c); parts.append(c)
    return finish('SM_PalmTree', parts, dist=15, target=(0.4, 0, 4.0), elev=8, azim=-30, lods=True, res=(800, 1000))


@asset
def SM_PineTree():
    lib.reset_scene()
    random.seed(5)
    bark = pbr('M_PineBark', tex='bark_pine', tile=1.0)
    needle = pbr('M_PineNeedles', albedo_file='pine_cluster_albedo.png', alpha_clip=True, double_sided=True, rough=0.7, tile=1.0)
    H = 9.0
    pts = [Vector((0.15 * math.sin(i * 0.3), 0.15 * math.cos(i * 0.4), H * i / 14)) for i in range(15)]
    rad = [0.26 * (1 - i / 14) ** 0.8 + 0.012 for i in range(15)]
    parts = [tube('Trunk', pts, rad, 14, bark, uvscale=0.4)]
    nwh = 14
    for w in range(nwh):
        t = 0.2 + 0.8 * w / (nwh - 1)
        z = H * t
        L = 2.6 * (1 - t) ** 0.9 + 0.35
        k = 6 + (3 if w < 9 else 0)
        for i in range(k):
            f = bm_card(needle, L, L * 0.75)
            f.rotation_euler = (math.radians(random.uniform(10, 28) + t * 15), 0, math.radians(i * 360 / k + w * 27 + random.uniform(-12, 12)))
            f.location = (0.15 * math.sin(z * 0.3 / (H / 14) * 0.0), 0, z)
            lib.select_only(f); bpy.ops.object.transform_apply(rotation=True, location=True)
            parts.append(f)
    return finish('SM_PineTree', parts, dist=18, target=(0, 0, 4.5), elev=6, azim=-30, lods=True, res=(800, 1000))


def bm_card(mat, length, width, name='Card'):
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap')
    nu, nv = 2, 5
    g = []
    for i in range(nu + 1):
        row = []
        for j in range(nv + 1):
            v = j / nv
            row.append(bm.verts.new(((i / nu - 0.5) * width, length * v, -0.35 * length * v * v)))
        g.append(row)
    for i in range(nu):
        for j in range(nv):
            f = bm.faces.new([g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]])
            for lo, uv in zip(f.loops, [(i / nu, j / nv), ((i + 1) / nu, j / nv), ((i + 1) / nu, (j + 1) / nv), (i / nu, (j + 1) / nv)]):
                lo[uvl].uv = uv
    return lib.from_bmesh(name, bm, mat)


@asset
def SM_Bush():
    lib.reset_scene()
    foliage_tex()
    random.seed(8)
    leaf = pbr('M_Foliage', albedo_file='pine_cluster_albedo.png', alpha_clip=True, double_sided=True, rough=0.7, tile=1.0)
    green = pbr('M_BushBase', tex='foliage', tile=2.0)
    parts = []
    for i in range(46):
        c = bm_card(leaf, random.uniform(0.7, 1.1), random.uniform(0.6, 0.9))
        c.rotation_euler = (math.radians(random.uniform(15, 85)), 0, math.radians(random.uniform(0, 360)))
        c.location = Vector((random.uniform(-0.35, 0.35), random.uniform(-0.35, 0.35), random.uniform(0.05, 0.5)))
        lib.select_only(c); bpy.ops.object.transform_apply(rotation=True, location=True)
        parts.append(c)
    core = prim('ico', 'Core', green, r=0.5, sub=3, loc=(0, 0, 0.35), scale=(1.1, 1.1, 0.7))
    displace_rough(core, 0.08, 2.5)
    smart_uv(core)
    parts.append(core)
    return finish('SM_Bush', parts, dist=4.2, target=(0, 0, 0.4), lods=True)


@asset
def SM_GrassClump():
    lib.reset_scene()
    grass = pbr('M_Grass', albedo_file='grass_card_albedo.png', alpha_clip=True, double_sided=True, rough=0.75, tile=1.0)
    parts = []
    for i in range(5):
        c = prim('plane', 'Card', grass, size=1.0, loc=(0, 0, 0.5))
        c.rotation_euler = (math.radians(90), 0, math.radians(i * 36 + 8))
        c.scale = (0.9, 1, 0.7)
        lib.select_only(c); bpy.ops.object.transform_apply(rotation=True, scale=True)
        # UV: Plane default 0..1 -> V oben
        parts.append(c)
    return finish('SM_GrassClump', parts, dist=2.2, target=(0, 0, 0.3), lods=False)


@asset
def SM_Seagull():
    lib.reset_scene()
    white = pbr('M_GullWhite', color=(0.93, 0.93, 0.91, 1), rough=0.7, sheen=0.5)
    grey = pbr('M_GullGrey', color=(0.52, 0.56, 0.6, 1), rough=0.7)
    black = pbr('M_GullBlack', color=(0.03, 0.03, 0.035, 1), rough=0.6)
    beak = pbr('M_GullBeak', color=(0.95, 0.7, 0.1, 1), rough=0.4)
    parts = []
    body = prim('sphere', 'Body', white, r=0.14, seg=28, rings=16, scale=(1, 2.4, 0.9), loc=(0, 0, 0))
    head = prim('sphere', 'Head', white, r=0.065, seg=20, rings=12, loc=(0, -0.34, 0.07))
    bk = prim('cone', 'Beak', beak, r1=0.022, r2=0.006, depth=0.1, verts=12, loc=(0, -0.43, 0.06), rot=(90, 0, 0))
    tail = prim('cube', 'Tail', white, scale=(0.12, 0.2, 0.012), loc=(0, 0.36, 0.0), rot=(8, 0, 0))
    bevel(tail, 0.004, 2); apply_modifiers(tail)
    for s_ in (head, bk, tail):
        pass
    parts += [body, head, bk, tail]
    for s in (-1, 1):
        for k, (w, ln, off, mat) in enumerate(((0.28, 0.32, 0.0, grey), (0.3, 0.24, 0.0, grey), (0.2, 0.18, 0.0, black))):
            seg = prim('cube', 'Wing', mat, scale=(w, ln, 0.012), loc=(s * (0.1 + 0.28 * k + w / 2), 0.0 - 0.03 * k, 0.02 + 0.04 * k), rot=(0, -s * (8 + 6 * k), 0))
            bevel(seg, 0.004, 2); apply_modifiers(seg)
            parts.append(seg)
        for e in (-0.04, 0.04):
            eye = prim('sphere', 'Eye', black, r=0.01, seg=8, rings=6, loc=(s * 0.045, -0.375, 0.095))
            parts.append(eye)
    for p in parts:
        smart_uv(p)
    return finish('SM_Seagull', parts, dist=2.2, target=(0, 0, 0.0), elev=25, azim=-30, lods=False)


if __name__ == '__main__':
    names = sys.argv[1:] or list(ASSETS)
    for n in names:
        try:
            ASSETS[n]()
        except Exception as e:
            import traceback
            traceback.print_exc()
            print('FEHLER', n, e)
