// LFE Anonymous Chat — Live Field Experience
// Single-file Node.js app, built-in modules only. Run: node server.js
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;

const ROOMS = [
  { id: 'main', name: 'Main Chat', sub: 'All sections together' },
  { id: 'section-1', name: 'Section 1', sub: 'Section 1 members' },
  { id: 'section-2', name: 'Section 2', sub: 'Section 2 members' },
  { id: 'section-3', name: 'Section 3', sub: 'Section 3 members' },
  { id: 'section-4', name: 'Section 4', sub: 'Section 4 members' },
  { id: 'section-5', name: 'Section 5', sub: 'Section 5 members' },
  { id: 'section-6', name: 'Section 6', sub: 'Section 6 members' },
  { id: 'section-7', name: 'Section 7', sub: 'Section 7 members' },
  { id: 'section-8', name: 'Section 8', sub: 'Section 8 members' },
  { id: 'section-9', name: 'Section 9', sub: 'Section 9 members' },
  { id: 'section-10', name: 'Section 10', sub: 'Section 10 members' },
  { id: 'section-11', name: 'Section 11', sub: 'Section 11 members' },
  { id: 'section-12', name: 'Section 12', sub: 'Section 12 members' },
  { id: 'section-13', name: 'Section 13', sub: 'Section 13 members' },
  { id: 'section-14', name: 'Section 14', sub: 'Section 14 members' },
];
const roomIds = new Set(ROOMS.map(r => r.id));
const messages = {}; ROOMS.forEach(r => messages[r.id] = []);
const MAX_PER_ROOM = 300;
const presence = new Map(); // clientId -> {room, last}
const rate = new Map(); // ip -> [timestamps]

const ADJ = ['Silent','Happy','Brave','Calm','Bright','Swift','Gentle','Clever','Merry','Bold','Quiet','Sunny','Kind','Proud','Free','Wild'];
const NOUN = ['Padma','River','Tiger','Hilsa','Monsoon','Banyan','Lotus','Falcon','Dolphin','Rain','Star','Hill','Lake','Breeze','Mango','Kite'];
function newName() {
  return ADJ[crypto.randomInt(ADJ.length)] + ' ' + NOUN[crypto.randomInt(NOUN.length)] + ' ' + crypto.randomInt(10, 100);
}

const PHONE_RE = /(\+?880|0)1[3-9][\s-]?\d{4}[\s-]?\d{4}/;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function json(res, code, obj) { send(res, code, 'application/json', JSON.stringify(obj)); }

function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 20000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

function onlineCount(room) {
  const now = Date.now(); let n = 0;
  for (const [id, p] of presence) {
    if (now - p.last > 30000) { presence.delete(id); continue; }
    if (p.room === room) n++;
  }
  return n;
}


