import * as THREE from 'three';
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

/**
 * Builds an articulated, realistic human figure for officials, coaches, photographers,
 * and broadcast crew. Local +X faces forward when `official.rotation.y = 0`, matching chair local space.
 * Feet rest cleanly at `y = -0.46` (floor level when chair seat is at `y = 0.46`).
 */
export function buildArticulatedOfficial(spec: OfficialVisualSpec): ArticulatedHuman {
  const root = new THREE.Group();
  const topMat = new THREE.MeshStandardMaterial({ color: spec.topColor, roughness: 0.78, metalness: 0.02 });
  const collarMat = new THREE.MeshStandardMaterial({ color: spec.collarColor, roughness: 0.72 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: spec.pantsColor, roughness: 0.84 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: spec.shoeColor ?? '#1b1f26', roughness: 0.65 });
  const skinMat = new THREE.MeshStandardMaterial({ color: spec.skinColor, roughness: 0.64, metalness: 0.02 });
  const hairMat = new THREE.MeshStandardMaterial({ color: spec.hairColor ?? '#1c1816', roughness: 0.78 });
  const darkGearMat = new THREE.MeshStandardMaterial({ color: '#181b22', roughness: 0.42, metalness: 0.45 });

  const pose = spec.pose ?? 'seated_chair';

  if (pose === 'standing_cam') {
    // Grounded standing legs (origin y = 0 at floor)
    for (const lz of [-0.09, 0.09]) {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.34, 5, 8), pantsMat);
      thigh.position.set(0, 0.66, lz);
      thigh.rotation.z = 0.05;
      root.add(thigh);
      const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.054, 0.34, 5, 8), pantsMat);
      calf.position.set(-0.02, 0.25, lz);
      root.add(calf);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.095), shoeMat);
      shoe.position.set(0.04, 0.035, lz);
      root.add(shoe);
    }
  } else if (pose === 'kneeling_photo') {
    // Low photography stool / crouched knee stance (origin y = 0 at floor)
    const thighL = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.28, 5, 8), pantsMat);
    thighL.position.set(0.14, 0.36, 0.11);
    thighL.rotation.z = Math.PI / 2 - 0.18;
    root.add(thighL);
    const calfL = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.28, 5, 8), pantsMat);
    calfL.position.set(0.26, 0.17, 0.11);
    root.add(calfL);
    const shoeL = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.065, 0.09), shoeMat);
    shoeL.position.set(0.30, 0.032, 0.11);
    root.add(shoeL);

    const thighR = new THREE.Mesh(new THREE.CapsuleGeometry(0.066, 0.30, 5, 8), pantsMat);
    thighR.position.set(-0.02, 0.22, -0.10);
    thighR.rotation.z = -0.25;
    root.add(thighR);
    const calfR = new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.28, 5, 8), pantsMat);
    calfR.position.set(-0.14, 0.06, -0.10);
    calfR.rotation.z = Math.PI / 2 - 0.12;
    root.add(calfR);
    const shoeR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.065, 0.088), shoeMat);
    shoeR.position.set(-0.28, 0.045, -0.10);
    shoeR.rotation.z = 1.25;
    root.add(shoeR);
  } else {
    // Seated thighs & calves relative to seat top (chair seat top sits at y = 0 in rig local coords)
    const shinDrop = pose === 'seated_umpire' ? -0.22 : -0.24;
    const shoeY = pose === 'seated_umpire' ? -0.43 : -0.445;
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.29), pantsMat);
    pelvis.position.set(-0.02, 0.04, 0);
    root.add(pelvis);

    for (const lz of [-0.088, 0.088]) {
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.26, 5, 8), pantsMat);
      thigh.rotation.z = Math.PI / 2;
      thigh.position.set(0.12, 0.055, lz);
      root.add(thigh);

      const calf = new THREE.Mesh(new THREE.CapsuleGeometry(0.050, 0.30, 5, 8), pantsMat);
      calf.position.set(0.255, shinDrop, lz);
      calf.rotation.z = 0.06;
      root.add(calf);

      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.065, 0.09), shoeMat);
      shoe.position.set(0.295, shoeY, lz);
      root.add(shoe);
    }
  }

  // Torso pivot
  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(
    pose === 'kneeling_photo' ? 0.02 : -0.02,
    pose === 'standing_cam' ? 0.88 : pose === 'kneeling_photo' ? 0.42 : 0.08,
    0
  );
  root.add(torsoPivot);

  const lowerTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.125, 0.24, 10), topMat);
  lowerTorso.scale.set(0.76, 1, 1.15);
  lowerTorso.position.y = 0.12;
  torsoPivot.add(lowerTorso);

  const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.145, 0.26, 10), topMat);
  chest.scale.set(0.74, 1, 1.18);
  chest.position.y = 0.31;
  torsoPivot.add(chest);

  // Clean polo/blazer collar & neck
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.105, 0.06, 10), collarMat);
  collar.position.set(0.015, 0.435, 0);
  torsoPivot.add(collar);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.085, 8), skinMat);
  neck.position.set(0.01, 0.475, 0);
  torsoPivot.add(neck);

  // Optional press badge / photographer lanyard or clipboard
  if (spec.withClipboard) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.016, 0.24), darkGearMat);
    pad.position.set(0.24, 0.06, 0);
    pad.rotation.z = -0.22;
    torsoPivot.add(pad);
  }

  // Sculpted head + brow/nose + hair or official cap
  const headPivot = new THREE.Group();
  headPivot.position.set(0.015, 0.56, 0);
  torsoPivot.add(headPivot);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.102, 12, 10), skinMat);
  cranium.scale.set(0.96, 1.08, 0.88);
  headPivot.add(cranium);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.036, 0.022), skinMat);
  nose.position.set(0.095, -0.005, 0);
  headPivot.add(nose);

  if (spec.capColor) {
    const capMat = new THREE.MeshStandardMaterial({ color: spec.capColor, roughness: 0.74 });
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.109, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
      capMat
    );
    crown.scale.set(0.98, 1.0, 0.90);
    crown.position.y = 0.015;
    headPivot.add(crown);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.016, 0.135), capMat);
    visor.position.set(0.10, 0.03, 0);
    visor.rotation.z = -0.14;
    headPivot.add(visor);
  } else {
    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.107, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    hair.scale.set(0.98, 1.0, 0.90);
    hair.position.set(-0.006, 0.018, 0);
    hair.rotation.z = 0.18;
    headPivot.add(hair);
  }

  if (spec.withHeadset) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.009, 6, 16, Math.PI), darkGearMat);
    band.rotation.y = Math.PI / 2;
    band.position.y = 0.02;
    headPivot.add(band);
    for (const ez of [-0.095, 0.095]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.024, 8), darkGearMat);
      cup.rotation.x = Math.PI / 2;
      cup.position.set(0, -0.01, ez);
      headPivot.add(cup);
    }
    const micBoom = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.008, 0.008), darkGearMat);
    micBoom.position.set(0.06, -0.04, 0.085);
    micBoom.rotation.y = -0.35;
    headPivot.add(micBoom);
  }

  // Articulated shoulders -> upper arm -> elbow -> forearm -> hand
  const buildArm = (sideSign: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(0.0, 0.39, sideSign * 0.195);
    torsoPivot.add(shoulder);

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.18, 5, 8), topMat);
    upper.position.set(0, -0.11, 0);
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.22, 0);
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.17, 5, 8), skinMat);
    forearm.position.set(0, -0.105, 0);
    elbow.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 8), skinMat);
    hand.scale.set(1.1, 0.85, 0.7);
    hand.position.set(0, -0.21, 0);
    elbow.add(hand);

    return { shoulder, elbow };
  };

  const left = buildArm(-1);
  const right = buildArm(1);

  if (spec.withCamera) {
    // Telephoto sports DSLR held up cleanly near right eye/chest
    const dslr = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.09, 0.14), darkGearMat);
    dslr.position.set(0.24, 0.45, 0.02);
    torsoPivot.add(dslr);
    const tele = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.036, 0.24, 12),
      new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.35, metalness: 0.3 })
    );
    tele.rotation.z = Math.PI / 2;
    tele.position.set(0.39, 0.45, 0.02);
    torsoPivot.add(tele);
  }

  // Default relaxed seated arm rest pose (arms rest naturally forward over lap, zero chair clipping!)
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

