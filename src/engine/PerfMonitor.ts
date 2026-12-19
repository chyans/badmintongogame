import type { ServerPerfStats } from '@shared/types.ts';
import type { NetClientPerf } from '../network/MultiplayerClient.ts';
import type { GraphicsQuality } from './GraphicsPipeline.ts';

export interface ClientRenderStats {
  calls: number;
  triangles: number;
  quality: GraphicsQuality;
  resolutionScale: number;
  pixelRatio: number;
  interpDelayMs: number;
  onlineBufferLen: number;
}

const DEV_PERF_STORAGE_KEY = 'bgo_dev_perf';

export function isDevPerfCapable(): boolean {
  if (typeof window === 'undefined') return false;
  if ((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV) return true;
  try {
    const qs = new URLSearchParams(window.location.search);
    if (qs.get('devperf') === '1') return true;
    if (localStorage.getItem(DEV_PERF_STORAGE_KEY) === '1') return true;
  } catch {
    // ignore storage errors
  }
  return false;
}

/**
 * Development-only real-time performance dashboard.
 * Completely hidden from normal production players unless explicitly enabled in dev/debug mode.
 */
export class PerfMonitor {
  public readonly capable: boolean;
  public enabled = false;

  private rootEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private onToggleCallback?: (enabled: boolean) => void;

  private readonly maxSamples = 120;
  private frameDeltas = new Float32Array(120);
  private sampleCount = 0;
  private sampleHead = 0;
  private lastUiFlushMs = 0;
  private serverStats: ServerPerfStats | null = null;

  constructor(onToggle?: (enabled: boolean) => void) {
    this.capable = isDevPerfCapable();
    this.onToggleCallback = onToggle;
    if (!this.capable || typeof document === 'undefined') return;

    this.mountDom();
    try {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('devperf') === '1' || localStorage.getItem(DEV_PERF_STORAGE_KEY) === '1') {
        this.setEnabled(true);
      }
    } catch {
      // ignore
    }
  }

  private mountDom(): void {
    const el = document.createElement('aside');
    el.id = 'dev-perf-panel';
    el.className = 'dev-perf-panel hidden';
    el.innerHTML = `
      <div class="dev-perf-head">
        <span>DEV PERF MONITOR (F3)</span>
        <button id="dev-perf-close" type="button" title="Hide Performance Monitor">×</button>
      </div>
      <div id="dev-perf-body" class="dev-perf-body"></div>
    `;
    document.body.appendChild(el);
    this.rootEl = el;
    this.bodyEl = el.querySelector('#dev-perf-body');
    el.querySelector('#dev-perf-close')?.addEventListener('click', () => this.setEnabled(false));
  }

  public setEnabled(v: boolean): void {
    if (!this.capable) return;
    this.enabled = v;
    if (this.rootEl) {
      this.rootEl.classList.toggle('hidden', !v);
    }
    try {
      if (v) localStorage.setItem(DEV_PERF_STORAGE_KEY, '1');
      else localStorage.removeItem(DEV_PERF_STORAGE_KEY);
    } catch {
      // ignore
    }
    this.onToggleCallback?.(v);
  }

  public toggle(): void {
    if (!this.capable) return;
    this.setEnabled(!this.enabled);
  }

  public setServerStats(stats: ServerPerfStats): void {
    this.serverStats = stats;
  }

  public recordFrame(
    frameMs: number,
    nowMs: number,
    render: ClientRenderStats,
    net: NetClientPerf | null,
    isOnline: boolean
  ): void {
    this.frameDeltas[this.sampleHead] = frameMs;
    this.sampleHead = (this.sampleHead + 1) % this.maxSamples;
    if (this.sampleCount < this.maxSamples) this.sampleCount += 1;

    if (!this.capable || !this.enabled || !this.bodyEl) return;
    if (nowMs - this.lastUiFlushMs < 250) return;
    this.lastUiFlushMs = nowMs;

    let sum = 0;
    let maxMs = 0;
    for (let i = 0; i < this.sampleCount; i++) {
      const v = this.frameDeltas[i];
      sum += v;
      if (v > maxMs) maxMs = v;
    }
    const avgMs = sum / Math.max(1, this.sampleCount);
    const curFps = frameMs > 0.1 ? Math.round(1000 / frameMs) : 0;
    const avgFps = avgMs > 0.1 ? Math.round(1000 / avgMs) : 0;
    const minFps = maxMs > 0.1 ? Math.round(1000 / maxMs) : 0;

    const perfMem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const heapMb = perfMem ? `${(perfMem.usedJSHeapSize / (1024 * 1024)).toFixed(1)} MB` : 'n/a';

    const netRows =
      net && (isOnline || net.connected)
        ? `
          <div class="dp-sep">MULTIPLAYER NET</div>
          <div class="dp-row"><span>Status / Ping</span><strong>${net.connected ? `${net.rttMs ?? '--'} ms` : 'OFFLINE'} (Jit ${net.jitterMs.toFixed(1)}ms)</strong></div>
          <div class="dp-row"><span>Interp Buffer</span><strong>${isOnline ? `${Math.round(render.interpDelayMs)}ms (${render.onlineBufferLen}f)` : 'SOLO 60Hz'}</strong></div>
          <div class="dp-row"><span>WS In / Out</span><strong>${net.msgsRecvPerSec}/s (${net.kbpsRecv} KB/s) • ${net.msgsSentPerSec}/s</strong></div>
        `
        : '';

    const srv = this.serverStats;
    const srvRows = srv
      ? `
        <div class="dp-sep">SERVER TELEMETRY</div>
        <div class="dp-row"><span>Tick / EvLoop</span><strong>${srv.tickHz} Hz • Lag ${srv.eventLoopLagMs}ms</strong></div>
        <div class="dp-row"><span>CPU / RSS</span><strong>${srv.cpuPct}% • ${srv.rssMb} MB (Heap ${srv.heapUsedMb} MB)</strong></div>
        <div class="dp-row"><span>Room Load</span><strong>${srv.connections} conn • ${srv.activeMatches}/${srv.activeParties} active</strong></div>
      `
      : '';

    this.bodyEl.innerHTML = `
      <div class="dp-sep">CLIENT RENDER (${render.quality.toUpperCase()} • ${Math.round(render.resolutionScale * 100)}%)</div>
      <div class="dp-row"><span>FPS (Cur / Avg / Min)</span><strong class="${avgFps >= 55 ? 'ok' : avgFps >= 40 ? 'warn' : 'bad'}">${curFps} / ${avgFps} / ${minFps}</strong></div>
      <div class="dp-row"><span>Frame Time</span><strong>${frameMs.toFixed(1)} ms (Max ${maxMs.toFixed(1)}ms)</strong></div>
      <div class="dp-row"><span>Draw Calls / Tris</span><strong>${render.calls} • ${(render.triangles / 1000).toFixed(1)}k</strong></div>
      <div class="dp-row"><span>DPR / JS Heap</span><strong>${render.pixelRatio.toFixed(2)} • ${heapMb}</strong></div>
      ${netRows}
      ${srvRows}
    `;
  }
}
