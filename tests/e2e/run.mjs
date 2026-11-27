// E2E и нагрузочные тесты в реальном браузере (Chromium через Playwright).
// Запуск: npm run build && npm run test:e2e
// Результаты: test-results/e2e-report.json + скриншоты.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'test-results');
fs.mkdirSync(out, { recursive: true });
const PORT = 8099;
const BASE = `http://localhost:${PORT}`;
const report = { tests: [], ok: true };
const quick = process.argv.includes('--quick');

function record(name, ok, details) {
  report.tests.push({ name, ok, ...details });
  if (!ok) report.ok = false;
  console.log(`${ok ? '✔' : '✘'} ${name}`, JSON.stringify(details));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bridge = spawn(process.execPath, [path.join(root, 'bridge/server.mjs'), '--mock', '--rate=6', `--port=${PORT}`], { stdio: 'pipe' });
bridge.stdout.on('data', () => {});
await sleep(1200);

const browser = await chromium.launch();
try {
  // ---------- 1. Мост → игра ----------
  {
    const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/?seed=1`);
    await page.waitForFunction(() => window.__pw && window.__pw.bridge() === 'online', null, { timeout: 10000 });
    await sleep(5000);
    const st = await page.evaluate(() => ({ events: __pw.game.stats.events, players: __pw.game.players.size, balls: __pw.game.stats.balls }));
    record('Мост (mock) → WebSocket → игра', st.events > 10 && st.players > 0 && errors.length === 0, { ...st, errors });
    // пульт оператора: команда через мост доходит до игры
    await fetch(`${BASE}/cmd?c=gift6`, { method: 'POST' });
    await page.waitForFunction(() => __pw.game.feed.some((f) => f.text.includes('Галактика')), null, { timeout: 5000 }).catch(() => {});
    const gotCmd = await page.evaluate(() => __pw.game.feed.some((f) => f.text.includes('Галактика')));
    const adminStatus = (await fetch(`${BASE}/admin`)).status;
    record('Пульт оператора (/admin → команда в игру)', gotCmd && adminStatus === 200, { gotCmd, adminStatus });
    await page.close();
  }

  // ---------- 2. Полный раунд (ускорение ×10) ----------
  {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}/?nobridge=1&demo=1&intensity=4&speed=10&seed=3`);
    await page.waitForFunction(() => window.__pw?.game.phase === 'lobby');
    await page.screenshot({ path: path.join(out, '1-lobby.png') });
    await page.waitForFunction(() => __pw.game.phase === 'battle', null, { timeout: 30000 });
    await sleep(6000);
    await page.screenshot({ path: path.join(out, '2-battle.png') });
    await page.waitForFunction(() => __pw.game.phase === 'victory', null, { timeout: 180000 });
    await sleep(400);
    await page.screenshot({ path: path.join(out, '3-victory.png') });
    const res = await page.evaluate(() => __pw.game.lastResult);
    await page.waitForFunction(() => __pw.game.round === 2 && __pw.game.phase === 'lobby', null, { timeout: 30000 });
    const wins = await page.evaluate(() => JSON.parse(localStorage.getItem('pixelwars.wins')));
    record('Полный цикл раунда: лобби → бой → победа → новый раунд', !!res && errors.length === 0 && wins.reduce((a, b) => a + b, 0) === 1, {
      winner: res?.winner, durationSec: Math.round(res?.duration ?? 0), top: res?.top?.length, wins, errors,
    });
    await page.close();
  }

  // ---------- 3. Производительность: «слабый телефон» (CPU ×4), большой эфир + шторм подарков ----------
  for (const [label, rate, intensity] of [['обычный ПК', 1, 8], ['слабый телефон (CPU ×4)', 4, 8]]) {
    const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 } });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await page.goto(`${BASE}/?nobridge=1&seed=7`);
    await page.waitForFunction(() => !!window.__pw);
    await page.evaluate((i) => { __pw.game.phaseT = 1e9; __pw.setDemo(true, i); }, intensity);
    await sleep(1500);
    // шторм: 60 пулемётов + 20 галактик + 300 комментариев сразу
    await page.evaluate(() => {
      for (let i = 0; i < 60; i++) __pw.handle({ type: 'gift', user: { id: 'mg' + i, nick: 'storm' + i }, giftId: '7168', diamonds: 500, count: 1 });
      for (let i = 0; i < 20; i++) __pw.handle({ type: 'gift', user: { id: 'gx' + i, nick: 'gal' + i }, giftId: '11046', diamonds: 1000, count: 1 });
      for (let i = 0; i < 300; i++) __pw.handle({ type: 'comment', user: { id: 'c' + i, nick: 'c' + i, avatar: 'gen:' + i }, text: 'го' });
    });
    const samples = [];
    let maxProj = 0, maxBalls = 0;
    for (let s = 0; s < (quick ? 8 : 20); s++) {
      await sleep(1000);
      const m = await page.evaluate(() => ({ fps: __pw.perf.fps, p: __pw.game.arena.projCount, b: __pw.game.plinko.balls.length }));
      samples.push(m.fps); maxProj = Math.max(maxProj, m.p); maxBalls = Math.max(maxBalls, m.b);
    }
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    const min = Math.min(...samples);
    if (rate === 4) await page.screenshot({ path: path.join(out, '4-stress.png') });
    record(`FPS под нагрузкой — ${label}`, avg >= 50, { avgFps: +avg.toFixed(1), minFps: +min.toFixed(1), maxProjectiles: maxProj, maxBalls });
    await ctx.close();
  }

  // ---------- 4. Длительный прогон (утечки памяти) ----------
  {
    const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
    await page.goto(`${BASE}/?nobridge=1&demo=1&intensity=4&speed=10&seed=11`);
    await page.waitForFunction(() => !!window.__pw);
    await sleep(5000);
    const heap = () => page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.collectGarbage');
    const h0 = await heap();
    const secs = quick ? 20 : 90;
    await sleep(secs * 1000);
    await cdp.send('HeapProfiler.collectGarbage');
    const h1 = await heap();
    const st = await page.evaluate(() => ({ round: __pw.game.round, events: __pw.game.stats.events }));
    record(`Длительный прогон (${Math.round(secs * 10 / 60)} мин игрового времени)`, h1 - h0 < 30, {
      heapStartMb: +h0.toFixed(1), heapEndMb: +h1.toFixed(1), rounds: st.round, events: st.events,
    });
    await page.close();
  }
} catch (e) {
  record('Ошибка выполнения тестов', false, { error: String(e?.message || e) });
} finally {
  await browser.close();
  bridge.kill();
}
fs.writeFileSync(path.join(out, 'e2e-report.json'), JSON.stringify(report, null, 2));
console.log(report.ok ? '\nВсе e2e-тесты пройдены' : '\nЕсть проваленные тесты');
process.exit(report.ok ? 0 : 1);
