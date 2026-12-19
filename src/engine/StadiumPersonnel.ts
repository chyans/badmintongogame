import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec3 } from '@shared/types.ts';

export interface OfficialVisualSpec {
  topColor: string;
  collarColor: string;
  pantsColor: string;
  shoeColor?: string;
  skinColor: string;
  hairColor?: string;
  capColor?: string;
  trackHead?: boolean;
  pose?: 'seated_chair' | 'seated_umpire' | 'kneeling_photo' | 'standing_cam';
  withClipboard?: boolean;
  withCamera?: boolean;
  withHeadset?: boolean;
}

export interface ArticulatedHuman {
  root: THREE.Group;
  torsoPivot: THREE.Group;
  headPivot: THREE.Group;
  armLPivot: THREE.Group;
  forearmLPivot: THREE.Group;
  armRPivot: THREE.Group;
  forearmRPivot: THREE.Group;
  isGlbRig?: boolean;
}

export interface LineJudgeAgent {
  rig: ArticulatedHuman;
  pos: THREE.Vector3;
  baseYaw: number;
  role: 'baseline' | 'sideline';
  sideSign: number;
  signalType: 'none' | 'in' | 'out';
  signalTimer: number;
  blend: number;
  phase: number;
}

export interface AmbientCrewAgent {
  rig: ArticulatedHuman;
  pos: THREE.Vector3;
  baseYaw: number;
  kind: 'service_judge' | 'coach' | 'photographer' | 'cam_op' | 'tech_official';
  phase: number;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

let sharedOfficialMat: THREE.MeshStandardMaterial | null = null;
function getOfficialSharedMaterial(): THREE.MeshStandardMaterial {
  if (!sharedOfficialMat) {
    sharedOfficialMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.04,
    });
  }
  return sharedOfficialMat;
}

function bakeColor(
  geo: THREE.BufferGeometry,
  hexColor: string
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (g.attributes.uv) g.deleteAttribute('uv');
  const pos = g.attributes.position;
  const col = new THREE.Color(hexColor);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.dispose();
  return g;
}

function mergeBakedParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 1) return parts[0];
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Builds an articulated, realistic human figure for officials, coaches, photographers,
 * and broadcast crew using vertex-colored merged sub-meshes and 1 shared material (~6 draw calls
 * per official instead of ~20!). Feet rest cleanly at `y = -0.46` (floor level when chair seat is at `y = 0.46`).
 */
