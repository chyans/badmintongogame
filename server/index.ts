import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import {
  AVATAR_CATALOG,
  EYE_COLOR_CATALOG,
  FACE_CATALOG,
  HAIR_CATALOG,
  OUTFIT_CATALOG,
  RACKET_CATALOG,
  SHOE_CATALOG,
} from '../shared/constants.ts';
import { getCountryByCode } from '../shared/countries.ts';
import { AuthStore } from './authStore.ts';
import {
  BadmintonMatchEngine,
  type PlayerSlotConfig,
} from '../shared/matchEngine.ts';
import type {
  AIDifficulty,
  CharacterLoadout,
  ClientToServerMessage,
  MatchFormat,
  MatchSnapshot,
  MatchWirePlayer,
  MatchWireSnapshot,
  PartyMember,
  PartyState,
  PlayerWireMeta,
  ServerPerfStats,
  ServerToClientMessage,
  TeamSide,
} from '../shared/types.ts';

const PORT = Number(process.env.PORT ?? 3001);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');
const authStore = new AuthStore();

interface ConnectedClient {
  id: string;
  ws: WebSocket;
  isAlive: boolean;
  partyCode: string | null;
}

interface PartyRoom {
  code: string;
  format: MatchFormat;
  hostId: string;
  fillWithAI: boolean;
  aiDifficulty: AIDifficulty;
  members: Map<string, PartyMember>;
  engine: BadmintonMatchEngine | null;
  loopHandle: ReturnType<typeof setInterval> | null;
  actualTickHz: number;
  lastAckSeq: Map<string, number>;
  lastSentEventId: number;
}

const clients = new Map<string, ConnectedClient>();
const parties = new Map<string, PartyRoom>();
const perfSubscribers = new Set<string>();
const loopDelayMonitor = monitorEventLoopDelay({ resolution: 20 });
loopDelayMonitor.enable();
let perfMsgsIn = 0;
let perfMsgsOut = 0;
let prevCpuUsage = process.cpuUsage();
let prevPerfSampleMs = Date.now();

let nextClientSeq = 1;

function randomPartyCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return parties.has(code) ? randomPartyCode() : code;
}

function sanitizeHex(val: unknown, fallback: string): string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim()) ? val.trim() : fallback;
}

function sanitizeAvatarUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  if (AVATAR_CATALOG.some((a) => a.url === trimmed)) return trimmed;
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 120_000
  ) {
    return trimmed;
  }
  return undefined;
}

export function sanitizeLoadout(raw: Partial<CharacterLoadout> | undefined, fallbackName = 'Player'): CharacterLoadout {
  const validAvatar = sanitizeAvatarUrl(raw?.avatarUrl);
  const rawHair = raw?.hairStyle;
  const validHair =
    HAIR_CATALOG.some((h) => h.id === rawHair) || rawHair === 'short' || rawHair === 'swept'
      ? rawHair!
      : 'quiff';
  const validFace = FACE_CATALOG.some((f) => f.id === raw?.faceId)
    ? raw!.faceId!
    : FACE_CATALOG[0].id;
  const validFacialHair =
    raw?.facialHair === 'clean' ||
    raw?.facialHair === 'stubble' ||
    raw?.facialHair === 'goatee' ||
    raw?.facialHair === 'short_beard'
      ? raw.facialHair
      : 'clean';
  const validOutfit = OUTFIT_CATALOG.some((o) => o.id === raw?.outfitId)
    ? raw!.outfitId!
    : undefined;
  const matchedShoe = SHOE_CATALOG.find((s) => s.id === raw?.shoeId);
  const validShoe = matchedShoe?.id;
  const validRacket = RACKET_CATALOG.some((r) => r.id === raw?.racketId)
    ? raw!.racketId!
    : RACKET_CATALOG[0].id;
  const cleanName =
    typeof raw?.displayName === 'string'
      ? raw.displayName.trim().replace(/\s+/g, ' ').slice(0, 20)
      : '';
  return {
    displayName: cleanName || fallbackName,
    countryCode: getCountryByCode(raw?.countryCode).code,
    ...(validAvatar ? { avatarUrl: validAvatar } : {}),
    skinTone: sanitizeHex(raw?.skinTone, '#e0a984'),
    faceId: validFace,
    eyeColor: sanitizeHex(raw?.eyeColor, EYE_COLOR_CATALOG[0].hex),
    facialHair: validFacialHair,
    hairColor: sanitizeHex(raw?.hairColor, '#17181c'),
    hairStyle: validHair,
    ...(validOutfit ? { outfitId: validOutfit } : {}),
    jerseyColor: sanitizeHex(raw?.jerseyColor, '#1646b8'),
    shortsColor: sanitizeHex(raw?.shortsColor, '#0f172a'),
    ...(validShoe ? { shoeId: validShoe } : {}),
    shoeColor: sanitizeHex(raw?.shoeColor, matchedShoe?.upperColor ?? '#f1f5f9'),
    racketId: validRacket,
  };
}

