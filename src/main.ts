import './styles/main.css';
import { initGA4NavigationTracking, trackVirtualPageView } from './analytics/ga4.ts';
import {
  AVATAR_CATALOG,
  EYE_COLOR_CATALOG,
  FACE_CATALOG,
  FACIAL_HAIR_CATALOG,
  HAIR_CATALOG,
  HAIR_COLOR_CATALOG,
  OUTFIT_CATALOG,
  RACKET_CATALOG,
  SHOE_CATALOG,
  type OutfitPreset,
  type ShoePreset,
} from '@shared/constants.ts';
import { COUNTRIES, getCountryByCode, renderCountryFlagSvg } from '@shared/countries.ts';
import { buildScoreboardViewModel } from '@shared/scoreboard.ts';
import {
  getMaxChargeCap,
  SHOT_CHARGE_PROFILES,
  STAMINA_CONFIG,
} from '@shared/staminaChargeConfig.ts';
import type {
  AIDifficulty,
  CharacterLoadout,
  MatchFormat,
  MatchSnapshot,
  PartyState,
  UserAccountPublic,
} from '@shared/types.ts';
import type { CameraMode, ShowcaseFocus } from './engine/CameraRig.ts';
import { normalizeHairStyleId } from './engine/CharacterAppearance.ts';
import { GameApp } from './engine/GameApp.ts';
import type { GraphicsQuality } from './engine/GraphicsPipeline.ts';
import { MatchStatsTracker } from './engine/MatchStatsTracker.ts';
import { PerfMonitor } from './engine/PerfMonitor.ts';
import type { ReplayStatus } from './engine/ReplaySystem.ts';
import {
  getPlayerBroadcastBio,
  getTournament,
  type PlayerBroadcastBio,
  type TournamentId,
} from './engine/Tournaments.ts';
import { getApiUrl, MultiplayerClient } from './network/MultiplayerClient.ts';

const STORAGE_KEY = 'badminton-go-loadout-v1';
initGA4NavigationTracking();
const LEGACY_STORAGE_KEY = 'apex-shuttle-loadout-v1';
const AUTH_TOKEN_KEY = 'badminton-go-auth-token-v1';
const LEGACY_AUTH_TOKEN_KEY = 'apex-shuttle-auth-token-v1';

function isSafeAvatarSrc(url?: string): url is string {
  if (!url) return false;
  if (AVATAR_CATALOG.some((a) => a.url === url)) return true;
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(url) && url.length <= 120_000;
}

function getAthleteInitials(name: string): string {
  const parts = (name || 'P1').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'P1').slice(0, 2).toUpperCase();
}

function renderAvatarEl(el: HTMLElement | null, avatarUrl?: string, name = 'Player 1'): void {
  if (!el) return;
  el.innerHTML = '';
  if (isSafeAvatarSrc(avatarUrl)) {
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.alt = `${name} profile picture`;
    img.loading = 'lazy';
    el.appendChild(img);
  } else {
    el.textContent = getAthleteInitials(name);
  }
}

async function compressAvatarImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a PNG, JPG, or WebP image file.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image is too large (max 12 MB).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not read that image file.'));
      i.src = objectUrl;
    });
    const size = 192;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    const minSide = Math.min(img.naturalWidth || size, img.naturalHeight || size);
    const sx = Math.max(0, ((img.naturalWidth || minSide) - minSide) * 0.5);
    const sy = Math.max(0, ((img.naturalHeight || minSide) - minSide) * 0.5);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

    const candidates: Array<[string, number]> = [
      ['image/webp', 0.84],
      ['image/webp', 0.66],
      ['image/jpeg', 0.82],
      ['image/jpeg', 0.64],
    ];
    for (const [mime, quality] of candidates) {
      const dataUrl = canvas.toDataURL(mime, quality);
      if (dataUrl.startsWith(`data:${mime}`) && dataUrl.length <= 95_000) {
        return dataUrl;
      }
    }
    throw new Error('Could not compress image under 95 KB.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function loadSavedLoadout(): CharacterLoadout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CharacterLoadout;
      return {
        countryCode: 'INT',
        ...parsed,
        modelUrl: undefined,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    displayName: 'Player 1',
    countryCode: 'INT',
    skinTone: '#e0a984',
    faceId: FACE_CATALOG[0].id,
    eyeColor: EYE_COLOR_CATALOG[0].hex,
    facialHair: 'clean',
    hairColor: HAIR_COLOR_CATALOG[0].hex,
    hairStyle: 'quiff',
    outfitId: OUTFIT_CATALOG[0].id,
    jerseyColor: OUTFIT_CATALOG[0].jerseyColor,
    shortsColor: OUTFIT_CATALOG[0].shortsColor,
    shoeId: SHOE_CATALOG[0].id,
    shoeColor: SHOE_CATALOG[0].upperColor,
    racketId: RACKET_CATALOG[0].id,
  };
}

function saveLoadout(loadout: CharacterLoadout): void {
  try {
    const { modelUrl: _omit, ...persist } = loadout;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persist));
  } catch {
    // ignore
  }
}

const loadout: CharacterLoadout = loadSavedLoadout();
const statsTracker = new MatchStatsTracker();
let activeTournamentId: TournamentId = 'world_tour';
let soloFormat: MatchFormat = '1v1';
let soloDifficulty: AIDifficulty = 'national';
let createPartyFormat: MatchFormat = '1v1';
let activeParty: PartyState | null = null;
let inMatch = false;
let calloutHideTimer: ReturnType<typeof setTimeout> | null = null;
let majorHideTimer: ReturnType<typeof setTimeout> | null = null;
let introHideTimer: ReturnType<typeof setTimeout> | null = null;
let replayPillHideTimer: ReturnType<typeof setTimeout> | null = null;
let lastCalloutEventId = -1;
let lastPtsA = -1;
let lastPtsB = -1;
let lastPressureKey = '';
let lastContextSignature = '';
let lastScorebugFlagSig = '';
let lastTeamAName = 'PLAYER 1';
let lastTeamBName = 'V. AXELSEN AI';
let hudPrev = {
  isDoubles: false,
  format: '',
  game: '',
  nameA: '',
  nameB: '',
  gamesA: -1,
  gamesB: -1,
  servingSide: '',
  serviceInfo: '',
  rallyShots: -1,
  clockSec: -1,
  badgeKey: '',
  staminaPctRounded: -1,
  staminaWidth: '',
  staminaTier: '',
  statusText: '',
  statusTone: '',
  moveSpeed: '',
  oppShow: false,
  oppPct: -1,
  oppWidth: '',
  oppTone: '',
  radarKmh: -1,
};
let onlineCursorOpen = false;
let showControlsGuide = true;
let touchMode: 'auto' | 'on' | 'off' = 'auto';
let graphicsQuality: GraphicsQuality = 'high';
let mpRef: MultiplayerClient | null = null;
const perfMonitor = new PerfMonitor((enabled) => {
  mpRef?.subscribePerf(enabled);
});

const SETTINGS_KEY = 'badminton-go-settings-v1';
const LEGACY_SETTINGS_KEY = 'apex-shuttle-settings-v1';

interface SavedSettings {
  touchMode?: 'auto' | 'on' | 'off';
  showGuide?: boolean;
  volume?: number;
  reverb?: boolean;
  sens?: number;
  graphics?: GraphicsQuality;
  tournament?: TournamentId;
}

function loadSettings(): SavedSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY) ?? localStorage.getItem(LEGACY_SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as SavedSettings) : {};
  } catch {
    return {};
  }
}