export function buildArticulatedOfficial(spec: OfficialVisualSpec): ArticulatedHuman {
  const root = new THREE.Group();
  const mat = getOfficialSharedMaterial();
  const pose = spec.pose ?? 'seated_chair';
  const shoeCol = spec.shoeColor ?? '#1b1f26';
  const hairCol = spec.hairColor ?? '#1c1816';
  const darkGearCol = '#181b22';

  // 1. Lower Body (1 merged mesh per official; ArenaScene batches stationary ones across officials too)
  const lowerParts: THREE.BufferGeometry[] = [];
  if (pose === 'standing_cam') {
    for (const lz of [-0.09, 0.09]) {
      const th = new THREE.CylinderGeometry(0.068, 0.056, 0.40, 7);
      th.rotateZ(0.05);
      th.translate(0, 0.66, lz);
      lowerParts.push(bakeColor(th, spec.pantsColor));

      const cf = new THREE.CylinderGeometry(0.054, 0.042, 0.39, 7);
      cf.translate(-0.02, 0.25, lz);
      lowerParts.push(bakeColor(cf, spec.pantsColor));

      const sh = new THREE.BoxGeometry(0.22, 0.07, 0.095);
      sh.translate(0.04, 0.035, lz);
      lowerParts.push(bakeColor(sh, shoeCol));
    }
  } else if (pose === 'kneeling_photo') {
    const thL = new THREE.CylinderGeometry(0.068, 0.056, 0.34, 7);
    thL.rotateZ(Math.PI / 2 - 0.18);
    thL.translate(0.14, 0.36, 0.11);
    lowerParts.push(bakeColor(thL, spec.pantsColor));

    const cfL = new THREE.CylinderGeometry(0.052, 0.040, 0.33, 7);
    cfL.translate(0.26, 0.17, 0.11);
    lowerParts.push(bakeColor(cfL, spec.pantsColor));

    const shL = new THREE.BoxGeometry(0.20, 0.065, 0.09);
    shL.translate(0.30, 0.032, 0.11);
    lowerParts.push(bakeColor(shL, shoeCol));

    const thR = new THREE.CylinderGeometry(0.066, 0.054, 0.36, 7);
    thR.rotateZ(-0.25);
    thR.translate(-0.02, 0.22, -0.10);
    lowerParts.push(bakeColor(thR, spec.pantsColor));

    const cfR = new THREE.CylinderGeometry(0.050, 0.038, 0.33, 7);
    cfR.rotateZ(Math.PI / 2 - 0.12);
    cfR.translate(-0.14, 0.06, -0.10);
    lowerParts.push(bakeColor(cfR, spec.pantsColor));

    const shR = new THREE.BoxGeometry(0.18, 0.065, 0.088);
    shR.rotateZ(1.25);
    shR.translate(-0.28, 0.045, -0.10);
    lowerParts.push(bakeColor(shR, shoeCol));
  } else {
    const shinDrop = pose === 'seated_umpire' ? -0.22 : -0.24;
    const shoeY = pose === 'seated_umpire' ? -0.43 : -0.445;
    const pelv = new THREE.BoxGeometry(0.22, 0.11, 0.29);
    pelv.translate(-0.02, 0.04, 0);
    lowerParts.push(bakeColor(pelv, spec.pantsColor));

    for (const lz of [-0.088, 0.088]) {
      const th = new THREE.CylinderGeometry(0.064, 0.054, 0.32, 7);
      th.rotateZ(Math.PI / 2);
      th.translate(0.12, 0.055, lz);
      lowerParts.push(bakeColor(th, spec.pantsColor));

      const cf = new THREE.CylinderGeometry(0.050, 0.038, 0.34, 7);
      cf.rotateZ(0.06);
      cf.translate(0.255, shinDrop, lz);
      lowerParts.push(bakeColor(cf, spec.pantsColor));

      const sh = new THREE.BoxGeometry(0.20, 0.065, 0.09);
      sh.translate(0.295, shoeY, lz);
      lowerParts.push(bakeColor(sh, shoeCol));
    }
  }
  root.add(new THREE.Mesh(mergeBakedParts(lowerParts), mat));

  // 2. Torso pivot (merged lowerTorso + chest + collar + neck + optional clipboard/camera!)
  const torsoPivot = new THREE.Group();
  torsoPivot.userData.noMerge = true;
  torsoPivot.position.set(
    pose === 'kneeling_photo' ? 0.02 : -0.02,
    pose === 'standing_cam' ? 0.88 : pose === 'kneeling_photo' ? 0.42 : 0.08,
    0
  );
  root.add(torsoPivot);

  const torsoParts: THREE.BufferGeometry[] = [];
  const lowerT = new THREE.CylinderGeometry(0.145, 0.125, 0.24, 8);
  lowerT.scale(0.76, 1, 1.15);
  lowerT.translate(0, 0.12, 0);
  torsoParts.push(bakeColor(lowerT, spec.topColor));

  const ch = new THREE.CylinderGeometry(0.165, 0.145, 0.26, 8);
  ch.scale(0.74, 1, 1.18);
  ch.translate(0, 0.31, 0);
  torsoParts.push(bakeColor(ch, spec.topColor));

  const colGeo = new THREE.CylinderGeometry(0.082, 0.105, 0.06, 8);
  colGeo.translate(0.015, 0.435, 0);
  torsoParts.push(bakeColor(colGeo, spec.collarColor));

  const nk = new THREE.CylinderGeometry(0.044, 0.048, 0.085, 6);
  nk.translate(0.01, 0.475, 0);
  torsoParts.push(bakeColor(nk, spec.skinColor));

  if (spec.withClipboard) {
    const pad = new THREE.BoxGeometry(0.18, 0.016, 0.24);
    pad.rotateZ(-0.22);
    pad.translate(0.24, 0.06, 0);
    torsoParts.push(bakeColor(pad, darkGearCol));
  }
  if (spec.withCamera) {
    const dslr = new THREE.BoxGeometry(0.10, 0.09, 0.14);
    dslr.translate(0.24, 0.45, 0.02);
    torsoParts.push(bakeColor(dslr, darkGearCol));
    const tele = new THREE.CylinderGeometry(0.042, 0.036, 0.24, 9);
    tele.rotateZ(Math.PI / 2);
    tele.translate(0.39, 0.45, 0.02);
    torsoParts.push(bakeColor(tele, '#e5e7eb'));
  }
  torsoPivot.add(new THREE.Mesh(mergeBakedParts(torsoParts), mat));

  // 3. Head pivot (merged cranium + nose + hair/cap + headset!)
  const headPivot = new THREE.Group();
  headPivot.position.set(0.015, 0.56, 0);
  torsoPivot.add(headPivot);

  const headParts: THREE.BufferGeometry[] = [];
  const cran = new THREE.SphereGeometry(0.102, 9, 7);
  cran.scale(0.96, 1.08, 0.88);
  headParts.push(bakeColor(cran, spec.skinColor));

  const ns = new THREE.BoxGeometry(0.028, 0.036, 0.022);
  ns.translate(0.095, -0.005, 0);
  headParts.push(bakeColor(ns, spec.skinColor));

  if (spec.capColor) {
    const crown = new THREE.SphereGeometry(0.109, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.54);
    crown.scale(0.98, 1.0, 0.90);
    crown.translate(0, 0.015, 0);
    headParts.push(bakeColor(crown, spec.capColor));
    const visor = new THREE.BoxGeometry(0.115, 0.016, 0.135);
    visor.rotateZ(-0.14);
    visor.translate(0.10, 0.03, 0);
    headParts.push(bakeColor(visor, spec.capColor));
  } else {
    const hair = new THREE.SphereGeometry(0.107, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.58);
    hair.scale(0.98, 1.0, 0.90);
    hair.rotateZ(0.18);
    hair.translate(-0.006, 0.018, 0);
    headParts.push(bakeColor(hair, hairCol));
  }

  if (spec.withHeadset) {
    const band = new THREE.TorusGeometry(0.105, 0.009, 5, 12, Math.PI);
    band.rotateY(Math.PI / 2);
    band.translate(0, 0.02, 0);
    headParts.push(bakeColor(band, darkGearCol));
    for (const ez of [-0.095, 0.095]) {
      const cup = new THREE.CylinderGeometry(0.028, 0.028, 0.024, 7);
      cup.rotateX(Math.PI / 2);
      cup.translate(0, -0.01, ez);
      headParts.push(bakeColor(cup, darkGearCol));
    }
    const mic = new THREE.BoxGeometry(0.09, 0.008, 0.008);
    mic.rotateY(-0.35);
    mic.translate(0.06, -0.04, 0.085);
    headParts.push(bakeColor(mic, darkGearCol));
  }
  headPivot.add(new THREE.Mesh(mergeBakedParts(headParts), mat));

  // 4. Articulated arms (merged forearm + hand!)
  const buildArm = (sideSign: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.0, 0.39, sideSign * 0.195);
    torsoPivot.add(shoulder);

    const upperG = new THREE.CylinderGeometry(0.042, 0.036, 0.22, 6);
    upperG.translate(0, -0.11, 0);
    shoulder.add(new THREE.Mesh(bakeColor(upperG, spec.topColor), mat));

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.22, 0);
    shoulder.add(elbow);

    const foreG = new THREE.CylinderGeometry(0.035, 0.028, 0.20, 6);
    foreG.translate(0, -0.105, 0);
    const handG = new THREE.SphereGeometry(0.034, 6, 5);
    handG.scale(1.1, 0.85, 0.7);
    handG.translate(0, -0.21, 0);
    elbow.add(new THREE.Mesh(mergeBakedParts([bakeColor(foreG, spec.skinColor), bakeColor(handG, spec.skinColor)]), mat));

    return { shoulder, elbow };
  };

  const left = buildArm(-1);
  const right = buildArm(1);

  if (pose === 'kneeling_photo') {
    left.shoulder.rotation.set(0, -0.25, 0.85);
    left.elbow.rotation.set(0, 0, 1.35);
    right.shoulder.rotation.set(0, 0.25, 0.88);
    right.elbow.rotation.set(0, 0, 1.32);
    torsoPivot.rotation.z = -0.14;
  } else if (pose === 'standing_cam') {
    left.shoulder.rotation.set(0, -0.18, 0.72);
    left.elbow.rotation.set(0, 0, 0.68);
    right.shoulder.rotation.set(0, 0.18, 0.72);
    right.elbow.rotation.set(0, 0, 0.68);
  } else {
    left.shoulder.rotation.set(0.08, -0.14, 0.32);
    left.elbow.rotation.set(-0.08, 0, 1.08);
    right.shoulder.rotation.set(-0.08, 0.14, 0.32);
    right.elbow.rotation.set(0.08, 0, 1.08);
  }

  return {
    root,
    torsoPivot,
    headPivot,
    armLPivot: left.shoulder,
    forearmLPivot: left.elbow,
    armRPivot: right.shoulder,
    forearmRPivot: right.elbow,
  };
}

