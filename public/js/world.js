import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { terrainH, shoreZ, waveH, waveDamp, waveGLSL, DOCK, MARKET, smooth, lerp, clamp, DAY_LENGTH } from './data.js';
import { Avatar, makeLabel } from './models.js';

const V3 = (r, g, b) => new THREE.Color(r, g, b);
const rnd = (a, b) => a + Math.random() * (b - a);

/* ====================== Shader: Ozean ====================== */
const WATER_VERT = /* glsl */`
uniform float uTime;
varying vec3 vWorld; varying vec3 vN; varying float vDepth;
float shoreZ(float x){ return -22.0 + 6.0*sin(x*0.04) + 3.0*sin(x*0.11+1.0); }
void main(){
  vec4 wp = modelMatrix * vec4(position,1.0);
  vec2 p = wp.xz;
  float depth = clamp((p.y - shoreZ(p.x))*0.25, 0.0, 14.0);
  float damp = 0.25 + 0.75*smoothstep(0.0,3.0,depth);
  float h = 0.0; vec2 g = vec2(0.0);
  ${waveGLSL()}
  wp.y += h*damp; g *= damp;
  vWorld = wp.xyz; vN = normalize(vec3(-g.x, 1.0, -g.y)); vDepth = depth;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const WATER_FRAG = /* glsl */`
