import * as THREE from 'three';
import { COURT } from '@shared/constants.ts';
import type { PlayerSimState, ShuttleSimState, TeamSide } from '@shared/types.ts';
import type { ReplayCameraAngle } from './ReplaySystem.ts';

export type CameraMode = 'behind' | 'broadcast' | 'dynamic' | 'tactical' | 'free';
export type ShowcaseFocus = 'full' | 'head' | 'kit' | 'shoes';

const ZOOM_STORAGE_KEY = 'badminton-go-zoom-v1';
const LEGACY_ZOOM_KEY = 'apex-shuttle-zoom-v1';
const MIN_ZOOM = 0.78;
const MAX_ZOOM = 1.42;

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  public mode: CameraMode = 'behind';

  /** Free-look horizontal yaw (0 = facing +Z, Math.PI = facing -Z) */
  public yaw = 0;
  /** Free-look vertical pitch (negative = looking down at court, positive = looking up at shuttle) */
  public pitch = -0.30;

  /** Zoom distance multiplier (0.78 = zoomed in, 1.42 = zoomed out) */
  public targetZoom = 1.0;
  public lookSensitivity = 0.003;
  private currentZoom = 1.0;
  private showcaseMode = false;
  private showcaseOrbitAngle = 0;
  private showcasePauseAutoTimer = 0;
  private showcaseFocus: ShowcaseFocus = 'full';

  private pos = new THREE.Vector3(0, 4.2, -9.8);
  private look = new THREE.Vector3(0, 1.0, 1.2);
  private targetPos = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private shakeAmp = 0;
  private lastSide: TeamSide = 'A';

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 130);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
    try {
      const saved = Number(
        localStorage.getItem(ZOOM_STORAGE_KEY) ?? localStorage.getItem(LEGACY_ZOOM_KEY)
      );
      if (!Number.isNaN(saved) && saved >= MIN_ZOOM && saved <= MAX_ZOOM) {
        this.targetZoom = saved;
        this.currentZoom = saved;
      }
    } catch {
      // ignore storage issues
    }
  }

  public setShowcaseMode(enabled: boolean): void {
    this.showcaseMode = enabled;
    if (enabled) {
      this.showcaseOrbitAngle = 0.42; // 3/4 front view highlighting chest flag, kit, shoes & racket
      this.showcasePauseAutoTimer = 0;
      this.showcaseFocus = 'full';
    }
  }

  public setShowcaseFocus(focus: ShowcaseFocus): void {
    this.showcaseFocus = focus;
    if (focus === 'head') {
      // Classic 3/4 front portrait angle framing eyes, brow, beard & hairstyle cleanly
      this.showcaseOrbitAngle = 0.24;
      this.showcasePauseAutoTimer = 9.0;
    } else if (focus === 'shoes') {
      // Classic 3/4 lateral sneaker showcase angle highlighting claw cage, midsole & gum outsole
      this.showcaseOrbitAngle = 0.92;
      this.showcasePauseAutoTimer = 2.8;
    } else if (focus === 'kit') {
      this.showcaseOrbitAngle = 0.34;
      this.showcasePauseAutoTimer = 2.2;
    }
  }

  public rotateShowcase(deltaX: number): void {
    if (!this.showcaseMode) return;
    this.showcaseOrbitAngle += deltaX * 0.01;
    this.showcasePauseAutoTimer = 1.6;
  }

  public setZoom(zoom: number): number {
    this.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    try {
      localStorage.setItem(ZOOM_STORAGE_KEY, String(this.targetZoom.toFixed(2)));
    } catch {
      // ignore
    }
    return this.targetZoom;
  }

  public adjustZoom(delta: number): number {
    return this.setZoom(this.targetZoom + delta);
  }

  public setMode(mode: CameraMode): CameraMode {
    this.mode = mode;
    return this.mode;
  }

  public resetForSide(side: TeamSide): void {
    this.lastSide = side;
    this.yaw = side === 'A' ? 0 : Math.PI;
    this.pitch = -0.30;
  }

  public addLookDelta(dx: number, dy: number, sensitivity = this.lookSensitivity): void {
    this.yaw -= dx * sensitivity;
    this.pitch = Math.max(-0.74, Math.min(0.52, this.pitch - dy * sensitivity));
  }

  public getForwardXZ(): { x: number; z: number } {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  public getRightXZ(): { x: number; z: number } {
    return { x: -Math.cos(this.yaw), z: Math.sin(this.yaw) };
  }

  /**
   * Projects the camera's free-look direction cleanly onto the opponent's court,
   * accounting for player's court depth so net play and baseline play both feel natural.
   */
  public getCourtAimFromLook(
    playerPos: { x: number; z: number },
    side: TeamSide
  ): { x: number; z: number } {
    const oppSign = side === 'A' ? 1 : -1;
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);

    // Map comfortable pitch range (-0.60 down .. +0.12 up) to forecourt -> baseline depth
    const depthNorm = Math.max(0, Math.min(1, (this.pitch + 0.58) / 0.66));
    const targetDepthZ = 0.95 + depthNorm * (COURT.HALF_LENGTH - 1.25);

    const dirSign = fwdZ * oppSign;
    let aimX = playerPos.x + fwdX * 6.0;
    if (dirSign > 0.14) {
      const distZ = Math.abs(oppSign * targetDepthZ - playerPos.z);
      aimX = playerPos.x + (fwdX / Math.max(0.28, Math.abs(fwdZ))) * distZ;
    }

    return {
      x: Math.max(-COURT.DOUBLES_HALF_WIDTH, Math.min(COURT.DOUBLES_HALF_WIDTH, aimX)),
      z: oppSign * targetDepthZ,
    };
  }

  public cycleMode(): CameraMode {
    const order: CameraMode[] = ['behind', 'broadcast', 'dynamic', 'tactical', 'free'];
    const idx = order.indexOf(this.mode);
    this.mode = order[(idx + 1) % order.length];
    return this.mode;
  }

  public triggerShake(amount = 0.08): void {
    this.shakeAmp = Math.min(0.16, Math.max(this.shakeAmp, amount));
  }

  public updateAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 1 ? Math.min(72, 50 / Math.max(0.58, aspect)) : 50;
    this.camera.updateProjectionMatrix();
  }

  public update(
    localPlayer: PlayerSimState | undefined,
    shuttle: ShuttleSimState,
    dt: number
  ): void {
    this.currentZoom += (this.targetZoom - this.currentZoom) * (1 - Math.exp(-dt * 12));

    const side: TeamSide = localPlayer?.side ?? 'A';
    if (side !== this.lastSide) {
      this.resetForSide(side);
    }

    const px = localPlayer?.pos.x ?? 0;
    const py = localPlayer?.pos.y ?? 0;
    const pz = localPlayer?.pos.z ?? (side === 'A' ? -3.5 : 3.5);
    const portraitPullback = this.camera.aspect < 1 ? 1.85 : 0;

    if (this.showcaseMode && localPlayer) {
      // Smooth Clubhouse 360° preview framing left of the right-side Clubhouse panel (or centered above panel on mobile)
      if (this.showcasePauseAutoTimer > 0) {
        this.showcasePauseAutoTimer = Math.max(0, this.showcasePauseAutoTimer - dt);
      } else {
        this.showcaseOrbitAngle += dt * 0.32;
      }
      const isPortrait = this.camera.aspect < 1;
      let dist = isPortrait ? 4.45 : 2.66;
      let camHeight = isPortrait ? 0.96 : 1.24;
      let lookHeight = isPortrait ? -0.18 : 0.90;
      let lateralShift = isPortrait ? 0 : 0.64;

      if (this.showcaseFocus === 'head') {
        dist = isPortrait ? 1.42 : 0.96;
        camHeight = isPortrait ? 1.46 : 1.52;
        lookHeight = isPortrait ? 1.04 : 1.44;
        lateralShift = isPortrait ? 0 : 0.16;
      } else if (this.showcaseFocus === 'shoes') {
        dist = isPortrait ? 1.52 : 1.28;
        camHeight = isPortrait ? 0.24 : 0.40;
        lookHeight = isPortrait ? -0.22 : 0.14;
        lateralShift = isPortrait ? 0 : 0.34;
      } else if (this.showcaseFocus === 'kit') {
        dist = isPortrait ? 2.25 : 1.85;
        camHeight = isPortrait ? 1.12 : 1.38;
        lookHeight = isPortrait ? 0.62 : 1.18;
        lateralShift = isPortrait ? 0 : 0.48;
      }

      const rightX = Math.cos(this.showcaseOrbitAngle);
      const rightZ = -Math.sin(this.showcaseOrbitAngle);
      this.targetPos.set(
        px + Math.sin(this.showcaseOrbitAngle) * dist + rightX * lateralShift,
        py + camHeight,
        pz + Math.cos(this.showcaseOrbitAngle) * dist + rightZ * lateralShift
      );
      this.targetLook.set(
        px + rightX * lateralShift * 0.92,
        py + lookHeight,
        pz + rightZ * lateralShift * 0.92
      );
    } else if (this.mode === 'broadcast') {
      // Authentic BWF International TV Broadcast camera: high rear-end angle with smooth shuttle tracking!
      const sideSign = side === 'A' ? -1 : 1;
      const zScale = this.currentZoom;
      this.targetPos.set(
        shuttle.pos.x * 0.16,
        (7.4 + portraitPullback * 0.45) * (0.88 + 0.12 * zScale),
        sideSign * Math.min(15.8, (11.8 + portraitPullback * 0.85) * zScale)
      );
      this.targetLook.set(shuttle.pos.x * 0.28, 0.95, shuttle.pos.z * 0.18);
    } else if (this.mode === 'dynamic') {
      // Dynamic Action TV Camera: cinematic mid-low perspective zooming subtly into net duels & smashes!
      const sideSign = side === 'A' ? -1 : 1;
      const rallyZoom = shuttle.active ? Math.min(1, Math.hypot(shuttle.vel.x, shuttle.vel.z) / 28) : 0;
      const zScale = this.currentZoom * (1 - rallyZoom * 0.12);
      this.targetPos.set(
        px * 0.55 + shuttle.pos.x * 0.25 + sideSign * 1.15,
        (3.25 + Math.max(0, shuttle.pos.y - 2.0) * 0.35) * zScale,
        (pz + sideSign * (5.2 + portraitPullback * 0.7)) * zScale
      );
      this.targetLook.set(
        shuttle.pos.x * 0.52 + px * 0.25,
        Math.max(0.85, Math.min(2.4, shuttle.pos.y * 0.55 + 0.65)),
        shuttle.pos.z * 0.48
      );
    } else if (this.mode === 'tactical') {
      // Tactical Analytical Camera: elevated wide court view for footwork & doubles rotation spacing!
      const sideSign = side === 'A' ? -1 : 1;
      const zScale = this.currentZoom;
      this.targetPos.set(
        0,
        (11.4 + portraitPullback * 0.6) * zScale,
        sideSign * (8.6 + portraitPullback * 0.7) * zScale
      );
      this.targetLook.set(0, 0.4, 0);
    } else {
      // Unlocked 3D Free-Look Orbit Camera ('behind' Player Follow or wide 'free' Free Camera)
      const distToNet = Math.abs(pz);
      const nearNetBoost = Math.max(0, 1 - distToNet / 2.4); // 1 near net, 0 mid/rear court
      const rearPullback = Math.max(0, distToNet - 3.6) * 0.24;

      const baseDist =
        (this.mode === 'free' ? 7.6 + portraitPullback * 0.9 : 5.6 + portraitPullback) *
          this.currentZoom +
        rearPullback;

      const cosP = Math.cos(this.pitch);
      const sinP = Math.sin(this.pitch);
      const lookDirX = cosP * Math.sin(this.yaw);
      const lookDirY = sinP;
      const lookDirZ = cosP * Math.cos(this.yaw);

      // Elevate anchor slightly when close to the net so you see clearly over the white net tape!
      const anchorX = this.mode === 'free' ? px * 0.5 : px;
      const anchorY = (this.mode === 'free' ? 2.15 : py + 1.66 + nearNetBoost * 0.28);
      const anchorZ = this.mode === 'free' ? pz * 0.65 : pz;

      this.targetPos.set(
        anchorX - lookDirX * baseDist,
        Math.max(0.65, anchorY - lookDirY * baseDist),
        anchorZ - lookDirZ * baseDist
      );
      this.targetLook.set(
        anchorX + lookDirX * 7.0,
        anchorY + lookDirY * 7.0,
        anchorZ + lookDirZ * 7.0
      );

      // Keep camera strictly inside the unobstructed arena bowl so backing up never clips into the audience or LED boards
      this.applyArenaSightlineClamp();
    }

    // Also clamp Dynamic camera inside arena seating bounds
    if (this.mode === 'dynamic') {
      this.applyArenaSightlineClamp();
    }

    const damp = 1 - Math.exp(-dt * 15);
    this.pos.lerp(this.targetPos, damp);
    this.look.lerp(this.targetLook, damp);

    this.camera.position.copy(this.pos);
    if (this.shakeAmp > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmp;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmp;
      this.shakeAmp *= Math.exp(-dt * 12);
    }
    this.camera.lookAt(this.look);
  }

  /**
   * Prevents the gameplay camera from backing into the stadium seating tiers, spectators,
   * or below the perimeter LED boards. When constrained at the rear/side boundary, smoothly
   * elevates the camera so the full rear court and player remain unobstructed.
   */
  private applyArenaSightlineClamp(): void {
    const maxAbsZ = 11.45; // cleanly in front of end-bowl seating (starts at 12.04m / spectators at 12.52m)
    const maxAbsX = 6.65; // cleanly inside sideline railing & stands (starts at 7.25m)

    const rawAbsZ = Math.abs(this.targetPos.z);
    if (rawAbsZ > maxAbsZ) {
      const zExcess = rawAbsZ - maxAbsZ;
      this.targetPos.z = Math.sign(this.targetPos.z) * maxAbsZ;
      // Smoothly gain elevation when pushed near the rear boundary so you still see behind your player cleanly
      this.targetPos.y += Math.min(2.1, zExcess * 0.44);
    }

    const rawAbsX = Math.abs(this.targetPos.x);
    if (rawAbsX > maxAbsX) {
      const xExcess = rawAbsX - maxAbsX;
      this.targetPos.x = Math.sign(this.targetPos.x) * maxAbsX;
      this.targetPos.y += Math.min(1.4, xExcess * 0.32);
    }

    // Guarantee sightline stays comfortably above perimeter LED sponsor boards (0.76m tall at |z|=9.8, |x|=6.0)
    const minY =
      Math.abs(this.targetPos.z) > 9.35
        ? 1.68
        : Math.abs(this.targetPos.x) > 5.55
        ? 1.52
        : 0.72;
    if (this.targetPos.y < minY) {
      this.targetPos.y = minY;
    }
    this.targetPos.y = Math.min(8.2, this.targetPos.y);
  }

  /**
   * Alternate broadcast camera angles exclusively for Instant Replay playback.
   */
  public updateReplayCamera(
    shuttle: ShuttleSimState,
    angle: ReplayCameraAngle,
    dt: number
  ): void {
    const sx = shuttle.pos.x;
    const sy = Math.max(0.5, shuttle.pos.y);
    const sz = shuttle.pos.z;

    if (angle === 'broadcast_side') {
      this.targetPos.set(6.8, 2.55, sz * 0.45);
      this.targetLook.set(sx * 0.4, Math.min(2.6, sy * 0.75 + 0.55), sz * 0.65);
    } else if (angle === 'low_smash') {
      this.targetPos.set(-4.1, 1.35, sz * 0.55 - 2.6);
      this.targetLook.set(sx * 0.6, Math.min(2.7, sy * 0.8 + 0.4), sz * 0.7);
    } else {
      this.targetPos.set(0.2, 10.6, -5.8);
      this.targetLook.set(sx * 0.35, 0.4, sz * 0.35);
    }

    const lerpAmt = 1 - Math.exp(-dt * 8);
    this.pos.lerp(this.targetPos, lerpAmt);
    this.look.lerp(this.targetLook, lerpAmt);
    this.camera.position.copy(this.pos);
    this.camera.lookAt(this.look);
  }
}
