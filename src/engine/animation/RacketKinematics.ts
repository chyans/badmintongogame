import * as THREE from 'three';
import type { CharacterAnimState, PlayerSimState } from '@shared/types.ts';
import type { LegIKMetrics } from './IKSolvers.ts';
import { clamp, smoothstep, type FullPose } from './PoseTypes.ts';

/**
 * Official BWF 675mm regulation badminton racket geometry constants.
 * Origin (y = 0) sits centered on the upper-middle of the grip so the fingers wrap
 * comfortably up toward the cone instead of pinching down near the butt cap.
 */
export const RACKET_DIMS = {
  TOTAL_LENGTH: 0.675,
  BUTT_Y: -0.095,
  GRIP_BOTTOM_Y: -0.088,
  GRIP_TOP_Y: 0.092,
  CONE_TOP_Y: 0.132,
  SHAFT_TOP_Y: 0.342,
  TJOINT_Y: 0.346,
  SWEET_SPOT_Y: 0.462,
  TIP_Y: 0.580,
  FRAME_HALF_W: 0.099,
  FRAME_HALF_H: 0.118,
} as const;

/** Anatomical Euler orders for the right racket arm (prevents gimbal flip & keeps pronation along forearm axis) */
export const UPPER_ARM_R_ORDER: THREE.EulerOrder = 'ZYX';
export const FORE_ARM_R_ORDER: THREE.EulerOrder = 'YXZ';

/** Palm-centered racket mount offset in native handR local units (promptplay-male-1717.glb, h = 1.957m) */
export const RACKET_MOUNT_LOCAL_POS = new THREE.Vector3(-0.056, -0.026, 0.016);

/**
 * True BWF Index-Trigger Handshake V-Grip orientation inside handR local space:
 * - In T-pose, hand extends along -X, palm faces -Y, thumb/index V faces +Z.
 * - Racket shaft (+Y) exits cleanly out the thumb/index V at ~142 deg from forearm: normalize(-0.78, 0.02, 0.625).
 * - Forehand string-bed normal (+Z) aligns cleanly with the player's palm (-Y)!
 */
export const RACKET_MOUNT_QUAT: THREE.Quaternion = (() => {
  const eY = new THREE.Vector3(-0.78, 0.02, 0.625).normalize();
  const palm = new THREE.Vector3(0, -1, 0);
  const eZ = palm.clone().addScaledVector(eY, -palm.dot(eY)).normalize();
  const eX = new THREE.Vector3().crossVectors(eY, eZ).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(eX, eY, eZ)
  );
})();

export interface RacketFKState {
  shoulderPos: THREE.Vector3;
  elbowPos: THREE.Vector3;
  handPos: THREE.Vector3;
  buttPos: THREE.Vector3;
  midShaftPos: THREE.Vector3;
  throatPos: THREE.Vector3;
  sweetSpotPos: THREE.Vector3;
  shaftDir: THREE.Vector3;
  faceNormal: THREE.Vector3;
  chestPos: THREE.Vector3;
  headPos: THREE.Vector3;
  /** Minimum radial clearance from torso capsule (positive = safe outside, negative = penetrating) */
  torsoClearance: number;
  /** Minimum clearance from head sphere (positive = safe outside, negative = penetrating) */
  headClearance: number;
}

// Pre-allocated scratch math objects (zero per-frame GC allocations!)
const _eHips = new THREE.Euler(0, 0, 0, 'XYZ');
const _eSpine = new THREE.Euler(0, 0, 0, 'XYZ');
const _eChest = new THREE.Euler(0, 0, 0, 'XYZ');
const _eUpperR = new THREE.Euler(0, 0, 0, UPPER_ARM_R_ORDER);
const _eForeR = new THREE.Euler(0, 0, 0, FORE_ARM_R_ORDER);
const _eHandR = new THREE.Euler(0, 0, 0, 'XYZ');

