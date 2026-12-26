// THAI PARTY KARAOKE 2027
// Copyright (C) 2026 Sanchai Sangthong
// Based on the collaborative music-queue concept of WaterMusic by Tonwalter888.
// Licensed under GNU GPL v3.0-or-later. See LICENSE.
'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 });
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'karaoke.sqlite'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS queue (
    id TEXT PRIMARY KEY, video_id TEXT NOT NULL, title TEXT NOT NULL,
    nickname TEXT NOT NULL, added_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
const getSetting = db.prepare('SELECT value FROM settings WHERE key=?');
const setSetting = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
const insertSong = db.prepare('INSERT INTO queue(id,video_id,title,nickname,added_at) VALUES(?,?,?,?,?)');
const removeSong = db.prepare('DELETE FROM queue WHERE id=?');
const listSongs = db.prepare('SELECT * FROM queue ORDER BY added_at ASC');
let current = null;
let playing = false;
let adminSockets = new Set();
let hostSocket = null;

function snapshot() {
  return { queue: listSongs.all(), current, playing, online: io.engine.clientsCount };
}
function broadcast() { io.emit('state', snapshot()); }
function cleanText(v, max=60) { return String(v || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0,max); }
function parseVideoId(input) {
  const s = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname === 'youtu.be') return u.pathname.split('/').filter(Boolean)[0] || null;
    if (['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(u.hostname)) {
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/);
      return m ? m[1] : null;
    }
  } catch {}
  return null;
}
function nextSong() {
  const next = listSongs.get ? listSongs.get() : listSongs.all()[0];
  if (!next) { current = null; playing = false; broadcast(); return; }
  removeSong.run(next.id);
  current = { id: next.id, video_id: next.video_id, title: next.title, nickname: next.nickname };
  playing = true;
  broadcast();
}
const firstSong = db.prepare('SELECT * FROM queue ORDER BY added_at ASC LIMIT 1');
function advance() {
  const next = firstSong.get();
  if (!next) { current = null; playing = false; }
  else {
    removeSong.run(next.id);
    current = { id: next.id, video_id: next.video_id, title: next.title, nickname: next.nickname };
    playing = true;
  }
  broadcast();
}
app.get('/health', (_req,res) => res.json({ok:true, service:'thai-party-karaoke-2027'}));
app.get('/qr', async (req,res) => {
  const target = String(req.query.data || '');
  if (!target || target.length > 500 || !/^https?:\/\//i.test(target)) return res.status(400).end();
  try { res.type('png').send(await QRCode.toBuffer(target, { width: 420, margin: 1, color: {dark:'#100b25', light:'#ffffff'} })); }
  catch { res.status(500).end(); }
});
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (_req,res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

io.on('connection', socket => {
  socket.emit('state', snapshot());
  socket.on('song:add', (payload, cb=()=>{}) => {
    const nickname = cleanText(payload?.nickname, 24) || 'ผู้ร่วมสนุก';
    const videoId = parseVideoId(payload?.url);
    if (!videoId) return cb({ok:false, message:'ลิงก์ YouTube ไม่ถูกต้อง กรุณาวางลิงก์วิดีโอปกติ'});
    if (listSongs.all().length >= 100) return cb({ok:false, message:'คิวเพลงเต็มแล้ว ลองใหม่ภายหลัง'});
    const id = crypto.randomUUID();
    const title = 'YouTube Video';
    insertSong.run(id, videoId, title, nickname, Date.now());
    cb({ok:true, message:'เพิ่มเพลงเข้าคิวแล้ว'});
    broadcast();
  });
  socket.on('admin:login', (password, cb=()=>{}) => {
    if (!ADMIN_PASSWORD) return cb({ok:false, message:'ผู้ดูแลยังไม่ได้ตั้งค่า ADMIN_PASSWORD บนเซิร์ฟเวอร์'});
    const a = Buffer.from(String(password || ''));
    const b = Buffer.from(ADMIN_PASSWORD);
    if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) return cb({ok:false, message:'รหัสผู้ดูแลไม่ถูกต้อง'});
    adminSockets.add(socket.id);
    if (!hostSocket) hostSocket = socket.id;
    cb({ok:true});
  });
  socket.on('admin:command', (command, payload={}, cb=()=>{}) => {
    if (!adminSockets.has(socket.id)) return cb({ok:false, message:'ไม่มีสิทธิ์ผู้ดูแล'});
    switch(command) {
      case 'play': playing = true; break;
      case 'pause': playing = false; break;
      case 'next': advance(); return cb({ok:true});
      case 'clear': db.prepare('DELETE FROM queue').run(); break;
      case 'remove': removeSong.run(String(payload.id || '')); break;
      case 'move': {
        const rows = listSongs.all();
        const from = rows.findIndex(x=>x.id===payload.id);
        const to = Math.max(0, Math.min(rows.length-1, Number(payload.to)));
        if (from >= 0 && to >= 0 && from !== to) {
          const ordered = rows.slice(); const [item] = ordered.splice(from,1); ordered.splice(to,0,item);
          const tx = db.transaction(items => { db.prepare('UPDATE queue SET added_at=? WHERE id=?').run(Date.now()-items.length, ''); items.forEach((x,i)=>db.prepare('UPDATE queue SET added_at=? WHERE id=?').run(Date.now()+i,x.id)); });
          tx(ordered);
        }
        break;
      }
      case 'ended': advance(); return cb({ok:true});
      default: return cb({ok:false, message:'คำสั่งไม่ถูกต้อง'});
    }
    broadcast(); cb({ok:true});
  });
  socket.on('disconnect', () => { adminSockets.delete(socket.id); if (hostSocket===socket.id) hostSocket=null; });
});
server.listen(PORT, HOST, () => console.log(`THAI PARTY KARAOKE 2027 listening on ${HOST}:${PORT}`));
