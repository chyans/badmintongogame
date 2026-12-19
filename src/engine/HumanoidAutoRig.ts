import * as THREE from 'three';
import {
  FORE_ARM_R_ORDER,
  RACKET_MOUNT_LOCAL_POS,
  RACKET_MOUNT_QUAT,
  UPPER_ARM_R_ORDER,
} from './animation/RacketKinematics.ts';
import {
  ATTIRE_HEIGHTS,
  applyBadmintonJerseyShader,
  applyBadmintonShoesShader,
  applyBadmintonShortsAndLegsShader,
  buildWristSweatbandMesh,
  createAttireUniforms,
  type BadmintonAttireUniforms,
} from './BadmintonAttire.ts';
import {
  applyBadmintonEyeShader,
  applyBadmintonHeadShader,
  buildConformalHairSystem,
  createAppearanceUniforms,
  type CharacterAppearanceUniforms,
  type ConformalHairInstance,
} from './CharacterAppearance.ts';

export interface HumanoidBoneRig {
  root: THREE.Group;
  skeleton: THREE.Skeleton;
  bones: {
    hips: THREE.Bone;
    spine: THREE.Bone;
    chest: THREE.Bone;
    neck: THREE.Bone;
    head: THREE.Bone;
    upperArmR: THREE.Bone;
    foreArmR: THREE.Bone;
    handR: THREE.Bone;
    upperArmL: THREE.Bone;
    foreArmL: THREE.Bone;
    handL: THREE.Bone;
    thighR: THREE.Bone;
    shinR: THREE.Bone;
    footR: THREE.Bone;
    thighL: THREE.Bone;
    shinL: THREE.Bone;
    footL: THREE.Bone;
  };
  racketMount: THREE.Group;
  outfitMaterials: {
    top: THREE.MeshStandardMaterial[];
    bottom: THREE.MeshStandardMaterial[];
    shoes: THREE.MeshStandardMaterial[];
    skin: THREE.MeshStandardMaterial[];
    headSkin?: THREE.MeshStandardMaterial[];
    eyes?: THREE.MeshStandardMaterial[];
    hair: THREE.MeshStandardMaterial[];
    sweatband: THREE.MeshStandardMaterial[];
  };
  /** Live per-player shader uniforms for authentic BWF badminton attire */
  attireUniforms?: BadmintonAttireUniforms;
  /** Live per-player shader uniforms for customizable facial features, facial hair & eyes */
  appearanceUniforms?: CharacterAppearanceUniforms;
  /** Skull-conformal multi-style 3D hair instance attached to Head bone */
  conformalHair?: ConformalHairInstance;
  /** True when the skeleton bind pose has arms outstretched horizontally (T-pose) */
  isTPose: boolean;
  /** Native hip position in normalized 1.80m character units */
  restHipY: number;
  restHipX: number;
  restHipZ: number;
  /** Measured anatomical segment metrics in rig-local units for exact 2-bone IK */
  metrics: {
    scale: number;
    groundY: number;
    footSoleHeight: number;
    thighLen: number;
    shinLen: number;
    upperArmLen: number;
    foreArmLen: number;
    hipHalfWidth: number;
  };
}

// Bone index constants for our 17-bone standard humanoid skeleton
const B = {
  HIPS: 0,
  SPINE: 1,
  CHEST: 2,
  NECK: 3,
  HEAD: 4,
  UPPER_ARM_R: 5,
  FORE_ARM_R: 6,
  HAND_R: 7,
  UPPER_ARM_L: 8,
  FORE_ARM_L: 9,
  HAND_L: 10,
  THIGH_R: 11,
  SHIN_R: 12,
  FOOT_R: 13,
  THIGH_L: 14,
  SHIN_L: 15,
  FOOT_L: 16,
} as const;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

interface JointCoords {
  hips: THREE.Vector3;
  spine: THREE.Vector3;
  chest: THREE.Vector3;
  neck: THREE.Vector3;
  head: THREE.Vector3;
  upperArmR: THREE.Vector3;
  foreArmR: THREE.Vector3;
  handR: THREE.Vector3;
  upperArmL: THREE.Vector3;
  foreArmL: THREE.Vector3;
  handL: THREE.Vector3;
  thighR: THREE.Vector3;
  shinR: THREE.Vector3;
  footR: THREE.Vector3;
  thighL: THREE.Vector3;
  shinL: THREE.Vector3;
  footL: THREE.Vector3;
}

