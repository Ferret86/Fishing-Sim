"""Natur-Assets: Kiefern, Birken, Büsche, Farn, Gras, Schilf, Seegras, Kelp, Felswände – Alpha-Card-Foliage mit
radialen (Custom-)Normalen für weiches, realistisches Licht. LOD0/LOD1 + Impostor-Texturen.

Aufruf: python gen_nature.py [asset ...]
"""
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix, noise

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from lib import prim, pbr, join, smart_uv, box_uv
from gen_props import tube, displace_rough, finish as _finish

ASSETS = {}


def asset(fn):
    ASSETS[fn.__name__] = fn
    return fn


class Cards:
    """Sammelt viele Alpha-Cards in einem BMesh (ein Mesh, ein Material)."""

    def __init__(self):
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new('UVMap')
        self.nrm = []   # (vert, normal)

    def add(self, origin, basis, L, W, curl=0.0, segs=3, nseg=1, normal_fn=None, uv_rect=(0, 0, 1, 1), base_w=0.0):
        """Card: Basis (x=Breite, y=Länge, z=Normale). Fußpunkt bei origin."""
        bm = self.bm
        x, y, z = basis
        grid = []
        for j in range(segs + 1):
            t = j / segs
            row = []
            for i in range(nseg + 1):
                u = i / nseg - 0.5
                p = Vector(origin) + y * (L * t) + x * (u * W * (base_w + (1 - base_w) * 1.0)) - z * (curl * L * t * t)
                row.append(bm.verts.new(p))
            grid.append(row)
        u0, v0, u1, v1 = uv_rect
        for j in range(segs):
            for i in range(nseg):
                f = bm.faces.new([grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]])
                for lo, (uu, vv) in zip(f.loops, [(i / nseg, j / segs), ((i + 1) / nseg, j / segs), ((i + 1) / nseg, (j + 1) / segs), (i / nseg, (j + 1) / segs)]):
                    lo[self.uv].uv = (u0 + (u1 - u0) * uu, v0 + (v1 - v0) * vv)
        if normal_fn:
            for row in grid:
                for v in row:
                    self.nrm.append((v, normal_fn(v.co)))

    def build(self, name, mat):
        o = lib.from_bmesh(name, self.bm, mat)
        if self.nrm:
            me = o.data
            nmap = {}
            for v, n in self.nrm:
                nmap[v.index] = n
            # Indizes können sich ändern -> über Position zuordnen
        return o


def basis_from_dir(d, roll=0.0, up=Vector((0, 0, 1))):
    y = d.normalized()
    x = y.cross(up)
    if x.length < 1e-4:
        x = Vector((1, 0, 0))
    x.normalize()
    z = x.cross(y).normalized()
    if roll:
        c, s = math.cos(roll), math.sin(roll)
        x, z = x * c + z * s, z * c - x * s
    return (x, y, z)


def set_custom_normals(o, fn):
    me = o.data
    try:
        me.normals_split_custom_set_from_vertices([fn(v.co) for v in me.vertices])
    except Exception as e:
        print('Custom-Normalen nicht möglich:', e)


def leaf_mat(name, file, rough=0.75, spec=0.35):
    return pbr(name, albedo_file=file, alpha_clip=True, double_sided=True, rough=rough, spec=spec, sheen=0.3)


def render_preview(name, target, dist, elev=8, azim=-35, res=(700, 900)):
    os.makedirs(os.path.join(lib.ROOT, 'previews'), exist_ok=True)
    lib.lights_and_camera(target=target, dist=dist, elev=elev, azim=azim)
    gp = prim('plane', 'Ground', pbr('M_Ground', tex='sand', tile=1), size=60)
    box_uv(gp, 2.0)
    lib.render(os.path.join(lib.ROOT, 'previews', f'{name}.png'), res=res, samples=32)
    bpy.data.objects.remove(gp, do_unlink=True)


def fix_edges(path):
    import numpy as np
    from PIL import Image
    from scipy.ndimage import distance_transform_edt
    a = np.array(Image.open(path).convert('RGBA')).astype(np.float32)
    solid = a[..., 3] > 200
    idx = distance_transform_edt(~solid, return_distances=False, return_indices=True)
    rgb = a[..., :3][idx[0], idx[1]]
    out = np.dstack([rgb, np.where(a[..., 3] > 110, 255, 0)])
    Image.fromarray(out.astype(np.uint8), 'RGBA').save(path)