function sendRaw(ws: WebSocket, json: string): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(json);
    perfMsgsOut += 1;
  }
}

function send(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
    perfMsgsOut += 1;
  }
}

const q3 = (n: number): number => Math.round(n * 1000) / 1000;

function serializeWireSnapshot(
  snap: MatchSnapshot,
  viewerSide: TeamSide | undefined,
  serverTimeMs: number,
  ackSeqs: Map<string, number>,
  includeEvent: boolean
): MatchWireSnapshot {
  const players: MatchWirePlayer[] = new Array(snap.players.length);
  for (let i = 0; i < snap.players.length; i++) {
    const p = snap.players[i];
    const hideOppSecret = Boolean(viewerSide && p.side !== viewerSide);
    const ack = !p.isAI ? ackSeqs.get(p.id) : undefined;
    players[i] = {
      id: p.id,
      pos: { x: q3(p.pos.x), y: q3(p.pos.y), z: q3(p.pos.z) },
      vel: { x: q3(p.vel.x), y: q3(p.vel.y), z: q3(p.vel.z) },
      facingYaw: q3(p.facingYaw),
      stamina: hideOppSecret ? 100 : q3(p.stamina),
      staminaTier: hideOppSecret ? 'fresh' : p.staminaTier,
      grounded: p.grounded,
      chargeActive: hideOppSecret ? false : p.chargeActive,
      chargeShotType: hideOppSecret ? null : p.chargeShotType,
      chargeHoldTime: hideOppSecret ? 0 : q3(p.chargeHoldTime),
      chargeLevel: hideOppSecret ? 0 : q3(p.chargeLevel),
      chargeZone: hideOppSecret ? 'low' : p.chargeZone,
      lastReleaseCharge: q3(p.lastReleaseCharge),
      lastReleaseZone: p.lastReleaseZone,
      lastReleaseShotType: p.lastReleaseShotType,
      lastReleasePerfect: p.lastReleasePerfect,
      lastReleaseTimer: hideOppSecret ? 0 : q3(p.lastReleaseTimer),
      splitStepTimer: q3(p.splitStepTimer),
      splitStepBoostTimer: q3(p.splitStepBoostTimer),
      splitStepCooldown: q3(p.splitStepCooldown),
      lungeTimer: q3(p.lungeTimer),
      diveTimer: q3(p.diveTimer),
      diveCooldown: q3(p.diveCooldown),
      fatigueTimer: q3(p.fatigueTimer),
      swingTimer: q3(p.swingTimer),
      swingDuration: q3(p.swingDuration),
      swingKind: p.swingKind,
      swingHand: p.swingHand,
      swingTarget: { x: q3(p.swingTarget.x), y: q3(p.swingTarget.y), z: q3(p.swingTarget.z) },
      animState: p.animState,
      animTime: q3(p.animTime),
      doublesBox: p.doublesBox,
      ...(ack !== undefined ? { ackSeq: ack } : {}),
    };
  }

  return {
    tick: snap.tick,
    time: q3(snap.time),
    serverTimeMs,
    format: snap.format,
    phase: snap.phase,
    phaseTimer: q3(snap.phaseTimer),
    rallyShots: snap.rallyShots,
    longestRally: snap.longestRally,
    fastestSmashKmh: snap.fastestSmashKmh,
    players,
    shuttle: {
      ...snap.shuttle,
      pos: { x: q3(snap.shuttle.pos.x), y: q3(snap.shuttle.pos.y), z: q3(snap.shuttle.pos.z) },
      vel: { x: q3(snap.shuttle.vel.x), y: q3(snap.shuttle.vel.y), z: q3(snap.shuttle.vel.z) },
      dir: { x: q3(snap.shuttle.dir.x), y: q3(snap.shuttle.dir.y), z: q3(snap.shuttle.dir.z) },
      timeSinceHit: q3(snap.shuttle.timeSinceHit),
      tumbleSpin: q3(snap.shuttle.tumbleSpin),
    },
    score: snap.score,
    ...(includeEvent ? { lastEvent: snap.lastEvent } : {}),
  };
}