/**
 * Computes anatomical joint coordinates scaled proportionally to the mesh bounding box.
 * Tuned directly to the measured T-pose anatomy of promptplay-male-1717.glb (h = 1.957m),
 * and scales cleanly to any symmetric T-pose humanoid GLB.
 */
function deriveJointCoords(box: THREE.Box3): JointCoords {
  const h = Math.max(0.2, box.max.y - box.min.y);
  const minY = box.min.y;
  const cx = 0.5 * (box.min.x + box.max.x);
  const halfSpanX = Math.max(0.25, 0.5 * (box.max.x - box.min.x));

  const y = (frac: number) => minY + frac * h;
  const sx = (fracOfH: number) => fracOfH * h;

  const armY = y(0.788);
  const shoulderX = Math.min(halfSpanX * 0.215, sx(0.102));
  const elbowX = Math.min(halfSpanX * 0.515, sx(0.248));
  const wristX = Math.min(halfSpanX * 0.80, sx(0.386));

  return {
    hips: new THREE.Vector3(cx, y(0.526), -0.014 * (h / 1.957)),
    spine: new THREE.Vector3(cx, y(0.603), -0.010 * (h / 1.957)),
    chest: new THREE.Vector3(cx, y(0.705), -0.010 * (h / 1.957)),
    neck: new THREE.Vector3(cx, y(0.833), -0.005 * (h / 1.957)),
    head: new THREE.Vector3(cx, y(0.880), 0.004 * (h / 1.957)),

    upperArmR: new THREE.Vector3(cx - shoulderX, armY, -0.018 * (h / 1.957)),
    foreArmR: new THREE.Vector3(cx - elbowX, armY + 0.005, -0.022 * (h / 1.957)),
    handR: new THREE.Vector3(cx - wristX, armY - 0.005, 0.044 * (h / 1.957)),

    upperArmL: new THREE.Vector3(cx + shoulderX, armY, -0.018 * (h / 1.957)),
    foreArmL: new THREE.Vector3(cx + elbowX, armY + 0.005, -0.022 * (h / 1.957)),
    handL: new THREE.Vector3(cx + wristX, armY - 0.005, 0.044 * (h / 1.957)),

    thighR: new THREE.Vector3(cx - sx(0.055), y(0.516), -0.010 * (h / 1.957)),
    shinR: new THREE.Vector3(cx - sx(0.061), y(0.279), -0.015 * (h / 1.957)),
    footR: new THREE.Vector3(cx - sx(0.079), y(0.052), -0.008 * (h / 1.957)),

    thighL: new THREE.Vector3(cx + sx(0.055), y(0.516), -0.010 * (h / 1.957)),
    shinL: new THREE.Vector3(cx + sx(0.061), y(0.279), -0.015 * (h / 1.957)),
    footL: new THREE.Vector3(cx + sx(0.079), y(0.052), -0.008 * (h / 1.957)),
  };
}

/**
 * Computes smooth, artifact-free 4-bone Linear Blend Skinning weights for a vertex
 * of a T-pose humanoid mesh.
 */
