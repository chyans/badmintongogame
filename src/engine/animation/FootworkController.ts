import { PLAYER_PARAMS } from '@shared/constants.ts';
import type { PlayerSimState, ShuttleSimState, Vec3 } from '@shared/types.ts';
import type { FootTarget, LegIKMetrics } from './IKSolvers.ts';
import {
  clamp,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuad,
  lerp,
  READY_POSE,
  smoothstep,
  type FullPose,
} from './PoseTypes.ts';

export interface FootworkOutput {
  rightFoot: FootTarget;
  leftFoot: FootTarget;
  /** True when a foot just struck the floor strongly (for realistic court shoe squeak VFX/SFX) */
  footstepImpact: boolean;
  /** True when the player just jumped off the floor */
  justJumped: boolean;
  /** True when the player just landed from a jump */
  justLanded: boolean;
  /** True when the player just initiated a dive */
  justDived: boolean;
  /** Normalized movement context used by ShotChoreography for contextual variations */
  localVelFwd: number;
  localVelRight: number;
  horizSpeed: number;
  landingAbsorption: number;
  wasAirborneSmash: boolean;
  /** Current braking/direction-change intensity 0..1 */
  brakingIntensity: number;
}

const STANCE_FRAC = 0.56;

interface GroundedCycleSample {
  foot: FootTarget;
  inStance: boolean;
  stanceProgress: number;
}

/**
 * Evaluates one foot's world-speed-locked gait trajectory for cycle phase u in [0, 1):
 * - Stance phase [0, 0.56): foot stays strictly grounded (y = soleY) and travels linearly
 *   from +0.5 to -0.5 along the stride vector, matching ground velocity.
 * - Swing phase [0.56, 1.0): foot lifts cleanly off the court in a natural arc and advances to +0.5.
 */
function evalGroundedFootCycle(
  u: number,
  strideFwd: number,
  strideRight: number,
  liftHeight: number,
  baseX: number,
  baseZ: number,
  soleY: number,
  baseTurnout: number
): GroundedCycleSample {
  const wrapped = ((u % 1) + 1) % 1;

  if (wrapped < STANCE_FRAC) {
    const s = wrapped / STANCE_FRAC; // 0 (heel plant) -> 1 (toe push-off)
    const along = 0.5 - s; // +0.5 -> -0.5
    let pitch = 0;
    if (s < 0.22) {
      pitch = lerp(-0.24, 0, s / 0.22);
    } else if (s > 0.72) {
      pitch = lerp(0, 0.36, (s - 0.72) / 0.28);
    }
    const strideMag = Math.hypot(strideFwd, strideRight);
    const pitchScale = smoothstep(0.08, 0.45, strideMag);

    return {
      inStance: true,
      stanceProgress: s,
      foot: {
        x: baseX - strideRight * along, // local right is -X
        y: soleY,
        z: baseZ + strideFwd * along,
        pitchOffset: pitch * pitchScale,
        turnoutYaw: baseTurnout,
        weight: 1.0,
      },
    };
  } else {
    const w = (wrapped - STANCE_FRAC) / (1 - STANCE_FRAC);
    const along = lerp(-0.5, 0.5, easeInOutCubic(w));
    const arc = Math.sin(w * Math.PI);
    const pitch = lerp(0.32, -0.22, smoothstep(0.15, 0.88, w));
    const strideMag = Math.hypot(strideFwd, strideRight);
    const pitchScale = smoothstep(0.08, 0.45, strideMag);

    return {
      inStance: false,
      stanceProgress: 0,
      foot: {
        x: baseX - strideRight * along,
        y: soleY + arc * liftHeight,
        z: baseZ + strideFwd * along,
        pitchOffset: pitch * pitchScale,
        turnoutYaw: baseTurnout,
        weight: 1.0,
      },
    };
  }
}

export class FootworkController {
  private stridePhase = 0;
  private lastHalfCycle = 0;
  private wasGrounded = true;
  private wasDiving = false;
  private wasLunging = false;
  private landingDip = 0;
  private landingWasSmash = false;
  private prevVelX = 0;
  private prevVelZ = 0;
  private smoothAccelFwd = 0;
  private smoothAccelRight = 0;
  private smoothSpeed = 0;
  private jumpAirTime = 0;
  private diveDirYaw = 0;
  private lungeDirRight = 0;
  private smoothPivotYaw = 0;

  // World-space planted foot locks (eliminates foot sliding on stops, cuts, and direction reversals!)
  private plantedRWorld: { x: number; z: number } | null = null;
  private plantedLWorld: { x: number; z: number } | null = null;
  private wasRStance = false;
  private wasLStance = false;

  // Opponent-synced reactive micro split-step (fires cleanly around opponent shuttle contact!)
  private autoSplitTimer = 0;
  private autoSplitCooldown = 0;
  private lastSeenOppHitSignature = -1;

