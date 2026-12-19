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

const scratchPos = { x: 0, y: 0, z: 0 };
const scratchVel = { x: 0, y: 0, z: 0 };
const scratchDir = { x: 0, y: 0, z: 1 };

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
    scratchShuttle.pos = scratchPos;
    scratchShuttle.vel = scratchVel;
    scratchShuttle.dir = scratchDir;
    if (sameFlight || (!sa.active && !sb.active && sa.waitingForServe && sb.waitingForServe)) {
      scratchShuttle.pos.x = lerp(sa.pos.x, sb.pos.x, t);
      scratchShuttle.pos.y = lerp(sa.pos.y, sb.pos.y, t);
      scratchShuttle.pos.z = lerp(sa.pos.z, sb.pos.z, t);
      scratchShuttle.vel.x = lerp(sa.vel.x, sb.vel.x, t);
      scratchShuttle.vel.y = lerp(sa.vel.y, sb.vel.y, t);
      scratchShuttle.vel.z = lerp(sa.vel.z, sb.vel.z, t);
      scratchShuttle.dir.x = lerp(sa.dir.x, sb.dir.x, t);
      scratchShuttle.dir.y = lerp(sa.dir.y, sb.dir.y, t);
      scratchShuttle.dir.z = lerp(sa.dir.z, sb.dir.z, t);
      scratchShuttle.timeSinceHit = lerp(sa.timeSinceHit, sb.timeSinceHit, t);
    } else {
      scratchShuttle.pos.x = sSrc.pos.x;
      scratchShuttle.pos.y = sSrc.pos.y;
      scratchShuttle.pos.z = sSrc.pos.z;
      scratchShuttle.vel.x = sSrc.vel.x;
      scratchShuttle.vel.y = sSrc.vel.y;
      scratchShuttle.vel.z = sSrc.vel.z;
      scratchShuttle.dir.x = sSrc.dir.x;
      scratchShuttle.dir.y = sSrc.dir.y;
      scratchShuttle.dir.z = sSrc.dir.z;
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
  simMs: number;
  recvMs: number;
  snap: MatchSnapshot;
}

/**
 * Adaptive snapshot jitter buffer & monotonic time-dilated physics interpolator for
 * butter-smooth 60/120/144 FPS online multiplayer even over high-jitter internet connections.
 */