function computeVertexWeights(
  meshName: string,
  vx: number,
  vy: number,
  joints: JointCoords,
  h: number
): [number, number, number, number, number, number, number, number] {
  const lower = meshName.toLowerCase();

  // Rigid facial attachments (eyes, lashes, teeth) stay 100% locked to Head
  if (
    lower.includes('eyeball') ||
    lower.includes('eyelash') ||
    lower.includes('teeth')
  ) {
    return [B.HEAD, 0, 0, 0, 1, 0, 0, 0];
  }

  // Head mesh blends smoothly from Chest -> Neck -> Head across the collar/neck
  if (lower.includes('head')) {
    const tHead = smoothstep(joints.neck.y - 0.03 * h, joints.head.y - 0.01 * h, vy);
    const tNeck = smoothstep(joints.neck.y - 0.055 * h, joints.neck.y, vy);
    const wHead = tHead;
    const wNeck = Math.max(0, tNeck * (1 - tHead));
    const wChest = Math.max(0, 1 - wHead - wNeck);
    return [B.HEAD, B.NECK, B.CHEST, 0, wHead, wNeck, wChest, 0];
  }

  // Shoes bind smoothly between Foot and Shin around the ankle cuff
  if (lower.includes('shoe')) {
    const isRight = vx < joints.hips.x;
    const footB = isRight ? B.FOOT_R : B.FOOT_L;
    const shinB = isRight ? B.SHIN_R : B.SHIN_L;
    const tShin = smoothstep(joints.footR.y + 0.015 * h, joints.footR.y + 0.055 * h, vy);
    return [footB, shinB, 0, 0, 1 - tShin, tShin, 0, 0];
  }

  const cx = joints.hips.x;
  const ax = Math.abs(vx - cx);
  const isRight = vx < cx;

  // 1. Arms (outstretched horizontally along +/-X above armpit height)
  const armpitY = joints.upperArmR.y - 0.088 * h;
  const shoulderStartX = Math.abs(joints.upperArmR.x - cx);
  const elbowX = Math.abs(joints.foreArmR.x - cx);
  const wristX = Math.abs(joints.handR.x - cx);

  if (vy >= armpitY && ax >= shoulderStartX * 0.72) {
    const armBlend = smoothstep(shoulderStartX * 0.72, shoulderStartX * 1.18, ax) *
      smoothstep(armpitY, armpitY + 0.042 * h, vy);

    const upperB = isRight ? B.UPPER_ARM_R : B.UPPER_ARM_L;
    const foreB = isRight ? B.FORE_ARM_R : B.FORE_ARM_L;
    const handB = isRight ? B.HAND_R : B.HAND_L;

    const tFore = smoothstep(elbowX - 0.032 * h, elbowX + 0.032 * h, ax);
    const tHand = smoothstep(wristX - 0.022 * h, wristX + 0.020 * h, ax);

    const wHand = armBlend * tHand;
    const wFore = armBlend * Math.max(0, tFore * (1 - tHand));
    const wUpper = armBlend * Math.max(0, 1 - tFore);
    const wChest = Math.max(0, 1 - armBlend);
    return [upperB, foreB, handB, B.CHEST, wUpper, wFore, wHand, wChest];
  }

  // 2. Legs (below pelvis crease)
  const pelvisTopY = joints.hips.y + 0.045 * h;
  const crotchY = joints.hips.y - 0.055 * h;
  if (vy <= pelvisTopY) {
    const legBlend = 1 - smoothstep(crotchY, pelvisTopY, vy);
    const thighB = isRight ? B.THIGH_R : B.THIGH_L;
    const shinB = isRight ? B.SHIN_R : B.SHIN_L;
    const footB = isRight ? B.FOOT_R : B.FOOT_L;

    // Soft cross-center blend right at the shorts crotch so the center seam never splits
    const centerSoft = smoothstep(0.0, 0.032 * h, ax);
    const effLeg = legBlend * (vy < crotchY - 0.04 * h ? 1 : 0.35 + 0.65 * centerSoft);

    const tShin = 1 - smoothstep(joints.shinR.y - 0.038 * h, joints.shinR.y + 0.038 * h, vy);
    const tFoot = 1 - smoothstep(joints.footR.y - 0.015 * h, joints.footR.y + 0.032 * h, vy);

    const wFoot = effLeg * tFoot;
    const wShin = effLeg * Math.max(0, tShin * (1 - tFoot));
    const wThigh = effLeg * Math.max(0, 1 - tShin);
    const wHips = Math.max(0, 1 - effLeg);
    return [thighB, shinB, footB, B.HIPS, wThigh, wShin, wFoot, wHips];
  }

  // 3. Torso (Hips -> Spine -> Chest -> Neck)
  const tSpine = smoothstep(joints.hips.y, joints.spine.y + 0.03 * h, vy);
  const tChest = smoothstep(joints.spine.y, joints.chest.y + 0.04 * h, vy);
  const tNeck = smoothstep(joints.neck.y - 0.055 * h, joints.neck.y + 0.01 * h, vy);

  let wNeck = tNeck;
  let wChest = Math.max(0, tChest * (1 - tNeck));
  let wSpine = Math.max(0, tSpine * (1 - tChest));
  let wHips = Math.max(0, 1 - tSpine);

  const sum = wHips + wSpine + wChest + wNeck;
  if (sum < 1e-5) return [B.CHEST, 0, 0, 0, 1, 0, 0, 0];
  wHips /= sum;
  wSpine /= sum;
  wChest /= sum;
  wNeck /= sum;
  return [B.HIPS, B.SPINE, B.CHEST, B.NECK, wHips, wSpine, wChest, wNeck];
}

