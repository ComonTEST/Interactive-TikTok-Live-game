import { CONFIG } from './config';
import type { Rng, Team } from './types';

export interface ShotRun {
  owner: number; // индекс игрока или -1
  n: number;
}

export interface Base {
  team: Team;
  cx: number;
  cy: number;
  hp: number;
  alive: boolean;
  shieldT: number;
  speedT: number;
  angle: number;
  queue: ShotRun[];
  queued: number;
  fireAcc: number;
  autoAcc: number;
  hitFlash: number;
  target: number; // фракция, в сторону которой целится пушка
  retargetT: number;
  sweep: number; // фаза качания ствола
  shieldCd: number; // перезарядка щита из Plinko
  healCd: number; // перезарядка лечения из Plinko
  likeHealCd: number; // перезарядка лечения от лайков
  shieldRun: number; // сколько секунд щит держится без перерыва
  shieldLock: number; // принудительная уязвимость после долгого щита
}

export interface ArenaListener {
  onPaint?(owner: number, team: Team, n: number): void;
  onBaseHit?(owner: number, attacker: Team, victim: Team): void;
  onEliminated?(victim: Team, killer: Team, killerOwner: number): void;
}

const N = CONFIG.gridSize;

export class Arena {
  readonly size = N;
  /** Владелец клетки: -1 нейтральная, 0..3 фракция */
  readonly cells = new Int8Array(N * N);
  /** Клетка базы: -1 или фракция, чья база стоит здесь */
  readonly baseCell = new Int8Array(N * N);
  readonly counts = [0, 0, 0, 0];
  readonly bases: Base[] = [];
  /** Для рендера: список изменившихся клеток; fullDirty — перерисовать всё */
  dirty = true;
  fullDirty = true;
  readonly changed: number[] = [];

  // Снаряды (Structure of Arrays, без аллокаций в цикле)
  readonly maxProj = CONFIG.maxProjectiles;
  readonly px = new Float32Array(this.maxProj);
  readonly py = new Float32Array(this.maxProj);
  readonly vx = new Float32Array(this.maxProj);
  readonly vy = new Float32Array(this.maxProj);
  readonly pteam = new Int8Array(this.maxProj);
  readonly powner = new Int32Array(this.maxProj);
  readonly page = new Float32Array(this.maxProj);
  projCount = 0;

  listener: ArenaListener = {};

  constructor(private rng: Rng) {
    const o = CONFIG.baseOffset;
    const far = N - 1 - o;
    const pos: [number, number][] = [[o, o], [far, o], [o, far], [far, far]];
    for (let t = 0; t < 4; t++) {
      this.bases.push({
        team: t as Team, cx: pos[t][0], cy: pos[t][1], hp: CONFIG.baseMaxHp, alive: true,
        shieldT: 0, speedT: 0, angle: 0, queue: [], queued: 0, fireAcc: 0, autoAcc: 0, hitFlash: 0,
        target: -1, retargetT: 0, sweep: 0, shieldCd: 0, healCd: 0, likeHealCd: 0, shieldRun: 0, shieldLock: 0,
      });
    }
    this.reset();
  }

  idx(x: number, y: number) { return y * N + x; }

