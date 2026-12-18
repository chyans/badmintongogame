import { BWF_RULES, COURT, PHYSICS } from './constants.ts';
import type {
  CourtBox,
  MatchFormat,
  ScoreState,
  TeamSide,
  Vec3,
} from './types.ts';

export interface CourtBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function getBoxXRange(
  side: TeamSide,
  box: CourtBox,
  format: MatchFormat
): { minX: number; maxX: number } {
  const halfW =
    format === '1v1' ? COURT.SINGLES_HALF_WIDTH : COURT.DOUBLES_HALF_WIDTH;
  const tol = PHYSICS.SHUTTLE_CORK_RADIUS;

  // Facing +Z (Team A, z < 0): Right is -X, Left is +X
  // Facing -Z (Team B, z > 0): Right is +X, Left is -X
  const isNegativeX =
    (side === 'A' && box === 'right') || (side === 'B' && box === 'left');

  if (isNegativeX) {
    return { minX: -halfW - tol, maxX: tol };
  }
  return { minX: -tol, maxX: halfW + tol };
}

export function getServiceTargetBounds(
  servingSide: TeamSide,
  serviceBox: CourtBox,
  format: MatchFormat
): CourtBounds {
  const receivingSide: TeamSide = servingSide === 'A' ? 'B' : 'A';
  const { minX, maxX } = getBoxXRange(receivingSide, serviceBox, format);
  const tol = PHYSICS.SHUTTLE_CORK_RADIUS;

  const minDistZ = COURT.SHORT_SERVICE_LINE - tol;
  const maxDistZ =
    (format === '2v2' ? COURT.DOUBLES_LONG_SERVICE_Z : COURT.HALF_LENGTH) + tol;

  if (receivingSide === 'B') {
    return { minX, maxX, minZ: minDistZ, maxZ: maxDistZ };
  }
  return { minX, maxX, minZ: -maxDistZ, maxZ: -minDistZ };
}

export function getRallySideBounds(
  landingSide: TeamSide,
  format: MatchFormat
): CourtBounds {
  const halfW =
    (format === '1v1' ? COURT.SINGLES_HALF_WIDTH : COURT.DOUBLES_HALF_WIDTH) +
    PHYSICS.SHUTTLE_CORK_RADIUS;
  const maxZ = COURT.HALF_LENGTH + PHYSICS.SHUTTLE_CORK_RADIUS;

  if (landingSide === 'B') {
    return { minX: -halfW, maxX: halfW, minZ: 0, maxZ };
  }
  return { minX: -halfW, maxX: halfW, minZ: -maxZ, maxZ: 0 };
}

export function isPointInBounds(pos: Vec3, bounds: CourtBounds): boolean {
  return (
    pos.x >= bounds.minX &&
    pos.x <= bounds.maxX &&
    pos.z >= bounds.minZ &&
    pos.z <= bounds.maxZ
  );
}

export function getSpawnPositionForBox(
  side: TeamSide,
  box: CourtBox,
  isServer: boolean,
  isReceiver: boolean,
  format: MatchFormat
): Vec3 {
  const zSign = side === 'A' ? -1 : 1;
  const xSign =
    (side === 'A' && box === 'right') || (side === 'B' && box === 'left')
      ? -1
      : 1;

  const offsetX = format === '1v1' ? (isServer || isReceiver ? 0.85 : 0) : 1.38;
  let offsetZ = 3.65;
  if (isServer) {
    offsetZ = format === '2v2' ? 2.48 : 2.95;
  } else if (isReceiver) {
    offsetZ = format === '2v2' ? 2.85 : 3.75;
  } else if (format === '2v2') {
    // Server's or receiver's partner covers front/back
    offsetZ = 4.45;
  }

  return {
    x: xSign * offsetX,
    y: 0,
    z: zSign * offsetZ,
  };
}

export function createInitialScoreState(
  teamAIds: string[],
  teamBIds: string[]
): ScoreState {
  return {
    pointsA: 0,
    pointsB: 0,
    gamesA: 0,
    gamesB: 0,
    gameHistory: [],
    currentGame: 1,
    servingSide: 'A',
    servingPlayerId: teamAIds[0],
    receivingPlayerId: teamBIds[0],
    serviceBox: 'right',
    doublesRightPlayerA: teamAIds[0],
    doublesRightPlayerB: teamBIds[0],
    swappedEnds: false,
  };
}

