import { computeAIInput } from './ai.ts';
import { COURT, PLAYER_PARAMS } from './constants.ts';
import { stepShuttlePhysics } from './physics.ts';
import {
  awardRallyPoint,
  createInitialScoreState,
  getBoxXRange,
  getRallySideBounds,
  getServiceTargetBounds,
  getSpawnPositionForBox,
  isPointInBounds,
} from './rules.ts';
import { canShotReachShuttleSide, computeShotPlan, getShuttleLocalCoords } from './shots.ts';
import {
  CHARGE_ZONES,
  getChargeZone,
  getMaxChargeCap,
  getShotStaminaCost,
  getStaminaEffects,
  getStaminaTier,
  isPerfectCharge,
  SHOT_CHARGE_PROFILES,
  STAMINA_CONFIG,
} from './staminaChargeConfig.ts';
import type {
  AIDifficulty,
  CharacterAnimState,
  CharacterLoadout,
  MatchEvent,
  MatchFormat,
  MatchSnapshot,
  PlayerInputState,
  PlayerSimState,
  RallyPhase,
  ScoreState,
  ShotType,
  ShuttleSimState,
  TeamSide,
} from './types.ts';

export interface PlayerSlotConfig {
  id: string;
  name: string;
  side: TeamSide;
  slotIndex: number;
  isAI: boolean;
  difficulty: AIDifficulty;
  loadout: CharacterLoadout;
}

export interface PlayerStepContext {
  phase: RallyPhase;
  format: MatchFormat;
  score: Pick<ScoreState, 'servingPlayerId' | 'receivingPlayerId' | 'serviceBox'>;
  shuttlePos: { x: number; y: number; z: number };
  shuttleActive: boolean;
  shuttleLastHitSide: TeamSide | null;
}

function mapShotToDrySwing(req: ShotType): PlayerSimState['swingKind'] {
  if (req === 'smash') return 'swing_smash';
  if (req === 'backhand') return 'swing_backhand';
  if (req === 'drop') return 'swing_drop';
  if (req === 'net') return 'swing_net';
  if (req === 'drive') return 'swing_drive';
  if (req === 'lift') return 'swing_lift';
  if (req === 'clear') return 'swing_clear';
  return 'swing_forehand';
}

export function resolvePlayerAnimState(p: PlayerSimState): CharacterAnimState {
  if (p.swingTimer > 0) return p.swingKind;
  if (!p.grounded) return 'jump';
  if (p.diveTimer > 0) return 'dive';
  if (p.lungeTimer > 0) return 'lunge';
  if (p.splitStepTimer > 0) return 'split_step';

  const spd = Math.hypot(p.vel.x, p.vel.z);
  if (spd < 0.45) return 'idle';

  const forwardSign = p.side === 'A' ? 1 : -1;
  const fwdVel = p.vel.z * forwardSign;
  const rightVel = p.vel.x * (p.side === 'A' ? -1 : 1);

  if (Math.abs(fwdVel) >= Math.abs(rightVel) * 0.9) {
    return fwdVel >= 0 ? 'move_forward' : 'move_back';
  }
  return rightVel >= 0 ? 'strafe_right' : 'strafe_left';
}

/**
 * Shared deterministic player kinematics, charging, stamina, and court boundary step.
 * Used by both authoritative simulation (solo & server) and client-side online prediction.
 */
