import assert from 'node:assert/strict';
import { BadmintonMatchEngine } from '../shared/matchEngine.ts';
import { PLAYER_PARAMS } from '../shared/constants.ts';
import type { CharacterLoadout, PlayerSimState, ShuttleSimState } from '../shared/types.ts';
import { AnimationController } from '../src/engine/animation/AnimationController.ts';
import type { LegIKMetrics } from '../src/engine/animation/IKSolvers.ts';
import { POSE_CHANNELS, type FullPose } from '../src/engine/animation/PoseTypes.ts';

const DUMMY_LOADOUT: CharacterLoadout = {
  displayName: 'Test Pro',
  skinTone: '#e0a984',
  hairColor: '#18181b',
  hairStyle: 'short',
  jerseyColor: '#2563eb',
  shortsColor: '#0f172a',
  shoeColor: '#f8fafc',
  racketId: 'aero-club',
};

const METRICS: LegIKMetrics = {
  thighLen: 0.43,
  shinLen: 0.41,
  footSoleHeight: 0.09,
  hipHalfWidth: 0.10,
  restHipY: 0.93,
  groundY: 0,
  scale: 1,
};

function assertPoseAnatomical(pose: FullPose, label: string): void {
  for (const ch of POSE_CHANNELS) {
    const v = pose[ch];
    assert.ok(Number.isFinite(v), `${label}: channel ${ch} is not finite (${v})`);
  }
  assert.ok(pose.shinRX >= 0.02, `${label}: right knee hyperextended (${pose.shinRX})`);
  assert.ok(pose.shinLX >= 0.02, `${label}: left knee hyperextended (${pose.shinLX})`);
  assert.ok(pose.foreRY >= 0.02, `${label}: right elbow bent backwards (${pose.foreRY})`);
  assert.ok(pose.foreLY <= -0.02, `${label}: left elbow bent backwards (${pose.foreLY})`);
}

function makeSim(overrides: Partial<PlayerSimState> = {}): PlayerSimState {
  return {
    id: 'p1',
    name: 'Player 1',
    side: 'A',
    slotIndex: 0,
    isAI: false,
    difficulty: 'national',
    pos: { x: 0, y: 0, z: -3.2 },
    vel: { x: 0, y: 0, z: 0 },
    facingYaw: 0,
    grounded: true,
    stamina: 100,
    staminaTier: 'fresh',
    staminaRegenDelay: 0,
    lungeTimer: 0,
    diveTimer: 0,
    diveCooldown: 0,
    fatigueTimer: 0,
    splitStepTimer: 0,
    splitStepCooldown: 0,
    splitStepBoostTimer: 0,
    swingTimer: 0,
    swingDuration: 0.4,
    swingKind: 'idle',
    swingHand: 'forehand',
    swingTarget: { x: 0.3, y: 1.8, z: -2.6 },
    bufferedShot: null,
    bufferedShotTimer: 0,
    bufferedAimX: 0,
    bufferedAimZ: 4,
    bufferedPitch: 0,
    bufferedCharge: 0.5,
    animState: 'idle',
    animTime: 0,
    doublesBox: 'right',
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
    consecutiveSmashes: 0,
    lastSmashTime: -10,
    loadout: DUMMY_LOADOUT,
    ...overrides,
  };
}

function makeShuttle(overrides: Partial<ShuttleSimState> = {}): ShuttleSimState {
  return {
    pos: { x: 0.2, y: 2.0, z: 2.0 },
    vel: { x: 0, y: 0, z: -12 },
    dir: { x: 0, y: 0, z: -1 },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    tumbleSpin: 0,
    lastHitBy: 'ai1',
    lastHitSide: 'B',
    lastShotType: 'clear',
    lastHitSpeedKmh: 160,
    timeSinceHit: 0.3,
    clippedNet: false,
    ...overrides,
  };
}

const DT = 1 / 60;

