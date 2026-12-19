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
  NET_GRAZE_WINDOW: 0.020, // crisp thin top-tape cord graze (~2cm); deeper hits catch the net mesh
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

export type KitPatternStyle =
  | 'shoulder_slash'
  | 'blade_trim'
  | 'chevron'
  | 'crown_yoke'
  | 'speed_panel'
  | 'split_pro';

export interface OutfitPreset {
  id: string;
  name: string;
  series: string;
  price: number;
  jerseyColor: string;
  secondaryColor: string;
  shortsColor: string;
  shoeColor: string;
  accentColor: string;
  pattern: KitPatternStyle;
}

export const OUTFIT_CATALOG: OutfitPreset[] = [
  {
    id: 'national-azure',
    name: 'Pro Royal',
    series: 'All-England Tour',
    price: 0,
    jerseyColor: '#1646b8',
    secondaryColor: '#0c1a3d',
    shortsColor: '#0f172a',
    shoeColor: '#f1f5f9',
    accentColor: '#38bdf8',
    pattern: 'shoulder_slash',
  },
  {
    id: 'alpine-white',
    name: 'Champ White',
    series: 'Finals Heritage',
    price: 0,
    jerseyColor: '#eef2f7',
    secondaryColor: '#0d3b30',
    shortsColor: '#131922',
    shoeColor: '#f1f5f9',
    accentColor: '#00b98a',
    pattern: 'blade_trim',
  },
  {
    id: 'crimson-storm',
    name: 'Tokyo Scarlet',
    series: 'Sunrise Elite',
    price: 0,
    jerseyColor: '#c81e2b',
    secondaryColor: '#141720',
    shortsColor: '#11141b',
    shoeColor: '#eaeff5',
    accentColor: '#f8fafc',
    pattern: 'chevron',
  },
  {
    id: 'obsidian-gold',
    name: 'Obsidian 24K',
    series: 'World Finals',
    price: 600,
    jerseyColor: '#171a22',
    secondaryColor: '#0a0c11',
    shortsColor: '#0c0f15',
    shoeColor: '#14161c',
    accentColor: '#eab308',
    pattern: 'crown_yoke',
  },
  {
    id: 'emerald-open',
    name: 'Jakarta Emerald',
    series: 'Super 1000',
    price: 250,
    jerseyColor: '#067a5f',
    secondaryColor: '#0b2236',
    shortsColor: '#0f172a',
    shoeColor: '#151a24',
    accentColor: '#34d399',
    pattern: 'speed_panel',
  },
  {
    id: 'cobalt-volt',
    name: 'Seoul Cobalt',
    series: 'Masters Edition',
    price: 350,
    jerseyColor: '#131e36',
    secondaryColor: '#2563eb',
    shortsColor: '#0e131e',
    shoeColor: '#122146',
    accentColor: '#f59e0b',
    pattern: 'split_pro',
  },
];

export interface ShoePreset {
  id: string;
  name: string;
  tag: string;
  upperColor: string;
  cageColor: string;
  accentColor: string;
  soleColor: string;
}

export const SHOE_CATALOG: ShoePreset[] = [
  {
    id: 'cloud-gum',
    name: 'Cloud Gum 65',
    tag: 'White / Gum Sole',
    upperColor: '#f1f5f9',
    cageColor: '#1e293b',
    accentColor: '#00b98a',
    soleColor: '#9a5a22',
  },
  {
    id: 'aero-emerald',
    name: 'Aero Claw Mint',
    tag: 'Carbon / Emerald',
    upperColor: '#151a24',
    cageColor: '#0b3d33',
    accentColor: '#00e5a8',
    soleColor: '#8c5220',
  },
  {
    id: 'crimson-blade',
    name: 'Strike Scarlet',
    tag: 'Pearl / Crimson',
    upperColor: '#eaeff5',
    cageColor: '#b91c1c',
    accentColor: '#f87171',
    soleColor: '#9a5a22',
  },
  {
    id: 'royal-cushion',
    name: 'Power Royal',
    tag: 'Ink / Cobalt',
    upperColor: '#122146',
    cageColor: '#2563eb',
    accentColor: '#38bdf8',
    soleColor: '#8c5220',
  },
  {
    id: 'obsidian-amber',
    name: '24K Finals Pro',
    tag: 'Onyx / Tour Gold',
    upperColor: '#14161c',
    cageColor: '#27272a',
    accentColor: '#f59e0b',
    soleColor: '#9a5a22',
  },
  {
    id: 'velocity-lime',
    name: 'Velocity Ice',
    tag: 'Slate / Frost Sole',
    upperColor: '#252b36',
    cageColor: '#111827',
    accentColor: '#a3e635',
    soleColor: '#9fb1c4',
  },
];

export interface FacePreset {
  id: string;
  name: string;
  tag: string;
  jawWidth: number;
  chinLength: number;
  cheekFullness: number;
  browStrength: number;
  contourDepth: number;
  cheekWarmth: number;
  browDensity: number;
  lipRichness: number;
}

