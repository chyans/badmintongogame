import * as THREE from 'three';
import {
  EYE_COLOR_CATALOG,
  FACE_CATALOG,
  HAIR_CATALOG,
  type FacePreset,
  type HairPreset,
} from '@shared/constants.ts';
import type { CharacterLoadout, FacialHairStyle, HairStyleId } from '@shared/types.ts';
import { sampleAverageSkinColor } from './BadmintonAttire.ts';

export interface CharacterAppearanceUniforms {
  head: {
    uSkinScale: { value: THREE.Vector3 };
    uSkinTarget: { value: THREE.Color };
    uHairColor: { value: THREE.Color };
    uBrowColor: { value: THREE.Color };
    uFadeStrength: { value: number };
    uJawWidth: { value: number };
    uChinLength: { value: number };
    uCheekFullness: { value: number };
    uBrowStrength: { value: number };
    uContourDepth: { value: number };
    uCheekWarmth: { value: number };
    uBrowDensity: { value: number };
    uLipRichness: { value: number };
    uFacialHairMode: { value: number };
    uCrownInset: { value: number };
    uFollicleTex: { value: THREE.Texture };
  };
  eyes: {
    uEyeColor: { value: THREE.Color };
  };
}

export function createAppearanceUniforms(): CharacterAppearanceUniforms {
  return {
    head: {
      uSkinScale: { value: new THREE.Vector3(0.98, 0.98, 0.98) },
      uSkinTarget: { value: new THREE.Color('#e0a984') },
      uHairColor: { value: new THREE.Color('#17181c') },
      uBrowColor: { value: new THREE.Color('#151312') },
      uFadeStrength: { value: 0.72 },
      uJawWidth: { value: 0.0 },
      uChinLength: { value: 0.0 },
      uCheekFullness: { value: 0.0 },
      uBrowStrength: { value: 0.15 },
      uContourDepth: { value: 0.25 },
      uCheekWarmth: { value: 0.22 },
      uBrowDensity: { value: 0.35 },
      uLipRichness: { value: 0.22 },
      uFacialHairMode: { value: 0 },
      uCrownInset: { value: 1.0 },
      uFollicleTex: { value: getFollicleDetailTexture() },
    },
    eyes: {
      uEyeColor: { value: new THREE.Color(EYE_COLOR_CATALOG[0].hex) },
    },
  };
}

export function normalizeHairStyleId(style: HairStyleId | undefined): HairPreset['id'] {
  if (style === 'short') return 'crop';
  if (style === 'swept') return 'quiff';
  if (
    style === 'buzz' ||
    style === 'crop' ||
    style === 'quiff' ||
    style === 'side-part' ||
    style === 'flow-headband' ||
    style === 'curly-fade'
  ) {
    return style;
  }
  return 'quiff';
}

export function resolveFacePreset(faceId: string | undefined): FacePreset {
  return FACE_CATALOG.find((f) => f.id === faceId) ?? FACE_CATALOG[0];
}

export function resolveHairPreset(hairStyle: HairStyleId | undefined): HairPreset {
  const norm = normalizeHairStyleId(hairStyle);
  return HAIR_CATALOG.find((h) => h.id === norm) ?? HAIR_CATALOG[2];
}

const FACIAL_HAIR_INDEX: Record<FacialHairStyle, number> = {
  clean: 0,
  stubble: 1,
  goatee: 2,
  short_beard: 3,
};

let cachedFollicleTex: THREE.Texture | null = null;
function getFollicleDetailTexture(): THREE.Texture {
  if (cachedFollicleTex) return cachedFollicleTex;
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
    dt.needsUpdate = true;
    cachedFollicleTex = dt;
    return dt;
  }

  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  // Deterministic tileable micro-hair follicle strokes & skin grain
  let seed = 133791;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 1.4 + rand() * 3.0;
    const angle = (rand() - 0.5) * 0.45 + Math.PI * 0.5;
    const v = Math.round(135 + rand() * 120);
    ctx.strokeStyle = `rgba(${v}, ${v}, ${v}, ${(0.45 + rand() * 0.55).toFixed(2)})`;
    ctx.lineWidth = 0.8 + rand() * 0.75;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;
    // Wrap seamlessly at edges
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = x + ox;
        const py = y + oy;
        if (px < -6 || px > size + 6 || py < -6 || py > size + 6) continue;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + dx, py + dy);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedFollicleTex = tex;
  return tex;
}

let cachedHairCapTex: THREE.Texture | null = null;
let cachedHairCardTex: THREE.Texture | null = null;
let cachedHairNormalTex: THREE.Texture | null = null;

