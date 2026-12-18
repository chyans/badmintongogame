import assert from 'node:assert/strict';
import { BadmintonMatchEngine } from '../shared/matchEngine.ts';
import { stepShuttlePhysics } from '../shared/physics.ts';
import { computeShotPlan } from '../shared/shots.ts';
import {
  CHARGE_ZONES,
  getChargeZone,
  getStaminaEffects,
  getStaminaTier,
  SHOT_CHARGE_PROFILES,
  STAMINA_CONFIG,
} from '../shared/staminaChargeConfig.ts';
import type { CharacterLoadout, PlayerInputState, ShotType, ShuttleSimState } from '../shared/types.ts';

const dummyLoadout: CharacterLoadout = {
  displayName: 'ProTester',
  skinTone: '#e0a984',
  hairColor: '#18181b',
  hairStyle: 'short',
  jerseyColor: '#1d4ed8',
  shortsColor: '#0f172a',
  shoeColor: '#f8fafc',
  racketId: 'aero-club',
};

function makeInput(overrides: Partial<PlayerInputState> = {}): PlayerInputState {
  return {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: 4.5,
    sprint: false,
    splitStep: false,
    lunge: false,
    dive: false,
    jump: false,
    shotRequest: null,
    shotCharge: 0.5,
    chargingShot: null,
    cancelCharge: false,
    lookYaw: 0,
    lookPitch: -0.31,
    seq: 1,
    ...overrides,
  };
}

function simulateFlightLanding(startPos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }, tumble = 0) {
  const sim: ShuttleSimState = {
    pos: { ...startPos },
    vel: { ...vel },
    dir: { x: vel.x, y: vel.y, z: vel.z },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    timeSinceHit: 0,
    tumbleSpin: tumble,
    lastHitBy: 'h1',
    lastHitSide: 'A',
    lastShotType: null,
    lastHitSpeedKmh: 0,
    clippedNet: false,
  };
  let hitNet = false;
  for (let i = 0; i < 240 && sim.active; i++) {
    const out = stepShuttlePhysics(sim, 1 / 60);
    if (out.hitNetSolid) hitNet = true;
    if (out.hitFloor && out.floorPos) {
      return { landX: out.floorPos.x, landZ: out.floorPos.z, hitNet };
    }
  }
  return { landX: sim.pos.x, landZ: sim.pos.z, hitNet };
}

// =========================================================================
// TEST 1: FULL POWER SMASH (Fresh Player)
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = eng.players[0];
  p.stamina = 100;
  p.grounded = false; // airborne jump smash
  const optPlan = computeShotPlan(p, { x: -0.2, y: 2.55, z: -3.6 }, 'smash', 0.4, 4.0, 0.72, false, '1v1');
  const fullPlan = computeShotPlan(p, { x: -0.2, y: 2.55, z: -3.6 }, 'smash', 0.4, 4.0, 0.96, false, '1v1');
  assert.equal(optPlan.chargeZone, 'optimal');
  assert.equal(optPlan.isPerfectTiming, true);
  assert.equal(fullPlan.chargeZone, 'overcharged');
  assert.ok(optPlan.speedKmh >= 165 && optPlan.speedKmh <= 205, `Optimal jump smash speed realistic (${optPlan.speedKmh} km/h)`);
  assert.ok(fullPlan.speedKmh >= optPlan.speedKmh, 'Higher charge smash generates at least equal raw speed');
  const flight = simulateFlightLanding({ x: -0.2, y: 2.55, z: -3.6 }, optPlan.velocity);
  assert.equal(flight.hitNet, false, 'Optimal jump smash clears net cleanly');
  assert.ok(flight.landZ > 1.8 && flight.landZ < 6.7, `Smash lands aggressively inside opponent court (z=${flight.landZ.toFixed(2)})`);
}