function saveSettings(): void {
  try {
    const payload: SavedSettings = {
      touchMode,
      showGuide: showControlsGuide,
      volume: app.audio.volume,
      reverb: app.audio.reverbEnabled,
      sens: app.getLookSensitivity(),
      graphics: graphicsQuality,
      tournament: activeTournamentId,
    };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const menuOverlay = $('menu-overlay');
const hud = $('hud');
const pauseModal = $('pause-modal');
const matchOverModal = $('match-over-modal');
const prematchOverlay = $('prematch-overlay');
const replayOverlay = $('replay-overlay');
const serverPill = $('server-pill');

function formatClock(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function triggerScorePop(el: HTMLElement): void {
  el.classList.remove('score-pop');
  void el.offsetWidth;
  el.classList.add('score-pop');
}

function syncCameraUI(mode: CameraMode): void {
  $('set-cam-mode')
    .querySelectorAll<HTMLButtonElement>('.seg')
    .forEach((b) => b.classList.toggle('active', b.dataset.val === mode));
}

function syncZoomUI(zoomFactor: number): void {
  const slider = $<HTMLInputElement>('slider-zoom');
  const pct = Math.round((1 / zoomFactor) * 100);
  slider.value = String(Math.round(zoomFactor * 100));
  $('val-zoom').textContent = `${pct}%`;
}

function syncAudioUI(): void {
  const on = !app.audio.muted;

  const muteToggle = $('btn-audio-mute-setting');
  muteToggle.textContent = on ? 'ON' : 'OFF';
  muteToggle.classList.toggle('on', on);

  const revToggle = $('btn-audio-reverb-setting');
  revToggle.textContent = app.audio.reverbEnabled ? 'ON' : 'OFF';
  revToggle.classList.toggle('on', app.audio.reverbEnabled);

  const volPct = Math.round(app.audio.volume * 100);
  ($<HTMLInputElement>('slider-volume')).value = String(volPct);
  $('val-volume').textContent = `${volPct}%`;
}

function renderFlagHTML(bio: PlayerBroadcastBio): string {
  return `${renderCountryFlagSvg(bio.countryCode, 'flag-swatch-svg')}<span class="flag-code">${bio.countryCode}</span>`;
}

function renderScorebugFlagSVG(bio: PlayerBroadcastBio): string {
  return renderCountryFlagSvg(bio.countryCode, 'sb-flag-svg');
}

const STAT_ROW_ICONS: Record<string, string> = {
  points: `<svg viewBox="0 0 18 18" fill="none"><path d="M5 3H13V7.5C13 9.7 11.2 11.5 9 11.5C6.8 11.5 5 9.7 5 7.5V3Z" fill="currentColor"/><path d="M5 4.8H3C3 7.3 4 8.5 5.4 8.5M13 4.8H15C15 7.3 14 8.5 12.6 8.5" stroke="currentColor" stroke-width="1.3"/><path d="M9 11.5V14.5M6.2 15H11.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  smash: `<svg viewBox="0 0 18 18" fill="none"><circle cx="9.8" cy="4.2" r="1.8" fill="currentColor"/><path d="M5.5 2.5L8.2 6.8L12.8 5.2M8.4 7L7.5 11.2L5 15.5M8.2 11L11.5 15.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  net: `<svg viewBox="0 0 18 18" fill="none"><path d="M3 5.5H15V12.5H3V5.5Z" stroke="currentColor" stroke-width="1.4"/><path d="M3 8.8H15M7 5.5V12.5M11 5.5V12.5" stroke="currentColor" stroke-width="1.1" opacity="0.8"/></svg>`,
  error: `<svg viewBox="0 0 18 18" fill="none"><path d="M9 2.6L16 14.8H2L9 2.6Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 7V10.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="9" cy="12.6" r="0.9" fill="currentColor"/></svg>`,
  fault: `<svg viewBox="0 0 18 18" fill="none"><path d="M9 3L12.2 9.2H5.8L9 3Z" fill="currentColor" opacity="0.88"/><circle cx="9" cy="12.2" r="2.1" fill="currentColor"/><path d="M4.2 14.8L13.8 5.2" stroke="#f87171" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  speed: `<svg viewBox="0 0 18 18" fill="none"><path d="M10.2 2L4.2 10H9L7.8 16L13.8 8H9L10.2 2Z" fill="currentColor"/></svg>`,
};

let cachedPortraits: { sideA: string | null; sideB: string | null } = { sideA: null, sideB: null };

function renderStatsComparison(
  containerId: string,
  nameA: string,
  nameB: string,
  refreshPortraits = false
): void {
  const rep = statsTracker.getReport();
  const isFullPause = containerId === 'pause-stats-table';
  if (isFullPause && refreshPortraits) {
    try {
      cachedPortraits = app.capturePlayerPortraits();
    } catch {
      cachedPortraits = { sideA: null, sideB: null };
    }
  }

  const rows: Array<{ icon: string; label: string; a: number; b: number; suffix?: string }> = [
    { icon: STAT_ROW_ICONS.points, label: 'TOTAL POINTS', a: rep.sideA.pointsWon, b: rep.sideB.pointsWon },
    { icon: STAT_ROW_ICONS.smash, label: 'SMASH WINNERS', a: rep.sideA.smashWinners, b: rep.sideB.smashWinners },
    { icon: STAT_ROW_ICONS.net, label: 'NET / DROP WINNERS', a: rep.sideA.netWinners, b: rep.sideB.netWinners },
    { icon: STAT_ROW_ICONS.error, label: 'UNFORCED ERRORS', a: rep.sideA.unforcedErrors, b: rep.sideB.unforcedErrors },
    { icon: STAT_ROW_ICONS.fault, label: 'SERVICE FAULTS', a: rep.sideA.serviceFaults, b: rep.sideB.serviceFaults },
    { icon: STAT_ROW_ICONS.speed, label: 'FASTEST SMASH', a: rep.sideA.fastestSmashKmh, b: rep.sideB.fastestSmashKmh, suffix: ' km/h' },
  ];

  const renderPortrait = (src: string | null, side: 'a' | 'b', initials: string) =>
    src
      ? `<div class="sc-portrait side-${side}"><img src="${src}" alt="" /></div>`
      : `<div class="sc-portrait side-${side} fallback"><span>${initials}</span></div>`;

  const initA = nameA.trim().slice(0, 2).toUpperCase() || 'P1';
  const initB = nameB.trim().slice(0, 2).toUpperCase() || 'AI';

  const headerHtml = isFullPause
    ? `
      <div class="sc-matchup-banner">
        <div class="sc-player left">
          <span class="sc-slash blue"></span>
          ${renderPortrait(cachedPortraits.sideA, 'a', initA)}
          <div class="sc-p-meta">
            <strong class="sc-p-name">${nameA}</strong>
            <span class="sc-p-role">YOU</span>
          </div>
        </div>
        <div class="sc-vs-badge"><span>VS</span></div>
        <div class="sc-player right">
          <div class="sc-p-meta right">
            <strong class="sc-p-name">${nameB}</strong>
            <span class="sc-p-role">${activeParty ? 'OPPONENT' : 'PRO AI'}</span>
          </div>
          ${renderPortrait(cachedPortraits.sideB, 'b', initB)}
          <span class="sc-slash red"></span>
        </div>
      </div>
    `
    : `<div class="sc-header"><span class="sc-team-a">${nameA}</span><span class="sc-mid">MATCH COMPARISON</span><span class="sc-team-b">${nameB}</span></div>`;

  const rowsHtml = rows
    .map((r) => {
      const total = Math.max(1, r.a + r.b);
      const pctA = r.a === 0 && r.b === 0 ? 50 : Math.round((r.a / total) * 100);
      const pctB = 100 - pctA;
      const suf = r.suffix ?? '';
      return `
        <div class="sc-row">
          <div class="sc-vals">
            <strong class="sc-val-a">${r.a}${suf}</strong>
            <span class="sc-label">${r.icon}<em>${r.label}</em></span>
            <strong class="sc-val-b">${r.b}${suf}</strong>
          </div>
          <div class="sc-bar-track">
            <span class="sc-bar-a" style="width:${pctA}%"></span>
            <span class="sc-bar-b" style="width:${pctB}%"></span>
          </div>
        </div>
      `;
    })
    .join('');

  const footerHtml = isFullPause
    ? `
      <div class="sc-meta-footer">
        <div class="sc-meta-item">
          <svg viewBox="0 0 22 22" fill="none" aria-hidden="true">
            <circle cx="11" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/>
            <path d="M11 8V12L13.8 13.8M8.5 2.5H13.5M11 2.5V4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
          </svg>
          <div>
            <span>MATCH TIME</span>
            <strong>${formatClock(rep.matchDurationSec)}</strong>
          </div>
        </div>
        <div class="sc-meta-item">
          <svg viewBox="0 0 22 22" fill="none" aria-hidden="true">
            <path d="M16 4L9 11L11.5 13.5L18.5 6.5L16 4Z" stroke="currentColor" stroke-width="1.5"/>
            <circle cx="8" cy="14" r="3" fill="currentColor"/>
          </svg>
          <div>
            <span>LONGEST RALLY</span>
            <strong>${rep.longestRally} ${rep.longestRally === 1 ? 'SHOT' : 'SHOTS'}</strong>
          </div>
        </div>
        <div class="sc-meta-item">
          <svg viewBox="0 0 22 22" fill="none" aria-hidden="true">
            <rect x="4" y="12" width="3.2" height="6.5" rx="0.7" fill="currentColor"/>
            <rect x="9.4" y="8" width="3.2" height="10.5" rx="0.7" fill="currentColor"/>
            <rect x="14.8" y="4" width="3.2" height="14.5" rx="0.7" fill="currentColor"/>
          </svg>
          <div>
            <span>RALLY AVG.</span>
            <strong>${rep.avgRallyShots.toFixed(1)} SHOTS</strong>
          </div>
        </div>
      </div>
    `
    : '';

  $(containerId).innerHTML = `${headerHtml}<div class="sc-rows-card">${rowsHtml}</div>${footerHtml}`;
}

function syncReplayUI(status: ReplayStatus): void {
  replayOverlay.classList.toggle('hidden', !status.active);
  hud.classList.toggle('hidden', !inMatch || status.active);
  if (!status.active) return;

  $('replay-label').textContent = status.label;
  $('replay-progress-fill').style.width = `${Math.round(status.progress * 100)}%`;
  $('btn-replay-play').textContent = status.playing ? 'Pause' : 'Play';
  $('btn-replay-speed').textContent = `${status.speed}x ${status.speed < 1 ? 'Slow-Mo' : 'Normal'}`;
  const angleLabels = {
    broadcast_side: 'Cam: Side TV',
    low_smash: 'Cam: Low Smash',
    overhead: 'Cam: Overhead',
  };
  $('btn-replay-angle').textContent = angleLabels[status.angle];
}

function applyTournamentIdentity(id: TournamentId): void {
  const tour = getTournament(id);
  activeTournamentId = tour.id;
  app.setTournament(tour);
  $('hud-tour-name').textContent = tour.name;
  $('hud-sponsor-tag').textContent = tour.presentedBy;
  const metaSeason = document.querySelector('.meta-season');
  if (metaSeason) metaSeason.textContent = `${tour.name} • ${tour.tierBadge}`;
  $('solo-tournament')
    .querySelectorAll<HTMLButtonElement>('.tour-chip')
    .forEach((b) => b.classList.toggle('active', b.dataset.val === tour.id));
}

function updateViewportReadout(): void {
  const el = $('val-viewport');
  if (el) el.textContent = `${window.innerWidth} × ${window.innerHeight}`;
}

const app = new GameApp($('canvas-root'), {
  onCameraChange: (mode) => {
    syncCameraUI(mode);
  },
  onZoomChange: (zoomFactor) => {
    syncZoomUI(zoomFactor);
    const pct = Math.round((1 / zoomFactor) * 100);
    showToast(`Camera Zoom ${pct}%`, 850);
  },
  onPauseChange: (paused) => {
    pauseModal.classList.toggle('hidden', !paused || !inMatch || skillsModalOpen);
    if (paused && inMatch && !skillsModalOpen) {
      dismissPreMatchIntro();
      updateViewportReadout();
      renderStatsComparison('pause-stats-table', lastTeamAName, lastTeamBName, true);
      closeConfirmDialog();
      const tour = getTournament(activeTournamentId);
      $('pause-mode-tag').textContent = activeParty
        ? `${tour.name} • ONLINE PARTY (LIVE)`
        : `${tour.name} • ${tour.tierBadge}`;
      $('pause-heading').innerHTML = activeParty
        ? 'ONLINE MATCH <em class="slash-accent">//</em>'
        : 'MATCH PAUSED <em class="slash-accent">//</em>';
      $('btn-pause-menu-label').textContent = activeParty ? 'Forfeit Match' : 'Quit to Main Menu';
      $('btn-pause-restart').classList.toggle('hidden', Boolean(activeParty));
      $('btn-pause-replay').classList.toggle('hidden', Boolean(activeParty) || !app.replay.hasClip());
    }
  },
  onCursorStateChange: (cursorOpen, isOnline) => {
    onlineCursorOpen = cursorOpen && isOnline;
    // Force contextual banner refresh when online cursor state toggles
    lastContextSignature = '';
  },
  onReplayStatus: (status) => {
    syncReplayUI(status);
  },
  onReplayHighlight: (label) => {
    if (activeParty || !inMatch) return;
    $('replay-pill-text').textContent = label;
    const pill = $('btn-watch-replay');
    pill.classList.remove('hidden');
    if (replayPillHideTimer) clearTimeout(replayPillHideTimer);
    replayPillHideTimer = setTimeout(() => pill.classList.add('hidden'), 4600);
  },
  onSnapshot: (snap, localPlayerId) => {
    if (!inMatch) return;
    statsTracker.ingest(snap);
    updateHUD(snap, localPlayerId);
  },
  onQualityChange: (q) => {
    graphicsQuality = q;
    syncGraphicsUI();
  },
  onFrameRendered: (frameMs, nowMs, stats, isOnline) => {
    perfMonitor.recordFrame(frameMs, nowMs, stats, mpRef ? mpRef.getPerfStats() : null, isOnline);
  },
});

// Apply persisted settings & Clubhouse athlete preview cleanly on startup
app.startPreviewBackground(loadout);
const savedCfg = loadSettings();
if (savedCfg.touchMode) touchMode = savedCfg.touchMode;
if (typeof savedCfg.showGuide === 'boolean') showControlsGuide = savedCfg.showGuide;
if (typeof savedCfg.volume === 'number') app.audio.setVolume(savedCfg.volume);
if (typeof savedCfg.reverb === 'boolean') app.audio.setReverbEnabled(savedCfg.reverb);
if (typeof savedCfg.sens === 'number') app.setLookSensitivity(savedCfg.sens);
if (savedCfg.graphics) {
  graphicsQuality = savedCfg.graphics;
  app.setGraphicsQuality(graphicsQuality);
} else {
  graphicsQuality = app.getGraphicsQuality();
}
if (savedCfg.tournament) {
  activeTournamentId = savedCfg.tournament;
}
applyTournamentIdentity(activeTournamentId);

function showToast(text: string, durationMs = 1550, tone: 'default' | 'emerald' | 'gold' | 'danger' = 'default'): void {
  const el = $('hud-callout');
  el.textContent = text;
  el.className = `callout tone-${tone}`;
  if (calloutHideTimer) clearTimeout(calloutHideTimer);
  calloutHideTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function showMajorBanner(
  kicker: string,
  title: string,
  sub = '',
  tone: 'emerald' | 'gold' | 'danger' | 'neutral' = 'emerald',
  durationMs = 1350
): void {
  const el = $('hud-major-banner');
  $('hud-major-kicker').textContent = kicker;
  $('hud-major-title').textContent = title;
  const subEl = $('hud-major-sub');
  subEl.textContent = sub;
  subEl.classList.toggle('hidden', !sub);
  el.className = `major-banner tone-${tone}`;
  if (majorHideTimer) clearTimeout(majorHideTimer);
  majorHideTimer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

function dismissPreMatchIntro(): void {
  prematchOverlay.classList.add('hidden');
  if (introHideTimer) {
    clearTimeout(introHideTimer);
    introHideTimer = null;
  }
}

function showPreMatchIntro(
  playerALabel: string,
  playerBLabel: string,
  format: MatchFormat,
  tierLabel: string,
  countryCodeA?: string,
  countryCodeB?: string
): void {
  const tour = getTournament(activeTournamentId);
  const bioA = getPlayerBroadcastBio(playerALabel, true, countryCodeA);
  const bioB = getPlayerBroadcastBio(playerBLabel, false, countryCodeB);

  $('intro-tour-name').textContent = tour.name;
  $('intro-venue').textContent = tour.city;
  $('intro-format').textContent = format === '1v1' ? '1V1 SINGLES' : '2V2 DOUBLES';
  $('intro-tier').textContent = tierLabel;
  $('intro-player-a').textContent = playerALabel;
  $('intro-player-b').textContent = playerBLabel;
  $('intro-flag-a').innerHTML = renderFlagHTML(bioA);
  $('intro-flag-b').innerHTML = renderFlagHTML(bioB);
  $('intro-rank-a').textContent = `WR #${bioA.worldRank}${bioA.seed ? ` • SEED [${bioA.seed}]` : ''}`;
  $('intro-rank-b').textContent = `WR #${bioB.worldRank}${bioB.seed ? ` • SEED [${bioB.seed}]` : ''}`;
  $('intro-style-a').textContent = bioA.style;
  $('intro-style-b').textContent = bioB.style;
  $('intro-presented').textContent = `PRESENTED BY ${tour.presentedBy} • BWF 21-POINT BEST OF 3`;

  prematchOverlay.classList.remove('hidden');
  if (introHideTimer) clearTimeout(introHideTimer);
  introHideTimer = setTimeout(dismissPreMatchIntro, 2800);
}

const skillsModal = $('skills-modal');
let skillsModalOpen = false;

function openSkillsModal(): void {
  if (!inMatch) return;
  dismissPreMatchIntro();
  skillsModalOpen = true;
  pauseModal.classList.add('hidden');
  skillsModal.classList.remove('hidden');
  if (activeParty) {
    app.openCursor();
  } else {
    app.setPaused(true);
  }
}

function closeSkillsModal(): void {
  if (!skillsModalOpen) return;
  skillsModalOpen = false;
  skillsModal.classList.add('hidden');
  if (activeParty) {
    app.lockCameraCursor();
  } else {
    app.setPaused(false);
  }
}

$('btn-close-skills').addEventListener('click', closeSkillsModal);
skillsModal.addEventListener('click', (e) => {
  if (e.target === skillsModal) closeSkillsModal();
});

$('btn-skip-intro').addEventListener('click', dismissPreMatchIntro);
prematchOverlay.addEventListener('click', (e) => {
  if (e.target === prematchOverlay) dismissPreMatchIntro();
});
window.addEventListener(
  'keydown',
  (e) => {
    if (e.code === 'F3' && perfMonitor.capable) {
      e.preventDefault();
      perfMonitor.toggle();
      return;
    }
    if (!inMatch) return;
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }
    if (!authModal.classList.contains('hidden')) {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeAuthModal();
      }
      return;
    }
    if (confirmDialogOpen && e.code === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeConfirmDialog();
      return;
    }
    if (skillsModalOpen && (e.code === 'Escape' || e.code === 'KeyB' || e.code === 'KeyH')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeSkillsModal();
      return;
    }
    if (
      (e.code === 'KeyB' || e.code === 'KeyH') &&
      pauseModal.classList.contains('hidden') &&
      matchOverModal.classList.contains('hidden')
    ) {
      e.preventDefault();
      e.stopImmediatePropagation();
      openSkillsModal();
      return;
    }
    if (!prematchOverlay.classList.contains('hidden')) {
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'Escape') {
        dismissPreMatchIntro();
      }
    }
  },
  true
);