export class OfficialsController {
  private umpire: ArticulatedHuman | null = null;
  private lineJudges: LineJudgeAgent[] = [];
  private crew: AmbientCrewAgent[] = [];
  private time = 0;
  private umpireNodTimer = 0;

  public setUmpire(rig: ArticulatedHuman): void {
    this.umpire = rig;
  }

  public addLineJudge(
    rig: ArticulatedHuman,
    pos: THREE.Vector3,
    baseYaw: number,
    role: 'baseline' | 'sideline',
    sideSign: number
  ): void {
    this.lineJudges.push({
      rig,
      pos,
      baseYaw,
      role,
      sideSign,
      signalType: 'none',
      signalTimer: 0,
      blend: 0,
      phase: this.lineJudges.length * 0.9,
    });
  }

  public addCrewAgent(
    rig: ArticulatedHuman,
    pos: THREE.Vector3,
    baseYaw: number,
    kind: AmbientCrewAgent['kind']
  ): void {
    this.crew.push({ rig, pos, baseYaw, kind, phase: this.crew.length * 1.15 });
  }

  public triggerLineCall(type: 'in' | 'out', callPos: Vec3): void {
    if (this.lineJudges.length === 0) return;

    const nearEnd = Math.abs(callPos.z) > 5.0;
    let best: LineJudgeAgent | null = null;
    let bestDist = Infinity;

    for (const j of this.lineJudges) {
      const roleBias =
        (nearEnd && j.role === 'baseline') || (!nearEnd && j.role === 'sideline') ? 0 : 2.5;
      const d = Math.hypot(j.pos.x - callPos.x, j.pos.z - callPos.z) + roleBias;
      if (d < bestDist) {
        bestDist = d;
        best = j;
      }
    }

    if (best) {
      best.signalType = type;
      best.signalTimer = 1.65;
    }
    if (this.umpire) {
      this.umpireNodTimer = 0.75;
    }
  }