  reset() {
    this.cells.fill(-1);
    this.baseCell.fill(-1);
    const s = CONFIG.startTerritory;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let t = -1;
        if (x < s && y < s) t = 0;
        else if (x >= N - s && y < s) t = 1;
        else if (x < s && y >= N - s) t = 2;
        else if (x >= N - s && y >= N - s) t = 3;
        this.cells[this.idx(x, y)] = t;
      }
    }
    for (const b of this.bases) {
      b.hp = CONFIG.baseMaxHp;
      b.alive = true;
      b.shieldT = 0;
      b.speedT = 0;
      b.queue = [];
      b.queued = 0;
      b.fireAcc = 0;
      b.autoAcc = this.rng();
      b.angle = this.rng() * Math.PI * 2;
      b.hitFlash = 0;
      b.target = -1;
      b.retargetT = 0;
      b.shieldCd = 0;
      b.healCd = 0;
      b.likeHealCd = 0;
      b.shieldRun = 0;
      b.shieldLock = 0;
      b.sweep = this.rng() * Math.PI * 2;
      this.markBase(b, true);
    }
    this.projCount = 0;
    this.recount();
    this.dirty = true;
    this.fullDirty = true;
  }

  private markBase(b: Base, on: boolean) {
    const h = CONFIG.baseHalf;
    for (let y = b.cy - h; y <= b.cy + h; y++) {
      for (let x = b.cx - h; x <= b.cx + h; x++) {
        const i = this.idx(x, y);
        this.baseCell[i] = on ? b.team : -1;
        if (on) this.cells[i] = b.team;
      }
    }
  }

  recount() {
    this.counts.fill(0);
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      if (c >= 0) this.counts[c]++;
    }
  }

  private setCell(i: number, t: number) {
    const old = this.cells[i];
    if (old === t) return;
    if (old >= 0) this.counts[old]--;
    if (t >= 0) this.counts[t]++;
    this.cells[i] = t;
    this.dirty = true;
    if (this.changed.length < 4000) this.changed.push(i); else this.fullDirty = true;
  }

  aliveTeams(): Team[] {
    return this.bases.filter((b) => b.alive).map((b) => b.team);
  }

  addShots(team: Team, n: number, owner: number) {
    const b = this.bases[team];
    if (!b.alive || n <= 0) return;
    const room = CONFIG.shotQueueCap - b.queued;
    n = Math.min(n, room);
    if (n <= 0) return;
    const last = b.queue[b.queue.length - 1];
    if (last && last.owner === owner) last.n += n;
    else b.queue.push({ owner, n });
    b.queued += n;
  }

  /** Можно ли сейчас включить щит (не в периоде принудительной уязвимости). */
  canShield(team: Team) { return this.bases[team].alive && this.bases[team].shieldLock <= 0; }

  heal(team: Team, hp: number): number {
    const b = this.bases[team];
    if (!b.alive) return 0;
    const before = b.hp;
    b.hp = Math.min(CONFIG.baseMaxHp, b.hp + hp);
    return b.hp - before;
  }

  /** Бомба: перекрашивает круг на границе с врагом. Возвращает число клеток. */
  bomb(team: Team, radius: number, owner: number): number {
    const b = this.bases[team];
    if (!b.alive) return 0;
    const enemy: number[] = [];
    const neutral: number[] = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = this.idx(x, y);
        const c = this.cells[i];
        if (c === team || this.baseCell[i] >= 0) continue;
        const adj =
          (x > 0 && this.cells[i - 1] === team) || (x < N - 1 && this.cells[i + 1] === team) ||
          (y > 0 && this.cells[i - N] === team) || (y < N - 1 && this.cells[i + N] === team);
        if (!adj) continue;
        (c >= 0 ? enemy : neutral).push(i);
      }
    }
    const pool = enemy.length ? enemy : neutral;
    if (!pool.length) return 0;
    const center = pool[Math.floor(this.rng() * pool.length)];
    const cx = center % N;
    const cy = (center / N) | 0;
    let painted = 0;
    const r2 = radius * radius + radius; // чуть «круглее»
    for (let y = Math.max(0, cy - radius); y <= Math.min(N - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(N - 1, cx + radius); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const i = this.idx(x, y);
        if (this.cells[i] === team || this.baseCell[i] >= 0) continue;
        this.setCell(i, team);
        painted++;
      }
    }
    if (painted) this.listener.onPaint?.(owner, team, painted);
    this.lastBomb = { x: cx, y: cy, r: radius, team, t: 0 };
    return painted;
  }
  lastBomb: { x: number; y: number; r: number; team: Team; t: number } | null = null;

  eliminate(victim: Team, killer: Team, killerOwner: number) {
    const b = this.bases[victim];
    if (!b.alive) return;
    b.alive = false;
    b.hp = 0;
    b.queue = [];
    b.queued = 0;
    b.shieldT = 0;
    b.speedT = 0;
    this.markBase(b, false);
    for (let i = 0; i < this.cells.length; i++) if (this.cells[i] === victim) this.setCell(i, -1);
    // снаряды выбывшей фракции удаляются в purgeDead() (нельзя трогать массив посреди цикла)
    this.needPurge = true;
    this.listener.onEliminated?.(victim, killer, killerOwner);
  }

  revive(team: Team, hp: number) {
    const b = this.bases[team];
    if (b.alive) return;
    b.alive = true;
    b.hp = hp;
    b.fireAcc = 0;
    // возвращаем базу и площадку 7×7 вокруг неё (кроме чужих баз)
    const r = 3;
    for (let y = b.cy - r; y <= b.cy + r; y++) {
      for (let x = b.cx - r; x <= b.cx + r; x++) {
        if (x < 0 || y < 0 || x >= N || y >= N) continue;
        const i = this.idx(x, y);
        if (this.baseCell[i] >= 0) continue;
        this.setCell(i, team);
      }
    }
    this.markBase(b, true);
    this.recount();
    this.dirty = true;
    this.fullDirty = true;
  }

  needPurge = false;
  purgeDead() {
    this.needPurge = false;
    for (let k = this.projCount - 1; k >= 0; k--) if (!this.bases[this.pteam[k]].alive) this.removeProj(k);
  }

  private removeProj(k: number) {
    const last = --this.projCount;
    if (k !== last) {
      this.px[k] = this.px[last]; this.py[k] = this.py[last];
      this.vx[k] = this.vx[last]; this.vy[k] = this.vy[last];
      this.pteam[k] = this.pteam[last]; this.powner[k] = this.powner[last];
      this.page[k] = this.page[last];
    }
  }

  private spawn(b: Base, owner: number) {
    if (this.projCount >= this.maxProj) return false;
    const k = this.projCount++;
    const sp = CONFIG.projectileSpeed * (b.speedT > 0 ? CONFIG.speedBoostMul : 1);
    const a = b.angle + (this.rng() - 0.5) * 0.08;
    this.px[k] = b.cx + 0.5;
    this.py[k] = b.cy + 0.5;
    this.vx[k] = Math.cos(a) * sp;
    this.vy[k] = Math.sin(a) * sp;
    this.pteam[k] = b.team;
    this.powner[k] = owner;
    this.page[k] = 0;
    return true;
  }

  /** Пушка качается в секторе в сторону самого слабого живого соседа. */
  private aim(b: Base, dt: number) {
    b.retargetT -= dt;
    if (b.retargetT <= 0 || b.target < 0 || !this.bases[b.target].alive) {
      b.retargetT = CONFIG.retargetInterval;
      let best = -1;
      for (const o of this.bases) {
        if (o === b || !o.alive) continue;
        // гистерезис: текущую цель меняем, только если новая заметно слабее
        const score = this.counts[o.team] + o.hp * 4 - (o.team === b.target ? 60 : 0);
        if (best < 0 || score < this.counts[best] + this.bases[best].hp * 4 - (best === b.target ? 60 : 0)) best = o.team;
      }
      b.target = best;
    }
    b.sweep += CONFIG.cannonTurnSpeed * dt;
    let center = Math.atan2(N / 2 - b.cy, N / 2 - b.cx);
    if (b.target >= 0) {
      const t = this.bases[b.target];
      center = Math.atan2(t.cy - b.cy, t.cx - b.cx);
    }
    // добивание: если у цели мало клеток — сектор сужается, огонь прицельный
    let arc: number = CONFIG.cannonArc;
    if (b.target >= 0 && this.counts[b.target] < 80) arc = 0.12;
    const desired = center + Math.sin(b.sweep) * arc;
    // плавный поворот к желаемому углу
    let d = desired - b.angle;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    b.angle += Math.max(-4 * dt, Math.min(4 * dt, d));
  }

  shotPower(team: Team) {
    // относительно средней территории живых команд: в начале раунда у всех 1.0
    let sum = 0, n = 0;
    for (const b of this.bases) if (b.alive) { sum += this.counts[b.team]; n++; }
    const mean = n ? sum / n : 1;
    const p = Math.pow(this.counts[team] / Math.max(1, mean), CONFIG.shotPowerPow);
    return Math.max(CONFIG.shotPowerMin, Math.min(CONFIG.shotPowerMax, p));
  }

  autoRate(team: Team) {
    const share = this.counts[team] / 625;
    return Math.min(CONFIG.autoFireCap, CONFIG.autoFireBase + CONFIG.autoFireAt625 * Math.pow(share, CONFIG.autoFirePow));
  }

  /** firing=false в лобби: пушки крутятся, но не стреляют. */
  update(dt: number, firing: boolean) {
    for (const b of this.bases) {
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);
      if (!b.alive) continue;
      this.aim(b, dt);
      if (!firing) continue;
      if (b.shieldT > 0) {
        b.shieldT = Math.max(0, b.shieldT - dt);
        b.shieldRun += dt;
        if (b.shieldRun >= CONFIG.shieldMaxRun) {
          // щит не может держаться вечно — база становится уязвимой
          b.shieldT = 0;
          b.shieldLock = CONFIG.shieldLockSec;
        }
      } else {
        b.shieldRun = 0;
        if (b.shieldCd > 0) b.shieldCd = Math.max(0, b.shieldCd - dt);
        if (b.shieldLock > 0) b.shieldLock = Math.max(0, b.shieldLock - dt);
      }
      if (b.healCd > 0) b.healCd = Math.max(0, b.healCd - dt);
      if (b.likeHealCd > 0) b.likeHealCd = Math.max(0, b.likeHealCd - dt);
      if (b.speedT > 0) b.speedT = Math.max(0, b.speedT - dt);
      // авто-огонь идёт отдельным каналом — не занимает очередь выстрелов зрителей
      b.autoAcc += dt * this.autoRate(b.team);
      while (b.autoAcc >= 1) {
        if (!this.spawn(b, -1)) { b.autoAcc = 0; break; }
        b.autoAcc -= 1;
      }
      if (b.queued > 0) {
        const rate = Math.min(CONFIG.fireRateMax, CONFIG.fireRateBase + b.queued / 10);
        b.fireAcc += rate * dt;
        const power = this.shotPower(b.team);
        while (b.fireAcc >= 1 && b.queued > 0) {
          const run = b.queue[0];
          // «сила выстрела» зависит от территории: 1 выстрел зрителя = power снарядов (дробная часть — шанс)
          let n = Math.floor(power) + (this.rng() < power % 1 ? 1 : 0);
          let ok = true;
          while (n-- > 0) if (!this.spawn(b, run.owner)) { ok = false; break; }
          if (!ok) { b.fireAcc = 1; break; }
          b.fireAcc -= 1;
          run.n--;
          b.queued--;
          if (run.n <= 0) b.queue.shift();
        }
      } else {
        b.fireAcc = 0;
      }
    }
    if (this.lastBomb) {
      this.lastBomb.t += dt;
      if (this.lastBomb.t > 0.6) this.lastBomb = null;
    }
    if (firing) this.moveProjectiles(dt);
    if (this.needPurge) this.purgeDead();
  }

  private moveProjectiles(dt: number) {
    const cells = this.cells, baseCell = this.baseCell;
    for (let k = this.projCount - 1; k >= 0; k--) {
      let x = this.px[k], y = this.py[k], vx = this.vx[k], vy = this.vy[k];
      const team = this.pteam[k];
      if (!this.bases[team].alive) { this.removeProj(k); continue; }
      // снаряд, который долго летает по своей территории, гаснет — не забивает лимит
      if ((this.page[k] += dt) > CONFIG.projectileLife) { this.removeProj(k); continue; }
      const dist = Math.hypot(vx, vy) * dt;
      const steps = Math.max(1, Math.ceil(dist / 0.4));
      const sdt = dt / steps;
      let dead = false;
      for (let s = 0; s < steps; s++) {
        x += vx * sdt;
        y += vy * sdt;
        if (x < 0) { x = -x; vx = -vx; } else if (x >= N) { x = 2 * N - x - 0.001; vx = -vx; }
        if (y < 0) { y = -y; vy = -vy; } else if (y >= N) { y = 2 * N - y - 0.001; vy = -vy; }
        const i = ((y | 0) * N + (x | 0));
        const bc = baseCell[i];
        if (bc >= 0 && bc !== team) {
          this.hitBase(bc as Team, team as Team, this.powner[k]);
          dead = true;
          break;
        }
        if (cells[i] !== team) {
          this.setCell(i, team);
          this.listener.onPaint?.(this.powner[k], team as Team, 1);
          dead = true;
          break;
        }
      }
      if (dead) { this.removeProj(k); continue; }
      this.px[k] = x; this.py[k] = y; this.vx[k] = vx; this.vy[k] = vy;
    }
  }

  private hitBase(victim: Team, attacker: Team, owner: number) {
    const b = this.bases[victim];
    if (!b.alive) return;
    b.hitFlash = 0.15;
    if (b.shieldT > 0) return;
    b.hp -= 1;
    this.listener.onBaseHit?.(owner, attacker, victim);
    if (b.hp <= 0) this.eliminate(victim, attacker, owner);
  }
}
