import * as THREE from 'three';
import type { PlayerSimState, ShuttleSimState, Vec3 } from '@shared/types.ts';
import { clamp, smoothstep, type FullPose } from './PoseTypes.ts';

export interface LegIKMetrics {
  thighLen: number;
  shinLen: number;
  footSoleHeight: number;
  hipHalfWidth: number;
  restHipY: number;
  groundY: number;
  scale: number;
}

export interface FootTarget {
  /** Desired ankle center in character-local meters (origin at player root on floor, +Z forward, -X right, +X left) */
  x: number;
  y: number;
  z: number;
  /** Desired toe pitch offset in radians (negative = heel strike toes up, positive = toe-off heel lifted) */
  pitchOffset: number;
  /** Outward hip/foot turnout yaw in radians (negative = right toe turned out, positive = left toe turned out) */
  turnoutYaw: number;
  /** Blend weight 0..1 for IK grounding (1 = fully grounded/footwork IK, 0 = pure FK e.g. midair jump tuck) */
  weight: number;
}

export interface LegIKResult {
  thighX: number;
  thighY: number;
  thighZ: number;
  shinX: number;
  footX: number;
  footY: number;
  footZ: number;
}

const _invHipQuat = new THREE.Quaternion();
const _hipEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _hipPos = new THREE.Vector3();
const _socketLocal = new THREE.Vector3();
const _delta = new THREE.Vector3();

/**
 * Exact analytic 2-bone leg IK solver (Hip -> Knee -> Ankle) in character-local space.
 * Keeps planted feet locked flush on the court surface (y = footSoleHeight) regardless of
 * hip drop, pelvis pitch/yaw/roll, lunge depth, or stride length — eliminating floor penetration & floating!
 */
export function solveTwoBoneLegIK(
  side: 'R' | 'L',
  pose: FullPose,
  target: FootTarget,
  m: LegIKMetrics
): LegIKResult {
  const s = m.scale;
  const L1 = m.thighLen * s;
  const L2 = m.shinLen * s;
  const hipHalfW = m.hipHalfWidth * s;
  const restHipWorldY = (m.restHipY - m.groundY) * s;

  // Pelvis position in character-local meters
  _hipPos.set(
    pose.hipXOffset * s,
    restHipWorldY + pose.hipYOffset * s,
    pose.hipZOffset * s
  );

  // Pelvis orientation
  _hipEuler.set(pose.hipPitch, pose.hipYaw, pose.hipRoll, 'XYZ');
  const hipQuat = new THREE.Quaternion().setFromEuler(_hipEuler);

  // Hip socket offset from pelvis center in character-local space
  _socketLocal.set(side === 'R' ? -hipHalfW : hipHalfW, -0.015, 0.004);
  _socketLocal.applyQuaternion(hipQuat).add(_hipPos);

  // Vector from hip socket to ankle target, transformed into pelvis local frame
  _delta.set(
    target.x - _socketLocal.x,
    target.y - _socketLocal.y,
    target.z - _socketLocal.z
  );
  _invHipQuat.copy(hipQuat).invert();
  _delta.applyQuaternion(_invHipQuat);

  // Clamp reach safely within anatomical 2-bone bounds (prevents straight-knee pop & collapse)
  const minDist = Math.abs(L1 - L2) + 0.06;
  const maxDist = (L1 + L2) * 0.992;
  const rawDist = _delta.length();
  const dist = clamp(rawDist, minDist, maxDist);

  // Law of cosines for exact knee flexion angle & upper-leg offset
  const cosKnee = clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
  const kneeFlex = Math.PI - Math.acos(cosKnee); // >= 0 bends shin cleanly backward (-Z)

  const cosAlpha = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
  const alpha = Math.acos(cosAlpha);

  // Compute coronal abduction (Z rotation) & sagittal pitch (X rotation) from straight-down (-Y) bind vector:
  // Rx(tx) * Rz(tz) * (0, -1, 0) = (sin(tz), -cos(tz)*cos(tx), -cos(tz)*sin(tx))
  const sagittalLen = Math.max(0.04, Math.hypot(_delta.y, _delta.z));
  const thighZ = clamp(Math.atan2(_delta.x, sagittalLen), side === 'R' ? -0.76 : -0.40, side === 'R' ? 0.40 : 0.76);
  const aimPitch = Math.atan2(_delta.z, -_delta.y); // exact full-quadrant angle (works even in deep floor dives!)
  const thighX = clamp(-(aimPitch + alpha), -2.02, 1.18);

  // Turnout yaw (e.g. front foot turned out ~22 deg on a deep forecourt lunge)
  const thighY = clamp(target.turnoutYaw * 0.65, -0.58, 0.58);
  const footY = clamp(target.turnoutYaw * 0.35, -0.35, 0.35);

  // Keep shoe sole parallel to court floor (plus intentional heel-strike / toe-off pitch!)
  const footX = clamp(-(pose.hipPitch + thighX + kneeFlex) + target.pitchOffset, -0.75, 0.88);
  const footZ = clamp(-(pose.hipRoll + thighZ), -0.42, 0.42);

  return {
    thighX,
    thighY,
    thighZ,
    shinX: clamp(kneeFlex, 0.04, 2.1),
    footX,
    footY,
    footZ,
  };
}