  public reset(): void {
    this.stridePhase = 0;
    this.lastHalfCycle = 0;
    this.wasGrounded = true;
    this.wasDiving = false;
    this.wasLunging = false;
    this.landingDip = 0;
    this.landingWasSmash = false;
    this.prevVelX = 0;
    this.prevVelZ = 0;
    this.smoothAccelFwd = 0;
    this.smoothAccelRight = 0;
    this.smoothSpeed = 0;
    this.jumpAirTime = 0;
    this.diveDirYaw = 0;
    this.lungeDirRight = 0;
    this.smoothPivotYaw = 0;
    this.plantedRWorld = null;
    this.plantedLWorld = null;
    this.wasRStance = false;
    this.wasLStance = false;
    this.autoSplitTimer = 0;
    this.autoSplitCooldown = 0;
    this.lastSeenOppHitSignature = -1;
  }

  private localToWorldXZ(
    posX: number,
    posZ: number,
    localX: number,
    localZ: number,
    sinY: number,
    cosY: number
  ): { x: number; z: number } {
    // Character local frame: +Z = (sinY, cosY), +X (left) = (cosY, -sinY)
    return {
      x: posX + localX * cosY + localZ * sinY,
      z: posZ - localX * sinY + localZ * cosY,
    };
  }

  private worldToLocalXZ(
    posX: number,
    posZ: number,
    wx: number,
    wz: number,
    sinY: number,
    cosY: number
  ): { x: number; z: number } {
    const dx = wx - posX;
    const dz = wz - posZ;
    return {
      x: dx * cosY - dz * sinY,
      z: dx * sinY + dz * cosY,
    };
  }

