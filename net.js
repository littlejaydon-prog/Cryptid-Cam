// Connects the website version of the game to its server (the address is set in config.js).
// It gives the game the same "room" service it uses inside Claude (channels of players and their presence),
// plus two things only the website server has: accounts (BNW_NET.api) and each game server's shared world
// (channel.world / channel.onWorld / channel.send).
(function(){
if(typeof window.claude!=='undefined')return;
let URL_=(new URLSearchParams(location.search).get('server'))||window.BNW_SERVER||'';
if(!URL_)return;
URL_=URL_.replace(/^http/,'ws').replace(/\/+$/,'');if(!/\/ws$/.test(URL_))URL_+='/ws';
// a free Render server sleeps when nobody is playing: wake it as soon as the page opens
try{fetch(URL_.replace(/^ws/,'http').replace(/\/ws$/,'/health'),{mode:'cors',cache:'no-store'}).catch(()=>{})}catch(e){}
const rid=()=>(Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,8)).replace(/[^a-z0-9]/g,'x').slice(0,16).padEnd(8,'0');
const GRACE=12000;
let ws=null,up=false,wait=[],tries=0,downAt=0,rpcN=0;const chans=new Map(),calls=new Map();
const NET=window.BNW_NET={state:'connecting',url:URL_,acc:true,tok:null,api,onUp:[]};
function raw(o){if(ws&&up)try{ws.send(JSON.stringify(o));return true}catch(e){}return false}
function connect(){let s;try{s=new WebSocket(URL_)}catch(e){retry();return}ws=s;let ended=false;
 const end=()=>{if(ended)return;ended=true;try{s.close()}catch(_){}if(ws!==s)return;const was=up;up=false;ws=null;NET.state='reconnecting';if(was)downAt=Date.now();
  for(const [,c] of calls){clearTimeout(c.t);c.rej(new Error('Lost the connection to the server.'))}calls.clear();retry()};
 s.onopen=()=>{if(ws!==s)return;up=true;tries=0;downAt=0;NET.state='online';
  // sign the socket back in, so bounties keep going to the right account after a reconnect
  if(NET.tok)raw({t:'rpc',id:++rpcN,n:'resume',a:{tok:NET.tok}});
  for(const c of chans.values())c._rejoin();const w=wait;wait=[];w.forEach(f=>f());for(const f of NET.onUp)try{f()}catch(e){}};
 s.onmessage=e=>{let d;try{d=JSON.parse(e.data)}catch(_){return}
  if(d&&d.t==='rpc'){const c=calls.get(d.id);if(c){calls.delete(d.id);clearTimeout(c.t);d.e?c.rej(new Error(d.e)):c.res(d.r)}return}
  const c=d&&chans.get(d.ch);if(c)c._msg(d)};
 s.onclose=end;s.onerror=end;
 setTimeout(()=>{if(!up&&ws===s)end()},12000)}
function retry(){tries++;setTimeout(connect,Math.min(8000,600*tries)+Math.random()*400)}
setInterval(()=>{if(!up&&downAt&&Date.now()-downAt>GRACE){downAt=0;for(const c of chans.values())c._clear()}
 if(up)for(const c of chans.values())raw({t:'ping',ch:c.name})},15000);
function online(ms){if(!ws&&!up)connect();return new Promise((res,rej)=>{if(up){res();return}wait.push(res);setTimeout(()=>rej(new Error('The game server did not answer.')),ms)})}
// accounts: register, login, resume, save, logout, remove, board
async function api(n,a){await online(90000);return new Promise((res,rej)=>{const id=++rpcN;const t=setTimeout(()=>{calls.delete(id);rej(new Error('The server took too long to answer.'))},20000);
 calls.set(id,{res,rej,t});if(!raw({t:'rpc',id,n,a})){clearTimeout(t);calls.delete(id);rej(new Error('Not connected to the server.'))}})}

function Channel(name){
 const me=rid(),members=new Map(),cbs=[],wcbs=[],seenSince=new Set();let self=null,closed=false,ready=null,fq=null;
 const obj=id=>({peer:id,sameTab:id===me,kind:'viewer',presence:id===me?self:members.get(id),by:null});
 const emit=ch=>{for(const [f] of cbs)try{f(ch)}catch(e){console.error(e)}};
 const fire=(j,l)=>{if(j.length||l.length){emit({joined:j,left:l});return}if(fq)return;fq=setTimeout(()=>{fq=null;emit({joined:[],left:[]})},120)};
 const wemit=d=>{for(const f of wcbs)try{f(d)}catch(e){console.error(e)}};
 const c={name,world:null,
  _rejoin(){if(!closed)raw({t:'join',ch:name,id:me,p:self})},
  _msg(d){if(d.t==='snap'&&d.m&&typeof d.m==='object'){const j=[],l=[];
    for(const id of [...members.keys()])if(!(id in d.m)){const k=id;setTimeout(()=>{if(!closed&&!seenSince.has(k)&&members.has(k)){const o=obj(k);members.delete(k);fire([],[o])}},6000)}
    seenSince.clear();
    for(const id in d.m){if(id===me)continue;const had=members.has(id);members.set(id,d.m[id]);if(!had)j.push(obj(id))}
    fire(j,l);if(ready){ready[0]();ready=null}}
   else if(d.t==='p'&&typeof d.id==='string'&&d.id!==me){seenSince.add(d.id);const had=members.has(d.id);members.set(d.id,d.p);fire(had?[]:[obj(d.id)],[])}
   else if(d.t==='x'&&typeof d.id==='string'&&members.has(d.id)){const o=obj(d.id);members.delete(d.id);fire([],[o])}
   else if(d.t==='err'&&ready){ready[1](new Error(d.e==='full'?'That server is full.':String(d.e)));ready=null}
   // the shared world
   else if(d.t==='w'&&d.w){c.world=d.w;wemit({t:'w',w:d.w})}
   else if(d.t==='hp'&&c.world){c.world.hp=d.hp;c.world.max=d.max;wemit({t:'hp',hp:d.hp,max:d.max})}
   // the server's rulings about you: a creature got you, you bled out, you were helped up, you moved too far, who may take your photos
   else if(d.t==='kill'||d.t==='hurt'||d.t==='bleed'||d.t==='rev'||d.t==='fix'||d.t==='loot')wemit(d)
   else if((d.t==='cut'||d.t==='crater')&&Array.isArray(d.c)){if(c.world)(d.t==='cut'?c.world.cuts:c.world.craters).push(d.c);wemit({t:d.t,c:d.c,mine:d.by===me})}},
  _clear(){const l=[...members.keys()].map(obj);members.clear();if(l.length)fire([],l)},
  peers:()=>[[me,self],...members].map(([id])=>obj(id)),
  presence(p){self=p==null?null:JSON.parse(JSON.stringify(p));raw({t:'p',ch:name,p:self});return Promise.resolve()},
  onPeers(f,err){const e=[f,err];cbs.push(e);return()=>{const i=cbs.indexOf(e);if(i>=0)cbs.splice(i,1)}},
  onWorld(f){wcbs.push(f);return()=>{const i=wcbs.indexOf(f);if(i>=0)wcbs.splice(i,1)}},
  send(t,d){return raw({t,ch:name,d,cfg:d})},
  onConnection(f){try{f({state:'open'})}catch(e){}return()=>{}},
  leave(){if(closed)return;closed=true;raw({t:'leave',ch:name});chans.delete(name);clearTimeout(fq)}};
 c.ready=new Promise((res,rej)=>{ready=[res,rej];setTimeout(()=>{if(ready){ready=null;rej(new Error('server did not answer'))}},20000)});
 chans.set(name,c);if(up)c._rejoin();
 return c}

async function room(){
 await online(90000);
 const lobby=Channel('lobby');await lobby.ready;
 lobby.join=async n=>{const nm='s-'+String(n).toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,40);
  const old=chans.get(nm);if(old)old.leave();const c=Channel(nm);try{await c.ready}catch(e){c.leave();throw e}return c};
 addEventListener('pagehide',()=>{try{ws&&ws.close()}catch(e){}});
 return lobby}
let R=null;
window.claude={web:true,server:true,use:async k=>{if(k==='room'){if(!R)R=room().catch(e=>{R=null;throw e});return R}return null}};
connect();
})();
