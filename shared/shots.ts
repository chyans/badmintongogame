import { COURT, RACKET_CATALOG } from './constants.ts';
import { netHeightAtX, stepShuttlePhysics } from './physics.ts';
import {
  CHARGE_ZONES,
  getChargeZone,
  getMaxChargeCap,
  getStaminaEffects,
  isPerfectCharge,
  STAMINA_CONFIG,
  type ChargeZone,
} from './staminaChargeConfig.ts';
import type {
  PlayerSimState,
  ShotType,
  ShuttleSimState,
  TeamSide,
  Vec3,
} from './types.ts';

export interface ShotPlan {
  resolvedType: Exclude<ShotType, 'auto'>;
  velocity: Vec3;
  speedKmh: number;
  tumbleSpin: number;
  chargeZone: ChargeZone;
  isPerfectTiming: boolean;
  swingKind:
    | 'swing_forehand'
    | 'swing_backhand'
    | 'swing_smash'
    | 'swing_clear'
    | 'swing_drop'
    | 'swing_drive'
    | 'swing_net'
    | 'swing_lift'
    | 'swing_underhand'
    | 'serve_low'
    | 'serve_flick';
}

function getRacket(racketId: string) {
  return RACKET_CATALOG.find((r) => r.id === racketId) ?? RACKET_CATALOG[0];
}

/**
 * Resolves 'auto' shot selection based on shuttle contact height, player court depth,
 * and whether player is holding charge or attacking/defending.
 */
export function resolveShotType(
  requested: ShotType,
  contactPos: Vec3,
  playerSide: TeamSide,
  isServe: boolean
): Exclude<ShotType, 'auto'> {
  if (isServe) {
    return requested === 'serve_flick' ||
      requested === 'clear' ||
      requested === 'forehand' ||
      requested === 'smash'
      ? 'serve_flick'
      : 'serve_low';
  }
  if (requested !== 'auto' && requested !== 'serve_low' && requested !== 'serve_flick') {
    return requested;
  }

  const distFromNet = Math.abs(contactPos.z);
  // Forecourt: low contact -> net shot or lift; high contact -> smash/kill
  if (distFromNet < 2.35) {
    if (contactPos.y >= 1.72) return 'smash';
    if (contactPos.y < 1.18) return 'lift';
    return 'net';
  }
  // Midcourt
  if (distFromNet < 4.35) {
    if (contactPos.y >= 1.98) return 'smash';
    if (contactPos.y >= 1.38) return 'drive';
    return 'lift';
  }
  // Rearcourt
  if (contactPos.y >= 2.15) {
    return playerSide === 'A' || playerSide === 'B' ? 'smash' : 'clear';
  }
  if (contactPos.y >= 1.65) {
    return 'drop';
  }
  return 'clear';
}

function simulateLandingForLaunch(
  startPos: Vec3,
  vel: Vec3,
  tumbleSpin: number
): { landX: number; landZ: number; hitNet: boolean; minNetClearance: number; flightTime: number } {
  const sim: ShuttleSimState = {
    pos: { ...startPos },
    vel: { ...vel },
    dir: { x: vel.x, y: vel.y, z: vel.z },
    active: true,
    inPlay: true,
    waitingForServe: false,
    isServeShot: false,
    timeSinceHit: 0,
    tumbleSpin,
    lastHitBy: null,
    lastHitSide: null,
    lastShotType: null,
    lastHitSpeedKmh: 0,
    clippedNet: false,
  };

  let minNetClearance = 99;
  let elapsed = 0;
  let hitNet = false;
  const dt = 1 / 60;

  while (elapsed < 3.4 && sim.active) {
    const prevZ = sim.pos.z;
    const prevY = sim.pos.y;
    const out = stepShuttlePhysics(sim, dt);
    elapsed += dt;

    if ((prevZ < 0 && sim.pos.z >= 0) || (prevZ > 0 && sim.pos.z <= 0)) {
      const midY = 0.5 * (prevY + sim.pos.y);
      minNetClearance = Math.min(minNetClearance, midY - netHeightAtX(sim.pos.x));
    }
    if (out.hitNetSolid) {
      hitNet = true;
    }
    if (out.hitFloor && out.floorPos) {
      return {
        landX: out.floorPos.x,
        landZ: out.floorPos.z,
        hitNet,
        minNetClearance,
        flightTime: elapsed,
      };
    }
  }

  return {
    landX: sim.pos.x,
    landZ: sim.pos.z,
    hitNet,
    minNetClearance,
    flightTime: elapsed,
  };
}

/**
 * Solves for a realistic initial velocity vector given target landing coordinates
 * and desired elevation angle under true quadratic aerodynamic drag.
 */
