import * as THREE from 'three';
import { COURT, PLAYER_PARAMS } from '@shared/constants.ts';
import {
  BadmintonMatchEngine,
  stepPlayerSimulation,
  type PlayerSlotConfig,
} from '@shared/matchEngine.ts';
import { ShuttlePredictionCache } from '@shared/physics.ts';
import type {
  AIDifficulty,
  CharacterLoadout,
  MatchFormat,
  MatchSnapshot,
  PlayerInputState,
  PlayerSimState,
  ShotType,
  ShuttleSimState,
  TeamSide,
} from '@shared/types.ts';
import { ArenaScene } from './ArenaScene.ts';
import { AudioEngine } from './AudioEngine.ts';
import { CameraMode, CameraRig, type ShowcaseFocus } from './CameraRig.ts';
import { CharacterRig } from './CharacterRig.ts';
import { EffectsRenderer } from './EffectsRenderer.ts';
import { GraphicsPipeline, type GraphicsQuality } from './GraphicsPipeline.ts';
import { MobileControls } from './MobileControls.ts';
import type { ClientRenderStats } from './PerfMonitor.ts';
import { ReplaySystem, type ReplayStatus } from './ReplaySystem.ts';
import { ShuttleRenderer } from './ShuttleRenderer.ts';
import { interpolateSnapshots, OnlineSnapshotBuffer } from './SnapshotInterpolator.ts';
import type { TournamentConfig } from './Tournaments.ts';

export interface GameHUDCallbacks {
  onSnapshot?: (snap: MatchSnapshot, localPlayerId: string) => void;
  onCameraChange?: (mode: CameraMode) => void;
  onZoomChange?: (zoomFactor: number) => void;
  onPauseChange?: (paused: boolean) => void;
  onCursorStateChange?: (cursorOpen: boolean, isOnline: boolean) => void;
  onReplayStatus?: (status: ReplayStatus) => void;
  onReplayHighlight?: (label: string) => void;
  onQualityChange?: (quality: GraphicsQuality, resolutionScale: number) => void;
  onFrameRendered?: (frameMs: number, nowMs: number, stats: ClientRenderStats, isOnline: boolean) => void;
}

export class GameApp {
  private renderer: THREE.WebGLRenderer;
  private graphics: GraphicsPipeline;
  private arena: ArenaScene;
  private cameraRig: CameraRig;
  private shuttleRenderer: ShuttleRenderer;
  private effects: EffectsRenderer;
  public audio = new AudioEngine();
  public replay = new ReplaySystem();

  private rigs = new Map<string, CharacterRig>();
  private localEngine: BadmintonMatchEngine | null = null;
  private latestSnapshot: MatchSnapshot | null = null;
  private localPlayerId = 'local-player';
  private isOnlineMode = false;
  private sendOnlineInput: ((input: PlayerInputState) => void) | null = null;

  private keys = new Set<string>();
  private aimWorld = new THREE.Vector3(0, 0, 4.2);

  private queuedShot: ShotType | null = null;
  private activeChargeShot: ShotType | null = null;
  private activeChargeSource: string | null = null;
  private queuedCancelCharge = false;
  private mouseButtonsDown = new Set<number>();
  private mouseChordSmash = false;
  private mouseChordConsumed = false;
  private queuedSplitStep = false;
  private queuedLunge = false;
  private queuedDive = false;
  private queuedJump = false;
  private inputSeq = 0;
  private lastEventId = -1;
  private animFrameId = 0;
  private lastFrameMs = 0;
  private hudCallbacks: GameHUDCallbacks;
  private container: HTMLElement;
  private paused = false;
  private onlineMenuOpen = false;
  private showcaseActive = false;
  private showcaseFaceLight: THREE.PointLight;
  private showcaseDragging = false;
  private showcaseLastPointerX: number | null = null;
  private previewLoadout: CharacterLoadout | null = null;
  private lastOnlineInputSendMs = 0;
  private lastSentCharging: ShotType | null = null;
  private lastInputRecordMs = 0;
  private predictedLocalPlayer: PlayerSimState | null = null;
  private reconcileScratchPlayer: PlayerSimState | null = null;
  private predErrX = 0;
  private predErrY = 0;
  private predErrZ = 0;
  private prevOnlinePhase: string | null = null;
  private pendingOnlineInputs: Array<{ seq: number; dt: number; input: PlayerInputState }> = [];
  private onlineFrameScratchPlayers: PlayerSimState[] = [];
  private matchActive = false;
  private cursorOpen = false;
  private wasPointerLocked = false;
  private lastLockExitMs = 0;
  private lastMouseX: number | null = null;
  private lastMouseY: number | null = null;
  private mobileControls: MobileControls;
  private touchMode: 'auto' | 'on' | 'off' = 'auto';
  private isTouchHardware = false;
  private wasOptimalCharge = false;
  private readonly meterProjVec = new THREE.Vector3();
  private readonly meterRightVec = new THREE.Vector3();
  private viewportRect = { left: 0, top: 0, width: 1280, height: 720 };

  // Fixed-timestep & interpolation state
  private readonly FIXED_DT = 1 / 60;
  private soloAccumSec = 0;
  private prevSoloSnap: MatchSnapshot | null = null;
  private currSoloSnap: MatchSnapshot | null = null;
  private soloScratchPlayers: PlayerSimState[] = [];
  private soloScratchShuttle: ShuttleSimState = {
    pos: { x: 0, y: 1.05, z: 0 },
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
  };
  private onlineSnapBuffer = new OnlineSnapshotBuffer();
  private landingPredCache = new ShuttlePredictionCache();
  private lastSentLookYaw = 0;
  private lastSentLookPitch = 0;
  private lastSentWasMoving = false;

  constructor(container: HTMLElement, callbacks: GameHUDCallbacks = {}) {
    this.container = container;
    this.hudCallbacks = callbacks;
    this.isTouchHardware =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    const wInit = container.clientWidth || window.innerWidth;
    const hInit = container.clientHeight || window.innerHeight;
    this.viewportRect = { left: 0, top: 0, width: wInit, height: hInit };

    this.arena = new ArenaScene();
    this.cameraRig = new CameraRig(wInit / hInit);
    this.cameraRig.updateAspect(wInit / hInit);
    const lowCores = typeof navigator !== 'undefined' && (navigator.hardwareConcurrency || 8) <= 6;
    let isSoftwareGpu = false;
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const gpuStr = String(
        dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
      ).toLowerCase();
      isSoftwareGpu = /swiftshader|llvmpipe|softpipe|microsoft basic render/.test(gpuStr);
    } catch {
      // ignore extension errors
    }
    const initialQuality: GraphicsQuality =
      isSoftwareGpu || this.isTouchHardware || lowCores ? 'medium' : 'high';
    this.graphics = new GraphicsPipeline(
      this.renderer,
      this.arena.scene,
      this.cameraRig.camera,
      initialQuality,
      (q, resScale) => {
        this.arena.setGraphicsQuality(q);
        this.hudCallbacks.onQualityChange?.(q, resScale);
      }
    );
    this.arena.setGraphicsQuality(this.graphics.quality);
    this.showcaseFaceLight = new THREE.PointLight('#fff8ee', 0, 4.5, 1.5);
    this.arena.scene.add(this.showcaseFaceLight);
    this.shuttleRenderer = new ShuttleRenderer(this.arena.scene);
    this.effects = new EffectsRenderer(this.arena.scene);

    this.mobileControls = new MobileControls(document.body, {
      onShot: (shot) => {
        this.audio.unlock();
        this.queuedShot = shot;
      },
      onShotStart: (shot) => {
        this.audio.unlock();
        this.beginShotPress(`touch:${shot}`, shot);
      },
      onShotRelease: (shot) => {
        this.endShotPress(`touch:${shot}`, shot);
      },
      onShotCancel: () => {
        this.cancelActiveCharge();
      },
      onJump: () => {
        this.audio.unlock();
        this.queuedJump = true;
        this.flushOnlineInputImmediate();
      },
      onLunge: () => {
        this.audio.unlock();
        this.queuedLunge = true;
        this.flushOnlineInputImmediate();
      },
      onDive: () => {
        this.audio.unlock();
        this.cancelActiveCharge();
        this.queuedDive = true;
        this.flushOnlineInputImmediate();
      },
      onLookDelta: (dx, dy) => {
        this.cameraRig.addLookDelta(dx, dy);
      },
      onZoomDelta: (delta) => {
        const z = this.cameraRig.adjustZoom(delta);
        this.hudCallbacks.onZoomChange?.(z);
      },
    });
    this.mobileControls.setVisible(false);