// Cache pre-computed skin attributes per template scene so multiple players share GPU buffers!
const preparedGeometryCache = new WeakMap<
  THREE.Group,
  {
    box: THREE.Box3;
    joints: JointCoords;
    meshes: Array<{
      name: string;
      geometry: THREE.BufferGeometry;
      material: THREE.Material | THREE.Material[];
    }>;
  }
>();

function prepareTemplateGeometry(template: THREE.Group) {
  const existing = preparedGeometryCache.get(template);
  if (existing) return existing;

  template.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(template);
  const h = Math.max(0.2, box.max.y - box.min.y);
  const joints = deriveJointCoords(box);

  const meshes: Array<{
    name: string;
    geometry: THREE.BufferGeometry;
    material: THREE.Material | THREE.Material[];
  }> = [];

  const invRoot = new THREE.Matrix4().copy(template.matrixWorld).invert();
  const v = new THREE.Vector3();

  template.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;

    // Clone geometry once into template root space and attach skinIndex / skinWeight attributes
    const geom = mesh.geometry.clone();
    const toRoot = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
    geom.applyMatrix4(toRoot);

    const posAttr = geom.attributes.position as THREE.BufferAttribute;
    const count = posAttr.count;
    const skinIndices = new Uint16Array(count * 4);
    const skinWeights = new Float32Array(count * 4);
    const bindPositions = new Float32Array(count * 3);
    const lowerName = mesh.name.toLowerCase();
    const isBodyMesh = lowerName.includes('body');
    const isBottomMesh = lowerName.includes('outfit_bottom') || lowerName.includes('pant');
    const cx = joints.hips.x;
    const cz = joints.hips.z;
    const minY = box.min.y;
    const knuckleX = joints.handR.x - 0.028 * h;
    const gripCenterY = joints.handR.y - 0.012 * h;

    // Pass 1 for outfit_bottom: measure smooth per-slice centerline of each leg so we can sculpt
    // baggy joggers into crisp above-knee badminton shorts + toned bare knees/calves + crew socks.
    const SLICE_COUNT = 32;
    const SLICE_MAX_NY = 0.46;
    const legCenterX = [new Float32Array(SLICE_COUNT), new Float32Array(SLICE_COUNT)];
    const legCenterZ = [new Float32Array(SLICE_COUNT), new Float32Array(SLICE_COUNT)];
    if (isBottomMesh) {
      const sumX = [new Float64Array(SLICE_COUNT), new Float64Array(SLICE_COUNT)];
      const sumZ = [new Float64Array(SLICE_COUNT), new Float64Array(SLICE_COUNT)];
      const cnt = [new Uint32Array(SLICE_COUNT), new Uint32Array(SLICE_COUNT)];
      for (let i = 0; i < count; i++) {
        v.fromBufferAttribute(posAttr, i);
        const ny = (v.y - minY) / h;
        if (ny < 0 || ny >= SLICE_MAX_NY) continue;
        const side = v.x < cx ? 0 : 1;
        const b = Math.min(SLICE_COUNT - 1, Math.max(0, Math.floor((ny / SLICE_MAX_NY) * SLICE_COUNT)));
        sumX[side][b] += v.x;
        sumZ[side][b] += v.z;
        cnt[side][b]++;
      }
      for (let side = 0; side < 2; side++) {
        const fallbackX = side === 0 ? joints.shinR.x : joints.shinL.x;
        const fallbackZ = side === 0 ? joints.shinR.z : joints.shinL.z;
        for (let b = 0; b < SLICE_COUNT; b++) {
          if (cnt[side][b] > 0) {
            legCenterX[side][b] = sumX[side][b] / cnt[side][b];
            legCenterZ[side][b] = sumZ[side][b] / cnt[side][b];
          } else {
            legCenterX[side][b] = fallbackX;
            legCenterZ[side][b] = fallbackZ;
          }
        }
        // Two-pass [0.25, 0.5, 0.25] smoothing for silky-smooth centerline interpolation
        for (let pass = 0; pass < 2; pass++) {
          const nextX = new Float32Array(legCenterX[side]);
          const nextZ = new Float32Array(legCenterZ[side]);
          for (let b = 1; b < SLICE_COUNT - 1; b++) {
            nextX[b] = 0.25 * legCenterX[side][b - 1] + 0.5 * legCenterX[side][b] + 0.25 * legCenterX[side][b + 1];
            nextZ[b] = 0.25 * legCenterZ[side][b - 1] + 0.5 * legCenterZ[side][b] + 0.25 * legCenterZ[side][b + 1];
          }
          legCenterX[side].set(nextX);
          legCenterZ[side].set(nextZ);
        }
      }
    }

    const shortsHemNY = ATTIRE_HEIGHTS.SHORTS_HEM_NY;
    const sockTopNY = ATTIRE_HEIGHTS.SOCK_TOP_NY;
    let geometryModified = false;

    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(posAttr, i);
      const ny = (v.y - minY) / h;
      const nx = (v.x - cx) / h;
      const nz = (v.z - cz) / h;
      bindPositions[i * 3] = nx;
      bindPositions[i * 3 + 1] = ny;
      bindPositions[i * 3 + 2] = nz;

      // Naturally wrap right-hand T-pose fingers & thumb snugly around the badminton V-grip handle
      // centered at palmCenter = joints.handR + RACKET_MOUNT_LOCAL_POS * (h/1.957)
      if (isBodyMesh && v.x < knuckleX && v.y > joints.upperArmR.y - 0.12 * h) {
        const hs = h / 1.957;
        const palmX = joints.handR.x + RACKET_MOUNT_LOCAL_POS.x * hs;
        const palmY = joints.handR.y + RACKET_MOUNT_LOCAL_POS.y * hs;
        const palmZ = joints.handR.z + RACKET_MOUNT_LOCAL_POS.z * hs;
        const isThumb = v.z > joints.handR.z + 0.038 * h;
        const distPastKnuckle = knuckleX - v.x;
        if (isThumb) {
          // Thumb wraps diagonally across the upper bevel of the handle (V-grip trigger!)
          const tCurl = Math.min(1.65, distPastKnuckle / (0.042 * h));
          const tr = 0.0175 * hs;
          v.x = palmX - Math.sin(tCurl) * tr * 1.15;
          v.y = palmY + Math.cos(tCurl) * tr * 1.10;
          v.z = palmZ + 0.024 * hs + (v.z - (joints.handR.z + 0.044 * h)) * 0.42;
        } else {
          // Four fingers wrap snugly around the polyurethane grip cylinder (radius ~17mm)
          const curlAngle = Math.min(2.85, distPastKnuckle / (0.030 * h));
          const r = Math.max(0.0145 * hs, 0.0205 * hs - distPastKnuckle * 0.04);
          v.x = palmX + 0.008 * hs - Math.sin(curlAngle) * r * 1.10;
          v.y = palmY + Math.cos(curlAngle) * r * 1.20 + (v.y - gripCenterY) * 0.25;
          v.z = palmZ + (v.z - palmZ) * 0.62;
        }
        posAttr.setXYZ(i, v.x, v.y, v.z);
        geometryModified = true;
      } else if (isBodyMesh && ny < 0.125) {
        // Slightly tuck tiny ankle stubs inward so they never z-fight through the pro crew socks
        const footC = v.x < cx ? joints.footR : joints.footL;
        v.x = footC.x + (v.x - footC.x) * 0.80;
        v.z = footC.z + (v.z - footC.z) * 0.80;
        posAttr.setXYZ(i, v.x, v.y, v.z);
        geometryModified = true;
      } else if (isBottomMesh && ny < 0.42) {
        // Sculpt baggy joggers into authentic athletic badminton shorts + toned bare knees/calves + crew socks
        const side = v.x < cx ? 0 : 1;
        const fIdx = Math.min(SLICE_COUNT - 1.001, Math.max(0, (ny / SLICE_MAX_NY) * (SLICE_COUNT - 1)));
        const b0 = Math.floor(fIdx);
        const b1 = Math.min(SLICE_COUNT - 1, b0 + 1);
        const frac = fIdx - b0;
        const lcx = legCenterX[side][b0] * (1 - frac) + legCenterX[side][b1] * frac;
        const lcz = legCenterZ[side][b0] * (1 - frac) + legCenterZ[side][b1] * frac;
        const dx = v.x - lcx;
        const dz = v.z - lcz;

        let newX = v.x;
        let newZ = v.z;
        if (ny >= shortsHemNY) {
          // Subtle relaxed athletic shorts drape flaring slightly toward the above-knee hem
          const flare = (1 - smoothstep(shortsHemNY + 0.004, shortsHemNY + 0.075, ny)) * 0.048;
          newX = lcx + dx * (1.0 + flare);
          newZ = lcz + dz * (1.0 + flare);
        } else {
          // Smooth 3D overhang step immediately below shorts hem -> bare athletic thigh/knee/calf
          const stepT = smoothstep(shortsHemNY - 0.017, shortsHemNY, ny); // 0 below step, 1 at hem lip
          const angle = Math.atan2(dz, dx);
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);

          // Sculpted athletic leg anatomical cross-section (eliminates baggy jogger crease lumps!)
          const s = h / 1.957;
          const thighFill = smoothstep(0.275, 0.330, ny);
          const calfBulge = Math.exp(-Math.pow((ny - 0.215) / 0.050, 2));
          const ankleTaper = 1 - smoothstep(0.085, 0.195, ny);
          const inSock = 1 - smoothstep(sockTopNY - 0.008, sockTopNY + 0.002, ny);
          const isRear = sinA < 0 ? -sinA : 0; // gastrocnemius fullness on rear (-Z) calf

          const targetRx = (0.051 + thighFill * 0.013 + calfBulge * 0.005 - ankleTaper * 0.011 + inSock * 0.003) * s;
          const targetRz = (0.054 + thighFill * 0.013 + calfBulge * (0.004 + isRear * 0.008) - ankleTaper * 0.009 + inSock * 0.003) * s;

          const smoothLegX = lcx + cosA * targetRx;
          const smoothLegZ = lcz + sinA * targetRz;
          // Retain 18% original organic variation + 82% smooth sculpted athletic leg contour
          const rawLegX = lcx + dx * 0.76;
          const rawLegZ = lcz + dz * 0.76;
          const legX = rawLegX * 0.18 + smoothLegX * 0.82;
          const legZ = rawLegZ * 0.18 + smoothLegZ * 0.82;

          const hemX = lcx + dx * 1.048;
          const hemZ = lcz + dz * 1.048;
          newX = legX * (1 - stepT) + hemX * stepT;
          newZ = legZ * (1 - stepT) + hemZ * stepT;
        }

        v.x = newX;
        v.z = newZ;
        posAttr.setXYZ(i, v.x, v.y, v.z);
        geometryModified = true;
      }

      const w = computeVertexWeights(mesh.name, v.x, v.y, joints, h);
      const i4 = i * 4;
      skinIndices[i4] = w[0];
      skinIndices[i4 + 1] = w[1];
      skinIndices[i4 + 2] = w[2];
      skinIndices[i4 + 3] = w[3];
      skinWeights[i4] = w[4];
      skinWeights[i4 + 1] = w[5];
      skinWeights[i4 + 2] = w[6];
      skinWeights[i4 + 3] = w[7];
    }

    if (geometryModified) {
      posAttr.needsUpdate = true;
      geom.computeVertexNormals();
    }
    geom.setAttribute('aBindPos', new THREE.Float32BufferAttribute(bindPositions, 3));
    geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
    geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

    meshes.push({
      name: mesh.name,
      geometry: geom,
      material: mesh.material,
    });
  });

  const data = { box, joints, meshes };
  preparedGeometryCache.set(template, data);
  return data;
}

