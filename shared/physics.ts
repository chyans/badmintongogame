import { COURT, PHYSICS } from './constants.ts';
import type { ShuttleSimState, Vec3 } from './types.ts';

export function netHeightAtX(x: number): number {
  const clamped = Math.min(1, Math.abs(x) / COURT.DOUBLES_HALF_WIDTH);
  // Subtle catenary sag from 1.55m at posts to 1.524m at center
  return (
    COURT.NET_CENTER_HEIGHT +
    (COURT.NET_POST_HEIGHT - COURT.NET_CENTER_HEIGHT) * clamped * clamped
  );
}

export interface ShuttleStepOutcome {
  hitFloor: boolean;
  floorPos: Vec3 | null;
  hitNetSolid: boolean;
  grazedNetTape: boolean;
  crossedNet: boolean;
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: -1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

/**
 * Advances the shuttlecock state by `dt` using 240Hz substeps for exact
 * quadratic drag, turnaround flip dynamics, net-tape grazes, and floor hits.
 */
export function stepShuttlePhysics(
  shuttle: ShuttleSimState,
  dt: number
): ShuttleStepOutcome {
  const outcome: ShuttleStepOutcome = {
    hitFloor: false,
    floorPos: null,
    hitNetSolid: false,
    grazedNetTape: false,
    crossedNet: false,
  };

  if (!shuttle.active || shuttle.waitingForServe) {
    return outcome;
  }

  const baseDragCoeff =
    (0.5 * PHYSICS.AIR_DENSITY * PHYSICS.SHUTTLE_DRAG_FACTOR) /
    PHYSICS.SHUTTLE_MASS;

  let remaining = Math.min(dt, 0.05);
  while (remaining > 1e-6) {
    const h = Math.min(PHYSICS.SUBSTEP_DT, remaining);
    remaining -= h;
    shuttle.timeSinceHit += h;

    const prevX = shuttle.pos.x;
    const prevY = shuttle.pos.y;
    const prevZ = shuttle.pos.z;

    const speed = Math.hypot(shuttle.vel.x, shuttle.vel.y, shuttle.vel.z);

    // Flip phase & tumbling net-shot drag scaling
    let dragMult = 1.0;
    if (shuttle.timeSinceHit < PHYSICS.FLIP_DURATION) {
      const flipFrac = 1 - shuttle.timeSinceHit / PHYSICS.FLIP_DURATION;
      dragMult += (PHYSICS.FLIP_DRAG_MULTIPLIER - 1.0) * flipFrac;
    }
    if (shuttle.tumbleSpin > 0.01) {
      dragMult *= 1 + (PHYSICS.TUMBLE_DRAG_MULTIPLIER - 1) * Math.min(1, shuttle.tumbleSpin);
      shuttle.tumbleSpin = Math.max(0, shuttle.tumbleSpin - h * 1.4);
    }

    const dragAccelMag = baseDragCoeff * dragMult * speed;
    const ax = -dragAccelMag * shuttle.vel.x;
    const ay = -PHYSICS.GRAVITY - dragAccelMag * shuttle.vel.y;
    const az = -dragAccelMag * shuttle.vel.z;

    shuttle.vel.x += ax * h;
    shuttle.vel.y += ay * h;
    shuttle.vel.z += az * h;

    shuttle.pos.x += shuttle.vel.x * h;
    shuttle.pos.y += shuttle.vel.y * h;
    shuttle.pos.z += shuttle.vel.z * h;

    // Orient cork nose toward velocity vector after initial flip turnaround
    if (speed > 0.35) {
      const targetDir = normalizeVec3(shuttle.vel);
      const alignRate =
        shuttle.timeSinceHit < PHYSICS.FLIP_DURATION ? 38 : 22;
      shuttle.dir = normalizeVec3(
        lerpVec3(shuttle.dir, targetDir, Math.min(1, alignRate * h))
      );
    }

    // Continuous Net Plane Crossing & Net Mesh Contact Check (z = 0)
    const crossedZ =
      !shuttle.netFaulted &&
      ((prevZ < 0 && shuttle.pos.z >= 0) ||
        (prevZ > 0 && shuttle.pos.z <= 0));

    if (crossedZ) {
      const denom = shuttle.pos.z - prevZ;
      const tCross = Math.abs(denom) > 1e-7 ? -prevZ / denom : 0.5;
      const crossX = prevX + (shuttle.pos.x - prevX) * tCross;
      const crossY = prevY + (shuttle.pos.y - prevY) * tCross;

      if (Math.abs(crossX) <= COURT.DOUBLES_HALF_WIDTH + 0.06) {
        const netTop = netHeightAtX(crossX);

        if (crossY <= netTop + PHYSICS.SHUTTLE_RADIUS * 0.5) {
          // Determine tape graze vs solid net hit (or passing illegally under the net!)
          const distBelowTop = netTop - crossY;
          if (distBelowTop <= PHYSICS.NET_GRAZE_WINDOW && crossY >= COURT.NET_BOTTOM_HEIGHT) {
            // Clips the top white tape: slows sharply, adds tumble, nudges upward slightly
            outcome.grazedNetTape = true;
            shuttle.clippedNet = true;
            shuttle.tumbleSpin = 1.0;
            shuttle.vel.x *= 0.65;
            shuttle.vel.z *= 0.42;
            shuttle.vel.y = Math.max(shuttle.vel.y * 0.35, 1.05);
            outcome.crossedNet = true;
          } else {
            // Caught in the net mesh or passed illegally under the net: dead ball fault immediately!
            outcome.hitNetSolid = true;
            shuttle.inPlay = false;
            shuttle.netFaulted = true;
            const signBack = prevZ < 0 ? -1 : 1;
            shuttle.pos.x = crossX;
            shuttle.pos.y = crossY;
            shuttle.pos.z = signBack * 0.04;
            shuttle.vel.x *= 0.2;
            shuttle.vel.z = signBack * Math.max(0.45, Math.abs(shuttle.vel.z) * 0.14);
            shuttle.vel.y = -Math.max(0.8, Math.abs(shuttle.vel.y) * 0.25);
            shuttle.tumbleSpin = 0.8;
            return outcome;
          }
        } else {
          outcome.crossedNet = true;
        }
      } else {
        outcome.crossedNet = true;
      }
    } else if (
      !shuttle.netFaulted &&
      shuttle.inPlay &&
      shuttle.timeSinceHit > 0.015 &&
      Math.abs(shuttle.pos.z) <= 0.020 &&
      Math.abs(shuttle.pos.x) <= COURT.DOUBLES_HALF_WIDTH + 0.06 &&
      shuttle.pos.y <= netHeightAtX(shuttle.pos.x) - PHYSICS.NET_GRAZE_WINDOW
    ) {
      // Cork entered net-cord thickness below the tape without crossing z=0 cleanly -> immediate Net Fault
      outcome.hitNetSolid = true;
      shuttle.inPlay = false;
      shuttle.netFaulted = true;
      const signBack = prevZ < 0 ? -1 : prevZ > 0 ? 1 : shuttle.lastHitSide === 'A' ? -1 : 1;
      shuttle.pos.z = signBack * 0.04;
      shuttle.vel.x *= 0.2;
      shuttle.vel.z = signBack * Math.max(0.45, Math.abs(shuttle.vel.z) * 0.14);
      shuttle.vel.y = -Math.max(0.8, Math.abs(shuttle.vel.y) * 0.25);
      shuttle.tumbleSpin = 0.8;
      return outcome;
    }

    // Floor contact check
    if (shuttle.pos.y <= PHYSICS.SHUTTLE_CORK_RADIUS) {
      const denomY = shuttle.pos.y - prevY;
      const tFloor =
        Math.abs(denomY) > 1e-7
          ? (PHYSICS.SHUTTLE_CORK_RADIUS - prevY) / denomY
          : 1;
      const clampedT = Math.max(0, Math.min(1, tFloor));
      const hitX = prevX + (shuttle.pos.x - prevX) * clampedT;
      const hitZ = prevZ + (shuttle.pos.z - prevZ) * clampedT;

      shuttle.pos.x = hitX;
      shuttle.pos.y = PHYSICS.SHUTTLE_CORK_RADIUS;
      shuttle.pos.z = hitZ;
      shuttle.vel = { x: 0, y: 0, z: 0 };
      shuttle.active = false;
      outcome.hitFloor = true;
      outcome.floorPos = { x: hitX, y: 0, z: hitZ };
      return outcome;
    }
  }

  return outcome;
}

export interface ShuttlePrediction {
  landingPos: Vec3;
  landingTime: number;
  /** Earliest position where shuttle descends to/below desired intercept height on opponent's half */
  interceptPos: Vec3;
  interceptTime: number;
  willHitNet: boolean;
}

/**
 * Simulates a lightweight clone of the shuttle forward to predict where and when
 * it lands or reaches comfortable striking height (for AI & visual target ring).
 */
export function predictShuttleTrajectory(
  shuttle: ShuttleSimState,
  targetInterceptY = 1.65,
  maxSimTime = 3.2
): ShuttlePrediction {
  const sim: ShuttleSimState = {
    ...shuttle,
    pos: { ...shuttle.pos },
    vel: { ...shuttle.vel },
    dir: { ...shuttle.dir },
  };

  let interceptPos: Vec3 = { ...sim.pos };
  let interceptTime = 0;
  let foundIntercept = false;
  let willHitNet = false;
  let elapsed = 0;
  const step = 1 / 60;

  while (elapsed < maxSimTime && sim.active) {
    const out = stepShuttlePhysics(sim, step);
    elapsed += step;
    if (out.hitNetSolid) {
      willHitNet = true;
    }
    if (!foundIntercept && sim.vel.y < 0 && sim.pos.y <= targetInterceptY) {
      interceptPos = { ...sim.pos };
      interceptTime = elapsed;
      foundIntercept = true;
    }
    if (out.hitFloor && out.floorPos) {
      if (!foundIntercept) {
        interceptPos = { ...out.floorPos };
        interceptTime = elapsed;
      }
      return {
        landingPos: out.floorPos,
        landingTime: elapsed,
        interceptPos,
        interceptTime,
        willHitNet,
      };
    }
  }

  return {
    landingPos: { x: sim.pos.x, y: 0, z: sim.pos.z },
    landingTime: elapsed,
    interceptPos: foundIntercept ? interceptPos : { ...sim.pos },
    interceptTime: foundIntercept ? interceptTime : elapsed,
    willHitNet,
  };
}

/**
 * Caches deterministic shuttle trajectory predictions per flight (invalidating on any new hit,
 * net clip, replay scrub, or timeout). Eliminates 95%+ redundant 240Hz sub-stepping per frame.
 */
export class ShuttlePredictionCache {
  private lastSig = '';
  private baseTimeSinceHit = 0;
  private prevTimeSinceHit = -1;
  private lastTargetY = -1;
  private lastMaxSim = -1;
  private cachedBase: ShuttlePrediction | null = null;
  private completedToFloor = false;
  private out: ShuttlePrediction = {
    landingPos: { x: 0, y: 0, z: 0 },
    landingTime: 0,
    interceptPos: { x: 0, y: 0, z: 0 },
    interceptTime: 0,
    willHitNet: false,
  };

