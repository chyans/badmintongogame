import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { RACKET_CATALOG } from '@shared/constants.ts';
import type { CharacterLoadout, PlayerSimState, ShuttleSimState, Vec3 } from '@shared/types.ts';
import { AnimationController } from './animation/AnimationController.ts';
import type { LegIKMetrics } from './animation/IKSolvers.ts';
import { shortestAngleDiff } from './animation/PoseTypes.ts';
import {
  FORE_ARM_R_ORDER,
  RACKET_DIMS,
  UPPER_ARM_R_ORDER,
} from './animation/RacketKinematics.ts';
import { syncAttireUniforms } from './BadmintonAttire.ts';
import { syncAppearanceUniforms } from './CharacterAppearance.ts';
import { buildAutoRiggedInstance, type HumanoidBoneRig } from './HumanoidAutoRig.ts';

export const DEFAULT_CHARACTER_GLB = '/models/characters/promptplay-male-1717.glb';

const DEFAULT_IK_METRICS: LegIKMetrics = {
  thighLen: 0.46,
  shinLen: 0.44,
  footSoleHeight: 0.10,
  hipHalfWidth: 0.108,
  restHipY: 1.03,
  groundY: 0,
  scale: 0.92,
};

const gltfLoader = new GLTFLoader();
const glbCache = new Map<string, Promise<THREE.Group | null>>();

export function loadGlbTemplate(url: string): Promise<THREE.Group | null> {
  if (!glbCache.has(url)) {
    glbCache.set(
      url,
      new Promise((resolve) => {
        gltfLoader.load(
          url,
          (gltf) => resolve(gltf.scene),
          undefined,
          () => resolve(null)
        );
      })
    );
  }
  return glbCache.get(url)!;
}

let sharedFabricBumpTex: THREE.CanvasTexture | null = null;
let sharedGripWrapTex: THREE.CanvasTexture | null = null;

