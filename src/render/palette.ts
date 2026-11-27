// Палитра по мотивам референса: насыщенные пиксельные цвета на тёмно-фиолетовом фоне.
export const PAL = {
  bg: '#1d1029',
  bg2: '#2a1838',
  frame: '#6b4a8c',
  frameDark: '#140a1d',
  grid: 'rgba(36, 16, 52, 0.55)',
  neutral: '#a597a9',
  text: '#ffffff',
  textDim: '#b9a6cc',
  plinkoBg: '#000000',
  peg: '#6d3fa3',
  pegFlash: '#c79bff',
  hpGood: '#5ee05e',
  hpMid: '#ffd23f',
  hpLow: '#ff4b3a',
  like: '#ff5fa2',
  gold: '#ffd23f',
  shield: '#8ff3ff',
};

export const TEAM_COLORS = ['#ee3a2c', '#f6e31b', '#7fd957', '#1e4fb6'];
export const TEAM_DARK = ['#8f1d14', '#9a8c0c', '#3f7f27', '#0f2862'];
export const TEAM_LIGHT = ['#ff8a7f', '#fff59a', '#c4f5ab', '#7fa6ff'];
/** RGB для быстрой записи в ImageData (индекс 4 = нейтральная) */
export const CELL_RGB: [number, number, number][] = [
  [0xee, 0x3a, 0x2c], [0xf6, 0xe3, 0x1b], [0x7f, 0xd9, 0x57], [0x1e, 0x4f, 0xb6], [0xa5, 0x97, 0xa9],
];

export const FONT = '"Press Start 2P", monospace';
export const font = (px: number) => `${px}px ${FONT}`;
