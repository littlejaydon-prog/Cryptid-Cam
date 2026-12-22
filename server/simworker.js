// One headless copy of the game, running in its own thread. It joins a game server as an invisible player and runs
// the creature's brain there: the same code the browsers run, so every creature behaves exactly as it does in the game.
// Each tick it stands in for the player the creature is after (their position, where they look, their light), and it
// tells the server when the creature wounds or kills someone. Rendering, sound and the page itself are stand-ins.
'use strict';
const { parentPort, workerData } = require('worker_threads');
const vm = require('vm');
const fs = require('fs');

// any property, call or `new` on a stand-in returns another stand-in; values written to it are kept
const mk = (name) => { const f = function () {}; return new Proxy(f, {
  get: (t, k) => { if (k === Symbol.toPrimitive) return h => h === 'string' ? '' : 0; if (k === Symbol.iterator) return function* () {}; if (k === 'then') return undefined;
    if (t.__c && k in t.__c) return t.__c[k]; if (k in t && !['prototype', 'length', 'name', 'caller', 'arguments'].includes(k) && typeof t[k] !== 'function') return t[k];
    if (!t.__c) t.__c = {}; return (t.__c[k] = mk(name + '.' + String(k))); },
  set: (t, k, v) => { if (!t.__c) t.__c = {}; t.__c[k] = v; return true; },
  apply: () => mk(name + '()'), construct: () => mk('new ' + name) }); };

const out = m => parentPort.postMessage(m);
const store = new Map();
const sandbox = {
  console: { log() {}, info() {}, warn() {}, error: (...a) => out({ t: 'log', s: a.map(String).join(' ').slice(0, 300) }) },
  btoa: s => Buffer.from(s, 'binary').toString('base64'), atob: s => Buffer.from(s, 'base64').toString('binary'),
  document: mk('document'), navigator: { userAgent: 'server', maxTouchPoints: 0 }, performance: { now: () => performance.now() },
  innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {},
  requestAnimationFrame() { return 0; }, cancelAnimationFrame() {},
  setTimeout: (f, ms, ...a) => setTimeout(() => { try { f(...a); } catch (e) {} }, ms), clearTimeout, setInterval: (f, ms) => setInterval(() => { try { f(); } catch (e) {} }, Math.max(50, ms || 0)), clearInterval,
  localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener() {} }), AudioContext: undefined, webkitAudioContext: undefined, Image: mk('Image'),
  fetch: () => Promise.reject(new Error('offline')), location: { search: '', hash: '', href: 'https://server/' }, alert() {}, getComputedStyle: () => ({}),
  AudioNode: function () {}, Path2D: function () { return mk('p2d'); }, ImageData: function () { return mk('id'); }, OffscreenCanvas: function () { return mk('oc'); },
  AudioDestinationNode: function () {}, HTMLCanvasElement: function () {}, WebGL2RenderingContext: function () {},
  JSON, Date, Math, Array, Object, Map, Set, WeakMap, WeakSet, Promise, Number, String, Boolean, Symbol, Error, TypeError, RangeError, isFinite, isNaN, parseInt, parseFloat,
  Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, DataView, ArrayBuffer, Proxy, Reflect, BigInt, TextEncoder, TextDecoder,
  __SIMBOT: true, __simOut: m => out({ t: 'hook', m }),
};
sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
// page elements: the same stand-in every time for the same id, so handlers set on them can be found again
{ const els = new Map(), el = k => { if (!els.has(k)) els.set(k, mk('el:' + k)); return els.get(k); }, D = sandbox.document;
  D.getElementById = id => el('#' + id); D.querySelector = q => el('q:' + q); D.querySelectorAll = () => []; D.createElement = k => mk('new:' + k);
  D.body = el('body'); D.head = el('head'); D.documentElement = el('html'); D.addEventListener = () => {}; D.exitPointerLock = () => {}; D.pointerLockElement = null; D.hidden = false; }

// ---- the network, as the game sees it: one lobby and the game server's channel, fed by the main thread
const simId = workerData.id;
let world = null, self = null; const members = new Map(), pcbs = [], wcbs = [];
const fire = () => { for (const f of pcbs) try { f({ joined: [], left: [] }); } catch (e) {} };
const obj = (id, p) => ({ peer: id, sameTab: id === simId, kind: 'viewer', presence: p, by: null });
const chan = {
  name: 'game', get world() { return world; },
  peers: () => [obj(simId, self), ...[...members].map(([id, p]) => obj(id, p))],
  presence(p) { self = p == null ? null : JSON.parse(JSON.stringify(p)); out({ t: 'p', p: self }); return Promise.resolve(); },
  onPeers(f) { pcbs.push(f); return () => {}; }, onWorld(f) { wcbs.push(f); return () => {}; },
  send() { return true; }, onConnection(f) { try { f({ state: 'open' }); } catch (e) {} return () => {}; }, leave() {},
};
const lobby = { peers: () => [obj(simId, null)], presence: async () => {}, onPeers: () => () => {}, onConnection: () => () => {}, join: async () => chan, leave() {} };
sandbox.claude = { web: true, server: true, use: async k => k === 'room' ? lobby : null };

