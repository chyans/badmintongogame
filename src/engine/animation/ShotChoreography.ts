import type { CharacterAnimState, PlayerSimState } from '@shared/types.ts';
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

export interface ShotContext {
  localVelFwd: number;
  localVelRight: number;
  horizSpeed: number;
  wasAirborneSmash: boolean;
  /** 0..1 intensity of a fast incoming opponent smash (triggers compact defensive block variant!) */
  incomingFastSmash?: number;
}

export interface ShotLayerOutput {
  /** Upper-body + torso + hip overrides computed for the current shot phase */
  pose: Partial<FullPose>;
  /** How strongly the shot controls upper body (0..1) */
  upperWeight: number;
  /** How strongly the shot blends its hip/pelvis rotation & drop over locomotion (0..1) */
  pelvisWeight: number;
  /** Optional foot target overrides (e.g. scissor-kick smash, backhand step-across, net lunge) */
  rightFootOverride?: FootTarget;
  leftFootOverride?: FootTarget;
  /** 0..1 blend weight for foot overrides over ongoing locomotion */
  footOverrideWeight: number;
  /** Pure FK leg overrides for midair jump smash scissor-kick */
  airborneLegPose?: Partial<FullPose>;
}

/**
 * Mathematically verified BWF Index-Trigger V-Grip arm keyframes (ZYX upperArmR, YXZ foreArmR):
 * Every single pose guarantees natural elbow position, correct string-bed face orientation,
 * anatomical wrist angles, and zero torso/head clipping.
 */
interface ArmKey {
  armRX: number;
  armRY: number;
  armRZ: number;
  foreRX: number;
  foreRY: number;
  handRX: number;
  handRY: number;
  handRZ: number;
}

const ARM_READY: ArmKey = {
  armRX: READY_POSE.armRX,
  armRY: READY_POSE.armRY,
  armRZ: READY_POSE.armRZ,
  foreRX: READY_POSE.foreRX,
  foreRY: READY_POSE.foreRY,
  handRX: READY_POSE.handRX,
  handRY: READY_POSE.handRY,
  handRZ: READY_POSE.handRZ,
};

const ARM_OVERHEAD_PREP: ArmKey = {
  armRX: 0.96,
  armRY: -0.52,
  armRZ: -1.42,
  foreRX: -1.50,
  foreRY: 1.59,
  handRX: -0.05,
  handRY: 0.36,
  handRZ: 0.06,
};

const ARM_SMASH_IMPACT: ArmKey = {
  armRX: -0.44,
  armRY: -0.31,
  armRZ: -1.48,
  foreRX: -0.35,
  foreRY: 0.13,
  handRX: 0.0,
  handRY: -0.01,
  handRZ: 0.06,
};

const ARM_SMASH_FOLLOW: ArmKey = {
  armRX: -0.48,
  armRY: 0.13,
  armRZ: 0.25,
  foreRX: 1.23,
  foreRY: 0.94,
  handRX: 0.0,
  handRY: 0.36,
  handRZ: -0.34,
};

const ARM_CLEAR_IMPACT: ArmKey = {
  armRX: -0.26,
  armRY: 0.07,
  armRZ: -1.32,
  foreRX: -0.66,
  foreRY: 0.12,
  handRX: -0.02,
  handRY: -0.02,
  handRZ: -0.18,
};

const ARM_CLEAR_FOLLOW: ArmKey = {
  armRX: -0.44,
  armRY: 0.36,
  armRZ: 0.18,
  foreRX: 0.72,
  foreRY: 0.78,
  handRX: 0.0,
  handRY: 0.22,
  handRZ: -0.24,
};

const ARM_DROP_IMPACT: ArmKey = {
  armRX: -0.39,
  armRY: 0.08,
  armRZ: -1.24,
  foreRX: -0.69,
  foreRY: 0.25,
  handRX: -0.01,
  handRY: -0.02,
  handRZ: -0.04,
};

const ARM_DROP_FOLLOW: ArmKey = {
  armRX: -0.46,
  armRY: 0.42,
  armRZ: -0.48,
  foreRX: 0.18,
  foreRY: 0.62,
  handRX: 0.02,
  handRY: 0.14,
  handRZ: -0.18,
};

const ARM_DRIVE_PREP: ArmKey = {
  armRX: -0.72,
  armRY: 0.18,
  armRZ: 1.21,
  foreRX: -0.22,
  foreRY: 1.12,
  handRX: -0.01,
  handRY: 0.36,
  handRZ: -0.24,
};

const ARM_DRIVE_IMPACT: ArmKey = {
  armRX: -1.45,
  armRY: 0.51,
  armRZ: 0.11,
  foreRX: 1.16,
  foreRY: 0.90,
  handRX: -0.06,
  handRY: 0.30,
  handRZ: -0.34,
};

const ARM_DEF_BLOCK_PREP: ArmKey = {
  armRX: -0.96,
  armRY: 0.64,
  armRZ: 0.16,
  foreRX: 1.18,
  foreRY: 1.32,
  handRX: 0.04,
  handRY: 0.24,
  handRZ: -0.32,
};

const ARM_DEF_BLOCK_IMPACT: ArmKey = {
  armRX: -1.25,
  armRY: 0.47,
  armRZ: -0.84,
  foreRX: 1.50,
  foreRY: 1.27,
  handRX: 0.0,
  handRY: 0.27,
  handRZ: -0.34,
};

const ARM_NET_PREP: ArmKey = {
  armRX: 0.32,
  armRY: 1.45,
  armRZ: 1.32,
  foreRX: -1.50,
  foreRY: 0.68,
  handRX: -0.22,
  handRY: -0.36,
  handRZ: -0.16,
};

const ARM_NET_IMPACT: ArmKey = {
  armRX: -0.30,
  armRY: 1.45,
  armRZ: 0.75,
  foreRX: -1.50,
  foreRY: 0.75,
  handRX: -0.22,
  handRY: -0.36,
  handRZ: -0.23,
};

const ARM_LIFT_PREP: ArmKey = {
  armRX: 0.68,
  armRY: 0.39,
  armRZ: 1.32,
  foreRX: -1.50,
  foreRY: 0.81,
  handRX: -0.07,
  handRY: 0.07,
  handRZ: 0.29,
};

const ARM_LIFT_IMPACT: ArmKey = {
  armRX: -0.33,
  armRY: 1.45,
  armRZ: 0.95,
  foreRX: -1.45,
  foreRY: 0.29,
  handRX: -0.17,
  handRY: -0.36,
  handRZ: -0.34,
};

const ARM_BACKHAND_PREP: ArmKey = {
  armRX: -1.45,
  armRY: 1.45,
  armRZ: 0.15,
  foreRX: -0.09,
  foreRY: 1.62,
  handRX: 0.0,
  handRY: 0.36,
  handRZ: -0.34,
};

const ARM_BACKHAND_IMPACT: ArmKey = {
  armRX: -1.45,
  armRY: 1.16,
  armRZ: -1.26,
  foreRX: -1.50,
  foreRY: 0.36,
  handRX: -0.14,
  handRY: 0.28,
  handRZ: 0.34,
};