    // Spawn an attractive idle preview match on court behind the main menu
    this.startPreviewBackground();
    this.bindEvents();

    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  public startPreviewBackground(playerLoadout?: CharacterLoadout): void {
    if (playerLoadout) {
      this.previewLoadout = { ...playerLoadout };
    }
    this.matchActive = false;
    this.paused = false;
    this.predictedLocalPlayer = null;
    this.pendingOnlineInputs.length = 0;
    this.predErrX = 0;
    this.predErrY = 0;
    this.predErrZ = 0;
    this.prevOnlinePhase = null;
    this.replay.reset();
    this.audio.setMatchAmbience(false);
    this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
    this.cursorOpen = false;
    this.wasPointerLocked = false;
    this.showcaseDragging = false;
    this.showcaseLastPointerX = null;
    this.lastMouseX = null;
    this.lastMouseY = null;
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
    this.cameraRig.resetForSide('A');
    this.hudCallbacks.onPauseChange?.(false);
    this.hudCallbacks.onCursorStateChange?.(false, false);
    const heroLoadout: CharacterLoadout = this.previewLoadout
      ? { ...this.previewLoadout, modelUrl: undefined }
      : {
          displayName: 'Player 1',
          countryCode: 'INT',
          skinTone: '#e0a984',
          faceId: 'classic-pro',
          eyeColor: '#2e1d13',
          facialHair: 'clean',
          hairColor: '#17181c',
          hairStyle: 'quiff',
          jerseyColor: '#1d4ed8',
          shortsColor: '#0f172a',
          shoeColor: '#f8fafc',
          racketId: 'aero-club',
        };
    const slots: PlayerSlotConfig[] = [
      {
        id: 'demo-a',
        name: heroLoadout.displayName || 'Player 1',
        side: 'A',
        slotIndex: 0,
        isAI: true,
        difficulty: 'world_tour',
        loadout: heroLoadout,
      },
      {
        id: 'demo-b',
        name: 'K. Lee',
        side: 'B',
        slotIndex: 0,
        isAI: true,
        difficulty: 'world_tour',
        loadout: {
          displayName: 'K. Lee',
          countryCode: 'DEN',
          skinTone: '#d49a73',
          faceId: 'sharp-striker',
          eyeColor: '#3e74a3',
          facialHair: 'stubble',
          hairColor: '#b88c53',
          hairStyle: 'quiff',
          jerseyColor: '#dc2626',
          shortsColor: '#18181b',
          shoeColor: '#fde047',
          racketId: 'voltric-pro',
        },
      },
    ];
    this.isOnlineMode = false;
    this.localPlayerId = 'demo-a';
    this.soloAccumSec = 0;
    this.prevSoloSnap = null;
    this.currSoloSnap = null;
    this.onlineSnapBuffer.reset();
    this.landingPredCache.reset();
    this.localEngine = new BadmintonMatchEngine('1v1', slots);
    this.syncRigsFromSnapshot(this.localEngine.getSnapshot());
    this.refreshMobileControlsVisibility(false);
  }

  public startSoloMatch(
    format: MatchFormat,
    difficulty: AIDifficulty,
    playerLoadout: CharacterLoadout
  ): void {
    this.audio.unlock();
    this.paused = false;
    this.onlineMenuOpen = false;
    this.isOnlineMode = false;
    this.sendOnlineInput = null;
    this.localPlayerId = 'human-1';

    const slots: PlayerSlotConfig[] = [
      {
        id: 'human-1',
        name: playerLoadout.displayName || 'You',
        side: 'A',
        slotIndex: 0,
        isAI: false,
        difficulty,
        loadout: playerLoadout,
      },
    ];

    if (format === '2v2') {
      slots.push({
        id: 'ai-partner',
        name: 'Partner AI',
        side: 'A',
        slotIndex: 1,
        isAI: true,
        difficulty,
        loadout: {
          displayName: 'Partner AI',
          countryCode: playerLoadout.countryCode || 'INT',
          skinTone: '#c68b59',
          faceId: 'youth-phenom',
          eyeColor: '#2e1d13',
          facialHair: 'clean',
          hairColor: '#17181c',
          hairStyle: 'crop',
          jerseyColor: playerLoadout.jerseyColor,
          shortsColor: playerLoadout.shortsColor,
          shoeColor: '#f8fafc',
          racketId: 'feather-touch',
        },
      });
    }

    const oppCount = format === '1v1' ? 1 : 2;
    for (let i = 0; i < oppCount; i++) {
      slots.push({
        id: `ai-opp-${i}`,
        name: i === 0 ? 'V. Axelsen AI' : 'K. Momota AI',
        side: 'B',
        slotIndex: i,
        isAI: true,
        difficulty,
        loadout: {
          displayName: `Opponent ${i + 1}`,
          countryCode: i === 0 ? 'DEN' : 'JPN',
          skinTone: i === 0 ? '#eab896' : '#d4a37d',
          faceId: i === 0 ? 'sharp-striker' : 'classic-pro',
          eyeColor: i === 0 ? '#3e74a3' : '#2e1d13',
          facialHair: i === 0 ? 'stubble' : 'clean',
          hairColor: i === 0 ? '#b88c53' : '#17181c',
          hairStyle: i === 0 ? 'quiff' : 'flow-headband',
          jerseyColor: '#dc2626',
          shortsColor: '#18181b',
          shoeColor: '#f8fafc',
          racketId: i === 0 ? 'voltric-pro' : 'imperial-gold',
        },
      });
    }

    this.soloAccumSec = 0;
    this.prevSoloSnap = null;
    this.currSoloSnap = null;
    this.onlineSnapBuffer.reset();
    this.landingPredCache.reset();
    this.localEngine = new BadmintonMatchEngine(format, slots);
    this.lastEventId = -1;
    this.replay.reset();
    this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
    this.audio.setMatchAmbience(true);
    this.matchActive = true;
    this.paused = false;
    this.cursorOpen = false;
    this.wasPointerLocked = false;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.showcaseActive = false;
    this.showcaseFaceLight.intensity = 0;
    this.cameraRig.setShowcaseMode(false);
    this.cameraRig.resetForSide('A');
    this.syncRigsFromSnapshot(this.localEngine.getSnapshot());
    this.refreshMobileControlsVisibility(true);
    this.hudCallbacks.onPauseChange?.(false);
    this.hudCallbacks.onCursorStateChange?.(false, false);
    this.lockCameraCursor();
  }

  public startOnlineMatch(
    localPlayerId: string,
    sendInputFn: (input: PlayerInputState) => void
  ): void {
    this.audio.unlock();
    this.paused = false;
    this.onlineMenuOpen = false;
    this.isOnlineMode = true;
    this.localEngine = null;
    this.latestSnapshot = null;
    this.localPlayerId = localPlayerId;
    this.sendOnlineInput = sendInputFn;
    this.lastOnlineInputSendMs = 0;
    this.lastSentCharging = null;
    this.lastInputRecordMs = performance.now();
    this.predictedLocalPlayer = null;
    this.reconcileScratchPlayer = null;
    this.pendingOnlineInputs.length = 0;
    this.predErrX = 0;
    this.predErrY = 0;
    this.predErrZ = 0;
    this.prevOnlinePhase = null;
    this.lastEventId = -1;
    this.soloAccumSec = 0;
    this.prevSoloSnap = null;
    this.currSoloSnap = null;
    this.onlineSnapBuffer.reset();
    this.landingPredCache.reset();
    this.replay.reset();
    this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
    this.audio.setMatchAmbience(true);
    this.matchActive = true;
    this.cursorOpen = false;
    this.wasPointerLocked = false;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.showcaseActive = false;
    this.showcaseFaceLight.intensity = 0;
    this.showcaseDragging = false;
    this.cameraRig.setShowcaseMode(false);
    this.refreshMobileControlsVisibility(true);
    this.hudCallbacks.onPauseChange?.(false);
    this.hudCallbacks.onCursorStateChange?.(false, true);
    this.lockCameraCursor();
  }

