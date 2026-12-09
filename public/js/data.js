// Gemeinsame Daten & Weltphysik (läuft im Browser UND im Node-Server – keine Browser-APIs!)

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

/* ---------- Welt ---------- */
export const DAY_LENGTH = 600;                    // Sekunden pro Tag (serversynchron)
export const DOCK = { hw: 1.35, z0: -23, z1: 14, y: 0.9 };
export const MARKET = { x: 3.2, z: -24.5, radius: 6.5 };

export const shoreZ = (x) => -22 + 6 * Math.sin(x * 0.04) + 3 * Math.sin(x * 0.11 + 1.0);

/* ---------- Bergsee: Ellipse + unregelmäßiges Ufer ---------- */
export const LAKE = { cx: 0, cz: 190, rx: 330, rz: 265, r: 265 };
const lakeNoise = (x, z) => 14 * Math.sin(x * 0.021 + 1.0) + 10 * Math.sin(z * 0.027 + 2.0) + 5 * Math.sin(x * 0.06 + z * 0.05) + 3 * Math.sin(x * 0.13 - z * 0.11);
/** Meter ins Seeinnere (negativ = außerhalb) */
export const lakeEdge = (x, z) => (1 - Math.hypot((x - LAKE.cx) / LAKE.rx, (z - LAKE.cz) / LAKE.rz)) * LAKE.r + lakeNoise(x, z);
/** >0: Wasser (Abstand zum nächsten Ufer in m), <=0: Land */
export const waterDist = (x, z) => Math.min(z - shoreZ(x), lakeEdge(x, z));
/** GLSL-Zwilling von waterDist (setzt shoreZ-Funktion voraus) */
export const waterDistGLSL = () => {
  const f = (n) => n.toFixed(4);
  return `float waterDist(vec2 p){
  float a = p.y - shoreZ(p.x);
  float e = length(vec2((p.x-${f(LAKE.cx)})/${f(LAKE.rx)}, (p.y-${f(LAKE.cz)})/${f(LAKE.rz)}));
  float n = 14.0*sin(p.x*0.021+1.0) + 10.0*sin(p.y*0.027+2.0) + 5.0*sin(p.x*0.06+p.y*0.05) + 3.0*sin(p.x*0.13-p.y*0.11);
  return min(a, (1.0-e)*${f(LAKE.r)} + n);
}`;
};
const ISLAND = { x: 120, z: 150, r: 70 };

/** Höhe des Terrains / Seebodens. Wasserlinie = 0. */
export function terrainH(x, z) {
  const w = waterDist(x, z);                      // >0 = Wasser
  if (w > 0) {
    let h = Math.max(-w * 0.25, -24);
    const d = Math.hypot(x - ISLAND.x, z - ISLAND.z);
    if (d < ISLAND.r) { const s = smooth(0, 1, 1 - d / ISLAND.r); h = Math.max(h, -24 + 33 * s + 0.5 * Math.sin(x * 0.4) * Math.sin(z * 0.37) * s); }
    return h;
  }
  const i = -w;                                   // Abstand ins Land
  let h = Math.min(i * 0.25, 1.5);
  if (i > 12) {
    const k = smooth(12, 100, i);
    h += k * (62 + 34 * Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.017) + 16 * Math.sin(x * 0.07 + z * 0.05) + 7 * Math.sin(x * 0.19 - z * 0.23));
  }
  h += 0.16 * Math.sin(x * 0.5 + z * 0.3) * clamp(i / 3, 0, 1);
  return h;
}

/** Begehbare Höhe oder null (Wasser/blockiert). */
export function walkY(x, z) {
  if (Math.abs(x) <= DOCK.hw && z >= DOCK.z0 && z <= DOCK.z1) return DOCK.y;
  const h = terrainH(x, z);
  return h > 0.25 ? h : null;
}
export const onDock = (x, z) => Math.abs(x) <= DOCK.hw + 0.05 && z >= DOCK.z0 - 0.5 && z <= DOCK.z1 + 0.5;

/* ---------- Wellen (eine Quelle der Wahrheit für JS und Shader) ---------- */
export const WAVES = [
  { dx: 1.0, dz: 0.3, L: 24, A: 0.30 },
  { dx: 0.6, dz: 1.0, L: 14, A: 0.17 },
  { dx: -0.4, dz: 1.0, L: 8.5, A: 0.09 },
  { dx: 1.0, dz: -0.7, L: 5.6, A: 0.045 },
].map((w) => {
  const l = Math.hypot(w.dx, w.dz), k = (2 * Math.PI) / w.L;
  return { dx: w.dx / l, dz: w.dz / l, k, w: Math.sqrt(9.8 * k) * 0.7, A: w.A };
});

