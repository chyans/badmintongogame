import * as THREE from 'three';
import { OUTFIT_CATALOG } from '@shared/constants.ts';
import { drawCountryFlagCanvas, getCountryByCode } from '@shared/countries.ts';
import type { CharacterLoadout } from '@shared/types.ts';

/**
 * Shared normalized bind-space Y coordinates (fraction of character height h)
 * used by both HumanoidAutoRig geometry sculpting and BadmintonAttire fragment shaders.
 */
export const ATTIRE_HEIGHTS = {
  /** Athletic above-knee BWF badminton shorts hem (~9 cm above knee joint center 0.279) */
  SHORTS_HEM_NY: 0.332,
  /** Classic pro BWF crew sock top cuff (lower-mid calf, ~14 cm above shoe collar) */
  SOCK_TOP_NY: 0.142,
} as const;

export interface BadmintonAttireUniforms {
  jersey: {
    uPrimary: { value: THREE.Color };
    uDark: { value: THREE.Color };
    uAccent: { value: THREE.Color };
    uTrim: { value: THREE.Color };
    uBackBadgeTex: { value: THREE.Texture };
    uChestFlagTex: { value: THREE.Texture };
    _badgeSig?: string;
  };
  bottom: {
    uShortsPrimary: { value: THREE.Color };
    uShortsAccent: { value: THREE.Color };
    uShortsTrim: { value: THREE.Color };
    uSkinColor: { value: THREE.Color };
    uSockBase: { value: THREE.Color };
    uSockStripe1: { value: THREE.Color };
    uSockStripe2: { value: THREE.Color };
  };
  shoes: {
    uShoePrimary: { value: THREE.Color };
    uShoeAccent: { value: THREE.Color };
    uShoeTeam: { value: THREE.Color };
  };
}

function createEmptyBadgeTexture(): THREE.DataTexture {
  const data = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function createBackJerseyBadgeTexture(countryCode: string, playerName: string): THREE.Texture {
  if (typeof document === 'undefined') return createEmptyBadgeTexture();
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  const country = getCountryByCode(countryCode);
  const labelName = (playerName || 'PLAYER 1').trim().toUpperCase().slice(0, 16);

  // Clean athlete surname / username printed boldly across upper back shoulders
  ctx.font = '900 44px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(10, 14, 22, 0.72)';
  ctx.strokeText(labelName, 256, 56, 470);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(labelName, 256, 56, 470);

  // Centered crisp National Flag + Country Code badge right below name (just like BWF tournament jerseys!)
  const flagW = 104;
  const flagH = 68;
  const badgeTotalW = 240;
  const startX = (512 - badgeTotalW) / 2;
  const flagY = 108;

  // Subtle dark frosted athletic plate behind flag + country code for max contrast on any jersey
  ctx.fillStyle = 'rgba(12, 16, 24, 0.58)';
  ctx.fillRect(startX - 10, flagY - 8, badgeTotalW + 20, flagH + 16);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 2;
  ctx.strokeRect(startX - 10, flagY - 8, badgeTotalW + 20, flagH + 16);

  drawCountryFlagCanvas(ctx, country.code, startX, flagY, flagW, flagH);

  // Bold 3-letter country code beside flag
  ctx.font = '900 50px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(10, 14, 22, 0.78)';
  ctx.lineWidth = 5;
  ctx.strokeText(country.code, startX + flagW + 18, flagY + flagH * 0.5 + 2, 118);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(country.code, startX + flagW + 18, flagY + flagH * 0.5 + 2, 118);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createChestFlagTexture(countryCode: string): THREE.Texture {
  if (typeof document === 'undefined') return createEmptyBadgeTexture();
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 112;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 160, 112);

  // Clean crisp woven border + country flag patch
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  ctx.fillRect(4, 4, 152, 104);
  drawCountryFlagCanvas(ctx, countryCode, 8, 8, 144, 96);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export function createAttireUniforms(): BadmintonAttireUniforms {
  return {
    jersey: {
      uPrimary: { value: new THREE.Color('#1a46b8') },
      uDark: { value: new THREE.Color('#0c1424') },
      uAccent: { value: new THREE.Color('#38bdf8') },
      uTrim: { value: new THREE.Color('#e8eef6') },
      uBackBadgeTex: { value: createEmptyBadgeTexture() },
      uChestFlagTex: { value: createEmptyBadgeTexture() },
      _badgeSig: '',
    },
    bottom: {
      uShortsPrimary: { value: new THREE.Color('#111827') },
      uShortsAccent: { value: new THREE.Color('#38bdf8') },
      uShortsTrim: { value: new THREE.Color('#e6ecf4') },
      // Warm natural athletic skin default; refined automatically from AvatarBody diffuse map at runtime
      uSkinColor: { value: new THREE.Color('#c89372') },
      uSockBase: { value: new THREE.Color('#e8edf3') },
      uSockStripe1: { value: new THREE.Color('#1a46b8') },
      uSockStripe2: { value: new THREE.Color('#38bdf8') },
    },
    shoes: {
      uShoePrimary: { value: new THREE.Color('#e8edf3') },
      uShoeAccent: { value: new THREE.Color('#38bdf8') },
      uShoeTeam: { value: new THREE.Color('#1a46b8') },
    },
  };
}

/**
 * Samples the average linear skin color from the character's AvatarBody / AvatarHead diffuse map
 * so the sculpted bare knees and calves match the forearms seamlessly under stadium lighting.
 */
export function sampleAverageSkinColor(
  skinMaterials: THREE.MeshStandardMaterial[]
): THREE.Color | null {
  if (typeof document === 'undefined') return null;

  for (const mat of skinMaterials) {
    const tex = mat.map;
    const img = tex?.image as
      | HTMLImageElement
      | HTMLCanvasElement
      | ImageBitmap
      | undefined;
    if (!img) continue;
    const w = 'width' in img ? img.width : 0;
    const h = 'height' in img ? img.height : 0;
    if (w < 8 || h < 8) continue;

    try {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) continue;
      ctx.drawImage(img as CanvasImageSource, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 200) continue;
        // Filter to warm natural skin pixels (ignore dark UV gutter padding or specular white)
        if (r > 95 && r < 248 && g > 60 && b > 40 && r > g + 6 && g >= b - 8) {
          sumR += r;
          sumG += g;
          sumB += b;
          count++;
        }
      }

      if (count >= 24) {
        const col = new THREE.Color();
        col.setRGB(
          (sumR / count) / 255,
          (sumG / count) / 255,
          (sumB / count) / 255,
          THREE.SRGBColorSpace
        );
        // Match the subtle 0.98 diffuse calibration applied to AvatarBody skin
        col.multiplyScalar(0.98);
        return col;
      }
    } catch {
      // Cross-origin or unloaded image fallback handled cleanly below
    }
  }
  return null;
}

