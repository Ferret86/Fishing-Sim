// Stilisierte Natur: GPU-Grasfeld (Einzelhalme), Wiesenblumen, Fluff-Bäume & -Büsche.
// Alles läuft fast vollständig auf der GPU: Halme werden im Vertex-Shader aus einer gebackenen
// Höhen-/Dichtekarte platziert, gebogen, vom Wind bewegt und vom Spieler platt getreten.
import * as THREE from 'three';

/* ------------------------------------------------------------------ Shader-Bausteine */
const NOISE = /* glsl */`
float nHash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(nHash(i), nHash(i+vec2(1,0)), u.x), mix(nHash(i+vec2(0,1)), nHash(i+vec2(1,1)), u.x), u.y); }
`;
const BACKLIGHT = /* glsl */`
{ vec3 Ld = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  vec3 Vd = normalize(-vViewPosition);
  float back = pow(clamp(dot(Vd, Ld), 0.0, 1.0), 3.0);
  outgoingLight += diffuseColor.rgb * uSunColor * uSunI * back * TRANS_K; }
`;

/* ------------------------------------------------------------------ Dichtekarte */
function vnoiseJS(x, y) {
  const h = (a, b) => { let n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const segDist = (px, pz, ax, az, bx, bz) => { const vx = bx - ax, vz = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz))); return Math.hypot(px - ax - vx * t, pz - az - vz * t); };

/**
 * Backt Höhe (R), Grasdichte (G), Trockenheit (B) und Blumendichte (A) in eine HalfFloat-Textur.
 */
export function bakeGrassMap({ terrainH, waterDist, region, res = 1024, avoid = () => 0, paths = [] }) {
  const [x0, z0, x1, z1] = region, W = res, H = res, sx = (x1 - x0) / W, sz = (z1 - z0) / H;
  const hgt = new Float32Array(W * H), wds = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * sx, z = z0 + (j + 0.5) * sz, k = j * W + i;
    hgt[k] = terrainH(x, z); wds[k] = waterDist(x, z);
  }
  const data = new Uint16Array(W * H * 4), tf = THREE.DataUtils.toHalfFloat, sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, x = x0 + (i + 0.5) * sx, z = z0 + (j + 0.5) * sz, h = hgt[k];
    const hx = (hgt[j * W + Math.min(W - 1, i + 1)] - hgt[j * W + Math.max(0, i - 1)]) / (2 * sx);
    const hz = (hgt[Math.min(H - 1, j + 1) * W + i] - hgt[Math.max(0, j - 1) * W + i]) / (2 * sz);
    const slope = Math.hypot(hx, hz), inl = -wds[k];
    let g = sm(0.55, 1.2, h) * sm(1.6, 4.5, inl) * (1 - sm(0.75, 1.15, slope)) * (1 - sm(28, 36, h));
    let pd = 99; for (const p of paths) for (let q = 0; q < p.length - 1; q++) pd = Math.min(pd, segDist(x, z, p[q][0], p[q][1], p[q + 1][0], p[q + 1][1]));
    const path = 1 - sm(0.6, 1.7, pd);
    g *= (1 - 0.88 * path) * (1 - avoid(x, z));
    const n1 = vnoiseJS(x * 0.035, z * 0.035), n2 = vnoiseJS(x * 0.11 + 7, z * 0.11 - 3);
    const dry = Math.min(1, Math.max(0, (1 - sm(3, 9, inl)) * 0.7 + path * 0.6 + sm(0.62, 0.85, n2) * 0.35 + sm(18, 30, h) * 0.4));
    const flowers = g * sm(0.52, 0.78, n1 * 0.75 + n2 * 0.25) * (1 - path);
    data[k * 4] = tf(h); data[k * 4 + 1] = tf(g); data[k * 4 + 2] = tf(dry); data[k * 4 + 3] = tf(flowers);
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.generateMipmaps = false; tex.needsUpdate = true;
  return { tex, min: new THREE.Vector2(x0, z0), size: new THREE.Vector2(x1 - x0, z1 - z0) };
}

