import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ArticulatedHuman, OfficialVisualSpec } from './StadiumPersonnel.ts';

export interface ChairPlacement {
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale?: number;
}

export interface HoardingPlacement {
  x: number;
  z: number;
  rotY: number;
  width: number;
  height: number;
}

export interface ChangeoverPlacement {
  x: number;
  z: number;
  signZ: number;
}

export interface StadiumAssetPack {
  umpireSuit: THREE.Group;
  officialCasual: THREE.Group;
  hoarding: THREE.Group;
  meetingChair: THREE.Group;
  laptop: THREE.Group;
  waterCrate: THREE.Group;
  campCooler: THREE.Group;
  kitBag: THREE.Group;
}

let cachedAssetsPromise: Promise<StadiumAssetPack> | null = null;

function loadGlb(loader: GLTFLoader, url: string): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      (err) => reject(err)
    );
  });
}

/**
 * Loads all lightweight CC0 courtside hardware and human official GLBs once per session.
 * Zero giant textures; safe asynchronous load so startup and gameplay input never stall.
 */
export function loadStadiumAssets(): Promise<StadiumAssetPack> {
  if (cachedAssetsPromise) return cachedAssetsPromise;
  const loader = new GLTFLoader();
  cachedAssetsPromise = Promise.all([
    loadGlb(loader, '/models/stadium/umpire_suit.glb'),
    loadGlb(loader, '/models/stadium/official_casual.glb'),
    loadGlb(loader, '/models/stadium/hoarding.glb'),
    loadGlb(loader, '/models/stadium/meeting_chair.glb'),
    loadGlb(loader, '/models/stadium/laptop.glb'),
    loadGlb(loader, '/models/stadium/water_crate.glb'),
    loadGlb(loader, '/models/stadium/camp_cooler.glb'),
    loadGlb(loader, '/models/stadium/kit_bag.glb'),
  ]).then(
    ([
      umpireSuit,
      officialCasual,
      hoarding,
      meetingChair,
      laptop,
      waterCrate,
      campCooler,
      kitBag,
    ]) => ({
      umpireSuit,
      officialCasual,
      hoarding,
      meetingChair,
      laptop,
      waterCrate,
      campCooler,
      kitBag,
    })
  );
  return cachedAssetsPromise;
}

/**
 * Clones a Polyfork geometry, strips UV, bakes target hex color modulated by original vertex
 * luminance (preserving sculpted bevel AO & crease shading while matching Badminton GO's exact palette!).
 */
function bakeLuminanceTintedGeometry(
  srcGeo: THREE.BufferGeometry,
  hexColor: string,
  minShade = 0.72,
  maxShade = 1.06
): THREE.BufferGeometry {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();

  const pos = g.attributes.position;
  const origCol = g.attributes.color as THREE.BufferAttribute | undefined;
  const tint = new THREE.Color(hexColor);
  const out = new Float32Array(pos.count * 3);

  let avgLum = 0;
  if (origCol) {
    for (let i = 0; i < pos.count; i++) {
      avgLum += origCol.getX(i) * 0.299 + origCol.getY(i) * 0.587 + origCol.getZ(i) * 0.114;
    }
    avgLum = Math.max(0.08, avgLum / Math.max(1, pos.count));
  }

  for (let i = 0; i < pos.count; i++) {
    let shade = 1.0;
    if (origCol) {
      const lum = origCol.getX(i) * 0.299 + origCol.getY(i) * 0.587 + origCol.getZ(i) * 0.114;
      shade = Math.max(minShade, Math.min(maxShade, lum / avgLum));
    }
    out[i * 3] = Math.min(1, tint.r * shade);
    out[i * 3 + 1] = Math.min(1, tint.g * shade);
    out[i * 3 + 2] = Math.min(1, tint.b * shade);
  }
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}

function mergeStaticColoredGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  if (geos.length === 1) return geos[0];
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return merged;
}

/**
 * Builds two single-pass InstancedMesh objects (gunmetal frame + dark navy cushioned seat)
 * for all courtside line-judge, service-judge, tech-official, and coach seats (~2 draw calls total!).
 */
