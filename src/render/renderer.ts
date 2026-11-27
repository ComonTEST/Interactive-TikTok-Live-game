import { CONFIG, PLINKO_SLOTS, type SlotKind } from '../core/config';
import type { Game } from '../core/game';
import { LAST_ROW_Y, PG, PLINKO_H, SLOT_TOP, halfWidth } from '../core/plinko';
import { TEAM_NAMES, type FeedItem, type Team } from '../core/types';
import { AvatarCache } from './avatars';
import { drawIcon, type IconName } from './icons';
import { CELL_RGB, PAL, TEAM_COLORS, TEAM_DARK, TEAM_LIGHT, font } from './palette';

// ---------- Раскладка 1080×1920 ----------
export const W = 1080;
export const H = 1920;
export const L = {
  safeTop: 100, // зона ника стримера в TikTok — только фон
  headerY: 108,
  cardsY: 168,
  cardH: 128,
  ctaY: 316,
  cell: 17,
  arenaX: 115,
  arenaY: 356,
  feedY: 1220,
  feedLine: 38,
  plinkoScale: 0.9,
  plinkoY: 1340,
  chatZone: 1700, // ниже — пусто, там лента комментариев TikTok
};
const ARENA_PX = CONFIG.gridSize * L.cell;
const PLX = (W - PG.W * L.plinkoScale) / 2;

const SLOT_STYLE: Record<SlotKind, { bg: string; fg: string; label?: string; icon?: IconName }> = {
  x1: { bg: '#3a2a4a', fg: '#ffffff', label: 'x1' },
  x2: { bg: '#2f7a2a', fg: '#ffffff', label: 'x2' },
  x3: { bg: '#2d6fb0', fg: '#ffffff', label: 'x3' },
  x5: { bg: '#b0407a', fg: '#ffffff', label: 'x5' },
  speed: { bg: '#e05a1c', fg: '#fff3a0', icon: 'bolt' },
  heal: { bg: '#2c9c9c', fg: '#ffffff', icon: 'plus' },
  shield: { bg: '#e8e8f0', fg: '#3a6fd0', icon: 'shield' },
  bomb: { bg: '#c0281e', fg: '#ffd23f', icon: 'bomb' },
};

export interface RenderInfo {
  fps: number;
  paused: boolean;
  demo: boolean;
  demoIntensity: number;
  bridge: 'off' | 'connecting' | 'online' | 'offline';
  bridgeInfo: string;
  showHelp: boolean;
  eventsPerSec: number;
}