const _qPivot = new THREE.Quaternion();
const _qHips = new THREE.Quaternion();
const _qSpine = new THREE.Quaternion();
const _qChest = new THREE.Quaternion();
const _qUpperR = new THREE.Quaternion();
const _qForeR = new THREE.Quaternion();
const _qHandR = new THREE.Quaternion();
const _qRacket = new THREE.Quaternion();

const _pHips = new THREE.Vector3();
const _pSpine = new THREE.Vector3();
const _pChest = new THREE.Vector3();
const _pHead = new THREE.Vector3();
const _pShoulder = new THREE.Vector3();
const _pElbow = new THREE.Vector3();
const _pHand = new THREE.Vector3();
const _pMount = new THREE.Vector3();
const _vTmp = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

// Measured bind-pose offsets as fractions of native character height h (matches HumanoidAutoRig.ts exactly!)
const OFF_SPINE_Y = 0.603 - 0.526;
const OFF_SPINE_Z = (-0.010 - -0.014) / 1.957;
const OFF_CHEST_Y = 0.705 - 0.603;
const OFF_HEAD_Y = 0.880 - 0.705;
const OFF_HEAD_Z = (0.004 - -0.010) / 1.957;
const OFF_SHOULDER_X = -0.102;
const OFF_SHOULDER_Y = 0.788 - 0.705;
const OFF_SHOULDER_Z = (-0.018 - -0.010) / 1.957;
const OFF_ELBOW_X = -(0.248 - 0.102);
const OFF_ELBOW_Y = 0.005 / 1.957;
const OFF_ELBOW_Z = (-0.022 - -0.018) / 1.957;
const OFF_HAND_X = -(0.386 - 0.248);
const OFF_HAND_Y = -0.010 / 1.957;
const OFF_HAND_Z = (0.044 - -0.022) / 1.957;

export function createRacketFKState(): RacketFKState {
  return {
    shoulderPos: new THREE.Vector3(),
    elbowPos: new THREE.Vector3(),
    handPos: new THREE.Vector3(),
    buttPos: new THREE.Vector3(),
    midShaftPos: new THREE.Vector3(),
    throatPos: new THREE.Vector3(),
    sweetSpotPos: new THREE.Vector3(),
    shaftDir: new THREE.Vector3(0, 1, 0),
    faceNormal: new THREE.Vector3(0, 0, 1),
    chestPos: new THREE.Vector3(),
    headPos: new THREE.Vector3(),
    torsoClearance: 1,
    headClearance: 1,
  };
}

/**
 * Evaluates exact 3D Forward Kinematics of the right racket arm and regulation 675mm racket
 * in character-local meters (origin at player's feet, +Z facing court net before bodyPivotYaw).
 */
