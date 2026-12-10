"""Stilisierte „Fluff“-Bäume und Büsche: Stamm + Äste als Mesh, Kronen als Blob-Liste (glTF-Extras).
Das Spiel erzeugt daraus kamerazugewandte Blätterbüschel (Billboard-Cards mit Kugel-Normalen) –
der typische weiche Cozy-Look (vgl. Ghibli/Animal Crossing), extrem günstig zu rendern.

Aufruf: python gen_stylized.py"""
import json
import math
import os
import random
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from lib import pbr, join
from gen_props import tube

TYPES = {}


def reg(fn):
    TYPES[fn.__name__] = fn
    return fn


def trunk_curve(H, lean, seed, n=10):
    rnd = random.Random(seed)
    ph = rnd.uniform(0, 6.28)
    return [Vector((lean[0] * (i / n) ** 1.6 + 0.12 * math.sin(i * 0.9 + ph) * (i / n),
                    lean[1] * (i / n) ** 1.6 + 0.12 * math.cos(i * 0.7 + ph) * (i / n), H * i / n)) for i in range(n + 1)]


def build(name, H, r0, blobs, lean=(0.0, 0.0), seed=1, branches=True, sides=8):
    lib.reset_scene()
    bark = pbr('M_FluffBark', albedo_file='fluff_bark_albedo.png', rough=0.85, tile=1.0)
    objs = []
    if H > 0:
        pts = trunk_curve(H, lean, seed)
        n = len(pts) - 1
        rad = [r0 * (1 - 0.55 * (i / n)) * (1 + 0.9 * math.exp(-(i / n) * H * 2.2)) for i in range(n + 1)]
        objs.append(tube('Trunk', pts, rad, sides, bark, uvscale=0.5))
        if branches:
            top = pts[-1]
            for (bx, by, bz, br, sy) in blobs:
                c = Vector((bx, by, bz))
                if (c - top).length < 0.5:
                    continue
                k = 0.55 + 0.25 * random.Random(int(bx * 100 + by * 7)).random()
                start = pts[int(n * k)]
                end = start + (c - start) * 0.75
                mid = (start + end) / 2 + Vector((0, 0, 0.3))
                bp = [start + (mid - start) * t * 2 if t < 0.5 else mid + (end - mid) * (t - 0.5) * 2 for t in [i / 5 for i in range(6)]]
                rb = rad[int(n * k)] * 0.55
                objs.append(tube('Branch', bp, [rb * (1 - 0.6 * i / 5) for i in range(6)], 6, bark, uvscale=0.5))
    else:
        # Busch: winziger Stummel, damit das GLB eine Geometrie hat
        objs.append(tube('Stub', [Vector((0, 0, 0)), Vector((0, 0, 0.2))], [0.05, 0.03], 5, bark, uvscale=0.5))
    o = join(objs, name) if len(objs) > 1 else objs[0]
    o.name = name
    for p in o.data.polygons:
        p.use_smooth = True
    # Blobs in glTF-Koordinaten (Y-up: x, z, -y)
    o['blobs'] = json.dumps([[round(b[0], 3), round(b[2], 3), round(-b[1], 3), round(b[3], 3), round(b[4], 3)] for b in blobs])
    o['crown'] = json.dumps([round(sum(b[0] for b in blobs) / len(blobs), 3), round(sum(b[2] for b in blobs) / len(blobs), 3), round(-sum(b[1] for b in blobs) / len(blobs), 3)])
    lib.select_only(o)
    path = os.path.join(lib.OUT, f'{name}.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_extras=True,
                              export_materials='EXPORT', export_image_format='AUTO', export_normals=True, export_tangents=False)
    bpy.ops.export_scene.fbx(filepath=os.path.join(lib.OUT_FBX, f'{name}.fbx'), use_selection=True, apply_scale_options='FBX_SCALE_ALL',
                             axis_forward='-Z', axis_up='Y', path_mode='COPY', embed_textures=True, use_custom_props=True)
    print(name, lib.tris(o), 'Tris,', len(blobs), 'Blobs')


@reg
def SM_Fluff_Oak_A():
    build('SM_Fluff_Oak_A', 3.6, 0.3, [
        (0.0, 0.0, 5.6, 2.5, 0.85), (1.8, 0.5, 4.9, 1.8, 0.85), (-1.7, -0.4, 5.0, 1.9, 0.85),
        (0.3, 1.6, 5.4, 1.7, 0.85), (-0.4, -1.5, 5.6, 1.7, 0.85), (-0.2, 0.2, 7.0, 1.7, 0.85)], lean=(0.3, 0.1), seed=2)


@reg
def SM_Fluff_Oak_B():
    build('SM_Fluff_Oak_B', 4.2, 0.34, [
        (0.6, 0.0, 6.4, 2.8, 0.8), (2.3, 0.4, 5.6, 2.0, 0.8), (-1.6, 0.6, 5.9, 2.1, 0.8),
        (0.8, -1.9, 6.0, 1.9, 0.8), (-0.6, -1.2, 7.6, 1.8, 0.8), (1.4, 1.5, 7.2, 1.7, 0.8), (0.2, 0.3, 8.4, 1.5, 0.8)], lean=(0.7, -0.2), seed=5)


@reg
def SM_Fluff_Round():
    build('SM_Fluff_Round', 3.0, 0.22, [
        (0.0, 0.0, 4.4, 1.7, 1.0), (0.1, 0.1, 5.9, 1.6, 1.0), (-0.1, 0.0, 7.2, 1.25, 1.0), (0.4, -0.3, 5.0, 1.3, 1.0), (-0.5, 0.4, 5.2, 1.2, 1.0)],
          lean=(0.1, 0.1), seed=8, branches=False)


def pine_blobs(H, tiers, rmax, seed):
    rnd = random.Random(seed)
    out = []
    for i in range(tiers):
        t = i / (tiers - 1)
        z = H * (0.22 + 0.74 * t)
        r = rmax * (1 - 0.82 * t) + 0.25
        out.append((rnd.uniform(-0.08, 0.08), rnd.uniform(-0.08, 0.08), z, r, 0.55))
    return out


@reg
def SM_Fluff_Pine_A():
    build('SM_Fluff_Pine_A', 9.5, 0.26, pine_blobs(9.5, 7, 2.5, 1), lean=(0.05, 0.0), seed=11, branches=False)


@reg
def SM_Fluff_Pine_B():
    build('SM_Fluff_Pine_B', 12.0, 0.3, pine_blobs(12.0, 8, 2.8, 2), lean=(-0.1, 0.08), seed=13, branches=False)


@reg
def SM_Fluff_Bush_A():
    build('SM_Fluff_Bush_A', 0, 0, [(0, 0, 0.55, 0.75, 0.8), (0.6, 0.2, 0.45, 0.55, 0.8), (-0.5, -0.2, 0.45, 0.6, 0.8)], seed=21)


@reg
def SM_Fluff_Bush_B():
    build('SM_Fluff_Bush_B', 0, 0, [(0, 0, 0.75, 1.0, 0.85), (0.8, 0.4, 0.6, 0.7, 0.85), (-0.7, 0.3, 0.55, 0.65, 0.85), (0.1, -0.7, 0.55, 0.6, 0.85)], seed=22)


if __name__ == '__main__':
    for n in (sys.argv[1:] or list(TYPES)):
        TYPES[n]()