function getHairTextures(): {
  capMap: THREE.Texture;
  cardMap: THREE.Texture;
  normalMap: THREE.Texture;
} {
  if (cachedHairCapTex && cachedHairCardTex && cachedHairNormalTex) {
    return {
      capMap: cachedHairCapTex,
      cardMap: cachedHairCardTex,
      normalMap: cachedHairNormalTex,
    };
  }
  if (typeof document === 'undefined') {
    const dt = new THREE.DataTexture(new Uint8Array([220, 220, 220, 255]), 1, 1, THREE.RGBAFormat);
    dt.needsUpdate = true;
    cachedHairCapTex = dt;
    cachedHairCardTex = dt;
    cachedHairNormalTex = dt;
    return { capMap: dt, cardMap: dt, normalMap: dt };
  }

  const w = 512;
  const h = 512;

  // 1. Cap strand base texture (neutral bright-warm multi-strand fiber for arbitrary hair color tinting)
  const capCanvas = document.createElement('canvas');
  capCanvas.width = w;
  capCanvas.height = h;
  const capCtx = capCanvas.getContext('2d')!;
  capCtx.fillStyle = '#9c9790';
  capCtx.fillRect(0, 0, w, h);

  let seed = 48271;
  const rand = () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 2400; i++) {
    const x = rand() * w;
    const tone = Math.round(118 + rand() * 124);
    const width = 0.8 + rand() * 1.9;
    const wave = (rand() - 0.5) * 10;
    capCtx.strokeStyle = `rgba(${tone}, ${Math.round(tone * 0.99)}, ${Math.round(tone * 0.97)}, ${(0.35 + rand() * 0.5).toFixed(2)})`;
    capCtx.lineWidth = width;
    capCtx.beginPath();
    capCtx.moveTo(x, 0);
    capCtx.bezierCurveTo(x + wave, h * 0.33, x - wave, h * 0.66, x + (rand() - 0.5) * 6, h);
    capCtx.stroke();
  }
  // Subtle anisotropic crown sheen band across middle
  const sheen = capCtx.createLinearGradient(0, h * 0.25, 0, h * 0.72);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
  capCtx.fillStyle = sheen;
  capCtx.fillRect(0, 0, w, h);

  const capMap = new THREE.CanvasTexture(capCanvas);
  capMap.colorSpace = THREE.SRGBColorSpace;
  capMap.wrapS = THREE.RepeatWrapping;
  capMap.wrapT = THREE.ClampToEdgeWrapping;
  capMap.anisotropy = 4;

  // 2. Alpha-feathered Hair Lock Card Texture (u = width across lock, v = root (0) -> tip (1))
  const cardCanvas = document.createElement('canvas');
  cardCanvas.width = w;
  cardCanvas.height = h;
  const cardCtx = cardCanvas.getContext('2d')!;
  cardCtx.clearRect(0, 0, w, h);

  // Soft dense core transitioning into individual tapered strand tips toward top/bottom
  for (let i = 0; i < 950; i++) {
    const cx = w * 0.5 + (rand() - 0.5) * w * 0.84;
    const distCenter = Math.abs(cx - w * 0.5) / (w * 0.5);
    const tipHeight = h * (0.64 + (1 - distCenter * 0.75) * 0.34 * (0.55 + rand() * 0.45));
    const tone = Math.round(135 + rand() * 118);
    const lw = 1.2 + rand() * 2.2;
    const grad = cardCtx.createLinearGradient(cx, 0, cx, tipHeight);
    grad.addColorStop(0, `rgba(${Math.round(tone * 0.65)}, ${Math.round(tone * 0.64)}, ${Math.round(tone * 0.63)}, 0.96)`);
    grad.addColorStop(0.42, `rgba(${tone}, ${tone}, ${Math.round(tone * 0.98)}, 0.94)`);
    grad.addColorStop(0.84, `rgba(${Math.min(255, Math.round(tone * 1.06))}, ${Math.min(255, Math.round(tone * 1.05))}, ${Math.min(255, Math.round(tone * 1.03))}, 0.78)`);
    grad.addColorStop(1, `rgba(${tone}, ${tone}, ${tone}, 0.0)`);
    cardCtx.strokeStyle = grad;
    cardCtx.lineWidth = lw;
    cardCtx.beginPath();
    cardCtx.moveTo(cx, 0);
    const curve = (w * 0.5 - cx) * (0.14 + rand() * 0.24);
    cardCtx.quadraticCurveTo(cx + curve * 0.5, tipHeight * 0.52, cx + curve, tipHeight);
    cardCtx.stroke();
  }

  const cardMap = new THREE.CanvasTexture(cardCanvas);
  cardMap.colorSpace = THREE.SRGBColorSpace;
  cardMap.wrapS = THREE.ClampToEdgeWrapping;
  cardMap.wrapT = THREE.ClampToEdgeWrapping;
  cardMap.anisotropy = 4;

  // 3. Normal map giving tactile cylindrical micro-strand highlights across hair locks
  const normCanvas = document.createElement('canvas');
  normCanvas.width = 256;
  normCanvas.height = 256;
  const nCtx = normCanvas.getContext('2d')!;
  const imgData = nCtx.createImageData(256, 256);
  const d = imgData.data;
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const v = y / 256;
      // Multi-frequency fine strand ridge normal in tangent X
      const f1 = Math.sin(u * Math.PI * 2 * 38 + Math.sin(v * 7.0) * 1.2);
      const f2 = Math.sin(u * Math.PI * 2 * 83 + 1.4) * 0.5;
      const nx = (f1 * 0.65 + f2 * 0.35) * 0.42;
      const ny = Math.cos(v * Math.PI * 2 * 4) * 0.06;
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));
      const idx = (y * 256 + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  nCtx.putImageData(imgData, 0, 0);
  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;

  cachedHairCapTex = capMap;
  cachedHairCardTex = cardMap;
  cachedHairNormalTex = normalMap;
  return { capMap, cardMap, normalMap };
}

/**
 * Syncs live face sculpting, facial hair, eye iris color, scalp hair-tint/fade,
 * and 3D conformal hair system from the player's CharacterLoadout.
 */
export function syncAppearanceUniforms(
  uniforms: CharacterAppearanceUniforms,
  loadout: CharacterLoadout,
  skinMaterials: THREE.MeshStandardMaterial[],
  hairRig?: ConformalHairInstance
): void {
  const face = resolveFacePreset(loadout.faceId);
  const hairPreset = resolveHairPreset(loadout.hairStyle);
  const facialHair: FacialHairStyle = loadout.facialHair ?? 'clean';

  // Calibrate head skin scaling relative to default #e0a984 GLB face texture
  const skinTarget = new THREE.Color(loadout.skinTone || '#e0a984');
  const skinBaseRef = new THREE.Color('#e0a984');
  const isDefaultSkin = (loadout.skinTone || '#e0a984').toLowerCase() === '#e0a984';
  if (isDefaultSkin) {
    uniforms.head.uSkinScale.value.set(0.98, 0.98, 0.98);
  } else {
    uniforms.head.uSkinScale.value.set(
      Math.min(1.22, Math.max(0.42, skinTarget.r / Math.max(0.15, skinBaseRef.r))) * 0.98,
      Math.min(1.22, Math.max(0.38, skinTarget.g / Math.max(0.15, skinBaseRef.g))) * 0.98,
      Math.min(1.22, Math.max(0.34, skinTarget.b / Math.max(0.15, skinBaseRef.b))) * 0.98
    );
  }

  const sampledSkin = sampleAverageSkinColor(skinMaterials);
  if (sampledSkin && isDefaultSkin) {
    uniforms.head.uSkinTarget.value.copy(sampledSkin);
  } else if (sampledSkin) {
    uniforms.head.uSkinTarget.value.setRGB(
      Math.min(1, sampledSkin.r * (skinTarget.r / Math.max(0.15, skinBaseRef.r))),
      Math.min(1, sampledSkin.g * (skinTarget.g / Math.max(0.15, skinBaseRef.g))),
      Math.min(1, sampledSkin.b * (skinTarget.b / Math.max(0.15, skinBaseRef.b)))
    );
  } else {
    uniforms.head.uSkinTarget.value.copy(skinTarget).multiplyScalar(0.96);
  }

  const hairCol = new THREE.Color(loadout.hairColor || '#17181c');
  uniforms.head.uHairColor.value.copy(hairCol);
  // Brows stay slightly richer & darker than light blonde/platinum hair so eyes keep natural definition
  const hairHsl = { h: 0, s: 0, l: 0 };
  hairCol.getHSL(hairHsl);
  if (hairHsl.l > 0.42) {
    uniforms.head.uBrowColor.value.copy(hairCol).lerp(new THREE.Color('#2d2017'), 0.62);
  } else {
    uniforms.head.uBrowColor.value.copy(hairCol).multiplyScalar(0.88);
  }

  uniforms.head.uFadeStrength.value = hairPreset.fadeStrength;
  uniforms.head.uJawWidth.value = face.jawWidth;
  uniforms.head.uChinLength.value = face.chinLength;
  uniforms.head.uCheekFullness.value = face.cheekFullness;
  uniforms.head.uBrowStrength.value = face.browStrength;
  uniforms.head.uContourDepth.value = face.contourDepth;
  uniforms.head.uCheekWarmth.value = face.cheekWarmth;
  uniforms.head.uBrowDensity.value = face.browDensity;
  uniforms.head.uLipRichness.value = face.lipRichness;
  uniforms.head.uFacialHairMode.value = FACIAL_HAIR_INDEX[facialHair] ?? 0;
  uniforms.head.uCrownInset.value = hairPreset.id === 'buzz' ? 0.0 : 1.0;

  uniforms.eyes.uEyeColor.value.set(loadout.eyeColor || EYE_COLOR_CATALOG[0].hex);

  if (hairRig) {
    hairRig.applyLoadout(loadout);
  }
}