let latestRttMs: number | null = null;
function refreshServerPill(): void {
  if (!mp.connected) {
    serverPill.textContent = 'Server Offline';
    serverPill.classList.remove('online');
    return;
  }
  serverPill.textContent =
    latestRttMs !== null ? `Server Online • ${latestRttMs}ms` : 'Server Online';
  serverPill.classList.add('online');
}

const mp = new MultiplayerClient({
  onStatusChange: (connected) => {
    if (!connected) latestRttMs = null;
    else if (perfMonitor.enabled) mp.subscribePerf(true);
    refreshServerPill();
  },
  onServerPerf: (stats) => {
    perfMonitor.setServerStats(stats);
  },
  onLatencyChange: (rttMs) => {
    latestRttMs = rttMs;
    refreshServerPill();
  },
  onPartyState: (party) => {
    activeParty = party;
    renderPartyRoom(party);
  },
  onPartyLeft: () => {
    activeParty = null;
    $('party-room').classList.add('hidden');
    $('party-entry').classList.remove('hidden');
  },
  onError: (message) => {
    const target = activeParty ? $('room-error') : $('party-error');
    target.textContent = message;
    target.classList.remove('hidden');
    setTimeout(() => target.classList.add('hidden'), 4500);
  },
  onMatchStarted: (format, localPlayerId) => {
    inMatch = true;
    trackVirtualPageView('/match/online', 'Badminton GO — Online Match');
    resetMatchHudTracking();
    menuOverlay.classList.add('hidden');
    matchOverModal.classList.add('hidden');
    pauseModal.classList.add('hidden');
    hud.classList.remove('hidden');
    app.startOnlineMatch(localPlayerId, (inp) => mp.sendInput(inp));
    syncTouchControlsUI();
    const sideAMembers = activeParty?.members.filter((m) => m.side === 'A') ?? [];
    const sideBMembers = activeParty?.members.filter((m) => m.side === 'B') ?? [];
    const namesA = sideAMembers.map((m) => m.name).join(' / ') || 'TEAM A';
    const namesB = sideBMembers.map((m) => m.name).join(' / ') || 'TEAM B';
    const codeA = sideAMembers[0]?.loadout.countryCode || loadout.countryCode || 'INT';
    const codeB = sideBMembers[0]?.loadout.countryCode || 'INT';
    showPreMatchIntro(namesA, namesB, format, 'ONLINE PARTY', codeA, codeB);
  },
  onSnapshot: (snapshot) => {
    app.receiveOnlineSnapshot(snapshot);
  },
  onMatchEnded: () => {
    inMatch = false;
    dismissPreMatchIntro();
    hud.classList.add('hidden');
    pauseModal.classList.add('hidden');
    matchOverModal.classList.add('hidden');
    menuOverlay.classList.remove('hidden');
    if (activeParty) {
      selectMenuTab('party');
    } else {
      trackActiveMenuTabView();
    }
    syncTouchControlsUI();
    app.startPreviewBackground(loadout);
  },
});
mpRef = mp;

// Try silent background connection to party server so status pill updates immediately
void mp.connect().catch(() => {});

function resetMatchHudTracking(): void {
  statsTracker.reset();
  lastCalloutEventId = -1;
  lastPtsA = -1;
  lastPtsB = -1;
  lastPressureKey = '';
  lastContextSignature = '';
  lastScorebugFlagSig = '';
  hudPrev = {
    isDoubles: false,
    format: '',
    game: '',
    nameA: '',
    nameB: '',
    gamesA: -1,
    gamesB: -1,
    servingSide: '',
    serviceInfo: '',
    rallyShots: -1,
    clockSec: -1,
    badgeKey: '',
    staminaPctRounded: -1,
    staminaWidth: '',
    staminaTier: '',
    statusText: '',
    statusTone: '',
    moveSpeed: '',
    oppShow: false,
    oppPct: -1,
    oppWidth: '',
    oppTone: '',
    radarKmh: -1,
  };
  onlineCursorOpen = false;
  $('hud-callout').classList.add('hidden');
  $('hud-major-banner').classList.add('hidden');
  $('btn-watch-replay').classList.add('hidden');
  replayOverlay.classList.add('hidden');
}