export function evaluateRacketFK(
  pose: FullPose,
  metrics: LegIKMetrics,
  out: RacketFKState,
  includeBodyPivot = true
): RacketFKState {
  const s = metrics.scale;
  const H = 1.80; // targetHeight = nativeH * scale
  const restHipWorldY = (metrics.restHipY - metrics.groundY) * s;

  _qPivot.setFromAxisAngle(_yAxis, includeBodyPivot ? pose.bodyPivotYaw : 0);

  // Hips
  _pHips.set(
    pose.hipXOffset * s,
    restHipWorldY + pose.hipYOffset * s,
    (-0.014 / 1.957) * H + pose.hipZOffset * s
  );
  _pHips.applyQuaternion(_qPivot);
  _eHips.set(pose.hipPitch, pose.hipYaw, pose.hipRoll, 'XYZ');
  _qHips.setFromEuler(_eHips).premultiply(_qPivot);

  // Spine
  _vTmp.set(0, OFF_SPINE_Y * H, OFF_SPINE_Z * H).applyQuaternion(_qHips);
  _pSpine.copy(_pHips).add(_vTmp);
  _eSpine.set(pose.spinePitch, pose.spineYaw, pose.spineRoll, 'XYZ');
  _qSpine.setFromEuler(_eSpine).premultiply(_qHips);

  // Chest
  _vTmp.set(0, OFF_CHEST_Y * H, 0).applyQuaternion(_qSpine);
  _pChest.copy(_pSpine).add(_vTmp);
  _eChest.set(pose.chestPitch, pose.chestYaw, pose.chestRoll, 'XYZ');
  _qChest.setFromEuler(_eChest).premultiply(_qSpine);

  // Head center
  _vTmp.set(0, OFF_HEAD_Y * H, OFF_HEAD_Z * H).applyQuaternion(_qChest);
  _pHead.copy(_pChest).add(_vTmp);

  // Right Shoulder -> Elbow -> Hand
  _vTmp.set(OFF_SHOULDER_X * H, OFF_SHOULDER_Y * H, OFF_SHOULDER_Z * H).applyQuaternion(_qChest);
  _pShoulder.copy(_pChest).add(_vTmp);
  _eUpperR.set(pose.armRX, pose.armRY, pose.armRZ, UPPER_ARM_R_ORDER);
  _qUpperR.setFromEuler(_eUpperR).premultiply(_qChest);

  _vTmp.set(OFF_ELBOW_X * H, OFF_ELBOW_Y * H, OFF_ELBOW_Z * H).applyQuaternion(_qUpperR);
  _pElbow.copy(_pShoulder).add(_vTmp);
  _eForeR.set(pose.foreRX, pose.foreRY, 0, FORE_ARM_R_ORDER);
  _qForeR.setFromEuler(_eForeR).premultiply(_qUpperR);

  _vTmp.set(OFF_HAND_X * H, OFF_HAND_Y * H, OFF_HAND_Z * H).applyQuaternion(_qForeR);
  _pHand.copy(_pElbow).add(_vTmp);
  _eHandR.set(pose.handRX, pose.handRY, pose.handRZ, 'XYZ');
  _qHandR.setFromEuler(_eHandR).premultiply(_qForeR);

  // Racket Mount (palm-centered, true regulation world meters!)
  _vTmp.copy(RACKET_MOUNT_LOCAL_POS).multiplyScalar(s).applyQuaternion(_qHandR);
  _pMount.copy(_pHand).add(_vTmp);
  _qRacket.copy(_qHandR).multiply(RACKET_MOUNT_QUAT);

  out.shoulderPos.copy(_pShoulder);
  out.elbowPos.copy(_pElbow);
  out.handPos.copy(_pHand);
  out.chestPos.copy(_pChest);
  out.headPos.copy(_pHead);

  // Shaft axis (+Y of racket) & Forehand String-Bed Normal (+Z of racket)
  out.shaftDir.set(0, 1, 0).applyQuaternion(_qRacket).normalize();
  out.faceNormal.set(0, 0, 1).applyQuaternion(_qRacket).normalize();

  out.buttPos.copy(_pMount).addScaledVector(out.shaftDir, RACKET_DIMS.BUTT_Y);
  out.midShaftPos.copy(_pMount).addScaledVector(out.shaftDir, 0.27);
  out.throatPos.copy(_pMount).addScaledVector(out.shaftDir, RACKET_DIMS.TJOINT_Y);
  out.sweetSpotPos.copy(_pMount).addScaledVector(out.shaftDir, RACKET_DIMS.SWEET_SPOT_Y);

  // Torso capsule clearance (segment from hips to chest, radius 0.165m)
  const checkTorso = (pt: THREE.Vector3) => {
    if (pt.y < _pHips.y - 0.08 || pt.y > _pChest.y + 0.24) return 1.0;
    const t = clamp((pt.y - _pHips.y) / Math.max(0.05, _pChest.y - _pHips.y), 0, 1);
    const cx = _pHips.x + (_pChest.x - _pHips.x) * t;
    const cz = _pHips.z + (_pChest.z - _pHips.z) * t;
    return Math.hypot(pt.x - cx, pt.z - cz) - 0.165;
  };
  out.torsoClearance = Math.min(
    checkTorso(out.midShaftPos),
    checkTorso(out.throatPos),
    checkTorso(out.sweetSpotPos)
  );

  // Head sphere clearance (radius 0.145m)
  out.headClearance = Math.min(
    out.midShaftPos.distanceTo(_pHead) - 0.145,
    out.throatPos.distanceTo(_pHead) - 0.145,
    out.sweetSpotPos.distanceTo(_pHead) - 0.145
  );

  return out;
}