/**
 * Resolves a cohesive BWF World Tour accent color from the loadout's jersey color
 * (matching OUTFIT_CATALOG when possible, or deriving a crisp athletic complement).
 */
export function resolveKitAccentColor(loadout: CharacterLoadout): THREE.Color {
  const jLower = loadout.jerseyColor.toLowerCase();
  const preset = OUTFIT_CATALOG.find(
    (p) => p.jerseyColor.toLowerCase() === jLower
  );
  if (preset) {
    return new THREE.Color(preset.accentColor);
  }
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(loadout.jerseyColor).getHSL(hsl);
  const accent = new THREE.Color();
  // Crisp athletic highlight accent harmonized with the jersey hue
  accent.setHSL((hsl.h + 0.04) % 1, Math.min(0.85, Math.max(0.45, hsl.s)), 0.64);
  return accent;
}

/**
 * Updates all shader uniforms and accessory materials to match a player's CharacterLoadout.
 */
export function syncAttireUniforms(
  uniforms: BadmintonAttireUniforms,
  loadout: CharacterLoadout,
  skinMaterials: THREE.MeshStandardMaterial[],
  sweatbandMaterials: THREE.MeshStandardMaterial[]
): void {
  const primary = new THREE.Color(loadout.jerseyColor);
  // Keep saturated colors grounded under indoor stadium ACES tone-mapping
  const primaryCalibrated = primary.clone().multiplyScalar(0.90);
  const darkPanel = primary.clone().lerp(new THREE.Color('#090e18'), 0.74);
  const accent = resolveKitAccentColor(loadout);
  const shorts = new THREE.Color(loadout.shortsColor);
  const shoe = new THREE.Color(loadout.shoeColor);

  // Jersey
  uniforms.jersey.uPrimary.value.copy(primaryCalibrated);
  uniforms.jersey.uDark.value.copy(darkPanel);
  uniforms.jersey.uAccent.value.copy(accent);
  uniforms.jersey.uTrim.value.set('#e8eef6');

  const countryCode = (loadout.countryCode || 'INT').trim().toUpperCase();
  const displayName = (loadout.displayName || 'PLAYER').trim();
  const badgeSig = `${countryCode}|${displayName}`;
  if (uniforms.jersey._badgeSig !== badgeSig) {
    uniforms.jersey._badgeSig = badgeSig;
    uniforms.jersey.uBackBadgeTex.value?.dispose();
    uniforms.jersey.uChestFlagTex.value?.dispose();
    uniforms.jersey.uBackBadgeTex.value = createBackJerseyBadgeTexture(countryCode, displayName);
    uniforms.jersey.uChestFlagTex.value = createChestFlagTexture(countryCode);
  }

  // Shorts + bare legs + crew socks
  uniforms.bottom.uShortsPrimary.value.copy(shorts);
  uniforms.bottom.uShortsAccent.value.copy(accent);
  uniforms.bottom.uShortsTrim.value.set('#e5ecf4');
  uniforms.bottom.uSockBase.value.set('#e6ebf2');
  uniforms.bottom.uSockStripe1.value.copy(primaryCalibrated);
  uniforms.bottom.uSockStripe2.value.copy(accent);

  const sampledSkin = sampleAverageSkinColor(skinMaterials);
  const customSkinHex = (loadout.skinTone || '#e0a984').toLowerCase();
  if (sampledSkin && customSkinHex === '#e0a984') {
    uniforms.bottom.uSkinColor.value.copy(sampledSkin);
  } else if (sampledSkin && loadout.skinTone) {
    const baseRef = new THREE.Color('#e0a984');
    const chosen = new THREE.Color(loadout.skinTone);
    uniforms.bottom.uSkinColor.value.setRGB(
      Math.min(1, sampledSkin.r * (chosen.r / Math.max(0.15, baseRef.r))),
      Math.min(1, sampledSkin.g * (chosen.g / Math.max(0.15, baseRef.g))),
      Math.min(1, sampledSkin.b * (chosen.b / Math.max(0.15, baseRef.b)))
    );
  } else if (loadout.skinTone) {
    uniforms.bottom.uSkinColor.value.set(loadout.skinTone).multiplyScalar(0.94);
  }

  // Court shoes
  uniforms.shoes.uShoePrimary.value.copy(shoe).multiplyScalar(0.94);
  uniforms.shoes.uShoeAccent.value.copy(accent);
  uniforms.shoes.uShoeTeam.value.copy(primaryCalibrated);

  // Terry wrist sweatband: crisp team/dark athletic band with subtle accent tone
  for (let i = 0; i < sweatbandMaterials.length; i++) {
    const m = sweatbandMaterials[i];
    if (m.name === 'sweatband_stripe') {
      m.color.copy(accent);
    } else {
      // Dark athletic sweatband for light kits, crisp dark-navy/primary blend for colored kits
      m.color.copy(primaryCalibrated).lerp(new THREE.Color('#101724'), 0.42);
    }
    m.roughness = 0.94;
    m.metalness = 0.0;
    m.envMapIntensity = 0.35;
    m.needsUpdate = true;
  }
}

