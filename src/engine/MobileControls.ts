import type { ShotType } from '@shared/types.ts';

export interface MobileControlState {
  moveX: number; // screen-space -1..1
  moveY: number; // screen-space -1 (down/back) .. +1 (up/forward)
  sprint: boolean;
}

export interface MobileControlCallbacks {
  onShot: (shot: ShotType) => void;
  onShotStart?: (shot: ShotType) => void;
  onShotRelease?: (shot: ShotType) => void;
  onShotCancel?: () => void;
  onJump: () => void;
  onLunge: () => void;
  onDive: () => void;
  onLookDelta: (dx: number, dy: number) => void;
  onZoomDelta?: (delta: number) => void;
}

export class MobileControls {
  private root: HTMLElement;
  private joystickZone: HTMLElement;
  private lookZone: HTMLElement;
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private callbacks: MobileControlCallbacks;

  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private readonly joyRadius = 52;

  private lookPointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;
  private isServeMode = false;
  private servePadEl!: HTMLElement;
  private rallyPadEl!: HTMLElement;

  public state: MobileControlState = {
    moveX: 0,
    moveY: 0,
    sprint: false,
  };

  private vibrate(ms: number): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {
      // ignore unsupported or restricted haptic engines
    }
  }

  constructor(container: HTMLElement, callbacks: MobileControlCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.id = 'mobile-controls';
    this.root.className = 'mobile-controls hidden';
    this.root.innerHTML = `
      <div class="look-zone" id="mob-look-zone"></div>
      <div class="joy-zone" id="mob-joy-zone">
        <div class="joy-base hidden" id="mob-joy-base">
          <div class="joy-knob" id="mob-joy-knob"></div>
        </div>
      </div>
      <div class="mob-action-pad">
        <div class="mob-serve-pad hidden" id="mob-serve-pad">
          <button class="mob-btn large secondary" data-serve="serve_low">SHORT SERVE</button>
          <button class="mob-btn large primary" data-serve="serve_flick">FLICK SERVE</button>
        </div>
        <div class="mob-rally-pad" id="mob-rally-pad">
          <div class="mob-row-top">
            <button class="mob-btn small" data-action="lunge">LUNGE</button>
            <button class="mob-btn small accent" data-action="dive">DIVE</button>
            <button class="mob-btn small accent" data-action="jump">JUMP</button>
          </div>
          <div class="mob-row-mid">
            <button class="mob-btn med" data-shot="drop">DROP</button>
            <button class="mob-btn med" data-shot="net">NET</button>
            <button class="mob-btn med" data-shot="drive">DRIVE</button>
            <button class="mob-btn med backhand" data-shot="backhand">B-HAND</button>
          </div>
          <div class="mob-row-bot">
            <button class="mob-btn large secondary" data-shot="clear">CLEAR</button>
            <button class="mob-btn large smash" data-shot="smash">SMASH</button>
            <button class="mob-btn large primary" data-shot="auto">HIT</button>
          </div>
        </div>
      </div>
    `;

    container.appendChild(this.root);

    this.lookZone = this.root.querySelector('#mob-look-zone') as HTMLElement;
    this.joystickZone = this.root.querySelector('#mob-joy-zone') as HTMLElement;
    this.stickBase = this.root.querySelector('#mob-joy-base') as HTMLElement;
    this.stickKnob = this.root.querySelector('#mob-joy-knob') as HTMLElement;
    this.servePadEl = this.root.querySelector('#mob-serve-pad') as HTMLElement;
    this.rallyPadEl = this.root.querySelector('#mob-rally-pad') as HTMLElement;

    this.bindJoystick();
    this.bindLookZone();
    this.bindButtons();
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }

  public setServePhase(isServing: boolean): void {
    if (this.isServeMode === isServing) return;
    this.isServeMode = isServing;
    this.servePadEl.classList.toggle('hidden', !isServing);
    this.rallyPadEl.classList.toggle('hidden', isServing);
  }

  private bindLookZone(): void {
    this.lookZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.lookZone.setPointerCapture(e.pointerId);
      if (this.lookPointers.size === 2) {
        const pts = Array.from(this.lookPointers.values());
        this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.lookZone.addEventListener('pointermove', (e) => {
      const prev = this.lookPointers.get(e.pointerId);
      if (!prev) return;
      e.preventDefault();
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this.lookPointers.size === 2) {
        const pts = Array.from(this.lookPointers.values());
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.lastPinchDist !== null) {
          const pinchDelta = (this.lastPinchDist - dist) * 0.0025;
          if (Math.abs(pinchDelta) > 0.002) {
            this.callbacks.onZoomDelta?.(pinchDelta);
          }
        }
        this.lastPinchDist = dist;
      } else if (this.lookPointers.size === 1) {
        this.callbacks.onLookDelta(dx * 1.4, dy * 1.4);
      }
    });

    const endLook = (e: PointerEvent) => {
      this.lookPointers.delete(e.pointerId);
      if (this.lookPointers.size < 2) {
        this.lastPinchDist = null;
      }
    };
    this.lookZone.addEventListener('pointerup', endLook);
    this.lookZone.addEventListener('pointercancel', endLook);
  }

  private bindJoystick(): void {
    this.joystickZone.addEventListener('pointerdown', (e) => {
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      this.joyPointerId = e.pointerId;
      this.joystickZone.setPointerCapture(e.pointerId);

      const rect = this.joystickZone.getBoundingClientRect();
      this.joyOriginX = e.clientX;
      this.joyOriginY = e.clientY;

      this.stickBase.style.left = `${e.clientX - rect.left}px`;
      this.stickBase.style.top = `${e.clientY - rect.top}px`;
      this.stickBase.classList.remove('hidden');
      this.updateStick(e.clientX, e.clientY);
    });

    this.joystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY);
    });

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.stickBase.classList.add('hidden');
      this.stickKnob.style.transform = 'translate(-50%, -50%)';
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.state.sprint = false;
    };

    this.joystickZone.addEventListener('pointerup', endStick);
    this.joystickZone.addEventListener('pointercancel', endStick);
  }

  private updateStick(cx: number, cy: number): void {
    const dx = cx - this.joyOriginX;
    const dy = cy - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(this.joyRadius, dist);
    const angle = Math.atan2(dy, dx);

    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;
    this.stickKnob.style.transform = `translate(calc(-50% + ${kx}px), calc(-50% + ${ky}px))`;

    const norm = clamped / this.joyRadius;
    if (norm < 0.12) {
      this.state.moveX = 0;
      this.state.moveY = 0;
      this.state.sprint = false;
      return;
    }

    this.state.moveX = kx / this.joyRadius;
    this.state.moveY = -(ky / this.joyRadius); // screen up = positive forward
    this.state.sprint = norm > 0.78;
  }

  private bindButtons(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.mob-btn').forEach((btn) => {
      let activePointerId: number | null = null;
      let dragLastX = 0;
      let dragLastY = 0;

      btn.addEventListener('pointerdown', (e) => {
        if (activePointerId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        activePointerId = e.pointerId;
        dragLastX = e.clientX;
        dragLastY = e.clientY;
        try {
          btn.setPointerCapture?.(e.pointerId);
        } catch {
          // ignore synthetic test events without active pointer capture
        }
        btn.classList.add('pressed');

        const shot = btn.dataset.shot as ShotType | undefined;
        const serveShot = btn.dataset.serve as ShotType | undefined;
        const action = btn.dataset.action;

        this.vibrate(shot === 'smash' || action === 'dive' ? 18 : 9);

        if (action === 'jump') this.callbacks.onJump();
        else if (action === 'lunge') this.callbacks.onLunge();
        else if (action === 'dive') this.callbacks.onDive();
        else if (serveShot) {
          if (this.callbacks.onShotStart) {
            this.callbacks.onShotStart(serveShot);
          } else {
            this.callbacks.onShot(serveShot);
          }
        } else if (shot) {
          if (this.callbacks.onShotStart) {
            this.callbacks.onShotStart(shot);
          } else {
            this.callbacks.onShot(shot);
          }
        }
      });

      btn.addEventListener('pointermove', (e) => {
        if (activePointerId !== e.pointerId) return;
        const shot = btn.dataset.shot as ShotType | undefined;
        const serveShot = btn.dataset.serve as ShotType | undefined;
        if (!shot && !serveShot) return;
        const dx = e.clientX - dragLastX;
        const dy = e.clientY - dragLastY;
        dragLastX = e.clientX;
        dragLastY = e.clientY;
        if (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25) {
          this.callbacks.onLookDelta(dx * 0.85, dy * 0.85);
        }
      });

      const releaseBtn = (e: PointerEvent, cancelled: boolean) => {
        if (activePointerId !== e.pointerId) return;
        activePointerId = null;
        try {
          if (btn.hasPointerCapture?.(e.pointerId)) {
            btn.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
        btn.classList.remove('pressed');
        const shot = btn.dataset.shot as ShotType | undefined;
        if (!shot) return;
        if (cancelled) {
          this.callbacks.onShotCancel?.();
        } else if (this.callbacks.onShotRelease) {
          this.callbacks.onShotRelease(shot);
        }
      };

      btn.addEventListener('pointerup', (e) => releaseBtn(e, false));
      btn.addEventListener('pointercancel', (e) => releaseBtn(e, true));
    });
  }

  public dispose(): void {
    this.root.remove();
  }
}
