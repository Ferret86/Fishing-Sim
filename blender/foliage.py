"""Hochwertige Laub-/Gras-Atlanten (RGBA, 2x supersampled) – Nadelzweig, Birkenlaub, Farn, Gras, Seegras, Schilf, Kelp.
Aufruf: python foliage.py textures
"""
import math
import os
import sys
import random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SS = 2


def canvas(w, h):
    return Image.new('RGBA', (w * SS, h * SS), (0, 0, 0, 0))


def finish(im, path, size, bleed=True):
    im = im.resize(size, Image.LANCZOS)
    a = np.array(im).astype(np.float32)
    if bleed:  # Randfarbe in transparente Pixel „ausbluten“, verhindert dunkle Säume bei Mipmaps
        rgb = a[..., :3].copy(); al = a[..., 3:4] / 255.0
        for _ in range(6):
            blur = np.array(Image.fromarray(np.clip(rgb * al, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))).astype(np.float32)
            ba = np.array(Image.fromarray((al[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3))).astype(np.float32)[..., None] / 255.0
            fill = blur / np.maximum(ba, 1e-3)
            rgb = np.where(al > 0.5, rgb, np.where(ba > 1e-3, fill, rgb))
            al = np.maximum(al, (ba > 1e-3) * 0.51)  # nur für Iteration
        a[..., :3] = rgb
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), 'RGBA').save(path, optimize=True)


def shade(c, k):
    return tuple(int(max(0, min(255, v * k))) for v in c[:3])


def blade(d, x0, y0, h, w, bend, col, tipcol, n=14, sway=0.0):
    """Gebogenes, spitz zulaufendes Blatt (Polygon)."""
    L, R = [], []
    for i in range(n + 1):
        t = i / n
        cx = x0 + bend * t * t * h + sway * math.sin(t * 3) * h * 0.05
        cy = y0 - h * t
        ww = w * (1 - t) ** 0.7 * (1 - 0.0 * t) / 2
        L.append((cx - ww, cy)); R.append((cx + ww, cy))
    pts = L + R[::-1]
    d.polygon(pts, fill=col + (255,))
    # Mittelrippe / Spitzenaufhellung
    for i in range(0, n, 2):
        t = i / n
        c = tuple(int(col[j] * (1 - t) + tipcol[j] * t) for j in range(3))
        p0, p1 = (L[i][0] * 0.5 + R[i][0] * 0.5, L[i][1]), (L[i + 1][0] * 0.5 + R[i + 1][0] * 0.5, L[i + 1][1])
        d.line([p0, p1], fill=c + (255,), width=max(1, int(w * (1 - t) * 0.3)))


