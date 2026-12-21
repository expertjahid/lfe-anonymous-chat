// LFE Anonymous Chat — Live Field Experience
// Single-file Node.js app, built-in modules only. Run: node server.js
// Admin panel: /admin (key from ADMIN_KEY env var)
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;

let ROOMS = [
  { id: 'main', name: 'Main Chat', sub: 'All sections together', locked: false },
];
const VENUES = ['Jashore (RRF)','Rangpur TMSS','Bogura RDA','Tangail Madhupur (BLC)','Sylhet (FIVDB)','Rajshahi (BLC)','Khulna Ava Center','Khulna Ava Center','Dinajpur (BLC)','Pabna BLC','Bogura TMSS','Manikganj (Proshikha)','Manikganj (Proshikha)','Manikganj (Proshikha)'];
VENUES.forEach((venue, idx) => {
  const i = idx + 1;
  ROOMS.push({ id: 'section-' + i, name: 'Section ' + i + ' — ' + venue, sub: venue, locked: false });
});
const messages = {}; ROOMS.forEach(r => messages[r.id] = []);
const MAX_PER_ROOM = 300;
const presence = new Map(); // clientId -> {room, last}
const rate = new Map(); // ip -> [timestamps]
let reports = []; // {id, room, messageId, name, text, time, count}
let siteOn = true;

function roomById(id) { return ROOMS.find(r => r.id === id); }

// ---- Bad-word filter (admin can add/remove words in the panel) ----
const DEFAULT_BAD_WORDS = [
  // English
  'fuck', 'motherfucker', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'pussy',
  'whore', 'slut', 'faggot', 'nigger', 'cock', 'cunt', 'wanker', 'bollocks',
  // Bangla / Banglish (romanized)
  'bal', 'choda', 'chudi', 'chod', 'magi', 'khanki', 'bainchod', 'madarchod',
  'bokachoda', 'chodna', 'randi', 'putki', 'dhon', 'haramjada', 'chudir', 'beshya',
  // Bangla script
  'বাল', 'চোদা', 'চুদি', 'মাগি', 'খানকি', 'বাইনচোদ', 'মাদারচোদ', 'বোকাচোদা',
  'রান্ডি', 'পুটকি', 'হারামজাদা', 'বেশ্যা',
];
let blockedWords = new Set(DEFAULT_BAD_WORDS);

function normalizeWord(w) {
  return String(w || '').toLowerCase().replace(/(.)\1+/g, '$1').trim();
}
function containsBadWord(text) {
  const tokens = String(text || '').toLowerCase().split(/[^a-z\u0980-\u09FF]+/).filter(Boolean);
  const collapsed = tokens.map(t => t.replace(/(.)\1+/g, '$1'));
  const joined = collapsed.join('');
  for (const raw of blockedWords) {
    const w = normalizeWord(raw);
    if (!w) continue;
    if (collapsed.includes(w)) return true;
    if (w.length >= 4 && joined.includes(w)) return true;
  }
  return false;
}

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

function isAdmin(body) {
  const key = process.env.ADMIN_KEY || '';
  return !!key && String((body && body.key) || '') === key;
}

function addMessage(room, name, text, quote, client, announcement) {
  const now = Date.now();
  const msg = {
    id: now * 1000 + crypto.randomInt(1000), room, name, text,
    quote: quote || null, time: now, client: client || null,
    announcement: !!announcement,
  };
  messages[room].push(msg);
  if (messages[room].length > MAX_PER_ROOM) messages[room].splice(0, messages[room].length - MAX_PER_ROOM);
  return msg;
}