/**
 * Applies a crisp bind-space BWF Pro Badminton Jersey shader to outfit_top.
 * Preserves the GLB's sculpted cloth creases, normalMap, and fabric bump while painting
 * razor-sharp athletic V-neck collar, shoulder yoke, diagonal chest slash, sleeve cuffs,
 * breathable dark side gussets, and a pro back-of-jersey tournament motif.
 */
export function applyBadmintonJerseyShader(
  mat: THREE.MeshStandardMaterial,
  u: BadmintonAttireUniforms['jersey']
): void {
  mat.customProgramCacheKey = () => 'apex_badminton_jersey_v4';
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPrimary = u.uPrimary;
    shader.uniforms.uDark = u.uDark;
    shader.uniforms.uAccent = u.uAccent;
    shader.uniforms.uTrim = u.uTrim;
    shader.uniforms.uBackBadgeTex = u.uBackBadgeTex;
    shader.uniforms.uChestFlagTex = u.uChestFlagTex;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aBindPos;
varying vec3 vBindPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = aBindPos;
{
  // Smoothly lift collarbone/neckline vertices slightly outward so body neck skin never pokes through
  float collarLiftMask = smoothstep(0.768, 0.805, aBindPos.y) * (1.0 - smoothstep(0.068, 0.115, abs(aBindPos.x)));
  if (collarLiftMask > 0.001) {
    vec3 radial = normalize(vec3(aBindPos.x, 0.18, aBindPos.z + 0.004));
    transformed += radial * (0.0075 * collarLiftMask);
  }
}`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBindPos;
uniform vec3 uPrimary;
uniform vec3 uDark;
uniform vec3 uAccent;
uniform vec3 uTrim;
uniform sampler2D uBackBadgeTex;
uniform sampler2D uChestFlagTex;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  float nx = vBindPos.x;
  float ny = vBindPos.y;
  float nz = vBindPos.z;
  float ax = abs(nx);

  // Clean natural fabric fold shading without darkening the jersey
  float origLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float foldShade = mix(0.86, 1.05, smoothstep(0.06, 0.60, origLum));

  // Fine breathable athletic knit texture
  float knit = 0.992 + 0.008 * sin(nx * 440.0) * sin(ny * 440.0);
  vec3 col = uPrimary * knit;

  // 1. Sleek tonal side contour panels (clean V-taper silhouette)
  float sideMask = smoothstep(0.080, 0.090, ax) * (1.0 - smoothstep(0.715, 0.742, ny)) * (1.0 - smoothstep(0.038, 0.050, abs(nz)));
  col = mix(col, mix(uPrimary, uDark, 0.52), sideMask);

  // 2. Clean tailored collar rim along the actual physical neckline (no fake floating lines)
  float neckRim = smoothstep(0.792, 0.808, ny) * (1.0 - smoothstep(0.068, 0.086, ax));
  col = mix(col, uDark * 0.88, neckRim * 0.92);

  // 3. Clean front chest: subtle tonal upper-chest yoke + crisp left-chest National Flag patch
  float frontMask = smoothstep(-0.004, 0.018, nz);
  if (frontMask > 0.01) {
    float torsoMask = 1.0 - smoothstep(0.095, 0.112, ax);
    float upperYoke = smoothstep(0.758, 0.772, ny) * torsoMask;

    vec3 frontCol = col;
    frontCol = mix(frontCol, mix(uPrimary, uDark, 0.34), upperYoke);

    // Crisp left-chest National Flag patch
    float uChest = (nx - 0.025) / 0.042;
    float vChest = (ny - 0.706) / 0.028;
    if (uChest > 0.0 && uChest < 1.0 && vChest > 0.0 && vChest < 1.0) {
      vec4 chestPatch = texture2D(uChestFlagTex, vec2(uChest, vChest));
      frontCol = mix(frontCol, chestPatch.rgb, chestPatch.a);
    }

    col = mix(col, frontCol, frontMask);
  }

  // 4. Clean back of jersey: uncluttered surface with crisp Player Name + Country Flag
  float backMask = smoothstep(0.004, -0.018, nz);
  if (backMask > 0.01) {
    vec3 backCol = col;
    float backTorso = 1.0 - smoothstep(0.095, 0.115, ax);

    // Crisp Athlete Name + National Flag + Country Code printed cleanly onto upper back
    float uBack = (0.096 - nx) / 0.192;
    float vBack = (ny - 0.635) / 0.118;
    if (uBack > 0.0 && uBack < 1.0 && vBack > 0.0 && vBack < 1.0) {
      vec4 backBadge = texture2D(uBackBadgeTex, vec2(uBack, vBack));
      backCol = mix(backCol, backBadge.rgb, backBadge.a * backTorso);
    }

    col = mix(col, backCol, backMask);
  }

  // 5. Tailored short-sleeve cuff trim
  float sleeveCuff = smoothstep(0.172, 0.176, ax) * smoothstep(0.720, 0.735, ny);
  float sleevePipe = smoothstep(0.0026, 0.0008, abs(ax - 0.172)) * smoothstep(0.720, 0.735, ny);
  col = mix(col, uDark * 0.90, sleeveCuff * 0.88);
  col = mix(col, uAccent, sleevePipe * 0.65);

  // 6. Clean subtle lower hem
  float bottomHem = 1.0 - smoothstep(0.502, 0.508, ny);
  col = mix(col, mix(uPrimary, uDark, 0.30), bottomHem * 0.55);

  diffuseColor.rgb = col * foldShade;
}`
      );
  };
  mat.needsUpdate = true;
}