function updateHUD(snap: MatchSnapshot, localPlayerId: string): void {
  const { score } = snap;
  const localP = snap.players.find((p) => p.id === localPlayerId);
  const localSide = localP?.side ?? 'A';

  // 1. OFFICIAL BWF-STYLE BROADCAST SCOREBOARD
  const teamA = snap.players.filter((p) => p.side === 'A');
  const teamB = snap.players.filter((p) => p.side === 'B');
  const vm = buildScoreboardViewModel({
    format: snap.format,
    phase: snap.phase,
    score,
    teamANames: teamA.map((p) => p.name),
    teamBNames: teamB.map((p) => p.name),
  });
  const nameA = vm.teamAName;
  const nameB = vm.teamBName;
  const codeA = teamA[0]?.loadout.countryCode;
  const codeB = teamB[0]?.loadout.countryCode;
  lastTeamAName = nameA;
  lastTeamBName = nameB;

  if (hudPrev.isDoubles !== vm.isDoubles) {
    hudPrev.isDoubles = vm.isDoubles;
    $('scorebug').classList.toggle('is-doubles', vm.isDoubles);
  }
  if (hudPrev.format !== vm.categoryLabel) {
    hudPrev.format = vm.categoryLabel;
    $('hud-format').textContent = vm.categoryLabel;
  }
  if (hudPrev.game !== vm.gameLabel) {
    hudPrev.game = vm.gameLabel;
    $('hud-game').textContent = vm.gameLabel;
  }
  if (hudPrev.nameA !== nameA) {
    hudPrev.nameA = nameA;
    $('hud-name-a').textContent = nameA;
  }
  if (hudPrev.nameB !== nameB) {
    hudPrev.nameB = nameB;
    $('hud-name-b').textContent = nameB;
  }

  const flagSig = `${nameA}|${nameB}|${codeA ?? ''}|${codeB ?? ''}|${localSide}`;
  if (flagSig !== lastScorebugFlagSig) {
    lastScorebugFlagSig = flagSig;
    const bioA = getPlayerBroadcastBio(nameA, localSide === 'A', codeA);
    const bioB = getPlayerBroadcastBio(nameB, localSide === 'B', codeB);
    const flagAEl = $('hud-flag-a');
    const flagBEl = $('hud-flag-b');
    if (flagAEl) {
      flagAEl.innerHTML = renderScorebugFlagSVG(bioA);
      flagAEl.title = `${getCountryByCode(bioA.countryCode).name} (${bioA.countryCode})`;
    }
    if (flagBEl) {
      flagBEl.innerHTML = renderScorebugFlagSVG(bioB);
      flagBEl.title = `${getCountryByCode(bioB.countryCode).name} (${bioB.countryCode})`;
    }
  }

  if (hudPrev.gamesA !== vm.gamesA || hudPrev.gamesB !== vm.gamesB) {
    hudPrev.gamesA = vm.gamesA;
    hudPrev.gamesB = vm.gamesB;
    $('hud-games-a').textContent = String(vm.gamesA);
    $('hud-games-b').textContent = String(vm.gamesB);
    $('hud-games-a').classList.toggle('has-won', vm.gamesA > 0);
    $('hud-games-b').classList.toggle('has-won', vm.gamesB > 0);

    // Previous completed game score columns (best-of-3 BWF format)
    for (let idx = 0; idx < 2; idx++) {
      const col = vm.previousGames[idx];
      const elA = $(`hud-prev-g${idx + 1}-a`);
      const elB = $(`hud-prev-g${idx + 1}-b`);
      if (col) {
        elA.textContent = String(col.a);
        elB.textContent = String(col.b);
        elA.classList.remove('hidden');
        elB.classList.remove('hidden');
        elA.classList.toggle('won', col.winner === 'A');
        elB.classList.toggle('won', col.winner === 'B');
      } else {
        elA.classList.add('hidden');
        elB.classList.add('hidden');
      }
    }
  }

  const ptsAEl = $('hud-pts-a');
  const ptsBEl = $('hud-pts-b');
  if (lastPtsA !== vm.pointsA) {
    ptsAEl.textContent = String(vm.pointsA);
    if (lastPtsA >= 0) triggerScorePop(ptsAEl);
    lastPtsA = vm.pointsA;
  }
  if (lastPtsB !== vm.pointsB) {
    ptsBEl.textContent = String(vm.pointsB);
    if (lastPtsB >= 0) triggerScorePop(ptsBEl);
    lastPtsB = vm.pointsB;
  }

  if (hudPrev.servingSide !== vm.servingSide) {
    hudPrev.servingSide = vm.servingSide;
    $('hud-serve-a').classList.toggle('active', vm.servingSide === 'A');
    $('hud-serve-b').classList.toggle('active', vm.servingSide === 'B');
    $('hud-row-a').classList.toggle('serving', vm.servingSide === 'A');
    $('hud-row-b').classList.toggle('serving', vm.servingSide === 'B');
  }

  const parity =
    (vm.servingSide === 'A' ? vm.pointsA : vm.pointsB) % 2 === 0
      ? 'Even'
      : 'Odd';
  const boxName = score.serviceBox === 'right' ? 'Right' : 'Left';
  const serviceText = `${parity} • ${boxName} Service Court`;
  if (hudPrev.serviceInfo !== serviceText) {
    hudPrev.serviceInfo = serviceText;
    $('hud-service-info').textContent = serviceText;
  }
  if (hudPrev.rallyShots !== snap.rallyShots) {
    hudPrev.rallyShots = snap.rallyShots;
    const rallyNumEl = $('hud-rally-num');
    if (rallyNumEl) {
      rallyNumEl.textContent = String(snap.rallyShots);
    } else {
      $('hud-rally-count').textContent = `RALLY ${snap.rallyShots}`;
    }
  }
  const clockSec = Math.max(0, Math.floor(snap.time));
  if (hudPrev.clockSec !== clockSec) {
    hudPrev.clockSec = clockSec;
    $('hud-match-clock').textContent = formatClock(clockSec);
  }

  // Match Status Badge & Real Game Point / Match Point Detection
  const { pressure } = vm;
  const badgeKey = `${vm.badgeText}|${vm.badgeTone}`;
  if (hudPrev.badgeKey !== badgeKey) {
    hudPrev.badgeKey = badgeKey;
    const badgeEl = $('hud-match-badge');
    const badgeTextEl = $('hud-match-badge-text') ?? badgeEl;
    badgeTextEl.textContent = vm.badgeText;
    badgeEl.className = `sb-status-badge tone-${vm.badgeTone}`;
  }

  // Trigger a single competitive banner when entering Game Point or Match Point on pre_serve
  if (snap.phase === 'pre_serve' && pressure.kind !== 'none') {
    const pKey = `${score.currentGame}-${score.pointsA}-${score.pointsB}-${pressure.kind}`;
    if (pKey !== lastPressureKey) {
      lastPressureKey = pKey;
      const leaderLabel =
        pressure.side === 'BOTH'
          ? 'SUDDEN DEATH'
          : pressure.side === 'A'
          ? nameA
          : nameB;
      showMajorBanner(
        pressure.kind === 'match_point' ? 'DECISIVE POINT' : `GAME ${score.currentGame} PRESSURE`,
        pressure.kind === 'match_point' ? 'MATCH POINT' : 'GAME POINT',
        `${leaderLabel} • ${score.pointsA} – ${score.pointsB}`,
        pressure.kind === 'match_point' ? 'danger' : 'gold',
        1450
      );
    }
  }

  // 2. STAMINA & SPEED TELEMETRY HUD (4 Fatigue Tiers: Fresh / Normal / Fatigued / Exhausted)
  if (localP) {
    const pct = Math.max(0, Math.min(100, (localP.stamina / STAMINA_CONFIG.MAX) * 100));
    const pctRounded = Math.round(pct);
    const widthStr = `${pct.toFixed(1)}%`;
    const fillEl = $('hud-stamina-fill');
    if (hudPrev.staminaWidth !== widthStr) {
      hudPrev.staminaWidth = widthStr;
      fillEl.style.width = widthStr;
    }
    if (hudPrev.staminaPctRounded !== pctRounded) {
      hudPrev.staminaPctRounded = pctRounded;
      $('hud-stamina-pct').textContent = `${pctRounded}%`;
    }

    const tierClass =
      (localP.fatigueTimer > 0 && localP.diveTimer <= 0) || pct < 25
        ? 'crit'
        : pct < 75
        ? 'warn'
        : 'ok';
    if (hudPrev.staminaTier !== tierClass) {
      hudPrev.staminaTier = tierClass;
      fillEl.className = `stamina-fill ${tierClass}`;
    }

    let statusText = 'FRESH';
    let statusTone: 'ok' | 'warn' | 'crit' | 'action' = tierClass;
    if (localP.diveTimer > 0) {
      statusText = 'DIVING SAVE';
      statusTone = 'action';
    } else if (localP.fatigueTimer > 0) {
      statusText = `FATIGUED ${localP.fatigueTimer.toFixed(1)}s`;
      statusTone = 'crit';
    } else if (localP.splitStepBoostTimer > 0) {
      statusText = 'SPLIT-STEP';
      statusTone = 'action';
    } else if (localP.lungeTimer > 0) {
      statusText = 'LUNGE';
      statusTone = 'action';
    } else if (!localP.grounded) {
      statusText = 'AIRBORNE';
      statusTone = 'action';
    } else if (pct < 25) {
      statusText = 'EXHAUSTED';
    } else if (pct < 50) {
      statusText = 'FATIGUED';
    } else if (pct < 75) {
      statusText = 'NORMAL';
    }

    if (hudPrev.statusText !== statusText || hudPrev.statusTone !== statusTone) {
      const statusEl = $('hud-status-pill');
      if (hudPrev.statusText !== statusText) {
        hudPrev.statusText = statusText;
        statusEl.textContent = statusText;
      }
      if (hudPrev.statusTone !== statusTone) {
        hudPrev.statusTone = statusTone;
        statusEl.className = `tel-state ${statusTone}`;
      }
    }

    const moveSpd = `${Math.hypot(localP.vel.x, localP.vel.z).toFixed(1)} m/s`;
    if (hudPrev.moveSpeed !== moveSpd) {
      hudPrev.moveSpeed = moveSpd;
      $('hud-move-speed').textContent = moveSpd;
    }

    // 2B. CHARACTER-ANCHORED VERTICAL SHOT POWER METER (Appears While Charging / Brief Release Feedback)
    const meterEl = $('power-meter-hud');
    const showMeter = localP.chargeActive || localP.lastReleaseTimer > 0;
    meterEl.classList.toggle('hidden', !showMeter);
    if (showMeter) {
      const anchor = app.getLocalPlayerMeterScreenPos(localP.pos);
      meterEl.style.transform = `translate3d(${anchor.x.toFixed(1)}px, ${anchor.y.toFixed(1)}px, 0) translateY(-50%)`;

      const isCharging = localP.chargeActive;
      const val = isCharging ? localP.chargeLevel : localP.lastReleaseCharge;
      const zone = isCharging ? localP.chargeZone : (localP.lastReleaseZone ?? 'low');
      const shotKind = isCharging ? localP.chargeShotType : localP.lastReleaseShotType;
      const pctCharge = Math.round(val * 100);

      $('pm-shot-label').textContent = shotKind
        ? SHOT_CHARGE_PROFILES[shotKind]?.label ?? shotKind.toUpperCase()
        : 'STROKE';
      $('pm-pct-readout').textContent = `${pctCharge}%`;

      const fillTone =
        zone === 'overcharged'
          ? 'zone-over'
          : zone === 'optimal'
          ? val >= 0.72
            ? 'zone-high'
            : 'zone-opt'
          : 'zone-low';

      const pmFill = $('pm-fill');
      pmFill.style.height = `${pctCharge}%`;
      pmFill.className = `pm-fill ${fillTone}`;
      $('pm-needle').style.bottom = `${pctCharge}%`;

      // Show visible hatched fatigue lockout zone at the top of the vertical bar whenever low stamina caps max power!
      const capFrac = getMaxChargeCap(localP.stamina, shotKind);
      const capEl = $('pm-fatigue-cap');
      const capped = capFrac < 0.99;
      capEl.classList.toggle('hidden', !capped);
      if (capped) {
        const capPct = Math.round(capFrac * 100);
        capEl.style.top = '0%';
        capEl.style.height = `${100 - capPct}%`;
      }

      const tagEl = $('pm-zone-tag');
      const tooTiredToSmash =
        shotKind === 'smash' && localP.stamina < STAMINA_CONFIG.SMASH_MIN_STAMINA;
      if (tooTiredToSmash) {
        tagEl.textContent = 'TOO TIRED TO SMASH';
        tagEl.className = 'pm-zone-tag zone-over';
      } else if (!isCharging && localP.lastReleasePerfect) {
        tagEl.textContent = 'PERFECT TIMING';
        tagEl.className = 'pm-zone-tag zone-perfect';
      } else if (zone === 'overcharged') {
        tagEl.textContent = 'OVERCHARGED';
        tagEl.className = 'pm-zone-tag zone-over';
      } else if (zone === 'optimal') {
        tagEl.textContent = 'OPTIMAL';
        tagEl.className = 'pm-zone-tag zone-opt';
      } else {
        tagEl.textContent = capped && isCharging && val >= capFrac - 0.01 ? 'FATIGUE CAP' : 'LOW POWER';
        tagEl.className = 'pm-zone-tag zone-low';
      }
      meterEl.classList.toggle('released', !isCharging);
    }
  }

  // 2C. OPPONENT STAMINA BAR (Shown in Solo vs AI for fair tactical visibility; hidden in Online Multiplayer!)
  const oppStWrap = $('hud-opp-stamina-wrap');
  const oppSide = localSide === 'A' ? 'B' : 'A';
  const oppPlayers = snap.players.filter((p) => p.side === oppSide);
  const showOppStamina = !activeParty && oppPlayers.length > 0;
  if (hudPrev.oppShow !== showOppStamina) {
    hudPrev.oppShow = showOppStamina;
    oppStWrap.classList.toggle('hidden', !showOppStamina);
  }
  if (showOppStamina) {
    const avgOppStamina =
      oppPlayers.reduce((sum, op) => sum + op.stamina, 0) / oppPlayers.length;
    const oppPct = Math.max(0, Math.min(100, (avgOppStamina / STAMINA_CONFIG.MAX) * 100));
    const oppPctRound = Math.round(oppPct);
    const oppWidth = `${oppPct.toFixed(1)}%`;
    const oppTone = oppPct < 25 ? 'crit' : oppPct < 60 ? 'warn' : 'ok';
    const oppFill = $('hud-opp-stamina-fill');
    if (hudPrev.oppWidth !== oppWidth) {
      hudPrev.oppWidth = oppWidth;
      oppFill.style.width = oppWidth;
    }
    if (hudPrev.oppTone !== oppTone) {
      hudPrev.oppTone = oppTone;
      oppFill.className = `opp-st-fill ${oppTone}`;
    }
    if (hudPrev.oppPct !== oppPctRound) {
      hudPrev.oppPct = oppPctRound;
      $('hud-opp-stamina-pct').textContent = `${oppPctRound}%`;
    }
  }

  if (hudPrev.radarKmh !== snap.shuttle.lastHitSpeedKmh) {
    hudPrev.radarKmh = snap.shuttle.lastHitSpeedKmh;
    $('hud-speed-radar').textContent = `${snap.shuttle.lastHitSpeedKmh} km/h`;
  }

  // 3. CONTEXTUAL TOP-CENTER INSTRUCTION BANNER (State-Aware!)
  const isTouch = app.isTouchControlsActive();
  const isLocalServer = snap.phase === 'pre_serve' && score.servingPlayerId === localPlayerId;
  const isLocalReceiver = snap.phase === 'pre_serve' && score.receivingPlayerId === localPlayerId;
  const ctxSig = `${snap.phase}|${isLocalServer}|${isLocalReceiver}|${pressure.kind}|${onlineCursorOpen}|${isTouch}|${snap.lastEvent?.id ?? -1}`;

  if (ctxSig !== lastContextSignature) {
    lastContextSignature = ctxSig;
    const banner = $('hud-context-banner');
    const titleEl = $('hud-ctx-title');
    const bodyEl = $('hud-ctx-body');

    let tone: 'emerald' | 'gold' | 'danger' | 'neutral' = 'emerald';

    if (onlineCursorOpen) {
      tone = 'gold';
      titleEl.textContent = 'CURSOR UNLOCKED';
      bodyEl.innerHTML = '<span>Click court to lock camera</span><span class="ctx-sep">•</span><span><kbd>M</kbd> / <kbd>ESC</kbd> Toggle</span>';
    } else if (snap.phase === 'pre_serve') {
      if (isLocalServer) {
        tone = pressure.kind === 'match_point' ? 'danger' : pressure.kind === 'game_point' ? 'gold' : 'emerald';
        titleEl.textContent =
          pressure.kind === 'match_point'
            ? 'MATCH POINT • SERVE PREPARATION'
            : pressure.kind === 'game_point'
            ? 'GAME POINT • SERVE PREPARATION'
            : 'SERVE PREPARATION';
        bodyEl.innerHTML = isTouch
          ? '<span>Tap <strong>HIT</strong> Short Serve</span><span class="ctx-sep">•</span><span>Tap <strong>CLEAR</strong> Long Serve</span>'
          : '<span><kbd>LMB</kbd> Short Serve</span><span class="ctx-sep">•</span><span><kbd>RMB</kbd> Long Serve</span>';
      } else if (isLocalReceiver) {
        tone = pressure.kind === 'match_point' ? 'danger' : 'neutral';
        titleEl.textContent =
          pressure.kind === 'match_point' ? 'MATCH POINT • RECEIVING SERVE' : 'RECEIVING SERVE';
        bodyEl.innerHTML = isTouch
          ? '<span>Watch diagonal service box</span><span class="ctx-sep">•</span><span>Tap <strong>SPLIT</strong> to react</span>'
          : '<span><kbd>X</kbd> Split-Step</span><span class="ctx-sep">•</span><span><kbd>LMB</kbd> Backhand</span><span class="ctx-sep">•</span><span><kbd>RMB</kbd> Forehand</span>';
      } else {
        tone = 'neutral';
        titleEl.textContent = 'PARTNER SERVE';
        bodyEl.innerHTML = '<span>Hold court position</span><span class="ctx-sep">•</span><span>Ready for next shot</span>';
      }
    } else if (snap.phase === 'rally' || snap.phase === 'serve_flight') {
      if (pressure.kind === 'match_point') {
        tone = 'danger';
        titleEl.textContent = 'MATCH POINT — RALLY LIVE';
      } else if (pressure.kind === 'game_point') {
        tone = 'gold';
        titleEl.textContent = 'GAME POINT — RALLY LIVE';
      } else {
        tone = 'neutral';
        titleEl.textContent = 'RALLY LIVE';
      }
      bodyEl.innerHTML = isTouch
        ? '<span><strong>SMASH</strong> Attack</span><span class="ctx-sep">•</span><span><strong>DROP / NET</strong> Control</span><span class="ctx-sep">•</span><span><strong>DIVE</strong> Save</span>'
        : '<span><kbd>LMB</kbd> Backhand</span><span class="ctx-sep">•</span><span><kbd>RMB</kbd> Forehand</span><span class="ctx-sep">•</span><span><kbd>LMB+RMB</kbd> Smash</span><span class="ctx-sep">•</span><span><kbd>Z</kbd> Dive</span>';
    } else if (snap.phase === 'point_over' || snap.phase === 'interval') {
      const won = snap.lastEvent?.side === localSide;
      tone = won ? 'emerald' : 'danger';
      titleEl.textContent = snap.phase === 'interval' ? 'GAME COMPLETE' : won ? 'POINT WON' : 'POINT LOST';
      bodyEl.innerHTML = `<span>${snap.lastEvent?.message ?? `${score.pointsA} – ${score.pointsB}`}</span>`;
    } else {
      tone = 'gold';
      titleEl.textContent = 'MATCH COMPLETE';
      bodyEl.innerHTML = `<span>Final Score ${score.gamesA} – ${score.gamesB}</span>`;
    }

    banner.className = `context-banner tone-${tone}`;
    $('controls-card').classList.toggle('state-serve', snap.phase === 'pre_serve');
    // Show dedicated bottom-left serve keybinds (LMB Short Serve / RMB Long Serve) whenever serving!
    const showServeKeys = snap.phase === 'pre_serve' && isLocalServer && !isTouch;
    $('serve-keybinds-card').classList.toggle('hidden', !showServeKeys);

    // Also adapt bottom-right compact control bar for Serve vs Live Rally
    const bar = $('controls-bar');
    if (snap.phase === 'pre_serve' && isLocalServer) {
      bar.innerHTML =
        '<span class="ctrl-chip"><kbd>LMB</kbd><em>Short Serve</em></span>' +
        '<span class="ctrl-chip"><kbd>RMB</kbd><em>Long Serve</em></span>' +
        '<span class="ctrl-chip"><kbd>WASD</kbd><em>Position</em></span>' +
        '<span class="ctrl-chip"><kbd>MOUSE</kbd><em>Aim</em></span>' +
        '<button id="btn-toggle-controls" class="ctrl-more-btn"><kbd>B</kbd> Skills</button>';
    } else {
      bar.innerHTML =
        '<span class="ctrl-chip"><kbd>LMB</kbd><em>Backhand</em></span>' +
        '<span class="ctrl-chip"><kbd>RMB</kbd><em>Forehand</em></span>' +
        '<span class="ctrl-chip"><kbd>LMB+RMB</kbd><em>Smash</em></span>' +
        '<span class="ctrl-chip"><kbd>WASD</kbd><em>Move</em></span>' +
        '<span class="ctrl-chip"><kbd>CTRL</kbd><em>Lunge</em></span>' +
        '<span class="ctrl-chip"><kbd>Z</kbd><em>Dive</em></span>' +
        '<span class="ctrl-chip"><kbd>SPACE</kbd><em>Jump</em></span>' +
        '<button id="btn-toggle-controls" class="ctrl-more-btn"><kbd>B</kbd> Skills</button>';
    }
    const skillsBarBtn = document.getElementById('btn-toggle-controls');
    skillsBarBtn?.addEventListener('click', () => {
      if (skillsModalOpen) closeSkillsModal();
      else openSkillsModal();
    });
  }

  // 4. REAL-EVENT GAMEPLAY NOTIFICATIONS & MAJOR STINGERS
  if (snap.lastEvent && snap.lastEvent.id !== lastCalloutEventId) {
    lastCalloutEventId = snap.lastEvent.id;
    const ev = snap.lastEvent;

    if (ev.type === 'hit') {
      dismissPreMatchIntro();
      const spd = ev.speedKmh ?? 0;
      const isPerfectSmash = ev.shotType === 'smash' && spd >= 170;
      const isOwnHit = ev.side === localSide;
      if (isPerfectSmash && isOwnHit) {
        showToast(`PERFECT TIMING • SMASH ${spd} KM/H`, 1500, 'gold');
      } else {
        showToast(ev.message, 1300, isOwnHit ? 'emerald' : 'default');
      }
    } else if (ev.type === 'net_clip') {
      showToast('NET CORD!', 1200, 'gold');
    } else if (ev.type === 'in' || ev.type === 'out' || ev.type === 'fault') {
      const won = ev.side === localSide;
      const isFault = ev.type === 'fault';
      const isOut = ev.type === 'out';
      const kicker = isFault
        ? ev.message.toLowerCase().includes('serve')
          ? 'SERVICE FAULT'
          : 'FAULT'
        : isOut
        ? 'CALL: OUT'
        : 'CALL: IN';
      showMajorBanner(
        kicker,
        won ? 'POINT WON' : 'POINT LOST',
        `${score.pointsA} – ${score.pointsB}`,
        won ? 'emerald' : 'danger',
        1250
      );
    } else if (ev.type === 'game_won') {
      const won = ev.side === localSide;
      showMajorBanner(
        `GAME ${Math.max(1, score.currentGame - 1)} COMPLETE`,
        won ? 'GAME WON' : 'GAME LOST',
        `Match Games ${score.gamesA} – ${score.gamesB}`,
        won ? 'gold' : 'danger',
        1800
      );
    } else if (ev.type === 'match_won') {
      const won = ev.side === localSide;
      showMajorBanner(
        'BWF OFFICIAL RESULT',
        won ? 'MATCH WON' : 'MATCH LOST',
        `${score.gamesA} – ${score.gamesB}`,
        won ? 'gold' : 'danger',
        1600
      );
    }
  }

  // 5. POST-MATCH OFFICIAL RESULT SCREEN (100% Real Tracked Stats!)
  if (snap.phase === 'match_over' && matchOverModal.classList.contains('hidden')) {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    dismissPreMatchIntro();
    matchOverModal.classList.remove('hidden');

    const winSide = score.gamesA > score.gamesB ? 'A' : 'B';
    const localWon = winSide === localSide;
    const winnerName = winSide === 'A' ? nameA : nameB;

    const tour = getTournament(activeTournamentId);
    $('match-over-kicker').textContent = localWon
      ? `CHAMPION • ${tour.name}`
      : `${tour.name} • OFFICIAL RESULT`;
    $('match-over-title').textContent = `${winnerName} Wins`;
    $('match-over-score').textContent = `Final Games: ${score.gamesA} – ${score.gamesB}`;

    const gamesWrap = $('match-over-games');
    gamesWrap.innerHTML = '';
    score.gameHistory.forEach((g, idx) => {
      const pill = document.createElement('div');
      pill.className = 'result-game-pill';
      pill.innerHTML = `<span>GAME ${idx + 1}</span><strong>${g.a} – ${g.b}</strong>`;
      gamesWrap.appendChild(pill);
    });

    renderStatsComparison('result-stats-compare', nameA, nameB);
    const rep = statsTracker.getReport();

    $('stat-duration').textContent = formatClock(snap.time);
    $('stat-avg-rally').textContent = `${rep.avgRallySeconds.toFixed(1)}s`;
    $('stat-longest-rally').textContent = `${snap.longestRally} shots`;
    $('stat-top-smash').textContent = `${snap.fastestSmashKmh} km/h`;

    const isHostInParty = Boolean(activeParty && activeParty.hostId === mp.clientId);
    const rematchBtn = $('btn-rematch');
    const menuBtn = $('btn-over-menu');
    if (activeParty) {
      rematchBtn.classList.toggle('hidden', !isHostInParty);
      rematchBtn.textContent = 'Play Again';
      menuBtn.textContent = isHostInParty ? 'Return to Lobby' : 'Leave Party';
    } else {
      rematchBtn.classList.remove('hidden');
      rematchBtn.textContent = 'Rematch';
      menuBtn.textContent = 'Main Menu';
    }
  }
}