const ADMIN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LFE Admin</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#f4f6f8;color:#17202a}main{max-width:420px;margin:40px auto;background:#fff;padding:24px;border-radius:16px}input,button{width:100%;padding:14px;font-size:16px;border-radius:10px;box-sizing:border-box}input{border:1px solid #ccd3da;margin:12px 0}button{border:0;background:#c0392b;color:#fff;font-weight:700}#msg{margin-top:14px}</style></head>
<body><main><h1>LFE Admin</h1><p>Enter your admin key to delete <b>all chats</b> in every room. This cannot be undone.</p>
<input id="key" type="password" placeholder="Admin key" autocomplete="current-password">
<button id="clear">Delete all chats</button><p id="msg"></p></main>
<script>
document.getElementById('clear').onclick=async function(){
  if(!confirm('Delete ALL chats in every room?'))return;
  const r=await fetch('/api/admin/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:document.getElementById('key').value})});
  const d=await r.json().catch(()=>({}));
  document.getElementById('msg').textContent=r.ok?'Done. All chats deleted. The site is fresh now.':(d.error||'Something went wrong.');
};
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (url.pathname === '/' && req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', PAGE);


  if (url.pathname === '/admin' && req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', ADMIN_PAGE);

  if (url.pathname === '/api/admin/clear' && req.method === 'POST') {
    const body = await readBody(req);
    const key = process.env.ADMIN_KEY || '';
    if (!key || String(body.key || '') !== key) return json(res, 403, { error: 'Wrong admin key.' });
    ROOMS.forEach(r => { messages[r.id] = []; });
    presence.clear();
    return json(res, 200, { ok: true });
  }

  if (url.pathname === '/api/rooms') {
    return json(res, 200, ROOMS.map(r => ({ ...r, online: onlineCount(r.id), lastId: messages[r.id].length ? messages[r.id][messages[r.id].length - 1].id : 0 })));
  }

  if (url.pathname === '/api/identity') return json(res, 200, { name: newName() });

  if (url.pathname === '/api/messages' && req.method === 'GET') {
    const room = url.searchParams.get('room');
    const after = parseInt(url.searchParams.get('after') || '0', 10);
    const client = url.searchParams.get('client');
    if (!roomIds.has(room)) return json(res, 400, { error: 'Unknown room' });
    if (client) presence.set(client, { room, last: Date.now() });
    return json(res, 200, { messages: messages[room].filter(m => m.id > after), online: onlineCount(room) });
  }

  if (url.pathname === '/api/messages' && req.method === 'POST') {
    const body = await readBody(req);
    const { room, name, text, replyTo, client } = body;
    if (!roomIds.has(room)) return json(res, 400, { error: 'Unknown room' });
    const cleanText = String(text || '').trim().slice(0, 1000);
    const cleanName = String(name || 'Anonymous').trim().slice(0, 40) || 'Anonymous';
    if (!cleanText) return json(res, 400, { error: 'Message is empty.' });
    if (PHONE_RE.test(cleanText) || EMAIL_RE.test(cleanText)) {
      return json(res, 422, { error: 'For everyone\'s safety, phone numbers and email addresses are not allowed here. Please remove it and try again.' });
    }
    const now = Date.now();
    const hits = (rate.get(ip) || []).filter(t => now - t < 10000);
    if (hits.length >= 8) return json(res, 429, { error: 'You are sending messages too fast. Please wait a few seconds.' });
    hits.push(now); rate.set(ip, hits);

    let quote = null;
    if (replyTo) {
      const orig = messages[room].find(m => m.id === replyTo);
      if (orig) quote = { name: orig.name, text: orig.text.slice(0, 140) };
    }
    const msg = { id: now * 1000 + crypto.randomInt(1000), room, name: cleanName, text: cleanText, quote, time: now, client: client || null };
    messages[room].push(msg);
    if (messages[room].length > MAX_PER_ROOM) messages[room].splice(0, messages[room].length - MAX_PER_ROOM);
    if (client) presence.set(client, { room, last: now });
    return json(res, 201, { message: msg });
  }

  return send(res, 404, 'text/plain', 'Not found');
});

server.listen(PORT, () => console.log('LFE Anonymous Chat running on port ' + PORT));

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>LFE Anonymous Chat</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body{background:#0f172a;color:#e2e8f0;height:100dvh;display:flex;flex-direction:column}
header{background:#14532d;padding:14px 16px}
header h1{font-size:20px}header p{font-size:13px;opacity:.85;margin-top:2px}
.banner{background:#166534;color:#dcfce7;padding:10px 16px;font-size:14px;text-align:center}
#identity{display:flex;align-items:center;gap:10px;padding:10px 16px;background:#1e293b;font-size:14px}
#identity b{color:#4ade80}
button{cursor:pointer;border:0;border-radius:10px}
#newId{background:#334155;color:#e2e8f0;padding:8px 12px;font-size:13px;margin-left:auto}
#rooms{flex:1;overflow-y:auto;padding:12px}
.room{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:#1e293b;color:#e2e8f0;padding:16px;margin-bottom:10px;border-radius:14px;font-size:16px}
.room small{display:block;color:#94a3b8;font-size:13px;margin-top:2px}
.room .meta{margin-left:auto;text-align:right;font-size:12px;color:#94a3b8}
.badge{background:#dc2626;color:#fff;border-radius:999px;padding:2px 8px;font-size:12px;font-weight:700}
#chat{display:none;flex:1;flex-direction:column;min-height:0}
#chatHead{display:flex;align-items:center;gap:10px;padding:10px 12px;background:#1e293b}
#back{background:#334155;color:#fff;padding:10px 14px;font-size:15px}
#msgs{flex:1;overflow-y:auto;padding:14px}
.msg{max-width:82%;background:#1e293b;border-radius:14px;padding:10px 12px;margin-bottom:10px;width:fit-content}
.msg.me{margin-left:auto;background:#166534}
.msg .who{font-size:12px;color:#4ade80;font-weight:700}
.msg.me .who{color:#bbf7d0}
.msg .when{font-size:11px;color:#94a3b8;margin-left:6px;font-weight:400}
.msg .txt{margin-top:3px;word-wrap:break-word;white-space:pre-wrap}
.quote{border-left:3px solid #4ade80;background:rgba(0,0,0,.25);padding:6px 8px;border-radius:6px;font-size:13px;margin-bottom:6px;color:#cbd5e1}
.replyBtn{background:none;color:#94a3b8;font-size:12px;padding:4px 0 0}
#replyBar{display:none;padding:8px 12px;background:#334155;font-size:13px;align-items:center;gap:8px}
#replyBar button{background:#475569;color:#fff;padding:4px 10px;margin-left:auto}
#composer{display:flex;gap:8px;padding:10px;background:#1e293b}
#input{flex:1;padding:14px;border-radius:12px;border:0;font-size:16px;background:#0f172a;color:#e2e8f0}
#send{background:#16a34a;color:#fff;padding:0 22px;font-size:16px;font-weight:700}
#err{display:none;background:#7f1d1d;color:#fecaca;padding:10px 16px;font-size:14px;text-align:center}
.rules{padding:8px 16px;font-size:12px;color:#94a3b8;text-align:center}
</style></head><body>
<header><h1>LFE Anonymous Chat</h1><p>Live Field Experience — section group chats</p></header>
<div class="banner">No sign-up needed — just pick a room and start chatting.</div>
<div id="identity">You are <b id="myName">…</b><button id="newId">New identity</button></div>
<div id="err"></div>
<div id="rooms"></div>
<div class="rules" id="rules">Be respectful. Do not share phone numbers, emails, or personal information. Nobody knows who you are — keep it that way.</div>
<div id="chat">
  <div id="chatHead"><button id="back">← Rooms</button><div><b id="roomTitle"></b><div id="roomOnline" style="font-size:12px;color:#94a3b8"></div></div></div>
  <div id="msgs"></div>
  <div id="replyBar"><span id="replyText"></span><button id="cancelReply">Cancel</button></div>
  <div id="composer"><input id="input" placeholder="Type a message…" maxlength="1000" autocomplete="off"><button id="send">Send</button></div>
</div>
<script>
var clientId = localStorage.getItem('lfeClient') || Math.random().toString(36).slice(2) + Date.now();
localStorage.setItem('lfeClient', clientId);
var myName = localStorage.getItem('lfeName');
var currentRoom = null, lastId = 0, replyTo = null, seen = {}, pollTimer = null;
function $(id){return document.getElementById(id)}
function esc(s){var d=document.createElement('div');d.textContent=s;return d.innerHTML}
function showErr(t){var e=$('err');e.textContent=t;e.style.display='block';setTimeout(function(){e.style.display='none'},4000)}
function setName(n){myName=n;localStorage.setItem('lfeName',n);$('myName').textContent=n}
if(myName){setName(myName)}else{fetch('/api/identity').then(r=>r.json()).then(d=>setName(d.name))}
$('newId').onclick=function(){fetch('/api/identity').then(r=>r.json()).then(d=>setName(d.name))};

function loadRooms(){
  fetch('/api/rooms').then(r=>r.json()).then(function(rooms){
    if(currentRoom) return;
    $('rooms').innerHTML = rooms.map(function(r){
      var unread = seen[r.id] !== undefined && r.lastId > seen[r.id];
      return '<button class="room" onclick="openRoom(\\''+r.id+'\\',\\''+esc(r.name)+'\\')"><span>'+esc(r.name)+'<small>'+esc(r.sub)+'</small></span><span class="meta">'+r.online+' online'+(unread?' <span class="badge">new</span>':'')+'</span></button>';
    }).join('');
  }).catch(function(){});
}
function openRoom(id,title){
  currentRoom=id;lastId=0;replyTo=null;
  $('rooms').style.display='none';$('rules').style.display='none';
  $('chat').style.display='flex';$('roomTitle').textContent=title;$('msgs').innerHTML='';
  poll();clearInterval(pollTimer);pollTimer=setInterval(poll,2500);
  $('input').focus();
}
$('back').onclick=function(){
  currentRoom=null;clearInterval(pollTimer);
  $('chat').style.display='none';$('rooms').style.display='block';$('rules').style.display='block';
  loadRooms();
};
function poll(){
  if(!currentRoom)return;
  fetch('/api/messages?room='+currentRoom+'&after='+lastId+'&client='+clientId).then(r=>r.json()).then(function(d){
    $('roomOnline').textContent=d.online+' online now';
    d.messages.forEach(function(m){
      lastId=Math.max(lastId,m.id);seen[currentRoom]=lastId;
      var div=document.createElement('div');
      div.className='msg'+(m.client===clientId?' me':'');
      var time=new Date(m.time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
      div.innerHTML=(m.quote?'<div class="quote"><b>'+esc(m.quote.name)+':</b> '+esc(m.quote.text)+'</div>':'')
        +'<div class="who">'+esc(m.client===clientId?'You':m.name)+'<span class="when">'+time+'</span></div>'
        +'<div class="txt">'+esc(m.text)+'</div>'
        +'<button class="replyBtn" onclick="setReply('+m.id+',\\''+esc(m.name).replace(/'/g,"")+'\\')">Reply</button>';
      $('msgs').appendChild(div);
    });
    if(d.messages.length)$('msgs').scrollTop=$('msgs').scrollHeight;
  }).catch(function(){});
}
function setReply(id,name){
  replyTo=id;$('replyText').textContent='Replying to '+name;
  $('replyBar').style.display='flex';$('input').focus();
}
$('cancelReply').onclick=function(){replyTo=null;$('replyBar').style.display='none'};
function sendMsg(){
  var text=$('input').value.trim();if(!text)return;
  fetch('/api/messages',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({room:currentRoom,name:myName,text:text,replyTo:replyTo,client:clientId})})
  .then(function(r){return r.json().then(function(d){return{ok:r.ok,d:d}})})
  .then(function(x){
    if(!x.ok){showErr(x.d.error||'Could not send.');return}
    $('input').value='';replyTo=null;$('replyBar').style.display='none';poll();
  }).catch(function(){showErr('Connection problem. Please try again.')});
}
$('send').onclick=sendMsg;
$('input').addEventListener('keydown',function(e){if(e.key==='Enter')sendMsg()});
loadRooms();setInterval(loadRooms,5000);
</script></body></html>`;