export function stepPlayerSimulation(
  p: PlayerSimState,
  inp: PlayerInputState,
  dt: number,
  frozenOnCourt: boolean,
  ctx: PlayerStepContext
): void {
  p.animTime += dt;
  p.splitStepCooldown = Math.max(0, p.splitStepCooldown - dt);
  p.splitStepTimer = Math.max(0, p.splitStepTimer - dt);
  p.splitStepBoostTimer = Math.max(0, p.splitStepBoostTimer - dt);
  p.lungeTimer = Math.max(0, p.lungeTimer - dt);
  p.diveTimer = Math.max(0, p.diveTimer - dt);
  p.diveCooldown = Math.max(0, p.diveCooldown - dt);
  p.staminaRegenDelay = Math.max(0, p.staminaRegenDelay - dt);
  p.lastReleaseTimer = Math.max(0, p.lastReleaseTimer - dt);
  if (p.diveTimer <= 0 && p.fatigueTimer > 0) {
    p.fatigueTimer = Math.max(0, p.fatigueTimer - dt);
  }
  p.swingTimer = Math.max(0, p.swingTimer - dt);
  if (p.bufferedShotTimer > 0) {
    p.bufferedShotTimer = Math.max(0, p.bufferedShotTimer - dt);
    if (p.bufferedShotTimer <= 0) p.bufferedShot = null;
  }

  const inActiveRally = ctx.phase === 'rally' || ctx.phase === 'serve_flight';

  let resolvedHumanCharge: number | null = null;
  if (!p.isAI) {
    if (frozenOnCourt || !inActiveRally || inp.cancelCharge || inp.dive) {
      p.chargeActive = false;
      p.chargeShotType = null;
      p.chargeHoldTime = 0;
      p.chargeLevel = 0;
      p.chargeZone = 'low';
    } else if (inp.chargingShot && SHOT_CHARGE_PROFILES[inp.chargingShot].chargeable) {
      const profile = SHOT_CHARGE_PROFILES[inp.chargingShot];
      const chargeFx = getStaminaEffects(p.stamina);
      const maxCap = getMaxChargeCap(p.stamina, inp.chargingShot);
      if (!p.chargeActive || p.chargeShotType !== inp.chargingShot) {
        p.chargeActive = true;
        p.chargeShotType = inp.chargingShot;
        p.chargeHoldTime = 0;
        p.chargeLevel = 0;
      }
      p.chargeHoldTime += dt;
      p.chargeLevel = Math.min(
        maxCap,
        p.chargeLevel + (dt * chargeFx.chargeSpeedMult) / profile.chargeTimeSec
      );
      p.chargeZone = getChargeZone(p.chargeLevel);
    } else if (p.chargeActive && inp.shotRequest) {
      const profile = SHOT_CHARGE_PROFILES[inp.shotRequest];
      const maxCap = getMaxChargeCap(p.stamina, inp.shotRequest);
      resolvedHumanCharge =
        p.chargeHoldTime < CHARGE_ZONES.QUICK_TAP_THRESHOLD_SEC
          ? Math.min(maxCap, profile.quickTapCharge)
          : Math.min(maxCap, p.chargeLevel);
      p.lastReleaseCharge = resolvedHumanCharge;
      p.lastReleaseZone = getChargeZone(resolvedHumanCharge);
      p.lastReleaseShotType = inp.shotRequest;
      p.lastReleasePerfect = isPerfectCharge(resolvedHumanCharge) && p.stamina >= 25;
      p.lastReleaseTimer = CHARGE_ZONES.RELEASE_FEEDBACK_SEC;
      p.chargeActive = false;
      p.chargeShotType = null;
      p.chargeHoldTime = 0;
      p.chargeLevel = 0;
      p.chargeZone = 'low';
    } else if (p.chargeActive && !inp.chargingShot) {
      p.chargeActive = false;
      p.chargeShotType = null;
      p.chargeHoldTime = 0;
      p.chargeLevel = 0;
      p.chargeZone = 'low';
    }
  }

  if (!p.isAI && inp.shotRequest) {
    const clampedInputCharge = Math.max(0, Math.min(1, inp.shotCharge));
    const finalCharge = resolvedHumanCharge !== null ? resolvedHumanCharge : clampedInputCharge;
    p.bufferedShot = inp.shotRequest;
    p.bufferedShotTimer =
      p.lungeTimer > 0
        ? PLAYER_PARAMS.SWING_BUFFER_WINDOW + 0.06
        : inp.shotRequest === 'net'
        ? PLAYER_PARAMS.SWING_BUFFER_WINDOW
        : PLAYER_PARAMS.STRIKE_BUFFER_WINDOW;
    p.bufferedAimX = inp.aimX;
    p.bufferedAimZ = inp.aimZ;
    p.bufferedPitch = inp.lookPitch ?? -0.31;
    p.bufferedCharge = finalCharge;

    if (resolvedHumanCharge === null && inActiveRally && SHOT_CHARGE_PROFILES[inp.shotRequest].chargeable) {
      p.lastReleaseCharge = finalCharge;
      p.lastReleaseZone = getChargeZone(finalCharge);
      p.lastReleaseShotType = inp.shotRequest;
      p.lastReleasePerfect = isPerfectCharge(finalCharge) && p.stamina >= 25;
      p.lastReleaseTimer = CHARGE_ZONES.RELEASE_FEEDBACK_SEC;
    }

    const shuttleOnOppSide =
      inActiveRally &&
      (ctx.shuttleLastHitSide === p.side ||
        (p.side === 'A' ? ctx.shuttlePos.z >= 0.35 : ctx.shuttlePos.z <= -0.35));
    if (shuttleOnOppSide && p.swingTimer <= 0.04) {
      const dryKind = mapShotToDrySwing(inp.shotRequest);
      p.swingKind = dryKind;
      p.swingHand = dryKind === 'swing_backhand' ? 'backhand' : 'forehand';
      p.swingDuration = dryKind === 'swing_smash' || dryKind === 'swing_backhand' ? 0.44 : 0.32;
      p.swingTimer = p.swingDuration;
    }
  }

  if (frozenOnCourt) {
    p.vel.x *= Math.max(0, 1 - 12 * dt);
    p.vel.z *= Math.max(0, 1 - 12 * dt);
    p.animState = 'idle';
    p.stamina = Math.min(STAMINA_CONFIG.MAX, p.stamina + STAMINA_CONFIG.REGEN_BETWEEN_RALLIES * dt);
    p.staminaTier = getStaminaTier(p.stamina);
    return;
  }

  const staminaFx = getStaminaEffects(p.stamina);
  const moveMag = Math.hypot(inp.moveX, inp.moveZ);
  const dirX = moveMag > 0.05 ? inp.moveX / Math.max(1, moveMag) : 0;
  const dirZ = moveMag > 0.05 ? inp.moveZ / Math.max(1, moveMag) : 0;

  if (
    inp.splitStep &&
    p.grounded &&
    p.splitStepCooldown <= 0 &&
    p.lungeTimer <= 0 &&
    ctx.phase !== 'pre_serve'
  ) {
    p.splitStepTimer = PLAYER_PARAMS.SPLIT_STEP_DURATION;
    p.splitStepBoostTimer = PLAYER_PARAMS.SPLIT_STEP_WINDOW;
    p.splitStepCooldown = PLAYER_PARAMS.SPLIT_STEP_COOLDOWN * staminaFx.recoveryDelayMult;
    p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.COST_SPLIT_STEP * staminaFx.costMult);
    p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC;
  }

  if (
    inp.lunge &&
    p.grounded &&
    p.lungeTimer <= 0 &&
    p.diveTimer <= 0 &&
    p.fatigueTimer <= 0.6 &&
    ctx.phase !== 'pre_serve'
  ) {
    let lungeDirX = dirX;
    let lungeDirZ = dirZ;
    if (moveMag <= 0.15) {
      const sdxL = ctx.shuttlePos.x - p.pos.x;
      const sdzL = ctx.shuttlePos.z - p.pos.z;
      const sDistL = Math.hypot(sdxL, sdzL);
      if (ctx.shuttleActive && sDistL > 0.1) {
        lungeDirX = sdxL / sDistL;
        lungeDirZ = sdzL / sDistL;
      } else {
        lungeDirZ = p.side === 'A' ? 1 : -1;
      }
    }

    p.lungeTimer = PLAYER_PARAMS.LUNGE_DURATION;
    p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.COST_LUNGE * staminaFx.costMult);
    p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC;
    p.vel.x = lungeDirX * PLAYER_PARAMS.LUNGE_SPEED * staminaFx.speedMult;
    p.vel.z = lungeDirZ * PLAYER_PARAMS.LUNGE_SPEED * staminaFx.speedMult;
  }

  if (
    inp.dive &&
    p.grounded &&
    p.diveTimer <= 0 &&
    p.diveCooldown <= 0 &&
    p.fatigueTimer <= 0.35 &&
    ctx.phase !== 'pre_serve'
  ) {
    let diveDirX = dirX;
    let diveDirZ = dirZ;
    const sdx = ctx.shuttlePos.x - p.pos.x;
    const sdz = ctx.shuttlePos.z - p.pos.z;
    const sDist = Math.hypot(sdx, sdz);
    const shuttleOnMyHalf =
      ctx.shuttleActive &&
      ((p.side === 'A' && ctx.shuttlePos.z < 0.25) ||
        (p.side === 'B' && ctx.shuttlePos.z > -0.25));

    if (moveMag <= 0.15) {
      if (sDist > 0.1) {
        diveDirX = sdx / sDist;
        diveDirZ = sdz / sDist;
      } else {
        diveDirZ = p.side === 'A' ? 1 : -1;
      }
    } else if (shuttleOnMyHalf && sDist > 0.15) {
      const hx = dirX * 0.48 + (sdx / sDist) * 0.52;
      const hz = dirZ * 0.48 + (sdz / sDist) * 0.52;
      const hLen = Math.hypot(hx, hz) || 1;
      diveDirX = hx / hLen;
      diveDirZ = hz / hLen;
    }
    p.diveTimer = PLAYER_PARAMS.DIVE_DURATION;
    p.diveCooldown = PLAYER_PARAMS.DIVE_COOLDOWN;
    p.fatigueTimer = PLAYER_PARAMS.DIVE_FATIGUE_DURATION;
    p.lungeTimer = 0;
    p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.COST_DIVE * staminaFx.costMult);
    p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC * 1.5;
    p.vel.x = diveDirX * PLAYER_PARAMS.DIVE_SPEED * (0.86 + 0.14 * staminaFx.speedMult);
    p.vel.z = diveDirZ * PLAYER_PARAMS.DIVE_SPEED * (0.86 + 0.14 * staminaFx.speedMult);
    if (!p.isAI && !inp.shotRequest) {
      p.bufferedShot = 'net';
      p.bufferedShotTimer = Math.min(0.48, PLAYER_PARAMS.DIVE_DURATION);
      p.bufferedAimX = inp.aimX;
      p.bufferedAimZ = inp.aimZ;
      p.bufferedPitch = -0.31;
      p.bufferedCharge = 0.48;
    }
  }

  if (
    inp.jump &&
    p.grounded &&
    p.diveTimer <= 0 &&
    p.fatigueTimer <= 0.6 &&
    ctx.phase !== 'pre_serve'
  ) {
    p.grounded = false;
    p.vel.y = PLAYER_PARAMS.JUMP_VELOCITY * staminaFx.jumpMult;
    p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.COST_JUMP * staminaFx.costMult);
    p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC;
  }

  if (p.diveTimer > 0) {
    const diveProg = 1 - p.diveTimer / PLAYER_PARAMS.DIVE_DURATION;
    const dragRate = diveProg < 0.44 ? 3.2 : 9.8;
    p.vel.x *= Math.max(0, 1 - dragRate * dt);
    p.vel.z *= Math.max(0, 1 - dragRate * dt);
  } else if (p.lungeTimer > 0) {
    const lungeProg = 1 - p.lungeTimer / PLAYER_PARAMS.LUNGE_DURATION;
    const lungeDrag = lungeProg < 0.32 ? 3.0 : 7.2;
    p.vel.x *= Math.max(0, 1 - lungeDrag * dt);
    p.vel.z *= Math.max(0, 1 - lungeDrag * dt);
  } else if (ctx.phase === 'pre_serve') {
    const spd = 2.0;
    p.vel.x = dirX * spd;
    p.vel.z = dirZ * spd;
    p.stamina = Math.min(STAMINA_CONFIG.MAX, p.stamina + STAMINA_CONFIG.REGEN_BETWEEN_RALLIES * dt);
  } else {
    const isDiveFatigued = p.fatigueTimer > 0;
    const sprinting = inp.sprint && !isDiveFatigued && p.stamina > 1 && moveMag > 0.25;
    if (sprinting) {
      p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.SPRINT_PER_SEC * staminaFx.costMult * dt);
      p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC;
    } else if (moveMag > 0.35) {
      p.stamina = Math.max(0, p.stamina - STAMINA_CONFIG.MOVE_NORMAL_PER_SEC * Math.min(1, moveMag) * dt);
    } else if (p.staminaRegenDelay <= 0 && p.grounded && !p.chargeActive) {
      const baseRegen =
        moveMag < 0.08
          ? STAMINA_CONFIG.REGEN_IN_RALLY_IDLE
          : STAMINA_CONFIG.REGEN_IN_RALLY_SLOW_MOVE;
      const regenScale = isDiveFatigued ? PLAYER_PARAMS.FATIGUE_REGEN_MULT : 1.0;
      p.stamina = Math.min(STAMINA_CONFIG.MAX, p.stamina + baseRegen * regenScale * dt);
    }

    const fatigueRatio = isDiveFatigued
      ? Math.min(1, p.fatigueTimer / PLAYER_PARAMS.DIVE_FATIGUE_DURATION)
      : 0;
    const diveFatigueMult = 1 - fatigueRatio * (1 - PLAYER_PARAMS.FATIGUE_SPEED_MULT);
    const boostMult = p.splitStepBoostTimer > 0 ? PLAYER_PARAMS.SPLIT_STEP_BOOST : 1.0;
    const baseMax =
      (sprinting ? PLAYER_PARAMS.SPRINT_SPEED : PLAYER_PARAMS.BASE_SPEED) *
      staminaFx.speedMult *
      diveFatigueMult *
      boostMult;

    const targetVx = dirX * baseMax;
    const targetVz = dirZ * baseMax;
    const accel = (moveMag > 0.05 ? PLAYER_PARAMS.ACCEL : PLAYER_PARAMS.DECEL) * staminaFx.accelMult;
    const blend = Math.min(1, accel * dt);

    p.vel.x += (targetVx - p.vel.x) * blend;
    p.vel.z += (targetVz - p.vel.z) * blend;
  }

  if (!p.grounded) {
    p.vel.y -= 17.5 * dt;
    p.pos.y += p.vel.y * dt;
    if (p.pos.y <= 0) {
      p.pos.y = 0;
      p.vel.y = 0;
      p.grounded = true;
    }
  }

  p.pos.x += p.vel.x * dt;
  p.pos.z += p.vel.z * dt;

  if (ctx.phase === 'pre_serve') {
    if (p.id === ctx.score.servingPlayerId || p.id === ctx.score.receivingPlayerId) {
      const boxRange = getBoxXRange(p.side, ctx.score.serviceBox, ctx.format);
      p.pos.x = Math.max(boxRange.minX + 0.25, Math.min(boxRange.maxX - 0.25, p.pos.x));
      const minZ = COURT.SHORT_SERVICE_LINE + 0.28;
      const maxZ =
        (p.id === ctx.score.servingPlayerId && ctx.format === '2v2'
          ? COURT.DOUBLES_LONG_SERVICE_Z
          : COURT.HALF_LENGTH) - 0.28;
      if (p.side === 'A') {
        p.pos.z = Math.max(-maxZ, Math.min(-minZ, p.pos.z));
      } else {
        p.pos.z = Math.max(minZ, Math.min(maxZ, p.pos.z));
      }
    }
  } else {
    p.pos.x = Math.max(-5.05, Math.min(5.05, p.pos.x));
    if (p.side === 'A') {
      p.pos.z = Math.max(-8.75, Math.min(-0.26, p.pos.z));
    } else {
      p.pos.z = Math.max(0.26, Math.min(8.75, p.pos.z));
    }
  }

  if (typeof inp.lookYaw === 'number' && !p.isAI) {
    p.facingYaw = inp.lookYaw;
  } else {
    const targetYaw = p.side === 'A' ? 0 : Math.PI;
    const moveYawOffset = Math.max(-0.35, Math.min(0.35, p.vel.x * 0.06 * (p.side === 'A' ? 1 : -1)));
    p.facingYaw = targetYaw + moveYawOffset;
  }

  p.staminaTier = getStaminaTier(p.stamina);
  p.animState = resolvePlayerAnimState(p);
}