export class OnlineSnapshotBuffer {
  private entries: BufferedSnapshot[] = [];
  private clockOffsetMs: number | null = null;
  private prevRecvMs = 0;
  private prevSimMs = 0;
  private arrivalJitterMs = 4;
  private playheadSimMs: number | null = null;
  private prevSampleNowMs: number | null = null;
  public interpDelayMs = 48;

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
    this.prevSimMs = 0;
    this.arrivalJitterMs = 4;
    this.playheadSimMs = null;
    this.prevSampleNowMs = null;
    this.interpDelayMs = 48;
  }

  public get bufferLength(): number {
    return this.entries.length;
  }

  public push(snap: MatchSnapshot, recvMs: number): void {
    // Anchor strictly to authoritative monotonic simulation clock (snap.time * 1000) so server OS timer
    // wake jitter on shared cloud CPUs never distorts physical velocity during interpolation.
    const simMs = snap.time > 0 || this.entries.length === 0 ? snap.time * 1000 : (snap.serverTimeMs ?? snap.time * 1000);
    const rawOffset = recvMs - simMs;

    if (this.clockOffsetMs === null) {
      this.clockOffsetMs = rawOffset;
    } else {
      // Smoothly converge toward the lowest-latency baseline without sudden backward/forward snaps
      const rate = rawOffset < this.clockOffsetMs ? 0.08 : 0.018;
      this.clockOffsetMs += (rawOffset - this.clockOffsetMs) * rate;
    }

    if (this.prevRecvMs > 0) {
      const dRecv = recvMs - this.prevRecvMs;
      const dSim = simMs - this.prevSimMs;
      if (dSim > 0 && dSim < 220) {
        const j = Math.abs(dRecv - dSim);
        // Fast attack on jitter spikes, gentle decay so buffer margin stays resilient on internet Wi-Fi/4G
        const jWeight = j > this.arrivalJitterMs ? 0.25 : 0.05;
        this.arrivalJitterMs = this.arrivalJitterMs * (1 - jWeight) + j * jWeight;
        const targetDelay = Math.max(50, Math.min(120, 46 + this.arrivalJitterMs * 1.45));
        this.interpDelayMs += (targetDelay - this.interpDelayMs) * 0.14;
      }
    }
    this.prevRecvMs = recvMs;
    this.prevSimMs = simMs;

    // Insert in order; handle match clock reset cleanly if simMs restarts
    const last = this.entries[this.entries.length - 1];
    if (last && simMs < last.simMs - 500) {
      this.reset();
      this.clockOffsetMs = rawOffset;
      this.prevRecvMs = recvMs;
      this.prevSimMs = simMs;
    } else if (last && simMs < last.simMs) {
      return;
    } else if (last && Math.abs(simMs - last.simMs) < 0.05) {
      last.snap = snap;
      last.recvMs = recvMs;
      return;
    }

    this.entries.push({ simMs, recvMs, snap });
    if (this.entries.length > 16) {
      this.entries.shift();
    }
  }

  public sample(nowMs: number): MatchSnapshot | null {
    const len = this.entries.length;
    if (len === 0) return null;
    if (len === 1 || this.clockOffsetMs === null) {
      return this.entries[len - 1].snap;
    }

    const targetSimMs = nowMs - this.clockOffsetMs - this.interpDelayMs;
    if (this.playheadSimMs === null || this.prevSampleNowMs === null) {
      this.playheadSimMs = targetSimMs;
      this.prevSampleNowMs = nowMs;
    } else {
      const dtMs = Math.max(0, Math.min(100, nowMs - this.prevSampleNowMs));
      this.prevSampleNowMs = nowMs;
      const driftMs = targetSimMs - this.playheadSimMs;
      if (Math.abs(driftMs) > 220) {
        this.playheadSimMs = targetSimMs;
      } else {
        // Monotonic time-dilation: smoothly stretch/compress playback speed (0.90x..1.12x) without ever stepping backward
        const rate = Math.max(0.9, Math.min(1.12, 1 + driftMs * 0.0045));
        this.playheadSimMs += dtMs * rate;
      }
    }

    const renderSimMs = this.playheadSimMs;

    // Keep at least one frame before renderSimMs for interpolation
    while (this.entries.length >= 3 && this.entries[1].simMs <= renderSimMs) {
      this.entries.shift();
    }

    const first = this.entries[0];
    const second = this.entries[1];
    if (second && renderSimMs <= second.simMs) {
      const span = Math.max(1, second.simMs - first.simMs);
      const t = Math.max(0, Math.min(1, (renderSimMs - first.simMs) / span));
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
    const overshootSec = Math.max(0, Math.min(0.08, (renderSimMs - newest.simMs) / 1000));
    if (overshootSec <= 0.002) return newest.snap;

    const src = newest.snap;
    const players: PlayerSimState[] = [];
    const pLead = Math.min(0.055, overshootSec) * 0.85;
    for (let i = 0; i < src.players.length; i++) {
      const p = src.players[i];
      let dst = this.scratchPlayers[i];
      if (!dst) {
        dst = { ...p, pos: { ...p.pos }, vel: { ...p.vel }, swingTarget: { ...p.swingTarget } };
        this.scratchPlayers[i] = dst;
      } else {
        const dPos = dst.pos;
        const dVel = dst.vel;
        const dSw = dst.swingTarget;
        Object.assign(dst, p);
        dst.pos = dPos;
        dst.vel = dVel;
        dst.swingTarget = dSw;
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

    const sPos = this.scratchShuttle.pos;
    const sVel = this.scratchShuttle.vel;
    const sDir = this.scratchShuttle.dir;
    Object.assign(this.scratchShuttle, src.shuttle);
    this.scratchShuttle.pos = sPos;
    this.scratchShuttle.vel = sVel;
    this.scratchShuttle.dir = sDir;
    sPos.x = src.shuttle.pos.x;
    sPos.y = src.shuttle.pos.y;
    sPos.z = src.shuttle.pos.z;
    sVel.x = src.shuttle.vel.x;
    sVel.y = src.shuttle.vel.y;
    sVel.z = src.shuttle.vel.z;
    sDir.x = src.shuttle.dir.x;
    sDir.y = src.shuttle.dir.y;
    sDir.z = src.shuttle.dir.z;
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