  public reset(): void {
    this.lastSig = '';
    this.prevTimeSinceHit = -1;
    this.cachedBase = null;
  }

  public predict(
    shuttle: ShuttleSimState,
    targetInterceptY = 1.65,
    maxSimTime = 3.2
  ): ShuttlePrediction {
    if (!shuttle.active || shuttle.waitingForServe) {
      this.out.landingPos.x = shuttle.pos.x;
      this.out.landingPos.y = 0;
      this.out.landingPos.z = shuttle.pos.z;
      this.out.landingTime = 0;
      this.out.interceptPos.x = shuttle.pos.x;
      this.out.interceptPos.y = shuttle.pos.y;
      this.out.interceptPos.z = shuttle.pos.z;
      this.out.interceptTime = 0;
      this.out.willHitNet = false;
      this.lastSig = '';
      this.prevTimeSinceHit = -1;
      return this.out;
    }

    const sig = `${shuttle.lastHitBy ?? ''}|${shuttle.lastHitSide ?? ''}|${shuttle.lastShotType ?? ''}|${shuttle.lastHitSpeedKmh}|${shuttle.clippedNet ? 1 : 0}|${shuttle.isServeShot ? 1 : 0}`;
    const dtSinceBase = shuttle.timeSinceHit - this.baseTimeSinceHit;

    if (
      this.cachedBase &&
      sig === this.lastSig &&
      targetInterceptY === this.lastTargetY &&
      maxSimTime === this.lastMaxSim &&
      shuttle.timeSinceHit >= this.prevTimeSinceHit &&
      dtSinceBase >= 0 &&
      (this.completedToFloor || dtSinceBase < Math.max(0.2, this.cachedBase.landingTime - 0.15))
    ) {
      this.prevTimeSinceHit = shuttle.timeSinceHit;
      this.out.landingPos.x = this.cachedBase.landingPos.x;
      this.out.landingPos.y = this.cachedBase.landingPos.y;
      this.out.landingPos.z = this.cachedBase.landingPos.z;
      this.out.landingTime = Math.max(0, this.cachedBase.landingTime - dtSinceBase);
      this.out.interceptPos.x = this.cachedBase.interceptPos.x;
      this.out.interceptPos.y = this.cachedBase.interceptPos.y;
      this.out.interceptPos.z = this.cachedBase.interceptPos.z;
      this.out.interceptTime = Math.max(0, this.cachedBase.interceptTime - dtSinceBase);
      this.out.willHitNet = this.cachedBase.willHitNet;
      return this.out;
    }

    const fresh = predictShuttleTrajectory(shuttle, targetInterceptY, maxSimTime);
    this.lastSig = sig;
    this.baseTimeSinceHit = shuttle.timeSinceHit;
    this.prevTimeSinceHit = shuttle.timeSinceHit;
    this.lastTargetY = targetInterceptY;
    this.lastMaxSim = maxSimTime;
    this.cachedBase = fresh;
    this.completedToFloor = fresh.landingTime < maxSimTime - 0.02;

    this.out.landingPos.x = fresh.landingPos.x;
    this.out.landingPos.y = fresh.landingPos.y;
    this.out.landingPos.z = fresh.landingPos.z;
    this.out.landingTime = fresh.landingTime;
    this.out.interceptPos.x = fresh.interceptPos.x;
    this.out.interceptPos.y = fresh.interceptPos.y;
    this.out.interceptPos.z = fresh.interceptPos.z;
    this.out.interceptTime = fresh.interceptTime;
    this.out.willHitNet = fresh.willHitNet;
    return this.out;
  }
}
