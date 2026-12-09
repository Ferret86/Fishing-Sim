// Fishing-Sim Server: statische Dateien + WebSocket-Multiplayer
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { FISH, FISH_BY_ID, DAY_LENGTH, clamp } from './public/js/data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 32;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
const ROOTS = [
  ['/vendor/three/', path.join(__dirname, 'node_modules/three')],
  ['/', path.join(__dirname, 'public')],
];

const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url.endsWith('/')) url += 'index.html';
  for (const [prefix, root] of ROOTS) {
    if (!url.startsWith(prefix)) continue;
    const file = path.normalize(path.join(root, url.slice(prefix.length)));
    if (!file.startsWith(root + path.sep)) break;
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404); res.end('Not found');
});

/* ---------- Spielzustand ---------- */
const players = new Map();
let nextId = 1;
const prices = Object.fromEntries(FISH.map((f) => [f.id, 1]));
let marketNews = '';

function updatePrices() {
  // Zufallsbewegung mit Rückkehr zur Mitte (0.6 – 1.6)
  for (const id of Object.keys(prices)) {
    if (FISH_BY_ID[id].junk && id !== 'chest') continue;
    const p = prices[id];
    prices[id] = +clamp(p + (1 - p) * 0.25 + (Math.random() - 0.5) * 0.45, 0.6, 1.6).toFixed(2);
  }
  const ids = Object.keys(prices).filter((i) => !FISH_BY_ID[i].junk);
  const hot = ids.reduce((a, b) => (prices[a] > prices[b] ? a : b));
  marketNews = `Hohe Nachfrage: ${FISH_BY_ID[hot].name} (×${prices[hot].toFixed(2)})`;
  broadcast({ t: 'prices', m: prices, news: marketNews });
}
setInterval(updatePrices, 90_000);

const publicInfo = (p) => ({ id: p.id, name: p.name, color: p.color, rod: p.rod });
const board = () =>
  [...players.values()]
    .map((p) => ({ id: p.id, name: p.name, caught: p.caught, earned: p.earned, best: p.best, rod: p.rod }))
    .sort((a, b) => b.earned - a.earned)
    .slice(0, 12);

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function broadcast(msg, except) {
  const s = JSON.stringify(msg);
  for (const p of players.values()) if (p.ws !== except && p.ws.readyState === 1) p.ws.send(s);
}
const cleanName = (s) => String(s || '').replace(/[^\p{L}\p{N} _\-.]/gu, '').trim().slice(0, 16) || 'Angler';
const num = (v, lo, hi, d = 0) => (Number.isFinite(+v) ? clamp(+v, lo, hi) : d);

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
wss.on('connection', (ws) => {
  if (players.size >= MAX_PLAYERS) { send(ws, { t: 'full' }); ws.close(); return; }
  let me = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    const now = Date.now();

    if (m.t === 'join' && !me) {
      me = {
        ws, id: nextId++, name: cleanName(m.name), color: String(m.color || '#e8553d').slice(0, 9).replace(/[^#0-9a-fA-F]/g, ''),
        x: 0, z: -10, ry: 0, mv: 0, fs: 0, bx: 0, bz: 0, rod: num(m.rod, 0, 5),
        caught: 0, earned: 0, best: null, lastCatch: 0, lastChat: 0,
      };
      players.set(me.id, me);
      send(ws, {
        t: 'welcome', id: me.id, now, dayLen: DAY_LENGTH, prices, news: marketNews,
        players: [...players.values()].filter((p) => p !== me).map((p) => ({ ...publicInfo(p), x: p.x, z: p.z, ry: p.ry, fs: p.fs, bx: p.bx, bz: p.bz })),
        board: board(),
      });
      broadcast({ t: 'pj', p: publicInfo(me) }, ws);
      broadcast({ t: 'feed', text: `${me.name} ist dem Steg beigetreten.`, kind: 'join' });
      return;
    }
    if (!me) return;

    if (m.t === 'st') {
      me.x = num(m.x, -400, 400); me.z = num(m.z, -400, 400); me.ry = num(m.ry, -10, 10);
      me.mv = m.mv ? 1 : 0; me.fs = num(m.fs, 0, 5) | 0; me.bx = num(m.bx, -600, 600); me.bz = num(m.bz, -600, 600);
      me.rod = num(m.rod, 0, 5) | 0;
    } else if (m.t === 'catch') {
      const def = FISH_BY_ID[m.id];
      if (!def || now - me.lastCatch < 2500) return;
      const kg = num(m.w, def.kg[0] * 0.99, def.kg[1] * 1.01, def.kg[0]);
      me.lastCatch = now;
      if (def.junk && def.id !== 'chest') return;
      me.caught++;
      if (!me.best || kg * (1 + def.r) > me.best.score) me.best = { id: def.id, w: kg, score: kg * (1 + def.r) };
      if (def.r >= 2) broadcast({ t: 'feed', text: `${me.name} hat ${def.name} (${kg} kg) gefangen!`, kind: 'rare', r: def.r });
    } else if (m.t === 'sell') {
      me.earned += Math.round(num(m.v, 0, 1e7));
      if (m.v > 0) send(ws, { t: 'board', list: board() });
    } else if (m.t === 'chat') {
      if (now - me.lastChat < 800) return;
      me.lastChat = now;
      const text = String(m.m || '').trim().slice(0, 140);
      if (text) broadcast({ t: 'chat', id: me.id, name: me.name, m: text });
    }
  });

  ws.on('close', () => {
    if (!me) return;
    players.delete(me.id);
    broadcast({ t: 'pl', id: me.id });
    broadcast({ t: 'feed', text: `${me.name} hat den Steg verlassen.`, kind: 'join' });
  });
  ws.on('error', () => {});
});

// 10 Hz Snapshot
setInterval(() => {
  if (!players.size) return;
  broadcast({ t: 'snap', p: [...players.values()].map((p) => [p.id, +p.x.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2), p.mv, p.fs, +p.bx.toFixed(1), +p.bz.toFixed(1), p.rod]) });
}, 100);
setInterval(() => broadcast({ t: 'board', list: board() }), 5000);

server.listen(PORT, () => console.log(`🎣 Fishing-Sim läuft auf http://localhost:${PORT}`));