export function buildInstancedMeetingChairs(
  assets: StadiumAssetPack,
  placements: ChairPlacement[]
): { frameInst: THREE.InstancedMesh; padInst: THREE.InstancedMesh } | null {
  let rawFrame: THREE.BufferGeometry | null = null;
  let rawPad: THREE.BufferGeometry | null = null;

  assets.meetingChair.updateMatrixWorld(true);
  assets.meetingChair.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === 'chair-body') {
      rawFrame = bakeLuminanceTintedGeometry(mesh.geometry, '#272e3a', 0.78, 1.08);
    } else {
      rawPad = bakeLuminanceTintedGeometry(mesh.geometry, '#1b2434', 0.80, 1.06);
    }
  });
  if (!rawFrame || !rawPad) return null;

  const sharedMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.22,
  });

  const frameInst = new THREE.InstancedMesh(rawFrame, sharedMat, placements.length);
  const padInst = new THREE.InstancedMesh(rawPad, sharedMat, placements.length);
  frameInst.receiveShadow = true;
  padInst.receiveShadow = true;
  frameInst.userData.noMerge = true;
  padInst.userData.noMerge = true;

  const dummy = new THREE.Object3D();
  placements.forEach((c, idx) => {
    const s = c.scale ?? 1.08;
    dummy.position.set(c.x, c.y, c.z);
    // meeting_chair.glb faces +Z; in makeJudgeChair rotY=0 expects facing -X (-PI/2)
    dummy.rotation.set(0, c.rotY - Math.PI / 2, 0);
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    frameInst.setMatrixAt(idx, dummy.matrix);
    padInst.setMatrixAt(idx, dummy.matrix);
  });
  frameInst.instanceMatrix.needsUpdate = true;
  padInst.instanceMatrix.needsUpdate = true;

  return { frameInst, padInst };
}

/**
 * Extracts and batches extruded beveled stadium hoarding frames + steel T-feet around all
 * existing court perimeter sponsor boards into 2 merged static meshes (~2 draw calls total).
 */
export function buildMergedSponsorHoardingHardware(
  assets: StadiumAssetPack,
  boards: HoardingPlacement[]
): THREE.Mesh[] {
  let standGeoSrc: THREE.BufferGeometry | null = null;
  let frameGeoSrc: THREE.BufferGeometry | null = null;

  assets.hoarding.updateMatrixWorld(true);
  assets.hoarding.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name === 'hoarding') {
      standGeoSrc = bakeLuminanceTintedGeometry(mesh.geometry, '#191d24', 0.78, 1.06);
      standGeoSrc.applyMatrix4(mesh.matrixWorld);
    } else if (mesh.name === 'board-mesh') {
      frameGeoSrc = bakeLuminanceTintedGeometry(mesh.geometry, '#282e38', 0.80, 1.05);
      frameGeoSrc.applyMatrix4(mesh.matrixWorld);
    }
  });
  if (!standGeoSrc || !frameGeoSrc) return [];

  const standGeos: THREE.BufferGeometry[] = [];
  const frameGeos: THREE.BufferGeometry[] = [];
  const dummy = new THREE.Object3D();

  for (const b of boards) {
    // Hoarding model is 1.0m wide x ~1.0m tall; scaling Y by 0.78 keeps exact BWF low perimeter silhouette
    dummy.position.set(b.x, 0, b.z);
    dummy.rotation.set(0, b.rotY, 0);
    dummy.scale.set(b.width, 0.78, 1.0);
    dummy.updateMatrix();

    const sClone = (standGeoSrc as THREE.BufferGeometry).clone();
    sClone.applyMatrix4(dummy.matrix);
    standGeos.push(sClone);

    const fClone = (frameGeoSrc as THREE.BufferGeometry).clone();
    fClone.applyMatrix4(dummy.matrix);
    frameGeos.push(fClone);
  }
  (standGeoSrc as THREE.BufferGeometry).dispose();
  (frameGeoSrc as THREE.BufferGeometry).dispose();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.58,
    metalness: 0.34,
  });

  const out: THREE.Mesh[] = [];
  const mergedStand = mergeStaticColoredGeos(standGeos);
  if (mergedStand) {
    const m = new THREE.Mesh(mergedStand, mat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.userData.noMerge = true;
    out.push(m);
  }
  const mergedFrame = mergeStaticColoredGeos(frameGeos);
  if (mergedFrame) {
    const m = new THREE.Mesh(mergedFrame, mat);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.userData.noMerge = true;
    out.push(m);
  }
  return out;
}