export function waveDamp(x, z) {
  const depth = clamp(waterDist(x, z) * 0.25, 0, 14);
  return 0.25 + 0.75 * smooth(0, 3, depth);
}
export function waveH(x, z, t) {
  let h = 0;
  for (const w of WAVES) h += w.A * Math.sin(w.k * (w.dx * x + w.dz * z) - w.w * t);
  return h * waveDamp(x, z);
}
export function waveGLSL() {
  const f = (n) => n.toFixed(6);
  return WAVES.map((w) =>
    `{ float ph=${f(w.k)}*(${f(w.dx)}*p.x+${f(w.dz)}*p.y)-${f(w.w)}*uTime; h+=${f(w.A)}*sin(ph); float c=${f(w.A * w.k)}*cos(ph); g+=vec2(c*${f(w.dx)},c*${f(w.dz)}); }`
  ).join('\n');
}

/* ---------- Seltenheit ---------- */
export const RARITIES = [
  { id: 'common', name: 'Gewöhnlich', color: '#b8c4cc', w: 60, speed: 0.55, erratic: 0.5 },
  { id: 'uncommon', name: 'Ungewöhnlich', color: '#5bd16b', w: 26, speed: 0.75, erratic: 0.7 },
  { id: 'rare', name: 'Selten', color: '#4aa3ff', w: 10, speed: 1.0, erratic: 1.0 },
  { id: 'epic', name: 'Episch', color: '#b36bff', w: 4, speed: 1.3, erratic: 1.4 },
  { id: 'legendary', name: 'Legendär', color: '#ffb62e', w: 1.2, speed: 1.65, erratic: 1.8 },
];

/* ---------- Fische ---------- */
// depth = Wassertiefe in m, kg = Gewicht, price = Preis bei Durchschnittsgewicht
export const FISH = [
  { id: 'sardine', name: 'Sardine', r: 0, depth: [1, 24], kg: [0.04, 0.15], price: 6, c: ['#5a7a96', '#e6eef4'], len: 0.8, h: 0.55 },
  { id: 'perch', name: 'Flussbarsch', r: 0, depth: [1, 7], kg: [0.2, 1.2], price: 14, c: ['#4f6b3a', '#e8d9a0'], len: 0.9, h: 0.85 },
  { id: 'bream', name: 'Brassen', r: 0, depth: [2, 9], kg: [0.5, 3.0], price: 18, c: ['#8a7a58', '#d8d0b8'], len: 1.0, h: 1.0 },
  { id: 'mackerel', name: 'Makrele', r: 0, depth: [5, 16], kg: [0.3, 1.6], price: 24, c: ['#1f6f78', '#dfe9e6'], len: 1.1, h: 0.7 },
  { id: 'trout', name: 'Regenbogenforelle', r: 1, depth: [1, 8], kg: [0.5, 4.0], price: 42, c: ['#6c8a5a', '#f1c9c0'], len: 1.1, h: 0.75 },
  { id: 'bream2', name: 'Goldbrasse', r: 1, depth: [5, 15], kg: [0.6, 3.2], price: 58, c: ['#b0894a', '#f0e2c0'], len: 1.0, h: 0.95 },
  { id: 'seabass', name: 'Wolfsbarsch', r: 1, depth: [6, 18], kg: [1.0, 7.0], price: 76, c: ['#566b7a', '#dce4ea'], len: 1.25, h: 0.8 },
  { id: 'puffer', name: 'Kugelfisch', r: 2, depth: [3, 12], kg: [0.3, 1.4], price: 150, c: ['#c9a63a', '#f4efc9'], len: 0.55, h: 1.3, kind: 'puffer' },
  { id: 'tuna', name: 'Blauflossen-Thun', r: 2, depth: [13, 24], kg: [15, 85], price: 320, c: ['#1b3f66', '#cfd9e2'], len: 1.9, h: 1.0 },
  { id: 'swordfish', name: 'Schwertfisch', r: 3, depth: [16, 24], kg: [40, 150], price: 780, c: ['#3a4f6e', '#d9dee6'], len: 2.3, h: 0.85, kind: 'sword' },
  { id: 'hammer', name: 'Hammerhai', r: 3, depth: [14, 24], kg: [60, 220], price: 1100, c: ['#6b7580', '#eceff1'], len: 2.4, h: 0.8, kind: 'shark' },
  { id: 'koi', name: 'Goldener Koi', r: 4, depth: [1, 6], kg: [2, 7], price: 2000, c: ['#ffb320', '#fff1c4'], len: 1.2, h: 0.9, glow: true },
  { id: 'opah', name: 'Mondfisch (nachts)', r: 4, depth: [17, 24], kg: [80, 220], price: 3400, c: ['#c0463d', '#8fa9d6'], len: 1.5, h: 1.7, night: true, glow: true },
  { id: 'boot', name: 'Alter Stiefel', r: 0, depth: [0, 99], kg: [0.4, 1.0], price: 1, c: ['#4a3a2a', '#2a2018'], junk: true, kind: 'boot' },
  { id: 'can', name: 'Rostige Dose', r: 0, depth: [0, 99], kg: [0.1, 0.3], price: 1, c: ['#8a6a50', '#555'], junk: true, kind: 'can' },
  { id: 'chest', name: 'Schatztruhe', r: 3, depth: [8, 24], kg: [5, 12], price: 900, c: ['#8a5a2a', '#e8c040'], junk: true, kind: 'chest', glow: true },
];
export const FISH_BY_ID = Object.fromEntries(FISH.map((f) => [f.id, f]));