export class BadmintonMatchEngine {
  public format: MatchFormat;
  public players: PlayerSimState[];
  public shuttle: ShuttleSimState;
  public score: ScoreState;
  public phase: RallyPhase = 'pre_serve';
  public phaseTimer = 0.6;
  public tick = 0;
  public time = 0;
  public rallyShots = 0;
  public longestRally = 0;
  public fastestSmashKmh = 0;
  public lastEvent: MatchEvent | null = null;
  private eventSeq = 0;
  private teamAIds: string[];
  private teamBIds: string[];
  private inputs = new Map<string, PlayerInputState>();
  private preWindPlayerIds = new Set<string>();

  constructor(format: MatchFormat, slots: PlayerSlotConfig[]) {
    this.format = format;
    this.players = slots.map((s) => ({
      id: s.id,
      name: s.name,
      side: s.side,
      slotIndex: s.slotIndex,
      isAI: s.isAI,
      difficulty: s.difficulty,
      loadout: s.loadout,
      pos: { x: 0, y: 0, z: s.side === 'A' ? -3.4 : 3.4 },
      vel: { x: 0, y: 0, z: 0 },
      facingYaw: s.side === 'A' ? 0 : Math.PI,
      stamina: STAMINA_CONFIG.MAX,
      staminaTier: 'fresh',
      staminaRegenDelay: 0,
      consecutiveSmashes: 0,
      lastSmashTime: -99,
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
      swingDuration: 0.32,
      swingKind: 'swing_forehand',
      swingHand: 'forehand',
      swingTarget: { x: 0, y: 1.5, z: 0 },
      bufferedShot: null,
      bufferedShotTimer: 0,
      bufferedAimX: 0,
      bufferedAimZ: s.side === 'A' ? 4 : -4,
      bufferedPitch: -0.31,
      bufferedCharge: 0.5,
      animState: 'idle',
      animTime: 0,
      doublesBox: s.slotIndex === 0 ? 'right' : 'left',
    }));

    this.teamAIds = this.players.filter((p) => p.side === 'A').map((p) => p.id);
    this.teamBIds = this.players.filter((p) => p.side === 'B').map((p) => p.id);
    this.score = createInitialScoreState(this.teamAIds, this.teamBIds);

    this.shuttle = {
      pos: { x: 0, y: 1.05, z: -2.5 },
      vel: { x: 0, y: 0, z: 0 },
      dir: { x: 0, y: 0, z: 1 },
      active: false,
      inPlay: false,
      waitingForServe: true,
      isServeShot: false,
      timeSinceHit: 0,
      tumbleSpin: 0,
      lastHitBy: null,
      lastHitSide: null,
      lastShotType: null,
      lastHitSpeedKmh: 0,
      clippedNet: false,
      netFaulted: false,
    };

    this.resetPositionsForServe();
  }

