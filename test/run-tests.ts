import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuthStore } from '../server/authStore.ts';
import { sanitizeLoadout } from '../server/index.ts';
import { COURT } from '../shared/constants.ts';
import { COUNTRIES, renderCountryFlagSvg } from '../shared/countries.ts';
import { buildScoreboardViewModel } from '../shared/scoreboard.ts';
import { isIncomingOpponentShuttle } from '../src/engine/ShuttleRenderer.ts';
import { BadmintonMatchEngine } from '../shared/matchEngine.ts';
import { computeAIInput } from '../shared/ai.ts';
import { netHeightAtX, predictShuttleTrajectory, ShuttlePredictionCache, stepShuttlePhysics } from '../shared/physics.ts';
import { OnlineSnapshotBuffer } from '../src/engine/SnapshotInterpolator.ts';
import { ReplaySystem } from '../src/engine/ReplaySystem.ts';
import {
  awardRallyPoint,
  createInitialScoreState,
  getServiceTargetBounds,
  isPointInBounds,
} from '../shared/rules.ts';
import { canShotReachShuttleSide, computeShotPlan, getShuttleLocalCoords } from '../shared/shots.ts';
import type { CharacterLoadout, ShuttleSimState } from '../shared/types.ts';

const dummyLoadout: CharacterLoadout = {
  displayName: 'Test',
  skinTone: '#e0a984',
  hairColor: '#18181b',
  hairStyle: 'short',
  jerseyColor: '#1d4ed8',
  shortsColor: '#0f172a',
  shoeColor: '#f8fafc',
  racketId: 'aero-club',
};

// 1. Shuttlecock terminal velocity & aerodynamic drag test
{
  const s: ShuttleSimState = {
    pos: { x: 0, y: 20, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    dir: { x: 0, y: -1, z: 0 },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    timeSinceHit: 1,
    tumbleSpin: 0,
    lastHitBy: null,
    lastHitSide: null,
    lastShotType: null,
    lastHitSpeedKmh: 0,
    clippedNet: false,
  };
  for (let i = 0; i < 120; i++) {
    stepShuttlePhysics(s, 1 / 60);
  }
  const speed = Math.abs(s.vel.y);
  assert.ok(speed > 7.0 && speed < 8.0, `Expected terminal velocity ~7.5 m/s, got ${speed}`);
}

// 2. Smash rapid deceleration ("aerodynamic wall")
{
  const smash: ShuttleSimState = {
    pos: { x: 0, y: 2.5, z: -4.2 },
    vel: { x: 0, y: -6.5, z: 68 },
    dir: { x: 0, y: 0, z: 1 },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    timeSinceHit: 0,
    tumbleSpin: 0,
    lastHitBy: 'p1',
    lastHitSide: 'A',
    lastShotType: 'smash',
    lastHitSpeedKmh: 245,
    clippedNet: false,
  };
  for (let i = 0; i < 18; i++) {
    stepShuttlePhysics(smash, 1 / 60); // 0.3s
  }
  const speedAfter = Math.hypot(smash.vel.x, smash.vel.y, smash.vel.z);
  assert.ok(speedAfter < 30, `Smash should decelerate sharply below 30 m/s in 0.3s, got ${speedAfter}`);
}

// 3. Net height sag accuracy
{
  assert.equal(netHeightAtX(0), 1.524);
  assert.ok(Math.abs(netHeightAtX(3.05) - 1.55) < 1e-6);
}

// 4. BWF diagonal service box & doubles long service line
{
  const singlesRight = getServiceTargetBounds('A', 'right', '1v1');
  // A serves from right (-X) to B's right (+X)
  assert.ok(isPointInBounds({ x: 1.2, y: 0, z: 6.4 }, singlesRight), 'Singles serve can land at 6.4m');
  assert.ok(!isPointInBounds({ x: -1.2, y: 0, z: 4.0 }, singlesRight), 'Wrong diagonal half must be out');
  assert.ok(!isPointInBounds({ x: 1.2, y: 0, z: 1.8 }, singlesRight), 'Short of 1.98m must be fault');

  const doublesRight = getServiceTargetBounds('A', 'right', '2v2');
  assert.ok(!isPointInBounds({ x: 1.2, y: 0, z: 6.4 }, doublesRight), 'Doubles serve beyond 5.94m must be out');
  assert.ok(isPointInBounds({ x: 2.8, y: 0, z: 4.0 }, doublesRight), 'Doubles serve can use wide alley');
}

// 5. BWF 21-point deuce-to-30 & doubles rotation rules
{
  const score = createInitialScoreState(['a1', 'a2'], ['b1', 'b2']);
  score.pointsA = 19;
  score.pointsB = 20;
  score.servingSide = 'B';
  // A wins serve back -> 20-20 deuce (game continues, A does NOT swap boxes)
  let out = awardRallyPoint(score, 'A', '2v2', ['a1', 'a2'], ['b1', 'b2']);
  assert.equal(out.gameWonBy, null);
  assert.equal(score.pointsA, 20);
  // A served? No, B had 20 and A won serve back -> no box swap for A!
  assert.equal(score.doublesRightPlayerA, 'a1');
  assert.equal(score.serviceBox, 'right');

  // Now A holds serve and scores -> A swaps box!
  out = awardRallyPoint(score, 'A', '2v2', ['a1', 'a2'], ['b1', 'b2']);
  assert.equal(score.pointsA, 21);
  assert.equal(out.gameWonBy, null, '21-20 is not a 2-point lead');
  assert.equal(score.doublesRightPlayerA, 'a2', 'Serving team swaps boxes when scoring on serve');
  assert.equal(score.serviceBox, 'left');

  // 29-29 -> 30 wins!
  score.pointsA = 29;
  score.pointsB = 29;
  out = awardRallyPoint(score, 'B', '2v2', ['a1', 'a2'], ['b1', 'b2']);
  assert.equal(out.gameWonBy, 'B', '30th point wins at 29-29');
}

// 6. Ballistic shot solver clears net & stays sane
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'a1', name: 'A1', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'B1', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const pA = engine.players[0];
  const plan = computeShotPlan(pA, { x: -0.5, y: 1.04, z: -2.8 }, 'serve_low', 1.1, 2.3, 0.5, true, '1v1', 'right');
  assert.equal(plan.resolvedType, 'serve_low');
  assert.ok(plan.velocity.z > 0 && plan.velocity.y > 0);
}

