import '@fontsource/press-start-2p/latin-400.css';
import '@fontsource/press-start-2p/cyrillic-400.css';
import { GIFTS } from './core/config';
import { DemoBots } from './core/demo';
import { Game } from './core/game';
import { mulberry32, type LiveEvent, type Viewer } from './core/types';
import { BridgeClient } from './net/bridge';
import { Renderer, type RenderInfo } from './render/renderer';

const params = new URLSearchParams(location.search);
const WINS_KEY = 'pixelwars.wins';

function loadWins(): number[] | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(WINS_KEY) || 'null');
    if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number')) return v;
  } catch { /* приватный режим и т.п. */ }
  return undefined;
}
function saveWins(w: number[]) {
  try { localStorage.setItem(WINS_KEY, JSON.stringify(w)); } catch { /* ignore */ }
}

async function boot() {
  try { await document.fonts.load('16px "Press Start 2P"', 'АБВ abc'); } catch { /* шрифт не критичен */ }

  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const seed = params.has('seed') ? Number(params.get('seed')) : undefined;
  const game = new Game({ seed, wins: loadWins(), onWin: saveWins });
  const renderer = new Renderer(canvas);
  const demo = new DemoBots(mulberry32((seed ?? Date.now()) ^ 0x5bd1e995));
  demo.intensity = Number(params.get('intensity') || 1);

  let demoOn = params.get('demo') === '1';
  let paused = false;
  let showHelp = params.get('debug') === '1';
  const speed = Math.max(0.25, Math.min(20, Number(params.get('speed') || 1)));

  // счётчик событий в секунду
  let evWindow: number[] = [];
  const handle = (e: LiveEvent) => { evWindow.push(performance.now()); game.handle(e); };

  // ---- Мост TikTok ----
  // Мост — это тот же сервер, что отдал страницу (npm start). Для dev-режима: ?bridge=localhost:8080
  let bridge: BridgeClient | null = null;
  const bridgeHost = params.get('bridge') || location.host;
  if (params.get('nobridge') !== '1' && location.protocol.startsWith('http')) {
    const httpBase = `${location.protocol}//${bridgeHost}`;
    fetch(`${httpBase}/health`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((h) => {
        if (!h?.pixelwars) return;
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        bridge = new BridgeClient(`${proto}://${bridgeHost}/ws`, handle);
        renderer.avatars.proxyBase = httpBase;
        bridge.start();
      })
      .catch(() => { /* моста нет — работаем автономно (Demo/тест) */ });
  }

  // ---- Масштаб под окно (9:16, без искажений) ----
  const fit = () => {
    const s = Math.min(window.innerWidth / 1080, window.innerHeight / 1920);
    canvas.style.width = `${Math.floor(1080 * s)}px`;
    canvas.style.height = `${Math.floor(1920 * s)}px`;
  };
  window.addEventListener('resize', fit);
  fit();

  // ---- Горячие клавиши оператора ----
  const testUser: Viewer = { id: 'operator-test', nick: 'Тест', avatar: 'gen:operator' };
  let wPressed = 0;
  window.addEventListener('keydown', (ev) => {
    const k = ev.key.toLowerCase();
    if (k === ' ') { paused = !paused; ev.preventDefault(); }
    else if (k === 'h' || k === 'р') showHelp = !showHelp;
    else if (k === 'r' || k === 'к') game.restart();
    else if (k === 'n' || k === 'т') {
      if (game.phase === 'lobby') game.phaseT = 1e9;
      else if (game.phase === 'victory') game.phaseT = 1e9;
    }
    else if (k === 'd' || k === 'в') demoOn = !demoOn;
    else if (k === '+' || k === '=') demo.intensity = Math.min(8, demo.intensity * 2);
    else if (k === '-') demo.intensity = Math.max(0.25, demo.intensity / 2);
    else if (k === 'w' || k === 'ц') {
      const now = performance.now();
      if (now - wPressed < 1500) { game.resetWins(); wPressed = 0; } else wPressed = now;
    }
    else if (k === 'f' || k === 'а') {
      if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.();
    }
    else if (k === 'c' || k === 'с') handle({ type: 'comment', user: testUser, text: 'тест' });
    else if (k === 'l' || k === 'д') handle({ type: 'like', user: testUser, count: 100 });
    else if (k === 's' || k === 'ы') handle({ type: 'follow', user: { ...testUser, id: 'operator-' + Date.now() } });
    else if (/^[1-7]$/.test(k)) {
      const g = GIFTS[Number(k) - 1];
      handle({ type: 'gift', user: testUser, giftId: g.ids[0], giftName: g.names[0], diamonds: g.diamonds, count: 1 });
    }
  });

  // ---- Главный цикл: фиксированный шаг 60 Гц ----
  const STEP = 1 / 60;
  let acc = 0;
  let last = performance.now();
  let fps = 60, fpsAcc = 0, fpsFrames = 0;
  const frame = (now: number) => {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25; // вкладка была неактивна
    fpsAcc += dt; fpsFrames++;
    if (fpsAcc >= 0.5) { fps = fpsFrames / fpsAcc; fpsAcc = 0; fpsFrames = 0; }
    if (!paused) {
      acc += dt * speed;
      let steps = 0;
      const maxSteps = Math.ceil(5 * speed);
      while (acc >= STEP && steps < maxSteps) {
        if (demoOn) for (const e of demo.tick(STEP)) handle(e);
        game.update(STEP);
        acc -= STEP;
        steps++;
      }
      if (steps >= maxSteps) acc = 0;
    }
    const t = performance.now();
    evWindow = evWindow.filter((x) => t - x < 3000);
    const info: RenderInfo = {
      fps, paused, demo: demoOn, demoIntensity: demo.intensity,
      bridge: bridge ? bridge.state : 'off', bridgeInfo: bridge?.info ?? '',
      showHelp, eventsPerSec: evWindow.length / 3,
    };
    renderer.render(game, info, dt);
    perf.fps = fps;
    requestAnimationFrame(frame);
  };
  const perf = { fps: 60 };
  requestAnimationFrame(frame);

  // хуки для автотестов
  (window as any).__pw = {
    game, perf, handle,
    setDemo: (on: boolean, intensity?: number) => { demoOn = on; if (intensity) demo.intensity = intensity; },
    bridge: () => bridge?.state ?? 'off',
  };
}

boot();
