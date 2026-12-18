import { getCountryByCode } from '@shared/countries.ts';

export type TournamentId =
  | 'world_tour'
  | 'apex_open'
  | 'championship'
  | 'finals'
  | 'club_series';

export interface SponsorBrand {
  id: string;
  name: string;
  sub: string;
  bg: string;
  accent: string;
  textColor: string;
  emblem: 'diamond' | 'chevron' | 'ring' | 'wave' | 'crest' | 'bars';
  cardTheme?: 'yellow' | 'white' | 'dark' | 'coral';
  cornerAccent?: string;
  /** Optional drop-in URL to replace procedural canvas mark with a licensed real-world logo */
  customLogoUrl?: string;
}

export interface TournamentConfig {
  id: TournamentId;
  name: string;
  shortName: string;
  tierBadge: string;
  city: string;
  presentedBy: string;
  netSponsor: string;
  primaryAccent: string;
  secondaryAccent: string;
  courtColor: string;
  surroundColor: string;
  backdropColor: string;
  hardwareColor: string;
  arenaBg: string;
  tunnelGlow: string;
  bannerPalette: Array<{ title: string; year: string; bg: string; acc: string }>;
  sponsors: SponsorBrand[];
}

export const DEFAULT_SPONSORS: Record<string, SponsorBrand> = {
  aerox: {
    id: 'aerox',
    name: 'AEROX',
    sub: 'OFFICIAL RACKET & COURT',
    bg: '#172336',
    accent: '#94a3b8',
    cornerAccent: '#1f324d',
    textColor: '#f1f5f9',
    emblem: 'chevron',
    cardTheme: 'dark',
  },
  apexBank: {
    id: 'go_bank',
    name: 'GO BANK',
    sub: 'GLOBAL TOUR PARTNER',
    bg: '#173b3c',
    accent: '#d1fae5',
    cornerAccent: '#122e30',
    textColor: '#f8fafc',
    emblem: 'diamond',
    cardTheme: 'dark',
  },
  volt: {
    id: 'volt',
    name: 'VOLT ENERGY',
    sub: 'OFFICIAL HYDRATION',
    bg: '#1c222e',
    accent: '#cbd5e1',
    cornerAccent: '#293244',
    textColor: '#f1f5f9',
    emblem: 'wave',
    cardTheme: 'dark',
  },
  apexTour: {
    id: 'apex_tour',
    name: 'PURE COURT',
    sub: 'PRO BADMINTON',
    bg: '#6d252e',
    accent: '#f8fafc',
    cornerAccent: '#541b22',
    textColor: '#ffffff',
    emblem: 'crest',
    cardTheme: 'dark',
  },
  kronos: {
    id: 'kronos',
    name: 'KRONOS',
    sub: 'OFFICIAL TIMEKEEPER',
    bg: '#182438',
    accent: '#e2e8f0',
    cornerAccent: '#243552',
    textColor: '#f8fafc',
    emblem: 'ring',
    cardTheme: 'dark',
  },
  vpro: {
    id: 'vpro',
    name: 'V-PRO SPORT',
    sub: 'COURT PERFORMANCE',
    bg: '#16383a',
    accent: '#e2e8f0',
    cornerAccent: '#1e4b4d',
    textColor: '#f8fafc',
    emblem: 'bars',
    cardTheme: 'dark',
  },
  stride: {
    id: 'stride',
    name: 'STRIDE LAB',
    sub: 'OFFICIAL FOOTWEAR',
    bg: '#1e2430',
    accent: '#cbd5e1',
    cornerAccent: '#2c3547',
    textColor: '#f8fafc',
    emblem: 'chevron',
    cardTheme: 'dark',
  },
};