/**
 * Custom AAA facial/scalp shader on AvatarHead:
 * 1) GPU vertex sculpt for distinct jawline, chin, cheekbones & brow ridge without moving eyeballs.
 * 2) Isolates scalp hair from ears/face so scalp fade & hairline match chosen hairStyle/hairColor seamlessly.
 * 3) Renders anatomical facial shading (cheekbone contour, subtle flush, brow density, calibrated lips)
 *    plus high-res follicle stubble / goatee / boxed beard.
 */
export function applyBadmintonHeadShader(
  mat: THREE.MeshStandardMaterial,
  u: CharacterAppearanceUniforms['head']
): void {
  mat.customProgramCacheKey = () => 'apex_badminton_head_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSkinScale = u.uSkinScale;
    shader.uniforms.uSkinTarget = u.uSkinTarget;
    shader.uniforms.uHairColor = u.uHairColor;
    shader.uniforms.uBrowColor = u.uBrowColor;
    shader.uniforms.uFadeStrength = u.uFadeStrength;
    shader.uniforms.uJawWidth = u.uJawWidth;
    shader.uniforms.uChinLength = u.uChinLength;
    shader.uniforms.uCheekFullness = u.uCheekFullness;
    shader.uniforms.uBrowStrength = u.uBrowStrength;
    shader.uniforms.uContourDepth = u.uContourDepth;
    shader.uniforms.uCheekWarmth = u.uCheekWarmth;
    shader.uniforms.uBrowDensity = u.uBrowDensity;
    shader.uniforms.uLipRichness = u.uLipRichness;
    shader.uniforms.uFacialHairMode = u.uFacialHairMode;
    shader.uniforms.uCrownInset = u.uCrownInset;
    shader.uniforms.uFollicleTex = u.uFollicleTex;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aBindPos;
varying vec3 vHeadBindPos;
uniform float uJawWidth;
uniform float uChinLength;
uniform float uCheekFullness;
uniform float uBrowStrength;
uniform float uCrownInset;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vHeadBindPos = aBindPos;
{
  float ax = abs(aBindPos.x);
  float ny = aBindPos.y;
  float nz = aBindPos.z;
  float sgnX = sign(aBindPos.x);

  // Strict eye-socket safety mask so eyeballs & eyelashes remain 100% locked
  float eyeSafe = 1.0 - (
    smoothstep(0.916, 0.922, ny) * (1.0 - smoothstep(0.938, 0.944, ny)) *
    smoothstep(0.005, 0.011, ax) * (1.0 - smoothstep(0.028, 0.036, ax)) *
    smoothstep(0.032, 0.044, nz)
  );

  // 1. Jawline angle width (y ~ 0.870..0.905, sides)
  float jawMask = smoothstep(0.865, 0.876, ny) * (1.0 - smoothstep(0.898, 0.910, ny)) *
                  smoothstep(0.012, 0.026, ax) * smoothstep(-0.002, 0.026, nz) * eyeSafe;
  transformed.x += sgnX * uJawWidth * jawMask * 1.65;

  // 2. Chin prominence & length (lower front chin)
  float chinMask = smoothstep(0.858, 0.866, ny) * (1.0 - smoothstep(0.877, 0.886, ny)) *
                   (1.0 - smoothstep(0.010, 0.028, ax)) * smoothstep(0.034, 0.052, nz);
  transformed.y -= uChinLength * chinMask * 0.95;
  transformed.z += uChinLength * chinMask * 1.25;

  // 3. Cheekbone fullness / sculpted hollow cheek
  float cheekMask = smoothstep(0.902, 0.913, ny) * (1.0 - smoothstep(0.924, 0.932, ny)) *
                    smoothstep(0.016, 0.026, ax) * (1.0 - smoothstep(0.040, 0.048, ax)) *
                    smoothstep(0.026, 0.048, nz) * eyeSafe;
  transformed.x += sgnX * uCheekFullness * cheekMask * 1.15;
  transformed.z += uCheekFullness * cheekMask * 0.75;

  // 4. Brow ridge athletic projection (strictly above eye socket upper lid)
  float browMask = smoothstep(0.934, 0.938, ny) * (1.0 - smoothstep(0.946, 0.954, ny)) *
                   (1.0 - smoothstep(0.024, 0.038, ax)) * smoothstep(0.046, 0.058, nz);
  transformed.z += uBrowStrength * 0.0042 * browMask;
  transformed.y -= uBrowStrength * 0.0014 * browMask;

  // 5. Gently tuck baked crown scalp inward when 3D hair cap is worn so underlying crown never pokes through
  if (uCrownInset > 0.5) {
    float crownTuckMask = smoothstep(0.958, 0.974, ny) * (1.0 - smoothstep(0.044, 0.062, nz));
    vec3 cranialDir = normalize(vec3(aBindPos.x, max(0.001, ny - 0.935), nz + 0.004));
    transformed -= cranialDir * (0.0045 * crownTuckMask);
  }
}`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHeadBindPos;
uniform vec3 uSkinScale;
uniform vec3 uSkinTarget;
uniform vec3 uHairColor;
uniform vec3 uBrowColor;
uniform float uFadeStrength;
uniform float uContourDepth;
uniform float uCheekWarmth;
uniform float uBrowDensity;
uniform float uLipRichness;
uniform float uFacialHairMode;
uniform sampler2D uFollicleTex;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  float ax = abs(vHeadBindPos.x);
  float ny = vHeadBindPos.y;
  float nz = vHeadBindPos.z;
  vec3 origTex = diffuseColor.rgb;
  float origLum = dot(origTex, vec3(0.299, 0.587, 0.114));

  // Protect protruding outer ears strictly as skin while letting skull hair right behind the ear color cleanly
  float isTexSkin = smoothstep(0.25, 0.36, origLum);
  float earMask = smoothstep(0.0425, 0.0470, ax) *
                  smoothstep(0.898, 0.906, ny) * (1.0 - smoothstep(0.946, 0.954, ny)) *
                  smoothstep(-0.026, -0.014, nz) * (1.0 - smoothstep(0.010, 0.020, nz)) * isTexSkin;

  // Smooth 3D cranial hairline boundary wrapping forehead -> temples -> behind ears -> nape
  float hairlineY = 0.9565 - 0.011 * smoothstep(0.013, 0.036, ax) - 0.048 * smoothstep(0.024, -0.022, nz);
  float aboveHairline = smoothstep(hairlineY - 0.006, hairlineY + 0.007, ny);
  float backCrown = smoothstep(0.014, -0.018, nz) * smoothstep(0.892, 0.910, ny);
  float templeHair = smoothstep(0.029, 0.040, ax) * smoothstep(0.900, 0.922, ny) * (1.0 - smoothstep(0.024, 0.040, nz));
  float scalpMask = clamp(max(aboveHairline, max(backCrown, templeHair)), 0.0, 1.0) * (1.0 - earMask);

  // Tapered barbershop fade band on lower sides & nape
  float sideBand = smoothstep(0.024, 0.040, ax) * (1.0 - smoothstep(0.954, 0.968, ny));
  float backNapeFade = smoothstep(0.004, -0.026, nz) * (1.0 - smoothstep(0.922, 0.955, ny));
  float fadeZone = clamp(max(sideBand, backNapeFade), 0.0, 1.0) * scalpMask;
  float crownBuzzCut = smoothstep(0.952, 0.972, ny) * (uFadeStrength > 0.88 ? 0.28 : 0.0);

  // Apply realistic face & neck skin calibration
  vec3 skinCol = origTex * uSkinScale;

  // Subsurface cheek/ear warmth kept below & lateral of eye corners so under-eyes stay clean
  float cheekZone = smoothstep(0.898, 0.909, ny) * (1.0 - smoothstep(0.917, 0.924, ny)) *
                    smoothstep(0.019, 0.028, ax) * (1.0 - smoothstep(0.040, 0.048, ax)) *
                    smoothstep(0.024, 0.048, nz);
  skinCol *= mix(vec3(1.0), vec3(1.04, 0.94, 0.92), (cheekZone * 0.6 + earMask * 0.55) * uCheekWarmth);

  float hollowCheek = smoothstep(0.886, 0.899, ny) * (1.0 - smoothstep(0.914, 0.924, ny)) *
                      smoothstep(0.020, 0.030, ax) * (1.0 - smoothstep(0.042, 0.050, ax)) *
                      smoothstep(0.012, 0.038, nz);
  float jawUnder = smoothstep(0.862, 0.874, ny) * (1.0 - smoothstep(0.892, 0.904, ny)) *
                   smoothstep(0.002, 0.025, nz) * (1.0 - smoothstep(0.030, 0.056, nz));
  skinCol *= (1.0 - (hollowCheek * 0.075 + jawUnder * 0.085) * uContourDepth);

  // Nose bridge & forehead subtle healthy specular highlight lift
  float tZoneLift = (1.0 - smoothstep(0.004, 0.014, ax)) * smoothstep(0.905, 0.920, ny) *
                    (1.0 - smoothstep(0.948, 0.960, ny)) * smoothstep(0.052, 0.068, nz);
  skinCol += uSkinTarget * (tZoneLift * 0.035);

  // Calibrated natural lip tone
  float lipMask = (1.0 - smoothstep(0.010, 0.018, ax)) *
                  smoothstep(0.879, 0.885, ny) * (1.0 - smoothstep(0.893, 0.897, ny)) *
                  smoothstep(0.053, 0.060, nz);
  skinCol = mix(skinCol, skinCol * vec3(1.08, 0.85, 0.82), lipMask * uLipRichness * 0.65);

  // Eyebrow arch sharpness & density (strictly on upper brow ridge)
  float browArchY = 0.9375 + 0.0028 * smoothstep(0.008, 0.019, ax) - 0.0032 * smoothstep(0.022, 0.030, ax);
  float browMask = smoothstep(0.006, 0.011, ax) * (1.0 - smoothstep(0.026, 0.032, ax)) *
                   (1.0 - smoothstep(0.0025, 0.0055, abs(ny - browArchY))) *
                   smoothstep(0.048, 0.057, nz);
  float browHairTex = texture2D(uFollicleTex, vec2(vHeadBindPos.x * 38.0, ny * 52.0)).r;
  skinCol = mix(skinCol, uBrowColor, browMask * (0.35 + 0.55 * browHairTex) * uBrowDensity);

  // High-resolution follicle facial hair (0=clean, 1=stubble, 2=goatee, 3=short_beard)
  if (uFacialHairMode > 0.5) {
    vec2 beardUv = vec2(vHeadBindPos.x * 42.0 + sign(vHeadBindPos.x) * vHeadBindPos.z * 16.0, ny * 54.0);
    float follicleA = texture2D(uFollicleTex, beardUv).r;
    float follicleB = texture2D(uFollicleTex, beardUv * 1.47 + vec2(0.37, 0.19)).r;
    float hairGrain = smoothstep(0.15, 0.72, max(follicleA, follicleB));

    // Mustache tapering cleanly toward outer mouth corners
    float stache = (1.0 - smoothstep(0.010, 0.020, ax)) *
                   smoothstep(0.8935, 0.8968, ny) * (1.0 - smoothstep(0.9000, 0.9040, ny)) *
                   smoothstep(0.054, 0.062, nz);
    // Thin natural corner hairs curving softly from mustache into chin beard (never a boxy rectangle)
    float cornerDist = length(vec2((ax - 0.0175) * 1.4, (ny - 0.886) * 1.0));
    float mouthConnector = (1.0 - smoothstep(0.003, 0.010, cornerDist)) *
                           smoothstep(0.048, 0.058, nz) * (0.45 + 0.55 * hairGrain);
    // Chin & soul patch goatee (respecting lip opening!)
    float chinBeard = (1.0 - smoothstep(0.013, 0.022, ax)) *
                      smoothstep(0.860, 0.866, ny) * (1.0 - smoothstep(0.8805, 0.8845, ny)) *
                      smoothstep(0.036, 0.050, nz) * (1.0 - lipMask * 0.95);
    // Natural feathered cheek-line tapering organically along cheekbone down to jawline & sideburns
    float cheekLineY = 0.894 - 0.006 * smoothstep(0.014, 0.026, ax) + 0.026 * smoothstep(0.025, 0.037, ax);
    float neckCutY = 0.863 + 0.018 * smoothstep(0.044, 0.010, nz);
    float cheekFade = 1.0 - smoothstep(cheekLineY - 0.012, cheekLineY + 0.004, ny);
    float cheekFeather = clamp(cheekFade * (0.45 + 0.75 * hairGrain), 0.0, 1.0);
    float fullJaw = smoothstep(neckCutY - 0.004, neckCutY + 0.006, ny) *
                    cheekFeather *
                    smoothstep(0.006, 0.024, nz) * (1.0 - smoothstep(0.042, 0.048, ax)) *
                    (1.0 - lipMask * 0.96);

    float areaMask = 0.0;
    float density = 0.0;
    if (uFacialHairMode < 1.5) {
      // 3-Day Stubble
      areaMask = clamp(max(stache, max(mouthConnector * 0.45, max(chinBeard, fullJaw))), 0.0, 1.0);
      density = 0.50 * (0.35 + 0.65 * hairGrain);
    } else if (uFacialHairMode < 2.5) {
      // Goatee + Stache connected cleanly around mouth corners
      areaMask = clamp(max(stache, max(mouthConnector * 0.65, chinBeard)), 0.0, 1.0);
      density = 0.86 * (0.70 + 0.30 * hairGrain);
    } else {
      // Boxed Pro Beard
      areaMask = clamp(max(stache, max(mouthConnector * 0.72, max(chinBeard, fullJaw))), 0.0, 1.0);
      density = 0.90 * (0.76 + 0.24 * hairGrain);
    }
    // Linear-space hair shade (0.014 linear ~= rich dark espresso/black in sRGB, not washed-out grey)
    vec3 safeBeardHair = max(mix(uHairColor, uBrowColor, 0.45), vec3(0.012));
    vec3 beardShade = safeBeardHair * (0.82 + 0.28 * hairGrain);
    skinCol = mix(skinCol, beardShade, areaMask * density);
  }

  // Scalp hair recoloring + clean barbershop fade blending into skin
  float scalpStrandLuma = clamp((origLum - 0.06) / 0.34, 0.28, 1.15);
  float buzzNoise = texture2D(uFollicleTex, vec2((vHeadBindPos.x + nz) * 44.0, ny * 54.0)).r;
  vec3 hairBaseCol = uHairColor * mix(0.66, 1.18, scalpStrandLuma);
  vec3 fadedBuzzCol = mix(skinCol, hairBaseCol, (0.22 + 0.58 * buzzNoise));
  float fadeBlend = clamp(fadeZone * uFadeStrength + crownBuzzCut, 0.0, 0.94);
  vec3 scalpCol = mix(hairBaseCol, fadedBuzzCol, fadeBlend);

  // Subtle ambient hairline soften so edge melts into forehead skin naturally
  diffuseColor.rgb = mix(skinCol, scalpCol, scalpMask);
}`
      );
  };
  mat.needsUpdate = true;
}