function broadcastRoomWireSnapshot(
  room: PartyRoom,
  snap: MatchSnapshot,
  criticalEvent = false
): void {
  const serverTimeMs = Date.now();
  const curEventId = snap.lastEvent?.id ?? -1;
  const includeEvent =
    criticalEvent || curEventId !== room.lastSentEventId || snap.phase === 'match_over';
  if (includeEvent) {
    room.lastSentEventId = curEventId;
  }
  // Encode at most 2 JSON strings per tick (Team A view + Team B view) instead of N per-client copies!
  let encodedA: string | null = null;
  let encodedB: string | null = null;
  for (const [memberId, member] of room.members.entries()) {
    const c = clients.get(memberId);
    if (!c || c.ws.readyState !== WebSocket.OPEN) continue;
    // Skip redundant intermediate ticks if client's socket is temporarily congested
    if (!includeEvent && c.ws.bufferedAmount > 24576) continue;
    if (member.side === 'A') {
      if (!encodedA) {
        encodedA = JSON.stringify({
          type: 'match_wire_snapshot',
          snapshot: serializeWireSnapshot(snap, 'A', serverTimeMs, room.lastAckSeq, includeEvent),
        } satisfies ServerToClientMessage);
      }
      sendRaw(c.ws, encodedA);
    } else {
      if (!encodedB) {
        encodedB = JSON.stringify({
          type: 'match_wire_snapshot',
          snapshot: serializeWireSnapshot(snap, 'B', serverTimeMs, room.lastAckSeq, includeEvent),
        } satisfies ServerToClientMessage);
      }
      sendRaw(c.ws, encodedB);
    }
  }
}

function serializeParty(room: PartyRoom): PartyState {
  return {
    code: room.code,
    format: room.format,
    hostId: room.hostId,
    fillWithAI: room.fillWithAI,
    aiDifficulty: room.aiDifficulty,
    inMatch: room.engine !== null,
    members: Array.from(room.members.values()),
  };
}

function broadcastParty(room: PartyRoom): void {
  const msg: ServerToClientMessage = {
    type: 'party_state',
    party: serializeParty(room),
  };
  for (const memberId of room.members.keys()) {
    const c = clients.get(memberId);
    if (c) send(c.ws, msg);
  }
}

function stopRoomLoopOnly(room: PartyRoom): void {
  if (room.loopHandle) {
    clearInterval(room.loopHandle);
    room.loopHandle = null;
  }
  room.actualTickHz = 0;
}

function stopRoomMatch(room: PartyRoom): void {
  stopRoomLoopOnly(room);
  room.engine = null;
}

function removeClientFromParty(client: ConnectedClient): void {
  if (!client.partyCode) return;
  const room = parties.get(client.partyCode);
  client.partyCode = null;
  if (!room) return;

  room.members.delete(client.id);
  if (room.members.size === 0) {
    stopRoomMatch(room);
    parties.delete(room.code);
    return;
  }

  // Reassign host if needed
  if (room.hostId === client.id) {
    const nextHost = room.members.values().next().value;
    if (nextHost) {
      room.hostId = nextHost.id;
      nextHost.isHost = true;
    }
  }

  // Convert disconnected human slot to AI if match is live
  if (room.engine) {
    const simPlayer = room.engine.players.find((p) => p.id === client.id);
    if (simPlayer) {
      simPlayer.isAI = true;
      simPlayer.name = `${simPlayer.name} (AI)`;
    }
  }

  broadcastParty(room);
}

