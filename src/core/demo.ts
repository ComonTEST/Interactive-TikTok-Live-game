import { GIFTS } from './config';
import type { LiveEvent, Rng, Viewer } from './types';

const P1 = ['pixel', 'neo', 'dark', 'super', 'mega', 'lil', 'kot', 'lisa', 'max', 'ivan', 'dasha', 'sasha', 'gamer', 'nik', 'masha', 'zhenya', 'misha', 'katya', 'artem', 'vlad'];
const P2 = ['_pro', '2010', '777', '_tt', 'boss', '_ok', 'xd', '99', '_live', 'cat', '_ru', 'fox', '228', 'king', '_go', 'star'];
const TEXTS = ['го', 'давай', 'вперёд', 'ахаха', 'красные топ', 'синие вперёд', 'имба', 'жёлтые где', 'зелёные сила', 'лол', 'ура', 'стреляй', '🔥🔥', 'круто', 'ещё', 'бомбу!!'];

/** Генератор событий «как в эфире» — для теста, репетиции и пауз. */
export class DemoBots {
  intensity = 1; // 0.25 … 8
  private viewers: Viewer[] = [];
  private acc = 0;
  private burstT = 0;
  private burstLeft = 0;

  constructor(private rng: Rng, poolSize = 120) {
    for (let i = 0; i < poolSize; i++) {
      const nick = P1[Math.floor(rng() * P1.length)] + P2[Math.floor(rng() * P2.length)];
      this.viewers.push({ id: 'demo:' + i, nick, avatar: 'gen:' + i });
    }
  }

  private pick(): Viewer {
    // активное ядро зрителей пишет чаще (как в реальных эфирах)
    const core = Math.floor(this.viewers.length * 0.3);
    const i = this.rng() < 0.6 ? Math.floor(this.rng() * core) : Math.floor(this.rng() * this.viewers.length);
    return this.viewers[i];
  }

  /** Возвращает события, накопившиеся за dt секунд. */
  tick(dt: number): LiveEvent[] {
    const out: LiveEvent[] = [];
    const rate = 4 * this.intensity * (this.burstLeft > 0 ? 3 : 1); // событий в секунду
    this.burstT -= dt;
    if (this.burstLeft > 0) this.burstLeft -= dt;
    else if (this.burstT <= 0) {
      this.burstT = 20 + this.rng() * 30;
      this.burstLeft = 3 + this.rng() * 4;
    }
    this.acc += rate * dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      out.push(this.make());
    }
    return out;
  }

  make(): LiveEvent {
    const user = this.pick();
    const r = this.rng();
    if (r < 0.1) return { type: 'comment', user, text: String(1 + Math.floor(this.rng() * 4)) };
    if (r < 0.7) return { type: 'comment', user, text: TEXTS[Math.floor(this.rng() * TEXTS.length)] };
    if (r < 0.96) return { type: 'like', user, count: 5 + Math.floor(this.rng() * 30) };
    if (r < 0.97) return { type: 'follow', user };
    // подарки: дешёвые часто, дорогие редко
    const w = this.rng();
    const gi = w < 0.5 ? 0 : w < 0.75 ? 1 : w < 0.88 ? 2 : w < 0.95 ? 3 : w < 0.985 ? 4 : w < 0.997 ? 5 : 6;
    const g = GIFTS[gi];
    const count = gi === 0 ? 1 + Math.floor(this.rng() * 5) : 1;
    return { type: 'gift', user, giftId: g.ids[0], giftName: g.names[0], diamonds: g.diamonds, count };
  }
}