/**
 * Merges the sculpted Technical Official Laptop and Player Changeover Gear (kit bag, hydration crate,
 * and sports cooler) in Badminton GO's exact restrained palette into 1 static draw call!
 */
export function buildMergedCourtsidePropsMesh(
  assets: StadiumAssetPack,
  changeovers: ChangeoverPlacement[],
  techDeskPos: { x: number; y: number; z: number }
): THREE.Mesh | null {
  const parts: THREE.BufferGeometry[] = [];
  const mat4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();

  const addModelParts = (
    srcGroup: THREE.Group,
    colorByMeshName: (meshName: string, idx: number) => string,
    px: number,
    py: number,
    pz: number,
    rotY: number,
    scale = 1
  ) => {
    srcGroup.updateMatrixWorld(true);
    e.set(0, rotY, 0);
    q.setFromEuler(e);
    pos.set(px, py, pz);
    scl.set(scale, scale, scale);
    mat4.compose(pos, q, scl);

    let idx = 0;
    srcGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const g = bakeLuminanceTintedGeometry(mesh.geometry, colorByMeshName(mesh.name, idx++), 0.72, 1.06);
      g.applyMatrix4(mesh.matrixWorld);
      g.applyMatrix4(mat4);
      parts.push(g);
    });
  };

  // Technical workstation laptop (facing court -X)
  addModelParts(
    assets.laptop,
    (name, idx) => (idx === 0 || name.includes('base') ? '#202634' : '#475569'),
    techDeskPos.x,
    techDeskPos.y,
    techDeskPos.z,
    -Math.PI / 2,
    1.15
  );

  // Changeover hydration crates, tournament sports coolers & pro player kit bags
  for (const ch of changeovers) {
    // Pro Cooler (replaces plain cylinder cooler at z + signZ * 0.65)
    addModelParts(
      assets.campCooler,
      (name) => {
        if (name.includes('lid')) return '#cbd5e1';
        if (name.includes('handle')) return '#94a3b8';
        return '#161c28';
      },
      ch.x - 0.02,
      0,
      ch.z + ch.signZ * 0.68,
      Math.PI / 2,
      0.92
    );

    // Hydration Bottle Crate beside the changeover box
    addModelParts(
      assets.waterCrate,
      (name) => {
        if (name.includes('bottle')) return '#1d4ed8';
        if (name.includes('handle')) return '#94a3b8';
        return '#1c2334';
      },
      ch.x + 0.08,
      0.44,
      ch.z + ch.signZ * 0.24,
      0.24,
      0.86
    );

    // Pro Sports Tournament Kit Bag resting cleanly beside bench corridor
    addModelParts(
      assets.kitBag,
      (name) => {
        if (name.includes('sock')) return '#e2e8f0';
        if (name.includes('strap')) return '#64748b';
        return '#1a2234';
      },
      ch.x - 0.56,
      0,
      ch.z - ch.signZ * 0.22,
      ch.signZ > 0 ? 0.35 : -0.35,
      0.96
    );
  }

  const merged = mergeStaticColoredGeos(parts);
  if (!merged) return null;
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.14,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.userData.noMerge = true;
  return mesh;
}

type BonePartSlot = 'body' | 'torso' | 'head' | 'armL' | 'foreL' | 'armR' | 'foreR';
type MaterialSlotRole = 'top' | 'collar' | 'tie' | 'pants' | 'shoes' | 'skin' | 'hair' | 'eyes' | 'fixed_white';

interface TaggedPartTemplate {
  part: BonePartSlot;
  role: MaterialSlotRole;
  geometry: THREE.BufferGeometry; // normalized to part pivot space, facing +X
}

interface OfficialTemplateCache {
  neckPos: THREE.Vector3;
  shoulderLPos: THREE.Vector3;
  elbowLPos: THREE.Vector3;
  shoulderRPos: THREE.Vector3;
  elbowRPos: THREE.Vector3;
  torsoY: number;
  parts: TaggedPartTemplate[];
}

