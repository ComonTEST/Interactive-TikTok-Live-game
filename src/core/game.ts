import { Arena } from './arena';
import { CONFIG, LION, PLINKO_SLOTS, resolveGift, type SlotKind } from './config';
import { Plinko, type Ball } from './plinko';
import { TEAM_NAMES, mulberry32, type FeedItem, type LiveEvent, type Phase, type Rng, type Team, type Viewer } from './types';

export interface Player {
  idx: number;
  id: string;
  nick: string;
  avatar?: string;
  team: Team;
  cells: number; // клеток захвачено за раунд
  damage: number; // урона базам за раунд
  lastBall: number;
  credits: number; // шарики, ждущие окончания кулдауна
  followed: boolean;
}

export interface RoundResult {
  winner: Team;
  round: number;
  duration: number;
  top: { nick: string; avatar?: string; team: Team; cells: number }[];
}

export interface GameOptions {
  seed?: number;
  wins?: number[];
  onWin?: (wins: number[]) => void;
}

const SLOT_LABEL: Record<SlotKind, string> = {
  x1: 'x1', x2: 'x2', x3: 'x3', x5: 'x5', speed: 'скорость', heal: '+5 HP', shield: 'щит', bomb: 'БОМБА',
};
const SLOT_SHOTS: Partial<Record<SlotKind, number>> = { x1: 1, x2: 2, x3: 3, x5: 5 };

export class Game {
  readonly rng: Rng;
  readonly arena: Arena;
  readonly plinko: Plinko;
  phase: Phase = 'lobby';
  phaseT = 0; // время в текущей фазе
  time = 0;
  round = 1;
  wins: number[];
  readonly players = new Map<string, Player>();
  readonly byIdx: Player[] = [];
  readonly likeBar = [0, 0, 0, 0];
  readonly feed: FeedItem[] = [];
  private feedId = 0;
  private creditSet = new Set<Player>();
  lastResult: RoundResult | null = null;
  /** счётчики для отладки/нагрузочных тестов */
  stats = { events: 0, balls: 0, paints: 0 };
  private onWin?: (wins: number[]) => void;

  constructor(opts: GameOptions = {}) {
    this.rng = mulberry32(opts.seed ?? (Date.now() & 0xffffffff));
    this.wins = opts.wins?.slice(0, 4) ?? [0, 0, 0, 0];
    while (this.wins.length < 4) this.wins.push(0);
    this.onWin = opts.onWin;
    this.arena = new Arena(this.rng);
    this.plinko = new Plinko(this.rng);
    this.plinko.onLand = (b, s) => this.onBallLand(b, s);
    this.arena.listener = {
      onPaint: (owner, _team, n) => {
        this.stats.paints += n;
        if (owner >= 0) this.byIdx[owner].cells += n;
      },
      onBaseHit: (owner) => { if (owner >= 0) this.byIdx[owner].damage++; },
      onEliminated: (victim, killer, owner) => {
        const who = owner >= 0 ? this.byIdx[owner] : undefined;
        this.push({
          team: victim, big: true,
          text: `${TEAM_NAMES[victim]} выбыли!` + (who ? ` Добил ${who.nick}` : ` Добили ${TEAM_NAMES[killer]}`),
        });
      },
    };
  }

  // ---------- Игроки ----------

  teamSizes(): number[] {
    const s = [0, 0, 0, 0];
    for (const p of this.players.values()) s[p.team]++;
    return s;
  }

  /** Самая малочисленная живая команда (при равенстве — случайная). */
  smallestTeam(): Team {
    const sizes = this.teamSizes();
    // выбывание учитываем только во время боя: в лобби и на экране победы — все 4 команды
    const alive = this.phase === 'battle' ? this.arena.aliveTeams() : ([0, 1, 2, 3] as Team[]);
    const cand = alive.length ? alive : ([0, 1, 2, 3] as Team[]);
    const min = Math.min(...cand.map((t) => sizes[t]));
    const best = cand.filter((t) => sizes[t] === min);
    return best[Math.floor(this.rng() * best.length)];
  }

  private getPlayer(v: Viewer): Player | undefined {
    const p = this.players.get(v.id);
    if (p) {
      if (v.nick) p.nick = v.nick;
      if (v.avatar) p.avatar = v.avatar;
    }
    return p;
  }

  private join(v: Viewer, team: Team, announce: string): Player {
    let p = this.getPlayer(v);
    if (!p) {
      p = {
        idx: this.byIdx.length, id: v.id, nick: v.nick || 'зритель', avatar: v.avatar, team,
        cells: 0, damage: 0, lastBall: -999, credits: 0, followed: false,
      };
      this.players.set(v.id, p);
      this.byIdx.push(p);
    } else {
      p.team = team;
    }
    this.push({ team, nick: p.nick, avatar: p.avatar, text: announce });
    return p;
  }

  /** Возвращает игрока, при необходимости записывая его в команду. */
  private ensure(v: Viewer): Player {
    const p = this.getPlayer(v);
    if (!p) {
      const t = this.smallestTeam();
      return this.join(v, t, `играет за команду ${t + 1}`);
    }
    if (this.phase === 'battle' && !this.arena.bases[p.team].alive) {
      const t = this.smallestTeam();
      if (t !== p.team) {
        p.team = t;
        this.push({ team: t, nick: p.nick, avatar: p.avatar, text: `переходит в ${TEAM_NAMES[t]}` });
      }
    }
    return p;
  }

