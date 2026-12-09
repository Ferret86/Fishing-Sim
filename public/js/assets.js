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
  pebble: 'SM_Pebble', driftwood: 'SM_Driftwood', crate: 'SM_Crate', barrel: 'SM_Barrel', stall: 'SM_FishStall', lamp: 'SM_LampPost',
};
for (const [k, v] of Object.entries(FISH_FILES)) FILES['fish_' + k] = `SM_Fish_${v}_LOD2`;

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (key) => new Promise((res) => loader.load(BASE + FILES[key] + '.glb', (g) => {
  const root = g.scene; root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.name.startsWith('UCX_')) o.visible = false; } });
  cache.set(key, root); res(true);
}, undefined, () => res(false)));

/** Lädt alles (parallel). Wirft nie. */
export async function loadAssets(keys = Object.keys(FILES), onProgress) {
  let n = 0;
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