// TEST 1: Forehand front corner approach -> Net shot -> Recovery
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  let minFootY = Infinity;
  let maxLungeDepth = 0;
  for (let i = 0; i < 90; i++) {
    sim.animTime += DT;
    if (i < 28) {
      sim.vel = { x: -2.2, y: 0, z: 3.6 };
      sim.pos.x += sim.vel.x * DT;
      sim.pos.z += sim.vel.z * DT;
    } else if (i === 28) {
      sim.vel = { x: 0, y: 0, z: 0.6 };
      sim.swingKind = 'swing_net';
      sim.swingDuration = 0.42;
      sim.swingTimer = 0.42;
      sim.swingTarget = { x: -0.45, y: 1.05, z: sim.pos.z + 0.65 };
    } else if (i < 55) {
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
      sim.vel.z *= 0.9;
    } else {
      sim.swingTimer = 0;
      sim.vel = { x: 1.4, y: 0, z: -2.4 };
      sim.pos.x += sim.vel.x * DT;
      sim.pos.z += sim.vel.z * DT;
    }
    const res = ctrl.update(sim, DT, 0, METRICS, sim.swingTarget, false);
    assertPoseAnatomical(res.pose, 'TEST 1 Net');
    minFootY = Math.min(minFootY, res.footwork.rightFoot.y, res.footwork.leftFoot.y);
    maxLungeDepth = Math.min(maxLungeDepth, res.pose.hipYOffset);
  }
  assert.ok(minFootY >= METRICS.footSoleHeight - 0.002, `TEST 1: foot penetrated floor (${minFootY})`);
  assert.ok(maxLungeDepth < -0.20, `TEST 1: net shot should produce deep controlled lunge (${maxLungeDepth})`);
}

// TEST 2: Backward retreat (sideways pivot) -> Jump Smash -> Cushioned Two-Stage Landing -> Recovery
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  let sawSidewaysRetreat = false;
  let sawArcherTuck = false;
  let sawSkywardSmash = false;
  let sawLandingAbsorption = false;

  for (let i = 0; i < 110; i++) {
    sim.animTime += DT;
    if (i < 24) {
      // Forehand rear corner retreat
      sim.vel = { x: -2.2, y: 0, z: -3.4 };
      sim.pos.x += sim.vel.x * DT;
      sim.pos.z += sim.vel.z * DT;
    } else if (i === 24) {
      sim.grounded = false;
      sim.vel = { x: -0.4, y: 5.2, z: -0.4 };
      sim.swingKind = 'swing_smash';
      sim.swingDuration = 0.44;
      sim.swingTimer = 0.44;
      sim.swingTarget = { x: sim.pos.x - 0.2, y: 2.85, z: sim.pos.z + 0.35 };
    } else if (!sim.grounded) {
      sim.vel.y -= 18 * DT;
      sim.pos.y += sim.vel.y * DT;
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
      if (sim.pos.y <= 0) {
        sim.pos.y = 0;
        sim.vel.y = 0;
        sim.grounded = true;
      }
    } else {
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
      sim.vel = { x: 0.8, y: 0, z: 2.0 };
      sim.pos.x += sim.vel.x * DT;
      sim.pos.z += sim.vel.z * DT;
    }
    const res = ctrl.update(sim, DT, 0, METRICS, sim.swingTarget, false);
    assertPoseAnatomical(res.pose, 'TEST 2 Jump Smash');
    if (i < 24 && res.pose.bodyPivotYaw < -0.10) sawSidewaysRetreat = true;
    if (!sim.grounded && res.pose.shinRX > 1.05 && res.pose.chestYaw < -0.35) sawArcherTuck = true;
    if (sim.swingTimer > 0 && res.pose.armRZ < -1.15) sawSkywardSmash = true;
    if (sim.grounded && i > 45 && res.footwork.landingAbsorption > 0.4) sawLandingAbsorption = true;
  }
  assert.ok(sawSidewaysRetreat, 'TEST 2: expected sideways rear-corner retreat pivot');
  assert.ok(sawArcherTuck, 'TEST 2: expected airborne jump smash archer tuck');
  assert.ok(sawSkywardSmash, 'TEST 2: expected high overhead smash extension');
  assert.ok(sawLandingAbsorption, 'TEST 2: expected post-jump landing impact absorption');
}

