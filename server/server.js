// Bigfoot: Night Watch — game server.
//  • Multiplayer: players connect over a WebSocket and join channels ("lobby", and one per game server).
//    Each player's small "presence" (position, flashlight, voice clip…) is relayed to the others.
//  • Accounts: sign up / sign in, cloud saves, the money check and the leaderboard (accounts.js).
//  • The shared world of each game server: the night, the clock, the creature's health and death,
//    bounties, and every tree knocked down (worlds.js).
// The creature's movement itself is worked out in the browser of the player nearest to it.
'use strict';
const http = require('http');
const { WebSocketServer } = require('ws');
const store = require('./store');
const Accounts = require('./accounts');
const Worlds = require('./worlds');

const PORT = +process.env.PORT || 10000;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const MAX_PRESENCE = 12000, MAX_PER_CHANNEL = 12, MAX_LOBBY = 2000, MAX_CHANNELS_PER_SOCKET = 4, RATE = 60;
const okName = s => typeof s === 'string' && /^(lobby|s-[a-z0-9-]{1,40})$/.test(s);
const okId = s => typeof s === 'string' && /^[a-z0-9]{6,24}$/.test(s);
const originOk = o => !ORIGINS.length || ORIGINS.includes(o);

(async () => {
  const db = await store.open();
  const acc = Accounts.make(db), worlds = Worlds.make(acc);
  const RPC = { register: acc.register, login: acc.login, resume: acc.resume, save: acc.save, logout: acc.logout, remove: acc.remove, board: acc.board };
  const channels = new Map(); // name -> Map(memberId -> {ws, p})

  const server = http.createServer((req, res) => {
    const h = { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (req.url === '/' || req.url.startsWith('/health')) {
      let n = 0; for (const [, m] of channels) n += m.size;
      res.writeHead(200, h); res.end('ok ' + channels.size + ' channels, ' + n + ' members, accounts in ' + db.kind);
    } else { res.writeHead(404, h); res.end('not found'); }
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024, perMessageDeflate: false, verifyClient: info => originOk(info.origin) });

  const send = (ws, msg) => { if (ws.readyState === 1) try { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch (e) {} };
  function broadcast(ch, msg, exceptId) { const m = channels.get(ch); if (!m) return; const s = JSON.stringify(msg); for (const [id, v] of m) if (id !== exceptId) send(v.ws, s); }
  function leave(ws, ch) {
    const id = ws.joined.get(ch); if (!id) return; ws.joined.delete(ch);
    const m = channels.get(ch); if (!m) return;
    const v = m.get(id); if (v && v.ws === ws) { m.delete(id); broadcast(ch, { t: 'x', ch, id }); }
    if (!m.size) { channels.delete(ch); worlds.drop(ch); }
  }
  const hpT = new Map();
  function sendHp(ch, w) { // health updates go out at most 8 times a second per world
    const now = Date.now(); if (!w.dead && now - (hpT.get(ch) || 0) < 125) { if (!hpT.get(ch + '!')) { hpT.set(ch + '!', 1); setTimeout(() => { hpT.delete(ch + '!'); const w2 = worlds.get(ch); if (w2) sendHp(ch, w2); }, 130); } return; }
    hpT.set(ch, now); broadcast(ch, w.dead ? { t: 'w', ch, w: worlds.view(ch) } : { t: 'hp', ch, hp: Math.round(w.hp), max: w.max });
  }

  wss.on('connection', (ws, req) => {
    ws.joined = new Map(); ws.alive = true; ws.tokens = RATE; ws.last = Date.now();
    ws.ctx = { ip: (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), user: null };
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', async (buf, isBin) => {
      if (isBin) return;
      const now = Date.now(); ws.tokens = Math.min(RATE, ws.tokens + (now - ws.last) * RATE / 1000); ws.last = now;
      if (ws.tokens < 1) return; ws.tokens--;
      let d; try { d = JSON.parse(buf.toString()); } catch (e) { return; }
      if (!d || typeof d !== 'object') return;
      // accounts
      if (d.t === 'rpc') {
        const f = RPC[d.n]; if (!f || typeof d.id !== 'number') return;
        try { send(ws, { t: 'rpc', id: d.id, r: await f(d.a || {}, ws.ctx) }); }
        catch (e) { send(ws, { t: 'rpc', id: d.id, e: String(e && e.message || e).slice(0, 200) }); }
        return;
      }
      if (!okName(d.ch)) return;
      const ch = d.ch;
      if (d.t === 'ping') { send(ws, { t: 'pong', ch }); return; }
      if (d.t === 'join') {
        if (!okId(d.id)) return;
        if (!ws.joined.has(ch) && ws.joined.size >= MAX_CHANNELS_PER_SOCKET) { send(ws, { t: 'err', ch, e: 'too many channels' }); return; }
        let m = channels.get(ch); if (!m) channels.set(ch, m = new Map());
        const old = m.get(d.id);
        if (!old && m.size >= (ch === 'lobby' ? MAX_LOBBY : MAX_PER_CHANNEL)) { send(ws, { t: 'err', ch, e: 'full' }); return; }
        const p = d.p === undefined ? null : d.p; if (JSON.stringify(p).length > MAX_PRESENCE) return;
        if (old && old.ws !== ws) old.ws.joined.delete(ch);
        m.set(d.id, { ws, p }); ws.joined.set(ch, d.id);
        const snap = {}; for (const [id, v] of m) snap[id] = v.p;
        send(ws, { t: 'snap', ch, m: snap });
        const w = worlds.view(ch); if (w) send(ws, { t: 'w', ch, w });
        broadcast(ch, { t: 'p', ch, id: d.id, p }, d.id);
        return;
      }
      const id = ws.joined.get(ch); if (!id) return;
      if (d.t === 'p') {
        const p = d.p === undefined ? null : d.p; if (JSON.stringify(p).length > MAX_PRESENCE) return;
        const m = channels.get(ch), v = m && m.get(id); if (!v || v.ws !== ws) return; v.p = p;
        broadcast(ch, { t: 'p', ch, id, p }, id);
      } else if (d.t === 'leave') leave(ws, ch);
      else if (ch === 'lobby') return;
      // ---- the shared world (game channels only)
      else if (d.t === 'setup') { const w = worlds.get(ch) || worlds.setup(ch, d.cfg); broadcast(ch, { t: 'w', ch, w: worlds.view(ch) }); }
      else if (d.t === 'next') { const w = worlds.get(ch); if (w && (Date.now() - w.t0) / 1000 * .01 >= 9.3) { worlds.next(ch); broadcast(ch, { t: 'w', ch, w: worlds.view(ch) }); } }
      else if (d.t === 'hit') { const w = worlds.hit(ch, id, ws.ctx.user, d.d); if (w) sendHp(ch, w); }
      else if (d.t === 'cut') { const c = worlds.cut(ch, d.d || {}); if (c) broadcast(ch, { t: 'cut', ch, c, by: id }); }
      else if (d.t === 'crater') { const c = worlds.crater(ch, d.d || {}); if (c) broadcast(ch, { t: 'crater', ch, c, by: id }); }
    });
    ws.on('close', () => { for (const ch of [...ws.joined.keys()]) leave(ws, ch); });
    ws.on('error', () => {});
  });
  setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch (e) {} } }, 20000);
  server.listen(PORT, () => console.log('Night Watch server listening on ' + PORT));
})().catch(e => { console.error(e); process.exit(1); });
