"""Texturen für den stilisierten Look: Blätterbüschel (Alpha, Graustufen-Schattierung) und weiche Rinde.
Aufruf: python stylized_tex.py <outdir>"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter

SS = 4


def leaf_clump(path, seed=1, n=256, kind='round'):
    """Rundliches Büschel aus vielen kleinen Blättern. RGB = Schattierung (hell oben links), A = Silhouette."""
    rnd = random.Random(seed)
    N = n * SS
    col = Image.new('L', (N, N), 0)
    alpha = Image.new('L', (N, N), 0)
    dc, da = ImageDraw.Draw(col), ImageDraw.Draw(alpha)
    c = N / 2
    leaves = []
    count = 140 if kind == 'round' else 260
    for i in range(count):
        # dichter im Zentrum, Rand ausgefranst
        r = (rnd.random() ** 0.55) * N * (0.31 if kind == 'round' else 0.33)
        a = rnd.uniform(0, 2 * math.pi)
        x, y = c + math.cos(a) * r, c + math.sin(a) * r
        if kind == 'round':
            L = rnd.uniform(0.15, 0.22) * N
            W = L * rnd.uniform(0.6, 0.75)
        else:
            L = rnd.uniform(0.14, 0.22) * N
            W = L * rnd.uniform(0.18, 0.26)
        ang = a + rnd.uniform(-0.6, 0.6) if kind == 'round' else math.pi / 2 + rnd.uniform(-0.9, 0.9) + (a - math.pi / 2) * 0.35
        leaves.append((y, x, y, L, W, ang))
    leaves.sort()   # hinten (oben) zuerst, vorne (unten) zuletzt -> Überlappung
    for _, x, y, L, W, ang in leaves:
        pts = []
        for k in range(24):
            t = k / 23
            # Blattform: spitz am Ende
            w = math.sin(math.pi * t) ** (0.8 if kind == 'round' else 0.6) * W / 2
            pts.append((t * L - L * 0.35, w))
        pts += [(p[0], -p[1]) for p in pts[::-1]]
        ca, sa = math.cos(ang), math.sin(ang)
        P = [(x + px * ca - py * sa, y + px * sa + py * ca) for px, py in pts]
        # Schattierung: oben-links heller, nach unten dunkler, pro Blatt Zufall
        light = 0.55 + 0.35 * (1 - (y / N)) + 0.15 * (1 - x / N) + rnd.uniform(-0.1, 0.1)
        v = int(max(0, min(255, light * 200)))
        dc.polygon(P, fill=v)
        # dunklerer Rand = Blatttrennung
        dc.line(P + [P[0]], fill=int(v * 0.86), width=SS * 2)
        # Mittelader
        e = (x + ca * L * 0.6, y + sa * L * 0.6)
        dc.line([(x - ca * L * 0.3, y - sa * L * 0.3), e], fill=min(255, int(v * 1.12)), width=SS)
        da.polygon(P, fill=255)
    col = col.filter(ImageFilter.GaussianBlur(SS * 0.8)).resize((n, n), Image.LANCZOS)
    alpha = alpha.resize((n, n), Image.LANCZOS)
    a = np.array(alpha).astype(np.float32) / 255
    g = np.array(col).astype(np.float32)
    # Farb-Ausbluten in transparente Bereiche (keine dunklen Ränder bei Mipmaps)
    from scipy.ndimage import distance_transform_edt
    solid = a > 0.5
    idx = distance_transform_edt(~solid, return_distances=False, return_indices=True)
    g = g[idx[0], idx[1]]
    rgba = np.dstack([g, g, g, a * 255]).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(path)


def bark(path, n=256, seed=3):
    rng = np.random.RandomState(seed)
    h = gaussian_filter(rng.rand(n * 2, n), (18, 1.4), mode='wrap')
    h = (h - h.min()) / (h.max() - h.min())
    h2 = gaussian_filter(rng.rand(n * 2, n), (4, 4), mode='wrap'); h2 = (h2 - h2.min()) / (h2.max() - h2.min())
    v = 0.72 + 0.28 * h + 0.12 * (h2 - 0.5)
    base = np.array([0.46, 0.33, 0.24])
    rgb = np.clip(v[..., None] * base[None, None, :] * 1.25, 0, 1)
    Image.fromarray((rgb * 255).astype(np.uint8)).save(path)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else 'textures'
    os.makedirs(out, exist_ok=True)
    leaf_clump(os.path.join(out, 'fluff_leaf.png'), 1, 256, 'round')
    leaf_clump(os.path.join(out, 'fluff_needle.png'), 5, 256, 'needle')
    bark(os.path.join(out, 'fluff_bark_albedo.png'))