// TEST 3: Consecutive Smashes (smooth transitions, no abrupt channel snapping)
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  let prevArmRZ = ctrl.pose.armRZ;
  let maxDeltaPerFrame = 0;
  for (let i = 0; i < 85; i++) {
    sim.animTime += DT;
    if (i === 5 || i === 38) {
      sim.swingKind = 'swing_smash';
      sim.swingDuration = 0.40;
      sim.swingTimer = 0.40;
      sim.swingTarget = { x: -0.25, y: 2.35, z: -2.6 };
    } else {
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
    }
    const res = ctrl.update(sim, DT, 0, METRICS, sim.swingTarget, false);
    assertPoseAnatomical(res.pose, 'TEST 3 Consecutive Smash');
    if (i > 0) {
      maxDeltaPerFrame = Math.max(maxDeltaPerFrame, Math.abs(res.pose.armRZ - prevArmRZ));
    }
    prevArmRZ = res.pose.armRZ;
  }
  assert.ok(maxDeltaPerFrame < 0.75, `TEST 3: armRZ snapped abruptly (${maxDeltaPerFrame} rad/frame)`);
}

// TEST 4: Backhand corner -> Rotating Back-to-Net Backhand Clear -> Recovery Pivot
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  let maxPivot = 0;
  let minSupination = 99;
  for (let i = 0; i < 75; i++) {
    sim.animTime += DT;
    if (i === 8) {
      sim.swingKind = 'swing_backhand';
      sim.swingDuration = 0.44;
      sim.swingTimer = 0.44;
      sim.swingTarget = { x: 0.65, y: 2.15, z: -2.9 };
    } else {
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
    }
    const res = ctrl.update(sim, DT, 0, METRICS, sim.swingTarget, false);
    assertPoseAnatomical(res.pose, 'TEST 4 Backhand');
    maxPivot = Math.max(maxPivot, res.pose.bodyPivotYaw);
    minSupination = Math.min(minSupination, res.pose.foreRX);
  }
  assert.ok(maxPivot > 0.9, `TEST 4: expected deep back-to-net backhand body pivot (${maxPivot})`);
  assert.ok(minSupination < -0.7, `TEST 4: expected forearm supination whip (${minSupination})`);
  assert.ok(Math.abs(ctrl.pose.bodyPivotYaw) < 0.12, `TEST 4: expected smooth return to net facing (${ctrl.pose.bodyPivotYaw})`);
}

// TEST 5: Defensive Lunge -> Immediate Opposite Direction Cut (Braking & World Foot Lock)
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  let sawBraking = false;
  for (let i = 0; i < 80; i++) {
    sim.animTime += DT;
    if (i < 22) {
      sim.lungeTimer = Math.max(0, 0.36 - i * DT);
      sim.vel = { x: -3.2, y: 0, z: 2.2 };
    } else if (i < 42) {
      sim.lungeTimer = 0;
      // Sharp reversal to opposite corner!
      const t = (i - 22) / 20;
      sim.vel = { x: -3.2 + 7.2 * t, y: 0, z: 2.2 - 5.2 * t };
    } else {
      sim.vel = { x: 4.0, y: 0, z: -3.0 };
    }
    sim.pos.x += sim.vel.x * DT;
    sim.pos.z += sim.vel.z * DT;
    const res = ctrl.update(sim, DT, 0, METRICS, undefined, false);
    assertPoseAnatomical(res.pose, 'TEST 5 Lunge->Cut');
    if (res.footwork.brakingIntensity > 0.25) sawBraking = true;
  }
  assert.ok(sawBraking, 'TEST 5: expected braking/direction-change response on sharp reversal');
}