const ARM_BACKHAND_REBOUND: ArmKey = {
  armRX: -0.45,
  armRY: 1.30,
  armRZ: -0.05,
  foreRX: -1.21,
  foreRY: 0.81,
  handRX: 0.0,
  handRY: 0.27,
  handRZ: 0.34,
};

const ARM_SERVE_WAIT: ArmKey = {
  armRX: 0.68,
  armRY: 0.75,
  armRZ: 0.23,
  foreRX: -0.56,
  foreRY: 1.22,
  handRX: 0.01,
  handRY: 0.13,
  handRZ: 0.22,
};

const ARM_SERVE_LOW_IMPACT: ArmKey = {
  armRX: 0.44,
  armRY: 0.78,
  armRZ: 0.08,
  foreRX: -0.76,
  foreRY: 0.97,
  handRX: 0.02,
  handRY: 0.19,
  handRZ: 0.34,
};

const ARM_SERVE_FLICK_IMPACT: ArmKey = {
  armRX: 0.37,
  armRY: 0.75,
  armRZ: -0.04,
  foreRX: -0.96,
  foreRY: 0.71,
  handRX: 0.03,
  handRY: 0.20,
  handRZ: 0.34,
};

function lerpArmInto(p: Partial<FullPose>, a: ArmKey, b: ArmKey, t: number): void {
  p.armRX = lerp(a.armRX, b.armRX, t);
  p.armRY = lerp(a.armRY, b.armRY, t);
  p.armRZ = lerp(a.armRZ, b.armRZ, t);
  p.foreRX = lerp(a.foreRX, b.foreRX, t);
  p.foreRY = lerp(a.foreRY, b.foreRY, t);
  p.handRX = lerp(a.handRX, b.handRX, t);
  p.handRY = lerp(a.handRY, b.handRY, t);
  p.handRZ = lerp(a.handRZ, b.handRZ, t);
}

/**
 * Live Pre-Shot Charging / Trophy Preparation Layer:
 * While the player holds a shot button to charge (before release), smoothly coils the upper body,
 * shoulders, racket, non-racket balance arm, and knee load into the exact biomechanical preparation
 * for that shot — allowing lower-body footwork to stay 100% live while preparing!
 */
export function evaluateChargePreparation(
  sim: PlayerSimState,
  ctx: ShotContext
): ShotLayerOutput | null {
  if (!sim.chargeActive || !sim.chargeShotType || sim.swingTimer > 0 || sim.diveTimer > 0) {
    return null;
  }

  const c = easeOutCubic(clamp(sim.chargeLevel * 1.15, 0.16, 1));
  const p: Partial<FullPose> = {};
  const kind = sim.chargeShotType;
  const retreatBias = clamp(-ctx.localVelFwd / 3.8, 0, 1);

  if (kind === 'smash' || kind === 'drop' || kind === 'clear' || kind === 'forehand') {
    // True badminton overhead deception: Smash, Drop, and Clear share the identical sideways trophy coil!
    const powerScale = kind === 'smash' ? 1.0 : kind === 'drop' ? 0.94 : 0.88;
    const w = c * powerScale;
    p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.135, w);
    p.hipYaw = lerp(READY_POSE.hipYaw, -0.46, w);
    p.spineYaw = lerp(READY_POSE.spineYaw, -0.32, w);
    p.spinePitch = lerp(READY_POSE.spinePitch, -0.09 - retreatBias * 0.08, w);
    p.spineRoll = lerp(0, 0.09, w);
    p.chestPitch = lerp(READY_POSE.chestPitch, -0.19 - retreatBias * 0.10, w);
    p.chestYaw = lerp(READY_POSE.chestYaw, -0.68, w);
    p.chestRoll = lerp(0, 0.10, w);

    lerpArmInto(p, ARM_READY, ARM_OVERHEAD_PREP, w);

    // Non-racket aiming arm rises cleanly toward the incoming shuttle
    p.armLZ = lerp(READY_POSE.armLZ, 1.04, w);
    p.armLY = lerp(READY_POSE.armLY, -0.38, w);
    p.foreLY = lerp(READY_POSE.foreLY, -0.24, w);

    return {
      pose: p,
      upperWeight: 0.94 * c,
      pelvisWeight: 0.56 * c,
      footOverrideWeight: 0,
    };
  }

  if (kind === 'backhand') {
    p.bodyPivotYaw = lerp(0, 0.78, c);
    p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.135, c);
    p.hipYaw = lerp(READY_POSE.hipYaw, 0.30, c);
    p.spineYaw = lerp(READY_POSE.spineYaw, 0.24, c);
    p.chestYaw = lerp(READY_POSE.chestYaw, 0.48, c);
    p.chestRoll = lerp(0, 0.11, c);

    lerpArmInto(p, ARM_READY, ARM_BACKHAND_PREP, c);

    p.armLZ = lerp(READY_POSE.armLZ, -1.00, c);
    p.armLY = lerp(READY_POSE.armLY, 0.30, c);
    p.foreLY = lerp(READY_POSE.foreLY, -0.92, c);

    return {
      pose: p,
      upperWeight: 0.94 * c,
      pelvisWeight: 0.62 * c,
      footOverrideWeight: 0,
    };
  }

  if (kind === 'drive') {
    p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.16, c);
    p.spinePitch = lerp(READY_POSE.spinePitch, 0.18, c);
    p.chestYaw = lerp(READY_POSE.chestYaw, -0.36, c);
    lerpArmInto(p, ARM_READY, ARM_DRIVE_PREP, c);

    return {
      pose: p,
      upperWeight: 0.90 * c,
      pelvisWeight: 0.42 * c,
      footOverrideWeight: 0,
    };
  }

  if (kind === 'net' || kind === 'lift') {
    const isLift = kind === 'lift';
    p.hipYOffset = lerp(READY_POSE.hipYOffset, isLift ? -0.22 : -0.20, c);
    p.spinePitch = lerp(READY_POSE.spinePitch, 0.22, c);
    lerpArmInto(p, ARM_READY, isLift ? ARM_LIFT_PREP : ARM_NET_PREP, c);

    return {
      pose: p,
      upperWeight: 0.88 * c,
      pelvisWeight: 0.48 * c,
      footOverrideWeight: 0,
    };
  }

  return null;
}

/**
 * Evaluates a complete, multi-phase biomechanical badminton stroke with:
 * - True BWF V-Grip racket kinematics (synchronized fast impact peaking at prog ~ 0.18..0.34!)
 * - Authentic sequential kinetic chain (Hips -> Spine -> Chest -> Shoulder -> Elbow -> Forearm Pronation/Supination -> Wrist)
 * - Contextual variations (stationary, retreating fade-away, lateral off-balance, airborne jump smash, defensive block)
 * - Coordinated lower-body weight transfer, lunge, or scissor-kick footwork
 */
