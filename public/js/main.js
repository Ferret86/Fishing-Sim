import * as THREE from 'three';
import { createWorld } from './world.js';
import { Avatar, FishingLine, makeBobber, makeFishMesh } from './models.js';
import { Net } from './net.js';
import { loadAssets, tickAssets } from './assets.js';
import { Sound } from './audio.js';
import {
  FISH, FISH_BY_ID, RARITIES, UPGRADES, UPGRADE_KEYS, DEFAULT_LEVELS, DAY_LENGTH, DOCK, MARKET,
  terrainH, walkY, onDock, clamp, lerp, smooth, fmt, gear, rollFish, rollWeight, fishPrice,
} from './data.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rnd = (a, b) => a + Math.random() * (b - a);

/* ====================== Speicherstand ====================== */
const SAVE_KEY = 'fishsim.save.v1';
const COLORS = ['#e8553d', '#f2a33a', '#e8d44d', '#5bc46a', '#2fb8a8', '#3d8fe8', '#8b6be8', '#e86bb4', '#f0f0f0', '#4a4f5a'];
function loadSave() {
  const d = { name: '', color: COLORS[0], money: 0, lv: { ...DEFAULT_LEVELS }, bucket: [], dex: {}, caught: 0, earned: 0 };
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s) { Object.assign(d, s); d.lv = { ...DEFAULT_LEVELS, ...(s.lv || {}) }; } } catch { /* leer */ }
  return d;
}
const save = loadSave();
const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* voll */ } };

/* ====================== Menü ====================== */
const nameIn = $('nameIn');
nameIn.value = save.name;
COLORS.forEach((c) => {
  const d = document.createElement('div'); d.className = 'sw' + (c === save.color ? ' sel' : ''); d.style.background = c;
  d.onclick = () => { save.color = c; [...$('colors').children].forEach((n) => n.classList.toggle('sel', n === d)); };
  $('colors').appendChild(d);
});
$('playBtn').onclick = start;
nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(); });

let started = false;
async function start() {
  if (started) return; started = true;
  save.name = (nameIn.value.trim() || 'Angler').slice(0, 16); persist();
  $('playBtn').disabled = true; $('menuStatus').textContent = 'Verbinde…';
  const snd = new Sound(); snd.start();
  const net = new Net();
  $('menuStatus').textContent = 'Lade Modelle…';
  await loadAssets();
  const world = createWorld($('gl'));
  const ok = await net.connect({ name: save.name, color: save.color, rod: save.lv.rod });
  $('menuStatus').textContent = ok ? '' : 'Offline-Modus (kein Server erreichbar)';
  $('menu').classList.add('hidden'); $('hud').classList.remove('hidden');
  run(world, net, snd, ok);
}

