export interface FullPose {
  // Whole-body root athletic pivot (e.g., pro backhand back-to-net turn, radians around +Y)
  bodyPivotYaw: number;

  // Pelvis root translation offsets in rig-local meters (scaled by rig.metrics.scale)
  hipXOffset: number;
  hipYOffset: number;
  hipZOffset: number;

  // Pelvis / Spine / Chest / Neck-Head rotations (radians, XYZ Euler)
  hipPitch: number;
  hipYaw: number;
  hipRoll: number;
  spinePitch: number;
  spineYaw: number;
  spineRoll: number;
  chestPitch: number;
  chestYaw: number;
  chestRoll: number;
  neckPitch: number;
  neckYaw: number;
  neckRoll: number;

  // Right (racket) arm chain
  armRX: number;
  armRY: number;
  armRZ: number;
  foreRX: number;
  foreRY: number;
  handRX: number;
  handRY: number;
  handRZ: number;

  // Left (non-racket balance/aim) arm chain
  armLX: number;
  armLY: number;
  armLZ: number;
  foreLX: number;
  foreLY: number;
  handLX: number;
  handLZ: number;

  // Right leg chain (with hip yaw for athletic lunge turnout + ankle yaw/roll)
  thighRX: number;
  thighRY: number;
  thighRZ: number;
  shinRX: number;
  footRX: number;
  footRY: number;
  footRZ: number;

  // Left leg chain
  thighLX: number;
  thighLY: number;
  thighLZ: number;
  shinLX: number;
  footLX: number;
  footLY: number;
  footLZ: number;
}

export type PoseChannel = keyof FullPose;

/**
 * Textbook BWF professional athletic ready stance:
 * - Low loaded center of gravity with wide staggered base (racket foot slightly forward)
 * - Athletic forward torso hinge ready to explode in any direction
 * - Racket arm held UP in front at chest height with V-grip radial cock so racket head stays above eye/chin line
 * - Non-racket left arm poised forward/up for balance & rapid shoulder coiling
 */
export const READY_POSE: FullPose = {
  bodyPivotYaw: 0,
  hipXOffset: 0,
  hipYOffset: -0.095,
  hipZOffset: 0,

  hipPitch: 0.11,
  hipYaw: -0.08,
  hipRoll: 0,
  spinePitch: 0.12,
  spineYaw: -0.04,
  spineRoll: 0,
  chestPitch: 0.08,
  chestYaw: -0.08,
  chestRoll: 0,
  neckPitch: -0.22,
  neckYaw: 0.14,
  neckRoll: 0,

  // Right racket arm: mathematically verified BWF handshake V-grip ready guard
  // (elbow comfortably forward-down, racket head poised in front at chin/chest height, string face toward net!)
  armRX: -0.58,
  armRY: 0.84,
  armRZ: 0.81,
  foreRX: 0.85,
  foreRY: 1.33,
  handRX: 0.07,
  handRY: 0.21,
  handRZ: -0.34,

  // Left balance arm poised up in front
  armLX: 0.08,
  armLY: -0.62,
  armLZ: -0.82,
  foreLX: -0.15,
  foreLY: -0.96,
  handLX: 0,
  handLZ: 0.12,

  // Loaded wide staggered athletic base (overridden cleanly by 2-bone Foot IK when grounded)
  thighRX: -0.34,
  thighRY: -0.1,
  thighRZ: -0.15,
  shinRX: 0.58,
  footRX: -0.22,
  footRY: 0,
  footRZ: 0.08,

  thighLX: -0.18,
  thighLY: 0.08,
  thighLZ: 0.15,
  shinLX: 0.44,
  footLX: -0.22,
  footLY: 0,
  footLZ: -0.08,
};

export const POSE_CHANNELS = Object.keys(READY_POSE) as PoseChannel[];

export const UPPER_BODY_CHANNELS: readonly PoseChannel[] = [
  'spinePitch',
  'spineYaw',
  'spineRoll',
  'chestPitch',
  'chestYaw',
  'chestRoll',
  'armRX',
  'armRY',
  'armRZ',
  'foreRX',
  'foreRY',
  'handRX',
  'handRY',
  'handRZ',
  'armLX',
  'armLY',
  'armLZ',
  'foreLX',
  'foreLY',
  'handLX',
  'handLZ',
];

export const RACKET_ARM_CHANNELS: readonly PoseChannel[] = [
  'armRX',
  'armRY',
  'armRZ',
  'foreRX',
  'foreRY',
  'handRX',
  'handRY',
  'handRZ',
];

export const LOWER_BODY_CHANNELS: readonly PoseChannel[] = [
  'bodyPivotYaw',
  'hipXOffset',
  'hipYOffset',
  'hipZOffset',
  'hipPitch',
  'hipYaw',
  'hipRoll',
  'thighRX',
  'thighRY',
  'thighRZ',
  'shinRX',
  'footRX',
  'footRY',
  'footRZ',
  'thighLX',
  'thighLY',
  'thighLZ',
  'shinLX',
  'footLX',
  'footLY',
  'footLZ',
];

export function clonePose(src: FullPose): FullPose {
  return { ...src };
}

export function createZeroVelPose(): FullPose {
  const out = {} as FullPose;
  for (const k of POSE_CHANNELS) out[k] = 0;
  return out;
}

