#!/usr/bin/env node
// PixelWars — мост TikTok LIVE → игра.
//  • отдаёт собранную игру (папка dist) на http://localhost:8080
//  • слушает эфир через tiktok-live-connector и пересылает события в игру по WebSocket (/ws)
//  • проксирует аватарки зрителей (/avatar?u=...), чтобы браузер мог их рисовать
//
// Запуск:  npm start -- --user=ВАШ_НИК
//          npm run bridge -- --user=ВАШ_НИК [--port=8080] [--mock]

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { normChat, normFollow, normGift, normLike, isAllowedAvatarUrl } from './normalize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', 'dist');

// ---------- Параметры ----------
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [m[1], m[2] ?? 'true'] : [a, 'true'];
  }),
);
loadDotEnv();
const PORT = Number(args.port || process.env.PORT || 8080);
const USER = String(args.user || process.env.TIKTOK_USER || '').replace(/^@/, '');
const MOCK = args.mock === 'true' || process.env.MOCK === '1';
const SIGN_KEY = args['sign-key'] || process.env.EULER_API_KEY || process.env.SIGN_API_KEY || '';

function loadDotEnv() {
  const f = path.resolve(__dirname, '..', '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const log = (...a) => console.log(new Date().toLocaleTimeString('ru-RU'), ...a);

// ---------- Состояние ----------
const status = { tiktok: MOCK ? 'mock' : USER ? 'connecting' : 'no-user', user: USER, detail: '' };
const counters = { comment: 0, like: 0, follow: 0, gift: 0 };

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const avatarCache = new Map(); // url → { type, body, t }

async function proxyAvatar(req, res, url) {
  if (!url || !isAllowedAvatarUrl(url)) { res.writeHead(400).end('bad url'); return; }
  const hit = avatarCache.get(url);
  if (hit) return sendAvatar(res, hit);
  try {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 6000);
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0' } });
    clearTimeout(to);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 1_000_000) throw new Error('too big');
    const entry = { type: r.headers.get('content-type') || 'image/jpeg', body: buf, t: Date.now() };
    avatarCache.set(url, entry);
    if (avatarCache.size > 800) avatarCache.delete(avatarCache.keys().next().value);
    sendAvatar(res, entry);
  } catch (e) {
    res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }).end('avatar error');
  }
}
function sendAvatar(res, e) {
  res.writeHead(200, { 'Content-Type': e.type, 'Cache-Control': 'max-age=86400', 'Access-Control-Allow-Origin': '*' });
  res.end(e.body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(DIST, '.' + rel);
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      if (!fs.existsSync(path.join(DIST, 'index.html'))) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
          .end('Игра не собрана. Запустите: npm start  (или npm run build)');
        return;
      }
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': rel === '/index.html' ? 'no-cache' : 'max-age=31536000',
    });
    fs.createReadStream(file).pipe(res);
  });
}

const ADMIN_CMDS = new Set(['pause', 'next', 'restart', 'resetWins', 'help', 'demo', 'demoUp', 'demoDown',
  'testComment', 'testLikes', 'testFollow', 'gift1', 'gift2', 'gift3', 'gift4', 'gift5', 'gift6', 'gift7']);
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://localhost');
  if (u.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    res.end(JSON.stringify({ pixelwars: true, ...status, clients: wss.clients.size, counters }));
    return;
  }
  if (u.pathname === '/avatar') { proxyAvatar(req, res, u.searchParams.get('u')); return; }
  // Пульт оператора — только с этого компьютера
  if (u.pathname === '/admin' || u.pathname === '/cmd') {
    if (!isLocal(req)) { res.writeHead(403).end('only from this computer'); return; }
    if (u.pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      fs.createReadStream(path.join(__dirname, 'admin.html')).pipe(res);
      return;
    }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const cmd = String(u.searchParams.get('c') || '');
    if (!ADMIN_CMDS.has(cmd)) { res.writeHead(400).end('unknown'); return; }
    broadcast({ kind: 'cmd', cmd });
    log('Пульт:', cmd);
    res.writeHead(204).end();
    return;
  }
  serveStatic(req, res, u.pathname);
});

// ---------- WebSocket к игре ----------
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  log(`Игра подключилась (окон: ${wss.clients.size})`);
  ws.send(JSON.stringify({ kind: 'status', status }));
  ws.on('close', () => log(`Игра отключилась (окон: ${wss.clients.size})`));
});
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
}
function emit(event) {
  if (!event) return;
  counters[event.type]++;
  broadcast({ kind: 'event', event });
}
function setStatus(tiktok, detail = '') {
  status.tiktok = tiktok;
  status.detail = detail;
  broadcast({ kind: 'status', status });
}

