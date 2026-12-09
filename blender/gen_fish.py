"""Parametrischer Fisch-Generator: gelofteter Körper (Subdivision), Flossen mit Strahlen, Augen,
prozedurale Schuppen-/Muster-Texturen mit Normal- und Roughness-Map. 13 Arten.

Aufruf (Blender als Python-Modul):  python gen_fish.py [art ...]
"""
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw
import bpy
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lib
import textures as T

H = lambda s: tuple(int(s[i:i + 2], 16) / 255 for i in (1, 3, 5))

SPECIES = {
    'sardine': dict(name='Sardine', L=0.16, h=0.13, w=0.085, hp=0.30, pd=0.09, sc=70, back=(0.10, 0.27, 0.40), mid=(0.55, 0.66, 0.72), belly=(0.92, 0.94, 0.96), pattern='sardine',
                    fin=(0.7, 0.72, 0.74), dorsal=[(0.42, 0.56, 0.11)], anal=(0.70, 0.80, 0.06), pect=(0.25, 0.07), pelv=(0.52, 0.05), tail=(0.20, 0.55, 1.7), eye=0.035),
    'perch': dict(name='Barsch', L=0.28, h=0.22, w=0.1, hp=0.34, pd=0.10, sc=60, back=(0.20, 0.27, 0.10), mid=(0.45, 0.50, 0.18), belly=(0.92, 0.88, 0.62), pattern='stripes',
                  fin=(0.82, 0.28, 0.12), dorsal=[(0.30, 0.50, 0.14), (0.55, 0.72, 0.10)], anal=(0.68, 0.80, 0.08), pect=(0.30, 0.10), pelv=(0.40, 0.11), tail=(0.18, 0.2, 1.5), eye=0.035),
    'bream': dict(name='Brassen', L=0.40, h=0.23, w=0.08, hp=0.36, pd=0.09, sc=55, back=(0.27, 0.25, 0.17), mid=(0.62, 0.55, 0.38), belly=(0.86, 0.80, 0.62), pattern='plain',
                  fin=(0.38, 0.34, 0.28), dorsal=[(0.38, 0.62, 0.11)], anal=(0.60, 0.88, 0.10), pect=(0.28, 0.12), pelv=(0.42, 0.09), tail=(0.20, 0.5, 1.6), eye=0.03),
    'mackerel': dict(name='Makrele', L=0.38, h=0.10, w=0.085, hp=0.34, pd=0.035, sc=90, back=(0.08, 0.33, 0.38), mid=(0.50, 0.66, 0.66), belly=(0.93, 0.95, 0.90), pattern='mackerel',
                     fin=(0.15, 0.30, 0.38), dorsal=[(0.30, 0.40, 0.07), (0.54, 0.60, 0.045)], anal=(0.62, 0.68, 0.04), pect=(0.26, 0.08), pelv=(0.34, 0.04), tail=(0.18, 0.8, 1.8), eye=0.03),
    'trout': dict(name='Forelle', L=0.45, h=0.13, w=0.08, hp=0.38, pd=0.07, sc=100, back=(0.26, 0.33, 0.20), mid=(0.72, 0.62, 0.58), belly=(0.94, 0.91, 0.85), pattern='rainbow',
                  fin=(0.55, 0.45, 0.35), dorsal=[(0.42, 0.55, 0.10)], anal=(0.66, 0.76, 0.07), pect=(0.27, 0.09), pelv=(0.46, 0.07), tail=(0.17, 0.15, 1.5), eye=0.028),
    'bream2': dict(name='Goldbrasse', L=0.40, h=0.17, w=0.085, hp=0.38, pd=0.08, sc=70, back=(0.50, 0.42, 0.22), mid=(0.76, 0.64, 0.32), belly=(0.95, 0.88, 0.70), pattern='goldband',
                   fin=(0.45, 0.40, 0.30), dorsal=[(0.32, 0.72, 0.09)], anal=(0.66, 0.84, 0.07), pect=(0.30, 0.13), pelv=(0.42, 0.08), tail=(0.20, 0.5, 1.6), eye=0.03),
    'seabass': dict(name='Wolfsbarsch', L=0.60, h=0.15, w=0.09, hp=0.38, pd=0.07, sc=100, back=(0.27, 0.31, 0.35), mid=(0.62, 0.66, 0.68), belly=(0.93, 0.94, 0.93), pattern='spots',
                    fin=(0.32, 0.36, 0.40), dorsal=[(0.32, 0.48, 0.09), (0.54, 0.68, 0.08)], anal=(0.66, 0.76, 0.06), pect=(0.28, 0.09), pelv=(0.40, 0.07), tail=(0.18, 0.35, 1.6), eye=0.028),
    'puffer': dict(name='Kugelfisch', L=0.25, h=0.40, w=0.40, hp=0.48, pd=0.18, sc=40, back=(0.55, 0.44, 0.14), mid=(0.80, 0.68, 0.30), belly=(0.96, 0.94, 0.80), pattern='puffer',
                   fin=(0.75, 0.62, 0.30), dorsal=[(0.72, 0.84, 0.12)], anal=(0.72, 0.84, 0.10), pect=(0.40, 0.14), pelv=None, tail=(0.14, 0.0, 1.0), eye=0.075, round=True),
    'tuna': dict(name='Thunfisch', L=1.8, h=0.13, w=0.11, hp=0.36, pd=0.035, sc=150, back=(0.05, 0.12, 0.27), mid=(0.50, 0.60, 0.72), belly=(0.92, 0.94, 0.95), pattern='tuna',
                 fin=(0.10, 0.18, 0.32), dorsal=[(0.30, 0.40, 0.10), (0.52, 0.58, 0.07)], anal=(0.56, 0.62, 0.05), pect=(0.27, 0.13), pelv=(0.33, 0.06), tail=(0.17, 0.95, 1.9), eye=0.022),
    'swordfish': dict(name='Schwertfisch', L=2.8, h=0.11, w=0.09, hp=0.38, pd=0.04, sc=0, back=(0.08, 0.12, 0.23), mid=(0.33, 0.40, 0.52), belly=(0.85, 0.88, 0.90), pattern='plain',
                      fin=(0.12, 0.16, 0.26), dorsal=[(0.30, 0.52, 0.11)], anal=(0.62, 0.68, 0.05), pect=(0.30, 0.10), pelv=None, tail=(0.15, 0.95, 2.0), eye=0.02, bill=0.35),
    'hammer': dict(name='Hammerhai', L=3.2, h=0.10, w=0.09, hp=0.38, pd=0.05, sc=0, back=(0.39, 0.40, 0.41), mid=(0.62, 0.63, 0.63), belly=(0.95, 0.95, 0.94), pattern='shark',
                   fin=(0.33, 0.34, 0.35), dorsal=[(0.32, 0.43, 0.20), (0.62, 0.66, 0.05)], anal=(0.62, 0.68, 0.05), pect=(0.30, 0.20), pelv=(0.5, 0.06), tail=(0.24, 0.6, 1.7), eye=0.012, hammer=0.14, hetero=0.8),
    'koi': dict(name='Koi', L=0.60, h=0.14, w=0.10, hp=0.38, pd=0.09, sc=60, back=(0.95, 0.62, 0.10), mid=(0.98, 0.78, 0.25), belly=(1.0, 0.92, 0.6), pattern='koi',
                fin=(1.0, 0.8, 0.3), dorsal=[(0.38, 0.64, 0.10)], anal=(0.66, 0.78, 0.07), pect=(0.28, 0.10), pelv=(0.46, 0.08), tail=(0.24, 0.3, 1.7), eye=0.025, barbels=True),
    'opah': dict(name='Mondfisch', L=1.2, h=0.50, w=0.11, hp=0.42, pd=0.12, sc=0, back=(0.55, 0.14, 0.17), mid=(0.72, 0.22, 0.25), belly=(0.45, 0.52, 0.72), pattern='opah',
                 fin=(0.85, 0.12, 0.12), dorsal=[(0.30, 0.62, 0.16)], anal=(0.52, 0.76, 0.10), pect=(0.40, 0.26), pelv=(0.55, 0.18), tail=(0.16, 0.45, 1.5), eye=0.03),
}


