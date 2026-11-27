import { describe, expect, it } from 'vitest';
import { CONFIG, GIFTS, PLINKO_SLOTS, resolveGift } from '../../src/core/config';
import { Game } from '../../src/core/game';
import { DemoBots } from '../../src/core/demo';
import { mulberry32, type Team, type Viewer } from '../../src/core/types';

const v = (id: string): Viewer => ({ id, nick: 'u' + id });
const step = (g: Game, sec: number) => { for (let t = 0; t < sec * 60; t++) g.update(1 / 60); };
const toBattle = (g: Game) => step(g, CONFIG.lobbyDuration + 0.1);

describe('арена', () => {
  it('стартовое состояние: 4 базы, симметричные территории', () => {
    const g = new Game({ seed: 1 });
    const s = CONFIG.startTerritory;
    expect(g.arena.counts).toEqual([s * s, s * s, s * s, s * s]);
    expect(g.arena.bases.every((b) => b.alive && b.hp === CONFIG.baseMaxHp)).toBe(true);
  });

  it('снаряд перекрашивает ровно одну клетку и исчезает', () => {
    const g = new Game({ seed: 2 });
    toBattle(g);
    const a = g.arena;
    for (const b of a.bases) { b.autoAcc = -1e9; }
    a.projCount = 0;
    const before = a.counts[0];
    a.addShots(0, 1, -1);
    for (let i = 0; i < 600 && (a.bases[0].queued > 0 || a.projCount > 0); i++) a.update(1 / 60, true);
    expect(a.projCount).toBe(0);
    expect(a.counts[0]).toBe(before + 1);
  });

  it('попадание в базу снимает HP, щит блокирует', () => {
    const g = new Game({ seed: 3 });
    const a = g.arena;
    const victim = a.bases[1];
    // Заливаем всё поле красным, кроме базы жёлтых
    for (let i = 0; i < a.cells.length; i++) if (a.baseCell[i] !== 1 && a.baseCell[i] !== 2 && a.baseCell[i] !== 3) a.cells[i] = 0;
    a.recount();
    toBattle(g);
    for (const b of a.bases) b.autoAcc = -1e9;
    a.projCount = 0;
    victim.shieldT = 1000;
    a.addShots(0, 50, -1);
    step(g, 8);
    expect(victim.hp).toBe(CONFIG.baseMaxHp);
    victim.shieldT = 0;
    a.addShots(0, 50, -1);
    step(g, 10);
    expect(victim.hp).toBeLessThan(CONFIG.baseMaxHp);
  });

  it('выбывание: клетки фракции становятся нейтральными', () => {
    const g = new Game({ seed: 4 });
    toBattle(g);
    g.arena.eliminate(2, 0, -1);
    expect(g.arena.bases[2].alive).toBe(false);
    expect(g.arena.counts[2]).toBe(0);
    expect(Array.from(g.arena.cells).includes(2)).toBe(false);
  });

  it('бомба красит клетки у границы и не трогает базы', () => {
    const g = new Game({ seed: 5 });
    const n = g.arena.bomb(0, 3, -1);
    expect(n).toBeGreaterThan(10);
    for (let i = 0; i < g.arena.cells.length; i++) {
      if (g.arena.baseCell[i] >= 0) expect(g.arena.cells[i]).toBe(g.arena.baseCell[i]);
    }
  });
});