/**
 * Applies a pixel-sharp bind-space shader to outfit_bottom converting it into:
 *  1. Pro above-knee athletic badminton shorts (matte woven polyester + side contrast stripe + waistband)
 *  2. Smooth bare athletic knees & calves matching AvatarBody's skin tone (with trouser normalMap suppressed!)
 *  3. Crisp off-white pro BWF crew socks with dual team-accent cuff stripes
 */
export function applyBadmintonShortsAndLegsShader(
  mat: THREE.MeshStandardMaterial,
  u: BadmintonAttireUniforms['bottom']
): void {
  const hemY = ATTIRE_HEIGHTS.SHORTS_HEM_NY.toFixed(4);
  const sockY = ATTIRE_HEIGHTS.SOCK_TOP_NY.toFixed(4);

  mat.customProgramCacheKey = () => 'apex_badminton_shorts_legs_v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShortsPrimary = u.uShortsPrimary;
    shader.uniforms.uShortsAccent = u.uShortsAccent;
    shader.uniforms.uShortsTrim = u.uShortsTrim;
    shader.uniforms.uSkinColor = u.uSkinColor;
    shader.uniforms.uSockBase = u.uSockBase;
    shader.uniforms.uSockStripe1 = u.uSockStripe1;
    shader.uniforms.uSockStripe2 = u.uSockStripe2;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aBindPos;
varying vec3 vBindPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = aBindPos;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBindPos;
uniform vec3 uShortsPrimary;
uniform vec3 uShortsAccent;
uniform vec3 uShortsTrim;
uniform vec3 uSkinColor;
uniform vec3 uSockBase;
uniform vec3 uSockStripe1;
uniform vec3 uSockStripe2;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  float nx = vBindPos.x;
  float ny = vBindPos.y;
  float nz = vBindPos.z;
  float ax = abs(nx);

  const float SHORTS_HEM = ${hemY};
  const float SOCK_TOP = ${sockY};

  float origLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float clothShade = mix(0.84, 1.05, smoothstep(0.05, 0.58, origLum));

  // Crisp anti-aliased masks for the three zones
  float isShorts = smoothstep(SHORTS_HEM - 0.0022, SHORTS_HEM + 0.0022, ny);
  float isSock = 1.0 - smoothstep(SOCK_TOP - 0.0022, SOCK_TOP + 0.0022, ny);
  float isSkin = clamp((1.0 - isShorts) * (1.0 - isSock), 0.0, 1.0);

  // --- ZONE 1: Clean Tailored Pro Badminton Shorts ---
  vec3 shortsCol = uShortsPrimary;
  // Structured waistband
  float waist = smoothstep(0.538, 0.546, ny);
  shortsCol = mix(shortsCol, uShortsPrimary * 0.78, waist);
  // Sleek hairline outer-seam piping (clean minimal pro tour stripe)
  float seamLine = smoothstep(0.0038, 0.0010, abs(nz + 0.005)) * smoothstep(0.078, 0.088, ax);
  float stripeV = smoothstep(SHORTS_HEM + 0.010, SHORTS_HEM + 0.016, ny) * (1.0 - smoothstep(0.528, 0.538, ny));
  shortsCol = mix(shortsCol, uShortsAccent, seamLine * stripeV * 0.78);
  // Crisp tailored hem edge
  float hemBand = smoothstep(SHORTS_HEM, SHORTS_HEM + 0.002, ny) * (1.0 - smoothstep(SHORTS_HEM + 0.006, SHORTS_HEM + 0.009, ny));
  shortsCol = mix(shortsCol, uShortsPrimary * 0.76, hemBand);
  shortsCol *= clothShade;

  // --- ZONE 2: Bare Athletic Knees & Calves (seamless match to forearms) ---
  // Natural soft cast-shadow occlusion right beneath the shorts cuff
  float underHemAO = mix(0.70, 1.0, smoothstep(0.0, 0.026, max(0.0, SHORTS_HEM - ny)));
  // Subtle sock-cuff contact AO right above SOCK_TOP
  float aboveSockAO = mix(0.86, 1.0, smoothstep(0.0, 0.010, max(0.0, ny - SOCK_TOP)));
  // Very subtle anatomical shading on knee/calf so legs look dimensional, not flat
  float skinShade = (0.95 + 0.05 * smoothstep(-0.04, 0.04, nz)) * underHemAO * aboveSockAO;
  vec3 skinCol = uSkinColor * skinShade;

  // --- ZONE 3: Pro BWF Ribbed Crew Socks ---
  float rib = 0.96 + 0.04 * sin(nx * 520.0 + nz * 520.0);
  vec3 sockCol = uSockBase * rib;
  // Subtle ribbed cuff top shading
  float cuffShade = mix(0.86, 1.0, smoothstep(0.0, 0.008, max(0.0, SOCK_TOP - ny)));
  // Classic twin BWF team-accent stripes near top of crew sock
  float band1 = smoothstep(SOCK_TOP - 0.018, SOCK_TOP - 0.016, ny) * (1.0 - smoothstep(SOCK_TOP - 0.011, SOCK_TOP - 0.009, ny));
  float band2 = smoothstep(SOCK_TOP - 0.026, SOCK_TOP - 0.024, ny) * (1.0 - smoothstep(SOCK_TOP - 0.021, SOCK_TOP - 0.019, ny));
  sockCol = mix(sockCol, uSockStripe1, band1 * 0.94);
  sockCol = mix(sockCol, uSockStripe2, band2 * 0.92);
  sockCol *= cuffShade;

  diffuseColor.rgb = shortsCol * isShorts + skinCol * isSkin + sockCol * isSock;
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  const float SHORTS_HEM_R = ${hemY};
  const float SOCK_TOP_R = ${sockY};
  float isShortsR = smoothstep(SHORTS_HEM_R - 0.003, SHORTS_HEM_R + 0.003, vBindPos.y);
  float isSockR = 1.0 - smoothstep(SOCK_TOP_R - 0.003, SOCK_TOP_R + 0.003, vBindPos.y);
  float isSkinR = clamp((1.0 - isShortsR) * (1.0 - isSockR), 0.0, 1.0);
  roughnessFactor = 0.87 * isShortsR + 0.68 * isSkinR + 0.93 * isSockR;
}`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `vec3 apexGeoNormal = normal;
#include <normal_fragment_maps>
{
  const float SHORTS_HEM_N = ${hemY};
  const float SOCK_TOP_N = ${sockY};
  float isShortsN = smoothstep(SHORTS_HEM_N - 0.005, SHORTS_HEM_N + 0.003, vBindPos.y);
  float isSockN = 1.0 - smoothstep(SOCK_TOP_N - 0.003, SOCK_TOP_N + 0.005, vBindPos.y);
  float isSkinOrSock = 1.0 - isShortsN;
  // Suppress baggy trouser normal-map creases completely on bare calves & socks!
  normal = normalize(mix(normal, apexGeoNormal, clamp(isSkinOrSock * (0.96 - 0.12 * isSockN), 0.0, 1.0)));
}`
      );
  };
  mat.needsUpdate = true;
}

/**
 * Applies authentic indoor badminton court shoe styling (Yonex Power Cushion / Victor style):
 * non-marking amber gum-rubber outsole, crisp white EVA midsole, athletic upper & lateral claw accent.
 */
export function applyBadmintonShoesShader(
  mat: THREE.MeshStandardMaterial,
  u: BadmintonAttireUniforms['shoes']
): void {
  mat.customProgramCacheKey = () => 'apex_badminton_shoes_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShoePrimary = u.uShoePrimary;
    shader.uniforms.uShoeAccent = u.uShoeAccent;
    shader.uniforms.uShoeTeam = u.uShoeTeam;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec3 aBindPos;
varying vec3 vBindPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBindPos = aBindPos;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vBindPos;
uniform vec3 uShoePrimary;
uniform vec3 uShoeAccent;
uniform vec3 uShoeTeam;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
{
  float ny = vBindPos.y;
  float nz = vBindPos.z;
  float origLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float shoeShade = mix(0.76, 1.08, smoothstep(0.05, 0.62, origLum));

  // 1. Iconic non-marking natural gum-rubber indoor court outsole
  float gumSole = 1.0 - smoothstep(0.010, 0.014, ny);
  // 2. Cushioned matte off-white EVA midsole
  float midSole = smoothstep(0.010, 0.014, ny) * (1.0 - smoothstep(0.025, 0.029, ny));
  // 3. Breathable athletic upper
  float upper = smoothstep(0.025, 0.029, ny);

  vec3 gumCol = vec3(0.54, 0.30, 0.11); // rich non-marking court gum rubber (linear)
  vec3 midCol = vec3(0.78, 0.81, 0.85);
  // Heel stabilizer clip in team accent
  float heelClip = smoothstep(-0.010, -0.028, nz) * midSole;
  midCol = mix(midCol, uShoeTeam, heelClip * 0.85);

  vec3 upperCol = uShoePrimary;
  // Lateral dynamic badminton claw/chevron accent stripe on upper
  float claw = smoothstep(0.005, 0.001, abs((ny - 0.039) - (nz - 0.005) * 0.24)) * smoothstep(-0.04, 0.04, nz);
  float claw2 = smoothstep(0.004, 0.001, abs((ny - 0.046) - (nz - 0.005) * 0.24)) * smoothstep(-0.03, 0.035, nz);
  upperCol = mix(upperCol, uShoeTeam, claw * 0.90);
  upperCol = mix(upperCol, uShoeAccent, claw2 * 0.88);
  // Dark athletic padded collar lining at ankle opening
  float collar = smoothstep(0.055, 0.062, ny);
  upperCol = mix(upperCol, vec3(0.035, 0.045, 0.065), collar * 0.85);

  vec3 finalCol = gumCol * gumSole + midCol * midSole + upperCol * upper;
  diffuseColor.rgb = finalCol * shoeShade;
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  float gumR = 1.0 - smoothstep(0.010, 0.014, vBindPos.y);
  float midR = smoothstep(0.010, 0.014, vBindPos.y) * (1.0 - smoothstep(0.025, 0.029, vBindPos.y));
  roughnessFactor = mix(0.66, 0.56, gumR) + 0.08 * midR;
}`
      );
  };
  mat.needsUpdate = true;
}