  public setPlayerInput(playerId: string, input: PlayerInputState): void {
    const prev = this.inputs.get(playerId);
    // Preserve ALL unconsumed one-shot actions if a subsequent packet arrives before the next 60Hz tick
    if (prev) {
      input = {
        ...input,
        shotRequest: input.shotRequest ?? prev.shotRequest,
        splitStep: input.splitStep || prev.splitStep,
        lunge: input.lunge || prev.lunge,
        dive: input.dive || prev.dive,
        jump: input.jump || prev.jump,
        cancelCharge: input.cancelCharge || prev.cancelCharge,
      };
    }
    this.inputs.set(playerId, input);
  }

  private emitEvent(
    type: MatchEvent['type'],
    message: string,
    extra: Partial<MatchEvent> = {}
  ): void {
    this.eventSeq += 1;
    this.lastEvent = {
      id: this.eventSeq,
      type,
      message,
      ...extra,
    };
  }

  public resetPositionsForServe(): void {
    for (const p of this.players) {
      const isServer = p.id === this.score.servingPlayerId;
      const isReceiver = p.id === this.score.receivingPlayerId;
      let box = this.score.serviceBox;
      if (this.format === '2v2') {
        const rightId =
          p.side === 'A'
            ? this.score.doublesRightPlayerA
            : this.score.doublesRightPlayerB;
        box = p.id === rightId ? 'right' : 'left';
        p.doublesBox = box;
      } else {
        p.doublesBox = this.score.serviceBox;
      }

      const spawn = getSpawnPositionForBox(
        p.side,
        box,
        isServer,
        isReceiver,
        this.format
      );
      p.pos = { ...spawn };
      p.vel = { x: 0, y: 0, z: 0 };
      p.facingYaw = p.side === 'A' ? 0 : Math.PI;
      p.grounded = true;
      p.lungeTimer = 0;
      p.diveTimer = 0;
      p.diveCooldown = 0;
      p.fatigueTimer = 0;
      p.splitStepTimer = 0;
      p.swingTimer = 0;
      p.consecutiveSmashes = 0;
      p.chargeActive = false;
      p.chargeShotType = null;
      p.chargeHoldTime = 0;
      p.chargeLevel = 0;
      p.chargeZone = 'low';
      p.bufferedShot = null;
      p.bufferedShotTimer = 0;
      p.animState = 'idle';
      // Smooth continuous stamina recovery runs during point_over / interval / pre_serve;
      // add a modest changeover breath recovery on serve reset so transitions feel natural.
      p.stamina = Math.min(STAMINA_CONFIG.MAX, p.stamina + 6);
      p.staminaTier = getStaminaTier(p.stamina);
    }

    const server = this.players.find((p) => p.id === this.score.servingPlayerId);
    if (server) {
      const zForward = server.side === 'A' ? 1 : -1;
      this.shuttle.pos = {
        x: server.pos.x + (server.side === 'A' ? 0.2 : -0.2),
        y: 1.04,
        z: server.pos.z + zForward * 0.36,
      };
      this.shuttle.dir = { x: 0, y: -0.25, z: zForward };
    }
    this.shuttle.vel = { x: 0, y: 0, z: 0 };
    this.shuttle.active = false;
    this.shuttle.inPlay = false;
    this.shuttle.waitingForServe = true;
    this.shuttle.isServeShot = false;
    this.shuttle.timeSinceHit = 0;
    this.shuttle.tumbleSpin = 0;
    this.shuttle.lastHitBy = null;
    this.shuttle.lastHitSide = null;
    this.shuttle.clippedNet = false;
    this.shuttle.netFaulted = false;
    this.phase = 'pre_serve';
    this.phaseTimer = 0.35;
    this.rallyShots = 0;
    this.preWindPlayerIds.clear();

    this.emitEvent(
      'serve_ready',
      `${server?.name ?? 'Player'} to serve (${this.score.pointsA} - ${this.score.pointsB})`,
      { side: this.score.servingSide }
    );
  }