// Main Menu Tabs
const MENU_TAB_ANALYTICS: Record<'solo' | 'party' | 'locker', { path: string; title: string }> = {
  solo: { path: '/', title: 'Badminton GO — Exhibition' },
  party: { path: '/party', title: 'Badminton GO — Online Party' },
  locker: { path: '/clubhouse', title: 'Badminton GO — Clubhouse' },
};

function trackActiveMenuTabView(): void {
  const activeTabBtn = document.querySelector<HTMLButtonElement>('.tab.active');
  const activeTab = (activeTabBtn?.dataset.tab as 'solo' | 'party' | 'locker' | undefined) ?? 'solo';
  const meta = MENU_TAB_ANALYTICS[activeTab];
  trackVirtualPageView(meta.path, meta.title);
}

function selectMenuTab(target: 'solo' | 'party' | 'locker'): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === target);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${target}`);
  });
  app.setShowcaseMode(target === 'locker');
  if (target === 'locker') {
    app.updateLocalLoadoutPreview(loadout);
    syncLockerPreviewHud();
    document.querySelectorAll<HTMLButtonElement>('#lph-focus-group .lph-focus-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.focus === 'full');
    });
  }
  menuOverlay.classList.toggle('mode-locker', target === 'locker');
  menuOverlay.classList.toggle('mode-party', target === 'party');
  const meta = MENU_TAB_ANALYTICS[target];
  trackVirtualPageView(meta.path, meta.title);
}

document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab as 'solo' | 'party' | 'locker';
    selectMenuTab(target);
  });
});

// NBA 2K Pause Menu Pane Navigation
document.querySelectorAll<HTMLButtonElement>('.pause-item[data-pane]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pane = btn.dataset.pane!;
    document
      .querySelectorAll('.pause-item[data-pane]')
      .forEach((b) => b.classList.toggle('active', b === btn));
    document
      .querySelectorAll('.pause-pane')
      .forEach((p) => p.classList.toggle('active', p.id === `pane-${pane}`));
    if (pane === 'graphics') updateViewportReadout();
    if (pane === 'stats') renderStatsComparison('pause-stats-table', lastTeamAName, lastTeamBName);
  });
});

function wireSegGroup(containerId: string, onPick: (val: string) => void): void {
  const wrap = $(containerId);
  wrap.querySelectorAll<HTMLButtonElement>('.seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      wrap.querySelectorAll('.seg').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onPick(btn.dataset.val!);
    });
  });
}

wireSegGroup('solo-format', (v) => {
  soloFormat = v as MatchFormat;
});
wireSegGroup('solo-diff', (v) => {
  soloDifficulty = v as AIDifficulty;
});
$('solo-tournament')
  .querySelectorAll<HTMLButtonElement>('.tour-chip')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      applyTournamentIdentity(btn.dataset.val as TournamentId);
      saveSettings();
    });
  });

// Instant Replay Controls
$('btn-watch-replay').addEventListener('click', () => {
  $('btn-watch-replay').classList.add('hidden');
  app.startInstantReplay();
});
$('btn-pause-replay').addEventListener('click', () => {
  app.setPaused(false);
  app.startInstantReplay();
});
$('btn-replay-play').addEventListener('click', () => {
  app.replay.togglePlay();
  syncReplayUI(app.replay.getStatus());
});
$('btn-replay-speed').addEventListener('click', () => {
  app.replay.cycleSpeed();
  syncReplayUI(app.replay.getStatus());
});
$('btn-replay-angle').addEventListener('click', () => {
  app.replay.cycleAngle();
  syncReplayUI(app.replay.getStatus());
});
$('btn-replay-exit').addEventListener('click', () => {
  app.stopInstantReplay();
});
wireSegGroup('party-create-format', (v) => {
  createPartyFormat = v as MatchFormat;
});

function launchSoloMatch(): void {
  activeParty = null;
  inMatch = true;
  trackVirtualPageView('/match/solo', 'Badminton GO — Solo Match');
  skillsModalOpen = false;
  skillsModal.classList.add('hidden');
  resetMatchHudTracking();
  menuOverlay.classList.add('hidden');
  pauseModal.classList.add('hidden');
  matchOverModal.classList.add('hidden');
  hud.classList.remove('hidden');
  app.startSoloMatch(soloFormat, soloDifficulty, { ...loadout });
  syncTouchControlsUI();
  const oppLabel = soloFormat === '1v1' ? 'V. AXELSEN AI' : 'V. AXELSEN AI / K. MOMOTA AI';
  const myLabel =
    soloFormat === '1v1'
      ? (loadout.displayName || 'PLAYER 1').toUpperCase()
      : `${(loadout.displayName || 'PLAYER 1').toUpperCase()} / PARTNER AI`;
  const tierMap: Record<AIDifficulty, string> = {
    club: 'CLUB TIER',
    national: 'NATIONAL TIER',
    world_tour: 'WORLD TOUR TIER',
  };
  showPreMatchIntro(myLabel, oppLabel, soloFormat, tierMap[soloDifficulty], loadout.countryCode, 'DEN');
}

$('btn-start-solo').addEventListener('click', launchSoloMatch);
$('btn-rematch').addEventListener('click', () => {
  if (activeParty) {
    if (activeParty.hostId === mp.clientId) {
      mp.startMatch();
    }
    return;
  }
  launchSoloMatch();
});

function exitToMenu(): void {
  inMatch = false;
  skillsModalOpen = false;
  skillsModal.classList.add('hidden');
  dismissPreMatchIntro();
  hud.classList.add('hidden');
  pauseModal.classList.add('hidden');
  matchOverModal.classList.add('hidden');
  menuOverlay.classList.remove('hidden');
  syncTouchControlsUI();
  if (activeParty) {
    if (activeParty.hostId === mp.clientId) {
      mp.returnToLobby();
      selectMenuTab('party');
    } else {
      mp.leaveParty();
      app.startPreviewBackground(loadout);
      trackActiveMenuTabView();
    }
  } else {
    app.startPreviewBackground(loadout);
    trackActiveMenuTabView();
  }
}

// Pause Confirmation Dialog for Restart Match & Quit to Main Menu
const pauseConfirmDialog = $('pause-confirm-dialog');
let confirmDialogOpen = false;
let pendingConfirmAction: (() => void) | null = null;

function openConfirmDialog(
  title: string,
  message: string,
  confirmLabel: string,
  danger: boolean,
  onConfirm: () => void
): void {
  $('confirm-title').textContent = title;
  $('confirm-message').textContent = message;
  const okBtn = $('btn-confirm-ok');
  okBtn.textContent = confirmLabel;
  okBtn.classList.toggle('confirm-danger', danger);
  pendingConfirmAction = onConfirm;
  confirmDialogOpen = true;
  pauseConfirmDialog.classList.remove('hidden');
}

function closeConfirmDialog(): void {
  confirmDialogOpen = false;
  pendingConfirmAction = null;
  pauseConfirmDialog.classList.add('hidden');
}

$('btn-confirm-cancel').addEventListener('click', closeConfirmDialog);
$('btn-confirm-ok').addEventListener('click', () => {
  const fn = pendingConfirmAction;
  closeConfirmDialog();
  fn?.();
});
pauseConfirmDialog.addEventListener('click', (e) => {
  if (e.target === pauseConfirmDialog) closeConfirmDialog();
});

const mobileCamBtn = document.getElementById('btn-mobile-cam');
if (mobileCamBtn) {
  mobileCamBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
  mobileCamBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!inMatch || !matchOverModal.classList.contains('hidden')) return;
    app.cycleCamera();
  });
}

const mobileMenuBtn = document.getElementById('btn-mobile-menu');
if (mobileMenuBtn) {
  mobileMenuBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });
  mobileMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!inMatch || !matchOverModal.classList.contains('hidden')) return;
    dismissPreMatchIntro();
    if (skillsModalOpen) closeSkillsModal();
    app.setPaused(true);
  });
}

$('btn-resume').addEventListener('click', () => {
  closeConfirmDialog();
  if (activeParty) {
    app.setOnlineMenuOpen(false);
  } else {
    app.setPaused(false);
  }
});
$('btn-pause-restart').addEventListener('click', () => {
  openConfirmDialog(
    'RESTART MATCH?',
    'Current match score, rallies, and live statistics will be reset.',
    'Restart Match',
    false,
    launchSoloMatch
  );
});
$('btn-pause-menu').addEventListener('click', () => {
  if (activeParty) {
    openConfirmDialog(
      'FORFEIT ONLINE MATCH?',
      'Forfeiting will end the match immediately and count as a defeat for your team.',
      'Forfeit & Lose',
      true,
      () => {
        app.setOnlineMenuOpen(false);
        mp.forfeitMatch();
      }
    );
    return;
  }
  openConfirmDialog(
    'QUIT TO MAIN MENU?',
    'Abandon the current match and return to the main menu?',
    'Quit Match',
    true,
    exitToMenu
  );
});
$('btn-over-menu').addEventListener('click', exitToMenu);

// Pause Menu Functional Settings Wiring
function syncTouchControlsUI(): void {
  app.setTouchMode(touchMode, inMatch);
  const active = app.isTouchControlsActive();
  hud.classList.toggle('touch-active', active);
  $('controls-card').classList.toggle('hidden', active || !showControlsGuide);
  $('set-touch-mode')
    .querySelectorAll<HTMLButtonElement>('.seg')
    .forEach((b) => b.classList.toggle('active', b.dataset.val === touchMode));
  const guideBtn = $('btn-toggle-guide-setting');
  guideBtn.textContent = showControlsGuide ? 'ON' : 'OFF';
  guideBtn.classList.toggle('on', showControlsGuide);
}

wireSegGroup('set-touch-mode', (v) => {
  touchMode = v as 'auto' | 'on' | 'off';
  saveSettings();
  syncTouchControlsUI();
});

$('btn-toggle-guide-setting').addEventListener('click', () => {
  showControlsGuide = !showControlsGuide;
  saveSettings();
  syncTouchControlsUI();
});

$('btn-pause-recenter').addEventListener('click', () => {
  app.recenterCamera();
  showToast('Camera Centered', 850);
});

wireSegGroup('set-cam-mode', (v) => {
  app.setCameraMode(v as CameraMode);
});

$('btn-zoom-in').addEventListener('click', () => {
  app.adjustZoom(-0.08);
});
$('btn-zoom-out').addEventListener('click', () => {
  app.adjustZoom(0.08);
});
$<HTMLInputElement>('slider-zoom').addEventListener('input', (e) => {
  const val = Number((e.target as HTMLInputElement).value) / 100;
  app.setZoomFactor(val);
});

const sensSlider = $<HTMLInputElement>('slider-sens');
const initialSens = Math.round(app.getLookSensitivity() * 10000);
sensSlider.value = String(initialSens);
$('val-sens').textContent = `${(initialSens / 30).toFixed(1)}x`;
sensSlider.addEventListener('input', () => {
  const v = Number(sensSlider.value);
  app.setLookSensitivity(v / 10000);
  $('val-sens').textContent = `${(v / 30).toFixed(1)}x`;
  saveSettings();
});

function toggleMute(): void {
  app.audio.setMuted(!app.audio.muted);
  syncAudioUI();
}

$('btn-audio-mute-setting').addEventListener('click', toggleMute);

const onVolumeChange = (e: Event) => {
  const v = Number((e.target as HTMLInputElement).value) / 100;
  app.audio.setVolume(v);
  if (v > 0 && app.audio.muted) app.audio.setMuted(false);
  syncAudioUI();
  saveSettings();
};
$<HTMLInputElement>('slider-volume').addEventListener('input', onVolumeChange);
$<HTMLInputElement>('slider-volume').addEventListener('change', onVolumeChange);

$('btn-audio-reverb-setting').addEventListener('click', () => {
  app.audio.setReverbEnabled(!app.audio.reverbEnabled);
  syncAudioUI();
  saveSettings();
});

const GRAPHICS_DESC: Record<GraphicsQuality, string> = {
  low: 'Performance Mode • 1x DPR • Shadows Off • Lightweight IBL',
  medium: 'Balanced • 1K Soft Shadows • Native MSAA • Stadium IBL',
  high: '1.5K Soft Shadows • 2x MSAA • Half-Res Bloom • Adaptive Guard',
  ultra: '2K Soft Shadows • Native DPR • 4x MSAA • 16x Anisotropy • HDR Bloom',
};

function syncGraphicsUI(): void {
  $('set-graphics-quality')
    .querySelectorAll<HTMLButtonElement>('.seg')
    .forEach((b) => b.classList.toggle('active', b.dataset.val === graphicsQuality));
  const desc = $('val-graphics-desc');
  if (desc) desc.textContent = GRAPHICS_DESC[graphicsQuality];
}

wireSegGroup('set-graphics-quality', (v) => {
  graphicsQuality = v as GraphicsQuality;
  app.setGraphicsQuality(graphicsQuality);
  syncGraphicsUI();
  saveSettings();
});
syncGraphicsUI();

$('btn-toggle-controls').addEventListener('click', () => {
  if (skillsModalOpen) closeSkillsModal();
  else openSkillsModal();
});

// Initial sync of camera, zoom, audio, touch & viewport readouts
syncCameraUI(app.getCameraMode());
syncZoomUI(app.getZoomFactor());
syncAudioUI();
syncTouchControlsUI();
updateViewportReadout();
window.addEventListener('resize', updateViewportReadout);

// Party Handlers
async function ensurePartyConnection(): Promise<boolean> {
  try {
    await mp.connect();
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to connect to party server.';
    $('party-error').textContent = msg;
    $('party-error').classList.remove('hidden');
    return false;
  }
}

$('btn-create-party').addEventListener('click', async () => {
  if (!(await ensurePartyConnection())) return;
  mp.createParty(loadout.displayName, createPartyFormat, { ...loadout });
});

$('btn-join-party').addEventListener('click', async () => {
  const code = ($<HTMLInputElement>('input-party-code')).value.trim().toUpperCase();
  if (!code) {
    $('party-error').textContent = 'Enter a 5-character party code.';
    $('party-error').classList.remove('hidden');
    return;
  }
  if (!(await ensurePartyConnection())) return;
  mp.joinParty(code, loadout.displayName, { ...loadout });
});

$('btn-copy-code').addEventListener('click', () => {
  if (!activeParty) return;
  void navigator.clipboard?.writeText(activeParty.code);
  $('btn-copy-code').textContent = 'Copied!';
  setTimeout(() => ($('btn-copy-code').textContent = 'Copy'), 1200);
});

$('btn-join-team-a').addEventListener('click', () => mp.setTeam('A'));
$('btn-join-team-b').addEventListener('click', () => mp.setTeam('B'));
$('btn-leave-party').addEventListener('click', () => mp.leaveParty());

$('room-format-group').querySelectorAll<HTMLButtonElement>('.seg').forEach((btn) => {
  btn.addEventListener('click', () => {
    mp.setFormat(btn.dataset.val as MatchFormat);
  });
});

$<HTMLInputElement>('chk-fill-ai').addEventListener('change', (e) => {
  const diff = activeParty?.aiDifficulty ?? soloDifficulty;
  mp.setFillAI((e.target as HTMLInputElement).checked, diff);
});

$('room-ai-diff-group')
  .querySelectorAll<HTMLButtonElement>('.seg')
  .forEach((btn) => {
    btn.addEventListener('click', () => {
      const fill = $<HTMLInputElement>('chk-fill-ai').checked;
      mp.setFillAI(fill, btn.dataset.val as AIDifficulty);
    });
  });

$('btn-ready').addEventListener('click', () => {
  if (!activeParty || !mp.clientId) return;
  const me = activeParty.members.find((m) => m.id === mp.clientId);
  if (me) mp.setReady(!me.ready);
});

$('btn-start-party').addEventListener('click', () => {
  mp.startMatch();
});

function renderPartyRoom(party: PartyState): void {
  $('party-entry').classList.add('hidden');
  $('party-room').classList.remove('hidden');
  $('room-code-text').textContent = party.code;

  const isHost = party.hostId === mp.clientId;
  $<HTMLInputElement>('chk-fill-ai').checked = party.fillWithAI;
  $<HTMLInputElement>('chk-fill-ai').disabled = !isHost;
  $('btn-start-party').classList.toggle('hidden', !isHost);

  $('room-ai-diff-group')
    .querySelectorAll<HTMLButtonElement>('.seg')
    .forEach((b) => {
      b.classList.toggle('active', b.dataset.val === party.aiDifficulty);
      b.disabled = !isHost || !party.fillWithAI;
    });

  $('room-format-group').querySelectorAll<HTMLButtonElement>('.seg').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === party.format);
    b.disabled = !isHost;
  });

  const renderSide = (side: 'A' | 'B', containerId: string) => {
    const el = $(containerId);
    el.innerHTML = '';
    const members = party.members.filter((m) => m.side === side);
    for (const m of members) {
      const row = document.createElement('div');
      row.className = 'member-row';

      const left = document.createElement('span');
      left.className = 'member-id-wrap';
      const avatarChip = document.createElement('span');
      avatarChip.className = 'avatar-chip sm';
      renderAvatarEl(avatarChip, m.loadout.avatarUrl, m.name);
      const flagSpan = document.createElement('span');
      flagSpan.innerHTML = renderCountryFlagSvg(m.loadout.countryCode, 'member-flag-svg');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${m.name}${m.isHost ? ' ★' : ''}`;
      left.append(avatarChip, flagSpan, nameSpan);

      const badge = document.createElement('span');
      badge.className = `ready-badge ${m.ready ? 'ok' : ''}`;
      badge.textContent = m.ready ? 'READY' : 'WAITING';

      row.append(left, badge);
      el.appendChild(row);
    }
    const maxSlots = party.format === '1v1' ? 1 : 2;
    if (party.fillWithAI && members.length < maxSlots) {
      for (let i = members.length; i < maxSlots; i++) {
        const row = document.createElement('div');
        row.className = 'member-row';
        row.innerHTML = `<span style="color:#94a3b8">AI Teammate/Opp</span><span class="ready-badge ok">BOT</span>`;
        el.appendChild(row);
      }
    }
  };

  renderSide('A', 'team-a-list');
  renderSide('B', 'team-b-list');

  const me = party.members.find((m) => m.id === mp.clientId);
  $('btn-ready').textContent = me?.ready ? 'Unready' : 'Ready';
}

