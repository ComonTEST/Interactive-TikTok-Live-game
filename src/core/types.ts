export type Team = 0 | 1 | 2 | 3;
export const TEAMS: Team[] = [0, 1, 2, 3];
export const TEAM_NAMES = ['Красные', 'Жёлтые', 'Зелёные', 'Синие'];
export const TEAM_NAMES_ACC = ['красных', 'жёлтых', 'зелёных', 'синих'];

export interface Viewer {
  id: string;
  nick: string;
  avatar?: string; // URL аватарки (или "gen:<seed>" для демо-ботов)
}

/** Нормализованные события эфира (от моста TikTok или Demo Mode). */
export type LiveEvent =
  | { type: 'comment'; user: Viewer; text: string }
  | { type: 'like'; user: Viewer; count: number }
  | { type: 'follow'; user: Viewer }
  | { type: 'gift'; user: Viewer; giftId?: string; giftName?: string; diamonds: number; count: number };

export type Phase = 'lobby' | 'battle' | 'victory';

export interface FeedItem {
  id: number;
  t: number; // время создания (сек игры)
  team: Team | -1;
  nick?: string;
  avatar?: string;
  text: string;
  big?: boolean; // крупное событие (дорогой подарок, выбывание, победа)
}

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