  public step(dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    this.tick += 1;
    this.time += safeDt;

    if (this.phase === 'match_over') {
      return;
    }

    if (this.phase === 'point_over' || this.phase === 'interval') {
      this.phaseTimer -= safeDt;
      // Still gently settle shuttle if falling
      if (this.shuttle.active) {
        stepShuttlePhysics(this.shuttle, safeDt);
      }
      // Update player idle breathing/recovery
      for (const p of this.players) {
        this.updatePlayerMovement(
          p,
          {
            moveX: 0,
            moveZ: 0,
            aimX: 0,
            aimZ: 0,
            sprint: false,
            splitStep: false,
            lunge: false,
            dive: false,
            jump: false,
            shotRequest: null,
            shotCharge: 0,
            seq: 0,
          },
          safeDt,
          true
        );
      }
      if (this.phaseTimer <= 0) {
        this.resetPositionsForServe();
      }
      return;
    }

    // Gather inputs (AI or human)
    const frameInputs = new Map<string, PlayerInputState>();
    for (const p of this.players) {
      if (p.isAI) {
        frameInputs.set(
          p.id,
          computeAIInput(
            p,
            this.players,
            this.shuttle,
            this.phase,
            this.score,
            this.format,
            this.time
          )
        );
      } else {
        const raw = this.inputs.get(p.id) ?? {
          moveX: 0,
          moveZ: 0,
          aimX: 0,
          aimZ: p.side === 'A' ? 4 : -4,
          sprint: false,
          splitStep: false,
          lunge: false,
          dive: false,
          jump: false,
          shotRequest: null,
          shotCharge: 0.5,
          seq: 0,
        };
        frameInputs.set(p.id, raw);
        // Consume one-shot triggers from stored input (preserve chargingShot hold state across ticks!)
        if (raw.shotRequest || raw.splitStep || raw.lunge || raw.dive || raw.jump || raw.cancelCharge) {
          this.inputs.set(p.id, {
            ...raw,
            shotRequest: null,
            splitStep: false,
            lunge: false,
            dive: false,
            jump: false,
            cancelCharge: false,
          });
        }
      }
    }

    // Update players
    for (const p of this.players) {
      const inp = frameInputs.get(p.id)!;
      this.updatePlayerMovement(p, inp, safeDt, false);
    }

    // Pre-serve logic
    if (this.phase === 'pre_serve') {
      this.phaseTimer = Math.max(0, this.phaseTimer - safeDt);
      const server = this.players.find((p) => p.id === this.score.servingPlayerId);
      if (server) {
        const zForward = server.side === 'A' ? 1 : -1;
        this.shuttle.pos = {
          x: server.pos.x + (server.side === 'A' ? 0.2 : -0.2),
          y: 1.04,
          z: server.pos.z + zForward * 0.36,
        };
        const srvInput = frameInputs.get(server.id)!;
        if (this.phaseTimer <= 0 && srvInput.shotRequest) {
          this.executeServe(server, srvInput);
        }
      }
      return;
    }

    // Active rally / serve flight: step shuttle physics and check hits
    const physOutcome = stepShuttlePhysics(this.shuttle, safeDt);

    if (physOutcome.grazedNetTape) {
      this.emitEvent('net_clip', 'Net cord!', {
        pos: { ...this.shuttle.pos },
      });
    }

    if (physOutcome.hitNetSolid) {
      const hitterSide = this.shuttle.lastHitSide ?? 'A';
      const winner: TeamSide = hitterSide === 'A' ? 'B' : 'A';
      this.shuttle.inPlay = false;
      this.shuttle.netFaulted = true;
      this.finishRally(winner, 'Net fault!', 'fault');
      return;
    }

    if (physOutcome.hitFloor && physOutcome.floorPos) {
      this.resolveFloorLanding(physOutcome.floorPos);
      return;
    }

    // Check player swings & shuttle contact
    this.checkPlayerHits(frameInputs);
  }