/**
 * Manages realistic procedural animation for all Umpire, Service Judge, Line Judges,
 * Coaches, Photographers & Camera Operators — including genuine BWF IN/OUT hand signals.
 */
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

  /**
   * Finds the nearest responsible line judge(s) to `callPos` and triggers a real BWF
   * OUT (arms stretched horizontally) or IN (hand pointing diagonally downward) signal.
   */
  public triggerLineCall(type: 'in' | 'out', callPos: Vec3): void {
    if (this.lineJudges.length === 0) return;

    const nearEnd = Math.abs(callPos.z) > 5.0;
    let best: LineJudgeAgent | null = null;
    let bestDist = Infinity;

    for (const j of this.lineJudges) {
      // Prefer baseline judges for baseline calls and sideline judges for sideline calls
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

    // 1. Umpire smooth shuttle gaze + subtle breathing + score console nod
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

      if (this.umpireNodTimer > 0) {
        this.umpireNodTimer = Math.max(0, this.umpireNodTimer - dt);
        const tap = Math.sin(this.umpireNodTimer * 12) * 0.12;
        u.armRPivot.rotation.z = 0.36 + tap;
      } else {
        u.armRPivot.rotation.z += (0.34 - u.armRPivot.rotation.z) * Math.min(1, dt * 6);
      }
    }

    // 2. Line Judges — attentive line gaze + real BWF IN/OUT arm choreography
    for (const j of this.lineJudges) {
      const r = j.rig;
      const breath = Math.sin(this.time * 1.6 + j.phase) * 0.018;

      if (j.signalTimer > 0) {
        j.signalTimer = Math.max(0, j.signalTimer - dt);
        j.blend = Math.min(1, j.blend + dt * 8.5);
      } else {
        j.blend = Math.max(0, j.blend - dt * 5.0);
        if (j.blend <= 0.01) j.signalType = 'none';
      }

      // Compute shuttle tracking gaze angle relative to chair forward direction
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
        // BWF OUT: Arms extended wide horizontally & slightly upward, torso upright
        r.torsoPivot.rotation.z = (-0.08 * (1 - b)) + breath;
        r.armLPivot.rotation.set(0.08 * (1 - b) - 1.48 * b, -0.14 * (1 - b), 0.32 * (1 - b) + 0.12 * b);
        r.forearmLPivot.rotation.set(-0.08 * (1 - b), 0, 1.08 * (1 - b) + 0.08 * b);
        r.armRPivot.rotation.set(-0.08 * (1 - b) + 1.48 * b, 0.14 * (1 - b), 0.32 * (1 - b) + 0.12 * b);
        r.forearmRPivot.rotation.set(0.08 * (1 - b), 0, 1.08 * (1 - b) + 0.08 * b);
        // Glance toward umpire chair (-4.35, 0)
        const umpireAngle = Math.atan2(-j.pos.z, -4.35 - j.pos.x) - j.baseYaw;
        r.headPivot.rotation.y += (Math.max(-0.6, Math.min(0.6, umpireAngle)) - r.headPivot.rotation.y) * dt * 6;
      } else if (j.signalType === 'in' && b > 0.005) {
        // BWF IN: Right arm extended diagonally downward toward line, torso leans gently forward
        r.torsoPivot.rotation.z = -0.12 * b + breath;
        r.armRPivot.rotation.set(0, 0.08, 0.32 * (1 - b) + 0.78 * b);
        r.forearmRPivot.rotation.set(0, 0, 1.08 * (1 - b) + 0.12 * b);
        r.armLPivot.rotation.set(0.08, -0.14, 0.32);
        r.forearmLPivot.rotation.set(-0.08, 0, 1.08);
      } else {
        // Attentive line-watch resting pose
        r.torsoPivot.rotation.z = -0.08 + breath;
        r.armLPivot.rotation.set(0.08, -0.14, 0.32);
        r.forearmLPivot.rotation.set(-0.08, 0, 1.08);
        r.armRPivot.rotation.set(-0.08, 0.14, 0.32);
        r.forearmRPivot.rotation.set(0.08, 0, 1.08);
      }
    }

    // 3. Courtside Crew, Service Judge, Coaches, Photographers & Camera Ops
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
  isCap: boolean;
  hasNeck: boolean;
}