  /**
   * Computes authentic badminton lower-body posture, torso locomotion inertia,
   * 6-corner footwork, reactive split-steps, and world-locked 3D Foot IK targets.
   */
  public evaluate(
    pose: FullPose,
    sim: PlayerSimState,
    dt: number,
    smoothYaw: number,
    metrics: LegIKMetrics,
    isWaitingServer: boolean,
    _shuttlePos?: Vec3,
    shuttle?: ShuttleSimState
  ): FootworkOutput {
    const safeDt = Math.max(0.002, dt);
    const soleY = metrics.footSoleHeight * metrics.scale;

    // Stamina freshness factor (1.0 = fresh >= 75%, gently scales down to 0.55 at 0% stamina)
    const staminaFrac = clamp(sim.stamina / 100, 0, 1);
    const freshness = smoothstep(0.0, 0.75, staminaFrac);

    // Detect jump takeoff, touchdown, lunge, and dive transitions
    let justJumped = false;
    let justLanded = false;
    let justDived = false;

    if (this.wasGrounded && !sim.grounded) {
      justJumped = true;
      this.jumpAirTime = 0;
      this.landingWasSmash = false;
      this.plantedRWorld = null;
      this.plantedLWorld = null;
    } else if (!this.wasGrounded && sim.grounded) {
      justLanded = true;
      // Deeper impact absorption after jump smashes or when fatigued!
      const fatigueLandingBoost = lerp(1.24, 1.0, freshness);
      this.landingDip = (this.landingWasSmash ? 1.18 : 0.86) * fatigueLandingBoost;
    }
    this.wasGrounded = sim.grounded;

    if (!sim.grounded) {
      this.jumpAirTime += safeDt;
      if (sim.swingTimer > 0 && sim.swingKind === 'swing_smash') {
        this.landingWasSmash = true;
      }
    }

    const divingNow = sim.diveTimer > 0;
    if (!this.wasDiving && divingNow) {
      justDived = true;
      this.plantedRWorld = null;
      this.plantedLWorld = null;
    }
    this.wasDiving = divingNow;

    // Project horizontal velocity & acceleration into player's local forward/right frame
    const sinY = Math.sin(smoothYaw);
    const cosY = Math.cos(smoothYaw);
    const vFwd = sim.vel.x * sinY + sim.vel.z * cosY;
    const vRight = sim.vel.x * -cosY + sim.vel.z * sinY; // right is (-cosY, sinY)
    const speed = Math.hypot(sim.vel.x, sim.vel.z);

    if (justDived && speed > 0.4) {
      this.diveDirYaw = clamp(Math.atan2(-vRight, Math.max(-0.4, vFwd)), -1.48, 1.48);
    }

    const lungingNow = sim.lungeTimer > 0;
    if (!this.wasLunging && lungingNow) {
      this.lungeDirRight = speed > 0.35 ? clamp(vRight / Math.max(0.8, speed), -1, 1) : 0;
    }
    this.wasLunging = lungingNow;

    if (this.landingDip > 0.001) {
      const landingRecRate = lerp(6.6, 9.2, freshness);
      this.landingDip *= Math.exp(-safeDt * landingRecRate);
    } else {
      this.landingDip = 0;
    }

    // Automatic reactive split-step synchronized with opponent's shuttle contact!
    if (this.autoSplitCooldown > 0) this.autoSplitCooldown = Math.max(0, this.autoSplitCooldown - safeDt);
    if (this.autoSplitTimer > 0) this.autoSplitTimer = Math.max(0, this.autoSplitTimer - safeDt);

    if (
      !isWaitingServer &&
      sim.grounded &&
      sim.swingTimer <= 0 &&
      sim.diveTimer <= 0 &&
      sim.lungeTimer <= 0 &&
      sim.splitStepTimer <= 0 &&
      !sim.chargeActive &&
      shuttle?.active &&
      shuttle.inPlay &&
      shuttle.lastHitSide !== sim.side &&
      shuttle.timeSinceHit < 0.14 &&
      this.autoSplitCooldown <= 0
    ) {
      const hitSig = Math.round(shuttle.lastHitSpeedKmh * 10 + shuttle.pos.x * 100);
      if (hitSig !== this.lastSeenOppHitSignature) {
        this.lastSeenOppHitSignature = hitSig;
        this.autoSplitTimer = 0.22;
        this.autoSplitCooldown = 0.72;
      }
    }

    const ax = (sim.vel.x - this.prevVelX) / safeDt;
    const az = (sim.vel.z - this.prevVelZ) / safeDt;
    this.prevVelX = sim.vel.x;
    this.prevVelZ = sim.vel.z;

    const localAx = clamp(ax * sinY + az * cosY, -24, 24);
    const localAr = clamp(ax * -cosY + az * sinY, -24, 24);
    const accBlend = 1 - Math.exp(-safeDt * 12);
    this.smoothAccelFwd += (localAx - this.smoothAccelFwd) * accBlend;
    this.smoothAccelRight += (localAr - this.smoothAccelRight) * accBlend;
    this.smoothSpeed += (speed - this.smoothSpeed) * (1 - Math.exp(-safeDt * 14));

    // Braking / sharp direction-change detector (positive when acceleration opposes velocity!)
    const decelProjection = -(vFwd * this.smoothAccelFwd + vRight * this.smoothAccelRight);
    const brakingIntensity = clamp(smoothstep(3.5, 18.0, decelProjection) * smoothstep(1.0, 2.8, speed), 0, 1);

    let footstepImpact = false;

    // Default staggered athletic ready-stance foot positions (local meters: -X = right, +X = left, +Z = forward)
    let rightFoot: FootTarget = {
      x: -0.19,
      y: soleY,
      z: 0.13,
      pitchOffset: 0,
      turnoutYaw: -0.14,
      weight: 1.0,
    };
    let leftFoot: FootTarget = {
      x: 0.19,
      y: soleY,
      z: -0.10,
      pitchOffset: 0,
      turnoutYaw: 0.12,
      weight: 1.0,
    };

    const t = sim.animTime;

    // ------------------------------------------------------------------
    // 1. PRE-SERVE STANCE (BWF legal stationary split-foot serve stance)
    // ------------------------------------------------------------------
    if (isWaitingServer && sim.swingTimer <= 0) {
      this.plantedRWorld = null;
      this.plantedLWorld = null;
      const breathe = Math.sin(t * 2.2);
      pose.hipYOffset = -0.075 + breathe * 0.006;
      pose.hipYaw = -0.22;
      pose.spinePitch = 0.11;
      pose.chestYaw = -0.14;
      rightFoot = { x: -0.16, y: soleY, z: -0.16, pitchOffset: 0.08, turnoutYaw: -0.18, weight: 1.0 };
      leftFoot = { x: 0.15, y: soleY, z: 0.18, pitchOffset: 0, turnoutYaw: 0.06, weight: 1.0 };

      pose.armLZ = -0.72 + breathe * 0.015;
      pose.armLY = -0.76;
      pose.foreLY = -0.68;
      // Modern BWF Backhand Short Serve Ready: racket waist-high (<1.15m), backhand face square to net!
      pose.armRX = 0.68;
      pose.armRY = 0.75;
      pose.armRZ = 0.23;
      pose.foreRX = -0.56;
      pose.foreRY = 1.22;
      pose.handRX = 0.01;
      pose.handRY = 0.13;
      pose.handRZ = 0.22;

      return {
        rightFoot,
        leftFoot,
        footstepImpact,
        justJumped,
        justLanded,
        justDived,
        localVelFwd: vFwd,
        localVelRight: vRight,
        horizSpeed: speed,
        landingAbsorption: this.landingDip,
        wasAirborneSmash: this.landingWasSmash,
        brakingIntensity: 0,
      };
    }

    // ------------------------------------------------------------------
    // 2. FULL-BODY COURT DIVE SAVE (Launch -> Prone Floor Drop & Slide -> Floor Push-Up -> Get-Up)
    // ------------------------------------------------------------------
    if (sim.diveTimer > 0) {
      const prog = clamp(1 - sim.diveTimer / PLAYER_PARAMS.DIVE_DURATION, 0, 1);

      let dropAmt: number;
      let pushUpAmt = 0;
      let footIKWeight = 0;
      let pivotBlend: number;

      if (prog < 0.20) {
        const e = easeOutQuad(prog / 0.20);
        dropAmt = e;
        footIKWeight = (1 - e) * 0.65;
        pivotBlend = e;
      } else if (prog < 0.58) {
        dropAmt = 1.0;
        footIKWeight = 0.0;
        pivotBlend = 1.0;
      } else if (prog < 0.82) {
        const e = easeInOutCubic((prog - 0.58) / 0.24);
        dropAmt = lerp(1.0, 0.42, e);
        pushUpAmt = Math.sin(e * Math.PI);
        footIKWeight = smoothstep(0.18, 0.95, e) * 0.88;
        pivotBlend = lerp(1.0, 0.35, e);
      } else {
        const e = easeInOutCubic((prog - 0.82) / 0.18);
        dropAmt = lerp(0.42, 0.05, e);
        footIKWeight = lerp(0.88, 1.0, e);
        pivotBlend = lerp(0.35, 0.0, e);
      }

      pose.bodyPivotYaw = this.diveDirYaw * pivotBlend;
      pose.hipYOffset = lerp(-0.11, -0.74, dropAmt);
      pose.hipZOffset = lerp(0.0, 0.16, dropAmt);
      pose.hipPitch = lerp(0.14, 1.24, dropAmt);
      pose.hipYaw = -0.14 * dropAmt;
      pose.hipRoll = 0.10 * dropAmt;
      pose.spinePitch = lerp(0.14, 0.14, dropAmt) + pushUpAmt * 0.12;
      pose.chestPitch = lerp(0.08, -0.18, dropAmt);
      pose.chestYaw = -0.22 * dropAmt;

      pose.thighRX = lerp(-0.45, 0.24, dropAmt) - pushUpAmt * 0.58;
      pose.thighRY = -0.12 * dropAmt;
      pose.thighRZ = -0.10 * dropAmt;
      pose.shinRX = lerp(0.68, 0.24, dropAmt) + pushUpAmt * 0.85;
      pose.footRX = lerp(-0.20, 0.55, dropAmt);
      pose.footRY = 0;
      pose.footRZ = 0;

      pose.thighLX = lerp(-0.22, 0.32, dropAmt) - pushUpAmt * 0.22;
      pose.thighLY = 0.10 * dropAmt;
      pose.thighLZ = 0.12 * dropAmt;
      pose.shinLX = lerp(0.46, 0.42, dropAmt) + pushUpAmt * 0.55;
      pose.footLX = lerp(-0.20, 0.52, dropAmt);
      pose.footLY = 0;
      pose.footLZ = 0;

      rightFoot = {
        x: -0.21,
        y: soleY,
        z: 0.22 + (1 - dropAmt) * 0.08,
        pitchOffset: -0.06,
        turnoutYaw: -0.20,
        weight: footIKWeight,
      };
      leftFoot = {
        x: 0.21,
        y: soleY,
        z: -0.24 - dropAmt * 0.18,
        pitchOffset: 0.36 * dropAmt,
        turnoutYaw: 0.14,
        weight: footIKWeight,
      };

      const reachAmt = prog < 0.58 ? dropAmt : dropAmt * 0.5;
      // Full-extension low court dive reach (1.45m forward, open upward net-save string bed!)
      pose.armRX = lerp(READY_POSE.armRX, -0.86, reachAmt);
      pose.armRY = lerp(READY_POSE.armRY, -0.22, reachAmt);
      pose.armRZ = lerp(READY_POSE.armRZ, -1.45, reachAmt);
      pose.foreRX = lerp(READY_POSE.foreRX, 1.45, reachAmt);
      pose.foreRY = lerp(READY_POSE.foreRY, 0.35, reachAmt);
      pose.handRX = lerp(READY_POSE.handRX, 0.05, reachAmt);
      pose.handRY = lerp(READY_POSE.handRY, -0.30, reachAmt);
      pose.handRZ = lerp(READY_POSE.handRZ, -0.34, reachAmt);

      const braceAmt = clamp(dropAmt + pushUpAmt * 0.6, 0, 1);
      pose.armLX = lerp(READY_POSE.armLX, -0.92, braceAmt);
      pose.armLZ = lerp(READY_POSE.armLZ, -0.22 - pushUpAmt * 0.25, braceAmt);
      pose.armLY = lerp(READY_POSE.armLY, -0.35, braceAmt);
      pose.foreLY = lerp(READY_POSE.foreLY, -0.42 - pushUpAmt * 0.45, braceAmt);
    }
    // ------------------------------------------------------------------
    // 3. RIGHT-KNEE-DOWN DEFENSIVE / REACH LUNGE + PUSH-BACK RECOVERY
    // ------------------------------------------------------------------
    else if (sim.lungeTimer > 0) {
      const prog = clamp(1 - sim.lungeTimer / PLAYER_PARAMS.LUNGE_DURATION, 0, 1);
      const depth =
        prog < 0.22
          ? easeOutCubic(prog / 0.22)
          : prog < 0.68
          ? 1.0
          : 1.0 - easeInOutCubic((prog - 0.68) / 0.32);

      // Push-back drive impulse during final 32% recovery phase
      const pushOff = prog >= 0.68 ? Math.sin(((prog - 0.68) / 0.32) * Math.PI) : 0;
      const latDir = this.lungeDirRight; // +1 forehand right side, -1 backhand left side

      pose.bodyPivotYaw = -latDir * 0.26 * depth;
      // Drop hip deep (~0.465m world height at restHipY 0.93) so trailing right knee drops cleanly right near court floor!
      pose.hipYOffset = -0.095 - depth * 0.37 + pushOff * 0.03;
      pose.hipZOffset = depth * 0.04;
      pose.hipPitch = 0.12 + depth * 0.24;
      pose.hipYaw = (-0.14 - latDir * 0.20) * depth;
      pose.spinePitch = 0.12 + depth * 0.20;
      pose.spineRoll = -latDir * 0.14 * depth;
      pose.chestPitch = 0.08 + depth * 0.12;
      pose.chestYaw = (-0.22 - latDir * 0.26) * depth;

      // Left leg steps firmly forward to anchor the deep lunge
      const heelBrake = prog < 0.25 ? -0.24 * (1 - prog / 0.25) : pushOff * 0.20;
      leftFoot = {
        x: 0.17 - depth * (0.04 + latDir * 0.10),
        y: soleY + pushOff * 0.025,
        z: 0.12 + depth * 0.42,
        pitchOffset: heelBrake,
        turnoutYaw: 0.16 * depth,
        weight: 1.0,
      };
      // Right leg trails behind & drops the RIGHT KNEE down low toward the court floor (~4cm clearance)
      rightFoot = {
        x: -0.18 + depth * (0.02 - latDir * 0.08),
        y: soleY + depth * 0.035,
        z: -0.08 - depth * 0.40,
        pitchOffset: 0.68 * depth,
        turnoutYaw: -0.12 * depth,
        weight: 1.0,
      };

      // Extended reach racket arm (ready to snap a manual drive, lob, forehand, or backhand!)
      pose.armRX = lerp(READY_POSE.armRX, 0.24, depth);
      pose.armRY = lerp(READY_POSE.armRY, 1.48 - latDir * 0.18, depth);
      pose.armRZ = lerp(READY_POSE.armRZ, 1.06, depth);
      pose.foreRX = lerp(READY_POSE.foreRX, -1.42, depth);
      pose.foreRY = lerp(READY_POSE.foreRY, 0.85, depth);
      pose.handRX = lerp(READY_POSE.handRX, -0.20, depth);
      pose.handRY = lerp(READY_POSE.handRY, -0.34, depth);
      pose.handRZ = lerp(READY_POSE.handRZ, 0.04, depth);
      pose.armLZ = lerp(READY_POSE.armLZ, -0.68, depth);
      pose.armLY = lerp(READY_POSE.armLY, 0.76, depth);
      pose.foreLY = lerp(READY_POSE.foreLY, -0.34, depth);
    }
    // ------------------------------------------------------------------
    // 4. AIRBORNE JUMP / JUMP SMASH (Explosive Takeoff Extension -> Archer Tuck -> Descent)
    // ------------------------------------------------------------------
    else if (!sim.grounded) {
      const rise = clamp(sim.vel.y / PLAYER_PARAMS.JUMP_VELOCITY, -1, 1);
      const takeoffExt = 1 - smoothstep(0.0, 0.085, this.jumpAirTime); // initial explosive leg drive off court
      const ascend = smoothstep(-0.15, 0.75, rise);
      const descend = smoothstep(0.08, -0.85, rise);
      const airTuck = smoothstep(0.05, 0.17, this.jumpAirTime) * (1 - descend * 0.74) * lerp(0.82, 1.0, freshness);

      // Explosive upward reach -> midair archer bow curve -> landing prep
      pose.hipYOffset = 0.02 + ascend * 0.03;
      pose.hipPitch = -0.14 * airTuck + 0.14 * descend;
      pose.hipYaw = -0.44 * (1 - descend * 0.52);
      pose.spinePitch = -0.18 * airTuck + 0.12 * descend;
      pose.chestPitch = -0.22 * airTuck + 0.08 * descend;
      pose.chestYaw = -0.58 * (1 - descend * 0.56);

      // Takeoff triple-extension -> tight double-knee tuck -> staggered court landing reach
      pose.thighRX = lerp(-0.10, -0.58, airTuck) * (1 - takeoffExt * 0.75) + descend * 0.16;
      pose.thighRY = -0.14;
      pose.thighRZ = -0.14;
      pose.shinRX = lerp(0.18, 1.44, airTuck) * (1 - takeoffExt * 0.7) + (1 - airTuck) * 0.25 - descend * 0.65;
      pose.footRX = takeoffExt * 0.62 + lerp(0.18, 0.54, airTuck) - descend * 0.44;

      pose.thighLX = lerp(-0.08, 0.24, airTuck) * (1 - takeoffExt * 0.75) - descend * 0.42;
      pose.thighLY = 0.10;
      pose.thighLZ = 0.14;
      pose.shinLX = lerp(0.16, 1.24, airTuck) * (1 - takeoffExt * 0.7) + (1 - airTuck) * 0.24 - descend * 0.55;
      pose.footLX = takeoffExt * 0.62 + lerp(0.16, 0.50, airTuck) - descend * 0.42;

      // Both hands rise high overhead in the air (pro trophy archer pose matching SMASH_PREP!)
      pose.armRX = 0.85;
      pose.armRY = -0.46;
      pose.armRZ = -1.36;
      pose.foreRX = -1.38;
      pose.foreRY = 1.54;
      pose.handRX = -0.05;
      pose.handRY = 0.30;
      pose.handRZ = 0.06;
      pose.armLZ = 1.08;
      pose.armLY = -0.38;
      pose.foreLY = -0.24;

      rightFoot.weight = 0;
      leftFoot.weight = 0;
    }
    // ------------------------------------------------------------------
    // 5. EXPLOSIVE SPLIT-STEP (Manual OR Opponent-Synced Automatic Split-Step!)
    // ------------------------------------------------------------------
    else if (sim.splitStepTimer > 0 || this.autoSplitTimer > 0) {
      const isManual = sim.splitStepTimer > 0;
      const prog = isManual
        ? clamp(1 - sim.splitStepTimer / PLAYER_PARAMS.SPLIT_STEP_DURATION, 0, 1)
        : clamp(1 - this.autoSplitTimer / 0.22, 0, 1);
      const amp = (isManual ? 1.0 : 0.76) * lerp(0.75, 1.0, freshness);

      // Quick springy hop (0..0.38) -> wide spring-loaded athletic landing (0.38..1.0)
      const hopArc = prog < 0.38 ? Math.sin((prog / 0.38) * Math.PI) * amp : 0;
      const landLoad = prog >= 0.34 ? smoothstep(0.34, 0.65, prog) * amp : 0;
      if (prog > 0.36 && prog < 0.44) {
        footstepImpact = true;
      }

      pose.hipYOffset = -0.085 + hopArc * 0.068 - landLoad * 0.115;
      pose.hipPitch = 0.12 + landLoad * 0.09;
      pose.spinePitch = 0.12 + landLoad * 0.08;

      const wideX = 0.20 + landLoad * 0.11;
      rightFoot = {
        x: -wideX,
        y: soleY + hopArc * 0.075,
        z: 0.11,
        pitchOffset: hopArc * 0.28 - landLoad * 0.06,
        turnoutYaw: -0.18,
        weight: 1.0,
      };
      leftFoot = {
        x: wideX,
        y: soleY + hopArc * 0.075,
        z: -0.07,
        pitchOffset: hopArc * 0.28 - landLoad * 0.06,
        turnoutYaw: 0.18,
        weight: 1.0,
      };
      this.plantedRWorld = null;
      this.plantedLWorld = null;
    }
    // ------------------------------------------------------------------
    // 6. GROUNDED 8-WAY 6-CORNER PRO BADMINTON FOOTWORK & WORLD-LOCKED PLANTING
    //    (Ready Guard <-> Micro-Adjustments <-> Forehand/Backhand Corner Approaches <->
    //     Sideways Chassé Retreat <-> Fast Cross-Step <-> Sharp Braking Plant)
    // ------------------------------------------------------------------
    else {
      const moveWeight = smoothstep(0.16, 1.10, this.smoothSpeed);
      const idleWeight = 1 - moveWeight;

      // Living athletic ready stance (breathing + gentle weight poise on balls of feet)
      const breatheFreq = lerp(3.8, 2.4, freshness);
      const breathe = Math.sin(t * breatheFreq);
      const poiseShift = Math.sin(t * 1.42) * 0.014 * idleWeight;
      pose.hipYOffset = READY_POSE.hipYOffset + breathe * 0.011 * idleWeight;
      pose.hipXOffset = poiseShift;
      pose.armRZ = READY_POSE.armRZ + breathe * 0.022 * idleWeight;
      pose.armLZ = READY_POSE.armLZ - breathe * 0.018 * idleWeight;

      let targetPivotYaw = 0;

      if (moveWeight > 0.005) {
        const invSpd = 1 / Math.max(0.25, speed);
        const fwdRatio = vFwd * invSpd; // -1..+1
        const rightRatio = vRight * invSpd; // -1..+1
        const latMag = Math.abs(rightRatio);
        const backMag = Math.max(0, -fwdRatio);
        const fwdMag = Math.max(0, fwdRatio);

        // Adaptive step length matched to ground speed & fatigue (fresh = crisp buoyant strides)
        const stepLength = clamp(0.25 + speed * 0.105, 0.25, 0.94);
        this.stridePhase += (speed * safeDt) / (stepLength * 2);
        const nextHalf = Math.floor(this.stridePhase * 2);
        if (nextHalf !== this.lastHalfCycle && (speed > 2.2 || brakingIntensity > 0.45)) {
          footstepImpact = true;
        }
        this.lastHalfCycle = nextHalf;

        const strideAmp = smoothstep(0.16, 4.7, speed);
        const crossStepBlend = smoothstep(3.6, 5.2, speed) * smoothstep(0.44, 0.84, latMag);
        const chasseBlend = (1 - crossStepBlend) * smoothstep(0.40, 0.80, latMag);

        // 6-Corner Authentic Badminton Orientation:
        //  - Retreating to Forehand Rear Corner -> open sideways (-0.34 rad) for overhead chassé!
        //  - Retreating to Backhand Rear Corner -> open sideways (+0.28 rad) for backhand / round-the-head!
        //  - Charging Backhand Front Corner -> subtle crossover shoulder turn (+0.16 rad)!
        const fhRearCorner = smoothstep(0.25, 0.72, backMag) * smoothstep(0.12, 0.65, rightRatio);
        const bhRearCorner = smoothstep(0.25, 0.72, backMag) * smoothstep(0.12, 0.65, -rightRatio);
        const bhFrontCorner = smoothstep(0.30, 0.75, fwdMag) * smoothstep(0.18, 0.68, -rightRatio);
        const straightRetreat = smoothstep(0.45, 0.88, backMag) * (1 - latMag * 0.8);

        targetPivotYaw =
          (-fhRearCorner * 0.34 - straightRetreat * 0.24 + bhRearCorner * 0.28 + bhFrontCorner * 0.16) *
          strideAmp *
          moveWeight;

        // Vertical stride pulse (fresh = crisp athletic buoyancy; fatigued = slightly heavier lower carriage)
        const bounce = Math.abs(Math.sin(this.stridePhase * Math.PI * 2));
        pose.hipYOffset +=
          (bounce * 0.046 * lerp(0.76, 1.0, freshness) - 0.022) * strideAmp * moveWeight -
          brakingIntensity * 0.075;

        // Realistic body lean into acceleration, corner cuts, and braking deceleration!
        pose.spinePitch += (fwdRatio * 0.13 * strideAmp + this.smoothAccelFwd * 0.0095) * moveWeight;
        pose.chestPitch += (fwdRatio * 0.07 * strideAmp + this.smoothAccelFwd * 0.0065) * moveWeight;
        pose.spineRoll += (-rightRatio * 0.13 * strideAmp - this.smoothAccelRight * 0.0085) * moveWeight;
        pose.chestRoll += (-rightRatio * 0.08 * strideAmp - this.smoothAccelRight * 0.0055) * moveWeight;

        const retreatOpen = backMag * strideAmp * moveWeight;
        const phaseSin = Math.sin(this.stridePhase * Math.PI * 2);
        pose.hipYaw =
          READY_POSE.hipYaw +
          phaseSin * 0.16 * (1 - chasseBlend) * strideAmp * moveWeight -
          retreatOpen * 0.26 +
          bhFrontCorner * 0.18 * moveWeight +
          crossStepBlend * Math.sign(rightRatio) * -0.26;
        pose.chestYaw =
          READY_POSE.chestYaw -
          phaseSin * 0.19 * (1 - chasseBlend) * strideAmp * moveWeight -
          retreatOpen * 0.22 +
          bhFrontCorner * 0.24 * moveWeight;

        // Foot stride vectors matched strictly to local velocity direction & stepLength
        const effStep = stepLength * moveWeight;
        const strideFwd = fwdRatio * effStep;
        const strideRight = rightRatio * effStep;
        const liftH = (0.048 + 0.135 * strideAmp) * moveWeight;

        // Chassé phase offset (0.34 / 0.66) keeps lead foot leading & trailing foot chasing cleanly
        const leftPhaseOffset = lerp(0.5, rightRatio >= 0 ? 0.34 : 0.66, chasseBlend);

        // Stance base width widens on chassé & sharp braking cuts; tightens slightly on cross-step sprint
        const baseHalfW =
          lerp(0.185, 0.23, chasseBlend) - crossStepBlend * 0.045 + brakingIntensity * 0.065;
        const baseRightZ = lerp(0.13, 0.02, moveWeight) - retreatOpen * 0.08;
        const baseLeftZ = lerp(-0.10, 0.02, moveWeight) + retreatOpen * 0.08;

        const rSample = evalGroundedFootCycle(
          this.stridePhase,
          strideFwd,
          strideRight,
          liftH,
          -baseHalfW,
          baseRightZ,
          soleY,
          -0.12 - retreatOpen * 0.14 - brakingIntensity * 0.14
        );
        const lSample = evalGroundedFootCycle(
          this.stridePhase + leftPhaseOffset,
          strideFwd,
          strideRight,
          liftH,
          baseHalfW,
          baseLeftZ,
          soleY,
          0.12 + retreatOpen * 0.10 + brakingIntensity * 0.14
        );

        // WORLD-SPACE FOOT-PLANT LOCKING:
        // When a foot transitions into stance, pin its world court coordinate so direction reversals,
        // stops, and cuts push cleanly off a planted shoe instead of sliding across the PVC mat!
        const applyWorldFootLock = (
          sample: GroundedCycleSample,
          wasStance: boolean,
          plantedWorld: { x: number; z: number } | null,
          baseX: number,
          baseZ: number
        ): { foot: FootTarget; planted: { x: number; z: number } | null; inStance: boolean } => {
          const foot = { ...sample.foot };
          if (sample.inStance && moveWeight > 0.22) {
            let lock = plantedWorld;
            if (!wasStance || !lock) {
              lock = this.localToWorldXZ(sim.pos.x, sim.pos.z, foot.x, foot.z, sinY, cosY);
            }
            const lockedLocal = this.worldToLocalXZ(sim.pos.x, sim.pos.z, lock.x, lock.z, sinY, cosY);
            const relX = lockedLocal.x - baseX;
            const relZ = lockedLocal.z - baseZ;
            const relDist = Math.hypot(relX, relZ);
            const maxAnchorDist = 0.56;
            if (relDist <= maxAnchorDist) {
              // Strong world-lock blend during mid-stance, releasing smoothly right before push-off
              const lockW = (1 - smoothstep(0.78, 1.0, sample.stanceProgress)) * 0.80 * moveWeight;
              foot.x = lerp(foot.x, lockedLocal.x, lockW);
              foot.z = lerp(foot.z, lockedLocal.z, lockW);
              return { foot, planted: lock, inStance: true };
            } else {
              // Re-clamp safely if player teleported/dashed beyond anatomical leg reach
              const sClamp = maxAnchorDist / relDist;
              const cx = baseX + relX * sClamp;
              const cz = baseZ + relZ * sClamp;
              foot.x = lerp(foot.x, cx, 0.5);
              foot.z = lerp(foot.z, cz, 0.5);
              return { foot, planted: null, inStance: true };
            }
          }
          return { foot, planted: null, inStance: false };
        };

        const rLocked = applyWorldFootLock(rSample, this.wasRStance, this.plantedRWorld, -baseHalfW, baseRightZ);
        const lLocked = applyWorldFootLock(lSample, this.wasLStance, this.plantedLWorld, baseHalfW, baseLeftZ);
        this.wasRStance = rLocked.inStance;
        this.plantedRWorld = rLocked.planted;
        this.wasLStance = lLocked.inStance;
        this.plantedLWorld = lLocked.planted;

        rightFoot = {
          x: lerp(rightFoot.x, rLocked.foot.x, moveWeight),
          y: lerp(rightFoot.y, rLocked.foot.y, moveWeight),
          z: lerp(rightFoot.z, rLocked.foot.z, moveWeight),
          pitchOffset: lerp(rightFoot.pitchOffset, rLocked.foot.pitchOffset, moveWeight),
          turnoutYaw: lerp(rightFoot.turnoutYaw, rLocked.foot.turnoutYaw, moveWeight),
          weight: 1.0,
        };
        leftFoot = {
          x: lerp(leftFoot.x, lLocked.foot.x, moveWeight),
          y: lerp(leftFoot.y, lLocked.foot.y, moveWeight),
          z: lerp(leftFoot.z, lLocked.foot.z, moveWeight),
          pitchOffset: lerp(leftFoot.pitchOffset, lLocked.foot.pitchOffset, moveWeight),
          turnoutYaw: lerp(leftFoot.turnoutYaw, lLocked.foot.turnoutYaw, moveWeight),
          weight: 1.0,
        };

        // Natural non-racket left arm athletic counter-swing (racket arm stays poised in pro guard!)
        pose.armLY = READY_POSE.armLY - phaseSin * 0.42 * fwdRatio * strideAmp * moveWeight;
        pose.armLZ = READY_POSE.armLZ + latMag * 0.26 * strideAmp * moveWeight;
        pose.foreLY = READY_POSE.foreLY + phaseSin * 0.22 * fwdRatio * strideAmp * moveWeight;
        pose.armRY += phaseSin * 0.08 * strideAmp * moveWeight;
      } else {
        this.plantedRWorld = null;
        this.plantedLWorld = null;
        this.wasRStance = false;
        this.wasLStance = false;
      }

      // Smooth sideways footwork pivot (so retreating corners & backhand approaches open smoothly!)
      this.smoothPivotYaw += (targetPivotYaw - this.smoothPivotYaw) * (1 - Math.exp(-safeDt * 11));
      pose.bodyPivotYaw = this.smoothPivotYaw;

      // ------------------------------------------------------------------
      // 7. POST-JUMP TWO-STAGE LANDING IMPACT ABSORPTION (Cushioned Catch -> Recovery!)
      // ------------------------------------------------------------------
      if (this.landingDip > 0.01) {
        const d = clamp(this.landingDip, 0, 1.3);
        pose.hipYOffset -= d * 0.165;
        pose.hipPitch += d * 0.11;
        pose.spinePitch += d * 0.12;
        if (this.landingWasSmash) {
          // Authentic BWF jump-smash landing: left foot absorbs first, right foot swings forward into recovery!
          leftFoot.z += d * 0.18;
          rightFoot.z -= d * 0.11;
          leftFoot.x += d * 0.055;
          rightFoot.x -= d * 0.055;
          pose.hipYaw += d * 0.14;
        } else {
          leftFoot.x += d * 0.045;
          rightFoot.x -= d * 0.045;
        }
      }

      // ------------------------------------------------------------------
      // 8. POST-DIVE & LOW-STAMINA FATIGUE POSTURE & HEAVY BREATHING
      // ------------------------------------------------------------------
      const lowStaminaRatio = sim.stamina < 38 ? clamp((38 - sim.stamina) / 38, 0, 1) * 0.74 : 0;
      const diveFatRatio =
        sim.fatigueTimer > 0
          ? clamp(sim.fatigueTimer / PLAYER_PARAMS.DIVE_FATIGUE_DURATION, 0, 1)
          : 0;
      const fatRatio = Math.max(diveFatRatio, lowStaminaRatio);
      if (fatRatio > 0.02 && sim.diveTimer <= 0) {
        const pant = Math.sin(t * 7.2);
        pose.hipYOffset -= 0.044 * fatRatio;
        pose.spinePitch += (0.14 + pant * 0.026) * fatRatio;
        pose.chestPitch += (0.09 + pant * 0.032) * fatRatio;
        pose.armRZ += (0.13 + pant * 0.02) * fatRatio;
        pose.armLZ -= (0.12 - pant * 0.02) * fatRatio;
      }
    }

    return {
      rightFoot,
      leftFoot,
      footstepImpact,
      justJumped,
      justLanded,
      justDived,
      localVelFwd: vFwd,
      localVelRight: vRight,
      horizSpeed: speed,
      landingAbsorption: this.landingDip,
      wasAirborneSmash: this.landingWasSmash,
      brakingIntensity,
    };
  }
}
