import * as THREE from 'three';
import type { Vec3 } from '@shared/types.ts';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  gravity: number;
  active: boolean;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
  active: boolean;
}

export class EffectsRenderer {
  private particles: Particle[] = [];
  private rings: ShockRing[] = [];
  private group = new THREE.Group();

  constructor(scene: THREE.Scene) {
    const moteGeo = new THREE.SphereGeometry(0.024, 6, 6);
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(moteGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.particles.push({
        mesh,
        vel: new THREE.Vector3(),
        age: 0,
        life: 0.3,
        startScale: 1,
        endScale: 0.1,
        gravity: 2.5,
        active: false,
      });
    }

    const ringGeo = new THREE.RingGeometry(0.08, 0.125, 24);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#fde047',
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({
        mesh,
        mat,
        age: 0,
        life: 0.25,
        maxScale: 3.2,
        active: false,
      });
    }

    scene.add(this.group);
  }

  private spawnParticle(
    pos: Vec3,
    vel: Vec3,
    color: string,
    life: number,
    startScale: number,
    endScale: number,
    gravity: number
  ): void {
    const slot = this.particles.find((p) => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.gravity = gravity;
    slot.vel.set(vel.x, vel.y, vel.z);
    slot.mesh.position.set(pos.x, pos.y, pos.z);
    slot.mesh.scale.setScalar(startScale);
    const mat = slot.mesh.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0.85;
    slot.mesh.visible = true;
  }

  public spawnImpactBurst(pos: Vec3, isSmash: boolean, facingZ = 1): void {
    const ring = this.rings.find((r) => !r.active);
    if (ring) {
      ring.active = true;
      ring.age = 0;
      ring.life = isSmash ? 0.26 : 0.18;
      ring.maxScale = isSmash ? 4.2 : 2.3;
      ring.mat.color.set(isSmash ? '#fde047' : '#e0f2fe');
      ring.mat.opacity = isSmash ? 0.88 : 0.55;
      ring.mesh.position.set(pos.x, pos.y, pos.z);
      ring.mesh.rotation.set(0, 0, 0);
      ring.mesh.scale.setScalar(0.5);
      ring.mesh.visible = true;
    }

    const count = isSmash ? 10 : 5;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = (isSmash ? 2.6 : 1.4) + Math.random() * 1.4;
      this.spawnParticle(
        pos,
        {
          x: Math.cos(a) * spd,
          y: Math.sin(a) * spd * 0.8 + 0.5,
          z: facingZ * (0.4 + Math.random() * 0.9),
        },
        isSmash && i % 2 === 0 ? '#fef08a' : '#ffffff',
        isSmash ? 0.36 : 0.24,
        isSmash ? 1.15 : 0.85,
        0.15,
        isSmash ? 2.4 : 1.8
      );
    }
  }

  public spawnCourtDust(pos: Vec3, intensity = 1): void {
    const count = intensity > 1 ? 7 : 4;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 0.45 + Math.random() * 0.85 * intensity;
      this.spawnParticle(
        { x: pos.x + (Math.random() - 0.5) * 0.22, y: 0.04, z: pos.z + (Math.random() - 0.5) * 0.22 },
        { x: Math.cos(a) * spd, y: 0.45 + Math.random() * 0.55, z: Math.sin(a) * spd },
        '#cbd5e1',
        0.34,
        1.2,
        2.1,
        0.5
      );
    }
  }

  /**
   * Flat court-surface pulse ring marking exact shuttle landing spot for IN / OUT line calls.
   */
  public spawnLineCallFlash(pos: Vec3, isIn: boolean): void {
    const ring = this.rings.find((r) => !r.active);
    if (ring) {
      ring.active = true;
      ring.age = 0;
      ring.life = 0.46;
      ring.maxScale = 5.4;
      ring.mat.color.set(isIn ? '#00d49a' : '#ef4444');
      ring.mat.opacity = 0.92;
      ring.mesh.position.set(pos.x, 0.016, pos.z);
      ring.mesh.rotation.set(-Math.PI / 2, 0, 0);
      ring.mesh.scale.setScalar(0.6);
      ring.mesh.visible = true;
    }

    const col = isIn ? '#34d399' : '#f87171';
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      this.spawnParticle(
        { x: pos.x, y: 0.03, z: pos.z },
        { x: Math.cos(a) * 1.15, y: 0.55, z: Math.sin(a) * 1.15 },
        col,
        0.32,
        0.9,
        0.1,
        2.2
      );
    }
  }

  public update(dt: number): void {
    for (const p of this.particles) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const k = p.age / p.life;
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.scale.setScalar(p.startScale + (p.endScale - p.startScale) * k);
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (1 - k) * 0.78;
    }

    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const k = r.age / r.life;
      const ease = 1 - Math.pow(1 - k, 2);
      r.mesh.scale.setScalar(0.5 + r.maxScale * ease);
      r.mat.opacity = (1 - k) * 0.82;
    }
  }
}
