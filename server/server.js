// Bigfoot: Night Watch — game server.
//  • Multiplayer: players connect over a WebSocket and join channels ("lobby", and one per game server).
//    Each player's small "presence" (position, flashlight, voice clip…) is relayed to the others.
//  • Accounts: sign up / sign in, cloud saves, the money check and the leaderboard (accounts.js).
//  • The shared world of each game server: the night, the clock, the creature's health and death,
//    bounties, and every tree knocked down (worlds.js).
//  • The creature itself: a headless copy of the game runs it for every woods server (sim.js), when the machine
//    has the memory for it. Otherwise the browser of the player nearest to it runs it, as before.
//  • The rules: the server checks how fast players move and where they shoot from, and decides who is down,
//    who bleeds out, who gets helped up, and who may take a dead player's photos.
'use strict';
const http = require('http');
const { WebSocketServer } = require('ws');
const store = require('./store');
const Accounts = require('./accounts');
const Worlds = require('./worlds');
const Sim = require('./sim');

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
  const channels = new Map(); // name -> Map(memberId -> {ws, p, sim?})
  const viewOf = ch => { const v = worlds.view(ch); if (v) { v.auth = 1; v.sim = sims && sims.id(ch) ? 1 : 0; } return v; };
  const realCount = m => { let n = 0; for (const [, v] of m) if (!v.sim) n++; return n; };
  const wsOf = (ch, id) => { const m = channels.get(ch), v = m && m.get(id); return v && !v.sim ? v.ws : null; };

  // ---------------- the creature, run on the server
  const sims = Sim.make({
    presence(ch, id, p) { const m = channels.get(ch), v = m && m.get(id); if (!v || !v.sim) return; v.p = p; broadcast(ch, { t: 'p', ch, id, p }, id); },
    // the creature wounded or caught someone: tell that player (if the server still has them standing)
    event(ch, e) {
      if (!e || typeof e.id !== 'string') return; const st = life(ch, e.id); if (st.st !== 'alive') return;
      const ws = wsOf(ch, e.id); if (!ws) return;
      if (e.t === 'kill') send(ws, { t: 'kill', ch, k: e.k }); else if (e.t === 'hurt') send(ws, { t: 'hurt', ch });
    },
    gone(ch, id) { const m = channels.get(ch); if (m && m.get(id)) { m.delete(id); broadcast(ch, { t: 'x', ch, id }); } const w = viewOf(ch); if (w) broadcast(ch, { t: 'w', ch, w }); },
  });
  function startSim(ch) {
    if (!sims.on || sims.id(ch)) return; const m = channels.get(ch), w = viewOf(ch); if (!m || !w || w.mp !== 'woods' || !realCount(m)) return;
    const snap = {}; for (const [id, v] of m) if (!v.sim) snap[id] = v.p;
    const id = sims.attach(ch, w, snap); if (!id) return;
    m.set(id, { sim: true, p: null, ws: { readyState: 1, joined: new Map(), send: s => { try { sims.msg(ch, JSON.parse(s)); } catch (e) {} } } });
    const w2 = viewOf(ch); broadcast(ch, { t: 'w', ch, w: w2 });
  }

  // ---------------- the rules: movement, life and death, revives, looting
  const PS = new Map(); // channel -> Map(id -> state)
  const SPEED = { foot: 16, car: 80, boat: 18 }, SLACK = 6, DOWN_MS = 30000, REVIVE_S = 4.8, REVIVE_R = 3.2, LOOT_R = 4;
  function life(ch, id) {
    let M = PS.get(ch); if (!M) PS.set(ch, M = new Map());
    let s = M.get(id); if (!s) M.set(id, s = { st: 'alive', t: 0, lx: null, ly: 0, lz: null, lt: 0, tp: undefined, seat: false, bt: false, vio: 0, fixT: 0, joined: Date.now(), acc: 0, by: null, rvAt: 0, cx: 0, cz: 0, looter: null, lootT: 0, nm: '' });
    return s;
  }
  function rules(ch, id, p, ws) {
    if (!p || typeof p !== 'object' || p.sim) return p;
    const s = life(ch, id), now = Date.now(); if (typeof p.nm === 'string') s.nm = p.nm.slice(0, 20);
    const dn = !!p.dn, gone = !!p.dz || (!!p.d && !p.dn);
    // life and death: players report going down or dying, but only the server stands them back up
    if (s.st === 'alive' && !p.sp) { if (dn) { s.st = 'down'; s.t = now; s.acc = 0; s.by = null; } else if (gone) { s.st = 'dead'; s.t = now; s.cx = s.lx; s.cz = s.lz; } }
    else if (s.st === 'down' && gone) { s.st = 'dead'; s.t = now; s.cx = s.lx; s.cz = s.lz; }
    if (process.env.DEBUG_RULES && s.dbg !== s.st) { console.log('life', id, s.dbg, '->', s.st, JSON.stringify({ d: p.d, dn: p.dn, dz: p.dz })); s.dbg = s.st; }
    // movement: nobody moves faster than their feet, the truck or a boat can take them, except when the game itself moves them
    const pos = Array.isArray(p.p) && p.p.length === 3 && p.p.every(Number.isFinite) ? p.p : null;
    if (pos && !p.sp) {
      const seat = Number.isInteger(p.seat) && p.seat >= 0, boat = !!p.bt, free = s.lx == null || p.tp !== s.tp || seat !== s.seat || boat !== s.bt || s.st === 'dead' || now - s.joined < 8000;
      if (!free) {
        const dt = Math.min(5, (now - s.lt) / 1000), lim = (seat ? SPEED.car : boat ? SPEED.boat : SPEED.foot) * dt + SLACK, d = Math.hypot(pos[0] - s.lx, pos[2] - s.lz);
        if (d > lim) {
          if (!s.vio) s.vio = now;
          if (process.env.DEBUG_RULES) console.log("move check", id, Math.round(d), "lim", Math.round(lim), "tp", p.tp, s.tp);
          if (now - s.vio < 4000) { if (now - s.fixT > 500) { s.fixT = now; send(ws, { t: 'fix', ch, p: [s.lx, s.ly, s.lz] }); } return Object.assign({}, p, { p: [s.lx, s.ly, s.lz] }); }
        }
      }
      s.vio = 0; s.lx = pos[0]; s.ly = pos[1]; s.lz = pos[2]; s.lt = now; s.tp = p.tp; s.seat = seat; s.bt = boat;
      if (s.st === 'down') { s.cx = s.lx; s.cz = s.lz; }
    }
    // helping someone up: the server times it, and only while you stay right beside them
    const rv = p.rv;
    if (s.st === 'alive' && rv && typeof rv.i === 'string' && +rv.p > 0 && s.lx != null) {
      const T = life(ch, rv.i); if (process.env.DEBUG_RULES) console.log("rv", id, "->", rv.i, T.st, T.lx != null && Math.round(Math.hypot(T.lx - s.lx, T.lz - s.lz)), T.acc.toFixed(2));
      if (T.st === 'down' && T.lx != null && Math.hypot(T.lx - s.lx, T.lz - s.lz) < REVIVE_R) {
        if (T.by !== id) { T.by = id; T.acc = 0; T.rvAt = now; }
        T.acc += Math.min(3, (now - T.rvAt) / 1000); T.rvAt = now;
        if (T.acc >= REVIVE_S) { T.st = 'alive'; T.acc = 0; T.by = null; T.tp = undefined; const tw = wsOf(ch, rv.i); if (tw) send(tw, { t: 'rev', ch, by: s.nm }); }
      }
    }
    // taking a dead player's photos: one player at a time, standing at the body
    const lq = p.lq;
    if (s.st === 'alive' && lq && typeof lq.i === 'string' && s.lx != null) {
      const T = life(ch, lq.i);
      if (T.st === 'dead' && T.cx != null && Math.hypot(T.cx - s.lx, T.cz - s.lz) < LOOT_R && (!T.looter || T.looter === id || now - T.lootT > 15000)) {
        if (T.looter !== id || now - T.lootT > 2000) { const tw = wsOf(ch, lq.i); if (tw) send(tw, { t: 'loot', ch, to: id }); }
        T.looter = id; T.lootT = now;
      }
    }
    return p;
  }
  setInterval(() => { // bleeding out, and revives that stopped
    const now = Date.now();
    for (const [ch, M] of PS) for (const [id, s] of M) {
      if (s.st === 'down' && now - s.t >= DOWN_MS) { s.st = 'dead'; s.cx = s.lx; s.cz = s.lz; const ws = wsOf(ch, id); if (ws) send(ws, { t: 'bleed', ch }); }
      if (s.st === "down" && s.by && now - s.rvAt > 3500) { s.by = null; s.acc = 0; }
    }
  }, 250);
  const RANGE = { rifle: 330, revolver: 130, shotgun: 90, crossbow: 170, elephant: 330, railgun: 520, shadow: 140 };

  const server = http.createServer((req, res) => {
    const h = { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (req.url === '/' || req.url.startsWith('/health')) {
      let n = 0; for (const [, m] of channels) n += m.size;
      res.writeHead(200, h); res.end('ok ' + channels.size + ' channels, ' + n + ' members, accounts in ' + db.kind + ', creature run by the server in ' + sims.count() + (sims.on ? '' : ' (off: not enough memory)'));
    } else { res.writeHead(404, h); res.end('not found'); }
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024, perMessageDeflate: false, verifyClient: info => originOk(info.origin) });

  const send = (ws, msg) => { if (ws.readyState === 1) try { ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch (e) {} };
  function broadcast(ch, msg, exceptId) { const m = channels.get(ch); if (!m) return; const s = JSON.stringify(msg); for (const [id, v] of m) if (id !== exceptId) send(v.ws, s); }
  function leave(ws, ch) {
    const id = ws.joined.get(ch); if (!id) return; ws.joined.delete(ch);
    const m = channels.get(ch); if (!m) return;
    const v = m.get(id); if (v && v.ws === ws) { m.delete(id); broadcast(ch, { t: 'x', ch, id }); const P = PS.get(ch); if (P) P.delete(id); }
    if (!realCount(m)) { sims.detach(ch); channels.delete(ch); worlds.drop(ch); PS.delete(ch); }
  }
  const hpT = new Map();
  function sendHp(ch, w) { // health updates go out at most 8 times a second per world
    const now = Date.now(); if (!w.dead && now - (hpT.get(ch) || 0) < 125) { if (!hpT.get(ch + '!')) { hpT.set(ch + '!', 1); setTimeout(() => { hpT.delete(ch + '!'); const w2 = worlds.get(ch); if (w2) sendHp(ch, w2); }, 130); } return; }
    hpT.set(ch, now); broadcast(ch, w.dead ? { t: 'w', ch, w: viewOf(ch) } : { t: 'hp', ch, hp: Math.round(w.hp), max: w.max });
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
        if (!old && realCount(m) >= (ch === 'lobby' ? MAX_LOBBY : MAX_PER_CHANNEL)) { send(ws, { t: 'err', ch, e: 'full' }); return; }
        if (old && old.sim) return;
        let p = d.p === undefined ? null : d.p; if (JSON.stringify(p).length > MAX_PRESENCE) return;
        if (old && old.ws !== ws) old.ws.joined.delete(ch);
        if (ch !== 'lobby') p = rules(ch, d.id, p, ws);
        m.set(d.id, { ws, p }); ws.joined.set(ch, d.id);
        const snap = {}; for (const [id, v] of m) snap[id] = v.p;
        send(ws, { t: 'snap', ch, m: snap });
        const w = viewOf(ch); if (w) send(ws, { t: 'w', ch, w });
        broadcast(ch, { t: 'p', ch, id: d.id, p }, d.id);
        if (w) startSim(ch);
        return;
      }
      const id = ws.joined.get(ch); if (!id) return;
      if (d.t === 'p') {
        let p = d.p === undefined ? null : d.p; if (JSON.stringify(p).length > MAX_PRESENCE) return;
        const m = channels.get(ch), v = m && m.get(id); if (!v || v.ws !== ws) return;
        if (ch !== 'lobby') p = rules(ch, id, p, ws); v.p = p;
        broadcast(ch, { t: 'p', ch, id, p }, id);
      } else if (d.t === 'leave') leave(ws, ch);
      else if (ch === 'lobby') return;
      // ---- the shared world (game channels only)
      else if (d.t === 'setup') { const w = worlds.get(ch) || worlds.setup(ch, d.cfg); broadcast(ch, { t: 'w', ch, w: viewOf(ch) }); startSim(ch); }
      else if (d.t === 'next') { const w = worlds.get(ch); if (w && (Date.now() - w.t0) / 1000 * .01 >= 9.3) { worlds.next(ch); const P = PS.get(ch); if (P) for (const [, s] of P) { s.st = 'alive'; s.joined = Date.now(); s.looter = null; } broadcast(ch, { t: 'w', ch, w: viewOf(ch) }); } }
      else if (d.t === 'hit') {
        // a hit only counts from a player who is up, and within their weapon's reach of where the server has the creature
        const s = life(ch, id), cp = sims.pos(ch), dd = d.d || {};
        if (s.st !== 'alive') return;
        if (cp && s.lx != null && Math.hypot(cp.x - s.lx, cp.z - s.lz) > (RANGE[dd.w] || 330) + (dd.splash ? 25 : 10)) return;
        const w = worlds.hit(ch, id, ws.ctx.user, dd); if (w) sendHp(ch, w);
      }
      else if (d.t === 'cut') { const c = worlds.cut(ch, d.d || {}); if (c) broadcast(ch, { t: 'cut', ch, c, by: id }); }
      else if (d.t === 'crater') { const c = worlds.crater(ch, d.d || {}); if (c) broadcast(ch, { t: 'crater', ch, c, by: id }); }
    });
    ws.on('close', () => { for (const ch of [...ws.joined.keys()]) leave(ws, ch); });
    ws.on('error', () => {});
  });
  setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; try { ws.ping(); } catch (e) {} } }, 20000);
  server.listen(PORT, () => console.log('Night Watch server listening on ' + PORT));
})().catch(e => { console.error(e); process.exit(1); });