# ---------------------------------------------------------------- Geometrie
def envelope(sp, t):
    hp, pd = sp['hp'], sp['pd']
    if t < hp:
        return math.sin(math.pi / 2 * t / hp) ** (0.55 if sp.get('round') else 0.62)
    s = (t - hp) / (1 - hp)
    return pd + (1 - pd) * (0.5 + 0.5 * math.cos(math.pi * s ** (1.35 if not sp.get('round') else 1.5)))


def section(sp, t, theta):
    """Punkt auf der Körperoberfläche. t: 0 = Kopf, 1 = Schwanzstiel; theta: 0 = oben, +90° = +X-Seite."""
    L = sp['L']
    e = envelope(sp, t)
    hh = sp['h'] * L * e
    ww = sp['w'] * L * e
    # Hammerkopf: breite flache Platte vorn
    if sp.get('hammer'):
        k = max(0.0, 1 - ((t - 0.045) / 0.06) ** 2)
        ww = max(ww, sp['hammer'] * L * k)
        if t < 0.1:
            hh *= 0.75
    # Kiemendeckel-Rille
    gt = sp['hp'] * 0.62
    groove = 1 - 0.035 * math.exp(-((t - gt) / 0.012) ** 2)
    hh *= groove
    ww *= groove
    c, s = math.cos(theta), math.sin(theta)
    top = 1.04 if not sp.get('round') else 1.0
    bot = 0.96 if not sp.get('round') else 1.0
    rz = hh * (top if c > 0 else bot)
    # Unterkiefer etwas flacher
    if t < 0.1 and c < 0:
        rz *= 0.7
    x = ww * math.copysign(abs(s) ** 0.88, s)
    y = -L / 2 + t * L
    z = rz * c
    return Vector((x, y, z))


