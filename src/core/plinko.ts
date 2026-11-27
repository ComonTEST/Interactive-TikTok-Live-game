import { CONFIG, GOLDEN_SLOTS, PLINKO_SLOTS } from './config';
import type { Rng, Team } from './types';

/** Геометрия Plinko в локальных координатах (ширина W, высота H). */
export const PG = {
  W: 1000,
  cx: 500,
  y0: 62, // первый ряд штырьков
  dx: 68,
  dy: 37,
  pegR: 6,
  ballR: 14,
  spawnY: 18,
  slotH: 46,
};
const K = (0.5 * PG.dx) / PG.dy; // наклон стенок пирамиды
const ROWS = CONFIG.plinkoRows;
export const LAST_ROW_Y = PG.y0 + (ROWS - 1) * PG.dy;
export const SLOT_TOP = LAST_ROW_Y + 20;
export const PLINKO_H = SLOT_TOP + PG.slotH + 4;

export interface Peg { x: number; y: number; flash: number }

export interface Ball {
  x: number; y: number; vx: number; vy: number;
  team: Team;
  owner: number; // индекс игрока
  golden: boolean;
  targetSlot: number;
  age: number;
  landed: boolean;
  slot: number;
  landedT: number;
}

export interface BallRequest { team: Team; owner: number; golden: boolean }

/** Полуширина треугольника на высоте y (от центра до стенки). */
export function halfWidth(y: number): number {
  const yy = Math.min(Math.max(y, PG.y0 - PG.dy), LAST_ROW_Y);
  return 0.5 * PG.dx * ((yy - PG.y0) / PG.dy + 2) + 0.9 * PG.dx;
}
function wallSlope(y: number): number {
  return y > PG.y0 - PG.dy && y < LAST_ROW_Y ? K : 0;
}

export function slotBounds(): number[] {
  // границы ячеек: стенка, штырьки последнего ряда, стенка
  const hw = halfWidth(LAST_ROW_Y);
  const n = ROWS + 2; // штырьков в последнем ряду
  const xs = [PG.cx - hw];
  for (let i = 0; i < n; i++) xs.push(PG.cx + (i - (n - 1) / 2) * PG.dx);
  xs.push(PG.cx + hw);
  return xs; // длина = слотов + 1
}

export class Plinko {
  readonly pegs: Peg[] = [];
  readonly balls: Ball[] = [];
  readonly queue: BallRequest[] = [];
  readonly bounds = slotBounds();
  readonly slotFlash = new Float32Array(PLINKO_SLOTS.length);
  readonly slotFlashTeam = new Int8Array(PLINKO_SLOTS.length);
  private spawnCd = 0;
  onLand: (ball: Ball, slot: number) => void = () => {};

  constructor(private rng: Rng) {
    for (let r = 0; r < ROWS; r++) {
      const n = r + 3;
      const y = PG.y0 + r * PG.dy;
      for (let i = 0; i < n; i++) this.pegs.push({ x: PG.cx + (i - (n - 1) / 2) * PG.dx, y, flash: 0 });
    }
    if (this.bounds.length - 1 !== PLINKO_SLOTS.length) throw new Error('slot count mismatch');
  }

  enqueue(req: BallRequest): boolean {
    if (this.queue.length >= CONFIG.plinkoQueueCap) return false;
    // золотые шарики — вне очереди
    if (req.golden) this.queue.unshift(req); else this.queue.push(req);
    return true;
  }

  clear() { this.balls.length = 0; this.queue.length = 0; }

  slotAt(x: number): number {
    const b = this.bounds;
    for (let i = 0; i < b.length - 1; i++) if (x < b[i + 1]) return i;
    return b.length - 2;
  }

  private spawn(req: BallRequest, x: number) {
    let target = -1;
    if (req.golden) {
      const opts: number[] = [];
      PLINKO_SLOTS.forEach((s, i) => { if (GOLDEN_SLOTS.includes(s)) opts.push(i); });
      target = opts[Math.floor(this.rng() * opts.length)];
    }
    this.balls.push({
      x, y: PG.spawnY,
      vx: (this.rng() - 0.5) * 60, vy: 120,
      team: req.team, owner: req.owner, golden: req.golden, targetSlot: target,
      age: 0, landed: false, slot: -1, landedT: 0,
    });
  }