export function blendPoseInto(target: FullPose, overlay: FullPose, weight: number): void {
  if (weight <= 0.0001) return;
  const w = Math.min(1, weight);
  for (const k of POSE_CHANNELS) {
    target[k] = target[k] + (overlay[k] - target[k]) * w;
  }
}

export function blendChannelsInto(
  target: FullPose,
  overlay: Partial<FullPose>,
  channels: readonly PoseChannel[],
  weight: number
): void {
  if (weight <= 0.0001) return;
  const w = Math.min(1, weight);
  for (const k of channels) {
    const ov = overlay[k];
    if (ov !== undefined) {
      target[k] = target[k] + (ov - target[k]) * w;
    }
  }
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

export function easeInOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function easeOutQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - (1 - c) * (1 - c);
}

export function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export function stepCriticallyDampedSpring(
  cur: number,
  vel: number,
  target: number,
  omega: number,
  dt: number
): [number, number] {
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const dtOo = dt * oo;
  const dt2Oo = dt * dtOo;
  const detInv = 1 / (f + dt2Oo);
  const nextVal = (f * cur + dt * vel + dt2Oo * target) * detInv;
  const nextVel = (vel + dtOo * (target - cur)) * detInv;
  return [nextVal, nextVel];
}

/**
 * Enforces realistic physiological human joint limits so procedural IK,
 * locomotion inertia, and explosive swings never hyperextend or deform the mesh.
 */
export function clampAnatomicalPose(p: FullPose): void {
  p.bodyPivotYaw = clamp(p.bodyPivotYaw, -1.75, 1.75);
  p.hipXOffset = clamp(p.hipXOffset, -0.22, 0.22);
  p.hipYOffset = clamp(p.hipYOffset, -0.80, 0.14);
  p.hipZOffset = clamp(p.hipZOffset, -0.22, 0.24);

  p.hipPitch = clamp(p.hipPitch, -0.42, 1.38);
  p.hipYaw = clamp(p.hipYaw, -1.15, 1.15);
  p.hipRoll = clamp(p.hipRoll, -0.35, 0.35);

  p.spinePitch = clamp(p.spinePitch, -0.45, 0.65);
  p.spineYaw = clamp(p.spineYaw, -0.75, 0.75);
  p.spineRoll = clamp(p.spineRoll, -0.42, 0.42);

  p.chestPitch = clamp(p.chestPitch, -0.48, 0.58);
  p.chestYaw = clamp(p.chestYaw, -1.05, 1.05);
  p.chestRoll = clamp(p.chestRoll, -0.42, 0.42);

  p.neckPitch = clamp(p.neckPitch, -0.68, 0.58);
  p.neckYaw = clamp(p.neckYaw, -0.88, 0.88);
  p.neckRoll = clamp(p.neckRoll, -0.32, 0.32);

  // Right arm (strict physiological shoulder / elbow / pronation / wrist ROM — zero broken wrists!)
  p.armRX = clamp(p.armRX, -1.60, 1.48);
  p.armRY = clamp(p.armRY, -1.05, 1.65);
  p.armRZ = clamp(p.armRZ, -1.52, 1.42);
  p.foreRX = clamp(p.foreRX, -1.58, 1.58);
  p.foreRY = clamp(p.foreRY, 0.05, 2.05); // elbow never bends backwards!
  p.handRX = clamp(p.handRX, -0.30, 0.30);
  p.handRY = clamp(p.handRY, -0.46, 0.46);
  p.handRZ = clamp(p.handRZ, -0.42, 0.42);

  // Left arm
  p.armLX = clamp(p.armLX, -1.35, 1.35);
  p.armLY = clamp(p.armLY, -1.65, 1.45);
  p.armLZ = clamp(p.armLZ, -1.42, 1.42);
  p.foreLX = clamp(p.foreLX, -1.25, 1.25);
  p.foreLY = clamp(p.foreLY, -2.15, -0.04); // left elbow flexes negative Y only!
  p.handLX = clamp(p.handLX, -0.6, 0.6);
  p.handLZ = clamp(p.handLZ, -0.65, 0.65);

  // Legs (knees ONLY flex positively, never hyperextend backward; deep athletic hip flexion up to ~118 deg)
  p.thighRX = clamp(p.thighRX, -2.05, 1.25);
  p.thighRY = clamp(p.thighRY, -0.68, 0.52);
  p.thighRZ = clamp(p.thighRZ, -0.78, 0.42);
  p.shinRX = clamp(p.shinRX, 0.03, 2.25);
  p.footRX = clamp(p.footRX, -0.78, 0.92);
  p.footRY = clamp(p.footRY, -0.45, 0.45);
  p.footRZ = clamp(p.footRZ, -0.45, 0.45);

  p.thighLX = clamp(p.thighLX, -2.05, 1.25);
  p.thighLY = clamp(p.thighLY, -0.52, 0.68);
  p.thighLZ = clamp(p.thighLZ, -0.42, 0.78);
  p.shinLX = clamp(p.shinLX, 0.03, 2.25);
  p.footLX = clamp(p.footLX, -0.78, 0.92);
  p.footLY = clamp(p.footLY, -0.45, 0.45);
  p.footLZ = clamp(p.footLZ, -0.45, 0.45);
}