// TEST 6: Live Charge Prep + Deceptive Dropshot (prep mirrors smash, finish stays controlled!)
{
  const ctrlDrop = new AnimationController();
  const ctrlSmash = new AnimationController();
  const simDrop = makeSim({ chargeActive: true, chargeShotType: 'drop', chargeLevel: 0.65 });
  const simSmash = makeSim({ chargeActive: true, chargeShotType: 'smash', chargeLevel: 0.65 });

  for (let i = 0; i < 20; i++) {
    simDrop.animTime += DT;
    simSmash.animTime += DT;
    ctrlDrop.update(simDrop, DT, 0, METRICS, undefined, false);
    ctrlSmash.update(simSmash, DT, 0, METRICS, undefined, false);
  }
  assert.ok(ctrlDrop.pose.armRZ < -0.75, `TEST 6: charging drop should coil overhead like smash (${ctrlDrop.pose.armRZ})`);
  assert.ok(
    Math.abs(ctrlDrop.pose.armRZ - ctrlSmash.pose.armRZ) < 0.25,
    'TEST 6: drop preparation should closely mirror smash preparation for deception'
  );

  // Release both and compare follow-through: smash slashes down (+armRZ), drop stays high & controlled!
  simDrop.chargeActive = false;
  simDrop.swingKind = 'swing_drop';
  simDrop.swingDuration = 0.40;
  simDrop.swingTimer = 0.40;
  simSmash.chargeActive = false;
  simSmash.swingKind = 'swing_smash';
  simSmash.swingDuration = 0.40;
  simSmash.swingTimer = 0.40;

  let maxDropArmRZ = -99;
  let maxSmashArmRZ = -99;
  let maxDropChestYaw = -99;
  let maxSmashChestYaw = -99;
  for (let i = 0; i < 24; i++) {
    simDrop.animTime += DT;
    simSmash.animTime += DT;
    simDrop.swingTimer = Math.max(0, simDrop.swingTimer - DT);
    simSmash.swingTimer = Math.max(0, simSmash.swingTimer - DT);
    ctrlDrop.update(simDrop, DT, 0, METRICS, undefined, false);
    ctrlSmash.update(simSmash, DT, 0, METRICS, undefined, false);
    if (i >= 10 && i <= 19) {
      maxDropArmRZ = Math.max(maxDropArmRZ, ctrlDrop.pose.armRZ);
      maxSmashArmRZ = Math.max(maxSmashArmRZ, ctrlSmash.pose.armRZ);
      maxDropChestYaw = Math.max(maxDropChestYaw, ctrlDrop.pose.chestYaw);
      maxSmashChestYaw = Math.max(maxSmashChestYaw, ctrlSmash.pose.chestYaw);
    }
  }
  assert.ok(maxSmashArmRZ > maxDropArmRZ + 0.5, `TEST 6: smash should follow through lower than deceptive drop (${maxSmashArmRZ} vs ${maxDropArmRZ})`);
  assert.ok(maxSmashChestYaw > maxDropChestYaw + 0.25, `TEST 6: smash should rotate torso further than delicate drop (${maxSmashChestYaw} vs ${maxDropChestYaw})`);
}

// TEST 7: Fast Drives & Compact Defensive Block against Incoming Fast Smash
{
  const ctrl = new AnimationController();
  const sim = makeSim();
  const fastSmash = makeShuttle({ vel: { x: 0, y: -5.5, z: -28 }, lastHitSpeedKmh: 280, timeSinceHit: 0.06 });
  let sawReactiveSplit = false;
  let maxBlockBackswing = -99;

  for (let i = 0; i < 50; i++) {
    sim.animTime += DT;
    fastSmash.timeSinceHit += DT;
    if (i === 18) {
      sim.swingKind = 'swing_drive';
      sim.swingDuration = 0.28;
      sim.swingTimer = 0.28;
    } else {
      sim.swingTimer = Math.max(0, sim.swingTimer - DT);
    }
    const res = ctrl.update(sim, DT, 0, METRICS, fastSmash.pos, false, fastSmash);
    assertPoseAnatomical(res.pose, 'TEST 7 Block/Drive');
    if (i < 16 && res.footwork.rightFoot.y > METRICS.footSoleHeight + 0.01) sawReactiveSplit = true;
    if (i >= 18 && i <= 26) maxBlockBackswing = Math.max(maxBlockBackswing, res.pose.armRZ);
  }
  assert.ok(sawReactiveSplit, 'TEST 7: expected opponent-synced reactive split-step hop');
  assert.ok(maxBlockBackswing > 0.2, 'TEST 7: defensive block should stay compact in front of torso');
}

