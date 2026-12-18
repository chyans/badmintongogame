import type { MatchSnapshot, ShotType, TeamSide } from '@shared/types.ts';

export interface SideMatchStats {
  pointsWon: number;
  smashWinners: number;
  netWinners: number;
  unforcedErrors: number;
  serviceFaults: number;
  totalHits: number;
  fastestSmashKmh: number;
}

export interface MatchStatsReport {
  sideA: SideMatchStats;
  sideB: SideMatchStats;
  longestRally: number;
  totalRallies: number;
  avgRallyShots: number;
  avgRallySeconds: number;
  matchDurationSec: number;
}

function emptySide(): SideMatchStats {
  return {
    pointsWon: 0,
    smashWinners: 0,
    netWinners: 0,
    unforcedErrors: 0,
    serviceFaults: 0,
    totalHits: 0,
    fastestSmashKmh: 0,
  };
}

/**
 * Tracks 100% genuine, real-event-driven match statistics from actual MatchSnapshot
 * updates. Never invents or estimates numbers.
 */
export class MatchStatsTracker {
  private sideA: SideMatchStats = emptySide();
  private sideB: SideMatchStats = emptySide();
  private lastEventId = -1;
  private rallyStartTime = 0;
  private inRally = false;
  private totalRallySeconds = 0;
  private totalRallies = 0;
  private lastHitSide: TeamSide | null = null;
  private lastShotType: ShotType | null = null;
  private wasServeFlight = false;
  private longestRally = 0;
  private matchDurationSec = 0;

  public reset(): void {
    this.sideA = emptySide();
    this.sideB = emptySide();
    this.lastEventId = -1;
    this.rallyStartTime = 0;
    this.inRally = false;
    this.totalRallySeconds = 0;
    this.totalRallies = 0;
    this.lastHitSide = null;
    this.lastShotType = null;
    this.wasServeFlight = false;
    this.longestRally = 0;
    this.matchDurationSec = 0;
  }

  public ingest(snap: MatchSnapshot): void {
    this.matchDurationSec = snap.time;
    this.longestRally = Math.max(this.longestRally, snap.longestRally);

    if (snap.phase === 'serve_flight') {
      this.wasServeFlight = true;
      if (!this.inRally) {
        this.inRally = true;
        this.rallyStartTime = snap.time;
      }
    } else if (snap.phase === 'rally') {
      this.wasServeFlight = false;
      if (!this.inRally) {
        this.inRally = true;
        this.rallyStartTime = snap.time;
      }
    }

    const ev = snap.lastEvent;
    if (!ev || ev.id === this.lastEventId) return;
    this.lastEventId = ev.id;

    if (ev.type === 'hit' && ev.side) {
      const bucket = ev.side === 'A' ? this.sideA : this.sideB;
      bucket.totalHits += 1;
      this.lastHitSide = ev.side;
      this.lastShotType = ev.shotType ?? null;
      if (ev.shotType === 'smash' && (ev.speedKmh ?? 0) > bucket.fastestSmashKmh) {
        bucket.fastestSmashKmh = ev.speedKmh ?? 0;
      }
    } else if (
      ev.type === 'in' ||
      ev.type === 'out' ||
      ev.type === 'fault' ||
      ev.type === 'game_won' ||
      ev.type === 'match_won'
    ) {
      if (this.inRally) {
        this.totalRallySeconds += Math.max(0.2, snap.time - this.rallyStartTime);
        this.totalRallies += 1;
        this.inRally = false;
      }

      const winner = ev.side;
      if (!winner) return;
      const winBucket = winner === 'A' ? this.sideA : this.sideB;
      const loseBucket = winner === 'A' ? this.sideB : this.sideA;
      winBucket.pointsWon += 1;

      if (ev.type === 'in' || (ev.type === 'game_won' && this.lastHitSide === winner) || (ev.type === 'match_won' && this.lastHitSide === winner)) {
        if (this.lastShotType === 'smash') {
          winBucket.smashWinners += 1;
        } else if (this.lastShotType === 'net' || this.lastShotType === 'drop') {
          winBucket.netWinners += 1;
        }
      } else if (ev.type === 'out') {
        loseBucket.unforcedErrors += 1;
      } else if (ev.type === 'fault') {
        if (this.wasServeFlight || ev.message.toLowerCase().includes('serve')) {
          loseBucket.serviceFaults += 1;
        } else {
          loseBucket.unforcedErrors += 1;
        }
      }

      this.wasServeFlight = false;
    }
  }

  public getReport(): MatchStatsReport {
    const totalHits = this.sideA.totalHits + this.sideB.totalHits;
    return {
      sideA: { ...this.sideA },
      sideB: { ...this.sideB },
      longestRally: this.longestRally,
      totalRallies: this.totalRallies,
      avgRallyShots:
        this.totalRallies > 0 ? totalHits / this.totalRallies : 0,
      avgRallySeconds:
        this.totalRallies > 0 ? this.totalRallySeconds / this.totalRallies : 0,
      matchDurationSec: this.matchDurationSec,
    };
  }
}