export function fishPrice(def, kg) {
  const avg = (def.kg[0] + def.kg[1]) / 2;
  return Math.max(1, Math.round(def.price * clamp(kg / avg, 0.4, 2.2)));
}

/** Zufälligen Fang für Tiefe/Tageszeit/Glück bestimmen. */
export function rollFish(depth, night, luck, rnd = Math.random) {
  const pool = [];
  let total = 0;
  for (const f of FISH) {
    if (depth < f.depth[0] || depth > f.depth[1]) continue;
    if (f.night && !night) continue;
    let w;
    if (f.id === 'boot' || f.id === 'can') w = 6 / (1 + luck * 0.6);
    else if (f.id === 'chest') w = 1.2 * (1 + luck * 0.3);
    else w = RARITIES[f.r].w * (1 + luck * 0.38 * f.r);
    if (f.id === 'sardine') w *= depth > 12 ? 0.25 : 1;   // Sardinen nicht überall
    pool.push([f, w]); total += w;
  }
  let x = rnd() * total;
  for (const [f, w] of pool) { if ((x -= w) <= 0) return f; }
  return pool[pool.length - 1][0];
}
export function rollWeight(def, rnd = Math.random) {
  const t = Math.pow(rnd(), 1.6);                 // kleine Fische häufiger
  return +(def.kg[0] + (def.kg[1] - def.kg[0]) * t).toFixed(def.kg[1] > 10 ? 1 : 2);
}

/* ---------- Ausrüstung ---------- */
export const UPGRADES = {
  rod: {
    name: 'Angelrute', icon: '🎣', desc: 'Wurfweite & größerer Fangbereich',
    levels: [
      { name: 'Bambusrute', price: 0, reach: 14, bar: 0.22 },
      { name: 'Fiberglas-Rute', price: 250, reach: 22, bar: 0.26 },
      { name: 'Carbon-Rute', price: 1400, reach: 32, bar: 0.30 },
      { name: 'Profi-Rute', price: 6500, reach: 44, bar: 0.34 },
      { name: 'Meisterrute', price: 26000, reach: 60, bar: 0.38 },
      { name: 'Äther-Rute', price: 110000, reach: 82, bar: 0.43 },
    ],
  },
  reel: {
    name: 'Angelrolle', icon: '⚙️', desc: 'Schnelleres Einholen',
    levels: [
      { name: 'Handrolle', price: 0, gain: 1.0 },
      { name: 'Stationärrolle', price: 220, gain: 1.25 },
      { name: 'Multirolle', price: 1000, gain: 1.55 },
      { name: 'Titanrolle', price: 4500, gain: 1.9 },
      { name: 'Präzisionsrolle', price: 18000, gain: 2.35 },
      { name: 'Quantenrolle', price: 70000, gain: 2.9 },
    ],
  },
  bait: {
    name: 'Köder', icon: '🪱', desc: 'Schnellere Bisse & mehr seltene Fische',
    levels: [
      { name: 'Regenwurm', price: 0, wait: 1.0, luck: 0 },
      { name: 'Mais', price: 160, wait: 0.82, luck: 1 },
      { name: 'Garnele', price: 750, wait: 0.66, luck: 2 },
      { name: 'Wobbler', price: 3300, wait: 0.52, luck: 3 },
      { name: 'Premium-Lockstoff', price: 13500, wait: 0.4, luck: 4.5 },
      { name: 'Goldköder', price: 55000, wait: 0.3, luck: 6.5 },
    ],
  },
  line: {
    name: 'Angelschnur', icon: '🧵', desc: 'Weniger Fluchtgefahr beim Drill',
    levels: [
      { name: 'Mono 0,2', price: 0, loss: 1.0 },
      { name: 'Mono 0,3', price: 320, loss: 0.82 },
      { name: 'Geflecht', price: 1600, loss: 0.66 },
      { name: 'Fluorcarbon', price: 7500, loss: 0.5 },
      { name: 'Stahlvorfach', price: 32000, loss: 0.36 },
    ],
  },
  bucket: {
    name: 'Fischeimer', icon: '🪣', desc: 'Mehr Platz für Fänge',
    levels: [
      { name: 'Eimer', price: 0, cap: 8 },
      { name: 'Großer Eimer', price: 140, cap: 16 },
      { name: 'Kühlbox', price: 650, cap: 30 },
      { name: 'Kühltruhe', price: 2800, cap: 55 },
      { name: 'Eisschrank', price: 11000, cap: 100 },
    ],
  },
};
export const UPGRADE_KEYS = Object.keys(UPGRADES);
export const DEFAULT_LEVELS = { rod: 0, reel: 0, bait: 0, line: 0, bucket: 0 };
export const gear = (lv, key) => UPGRADES[key].levels[lv[key]];

export const fmt = (n) => Math.round(n).toLocaleString('de-DE');