def make_impostor(name, objs, size, views=2, px=256):
    """Rendert Front-/Seitenansicht (orthographisch, transparent, unbeleuchtet) -> assets/models/<name>_imp_N.png"""
    sc = bpy.context.scene
    for o in list(bpy.data.objects):
        if o.type in ('LIGHT', 'CAMERA'):
            bpy.data.objects.remove(o, do_unlink=True)
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 24; sc.cycles.use_denoising = False
    sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
    w = bpy.data.worlds.new('IW'); w.use_nodes = True; sc.world = w
    bg = w.node_tree.nodes['Background']; bg.inputs['Color'].default_value = (0.95, 0.97, 1.0, 1); bg.inputs['Strength'].default_value = 1.0
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
    cam_d = bpy.data.cameras.new('ImpCam'); cam_d.type = 'ORTHO'
    w, h = size
    cam_d.ortho_scale = max(w, h) * 1.02
    cam = bpy.data.objects.new('ImpCam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = px, px
    for i in range(views):
        a = math.pi * i / views
        cam.location = (math.sin(a) * 40, -math.cos(a) * 40, h / 2)
        cam.rotation_euler = (math.pi / 2, 0, a)
        sc.render.filepath = os.path.join(lib.OUT, f'{name}_imp_{i}.png')
        bpy.ops.render.render(write_still=True)
        fix_edges(sc.render.filepath)
    bpy.data.objects.remove(cam, do_unlink=True)
    sc.render.engine = 'CYCLES'


# ====================================================================== KIEFER
def build_pine(seed, branch_file, H=13.0, levels=30, per=8, lod=0, name='SM_Pine_A'):
    lib.reset_scene()
    rnd = random.Random(seed)
    bark = pbr('M_PineBark', tex='bark_pine', tile=1.0)
    leaf = leaf_mat('M_PineBranch', branch_file, rough=0.8)
    # Stamm
    N = 16
    pts = [Vector((0.18 * math.sin(i * 0.5 + seed), 0.16 * math.cos(i * 0.43 + seed), H * i / N)) for i in range(N + 1)]
    rad = [0.30 * (1 - i / N) ** 0.9 + 0.012 for i in range(N + 1)]
    trunk = tube('Trunk', pts, rad, 12 if lod == 0 else 6, bark, uvscale=0.35)
    cards = Cards()
    z0 = 1.2
    lv = levels if lod == 0 else 12
    pr = per if lod == 0 else 5
    for k in range(lv):
        u = k / (lv - 1)
        z = z0 + (H - z0 - 0.3) * u
        Lb = (0.5 + 3.3 * (1 - u) ** 0.85) * (1.0 if lod == 0 else 1.3)
        center = Vector((0.18 * math.sin(z / H * N * 0.5 + seed), 0.16 * math.cos(z / H * N * 0.43 + seed), z))
        n = pr + (1 if u < 0.5 else 0)
        for i in range(n):
            az = k * 2.399 + i * 2 * math.pi / n + rnd.uniform(-0.25, 0.25)
            pitch = math.radians(34 * (1 - u) ** 0.8 - 8 * u + rnd.uniform(-6, 6))
            d = Vector((math.cos(az) * math.cos(pitch), math.sin(az) * math.cos(pitch), -math.sin(pitch)))
            b = basis_from_dir(d, roll=rnd.uniform(-0.5, 0.5))
            L = Lb * rnd.uniform(0.85, 1.1)
            cards.add(center + Vector((0, 0, 0)) + d * 0.08, b, L, L * 0.8, curl=0.15, segs=3 if lod == 0 else 2)
    # Spitze
    cards.add(pts[-1] - Vector((0, 0, 1.2)), (Vector((1, 0, 0)), Vector((0, 0, 1)), Vector((0, -1, 0))), 1.9, 0.9, segs=2)
    cards.add(pts[-1] - Vector((0, 0, 1.2)), (Vector((0, 1, 0)), Vector((0, 0, 1)), Vector((1, 0, 0))), 1.9, 0.9, segs=2)
    fol = cards.build('Foliage', leaf)
    ax = lambda p: Vector((p.x - 0.0, p.y - 0.0, 0.0)).normalized() * 0.85 + Vector((0, 0, 0.55)) if (p.x * p.x + p.y * p.y) > 1e-4 else Vector((0, 0, 1))
    set_custom_normals(fol, ax)
    for p in fol.data.polygons:
        p.use_smooth = True
    smart_uv(trunk)
    return [trunk, fol], pts[-1]


def pine(name, seed, branch):
    def fn():
        objs, top = build_pine(seed, branch, lod=0)
        o = join(objs, name)
        lib.recalc_normals(o) if False else None
        t0 = lib.export(name, o, lods=False, fbx=True)
        print(name, t0, 'Tris')
        # LOD1
        lib.reset_scene()
        objs1, _ = build_pine(seed, branch, lod=1)
        o1 = join(objs1, name + '_LOD1')
        t1 = lib.export(name + '_LOD1', o1, lods=False, fbx=False)
        print(name + '_LOD1', t1, 'Tris')
        # Impostor (Wireless): Basis-Modell erneut
        lib.reset_scene()
        objs2, _ = build_pine(seed, branch, lod=0)
        o2 = join(objs2, name)
        make_impostor(name, [o2], (9.5, 13.5), views=2, px=384)
        lib.reset_scene()
        objs3, _ = build_pine(seed, branch, lod=0)
        o3 = join(objs3, name)
        render_preview(name, (0, 0, 6), 24, elev=6)
    fn.__name__ = name
    ASSETS[name] = fn


pine('SM_Pine_A', 3, 'pine_branch_a.png')
pine('SM_Pine_B', 11, 'pine_branch_b.png')


# ====================================================================== BIRKE
def build_birch(seed, leaf_file, lod=0):
    lib.reset_scene()
    rnd = random.Random(seed)
    bark = pbr('M_BirchBark', tex='birch_bark', tile=1.0, rough=0.7)
    leaf = leaf_mat('M_BirchLeaf', leaf_file, rough=0.6)
    H = 9.5
    N = 14
    parts = []
    pts = [Vector((0.35 * math.sin(i * 0.4 + seed) * (i / N), 0.25 * math.cos(i * 0.31 + seed) * (i / N), H * 0.78 * i / N)) for i in range(N + 1)]
    parts.append(tube('Trunk', pts, [0.17 * (1 - i / N * 0.75) for i in range(N + 1)], 10 if lod == 0 else 6, bark, uvscale=0.6))
    crown_c = Vector((pts[-1].x, pts[-1].y, H * 0.72))
    branch_tips = []
    for b in range(6 if lod == 0 else 3):
        base = pts[rnd.randint(7, 12)]
        az = b * 1.05 + rnd.uniform(-0.3, 0.3)
        d = Vector((math.cos(az) * 0.8, math.sin(az) * 0.8, 1.0)).normalized()
        L = rnd.uniform(2.4, 3.6)
        bp = [base + d * (L * t) + Vector((0, 0, -0.3 * t * t * L)) for t in [i / 6 for i in range(7)]]
        parts.append(tube('Br', bp, [0.06 * (1 - t * 0.85) for t in [i / 6 for i in range(7)]], 6, bark, uvscale=0.6))
        branch_tips.append(bp)
    cards = Cards()
    ncards = 170 if lod == 0 else 50
    for i in range(ncards):
        bp = rnd.choice(branch_tips)
        c = rnd.choice(bp[2:]) + Vector((rnd.uniform(-0.6, 0.6), rnd.uniform(-0.6, 0.6), rnd.uniform(-0.2, 0.9)))
        d = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.3, 1))).normalized()
        b = basis_from_dir(d, roll=rnd.uniform(0, 6.28))
        S = rnd.uniform(1.4, 2.1) * (1.0 if lod == 0 else 1.5)
        cards.add(c - b[1] * S * 0.4, b, S, S, curl=0.1, segs=2, nseg=2 if lod == 0 else 1)
    fol = cards.build('Foliage', leaf)
    set_custom_normals(fol, lambda p: (p - crown_c).normalized())
    for p in fol.data.polygons:
        p.use_smooth = True
    for p in parts:
        if not p.data.uv_layers:
            smart_uv(p)
    return parts + [fol]


