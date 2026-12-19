import { stepShuttlePhysics } from '@shared/physics.ts';
import type { MatchSnapshot, PlayerSimState, ShuttleSimState } from '@shared/types.ts';

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpYaw(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Smoothly interpolates two authoritative MatchSnapshots without allocating per-frame garbage.
 */
export function interpolateSnapshots(
  a: MatchSnapshot,
  b: MatchSnapshot,
  tRaw: number,
  scratchPlayers: PlayerSimState[],
  scratchShuttle: ShuttleSimState
): MatchSnapshot {
  const t = Math.max(0, Math.min(1, tRaw));
  const useLatestDiscrete = t >= 0.5;
  const players: PlayerSimState[] = [];

  for (let i = 0; i < b.players.length; i++) {
    const pb = b.players[i];
    const pa = a.players[i]?.id === pb.id ? a.players[i] : a.players.find((x) => x.id === pb.id) ?? pb;
    let dst = scratchPlayers[i];
    if (!dst) {
      dst = {
        ...pb,
        pos: { ...pb.pos },
        vel: { ...pb.vel },
        swingTarget: { ...pb.swingTarget },
      };
      scratchPlayers[i] = dst;
    }

    dst.id = pb.id;
    dst.name = pb.name;
    dst.side = pb.side;
    dst.slotIndex = pb.slotIndex;
    dst.isAI = pb.isAI;
    dst.difficulty = pb.difficulty;
    dst.loadout = pb.loadout;
    dst.doublesBox = pb.doublesBox;

    dst.pos.x = lerp(pa.pos.x, pb.pos.x, t);
    dst.pos.y = lerp(pa.pos.y, pb.pos.y, t);
    dst.pos.z = lerp(pa.pos.z, pb.pos.z, t);
    dst.vel.x = lerp(pa.vel.x, pb.vel.x, t);
    dst.vel.y = lerp(pa.vel.y, pb.vel.y, t);
    dst.vel.z = lerp(pa.vel.z, pb.vel.z, t);
    dst.facingYaw = lerpYaw(pa.facingYaw, pb.facingYaw, t);

    dst.stamina = lerp(pa.stamina, pb.stamina, t);
    dst.staminaTier = useLatestDiscrete ? pb.staminaTier : pa.staminaTier;
    dst.grounded = useLatestDiscrete ? pb.grounded : pa.grounded;

    dst.chargeActive = pb.chargeActive;
    dst.chargeShotType = pb.chargeShotType;
    dst.chargeHoldTime = lerp(pa.chargeHoldTime, pb.chargeHoldTime, t);
    dst.chargeLevel = pb.chargeActive && pa.chargeActive ? lerp(pa.chargeLevel, pb.chargeLevel, t) : pb.chargeLevel;
    dst.chargeZone = pb.chargeZone;
    dst.lastReleaseCharge = pb.lastReleaseCharge;
    dst.lastReleaseZone = pb.lastReleaseZone;
    dst.lastReleaseShotType = pb.lastReleaseShotType;
    dst.lastReleasePerfect = pb.lastReleasePerfect;
    dst.lastReleaseTimer = pb.lastReleaseTimer;

    dst.splitStepTimer = pb.splitStepTimer > pa.splitStepTimer ? pb.splitStepTimer : lerp(pa.splitStepTimer, pb.splitStepTimer, t);
    dst.splitStepBoostTimer = pb.splitStepBoostTimer;
    dst.splitStepCooldown = pb.splitStepCooldown;
    dst.lungeTimer = pb.lungeTimer > pa.lungeTimer ? pb.lungeTimer : lerp(pa.lungeTimer, pb.lungeTimer, t);
    dst.diveTimer = pb.diveTimer > pa.diveTimer ? pb.diveTimer : lerp(pa.diveTimer, pb.diveTimer, t);
    dst.diveCooldown = pb.diveCooldown;
    dst.fatigueTimer = lerp(pa.fatigueTimer, pb.fatigueTimer, t);

    // Handle fresh swing onset cleanly without backwards timer blending
    if (pb.swingTimer > pa.swingTimer + 0.05) {
      dst.swingTimer = pb.swingTimer;
      dst.swingDuration = pb.swingDuration;
      dst.swingKind = pb.swingKind;
      dst.swingHand = pb.swingHand;
      dst.swingTarget.x = pb.swingTarget.x;
      dst.swingTarget.y = pb.swingTarget.y;
      dst.swingTarget.z = pb.swingTarget.z;
    } else {
      const ref = pa.swingTimer > 0 && pb.swingTimer <= 0 && t < 0.85 ? pa : pb;
      dst.swingTimer = lerp(pa.swingTimer, pb.swingTimer, t);
      dst.swingDuration = ref.swingDuration;
      dst.swingKind = ref.swingKind;
      dst.swingHand = ref.swingHand;
      dst.swingTarget.x = lerp(pa.swingTarget.x, pb.swingTarget.x, t);
      dst.swingTarget.y = lerp(pa.swingTarget.y, pb.swingTarget.y, t);
      dst.swingTarget.z = lerp(pa.swingTarget.z, pb.swingTarget.z, t);
    }

    dst.animState = useLatestDiscrete ? pb.animState : pa.animState;
    dst.animTime = lerp(pa.animTime, pb.animTime, t);
    players.push(dst);
  }

  const sa = a.shuttle;
  const sb = b.shuttle;
  const sameFlight =
    sa.active &&
    sb.active &&
    sa.lastHitBy === sb.lastHitBy &&
    sa.lastHitSide === sb.lastHitSide &&
    sa.clippedNet === sb.clippedNet &&
    sb.timeSinceHit >= sa.timeSinceHit;

  const sSrc = sameFlight || useLatestDiscrete ? sb : sa;
  Object.assign(scratchShuttle, sSrc);
  if (sameFlight || (!sa.active && !sb.active && sa.waitingForServe && sb.waitingForServe)) {
    scratchShuttle.pos = {
      x: lerp(sa.pos.x, sb.pos.x, t),
      y: lerp(sa.pos.y, sb.pos.y, t),
      z: lerp(sa.pos.z, sb.pos.z, t),
    };
    scratchShuttle.vel = {
      x: lerp(sa.vel.x, sb.vel.x, t),
      y: lerp(sa.vel.y, sb.vel.y, t),
      z: lerp(sa.vel.z, sb.vel.z, t),
    };
    scratchShuttle.dir = {
      x: lerp(sa.dir.x, sb.dir.x, t),
      y: lerp(sa.dir.y, sb.dir.y, t),
      z: lerp(sa.dir.z, sb.dir.z, t),
    };
    scratchShuttle.timeSinceHit = lerp(sa.timeSinceHit, sb.timeSinceHit, t);
  } else {
    scratchShuttle.pos = { ...sSrc.pos };
    scratchShuttle.vel = { ...sSrc.vel };
    scratchShuttle.dir = { ...sSrc.dir };
  }

  return {
    tick: b.tick,
    time: lerp(a.time, b.time, t),
    serverTimeMs: b.serverTimeMs,
    format: b.format,
    phase: b.phase,
    phaseTimer: b.phaseTimer,
    rallyShots: b.rallyShots,
    longestRally: b.longestRally,
    fastestSmashKmh: b.fastestSmashKmh,
    players,
    shuttle: scratchShuttle,
    score: b.score,
    lastEvent: b.lastEvent,
  };
}

interface BufferedSnapshot {
  serverMs: number;
  recvMs: number;
  snap: MatchSnapshot;
}

/**
 * Adaptive snapshot jitter buffer & dead-reckoning shuttle extrapolator for butter-smooth
 * 60/120/144 FPS online multiplayer regardless of network jitter.
 */
export class OnlineSnapshotBuffer {
  private entries: BufferedSnapshot[] = [];
  private clockOffsetMs: number | null = null;
  private prevRecvMs = 0;
  private prevServerMs = 0;
  private arrivalJitterMs = 4;
  public interpDelayMs = 40;

  private scratchPlayers: PlayerSimState[] = [];
  private scratchShuttle: ShuttleSimState = {
    pos: { x: 0, y: 1.05, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    dir: { x: 0, y: 0, z: 1 },
    active: false,
    inPlay: false,
    waitingForServe: true,
    isServeShot: false,
    timeSinceHit: 0,
    tumbleSpin: 0,
    lastHitBy: null,
    lastHitSide: null,
    lastShotType: null,
    lastHitSpeedKmh: 0,
    clippedNet: false,
  };

  public reset(): void {
    this.entries.length = 0;
    this.clockOffsetMs = null;
    this.prevRecvMs = 0;
    this.prevServerMs = 0;
    this.arrivalJitterMs = 4;
    this.interpDelayMs = 40;
  }

  public get bufferLength(): number {
    return this.entries.length;
  }

  public push(snap: MatchSnapshot, recvMs: number): void {
    const serverMs = snap.serverTimeMs ?? snap.time * 1000;
    const rawOffset = recvMs - serverMs;

    if (this.clockOffsetMs === null) {
      this.clockOffsetMs = rawOffset;
    } else {
      // Track lowest-latency clock offset rapidly while resisting spike upward jumps
      const rate = rawOffset < this.clockOffsetMs ? 0.25 : 0.04;
      this.clockOffsetMs += (rawOffset - this.clockOffsetMs) * rate;
    }

    if (this.prevRecvMs > 0) {
      const dRecv = recvMs - this.prevRecvMs;
      const dSrv = serverMs - this.prevServerMs;
      if (dSrv > 0 && dSrv < 200) {
        const j = Math.abs(dRecv - dSrv);
        this.arrivalJitterMs = this.arrivalJitterMs * 0.82 + j * 0.18;
        this.interpDelayMs = Math.max(36, Math.min(82, 36 + this.arrivalJitterMs * 1.35));
      }
    }
    this.prevRecvMs = recvMs;
    this.prevServerMs = serverMs;

    // Insert in order, ignore stale out-of-order packets
    const last = this.entries[this.entries.length - 1];
    if (last && serverMs < last.serverMs) return;
    if (last && serverMs === last.serverMs) {
      last.snap = snap;
      last.recvMs = recvMs;
      return;
    }

    this.entries.push({ serverMs, recvMs, snap });
    if (this.entries.length > 10) {
      this.entries.shift();
    }
  }

  public sample(nowMs: number): MatchSnapshot | null {
    const len = this.entries.length;
    if (len === 0) return null;
    if (len === 1 || this.clockOffsetMs === null) {
      return this.entries[len - 1].snap;
    }

    const renderServerMs = nowMs - this.clockOffsetMs - this.interpDelayMs;

    // Keep at least one frame before renderServerMs for interpolation
    while (this.entries.length >= 3 && this.entries[1].serverMs <= renderServerMs) {
      this.entries.shift();
    }

    const first = this.entries[0];
    const second = this.entries[1];
    if (second && renderServerMs <= second.serverMs) {
      const span = Math.max(1, second.serverMs - first.serverMs);
      const t = Math.max(0, Math.min(1, (renderServerMs - first.serverMs) / span));
      return interpolateSnapshots(
        first.snap,
        second.snap,
        t,
        this.scratchPlayers,
        this.scratchShuttle
      );
    }

    // Packet jitter overshoot past newest snapshot: dead-reckon shuttle via exact physics & nudge players smoothly!
    const newest = this.entries[this.entries.length - 1];
    const overshootSec = Math.max(0, Math.min(0.08, (renderServerMs - newest.serverMs) / 1000));
    if (overshootSec <= 0.002) return newest.snap;

    const src = newest.snap;
    const players: PlayerSimState[] = [];
    const pLead = Math.min(0.055, overshootSec);
    for (let i = 0; i < src.players.length; i++) {
      const p = src.players[i];
      let dst = this.scratchPlayers[i];
      if (!dst) {
        dst = { ...p, pos: { ...p.pos }, vel: { ...p.vel }, swingTarget: { ...p.swingTarget } };
        this.scratchPlayers[i] = dst;
      } else {
        Object.assign(dst, p);
        dst.pos.x = p.pos.x;
        dst.pos.y = p.pos.y;
        dst.pos.z = p.pos.z;
        dst.vel.x = p.vel.x;
        dst.vel.y = p.vel.y;
        dst.vel.z = p.vel.z;
        dst.swingTarget.x = p.swingTarget.x;
        dst.swingTarget.y = p.swingTarget.y;
        dst.swingTarget.z = p.swingTarget.z;
      }
      dst.pos.x += dst.vel.x * pLead;
      dst.pos.z += dst.vel.z * pLead;
      if (dst.swingTimer > 0) dst.swingTimer = Math.max(0, dst.swingTimer - overshootSec);
      dst.animTime += overshootSec;
      players.push(dst);
    }

    Object.assign(this.scratchShuttle, src.shuttle);
    this.scratchShuttle.pos = { ...src.shuttle.pos };
    this.scratchShuttle.vel = { ...src.shuttle.vel };
    this.scratchShuttle.dir = { ...src.shuttle.dir };
    if (this.scratchShuttle.active && !this.scratchShuttle.waitingForServe) {
      stepShuttlePhysics(this.scratchShuttle, overshootSec);
    }

    return {
      ...src,
      time: src.time + overshootSec,
      players,
      shuttle: this.scratchShuttle,
    };
  }
}
