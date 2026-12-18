// Official BWF Court Dimensions (meters) & Realistic Shuttlecock Aerodynamics

export const COURT = {
  LENGTH: 13.4,
  HALF_LENGTH: 6.7,
  DOUBLES_WIDTH: 6.1,
  DOUBLES_HALF_WIDTH: 3.05,
  SINGLES_WIDTH: 5.18,
  SINGLES_HALF_WIDTH: 2.59,
  SHORT_SERVICE_LINE: 1.98, // from net
  DOUBLES_LONG_SERVICE_OFFSET: 0.76, // inside back boundary
  DOUBLES_LONG_SERVICE_Z: 6.7 - 0.76, // 5.94m from net
  LINE_WIDTH: 0.04,
  NET_POST_HEIGHT: 1.55,
  NET_CENTER_HEIGHT: 1.524,
  NET_BOTTOM_HEIGHT: 0.76,
  NET_TAPE_HEIGHT: 0.075,
  SURROUND_HALF_X: 5.2,
  SURROUND_HALF_Z: 9.2,
} as const;

export const PHYSICS = {
  GRAVITY: 9.81,
  SHUTTLE_MASS: 0.005, // 5.0 grams
  AIR_DENSITY: 1.2, // kg/m^3
  // C_D * A tuned so U_f = sqrt(2*m*g/(rho*Cd*A)) ~= 7.5 m/s and L = 2*m/(rho*Cd*A) ~= 5.75m
  SHUTTLE_DRAG_FACTOR: 0.00145, // C_D * A (m^2)
  SHUTTLE_RADIUS: 0.033, // skirt/cork effective collision radius
  SHUTTLE_CORK_RADIUS: 0.014, // line-touch ground radius
  FLIP_DURATION: 0.028, // ~28ms turnaround window after racket impact
  FLIP_DRAG_MULTIPLIER: 1.85, // extra drag during flip phase
  TUMBLE_DRAG_MULTIPLIER: 1.22, // slight extra drag on sliced/tumbling net shots
  SUBSTEP_DT: 1 / 240,
  NET_GRAZE_WINDOW: 0.045, // top tape graze threshold
} as const;

export const PLAYER_PARAMS = {
  HEIGHT: 1.78,
  SHOULDER_HEIGHT: 1.46,
  WAIST_HEIGHT: 1.05, // BWF 1.15m max fixed-height / ribcage serve rule approximation
  MAX_SERVE_HEIGHT: 1.15, // BWF fixed service height rule (1.15m from court surface)
  BASE_SPEED: 4.55, // m/s regular court glide
  SPRINT_SPEED: 6.05, // m/s urgent sprint
  SPLIT_STEP_BOOST: 1.32, // burst multiplier after a well-timed split-step
  SPLIT_STEP_DURATION: 0.16,
  SPLIT_STEP_WINDOW: 0.36,
  SPLIT_STEP_COOLDOWN: 0.65,
  ACCEL: 24.0, // m/s^2 responsive athletic push-off
  DECEL: 19.5, // m/s^2 plant & brake inertia
  JUMP_VELOCITY: 5.1, // m/s vertical jump for jump smash
  LUNGE_SPEED: 7.8, // m/s burst toward front, mid, or back-court defensive reach
  LUNGE_DURATION: 0.62, // reach in, hold right-knee-down extension for manual lob/drive, then push back
  DIVE_SPEED: 9.8, // m/s explosive full-body low dive launch for far saves
  DIVE_DURATION: 0.78, // full-body drop, court slide, and push-up recovery
  DIVE_COOLDOWN: 3.2,
  DIVE_FATIGUE_DURATION: 2.8, // post-dive fatigue window (slower movement, delayed regen)
  FATIGUE_SPEED_MULT: 0.64, // movement speed right after getting up from a dive
  FATIGUE_REGEN_MULT: 0.25, // stamina recovery rate while catching breath
  DIVE_EXTRA_REACH: 0.30,
  DIVE_MAX_NET_DIST: 2.65, // diving saves only operate close to the net (forecourt zone)
  DIVE_TRIGGER_MAX_DIST: 3.25, // max distance from shuttle to initiate a forecourt dive
  DIVE_TRIGGER_MAX_PLAYER_Z: 4.35, // disallow diving from deep back court
  STAMINA_MAX: 100,
  STAMINA_DRAIN_SPRINT: 18,
  STAMINA_DRAIN_JUMP: 12,
  STAMINA_DRAIN_LUNGE: 7,
  STAMINA_DRAIN_DIVE: 32,
  STAMINA_REGEN: 15,
  RACKET_REACH: 1.48, // generous horizontal reach preserved for forecourt netting & dives
  STRIKE_REACH: 1.26, // tightened horizontal reach for overhead smashes, drives, clears, drops & backhands
  HUMAN_LUNGE_EXTRA_REACH: 0.86, // generous extra reach when lunging so mid/back-court drives & lobs connect forgivingly
  SWING_BUFFER_WINDOW: 0.18, // 180ms buffer for net/dive plays
  STRIKE_BUFFER_WINDOW: 0.12, // tighter 120ms timing window for non-net strokes
  MAX_STANDING_HIT_HEIGHT: 2.74, // realistic flat-footed overhead reach (~2.74m); higher shuttles require jumping or waiting
  MAX_AIRBORNE_HIT_HEIGHT: 2.78, // added onto player jump elevation (pos.y) for high jump smashes
  MAX_HIT_HEIGHT: 3.3, // max overall contact ceiling (net/dive/reference)
} as const;