  private copyPlayerState(dst: PlayerSimState, src: PlayerSimState): void {
    dst.id = src.id;
    dst.name = src.name;
    dst.side = src.side;
    dst.slotIndex = src.slotIndex;
    dst.isAI = src.isAI;
    dst.difficulty = src.difficulty;
    dst.loadout = src.loadout;
    dst.pos.x = src.pos.x;
    dst.pos.y = src.pos.y;
    dst.pos.z = src.pos.z;
    dst.vel.x = src.vel.x;
    dst.vel.y = src.vel.y;
    dst.vel.z = src.vel.z;
    dst.facingYaw = src.facingYaw;
    dst.stamina = src.stamina;
    dst.staminaTier = src.staminaTier;
    dst.staminaRegenDelay = src.staminaRegenDelay;
    dst.consecutiveSmashes = src.consecutiveSmashes;
    dst.lastSmashTime = src.lastSmashTime;
    dst.grounded = src.grounded;
    dst.chargeActive = src.chargeActive;
    dst.chargeShotType = src.chargeShotType;
    dst.chargeHoldTime = src.chargeHoldTime;
    dst.chargeLevel = src.chargeLevel;
    dst.chargeZone = src.chargeZone;
    dst.lastReleaseCharge = src.lastReleaseCharge;
    dst.lastReleaseZone = src.lastReleaseZone;
    dst.lastReleaseShotType = src.lastReleaseShotType;
    dst.lastReleasePerfect = src.lastReleasePerfect;
    dst.lastReleaseTimer = src.lastReleaseTimer;
    dst.splitStepTimer = src.splitStepTimer;
    dst.splitStepBoostTimer = src.splitStepBoostTimer;
    dst.splitStepCooldown = src.splitStepCooldown;
    dst.lungeTimer = src.lungeTimer;
    dst.diveTimer = src.diveTimer;
    dst.diveCooldown = src.diveCooldown;
    dst.fatigueTimer = src.fatigueTimer;
    dst.swingTimer = src.swingTimer;
    dst.swingDuration = src.swingDuration;
    dst.swingKind = src.swingKind;
    dst.swingHand = src.swingHand;
    dst.swingTarget.x = src.swingTarget.x;
    dst.swingTarget.y = src.swingTarget.y;
    dst.swingTarget.z = src.swingTarget.z;
    dst.bufferedShot = src.bufferedShot;
    dst.bufferedShotTimer = src.bufferedShotTimer;
    dst.bufferedAimX = src.bufferedAimX;
    dst.bufferedAimZ = src.bufferedAimZ;
    dst.bufferedPitch = src.bufferedPitch;
    dst.bufferedCharge = src.bufferedCharge;
    dst.animState = src.animState;
    dst.animTime = src.animTime;
    dst.doublesBox = src.doublesBox;
    dst.ackSeq = src.ackSeq;
  }

  private clonePlayerState(src: PlayerSimState): PlayerSimState {
    return {
      ...src,
      pos: { ...src.pos },
      vel: { ...src.vel },
      swingTarget: { ...src.swingTarget },
    };
  }

  private flushOnlineInputImmediate(): void {
    if (!this.isOnlineMode || !this.matchActive || this.paused || this.onlineMenuOpen) return;
    const snap = this.latestSnapshot;
    const basePlayer =
      this.predictedLocalPlayer ?? snap?.players.find((p) => p.id === this.localPlayerId);
    if (!snap || !basePlayer) return;

    const nowMs = performance.now();
    const dtStep = Math.max(0.001, Math.min(0.05, (nowMs - (this.lastInputRecordMs || nowMs)) / 1000));
    this.lastInputRecordMs = nowMs;
    this.lastOnlineInputSendMs = nowMs;
    this.lastSentCharging = this.activeChargeShot;
    this.lastSentLookYaw = this.cameraRig.yaw;
    this.lastSentLookPitch = this.cameraRig.pitch;

    const inp = this.buildLocalInput(basePlayer.side, basePlayer.pos);
    if (this.predictedLocalPlayer) {
      const frozenOnCourt =
        snap.phase === 'point_over' || snap.phase === 'interval' || snap.phase === 'match_over';
      stepPlayerSimulation(this.predictedLocalPlayer, inp, dtStep, frozenOnCourt, {
        phase: snap.phase,
        format: snap.format,
        score: snap.score,
        shuttlePos: snap.shuttle.pos,
        shuttleActive: snap.shuttle.active,
        shuttleLastHitSide: snap.shuttle.lastHitSide,
      });
      this.pendingOnlineInputs.push({ seq: inp.seq, dt: dtStep, input: inp });
      if (this.pendingOnlineInputs.length > 48) {
        this.pendingOnlineInputs.shift();
      }
    }
    this.sendOnlineInput?.(inp);
  }

  public receiveOnlineSnapshot(snapshot: MatchSnapshot): void {
    if (!this.isOnlineMode) return;
    if (snapshot.phase === 'match_over' && this.onlineMenuOpen) {
      this.onlineMenuOpen = false;
      this.hudCallbacks.onPauseChange?.(false);
    }
    this.latestSnapshot = snapshot;
    this.onlineSnapBuffer.push(snapshot, performance.now());

    const srvLocal = snapshot.players.find((p) => p.id === this.localPlayerId);
    const frozenOnCourt =
      snapshot.phase === 'point_over' ||
      snapshot.phase === 'interval' ||
      snapshot.phase === 'match_over';
    const isPhaseSnap =
      snapshot.phase !== this.prevOnlinePhase &&
      (snapshot.phase === 'pre_serve' || frozenOnCourt);
    this.prevOnlinePhase = snapshot.phase;

    if (srvLocal) {
      if (!this.predictedLocalPlayer || isPhaseSnap) {
        this.predictedLocalPlayer = this.clonePlayerState(srvLocal);
        this.pendingOnlineInputs.length = 0;
        this.predErrX = 0;
        this.predErrY = 0;
        this.predErrZ = 0;
      } else if (srvLocal.ackSeq !== undefined) {
        while (
          this.pendingOnlineInputs.length > 0 &&
          this.pendingOnlineInputs[0].seq <= srvLocal.ackSeq
        ) {
          this.pendingOnlineInputs.shift();
        }
        if (!this.reconcileScratchPlayer) {
          this.reconcileScratchPlayer = this.clonePlayerState(srvLocal);
        } else {
          this.copyPlayerState(this.reconcileScratchPlayer, srvLocal);
        }
        const ctx = {
          phase: snapshot.phase,
          format: snapshot.format,
          score: snapshot.score,
          shuttlePos: snapshot.shuttle.pos,
          shuttleActive: snapshot.shuttle.active,
          shuttleLastHitSide: snapshot.shuttle.lastHitSide,
        };
        for (let i = 0; i < this.pendingOnlineInputs.length; i++) {
          const entry = this.pendingOnlineInputs[i];
          stepPlayerSimulation(
            this.reconcileScratchPlayer,
            entry.input,
            entry.dt,
            frozenOnCourt,
            ctx
          );
        }
        const dx = this.reconcileScratchPlayer.pos.x - this.predictedLocalPlayer.pos.x;
        const dy = this.reconcileScratchPlayer.pos.y - this.predictedLocalPlayer.pos.y;
        const dz = this.reconcileScratchPlayer.pos.z - this.predictedLocalPlayer.pos.z;
        if (Math.hypot(dx, dz) > 1.35) {
          this.copyPlayerState(this.predictedLocalPlayer, this.reconcileScratchPlayer);
          this.predErrX = 0;
          this.predErrY = 0;
          this.predErrZ = 0;
        } else {
          this.predErrX = dx;
          this.predErrY = dy;
          this.predErrZ = dz;
          this.predictedLocalPlayer.doublesBox = srvLocal.doublesBox;
          if (Math.abs(this.reconcileScratchPlayer.stamina - this.predictedLocalPlayer.stamina) > 5) {
            this.predictedLocalPlayer.stamina = this.reconcileScratchPlayer.stamina;
            this.predictedLocalPlayer.staminaTier = this.reconcileScratchPlayer.staminaTier;
          }
          if (srvLocal.swingTimer > this.predictedLocalPlayer.swingTimer + 0.04) {
            this.predictedLocalPlayer.swingTimer = srvLocal.swingTimer;
            this.predictedLocalPlayer.swingDuration = srvLocal.swingDuration;
            this.predictedLocalPlayer.swingKind = srvLocal.swingKind;
            this.predictedLocalPlayer.swingHand = srvLocal.swingHand;
            this.predictedLocalPlayer.swingTarget.x = srvLocal.swingTarget.x;
            this.predictedLocalPlayer.swingTarget.y = srvLocal.swingTarget.y;
            this.predictedLocalPlayer.swingTarget.z = srvLocal.swingTarget.z;
          }
        }
      }
    }

    this.syncRigsFromSnapshot(snapshot);
    this.handleMatchEvents(snapshot);
  }