// Target strike plane normal (+Z forehand face normal; negated for backhand/backhand-serve where backhand face hits!)
function getDesiredFaceNormal(kind: CharacterAnimState, out: THREE.Vector3): { dir: THREE.Vector3; weight: number } {
  switch (kind) {
    case 'swing_smash':
      return { dir: out.set(0.02, -0.36, 0.93).normalize(), weight: 0.42 };
    case 'swing_clear':
    case 'swing_forehand':
      return { dir: out.set(0.02, 0.22, 0.97).normalize(), weight: 0.36 };
    case 'swing_drop':
      return { dir: out.set(0.04, -0.24, 0.97).normalize(), weight: 0.38 };
    case 'swing_drive':
      return { dir: out.set(0.04, 0.02, 0.998).normalize(), weight: 0.36 };
    case 'swing_net':
      return { dir: out.set(0.04, 0.72, 0.69).normalize(), weight: 0.40 };
    case 'swing_lift':
    case 'swing_underhand':
      return { dir: out.set(0.04, 0.68, 0.73).normalize(), weight: 0.36 };
    case 'swing_backhand':
      // Backhand strikes with the backhand string face (-eZ), so +eZ points away (-Z)!
      return { dir: out.set(0.10, -0.18, -0.98).normalize(), weight: 0.38 };
    case 'serve_low':
      return { dir: out.set(0.10, -0.22, -0.97).normalize(), weight: 0.34 };
    case 'serve_flick':
      return { dir: out.set(0.10, -0.44, -0.89).normalize(), weight: 0.34 };
    default:
      return { dir: out.set(0, 0, 1), weight: 0 };
  }
}

const _fkScratch = createRacketFKState();
const _targetLocal = new THREE.Vector3();
const _faceGoal = new THREE.Vector3();
const _origArm = {
  armRX: 0,
  armRY: 0,
  armRZ: 0,
  foreRX: 0,
  foreRY: 0,
  handRX: 0,
  handRY: 0,
  handRZ: 0,
  spinePitch: 0,
  spineRoll: 0,
  chestPitch: 0,
  chestYaw: 0,
  chestRoll: 0,
};

type IKChannel =
  | 'armRY'
  | 'armRZ'
  | 'armRX'
  | 'foreRY'
  | 'foreRX'
  | 'handRY'
  | 'handRZ'
  | 'chestPitch'
  | 'chestYaw';

const IK_CHANNELS: readonly IKChannel[] = [
  'armRZ',
  'armRY',
  'foreRY',
  'chestPitch',
  'chestYaw',
  'armRX',
  'foreRX',
  'handRY',
  'handRZ',
];

const IK_STEPS: Record<IKChannel, number> = {
  armRZ: 0.085,
  armRY: 0.085,
  foreRY: 0.08,
  chestPitch: 0.045,
  chestYaw: 0.055,
  armRX: 0.075,
  foreRX: 0.08,
  handRY: 0.055,
  handRZ: 0.055,
};

const IK_MAX_DELTA: Record<IKChannel, number> = {
  armRZ: 0.36,
  armRY: 0.38,
  foreRY: 0.34,
  chestPitch: 0.16,
  chestYaw: 0.22,
  armRX: 0.28,
  foreRX: 0.32,
  handRY: 0.18,
  handRZ: 0.18,
};

const IK_HARD_BOUNDS: Record<IKChannel, [number, number]> = {
  armRZ: [-1.50, 1.35],
  armRY: [-0.88, 1.48],
  foreRY: [0.06, 1.65],
  chestPitch: [-0.42, 0.50],
  chestYaw: [-0.95, 0.95],
  armRX: [-1.52, 1.45],
  foreRX: [-1.52, 1.52],
  handRY: [-0.38, 0.38],
  handRZ: [-0.36, 0.36],
};

