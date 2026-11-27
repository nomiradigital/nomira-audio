'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = parseInt(process.env.PORT || '10000', 10);
const KEY = process.env.AUTH_KEY || '';
const MAX_SEC = 900;
const MAX_JOBS = 2;
const HOSTS = [
  '.cdninstagram.com', '.fbcdn.net', '.twimg.com',
  '.tiktokcdn.com', '.tiktokcdn-us.com', '.tiktokv.com', '.tiktokv.us', '.byteoversea.com', '.ibytedtos.com',
  'nomira-media-fetch.onrender.com'
];
let active = 0;

function allowed(u) {
  try {
    const x = new URL(u);
    if (x.protocol !== 'https:') return false;
    const h = x.hostname.toLowerCase();
    return HOSTS.some(s => (s[0] === '.' ? h.endsWith(s) : h === s));
  } catch (e) { return false; }
}

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET') return send(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/audio') return send(res, 404, { error: 'not_found' });
  const auth = Buffer.from(String(req.headers['authorization'] || ''));
  const want = Buffer.from('Api-Key ' + KEY);
  if (!KEY || auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) return send(res, 401, { error: 'auth' });
  let body = '';
  req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
  req.on('end', () => {
    let j;
    try { j = JSON.parse(body); } catch (e) { return send(res, 400, { error: 'json' }); }
    if (!j || !allowed(j.url)) return send(res, 400, { error: 'host' });
    if (active >= MAX_JOBS) return send(res, 429, { error: 'busy' });
    const sec = Math.min(MAX_SEC, Math.max(5, parseInt(j.maxSec || '200', 10) || 200));
    const out = path.join(os.tmpdir(), crypto.randomBytes(8).toString('hex') + '.mp3');
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36',
      '-protocol_whitelist', 'https,tls,tcp,crypto', '-t', String(sec), '-i', j.url, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', out];
    active++;
    const p = spawn('ffmpeg', args);
    let err = '';
    p.stderr.on('data', d => { if (err.length < 500) err += d; });
    const kill = setTimeout(() => p.kill('SIGKILL'), 150000);
    p.on('close', code => {
      clearTimeout(kill);
      active--;
      fs.stat(out, (e, st) => {
        if (code !== 0 || e || st.size < 1000) {
          fs.unlink(out, () => {});
          return send(res, 502, { error: 'ffmpeg', detail: err.slice(0, 200) });
        }
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': st.size });
        const rs = fs.createReadStream(out);
        rs.pipe(res);
        const done = () => fs.unlink(out, () => {});
        rs.on('close', done);
        res.on('close', done);
      });
    });
  });
});
server.listen(PORT, () => console.log('listening ' + PORT));
