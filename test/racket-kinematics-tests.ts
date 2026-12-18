import assert from 'node:assert/strict';
import type { CharacterAnimState, PlayerSimState } from '../shared/types.ts';
import { AnimationController } from '../src/engine/animation/AnimationController.ts';
import type { LegIKMetrics } from '../src/engine/animation/IKSolvers.ts';
import { READY_POSE, type FullPose } from '../src/engine/animation/PoseTypes.ts';
import {
  applyRacketContactAndClearanceIK,
  createRacketFKState,
  evaluateRacketFK,
  RACKET_DIMS,
} from '../src/engine/animation/RacketKinematics.ts';
import { evaluateShotChoreography } from '../src/engine/animation/ShotChoreography.ts';

const METRICS: LegIKMetrics = {
  thighLen: 0.46,
  shinLen: 0.44,
  footSoleHeight: 0.10,
  hipHalfWidth: 0.108,
  restHipY: 1.03,
  groundY: 0,
  scale: 1.80 / 1.957,
};

function makeSim(overrides: Partial<PlayerSimState> = {}): PlayerSimState {
  return {
    id: 'p1',
    name: 'Player 1',
    side: 'A',
    slotIndex: 0,
    isAI: false,
    difficulty: 'national',
    loadout: {
      displayName: 'Player 1',
      skinTone: '#d4a17e',
      hairColor: '#1f2937',
      hairStyle: 'short',
      jerseyColor: '#1d4ed8',
      shortsColor: '#0f172a',
      shoeColor: '#f8fafc',
      racketId: 'aero-club',
    },
    pos: { x: 0, y: 0, z: -2.2 },
    vel: { x: 0, y: 0, z: 0 },
    facingYaw: 0,
    stamina: 100,
    staminaTier: 'fresh',
    staminaRegenDelay: 0,
    consecutiveSmashes: 0,
    lastSmashTime: -10,
    grounded: true,
    chargeActive: false,
    chargeShotType: null,
    chargeHoldTime: 0,
    chargeLevel: 0,
    chargeZone: 'low',
    lastReleaseCharge: 0,
    lastReleaseZone: null,
    lastReleaseShotType: null,
    lastReleasePerfect: false,
    lastReleaseTimer: 0,
    splitStepTimer: 0,
    splitStepBoostTimer: 0,
    splitStepCooldown: 0,
    lungeTimer: 0,
    diveTimer: 0,
    diveCooldown: 0,
    fatigueTimer: 0,
    swingTimer: 0,
    swingDuration: 0.36,
    swingKind: 'swing_forehand',
    swingHand: 'forehand',
    swingTarget: { x: 0.1, y: 2.1, z: -1.6 },
    animState: 'idle',
    animTime: 0,
    doublesBox: 'right',
    bufferedShot: null,
    bufferedShotTimer: 0,
    bufferedAimX: 0,
    bufferedAimZ: 3.0,
    bufferedCharge: 0.55,
    bufferedPitch: -0.3,
    ...overrides,
  };
}

function evalShotPose(
  kind: CharacterAnimState,
  prog: number,
  simOverrides: Partial<PlayerSimState> = {},
  ctxOverrides: Partial<{ localVelFwd: number; localVelRight: number; horizSpeed: number; wasAirborneSmash: boolean; incomingFastSmash: number }> = {}
) {
  const sim = makeSim({ swingKind: kind, swingDuration: 0.40, swingTimer: 0.40 * (1 - prog), ...simOverrides });
  const layer = evaluateShotChoreography(
    sim,
    {
      localVelFwd: 0,
      localVelRight: 0,
      horizSpeed: 0,
      wasAirborneSmash: false,
      incomingFastSmash: 0,
      ...ctxOverrides,
    },
    METRICS,
    kind,
    prog
  );
  const full: FullPose = { ...READY_POSE, ...(layer?.pose ?? {}) };
  const fk = evaluateRacketFK(full, METRICS, createRacketFKState(), true);
  return { full, fk, sim };
}