// TEST 8: Full-Body Defensive Dive -> Floor Slide -> Push-Up -> Recovery
{
  const ctrl = new AnimationController();
  const sim = makeSim({ diveTimer: 0.85, vel: { x: -4.2, y: 0, z: 1.8 } });
  let minHipY = 0;
  let maxHipPitch = 0;
  for (let i = 0; i < 60; i++) {
    sim.animTime += DT;
    sim.diveTimer = Math.max(0, sim.diveTimer - DT);
    sim.vel.x *= 0.94;
    sim.vel.z *= 0.94;
    const res = ctrl.update(sim, DT, 0, METRICS, undefined, false);
    assertPoseAnatomical(res.pose, 'TEST 8 Dive');
    minHipY = Math.min(minHipY, res.pose.hipYOffset);
    maxHipPitch = Math.max(maxHipPitch, res.pose.hipPitch);
  }
  assert.ok(minHipY < -0.58, `TEST 8: full body should drop near floor on dive (${minHipY})`);
  assert.ok(maxHipPitch > 0.95, `TEST 8: torso should pitch near-horizontal during prone dive (${maxHipPitch})`);
}

// TEST 9: Complete Multi-Rally Engine + AI Opponent Animation Stress Check
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'ai_a', name: 'AI A', isAI: true, difficulty: 'world_tour', side: 'A', slotIndex: 0, loadout: DUMMY_LOADOUT },
    { id: 'ai_b', name: 'AI B', isAI: true, difficulty: 'world_tour', side: 'B', slotIndex: 0, loadout: DUMMY_LOADOUT },
  ]);
  const ctrlA = new AnimationController();
  const ctrlB = new AnimationController();
  let totalSwingsA = 0;
  let totalSwingsB = 0;
  let prevSwA = false;
  let prevSwB = false;

  for (let f = 0; f < 600; f++) {
    engine.step(DT);
    const snap = engine.getSnapshot();
    const pA = snap.players[0];
    const pB = snap.players[1];
    const resA = ctrlA.update(pA, DT, pA.facingYaw, METRICS, snap.shuttle.pos, snap.phase === 'pre_serve' && snap.score.servingPlayerId === pA.id, snap.shuttle);
    const resB = ctrlB.update(pB, DT, pB.facingYaw, METRICS, snap.shuttle.pos, snap.phase === 'pre_serve' && snap.score.servingPlayerId === pB.id, snap.shuttle);
    assertPoseAnatomical(resA.pose, 'TEST 9 AI-A');
    assertPoseAnatomical(resB.pose, 'TEST 9 AI-B');
    if (pA.swingTimer > 0 && !prevSwA) totalSwingsA++;
    if (pB.swingTimer > 0 && !prevSwB) totalSwingsB++;
    prevSwA = pA.swingTimer > 0;
    prevSwB = pB.swingTimer > 0;
  }
  assert.ok(totalSwingsA >= 2 && totalSwingsB >= 2, `TEST 9: expected active AI rally swings (${totalSwingsA}, ${totalSwingsB})`);
}