const officialTemplateMap = new Map<string, OfficialTemplateCache>();

let sharedGlbOfficialMat: THREE.MeshStandardMaterial | null = null;
function getSharedGlbOfficialMaterial(): THREE.MeshStandardMaterial {
  if (!sharedGlbOfficialMat) {
    sharedGlbOfficialMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
    });
  }
  return sharedGlbOfficialMat;
}

function classifyBoneSlot(boneName: string): BonePartSlot {
  if (/^(Head|Neck)/.test(boneName)) return 'head';
  if (/UpperArmL|ShoulderL/.test(boneName)) return boneName === 'ShoulderL' ? 'torso' : 'armL';
  if (/^(LowerArmL|HandL|Thumb.*L|Index.*L|Middle.*L|Ring.*L|Pinky.*L)/.test(boneName)) return 'foreL';
  if (/UpperArmR|ShoulderR/.test(boneName)) return boneName === 'ShoulderR' ? 'torso' : 'armR';
  if (/^(LowerArmR|HandR|Thumb.*R|Index.*R|Middle.*R|Ring.*R|Pinky.*R)/.test(boneName)) return 'foreR';
  if (/^(Abdomen|Torso|Chest)/.test(boneName)) return 'torso';
  return 'body'; // Root, Hips, UpperLeg*, LowerLeg*, Foot*
}

function classifyMaterialRole(kind: 'umpire' | 'casual', meshName: string, matName: string): MaterialSlotRole {
  const m = matName.toLowerCase();
  const n = meshName.toLowerCase();
  if (m === 'eye' || m === 'eyebrows') return 'eyes';
  if (m === 'hair') return 'hair';
  if (m.startsWith('skin')) return 'skin';
  if (m === 'black' || n.includes('feet')) return 'shoes';
  if (n.includes('legs')) return 'pants';
  if (kind === 'umpire') {
    if (m === 'suit') return 'top';
    if (m === 'white') return 'collar';
    if (m === 'tie') return 'tie';
  } else {
    if (m === 'lightbrown' || m === 'lightblue') return 'top';
    if (m === 'white' || m === 'red_dark') return 'collar';
  }
  return 'top';
}

function rotateBoneWorld(bone: THREE.Bone | undefined, axis: THREE.Vector3, angle: number): void {
  if (!bone || Math.abs(angle) < 1e-4) return;
  bone.updateMatrixWorld(true);
  const pQuat = new THREE.Quaternion();
  if (bone.parent) bone.parent.getWorldQuaternion(pQuat);
  const pInv = pQuat.clone().invert();
  const wDelta = new THREE.Quaternion().setFromAxisAngle(axis, angle);
  bone.quaternion.premultiply(pQuat).premultiply(wDelta).premultiply(pInv);
  bone.updateMatrixWorld(true);
}

/**
 * Poses a Quaternius humanoid skeleton once in memory and splits its skinned triangles
 * cleanly into static vertex-ready segments (`body`, `torso`, `head`, `armL`, `foreL`, `armR`, `foreR`)
 * aligned +X forward to match Badminton GO's `ArticulatedHuman` & `OfficialsController`.
 */