/**
 * High-performance LOD Instanced Spectator System.
 * Keeps lower bodies (thighs/calves/shoes) firmly planted on concrete risers & stadium seats
 * (zero levitation!) while articulating torsos, heads, upper arms, and forearms with staggered
 * rally gaze tracking, subtle neighbor chats during pre-serve, clapping, and wave cheering.
 */
export class SpectatorCrowdSystem {
  private fans: FanInstanceData[] = [];
  private lowerFans: number[] = [];
  private upperFans: number[] = [];

  private torsoInst!: THREE.InstancedMesh;
  private chestInst!: THREE.InstancedMesh;
  private collarInst!: THREE.InstancedMesh;
  private neckInst!: THREE.InstancedMesh;
  private headInst!: THREE.InstancedMesh;
  private hairShortInst!: THREE.InstancedMesh;
  private hairLongInst!: THREE.InstancedMesh;
  private hairBunInst!: THREE.InstancedMesh;
  private capBrimInst!: THREE.InstancedMesh;
  private armLInst!: THREE.InstancedMesh;
  private armRInst!: THREE.InstancedMesh;
  private forearmLInst!: THREE.InstancedMesh;
  private forearmRInst!: THREE.InstancedMesh;

  private cheerTimer = 0;
  private cheerIntensity = 1.0;
  private time = 0;
  private lowLodAcc = 0;
  private highLodAcc = 0;
  private dummy = new THREE.Object3D();

