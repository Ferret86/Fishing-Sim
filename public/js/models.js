import * as THREE from 'three';
import { fishFromAsset, propFromAsset, hasModel, cloneModel } from './assets.js';

/* ---------- Fisch-Meshes ---------- */
const geoCache = new Map();
const matCache = new Map();
const col = (h) => new THREE.Color(h);

function gradientBody(def) {
  const g = new THREE.SphereGeometry(0.5, 20, 14);
  g.scale(0.17 * def.h, 0.3 * def.h, 0.6 * def.len);
  const pos = g.attributes.position, colors = new Float32Array(pos.count * 3);
  const back = col(def.c[0]).convertSRGBToLinear(), belly = col(def.c[1]).convertSRGBToLinear(), tmp = new THREE.Color();
  const hh = 0.15 * def.h;
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.smoothstep(pos.getY(i), -hh * 0.9, hh * 0.7);
    tmp.copy(belly).lerp(back, t);
    // dunklerer Rücken zum Schwanz hin
    colors.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export function makeFishMesh(def) {
  const g = new THREE.Group();
  const kind = def.kind || 'fish';
  if (kind === 'boot' || kind === 'can' || kind === 'chest') {
    const p = propFromAsset(kind, kind === 'can' ? 1.8 : kind === 'chest' ? 1.0 : 1.0);
    if (p) { p.userData.size = kind === 'boot' ? 0.5 : kind === 'can' ? 0.4 : 0.8; if (def.glow && kind === 'chest') p.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.emissive = new THREE.Color(0x553a00); o.material.emissiveIntensity = 0.5; } }); return p; }
  }
  if (kind !== 'boot' && kind !== 'can' && kind !== 'chest') { const f = fishFromAsset(def); if (f) return f; }
  const m = (k, fn) => { if (!matCache.has(k)) matCache.set(k, fn()); return matCache.get(k); };

  if (kind === 'boot') {
    const mat = m('boot', () => new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 0.9 }));
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 0.2), mat); a.position.set(0, 0.17, -0.04);
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.36), mat); b.position.set(0, 0.06, 0.08);
    g.add(a, b); g.userData.size = 0.5; return g;
  }
  if (kind === 'can') {
    const mat = m('can', () => new THREE.MeshStandardMaterial({ color: 0x8a5a40, roughness: 0.6, metalness: 0.6 }));
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.22, 16), mat); a.rotation.z = Math.PI / 2;
    g.add(a); g.userData.size = 0.4; return g;
  }
  if (kind === 'chest') {
    const wood = m('cw', () => new THREE.MeshStandardMaterial({ color: 0x7a4a24, roughness: 0.8 }));
    const gold = m('cg', () => new THREE.MeshStandardMaterial({ color: 0xe8c040, roughness: 0.3, metalness: 0.9, emissive: 0x553a00, emissiveIntensity: 0.6 }));
    const a = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.28, 0.32), wood); a.position.y = 0.14;
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.5, 12, 1, false, 0, Math.PI), wood); b.rotation.z = Math.PI / 2; b.rotation.y = Math.PI / 2; b.position.y = 0.28;
    b.rotation.set(0, 0, Math.PI / 2); b.rotation.order = 'YXZ'; b.rotation.x = 0;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.34), gold); band.position.y = 0.16;
    g.add(a, b, band); g.userData.size = 0.8; return g;
  }

  let body = geoCache.get('b' + def.id);
  if (!body) { body = gradientBody(def); geoCache.set('b' + def.id, body); }
  const bodyMat = m('bm' + def.id, () => new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.35, metalness: 0.25,
    emissive: def.glow ? col(def.c[0]) : 0x000000, emissiveIntensity: def.glow ? 0.35 : 0,
  }));
  const finMat = m('fm' + def.id, () => new THREE.MeshStandardMaterial({
    color: col(def.c[0]).multiplyScalar(0.85), roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 0.92,
  }));
  g.add(new THREE.Mesh(body, bodyMat));

  const L = def.len, H = def.h;
  // Schwanzflosse (Pivot für Animation)
  const tailPivot = new THREE.Group(); tailPivot.position.set(0, 0, -0.52 * L);
  const tfin = new THREE.Mesh(new THREE.ConeGeometry(0.2 * H, 0.3 * L, 3), finMat);
  tfin.rotation.x = -Math.PI / 2; tfin.scale.set(0.15, 1, 1); tfin.position.z = -0.12 * L; tfin.rotation.z = 0;
  tailPivot.add(tfin); g.add(tailPivot); g.userData.tail = tailPivot;
  // Rückenflosse
  const bigDorsal = kind === 'shark';
  const df = new THREE.Mesh(new THREE.ConeGeometry(0.1 * H, (bigDorsal ? 0.5 : 0.22) * H, 3), finMat);
  df.scale.set(0.2, 1, 2.2); df.position.set(0, 0.28 * H + (bigDorsal ? 0.08 : 0), 0.03 * L); df.rotation.x = -0.35; g.add(df);
  // Brustflossen
  for (const s of [-1, 1]) {
    const pf = new THREE.Mesh(new THREE.ConeGeometry(0.06 * H, 0.2 * L, 3), finMat);
    pf.scale.set(0.2, 1, 1); pf.position.set(0.12 * H * s, -0.08 * H, 0.18 * L); pf.rotation.set(Math.PI / 2 + 0.3, 0, s * 0.9); g.add(pf);
  }
  // Augen
  const eyeMat = m('eye', () => new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.2 }));
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.028 * Math.max(H, 0.7), 8, 6), eyeMat);
    e.position.set(0.1 * H * s, 0.05 * H, 0.38 * L); g.add(e);
  }
  if (kind === 'sword') {
    const bill = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.8 * L, 8), m('bill', () => new THREE.MeshStandardMaterial({ color: 0x8b95a5, roughness: 0.3, metalness: 0.7 })));
    bill.rotation.x = Math.PI / 2; bill.position.z = 0.6 * L + 0.4 * L; g.add(bill);
  }
  if (kind === 'shark') {
    const hg = new THREE.Mesh(new THREE.BoxGeometry(0.55 * H, 0.06 * H, 0.14 * L), bodyMat.clone());
    hg.material.vertexColors = false; hg.material.color = col(def.c[0]).multiplyScalar(1.1);
    hg.position.z = 0.55 * L; g.add(hg);
  }
  g.userData.size = L;
  return g;
}