// =========================================================================
// TEST 2: REPEATED JUMP SMASHING -> Meaningful Stamina Drain & Deterioration
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const p = eng.players[0];
  const speeds: number[] = [];
  const staminas: number[] = [];

  for (let rep = 0; rep < 8; rep++) {
    p.pos = { x: 0, y: 0, z: -3.6 };
    p.grounded = true;
    p.swingTimer = 0;
    p.diveTimer = 0;
    p.fatigueTimer = 0;
    // Jump takeoff
    eng.setPlayerInput('h1', makeInput({ jump: true, seq: rep * 10 + 1 }));
    eng.step(1 / 60);
    // Position shuttle overhead for airborne smash
    eng.shuttle.active = true;
    eng.shuttle.inPlay = true;
    eng.shuttle.waitingForServe = false;
    eng.shuttle.lastHitSide = 'B';
    eng.shuttle.lastHitBy = 'b1';
    eng.shuttle.pos = { x: -0.15, y: p.pos.y + 2.35, z: -3.4 };
    eng.shuttle.vel = { x: 0, y: -0.2, z: -1.0 };
    eng.setPlayerInput('h1', makeInput({ shotRequest: 'smash', shotCharge: 0.72, seq: rep * 10 + 2 }));
    eng.step(1 / 60);
    speeds.push(eng.shuttle.lastHitSpeedKmh);
    staminas.push(p.stamina);
  }

  assert.ok(staminas[staminas.length - 1] < 25, `8 repeated jump smashes must exhaust player, left=${staminas[staminas.length - 1].toFixed(1)}`);
  assert.ok(
    speeds[speeds.length - 1] < speeds[0] - 25,
    `Smash power must meaningfully deteriorate when exhausted (first=${speeds[0]} km/h, last=${speeds[speeds.length - 1]} km/h)`
  );
}

// =========================================================================
// TEST 3: OVERCHARGED CLEAR -> Meaningful Increased Risk of Going Out
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = eng.players[0];
  p.stamina = 100;

  const optClear = computeShotPlan(p, { x: -0.2, y: 1.95, z: -4.8 }, 'clear', 0, 6.2, 0.68, false, '1v1');
  const optLand = simulateFlightLanding({ x: -0.2, y: 1.95, z: -4.8 }, optClear.velocity);
  assert.ok(optLand.landZ <= 6.70 && optLand.landZ >= 5.2, `Optimal clear lands deep IN bounds (z=${optLand.landZ.toFixed(2)})`);

  // Back of court (z=-5.2): full-power clear/drive stays IN bounds!
  for (const shot of ['clear', 'drive'] as const) {
    const backFull = computeShotPlan(p, { x: -0.2, y: 1.85, z: -5.2 }, shot, 0, 6.2, 1.0, false, '1v1');
    const backLand = simulateFlightLanding({ x: -0.2, y: 1.85, z: -5.2 }, backFull.velocity);
    assert.ok(
      !backLand.hitNet && backLand.landZ <= 6.70 && backLand.landZ >= 4.2,
      `Back-court full-power ${shot} should clear net and stay IN bounds (z=${backLand.landZ.toFixed(2)}, hitNet=${backLand.hitNet})`
    );
  }

  // Middle & front court (z=-3.0, z=-1.6): overcharged clear/drive risks sailing OUT past 6.70m!
  let outCount = 0;
  for (let i = 0; i < 12; i++) {
    const overClear = computeShotPlan(p, { x: -0.2, y: 1.95, z: -3.0 }, 'clear', 0, 6.2, 0.98, false, '1v1');
    const overLand = simulateFlightLanding({ x: -0.2, y: 1.95, z: -3.0 }, overClear.velocity);
    if (overLand.landZ > 6.70) outCount += 1;
  }
  assert.ok(outCount >= 10, `Mid-court overcharged clear should reliably sail OUT past 6.70m (${outCount}/12 out)`);
}

// =========================================================================
// TEST 4: LOW POWER SHOT -> Reduced Power and Distance
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = eng.players[0];
  p.stamina = 100;

  const lowClear = computeShotPlan(p, { x: 0, y: 1.9, z: -4.8 }, 'clear', 0, 6.2, 0.12, false, '1v1');
  const optClear = computeShotPlan(p, { x: 0, y: 1.9, z: -4.8 }, 'clear', 0, 6.2, 0.68, false, '1v1');
  const lowLand = simulateFlightLanding({ x: 0, y: 1.9, z: -4.8 }, lowClear.velocity);
  const optLand = simulateFlightLanding({ x: 0, y: 1.9, z: -4.8 }, optClear.velocity);
  assert.equal(lowClear.chargeZone, 'low');
  assert.ok(lowClear.speedKmh < optClear.speedKmh, 'Low power clear has lower speed than optimal clear');
  assert.ok(lowLand.landZ < optLand.landZ - 1.2, `Low power clear lands noticeably shorter (${lowLand.landZ.toFixed(2)}m vs ${optLand.landZ.toFixed(2)}m)`);

  const lowSmash = computeShotPlan(p, { x: 0, y: 2.35, z: -3.5 }, 'smash', 0, 4.0, 0.15, false, '1v1');
  const optSmash = computeShotPlan(p, { x: 0, y: 2.35, z: -3.5 }, 'smash', 0, 4.0, 0.72, false, '1v1');
  assert.ok(lowSmash.speedKmh < optSmash.speedKmh - 20, `Low power smash is much weaker (${lowSmash.speedKmh} vs ${optSmash.speedKmh} km/h)`);
}