function adminState() {
  return {
    ok: true,
    siteOn,
    rooms: ROOMS.map(r => ({
      id: r.id, name: r.name, sub: r.sub, locked: !!r.locked,
      online: onlineCount(r.id), count: messages[r.id].length,
      messages: messages[r.id].slice(-50),
    })),
    reports,
    blockedWords: Array.from(blockedWords).sort(),
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  // ---- Pages ----
  if (url.pathname === '/' && req.method === 'GET') {
    return send(res, 200, 'text/html; charset=utf-8', siteOn ? PAGE : CLOSED_PAGE);
  }
  if (url.pathname === '/admin' && req.method === 'GET') {
    return send(res, 200, 'text/html; charset=utf-8', ADMIN_PAGE);
  }

  // ---- Admin API (all guarded by ADMIN_KEY) ----
  if (url.pathname.startsWith('/api/admin/') && req.method === 'POST') {
    const body = await readBody(req);
    if (!isAdmin(body)) return json(res, 403, { error: 'Wrong admin key.' });
    const action = url.pathname.slice('/api/admin/'.length);

    if (action === 'state') return json(res, 200, adminState());

    if (action === 'clear') {
      // No room = clear everything (original behavior); room = clear one room.
      if (body.room) {
        if (!roomById(body.room)) return json(res, 400, { error: 'Unknown room' });
        messages[body.room] = [];
        reports = reports.filter(r => r.room !== body.room);
      } else {
        ROOMS.forEach(r => { messages[r.id] = []; });
        reports = [];
        presence.clear();
      }
      return json(res, 200, { ok: true });
    }

    if (action === 'delete-message') {
      const room = body.room;
      if (!roomById(room)) return json(res, 400, { error: 'Unknown room' });
      const before = messages[room].length;
      messages[room] = messages[room].filter(m => m.id !== body.messageId);
      reports = reports.filter(r => !(r.room === room && r.messageId === body.messageId));
      return json(res, 200, { ok: true, deleted: before - messages[room].length });
    }

    if (action === 'announce') {
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!text) return json(res, 400, { error: 'Announcement is empty.' });
      const targets = (!body.room || body.room === 'all') ? ROOMS.map(r => r.id) : [body.room];
      for (const id of targets) if (!roomById(id)) return json(res, 400, { error: 'Unknown room' });
      targets.forEach(id => addMessage(id, 'Announcement', text, null, null, true));
      return json(res, 200, { ok: true, rooms: targets.length });
    }

    if (action === 'lock') {
      const room = roomById(body.room);
      if (!room) return json(res, 400, { error: 'Unknown room' });
      room.locked = !!body.locked;
      return json(res, 200, { ok: true, room: room.id, locked: room.locked });
    }

    if (action === 'words') {
      const word = String(body.word || '').trim().toLowerCase().slice(0, 40);
      if (!word) return json(res, 400, { error: 'Word is empty.' });
      if (body.action === 'add') blockedWords.add(word);
      else if (body.action === 'remove') blockedWords.delete(word);
      else return json(res, 400, { error: 'Unknown action' });
      return json(res, 200, { ok: true, blockedWords: Array.from(blockedWords).sort() });
    }

    if (action === 'report-action') {
      const report = reports.find(r => r.id === body.reportId);
      if (!report) return json(res, 400, { error: 'Unknown report' });
      if (body.action === 'delete') {
        if (messages[report.room]) {
          messages[report.room] = messages[report.room].filter(m => m.id !== report.messageId);
        }
      } else if (body.action !== 'dismiss') {
        return json(res, 400, { error: 'Unknown action' });
      }
      reports = reports.filter(r => r.id !== report.id);
      return json(res, 200, { ok: true });
    }

    if (action === 'rooms') {
      if (body.action === 'add') {
        const name = String(body.name || '').trim().slice(0, 60);
        if (!name) return json(res, 400, { error: 'Room name is empty.' });
        let id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
        if (roomById(id)) id = id + '-' + crypto.randomInt(100, 1000);
        const sub = String(body.sub || '').trim().slice(0, 80) || (name + ' members');
        ROOMS.push({ id, name, sub, locked: false });
        messages[id] = [];
        return json(res, 200, { ok: true, room: { id, name, sub } });
      }
      if (body.action === 'remove') {
        if (body.room === 'main') return json(res, 400, { error: 'Main Chat cannot be removed.' });
        if (!roomById(body.room)) return json(res, 400, { error: 'Unknown room' });
        ROOMS = ROOMS.filter(r => r.id !== body.room);
        delete messages[body.room];
        reports = reports.filter(r => r.room !== body.room);
        for (const [cid, p] of presence) if (p.room === body.room) presence.delete(cid);
        return json(res, 200, { ok: true });
      }
      return json(res, 400, { error: 'Unknown action' });
    }

    if (action === 'site') {
      siteOn = !!body.on;
      return json(res, 200, { ok: true, siteOn });
    }

    return json(res, 404, { error: 'Unknown admin action' });
  }

  // ---- Public API ----
  if (url.pathname === '/api/rooms') {
    if (!siteOn) return json(res, 403, { error: 'Chat is closed right now.', closed: true });
    return json(res, 200, ROOMS.map(r => ({
      id: r.id, name: r.name, sub: r.sub, locked: !!r.locked,
      online: onlineCount(r.id),
      lastId: messages[r.id].length ? messages[r.id][messages[r.id].length - 1].id : 0,
    })));
  }

  if (url.pathname === '/api/identity') return json(res, 200, { name: newName() });

  if (url.pathname === '/api/messages' && req.method === 'GET') {
    if (!siteOn) return json(res, 403, { error: 'Chat is closed right now.', closed: true });
    const room = url.searchParams.get('room');
    const after = parseInt(url.searchParams.get('after') || '0', 10);
    const client = url.searchParams.get('client');
    const roomObj = roomById(room);
    if (!roomObj) return json(res, 400, { error: 'Unknown room' });
    if (client) presence.set(client, { room, last: Date.now() });
    return json(res, 200, {
      messages: messages[room].filter(m => m.id > after),
      allIds: messages[room].map(m => m.id),
      online: onlineCount(room),
      locked: !!roomObj.locked,
    });
  }

  if (url.pathname === '/api/messages' && req.method === 'POST') {
    const body = await readBody(req);
    const { room, name, text, replyTo, client } = body;
    if (!siteOn) return json(res, 403, { error: 'Chat is closed right now. Please come back later.' });
    const roomObj = roomById(room);
    if (!roomObj) return json(res, 400, { error: 'Unknown room' });
    if (roomObj.locked) return json(res, 403, { error: 'This room is locked by the admin. You cannot send messages here right now.' });
    const cleanText = String(text || '').trim().slice(0, 1000);
    const cleanName = String(name || 'Anonymous').trim().slice(0, 40) || 'Anonymous';
    if (!cleanText) return json(res, 400, { error: 'Message is empty.' });
    if (PHONE_RE.test(cleanText) || EMAIL_RE.test(cleanText)) {
      return json(res, 422, { error: 'For everyone\'s safety, phone numbers and email addresses are not allowed here. Please remove it and try again.' });
    }
    if (containsBadWord(cleanText)) {
      return json(res, 422, { error: 'Please keep the chat respectful — that message contains a blocked word and was not sent.' });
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
    const msg = addMessage(room, cleanName, cleanText, quote, client || null, false);
    if (client) presence.set(client, { room, last: now });
    return json(res, 201, { message: msg });
  }

  if (url.pathname === '/api/report' && req.method === 'POST') {
    const body = await readBody(req);
    const room = body.room;
    if (!roomById(room)) return json(res, 400, { error: 'Unknown room' });
    const msg = messages[room].find(m => m.id === body.messageId);
    if (!msg) return json(res, 400, { error: 'Message not found' });
    const existing = reports.find(r => r.room === room && r.messageId === msg.id);
    if (existing) existing.count++;
    else reports.push({
      id: Date.now() * 1000 + crypto.randomInt(1000),
      room, roomName: roomById(room).name, messageId: msg.id,
      name: msg.name, text: msg.text, time: msg.time, count: 1,
    });
    return json(res, 200, { ok: true });
  }

  return send(res, 404, 'text/plain', 'Not found');
});