/**
 * Builds an independent GPU-skinned humanoid rig instance from an unrigged T-pose GLB template.
 * Multiple players share the vertex/texture GPU memory while each gets an independent 17-bone Skeleton.
 */
export function buildAutoRiggedInstance(
  template: THREE.Group,
  targetHeight = 1.80
): HumanoidBoneRig {
  const prepared = prepareTemplateGeometry(template);
  const { box, joints, meshes } = prepared;
  const nativeH = Math.max(0.2, box.max.y - box.min.y);
  const scale = targetHeight / nativeH;

  const root = new THREE.Group();
  const rigContainer = new THREE.Group();
  rigContainer.scale.setScalar(scale);
  rigContainer.position.y = -box.min.y * scale;
  root.add(rigContainer);

  // Build hierarchical 17-bone skeleton with exact local offsets
  const makeBone = (name: string, worldPos: THREE.Vector3, parent?: THREE.Bone, parentWorld?: THREE.Vector3) => {
    const bone = new THREE.Bone();
    bone.name = name;
    if (parent && parentWorld) {
      bone.position.copy(worldPos).sub(parentWorld);
      parent.add(bone);
    } else {
      bone.position.copy(worldPos);
    }
    return bone;
  };

  const hips = makeBone('Hips', joints.hips);
  const spine = makeBone('Spine', joints.spine, hips, joints.hips);
  const chest = makeBone('Chest', joints.chest, spine, joints.spine);
  const neck = makeBone('Neck', joints.neck, chest, joints.chest);
  const head = makeBone('Head', joints.head, neck, joints.neck);

  const upperArmR = makeBone('UpperArmR', joints.upperArmR, chest, joints.chest);
  upperArmR.rotation.order = UPPER_ARM_R_ORDER;
  const foreArmR = makeBone('ForeArmR', joints.foreArmR, upperArmR, joints.upperArmR);
  foreArmR.rotation.order = FORE_ARM_R_ORDER;
  const handR = makeBone('HandR', joints.handR, foreArmR, joints.foreArmR);

  const upperArmL = makeBone('UpperArmL', joints.upperArmL, chest, joints.chest);
  const foreArmL = makeBone('ForeArmL', joints.foreArmL, upperArmL, joints.upperArmL);
  const handL = makeBone('HandL', joints.handL, foreArmL, joints.foreArmL);

  const thighR = makeBone('ThighR', joints.thighR, hips, joints.hips);
  const shinR = makeBone('ShinR', joints.shinR, thighR, joints.thighR);
  const footR = makeBone('FootR', joints.footR, shinR, joints.shinR);

  const thighL = makeBone('ThighL', joints.thighL, hips, joints.hips);
  const shinL = makeBone('ShinL', joints.shinL, thighL, joints.thighL);
  const footL = makeBone('FootL', joints.footL, shinL, joints.shinL);

  rigContainer.add(hips);

  const boneArray: THREE.Bone[] = [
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
  ];

  // Update world matrices in bind pose before binding SkinnedMeshes
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(boneArray);

  const attireUniforms = createAttireUniforms();
  const appearanceUniforms = createAppearanceUniforms();
  const outfitMaterials = {
    top: [] as THREE.MeshStandardMaterial[],
    bottom: [] as THREE.MeshStandardMaterial[],
    shoes: [] as THREE.MeshStandardMaterial[],
    skin: [] as THREE.MeshStandardMaterial[],
    headSkin: [] as THREE.MeshStandardMaterial[],
    eyes: [] as THREE.MeshStandardMaterial[],
    hair: [] as THREE.MeshStandardMaterial[],
    sweatband: [] as THREE.MeshStandardMaterial[],
  };
  let headGeometry: THREE.BufferGeometry | undefined;

  for (const m of meshes) {
    const lower = m.name.toLowerCase();
    if (lower.includes('head') && !headGeometry) {
      headGeometry = m.geometry;
    }
    // Clone outfit, hair & skin materials per-player for crisp broadcast PBR shading & pro BWF attire
    const cloneMat = (mat: THREE.Material): THREE.Material => {
      const c = mat.clone();
      if ((c as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const std = c as THREE.MeshStandardMaterial;
        if (lower.includes('outfit_top') || lower.includes('shirt') || lower.includes('jersey')) {
          applyBadmintonJerseyShader(std, attireUniforms.jersey);
          outfitMaterials.top.push(std);
        } else if (lower.includes('outfit_bottom') || lower.includes('short') || lower.includes('pant')) {
          applyBadmintonShortsAndLegsShader(std, attireUniforms.bottom);
          outfitMaterials.bottom.push(std);
        } else if (lower.includes('shoe')) {
          applyBadmintonShoesShader(std, attireUniforms.shoes);
          outfitMaterials.shoes.push(std);
        } else if (lower.includes('eyeball')) {
          applyBadmintonEyeShader(std, appearanceUniforms.eyes);
          outfitMaterials.eyes.push(std);
        } else if (lower.includes('hair')) {
          outfitMaterials.hair.push(std);
        } else if (lower.includes('head')) {
          applyBadmintonHeadShader(std, appearanceUniforms.head);
          outfitMaterials.headSkin.push(std);
        } else if (lower.includes('body')) {
          outfitMaterials.skin.push(std);
        }
      }
      return c;
    };

    const matInstance = Array.isArray(m.material)
      ? m.material.map(cloneMat)
      : cloneMat(m.material);

    const skinned = new THREE.SkinnedMesh(m.geometry, matInstance);
    skinned.name = m.name;
    // Skip shadow casting on 13.6k internal mouth/teeth/eyelash triangles while preserving full visual fidelity
    const isMicroFaceDetail =
      lower.includes('eyelash') || lower.includes('teeth') || lower.includes('eyeball');
    skinned.castShadow = !isMicroFaceDetail;
    skinned.receiveShadow = !isMicroFaceDetail;
    skinned.frustumCulled = false; // animated skinned bounding sphere can shift during dives/jumps
    rigContainer.add(skinned);
    skinned.bind(skeleton);
  }

  // Attach skull-conformal multi-style 3D hair directly to Head bone so it moves rigidly with head rotations
  const conformalHair = buildConformalHairSystem(headGeometry, nativeH, joints.head);
  if (conformalHair) {
    head.add(conformalHair.root);
  }

  // Mount snug pro terry-cloth wrist sweatband onto racket forearm (foreArmR)
  const sweatband = buildWristSweatbandMesh(nativeH, joints.foreArmR, joints.handR);
  foreArmR.add(sweatband.group);
  outfitMaterials.sweatband.push(...sweatband.materials);

  // True BWF Index-Trigger Handshake V-Grip mount centered inside curled palm & fingers:
  // Butt cap protrudes ~2.5cm below heel of palm, shaft exits cleanly through thumb/index V-crease,
  // and forehand string bed aligns naturally with the palm plane!
  const racketMount = new THREE.Group();
  racketMount.position.copy(RACKET_MOUNT_LOCAL_POS).multiplyScalar(nativeH / 1.957);
  racketMount.quaternion.copy(RACKET_MOUNT_QUAT);
  // Compensate parent scale so racket stays true regulation 0.675m BWF length
  racketMount.scale.setScalar(1 / scale);
  handR.add(racketMount);

  const thighLen = joints.thighR.distanceTo(joints.shinR);
  const shinLen = joints.shinR.distanceTo(joints.footR);
  const upperArmLen = joints.upperArmR.distanceTo(joints.foreArmR);
  const foreArmLen = joints.foreArmR.distanceTo(joints.handR);
  const footSoleHeight = Math.max(0.04, joints.footR.y - box.min.y);
  const hipHalfWidth = Math.abs(joints.thighR.x - joints.hips.x);

  return {
    root,
    skeleton,
    bones: {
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
    },
    racketMount,
    outfitMaterials,
    attireUniforms,
    appearanceUniforms,
    conformalHair,
    isTPose: true,
    restHipY: joints.hips.y,
    restHipX: joints.hips.x,
    restHipZ: joints.hips.z,
    metrics: {
      scale,
      groundY: box.min.y,
      footSoleHeight,
      thighLen,
      shinLen,
      upperArmLen,
      foreArmLen,
      hipHalfWidth,
    },
  };
}