  public update(dt: number, shuttlePos?: Vec3): void {
    this.time += dt;

    if (this.umpire) {
      const u = this.umpire;
      const breath = Math.sin(this.time * 1.55) * 0.015;
      u.torsoPivot.rotation.z = -0.04 + breath;

      if (shuttlePos) {
        const dx = shuttlePos.x - -4.35;
        const dz = shuttlePos.z;
        const yaw = Math.max(-0.62, Math.min(0.62, -Math.atan2(dz, Math.max(1.8, dx))));
        const pitch = Math.max(-0.18, Math.min(0.32, (shuttlePos.y - 1.9) * 0.08));
        u.headPivot.rotation.y += (yaw - u.headPivot.rotation.y) * Math.min(1, dt * 6);
        u.headPivot.rotation.z += (pitch - u.headPivot.rotation.z) * Math.min(1, dt * 5);
      }

      const restArmZ = u.isGlbRig ? 0.14 : 0.34;
      const restForeZ = u.isGlbRig ? 0.56 : 1.08;
      u.armLPivot.rotation.set(0.06, -0.08, restArmZ);
      u.forearmLPivot.rotation.set(-0.08, 0, restForeZ);
      u.forearmRPivot.rotation.set(0.08, 0, restForeZ);

      if (this.umpireNodTimer > 0) {
        this.umpireNodTimer = Math.max(0, this.umpireNodTimer - dt);
        const tap = Math.sin(this.umpireNodTimer * 12) * 0.12;
        u.armRPivot.rotation.z = restArmZ + 0.04 + tap;
      } else {
        u.armRPivot.rotation.z += (restArmZ - u.armRPivot.rotation.z) * Math.min(1, dt * 6);
      }
    }

    for (const j of this.lineJudges) {
      const r = j.rig;
      const restArmZ = r.isGlbRig ? 0.16 : 0.32;
      const restForeZ = r.isGlbRig ? 0.54 : 1.08;
      const breath = Math.sin(this.time * 1.6 + j.phase) * 0.018;

      if (j.signalTimer > 0) {
        j.signalTimer = Math.max(0, j.signalTimer - dt);
        j.blend = Math.min(1, j.blend + dt * 8.5);
      } else {
        j.blend = Math.max(0, j.blend - dt * 5.0);
        if (j.blend <= 0.01) j.signalType = 'none';
      }

      if (shuttlePos && j.signalTimer <= 0.2) {
        const worldAngle = Math.atan2(-(shuttlePos.z - j.pos.z), shuttlePos.x - j.pos.x);
        let relYaw = worldAngle - j.baseYaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        const clampedYaw = Math.max(-0.48, Math.min(0.48, relYaw));
        r.headPivot.rotation.y += (clampedYaw - r.headPivot.rotation.y) * Math.min(1, dt * 5.5);
        const headPitch = Math.max(-0.22, Math.min(0.18, (shuttlePos.y - 1.2) * 0.07));
        r.headPivot.rotation.z += (headPitch - r.headPivot.rotation.z) * Math.min(1, dt * 5);
      }

      const b = j.blend;
      if (j.signalType === 'out' && b > 0.005) {
        r.torsoPivot.rotation.z = (-0.08 * (1 - b)) + breath;
        r.armLPivot.rotation.set(0.08 * (1 - b) - 1.48 * b, -0.14 * (1 - b), restArmZ * (1 - b) + 0.12 * b);
        r.forearmLPivot.rotation.set(-0.08 * (1 - b), 0, restForeZ * (1 - b) + 0.08 * b);
        r.armRPivot.rotation.set(-0.08 * (1 - b) + 1.48 * b, 0.14 * (1 - b), restArmZ * (1 - b) + 0.12 * b);
        r.forearmRPivot.rotation.set(0.08 * (1 - b), 0, restForeZ * (1 - b) + 0.08 * b);
        const umpireAngle = Math.atan2(-j.pos.z, -4.35 - j.pos.x) - j.baseYaw;
        r.headPivot.rotation.y += (Math.max(-0.6, Math.min(0.6, umpireAngle)) - r.headPivot.rotation.y) * dt * 6;
      } else if (j.signalType === 'in' && b > 0.005) {
        r.torsoPivot.rotation.z = -0.12 * b + breath;
        r.armRPivot.rotation.set(0, 0.08, restArmZ * (1 - b) + 0.78 * b);
        r.forearmRPivot.rotation.set(0, 0, restForeZ * (1 - b) + 0.12 * b);
        r.armLPivot.rotation.set(0.08, -0.14, restArmZ);
        r.forearmLPivot.rotation.set(-0.08, 0, restForeZ);
      } else {
        r.torsoPivot.rotation.z = -0.08 + breath;
        r.armLPivot.rotation.set(0.08, -0.14, restArmZ);
        r.forearmLPivot.rotation.set(-0.08, 0, restForeZ);
        r.armRPivot.rotation.set(-0.08, 0.14, restArmZ);
        r.forearmRPivot.rotation.set(0.08, 0, restForeZ);
      }
    }

    for (const c of this.crew) {
      const r = c.rig;
      const idle = Math.sin(this.time * 1.45 + c.phase);
      r.torsoPivot.rotation.z = (c.kind === 'photographer' ? -0.14 : -0.04) + idle * 0.016;

      if (shuttlePos) {
        const worldAngle = Math.atan2(-(shuttlePos.z - c.pos.z), shuttlePos.x - c.pos.x);
        let relYaw = worldAngle - c.baseYaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        const clamped = Math.max(-0.5, Math.min(0.5, relYaw));
        if (c.kind === 'photographer' || c.kind === 'cam_op') {
          r.torsoPivot.rotation.y += (clamped * 0.55 - r.torsoPivot.rotation.y) * Math.min(1, dt * 3.5);
          r.headPivot.rotation.y += (clamped * 0.35 - r.headPivot.rotation.y) * Math.min(1, dt * 4.5);
        } else {
          r.headPivot.rotation.y += (clamped - r.headPivot.rotation.y) * Math.min(1, dt * 4.5);
        }
      }
    }
  }
}

export interface SeatSlot {
  x: number;
  y: number;
  z: number;
  rotY: number;
  upper: boolean;
}

interface FanInstanceData {
  seat: SeatSlot;
  scaleH: number;
  scaleW: number;
  leanBase: number;
  yawJitter: number;
  baseHeadYaw: number;
  headPhase: number;
  reactLag: number;
  cheerRole: 'clap' | 'raise' | 'seated_nod';
  chatPartnerYaw: number;
  armRestPose: 'lap' | 'crossed' | 'forward';
  hairType: number; // 0 short, 1 long, 2 bun, 3 cap
  hairSubIdx: number; // packed slot inside hairLong/hairBun/capBrim InstancedMesh
  lowerArmSlot: number; // >= 0 only for lower-bowl spectators (eliminates 4x220 upper arm instances!)
}

/**
 * High-performance Low-Triangle LOD Instanced Spectator System (~160k tris instead of 1.66M!).
 */
export class SpectatorCrowdSystem {
  private fans: FanInstanceData[] = [];
  private lowerFans: number[] = [];
  private upperFans: number[] = [];

  private torsoInst!: THREE.InstancedMesh;
  private collarInst!: THREE.InstancedMesh;
  private neckInst!: THREE.InstancedMesh;
  private headInst!: THREE.InstancedMesh;
  private hairShortInst!: THREE.InstancedMesh;
  private hairLongInst: THREE.InstancedMesh | null = null;
  private hairBunInst: THREE.InstancedMesh | null = null;
  private capBrimInst: THREE.InstancedMesh | null = null;
  private armLInst!: THREE.InstancedMesh;
  private armRInst!: THREE.InstancedMesh;
  private forearmLInst!: THREE.InstancedMesh;
  private forearmRInst!: THREE.InstancedMesh;