  public updateLocalLoadoutPreview(loadout: CharacterLoadout): void {
    this.previewLoadout = { ...loadout, modelUrl: undefined };
    if (!this.localEngine) return;
    const p = this.localEngine.players.find((pl) => pl.id === this.localPlayerId);
    if (p) {
      p.loadout = { ...this.previewLoadout };
      p.name = loadout.displayName;
      this.rigs.get(p.id)?.updateLoadout(this.previewLoadout);
    }
  }

  public setOnlineMenuOpen(open: boolean): void {
    if (!this.isOnlineMode || !this.matchActive) return;
    this.onlineMenuOpen = open;
    this.refreshMobileControlsVisibility(this.matchActive);
    if (open) {
      this.cancelActiveCharge();
      this.mouseButtonsDown.clear();
      this.mouseChordSmash = false;
      this.mouseChordConsumed = false;
      this.hudCallbacks.onPauseChange?.(true);
      this.openCursor();
    } else {
      this.hudCallbacks.onPauseChange?.(false);
      if (!this.isTouchControlsActive()) {
        this.lockCameraCursor();
      }
    }
  }

  public setPaused(p: boolean): void {
    if (this.isOnlineMode) {
      this.setOnlineMenuOpen(p);
      return;
    }
    this.paused = p;
    this.refreshMobileControlsVisibility(this.matchActive);
    this.hudCallbacks.onPauseChange?.(p);
    if (p) {
      this.openCursor();
    } else if (this.matchActive && !this.isTouchControlsActive()) {
      this.lockCameraCursor();
    }
  }

  public lockCameraCursor(): void {
    if (this.isTouchControlsActive() || !this.matchActive || this.paused) return;
    this.cursorOpen = false;
    this.lastMouseX = null;
    this.lastMouseY = null;
    this.hudCallbacks.onCursorStateChange?.(false, this.isOnlineMode);
    if (document.pointerLockElement !== this.renderer.domElement) {
      try {
        const res = this.renderer.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // fallback mouse move remains available
      }
    }
  }

  public openCursor(): void {
    this.cursorOpen = true;
    this.lastMouseX = null;
    this.lastMouseY = null;
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
    this.hudCallbacks.onCursorStateChange?.(true, this.isOnlineMode);
  }

  public toggleOnlineCursor(): void {
    if (!this.matchActive || this.isTouchControlsActive()) return;
    if (this.cursorOpen || document.pointerLockElement !== this.renderer.domElement) {
      if (this.cursorOpen) this.lockCameraCursor();
      else this.openCursor();
    } else {
      this.openCursor();
    }
  }

  public setTouchMode(mode: 'auto' | 'on' | 'off', inMatchNow = false): void {
    this.touchMode = mode;
    this.refreshMobileControlsVisibility(inMatchNow);
  }

  public isTouchControlsActive(): boolean {
    if (this.touchMode === 'on') return true;
    if (this.touchMode === 'off') return false;
    return this.isTouchHardware;
  }

  public refreshMobileControlsVisibility(inMatchNow: boolean): void {
    this.mobileControls.setVisible(
      inMatchNow && !this.paused && !this.onlineMenuOpen && this.isTouchControlsActive()
    );
  }

  public cycleCamera(): CameraMode {
    const mode = this.cameraRig.cycleMode();
    this.hudCallbacks.onCameraChange?.(mode);
    return mode;
  }

  public setCameraMode(mode: CameraMode): CameraMode {
    const m = this.cameraRig.setMode(mode);
    this.hudCallbacks.onCameraChange?.(m);
    return m;
  }

  public getCameraMode(): CameraMode {
    return this.cameraRig.mode;
  }

  public recenterCamera(): void {
    const localP = this.latestSnapshot?.players.find((p) => p.id === this.localPlayerId);
    this.cameraRig.resetForSide(localP?.side ?? 'A');
  }

  public setZoomFactor(zoom: number): number {
    const z = this.cameraRig.setZoom(zoom);
    this.hudCallbacks.onZoomChange?.(z);
    return z;
  }

  public adjustZoom(delta: number): number {
    const z = this.cameraRig.adjustZoom(delta);
    this.hudCallbacks.onZoomChange?.(z);
    return z;
  }

  public getZoomFactor(): number {
    return this.cameraRig.targetZoom;
  }

  public setLookSensitivity(val: number): void {
    this.cameraRig.lookSensitivity = Math.max(0.001, Math.min(0.008, val));
  }

  public getLookSensitivity(): number {
    return this.cameraRig.lookSensitivity;
  }

  /**
   * Projects a screen-space anchor slightly to the right of the local player's torso/shoulder
   * so the vertical shot power meter floats cleanly beside the character in any camera mode.
   */
  public getLocalPlayerMeterScreenPos(
    playerPos: { x: number; y: number; z: number }
  ): { x: number; y: number } {
    const cam = this.cameraRig.camera;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 0;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 0;
    const rect = this.viewportRect;
    const w = vw > 0 && Math.abs(vw - rect.width) > 2 ? vw : rect.width || vw || 1280;
    const h = vh > 0 && Math.abs(vh - rect.height) > 2 ? vh : rect.height || vh || 720;

    // Extract camera's horizontal right vector so the meter always hugs the screen-right shoulder
    this.meterRightVec.setFromMatrixColumn(cam.matrixWorld, 0);
    this.meterRightVec.y = 0;
    if (this.meterRightVec.lengthSq() > 1e-5) {
      this.meterRightVec.normalize();
    } else {
      this.meterRightVec.set(1, 0, 0);
    }

    this.meterProjVec.set(
      playerPos.x + this.meterRightVec.x * 0.56,
      playerPos.y + 1.38,
      playerPos.z + this.meterRightVec.z * 0.56
    );
    this.meterProjVec.project(cam);

    let sx = w * 0.58;
    let sy = h * 0.54;
    if (this.meterProjVec.z <= 1) {
      const originX = w === rect.width ? rect.left : 0;
      const originY = h === rect.height ? rect.top : 0;
      sx = originX + (this.meterProjVec.x * 0.5 + 0.5) * w + 14;
      sy = originY + (-this.meterProjVec.y * 0.5 + 0.5) * h;
    }

    return {
      x: Math.max(12, Math.min(w - 136, sx)),
      y: Math.max(115, Math.min(h - 145, sy)),
    };
  }

  public setTournament(config: TournamentConfig): void {
    this.arena.setTournament(config);
  }

  public startInstantReplay(): boolean {
    if (this.isOnlineMode || !this.matchActive) return false;
    if (!this.replay.start()) return false;
    this.lastEventId = -1;
    this.openCursor();
    this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
    return true;
  }

  public stopInstantReplay(): void {
    if (!this.replay.active) return;
    this.replay.stop();
    this.lastEventId = -1;
    this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
    if (this.matchActive && !this.paused && !this.isTouchControlsActive()) {
      this.lockCameraCursor();
    }
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphics.setQuality(quality, true);
    this.arena.setGraphicsQuality(quality);
  }

  public setAdaptiveGraphics(enabled: boolean): void {
    this.graphics.adaptiveEnabled = enabled;
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphics.quality;
  }

  public setShowcaseMode(enabled: boolean): void {
    this.showcaseActive = enabled && !this.matchActive;
    this.showcaseFaceLight.intensity = this.showcaseActive ? 1.9 : 0;
    this.cameraRig.setShowcaseMode(this.showcaseActive);
    if (this.showcaseActive && this.localEngine) {
      const p = this.localEngine.players.find((pl) => pl.id === this.localPlayerId);
      if (p) {
        p.vel = { x: 0, y: 0, z: 0 };
        p.swingTimer = 0;
        p.diveTimer = 0;
        p.lungeTimer = 0;
        p.grounded = true;
        p.pos.y = 0;
        p.animState = 'idle';
        this.showcaseFaceLight.position.set(p.pos.x + 0.35, 1.72, p.pos.z + 1.35);
      }
    }
  }