export const FACE_CATALOG: FacePreset[] = [
  {
    id: 'classic-pro',
    name: 'All-Rounder',
    tag: 'Balanced Pro',
    jawWidth: 0.0,
    chinLength: 0.0,
    cheekFullness: 0.0,
    browStrength: 0.15,
    contourDepth: 0.25,
    cheekWarmth: 0.22,
    browDensity: 0.35,
    lipRichness: 0.22,
  },
  {
    id: 'sharp-striker',
    name: 'Chiseled Ace',
    tag: 'Defined Jaw',
    jawWidth: -0.0022,
    chinLength: 0.0018,
    cheekFullness: -0.0018,
    browStrength: 0.38,
    contourDepth: 0.68,
    cheekWarmth: 0.16,
    browDensity: 0.58,
    lipRichness: 0.18,
  },
  {
    id: 'youth-phenom',
    name: 'Rising Star',
    tag: 'Youthful',
    jawWidth: -0.0012,
    chinLength: -0.0012,
    cheekFullness: 0.0016,
    browStrength: 0.0,
    contourDepth: 0.10,
    cheekWarmth: 0.38,
    browDensity: 0.20,
    lipRichness: 0.32,
  },
  {
    id: 'veteran-ace',
    name: 'Tour Veteran',
    tag: 'Strong Brow',
    jawWidth: 0.0015,
    chinLength: 0.0014,
    cheekFullness: -0.0014,
    browStrength: 0.52,
    contourDepth: 0.78,
    cheekWarmth: 0.14,
    browDensity: 0.72,
    lipRichness: 0.15,
  },
  {
    id: 'power-titan',
    name: 'Power Titan',
    tag: 'Broad Jaw',
    jawWidth: 0.0032,
    chinLength: 0.0024,
    cheekFullness: 0.0010,
    browStrength: 0.45,
    contourDepth: 0.55,
    cheekWarmth: 0.24,
    browDensity: 0.68,
    lipRichness: 0.20,
  },
];

export interface FacialHairOption {
  id: 'clean' | 'stubble' | 'goatee' | 'short_beard';
  name: string;
  tag: string;
}

export const FACIAL_HAIR_CATALOG: FacialHairOption[] = [
  { id: 'clean', name: 'Clean Shaven', tag: 'Smooth' },
  { id: 'stubble', name: '3-Day Stubble', tag: 'Light Trim' },
  { id: 'goatee', name: 'Sculpted Goatee', tag: 'Chin & Lip' },
  { id: 'short_beard', name: 'Boxed Beard', tag: 'Trimmed Full' },
];

export interface EyeColorOption {
  id: string;
  name: string;
  hex: string;
}

export const EYE_COLOR_CATALOG: EyeColorOption[] = [
  { id: 'espresso', name: 'Dark Espresso', hex: '#2e1d13' },
  { id: 'hazel', name: 'Hazel Amber', hex: '#7a5426' },
  { id: 'steel-blue', name: 'Ice Blue', hex: '#3e74a3' },
  { id: 'emerald', name: 'Emerald Green', hex: '#2f6e52' },
  { id: 'slate', name: 'Storm Grey', hex: '#647486' },
];

export interface HairPreset {
  id: 'buzz' | 'crop' | 'quiff' | 'side-part' | 'flow-headband' | 'curly-fade';
  name: string;
  tag: string;
  fadeStrength: number; // 0..1 lower temple/nape skin-fade
}

export const HAIR_CATALOG: HairPreset[] = [
  { id: 'buzz', name: 'Skin Fade Buzz', tag: 'Tapered', fadeStrength: 0.92 },
  { id: 'crop', name: 'Textured Crop', tag: 'Drop Fade', fadeStrength: 0.78 },
  { id: 'quiff', name: 'Swept Quiff', tag: 'Pro Volume', fadeStrength: 0.70 },
  { id: 'side-part', name: 'Tour Side Part', tag: 'Classic Cut', fadeStrength: 0.45 },
  { id: 'flow-headband', name: 'Headband Flow', tag: 'Match Band', fadeStrength: 0.25 },
  { id: 'curly-fade', name: 'Curly Taper', tag: 'Textured Curls', fadeStrength: 0.80 },
];

export interface HairColorOption {
  id: string;
  name: string;
  hex: string;
}

export const HAIR_COLOR_CATALOG: HairColorOption[] = [
  { id: 'jet-black', name: 'Jet Black', hex: '#17181c' },
  { id: 'espresso', name: 'Dark Espresso', hex: '#2c1e16' },
  { id: 'chestnut', name: 'Chestnut Brown', hex: '#573623' },
  { id: 'auburn', name: 'Warm Auburn', hex: '#7c3923' },
  { id: 'blonde', name: 'Honey Blonde', hex: '#b88c53' },
  { id: 'platinum', name: 'Ash Platinum', hex: '#cfc9bd' },
  { id: 'silver', name: 'Silver Slate', hex: '#88909b' },
];

export interface AvatarPreset {
  id: string;
  name: string;
  url: string;
}

export const AVATAR_CATALOG: AvatarPreset[] = [
  { id: 'azure', name: 'Azure Ace', url: '/avatars/avatar-azure.jpg' },
  { id: 'crimson', name: 'Crimson Smash', url: '/avatars/avatar-crimson.jpg' },
  { id: 'emerald', name: 'Emerald Star', url: '/avatars/avatar-emerald.jpg' },
  { id: 'gold', name: 'Finals Gold', url: '/avatars/avatar-gold.jpg' },
  { id: 'shuttle', name: 'GO Crest', url: '/avatars/avatar-shuttle.jpg' },
  { id: 'smash', name: 'Jump Smash', url: '/avatars/avatar-smash.jpg' },
];