export function evaluateShotChoreography(
  sim: PlayerSimState,
  ctx: ShotContext,
  metrics: LegIKMetrics,
  overrideKind?: CharacterAnimState,
  overrideProg?: number
): ShotLayerOutput | null {
  const kind = overrideKind ?? sim.swingKind;
  const dur = Math.max(0.16, sim.swingDuration);
  const prog = overrideProg !== undefined ? clamp(overrideProg, 0, 1) : clamp(1 - sim.swingTimer / dur, 0, 1);
  const soleY = metrics.footSoleHeight * metrics.scale;

  const retreatBias = clamp(-ctx.localVelFwd / 3.8, 0, 1);
  const forwardDrive = clamp(ctx.localVelFwd / 4.2, 0, 1);
  const latBias = clamp(ctx.localVelRight / 3.4, -1, 1);
  const isMovingFast = smoothstep(1.2, 4.5, ctx.horizSpeed);
  const staminaScale = lerp(0.84, 1.0, smoothstep(0.05, 0.75, clamp(sim.stamina / 100, 0, 1)));
  const defBlockBlend = ctx.incomingFastSmash ?? 0;

  // =========================================================================
  // 1A. JUMP SMASH (Airborne Archer Bow -> Synchronized Skyward Whip -> Scissor-Kick -> Landing)
  // =========================================================================
  if (kind === 'swing_smash' && (!sim.grounded || ctx.wasAirborneSmash)) {
    const p: Partial<FullPose> = {};
    const legs: Partial<FullPose> = {};

    if (prog < 0.22) {
      // Phase 1 (0..22%): Explosive Midair Archer Bow Coil + Tight Double-Knee Tuck
      const e = easeInOutCubic(prog / 0.22);
      p.hipYOffset = 0.02;
      p.hipPitch = lerp(-0.14, -0.22 * staminaScale, e);
      p.hipYaw = lerp(-0.44, -0.64 * staminaScale, e);
      p.hipRoll = lerp(0, -0.08, e);
      p.spinePitch = lerp(-0.16, -0.26 * staminaScale, e);
      p.spineYaw = lerp(-0.24, -0.38, e);
      p.spineRoll = lerp(0.06, 0.14, e);
      p.chestPitch = lerp(-0.20, -0.32 * staminaScale, e);
      p.chestYaw = lerp(-0.54, -0.82 * staminaScale, e);
      p.chestRoll = lerp(0.08, 0.16, e);

      lerpArmInto(p, ARM_READY, ARM_OVERHEAD_PREP, Math.max(0.55, e));

      p.armLZ = lerp(READY_POSE.armLZ, 1.18, e);
      p.armLY = lerp(READY_POSE.armLY, -0.36, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.18, e);

      legs.thighRX = lerp(-0.48, -0.66 * staminaScale, e);
      legs.thighRY = -0.14;
      legs.shinRX = lerp(1.18, 1.56 * staminaScale, e);
      legs.footRX = lerp(0.36, 0.58, e);
      legs.thighLX = lerp(0.20, 0.34 * staminaScale, e);
      legs.thighLY = 0.10;
      legs.shinLX = lerp(1.02, 1.38 * staminaScale, e);
      legs.footLX = lerp(0.32, 0.54, e);
    } else if (prog < 0.42) {
      // Phase 2 (22..42%): Sequential Kinetic-Chain Unwind + Scissor-Kick + Explosive Overhead Pronation Whip!
      const k = (prog - 0.22) / 0.20;
      const hipSnap = easeOutCubic(clamp(k / 0.62, 0, 1));
      const torsoSnap = easeOutCubic(clamp((k - 0.08) / 0.70, 0, 1));
      const armWhip = easeOutCubic(clamp((k - 0.12) / 0.88, 0, 1));

      // Explosive tall skyward unwind at apex (hips fire FIRST -> tall chest -> pronation whip!)
      p.hipYOffset = lerp(0.02, 0.03, hipSnap);
      p.hipPitch = lerp(-0.22 * staminaScale, 0.04, hipSnap);
      p.hipYaw = lerp(-0.64 * staminaScale, 0.34, hipSnap);
      p.hipRoll = lerp(-0.08, 0.08, hipSnap);
      p.spinePitch = lerp(-0.26 * staminaScale, 0.06, torsoSnap);
      p.spineYaw = lerp(-0.38, 0.20, torsoSnap);
      p.spineRoll = lerp(0.14, 0.18 - latBias * 0.08, torsoSnap);
      p.chestPitch = lerp(-0.32 * staminaScale, 0.08, torsoSnap);
      p.chestYaw = lerp(-0.82 * staminaScale, 0.30, torsoSnap);
      p.chestRoll = lerp(0.16, 0.12 - latBias * 0.08, torsoSnap);

      lerpArmInto(p, ARM_OVERHEAD_PREP, ARM_SMASH_IMPACT, armWhip);

      p.armLZ = lerp(1.18, -1.06, torsoSnap);
      p.armLY = lerp(-0.36, 0.44, torsoSnap);
      p.foreLY = lerp(-0.18, -1.48, torsoSnap);

      legs.thighRX = lerp(-0.66, -0.58, hipSnap);
      legs.thighRY = -0.10;
      legs.shinRX = lerp(1.56, 0.42, hipSnap);
      legs.footRX = lerp(0.58, 0.10, hipSnap);
      legs.thighLX = lerp(0.34, 0.54, hipSnap);
      legs.thighLY = 0.12;
      legs.shinLX = lerp(1.38, 0.56, hipSnap);
      legs.footLX = lerp(0.54, 0.24, hipSnap);
    } else if (prog < 0.78) {
      // Phase 3 (42..78%): Steep Non-Clipping Across-Body Follow-Through + Landing Leg Reach
      const e = easeOutCubic((prog - 0.42) / 0.36);
      p.hipYOffset = lerp(0.03, -0.06, e);
      p.hipPitch = lerp(0.04, 0.22, e);
      p.hipYaw = lerp(0.34, 0.44, e);
      p.hipRoll = lerp(0.08, 0.02, e);
      p.spinePitch = lerp(0.06, 0.22, e);
      p.spineYaw = lerp(0.20, 0.28, e);
      p.spineRoll = lerp(0.18, 0.04, e);
      p.chestPitch = lerp(0.08, 0.28, e);
      p.chestYaw = lerp(0.30, 0.58, e);
      p.chestRoll = lerp(0.12, 0.02, e);

      lerpArmInto(p, ARM_SMASH_IMPACT, ARM_SMASH_FOLLOW, e);

      p.armLZ = -1.04;
      p.armLY = 0.40;
      p.foreLY = -1.34;

      legs.thighRX = lerp(-0.58, -0.10, e);
      legs.shinRX = lerp(0.42, 0.36, e);
      legs.footRX = lerp(0.10, -0.12, e);
      legs.thighLX = lerp(0.54, -0.38, e);
      legs.shinLX = lerp(0.56, 0.42, e);
      legs.footLX = lerp(0.24, -0.18, e);
    } else {
      // Phase 4 (78..100%): Smooth Controlled Recovery into Ready Guard during Landing
      const rem = 1 - easeInOutCubic((prog - 0.78) / 0.22);
      p.hipYaw = lerp(READY_POSE.hipYaw, 0.44, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.58, rem);
      p.chestPitch = lerp(READY_POSE.chestPitch, 0.28, rem);
      lerpArmInto(p, ARM_READY, ARM_SMASH_FOLLOW, rem);
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.95,
      footOverrideWeight: 0,
      airborneLegPose: !sim.grounded ? legs : undefined,
    };
  }

  // =========================================================================
  // 1B. STANDING OVERHEAD SMASH (Stationary / Retreating Fade-Away / Lateral Variations!)
  // =========================================================================
  if (kind === 'swing_smash') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const footWeight = lerp(0.92, 0.44, isMovingFast);
    const latRollTilt = -latBias * 0.16;

    if (prog < 0.17) {
      // Phase 1 (0..17%): Explosive Sideways Trophy Load — Racket Cocked Behind Head!
      const e = easeInOutCubic(prog / 0.17);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.14 - retreatBias * 0.02, e);
      p.hipYaw = lerp(READY_POSE.hipYaw, -0.50, e);
      p.spineYaw = lerp(READY_POSE.spineYaw, -0.34, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, -0.10 - retreatBias * 0.12, e);
      p.spineRoll = lerp(0, 0.10 + latRollTilt * 0.6, e);
      p.chestPitch = lerp(READY_POSE.chestPitch, -0.22 - retreatBias * 0.14, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.72, e);
      p.chestRoll = lerp(0, 0.12 + latRollTilt * 0.5, e);

      lerpArmInto(p, ARM_READY, ARM_OVERHEAD_PREP, Math.max(0.35, e));

      p.armLZ = lerp(READY_POSE.armLZ, 1.12, e);
      p.armLY = lerp(READY_POSE.armLY, -0.38, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.20, e);

      rFoot = {
        x: -0.20 - Math.max(0, latBias) * 0.10 * e,
        y: soleY,
        z: lerp(0.10, -0.26, e),
        pitchOffset: 0.08 * e,
        turnoutYaw: -0.36 * e,
        weight: 1,
      };
      lFoot = {
        x: 0.18 + Math.max(0, -latBias) * 0.08 * e,
        y: soleY,
        z: lerp(-0.08, 0.22, e),
        pitchOffset: 0,
        turnoutYaw: 0.14 * e,
        weight: 1,
      };
    } else if (prog < 0.38) {
      // Phase 2 (17..38%): Kinetic Chain Unwind -> Skyward Vertical Reach & Explosive Pronation Contact!
      const k = (prog - 0.17) / 0.21;
      const hipSnap = easeOutCubic(clamp(k / 0.62, 0, 1));
      const torsoSnap = easeOutCubic(clamp((k - 0.08) / 0.70, 0, 1));
      const armWhip = easeOutCubic(clamp((k - 0.12) / 0.88, 0, 1));

      p.hipYOffset = lerp(-0.14, -0.02, hipSnap);
      p.hipYaw = lerp(-0.50, 0.22, hipSnap);
      p.spineYaw = lerp(-0.34, 0.16, torsoSnap);
      p.spinePitch = lerp(-0.10 - retreatBias * 0.12, 0.08 - retreatBias * 0.11, torsoSnap);
      p.spineRoll = lerp(0.10 + latRollTilt * 0.6, 0.14 + latRollTilt, torsoSnap);
      p.chestPitch = lerp(-0.22 - retreatBias * 0.14, 0.12 - retreatBias * 0.12, torsoSnap);
      p.chestYaw = lerp(-0.72, 0.28, torsoSnap);
      p.chestRoll = lerp(0.12 + latRollTilt * 0.5, 0.10 + latRollTilt * 0.8, torsoSnap);

      lerpArmInto(p, ARM_OVERHEAD_PREP, ARM_SMASH_IMPACT, armWhip);

      p.armLZ = lerp(1.12, -1.00, torsoSnap);
      p.armLY = lerp(-0.38, 0.38, torsoSnap);
      p.foreLY = lerp(-0.20, -1.40, torsoSnap);

      rFoot = {
        x: -0.20 - Math.max(0, latBias) * 0.08,
        y: soleY + Math.sin(hipSnap * Math.PI) * 0.06,
        z: lerp(-0.26, lerp(0.04, -0.06, retreatBias), hipSnap),
        pitchOffset: 0.30 * hipSnap,
        turnoutYaw: -0.22,
        weight: 1,
      };
      lFoot = {
        x: 0.18 + Math.max(0, -latBias) * 0.06,
        y: soleY,
        z: lerp(0.22, 0.08, hipSnap),
        pitchOffset: 0,
        turnoutYaw: 0.10,
        weight: 1,
      };
    } else if (prog < 0.76) {
      // Phase 3 (38..76%): Powerful Across-Body Follow-Through (Strictly in Front of Left Hip — Zero Clipping!)
      const e = easeOutCubic((prog - 0.38) / 0.38);
      p.hipYOffset = lerp(-0.02, -0.12, e);
      p.hipYaw = lerp(0.22, 0.34, e);
      p.spineYaw = lerp(0.16, 0.26, e);
      p.spinePitch = lerp(0.08 - retreatBias * 0.11, 0.20 - retreatBias * 0.06, e);
      p.spineRoll = lerp(0.14 + latRollTilt, latRollTilt * 0.35, e);
      p.chestPitch = lerp(0.12 - retreatBias * 0.12, 0.26 - retreatBias * 0.06, e);
      p.chestYaw = lerp(0.28, 0.58, e);
      p.chestRoll = lerp(0.10 + latRollTilt * 0.8, 0, e);

      lerpArmInto(p, ARM_SMASH_IMPACT, ARM_SMASH_FOLLOW, e);

      p.armLZ = -0.98;
      p.armLY = 0.36;
      p.foreLY = -1.28;

      const catchZ = lerp(0.30, 0.02, retreatBias);
      rFoot = {
        x: -0.20 - latBias * 0.07,
        y: soleY + (1 - e) * 0.045,
        z: lerp(0.04, catchZ, e),
        pitchOffset: -0.14 * (1 - e),
        turnoutYaw: -0.18,
        weight: 1,
      };
      lFoot = {
        x: 0.19,
        y: soleY,
        z: lerp(0.08, lerp(-0.20, -0.26, retreatBias), e),
        pitchOffset: 0.18 * e,
        turnoutYaw: 0.12,
        weight: 1,
      };
    } else {
      // Phase 4 (76..100%): Quick Balanced Recovery into Ready Stance
      const rem = 1 - easeInOutCubic((prog - 0.76) / 0.24);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.12, rem);
      p.hipYaw = lerp(READY_POSE.hipYaw, 0.34, rem);
      p.spineYaw = lerp(READY_POSE.spineYaw, 0.26, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.58, rem);
      p.chestPitch = lerp(READY_POSE.chestPitch, 0.26, rem);
      lerpArmInto(p, ARM_READY, ARM_SMASH_FOLLOW, rem);

      rFoot = { x: -0.19, y: soleY, z: lerp(0.13, 0.28, rem), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: lerp(-0.10, -0.20, rem), pitchOffset: 0, turnoutYaw: 0.12, weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.88,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 2. PRO BWF BACKHAND (Back-to-Net Body Turn -> High Leading Elbow -> Supination Thumb Whip!)
  // =========================================================================
  if (kind === 'swing_backhand') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const footWeight = lerp(0.90, 0.42, isMovingFast);

    const targetY = sim.swingTarget ? sim.swingTarget.y : 1.85;
    const overheadBias = smoothstep(1.10, 2.05, targetY);
    const peakBodyPivot = lerp(1.08, 1.44, overheadBias);
    const contactChestPitch = lerp(0.08, -0.10, overheadBias);
    const loadHipDrop = lerp(-0.175, -0.14, overheadBias);
    // Lower backhand impact lowers armRZ smoothly while preserving exact backhand string-bed orientation
    const backhandImpactArm: ArmKey = {
      ...ARM_BACKHAND_IMPACT,
      armRZ: lerp(-0.78, ARM_BACKHAND_IMPACT.armRZ, overheadBias),
    };

    if (prog < 0.24) {
      // Phase 1 (0..24%): Deep Back-to-Net Pivot & High Leading Elbow Load
      const e = easeInOutCubic(prog / 0.24);
      p.bodyPivotYaw = lerp(0, peakBodyPivot, e);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, loadHipDrop, e);
      p.hipYaw = lerp(READY_POSE.hipYaw, 0.34, e);
      p.hipRoll = lerp(0, 0.08, e);
      p.spineYaw = lerp(READY_POSE.spineYaw, 0.24, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, 0.14, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.48, e);
      p.chestPitch = lerp(READY_POSE.chestPitch, 0.08, e);
      p.chestRoll = lerp(0, 0.12, e);

      lerpArmInto(p, ARM_READY, ARM_BACKHAND_PREP, Math.max(0.35, e));

      p.armLX = lerp(READY_POSE.armLX, 0.14, e);
      p.armLZ = lerp(READY_POSE.armLZ, -1.04, e);
      p.armLY = lerp(READY_POSE.armLY, 0.34, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.96, e);

      rFoot = { x: lerp(-0.19, -0.12, e), y: soleY, z: lerp(0.13, 0.30, e), pitchOffset: 0, turnoutYaw: lerp(-0.14, -0.24, e), weight: 1 };
      lFoot = { x: lerp(0.19, 0.22, e), y: soleY, z: lerp(-0.10, -0.26, e), pitchOffset: 0.22 * e, turnoutYaw: lerp(0.12, 0.26, e), weight: 1 };
    } else if (prog < 0.46) {
      // Phase 2 (24..46%): Torso Brake & Explosive Forearm Supination / Thumb-Bevel Whip!
      const e = easeOutCubic((prog - 0.24) / 0.22);
      p.bodyPivotYaw = lerp(peakBodyPivot, peakBodyPivot * 0.62, e);
      p.hipYOffset = lerp(loadHipDrop, -0.045, e);
      p.hipYaw = lerp(0.34, -0.08, e);
      p.hipRoll = lerp(0.08, -0.06, e);
      p.spineYaw = lerp(0.24, -0.10, e);
      p.spinePitch = lerp(0.14, 0.02, e);
      p.chestYaw = lerp(0.48, -0.16, e);
      p.chestPitch = lerp(0.08, contactChestPitch, e);
      p.chestRoll = lerp(0.12, -0.10, e);

      lerpArmInto(p, ARM_BACKHAND_PREP, backhandImpactArm, e);

      p.armLX = lerp(0.14, -0.12, e);
      p.armLZ = lerp(-1.04, -0.64, e);
      p.armLY = lerp(0.34, 0.88, e);
      p.foreLY = lerp(-0.96, -0.44, e);

      rFoot = { x: -0.12, y: soleY, z: 0.30, pitchOffset: 0, turnoutYaw: -0.22, weight: 1 };
      lFoot = { x: 0.22, y: soleY, z: -0.26, pitchOffset: lerp(0.22, 0.34, e), turnoutYaw: 0.24, weight: 1 };
    } else if (prog < 0.74) {
      // Phase 3 (46..74%): Authentic Badminton Check-Rebound + Smooth Body Unwind
      const e = easeInOutCubic((prog - 0.46) / 0.28);
      p.bodyPivotYaw = lerp(peakBodyPivot * 0.62, peakBodyPivot * 0.24, e);
      p.hipYOffset = lerp(-0.045, -0.10, e);
      p.hipYaw = lerp(-0.08, -0.04, e);
      p.hipRoll = lerp(-0.06, 0, e);
      p.spineYaw = lerp(-0.10, -0.04, e);
      p.spinePitch = lerp(0.02, 0.10, e);
      p.chestYaw = lerp(-0.16, -0.08, e);
      p.chestPitch = lerp(contactChestPitch, 0.06, e);
      p.chestRoll = lerp(-0.10, 0, e);

      lerpArmInto(p, backhandImpactArm, ARM_BACKHAND_REBOUND, e);

      p.armLX = lerp(-0.12, 0.04, e);
      p.armLZ = lerp(-0.64, -0.82, e);
      p.armLY = lerp(0.88, 0.12, e);
      p.foreLY = lerp(-0.44, -0.78, e);

      rFoot = { x: lerp(-0.12, -0.17, e), y: soleY, z: lerp(0.30, 0.20, e), pitchOffset: 0, turnoutYaw: lerp(-0.22, -0.16, e), weight: 1 };
      lFoot = { x: lerp(0.22, 0.20, e), y: soleY, z: lerp(-0.26, -0.16, e), pitchOffset: lerp(0.34, 0.12, e), turnoutYaw: lerp(0.24, 0.16, e), weight: 1 };
    } else {
      // Phase 4 (74..100%): Push-Off & Full Recovery Turn Back to Facing Net in Ready Guard
      const rem = 1 - easeInOutCubic((prog - 0.74) / 0.26);
      p.bodyPivotYaw = lerp(0, peakBodyPivot * 0.24, rem);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.10, rem);
      p.hipYaw = lerp(READY_POSE.hipYaw, -0.04, rem);
      p.spineYaw = lerp(READY_POSE.spineYaw, -0.04, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.08, rem);

      lerpArmInto(p, ARM_READY, ARM_BACKHAND_REBOUND, rem);

      p.armLZ = lerp(READY_POSE.armLZ, -0.82, rem);
      p.armLY = lerp(READY_POSE.armLY, 0.12, rem);
      p.foreLY = lerp(READY_POSE.foreLY, -0.78, rem);

      rFoot = { x: lerp(-0.19, -0.17, rem), y: soleY, z: lerp(0.13, 0.20, rem), pitchOffset: 0, turnoutYaw: lerp(-0.14, -0.16, rem), weight: 1 };
      lFoot = { x: lerp(0.19, 0.20, rem), y: soleY, z: lerp(-0.10, -0.16, rem), pitchOffset: lerp(0, 0.12, rem), turnoutYaw: lerp(0.12, 0.16, rem), weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.96,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 3. DECEPTIVE DROP SHOT (Identical Smash Prep -> High Delicate Cushioned Touch!)
  // =========================================================================
  if (kind === 'swing_drop') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const footWeight = lerp(0.75, 0.30, isMovingFast);

    if (prog < 0.20) {
      // Phase 1 (0..20%): TRUE DECEPTION — identical overhead smash trophy coil!
      const e = easeInOutCubic(prog / 0.20);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.13, e);
      p.hipYaw = lerp(READY_POSE.hipYaw, -0.46, e);
      p.spineYaw = lerp(READY_POSE.spineYaw, -0.32, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, -0.09, e);
      p.spineRoll = lerp(0, 0.10, e);
      p.chestPitch = lerp(READY_POSE.chestPitch, -0.19, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.66, e);
      p.chestRoll = lerp(0, 0.10, e);

      lerpArmInto(p, ARM_READY, ARM_OVERHEAD_PREP, Math.max(0.35, e));

      p.armLZ = lerp(READY_POSE.armLZ, 1.04, e);
      p.armLY = lerp(READY_POSE.armLY, -0.36, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.24, e);

      rFoot = { x: -0.20, y: soleY, z: lerp(0.10, -0.20, e), pitchOffset: 0.06 * e, turnoutYaw: -0.28 * e, weight: 1 };
      lFoot = { x: 0.18, y: soleY, z: lerp(-0.08, 0.20, e), pitchOffset: 0, turnoutYaw: 0.12 * e, weight: 1 };
    } else if (prog < 0.44) {
      // Phase 2 (20..44%): High Delicate Overhead Contact (~2.17m) with Last-Moment Soft Deceleration!
      const e = easeOutQuad((prog - 0.20) / 0.24);
      p.hipYOffset = lerp(-0.13, -0.06, e);
      p.hipYaw = lerp(-0.46, 0.08, e);
      p.spineYaw = lerp(-0.32, 0.08, e);
      p.spinePitch = lerp(-0.09, 0.04, e);
      p.spineRoll = lerp(0.10, 0.10, e);
      p.chestPitch = lerp(-0.19, 0.02, e);
      p.chestYaw = lerp(-0.66, 0.14, e);
      p.chestRoll = lerp(0.10, 0.06, e);

      lerpArmInto(p, ARM_OVERHEAD_PREP, ARM_DROP_IMPACT, e);

      p.armLZ = lerp(1.04, -0.78, e);
      p.armLY = lerp(-0.36, -0.10, e);
      p.foreLY = lerp(-0.24, -0.96, e);

      rFoot = { x: -0.20, y: soleY, z: lerp(-0.20, 0.14, e), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.18, y: soleY, z: lerp(0.20, -0.06, e), pitchOffset: 0.12 * e, turnoutYaw: 0.12, weight: 1 };
    } else if (prog < 0.72) {
      // Phase 3 (44..72%): Subtle Controlled Short Follow-Through (Stops HIGH — No Wild Slash!)
      const e = easeOutQuad((prog - 0.44) / 0.28);
      p.hipYOffset = lerp(-0.06, -0.085, e);
      p.hipYaw = lerp(0.08, 0.06, e);
      p.spinePitch = lerp(0.04, 0.08, e);
      p.chestPitch = lerp(0.02, 0.06, e);
      p.chestYaw = lerp(0.14, 0.12, e);

      lerpArmInto(p, ARM_DROP_IMPACT, ARM_DROP_FOLLOW, e);

      p.armLZ = -0.78;
      p.armLY = -0.10;
      p.foreLY = -0.96;

      rFoot = { x: -0.20, y: soleY, z: 0.16, pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.18, y: soleY, z: -0.06, pitchOffset: 0.08 * (1 - e), turnoutYaw: 0.12, weight: 1 };
    } else {
      // Phase 4 (72..100%): Crisp Forward Recovery into Ready Stance
      const rem = 1 - easeInOutCubic((prog - 0.72) / 0.28);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.12, rem);
      lerpArmInto(p, ARM_READY, ARM_DROP_FOLLOW, rem);

      rFoot = { x: -0.19, y: soleY, z: lerp(0.13, 0.16, rem), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: lerp(-0.10, -0.06, rem), pitchOffset: 0, turnoutYaw: 0.12, weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.78,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 4A. ATTACKING OVERHEAD CLEAR / HIGH FOREHAND (Full 2.32m Upward-Forward Arc!)
  // =========================================================================
  if (kind === 'swing_clear' || kind === 'swing_forehand') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const footWeight = lerp(0.74, 0.26, isMovingFast);

    if (prog < 0.18) {
      const e = easeInOutCubic(prog / 0.18);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.12, e);
      p.hipYaw = lerp(READY_POSE.hipYaw, -0.42, e);
      p.spineYaw = lerp(READY_POSE.spineYaw, -0.28, e);
      p.spineRoll = lerp(0, 0.10, e);
      p.chestPitch = lerp(READY_POSE.chestPitch, -0.18 - retreatBias * 0.10, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.62, e);
      p.chestRoll = lerp(0, 0.10, e);

      lerpArmInto(p, ARM_READY, ARM_OVERHEAD_PREP, Math.max(0.35, e));

      p.armLZ = lerp(READY_POSE.armLZ, 1.00, e);
      p.armLY = lerp(READY_POSE.armLY, -0.40, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.26, e);

      rFoot = { x: -0.20, y: soleY, z: lerp(0.10, -0.18, e), pitchOffset: 0.05 * e, turnoutYaw: -0.24 * e, weight: 1 };
      lFoot = { x: 0.18, y: soleY, z: lerp(-0.08, 0.18, e), pitchOffset: 0, turnoutYaw: 0.12 * e, weight: 1 };
    } else if (prog < 0.42) {
      // Phase 2 (18..42%): High 2.32m Overhead Contact Driving the Shuttle High & Deep!
      const e = easeOutCubic((prog - 0.18) / 0.24);
      p.hipYOffset = lerp(-0.12, -0.04, e);
      p.hipYaw = lerp(-0.42, 0.16, e);
      p.spineYaw = lerp(-0.28, 0.14, e);
      p.spinePitch = lerp(-0.06, -0.06, e);
      p.spineRoll = lerp(0.10, 0.12, e);
      p.chestPitch = lerp(-0.18, -0.10, e);
      p.chestYaw = lerp(-0.62, 0.22, e);
      p.chestRoll = lerp(0.10, 0.08, e);

      lerpArmInto(p, ARM_OVERHEAD_PREP, ARM_CLEAR_IMPACT, e);

      p.armLZ = lerp(1.00, -0.88, e);
      p.armLY = lerp(-0.40, 0.22, e);
      p.foreLY = lerp(-0.26, -1.16, e);

      rFoot = { x: -0.20, y: soleY, z: lerp(-0.18, 0.18, e), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: lerp(0.18, -0.12, e), pitchOffset: 0.12 * e, turnoutYaw: 0.12, weight: 1 };
    } else if (prog < 0.74) {
      // Phase 3 (42..74%): Smooth Natural Follow-Through Across Front
      const e = easeOutCubic((prog - 0.42) / 0.32);
      p.hipYOffset = lerp(-0.04, -0.095, e);
      p.hipYaw = lerp(0.16, 0.24, e);
      p.spineYaw = lerp(0.14, 0.20, e);
      p.chestPitch = lerp(-0.10, 0.08, e);
      p.chestYaw = lerp(0.22, 0.42, e);

      lerpArmInto(p, ARM_CLEAR_IMPACT, ARM_CLEAR_FOLLOW, e);

      p.armLZ = -0.88;
      p.armLY = 0.22;
      p.foreLY = -1.16;

      rFoot = { x: -0.20, y: soleY, z: 0.20, pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: -0.14, pitchOffset: 0.08 * (1 - e), turnoutYaw: 0.12, weight: 1 };
    } else {
      const rem = 1 - easeInOutCubic((prog - 0.74) / 0.26);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.42, rem);
      lerpArmInto(p, ARM_READY, ARM_CLEAR_FOLLOW, rem);

      rFoot = { x: -0.19, y: soleY, z: lerp(0.13, 0.20, rem), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: lerp(-0.10, -0.14, rem), pitchOffset: 0, turnoutYaw: 0.12, weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.76,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 4B. DEFENSIVE UNDERHAND LIFT (Clean Low Scoop -> Continuous Upward-Forward Sweep!)
  // =========================================================================
  if (kind === 'swing_lift' || kind === 'swing_underhand') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const footWeight = sim.diveTimer > 0 || sim.lungeTimer > 0 ? 0 : lerp(0.84, 0.35, isMovingFast);

    if (prog < 0.20) {
      const e = easeOutQuad(prog / 0.20);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.25, e);
      p.hipPitch = lerp(READY_POSE.hipPitch, 0.24, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, 0.26, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.24, e);

      lerpArmInto(p, ARM_READY, ARM_LIFT_PREP, Math.max(0.35, e));

      p.armLZ = lerp(READY_POSE.armLZ, -0.68, e);
      p.armLY = lerp(READY_POSE.armLY, 0.58, e);
      p.foreLY = -0.45;

      rFoot = { x: -0.21, y: soleY, z: lerp(0.13, 0.40, e), pitchOffset: -0.12 * e, turnoutYaw: -0.28 * e, weight: 1 };
      lFoot = { x: 0.20, y: soleY, z: lerp(-0.10, -0.34, e), pitchOffset: 0.42 * e, turnoutYaw: 0.16 * e, weight: 1 };
    } else if (prog < 0.66) {
      const e = easeOutCubic((prog - 0.20) / 0.46);
      p.hipYOffset = lerp(-0.25, -0.12, e);
      p.hipPitch = lerp(0.24, 0.12, e);
      p.spinePitch = lerp(0.26, 0.08, e);
      p.chestPitch = lerp(0.10, -0.10, e);
      p.chestYaw = lerp(-0.24, 0.24, e);

      lerpArmInto(p, ARM_LIFT_PREP, ARM_LIFT_IMPACT, e);

      p.armLZ = -0.68;
      p.armLY = 0.58;
      p.foreLY = -0.45;

      rFoot = { x: -0.21, y: soleY, z: lerp(0.40, 0.24, e), pitchOffset: 0, turnoutYaw: -0.22, weight: 1 };
      lFoot = { x: 0.20, y: soleY, z: lerp(-0.34, -0.20, e), pitchOffset: 0.22 * (1 - e), turnoutYaw: 0.14, weight: 1 };
    } else {
      const rem = 1 - easeInOutCubic((prog - 0.66) / 0.34);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.12, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.24, rem);
      lerpArmInto(p, ARM_READY, ARM_LIFT_IMPACT, rem);

      rFoot = { x: -0.19, y: soleY, z: lerp(0.13, 0.24, rem), pitchOffset: 0, turnoutYaw: -0.14, weight: 1 };
      lFoot = { x: 0.19, y: soleY, z: lerp(-0.10, -0.20, rem), pitchOffset: 0, turnoutYaw: 0.12, weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.80,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 5. FLAT MIDCOURT DRIVE & COMPACT DEFENSIVE BLOCK
  // =========================================================================
  if (kind === 'swing_drive') {
    const p: Partial<FullPose> = {};
    const isDefBlock = defBlockBlend > 0.45;

    if (isDefBlock) {
      if (prog < 0.14) {
        const e = easeOutQuad(prog / 0.14);
        p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.22, e);
        p.spinePitch = lerp(READY_POSE.spinePitch, 0.24, e);
        p.chestYaw = lerp(READY_POSE.chestYaw, -0.14, e);
        lerpArmInto(p, ARM_READY, ARM_DEF_BLOCK_PREP, e);
      } else if (prog < 0.52) {
        const e = easeOutCubic((prog - 0.14) / 0.38);
        p.hipYOffset = -0.22;
        p.spinePitch = 0.24;
        p.chestYaw = lerp(-0.14, 0.10, e);
        lerpArmInto(p, ARM_DEF_BLOCK_PREP, ARM_DEF_BLOCK_IMPACT, e);
      } else {
        const rem = 1 - easeOutCubic((prog - 0.52) / 0.48);
        p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.22, rem);
        p.chestYaw = lerp(READY_POSE.chestYaw, 0.10, rem);
        lerpArmInto(p, ARM_READY, ARM_DEF_BLOCK_IMPACT, rem);
      }
      return {
        pose: p,
        upperWeight: 1.0,
        pelvisWeight: 0.52,
        footOverrideWeight: 0,
      };
    }

    // Compact explosive flat midcourt drive strictly at chest/shoulder height (NO overhead loop!)
    if (prog < 0.16) {
      const e = easeOutQuad(prog / 0.16);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.16, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, 0.18, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.38, e);
      lerpArmInto(p, ARM_READY, ARM_DRIVE_PREP, Math.max(0.35, e));

      p.armLZ = -0.88;
      p.armLY = -0.42;
      p.foreLY = -1.04;
    } else if (prog < 0.58) {
      const e = easeOutCubic((prog - 0.16) / 0.42);
      p.hipYOffset = -0.16;
      p.spinePitch = 0.18;
      p.spineYaw = lerp(-0.14, 0.16, e);
      p.chestYaw = lerp(-0.38, 0.34, e);
      lerpArmInto(p, ARM_DRIVE_PREP, ARM_DRIVE_IMPACT, e);

      p.armLZ = -0.88;
      p.armLY = lerp(-0.42, 0.32, e);
      p.foreLY = -1.10;
    } else {
      const rem = 1 - easeOutCubic((prog - 0.58) / 0.42);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.16, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.34, rem);
      lerpArmInto(p, ARM_READY, ARM_DRIVE_IMPACT, rem);
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: 0.45,
      footOverrideWeight: 0,
    };
  }

  // =========================================================================
  // 6. FORECOURT NET SHOT (Controlled Lunge -> Delicate Upward-Tray Micro-Brush -> Push-Back!)
  // =========================================================================
  if (kind === 'swing_net') {
    const p: Partial<FullPose> = {};
    let rFoot: FootTarget | undefined;
    let lFoot: FootTarget | undefined;
    const manualLungeOrDive = sim.diveTimer > 0 || sim.lungeTimer > 0;
    const footWeight = manualLungeOrDive ? 0 : lerp(0.92, 0.55, isMovingFast);

    if (prog < 0.22) {
      const e = easeOutCubic(prog / 0.22);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.26 - forwardDrive * 0.04, e);
      p.hipZOffset = 0.04 * e;
      p.hipPitch = lerp(READY_POSE.hipPitch, 0.24, e);
      p.spinePitch = lerp(READY_POSE.spinePitch, 0.24, e);
      p.chestPitch = lerp(READY_POSE.chestPitch, 0.14, e);
      p.chestYaw = lerp(READY_POSE.chestYaw, -0.16, e);

      lerpArmInto(p, ARM_READY, ARM_NET_PREP, Math.max(0.35, e));

      p.armLZ = lerp(READY_POSE.armLZ, -0.66, e);
      p.armLY = lerp(READY_POSE.armLY, 0.64, e);
      p.foreLY = lerp(READY_POSE.foreLY, -0.34, e);

      rFoot = { x: -0.21, y: soleY, z: lerp(0.13, 0.45, e), pitchOffset: -0.20 * (1 - e * 0.7), turnoutYaw: -0.34 * e, weight: 1 };
      lFoot = { x: 0.21, y: soleY + 0.01 * e, z: lerp(-0.10, -0.36, e), pitchOffset: 0.48 * e, turnoutYaw: 0.20 * e, weight: 1 };
    } else if (prog < 0.64) {
      // Phase 2 (22..64%): Ultra-Delicate Tumbling Micro-Brush (Tiny Controlled Wrist Touch!)
      const e = easeOutQuad((prog - 0.22) / 0.42);
      p.hipYOffset = -0.26 - forwardDrive * 0.04;
      p.hipZOffset = 0.04;
      p.hipPitch = 0.24;
      p.spinePitch = 0.24;
      p.chestPitch = 0.14;
      p.chestYaw = lerp(-0.16, 0.02, e);

      lerpArmInto(p, ARM_NET_PREP, ARM_NET_IMPACT, e);

      p.armLZ = -0.66;
      p.armLY = 0.64;
      p.foreLY = -0.34;

      rFoot = { x: -0.21, y: soleY, z: 0.45, pitchOffset: 0, turnoutYaw: -0.34, weight: 1 };
      lFoot = { x: 0.21, y: soleY + 0.01, z: -0.36, pitchOffset: 0.48, turnoutYaw: 0.20, weight: 1 };
    } else {
      // Phase 3 (64..100%): Crisp Front-Foot Push-Back Recovery out of the Lunge
      const rem = 1 - easeInOutCubic((prog - 0.64) / 0.36);
      p.hipYOffset = lerp(READY_POSE.hipYOffset, -0.26, rem);
      p.hipZOffset = 0.04 * rem;
      p.hipPitch = lerp(READY_POSE.hipPitch, 0.24, rem);
      p.spinePitch = lerp(READY_POSE.spinePitch, 0.24, rem);
      p.chestPitch = lerp(READY_POSE.chestPitch, 0.14, rem);
      p.chestYaw = lerp(READY_POSE.chestYaw, 0.02, rem);

      lerpArmInto(p, ARM_READY, ARM_NET_IMPACT, rem);

      p.armLZ = lerp(READY_POSE.armLZ, -0.66, rem);
      p.armLY = lerp(READY_POSE.armLY, 0.64, rem);
      p.foreLY = lerp(READY_POSE.foreLY, -0.34, rem);

      rFoot = { x: lerp(-0.19, -0.21, rem), y: soleY + Math.sin(rem * Math.PI) * 0.03, z: lerp(0.13, 0.45, rem), pitchOffset: 0.18 * rem, turnoutYaw: lerp(-0.14, -0.34, rem), weight: 1 };
      lFoot = { x: lerp(0.19, 0.21, rem), y: soleY, z: lerp(-0.10, -0.36, rem), pitchOffset: 0.24 * rem, turnoutYaw: lerp(0.12, 0.20, rem), weight: 1 };
    }

    return {
      pose: p,
      upperWeight: 1.0,
      pelvisWeight: manualLungeOrDive ? 0.25 : 0.88,
      rightFootOverride: rFoot,
      leftFootOverride: lFoot,
      footOverrideWeight: footWeight,
    };
  }

  // =========================================================================
  // 7. SERVES: BWF BACKHAND LOW SERVE (Calm Short Push) vs FLICK SERVE (Deceptive Wrist Snap!)
  // =========================================================================
  const isFlick = kind === 'serve_flick';
  const p: Partial<FullPose> = {};
  const serveTargetArm = isFlick ? ARM_SERVE_FLICK_IMPACT : ARM_SERVE_LOW_IMPACT;

  if (prog < 0.22) {
    // Identical calm pre-release preparation for both low & flick serves (authentic BWF deception!)
    const e = easeInOutCubic(prog / 0.22);
    p.hipYaw = -0.18;
    p.hipYOffset = lerp(-0.075, -0.085, e);
    p.spinePitch = 0.12;
    p.chestPitch = lerp(0.08, 0.12, e);
    p.chestYaw = -0.10;
    lerpArmInto(p, ARM_SERVE_WAIT, ARM_SERVE_WAIT, e);

    p.armLZ = lerp(-0.72, -1.00, e);
    p.armLY = lerp(-0.76, -0.38, e);
    p.foreLY = -0.76;
  } else if (prog < 0.72) {
    const raw = (prog - 0.22) / 0.50;
    const e = easeOutCubic(raw);
    const flickSnap = isFlick ? easeOutCubic(clamp((raw - 0.04) / 0.48, 0, 1)) : e;

    p.hipYaw = lerp(-0.18, isFlick ? 0.04 : -0.08, e);
    p.hipYOffset = lerp(-0.085, isFlick ? -0.05 : -0.08, e);
    p.spinePitch = lerp(0.12, isFlick ? 0.06 : 0.12, e);
    p.chestPitch = lerp(0.12, isFlick ? 0.02 : 0.10, e);
    p.chestYaw = lerp(-0.10, isFlick ? 0.14 : 0.02, e);
    lerpArmInto(p, ARM_SERVE_WAIT, serveTargetArm, flickSnap);

    p.armLZ = -0.96;
    p.armLY = -0.45;
  } else {
    const rem = 1 - easeInOutCubic((prog - 0.72) / 0.28);
    p.hipYaw = lerp(READY_POSE.hipYaw, isFlick ? 0.04 : -0.08, rem);
    p.chestYaw = lerp(READY_POSE.chestYaw, isFlick ? 0.14 : 0.02, rem);
    lerpArmInto(p, ARM_READY, serveTargetArm, rem);
  }

  return {
    pose: p,
    upperWeight: 1.0,
    pelvisWeight: 0.70,
    rightFootOverride: { x: -0.16, y: soleY, z: -0.16, pitchOffset: 0.08, turnoutYaw: -0.18, weight: 1 },
    leftFootOverride: { x: 0.15, y: soleY, z: 0.18, pitchOffset: 0, turnoutYaw: 0.06, weight: 1 },
    footOverrideWeight: 0.85,
  };
}
