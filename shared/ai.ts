import { COURT, PLAYER_PARAMS } from './constants.ts';
import { ShuttlePredictionCache } from './physics.ts';
import { getBoxXRange } from './rules.ts';
import { canShotReachShuttleSide, getShuttleLocalCoords } from './shots.ts';
import type {
  AIDifficulty,
  MatchFormat,
  PlayerInputState,
  PlayerSimState,
  RallyPhase,
  ScoreState,
  ShotType,
  ShuttleSimState,
} from './types.ts';

interface DifficultyProfile {
  reactionDelay: number; // seconds after hit before moving aggressively
  smashReactionDelay: number; // sharper defensive reaction when reading an incoming smash
  speedFactor: number;
  smashDefenseBoost: number; // urgency multiplier when defending a fast smash
  lungeBonusReach: number; // mirrors matchEngine AI lunge reach
  accuracyError: number; // meters spread
  smashRate: number;
  dropRate: number;
  jumpSmashAllowed: boolean;
}

const PROFILES: Record<AIDifficulty, DifficultyProfile> = {
  club: {
    reactionDelay: 0.28,
    smashReactionDelay: 0.28,
    speedFactor: 0.76,
    smashDefenseBoost: 1.0,
    lungeBonusReach: 0.22,
    accuracyError: 0.65,
    smashRate: 0.25,
    dropRate: 0.25,
    jumpSmashAllowed: false,
  },
  national: {
    reactionDelay: 0.15,
    smashReactionDelay: 0.258,
    speedFactor: 0.91,
    smashDefenseBoost: 0.92,
    lungeBonusReach: 0.20,
    accuracyError: 0.26,
    smashRate: 0.56,
    dropRate: 0.36,
    jumpSmashAllowed: true,
  },
  world_tour: {
    reactionDelay: 0.08,
    smashReactionDelay: 0.195,
    speedFactor: 0.97,
    smashDefenseBoost: 0.97,
    lungeBonusReach: 0.25,
    accuracyError: 0.15,
    smashRate: 0.74,
    dropRate: 0.40,
    jumpSmashAllowed: true,
  },
};

const aiPredictionCaches = new WeakMap<ShuttleSimState, ShuttlePredictionCache>();

function getCachedAIPrediction(shuttle: ShuttleSimState, targetY = 1.75) {
  let cache = aiPredictionCaches.get(shuttle);
  if (!cache) {
    cache = new ShuttlePredictionCache();
    aiPredictionCaches.set(shuttle, cache);
  }
  return cache.predict(shuttle, targetY, 2.4);
}