/**
 * Applies Foot IK smoothly onto the target FullPose according to each foot's IK weight.
 * Also dynamically enforces a safety hip drop if the pelvis is slightly too high to reach
 * the planted court feet without stretching the legs.
 */
export function applyFootIK(
  pose: FullPose,
  rightTarget: FootTarget,
  leftTarget: FootTarget,
  m: LegIKMetrics
): void {
  const maxReach = (m.thighLen + m.shinLen) * m.scale * 0.985;
  const s = m.scale;

  // Pelvis vertical grounding safety: if either foot is planted (weight > 0.6) and out of reach vertically,
  // gently drop hipYOffset so both shoes remain genuinely planted on the floor instead of hovering!
  if (rightTarget.weight > 0.6 || leftTarget.weight > 0.6) {
    const restHipWorldY = (m.restHipY - m.groundY) * s;
    const curHipY = restHipWorldY + pose.hipYOffset * s;
    const reqY = (t: FootTarget, sideSign: number) => {
      if (t.weight <= 0.6) return curHipY;
      const hx = pose.hipXOffset * s + sideSign * m.hipHalfWidth * s;
      const hz = pose.hipZOffset * s;
      const horiz = Math.hypot(t.x - hx, t.z - hz);
      const maxVert = Math.sqrt(Math.max(0.04, maxReach * maxReach - Math.min(horiz, maxReach * 0.94) ** 2));
      return t.y + maxVert;
    };
    const maxAllowedHipY = Math.min(reqY(rightTarget, -1), reqY(leftTarget, 1));
    if (curHipY > maxAllowedHipY) {
      const neededOffset = (maxAllowedHipY - restHipWorldY) / s;
      pose.hipYOffset = Math.min(pose.hipYOffset, neededOffset);
    }
  }

  if (rightTarget.weight > 0.01) {
    const ikR = solveTwoBoneLegIK('R', pose, rightTarget, m);
    const w = clamp(rightTarget.weight, 0, 1);
    pose.thighRX += (ikR.thighX - pose.thighRX) * w;
    pose.thighRY += (ikR.thighY - pose.thighRY) * w;
    pose.thighRZ += (ikR.thighZ - pose.thighRZ) * w;
    pose.shinRX += (ikR.shinX - pose.shinRX) * w;
    pose.footRX += (ikR.footX - pose.footRX) * w;
    pose.footRY += (ikR.footY - pose.footRY) * w;
    pose.footRZ += (ikR.footZ - pose.footRZ) * w;
  }

  if (leftTarget.weight > 0.01) {
    const ikL = solveTwoBoneLegIK('L', pose, leftTarget, m);
    const w = clamp(leftTarget.weight, 0, 1);
    pose.thighLX += (ikL.thighX - pose.thighLX) * w;
    pose.thighLY += (ikL.thighY - pose.thighLY) * w;
    pose.thighLZ += (ikL.thighZ - pose.thighLZ) * w;
    pose.shinLX += (ikL.shinX - pose.shinLX) * w;
    pose.footLX += (ikL.footX - pose.footLX) * w;
    pose.footLY += (ikL.footY - pose.footLY) * w;
    pose.footLZ += (ikL.footZ - pose.footLZ) * w;
  }
}

/**
 * Procedural Racket/Arm Contact IK + Variation:
 * Reads the real 3D shuttle contact point (sim.swingTarget) relative to the player and
 * subtly adjusts torso lean, lateral tilt, shoulder elevation, and elbow extension right
 * through the impact window so every stroke genuinely reaches the real shuttlecock height
 * and lateral position (high vs low, wide right vs wide left, close vs stretched)!
 */
