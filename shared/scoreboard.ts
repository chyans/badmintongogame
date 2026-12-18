import type { MatchFormat, RallyPhase, ScoreState, TeamSide } from './types.ts';

export type ScoreboardPressureKind = 'none' | 'game_point' | 'match_point';

export interface ScoreboardPressureState {
  kind: ScoreboardPressureKind;
  side: TeamSide | 'BOTH' | null;
}

export interface PreviousGameColumn {
  gameNumber: number;
  a: number;
  b: number;
  winner: TeamSide | null;
}

export interface ScoreboardViewModel {
  categoryLabel: string;
  gameLabel: string;
  badgeText: string;
  badgeTone: 'live' | 'serve' | 'gold' | 'matchpt' | 'neutral';
  teamAName: string;
  teamBName: string;
  isDoubles: boolean;
  servingSide: TeamSide;
  pointsA: number;
  pointsB: number;
  gamesA: number;
  gamesB: number;
  previousGames: PreviousGameColumn[];
  pressure: ScoreboardPressureState;
}

/**
 * Computes BWF Game Point / Match Point state directly from live score state.
 */
export function getScoreboardPressureState(score: ScoreState): ScoreboardPressureState {
  const gpA = score.pointsA === 29 || (score.pointsA >= 20 && score.pointsA > score.pointsB);
  const gpB = score.pointsB === 29 || (score.pointsB >= 20 && score.pointsB > score.pointsA);
  if (!gpA && !gpB) return { kind: 'none', side: null };

  const mpA = gpA && score.gamesA === 1;
  const mpB = gpB && score.gamesB === 1;
  if (mpA || mpB) {
    return { kind: 'match_point', side: mpA && mpB ? 'BOTH' : mpA ? 'A' : 'B' };
  }
  return { kind: 'game_point', side: gpA && gpB ? 'BOTH' : gpA ? 'A' : 'B' };
}

/**
 * Formats match category and live BWF broadcast scoreboard data strictly from actual match state.
 */
export function buildScoreboardViewModel(params: {
  format: MatchFormat;
  phase: RallyPhase;
  score: ScoreState;
  teamANames: string[];
  teamBNames: string[];
}): ScoreboardViewModel {
  const { format, phase, score, teamANames, teamBNames } = params;
  const isDoubles = format === '2v2';
  const categoryLabel = isDoubles ? 'Doubles' : "Men's Singles";
  const gameLabel = `Game ${score.currentGame}`;

  const pressure = getScoreboardPressureState(score);
  let badgeText = 'LIVE';
  let badgeTone: ScoreboardViewModel['badgeTone'] = 'live';
  if (phase === 'match_over') {
    badgeText = 'FINAL';
    badgeTone = 'gold';
  } else if (phase === 'interval') {
    badgeText = 'INTERVAL';
    badgeTone = 'neutral';
  } else if (pressure.kind === 'match_point') {
    badgeText = 'MATCH PT';
    badgeTone = 'matchpt';
  } else if (pressure.kind === 'game_point') {
    badgeText = 'GAME PT';
    badgeTone = 'gold';
  } else if (phase === 'pre_serve') {
    badgeText = 'SERVE';
    badgeTone = 'serve';
  }

  // On match_over, gameHistory already contains the concluding game while pointsA/B still show its score,
  // so only render strictly prior games as previous-game columns to avoid repeating the final game.
  const priorSliceCount =
    phase === 'match_over'
      ? Math.max(0, score.gameHistory.length - 1)
      : score.gameHistory.length;
  const previousGames: PreviousGameColumn[] = score.gameHistory
    .slice(0, Math.min(2, priorSliceCount))
    .map((g, idx) => ({
      gameNumber: idx + 1,
      a: g.a,
      b: g.b,
      winner: g.a > g.b ? 'A' : g.b > g.a ? 'B' : null,
    }));

  return {
    categoryLabel,
    gameLabel,
    badgeText,
    badgeTone,
    teamAName: teamANames.join(' / '),
    teamBName: teamBNames.join(' / '),
    isDoubles,
    servingSide: score.servingSide,
    pointsA: score.pointsA,
    pointsB: score.pointsB,
    gamesA: score.gamesA,
    gamesB: score.gamesB,
    previousGames,
    pressure,
  };
}