function defaultAILoadout(idx: number, side: TeamSide): CharacterLoadout {
  return {
    displayName: `Pro Bot ${idx + 1}`,
    countryCode: side === 'A' ? 'INT' : idx % 2 === 0 ? 'DEN' : 'JPN',
    skinTone: idx % 2 === 0 ? '#e0a984' : '#9c6644',
    hairColor: '#1e1b18',
    hairStyle: idx % 2 === 0 ? 'short' : 'swept',
    jerseyColor: side === 'A' ? '#1d4ed8' : '#dc2626',
    shortsColor: '#111827',
    shoeColor: '#f8fafc',
    racketId: idx % 2 === 0 ? 'aero-club' : 'voltric-pro',
  };
}

function startRoomMatch(room: PartyRoom): string | null {
  const maxPerSide = room.format === '1v1' ? 1 : 2;
  const sideA = Array.from(room.members.values()).filter((m) => m.side === 'A');
  const sideB = Array.from(room.members.values()).filter((m) => m.side === 'B');

  if (sideA.length > maxPerSide || sideB.length > maxPerSide) {
    return `Too many players on one side for ${room.format} (max ${maxPerSide} per team).`;
  }

  if (!room.fillWithAI && (sideA.length < maxPerSide || sideB.length < maxPerSide)) {
    return `Need ${maxPerSide} player(s) per team for ${room.format}, or enable "Fill Empty Slots with AI".`;
  }

  const slots: PlayerSlotConfig[] = [];

  for (let i = 0; i < maxPerSide; i++) {
    const m = sideA[i];
    if (m) {
      slots.push({
        id: m.id,
        name: m.name,
        side: 'A',
        slotIndex: i,
        isAI: false,
        difficulty: room.aiDifficulty,
        loadout: m.loadout,
      });
    } else {
      slots.push({
        id: `ai-A-${i}`,
        name: `Bot A${i + 1}`,
        side: 'A',
        slotIndex: i,
        isAI: true,
        difficulty: room.aiDifficulty,
        loadout: defaultAILoadout(i, 'A'),
      });
    }
  }

  for (let i = 0; i < maxPerSide; i++) {
    const m = sideB[i];
    if (m) {
      slots.push({
        id: m.id,
        name: m.name,
        side: 'B',
        slotIndex: i,
        isAI: false,
        difficulty: room.aiDifficulty,
        loadout: m.loadout,
      });
    } else {
      slots.push({
        id: `ai-B-${i}`,
        name: `Bot B${i + 1}`,
        side: 'B',
        slotIndex: i,
        isAI: true,
        difficulty: room.aiDifficulty,
        loadout: defaultAILoadout(i + 2, 'B'),
      });
    }
  }

  stopRoomMatch(room);
  room.lastAckSeq.clear();
  room.lastSentEventId = -2;
  room.engine = new BadmintonMatchEngine(room.format, slots);

  const playersMeta: PlayerWireMeta[] = room.engine.players.map((p) => ({
    id: p.id,
    name: p.name,
    side: p.side,
    slotIndex: p.slotIndex,
    isAI: p.isAI,
    difficulty: p.difficulty,
    loadout: p.loadout,
  }));

  for (const memberId of room.members.keys()) {
    const c = clients.get(memberId);
    if (c) {
      send(c.ws, {
        type: 'match_started',
        format: room.format,
        localPlayerId: memberId,
        playersMeta,
      });
    }
  }
  broadcastParty(room);

  // Send initial frame immediately so clients don't wait for the first interval wake
  broadcastRoomWireSnapshot(room, room.engine.getSnapshot(), true);

  let stepCount = 0;
  let lastBroadcastEventId = room.engine.lastEvent?.id ?? -1;
  let lastBroadcastPhase = room.engine.phase;
  const prevSwingTimers = room.engine.players.map((p) => p.swingTimer);
  const tickRateHz = 60;
  const dt = 1 / tickRateHz;
  const FIXED_STEP_NS = 16_666_667n;
  let prevNs = process.hrtime.bigint();
  let accumNs = 0n;
  let tickRateWindowCount = 0;
  let tickRateWindowStartMs = Date.now();
  room.actualTickHz = tickRateHz;

  room.loopHandle = setInterval(() => {
    if (!room.engine) return;
    const nowNs = process.hrtime.bigint();
    let elapsedNs = nowNs - prevNs;
    prevNs = nowNs;
    // Cap catch-up delta to 100ms to prevent spiral of death after host sleep
    if (elapsedNs > 100_000_000n) elapsedNs = 100_000_000n;
    accumNs += elapsedNs;

    let stepsThisWake = 0;
    let mustBroadcast = false;
    let criticalEvent = false;
    while (accumNs >= FIXED_STEP_NS && stepsThisWake < 4) {
      accumNs -= FIXED_STEP_NS;
      stepsThisWake += 1;
      room.engine.step(dt);
      stepCount += 1;
      tickRateWindowCount += 1;

      const curEventId = room.engine.lastEvent?.id ?? -1;
      let swingOnset = false;
      for (let i = 0; i < room.engine.players.length; i++) {
        const curSw = room.engine.players[i].swingTimer;
        if (curSw > prevSwingTimers[i] + 0.04) swingOnset = true;
        prevSwingTimers[i] = curSw;
      }

      if (
        curEventId !== lastBroadcastEventId ||
        room.engine.phase !== lastBroadcastPhase ||
        swingOnset
      ) {
        lastBroadcastEventId = curEventId;
        lastBroadcastPhase = room.engine.phase;
        mustBroadcast = true;
        criticalEvent = true;
      }
      const isActivePlay =
        room.engine.phase === 'rally' ||
        room.engine.phase === 'serve_flight' ||
        room.engine.phase === 'pre_serve';
      // 30Hz steady-state network sync + 0ms immediate flush on hits/swings/phase changes:
      // halves Render 0.5-CPU load & cellular jitter while keeping hit feedback instant!
      if ((isActivePlay && stepCount % 2 === 0) || stepCount % 6 === 0 || room.engine.phase === 'match_over') {
        mustBroadcast = true;
      }
      if (room.engine.phase === 'match_over') break;
    }

    const nowMs = Date.now();
    if (nowMs - tickRateWindowStartMs >= 1000) {
      const elapsedSec = (nowMs - tickRateWindowStartMs) / 1000;
      room.actualTickHz = Math.round((tickRateWindowCount / Math.max(0.1, elapsedSec)) * 10) / 10;
      tickRateWindowCount = 0;
      tickRateWindowStartMs = nowMs;
    }

    if (mustBroadcast) {
      broadcastRoomWireSnapshot(room, room.engine.getSnapshot(), criticalEvent);
    }
    if (room.engine.phase === 'match_over') {
      stopRoomLoopOnly(room);
    }
  }, 16);

  return null;
}

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.css', '.json', '.svg', '.glb', '.gltf']);

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
  });
  res.end(JSON.stringify(payload));
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const GZ_CACHE_DIR = path.join(os.tmpdir(), 'badmintongo-gz-cache');
const gzBuildInFlight = new Map<string, Promise<string>>();