function buildOfficialTemplate(
  srcGroup: THREE.Group,
  kind: 'umpire' | 'casual',
  poseMode: 'seated' | 'standing' | 'kneeling'
): OfficialTemplateCache {
  const cacheKey = `${kind}|${poseMode}`;
  const existing = officialTemplateMap.get(cacheKey);
  if (existing) return existing;

  // Deep clone skeleton cleanly without SkeletonUtils dependency here by working directly on fresh matrix poses
  // Since we clone positions at rest before resetting bone matrices afterward, we restore bone quaternions safely!
  srcGroup.updateMatrixWorld(true);
  const boneMap = new Map<string, THREE.Bone>();
  const savedQuats = new Map<THREE.Bone, THREE.Quaternion>();
  srcGroup.traverse((o) => {
    const b = o as THREE.Bone;
    if (b.isBone) {
      boneMap.set(b.name, b);
      savedQuats.set(b, b.quaternion.clone());
    }
  });

  const axX = new THREE.Vector3(1, 0, 0);
  const axY = new THREE.Vector3(0, 1, 0);
  const axZ = new THREE.Vector3(0, 0, 1);

  // Neutral hanging arms along -Y so OfficialsController controls elbows/shoulders identically to procedural rig!
  rotateBoneWorld(boneMap.get('UpperArmL'), axZ, -1.44);
  rotateBoneWorld(boneMap.get('UpperArmR'), axZ, 1.44);

  let yShift = 0;
  if (poseMode === 'seated') {
    rotateBoneWorld(boneMap.get('UpperLegL'), axX, -1.46);
    rotateBoneWorld(boneMap.get('UpperLegL'), axY, 0.08);
    rotateBoneWorld(boneMap.get('LowerLegL'), axX, 1.48);

    rotateBoneWorld(boneMap.get('UpperLegR'), axX, -1.46);
    rotateBoneWorld(boneMap.get('UpperLegR'), axY, -0.08);
    rotateBoneWorld(boneMap.get('LowerLegR'), axX, 1.48);
    // Drop hips so seated thighs sit flush at y ~ 0 (chair seat y=0.46 => feet land at y=-0.45!)
    yShift = -0.90;
  } else if (poseMode === 'kneeling') {
    rotateBoneWorld(boneMap.get('UpperLegL'), axX, -1.32);
    rotateBoneWorld(boneMap.get('LowerLegL'), axX, 1.38);
    rotateBoneWorld(boneMap.get('UpperLegR'), axX, 0.25);
    rotateBoneWorld(boneMap.get('LowerLegR'), axX, 1.48);
    yShift = -0.44;
  } else {
    // Standing camera operator (root y=0 on court floor)
    rotateBoneWorld(boneMap.get('UpperLegL'), axX, -0.08);
    rotateBoneWorld(boneMap.get('LowerLegL'), axX, 0.10);
    rotateBoneWorld(boneMap.get('UpperLegR'), axX, 0.08);
    rotateBoneWorld(boneMap.get('LowerLegR'), axX, 0.08);
    yShift = 0;
  }

  srcGroup.updateMatrixWorld(true);

  const jointWorld = (name: string): THREE.Vector3 => {
    const b = boneMap.get(name);
    const v = new THREE.Vector3();
    if (b) b.getWorldPosition(v);
    v.y += yShift;
    // Rotate +PI/2 around Y so +Z forward becomes +X forward (x' = z, z' = -x)
    return new THREE.Vector3(v.z, v.y, -v.x);
  };

  const torsoY = jointWorld('Hips').y;
  const neckPos = jointWorld('Neck');
  const shoulderLPos = jointWorld('UpperArmL');
  const elbowLPos = jointWorld('LowerArmL');
  const shoulderRPos = jointWorld('UpperArmR');
  const elbowRPos = jointWorld('LowerArmR');

  const partOrigin: Record<BonePartSlot, THREE.Vector3> = {
    body: new THREE.Vector3(0, 0, 0),
    torso: new THREE.Vector3(0, torsoY, 0),
    head: neckPos,
    armL: shoulderLPos,
    foreL: elbowLPos,
    armR: shoulderRPos,
    foreR: elbowRPos,
  };

  const bucketArrays = new Map<string, { part: BonePartSlot; role: MaterialSlotRole; pos: number[]; norm: number[] }>();
  const tmpV = new THREE.Vector3();
  const rotPlus90Y = (v: THREE.Vector3) => {
    const oldX = v.x;
    v.x = v.z;
    v.z = -oldX;
  };

  srcGroup.traverse((obj) => {
    const sk = obj as THREE.SkinnedMesh;
    if (!sk.isSkinnedMesh) return;
    sk.skeleton.update();

    const geo = sk.geometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const normAttr = geo.attributes.normal as THREE.BufferAttribute | undefined;
    const skinIdxAttr = geo.attributes.skinIndex as THREE.BufferAttribute;
    const idxAttr = geo.index;
    const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
    const matName = Array.isArray(sk.material) ? sk.material[0]?.name ?? '' : sk.material?.name ?? '';
    const role = classifyMaterialRole(kind, sk.name, matName);
    const bones = sk.skeleton.bones;

    // Pre-transform every vertex once into posed +Y/+X space
    const posedVerts = new Float32Array(posAttr.count * 3);
    const posedNorms = new Float32Array(posAttr.count * 3);
    const nMat = new THREE.Matrix3();
    for (let vi = 0; vi < posAttr.count; vi++) {
      tmpV.fromBufferAttribute(posAttr, vi);
      sk.applyBoneTransform(vi, tmpV);
      tmpV.applyMatrix4(sk.matrixWorld);
      tmpV.y += yShift;
      rotPlus90Y(tmpV);
      posedVerts[vi * 3] = tmpV.x;
      posedVerts[vi * 3 + 1] = tmpV.y;
      posedVerts[vi * 3 + 2] = tmpV.z;

      if (normAttr) {
        tmpV.fromBufferAttribute(normAttr, vi).normalize();
        nMat.getNormalMatrix(sk.matrixWorld);
        tmpV.applyMatrix3(nMat).normalize();
        rotPlus90Y(tmpV);
        posedNorms[vi * 3] = tmpV.x;
        posedNorms[vi * 3 + 1] = tmpV.y;
        posedNorms[vi * 3 + 2] = tmpV.z;
      }
    }

    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

      const bIdx = Math.round(skinIdxAttr.getX(i0));
      const bName = bones[bIdx]?.name ?? 'Hips';
      const part = classifyBoneSlot(bName);
      const origin = partOrigin[part];

      const bKey = `${part}|${role}`;
      let bkt = bucketArrays.get(bKey);
      if (!bkt) {
        bkt = { part, role, pos: [], norm: [] };
        bucketArrays.set(bKey, bkt);
      }

      for (const vi of [i0, i1, i2]) {
        bkt.pos.push(
          posedVerts[vi * 3] - origin.x,
          posedVerts[vi * 3 + 1] - origin.y,
          posedVerts[vi * 3 + 2] - origin.z
        );
        if (normAttr) {
          bkt.norm.push(posedNorms[vi * 3], posedNorms[vi * 3 + 1], posedNorms[vi * 3 + 2]);
        }
      }
    }
  });

  // Restore original template bone quaternions cleanly!
  savedQuats.forEach((q, b) => b.quaternion.copy(q));
  srcGroup.updateMatrixWorld(true);

  const parts: TaggedPartTemplate[] = [];
  for (const bkt of bucketArrays.values()) {
    if (bkt.pos.length === 0) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bkt.pos, 3));
    if (bkt.norm.length === bkt.pos.length) {
      g.setAttribute('normal', new THREE.Float32BufferAttribute(bkt.norm, 3));
    } else {
      g.computeVertexNormals();
    }
    parts.push({ part: bkt.part, role: bkt.role, geometry: g });
  }

  const out: OfficialTemplateCache = {
    neckPos,
    shoulderLPos,
    elbowLPos,
    shoulderRPos,
    elbowRPos,
    torsoY,
    parts,
  };
  officialTemplateMap.set(cacheKey, out);
  return out;
}

