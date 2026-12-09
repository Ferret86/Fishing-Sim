"""Angler-Figur (stilisiert, gemütlich): getrennte Körperteile mit Pivots an den Gelenken, damit das Spiel sie animieren kann
(Armen/Beine/Torso/Kopf als eigene Nodes). Aufruf: python gen_character.py"""
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
from lib import prim, pbr, bevel, apply_modifiers, smart_uv, box_uv, cyl_uv, join, select_only


def set_pivot(o, p):
    bpy.context.scene.cursor.location = p
    select_only(o)
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')


def ell(name, mat, c, s, sub=3):
    sub = 3 if name in ('t0', 'h0') else min(sub, 2)
    o = prim('ico', name, mat, loc=c, r=0.5, sub=sub, scale=s)
    smart_uv(o)
    return o


def build():
    lib.reset_scene()
    shirt = pbr('M_Shirt', color=(1, 1, 1, 1), normal_file='cloth_red_normal.png', rough=0.78, sheen=0.4, tile=3.0)
    vest = pbr('M_Vest', tex='cloth_khaki', tile=3.0, color=(0.95, 0.9, 0.8, 1))
    pants = pbr('M_Pants', tex='cloth_denim', tile=3.0)
    skin = pbr('M_Skin', tex='skin', rough=0.55, tile=1.0, spec=0.4)
    hat = pbr('M_Hat', tex='straw', tile=3.0, color=(1, 1, 1, 1))
    boot = pbr('M_Boot', tex='rubber', color=(0.12, 0.10, 0.08, 1), rough=0.5, tile=2.0)
    leather = pbr('M_Belt', tex='leather', tile=2.0)
    brass = pbr('M_Brass', tex='metal_brass', metal=1.0, rough=0.3)
    dark = pbr('M_Dark', color=(0.02, 0.02, 0.025, 1), rough=0.25, coat=0.8)
    white = pbr('M_White', color=(1, 1, 1, 1), rough=0.2)
    band = pbr('M_HatBand', color=(0.62, 0.12, 0.08, 1), rough=0.7)
    hair = pbr('M_Hair', color=(0.2, 0.12, 0.07, 1), rough=0.6, sheen=0.5)
    cheek = pbr('M_Cheek', color=(0.95, 0.5, 0.45, 1), rough=0.6)

    objs = []
    # ---------------- Torso (Pivot Hüfte -> Taille) ----------------
    torso = [ell('t0', shirt, (0, 0, 1.12), (0.56, 0.42, 0.78), 3)]
    # Weste
    vs = ell('Vest', vest, (0, -0.012, 1.06), (0.585, 0.44, 0.6), 3)
    # Weste nur Vorderseite/Seiten sichtbar halten: Hinterer Ausschnitt weglassen -> einfach etwas kleiner im Rücken
    torso.append(vs)
    for sx in (-1, 1):
        torso.append(prim('cube', 'Pocket', vest, loc=(0.14 * sx, -0.215, 1.0), scale=(0.15, 0.04, 0.13)))
        bevel(torso[-1], 0.012, 2); apply_modifiers(torso[-1]); smart_uv(torso[-1])
        torso.append(prim('cube', 'Strap', vest, loc=(0.12 * sx, -0.19, 1.28), rot=(0, 0, -8 * sx), scale=(0.05, 0.05, 0.3)))
    torso.append(prim('torus', 'Belt', leather, loc=(0, 0, 0.91), R=0.255, r=0.028, ms=40, mn=8, scale=(1.0, 0.78, 1.0)))
    torso.append(prim('cube', 'Buckle', brass, loc=(0, -0.205, 0.91), scale=(0.06, 0.02, 0.05)))
    torso.append(prim('torus', 'Collar', shirt, loc=(0, 0, 1.46), R=0.1, r=0.035, ms=24, mn=8))
    for t in torso:
        smart_uv(t) if not t.data.uv_layers else None
    T = join(torso, 'Torso')
    objs.append(T)
    set_pivot(T, (0, 0, 0.9))

    # ---------------- Kopf (Pivot Hals) ----------------
    head = [ell('h0', skin, (0, 0, 1.72), (0.46, 0.44, 0.5), 3)]
    head.append(ell('Nose', skin, (0, -0.215, 1.7), (0.07, 0.07, 0.07), 3))
    for sx in (-1, 1):
        head.append(ell('Ear', skin, (0.225 * sx, 0.0, 1.72), (0.05, 0.07, 0.1), 2))
        head.append(ell('Eye', dark, (0.085 * sx, -0.2, 1.75), (0.07, 0.04, 0.085), 3))
        head.append(ell('Glint', white, (0.095 * sx, -0.232, 1.772), (0.022, 0.014, 0.022), 2))
        head.append(ell('Cheek', cheek, (0.14 * sx, -0.185, 1.67), (0.07, 0.03, 0.045), 2))
        b = prim('cube', 'Brow', hair, loc=(0.085 * sx, -0.2, 1.815), rot=(0, 0, 8 * sx), scale=(0.085, 0.022, 0.02))
        bevel(b, 0.006, 2); apply_modifiers(b); smart_uv(b); head.append(b)
    sm = prim('torus', 'Smile', dark, loc=(0, -0.2, 1.665), R=0.05, r=0.008, ms=24, mn=6, rot=(90, 0, 0), scale=(1, 1, 0.6))
    head.append(sm)
    hairb = ell('Hair', hair, (0, 0.04, 1.77), (0.5, 0.46, 0.45), 3)
    head.append(hairb)
    # Hut
    brim = prim('cyl', 'Brim', hat, loc=(0, 0, 1.86), r=0.42, depth=0.025, verts=48)
    brim.scale = (1, 1, 1)
    crown = prim('cyl', 'Crown', hat, loc=(0, 0, 1.96), r=0.205, depth=0.2, verts=36)
    top = ell('Top', hat, (0, 0, 2.05), (0.43, 0.43, 0.14), 3)
    hb = prim('torus', 'HatBand', band, loc=(0, 0, 1.91), R=0.215, r=0.022, ms=36, mn=8)
    for p in (brim, crown):
        bevel(p, 0.01, 2); apply_modifiers(p); smart_uv(p)
    # Krempe leicht gewellt
    for v in brim.data.vertices:
        r = math.hypot(v.co.x, v.co.y)
        v.co.z += 0.03 * (r / 0.42) ** 3 * (1 if v.co.y < 0 else -0.6) + 0.012 * math.sin(math.atan2(v.co.y, v.co.x) * 3) * (r / 0.42)
    head += [brim, crown, top, hb]
    for h in head:
        smart_uv(h) if not h.data.uv_layers else None
    H = join(head, 'Head')
    objs.append(H)
    set_pivot(H, (0, 0, 1.5))

    # ---------------- Arme (Pivot Schulter) ----------------
    arms = []
    for nm, sx in (('ArmL', 1), ('ArmR', -1)):
        parts = []
        parts.append(prim('cyl', 'Sleeve', shirt, loc=(0.33 * sx, 0, 1.2), r=0.085, depth=0.3, verts=24))
        parts.append(ell('Shoulder', shirt, (0.33 * sx, 0, 1.36), (0.2, 0.2, 0.2), 3))
        parts.append(prim('torus', 'Cuff', shirt, loc=(0.33 * sx, 0, 1.065), R=0.088, r=0.022, ms=24, mn=8))
        parts.append(prim('cyl', 'Fore', skin, loc=(0.33 * sx, 0, 0.95), r=0.065, depth=0.18, verts=20))
        parts.append(ell('Hand', skin, (0.33 * sx, 0, 0.84), (0.14, 0.12, 0.15), 3))
        parts.append(ell('Thumb', skin, (0.33 * sx - 0.045 * sx, -0.05, 0.85), (0.05, 0.05, 0.08), 2))
        for p in parts:
            smart_uv(p) if not p.data.uv_layers else None
        A = join(parts, nm)
        objs.append(A)
        set_pivot(A, (0.33 * sx, 0, 1.38))

    # ---------------- Beine (Pivot Hüfte) ----------------
    for nm, sx in (('LegL', 1), ('LegR', -1)):
        parts = []
        parts.append(prim('cyl', 'Leg', pants, loc=(0.12 * sx, 0, 0.5), r=0.105, depth=0.62, verts=24))
        parts.append(ell('Hip', pants, (0.12 * sx, 0, 0.82), (0.23, 0.23, 0.2), 3))
        parts.append(prim('torus', 'Hem', pants, loc=(0.12 * sx, 0, 0.19), R=0.108, r=0.024, ms=24, mn=8))
        b = ell('Boot', boot, (0.12 * sx, -0.045, 0.1), (0.2, 0.36, 0.24), 3)
        parts.append(b)
        parts.append(prim('cube', 'Sole', boot, loc=(0.12 * sx, -0.05, 0.015), scale=(0.17, 0.3, 0.025)))
        parts.append(prim('cyl', 'BootTop', boot, loc=(0.12 * sx, 0.0, 0.2), r=0.115, depth=0.12, verts=24))
        for p in parts:
            smart_uv(p) if not p.data.uv_layers else None
        L = join(parts, nm)
        objs.append(L)
        set_pivot(L, (0.12 * sx, 0, 0.82))
    return objs


def main():
    objs = build()
    tri = lib.export('SM_Angler', objs, lods=False, fbx=True)
    print('SM_Angler', sum(len(o.data.polygons) for o in objs), 'Polys')
    # Vorschau
    os.makedirs(os.path.join(lib.ROOT, 'previews'), exist_ok=True)
    lib.lights_and_camera(target=(0, 0, 1.05), dist=5.2, elev=8, azim=-28)
    gp = prim('plane', 'Ground', pbr('M_Ground', tex='sand', tile=1), size=30)
    box_uv(gp, 2.0)
    lib.render(os.path.join(lib.ROOT, 'previews', 'SM_Angler.png'), res=(700, 900), samples=48)


if __name__ == '__main__':
    main()