function getFabricBumpTexture(): THREE.CanvasTexture {
  if (sharedFabricBumpTex) return sharedFabricBumpTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 128, 128);
  // Breathable athletic polyester jersey micro-mesh weave
  for (let y = 0; y < 128; y += 4) {
    for (let x = 0; x < 128; x += 4) {
      const offset = (y % 8 === 0 ? 0 : 2);
      ctx.fillStyle = '#9e9e9e';
      ctx.fillRect((x + offset) % 128, y, 2, 2);
      ctx.fillStyle = '#626262';
      ctx.fillRect((x + offset + 2) % 128, y + 2, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  sharedFabricBumpTex = tex;
  return tex;
}

function getGripWrapTexture(): THREE.CanvasTexture {
  if (sharedGripWrapTex) return sharedGripWrapTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#a0a0a0';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#383838';
  ctx.lineWidth = 5;
  for (let i = -128; i < 256; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  sharedGripWrapTex = tex;
  return tex;
}

function buildBadmintonRacket(racketId: string): THREE.Group {
  const spec = RACKET_CATALOG.find((r) => r.id === racketId) ?? RACKET_CATALOG[0];
  const group = new THREE.Group();
  group.name = 'pro_badminton_racket';

  // Spiral-wrapped tacky polyurethane grip (matte realistic feel)
  const gripMat = new THREE.MeshStandardMaterial({
    color: spec.gripColor,
    roughness: 0.88,
    metalness: 0.02,
    bumpMap: getGripWrapTexture(),
    bumpScale: 0.0045,
    envMapIntensity: 0.45,
  });
  // Black grip-finishing tape & grommet strip rubber
  const tapeMat = new THREE.MeshStandardMaterial({
    color: '#11161f',
    roughness: 0.72,
    metalness: 0.05,
    envMapIntensity: 0.45,
  });
  // High-modulus satin carbon-graphite frame & shaft
  const shaftMat = new THREE.MeshPhysicalMaterial({
    color: spec.frameColor,
    roughness: 0.28,
    metalness: 0.44,
    clearcoat: 0.46,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.90,
  });
  // Anodized tournament metallic accent trim
  const accentMat = new THREE.MeshPhysicalMaterial({
    color: spec.accentColor,
    roughness: 0.30,
    metalness: 0.56,
    clearcoat: 0.38,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.92,
  });

  // Origin (y = 0) sits dead-center in the curled V-grip palm so the hand wraps naturally around
  // the handle while total racket length matches official 0.675m BWF regulation proportions!
  const buttCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0148, 0.0168, 0.014, 8),
    accentMat
  );
  buttCap.position.y = RACKET_DIMS.BUTT_Y + 0.007;
  group.add(buttCap);

  const gripLen = RACKET_DIMS.GRIP_TOP_Y - RACKET_DIMS.GRIP_BOTTOM_Y;
  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0126, 0.0144, gripLen, 16),
    gripMat
  );
  grip.position.y = RACKET_DIMS.GRIP_BOTTOM_Y + gripLen * 0.5;
  group.add(grip);

  // Finishing collar tape at top of grip
  const gripCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0122, 0.0130, 0.013, 14),
    tapeMat
  );
  gripCollar.position.y = RACKET_DIMS.GRIP_TOP_Y + 0.003;
  group.add(gripCollar);

  // Aerodynamic energy-boost cap / cone
  const coneLen = RACKET_DIMS.CONE_TOP_Y - RACKET_DIMS.GRIP_TOP_Y;
  const cone = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0048, 0.0120, coneLen, 14),
    accentMat
  );
  cone.position.y = RACKET_DIMS.GRIP_TOP_Y + coneLen * 0.5;
  group.add(cone);

  // Ultra-slim 7mm high-modulus graphite shaft
  const shaftLen = RACKET_DIMS.SHAFT_TOP_Y - RACKET_DIMS.CONE_TOP_Y;
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0035, 0.0040, shaftLen, 12),
    shaftMat
  );
  shaft.position.y = RACKET_DIMS.CONE_TOP_Y + shaftLen * 0.5;
  group.add(shaft);

  // Sleek metallic shaft branding band
  const shaftRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.00385, 0.00385, 0.044, 12),
    accentMat
  );
  shaftRing.position.y = RACKET_DIMS.CONE_TOP_Y + shaftLen * 0.34;
  group.add(shaftRing);

  // Sculpted built-in isometric T-joint
  const tJoint = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0095, 0.0052, 0.022, 12),
    shaftMat
  );
  tJoint.scale.set(1.25, 1.0, 0.72);
  tJoint.position.y = RACKET_DIMS.TJOINT_Y;
  group.add(tJoint);

  // Aerodynamic isometric oval carbon frame (0.198m W x 0.236m H, tip at +0.610m -> exact 0.675m!)
  const rxScale = RACKET_DIMS.FRAME_HALF_W / 0.1;
  const ryScale = RACKET_DIMS.FRAME_HALF_H / 0.1;
  const frameGeo = new THREE.TorusGeometry(0.1, 0.0056, 12, 44);
  const frame = new THREE.Mesh(frameGeo, shaftMat);
  frame.scale.set(rxScale, ryScale, 0.86);
  frame.position.y = RACKET_DIMS.SWEET_SPOT_Y;
  group.add(frame);

  // Crown 12-o'clock accent arc & dual 3/9-o'clock lateral stabilizer accent arcs
  const crownGeo = new THREE.TorusGeometry(0.1, 0.0061, 10, 20, Math.PI * 0.44);
  const crown = new THREE.Mesh(crownGeo, accentMat);
  crown.scale.set(rxScale, ryScale, 0.88);
  crown.rotation.z = Math.PI * 0.28;
  crown.position.y = RACKET_DIMS.SWEET_SPOT_Y;
  group.add(crown);

  for (const sideSign of [-1, 1]) {
    const sideArcGeo = new THREE.TorusGeometry(0.1, 0.0060, 8, 12, Math.PI * 0.22);
    const sideArc = new THREE.Mesh(sideArcGeo, accentMat);
    sideArc.scale.set(rxScale, ryScale, 0.88);
    sideArc.rotation.z = sideSign > 0 ? -Math.PI * 0.11 : Math.PI - Math.PI * 0.11;
    sideArc.position.y = RACKET_DIMS.SWEET_SPOT_Y;
    group.add(sideArc);
  }

  // High-resolution 512x512 22x21 braided high-tension badminton string bed + crisp stencil emblem
  const stringCanvas = document.createElement('canvas');
  stringCanvas.width = 512;
  stringCanvas.height = 512;
  const ctx = stringCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 512);

  // Subtle ambient string tension plane so string bed catches indoor stadium overhead lights cleanly
  ctx.fillStyle = 'rgba(240, 245, 252, 0.05)';
  ctx.fillRect(0, 0, 512, 512);

  // 22 mains & 21 crosses crisp white/silver multifilament strings
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.86)';
  ctx.lineWidth = 3.2;
  const stepX = 512 / 22;
  const stepY = 512 / 21;
  for (let x = stepX * 0.5; x < 512; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 512);
    ctx.stroke();
  }
  for (let y = stepY * 0.5; y < 512; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Crisp tournament stencil chevron emblem painted onto the sweet-spot strings
  ctx.strokeStyle = spec.accentColor;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(176, 304);
  ctx.lineTo(256, 206);
  ctx.lineTo(336, 304);
  ctx.stroke();
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(208, 332);
  ctx.lineTo(256, 274);
  ctx.lineTo(304, 332);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const strTex = new THREE.CanvasTexture(stringCanvas);
  strTex.anisotropy = 16;
  const strMat = new THREE.MeshStandardMaterial({
    map: strTex,
    transparent: true,
    alphaTest: 0.04,
    roughness: 0.36,
    metalness: 0.14,
    envMapIntensity: 0.75,
    side: THREE.DoubleSide,
  });
  const stringBed = new THREE.Mesh(new THREE.CircleGeometry(0.097, 36), strMat);
  stringBed.scale.set(rxScale, ryScale, 1);
  stringBed.position.y = RACKET_DIMS.SWEET_SPOT_Y;
  group.add(stringBed);

  group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = true;
  });
  return group;
}

