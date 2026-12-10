// Lädt die in Blender erzeugten, komprimierten GLB-Modelle (meshopt + WebP). Fällt still auf prozedurale Meshes zurück.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const BASE = '/assets/models/';
const cache = new Map();
export const assetU = { uTime: { value: 0 } };
export const tickAssets = (t) => { assetU.uTime.value = t; };

const FISH_FILES = {
  sardine: 'Sardine', perch: 'Perch', bream: 'Bream', mackerel: 'Mackerel', trout: 'Trout', bream2: 'Bream2', seabass: 'Seabass',
  puffer: 'Puffer', tuna: 'Tuna', swordfish: 'Swordfish', hammer: 'Hammer', koi: 'Koi', opah: 'Opah',
};
const FILES = {
  bobber: 'SM_Bobber', boot: 'SM_Boot', can: 'SM_Can', chest: 'SM_Chest', boat: 'SM_Rowboat', palm: 'SM_PalmTree',
  rockA: 'SM_Rock_A', rockB: 'SM_Rock_B', rockC: 'SM_Rock_C', gull: 'SM_Seagull', shellA: 'SM_Shell_Scallop', shellB: 'SM_Shell_Spiral',
  pineA: 'SM_Pine_A', pineA1: 'SM_Pine_A_LOD1', pineB: 'SM_Pine_B', pineB1: 'SM_Pine_B_LOD1', birchA: 'SM_Birch_A', birchA1: 'SM_Birch_A_LOD1', birchB: 'SM_Birch_B', birchB1: 'SM_Birch_B_LOD1',
  shrub: 'SM_Shrub', fern: 'SM_Fern', tuft: 'SM_GrassTuft', tuftDry: 'SM_GrassDry', reed: 'SM_Reed', seagrassA: 'SM_Seagrass_A', seagrassB: 'SM_Seagrass_B', kelp: 'SM_Kelp', cliffA: 'SM_Cliff_A', cliffB: 'SM_Cliff_B',
  angler: 'SM_Angler', rod: 'SM_FishingRod',
  fluffOakA: 'SM_Fluff_Oak_A', fluffOakB: 'SM_Fluff_Oak_B', fluffRound: 'SM_Fluff_Round', fluffPineA: 'SM_Fluff_Pine_A', fluffPineB: 'SM_Fluff_Pine_B', fluffBushA: 'SM_Fluff_Bush_A', fluffBushB: 'SM_Fluff_Bush_B',
  pebble: 'SM_Pebble', driftwood: 'SM_Driftwood', crate: 'SM_Crate', barrel: 'SM_Barrel', stall: 'SM_FishStall', lamp: 'SM_LampPost',
};
for (const [k, v] of Object.entries(FISH_FILES)) FILES['fish_' + k] = `SM_Fish_${v}_LOD2`;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (key) => new Promise((res) => loader.load(BASE + FILES[key] + '.glb', (g) => {
  const root = g.scene; root.traverse((o) => { if (o.isMesh) {
    const mt = o.material; if (mt) { if (mt.sheen !== undefined) mt.sheen = 0; if (mt.map && mt.transparent && /Pine|Birch|Bush|Fern|Foliage|Grass|Seagrass|Kelp|Reed|Frond|Shrub|Needle/.test(mt.name)) { mt.transparent = false; mt.alphaTest = 0.5; mt.depthWrite = true; mt.alphaToCoverage = true; } } o.castShadow = true; o.receiveShadow = true; if (o.name.startsWith('UCX_')) o.visible = false; } });
  cache.set(key, root); res(true);
}, undefined, () => res(false)));

export const imposters = {};
const texLoader = new THREE.TextureLoader();
const loadImp = (name) => new Promise((res) => texLoader.load(BASE + name + '.webp', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; imposters[name] = t; res(); }, undefined, () => res()));
export const terrainTex = {};
const loadTer = (n) => new Promise((res) => texLoader.load('/assets/tex/ter_' + n + '.jpg', (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; terrainTex[n] = t; res(); }, undefined, () => res()));

export const fluffTex = {};
const loadFluff = (n) => new Promise((res) => texLoader.load('/assets/tex/' + n + '.webp', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; fluffTex[n] = t; res(); }, undefined, () => res()));
/** Root-Objekt eines Modells (für userData/Extras) */
export const modelRoot = (k) => cache.get(k) || null;

/** Lädt alles (parallel). Wirft nie. */
export async function loadAssets(keys = Object.keys(FILES), onProgress) {
  let n = 0;
  await Promise.all([...['SM_Pine_A', 'SM_Pine_B', 'SM_Birch_A', 'SM_Birch_B'].flatMap((b) => [0, 1].map((i) => loadImp(`${b}_imp_${i}`))), ...['grass', 'rock', 'sand', 'forest'].map(loadTer), ...['fluff_leaf', 'fluff_needle'].map(loadFluff)]);
  await Promise.all(keys.map((k) => load(k).then(() => onProgress && onProgress(++n / keys.length))));
}
export const hasModel = (k) => cache.has(k);
export const modelBox = (k) => new THREE.Box3().setFromObject(cache.get(k));

/** Klon (teilt Geometrie + Material) */
export function cloneModel(k) { const m = cache.get(k); return m ? m.clone(true) : null; }

/** Alle Meshes eines Modells -> {geometry, material, matrix} für InstancedMesh */
export function meshParts(k) {
  const root = cache.get(k); if (!root) return null;
  root.updateWorldMatrix(true, true);
  const parts = [];
  root.traverse((o) => { if (o.isMesh && o.visible) parts.push({ geometry: o.geometry, material: o.material, matrix: o.matrixWorld.clone() }); });
  return parts;
}

const wiggled = new Set();
function addWiggle(mat, len, amp) {
  if (wiggled.has(mat)) return; wiggled.add(mat);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev && prev(sh, r);
    sh.uniforms.uTime = assetU.uTime; sh.uniforms.uLen = { value: len }; sh.uniforms.uAmp = { value: amp };
    sh.vertexShader = 'uniform float uTime,uLen,uAmp;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
       float tk = smoothstep(0.25, -0.5, position.z / uLen);
       transformed.x += sin(uTime * 7.0 - position.z * 9.0 / uLen) * uAmp * uLen * (0.15 + tk) * 0.5;`);
  };
  mat.customProgramCacheKey = () => 'wig';
  mat.needsUpdate = true;
}

/** Fisch-Modell in Spiel-Länge def.len, Kopf nach +Z. */
export function fishFromAsset(def) {
  const key = 'fish_' + def.id;
  if (!cache.has(key)) return null;
  const g = new THREE.Group();
  const m = cloneModel(key);
  const bb = new THREE.Box3().setFromObject(m), sz = bb.getSize(new THREE.Vector3());
  const s = def.len / Math.max(sz.z, 1e-3);
  m.scale.setScalar(s);
  m.position.set(0, 0, 0).sub(bb.getCenter(new THREE.Vector3()).multiplyScalar(s)); // zentrieren
  m.traverse((o) => { if (o.isMesh) { addWiggle(o.material, sz.z * s / s, 0.05 / 1); o.frustumCulled = true; } });
  g.add(m); g.userData.size = def.len; g.userData.glb = true;
  return g;
}

/** Skaliertes, am Boden/Mittelpunkt ausgerichtetes Props-Modell */
export function propFromAsset(k, scale = 1) {
  const m = cloneModel(k); if (!m) return null;
  const g = new THREE.Group(); m.scale.setScalar(scale); g.add(m); return g;
}