export function computeAIInput(
  ai: PlayerSimState,
  allPlayers: PlayerSimState[],
  shuttle: ShuttleSimState,
  phase: RallyPhase,
  score: ScoreState,
  format: MatchFormat,
  simTime: number
): PlayerInputState {
  const profile = PROFILES[ai.difficulty] ?? PROFILES.national;
  const sideSign = ai.side === 'A' ? -1 : 1;
  const oppSign = -sideSign;
  const oppPlayers = allPlayers.filter((p) => p.side !== ai.side);
  const teammates = allPlayers.filter((p) => p.side === ai.side);

  const input: PlayerInputState = {
    moveX: 0,
    moveZ: 0,
    aimX: 0,
    aimZ: oppSign * 4.5,
    sprint: false,
    splitStep: false,
    lunge: false,
    dive: false,
    jump: false,
    shotRequest: null,
    shotCharge: 0.6,
    seq: Math.floor(simTime * 60),
  };

  // Pre-serve phase: AI serves after brief realistic pause
  if (phase === 'pre_serve') {
    if (score.servingPlayerId === ai.id && shuttle.waitingForServe) {
      // Wait briefly before serving (using deterministic pulse on simTime)
      const shouldServe = (simTime % 1.45) > 1.1;
      if (shouldServe) {
        const box = score.serviceBox;
        const { minX, maxX } = getBoxXRange(ai.side === 'A' ? 'B' : 'A', box, format);
        const centerBoxX = 0.5 * (minX + maxX);
        const flickChance = ai.difficulty === 'club' ? 0.1 : 0.25;
        const hash = Math.abs(Math.sin(simTime * 13.7));
        const isFlick = hash < flickChance;
        input.aimX = centerBoxX + (hash - 0.5) * 0.5;
        input.aimZ = oppSign * (isFlick ? 5.3 : 2.35);
        input.shotRequest = isFlick ? 'serve_flick' : 'serve_low';
      }
    }
    return input;
  }

  if ((phase !== 'serve_flight' && phase !== 'rally') || !shuttle.active || !shuttle.inPlay || shuttle.netFaulted) {
    return input;
  }

  // Determine AI's ideal base / tactical position (prepare mid-court smash defense when opponent jumps or reaches overhead)
  const oppAirborne = oppPlayers.some((op) => !op.grounded);
  const oppAboutToSmash =
    shuttle.lastHitSide === ai.side &&
    (oppAirborne ||
      (shuttle.vel.y < 0.8 &&
        ((ai.side === 'B' && shuttle.pos.z < -3.0 && shuttle.pos.y >= 2.20) ||
          (ai.side === 'A' && shuttle.pos.z > 3.0 && shuttle.pos.y >= 2.20))));
  const primaryOpp = oppPlayers[0];
  let targetX =
    ai.difficulty === 'world_tour' && oppAboutToSmash && primaryOpp
      ? Math.max(-0.85, Math.min(0.85, primaryOpp.pos.x * 0.32))
      : 0;
  let targetZ =
    ai.difficulty === 'world_tour' && oppAboutToSmash
      ? sideSign * 3.45
      : sideSign * 3.1;

  if (format === '2v2') {
    const partner = teammates.find((p) => p.id !== ai.id);
    if (partner) {
      // If shuttle is flying toward opponent, adopt side-by-side defensive stance
      // If shuttle is in opponent's rear court or partner is far back, front/back formation
      const attacking =
        shuttle.lastHitSide === ai.side &&
        Math.abs(shuttle.pos.z) > 3.2 &&
        shuttle.vel.y > 0;
      if (attacking) {
        const iAmFront = ai.slotIndex === 0;
        targetX = 0;
        targetZ = sideSign * (iAmFront ? 1.85 : 4.35);
      } else {
        targetX = ai.slotIndex === 0 ? -1.45 : 1.45;
        targetZ = sideSign * 3.55;
      }
    }
  }

  const isProTier = ai.difficulty !== 'club';
  const isIncomingSmash =
    isProTier &&
    shuttle.active &&
    shuttle.inPlay &&
    !shuttle.netFaulted &&
    (shuttle.lastShotType === 'smash' || shuttle.lastHitSpeedKmh >= 132) &&
    shuttle.lastHitSide !== ai.side;

  const shuttleComingToMySide =
    shuttle.active &&
    shuttle.inPlay &&
    !shuttle.netFaulted &&
    ((ai.side === 'A' && (shuttle.vel.z < -0.2 || shuttle.pos.z < 0)) ||
      (ai.side === 'B' && (shuttle.vel.z > 0.2 || shuttle.pos.z > 0))) &&
    shuttle.lastHitSide !== ai.side;

  // Trigger split-step right as opponent strikes
  if (shuttleComingToMySide && shuttle.timeSinceHit < 0.08 && ai.splitStepCooldown <= 0) {
    input.splitStep = true;
  }

  const effReactionDelay = isIncomingSmash ? profile.smashReactionDelay : profile.reactionDelay;
  if (shuttleComingToMySide && shuttle.timeSinceHit >= effReactionDelay) {
    // National & World Tour AI predict fast smashes at hip/knee defensive block height (0.90m)!
    const pred = getCachedAIPrediction(shuttle, isIncomingSmash ? 0.90 : 1.75);
    const onMyHalf =
      (ai.side === 'A' && pred.interceptPos.z < 0.25) ||
      (ai.side === 'B' && pred.interceptPos.z > -0.25);

    if (onMyHalf) {
      // In 2v2, let the closer teammate take the shuttle
      let iTakeShuttle = true;
      if (format === '2v2') {
        const partner = teammates.find((p) => p.id !== ai.id);
        if (partner) {
          const myDist = Math.hypot(
            ai.pos.x - pred.interceptPos.x,
            ai.pos.z - pred.interceptPos.z
          );
          const partnerDist = Math.hypot(
            partner.pos.x - pred.interceptPos.x,
            partner.pos.z - pred.interceptPos.z
          );
          // Also respect service receiver in serve_flight
          if (phase === 'serve_flight') {
            iTakeShuttle = score.receivingPlayerId === ai.id;
          } else {
            iTakeShuttle = myDist <= partnerDist + 0.15;
          }
        }
      }

      if (iTakeShuttle) {
        targetX = pred.interceptPos.x;
        // On fast incoming smashes, step squarely into intercept plane to block/dig cleanly
        targetZ = pred.interceptPos.z + sideSign * (isIncomingSmash ? 0.16 : 0.28);
      }
    }
  }

  // Move toward target with smooth athletic deceleration into position (prevents robotic hard stops)
  const dx = targetX - ai.pos.x;
  const dz = targetZ - ai.pos.z;
  const dist = Math.hypot(dx, dz);

  const isLowStamina = ai.stamina < 45;
  const isExhausted = ai.stamina < 25;

  if (dist > 0.14) {
    const decelRamp = Math.min(1, 0.38 + (dist - 0.14) / 0.62);
    const smashUrgency = isIncomingSmash ? profile.smashDefenseBoost : 1.0;
    const effSpeed = Math.min(1.03, profile.speedFactor * smashUrgency * decelRamp);
    input.moveX = (dx / dist) * effSpeed;
    input.moveZ = (dz / dist) * effSpeed;
    // Smart stamina management: conserve stamina unless closing a wide corner or urgent save
    const sprintThreshold = isLowStamina ? 2.45 : isIncomingSmash ? 1.35 : 1.40;
    if (dist > sprintThreshold && ai.stamina > 30 && (!isLowStamina || shuttleComingToMySide)) {
      input.sprint = true;
    }
    // Forecourt & wide defensive corner lunges (World Tour stretches farther than National on fast smashes)
    const isWorldTour = ai.difficulty === 'world_tour';
    const lungeMinDist = isIncomingSmash ? (isWorldTour ? 1.15 : 1.24) : 1.15;
    const lungeMaxDist = isIncomingSmash ? (isWorldTour ? 1.78 : 1.48) : 2.15;
    const lungeYMax = isIncomingSmash ? (isWorldTour ? 1.26 : 1.14) : 1.12;
    const needsCornerOrSmashLunge =
      isIncomingSmash || Math.abs(targetZ) < 2.5 || Math.abs(dx) > 1.05;
    if (
      shuttleComingToMySide &&
      dist > lungeMinDist &&
      dist < lungeMaxDist &&
      needsCornerOrSmashLunge &&
      shuttle.pos.y < lungeYMax &&
      ai.lungeTimer <= 0 &&
      ai.diveTimer <= 0 &&
      ai.swingTimer <= 0 &&
      ai.stamina > (isIncomingSmash ? 34 : 24)
    ) {
      input.lunge = true;
    } else if (
      shuttleComingToMySide &&
      ai.difficulty !== 'club' &&
      !(isIncomingSmash && ai.difficulty !== 'world_tour') &&
      Math.abs(shuttle.pos.z) <= PLAYER_PARAMS.DIVE_MAX_NET_DIST &&
      Math.abs(ai.pos.z) <= PLAYER_PARAMS.DIVE_TRIGGER_MAX_PLAYER_Z &&
      dist > (isIncomingSmash ? 1.55 : 1.75) &&
      dist < 2.55 &&
      shuttle.pos.y < (isIncomingSmash ? 0.80 : 0.72) &&
      shuttle.vel.y < -0.9 &&
      ai.diveTimer <= 0 &&
      ai.lungeTimer <= 0 &&
      ai.stamina >= 40
    ) {
      // Athletic defensive court dive save when close to the net!
      input.dive = true;
    }
  }

  // Check if shuttle is in striking range on our side
  const distShuttleXZ = Math.hypot(shuttle.pos.x - ai.pos.x, shuttle.pos.z - ai.pos.z);
  const mySide =
    (ai.side === 'A' && shuttle.pos.z < -0.06) ||
    (ai.side === 'B' && shuttle.pos.z > 0.06);

  // Authentic pre-contact jump-smash takeoff: AI positions behind the descending shuttle and leaps
  // ~0.16s BEFORE striking height so you see the full athletic jump -> archer tuck -> airborne smash!
  if (
    profile.jumpSmashAllowed &&
    shuttleComingToMySide &&
    mySide &&
    ai.grounded &&
    ai.swingTimer <= 0 &&
    ai.diveTimer <= 0 &&
    ai.stamina >= 54 &&
    ai.consecutiveSmashes < 2 &&
    Math.abs(shuttle.pos.z) >= 3.8 &&
    distShuttleXZ <= 1.04 &&
    shuttle.pos.y >= 2.70 &&
    shuttle.pos.y <= 3.55 &&
    shuttle.vel.y < 0.4 &&
    Math.abs(Math.cos(simTime * 19.7)) < profile.smashRate * 0.42
  ) {
    input.jump = true;
  }

  const aiMaxReach =
    PLAYER_PARAMS.RACKET_REACH +
    (ai.diveTimer > 0
      ? PLAYER_PARAMS.DIVE_EXTRA_REACH
      : ai.lungeTimer > 0
      ? profile.lungeBonusReach
      : 0) -
    0.36;
  const aiMaxY = ai.grounded
    ? PLAYER_PARAMS.MAX_STANDING_HIT_HEIGHT
    : ai.pos.y + PLAYER_PARAMS.MAX_AIRBORNE_HIT_HEIGHT;

  if (
    shuttleComingToMySide &&
    mySide &&
    shuttle.lastHitSide !== ai.side &&
    shuttle.lastHitBy !== ai.id &&
    distShuttleXZ <= aiMaxReach &&
    shuttle.pos.y >= 0.14 &&
    shuttle.pos.y <= aiMaxY &&
    ai.swingTimer <= 0
  ) {
    // Choose tactical aim maximizing distance from the nearest opponent
    const halfW =
      format === '1v1' ? COURT.SINGLES_HALF_WIDTH - 0.24 : COURT.DOUBLES_HALF_WIDTH - 0.24;
    const candidateLanes = [-halfW * 0.88, -halfW * 0.4, 0, halfW * 0.4, halfW * 0.88];
    let bestLaneX = 0;
    let bestMinDist = -1;
    const phaseShift = Math.floor(simTime * 2.3) % candidateLanes.length;
    for (let i = 0; i < candidateLanes.length; i++) {
      const lx = candidateLanes[(i + phaseShift) % candidateLanes.length];
      let minD = 99;
      for (const op of oppPlayers) {
        minD = Math.min(minD, Math.abs(op.pos.x - lx));
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        bestLaneX = lx;
      }
    }

    const avgOppDistNet =
      oppPlayers.reduce((s, p) => s + Math.abs(p.pos.z), 0) /
      Math.max(1, oppPlayers.length);

    // Fatigue-sensitive aiming error (tired AI makes realistic human-like placement mistakes)
    const fatigueAimScale = isExhausted ? 1.85 : isLowStamina ? 1.32 : 1.0;
    const jitter = Math.sin(simTime * 31.3) * profile.accuracyError * fatigueAimScale;
    input.aimX = Math.max(-halfW, Math.min(halfW, bestLaneX + jitter));

    const { localFwd, localRight } = getShuttleLocalCoords(ai.pos, ai.facingYaw, shuttle.pos);
    const myDistNet = Math.abs(shuttle.pos.z);
    const roll = Math.abs(Math.cos(simTime * 19.7));
    const chargeWave = Math.sin(simTime * 13.7 + ai.pos.x * 2.1);

    // Conserve energy when stamina is low or after consecutive smashes: prefer drops, clears & net play!
    const effectiveSmashRate =
      ai.consecutiveSmashes >= 2
        ? profile.smashRate * 0.42
        : isExhausted
        ? profile.smashRate * 0.48
        : isLowStamina
        ? profile.smashRate * 0.74
        : profile.smashRate;
    const effectiveDropRate = isLowStamina ? Math.min(0.82, profile.dropRate + 0.24) : profile.dropRate;

    let chosen: ShotType = 'clear';
    if (localRight < -0.58 && shuttle.pos.y < 1.95 && myDistNet >= 1.8) {
      // Stretched onto the backhand side: execute authentic pro backhand stroke
      chosen = 'backhand';
      input.aimZ = oppSign * (myDistNet > 4.0 ? 5.85 : 4.65);
    } else if (myDistNet < 2.25) {
      // Forecourt (if lunging/diving low, never pivot into an overhead smash)
      if (
        ai.lungeTimer <= 0 &&
        ai.diveTimer <= 0 &&
        (shuttle.pos.y >= 1.86 || (myDistNet < 1.25 && shuttle.pos.y >= 1.74)) &&
        (!isExhausted || roll < 0.45)
      ) {
        chosen = 'smash';
        input.aimZ = oppSign * 3.5;
      } else if (avgOppDistNet > 3.4 && roll < (isLowStamina ? 0.72 : 0.58)) {
        chosen = 'net';
        input.aimZ = oppSign * 0.82;
      } else {
        chosen = 'lift';
        input.aimZ = oppSign * 5.85;
      }
    } else if (isIncomingSmash && shuttle.pos.y < 1.65) {
      // Active BWF smash defense: counter-drive mid-height smashes or lift deep to reset the rally
      if (shuttle.pos.y >= 1.24 && roll < 0.45) {
        chosen = 'drive';
        input.aimZ = oppSign * 4.95;
      } else if (avgOppDistNet > 4.2 && roll < 0.22 && myDistNet < 3.6) {
        chosen = 'drop';
        input.aimZ = oppSign * 1.50;
      } else {
        chosen = 'lift';
        input.aimZ = oppSign * 5.95;
      }
    } else if (myDistNet < 4.45) {
      // Midcourt
      if (shuttle.pos.y >= 2.02 && roll < effectiveSmashRate) {
        chosen = 'smash';
        input.aimZ = oppSign * 3.85;
      } else if (shuttle.pos.y >= 1.22 && (!isExhausted || roll < 0.55)) {
        chosen = 'drive';
        input.aimZ = oppSign * 4.75;
      } else {
        chosen = 'lift';
        input.aimZ = oppSign * 5.80;
      }
    } else {
      // Rearcourt
      if (shuttle.pos.y >= 2.15 && roll < effectiveSmashRate) {
        // Avoid wasteful jump smashes when low on stamina!
        if (
          profile.jumpSmashAllowed &&
          ai.grounded &&
          ai.stamina >= 52 &&
          ai.consecutiveSmashes < 2 &&
          shuttle.vel.y < 1.5 &&
          roll < 0.32
        ) {
          input.jump = true;
        }
        chosen = 'smash';
        input.aimZ = oppSign * 4.05;
      } else if (shuttle.pos.y >= 1.58 && avgOppDistNet > 2.85 && roll < effectiveDropRate) {
        chosen = 'drop';
        input.aimZ = oppSign * 1.95;
      } else {
        chosen = 'clear';
        input.aimZ = oppSign * 5.90;
      }
    }

    // Difficulty-calibrated, stamina-sensitive shot charging (prevents National/World Tour AI spraying clears long!)
    const baseChargeByShot: Record<string, number> = {
      smash: 0.68,
      clear: 0.64,
      lift: 0.62,
      drive: 0.60,
      drop: 0.56,
      net: 0.54,
      backhand: 0.62,
    };
    const baseC = baseChargeByShot[chosen] ?? 0.60;
    const diffJitter =
      ai.difficulty === 'world_tour' ? 0.08 : ai.difficulty === 'national' ? 0.11 : 0.22;
    const tiredErr = isExhausted ? 0.10 : isLowStamina ? 0.05 : 0;
    const rawCharge = baseC + chargeWave * (diffJitter + tiredErr);
    // Keep National & World Tour AI cleanly inside optimal charge zone on clears/lifts/drives/backhands!
    const maxSafeCharge =
      ai.difficulty === 'world_tour'
        ? chosen === 'smash'
          ? 0.83
          : 0.77
        : ai.difficulty === 'national'
        ? chosen === 'smash'
          ? 0.79
          : 0.76
        : 0.90;

    if (!canShotReachShuttleSide(chosen, localRight, localFwd, shuttle.pos.y, ai.lungeTimer > 0, !ai.grounded)) {
      chosen = localRight < -0.15 ? 'backhand' : myDistNet < 2.25 ? 'lift' : 'clear';
    }
    if (canShotReachShuttleSide(chosen, localRight, localFwd, shuttle.pos.y, ai.lungeTimer > 0, !ai.grounded)) {
      input.shotRequest = chosen;
      input.shotCharge = Math.max(0.18, Math.min(maxSafeCharge, rawCharge));
    }
  }

  return input;
}