/* ------------------------------------------------------------------ Gras */
function bladeGeometry(segs) {
  // position.x = Seite (-1/1, 0 = Spitze), position.y = t entlang des Halms
  const pos = [], idx = [];
  for (let r = 0; r < segs; r++) { const t = r / segs; pos.push(-1, t, 0, 1, t, 0); }
  pos.push(0, 1, 0);
  for (let r = 0; r < segs - 1; r++) { const a = r * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
  const l = (segs - 1) * 2; idx.push(l, l + 1, segs * 2);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  return g;
}

function instanceCells(n, seed = 1) {
  // gleichmäßig gestreut (jittered grid) und danach gemischt -> instanceCount reduziert Dichte gleichmäßig
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const G = Math.ceil(Math.sqrt(n)), a = new Float32Array(n * 4), order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let k = 0; k < n; k++) { const i = order[k]; a[k * 4] = ((i % G) + rnd()) / G; a[k * 4 + 1] = (Math.floor(i / G) + rnd()) / G; a[k * 4 + 2] = rnd(); a[k * 4 + 3] = rnd(); }
  return new THREE.InstancedBufferAttribute(a, 4);
}

export function createGrass({ map, shared, colors }) {
  const U = {
    uHMap: { value: map.tex }, uHMin: { value: map.min }, uHSize: { value: map.size },
    uC0: { value: new THREE.Color(colors.base) }, uC1: { value: new THREE.Color(colors.mid) }, uC2: { value: new THREE.Color(colors.tip) }, uCDry: { value: new THREE.Color(colors.dry) },
    ...shared,
  };
  const layers = [];
  function layer({ n, segs, T, fade, width, height, seed }) {
    const g = bladeGeometry(segs); g.setAttribute('aP', instanceCells(n, seed)); g.instanceCount = n;
    const LU = { uT: { value: T }, uFade: { value: new THREE.Vector4(...fade) }, uDens: { value: 1 }, uWidth: { value: width }, uHeight: { value: height } };
    const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.58, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, LU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 aP;
uniform sampler2D uHMap; uniform vec2 uHMin, uHSize, uWind; uniform vec3 uPl; uniform vec4 uFade; uniform float uTime, uT, uDens, uWidth, uHeight;
uniform vec3 uC0, uC1, uC2, uCDry;
varying vec3 vGC; varying float vT;
vec3 gPos;
${NOISE}`)
        .replace('#include <beginnormal_vertex>', `vec3 objectNormal;
{
  vec2 cell = aP.xy * uT;
  vec2 wxz = cell + uT * floor((cameraPosition.xz - cell) / uT + 0.5);
  vec4 hm = textureLod(uHMap, (wxz - uHMin) / uHSize, 0.0);
  float dist = distance(wxz, cameraPosition.xz);
  float h1 = fract(aP.z * 13.37 + aP.w * 7.13), h2 = fract(aP.w * 91.7 + aP.z * 3.1);
  float dens = hm.g * (1.0 - smoothstep(uFade.x, uFade.y, dist)) * smoothstep(uFade.z, uFade.w, dist) * uDens;
  float alive = step(aP.z, dens);
  float pn = vnoise(wxz * 0.09) * 0.65 + vnoise(wxz * 0.31) * 0.35;
  float H = mix(0.2, 0.52, aP.w * aP.w) * mix(0.7, 1.3, pn) * uHeight * mix(0.5, 1.0, hm.g) * mix(1.0, 0.75, hm.b) * alive;
  float W = uWidth * mix(0.75, 1.3, h1);
  float ang = h2 * 6.2832; vec2 F = vec2(cos(ang), sin(ang));
  vec2 wd = normalize(uWind);
  float gust = vnoise(wxz * 0.045 - wd * uTime * 0.55) * 0.7 + vnoise(wxz * 0.13 - wd * uTime * 1.2) * 0.3;
  float flutter = sin(uTime * 3.1 + h1 * 12.0 + wxz.x * 0.7) * 0.07 * (0.5 + gust);
  vec2 bd = normalize(F * 0.55 + wd * (0.35 + gust * 1.3));
  float bend = 0.22 + 0.35 * h1 + gust * 0.95 + flutter;
  // Platt-Treten durch den Spieler
  vec2 away = wxz - uPl.xz; float pd = length(away);
  float pf = (1.0 - smoothstep(0.25, 1.4, pd)) * step(abs(hm.r - uPl.y), 2.0);
  bd = normalize(mix(bd, away / max(pd, 1e-3), pf)); bend = mix(bend, 1.45, pf);
  float t = position.y, side = position.x, b = max(bend, 0.001);
  float bx = H * (1.0 - cos(b * t)) / b, by = H * sin(b * t) / b;
  vec3 S = vec3(-bd.y, 0.0, bd.x), D = vec3(bd.x, 0.0, bd.y);
  float w = W * (1.0 - pow(t, 1.35));
  vec3 pos = vec3(wxz.x, hm.r - 0.04, wxz.y) + D * bx + vec3(0.0, by, 0.0) + S * side * w;
  vec3 Tn = normalize(D * sin(b * t) + vec3(0.0, cos(b * t), 0.0));
  vec3 Nf = normalize(cross(S, Tn));
  // Halm wird breiter, wenn man auf die Kante schaut (wirkt voller)
  vec3 V = normalize(cameraPosition - pos);
  pos += S * side * w * (1.0 - abs(dot(Nf, V))) * 0.9;
  objectNormal = normalize(mix(normalize(Nf + S * side * 0.6), vec3(0.0, 1.0, 0.0), 0.42));
  gPos = pos;
  vec3 tipC = mix(uC2, uCDry, clamp(hm.b * 0.9 + (1.0 - pn) * 0.2, 0.0, 1.0));
  vec3 midC = mix(uC1, mix(uC1, uCDry, 0.5), hm.b * 0.6);
  vec3 col = t < 0.5 ? mix(uC0, midC, t * 2.0) : mix(midC, tipC, (t - 0.5) * 2.0);
  col *= mix(0.82, 1.14, h1) * mix(0.45, 1.0, smoothstep(0.0, 0.6, t));
  col += gust * 0.07 * t * vec3(0.85, 1.0, 0.55);
  vGC = col; vT = t;
}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vGC; varying float vT; uniform vec3 uSunDir, uSunColor; uniform float uSunI;`)
        .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
        .replace('#include <color_fragment>', 'diffuseColor.rgb = vGC;')
        .replace('#include <opaque_fragment>', BACKLIGHT.replace('TRANS_K', '(0.35 + 0.75 * vT) * 0.85') + '#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => 'grassfield';
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false;
    mesh.userData.full = n; layers.push({ mesh, LU, n });
    return mesh;
  }
  const near = layer({ n: 150000, segs: 5, T: 56, fade: [22, 27, -1, 0], width: 0.05, height: 1.0, seed: 3 });
  const far = layer({ n: 70000, segs: 2, T: 180, fade: [62, 88, 20, 26], width: 0.11, height: 0.95, seed: 7 });
  return {
    meshes: [near, far], uniforms: U,
    setQuality(q) {
      const f = [0.32, 0.62, 1][q];
      layers[0].mesh.geometry.instanceCount = Math.floor(layers[0].n * f);
      layers[0].LU.uWidth.value = 0.05 / Math.sqrt(f) * (q === 2 ? 1 : 0.92);
      layers[1].mesh.geometry.instanceCount = Math.floor(layers[1].n * [0.5, 0.8, 1][q]);
      layers[1].LU.uFade.value.set([40, 52, 62][q], [58, 74, 88][q], 20, 26);
    },
  };
}

/* ------------------------------------------------------------------ Wiesenblumen */
export function createFlowers({ map, shared, n = 14000 }) {
  // 4 Vertices Stiel + 4 Vertices Blüte, beide kamerazugewandt
  const pos = [], part = [], idx = [];
  for (let p = 0; p < 2; p++) {
    const b = p * 4; pos.push(-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0); part.push(p, p, p, p); idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setIndex(idx);
  g.setAttribute('aP', instanceCells(n, 11)); g.instanceCount = n;
  const U = { uHMap: { value: map.tex }, uHMin: { value: map.min }, uHSize: { value: map.size }, uT: { value: 64 }, ...shared };
  const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.6 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 aP; attribute float aPart;
uniform sampler2D uHMap; uniform vec2 uHMin, uHSize, uWind; uniform vec3 uPl; uniform float uTime, uT;
varying vec3 vFC; varying vec2 vFUv; varying float vPart;
vec3 gPos;
${NOISE}`)
      .replace('#include <beginnormal_vertex>', `vec3 objectNormal;
{
  vec2 cell = aP.xy * uT;
  vec2 wxz = cell + uT * floor((cameraPosition.xz - cell) / uT + 0.5);
  vec4 hm = textureLod(uHMap, (wxz - uHMin) / uHSize, 0.0);
  float dist = distance(wxz, cameraPosition.xz);
  float alive = step(aP.z, hm.a * 1.6) * (1.0 - smoothstep(38.0, 56.0, dist));
  vec2 away = wxz - uPl.xz; float pf = (1.0 - smoothstep(0.3, 1.2, length(away))) * step(abs(hm.r - uPl.y), 2.0);
  float Hs = mix(0.2, 0.44, aP.w) * alive * (1.0 - 0.6 * pf);
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 wd = normalize(uWind);
  float gust = vnoise(wxz * 0.045 - wd * uTime * 0.55);
  vec3 sway = vec3(wd.x, 0.0, wd.y) * (0.05 + gust * 0.14) * Hs + vec3(sin(uTime * 2.3 + aP.z * 20.0), 0.0, cos(uTime * 1.9 + aP.w * 17.0)) * 0.02 + vec3(away.x, 0.0, away.y) * pf * 0.25;
  vec3 base = vec3(wxz.x, hm.r - 0.03, wxz.y);
  vec3 hR = normalize(vec3(camR.x, 0.0, camR.z));
  vec3 pos;
  if (aPart < 0.5) { pos = base + hR * position.x * 0.012 * alive + vec3(0.0, position.y * Hs, 0.0) + sway * position.y * position.y; objectNormal = vec3(0.0, 1.0, 0.0); }
  else { float sz = mix(0.055, 0.1, fract(aP.z * 31.0)) * alive; pos = base + vec3(0.0, Hs, 0.0) + sway + (camR * position.x + camU * (position.y * 2.0 - 1.0)) * sz; objectNormal = normalize(vec3(0.0, 1.0, 0.0) + (cameraPosition - pos) * 0.05); }
  gPos = pos;
  float c = fract(aP.w * 57.31 + aP.z * 11.7);
  vec3 col = c < 0.3 ? vec3(0.95, 0.94, 0.88) : c < 0.52 ? vec3(1.0, 0.78, 0.12) : c < 0.7 ? vec3(0.98, 0.45, 0.62) : c < 0.86 ? vec3(0.62, 0.5, 0.95) : vec3(0.35, 0.6, 1.0);
  vFC = aPart < 0.5 ? vec3(0.18, 0.42, 0.08) : pow(col, vec3(2.2));
  vFUv = vec2(position.x * 0.5 + 0.5, position.y); vPart = aPart;
}`)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vFC; varying vec2 vFUv; varying float vPart;`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
vec3 fcol = vFC;
if (vPart > 0.5) { vec2 q = vFUv * 2.0 - 1.0; float r = length(q), a = atan(q.y, q.x);
  float petal = 0.62 + 0.38 * abs(cos(a * 2.5));
  if (r > petal) discard;
  if (r < 0.28) fcol = vec3(1.0, 0.72, 0.08); else fcol *= 0.85 + 0.25 * (1.0 - r); }`)
      .replace('#include <color_fragment>', 'diffuseColor.rgb = fcol;');
  };
  m.customProgramCacheKey = () => 'flowers';
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.receiveShadow = true;
  return { mesh, setQuality(q) { g.instanceCount = Math.floor(n * [0.35, 0.7, 1][q]); } };
}

