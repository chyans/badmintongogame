import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COURT } from '@shared/constants.ts';
import { netHeightAtX } from '@shared/physics.ts';
import type { MatchSnapshot, Vec3 } from '@shared/types.ts';
import type { GraphicsQuality } from './GraphicsPipeline.ts';
import {
  buildArticulatedOfficial,
  OfficialsController,
  SpectatorCrowdSystem,
  type ArticulatedHuman,
  type OfficialVisualSpec,
  type SeatSlot,
} from './StadiumPersonnel.ts';
import {
  buildInstancedMeetingChairs,
  buildMergedCourtsidePropsMesh,
  buildMergedSponsorHoardingHardware,
  loadStadiumAssets,
  upgradeOfficialRigWithGLB,
  type ChairPlacement,
  type ChangeoverPlacement,
  type HoardingPlacement,
} from './StadiumModels.ts';
import { getTournament, type SponsorBrand, type TournamentConfig } from './Tournaments.ts';

function createNetMeshTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);

  ctx.strokeStyle = 'rgba(20, 24, 30, 0.90)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 64; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 64);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(64, i);
    ctx.stroke();
  }
  // Subtle cord knots at intersections
  ctx.fillStyle = 'rgba(14, 18, 24, 0.95)';
  for (let y = 0; y <= 64; y += 16) {
    for (let x = 0; x <= 64; x += 16) {
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(160, 20);
  tex.anisotropy = 8;
  return tex;
}

function createCourtAlbedoDetailTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f8faf9';
  ctx.fillRect(0, 0, 512, 512);

  // Fine matte BWF / Commonwealth PVC sports-mat pebble micro-variation
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 240 + Math.floor(Math.random() * 14);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Subtle longitudinal PVC tournament roll seams (real tournament mats are laid in 1.8m strips)
  ctx.fillStyle = 'rgba(205, 212, 208, 0.20)';
  for (let x = 0; x < 512; x += 128) {
    ctx.fillRect(x, 0, 2, 512);
  }
  // Very subtle soft ambient tone balance across panels
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0, 'rgba(255,255,255,0.025)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.02)');
  grad.addColorStop(1, 'rgba(255,255,255,0.02)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 8);
  tex.anisotropy = 8;
  return tex;
}

function createCourtRoughnessTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  // Controlled matte PVC roughness (~0.78–0.84 so overhead lights produce realistic soft sheen, never glare)
  ctx.fillStyle = '#cecece';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 15000; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const v = 192 + Math.floor(Math.random() * 44);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = 'rgba(170, 170, 170, 0.24)';
  for (let x = 0; x < 512; x += 128) {
    ctx.fillRect(x, 0, 2, 512);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(10, 18);
  tex.anisotropy = 8;
  return tex;
}

function createNetTapeColorTexture(sponsorName: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f5f7f8';
  ctx.fillRect(0, 0, 1024, 64);

  // Subtle top/bottom stitch edge tint
  ctx.fillStyle = '#dfe5e9';
  ctx.fillRect(0, 0, 1024, 4);
  ctx.fillRect(0, 60, 1024, 4);

  // Clean sponsor branding repeated symmetrically along tournament net tape
  ctx.font = '800 24px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const cx of [210, 512, 814]) {
    ctx.fillStyle = accent;
    ctx.fillRect(cx - 84, 23, 8, 18);
    ctx.fillStyle = '#18202c';
    ctx.fillText(sponsorName.toUpperCase(), cx + 8, 33);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createNetTapeBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#404040';
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 10);
  ctx.lineTo(128, 10);
  ctx.moveTo(0, 54);
  ctx.lineTo(128, 54);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(36, 1);
  return tex;
}

function createHardwoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#99754f';
  ctx.fillRect(0, 0, 512, 512);

  // Warm natural arena maple/oak sports walkway tones
  const plankH = 24;
  const tones = ['#a47f57', '#99754f', '#8e6b46', '#ad875e', '#9e7953', '#93704b'];
  for (let row = 0; row < 512 / plankH; row++) {
    const y = row * plankH;
    let x = -((row * 73) % 128);
    let col = 0;
    while (x < 512) {
      const w = 112 + ((row * 2 + col) % 4) * 28;
      ctx.fillStyle = tones[(row * 5 + col * 3) % tones.length];
      ctx.fillRect(x, y, w - 1, plankH - 1);
      // Natural wood grain streaks
      ctx.fillStyle = 'rgba(72, 46, 22, 0.08)';
      ctx.fillRect(x + 4, y + 6, w - 10, 2);
      ctx.fillRect(x + 12, y + 14, w - 24, 1);
      ctx.fillStyle = 'rgba(255, 232, 200, 0.06)';
      ctx.fillRect(x + 8, y + 10, w - 20, 1);
      // Crisp plank seam
      ctx.fillStyle = 'rgba(48, 30, 15, 0.26)';
      ctx.fillRect(x, y + plankH - 1, w, 1);
      ctx.fillRect(x + w - 1, y, 1, plankH);
      x += w;
      col++;
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 20);
  tex.anisotropy = 8;
  return tex;
}

interface SponsorSpec {
  name: string;
  sub?: string;
  bg: string;
  accent: string;
  textColor: string;
  emblem: 'diamond' | 'chevron' | 'ring' | 'wave' | 'crest' | 'bars';
  cardTheme?: 'yellow' | 'white' | 'dark' | 'coral';
  cornerAccent?: string;
}

function createSponsorTexture(spec: SponsorSpec): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;

  const isLight = spec.cardTheme === 'yellow' || spec.cardTheme === 'white';
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, 512, 112);

  // Subtle hairline top/bottom framing for clean matte tournament A-boards
  ctx.fillStyle = isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(0, 0, 512, 2);
  ctx.fillRect(0, 109, 512, 3);

  // Restrained vertical left bar in cornerAccent when dark (matches subtle broadcast reference boards)
  const cAcc = spec.cornerAccent ?? spec.accent;
  if (isLight) {
    ctx.fillStyle = cAcc;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(54, 0);
    ctx.lineTo(0, 74);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = cAcc;
    ctx.fillRect(0, 0, 7, 112);
    ctx.restore();
  }

  // Sharp vector brand emblem
  ctx.save();
  ctx.translate(92, 56);
  ctx.fillStyle = isLight ? spec.textColor : spec.accent;
  if (spec.emblem === 'diamond') {
    ctx.beginPath();
    ctx.moveTo(0, -21);
    ctx.lineTo(21, 0);
    ctx.lineTo(0, 21);
    ctx.lineTo(-21, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = spec.bg;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(9, 0);
    ctx.lineTo(0, 9);
    ctx.lineTo(-9, 0);
    ctx.closePath();
    ctx.fill();
  } else if (spec.emblem === 'chevron') {
    ctx.beginPath();
    ctx.moveTo(-18, -16);
    ctx.lineTo(-5, -16);
    ctx.lineTo(5, 13);
    ctx.lineTo(18, -16);
    ctx.lineTo(28, -16);
    ctx.lineTo(10, 20);
    ctx.lineTo(0, 20);
    ctx.closePath();
    ctx.fill();
  } else if (spec.emblem === 'ring') {
    ctx.strokeStyle = isLight ? spec.textColor : spec.accent;
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillRect(-2.5, -12, 5, 12);
    ctx.fillRect(0, -2.5, 10, 4);
  } else if (spec.emblem === 'wave') {
    ctx.beginPath();
    ctx.moveTo(-22, 8);
    ctx.lineTo(-5, -17);
    ctx.lineTo(3, -2);
    ctx.lineTo(20, -18);
    ctx.lineTo(7, 17);
    ctx.lineTo(-3, 2);
    ctx.closePath();
    ctx.fill();
  } else if (spec.emblem === 'crest') {
    ctx.beginPath();
    ctx.moveTo(-16, -18);
    ctx.lineTo(16, -18);
    ctx.lineTo(16, 3);
    ctx.lineTo(0, 21);
    ctx.lineTo(-16, 3);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(-18, -18, 9, 36);
    ctx.fillRect(-3, -11, 9, 29);
    ctx.fillRect(12, -18, 9, 36);
  }
  ctx.restore();

  // Bold high-contrast readable broadcast typography
  ctx.fillStyle = spec.textColor;
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.name, 134, spec.sub ? 44 : 56, 310);

  if (spec.sub) {
    ctx.fillStyle = isLight ? 'rgba(21, 24, 30, 0.72)' : 'rgba(242, 244, 247, 0.76)';
    ctx.font = '700 14.5px system-ui, sans-serif';
    ctx.fillText(spec.sub, 135, 77, 308);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createBackdropWallTexture(
  tourName: string,
  tierBadge: string,
  city: string,
  backdropBg: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Dark matte perimeter drape wall so background fades smoothly beneath court focus
  ctx.fillStyle = backdropBg;
  ctx.fillRect(0, 0, 2048, 256);

  // Subtle architectural fabric vertical seam pleats & floor baseboard
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  for (let x = 0; x < 2048; x += 256) {
    ctx.fillRect(x, 0, 2, 256);
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.fillRect(0, 0, 2048, 3);

  // Low-contrast tonal architectural lettering (never competes with players or shuttle)
  ctx.fillStyle = 'rgba(218, 226, 238, 0.16)';
  ctx.font = '900 80px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(tourName.toUpperCase(), 920, 128, 840);

  // Geometric Badminton GO shuttle-chevron emblem in center
  ctx.save();
  ctx.translate(1024, 128);
  ctx.fillStyle = 'rgba(218, 226, 238, 0.20)';
  ctx.beginPath();
  ctx.moveTo(-54, 12);
  ctx.lineTo(-14, -4);
  ctx.lineTo(-10, 6);
  ctx.lineTo(-44, 24);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-40, 32);
  ctx.lineTo(-6, 12);
  ctx.lineTo(-2, 22);
  ctx.lineTo(-28, 42);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 212, 154, 0.26)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(4, -36);
  ctx.lineTo(44, -10);
  ctx.lineTo(14, 34);
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'left';
  ctx.font = '800 48px system-ui, sans-serif';
  ctx.fillText(`BADMINTON GO • ${tierBadge.toUpperCase()}`, 1126, 102, 820);
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(218, 226, 238, 0.12)';
  ctx.fillText(`${city.toUpperCase()} • WORLD CIRCUIT`, 1128, 160, 820);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createRibbonTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#11151d';
  ctx.fillRect(0, 0, 2048, 64);
  ctx.fillStyle = '#252d3c';
  ctx.fillRect(0, 0, 2048, 2);
  ctx.fillRect(0, 62, 2048, 2);

  const items = [
    { text: 'BADMINTON GO WORLD CIRCUIT', color: '#788292' },
    { text: 'AEROX OFFICIAL EQUIPMENT', color: '#6b7585' },
    { text: 'GO BANK GLOBAL PARTNER', color: '#788292' },
    { text: 'KRONOS OFFICIAL TIMEKEEPER', color: '#6b7585' },
    { text: 'STRIDE LAB FOOTWEAR', color: '#788292' },
  ];
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  let x = 28;
  for (const it of items) {
    ctx.fillStyle = it.color;
    ctx.fillText(it.text, x, 33);
    x += ctx.measureText(it.text).width + 58;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(x - 32, 24, 2, 16);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2.5, 1);
  return tex;
}

