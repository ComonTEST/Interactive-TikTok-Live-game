// Все игровые числа в одном месте. Меняй здесь — игра подстроится.

export const CONFIG = {
  // --- Арена ---
  gridSize: 50,
  startTerritory: 12, // стартовый квадрат каждой фракции в углу (клеток)
  baseOffset: 7, // центр базы от угла (клетки)
  baseHalf: 1, // база = (2*half+1)^2 клеток → 3×3
  baseMaxHp: 80,

  // --- Снаряды ---
  projectileSpeed: 16, // клеток в секунду
  speedBoostMul: 1.5,
  projectileLife: 5, // сек — потом снаряд гаснет
  maxProjectiles: 1500, // общий лимит снарядов в полёте
  fireRateBase: 10, // выстрелов в секунду из одной базы
  fireRateMax: 30, // при большой очереди
  cannonTurnSpeed: 1.6, // скорость качания ствола
  cannonArc: 0.6, // полуширина сектора обстрела (рад, ≈35°)
  retargetInterval: 3, // как часто пушка выбирает цель (сек)
  // Авто-огонь: арена живёт даже без зрителей. Чем больше территория — тем чаще
  // стреляет база («снежный ком»), поэтому раунд всегда доходит до победителя.
  autoFireBase: 0.3, // выстрелов/сек минимум
  autoFireCap: 20, // потолок авто-огня (выстрелов/сек)
  autoFireAt625: 4, // + выстрелов/сек при территории 625 клеток (четверть поля)
  autoFirePow: 3,
  // Сила выстрела зрителя: (территория / средняя территория)^pow снарядов, в пределах [min, max]
  shotPowerPow: 1,
  shotPowerMin: 0.4,
  shotPowerMax: 2.5, // степень роста: >1 — лидер усиливается быстрее, чем растёт
  shotQueueCap: 3000,

  // --- Раунды ---
  lobbyDuration: 15,
  victoryDuration: 10,

  // --- Зрители ---
  commentCooldown: 2.5, // сек между шариками одного зрителя
  pendingPerUser: 2, // сколько шариков зрителя может ждать в очереди
  likesPerHeal: 100, // лайков на +1 HP
  likesFullHpShots: 2,
  likeHealCooldown: 2, // лайки лечат не чаще раза в 2с (полоска ждёт заполненной) // если HP полное — столько выстрелов вместо лечения
  followShots: 20,

  // --- Plinko ---
  plinkoMaxBalls: 40,
  plinkoQueueCap: 300,
  plinkoRows: 8,
  plinkoGravity: 1500,
  plinkoBallLifetime: 9,

  // --- Эффекты ---
  shieldSlotSec: 10,
  shieldMaxRun: 30, // щит держится максимум 30с подряд…
  shieldLockSec: 10, // …затем 10с база уязвима (никакие щиты не включаются)
  shieldLockedShots: 15, // пончик во время уязвимости → столько снарядов
  shieldSlotCooldown: 20, // после щита из Plinko новый можно получить через 20с
  speedSlotSec: 10,
  healSlotHp: 5,
  healSlotCooldown: 8, // +HP из Plinko не чаще раза в 8с
  bombRadius: 3,
} as const;

export type SlotKind = 'x1' | 'x2' | 'x3' | 'x5' | 'speed' | 'heal' | 'shield' | 'bomb';

// 11 ячеек Plinko слева направо. Края — редкие, центр — частые.
export const PLINKO_SLOTS: SlotKind[] = [
  'bomb', 'x5', 'shield', 'x3', 'x1', 'x2', 'x1', 'x3', 'heal', 'speed', 'bomb',
];

export const GOLDEN_SLOTS: SlotKind[] = ['x3', 'x5', 'bomb'];

// ---- Подарки ----
export type GiftEffect =
  | { kind: 'shots'; n: number }
  | { kind: 'golden' }
  | { kind: 'shield'; sec: number }
  | { kind: 'heal'; hp: number }
  | { kind: 'machinegun'; n: number }
  | { kind: 'megabomb'; radius: number }
  | { kind: 'lion' };

export interface GiftDef {
  key: string;
  nameRu: string;
  names: string[]; // англ. названия в TikTok (в нижнем регистре)
  ids: string[];
  diamonds: number;
  effect: GiftEffect;
  label: string; // подпись эффекта для ленты
}

export const GIFTS: GiftDef[] = [
  { key: 'rose', nameRu: 'Роза', names: ['rose'], ids: ['5655'], diamonds: 1,
    effect: { kind: 'shots', n: 5 }, label: '5 снарядов' },
  { key: 'fingerheart', nameRu: 'Сердечко', names: ['finger heart'], ids: ['5487'], diamonds: 5,
    effect: { kind: 'golden' }, label: 'золотой шарик' },
  { key: 'doughnut', nameRu: 'Пончик', names: ['doughnut'], ids: ['5879'], diamonds: 30,
    effect: { kind: 'shield', sec: 15 }, label: 'щит 15с' },
  { key: 'handhearts', nameRu: 'Сердечки', names: ['hand hearts'], ids: ['5660'], diamonds: 100,
    effect: { kind: 'heal', hp: 15 }, label: '+15 HP' },
  { key: 'moneygun', nameRu: 'Денежная пушка', names: ['money gun'], ids: ['7168'], diamonds: 500,
    effect: { kind: 'machinegun', n: 100 }, label: 'пулемёт' },
  { key: 'galaxy', nameRu: 'Галактика', names: ['galaxy'], ids: ['11046'], diamonds: 1000,
    effect: { kind: 'megabomb', radius: 6 }, label: 'мегабомба' },
  { key: 'lion', nameRu: 'Лев', names: ['lion'], ids: ['6369'], diamonds: 29999,
    effect: { kind: 'lion' }, label: 'ЯРОСТЬ' },
];

export const LION = { reviveHp: 25, rageShots: 300, rageShieldSec: 20 };

/** Находит подарок: по id, по имени, иначе — ближайший по стоимости (не дороже). */
export function resolveGift(id: string | undefined, name: string | undefined, diamonds: number): GiftDef {
  const n = (name || '').trim().toLowerCase();
  const byId = id ? GIFTS.find((g) => g.ids.includes(String(id))) : undefined;
  if (byId) return byId;
  const byName = n ? GIFTS.find((g) => g.names.includes(n)) : undefined;
  if (byName) return byName;
  let best = GIFTS[0];
  for (const g of GIFTS) if (g.diamonds <= Math.max(1, diamonds)) best = g;
  return best;
}