function otherMember(ids: string[], currentId: string): string {
  if (ids.length <= 1) return ids[0];
  return ids[0] === currentId ? ids[1] : ids[0];
}

export interface PointAwardOutcome {
  gameWonBy: TeamSide | null;
  matchWonBy: TeamSide | null;
  enteredInterval: boolean;
}

export function awardRallyPoint(
  score: ScoreState,
  winner: TeamSide,
  format: MatchFormat,
  teamAIds: string[],
  teamBIds: string[]
): PointAwardOutcome {
  const prevServingSide = score.servingSide;
  const prevMax = Math.max(score.pointsA, score.pointsB);

  if (winner === 'A') score.pointsA += 1;
  else score.pointsB += 1;

  const newMax = Math.max(score.pointsA, score.pointsB);
  const enteredInterval =
    prevMax < BWF_RULES.INTERVAL_POINT && newMax >= BWF_RULES.INTERVAL_POINT;

  // Check if game ended under BWF 21-point deuce-to-30 rules
  const winPts = winner === 'A' ? score.pointsA : score.pointsB;
  const losePts = winner === 'A' ? score.pointsB : score.pointsA;
  const gameOver =
    (winPts >= BWF_RULES.POINTS_TO_WIN && winPts - losePts >= 2) ||
    winPts >= BWF_RULES.MAX_POINTS;

  if (gameOver) {
    score.gameHistory.push({ a: score.pointsA, b: score.pointsB });
    if (winner === 'A') score.gamesA += 1;
    else score.gamesB += 1;

    const matchOver =
      score.gamesA >= BWF_RULES.GAMES_TO_WIN_MATCH ||
      score.gamesB >= BWF_RULES.GAMES_TO_WIN_MATCH;

    if (matchOver) {
      return { gameWonBy: winner, matchWonBy: winner, enteredInterval: false };
    }

    // Prepare next game
    score.currentGame += 1;
    score.pointsA = 0;
    score.pointsB = 0;
    score.servingSide = winner;
    score.serviceBox = 'right';
    score.swappedEnds = !score.swappedEnds;
    score.servingPlayerId =
      winner === 'A' ? score.doublesRightPlayerA : score.doublesRightPlayerB;
    score.receivingPlayerId =
      winner === 'A' ? score.doublesRightPlayerB : score.doublesRightPlayerA;

    return { gameWonBy: winner, matchWonBy: null, enteredInterval: false };
  }

  // Rally continues in current game
  score.servingSide = winner;
  const serverPts = winner === 'A' ? score.pointsA : score.pointsB;
  const nextBox: CourtBox = serverPts % 2 === 0 ? 'right' : 'left';
  score.serviceBox = nextBox;

  if (format === '1v1') {
    score.servingPlayerId = winner === 'A' ? teamAIds[0] : teamBIds[0];
    score.receivingPlayerId = winner === 'A' ? teamBIds[0] : teamAIds[0];
  } else {
    // BWF Doubles rotation: only serving team swaps boxes when scoring while holding serve
    if (winner === prevServingSide) {
      if (winner === 'A') {
        score.doublesRightPlayerA = otherMember(teamAIds, score.doublesRightPlayerA);
      } else {
        score.doublesRightPlayerB = otherMember(teamBIds, score.doublesRightPlayerB);
      }
    }

    const servRightId =
      winner === 'A' ? score.doublesRightPlayerA : score.doublesRightPlayerB;
    const servTeamIds = winner === 'A' ? teamAIds : teamBIds;
    score.servingPlayerId =
      nextBox === 'right' ? servRightId : otherMember(servTeamIds, servRightId);

    const recRightId =
      winner === 'A' ? score.doublesRightPlayerB : score.doublesRightPlayerA;
    const recTeamIds = winner === 'A' ? teamBIds : teamAIds;
    score.receivingPlayerId =
      nextBox === 'right' ? recRightId : otherMember(recTeamIds, recRightId);
  }

  return { gameWonBy: null, matchWonBy: null, enteredInterval };
}