// Locker & Athlete Profile Initialization
let authToken: string | null = null;
let currentUser: UserAccountPublic | null = null;
try {
  authToken = localStorage.getItem(AUTH_TOKEN_KEY) ?? localStorage.getItem(LEGACY_AUTH_TOKEN_KEY);
} catch {
  authToken = null;
}

const nameInput = $<HTMLInputElement>('input-player-name');
const lockerCountrySelect = $<HTMLSelectElement>('select-player-country');
const suCountrySelect = $<HTMLSelectElement>('auth-su-country');

function populateCountrySelect(sel: HTMLSelectElement, selectedCode: string): void {
  sel.innerHTML = '';
  for (const c of COUNTRIES) {
    const opt = document.createElement('option');
    opt.value = c.code;
    opt.textContent = `${c.name} (${c.code})`;
    if (c.code === selectedCode) opt.selected = true;
    sel.appendChild(opt);
  }
}

function findActiveOutfitPreset(): OutfitPreset | undefined {
  if (loadout.outfitId) {
    const byId = OUTFIT_CATALOG.find((o) => o.id === loadout.outfitId);
    if (byId) return byId;
  }
  return OUTFIT_CATALOG.find(
    (o) => o.jerseyColor.toLowerCase() === loadout.jerseyColor.toLowerCase()
  );
}

function findActiveShoePreset(): ShoePreset {
  if (loadout.shoeId) {
    const byId = SHOE_CATALOG.find((s) => s.id === loadout.shoeId);
    if (byId) return byId;
  }
  return (
    SHOE_CATALOG.find((s) => s.upperColor.toLowerCase() === (loadout.shoeColor || '').toLowerCase()) ??
    SHOE_CATALOG[0]
  );
}

function renderKitThumbSvg(o: OutfitPreset): string {
  const cutOverlay =
    o.pattern === 'chevron'
      ? `<path d="M13 12L24 19L35 12V7L24 14L13 7Z" fill="${o.secondaryColor}"/><path d="M13 12L24 19L35 12" stroke="${o.accentColor}" stroke-width="1.6" fill="none"/>`
      : o.pattern === 'blade_trim'
        ? `<path d="M13 7H35V14H13Z" fill="${o.secondaryColor}"/><line x1="24" y1="8" x2="24" y2="21" stroke="${o.accentColor}" stroke-width="1.5"/><line x1="13" y1="14" x2="35" y2="14" stroke="${o.accentColor}" stroke-width="1.2"/>`
        : o.pattern === 'crown_yoke'
          ? `<path d="M12 7H36L32 15L24 12L16 15Z" fill="${o.secondaryColor}"/><path d="M14 14.5L24 11.8L34 14.5" stroke="${o.accentColor}" stroke-width="1.5" fill="none"/>`
          : o.pattern === 'speed_panel'
            ? `<path d="M22 7H36L28 24H15Z" fill="${o.secondaryColor}" opacity="0.88"/><line x1="23" y1="8" x2="15" y2="24" stroke="${o.accentColor}" stroke-width="1.6"/>`
            : o.pattern === 'split_pro'
              ? `<path d="M12 7H29L18 30H13Z" fill="${o.secondaryColor}" opacity="0.9"/><line x1="29" y1="7" x2="18" y2="30" stroke="${o.accentColor}" stroke-width="1.5"/>`
              : `<path d="M12 7H35L21 17H13Z" fill="${o.secondaryColor}" opacity="0.9"/><line x1="34" y1="8" x2="14" y2="20" stroke="${o.accentColor}" stroke-width="1.5"/>`;

  return `
    <svg class="kit-thumb-svg" viewBox="0 0 48 44" fill="none" aria-hidden="true">
      <path d="M14 7L6 13L10 20L14 17V30H34V17L38 20L42 13L34 7H28.5C27.4 9.5 20.6 9.5 19.5 7H14Z" fill="${o.jerseyColor}" stroke="rgba(255,255,255,0.22)" stroke-width="1.2" stroke-linejoin="round"/>
      ${cutOverlay}
      <path d="M19.5 7C20.6 9.6 27.4 9.6 28.5 7" stroke="${o.accentColor}" stroke-width="1.4" fill="none"/>
      <path d="M14.5 31.5H33.5L35 41H26.5L24 36.2L21.5 41H13L14.5 31.5Z" fill="${o.shortsColor}" stroke="rgba(255,255,255,0.22)" stroke-width="1.1" stroke-linejoin="round"/>
      <line x1="33.5" y1="33" x2="34.5" y2="40" stroke="${o.accentColor}" stroke-width="1.4" stroke-linecap="round"/>
    </svg>`;
}

function renderShoeThumbSvg(s: ShoePreset): string {
  return `
    <svg class="shoe-thumb-svg" viewBox="0 0 56 36" fill="none" aria-hidden="true">
      <path d="M5 24.5C5 18 9 14.5 13 11.5L18 14.5C21.5 16.5 26 14 28.5 12L39.5 18.5C46 20 51 22 51 25.8H5Z" fill="${s.upperColor}" stroke="rgba(255,255,255,0.22)" stroke-width="1.1" stroke-linejoin="round"/>
      <path d="M5.5 24.5H51V28C51 28.8 50.2 29.5 49.2 29.5H6.5C5.7 29.5 5 28.8 5 28Z" fill="#e2e8f0"/>
      <path d="M4.8 29H51.4V31.4C51.4 32.1 50.7 32.5 49.8 32.5H6.4C5.4 32.5 4.8 32 4.8 31.2Z" fill="${s.soleColor}"/>
      <path d="M19 25.2C22 19.8 28 17.2 35.5 20.5L32.5 25.2H19Z" fill="${s.cageColor}" opacity="0.95"/>
      <path d="M22.5 23.6L34.5 19.8" stroke="${s.accentColor}" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M26 13.8L34.5 18.2" stroke="${s.accentColor}" stroke-width="1.3" stroke-dasharray="2 2.2" stroke-linecap="round"/>
      <rect x="8.5" y="25.5" width="7" height="2.4" rx="1" fill="${s.accentColor}"/>
    </svg>`;
}

