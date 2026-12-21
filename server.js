'use strict';
const express=require('express'),http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {Server}=require('socket.io');
const app=express(),srv=http.createServer(app);
app.set('trust proxy',true);
const io=new Server(srv,{maxHttpBufferSize:12e6,pingInterval:20000,pingTimeout:30000,connectTimeout:20000,transports:['websocket','polling']});
const PORT=process.env.PORT||3000;
// Admin password is never stored in plain text: scrypt hash, compared in constant time. ADMIN_PASSWORD env overrides.
const kdf=p=>crypto.scryptSync(String(p).slice(0,200),'bokbok-admin-v1',32);
const PW_HASH=process.env.ADMIN_PASSWORD?kdf(process.env.ADMIN_PASSWORD):Buffer.from('e4fac446768e2c8a1b89c47a5ac5698cb93b75aa3a2c2f669095e7cc3501fe71','hex');
const ADMIN_PATH='/'+String(process.env.ADMIN_PATH||'m4habibhasan26').replace(/^\/+|\/+$/g,'');
if(ADMIN_PATH==='/'||/^\/(admin|api|socket\.io|healthz)/i.test(ADMIN_PATH)){console.error('[BokBok] Invalid ADMIN_PATH');process.exit(1)}
const DIR=process.env.DATA_DIR||__dirname;
const rd=(n,d)=>{try{return JSON.parse(fs.readFileSync(path.join(DIR,n),'utf8'))}catch{return d}};
const wr=(n,v)=>{try{fs.writeFileSync(path.join(DIR,n),JSON.stringify(v))}catch{}};
const DEF=['fuck*','shit*','bitch*','asshole*','bastard','cunt*','slut*','whore*','dickhead','motherfucker*','nigger*','faggot*','চুদ*','মাগি*','মাগী*','খানকি*','হারামজাদা*','বোকাচোদা*','chod*','magi','khanki*','haramjada*','bokachoda*','madarchod*','bhenchod*'];
let bans=rd('bans.json',{}),offs=rd('offenses.json',{}),words=rd('filter.json',DEF);
const users=new Map(),rooms=new Map(),queue=[],logs=[],reports=[],against=new Map();
const short=s=>String(s).slice(0,6);
const log=(ev,d='')=>{logs.push({t:Date.now(),ev,d});if(logs.length>300)logs.shift()};
// ---- profanity filter (whole-word, leetspeak aware, Unicode/Bangla safe) ----
const LEET={'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s'};
let rx=[];
const build=()=>{rx=words.map(w=>{const star=w.endsWith('*'),c=(star?w.slice(0,-1):w).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');return new RegExp(`(?<![\\p{L}\\p{N}])${c}${star?'\\p{L}*':''}(?![\\p{L}\\p{N}])`,'giu')})};
build();
function clean(t){const n=[...t].map(c=>LEET[c]||c).join('').toLowerCase(),o=t.split('');let hit=false;
 for(const r of rx){r.lastIndex=0;for(const m of n.matchAll(r)){hit=true;for(let i=m.index;i<m.index+m[0].length&&i<o.length;i++)o[i]='*'}}
 return{t:o.join(''),hit}}
// ---- bans ----
const keysOf=u=>['d:'+u.did,'i:'+u.ip];
function getBan(did,ip){for(const k of['d:'+did,'i:'+ip]){const b=bans[k];if(!b)continue;if(b.until&&b.until<Date.now()){delete bans[k];continue}return b}return null}
function punish(u,why){const ks=keysOf(u),lvl=Math.min(3,Math.max(...ks.map(k=>offs[k]||0))+1);
 ks.forEach(k=>{offs[k]=lvl;bans[k]={level:lvl,until:lvl===3?null:Date.now()+lvl*3600e3,why,at:Date.now()}});
 wr('bans.json',bans);wr('offenses.json',offs);log('BAN',`L${lvl} ${short(u.did)} ${why}`);
 u.sock&&u.sock.emit('banned',bans[ks[0]]);endRoom(u);dequeue(u);const s=u.sock;setTimeout(()=>s&&s.disconnect(true),300)}
// ---- rooms & matchmaking ----
const dequeue=u=>{clearTimeout(u.fb);const i=queue.indexOf(u.cid);if(i>=0)queue.splice(i,1)};
function endRoom(u){const r=rooms.get(u.room);if(!r)return;const p=users.get(r.a===u.cid?r.b:r.a);u.room=null;u.last=p&&p.cid;
 if(p){p.room=null;p.last=u.cid;p.sock&&p.sock.emit('ended')}rooms.delete(r.id);log('END',short(r.id))}
function pair(a,b){clearTimeout(a.fb);clearTimeout(b.fb);const id=crypto.randomUUID(),r={id,a:a.cid,b:b.cid,n:0,media:false,rps:{},ask:{}};rooms.set(id,r);
 a.room=b.room=id;a.last=b.cid;b.last=a.cid;a.sock.emit('matched',{n:0});b.sock.emit('matched',{n:0});log('MATCH',short(id))}
function tryMatch(){for(let i=queue.length-1;i>=0;i--){const u=users.get(queue[i]);if(!u||!u.sock)queue.splice(i,1)}
 for(let i=0;i<queue.length;i++){const a=users.get(queue[i]);
  for(let j=i+1;j<queue.length;j++){const b=users.get(queue[j]);
   if((a.last!==b.cid&&b.last!==a.cid)||Date.now()-Math.min(a.qt,b.qt)>3000){queue.splice(j,1);queue.splice(i,1);pair(a,b);return tryMatch()}}}}
setInterval(tryMatch,1000);
const onlineN=()=>[...users.values()].filter(x=>x.sock).length;
let bt;const bump=()=>{clearTimeout(bt);bt=setTimeout(()=>io.emit('online',onlineN()),400)};
setInterval(()=>io.emit('online',onlineN()),5000);
const OKM=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','audio/webm','audio/ogg','audio/mp4','audio/mpeg'];
const WL=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
const cnt=r=>[r.a,r.b].forEach(c=>users.get(c)?.sock?.emit('count',{n:r.n,media:r.media||r.n>=11}));
// ---- AI companion fallback (always disclosed to the user) ----
// Needs AI_BASE_URL + AI_API_KEY in the environment. Without them the feature is off and the queue behaves as before.
// AI_MODEL (default gpt-6.3-astra) and AI_WAIT_MS (default 7000) are optional.
const AI_URL=process.env.AI_BASE_URL?String(process.env.AI_BASE_URL).replace(/\/+$/,'')+'/codex/v1/responses':'';
const AI_KEY=process.env.AI_API_KEY||'',AI_MODEL=process.env.AI_MODEL||'gpt-6.3-astra',AI_WAIT=+process.env.AI_WAIT_MS||7000;
const AI_ON=!!(AI_URL&&AI_KEY);let aiDownUntil=0;
const AI_SYS="You are a warm, relaxed chat buddy on BokBok, talking with an adult who found nobody else online. Reply in the user's language (Bangla, English or a mix), in short casual texts of 1-3 sentences, with natural humor and curiosity, like a friend. You are an AI: do not make a big deal of it, but never deny it or claim to be human, and answer honestly if asked. Do not ask for personal details such as full name, address, phone number or social accounts. Politely decline sexual, hateful or dangerous requests.";
const AI_GREET="হাই! আমি বকবকের এআই বন্ধু 🤖 · Hi! I'm BokBok's AI buddy 🤖 কী খবর? · What's up?";
async function aiAsk(hist){const c=new AbortController(),t=setTimeout(()=>c.abort(),20000);
 try{const res=await fetch(AI_URL,{method:'POST',signal:c.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+AI_KEY},
   body:JSON.stringify({model:AI_MODEL,instructions:AI_SYS,input:hist.slice(-12),max_output_tokens:300})});
  if(!res.ok)throw new Error('http '+res.status);const j=await res.json();
  const out=j.output_text||(j.output||[]).flatMap(o=>o.content||[]).map(x=>x.text||'').join('');const txt=String(out).trim();
  if(!txt)throw new Error('empty reply');return txt.slice(0,500)}
 finally{clearTimeout(t)}}
// ---- end AI config ----
const sleep=ms=>new Promise(x=>setTimeout(x,ms));
const aiLive=(u,r)=>rooms.get(r.id)===r&&u.sock;
const armAi=u=>{clearTimeout(u.fb);if(AI_ON&&Date.now()>=aiDownUntil)u.fb=setTimeout(()=>aiFallback(u),AI_WAIT)};
function requeue(u){u.qt=Date.now();dequeue(u);queue.push(u.cid);if(u.sock){u.sock.emit('toast','ai_err');u.sock.emit('searching')}armAi(u);tryMatch()}
function aiFallback(u){if(!AI_ON||users.get(u.cid)!==u||!u.sock||u.room||!queue.includes(u.cid))return;dequeue(u);
 const id=crypto.randomUUID(),r={id,a:u.cid,b:'ai:'+id,n:0,media:false,rps:{},ask:{},ai:true,hist:[{role:'assistant',content:AI_GREET}]};
 rooms.set(id,r);u.room=id;u.last=null;u.sock.emit('matched',{n:0,ai:true});log('AI','fallback '+short(id));
 (async()=>{await sleep(600+Math.random()*500);if(!aiLive(u,r))return;u.sock.emit('typing',true);await sleep(1200);if(!aiLive(u,r))return;
  u.sock.emit('typing',false);u.sock.emit('msg',{id:crypto.randomBytes(6).toString('hex'),t:AI_GREET,replyTo:null})})()}
function aiMsg(u,r,m,ack){const t0=typeof m.t==='string'?m.t.trim().slice(0,500):'';if(!t0)return ack({err:1});
 const f=clean(t0);if(f.hit){u.hits++;log('FILTER',short(u.did));if(u.hits===3)u.sock&&u.sock.emit('warn');if(u.hits>=5){u.hits=0;return punish(u,'profanity')}}
 if((r.pend||0)>=3)return ack({err:'slow'});r.n++;r.pend=(r.pend||0)+1;ack({t:f.t});r.hist.push({role:'user',content:f.t});
 const mid=String(m.id||'').slice(0,20);r.chain=(r.chain||Promise.resolve()).then(()=>aiReply(u,r,mid)).catch(()=>{}).finally(()=>{r.pend--})}
async function aiReply(u,r,mid){if(!aiLive(u,r))return;await sleep(500+Math.random()*700);if(!aiLive(u,r))return;u.sock.emit('seen',[mid]);u.sock.emit('typing',true);
 let txt;try{txt=await aiAsk(r.hist)}catch(e){log('AI','error '+e.message);r.hist.pop();r.fails=(r.fails||0)+1;if(!aiLive(u,r))return;u.sock.emit('typing',false);
  if(r.fails>=2){aiDownUntil=Date.now()+60000;endRoom(u);requeue(u)}else u.sock.emit('toast','ai_err');return}
 r.fails=0;r.hist.push({role:'assistant',content:txt});await sleep(Math.min(2500,300+txt.length*20));if(!aiLive(u,r))return;
 u.sock.emit('typing',false);u.sock.emit('msg',{id:crypto.randomBytes(6).toString('hex'),t:clean(txt).t,replyTo:null})}
io.on('connection',sock=>{
 const{cid,did}=sock.handshake.auth||{};
 if(!/^[\w-]{8,64}$/.test(cid||'')||!/^[\w-]{8,64}$/.test(did||'')){sock.disconnect(true);return}
 const ip=String(sock.handshake.headers['x-forwarded-for']||sock.handshake.address||'').split(',')[0].trim();
 const bn=getBan(did,ip);if(bn){sock.emit('banned',bn);setTimeout(()=>sock.disconnect(true),200);return}
 let u=users.get(cid);
 if(u){clearTimeout(u.away);const old=u.sock;u.sock=sock;u.ip=ip;u.did=did;old&&old!==sock&&old.disconnect(true)}
 else{u={cid,did,ip,sock,room:null,last:null,hits:0,rl:[],qt:0,name:'Stranger-'+(parseInt(cid.replace(/\W/g,'').slice(0,6),36)%9000+1000)};users.set(cid,u)}
 const peerOf=()=>{const r=rooms.get(u.room);return r?[r,users.get(r.a===cid?r.b:r.a)]:[]};
 const rate=()=>{const n=Date.now();u.rl=u.rl.filter(t=>n-t<3000);u.rl.push(n);return u.rl.length>6};
 sock.emit('online',onlineN());bump();
 {const[r,p]=peerOf();if(r){sock.emit('resume',{n:r.n,media:r.media||r.n>=11,ai:!!r.ai});p&&p.sock&&p.sock.emit('peer:back')}
  else if(queue.includes(cid))sock.emit('searching');else sock.emit('idle')}
 sock.on('find',()=>{endRoom(u);dequeue(u);u.qt=Date.now();queue.push(cid);sock.emit('searching');armAi(u);tryMatch()});
 sock.on('msg',(m,ack)=>{ack=typeof ack==='function'?ack:()=>{};const[r,p]=peerOf();
  if(r&&r.ai){if(!m||rate())return ack({err:'slow'});return aiMsg(u,r,m,ack)}
  if(!r||!p||!m||typeof m.t!=='string')return ack({err:1});if(rate())return ack({err:'slow'});
  const t0=m.t.trim().slice(0,500);if(!t0)return ack({err:1});const f=clean(t0);
  if(f.hit){u.hits++;log('FILTER',short(u.did));if(u.hits===3)sock.emit('warn');if(u.hits>=5){u.hits=0;return punish(u,'profanity')}}
  let rp=null;if(m.replyTo&&typeof m.replyTo.t==='string')rp={id:String(m.replyTo.id||'').slice(0,20),t:clean(m.replyTo.t.slice(0,140)).t,own:!!m.replyTo.own};
  r.n++;p.sock&&p.sock.emit('msg',{id:String(m.id).slice(0,20),t:f.t,replyTo:rp});ack({t:f.t});cnt(r)});
 sock.on('typing',b=>{const[,p]=peerOf();p&&p.sock&&p.sock.emit('typing',!!b)});
 sock.on('seen',ids=>{const[,p]=peerOf();if(p&&p.sock&&Array.isArray(ids))p.sock.emit('seen',ids.slice(0,50))});
 sock.on('media',(m,ack)=>{ack=typeof ack==='function'?ack:()=>{};const[r,p]=peerOf();if(!r||!p||!m)return ack({err:1});
  if(!(r.media||r.n>=11))return ack({err:'locked'});if(rate())return ack({err:'slow'});
  const mime=String(m.mime).split(';')[0];if(!OKM.includes(mime)||!Buffer.isBuffer(m.data)||m.data.length>10e6)return ack({err:'bad'});
  p.sock&&p.sock.emit('media',{id:String(m.id||'').slice(0,20),mime,data:m.data});log('MEDIA',mime);ack({ok:1})});
 for(const k of['media','rps','friend','fight','ttt']){
  sock.on(k+':ask',()=>{const[r,p]=peerOf();if(r&&r.ai)return sock.emit('declined',k);if(!r||!p)return;r.ask[k]=cid;p.sock&&p.sock.emit(k+':ask')});
  sock.on(k+':answer',ok=>{const[r,p]=peerOf();if(!r||!p||!r.ask[k]||r.ask[k]===cid)return;delete r.ask[k];
   if(!ok)return p.sock&&p.sock.emit('declined',k);
   if(k==='media'){r.media=true;cnt(r)}
   if(k==='rps'){r.rps={};[u,p].forEach(x=>x.sock&&x.sock.emit('rps:start'))}
   if(k==='fight'){r.fight=true;log('FIGHT',short(r.id));[u,p].forEach(x=>x.sock&&x.sock.emit('fight:start',{side:r.a===x.cid?0:1}))}
   if(k==='ttt'){r.tf=r.tf===undefined?0:r.tf^1;r.ttt={b:Array(9).fill(0),turn:r.tf,over:false};log('TTT',short(r.id));[u,p].forEach(x=>x.sock&&x.sock.emit('ttt:start',{side:r.a===x.cid?0:1,turn:r.tf}))}
   if(k==='friend')[[u,p],[p,u]].forEach(([x,y])=>x.sock&&x.sock.emit('friend:added',{cid:y.cid,name:y.name}))})}
 sock.on('rps:move',v=>{const[r,p]=peerOf();if(!r||!p||!['r','p','s'].includes(v))return;r.rps[cid]=v;const a=r.rps[r.a],b=r.rps[r.b];
  if(a&&b){const w=(x,y)=>x===y?0:({r:'s',p:'r',s:'p'}[x]===y?1:-1);
   [[r.a,a,b],[r.b,b,a]].forEach(([c,me,th])=>users.get(c)?.sock?.emit('rps:result',{me,th,o:w(me,th)}));r.rps={}}
  else p.sock&&p.sock.emit('rps:waiting')});
 sock.on('ttt:move',i=>{const[r,p]=peerOf(),g=r&&r.ttt;if(!g||!p||g.over||!Number.isInteger(i)||i<0||i>8||g.b[i]||rate())return;const side=r.a===cid?0:1;if(g.turn!==side)return;
  g.b[i]=side+1;const w=WL.find(l=>l.every(j=>g.b[j]===side+1))||null;if(w||g.b.every(Boolean))g.over=true;g.turn^=1;
  const st={b:g.b,turn:g.turn,win:w,draw:g.over&&!w,last:i};[u,p].forEach(x=>x.sock&&x.sock.emit('ttt:state',st))});
 sock.on('ttt:quit',()=>{const[r,p]=peerOf();if(!r||!p||!r.ttt)return;delete r.ttt;p.sock&&p.sock.emit('ttt:quit')});
 sock.on('react',m=>{const[r,p]=peerOf();if(!r||!p||!m||typeof m.e!=='string'||m.e.length>16||(m.e&&!/^\p{Extended_Pictographic}/u.test(m.e))||rate())return;p.sock&&p.sock.emit('react',{mid:String(m.mid).slice(0,20),e:m.e})});
 sock.on('leave',()=>{endRoom(u);dequeue(u)});
 sock.on('fight:state',s=>{const[r,p]=peerOf();if(!r||!p||!r.fight||!s)return;const n=Date.now();if(n-(u.ft||0)<15)return;u.ft=n;const c=(x,a,b)=>Math.min(b,Math.max(a,+x||0));
  p.sock&&p.sock.volatile.emit('fight:state',{x:c(s.x,0,800),y:c(s.y,0,400),f:s.f<0?-1:1,s:c(s.s,0,7)|0,t:c(s.t,0,5000),a:c(s.a,0,1e6)|0,h:c(s.h,0,100),p:c(s.p,0,100)})});
 sock.on('fight:hit',h=>{const[r,p]=peerOf();if(!r||!p||!r.fight||!h)return;p.sock&&p.sock.emit('fight:landed',{d:Math.min(40,Math.max(0,+h.d||0)),blk:!!h.blk})});
 for(const e of['over','quit'])sock.on('fight:'+e,()=>{const[r,p]=peerOf();if(!r||!p||!r.fight)return;r.fight=false;p.sock&&p.sock.emit('fight:'+e)});
 sock.on('report',why=>{const[r,p]=peerOf();if(!r||!p)return;const s=against.get(p.cid)||new Set();s.add(cid);against.set(p.cid,s);
  reports.push({t:Date.now(),target:short(p.did),by:short(u.did),why:String(why||'').slice(0,80),n:s.size});if(reports.length>200)reports.shift();
  log('REPORT',`${short(p.did)} (${s.size})`);sock.emit('toast','reported');if(s.size>=3){against.delete(p.cid);punish(p,'reports')}});
 sock.on('friends:status',(ids,ack)=>{if(typeof ack!=='function'||!Array.isArray(ids))return;
  ack(Object.fromEntries(ids.slice(0,100).map(i=>{const x=users.get(i);return[i,x&&x.sock?(x.room?'busy':'online'):'off']})))});
 sock.on('friend:invite',c=>{const t=users.get(c);if(!t||!t.sock||t.room||u.room)return sock.emit('toast','unavailable');t.sock.emit('invite',{cid,name:u.name})});
 sock.on('invite:answer',({cid:c,ok}={})=>{const f=users.get(c);if(!f||!f.sock)return;
  if(ok&&!u.room&&!f.room){dequeue(u);dequeue(f);pair(f,u)}else f.sock.emit('toast','declined')});
 sock.on('disconnect',()=>{if(u.sock!==sock)return;u.sock=null;bump();const[,p]=peerOf();p&&p.sock&&p.sock.emit('peer:away');
  u.away=setTimeout(()=>{endRoom(u);dequeue(u);users.delete(cid);bump()},10000)});
});
// ---- admin: reachable ONLY at the secret ADMIN_PATH; every /admin* request is a hard 404 ----
const sessions=new Map(),fails=new Map();
const NF=(q,s)=>s.status(404).type('text/plain').send('Not Found');
app.disable('x-powered-by');
app.use((q,s,n)=>{let p=q.path;try{p=decodeURIComponent(p)}catch{}if(/^\/admin/i.test(path.posix.normalize('/'+p)))return NF(q,s);n()});
app.use(express.json({limit:'10kb'}));
app.get('/healthz',(q,s)=>s.send('ok'));
const ipOf=q=>String(q.headers['x-forwarded-for']||q.ip||'').split(',')[0].trim();
const auth=(q,s,n)=>{const x=sessions.get((q.get('authorization')||'').replace(/^Bearer /,''));if(x&&x>Date.now())return n();s.status(401).json({})};
const ar=express.Router();
ar.use((q,s,n)=>{s.set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'});n()});
ar.get('/',(q,s)=>s.sendFile(path.join(__dirname,'private','admin.html')));
ar.post('/api/login',(q,s)=>{const ip=ipOf(q),f=fails.get(ip)||{n:0,until:0};if(f.until>Date.now())return s.status(429).json({});
 let ok=false;try{ok=crypto.timingSafeEqual(kdf((q.body&&q.body.password)||''),PW_HASH)}catch{}
 if(!ok){if(++f.n>=5){f.until=Date.now()+15*60e3;f.n=0}fails.set(ip,f);log('ADMIN','login failed');return s.status(401).json({})}
 fails.delete(ip);const t=crypto.randomBytes(32).toString('hex');sessions.set(t,Date.now()+8*3600e3);log('ADMIN','login ok');s.json({token:t})});
ar.get('/api/stats',auth,(q,s)=>s.json({online:onlineN(),chatting:[...users.values()].filter(x=>x.room).length,queue:queue.length,rooms:rooms.size,
 bans:Object.entries(bans).map(([key,v])=>({key,...v})),reports:reports.slice(-50).reverse(),logs:logs.slice(-100).reverse(),words}));
ar.post('/api/unban',auth,(q,s)=>{delete bans[q.body.key];if(q.body.reset)delete offs[q.body.key];wr('bans.json',bans);wr('offenses.json',offs);log('ADMIN','unban '+q.body.key);s.json({})});
ar.post('/api/ban',auth,(q,s)=>{const k=String(q.body.key||''),h=+q.body.hours||0;if(!/^[di]:.+/.test(k))return s.status(400).json({});
 bans[k]={level:h?1:3,until:h?Date.now()+h*3600e3:null,why:'admin',at:Date.now()};wr('bans.json',bans);log('ADMIN','ban '+k);s.json({})});
ar.post('/api/words',auth,(q,s)=>{const a=String(q.body.add||'').trim().toLowerCase(),r=q.body.remove;
 if(a&&!words.includes(a)&&a.length<40)words.push(a);if(r)words=words.filter(w=>w!==r);wr('filter.json',words);build();s.json({words})});
app.use(ADMIN_PATH,ar);
app.use(express.static(path.join(__dirname,'public'),{dotfiles:'ignore'}));
app.use(NF);
setInterval(()=>{const n=Date.now();sessions.forEach((x,k)=>x<n&&sessions.delete(k))},600e3);
// ---- keep-alive for Render free tier (sleeps after ~15 min idle) ----
const SELF=process.env.RENDER_EXTERNAL_URL||process.env.KEEPALIVE_URL;
if(SELF)setInterval(()=>fetch(SELF+'/healthz').catch(()=>{}),4*60*1000+Math.floor(Math.random()*20000));
srv.listen(PORT,'0.0.0.0',()=>console.log('BokBok on',PORT));