export function applyRacketContactIK(
  pose: FullPose,
  sim: PlayerSimState,
  smoothYaw: number
): void {
  if (sim.swingTimer <= 0 || sim.swingDuration <= 0) return;

  const prog = clamp(1 - sim.swingTimer / sim.swingDuration, 0, 1);
  // Bell-curve weight peaking right at impact (~0.32..0.62) and tapering cleanly into prep/recovery
  const impactEnv = smoothstep(0.10, 0.36, prog) * (1 - smoothstep(0.62, 0.92, prog));
  if (impactEnv <= 0.005) return;

  const sinY = Math.sin(smoothYaw);
  const cosY = Math.cos(smoothYaw);
  const dx = sim.swingTarget.x - sim.pos.x;
  const dz = sim.swingTarget.z - sim.pos.z;
  const localFwd = dx * sinY + dz * cosY;
  const localRight = dx * -cosY + dz * sinY; // + = right side, - = left side
  const relY = sim.swingTarget.y - sim.pos.y; // height above player's feet

  // 1. Height adaptation (overhead vs chest vs low scoop)
  const isOverhead =
    sim.swingKind === 'swing_smash' ||
    sim.swingKind === 'swing_clear' ||
    sim.swingKind === 'swing_drop';

  if (isOverhead) {
    // High contact (> 2.25m): reach slightly taller & extend elbow; lower contact (< 1.85m): bend & crunch slightly
    const heightDelta = clamp((relY - 2.12) / 0.55, -1, 1);
    pose.spinePitch -= heightDelta * 0.08 * impactEnv;
    pose.chestPitch -= heightDelta * 0.08 * impactEnv;
    pose.armRZ -= heightDelta * 0.14 * impactEnv; // negative Z lifts right arm even higher overhead
    pose.foreRY -= Math.max(0, heightDelta) * 0.14 * impactEnv;
  } else if (sim.swingKind === 'swing_drive' || sim.swingKind === 'swing_backhand') {
    const heightDelta = clamp((relY - 1.48) / 0.55, -1, 1);
    pose.armRZ -= heightDelta * 0.24 * impactEnv;
    pose.chestPitch -= heightDelta * 0.09 * impactEnv;
  } else if (sim.swingKind === 'swing_net' || sim.swingKind === 'swing_lift' || sim.swingKind === 'swing_underhand') {
    const lowDelta = clamp((1.12 - relY) / 0.55, -0.6, 1);
    pose.spinePitch += lowDelta * 0.12 * impactEnv;
    pose.hipYOffset -= Math.max(0, lowDelta) * 0.06 * impactEnv;
    pose.armRZ += lowDelta * 0.18 * impactEnv;
  }

  // 2. Lateral reach adaptation (wide forehand vs tight body vs wide backhand)
  const latNorm = clamp(localRight / 0.95, -1, 1);
  // Subtle lateral torso lean toward the shuttle (+spineRoll leans left, -spineRoll leans right)
  pose.spineRoll -= latNorm * 0.17 * impactEnv;
  pose.chestRoll -= latNorm * 0.14 * impactEnv;
  pose.chestYaw -= latNorm * 0.13 * impactEnv;
  // Subtle shoulder abduction adjustment so the racket face tracks wide balls accurately
  if (sim.swingKind !== 'swing_backhand') {
    pose.armRY -= latNorm * 0.12 * impactEnv;
  }

  // 3. Forward stretch adaptation (reaching out for a far drop/net vs jammed close)
  const stretch = clamp((localFwd - 0.52) / 0.72, -0.5, 1);
  if (stretch > 0) {
    pose.spinePitch += stretch * 0.09 * impactEnv;
    pose.hipZOffset += stretch * 0.03 * impactEnv;
    pose.foreRY -= stretch * 0.24 * impactEnv; // straighten elbow naturally when stretching far!
  } else if (stretch < -0.1) {
    // Jammed close to body: compact elbow tuck so racket doesn't clip torso
    pose.foreRY += Math.abs(stretch) * 0.20 * impactEnv;
  }
}

/**
 * Live 3D Shuttle Gaze Tracking + Pro Pre-Shot Anticipation & Defensive Crouch:
 * - Eyes/head/neck always track the live shuttlecock across the stadium.
 * - When an opponent's shot is flying toward this player's side (outside active swings),
 *   the player subtly pre-coils shoulders, adjusts guard height for high clears vs low drops,
 *   and drops into a compact athletic defensive crouch when reading a fast incoming smash!
 */
