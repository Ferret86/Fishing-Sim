import * as THREE from 'three';
import { hasModel, meshParts, cloneModel, propFromAsset, imposters, terrainTex, fluffTex, modelRoot } from './assets.js';
import { bakeGrassMap, createGrass, createFlowers, fluffMaterial, createFluffForest, createFluffBushes } from './nature.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { terrainH, shoreZ, waterDist, waterDistGLSL, LAKE, waveH, waveDamp, waveGLSL, DOCK, MARKET, smooth, lerp, clamp, DAY_LENGTH } from './data.js';
import { Avatar, makeLabel } from './models.js';

const V3 = (r, g, b) => new THREE.Color(r, g, b);
const rnd = (a, b) => a + Math.random() * (b - a);

/* ====================== Shader: Ozean ====================== */
const WATER_VERT = /* glsl */`
uniform float uTime;
varying vec3 vWorld; varying vec3 vN; varying float vDepth;
float shoreZ(float x){ return -22.0 + 6.0*sin(x*0.04) + 3.0*sin(x*0.11+1.0); }
${waterDistGLSL()}
void main(){
  vec4 wp = modelMatrix * vec4(position,1.0);
  vec2 p = wp.xz;
  float depth = clamp(waterDist(p)*0.25, 0.0, 14.0);
  float damp = 0.25 + 0.75*smoothstep(0.0,3.0,depth);
  float h = 0.0; vec2 g = vec2(0.0);
  ${waveGLSL()}
  float fade = 1.0 - smoothstep(250.0, 316.0, max(abs(position.x), abs(position.z)));
  wp.y += h*damp*fade; g *= damp*fade;
  vWorld = wp.xyz; vN = normalize(vec3(-g.x, 1.0, -g.y)); vDepth = depth;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
// kleine Wellen: pro Fragment (aliasing-frei, distanzabhängig ausgeblendet)
const SMALL = [[0.8, 0.6, 2.8], [-0.5, 0.9, 2.0], [0.3, -1.0, 1.5], [1.0, 0.2, 1.05], [-0.9, -0.4, 0.75], [0.1, 1.0, 0.52], [-0.7, 0.7, 0.36]];
const smallGLSL = SMALL.map(([dx, dz, L], i) => {
  const l = Math.hypot(dx, dz), k = (2 * Math.PI) / L, A = L * 0.0105, w = Math.sqrt(9.8 * k) * 0.7;
  const f = (n) => n.toFixed(5);
  return `{ vec2 d=vec2(${f(dx / l)},${f(dz / l)}); float ph=${f(k)}*dot(d,p)-${f(w)}*uTime+${(i * 1.7).toFixed(2)}; float fd=exp(-dist*${f(k * 0.011)}); g2+=d*${f(A * k)}*cos(ph)*fd; }`;
}).join('\n');
const WATER_FRAG = /* glsl */`
uniform samplerCube uEnv; uniform vec3 uSunDir, uSunColor, uFogColor, uShallow, uDeep;
uniform float uTime, uFog, uLight, uSunI;
varying vec3 vWorld; varying vec3 vN;
float shoreZ(float x){ return -22.0 + 6.0*sin(x*0.04) + 3.0*sin(x*0.11+1.0); }
${waterDistGLSL()}
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }
void main(){
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam/dist;
  vec2 p = vWorld.xz; vec2 g2 = vec2(0.0);
  ${smallGLSL}
  // Wind-Kräuselung (Kapillarwellen)
  vec2 q = p*3.1 + vec2(uTime*0.6,-uTime*0.45);
  float e = 0.05;
  vec2 cap = vec2(vnoise(q+vec2(e,0.))-vnoise(q-vec2(e,0.)), vnoise(q+vec2(0.,e))-vnoise(q-vec2(0.,e)))/(2.0*e) * 0.035 * exp(-dist*0.03);
  vec3 n = normalize(vN + vec3(-g2.x-cap.x, 0.0, -g2.y-cap.y));

  float depth = clamp(waterDist(vWorld.xz)*0.25, 0.0, 24.0);
  float cosT = clamp(dot(n, V), 0.0, 1.0);
  float fres = clamp(0.02 + 0.98*pow(1.0-cosT, 5.0), 0.0, 1.0);
  vec3 R = reflect(-V, n); R.y = abs(R.y);
  vec3 refl = textureLod(uEnv, R, clamp(dist*0.012, 0.0, 3.0)).rgb;

  // Lichtabsorption: Wasserfarbe aus Tiefe, Alpha = Durchsichtigkeit zum Grund
  float path = depth / max(V.y, 0.25);
  vec3 body = mix(uShallow, uDeep, 1.0 - exp(-depth*0.16)) * uLight;
  float crest = smoothstep(0.0, 0.5, vWorld.y);
  float facing = pow(max(dot(n, normalize(uSunDir + vec3(0.0,0.5,0.0))),0.0), 4.0);
  body += uShallow * (crest*0.32 + facing*0.12*uSunI) * uLight;
  float alpha = clamp(1.0 - exp(-path*0.22), 0.14, 0.97);

  vec3 col = mix(body, refl*0.9, fres);
  // GGX-Sonnenreflexion
  vec3 L = uSunDir; vec3 H = normalize(L+V); float NdH = max(dot(n,H),0.0), NdL = max(dot(n,L),0.0);
  float a = 0.05 + dist*0.00008, a2 = a*a, dd = NdH*NdH*(a2-1.0)+1.0;
  float D = a2/(3.14159*dd*dd);
  col += uSunColor * uSunI * min(D*0.0045, 40.0) * NdL * (0.25+0.75*fres);

  // Schaum: Wellenkämme (Steilheit + Höhe) und Brandung
  float slope = length(vN.xz);
  float fm = fbm(p*1.7 + vec2(uTime*0.15, -uTime*0.1));
  float crestFoam = smoothstep(0.16, 0.36, slope*1.6 + vWorld.y*0.55 - 0.1) * smoothstep(0.42, 0.7, fm + slope*0.4);
  float wash = 0.5+0.5*sin(depth*13.0 - uTime*2.1 + fm*6.0);
  float shoreFoam = (1.0 - smoothstep(0.0, 1.3, depth + (fm-0.5)*0.8)) * (0.45+0.55*wash) ;
  float foam = clamp(crestFoam*0.85*smoothstep(1.5,4.0,depth) + shoreFoam*smoothstep(0.25,0.7,fm+0.2), 0.0, 1.0);
  vec3 foamCol = vec3(0.93,0.97,1.0)*(0.12+0.88*uLight) * (0.85+0.3*vnoise(p*9.0));
  col = mix(col, foamCol, foam*0.9);
  alpha = clamp(max(alpha, fres) + foam*0.7, 0.0, 1.0);

  float f = 1.0 - exp(-uFog*uFog*dist*dist);
  col = mix(col, uFogColor, f); alpha = mix(alpha, 1.0, f);
  gl_FragColor = vec4(col, alpha);
}`;

export function woodTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'); x.fillStyle = '#8b6a45'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) {
    const y = Math.random() * 256, h = 1 + Math.random() * 3;
    x.fillStyle = `rgba(${40 + Math.random() * 40},${25 + Math.random() * 25},10,${0.1 + Math.random() * 0.25})`;
    x.fillRect(0, y, 256, h);
  }
  for (let i = 0; i < 400; i++) { x.fillStyle = `rgba(255,230,190,${Math.random() * 0.06})`; x.fillRect(Math.random() * 256, Math.random() * 256, 10 + Math.random() * 40, 1); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/* ====================== Welt ====================== */
export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.55;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xa0c0dc, 0.0017);
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 12000);
  const skyGroup = new THREE.Group(), worldGroup = new THREE.Group();
  scene.add(skyGroup, worldGroup);

  /* ---- Himmel ---- */
  const sky = new Sky(); sky.scale.setScalar(9000); skyGroup.add(sky);
  const su = sky.material.uniforms;
  su.turbidity.value = 2.0; su.rayleigh.value = 1.5; su.mieCoefficient.value = 0.003; su.mieDirectionalG.value = 0.75;

  // Sterne
  const starPos = new Float32Array(2200 * 3);
  for (let i = 0; i < 2200; i++) {
    const v = new THREE.Vector3(rnd(-1, 1), rnd(-0.2, 1), rnd(-1, 1)).normalize().multiplyScalar(4200);
    starPos.set([v.x, v.y, v.z], i * 3);
  }
  const starGeo = new THREE.BufferGeometry(); starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const dot = document.createElement('canvas'); dot.width = dot.height = 32; { const x = dot.getContext('2d'); const g = x.createRadialGradient(16, 16, 0, 16, 16, 16); g.addColorStop(0, '#fff'); g.addColorStop(0.35, 'rgba(255,255,255,.7)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32); }
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 3.2, map: new THREE.CanvasTexture(dot), sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false }));
  skyGroup.add(stars);
  // Mond
  const moon = new THREE.Mesh(new THREE.SphereGeometry(95, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.3, 2.6), fog: false }));
  skyGroup.add(moon);
  // Wolken
  const cc = document.createElement('canvas'); cc.width = cc.height = 256;
  { const x = cc.getContext('2d');
    for (let i = 0; i < 38; i++) {
      const px = 128 + rnd(-70, 70), py = 128 + rnd(-24, 24), r = rnd(30, 62);
      const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, 'rgba(255,255,255,.34)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, 256, 256);
    } }
  const cloudTex = new THREE.CanvasTexture(cc); cloudTex.colorSpace = THREE.SRGBColorSpace;
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, fog: false, opacity: 0.9 }));
    const ang = rnd(0, Math.PI * 2), r = rnd(1500, 3600);
    m.position.set(Math.cos(ang) * r, rnd(380, 700), Math.sin(ang) * r);
    const s = rnd(900, 1800); m.scale.set(s * 1.8, s * 0.55, 1);
    m.userData.speed = rnd(2, 6); clouds.push(m); skyGroup.add(m);
  }

  // Himmels-Cubemap für Wasser-Reflexionen
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(1, 20000, cubeRT);
  scene.add(cubeCam);
  cubeCam.layers.enable(6);
  { // grobe Bergsilhouette nur für die Wasserreflexion (Layer 6, unsichtbar für die Hauptkamera)
    const NA = 96, NR = 26, pos = new Float32Array(NA * NR * 3), col = new Float32Array(NA * NR * 3), idx = [], c = new THREE.Color();
    for (let r = 0; r < NR; r++) for (let a = 0; a < NA; a++) {
      const ang = (a / NA) * Math.PI * 2, rad = 150 + r * 32, x = LAKE.cx + Math.cos(ang) * rad * 1.25, z = LAKE.cz + Math.sin(ang) * rad, h = terrainH(x, z), i = (r * NA + a) * 3;
      pos.set([x, Math.max(h, -3), z], i);
      c.set(h < 1 ? 0x6b6a58 : h < 34 ? 0x1d3a20 : h < 52 ? 0x59595a : 0xe8edf2); col.set([c.r, c.g, c.b], i);
      if (r < NR - 1) { const n = (a + 1) % NA, i0 = r * NA + a, i1 = r * NA + n, i2 = (r + 1) * NA + a, i3 = (r + 1) * NA + n; idx.push(i0, i2, i1, i1, i2, i3); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: true })); m.layers.set(6); m.frustumCulled = false; scene.add(m);
  }

  /* ---- Licht ---- */
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6a5a40, 1.0); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2dd, 3);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -34; sc.right = sc.top = 34; sc.near = 1; sc.far = 220;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  /* ---- Wasser ---- */
  const waterU = {
    uTime: { value: 0 }, uEnv: { value: cubeRT.texture }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 0.9, 0.7) }, uFogColor: { value: new THREE.Color(0.6, 0.75, 0.9) },
    uShallow: { value: V3(0.05, 0.38, 0.36) }, uDeep: { value: V3(0.003, 0.055, 0.13) },
    uFog: { value: 0.0017 }, uLight: { value: 1 }, uSunI: { value: 1 },
  };
  const waterGeo = new THREE.PlaneGeometry(640, 640, 512, 512); waterGeo.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(waterGeo, new THREE.ShaderMaterial({
    uniforms: waterU, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, transparent: true, depthWrite: false,
  }));
  water.frustumCulled = false; water.renderOrder = 1; scene.add(water);
  // äußerer Wasserring (flach, wenige Dreiecke) bis hinter die Berge
  const waterOuter = (() => {
    const R = 3000, sh = new THREE.Shape(); sh.moveTo(-R, -R); sh.lineTo(R, -R); sh.lineTo(R, R); sh.lineTo(-R, R); sh.lineTo(-R, -R);
    const h = new THREE.Path(), q = 320; h.moveTo(-q, -q); h.lineTo(-q, q); h.lineTo(q, q); h.lineTo(q, -q); h.lineTo(-q, -q); sh.holes.push(h);
    const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, water.material); m.frustumCulled = false; m.renderOrder = 1; scene.add(m); return m;
  })();

  /* ---- Stilisierte Natur: Grasdichte-Karte (vor dem Terrain, das sie zum Einfärben nutzt) ---- */
  const FLUFF = hasModel('fluffOakA') && !!fluffTex.fluff_leaf;
  const GRASS_COL = { base: '#2c6419', mid: '#6cb238', tip: '#c2ea5c', dry: '#d6cf7a' };
  const PATHS = [[[3.2, -27], [6, -38], [3, -52], [-6, -70], [-12, -92], [-8, -120], [4, -150]], [[-3, -24], [-20, -30], [-45, -33], [-70, -40]]];
  const grassMap = FLUFF ? bakeGrassMap({
    terrainH, waterDist, region: [-460, -360, 460, 560], res: 768, paths: PATHS,
    avoid: (x, z) => (Math.abs(x - MARKET.x) < 6.5 && Math.abs(z - MARKET.z) < 5.5 ? 1 : 0) + (Math.abs(x) < 2.6 && z > -26 ? 1 : 0),
  }) : null;
  const gCol = Object.fromEntries(Object.entries(GRASS_COL).map(([k, v]) => [k, new THREE.Color(v)]));

  /* ---- Terrain (in Kacheln, damit Index-Puffer < 65k Vertices bleiben) ---- */
  {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = waterU.uTime; sh.uniforms.uSunI = waterU.uSunI; sh.uniforms.uLightK = waterU.uLight;
      if (grassMap) Object.assign(sh.uniforms, { uGMap: { value: grassMap.tex }, uGMin: { value: grassMap.min }, uGSize: { value: grassMap.size }, uGNear: { value: gCol.base.clone().lerp(gCol.mid, 0.45) }, uGFar: { value: gCol.mid.clone().lerp(gCol.tip, 0.35) }, uGDry: { value: gCol.dry } });
      if (grassMap) sh.defines = { ...(sh.defines || {}), FLUFF_GROUND: 1 };
      sh.uniforms.tGrass = { value: terrainTex.grass }; sh.uniforms.tRock = { value: terrainTex.rock }; sh.uniforms.tSand = { value: terrainTex.sand }; sh.uniforms.tForest = { value: terrainTex.forest };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying vec3 vWN; varying vec3 vWt; attribute vec3 aW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix*vec4(transformed,1.0)).xyz; vWN = normal; vWt = aW;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWPos; varying vec3 vWN; varying vec3 vWt; uniform float uTime, uSunI, uLightK; uniform sampler2D tGrass, tRock, tSand, tForest;
#ifdef FLUFF_GROUND
uniform sampler2D uGMap; uniform vec2 uGMin, uGSize; uniform vec3 uGNear, uGFar, uGDry;
#endif
float th(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
float caustic(vec2 p, float t){ vec2 q=p; float v=0.0; for(int i=0;i<3;i++){ q += sin(q.yx*1.6 + t*vec2(1.1,0.9) + float(i))*0.38; v += 0.5+0.5*sin(q.x*2.4+q.y*2.0); } v/=3.0; return pow(smoothstep(0.62,1.0,v),2.5); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
{ vec2 P = vWPos.xz; vec3 N3 = abs(normalize(vWN)); N3 /= (N3.x+N3.y+N3.z);
  vec3 gD = texture2D(tGrass, P*0.35).rgb * texture2D(tGrass, P*0.043).rgb * 4.0;
  vec3 fD = texture2D(tForest, P*0.3).rgb * texture2D(tForest, P*0.05).rgb * 4.0;
  vec3 sD = texture2D(tSand, P*0.5).rgb * texture2D(tSand, P*0.06).rgb * 4.0;
  vec3 rD = (texture2D(tRock, vWPos.zy*0.16).rgb*N3.x + texture2D(tRock, vWPos.xy*0.16).rgb*N3.z + texture2D(tRock, P*0.16).rgb*N3.y) * (texture2D(tRock, P*0.021).rgb*1.6) * 2.6;
  vec3 det = (gD*0.55 + fD*0.45)*vWt.x + rD*vWt.y + sD*vWt.z;
  diffuseColor.rgb *= clamp(det, 0.35, 2.2); }
{ float dn = 0.82 + 0.3*tn(vWPos.xz*6.0) * (0.6+0.4*tn(vWPos.xz*23.0)) + 0.06*tn(vWPos.xz*0.35);
  diffuseColor.rgb *= dn;
  float wl = 0.55 + 0.45*sin(uTime*0.55 + vWPos.x*0.045) + 0.2*sin(uTime*1.3 + vWPos.x*0.2);
  float wet = smoothstep(wl*0.7 - 0.1, wl*0.7 + 0.55, vWPos.y);
  if (vWPos.y < 2.2) diffuseColor.rgb *= mix(0.5, 1.0, wet); }
#ifdef FLUFF_GROUND
{ vec2 guv = (vWPos.xz - uGMin) / uGSize; vec4 gm = texture2D(uGMap, clamp(guv, 0.0, 1.0));
  float inside = step(0.0, guv.x) * step(guv.x, 1.0) * step(0.0, guv.y) * step(guv.y, 1.0);
  float dc = distance(vWPos.xz, cameraPosition.xz);
  vec3 lush = mix(uGNear, uGFar, smoothstep(8.0, 75.0, dc));
  lush = mix(lush, uGDry * 0.75, gm.b * 0.45) * (0.8 + 0.4 * tn(vWPos.xz * 0.21)) * (0.9 + 0.2 * tn(vWPos.xz * 1.7));
  diffuseColor.rgb = mix(diffuseColor.rgb, lush, smoothstep(0.05, 0.6, gm.g) * inside * 0.92); }
#endif`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vWPos.y < 0.0) { float dep = -vWPos.y; float cf = caustic(vWPos.xz*0.85, uTime*0.8) * exp(-dep*0.28) * smoothstep(0.0,0.5,dep);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(0.9,1.0,0.9) * cf * uSunI * 0.55; }`)
        .replace('#include <opaque_fragment>', `if (vWPos.y < 0.0) { float dep = -vWPos.y; outgoingLight *= exp(-vec3(0.35,0.07,0.04)*dep*0.5) ; outgoingLight = mix(outgoingLight, vec3(0.0,0.05,0.09)*uLightK, 1.0-exp(-dep*0.05)); }
