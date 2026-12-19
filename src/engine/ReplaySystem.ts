import type { MatchSnapshot, PlayerSimState, ShuttleSimState } from '@shared/types.ts';
import { interpolateSnapshots } from './SnapshotInterpolator.ts';

export type ReplayCameraAngle = 'broadcast_side' | 'low_smash' | 'overhead';

export interface ReplayStatus {
  active: boolean;
  playing: boolean;
  speed: number;
  angle: ReplayCameraAngle;
  progress: number; // 0..1
  label: string;
}

/**
 * Lightweight 60Hz ring-buffer Instant Replay recorder & playback controller.
 * Captures 60Hz MatchSnapshot frames, aligns pre-impact racket windup so the racket
 * visibly meets the cork BEFORE shuttle acceleration in slow-motion, and smoothly
 * interpolates sub-frames for broadcast 0.25x-1.0x slow-motion playback.
 */
export class ReplaySystem {
  private readonly maxFrames = 270; // 4.5s at full 60Hz
  private liveBuffer: MatchSnapshot[] = [];
  private clip: MatchSnapshot[] = [];
  private clipLabel = 'INSTANT REPLAY';

  public active = false;
  public playing = true;
  public speed = 0.4; // smooth 0.4x broadcast slow-motion default
  public angle: ReplayCameraAngle = 'broadcast_side';
  private frameCursor = 0;
  private lastPointEventId = -1;