function renderRacketThumbSvg(frameColor: string, accentColor: string, gripColor: string): string {
  return `
    <svg class="racket-thumb-svg" viewBox="0 0 36 44" fill="none" aria-hidden="true">
      <ellipse cx="18" cy="14" rx="9.5" ry="11.5" fill="rgba(255,255,255,0.03)" stroke="${frameColor}" stroke-width="2.6"/>
      <path d="M11.5 9.5A9 11 0 0 1 24.5 9.5" stroke="${accentColor}" stroke-width="1.8" stroke-linecap="round"/>
      <line x1="18" y1="3.5" x2="18" y2="24.5" stroke="rgba(226,232,240,0.28)" stroke-width="0.8"/>
      <line x1="13.5" y1="5.5" x2="13.5" y2="22.5" stroke="rgba(226,232,240,0.24)" stroke-width="0.8"/>
      <line x1="22.5" y1="5.5" x2="22.5" y2="22.5" stroke="rgba(226,232,240,0.24)" stroke-width="0.8"/>
      <line x1="10" y1="14" x2="26" y2="14" stroke="rgba(226,232,240,0.28)" stroke-width="0.8"/>
      <line x1="11" y1="9.5" x2="25" y2="9.5" stroke="rgba(226,232,240,0.22)" stroke-width="0.8"/>
      <line x1="11" y1="18.5" x2="25" y2="18.5" stroke="rgba(226,232,240,0.22)" stroke-width="0.8"/>
      <line x1="18" y1="25.5" x2="18" y2="33.5" stroke="${frameColor}" stroke-width="2.4" stroke-linecap="round"/>
      <rect x="16.2" y="33" width="3.6" height="9" rx="1.2" fill="${gripColor}" stroke="rgba(255,255,255,0.2)" stroke-width="0.8"/>
    </svg>`;
}

function syncAvatarUI(): void {
  const displayName = currentUser?.username ?? loadout.displayName ?? 'Player 1';
  const activeAvatar = isSafeAvatarSrc(loadout.avatarUrl) ? loadout.avatarUrl : undefined;
  renderAvatarEl(document.getElementById('avatar-current-preview'), activeAvatar, displayName);
  renderAvatarEl(document.getElementById('lac-avatar'), activeAvatar, displayName);
  renderAvatarEl(document.getElementById('lph-avatar'), activeAvatar, displayName);
  renderAvatarEl(document.getElementById('auth-pill-avatar'), activeAvatar, displayName);
  document
    .querySelectorAll<HTMLButtonElement>('#avatar-preset-grid .avatar-preset-btn')
    .forEach((btn) => {
      btn.classList.toggle('active', !!activeAvatar && btn.dataset.avatarUrl === activeAvatar);
    });
}

function syncLockerPreviewHud(): void {
  const code = (loadout.countryCode || 'INT').toUpperCase();
  const flagEl = document.getElementById('lph-flag');
  if (flagEl) flagEl.innerHTML = renderCountryFlagSvg(code, 'member-flag-svg');
  const nameEl = document.getElementById('lph-name');
  if (nameEl) nameEl.textContent = (loadout.displayName || 'Player 1').toUpperCase();
  syncAvatarUI();
  const kit = findActiveOutfitPreset();
  const shoe = findActiveShoePreset();
  const racket = RACKET_CATALOG.find((r) => r.id === loadout.racketId) ?? RACKET_CATALOG[0];
  const kitEl = document.getElementById('lph-kit');
  if (kitEl) kitEl.textContent = `Kit: ${kit ? kit.name : 'Custom'}`;
  const shoeEl = document.getElementById('lph-shoes');
  if (shoeEl) shoeEl.textContent = shoe.name;
  const racketEl = document.getElementById('lph-racket');
  if (racketEl) racketEl.textContent = racket.name;
}

function updateCountryPreviews(): void {
  const code = (loadout.countryCode || 'INT').toUpperCase();
  $('locker-country-flag').innerHTML = renderCountryFlagSvg(code, 'member-flag-svg');
  if (lockerCountrySelect.value !== code) lockerCountrySelect.value = code;
  syncLockerPreviewHud();
}

function syncOutfitSelectionUI(): void {
  const activeKit = findActiveOutfitPreset();
  const activeShoe = findActiveShoePreset();
  const activeFaceId = loadout.faceId || FACE_CATALOG[0].id;
  const activeFacialHair = loadout.facialHair || 'clean';
  const activeHairStyle = normalizeHairStyleId(loadout.hairStyle);
  const activeHairColor = (loadout.hairColor || HAIR_COLOR_CATALOG[0].hex).toLowerCase();
  const activeEyeColor = (loadout.eyeColor || EYE_COLOR_CATALOG[0].hex).toLowerCase();

  faceList.querySelectorAll<HTMLButtonElement>('.appear-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.faceId === activeFaceId);
  });
  facialHairList.querySelectorAll<HTMLButtonElement>('.seg').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.facialHair === activeFacialHair);
  });
  hairList.querySelectorAll<HTMLButtonElement>('.appear-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.hairStyle === activeHairStyle);
  });
  hairColorWrap.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.hairColor?.toLowerCase() === activeHairColor);
  });
  eyeColorWrap.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.eyeColor?.toLowerCase() === activeEyeColor);
  });
  outfitList.querySelectorAll<HTMLButtonElement>('.kit-card').forEach((btn) => {
    const matchById = activeKit ? btn.dataset.outfitId === activeKit.id : false;
    const matchByColor = btn.dataset.jersey?.toLowerCase() === loadout.jerseyColor.toLowerCase();
    btn.classList.toggle('active', matchById || (!loadout.outfitId && matchByColor));
  });
  shoeList.querySelectorAll<HTMLButtonElement>('.shoe-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.shoeId === activeShoe.id);
  });
  skinWrap.querySelectorAll<HTMLButtonElement>('.skin-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tone === loadout.skinTone);
  });
  racketList.querySelectorAll<HTMLButtonElement>('.racket-card').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.racketId === loadout.racketId);
  });
}

function refreshAccountUI(): void {
  const guestBox = $('auth-guest-actions');
  const pill = $('auth-user-pill');
  const lockerStatus = $('lac-status-label');
  const lockerEmail = $('lac-email-label');
  const lockerBtn = $('btn-locker-auth');

  if (currentUser) {
    guestBox.classList.add('hidden');
    pill.classList.remove('hidden');
    $('auth-pill-flag').innerHTML = renderCountryFlagSvg(currentUser.countryCode, 'member-flag-svg');
    $('auth-pill-name').textContent = currentUser.username;
    lockerStatus.textContent = `SIGNED IN • ${getCountryByCode(currentUser.countryCode).name.toUpperCase()}`;
    lockerEmail.textContent = currentUser.email;
    lockerBtn.textContent = 'Sign Out';
  } else {
    guestBox.classList.remove('hidden');
    pill.classList.add('hidden');
    lockerStatus.textContent = 'GUEST ATHLETE';
    lockerEmail.textContent = 'Sign in or create an account to reserve your unique name & flag';
    lockerBtn.textContent = 'Sign In / Sign Up';
  }
  syncAvatarUI();
}

let profileSyncTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleServerProfileSync(includeUsername = false): void {
  if (!authToken || !currentUser) return;
  if (profileSyncTimer) clearTimeout(profileSyncTimer);
  profileSyncTimer = setTimeout(async () => {
    try {
      const { modelUrl: _omit, ...restLoadout } = loadout;
      const cleanLoadout = {
        ...restLoadout,
        avatarUrl: isSafeAvatarSrc(loadout.avatarUrl) ? loadout.avatarUrl : '',
      };
      const res = await fetch(getApiUrl('/api/auth/profile'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          ...(includeUsername ? { username: loadout.displayName } : {}),
          countryCode: loadout.countryCode,
          loadout: cleanLoadout,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { user: UserAccountPublic };
        currentUser = data.user;
        refreshAccountUI();
      }
    } catch {
      // keep local state if offline
    }
  }, 260);
}

function applyAuthenticatedUser(user: UserAccountPublic, token?: string): void {
  currentUser = user;
  if (token) {
    authToken = token;
    try {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    } catch {
      // ignore
    }
  }
  const merged: CharacterLoadout = {
    ...loadout,
    ...user.loadout,
    displayName: user.username,
    countryCode: user.countryCode,
    avatarUrl: user.loadout.avatarUrl,
    modelUrl: loadout.modelUrl,
  };
  Object.assign(loadout, merged);
  saveLoadout(loadout);
  nameInput.value = loadout.displayName;
  updateCountryPreviews();
  syncOutfitSelectionUI();
  syncLockerPreviewHud();
  refreshAccountUI();
  app.updateLocalLoadoutPreview(loadout);
  if (activeParty) mp.updateLoadout({ ...loadout });
}

function signOutAccount(): void {
  currentUser = null;
  authToken = null;
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(LEGACY_AUTH_TOKEN_KEY);
  } catch {
    // ignore
  }
  refreshAccountUI();
}

populateCountrySelect(lockerCountrySelect, loadout.countryCode || 'INT');
populateCountrySelect(suCountrySelect, loadout.countryCode || 'IDN');
updateCountryPreviews();
refreshAccountUI();

nameInput.value = loadout.displayName;
syncLockerPreviewHud();
nameInput.addEventListener('input', () => {
  const clean = nameInput.value.trim().replace(/\s+/g, ' ');
  loadout.displayName = clean || 'Player 1';
  saveLoadout(loadout);
  syncLockerPreviewHud();
  app.updateLocalLoadoutPreview(loadout);
});
nameInput.addEventListener('change', () => {
  const clean = nameInput.value.trim().replace(/\s+/g, ' ');
  if (clean.length >= 3) {
    nameInput.value = clean;
    loadout.displayName = clean;
    saveLoadout(loadout);
    syncLockerPreviewHud();
    scheduleServerProfileSync(true);
    if (activeParty) mp.updateLoadout({ ...loadout });
  }
});

lockerCountrySelect.addEventListener('change', () => {
  loadout.countryCode = lockerCountrySelect.value || 'INT';
  saveLoadout(loadout);
  updateCountryPreviews();
  app.updateLocalLoadoutPreview(loadout);
  if (activeParty) mp.updateLoadout({ ...loadout });
  scheduleServerProfileSync(false);
});

function setFocusCamera(focus: ShowcaseFocus): void {
  document.querySelectorAll<HTMLButtonElement>('#lph-focus-group .lph-focus-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.focus === focus);
  });
  app.setShowcaseFocus(focus);
}

function commitAppearanceEdit(focus?: ShowcaseFocus): void {
  saveLoadout(loadout);
  syncOutfitSelectionUI();
  syncLockerPreviewHud();
  app.updateLocalLoadoutPreview(loadout);
  if (activeParty) mp.updateLoadout({ ...loadout });
  scheduleServerProfileSync(false);
  if (focus) setFocusCamera(focus);
}

// Profile Picture Presets + Local File Upload
const avatarPresetGrid = $('avatar-preset-grid');
const avatarUploadNote = $('avatar-upload-note');
const avatarFileInput = $<HTMLInputElement>('input-avatar-file');

function setAvatarNote(msg: string, isError = false): void {
  avatarUploadNote.textContent = msg;
  avatarUploadNote.classList.toggle('error', isError);
}

AVATAR_CATALOG.forEach((ap) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'avatar-preset-btn';
  btn.dataset.avatarUrl = ap.url;
  btn.title = ap.name;
  const img = document.createElement('img');
  img.src = ap.url;
  img.alt = ap.name;
  btn.appendChild(img);
  btn.addEventListener('click', () => {
    loadout.avatarUrl = ap.url;
    setAvatarNote(`Selected: ${ap.name}`);
    commitAppearanceEdit();
  });
  avatarPresetGrid.appendChild(btn);
});

$('btn-upload-avatar').addEventListener('click', () => {
  avatarFileInput.value = '';
  avatarFileInput.click();
});

avatarFileInput.addEventListener('change', async () => {
  const file = avatarFileInput.files?.[0];
  if (!file) return;
  try {
    setAvatarNote('Processing photo...');
    const compressedUrl = await compressAvatarImageFile(file);
    loadout.avatarUrl = compressedUrl;
    setAvatarNote(`Custom photo applied (${file.name})`);
    commitAppearanceEdit();
  } catch (err) {
    setAvatarNote(err instanceof Error ? err.message : 'Failed to load photo.', true);
  }
});

$('btn-clear-avatar').addEventListener('click', () => {
  loadout.avatarUrl = undefined;
  setAvatarNote('Reset to athlete initials avatar.');
  commitAppearanceEdit();
});

syncAvatarUI();

const faceList = $('face-list');
FACE_CATALOG.forEach((f) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'appear-card';
  btn.dataset.faceId = f.id;
  btn.innerHTML = `<strong>${f.name}</strong><span>${f.tag}</span>`;
  btn.addEventListener('click', () => {
    loadout.faceId = f.id;
    commitAppearanceEdit('head');
  });
  faceList.appendChild(btn);
});