// 1. BWF Regulation Racket Proportions
assert.ok(
  Math.abs(RACKET_DIMS.TIP_Y - RACKET_DIMS.BUTT_Y - 0.675) < 0.002,
  `Expected 0.675m BWF regulation racket length, got ${(RACKET_DIMS.TIP_Y - RACKET_DIMS.BUTT_Y).toFixed(4)}`
);

// 2. Ready Stance Racket Positioning
const readyFK = evaluateRacketFK(READY_POSE, METRICS, createRacketFKState(), true);
assert.ok(readyFK.sweetSpotPos.z > 0.55, `Ready racket head must be in front of body, got z=${readyFK.sweetSpotPos.z.toFixed(2)}`);
assert.ok(readyFK.sweetSpotPos.y > 1.25 && readyFK.sweetSpotPos.y < 1.68, `Ready racket head height out of range: ${readyFK.sweetSpotPos.y.toFixed(2)}`);
assert.ok(Math.abs(readyFK.faceNormal.z) > 0.65, `Ready racket face should orient forward toward net, got face.z=${readyFK.faceNormal.z.toFixed(2)}`);
assert.ok(readyFK.torsoClearance > 0 && readyFK.headClearance > 0, 'Ready pose must not clip torso or head');

// 3. Standing Smash (Prep behind head -> High downward impact -> Clean non-clipping follow-through)
const smashPrep = evalShotPose('swing_smash', 0.16);
const smashImpact = evalShotPose('swing_smash', 0.36);
const smashFollow = evalShotPose('swing_smash', 0.72);
assert.ok(smashPrep.fk.sweetSpotPos.z < -0.20, `Smash prep should cock racket behind shoulder, got z=${smashPrep.fk.sweetSpotPos.z.toFixed(2)}`);
assert.ok(smashImpact.fk.sweetSpotPos.y > 2.10, `Smash impact should reach high overhead, got y=${smashImpact.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(smashImpact.fk.faceNormal.z > 0.80 && smashImpact.fk.faceNormal.y < -0.15, `Smash face must angle steeply downward-forward, got (${smashImpact.fk.faceNormal.toArray().map(n=>n.toFixed(2))})`);
assert.ok(smashFollow.fk.sweetSpotPos.z > 0.25 && smashFollow.fk.torsoClearance > 0, `Smash follow-through must stay in front without clipping torso!`);

// 4. Jump Smash
const jumpSmashImpact = evalShotPose('swing_smash', 0.40, { grounded: false, pos: { x: 0, y: 0.65, z: -2.2 } }, { wasAirborneSmash: true });
assert.ok(jumpSmashImpact.fk.sweetSpotPos.y > 2.15, `Jump smash local reach should exceed 2.15m, got ${jumpSmashImpact.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(jumpSmashImpact.fk.torsoClearance > 0 && jumpSmashImpact.fk.headClearance > 0);

// 5. Overhead Clear
const clearImpact = evalShotPose('swing_clear', 0.40);
assert.ok(clearImpact.fk.sweetSpotPos.y > 2.15, `Clear impact should reach high overhead, got y=${clearImpact.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(clearImpact.fk.faceNormal.z > 0.85, `Clear face should drive strongly forward, got face.z=${clearImpact.fk.faceNormal.z.toFixed(2)}`);

// 6. Deceptive Dropshot (Matches Smash Prep, High Controlled Contact, Reduced Follow-Through)
const dropPrep = evalShotPose('swing_drop', 0.17);
const dropImpact = evalShotPose('swing_drop', 0.42);
const dropFollow = evalShotPose('swing_drop', 0.70);
assert.ok(Math.abs(dropPrep.full.armRZ - smashPrep.full.armRZ) < 0.15, 'Dropshot prep should disguise like overhead smash!');
assert.ok(dropImpact.fk.sweetSpotPos.y > 2.00, `Drop impact should be high overhead, got y=${dropImpact.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(dropFollow.fk.sweetSpotPos.y > 1.35, `Drop follow-through must stay high & controlled, got y=${dropFollow.fk.sweetSpotPos.y.toFixed(2)}`);

// 7. Flat Midcourt Drive & Compact Defensive Block
const driveImpact = evalShotPose('swing_drive', 0.54);
assert.ok(driveImpact.fk.sweetSpotPos.y > 1.25 && driveImpact.fk.sweetSpotPos.y < 1.70, `Drive must stay flat at chest/shoulder height, got y=${driveImpact.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(driveImpact.fk.sweetSpotPos.z > 0.75, `Drive contact must be in front of body, got z=${driveImpact.fk.sweetSpotPos.z.toFixed(2)}`);
const defBlock = evalShotPose('swing_drive', 0.48, {}, { incomingFastSmash: 1.0 });
assert.ok(defBlock.fk.sweetSpotPos.z > 0.70 && defBlock.fk.sweetSpotPos.y < 1.45, `Defensive block must shield compactly in front`);

// 8. Forecourt Net Shot (Extended Forward, Open Tray Face, Delicate Controlled Wrist)
const netPrep = evalShotPose('swing_net', 0.21);
const netImpact = evalShotPose('swing_net', 0.60);
assert.ok(netImpact.fk.sweetSpotPos.z > 0.95, `Net shot must extend forward toward net, got z=${netImpact.fk.sweetSpotPos.z.toFixed(2)}`);
assert.ok(netImpact.fk.faceNormal.y > 0.70, `Net shot must present open upward tray face, got face.y=${netImpact.fk.faceNormal.y.toFixed(2)}`);
assert.ok(Math.abs(netImpact.full.handRZ - netPrep.full.handRZ) < 0.12, 'Net shot should use minimal delicate wrist movement');

// 9. Defensive Underhand Lift
const liftPrep = evalShotPose('swing_lift', 0.19);
const liftImpact = evalShotPose('swing_lift', 0.62);
assert.ok(liftPrep.fk.sweetSpotPos.y > 0.35, `Lift prep must not scrape court floor, got y=${liftPrep.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(liftImpact.fk.sweetSpotPos.y > 1.15 && liftImpact.fk.faceNormal.y > 0.70, `Lift impact must sweep cleanly upward`);

// 10. Pro BWF Backhand (True Backhand Face Facing Net, Zero Clipping)
const bhPrep = evalShotPose('swing_backhand', 0.22);
const bhImpact = evalShotPose('swing_backhand', 0.44);
assert.ok(bhPrep.full.bodyPivotYaw > 0.9, 'Backhand must rotate whole body back-to-net');
assert.ok(bhImpact.fk.faceNormal.z < -0.70, `Backhand must strike with backhand string face (-face.z > 0.70), got face.z=${bhImpact.fk.faceNormal.z.toFixed(2)}`);
assert.ok(bhPrep.fk.torsoClearance > -0.02 && bhImpact.fk.torsoClearance > 0, 'Backhand must not clip torso');

// 11. Low Serve & Flick Serve (BWF < 1.15m prep + distinct flick acceleration)
const lowPrep = evalShotPose('serve_low', 0.20);
const lowImpact = evalShotPose('serve_low', 0.68);
const flickImpact = evalShotPose('serve_flick', 0.68);
assert.ok(lowPrep.fk.sweetSpotPos.y < 1.15, `Serve prep must obey legal 1.15m height, got ${lowPrep.fk.sweetSpotPos.y.toFixed(2)}`);
assert.ok(flickImpact.fk.sweetSpotPos.y > lowImpact.fk.sweetSpotPos.y + 0.18, 'Flick serve must snap noticeably higher than low serve');

// 12. True 3D Racket-Head Contact IK Accuracy Verification
const ikBase = evalShotPose('swing_smash', 0.28, {
  pos: { x: 0, y: 0, z: -2.0 },
  swingTarget: { x: -0.35, y: 2.02, z: -1.35 },
});
const targetLocal = { x: -(-0.35), y: 2.02, z: 0.65 }; // localRight = dx*-1 = +0.35 -> -localRight = -0.35 -> wait: facingYaw=0 => +Z forward, -X right!
const beforeDist = Math.hypot(
  ikBase.fk.sweetSpotPos.x - (-0.35),
  ikBase.fk.sweetSpotPos.y - 2.02,
  ikBase.fk.sweetSpotPos.z - 0.65
);
const ikPose: FullPose = { ...ikBase.full };
applyRacketContactAndClearanceIK(ikPose, ikBase.sim, 0, METRICS);
const afterFK = evaluateRacketFK(ikPose, METRICS, createRacketFKState(), true);
const afterDist = Math.hypot(
  afterFK.sweetSpotPos.x - (-0.35),
  afterFK.sweetSpotPos.y - 2.02,
  afterFK.sweetSpotPos.z - 0.65
);
assert.ok(
  afterDist < beforeDist - 0.08,
  `Racket Contact IK must pull sweet-spot substantially closer to real 3D shuttle target (before=${beforeDist.toFixed(3)}m, after=${afterDist.toFixed(3)}m)`
);
assert.ok(Math.abs(ikPose.handRX) <= 0.30 && Math.abs(ikPose.handRY) <= 0.46 && Math.abs(ikPose.handRZ) <= 0.42, 'IK must preserve physiological wrist ROM');
void targetLocal;

// 13. Full 60Hz Consecutive Shot Chain & Low-Stamina Stress Test (Zero Clipping, Zero NaN, Smooth Recovery)
const ctrl = new AnimationController();
const chain: Array<{ kind: CharacterAnimState; dur: number; stamina: number; target: { x: number; y: number; z: number } }> = [
  { kind: 'serve_low', dur: 0.36, stamina: 100, target: { x: 0.05, y: 0.98, z: -1.5 } },
  { kind: 'swing_drive', dur: 0.25, stamina: 92, target: { x: -0.25, y: 1.42, z: -1.3 } },
  { kind: 'swing_net', dur: 0.29, stamina: 84, target: { x: -0.20, y: 1.05, z: -1.1 } },
  { kind: 'swing_backhand', dur: 0.44, stamina: 70, target: { x: 0.35, y: 1.95, z: -1.7 } },
  { kind: 'swing_drop', dur: 0.34, stamina: 55, target: { x: -0.18, y: 2.10, z: -1.55 } },
  { kind: 'swing_smash', dur: 0.44, stamina: 15, target: { x: -0.16, y: 2.22, z: -1.5 } },
];

const fkCheck = createRacketFKState();
let minTorsoClearance = 99;
let minHeadClearance = 99;

for (const step of chain) {
  for (let f = 0; f < 30; f++) {
    const t = f / 60;
    const rem = Math.max(0, step.dur - t);
    const sim = makeSim({
      swingKind: step.kind,
      swingDuration: step.dur,
      swingTimer: rem,
      swingTarget: step.target,
      stamina: step.stamina,
    });
    const res = ctrl.update(sim, 1 / 60, 0, METRICS, step.target, false);
    for (const [k, v] of Object.entries(res.pose)) {
      assert.ok(Number.isFinite(v), `NaN/Inf in pose channel ${k} during ${step.kind}`);
    }
    evaluateRacketFK(res.pose, METRICS, fkCheck, true);
    minTorsoClearance = Math.min(minTorsoClearance, fkCheck.torsoClearance);
    minHeadClearance = Math.min(minHeadClearance, fkCheck.headClearance);
    assert.ok(Math.abs(res.pose.handRX) <= 0.31, `Wrist twist exceeded ROM during ${step.kind}: ${res.pose.handRX}`);
  }
}

assert.ok(
  minTorsoClearance > -0.04 && minHeadClearance > -0.04,
  `Expected zero severe clipping across consecutive shots (minTorso=${minTorsoClearance.toFixed(3)}, minHead=${minHeadClearance.toFixed(3)})`
);

console.log(
  `ALL 13 PROFESSIONAL RACKET KINEMATICS, CONTACT IK & ANTI-CLIPPING TESTS PASSED! (Contact IK: ${beforeDist.toFixed(2)}m -> ${afterDist.toFixed(2)}m, minTorsoClear=${minTorsoClearance.toFixed(3)}m, minHeadClear=${minHeadClearance.toFixed(3)}m)`
);