function findBone(root: THREE.Object3D, candidates: string[]): THREE.Bone | null {
  let found: THREE.Bone | null = null;
  root.traverse((obj) => {
    if (found) return;
    if (!(obj as THREE.Bone).isBone) return;
    const lower = obj.name.toLowerCase();
    for (const c of candidates) {
      if (lower === c.toLowerCase() || lower.endsWith(c.toLowerCase())) {
        found = obj as THREE.Bone;
        return;
      }
    }
  });
  return found;
}

export class CharacterRig {
  public readonly root = new THREE.Group();
  private rig: HumanoidBoneRig | null = null;
  private nativeBaseRotations = new Map<THREE.Bone, THREE.Euler>();
  private isPreRiggedGlb = false;

  private readonly animController = new AnimationController();

  private racketMesh: THREE.Group;
  private currentLoadout: CharacterLoadout;
  private shadowBlob: THREE.Mesh;
  private placeholderGroup: THREE.Group | null = null;

  private smoothYaw = 0;
  private activeLoadToken = 0;

  // Dynamic 3D racket-head motion ribbon during fast strikes (pooled to avoid per-frame allocations)
  private readonly maxSwingTrail = 10;
  private swingSamples: Array<{ tip: THREE.Vector3; throat: THREE.Vector3 }> = [];
  private swingSamplePool: Array<{ tip: THREE.Vector3; throat: THREE.Vector3 }> = Array.from(
    { length: 10 },
    () => ({ tip: new THREE.Vector3(), throat: new THREE.Vector3() })
  );
  private swingTrailPos = new Float32Array(10 * 2 * 3);
  private swingTrailAlpha = new Float32Array(10 * 2);
  private swingTrailGeo: THREE.BufferGeometry;
  private swingTrailMesh: THREE.Mesh;
  private swingTrailUniforms = {
    uColor: { value: new THREE.Color('#e2e8f0') },
    uOpacity: { value: 0.34 },
  };
  private lastWhooshSwingDuration = -1;
  private whooshFiredThisSwing = false;
  private tmpTip = new THREE.Vector3();
  private tmpThroat = new THREE.Vector3();

  public onFootstepSqueak?: (intensity?: number, courtX?: number) => void;
  public onJumpTakeoff?: (pos: Vec3) => void;
  public onLanding?: (pos: Vec3) => void;
  public onDiveStart?: (pos: Vec3) => void;
  public onLungeStart?: (pos: Vec3) => void;
  public onSwingWhoosh?: (intensity: number, isSmash: boolean) => void;