function getOrBuildGzCache(filePath: string, size: number, mtimeMs: number): string | null {
  try {
    fs.mkdirSync(GZ_CACHE_DIR, { recursive: true });
    const safeName = `${path.basename(filePath)}.${size}.${Math.floor(mtimeMs)}.gz`;
    const cachedPath = path.join(GZ_CACHE_DIR, safeName);
    if (fs.existsSync(cachedPath)) return cachedPath;
    if (!gzBuildInFlight.has(cachedPath)) {
      const p = new Promise<string>((resolve) => {
        const tmpPath = `${cachedPath}.${process.pid}.tmp`;
        const inp = fs.createReadStream(filePath);
        const gz = zlib.createGzip({ level: 4 });
        const out = fs.createWriteStream(tmpPath);
        const cleanup = () => {
          gzBuildInFlight.delete(cachedPath);
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {
            // ignore
          }
        };
        inp.on('error', () => {
          cleanup();
          resolve('');
        });
        gz.on('error', () => {
          cleanup();
          resolve('');
        });
        out.on('error', () => {
          cleanup();
          resolve('');
        });
        out.on('finish', () => {
          try {
            fs.renameSync(tmpPath, cachedPath);
          } catch {
            // ignore concurrent rename
          }
          gzBuildInFlight.delete(cachedPath);
          resolve(cachedPath);
        });
        inp.pipe(gz).pipe(out);
      });
      gzBuildInFlight.set(cachedPath, p);
    }
  } catch {
    // fallback to live gzip stream
  }
  return null;
}