  private scratchPlayers: PlayerSimState[] = [];
  private scratchShuttle: ShuttleSimState = {
    pos: { x: 0, y: 0, z: 0 },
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

  public reset(): void {
    this.liveBuffer = [];
    this.clip = [];
    this.active = false;
    this.playing = true;
    this.frameCursor = 0;
    this.lastPointEventId = -1;
    this.scratchPlayers = [];
  }

  private cloneSnapshotLight(snap: MatchSnapshot): MatchSnapshot {
    return {
      ...snap,
      score: { ...snap.score, gameHistory: snap.score.gameHistory.map((g) => ({ ...g })) },
      shuttle: {
        ...snap.shuttle,
        pos: { ...snap.shuttle.pos },
        vel: { ...snap.shuttle.vel },
        dir: { ...snap.shuttle.dir },
      },
      players: snap.players.map((p) => ({
        ...p,
        pos: { ...p.pos },
        vel: { ...p.vel },
        swingTarget: { ...p.swingTarget },
      })),
      lastEvent: snap.lastEvent ? { ...snap.lastEvent } : null,
    };
  }

  /**
   * Records live frames and locks a replayable highlight clip whenever a rally concludes.
   * Returns a highlight badge text if the finished point is replay-worthy (smash/long rally/big point).
   */
  public record(snap: MatchSnapshot): string | null {
    if (this.active) return null;

    if (snap.phase === 'pre_serve' && this.liveBuffer.length > 26 && snap.rallyShots === 0) {
      // Keep ~0.43s pre-serve buffer so clips start cleanly right around serve windup
      this.liveBuffer = this.liveBuffer.slice(-26);
    }

    const ev = snap.lastEvent;
    const isPointEnd =
      Boolean(ev && ev.id !== this.lastPointEventId) &&
      (ev?.type === 'in' ||
        ev?.type === 'out' ||
        ev?.type === 'fault' ||
        ev?.type === 'game_won' ||
        ev?.type === 'match_won');

    // Record full 60Hz physics snapshots so slow-motion replay captures exact racket-to-cork contact
    this.liveBuffer.push(this.cloneSnapshotLight(snap));
    if (this.liveBuffer.length > this.maxFrames + 30) {
      this.liveBuffer = this.liveBuffer.slice(-this.maxFrames);
    }

    if (ev && isPointEnd) {
      this.lastPointEventId = ev.id;
      if (this.liveBuffer.length >= 24) {
        // Freeze the last 4.0s of 60Hz action and synchronize pre-contact swing windups
        this.clip = this.liveBuffer.slice(-240);
        this.synchronizeReplayContacts(this.clip);
        const topSpd = Math.max(...this.clip.map((f) => f.shuttle.lastHitSpeedKmh));
        const isHighlight =
          ev.type === 'game_won' ||
          ev.type === 'match_won' ||
          topSpd >= 150 ||
          snap.rallyShots >= 5;
        this.clipLabel =
          ev.type === 'match_won'
            ? 'CHAMPIONSHIP POINT REPLAY'
            : ev.type === 'game_won'
            ? 'GAME POINT REPLAY'
            : topSpd >= 150
            ? `SMASH HIGHLIGHT • ${topSpd} KM/H`
            : snap.rallyShots >= 5
            ? `${snap.rallyShots}-SHOT RALLY REPLAY`
            : 'LAST POINT REPLAY';
        return isHighlight ? this.clipLabel : 'LAST POINT REPLAY';
      }
    }
    return null;
  }

  /**
   * Ensures every hit in the locked replay clip has a crisp pre-impact backswing leading into
   * contact at frame `k` (`prog ~ 0.34`), so slow-motion playback clearly shows racket meeting cork
   * FIRST before the shuttle launches off the strings.
   */
  private synchronizeReplayContacts(clip: MatchSnapshot[]): void {
    let prevEventId = -1;
    for (let k = 1; k < clip.length; k++) {
      const f = clip[k];
      const ev = f.lastEvent;
      const isHitFrame =
        (ev && ev.type === 'hit' && ev.id !== prevEventId) ||
        (f.shuttle.active &&
          f.shuttle.lastHitBy !== null &&
          f.shuttle.lastHitBy !== clip[k - 1].shuttle.lastHitBy);
      if (ev) prevEventId = ev.id;
      if (!isHitFrame) continue;

      const hitterId = f.shuttle.lastHitBy;
      if (!hitterId) continue;
      const refPlayer = f.players.find((p) => p.id === hitterId);
      if (!refPlayer) continue;

      const dur = Math.max(0.24, refPlayer.swingDuration || 0.36);
      const impactProg = 0.34;
      const preTicks = 7;

      for (let back = 1; back <= preTicks && k - back >= 0; back++) {
        const pf = clip[k - back];
        const pp = pf.players.find((p) => p.id === hitterId);
        if (!pp) continue;
        const frac = 1 - back / (preTicks + 1);
        const prepProg = 0.04 + frac * (impactProg - 0.06);
        pp.swingKind = refPlayer.swingKind;
        pp.swingHand = refPlayer.swingHand;
        pp.swingDuration = dur;
        pp.swingTimer = dur * (1 - prepProg);
        pp.swingTarget = { ...f.shuttle.pos };
      }

      for (let fwd = 0; fwd < 16 && k + fwd < clip.length; fwd++) {
        const nf = clip[k + fwd];
        const np = nf.players.find((p) => p.id === hitterId);
        if (!np) break;
        if (fwd > 0 && np.swingKind !== refPlayer.swingKind) break;
        const targetProg = Math.min(0.98, impactProg + (fwd * (1 / 60)) / dur);
        np.swingDuration = dur;
        np.swingTimer = Math.max(0.005, dur * (1 - targetProg));
      }
    }
  }

  public hasClip(): boolean {
    return this.clip.length >= 24;
  }

  public start(): boolean {
    if (!this.hasClip()) return false;
    this.active = true;
    this.playing = true;
    this.frameCursor = 0;
    this.speed = 0.4;
    this.angle = 'broadcast_side';
    return true;
  }

  public stop(): void {
    this.active = false;
  }

  public togglePlay(): void {
    this.playing = !this.playing;
  }

  public cycleSpeed(): number {
    const order = [0.25, 0.4, 0.75, 1.0];
    const idx = order.indexOf(this.speed);
    this.speed = order[(idx + 1) % order.length];
    return this.speed;
  }

  public cycleAngle(): ReplayCameraAngle {
    const order: ReplayCameraAngle[] = ['broadcast_side', 'low_smash', 'overhead'];
    const idx = order.indexOf(this.angle);
    this.angle = order[(idx + 1) % order.length];
    return this.angle;
  }

  public step(dt: number): MatchSnapshot | null {
    if (!this.active || this.clip.length === 0) return null;
    if (this.playing) {
      this.frameCursor += dt * 60 * this.speed;
      if (this.frameCursor >= this.clip.length - 1) {
        this.frameCursor = 0; // loop smoothly until user clicks Return to Live
      }
    }
    const i0 = Math.max(0, Math.min(this.clip.length - 1, Math.floor(this.frameCursor)));
    const i1 = Math.min(this.clip.length - 1, i0 + 1);
    const alpha = Math.max(0, Math.min(1, this.frameCursor - i0));
    if (i0 === i1 || alpha < 0.001) {
      return this.clip[i0];
    }
    return interpolateSnapshots(
      this.clip[i0],
      this.clip[i1],
      alpha,
      this.scratchPlayers,
      this.scratchShuttle
    );
  }

  public getStatus(): ReplayStatus {
    return {
      active: this.active,
      playing: this.playing,
      speed: this.speed,
      angle: this.angle,
      progress: this.clip.length > 1 ? this.frameCursor / (this.clip.length - 1) : 0,
      label: this.clipLabel,
    };
  }
}