/* ------------------------------------------------------------------ Fluff-Bäume */
function mulberry(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Kamerazugewandte Blätter-Cards auf/in den Kronen-Blobs (Kugel-Normalen => weiche, flauschige Beleuchtung). */
export function buildCards(blobs, crown, k, sizeK, seed = 1) {
  const rng = mulberry(seed);
  const P = [], N = [], A = [], C = [], UV = [], I = [];
  let v = 0, top = -1e9, bot = 1e9;
  for (const b of blobs) { top = Math.max(top, b[1] + b[3] * b[4]); bot = Math.min(bot, b[1] - b[3] * b[4]); }
  for (const [bx, by, bz, r, sy] of blobs) {
    const n = Math.max(3, Math.round(k * r * r));
    for (let i = 0; i < n; i++) {
      const fy = 1 - (2 * (i + 0.5)) / n, rr0 = Math.sqrt(1 - fy * fy), th = i * 2.39996 + rng() * 0.6;
      const dx = Math.cos(th) * rr0, dy = fy, dz = Math.sin(th) * rr0;
      const depth = 0.5 + 0.45 * Math.sqrt(rng());
      const cx = bx + dx * r * depth, cy = by + dy * r * depth * sy, cz = bz + dz * r * depth;
      let nx = dx, ny = dy / Math.max(sy, 0.3), nz = dz;
      const gx = cx - crown[0], gy = cy - crown[1], gz = cz - crown[2], gl = Math.hypot(gx, gy, gz) || 1;
      nx = nx * 0.7 + (gx / gl) * 0.3; ny = ny * 0.7 + (gy / gl) * 0.3 + 0.08; nz = nz * 0.7 + (gz / gl) * 0.3;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      const ao = Math.min(1, 0.32 + 0.68 * ((depth - 0.5) / 0.45) * (0.55 + 0.45 * (dy * 0.5 + 0.5)));
      const hN = (cy - bot) / Math.max(0.01, top - bot);
      const size = r * sizeK * (0.8 + 0.45 * rng()), rot = rng() * 6.2832, rnd = rng();
      for (const [ox, oy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        P.push(cx, cy, cz); N.push(nx, ny, nz); A.push(ox, oy, size, rot); C.push(ao, hN, rnd); UV.push(ox * 0.5 + 0.5, oy * 0.5 + 0.5);
      }
      I.push(v, v + 1, v + 2, v, v + 2, v + 3); v += 4;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aC', new THREE.Float32BufferAttribute(A, 4)); g.setAttribute('aF', new THREE.Float32BufferAttribute(C, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I); g.computeBoundingSphere();
  return g;
}

const CARD_VERT = /* glsl */`
vec3 transformed = vec3(position);
{
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float cs = cos(aC.w), sn = sin(aC.w);
  vec2 o = vec2(aC.x * cs - aC.y * sn, aC.x * sn + aC.y * cs) * aC.z;
  mat3 M = mat3(modelMatrix);
#ifdef USE_INSTANCING
  M = M * mat3(instanceMatrix);
  vec3 ip = vec3(instanceMatrix[3]);
#else
  vec3 ip = vec3(0.0);
#endif
  transformed += inverse(M) * (camR * o.x + camU * o.y);
  float w = sin(uTime * 1.25 + ip.x * 0.21 + ip.z * 0.17) + 0.45 * sin(uTime * 2.7 + ip.x * 0.8 + position.y);
  transformed.x += w * 0.022 * position.y; transformed.z += cos(uTime * 1.1 + ip.z * 0.3) * 0.016 * position.y;
  transformed += vec3(sin(uTime * 3.0 + aF.z * 30.0), 0.0, cos(uTime * 2.6 + aF.z * 22.0)) * 0.03;
}`;

export function fluffMaterial({ tex, shared, lit, shadow, top, trans = 0.55 }) {
  const U = { uLit: { value: new THREE.Color(lit) }, uShadow: { value: new THREE.Color(shadow) }, uTop: { value: new THREE.Color(top) }, ...shared };
  const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.75, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute vec4 aC; attribute vec3 aF; uniform float uTime; uniform vec3 uLit, uShadow, uTop; varying vec3 vFC;`)
      .replace('#include <begin_vertex>', CARD_VERT + `
vFC = mix(uShadow, uLit, aF.x) + uTop * smoothstep(0.55, 1.0, aF.y) * aF.x * 0.6;
vFC *= 0.9 + 0.2 * aF.z;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vFC; uniform vec3 uSunDir, uSunColor; uniform float uSunI;`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vFC * 1.25;')
      .replace('#include <opaque_fragment>', BACKLIGHT.replace('TRANS_K', trans.toFixed(2)) + '#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'fluff';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5, side: THREE.DoubleSide });
  depth.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = shared.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aC; attribute vec3 aF; uniform float uTime;')
      .replace('#include <begin_vertex>', CARD_VERT);
  };
  depth.customProgramCacheKey = () => 'fluffdepth';
  return { material: m, depth };
}

/**
 * Wald aus Fluff-Bäumen mit drei Entfernungsstufen (Cards-Dichte + Stamm nur nah/mittel).
 * types: [{ trunkParts, blobs, crown, mat, depth, weight }]
 */
export function createFluffForest({ types, trees, parent }) {
  const tmp = new THREE.Object3D(), M = new THREE.Matrix4(), col = new THREE.Color();
  const LODK = [[9.5, 0.62], [3.2, 0.95], [0.95, 1.55]];
  const sets = types.map((T, ti) => {
    const cnt = Math.max(1, trees.filter((t) => t.type === ti).length);
    const cards = LODK.map(([k, s], li) => {
      const g = buildCards(T.blobs, T.crown, k, s, 17 + ti * 7 + li);
      const im = new THREE.InstancedMesh(g, T.mat, cnt); im.customDepthMaterial = T.depth; im.castShadow = li === 0; im.receiveShadow = true; im.frustumCulled = false; im.count = 0; parent.add(im);
      return im;
    });
    const trunks = [0, 1].map((li) => T.trunkParts.map((p) => { const im = new THREE.InstancedMesh(p.geometry, p.material, cnt); im.castShadow = li === 0; im.receiveShadow = true; im.frustumCulled = false; im.count = 0; parent.add(im); return { im, m: p.matrix }; }));
    return { cards, trunks };
  });
  const last = { x: 1e9, z: 1e9 };
  const api = {
    q: 2, dirty: true,
    update(cp) {
      if (!this.dirty && Math.hypot(cp.x - last.x, cp.z - last.z) < 24) return;
      this.dirty = false; last.x = cp.x; last.z = cp.z;
      const q = this.q, rN = [36, 55, 75][q], rM = [120, 170, 230][q], lim = Math.floor(trees.length * [0.55, 0.82, 1][q]);
      const used = sets.map(() => [0, 0, 0]);
      for (let i = 0; i < lim; i++) {
        const t = trees[i], S = sets[t.type], u = used[t.type];
        const d = Math.hypot(t.x - cp.x, t.z - cp.z), li = d < rN ? 0 : d < rM ? 1 : 2;
        tmp.position.set(t.x, t.y, t.z); tmp.rotation.set(0, t.ry, 0); tmp.scale.set(t.sc, t.sc * t.sy, t.sc); tmp.updateMatrix();
        col.setRGB(t.tint[0], t.tint[1], t.tint[2]);
        S.cards[li].setMatrixAt(u[li], tmp.matrix); S.cards[li].setColorAt(u[li], col);
        if (li < 2) for (const tp of S.trunks[li]) tp.im.setMatrixAt(u[li], M.copy(tmp.matrix).multiply(tp.m));
        u[li]++;
      }
      sets.forEach((S, ti) => {
        S.cards.forEach((im, li) => { im.count = used[ti][li]; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; if (li === 0) im.castShadow = q > 0; });
        S.trunks.forEach((arr, li) => arr.forEach((tp) => { tp.im.count = used[ti][li]; tp.im.instanceMatrix.needsUpdate = true; }));
      });
    },
  };
  return api;
}

/** Statische Fluff-Büsche (nur Cards, nahe Qualität) */
export function createFluffBushes({ types, spots, parent }) {
  const tmp = new THREE.Object3D(), col = new THREE.Color();
  types.forEach((T, ti) => {
    const list = spots.filter((s) => s.type === ti); if (!list.length) return;
    const g = buildCards(T.blobs, T.crown, 16, 0.72, 99 + ti);
    const im = new THREE.InstancedMesh(g, T.mat, list.length); im.customDepthMaterial = T.depth; im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
    list.forEach((s, i) => { tmp.position.set(s.x, s.y, s.z); tmp.rotation.set(0, s.ry, 0); tmp.scale.setScalar(s.sc); tmp.updateMatrix(); im.setMatrixAt(i, tmp.matrix); im.setColorAt(i, col.setRGB(...s.tint)); });
    parent.add(im);
  });
}