function tryServeDistFile(
  urlPath: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  headOnly = false
): boolean {
  if (!fs.existsSync(DIST_DIR)) return false;
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, rel);
  if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== path.join(DIST_DIR, 'index.html')) {
    return false;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    const ext = path.extname(rel);
    if (ext) return false;
    filePath = path.join(DIST_DIR, 'index.html');
    if (!fs.existsSync(filePath)) return false;
  }

  const stat = fs.statSync(filePath);
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, Vary: 'Accept-Encoding' });
    res.end();
    return true;
  }

  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl =
    ext === '.html'
      ? 'no-cache'
      : rel.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400';

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const shouldGzip = COMPRESSIBLE_EXTS.has(ext) && /\bgzip\b/i.test(acceptEnc);
  const cachedGzPath = shouldGzip ? getOrBuildGzCache(filePath, stat.size, stat.mtimeMs) : null;

  const headers: Record<string, string | number> = {
    'Content-Type': mime,
    'Cache-Control': cacheControl,
    ETag: etag,
    Vary: 'Accept-Encoding',
  };
  if (shouldGzip) {
    headers['Content-Encoding'] = 'gzip';
    if (cachedGzPath) {
      headers['Content-Length'] = fs.statSync(cachedGzPath).size;
    }
  } else {
    headers['Content-Length'] = stat.size;
  }

  res.writeHead(200, headers);
  if (headOnly) {
    res.end();
    return true;
  }
  if (cachedGzPath) {
    fs.createReadStream(cachedGzPath).pipe(res);
  } else if (shouldGzip) {
    fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 4 })).pipe(res);
  } else {
    fs.createReadStream(filePath).pipe(res);
  }
  return true;
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= 192 * 1024) chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? (JSON.parse(text) as T) : ({} as T));
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function bearerTokenFrom(req: http.IncomingMessage): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice(7).trim();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${PORT}`);
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    });
    res.end();
    return;
  }

  if (url.pathname === '/api/health' && method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      service: 'badminton-go-server',
      parties: parties.size,
      clients: clients.size,
    });
    return;
  }

  if (url.pathname === '/api/auth/check-username' && method === 'GET') {
    const u = url.searchParams.get('u') || '';
    const me = authStore.verifyToken(bearerTokenFrom(req));
    const check = authStore.checkUsernameAvailability(u, me?.id);
    sendJson(res, 200, check);
    return;
  }

  if (url.pathname === '/api/auth/signup' && method === 'POST') {
    const body = await readJsonBody<{
      username?: string;
      email?: string;
      password?: string;
      countryCode?: string;
      loadout?: Partial<CharacterLoadout>;
    }>(req);
    if (!body) {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }
    const result = await authStore.signUpAsync({
      username: body.username ?? '',
      email: body.email ?? '',
      password: body.password ?? '',
      countryCode: body.countryCode,
      loadout: body.loadout,
    });
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return;
    }
    sendJson(res, 201, { token: result.token, user: result.user });
    return;
  }

  if (url.pathname === '/api/auth/signin' && method === 'POST') {
    const body = await readJsonBody<{ identifier?: string; password?: string }>(req);
    if (!body) {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }
    const result = await authStore.signInAsync({
      identifier: body.identifier ?? '',
      password: body.password ?? '',
    });
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return;
    }
    sendJson(res, 200, { token: result.token, user: result.user });
    return;
  }

  if (url.pathname === '/api/auth/me' && method === 'GET') {
    const user = authStore.verifyToken(bearerTokenFrom(req));
    if (!user) {
      sendJson(res, 401, { error: 'Not authenticated.' });
      return;
    }
    sendJson(res, 200, { user });
    return;
  }

  if (url.pathname === '/api/auth/profile' && method === 'PUT') {
    const user = authStore.verifyToken(bearerTokenFrom(req));
    if (!user) {
      sendJson(res, 401, { error: 'Not authenticated.' });
      return;
    }
    const body = await readJsonBody<{
      username?: string;
      countryCode?: string;
      loadout?: Partial<CharacterLoadout>;
    }>(req);
    if (!body) {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }
    const result = authStore.updateProfile(user.id, body);
    if (!result.ok) {
      sendJson(res, result.status, { error: result.error });
      return;
    }
    sendJson(res, 200, { user: result.user });
    return;
  }

  if ((method === 'GET' || method === 'HEAD') && !url.pathname.startsWith('/api/') && tryServeDistFile(url.pathname, req, res, method === 'HEAD')) {
    return;
  }

  sendJson(res, 200, {
    ok: true,
    service: 'badminton-go-server',
    parties: parties.size,
    clients: clients.size,
  });
});

const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  (req.socket as { setNoDelay?: (on: boolean) => void } | undefined)?.setNoDelay?.(true);
  const clientId = `p-${nextClientSeq++}`;
  const client: ConnectedClient = { id: clientId, ws, isAlive: true, partyCode: null };
  clients.set(clientId, client);
  send(ws, { type: 'welcome', clientId });

  ws.on('pong', () => {
    client.isAlive = true;
  });

  ws.on('message', (raw) => {
    client.isAlive = true;
    perfMsgsIn += 1;
    let msg: ClientToServerMessage;
    try {
      msg = JSON.parse(String(raw)) as ClientToServerMessage;
    } catch {
      return;
    }

    if (msg.type === 'ping_rtt') {
      send(ws, { type: 'pong_rtt', t: msg.t });
      return;
    }

    if (msg.type === 'subscribe_perf') {
      if (msg.enabled) perfSubscribers.add(client.id);
      else perfSubscribers.delete(client.id);
      return;
    }

    if (msg.type === 'create_party') {
      removeClientFromParty(client);
      const code = randomPartyCode();
      const safeName = msg.name.trim().replace(/\s+/g, ' ').slice(0, 20) || 'Player';
      const member: PartyMember = {
        id: client.id,
        name: safeName,
        side: 'A',
        ready: true,
        isHost: true,
        loadout: sanitizeLoadout(msg.loadout, safeName),
      };
      const room: PartyRoom = {
        code,
        format: msg.format,
        hostId: client.id,
        fillWithAI: true,
        aiDifficulty: 'national',
        members: new Map([[client.id, member]]),
        engine: null,
        loopHandle: null,
        actualTickHz: 0,
        lastAckSeq: new Map(),
        lastSentEventId: -2,
      };
      parties.set(code, room);
      client.partyCode = code;
      broadcastParty(room);
      return;
    }

    if (msg.type === 'join_party') {
      const code = msg.code.trim().toUpperCase();
      const room = parties.get(code);
      if (!room) {
        send(ws, { type: 'error', message: `Party "${code}" not found.` });
        return;
      }
      if (room.engine) {
        send(ws, { type: 'error', message: 'Match already in progress in that party.' });
        return;
      }
      const maxTotal = room.format === '1v1' ? 2 : 4;
      if (room.members.size >= maxTotal) {
        send(ws, { type: 'error', message: `Party is full for ${room.format}.` });
        return;
      }
      removeClientFromParty(client);

      const countA = Array.from(room.members.values()).filter((m) => m.side === 'A').length;
      const countB = Array.from(room.members.values()).filter((m) => m.side === 'B').length;
      const assignedSide: TeamSide = countB <= countA ? 'B' : 'A';
      const safeName = msg.name.trim().replace(/\s+/g, ' ').slice(0, 20) || 'Player';

      room.members.set(client.id, {
        id: client.id,
        name: safeName,
        side: assignedSide,
        ready: false,
        isHost: false,
        loadout: sanitizeLoadout(msg.loadout, safeName),
      });
      client.partyCode = code;
      broadcastParty(room);
      return;
    }

    if (msg.type === 'leave_party') {
      removeClientFromParty(client);
      send(ws, { type: 'party_left' });
      return;
    }

    const room = client.partyCode ? parties.get(client.partyCode) : null;
    if (!room) return;
    const member = room.members.get(client.id);
    if (!member) return;

    if (msg.type === 'set_team') {
      member.side = msg.side;
      broadcastParty(room);
    } else if (msg.type === 'set_format' && room.hostId === client.id) {
      room.format = msg.format;
      broadcastParty(room);
    } else if (msg.type === 'set_fill_ai' && room.hostId === client.id) {
      room.fillWithAI = msg.fillWithAI;
      room.aiDifficulty = msg.difficulty;
      broadcastParty(room);
    } else if (msg.type === 'set_ready') {
      member.ready = msg.ready;
      broadcastParty(room);
    } else if (msg.type === 'update_loadout') {
      member.loadout = sanitizeLoadout(msg.loadout, member.name);
      member.name = member.loadout.displayName;
      broadcastParty(room);
    } else if (msg.type === 'start_match' && room.hostId === client.id) {
      const err = startRoomMatch(room);
      if (err) {
        send(ws, { type: 'error', message: err });
      }
    } else if (msg.type === 'return_to_lobby' && room.hostId === client.id) {
      stopRoomMatch(room);
      for (const m of room.members.keys()) {
        const c = clients.get(m);
        if (c) send(c.ws, { type: 'match_ended', reason: 'Host returned party to lobby' });
      }
      broadcastParty(room);
    } else if (msg.type === 'forfeit_match' && room.engine) {
      if (room.engine.forfeitMatch(client.id)) {
        broadcastRoomWireSnapshot(room, room.engine.getSnapshot(), true);
        stopRoomLoopOnly(room);
      }
    } else if (msg.type === 'player_input' && room.engine) {
      room.lastAckSeq.set(client.id, msg.input.seq);
      // Authoritative fairness: prevent clients from forging arbitrary shotCharge values;
      // server accumulates charge purely from chargingShot hold ticks at 60Hz!
      room.engine.setPlayerInput(client.id, {
        ...msg.input,
        shotCharge: 0.45,
      });
    }
  });

  ws.on('close', () => {
    perfSubscribers.delete(clientId);
    removeClientFromParty(client);
    clients.delete(clientId);
  });
});

// Dev-only telemetry sampler: zero overhead unless a client actively subscribes
setInterval(() => {
  const nowMs = Date.now();
  const dtSec = Math.max(0.1, (nowMs - prevPerfSampleMs) / 1000);
  const cpuDelta = process.cpuUsage(prevCpuUsage);
  prevCpuUsage = process.cpuUsage();
  prevPerfSampleMs = nowMs;
  const msgsInPerSec = Math.round(perfMsgsIn / dtSec);
  const msgsOutPerSec = Math.round(perfMsgsOut / dtSec);
  perfMsgsIn = 0;
  perfMsgsOut = 0;

  if (perfSubscribers.size === 0) {
    loopDelayMonitor.reset();
    return;
  }

  let activeMatches = 0;
  let tickSum = 0;
  for (const r of parties.values()) {
    if (r.engine && r.loopHandle) {
      activeMatches += 1;
      tickSum += r.actualTickHz || 60;
    }
  }
  const mem = process.memoryUsage();
  const cpuPct = Math.round(((cpuDelta.user + cpuDelta.system) / (dtSec * 1_000_000)) * 1000) / 10;
  const lagMs = Math.round((loopDelayMonitor.mean / 1e6) * 100) / 100;
  loopDelayMonitor.reset();

  const stats: ServerPerfStats = {
    tickHz: activeMatches > 0 ? Math.round((tickSum / activeMatches) * 10) / 10 : 0,
    cpuPct,
    rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
    heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
    eventLoopLagMs: Math.max(0, lagMs),
    connections: clients.size,
    activeParties: parties.size,
    activeMatches,
    msgsInPerSec,
    msgsOutPerSec,
  };
  const payload = JSON.stringify({ type: 'server_perf', stats } satisfies ServerToClientMessage);
  for (const subId of perfSubscribers) {
    const c = clients.get(subId);
    if (c && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(payload);
    } else {
      perfSubscribers.delete(subId);
    }
  }
}, 1000).unref();

// Only start listening & heartbeat when launched as a server process (safe to import sanitizeLoadout in tests)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Keep idle WebSocket connections alive across cloud proxies / Cloudflare tunnels & prune dropped peers
  setInterval(() => {
    for (const client of clients.values()) {
      if (!client.isAlive) {
        client.ws.terminate();
        continue;
      }
      client.isAlive = false;
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      }
    }
  }, 25000).unref();

  server.listen(PORT, () => {
    console.log(`[Badminton GO Server] listening on http://localhost:${PORT} (ws://localhost:${PORT}/ws)`);
  });
}