// TEST 10: Low Stamina vs Fresh Stamina Animation Coupling
{
  const ctrlFresh = new AnimationController();
  const ctrlTired = new AnimationController();
  const simFresh = makeSim({ stamina: 95 });
  const simTired = makeSim({ stamina: 14 });

  // Simulate identical jump landing on fresh vs exhausted player
  simFresh.grounded = false;
  simTired.grounded = false;
  for (let i = 0; i < 10; i++) {
    simFresh.animTime += DT;
    simTired.animTime += DT;
    ctrlFresh.update(simFresh, DT, 0, METRICS);
    ctrlTired.update(simTired, DT, 0, METRICS);
  }
  simFresh.grounded = true;
  simTired.grounded = true;
  let freshDip = 0;
  let tiredDip = 0;
  for (let i = 0; i < 15; i++) {
    simFresh.animTime += DT;
    simTired.animTime += DT;
    const rf = ctrlFresh.update(simFresh, DT, 0, METRICS);
    const rt = ctrlTired.update(simTired, DT, 0, METRICS);
    assertPoseAnatomical(rf.pose, 'TEST 10 Fresh');
    assertPoseAnatomical(rt.pose, 'TEST 10 Tired');
    freshDip = Math.max(freshDip, rf.footwork.landingAbsorption);
    tiredDip = Math.max(tiredDip, rt.footwork.landingAbsorption);
  }
  assert.ok(tiredDip > freshDip * 1.08, `TEST 10: exhausted landing should absorb deeper (${tiredDip} vs ${freshDip})`);
  assert.ok(ctrlTired.pose.spinePitch > ctrlFresh.pose.spinePitch + 0.04, 'TEST 10: exhausted player should show heavier breathing/posture');
}

// TEST 11: Right-Knee-Down Reach Lunge Pose & Anatomical Knee Flexion
{
  const ctrl = new AnimationController();
  const sim = makeSim({
    animState: 'lunge',
    lungeTimer: PLAYER_PARAMS.LUNGE_DURATION,
    vel: { x: 2.2, y: 0, z: 6.4 },
  });
  let minHipY = 0;
  let maxRightKneeFlex = 0;
  let minLeftThighForward = 0;

  for (let i = 0; i < Math.ceil(PLAYER_PARAMS.LUNGE_DURATION / DT); i++) {
    sim.animTime += DT;
    const res = ctrl.update(sim, DT, 0, METRICS);
    sim.lungeTimer = Math.max(0, sim.lungeTimer - DT);
    assertPoseAnatomical(res.pose, 'TEST 11 Right-Knee-Down Lunge');
    minHipY = Math.min(minHipY, res.pose.hipYOffset);
    maxRightKneeFlex = Math.max(maxRightKneeFlex, res.pose.shinRX);
    minLeftThighForward = Math.min(minLeftThighForward, res.pose.thighLX);
  }
  assert.ok(minHipY <= -0.40, `TEST 11: lunge should drop hips deeply so right knee lowers toward court (${minHipY.toFixed(3)})`);
  assert.ok(maxRightKneeFlex >= 1.15, `TEST 11: trailing right knee should bend cleanly downward (${maxRightKneeFlex.toFixed(3)})`);
  assert.ok(minLeftThighForward <= -0.35, `TEST 11: lead left leg should step forward cleanly (${minLeftThighForward.toFixed(3)})`);
}

