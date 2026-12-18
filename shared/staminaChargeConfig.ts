import type { ShotType } from './types.ts';

export type ChargeZone = 'low' | 'optimal' | 'overcharged';
export type StaminaTier = 'fresh' | 'normal' | 'fatigued' | 'exhausted';

export interface ShotChargeProfile {
  /** Whether this shot supports hold-to-charge power modulation */
  chargeable: boolean;
  /** Seconds to charge from 0% to 100% under fixed simulation time */
  chargeTimeSec: number;
  /** Default charge level on an instant quick-tap (< 75ms hold) */
  quickTapCharge: number;
  /** Human-readable HUD label for the power meter */
  label: string;
}

export interface StaminaTierEffects {
  tier: StaminaTier;
  label: string;
  speedMult: number;
  accelMult: number;
  jumpMult: number;
  powerMult: number;
  smashPowerMult: number;
  chargeSpeedMult: number;
  errorSpreadMult: number;
  recoveryDelayMult: number;
  costMult: number;
}

/**
 * Configurable shot power meter zone boundaries (0..1).
 *  - 0.00..0.35: LOW POWER
 *  - 0.35..0.80: OPTIMAL POWER (sweet spot: 0.54..0.76 -> PERFECT TIMING)
 *  - 0.80..1.00: OVERCHARGED (risk/reward trade-off)
 */
export const CHARGE_ZONES = {
  LOW_MAX: 0.35,
  OPTIMAL_MAX: 0.80,
  OVERCHARGE_MAX: 1.0,
  PERFECT_MIN: 0.54,
  PERFECT_MAX: 0.76,
  /** Hold threshold below which a reflex press counts as a quick-tap */
  QUICK_TAP_THRESHOLD_SEC: 0.075,
  /** Brief HUD display duration after releasing a charged shot */
  RELEASE_FEEDBACK_SEC: 0.85,
} as const;

/**
 * Shot-specific charging windows & behavior rules.
 * Serves remain uncharged to preserve legal BWF serve trajectories.
 */
export const SHOT_CHARGE_PROFILES: Record<ShotType, ShotChargeProfile> = {
  smash: { chargeable: true, chargeTimeSec: 0.62, quickTapCharge: 0.42, label: 'SMASH' },
  forehand: { chargeable: true, chargeTimeSec: 0.52, quickTapCharge: 0.34, label: 'FOREHAND' },
  clear: { chargeable: true, chargeTimeSec: 0.58, quickTapCharge: 0.45, label: 'CLEAR' },
  lift: { chargeable: true, chargeTimeSec: 0.54, quickTapCharge: 0.44, label: 'LIFT' },
  drive: { chargeable: true, chargeTimeSec: 0.38, quickTapCharge: 0.46, label: 'DRIVE' },
  drop: { chargeable: true, chargeTimeSec: 0.42, quickTapCharge: 0.48, label: 'DROP SHOT' },
  net: { chargeable: true, chargeTimeSec: 0.32, quickTapCharge: 0.50, label: 'NET SHOT' },
  backhand: { chargeable: true, chargeTimeSec: 0.50, quickTapCharge: 0.40, label: 'BACKHAND' },
  auto: { chargeable: true, chargeTimeSec: 0.50, quickTapCharge: 0.46, label: 'STROKE' },
  serve_low: { chargeable: false, chargeTimeSec: 0.1, quickTapCharge: 0.5, label: 'SHORT SERVE' },
  serve_flick: { chargeable: false, chargeTimeSec: 0.1, quickTapCharge: 0.5, label: 'LONG SERVE' },
};

/**
 * Configurable physical stamina costs & regeneration rates.
 * Every player (human and AI) uses the exact same costs and regeneration rules.
 */
export const STAMINA_CONFIG = {
  MAX: 100,

  // Continuous movement costs (units per second)
  MOVE_NORMAL_PER_SEC: 0.45,
  SPRINT_PER_SEC: 1.15,

  // Discrete action & shot costs (units)
  COST_DRIVE: 2.0,
  COST_NET: 2.0,
  COST_DROP: 2.0,
  COST_CLEAR: 3.0,
  COST_LIFT: 3.0,
  COST_BACKHAND: 3.0,
  COST_SMASH: 5.0,
  COST_JUMP: 3.5, // Jump takeoff (3.5) + airborne smash (5.5) = 9.0 total Jump Smash cost!
  COST_JUMP_SMASH_HIT: 5.5,
  COST_DIVE: 10.0,
  COST_LUNGE: 2.5,
  COST_SPLIT_STEP: 1.2,

  // Risk/anti-spam scaling multipliers
  OVERCHARGE_COST_MULT: 1.38,
  CONSECUTIVE_SMASH_WINDOW_SEC: 3.2,
  CONSECUTIVE_SMASH_COST_STEP: 0.24, // +24% cost per chained smash within window
  CONSECUTIVE_SMASH_MAX_STACK: 4,

  // Stamina regeneration rates (units per second)
  REGEN_IN_RALLY_IDLE: 2.3, // when planted/recovering during rally
  REGEN_IN_RALLY_SLOW_MOVE: 0.55, // tiny regen only if drifting slowly (prevents regen while constantly running)
  REGEN_BETWEEN_RALLIES: 10.5, // smooth recovery between points / pre-serve / interval
  REGEN_DELAY_AFTER_ACTION_SEC: 0.45,
  // Below this stamina threshold, player is too gassed to execute a real power smash (downgrades to weak defensive return)
  SMASH_MIN_STAMINA: 12,
} as const;