export function applyShuttleGazeAndAnticipation(
  pose: FullPose,
  sim: PlayerSimState,
  smoothYaw: number,
  shuttlePos?: Vec3,
  shuttle?: ShuttleSimState,
  isWaitingServer = false
): void {
  const sinY = Math.sin(smoothYaw);
  const cosY = Math.cos(smoothYaw);

  let gazePitch = 0;
  let gazeYaw = 0;

  if (shuttlePos) {
    const dx = shuttlePos.x - sim.pos.x;
    const dy = shuttlePos.y - (sim.pos.y + 1.62);
    const dz = shuttlePos.z - sim.pos.z;
    const localFwd = dx * sinY + dz * cosY;
    const localRight = dx * -cosY + dz * sinY;
    const horiz = Math.max(0.35, Math.hypot(localFwd, localRight));

    if (localFwd > -1.0) {
      gazePitch = clamp(-Math.atan2(dy, horiz) * 0.78, -0.58, 0.44);
      gazeYaw = clamp(-Math.atan2(localRight, Math.max(0.45, localFwd)) * 0.68, -0.56, 0.56);
    }

    // Pre-shot anticipation when shuttle is actively flying toward this player's court half
    const incomingToMe =
      !isWaitingServer &&
      sim.swingTimer <= 0 &&
      sim.diveTimer <= 0 &&
      sim.grounded &&
      !sim.chargeActive &&
      shuttle?.active &&
      shuttle.inPlay &&
      shuttle.lastHitSide !== sim.side;

    if (incomingToMe && localFwd > -0.3) {
      const dist = Math.hypot(dx, dz);
      const shuttleSpd = shuttle ? Math.hypot(shuttle.vel.x, shuttle.vel.y, shuttle.vel.z) : 0;
      const incomingSmash = shuttle ? smoothstep(18, 30, shuttleSpd) * smoothstep(2.5, -1.5, shuttle.vel.y) : 0;

      // Anticipation ramps up smoothly as shuttle approaches within 7.5m
      const prox = smoothstep(7.8, 1.6, dist);
      const latSign = clamp(localRight / 1.35, -1, 1); // +1 = forehand right, -1 = backhand left
      const highFactor = smoothstep(1.95, 3.35, shuttlePos.y);
      const lowFactor = smoothstep(1.35, 0.62, shuttlePos.y);

      if (incomingSmash > 0.25) {
        // Authentic BWF Defensive Ready Crouch against a fast smash:
        // Low wide hips, compact chest-front racket shield square to net!
        const defW = incomingSmash * Math.max(prox, 0.45);
        pose.hipYOffset -= 0.095 * defW;
        pose.hipPitch += 0.10 * defW;
        pose.spinePitch += 0.11 * defW;
        pose.chestYaw -= latSign * 0.14 * defW;
        pose.armRX += (-0.98 - pose.armRX) * 0.48 * defW;
        pose.armRY += (0.58 - pose.armRY) * 0.48 * defW;
        pose.armRZ += (0.18 - pose.armRZ) * 0.48 * defW;
        pose.foreRX += (1.25 - pose.foreRX) * 0.48 * defW;
        pose.foreRY += (1.28 - pose.foreRY) * 0.48 * defW;
      } else {
        // Subtle shoulder pre-coil toward incoming shuttle side
        pose.chestYaw -= latSign * 0.18 * prox;
        pose.spineYaw -= latSign * 0.09 * prox;
        // Raise guard slightly when tracking a high lob/clear; drop center of gravity on low shots
        pose.armRZ -= highFactor * 0.26 * prox;
        pose.armLZ += highFactor * 0.24 * prox;
        pose.hipYOffset -= lowFactor * 0.06 * prox;
        pose.spinePitch += lowFactor * 0.07 * prox;
      }
    }
  }

  // Head counter-stabilization keeps eyes level even as hips/spine/chest twist & pitch dynamically
  pose.neckPitch = -(pose.hipPitch + pose.spinePitch + pose.chestPitch) * 0.64 + gazePitch;
  pose.neckYaw = -(pose.hipYaw + pose.spineYaw + pose.chestYaw) * 0.72 + gazeYaw;
  pose.neckRoll = -(pose.hipRoll + pose.spineRoll + pose.chestRoll) * 0.55;
}