// TEST 12: Directional Lateral Lunge RIGHT (D + CTRL) & LEFT (A + CTRL)
// Holding D (-X on Side A) must rotate body right (bodyPivotYaw < -0.9) & extend right leg RIGHT;
// Holding A (+X on Side A) must rotate body left (bodyPivotYaw > 0.9) & extend right leg LEFT!
{
  const runLatLunge = (vx: number, label: string) => {
    const ctrl = new AnimationController();
    const sim = makeSim({
      animState: 'lunge',
      lungeTimer: PLAYER_PARAMS.LUNGE_DURATION,
      vel: { x: vx, y: 0, z: 0 },
    });
    let peakPivot = 0;
    let peakLeadWorldX = 0;
    let minRightThighFwd = 99;
    for (let i = 0; i < Math.ceil(PLAYER_PARAMS.LUNGE_DURATION / DT); i++) {
      sim.animTime += DT;
      const res = ctrl.update(sim, DT, 0, METRICS);
      sim.lungeTimer = Math.max(0, sim.lungeTimer - DT);
      assertPoseAnatomical(res.pose, label);
      if (Math.abs(res.pose.bodyPivotYaw) > Math.abs(peakPivot)) peakPivot = res.pose.bodyPivotYaw;
      minRightThighFwd = Math.min(minRightThighFwd, res.pose.thighRX);
      // Transform lead rightFoot local (x, z) through bodyPivotYaw to world relative X!
      const s = Math.sin(res.pose.bodyPivotYaw);
      const c = Math.cos(res.pose.bodyPivotYaw);
      const worldRelX = res.footwork.rightFoot.x * c + res.footwork.rightFoot.z * s;
      if (Math.abs(worldRelX) > Math.abs(peakLeadWorldX)) peakLeadWorldX = worldRelX;
    }
    return { peakPivot, peakLeadWorldX, minRightThighFwd };
  };

  const rightLunge = runLatLunge(-PLAYER_PARAMS.LUNGE_SPEED, 'TEST 12A Lunge Right (D)');
  assert.ok(rightLunge.peakPivot < -0.95, `TEST 12A: pressing D should rotate body right (${rightLunge.peakPivot.toFixed(3)})`);
  assert.ok(rightLunge.peakLeadWorldX < -0.35, `TEST 12A: right leg must step out RIGHT (-X), got ${rightLunge.peakLeadWorldX.toFixed(3)}`);
  assert.ok(rightLunge.minRightThighFwd < -0.30, `TEST 12A: right thigh must extend toward lunge target (${rightLunge.minRightThighFwd.toFixed(3)})`);

  const leftLunge = runLatLunge(PLAYER_PARAMS.LUNGE_SPEED, 'TEST 12B Lunge Left (A)');
  assert.ok(leftLunge.peakPivot > 0.95, `TEST 12B: pressing A should rotate body left (${leftLunge.peakPivot.toFixed(3)})`);
  assert.ok(leftLunge.peakLeadWorldX > 0.35, `TEST 12B: right leg must step out LEFT (+X), got ${leftLunge.peakLeadWorldX.toFixed(3)}`);
  assert.ok(leftLunge.minRightThighFwd < -0.30, `TEST 12B: right thigh must extend toward left lunge target (${leftLunge.minRightThighFwd.toFixed(3)})`);
}

// TEST 13: Engine Directional Lunge Physics (D+CTRL moves purely right, A+CTRL moves purely left)
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'p1', name: 'P1', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: DUMMY_LOADOUT },
    { id: 'p2', name: 'P2', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: DUMMY_LOADOUT },
  ]);
  eng.phase = 'rally';
  eng.shuttle.active = true;
  eng.shuttle.waitingForServe = false;
  eng.shuttle.pos = { x: 0, y: 1.5, z: -0.6 }; // shuttle in front, while player intentionally presses D (right)!
  eng.players[0].pos = { x: 0, y: 0, z: -3.0 };
  eng.setPlayerInput('p1', {
    moveX: -1, moveZ: 0, aimX: 0, aimZ: 4,
    sprint: false, splitStep: false, lunge: true, dive: false, jump: false,
    shotRequest: null, shotCharge: 0.5, seq: 1,
  });
  eng.step(1 / 60);
  assert.ok(eng.players[0].vel.x < -6.5 && Math.abs(eng.players[0].vel.z) < 0.25,
    `TEST 13: pressing D+CTRL must lunge purely right even when shuttle is ahead (${JSON.stringify(eng.players[0].vel)})`);
}

console.log('ALL 13 PROFESSIONAL BADMINTON ANIMATION & BIOMECHANICS TESTS PASSED!');