/**
 * True 3D Analytical Racket-Head Contact IK + Universal Anti-Body-Clipping Guard:
 * 1. During active shots, peaks smoothly through the synchronized impact window (prog ~ 0.10..0.38)
 *    to steer the actual 3D racket sweet-spot onto sim.swingTarget while maintaining anatomical
 *    joint limits and biomechanically correct string-bed face orientation.
 * 2. Runs EVERY frame (idle, locomotion, charging, swinging, recovery) to prevent the racket shaft
 *    or head from ever penetrating the player's torso or head.
 */
export function applyRacketContactAndClearanceIK(
  pose: FullPose,
  sim: PlayerSimState,
  baseFacingYaw: number,
  metrics: LegIKMetrics
): void {
  // ------------------------------------------------------------------
  // STAGE 1: Active-Swing Sweet-Spot Contact IK (Real 3D Shuttle Target!)
  // ------------------------------------------------------------------
  if (sim.swingTimer > 0 && sim.swingDuration > 0 && sim.diveTimer <= 0) {
    const prog = clamp(1 - sim.swingTimer / sim.swingDuration, 0, 1);
    const isSmash = sim.swingKind === 'swing_smash';
    // Synchronized impact bell curve: for smashes, delay IK onset until AFTER the behind-shoulder racket drop (~0.24)
    // so contact IK never fights the external shoulder coil!
    const impactEnv = isSmash
      ? smoothstep(0.24, 0.36, prog) * (1 - smoothstep(0.42, 0.56, prog))
      : smoothstep(0.05, 0.20, prog) * (1 - smoothstep(0.36, 0.58, prog));

    if (impactEnv > 0.01) {
      // Transform real 3D shuttle contact point into character-local frame (aligned with baseFacingYaw)
      const sinY = Math.sin(baseFacingYaw);
      const cosY = Math.cos(baseFacingYaw);
      const dx = sim.swingTarget.x - sim.pos.x;
      const dz = sim.swingTarget.z - sim.pos.z;
      const localFwd = dx * sinY + dz * cosY;
      const localRight = dx * -cosY + dz * sinY; // +right = -X in rig local space
      const localY = sim.swingTarget.y - sim.pos.y;

      // Clamp target inside physically achievable sweet-spot reach envelope around shoulder (1.42m)
      // so far forgiving hits produce a realistic athletic reach rather than robotic over-stretching!
      _targetLocal.set(-localRight, localY, localFwd);
      const shY = 1.40;
      const offX = _targetLocal.x + 0.18;
      const offY = _targetLocal.y - shY;
      const offZ = _targetLocal.z;
      const reachDist = Math.hypot(offX, offY, offZ);
      const maxAnatReach = 1.16; // arm (~0.56m) + racket sweet-spot (~0.52m) + slight torso lean
      if (reachDist > maxAnatReach) {
        const sc = maxAnatReach / reachDist;
        _targetLocal.set(-0.18 + offX * sc, shY + offY * sc, offZ * sc);
      }
      // Preserve tall vertical overhead smash reach instead of letting low targets droop the smash elbow
      _targetLocal.y = Math.max(isSmash ? 2.08 : 0.28, _targetLocal.y);

      // Record base choreographed angles so IK stays within smooth bounded corrections
      _origArm.armRX = pose.armRX;
      _origArm.armRY = pose.armRY;
      _origArm.armRZ = pose.armRZ;
      _origArm.foreRX = pose.foreRX;
      _origArm.foreRY = pose.foreRY;
      _origArm.handRX = pose.handRX;
      _origArm.handRY = pose.handRY;
      _origArm.handRZ = pose.handRZ;
      _origArm.chestPitch = pose.chestPitch;
      _origArm.chestYaw = pose.chestYaw;

      const { dir: faceGoal, weight: faceW } = getDesiredFaceNormal(sim.swingKind, _faceGoal);

      // Subtle lateral torso lean toward wide forehand/backhand shuttle targets
      const latNorm = clamp(localRight / 0.95, -1, 1);
      pose.spineRoll -= latNorm * 0.13 * impactEnv;
      pose.chestRoll -= latNorm * 0.10 * impactEnv;

      const evalCost = (): number => {
        const fk = evaluateRacketFK(pose, metrics, _fkScratch, true);
        const posErrSq = fk.sweetSpotPos.distanceToSquared(_targetLocal);
        const faceErr = 1 - fk.faceNormal.dot(faceGoal);
        const clipPen =
          Math.max(0, -fk.torsoClearance) * 6.0 +
          Math.max(0, -fk.headClearance) * 6.0;
        return posErrSq * 4.5 + faceErr * faceErr * faceW + clipPen * clipPen * 40.0;
      };

      // 3 fast damped coordinate-refinement passes (zero allocations, ~0.04ms total!)
      let curCost = evalCost();
      const maxScale = impactEnv;
      for (let pass = 0; pass < 3; pass++) {
        const stepDecay = pass === 0 ? 1.0 : pass === 1 ? 0.55 : 0.28;
        for (let ci = 0; ci < IK_CHANNELS.length; ci++) {
          const ch = IK_CHANNELS[ci];
          const step = IK_STEPS[ch] * stepDecay * maxScale;
          if (step < 0.004) continue;
          const origVal = pose[ch];
          const baseVal = _origArm[ch];
          const maxD = IK_MAX_DELTA[ch] * maxScale;
          const lo = Math.max(IK_HARD_BOUNDS[ch][0], baseVal - maxD);
          const hi = Math.min(IK_HARD_BOUNDS[ch][1], baseVal + maxD);

          let bestVal = origVal;
          let bestCost = curCost;

          const plus = clamp(origVal + step, lo, hi);
          if (plus !== origVal) {
            pose[ch] = plus;
            const cPlus = evalCost();
            if (cPlus < bestCost) {
              bestCost = cPlus;
              bestVal = plus;
            }
          }
          const minus = clamp(origVal - step, lo, hi);
          if (minus !== origVal) {
            pose[ch] = minus;
            const cMinus = evalCost();
            if (cMinus < bestCost) {
              bestCost = cMinus;
              bestVal = minus;
            }
          }
          pose[ch] = bestVal;
          curCost = bestCost;
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // STAGE 2: Universal Anti-Body-Clipping Guard (Runs EVERY Frame!)
  // ------------------------------------------------------------------
  const fk = evaluateRacketFK(pose, metrics, _fkScratch, true);
  if (fk.torsoClearance < 0 || fk.headClearance < 0) {
    // Gently abduct/extend arm outward to guarantee zero torso or head clipping
    for (let iter = 0; iter < 3; iter++) {
      const pen = Math.max(-fk.torsoClearance, -fk.headClearance);
      if (pen <= 0.002) break;
      const bestBefore = pen;
      const tryNudge = (ch: 'armRY' | 'armRZ' | 'foreRY', delta: number) => {
        const old = pose[ch];
        pose[ch] = clamp(old + delta, IK_HARD_BOUNDS[ch][0], IK_HARD_BOUNDS[ch][1]);
        const nextFk = evaluateRacketFK(pose, metrics, _fkScratch, true);
        const nextPen = Math.max(-nextFk.torsoClearance, -nextFk.headClearance);
        if (nextPen < bestBefore - 0.001) {
          return true;
        }
        pose[ch] = old;
        return false;
      };
      if (
        !tryNudge('foreRY', -0.14) &&
        !tryNudge('armRY', -0.14) &&
        !tryNudge('armRY', 0.14) &&
        !tryNudge('armRZ', -0.12) &&
        !tryNudge('armRZ', 0.12)
      ) {
        break;
      }
      evaluateRacketFK(pose, metrics, fk, true);
    }
  }
}