export const STAMINA_TIERS: Record<StaminaTier, StaminaTierEffects> = {
  fresh: {
    tier: 'fresh',
    label: 'FRESH',
    speedMult: 1.0,
    accelMult: 1.0,
    jumpMult: 1.0,
    powerMult: 1.0,
    smashPowerMult: 1.0,
    chargeSpeedMult: 1.0,
    errorSpreadMult: 1.0,
    recoveryDelayMult: 1.0,
    costMult: 1.0,
  },
  normal: {
    tier: 'normal',
    label: 'NORMAL',
    speedMult: 0.97,
    accelMult: 0.94,
    jumpMult: 0.96,
    powerMult: 0.95,
    smashPowerMult: 0.92,
    chargeSpeedMult: 0.90,
    errorSpreadMult: 1.14,
    recoveryDelayMult: 1.08,
    costMult: 1.08,
  },
  fatigued: {
    tier: 'fatigued',
    label: 'FATIGUED',
    speedMult: 0.90,
    accelMult: 0.84,
    jumpMult: 0.86,
    powerMult: 0.83,
    smashPowerMult: 0.76,
    chargeSpeedMult: 0.74,
    errorSpreadMult: 1.48,
    recoveryDelayMult: 1.22,
    costMult: 1.18,
  },
  exhausted: {
    tier: 'exhausted',
    label: 'EXHAUSTED',
    speedMult: 0.80,
    accelMult: 0.72,
    jumpMult: 0.72,
    powerMult: 0.70,
    smashPowerMult: 0.56,
    chargeSpeedMult: 0.54,
    errorSpreadMult: 2.0,
    recoveryDelayMult: 1.38,
    costMult: 1.28,
  },
};

/**
 * Computes the maximum charge percentage (0..1) a player can physically reach
 * given their current stamina. Tired players visibly cap out before full power!
 */
export function getMaxChargeCap(stamina: number, shotType: ShotType | null): number {
  const s = Math.max(0, Math.min(STAMINA_CONFIG.MAX, stamina));
  const isSmash = shotType === 'smash';
  if (s >= 60) return 1.0;
  if (s >= 25) {
    const t = (s - 25) / 35; // 0 at 25%, 1 at 60%
    const lowFloor = isSmash ? 0.70 : 0.78;
    return lowFloor + t * (1.0 - lowFloor);
  }
  // Exhausted (0..25%): steep physical ceiling — near-zero stamina cannot charge past low power!
  const t = s / 25;
  const zeroFloor = isSmash ? 0.30 : 0.38;
  const ceiling25 = isSmash ? 0.70 : 0.78;
  return zeroFloor + t * (ceiling25 - zeroFloor);
}

export function getChargeZone(charge: number): ChargeZone {
  const c = Math.max(0, Math.min(1, charge));
  if (c < CHARGE_ZONES.LOW_MAX) return 'low';
  if (c <= CHARGE_ZONES.OPTIMAL_MAX) return 'optimal';
  return 'overcharged';
}

export function isPerfectCharge(charge: number): boolean {
  return charge >= CHARGE_ZONES.PERFECT_MIN && charge <= CHARGE_ZONES.PERFECT_MAX;
}

export function getStaminaTier(stamina: number): StaminaTier {
  if (stamina >= 75) return 'fresh';
  if (stamina >= 50) return 'normal';
  if (stamina >= 25) return 'fatigued';
  return 'exhausted';
}

export function getStaminaEffects(stamina: number): StaminaTierEffects {
  return STAMINA_TIERS[getStaminaTier(stamina)];
}

export function getShotStaminaCost(
  resolvedShot: Exclude<ShotType, 'auto'>,
  isAirborne: boolean,
  chargeZone: ChargeZone,
  stamina: number,
  consecutiveSmashes: number
): number {
  let base = 0;
  switch (resolvedShot) {
    case 'smash':
      base = isAirborne ? STAMINA_CONFIG.COST_JUMP_SMASH_HIT : STAMINA_CONFIG.COST_SMASH;
      break;
    case 'clear':
      base = STAMINA_CONFIG.COST_CLEAR;
      break;
    case 'lift':
      base = STAMINA_CONFIG.COST_LIFT;
      break;
    case 'backhand':
      base = STAMINA_CONFIG.COST_BACKHAND;
      break;
    case 'forehand':
      base = 2.5;
      break;
    case 'drive':
      base = STAMINA_CONFIG.COST_DRIVE;
      break;
    case 'drop':
      base = STAMINA_CONFIG.COST_DROP;
      break;
    case 'net':
      base = STAMINA_CONFIG.COST_NET;
      break;
    case 'serve_low':
    case 'serve_flick':
      return 0;
  }

  const tierFx = getStaminaEffects(stamina);
  let mult = tierFx.costMult;
  if (chargeZone === 'overcharged') {
    mult *= STAMINA_CONFIG.OVERCHARGE_COST_MULT;
  }
  if (resolvedShot === 'smash' && consecutiveSmashes > 0) {
    const stack = Math.min(STAMINA_CONFIG.CONSECUTIVE_SMASH_MAX_STACK, consecutiveSmashes);
    mult *= 1 + stack * STAMINA_CONFIG.CONSECUTIVE_SMASH_COST_STEP;
  }
  return base * mult;
}
