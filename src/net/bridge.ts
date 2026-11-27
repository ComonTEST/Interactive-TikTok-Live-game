// Клиент моста: получает события TikTok LIVE от локального сервера по WebSocket.
import type { LiveEvent } from '../core/types';

export type BridgeState = 'off' | 'connecting' | 'online' | 'offline';

export interface BridgeMessage {
  kind: 'event' | 'status' | 'cmd';
  event?: LiveEvent;
  cmd?: string;
  status?: { tiktok: string; user?: string; detail?: string };
}

export class BridgeClient {
  state: BridgeState = 'off';
  info = '';
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  onCommand: (cmd: string) => void = () => {};

  constructor(private url: string, private onEvent: (e: LiveEvent) => void) {}

  start() {
    this.connect();
  }

  private connect() {
    this.state = 'connecting';
    try {
      this.ws = new WebSocket(this.url);
    } catch {
      this.schedule();
      return;
    }
    this.ws.onopen = () => { this.state = 'online'; this.retry = 0; };
    this.ws.onmessage = (m) => {
      let msg: BridgeMessage;
      try { msg = JSON.parse(String(m.data)); } catch { return; }
      if (msg.kind === 'event' && msg.event && isValidEvent(msg.event)) this.onEvent(msg.event);
      else if (msg.kind === 'cmd' && typeof msg.cmd === 'string') this.onCommand(msg.cmd);
      else if (msg.kind === 'status' && msg.status) {
        this.info = `TikTok: ${msg.status.tiktok}${msg.status.user ? ' @' + msg.status.user : ''}${msg.status.detail ? ' (' + msg.status.detail + ')' : ''}`;
      }
    };
    this.ws.onclose = () => { this.state = 'offline'; this.schedule(); };
    this.ws.onerror = () => { try { this.ws?.close(); } catch { /* ignore */ } };
  }

  private schedule() {
    if (this.timer) return;
    const delay = Math.min(10000, 500 * 2 ** this.retry++);
    this.timer = setTimeout(() => { this.timer = null; this.connect(); }, delay);
  }
}

/** Проверка формы события — защищает игру от мусора. */
export function isValidEvent(e: any): e is LiveEvent {
  if (!e || typeof e !== 'object' || !e.user || typeof e.user.id !== 'string') return false;
  switch (e.type) {
    case 'comment': return typeof e.text === 'string';
    case 'like': return typeof e.count === 'number';
    case 'follow': return true;
    case 'gift': return typeof e.diamonds === 'number' && typeof e.count === 'number';
    default: return false;
  }
}