function buildColoredPartMesh(
  templates: TaggedPartTemplate[],
  targetPart: BonePartSlot,
  spec: OfficialVisualSpec,
  mat: THREE.Material
): THREE.Mesh | null {
  const roleColors: Record<MaterialSlotRole, string> = {
    top: spec.topColor,
    collar: spec.collarColor,
    tie: '#8f2424',
    pants: spec.pantsColor,
    shoes: spec.shoeColor ?? '#161a20',
    skin: spec.skinColor,
    hair: spec.hairColor ?? '#221b18',
    eyes: '#1c1816',
    fixed_white: '#eef2f6',
  };

  const geos: THREE.BufferGeometry[] = [];
  for (const t of templates) {
    if (t.part !== targetPart) continue;
    const g = t.geometry.clone();
    const pos = g.attributes.position;
    const c = new THREE.Color(roleColors[t.role] ?? spec.topColor);
    const colArr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    geos.push(g);
  }
  const merged = mergeStaticColoredGeos(geos);
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, mat);
  mesh.userData.noMerge = true;
  return mesh;
}

function clearGroupMeshes(group: THREE.Group, keepChildren: Set<THREE.Object3D>): void {
  const toRemove: THREE.Object3D[] = [];
  for (const ch of group.children) {
    if (!keepChildren.has(ch)) toRemove.push(ch);
  }
  for (const obj of toRemove) {
    group.remove(obj);
    obj.traverse((d) => {
      const m = d as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
  }
}

/**
 * Replaces the procedural geometric official meshes inside an existing `ArticulatedHuman`
 * in-place with realistic Quaternius GLB anatomy while preserving live `OfficialsController`
 * head tracking and BWF line-judge / umpire arm signals.
 */
export function upgradeOfficialRigWithGLB(
  rig: ArticulatedHuman,
  assets: StadiumAssetPack,
  spec: OfficialVisualSpec
): void {
  const poseMode: 'seated' | 'standing' | 'kneeling' =
    spec.pose === 'standing_cam'
      ? 'standing'
      : spec.pose === 'kneeling_photo'
      ? 'kneeling'
      : 'seated';
  const kind: 'umpire' | 'casual' = spec.pose === 'seated_umpire' ? 'umpire' : 'casual';
  const srcGroup = kind === 'umpire' ? assets.umpireSuit : assets.officialCasual;
  const tpl = buildOfficialTemplate(srcGroup, kind, poseMode);
  const mat = getSharedGlbOfficialMaterial();

  const keepRoot = new Set<THREE.Object3D>([rig.torsoPivot]);
  clearGroupMeshes(rig.root, keepRoot);

  const keepTorso = new Set<THREE.Object3D>([rig.headPivot, rig.armLPivot, rig.armRPivot]);
  clearGroupMeshes(rig.torsoPivot, keepTorso);

  clearGroupMeshes(rig.headPivot, new Set());
  clearGroupMeshes(rig.armLPivot, new Set([rig.forearmLPivot]));
  clearGroupMeshes(rig.forearmLPivot, new Set());
  clearGroupMeshes(rig.armRPivot, new Set([rig.forearmRPivot]));
  clearGroupMeshes(rig.forearmRPivot, new Set());

  // 1. Seated lower legs / hips directly on root
  const bodyMesh = buildColoredPartMesh(tpl.parts, 'body', spec, mat);
  if (bodyMesh) rig.root.add(bodyMesh);

  // 2. Torso + chest pivot
  rig.torsoPivot.position.set(0, tpl.torsoY, 0);
  const torsoMesh = buildColoredPartMesh(tpl.parts, 'torso', spec, mat);
  if (torsoMesh) rig.torsoPivot.add(torsoMesh);

  if (spec.withClipboard) {
    const padBox = new THREE.BoxGeometry(0.18, 0.014, 0.24);
    const pg = padBox.toNonIndexed();
    padBox.dispose();
    const pCol = new Float32Array(pg.attributes.position.count * 3).fill(0.12);
    pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
    const pad = new THREE.Mesh(pg, mat);
    pad.rotation.z = -0.22;
    pad.position.set(0.26, 0.14, 0);
    rig.torsoPivot.add(pad);
  }
  if (spec.withCamera) {
    const camGroup = new THREE.Group();
    const dslr = bakeLuminanceTintedGeometry(new THREE.BoxGeometry(0.10, 0.09, 0.14), '#181b22', 0.9, 1.0);
    dslr.translate(0.26, 0.44, 0.02);
    const tele = bakeLuminanceTintedGeometry(new THREE.CylinderGeometry(0.042, 0.036, 0.24, 9), '#e5e7eb', 0.9, 1.0);
    tele.rotateZ(Math.PI / 2);
    tele.translate(0.41, 0.44, 0.02);
    const camGeo = mergeStaticColoredGeos([dslr, tele]);
    if (camGeo) camGroup.add(new THREE.Mesh(camGeo, mat));
    rig.torsoPivot.add(camGroup);
  }

  // 3. Head pivot (relative to torsoPivot)
  rig.headPivot.position.set(
    tpl.neckPos.x,
    tpl.neckPos.y - tpl.torsoY,
    tpl.neckPos.z
  );
  const headMesh = buildColoredPartMesh(tpl.parts, 'head', spec, mat);
  if (headMesh) rig.headPivot.add(headMesh);
  if (spec.withHeadset) {
    const band = bakeLuminanceTintedGeometry(new THREE.TorusGeometry(0.105, 0.008, 5, 12, Math.PI), '#181b22', 0.9, 1.0);
    band.rotateY(Math.PI / 2);
    band.translate(0, 0.12, 0);
    const cupL = bakeLuminanceTintedGeometry(new THREE.CylinderGeometry(0.026, 0.026, 0.022, 7), '#181b22', 0.9, 1.0);
    cupL.rotateX(Math.PI / 2);
    cupL.translate(0, 0.09, -0.095);
    const cupR = bakeLuminanceTintedGeometry(new THREE.CylinderGeometry(0.026, 0.026, 0.022, 7), '#181b22', 0.9, 1.0);
    cupR.rotateX(Math.PI / 2);
    cupR.translate(0, 0.09, 0.095);
    const mic = bakeLuminanceTintedGeometry(new THREE.BoxGeometry(0.085, 0.007, 0.007), '#181b22', 0.9, 1.0);
    mic.rotateY(-0.35);
    mic.translate(0.055, 0.055, 0.085);
    const hsGeo = mergeStaticColoredGeos([band, cupL, cupR, mic]);
    if (hsGeo) rig.headPivot.add(new THREE.Mesh(hsGeo, mat));
  }

  // 4. Articulated Left & Right Arms relative to torso & shoulders
  rig.armLPivot.position.set(
    tpl.shoulderLPos.x,
    tpl.shoulderLPos.y - tpl.torsoY,
    tpl.shoulderLPos.z
  );
  const armLMesh = buildColoredPartMesh(tpl.parts, 'armL', spec, mat);
  if (armLMesh) rig.armLPivot.add(armLMesh);

  rig.forearmLPivot.position.set(
    tpl.elbowLPos.x - tpl.shoulderLPos.x,
    tpl.elbowLPos.y - tpl.shoulderLPos.y,
    tpl.elbowLPos.z - tpl.shoulderLPos.z
  );
  const foreLMesh = buildColoredPartMesh(tpl.parts, 'foreL', spec, mat);
  if (foreLMesh) rig.forearmLPivot.add(foreLMesh);

  rig.armRPivot.position.set(
    tpl.shoulderRPos.x,
    tpl.shoulderRPos.y - tpl.torsoY,
    tpl.shoulderRPos.z
  );
  const armRMesh = buildColoredPartMesh(tpl.parts, 'armR', spec, mat);
  if (armRMesh) rig.armRPivot.add(armRMesh);

  rig.forearmRPivot.position.set(
    tpl.elbowRPos.x - tpl.shoulderRPos.x,
    tpl.elbowRPos.y - tpl.shoulderRPos.y,
    tpl.elbowRPos.z - tpl.shoulderRPos.z
  );
  const foreRMesh = buildColoredPartMesh(tpl.parts, 'foreR', spec, mat);
  if (foreRMesh) rig.forearmRPivot.add(foreRMesh);

  // Proportional real-world BWF human scale (~1.70m seated) & relaxed lap/armrest rest angles
  rig.isGlbRig = true;
  rig.root.scale.setScalar(poseMode === 'standing' ? 0.94 : 0.92);
  if (poseMode === 'seated' && kind !== 'umpire') {
    rig.root.position.y = 0.43;
  }
  if (poseMode === 'seated') {
    rig.armLPivot.rotation.set(0.06, -0.08, 0.15);
    rig.forearmLPivot.rotation.set(-0.08, 0, 0.55);
    rig.armRPivot.rotation.set(-0.06, 0.08, 0.15);
    rig.forearmRPivot.rotation.set(0.08, 0, 0.55);
  } else if (poseMode === 'standing') {
    rig.armLPivot.rotation.set(0.04, -0.12, 0.36);
    rig.forearmLPivot.rotation.set(0, 0, 0.52);
    rig.armRPivot.rotation.set(-0.04, 0.12, 0.36);
    rig.forearmRPivot.rotation.set(0, 0, 0.52);
  } else {
    rig.armLPivot.rotation.set(0.14, -0.22, 0.62);
    rig.forearmLPivot.rotation.set(0, 0, 0.85);
    rig.armRPivot.rotation.set(-0.14, 0.22, 0.62);
    rig.forearmRPivot.rotation.set(0, 0, 0.85);
  }
}
