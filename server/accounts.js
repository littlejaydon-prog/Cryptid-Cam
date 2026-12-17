// Accounts: usernames and passwords (hashed with scrypt on the server), sign-in tokens, cloud saves,
// the money check, and the leaderboard. The server is the authority: it keeps each account's cash and
// refuses jumps that couldn't have been earned by playing.
'use strict';
const crypto = require('crypto');

const SYNC = ['bnwCash', 'bnwOwn', 'bnwJournal', 'bnwNights', 'bnwStats', 'bnwSkins', 'bnwSkin', 'bnwMix', 'bnwBody', 'bnwLastMis', 'bnwEarned', 'bnwBest', 'bnwStreak', 'bnwDay'];
const RANKS = [[0, 'Greenhorn'], [150, 'Trail Walker'], [400, 'Tracker'], [900, 'Field Researcher'], [1800, 'Cryptid Hunter'], [3200, 'Night Stalker'], [5200, 'Monster Chaser'], [8000, 'Legend of the Woods']];
const EARN_RATE = 25;        // dollars per second of play the money check allows (photo sales, payouts, contracts…)
const BUDGET_MAX = 30000;    // the most that can be banked up for one big sale
const START_CASH_MAX = 1500; // a new account may bring at most this much cash from the device
const okName = u => typeof u === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(u);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const J = (s, d) => { try { const v = JSON.parse(s); return v == null ? d : v; } catch (e) { return d; } };

function hashPw(pw, salt) {
  return new Promise((res, rej) => crypto.scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k.toString('hex'))));
}
function cleanSave(d) {
  const o = {}; if (!d || typeof d !== 'object') return o;
  for (const k of SYNC) if (typeof d[k] === 'string' && d[k].length < 150000) o[k] = d[k];
  return o;
}
// the public profile card, worked out on the server from the save (so it can't be faked separately)
function profile(u, d) {
  const st = J(d.bnwStats, {}), jr = J(d.bnwJournal, {}), earned = +J(d.bnwEarned, 0) | 0, best = +J(d.bnwBest, 0) | 0;
  const deaths = Object.values(st.deaths || {}).reduce((a, b) => a + (+b || 0), 0), nights = st.nights | 0;
  let docs = 0; for (const k in jr) { const e = jr[k]; if (e && ((e.score || 0) >= 60 || (k === 'a' && e.seen))) docs++; }
  const xp = Math.round(earned / 4 + nights * 25 + docs * 60 + best * 2);
  let r = RANKS[0]; for (const q of RANKS) if (xp >= q[0]) r = q;
  return { n: u, xp, rank: r[1], lvl: RANKS.indexOf(r) + 1, earned, best, docs, nights, deaths, fit: String(J(d.bnwSkin, 'ranger')).slice(0, 20), t: Date.now() };
}