  constructor(scene: THREE.Scene, loadout: CharacterLoadout) {
    this.currentLoadout = { ...loadout };
    this.racketMesh = buildBadmintonRacket(loadout.racketId);

    this.shadowBlob = new THREE.Mesh(
      new THREE.CircleGeometry(0.36, 24),
      new THREE.MeshBasicMaterial({
        color: '#020617',
        transparent: true,
        opacity: 0.34,
      })
    );
    this.shadowBlob.rotation.x = -Math.PI / 2;
    this.shadowBlob.position.y = 0.005;
    this.root.add(this.shadowBlob);

    // Lightweight immediate silhouette while the 21MB GLB streams & auto-skins
    this.placeholderGroup = this.buildLoadingSilhouette(loadout);
    this.root.add(this.placeholderGroup);

    // Tapered racket-head motion blur ribbon during fast swings
    const sIndices: number[] = [];
    for (let i = 0; i < this.maxSwingTrail - 1; i++) {
      const a = i * 2;
      sIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.swingTrailGeo = new THREE.BufferGeometry();
    this.swingTrailGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.swingTrailPos, 3)
    );
    this.swingTrailGeo.setAttribute(
      'aAlpha',
      new THREE.BufferAttribute(this.swingTrailAlpha, 1)
    );
    this.swingTrailGeo.setIndex(sIndices);
    const swingTrailMat = new THREE.ShaderMaterial({
      uniforms: this.swingTrailUniforms,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          gl_FragColor = vec4(uColor, vAlpha * uOpacity);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.swingTrailMesh = new THREE.Mesh(this.swingTrailGeo, swingTrailMat);
    this.swingTrailMesh.frustumCulled = false;
    this.swingTrailMesh.visible = false;
    scene.add(this.swingTrailMesh);

    scene.add(this.root);

    const url = loadout.modelUrl || DEFAULT_CHARACTER_GLB;
    void this.loadCharacterModel(url);
  }

  private buildLoadingSilhouette(loadout: CharacterLoadout): THREE.Group {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: loadout.jerseyColor,
      roughness: 0.6,
      transparent: true,
      opacity: 0.45,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 1.05, 6, 10), mat);
    body.position.y = 0.9;
    g.add(body);
    return g;
  }

  public updateLoadout(loadout: CharacterLoadout): void {
    const prevUrl = this.currentLoadout.modelUrl || DEFAULT_CHARACTER_GLB;
    const nextUrl = loadout.modelUrl || DEFAULT_CHARACTER_GLB;
    const racketChanged = loadout.racketId !== this.currentLoadout.racketId;

    this.currentLoadout = { ...loadout };

    if (prevUrl !== nextUrl) {
      void this.loadCharacterModel(nextUrl);
      return;
    }

    if (this.rig) {
      this.applyOutfitTint(this.rig, loadout);
      if (racketChanged) {
        this.rig.racketMount.remove(this.racketMesh);
        this.racketMesh = buildBadmintonRacket(loadout.racketId);
        this.rig.racketMount.add(this.racketMesh);
      }
    }
  }

  private applyOutfitTint(rig: HumanoidBoneRig, loadout: CharacterLoadout): void {
    // Physically calibrated AAA athletic PBR shading with micro-weave fabric bump & IBL control
    const fabricBump = getFabricBumpTexture();
    const kitTop = new THREE.Color(loadout.jerseyColor);
    const hasProAttireShader = Boolean(rig.attireUniforms);

    const topTint = hasProAttireShader
      ? new THREE.Color('#ffffff')
      : new THREE.Color('#ffffff').lerp(kitTop, 0.66);
    const botBase = new THREE.Color(loadout.shortsColor);
    const botTint = hasProAttireShader
      ? new THREE.Color('#ffffff')
      : new THREE.Color('#ffffff').lerp(botBase, 0.56).multiplyScalar(0.98);
    const shoeBase = new THREE.Color(loadout.shoeColor);
    const shoeTint = hasProAttireShader
      ? new THREE.Color('#ffffff')
      : new THREE.Color('#ffffff').lerp(shoeBase, 0.48).multiplyScalar(0.98);

    rig.outfitMaterials.top.forEach((m) => {
      m.color.copy(topTint);
      m.emissive.copy(kitTop);
      m.emissiveIntensity = hasProAttireShader ? 0.008 : 0.012;
      m.roughness = Math.max(m.roughness, 0.86);
      m.metalness = 0.0;
      m.envMapIntensity = 0.42;
      m.bumpMap = fabricBump;
      m.bumpScale = 0.0065;
      m.needsUpdate = true;
    });
    rig.outfitMaterials.bottom.forEach((m) => {
      m.color.copy(botTint);
      m.emissive.set('#000000');
      m.emissiveIntensity = 0.0;
      m.roughness = Math.max(m.roughness, 0.87);
      m.metalness = 0.0;
      m.envMapIntensity = 0.40;
      m.bumpMap = fabricBump;
      m.bumpScale = 0.0055;
      m.needsUpdate = true;
    });
    rig.outfitMaterials.shoes.forEach((m) => {
      m.color.copy(shoeTint);
      m.emissive.set('#000000');
      m.emissiveIntensity = 0.0;
      m.roughness = 0.62;
      m.metalness = 0.02;
      m.envMapIntensity = 0.50;
      m.needsUpdate = true;
    });
    // Skin tone scaling relative to default light-tan GLB texture (#e0a984)
    const skinTarget = new THREE.Color(loadout.skinTone || '#e0a984');
    const skinBaseRef = new THREE.Color('#e0a984');
    const skinScaleR = Math.min(1.22, Math.max(0.42, skinTarget.r / Math.max(0.15, skinBaseRef.r))) * 0.98;
    const skinScaleG = Math.min(1.22, Math.max(0.38, skinTarget.g / Math.max(0.15, skinBaseRef.g))) * 0.98;
    const skinScaleB = Math.min(1.22, Math.max(0.34, skinTarget.b / Math.max(0.15, skinBaseRef.b))) * 0.98;
    const isDefaultSkin = (loadout.skinTone || '#e0a984').toLowerCase() === '#e0a984';

    rig.outfitMaterials.skin.forEach((m) => {
      if (isDefaultSkin) {
        m.color.set('#ffffff').multiplyScalar(0.98);
      } else {
        m.color.setRGB(skinScaleR, skinScaleG, skinScaleB);
      }
      m.emissive.set('#3d281d');
      m.emissiveIntensity = 0.015;
      m.roughness = Math.max(m.roughness, 0.70);
      m.metalness = 0.0;
      m.envMapIntensity = 0.38;
      m.needsUpdate = true;
    });
    rig.outfitMaterials.headSkin?.forEach((m) => {
      m.color.set('#ffffff');
      m.emissive.set('#3d281d');
      m.emissiveIntensity = 0.014;
      m.roughness = Math.max(m.roughness, 0.68);
      m.metalness = 0.0;
      m.envMapIntensity = 0.40;
      m.needsUpdate = true;
    });
    rig.outfitMaterials.eyes?.forEach((m) => {
      m.color.set('#ffffff');
      m.roughness = 0.14;
      m.metalness = 0.0;
      m.envMapIntensity = 0.85;
      m.needsUpdate = true;
    });
    rig.outfitMaterials.hair.forEach((m) => {
      m.roughness = 0.58;
      m.metalness = 0.03;
      m.envMapIntensity = 0.52;
    });

    if (rig.attireUniforms) {
      syncAttireUniforms(
        rig.attireUniforms,
        loadout,
        rig.outfitMaterials.skin,
        rig.outfitMaterials.sweatband
      );
    }
    if (rig.appearanceUniforms) {
      syncAppearanceUniforms(
        rig.appearanceUniforms,
        loadout,
        rig.outfitMaterials.skin,
        rig.conformalHair
      );
    }
  }

  private clearModelChildren(): void {
    for (let i = this.root.children.length - 1; i >= 0; i--) {
      const child = this.root.children[i];
      if (child !== this.shadowBlob) {
        this.root.remove(child);
      }
    }
    this.placeholderGroup = null;
  }

  private async loadCharacterModel(url: string): Promise<void> {
    const token = ++this.activeLoadToken;
    const template = await loadGlbTemplate(url);
    if (!template || token !== this.activeLoadToken) return;

    let hasSkinnedMesh = false;
    template.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) hasSkinnedMesh = true;
    });

    this.clearModelChildren();
    this.nativeBaseRotations.clear();

    if (!hasSkinnedMesh) {
      const autoRig = buildAutoRiggedInstance(template, 1.80);
      this.isPreRiggedGlb = false;
      this.rig = autoRig;
      this.root.add(autoRig.root);
      this.applyOutfitTint(autoRig, this.currentLoadout);
      this.racketMesh = buildBadmintonRacket(this.currentLoadout.racketId);
      autoRig.racketMount.add(this.racketMesh);
      this.applyPoseToRig();
      return;
    }

    // Pre-rigged GLB path (Mixamo / Ready Player Me / rigged Meshy export)
    const clone = SkeletonUtils.clone(template) as THREE.Group;
    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const height = Math.max(0.2, box.max.y - box.min.y);
    const scale = 1.80 / height;
    clone.scale.setScalar(scale);
    clone.updateMatrixWorld(true);
    const scaledBox = new THREE.Box3().setFromObject(clone);
    clone.position.y -= scaledBox.min.y;

    clone.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.frustumCulled = false;
      }
    });

    const fallbackBone = () => new THREE.Bone();
    const hips = findBone(clone, ['Hips', 'mixamorigHips', 'pelvis']) ?? fallbackBone();
    const spine = findBone(clone, ['Spine', 'mixamorigSpine']) ?? fallbackBone();
    const chest = findBone(clone, ['Spine2', 'Spine1', 'Chest', 'mixamorigSpine2']) ?? spine;
    const neck = findBone(clone, ['Neck', 'mixamorigNeck']) ?? fallbackBone();
    const head = findBone(clone, ['Head', 'mixamorigHead']) ?? fallbackBone();
    const upperArmR = findBone(clone, ['RightArm', 'mixamorigRightArm', 'upperarm_r']) ?? fallbackBone();
    const foreArmR = findBone(clone, ['RightForeArm', 'mixamorigRightForeArm', 'lowerarm_r']) ?? fallbackBone();
    const handR = findBone(clone, ['RightHand', 'mixamorigRightHand', 'hand_r']) ?? foreArmR;
    const upperArmL = findBone(clone, ['LeftArm', 'mixamorigLeftArm', 'upperarm_l']) ?? fallbackBone();
    const foreArmL = findBone(clone, ['LeftForeArm', 'mixamorigLeftForeArm', 'lowerarm_l']) ?? fallbackBone();
    const handL = findBone(clone, ['LeftHand', 'mixamorigLeftHand', 'hand_l']) ?? foreArmL;
    const thighR = findBone(clone, ['RightUpLeg', 'mixamorigRightUpLeg', 'thigh_r']) ?? fallbackBone();
    const shinR = findBone(clone, ['RightLeg', 'mixamorigRightLeg', 'calf_r']) ?? fallbackBone();
    const footR = findBone(clone, ['RightFoot', 'mixamorigRightFoot', 'foot_r']) ?? fallbackBone();
    const thighL = findBone(clone, ['LeftUpLeg', 'mixamorigLeftUpLeg', 'thigh_l']) ?? fallbackBone();
    const shinL = findBone(clone, ['LeftLeg', 'mixamorigLeftLeg', 'calf_l']) ?? fallbackBone();
    const footL = findBone(clone, ['LeftFoot', 'mixamorigLeftFoot', 'foot_l']) ?? fallbackBone();

    const bones = {
      hips,
      spine,
      chest,
      neck,
      head,
      upperArmR,
      foreArmR,
      handR,
      upperArmL,
      foreArmL,
      handL,
      thighR,
      shinR,
      footR,
      thighL,
      shinL,
      footL,
    };

    Object.values(bones).forEach((b) => {
      this.nativeBaseRotations.set(b, b.rotation.clone());
    });

    const racketMount = new THREE.Group();
    racketMount.rotation.set(Math.PI * 0.45, 0, 0);
    racketMount.scale.setScalar(1 / scale);
    handR.add(racketMount);
    this.racketMesh = buildBadmintonRacket(this.currentLoadout.racketId);
    racketMount.add(this.racketMesh);

    this.root.add(clone);
    this.isPreRiggedGlb = true;
    this.rig = {
      root: clone,
      skeleton: new THREE.Skeleton(Object.values(bones)),
      bones,
      racketMount,
      outfitMaterials: { top: [], bottom: [], shoes: [], skin: [], hair: [], sweatband: [] },
      isTPose: true,
      restHipY: hips.position.y,
      restHipX: hips.position.x,
      restHipZ: hips.position.z,
      metrics: {
        scale,
        groundY: box.min.y,
        footSoleHeight: 0.052 * height,
        thighLen: 0.237 * height,
        shinLen: 0.227 * height,
        upperArmLen: 0.148 * height,
        foreArmLen: 0.140 * height,
        hipHalfWidth: 0.055 * height,
      },
    };
  }

  public update(
    sim: PlayerSimState,
    dt: number,
    shuttlePos?: Vec3,
    isWaitingServer = false,
    shuttle?: ShuttleSimState
  ): void {
    // Smooth root position & facing yaw with shortest-arc damping
    const posLerp = 1 - Math.exp(-dt * 26);
    this.root.position.x += (sim.pos.x - this.root.position.x) * posLerp;
    this.root.position.y += (sim.pos.y - this.root.position.y) * posLerp;
    this.root.position.z += (sim.pos.z - this.root.position.z) * posLerp;

    const yawDiff = shortestAngleDiff(this.smoothYaw, sim.facingYaw);
    this.smoothYaw += yawDiff * (1 - Math.exp(-dt * 16));
    this.root.rotation.y = this.smoothYaw;

    // Ground contact shadow stays flush on court floor
    this.shadowBlob.position.y = -this.root.position.y + 0.005;
    const airScale = Math.max(0.45, 1 - sim.pos.y * 0.34);
    this.shadowBlob.scale.setScalar(airScale);

    const ikMetrics: LegIKMetrics = this.rig
      ? {
          thighLen: this.rig.metrics.thighLen,
          shinLen: this.rig.metrics.shinLen,
          footSoleHeight: this.rig.metrics.footSoleHeight,
          hipHalfWidth: this.rig.metrics.hipHalfWidth,
          restHipY: this.rig.restHipY,
          groundY: this.rig.metrics.groundY,
          scale: this.rig.metrics.scale,
        }
      : DEFAULT_IK_METRICS;

    const { footwork } = this.animController.update(
      sim,
      dt,
      this.smoothYaw,
      ikMetrics,
      shuttlePos,
      isWaitingServer,
      shuttle
    );

    // Combine base court facing yaw with whole-body athletic shot pivot (e.g. pro backhand back-to-net turn)
    this.root.rotation.y = this.smoothYaw + this.animController.pose.bodyPivotYaw;

    // Emit physical footwork VFX/SFX callbacks
    if (footwork.justJumped) this.onJumpTakeoff?.(sim.pos);
    if (footwork.justLanded) this.onLanding?.(sim.pos);
    if (footwork.justDived) this.onDiveStart?.(sim.pos);
    if (footwork.justLunged) this.onLungeStart?.(sim.pos);
    if (footwork.footstepImpact && !footwork.justLunged) {
      this.onFootstepSqueak?.(footwork.stepIntensity, sim.pos.x);
    }

    this.applyPoseToRig();
    this.updateSwingWhooshAndRibbon(sim);
  }

  private updateSwingWhooshAndRibbon(sim: PlayerSimState): void {
    const active = sim.swingTimer > 0 && sim.swingDuration > 0 && this.rig !== null;
    if (!active) {
      this.whooshFiredThisSwing = false;
      this.lastWhooshSwingDuration = -1;
      if (this.swingSamples.length > 0) {
        this.swingSamples.pop();
        if (this.swingSamples.length > 0) this.swingSamples.pop();
      }
      this.updateSwingTrailGeometry(sim);
      return;
    }

    const prog = Math.max(0, Math.min(1, 1 - sim.swingTimer / sim.swingDuration));
    if (prog < 0.12 && this.lastWhooshSwingDuration !== sim.swingTimer) {
      // Reset flag cleanly on fresh swing starts
      if (sim.swingTimer > sim.swingDuration * 0.85) {
        this.whooshFiredThisSwing = false;
      }
    }
    this.lastWhooshSwingDuration = sim.swingTimer;

    const isHeavySwing =
      sim.swingKind === 'swing_smash' ||
      sim.swingKind === 'swing_backhand' ||
      sim.swingKind === 'swing_clear' ||
      sim.swingKind === 'swing_drive' ||
      sim.swingKind === 'swing_lift' ||
      sim.swingKind === 'serve_flick';

    if (!this.whooshFiredThisSwing && prog >= 0.13 && isHeavySwing) {
      this.whooshFiredThisSwing = true;
      const intensity =
        sim.swingKind === 'swing_smash'
          ? 0.95
          : sim.swingKind === 'swing_backhand' || sim.swingKind === 'swing_clear'
          ? 0.78
          : 0.62;
      this.onSwingWhoosh?.(intensity, sim.swingKind === 'swing_smash');
    }

    if (isHeavySwing && prog >= 0.14 && prog <= 0.56) {
      this.root.updateMatrixWorld(false);
      this.tmpTip.set(0, RACKET_DIMS.TIP_Y, 0).applyMatrix4(this.racketMesh.matrixWorld);
      this.tmpThroat.set(0, RACKET_DIMS.TJOINT_Y + 0.04, 0).applyMatrix4(this.racketMesh.matrixWorld);
      const slot =
        this.swingSamples.length >= this.maxSwingTrail
          ? this.swingSamples.pop()!
          : this.swingSamplePool[this.swingSamples.length];
      slot.tip.copy(this.tmpTip);
      slot.throat.copy(this.tmpThroat);
      this.swingSamples.unshift(slot);
    } else if (this.swingSamples.length > 0) {
      this.swingSamples.pop();
    }

    this.updateSwingTrailGeometry(sim);
  }

  private updateSwingTrailGeometry(sim: PlayerSimState): void {
    const n = this.swingSamples.length;
    if (n < 2) {
      this.swingTrailMesh.visible = false;
      return;
    }

    const isSmash = sim.swingKind === 'swing_smash';
    this.swingTrailUniforms.uColor.value.set(
      isSmash ? '#fde68a' : sim.side === 'A' ? '#93c5fd' : '#fca5a5'
    );
    this.swingTrailUniforms.uOpacity.value = isSmash ? 0.42 : 0.28;

    for (let i = 0; i < this.maxSwingTrail; i++) {
      const idx = Math.min(i, n - 1);
      const sample = this.swingSamples[idx];
      const frac = i < n ? 1 - i / (n - 1) : 0;
      const alpha = i < n ? frac * frac : 0;

      const v0 = i * 2;
      const v1 = v0 + 1;
      this.swingTrailPos[v0 * 3] = sample.tip.x;
      this.swingTrailPos[v0 * 3 + 1] = sample.tip.y;
      this.swingTrailPos[v0 * 3 + 2] = sample.tip.z;

      this.swingTrailPos[v1 * 3] = sample.throat.x;
      this.swingTrailPos[v1 * 3 + 1] = sample.throat.y;
      this.swingTrailPos[v1 * 3 + 2] = sample.throat.z;

      this.swingTrailAlpha[v0] = alpha;
      this.swingTrailAlpha[v1] = alpha * 0.22; // fade gently toward T-joint so arc stays sleek
    }

    this.swingTrailGeo.attributes.position.needsUpdate = true;
    this.swingTrailGeo.attributes.aAlpha.needsUpdate = true;
    this.swingTrailMesh.visible = true;
  }

  private applyPoseToRig(): void {
    if (!this.rig) return;
    const b = this.rig.bones;
    const p = this.animController.pose;

    if (!this.isPreRiggedGlb) {
      b.hips.position.x = this.rig.restHipX + p.hipXOffset;
      b.hips.position.y = this.rig.restHipY + p.hipYOffset;
      b.hips.position.z = this.rig.restHipZ + p.hipZOffset;
      b.hips.rotation.set(p.hipPitch, p.hipYaw, p.hipRoll);

      b.spine.rotation.set(p.spinePitch, p.spineYaw, p.spineRoll);
      b.chest.rotation.set(p.chestPitch, p.chestYaw, p.chestRoll);
      b.neck.rotation.set(p.neckPitch * 0.55, p.neckYaw * 0.55, p.neckRoll * 0.5);
      b.head.rotation.set(p.neckPitch * 0.45, p.neckYaw * 0.45, p.neckRoll * 0.5);

      b.upperArmR.rotation.set(p.armRX, p.armRY, p.armRZ, UPPER_ARM_R_ORDER);
      b.foreArmR.rotation.set(p.foreRX, p.foreRY, 0, FORE_ARM_R_ORDER);
      b.handR.rotation.set(p.handRX, p.handRY, p.handRZ);

      b.upperArmL.rotation.set(p.armLX, p.armLY, p.armLZ);
      b.foreArmL.rotation.set(p.foreLX, p.foreLY, 0);
      b.handL.rotation.set(p.handLX, 0, p.handLZ);

      b.thighR.rotation.set(p.thighRX, p.thighRY, p.thighRZ);
      b.shinR.rotation.set(p.shinRX, 0, 0);
      b.footR.rotation.set(p.footRX, p.footRY, p.footRZ);

      b.thighL.rotation.set(p.thighLX, p.thighLY, p.thighLZ);
      b.shinL.rotation.set(p.shinLX, 0, 0);
      b.footL.rotation.set(p.footLX, p.footLY, p.footLZ);
      return;
    }

    // Additive bone offsets for externally rigged Mixamo/Meshy GLBs
    const addRot = (bone: THREE.Bone, rx: number, ry: number, rz: number) => {
      const base = this.nativeBaseRotations.get(bone);
      if (!base) return;
      bone.rotation.set(base.x + rx, base.y + ry, base.z + rz);
    };

    addRot(b.spine, p.spinePitch * 0.7, p.spineYaw * 0.8, p.spineRoll * 0.7);
    addRot(b.chest, p.chestPitch * 0.7, p.chestYaw * 0.8, p.chestRoll * 0.7);
    addRot(b.neck, p.neckPitch * 0.5, p.neckYaw * 0.5, p.neckRoll * 0.4);
    addRot(b.upperArmR, p.armRX * 0.7, p.armRY * 0.75, p.armRZ * 0.75);
    addRot(b.foreArmR, p.foreRX * 0.7, p.foreRY * 0.75, 0);
    addRot(b.handR, p.handRX * 0.7, p.handRY * 0.7, p.handRZ * 0.7);
    addRot(b.upperArmL, p.armLX * 0.7, p.armLY * 0.75, p.armLZ * 0.75);
    addRot(b.foreArmL, p.foreLX * 0.6, p.foreLY * 0.7, 0);
    addRot(b.thighR, p.thighRX * 0.8, p.thighRY * 0.6, p.thighRZ * 0.6);
    addRot(b.shinR, p.shinRX * 0.8, 0, 0);
    addRot(b.footR, p.footRX * 0.7, p.footRY * 0.5, p.footRZ * 0.5);
    addRot(b.thighL, p.thighLX * 0.8, p.thighLY * 0.6, p.thighLZ * 0.6);
    addRot(b.shinL, p.shinLX * 0.8, 0, 0);
    addRot(b.footL, p.footLX * 0.7, p.footLY * 0.5, p.footLZ * 0.5);
  }

  public dispose(scene: THREE.Scene): void {
    scene.remove(this.swingTrailMesh);
    this.swingTrailGeo.dispose();
    (this.swingTrailMesh.material as THREE.Material).dispose();
    scene.remove(this.root);
  }
}