/* ---------- Namensschild ---------- */
export function makeLabel(text, color = '#ffffff') {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.font = '600 30px "Segoe UI", system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const w = Math.min(244, x.measureText(text).width + 28);
  x.fillStyle = 'rgba(8,20,34,.62)'; x.beginPath(); x.roundRect(128 - w / 2, 8, w, 48, 24); x.fill();
  x.fillStyle = color; x.fillText(text, 128, 33);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, fog: false }));
  s.scale.set(2.0, 0.5, 1); return s;
}

/* ---------- Avatar ---------- */
export class Avatar {
  constructor(color = '#e8553d', name = '', npc = false) {
    this.group = new THREE.Group();
    this.walk = 0; this.rodAngle = 0.9; this.rodTarget = 0.9;
    const skin = new THREE.MeshStandardMaterial({ color: 0xe0b08c, roughness: 0.7 });
    const shirt = new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2c3e55, roughness: 0.8 });
    const hatM = new THREE.MeshStandardMaterial({ color: npc ? 0x2a5a8a : 0xf2e2b0, roughness: 0.9 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x22201e, roughness: 0.8 });
    const cast = (m) => { m.castShadow = true; return m; };

    this.body = new THREE.Group(); this.group.add(this.body);
    const glb = hasModel('angler') ? cloneModel('angler') : null;
    if (glb) {
      glb.traverse((o) => {
        if (!o.isMesh) return; o.castShadow = true;
        if (o.material && (o.material.name === 'M_Shirt' || o.material.name === 'M_Hat')) {
          o.material = o.material.clone();
          if (o.material.name === 'M_Shirt') o.material.color.set(color);
          else if (npc) o.material.color.set(0x7aa8d8);
        }
      });
      const get = (n) => glb.getObjectByName(n);
      const torso = get('Torso'), head = get('Head'), aL = get('ArmL'), aR = get('ArmR'), lL = get('LegL'), lR = get('LegR');
      this.body.add(torso, head);
      this.armL = aL; this.armR = aR; this.body.add(aL, aR);
      this.legs = [lL, lR]; this.group.add(lL, lR);
    } else {
    const torso = cast(new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.42, 6, 14), shirt)); torso.position.y = 1.12; this.body.add(torso);
    const head = cast(new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 16), skin)); head.position.y = 1.7; this.body.add(head);
    const brim = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.03, 24), hatM)); brim.position.y = 1.82; this.body.add(brim);
    const top = cast(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.17, 20), hatM)); top.position.y = 1.9; this.body.add(top);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.245, 0.04, 20), shirt); band.position.y = 1.85; this.body.add(band);
    for (const s of [-1, 1]) { // Augen
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), dark); e.position.set(0.085 * s, 1.72, 0.19); this.body.add(e);
    }
    // Beine
    this.legs = [];
    for (const s of [-1, 1]) {
      const p = new THREE.Group(); p.position.set(0.12 * s, 0.82, 0);
      const l = cast(new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.5, 4, 10), pants)); l.position.y = -0.38;
      const f = cast(new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.3), dark)); f.position.set(0, -0.8, 0.05);
      p.add(l, f); this.group.add(p); this.legs.push(p);
    }
    // Arme
    this.armL = new THREE.Group(); this.armL.position.set(0.33, 1.38, 0);
    this.armR = new THREE.Group(); this.armR.position.set(-0.33, 1.38, 0);
    for (const a of [this.armL, this.armR]) {
      const m = cast(new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.42, 4, 10), shirt)); m.position.y = -0.24; a.add(m);
      const h = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), skin); h.position.y = -0.52; a.add(h);
      this.body.add(a);
    }
    }
    // Rute (in rechter Hand = -x, da Avatar nach +z schaut)
    this.rod = new THREE.Group(); this.rod.position.set(-0.33, 0.95, 0.1);
    const rodGLB = hasModel('rod') ? cloneModel('rod') : null;
    if (rodGLB) { rodGLB.scale.setScalar(1.4); rodGLB.traverse((o) => { if (o.isMesh) o.castShadow = true; }); this.rod.add(rodGLB); this.reel = new THREE.Object3D(); this.rod.add(this.reel); this.tip = new THREE.Object3D(); this.tip.position.y = 3.35; this.rod.add(this.tip); this.body.add(this.rod); }
    else {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.5 });
    const rodGeo = new THREE.CylinderGeometry(0.012, 0.03, 3.4, 8); rodGeo.translate(0, 1.4, 0);
    this.rod.add(cast(new THREE.Mesh(rodGeo, mat)));
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.4, 10), new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.9 })); grip.position.y = 0.05; this.rod.add(grip);
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.06, 14), new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.9, roughness: 0.25 }));
    reel.rotation.z = Math.PI / 2; reel.position.set(0.06, 0.35, 0); this.rod.add(reel); this.reel = reel;
    this.tip = new THREE.Object3D(); this.tip.position.y = 3.1; this.rod.add(this.tip);
    this.body.add(this.rod);
    }
    if (npc) this.rod.visible = false;

    this.label = null;
    if (name) { this.label = makeLabel(name); this.label.position.y = 2.55; this.group.add(this.label); }
    this.armR.rotation.x = -1.2;
  }
  setName(name) {
    if (this.label) { this.group.remove(this.label); this.label.material.map.dispose(); }
    this.label = makeLabel(name); this.label.position.y = 2.55; this.group.add(this.label);
  }
  /** rod: Winkel (0 = senkrecht, größer = vorgeneigt) */
  update(dt, moving, speed = 1) {
    this.walk += dt * (moving ? 9 * speed : 0);
    const sw = moving ? Math.sin(this.walk) * 0.7 : 0;
    this.legs[0].rotation.x = THREE.MathUtils.lerp(this.legs[0].rotation.x, sw, 0.3);
    this.legs[1].rotation.x = THREE.MathUtils.lerp(this.legs[1].rotation.x, -sw, 0.3);
    this.armL.rotation.x = -sw * 0.8;
    this.body.position.y = moving ? Math.abs(Math.sin(this.walk)) * 0.04 : 0;
    this.rodAngle += (this.rodTarget - this.rodAngle) * Math.min(1, dt * 10);
    this.rod.rotation.x = this.rodAngle;
    this.armR.rotation.x = -1.0 - this.rodAngle * 0.35;
  }
  tipWorld(out) { this.tip.updateWorldMatrix(true, false); return out.setFromMatrixPosition(this.tip.matrixWorld); }
}