// =========================================================================
// TEST 5: EXHAUSTED PLAYER (0% Stamina) -> Penalties WITHOUT Disabling Gameplay
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const p = eng.players[0];
  p.stamina = 0;
  p.pos = { x: 0, y: 0, z: -3.2 };
  p.grounded = true;

  // Player at 0% stamina can STILL jump (lower height), move (slower), and hit shots!
  eng.setPlayerInput('h1', makeInput({ jump: true, moveX: 1, seq: 1 }));
  eng.step(1 / 60);
  assert.equal(p.grounded, false, '0% stamina player must STILL be able to jump');
  assert.ok(p.vel.y < 4.3, `Exhausted jump velocity must be noticeably reduced (${p.vel.y.toFixed(2)})`);
  assert.equal(getStaminaTier(0), 'exhausted');

  // At 0% stamina (< 12% threshold), player is too gassed to execute a real power smash -> weak defensive return!
  const exhaustedOverSmash = computeShotPlan(p, { x: 0, y: 2.2, z: -3.2 }, 'smash', 0, 4.0, 1.0, false, '1v1');
  assert.notEqual(
    exhaustedOverSmash.resolvedType,
    'smash',
    'At 0% stamina (<12%), smash attempt must downgrade into a weak defensive return'
  );
  assert.ok(
    exhaustedOverSmash.speedKmh < 110,
    `Gassed smash return must be very weak (${exhaustedOverSmash.speedKmh} km/h)`
  );

  // At 16% stamina, charging a smash is much slower AND hits a physical power ceiling!
  p.stamina = 16;
  p.grounded = true;
  for (let i = 0; i < 60; i++) {
    eng.shuttle.active = true;
    eng.shuttle.pos = { x: 0, y: 2.5, z: 3.0 };
    eng.shuttle.vel = { x: 0, y: 0, z: 0 };
    eng.setPlayerInput('h1', makeInput({ chargingShot: 'smash', seq: 100 + i }));
    eng.step(1 / 60);
  }
  assert.ok(
    p.chargeLevel < 0.62,
    `16% stamina smash charge must hit physical fatigue ceiling (<62%), got ${(p.chargeLevel * 100).toFixed(0)}%`
  );
  const tiredSmash = computeShotPlan(p, { x: 0, y: 2.2, z: -3.2 }, 'smash', 0, 4.0, p.chargeLevel, false, '1v1');

  p.stamina = 100;
  const freshOptSmash = computeShotPlan(p, { x: 0, y: 2.2, z: -3.2 }, 'smash', 0, 4.0, 0.72, false, '1v1');
  assert.ok(
    tiredSmash.speedKmh < freshOptSmash.speedKmh - 50,
    `Low-stamina smash (${tiredSmash.speedKmh} km/h) must be dramatically weaker than fresh smash (${freshOptSmash.speedKmh} km/h)`
  );
}

// =========================================================================
// TEST 6: LONG RALLY -> Reasonable Stamina Drain & Between-Rally Regeneration
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const p = eng.players[0];
  p.stamina = 100;
  // Simulate 12 seconds of continuous running & sprinting without stopping
  for (let i = 0; i < 60 * 12; i++) {
    eng.setPlayerInput('h1', makeInput({ moveX: i % 120 < 60 ? 1 : -1, sprint: i % 180 < 90, seq: i + 1 }));
    eng.shuttle.active = true;
    eng.shuttle.pos = { x: 0, y: 2.5, z: 3.0 };
    eng.shuttle.vel = { x: 0, y: 0, z: 0 };
    eng.step(1 / 60);
  }
  const afterRunStamina = p.stamina;
  assert.ok(afterRunStamina < 95 && afterRunStamina > 50, `12s rally movement should drain gradually without emptying (${afterRunStamina.toFixed(1)})`);

  // Simulate 2 seconds of standing still recovering in-rally
  for (let i = 0; i < 60 * 2; i++) {
    eng.setPlayerInput('h1', makeInput({ seq: 2000 + i }));
    eng.shuttle.pos = { x: 0, y: 2.5, z: 3.0 };
    eng.step(1 / 60);
  }
  assert.ok(p.stamina > afterRunStamina + 2.0, `In-rally idle recovery should restore gradual stamina (${afterRunStamina.toFixed(1)} -> ${p.stamina.toFixed(1)})`);

  // Simulate 2 seconds between rallies (pre_serve) from 60% -> faster recovery (~10.5/s)!
  p.stamina = 60;
  const preBetween = p.stamina;
  eng.phase = 'pre_serve';
  for (let i = 0; i < 60 * 2; i++) {
    eng.setPlayerInput('h1', makeInput({ seq: 3000 + i }));
    eng.step(1 / 60);
  }
  assert.ok(p.stamina - preBetween >= 18, `Between-rally recovery should be much faster (${preBetween.toFixed(1)} -> ${p.stamina.toFixed(1)})`);
}