/* ====================== Spiel ====================== */
function run(world, net, snd, online) {
  const { scene, camera } = world;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

  /* ---- Zeit (serversynchron) ---- */
  let timeOffset = 0, dayLen = DAY_LENGTH, prices = {}, remotes = new Map(), boardList = [];
  const startPhase = 0.07;
  if (!online) timeOffset = startPhase * DAY_LEN_MS() - Date.now() % DAY_LEN_MS();
  function DAY_LEN_MS() { return dayLen * 1000; }
  const phaseNow = () => (window.__fs && window.__fs.forcePhase != null) ? window.__fs.forcePhase : (((Date.now() + timeOffset) % DAY_LEN_MS()) / DAY_LEN_MS() + 1) % 1;
  const priceMult = (id) => prices[id] ?? 1;

  /* ---- Spieler ---- */
  const me = { x: 0, y: DOCK.y, z: -12, ry: 0, moving: false, vy: 0 };
  const avatar = new Avatar(save.color, '');
  avatar.group.position.set(me.x, me.y, me.z); scene.add(avatar.group);
  const line = new FishingLine(scene); const bobber = makeBobber(); bobber.visible = false; scene.add(bobber);
  let yaw = 0, pitch = -0.14;

  /* ---- Unterwasser-Fische (Ambiente) ---- */
  const ambient = [];
  { const shallow = FISH.filter((f) => !f.junk && f.depth[0] <= 3 && f.r <= 1);
    for (let i = 0; i < 26; i++) {
      const def = shallow[i % shallow.length], m = makeFishMesh(def); const s = rnd(0.5, 0.95); m.scale.setScalar(s);
      scene.add(m); ambient.push({ m, cx: rnd(-34, 34), cz: rnd(-14, 6), rad: rnd(3, 11), ang: rnd(0, 6.28), sp: rnd(0.12, 0.35) * (Math.random() < 0.5 ? 1 : -1), y: -rnd(0.5, 1.8), ph: rnd(0, 6) });
    } }
  function updateAmbient(t, dt) {
    for (const a of ambient) {
      a.ang += a.sp * dt; const x = a.cx + Math.cos(a.ang) * a.rad, z = a.cz + Math.sin(a.ang * 1.3) * a.rad * 0.6;
      const floor = terrainH(x, z), ok = floor < -0.6;
      a.m.visible = ok; if (!ok) continue;
      const nx = a.cx + Math.cos(a.ang + 0.05) * a.rad, nz = a.cz + Math.sin((a.ang + 0.05) * 1.3) * a.rad * 0.6;
      a.m.position.set(x, Math.max(a.y + Math.sin(t + a.ph) * 0.12, floor + 0.35), z);
      a.m.rotation.y = Math.atan2((nx - x) * Math.sign(a.sp), (nz - z) * Math.sign(a.sp));
      a.m.userData.tail && (a.m.userData.tail.rotation.y = Math.sin(t * 7 + a.ph) * 0.45);
    }
  }

  /* ====================== Eingabe ====================== */
  const keys = {}; let fireHeld = false, firePressed = false, mouseFire = false, spaceFire = false;
  let locked = false, noLock = false, uiOpen = false, rmb = false;
  const canvas = $('gl');
  const typing = () => document.activeElement === $('chatIn');
  addEventListener('keydown', (e) => {
    if (typing()) { if (e.key === 'Enter') sendChat(); else if (e.key === 'Escape') $('chatIn').blur(); e.stopPropagation(); return; }
    if (e.repeat) return;
    keys[e.code] = true;
    if (e.code === 'Space') { e.preventDefault(); if (!uiOpen) { spaceFire = true; firePressed = true; } }
    if (e.code === 'KeyE') interact();
    if (e.code === 'KeyL') toggleModal('dex');
    if (e.code === 'Escape' && uiOpen) closeModal();
    if (e.code === 'Tab') { e.preventDefault(); $('board').classList.remove('hidden'); renderBoard(); }
    if (e.code === 'KeyG') { const l = (world.quality?.level ?? 2); cycleQuality(); }
    if (e.code === 'Enter' && !uiOpen) { if (document.pointerLockElement) document.exitPointerLock(); $('chatIn').focus(); e.preventDefault(); }
    if (e.code === 'KeyM') { snd.on = !snd.on; snd.master.gain.value = snd.on ? 0.7 : 0; toast(snd.on ? '🔊 Ton an' : '🔇 Ton aus'); }
  });
  addEventListener('keyup', (e) => {
    keys[e.code] = false;
    if (e.code === 'Space') spaceFire = false;
    if (e.code === 'Tab') $('board').classList.add('hidden');
  });
  let qLevel = 2;
  function cycleQuality() { qLevel = (qLevel + 2) % 3; world.setQuality(qLevel); toast('Grafik: ' + ['Niedrig', 'Mittel', 'Hoch'][qLevel]); }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    snd.start();
    if (uiOpen) return;
    if (e.button === 2) { rmb = true; return; }
    if (!locked && !noLock) { try { canvas.requestPointerLock(); } catch { noLock = true; } return; }
    mouseFire = true; firePressed = true;
  });
  addEventListener('mouseup', (e) => { if (e.button === 2) rmb = false; else mouseFire = false; });
  document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; $('lockHint').classList.toggle('hidden', locked || noLock || uiOpen); });
  document.addEventListener('pointerlockerror', () => { noLock = true; $('lockHint').classList.add('hidden'); });
  addEventListener('mousemove', (e) => {
    if (!(locked || rmb) || uiOpen) return;
    yaw -= e.movementX * 0.0024; pitch = clamp(pitch - e.movementY * 0.0024, -0.75, 0.65);
  });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseFire = spaceFire = false; });
  setTimeout(() => { if (!locked && !noLock) $('lockHint').classList.remove('hidden'); }, 600);

  /* ====================== UI-Helfer ====================== */
  function toast(msg, ms = 2600) {
    const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg; $('toasts').appendChild(d);
    setTimeout(() => d.remove(), ms); while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  }
  function feed(text, kind = '', r = 0) {
    const d = document.createElement('div'); d.className = 'feedItem ' + kind + (r >= 3 ? ' r' + r : ''); d.textContent = text; $('feed').appendChild(d);
    setTimeout(() => d.remove(), 8000); while ($('feed').children.length > 5) $('feed').firstChild.remove();
  }
  function chatLine(name, text, self) {
    const d = document.createElement('div'); const b = document.createElement('b'); b.textContent = name + ': '; d.append(b, document.createTextNode(text));
    if (self) b.style.color = '#ffe29a';
    $('chatLog').appendChild(d); while ($('chatLog').children.length > 7) $('chatLog').firstChild.remove();
    setTimeout(() => d.remove(), 30000);
  }
  function sendChat() {
    const v = $('chatIn').value.trim(); $('chatIn').value = ''; $('chatIn').blur();
    if (!v) return;
    if (net.connected) net.send({ t: 'chat', m: v }); else chatLine(save.name, v, true);
  }
  const bucketCap = () => gear(save.lv, 'bucket').cap;
  function refreshHUD() {
    $('money').textContent = fmt(save.money);
    $('bucket').textContent = `${save.bucket.length}/${bucketCap()}`;
    $('online').textContent = `👥 ${remotes.size + 1}${net.connected ? '' : ' (offline)'}`;
  }

  /* ---- Netzwerk ---- */
  function spawnRemote(p) {
    if (remotes.has(p.id)) return;
    const av = new Avatar(p.color || '#fff', p.name); scene.add(av.group);
    const ln = new FishingLine(scene), bb = makeBobber(); bb.visible = false; scene.add(bb);
    const r = { id: p.id, name: p.name, av, ln, bb, x: p.x ?? 0, z: p.z ?? -10, ry: p.ry ?? 0, tx: p.x ?? 0, tz: p.z ?? -10, try: p.ry ?? 0, mv: 0, fs: p.fs || 0, bx: p.bx || 0, bz: p.bz || 0, y: DOCK.y, lastX: p.x ?? 0, lastZ: p.z ?? -10 };
    remotes.set(p.id, r);
  }
  function dropRemote(id) {
    const r = remotes.get(id); if (!r) return;
    scene.remove(r.av.group, r.ln.mesh, r.bb); remotes.delete(id);
  }
  net.on.welcome = (m) => {
    timeOffset = m.now - Date.now(); dayLen = m.dayLen || dayLen; prices = m.prices || {};
    m.players.forEach(spawnRemote); boardList = m.board || [];
    if (m.news) feed('📈 ' + m.news, 'rare');
    refreshHUD();
  };
  net.on.pj = (m) => { spawnRemote(m.p); refreshHUD(); };
  net.on.pl = (m) => { dropRemote(m.id); refreshHUD(); };
  net.on.snap = (m) => {
    for (const [id, x, z, ry, mv, fs, bx, bz] of m.p) {
      const r = remotes.get(id); if (!r) continue;
      r.tx = x; r.tz = z; r.try = ry; r.mv = mv; r.fs = fs; r.bx = bx; r.bz = bz;
    }
  };
  net.on.chat = (m) => chatLine(m.name, m.m, m.id === net.id);
  net.on.feed = (m) => { if (m.kind === 'rare' && m.text.startsWith(save.name + ' ')) return; feed(m.text, m.kind, m.r || 0); };
  net.on.board = (m) => { boardList = m.list; if (!$('board').classList.contains('hidden')) renderBoard(); };
  net.on.prices = (m) => { prices = m.m; if (m.news) feed('📈 ' + m.news, 'rare'); if (uiOpen && modalTab === 'sell') renderModal(); };
  net.on.close = () => { toast('Verbindung zum Server verloren – Offline-Modus'); remotes.forEach((_, id) => dropRemote(id)); refreshHUD(); };

  function renderBoard() {
    const rows = (net.connected ? boardList : [{ id: 0, name: save.name, caught: save.caught, earned: save.earned, best: null, rod: save.lv.rod }]);
    const b = $('board'); b.innerHTML = '<h3>🏆 Rangliste</h3><table><thead><tr><th>#</th><th>Angler</th><th>Fänge</th><th>Verdient</th><th>Bester Fang</th></tr></thead><tbody></tbody></table>';
    const tb = b.querySelector('tbody');
    rows.forEach((p, i) => {
      const tr = document.createElement('tr'); const best = p.best ? `${FISH_BY_ID[p.best.id]?.name ?? ''} ${p.best.w} kg` : '–';
      [i + 1, p.name + (p.id === net.id || !net.connected ? ' (du)' : ''), p.caught, '💰 ' + fmt(p.earned), best].forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
      tb.appendChild(tr);
    });
  }

  /* ====================== Modal: Markt / Lexikon ====================== */
  let modalTab = 'sell';
  const nearMarket = () => Math.hypot(me.x - MARKET.x, me.z - MARKET.z) < MARKET.radius;
  function openModal(tab) { uiOpen = true; modalTab = tab; if (document.pointerLockElement) document.exitPointerLock(); $('modal').classList.remove('hidden'); $('lockHint').classList.add('hidden'); renderModal(); }
  function closeModal() { uiOpen = false; $('modal').classList.add('hidden'); }
  function toggleModal(tab) { if (uiOpen) closeModal(); else openModal(tab === 'dex' ? 'dex' : 'sell'); }
  $('modalClose').onclick = closeModal;
  function interact() {
    if (uiOpen) { closeModal(); return; }
    if (fs.state !== 'idle') return;
    if (nearMarket()) openModal('sell'); else toast('Der Fischmarkt ist am Anfang des Stegs.');
  }
  function renderModal() {
    const tabs = [['sell', '💰 Verkaufen'], ['gear', '🛠 Ausrüstung'], ['dex', '📖 Lexikon']];
    $('modalTabs').innerHTML = ''; tabs.forEach(([k, n]) => {
      const t = document.createElement('div'); t.className = 'tab' + (k === modalTab ? ' on' : ''); t.textContent = n;
      t.onclick = () => { if ((k === 'sell' || k === 'gear') && !nearMarket()) { toast('Das geht nur am Fischmarkt.'); return; } snd.click(); modalTab = k; renderModal(); };
      $('modalTabs').appendChild(t);
    });
    const body = $('modalBody'); body.innerHTML = '';
    if (modalTab === 'sell') renderSell(body); else if (modalTab === 'gear') renderGear(body); else renderDex(body);
  }
  function renderSell(body) {
    if (!save.bucket.length) { body.innerHTML = '<div class="muted" style="padding:30px;text-align:center">Dein Eimer ist leer. Geh angeln! 🎣</div>'; return; }
    const total = save.bucket.reduce((s, f) => s + Math.round(f.v * priceMult(f.id)), 0);
    const top = document.createElement('div'); top.className = 'row';
    top.innerHTML = `<div class="grow"><div class="nm">Marta kauft deinen Fang</div><div class="ds">Marktpreise schwanken – beobachte den Ticker oben rechts.</div></div><button class="btn" id="sellAll">Alles verkaufen · 💰 ${fmt(total)}</button>`;
    body.appendChild(top);
    top.querySelector('#sellAll').onclick = () => sellAll();
    save.bucket.forEach((f, i) => {
      const def = FISH_BY_ID[f.id], rar = RARITIES[def.r], mult = priceMult(f.id), v = Math.round(f.v * mult);
      const r = document.createElement('div'); r.className = 'row';
      r.innerHTML = `<span class="tag" style="background:${rar.color}">${rar.name}</span><div class="grow"><div class="nm">${esc(def.name)}</div><div class="ds">${f.w} kg${mult !== 1 ? ` · Nachfrage ×${mult.toFixed(2)}` : ''}</div></div><div class="price">💰 ${fmt(v)}</div><button class="btn small">Verkaufen</button>`;
      r.querySelector('button').onclick = () => sellOne(i);
      body.appendChild(r);
    });
  }
  function sellOne(i) {
    const f = save.bucket[i]; if (!f) return; const v = Math.round(f.v * priceMult(f.id));
    save.bucket.splice(i, 1); pay(v); renderModal();
  }
  function sellAll() {
    const v = save.bucket.reduce((s, f) => s + Math.round(f.v * priceMult(f.id)), 0);
    if (!v && !save.bucket.length) return; save.bucket.length = 0; pay(v); renderModal();
  }
  function pay(v) { save.money += v; save.earned += v; snd.coin(); net.send({ t: 'sell', v }); persist(); refreshHUD(); }
  function renderGear(body) {
    UPGRADE_KEYS.forEach((k) => {
      const u = UPGRADES[k], lv = save.lv[k], cur = u.levels[lv], next = u.levels[lv + 1];
      const d = document.createElement('div'); d.className = 'up';
      const stat = (l) => k === 'rod' ? `Reichweite ${l.reach} m · Fangbereich ${Math.round(l.bar * 100)}%` : k === 'reel' ? `Einholtempo ×${l.gain}` : k === 'bait' ? `Bisszeit ×${l.wait} · Glück +${l.luck}` : k === 'line' ? `Fluchtverlust ×${l.loss}` : `Platz für ${l.cap} Fische`;
      d.innerHTML = `<div class="hd"><span class="ic">${u.icon}</span><div class="grow" style="flex:1"><div class="nm">${u.name}: ${esc(cur.name)}</div><div class="ds">${stat(cur)}</div></div></div>
        <div class="pips">${u.levels.map((_, i) => `<div class="pip ${i <= lv ? 'on' : ''}"></div>`).join('')}</div>`;
      if (next) {
        const row = document.createElement('div'); row.className = 'row'; row.style.margin = '0';
        row.innerHTML = `<div class="grow"><div class="nm">Nächste Stufe: ${esc(next.name)}</div><div class="ds">${stat(next)}</div></div><div class="price up-price">💰 ${fmt(next.price)}</div><button class="btn small">Kaufen</button>`;
        const btn = row.querySelector('button'); btn.disabled = save.money < next.price;
        btn.onclick = () => { if (save.money < next.price) return; save.money -= next.price; save.lv[k]++; snd.win(1); toast(`${u.icon} ${next.name} gekauft!`); persist(); refreshHUD(); renderModal(); };
        d.appendChild(row);
      } else d.insertAdjacentHTML('beforeend', '<div class="muted">✔ Maximale Stufe erreicht</div>');
      body.appendChild(d);
    });
  }
  function renderDex(body) {
    const g = document.createElement('div'); g.className = 'dexgrid';
    const found = FISH.filter((f) => save.dex[f.id]).length;
    body.insertAdjacentHTML('beforeend', `<div class="muted" style="margin-bottom:10px">Entdeckt: ${found} / ${FISH.length}</div>`);
    FISH.forEach((f) => {
      const e = save.dex[f.id], rar = RARITIES[f.r]; const d = document.createElement('div'); d.className = 'dex' + (e ? '' : ' lock');
      d.innerHTML = e ? `<span class="tag" style="background:${rar.color}">${rar.name}</span><div class="nm">${esc(f.name)}</div><div class="ds">Gefangen: ${e.n}× · Rekord ${e.best} kg<br>Tiefe ${f.depth[0]}–${Math.min(f.depth[1], 24)} m${f.night ? ' · nur nachts' : ''}</div>`
        : `<div class="nm">???</div><div class="ds">Noch nicht gefangen<br>${rar.name}</div>`;
      g.appendChild(d);
    });
    body.appendChild(g);
  }

  /* ====================== Angeln ====================== */
  const fs = {
    state: 'idle', power: 0, powerDir: 1, t: 0, flight: null, land: V(), landLocal: V(), depth: 0, pick: null, weight: 0, biteAt: 0, biteWindow: 0,
    attractor: null, att: { a: 0, r: 10 }, nibbles: [], dip: 0, mg: null, lastRipple: 0, flyFish: null, charged: 0,
  };
  const tip = V(), tmp = V(), tmp2 = V();
  const lookF = () => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

  function aimTarget(power) {
    const reach = gear(save.lv, 'rod').reach, d = 5 + power * (reach - 5), f = lookF();
    return { x: me.x + f.x * d, z: me.z + f.z * d, d };
  }
  const validWater = (x, z) => terrainH(x, z) < -0.7 && !onDock(x, z);

  function startCharge() {
    if (save.bucket.length >= bucketCap()) { toast('🪣 Dein Eimer ist voll! Verkaufe deine Fische am Markt.'); return; }
    fs.state = 'charging'; fs.power = 0; fs.powerDir = 1; avatar.rodTarget = -0.15; snd.click();
  }
  function release() {
    if (fs.power < 0.06) { fs.state = 'idle'; return; }
    const t = aimTarget(fs.power);
    if (!validWater(t.x, t.z)) { fs.state = 'idle'; toast('Zu flach / kein Wasser – wirf weiter hinaus!'); avatar.rodTarget = 0.9; return; }
    avatar.tipWorld(tip); fs.flight = { u: 0, dur: 0.45 + t.d * 0.011, from: tip.clone(), to: V(t.x, 0, t.z), arc: 2 + t.d * 0.09 };
    fs.state = 'casting'; avatar.rodTarget = 1.55; snd.whoosh(); bobber.visible = true; bobber.position.copy(tip);
    setTimeout(() => { if (fs.state === 'casting' || fs.state === 'waiting') avatar.rodTarget = 1.0; }, 260);
  }
  function landBobber() {
    const { to } = fs.flight; fs.land.set(to.x, 0, to.z);
    fs.depth = clamp(-terrainH(to.x, to.z), 0.7, 30);
    world.splash(to.x, 0.1, to.z, 26, 1); world.ripple(to.x, to.z, 3.2); snd.splash(1);
    // Fang auswürfeln
    const night = world.state.night > 0.5, luck = gear(save.lv, 'bait').luck;
    fs.pick = rollFish(fs.depth, night, luck); fs.weight = rollWeight(fs.pick);
    const bait = gear(save.lv, 'bait').wait;
    fs.biteAt = rnd(3.5, 9) * bait * (1 + fs.pick.r * 0.14) + 1.2; fs.t = 0;
    // sichtbarer Fisch, der sich dem Köder nähert
    const m = makeFishMesh(fs.pick); const size = fs.pick.junk ? 1 : clamp(Math.cbrt(fs.weight) * 0.38, 0.4, 2.1); m.scale.setScalar(size);
    scene.add(m); fs.attractor = m; fs.att = { a: rnd(0, 6.28), r: 11 + size * 2, size, x: 0, z: 0 };
    fs.nibbles = [0.55, 0.72, 0.86].map((p) => ({ p, done: false })); fs.dip = 0; fs.state = 'waiting';
  }
  function clearAttractor() { if (fs.attractor) { scene.remove(fs.attractor); fs.attractor = null; } }
  function reelIn(msg) {
    clearAttractor(); fs.state = 'idle'; bobber.visible = false; line.hide(); fs.mg = null; avatar.rodTarget = 0.9;
    $('reel').classList.add('hidden'); $('bite').classList.add('hidden'); if (msg) toast(msg);
  }
  function hook() {
    fs.state = 'reeling'; snd.splash(0.6); world.splash(fs.land.x, 0.1, fs.land.z, 14, 0.8); $('bite').classList.add('hidden');
    const r = RARITIES[fs.pick.r];
    fs.mg = { bar: 0.5, vel: 0, fish: 0.5, ft: 0.5, tNext: 0, prog: 0.32, size: gear(save.lv, 'rod').bar, speed: r.speed * (0.9 + clamp(Math.log10(fs.weight + 1) * 0.12, 0, 0.4)), erratic: r.erratic, pull: 0 };
    fs.reelFrom = fs.land.clone(); $('reel').classList.remove('hidden'); avatar.rodTarget = 0.65;
  }
  function updateReel(dt) {
    const m = fs.mg, hold = fireHeld, gain = gear(save.lv, 'reel').gain, loss = gear(save.lv, 'line').loss;
    m.vel += (hold ? 3.3 : -2.7) * dt; m.vel = clamp(m.vel, -1.7, 1.7); m.bar += m.vel * dt;
    const half = m.size / 2;
    if (m.bar < half) { m.bar = half; m.vel = Math.abs(m.vel) * 0.25; } else if (m.bar > 1 - half) { m.bar = 1 - half; m.vel = -Math.abs(m.vel) * 0.25; }
    m.tNext -= dt;
    if (m.tNext <= 0) { m.ft = rnd(0.06, 0.94); m.tNext = rnd(0.5, 1.5) / m.erratic; if (fs.pick.r >= 3 && Math.random() < 0.35) m.ft = Math.random() < 0.5 ? 0.05 : 0.95; }
    const d = m.ft - m.fish; m.fish += Math.sign(d) * Math.min(Math.abs(d) * 3.2, m.speed) * dt; m.fish = clamp(m.fish, 0.03, 0.97);
    const inside = Math.abs(m.fish - m.bar) < half;
    m.prog += inside ? 0.2 * gain * dt : -0.15 * loss * dt * (1 + fs.pick.r * 0.12);
    if (inside && Math.random() < dt * 6) snd.reel();
    m.prog = clamp(m.prog, 0, 1);
    $('reelZone').style.bottom = ((m.bar - half) * 100) + '%'; $('reelZone').style.height = (m.size * 100) + '%';
    $('reelFish').style.bottom = (m.fish * 100) + '%'; $('reelFish').textContent = fs.pick.kind === 'boot' ? '🥾' : fs.pick.kind === 'can' ? '🥫' : fs.pick.kind === 'chest' ? '🧰' : '🐟';
    $('reelProgFill').style.height = (m.prog * 100) + '%';
    $('reelZone').style.filter = inside ? 'none' : 'saturate(.2) brightness(.8)';
    if (m.prog >= 1) landFish();
    else if (m.prog <= 0) { snd.lose(); reelIn('💨 Die Schnur ist gerissen – der Fisch ist weg!'); }
  }
  function landFish() {
    snd.win(fs.pick.r); $('reel').classList.add('hidden');
    const def = fs.pick, kg = fs.weight, v = fishPrice(def, kg);
    fs.flyFish = { m: attractorOrNew(), u: 0, from: bobberPos(), to: V(me.x, me.y + 1.4, me.z), def, kg, v };
    fs.state = 'landing'; bobber.visible = false; line.hide(); avatar.rodTarget = 1.2;
    world.splash(fs.land.x, 0.2, fs.land.z, 30, 1.3); snd.splash(1.2);
  }
  function attractorOrNew() { const m = fs.attractor || makeFishMesh(fs.pick); if (!m.parent) scene.add(m); fs.attractor = null; return m; }
  const bobberPos = () => bobber.position.clone();
  function finishCatch() {
    const { def, kg, v } = fs.flyFish; scene.remove(fs.flyFish.m); fs.flyFish = null;
    save.bucket.push({ id: def.id, w: kg, v }); save.caught++;
    const e = save.dex[def.id] || (save.dex[def.id] = { n: 0, best: 0 }); const isNew = e.n === 0, isRec = kg > e.best && e.n > 0; e.n++; e.best = Math.max(e.best, kg);
    persist(); refreshHUD(); net.send({ t: 'catch', id: def.id, w: kg });
    const rar = RARITIES[def.r], card = $('catchCard');
    card.innerHTML = `<div class="rar" style="color:${rar.color}">${rar.name}</div><div class="big">${esc(def.name)}</div><div>${kg} kg</div><div class="val">💰 ${fmt(v)}</div>${isNew ? '<div class="rar" style="color:#9dffd8;margin-top:6px">✨ Neu im Lexikon!</div>' : isRec ? '<div class="rar" style="color:#ffe29a;margin-top:6px">🏅 Neuer Rekord!</div>' : ''}`;
    card.style.boxShadow = `0 0 40px ${rar.color}55`; card.classList.remove('hidden'); card.style.animation = 'none'; void card.offsetWidth; card.style.animation = '';
    clearTimeout(finishCatch.t); finishCatch.t = setTimeout(() => card.classList.add('hidden'), 3200);
    if (def.r >= 2) feed(`Du hast ${def.name} (${kg} kg) gefangen!`, 'rare', def.r);
    fs.state = 'idle'; avatar.rodTarget = 0.9;
    if (save.bucket.length >= bucketCap()) toast('🪣 Eimer voll – ab zum Markt!');
  }

  function updateFishing(dt, t) {
    const aimOn = fs.state === 'charging';
    world.aim.visible = aimOn; $('power').classList.toggle('on', aimOn);
    if (fs.state === 'idle') {
      if (firePressed && !uiOpen && !typing()) startCharge();
      $('depth').textContent = '–';
    } else if (fs.state === 'charging') {
      fs.power += fs.powerDir * dt * 0.85; if (fs.power >= 1) { fs.power = 1; fs.powerDir = -1; } if (fs.power <= 0) { fs.power = 0; fs.powerDir = 1; }
      const tg = aimTarget(fs.power), ok = validWater(tg.x, tg.z), dep = -terrainH(tg.x, tg.z);
      $('powerFill').style.width = (fs.power * 100) + '%';
      $('powerTxt').textContent = ok ? `Wurfweite ${tg.d.toFixed(0)} m · Wassertiefe ${dep.toFixed(0)} m` : 'Zu flach – weiter hinaus!';
      $('depth').textContent = ok ? dep.toFixed(0) + ' m' : '–';
      world.aim.position.set(tg.x, world.waveH(tg.x, tg.z) + 0.06, tg.z); world.aim.material.color.set(ok ? 0xaaffe6 : 0xff7a6a);
      world.aim.scale.setScalar(1 + Math.sin(t * 6) * 0.08);
      avatar.rodTarget = -0.15 - fs.power * 0.35;
      if (!fireHeld) release();
    } else if (fs.state === 'casting') {
      const f = fs.flight; f.u += dt / f.dur; const u = Math.min(f.u, 1);
      avatar.tipWorld(tip); f.from.copy(tip);
      bobber.position.set(lerp(f.from.x, f.to.x, u), lerp(f.from.y, world.waveH(f.to.x, f.to.z), u) + f.arc * Math.sin(Math.PI * u), lerp(f.from.z, f.to.z, u));
      line.set(tip, bobber.position, 0.5 * (1 - u) + 0.3);
      if (f.u >= 1) landBobber();
    } else if (fs.state === 'waiting') {
      fs.t += dt; avatar.tipWorld(tip);
      const prog = clamp(fs.t / fs.biteAt, 0, 1), A = fs.att;
      // Fisch kreist ein
      const ease = prog * prog; A.a += dt * (1.4 + prog * 1.5); const r = Math.max(0.45, A.r * (1 - ease)) + Math.sin(t * 2) * 0.1;
      const ox = fs.land.x + Math.cos(A.a) * r, oz = fs.land.z + Math.sin(A.a) * r;
      const fy = -(0.55 + A.size * 0.28);
      fs.attractor.position.set(ox, fy + Math.sin(t * 3) * 0.05, oz);
      fs.attractor.rotation.y = Math.atan2(-Math.sin(A.a), Math.cos(A.a));
      fs.attractor.userData.tail && (fs.attractor.userData.tail.rotation.y = Math.sin(t * 9) * 0.5);
      for (const n of fs.nibbles) if (!n.done && prog >= n.p) { n.done = true; fs.dip = 0.12; snd.nibble(); world.ripple(fs.land.x, fs.land.z, 1.2, 1.2); }
      fs.dip = Math.max(0, fs.dip - dt * 0.5);
      bobPlace(t, -fs.dip * 0.9);
      line.set(tip, bobber.position, 0.15 + Math.min(0.9, tip.distanceTo(bobber.position) * 0.012));
      if (firePressed && !uiOpen) reelIn();
      if (fs.t >= fs.biteAt) {
        fs.state = 'bite'; fs.biteWindow = 1.5 - fs.pick.r * 0.08; snd.bite(); snd.splash(0.5);
        world.splash(fs.land.x, 0.1, fs.land.z, 18, 0.9); world.ripple(fs.land.x, fs.land.z, 2.4, 1.2); $('bite').classList.remove('hidden');
      }
    } else if (fs.state === 'bite') {
      fs.biteWindow -= dt; avatar.tipWorld(tip);
      bobPlace(t, -0.28 + Math.sin(t * 40) * 0.04);
      fs.attractor.position.x += (fs.land.x - fs.attractor.position.x) * 0.2; fs.attractor.position.z += (fs.land.z - fs.attractor.position.z) * 0.2;
      line.set(tip, bobber.position, 0.08);
      avatar.rodTarget = 0.9 + Math.sin(t * 30) * 0.05;
      if (firePressed && !uiOpen) hook();
      else if (fs.biteWindow <= 0) { snd.lose(); reelIn('Zu langsam – der Fisch hat den Köder genommen.'); }
    } else if (fs.state === 'reeling') {
      avatar.tipWorld(tip); const m = fs.mg;
      // Schwimmer wird zum Steg gezogen, Fisch zappelt
      const pull = 1 - m.prog, bx = lerp(me.x + lookF().x * 4, fs.reelFrom.x, pull), bz = lerp(me.z + lookF().z * 4, fs.reelFrom.z, pull);
      const jitter = 0.6 * (1 - Math.abs(m.fish - m.bar) * 1.2);
      fs.land.set(lerp(fs.land.x, bx, 0.08) + Math.sin(t * 9) * 0.02 * jitter, 0, lerp(fs.land.z, bz, 0.08) + Math.cos(t * 7) * 0.02 * jitter);
      bobPlace(t, -0.12);
      if (fs.attractor) { fs.attractor.position.set(fs.land.x + Math.sin(t * 6) * 0.3, -0.5, fs.land.z + Math.cos(t * 5) * 0.3); fs.attractor.rotation.y += dt * 4; fs.attractor.userData.tail && (fs.attractor.userData.tail.rotation.y = Math.sin(t * 25) * 0.7); }
      line.set(tip, bobber.position, 0.02);
      if (t - fs.lastRipple > 0.35) { fs.lastRipple = t; world.ripple(fs.land.x, fs.land.z, 1.8, 1); if (Math.random() < 0.5) world.splash(fs.land.x, 0.1, fs.land.z, 5, 0.6); }
      avatar.rodTarget = 0.62 + Math.sin(t * 22) * 0.06 * (fireHeld ? 1 : 0.4);
      updateReel(dt);
    } else if (fs.state === 'landing') {
      const f = fs.flyFish; f.u += dt / 0.85; const u = Math.min(f.u, 1);
      f.m.position.set(lerp(f.from.x, f.to.x, u), lerp(f.from.y, f.to.y, u) + Math.sin(Math.PI * u) * 3.2, lerp(f.from.z, f.to.z, u));
      f.m.rotation.set(Math.sin(u * 14) * 0.5, f.m.rotation.y + dt * 6, 0);
      f.m.scale.setScalar(lerp(f.m.scale.x, f.def.junk ? 1.1 : clamp(Math.cbrt(f.kg) * 0.38, 0.5, 1.6), 0.1));
      f.m.userData.tail && (f.m.userData.tail.rotation.y = Math.sin(t * 40) * 0.7);
      if (f.u >= 1) finishCatch();
    }
    // Hinweistext
    const nm = nearMarket();
    const h = fs.state === 'idle' ? (nm ? '[E] Fischmarkt – verkaufen & aufrüsten' : (me.moving ? '' : 'Linke Maustaste / Leertaste halten zum Auswerfen'))
      : fs.state === 'waiting' ? 'Warte auf einen Biss … (Klick = Angel einholen)'
      : fs.state === 'bite' ? 'JETZT KLICKEN!'
      : fs.state === 'reeling' ? 'Halte Klick / Leertaste: grüner Bereich muss auf dem Fisch bleiben' : '';
    if ($('hint').textContent !== h) $('hint').textContent = h;
    if (fs.state !== 'charging') $('powerTxt').textContent = '';
    if (fs.state === 'idle' || fs.state === 'landing') { if (!fs.flyFish) line.hide(); }
    if (fs.state === 'waiting' || fs.state === 'reeling' || fs.state === 'bite') $('depth').textContent = fs.depth.toFixed(0) + ' m';
  }
  function bobPlace(t, dip) {
    const x = fs.land.x, z = fs.land.z; bobber.position.set(x, world.waveH(x, z) + 0.03 + dip, z); bobber.scale.setScalar(clamp(1 + Math.hypot(x - me.x, z - me.z) * 0.05, 1, 4.5)); bobber.rotation.z = Math.sin(t * 1.7) * 0.1; bobber.rotation.x = Math.cos(t * 1.3) * 0.1;
  }

  /* ====================== Bewegung & Kamera ====================== */
  const SPEED = 4.2; let stepT = 0;
  function blocked(x, z) { return x > 0.8 && x < 5.8 && z > -26.6 && z < -22.9; }
  function updateMovement(dt) {
    const canMove = fs.state === 'idle' && !uiOpen && !typing();
    let fwd = 0, str = 0;
    if (canMove) { fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0); str = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0); }
    if (!locked && !uiOpen) { if (keys.ArrowLeft) yaw += dt * 1.8; if (keys.ArrowRight) yaw -= dt * 1.8; }
    me.moving = false;
    if (fwd || str) {
      const f = lookF(), rx = -Math.cos(yaw), rz = Math.sin(yaw);
      let dx = f.x * fwd + rx * str, dz = f.z * fwd + rz * str; const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      const sp = SPEED * (keys.ShiftLeft || keys.ShiftRight ? 1.65 : 1) * dt;
      const nx = me.x + dx * sp, nz = me.z + dz * sp;
      if (walkY(nx, nz) !== null && !blocked(nx, nz)) { me.x = nx; me.z = nz; me.moving = true; }
      else if (walkY(nx, me.z) !== null && !blocked(nx, me.z)) { me.x = nx; me.moving = true; }
      else if (walkY(me.x, nz) !== null && !blocked(me.x, nz)) { me.z = nz; me.moving = true; }
      me.ry = Math.atan2(dx, dz);
      if (me.moving) { stepT -= dt; if (stepT <= 0) { stepT = keys.ShiftLeft ? 0.26 : 0.4; snd.step(); } }
    }
    if (fs.state !== 'idle' || me.moving === false && (mouseFire || spaceFire)) { // beim Angeln zur Blickrichtung drehen
      if (fs.state !== 'idle') me.ry = lerpAngle(me.ry, yaw, 1 - Math.exp(-dt * 12));
    }
    const gy = walkY(me.x, me.z) ?? me.y; me.y += (gy - me.y) * Math.min(1, dt * 12);
    avatar.group.position.set(me.x, me.y, me.z);
    avatar.group.rotation.y = lerpAngle(avatar.group.rotation.y, me.ry, 1 - Math.exp(-dt * 14));
    avatar.update(dt, me.moving, keys.ShiftLeft ? 1.5 : 1);
  }
  function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return a + d * t; }
  const camPos = V(), camLook = V();
  function updateCamera(dt, t) {
    const cp = Math.cos(pitch), look = V(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    const right = V(-Math.cos(yaw), 0, Math.sin(yaw));
    let dist = 4.8 + (fs.state === 'charging' ? 0.5 : 0);
    const target = V(me.x, me.y + 1.65, me.z).addScaledVector(right, 0.55);
    camPos.copy(target).addScaledVector(look, -dist);
    const minY = Math.max(world.waveH(camPos.x, camPos.z) + 0.55, terrainH(camPos.x, camPos.z) + 0.6);
    if (camPos.y < minY) camPos.y = minY;
    camera.position.lerp(camPos, 1 - Math.exp(-dt * 25));
    camLook.copy(camera.position).add(look);
    camera.lookAt(camLook);
    const fov = 62 + (fs.state === 'reeling' ? -6 : 0) + (me.moving && (keys.ShiftLeft) ? 5 : 0);
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
  }

  /* ====================== Remote-Spieler ====================== */
  function updateRemotes(dt, t) {
    for (const r of remotes.values()) {
      const k = 1 - Math.exp(-dt * 10);
      r.x += (r.tx - r.x) * k; r.z += (r.tz - r.z) * k; r.ry = lerpAngle(r.ry, r.try, k);
      const moving = Math.hypot(r.tx - r.x, r.tz - r.z) > 0.05;
      const gy = walkY(r.x, r.z) ?? DOCK.y; r.y += (gy - r.y) * k;
      r.av.group.position.set(r.x, r.y, r.z); r.av.group.rotation.y = r.ry;
      r.av.rodTarget = r.fs === 1 ? -0.4 : r.fs === 3 ? 0.62 + Math.sin(t * 22) * 0.05 : r.fs === 2 ? 1.0 : 0.9;
      r.av.update(dt, moving);
      if (r.fs >= 2) {
        r.av.tipWorld(tmp); r.bb.visible = true;
        const dip = r.fs === 3 ? -0.1 : 0; r.bb.position.set(r.bx, world.waveH(r.bx, r.bz) + 0.03 + dip, r.bz); r.bb.scale.setScalar(clamp(1 + Math.hypot(r.bx - camera.position.x, r.bz - camera.position.z) * 0.04, 1, 4.5));
        r.ln.set(tmp, r.bb.position, r.fs === 3 ? 0.03 : 0.3);
      } else { r.bb.visible = false; r.ln.hide(); }
    }
  }

  /* ====================== Hauptschleife ====================== */
  let last = performance.now(), netT = 0, saveT = 0, clockT = 0;
  const FSNUM = { idle: 0, charging: 1, casting: 2, waiting: 2, bite: 2, reeling: 3, landing: 0 };
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1); last = now; const t = world.time();
    fireHeld = mouseFire || spaceFire;
    world.setTime(phaseNow());
    updateMovement(dt); updateFishing(dt, t); updateCamera(dt, t); updateAmbient(t, dt); updateRemotes(dt, t);
    tickAssets(t); world.update(dt, { x: me.x, y: me.y, z: me.z });
    firePressed = false;
    snd.setNight(world.state.night);
    // Netzwerk 10 Hz
    netT += dt; if (netT > 0.1) {
      netT = 0;
      net.send({ t: 'st', x: me.x, z: me.z, ry: avatar.group.rotation.y, mv: me.moving ? 1 : 0, fs: FSNUM[fs.state], bx: fs.land.x, bz: fs.land.z, rod: save.lv.rod });
    }
    clockT += dt; if (clockT > 0.5) {
      clockT = 0; const p = phaseNow(), h = (p * 24 + 6) % 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
      $('clock').textContent = `${world.state.night > 0.5 ? '🌙' : world.state.dayK > 0.6 ? '☀️' : '🌅'} ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      refreshHUD();
    }
    saveT += dt; if (saveT > 15) { saveT = 0; persist(); }
    world.render();
  }
  addEventListener('beforeunload', persist);
  refreshHUD(); requestAnimationFrame((n) => { last = n; frame(n); });
  window.__fs = { forcePhase: null, world, fs, me, save, remotes, net, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, set pitch(v) { pitch = v; }, press() { firePressed = true; }, hold(v) { mouseFire = v; }, openModal, toast };
}