// 7. AI vs AI 1v1 scoring & 2v2 simulation stability check
{
  const singles = new BadmintonMatchEngine('1v1', [
    { id: 'a1', name: 'A1', side: 'A', slotIndex: 0, isAI: true, difficulty: 'club', loadout: dummyLoadout },
    { id: 'b1', name: 'B1', side: 'B', slotIndex: 0, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
  ]);
  for (let i = 0; i < 60 * 30; i++) {
    singles.step(1 / 60);
  }
  const sSnap = singles.getSnapshot();
  assert.ok(sSnap.score.pointsA + sSnap.score.pointsB >= 1, 'AI 1v1 should score points over 30s');

  const doubles = new BadmintonMatchEngine('2v2', [
    { id: 'a1', name: 'A1', side: 'A', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    { id: 'a2', name: 'A2', side: 'A', slotIndex: 1, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'B1', side: 'B', slotIndex: 0, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
    { id: 'b2', name: 'B2', side: 'B', slotIndex: 1, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
  ]);
  let saw2v2Shot = false;
  for (let i = 0; i < 60 * 20; i++) {
    doubles.step(1 / 60);
    if (doubles.shuttle.lastHitBy !== null) saw2v2Shot = true;
  }
  const dSnap = doubles.getSnapshot();
  assert.ok(!Number.isNaN(dSnap.shuttle.pos.x) && !Number.isNaN(dSnap.shuttle.pos.y));
  assert.ok(saw2v2Shot || dSnap.shuttle.lastHitBy !== null, 'AI 2v2 rally should execute valid shots');
}

// 8. Drop-down dive mechanic triggers burst, animState='dive', and directly nets the shuttle
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  engine.phase = 'rally';
  engine.shuttle.active = true;
  engine.shuttle.inPlay = true;
  engine.shuttle.waitingForServe = false;
  engine.shuttle.pos = { x: -1.9, y: 0.48, z: -2.2 };
  engine.shuttle.vel = { x: 0, y: -1.2, z: -0.5 };
  engine.shuttle.lastHitSide = 'B';
  engine.setPlayerInput('h1', {
    moveX: 0,
    moveZ: 0,
    aimX: 0.5,
    aimZ: 1.0,
    sprint: false,
    splitStep: false,
    lunge: false,
    dive: true,
    jump: false,
    shotRequest: null,
    shotCharge: 0,
    seq: 1,
  });
  engine.step(1 / 60);
  const p = engine.players[0];
  assert.ok(p.diveTimer > 0, 'Dive timer should activate');
  assert.ok(Math.hypot(p.vel.x, p.vel.z) > 7.5, 'Dive should launch burst velocity toward shuttle');
  // Step a few frames so dive reaches and automatically nets the shuttle
  for (let i = 0; i < 12; i++) {
    engine.step(1 / 60);
  }
  assert.equal(engine.shuttle.lastHitBy, 'h1', 'Dive should automatically hit the shuttle');
  assert.equal(engine.shuttle.lastShotType, 'net', 'Dive should directly execute a net shot');
  assert.ok(engine.shuttle.vel.z > 0, 'Dived net shot should travel forward across the net');
  assert.ok(p.fatigueTimer > 1.5, 'Diving should trigger a real post-dive fatigue duration');
  assert.ok(p.stamina <= 91, `Diving should burn stamina (cost ~10), got ${p.stamina.toFixed(1)}`);

  // Step past dive duration so player gets up off the court into post-dive fatigue
  for (let i = 0; i < 45; i++) {
    engine.setPlayerInput('h1', {
      moveX: 1,
      moveZ: 0,
      aimX: 0,
      aimZ: 4,
      sprint: true,
      splitStep: false,
      lunge: false,
      dive: true,
      jump: true,
      shotRequest: null,
      shotCharge: 0,
      seq: i + 2,
    });
    engine.step(1 / 60);
  }
  assert.equal(p.diveTimer, 0, 'Dive animation should complete after DIVE_DURATION');
  assert.ok(p.fatigueTimer > 1.0, 'Player should remain fatigued for a while after getting up');
  assert.equal(p.grounded, true, 'Heavy post-dive fatigue should prevent immediate jumping');
  const fatiguedSpd = Math.hypot(p.vel.x, p.vel.z);
  assert.ok(fatiguedSpd < 5.0, `Post-dive fatigued speed should be noticeably slowed, got ${fatiguedSpd.toFixed(2)}`);
}

// 9. Camera-pitch controlled Drop Shot: default is tight & low, too low hits net, higher clears higher
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = engine.players[0];
  const contact = { x: 0, y: 2.2, z: -4.4 };

  const traceDrop = (pitch: number) => {
    const plan = computeShotPlan(p, contact, 'drop', 0, 1.5, 0.5, false, '1v1', undefined, pitch);
    const sim: ShuttleSimState = {
      pos: { ...contact },
      vel: { ...plan.velocity },
      dir: { x: 0, y: 0, z: 1 },
      active: true,
      inPlay: true,
      waitingForServe: false,
      isServeShot: false,
      timeSinceHit: 0,
      tumbleSpin: plan.tumbleSpin,
      lastHitBy: 'h1',
      lastHitSide: 'A',
      lastShotType: 'drop',
      lastHitSpeedKmh: plan.speedKmh,
      clippedNet: false,
    };
    let hitNet = false;
    let netCrossY = 0;
    for (let i = 0; i < 180 && sim.active; i++) {
      const prevZ = sim.pos.z;
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
      if (prevZ < 0 && sim.pos.z >= 0) netCrossY = sim.pos.y;
    }
    return { hitNet, netCrossY, landZ: sim.pos.z };
  };

  const neutral = traceDrop(-0.31);
  const tooLow = traceDrop(-0.72);
  const aimedHigh = traceDrop(0.08);

  assert.equal(neutral.hitNet, false, 'Neutral pitch drop should clear the net');
  assert.ok(neutral.netCrossY < 2.15, `Neutral drop should skim low over net, got ${neutral.netCrossY.toFixed(2)}m`);
  assert.ok(neutral.landZ > 0.6 && neutral.landZ < 2.2, `Neutral drop should land in forecourt, got z=${neutral.landZ.toFixed(2)}`);
  assert.equal(tooLow.hitNet, true, 'Aiming camera too low on drop shot must hit the net');
  assert.ok(aimedHigh.netCrossY > neutral.netCrossY + 0.3, 'Aiming camera higher should produce higher net clearance');
}

// 10. Net shot reliability across close/low, mid/waist, and deeper diving net contacts
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = engine.players[0];
  const cases = [
    { label: 'very close low scoop', pos: { x: 0.4, y: 0.62, z: -0.65 } },
    { label: 'forecourt waist net', pos: { x: -0.6, y: 1.05, z: -1.15 } },
    { label: 'forecourt high tap', pos: { x: 0.2, y: 1.48, z: -1.4 } },
    { label: 'midcourt dive net', pos: { x: -1.2, y: 0.55, z: -2.6 } },
  ];
  for (const tc of cases) {
    const plan = computeShotPlan(p, tc.pos, 'net', 0.2, 0.85, 0.4, false, '1v1', undefined, -0.31);
    const sim: ShuttleSimState = {
      pos: { ...tc.pos },
      vel: { ...plan.velocity },
      dir: { x: 0, y: 0, z: 1 },
      active: true,
      inPlay: true,
      waitingForServe: false,
      isServeShot: false,
      timeSinceHit: 0,
      tumbleSpin: plan.tumbleSpin,
      lastHitBy: 'h1',
      lastHitSide: 'A',
      lastShotType: 'net',
      lastHitSpeedKmh: plan.speedKmh,
      clippedNet: false,
    };
    let hitNet = false;
    for (let i = 0; i < 180 && sim.active; i++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    assert.equal(hitNet, false, `Net shot (${tc.label}) should clear the net cleanly`);
    assert.ok(sim.pos.z > 0.2 && sim.pos.z < 2.2, `Net shot (${tc.label}) should drop tight in forecourt, got z=${sim.pos.z.toFixed(2)}`);
  }
}

// 11. Dedicated backhand stroke triggers swing_backhand & clears net reliably
{
  const engine = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const p = engine.players[0];
  const bhCases = [
    { label: 'rear backhand clear', pos: { x: 1.4, y: 1.85, z: -5.0 } },
    { label: 'midcourt backhand drive', pos: { x: 1.1, y: 1.75, z: -3.2 } },
    { label: 'forecourt low backhand lift', pos: { x: 0.9, y: 0.95, z: -1.6 } },
  ];
  for (const tc of bhCases) {
    const plan = computeShotPlan(p, tc.pos, 'backhand', -0.8, 4.5, 0.5, false, '1v1', undefined, -0.31);
    assert.equal(plan.resolvedType, 'backhand', `Backhand (${tc.label}) should resolve as backhand`);
    assert.equal(plan.swingKind, 'swing_backhand', `Backhand (${tc.label}) must trigger swing_backhand`);
    const sim: ShuttleSimState = {
      pos: { ...tc.pos },
      vel: { ...plan.velocity },
      dir: { x: 0, y: 0, z: 1 },
      active: true,
      inPlay: true,
      waitingForServe: false,
      isServeShot: false,
      timeSinceHit: 0,
      tumbleSpin: plan.tumbleSpin,
      lastHitBy: 'h1',
      lastHitSide: 'A',
      lastShotType: 'backhand',
      lastHitSpeedKmh: plan.speedKmh,
      clippedNet: false,
    };
    let hitNet = false;
    for (let i = 0; i < 200 && sim.active; i++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    assert.equal(hitNet, false, `Backhand (${tc.label}) should clear net cleanly`);
    assert.ok(sim.pos.z > 2.0, `Backhand (${tc.label}) should land deep in opponent court, got z=${sim.pos.z.toFixed(2)}`);
  }
}

// 12. Side-accurate hitting: backhand (LEFT side) MUST NOT hit a shuttle on player's RIGHT side!
{
  // Team A faces +Z (facingYaw = 0): right side is -X (localRight > 0), left side is +X (localRight < 0)
  const rightCoords = getShuttleLocalCoords({ x: 0, y: 0, z: -3 }, 0, { x: -0.75, y: 1.6, z: -2.6 });
  assert.ok(rightCoords.localRight > 0.7, 'Shuttle at -X for Side A must be on player RIGHT side');
  assert.equal(
    canShotReachShuttleSide('backhand', rightCoords.localRight, rightCoords.localFwd, 1.6),
    false,
    'Backhand MUST NOT reach a shuttle on player RIGHT side'
  );

  const leftCoords = getShuttleLocalCoords({ x: 0, y: 0, z: -3 }, 0, { x: 0.75, y: 1.6, z: -2.6 });
  assert.ok(leftCoords.localRight < -0.7, 'Shuttle at +X for Side A must be on player LEFT side');
  assert.equal(
    canShotReachShuttleSide('backhand', leftCoords.localRight, leftCoords.localFwd, 1.6),
    true,
    'Backhand MUST reach a shuttle on player LEFT side'
  );

  // Full engine integration: shuttle on RIGHT side + backhand input => WHIFF (no hit!)
  const engWhiff = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  engWhiff.phase = 'rally';
  engWhiff.players[0].pos = { x: 0, y: 0, z: -3.2 };
  engWhiff.players[0].facingYaw = 0;
  engWhiff.shuttle.active = true;
  engWhiff.shuttle.inPlay = true;
  engWhiff.shuttle.waitingForServe = false;
  engWhiff.shuttle.lastHitBy = 'b1';
  engWhiff.shuttle.lastHitSide = 'B';
  engWhiff.shuttle.pos = { x: -0.75, y: 1.55, z: -2.9 }; // RIGHT side of player A!
  engWhiff.shuttle.vel = { x: 0, y: -0.5, z: -2.0 };
  engWhiff.setPlayerInput('h1', {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: 4,
    sprint: false,
    splitStep: false,
    lunge: false,
    dive: false,
    jump: false,
    shotRequest: 'backhand',
    shotCharge: 0.5,
    lookYaw: 0,
    lookPitch: -0.25,
    seq: 1,
  });
  engWhiff.step(1 / 60);
  assert.equal(engWhiff.shuttle.lastHitBy, 'b1', 'Backhand on RIGHT-side shuttle MUST NOT register a hit');
  assert.equal(engWhiff.players[0].swingKind, 'swing_backhand', 'Wrong-side backhand should still play visual whiff swing');

  // Full engine integration: shuttle on LEFT side + backhand input => CLEAN HIT!
  const engHit = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  engHit.phase = 'rally';
  engHit.players[0].pos = { x: 0, y: 0, z: -3.2 };
  engHit.players[0].facingYaw = 0;
  engHit.shuttle.active = true;
  engHit.shuttle.inPlay = true;
  engHit.shuttle.waitingForServe = false;
  engHit.shuttle.lastHitBy = 'b1';
  engHit.shuttle.lastHitSide = 'B';
  engHit.shuttle.pos = { x: 0.75, y: 1.55, z: -2.9 }; // LEFT side of player A!
  engHit.shuttle.vel = { x: 0, y: -0.5, z: -2.0 };
  engHit.setPlayerInput('h1', {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: 4,
    sprint: false,
    splitStep: false,
    lunge: false,
    dive: false,
    jump: false,
    shotRequest: 'backhand',
    shotCharge: 0.5,
    lookYaw: 0,
    lookPitch: -0.25,
    seq: 1,
  });
  engHit.step(1 / 60);
  assert.equal(engHit.shuttle.lastHitBy, 'h1', 'Backhand on LEFT-side shuttle MUST hit cleanly');
  assert.equal(engHit.players[0].swingKind, 'swing_backhand', 'Left-side backhand must trigger swing_backhand');
}

// 13. Account AuthStore (Unique Username with Spaces, Email, Country Flags, Salted Hash)
{
  const tmpDb = path.join(os.tmpdir(), `apex-auth-test-${Date.now()}.json`);
  const store = new AuthStore(tmpDb);

  const avail1 = store.checkUsernameAvailability('Lee Chong   Wei');
  assert.equal(avail1.available, true);
  assert.equal(avail1.clean, 'Lee Chong Wei');

  const su1 = store.signUp({
    username: 'Lee Chong Wei',
    email: 'lcw@example.com',
    password: 'secret123',
    countryCode: 'MAS',
  });
  assert.equal(su1.ok, true);
  if (su1.ok) {
    assert.equal(su1.user.username, 'Lee Chong Wei');
    assert.equal(su1.user.countryCode, 'MAS');
    assert.equal(su1.user.loadout.countryCode, 'MAS');
    assert.equal(su1.user.loadout.displayName, 'Lee Chong Wei');
    const verified = store.verifyToken(su1.token);
    assert.equal(verified?.id, su1.user.id);
  }

  // Duplicate username (case-insensitive + collapsed spaces) MUST be rejected
  const dupUser = store.signUp({
    username: '  lee   chong wei ',
    email: 'other@example.com',
    password: 'secret123',
    countryCode: 'IDN',
  });
  assert.equal(dupUser.ok, false);
  if (!dupUser.ok) assert.equal(dupUser.status, 409);

  // Duplicate email MUST be rejected
  const dupEmail = store.signUp({
    username: 'Taufik Hidayat',
    email: 'LCW@example.com',
    password: 'secret123',
    countryCode: 'IDN',
  });
  assert.equal(dupEmail.ok, false);
  if (!dupEmail.ok) assert.equal(dupEmail.status, 409);

  // Sign in by username with spaces OR email
  const siByName = store.signIn({ identifier: 'lee chong wei', password: 'secret123' });
  assert.equal(siByName.ok, true);
  const siByEmail = store.signIn({ identifier: 'lcw@example.com', password: 'secret123' });
  assert.equal(siByEmail.ok, true);
  const siBadPw = store.signIn({ identifier: 'lcw@example.com', password: 'wrong' });
  assert.equal(siBadPw.ok, false);

  assert.ok(COUNTRIES.length >= 30, 'Expected full international country catalog');
  assert.ok(renderCountryFlagSvg('MAS').includes('<svg'), 'Expected SVG flag output');

  try {
    fs.unlinkSync(tmpDb);
  } catch {
    // ignore cleanup issues
  }
}

// 14. Opponent-only Shuttlecock Trail rule
{
  const flyingShuttle = {
    active: true,
    inPlay: true,
    lastHitSide: 'B' as const,
    vel: { x: 0, y: 2, z: -18 },
  };
  assert.equal(
    isIncomingOpponentShuttle(flyingShuttle, 'A'),
    true,
    'Opponent shot flying toward Team A should show shuttle trail'
  );
  assert.equal(
    isIncomingOpponentShuttle(flyingShuttle, 'B'),
    false,
    'Player on Team B should NOT see trail on their own shot'
  );
  assert.equal(
    isIncomingOpponentShuttle({ ...flyingShuttle, lastHitSide: 'A' }, 'A'),
    false,
    'Player on Team A should NOT see trail on their own shot'
  );
  assert.equal(
    isIncomingOpponentShuttle({ ...flyingShuttle, vel: { x: 0, y: 1, z: -6.5 } }, 'A'),
    true,
    'Slow incoming opponent drop/clear should still show subtle trail'
  );
  assert.equal(
    isIncomingOpponentShuttle(flyingShuttle, null),
    false,
    'Menu preview (viewerSide=null) should not show trail'
  );
}

// 15. National & World Tour AI Back-Court Accuracy (No frequent back-court overshoots on clears/drives/smashes)
{
  const mkAI = (id: string, side: 'A' | 'B', diff: 'national' | 'world_tour') => ({
    id,
    name: id,
    side,
    slotIndex: 0,
    isAI: true,
    difficulty: diff,
    loadout: {
      ...dummyLoadout,
      displayName: id,
    },
  });
  for (const diff of ['national', 'world_tour'] as const) {
    const eng = new BadmintonMatchEngine('1v1', [
      mkAI('a1', 'A', 'world_tour'),
      mkAI('b1', 'B', diff),
    ]);
    let prevEvId = -1;
    let backOuts = 0;
    let hitsB = 0;
    let lastHitStep = -1;
    for (let s = 0; s < 60 * 120; s++) {
      for (const p of eng.players) {
        eng.setPlayerInput(
          p.id,
          computeAIInput(p, eng.players, eng.shuttle, eng.phase, eng.score, '1v1', s / 60)
        );
      }
      eng.step(1 / 60);
      if (eng.shuttle.lastHitSide === 'B' && eng.shuttle.timeSinceHit < 0.02 && s !== lastHitStep) {
        hitsB++;
        lastHitStep = s;
      }
      if (eng.lastEvent && eng.lastEvent.id !== prevEvId) {
        prevEvId = eng.lastEvent.id;
        if (
          eng.lastEvent.type === 'out' &&
          eng.shuttle.lastHitSide === 'B' &&
          Math.abs(eng.shuttle.pos.z) > 6.7
        ) {
          backOuts++;
        }
      }
      if (eng.phase === 'match_over') break;
    }
    assert.ok(hitsB >= 40, `Expected active AI hits in ${diff}, got ${hitsB}`);
    assert.ok(
      backOuts <= 1,
      `Expected <=1 back-court out in 120s for ${diff} AI, got ${backOuts} out of ${hitsB} hits`
    );
  }
}

// 16. Stricter non-net strike reach & overhead height vs forgiving net play
{
  const mkHitEngine = (shuttlePos: { x: number; y: number; z: number }, shot: any, grounded = true, playerY = 0) => {
    const eng = new BadmintonMatchEngine('1v1', [
      { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
      { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    ]);
    eng.phase = 'rally';
    eng.players[0].pos = { x: 0, y: playerY, z: -2.0 };
    eng.players[0].facingYaw = 0;
    eng.players[0].grounded = grounded;
    eng.shuttle.active = true;
    eng.shuttle.inPlay = true;
    eng.shuttle.waitingForServe = false;
    eng.shuttle.lastHitBy = 'b1';
    eng.shuttle.lastHitSide = 'B';
    eng.shuttle.pos = { ...shuttlePos };
    eng.shuttle.vel = { x: 0, y: -0.2, z: -0.5 };
    eng.setPlayerInput('h1', {
      moveX: 0, moveZ: 0, aimX: 0, aimZ: 4, sprint: false, splitStep: false, lunge: false,
      dive: false, jump: false, shotRequest: shot, shotCharge: 0.6, lookYaw: 0, lookPitch: -0.3, seq: 1,
    });
    eng.step(1 / 60);
    return eng.shuttle.lastHitBy === 'h1';
  };

  // At 1.42m horizontal distance: non-net shots (smash/drive/clear/drop/backhand) miss, while netting still connects!
  for (const s of ['smash', 'drive', 'clear', 'drop'] as const) {
    assert.equal(mkHitEngine({ x: -1.42, y: 1.85, z: -2.0 }, s), false, `${s} at 1.42m should miss (less forgiving)`);
  }
  assert.equal(mkHitEngine({ x: 1.42, y: 1.75, z: -2.0 }, 'backhand'), false, 'backhand at 1.42m should miss');
  assert.equal(mkHitEngine({ x: -1.42, y: 1.45, z: -1.35 }, 'net'), true, 'netting at 1.42m should remain forgiving');

  // High balls from above (> 2.74m): flat-footed standing smash/clear misses, jumping reaches cleanly!
  assert.equal(mkHitEngine({ x: -0.15, y: 2.95, z: -1.8 }, 'smash', true, 0), false, 'standing smash on 2.95m overhead ball should miss');
  assert.equal(mkHitEngine({ x: -0.15, y: 2.95, z: -1.8 }, 'smash', false, 0.55), true, 'jump smash on 2.95m overhead ball should connect');
}

// 17. Near-net steep smash kill on high bad return stays steep, fast, and IN bounds
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const h = eng.players[0];
  for (const [cz, cy, chg] of [
    [-0.75, 2.22, 0.72],
    [-1.15, 2.15, 0.92],
    [-1.65, 2.30, 0.76],
  ]) {
    const contact = { x: -0.2, y: cy, z: cz };
    const plan = computeShotPlan(h, contact, 'smash', 0.3, 5.5, chg, false, '1v1');
    assert.ok(plan.speedKmh >= 135, `Near-net smash should stay fast (>=135 km/h), got ${plan.speedKmh} km/h`);
    assert.ok(plan.velocity.y < -8.0, `Near-net smash must angle steeply downward (vy=${plan.velocity.y.toFixed(2)})`);
    const sim: ShuttleSimState = {
      pos: { ...contact }, vel: { ...plan.velocity }, dir: { ...plan.velocity },
      active: true, inPlay: true, waitingForServe: false, isServeShot: false,
      timeSinceHit: 0, tumbleSpin: 0, lastHitBy: 'h1', lastHitSide: 'A',
      lastShotType: 'smash', lastHitSpeedKmh: plan.speedKmh, clippedNet: false,
    };
    let hitNet = false;
    for (let f = 0; f < 180 && sim.active; f++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    assert.equal(hitNet, false, `Near-net kill (${cz}, ${cy}) must clear the net`);
    assert.ok(sim.pos.z > 1.0 && sim.pos.z <= 5.8, `Near-net steep smash must land IN near/mid court (z=${sim.pos.z.toFixed(2)})`);
  }
}

// 18. Full-power drives/lobs/forehands/backhands from back court stay IN bounds; from mid/front court go OUT
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const h = eng.players[0];
  const traceShot = (contact: { x: number; y: number; z: number }, shot: 'drive' | 'clear' | 'lift' | 'forehand' | 'backhand') => {
    const plan = computeShotPlan(h, contact, shot, 0, 6.2, 1.0, false, '1v1');
    const sim: ShuttleSimState = {
      pos: { ...contact }, vel: { ...plan.velocity }, dir: { ...plan.velocity },
      active: true, inPlay: true, waitingForServe: false, isServeShot: false,
      timeSinceHit: 0, tumbleSpin: plan.tumbleSpin, lastHitBy: 'h1', lastHitSide: 'A',
      lastShotType: shot, lastHitSpeedKmh: plan.speedKmh, clippedNet: false,
    };
    let hitNet = false;
    for (let f = 0; f < 220 && sim.active; f++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    return { landZ: sim.pos.z, hitNet };
  };

  for (const shot of ['drive', 'clear', 'lift', 'forehand', 'backhand'] as const) {
    const rear = traceShot({ x: -0.2, y: 1.85, z: -5.4 }, shot);
    assert.equal(rear.hitNet, false, `Rear-court full-power ${shot} should clear net`);
    assert.ok(rear.landZ <= 6.70 && rear.landZ >= 4.2, `Rear-court full-power ${shot} must stay IN bounds (z=${rear.landZ.toFixed(2)})`);

    const mid = traceShot({ x: -0.2, y: 1.85, z: -3.2 }, shot);
    assert.ok(mid.landZ > 6.70, `Mid-court full-power ${shot} should sail OUT (z=${mid.landZ.toFixed(2)})`);

    const front = traceShot({ x: -0.2, y: 1.75, z: -1.6 }, shot);
    assert.ok(front.landZ > 6.70, `Front-court full-power ${shot} should sail OUT (z=${front.landZ.toFixed(2)})`);
  }
}

// 19. Mid/back-court dive still dives & makes contact, but ball falls short on hitter's own side (does not reach net)
{
  for (const [label, pz, sz] of [
    ['mid-court', -3.6, -3.5],
    ['back-court', -5.2, -5.0],
  ] as const) {
    const eng = new BadmintonMatchEngine('1v1', [
      { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
      { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    ]);
    eng.phase = 'rally';
    eng.players[0].pos = { x: 0, y: 0, z: pz };
    eng.shuttle.active = true;
    eng.shuttle.inPlay = true;
    eng.shuttle.waitingForServe = false;
    eng.shuttle.lastHitSide = 'B';
    eng.shuttle.lastHitBy = 'b1';
    eng.shuttle.pos = { x: -0.6, y: 0.55, z: sz };
    eng.shuttle.vel = { x: 0, y: -0.6, z: -0.4 };
    eng.setPlayerInput('h1', {
      moveX: 0, moveZ: 0, aimX: 0, aimZ: 1.5, sprint: false, splitStep: false, lunge: false,
      dive: true, jump: false, shotRequest: null, shotCharge: 0, seq: 1,
    });
    for (let i = 0; i < 12; i++) eng.step(1 / 60);
    assert.ok(eng.players[0].diveTimer > 0, `${label} dive should still activate`);
    assert.equal(eng.shuttle.lastHitBy, 'h1', `${label} dive should still reach & tap the shuttle`);

    let maxZReached = eng.shuttle.pos.z;
    for (let i = 0; i < 90 && eng.shuttle.active; i++) {
      eng.step(1 / 60);
      maxZReached = Math.max(maxZReached, eng.shuttle.pos.z);
    }
    assert.ok(maxZReached < -0.1, `${label} dive scoop must NOT reach the net or opponent (maxZ=${maxZReached.toFixed(2)})`);
  }
}

// 20. Smashing while looking very low down drives the shuttle into the net
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const h = eng.players[0];
  const traceSmashWithPitch = (contact: { x: number; y: number; z: number }, pitch: number) => {
    const plan = computeShotPlan(h, contact, 'smash', 0, 3.8, 0.72, false, '1v1', undefined, pitch);
    const sim: ShuttleSimState = {
      pos: { ...contact }, vel: { ...plan.velocity }, dir: { ...plan.velocity },
      active: true, inPlay: true, waitingForServe: false, isServeShot: false,
      timeSinceHit: 0, tumbleSpin: 0, lastHitBy: 'h1', lastHitSide: 'A',
      lastShotType: 'smash', lastHitSpeedKmh: plan.speedKmh, clippedNet: false,
    };
    let hitNet = false;
    for (let f = 0; f < 180 && sim.active; f++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    return { hitNet, landZ: sim.pos.z };
  };

  for (const contact of [
    { x: 0, y: 2.45, z: -3.6 },
    { x: -0.2, y: 2.25, z: -1.3 },
  ]) {
    const normalRes = traceSmashWithPitch(contact, -0.35);
    assert.equal(normalRes.hitNet, false, `Normal downward pitch smash at z=${contact.z} should clear net`);

    const tooLowRes = traceSmashWithPitch(contact, -0.70);
    assert.equal(tooLowRes.hitNet, true, `Very low camera pitch smash (-0.70) at z=${contact.z} must hit the net`);
  }
}

// 21. Official BWF-style Broadcast Scoreboard view-model covers score updates, service changes,
// game completion, new game initialization, match point, match victory, and singles vs doubles layouts
{
  const s = createInitialScoreState(['a1'], ['b1']);
  const vmStart = buildScoreboardViewModel({
    format: '1v1',
    phase: 'pre_serve',
    score: s,
    teamANames: ['PLAYER 1'],
    teamBNames: ['V. AXELSEN AI'],
  });
  assert.equal(vmStart.categoryLabel, "Men's Singles");
  assert.equal(vmStart.gameLabel, 'Game 1');
  assert.equal(vmStart.badgeText, 'SERVE');
  assert.equal(vmStart.servingSide, 'A');
  assert.equal(vmStart.previousGames.length, 0);

  // Point updates & service switch to B
  awardRallyPoint(s, 'B', '1v1', ['a1'], ['b1']);
  const vmServeSwitch = buildScoreboardViewModel({
    format: '1v1',
    phase: 'rally',
    score: s,
    teamANames: ['PLAYER 1'],
    teamBNames: ['V. AXELSEN AI'],
  });
  assert.equal(vmServeSwitch.pointsB, 1);
  assert.equal(vmServeSwitch.servingSide, 'B');
  assert.equal(vmServeSwitch.badgeText, 'LIVE');

  // Game Point at 20-10 in Game 1
  for (let i = 0; i < 20; i++) awardRallyPoint(s, 'A', '1v1', ['a1'], ['b1']);
  const vmGamePt = buildScoreboardViewModel({
    format: '1v1',
    phase: 'pre_serve',
    score: s,
    teamANames: ['PLAYER 1'],
    teamBNames: ['V. AXELSEN AI'],
  });
  assert.equal(vmGamePt.pointsA, 20);
  assert.equal(vmGamePt.badgeText, 'GAME PT');

  // Game 1 completes -> new Game 2 initialized with Game 1 history
  awardRallyPoint(s, 'A', '1v1', ['a1'], ['b1']);
  const vmGame2Init = buildScoreboardViewModel({
    format: '1v1',
    phase: 'interval',
    score: s,
    teamANames: ['PLAYER 1'],
    teamBNames: ['V. AXELSEN AI'],
  });
  assert.equal(vmGame2Init.gameLabel, 'Game 2');
  assert.equal(vmGame2Init.gamesA, 1);
  assert.equal(vmGame2Init.pointsA, 0);
  assert.equal(vmGame2Init.pointsB, 0);
  assert.equal(vmGame2Init.previousGames.length, 1);
  assert.deepEqual(vmGame2Init.previousGames[0], { gameNumber: 1, a: 21, b: 1, winner: 'A' });
  assert.equal(vmGame2Init.badgeText, 'INTERVAL');

  // Doubles layout + Match Point (gamesA === 1, pointsA === 20)
  for (let i = 0; i < 20; i++) awardRallyPoint(s, 'A', '2v2', ['a1', 'a2'], ['b1', 'b2']);
  const vmDoublesMP = buildScoreboardViewModel({
    format: '2v2',
    phase: 'pre_serve',
    score: s,
    teamANames: ['NICHOLAS', 'K. LEE'],
    teamBNames: ['AXELSEN AI', 'ANTSON AI'],
  });
  assert.equal(vmDoublesMP.isDoubles, true);
  assert.equal(vmDoublesMP.categoryLabel, 'Doubles');
  assert.equal(vmDoublesMP.teamAName, 'NICHOLAS / K. LEE');
  assert.equal(vmDoublesMP.badgeText, 'MATCH PT');

  // Match Victory keeps prior game (1) in previousGames while showing Game 2's 21 in live points block
  awardRallyPoint(s, 'A', '2v2', ['a1', 'a2'], ['b1', 'b2']);
  const vmFinal = buildScoreboardViewModel({
    format: '2v2',
    phase: 'match_over',
    score: s,
    teamANames: ['NICHOLAS', 'K. LEE'],
    teamBNames: ['AXELSEN AI', 'ANTSON AI'],
  });
  assert.equal(vmFinal.gamesA, 2);
  assert.equal(vmFinal.pointsA, 21);
  assert.equal(vmFinal.previousGames.length, 1);
  assert.equal(vmFinal.badgeText, 'FINAL');
}

// 22. Defensive Lunge works in mid-court & back-court, does NOT auto-hit, and extends manual drive/lob reach
{
  // A. Back-court lunge from standstill launches toward shuttle, sets animState='lunge', does NOT auto-hit
  for (const [label, pz, sz] of [
    ['mid-court', -3.6, -3.5],
    ['back-court', -5.4, -5.3],
  ] as const) {
    const engNoAuto = new BadmintonMatchEngine('1v1', [
      { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
      { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
    ]);
    engNoAuto.phase = 'rally';
    engNoAuto.players[0].pos = { x: 0, y: 0, z: pz };
    engNoAuto.shuttle.active = true;
    engNoAuto.shuttle.inPlay = true;
    engNoAuto.shuttle.waitingForServe = false;
    engNoAuto.shuttle.lastHitSide = 'B';
    engNoAuto.shuttle.lastHitBy = 'b1';
    engNoAuto.shuttle.pos = { x: 1.55, y: 0.65, z: sz };
    engNoAuto.shuttle.vel = { x: 0, y: -0.25, z: -0.2 };
    engNoAuto.setPlayerInput('h1', {
      moveX: 0, moveZ: 0, aimX: 0, aimZ: 4.5, sprint: false, splitStep: false, lunge: true,
      dive: false, jump: false, shotRequest: null, shotCharge: 0, seq: 1,
    });
    for (let i = 0; i < 12; i++) engNoAuto.step(1 / 60);
    assert.ok(engNoAuto.players[0].lungeTimer > 0, `${label} lunge should activate`);
    assert.equal(engNoAuto.players[0].animState, 'lunge', `${label} lunge should play lunge animation`);
    assert.equal(engNoAuto.shuttle.lastHitBy, 'b1', `${label} lunge must NOT automatically hit the shuttle`);

    // B. Manual Drive or Lob during lunge reaches a wide 1.62m ball that standing drive misses!
    const mkManualAttempt = (useLunge: boolean, shot: 'drive' | 'clear') => {
      const e = new BadmintonMatchEngine('1v1', [
        { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
        { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
      ]);
      e.phase = 'rally';
      e.players[0].pos = { x: 0, y: 0, z: pz };
      e.players[0].lungeTimer = useLunge ? 0.35 : 0;
      e.shuttle.active = true;
      e.shuttle.inPlay = true;
      e.shuttle.waitingForServe = false;
      e.shuttle.lastHitSide = 'B';
      e.shuttle.lastHitBy = 'b1';
      e.shuttle.pos = { x: 1.62, y: 0.95, z: sz };
      e.shuttle.vel = { x: 0, y: -0.2, z: -0.2 };
      e.setPlayerInput('h1', {
        moveX: 0, moveZ: 0, aimX: 0, aimZ: 5.0, sprint: false, splitStep: false, lunge: false,
        dive: false, jump: false, shotRequest: shot, shotCharge: 0.6, lookPitch: -0.25, seq: 1,
      });
      e.step(1 / 60);
      return e.shuttle.lastHitBy === 'h1';
    };

    assert.equal(mkManualAttempt(false, 'drive'), false, `${label} standing drive at 1.62m should miss`);
    assert.equal(mkManualAttempt(true, 'drive'), true, `${label} lunge + manual drive at 1.62m should connect`);
    assert.equal(mkManualAttempt(true, 'clear'), true, `${label} lunge + manual lob/clear at 1.62m should connect`);
  }
}

// 23. Online Multiplayer hardening: sticky one-shot input latching & server loadout sanitization
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  eng.shuttle.active = true;
  eng.shuttle.inPlay = true;
  eng.shuttle.waitingForServe = false;
  eng.shuttle.lastHitSide = 'B';
  eng.shuttle.pos = { x: 0.2, y: 1.4, z: -3.2 };
  eng.players[0].pos = { x: 0, y: 0, z: -3.4 };

  // Packet 1 fires lunge + shotRequest; Packet 2 (trailing movement before server tick) sends false/null
  eng.setPlayerInput('h1', {
    moveX: 0, moveZ: 1, aimX: 0, aimZ: 4, sprint: false, splitStep: false, lunge: true,
    dive: false, jump: false, shotRequest: 'drive', shotCharge: 0.5, seq: 10,
  });
  eng.setPlayerInput('h1', {
    moveX: 0.4, moveZ: 1, aimX: 0, aimZ: 4, sprint: false, splitStep: false, lunge: false,
    dive: false, jump: false, shotRequest: null, shotCharge: 0, seq: 11,
  });
  eng.step(1 / 60);
  assert.ok(eng.players[0].lungeTimer > 0, 'Sticky input latch must preserve lunge across trailing movement packet');
  assert.equal(eng.shuttle.lastHitBy, 'h1', 'Sticky input latch must preserve shotRequest across trailing packet');

  // Server sanitizeLoadout strips modelUrl & normalizes invalid fields (while keeping valid kit & shoe IDs)
  const clean = sanitizeLoadout({
    displayName: '   Pro   Player  ',
    countryCode: 'IDN',
    hairStyle: 'swept',
    outfitId: 'alpine-white',
    shoeId: 'aero-emerald',
    racketId: 'voltric-pro',
    jerseyColor: '#123456',
    modelUrl: 'javascript:alert(1)',
  });
  assert.equal(clean.displayName, 'Pro Player');
  assert.equal(clean.countryCode, 'IDN');
  assert.equal(clean.hairStyle, 'swept');
  assert.equal(clean.outfitId, 'alpine-white');
  assert.equal(clean.shoeId, 'aero-emerald');
  assert.equal(clean.racketId, 'voltric-pro');
  assert.equal((clean as CharacterLoadout).modelUrl, undefined, 'Custom modelUrl must be stripped server-side');

  const dirtyIds = sanitizeLoadout({
    outfitId: 'invalid-kit',
    shoeId: 'invalid-shoe',
  });
  assert.equal(dirtyIds.outfitId, undefined, 'Invalid outfitId must be stripped server-side');
  assert.equal(dirtyIds.shoeId, undefined, 'Invalid shoeId must be stripped server-side');
}

// 24. Opponent AI never hits a double or double-swings on the same ball (including 2v2 doubles & net play)
{
  for (const format of ['1v1', '2v2'] as const) {
    const slots =
      format === '1v1'
        ? [
            { id: 'a1', name: 'Bot A', side: 'A' as const, slotIndex: 0, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
            { id: 'b1', name: 'Bot B', side: 'B' as const, slotIndex: 0, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
          ]
        : [
            { id: 'a1', name: 'Bot A1', side: 'A' as const, slotIndex: 0, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
            { id: 'a2', name: 'Bot A2', side: 'A' as const, slotIndex: 1, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
            { id: 'b1', name: 'Bot B1', side: 'B' as const, slotIndex: 0, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
            { id: 'b2', name: 'Bot B2', side: 'B' as const, slotIndex: 1, isAI: true, difficulty: 'world_tour' as const, loadout: dummyLoadout },
          ];
    const eng = new BadmintonMatchEngine(format, slots);
    let prevHitId = -1;
    let prevHitSide: 'A' | 'B' | null = null;
    for (let f = 0; f < 1800; f++) {
      eng.step(1 / 60);
      if (eng.phase === 'pre_serve' || eng.phase === 'point_over' || eng.phase === 'interval') {
        prevHitSide = null;
      }
      if (eng.lastEvent && eng.lastEvent.id !== prevHitId && eng.lastEvent.type === 'hit') {
        prevHitId = eng.lastEvent.id;
        const side = eng.lastEvent.side ?? null;
        if (prevHitSide !== null && side !== null) {
          assert.notEqual(side, prevHitSide, `${format} AI must never hit twice in a row on the same rally (side ${side})`);
        }
        prevHitSide = side;
      }
    }
  }
}

// 25. Online forfeitMatch awards immediate match defeat to forfeiting player's team
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'p1', name: 'Player 1', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'p2', name: 'Player 2', side: 'B', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const ok = eng.forfeitMatch('p1');
  assert.equal(ok, true, 'forfeitMatch should succeed for active player');
  assert.equal(eng.phase, 'match_over', 'forfeitMatch should end match immediately');
  assert.equal(eng.score.gamesB, 2, 'Opposing side B should win 2 games on A forfeit');
  assert.equal(eng.lastEvent?.type, 'match_won', 'forfeitMatch should emit match_won event');
  assert.equal(eng.lastEvent?.side, 'B', 'match_won event should credit opposing side B');
  assert.equal(eng.forfeitMatch('p2'), false, 'forfeitMatch should ignore already-finished match');
}

// 26. ShuttlePredictionCache matches exact uncached prediction across flight ticks
{
  const cache = new ShuttlePredictionCache();
  const s: ShuttleSimState = {
    pos: { x: 0.3, y: 2.2, z: -2.6 },
    vel: { x: 1.2, y: 4.1, z: 14.5 },
    dir: { x: 0, y: 0.3, z: 1 },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    timeSinceHit: 0.02,
    tumbleSpin: 0,
    lastHitBy: 'p1',
    lastHitSide: 'A',
    lastShotType: 'clear',
    lastHitSpeedKmh: 165,
    clippedNet: false,
  };
  const p0 = predictShuttleTrajectory(s, 0.2, 2.5);
  const c0 = cache.predict(s, 0.2, 2.5);
  assert.ok(Math.abs(p0.landingPos.z - c0.landingPos.z) < 1e-4, 'Initial cached landingPos matches uncached');
  stepShuttlePhysics(s, 1 / 60);
  const c1 = cache.predict(s, 0.2, 2.5);
  assert.equal(c1.landingPos.z, c0.landingPos.z, 'Mid-flight cached landingPos remains consistent');
}

// 27. OnlineSnapshotBuffer interpolates smoothly between 30Hz snapshots and extrapolates past late packets
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'p1', name: 'P1', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'p2', name: 'P2', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  eng.shuttle.active = true;
  eng.shuttle.waitingForServe = false;
  eng.shuttle.pos = { x: 0, y: 2.0, z: -2.0 };
  eng.shuttle.vel = { x: 0, y: 1.0, z: 18.0 };
  eng.players[0].pos = { x: 0, y: 0, z: -3.0 };

  const buf = new OnlineSnapshotBuffer();
  const snap1 = eng.getSnapshot();
  snap1.serverTimeMs = 1000;
  buf.push(snap1, 1020);

  eng.setPlayerInput('p1', {
    moveX: 1, moveZ: 0, aimX: 0, aimZ: 4,
    sprint: false, splitStep: false, lunge: false, dive: false, jump: false,
    shotRequest: null, shotCharge: 0.5, seq: 1,
  });
  eng.step(1 / 60);
  eng.step(1 / 60);
  const snap2 = eng.getSnapshot();
  snap2.serverTimeMs = 1033;
  buf.push(snap2, 1053);

  // Sample midpoint between s1 (1000) and s2 (1033) at client time 1076 (renderServer = 1076 - 20 - 40 = 1016)
  const mid = buf.sample(1076)!;
  assert.ok(mid.shuttle.pos.z > snap1.shuttle.pos.z && mid.shuttle.pos.z < snap2.shuttle.pos.z,
    'Interpolated shuttle position must advance smoothly between 30Hz snapshots');
  assert.ok(mid.players[0].pos.x > snap1.players[0].pos.x && mid.players[0].pos.x < snap2.players[0].pos.x,
    'Interpolated player position must advance smoothly between 30Hz snapshots');
}

// 28. OnlineSnapshotBuffer stays strictly monotonic under simulated cloud CPU + network jitter
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'p1', name: 'P1', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'p2', name: 'P2', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  eng.phase = 'rally';
  eng.shuttle.active = true;
  eng.shuttle.waitingForServe = false;
  eng.shuttle.pos = { x: 0, y: 2.0, z: -2.0 };
  eng.shuttle.vel = { x: 0.4, y: 0.8, z: 16.0 };

  const buf = new OnlineSnapshotBuffer();
  const baseRecv = 5000;
  let prevSampleTime = -1;
  // Deterministic jitter pattern simulating Render 0.5 CPU stalls & Wi-Fi packet bursts (0..38ms)
  const jitters = [5, 28, 34, 2, 12, 38, 4, 15, 29, 3, 21, 35];
  for (let tick = 0; tick < 36; tick++) {
    eng.step(1 / 60);
    const s = eng.getSnapshot();
    const jitter = jitters[tick % jitters.length];
    s.serverTimeMs = baseRecv + tick * 16.67 + jitter;
    buf.push(s, baseRecv + tick * 16.67 + 90 + jitter);
    if (tick >= 2) {
      const sampled = buf.sample(baseRecv + tick * 16.67 + 90)!;
      assert.ok(
        sampled.time >= prevSampleTime,
        `Playhead moved backward under jitter: prev=${prevSampleTime}, cur=${sampled.time}`
      );
      prevSampleTime = sampled.time;
    }
  }
}

// 29. Synchronized Pre-Contact Windup + 60Hz Replay Pre-Contact Alignment
{
  const eng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const replay = new ReplaySystem();

  // Step past pre_serve delay before serving cleanly while recording every 60Hz frame
  for (let i = 0; i < 25; i++) {
    eng.step(1 / 60);
    replay.record(eng.getSnapshot());
  }
  eng.setPlayerInput('h1', {
    moveX: 0, moveZ: 0, aimX: 0, aimZ: 4.5, sprint: false, splitStep: false, lunge: false,
    dive: false, jump: false, shotRequest: 'serve_low', shotCharge: 0.4, seq: 1,
  });

  // Pre-arrival backswing test: shuttle at 1.9m ahead of player (outside 1.26m reach, inside +1.05m windup)
  const preEng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  preEng.phase = 'rally';
  preEng.players[0].pos = { x: 0, y: 0, z: -3.2 };
  preEng.shuttle.active = true;
  preEng.shuttle.inPlay = true;
  preEng.shuttle.waitingForServe = false;
  preEng.shuttle.lastHitSide = 'B';
  preEng.shuttle.lastHitBy = 'b1';
  preEng.shuttle.pos = { x: 0.1, y: 1.5, z: -1.4 }; // 1.8m ahead -> pre-wind zone
  preEng.shuttle.vel = { x: 0, y: -0.4, z: -14.0 };
  preEng.setPlayerInput('h1', {
    moveX: 0, moveZ: 0, aimX: 0, aimZ: 4.5, sprint: false, splitStep: false, lunge: false,
    dive: false, jump: false, shotRequest: 'clear', shotCharge: 0.55, seq: 2,
  });
  preEng.step(1 / 60);
  assert.ok(preEng.players[0].swingTimer > 0, 'Pre-arrival windup must begin before shuttle arrives at reach');
  assert.equal(preEng.shuttle.lastHitBy, 'b1', 'Shuttle must NOT launch before arriving inside reach');

  // Step 4 more frames (~66ms) until shuttle crosses into strike reach cleanly
  for (let i = 0; i < 6; i++) preEng.step(1 / 60);
  assert.equal(preEng.shuttle.lastHitBy, 'h1', 'Buffered shot must connect cleanly after pre-windup when shuttle arrives');

  // Record 60Hz rally + verify ReplaySystem pre-contact windup alignment & smooth 0.25x interpolation
  let hitCaptured = false;
  for (let i = 0; i < 320; i++) {
    eng.step(1 / 60);
    const snap = eng.getSnapshot();
    replay.record(snap);
    if (snap.lastEvent?.type === 'hit') hitCaptured = true;
    if (replay.hasClip()) break;
  }
  if (!replay.hasClip()) {
    // Drive shuttle cleanly out of play to conclude rally for clip lock
    eng.shuttle.pos = { x: 0, y: 0.02, z: 3.5 };
    eng.shuttle.vel = { x: 0, y: -5, z: 0 };
    for (let i = 0; i < 10 && !replay.hasClip(); i++) {
      eng.step(1 / 60);
      replay.record(eng.getSnapshot());
    }
  }
  assert.ok(hitCaptured && replay.hasClip(), 'ReplaySystem should capture hit and lock clip');
  assert.equal(replay.start(), true);
  replay.speed = 0.25;
  const s1 = replay.step(1 / 60);
  const s2 = replay.step(1 / 60);
  assert.ok(s1 && s2 && s2.time >= s1.time, 'Interpolated 0.25x slow-mo replay step should advance monotonically');
}

// 30. Pro BWF Jump Smash: peak airborne contact rewards sharper & faster kill; late/low mistiming hits net or goes OUT
{
  const testEng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'national', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot', side: 'B', slotIndex: 0, isAI: true, difficulty: 'national', loadout: dummyLoadout },
  ]);
  const traceSmashFlight = (
    pState: { grounded: boolean; posY: number; velY: number; z: number },
    contact: { x: number; y: number; z: number },
    pitch = -0.34
  ) => {
    const h = testEng.players[0];
    h.pos = { x: 0, y: pState.posY, z: pState.z };
    h.grounded = pState.grounded;
    h.vel.y = pState.velY;
    const plan = computeShotPlan(h, contact, 'smash', 0, 4.2, 0.72, false, '1v1', undefined, pitch);
    const sim: ShuttleSimState = {
      pos: { ...contact },
      vel: { ...plan.velocity },
      dir: { x: 0, y: -0.2, z: 1 },
      active: true,
      inPlay: true,
      waitingForServe: false,
      isServeShot: false,
      timeSinceHit: 0,
      tumbleSpin: 0,
      lastHitBy: 'h1',
      lastHitSide: 'A',
      lastShotType: 'smash',
      lastHitSpeedKmh: plan.speedKmh,
      clippedNet: false,
      netFaulted: false,
    };
    let hitNet = false;
    for (let i = 0; i < 180 && sim.active; i++) {
      const out = stepShuttlePhysics(sim, 1 / 60);
      if (out.hitNetSolid) hitNet = true;
    }
    return { speedKmh: plan.speedKmh, hitNet, landZ: sim.pos.z };
  };

  // Optimal peak jump smash vs standing smash from z = -4.2m
  const standRes = traceSmashFlight({ grounded: true, posY: 0, velY: 0, z: -4.2 }, { x: 0, y: 2.30, z: -3.9 });
  const jumpRes = traceSmashFlight({ grounded: false, posY: 0.56, velY: 0.2, z: -4.2 }, { x: 0, y: 2.58, z: -3.9 });
  assert.equal(standRes.hitNet, false, 'Well-timed standing smash should clear net');
  assert.equal(jumpRes.hitNet, false, 'Well-timed peak jump smash should clear net');
  assert.ok(jumpRes.speedKmh > standRes.speedKmh, `Peak jump smash (${jumpRes.speedKmh}) must be faster than standing (${standRes.speedKmh})`);
  assert.ok(
    jumpRes.landZ < standRes.landZ && jumpRes.landZ > 1.8 && jumpRes.landZ <= 5.8,
    `Peak jump smash must land sharper/shorter in-court (${jumpRes.landZ.toFixed(2)}m) than standing (${standRes.landZ.toFixed(2)}m)`
  );

  // Late / low jump smash (jumped late or descending fast into low ball) MUST hit net or sail OUT (no magic rescue!)
  const lateLowNet = traceSmashFlight({ grounded: false, posY: 0.20, velY: -3.85, z: -4.0 }, { x: 0, y: 1.72, z: -3.8 });
  assert.equal(lateLowNet.hitNet, true, `Late/low jump smash at y=1.72 must drive into net (landZ=${lateLowNet.landZ.toFixed(2)})`);

  const lateDropOut = traceSmashFlight({ grounded: false, posY: 0.22, velY: -2.6, z: -4.2 }, { x: 0, y: 1.90, z: -3.9 }, -0.20);
  assert.ok(
    lateDropOut.hitNet || lateDropOut.landZ > COURT.HALF_LENGTH,
    `Late falling jump smash at y=1.90 must hit net or fly OUT past baseline (hitNet=${lateDropOut.hitNet}, landZ=${lateDropOut.landZ.toFixed(2)})`
  );
}

// 31. Net bounce fault finality: once shuttle hits net, AI/players CANNOT double-hit or score IN
{
  const netEng = new BadmintonMatchEngine('1v1', [
    { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: 'world_tour', loadout: dummyLoadout },
    { id: 'b1', name: 'Bot B', side: 'B', slotIndex: 0, isAI: true, difficulty: 'world_tour', loadout: dummyLoadout },
  ]);
  netEng.phase = 'rally';
  // Put Bot B close to the net right as Bot B's failed net shot hits the net mesh
  netEng.players[1].pos = { x: 0, y: 0, z: 0.48 };
  netEng.shuttle.active = true;
  netEng.shuttle.inPlay = true;
  netEng.shuttle.waitingForServe = false;
  netEng.shuttle.netFaulted = false;
  netEng.shuttle.lastHitBy = 'b1';
  netEng.shuttle.lastHitSide = 'B';
  netEng.shuttle.lastShotType = 'net';
  netEng.shuttle.pos = { x: 0, y: 1.32, z: 0.03 }; // below 1.524m net top
  netEng.shuttle.vel = { x: 0, y: -0.4, z: -5.5 }; // heading into the net

  // Step frames; shuttle hits net on Side B -> fault awarded to A immediately, Bot B must NEVER touch it!
  let bSwungOrHitAfterNet = false;
  for (let i = 0; i < 45; i++) {
    netEng.step(1 / 60);
    if (netEng.lastEvent?.type === 'hit' && netEng.lastEvent.side === 'B') {
      bSwungOrHitAfterNet = true;
    }
  }
  assert.equal(netEng.shuttle.netFaulted, true, 'Net contact must lock shuttle.netFaulted = true');
  assert.equal(netEng.shuttle.inPlay, false, 'Net contact must lock shuttle.inPlay = false');
  assert.equal(netEng.score.pointsA, 1, 'Team B hitting into net must award point to Team A');
  assert.equal(netEng.score.pointsB, 0, 'Team B must NOT score after hitting net');
  assert.equal(bSwungOrHitAfterNet, false, 'AI must never hit or score from a shuttle after net contact');
}

// 32. National & World Tour AI actively defend incoming smashes instead of freezing at overhead height
{
  for (const diff of ['national', 'world_tour'] as const) {
    const defEng = new BadmintonMatchEngine('1v1', [
      { id: 'h1', name: 'Hero', side: 'A', slotIndex: 0, isAI: false, difficulty: diff, loadout: dummyLoadout },
      { id: 'b1', name: 'Bot B', side: 'B', slotIndex: 0, isAI: true, difficulty: diff, loadout: dummyLoadout },
    ]);
    defEng.phase = 'rally';
    defEng.players[0].pos = { x: 0, y: 0, z: -4.2 };
    defEng.players[1].pos = { x: 0, y: 0, z: 3.4 };
    defEng.shuttle.active = true;
    defEng.shuttle.inPlay = true;
    defEng.shuttle.waitingForServe = false;
    defEng.shuttle.netFaulted = false;
    defEng.shuttle.lastHitSide = 'B';
    defEng.shuttle.lastHitBy = 'b1';
    defEng.shuttle.pos = { x: 0, y: 2.32, z: -3.9 };
    defEng.shuttle.vel = { x: 0, y: 0.1, z: -0.5 };

    // Hero executes an aggressive smash aimed ~0.85m lateral of Bot B's center
    defEng.setPlayerInput('h1', {
      moveX: 0, moveZ: 0, aimX: 0.85, aimZ: 3.9, sprint: false, splitStep: false, lunge: false,
      dive: false, jump: false, shotRequest: 'smash', shotCharge: 0.72, seq: 1,
    });

    let aiDefended = false;
    for (let f = 0; f < 90; f++) {
      defEng.step(1 / 60);
      if (defEng.shuttle.lastHitBy === 'b1' && defEng.shuttle.lastHitSide === 'B' && f > 2) {
        aiDefended = true;
        break;
      }
    }
    assert.equal(aiDefended, true, `${diff} AI must move/lunge and actively defend a reachable incoming smash`);
  }
}

// 33. Profile picture sanitization & account persistence (presets + uploaded data URLs)
{
  const presetOk = sanitizeLoadout({ ...dummyLoadout, avatarUrl: '/avatars/avatar-azure.jpg' }, 'Player');
  assert.equal(presetOk.avatarUrl, '/avatars/avatar-azure.jpg', 'Preset avatar URL should pass sanitization');

  const uploadOk = sanitizeLoadout(
    { ...dummyLoadout, avatarUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=' },
    'Player'
  );
  assert.ok(uploadOk.avatarUrl?.startsWith('data:image/webp;base64,'), 'Compressed upload data URL should pass');

  const badJs = sanitizeLoadout({ ...dummyLoadout, avatarUrl: 'javascript:alert(1)' }, 'Player');
  assert.equal(badJs.avatarUrl, undefined, 'Unsafe avatar URLs must be stripped');

  const tmpDb = path.join(os.tmpdir(), `badminton-avatar-test-${Date.now()}.json`);
  try {
    const store = new AuthStore(tmpDb);
    const created = await store.signUpAsync({
      username: 'Avatar Tester',
      email: 'avatar@example.com',
      password: 'password123',
      countryCode: 'IDN',
      loadout: { avatarUrl: '/avatars/avatar-gold.jpg' },
    });
    assert.equal(created.ok, true);
    if (created.ok) {
      assert.equal(created.user.loadout.avatarUrl, '/avatars/avatar-gold.jpg');
      const cleared = store.updateProfile(created.user.id, { loadout: { avatarUrl: '' } });
      assert.equal(cleared.ok, true);
      if (cleared.ok) assert.equal(cleared.user.loadout.avatarUrl, undefined);
    }
  } finally {
    fs.rmSync(tmpDb, { force: true });
  }
}

console.log('ALL BADMINTON ENGINE & BWF RULES TESTS PASSED!');