// =========================================================================
// TEST 7: MIXED SHOTS -> Shot-Specific Charging Windows & Trajectories
// =========================================================================
{
  assert.ok(SHOT_CHARGE_PROFILES.net.chargeTimeSec < SHOT_CHARGE_PROFILES.drive.chargeTimeSec);
  assert.ok(SHOT_CHARGE_PROFILES.drive.chargeTimeSec < SHOT_CHARGE_PROFILES.smash.chargeTimeSec);
  assert.equal(SHOT_CHARGE_PROFILES.serve_low.chargeable, false);
  assert.equal(SHOT_CHARGE_PROFILES.serve_flick.chargeable, false);

  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = eng.players[0];
  p.stamina = 100;

  // Drop shot: overcharging sails noticeably deeper than optimal drop
  const optDrop = computeShotPlan(p, { x: 0, y: 2.1, z: -4.2 }, 'drop', 0, 1.5, 0.62, false, '1v1');
  const overDrop = computeShotPlan(p, { x: 0, y: 2.1, z: -4.2 }, 'drop', 0, 1.5, 0.98, false, '1v1');
  const optDropLand = simulateFlightLanding({ x: 0, y: 2.1, z: -4.2 }, optDrop.velocity, optDrop.tumbleSpin);
  const overDropLand = simulateFlightLanding({ x: 0, y: 2.1, z: -4.2 }, overDrop.velocity, overDrop.tumbleSpin);
  assert.ok(overDropLand.landZ > optDropLand.landZ + 0.55, `Overcharged drop travels too deep (${overDropLand.landZ.toFixed(2)} vs ${optDropLand.landZ.toFixed(2)})`);

  // Net shot: overcharging pops deeper than optimal hairpin
  const optNet = computeShotPlan(p, { x: 0, y: 1.25, z: -1.2 }, 'net', 0, 0.9, 0.58, false, '1v1');
  const overNet = computeShotPlan(p, { x: 0, y: 1.25, z: -1.2 }, 'net', 0, 0.9, 0.98, false, '1v1');
  const optNetLand = simulateFlightLanding({ x: 0, y: 1.25, z: -1.2 }, optNet.velocity, optNet.tumbleSpin);
  const overNetLand = simulateFlightLanding({ x: 0, y: 1.25, z: -1.2 }, overNet.velocity, overNet.tumbleSpin);
  assert.ok(overNetLand.landZ > optNetLand.landZ + 0.55, `Overcharged net shot pops too far (${overNetLand.landZ.toFixed(2)} vs ${optNetLand.landZ.toFixed(2)})`);

  // Backhand clear vs backhand drive have distinct elevation trajectories!
  const bhClear = computeShotPlan(p, { x: 1.2, y: 1.85, z: -5.0 }, 'backhand', 0, 6.0, 0.65, false, '1v1');
  const bhDrive = computeShotPlan(p, { x: 1.0, y: 1.78, z: -3.0 }, 'backhand', 0, 4.6, 0.65, false, '1v1');
  assert.ok(bhClear.velocity.y > bhDrive.velocity.y + 8, 'Backhand clear must arc high while backhand drive stays flat');

  // Forehand (RMB): light/unstrong hit stays LOW (does not balloon high), strong hit drives deep!
  const softFh = computeShotPlan(p, { x: -0.5, y: 1.65, z: -3.6 }, 'forehand', 0, 4.5, 0.22, false, '1v1');
  const strongFh = computeShotPlan(p, { x: -0.5, y: 1.65, z: -3.6 }, 'forehand', 0, 5.8, 0.74, false, '1v1');
  assert.ok(
    softFh.velocity.y < strongFh.velocity.y - 8,
    `Soft forehand must stay much lower (vy=${softFh.velocity.y.toFixed(1)}) than strongly charged forehand (vy=${strongFh.velocity.y.toFixed(1)})`
  );
  assert.ok(softFh.velocity.y < 10.5, `Light forehand must not balloon high (vy=${softFh.velocity.y.toFixed(1)})`);
}