describe('игроки и события', () => {
  it('цифра 1–4 записывает в команду, можно сменить', () => {
    const g = new Game({ seed: 6 });
    g.handle({ type: 'comment', user: v('a'), text: '3' });
    expect(g.players.get('a')!.team).toBe(2);
    g.handle({ type: 'comment', user: v('a'), text: ' 1 ' });
    expect(g.players.get('a')!.team).toBe(0);
  });

  it('обычный комментарий новичка — автозапись в самую малую команду и шарик', () => {
    const g = new Game({ seed: 7 });
    for (let i = 0; i < 3; i++) g.handle({ type: 'comment', user: v('r' + i), text: '1' });
    g.handle({ type: 'comment', user: v('y'), text: '2' });
    g.handle({ type: 'comment', user: v('g'), text: '3' });
    g.handle({ type: 'comment', user: v('new'), text: 'привет' });
    expect(g.players.get('new')!.team).toBe(3);
    expect(g.plinko.queue.length).toBe(1);
  });

  it('кулдаун: спам не создаёт больше шариков, чем лимит', () => {
    const g = new Game({ seed: 8 });
    for (let i = 0; i < 50; i++) g.handle({ type: 'comment', user: v('s'), text: 'спам' });
    expect(g.plinko.queue.length).toBe(1);
    step(g, CONFIG.commentCooldown * 3 + 0.5);
    expect(g.stats.balls).toBe(1 + CONFIG.pendingPerUser);
  });

  it('шарик Plinko падает в ячейку и даёт эффект', () => {
    const g = new Game({ seed: 9 });
    const landed: string[] = [];
    const orig = g.plinko.onLand;
    g.plinko.onLand = (b, s) => { landed.push(PLINKO_SLOTS[s]); orig(b, s); };
    for (let i = 0; i < 30; i++) g.handle({ type: 'comment', user: v('p' + i), text: 'го' });
    step(g, 20);
    expect(landed.length).toBe(30);
    expect(g.plinko.balls.length).toBe(0);
  });

  it('распределение Plinko: центр чаще краёв', () => {
    const g = new Game({ seed: 10 });
    const hist = new Array(PLINKO_SLOTS.length).fill(0);
    g.plinko.onLand = (_b, s) => { hist[s]++; };
    for (let i = 0; i < 300; i++) g.plinko.enqueue({ team: 0, owner: -1, golden: false });
    for (let t = 0; t < 60 * 120 && (g.plinko.queue.length || g.plinko.balls.length); t++) g.plinko.update(1 / 60);
    const total = hist.reduce((a, b) => a + b, 0);
    expect(total).toBe(300);
    const edges = hist[0] + hist[hist.length - 1];
    const center = hist[4] + hist[5] + hist[6];
    expect(center).toBeGreaterThan(edges * 2);
  });

  it('золотой шарик попадает только в x3/x5/бомбу', () => {
    const g = new Game({ seed: 11 });
    const got: string[] = [];
    g.plinko.onLand = (_b, s) => got.push(PLINKO_SLOTS[s]);
    for (let i = 0; i < 40; i++) g.plinko.enqueue({ team: 0, owner: -1, golden: true });
    for (let t = 0; t < 60 * 60; t++) g.plinko.update(1 / 60);
    expect(got.length).toBe(40);
    expect(got.every((s) => s === 'x3' || s === 'x5' || s === 'bomb')).toBe(true);
  });

  it('лайки заполняют полоску и лечат базу на 1 HP (не чаще перезарядки)', () => {
    const g = new Game({ seed: 12 });
    g.handle({ type: 'comment', user: v('l'), text: '1' });
    toBattle(g);
    g.arena.bases[0].hp = 50;
    g.handle({ type: 'like', user: v('l'), count: CONFIG.likesPerHeal * 5 });
    expect(g.arena.bases[0].hp).toBe(51);
    g.handle({ type: 'like', user: v('l'), count: CONFIG.likesPerHeal });
    expect(g.arena.bases[0].hp).toBe(51); // перезарядка, полоска ждёт полной
    expect(g.likeBar[0]).toBe(CONFIG.likesPerHeal);
    step(g, CONFIG.likeHealCooldown + 0.1);
    expect(g.arena.bases[0].hp).toBe(52);
  });

  it('щит не держится дольше лимита, затем база уязвима', () => {
    const g = new Game({ seed: 21 });
    g.handle({ type: 'comment', user: v('s'), text: '1' });
    toBattle(g);
    const b = g.arena.bases[0];
    const donut = GIFTS.find((x) => x.key === 'doughnut')!;
    const send = () => g.handle({ type: 'gift', user: v('s'), giftId: donut.ids[0], diamonds: donut.diamonds, count: 10 });
    send();
    expect(b.shieldT).toBe(CONFIG.shieldMaxRun);
    step(g, CONFIG.shieldMaxRun + 0.5);
    expect(b.shieldT).toBe(0);
    expect(b.shieldLock).toBeGreaterThan(0);
    const q = b.queued;
    send();
    expect(b.shieldT).toBe(0);
    expect(b.queued).toBeGreaterThan(q);
  });

  it('снаряды гаснут по времени жизни и не забивают лимит', () => {
    const g = new Game({ seed: 22 });
    const a = g.arena;
    // всё поле — красное, снаряды красных летают без цели
    for (let i = 0; i < a.cells.length; i++) if (a.baseCell[i] < 0) a.cells[i] = 0;
    a.recount();
    toBattle(g);
    a.addShots(0, 300, -1);
    step(g, 60);
    expect(a.projCount).toBeLessThan(200);
  });

  it('подписка даёт залп один раз', () => {
    const g = new Game({ seed: 13 });
    g.handle({ type: 'comment', user: v('f'), text: '2' });
    g.handle({ type: 'follow', user: v('f') });
    g.handle({ type: 'follow', user: v('f') });
    expect(g.arena.bases[1].queued).toBe(CONFIG.followShots);
  });
});

