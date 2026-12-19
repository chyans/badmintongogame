import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ShuttleSimState, TeamSide } from '@shared/types.ts';

/**
 * Returns true only when the shuttle was struck by the opposing side and is actively flying toward us.
 * Never shows a trail for our own shots or menu preview mode (`viewerSide === null`).
 */
export function isIncomingOpponentShuttle(
  sim: Pick<ShuttleSimState, 'active' | 'inPlay' | 'lastHitSide' | 'vel'>,
  viewerSide: TeamSide | null
): boolean {
  if (viewerSide === null || sim.lastHitSide === null || sim.lastHitSide === viewerSide) {
    return false;
  }
  if (!sim.active || !sim.inPlay) return false;
  return Math.hypot(sim.vel.x, sim.vel.y, sim.vel.z) > 4.5;
}

function createShuttleFloorShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(3, 8, 18, 0.85)');
  grad.addColorStop(0.55, 'rgba(3, 8, 18, 0.36)');
  grad.addColorStop(1, 'rgba(3, 8, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export class ShuttleRenderer {
  public readonly group = new THREE.Group();
  private shuttleMesh = new THREE.Group();
  private floorShadow: THREE.Mesh;
  private floorShadowMat: THREE.MeshBasicMaterial;

  // Subtle tapered 3D aerodynamic wake ribbon (shown only on opponent shots flying toward us)
  private readonly maxTrail = 13;
  private trailHistory: Array<{ x: number; y: number; z: number }> = [];
  private trailPositions: Float32Array;
  private trailAlphas: Float32Array;
  private trailGeo: THREE.BufferGeometry;
  private trailMesh: THREE.Mesh;
  private trailUniforms = {
    uColor: { value: new THREE.Color('#eaf2fa') },
    uOpacity: { value: 0.28 },
  };
  private lastPos = new THREE.Vector3();
  private hasLastPos = false;

  private tmpDir = new THREE.Vector3();
  private upAxis = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.buildShuttleModel();
    this.group.add(this.shuttleMesh);
    scene.add(this.group);

    // Real-time court floor contact shadow directly beneath the shuttlecock for instant 3D height depth cue
    this.floorShadowMat = new THREE.MeshBasicMaterial({
      map: createShuttleFloorShadowTexture(),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
    });
    this.floorShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.30, 0.30),
      this.floorShadowMat
    );
    this.floorShadow.rotation.x = -Math.PI / 2;
    this.floorShadow.position.set(0, 0.009, 0);
    scene.add(this.floorShadow);

    // Crossed/horizontal-tapered aerodynamic vapor ribbon with vertex-alpha fade
    const vertCount = this.maxTrail * 2;
    this.trailPositions = new Float32Array(vertCount * 3);
    this.trailAlphas = new Float32Array(vertCount);
    const indices: number[] = [];
    for (let i = 0; i < this.maxTrail - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    this.trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.trailAlphas, 1));
    this.trailGeo.setIndex(indices);

    const trailMat = new THREE.ShaderMaterial({
      uniforms: this.trailUniforms,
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

    this.trailMesh = new THREE.Mesh(this.trailGeo, trailMat);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.visible = false;
    scene.add(this.trailMesh);
  }

  private buildShuttleModel(): void {
    // Natural leather-covered cork base (local +Y = cork-nose forward!)
    const corkMat = new THREE.MeshStandardMaterial({
      color: '#f8fafc',
      roughness: 0.46,
      metalness: 0.02,
      emissive: '#ffffff',
      emissiveIntensity: 0.10,
    });
    const bandCrimsonMat = new THREE.MeshStandardMaterial({
      color: '#dc2626',
      roughness: 0.36,
      metalness: 0.15,
    });
    const bandGoldMat = new THREE.MeshStandardMaterial({
      color: '#eab308',
      roughness: 0.3,
      metalness: 0.55,
    });
    const featherMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.56,
      metalness: 0.02,
      emissive: '#f8fafc',
      emissiveIntensity: 0.24, // guarantees crisp tournament shuttlecock visibility at 200+ km/h!
      side: THREE.DoubleSide,
    });
    const threadMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.85,
    });

    const corkTip = new THREE.Mesh(
      new THREE.SphereGeometry(0.014, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      corkMat
    );
    corkTip.position.y = 0.013;
    corkTip.castShadow = true;
    this.shuttleMesh.add(corkTip);

    const corkLower = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0138, 0.0132, 0.008, 14),
      corkMat
    );
    corkLower.position.y = 0.007;
    this.shuttleMesh.add(corkLower);

    const crimsonBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.0138, 0.0045, 14),
      bandCrimsonMat
    );
    crimsonBand.position.y = 0.005;
    this.shuttleMesh.add(crimsonBand);

    const goldRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0141, 0.0141, 0.0016, 14),
      bandGoldMat
    );
    goldRing.position.y = 0.002;
    this.shuttleMesh.add(goldRing);

    const innerCone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.030, 0.056, 14, 1, true),
      new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        roughness: 0.72,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
      })
    );
    innerCone.position.y = -0.026;
    innerCone.castShadow = true;
    this.shuttleMesh.add(innerCone);

    // Batch all 16 feather quills, 16 feather vanes, and 2 lacing rings into 3 merged draw calls instead of 34!
    const featherCount = 16;
    const baseVaneGeo = new THREE.PlaneGeometry(0.0135, 0.044);
    const baseStemGeo = new THREE.CylinderGeometry(0.0008, 0.0012, 0.062, 5);
    const quillParts: THREE.BufferGeometry[] = [];
    const vaneParts: THREE.BufferGeometry[] = [];
    const tmpObj = new THREE.Object3D();
    const tmpHolder = new THREE.Object3D();
    tmpHolder.add(tmpObj);

    for (let i = 0; i < featherCount; i++) {
      const a = (i / featherCount) * Math.PI * 2;
      tmpHolder.rotation.set(0, a, 0);

      tmpObj.position.set(0.022, -0.026, 0);
      tmpObj.rotation.set(0, 0, 0.30);
      tmpHolder.updateMatrixWorld(true);
      const qg = baseStemGeo.clone();
      qg.applyMatrix4(tmpObj.matrixWorld);
      quillParts.push(qg);

      tmpObj.position.set(0.025, -0.035, 0.0015);
      tmpObj.rotation.set(0, Math.PI * 0.5 + 0.16, 0.30);
      tmpHolder.updateMatrixWorld(true);
      const vg = baseVaneGeo.clone();
      vg.applyMatrix4(tmpObj.matrixWorld);
      vaneParts.push(vg);
    }
    baseStemGeo.dispose();
    baseVaneGeo.dispose();

    const laceTopGeo = new THREE.TorusGeometry(0.0175, 0.0012, 6, 18);
    laceTopGeo.rotateX(Math.PI / 2);
    laceTopGeo.translate(0, -0.010, 0);
    const laceMidGeo = new THREE.TorusGeometry(0.0225, 0.0011, 6, 18);
    laceMidGeo.rotateX(Math.PI / 2);
    laceMidGeo.translate(0, -0.024, 0);
    quillParts.push(laceTopGeo, laceMidGeo);

    const mergedQuills = mergeGeometries(quillParts, false);
    const mergedVanes = mergeGeometries(vaneParts, false);
    quillParts.forEach((g) => g.dispose());
    vaneParts.forEach((g) => g.dispose());

    if (mergedQuills) {
      this.shuttleMesh.add(new THREE.Mesh(mergedQuills, threadMat));
    }
    if (mergedVanes) {
      this.shuttleMesh.add(new THREE.Mesh(mergedVanes, featherMat));
    }

    // 1.44x broadcast visibility scale so the birdie reads cleanly across desktop & cellular screens
    this.shuttleMesh.scale.setScalar(1.44);
  }

  public update(sim: ShuttleSimState, dt: number, viewerSide: TeamSide | null = 'A'): void {
    this.group.position.set(sim.pos.x, sim.pos.y, sim.pos.z);

    let movedDistSq = 0;
    // Clear stale ribbon history cleanly if the shuttle teleports between points/replays
    if (this.hasLastPos) {
      movedDistSq =
        (sim.pos.x - this.lastPos.x) ** 2 +
        (sim.pos.y - this.lastPos.y) ** 2 +
        (sim.pos.z - this.lastPos.z) ** 2;
      if (movedDistSq > 1.8) {
        this.trailHistory.length = 0;
      }
    }
    this.lastPos.set(sim.pos.x, sim.pos.y, sim.pos.z);
    this.hasLastPos = true;

    // Height-aware soft ground shadow directly underneath the shuttlecock
    if (!sim.waitingForServe && sim.pos.y > 0.02) {
      this.floorShadow.visible = true;
      this.floorShadow.position.set(sim.pos.x, 0.009, sim.pos.z);
      const heightScale = 0.72 + Math.min(1.15, sim.pos.y * 0.24);
      this.floorShadow.scale.setScalar(heightScale);
      this.floorShadowMat.opacity = Math.max(0.07, Math.min(0.42, 0.42 / (1 + sim.pos.y * 0.55)));
    } else {
      this.floorShadow.visible = false;
    }

    this.tmpDir.set(sim.dir.x, sim.dir.y, sim.dir.z);
    if (this.tmpDir.lengthSq() > 0.0001) {
      this.tmpDir.normalize();
      this.shuttleMesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpDir);
    }

    if (sim.active) {
      this.shuttleMesh.rotateY(dt * (sim.tumbleSpin > 0.1 ? 18 : 28));
      if (sim.tumbleSpin > 0.05) {
        this.shuttleMesh.rotateX(Math.sin(sim.timeSinceHit * 45) * 0.35 * sim.tumbleSpin);
      }
    }

    // Show a subtle trailing wake ONLY when the opponent hits the shuttle toward us; never on our own hits
    const isOpponentHit =
      viewerSide !== null &&
      sim.lastHitSide !== null &&
      sim.lastHitSide !== viewerSide;

    const speed = Math.hypot(sim.vel.x, sim.vel.y, sim.vel.z);
    if (!isOpponentHit) {
      this.trailHistory.length = 0;
    } else if (isIncomingOpponentShuttle(sim, viewerSide)) {
      if (movedDistSq > 0.00005 || this.trailHistory.length === 0) {
        this.trailHistory.unshift({ x: sim.pos.x, y: sim.pos.y, z: sim.pos.z });
        if (this.trailHistory.length > this.maxTrail) {
          this.trailHistory.pop();
        }
      }
    } else if (this.trailHistory.length > 0) {
      this.trailHistory.pop();
      if (!sim.active && this.trailHistory.length > 0) {
        this.trailHistory.pop();
      }
    }

    const visibleCount = this.trailHistory.length;
    if (isOpponentHit && visibleCount >= 2) {
      this.trailMesh.visible = true;
      const isSmashSpeed = speed > 26 || sim.lastShotType === 'smash';
      this.trailUniforms.uColor.value.set(isSmashSpeed ? '#fef3c7' : '#eaf2fa');
      this.trailUniforms.uOpacity.value = Math.min(
        isSmashSpeed ? 0.38 : 0.26,
        Math.max(0.14, (speed - 3.5) / 48)
      );

      const maxHalfWidth = isSmashSpeed ? 0.028 : 0.020;
      for (let i = 0; i < this.maxTrail; i++) {
        const clampedIdx = Math.min(i, visibleCount - 1);
        const pt = this.trailHistory[clampedIdx];
        const prev = this.trailHistory[Math.max(0, clampedIdx - 1)];
        const next = this.trailHistory[Math.min(visibleCount - 1, clampedIdx + 1)];

        const tx = prev.x - next.x;
        const tz = prev.z - next.z;
        const lenXZ = Math.hypot(tx, tz);
        // Perpendicular offset in XZ court plane + subtle vertical tilt so visible from both behind and side angles
        const px = lenXZ > 0.001 ? -tz / lenXZ : 1;
        const pz = lenXZ > 0.001 ? tx / lenXZ : 0;

        const tFrac = i < visibleCount ? 1 - i / (visibleCount - 1) : 0;
        const hw = maxHalfWidth * Math.pow(tFrac, 1.35);
        const alpha = i < visibleCount ? tFrac * tFrac : 0;

        const v0 = i * 2;
        const v1 = v0 + 1;
        this.trailPositions[v0 * 3] = pt.x - px * hw;
        this.trailPositions[v0 * 3 + 1] = pt.y + hw * 0.35;
        this.trailPositions[v0 * 3 + 2] = pt.z - pz * hw;

        this.trailPositions[v1 * 3] = pt.x + px * hw;
        this.trailPositions[v1 * 3 + 1] = pt.y - hw * 0.35;
        this.trailPositions[v1 * 3 + 2] = pt.z + pz * hw;

        this.trailAlphas[v0] = alpha;
        this.trailAlphas[v1] = alpha;
      }

      this.trailGeo.attributes.position.needsUpdate = true;
      this.trailGeo.attributes.aAlpha.needsUpdate = true;
    } else {
      this.trailMesh.visible = false;
    }
  }
}