// =========================================================================
// TEST 8: AI FAIRNESS -> Identical Stamina Rules & Costs for Human and AI
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'world_tour', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const ai = eng.players[1];
  const startStamina = ai.stamina;
  let minStamina = startStamina;
  // Let AI chase and return several rallies
  eng.shuttle.active = true;
  eng.shuttle.inPlay = true;
  eng.shuttle.waitingForServe = false;
  eng.shuttle.lastHitSide = 'A';
  eng.shuttle.pos = { x: 2.0, y: 2.2, z: 3.6 };
  eng.shuttle.vel = { x: 0.4, y: 1.5, z: 4.5 };
  for (let i = 0; i < 60 * 3; i++) {
    eng.step(1 / 60);
    minStamina = Math.min(minStamina, ai.stamina);
  }
  assert.ok(minStamina < startStamina - 5, `AI must genuinely consume stamina under identical rules (${startStamina} -> min ${minStamina.toFixed(1)})`);
}

// =========================================================================
// TEST 9: CHARGE INTERRUPTION & CANCELLATION -> Zero Unintended Cost or Swing
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const p = eng.players[0];
  p.stamina = 90;
  // Hold smash charge for 0.35s (~56% optimal charge)
  for (let i = 0; i < 21; i++) {
    eng.shuttle.active = true;
    eng.shuttle.pos = { x: 0, y: 2.5, z: 3.0 };
    eng.shuttle.vel = { x: 0, y: 0, z: 0 };
    eng.setPlayerInput('h1', makeInput({ chargingShot: 'smash', seq: i + 1 }));
    eng.step(1 / 60);
  }
  assert.equal(p.chargeActive, true);
  assert.ok(p.chargeLevel > 0.45 && p.chargeLevel < 0.70, `Charge accumulated cleanly (${(p.chargeLevel * 100).toFixed(0)}%)`);
  const preCancelStamina = p.stamina;

  // Cancel charge!
  eng.setPlayerInput('h1', makeInput({ cancelCharge: true, chargingShot: null, seq: 99 }));
  eng.step(1 / 60);
  assert.equal(p.chargeActive, false, 'Cancelled charge must clear chargeActive');
  assert.equal(p.chargeLevel, 0, 'Cancelled charge must reset chargeLevel to 0');
  assert.equal(p.bufferedShot, null, 'Cancelled charge must NOT trigger an accidental shot');
  assert.ok(p.stamina >= preCancelStamina, 'Cancelling charge must NOT drain stamina');
}

// =========================================================================
// TEST 10: EDGE CASES -> Rapid Presses, Max Charge Cap, Match Transitions
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  const p = eng.players[0];

  // Hold past 2.5s -> must cap cleanly at 1.0 (never NaN or > 1.0!)
  for (let i = 0; i < 150; i++) {
    eng.shuttle.active = true;
    eng.shuttle.pos = { x: 0, y: 2.5, z: 3.0 };
    eng.shuttle.vel = { x: 0, y: 0, z: 0 };
    eng.setPlayerInput('h1', makeInput({ chargingShot: 'clear', seq: i + 1 }));
    eng.step(1 / 60);
  }
  assert.equal(p.chargeLevel, 1.0, 'Sustained charge must cap strictly at 1.0');
  assert.equal(getChargeZone(p.chargeLevel), 'overcharged');

  // Rapid button switch from clear -> drop -> net -> release
  eng.setPlayerInput('h1', makeInput({ chargingShot: 'drop', seq: 200 }));
  eng.step(1 / 60);
  assert.equal(p.chargeShotType, 'drop');
  assert.ok(p.chargeLevel < 0.15, 'Switching shot button mid-charge restarts charge cleanly');

  // Match transition (resetPositionsForServe) must clear active charge cleanly
  eng.resetPositionsForServe();
  assert.equal(p.chargeActive, false);
  assert.equal(p.chargeLevel, 0);
  assert.ok(Number.isFinite(p.stamina) && p.stamina >= 0 && p.stamina <= STAMINA_CONFIG.MAX);
}