describe('подарки', () => {
  it('распознаются по id, имени и стоимости', () => {
    expect(resolveGift('5655', '', 1).key).toBe('rose');
    expect(resolveGift(undefined, 'Galaxy', 0).key).toBe('galaxy');
    expect(resolveGift('999999', 'Unknown', 250).key).toBe('handhearts');
    expect(resolveGift('999999', 'Unknown', 0).key).toBe('rose');
  });

  it('эффекты всех 7 подарков', () => {
    const g = new Game({ seed: 14 });
    g.handle({ type: 'comment', user: v('g'), text: '1' });
    const b = g.arena.bases[0];
    const send = (key: string, count = 1) => {
      const gd = GIFTS.find((x) => x.key === key)!;
      g.handle({ type: 'gift', user: v('g'), giftId: gd.ids[0], giftName: gd.names[0], diamonds: gd.diamonds, count });
    };
    send('rose', 3);
    expect(b.queued).toBe(15);
    send('fingerheart');
    expect(g.plinko.queue[0].golden).toBe(true);
    send('doughnut');
    expect(b.shieldT).toBe(15);
    b.hp = 10; send('handhearts');
    expect(b.hp).toBe(25);
    send('moneygun');
    expect(b.queued).toBe(115);
    const before = g.arena.counts[0];
    send('galaxy');
    expect(g.arena.counts[0]).toBeGreaterThan(before + 30);
    send('lion');
    expect(b.queued).toBe(415);
  });

  it('Лев возрождает выбывшую команду', () => {
    const g = new Game({ seed: 15 });
    g.handle({ type: 'comment', user: v('k'), text: '4' });
    toBattle(g);
    g.arena.eliminate(3, 0, -1);
    const gd = GIFTS.find((x) => x.key === 'lion')!;
    g.handle({ type: 'gift', user: v('k'), giftId: gd.ids[0], diamonds: gd.diamonds, count: 1 });
    expect(g.arena.bases[3].alive).toBe(true);
    expect(g.arena.bases[3].hp).toBe(25);
    expect(g.arena.counts[3]).toBe(49);
  });
});

describe('раунды', () => {
  it('лобби → бой → победа последнего выжившего → новый раунд', () => {
    const wins: number[][] = [];
    const g = new Game({ seed: 16, onWin: (w) => wins.push(w) });
    expect(g.phase).toBe('lobby');
    toBattle(g);
    expect(g.phase).toBe('battle');
    g.arena.eliminate(0, 2, -1);
    g.arena.eliminate(1, 2, -1);
    g.arena.eliminate(3, 2, -1);
    g.update(1 / 60);
    expect(g.phase).toBe('victory');
    expect(g.lastResult!.winner).toBe(2 as Team);
    expect(wins[0]).toEqual([0, 0, 1, 0]);
    step(g, CONFIG.victoryDuration + 0.1);
    expect(g.phase).toBe('lobby');
    expect(g.round).toBe(2);
    expect(g.arena.aliveTeams().length).toBe(4);
  });

  it('в выбывшую команду нельзя вступить, участник выбывшей переводится', () => {
    const g = new Game({ seed: 17 });
    g.handle({ type: 'comment', user: v('z'), text: '2' });
    toBattle(g);
    g.arena.eliminate(1, 0, -1);
    g.handle({ type: 'comment', user: v('q'), text: '2' });
    expect(g.players.has('q')).toBe(false);
    g.handle({ type: 'comment', user: v('z'), text: 'хоп' });
    expect(g.players.get('z')!.team).not.toBe(1);
  });

  it('на экране победы игроки не перебегают к победителю', () => {
    const g = new Game({ seed: 19 });
    g.handle({ type: 'comment', user: v('a'), text: '1' });
    toBattle(g);
    g.arena.eliminate(0, 2, -1); g.arena.eliminate(1, 2, -1); g.arena.eliminate(3, 2, -1);
    g.update(1 / 60);
    expect(g.phase).toBe('victory');
    g.handle({ type: 'comment', user: v('a'), text: 'gg' });
    expect(g.players.get('a')!.team).toBe(0);
    g.handle({ type: 'comment', user: v('b'), text: '4' });
    expect(g.players.get('b')!.team).toBe(3);
  });

  it('Demo: полный раунд доигрывается до победы', () => {
    const g = new Game({ seed: 18 });
    const bots = new DemoBots(mulberry32(99));
    bots.intensity = 6;
    let t = 0;
    while (g.phase !== 'victory' && t < 60 * 60 * 25) {
      for (const e of bots.tick(1 / 60)) g.handle(e);
      g.update(1 / 60);
      t++;
    }
    expect(g.phase).toBe('victory');
    expect(g.lastResult!.top.length).toBeGreaterThan(0);
  }, 60000);
});