  private cheerTimer = 0;
  private cheerIntensity = 1.0;
  private time = 0;
  private lowLodAcc = 0;
  private highLodAcc = 0;
  private lowerOddBatch = false;
  private armsDirtyAfterCheer = true;
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, seatSlots: SeatSlot[]) {
    const occupied = seatSlots.filter((sp, i) => hash01(i * 11 + 17) < (sp.upper ? 0.72 : 0.86));
    const n = occupied.length;

    // Grounded stationary lower anatomy merged into 2 low-poly static InstancedMeshes (~95 tris vs 480)
    const buildMergedLowerBodyGeo = (): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      const pelv = new THREE.BoxGeometry(0.24, 0.11, 0.28);
      pelv.translate(0, 0.12, 0.03);
      parts.push(pelv);
      for (const side of [-1, 1]) {
        const lx = -side * 0.088;
        const th = new THREE.CylinderGeometry(0.062, 0.052, 0.29, 4);
        th.rotateX(Math.PI / 2);
        th.translate(lx, 0.125, 0.16);
        parts.push(th);
        const cf = new THREE.CylinderGeometry(0.048, 0.038, 0.30, 4);
        cf.rotateX(0.05);
        cf.translate(lx, -0.02, 0.275);
        parts.push(cf);
      }
      const merged = mergeGeometries(parts, false)!;
      parts.forEach((g) => g.dispose());
      return merged;
    };
    const buildMergedShoesGeo = (): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      for (const side of [-1, 1]) {
        const sh = new THREE.BoxGeometry(0.18, 0.055, 0.085);
        sh.translate(-side * 0.088, -0.145, 0.31);
        parts.push(sh);
      }
      const merged = mergeGeometries(parts, false)!;
      parts.forEach((g) => g.dispose());
      return merged;
    };

    // Merged torso + chest into 1 single low-poly geometry (halves torso draw calls & matrices!)
    const buildMergedTorsoGeo = (): THREE.BufferGeometry => {
      const lower = new THREE.CylinderGeometry(0.145, 0.125, 0.26, 5);
      lower.scale(1.0, 1.0, 0.78);
      lower.translate(0, -0.08, 0);
      const upper = new THREE.CylinderGeometry(0.165, 0.142, 0.22, 5);
      upper.scale(1.06, 1.0, 0.80);
      upper.translate(0, 0.09, 0);
      const merged = mergeGeometries([lower, upper], false)!;
      lower.dispose();
      upper.dispose();
      return merged;
    };

    const shirtPalette = [
      new THREE.Color('#27303e'),
      new THREE.Color('#1d324d'),
      new THREE.Color('#3f4957'),
      new THREE.Color('#9ea7b2'),
      new THREE.Color('#c8c4bc'),
      new THREE.Color('#25423b'),
      new THREE.Color('#5a2936'),
      new THREE.Color('#2e4766'),
      new THREE.Color('#4a463b'),
      new THREE.Color('#1e2128'),
      new THREE.Color('#6f4a39'),
      new THREE.Color('#4d5f72'),
      new THREE.Color('#7a6f62'),
      new THREE.Color('#3d2f44'),
      new THREE.Color('#8e394b'),
      new THREE.Color('#2b525c'),
    ];
    const collarPalette = [
      new THREE.Color('#e2e6ec'),
      new THREE.Color('#222834'),
      new THREE.Color('#4a5568'),
      new THREE.Color('#d1c7b8'),
    ];
    const capPalette = [
      new THREE.Color('#1e2633'),
      new THREE.Color('#2b3645'),
      new THREE.Color('#4b2e34'),
      new THREE.Color('#243832'),
      new THREE.Color('#605c52'),
    ];
    const pantsPalette = [
      new THREE.Color('#181d26'),
      new THREE.Color('#232a36'),
      new THREE.Color('#202630'),
      new THREE.Color('#2f3540'),
    ];
    const skinPalette = [
      new THREE.Color('#ecc3a2'),
      new THREE.Color('#dba680'),
      new THREE.Color('#c48b63'),
      new THREE.Color('#a46e4b'),
      new THREE.Color('#7a4c32'),
      new THREE.Color('#e3b490'),
    ];
    const hairPalette = [
      new THREE.Color('#151517'),
      new THREE.Color('#261d17'),
      new THREE.Color('#3e2b1f'),
      new THREE.Color('#654d37'),
      new THREE.Color('#9ea3aa'),
      new THREE.Color('#c4c7cc'),
    ];

    // Pre-pass to pack accessory & lower-bowl-only counts tightly (zero degenerate empty instances!)
    const preTypes: number[] = [];
    const preSlots: number[] = [];
    const preLowerSlot: number[] = [];
    let longCount = 0;
    let bunCount = 0;
    let capCount = 0;
    let lowerCount = 0;

    for (let i = 0; i < n; i++) {
      const h5 = hash01(i * 13 + 9);
      const isCap = h5 >= 0.85;
      const hairType = isCap ? 3 : h5 >= 0.68 ? 2 : h5 >= 0.42 ? 1 : 0;
      preTypes.push(hairType);
      if (hairType === 1) preSlots.push(longCount++);
      else if (hairType === 2) preSlots.push(bunCount++);
      else if (hairType === 3) preSlots.push(capCount++);
      else preSlots.push(-1);

      preLowerSlot.push(occupied[i].upper ? -1 : lowerCount++);
    }

    const pantsMat = new THREE.MeshStandardMaterial({ color: '#585c66', roughness: 0.94, metalness: 0.0 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.84 });
    const clothMat = new THREE.MeshStandardMaterial({ color: '#6b7079', roughness: 0.92, metalness: 0.0 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#787a80', roughness: 0.84, metalness: 0.0 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#5e6168', roughness: 0.88, metalness: 0.0 });

    const lowerBodyInst = new THREE.InstancedMesh(buildMergedLowerBodyGeo(), pantsMat, n);
    const shoesInst = new THREE.InstancedMesh(buildMergedShoesGeo(), shoeMat, n);
    lowerBodyInst.matrixAutoUpdate = false;
    shoesInst.matrixAutoUpdate = false;

    const torsoGeo = buildMergedTorsoGeo();
    const collarGeo = new THREE.CylinderGeometry(0.078, 0.10, 0.055, 5);
    const neckGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.075, 4);
    const headGeo = new THREE.SphereGeometry(0.098, 6, 4);
    const hairShortGeo = new THREE.SphereGeometry(0.104, 6, 3, 0, Math.PI * 2, 0, Math.PI * 0.56);
    const hairLongGeo = new THREE.CylinderGeometry(0.104, 0.118, 0.18, 5, 1, false, 0, Math.PI * 1.45);
    const hairBunGeo = new THREE.SphereGeometry(0.05, 5, 4);
    const capBrimGeo = new THREE.BoxGeometry(0.135, 0.018, 0.115);
    const armGeo = new THREE.CylinderGeometry(0.039, 0.034, 0.21, 4);
    const forearmGeo = new THREE.CylinderGeometry(0.033, 0.026, 0.20, 4);

    this.torsoInst = new THREE.InstancedMesh(torsoGeo, clothMat, n);
    this.collarInst = new THREE.InstancedMesh(collarGeo, clothMat, Math.max(1, lowerCount));
    this.neckInst = new THREE.InstancedMesh(neckGeo, skinMat, Math.max(1, lowerCount));
    this.headInst = new THREE.InstancedMesh(headGeo, skinMat, n);
    this.hairShortInst = new THREE.InstancedMesh(hairShortGeo, hairMat, n);
    if (longCount > 0) this.hairLongInst = new THREE.InstancedMesh(hairLongGeo, hairMat, longCount);
    if (bunCount > 0) this.hairBunInst = new THREE.InstancedMesh(hairBunGeo, hairMat, bunCount);
    if (capCount > 0) this.capBrimInst = new THREE.InstancedMesh(capBrimGeo, clothMat, capCount);

    const armCount = Math.max(1, lowerCount);
    this.armLInst = new THREE.InstancedMesh(armGeo, clothMat, armCount);
    this.armRInst = new THREE.InstancedMesh(armGeo, clothMat, armCount);
    this.forearmLInst = new THREE.InstancedMesh(forearmGeo, skinMat, armCount);
    this.forearmRInst = new THREE.InstancedMesh(forearmGeo, skinMat, armCount);

    occupied.forEach((fp, i) => {
      const h1 = hash01(i * 3 + 1);
      const h2 = hash01(i * 5 + 2);
      const h3 = hash01(i * 7 + 3);
      const h4 = hash01(i * 11 + 4);
      const h5 = hash01(i * 13 + 9);

      const scaleH = 0.89 + h1 * 0.19;
      const scaleW = 0.86 + h2 * 0.22;
      const rotY = fp.rotY + (h3 - 0.5) * 0.22;

      const courtYaw = Math.atan2(-fp.x, -fp.z);
      let dYaw = courtYaw - rotY;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const baseHeadYaw = rotY + Math.max(-0.45, Math.min(0.45, dYaw * 0.62));

      const shirtCol = shirtPalette[Math.floor(h1 * shirtPalette.length) % shirtPalette.length];
      const colCol = h4 > 0.5 ? shirtCol : collarPalette[Math.floor(h5 * collarPalette.length) % collarPalette.length];
      const pantCol = pantsPalette[Math.floor(h2 * pantsPalette.length) % pantsPalette.length];
      const skinCol = skinPalette[Math.floor(h3 * skinPalette.length) % skinPalette.length];
      const hairCol = hairPalette[Math.floor(h4 * hairPalette.length) % hairPalette.length];
      const capCol = capPalette[Math.floor(h5 * capPalette.length) % capPalette.length];

      this.dummy.position.set(fp.x, fp.y, fp.z);
      this.dummy.rotation.set(0, rotY, 0);
      this.dummy.scale.set(scaleW, 1, 1);
      this.dummy.updateMatrix();
      lowerBodyInst.setMatrixAt(i, this.dummy.matrix);
      lowerBodyInst.setColorAt(i, pantCol);
      shoesInst.setMatrixAt(i, this.dummy.matrix);

      this.torsoInst.setColorAt(i, shirtCol);
      this.headInst.setColorAt(i, skinCol);

      const hairType = preTypes[i];
      const hairSubIdx = preSlots[i];
      this.hairShortInst.setColorAt(i, hairType === 3 ? capCol : hairCol);
      if (hairType === 1 && this.hairLongInst) this.hairLongInst.setColorAt(hairSubIdx, hairCol);
      else if (hairType === 2 && this.hairBunInst) this.hairBunInst.setColorAt(hairSubIdx, hairCol);
      else if (hairType === 3 && this.capBrimInst) this.capBrimInst.setColorAt(hairSubIdx, capCol);

      const lSlot = preLowerSlot[i];
      if (lSlot >= 0) {
        this.collarInst.setColorAt(lSlot, colCol);
        this.neckInst.setColorAt(lSlot, skinCol);
        this.armLInst.setColorAt(lSlot, shirtCol);
        this.armRInst.setColorAt(lSlot, shirtCol);
        this.forearmLInst.setColorAt(lSlot, skinCol);
        this.forearmRInst.setColorAt(lSlot, skinCol);
      }

      const roleRoll = hash01(i * 17 + 7);
      const cheerRole: FanInstanceData['cheerRole'] =
        roleRoll < 0.34 ? 'raise' : roleRoll < 0.82 ? 'clap' : 'seated_nod';
      const restRoll = hash01(i * 23 + 3);
      const armRestPose: FanInstanceData['armRestPose'] =
        restRoll < 0.50 ? 'lap' : restRoll < 0.78 ? 'forward' : 'crossed';

      this.fans.push({
        seat: fp,
        scaleH,
        scaleW,
        leanBase: 0.02 + h4 * 0.14,
        yawJitter: rotY,
        baseHeadYaw,
        headPhase: h1 * Math.PI * 2,
        reactLag: 0.6 + h2 * 0.8,
        cheerRole,
        chatPartnerYaw: (h3 - 0.5) * 0.55,
        armRestPose,
        hairType,
        hairSubIdx,
        lowerArmSlot: lSlot,
      });

      if (fp.upper) {
        this.upperFans.push(i);
      } else {
        this.lowerFans.push(i);
      }
    });

    lowerBodyInst.instanceMatrix.needsUpdate = true;
    lowerBodyInst.instanceColor!.needsUpdate = true;
    shoesInst.instanceMatrix.needsUpdate = true;

    const dynList: THREE.InstancedMesh[] = [
      this.torsoInst,
      this.collarInst,
      this.neckInst,
      this.headInst,
      this.hairShortInst,
      this.armLInst,
      this.armRInst,
      this.forearmLInst,
      this.forearmRInst,
    ];
    if (this.hairLongInst) dynList.push(this.hairLongInst);
    if (this.hairBunInst) dynList.push(this.hairBunInst);
    if (this.capBrimInst) dynList.push(this.capBrimInst);

    for (const dyn of dynList) {
      dyn.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }

    scene.add(lowerBodyInst, shoesInst, ...dynList);

    this.armsDirtyAfterCheer = true;
    this.updateIndices(this.lowerFans, { x: 0, y: 1.5, z: 0 }, true, true, true);
    this.updateIndices(this.upperFans, { x: 0, y: 1.5, z: 0 }, true, true, true);
    this.commitBuffers(true, true);
    this.armsDirtyAfterCheer = false;
  }

  public triggerCheer(duration = 1.4, intensity = 1.0): void {
    this.cheerTimer = Math.max(this.cheerTimer, duration);
    this.cheerIntensity = Math.max(this.cheerIntensity, intensity);
    this.armsDirtyAfterCheer = true;
  }

  public update(dt: number, shuttlePos?: Vec3): void {
    this.time += dt;
    const cheeringNow = this.cheerTimer > 0;
    if (this.cheerTimer > 0) {
      this.cheerTimer = Math.max(0, this.cheerTimer - dt);
      if (this.cheerTimer <= 0.01) {
        this.cheerIntensity = 1.0;
        this.armsDirtyAfterCheer = true;
      }
    }

    const updateArms = cheeringNow || this.armsDirtyAfterCheer;
    this.lowLodAcc += dt;
    this.highLodAcc += dt;

    const highInterval = cheeringNow ? 0.04 : 0.075;
    const lowInterval = cheeringNow ? 0.16 : 0.30;
    let updated = false;
    if (this.highLodAcc >= highInterval) {
      this.highLodAcc = 0;
      this.lowerOddBatch = !this.lowerOddBatch;
      this.updateIndices(this.lowerFans, shuttlePos, updateArms, this.lowerOddBatch, cheeringNow);
      updated = true;
    }
    if (this.lowLodAcc >= lowInterval) {
      this.lowLodAcc = 0;
      this.updateIndices(this.upperFans, shuttlePos, false, true, true);
      updated = true;
    }
    if (updated) {
      this.commitBuffers(false, updateArms);
      if (!cheeringNow && this.armsDirtyAfterCheer && !this.lowerOddBatch) {
        this.armsDirtyAfterCheer = false;
      }
    }
  }

  private updateIndices(
    indices: number[],
    shuttlePos?: Vec3,
    updateArms = false,
    batchFlag = true,
    allInGroup = false
  ): void {
    const isCheering = this.cheerTimer > 0;
    const cheerEnv = isCheering ? Math.min(1, this.cheerTimer * 1.4) * this.cheerIntensity : 0;

    for (let k = 0; k < indices.length; k++) {
      if (!allInGroup && (k % 2 === 1) !== batchFlag) continue;
      const i = indices[k];
      const f = this.fans[i];
      const fp = f.seat;
      const rotY = f.yawJitter;
      const fwdX = Math.sin(rotY);
      const fwdZ = Math.cos(rotY);
      const rightX = -Math.cos(rotY);
      const rightZ = Math.sin(rotY);

      const cheerWave = isCheering
        ? Math.max(0, Math.min(1, cheerEnv - Math.abs(Math.sin(f.headPhase)) * 0.28))
        : 0;

      const idleBreath = Math.sin(this.time * (1.2 + f.reactLag * 0.35) + f.headPhase) * 0.025;
      const leanPitch = f.leanBase + idleBreath + (cheerWave > 0.2 && f.cheerRole === 'raise' ? -0.09 * cheerWave : 0);

      // Merged Torso + Chest
      this.dummy.position.set(
        fp.x + fwdX * (0.03 + Math.sin(leanPitch) * 0.08),
        fp.y + 0.36 * f.scaleH,
        fp.z + fwdZ * (0.03 + Math.sin(leanPitch) * 0.08)
      );
      this.dummy.rotation.set(leanPitch, rotY, Math.sin(this.time * 0.9 + f.headPhase) * 0.02);
      this.dummy.scale.set(f.scaleW, f.scaleH, 1);
      this.dummy.updateMatrix();
      this.torsoInst.setMatrixAt(i, this.dummy.matrix);

      const topX = fp.x + fwdX * (0.03 + Math.sin(leanPitch) * 0.22);
      const topZ = fp.z + fwdZ * (0.03 + Math.sin(leanPitch) * 0.22);

      if (f.lowerArmSlot >= 0) {
        this.dummy.position.set(topX, fp.y + 0.56 * f.scaleH, topZ);
        this.dummy.rotation.set(leanPitch * 0.6, rotY, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.collarInst.setMatrixAt(f.lowerArmSlot, this.dummy.matrix);

        this.dummy.position.set(topX, fp.y + 0.60 * f.scaleH, topZ);
        this.dummy.updateMatrix();
        this.neckInst.setMatrixAt(f.lowerArmSlot, this.dummy.matrix);
      }

      let targetYaw = f.baseHeadYaw;
      if (shuttlePos) {
        const sYaw = Math.atan2(shuttlePos.x - fp.x, shuttlePos.z - fp.z);
        let d = sYaw - rotY;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        targetYaw = rotY + Math.max(-0.46, Math.min(0.46, d * 0.58));
      } else if (Math.sin(this.time * 0.35 + f.headPhase) > 0.72) {
        targetYaw = f.baseHeadYaw + f.chatPartnerYaw * 0.45;
      }

      const nod = cheerWave > 0.15 ? Math.sin(this.time * 9 + f.headPhase) * 0.08 * cheerWave : 0;
      const headX = topX + fwdX * 0.015;
      const headY = fp.y + 0.675 * f.scaleH;
      const headZ = topZ + fwdZ * 0.015;
      this.dummy.position.set(headX, headY, headZ);
      this.dummy.rotation.set(leanPitch * 0.35 + (fp.upper ? 0.16 : 0.03) + nod, targetYaw, 0);
      this.dummy.scale.set(0.90, 1.06, 0.94);
      this.dummy.updateMatrix();
      this.headInst.setMatrixAt(i, this.dummy.matrix);

      const hFwdX = Math.sin(targetYaw);
      const hFwdZ = Math.cos(targetYaw);

      this.dummy.position.set(headX - hFwdX * 0.004, headY + 0.016, headZ - hFwdZ * 0.004);
      this.dummy.rotation.set(-0.16 + leanPitch * 0.35 + nod, targetYaw, 0);
      this.dummy.scale.set(0.95, 1.04, 0.98);
      this.dummy.updateMatrix();
      this.hairShortInst.setMatrixAt(i, this.dummy.matrix);

      if (f.hairType === 1 && this.hairLongInst) {
        this.dummy.position.set(headX - hFwdX * 0.015, headY - 0.032, headZ - hFwdZ * 0.015);
        this.dummy.rotation.set(0, targetYaw + Math.PI * 0.27, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.hairLongInst.setMatrixAt(f.hairSubIdx, this.dummy.matrix);
      } else if (f.hairType === 2 && this.hairBunInst) {
        this.dummy.position.set(headX - hFwdX * 0.10, headY + 0.04, headZ - hFwdZ * 0.10);
        this.dummy.rotation.set(0, targetYaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.hairBunInst.setMatrixAt(f.hairSubIdx, this.dummy.matrix);
      } else if (f.hairType === 3 && this.capBrimInst) {
        this.dummy.position.set(headX + hFwdX * 0.10, headY + 0.036, headZ + hFwdZ * 0.10);
        this.dummy.rotation.set(0.08 + nod, targetYaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.capBrimInst.setMatrixAt(f.hairSubIdx, this.dummy.matrix);
      }

      if (!updateArms || f.lowerArmSlot < 0) continue;
      const lSlot = f.lowerArmSlot;
      const shOff = 0.195 * f.scaleW;
      const shY = fp.y + 0.49 * f.scaleH;
      const shFwd = 0.03 + Math.sin(leanPitch) * 0.16;

      for (const side of [-1, 1]) {
        const sx = fp.x + rightX * side * shOff + fwdX * shFwd;
        const sz = fp.z + rightZ * side * shOff + fwdZ * shFwd;

        let armPitch = f.armRestPose === 'forward' ? 0.35 : 0.18;
        let armRoll = -side * 0.16;
        let forePitch = f.armRestPose === 'crossed' ? 1.25 : 0.98;
        let foreYShift = -0.17;
        let foreFwdShift = 0.11;
        let foreLatShift = -side * 0.04;

        if (cheerWave > 0.12) {
          if (f.cheerRole === 'raise') {
            const pump = Math.sin(this.time * 13 + f.headPhase) * 0.20;
            armPitch = -2.35 * cheerWave + pump * cheerWave;
            armRoll = side * 0.24 * cheerWave;
            forePitch = -0.35;
            foreYShift = 0.26 * cheerWave - 0.17 * (1 - cheerWave);
            foreFwdShift = 0.08;
            foreLatShift = side * 0.05;
          } else if (f.cheerRole === 'clap') {
            const clap = Math.abs(Math.sin(this.time * 14 + f.headPhase)) * 0.12;
            armPitch = 0.65;
            armRoll = side * 0.18;
            forePitch = 1.38;
            foreYShift = -0.05;
            foreFwdShift = 0.18;
            foreLatShift = -side * (0.14 - clap);
          }
        }

        this.dummy.position.set(
          sx + fwdX * (Math.sin(armPitch) * 0.06),
          shY - Math.cos(armPitch) * 0.09,
          sz + fwdZ * (Math.sin(armPitch) * 0.06)
        );
        this.dummy.rotation.set(armPitch, rotY, armRoll);
        this.dummy.scale.set(1, f.scaleH, 1);
        this.dummy.updateMatrix();
        (side < 0 ? this.armLInst : this.armRInst).setMatrixAt(lSlot, this.dummy.matrix);

        this.dummy.position.set(
          sx + fwdX * foreFwdShift + rightX * foreLatShift,
          shY + foreYShift,
          sz + fwdZ * foreFwdShift + rightZ * foreLatShift
        );
        this.dummy.rotation.set(forePitch, rotY, -side * 0.32);
        this.dummy.scale.set(0.95, f.scaleH, 0.95);
        this.dummy.updateMatrix();
        (side < 0 ? this.forearmLInst : this.forearmRInst).setMatrixAt(lSlot, this.dummy.matrix);
      }
    }
  }

  private commitBuffers(includeStaticColors: boolean, includeArms = false): void {
    this.torsoInst.instanceMatrix.needsUpdate = true;
    this.collarInst.instanceMatrix.needsUpdate = true;
    this.neckInst.instanceMatrix.needsUpdate = true;
    this.headInst.instanceMatrix.needsUpdate = true;
    this.hairShortInst.instanceMatrix.needsUpdate = true;
    if (this.hairLongInst) this.hairLongInst.instanceMatrix.needsUpdate = true;
    if (this.hairBunInst) this.hairBunInst.instanceMatrix.needsUpdate = true;
    if (this.capBrimInst) this.capBrimInst.instanceMatrix.needsUpdate = true;
    if (includeArms) {
      this.armLInst.instanceMatrix.needsUpdate = true;
      this.armRInst.instanceMatrix.needsUpdate = true;
      this.forearmLInst.instanceMatrix.needsUpdate = true;
      this.forearmRInst.instanceMatrix.needsUpdate = true;
    }

    if (includeStaticColors) {
      this.torsoInst.instanceColor!.needsUpdate = true;
      this.collarInst.instanceColor!.needsUpdate = true;
      this.neckInst.instanceColor!.needsUpdate = true;
      this.headInst.instanceColor!.needsUpdate = true;
      this.hairShortInst.instanceColor!.needsUpdate = true;
      if (this.hairLongInst) this.hairLongInst.instanceColor!.needsUpdate = true;
      if (this.hairBunInst) this.hairBunInst.instanceColor!.needsUpdate = true;
      if (this.capBrimInst) this.capBrimInst.instanceColor!.needsUpdate = true;
      this.armLInst.instanceColor!.needsUpdate = true;
      this.armRInst.instanceColor!.needsUpdate = true;
      this.forearmLInst.instanceColor!.needsUpdate = true;
      this.forearmRInst.instanceColor!.needsUpdate = true;
    }
  }
}