// ---------- TikTok ----------
async function startTikTok() {
  let mod;
  try {
    mod = await import('tiktok-live-connector');
  } catch (e) {
    log('Не найден tiktok-live-connector. Выполните: npm install');
    setStatus('error', 'нет библиотеки');
    return;
  }
  const { TikTokLiveConnection, WebcastEvent, ControlEvent } = mod;
  const seenGifts = new Set();
  let retry = 0;

  const connect = async () => {
    const opts = { processInitialData: false, enableExtendedGiftInfo: false };
    if (SIGN_KEY) opts.signApiKey = SIGN_KEY;
    const conn = new TikTokLiveConnection(USER, opts);
    conn.on(WebcastEvent.CHAT, (d) => emit(normChat(d)));
    conn.on(WebcastEvent.LIKE, (d) => emit(normLike(d)));
    conn.on(WebcastEvent.FOLLOW, (d) => emit(normFollow(d)));
    conn.on(WebcastEvent.GIFT, (d) => emit(normGift(d, seenGifts)));
    conn.on(WebcastEvent.STREAM_END, () => { log('Эфир завершён.'); setStatus('ended'); });
    conn.on(ControlEvent.DISCONNECTED, () => {
      log('Соединение с TikTok потеряно, переподключаюсь…');
      setStatus('reconnecting');
      schedule();
    });
    let online = false;
    conn.on(ControlEvent.ERROR, (e) => { if (online) log('Ошибка TikTok:', e?.message || e?.info || e); });
    setStatus('connecting');
    try {
      const st = await conn.connect();
      retry = 0;
      online = true;
      log(`✅ Подключено к эфиру @${USER} (roomId ${st?.roomId ?? '?'})`);
      setStatus('online');
    } catch (e) {
      const msg = String(e?.message || e);
      const offline = /offline|not live|UserOffline|Room ID/i.test(msg) || e?.constructor?.name === 'UserOfflineError';
      log(offline
        ? `@${USER} сейчас не в эфире (или TikTok недоступен). Проверю снова через 30 с…`
        : `Не удалось подключиться: ${msg}. Повторю попытку…`);
      setStatus(offline ? 'offline' : 'error', offline ? 'не в эфире' : msg.slice(0, 80));
      schedule(offline ? 30000 : undefined);
    }
  };
  let timer = null;
  const schedule = (ms) => {
    if (timer) return;
    const delay = ms ?? Math.min(60000, 2000 * 2 ** retry++);
    timer = setTimeout(() => { timer = null; connect(); }, delay);
  };
  connect();
}

// ---------- Mock: тестовые события без TikTok ----------
function startMock() {
  const nicks = ['Алиса', 'boris_pro', 'kot228', 'Маша', 'neo_tt', 'ivan777', 'lisa_fox', 'Дима', 'max_go', 'star_ru'];
  const texts = ['го', 'давай!', 'ура', 'стреляй', 'имба'];
  const gifts = [['5655', 'Rose', 1], ['5487', 'Finger Heart', 5], ['5879', 'Doughnut', 30], ['5660', 'Hand Hearts', 100], ['7168', 'Money Gun', 500], ['11046', 'Galaxy', 1000], ['6369', 'Lion', 29999]];
  const rate = Number(args.rate || 4);
  setInterval(() => {
    const i = Math.floor(Math.random() * nicks.length);
    const user = { id: 'mock' + i, nick: nicks[i], avatar: 'gen:mock' + i };
    const r = Math.random();
    if (r < 0.1) emit({ type: 'comment', user, text: String(1 + Math.floor(Math.random() * 4)) });
    else if (r < 0.7) emit({ type: 'comment', user, text: texts[Math.floor(Math.random() * texts.length)] });
    else if (r < 0.95) emit({ type: 'like', user, count: 10 + Math.floor(Math.random() * 20) });
    else if (r < 0.97) emit({ type: 'follow', user });
    else {
      const g = gifts[Math.random() < 0.85 ? Math.floor(Math.random() * 3) : Math.floor(Math.random() * gifts.length)];
      emit({ type: 'gift', user, giftId: g[0], giftName: g[1], diamonds: g[2], count: 1 });
    }
  }, 1000 / rate);
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') log(`Порт ${PORT} занят. Закройте другое окно PixelWars или запустите с --port=8081`);
  else log('Ошибка сервера:', e.message);
  process.exit(1);
});

server.listen(PORT, () => {
  log('────────────────────────────────────────');
  log(` PixelWars запущен: http://localhost:${PORT}`);
  log(` Для OBS (Браузер, 1080×1920): http://localhost:${PORT}/`);
  log(` Демо без TikTok:               http://localhost:${PORT}/?demo=1`);
  log(` Пульт оператора:               http://localhost:${PORT}/admin`);
  log('────────────────────────────────────────');
  if (MOCK) { log('Режим MOCK: тестовые события без TikTok.'); startMock(); }
  else if (USER) startTikTok();
  else log('⚠ Ник TikTok не указан. Запустите: npm start -- --user=ВАШ_НИК  (или TIKTOK_USER в .env)');
});

process.on('unhandledRejection', (e) => log('Ошибка:', e?.message || e));
process.on('uncaughtException', (e) => log('Критическая ошибка:', e?.message || e));
