// The shared world of each multiplayer game: the server decides each night (creature, weather, Dr. Marsh's
// mission, the mansion's layout) and keeps the clock, the creature's health, who hurt it, the bounty when it
// dies, and every tree knocked down — and hands all of it to anyone who joins late.
'use strict';
const WOODS = ['bf', 'sh', 'w', 'm', 'g', 'd', 'c', 's', 'gm', 'lz', 'nd', 'cw', 'wc', 'jd', 'tb', 'ln', 'kp', 'by'];
const HP = { bf: 240, sh: 380, w: 320, m: 200, g: 180, d: 220, c: 150, a: 700, s: 280, gm: 240, lz: 210, nd: 260, cw: 220, wc: 230, jd: 250, tb: 320, ln: 340, kp: 260, by: 300, ye: 340, k5: 240, am: 270, mh: 180, bn: 0, wa: 0, om: 0 };
const BIG = { sh: 1, ye: 1, tb: 1, a: 1, bf: 1, am: 1, ln: 1, by: 1 };
const DMG_MAX = { rifle: 16, revolver: 12, shotgun: 40, crossbow: 24, elephant: 48, railgun: 75, shadow: 100000 }; // per shot, with headroom
const COOL = { rifle: .4, revolver: .18, shotgun: .8, crossbow: .5, elephant: .55, railgun: 1.2, shadow: .05 };
const ROLL = [['clear', 2.5], ['fog', 2], ['storm', 2], ['blood', 1.2], ['full', 1.5], ['batt', 1.3], ['car', 1.2], ['restless', 1.8]];
const PAY = { clear: 1, fog: 1.5, storm: 1.25, blood: 2, full: 1, batt: 1, car: 1, restless: 1 };
const MIS = ['holt', 'tower', 'record'];
const RATE = .01; // the game clock: night-hours per real second

function pick(L) { return L[Math.random() * L.length | 0]; }
function roll(w) {
  const night = (w.night || 0) + 1;
  let k = w.pick;
  if (w.mp === 'mansion') k = 'mn';
  else if (!k || k === 'random') k = Math.random() < .01 ? 'a' : pick(WOODS);
  let ev = 'clear';
  if (w.mp !== 'mansion' && night > 1) { let x = Math.random() * ROLL.reduce((a, r) => a + r[1], 0); for (const [e, p] of ROLL) { x -= p; if (x <= 0) { ev = e; break; } } }
  const mis = w.mp === 'mansion' ? '' : night <= 1 ? 'holt' : pick(MIS.filter(m => m !== w.mis));
  const mn = pick(['bn', 'wa', 'om']), hp = HP[k] || 0;
  Object.assign(w, { night, k, ev, mis, sd: 1 + Math.random() * 1e6 | 0, mn, t0: Date.now(), hp, max: hp, dmg: {}, dead: null, cuts: [], craters: [],
    bounty: Math.round((k === 'a' ? 1200 : BIG[k] ? 420 : 320) * (PAY[ev] || 1) / 10) * 10 });
}
function view(w) {
  return { night: w.night, k: w.k, mp: w.mp, ev: w.ev, mis: w.mis, sd: w.sd, mn: w.mn, nm: w.nm, mx: w.mx,
    e: Math.min(9.5, (Date.now() - w.t0) / 1000 * RATE), hp: Math.round(w.hp), max: w.max, dead: w.dead, bounty: w.bounty, cuts: w.cuts, craters: w.craters };
}

function make(accounts) {
  const W = new Map(); // channel -> world
  return {
    get: ch => W.get(ch),
    view: ch => { const w = W.get(ch); return w ? view(w) : null; },
    // the player who opens a server says what kind of night it is; the server rolls the rest
    setup(ch, cfg) {
      if (W.has(ch)) return W.get(ch);
      const w = { ch, mp: cfg && cfg.mp === 'mansion' ? 'mansion' : 'woods', pick: typeof (cfg && cfg.pick) === 'string' && /^[a-z]{1,2}$/.test(cfg.pick) ? cfg.pick : 'random',
        nm: String(cfg && cfg.nm || 'Server').slice(0, 28), mx: Math.max(2, Math.min(8, +(cfg && cfg.mx) || 4)), last: {} };
      roll(w); W.set(ch, w); return w;
    },
    next(ch) { const w = W.get(ch); if (w) roll(w); return w; },
    drop(ch) { W.delete(ch); },
    // a shot that hit the creature. Damage is capped per weapon and by how fast that weapon can fire.
    hit(ch, who, user, d) {
      const w = W.get(ch); if (!w || w.dead || !w.hp || typeof d !== 'object') return null;
      if (d.k !== w.k) return null;
      // the Shadow's powers only count for the one account that can wear it
      if (d.w === 'shadow' && user !== 'bob3') return null;
      const wid = DMG_MAX[d.w] ? d.w : 'rifle', now = Date.now(), lk = who + ':' + wid;
      if (now - (w.last[lk] || 0) < COOL[wid] * 1000 * .8 && !d.splash) return null; w.last[lk] = now;
      const dmg = Math.max(0, Math.min(DMG_MAX[wid] * (d.splash ? .7 : 1), +d.dmg || 0)); if (!dmg) return null;
      w.hp = Math.max(0, w.hp - dmg); const key = user || ('guest:' + who); w.dmg[key] = (w.dmg[key] || 0) + dmg;
      if (w.hp <= 0) {
        // the bounty is shared out by how much of the damage each player did
        const tot = Object.values(w.dmg).reduce((a, b) => a + b, 0) || 1, pay = {};
        for (const k in w.dmg) { pay[k] = Math.round(w.bounty * w.dmg[k] / tot); if (!k.startsWith('guest:')) accounts.credit(k, pay[k]).catch(() => {}); }
        w.dead = { by: who, pay, t: now };
      }
      return w;
    },
    cut(ch, d) {
      const w = W.get(ch); if (!w || w.cuts.length >= 600) return null;
      const x = +d.x, z = +d.z; if (!isFinite(x) || !isFinite(z) || Math.abs(x) > 5000 || Math.abs(z) > 5000) return null;
      if (w.cuts.some(c => Math.abs(c[0] - x) < .05 && Math.abs(c[1] - z) < .05)) return null;
      const c = [Math.round(x * 100) / 100, Math.round(z * 100) / 100, Math.round((+d.ax || 0) * 100) / 100, Math.round((+d.az || 0) * 100) / 100]; w.cuts.push(c); return c;
    },
    crater(ch, d) {
      const w = W.get(ch); if (!w || w.craters.length >= 200) return null;
      const x = +d.x, z = +d.z, r = Math.min(6, Math.max(1, +d.r || 3)); if (!isFinite(x) || !isFinite(z)) return null;
      const c = [Math.round(x * 100) / 100, Math.round(z * 100) / 100, r]; w.craters.push(c); return c;
    },
  };
}
module.exports = { make, view };
