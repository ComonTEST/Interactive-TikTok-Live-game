// Кэш аватарок: загружаем через прокси моста, уменьшаем до 16×16 → пиксельный вид, обрезаем кругом.
import { mulberry32 } from '../core/types';

const SIZE = 16;
const MAX = 600;

type Entry = { canvas: HTMLCanvasElement | null; failed: boolean; used: number };

export class AvatarCache {
  private map = new Map<string, Entry>();
  private tick = 0;
  /** Базовый http-адрес моста (для /avatar?u=...). Пусто — грузим напрямую. */
  proxyBase = '';

  get(url: string | undefined): HTMLCanvasElement | null {
    if (!url) return null;
    this.tick++;
    let e = this.map.get(url);
    if (e) { e.used = this.tick; return e.canvas; }
    e = { canvas: null, failed: false, used: this.tick };
    this.map.set(url, e);
    if (this.map.size > MAX) this.evict();
    if (url.startsWith('gen:')) e.canvas = this.generate(url);
    else this.load(url, e);
    return e.canvas;
  }

  private evict() {
    const arr = [...this.map.entries()].sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < arr.length / 4; i++) this.map.delete(arr[i][0]);
  }

  private load(url: string, e: Entry) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => { try { e.canvas = this.pixelate(img); } catch { e.failed = true; } };
    img.onerror = () => { e.failed = true; };
    img.src = this.proxyBase ? `${this.proxyBase}/avatar?u=${encodeURIComponent(url)}` : url;
  }

  private static circle: HTMLCanvasElement | null = null;

  /** Пиксельная круглая маска (одна на всех). */
  private static maskCanvas() {
    if (AvatarCache.circle) return AvatarCache.circle;
    const m = document.createElement('canvas');
    m.width = m.height = SIZE;
    const g = m.getContext('2d')!;
    g.fillStyle = '#000';
    const r = SIZE / 2;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const dx = x + 0.5 - r, dy = y + 0.5 - r;
        if (dx * dx + dy * dy <= r * r) g.fillRect(x, y, 1, 1);
      }
    }
    return (AvatarCache.circle = m);
  }

  private mask(c: HTMLCanvasElement) {
    const g = c.getContext('2d')!;
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(AvatarCache.maskCanvas(), 0, 0);
    g.globalCompositeOperation = 'source-over';
  }

  private pixelate(img: HTMLImageElement) {
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const g = c.getContext('2d')!;
    g.imageSmoothingEnabled = true;
    g.drawImage(img, 0, 0, SIZE, SIZE);
    this.mask(c);
    return c;
  }

  /** Демо-аватарка: симметричный пиксельный «идентикон». */
  private generate(key: string) {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    const rnd = mulberry32(h);
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    const g = c.getContext('2d')!;
    const hue = Math.floor(rnd() * 360);
    g.fillStyle = `hsl(${hue},45%,22%)`;
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = `hsl(${(hue + 40) % 360},85%,65%)`;
    for (let y = 2; y < 14; y += 2) {
      for (let x = 2; x < 8; x += 2) {
        if (rnd() < 0.5) { g.fillRect(x, y, 2, 2); g.fillRect(SIZE - x - 2, y, 2, 2); }
      }
    }
    this.mask(c);
    return c;
  }
}