  private updatePlayerMovement(
    p: PlayerSimState,
    inp: PlayerInputState,
    dt: number,
    frozenOnCourt: boolean
  ): void {
    stepPlayerSimulation(p, inp, dt, frozenOnCourt, {
      phase: this.phase,
      format: this.format,
      score: this.score,
      shuttlePos: this.shuttle.pos,
      shuttleActive: this.shuttle.active,
      shuttleLastHitSide: this.shuttle.lastHitSide,
    });
  }

  private executeServe(server: PlayerSimState, inp: PlayerInputState): void {
    const contactPos = { ...this.shuttle.pos };
    const plan = computeShotPlan(
      server,
      contactPos,
      inp.shotRequest ?? 'serve_low',
      inp.aimX,
      inp.aimZ,
      inp.shotCharge,
      true,
      this.format,
      this.score.serviceBox
    );

    this.shuttle.vel = plan.velocity;
    this.shuttle.active = true;
    this.shuttle.inPlay = true;
    this.shuttle.waitingForServe = false;
    this.shuttle.isServeShot = true;
    this.shuttle.timeSinceHit = 0;
    this.shuttle.tumbleSpin = plan.tumbleSpin;
    this.shuttle.lastHitBy = server.id;
    this.shuttle.lastHitSide = server.side;
    this.shuttle.lastShotType = plan.resolvedType;
    this.shuttle.lastHitSpeedKmh = plan.speedKmh;
    this.shuttle.clippedNet = false;
    this.shuttle.netFaulted = false;

    server.swingKind = plan.swingKind;
    server.swingDuration = 0.36;
    server.swingTimer = 0.36 * 0.72;
    server.swingTarget = contactPos;

    this.phase = 'serve_flight';
    this.rallyShots = 1;
    this.longestRally = Math.max(this.longestRally, this.rallyShots);

    this.emitEvent('hit', `${server.name} serves (${plan.resolvedType === 'serve_flick' ? 'Flick' : 'Low'})`, {
      side: server.side,
      speedKmh: plan.speedKmh,
      shotType: plan.resolvedType,
      pos: contactPos,
    });
  }