export class Renderer {
  readonly ctx: CanvasRenderingContext2D;
  readonly avatars = new AvatarCache();
  private cellCanvas = document.createElement('canvas');
  private cellCtx: CanvasRenderingContext2D;
  private cellImg: ImageData;
  private gridCanvas = document.createElement('canvas');
  private bgCanvas = document.createElement('canvas');
  private banner: { item: FeedItem; t: number } | null = null;
  private lastBigId = 0;
  private time = 0;
  private dt = 1 / 60;

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    const N = CONFIG.gridSize;
    this.cellCanvas.width = this.cellCanvas.height = N;
    this.cellCtx = this.cellCanvas.getContext('2d')!;
    this.cellImg = this.cellCtx.createImageData(N, N);
    this.buildGrid();
    this.buildBackground();
  }

  private buildGrid() {
    const c = this.gridCanvas;
    c.width = c.height = ARENA_PX;
    const g = c.getContext('2d')!;
    g.fillStyle = PAL.grid;
    for (let i = 0; i <= CONFIG.gridSize; i++) {
      g.fillRect(i * L.cell - 1, 0, 2, ARENA_PX);
      g.fillRect(0, i * L.cell - 1, ARENA_PX, 2);
    }
  }

  private buildBackground() {
    const c = this.bgCanvas;
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = PAL.bg;
    g.fillRect(0, 0, W, H);
    // лёгкая пиксельная «сетка» фона
    g.fillStyle = PAL.bg2;
    for (let y = 0; y < H; y += 24) for (let x = (y / 24) % 2 ? 12 : 0; x < W; x += 24) g.fillRect(x, y, 4, 4);
    // рамка арены
    this.frame(g, L.arenaX, L.arenaY, ARENA_PX, ARENA_PX);
    // панель Plinko
    const s = L.plinkoScale;
    const hw = halfWidth(LAST_ROW_Y) * s;
    const px = W / 2 - hw - 14, pw = hw * 2 + 28;
    g.fillStyle = PAL.frameDark;
    g.fillRect(px - 6, L.plinkoY - 6, pw + 12, PLINKO_H * s + 12);
    g.fillStyle = PAL.frame;
    g.fillRect(px - 4, L.plinkoY - 4, pw + 8, PLINKO_H * s + 8);
    g.fillStyle = PAL.plinkoBg;
    g.fillRect(px, L.plinkoY, pw, PLINKO_H * s);
  }

  private frame(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    g.fillStyle = PAL.frameDark;
    g.fillRect(x - 10, y - 10, w + 20, h + 20);
    g.fillStyle = PAL.frame;
    g.fillRect(x - 6, y - 6, w + 12, h + 12);
    g.fillStyle = PAL.frameDark;
    g.fillRect(x - 2, y - 2, w + 4, h + 4);
  }

  // ---------- Текст ----------
  text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', shadow = true) {
    const c = this.ctx;
    c.font = font(size);
    c.textAlign = align;
    c.textBaseline = 'top';
    const o = Math.max(2, Math.round(size / 8));
    if (shadow) { c.fillStyle = '#000'; c.fillText(s, Math.round(x + o), Math.round(y + o)); }
    c.fillStyle = color;
    c.fillText(s, Math.round(x), Math.round(y));
  }

  private trunc(s: string, n: number) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // ---------- Кадр ----------
  render(game: Game, info: RenderInfo, dt: number) {
    this.time += dt;
    this.dt = dt;
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.drawImage(this.bgCanvas, 0, 0);
    this.drawHeader(game);
    this.drawArena(game);
    this.drawFeed(game);
    this.drawPlinko(game);
    this.drawOverlays(game);
    if (info.showHelp) this.drawHelp(game, info);
    else if (info.bridge === 'offline' && !info.demo) {
      // незаметный индикатор для оператора в «чат-зоне»
      c.fillStyle = '#ff3b3b';
      c.fillRect(W - 22, H - 22, 12, 12);
    }
    if (info.paused) {
      c.fillStyle = 'rgba(0,0,0,0.5)';
      c.fillRect(0, 0, W, H);
      this.text('ПАУЗА', W / 2, H / 2 - 24, 48, '#fff', 'center');
    }
  }

  // ---------- Верх: табло ----------
  private drawHeader(game: Game) {
    this.text('PIXEL WARS', W / 2, 44, 24, '#4a3260', 'center', false);
    const phaseLabel = game.phase === 'lobby' ? 'НАБОР КОМАНД' : game.phase === 'battle' ? 'БИТВА' : 'ПОБЕДА';
    this.text(`РАУНД ${game.round}`, 45, L.headerY + 14, 24, PAL.text);
    this.text(phaseLabel, W / 2, L.headerY + 14, 24, game.phase === 'battle' ? '#ff6b5a' : PAL.gold, 'center');
    const t = game.phase === 'battle' ? game.phaseT : 0;
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(Math.floor(t % 60)).padStart(2, '0');
    this.text(`${mm}:${ss}`, W - 45, L.headerY + 14, 24, PAL.text, 'right');

    const total = CONFIG.gridSize * CONFIG.gridSize;
    const sizes = game.teamSizes();
    const cw = 237, gap = 14, x0 = (W - (cw * 4 + gap * 3)) / 2;
    for (let i = 0; i < 4; i++) {
      const b = game.arena.bases[i];
      const x = x0 + i * (cw + gap), y = L.cardsY;
      const c = this.ctx;
      c.fillStyle = PAL.frameDark;
      c.fillRect(x, y, cw, L.cardH);
      c.fillStyle = b.alive ? TEAM_COLORS[i] : '#555';
      c.fillRect(x, y, cw, 4);
      c.fillRect(x, y + L.cardH - 4, cw, 4);
      c.fillRect(x, y, 4, L.cardH);
      c.fillRect(x + cw - 4, y, 4, L.cardH);
      // номер команды
      c.fillStyle = b.alive ? TEAM_COLORS[i] : '#555';
      c.fillRect(x + 12, y + 12, 44, 44);
      this.text(String(i + 1), x + 34, y + 18, 32, i === 1 ? '#222' : '#fff', 'center', i !== 1);
      // процент территории
      const pct = Math.round((game.arena.counts[i] / total) * 100);
      this.text(b.alive ? `${pct}%` : 'ВЫБЫЛИ', x + 68, y + (b.alive ? 18 : 24), b.alive ? 32 : 16, b.alive ? '#fff' : '#999');
      // игроки и победы
      drawIcon(c, 'person', PAL.textDim, x + 14, y + 68, 2);
      this.text(String(sizes[i]), x + 34, y + 68, 16, PAL.textDim);
      drawIcon(c, 'trophy', PAL.gold, x + 128, y + 68, 2);
      this.text(String(game.wins[i]), x + 148, y + 68, 16, PAL.gold);
      // HP
      const hpw = cw - 28;
      const hp = Math.max(0, b.hp) / CONFIG.baseMaxHp;
      c.fillStyle = '#000';
      c.fillRect(x + 14, y + 94, hpw, 12);
      c.fillStyle = hp > 0.5 ? PAL.hpGood : hp > 0.25 ? PAL.hpMid : PAL.hpLow;
      c.fillRect(x + 14, y + 94, Math.round(hpw * hp), 12);
      if (b.shieldT > 0) { c.fillStyle = PAL.shield; c.fillRect(x + 14, y + 92, Math.round(hpw * Math.min(1, b.shieldT / 15)), 2); }
      // полоска лайков
      c.fillStyle = '#000';
      c.fillRect(x + 14, y + 110, hpw, 6);
      c.fillStyle = PAL.like;
      c.fillRect(x + 14, y + 110, Math.round((hpw * game.likeBar[i]) / CONFIG.likesPerHeal), 6);
    }

    // строка-призыв
    let cta = 'Пиши 1, 2, 3 или 4 — вступай в команду!';
    if (game.phase === 'battle') {
      const m = game.mvp();
      const cycle = Math.floor(this.time / 6) % 3;
      if (cycle === 1 && m) cta = `MVP раунда: ${this.trunc(m.nick, 14)} (${m.cells})`;
      else if (cycle === 2) cta = 'Комментарий = шарик в Plinko';
    }
    this.text(cta, W / 2, L.ctaY, 16, PAL.textDim, 'center');
  }

  // ---------- Арена ----------
  private drawArena(game: Game) {
    const a = game.arena;
    const c = this.ctx;
    if (a.dirty) {
      const d = this.cellImg.data;
      for (let i = 0; i < a.cells.length; i++) {
        const v = a.cells[i];
        const rgb = CELL_RGB[v < 0 ? 4 : v];
        const o = i * 4;
        d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
      }
      this.cellCtx.putImageData(this.cellImg, 0, 0);
      a.dirty = false;
    }
    c.drawImage(this.cellCanvas, L.arenaX, L.arenaY, ARENA_PX, ARENA_PX);
    c.drawImage(this.gridCanvas, L.arenaX, L.arenaY);

    // бомба: вспышка
    if (a.lastBomb) {
      const bm = a.lastBomb;
      const k = bm.t / 0.6;
      c.globalAlpha = 1 - k;
      c.fillStyle = '#fff';
      const r = (bm.r + 1) * L.cell * (0.5 + k);
      const cx = L.arenaX + (bm.x + 0.5) * L.cell, cy = L.arenaY + (bm.y + 0.5) * L.cell;
      c.fillRect(cx - r, cy - 3, r * 2, 6);
      c.fillRect(cx - 3, cy - r, 6, r * 2);
      c.strokeStyle = '#fff';
      c.lineWidth = 4;
      c.strokeRect(cx - r * 0.7, cy - r * 0.7, r * 1.4, r * 1.4);
      c.globalAlpha = 1;
    }

    // снаряды: тёмная обводка, затем цвет (пакетно по фракциям)
    const n = a.projCount, cs = L.cell;
    c.fillStyle = '#1a0d24';
    for (let k = 0; k < n; k++) c.fillRect(L.arenaX + a.px[k] * cs - 5, L.arenaY + a.py[k] * cs - 5, 10, 10);
    for (let t = 0; t < 4; t++) {
      c.fillStyle = TEAM_LIGHT[t];
      for (let k = 0; k < n; k++) if (a.pteam[k] === t) c.fillRect(L.arenaX + a.px[k] * cs - 3, L.arenaY + a.py[k] * cs - 3, 6, 6);
    }

    for (const b of a.bases) this.drawBase(game, b.team);
  }

  private drawBase(game: Game, t: Team) {
    const b = game.arena.bases[t];
    const c = this.ctx, cs = L.cell;
    const cx = L.arenaX + (b.cx + 0.5) * cs, cy = L.arenaY + (b.cy + 0.5) * cs;
    const top = b.cy < CONFIG.gridSize / 2;
    if (!b.alive) {
      drawIcon(c, 'skull', 'rgba(40,20,50,0.8)', cx - 21, cy - 21, 6);
      return;
    }
    // кольцо
    const R = cs * 3.2;
    c.strokeStyle = b.hitFlash > 0 ? '#ffffff' : 'rgba(170, 240, 255, 0.85)';
    c.lineWidth = 3;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    if (b.shieldT > 0) {
      const pulse = 0.55 + 0.45 * Math.sin(this.time * 8);
      c.strokeStyle = `rgba(143, 243, 255, ${pulse})`;
      c.lineWidth = 8;
      c.beginPath(); c.arc(cx, cy, R + 8, 0, Math.PI * 2); c.stroke();
    }
    // ствол
    const len = cs * 2.6;
    c.strokeStyle = '#1a0d24';
    c.lineWidth = 14;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(b.angle) * len, cy + Math.sin(b.angle) * len); c.stroke();
    c.strokeStyle = TEAM_DARK[t];
    c.lineWidth = 8;
    c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + Math.cos(b.angle) * (len - 2), cy + Math.sin(b.angle) * (len - 2)); c.stroke();
    // корпус 3×3
    const s = cs * 3;
    c.fillStyle = '#1a0d24';
    c.fillRect(cx - s / 2 - 3, cy - s / 2 - 3, s + 6, s + 6);
    c.fillStyle = b.hitFlash > 0 ? '#ffffff' : TEAM_DARK[t];
    c.fillRect(cx - s / 2, cy - s / 2, s, s);
    this.text(String(t + 1), cx + 1, cy - 11, 24, '#fff', 'center');
    // HP
    const hy = top ? cy + R + 14 : cy - R - 34;
    drawIcon(c, 'heart', '#1a0d24', cx - 50, hy + 1, 3);
    this.text(String(Math.max(0, b.hp)), cx - 22, hy, 20, '#fff');
    if (b.speedT > 0) drawIcon(c, 'bolt', PAL.gold, cx + 44, hy, 3);
  }

  // ---------- Лента событий ----------
  private drawFeed(game: Game) {
    const feed = game.feed;
    const last = feed[feed.length - 1];
    if (last && last.big && last.id > this.lastBigId) {
      this.lastBigId = last.id;
      this.banner = { item: last, t: 0 };
    }
    const show: FeedItem[] = [];
    for (let i = feed.length - 1; i >= 0 && show.length < 3; i--) {
      if (game.time - feed[i].t < 8) show.unshift(feed[i]);
    }
    const c = this.ctx;
    show.forEach((f, i) => {
      const y = L.feedY + i * L.feedLine;
      const age = game.time - f.t;
      c.globalAlpha = age > 7 ? Math.max(0, 8 - age) : 1;
      let x = 60;
      if (f.big) {
        c.fillStyle = 'rgba(255, 210, 63, 0.18)';
        c.fillRect(40, y - 4, W - 80, L.feedLine - 2);
      }
      if (f.nick !== undefined) {
        this.avatar(f.avatar, f.nick, f.team, x + 14, y + 14, 15);
        x += 40;
        this.text(this.trunc(f.nick, 14), x, y + 6, 16, f.team >= 0 ? TEAM_COLORS[f.team] : '#fff');
        x += c.measureText(this.trunc(f.nick, 14)).width + 16;
      } else if (f.team >= 0) {
        c.fillStyle = TEAM_COLORS[f.team];
        c.fillRect(x, y + 4, 24, 24);
        x += 40;
      }
      this.text(this.trunc(f.text, 44 - Math.floor((x - 60) / 16)), x, y + 6, 16, f.big ? PAL.gold : '#fff');
      c.globalAlpha = 1;
    });
  }

  private avatar(url: string | undefined, nick: string, team: number, cx: number, cy: number, r: number, golden = false) {
    const c = this.ctx;
    const col = golden ? PAL.gold : team >= 0 ? TEAM_COLORS[team] : '#fff';
    c.fillStyle = col;
    c.beginPath(); c.arc(cx, cy, r + 3, 0, Math.PI * 2); c.fill();
    const img = this.avatars.get(url);
    if (img) {
      c.drawImage(img, Math.round(cx - r), Math.round(cy - r), r * 2, r * 2);
    } else {
      c.fillStyle = team >= 0 ? TEAM_DARK[team] : '#333';
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      const ch = (nick || '?').trim().charAt(0).toUpperCase() || '?';
      const fs = r >= 14 ? 16 : 8;
      this.text(ch, cx + 1, cy - fs / 2, fs, '#fff', 'center', false);
    }
  }

  // ---------- Plinko ----------
  private drawPlinko(game: Game) {
    const p = game.plinko;
    const c = this.ctx;
    const s = L.plinkoScale;
    const X = (x: number) => PLX + x * s;
    const Y = (y: number) => L.plinkoY + y * s;
    // стенки пирамиды
    c.strokeStyle = PAL.peg;
    c.lineWidth = 4;
    c.beginPath();
    const yA = PG.y0 - PG.dy;
    c.moveTo(X(PG.cx - halfWidth(yA)), Y(4));
    c.lineTo(X(PG.cx - halfWidth(yA)), Y(yA));
    c.lineTo(X(PG.cx - halfWidth(LAST_ROW_Y)), Y(LAST_ROW_Y));
    c.lineTo(X(PG.cx - halfWidth(LAST_ROW_Y)), Y(SLOT_TOP));
    c.moveTo(X(PG.cx + halfWidth(yA)), Y(4));
    c.lineTo(X(PG.cx + halfWidth(yA)), Y(yA));
    c.lineTo(X(PG.cx + halfWidth(LAST_ROW_Y)), Y(LAST_ROW_Y));
    c.lineTo(X(PG.cx + halfWidth(LAST_ROW_Y)), Y(SLOT_TOP));
    c.stroke();
    // штырьки
    const ps = 10;
    for (const peg of p.pegs) {
      c.fillStyle = peg.flash > 0 ? PAL.pegFlash : PAL.peg;
      c.fillRect(Math.round(X(peg.x) - ps / 2), Math.round(Y(peg.y) - ps / 2), ps, ps);
    }
    // ячейки
    const b = p.bounds;
    for (let i = 0; i < PLINKO_SLOTS.length; i++) {
      const st = SLOT_STYLE[PLINKO_SLOTS[i]];
      const x0 = X(b[i]) + 3, x1 = X(b[i + 1]) - 3;
      const y0 = Y(SLOT_TOP), h = PG.slotH * s;
      const fl = p.slotFlash[i];
      c.fillStyle = fl > 0 ? TEAM_LIGHT[p.slotFlashTeam[i]] : st.bg;
      c.fillRect(Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(h));
      const mx = (x0 + x1) / 2;
      if (st.icon) drawIcon(c, st.icon, fl > 0 ? '#000' : st.fg, mx - 14, y0 + h / 2 - 14, 4);
      else this.text(st.label!, mx + 1, y0 + h / 2 - 8, 16, fl > 0 ? '#000' : st.fg, 'center', fl <= 0);
    }
    // шарики
    const r = Math.round(PG.ballR * s);
    for (const ball of p.balls) {
      const pl = ball.owner >= 0 ? game.byIdx[ball.owner] : undefined;
      c.globalAlpha = ball.landed ? Math.max(0, 1 - ball.landedT / 0.45) : 1;
      this.avatar(pl?.avatar, pl?.nick ?? '?', ball.team, X(ball.x), Y(ball.y), r, ball.golden);
      c.globalAlpha = 1;
    }
    if (p.queue.length > 0) this.text(`+${p.queue.length}`, X(PG.W) - 10, Y(6), 16, PAL.textDim, 'right');
  }

  // ---------- Оверлеи фаз ----------
  private drawOverlays(game: Game) {
    const c = this.ctx;
    const ax = L.arenaX, ay = L.arenaY, cx = ax + ARENA_PX / 2;
    if (game.phase === 'lobby') {
      c.fillStyle = 'rgba(20, 8, 30, 0.72)';
      c.fillRect(ax, ay + ARENA_PX / 2 - 200, ARENA_PX, 400);
      this.text('НОВЫЙ РАУНД', cx, ay + ARENA_PX / 2 - 170, 40, PAL.gold, 'center');
      const left = Math.max(0, Math.ceil(CONFIG.lobbyDuration - game.phaseT));
      this.text(String(left), cx, ay + ARENA_PX / 2 - 100, 72, '#fff', 'center');
      this.text('Пиши в чат номер команды:', cx, ay + ARENA_PX / 2 + 10, 20, '#fff', 'center');
      for (let i = 0; i < 4; i++) {
        const bx = cx - 2 * 110 + i * 110 + 10;
        c.fillStyle = TEAM_COLORS[i];
        c.fillRect(bx, ay + ARENA_PX / 2 + 60, 90, 90);
        this.text(String(i + 1), bx + 47, ay + ARENA_PX / 2 + 81, 48, i === 1 ? '#222' : '#fff', 'center', i !== 1);
      }
    } else if (game.phase === 'victory' && game.lastResult) {
      const r = game.lastResult;
      c.fillStyle = 'rgba(20, 8, 30, 0.82)';
      c.fillRect(ax, ay + 140, ARENA_PX, ARENA_PX - 280);
      const y0 = ay + 180;
      this.text('ПОБЕДА', cx, y0, 56, PAL.gold, 'center');
      this.text(TEAM_NAMES[r.winner].toUpperCase(), cx, y0 + 90, 48, TEAM_COLORS[r.winner], 'center');
      const mm = Math.floor(r.duration / 60), ss = Math.floor(r.duration % 60);
      this.text(`Раунд ${r.round} · ${mm}:${String(ss).padStart(2, '0')}`, cx, y0 + 170, 16, PAL.textDim, 'center');
      this.text('ЛУЧШИЕ ИГРОКИ', cx, y0 + 220, 20, '#fff', 'center');
      r.top.forEach((p, i) => {
        const y = y0 + 270 + i * 70;
        this.text(`${i + 1}`, ax + 120, y + 12, 24, i === 0 ? PAL.gold : '#fff');
        this.avatar(p.avatar, p.nick, p.team, ax + 200, y + 22, 24);
        this.text(this.trunc(p.nick, 16), ax + 250, y + 12, 20, TEAM_COLORS[p.team]);
        this.text(String(p.cells), ax + ARENA_PX - 100, y + 12, 20, '#fff', 'right');
      });
      const left = Math.max(0, Math.ceil(CONFIG.victoryDuration - game.phaseT));
      this.text(`Следующий раунд через ${left}`, cx, ay + ARENA_PX - 190, 16, PAL.textDim, 'center');
    }

    // баннер крупного события
    if (this.banner) {
      this.banner.t += this.dt;
      const bt = this.banner.t;
      if (bt > 2.8 || game.phase === 'victory') this.banner = null;
      else {
        const f = this.banner.item;
        const k = Math.min(1, bt * 6) * Math.min(1, (2.8 - bt) * 4);
        c.globalAlpha = k;
        const y = ay + ARENA_PX / 2 - 55;
        c.fillStyle = 'rgba(0,0,0,0.78)';
        c.fillRect(ax + 40, y, ARENA_PX - 80, f.nick ? 110 : 70);
        c.fillStyle = f.team >= 0 ? TEAM_COLORS[f.team] : PAL.gold;
        c.fillRect(ax + 40, y, ARENA_PX - 80, 6);
        if (f.nick) {
          this.avatar(f.avatar, f.nick, f.team, ax + 90, y + 55, 24);
          this.text(this.trunc(f.nick, 18), ax + 130, y + 24, 20, f.team >= 0 ? TEAM_COLORS[f.team] : '#fff');
          this.text(this.trunc(f.text, 32), ax + 130, y + 62, 16, PAL.gold);
        } else {
          this.text(this.trunc(f.text, 34), cx, y + 26, 20, PAL.gold, 'center');
        }
        c.globalAlpha = 1;
      }
    }
  }

  // ---------- Подсказка оператора ----------
  private drawHelp(game: Game, info: RenderInfo) {
    const c = this.ctx;
    c.fillStyle = 'rgba(0,0,0,0.85)';
    c.fillRect(30, 380, W - 60, 880);
    const lines = [
      `FPS ${info.fps.toFixed(0)}  снарядов ${game.arena.projCount}  шариков ${game.plinko.balls.length}+${game.plinko.queue.length}`,
      `событий/с ${info.eventsPerSec.toFixed(1)}  игроков ${game.players.size}`,
      `Мост: ${info.bridge} ${info.bridgeInfo}`,
      `Demo: ${info.demo ? 'ВКЛ' : 'выкл'}  интенсивность ${info.demoIntensity}`,
      '',
      'H — скрыть/показать эту панель',
      'ПРОБЕЛ — пауза',
      'R — перезапустить раунд',
      'N — следующая фаза (лобби → бой)',
      'D — Demo вкл/выкл',
      '+ / - — интенсивность Demo',
      'W дважды — сбросить счёт побед',
      'F — полный экран',
      '',
      'Тест: C — коммент, L — 100 лайков,',
      'S — подписка, 1..7 — подарки',
    ];
    lines.forEach((s, i) => this.text(s, 60, 410 + i * 50, 16, i < 4 ? PAL.gold : '#fff'));
  }
}