/**
 * Crisp realistic iris color tinting for AvatarLeftEyeball & AvatarRightEyeball.
 * Preserves dark central pupil, limbal border, radial iris fibers, and white sclera.
 */
export function applyBadmintonEyeShader(
  mat: THREE.MeshStandardMaterial,
  u: CharacterAppearanceUniforms['eyes']
): void {
  mat.customProgramCacheKey = () => 'apex_badminton_eye_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uEyeColor = u.uEyeColor;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uEyeColor;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  vec2 eyeUv = fract(vMapUv);
  // Iris center measured from AvatarEyeball front pole UV
  float dist = length(eyeUv - vec2(0.495, 0.578));
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  // Annular iris zone excluding deep pupil (<0.036) & bright sclera (>0.118 or high lum)
  float irisRing = smoothstep(0.034, 0.052, dist) * (1.0 - smoothstep(0.095, 0.120, dist));
  float nonSclera = 1.0 - smoothstep(0.48, 0.66, lum);
  float notPupil = smoothstep(0.06, 0.16, lum);
  float mask = irisRing * nonSclera * notPupil;
  float fiberContrast = clamp((lum - 0.12) / 0.36, 0.42, 1.45);
  vec3 tintedIris = uEyeColor * mix(0.68, 1.65, fiberContrast);
  // Subtle dark limbal ring near outer iris edge
  float limbal = smoothstep(0.082, 0.105, dist) * (1.0 - smoothstep(0.105, 0.122, dist));
  tintedIris *= mix(1.0, 0.52, limbal);
  diffuseColor.rgb = mix(diffuseColor.rgb, tintedIris, mask * 0.92);
}`
      );
  };
  mat.needsUpdate = true;
}

// ---------- CONFORMAL 3D SKULL-FITTED HAIR ENGINE ----------

interface SkullGrid {
  nTheta: number;
  nPhi: number;
  minPhi: number;
  maxPhi: number;
  center: THREE.Vector3;
  radii: Float32Array;
  normals: Float32Array;
}

const skullGridCache = new WeakMap<THREE.BufferGeometry, SkullGrid>();

function getOrBuildSkullGrid(headGeom: THREE.BufferGeometry, nativeH: number): SkullGrid {
  const existing = skullGridCache.get(headGeom);
  if (existing) return existing;

  headGeom.computeBoundingBox();
  const bb = headGeom.boundingBox!;
  const center = new THREE.Vector3(
    (bb.min.x + bb.max.x) * 0.5,
    bb.min.y + (bb.max.y - bb.min.y) * 0.55,
    (bb.min.z + bb.max.z) * 0.5 - 0.012 * nativeH
  );

  const nTheta = 96;
  const nPhi = 48;
  const minPhi = -0.32;
  const maxPhi = Math.PI * 0.5;
  const count = nTheta * nPhi;
  const radii = new Float32Array(count);
  const normals = new Float32Array(count * 3);

  const posAttr = headGeom.attributes.position as THREE.BufferAttribute;
  const normAttr = headGeom.attributes.normal as THREE.BufferAttribute;
  const index = headGeom.getIndex();

  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();
  const vp = new THREE.Vector3();
  const np = new THREE.Vector3();

  const recordSample = (p: THREE.Vector3, n: THREE.Vector3) => {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const dz = p.z - center.z;
    const r = Math.hypot(dx, dy, dz);
    if (r < 0.04 * nativeH) return;
    const phi = Math.asin(Math.max(-1, Math.min(1, dy / r)));
    if (phi < minPhi) return;
    let theta = Math.atan2(dx, dz); // 0 = front (+Z), +/-PI = back (-Z)
    if (theta < 0) theta += Math.PI * 2;

    const it = Math.min(nTheta - 1, Math.max(0, Math.floor((theta / (Math.PI * 2)) * nTheta)));
    const ip = Math.min(nPhi - 1, Math.max(0, Math.floor(((phi - minPhi) / (maxPhi - minPhi)) * nPhi)));
    const cell = ip * nTheta + it;
    if (r > radii[cell]) {
      radii[cell] = r;
      normals[cell * 3] = n.x;
      normals[cell * 3 + 1] = n.y;
      normals[cell * 3 + 2] = n.z;
    }
  };

  const triCount = index ? index.count / 3 : posAttr.count / 3;
  for (let t = 0; t < triCount; t++) {
    const ia = index ? index.getX(t * 3) : t * 3;
    const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    va.fromBufferAttribute(posAttr, ia);
    vb.fromBufferAttribute(posAttr, ib);
    vc.fromBufferAttribute(posAttr, ic);
    if (va.y < center.y - 0.07 * nativeH && vb.y < center.y - 0.07 * nativeH && vc.y < center.y - 0.07 * nativeH) {
      continue;
    }
    na.fromBufferAttribute(normAttr, ia);
    nb.fromBufferAttribute(normAttr, ib);
    nc.fromBufferAttribute(normAttr, ic);

    // 6-point barycentric sampling per triangle so no cell has gaps
    const weights: [number, number, number][] = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      [0.5, 0.5, 0],
      [0, 0.5, 0.5],
      [0.334, 0.333, 0.333],
    ];
    for (const [wa, wb, wc] of weights) {
      vp.set(
        va.x * wa + vb.x * wb + vc.x * wc,
        va.y * wa + vb.y * wb + vc.y * wc,
        va.z * wa + vb.z * wb + vc.z * wc
      );
      np.set(
        na.x * wa + nb.x * wb + nc.x * wc,
        na.y * wa + nb.y * wb + nc.y * wc,
        na.z * wa + nb.z * wb + nc.z * wc
      ).normalize();
      recordSample(vp, np);
    }
  }

  // Fill any sparse pole/edge cells & apply gentle smoothing so the cap hugs the skull like a second skin
  const defaultR = 0.052 * nativeH;
  for (let pass = 0; pass < 3; pass++) {
    const nextR = new Float32Array(radii);
    const nextN = new Float32Array(normals);
    for (let ip = 0; ip < nPhi; ip++) {
      for (let it = 0; it < nTheta; it++) {
        const idx = ip * nTheta + it;
        let sumR = 0;
        let cnt = 0;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (let dp = -1; dp <= 1; dp++) {
          const p2 = Math.max(0, Math.min(nPhi - 1, ip + dp));
          for (let dt = -1; dt <= 1; dt++) {
            const t2 = (it + dt + nTheta) % nTheta;
            const nIdx = p2 * nTheta + t2;
            if (radii[nIdx] > 0) {
              const w = dp === 0 && dt === 0 ? 3 : 1;
              sumR += radii[nIdx] * w;
              nx += normals[nIdx * 3] * w;
              ny += normals[nIdx * 3 + 1] * w;
              nz += normals[nIdx * 3 + 2] * w;
              cnt += w;
            }
          }
        }
        if (radii[idx] <= 0 && cnt > 0) {
          nextR[idx] = sumR / cnt;
        } else if (cnt > 0 && pass > 0) {
          // Never smooth downward below actual outer vertex radius so hair caps never sink into skull
          nextR[idx] = Math.max(radii[idx], radii[idx] * 0.55 + (sumR / cnt) * 0.45);
        } else if (cnt === 0) {
          nextR[idx] = defaultR;
        }
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-4) {
          nextN[idx * 3] = nx / nLen;
          nextN[idx * 3 + 1] = ny / nLen;
          nextN[idx * 3 + 2] = nz / nLen;
        }
      }
    }
    radii.set(nextR);
    normals.set(nextN);
  }

  const grid: SkullGrid = { nTheta, nPhi, minPhi, maxPhi, center, radii, normals };
  skullGridCache.set(headGeom, grid);
  return grid;
}

function sampleSkullPoint(
  grid: SkullGrid,
  thetaSigned: number, // -PI..PI where 0 is front (+Z)
  phi: number,
  headBonePos: THREE.Vector3,
  outwardOffset: number,
  targetPos: THREE.Vector3,
  targetNorm: THREE.Vector3
): void {
  let th = thetaSigned % (Math.PI * 2);
  if (th < 0) th += Math.PI * 2;
  const ft = (th / (Math.PI * 2)) * grid.nTheta;
  const clampedPhi = Math.max(grid.minPhi, Math.min(grid.maxPhi, phi));
  const fp = ((clampedPhi - grid.minPhi) / (grid.maxPhi - grid.minPhi)) * (grid.nPhi - 1);

  const it0 = Math.floor(ft) % grid.nTheta;
  const it1 = (it0 + 1) % grid.nTheta;
  const tx = ft - Math.floor(ft);

  const ip0 = Math.min(grid.nPhi - 1, Math.max(0, Math.floor(fp)));
  const ip1 = Math.min(grid.nPhi - 1, ip0 + 1);
  const py = fp - ip0;

  const sampleR = (ip: number, it: number) => grid.radii[ip * grid.nTheta + it];
  const r0 = sampleR(ip0, it0) * (1 - tx) + sampleR(ip0, it1) * tx;
  const r1 = sampleR(ip1, it0) * (1 - tx) + sampleR(ip1, it1) * tx;
  const r = r0 * (1 - py) + r1 * py;

  const sx = Math.sin(thetaSigned);
  const cz = Math.cos(thetaSigned);
  const cPhi = Math.cos(clampedPhi);
  const sPhi = Math.sin(clampedPhi);

  // Direction vector from cranial center in head-bone local coordinates
  targetNorm.set(sx * cPhi, sPhi, cz * cPhi).normalize();

  targetPos
    .set(
      grid.center.x - headBonePos.x + targetNorm.x * (r + outwardOffset),
      grid.center.y - headBonePos.y + targetNorm.y * (r + outwardOffset),
      grid.center.z - headBonePos.z + targetNorm.z * (r + outwardOffset)
    );
}

/**
 * True anatomical hairline elevation phi(theta) measured on AvatarHead from cranial center:
 * Forehead hairline sits at phi ~ 0.69 rad (~40 deg above eye horizon),
 * temples dip smoothly above ears (~0.50 rad), and occiput wraps cleanly down to nape (~-0.18 rad).
 */
function getHairlinePhi(theta: number): number {
  const absT = Math.abs(theta);
  const frontMask = Math.max(0, 1 - absT / 1.05);
  const sideDip = Math.exp(-Math.pow((absT - 1.25) / 0.45, 2)) * 0.14;
  const backDrop = Math.max(0, (absT - 1.65) / (Math.PI - 1.65)) * 0.72;
  const widowsPeak = Math.exp(-Math.pow(absT / 0.22, 2)) * 0.025;
  return 0.56 + frontMask * 0.15 - sideDip - backDrop - widowsPeak;
}

interface MergedAttrArrays {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

function appendConformalCap(
  out: MergedAttrArrays,
  grid: SkullGrid,
  headBonePos: THREE.Vector3,
  nativeH: number,
  thicknessFn: (theta: number, uVFrac: number) => number,
  colorShadeFn?: (theta: number, uVFrac: number) => [number, number, number],
  customHairlineFn?: (theta: number) => number
): void {
  const segT = 80;
  const segP = 28;
  const baseVert = out.pos.length / 3;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let ip = 0; ip <= segP; ip++) {
    const vFrac = ip / segP; // 0 = hairline root edge, 1 = crown apex
    for (let it = 0; it <= segT; it++) {
      const uFrac = it / segT;
      const theta = -Math.PI + uFrac * Math.PI * 2;
      const startPhi = customHairlineFn ? customHairlineFn(theta) : getHairlinePhi(theta);
      // Organic hairline micro-waviness so front edge breaks up naturally instead of looking ruler-straight
      const hairlineFeather = (Math.sin(theta * 19) * 0.011 + Math.cos(theta * 33) * 0.007) * (1 - vFrac);
      const phi = startPhi + hairlineFeather + (Math.PI * 0.495 - startPhi) * vFrac;

      // Smooth S-curve root ramp (0..0.34) eliminates abrupt horizontal forehead shelf shadows
      const tRamp = Math.min(1, vFrac / 0.34);
      const smoothRamp = tRamp * tRamp * (3 - 2 * tRamp);
      const rawThick = thicknessFn(theta, vFrac);
      const offset = rawThick * smoothRamp - (1 - smoothRamp) * 0.0005 * nativeH;

      sampleSkullPoint(grid, theta, phi, headBonePos, offset, p, n);
      out.pos.push(p.x, p.y, p.z);
      out.norm.push(n.x, n.y, n.z);
      out.uv.push(uFrac * 3.0, vFrac);

      // Subtle hairline root shadow softening into forehead scalp
      const rootAo = 0.80 + 0.20 * Math.min(1, vFrac * 2.2);
      const [cr, cg, cb] = colorShadeFn ? colorShadeFn(theta, vFrac) : [1, 1, 1];
      out.col.push(cr * rootAo, cg * rootAo, cb * rootAo);
    }
  }

  for (let ip = 0; ip < segP; ip++) {
    for (let it = 0; it < segT; it++) {
      const a = baseVert + ip * (segT + 1) + it;
      const b = a + 1;
      const c = a + (segT + 1);
      const d = c + 1;
      out.idx.push(a, b, c, b, d, c);
    }
  }
}

function buildGeometryFromArrays(a: MergedAttrArrays): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(a.norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(a.uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(a.col, 3));
  g.setIndex(a.idx);
  g.computeVertexNormals();
  return g;
}

function buildHairStyleMeshes(
  style: HairPreset['id'],
  grid: SkullGrid,
  headBonePos: THREE.Vector3,
  nativeH: number,
  capMat: THREE.MeshStandardMaterial,
  cardMat: THREE.MeshStandardMaterial,
  headbandMat: THREE.MeshStandardMaterial
): THREE.Group {
  const group = new THREE.Group();
  const m = nativeH / 1.957;

  const capArrays: MergedAttrArrays = { pos: [], norm: [], uv: [], col: [], idx: [] };
  const cardArrays: MergedAttrArrays = { pos: [], norm: [], uv: [], col: [], idx: [] };

  // Tight side-taper mask: keeps temples hugging barbershop fade while lifting volume purely on upper crown
  const sideHug = (theta: number) => {
    const absT = Math.abs(theta);
    // 1.0 across top/front-top (|theta|<0.65), tapering down tightly over ears & back-sides
    const sideDrop = Math.max(0, Math.min(1, (absT - 0.58) / 0.52));
    const backPartial = absT > 2.25 ? (absT - 2.25) / (Math.PI - 2.25) : 0;
    return 1 - sideDrop * (0.86 - 0.35 * backPartial);
  };

  // High athletic hairline keeping forehead open & natural
  const openHairline = (theta: number) => {
    const absT = Math.abs(theta);
    const frontOpen = Math.max(0, 1 - absT / 0.95);
    const templeRecess = Math.exp(-Math.pow((absT - 0.62) / 0.24, 2)) * 0.045;
    return getHairlinePhi(theta) + frontOpen * 0.035 + templeRecess;
  };

  if (style === 'buzz') {
    // Skin Fade Buzz uses AvatarHead's sculpted hair geometry + crisp shader skin-fade (zero z-fighting)
  } else if (style === 'crop') {
    // Tight barbershop drop-fade sides + short textured upper crop cleanly resting on upper forehead
    const cropHairline = (theta: number) => {
      const absT = Math.abs(theta);
      const frontFlat = Math.max(0, 1 - absT / 0.85);
      return getHairlinePhi(theta) - frontFlat * 0.045;
    };
    appendConformalCap(
      capArrays,
      grid,
      headBonePos,
      nativeH,
      (theta, vFrac) => {
        const crownFade = Math.pow(Math.max(0, (vFrac - 0.12) / 0.88), 0.72);
        const topProfile = sideHug(theta);
        const textureWaves =
          0.85 +
          0.18 * Math.sin(theta * 18 + vFrac * 12) +
          0.10 * Math.cos(theta * 31 - vFrac * 16);
        return (0.002 * m + 0.011 * m * crownFade * topProfile) * textureWaves;
      },
      (theta, vFrac) => {
        const w = 0.93 + 0.07 * Math.sin(theta * 18 + vFrac * 12);
        return [w, w, w];
      },
      cropHairline
    );
  } else if (style === 'quiff') {
    // Athletic Swept Quiff: open clean forehead hairline, brushed-up sculpted front crest & tight tapered sides
    appendConformalCap(
      capArrays,
      grid,
      headBonePos,
      nativeH,
      (theta, vFrac) => {
        const topProfile = sideHug(theta);
        const frontCrest = Math.exp(-Math.pow(theta - 0.10, 2) / 0.42);
        const verticalSweep = Math.sin(Math.min(1, vFrac / 0.85) * Math.PI * 0.88);
        const ridgeFlow = 1 + 0.14 * Math.cos((theta - vFrac * 0.35) * 24);
        const crownBase = Math.pow(Math.max(0, (vFrac - 0.08) / 0.92), 0.68);
        return (
          (0.002 * m +
            0.011 * m * crownBase * topProfile +
            0.019 * m * frontCrest * verticalSweep) *
          ridgeFlow
        );
      },
      (theta, vFrac) => {
        const ridge = 0.91 + 0.09 * Math.cos((theta - vFrac * 0.35) * 24);
        return [ridge, ridge, ridge];
      },
      openHairline
    );
  } else if (style === 'side-part') {
    // Classic Executive Tour Part: open hairline, sharp left part furrow (theta=-0.42), sleek swept wave to right
    appendConformalCap(
      capArrays,
      grid,
      headBonePos,
      nativeH,
      (theta, vFrac) => {
        const topProfile = sideHug(theta);
        const crownFade = Math.pow(Math.max(0, (vFrac - 0.10) / 0.90), 0.72);
        const partValley = 1 - 0.58 * Math.exp(-Math.pow((theta + 0.42) / 0.09, 2));
        const combOverSwell =
          theta > -0.40 && theta < 0.75
            ? 1.38 * Math.exp(-Math.pow((theta - 0.12) / 0.55, 2))
            : 0.78;
        const combGrooves = 1 + 0.09 * Math.sin((theta - vFrac * 0.45) * 28);
        return (0.002 * m + 0.0115 * m * crownFade * topProfile * combOverSwell) * partValley * combGrooves;
      },
      (theta) => {
        const partAo = 1 - 0.24 * Math.exp(-Math.pow((theta + 0.42) / 0.09, 2));
        return [partAo, partAo, partAo];
      },
      openHairline
    );
  } else if (style === 'flow-headband') {
    // Sleek fitted pro headband high across mid-upper forehead + rich swept-back wavy hair behind & above band
    const headbandHairline = (theta: number) => {
      const absT = Math.abs(theta);
      const bandTop = 0.68 - 0.76 * Math.pow(absT / Math.PI, 1.35);
      return Math.max(getHairlinePhi(theta) - 0.02, bandTop);
    };
    appendConformalCap(
      capArrays,
      grid,
      headBonePos,
      nativeH,
      (theta, vFrac) => {
        const topGrow = Math.pow(Math.max(0, (vFrac - 0.06) / 0.94), 0.65);
        const flowVolume = Math.abs(theta) < 0.95 ? 1.25 : 0.92;
        const waves =
          1 +
          0.16 * Math.cos(theta * 19 + vFrac * 6) +
          0.08 * Math.sin(vFrac * Math.PI * 5);
        return (0.003 * m + 0.014 * m * topGrow * flowVolume) * waves;
      },
      (theta, vFrac) => {
        const w = 0.90 + 0.10 * Math.cos(theta * 19 + vFrac * 6);
        return [w, w, w];
      },
      headbandHairline
    );

    // Slim, fitted tournament cloth headband high on forehead cleanly ABOVE eyebrows
    const hbArr: MergedAttrArrays = { pos: [], norm: [], uv: [], col: [], idx: [] };
    const hbSegT = 72;
    const hbSegP = 5;
    const p = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let ip = 0; ip <= hbSegP; ip++) {
      const vf = ip / hbSegP;
      const edgeBulge = Math.sin(vf * Math.PI) * 0.0014 * m + 0.0022 * m;
      for (let it = 0; it <= hbSegT; it++) {
        const uf = it / hbSegT;
        const theta = -Math.PI + uf * Math.PI * 2;
        const baseBandPhi = 0.56 - 0.72 * Math.pow(Math.abs(theta) / Math.PI, 1.35);
        const bandHeightPhi = 0.095;
        const phi = baseBandPhi + bandHeightPhi * vf;
        sampleSkullPoint(grid, theta, phi, headBonePos, edgeBulge, p, n);
        hbArr.pos.push(p.x, p.y, p.z);
        hbArr.norm.push(n.x, n.y, n.z);
        hbArr.uv.push(uf * 4, vf);
        hbArr.col.push(1, 1, 1);
      }
    }
    for (let ip = 0; ip < hbSegP; ip++) {
      for (let it = 0; it < hbSegT; it++) {
        const a = ip * (hbSegT + 1) + it;
        const b = a + 1;
        const c = a + (hbSegT + 1);
        const d = c + 1;
        hbArr.idx.push(a, b, c, b, d, c);
      }
    }
    const hbMesh = new THREE.Mesh(buildGeometryFromArrays(hbArr), headbandMat);
    hbMesh.name = 'HairHeadband';
    hbMesh.castShadow = true;
    hbMesh.receiveShadow = true;
    group.add(hbMesh);
  } else if (style === 'curly-fade') {
    // Tight faded sides + pronounced sculpted multi-octave 3D crown curl puffs
    const curlyHairline = (theta: number) => {
      const absT = Math.abs(theta);
      return getHairlinePhi(theta) + Math.max(0, 1 - absT / 0.95) * 0.035;
    };
    appendConformalCap(
      capArrays,
      grid,
      headBonePos,
      nativeH,
      (theta, vFrac) => {
        const topMask = Math.pow(Math.max(0, (vFrac - 0.10) / 0.90), 0.62);
        const sideDrop = Math.pow(sideHug(theta), 1.35);
        const c1 = Math.sin(theta * 11 + vFrac * 15) * Math.cos(theta * 9 - vFrac * 13);
        const c2 = Math.cos(theta * 21 - vFrac * 21) * Math.sin(theta * 16 + vFrac * 17);
        const curlDome = Math.max(0, 0.42 + 0.58 * (c1 * 0.65 + c2 * 0.35));
        return (0.0015 * m + 0.006 * m * topMask * sideDrop) + 0.019 * m * topMask * sideDrop * curlDome;
      },
      (theta, vFrac) => {
        const c1 = Math.sin(theta * 11 + vFrac * 15) * Math.cos(theta * 9 - vFrac * 13);
        const ao = 0.78 + 0.26 * c1;
        return [ao, ao, ao];
      },
      curlyHairline
    );
  }

  // Subtle unused placeholder reference kept clean for material signature symmetry
  void cardArrays;
  void cardMat;

  if (capArrays.pos.length > 0) {
    const capMesh = new THREE.Mesh(buildGeometryFromArrays(capArrays), capMat);
    capMesh.name = `HairCap_${style}`;
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    group.add(capMesh);
  }

  if (cardArrays.pos.length > 0) {
    const cardsMesh = new THREE.Mesh(buildGeometryFromArrays(cardArrays), cardMat);
    cardsMesh.name = `HairStrands_${style}`;
    cardsMesh.castShadow = false; // alpha-tested wispy strands keep soft shadow-free crown
    cardsMesh.receiveShadow = true;
    group.add(cardsMesh);
  }

  return group;
}

export interface ConformalHairInstance {
  root: THREE.Group;
  capMaterial: THREE.MeshStandardMaterial;
  cardMaterial: THREE.MeshStandardMaterial;
  headbandMaterial: THREE.MeshStandardMaterial;
  applyLoadout: (loadout: CharacterLoadout) => void;
}

const hairStyleTemplateCache = new WeakMap<
  THREE.BufferGeometry,
  Map<HairPreset['id'], THREE.Group>
>();

export function buildConformalHairSystem(
  headGeom: THREE.BufferGeometry | undefined,
  nativeH: number,
  headBonePos: THREE.Vector3
): ConformalHairInstance | undefined {
  if (!headGeom) return undefined;
  const grid = getOrBuildSkullGrid(headGeom, nativeH);
  const textures = getHairTextures();

  const capMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#17181c'),
    map: textures.capMap,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    roughness: 0.56,
    metalness: 0.04,
    envMapIntensity: 0.45,
  });

  const cardMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#17181c'),
    map: textures.cardMap,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    vertexColors: true,
    alphaTest: 0.24,
    side: THREE.DoubleSide,
    roughness: 0.50,
    metalness: 0.05,
    envMapIntensity: 0.48,
  });

  const headbandMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#111827'),
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });

  const root = new THREE.Group();
  root.name = 'ConformalHairRoot';

  const styleGroups = new Map<HairPreset['id'], THREE.Group>();
  let templateMap = hairStyleTemplateCache.get(headGeom);
  if (!templateMap) {
    templateMap = new Map();
    for (const preset of HAIR_CATALOG) {
      templateMap.set(
        preset.id,
        buildHairStyleMeshes(preset.id, grid, headBonePos, nativeH, capMaterial, cardMaterial, headbandMaterial)
      );
    }
    hairStyleTemplateCache.set(headGeom, templateMap);
  }

  for (const preset of HAIR_CATALOG) {
    const srcGroup = templateMap.get(preset.id)!;
    const instGroup = new THREE.Group();
    instGroup.name = `HairStyle_${preset.id}`;
    srcGroup.children.forEach((child) => {
      const m = child as THREE.Mesh;
      const mat = m.name.includes('Headband')
        ? headbandMaterial
        : m.name.includes('HairStrands')
          ? cardMaterial
          : capMaterial;
      const cloneMesh = new THREE.Mesh(m.geometry, mat);
      cloneMesh.name = m.name;
      cloneMesh.castShadow = m.castShadow;
      cloneMesh.receiveShadow = m.receiveShadow;
      instGroup.add(cloneMesh);
    });
    instGroup.visible = false;
    root.add(instGroup);
    styleGroups.set(preset.id, instGroup);
  }

  const applyLoadout = (loadout: CharacterLoadout) => {
    const styleId = normalizeHairStyleId(loadout.hairStyle);
    for (const [id, grp] of styleGroups) {
      grp.visible = id === styleId;
    }
    const hairCol = new THREE.Color(loadout.hairColor || '#17181c');
    // Slightly lift luminance floor on hairCard/cap albedo multiplier so jet black keeps subtle specular strand detail
    const hsl = { h: 0, s: 0, l: 0 };
    hairCol.getHSL(hsl);
    if (hsl.l < 0.14) {
      hairCol.setHSL(hsl.h, hsl.s, 0.14);
    }
    capMaterial.color.copy(hairCol);
    cardMaterial.color.copy(hairCol);
    headbandMaterial.color.set(loadout.jerseyColor || '#1646b8').lerp(new THREE.Color('#0f172a'), 0.45);
  };

  return {
    root,
    capMaterial,
    cardMaterial,
    headbandMaterial,
    applyLoadout,
  };
}