  private checkPlayerHits(frameInputs: Map<string, PlayerInputState>): void {
    const shuttle = this.shuttle;
    if (!shuttle.active || !shuttle.inPlay || shuttle.netFaulted) return;

    const shuttleSide: TeamSide = shuttle.pos.z < 0 ? 'A' : 'B';
    // Must have crossed net away from hitter (no double hits)
    if (shuttle.lastHitSide === shuttleSide) return;

    for (const p of this.players) {
      if (this.preWindPlayerIds.has(p.id) && p.swingTimer <= 0) {
        this.preWindPlayerIds.delete(p.id);
      }
    }

    // Sort candidates by closeness to shuttle
    const candidates = this.players
      .filter(
        (p) =>
          p.side === shuttleSide &&
          shuttle.lastHitBy !== p.id &&
          (this.preWindPlayerIds.has(p.id) || (p.isAI ? p.swingTimer <= 0 : p.swingTimer <= 0.08))
      )
      .sort((a, b) => {
        const da = Math.hypot(a.pos.x - shuttle.pos.x, a.pos.z - shuttle.pos.z);
        const db = Math.hypot(b.pos.x - shuttle.pos.x, b.pos.z - shuttle.pos.z);
        return da - db;
      });

    for (const p of candidates) {
      const inp = frameInputs.get(p.id);
      const isDiveAutoNet = p.diveTimer > 0 && !p.isAI && !inp?.shotRequest;
      const activeShot = inp?.shotRequest ?? (isDiveAutoNet ? 'net' : p.bufferedShot);
      if (!activeShot) continue;

      // In 2v2 serve_flight, only the legal diagonal receiver may return the serve
      if (this.phase === 'serve_flight' && p.id !== this.score.receivingPlayerId) {
        continue;
      }

      const isAirborneSmash = !p.grounded && activeShot === 'smash';
      const isNetOrDive = activeShot === 'net' || p.diveTimer > 0;
      const horizDist = Math.hypot(p.pos.x - shuttle.pos.x, p.pos.z - shuttle.pos.z);
      const aiLungeBonus = p.difficulty === 'world_tour' ? 0.48 : p.difficulty === 'national' ? 0.36 : 0.24;
      const maxReach = p.isAI
        ? (isAirborneSmash ? PLAYER_PARAMS.STRIKE_REACH - 0.16 : PLAYER_PARAMS.RACKET_REACH - 0.36) +
          (p.diveTimer > 0
            ? PLAYER_PARAMS.DIVE_EXTRA_REACH
            : p.lungeTimer > 0
            ? aiLungeBonus
            : 0)
        : isNetOrDive
        ? PLAYER_PARAMS.RACKET_REACH +
          (p.diveTimer > 0
            ? PLAYER_PARAMS.DIVE_EXTRA_REACH
            : p.lungeTimer > 0
            ? PLAYER_PARAMS.HUMAN_LUNGE_EXTRA_REACH
            : 0) +
          (p.diveTimer > 0 ? 0.04 : 0.14)
        : (isAirborneSmash ? PLAYER_PARAMS.STRIKE_REACH - 0.14 : PLAYER_PARAMS.STRIKE_REACH) +
          (p.lungeTimer > 0 ? PLAYER_PARAMS.HUMAN_LUNGE_EXTRA_REACH : 0);
      const minY =
        p.diveTimer > 0 || p.lungeTimer > 0
          ? 0.02
          : isAirborneSmash
          ? 0.78
          : 0.08;
      const maxY = isNetOrDive
        ? p.pos.y + PLAYER_PARAMS.MAX_HIT_HEIGHT
        : p.grounded
        ? PLAYER_PARAMS.MAX_STANDING_HIT_HEIGHT
        : p.pos.y + PLAYER_PARAMS.MAX_AIRBORNE_HIT_HEIGHT;

      // Pre-arrival backswing windup for human inputs only (AI hits cleanly on arrival so it never whiffs into a double swing)
      if (
        !p.isAI &&
        horizDist > maxReach &&
        horizDist <= maxReach + 0.55 &&
        shuttle.pos.y >= minY &&
        shuttle.pos.y <= maxY + 0.35
      ) {
        const { localFwd, localRight } = getShuttleLocalCoords(p.pos, p.facingYaw, shuttle.pos);
        if (
          localFwd > -0.25 &&
          canShotReachShuttleSide(activeShot, localRight, localFwd, shuttle.pos.y, p.lungeTimer > 0, !p.grounded)
        ) {
          if (!this.preWindPlayerIds.has(p.id) && p.swingTimer <= 0.04) {
            const dryKind = mapShotToDrySwing(activeShot);
            p.swingKind = dryKind;
            p.swingHand = dryKind === 'swing_backhand' ? 'backhand' : 'forehand';
            p.swingDuration =
              dryKind === 'swing_smash' || dryKind === 'swing_backhand' ? 0.44 : 0.34;
            p.swingTimer = p.swingDuration;
            p.swingTarget = { ...shuttle.pos };
            this.preWindPlayerIds.add(p.id);
          } else if (this.preWindPlayerIds.has(p.id)) {
            p.swingTarget = { ...shuttle.pos };
          }
        }
      }

      if (horizDist <= maxReach && shuttle.pos.y >= minY && shuttle.pos.y <= maxY) {
        // Biomechanical side-reach validation:
        // e.g. Backhand swings on the player's LEFT side — if shuttle is on the RIGHT side, it MUST NOT hit!
        const { localFwd, localRight } = getShuttleLocalCoords(p.pos, p.facingYaw, shuttle.pos);
        if (p.diveTimer > 0 && localFwd < -0.45) {
          continue;
        }
        if (!canShotReachShuttleSide(activeShot, localRight, localFwd, shuttle.pos.y, p.lungeTimer > 0, !p.grounded)) {
          // If the human player actively triggered this wrong-side swing, play the visual whiff swing on that side
          if (!p.isAI && inp?.shotRequest && p.swingTimer <= 0.04) {
            const dryKind = mapShotToDrySwing(inp.shotRequest);
            p.swingKind = dryKind;
            p.swingHand = dryKind === 'swing_backhand' ? 'backhand' : 'forehand';
            p.swingDuration =
              dryKind === 'swing_smash' || dryKind === 'swing_backhand' ? 0.44 : 0.32;
            p.swingTimer = p.swingDuration;
            p.bufferedShot = null;
            p.bufferedShotTimer = 0;
          }
          continue;
        }

        const contactPos = { ...shuttle.pos };
        const aimX = inp?.shotRequest ? inp.aimX : p.bufferedAimX;
        const aimZ = inp?.shotRequest ? inp.aimZ : p.bufferedAimZ;
        const pitch = isDiveAutoNet
          ? -0.31
          : inp?.shotRequest
          ? (inp.lookPitch ?? -0.31)
          : p.bufferedPitch;
        const charge = isDiveAutoNet
          ? 0.48
          : !p.isAI
          ? p.bufferedCharge
          : Math.max(0, Math.min(1, inp?.shotCharge ?? 0.58));
        const plan = computeShotPlan(
          p,
          contactPos,
          activeShot,
          aimX,
          aimZ,
          charge,
          false,
          this.format,
          undefined,
          pitch
        );
        p.bufferedShot = null;
        p.bufferedShotTimer = 0;

        // Track consecutive smash escalation (anti-spam via real physical exhaustion, NOT artificial cooldowns!)
        if (plan.resolvedType === 'smash') {
          if (this.time - p.lastSmashTime <= STAMINA_CONFIG.CONSECUTIVE_SMASH_WINDOW_SEC) {
            p.consecutiveSmashes += 1;
          } else {
            p.consecutiveSmashes = 0;
          }
          p.lastSmashTime = this.time;
        } else {
          p.consecutiveSmashes = 0;
        }

        // Deduct authoritative shot stamina cost identically for human & AI!
        const shotCost = getShotStaminaCost(
          plan.resolvedType,
          !p.grounded,
          plan.chargeZone,
          p.stamina,
          p.consecutiveSmashes
        );
        p.stamina = Math.max(0, p.stamina - shotCost);
        p.staminaTier = getStaminaTier(p.stamina);
        p.staminaRegenDelay = STAMINA_CONFIG.REGEN_DELAY_AFTER_ACTION_SEC;

        shuttle.vel = plan.velocity;
        shuttle.timeSinceHit = 0;
        shuttle.tumbleSpin = plan.tumbleSpin;
        shuttle.lastHitBy = p.id;
        shuttle.lastHitSide = p.side;
        shuttle.lastShotType = plan.resolvedType;
        shuttle.lastHitSpeedKmh = plan.speedKmh;
        shuttle.isServeShot = false;
        shuttle.clippedNet = false;
        shuttle.netFaulted = false;

        const prevWasPreWind = this.preWindPlayerIds.delete(p.id);
        const prevPreProg =
          prevWasPreWind && p.swingDuration > 0
            ? Math.max(0, Math.min(0.32, 1 - p.swingTimer / p.swingDuration))
            : 0;
        const hitStaminaFx = getStaminaEffects(p.stamina);
        const overchargeRecovMult = plan.chargeZone === 'overcharged' ? 1.12 : 1.0;
        const baseSwingDur =
          plan.resolvedType === 'smash'
            ? 0.44
            : plan.resolvedType === 'backhand'
            ? 0.44
            : plan.resolvedType === 'clear'
            ? 0.40
            : plan.resolvedType === 'lift'
            ? 0.38
            : plan.resolvedType === 'drop'
            ? 0.34
            : plan.resolvedType === 'drive'
            ? 0.25
            : 0.29;
        const contactEntryProg = Math.max(
          prevPreProg,
          plan.resolvedType === 'drive' || plan.resolvedType === 'net' ? 0.22 : 0.27
        );
        p.swingKind = plan.swingKind;
        p.swingHand = plan.swingKind === 'swing_backhand' ? 'backhand' : 'forehand';
        p.swingDuration = baseSwingDur * hitStaminaFx.recoveryDelayMult * overchargeRecovMult;
        p.swingTimer = p.swingDuration * (1 - contactEntryProg);
        p.swingTarget = contactPos;

        this.phase = 'rally';
        this.rallyShots += 1;
        this.longestRally = Math.max(this.longestRally, this.rallyShots);
        if (plan.resolvedType === 'smash') {
          this.fastestSmashKmh = Math.max(this.fastestSmashKmh, plan.speedKmh);
        }

        const SHOT_LABELS: Record<string, string> = {
          smash: 'Overhead Smash',
          forehand: 'Forehand',
          clear: 'High Clear',
          lift: 'Underhand Lift',
          drop: 'Drop Shot',
          net: 'Net Hairpin',
          drive: 'Flat Drive',
          backhand: 'Backhand',
          serve_low: 'Short Serve',
          serve_flick: 'Long Serve',
        };
        const label =
          activeShot === 'smash' && plan.resolvedType !== 'smash'
            ? 'Exhausted Return'
            : SHOT_LABELS[plan.resolvedType] ??
              plan.resolvedType.charAt(0).toUpperCase() + plan.resolvedType.slice(1);
        this.emitEvent('hit', `${label}! ${plan.speedKmh} km/h`, {
          side: p.side,
          speedKmh: plan.speedKmh,
          shotType: plan.resolvedType,
          chargeLevel: charge,
          chargeZone: plan.chargeZone,
          isPerfectTiming: plan.isPerfectTiming,
          pos: contactPos,
        });
        return;
      }
    }
  }