  private hairTypePerFan: number[] = [];

  constructor(scene: THREE.Scene, seatSlots: SeatSlot[]) {
    const occupied = seatSlots.filter((sp, i) => hash01(i * 11 + 17) < (sp.upper ? 0.72 : 0.86));
    const n = occupied.length;

    // Grounded stationary lower anatomy (pelvis, thighs, calves, shoes) — NEVER lifts or clips!
    const pelvisGeo = new THREE.BoxGeometry(0.24, 0.11, 0.28);
    const thighGeo = new THREE.CapsuleGeometry(0.062, 0.24, 4, 8);
    const calfGeo = new THREE.CapsuleGeometry(0.048, 0.27, 4, 8);
    const shoeGeo = new THREE.BoxGeometry(0.18, 0.055, 0.085);

    // Darkened muted material tinting so crowd naturally recedes into stadium atmosphere (~55% dimmer than court)
    const pantsMat = new THREE.MeshStandardMaterial({ color: '#585c66', roughness: 0.94, metalness: 0.0 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#14171d', roughness: 0.84 });

    const pelvisInst = new THREE.InstancedMesh(pelvisGeo, pantsMat, n);
    const thighLInst = new THREE.InstancedMesh(thighGeo, pantsMat, n);
    const thighRInst = new THREE.InstancedMesh(thighGeo, pantsMat, n);
    const calfLInst = new THREE.InstancedMesh(calfGeo, pantsMat, n);
    const calfRInst = new THREE.InstancedMesh(calfGeo, pantsMat, n);
    const shoeLInst = new THREE.InstancedMesh(shoeGeo, shoeMat, n);
    const shoeRInst = new THREE.InstancedMesh(shoeGeo, shoeMat, n);

    // Dynamic articulated upper anatomy
    const torsoGeo = new THREE.CylinderGeometry(0.145, 0.125, 0.26, 8);
    const chestGeo = new THREE.CylinderGeometry(0.165, 0.142, 0.22, 8);
    const collarGeo = new THREE.CylinderGeometry(0.078, 0.10, 0.055, 8);
    const neckGeo = new THREE.CylinderGeometry(0.042, 0.046, 0.075, 8);
    const headGeo = new THREE.SphereGeometry(0.098, 10, 10);
    const hairShortGeo = new THREE.SphereGeometry(0.104, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56);
    const hairLongGeo = new THREE.CylinderGeometry(0.104, 0.118, 0.18, 10, 1, false, 0, Math.PI * 1.45);
    const hairBunGeo = new THREE.SphereGeometry(0.05, 8, 8);
    const capBrimGeo = new THREE.BoxGeometry(0.135, 0.018, 0.115);
    const armGeo = new THREE.CapsuleGeometry(0.039, 0.17, 4, 8);
    const forearmGeo = new THREE.CapsuleGeometry(0.033, 0.16, 4, 8);

    const clothMat = new THREE.MeshStandardMaterial({ color: '#6b7079', roughness: 0.92, metalness: 0.0 });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#787a80', roughness: 0.84, metalness: 0.0 });
    const hairMat = new THREE.MeshStandardMaterial({ color: '#5e6168', roughness: 0.88, metalness: 0.0 });

    this.torsoInst = new THREE.InstancedMesh(torsoGeo, clothMat, n);
    this.chestInst = new THREE.InstancedMesh(chestGeo, clothMat, n);
    this.collarInst = new THREE.InstancedMesh(collarGeo, clothMat, n);
    this.neckInst = new THREE.InstancedMesh(neckGeo, skinMat, n);
    this.headInst = new THREE.InstancedMesh(headGeo, skinMat, n);
    this.hairShortInst = new THREE.InstancedMesh(hairShortGeo, hairMat, n);
    this.hairLongInst = new THREE.InstancedMesh(hairLongGeo, hairMat, n);
    this.hairBunInst = new THREE.InstancedMesh(hairBunGeo, hairMat, n);
    this.capBrimInst = new THREE.InstancedMesh(capBrimGeo, clothMat, n);
    this.armLInst = new THREE.InstancedMesh(armGeo, clothMat, n);
    this.armRInst = new THREE.InstancedMesh(armGeo, clothMat, n);
    this.forearmLInst = new THREE.InstancedMesh(forearmGeo, skinMat, n);
    this.forearmRInst = new THREE.InstancedMesh(forearmGeo, skinMat, n);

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
      new THREE.Color('#9ea3aa'), // older spectators silver-grey!
      new THREE.Color('#c4c7cc'),
    ];

    const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

    occupied.forEach((fp, i) => {
      const h1 = hash01(i * 3 + 1);
      const h2 = hash01(i * 5 + 2);
      const h3 = hash01(i * 7 + 3);
      const h4 = hash01(i * 11 + 4);
      const h5 = hash01(i * 13 + 9);

      const scaleH = 0.89 + h1 * 0.19;
      const scaleW = 0.86 + h2 * 0.22;
      const rotY = fp.rotY + (h3 - 0.5) * 0.22;
      const fwdX = Math.sin(rotY);
      const fwdZ = Math.cos(rotY);
      const rightX = -Math.cos(rotY);
      const rightZ = Math.sin(rotY);

      const courtYaw = Math.atan2(-fp.x, -fp.z);
      let dYaw = courtYaw - rotY;
      while (dYaw > Math.PI) dYaw -= Math.PI * 2;
      while (dYaw < -Math.PI) dYaw += Math.PI * 2;
      const baseHeadYaw = rotY + Math.max(-0.45, Math.min(0.45, dYaw * 0.62));

      const shirtCol = shirtPalette[Math.floor(h1 * shirtPalette.length) % shirtPalette.length];
      const colCol = h4 > 0.5 ? shirtCol : collarPalette[Math.floor(h5 * collarPalette.length) % collarPalette.length];
      const pantCol = pantsPalette[Math.floor(h2 * pantsPalette.length) % pantsPalette.length];
      const skinCol = skinPalette[Math.floor(h3 * skinPalette.length) % skinPalette.length];
      // Include ~14% silver/grey hair for natural age variety
      const hairCol = hairPalette[Math.floor(h4 * hairPalette.length) % hairPalette.length];
      const capCol = capPalette[Math.floor(h5 * capPalette.length) % capPalette.length];

      // Seated pelvis & legs grounded on seat cushion (`fp.y + 0.10`) and riser deck (`fp.y - 0.12`)
      this.dummy.position.set(fp.x + fwdX * 0.03, fp.y + 0.12, fp.z + fwdZ * 0.03);
      this.dummy.rotation.set(0, rotY, 0);
      this.dummy.scale.set(scaleW, 1, 1);
      this.dummy.updateMatrix();
      pelvisInst.setMatrixAt(i, this.dummy.matrix);
      pelvisInst.setColorAt(i, pantCol);

      const legSpread = 0.088 * scaleW;
      for (const side of [-1, 1]) {
        const lx = fp.x + rightX * side * legSpread;
        const lz = fp.z + rightZ * side * legSpread;

        this.dummy.position.set(lx + fwdX * 0.16, fp.y + 0.125, lz + fwdZ * 0.16);
        this.dummy.rotation.set(Math.PI / 2, rotY, 0);
        this.dummy.scale.set(scaleW, 1, 1);
        this.dummy.updateMatrix();
        (side < 0 ? thighLInst : thighRInst).setMatrixAt(i, this.dummy.matrix);
        (side < 0 ? thighLInst : thighRInst).setColorAt(i, pantCol);

        this.dummy.position.set(lx + fwdX * 0.275, fp.y - 0.02, lz + fwdZ * 0.275);
        this.dummy.rotation.set(0.05, rotY, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        (side < 0 ? calfLInst : calfRInst).setMatrixAt(i, this.dummy.matrix);
        (side < 0 ? calfLInst : calfRInst).setColorAt(i, pantCol);

        this.dummy.position.set(lx + fwdX * 0.31, fp.y - 0.145, lz + fwdZ * 0.31);
        this.dummy.rotation.set(0, rotY, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        (side < 0 ? shoeLInst : shoeRInst).setMatrixAt(i, this.dummy.matrix);
      }

      // Colors on upper meshes
      this.torsoInst.setColorAt(i, shirtCol);
      this.chestInst.setColorAt(i, shirtCol);
      this.collarInst.setColorAt(i, colCol);
      this.neckInst.setColorAt(i, skinCol);
      this.headInst.setColorAt(i, skinCol);
      this.armLInst.setColorAt(i, shirtCol);
      this.armRInst.setColorAt(i, shirtCol);
      this.forearmLInst.setColorAt(i, skinCol);
      this.forearmRInst.setColorAt(i, skinCol);

      const isCap = h5 >= 0.85;
      const hairType = isCap ? 3 : h5 >= 0.68 ? 2 : h5 >= 0.42 ? 1 : 0; // 0 short, 1 long, 2 bun, 3 cap
      this.hairTypePerFan.push(hairType);
      this.hairShortInst.setColorAt(i, isCap ? capCol : hairCol);
      this.hairLongInst.setColorAt(i, hairCol);
      this.hairBunInst.setColorAt(i, hairCol);
      this.capBrimInst.setColorAt(i, capCol);

      if (fp.upper) this.neckInst.setMatrixAt(i, zeroMat);
      if (hairType !== 1) this.hairLongInst.setMatrixAt(i, zeroMat);
      if (hairType !== 2) this.hairBunInst.setMatrixAt(i, zeroMat);
      if (hairType !== 3) this.capBrimInst.setMatrixAt(i, zeroMat);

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
        isCap,
        hasNeck: !fp.upper,
      });

      if (fp.upper) {
        this.upperFans.push(i);
      } else {
        this.lowerFans.push(i);
      }
    });

    scene.add(
      pelvisInst,
      thighLInst,
      thighRInst,
      calfLInst,
      calfRInst,
      shoeLInst,
      shoeRInst,
      this.torsoInst,
      this.chestInst,
      this.collarInst,
      this.neckInst,
      this.headInst,
      this.hairShortInst,
      this.hairLongInst,
      this.hairBunInst,
      this.capBrimInst,
      this.armLInst,
      this.armRInst,
      this.forearmLInst,
      this.forearmRInst
    );

    // Populate initial matrices cleanly so frame 0 renders seamlessly
    this.updateIndices(this.lowerFans, { x: 0, y: 1.5, z: 0 });
    this.updateIndices(this.upperFans, { x: 0, y: 1.5, z: 0 });
    this.commitBuffers(true);
  }

  public triggerCheer(duration = 1.4, intensity = 1.0): void {
    this.cheerTimer = Math.max(this.cheerTimer, duration);
    this.cheerIntensity = Math.max(this.cheerIntensity, intensity);
  }

  public update(dt: number, shuttlePos?: Vec3): void {
    this.time += dt;
    if (this.cheerTimer > 0) {
      this.cheerTimer = Math.max(0, this.cheerTimer - dt);
      if (this.cheerTimer <= 0.01) this.cheerIntensity = 1.0;
    }

    // Tiered LOD updates: lower-bowl visible fans update at ~24Hz, upper-bowl distant at ~8Hz
    this.lowLodAcc += dt;
    this.highLodAcc += dt;

    let updated = false;
    if (this.highLodAcc >= 0.042) {
      this.highLodAcc = 0;
      this.updateIndices(this.lowerFans, shuttlePos);
      updated = true;
    }
    if (this.lowLodAcc >= 0.125) {
      this.lowLodAcc = 0;
      this.updateIndices(this.upperFans, shuttlePos);
      updated = true;
    }
    if (updated) {
      this.commitBuffers(false);
    }
  }

  private updateIndices(indices: number[], shuttlePos?: Vec3): void {
    const isCheering = this.cheerTimer > 0;
    const cheerEnv = isCheering ? Math.min(1, this.cheerTimer * 1.4) * this.cheerIntensity : 0;

    for (const i of indices) {
      const f = this.fans[i];
      const fp = f.seat;
      const rotY = f.yawJitter;
      const fwdX = Math.sin(rotY);
      const fwdZ = Math.cos(rotY);
      const rightX = -Math.cos(rotY);
      const rightZ = Math.sin(rotY);

      // Subtle staggered wave phase so nobody reacts at the exact same millisecond
      const cheerWave = isCheering
        ? Math.max(0, Math.min(1, cheerEnv - Math.abs(Math.sin(f.headPhase)) * 0.28))
        : 0;

      const idleBreath = Math.sin(this.time * (1.2 + f.reactLag * 0.35) + f.headPhase) * 0.025;
      const leanPitch = f.leanBase + idleBreath + (cheerWave > 0.2 && f.cheerRole === 'raise' ? -0.09 * cheerWave : 0);

      // Torso & Chest (rooted firmly to pelvis top at y = fp.y + 0.16!)
      this.dummy.position.set(fp.x + fwdX * 0.03, fp.y + 0.28 * f.scaleH, fp.z + fwdZ * 0.03);
      this.dummy.rotation.set(leanPitch, rotY, Math.sin(this.time * 0.9 + f.headPhase) * 0.02);
      this.dummy.scale.set(f.scaleW, f.scaleH, 0.78);
      this.dummy.updateMatrix();
      this.torsoInst.setMatrixAt(i, this.dummy.matrix);

      this.dummy.position.set(
        fp.x + fwdX * (0.03 + Math.sin(leanPitch) * 0.14),
        fp.y + 0.45 * f.scaleH,
        fp.z + fwdZ * (0.03 + Math.sin(leanPitch) * 0.14)
      );
      this.dummy.scale.set(f.scaleW * 1.06, f.scaleH, 0.80);
      this.dummy.updateMatrix();
      this.chestInst.setMatrixAt(i, this.dummy.matrix);

      const topX = fp.x + fwdX * (0.03 + Math.sin(leanPitch) * 0.22);
      const topZ = fp.z + fwdZ * (0.03 + Math.sin(leanPitch) * 0.22);

      this.dummy.position.set(topX, fp.y + 0.56 * f.scaleH, topZ);
      this.dummy.rotation.set(leanPitch * 0.6, rotY, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.collarInst.setMatrixAt(i, this.dummy.matrix);

      if (f.hasNeck) {
        this.dummy.position.set(topX, fp.y + 0.60 * f.scaleH, topZ);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.neckInst.setMatrixAt(i, this.dummy.matrix);
      }

      // Head tracking shuttle with natural subtle individual lag & occasional neighbor chat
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

      // Hairstyle / Cap aligned with headYaw
      const hFwdX = Math.sin(targetYaw);
      const hFwdZ = Math.cos(targetYaw);
      const hType = this.hairTypePerFan[i];

      this.dummy.position.set(headX - hFwdX * 0.004, headY + 0.016, headZ - hFwdZ * 0.004);
      this.dummy.rotation.set(-0.16 + leanPitch * 0.35 + nod, targetYaw, 0);
      this.dummy.scale.set(0.95, 1.04, 0.98);
      this.dummy.updateMatrix();
      this.hairShortInst.setMatrixAt(i, this.dummy.matrix);

      if (hType === 1) {
        this.dummy.position.set(headX - hFwdX * 0.015, headY - 0.032, headZ - hFwdZ * 0.015);
        this.dummy.rotation.set(0, targetYaw + Math.PI * 0.27, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.hairLongInst.setMatrixAt(i, this.dummy.matrix);
      } else if (hType === 2) {
        this.dummy.position.set(headX - hFwdX * 0.10, headY + 0.04, headZ - hFwdZ * 0.10);
        this.dummy.rotation.set(0, targetYaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.hairBunInst.setMatrixAt(i, this.dummy.matrix);
      } else if (hType === 3) {
        this.dummy.position.set(headX + hFwdX * 0.10, headY + 0.036, headZ + hFwdZ * 0.10);
        this.dummy.rotation.set(0.08 + nod, targetYaw, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.capBrimInst.setMatrixAt(i, this.dummy.matrix);
      }

      // Split Upper Arm + Forearm animations (Lap Rest, Clapping, Staggered Arm Raise!)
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

        // Upper Arm
        this.dummy.position.set(
          sx + fwdX * (Math.sin(armPitch) * 0.06),
          shY - Math.cos(armPitch) * 0.09,
          sz + fwdZ * (Math.sin(armPitch) * 0.06)
        );
        this.dummy.rotation.set(armPitch, rotY, armRoll);
        this.dummy.scale.set(1, f.scaleH, 1);
        this.dummy.updateMatrix();
        (side < 0 ? this.armLInst : this.armRInst).setMatrixAt(i, this.dummy.matrix);

        // Forearm + hand
        this.dummy.position.set(
          sx + fwdX * foreFwdShift + rightX * foreLatShift,
          shY + foreYShift,
          sz + fwdZ * foreFwdShift + rightZ * foreLatShift
        );
        this.dummy.rotation.set(forePitch, rotY, -side * 0.32);
        this.dummy.scale.set(0.95, f.scaleH, 0.95);
        this.dummy.updateMatrix();
        (side < 0 ? this.forearmLInst : this.forearmRInst).setMatrixAt(i, this.dummy.matrix);
      }
    }
  }

  private commitBuffers(includeStaticColors: boolean): void {
    this.torsoInst.instanceMatrix.needsUpdate = true;
    this.chestInst.instanceMatrix.needsUpdate = true;
    this.collarInst.instanceMatrix.needsUpdate = true;
    this.neckInst.instanceMatrix.needsUpdate = true;
    this.headInst.instanceMatrix.needsUpdate = true;
    this.hairShortInst.instanceMatrix.needsUpdate = true;
    this.hairLongInst.instanceMatrix.needsUpdate = true;
    this.hairBunInst.instanceMatrix.needsUpdate = true;
    this.capBrimInst.instanceMatrix.needsUpdate = true;
    this.armLInst.instanceMatrix.needsUpdate = true;
    this.armRInst.instanceMatrix.needsUpdate = true;
    this.forearmLInst.instanceMatrix.needsUpdate = true;
    this.forearmRInst.instanceMatrix.needsUpdate = true;

    if (includeStaticColors) {
      this.torsoInst.instanceColor!.needsUpdate = true;
      this.chestInst.instanceColor!.needsUpdate = true;
      this.collarInst.instanceColor!.needsUpdate = true;
      this.neckInst.instanceColor!.needsUpdate = true;
      this.headInst.instanceColor!.needsUpdate = true;
      this.hairShortInst.instanceColor!.needsUpdate = true;
      this.hairLongInst.instanceColor!.needsUpdate = true;
      this.hairBunInst.instanceColor!.needsUpdate = true;
      this.capBrimInst.instanceColor!.needsUpdate = true;
      this.armLInst.instanceColor!.needsUpdate = true;
      this.armRInst.instanceColor!.needsUpdate = true;
      this.forearmLInst.instanceColor!.needsUpdate = true;
      this.forearmRInst.instanceColor!.needsUpdate = true;
    }
  }
}
