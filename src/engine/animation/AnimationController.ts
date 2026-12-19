import type { CharacterAnimState, PlayerSimState, ShuttleSimState, Vec3 } from '@shared/types.ts';
import { FootworkController, type FootworkOutput } from './FootworkController.ts';
import {
  applyFootIK,
  applyShuttleGazeAndAnticipation,
  type FootTarget,
  type LegIKMetrics,
} from './IKSolvers.ts';
import { applyRacketContactAndClearanceIK } from './RacketKinematics.ts';
import {
  blendChannelsInto,
  clamp,
  clampAnatomicalPose,
  clonePose,
  createZeroVelPose,
  lerp,
  POSE_CHANNELS,
  RACKET_ARM_CHANNELS,
  READY_POSE,
  smoothstep,
  stepCriticallyDampedSpring,
  UPPER_BODY_CHANNELS,
  type FullPose,
  type PoseChannel,
} from './PoseTypes.ts';
import {
  evaluateChargePreparation,
  evaluateShotChoreography,
  type ShotContext,
} from './ShotChoreography.ts';

const PELVIS_CHANNELS: readonly PoseChannel[] = [
  'bodyPivotYaw',
  'hipXOffset',
  'hipYOffset',
  'hipZOffset',
  'hipPitch',
  'hipYaw',
  'hipRoll',
];

const AIRBORNE_LEG_CHANNELS: readonly PoseChannel[] = [
  'thighRX',
  'thighRY',
  'thighRZ',
  'shinRX',
  'footRX',
  'thighLX',
  'thighLY',
  'thighLZ',
  'shinLX',
  'footLX',
];

const RACKET_CHANNEL_SET = new Set<PoseChannel>(RACKET_ARM_CHANNELS);
const UPPER_CHANNEL_SET = new Set<PoseChannel>(UPPER_BODY_CHANNELS);

function blendFootTarget(base: FootTarget, over: FootTarget, w: number): FootTarget {
  if (w <= 0.001) return base;
  const t = Math.min(1, w);
  return {
    x: lerp(base.x, over.x, t),
    y: lerp(base.y, over.y, t),
    z: lerp(base.z, over.z, t),
    pitchOffset: lerp(base.pitchOffset, over.pitchOffset, t),
    turnoutYaw: lerp(base.turnoutYaw, over.turnoutYaw, t),
    weight: lerp(base.weight, over.weight, t),
  };
}

export interface AnimationStepResult {
  pose: FullPose;
  footwork: FootworkOutput;
}

/**
 * Orchestrates the multi-layer AAA badminton animation pipeline:
 * 1. Ground-locked footwork & locomotion controller (chassé, cross-step, split-step, lunge, dive, jump)
 * 2. Layered multi-phase shot choreography (standing smash, jump smash, backhand, deceptive drop, drive, net, clear/lift)
 * 3. Smooth post-shot follow-through recovery tail (eliminates snapping when swings end)
 * 4. Procedural Racket/Arm Contact IK toward real 3D shuttle contact height & lateral offset
 * 5. Live 3D shuttle gaze tracking + pre-shot anticipation coiling
 * 6. Analytic 2-bone Foot IK grounding (zero floor clipping, zero hovering)
 * 7. Anatomical joint ROM clamping + per-chain critically damped spring integration
 */
export class AnimationController {
  public readonly pose: FullPose = clonePose(READY_POSE);
  private readonly poseVel: FullPose = createZeroVelPose();
  private readonly footwork = new FootworkController();

  // Smooth cross-fade state for post-shot follow-through recovery
  private lastSwingKind: CharacterAnimState | null = null;
  private lastSwingWasAirborne = false;
  private recoveryTailWeight = 0;

  // Reusable per-frame scratch state (zero per-frame heap allocations)
  private readonly targetPose: FullPose = clonePose(READY_POSE);
  private readonly shotCtxScratch: ShotContext = {
    localVelFwd: 0,
    localVelRight: 0,
    horizSpeed: 0,
    wasAirborneSmash: false,
    incomingFastSmash: 0,
  };