  public setShowcaseFocus(focus: ShowcaseFocus): void {
    this.cameraRig.setShowcaseFocus(focus);
  }

  public triggerMobileShot(shot: ShotType): void {
    this.queuedShot = shot;
  }

  /**
   * Captures authentic 128x128 3D head-and-shoulders portraits directly from the live
   * CharacterRig models on Side A and Side B into an offscreen WebGLRenderTarget (no canvas flicker!).
   */
  public capturePlayerPortraits(): { sideA: string | null; sideB: string | null } {
    const snap = this.latestSnapshot;
    if (!snap) return { sideA: null, sideB: null };

    const size = 128;
    const rt = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    const cam = new THREE.PerspectiveCamera(27, 1, 0.1, 18);
    const pixels = new Uint8Array(size * size * 4);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const captureRig = (playerId: string | undefined): string | null => {
      if (!playerId || !ctx) return null;
      const rig = this.rigs.get(playerId);
      const sim = snap.players.find((p) => p.id === playerId);
      if (!rig || !sim) return null;

      const rootPos = rig.root.position;
      const yaw = rig.root.rotation.y;
      const fwdX = Math.sin(yaw);
      const fwdZ = Math.cos(yaw);
      // Slight 18-degree heroic 3/4 portrait offset in front of character's face & shoulders
      const sideX = -Math.cos(yaw) * 0.18;
      const sideZ = Math.sin(yaw) * 0.18;

      cam.position.set(
        rootPos.x + fwdX * 1.16 + sideX,
        rootPos.y + 1.54,
        rootPos.z + fwdZ * 1.16 + sideZ
      );
      cam.lookAt(rootPos.x, rootPos.y + 1.46, rootPos.z);

      const prevTarget = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(rt);
      this.renderer.clear();
      this.renderer.render(this.arena.scene, cam);
      this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, pixels);
      this.renderer.setRenderTarget(prevTarget);

      const imgData = ctx.createImageData(size, size);
      // Flip WebGL bottom-up rows into top-down 2D canvas coordinates
      for (let y = 0; y < size; y++) {
        const srcRow = (size - 1 - y) * size * 4;
        const dstRow = y * size * 4;
        for (let x = 0; x < size * 4; x++) {
          imgData.data[dstRow + x] = pixels[srcRow + x];
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas.toDataURL('image/png');
    };

    const pA = snap.players.find((p) => p.side === 'A');
    const pB = snap.players.find((p) => p.side === 'B');
    const out = {
      sideA: captureRig(pA?.id),
      sideB: captureRig(pB?.id),
    };
    rt.dispose();
    return out;
  }

  private syncRigsFromSnapshot(snap: MatchSnapshot): void {
    const activeIds = new Set(snap.players.map((p) => p.id));
    for (const [id, rig] of this.rigs.entries()) {
      if (!activeIds.has(id)) {
        rig.dispose(this.arena.scene);
        this.rigs.delete(id);
      }
    }
    for (const p of snap.players) {
      let rig = this.rigs.get(p.id);
      if (!rig) {
        rig = new CharacterRig(this.arena.scene, p.loadout);
        rig.root.position.set(p.pos.x, p.pos.y, p.pos.z);
        rig.root.rotation.y = p.facingYaw;
        rig.onFootstepSqueak = (intensity, courtX) => this.audio.playShoeSqueak(intensity, courtX);
        rig.onJumpTakeoff = (pos) => {
          this.audio.playJumpThud(false);
          this.effects.spawnCourtDust(pos, 0.9);
        };
        rig.onLanding = (pos) => {
          this.audio.playJumpThud(true);
          this.effects.spawnCourtDust(pos, 1.3);
        };
        rig.onDiveStart = (pos) => {
          this.audio.playDiveSlide();
          this.audio.playCrowdGasp();
          this.arena.triggerCrowdCheer(0.95, 0.85);
          this.effects.spawnCourtDust(pos, 1.5);
        };
        rig.onLungeStart = (pos) => {
          this.audio.playShoeSqueak(0.96, pos.x);
          this.audio.playSwingWhoosh(0.46);
          this.effects.spawnCourtDust(pos, 1.0);
        };
        rig.onSwingWhoosh = (intensity) => {
          this.audio.playSwingWhoosh(intensity);
        };
        this.rigs.set(p.id, rig);
      }
    }
  }

  private handleMatchEvents(snap: MatchSnapshot): void {
    const ev = snap.lastEvent;
    if (!ev || ev.id === this.lastEventId) return;
    this.lastEventId = ev.id;

    if (ev.type === 'hit') {
      this.audio.playHit(ev.speedKmh ?? 120, ev.shotType, ev.pos?.x ?? 0);
      const isSmash = ev.shotType === 'smash';
      if (ev.pos && (isSmash || (ev.speedKmh ?? 0) > 135)) {
        this.effects.spawnImpactBurst(ev.pos, isSmash, ev.side === 'A' ? 1 : -1);
      }
      if (isSmash && (ev.speedKmh ?? 0) > 155) {
        this.cameraRig.triggerShake(0.065);
        this.audio.playCrowdReaction('excited');
        this.arena.triggerCrowdCheer(1.0, 0.9);
      } else if (snap.rallyShots >= 8 && snap.rallyShots % 4 === 0) {
        this.audio.playCrowdReaction('excited');
        this.arena.triggerCrowdCheer(1.1, 0.85);
      }
    } else if (ev.type === 'net_clip') {
      this.audio.playNetClip(false);
      this.audio.playCrowdGasp();
      this.arena.triggerNetShake(0.055);
      if (ev.pos) this.effects.spawnImpactBurst(ev.pos, false, 0);
    } else if (
      ev.type === 'in' ||
      ev.type === 'out' ||
      ev.type === 'fault' ||
      ev.type === 'game_won' ||
      ev.type === 'match_won'
    ) {
      if ((ev.type === 'in' || ev.type === 'out') && ev.pos) {
        this.effects.spawnLineCallFlash(ev.pos, ev.type === 'in');
        this.arena.triggerLineCall(ev.type, ev.pos);
      }
      const localSide: TeamSide =
        snap.players.find((p) => p.id === this.localPlayerId)?.side ?? 'A';
      if (ev.type === 'fault') {
        this.audio.playNetClip(true);
        this.arena.triggerNetShake(0.045);
      }
      const won = ev.side === localSide;
      const isMatchEnd = ev.type === 'match_won';
      const bigWin = ev.type === 'game_won' || isMatchEnd;
      if (isMatchEnd && won) {
        this.audio.playVictoryFanfare();
      } else {
        this.audio.playPointChime(won, bigWin);
        this.audio.playCrowdReaction(bigWin ? 'roar' : snap.rallyShots >= 6 ? 'excited' : 'soft');
      }
      if (won || bigWin || snap.rallyShots >= 6) {
        this.arena.triggerCrowdCheer(bigWin ? 2.8 : 1.4, bigWin ? 1.35 : 1.0);
      }
    }
  }

  public cancelActiveCharge(): void {
    this.mouseChordSmash = false;
    this.mouseChordConsumed = false;
    if (this.activeChargeShot !== null || this.activeChargeSource !== null) {
      this.activeChargeShot = null;
      this.activeChargeSource = null;
      this.queuedCancelCharge = true;
    }
  }

  private beginShotPress(source: string, shot: ShotType): void {
    if (!this.matchActive || this.paused) return;
    // Serves execute immediately on press to preserve crisp, legal BWF serving!
    if (this.latestSnapshot?.phase === 'pre_serve') {
      this.activeChargeShot = null;
      this.activeChargeSource = null;
      this.queuedShot = shot;
      this.flushOnlineInputImmediate();
      return;
    }
    this.activeChargeSource = source;
    this.activeChargeShot = shot;
    this.queuedCancelCharge = false;
    this.flushOnlineInputImmediate();
  }

  private endShotPress(source: string, fallbackShot: ShotType): void {
    if (this.activeChargeSource !== source) return;
    const shotToFire = this.activeChargeShot ?? fallbackShot;
    this.activeChargeSource = null;
    this.activeChargeShot = null;
    if (this.matchActive && !this.paused && this.latestSnapshot?.phase !== 'pre_serve') {
      this.queuedShot = shotToFire;
      this.flushOnlineInputImmediate();
    }
  }

  private mapKeyCodeToShot(code: string): ShotType | null {
    if (code === 'KeyJ') return 'auto';
    if (code === 'KeyK') return 'clear';
    if (code === 'KeyQ' || code === 'Digit1') return 'drop';
    if (code === 'KeyE' || code === 'Digit2') return 'net';
    if (code === 'KeyF' || code === 'Digit3') return 'drive';
    if (code === 'Digit5') return 'backhand';
    return null;
  }

  private buildLocalInput(
    localSide: TeamSide,
    localPos: { x: number; z: number }
  ): PlayerInputState {
    let sx = 0;
    let sy = 0;
    if (!this.onlineMenuOpen) {
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) sx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) sx += 1;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) sy += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) sy -= 1;

      // Combine with virtual mobile joystick if active
      if (Math.abs(this.mobileControls.state.moveX) > 0.05) {
        sx = this.mobileControls.state.moveX;
      }
      if (Math.abs(this.mobileControls.state.moveY) > 0.05) {
        sy = this.mobileControls.state.moveY;
      }
    }

    // Move freely relative to the unlocked camera's look direction!
    const fwd = this.cameraRig.getForwardXZ();
    const right = this.cameraRig.getRightXZ();
    const moveX = fwd.x * sy + right.x * sx;
    const moveZ = fwd.z * sy + right.z * sx;

    // Aim onto opponent's side of the net using the free camera look direction
    const oppSign = localSide === 'A' ? 1 : -1;
    const lookAim = this.cameraRig.getCourtAimFromLook(localPos, localSide);
    this.aimWorld.set(lookAim.x, 0, lookAim.z);

    const aimX = Math.max(-COURT.DOUBLES_HALF_WIDTH, Math.min(COURT.DOUBLES_HALF_WIDTH, lookAim.x));
    const clampedAimZ =
      oppSign > 0
        ? Math.max(0.6, Math.min(COURT.HALF_LENGTH, lookAim.z))
        : Math.min(-0.6, Math.max(-COURT.HALF_LENGTH, lookAim.z));

    const input: PlayerInputState = {
      moveX,
      moveZ,
      aimX,
      aimZ: clampedAimZ,
      sprint:
        !this.onlineMenuOpen &&
        (this.keys.has('ShiftLeft') ||
          this.keys.has('ShiftRight') ||
          this.mobileControls.state.sprint),
      splitStep: this.queuedSplitStep,
      lunge: this.queuedLunge,
      dive: this.queuedDive,
      jump: this.queuedJump,
      shotRequest: this.queuedShot,
      shotCharge: 0.45,
      chargingShot: this.activeChargeShot,
      cancelCharge: this.queuedCancelCharge,
      lookYaw: this.cameraRig.yaw,
      lookPitch: this.cameraRig.pitch,
      seq: ++this.inputSeq,
    };

    this.queuedSplitStep = false;
    this.queuedLunge = false;
    this.queuedDive = false;
    this.queuedJump = false;
    this.queuedShot = null;
    this.queuedCancelCharge = false;

    return input;
  }

  private loop = (nowMs: number): void => {
    this.animFrameId = requestAnimationFrame(this.loop);
    const frameMs = Math.max(0.5, nowMs - this.lastFrameMs);
    const dt = Math.min(0.05, frameMs / 1000);
    this.lastFrameMs = nowMs;

    let snap = this.latestSnapshot;
    const inReplay = this.replay.active;

    if (inReplay) {
      const replayFrame = this.replay.step(dt);
      if (replayFrame) {
        snap = replayFrame;
        if (this.replay.playing && replayFrame.lastEvent?.type === 'hit') {
          this.handleMatchEvents(replayFrame);
        }
        this.hudCallbacks.onReplayStatus?.(this.replay.getStatus());
      }
    } else if (!this.isOnlineMode && this.localEngine) {
      if (!this.paused && !this.showcaseActive) {
        this.soloAccumSec = Math.min(this.soloAccumSec + dt, this.FIXED_DT * 4);
        const localP = this.localEngine.players.find((p) => p.id === this.localPlayerId);
        while (this.soloAccumSec >= this.FIXED_DT) {
          this.prevSoloSnap = this.currSoloSnap ?? this.localEngine.getSnapshot();
          if (localP && !localP.isAI) {
            this.localEngine.setPlayerInput(
              this.localPlayerId,
              this.buildLocalInput(localP.side, localP.pos)
            );
          }
          this.localEngine.step(this.FIXED_DT);
          this.currSoloSnap = this.localEngine.getSnapshot();
          this.handleMatchEvents(this.currSoloSnap);
          if (this.matchActive) {
            const highlight = this.replay.record(this.currSoloSnap);
            if (highlight) {
              this.hudCallbacks.onReplayHighlight?.(highlight);
            }
          }
          this.soloAccumSec -= this.FIXED_DT;
        }
        if (this.prevSoloSnap && this.currSoloSnap) {
          snap = interpolateSnapshots(
            this.prevSoloSnap,
            this.currSoloSnap,
            this.soloAccumSec / this.FIXED_DT,
            this.soloScratchPlayers,
            this.soloScratchShuttle
          );
          this.latestSnapshot = this.currSoloSnap;
        } else {
          snap = this.localEngine.getSnapshot();
          this.latestSnapshot = snap;
        }
      } else {
        if (this.showcaseActive) {
          const localP = this.localEngine.players.find((p) => p.id === this.localPlayerId);
          if (localP) {
            localP.animTime += dt;
            this.showcaseFaceLight.intensity = 1.9;
            this.showcaseFaceLight.position.set(localP.pos.x + 0.35, 1.72, localP.pos.z + 1.35);
          }
        } else {
          this.showcaseFaceLight.intensity = 0;
        }
        snap = this.localEngine.getSnapshot();
        this.latestSnapshot = snap;
      }
      this.hudCallbacks.onSnapshot?.(snap, this.localPlayerId);
    } else if (this.isOnlineMode && this.latestSnapshot) {
      if (!this.paused) {
        const localP = this.predictedLocalPlayer ?? this.latestSnapshot.players.find((p) => p.id === this.localPlayerId);
        if (localP) {
          const hasImmediateAction =
            this.queuedShot !== null ||
            this.queuedSplitStep ||
            this.queuedLunge ||
            this.queuedDive ||
            this.queuedJump ||
            this.queuedCancelCharge ||
            this.activeChargeShot !== this.lastSentCharging;
          const isMoving =
            !this.onlineMenuOpen &&
            (this.keys.has('KeyA') ||
              this.keys.has('KeyD') ||
              this.keys.has('KeyW') ||
              this.keys.has('KeyS') ||
              this.keys.has('ArrowLeft') ||
              this.keys.has('ArrowRight') ||
              this.keys.has('ArrowUp') ||
              this.keys.has('ArrowDown') ||
              Math.abs(this.mobileControls.state.moveX) > 0.05 ||
              Math.abs(this.mobileControls.state.moveY) > 0.05);
          const lookChanged =
            Math.abs(this.cameraRig.yaw - this.lastSentLookYaw) > 0.008 ||
            Math.abs(this.cameraRig.pitch - this.lastSentLookPitch) > 0.008;
          const sendInterval =
            isMoving || this.lastSentWasMoving || this.activeChargeShot !== null || lookChanged
              ? 16
              : 66;

          const latestSnap = this.latestSnapshot;
          const frozenOnCourt =
            latestSnap.phase === 'point_over' ||
            latestSnap.phase === 'interval' ||
            latestSnap.phase === 'match_over';
          const ctx = {
            phase: latestSnap.phase,
            format: latestSnap.format,
            score: latestSnap.score,
            shuttlePos: latestSnap.shuttle.pos,
            shuttleActive: latestSnap.shuttle.active,
            shuttleLastHitSide: latestSnap.shuttle.lastHitSide,
          };

          if (hasImmediateAction || nowMs - this.lastOnlineInputSendMs >= sendInterval) {
            const dtStep = Math.max(0.001, Math.min(0.05, (nowMs - (this.lastInputRecordMs || nowMs)) / 1000));
            this.lastInputRecordMs = nowMs;
            this.lastOnlineInputSendMs = nowMs;
            this.lastSentCharging = this.activeChargeShot;
            this.lastSentLookYaw = this.cameraRig.yaw;
            this.lastSentLookPitch = this.cameraRig.pitch;
            this.lastSentWasMoving = isMoving;
            const inp = this.buildLocalInput(localP.side, localP.pos);
            if (this.predictedLocalPlayer) {
              stepPlayerSimulation(this.predictedLocalPlayer, inp, dtStep, frozenOnCourt, ctx);
              this.pendingOnlineInputs.push({ seq: inp.seq, dt: dtStep, input: inp });
              if (this.pendingOnlineInputs.length > 48) {
                this.pendingOnlineInputs.shift();
              }
            }
            this.sendOnlineInput?.(inp);
          } else if (this.predictedLocalPlayer) {
            // Keep 120Hz+ local rendering stepped cleanly between 60Hz network sends
            const dtStep = Math.max(0.001, Math.min(0.05, (nowMs - (this.lastInputRecordMs || nowMs)) / 1000));
            if (dtStep >= 0.002) {
              this.lastInputRecordMs = nowMs;
              const inp = this.buildLocalInput(localP.side, localP.pos);
              inp.seq = this.inputSeq; // do not consume extra seq numbers for visual-only sub-ticks
              stepPlayerSimulation(this.predictedLocalPlayer, inp, dtStep, frozenOnCourt, ctx);
              if (this.pendingOnlineInputs.length > 0) {
                this.pendingOnlineInputs[this.pendingOnlineInputs.length - 1].dt += dtStep;
              }
            }
          }

          if (this.predictedLocalPlayer && (this.predErrX !== 0 || this.predErrY !== 0 || this.predErrZ !== 0)) {
            const corrBlend = Math.min(1, 16 * dt);
            this.predictedLocalPlayer.pos.x += this.predErrX * corrBlend;
            this.predictedLocalPlayer.pos.y += this.predErrY * corrBlend;
            this.predictedLocalPlayer.pos.z += this.predErrZ * corrBlend;
            this.predErrX *= 1 - corrBlend;
            this.predErrY *= 1 - corrBlend;
            this.predErrZ *= 1 - corrBlend;
            if (Math.abs(this.predErrX) < 0.001) this.predErrX = 0;
            if (Math.abs(this.predErrY) < 0.001) this.predErrY = 0;
            if (Math.abs(this.predErrZ) < 0.001) this.predErrZ = 0;
          }
        }
      }
      const sampledSnap = this.onlineSnapBuffer.sample(nowMs) ?? this.latestSnapshot;
      if (sampledSnap && this.predictedLocalPlayer) {
        this.onlineFrameScratchPlayers.length = 0;
        for (let i = 0; i < sampledSnap.players.length; i++) {
          const sp = sampledSnap.players[i];
          this.onlineFrameScratchPlayers.push(
            sp.id === this.localPlayerId ? this.predictedLocalPlayer : sp
          );
        }
        snap = { ...sampledSnap, players: this.onlineFrameScratchPlayers };
      } else {
        snap = sampledSnap;
      }
      this.hudCallbacks.onSnapshot?.(snap, this.localPlayerId);
    }

    if (snap) {
      const localP = snap.players.find((p) => p.id === this.localPlayerId);
      const localSide: TeamSide = localP?.side ?? 'A';
      const oppSign = localSide === 'A' ? 1 : -1;
      const visualDt = inReplay ? dt * (this.replay.playing ? this.replay.speed : 0) : dt;

      // Sync context-aware mobile serve/rally controls + optimal charge harmonic cue + live stadium jumbotron
      const isLocalServing =
        this.matchActive &&
        !this.paused &&
        snap.phase === 'pre_serve' &&
        snap.score.servingPlayerId === localP?.id;
      this.mobileControls.setServePhase(isLocalServing);

      if (localP && this.matchActive && !this.paused) {
        const inOptimal = localP.chargeActive && localP.chargeZone === 'optimal';
        if (inOptimal && !this.wasOptimalCharge) {
          this.audio.playOptimalChargeCue();
        }
        this.wasOptimalCharge = localP.chargeActive ? inOptimal : false;
      } else {
        this.wasOptimalCharge = false;
      }

      if (this.matchActive) {
        this.arena.updateJumbotronScore(snap);
      }

      // Update 3D characters (with live shuttle gaze tracking, anticipation & pre-serve posture)
      for (const p of snap.players) {
        const isWaitingServer =
          snap.phase === 'pre_serve' && snap.score.servingPlayerId === p.id;
        this.rigs
          .get(p.id)
          ?.update(p, Math.max(0.001, visualDt), snap.shuttle.pos, isWaitingServer, snap.shuttle);
      }
      const viewerSide: TeamSide | null = this.matchActive ? localSide : null;
      this.shuttleRenderer.update(snap.shuttle, visualDt, viewerSide);
      this.effects.update(visualDt);
      this.arena.update(dt, snap.shuttle.pos);
      if (inReplay) {
        this.cameraRig.updateReplayCamera(snap.shuttle, this.replay.angle, dt);
      } else {
        this.cameraRig.update(localP ?? snap.players[0], snap.shuttle, dt);
      }

      // Update aim reticle on opponent's half
      if (localP && !localP.isAI) {
        this.arena.aimReticle.visible = true;
        this.arena.aimReticle.position.set(
          Math.max(-COURT.DOUBLES_HALF_WIDTH, Math.min(COURT.DOUBLES_HALF_WIDTH, this.aimWorld.x)),
          0.012,
          oppSign > 0
            ? Math.max(0.6, Math.min(COURT.HALF_LENGTH, this.aimWorld.z))
            : Math.min(-0.6, Math.max(-COURT.HALF_LENGTH, this.aimWorld.z))
        );
      } else {
        this.arena.aimReticle.visible = false;
      }

      // Show predicted landing beacon while shuttle flies (cached per flight — 0% per-frame cost!)
      if (snap.shuttle.active && snap.shuttle.inPlay) {
        const pred = this.landingPredCache.predict(snap.shuttle, 0.2, 2.5);
        this.arena.landingMarker.visible = true;
        this.arena.landingMarker.position.set(pred.landingPos.x, 0.012, pred.landingPos.z);

        let inSweetSpot = false;
        if (localP && !localP.isAI && snap.shuttle.lastHitSide !== localP.side) {
          const shuttleOnMySide =
            (localP.side === 'A' && snap.shuttle.pos.z < 0) ||
            (localP.side === 'B' && snap.shuttle.pos.z > 0);
          const d = Math.hypot(
            localP.pos.x - snap.shuttle.pos.x,
            localP.pos.z - snap.shuttle.pos.z
          );
          const nearNet = Math.abs(snap.shuttle.pos.z) < 2.1;
          inSweetSpot =
            shuttleOnMySide &&
            d <= (nearNet ? PLAYER_PARAMS.RACKET_REACH + 0.12 : PLAYER_PARAMS.STRIKE_REACH + 0.04);
        }
        this.arena.setLandingMarkerStyle(inSweetSpot ? 'in_range' : 'flying');
        const pulse = (inSweetSpot ? 1.06 : 0.92) + 0.14 * Math.sin(nowMs * 0.016);
        this.arena.landingMarker.scale.set(pulse, 1, pulse);
      } else if (
        (snap.phase === 'point_over' || snap.phase === 'interval') &&
        snap.lastEvent &&
        (snap.lastEvent.type === 'in' || snap.lastEvent.type === 'out')
      ) {
        this.arena.landingMarker.visible = true;
        this.arena.landingMarker.position.set(snap.shuttle.pos.x, 0.012, snap.shuttle.pos.z);
        this.arena.setLandingMarkerStyle(snap.lastEvent.type === 'in' ? 'in' : 'out');
        this.arena.landingMarker.scale.set(1.1, 1.25, 1.1);
      } else {
        this.arena.landingMarker.visible = false;
      }
    }

    this.graphics.render();
    if (this.matchActive && !this.paused && !this.showcaseActive) {
      this.graphics.sampleFrameForAdaptive(frameMs, dt);
    }
    this.hudCallbacks.onFrameRendered?.(
      frameMs,
      nowMs,
      {
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        quality: this.graphics.quality,
        resolutionScale: this.graphics.resolutionScale,
        pixelRatio: this.renderer.getPixelRatio(),
        interpDelayMs: this.onlineSnapBuffer.interpDelayMs,
        onlineBufferLen: this.onlineSnapBuffer.bufferLength,
      },
      this.isOnlineMode
    );
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLSelectElement
    ) {
      return;
    }
    this.audio.unlock();
    this.keys.add(e.code);

    if (e.code === 'Escape') {
      if (!this.matchActive) return;
      if (this.replay.active) {
        this.stopInstantReplay();
        return;
      }
      if (performance.now() - this.lastLockExitMs < 180) return;
      if (this.latestSnapshot?.phase === 'match_over') return;
      if (this.isOnlineMode) {
        this.setOnlineMenuOpen(!this.onlineMenuOpen);
      } else {
        this.setPaused(!this.paused);
      }
      return;
    }
    if (this.onlineMenuOpen) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) {
        this.queuedJump = true;
        this.flushOnlineInputImmediate();
      }
    } else if (e.code === 'KeyX' || e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) {
        this.queuedSplitStep = true;
        this.flushOnlineInputImmediate();
      }
    } else if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      if (!e.repeat) {
        this.queuedLunge = true;
        this.flushOnlineInputImmediate();
      }
    } else if (e.code === 'KeyZ') {
      if (!e.repeat) {
        this.cancelActiveCharge();
        this.queuedDive = true;
        this.flushOnlineInputImmediate();
      }
    } else if (this.mapKeyCodeToShot(e.code)) {
      if (!e.repeat) {
        this.beginShotPress(`key:${e.code}`, this.mapKeyCodeToShot(e.code)!);
      }
    } else if (e.code === 'KeyG') {
      const localP = this.latestSnapshot?.players.find((p) => p.id === this.localPlayerId);
      this.cameraRig.resetForSide(localP?.side ?? 'A');
    } else if (e.code === 'KeyC') {
      this.cycleCamera();
    } else if (e.code === 'Minus' || e.code === 'BracketLeft') {
      this.adjustZoom(0.08); // zoom out
    } else if (e.code === 'Equal' || e.code === 'BracketRight') {
      this.adjustZoom(-0.08); // zoom in
    } else if (e.code === 'KeyP') {
      if (this.matchActive && !this.isOnlineMode && !this.paused) {
        if (this.replay.active) this.stopInstantReplay();
        else this.startInstantReplay();
      }
    } else if (e.code === 'Backquote' || e.code === 'KeyM') {
      if (this.matchActive && this.isOnlineMode && !this.onlineMenuOpen) {
        this.toggleOnlineCursor();
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    const shot = this.mapKeyCodeToShot(e.code);
    if (shot) {
      this.endShotPress(`key:${e.code}`, shot);
    }
  };

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.mouseButtonsDown.clear();
    this.cancelActiveCharge();
  };

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    if (locked) {
      this.wasPointerLocked = true;
      this.cursorOpen = false;
      this.hudCallbacks.onCursorStateChange?.(false, this.isOnlineMode);
      return;
    }

    // Pointer lock exited (commonly via Escape key)
    if (this.wasPointerLocked) {
      this.wasPointerLocked = false;
      this.lastLockExitMs = performance.now();
      if (this.matchActive && !this.isTouchControlsActive()) {
        if (!this.isOnlineMode && this.latestSnapshot?.phase !== 'match_over') {
          if (!this.paused) {
            this.paused = true;
            this.cursorOpen = true;
            this.hudCallbacks.onPauseChange?.(true);
            this.hudCallbacks.onCursorStateChange?.(true, false);
          }
        } else if (this.isOnlineMode && this.latestSnapshot?.phase !== 'match_over') {
          if (!this.cursorOpen && !this.onlineMenuOpen) {
            this.onlineMenuOpen = true;
            this.cursorOpen = true;
            this.cancelActiveCharge();
            this.mouseButtonsDown.clear();
            this.mouseChordSmash = false;
            this.mouseChordConsumed = false;
            this.hudCallbacks.onPauseChange?.(true);
            this.hudCallbacks.onCursorStateChange?.(true, true);
          } else {
            this.cursorOpen = true;
            this.hudCallbacks.onCursorStateChange?.(true, true);
          }
        }
      }
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.matchActive || !this.showcaseActive) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.menu-rail, .menu-topbar, button, input, select, .auth-shell')) return;
    this.showcaseDragging = true;
    this.showcaseLastPointerX = e.clientX;
  };

  private onPointerUp = (): void => {
    this.showcaseDragging = false;
    this.showcaseLastPointerX = null;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.showcaseActive && !this.matchActive) {
      if (this.showcaseDragging && this.showcaseLastPointerX !== null) {
        this.cameraRig.rotateShowcase(e.clientX - this.showcaseLastPointerX);
        this.showcaseLastPointerX = e.clientX;
      }
      return;
    }
    if (e.pointerType === 'touch') return;
    if (!this.matchActive || this.paused || this.onlineMenuOpen || this.isTouchControlsActive()) return;

    if (document.pointerLockElement === this.renderer.domElement) {
      this.cameraRig.addLookDelta(e.movementX, e.movementY);
      return;
    }

    // Do not spin camera when the user intentionally opened their cursor
    if (this.cursorOpen) return;

    // Fallback free-look when cursor moves on canvas without pointer lock
    if (e.target === this.renderer.domElement) {
      if (this.lastMouseX !== null && this.lastMouseY !== null) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.cameraRig.addLookDelta(dx, dy);
      }
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    } else {
      this.lastMouseX = null;
      this.lastMouseY = null;
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.isTouchControlsActive()) return;
    if (e.target !== this.renderer.domElement) return;
    if (this.paused || this.onlineMenuOpen) return;
    this.audio.unlock();

    // Engage pointer lock for full 360° camera look on click
    if (this.matchActive) {
      const wasOpen = this.cursorOpen;
      this.lockCameraCursor();
      // If user clicked court solely to re-lock cursor from open-cursor mode, don't waste a swing
      if (wasOpen && this.isOnlineMode) return;
    }

    if (e.button === 0 || e.button === 2) {
      this.mouseButtonsDown.add(e.button);

      // Serve phase: LMB = Short Serve, RMB = Long Serve (instant legal serve)
      if (this.latestSnapshot?.phase === 'pre_serve') {
        this.beginShotPress(`mouse:${e.button}`, e.button === 0 ? 'serve_low' : 'serve_flick');
        return;
      }

      // Live rally:
      //  - LMB + RMB together = Smash!
      //  - LMB alone = Backhand (left side)
      //  - RMB alone = Forehand (right side, stays low unless charged strong)
      if (this.mouseButtonsDown.has(0) && this.mouseButtonsDown.has(2)) {
        this.mouseChordSmash = true;
        this.mouseChordConsumed = false;
        this.beginShotPress('mouse:both', 'smash');
      } else if (!this.mouseChordConsumed) {
        this.beginShotPress(
          `mouse:${e.button}`,
          e.button === 0 ? 'backhand' : 'forehand'
        );
      }
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button !== 0 && e.button !== 2) return;
    this.mouseButtonsDown.delete(e.button);

    if (this.mouseChordSmash) {
      // Fire Smash once on first button release; ignore the second button's trailing mouseup!
      if (!this.mouseChordConsumed) {
        this.mouseChordConsumed = true;
        this.endShotPress('mouse:both', 'smash');
      }
      if (this.mouseButtonsDown.size === 0) {
        this.mouseChordSmash = false;
        this.mouseChordConsumed = false;
      }
      return;
    }

    if (!this.mouseChordConsumed) {
      this.endShotPress(
        `mouse:${e.button}`,
        e.button === 0 ? 'backhand' : 'forehand'
      );
    }
    if (this.mouseButtonsDown.size === 0) {
      this.mouseChordConsumed = false;
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (e.target === this.renderer.domElement) {
      e.preventDefault();
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.matchActive || this.paused) return;
    if (Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    this.adjustZoom(Math.sign(e.deltaY) * 0.07);
  };

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.viewportRect = {
      left: rect.left,
      top: rect.top,
      width: rect.width || w,
      height: rect.height || h,
    };
    this.cameraRig.updateAspect(w / h);
    this.graphics.resize(w, h);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('resize', this.onResize);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  public dispose(): void {
    cancelAnimationFrame(this.animFrameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.mobileControls.dispose();
    this.graphics.dispose();
    this.renderer.dispose();
  }
}