export const TOURNAMENTS: TournamentConfig[] = [
  {
    id: 'world_tour',
    name: 'GO WORLD TOUR',
    shortName: 'WORLD TOUR',
    tierBadge: 'SUPER 1000',
    city: 'TOKYO ARENA',
    presentedBy: 'KRONOS',
    netSponsor: 'AEROX',
    primaryAccent: '#1fa36f',
    secondaryAccent: '#cbd5e1',
    courtColor: '#287e58',
    surroundColor: '#163b7e',
    backdropColor: '#141820',
    hardwareColor: '#1b243b',
    arenaBg: '#161a22',
    tunnelGlow: '#202633',
    bannerPalette: [
      { title: 'WORLD TOUR', year: '2026', bg: '#161b24', acc: '#64748b' },
      { title: 'SUPER 1000', year: 'LIVE', bg: '#142022', acc: '#2d7a62' },
      { title: 'GO PRO', year: 'TOUR', bg: '#1c1820', acc: '#7c3a44' },
      { title: 'AEROX CUP', year: '2026', bg: '#161c26', acc: '#5c7290' },
    ],
    sponsors: [
      DEFAULT_SPONSORS.apexBank,
      DEFAULT_SPONSORS.aerox,
      DEFAULT_SPONSORS.apexTour,
      DEFAULT_SPONSORS.kronos,
      DEFAULT_SPONSORS.vpro,
      DEFAULT_SPONSORS.volt,
    ],
  },
  {
    id: 'apex_open',
    name: 'GO OPEN',
    shortName: 'GO OPEN',
    tierBadge: 'SUPER 750',
    city: 'BIRMINGHAM ARENA',
    presentedBy: 'AEROX',
    netSponsor: 'V-PRO SPORT',
    primaryAccent: '#258a64',
    secondaryAccent: '#cbd5e1',
    courtColor: '#267c56',
    surroundColor: '#183f84',
    backdropColor: '#151921',
    hardwareColor: '#1b243b',
    arenaBg: '#161a22',
    tunnelGlow: '#212734',
    bannerPalette: [
      { title: 'GO OPEN', year: '2026', bg: '#161b24', acc: '#5c7290' },
      { title: 'SUPER 750', year: 'OPEN', bg: '#142022', acc: '#2d7a62' },
      { title: 'ALL COURT', year: 'LIVE', bg: '#181d27', acc: '#64748b' },
      { title: 'KRONOS', year: 'TIME', bg: '#171b22', acc: '#8b95a5' },
    ],
    sponsors: [
      DEFAULT_SPONSORS.vpro,
      DEFAULT_SPONSORS.aerox,
      DEFAULT_SPONSORS.apexTour,
      DEFAULT_SPONSORS.kronos,
      DEFAULT_SPONSORS.apexBank,
      DEFAULT_SPONSORS.stride,
    ],
  },
  {
    id: 'finals',
    name: 'GO FINALS',
    shortName: 'GO FINALS',
    tierBadge: 'SEASON FINALS',
    city: 'SINGAPORE INDOOR',
    presentedBy: 'VOLT ENERGY',
    netSponsor: 'KRONOS',
    primaryAccent: '#258560',
    secondaryAccent: '#cbd5e1',
    courtColor: '#247652',
    surroundColor: '#153674',
    backdropColor: '#141820',
    hardwareColor: '#1b233a',
    arenaBg: '#151920',
    tunnelGlow: '#202530',
    bannerPalette: [
      { title: 'GO FINALS', year: '2026', bg: '#181c24', acc: '#8b95a5' },
      { title: 'TOP 8', year: 'ELITE', bg: '#142022', acc: '#2d7a62' },
      { title: 'GRAND', year: 'FINAL', bg: '#1a1a22', acc: '#7c3a44' },
      { title: 'VOLT', year: '2026', bg: '#171c25', acc: '#64748b' },
    ],
    sponsors: [
      DEFAULT_SPONSORS.kronos,
      DEFAULT_SPONSORS.aerox,
      DEFAULT_SPONSORS.volt,
      DEFAULT_SPONSORS.apexTour,
      DEFAULT_SPONSORS.apexBank,
      DEFAULT_SPONSORS.vpro,
    ],
  },
];

export function getTournament(id: TournamentId): TournamentConfig {
  return TOURNAMENTS.find((t) => t.id === id) ?? TOURNAMENTS[0];
}

export interface PlayerBroadcastBio {
  countryCode: string;
  flagColors: [string, string, string];
  flagOrient: 'h' | 'v';
  worldRank: number;
  seed?: number;
  style: string;
}

export function getPlayerBroadcastBio(
  name: string,
  isLocalHuman: boolean,
  explicitCountryCode?: string
): PlayerBroadcastBio {
  const lower = name.toLowerCase();
  let resolvedCode = explicitCountryCode?.trim().toUpperCase();
  if (!resolvedCode) {
    if (lower.includes('axelsen')) resolvedCode = 'DEN';
    else if (lower.includes('momota')) resolvedCode = 'JPN';
    else resolvedCode = 'INT';
  }
  const c = getCountryByCode(resolvedCode);
  const flagOrient: 'h' | 'v' = c.pattern === 'v3' ? 'v' : 'h';
  const flagColors: [string, string, string] = [c.c1, c.c2, c.c3 ?? c.c1];

  if (isLocalHuman) {
    return {
      countryCode: c.code,
      flagColors,
      flagOrient,
      worldRank: 4,
      seed: 2,
      style: 'All-Court Attacker',
    };
  }
  if (lower.includes('axelsen')) {
    return {
      countryCode: c.code,
      flagColors,
      flagOrient,
      worldRank: 1,
      seed: 1,
      style: 'Towering Power Smash',
    };
  }
  if (lower.includes('momota')) {
    return {
      countryCode: c.code,
      flagColors,
      flagOrient,
      worldRank: 3,
      seed: 3,
      style: 'Precision Net Control',
    };
  }
  return {
    countryCode: c.code,
    flagColors,
    flagOrient,
    worldRank: 7,
    style: 'Tour Contender',
  };
}
