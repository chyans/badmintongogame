import type { MatchSnapshot } from '@shared/types.ts';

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
 * Captures the last ~6.5 seconds of real MatchSnapshot frames during rallies
 * and replays impressive points in slow-motion from alternate broadcast angles
 * without altering gameplay physics or delaying normal play.
 */
export class ReplaySystem {
  private readonly maxFrames = 195; // ~6.5s at 30Hz (half memory & GC vs 60Hz deep cloning)
  private liveBuffer: MatchSnapshot[] = [];
  private clip: MatchSnapshot[] = [];
  private clipLabel = 'INSTANT REPLAY';
  private recordTickToggle = false;

  public active = false;
  public playing = true;
  public speed = 0.4; // smooth 0.4x broadcast slow-motion default
  public angle: ReplayCameraAngle = 'broadcast_side';
  private frameCursor = 0;
  private lastPointEventId = -1;

  public reset(): void {
    this.liveBuffer = [];
    this.clip = [];
    this.active = false;
    this.playing = true;
    this.frameCursor = 0;
    this.lastPointEventId = -1;
    this.recordTickToggle = false;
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

    if (snap.phase === 'pre_serve' && this.liveBuffer.length > 15 && snap.rallyShots === 0) {
      // Keep only the last 15 pre-serve frames (~0.5s) so clips start right around serve action
      this.liveBuffer = this.liveBuffer.slice(-15);
    }

    const ev = snap.lastEvent;
    const isPointEnd =
      Boolean(ev && ev.id !== this.lastPointEventId) &&
      (ev?.type === 'in' ||
        ev?.type === 'out' ||
        ev?.type === 'fault' ||
        ev?.type === 'game_won' ||
        ev?.type === 'match_won');

    // Record at 30Hz (plus always capture point-ending event frames)
    this.recordTickToggle = !this.recordTickToggle;
    if (this.recordTickToggle || isPointEnd) {
      this.liveBuffer.push(this.cloneSnapshotLight(snap));
      if (this.liveBuffer.length > this.maxFrames + 30) {
        // Trim in batches of 30 instead of O(N) shift() every single frame!
        this.liveBuffer = this.liveBuffer.slice(-this.maxFrames);
      }
    }

    if (ev && isPointEnd) {
      this.lastPointEventId = ev.id;
      if (this.liveBuffer.length >= 14) {
        // Freeze the last ~4.5 seconds of action as the replayable clip
        this.clip = this.liveBuffer.slice(-135);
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

  public hasClip(): boolean {
    return this.clip.length >= 14;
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
      this.frameCursor += dt * 30 * this.speed;
      if (this.frameCursor >= this.clip.length - 1) {
        this.frameCursor = 0; // loop smoothly until user clicks Return to Live
      }
    }
    const idx = Math.max(0, Math.min(this.clip.length - 1, Math.floor(this.frameCursor)));
    return this.clip[idx];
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
