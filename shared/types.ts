export type MatchFormat = '1v1' | '2v2';
import type { ChargeZone, StaminaTier } from './staminaChargeConfig.ts';

export type TeamSide = 'A' | 'B';
export type CourtBox = 'right' | 'left';
export type AIDifficulty = 'club' | 'national' | 'world_tour';

export type ShotType =
  | 'auto'
  | 'forehand'
  | 'clear'
  | 'smash'
  | 'drop'
  | 'drive'
  | 'net'
  | 'lift'
  | 'backhand'
  | 'serve_low'
  | 'serve_flick';

export type CharacterAnimState =
  | 'idle'
  | 'move_forward'
  | 'move_back'
  | 'strafe_left'
  | 'strafe_right'
  | 'split_step'
  | 'lunge'
  | 'dive'
  | 'jump'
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

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type HairStyleId =
  | 'buzz'
  | 'crop'
  | 'quiff'
  | 'side-part'
  | 'flow-headband'
  | 'curly-fade'
  | 'short'
  | 'swept';

export type FacialHairStyle = 'clean' | 'stubble' | 'goatee' | 'short_beard';

export interface CharacterLoadout {
  displayName: string;
  countryCode?: string; // 3-letter nation code (e.g. IDN, MAS, DEN, JPN, USA)
  avatarUrl?: string; // Built-in '/avatars/...' preset or compressed image data URL
  modelUrl?: string; // optional drop-in Meshy/Mixamo .glb URL
  skinTone: string;
  faceId?: string;
  eyeColor?: string;
  facialHair?: FacialHairStyle;
  hairColor: string;
  hairStyle: HairStyleId;
  outfitId?: string;
  jerseyColor: string;
  shortsColor: string;
  shoeId?: string;
  shoeColor: string;
  racketId: string;
}

export interface UserAccountPublic {
  id: string;
  username: string;
  email: string;
  countryCode: string;
  loadout: CharacterLoadout;
  createdAt: string;
}

export interface PlayerInputState {
  moveX: number; // -1..1 in camera/world X
  moveZ: number; // -1..1 in court Z
  aimX: number; // desired target court X (-3.05..3.05)
  aimZ: number; // desired target court Z
  sprint: boolean;
  splitStep: boolean;
  lunge: boolean;
  dive: boolean;
  jump: boolean;
  shotRequest: ShotType | null; // latched/triggered swing intent (on button release or instant tap)
  shotCharge: number; // 0..1 hold power (used by AI/tests; overridden by authoritative server hold timer for humans)
  /** Authoritative hold-to-charge: non-null while a chargeable shot button is held down */
  chargingShot?: ShotType | null;
  /** Explicitly cancels an active shot charge without executing a swing or draining stamina */
  cancelCharge?: boolean;
  lookYaw?: number; // optional camera/facing yaw
  lookPitch?: number; // optional camera pitch (negative = looking down, positive = looking up)
  seq: number;
}

export interface PlayerSimState {
  id: string;
  name: string;
  side: TeamSide;
  slotIndex: number; // 0 or 1 within team
  isAI: boolean;
  difficulty: AIDifficulty;
  loadout: CharacterLoadout;
  pos: Vec3;
  vel: Vec3;
  facingYaw: number;
  stamina: number;
  staminaTier: StaminaTier;
  staminaRegenDelay: number;
  consecutiveSmashes: number;
  lastSmashTime: number;
  grounded: boolean;
  /** Authoritative real-time shot charging state (synced for HUD & multiplayer fairness) */
  chargeActive: boolean;
  chargeShotType: ShotType | null;
  chargeHoldTime: number;
  chargeLevel: number; // 0..1
  chargeZone: ChargeZone;
  lastReleaseCharge: number; // 0..1
  lastReleaseZone: ChargeZone | null;
  lastReleaseShotType: ShotType | null;
  lastReleasePerfect: boolean;
  lastReleaseTimer: number; // >0 briefly after release for HUD feedback
  splitStepTimer: number;
  splitStepBoostTimer: number;
  splitStepCooldown: number;
  lungeTimer: number;
  diveTimer: number;
  diveCooldown: number;
  fatigueTimer: number;
  swingTimer: number;
  swingDuration: number;
  swingKind: CharacterAnimState;
  swingHand: 'forehand' | 'backhand';
  swingTarget: Vec3;
  /** Buffered early shot intent so tapping slightly before shuttle arrives still connects */
  bufferedShot: ShotType | null;
  bufferedShotTimer: number;
  bufferedAimX: number;
  bufferedAimZ: number;
  bufferedPitch: number;
  bufferedCharge: number;
  animState: CharacterAnimState;
  animTime: number;
  /** Which box this player currently occupies for doubles service order */
  doublesBox: CourtBox;
  ackSeq?: number;
}

export interface ShuttleSimState {
  pos: Vec3;
  vel: Vec3;
  dir: Vec3; // unit vector pointing cork-forward
  active: boolean;
  inPlay: boolean;
  waitingForServe: boolean;
  isServeShot: boolean;
  timeSinceHit: number;
  tumbleSpin: number; // >0 on delicate tumbling net shots
  lastHitBy: string | null;
  lastHitSide: TeamSide | null;
  lastShotType: ShotType | null;
  lastHitSpeedKmh: number;
  clippedNet: boolean;
  netFaulted?: boolean;
}

export type RallyPhase =
  | 'pre_serve'
  | 'serve_flight'
  | 'rally'
  | 'point_over'
  | 'interval'
  | 'match_over';