function solveBallisticVelocity(
  startPos: Vec3,
  targetX: number,
  targetZ: number,
  elevationDeg: number,
  minSpeed: number,
  maxSpeed: number,
  tumbleSpin = 0
): Vec3 {
  const dx = targetX - startPos.x;
  const dz = targetZ - startPos.z;
  const horizDist = Math.max(0.25, Math.hypot(dx, dz));
  const dirX = dx / horizDist;
  const dirZ = dz / horizDist;

  const elevRad = (elevationDeg * Math.PI) / 180;
  const cosE = Math.cos(elevRad);
  const sinE = Math.sin(elevRad);

  const makeVel = (speed: number): Vec3 => ({
    x: dirX * cosE * speed,
    y: sinE * speed,
    z: dirZ * cosE * speed,
  });

  // Binary search on launch speed so shuttle lands at the intended target Z depth
  let lo = minSpeed;
  let hi = maxSpeed;
  let bestVel = makeVel((lo + hi) * 0.5);
  const targetSign = Math.sign(dz) || 1;
  const desiredAlong = Math.abs(dz);

  for (let i = 0; i < 9; i++) {
    const mid = 0.5 * (lo + hi);
    const v = makeVel(mid);
    const res = simulateLandingForLaunch(startPos, v, tumbleSpin);
    bestVel = v;

    if (res.hitNet || Math.sign(res.landZ - startPos.z) !== targetSign) {
      lo = mid;
      continue;
    }

    const landedAlong = Math.abs(res.landZ - startPos.z);
    if (landedAlong < desiredAlong) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return bestVel;
}

/**
 * Projects a shuttle position into the player's local body frame based on facingYaw.
 * Convention (Three.js right-handed, +Y up):
 *  - localFwd > 0  : in front of the player
 *  - localRight > 0: player's RIGHT (forehand) side
 *  - localRight < 0: player's LEFT (backhand) side
 */
export function getShuttleLocalCoords(
  playerPos: Vec3,
  facingYaw: number,
  shuttlePos: Vec3
): { localFwd: number; localRight: number } {
  const dx = shuttlePos.x - playerPos.x;
  const dz = shuttlePos.z - playerPos.z;
  const sinY = Math.sin(facingYaw);
  const cosY = Math.cos(facingYaw);
  return {
    localFwd: dx * sinY + dz * cosY,
    localRight: dx * -cosY + dz * sinY,
  };
}

/**
 * Biomechanical side-reach check for right-handed players:
 *  - Dedicated Backhand ('backhand') swings on the LEFT side (localRight <= 0.22m);
 *    a shuttle on the player's RIGHT side (localRight > 0.22m) cannot be hit with backhand.
 *  - Overhead Smash ('smash') covers forehand right + high round-the-head left,
 *    but cannot hit a mid/low shuttle far out on the left backhand side.
 *  - Smart / versatile strokes ('auto', 'clear', 'lift', 'drop', 'drive', 'net') adapt
 *    automatically to forehand or backhand based on shuttle side.
 */
/**
 * Full-power / overcharged depth scaling based on shooter court depth (`|contactPos.z|`).
 * - Back of the court (|z| >= 4.45m): full-power drives/clears/lobs land deep IN bounds near the baseline.
 * - Middle or front court (|z| <= 3.85m): full-power drives/clears/lobs carry long past the 6.70m baseline (OUT).
 */
function computeOverchargeDepth(
  contactZ: number,
  overAmt: number,
  rearSafeBase: number,
  rearSafeSpan: number,
  frontMidOutBase: number,
  frontMidOutSpan: number
): { depthZ: number; outRiskWeight: number } {
  const contactDepth = Math.abs(contactZ);
  // 0 = deep back-court (safe), 1 = mid/front court (full out risk)
  const outRiskWeight = Math.max(0, Math.min(1, (4.45 - contactDepth) / 0.60));
  const rearDepth = rearSafeBase + overAmt * rearSafeSpan;
  const outDepth = frontMidOutBase + overAmt * frontMidOutSpan;
  return {
    depthZ: rearDepth + (outDepth - rearDepth) * outRiskWeight,
    outRiskWeight,
  };
}

export function canShotReachShuttleSide(
  shotType: ShotType,
  localRight: number,
  localFwd: number,
  shuttleY: number,
  isLunging = false,
  isAirborne = false
): boolean {
  if (shotType === 'net') {
    return true;
  }
  const minFwd = isLunging ? -1.30 : -0.85;
  if (shotType === 'backhand') {
    // Left side of body (widened during a lunge reach), never behind heels or far right when standing
    return localRight <= (isLunging ? 0.52 : 0.12) && localFwd >= (isLunging ? -1.30 : -0.90);
  }
  if (shotType === 'forehand') {
    // Right side of body (widened during a lunge reach)
    return localRight >= (isLunging ? -0.52 : -0.15) && localFwd >= minFwd;
  }
  if (shotType === 'smash') {
    if (isAirborne) {
      // Pro jump smash requires positioning behind the shuttle so contact stays cleanly in front of shoulder
      const minAirRight = shuttleY >= 2.15 ? -0.68 : -0.45;
      const minAirFwd = shuttleY >= 2.30 ? -0.28 : -0.14;
      return localRight >= minAirRight && localFwd >= minAirFwd;
    }
    // High round-the-head overhead reaches further left than mid/low swings, but not way behind head
    const minRight = shuttleY >= 1.95 ? -0.78 : isLunging ? -0.85 : -0.56;
    return localRight >= minRight && localFwd >= (isLunging ? -1.05 : -0.78);
  }
  // Drives, drops, clears, lifts are extra forgiving laterally & behind during a defensive lunge
  return localFwd >= minFwd;
}

export function computeShotPlan(
  player: PlayerSimState,
  contactPos: Vec3,
  requested: ShotType,
  aimX: number,
  aimZ: number,
  charge: number,
  isServe: boolean,
  format: '1v1' | '2v2',
  targetServeBox?: 'right' | 'left',
  lookPitch?: number
): ShotPlan {
  const racket = getRacket(player.loadout.racketId);
  const resolved = resolveShotType(requested, contactPos, player.side, isServe);

  const oppSign = player.side === 'A' ? 1 : -1;
  const maxHalfW = format === '1v1' ? COURT.SINGLES_HALF_WIDTH - 0.16 : COURT.DOUBLES_HALF_WIDTH - 0.16;

  // Determine forehand vs backhand in the player's true local body frame
  // (Right-handed player: localRight >= -0.12 => forehand right side, localRight < -0.12 => backhand left side)
  const { localRight } = getShuttleLocalCoords(player.pos, player.facingYaw, contactPos);
  const isForehand = localRight >= -0.12;

  // Movement, stamina tier & shot charging interaction (tired players have a real physical charge cap!)
  const maxChargeCap = isServe ? 1.0 : getMaxChargeCap(player.stamina, resolved);
  const c = Math.max(0, Math.min(maxChargeCap, charge));
  const chargeZone: ChargeZone = isServe ? 'optimal' : getChargeZone(c);
  const staminaFx = getStaminaEffects(player.stamina);
  const perfect = !isServe && isPerfectCharge(c) && staminaFx.tier !== 'exhausted';

  const lowNorm = Math.min(1, c / Math.max(0.01, CHARGE_ZONES.LOW_MAX)); // 0..1 inside 0..35%
  const optNorm = Math.max(
    0,
    Math.min(1, (c - CHARGE_ZONES.LOW_MAX) / (CHARGE_ZONES.OPTIMAL_MAX - CHARGE_ZONES.LOW_MAX))
  ); // 0..1 inside 35..80%
  const overAmt = Math.max(
    0,
    Math.min(1, (c - CHARGE_ZONES.OPTIMAL_MAX) / (1 - CHARGE_ZONES.OPTIMAL_MAX))
  ); // 0..1 inside 80..100%

  const moveSpeed = Math.hypot(player.vel.x, player.vel.z);
  const balancePenalty = player.lungeTimer > 0 ? 0.92 : moveSpeed > 4.6 ? 0.96 : 1.0;
  const powerScale = racket.powerBonus * balancePenalty * staminaFx.powerMult;

  // Base lateral error spread scales with racket control, fatigue tier, and overcharge risk
  const baseSpread =
    (1.08 - racket.controlBonus) *
    (player.lungeTimer > 0 ? 0.24 : 0.09) *
    staminaFx.errorSpreadMult;

  // Clamp aim X within opponent court boundaries
  let targetX = Math.max(-maxHalfW, Math.min(maxHalfW, aimX));
  let targetZ = oppSign * 4.5;
  let elevationDeg = 35;
  let minSpd = 12;
  let maxSpd = 52;
  let tumbleSpin = 0;
  let extraSpread = 0;

  let swingKind: ShotPlan['swingKind'] = isForehand
    ? 'swing_forehand'
    : 'swing_backhand';

  if (resolved === 'serve_low') {
    const box = targetServeBox ?? 'right';
    const boxSignX = player.side === 'A' ? (box === 'right' ? 1 : -1) : box === 'right' ? -1 : 1;
    const minX = 0.25;
    const maxX = maxHalfW - 0.18;
    const clampedAimX = Math.abs(aimX);
    targetX = boxSignX * Math.max(minX, Math.min(maxX, clampedAimX || 0.95));
    targetZ = oppSign * (COURT.SHORT_SERVICE_LINE + 0.32 + Math.min(0.45, Math.abs(aimZ) * 0.08));
    elevationDeg = 22;
    minSpd = 10;
    maxSpd = 26;
    swingKind = 'serve_low';
  } else if (resolved === 'serve_flick') {
    const box = targetServeBox ?? 'right';
    const boxSignX = player.side === 'A' ? (box === 'right' ? 1 : -1) : box === 'right' ? -1 : 1;
    const maxServeZ = format === '2v2' ? COURT.DOUBLES_LONG_SERVICE_Z - 0.28 : COURT.HALF_LENGTH - 0.35;
    targetX = boxSignX * Math.max(0.45, Math.min(maxHalfW - 0.2, Math.abs(aimX) || 1.35));
    targetZ = oppSign * maxServeZ;
    elevationDeg = 46;
    minSpd = 24;
    maxSpd = 56;
    swingKind = 'serve_flick';
  } else if (resolved === 'forehand') {
    // Dedicated Forehand (RMB):
    //  - Light / medium hit -> stays LOW & controlled (does NOT balloon high!)
    //  - Strong optimal charge -> deep penetrating forehand clear
    //  - Overcharge -> drives deep past baseline (risk of going OUT)
    const isLowContact = contactPos.y < 1.42;
    let depthZ: number;
    if (chargeZone === 'low') {
      depthZ = 3.25 + lowNorm * 0.95; // 3.25m .. 4.20m controlled push/drive
      elevationDeg = isLowContact ? 27 + lowNorm * 4 : 11 + lowNorm * 4;
    } else if (chargeZone === 'optimal') {
      depthZ = 4.35 + optNorm * 1.95; // 4.35m .. 6.30m scales smoothly from mid drive to deep clear
      elevationDeg = isLowContact
        ? 31 + optNorm * 16 // 31° (flat lift) -> 47° (deep lift) only when strongly charged!
        : 15 + optNorm * 24; // 15° (low crisp forehand) -> 39° (high clear) only when strongly charged!
    } else {
      const overRes = computeOverchargeDepth(contactPos.z, overAmt, 6.08, 0.30, 6.82, 1.05);
      depthZ = overRes.depthZ;
      elevationDeg = isLowContact ? 48 - overAmt * 3 : 42 - overAmt * 3;
      extraSpread = (0.10 + 0.22 * overRes.outRiskWeight) * overAmt * staminaFx.errorSpreadMult;
    }
    targetZ = oppSign * depthZ * (0.82 + 0.18 * staminaFx.powerMult);
    minSpd = chargeZone === 'low' ? 10 : 12;
    maxSpd = 64 * Math.max(0.80, powerScale) * (chargeZone === 'low' ? 0.80 : 1 + overAmt * 0.12);
    swingKind =
      isLowContact && contactPos.y < 1.12
        ? 'swing_lift'
        : chargeZone === 'low' && !isLowContact
        ? 'swing_drive'
        : 'swing_forehand';
  } else if (resolved === 'clear' || resolved === 'lift') {
    // Low charge -> short attackable mid-court clear; Optimal -> deep back court;
    // Overcharge -> stays IN bounds from back of court, sails OUT when hit from mid/front court!
    const isLift = resolved === 'lift';
    let depthZ: number;
    if (chargeZone === 'low') {
      depthZ = 3.55 + lowNorm * 1.65; // 3.55m .. 5.20m (short & attackable!)
    } else if (chargeZone === 'optimal') {
      depthZ = 5.45 + optNorm * 0.90; // 5.45m .. 6.35m (deep legal rear court)
    } else {
      const overRes = computeOverchargeDepth(contactPos.z, overAmt, 6.18, 0.26, 6.85, 1.15);
      depthZ = overRes.depthZ;
      extraSpread = (0.09 + 0.21 * overRes.outRiskWeight) * overAmt * staminaFx.errorSpreadMult;
    }
    // Exhaustion reduces maximum clear depth even at high charge (still keeps mid/front overcharged clears risky)
    const staminaDepthScale = 0.80 + 0.20 * staminaFx.powerMult;
    depthZ *= staminaDepthScale;
    targetZ = oppSign * depthZ;
    elevationDeg = isLift
      ? 58 - overAmt * 5
      : contactPos.y < 1.3
      ? 55 - overAmt * 4
      : 48 - overAmt * 4;
    minSpd = chargeZone === 'low' ? 10 : 12;
    maxSpd = (isLift ? 64 : 66) * Math.max(0.82, powerScale) * (1 + overAmt * 0.14);
    swingKind =
      isLift || contactPos.y < 1.25
        ? 'swing_lift'
        : isForehand
        ? 'swing_clear'
        : 'swing_backhand';
  } else if (resolved === 'smash') {
    // Below SMASH_MIN_STAMINA (12%), player is too gassed to execute a real power smash ->
    // downgrades into a weak, labored defensive push/clear so controls never freeze, but no power smash!
    if (player.stamina < STAMINA_CONFIG.SMASH_MIN_STAMINA) {
      const weakTargetZ = oppSign * (3.15 + c * 1.15);
      const weakJitter = (Math.random() - 0.5) * (baseSpread + 0.35);
      const weakElev = contactPos.y < 1.55 ? 36 : 22;
      const weakVel = solveBallisticVelocity(
        contactPos,
        targetX + weakJitter,
        weakTargetZ,
        weakElev,
        14,
        28,
        0.15
      );
      const rawSpd = Math.hypot(weakVel.x, weakVel.y, weakVel.z);
      return {
        resolvedType: 'clear',
        velocity: weakVel,
        speedKmh: Math.round(rawSpd * 3.6),
        tumbleSpin: 0.15,
        chargeZone: 'low',
        isPerfectTiming: false,
        swingKind: isForehand ? 'swing_forehand' : 'swing_backhand',
      };
    }

    // Authentic BWF Jump Smash vs Standing Smash vs Late/Low Mistiming:
    //  - True Jump Smash requires peak airborne elevation (!grounded, pos.y >= 0.24, shuttle >= 2.18,
    //    not plummeting late on landing) and rewards with higher terminal speed, tighter tape skim & steeper kill angle.
    //  - Late/Low Jump Smash (falling fast vel.y < -2.25 or shuttle already dropped < 1.98m) cannot scoop safely
    //    over the net: its downward whip drives into the net or sprays long out of bounds!
    const isAirborne = !player.grounded;
    const netDist = Math.max(0.45, Math.abs(contactPos.z));
    const netTop = netHeightAtX((contactPos.x + targetX) * 0.5);

    const isLateJumpSmash =
      isAirborne &&
      ((player.vel.y < -3.65 && player.pos.y < 0.36) ||
        contactPos.y < (netDist < 2.2 ? 1.74 : 1.92) ||
        (player.pos.y < 0.20 && player.vel.y < -0.4 && contactPos.y < 2.12));
    const isGoodJumpSmash =
      isAirborne &&
      !isLateJumpSmash &&
      contactPos.y >= 2.16 &&
      (player.pos.y >= 0.22 || (player.vel.y >= 0 && contactPos.y >= 2.38));
    const isHighNetKill = !isAirborne && contactPos.y >= 2.25;
    const isJumpSmash = isGoodJumpSmash || isHighNetKill;
    const isTooLowStandingSmash = player.grounded && contactPos.y < 1.54 && netDist > 2.25;
    const isMistimedLowSmash = isLateJumpSmash || isTooLowStandingSmash;

    const netClearMargin = isGoodJumpSmash
      ? (netDist < 2.4 ? 0.045 : 0.065)
      : netDist < 2.4
      ? 0.07
      : netDist < 3.2
      ? 0.10
      : 0.13;
    const netClearY = netTop + netClearMargin;
    const minDropAngleDeg = (Math.atan2(netClearY - contactPos.y, netDist) * 180) / Math.PI;
    const minNetClearDeg = minDropAngleDeg + (isGoodJumpSmash ? 0.55 : netDist < 2.2 ? 1.1 : 1.7);

    let speedMult: number;
    let angleBonusDeg = 0;
    if (chargeZone === 'low') {
      speedMult = 0.64 + lowNorm * 0.16; // weak half-smash (64%..80%)
      angleBonusDeg = 2.4 * (1 - lowNorm); // slightly flatter half-smash
    } else if (chargeZone === 'optimal') {
      speedMult = 0.84 + optNorm * 0.20; // strong controlled smash (84%..104%)
      angleBonusDeg = perfect ? (isGoodJumpSmash ? -1.4 : -0.9) : 0;
    } else {
      speedMult = 1.04 + overAmt * 0.08; // slight extra raw punch (+8% max)
      // Overcharging introduces slight execution variance on deep smashes, restrained on net sitters
      const errScale = netDist < 2.6 && contactPos.y >= 1.85 ? 1.4 : 4.2;
      angleBonusDeg = (Math.random() - 0.35) * errScale * overAmt * staminaFx.errorSpreadMult;
    }

    // Good Jump Smash aims steeper & sharper into mid-court; near-net kills dive steeply inside front/mid court
    const rawTargetDepth = Math.max(2.1, Math.min(5.2, Math.abs(aimZ) || 3.9));
    const nearKillCapZ = isGoodJumpSmash
      ? Math.min(4.75, 1.90 + netDist * 0.80)
      : Math.min(5.2, 2.25 + netDist * 0.92);
    const smashDepthZ = Math.min(rawTargetDepth, nearKillCapZ);
    targetZ = oppSign * smashDepthZ;

    const smashSpread =
      baseSpread + (chargeZone === 'overcharged' ? 0.42 * overAmt * staminaFx.errorSpreadMult : 0);
    const jitterX = (Math.random() - 0.5) * smashSpread;
    // Smash power uses dedicated smashPowerMult so low stamina noticeably strips smash power!
    const smashPowerScale = racket.powerBonus * balancePenalty * staminaFx.smashPowerMult;
    const baseSmashSpeed = isGoodJumpSmash ? 54 : isJumpSmash ? 50 : 43;
    const rawSmashSpeed = baseSmashSpeed * smashPowerScale * speedMult;
    let smashSpeed = Math.max(17, Math.min(isGoodJumpSmash ? 61 : 56, rawSmashSpeed));

    const dx = targetX + jitterX - contactPos.x;
    const dz = targetZ - contactPos.z;
    const horiz = Math.max(0.3, Math.hypot(dx, dz));

    // Compute true steep geometric downward angle toward the near/mid court kill spot when height allows
    const killSteepScale = isGoodJumpSmash ? 0.90 : 0.84;
    const geometricKillDeg =
      contactPos.y >= 1.75
        ? (Math.atan2(-contactPos.y * killSteepScale, Math.max(1.05, horiz)) * 180) / Math.PI
        : -5.6;
    const minJumpAngle = isGoodJumpSmash ? -12.8 : isJumpSmash ? -10.4 : -5.6;
    const baseDesiredDeg = Math.max(-36, Math.min(minJumpAngle, geometricKillDeg));

    // Looking slightly down (-0.31..-0.52) keeps smashing steeper safely;
    // looking very low / too low (< -0.54, down to -0.74) drives the smash angle into the net!
    const pitchRad = !player.isAI && typeof lookPitch === 'number' ? lookPitch : -0.31;
    const gentleDownSteepenDeg = Math.max(0, Math.min(1.8, (-0.34 - pitchRad) * 8));
    const tooLowRatio =
      !player.isAI && typeof lookPitch === 'number'
        ? Math.max(0, Math.min(1, (-0.54 - pitchRad) / 0.14))
        : 0;

    if (tooLowRatio > 0) {
      const intoNetY = netTop - (0.04 + 0.34 * tooLowRatio);
      const intoNetDeg =
        (Math.atan2(intoNetY - contactPos.y, netDist) * 180) / Math.PI - 0.8 * tooLowRatio;
      elevationDeg = Math.min(baseDesiredDeg + angleBonusDeg, intoNetDeg);
    } else if (isMistimedLowSmash) {
      // Mistimed late jump / low smash:
      //  - Low contact (< 1.88m) or plunging late near landing (vel.y < -3.65): drives INTO the net (NO free rescue!)
      //  - Marginally low descent: rushed flat contact sprays long OUT past the 6.70m baseline
      if (contactPos.y < 1.88 || player.vel.y < -3.65 || pitchRad <= -0.36) {
        const dropDepth = Math.max(0, Math.min(1, (1.92 - contactPos.y) / 0.45));
        const intoNetY = netTop - (0.06 + 0.24 * dropDepth);
        elevationDeg = (Math.atan2(intoNetY - contactPos.y, netDist) * 180) / Math.PI - 0.6;
      } else {
        // Rushed upward scoop misses baseline long OUT (> 6.95m)
        elevationDeg = minDropAngleDeg + 7.5;
        targetZ = oppSign * (7.35 + overAmt * 0.65);
        smashSpeed = Math.max(30, smashSpeed * 1.04);
      }
    } else {
      elevationDeg = Math.max(minNetClearDeg, baseDesiredDeg - gentleDownSteepenDeg + angleBonusDeg);
    }

    const finalDz = targetZ - contactPos.z;
    const finalHoriz = Math.max(0.3, Math.hypot(dx, finalDz));
    const makeSmashVel = (spd: number, elevDeg: number): Vec3 => {
      const r = (elevDeg * Math.PI) / 180;
      return {
        x: (dx / finalHoriz) * Math.cos(r) * spd,
        y: Math.sin(r) * spd,
        z: (finalDz / finalHoriz) * Math.cos(r) * spd,
      };
    };
    let vel = makeSmashVel(smashSpeed, elevationDeg);

    // High balls near the net smash steeply IN bounds; only apply in-bounds trim to properly timed smashes!
    if (!isMistimedLowSmash && tooLowRatio <= 0) {
      const isNearHighKill = netDist < 2.8 && contactPos.y >= 1.80;
      const maxSafeLandZ = isNearHighKill
        ? 5.65
        : chargeZone === 'overcharged'
        ? 6.95
        : player.isAI
        ? 5.95
        : isGoodJumpSmash
        ? 5.75
        : 6.28;

      const desiredNetClear = isGoodJumpSmash ? 0.055 : 0.095;
      let simCheck = simulateLandingForLaunch(contactPos, vel, 0);
      // 0. Guarantee true aerodynamic net clearance (accounting for gravity drop & drag over distance)
      if (simCheck.hitNet || simCheck.minNetClearance < desiredNetClear) {
        let loDeg = elevationDeg;
        let hiDeg = Math.max(elevationDeg + 10, 14);
        for (let it = 0; it < 7; it++) {
          const midDeg = 0.5 * (loDeg + hiDeg);
          const testRes = simulateLandingForLaunch(contactPos, makeSmashVel(smashSpeed, midDeg), 0);
          if (!testRes.hitNet && testRes.minNetClearance >= desiredNetClear) {
            hiDeg = midDeg;
          } else {
            loDeg = midDeg;
          }
        }
        elevationDeg = hiDeg;
        vel = makeSmashVel(smashSpeed, elevationDeg);
        simCheck = simulateLandingForLaunch(contactPos, vel, 0);
      }
      // 1. Steepen downward angle as far as true aerodynamic net clearance allows so smash stays FAST & LETHAL!
      if (!simCheck.hitNet && Math.abs(simCheck.landZ) > maxSafeLandZ) {
        let steepLo = elevationDeg - 4.0;
        let flatHi = elevationDeg;
        for (let it = 0; it < 7; it++) {
          const midDeg = 0.5 * (steepLo + flatHi);
          const testRes = simulateLandingForLaunch(contactPos, makeSmashVel(smashSpeed, midDeg), 0);
          if (!testRes.hitNet && testRes.minNetClearance >= desiredNetClear && Math.abs(testRes.landZ) <= maxSafeLandZ) {
            flatHi = midDeg;
          } else {
            steepLo = midDeg;
          }
        }
        elevationDeg = flatHi;
        vel = makeSmashVel(smashSpeed, elevationDeg);
        simCheck = simulateLandingForLaunch(contactPos, vel, 0);
      }

      // 2. Fallback speed trim only if even maximum net-clearing steepness still sails past maxSafeLandZ
      if (!simCheck.hitNet && Math.abs(simCheck.landZ) > maxSafeLandZ) {
        let lo = 12;
        let hi = smashSpeed;
        for (let it = 0; it < 7; it++) {
          const mid = 0.5 * (lo + hi);
          const testVel = makeSmashVel(mid, elevationDeg);
          const testRes = simulateLandingForLaunch(contactPos, testVel, 0);
          if (testRes.hitNet || testRes.minNetClearance < desiredNetClear || Math.abs(testRes.landZ) <= maxSafeLandZ) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        smashSpeed = lo;
        vel = makeSmashVel(smashSpeed, elevationDeg);
      }
    }

    return {
      resolvedType: 'smash',
      velocity: vel,
      speedKmh: Math.round(smashSpeed * 3.6),
      tumbleSpin: 0,
      chargeZone,
      isPerfectTiming: perfect,
      swingKind: 'swing_smash',
    };
  } else if (resolved === 'drop') {
    // Drop shot charging controls touch & placement:
    //  - Optimal: tight sharp forecourt drop
    //  - Low: ultra-soft/short (risks being too tight)
    //  - Overcharged: hits too deep & loses delicate tumble!
    const netDist = Math.max(0.5, Math.abs(contactPos.z));
    const netTop = netHeightAtX((contactPos.x + targetX) * 0.5);
    const lineToTapeDeg = (Math.atan2(netTop + 0.18 - contactPos.y, netDist) * 180) / Math.PI;
    const gravityLeadDeg = Math.max(5.5, Math.min(14.5, netDist * 2.8));
    const baseElevDeg = lineToTapeDeg + gravityLeadDeg;

    let dropDepth: number;
    let dropTumble: number;
    if (chargeZone === 'low') {
      dropDepth = 1.18 + lowNorm * 0.24;
      dropTumble = 0.65;
    } else if (chargeZone === 'optimal') {
      dropDepth = 1.44 + (optNorm - 0.5) * 0.22; // ~1.33..1.55m tight forecourt drop!
      dropTumble = 0.78;
    } else {
      // Overcharged drop sails too deep into mid-court and loses crisp deception
      dropDepth = 1.72 + overAmt * 1.45; // up to ~3.17m!
      dropTumble = Math.max(0.32, 0.72 - overAmt * 0.40);
    }
    const tightTargetZ = oppSign * dropDepth;

    const dropSpread =
      baseSpread + (chargeZone === 'overcharged' ? 0.38 * overAmt * staminaFx.errorSpreadMult : 0);
    const jitterX = (Math.random() - 0.5) * dropSpread;
    const baseVel = solveBallisticVelocity(
      contactPos,
      targetX + jitterX,
      tightTargetZ,
      baseElevDeg,
      8.5,
      38,
      dropTumble
    );
    const baseSpeed = Math.hypot(baseVel.x, baseVel.y, baseVel.z);

    // Preserve player's camera pitch control relative to neutral pitch (-0.31 rad)
    const pitchDeltaDeg =
      !player.isAI && typeof lookPitch === 'number'
        ? ((lookPitch - -0.31) * 180) / Math.PI
        : 0;
    const pitchAdjustDeg = Math.max(-16, Math.min(20, pitchDeltaDeg * 0.48));
    const overElevErr = chargeZone === 'overcharged' ? overAmt * 4.5 : 0;
    const finalElevRad = ((baseElevDeg + pitchAdjustDeg + overElevErr) * Math.PI) / 180;

    const dx = targetX + jitterX - contactPos.x;
    const dz = tightTargetZ - contactPos.z;
    const horiz = Math.max(0.3, Math.hypot(dx, dz));
    const vel: Vec3 = {
      x: (dx / horiz) * Math.cos(finalElevRad) * baseSpeed,
      y: Math.sin(finalElevRad) * baseSpeed,
      z: (dz / horiz) * Math.cos(finalElevRad) * baseSpeed,
    };

    return {
      resolvedType: 'drop',
      velocity: vel,
      speedKmh: Math.round(baseSpeed * 3.6),
      tumbleSpin: dropTumble,
      chargeZone,
      isPerfectTiming: perfect,
      swingKind: isForehand ? 'swing_drop' : 'swing_backhand',
    };
  } else if (resolved === 'drive') {
    // Fast flat horizontal trajectory (never overhead smash!).
    // Overcharging from back court stays IN bounds deep; overcharging from mid/front court sails OUT!
    const desiredZ = Math.max(3.6, Math.min(5.5, Math.abs(aimZ) || 4.7));
    const isRearCourt = Math.abs(contactPos.z) >= 4.45;
    let depthZ: number;
    if (chargeZone === 'low') {
      depthZ = 2.95 + lowNorm * 1.15;
    } else if (chargeZone === 'optimal') {
      depthZ = desiredZ * (0.94 + optNorm * 0.10);
    } else {
      const overRes = computeOverchargeDepth(contactPos.z, overAmt, 5.98, 0.30, 6.78, 1.15);
      depthZ = overRes.depthZ;
      extraSpread = (0.12 + 0.32 * overRes.outRiskWeight) * overAmt * staminaFx.errorSpreadMult;
    }
    targetZ = oppSign * depthZ * (0.84 + 0.16 * staminaFx.powerMult);
    const baseDriveElev = isRearCourt
      ? (contactPos.y > 1.55 ? 10 : 16)
      : (contactPos.y > 1.55 ? 6 : 14);
    elevationDeg = baseDriveElev + (chargeZone === 'overcharged' ? overAmt * 3 : 0);
    minSpd = chargeZone === 'low' ? 10 : 12;
    maxSpd = (isRearCourt ? 62 : 56) * powerScale * (chargeZone === 'low' ? 0.78 : chargeZone === 'overcharged' ? 1.08 : 1.0);
    swingKind = isForehand ? 'swing_drive' : 'swing_backhand';
  } else if (resolved === 'backhand') {
    // Backhand adapts power profile by actual shot context: backhand clear vs backhand drive!
    const distNet = Math.abs(contactPos.z);
    const isMidDrive = contactPos.y >= 1.62 && distNet < 4.4 && distNet >= 2.0;
    if (isMidDrive) {
      // Backhand Drive: fast flat trajectory; mid-court overcharge sails long!
      let depthZ: number;
      if (chargeZone === 'low') {
        depthZ = 3.0 + lowNorm * 1.0;
      } else if (chargeZone === 'optimal') {
        depthZ = Math.max(3.6, Math.min(5.4, Math.abs(aimZ) || 4.6));
      } else {
        const overRes = computeOverchargeDepth(contactPos.z, overAmt, 5.95, 0.28, 6.78, 1.12);
        depthZ = overRes.depthZ;
        extraSpread = (0.12 + 0.30 * overRes.outRiskWeight) * overAmt * staminaFx.errorSpreadMult;
      }
      targetZ = oppSign * depthZ * (0.84 + 0.16 * staminaFx.powerMult);
      elevationDeg = 10 + overAmt * 2.5;
      minSpd = chargeZone === 'low' ? 10 : 12;
      maxSpd = 54 * powerScale * (chargeZone === 'low' ? 0.78 : 1.06);
    } else {
      // Backhand Clear / Defensive Lift: back-court full power stays IN deep; mid/front overcharge goes OUT!
      const isForeLift = distNet < 2.2 && contactPos.y < 1.35;
      let depthZ: number;
      if (chargeZone === 'low') {
        depthZ = (isForeLift ? 3.2 : 3.5) + lowNorm * 1.45;
      } else if (chargeZone === 'optimal') {
        depthZ = (isForeLift ? 4.8 : 5.3) + optNorm * 0.95;
      } else {
        const overRes = computeOverchargeDepth(contactPos.z, overAmt, 6.08, 0.30, 6.82, 1.12);
        depthZ = overRes.depthZ;
        extraSpread = (0.10 + 0.24 * overRes.outRiskWeight) * overAmt * staminaFx.errorSpreadMult;
      }
      targetZ = oppSign * depthZ * (0.80 + 0.20 * staminaFx.powerMult);
      elevationDeg = 47 - overAmt * 3.5;
      minSpd = chargeZone === 'low' ? 10 : 12;
      maxSpd = 62 * Math.max(0.75, powerScale) * (1 + overAmt * 0.12);
    }
    swingKind = 'swing_backhand';
  } else if (resolved === 'net') {
    // Very delicate power control:
    //  - Optimal: razor-tight tumbling hairpin close to net
    //  - Low: extra-short soft touch
    //  - Overcharged: pops too high & travels too deep!
    const distNet = Math.max(0.32, Math.abs(contactPos.z));
    const netTop = netHeightAtX((contactPos.x + targetX) * 0.5);
    const targetCrossY = netTop + (distNet < 1.8 ? 0.16 : 0.22);
    const tapeAngleDeg = (Math.atan2(targetCrossY - contactPos.y, distNet) * 180) / Math.PI;
    const gravityCompDeg = Math.max(8, Math.min(18, 9.5 + distNet * 2.4));

    const pitchDeltaDeg =
      !player.isAI && typeof lookPitch === 'number'
        ? ((lookPitch - -0.31) * 180) / Math.PI
        : 0;
    const pitchNudgeDeg = Math.max(-6, Math.min(10, pitchDeltaDeg * 0.24));

    let netDepth: number;
    let chargeElevBias = 0;
    if (chargeZone === 'low') {
      netDepth = (distNet < 2.2 ? 0.74 : 0.96) + lowNorm * 0.08;
      tumbleSpin = 0.88;
    } else if (chargeZone === 'optimal') {
      netDepth = distNet < 2.2 ? 0.82 : 1.08;
      tumbleSpin = distNet > 2.6 ? 0.65 : 0.96;
    } else {
      // Overcharged net shot pops high & deep into easy kill territory!
      netDepth = (distNet < 2.2 ? 1.25 : 1.45) + overAmt * 1.25;
      chargeElevBias = 11.5 * overAmt;
      tumbleSpin = Math.max(0.25, 0.7 - overAmt * 0.45);
      extraSpread = 0.25 * overAmt * staminaFx.errorSpreadMult;
    }

    // Diving net scoop from mid/back court (> 2.65m from net) only has short scoop reach:
    // the ball pops weakly forward ~1.7m and lands short on the hitter's own side (never reaches the net)!
    if (player.diveTimer > 0 && distNet > 2.65) {
      const mySign = Math.sign(contactPos.z) || -oppSign;
      const shortReachZ = Math.max(0.45, distNet - 1.75);
      targetZ = mySign * shortReachZ;
      elevationDeg = 34;
      tumbleSpin = 0.72;
      minSpd = 3.8;
      maxSpd = 11.5;
    } else {
      targetZ = oppSign * netDepth;
      elevationDeg = Math.max(
        24,
        Math.min(78, tapeAngleDeg + gravityCompDeg + pitchNudgeDeg + chargeElevBias)
      );
      minSpd = 4.2;
      maxSpd = 42;
    }
    swingKind = 'swing_net';
  }

  const totalSpread = isServe ? 0.04 : baseSpread + extraSpread;
  const jitterX = (Math.random() - 0.5) * totalSpread;
  const vel = solveBallisticVelocity(
    contactPos,
    targetX + jitterX,
    targetZ,
    elevationDeg,
    minSpd,
    maxSpd,
    tumbleSpin
  );

  const rawSpeed = Math.hypot(vel.x, vel.y, vel.z);
  return {
    resolvedType: resolved,
    velocity: vel,
    speedKmh: Math.round(rawSpeed * 3.6),
    tumbleSpin,
    chargeZone,
    isPerfectTiming: perfect,
    swingKind,
  };
}
