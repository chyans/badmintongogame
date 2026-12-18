import type {
  AIDifficulty,
  CharacterLoadout,
  ClientToServerMessage,
  MatchFormat,
  MatchSnapshot,
  PartyState,
  PlayerInputState,
  ServerToClientMessage,
  TeamSide,
} from '@shared/types.ts';

export interface MultiplayerCallbacks {
  onStatusChange?: (connected: boolean) => void;
  onLatencyChange?: (rttMs: number | null) => void;
  onWelcome?: (clientId: string) => void;
  onPartyState?: (party: PartyState) => void;
  onPartyLeft?: () => void;
  onError?: (message: string) => void;
  onMatchStarted?: (format: MatchFormat, localPlayerId: string) => void;
  onSnapshot?: (snapshot: MatchSnapshot) => void;
  onMatchEnded?: (reason: string) => void;
}

export function getApiUrl(pathName: string): string {
  const configured = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SERVER_URL?.trim();
  if (!configured) return pathName;
  return `${configured.replace(/\/+$/, '')}${pathName}`;
}

export function getWebSocketUrl(): string {
  const configured = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SERVER_URL?.trim();
  if (configured) {
    const wsBase = configured.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:').replace(/\/+$/, '');
    return `${wsBase}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private callbacks: MultiplayerCallbacks;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = 2500;
  public clientId: string | null = null;
  public connected = false;
  public rttMs: number | null = null;

  constructor(callbacks: MultiplayerCallbacks) {
    this.callbacks = callbacks;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.send({ type: 'ping_rtt', t: Date.now() });
    this.pingInterval = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send({ type: 'ping_rtt', t: Date.now() });
      }
    }, 3500);
  }

  private stopHeartbeat(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(10000, Math.round(this.reconnectDelayMs * 1.4));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.connected) {
        void this.connect().catch(() => {});
      }
    }, delay);
  }

  public connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connectPromise = new Promise((resolve, reject) => {
      const url = getWebSocketUrl();
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          ws.close();
          reject(new Error('Party server unreachable. Make sure the server is running.'));
        }
      }, 4500);

      ws.onopen = () => {
        clearTimeout(timer);
        settled = true;
        this.connectPromise = null;
        this.connected = true;
        this.reconnectDelayMs = 2500;
        this.callbacks.onStatusChange?.(true);
        this.startHeartbeat();
        resolve();
      };

      ws.onmessage = (ev) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerToClientMessage;
        } catch {
          return;
        }
        if (msg.type === 'pong_rtt') {
          this.rttMs = Math.max(1, Date.now() - msg.t);
          this.callbacks.onLatencyChange?.(this.rttMs);
        } else if (msg.type === 'welcome') {
          this.clientId = msg.clientId;
          this.callbacks.onWelcome?.(msg.clientId);
        } else if (msg.type === 'party_state') {
          this.callbacks.onPartyState?.(msg.party);
        } else if (msg.type === 'party_left') {
          this.callbacks.onPartyLeft?.();
        } else if (msg.type === 'error') {
          this.callbacks.onError?.(msg.message);
        } else if (msg.type === 'match_started') {
          this.callbacks.onMatchStarted?.(msg.format, msg.localPlayerId);
        } else if (msg.type === 'match_snapshot') {
          this.callbacks.onSnapshot?.(msg.snapshot);
        } else if (msg.type === 'match_ended') {
          this.callbacks.onMatchEnded?.(msg.reason);
        }
      };

      ws.onerror = () => {
        clearTimeout(timer);
        this.stopHeartbeat();
        this.connected = false;
        this.rttMs = null;
        this.callbacks.onLatencyChange?.(null);
        this.callbacks.onStatusChange?.(false);
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          reject(new Error('WebSocket connection error.'));
        }
        this.scheduleReconnect();
      };

      ws.onclose = () => {
        clearTimeout(timer);
        this.stopHeartbeat();
        this.connectPromise = null;
        this.connected = false;
        this.rttMs = null;
        this.callbacks.onLatencyChange?.(null);
        this.callbacks.onStatusChange?.(false);
        this.scheduleReconnect();
      };
    });
    return this.connectPromise;
  }

  private send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public createParty(name: string, format: MatchFormat, loadout: CharacterLoadout): void {
    this.send({ type: 'create_party', name, format, loadout });
  }

  public joinParty(code: string, name: string, loadout: CharacterLoadout): void {
    this.send({ type: 'join_party', code, name, loadout });
  }

  public leaveParty(): void {
    this.send({ type: 'leave_party' });
  }

  public setTeam(side: TeamSide): void {
    this.send({ type: 'set_team', side });
  }

  public setFormat(format: MatchFormat): void {
    this.send({ type: 'set_format', format });
  }

  public setFillAI(fillWithAI: boolean, difficulty: AIDifficulty): void {
    this.send({ type: 'set_fill_ai', fillWithAI, difficulty });
  }

  public setReady(ready: boolean): void {
    this.send({ type: 'set_ready', ready });
  }

  public updateLoadout(loadout: CharacterLoadout): void {
    this.send({ type: 'update_loadout', loadout });
  }

  public startMatch(): void {
    this.send({ type: 'start_match' });
  }

  public returnToLobby(): void {
    this.send({ type: 'return_to_lobby' });
  }

  public sendInput(input: PlayerInputState): void {
    this.send({ type: 'player_input', input });
  }
}