function make(store) {
  const tries = new Map(); // ip -> [count, since]
  function slow(ip) { const n = Date.now(), t = tries.get(ip) || [0, n]; if (n - t[1] > 600000) { t[0] = 0; t[1] = n; } t[0]++; tries.set(ip, t); return t[0] > 30; }
  async function newToken(acc) {
    const tok = crypto.randomBytes(24).toString('hex');
    acc.tok = (acc.tok || []).filter(k => Date.now() - k.t < 90 * 864e5).slice(-4); acc.tok.push({ h: sha(tok), t: Date.now() });
    return tok;
  }
  async function byTok(tok) { if (typeof tok !== 'string' || tok.length !== 48) return null; return store.byToken(sha(tok)); }
  // the money check: cash can go down freely, but can only go up by what time spent playing
  // (and bounties the server itself confirmed) could explain
  function checkMoney(acc, d) {
    const now = Date.now(), dt = Math.min(1800, Math.max(0, (now - (acc.cashT || now)) / 1000));
    acc.budget = Math.min(BUDGET_MAX, (acc.budget || 0) + dt * EARN_RATE) + (acc.credit || 0); acc.credit = 0; acc.cashT = now;
    const want = Math.max(0, Math.round(+J(d.bnwCash, 0) || 0)), have = acc.cash | 0;
    let cash = want, fixed = false;
    if (want > have) { const up = Math.min(want - have, Math.floor(acc.budget)); acc.budget -= up; cash = have + up; fixed = cash !== want; }
    const e0 = acc.earned | 0, e1 = Math.max(0, +J(d.bnwEarned, 0) | 0);
    const earned = Math.min(e1, e0 + Math.max(0, cash - have) + 50);
    d.bnwCash = JSON.stringify(cash); d.bnwEarned = JSON.stringify(Math.max(e0, earned));
    acc.cash = cash; acc.earned = Math.max(e0, earned);
    return fixed;
  }
  const out = acc => ({ u: acc.u, d: acc.save || {}, cash: acc.cash | 0 });

  return {
    async register({ u, pw, d }, ctx) {
      if (slow(ctx.ip)) throw new Error('Too many tries. Wait a few minutes.');
      if (!okName(u)) throw new Error('Usernames are 3–16 letters, numbers or _.');
      if (typeof pw !== 'string' || pw.length < 6 || pw.length > 200) throw new Error('Use a password of at least 6 characters.');
      const id = u.toLowerCase(); if (await store.get(id)) throw new Error('That username is taken.');
      const salt = crypto.randomBytes(16).toString('hex'), acc = { _id: id, u, salt, h: await hashPw(pw, salt), c: Date.now(), save: cleanSave(d) };
      acc.cash = Math.min(START_CASH_MAX, Math.max(0, +J(acc.save.bnwCash, 0) | 0)); acc.save.bnwCash = JSON.stringify(acc.cash);
      acc.earned = Math.min(acc.cash, +J(acc.save.bnwEarned, 0) | 0); acc.save.bnwEarned = JSON.stringify(acc.earned);
      acc.cashT = Date.now(); acc.budget = 0; acc.pub = profile(u, acc.save);
      const tok = await newToken(acc); await store.put(acc); ctx.user = acc._id;
      return Object.assign(out(acc), { tok });
    },
    async login({ u, pw }, ctx) {
      if (slow(ctx.ip)) throw new Error('Too many tries. Wait a few minutes.');
      if (!okName(u) || typeof pw !== 'string') throw new Error('Wrong username or password.');
      const acc = await store.get(u.toLowerCase()); if (!acc || await hashPw(pw, acc.salt) !== acc.h) throw new Error('Wrong username or password.');
      const tok = await newToken(acc); acc.cashT = Date.now(); await store.put(acc); ctx.user = acc._id;
      return Object.assign(out(acc), { tok });
    },
    async resume({ tok }, ctx) { const acc = await byTok(tok); if (!acc) throw new Error('Signed out.'); acc.cashT = acc.cashT || Date.now(); ctx.user = acc._id; return out(acc); },
    async save({ tok, d }, ctx) {
      const acc = await byTok(tok); if (!acc) throw new Error('Signed out.'); ctx.user = acc._id;
      const s = cleanSave(d), fixed = checkMoney(acc, s); acc.save = s; acc.pub = profile(acc.u, s); acc.t = Date.now();
      await store.put(acc); return { cash: acc.cash, earned: acc.earned, fixed };
    },
    async logout({ tok }, ctx) { const acc = await byTok(tok); if (acc) { acc.tok = (acc.tok || []).filter(k => k.h !== sha(tok)); await store.put(acc); } ctx.user = null; return {}; },
    async remove({ tok, pw }, ctx) {
      const acc = await byTok(tok); if (!acc) throw new Error('Signed out.');
      if (typeof pw !== 'string' || await hashPw(pw, acc.salt) !== acc.h) throw new Error('Wrong password.');
      await store.del(acc._id); ctx.user = null; return {};
    },
    async board({ by }) {
      const f = ['xp', 'earned', 'best', 'nights', 'docs'].includes(by) ? by : 'xp';
      return (await store.top(f, 25)).map(a => ({ id: a._id, a: { [a._id]: a.pub } }));
    },
    // a bounty the server confirmed (a creature killed in a multiplayer world): it may be added to the account's cash
    async credit(id, v) { if (!id) return; const acc = await store.get(id); if (!acc) return; acc.credit = (acc.credit || 0) + Math.max(0, Math.round(v)); await store.put(acc); },
  };
}
module.exports = { make };