// =========================================================================
// PART 12: MULTI-RALLY BALANCE VALIDATION HARNESS (Simulated Match Telemetry)
// =========================================================================
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'ai1', name: 'AI A', side: 'A', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    { id: 'ai2', name: 'AI B', side: 'B', slotIndex: 0, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
  ]);

  let lastEventId = -1;
  let totalRallies = 0;
  let totalShots = 0;
  let smashCount = 0;
  let smashWinners = 0;
  let outCalls = 0;
  let netFaults = 0;
  let exhaustedSamples = 0;
  let staminaSamples = 0;
  let staminaSum = 0;
  let currentRallyShots = 0;
  let lastShotType: ShotType | null = null;
  const shotDist: Record<string, number> = {};

  // Simulate 360 seconds (6 minutes) of real continuous competitive badminton
  const totalFrames = 60 * 360;
  for (let f = 0; f < totalFrames; f++) {
    eng.step(1 / 60);
    if (f % 30 === 0 && (eng.phase === 'rally' || eng.phase === 'serve_flight')) {
      for (const pl of eng.players) {
        staminaSamples += 1;
        staminaSum += pl.stamina;
        if (pl.stamina < 25) exhaustedSamples += 1;
      }
    }
    const ev = eng.lastEvent;
    if (ev && ev.id !== lastEventId) {
      lastEventId = ev.id;
      if (ev.type === 'hit' && ev.shotType) {
        currentRallyShots += 1;
        totalShots += 1;
        lastShotType = ev.shotType;
        shotDist[ev.shotType] = (shotDist[ev.shotType] ?? 0) + 1;
        if (ev.shotType === 'smash') smashCount += 1;
      } else if (ev.type === 'in' || ev.type === 'out' || ev.type === 'fault') {
        totalRallies += 1;
        if (ev.type === 'in' && lastShotType === 'smash') smashWinners += 1;
        if (ev.type === 'out') outCalls += 1;
        if (ev.type === 'fault') netFaults += 1;
        currentRallyShots = 0;
        lastShotType = null;
      }
    }
    if (eng.phase === 'match_over') break;
  }

  const avgShotsPerRally = totalRallies > 0 ? totalShots / totalRallies : 0;
  const smashFreqPct = totalShots > 0 ? (smashCount / totalShots) * 100 : 0;
  const smashWinPct = smashCount > 0 ? (smashWinners / smashCount) * 100 : 0;
  const outPct = totalRallies > 0 ? (outCalls / totalRallies) * 100 : 0;
  const avgStamina = staminaSamples > 0 ? staminaSum / staminaSamples : 100;
  const exhaustedPct = staminaSamples > 0 ? (exhaustedSamples / staminaSamples) * 100 : 0;

  console.log('BALANCE VALIDATION TELEMETRY:', {
    totalRallies,
    totalShots,
    avgShotsPerRally: Number(avgShotsPerRally.toFixed(2)),
    smashFreqPct: Number(smashFreqPct.toFixed(1)),
    smashWinPct: Number(smashWinPct.toFixed(1)),
    outCallsPct: Number(outPct.toFixed(1)),
    netFaults,
    avgStaminaInRally: Number(avgStamina.toFixed(1)),
    exhaustedSamplePct: Number(exhaustedPct.toFixed(1)),
    shotDist,
  });

  // Validate healthy competitive balance (no broken runaway smash spam or unplayable error rates)
  assert.ok(totalRallies >= 8, `Should complete >= 8 full rallies in balance simulation (got ${totalRallies})`);
  assert.ok(avgShotsPerRally >= 2.2, `Average shots per rally should stay lively (${avgShotsPerRally.toFixed(2)})`);
  assert.ok(smashFreqPct < 45, `Smashes should not overwhelm shot mix (${smashFreqPct.toFixed(1)}%)`);
  assert.ok(Object.keys(shotDist).length >= 5, `Shot distribution should remain diverse (${Object.keys(shotDist).join(', ')})`);

  console.log('ALL 10 SHOT CHARGING & STAMINA TESTS PASSED!');
}

// Sanity check exported tier config
assert.equal(getStaminaEffects(85).tier, 'fresh');
assert.equal(getStaminaEffects(60).tier, 'normal');
assert.equal(getStaminaEffects(35).tier, 'fatigued');
assert.equal(getStaminaEffects(10).tier, 'exhausted');
assert.equal(CHARGE_ZONES.LOW_MAX, 0.35);
assert.equal(CHARGE_ZONES.OPTIMAL_MAX, 0.80);
