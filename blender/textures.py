"""Prozedurale, nahtlos kachelnde PBR-Texturen (numpy/PIL) – ohne externe Assets.

Jede Funktion liefert ein dict mit 'albedo' (HxWx3 float 0-1, sRGB), 'rough' (HxW) und 'height' (HxW 0-1).
`save_set()` schreibt albedo/normal/roughness (+optional metal/alpha) als PNG.
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def fnoise(n, beta=2.0, seed=0, aniso=(1.0, 1.0)):
    """Kachelbares 1/f^beta-Rauschen in 0..1 (FFT-gefiltert)."""
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((n, n))
    fx = np.fft.fftfreq(n)[:, None] * aniso[0]
    fy = np.fft.fftfreq(n)[None, :] * aniso[1]
    f = np.sqrt(fx ** 2 + fy ** 2)
    f[0, 0] = 1
    filt = 1.0 / f ** (beta / 2)
    filt[0, 0] = 0
    out = np.real(np.fft.ifft2(np.fft.fft2(w) * filt))
    lo, hi = np.percentile(out, [1, 99])
    return np.clip((out - lo) / (hi - lo), 0, 1)


def fbm(n, seed=0, octaves=5, base=1.6, aniso=(1.0, 1.0)):
    acc = np.zeros((n, n))
    amp = 1.0
    tot = 0
    for o in range(octaves):
        acc += amp * fnoise(n, beta=base, seed=seed + o * 7, aniso=aniso)
        tot += amp
        amp *= 0.5
    return acc / tot


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ramp(x, stops):
    """Farbverlauf: stops = [(pos, (r,g,b)), ...]"""
    x = np.clip(x, 0, 1)
    pos = np.array([p for p, _ in stops])
    cols = np.array([c for _, c in stops], dtype=float)
    out = np.zeros(x.shape + (3,))
    for ch in range(3):
        out[..., ch] = np.interp(x, pos, cols[:, ch])
    return out


def normal_from_height(h, strength=2.0):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5
    nx, ny = -gx * strength * h.shape[0] / 64.0, gy * strength * h.shape[0] / 64.0  # +Y = oben (OpenGL/glTF)
    nz = np.ones_like(nx)
    ln = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / ln, ny / ln, nz / ln], -1) * 0.5 + 0.5


def to_img(a, mode=None):
    a = np.clip(a, 0, 1)
    if a.ndim == 2:
        return Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'L')
    if a.shape[2] == 4:
        return Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGBA')
    return Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGB')


def save_set(outdir, name, albedo, rough, height=None, normal=None, nstrength=2.0, metal=None, alpha=None, ao=None):
    os.makedirs(outdir, exist_ok=True)
    paths = {}
    alb = albedo if ao is None else albedo * (0.6 + 0.4 * ao[..., None])
    if alpha is not None:
        alb = np.concatenate([alb, alpha[..., None]], -1)
    p = os.path.join(outdir, f'{name}_albedo.png'); to_img(alb).save(p); paths['albedo'] = p
    p = os.path.join(outdir, f'{name}_rough.png'); to_img(rough).save(p); paths['rough'] = p
    if normal is None and height is not None:
        normal = normal_from_height(height, nstrength)
    if normal is not None:
        p = os.path.join(outdir, f'{name}_normal.png'); to_img(normal).save(p); paths['normal'] = p
    if metal is not None:
        p = os.path.join(outdir, f'{name}_metal.png'); to_img(metal).save(p); paths['metal'] = p
    return paths


# ------------------------------------------------------------------ Materialien
def wood(n=1024, seed=1, boards=4, tone=0.5, weathered=0.6, horizontal=True):
    """Verwitterte Holzplanken; Maserung entlang U."""
    ani = (1.0, 0.045) if horizontal else (0.045, 1.0)
    grain = fbm(n, seed, 5, 1.2, ani)
    rings = fbm(n, seed + 11, 3, 1.6, (1.0, 0.09))
    yy = np.linspace(0, 1, n, endpoint=False)[:, None] * np.ones((1, n))
    board_id = np.floor(yy * boards)
    bv = np.zeros((n, n))
    rng = np.random.default_rng(seed)
    offs = rng.random(boards + 1)
    for b in range(boards):
        bv[board_id == b] = offs[b]
    by = (yy * boards) % 1.0
    seam = smoothstep(0.035, 0.0, by) + smoothstep(0.965, 1.0, by)
    ringp = 0.5 + 0.5 * np.sin((by * 9.0 + rings * 6.0 + bv * 20) * np.pi)
    # Äste
    knots = np.zeros((n, n))
    xx = np.linspace(0, 1, n, endpoint=False)[None, :] * np.ones((n, 1))
    for _ in range(boards * 2):
        cx, cy, r = rng.random(), (rng.integers(0, boards) + 0.2 + 0.6 * rng.random()) / boards, 0.012 + 0.012 * rng.random()
        d = np.sqrt(((xx - cx + 0.5) % 1 - 0.5) ** 2 * 0.35 + ((yy - cy + 0.5) % 1 - 0.5) ** 2)
        knots += smoothstep(r * 2.2, r * 0.3, d) * 0.8
        ringp += 0.3 * np.sin(d * 220) * smoothstep(r * 4, 0, d)
    h = np.clip(0.55 * grain + 0.25 * ringp + 0.1 * bv - 0.5 * seam - 0.25 * knots + 0.1, 0, 1)
    t = np.clip(0.35 + 0.45 * grain + 0.25 * ringp * 0.5 + bv * 0.25 - knots * 0.4 + (tone - 0.5), 0, 1)
    fresh = ramp(t, [(0, (0.14, 0.085, 0.05)), (0.45, (0.4, 0.26, 0.15)), (1, (0.62, 0.45, 0.28))])
    gray = ramp(t, [(0, (0.17, 0.15, 0.13)), (0.5, (0.42, 0.38, 0.33)), (1, (0.62, 0.58, 0.52))])
    salt = fbm(n, seed + 5, 4, 1.4, ani)
    wmix = np.clip(weathered * (0.55 + 0.9 * salt) - 0.2, 0, 1)[..., None]
    alb = fresh * (1 - wmix) + gray * wmix
    alb *= (1 - 0.5 * seam[..., None])
    rough = np.clip(0.62 + 0.3 * grain * wmix[..., 0] + 0.12 * (1 - seam) - 0.1 * ringp * (1 - wmix[..., 0]), 0.3, 1)
    return dict(albedo=alb, rough=rough, height=h, ao=1 - 0.7 * seam)


def sand(n=1024, seed=2):
    a = fbm(n, seed, 6, 1.4)
    ripple = fbm(n, seed + 3, 3, 2.0, (1.0, 0.3))
    grains = np.random.default_rng(seed).random((n, n))
    h = 0.55 * a + 0.35 * np.sin(ripple * 28) * 0.5 + 0.1 * grains
    alb = ramp(np.clip(0.4 + a * 0.6 + grains * 0.12, 0, 1), [(0, (0.55, 0.46, 0.33)), (0.5, (0.76, 0.67, 0.5)), (1, (0.9, 0.83, 0.66))])
    return dict(albedo=alb, rough=np.full((n, n), 0.95) - 0.1 * grains, height=h)


def rock(n=1024, seed=3, tint=(0.46, 0.44, 0.41)):
    a = fbm(n, seed, 6, 1.6)
    strata = 0.5 + 0.5 * np.sin((np.linspace(0, 1, n)[:, None] * 24 + a * 6) * np.pi)
    cr = np.abs(fbm(n, seed + 9, 5, 2.0) - 0.5) * 2
    cracks = smoothstep(0.1, 0.0, cr)
    h = np.clip(0.6 * a + 0.2 * strata - 0.45 * cracks, 0, 1)
    moss = smoothstep(0.55, 0.8, fbm(n, seed + 21, 4, 1.8))[..., None]
    base = ramp(np.clip(a * 0.9 + strata * 0.1, 0, 1), [(0, np.array(tint) * 0.45), (0.6, np.array(tint)), (1, np.array(tint) * 1.35)])
    alb = base * (1 - 0.8 * cracks[..., None]) * (1 - moss * 0.5) + moss * np.array([0.12, 0.2, 0.07]) * 0.6
    return dict(albedo=alb, rough=np.clip(0.8 + 0.15 * a - 0.2 * moss[..., 0], 0.4, 1), height=h, ao=1 - 0.8 * cracks)


def bark(n=1024, seed=4, tint=(0.25, 0.17, 0.11), ridge_freq=18):
    a = fbm(n, seed, 5, 1.3, (0.12, 1.0))
    ridges = 0.5 + 0.5 * np.sin((np.linspace(0, 1, n)[None, :] * ridge_freq + a * 5) * 2 * np.pi)
    cr = smoothstep(0.35, 0.0, ridges)
    h = np.clip(0.6 * ridges + 0.3 * a - 0.2 * cr, 0, 1)
    alb = ramp(np.clip(0.2 + 0.6 * a + 0.2 * ridges, 0, 1), [(0, np.array(tint) * 0.35), (1, np.array(tint) * 1.5)]) * (1 - 0.4 * cr[..., None])
    return dict(albedo=alb, rough=np.full((n, n), 0.92), height=h, ao=1 - 0.6 * cr)


def palm_bark(n=1024, seed=5):
    a = fbm(n, seed, 5, 1.3)
    rings = 0.5 + 0.5 * np.sin((np.linspace(0, 1, n)[:, None] * 26 + a * 1.2) * 2 * np.pi)
    fib = fbm(n, seed + 2, 4, 1.2, (1.0, 0.1))
    h = np.clip(0.55 * rings + 0.3 * fib + 0.15 * a, 0, 1)
    alb = ramp(np.clip(0.25 + 0.45 * fib + 0.3 * rings, 0, 1), [(0, (0.17, 0.12, 0.08)), (0.5, (0.42, 0.33, 0.24)), (1, (0.6, 0.5, 0.38))])
    return dict(albedo=alb, rough=np.full((n, n), 0.9), height=h, ao=0.5 + 0.5 * rings)


def rope(n=512, seed=6, tint=(0.72, 0.62, 0.42)):
    x = np.linspace(0, 1, n, endpoint=False)[None, :] * np.ones((n, 1))
    y = np.linspace(0, 1, n, endpoint=False)[:, None] * np.ones((1, n))
    strands = 3
    tw = np.sin((x * strands + y * 3.0) * 2 * np.pi)
    fib = fbm(n, seed, 4, 1.0, (1.0, 0.3))
    h = np.clip(0.5 + 0.35 * tw + 0.15 * fib, 0, 1)
    alb = ramp(np.clip(0.3 + 0.5 * fib + 0.25 * tw, 0, 1), [(0, np.array(tint) * 0.45), (1, np.array(tint) * 1.2)])
    return dict(albedo=alb, rough=np.full((n, n), 0.9), height=h)


def fabric(n=512, seed=7, c1=(0.78, 0.15, 0.12), c2=(0.95, 0.93, 0.88), stripes=8, vertical=True):
    x = np.linspace(0, 1, n, endpoint=False)[None, :] * np.ones((n, 1))
    y = np.linspace(0, 1, n, endpoint=False)[:, None] * np.ones((1, n))
    u = x if vertical else y
    st = (np.floor(u * stripes) % 2).astype(float)[..., None]
    weave = 0.5 + 0.25 * np.sin(x * 160 * np.pi) * np.sin(y * 160 * np.pi) + 0.25 * np.sin(x * 160 * np.pi + y * 160 * np.pi)
    dirt = fbm(n, seed, 5, 1.5)
    alb = (np.array(c1) * st + np.array(c2) * (1 - st)) * (0.8 + 0.25 * weave[..., None]) * (0.85 + 0.2 * dirt[..., None])
    return dict(albedo=alb, rough=np.full((n, n), 0.85), height=np.clip(weave * 0.8 + 0.1 * dirt, 0, 1))


def metal(n=512, seed=8, base=(0.7, 0.72, 0.75), rusty=0.0):
    brushed = fbm(n, seed, 4, 1.0, (1.0, 0.02))
    rust = smoothstep(0.5, 0.8, fbm(n, seed + 4, 5, 1.6)) * rusty
    alb = np.array(base) * (0.85 + 0.2 * brushed[..., None])
    alb = alb * (1 - rust[..., None]) + rust[..., None] * np.array([0.42, 0.2, 0.08]) * (0.6 + 0.6 * brushed[..., None])
    rough = np.clip(0.3 + 0.15 * brushed + 0.55 * rust, 0.15, 1)
    return dict(albedo=alb, rough=rough, height=np.clip(0.5 + 0.2 * brushed - 0.3 * rust, 0, 1), metal=np.clip(1 - rust * 1.2, 0, 1))


def painted(n=512, seed=9, base=(0.1, 0.32, 0.55), wear=0.5):
    dirt = fbm(n, seed, 6, 1.5)
    scuff = smoothstep(0.62, 0.8, fbm(n, seed + 3, 5, 1.7)) * wear
    wood_under = np.array([0.45, 0.35, 0.25])
    alb = np.array(base) * (0.85 + 0.25 * dirt[..., None])
    alb = alb * (1 - scuff[..., None]) + wood_under * scuff[..., None]
    return dict(albedo=alb, rough=np.clip(0.35 + 0.5 * scuff + 0.15 * dirt, 0.2, 1), height=np.clip(0.55 - 0.3 * scuff + 0.15 * dirt, 0, 1))


def rubber(n=256, seed=10, base=(0.07, 0.07, 0.075)):
    d = fbm(n, seed, 4, 1.5)
    return dict(albedo=np.array(base) * (0.7 + 0.6 * d[..., None]), rough=np.full((n, n), 0.7) + 0.2 * d, height=d)


def cork(n=512, seed=11):
    a = fbm(n, seed, 5, 0.9)
    pits = smoothstep(0.65, 0.85, fbm(n, seed + 3, 4, 0.8))
    alb = ramp(np.clip(a * 0.9, 0, 1), [(0, (0.4, 0.28, 0.16)), (1, (0.74, 0.58, 0.38))]) * (1 - 0.4 * pits[..., None])
    return dict(albedo=alb, rough=np.full((n, n), 0.88), height=np.clip(a - 0.3 * pits, 0, 1))


def skin(n=512, seed=12, tone=(0.86, 0.66, 0.52)):
    d = fbm(n, seed, 5, 1.8)
    return dict(albedo=np.array(tone) * (0.93 + 0.1 * d[..., None]), rough=np.full((n, n), 0.55) + 0.1 * d, height=0.5 + 0.1 * d)


def cloth(n=512, seed=13, base=(0.7, 0.12, 0.1), fold=0.4):
    weave = 0.5 + 0.3 * np.sin(np.linspace(0, 1, n)[None, :] * 110 * np.pi) * np.sin(np.linspace(0, 1, n)[:, None] * 110 * np.pi)
    d = fbm(n, seed, 5, 1.4)
    return dict(albedo=np.array(base) * (0.82 + 0.22 * weave[..., None]) * (0.85 + 0.25 * d[..., None]), rough=np.full((n, n), 0.88), height=np.clip(0.6 * weave + 0.4 * d, 0, 1))


def leather(n=512, seed=14, base=(0.3, 0.17, 0.09)):
    c = fbm(n, seed, 6, 1.7)
    cell = np.abs(fbm(n, seed + 8, 3, 2.2) - 0.5)
    pores = smoothstep(0.03, 0.0, cell)
    return dict(albedo=np.array(base) * (0.7 + 0.5 * c[..., None]) * (1 - 0.25 * pores[..., None]), rough=np.clip(0.5 + 0.3 * c, 0, 1), height=np.clip(0.6 * c - 0.3 * pores + 0.3, 0, 1))


def glass_dirty(n=256, seed=15):
    d = fbm(n, seed, 4, 1.5)
    return dict(albedo=np.stack([0.75 + 0.1 * d] * 3, -1), rough=0.05 + 0.25 * d, height=d)


# ------------------------------------------------------------------ Blatt-Karten mit Alpha
def _fin_poly(draw, pts, fill, w):
    draw.polygon([(x * w, y * w) for x, y in pts], fill=fill)


def palm_frond(size=1024, seed=21):
    """Palmwedel (aufrecht, Spitze oben), RGBA. Fiederblättchen als Linien in je 2 Reihen."""
    ss = 2
    w = size * ss
    img = Image.new('RGBA', (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(seed)
    cx = w * 0.5
    d.line([(cx, w * 0.99), (cx, w * 0.03)], fill=(120, 140, 70, 255), width=int(w * 0.012))
    n = 60
    for i in range(n):
        t = i / (n - 1)
        y = w * (0.96 - 0.9 * t)
        L = w * 0.46 * np.sin(np.pi * min(1, 0.18 + t * 0.95)) ** 0.8 * (1 - 0.55 * t ** 2) + w * 0.02
        for s in (-1, 1):
            ang = 0.55 + 0.35 * t + rng.uniform(-0.05, 0.05)
            ex, ey = cx + s * L * np.cos(ang * 0.5 + 0.1), y - L * np.sin(ang * 0.5 + 0.08) + L * 0.35 * (1 - t)
            g = int(95 + 60 * rng.random())
            col = (int(40 + 50 * t), g, int(30 + 25 * rng.random()), 255)
            d.line([(cx, y), ((cx + ex) / 2, (y + ey) / 2 - L * 0.04), (ex, ey)], fill=col, width=int(w * (0.016 - 0.007 * t)))
    img = img.resize((size, size), Image.LANCZOS)
    return img


def pine_cluster(size=512, seed=22):
    ss = 2
    w = size * ss
    img = Image.new('RGBA', (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(seed)
    cx = w * 0.5
    d.line([(cx, w), (cx, w * 0.02)], fill=(70, 50, 30, 255), width=int(w * 0.012))
    for i in range(70):
        t = i / 69
        y = w * (0.97 - 0.93 * t)
        L = w * 0.4 * (1 - t * 0.85)
        for s in (-1, 1):
            for _ in range(3):
                ang = rng.uniform(0.15, 0.6)
                ex, ey = cx + s * L * np.cos(ang) * rng.uniform(0.7, 1.0), y - L * np.sin(ang) * 0.5
                g = int(70 + 70 * rng.random())
                d.line([(cx, y), (ex, ey)], fill=(int(25 + 20 * rng.random()), g, int(35 + 20 * rng.random()), 255), width=int(w * 0.008))
    return img.resize((size, size), Image.LANCZOS)


def grass_card(size=512, seed=23, blades=22):
    ss = 2
    w = size * ss
    img = Image.new('RGBA', (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rng = np.random.default_rng(seed)
    for _ in range(blades):
        x0 = w * (0.1 + 0.8 * rng.random())
        h = w * (0.45 + 0.5 * rng.random())
        lean = (rng.random() - 0.5) * w * 0.35
        wd = w * (0.018 + 0.018 * rng.random())
        pts = []
        for k in range(12):
            t = k / 11
            xc = x0 + lean * t * t
            pts.append((xc - wd * (1 - t), w - h * t))
        for k in range(11, -1, -1):
            t = k / 11
            xc = x0 + lean * t * t
            pts.append((xc + wd * (1 - t), w - h * t))
        g = int(110 + 80 * rng.random())
        d.polygon(pts, fill=(int(60 + 40 * rng.random()), g, int(30 + 30 * rng.random()), 255))
    return img.resize((size, size), Image.LANCZOS)


def build_all(outdir):
    os.makedirs(outdir, exist_ok=True)
    sets = {}

    def put(name, tex, ns=2.0):
        sets[name] = save_set(outdir, name, tex['albedo'], tex['rough'], tex.get('height'), nstrength=ns, metal=tex.get('metal'), ao=tex.get('ao'))

    put('wood_dock', wood(1024, 1, 4, 0.5, 0.7), 2.5)
    put('wood_crate', wood(1024, 2, 5, 0.58, 0.35), 2.5)
    put('wood_fresh', wood(1024, 3, 3, 0.62, 0.1), 2.0)
    put('sand', sand(1024), 3.0)
    put('rock', rock(1024, 3), 4.0)
    put('rock_dark', rock(1024, 17, (0.3, 0.3, 0.32)), 4.0)
    put('bark_pine', bark(1024, 4), 3.0)
    put('bark_palm', palm_bark(1024), 3.0)
    put('rope', rope(512), 3.0)
    put('canvas_stripes', fabric(512), 1.5)
    put('metal_brushed', metal(512), 1.5)
    put('metal_rust', metal(512, 18, (0.5, 0.5, 0.52), 0.9), 2.5)
    put('metal_brass', metal(512, 19, (0.85, 0.65, 0.3)), 1.5)
    put('boat_paint', painted(512), 2.0)
    put('rubber', rubber(256), 2.0)
    put('cork', cork(512), 2.5)
    put('skin', skin(512), 1.0)
    put('cloth_red', cloth(512, 13, (0.72, 0.12, 0.1)), 1.5)
    put('cloth_denim', cloth(512, 31, (0.1, 0.16, 0.27)), 1.5)
    put('cloth_khaki', cloth(512, 32, (0.55, 0.47, 0.32)), 1.5)
    put('leather', leather(512), 2.0)
    put('straw', fabric(512, 33, (0.78, 0.66, 0.4), (0.7, 0.58, 0.34), 40), 3.0)
    # Karten mit Alpha
    for name, img, rough in (('palm_frond', palm_frond(), 0.6), ('pine_cluster', pine_cluster(), 0.7), ('grass_card', grass_card(), 0.7)):
        p = os.path.join(outdir, f'{name}_albedo.png'); img.save(p)
        sets[name] = {'albedo': p}
    return sets


if __name__ == '__main__':
    import sys
    print(list(build_all(sys.argv[1] if len(sys.argv) > 1 else 'textures').keys()))