export const BWF_RULES = {
  POINTS_TO_WIN: 21,
  DEUCE_START: 20,
  MAX_POINTS: 30,
  GAMES_TO_WIN_MATCH: 2, // Best of 3
  INTERVAL_POINT: 11,
} as const;

export interface RacketCatalogItem {
  id: string;
  name: string;
  brand: string;
  price: number;
  frameColor: string;
  accentColor: string;
  gripColor: string;
  powerBonus: number; // multiplier around 1.0
  controlBonus: number; // multiplier around 1.0
  speedBonus: number; // swing/recovery responsiveness
  description: string;
}

export const RACKET_CATALOG: RacketCatalogItem[] = [
  {
    id: 'aero-club',
    name: 'AeroStrike 70',
    brand: 'ShuttleLab',
    price: 0,
    frameColor: '#1e293b',
    accentColor: '#38bdf8',
    gripColor: '#f8fafc',
    powerBonus: 1.0,
    controlBonus: 1.0,
    speedBonus: 1.0,
    description: 'Balanced all-around frame for crisp clears and steady net play.',
  },
  {
    id: 'voltric-pro',
    name: 'Go Smash Pro',
    brand: 'Kuroda',
    price: 450,
    frameColor: '#111827',
    accentColor: '#ef4444',
    gripColor: '#fde047',
    powerBonus: 1.06,
    controlBonus: 0.97,
    speedBonus: 0.98,
    description: 'Head-heavy offensive racket built for thunderous jump smashes.',
  },
  {
    id: 'feather-touch',
    name: 'NanoLight 99',
    brand: 'Veloce',
    price: 400,
    frameColor: '#0f172a',
    accentColor: '#10b981',
    gripColor: '#e2e8f0',
    powerBonus: 0.96,
    controlBonus: 1.07,
    speedBonus: 1.06,
    description: 'Ultra-maneuverable frame for rapid doubles drives and tight tumbling net shots.',
  },
  {
    id: 'imperial-gold',
    name: 'Imperial 100X',
    brand: 'Aurelia',
    price: 900,
    frameColor: '#18181b',
    accentColor: '#f59e0b',
    gripColor: '#18181b',
    powerBonus: 1.05,
    controlBonus: 1.05,
    speedBonus: 1.04,
    description: 'Tournament flagship frame combining explosive repulsion with surgical control.',
  },
];

export interface OutfitPreset {
  id: string;
  name: string;
  price: number;
  jerseyColor: string;
  shortsColor: string;
  shoeColor: string;
  accentColor: string;
}

export const OUTFIT_CATALOG: OutfitPreset[] = [
  {
    id: 'national-azure',
    name: 'National Azure',
    price: 0,
    jerseyColor: '#1d4ed8',
    shortsColor: '#0f172a',
    shoeColor: '#f8fafc',
    accentColor: '#38bdf8',
  },
  {
    id: 'crimson-storm',
    name: 'Crimson Storm',
    price: 0,
    jerseyColor: '#dc2626',
    shortsColor: '#18181b',
    shoeColor: '#fef08a',
    accentColor: '#f87171',
  },
  {
    id: 'emerald-open',
    name: 'Emerald Open',
    price: 250,
    jerseyColor: '#059669',
    shortsColor: '#111827',
    shoeColor: '#f1f5f9',
    accentColor: '#34d399',
  },
  {
    id: 'obsidian-gold',
    name: 'Obsidian Gold',
    price: 600,
    jerseyColor: '#18181b',
    shortsColor: '#09090b',
    shoeColor: '#f59e0b',
    accentColor: '#fbbf24',
  },
];