#include <opaque_fragment>`);
    };
    const snow = V3(0.9, 0.93, 0.97), pebble = V3(0.5, 0.48, 0.44), sand = V3(0.78, 0.68, 0.48), wet = V3(0.5, 0.42, 0.3), grass = V3(0.36, 0.58, 0.12), grass2 = V3(0.46, 0.66, 0.16), rock = FLUFF ? V3(0.46, 0.41, 0.47) : V3(0.36, 0.34, 0.32), sea = V3(0.55, 0.5, 0.38), c = new THREE.Color();
    function tile(x0, x1, z0, z1, SP) {
      const sx = Math.max(1, Math.round((x1 - x0) / SP)), sz = Math.max(1, Math.round((z1 - z0) / SP));
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, sx, sz); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
      const pos = g.attributes.position, colors = new Float32Array(pos.count * 3), nor = new Float32Array(pos.count * 3), aw = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), h = terrainH(x, z); pos.setY(i, h);
        const e = 0.6, dx = terrainH(x + e, z) - terrainH(x - e, z), dz = terrainH(x, z + e) - terrainH(x, z - e);
        const nl = Math.hypot(dx, 2 * e, dz); nor.set([-dx / nl, 2 * e / nl, -dz / nl], i * 3); const ny = 2 * e / nl;
        const n = Math.sin(x * 0.31) * Math.sin(z * 0.27) * 0.5 + Math.sin(x * 1.3 + z * 0.9) * 0.25 + (Math.sin(x * 12.9898 + z * 78.233) * 43758.5453 % 1) * 0.1;
        if (h < 0) c.copy(sand).lerp(sea, smooth(0, -6, h)).multiplyScalar(1 - smooth(-2, -18, h) * 0.5);
        else if (h < 0.5) c.copy(wet).lerp(sand, smooth(0.0, 0.5, h));
        else { const inl = -waterDist(x, z); c.copy(h < 1.1 && inl < 5 ? pebble : sand).multiplyScalar(1 + n * 0.06).lerp(n > 0 ? grass : grass2, smooth(4.5 + n * 2, 8.5 + n * 2, inl)); c.lerp(rock, Math.max(smooth(44, 62, h + n * 5), smooth(0.74, 0.52, ny))); c.lerp(snow, smooth(66, 84, h + n * 6) * smooth(0.55, 0.8, ny + 0.1)); }
        c.multiplyScalar(0.92 + n * 0.1);
        colors.set([c.r, c.g, c.b], i * 3);
        { const inl2 = -waterDist(x, z), wr = h < 0 ? 0 : Math.max(smooth(44, 62, h + n * 5), smooth(0.74, 0.52, ny)), wg = h < 0.5 ? 0 : smooth(4.5 + n * 2, 8.5 + n * 2, inl2);
          aw.set([wg * (1 - wr), wr, (1 - wg) * (1 - wr)], i * 3); }
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aW', new THREE.BufferAttribute(aw, 3));
      const t = new THREE.Mesh(g, mat); t.receiveShadow = true; worldGroup.add(t);
    }
    const xe = [-360, -180, 0, 180, 360];
    for (let ix = 0; ix < xe.length - 1; ix++) {
      for (const [z0, z1] of [[-320, -160], [-160, 0], [0, 120]]) tile(xe[ix], xe[ix + 1], z0, z1, 1.4);
      for (const [z0, z1] of [[120, 300], [300, 480], [480, 660]]) tile(xe[ix], xe[ix + 1], z0, z1, 3);
    }
    // Berghänge außen, gröber (LOD)
    for (const [x0, x1] of [[-900, -360], [360, 900]]) for (const [z0, z1] of [[-320, 0], [0, 330], [330, 700]]) tile(x0, x1, z0, z1, 6);
    tile(-360, 360, -700, -320, 6); tile(-360, 360, 660, 1100, 8); tile(-900, -360, 700, 1100, 12); tile(360, 900, 700, 1100, 12); tile(-900, -360, -700, -320, 12); tile(360, 900, -700, -320, 12);
  }

  /* ---- Steg ---- */
  const wood = woodTexture(); wood.repeat.set(1, 1);
  const dock = new THREE.Group(); worldGroup.add(dock);
  const len = DOCK.z1 - DOCK.z0, plankW = 0.32, count = Math.ceil(len / plankW);
  {
    const geo = new THREE.BoxGeometry(DOCK.hw * 2 + 0.3, 0.12, plankW - 0.025);
    const mat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85 });
    const im = new THREE.InstancedMesh(geo, mat, count); im.castShadow = im.receiveShadow = true;
    const m4 = new THREE.Matrix4(), cc2 = new THREE.Color();
    for (let i = 0; i < count; i++) {
      m4.makeTranslation(0, DOCK.y - 0.06 + (Math.random() - 0.5) * 0.01, DOCK.z0 + i * plankW + plankW / 2);
      im.setMatrixAt(i, m4); const k = 0.65 + Math.random() * 0.5; im.setColorAt(i, cc2.setRGB(k, k * 0.95, k * 0.9));
    }
    dock.add(im);
    const beamMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.9, color: 0x806040 });
    for (const s of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, len), beamMat); b.position.set(s * (DOCK.hw - 0.1), DOCK.y - 0.25, (DOCK.z0 + DOCK.z1) / 2); b.castShadow = true; dock.add(b);
    }
    const pileMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 1, color: 0x8a6a4a });
    const postGeo = new THREE.CylinderGeometry(0.14, 0.16, 12, 10); postGeo.translate(0, -5.75, 0);
    for (let z = DOCK.z0 + 1; z <= DOCK.z1; z += 3) for (const s of [-1, 1]) {
      const p = new THREE.Mesh(postGeo, pileMat); p.position.set(s * (DOCK.hw + 0.05), DOCK.y, z); p.castShadow = true; dock.add(p);
    }
  }
  // Pfosten, Seile & Laternen
  const lampLights = [], lampBulbs = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6a5238, roughness: 0.8 });
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xcdb78a, roughness: 1 });
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffb050, emissiveIntensity: 0.2 });
  const railZs = [];
  for (let z = DOCK.z0 + 2; z <= DOCK.z1 - 0.5; z += 3.2) railZs.push(z);
  for (const s of [-1, 1]) {
    railZs.forEach((z, i) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.15, 8), poleMat); post.position.set(s * (DOCK.hw + 0.05), DOCK.y + 0.58, z); post.castShadow = true; dock.add(post);
      if (i < railZs.length - 1) {
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, railZs[i + 1] - z, 6), ropeMat);
        rope.rotation.x = Math.PI / 2; rope.position.set(s * (DOCK.hw + 0.05), DOCK.y + 0.95, (z + railZs[i + 1]) / 2); dock.add(rope);
      }
    });
  }
  [[-1, -17.5], [1, -9], [-1, -1], [1, 7], [-1, 13]].forEach(([s, z]) => {
    const x = s * (DOCK.hw + 0.05);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 2.6, 8), poleMat); pole.position.set(x, DOCK.y + 1.3, z); pole.castShadow = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.05), poleMat); arm.position.set(x - s * 0.22, DOCK.y + 2.55, z);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 14, 10), bulbMat.clone()); bulb.position.set(x - s * 0.45, DOCK.y + 2.4, z);
    const pl = new THREE.PointLight(0xffb866, 0, 16, 1.6); pl.position.copy(bulb.position);
    const lampG = propFromAsset('lamp', 1);
    if (lampG) {
      lampG.position.set(x, DOCK.y, z); lampG.rotation.y = s > 0 ? Math.PI : 0; dock.add(lampG, pl);
      lampG.traverse((o) => { if (o.isMesh && o.material.name === 'M_LampGlass') { o.material = o.material.clone(); lampBulbs.push(o); } });
    } else { dock.add(pole, arm, bulb, pl); lampBulbs.push(bulb); }
    lampLights.push(pl);
  });
  // Fässer & Kisten
  const crateMat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.9, color: 0xb08a5a });
  const barrelMat = new THREE.MeshStandardMaterial({ color: 0x3a5f8f, roughness: 0.6 });
  [[-1.0, -20.5, 0.5], [-0.35, -20.2, 0.38], [1.0, 12.5, 0.45]].forEach(([x, z, s]) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(s * 1.6, s * 1.4, s * 1.6), crateMat); b.position.set(x, DOCK.y + s * 0.7, z); b.rotation.y = Math.random(); b.castShadow = b.receiveShadow = true; dock.add(b);
  });
  for (const [x, z] of [[1.0, -21.0], [0.45, -21.6]]) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.27, 0.8, 16), barrelMat); b.position.set(x, DOCK.y + 0.4, z); b.castShadow = true; dock.add(b);
  }

  /* ---- Fischmarkt ---- */
  const market = new THREE.Group(); market.position.set(MARKET.x, terrainH(MARKET.x, MARKET.z), MARKET.z); worldGroup.add(market);
  {
    const woodM = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85, color: 0xc09a6a });
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; market.add(m); return m; };
    add(new THREE.BoxGeometry(5, 0.2, 3.4), woodM, 0, 0.1, 0);
    add(new THREE.BoxGeometry(5, 2.4, 0.15), woodM, 0, 1.3, -1.6);
    add(new THREE.BoxGeometry(0.15, 2.4, 3.2), woodM, -2.45, 1.3, 0);
    add(new THREE.BoxGeometry(0.15, 2.4, 3.2), woodM, 2.45, 1.3, 0);
    add(new THREE.BoxGeometry(5, 1.0, 0.7), woodM, 0, 0.7, 1.2);                 // Tresen
    add(new THREE.BoxGeometry(5.3, 0.1, 1.0), new THREE.MeshStandardMaterial({ color: 0xd8c8a8, roughness: 0.5 }), 0, 1.25, 1.2);
    for (const x of [-2.5, 2.5]) add(new THREE.CylinderGeometry(0.09, 0.09, 3, 8), poleMat, x, 1.5, 1.7);
    // gestreifte Markise
    for (let i = 0; i < 10; i++) {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 3.4), new THREE.MeshStandardMaterial({ color: i % 2 ? 0xf3efe6 : 0xd23b32, roughness: 0.8 }));
      s.position.set(-2.25 + i * 0.5, 3.0 - 0.0, 0.1); s.rotation.x = 0.22; s.castShadow = true; market.add(s);
    }
    // Eiswanne mit Fischen
    const ice = add(new THREE.BoxGeometry(1.8, 0.2, 0.6), new THREE.MeshStandardMaterial({ color: 0xcfe8f5, roughness: 0.3 }), -1.1, 1.4, 1.2);
    const sign = makeLabel('🐟 FISCHMARKT', '#ffe9b0'); sign.scale.set(4.4, 1.1, 1); sign.position.set(0, 3.7, 1.4); market.add(sign);
    const lamp = new THREE.PointLight(0xffc477, 0, 14, 1.6); lamp.position.set(0, 2.6, 0.6); market.add(lamp); lampLights.push(lamp);
    const keeper = new Avatar('#2f7d5a', 'Fischhändlerin Marta', true); keeper.group.position.set(0.8, 0.2, 0); keeper.group.rotation.y = 0; market.add(keeper.group);
    market.userData.keeper = keeper;
    // Hinweisschild "E"
    const e = makeLabel('[E] Markt', '#9dffd8'); e.position.set(0, 4.6, 1.4); e.scale.set(2.2, 0.55, 1); market.add(e); market.userData.hint = e;
  }
  { // Marktstand aus Blender (ersetzt die Box-Variante)
    const stall = propFromAsset('stall', 1);
    if (stall) {
      market.children.forEach((c) => { if (c.isMesh) c.visible = false; });
      stall.rotation.y = Math.PI; market.add(stall);
      market.children.forEach((c) => { if (c.isSprite && c !== market.userData.hint) { c.position.set(0, 3.15, 1.78); c.scale.set(3.4, 0.85, 1); } });
    }
  }
  // Bank + Netz-Deko
  {
    const bench = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 0.5), crateMat), back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 0.06), crateMat);
    seat.position.y = 0.5; back.position.set(0, 0.8, -0.22); bench.add(seat, back);
    for (const x of [-0.8, 0.8]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.4), poleMat); l.position.set(x, 0.25, 0); bench.add(l); }
    bench.traverse((o) => { o.castShadow = true; });
    bench.position.set(-3.6, terrainH(-3.6, -26) , -26); bench.rotation.y = 0.3; worldGroup.add(bench);
  }

  /* ---- Palmen, Felsen, Gras ---- */
  const frondGeo = (() => {
    const g = new THREE.PlaneGeometry(1.7, 3.6, 6, 8); g.translate(0, 1.8, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i), x = p.getX(i); p.setZ(i, -Math.pow(y / 3.6, 2) * 1.6 + Math.abs(x) * 0.55); p.setX(i, x * (1 - 0.75 * Math.pow(y / 3.6, 1.5))); }
    g.computeVertexNormals(); return g;
  })();
  const frondMat = new THREE.MeshStandardMaterial({ color: 0x4aa03a, emissive: 0x0d300a, roughness: 0.6, side: THREE.DoubleSide });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1 });
  function palm(x, z, s) {
    const g = new THREE.Group(); const y = terrainH(x, z);
    const lean = rnd(-0.25, 0.25), lean2 = rnd(-0.25, 0.25);
    let px = 0, py = 0, pz = 0;
    const seg = 7, h = 7 * s;
    for (let i = 0; i < seg; i++) {
      const t0 = i / seg, nx = px + lean * 0.4 * (h / seg) * (1 + t0 * 2), nz = pz + lean2 * 0.4 * (h / seg) * (1 + t0 * 2), ny = py + h / seg;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.2 * s * (1 - (i + 1) / seg * 0.4), 0.2 * s * (1 - t0 * 0.4), Math.hypot(nx - px, ny - py, nz - pz) + 0.05, 8), trunkMat);
      c.position.set((px + nx) / 2, (py + ny) / 2, (pz + nz) / 2); c.lookAt(nx, ny, nz); c.rotateX(Math.PI / 2); c.castShadow = true; g.add(c);
      px = nx; py = ny; pz = nz;
    }
    const crown = new THREE.Group(); crown.position.set(px, py, pz);
    for (let i = 0; i < 12; i++) {
      const f = new THREE.Mesh(frondGeo, frondMat); f.scale.setScalar(s * rnd(0.85, 1.1)); f.castShadow = true;
      f.rotation.set(rnd(0.9, 1.3), (i / 12) * Math.PI * 2 + rnd(-0.2, 0.2), 0, 'YXZ'); crown.add(f);
    }
    g.add(crown); g.position.set(x, y - 0.1, z); g.rotation.y = rnd(0, 6.28); worldGroup.add(g);
  }
  const avoid = (x, z) => Math.abs(x) < 9 && z > -40 || (Math.abs(x - MARKET.x) < 5 && Math.abs(z - MARKET.z) < 5);
  let placed = 0;
  const palmSpots = [];
  for (let tries = 0; tries < 800 && placed < 42; tries++) {
    const x = rnd(-160, 160), z = rnd(-70, -20), i = shoreZ(x) - z, h = terrainH(x, z);
    if (i < 3.5 || i > 30 || avoid(x, z)) continue;
    if (FLUFF) { placed++; continue; }
    if (hasModel('palm')) palmSpots.push([x, z, rnd(0.8, 1.3), rnd(0, 6.28)]); else palm(x, z, rnd(0.8, 1.3));
    placed++;
  }
  if (palmSpots.length) { // GLB-Palmen als Instanzen (1 Drawcall je Teilmesh)
    const d = new THREE.Object3D();
    for (const part of meshParts('palm')) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, palmSpots.length); im.castShadow = true; im.receiveShadow = true;
      palmSpots.forEach(([x, z, s, ry], i) => {
        d.position.set(x, terrainH(x, z) - 0.1, z); d.rotation.set(0, ry, 0); d.scale.setScalar(s); d.updateMatrix();
        im.setMatrixAt(i, d.matrix.clone().multiply(part.matrix));
      });
      im.frustumCulled = false; worldGroup.add(im);
    }
  }
  const rockKeys = ['rockA', 'rockB', 'rockC'].filter(hasModel);
  if (rockKeys.length) { // Felsen aus Blender-Modellen (Instanzen)
    const spots = rockKeys.map(() => []);
    for (let k = 0, got = 0; k < 6000 && got < 130; k++) {
      const x = rnd(-440, 440), z = rnd(-130, 500), h = terrainH(x, z), wd = waterDist(x, z);
      if (Math.abs(x) < 7 && z > -40 || h < -2.5 || h > 40 || (Math.abs(wd) > 14 && Math.random() < 0.9)) continue;
      spots[got % rockKeys.length].push([x, h - 0.1, z, rnd(0, 6.28), rnd(0.6, 2.2) * (got % 3 === 2 ? 0.6 : 1) * (wd < 0 && -wd > 30 ? 2 : 1)]); got++;
    }
    const d = new THREE.Object3D();
    rockKeys.forEach((key, ki) => {
      if (!spots[ki].length) return;
      for (const part of meshParts(key)) {
        const im = new THREE.InstancedMesh(part.geometry, part.material, spots[ki].length); im.castShadow = im.receiveShadow = true;
        spots[ki].forEach(([x, y, z, ry, sc], i) => { d.position.set(x, y, z); d.rotation.set(0, ry, 0); d.scale.set(sc, sc * rnd(0.8, 1.1), sc); d.updateMatrix(); im.setMatrixAt(i, d.matrix.clone().multiply(part.matrix)); });
        im.frustumCulled = false; worldGroup.add(im);
      }
    });
  } else { // Felsen (Fallback)
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95, flatShading: true });
    for (let k = 0; k < 70; k++) {
      const x = rnd(-170, 170), z = rnd(-120, 10), h = terrainH(x, z);
      if (Math.abs(x) < 7 && z > -40 || h < -3.5 || h > 14) continue;
      const g = new THREE.DodecahedronGeometry(rnd(0.5, 2.2), 0); const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * rnd(0.85, 1.15), p.getY(i) * rnd(0.6, 0.9), p.getZ(i) * rnd(0.85, 1.15));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, rockMat); m.position.set(x, h, z); m.rotation.y = rnd(0, 6); m.castShadow = m.receiveShadow = true; worldGroup.add(m);
    }
  }
  if (false) { // Gras-Büschel (alt)
    const gg = new THREE.PlaneGeometry(0.5, 0.8, 1, 2); gg.translate(0, 0.4, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0x4f8a2e, side: THREE.DoubleSide, roughness: 0.9 });
    const N = 1800, im = new THREE.InstancedMesh(gg, mat, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc2 = new THREE.Vector3(); let n = 0;
    for (let tries = 0; tries < 6000 && n < N; tries++) {
      const x = rnd(-180, 180), z = rnd(-110, -22), i = shoreZ(x) - z;
      if (i < 5 || Math.abs(x) < 3.5 && z > -40) continue;
      const h = terrainH(x, z); if (h < 1.7 || h > 22) continue;
      e.set(rnd(-0.1, 0.1), rnd(0, 6.28), 0); q.setFromEuler(e); sc2.setScalar(rnd(0.7, 1.7));
      m4.compose(new THREE.Vector3(x, h - 0.05, z), q, sc2); im.setMatrixAt(n++, m4);
    }
    im.count = n; im.castShadow = false; worldGroup.add(im);
  }

  /* ---- Detail-Vegetation & Küstenprops ---- */
  const windU = { value: 0 };
  function windify(mat, amp = 0.14) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = waterU.uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
  float w = sin(uTime*1.6 + ip.x*0.31 + ip.z*0.23) + 0.5*sin(uTime*3.1 + ip.x*0.9);
  transformed.x += w*${amp.toFixed(3)}*position.y; transformed.z += cos(uTime*1.3 + ip.z*0.4)*${(amp * 0.6).toFixed(3)}*position.y; }`);
    };
    return mat;
  }
  const rr = (a, b) => a + Math.random() * (b - a);
  function mergeTwo(a, b) {
    const g = new THREE.BufferGeometry(), A = a.toNonIndexed(), B = b.toNonIndexed();
    for (const nm of ['position', 'color', 'normal']) { const x = A.attributes[nm].array, y = B.attributes[nm].array, o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); g.setAttribute(nm, new THREE.BufferAttribute(o, 3)); }
    return g;
  }
  const gm4 = new THREE.Matrix4(), gq = new THREE.Quaternion(), ge = new THREE.Euler(), gs = new THREE.Vector3(), gp = new THREE.Vector3(), gc = new THREE.Color();
  function scatter(im, n, pick, color) {
    let k = 0;
    for (let t = 0; t < n * 6 && k < n; t++) {
      const r = pick(); if (!r) continue;
      const [x, z, sc, tilt = 0.12] = r, y = terrainH(x, z);
      ge.set(rr(-tilt, tilt), rr(0, 6.283), rr(-tilt, tilt)); gq.setFromEuler(ge); gs.setScalar(sc); gp.set(x, y, z);
      gm4.compose(gp, gq, gs); im.setMatrixAt(k, gm4);
      if (color) { color(gc, y); im.setColorAt(k, gc); }
      k++;
    }
    im.count = k; im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; worldGroup.add(im);
  }
  const inland = (x, z) => -waterDist(x, z);
  const nearDock = (x, z) => Math.abs(x) < 4.2 && z > -40;
  if (false) { // dichtes Gras (alt)
    const bl = new THREE.PlaneGeometry(0.2, 1, 1, 3); bl.translate(0, 0.5, 0);
    const bp = bl.attributes.position, bc = new Float32Array(bp.count * 3);
    for (let i = 0; i < bp.count; i++) { const y = bp.getY(i); bp.setX(i, bp.getX(i) * (1 - y * 0.6)); bc.set([0.16 + y * 0.3, 0.3 + y * 0.38, 0.08 + y * 0.1], i * 3); }
    bl.setAttribute('color', new THREE.BufferAttribute(bc, 3));
    const bl2 = bl.clone().rotateY(Math.PI / 2), g = new THREE.BufferGeometry();
    const m = [bl, bl2].map((q) => q.toNonIndexed()); const pos = new Float32Array(m[0].attributes.position.array.length * 2), col = new Float32Array(pos.length), nor = new Float32Array(pos.length);
    m.forEach((q, i) => { pos.set(q.attributes.position.array, i * q.attributes.position.array.length); col.set(q.attributes.color.array, i * q.attributes.color.array.length); nor.set(q.attributes.normal.array, i * q.attributes.normal.array.length); });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const N = 40000, im = new THREE.InstancedMesh(g, windify(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.85 })), N);
    scatter(im, N, () => { const x = rr(-150, 150), z = rr(-125, -21); const i = inland(x, z), h = terrainH(x, z); if (i < 4.5 || h < 1.6 || h > 24 || nearDock(x, z)) return null; return [x, z, rr(0.3, 0.85) * (1 + 0.4 * Math.sin(x * 0.2) * Math.cos(z * 0.17))]; },
      (c) => c.setRGB(rr(0.7, 1.2), rr(0.85, 1.2), rr(0.6, 1.0)));
  }
  { // Strandkiesel & Muscheln
    const pg = new THREE.IcosahedronGeometry(0.1, 0), mat = new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true });
    const im = new THREE.InstancedMesh(pg, mat, 2600);
    scatter(im, 2600, () => { const x = rr(-130, 130), z = rr(-60, -14); const i = inland(x, z); if (i < -0.6 || i > 7 || nearDock(x, z)) return null; const s = rr(0.4, 2.2); return [x, z, s, 3]; },
      (c) => { const v = rr(0.45, 1); c.setRGB(v * rr(0.85, 1), v * rr(0.8, 0.95), v * rr(0.7, 0.9)); });
    const sg = new THREE.ConeGeometry(0.09, 0.07, 9); sg.scale(1, 0.6, 1);
    const sh = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ color: 0xf3e6d3, roughness: 0.5 }), 500);
    scatter(sh, 500, () => { const x = rr(-110, 110), z = rr(-50, -16); const i = inland(x, z); if (i < 0 || i > 5 || nearDock(x, z)) return null; return [x, z, rr(0.7, 1.6), 1.5]; });
  }
  { // Treibholz
    const lg = new THREE.CylinderGeometry(0.1, 0.14, 2.6, 7); lg.rotateZ(Math.PI / 2);
    const im = new THREE.InstancedMesh(lg, new THREE.MeshStandardMaterial({ color: 0x9b8c78, roughness: 1 }), 14);
    scatter(im, 14, () => { const x = rr(-100, 100), z = rr(-45, -18); const i = inland(x, z); if (i < 0.4 || i > 4 || nearDock(x, z)) return null; return [x, z, rr(0.7, 2.0), 0.05]; });
  }
  if (!hasModel('kelp')) { // Tang/Kelp im Flachwasser (Fallback) (schwingt in der Strömung, sichtbar durchs Wasser)
    const kg = new THREE.PlaneGeometry(0.28, 2.4, 1, 6); kg.translate(0, 1.2, 0);
    const im = new THREE.InstancedMesh(kg, windify(new THREE.MeshStandardMaterial({ color: 0x4f6b2a, side: THREE.DoubleSide, roughness: 0.7 }), 0.35), 1400);
    scatter(im, 1400, () => { const x = rr(-60, 60), z = rr(-20, 12); const h = terrainH(x, z); if (h > -1.2 || h < -5.5 || Math.abs(x) < 2.2) return null; return [x, z, Math.min(rr(0.5, 1.3), (-h - 0.35) / 2.4), 0.12]; },
      (c) => c.setRGB(rr(0.6, 1.2), rr(0.8, 1.2), rr(0.5, 0.8)));
  }
  if (!hasModel('shrub')) { // Büsche (Fallback)
    const bg = new THREE.IcosahedronGeometry(0.8, 3); const p = bg.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.85 + 0.25 * Math.sin(p.getX(i) * 5.1) * Math.cos(p.getZ(i) * 4.3) + 0.1 * Math.sin(p.getY(i) * 9); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k); } bg.computeVertexNormals();
    const im = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ roughness: 0.95 }), 420); im.castShadow = true;
    scatter(im, 420, () => { const x = rr(-160, 160), z = rr(-110, -26); const i = inland(x, z), h = terrainH(x, z); if (i < 6 || h > 22 || nearDock(x, z)) return null; return [x, z, rr(0.7, 2.2), 0.05]; },
      (c) => c.setRGB(rr(0.12, 0.3), rr(0.3, 0.5), rr(0.08, 0.2)));
  }
  let pineIM = null, nature = null, grassIM = null;
  if (!hasModel('pineA')) { // Nadelwald (Fallback ohne Blender-Modelle)
    const tiers = [], parts = [];
    const cone = (r, h, y, shade) => { const g = new THREE.ConeGeometry(r, h, 7, 1, true); g.translate(0, y + h / 2, 0); const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) c.set([0.07 * shade, 0.19 * shade, 0.09 * shade], i); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g.toNonIndexed(); };
    const tg = new THREE.CylinderGeometry(0.15, 0.22, 1.2, 6); tg.translate(0, 0.6, 0); { const c = new Float32Array(tg.attributes.position.count * 3).fill(0.14); tg.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    parts.push(tg.toNonIndexed(), cone(1.9, 2.6, 1.0, 1.0), cone(1.5, 2.3, 2.4, 1.15), cone(1.0, 2.0, 3.8, 1.3));
    let total = 0; parts.forEach((g) => (total += g.attributes.position.count));
    const pos = new Float32Array(total * 3), col = new Float32Array(total * 3), nor = new Float32Array(total * 3); let o = 0;
    parts.forEach((g) => { g.computeVertexNormals(); pos.set(g.attributes.position.array, o); col.set(g.attributes.color.array, o); nor.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; });
    const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); fg.setAttribute('color', new THREE.BufferAttribute(col, 3)); fg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const N = 6500, im = new THREE.InstancedMesh(fg, windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), 0.03), N);
    scatter(im, N, () => { const x = rr(-600, 600), z = rr(-330, 760); const h = terrainH(x, z), i = inland(x, z); if ((i < 9 && !(Math.hypot(x - 120, z - 150) < 70 && h > 2.5)) || h < 2.5 || h > 58 || nearDock(x, z) || Math.sin(x * 0.07 + z * 0.05) + Math.sin(x * 0.19 - z * 0.11) < -0.7) return null; return [x, z, rr(1.4, 3.6), 0.05]; },
      (c) => c.setRGB(rr(0.6, 1.2), rr(0.7, 1.2), rr(0.6, 1.0)));
    pineIM = im; pineIM.userData.full = im.count;
  }
  if (!hasModel('reed')) { // Schilf am Seeufer (Fallback)
    const bl = new THREE.PlaneGeometry(0.1, 1, 1, 3); bl.translate(0, 0.5, 0);
    const bp = bl.attributes.position, bc = new Float32Array(bp.count * 3);
    for (let i = 0; i < bp.count; i++) { const y = bp.getY(i); bp.setX(i, bp.getX(i) * (1 - y * 0.7)); bp.setZ(i, y * y * 0.15); bc.set([0.32 + y * 0.18, 0.4 + y * 0.12, 0.14 + y * 0.04], i * 3); }
    bl.setAttribute('color', new THREE.BufferAttribute(bc, 3));
    const bl2 = bl.clone().rotateY(Math.PI / 2.2), geo = mergeTwo(bl, bl2);
    const N = 7000, im = new THREE.InstancedMesh(geo, windify(new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 }), 0.1), N);
    scatter(im, N, () => { const a = rr(0, 6.283), rad = rr(0.7, 1.1), x = LAKE.cx + Math.cos(a) * LAKE.rx * rad, z = LAKE.cz + Math.sin(a) * LAKE.rz * rad; const w = waterDist(x, z); if (w < -1.2 || w > 2.6 || nearDock(x, z)) return null; return [x, z, rr(0.9, 2.4), 0.12]; },
      (c) => c.setRGB(rr(0.7, 1.2), rr(0.8, 1.2), rr(0.6, 1.0)));
  }

  /* ---- Blender-Natur: Bäume mit Entfernungs-LOD, Unterwuchs, Seegras, Felsen ---- */
  if (hasModel('pineA')) {
    const MATS = new Set();
    function prep(mat, amp, under) {
      if (MATS.has(mat)) return; MATS.add(mat);
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = waterU.uTime;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; varying vec3 vWp;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
{ vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
  float w = sin(uTime*1.5 + ip.x*0.31 + ip.z*0.23) + 0.5*sin(uTime*3.1 + ip.x*0.9);
  transformed.x += w*${amp.toFixed(4)}*position.y; transformed.z += cos(uTime*1.2 + ip.z*0.4)*${(amp * 0.6).toFixed(4)}*position.y;
  vWp = (modelMatrix*instanceMatrix*vec4(transformed,1.0)).xyz; }
#else
  vWp = (modelMatrix*vec4(transformed,1.0)).xyz;
#endif`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
          .replace('#include <opaque_fragment>', `${under ? 'if (vWp.y < 0.0) { float dep = -vWp.y; outgoingLight *= exp(-vec3(0.32,0.06,0.04)*dep*0.45); outgoingLight = mix(outgoingLight, vec3(0.0,0.05,0.09), 1.0-exp(-dep*0.06)); }' : ''}
#include <opaque_fragment>`);
      };
      mat.customProgramCacheKey = () => 'veg' + amp + under;
      mat.needsUpdate = true;
    }
    const mkInst = (part, n, amp, under, shadow) => {
      prep(part.material, amp, under);
      const im = new THREE.InstancedMesh(part.geometry, part.material, Math.max(1, n)); im.frustumCulled = false; im.castShadow = !!shadow; im.receiveShadow = true; im.count = 0; worldGroup.add(im); return im;
    };
    const d = new THREE.Object3D(), tmpM = new THREE.Matrix4(), tc = new THREE.Color();
    // Hilfsfunktion: statische Streuung eines Modells
    function placeParts(key, spots, amp, under, shadow = false, tint = 0.2) {
      const parts = meshParts(key); if (!parts || !spots.length) return;
      for (const part of parts) {
        const im = mkInst(part, spots.length, amp, under, shadow);
        spots.forEach(([x, y, z, ry, sx, sy, tx = 0, tz = 0], i) => { d.position.set(x, y, z); d.rotation.set(tx, ry, tz); d.scale.set(sx, sy ?? sx, sx); d.updateMatrix(); tmpM.copy(d.matrix).multiply(part.matrix); im.setMatrixAt(i, tmpM); im.setColorAt(i, tc.setScalar(1 - tint * 0.5 + Math.random() * tint)); });
        im.count = spots.length; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true;
      }
    }
    const pickN = (n, tries, fn) => { const out = []; for (let t = 0; t < tries && out.length < n; t++) { const r = fn(); if (r) out.push(r); } return out; };

    /* Bäume */
    const TYPES = [
      { k: 'pineA', k1: 'pineA1', imp: 'SM_Pine_A_imp', S: 13.77, cy: 6.75 }, { k: 'pineB', k1: 'pineB1', imp: 'SM_Pine_B_imp', S: 13.77, cy: 6.75 },
      { k: 'birchA', k1: 'birchA1', imp: 'SM_Birch_A_imp', S: 10.71, cy: 5.25 }, { k: 'birchB', k1: 'birchB1', imp: 'SM_Birch_B_imp', S: 10.71, cy: 5.25 },
    ];
    const trees = [];
    for (let t = 0; t < 60000 && trees.length < 7500 && !FLUFF; t++) {
      const x = rr(-620, 620), z = rr(-330, 760), h = terrainH(x, z), i = inland(x, z), onIsl = Math.hypot(x - 120, z - 150) < 70 && h > 2.5;
      if ((i < 7 && !onIsl) || h < 2 || h > 60 || nearDock(x, z) || (Math.abs(x - MARKET.x) < 7 && Math.abs(z - MARKET.z) < 7)) continue;
      if (Math.sin(x * 0.07 + z * 0.05) + Math.sin(x * 0.19 - z * 0.11) < -0.9) continue;
      const birch = h < 24 && Math.random() < 0.28 + 0.3 * Math.sin(x * 0.03 + z * 0.02);
      const type = birch ? 2 + (Math.random() < 0.5 ? 1 : 0) : (Math.random() < 0.5 ? 1 : 0);
      const sc = birch ? rr(0.8, 1.3) : rr(0.65, 1.45) * (h > 44 ? 0.7 : 1);
      trees.push({ x, y: h - 0.15, z, ry: rr(0, 6.28), sc, type, tint: rr(0.82, 1.12) });
    }
    const impMat = TYPES.map((T) => [0, 1].map((v) => imposters[`${T.imp}_${v}`] ? new THREE.MeshStandardMaterial({ map: imposters[`${T.imp}_${v}`], alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 }) : null));
    const impGeo = TYPES.map((T) => { const a = new THREE.PlaneGeometry(T.S, T.S).translate(0, T.cy, 0), b = a.clone().rotateY(Math.PI / 2); const g = new THREE.BufferGeometry(); const A = a.toNonIndexed(), B = b.toNonIndexed();
      for (const nm of ['position', 'uv', 'normal']) { const x = A.attributes[nm].array, y = B.attributes[nm].array, o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); g.setAttribute(nm, new THREE.BufferAttribute(o, nm === 'uv' ? 2 : 3)); }
      g.addGroup(0, 6, 0); g.addGroup(6, 6, 1); return g; });
    const cnt = TYPES.map((_, ti) => trees.filter((t) => t.type === ti).length);
    const sets = TYPES.map((T, ti) => ({
      near: meshParts(T.k).map((p) => mkInst(p, cnt[ti], 0.010, false, true)), mid: meshParts(T.k1).map((p) => mkInst(p, cnt[ti], 0.010, false, false)),
      far: (() => { const m = new THREE.InstancedMesh(impGeo[ti], impMat[ti], Math.max(1, cnt[ti])); m.frustumCulled = false; m.count = 0; worldGroup.add(m); return m; })(),
      nearParts: meshParts(T.k), midParts: meshParts(T.k1),
    }));
    const last = { x: 1e9, z: 1e9 };
    nature = {
      q: 2, dirty: true,
      update(cp) {
        if (!this.dirty && Math.hypot(cp.x - last.x, cp.z - last.z) < 28) return;
        this.dirty = false; last.x = cp.x; last.z = cp.z;
        const q = this.q, rN = [30, 55, 80][q], rM = [110, 170, 240][q], frac = [0.45, 0.8, 1][q];
        const used = sets.map(() => ({ n: 0, m: 0, f: 0 }));
        const lim = Math.floor(trees.length * frac);
        trees.forEach((t, idx) => {
          if (idx >= lim) return;
          const ti = t.type, S = sets[ti], u = used[ti], dd = Math.hypot(t.x - cp.x, t.z - cp.z);
          d.position.set(t.x, t.y, t.z); d.rotation.set(0, t.ry, 0); d.scale.setScalar(t.sc); d.updateMatrix(); tc.setScalar(t.tint);
          if (dd < rN) { S.nearParts.forEach((p, pi) => { tmpM.copy(d.matrix).multiply(p.matrix); S.near[pi].setMatrixAt(u.n, tmpM); S.near[pi].setColorAt(u.n, tc); }); u.n++; }
          else if (dd < rM) { S.midParts.forEach((p, pi) => { tmpM.copy(d.matrix).multiply(p.matrix); S.mid[pi].setMatrixAt(u.m, tmpM); S.mid[pi].setColorAt(u.m, tc); }); u.m++; }
          else { S.far.setMatrixAt(u.f, d.matrix); S.far.setColorAt(u.f, tc); u.f++; }
        });
        sets.forEach((S, ti) => {
          const u = used[ti];
          S.near.forEach((m) => { m.count = u.n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.castShadow = q > 0; });
          S.mid.forEach((m) => { m.count = u.m; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
          S.far.count = u.f; S.far.instanceMatrix.needsUpdate = true; if (S.far.instanceColor) S.far.instanceColor.needsUpdate = true;
        });
      },
    };
    nature.update(new THREE.Vector3(0, 0, 0));
    if (FLUFF) nature = null;

    /* Unterwuchs (nahe am Spielbereich) */
    const onLand = (x, z, minI = 6, hmax = 34) => { const h = terrainH(x, z), i = inland(x, z); return h > 1.6 && h < hmax && i > minI && !nearDock(x, z) ? h : null; };
    const spotsOf = (n, f) => pickN(n, n * 8, f);
    if (!FLUFF) placeParts('fern', spotsOf(900, () => { const x = rr(-190, 190), z = rr(-190, 40), h = onLand(x, z, 9, 30); return h && Math.sin(x * 0.11) * Math.cos(z * 0.09) > -0.3 ? [x, h - 0.02, z, rr(0, 6.28), rr(0.8, 1.7)] : null; }), 0.03, false, false, 0.3);
    if (!FLUFF) placeParts('shrub', spotsOf(420, () => { const x = rr(-190, 190), z = rr(-190, 40), h = onLand(x, z, 7, 30); return h ? [x, h - 0.05, z, rr(0, 6.28), rr(0.8, 1.9), rr(0.7, 1.4)] : null; }), 0.04, false, false, 0.3);
    if (false) placeParts('tuft', spotsOf(5200, () => { const x = rr(-150, 150), z = rr(-120, -21), h = onLand(x, z, 4.5, 26); return h ? [x, h - 0.03, z, rr(0, 6.28), rr(0.7, 1.5), rr(0.6, 1.4), rr(-0.08, 0.08), rr(-0.08, 0.08)] : null; }), 0.08, false, false, 0.35);
    if (!FLUFF) placeParts('tuftDry', spotsOf(1500, () => { const x = rr(-130, 130), z = rr(-60, -14), i = inland(x, z), h = terrainH(x, z); return i > 0.6 && i < 7 && h > 0.5 && !nearDock(x, z) ? [x, h - 0.03, z, rr(0, 6.28), rr(0.6, 1.2), rr(0.6, 1.3)] : null; }), 0.08, false, false, 0.3);
    placeParts('reed', spotsOf(1800, () => { const a = rr(0, 6.283), rad = rr(0.7, 1.1), x = LAKE.cx + Math.cos(a) * LAKE.rx * rad, z = LAKE.cz + Math.sin(a) * LAKE.rz * rad, w = waterDist(x, z); return w > -1.0 && w < 2.4 && !nearDock(x, z) && Math.abs(x) < 400 ? [x, terrainH(x, z) - 0.05, z, rr(0, 6.28), rr(0.8, 1.6), rr(0.7, 1.5)] : null; }), 0.1, true, false, 0.25);
    /* Seegras & Kelp (Unterwasser rund um den Steg) */
    const water = (x, z, a, b) => { const h = terrainH(x, z); return h < -a && h > -b ? h : null; };
    placeParts('seagrassA', spotsOf(2600, () => { const x = rr(-130, 130), z = rr(-14, 150), h = water(x, z, 0.6, 7); return h !== null && Math.sin(x * 0.09) * Math.sin(z * 0.07 + 1) > -0.45 ? [x, h - 0.03, z, rr(0, 6.28), rr(0.7, 1.5), rr(0.8, 1.6)] : null; }), 0.22, true, false, 0.3);
    placeParts('seagrassB', spotsOf(900, () => { const x = rr(-130, 130), z = rr(-14, 150), h = water(x, z, 2, 10); return h !== null ? [x, h - 0.03, z, rr(0, 6.28), rr(0.8, 1.5), rr(0.8, 1.5)] : null; }), 0.25, true, false, 0.3);
    placeParts('kelp', spotsOf(320, () => { const x = rr(-130, 130), z = rr(0, 150), h = water(x, z, 4, 15); return h !== null && Math.sin(x * 0.05 + z * 0.04) > 0 ? [x, h - 0.03, z, rr(0, 6.28), rr(0.9, 1.5), rr(0.8, 1.7)] : null; }), 0.3, true, false, 0.3);
    /* Felswände an steilen Hängen */
    if (!FLUFF) placeParts('cliffA', spotsOf(34, () => { const x = rr(-420, 420), z = rr(-330, 560), h = terrainH(x, z), e = 3, g = Math.hypot(terrainH(x + e, z) - terrainH(x - e, z), terrainH(x, z + e) - terrainH(x, z - e)) / (2 * e); return h > 6 && h < 70 && g > 0.7 && !nearDock(x, z) ? [x, h - 0.6, z, rr(0, 6.28), rr(0.9, 2.4), rr(0.7, 1.6)] : null; }), 0.0, false, false, 0.2);
    if (!FLUFF) placeParts('cliffB', spotsOf(40, () => { const x = rr(-420, 420), z = rr(-330, 560), h = terrainH(x, z), e = 3, g = Math.hypot(terrainH(x + e, z) - terrainH(x - e, z), terrainH(x, z + e) - terrainH(x, z - e)) / (2 * e); return h > 3 && h < 60 && g > 0.55 && !nearDock(x, z) ? [x, h - 0.5, z, rr(0, 6.28), rr(0.7, 1.7), rr(0.5, 1.2)] : null; }), 0.0, false, false, 0.2);
  }

  /* ---- Cozy-Gras: dichte, weiche Büschel mit Farbverlauf, Wind, Ausblenden in der Ferne, Platt-Treten ---- */
  const grassU = { uTime: waterU.uTime, uPl: { value: new THREE.Vector3(0, -999, 0) }, uFadeA: { value: 55 }, uFadeB: { value: 95 } };
  if (!FLUFF) {
    // Büschel: 5 gebogene, spitz zulaufende Halme, Farbverlauf dunkel -> leuchtend limettengrün
    const base = new THREE.Color(0.10, 0.30, 0.04), mid = new THREE.Color(0.30, 0.62, 0.08), tip = new THREE.Color(0.68, 0.92, 0.20);
    const P = [], C = [], Nn = [];
    const blades = 5, segs = 3;
    for (let b = 0; b < blades; b++) {
      const az = (b / blades) * Math.PI * 2 + b * 0.7, ca = Math.cos(az), sa = Math.sin(az), h = 0.42 + 0.22 * ((b * 37) % 5) / 4, w = 0.07, lean = 0.28 + 0.12 * (b % 3), off = 0.05;
      const ring = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs, ww = w * (1 - t * t * 0.96), y = h * t, out = off + lean * t * t * h;
        const cx = ca * out, cz = sa * out, px = -sa * ww, pz = ca * ww;
        const col = t < 0.5 ? base.clone().lerp(mid, t * 2) : mid.clone().lerp(tip, (t - 0.5) * 2);
        ring.push({ l: [cx - px, y, cz - pz], r: [cx + px, y, cz + pz], c: col });
      }
      for (let i = 0; i < segs; i++) {
        const a = ring[i], b2 = ring[i + 1];
        for (const v of [a.l, a.r, b2.r, a.l, b2.r, b2.l]) P.push(...v);
        for (const c of [a.c, a.c, b2.c, a.c, b2.c, b2.c]) C.push(c.r, c.g, c.b);
        for (let k = 0; k < 6; k++) Nn.push(0, 1, 0);
      }
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); gg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); gg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(Nn), 3));
    const gm = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 0, emissive: new THREE.Color(0.10, 0.22, 0.03), emissiveIntensity: 0.55 });
    gm.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, grassU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uFadeA, uFadeB; uniform vec3 uPl;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
  float dc = distance(cameraPosition.xz, ip.xz);
  float fade = 1.0 - smoothstep(uFadeA, uFadeB, dc);
  float hy = position.y;
  float wv = sin(uTime*1.7 + ip.x*0.13 + ip.z*0.09) + 0.6*sin(uTime*2.9 + ip.x*0.37 - ip.z*0.21) + 0.3*sin(uTime*5.3 + ip.x*1.3);
  transformed.x += wv*0.085*hy*hy; transformed.z += cos(uTime*1.3 + ip.z*0.11 + ip.x*0.05)*0.06*hy*hy;
  vec2 away = ip.xz - uPl.xz; float pd = length(away); float pf = smoothstep(1.7, 0.0, pd) * step(abs(ip.y - uPl.y), 2.5);
  transformed.xz += normalize(away + 1e-4) * pf * 0.55 * hy; transformed.y *= 1.0 - 0.45*pf;
  transformed *= fade; }`);
    };
    const N = 70000, im = new THREE.InstancedMesh(gg, gm, N), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc3 = new THREE.Vector3(), col = new THREE.Color(); let n = 0;
    for (let t = 0; t < N * 8 && n < N; t++) {
      const x = rr(-175, 175), z = rr(-190, -19), h = terrainH(x, z), i = -waterDist(x, z);
      if (i < 3.2 || h < 0.9 || h > 30 || nearDock(x, z)) continue;
      if (Math.sin(x * 0.045 + z * 0.06) * Math.sin(z * 0.031 - x * 0.02 + 1) < -0.7 && Math.random() < 0.6) continue; // Lichtungen/Wege
      const e0 = 3 * 1, g = Math.hypot(terrainH(x + e0, z) - terrainH(x - e0, z), terrainH(x, z + e0) - terrainH(x, z - e0)) / (2 * e0); if (g > 0.9) continue;
      e.set(rr(-0.12, 0.12), rr(0, 6.28), rr(-0.12, 0.12)); q.setFromEuler(e); sc3.set(rr(0.8, 1.4), rr(0.7, 1.25) * (1 + 0.3 * Math.sin(x * 0.08 + z * 0.05)), rr(0.8, 1.4));
      m4.compose(new THREE.Vector3(x, h - 0.04, z), q, sc3); im.setMatrixAt(n, m4);
      im.setColorAt(n, col.setRGB(rr(0.82, 1.18), rr(0.88, 1.2), rr(0.7, 1.0))); n++;
    }
    im.count = n; im.frustumCulled = false; im.receiveShadow = true; worldGroup.add(im);
    grassIM = im; grassIM.userData.full = n;
  }
  /* ---- Stilisierte Welt: GPU-Grasfeld, Wiesenblumen, Fluff-Bäume & -Büsche ---- */
  let fluff = null;
  if (FLUFF) {
    const shared = { uTime: waterU.uTime, uWind: { value: new THREE.Vector2(0.8, 0.45) }, uPl: grassU.uPl, uSunDir: waterU.uSunDir, uSunColor: waterU.uSunColor, uSunI: waterU.uSunI };
    const grass = createGrass({ map: grassMap, shared, colors: GRASS_COL });
    grass.meshes.forEach((m) => worldGroup.add(m));
    const flowers = createFlowers({ map: grassMap, shared });
    worldGroup.add(flowers.mesh);
    // Baumtypen aus den Blender-Modellen: Stamm-Meshes + Kronen-Blobs (glTF-Extras)
    const leafTex = fluffTex.fluff_leaf, needleTex = fluffTex.fluff_needle || leafTex;
    const PAL = {
      oak: { tex: leafTex, lit: '#a6dc4c', shadow: '#2f6b38', top: '#e2f48a', trans: 0.6 },
      oak2: { tex: leafTex, lit: '#c4dc4a', shadow: '#3f6a2c', top: '#f4e98a', trans: 0.6 },
      pine: { tex: needleTex, lit: '#55a24c', shadow: '#1c4838', top: '#9acd6e', trans: 0.35 },
      bush: { tex: leafTex, lit: '#8fd04a', shadow: '#2a6236', top: '#d4f07a', trans: 0.6 },
    };
    const mats = {}; for (const [k, P] of Object.entries(PAL)) mats[k] = fluffMaterial({ ...P, shared });
    function treeType(key, pal) {
      const root = modelRoot(key); if (!root) return null;
      root.updateWorldMatrix(true, true);
      let blobs = null, crown = null, M = null;
      root.traverse((o) => { if (!blobs && o.userData && o.userData.blobs) { blobs = typeof o.userData.blobs === 'string' ? JSON.parse(o.userData.blobs) : o.userData.blobs; crown = typeof o.userData.crown === 'string' ? JSON.parse(o.userData.crown) : o.userData.crown; M = o.matrixWorld; } });
      if (!blobs) return null;
      const v = new THREE.Vector3(), sc = new THREE.Vector3().setFromMatrixScale(M);
      blobs = blobs.map(([x, y, z, r, sy]) => { v.set(x, y, z).applyMatrix4(M); return [v.x, v.y, v.z, r * sc.x, sy]; });
      crown = crown ? v.set(...crown).applyMatrix4(M).toArray() : blobs.reduce((a, b) => [a[0] + b[0] / blobs.length, a[1] + b[1] / blobs.length, a[2] + b[2] / blobs.length], [0, 0, 0]);
      return { trunkParts: meshParts(key), blobs, crown, mat: mats[pal].material, depth: mats[pal].depth };
    }
    const TT = [['fluffOakA', 'oak'], ['fluffOakB', 'oak2'], ['fluffRound', 'oak'], ['fluffPineA', 'pine'], ['fluffPineB', 'pine']].map(([k, p]) => treeType(k, p));
    if (TT.every(Boolean)) {
      const trees = [], tints = [[1, 1, 1], [1.08, 1.02, 0.86], [0.9, 1.0, 0.95], [1.05, 0.96, 0.8], [0.95, 1.06, 1.0]];
      const onPath = (x, z) => PATHS.some((p) => p.some(([px, pz]) => Math.hypot(x - px, z - pz) < 7));
      for (let t = 0; t < 70000 && trees.length < 6500; t++) {
        const x = rr(-640, 640), z = rr(-340, 780), h = terrainH(x, z), i = inland(x, z), onIsl = Math.hypot(x - 120, z - 150) < 70 && h > 2.5;
        if ((i < 8 && !onIsl) || h < 2 || h > 62 || nearDock(x, z) || onPath(x, z) || (Math.abs(x - MARKET.x) < 9 && Math.abs(z - MARKET.z) < 9)) continue;
        // Wald in Gruppen (Haine) mit offenen Lichtungen, nahe am Spielbereich lichter
        const grove = Math.sin(x * 0.045 + z * 0.032) + Math.sin(x * 0.11 - z * 0.08) * 0.6 + Math.sin(z * 0.15 + 2) * 0.3;
        const nearSpawn = Math.hypot(x, z + 30) < 70;
        if (grove < (nearSpawn ? 0.35 : -0.6)) continue;
        const conifer = Math.random() < smooth(14, 34, h) * 0.85 + 0.12;
        const type = conifer ? (Math.random() < 0.55 ? 3 : 4) : [0, 1, 2][Math.floor(Math.random() * 3)];
        const sc = conifer ? rr(0.75, 1.35) * (h > 44 ? 0.75 : 1) : rr(0.8, 1.35);
        const tn = tints[Math.floor(Math.random() * tints.length)], j = rr(0.9, 1.1);
        trees.push({ x, y: h - 0.12, z, ry: rr(0, 6.28), sc, sy: rr(0.9, 1.12), type, tint: [tn[0] * j, tn[1] * j, tn[2] * j] });
      }
      // nach Entfernung zum Spawn sortiert -> niedrige Qualität kappt nur die fernen Bäume
      trees.sort((a, b) => Math.hypot(a.x, a.z + 20) - Math.hypot(b.x, b.z + 20));
      const forest = createFluffForest({ types: TT, trees, parent: worldGroup });
      forest.update(new THREE.Vector3(0, 0, -20));
      const BT = [['fluffBushA', 'bush'], ['fluffBushB', 'bush']].map(([k, p]) => treeType(k, p)).filter(Boolean);
      const spots = [];
      for (let t = 0; t < 30000 && spots.length < 900; t++) {
        const x = rr(-260, 260), z = rr(-260, 80), h = terrainH(x, z), i = inland(x, z);
        const sl = Math.hypot(terrainH(x + 1.5, z) - terrainH(x - 1.5, z), terrainH(x, z + 1.5) - terrainH(x, z - 1.5)) / 3;
        if (sl > 0.55 || i < 5 || h < 1.2 || h > 34 || nearDock(x, z) || onPath(x, z) || (Math.abs(x - MARKET.x) < 8 && Math.abs(z - MARKET.z) < 7)) continue;
        if (Math.sin(x * 0.07 + 1) * Math.cos(z * 0.06) < -0.1) continue;
        const tn = tints[Math.floor(Math.random() * 3)];
        spots.push({ x, y: h - 0.15 - sl * 0.8, z, ry: rr(0, 6.28), sc: rr(0.6, 1.4), type: Math.random() < 0.5 ? 0 : 1, tint: tn });
      }
      if (BT.length) createFluffBushes({ types: BT, spots: spots.map((s) => ({ ...s, type: s.type % BT.length })), parent: worldGroup });
      fluff = { grass, flowers, forest };
    } else fluff = { grass, flowers, forest: null };
  }
  // Schaumringe um die Pfähle (Wellen brechen sich an den Stützen)
  const pileFoam = [];
  for (let z = DOCK.z0 + 1; z <= DOCK.z1; z += 3) for (const s of [-1, 1]) {
    if (terrainH(s * (DOCK.hw + 0.05), z) > -0.3) continue;
    const m = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.42, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
    m.position.set(s * (DOCK.hw + 0.05), 0, z); m.renderOrder = 2; scene.add(m); pileFoam.push(m);
  }

  /* ---- Boot am Steg ---- */
  const boat = new THREE.Group();
  const boatGLB = propFromAsset('boat', 1.15);
  if (boatGLB) {
    boat.add(boatGLB);
    const wrap = new THREE.Group(); wrap.add(boat); boat.position.set(0, 0, 0);
    worldGroup.add(wrap); boat.userData.wrap = wrap; wrap.position.set(-4.0, 0, 3);
    boat.userData.base = new THREE.Vector3(-4.0, 0.15, 3);
  } else {
    const sh = new THREE.Shape(); sh.moveTo(-2.4, 0.6); sh.lineTo(-2.0, -0.35); sh.lineTo(1.7, -0.35); sh.lineTo(2.9, 0.65); sh.lineTo(-2.4, 0.6);
    const hg = new THREE.ExtrudeGeometry(sh, { depth: 1.5, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 }); hg.translate(0, 0, -0.75);
    const hull = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ color: 0x2b5d8a, roughness: 0.45 })); hull.castShadow = true;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.06, 1.55), new THREE.MeshStandardMaterial({ color: 0xe9e2d2 })); rim.position.set(0.25, 0.66, 0);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.08, 1.4), crateMat); seat.position.set(0, 0.25, 0);
    const seat2 = seat.clone(); seat2.position.x = -1.3;
    boat.add(hull, rim, seat, seat2); boat.rotation.y = Math.PI / 2; // Bug zeigt nach +z
    const wrap = new THREE.Group(); wrap.add(boat); boat.position.set(0, 0, 0);
    worldGroup.add(wrap); boat.userData.wrap = wrap; wrap.position.set(-4.0, 0, 3);
    boat.userData.base = new THREE.Vector3(-4.0, 0.15, 3);
  }

  /* ---- Möwen ---- */
  const gulls = [];
  { const wingGeo = new THREE.BoxGeometry(1.1, 0.03, 0.28); wingGeo.translate(0.55, 0, 0);
    const mat = new THREE.MeshStandardMaterial({ color: 0xf3f3f3, roughness: 0.8 });
    for (let i = 0; i < 7; i++) {
      const g = new THREE.Group(); const l = new THREE.Mesh(wingGeo, mat), r = new THREE.Mesh(wingGeo, mat); r.scale.x = -1;
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), mat); body.scale.set(0.8, 0.7, 1.9);
      g.add(l, r, body); g.userData = { l, r, rad: rnd(20, 70), ang: rnd(0, 6.28), sp: rnd(0.12, 0.25) * (Math.random() < 0.5 ? -1 : 1), h: rnd(14, 40), cx: rnd(-10, 20), cz: rnd(0, 30), ph: rnd(0, 6) };
      g.scale.setScalar(1.6); worldGroup.add(g); gulls.push(g);
    } }

  /* ---- Partikel: Spritzer + Ringe ---- */
  const NP = 260, pPos = new Float32Array(NP * 3).fill(-999), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP);
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xeaf6ff, size: 0.11, transparent: true, opacity: 0.85, depthWrite: false }));
  particles.frustumCulled = false; scene.add(particles);
  let pHead = 0;
  function splash(x, y, z, n = 24, power = 1) {
    for (let i = 0; i < n; i++) {
      const k = pHead++ % NP, a = Math.random() * 6.283, s = rnd(0.3, 1.6) * power;
      pPos.set([x, y, z], k * 3); pVel.set([Math.cos(a) * s * 0.7, rnd(2, 5.5) * power, Math.sin(a) * s * 0.7], k * 3); pLife[k] = rnd(0.6, 1.2);
    }
  }
  const ringGeo = new THREE.RingGeometry(0.9, 1, 56); ringGeo.rotateX(-Math.PI / 2);
  const rings = Array.from({ length: 14 }, () => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
    m.visible = false; m.renderOrder = 2; m.userData = { t: 1, dur: 1.6, max: 3 }; scene.add(m); return m;
  });
  let ringHead = 0;
  function ripple(x, z, max = 3, dur = 1.8) { const r = rings[ringHead++ % rings.length]; r.position.set(x, 0, z); r.userData = { t: 0, dur, max }; r.visible = true; }
  // Ziel-Ring beim Auswerfen
  const aim = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.85, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xaaffe6, transparent: true, opacity: 0.8, depthWrite: false }));
  aim.visible = false; aim.renderOrder = 2; scene.add(aim);

  /* ---- Postprocessing ---- */
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.6, 3.2);
  composer.addPass(bloom); composer.addPass(new OutputPass());
  const GradeShader = {
    uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(innerWidth, innerHeight) }, uTilt: { value: 1 }, uSat: { value: 1.18 }, uCon: { value: 1.08 }, uVig: { value: 0.32 }, uWarm: { value: 0.5 }, uTime: waterU.uTime },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uTilt, uSat, uCon, uVig, uWarm, uTime; varying vec2 vUv;
float hh(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 uv = vUv; vec3 c = texture2D(tDiffuse, uv).rgb;
  // Tilt-Shift: Ränder oben/unten leicht weichzeichnen
  float edge = smoothstep(0.30, 0.62, abs(uv.y - 0.5)) * uTilt;
  if (edge > 0.01) {
    vec3 acc = c; float wsum = 1.0; float r = edge * 3.2;
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398 + 0.3; vec2 o = vec2(cos(a), sin(a)) * r / uRes * (1.0 + float(i % 2)); acc += texture2D(tDiffuse, uv + o).rgb; wsum += 1.0; }
    c = mix(c, acc / wsum, min(1.0, edge * 1.4));
  }
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, uSat);                                   // Sättigung
  c = (c - 0.5) * uCon + 0.5;                                  // Kontrast
  c += vec3(0.02, 0.012, -0.012) * uWarm * smoothstep(0.35, 1.0, l);   // warme Lichter
  c += vec3(-0.012, 0.0, 0.02) * uWarm * (1.0 - smoothstep(0.0, 0.4, l)); // kühle Schatten
  c = max(c, vec3(0.012));                                     // sanft aufgehellte Schwärzen
  vec2 q = uv - 0.5; c *= 1.0 - uVig * dot(q, q) * 1.6;        // Vignette
  c += (hh(uv * uRes + uTime) - 0.5) * 0.012;                  // feines Filmkorn
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`,
  };
  const grade = new ShaderPass(GradeShader); composer.addPass(grade);

  /* ---- Tageszeit ---- */
  const state = { elev: 30, night: 0, dayK: 1, sunDir: new THREE.Vector3(0, 1, 0), phase: 0 };
  const tmpC = new THREE.Color(), cubeTimer = { t: 99 };
  const fogDay = V3(0.62, 0.76, 0.9), fogWarm = V3(0.96, 0.62, 0.42), fogNight = V3(0.012, 0.025, 0.06);
  function setTime(phase) {
    state.phase = phase;
    const elev = 58 * Math.sin(phase * Math.PI * 2) + 14;
    const e = THREE.MathUtils.degToRad(elev);
    state.elev = elev;
    const sd = new THREE.Vector3(-0.82 * Math.cos(e), Math.sin(e), 0.5 * Math.cos(e) + 0.05).normalize();
    state.sunDir.copy(sd);
    const dayK = smooth(-6, 22, elev), warm = (1 - smooth(6, 34, elev)) * smooth(-8, 3, elev);
    state.dayK = dayK; state.night = 1 - smooth(-14, -2, elev);
    su.sunPosition.value.copy(sd); su.rayleigh.value = 1.2 + warm * 2.0 + (1 - dayK) * 0.2;

    const sunCol = V3(1, 0.96, 0.9).lerp(V3(1, 0.5, 0.2), warm);
    const sunI = 3.2 * smooth(-3, 14, elev);
    const moonI = 1.3 * state.night;
    if (sunI > moonI) { sun.color.copy(sunCol); sun.intensity = sunI; sun.position.copy(sd).multiplyScalar(100); }
    else { sun.color.set(0x9db8ff); sun.intensity = moonI; sun.position.set(-sd.x * 70, 60, sd.z * 90 + 30); }
    hemi.color.copy(V3(0.14, 0.2, 0.42)).lerp(V3(0.62, 0.76, 1.0), dayK).lerp(V3(1.0, 0.65, 0.5), warm * 0.4);
    hemi.groundColor.copy(V3(0.02, 0.025, 0.04)).lerp(V3(0.42, 0.36, 0.26), dayK);
    hemi.intensity = 0.55 + 0.65 * dayK;
    fogDay.clone();
    const fc = tmpC.copy(fogNight).lerp(fogDay, dayK).lerp(fogWarm, warm * 0.65);
    scene.fog.color.copy(fc); waterU.uFogColor.value.copy(fc);
    renderer.toneMappingExposure = 0.55 + 0.35 * state.night;
    waterU.uSunDir.value.copy(sd.y > -0.05 ? sd : new THREE.Vector3(-sd.x * 0.4, -sd.y, sd.z).normalize());
    waterU.uSunColor.value.copy(sun.intensity > 0 && sunI > moonI ? sunCol : V3(0.5, 0.6, 1.0)); waterU.uSunI.value = sunI > moonI ? 1 : 0.12;
    waterU.uLight.value = 0.1 + 0.9 * dayK;
    stars.material.opacity = state.night;
    moon.position.set(-sd.x * 3800 - 400, Math.max(-sd.y, -0.1) * 3800 + 300, sd.z * 3800 + 1200); moon.visible = state.night > 0.1;
    for (const c of clouds) c.material.color.copy(V3(0.07, 0.08, 0.14)).lerp(V3(1, 1, 1), dayK).lerp(V3(1, 0.62, 0.45), warm * 0.8);
    const lamp = state.night > 0.2 || warm > 0.5 ? 1 : 0, lampI = lamp * (14 + 40 * state.night);
    lampLights.forEach((l) => { l.intensity = lampI; });
    lampBulbs.forEach((b) => { b.material.emissiveIntensity = 0.2 + 4.5 * Math.max(state.night, warm * 0.6); });
  }

  const env = { aspect: 1 };
  function resize() {
    renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); grade.uniforms.uRes.value.set(innerWidth * renderer.getPixelRatio(), innerHeight * renderer.getPixelRatio());
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  const quality = { level: 2 };
  function setQuality(l) {
    quality.level = l;
    renderer.setPixelRatio(l === 2 ? Math.min(devicePixelRatio || 1, 2) : l === 1 ? 1 : 0.75);
    if (pineIM) pineIM.count = Math.floor(pineIM.userData.full * (l === 0 ? 0.4 : l === 1 ? 0.75 : 1));
    if (nature) { nature.q = l; nature.dirty = true; }
    if (fluff) { fluff.grass.setQuality(l); fluff.flowers.setQuality(l); if (fluff.forest) { fluff.forest.q = l; fluff.forest.dirty = true; } }
    grade.uniforms.uTilt.value = l === 0 ? 0 : 1;
    if (grassIM) { grassIM.count = Math.floor(grassIM.userData.full * [0.35, 0.7, 1][l]); grassU.uFadeA.value = [30, 42, 55][l]; grassU.uFadeB.value = [52, 72, 95][l]; }
    renderer.shadowMap.enabled = l > 0; sun.castShadow = l > 0; bloom.enabled = l > 0;
    sun.shadow.mapSize.set(l === 2 ? 2048 : 1024, l === 2 ? 2048 : 1024); sun.shadow.map?.dispose(); sun.shadow.map = null;
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    resize();
  }

  let clock = 0;
  const _boatN = new THREE.Vector3();
  function update(dt, focus) {
    clock += dt; waterU.uTime.value = clock;
    if (nature) nature.update(camera.position);
    if (fluff && fluff.forest) fluff.forest.update(camera.position);
    if (focus) grassU.uPl.value.set(focus.x, focus.y ?? 0, focus.z);
    // Wasser folgt der Kamera (gerastert auf Gitterweite)
    const cell = 640 / 512;
    water.position.set(Math.round(camera.position.x / cell) * cell, 0, Math.round(camera.position.z / cell) * cell); waterOuter.position.copy(water.position);
    sky.position.copy(camera.position); stars.position.copy(camera.position);
    skyGroup.children.forEach((c) => { if (c !== sky && c !== stars) c.position.x += 0; });
    for (const c of clouds) { c.position.x += c.userData.speed * dt; if (c.position.x > 3800) c.position.x = -3800; }
    // Sonne/Schatten folgt dem Spieler
    if (focus) {
      const off = sun.position.clone().sub(sun.target.position);
      sun.target.position.set(Math.round(focus.x), 0, Math.round(focus.z));
      sun.position.copy(sun.target.position).add(off.length() > 0.1 && off.length() < 500 ? off : new THREE.Vector3(30, 80, 30));
    }
    // Himmels-Cubemap aktualisieren (2×/s)
    cubeTimer.t += dt;
    if (cubeTimer.t > 0.4) {
      cubeTimer.t = 0; worldGroup.visible = false; water.visible = false; waterOuter.visible = false; particles.visible = false; rings.forEach((r) => (r.visible = false)); aim.visible = false;
      const hid = scene.children.filter((c) => c.userData.hideInCube); hid.forEach((c) => (c.visible = false));
      cubeCam.position.set(camera.position.x, 1, camera.position.z); cubeCam.update(renderer, scene);
      worldGroup.visible = true; water.visible = true; waterOuter.visible = true; particles.visible = true; hid.forEach((c) => (c.visible = true));
      rings.forEach((r) => (r.visible = r.userData.t < 1));
    }
    for (const m of pileFoam) { m.position.y = waveH(m.position.x, m.position.z, clock) + 0.03; const k = 1 + Math.sin(clock * 2 + m.position.z) * 0.12; m.scale.set(k, 1, k); m.material.opacity = 0.08 + 0.14 * state.dayK; }
    // Boot
    const b = boat.userData.base, w = boat.userData.wrap;
    const hh = waveH(b.x, b.z, clock), h2 = waveH(b.x, b.z + 1.5, clock), h3 = waveH(b.x + 1, b.z, clock);
    w.position.set(b.x + Math.sin(clock * 0.4) * 0.15, b.y + hh, b.z + Math.cos(clock * 0.33) * 0.2);
    w.rotation.x = -Math.atan2(h2 - hh, 1.5); w.rotation.z = Math.atan2(h3 - hh, 1) + Math.sin(clock * 0.8) * 0.01;
    // Möwen
    for (const g of gulls) {
      const d = g.userData; d.ang += d.sp * dt; const px = d.cx + Math.cos(d.ang) * d.rad, pz = d.cz + Math.sin(d.ang) * d.rad;
      g.position.set(px, d.h + Math.sin(clock * 0.6 + d.ph) * 2, pz);
      g.rotation.y = -d.ang + (d.sp > 0 ? Math.PI : 0); g.rotation.z = Math.sin(clock * 0.7 + d.ph) * 0.15 * Math.sign(d.sp);
      const f = Math.sin(clock * 5 + d.ph) * 0.5; d.l.rotation.z = f; d.r.rotation.z = -f;
      g.visible = state.dayK > 0.15;
    }
    // Partikel
    for (let i = 0; i < NP; i++) {
      if (pLife[i] <= 0) continue;
      pLife[i] -= dt; pVel[i * 3 + 1] -= 11 * dt;
      pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      if (pLife[i] <= 0 || pPos[i * 3 + 1] < waveH(pPos[i * 3], pPos[i * 3 + 2], clock) - 0.05) { pLife[i] = 0; pPos[i * 3 + 1] = -999; }
    }
    pGeo.attributes.position.needsUpdate = true;
    particles.material.opacity = 0.35 + 0.6 * state.dayK;
    for (const r of rings) {
      const u = r.userData; if (u.t >= 1) { r.visible = false; continue; }
      u.t += dt / u.dur; const k = Math.min(u.t, 1);
      r.scale.setScalar(0.15 + k * u.max); r.material.opacity = (1 - k) * (1 - k) * 0.55 * (0.4 + 0.6 * state.dayK);
      r.position.y = waveH(r.position.x, r.position.z, clock) + 0.04;
    }
    // Marktfrau
    const kp = market.userData.keeper; kp.update(dt, false); kp.group.rotation.y = Math.sin(clock * 0.4) * 0.15;
    kp.armR.rotation.x = -0.4 + Math.sin(clock * 2) * 0.1;
    market.userData.hint.visible = !!(focus && Math.hypot(focus.x - MARKET.x, focus.z - MARKET.z) < MARKET.radius);
  }

  function render() { composer.render(); }
  return {
    renderer, scene, camera, state, update, render, setTime, setQuality, resize, splash, ripple, aim, waterU,
    waveH: (x, z) => waveH(x, z, clock), time: () => clock, worldGroup,
  };
}
