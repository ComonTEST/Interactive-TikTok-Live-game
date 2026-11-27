// Нагрузочный тест ядра (без браузера): поток событий разной силы, замер времени тика и памяти.
// Запуск: npm run test:load
import { Game } from '../../src/core/game';
import { DemoBots } from '../../src/core/demo';
import { GIFTS } from '../../src/core/config';
import { mulberry32 } from '../../src/core/types';

interface Result { name: string; evps: number; avgMs: number; p99Ms: number; maxMs: number; maxProj: number; maxBalls: number; maxQueue: number; ballsPerSec: number; rounds: number; heapMb: number }

function run(name: string, intensity: number, minutes: number, giftStorm = false): Result {
  const g = new Game({ seed: 42 });
  const bots = new DemoBots(mulberry32(7), 2000);
  bots.intensity = intensity;
  const dt = 1 / 60;
  const ticks = minutes * 60 * 60;
  const times: number[] = [];
  let maxQueue = 0, maxProj = 0, maxBalls = 0, rounds = 0, events = 0, lastPhase = g.phase;
  for (let t = 0; t < ticks; t++) {
    const evs = bots.tick(dt);
    if (giftStorm && t % 30 === 0) {
      const mg = GIFTS[4];
      for (let i = 0; i < 4; i++) evs.push({ type: 'gift', user: { id: 'storm' + i, nick: 'storm' }, giftId: mg.ids[0], diamonds: mg.diamonds, count: 5 });
    }
    events += evs.length;
    const t0 = performance.now();
    for (const e of evs) g.handle(e);
    g.update(dt);
    times.push(performance.now() - t0);
    maxProj = Math.max(maxProj, g.arena.projCount);
    maxBalls = Math.max(maxBalls, g.plinko.balls.length);
    maxQueue = Math.max(maxQueue, g.plinko.queue.length);
    if (lastPhase === 'victory' && g.phase === 'lobby') rounds++;
    lastPhase = g.phase;
  }
  times.sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    name, evps: events / (minutes * 60), avgMs: avg, p99Ms: times[Math.floor(times.length * 0.99)], maxMs: times[times.length - 1],
    maxProj, maxBalls, maxQueue, ballsPerSec: g.stats.balls / (minutes * 60), rounds, heapMb: process.memoryUsage().heapUsed / 1e6,
  };
}

const scenarios: [string, number, number, boolean?][] = [
  ['Тихий эфир (~4 соб/с)', 1, 20],
  ['Активный эфир (~16 соб/с)', 4, 20],
  ['Очень большой эфир (~32 соб/с)', 8, 20],
  ['Экстрим: 128 соб/с', 32, 5],
  ['Шторм подарков (пулемёты)', 4, 5, true],
];

let fail = false;
console.log('Сценарий'.padEnd(34), 'соб/с'.padStart(7), 'тик ср'.padStart(8), 'p99'.padStart(7), 'макс'.padStart(7), 'снаряд'.padStart(7), 'шарик'.padStart(6), 'очередь'.padStart(8), 'шар/с'.padStart(6), 'раунды'.padStart(7), 'heap'.padStart(7));
for (const [name, inten, min, storm] of scenarios) {
  const r = run(name, inten, min, storm);
  console.log(
    r.name.padEnd(34), r.evps.toFixed(1).padStart(7), (r.avgMs.toFixed(3) + 'мс').padStart(8), r.p99Ms.toFixed(2).padStart(7),
    r.maxMs.toFixed(2).padStart(7), String(r.maxProj).padStart(7), String(r.maxBalls).padStart(6), String(r.maxQueue).padStart(8), r.ballsPerSec.toFixed(1).padStart(6), String(r.rounds).padStart(7), (r.heapMb.toFixed(0) + 'MB').padStart(7),
  );
  // бюджет кадра 16.7 мс; на симуляцию отводим не больше 4 мс в среднем и 12 мс в p99
  if (r.avgMs > 4 || r.p99Ms > 12) { fail = true; console.log('  ✗ превышен бюджет времени'); }
}
process.exit(fail ? 1 : 0);