  public reset(): void {
    Object.assign(this.pose, READY_POSE);
    Object.assign(this.poseVel, createZeroVelPose());
    this.footwork.reset();
    this.lastSwingKind = null;
    this.lastSwingWasAirborne = false;
    this.recoveryTailWeight = 0;
  }

  public update(
    sim: PlayerSimState,
    dt: number,
    smoothYaw: number,
    metrics: LegIKMetrics,
    shuttlePos?: Vec3,
    isWaitingServer = false,
    shuttle?: ShuttleSimState
  ): AnimationStepResult {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    Object.assign(this.targetPose, READY_POSE);
    const target = this.targetPose;

    // ------------------------------------------------------------------
    // LAYER 1: World-Locked 6-Corner Badminton Footwork & Reactive Split-Step
    // ------------------------------------------------------------------
    const fw = this.footwork.evaluate(
      target,
      sim,
      safeDt,
      smoothYaw,
      metrics,
      isWaitingServer,
      shuttlePos,
      shuttle
    );

    let rFoot = fw.rightFoot;
    let lFoot = fw.leftFoot;

    // Detect whether a fast incoming opponent smash is approaching (for compact defensive block!)
    let incomingFastSmash = 0;
    if (shuttle?.active && shuttle.inPlay && shuttle.lastHitSide !== sim.side) {
      const spd = Math.hypot(shuttle.vel.x, shuttle.vel.y, shuttle.vel.z);
      incomingFastSmash = smoothstep(18, 29, spd) * smoothstep(2.2, -1.5, shuttle.vel.y);
    }

    const shotCtx = this.shotCtxScratch;
    shotCtx.localVelFwd = fw.localVelFwd;
    shotCtx.localVelRight = fw.localVelRight;
    shotCtx.horizSpeed = fw.horizSpeed;
    shotCtx.wasAirborneSmash = !sim.grounded || fw.wasAirborneSmash;
    shotCtx.incomingFastSmash = incomingFastSmash;

    const staminaFreshness = smoothstep(0.05, 0.75, clamp(sim.stamina / 100, 0, 1));

    // ------------------------------------------------------------------
    // LAYER 2 & 3: Shot Choreography, Live Charge Prep & Stamina-Coupled Recovery Tail
    // ------------------------------------------------------------------
    const swingActive = sim.swingTimer > 0;
    if (swingActive) {
      this.lastSwingKind = sim.swingKind;
      this.lastSwingWasAirborne = shotCtx.wasAirborneSmash;
      this.recoveryTailWeight =
        sim.swingKind === 'swing_smash' && shotCtx.wasAirborneSmash ? 0.88 : 0.76;

      const shotLayer = evaluateShotChoreography(sim, shotCtx, metrics);

      if (shotLayer) {
        if (sim.diveTimer > 0) {
          blendChannelsInto(target, shotLayer.pose, RACKET_ARM_CHANNELS, shotLayer.upperWeight * 0.65);
        } else {
          blendChannelsInto(target, shotLayer.pose, UPPER_BODY_CHANNELS, shotLayer.upperWeight);
          blendChannelsInto(target, shotLayer.pose, PELVIS_CHANNELS, shotLayer.pelvisWeight);
        }
        if (shotLayer.airborneLegPose && !sim.grounded) {
          blendChannelsInto(target, shotLayer.airborneLegPose, AIRBORNE_LEG_CHANNELS, 0.96);
        }
        if (shotLayer.footOverrideWeight > 0.01 && sim.grounded && sim.diveTimer <= 0 && sim.lungeTimer <= 0) {
          if (shotLayer.rightFootOverride) {
            rFoot = blendFootTarget(rFoot, shotLayer.rightFootOverride, shotLayer.footOverrideWeight);
          }
          if (shotLayer.leftFootOverride) {
            lFoot = blendFootTarget(lFoot, shotLayer.leftFootOverride, shotLayer.footOverrideWeight);
          }
        }
      }
    } else if (sim.chargeActive && sim.chargeShotType) {
      // Live pre-shot trophy coil while charging — lower-body footwork stays 100% active!
      this.recoveryTailWeight *= Math.exp(-safeDt * 18);
      const prepLayer = evaluateChargePreparation(sim, shotCtx);
      if (prepLayer) {
        blendChannelsInto(target, prepLayer.pose, UPPER_BODY_CHANNELS, prepLayer.upperWeight);
        blendChannelsInto(target, prepLayer.pose, PELVIS_CHANNELS, prepLayer.pelvisWeight);
      }
    } else if (this.recoveryTailWeight > 0.005 && this.lastSwingKind) {
      // Shot-aware & stamina-coupled exponential follow-through carry (smooth landing slash, zero snapping!)
      const isSmashTail = this.lastSwingKind === 'swing_smash';
      const recDecay = isSmashTail
        ? lerp(6.8, 9.6, staminaFreshness)
        : lerp(9.0, 13.5, staminaFreshness);
      this.recoveryTailWeight *= Math.exp(-safeDt * recDecay);
      const tailLayer = evaluateShotChoreography(
        sim,
        { ...shotCtx, wasAirborneSmash: this.lastSwingWasAirborne },
        metrics,
        this.lastSwingKind,
        isSmashTail ? 0.78 : 0.88
      );
      if (tailLayer) {
        blendChannelsInto(target, tailLayer.pose, UPPER_BODY_CHANNELS, this.recoveryTailWeight * 0.72);
        if (this.lastSwingKind === 'swing_backhand' || isSmashTail) {
          blendChannelsInto(target, tailLayer.pose, PELVIS_CHANNELS, this.recoveryTailWeight * 0.54);
        }
      }
    } else {
      this.recoveryTailWeight = 0;
    }

    // ------------------------------------------------------------------
    // LAYER 4: True 3D Analytical Racket-Head Contact IK & Anti-Body-Clipping Guard
    // ------------------------------------------------------------------
    const effectiveYaw = smoothYaw + target.bodyPivotYaw;
    applyRacketContactAndClearanceIK(target, sim, smoothYaw, metrics);

    // ------------------------------------------------------------------
    // LAYER 5: Live 3D Shuttle Gaze Tracking & Pre-Shot Anticipation
    // ------------------------------------------------------------------
    applyShuttleGazeAndAnticipation(
      target,
      sim,
      effectiveYaw,
      shuttlePos,
      shuttle,
      isWaitingServer
    );

    // ------------------------------------------------------------------
    // LAYER 6: Exact Analytic 2-Bone Foot Grounding IK
    // ------------------------------------------------------------------
    applyFootIK(target, rFoot, lFoot, metrics);

    // ------------------------------------------------------------------
    // LAYER 7: Anatomical Joint Clamping & Stamina-Coupled Multi-Chain Spring Filtering
    // ------------------------------------------------------------------
    clampAnatomicalPose(target);

    const fatigueSpringScale = lerp(0.84, 1.0, staminaFreshness);
    const racketOmega = (swingActive ? 68 : 24) * fatigueSpringScale;
    const upperOmega = (swingActive ? 35 : 20) * fatigueSpringScale;
    const lowerOmega =
      (!sim.grounded || swingActive || sim.diveTimer > 0 || sim.lungeTimer > 0 || fw.horizSpeed > 1.2 || fw.brakingIntensity > 0.3
        ? 34
        : 20) * fatigueSpringScale;

    for (const k of POSE_CHANNELS) {
      const omega =
        k === 'bodyPivotYaw' && swingActive
          ? upperOmega * 1.05
          : RACKET_CHANNEL_SET.has(k)
          ? racketOmega
          : UPPER_CHANNEL_SET.has(k)
          ? upperOmega
          : lowerOmega;

      const [val, vel] = stepCriticallyDampedSpring(
        this.pose[k],
        this.poseVel[k],
        target[k],
        omega,
        safeDt
      );
      this.pose[k] = val;
      this.poseVel[k] = vel;
    }

    clampAnatomicalPose(this.pose);

    return {
      pose: this.pose,
      footwork: fw,
    };
  }
}