uniform samplerCube uEnv; uniform vec3 uSunDir, uSunColor, uFogColor, uShallow, uDeep;
uniform float uTime, uFog, uLight, uSunI;
varying vec3 vWorld; varying vec3 vN;
float shoreZ(float x){ return -22.0 + 6.0*sin(x*0.04) + 3.0*sin(x*0.11+1.0); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam/dist;
  vec2 p = vWorld.xz;
  // feine Detail-Normalen (Ripples), mit Distanz ausgeblendet
  vec2 q1 = p*0.9 + vec2(uTime*0.35, uTime*0.22), q2 = p*2.3 - vec2(uTime*0.5, -uTime*0.4), q3 = p*5.1 + vec2(-uTime*0.8, uTime*0.6);
  float e = 0.06;
  vec2 d1 = vec2(vnoise(q1+vec2(e,0.))-vnoise(q1-vec2(e,0.)), vnoise(q1+vec2(0.,e))-vnoise(q1-vec2(0.,e)));
  vec2 d2 = vec2(vnoise(q2+vec2(e,0.))-vnoise(q2-vec2(e,0.)), vnoise(q2+vec2(0.,e))-vnoise(q2-vec2(0.,e)));
  vec2 d3 = vec2(vnoise(q3+vec2(e,0.))-vnoise(q3-vec2(e,0.)), vnoise(q3+vec2(0.,e))-vnoise(q3-vec2(0.,e)));
  float fadeD = exp(-dist*0.012);
  vec2 dn = (d1*0.5 + d2*0.35 + d3*0.2) * (1.0/(2.0*e)) * 0.11 * fadeD;
  vec3 n = normalize(vN + vec3(dn.x, 0.0, dn.y));

  float vDepth = clamp((vWorld.z - shoreZ(vWorld.x))*0.25, 0.0, 14.0);
  float cosT = max(dot(n, V), 0.0);
  float fres = clamp(0.02 + 0.98*pow(1.0-cosT, 5.0), 0.0, 1.0);
  vec3 R = reflect(-V, n); R.y = abs(R.y);
  vec3 refl = texture(uEnv, R).rgb;

  // Körperfarbe: flach = türkis, tief = dunkelblau
  float dk = smoothstep(0.0, 9.0, vDepth);
  vec3 body = mix(uShallow, uDeep, dk) * uLight;
  float crest = smoothstep(0.05, 0.45, vWorld.y);
  body += uShallow * crest * 0.35 * uLight;
  // Streulicht an Wellen, die dem Licht zugewandt sind
  body += uSunColor * 0.05 * pow(max(dot(n, normalize(uSunDir+vec3(0.0,0.4,0.0))),0.0), 3.0) * uSunI * smoothstep(0.0,3.0,vDepth);

  vec3 col = mix(body, refl*0.85, fres*0.9);
  // Sonnenglanz
  float sd = max(dot(R, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 900.0)*28.0 + pow(sd, 120.0)*1.6 + pow(sd, 16.0)*0.12) * uSunI;

  // Schaum: Küste + Wellenkämme
  float shoreF = (1.0 - smoothstep(0.0, 1.1, vDepth)) * (0.55 + 0.45*sin(vDepth*16.0 - uTime*2.2 + vnoise(p*0.7)*5.0));
  float cap = 0.3*smoothstep(0.62, 0.85, vWorld.y + (vnoise(p*1.6+uTime*0.3)-0.5)*0.35) * smoothstep(1.5,5.0,vDepth);
  float foam = clamp(shoreF*(0.6+0.8*vnoise(p*3.0)) + cap*0.8, 0.0, 1.0);
  col = mix(col, vec3(0.92,0.96,1.0)*(0.15+0.85*uLight) , foam*0.85);

  float a = mix(0.42, 0.9, smoothstep(0.0, 10.0, vDepth));
  a = clamp(max(a, fres) + foam*0.6, 0.0, 1.0);

  float f = 1.0 - exp(-uFog*uFog*dist*dist);
  col = mix(col, uFogColor, f); a = mix(a, 1.0, f);
  gl_FragColor = vec4(col, a);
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
    uShallow: { value: V3(0.04, 0.5, 0.5) }, uDeep: { value: V3(0.004, 0.16, 0.32) },
    uFog: { value: 0.0017 }, uLight: { value: 1 }, uSunI: { value: 1 },
  };
  const waterGeo = new THREE.PlaneGeometry(640, 640, 512, 512); waterGeo.rotateX(-Math.PI / 2);
  const water = new THREE.Mesh(waterGeo, new THREE.ShaderMaterial({
    uniforms: waterU, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, transparent: true, depthWrite: false,
  }));
  water.frustumCulled = false; water.renderOrder = 1; scene.add(water);

  /* ---- Terrain (in Kacheln, damit Index-Puffer < 65k Vertices bleiben) ---- */
  {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const sand = V3(0.78, 0.68, 0.48), wet = V3(0.5, 0.42, 0.3), grass = V3(0.2, 0.36, 0.12), grass2 = V3(0.3, 0.42, 0.14), rock = V3(0.36, 0.34, 0.32), sea = V3(0.55, 0.5, 0.38), c = new THREE.Color();
    function tile(x0, x1, z0, z1, SP) {
      const sx = Math.max(1, Math.round((x1 - x0) / SP)), sz = Math.max(1, Math.round((z1 - z0) / SP));
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, sx, sz); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
      const pos = g.attributes.position, colors = new Float32Array(pos.count * 3), nor = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), z = pos.getZ(i), h = terrainH(x, z); pos.setY(i, h);
        const e = 0.6, dx = terrainH(x + e, z) - terrainH(x - e, z), dz = terrainH(x, z + e) - terrainH(x, z - e);
        const nl = Math.hypot(dx, 2 * e, dz); nor.set([-dx / nl, 2 * e / nl, -dz / nl], i * 3);
        const n = Math.sin(x * 0.31) * Math.sin(z * 0.27) * 0.5 + Math.sin(x * 1.3 + z * 0.9) * 0.25 + (Math.sin(x * 12.9898 + z * 78.233) * 43758.5453 % 1) * 0.1;
        if (h < 0) c.copy(sand).lerp(sea, smooth(0, -6, h)).multiplyScalar(1 - smooth(-2, -18, h) * 0.5);
        else if (h < 0.5) c.copy(wet).lerp(sand, smooth(0.0, 0.5, h));
        else if (h < 1.9) c.copy(sand).multiplyScalar(1 + n * 0.06);
        else { c.copy(sand).lerp(n > 0 ? grass : grass2, smooth(1.5, 2.8, h + n * 0.5)); c.lerp(rock, smooth(14, 32, h + n * 4)); }
        c.multiplyScalar(0.92 + n * 0.1);
        colors.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      const t = new THREE.Mesh(g, mat); t.receiveShadow = true; worldGroup.add(t);
    }
    const xe = [-360, -180, 0, 180, 360], ze = [-320, -160, 0, 120];
    for (let ix = 0; ix < xe.length - 1; ix++) for (let iz = 0; iz < ze.length - 1; iz++) tile(xe[ix], xe[ix + 1], ze[iz], ze[iz + 1], 1.25);
    // weite, flache Meeresboden-Kacheln bis hinter den Horizont
    tile(-900, -360, -320, 120, 6); tile(360, 900, -320, 120, 6);
    tile(-900, 0, 120, 700, 12); tile(0, 900, 120, 700, 12);
  }

  /* ---- ferne Inseln ---- */
  for (const [x, z, r, hgt] of [[-210, 230, 70, 38], [150, 300, 110, 55], [330, 190, 55, 26], [-60, 420, 90, 40]]) {
    const g = new THREE.ConeGeometry(r, hgt, 14, 6); g.translate(0, hgt / 2 - 3, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 1 + Math.sin(i * 12.9898) * 0.12; p.setXYZ(i, p.getX(i) * k, p.getY(i) * (0.85 + (Math.sin(i * 78.233) * 0.5 + 0.5) * 0.3), p.getZ(i) * k); }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2c4a36, roughness: 1, flatShading: true }));
    m.position.set(x, 0, z); worldGroup.add(m);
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
    dock.add(pole, arm, bulb, pl); lampLights.push(pl); lampBulbs.push(bulb);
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
    const g = new THREE.PlaneGeometry(0.9, 3.4, 4, 8); g.translate(0, 1.7, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const y = p.getY(i), x = p.getX(i); p.setZ(i, -Math.pow(y / 3.4, 2) * 1.5 + Math.abs(x) * 0.5 * (y / 3.4)); p.setX(i, x * (1 - 0.6 * (y / 3.4))); }
    g.computeVertexNormals(); return g;
  })();
  const frondMat = new THREE.MeshStandardMaterial({ color: 0x2f7a2c, roughness: 0.7, side: THREE.DoubleSide });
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
    for (let i = 0; i < 9; i++) {
      const f = new THREE.Mesh(frondGeo, frondMat); f.scale.setScalar(s * rnd(0.85, 1.1)); f.castShadow = true;
      f.rotation.set(rnd(0.9, 1.3), (i / 9) * Math.PI * 2 + rnd(-0.2, 0.2), 0, 'YXZ'); crown.add(f);
    }
    g.add(crown); g.position.set(x, y - 0.1, z); g.rotation.y = rnd(0, 6.28); worldGroup.add(g);
  }
  const avoid = (x, z) => Math.abs(x) < 9 && z > -40 || (Math.abs(x - MARKET.x) < 5 && Math.abs(z - MARKET.z) < 5);
  let placed = 0;
  for (let tries = 0; tries < 800 && placed < 42; tries++) {
    const x = rnd(-160, 160), z = rnd(-70, -20), i = shoreZ(x) - z, h = terrainH(x, z);
    if (i < 3.5 || i > 30 || avoid(x, z)) continue;
    palm(x, z, rnd(0.8, 1.3)); placed++;
  }
  { // Felsen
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
  { // Gras-Büschel (Instanced)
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

  /* ---- Boot am Steg ---- */
  const boat = new THREE.Group();
  {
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
    renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);

  const quality = { level: 2 };
  function setQuality(l) {
    quality.level = l;
    renderer.setPixelRatio(l === 2 ? Math.min(devicePixelRatio || 1, 2) : l === 1 ? 1 : 0.75);
    renderer.shadowMap.enabled = l > 0; sun.castShadow = l > 0; bloom.enabled = l > 0;
    sun.shadow.mapSize.set(l === 2 ? 2048 : 1024, l === 2 ? 2048 : 1024); sun.shadow.map?.dispose(); sun.shadow.map = null;
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    resize();
  }

  let clock = 0;
  const _boatN = new THREE.Vector3();
  function update(dt, focus) {
    clock += dt; waterU.uTime.value = clock;
    // Wasser folgt der Kamera (gerastert auf Gitterweite)
    const cell = 640 / 512;
    water.position.set(Math.round(camera.position.x / cell) * cell, 0, Math.round(camera.position.z / cell) * cell);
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
      cubeTimer.t = 0; worldGroup.visible = false; water.visible = false; particles.visible = false; rings.forEach((r) => (r.visible = false)); aim.visible = false;
      const hid = scene.children.filter((c) => c.userData.hideInCube); hid.forEach((c) => (c.visible = false));
      cubeCam.position.set(camera.position.x, 1, camera.position.z); cubeCam.update(renderer, scene);
      worldGroup.visible = true; water.visible = true; particles.visible = true; hid.forEach((c) => (c.visible = true));
      rings.forEach((r) => (r.visible = r.userData.t < 1));
    }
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