def pine_branch(path, seed=1, size=(512, 1024), dark=0.0):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    cx = W / 2
    twig = (84, 58, 36)

    def needles(x0, y0, ang, ln, count, spread):
        for _ in range(count):
            t = rnd.random()
            px, py = x0 + math.cos(ang) * ln * t, y0 - math.sin(ang) * ln * t
            side = rnd.choice((-1, 1))
            a = ang + side * rnd.uniform(0.35, 1.1) + rnd.uniform(-0.15, 0.15)
            nl = rnd.uniform(0.55, 1.0) * spread * (1 - 0.4 * t)
            k = rnd.uniform(0.85, 1.3) * 1.15
            col = (int(30 * k + 14), int(70 * k + 24), int(34 * k + 8))
            if rnd.random() < 0.15:
                col = (int(70 * k + 14), int(100 * k + 20), int(40 * k))
            col = shade(col, 1 - dark)
            ex, ey = px + math.cos(a) * nl, py - math.sin(a) * nl
            d.line([(px, py), (ex, ey)], fill=col + (255,), width=max(3, int(3.4 * SS * 0.7)))
    # Hauptast
    pts = [(cx + math.sin(t * 2.4) * W * 0.012, H * 0.97 - t * H * 0.94) for t in np.linspace(0, 1, 30)]
    d.line(pts, fill=twig + (255,), width=int(7 * SS * 0.9))
    for i in range(1, 6):
        d.line(pts[i * 5 - 2:i * 5 + 3], fill=shade(twig, 0.8) + (255,), width=int(6 * SS * 0.9))
    # Seitenzweige
    for k in range(44):
        t = 0.03 + 0.95 * k / 44
        y = H * 0.97 - t * H * 0.94
        for side in (-1, 1):
            ang = (math.pi / 2) - side * rnd.uniform(0.9, 1.15) + (0.2 if side > 0 else -0.2) * (1 - t) * 0
            reach = W * 0.46 * math.sin(math.pi * (0.1 + 0.9 * (1 - t) ** 0.8) * 0.95) ** 0.7 * rnd.uniform(0.75, 1.0)
            reach = max(reach, W * 0.04)
            a = (0 if side > 0 else math.pi) + side * -0.35 * 1 + (0.0)
            a = (math.pi / 2) - side * rnd.uniform(1.0, 1.25)
            x0 = cx + math.sin(t * 2.4) * W * 0.012
            ex, ey = x0 + side * reach * rnd.uniform(0.85, 1.0), y - reach * rnd.uniform(0.35, 0.6)
            d.line([(x0, y), (ex, ey)], fill=twig + (255,), width=int(3.5 * SS * 0.9))
            for j in range(3):
                needles(x0, y, math.atan2(y - ey, ex - x0), math.hypot(ex - x0, ey - y), 40, 54 * SS * 0.7 + reach * 0.14)
    # Nadeln am Hauptast
    needles(cx, H * 0.97, math.pi / 2, H * 0.94, 160, 60 * SS * 0.6)
    # leichte Selbstverschattung zum Stamm hin
    arr = np.array(im).astype(np.float32)
    yy = np.linspace(0, 1, H)[:, None]
    arr[..., :3] *= (0.62 + 0.45 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def birch_cluster(path, seed=2, size=(512, 512), tone=0.0):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    cx, cy = W / 2, H * 0.96

    def leaf(x, y, ang, L, k):
        Wd = L * 0.62
        pts = []
        n = 12
        for i in range(n + 1):
            t = i / n; w = math.sin(math.pi * t ** 0.85) * Wd / 2
            pts.append((t * L, w))
        pts += [(p[0], -p[1]) for p in pts[::-1]]
        ca, sa = math.cos(ang), math.sin(ang)
        P = [(x + px * ca - py * sa, y - (px * sa + py * ca)) for px, py in pts]
        col = (int((84 + 60 * k) * (1 + tone)), int((136 + 70 * k) * (1 + tone * 0.6)), int(40 + 26 * k))
        d.polygon(P, fill=col + (255,))
        # Mittelader + Randlicht
        e = (x + math.cos(ang) * L * 0.95, y - math.sin(ang) * L * 0.95)
        d.line([(x, y), e], fill=shade(col, 1.25) + (255,), width=max(1, SS))
        d.line(P[:n + 1], fill=shade(col, 0.82) + (255,), width=max(1, SS))
    # Zweige
    for b in range(7):
        a0 = math.pi / 2 + rnd.uniform(-1.0, 1.0)
        L0 = H * rnd.uniform(0.5, 0.88)
        pts = []
        for i in range(16):
            t = i / 15; aa = a0 + 0.35 * t * rnd.choice((-1, 1)) * 0.2 - 0.3 * t * (a0 - math.pi / 2)
            pts.append((cx + math.cos(a0) * L0 * t + math.sin(t * 3 + b) * 6 * SS, cy - math.sin(a0) * L0 * t))
        d.line(pts, fill=(72, 54, 38, 255), width=int(4 * SS * 0.8))
        for (px, py), i in zip(pts[3:], range(3, 16)):
            for _ in range(3):
                leaf(px, py, rnd.uniform(0, 2 * math.pi), rnd.uniform(34, 62) * SS * 0.8, rnd.random())
    arr = np.array(im).astype(np.float32); yy = np.linspace(0, 1, H)[:, None]; arr[..., :3] *= (0.9 + 0.2 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def fern(path, seed=3, size=(512, 1024)):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    cx = W / 2
    for fr in range(5):
        a0 = (fr - 2) * 0.28
        L = H * rnd.uniform(0.75, 0.95) * (1 - abs(fr - 2) * 0.08)
        pts = [(cx + math.sin(a0) * L * t + a0 * 60 * t * t * SS * 0.5, H * 0.98 - L * t + 0) for t in np.linspace(0, 1, 40)]
        d.line(pts, fill=(52, 84, 36, 255), width=int(5 * SS * 0.8))
        for i in range(4, 40):
            t = i / 39
            x, y = pts[i]
            pl = (1 - t) ** 0.6 * W * 0.15 * (0.5 + 0.5 * math.sin(math.pi * min(1, t * 1.15 + 0.1)))
            for s in (-1, 1):
                ex, ey = x + s * pl, y - pl * 0.45
                k = rnd.uniform(0.85, 1.15)
                col = (int(40 * k + 10 + 30 * t), int(92 * k + 20 * t), int(34 * k + 6))
                d.polygon([(x, y - 2 * SS), (ex, ey - 3 * SS), (ex + s * 3 * SS, ey), (x, y + 3 * SS)], fill=col + (255,))
                d.line([(x, y), (ex, ey)], fill=shade(col, 1.2) + (255,), width=max(1, SS))
    arr = np.array(im).astype(np.float32); yy = np.linspace(0, 1, H)[:, None]; arr[..., :3] *= (0.6 + 0.5 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def grass(path, seed=4, size=(512, 512), dry=0.0, n=48, wide=1.0):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    for i in range(n):
        x = W * (0.1 + 0.8 * rnd.random()) ; h = H * rnd.uniform(0.35, 0.98) ** 0.8; w = rnd.uniform(7, 15) * SS * wide
        k = rnd.uniform(0.75, 1.1)
        base = (int((34 + dry * 90) * k), int((74 + dry * 40) * k), int((22 + dry * 10) * k))
        tip = (int(base[0] * 1.9 + 20), int(base[1] * 1.55 + 15), int(base[2] * 1.2))
        blade(d, x, H * 0.99, h, w, rnd.uniform(-0.35, 0.35), base, tip)
    arr = np.array(im).astype(np.float32); yy = np.linspace(0, 1, H)[:, None]; arr[..., :3] *= (0.8 + 0.35 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def seagrass(path, seed=5, size=(512, 1024), olive=0.0):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    for i in range(18):
        x = W * (0.12 + 0.76 * rnd.random()); h = H * rnd.uniform(0.55, 0.99); w = rnd.uniform(14, 26) * SS
        k = rnd.uniform(0.8, 1.1)
        base = (int((40 + olive * 40) * k), int((92 - olive * 15) * k), int((46 - olive * 8) * k))
        tip = (int(base[0] * 1.7 + 25), int(base[1] * 1.45 + 20), int(base[2] * 1.2 + 10))
        blade(d, x, H * 0.995, h, w, rnd.uniform(-0.5, 0.5), base, tip, n=24, sway=rnd.uniform(-1, 1))
    arr = np.array(im).astype(np.float32); yy = np.linspace(0, 1, H)[:, None]; arr[..., :3] *= (0.78 + 0.35 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def reed(path, seed=6, size=(512, 1024)):
    rnd = random.Random(seed)
    W, H = size[0] * SS, size[1] * SS
    im = canvas(*size); d = ImageDraw.Draw(im)
    for i in range(14):
        x = W * (0.1 + 0.8 * rnd.random()); h = H * rnd.uniform(0.6, 0.98); w = rnd.uniform(9, 16) * SS
        k = rnd.uniform(0.85, 1.1)
        base = (int(86 * k), int(110 * k), int(46 * k)); tip = (int(150 * k), int(140 * k), int(80 * k))
        blade(d, x, H * 0.995, h, w, rnd.uniform(-0.28, 0.28), base, tip, n=22)
    # Rohrkolben
    for i in range(3):
        x = W * (0.3 + 0.4 * rnd.random()); h = H * rnd.uniform(0.7, 0.92)
        d.line([(x, H), (x + rnd.uniform(-15, 15) * SS, H - h)], fill=(96, 110, 52, 255), width=int(4 * SS))
        ex, ey = d.im.size if False else (x, H - h)
        d.rounded_rectangle([x - 7 * SS, ey - 34 * SS, x + 7 * SS, ey + 24 * SS], 6 * SS, fill=(86, 52, 30, 255))
    arr = np.array(im).astype(np.float32); yy = np.linspace(0, 1, H)[:, None]; arr[..., :3] *= (0.6 + 0.5 * (1 - yy))[..., None]
    finish(Image.fromarray(arr.astype(np.uint8), 'RGBA'), path, size)


def birch_bark(path, seed=8, n=512):
    rnd = np.random.RandomState(seed)
    base = np.zeros((n, n, 3), np.float32) + np.array([226, 222, 212], np.float32)
    fine = rnd.rand(n, n)
    from scipy.ndimage import gaussian_filter
    fine = gaussian_filter(fine, (0.6, 5.0)); fine = (fine - fine.min()) / (fine.max() - fine.min())
    base *= (0.9 + 0.12 * fine)[..., None]
    im = Image.fromarray(base.astype(np.uint8)); d = ImageDraw.Draw(im)
    for _ in range(46):  # dunkle Lentizellen-Querstriche
        x, y = rnd.randint(0, n), rnd.randint(0, n); w = rnd.randint(30, 150); h = rnd.randint(3, 9)
        c = rnd.randint(30, 70)
        for dx in (-n, 0, n):
            d.ellipse([x - w // 2 + dx, y - h // 2, x + w // 2 + dx, y + h // 2], fill=(c, c - 4, c - 8))
    im = im.filter(ImageFilter.GaussianBlur(0.8))
    im.save(path)


def build_all(outdir):
    birch_bark(f'{outdir}/birch_bark_albedo.png')
    os.makedirs(outdir, exist_ok=True)
    pine_branch(f'{outdir}/pine_branch_a.png', 1)
    pine_branch(f'{outdir}/pine_branch_b.png', 7, dark=0.12)
    birch_cluster(f'{outdir}/birch_a.png', 2)
    birch_cluster(f'{outdir}/birch_b.png', 9, tone=0.12)
    fern(f'{outdir}/fern.png')
    grass(f'{outdir}/grass_a.png', 4)
    grass(f'{outdir}/grass_dry.png', 11, dry=0.6, n=40)
    seagrass(f'{outdir}/seagrass_a.png', 5)
    seagrass(f'{outdir}/seagrass_b.png', 15, olive=1.0)
    reed(f'{outdir}/reed.png')


if __name__ == '__main__' and not (len(sys.argv) > 2 and sys.argv[2] == 'terrain'):
    build_all(sys.argv[1] if len(sys.argv) > 1 else 'textures')


def terrain_details(outdir):
    """Kachelnde Detailtexturen (Mittelwert ≈ 0.5 -> im Shader x2) für Gelände: Gras, Fels, Sand, Waldboden."""
    from scipy.ndimage import gaussian_filter
    import textures as T
    n = 512
    rng = np.random.RandomState(3)
    def norm(a):
        a = (a - a.min()) / (a.max() - a.min() + 1e-9); return a
    def tile_noise(sig, aniso=(1, 1)):
        a = gaussian_filter(rng.rand(n, n), (sig * aniso[0], sig * aniso[1]), mode='wrap'); return norm(a)
    def save(name, lum, tint):
        lum = lum / lum.mean() * 0.5
        rgb = np.clip(lum[..., None] * np.array(tint)[None, None, :], 0, 1)
        Image.fromarray((rgb * 255).astype(np.uint8)).save(os.path.join(outdir, name), quality=88)
    grass = 0.55 * tile_noise(1.5, (1, 6)) + 0.3 * tile_noise(4) + 0.25 * tile_noise(0.8, (1, 4)) + 0.1 * tile_noise(14)
    save('ter_grass.jpg', 0.5 + grass * 0.9, (1.0, 1.0, 1.0))
    rock = 0.5 * tile_noise(10) + 0.35 * tile_noise(3.5) + 0.3 * tile_noise(1.2) + 0.2 * np.abs(tile_noise(6) - 0.5)
    save('ter_rock.jpg', 0.4 + rock * 1.1, (1.0, 1.0, 1.02))
    sand = 0.5 * tile_noise(0.8) + 0.3 * tile_noise(2.5) + 0.3 * tile_noise(9)
    save('ter_sand.jpg', 0.55 + sand * 0.8, (1.0, 1.0, 1.0))
    floor_ = 0.5 * tile_noise(1.0, (1, 5)) + 0.4 * tile_noise(3.0) + 0.3 * tile_noise(0.7)
    save('ter_forest.jpg', 0.35 + floor_ * 1.2, (1.0, 0.95, 0.9))


if __name__ == '__main__' and len(sys.argv) > 2 and sys.argv[2] == 'terrain':
    terrain_details(sys.argv[3])
