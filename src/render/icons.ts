// Пиксельные иконки 7×7 (рисуются квадратами, без эмодзи — одинаково в OBS и браузере).
const ICONS: Record<string, string[]> = {
  heart: [
    '.##.##.',
    '#######',
    '#######',
    '#######',
    '.#####.',
    '..###..',
    '...#...',
  ],
  person: [
    '..###..',
    '..###..',
    '..###..',
    '.......',
    '.#####.',
    '#######',
    '#######',
  ],
  trophy: [
    '#######',
    '#.###.#',
    '#.###.#',
    '.#####.',
    '..###..',
    '...#...',
    '.#####.',
  ],
  shield: [
    '#######',
    '#######',
    '#######',
    '#######',
    '.#####.',
    '..###..',
    '...#...',
  ],
  bolt: [
    '...###.',
    '..###..',
    '.###...',
    '######.',
    '..###..',
    '.###...',
    '##.....',
  ],
  plus: [
    '..###..',
    '..###..',
    '#######',
    '#######',
    '#######',
    '..###..',
    '..###..',
  ],
  bomb: [
    '....#.#',
    '...#.#.',
    '..###..',
    '.#####.',
    '#######',
    '.#####.',
    '..###..',
  ],
  skull: [
    '.#####.',
    '#######',
    '#.###.#',
    '#######',
    '.#####.',
    '.#.#.#.',
    '.......',
  ],
  like: [
    '.##.##.',
    '#######',
    '#######',
    '.#####.',
    '..###..',
    '...#...',
    '.......',
  ],
};

export type IconName = keyof typeof ICONS;

const cache = new Map<string, HTMLCanvasElement>();

/** Возвращает canvas с иконкой нужного цвета (кэшируется). */
export function icon(name: IconName, color: string): HTMLCanvasElement {
  const key = name + color;
  let c = cache.get(key);
  if (c) return c;
  const rows = ICONS[name];
  c = document.createElement('canvas');
  c.width = rows[0].length;
  c.height = rows.length;
  const g = c.getContext('2d')!;
  g.fillStyle = color;
  rows.forEach((r, y) => { for (let x = 0; x < r.length; x++) if (r[x] === '#') g.fillRect(x, y, 1, 1); });
  cache.set(key, c);
  return c;
}

export function drawIcon(ctx: CanvasRenderingContext2D, name: IconName, color: string, x: number, y: number, px: number) {
  ctx.drawImage(icon(name, color), Math.round(x), Math.round(y), 7 * px, 7 * px);
}