function createFloorDecalTexture(text: string, sub = '', pureWhite = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 768, 144);
  ctx.fillStyle = pureWhite ? 'rgba(240, 244, 246, 0.72)' : 'rgba(232, 238, 244, 0.65)';
  ctx.font = '900 46px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 384, sub ? 52 : 72, 728);
  if (sub) {
    ctx.fillStyle = pureWhite ? 'rgba(210, 220, 230, 0.68)' : 'rgba(200, 212, 225, 0.65)';
    ctx.font = '700 21px system-ui, sans-serif';
    ctx.fillText(sub, 384, 104, 720);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createBannerTexture(title: string, year: string, bg: string, accent: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 384);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 256, 10);
  ctx.fillRect(0, 356, 256, 28);
  ctx.fillStyle = '#dfe6ee';
  ctx.font = '800 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 128, 128);
  ctx.fillStyle = accent;
  ctx.font = '800 50px system-ui, sans-serif';
  ctx.fillText(year, 128, 222);
  ctx.fillStyle = '#9aa7b8';
  ctx.font = '700 18px system-ui, sans-serif';
  ctx.fillText('CHAMPIONSHIP', 128, 286);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawJumbotronBoard(
  canvas: HTMLCanvasElement,
  tourName: string,
  tierBadge: string,
  accent: string,
  nameA: string,
  nameB: string,
  ptsA: number,
  ptsB: number,
  gamesA: number,
  gamesB: number,
  servingSide: 'A' | 'B',
  gameNum: number,
  statusText: string
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0c1119';
  ctx.fillRect(0, 0, w, h);

  // Subtle top broadcast header bar
  ctx.fillStyle = '#151d2a';
  ctx.fillRect(0, 0, w, 40);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 12, 40);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '800 19px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${tourName}  •  GAME ${gameNum}`, 22, 21);

  ctx.fillStyle = statusText === 'MATCH POINT' ? '#ef4444' : statusText === 'GAME POINT' ? '#eab308' : '#00b98a';
  ctx.font = '800 16px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`${tierBadge}  |  ${statusText}`, w - 18, 21);

  // Player A (Left — Blue) & Player B (Right — Red) split scoreboard cards
  ctx.fillStyle = '#111824';
  ctx.fillRect(14, 52, w / 2 - 22, 108);
  ctx.fillRect(w / 2 + 8, 52, w / 2 - 22, 108);
  ctx.fillStyle = '#3b82f6';
  ctx.fillRect(14, 52, 8, 108);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(w - 22, 52, 8, 108);

  // Player A Name + Serve Dot
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  const labelA = nameA.slice(0, 12).toUpperCase();
  ctx.fillText(labelA, 34, 82);
  if (servingSide === 'A') {
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(34 + Math.min(200, labelA.length * 13) + 14, 81, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(`GAMES: ${gamesA}`, 34, 126);

  // Player A Score
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '900 66px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(String(ptsA), w / 2 - 20, 112);

  // Player B Name + Serve Dot
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  const labelB = nameB.slice(0, 12).toUpperCase();
  ctx.fillText(labelB, w - 34, 82);
  if (servingSide === 'B') {
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(w - 34 - Math.min(200, labelB.length * 13) - 14, 81, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#94a3b8';
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillText(`GAMES: ${gamesB}`, w - 34, 126);

  // Player B Score
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '900 66px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(String(ptsB), w / 2 + 20, 112);

  // Subtle bottom accent rule
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fillRect(0, h - 4, w, 4);
}

export class ArenaScene {
  public readonly scene = new THREE.Scene();
  private netGroup = new THREE.Group();
  private netTapeMesh!: THREE.Mesh;
  private netBodyMesh!: THREE.Mesh;
  private netShakeAmp = 0;
  private netShakePhase = 0;

  public aimReticle!: THREE.Mesh;
  public landingMarker!: THREE.Group;
  private landingOuterMat!: THREE.MeshBasicMaterial;
  private landingInnerMat!: THREE.MeshBasicMaterial;
  private landingBeamMat!: THREE.MeshBasicMaterial;
  private officials = new OfficialsController();
  private crowdSystem: SpectatorCrowdSystem | null = null;
  private ledRibbonTex: THREE.CanvasTexture | null = null;
  private ledRibbonMat: THREE.MeshBasicMaterial | null = null;
  private keyLight!: THREE.DirectionalLight;
  private lightBeams = new THREE.Group();
  private managedTextures: THREE.Texture[] = [];

  // Dynamic Tournament Identity & Rotating LED Advertising References
  private tournament: TournamentConfig = getTournament('world_tour');
  private surroundMat!: THREE.MeshStandardMaterial;
  private courtMat!: THREE.MeshStandardMaterial;
  private tunnelGlowMat!: THREE.MeshBasicMaterial;
  private bannerMats: THREE.MeshStandardMaterial[] = [];
  private jumboScreenMat!: THREE.MeshBasicMaterial;
  private jumboCanvas!: HTMLCanvasElement;
  private jumboTex!: THREE.CanvasTexture;
  private lastJumboKey = '';
  private entranceSignMat!: THREE.MeshStandardMaterial;
  private umpireApronMat!: THREE.MeshStandardMaterial;
  private backdropWallMat!: THREE.MeshStandardMaterial;
  private hardwareAccentMat!: THREE.MeshStandardMaterial;
  private floorEndDecalMats: THREE.MeshStandardMaterial[] = [];
  private floorSideDecalMats: THREE.MeshStandardMaterial[] = [];
  private ledBoardMeshes: Array<{ mesh: THREE.Mesh; baseOffset: number }> = [];
  private sponsorMats: THREE.MeshStandardMaterial[] = [];
  private ledRotateTimer = 0;
  private ledRotateIndex = 0;

  // Lightweight GLB outside-court upgrade tracking (async swap with zero frame stutter)
  private chairPlacements: ChairPlacement[] = [];
  private chairFallbacks: THREE.Object3D[] = [];
  private hoardingPlacements: HoardingPlacement[] = [];
  private hoardingHardwareFallbacks: THREE.Object3D[] = [];
  private propFallbacks: THREE.Object3D[] = [];
  private changeoverPlacements: ChangeoverPlacement[] = [];
  private techLaptopPos = { x: 4.84, y: 0.72, z: -2.85 };
  private officialUpgradeTargets: Array<{ rig: ArticulatedHuman; spec: OfficialVisualSpec }> = [];

  constructor() {
    this.scene.background = new THREE.Color(this.tournament.arenaBg);
    this.scene.fog = new THREE.FogExp2(this.tournament.arenaBg, 0.0175);

    this.buildLighting();
    this.buildArenaArchitecture();
    this.buildCourt();
    this.buildNet();
    this.buildCourtEquipment();
    this.buildStadiumSeating();
    this.buildMarkers();
    this.batchStaticArenaGeometry();
    void this.hydrateOutsideCourtModels();
  }

  private batchStaticArenaGeometry(): void {
    this.scene.updateMatrixWorld(true);

    const hasNoMergeAncestor = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (cur.userData?.noMerge) return true;
        cur = cur.parent;
      }
      return false;
    };

    const buckets = new Map<
      string,
      {
        mat: THREE.Material;
        castShadow: boolean;
        receiveShadow: boolean;
        geos: THREE.BufferGeometry[];
        meshes: THREE.Mesh[];
      }
    >();

    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (
        !mesh.isMesh ||
        (mesh as THREE.InstancedMesh).isInstancedMesh ||
        (mesh as THREE.SkinnedMesh).isSkinnedMesh
      ) {
        return;
      }
      if (hasNoMergeAncestor(mesh)) return;
      if (Array.isArray(mesh.material)) return;

      const mat = mesh.material;
      const key = `${mat.id}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          mat,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          geos: [],
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      const cloned = mesh.geometry.clone();
      cloned.applyMatrix4(mesh.matrixWorld);
      bucket.geos.push(cloned);
      bucket.meshes.push(mesh);
    });

    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 2) {
        bucket.geos.forEach((g) => g.dispose());
        if (bucket.meshes[0]) {
          bucket.meshes[0].matrixAutoUpdate = false;
          bucket.meshes[0].updateMatrix();
        }
        continue;
      }
      // Ensure uniform indexed vs non-indexed format inside the bucket before merging
      const allIndexed = bucket.geos.every((g) => g.index !== null);
      const normGeos = allIndexed
        ? bucket.geos
        : bucket.geos.map((g) => (g.index ? g.toNonIndexed() : g));

      const merged = mergeGeometries(normGeos, false);
      normGeos.forEach((g) => g.dispose());
      bucket.geos.forEach((g) => g.dispose());
      if (!merged) continue;

      for (const oldMesh of bucket.meshes) {
        oldMesh.parent?.remove(oldMesh);
        oldMesh.geometry.dispose();
      }
      const mergedMesh = new THREE.Mesh(merged, bucket.mat);
      mergedMesh.castShadow = bucket.castShadow;
      mergedMesh.receiveShadow = bucket.receiveShadow;
      mergedMesh.matrixAutoUpdate = false;
      mergedMesh.updateMatrix();
      this.scene.add(mergedMesh);
    }

    // Freeze static transforms ONLY on static arena meshes (keep officials, crowd, net & markers dynamic!)
    this.scene.traverse((obj) => {
      if (obj === this.scene || hasNoMergeAncestor(obj)) return;
      if ((obj as THREE.Light).isLight) return;
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
    });
  }

  private buildLighting(): void {
    // Soft neutral indoor broadcast bounce (even skylight + cool matte floor bounce keeps shadows gently diffused)
    const hemi = new THREE.HemisphereLight('#edf2f7', '#263846', 1.48);
    this.scene.add(hemi);

    // Primary high-overhead stadium key light: tightly focused over the active court for crisp soft shadows at low GPU cost
    const keyLight = new THREE.DirectionalLight('#fffef9', 1.04);
    keyLight.position.set(1.8, 18.5, 2.0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.radius = 4.2;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 28;
    keyLight.shadow.camera.left = -6.5;
    keyLight.shadow.camera.right = 6.5;
    keyLight.shadow.camera.top = 8.5;
    keyLight.shadow.camera.bottom = -8.5;
    keyLight.shadow.bias = -0.00024;
    keyLight.shadow.normalBias = 0.02;
    this.keyLight = keyLight;
    this.scene.add(keyLight);

    // Cross-overhead fill light for uniform court illumination and balanced character separation
    const fillLight = new THREE.DirectionalLight('#eef4fc', 0.86);
    fillLight.position.set(-5.5, 14.0, -6.5);
    this.scene.add(fillLight);

    // Camera-side soft front fill so near player back/jersey details, faces & rackets read crisply
    const frontFill = new THREE.DirectionalLight('#f8faff', 0.64);
    frontFill.position.set(0, 10.8, 13.5);
    this.scene.add(frontFill);

    // Subdued upper-bowl audience fill (~60% dimmer than court so spectators recede softly into the arena)
    const bowlFill = new THREE.DirectionalLight('#8b96a8', 0.15);
    bowlFill.position.set(0, 11.5, -13.5);
    this.scene.add(bowlFill);

    // Restrained center overhead lift focused softly on the court
    const overheadFill = new THREE.PointLight('#ffffff', 6.4, 28, 1.42);
    overheadFill.position.set(0, 9.6, 0);
    this.scene.add(overheadFill);

    // Ultra-subtle high-rafter overhead fixture haze
    const beamCanvas = document.createElement('canvas');
    beamCanvas.width = 64;
    beamCanvas.height = 128;
    const bCtx = beamCanvas.getContext('2d')!;
    const grad = bCtx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0.0, 'rgba(248, 250, 252, 0.08)');
    grad.addColorStop(0.45, 'rgba(240, 245, 252, 0.025)');
    grad.addColorStop(1.0, 'rgba(240, 245, 252, 0.0)');
    bCtx.fillStyle = grad;
    bCtx.fillRect(0, 0, 64, 128);
    const beamTex = new THREE.CanvasTexture(beamCanvas);
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTex,
      transparent: true,
      opacity: 0.045,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamGeo = new THREE.ConeGeometry(2.3, 4.0, 24, 1, true);
    const beamOffsets: Array<[number, number]> = [
      [-4.8, -5.8],
      [4.8, -5.8],
      [-4.8, 0],
      [4.8, 0],
      [-4.8, 5.8],
      [4.8, 5.8],
    ];
    const beamGeos: THREE.BufferGeometry[] = [];
    for (const [bx, bz] of beamOffsets) {
      const g = beamGeo.clone();
      g.translate(bx, 6.1, bz);
      beamGeos.push(g);
    }
    beamGeo.dispose();
    const mergedBeams = mergeGeometries(beamGeos, false);
    beamGeos.forEach((g) => g.dispose());
    if (mergedBeams) {
      this.lightBeams.add(new THREE.Mesh(mergedBeams, beamMat));
    }
    this.lightBeams.userData.noMerge = true;
    this.scene.add(this.lightBeams);
  }

  private crowdAnimEnabled = true;

  public setGraphicsQuality(quality: GraphicsQuality): void {
    this.lightBeams.visible = quality !== 'low';
    this.keyLight.castShadow = quality !== 'low';
    this.crowdAnimEnabled = quality !== 'low';

    const shadowRes =
      quality === 'ultra' ? 1536 : quality === 'high' ? 1024 : 768;
    if (
      quality !== 'low' &&
      this.keyLight.shadow.mapSize.width !== shadowRes
    ) {
      this.keyLight.shadow.mapSize.set(shadowRes, shadowRes);
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }

    const aniso =
      quality === 'ultra' ? 16 : quality === 'high' ? 8 : quality === 'medium' ? 4 : 2;
    for (const tex of this.managedTextures) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
  }

  private buildArenaArchitecture(): void {
    // Natural warm oak/maple arena sports walkway flooring
    const woodTex = createHardwoodTexture();
    this.managedTextures.push(woodTex);
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.56,
      metalness: 0.02,
      envMapIntensity: 0.48,
    });
    const hallFloor = new THREE.Mesh(new THREE.PlaneGeometry(46, 56), woodMat);
    hallFloor.rotation.x = -Math.PI / 2;
    hallFloor.position.y = -0.014;
    hallFloor.receiveShadow = true;
    this.scene.add(hallFloor);

    // Architectural dark charcoal indoor stadium perimeter walls, acoustic cladding & ceiling deck
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#151820',
      roughness: 0.90,
      metalness: 0.04,
    });
    const acousticMat = new THREE.MeshStandardMaterial({
      color: '#1b1f28',
      roughness: 0.84,
      metalness: 0.06,
    });
    const panelBandMat = new THREE.MeshStandardMaterial({
      color: '#181c24',
      roughness: 0.86,
      metalness: 0.06,
    });
    const concourseMat = new THREE.MeshStandardMaterial({
      color: '#171a22',
      roughness: 0.88,
    });
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: '#12151c',
      roughness: 0.92,
      metalness: 0.08,
    });

    // Outer hall walls & architectural ceiling enclosure (eliminates empty black voids)
    const backWallGeo = new THREE.BoxGeometry(44, 15, 0.8);
    for (const z of [-21.2, 21.2]) {
      const w = new THREE.Mesh(backWallGeo, wallMat);
      w.position.set(0, 7.5, z);
      this.scene.add(w);

      // Horizontal architectural acoustic wall panel band
      const band = new THREE.Mesh(new THREE.BoxGeometry(42, 2.2, 0.18), panelBandMat);
      band.position.set(0, 7.6, z + (z < 0 ? 0.45 : -0.45));
      this.scene.add(band);
    }
    const sideWallGeo = new THREE.BoxGeometry(0.8, 15, 43);
    for (const x of [-19.2, 19.2]) {
      const w = new THREE.Mesh(sideWallGeo, wallMat);
      w.position.set(x, 7.5, 0);
      this.scene.add(w);

      const band = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.2, 41), panelBandMat);
      band.position.set(x + (x < 0 ? 0.45 : -0.45), 7.6, 0);
      this.scene.add(band);
    }

    // Ribbed indoor stadium acoustic roof deck above the trusses (clear of Tactical overhead camera)
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 13.4;
    this.scene.add(ceiling);

    // Upper concourse gallery ledge, glass safety balustrade & subdued perimeter ribbon
    this.ledRibbonTex = createRibbonTexture();
    const ribbonMat = new THREE.MeshBasicMaterial({ map: this.ledRibbonTex, color: '#8a92a0' });
    this.ledRibbonMat = ribbonMat;
    const glassBalMat = new THREE.MeshStandardMaterial({
      color: '#465264',
      transparent: true,
      opacity: 0.16,
      roughness: 0.24,
      metalness: 0.06,
    });
    const capRailMat = new THREE.MeshStandardMaterial({
      color: '#343c48',
      metalness: 0.5,
      roughness: 0.45,
    });

    for (const z of [-17.4, 17.4]) {
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(37, 0.56, 2.4), concourseMat);
      ledge.position.set(0, 4.35, z);
      this.scene.add(ledge);

      const frontZ = z + (z < 0 ? 1.22 : -1.22);
      const band = new THREE.Mesh(new THREE.PlaneGeometry(35, 0.46), ribbonMat);
      band.position.set(0, 4.36, frontZ);
      if (z > 0) band.rotation.y = Math.PI;
      this.scene.add(band);

      // Sleek glass & brushed-steel upper concourse balustrade
      const glass = new THREE.Mesh(new THREE.BoxGeometry(35, 0.58, 0.04), glassBalMat);
      glass.position.set(0, 4.92, z + (z < 0 ? 1.15 : -1.15));
      this.scene.add(glass);
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(35, 0.05, 0.07), capRailMat);
      topRail.position.set(0, 5.22, z + (z < 0 ? 1.15 : -1.15));
      this.scene.add(topRail);
    }

    // Side upper concourse ledges & glass balustrades
    for (const x of [-15.8, 15.8]) {
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.56, 34), concourseMat);
      ledge.position.set(x, 4.35, 0);
      this.scene.add(ledge);

      const innerX = x + (x < 0 ? 1.16 : -1.16);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.58, 33), glassBalMat);
      glass.position.set(innerX, 4.92, 0);
      this.scene.add(glass);
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 33), capRailMat);
      topRail.position.set(innerX, 5.22, 0);
      this.scene.add(topRail);
    }

    // Softly illuminated architectural vomitory concourse portals in upper arena wall
    const portalFrameMat = new THREE.MeshStandardMaterial({ color: '#141820', roughness: 0.80 });
    const portalWarmMat = new THREE.MeshBasicMaterial({ color: '#212936' });
    for (const px of [-11.5, 11.5]) {
      for (const pz of [-19.6, 19.6]) {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 0.45), portalFrameMat);
        frame.position.set(px, 5.85, pz);
        this.scene.add(frame);
        const opening = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.85), portalWarmMat);
        opening.position.set(px, 5.8, pz + (pz < 0 ? 0.24 : -0.24));
        if (pz > 0) opening.rotation.y = Math.PI;
        this.scene.add(opening);
      }
    }

    // Hanging championship arena banners along the far upper wall (desaturated matte fabric)
    const bannerXs = [-9.8, -4.8, 4.8, 9.8];
    this.tournament.bannerPalette.forEach((bn, idx) => {
      const mat = new THREE.MeshStandardMaterial({
        map: createBannerTexture(bn.title, bn.year, bn.bg, bn.acc),
        roughness: 0.86,
        side: THREE.DoubleSide,
      });
      this.bannerMats.push(mat);
      const bMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 2.75), mat);
      bMesh.position.set(bannerXs[idx] ?? 0, 7.1, 19.6);
      bMesh.rotation.y = Math.PI;
      this.scene.add(bMesh);
    });

    // Vertical architectural concrete/steel columns framing the stadium walls
    const ribGeo = new THREE.BoxGeometry(0.48, 11.6, 0.56);
    for (let x = -16; x <= 16; x += 4) {
      for (const z of [-20.5, 20.5]) {
        const rib = new THREE.Mesh(ribGeo, acousticMat);
        rib.position.set(x, 5.8, z);
        this.scene.add(rib);
      }
    }
    for (let z = -16; z <= 16; z += 4) {
      for (const x of [-18.5, 18.5]) {
        const rib = new THREE.Mesh(ribGeo, acousticMat);
        rib.position.set(x, 5.8, z);
        this.scene.add(rib);
      }
    }

    // Arena player entrance tunnel + tournament archway header & flanking panels
    const tunnelFrame = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 3.8, 0.65),
      new THREE.MeshStandardMaterial({ color: '#141b26', roughness: 0.68, metalness: 0.25 })
    );
    tunnelFrame.position.set(0, 1.9, 17.6);
    this.scene.add(tunnelFrame);

    this.tunnelGlowMat = new THREE.MeshBasicMaterial({ color: this.tournament.tunnelGlow });
    const tunnelGlow = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.85), this.tunnelGlowMat);
    tunnelGlow.position.set(0, 1.43, 17.26);
    tunnelGlow.rotation.y = Math.PI;
    this.scene.add(tunnelGlow);

    const entranceTex = createSponsorTexture({
      name: this.tournament.shortName,
      sub: `${this.tournament.tierBadge} • ${this.tournament.city}`,
      bg: '#101824',
      accent: this.tournament.primaryAccent,
      textColor: '#edf2f7',
      emblem: 'crest',
    });
    this.entranceSignMat = new THREE.MeshStandardMaterial({
      map: entranceTex,
      emissiveMap: entranceTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.16,
      roughness: 0.46,
    });
    const entranceHeader = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 0.74), this.entranceSignMat);
    entranceHeader.position.set(0, 3.42, 17.24);
    entranceHeader.rotation.y = Math.PI;
    this.scene.add(entranceHeader);

    for (const ex of [-3.6, 3.6]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 0.18), this.entranceSignMat);
      panel.position.set(ex, 0.6, 17.0);
      panel.rotation.y = Math.PI;
      this.scene.add(panel);
    }

    // Overhead structural steel roof trusses & catwalks (elevated cleanly above Tactical camera ray)
    const trussMat = new THREE.MeshStandardMaterial({
      color: '#2e333e',
      roughness: 0.54,
      metalness: 0.58,
    });
    const trussBeamGeo = new THREE.BoxGeometry(37, 0.30, 0.30);
    for (const z of [-12, -4.5, 4.5, 12]) {
      const beam = new THREE.Mesh(trussBeamGeo, trussMat);
      beam.position.set(0, 11.75, z);
      this.scene.add(beam);
      const upper = new THREE.Mesh(trussBeamGeo, trussMat);
      upper.position.set(0, 12.65, z);
      this.scene.add(upper);

      for (let x = -14; x <= 14; x += 3.5) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.13, 1.05, 0.13), trussMat);
        strut.position.set(x, 12.2, z);
        strut.rotation.z = (x % 7 === 0 ? 1 : -1) * 0.42;
        this.scene.add(strut);
      }
    }
    // Longitudinal catwalk girders
    const catwalkGeo = new THREE.BoxGeometry(0.32, 0.24, 34);
    for (const cx of [-7.5, 7.5]) {
      const cw = new THREE.Mesh(catwalkGeo, trussMat);
      cw.position.set(cx, 11.55, 0);
      this.scene.add(cw);
    }

    // Hanging overhead neutral-white high-bay stadium LED light banks (gentle HDR glow on fixtures only)
    const housingMat = new THREE.MeshStandardMaterial({
      color: '#20242d',
      roughness: 0.48,
      metalness: 0.62,
    });
    const panelMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.22, 1.24, 1.26),
      toneMapped: false,
    });
    for (const z of [-7.5, -2.5, 2.5, 7.5]) {
      for (const x of [-5.2, 5.2]) {
        const housing = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.20, 0.76), housingMat);
        housing.position.set(x, 11.2, z);
        this.scene.add(housing);

        const glow = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 0.62), panelMat);
        glow.position.set(x, 11.09, z);
        glow.rotation.x = Math.PI / 2;
        this.scene.add(glow);
      }
    }

    // Center hung stadium jumbotron visible in wide upper arena views
    const jumboBody = new THREE.Mesh(
      new THREE.BoxGeometry(4.0, 1.28, 4.0),
      new THREE.MeshStandardMaterial({ color: '#1a1d24', roughness: 0.46, metalness: 0.55 })
    );
    jumboBody.position.set(0, 11.05, 0);
    this.scene.add(jumboBody);

    this.jumboCanvas = document.createElement('canvas');
    this.jumboCanvas.width = 768;
    this.jumboCanvas.height = 192;
    drawJumbotronBoard(
      this.jumboCanvas,
      this.tournament.shortName,
      this.tournament.tierBadge,
      this.tournament.secondaryAccent,
      'PLAYER 1',
      'OPPONENT',
      0,
      0,
      0,
      0,
      'A',
      1,
      'LIVE'
    );
    this.jumboTex = new THREE.CanvasTexture(this.jumboCanvas);
    this.jumboTex.colorSpace = THREE.SRGBColorSpace;
    this.jumboTex.anisotropy = 4;
    this.jumboScreenMat = new THREE.MeshBasicMaterial({ map: this.jumboTex });
    for (const rotY of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.90), this.jumboScreenMat);
      scr.position.set(Math.sin(rotY) * 2.02, 11.05, Math.cos(rotY) * 2.02);
      scr.rotation.y = rotY;
      this.scene.add(scr);
    }

    // End-wall live stadium scoreboard fascia screens (visible directly in Follow, Broadcast & Mobile views!)
    const fasciaCaseMat = new THREE.MeshStandardMaterial({
      color: '#111722',
      roughness: 0.44,
      metalness: 0.62,
    });
    for (const sign of [-1, 1]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(5.85, 1.50, 0.14), fasciaCaseMat);
      frame.position.set(0, 5.42, sign * 16.08);
      this.scene.add(frame);

      const board = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 1.32), this.jumboScreenMat);
      board.position.set(0, 5.42, sign * 16.00);
      if (sign > 0) board.rotation.y = Math.PI;
      this.scene.add(board);
    }
  }

  private buildCourt(): void {
    const detailTex = createCourtAlbedoDetailTexture();
    const roughTex = createCourtRoughnessTexture();
    this.managedTextures.push(detailTex, roughTex);

    // Deep professional royal blue surrounding court floor covering the full perimeter cleanly out to the dark walls
    const visualSurroundHalfX = 7.20;
    const visualSurroundHalfZ = 11.80;
    this.surroundMat = new THREE.MeshStandardMaterial({
      color: this.tournament.surroundColor,
      map: detailTex,
      roughness: 0.86,
      roughnessMap: roughTex,
      bumpMap: roughTex,
      bumpScale: 0.0018,
      metalness: 0.0,
      envMapIntensity: 0.16,
    });
    const surround = new THREE.Mesh(
      new THREE.BoxGeometry(visualSurroundHalfX * 2, 0.014, visualSurroundHalfZ * 2),
      this.surroundMat
    );
    surround.position.y = -0.007;
    surround.receiveShadow = true;
    this.scene.add(surround);

    // Clean charcoal vulcanized perimeter edge trim against stadium bowl walls
    const matTrimMat = new THREE.MeshStandardMaterial({
      color: '#151820',
      roughness: 0.82,
      metalness: 0.04,
    });
    const trimW = 0.095;
    for (const side of [-1, 1]) {
      const sideTrim = new THREE.Mesh(
        new THREE.BoxGeometry(trimW, 0.015, visualSurroundHalfZ * 2 + trimW * 2),
        matTrimMat
      );
      sideTrim.position.set(side * (visualSurroundHalfX + trimW * 0.5), -0.0072, 0);
      sideTrim.receiveShadow = true;
      this.scene.add(sideTrim);

      const endTrim = new THREE.Mesh(
        new THREE.BoxGeometry(visualSurroundHalfX * 2, 0.015, trimW),
        matTrimMat
      );
      endTrim.position.set(0, -0.0072, side * (visualSurroundHalfZ + trimW * 0.5));
      endTrim.receiveShadow = true;
      this.scene.add(endTrim);
    }

    // Subtle ground ambient occlusion shadow border outside perimeter surround
    const matAoMat = new THREE.MeshBasicMaterial({
      color: '#0e1118',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const matAo = new THREE.Mesh(
      new THREE.PlaneGeometry(visualSurroundHalfX * 2 + 0.36, visualSurroundHalfZ * 2 + 0.36),
      matAoMat
    );
    matAo.rotation.x = -Math.PI / 2;
    matAo.position.y = -0.0125;
    this.scene.add(matAo);

    // Subtle dark hairline seam framing the green Taraflex court mat inside the royal blue surround
    const greenMatWidth = COURT.DOUBLES_WIDTH + 0.88;
    const greenMatLength = COURT.LENGTH + 1.24;
    const courtBorder = new THREE.Mesh(
      new THREE.PlaneGeometry(greenMatWidth + 0.04, greenMatLength + 0.04),
      new THREE.MeshStandardMaterial({ color: '#142c24', roughness: 0.88 })
    );
    courtBorder.rotation.x = -Math.PI / 2;
    courtBorder.position.y = 0.0005;
    courtBorder.receiveShadow = true;
    this.scene.add(courtBorder);

    // Natural medium muted matte emerald green PVC court surface (official dimensions preserved)
    this.courtMat = new THREE.MeshStandardMaterial({
      color: this.tournament.courtColor,
      map: detailTex,
      roughness: 0.86,
      roughnessMap: roughTex,
      bumpMap: roughTex,
      bumpScale: 0.0020,
      metalness: 0.0,
      envMapIntensity: 0.16,
    });
    const innerCourt = new THREE.Mesh(
      new THREE.PlaneGeometry(greenMatWidth, greenMatLength),
      this.courtMat
    );
    innerCourt.rotation.x = -Math.PI / 2;
    innerCourt.position.y = 0.0012;
    innerCourt.receiveShadow = true;
    this.scene.add(innerCourt);

    // Crisp 40mm matte white painted court lines (exact official BWF dimensions unchanged)
    const lineMat = new THREE.MeshStandardMaterial({
      color: '#edf2ef',
      roughness: 0.82,
      metalness: 0.0,
      envMapIntensity: 0.16,
    });

    const addLine = (cx: number, cz: number, w: number, l: number) => {
      const geo = new THREE.PlaneGeometry(w, l);
      const mesh = new THREE.Mesh(geo, lineMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(cx, 0.003, cz);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };

    const lw = COURT.LINE_WIDTH;
    const hwD = COURT.DOUBLES_HALF_WIDTH;
    const hwS = COURT.SINGLES_HALF_WIDTH;
    const hl = COURT.HALF_LENGTH;

    addLine(-hwD + lw * 0.5, 0, lw, COURT.LENGTH);
    addLine(hwD - lw * 0.5, 0, lw, COURT.LENGTH);
    addLine(-hwS + lw * 0.5, 0, lw, COURT.LENGTH);
    addLine(hwS - lw * 0.5, 0, lw, COURT.LENGTH);
    addLine(0, -hl + lw * 0.5, COURT.DOUBLES_WIDTH, lw);
    addLine(0, hl - lw * 0.5, COURT.DOUBLES_WIDTH, lw);
    addLine(0, -COURT.DOUBLES_LONG_SERVICE_Z, COURT.DOUBLES_WIDTH, lw);
    addLine(0, COURT.DOUBLES_LONG_SERVICE_Z, COURT.DOUBLES_WIDTH, lw);
    addLine(0, -COURT.SHORT_SERVICE_LINE, COURT.DOUBLES_WIDTH, lw);
    addLine(0, COURT.SHORT_SERVICE_LINE, COURT.DOUBLES_WIDTH, lw);

    const centerSegLen = COURT.HALF_LENGTH - COURT.SHORT_SERVICE_LINE;
    const centerSegMid = COURT.SHORT_SERVICE_LINE + centerSegLen * 0.5;
    addLine(0, -centerSegMid, lw, centerSegLen);
    addLine(0, centerSegMid, lw, centerSegLen);
  }

  private buildNet(): void {
    this.netGroup = new THREE.Group();
    this.netGroup.userData.noMerge = true;
    this.scene.add(this.netGroup);

    const postMat = new THREE.MeshStandardMaterial({
      color: '#343c48',
      roughness: 0.40,
      metalness: 0.72,
    });
    this.hardwareAccentMat = new THREE.MeshStandardMaterial({
      color: this.tournament.hardwareColor,
      roughness: 0.42,
      metalness: 0.14,
    });
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#161920', roughness: 0.88 });
    const netBaseMat = new THREE.MeshStandardMaterial({
      color: '#171b22',
      roughness: 0.62,
      metalness: 0.12,
    });

    for (const x of [-COURT.DOUBLES_HALF_WIDTH, COURT.DOUBLES_HALF_WIDTH]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024, 0.03, COURT.NET_POST_HEIGHT, 16),
        postMat
      );
      post.position.set(x, COURT.NET_POST_HEIGHT * 0.5, 0);
      post.castShadow = true;
      this.netGroup.add(post);

      // Matte dark charcoal weighted net post base housing (restrained broadcast look)
      const baseMain = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.44), netBaseMat);
      baseMain.position.set(x + Math.sign(x) * 0.21, 0.06, 0);
      baseMain.castShadow = true;
      this.netGroup.add(baseMain);

      const baseSlope = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.10, 0.40), netBaseMat);
      baseSlope.position.set(x + Math.sign(x) * 0.14, 0.13, 0);
      baseSlope.rotation.z = -Math.sign(x) * 0.34;
      baseSlope.castShadow = true;
      this.netGroup.add(baseSlope);

      for (const wz of [-0.17, 0.17]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.04, 12), wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x + Math.sign(x) * 0.38, 0.038, wz);
        this.netGroup.add(wheel);
      }
    }

    const segsX = 48;
    const segsY = 8;
    const netHeight = COURT.NET_CENTER_HEIGHT - COURT.NET_BOTTOM_HEIGHT;

    const meshGeo = new THREE.PlaneGeometry(COURT.DOUBLES_WIDTH, netHeight, segsX, segsY);
    const posAttr = meshGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const localY = posAttr.getY(i);
      const normY = (localY + netHeight * 0.5) / netHeight;
      const topAtX = netHeightAtX(x);
      posAttr.setY(i, COURT.NET_BOTTOM_HEIGHT + normY * (topAtX - COURT.NET_BOTTOM_HEIGHT));
    }
    meshGeo.computeVertexNormals();

    const netTex = createNetMeshTexture();
    this.managedTextures.push(netTex);
    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      transparent: true,
      alphaTest: 0.08,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
    this.netBodyMesh = new THREE.Mesh(meshGeo, netMat);
    this.netBodyMesh.castShadow = true;
    this.netGroup.add(this.netBodyMesh);

    const tapeGeo = new THREE.PlaneGeometry(COURT.DOUBLES_WIDTH, COURT.NET_TAPE_HEIGHT, segsX, 1);
    const tAttr = tapeGeo.attributes.position;
    for (let i = 0; i < tAttr.count; i++) {
      const x = tAttr.getX(i);
      const localY = tAttr.getY(i);
      tAttr.setY(i, netHeightAtX(x) - COURT.NET_TAPE_HEIGHT * 0.5 + localY);
    }
    tapeGeo.computeVertexNormals();

    const tapeBump = createNetTapeBumpTexture();
    const tapeColorTex = createNetTapeColorTexture(
      this.tournament.netSponsor,
      this.tournament.primaryAccent
    );
    this.managedTextures.push(tapeColorTex);
    this.netTapeMesh = new THREE.Mesh(
      tapeGeo,
      new THREE.MeshStandardMaterial({
        map: tapeColorTex,
        roughness: 0.74,
        metalness: 0.0,
        bumpMap: tapeBump,
        bumpScale: 0.004,
        side: THREE.DoubleSide,
      })
    );
    this.netTapeMesh.castShadow = true;
    this.netGroup.add(this.netTapeMesh);

    // Dark canvas side-bindings & taut steel top tension wire
    const sideBindMat = new THREE.MeshStandardMaterial({ color: '#141a24', roughness: 0.82 });
    for (const sx of [-COURT.DOUBLES_HALF_WIDTH + 0.02, COURT.DOUBLES_HALF_WIDTH - 0.02]) {
      const bind = new THREE.Mesh(new THREE.BoxGeometry(0.04, netHeight + 0.02, 0.012), sideBindMat);
      bind.position.set(sx, COURT.NET_BOTTOM_HEIGHT + netHeight * 0.5, 0);
      this.netGroup.add(bind);
    }
  }

  private buildSponsorMaterials(brands: SponsorBrand[]): THREE.MeshStandardMaterial[] {
    return brands.map((spec) => {
      const tex = createSponsorTexture(spec);
      this.managedTextures.push(tex);
      return new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color('#ffffff'),
        emissiveIntensity: 0.04,
        roughness: 0.62,
        metalness: 0.04,
        envMapIntensity: 0.32,
      });
    });
  }

  private buildCourtEquipment(): void {
    // Coordinated Slanted Trapezoidal Tournament A-Frame Advertising Boards (framed cleanly inside sculpted hoarding bezel)
    const panelGeo = new THREE.PlaneGeometry(3.26, 0.46);
    const boardBackingGeo = new THREE.BoxGeometry(3.40, 0.62, 0.045);
    const wedgeBaseGeo = new THREE.BoxGeometry(3.40, 0.06, 0.34);
    const rearStrutGeo = new THREE.BoxGeometry(0.05, 0.56, 0.05);
    const boardHousingMat = new THREE.MeshStandardMaterial({
      color: '#1b1e25',
      roughness: 0.72,
      metalness: 0.25,
    });
    const boardTrimMat = new THREE.MeshStandardMaterial({
      color: '#2d323c',
      roughness: 0.52,
      metalness: 0.45,
    });
    this.sponsorMats = this.buildSponsorMaterials(this.tournament.sponsors);

    const boardAoMat = new THREE.MeshBasicMaterial({
      color: '#1a0a10',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const boardAoGeo = new THREE.PlaneGeometry(3.52, 0.56);

    const spawnLedBoard = (x: number, z: number, rotY: number, baseOffset: number) => {
      const grp = new THREE.Group();
      grp.position.set(x, 0, z);
      grp.rotation.y = rotY;

      const hwGroup = new THREE.Group();
      hwGroup.userData.noMerge = true;
      grp.add(hwGroup);
      this.hoardingHardwareFallbacks.push(hwGroup);
      this.hoardingPlacements.push({ x, z, rotY, width: 3.40, height: 0.78 });

      const baseFoot = new THREE.Mesh(wedgeBaseGeo, boardHousingMat);
      baseFoot.position.set(0, 0.03, -0.04);
      baseFoot.receiveShadow = true;
      hwGroup.add(baseFoot);

      const backing = new THREE.Mesh(boardBackingGeo, boardTrimMat);
      backing.position.set(0, 0.49, 0.085);
      backing.rotation.x = -0.216;
      backing.receiveShadow = true;
      backing.userData.noMerge = true;
      hwGroup.add(backing);

      // Slanted A-board banner positioned 5mm proud of hoarding.glb's +0.109 front plane (zero Z-fighting!)
      const slantPivot = new THREE.Group();
      slantPivot.position.set(0, 0.493, 0.114);
      slantPivot.rotation.x = -0.216;

      const mat = this.sponsorMats[baseOffset % this.sponsorMats.length];
      const face = new THREE.Mesh(panelGeo, mat);
      face.position.set(0, 0, 0.002);
      face.receiveShadow = true;
      face.userData.noMerge = true;
      slantPivot.add(face);

      // Clean rear printed finish strictly outside the sculpted hoarding rear bevel
      const backFace = new THREE.Mesh(panelGeo, mat);
      backFace.position.set(0, 0, -0.232);
      backFace.rotation.y = Math.PI;
      backFace.userData.noMerge = true;
      slantPivot.add(backFace);

      grp.add(slantPivot);

      // Dual diagonal A-frame rear support struts (fallback before GLB swap)
      for (const sx of [-1.25, 1.25]) {
        const strut = new THREE.Mesh(rearStrutGeo, boardHousingMat);
        strut.position.set(sx, 0.30, -0.14);
        strut.rotation.x = 0.36;
        hwGroup.add(strut);
      }

      this.scene.add(grp);
      this.ledBoardMeshes.push({ mesh: face, baseOffset });
      this.ledBoardMeshes.push({ mesh: backFace, baseOffset });

      const ao = new THREE.Mesh(boardAoGeo, boardAoMat);
      ao.rotation.x = -Math.PI / 2;
      ao.rotation.z = rotY;
      ao.position.set(x, 0.002, z);
      this.scene.add(ao);
    };

    // Sideline perimeter slanted A-boards
    const sideZs = [-6.3, -2.1, 2.1, 6.3];
    sideZs.forEach((z, idx) => {
      for (const [sideIdx, x] of [-5.88, 5.88].entries()) {
        const baseOffset = idx + sideIdx * 2;
        spawnLedBoard(x, z, x < 0 ? Math.PI / 2 : -Math.PI / 2, baseOffset);
      }
    });

    // Baseline perimeter slanted A-boards (prioritize cohesive Yellow / White tournament pairing)
    const endXs = [-3.55, 0, 3.55];
    endXs.forEach((x, idx) => {
      for (const [endIdx, z] of [-9.65, 9.65].entries()) {
        const baseOffset = (idx + endIdx * 2) % 5; // rotates across Yellow/White/Coral without dark center slabs
        spawnLedBoard(x, z, z > 0 ? Math.PI : 0, baseOffset);
      }
    });

    // Velvet Crimson / Burgundy Perimeter Tournament Backdrop Wall (frames floor behind line judges!)
    const backdropTex = createBackdropWallTexture(
      this.tournament.name,
      this.tournament.tierBadge,
      this.tournament.city,
      this.tournament.backdropColor
    );
    this.managedTextures.push(backdropTex);
    this.backdropWallMat = new THREE.MeshStandardMaterial({
      map: backdropTex,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.10,
    });
    for (const sign of [-1, 1]) {
      const endWall = new THREE.Mesh(new THREE.BoxGeometry(20.2, 1.48, 0.16), this.backdropWallMat);
      endWall.position.set(0, 0.74, sign * 11.78);
      endWall.receiveShadow = true;
      this.scene.add(endWall);
    }
    const sideWallWrapMat = new THREE.MeshStandardMaterial({
      color: this.tournament.backdropColor,
      roughness: 0.92,
      metalness: 0.02,
      envMapIntensity: 0.10,
    });
    for (const sign of [-1, 1]) {
      const sideApron = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.86, 23.4), sideWallWrapMat);
      sideApron.position.set(sign * 7.16, 0.43, 0);
      sideApron.receiveShadow = true;
      this.scene.add(sideApron);
    }

    // Subtle matte white court-apron corner & baseline logos
    const endDecals = [
      { x: -1.95, z: 7.01, rotY: Math.PI, w: 2.35, h: 0.44, isTour: true },
      { x: 2.05, z: 7.01, rotY: Math.PI, w: 2.10, h: 0.44, isTour: false },
      { x: -2.05, z: -7.01, rotY: 0, w: 2.10, h: 0.44, isTour: false },
      { x: 1.95, z: -7.01, rotY: 0, w: 2.35, h: 0.44, isTour: true },
    ];
    for (const d of endDecals) {
      const text = d.isTour ? this.tournament.shortName : this.tournament.netSponsor;
      const sub = d.isTour ? this.tournament.tierBadge : '';
      const decalMat = new THREE.MeshStandardMaterial({
        map: createFloorDecalTexture(text, sub, true),
        transparent: true,
        opacity: 0.26,
        roughness: 0.84,
        metalness: 0.0,
        depthWrite: false,
      });
      if (d.isTour) {
        this.floorEndDecalMats.push(decalMat);
      } else {
        this.floorSideDecalMats.push(decalMat);
      }
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), decalMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = d.rotY;
      mesh.position.set(d.x, 0.0028, d.z);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    const sideDecals = [
      { idx: 0, x: -4.25, z: 4.5, rotY: Math.PI / 2 },
      { idx: 1, x: 4.25, z: 4.5, rotY: -Math.PI / 2 },
      { idx: 3, x: -4.25, z: -4.5, rotY: Math.PI / 2 },
      { idx: 4, x: 4.25, z: -4.5, rotY: -Math.PI / 2 },
    ];
    for (const d of sideDecals) {
      const sp = this.tournament.sponsors[d.idx % this.tournament.sponsors.length];
      const decalMat = new THREE.MeshStandardMaterial({
        map: createFloorDecalTexture(sp.name, '', true),
        transparent: true,
        opacity: 0.24,
        roughness: 0.86,
        metalness: 0.0,
        depthWrite: false,
      });
      this.floorSideDecalMats.push(decalMat);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 0.46), decalMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = d.rotY;
      mesh.position.set(d.x, 0.0025, d.z);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Umpire High Chair in warm tournament orange pedestal shroud + branded apron + official in blue polo
    const frameMat = new THREE.MeshStandardMaterial({ color: '#2b323d', metalness: 0.65, roughness: 0.36 });
    const seatMat = new THREE.MeshStandardMaterial({ color: '#1b2434', roughness: 0.52 });
    const chairGroup = new THREE.Group();
    for (const lx of [-0.26, 0.26]) {
      for (const lz of [-0.26, 0.26]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.85, 8), frameMat);
        leg.position.set(lx, 0.92, lz);
        chairGroup.add(leg);
      }
    }
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.54), seatMat);
    seat.position.set(0, 1.85, 0);
    chairGroup.add(seat);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.52, 0.54), seatMat);
    backrest.position.set(-0.25, 2.11, 0);
    chairGroup.add(backrest);
    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.32), seatMat);
    headrest.position.set(-0.24, 2.41, 0);
    chairGroup.add(headrest);
    // Padded stadium armrests & cantilevered scoring console + official match tablet + gooseneck mic
    for (const az of [-0.28, 0.28]) {
      const armPost = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.24, 0.035), frameMat);
      armPost.position.set(0.06, 1.98, az);
      chairGroup.add(armPost);
      const armPad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.065), seatMat);
      armPad.position.set(-0.02, 2.10, az);
      chairGroup.add(armPad);
    }
    const desk = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.036, 0.50), frameMat);
    desk.position.set(0.34, 2.14, 0);
    chairGroup.add(desk);
    const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.016, 0.28), seatMat);
    tablet.position.set(0.34, 2.17, 0.02);
    tablet.rotation.z = -0.18;
    chairGroup.add(tablet);
    const tabletGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.16),
      new THREE.MeshBasicMaterial({ color: '#3b82f6' })
    );
    tabletGlow.rotation.x = -Math.PI / 2;
    tabletGlow.rotation.z = -Math.PI / 2;
    tabletGlow.rotation.y = 0.18;
    tabletGlow.position.set(0.342, 2.182, 0.02);
    chairGroup.add(tabletGlow);
    const micStem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.008, 0.26, 6), frameMat);
    micStem.position.set(0.32, 2.27, -0.18);
    micStem.rotation.z = 0.36;
    chairGroup.add(micStem);
    const micTip = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), frameMat);
    micTip.position.set(0.27, 2.39, -0.16);
    chairGroup.add(micTip);

    // Tapered deep navy umpire chair pedestal shroud + white 4-rung side ladder + branded side apron
    const pedestalBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.46, 1.66, 4),
      this.hardwareAccentMat
    );
    pedestalBase.rotation.y = Math.PI / 4;
    pedestalBase.position.set(0, 0.83, 0);
    chairGroup.add(pedestalBase);

    const ladderMat = new THREE.MeshStandardMaterial({ color: '#e5eaef', roughness: 0.50, metalness: 0.12 });
    for (const lx of [-0.14, 0.14]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.032, 1.68, 0.032), ladderMat);
      rail.position.set(lx, 0.85, 0.31);
      rail.rotation.x = 0.07;
      chairGroup.add(rail);
    }
    for (let r = 0; r < 4; r++) {
      const ry = 0.32 + r * 0.38;
      const rung = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.028, 0.036), ladderMat);
      rung.position.set(0, ry, 0.33 - r * 0.024);
      chairGroup.add(rung);
    }

    const apronTex = createSponsorTexture({
      name: this.tournament.presentedBy,
      sub: 'UMPIRE',
      bg: this.tournament.hardwareColor,
      accent: '#cbd5e1',
      cornerAccent: '#475569',
      textColor: '#ffffff',
      emblem: 'crest',
      cardTheme: 'dark',
    });
    this.umpireApronMat = new THREE.MeshStandardMaterial({ map: apronTex, roughness: 0.62 });
    const apronSide = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.68, 0.56), this.umpireApronMat);
    apronSide.position.set(0.28, 1.38, 0);
    chairGroup.add(apronSide);
    const apronFront = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.68, 0.04), this.umpireApronMat);
    apronFront.position.set(0, 1.38, -0.28);
    chairGroup.add(apronFront);

    // Seated 3D Articulated Umpire in crisp tournament navy blazer & slacks + footrest crossbar
    const footrest = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.035, 0.48), frameMat);
    footrest.position.set(0.32, 1.43, 0);
    chairGroup.add(footrest);

    const umpireSpec: OfficialVisualSpec = {
      topColor: '#1d3b72',
      collarColor: '#f1f5f9',
      pantsColor: '#161b24',
      skinColor: '#e0a984',
      hairColor: '#241b17',
      pose: 'seated_umpire',
      withClipboard: true,
      withHeadset: true,
    };
    const umpireRig = buildArticulatedOfficial(umpireSpec);
    umpireRig.root.position.set(0, 1.89, 0);
    chairGroup.add(umpireRig.root);
    this.officials.setUmpire(umpireRig);
    this.officialUpgradeTargets.push({ rig: umpireRig, spec: umpireSpec });

    chairGroup.position.set(-4.35, 0, 0);
    this.scene.add(chairGroup);

    // Helper for folding tournament official/coach chairs + articulated seated officials & judges
    const makeJudgeChair = (
      x: number,
      z: number,
      rotY: number,
      officialSpec?: {
        skin: string;
        shirt: string;
        collar?: string;
        hair?: string;
        capCol?: string;
        role?: 'baseline' | 'sideline' | 'service' | 'coach' | 'tech';
      }
    ) => {
      const c = new THREE.Group();
      const chairFallbackGrp = new THREE.Group();
      chairFallbackGrp.userData.noMerge = true;
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.055, 0.44), seatMat);
      s.position.y = 0.46;
      chairFallbackGrp.add(s);
      const bk = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.40, 0.44), seatMat);
      bk.position.set(0.19, 0.67, 0);
      chairFallbackGrp.add(bk);
      for (const lx of [-0.18, 0.18]) {
        for (const lz of [-0.18, 0.18]) {
          const l = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.46, 8), frameMat);
          l.position.set(lx, 0.23, lz);
          chairFallbackGrp.add(l);
        }
      }
      c.add(chairFallbackGrp);
      this.chairFallbacks.push(chairFallbackGrp);
      this.chairPlacements.push({ x, y: 0, z, rotY, scale: 1.08 });

      if (officialSpec) {
        const rigSpec: OfficialVisualSpec = {
          topColor: officialSpec.shirt,
          collarColor: officialSpec.collar ?? '#f8fafc',
          pantsColor: '#161b24',
          skinColor: officialSpec.skin,
          hairColor: officialSpec.hair,
          capColor: officialSpec.capCol,
          pose: 'seated_chair',
          withClipboard: officialSpec.role === 'service',
        };
        const rig = buildArticulatedOfficial(rigSpec);
        rig.root.position.set(0, 0.48, 0);
        rig.root.rotation.y = Math.PI; // faces -X in chair coords!
        c.add(rig.root);
        this.officialUpgradeTargets.push({ rig, spec: rigSpec });

        // Actual world forward yaw of official (rotation Math.PI + rotY points -X locally -> rotY + Math.PI)
        const worldYaw = rotY + Math.PI;
        if (officialSpec.role === 'baseline' || officialSpec.role === 'sideline') {
          this.officials.addLineJudge(
            rig,
            new THREE.Vector3(x, 0, z),
            worldYaw,
            officialSpec.role,
            officialSpec.role === 'baseline' ? Math.sign(z) : Math.sign(x)
          );
        } else if (officialSpec.role === 'service') {
          this.officials.addCrewAgent(rig, new THREE.Vector3(x, 0, z), worldYaw, 'service_judge');
        } else if (officialSpec.role === 'tech') {
          this.officials.addCrewAgent(rig, new THREE.Vector3(x, 0, z), worldYaw, 'tech_official');
        } else {
          this.officials.addCrewAgent(rig, new THREE.Vector3(x, 0, z), worldYaw, 'coach');
        }
      }
      c.position.set(x, 0, z);
      c.rotation.y = rotY;
      this.scene.add(c);
    };

    // Service judge + service podium wrap + 4 corner sideline judges (rotY=0 at +X faces -X, rotY=PI at -X faces +X)
    makeJudgeChair(4.35, 0, 0, {
      skin: '#e2b18d',
      shirt: '#1f57a8',
      capCol: '#cbd5e1',
      role: 'service',
    });
    const svcDesk = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.72, 0.74), this.hardwareAccentMat);
    svcDesk.position.set(4.12, 0.36, 0);
    this.scene.add(svcDesk);

    makeJudgeChair(4.75, 6.7, 0, {
      skin: '#c68b59',
      shirt: '#1f57a8',
      capCol: '#cbd5e1',
      role: 'sideline',
    });
    makeJudgeChair(-4.75, 6.7, Math.PI, {
      skin: '#e0a984',
      shirt: '#1f57a8',
      capCol: '#cbd5e1',
      role: 'sideline',
    });
    makeJudgeChair(4.75, -6.7, 0, {
      skin: '#8d5524',
      shirt: '#1f57a8',
      capCol: '#cbd5e1',
      role: 'sideline',
    });
    makeJudgeChair(-4.75, -6.7, Math.PI, {
      skin: '#d49a73',
      shirt: '#1f57a8',
      capCol: '#cbd5e1',
      role: 'sideline',
    });

    // All 6 baseline line judges correctly facing the COURT (+PI/2 at -Z -> faces +Z; -PI/2 at +Z -> faces -Z)
    const farSkins = ['#dbb08f', '#9e6945', '#e5bc9c'];
    const nearSkins = ['#c68b59', '#7d4d30', '#dfb18d'];
    [-2.2, 0, 2.2].forEach((lx, idx) => {
      makeJudgeChair(lx, -10.58, Math.PI / 2, {
        skin: farSkins[idx],
        shirt: '#1f57a8',
        capCol: '#d4dce6',
        role: 'baseline',
      });
      makeJudgeChair(lx, 10.58, -Math.PI / 2, {
        skin: nearSkins[idx],
        shirt: '#1f57a8',
        capCol: '#d4dce6',
        role: 'baseline',
      });
    });

    // Coach changeover benches + seated head coaches at court corners
    makeJudgeChair(4.85, 8.2, 0, {
      skin: '#e0a984',
      shirt: '#1e2430',
      collar: '#d95353',
      hair: '#221c19',
      role: 'coach',
    });
    makeJudgeChair(4.85, 8.9, 0);
    makeJudgeChair(-4.85, -8.2, Math.PI, {
      skin: '#c89268',
      shirt: '#1d324d',
      collar: '#4388e8',
      hair: '#4a4d54',
      role: 'coach',
    });
    makeJudgeChair(-4.85, -8.9, Math.PI);

    // Tournament Technical Official Workstation Desk (between service judge and sideline corridor)
    const techDesk = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.72, 1.05), frameMat);
    techDesk.position.set(4.92, 0.36, -2.85);
    this.scene.add(techDesk);
    const techApron = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.68, 1.02), this.hardwareAccentMat);
    techApron.position.set(4.66, 0.34, -2.85);
    this.scene.add(techApron);
    const laptopFallback = new THREE.Group();
    laptopFallback.userData.noMerge = true;
    const laptopBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.32), frameMat);
    laptopBase.position.set(4.84, 0.73, -2.85);
    laptopFallback.add(laptopBase);
    const laptopScreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.21, 0.32),
      new THREE.MeshBasicMaterial({ color: '#475569' })
    );
    laptopScreen.position.set(4.73, 0.83, -2.85);
    laptopScreen.rotation.z = 0.16;
    laptopFallback.add(laptopScreen);
    this.scene.add(laptopFallback);
    this.propFallbacks.push(laptopFallback);
    makeJudgeChair(5.32, -2.85, 0, {
      skin: '#cfa17c',
      shirt: '#26303d',
      collar: '#f2c51d',
      hair: '#1f1a18',
      role: 'tech',
    });

    // Two Courtside Press Photographers kneeling on press stools with telephoto DSLR lenses
    const pressPositions: Array<[number, number, number, string]> = [
      [5.05, 7.25, -Math.PI * 0.76, '#dcb08c'],
      [-5.02, -8.35, Math.PI * 0.22, '#b9825a'],
    ];
    for (const [px, pz, pYaw, pSkin] of pressPositions) {
      const photoSpec: OfficialVisualSpec = {
        topColor: '#1e2430',
        collarColor: '#e2e8f0',
        pantsColor: '#181c22',
        skinColor: pSkin,
        hairColor: '#251e1b',
        pose: 'kneeling_photo',
        withCamera: true,
      };
      const photoRig = buildArticulatedOfficial(photoSpec);
      photoRig.root.position.set(px, 0, pz);
      photoRig.root.rotation.y = pYaw;
      this.scene.add(photoRig.root);
      this.officials.addCrewAgent(photoRig, new THREE.Vector3(px, 0, pz), pYaw, 'photographer');
      this.officialUpgradeTargets.push({ rig: photoRig, spec: photoSpec });
    }

    // Shuttlecock dispenser tree stand + spare shuttle tubes next to service judge
    const standPole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.95, 8), frameMat);
    standPole.position.set(4.35, 0.475, 0.62);
    this.scene.add(standPole);
    const standBase = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.04, 12), frameMat);
    standBase.position.set(4.35, 0.02, 0.62);
    this.scene.add(standBase);
    const tubeMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.38 });
    const tubeCapMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4 });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.42, 12), tubeMat);
    tube.position.set(4.35, 1.05, 0.62);
    this.scene.add(tube);
    for (const tz of [0.54, 0.70]) {
      const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.38, 10), tubeMat);
      spare.position.set(4.52, 0.19, tz);
      this.scene.add(spare);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.03, 10), tubeCapMat);
      cap.position.set(4.52, 0.39, tz);
      this.scene.add(cap);
    }

    // Freestanding digital courtside broadcast scoreboards at both ends (visible in Broadcast & Behind views like IMAGE 1)
    for (const [sx, sz, sRot] of [
      [-4.45, 7.65, Math.PI - 0.38],
      [4.45, -7.65, -0.38],
    ]) {
      const sbStand = new THREE.Group();
      const sbLeg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.14), frameMat);
      sbLeg.position.y = 0.28;
      sbStand.add(sbLeg);
      const sbFoot = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.05, 0.36), frameMat);
      sbFoot.position.y = 0.025;
      sbStand.add(sbFoot);
      const sbCase = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.84, 0.10), frameMat);
      sbCase.position.y = 0.94;
      sbStand.add(sbCase);
      const sbFace = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.72), this.jumboScreenMat);
      sbFace.position.set(0, 0.94, 0.055);
      sbStand.add(sbFace);
      sbStand.position.set(sx, 0, sz);
      sbStand.rotation.y = sRot;
      this.scene.add(sbStand);
    }

    // Broadcast TV Cameras on tripods at baseline corners with subtle red ON-AIR tally LED & matte box hood
    const camBodyMat = new THREE.MeshStandardMaterial({ color: '#18181b', roughness: 0.45, metalness: 0.5 });
    const lensMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.15, metalness: 0.85 });
    const tallyMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 0.22, 0.22), toneMapped: false });
    for (const [cx, cz, ry] of [[4.85, 8.65, -2.55], [-4.85, 8.65, 2.55]]) {
      const tvCam = new THREE.Group();
      for (const a of [0, 2.09, 4.18]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.45, 6), frameMat);
        leg.position.set(Math.cos(a) * 0.24, 0.68, Math.sin(a) * 0.24);
        leg.rotation.z = Math.cos(a) * 0.3;
        leg.rotation.x = -Math.sin(a) * 0.3;
        tvCam.add(leg);
      }
      const spreader = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.025, 6), frameMat);
      spreader.position.set(0, 0.36, 0);
      tvCam.add(spreader);
      const fluidHead = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.10, 10), camBodyMat);
      fluidHead.position.set(0, 1.31, 0);
      tvCam.add(fluidHead);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.46), camBodyMat);
      body.position.set(0, 1.45, 0);
      tvCam.add(body);
      const topHandle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.28), frameMat);
      topHandle.position.set(0, 1.59, 0.02);
      tvCam.add(topHandle);
      const viewfinder = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.085, 0.16), camBodyMat);
      viewfinder.position.set(0, 1.58, -0.20);
      tvCam.add(viewfinder);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.065, 0.26, 12), lensMat);
      lens.rotation.x = Math.PI / 2;
      lens.position.set(0, 1.45, 0.34);
      tvCam.add(lens);
      const matteBox = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.16, 0.08), camBodyMat);
      matteBox.position.set(0, 1.45, 0.48);
      tvCam.add(matteBox);
      const tally = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), tallyMat);
      tally.position.set(0, 1.61, 0.18);
      tvCam.add(tally);
      tvCam.position.set(cx, 0, cz);
      tvCam.rotation.y = ry;
      this.scene.add(tvCam);

      // Broadcast TV Camera Operator standing behind tripod with comms headset
      const opX = cx + Math.sign(cx) * 0.25;
      const opZ = cz + 0.42;
      const opYaw = ry - Math.PI / 2;
      const opSpec: OfficialVisualSpec = {
        topColor: '#1a1e26',
        collarColor: '#374151',
        pantsColor: '#14171d',
        skinColor: cx > 0 ? '#dfb390' : '#c68b59',
        hairColor: '#1b1715',
        pose: 'standing_cam',
        withHeadset: true,
      };
      const opRig = buildArticulatedOfficial(opSpec);
      opRig.root.position.set(opX, 0, opZ);
      opRig.root.rotation.y = opYaw;
      this.scene.add(opRig.root);
      this.officials.addCrewAgent(opRig, new THREE.Vector3(opX, 0, opZ), opYaw, 'cam_op');
      this.officialUpgradeTargets.push({ rig: opRig, spec: opSpec });
    }

    // Player changeover equipment & towel caddies in restrained dark navy/charcoal finish
    const gearBoxMat = new THREE.MeshStandardMaterial({ color: '#1c2334', roughness: 0.66, metalness: 0.05 });
    const trimMat = new THREE.MeshStandardMaterial({ color: '#151922', roughness: 0.68 });
    const coolerMat = new THREE.MeshStandardMaterial({ color: '#141822', roughness: 0.66, metalness: 0.06 });
    const coolerLidMat = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.60 });
    const towelMat = new THREE.MeshStandardMaterial({ color: '#dce2e8', roughness: 0.94 });
    const bottleMat = new THREE.MeshStandardMaterial({ color: '#1d4ed8', roughness: 0.44, metalness: 0.06 });
    for (const [bx, bz] of [[-4.35, -3.0], [-4.35, 3.0]]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.78), gearBoxMat);
      box.position.set(bx, 0.21, bz);
      box.receiveShadow = true;
      this.scene.add(box);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.035, 0.80), trimMat);
      trim.position.set(bx, 0.425, bz);
      this.scene.add(trim);

      // Folded cotton court towel resting cleanly on top of gear box
      const towel = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.055, 0.34), towelMat);
      towel.position.set(bx - 0.04, 0.47, bz - 0.12);
      towel.rotation.y = 0.18;
      this.scene.add(towel);

      // Fallback cylinder bottle & cooler swapped cleanly once lightweight GLB props finish loading
      const propFallback = new THREE.Group();
      propFallback.userData.noMerge = true;
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.21, 10), bottleMat);
      bottle.position.set(bx + 0.12, 0.55, bz + 0.18);
      propFallback.add(bottle);

      const cooler = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.14, 0.42, 12), coolerMat);
      cooler.position.set(bx, 0.21, bz + Math.sign(bz) * 0.65);
      propFallback.add(cooler);

      const coolerLid = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.04, 12), coolerLidMat);
      coolerLid.position.set(bx, 0.43, bz + Math.sign(bz) * 0.65);
      propFallback.add(coolerLid);
      this.scene.add(propFallback);
      this.propFallbacks.push(propFallback);
      this.changeoverPlacements.push({ x: bx, z: bz, signZ: Math.sign(bz) });
    }
  }

  /**
   * Loads verified lightweight CC0 outside-court GLBs asynchronously without blocking startup or
   * introducing input stutter, swapping in realistic BWF officials, sculpted chairs, sponsor hoarding
   * frames, and changeover gear using merged/instanced draw calls while preserving exact colors.
   */
  private async hydrateOutsideCourtModels(): Promise<void> {
    try {
      const assets = await loadStadiumAssets();

      // 1. Replace placeholder folding chairs with 2-draw-call InstancedMesh sculpted seating
      const chairs = buildInstancedMeetingChairs(assets, this.chairPlacements);
      if (chairs) {
        for (const fb of this.chairFallbacks) {
          fb.parent?.remove(fb);
          fb.traverse((d) => {
            const m = d as THREE.Mesh;
            if (m.isMesh) m.geometry.dispose();
          });
        }
        this.chairFallbacks.length = 0;
        this.scene.add(chairs.frameInst, chairs.padInst);
      }

      // 2. Replace A-board box stands/backings with sculpted beveled hoarding frames (2 draw calls)
      const hoardingMeshes = buildMergedSponsorHoardingHardware(assets, this.hoardingPlacements);
      if (hoardingMeshes.length > 0) {
        for (const hw of this.hoardingHardwareFallbacks) {
          hw.parent?.remove(hw);
          hw.traverse((d) => {
            const m = d as THREE.Mesh;
            if (m.isMesh) m.geometry.dispose();
          });
        }
        this.hoardingHardwareFallbacks.length = 0;
        for (const m of hoardingMeshes) this.scene.add(m);
      }

      // 3. Replace workstation laptop & plain changeover cooler/bottle cylinders in 1 merged draw call
      const propsMesh = buildMergedCourtsidePropsMesh(
        assets,
        this.changeoverPlacements,
        this.techLaptopPos
      );
      if (propsMesh) {
        for (const fb of this.propFallbacks) {
          fb.parent?.remove(fb);
          fb.traverse((d) => {
            const m = d as THREE.Mesh;
            if (m.isMesh) m.geometry.dispose();
          });
        }
        this.propFallbacks.length = 0;
        this.scene.add(propsMesh);
      }

      // 4. Upgrade High Umpire, Service Judge, Line Judges, Tech Official, Coaches & Crew to Quaternius GLBs
      for (const entry of this.officialUpgradeTargets) {
        upgradeOfficialRigWithGLB(entry.rig, assets, entry.spec);
      }
    } catch {
      // Keep procedural geometric fallback cleanly if offline/blocked
    }
  }

  private buildStadiumSeating(): void {
    const concreteMat = new THREE.MeshStandardMaterial({ color: '#14171e', roughness: 0.92 });
    const stairMat = new THREE.MeshStandardMaterial({ color: '#171b23', roughness: 0.90 });
    const nosingMat = new THREE.MeshBasicMaterial({ color: '#323844' });
    const railMat = new THREE.MeshStandardMaterial({ color: '#353c48', metalness: 0.52, roughness: 0.48 });
    const frontGlassMat = new THREE.MeshStandardMaterial({
      color: '#525e70',
      transparent: true,
      opacity: 0.14,
      roughness: 0.24,
    });

    // Lower bowl concrete seating tiers on left, right, and far/near ends
    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
      const riseY = 0.6 + t * 0.72;
      const sideX = 7.8 + t * 1.1;
      for (const sign of [-1, 1]) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.72, 24), concreteMat);
        tier.position.set(sign * sideX, riseY * 0.5 + 0.15, 0);
        tier.receiveShadow = true;
        this.scene.add(tier);
      }
      const endZ = 12.6 + t * 1.1;
      for (const sign of [-1, 1]) {
        const tier = new THREE.Mesh(new THREE.BoxGeometry(20.5, 0.72, 1.12), concreteMat);
        tier.position.set(0, riseY * 0.5 + 0.15, sign * endZ);
        tier.receiveShadow = true;
        this.scene.add(tier);
      }
    }

    // Stepped architectural section stairways with subtle illuminated step nosings
    for (let t = 0; t < tiers; t++) {
      const stepY = 0.62 + t * 0.72;
      // Side bowl center aisle stairways (z = 0)
      for (const sign of [-1, 1]) {
        const sx = sign * (7.72 + t * 1.1);
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.08, 1.25), stairMat);
        step.position.set(sx, stepY - 0.04, 0);
        this.scene.add(step);
        const nose = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.025, 1.18), nosingMat);
        nose.position.set(sx - sign * 0.55, stepY + 0.01, 0);
        this.scene.add(nose);
      }
      // End bowl section stairways (x = -4.2, +4.2)
      for (const sign of [-1, 1]) {
        const sz = sign * (12.52 + t * 1.1);
        for (const ax of [-4.2, 4.2]) {
          const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 1.14), stairMat);
          step.position.set(ax, stepY - 0.04, sz);
          this.scene.add(step);
          const nose = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.025, 0.03), nosingMat);
          nose.position.set(ax, stepY + 0.01, sz - sign * 0.55);
          this.scene.add(nose);
        }
      }
    }

    // Upper bowl balcony concrete risers behind the concourse LED ribbon (eliminates dark empty upper space!)
    for (let ut = 0; ut < 2; ut++) {
      const uY = 4.92 + ut * 0.78;
      for (const sign of [-1, 1]) {
        const uEnd = new THREE.Mesh(new THREE.BoxGeometry(34, 0.78, 1.18), concreteMat);
        uEnd.position.set(0, uY, sign * (17.95 + ut * 1.15));
        this.scene.add(uEnd);
      }
      for (const sign of [-1, 1]) {
        const uSide = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.78, 32), concreteMat);
        uSide.position.set(sign * (16.25 + ut * 1.15), uY, 0);
        this.scene.add(uSide);
      }
    }

    // Perimeter glass-and-steel safety balustrades in front of first tier (sides & far end)
    for (const sign of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.05, 23), railMat);
      rail.position.set(sign * 7.22, 1.12, 0);
      this.scene.add(rail);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.66, 23), frontGlassMat);
      glass.position.set(sign * 7.22, 0.76, 0);
      this.scene.add(glass);
      for (let z = -10.5; z <= 10.5; z += 2.625) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.92, 6), railMat);
        post.position.set(sign * 7.22, 0.66, z);
        this.scene.add(post);
      }
    }
    for (const sign of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(19.5, 0.05, 0.055), railMat);
      rail.position.set(0, 1.12, sign * 12.02);
      this.scene.add(rail);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(19.5, 0.66, 0.03), frontGlassMat);
      glass.position.set(0, 0.76, sign * 12.02);
      this.scene.add(glass);
    }

    // Contoured arena stadium seats (separate seat pan + angled backrest in dark pro-arena fabric)
    const seatPanGeo = new THREE.BoxGeometry(0.45, 0.075, 0.39);
    const seatBackGeo = new THREE.BoxGeometry(0.45, 0.43, 0.075);
    const seatMat = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.05 });
    const seatPositions: Array<{
      x: number;
      y: number;
      z: number;
      rotY: number;
      color: THREE.Color;
      upper: boolean;
    }> = [];
    const seatColors = [
      new THREE.Color('#14171e'),
      new THREE.Color('#181c25'),
      new THREE.Color('#11141a'),
    ];

    // Lower bowl seats with natural section aisles
    for (let t = 0; t < tiers; t++) {
      const y = 0.62 + t * 0.72;
      for (const sign of [-1, 1]) {
        const x = sign * (7.72 + t * 1.1);
        for (let z = -10.2; z <= 10.2; z += 0.62) {
          if (Math.abs(z) < 0.85) continue; // center stairway aisle
          seatPositions.push({
            x,
            y,
            z,
            rotY: sign < 0 ? Math.PI / 2 : -Math.PI / 2,
            color: seatColors[(t + Math.abs(Math.round(z))) % seatColors.length],
            upper: false,
          });
        }
      }
      for (const sign of [-1, 1]) {
        const z = sign * (12.52 + t * 1.1);
        for (let x = -8.6; x <= 8.6; x += 0.62) {
          if (sign > 0 && t < 3 && Math.abs(x) < 2.2) continue; // player tunnel
          if (Math.abs(Math.abs(x) - 4.2) < 0.68) continue; // section stairways
          seatPositions.push({
            x,
            y,
            z,
            rotY: sign < 0 ? 0 : Math.PI,
            color: seatColors[(t + Math.abs(Math.round(x))) % seatColors.length],
            upper: false,
          });
        }
      }
    }

    // Upper bowl balcony seats (gives real televised Super 1000 stadium depth!)
    for (let ut = 0; ut < 2; ut++) {
      const y = 5.32 + ut * 0.78;
      for (const sign of [-1, 1]) {
        const z = sign * (17.85 + ut * 1.15);
        for (let x = -14.0; x <= 14.0; x += 0.72) {
          if (Math.abs(Math.abs(x) - 11.5) < 1.35) continue; // vomitory portals
          seatPositions.push({
            x,
            y,
            z,
            rotY: sign < 0 ? 0 : Math.PI,
            color: seatColors[(ut + Math.abs(Math.round(x))) % seatColors.length],
            upper: true,
          });
        }
      }
      for (const sign of [-1, 1]) {
        const x = sign * (16.15 + ut * 1.15);
        for (let z = -12.6; z <= 12.6; z += 0.76) {
          seatPositions.push({
            x,
            y,
            z,
            rotY: sign < 0 ? Math.PI / 2 : -Math.PI / 2,
            color: seatColors[(ut + Math.abs(Math.round(z))) % seatColors.length],
            upper: true,
          });
        }
      }
    }

    const pansInst = new THREE.InstancedMesh(seatPanGeo, seatMat, seatPositions.length);
    const backsInst = new THREE.InstancedMesh(seatBackGeo, seatMat, seatPositions.length);
    const dummy = new THREE.Object3D();
    seatPositions.forEach((sp, idx) => {
      const fwdX = Math.sin(sp.rotY);
      const fwdZ = Math.cos(sp.rotY);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(sp.x + fwdX * 0.04, sp.y + 0.08, sp.z + fwdZ * 0.04);
      dummy.rotation.set(0, sp.rotY, 0);
      dummy.updateMatrix();
      pansInst.setMatrixAt(idx, dummy.matrix);
      pansInst.setColorAt(idx, sp.color);

      dummy.position.set(sp.x - fwdX * 0.16, sp.y + 0.30, sp.z - fwdZ * 0.16);
      dummy.rotation.set(-0.14, sp.rotY, 0);
      dummy.updateMatrix();
      backsInst.setMatrixAt(idx, dummy.matrix);
      backsInst.setColorAt(idx, sp.color);
    });
    this.scene.add(pansInst);
    this.scene.add(backsInst);

    // High-performance LOD Instanced Spectator System (grounded lower bodies + staggered head gaze & cheers)
    const slots: SeatSlot[] = seatPositions.map((sp) => ({
      x: sp.x,
      y: sp.y,
      z: sp.z,
      rotY: sp.rotY,
      upper: sp.upper,
    }));
    this.crowdSystem = new SpectatorCrowdSystem(this.scene, slots);
  }

  private buildMarkers(): void {
    const aimGeo = new THREE.RingGeometry(0.16, 0.23, 28);
    const aimMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    this.aimReticle = new THREE.Mesh(aimGeo, aimMat);
    this.aimReticle.rotation.x = -Math.PI / 2;
    this.aimReticle.position.set(0, 0.01, 4);
    this.aimReticle.userData.noMerge = true;
    this.scene.add(this.aimReticle);

    this.landingMarker = new THREE.Group();
    this.landingMarker.userData.noMerge = true;
    this.landingOuterMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.34, 32),
      this.landingOuterMat
    );
    outerRing.rotation.x = -Math.PI / 2;
    this.landingMarker.add(outerRing);

    this.landingInnerMat = new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
    });
    const innerDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.14, 24),
      this.landingInnerMat
    );
    innerDisc.rotation.x = -Math.PI / 2;
    innerDisc.position.y = 0.002;
    this.landingMarker.add(innerDisc);

    this.landingBeamMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.045, 0.65, 12, 1, true),
      this.landingBeamMat
    );
    beam.position.y = 0.325;
    this.landingMarker.add(beam);

    this.landingMarker.visible = false;
    this.scene.add(this.landingMarker);
  }

  public setLandingMarkerStyle(state: 'flying' | 'in_range' | 'in' | 'out'): void {
    const color =
      state === 'in'
        ? '#22c55e'
        : state === 'out'
        ? '#ef4444'
        : state === 'in_range'
        ? '#38bdf8'
        : '#facc15';
    const innerColor =
      state === 'in'
        ? '#86efac'
        : state === 'out'
        ? '#fca5a5'
        : state === 'in_range'
        ? '#bae6fd'
        : '#fef08a';
    this.landingOuterMat.color.set(color);
    this.landingInnerMat.color.set(innerColor);
    this.landingBeamMat.color.set(color);
  }

  /**
   * Dynamically re-skins the entire 3D stadium, court, net tape, LED boards,
   * floor logos, umpire chair, entrance signage, banners, and jumbotron to match
   * the selected international tournament identity!
   */
  public setTournament(config: TournamentConfig): void {
    this.tournament = config;
    this.scene.background = new THREE.Color(config.arenaBg);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.set(config.arenaBg);
    }
    this.courtMat.color.set(config.courtColor);
    this.surroundMat.color.set(config.surroundColor);
    this.tunnelGlowMat.color.set(config.tunnelGlow);
    this.hardwareAccentMat.color.set(config.hardwareColor);

    // Update crimson/burgundy perimeter backdrop wall branding
    const backdropTex = createBackdropWallTexture(
      config.name,
      config.tierBadge,
      config.city,
      config.backdropColor
    );
    this.backdropWallMat.map?.dispose();
    this.backdropWallMat.map = backdropTex;
    this.backdropWallMat.needsUpdate = true;

    // Update net tape sponsor branding
    const tapeMat = this.netTapeMesh.material as THREE.MeshStandardMaterial;
    tapeMat.map?.dispose();
    tapeMat.map = createNetTapeColorTexture(config.netSponsor, config.primaryAccent);
    tapeMat.needsUpdate = true;

    // Rebuild LED sponsor materials & reset rotation smoothly
    this.sponsorMats.forEach((m) => {
      m.map?.dispose();
      m.dispose();
    });
    this.sponsorMats = this.buildSponsorMaterials(config.sponsors);
    this.ledRotateIndex = 0;
    this.ledRotateTimer = 0;
    for (const entry of this.ledBoardMeshes) {
      entry.mesh.material = this.sponsorMats[entry.baseOffset % this.sponsorMats.length];
    }

    // Update crisp white court-apron tournament & sponsor floor decals
    const endTex = createFloorDecalTexture(config.shortName, config.tierBadge, true);
    for (const m of this.floorEndDecalMats) {
      m.map?.dispose();
      m.map = endTex;
      m.needsUpdate = true;
    }
    const sideIndices = [0, 0, 0, 1, 3, 4];
    this.floorSideDecalMats.forEach((m, i) => {
      const label = i < 2 ? config.netSponsor : config.sponsors[sideIndices[i] % config.sponsors.length].name;
      m.map?.dispose();
      m.map = createFloorDecalTexture(label, '', true);
      m.needsUpdate = true;
    });

    // Update hanging championship banners
    config.bannerPalette.forEach((bn, idx) => {
      const mat = this.bannerMats[idx];
      if (!mat) return;
      mat.map?.dispose();
      mat.map = createBannerTexture(bn.title, bn.year, bn.bg, bn.acc);
      mat.needsUpdate = true;
    });

    // Update entrance archway & flanking panels
    const entTex = createSponsorTexture({
      name: config.shortName,
      sub: `${config.tierBadge} • ${config.city}`,
      bg: '#181c24',
      accent: config.primaryAccent,
      cornerAccent: config.secondaryAccent,
      textColor: '#ffffff',
      emblem: 'crest',
      cardTheme: 'dark',
    });
    this.entranceSignMat.map?.dispose();
    this.entranceSignMat.map = entTex;
    this.entranceSignMat.emissiveMap = entTex;
    this.entranceSignMat.needsUpdate = true;

    // Update umpire chair dark navy sponsor apron
    const apronTex = createSponsorTexture({
      name: config.presentedBy,
      sub: 'UMPIRE',
      bg: config.hardwareColor,
      accent: '#cbd5e1',
      cornerAccent: '#475569',
      textColor: '#ffffff',
      emblem: 'crest',
      cardTheme: 'dark',
    });
    this.umpireApronMat.map?.dispose();
    this.umpireApronMat.map = apronTex;
    this.umpireApronMat.needsUpdate = true;

    // Force center jumbotron redraw on next match frame
    this.lastJumboKey = '';
    drawJumbotronBoard(
      this.jumboCanvas,
      config.shortName,
      config.tierBadge,
      config.secondaryAccent,
      'PLAYER 1',
      'OPPONENT',
      0,
      0,
      0,
      0,
      'A',
      1,
      'LIVE'
    );
    this.jumboTex.needsUpdate = true;

    // Keep upper ribbon refreshed
    if (this.ledRibbonMat && this.ledRibbonTex) {
      this.ledRibbonMat.needsUpdate = true;
    }
  }

  /**
   * Updates the 4-sided center stadium Jumbotron dynamically when score, server, or phase changes.
   */
  public updateJumbotronScore(snap: MatchSnapshot): void {
    const pA = snap.players.find((p) => p.side === 'A');
    const pB = snap.players.find((p) => p.side === 'B');
    const nameA = pA?.name ?? 'Player 1';
    const nameB = pB?.name ?? 'Opponent';
    const s = snap.score;
    const isMatchPt =
      (s.gamesA === 1 && ((s.pointsA >= 20 && s.pointsA > s.pointsB) || s.pointsA === 29)) ||
      (s.gamesB === 1 && ((s.pointsB >= 20 && s.pointsB > s.pointsA) || s.pointsB === 29));
    const isGamePt =
      !isMatchPt &&
      ((s.pointsA >= 20 && s.pointsA > s.pointsB) ||
        (s.pointsB >= 20 && s.pointsB > s.pointsA) ||
        s.pointsA === 29 ||
        s.pointsB === 29);
    const statusText =
      snap.phase === 'match_over'
        ? 'FINAL'
        : isMatchPt
        ? 'MATCH POINT'
        : isGamePt
        ? 'GAME POINT'
        : 'LIVE';

    const key = `${this.tournament.id}|${nameA}|${nameB}|${s.pointsA}:${s.pointsB}|${s.gamesA}:${s.gamesB}|${s.servingSide}|${s.currentGame}|${statusText}`;
    if (key === this.lastJumboKey) return;
    this.lastJumboKey = key;

    drawJumbotronBoard(
      this.jumboCanvas,
      this.tournament.shortName,
      this.tournament.tierBadge,
      this.tournament.secondaryAccent,
      nameA,
      nameB,
      s.pointsA,
      s.pointsB,
      s.gamesA,
      s.gamesB,
      s.servingSide,
      s.currentGame,
      statusText
    );
    this.jumboTex.needsUpdate = true;
  }

  public triggerLineCall(type: 'in' | 'out', pos: Vec3): void {
    this.officials.triggerLineCall(type, pos);
  }

  public triggerCrowdCheer(duration = 1.4, intensity = 1.0): void {
    this.crowdSystem?.triggerCheer(duration, intensity);
  }

  public triggerNetShake(strength = 0.045): void {
    this.netShakeAmp = Math.max(this.netShakeAmp, strength);
    this.netShakePhase = 0;
  }

  public update(dt: number, shuttlePos?: Vec3): void {
    if (this.netShakeAmp > 0.0005) {
      this.netShakePhase += dt * 38;
      this.netShakeAmp *= Math.exp(-dt * 4.5);
      const offsetZ = Math.sin(this.netShakePhase) * this.netShakeAmp;
      this.netBodyMesh.position.z = offsetZ;
      this.netTapeMesh.position.z = offsetZ;
    } else {
      this.netBodyMesh.position.z = 0;
      this.netTapeMesh.position.z = 0;
    }

    // Smoothly rotate perimeter LED advertising boards every 6.5s like live BWF LED boards!
    if (this.sponsorMats.length > 1) {
      this.ledRotateTimer += dt;
      if (this.ledRotateTimer >= 6.5) {
        this.ledRotateTimer = 0;
        this.ledRotateIndex = (this.ledRotateIndex + 1) % this.sponsorMats.length;
        for (const entry of this.ledBoardMeshes) {
          const nextIdx = (entry.baseOffset + this.ledRotateIndex) % this.sponsorMats.length;
          entry.mesh.material = this.sponsorMats[nextIdx];
        }
      }
    }

    if (this.ledRibbonTex) {
      this.ledRibbonTex.offset.x = (this.ledRibbonTex.offset.x + dt * 0.026) % 1;
    }

    // Procedural officials (Umpire, Line Judges, Service Judge, Crew) & LOD Instanced Crowd
    this.officials.update(dt, shuttlePos);
    if (this.crowdAnimEnabled) {
      this.crowdSystem?.update(dt, shuttlePos);
    }
  }
}