def birch(name, seed, leaf):
    def fn():
        objs = build_birch(seed, leaf, 0)
        o = join(objs, name)
        print(name, lib.export(name, o, lods=False, fbx=True), 'Tris')
        objs = build_birch(seed, leaf, 1)
        o = join(objs, name + '_LOD1')
        print(name + '_LOD1', lib.export(name + '_LOD1', o, lods=False, fbx=False), 'Tris')
        objs = build_birch(seed, leaf, 0)
        o = join(objs, name)
        make_impostor(name, [o], (8.0, 10.5), views=2, px=384)
        objs = build_birch(seed, leaf, 0)
        o = join(objs, name)
        render_preview(name, (0, 0, 4.5), 20, elev=6)
    ASSETS[name] = fn


birch('SM_Birch_A', 5, 'birch_a.png')
birch('SM_Birch_B', 13, 'birch_b.png')


# ====================================================================== KLEINPFLANZEN
def radial_bush(name, leaf_file, ncards, R, Hh, card=(0.9, 1.3), seed=1, lods=True):
    lib.reset_scene()
    rnd = random.Random(seed)
    leaf = leaf_mat('M_Bush', leaf_file)
    cards = Cards()
    c0 = Vector((0, 0, Hh * 0.45))
    for i in range(ncards):
        az = rnd.uniform(0, 6.28)
        r = rnd.uniform(0.0, R) ** 0.7
        p = Vector((math.cos(az) * r, math.sin(az) * r, rnd.uniform(0.05, Hh * 0.8)))
        d = Vector((math.cos(az) * rnd.uniform(0.2, 1.0), math.sin(az) * rnd.uniform(0.2, 1.0), rnd.uniform(0.2, 1.2))).normalized()
        b = basis_from_dir(d, roll=rnd.uniform(0, 6.28))
        S = rnd.uniform(*card)
        cards.add(p, b, S, S * 0.9, curl=0.12, segs=2, nseg=1)
    o = cards.build(name, leaf)
    set_custom_normals(o, lambda p: (p - c0).normalized())
    for pl in o.data.polygons:
        pl.use_smooth = True
    return o