const ctx = vm.createContext(sandbox);
const run = (src, name) => vm.runInContext(src, ctx, { filename: name || 'sim.js' });
try {
  run(fs.readFileSync(workerData.three, 'utf8'), 'three.js');
  // no screen: a renderer that draws nothing
  run(`(()=>{THREE.WebGLRenderer=function(){this.domElement=document.createElement('canvas');this.shadowMap={};this.capabilities={getMaxAnisotropy:()=>1,isWebGL2:false,maxTextureSize:2048};
   this.extensions={has:()=>false,get:()=>null};this.info={render:{},memory:{}};this.xr={};this.getDrawingBufferSize=v=>(v.set(2,2),v);this.getSize=v=>(v.set(2,2),v);
   return new Proxy(this,{get:(t,k)=>k in t?t[k]:(()=>{})})}})()`);
  run(fs.readFileSync(workerData.code, 'utf8'), 'game.js');
  run(`POST.render=()=>{};capture=()=>{};`);
} catch (e) { out({ t: 'fatal', e: String(e && e.stack || e).slice(0, 800) }); process.exit(1); }

const tick = run(`(()=>{let errs=0;return()=>{try{MP.simStep()}catch(e){if(errs++<5)console.error('step',e.message)}
  if(running()&&!LB.on&&!(MAN&&MAN.on)){try{if(!MP.rep()){if(MON==='bf')bigfootTick();SH.tick();CRY.tick();GOB.tick();XM.tick();ANG.tick();SKW.tick();CR2.tick();MONS.tick()}}catch(e){if(errs++<5)console.error('creature',e.message)}
   try{TERR.tick()}catch(e){}try{FIRE.tick()}catch(e){}}
  try{skyTick()}catch(e){}try{MP.frame()}catch(e){if(errs++<5)console.error('frame',e.message)}}})()`);
const where = run(`()=>{try{const p=MONS.pos();return p?{x:p.x,z:p.z,y:p.y||0,k:MON,t:MP.simTid()}:null}catch(e){return null}}`);

let loop = null, posT = 0;
parentPort.on('message', d => {
  if (!d) return;
  if (d.t === 'join') {
    world = d.world; members.clear(); for (const id in d.members || {}) members.set(id, d.members[id]); self = null;
    run(`MP._t().join(${JSON.stringify({ id: 'sim', nm: String(d.world && d.world.nm || 'Server'), mx: 8, mk: '' })})`);
    if (!loop) loop = setInterval(() => { tick(); const n = Date.now(); if (n - posT > 250) { posT = n; out({ t: 'pos', p: where() }); } }, 50);
    fire(); return;
  }
  if (d.t === 'leave') { if (loop) { clearInterval(loop); loop = null; } try { run(`MP._t().leave&&MP._t().leave()`); } catch (e) {} members.clear(); world = null; self = null; out({ t: 'left' }); return; }
  // what the server sends to every player in the channel
  if (d.t === 'p' && typeof d.id === 'string') { members.set(d.id, d.p); fire(); }
  else if (d.t === 'x' && typeof d.id === 'string') { members.delete(d.id); fire(); }
  else if (d.t === 'snap' && d.m) { for (const id in d.m) if (id !== simId) members.set(id, d.m[id]); fire(); }
  else if (d.t === 'w' && d.w) { world = d.w; for (const f of wcbs) try { f({ t: 'w', w: d.w }); } catch (e) {} }
  else if (d.t === 'hp' && world) { world.hp = d.hp; world.max = d.max; for (const f of wcbs) try { f({ t: 'hp', hp: d.hp, max: d.max }); } catch (e) {} }
  else if ((d.t === 'cut' || d.t === 'crater') && Array.isArray(d.c)) { if (world) (d.t === 'cut' ? world.cuts : world.craters).push(d.c); for (const f of wcbs) try { f({ t: d.t, c: d.c, mine: false }); } catch (e) {} }
});
out({ t: 'ready', mem: Math.round(process.memoryUsage().rss / 1e6) });