const facialHairList = $('facial-hair-list');
const facialShortLabels: Record<string, string> = {
  clean: 'Clean',
  stubble: 'Stubble',
  goatee: 'Goatee',
  short_beard: 'Beard',
};
FACIAL_HAIR_CATALOG.forEach((fh) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'seg';
  btn.dataset.facialHair = fh.id;
  btn.textContent = facialShortLabels[fh.id] ?? fh.name;
  btn.title = `${fh.name} (${fh.tag})`;
  btn.addEventListener('click', () => {
    loadout.facialHair = fh.id;
    commitAppearanceEdit('head');
  });
  facialHairList.appendChild(btn);
});

const hairList = $('hair-list');
HAIR_CATALOG.forEach((h) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'appear-card';
  btn.dataset.hairStyle = h.id;
  btn.innerHTML = `<strong>${h.name}</strong><span>${h.tag}</span>`;
  btn.addEventListener('click', () => {
    loadout.hairStyle = h.id;
    commitAppearanceEdit('head');
  });
  hairList.appendChild(btn);
});

const hairColorWrap = $('hair-color-swatches');
HAIR_COLOR_CATALOG.forEach((hc) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'skin-btn';
  btn.dataset.hairColor = hc.hex;
  btn.title = hc.name;
  btn.style.background = hc.hex;
  btn.addEventListener('click', () => {
    loadout.hairColor = hc.hex;
    commitAppearanceEdit('head');
  });
  hairColorWrap.appendChild(btn);
});

const eyeColorWrap = $('eye-color-swatches');
EYE_COLOR_CATALOG.forEach((ec) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'skin-btn';
  btn.dataset.eyeColor = ec.hex;
  btn.title = ec.name;
  btn.style.background = `radial-gradient(circle, #0b0d12 24%, ${ec.hex} 30%, ${ec.hex} 68%, #0f172a 100%)`;
  btn.addEventListener('click', () => {
    loadout.eyeColor = ec.hex;
    commitAppearanceEdit('head');
  });
  eyeColorWrap.appendChild(btn);
});

const outfitList = $('outfit-list');
OUTFIT_CATALOG.forEach((o) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'kit-card';
  btn.dataset.outfitId = o.id;
  btn.dataset.jersey = o.jerseyColor;
  btn.innerHTML = `
    ${renderKitThumbSvg(o)}
    <div class="kit-copy">
      <strong>${o.name}</strong>
      <span>${o.series}</span>
    </div>
    <span class="kit-accent-pip" style="background:${o.accentColor}"></span>
  `;
  btn.addEventListener('click', () => {
    loadout.outfitId = o.id;
    loadout.jerseyColor = o.jerseyColor;
    loadout.shortsColor = o.shortsColor;
    saveLoadout(loadout);
    syncOutfitSelectionUI();
    syncLockerPreviewHud();
    app.updateLocalLoadoutPreview(loadout);
    if (activeParty) mp.updateLoadout({ ...loadout });
    scheduleServerProfileSync(false);
  });
  outfitList.appendChild(btn);
});

const shoeList = $('shoe-list');
SHOE_CATALOG.forEach((s) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'shoe-card';
  btn.dataset.shoeId = s.id;
  btn.innerHTML = `
    ${renderShoeThumbSvg(s)}
    <div class="shoe-copy">
      <strong>${s.name}</strong>
      <span>${s.tag}</span>
    </div>
    <span class="shoe-swatch-pill" style="background:linear-gradient(135deg, ${s.upperColor} 45%, ${s.accentColor} 45%, ${s.soleColor} 100%)"></span>
  `;
  btn.addEventListener('click', () => {
    loadout.shoeId = s.id;
    loadout.shoeColor = s.upperColor;
    saveLoadout(loadout);
    syncOutfitSelectionUI();
    syncLockerPreviewHud();
    app.updateLocalLoadoutPreview(loadout);
    if (activeParty) mp.updateLoadout({ ...loadout });
    scheduleServerProfileSync(false);
  });
  shoeList.appendChild(btn);
});

const skinSwatches = ['#f5d0b5', '#e0a984', '#c68b59', '#9c6644', '#6b4226'];
const skinWrap = $('skin-swatches');
skinSwatches.forEach((tone) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'skin-btn';
  btn.dataset.tone = tone;
  btn.style.background = tone;
  if (tone === loadout.skinTone) btn.classList.add('active');
  btn.addEventListener('click', () => {
    skinWrap.querySelectorAll('.skin-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    loadout.skinTone = tone;
    saveLoadout(loadout);
    app.updateLocalLoadoutPreview(loadout);
    if (activeParty) mp.updateLoadout({ ...loadout });
    scheduleServerProfileSync(false);
  });
  skinWrap.appendChild(btn);
});

const racketList = $('racket-list');
RACKET_CATALOG.forEach((r) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'racket-card';
  btn.dataset.racketId = r.id;
  if (r.id === loadout.racketId) btn.classList.add('active');
  const pwrVal = Math.round(r.powerBonus * 100);
  const ctrlVal = Math.round(r.controlBonus * 100);
  const spdVal = Math.round(r.speedBonus * 100);
  const pwrPct = Math.min(100, Math.max(20, Math.round((r.powerBonus - 0.88) * 450)));
  const ctrlPct = Math.min(100, Math.max(20, Math.round((r.controlBonus - 0.88) * 450)));
  const spdPct = Math.min(100, Math.max(20, Math.round((r.speedBonus - 0.88) * 450)));
  btn.innerHTML = `
    <div class="rk-head-row">
      ${renderRacketThumbSvg(r.frameColor, r.accentColor, r.gripColor)}
      <div class="rk-meta">
        <span class="rk-brand">${r.brand.toUpperCase()}</span>
        <strong>${r.name}</strong>
      </div>
    </div>
    <div class="rk-bars">
      <div class="rk-bar"><em>PWR</em><i><b style="width:${pwrPct}%;background:${r.accentColor}"></b></i><span>${pwrVal}</span></div>
      <div class="rk-bar"><em>CTRL</em><i><b style="width:${ctrlPct}%;background:#38bdf8"></b></i><span>${ctrlVal}</span></div>
      <div class="rk-bar"><em>SPD</em><i><b style="width:${spdPct}%;background:#00d49a"></b></i><span>${spdVal}</span></div>
    </div>
  `;
  btn.addEventListener('click', () => {
    racketList.querySelectorAll('.racket-card').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    loadout.racketId = r.id;
    saveLoadout(loadout);
    syncLockerPreviewHud();
    app.updateLocalLoadoutPreview(loadout);
    if (activeParty) mp.updateLoadout({ ...loadout });
    scheduleServerProfileSync(false);
  });
  racketList.appendChild(btn);
});

document.querySelectorAll<HTMLButtonElement>('#lph-focus-group .lph-focus-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const focus = (btn.dataset.focus as ShowcaseFocus) || 'full';
    document.querySelectorAll<HTMLButtonElement>('#lph-focus-group .lph-focus-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
    app.setShowcaseFocus(focus);
  });
});

syncOutfitSelectionUI();
syncLockerPreviewHud();

// =========================================================
// ATHLETE ACCOUNT SIGN UP / SIGN IN MODAL LOGIC
// =========================================================
const authModal = $('auth-modal');
const formSignIn = $<HTMLFormElement>('form-signin');
const formSignUp = $<HTMLFormElement>('form-signup');
const authErrorEl = $('auth-error');
const suUsernameInput = $<HTMLInputElement>('auth-su-username');
const usernameStatusEl = $('auth-username-status');

function setAuthMode(mode: 'signin' | 'signup'): void {
  authErrorEl.classList.add('hidden');
  $('tab-auth-signin').classList.toggle('active', mode === 'signin');
  $('tab-auth-signup').classList.toggle('active', mode === 'signup');
  formSignIn.classList.toggle('hidden', mode !== 'signin');
  formSignUp.classList.toggle('hidden', mode !== 'signup');
  $('auth-modal-title').textContent = mode === 'signin' ? 'SIGN IN' : 'CREATE ATHLETE ACCOUNT';
  if (mode === 'signup') {
    $('auth-su-flag-preview').innerHTML = renderCountryFlagSvg(suCountrySelect.value || 'IDN', 'member-flag-svg');
  }
}

function openAuthModal(mode: 'signin' | 'signup' = 'signin'): void {
  setAuthMode(mode);
  authModal.classList.remove('hidden');
}

function closeAuthModal(): void {
  authModal.classList.add('hidden');
}

function showAuthError(msg: string): void {
  authErrorEl.textContent = msg;
  authErrorEl.classList.remove('hidden');
}

$('btn-open-signin').addEventListener('click', () => openAuthModal('signin'));
$('btn-open-signup').addEventListener('click', () => openAuthModal('signup'));
$('btn-locker-auth').addEventListener('click', () => {
  if (currentUser) signOutAccount();
  else openAuthModal('signin');
});
$('btn-signout').addEventListener('click', signOutAccount);
$('btn-close-auth').addEventListener('click', closeAuthModal);
authModal.addEventListener('click', (e) => {
  if (e.target === authModal) closeAuthModal();
});

$('tab-auth-signin').addEventListener('click', () => setAuthMode('signin'));
$('tab-auth-signup').addEventListener('click', () => setAuthMode('signup'));

suCountrySelect.addEventListener('change', () => {
  $('auth-su-flag-preview').innerHTML = renderCountryFlagSvg(suCountrySelect.value, 'member-flag-svg');
});
$('auth-su-flag-preview').innerHTML = renderCountryFlagSvg(suCountrySelect.value || 'IDN', 'member-flag-svg');

document.querySelectorAll<HTMLButtonElement>('.pw-toggle').forEach((btn) => {
  btn.addEventListener('click', () => {
    const inp = document.getElementById(btn.dataset.target || '') as HTMLInputElement | null;
    if (!inp) return;
    const nextType = inp.type === 'password' ? 'text' : 'password';
    inp.type = nextType;
    btn.textContent = nextType === 'password' ? 'Show' : 'Hide';
  });
});

let usernameCheckTimer: ReturnType<typeof setTimeout> | null = null;
suUsernameInput.addEventListener('input', () => {
  const raw = suUsernameInput.value.trim().replace(/\s+/g, ' ');
  if (usernameCheckTimer) clearTimeout(usernameCheckTimer);
  if (raw.length === 0) {
    usernameStatusEl.textContent = '';
    usernameStatusEl.className = 'username-status';
    return;
  }
  if (raw.length < 3) {
    usernameStatusEl.textContent = 'Min 3 chars';
    usernameStatusEl.className = 'username-status err';
    return;
  }
  usernameStatusEl.textContent = 'Checking...';
  usernameStatusEl.className = 'username-status';
  usernameCheckTimer = setTimeout(async () => {
    try {
      const res = await fetch(getApiUrl(`/api/auth/check-username?u=${encodeURIComponent(raw)}`));
      const data = (await res.json()) as { available: boolean; reason?: string };
      if (suUsernameInput.value.trim().replace(/\s+/g, ' ') !== raw) return;
      if (data.available) {
        usernameStatusEl.textContent = '✓ Available';
        usernameStatusEl.className = 'username-status ok';
      } else {
        usernameStatusEl.textContent = data.reason || 'Unavailable';
        usernameStatusEl.className = 'username-status err';
      }
    } catch {
      usernameStatusEl.textContent = '';
    }
  }, 220);
});

formSignUp.addEventListener('submit', async (e) => {
  e.preventDefault();
  authErrorEl.classList.add('hidden');
  const username = suUsernameInput.value.trim().replace(/\s+/g, ' ');
  const email = $<HTMLInputElement>('auth-su-email').value.trim();
  const countryCode = suCountrySelect.value || 'INT';
  const password = $<HTMLInputElement>('auth-su-password').value;
  const confirm = $<HTMLInputElement>('auth-su-confirm').value;

  if (password !== confirm) {
    showAuthError('Passwords do not match.');
    return;
  }
  const submitBtn = $<HTMLButtonElement>('btn-submit-signup');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Creating Account...';
  try {
    const { modelUrl: _omit, ...cleanLoadout } = loadout;
    const res = await fetch(getApiUrl('/api/auth/signup'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        email,
        password,
        countryCode,
        loadout: cleanLoadout,
      }),
    });
    const data = (await res.json()) as { token?: string; user?: UserAccountPublic; error?: string };
    if (!res.ok || !data.user || !data.token) {
      showAuthError(data.error || 'Could not create account.');
      return;
    }
    applyAuthenticatedUser(data.user, data.token);
    closeAuthModal();
  } catch {
    showAuthError('Account server unreachable. Make sure the server is running.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Create Athlete Account';
  }
});

formSignIn.addEventListener('submit', async (e) => {
  e.preventDefault();
  authErrorEl.classList.add('hidden');
  const identifier = $<HTMLInputElement>('auth-si-identifier').value.trim();
  const password = $<HTMLInputElement>('auth-si-password').value;

  const submitBtn = $<HTMLButtonElement>('btn-submit-signin');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Signing In...';
  try {
    const res = await fetch(getApiUrl('/api/auth/signin'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    const data = (await res.json()) as { token?: string; user?: UserAccountPublic; error?: string };
    if (!res.ok || !data.user || !data.token) {
      showAuthError(data.error || 'Invalid credentials.');
      return;
    }
    applyAuthenticatedUser(data.user, data.token);
    closeAuthModal();
  } catch {
    showAuthError('Account server unreachable. Make sure the server is running.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Sign In';
  }
});

// Restore session automatically on load if token exists
if (authToken) {
  void fetch(getApiUrl('/api/auth/me'), {
    headers: { Authorization: `Bearer ${authToken}` },
  })
    .then(async (res) => {
      if (!res.ok) {
        signOutAccount();
        return;
      }
      const data = (await res.json()) as { user?: UserAccountPublic };
      if (data.user) {
        applyAuthenticatedUser(data.user);
      }
    })
    .catch(() => {
      // keep guest/offline fallback silently if server is offline
    });
}