  update(dt: number) {
    this.spawnCd -= dt;
    const active = this.balls.reduce((n, b) => n + (b.landed ? 0 : 1), 0);
    const maxActive = this.queue.length > 40 ? CONFIG.plinkoMaxBalls * 1.5 : CONFIG.plinkoMaxBalls;
    if (this.queue.length && this.spawnCd <= 0 && active < maxActive) {
      // точка появления — случайная в горловине пирамиды; не поверх другого шарика
      const span = halfWidth(PG.y0 - PG.dy) - PG.ballR - 6;
      for (let attempt = 0; attempt < 4; attempt++) {
        const x = PG.cx + (this.rng() * 2 - 1) * span;
        const blocked = this.balls.some((b) => !b.landed && b.y < PG.spawnY + PG.ballR * 2.2 && Math.abs(b.x - x) < PG.ballR * 2.2);
        if (blocked) continue;
        this.spawn(this.queue.shift()!, x);
        this.spawnCd = this.queue.length > 20 ? 0.04 : 0.12;
        break;
      }
    }
    for (const p of this.pegs) if (p.flash > 0) p.flash = Math.max(0, p.flash - dt * 3);
    for (let i = 0; i < this.slotFlash.length; i++) if (this.slotFlash[i] > 0) this.slotFlash[i] = Math.max(0, this.slotFlash[i] - dt * 2);

    const R = PG.ballR, g = CONFIG.plinkoGravity;
    const rr = R + PG.pegR;
    for (let bi = this.balls.length - 1; bi >= 0; bi--) {
      const b = this.balls[bi];
      b.age += dt;
      if (b.landed) {
        b.landedT += dt;
        b.vy += g * dt;
        b.y = Math.min(b.y + b.vy * dt, SLOT_TOP + PG.slotH - R);
        if (b.landedT > 0.45) this.balls.splice(bi, 1);
        continue;
      }
      b.vy += g * dt;
      if (b.targetSlot >= 0 && b.y > PG.y0 - PG.dy) {
        const tx = (this.bounds[b.targetSlot] + this.bounds[b.targetSlot + 1]) / 2;
        const ax = Math.max(-1400, Math.min(1400, (tx - b.x) * 9));
        b.vx += ax * dt;
        b.vx *= 1 - Math.min(1, dt * 2.5);
      }
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 950) { b.vx *= 950 / sp; b.vy *= 950 / sp; }
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // штырьки
      for (const p of this.pegs) {
        const dx = b.x - p.x, dy = b.y - p.y;
        if (dy > rr || dy < -rr || dx > rr || dx < -rr) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d, ny = dy / d;
        b.x = p.x + nx * rr;
        b.y = p.y + ny * rr;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          b.vx -= 1.45 * vn * nx;
          b.vy -= 1.45 * vn * ny;
          // лёгкий случайный толчок — чтобы шарик не застревал на макушке
          b.vx += (this.rng() - 0.5) * 70;
          p.flash = 1;
        }
      }
      // стенки
      const hw = halfWidth(b.y), k = wallSlope(b.y);
      const nlen = Math.sqrt(1 + k * k);
      const fl = (b.x - (PG.cx - hw)) / nlen;
      if (fl < R) {
        const nx = 1 / nlen, ny = k / nlen;
        b.x += (R - fl) * nx; b.y += (R - fl) * ny;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) { b.vx -= 1.4 * vn * nx; b.vy -= 1.4 * vn * ny; }
      }
      const fr = (PG.cx + hw - b.x) / nlen;
      if (fr < R) {
        const nx = -1 / nlen, ny = k / nlen;
        b.x += (R - fr) * nx; b.y += (R - fr) * ny;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) { b.vx -= 1.4 * vn * nx; b.vy -= 1.4 * vn * ny; }
      }
      if (b.y < R) { b.y = R; if (b.vy < 0) b.vy = 0; }

      if (b.y >= SLOT_TOP || b.age > CONFIG.plinkoBallLifetime) this.land(b);
    }

    // столкновения шариков между собой
    const n = this.balls.length, D = R * 2;
    for (let i = 0; i < n; i++) {
      const a = this.balls[i];
      if (a.landed) continue;
      for (let j = i + 1; j < n; j++) {
        const c = this.balls[j];
        if (c.landed) continue;
        const dx = c.x - a.x, dy = c.y - a.y;
        if (dx > D || dx < -D || dy > D || dy < -D) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= D * D || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, push = (D - d) / 2;
        a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
        const rv = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny;
        if (rv < 0) {
          const imp = -0.8 * rv;
          a.vx -= imp * nx; a.vy -= imp * ny; c.vx += imp * nx; c.vy += imp * ny;
        }
      }
    }
  }

  private land(b: Ball) {
    b.landed = true;
    let slot = this.slotAt(b.x);
    if (b.targetSlot >= 0 && !GOLDEN_SLOTS.includes(PLINKO_SLOTS[slot])) slot = b.targetSlot;
    b.slot = slot;
    b.x = Math.max(this.bounds[slot] + PG.ballR, Math.min(this.bounds[slot + 1] - PG.ballR, b.x));
    b.vy = Math.min(b.vy, 300);
    this.slotFlash[slot] = 1;
    this.slotFlashTeam[slot] = b.team;
    this.onLand(b, slot);
  }
}