/**
 * Builds a snug, rounded terry-cloth athletic wrist sweatband fitted to the racket wrist (foreArmR).
 * Scaled proportionally to nativeH (1.957m for promptplay-male-1717.glb).
 */
export function buildWristSweatbandMesh(
  nativeH: number,
  foreArmWorld: THREE.Vector3,
  handWorld: THREE.Vector3
): { group: THREE.Group; materials: THREE.MeshStandardMaterial[] } {
  const s = nativeH / 1.957;
  const group = new THREE.Group();
  group.name = 'pro_wrist_sweatband';

  // Sculpted plush terry-cloth cuff profile (LatheGeometry around +Y)
  const halfLen = 0.042 * s;
  const pts = [
    new THREE.Vector2(0.86, -halfLen),
    new THREE.Vector2(0.99, -halfLen * 0.82),
    new THREE.Vector2(1.03, -halfLen * 0.35),
    new THREE.Vector2(1.03, halfLen * 0.35),
    new THREE.Vector2(0.99, halfLen * 0.82),
    new THREE.Vector2(0.86, halfLen),
  ];
  const cuffGeo = new THREE.LatheGeometry(pts, 24);
  const mainMat = new THREE.MeshStandardMaterial({
    color: '#172544',
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  mainMat.name = 'sweatband_main';

  const cuffMesh = new THREE.Mesh(cuffGeo, mainMat);
  // Elliptical wrist fit matching measured right forearm cross-section (rY ≈ 0.0345, rZ ≈ 0.0445)
  cuffMesh.scale.set(0.0355 * s, 1, 0.0445 * s);
  cuffMesh.castShadow = true;
  cuffMesh.receiveShadow = true;
  group.add(cuffMesh);

  // Subtle central accent stripe woven around the terry sweatband
  const stripeGeo = new THREE.CylinderGeometry(1.038, 1.038, 0.011 * s, 24, 1, true);
  const stripeMat = new THREE.MeshStandardMaterial({
    color: '#38bdf8',
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  stripeMat.name = 'sweatband_stripe';
  const stripeMesh = new THREE.Mesh(stripeGeo, stripeMat);
  stripeMesh.scale.set(0.0355 * s, 1, 0.0445 * s);
  group.add(stripeMesh);

  // Position along distal forearm (~76% from elbow toward wrist) and align +Y axis along forearm bone
  const boneVec = handWorld.clone().sub(foreArmWorld);
  const dir = boneVec.clone().normalize();
  group.position.copy(boneVec).multiplyScalar(0.76);
  // Measured anatomical forearm center sits slightly forward (+Z) of the bone line near the wrist
  group.position.y += 0.004 * s;
  group.position.z -= 0.004 * s;
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

  return { group, materials: [mainMat, stripeMat] };
}