export interface ScoreState {
  pointsA: number;
  pointsB: number;
  gamesA: number;
  gamesB: number;
  gameHistory: Array<{ a: number; b: number }>;
  currentGame: number; // 1, 2, 3
  servingSide: TeamSide;
  servingPlayerId: string;
  receivingPlayerId: string;
  serviceBox: CourtBox;
  /** Tracks which player on Team A and Team B occupies the right box in doubles */
  doublesRightPlayerA: string;
  doublesRightPlayerB: string;
  swappedEnds: boolean;
}

export interface MatchEvent {
  id: number;
  type:
    | 'hit'
    | 'net_clip'
    | 'fault'
    | 'out'
    | 'in'
    | 'score'
    | 'game_won'
    | 'match_won'
    | 'serve_ready'
    | 'let';
  message: string;
  side?: TeamSide;
  speedKmh?: number;
  shotType?: ShotType;
  chargeLevel?: number;
  chargeZone?: ChargeZone;
  isPerfectTiming?: boolean;
  pos?: Vec3;
}

export interface MatchSnapshot {
  tick: number;
  time: number;
  serverTimeMs?: number;
  format: MatchFormat;
  phase: RallyPhase;
  phaseTimer: number;
  rallyShots: number;
  longestRally: number;
  fastestSmashKmh: number;
  players: PlayerSimState[];
  shuttle: ShuttleSimState;
  score: ScoreState;
  lastEvent: MatchEvent | null;
}

export interface PlayerWireMeta {
  id: string;
  name: string;
  side: TeamSide;
  slotIndex: number;
  isAI: boolean;
  difficulty: AIDifficulty;
  loadout: CharacterLoadout;
}

export interface MatchWirePlayer {
  id: string;
  pos: Vec3;
  vel: Vec3;
  facingYaw: number;
  stamina: number;
  staminaTier: StaminaTier;
  grounded: boolean;
  chargeActive: boolean;
  chargeShotType: ShotType | null;
  chargeHoldTime: number;
  chargeLevel: number;
  chargeZone: ChargeZone;
  lastReleaseCharge: number;
  lastReleaseZone: ChargeZone | null;
  lastReleaseShotType: ShotType | null;
  lastReleasePerfect: boolean;
  lastReleaseTimer: number;
  splitStepTimer: number;
  splitStepBoostTimer: number;
  splitStepCooldown: number;
  lungeTimer: number;
  diveTimer: number;
  diveCooldown: number;
  fatigueTimer: number;
  swingTimer: number;
  swingDuration: number;
  swingKind: CharacterAnimState;
  swingHand: 'forehand' | 'backhand';
  swingTarget: Vec3;
  animState: CharacterAnimState;
  animTime: number;
  doublesBox: CourtBox;
  ackSeq?: number;
}

export interface MatchWireSnapshot {
  tick: number;
  time: number;
  serverTimeMs: number;
  format: MatchFormat;
  phase: RallyPhase;
  phaseTimer: number;
  rallyShots: number;
  longestRally: number;
  fastestSmashKmh: number;
  players: MatchWirePlayer[];
  shuttle: ShuttleSimState;
  score: ScoreState;
  lastEvent?: MatchEvent | null;
}

export interface ServerPerfStats {
  tickHz: number;
  cpuPct: number;
  rssMb: number;
  heapUsedMb: number;
  eventLoopLagMs: number;
  connections: number;
  activeParties: number;
  activeMatches: number;
  msgsInPerSec: number;
  msgsOutPerSec: number;
}

// Party & Online Multiplayer Protocol
export interface PartyMember {
  id: string;
  name: string;
  side: TeamSide;
  ready: boolean;
  isHost: boolean;
  loadout: CharacterLoadout;
}

export interface PartyState {
  code: string;
  format: MatchFormat;
  hostId: string;
  fillWithAI: boolean;
  aiDifficulty: AIDifficulty;
  inMatch: boolean;
  members: PartyMember[];
}

export type ClientToServerMessage =
  | { type: 'create_party'; name: string; format: MatchFormat; loadout: CharacterLoadout }
  | { type: 'join_party'; code: string; name: string; loadout: CharacterLoadout }
  | { type: 'leave_party' }
  | { type: 'set_team'; side: TeamSide }
  | { type: 'set_format'; format: MatchFormat }
  | { type: 'set_fill_ai'; fillWithAI: boolean; difficulty: AIDifficulty }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'update_loadout'; loadout: CharacterLoadout }
  | { type: 'start_match' }
  | { type: 'return_to_lobby' }
  | { type: 'forfeit_match' }
  | { type: 'player_input'; input: PlayerInputState }
  | { type: 'ping_rtt'; t: number }
  | { type: 'subscribe_perf'; enabled: boolean };

export type ServerToClientMessage =
  | { type: 'welcome'; clientId: string }
  | { type: 'party_state'; party: PartyState }
  | { type: 'party_left' }
  | { type: 'error'; message: string }
  | { type: 'match_started'; format: MatchFormat; localPlayerId: string; playersMeta?: PlayerWireMeta[] }
  | { type: 'match_snapshot'; snapshot: MatchSnapshot }
  | { type: 'match_wire_snapshot'; snapshot: MatchWireSnapshot }
  | { type: 'match_ended'; reason: string }
  | { type: 'pong_rtt'; t: number }
  | { type: 'server_perf'; stats: ServerPerfStats };
