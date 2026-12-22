// Runs the creature for each woods game server in a headless copy of the game (simworker.js), one thread per server.
// A copy is kept warm for a while after its server closes so the next server starts quickly.
// Each copy needs roughly 350-450 MB of memory, so how many run at once is capped (SIM_MAX); servers beyond the cap,
// and every server if the machine is too small, fall back to the old way (the nearest player's browser runs it).
'use strict';
const { Worker } = require('worker_threads');
const fs = require('fs');
const path = require('path');

function memLimitMb() {
  for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try { const v = fs.readFileSync(f, 'utf8').trim(); if (/^\d+$/.test(v)) { const mb = +v / 1048576; if (mb < 1e6) return mb; } } catch (e) {}
  }
  return require('os').totalmem() / 1048576;
}
// the game's own code: the biggest inline <script> in the site's index.html (next to this folder in the repo)
function gameCode() {
  const cands = [process.env.GAME_HTML, path.join(__dirname, '..', 'index.html'), path.join(__dirname, 'index.html')].filter(Boolean);
  for (const f of cands) {
    try {
      const html = fs.readFileSync(f, 'utf8'); let best = '';
      for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) if (m[1].length > best.length) best = m[1];
      if (best.length > 100000) { const out = path.join(require('os').tmpdir(), 'bnw-game.js'); fs.writeFileSync(out, best); return out; }
    } catch (e) {}
  }
  return null;
}
function threeFile() {
  if (process.env.THREE_JS) return process.env.THREE_JS;
  try { return require.resolve('three/build/three.min.js'); } catch (e) { return null; }
}

function make(hooks) {
  const lim = memLimitMb();
  const MAX = process.env.SIM_MAX != null ? Math.max(0, +process.env.SIM_MAX | 0) : lim >= 3000 ? 3 : lim >= 1800 ? 2 : lim >= 1000 ? 1 : 0;
  const code = MAX ? gameCode() : null, three = MAX ? threeFile() : null;
  const on = !!(MAX && code && three);
  console.log('creature simulation: ' + (on ? 'on, up to ' + MAX + ' at once' : 'off') + ' (memory limit ' + Math.round(lim) + ' MB' + (MAX && !code ? ', game code not found' : '') + (MAX && !three ? ', three.js not installed' : '') + ')');
  const pool = []; // {w, id, ch, ready, q:[], idleT, pos}
  const byCh = new Map();
  let n = 0;
  function spawn() {
    const id = 'sim' + Date.now().toString(36) + (n++).toString(36);
    const S = { id, ch: null, ready: false, q: [], idleT: 0, pos: null, dead: false };
    S.w = new Worker(path.join(__dirname, 'simworker.js'), { workerData: { id, three, code }, resourceLimits: { maxOldGenerationSizeMb: 700 } });
    S.w.on('message', m => {
      if (!m) return;
      if (m.t === 'ready') { S.ready = true; const q = S.q; S.q = []; for (const x of q) S.w.postMessage(x); return; }
      if (m.t === 'fatal' || m.t === 'log') { console.log('[sim ' + (S.ch || '-') + ']', m.e || m.s); return; }
      if (!S.ch) return;
      if (m.t === 'p') hooks.presence(S.ch, S.id, m.p);
      else if (m.t === 'pos') S.pos = m.p;
      else if (m.t === 'hook') hooks.event(S.ch, m.m);
    });
    const gone = () => { if (S.dead) return; S.dead = true; const i = pool.indexOf(S); if (i >= 0) pool.splice(i, 1); if (S.ch) { const ch = S.ch; byCh.delete(ch); S.ch = null; hooks.gone(ch, S.id); } };
    S.w.on('error', e => { console.log('[sim] crashed:', e && e.message); gone(); });
    S.w.on('exit', gone);
    pool.push(S); return S;
  }
  const post = (S, m) => { if (S.ready) S.w.postMessage(m); else S.q.push(m); };
  return {
    on,
    // start running the creature for a channel; returns the sim's member id, or null if none is free
    attach(ch, world, members) {
      if (!on || byCh.has(ch) || !world || world.mp !== 'woods') return byCh.has(ch) ? byCh.get(ch).id : null;
      let S = pool.find(s => !s.ch && !s.dead);
      if (!S) { if (pool.filter(s => !s.dead).length >= MAX) return null; S = spawn(); }
      clearTimeout(S.idleT); S.ch = ch; S.pos = null; byCh.set(ch, S);
      post(S, { t: 'join', world, members });
      return S.id;
    },
    detach(ch) {
      const S = byCh.get(ch); if (!S) return; byCh.delete(ch); S.ch = null; S.pos = null;
      post(S, { t: 'leave' });
      S.idleT = setTimeout(() => { if (!S.ch) S.w.terminate(); }, 10 * 60 * 1000);
    },
    // everything the server broadcasts to the channel also goes to its sim
    msg(ch, d) { const S = byCh.get(ch); if (S) post(S, d); },
    count: () => byCh.size,
    id: ch => { const S = byCh.get(ch); return S ? S.id : null; },
    ready: ch => { const S = byCh.get(ch); return !!(S && S.ready); },
    pos: ch => { const S = byCh.get(ch); return S && S.pos; },
  };
}
module.exports = { make };