@asset
def SM_Shrub():
    o = radial_bush('SM_Shrub', 'birch_b.png', 46, 0.8, 1.2)
    print('SM_Shrub', lib.export('SM_Shrub', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_Shrub', (0, 0, 0.5), 5, res=(700, 600))


@asset
def SM_Fern():
    lib.reset_scene()
    rnd = random.Random(2)
    leaf = leaf_mat('M_Fern', 'fern.png', rough=0.7)
    cards = Cards()
    for i in range(7):
        az = i * 2 * math.pi / 7 + rnd.uniform(-0.2, 0.2)
        d = Vector((math.cos(az) * 0.9, math.sin(az) * 0.9, 0.55)).normalized()
        b = basis_from_dir(d, roll=rnd.uniform(-0.2, 0.2))
        cards.add(Vector((0, 0, 0.02)), b, rnd.uniform(0.9, 1.2), 0.75, curl=0.45, segs=4, nseg=1)
    o = cards.build('SM_Fern', leaf)
    set_custom_normals(o, lambda p: Vector((0, 0, 1)))
    for pl in o.data.polygons:
        pl.use_smooth = True
    print('SM_Fern', lib.export('SM_Fern', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_Fern', (0, 0, 0.3), 3.2, elev=30, res=(700, 600))


def tufts(name, file, n, W, H, spread, seed=3, segs=3, curl=0.15, normal=(0, 0, 1)):
    lib.reset_scene()
    rnd = random.Random(seed)
    leaf = leaf_mat('M_' + name, file, rough=0.8)
    cards = Cards()
    for i in range(n):
        az = i * math.pi / n * (2 if n > 4 else 1) + rnd.uniform(-0.15, 0.15)
        off = Vector((rnd.uniform(-spread, spread), rnd.uniform(-spread, spread), 0))
        d = Vector((math.sin(az) * rnd.uniform(0, 0.2), -math.cos(az) * rnd.uniform(0, 0.2), 1)).normalized()
        x = Vector((math.cos(az), math.sin(az), 0))
        z = x.cross(d).normalized()
        cards.add(off, (x, d, z), H * rnd.uniform(0.85, 1.1), W, curl=curl, segs=segs, nseg=1)
    o = cards.build(name, leaf)
    set_custom_normals(o, lambda p: Vector(normal))
    for pl in o.data.polygons:
        pl.use_smooth = True
    return o


@asset
def SM_GrassTuft():
    o = tufts('SM_GrassTuft', 'grass_a.png', 6, 0.9, 0.7, 0.12)
    print('SM_GrassTuft', lib.export('SM_GrassTuft', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_GrassTuft', (0, 0, 0.3), 2.2, elev=22, res=(700, 600))


@asset
def SM_GrassDry():
    o = tufts('SM_GrassDry', 'grass_dry.png', 6, 0.9, 0.6, 0.12, seed=9)
    print('SM_GrassDry', lib.export('SM_GrassDry', o, lods=False, fbx=False), 'Tris')


@asset
def SM_Reed():
    o = tufts('SM_Reed', 'reed.png', 6, 0.7, 1.9, 0.15, seed=4, segs=4, curl=0.12)
    print('SM_Reed', lib.export('SM_Reed', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_Reed', (0, 0, 0.9), 4.5, elev=15, res=(600, 800))


@asset
def SM_Seagrass_A():
    o = tufts('SM_Seagrass_A', 'seagrass_a.png', 5, 0.55, 0.9, 0.1, seed=5, segs=5, curl=0.28)
    print('SM_Seagrass_A', lib.export('SM_Seagrass_A', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_Seagrass_A', (0, 0, 0.4), 2.4, elev=15, res=(600, 700))


@asset
def SM_Seagrass_B():
    o = tufts('SM_Seagrass_B', 'seagrass_b.png', 5, 0.6, 1.4, 0.1, seed=6, segs=6, curl=0.2)
    print('SM_Seagrass_B', lib.export('SM_Seagrass_B', o, lods=False, fbx=False), 'Tris')


@asset
def SM_Kelp():
    o = tufts('SM_Kelp', 'seagrass_b.png', 4, 0.9, 3.2, 0.15, seed=8, segs=8, curl=0.12)
    print('SM_Kelp', lib.export('SM_Kelp', o, lods=False, fbx=False), 'Tris')


# ====================================================================== FELS
def cliff(name, seed, size, mat_tex, strata=False):
    lib.reset_scene()
    m = pbr('M_Cliff', tex=mat_tex, tile=1.0)
    o = prim('ico', name, m, r=size, sub=4, smooth=True)
    me = o.data
    for v in me.vertices:
        p = Vector(v.co)
        n1 = noise.fractal(p * 0.5 + Vector((seed, 0, 0)), 0.55, 2.0, 5)
        rid = 1 - abs(noise.fractal(p * 0.9 + Vector((0, seed, 0)), 0.5, 2.0, 4))
        k = 1 + n1 * 0.32 + (rid - 0.5) * 0.28
        q = Vector((p.x * k * 0.8, p.y * k * 0.7, p.z * k * 1.5))
        if strata:
            q.z += 0.12 * size * math.sin(q.z * 3.5 / size * 3)
        v.co = q
    zmin = min(v.co.z for v in me.vertices)
    cut = zmin + 0.3 * size
    for v in me.vertices:
        v.co.z = max(v.co.z, cut) - cut
    me.update()
    for pl in me.polygons:
        pl.use_smooth = True
    box_uv(o, size * 0.9)
    return o


@asset
def SM_Cliff_A():
    o = cliff('SM_Cliff_A', 4, 6.0, 'rock')
    print('SM_Cliff_A', lib.export('SM_Cliff_A', o, lods=False, fbx=True), 'Tris')
    render_preview('SM_Cliff_A', (0, 0, 3), 20, elev=12, res=(800, 800))


@asset
def SM_Cliff_B():
    o = cliff('SM_Cliff_B', 9, 4.0, 'rock_dark')
    print('SM_Cliff_B', lib.export('SM_Cliff_B', o, lods=False, fbx=False), 'Tris')


if __name__ == '__main__':
    names = sys.argv[1:] or list(ASSETS)
    for n in names:
        try:
            ASSETS[n]()
        except Exception:
            import traceback
            traceback.print_exc()
            print('FEHLER', n)