  // ---------- События эфира ----------

  handle(e: LiveEvent) {
    this.stats.events++;
    switch (e.type) {
      case 'comment': return this.onComment(e.user, e.text);
      case 'like': return this.onLike(e.user, e.count);
      case 'follow': return this.onFollow(e.user);
      case 'gift': return this.onGift(e.user, e.giftId, e.giftName, e.diamonds, e.count);
    }
  }

  private onComment(v: Viewer, text: string) {
    const m = /^\s*([1-4])\s*[!.)]*\s*$/.exec(text || '');
    if (m) {
      const team = (Number(m[1]) - 1) as Team;
      const p = this.getPlayer(v);
      if (p && p.team === team) return;
      if (this.phase === 'battle' && !this.arena.bases[team].alive) return; // в выбывшую команду не вступить
      this.join(v, team, p ? `сменил команду » ${team + 1}` : `вступил в команду ${team + 1}`);
      return;
    }
    const p = this.ensure(v);
    if (this.time - p.lastBall >= CONFIG.commentCooldown) {
      this.dropBall(p, false);
    } else if (p.credits < CONFIG.pendingPerUser) {
      p.credits++;
      this.creditSet.add(p);
    }
  }

  private dropBall(p: Player, golden: boolean) {
    p.lastBall = this.time;
    if (this.plinko.enqueue({ team: p.team, owner: p.idx, golden })) this.stats.balls++;
    else this.arena.addShots(p.team, golden ? 3 : 1, p.idx); // очередь полна — комментарий не теряется
  }

  private onLike(v: Viewer, count: number) {
    if (!(count > 0)) return;
    const p = this.ensure(v);
    const t = p.team;
    const b = this.arena.bases[t];
    if (!b.alive) return;
    this.likeBar[t] = Math.min(CONFIG.likesPerHeal, this.likeBar[t] + Math.min(count, 10000));
    this.tryLikeHeal(t);
  }

  /** Полная полоска лайков → +1 HP (не чаще раза в likeHealCooldown). */
  private tryLikeHeal(t: Team) {
    const b = this.arena.bases[t];
    if (!b.alive || this.likeBar[t] < CONFIG.likesPerHeal || b.likeHealCd > 0) return;
    this.likeBar[t] = 0;
    b.likeHealCd = CONFIG.likeHealCooldown;
    if (b.hp < CONFIG.baseMaxHp) {
      this.arena.heal(t, 1);
      this.push({ team: t, text: 'лайки » +1 HP базе' });
    } else {
      this.arena.addShots(t, CONFIG.likesFullHpShots, -1);
    }
  }

  private onFollow(v: Viewer) {
    const p = this.ensure(v);
    if (p.followed) return;
    p.followed = true;
    this.arena.addShots(p.team, CONFIG.followShots, p.idx);
    this.push({ team: p.team, nick: p.nick, avatar: p.avatar, text: `подписка! залп ×${CONFIG.followShots}` });
  }

  private onGift(v: Viewer, id: string | undefined, name: string | undefined, diamonds: number, count: number) {
    const g = resolveGift(id, name, diamonds);
    const n = Math.max(1, Math.min(count || 1, 999));
    let p = this.getPlayer(v);
    // Лев от игрока выбывшей команды — возрождение
    if (g.effect.kind === 'lion' && p && !this.arena.bases[p.team].alive && this.phase === 'battle') {
      this.arena.revive(p.team, LION.reviveHp);
      this.push({ team: p.team, nick: p.nick, avatar: p.avatar, big: true, text: `${g.nameRu}: ВОЗРОЖДЕНИЕ ${TEAM_NAMES[p.team]}!` });
      return;
    }
    p = this.ensure(v);
    const t = p.team;
    const b = this.arena.bases[t];
    const e = g.effect;
    switch (e.kind) {
      case 'shots': this.arena.addShots(t, e.n * n, p.idx); break;
      case 'golden': for (let i = 0; i < Math.min(n, 10); i++) this.dropBall(p, true); break;
      case 'shield':
        if (!this.arena.canShield(t)) {
          this.arena.addShots(t, CONFIG.shieldLockedShots * n, p.idx);
          this.push({ team: t, nick: p.nick, avatar: p.avatar, text: `${g.nameRu} » щит остывает, ${CONFIG.shieldLockedShots * n} снарядов` });
          return;
        }
        b.shieldT = Math.min(CONFIG.shieldMaxRun, Math.max(b.shieldT, 0) + e.sec * n);
        break;
      case 'heal': this.arena.heal(t, e.hp * n); break;
      case 'machinegun': this.arena.addShots(t, e.n * n, p.idx); break;
      case 'megabomb': for (let i = 0; i < Math.min(n, 5); i++) this.arena.bomb(t, e.radius, p.idx); break;
      case 'lion':
        this.arena.addShots(t, LION.rageShots * Math.min(n, 5), p.idx);
        if (this.arena.canShield(t)) b.shieldT = Math.min(CONFIG.shieldMaxRun, b.shieldT + LION.rageShieldSec);
        break;
    }
    this.push({
      team: t, nick: p.nick, avatar: p.avatar, big: g.diamonds >= 100,
      text: `${g.nameRu}${n > 1 ? ' ×' + n : ''} » ${g.label}`,
    });
  }

  private onBallLand(ball: Ball, slot: number) {
    const kind = PLINKO_SLOTS[slot];
    const p = ball.owner >= 0 ? this.byIdx[ball.owner] : undefined;
    const t = ball.team;
    const b = this.arena.bases[t];
    if (!b.alive) return;
    const shots = SLOT_SHOTS[kind];
    if (shots) this.arena.addShots(t, shots, ball.owner);
    else if (kind === 'speed') b.speedT = Math.max(b.speedT, CONFIG.speedSlotSec);
    else if (kind === 'heal') {
      if (b.healCd > 0) {
        this.arena.addShots(t, 2, ball.owner);
        if (p) this.push({ team: t, nick: p.nick, avatar: p.avatar, text: '» +HP (перезарядка) x2' });
        return;
      }
      this.arena.heal(t, CONFIG.healSlotHp);
      b.healCd = CONFIG.healSlotCooldown;
    }
    else if (kind === 'shield') {
      // щит из Plinko — только если нет активного щита и прошла перезарядка
      if (b.shieldT > 0 || b.shieldCd > 0 || b.shieldLock > 0) {
        this.arena.addShots(t, 2, ball.owner);
        if (p) this.push({ team: t, nick: p.nick, avatar: p.avatar, text: '» щит (перезарядка) x2' });
        return;
      }
      b.shieldT = CONFIG.shieldSlotSec;
      b.shieldCd = CONFIG.shieldSlotCooldown;
    }
    else if (kind === 'bomb') this.arena.bomb(t, CONFIG.bombRadius, ball.owner);
    if (p) this.push({ team: t, nick: p.nick, avatar: p.avatar, text: `» ${SLOT_LABEL[kind]}` });
  }

  // ---------- Лента ----------

  push(item: Omit<FeedItem, 'id' | 't'>) {
    this.feed.push({ ...item, id: ++this.feedId, t: this.time });
    if (this.feed.length > 30) this.feed.splice(0, this.feed.length - 30);
  }

  // ---------- Цикл ----------

  update(dt: number) {
    this.time += dt;
    this.phaseT += dt;

    if (this.creditSet.size) {
      for (const p of this.creditSet) {
        if (this.time - p.lastBall >= CONFIG.commentCooldown) {
          p.credits--;
          this.dropBall(p, false);
          if (p.credits <= 0) this.creditSet.delete(p);
        }
      }
    }

    this.plinko.update(dt);
    this.arena.update(dt, this.phase === 'battle');
    if (this.phase === 'battle') for (let t = 0; t < 4; t++) if (this.likeBar[t] >= CONFIG.likesPerHeal) this.tryLikeHeal(t as Team);

    if (this.phase === 'lobby' && this.phaseT >= CONFIG.lobbyDuration) {
      this.setPhase('battle');
      this.push({ team: -1, big: true, text: `Раунд ${this.round}: В БОЙ!` });
    } else if (this.phase === 'battle') {
      const alive = this.arena.aliveTeams();
      if (alive.length <= 1) this.finishRound(alive[0] ?? 0);
    } else if (this.phase === 'victory' && this.phaseT >= CONFIG.victoryDuration) {
      this.startLobby();
    }
  }

  private setPhase(p: Phase) { this.phase = p; this.phaseT = 0; }

  finishRound(winner: Team) {
    const duration = this.phaseT;
    this.wins[winner]++;
    this.onWin?.(this.wins.slice());
    const top = this.byIdx
      .filter((p) => p.cells > 0)
      .sort((a, b) => b.cells - a.cells)
      .slice(0, 3)
      .map((p) => ({ nick: p.nick, avatar: p.avatar, team: p.team, cells: p.cells }));
    this.lastResult = { winner, round: this.round, duration, top };
    this.push({ team: winner, big: true, text: `ПОБЕДА: ${TEAM_NAMES[winner]}!` });
    this.arena.projCount = 0;
    this.setPhase('victory');
  }

  startLobby() {
    this.round++;
    this.arena.reset();
    this.plinko.clear();
    this.likeBar.fill(0);
    for (const p of this.byIdx) { p.cells = 0; p.damage = 0; p.credits = 0; }
    this.creditSet.clear();
    this.setPhase('lobby');
  }

  /** Принудительный рестарт раунда (горячая клавиша оператора). */
  restart() {
    this.round--;
    this.startLobby();
  }

  resetWins() {
    this.wins = [0, 0, 0, 0];
    this.onWin?.(this.wins.slice());
  }

  /** MVP текущего раунда */
  mvp(): Player | undefined {
    let best: Player | undefined;
    for (const p of this.byIdx) if (p.cells > 0 && (!best || p.cells > best.cells)) best = p;
    return best;
  }
}