server.listen(PORT, () => console.log('LFE Anonymous Chat running on port ' + PORT));

const CLOSED_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LFE Anonymous Chat</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body{background:#0f172a;color:#e2e8f0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}
main{max-width:420px}
h1{font-size:26px;margin-bottom:12px}
p{color:#94a3b8;line-height:1.6}
</style></head><body><main>
<h1>LFE Anonymous Chat</h1>
<p>Coming soon — the chat is closed right now.<br>Please come back later.</p>
</main></body></html>`;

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
.lockBadge{background:#475569;color:#e2e8f0;border-radius:999px;padding:2px 8px;font-size:12px;font-weight:700}
#chat{display:none;flex:1;flex-direction:column;min-height:0}
#chatHead{display:flex;align-items:center;gap:10px;padding:10px 12px;background:#1e293b}
#back{background:#334155;color:#fff;padding:10px 14px;font-size:15px}
#msgs{flex:1;overflow-y:auto;padding:14px}
.msg{max-width:82%;background:#1e293b;border-radius:14px;padding:10px 12px;margin-bottom:10px;width:fit-content}
.msg.me{margin-left:auto;background:#166534}
.msg.announce{background:#713f12;border:1px solid #f59e0b;max-width:100%;width:auto}
.msg.announce .who{color:#fbbf24}
.msg .who{font-size:12px;color:#4ade80;font-weight:700}
.msg.me .who{color:#bbf7d0}
.msg .when{font-size:11px;color:#94a3b8;margin-left:6px;font-weight:400}
.msg .txt{margin-top:3px;word-wrap:break-word;white-space:pre-wrap}
.quote{border-left:3px solid #4ade80;background:rgba(0,0,0,.25);padding:6px 8px;border-radius:6px;font-size:13px;margin-bottom:6px;color:#cbd5e1}
.replyBtn,.reportBtn{background:none;color:#94a3b8;font-size:12px;padding:4px 8px 0 0}
#lockNotice{display:none;background:#713f12;color:#fde68a;padding:10px 16px;font-size:14px;text-align:center}
#replyBar{display:none;padding:8px 12px;background:#334155;font-size:13px;align-items:center;gap:8px}
#replyBar button{background:#475569;color:#fff;padding:4px 10px;margin-left:auto}
#composer{display:flex;gap:8px;padding:10px;background:#1e293b}
#input{flex:1;padding:14px;border-radius:12px;border:0;font-size:16px;background:#0f172a;color:#e2e8f0}
#input:disabled{opacity:.5}
#send{background:#16a34a;color:#fff;padding:0 22px;font-size:16px;font-weight:700}
#send:disabled{opacity:.5}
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
  <div id="lockNotice">🔒 This room is locked by the admin. You can read messages, but you cannot send new ones right now.</div>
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
    if(currentRoom || !Array.isArray(rooms)) return;
    $('rooms').innerHTML = rooms.map(function(r){
      var unread = seen[r.id] !== undefined && r.lastId > seen[r.id];
      return '<button class="room" onclick="openRoom(\\''+r.id+'\\',\\''+esc(r.name).replace(/'/g,'')+'\\')"><span>'+esc(r.name)+'<small>'+esc(r.sub)+'</small></span><span class="meta">'+r.online+' online'+(r.locked?' <span class="lockBadge">🔒 Locked</span>':'')+(unread?' <span class="badge">new</span>':'')+'</span></button>';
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
    if(d.closed){location.reload();return}
    if(!d.messages)return;
    $('roomOnline').textContent=d.online+' online now'+(d.locked?' · 🔒 Locked':'');
    $('lockNotice').style.display=d.locked?'block':'none';
    $('input').disabled=!!d.locked;$('send').disabled=!!d.locked;
    // Remove messages the admin deleted (or that were cleared).
    if(d.allIds){
      var keep={};d.allIds.forEach(function(id){keep[id]=1});
      Array.prototype.slice.call($('msgs').children).forEach(function(el){
        if(!keep[el.getAttribute('data-id')])el.remove();
      });
      if(!d.allIds.length)lastId=0;
    }
    d.messages.forEach(function(m){
      lastId=Math.max(lastId,m.id);seen[currentRoom]=lastId;
      if(document.querySelector('[data-id="'+m.id+'"]'))return;
      var div=document.createElement('div');
      div.setAttribute('data-id',m.id);
      div.className='msg'+(m.announcement?' announce':(m.client===clientId?' me':''));
      var time=new Date(m.time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
      div.innerHTML=(m.quote?'<div class="quote"><b>'+esc(m.quote.name)+':</b> '+esc(m.quote.text)+'</div>':'')
        +'<div class="who">'+(m.announcement?'📢 ':'')+esc(m.client===clientId?'You':m.name)+'<span class="when">'+time+'</span></div>'
        +'<div class="txt">'+esc(m.text)+'</div>'
        +(m.announcement?'':'<button class="replyBtn" onclick="setReply('+m.id+',\\''+esc(m.name).replace(/'/g,'')+'\\')">Reply</button>'
        +(m.client===clientId?'':'<button class="reportBtn" onclick="reportMsg('+m.id+')">Report</button>'));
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
function reportMsg(id){
  if(!confirm('Report this message to the admin?'))return;
  fetch('/api/report',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({room:currentRoom,messageId:id})})
  .then(function(r){return r.json()})
  .then(function(d){showErr(d.ok?'Thanks — the message was reported to the admin.':(d.error||'Could not report.'))})
  .catch(function(){showErr('Connection problem. Please try again.')});
}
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

const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LFE Admin</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body{background:#0f172a;color:#e2e8f0;padding:16px}
main{max-width:640px;margin:0 auto}
h1{font-size:22px;margin-bottom:4px}
.sub{color:#94a3b8;font-size:13px;margin-bottom:16px}
section{background:#1e293b;border-radius:14px;padding:16px;margin-bottom:14px}
section h2{font-size:16px;margin-bottom:10px}
input,select,textarea{width:100%;padding:12px;font-size:16px;border-radius:10px;border:0;background:#0f172a;color:#e2e8f0;margin-bottom:10px}
button{cursor:pointer;border:0;border-radius:10px;padding:11px 16px;font-size:15px;font-weight:700;background:#334155;color:#e2e8f0}
button.primary{background:#16a34a;color:#fff}
button.danger{background:#c0392b;color:#fff}
button.small{padding:7px 11px;font-size:13px}
.row{display:flex;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid #334155;flex-wrap:wrap}
.row:last-child{border-bottom:0}
.row .grow{flex:1;min-width:140px}
.row small{display:block;color:#94a3b8;font-size:12px}
.chip{display:inline-flex;align-items:center;gap:6px;background:#334155;border-radius:999px;padding:5px 6px 5px 12px;margin:0 6px 8px 0;font-size:14px}
.chip button{padding:2px 8px;font-size:12px;background:#475569}
.msgRow{padding:10px 0;border-bottom:1px solid #334155}
.msgRow:last-child{border-bottom:0}
.msgRow .who{font-size:12px;color:#4ade80;font-weight:700}
.msgRow .txt{word-wrap:break-word;white-space:pre-wrap;margin:2px 0 6px}
.empty{color:#94a3b8;font-size:14px}
#status{display:none;border-radius:10px;padding:12px;margin-bottom:14px;font-size:14px;text-align:center}
#status.ok{display:block;background:#14532d;color:#bbf7d0}
#status.err{display:block;background:#7f1d1d;color:#fecaca}
#panel{display:none}
.flex{display:flex;gap:8px}.flex>*{flex:1}
</style></head><body><main>
<h1>LFE Admin</h1>
<p class="sub">Live Field Experience — chat control panel</p>
<div id="status"></div>

<section id="loginBox">
  <h2>Enter admin key</h2>
  <input id="key" type="password" placeholder="Admin key" autocomplete="current-password">
  <button class="primary" id="loginBtn" style="width:100%">Open admin panel</button>
</section>

<div id="panel">
  <section>
    <h2>Site on / off</h2>
    <p class="empty" id="siteState" style="margin-bottom:10px"></p>
    <button id="siteToggle" style="width:100%"></button>
  </section>

  <section>
    <h2>Announcement</h2>
    <textarea id="annText" rows="3" maxlength="1000" placeholder="Type the announcement…"></textarea>
    <select id="annRoom"></select>
    <button class="primary" id="annBtn" style="width:100%">Post announcement</button>
  </section>

  <section>
    <h2>Rooms</h2>
    <div id="roomList"></div>
    <h2 style="margin-top:16px">Add a section / room</h2>
    <input id="newRoomName" placeholder="Room name, e.g. Section 15" maxlength="60">
    <button class="primary" id="addRoomBtn" style="width:100%">Add room</button>
  </section>

  <section>
    <h2>Messages</h2>
    <select id="msgRoom"></select>
    <div id="msgList"></div>
  </section>

  <section>
    <h2>Reports</h2>
    <div id="reportList"></div>
  </section>

  <section>
    <h2>Blocked words</h2>
    <div id="wordList"></div>
    <div class="flex">
      <input id="newWord" placeholder="Add a blocked word" maxlength="40" style="margin-bottom:0">
      <button class="primary" id="addWordBtn" style="flex:0 0 auto">Add</button>
    </div>
  </section>

  <section>
    <h2>Danger zone</h2>
    <button class="danger" id="clearAllBtn" style="width:100%">Delete ALL chats in every room</button>
  </section>
</div>
</main>
<script>
var adminKey = sessionStorage.getItem('lfeAdminKey') || '';
var state = null;
function $(id){return document.getElementById(id)}
function esc(s){var d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML}
function showStatus(text,ok){
  var s=$('status');s.textContent=text;s.className=ok?'ok':'err';
  setTimeout(function(){s.className='';s.style.display='none'},4000);s.style.display='block';
}
function api(action,body){
  body=body||{};body.key=adminKey;
  return fetch('/api/admin/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    .then(function(r){return r.json().then(function(d){return{ok:r.ok,d:d}})});
}
function act(action,body,successText){
  return api(action,body).then(function(x){
    if(!x.ok){showStatus(x.d.error||'Something went wrong.',false);return x}
    if(successText)showStatus(successText,true);
    return loadState().then(function(){return x});
  }).catch(function(){showStatus('Connection problem. Please try again.',false)});
}
function loadState(){
  return api('state').then(function(x){
    if(!x.ok){showStatus(x.d.error||'Wrong admin key.',false);return false}
    state=x.d;render();return true;
  });
}
function roomOptions(includeAll){
  var html=includeAll?'<option value="all">All rooms</option>':'';
  state.rooms.forEach(function(r){html+='<option value="'+r.id+'">'+esc(r.name)+'</option>'});
  return html;
}
function render(){
  $('loginBox').style.display='none';$('panel').style.display='block';
  // Site on/off
  $('siteState').textContent=state.siteOn?'The site is ON — everyone can chat.':'The site is OFF — visitors see a "Coming soon" page.';
  $('siteToggle').textContent=state.siteOn?'Turn site OFF':'Turn site ON';
  $('siteToggle').className=state.siteOn?'danger':'primary';
  // Announcement room select (keep choice)
  var annVal=$('annRoom').value;$('annRoom').innerHTML=roomOptions(true);
  if(annVal)$('annRoom').value=annVal;
  // Rooms
  $('roomList').innerHTML=state.rooms.map(function(r){
    return '<div class="row"><div class="grow"><b>'+esc(r.name)+'</b>'+(r.locked?' 🔒':'')
      +'<small>'+r.count+' messages · '+r.online+' online</small></div>'
      +'<button class="small" onclick="toggleLock(\\''+r.id+'\\','+(!r.locked)+')">'+(r.locked?'Unlock':'Lock')+'</button>'
      +'<button class="small" onclick="clearRoom(\\''+r.id+'\\',\\''+esc(r.name).replace(/'/g,'')+'\\')">Clear</button>'
      +(r.id==='main'?'':'<button class="small danger" onclick="removeRoom(\\''+r.id+'\\',\\''+esc(r.name).replace(/'/g,'')+'\\')">Remove</button>')
      +'</div>';
  }).join('');
  // Messages
  var msgVal=$('msgRoom').value;$('msgRoom').innerHTML=roomOptions(false);
  if(msgVal&&state.rooms.some(function(r){return r.id===msgVal}))$('msgRoom').value=msgVal;
  renderMessages();
  // Reports
  $('reportList').innerHTML=state.reports.length?state.reports.map(function(r){
    return '<div class="msgRow"><div class="who">'+esc(r.roomName)+' · '+esc(r.name)+' · reported '+r.count+' time'+(r.count>1?'s':'')+'</div>'
      +'<div class="txt">'+esc(r.text)+'</div>'
      +'<button class="small danger" onclick="reportAction('+r.id+',\\'delete\\')">Delete message</button> '
      +'<button class="small" onclick="reportAction('+r.id+',\\'dismiss\\')">Dismiss</button></div>';
  }).join(''):'<p class="empty">No reports. Good.</p>';
  // Blocked words
  $('wordList').innerHTML=state.blockedWords.map(function(w){
    return '<span class="chip">'+esc(w)+'<button onclick="removeWord(\\''+esc(w).replace(/'/g,'')+'\\')">✕</button></span>';
  }).join('')||'<p class="empty">No blocked words.</p>';
}
function renderMessages(){
  var room=state.rooms.find(function(r){return r.id===$('msgRoom').value})||state.rooms[0];
  if(!room)return;
  var msgs=room.messages.slice().reverse();
  $('msgList').innerHTML=msgs.length?msgs.map(function(m){
    var time=new Date(m.time).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'});
    return '<div class="msgRow"><div class="who">'+(m.announcement?'📢 Announcement':esc(m.name))+' · '+time+'</div>'
      +'<div class="txt">'+esc(m.text)+'</div>'
      +'<button class="small danger" onclick="deleteMsg(\\''+room.id+'\\','+m.id+')">Delete</button></div>';
  }).join(''):'<p class="empty">No messages in this room yet.</p>';
}
$('msgRoom').onchange=renderMessages;
function toggleLock(id,locked){act('lock',{room:id,locked:locked},locked?'Room locked.':'Room unlocked.')}
function clearRoom(id,name){
  if(!confirm('Delete all chats in '+name+'?'))return;
  act('clear',{room:id},'Chats cleared in '+name+'.');
}
function removeRoom(id,name){
  if(!confirm('Remove '+name+' completely? Its chats will be deleted.'))return;
  act('rooms',{action:'remove',room:id},name+' removed.');
}
function deleteMsg(room,id){act('delete-message',{room:room,messageId:id},'Message deleted.')}
function reportAction(id,action){
  act('report-action',{reportId:id,action:action},action==='delete'?'Reported message deleted.':'Report dismissed.');
}
function removeWord(w){act('words',{action:'remove',word:w},'Word removed from block list.')}
$('loginBtn').onclick=function(){
  adminKey=$('key').value.trim();
  loadState().then(function(ok){
    if(ok){sessionStorage.setItem('lfeAdminKey',adminKey);showStatus('Welcome, admin.',true)}
  });
};
$('key').addEventListener('keydown',function(e){if(e.key==='Enter')$('loginBtn').click()});
$('siteToggle').onclick=function(){
  var turnOn=!state.siteOn;
  if(!turnOn&&!confirm('Turn the site OFF? Visitors will see a "Coming soon" page.'))return;
  act('site',{on:turnOn},turnOn?'Site is ON now.':'Site is OFF now.');
};
$('annBtn').onclick=function(){
  var text=$('annText').value.trim();
  if(!text){showStatus('Write the announcement first.',false);return}
  act('announce',{room:$('annRoom').value,text:text},'Announcement posted.').then(function(){
    $('annText').value='';
  });
};
$('addRoomBtn').onclick=function(){
  var name=$('newRoomName').value.trim();
  if(!name){showStatus('Write a room name first.',false);return}
  act('rooms',{action:'add',name:name},'Room added: '+name).then(function(){$('newRoomName').value=''});
};
$('addWordBtn').onclick=function(){
  var w=$('newWord').value.trim();
  if(!w){showStatus('Write a word first.',false);return}
  act('words',{action:'add',word:w},'Word blocked: '+w).then(function(){$('newWord').value=''});
};
$('clearAllBtn').onclick=function(){
  if(!confirm('Delete ALL chats in every room? This cannot be undone.'))return;
  act('clear',{},'All chats deleted. The site is fresh now.');
};
if(adminKey)loadState();
setInterval(function(){if(state)loadState()},15000);
</script></body></html>`;
