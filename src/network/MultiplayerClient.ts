import type {
  AIDifficulty,
  CharacterLoadout,
  ClientToServerMessage,
  MatchFormat,
  MatchSnapshot,
  MatchWireSnapshot,
  PartyState,
  PlayerInputState,
  PlayerSimState,
  PlayerWireMeta,
  ServerPerfStats,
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
  onServerPerf?: (stats: ServerPerfStats) => void;
}

export interface NetClientPerf {
  connected: boolean;
  rttMs: number | null;
  jitterMs: number;
  msgsSentPerSec: number;
  msgsRecvPerSec: number;
  kbpsRecv: number;
  kbpsSent: number;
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
  private playerMetaMap = new Map<string, PlayerWireMeta>();
  private lastMatchEvent: MatchSnapshot['lastEvent'] = null;
  private msgsSentWin = 0;
  private msgsRecvWin = 0;
  private bytesSentWin = 0;
  private bytesRecvWin = 0;
  private netStatsWindowStart = performance.now();
  private lastRttMs: number | null = null;
  private jitterMs = 0;
  private cachedNetPerf: NetClientPerf = {
    connected: false,
    rttMs: null,
    jitterMs: 0,
    msgsSentPerSec: 0,
    msgsRecvPerSec: 0,
    kbpsRecv: 0,
    kbpsSent: 0,
  };
  private perfSubscribed = false;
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
        if (this.perfSubscribed) {
          this.send({ type: 'subscribe_perf', enabled: true });
        }
        resolve();
      };

      ws.onmessage = (ev) => {
        const rawStr = String(ev.data);
        this.msgsRecvWin += 1;
        this.bytesRecvWin += rawStr.length;
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(rawStr) as ServerToClientMessage;
        } catch {
          return;
        }
        if (msg.type === 'pong_rtt') {
          const rtt = Math.max(1, Date.now() - msg.t);
          if (this.lastRttMs !== null) {
            const delta = Math.abs(rtt - this.lastRttMs);
            this.jitterMs = this.jitterMs * 0.7 + delta * 0.3;
          }
          this.lastRttMs = rtt;
          this.rttMs = rtt;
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
          this.playerMetaMap.clear();
          this.lastMatchEvent = null;
          if (msg.playersMeta) {
            for (const pm of msg.playersMeta) {
              this.playerMetaMap.set(pm.id, pm);
            }
          }
          this.callbacks.onMatchStarted?.(msg.format, msg.localPlayerId);
        } else if (msg.type === 'match_snapshot') {
          this.callbacks.onSnapshot?.(msg.snapshot);
        } else if (msg.type === 'match_wire_snapshot') {
          this.callbacks.onSnapshot?.(this.hydrateWireSnapshot(msg.snapshot));
        } else if (msg.type === 'match_ended') {
          this.callbacks.onMatchEnded?.(msg.reason);
        } else if (msg.type === 'server_perf') {
          this.callbacks.onServerPerf?.(msg.stats);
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

  private hydrateWireSnapshot(wire: MatchWireSnapshot): MatchSnapshot {
    const players: PlayerSimState[] = wire.players.map((wp, idx) => {
      const meta = this.playerMetaMap.get(wp.id);
      const side: TeamSide = meta?.side ?? (idx === 0 ? 'A' : 'B');
      return {
        ...wp,
        name: meta?.name ?? wp.id,
        side,
        slotIndex: meta?.slotIndex ?? 0,
        isAI: meta?.isAI ?? false,
        difficulty: meta?.difficulty ?? 'national',
        loadout: meta?.loadout ?? {
          displayName: wp.id,
          skinTone: '#e0a984',
          hairColor: '#18181b',
          hairStyle: 'short',
          jerseyColor: side === 'A' ? '#1d4ed8' : '#dc2626',
          shortsColor: '#111827',
          shoeColor: '#f8fafc',
          racketId: 'aero-club',
        },
        staminaRegenDelay: 0,
        consecutiveSmashes: 0,
        lastSmashTime: -99,
        bufferedShot: null,
        bufferedShotTimer: 0,
        bufferedAimX: 0,
        bufferedAimZ: side === 'A' ? 4 : -4,
        bufferedPitch: -0.31,
        bufferedCharge: 0.5,
      };
    });
    if (wire.lastEvent !== undefined) {
      this.lastMatchEvent = wire.lastEvent;
    }
    return {
      ...wire,
      players,
      lastEvent: wire.lastEvent !== undefined ? wire.lastEvent : this.lastMatchEvent,
    };
  }

  public getPerfStats(): NetClientPerf {
    const now = performance.now();
    const dtSec = (now - this.netStatsWindowStart) / 1000;
    if (dtSec >= 1.0) {
      this.cachedNetPerf = {
        connected: this.connected,
        rttMs: this.rttMs,
        jitterMs: Math.round(this.jitterMs * 10) / 10,
        msgsSentPerSec: Math.round(this.msgsSentWin / dtSec),
        msgsRecvPerSec: Math.round(this.msgsRecvWin / dtSec),
        kbpsRecv: Math.round((this.bytesRecvWin / 1024 / dtSec) * 10) / 10,
        kbpsSent: Math.round((this.bytesSentWin / 1024 / dtSec) * 10) / 10,
      };
      this.msgsSentWin = 0;
      this.msgsRecvWin = 0;
      this.bytesSentWin = 0;
      this.bytesRecvWin = 0;
      this.netStatsWindowStart = now;
    } else {
      this.cachedNetPerf.connected = this.connected;
      this.cachedNetPerf.rttMs = this.rttMs;
      this.cachedNetPerf.jitterMs = Math.round(this.jitterMs * 10) / 10;
    }
    return this.cachedNetPerf;
  }

  public subscribePerf(enabled: boolean): void {
    this.perfSubscribed = enabled;
    this.send({ type: 'subscribe_perf', enabled });
  }

  private send(msg: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      const json = JSON.stringify(msg);
      this.ws.send(json);
      this.msgsSentWin += 1;
      this.bytesSentWin += json.length;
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

  public forfeitMatch(): void {
    this.send({ type: 'forfeit_match' });
  }

  public sendInput(input: PlayerInputState): void {
    this.send({ type: 'player_input', input });
  }
}