def build_body(sp, N=56, M=28):
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    rings = []
    for i in range(N + 1):
        t = 0.004 + (1 - 0.004) * 0.5 * (1 - math.cos(math.pi * i / N))
        rings.append((t, [bm.verts.new(section(sp, t, 2 * math.pi * j / M)) for j in range(M)]))
    for i in range(N):
        t0, r0 = rings[i]
        t1, r1 = rings[i + 1]
        for j in range(M):
            f = bm.faces.new([r0[j], r0[(j + 1) % M], r1[(j + 1) % M], r1[j]])
            uvs = [(t0, j / M), (t0, (j + 1) / M), (t1, (j + 1) / M), (t1, j / M)]
            for lo, uv in zip(f.loops, uvs):
                lo[uvl].uv = uv
    for idx, (t, r) in ((0, rings[0]), (1, rings[-1])):
        f = bm.faces.new(list(r) if idx == 1 else list(reversed(r)))
        for lo in f.loops:
            lo[uvl].uv = (t, 0.0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def fin_height(style, s):
    if style == 'tri':       # Rückenflosse mit langer Vorderkante
        return (0.22 + 0.78 * (1 - s) ** 0.75) * smooth(0, 0.1, s) + 0.02
    if style == 'sail':
        return (0.4 + 0.6 * math.sin(math.pi * min(1, s * 0.9 + 0.1))) * smooth(0, 0.08, s)
    if style == 'soft':
        return math.sin(math.pi * (0.05 + 0.9 * s)) ** 0.7
    if style == 'sickle':
        return (1 - s) ** 1.2 * smooth(0, 0.08, s) + 0.02
    return 1.0


def make_fin(name, base, D, heights, sweep=0.5, flare=0.0, curl=0.0, R=7, mat=None, center_z=0.0):
    K = len(base) - 1
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new('UVMap')
    back = Vector((0, 1, 0))
    g = []
    for k in range(K + 1):
        row = []
        for r in range(R + 1):
            q = r / R
            p = base[k] + D * heights[k] * q + back * sweep * heights[k] * q * q
            if flare:
                p.z = center_z + (p.z - center_z) * (1 + flare * q)
            if curl:
                p.x += curl * heights[k] * q * q
            row.append(bm.verts.new(p))
        g.append(row)
    for k in range(K):
        for r in range(R):
            f = bm.faces.new([g[k][r], g[k + 1][r], g[k + 1][r + 1], g[k][r + 1]])
            for lo, uv in zip(f.loops, [(k / K, r / R), ((k + 1) / K, r / R), ((k + 1) / K, (r + 1) / R), (k / K, (r + 1) / R)]):
                lo[uvl].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = lib.from_bmesh(name, bm, mat)
    return o


def median_fin(sp, name, t0, t1, hfrac, top, style, mat, K=14, sweep=0.55, flare=0.0):
    L = sp['L']
    base = []
    hs = []
    for k in range(K + 1):
        s = k / K
        t = t0 + (t1 - t0) * s
        p = section(sp, t, 0.0 if top else math.pi)
        p.z += (-0.12 if top else 0.12) * sp['h'] * L * envelope(sp, t)   # leicht im Körper versenkt
        base.append(p)
        hs.append(hfrac * L * fin_height(style, s))
    D = Vector((0, 0, 1 if top else -1))
    return make_fin(name, base, D, hs, sweep=sweep * hfrac * L / max(hfrac * L, 1e-4) * 0.8, mat=mat)


def paired_fin(sp, name, t, size, side, mat, down=False):
    L = sp['L']
    th0, th1 = (math.radians(118), math.radians(132)) if not down else (math.radians(150), math.radians(165))
    base = []
    K = 8
    for k in range(K + 1):
        tt = t + 0.035 * k / K * (1 if not down else 1.3)
        p = section(sp, tt, (th0 + (th1 - th0) * k / K) * side)
        p.x *= 0.95
        base.append(p)
    D = Vector((side * 0.55, 0.0, -0.5 if not down else -0.8)).normalized()
    hs = [size * L * (0.35 + 0.65 * math.sin(math.pi * (0.1 + 0.8 * k / K))) for k in range(K + 1)]
    return make_fin(name, base, D, hs, sweep=size * L * 0.9, curl=side * 0.15, R=6, mat=mat)


def make_tail(sp, mat):
    L = sp['L']
    ln, fork, spread = sp['tail']
    tip = section(sp, 1.0, 0.0).y
    ph = sp['pd'] * sp['h'] * L * 1.2 + 0.004
    target = sp['h'] * L * 0.75 * (spread / 1.7) + 0.01
    spread = max(1.0, target / ph)
    K = 14
    base, hs = [], []
    for k in range(K + 1):
        s = k / K
        base.append(Vector((0, tip - 0.003, ph * (2 * s - 1))))
        shape = (1 - fork) + fork * abs(2 * s - 1) ** 1.3
        if sp.get('hetero'):
            shape *= 1 + sp['hetero'] * (s ** 1.5)
        hs.append(ln * L * max(shape, 0.12))
    return make_fin('Tail', base, Vector((0, 1, 0)), hs, sweep=0.0, flare=spread - 1.0, R=10, mat=mat, center_z=0.0)


def make_eye(sp, side, mat, t_eye=None):
    L = sp['L']
    t = t_eye or sp['hp'] * 0.42
    if sp.get('hammer'):
        pos = Vector((side * sp['hammer'] * L * 0.97, -L / 2 + 0.05 * L + 0.006 * L, 0.0))
        d = Vector((side * 0.95, -0.2, 0.1)).normalized()
    else:
        p = section(sp, t, math.radians(72) * side)
        d = Vector((side * 0.9, -0.2, 0.35)).normalized()
        pos = p + d * (-0.15 * sp['eye'] * L)
    r = sp['eye'] * L
    o = lib.prim('sphere', f'Eye_{"R" if side > 0 else "L"}', mat, loc=(0, 0, 0), r=r, seg=24, rings=14)
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.location = pos
    bpy.context.view_layer.update()
    lib.select_only(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return o


# ---------------------------------------------------------------- Texturen
def _stretch(a, shape):
    """kachelbares Rauschen (n x n) auf (h, w) bringen."""
    h, w = shape
    n = a.shape[0]
    return a[:: n // h, :: n // w][:h, :w]


def fish_textures(key, sp, size=(1024, 512)):
    W, Hh = size
    n = 1024
    nz1 = _stretch(T.fbm(n, hash(key) % 1000, 5, 1.4), (Hh, W))
    nz2 = _stretch(T.fbm(n, hash(key) % 1000 + 40, 4, 1.8), (Hh, W))
    nz3 = _stretch(T.fnoise(n, 1.2, hash(key) % 1000 + 80), (Hh, W))
    u = np.linspace(0, 1, W, endpoint=False)[None, :] * np.ones((Hh, 1))
    v = np.linspace(0, 1, Hh, endpoint=False)[:, None] * np.ones((1, W))
    w = np.minimum(v, 1 - v) * 2          # 0 = Rücken, 1 = Bauch
    back, mid, belly = (np.array(sp[k]) for k in ('back', 'mid', 'belly'))
    hp = sp['hp']

    def mix3(w_):
        a = smooth_np(0.10, 0.42, w_)[..., None]
        b = smooth_np(0.52, 0.80, w_)[..., None]
        return (back * (1 - a) + mid * a) * (1 - b) + belly * b
    col = mix3(w + 0.08 * (nz1 - 0.5))
    pat = sp['pattern']
    spots = np.zeros_like(w)
    if pat == 'stripes':
        bars = (np.sin((u - 0.1) * 6.2 * 2 * np.pi + nz2 * 2.0) > 0.35).astype(float)
        m = bars * smooth_np(0.62, 0.15, w) * smooth_np(hp * 0.8, hp * 1.05, u)
        col = col * (1 - 0.6 * m[..., None])
    elif pat == 'mackerel':
        wav = np.sin((u * 46 + 4 * np.sin(u * 9 + w * 6) + nz2 * 3) * np.pi)
        m = smooth_np(0.7, 0.95, wav) * smooth_np(0.38, 0.05, w) * smooth_np(hp * 0.7, hp * 1.1, u)
        col = col * (1 - 0.7 * m[..., None]) + np.array([0.02, 0.1, 0.12]) * m[..., None] * 0.5
    elif pat == 'sardine':
        for k in range(6):
            cy = 0.36 + 0.0 * k
            cx = 0.35 + k * 0.07
            d = np.sqrt(((u - cx) / 0.018) ** 2 + ((w - cy) / 0.035) ** 2)
            spots += smooth_np(1.0, 0.5, d)
        col = col * (1 - 0.7 * np.clip(spots, 0, 1)[..., None])
        col = col + np.array([0.15, 0.1, 0.0]) * smooth_np(0.3, 0.1, w)[..., None] * 0.2
    elif pat in ('spots', 'rainbow', 'puffer', 'opah'):
        sz = {'spots': 0.8, 'rainbow': 2.2, 'puffer': 1.3, 'opah': 1.6}[pat]
        cell = _stretch(T.fnoise(n, 0.0, hash(key) % 1000 + 9), (Hh, W))
        sp_n = _stretch(T.fbm(n, hash(key) % 1000 + 3, 2, 0.2), (Hh, W))
        thr = {'spots': 0.88, 'rainbow': 0.8, 'puffer': 0.78, 'opah': 0.82}[pat]
        nn = T.fnoise(n, -0.3, hash(key) % 1000 + 19)
        nn = _stretch(nn, (Hh, W))
        sm = (nn > thr).astype(float)
        if pat == 'spots':
            sm *= smooth_np(0.5, 0.2, w) * smooth_np(hp, hp + 0.15, u)
            col = col * (1 - 0.55 * sm[..., None])
        elif pat == 'rainbow':
            band = np.exp(-((w - 0.42) / 0.07) ** 2) * smooth_np(hp * 0.8, hp * 1.2, u)
            col = col * (1 - band[..., None] * 0.5) + np.array([0.85, 0.3, 0.35]) * band[..., None] * 0.5
            sm *= smooth_np(0.55, 0.2, w) * smooth_np(hp * 0.7, hp, u)
            col = col * (1 - 0.7 * sm[..., None])
        elif pat == 'puffer':
            bars = (np.sin(u * 14 * 2 * np.pi + nz2 * 3) > 0.2) * smooth_np(0.7, 0.2, w)
            col = col * (1 - 0.55 * np.clip(bars + sm, 0, 1)[..., None])
        else:
            sm = (nn > 0.76).astype(float)
            col = col * (1 - sm[..., None]) + np.array([0.95, 0.93, 0.9]) * sm[..., None]
    elif pat == 'tuna':
        col = col + np.array([0.4, 0.4, 0.1]) * (np.exp(-((w - 0.45) / 0.03) ** 2) * 0.35)[..., None]
        st = (np.sin(u * 60 * 2 * np.pi) > 0.8) * smooth_np(0.7, 0.9, w) * 0.15
        col = col * (1 - st[..., None])
    elif pat == 'shark':
        sharp = smooth_np(0.50, 0.56, w + 0.03 * (nz1 - 0.5))[..., None]
        col = back * (1 - sharp) + belly * sharp
        col = col * (0.9 + 0.2 * nz2[..., None])
    elif pat == 'goldband':
        arc = np.exp(-((u - hp * 0.7) / 0.02) ** 2) * smooth_np(0.28, 0.0, w)
        col = col * (1 - arc[..., None]) + np.array([1.0, 0.8, 0.2]) * arc[..., None]
        for k in range(8):
            cx = 0.36 + k * 0.07
            d = np.sqrt(((u - cx) / 0.02) ** 2 + ((w - 0.3) / 0.05) ** 2)
            col = col * (1 - 0.3 * smooth_np(1, 0.5, d)[..., None])
    elif pat == 'koi':
        patches = _stretch(T.fnoise(n, 2.2, hash(key) % 1000 + 5), (Hh, W))
        red = smooth_np(0.60, 0.66, patches)[..., None]
        white = smooth_np(0.28, 0.32, patches) * (1 - red[..., 0])
        gold = np.array(sp['back'])
        col = gold * (1 - red) * (1 - white[..., None] * 0.5) + np.array([0.9, 0.22, 0.08]) * red + np.array([1.0, 0.95, 0.85]) * white[..., None] * 0.5
        col = col * (0.88 + 0.2 * nz2[..., None])
        col = col * (0.85 + 0.15 * smooth_np(0.0, 0.5, w)[..., None]) + np.array([0.15, 0.1, 0.0]) * (1 - w)[..., None] * 0.3
    # Seitenlinie
    ll = np.exp(-((w - 0.45) / 0.012) ** 2) * smooth_np(hp * 0.9, hp * 1.2, u) * 0.3
    col = col * (1 - ll[..., None])
    # Schuppen
    L = sp['L']
    ns_u = sp['sc'] * 1.5
    height = np.full_like(w, 0.5)
    rough = np.full_like(w, 0.32)
    if ns_u:
        circ = math.pi * (sp['h'] + sp['w']) * L * 1.0
        ns_v = max(6, ns_u * (circ / 2) / L)
        x = u * ns_u
        y = w * ns_v
        row = np.floor(y)
        x = x + 0.5 * (row % 2)
        fx = x - np.floor(x) - 0.5
        fy = y - row - 0.5
        d = np.sqrt((fx + 0.18) ** 2 + (fy * 0.95) ** 2)
        ridge = smooth_np(0.40, 0.70, d)
        mask = smooth_np(hp * 0.85, hp * 1.1, u)[..., None] * smooth_np(0.98, 0.9, w)[..., None]
        shade = 1 - 0.17 * ridge[..., None] + 0.05 * (fx[..., None])
        col = col * (1 * (1 - mask) + shade * mask) + 0.0
        height = 1 - 0.8 * ridge * mask[..., 0]
        rough = 0.28 + 0.22 * ridge * mask[..., 0]
    else:
        height = 0.5 + 0.1 * (nz2 - 0.5)
        rough = np.full_like(w, 0.4)
    # Kopf/Maul/Kieme
    gill = np.exp(-((u - hp * 0.62) / 0.006) ** 2)
    col = col * (1 - 0.18 * gill[..., None])
    height = height - 0.3 * gill
    # Gesamtfarbe leicht variieren (nass glänzend: Belly niedrige Rauheit)
    col = col * (0.92 + 0.14 * nz3[..., None])
    rough = np.clip(rough - 0.1 * smooth_np(0.5, 0.9, w), 0.12, 1)
    return col, rough, height


def smooth_np(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def fin_texture(key, sp, size=256):
    rng = np.random.default_rng(hash(key) % 1000)
    u = np.linspace(0, 1, size)[None, :] * np.ones((size, 1))      # entlang Basis
    v = np.linspace(0, 1, size)[:, None] * np.ones((1, size))      # Basis -> Rand (Zeilen = r)
    col0 = np.array(sp['fin'])
    base = np.array(sp['back']) * 0.8
    rays = 0.5 + 0.5 * np.cos(u * 2 * np.pi * 22 + 2 * np.sin(u * 9))
    col = base * (1 - v[..., None]) + col0 * v[..., None]
    col = col * (0.75 + 0.35 * rays[..., None])
    col = col * (0.9 + 0.2 * T.fnoise(size, 1.5, 3)[..., None])
    height = 0.5 + 0.4 * rays
    rough = np.full((size, size), 0.45)
    return col, rough, height


def eye_texture(path, size=256):
    v = np.linspace(1, 0, size)[:, None] * np.ones((1, size))
    iris = np.zeros((size, size, 3))
    iris[:] = (0.05, 0.05, 0.05)
    pup = v > 0.95
    ir = (v > 0.86) & ~pup
    ang = np.linspace(0, 1, size)[None, :] * np.ones((size, 1))
    gold = np.array([0.85, 0.65, 0.2]) * (0.7 + 0.3 * np.sin(ang * 60 * np.pi) ** 2)[..., None]
    iris[ir] = gold[ir]
    iris[v <= 0.86] = (0.12, 0.12, 0.14)
    iris[pup] = (0.0, 0.0, 0.0)
    Image.fromarray((np.clip(iris, 0, 1) * 255).astype(np.uint8)).save(path)


def write_tex(name, col, rough, height, nstrength=2.0):
    T.save_set(lib.TEX, name, np.clip(col, 0, 1), rough, height, nstrength=nstrength)


# ---------------------------------------------------------------- Zusammenbau
def build_fish(key, preview=True):
    sp = SPECIES[key]
    lib.reset_scene()
    if not os.path.exists(os.path.join(lib.TEX, 'fish_eye_albedo.png')):
        eye_texture(os.path.join(lib.TEX, 'fish_eye_albedo.png'))
    col, rough, height = fish_textures(key, sp)
    write_tex(f'fish_{key}', col, rough, height, 3.0)
    fc, fr, fh = fin_texture(key, sp)
    write_tex(f'fishfin_{key}', fc, fr, fh, 4.0)
    mat = lib.pbr(f'M_Fish_{key}', tex=f'fish_{key}', rough=0.35, coat=0.45)
    fmat = lib.pbr(f'M_Fin_{key}', tex=f'fishfin_{key}', rough=0.5, double_sided=True)
    emat = lib.pbr('M_FishEye', albedo_file='fish_eye_albedo.png', rough=0.08, coat=1.0)

    body = lib.from_bmesh('Body', build_body(sp), mat)
    lib.subsurf(body, 1)
    lib.apply_modifiers(body)
    parts = [body]
    L = sp['L']
    for i, (t0, t1, hf) in enumerate(sp['dorsal']):
        parts.append(median_fin(sp, f'Dorsal{i}', t0, t1, hf, True, 'tri' if i == 0 and key not in ('swordfish',) else ('sail' if key == 'swordfish' else 'soft'), fmat))
    if sp.get('anal'):
        t0, t1, hf = sp['anal']
        parts.append(median_fin(sp, 'Anal', t0, t1, hf, False, 'soft', fmat))
    for side in (-1, 1):
        parts.append(paired_fin(sp, f'Pect_{side}', sp['pect'][0], sp['pect'][1], side, fmat))
        if sp.get('pelv'):
            parts.append(paired_fin(sp, f'Pelv_{side}', sp['pelv'][0], sp['pelv'][1], side, fmat, down=True))
        parts.append(make_eye(sp, side, emat))
    parts.append(make_tail(sp, fmat))
    if sp.get('bill'):
        bl = sp['bill'] * L
        b = lib.prim('cone', 'Bill', mat, r1=sp['eye'] * L * 0.9, r2=0.004, depth=bl, verts=20, loc=(0, 0, 0))
        b.rotation_euler = (math.radians(90), 0, 0)
        b.location = (0, -L / 2 - bl / 2 + 0.01 * L, -0.005 * L)
        lib.select_only(b)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        parts.append(b)
    if sp.get('barbels'):
        for side in (-1, 1):
            for k, off in enumerate((0.0, 0.012)):
                c = lib.prim('cyl', f'Barbel{side}{k}', mat, r=0.003 * L / 0.6, depth=0.05, verts=8, loc=(0, 0, 0))
                c.rotation_euler = (math.radians(100), 0, math.radians(side * 25))
                c.location = (side * 0.02 * L, -L / 2 - 0.015, -0.015 * L - off * L)
                lib.select_only(c)
                bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
                parts.append(c)
    fish = lib.join(parts, f'SM_Fish_{key.capitalize()}')
    # Ursprung = Körpermitte
    lib.recalc_normals(fish)
    tri = lib.export(fish.name, fish, lods=True)
    print(f'{fish.name}: {tri} Tris')
    if preview:
        os.makedirs(os.path.join(lib.ROOT, 'previews'), exist_ok=True)
        lib.lights_and_camera(target=(0, 0, 0), dist=max(0.7, L * 2.1), elev=12, azim=-80, sun=3.5)
        lib.render(os.path.join(lib.ROOT, 'previews', f'fish_{key}.png'), res=(1000, 520), samples=24)
    return tri


if __name__ == '__main__':
    keys = sys.argv[1:] or list(SPECIES)
    for k in keys:
        build_fish(k)