  private resolveFloorLanding(floorPos: { x: number; y: number; z: number }): void {
    const landingSide: TeamSide = floorPos.z < 0 ? 'A' : 'B';
    const hitterSide = this.shuttle.lastHitSide ?? 'A';

    // If shuttle fell on the hitter's own side (e.g., grazed net and dropped back)
    if (landingSide === hitterSide) {
      const winner: TeamSide = hitterSide === 'A' ? 'B' : 'A';
      this.finishRally(winner, 'Fault — failed to cross net', 'fault');
      return;
    }

    if (this.phase === 'serve_flight' || this.shuttle.isServeShot) {
      const serveBounds = getServiceTargetBounds(
        this.score.servingSide,
        this.score.serviceBox,
        this.format
      );
      const inBox = isPointInBounds(floorPos, serveBounds);
      if (inBox) {
        this.finishRally(this.score.servingSide, 'Service Ace — IN!', 'in');
      } else {
        const opp: TeamSide = this.score.servingSide === 'A' ? 'B' : 'A';
        this.finishRally(opp, 'Service Fault — OUT!', 'out');
      }
      return;
    }

    const rallyBounds = getRallySideBounds(landingSide, this.format);
    const isIn = isPointInBounds(floorPos, rallyBounds);
    if (isIn) {
      this.finishRally(hitterSide, 'IN! Point scored', 'in');
    } else {
      const opp: TeamSide = hitterSide === 'A' ? 'B' : 'A';
      this.finishRally(opp, 'OUT!', 'out');
    }
  }

  private finishRally(
    winner: TeamSide,
    reason: string,
    callType: 'in' | 'out' | 'fault'
  ): void {
    const outcome = awardRallyPoint(
      this.score,
      winner,
      this.format,
      this.teamAIds,
      this.teamBIds
    );

    if (outcome.matchWonBy) {
      this.phase = 'match_over';
      this.phaseTimer = 0;
      this.emitEvent(
        'match_won',
        `${reason} — Team ${outcome.matchWonBy} wins the match!`,
        { side: outcome.matchWonBy }
      );
    } else if (outcome.gameWonBy) {
      this.phase = 'interval';
      this.phaseTimer = 2.6;
      this.emitEvent(
        'game_won',
        `${reason} — Team ${outcome.gameWonBy} takes Game ${this.score.currentGame - 1}! Changing ends`,
        { side: outcome.gameWonBy }
      );
    } else {
      this.phase = 'point_over';
      this.phaseTimer = 1.45;
      this.emitEvent(
        callType,
        `${reason} (${this.score.pointsA} - ${this.score.pointsB})`,
        { side: winner }
      );
    }
  }

  public forfeitMatch(playerId: string): boolean {
    if (this.phase === 'match_over') return false;
    const forfeiter = this.players.find((p) => p.id === playerId);
    if (!forfeiter) return false;
    const winnerSide: TeamSide = forfeiter.side === 'A' ? 'B' : 'A';
    if (winnerSide === 'A') {
      this.score.gamesA = Math.max(2, this.score.gamesA);
    } else {
      this.score.gamesB = Math.max(2, this.score.gamesB);
    }
    this.phase = 'match_over';
    this.phaseTimer = 0;
    this.shuttle.active = false;
    this.shuttle.inPlay = false;
    this.emitEvent(
      'match_won',
      `${forfeiter.name} forfeited — Team ${winnerSide} wins!`,
      { side: winnerSide }
    );
    return true;
  }

  public getSnapshot(): MatchSnapshot {
    return {
      tick: this.tick,
      time: this.time,
      format: this.format,
      phase: this.phase,
      phaseTimer: this.phaseTimer,
      rallyShots: this.rallyShots,
      longestRally: this.longestRally,
      fastestSmashKmh: this.fastestSmashKmh,
      players: this.players.map((p) => ({
        ...p,
        pos: { ...p.pos },
        vel: { ...p.vel },
        swingTarget: { ...p.swingTarget },
      })),
      shuttle: {
        ...this.shuttle,
        pos: { ...this.shuttle.pos },
        vel: { ...this.shuttle.vel },
        dir: { ...this.shuttle.dir },
      },
      score: {
        ...this.score,
        gameHistory: [...this.score.gameHistory],
      },
      lastEvent: this.lastEvent ? { ...this.lastEvent } : null,
    };
  }
}