/* ---------- Posenschnur (Instanced-Zylinder) ---------- */
const UP = new THREE.Vector3(0, 1, 0);
export class FishingLine {
  constructor(scene, n = 18) {
    this.n = n;
    const g = new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true); g.translate(0, 0.5, 0);
    this.mesh = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xe9f4ff, transparent: true, opacity: 0.9, fog: true }), n);
    this.mesh.frustumCulled = false; this.mesh.visible = false;
    scene.add(this.mesh);
    this._a = new THREE.Vector3(); this._b = new THREE.Vector3(); this._d = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._m = new THREE.Matrix4(); this._s = new THREE.Vector3();
  }
  /** a = Rutenspitze, b = Schwimmer, sag in Metern */
  set(a, b, sag) {
    const { n } = this, pts = this._pts || (this._pts = Array.from({ length: n + 1 }, () => new THREE.Vector3()));
    const dist = a.distanceTo(b);
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      pts[i].lerpVectors(a, b, u); pts[i].y -= sag * 4 * u * (1 - u);
    }
    for (let i = 0; i < n; i++) {
      this._d.subVectors(pts[i + 1], pts[i]); const len = this._d.length();
      this._q.setFromUnitVectors(UP, this._d.divideScalar(Math.max(len, 1e-5)));
      this._s.set(1, len, 1);
      this._m.compose(pts[i], this._q, this._s); this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = true;
  }
  hide() { this.mesh.visible = false; }
}

/* ---------- Schwimmer ---------- */
export function makeBobber() {
  const pb = propFromAsset('bobber', 3.2);
  if (pb) return pb;
  const g = new THREE.Group();
  const red = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff3b2f, roughness: 0.35, emissive: 0x330500 }));
  const white = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.35 }));
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6), new THREE.MeshStandardMaterial({ color: 0xffd23a, roughness: 0.4, emissive: 0x332200 }));
  stick.position.y = 0.16;
  g.add(red, white, stick); g.traverse((o) => { o.castShadow = true; });
  return g;
}
