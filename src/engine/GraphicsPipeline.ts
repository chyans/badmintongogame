import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export type GraphicsQuality = 'low' | 'medium' | 'high' | 'ultra';

/**
 * Custom subtle AAA sports-broadcast color grading + gentle edge vignette shader.
 * Preserves court & shuttlecock clarity while adding cinematic shadow depth & highlight rolloff.
 */
const BroadcastGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uContrast: { value: 1.00 },
    uSaturation: { value: 0.94 },
    uVignette: { value: 0.085 },
    uShadowLift: { value: 0.004 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uShadowLift;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Subtle indoor-arena shadow floor lift so upper architecture & crowd never crush to black
      col = col + vec3(uShadowLift * 0.96, uShadowLift * 0.96, uShadowLift * 1.02) * (1.0 - smoothstep(0.0, 0.30, dot(col, vec3(0.333))));

      // Restrained broadcast micro-contrast centered on mid-grey
      col = (col - 0.5) * uContrast + 0.5;

      // Controlled realistic TV broadcast saturation (balanced vibrant green & pink without clipping)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Clean warm-neutral television broadcast color balance
      vec3 shadowTint = vec3(0.992, 0.992, 1.004);
      vec3 highTint = vec3(1.008, 1.004, 0.996);
      col *= mix(shadowTint, highTint, smoothstep(0.15, 0.85, luma));

      // Very gentle broadcast lens falloff (keeps court and pink surround evenly illuminated)
      vec2 centered = (vUv - 0.5) * 2.0;
      float r2 = dot(centered, centered);
      float vig = 1.0 - smoothstep(0.76, 2.45, r2) * uVignette;
      col *= vig;

      gl_FragColor = vec4(max(col, 0.0), tex.a);
    }
  `,
};

/**
 * Builds a custom HDR indoor badminton arena environment map via PMREMGenerator.
 * Models a spacious BWF / Commonwealth indoor sports hall with neutral-white 5400K overhead lighting rigs,
 * neutral charcoal acoustic walls, and natural green court / magenta surround / oak floor bounce.
 */
export function buildStadiumEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#222630');

  // Spacious neutral-charcoal arena enclosure (eliminates cold navy ambient cast)
  const hallMat = new THREE.MeshBasicMaterial({
    color: '#2a2e38',
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(new THREE.BoxGeometry(36, 16, 44), hallMat));

  // Warm oak walkway & magenta tournament surround bounce
  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 42),
    new THREE.MeshBasicMaterial({ color: '#6b4e35' })
  );
  floorBounce.rotation.x = -Math.PI / 2;
  floorBounce.position.y = -7.8;
  envScene.add(floorBounce);

  const surroundBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 24),
    new THREE.MeshBasicMaterial({ color: '#14326e' })
  );
  surroundBounce.rotation.x = -Math.PI / 2;
  surroundBounce.position.y = -7.75;
  envScene.add(surroundBounce);

  const courtBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 15),
    new THREE.MeshBasicMaterial({ color: '#1f6e4b' })
  );
  courtBounce.rotation.x = -Math.PI / 2;
  courtBounce.position.y = -7.7;
  envScene.add(courtBounce);

  // Soft diffused neutral overhead stadium studio lighting (eliminates harsh plastic specular glare)
  const lightBankMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.85, 1.86, 1.88),
    toneMapped: false,
  });
  const bankGeo = new THREE.PlaneGeometry(4.4, 1.35);
  for (const z of [-9, -3, 3, 9]) {
    for (const x of [-6.2, 6.2]) {
      const bank = new THREE.Mesh(bankGeo, lightBankMat);
      bank.position.set(x, 7.6, z);
      bank.rotation.x = Math.PI / 2;
      envScene.add(bank);
    }
  }

  // Restrained warm crimson & neutral side concourse fill
  const sideFillMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.68, 0.56, 0.60),
    toneMapped: false,
  });
  for (const x of [-16.8, 16.8]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(36, 2.4), sideFillMat);
    strip.position.set(x, 1.5, 0);
    strip.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    envScene.add(strip);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

/**
 * Manages the AAA WebGL rendering & post-processing stack with 4 real quality tiers:
 * - Low: Direct render, DPR <= 1.0, shadows OFF, minimal IBL
 * - Medium: Direct MSAA render, DPR <= 1.25, 1024px soft shadows, IBL
 * - High: 4x MSAA HalfFloat EffectComposer + Selective Bloom + Broadcast Color Grade, DPR <= 1.75, 2048px soft shadows
 * - Ultra: 4x MSAA HalfFloat EffectComposer + Selective Bloom + Broadcast Color Grade, native DPR <= 2.0, 4096px soft shadows
 */
export class GraphicsPipeline {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private renderTarget: THREE.WebGLRenderTarget | null = null;
  private envTexture: THREE.Texture;

  public quality: GraphicsQuality = 'high';
  public adaptiveEnabled = true;
  public resolutionScale = 1.0;
  private usePostProcessing = true;
  private lastComposerSamples = -1;
  private adaptAccumMs = 0;
  private adaptFrames = 0;
  private adaptCooldownSec = 1.5;
  private onAutoQualityAdjust?: (q: GraphicsQuality, resScale: number) => void;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    initialQuality: GraphicsQuality = 'high',
    onAutoQualityAdjust?: (q: GraphicsQuality, resScale: number) => void
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.onAutoQualityAdjust = onAutoQualityAdjust;

    // Generate custom HDR Stadium Environment Map for realistic PBR IBL reflections
    this.envTexture = buildStadiumEnvironment(renderer);
    this.scene.environment = this.envTexture;

    this.initComposer(initialQuality === 'ultra' ? 4 : 2);
    this.setQuality(initialQuality);
  }

  private initComposer(samples = 2): void {
    this.renderTarget?.dispose();
    this.composer?.dispose();

    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    const w = Math.max(1, size.x);
    const h = Math.max(1, size.y);
    this.lastComposerSamples = samples;

    // MSAA HalfFloat render target prevents jagged edges AND enables HDR selective bloom
    this.renderTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples,
    });

    const composer = new EffectComposer(this.renderer, this.renderTarget);
    composer.addPass(new RenderPass(this.scene, this.camera));

    // Half-resolution HDR bloom: identical soft glow with 75% lower GPU fillrate
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5))),
      0.10,
      0.28,
      1.28
    );
    composer.addPass(bloom);
    this.bloomPass = bloom;

    // Subtle broadcast color grade + gentle lens vignette
    const grade = new ShaderPass(BroadcastGradeShader);
    composer.addPass(grade);
    this.gradePass = grade;

    // Final ACES Filmic tone-mapping & sRGB output conversion pass
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  public setQuality(quality: GraphicsQuality, resetScale = true): void {
    this.quality = quality;
    if (resetScale) {
      this.resolutionScale = 1.0;
    }
    this.applyQualityAndScale();
  }

  private applyQualityAndScale(): void {
    const quality = this.quality;
    const dpr = window.devicePixelRatio || 1;
    const desiredSamples = quality === 'ultra' ? 4 : 2;
    if ((quality === 'high' || quality === 'ultra') && this.lastComposerSamples !== desiredSamples) {
      this.initComposer(desiredSamples);
    }

    const isTouchDevice =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0);
    if (quality === 'low') {
      this.usePostProcessing = false;
      this.renderer.setPixelRatio(Math.min(dpr, 1.0) * this.resolutionScale);
      this.renderer.shadowMap.enabled = false;
      this.scene.environmentIntensity = 0.54;
    } else if (quality === 'medium') {
      this.usePostProcessing = false;
      this.renderer.setPixelRatio(Math.min(dpr, isTouchDevice ? 1.15 : 1.25) * this.resolutionScale);
      this.renderer.shadowMap.enabled = true;
      this.scene.environmentIntensity = 0.70;
    } else if (quality === 'high') {
      this.usePostProcessing = true;
      this.renderer.setPixelRatio(Math.min(dpr, 1.35) * this.resolutionScale);
      this.renderer.shadowMap.enabled = true;
      this.scene.environmentIntensity = 0.78;
      if (this.bloomPass) {
        this.bloomPass.strength = 0.05;
        this.bloomPass.radius = 0.24;
        this.bloomPass.threshold = 1.60;
      }
      if (this.gradePass) {
        this.gradePass.uniforms.uVignette.value = 0.085;
      }
    } else {
      // ULTRA: Native DPR up to 2.0, 4x MSAA HDR composer, crisp shadows & natural IBL
      this.usePostProcessing = true;
      this.renderer.setPixelRatio(Math.min(dpr, 2.0) * this.resolutionScale);
      this.renderer.shadowMap.enabled = true;
      this.scene.environmentIntensity = 0.80;
      if (this.bloomPass) {
        this.bloomPass.strength = 0.06;
        this.bloomPass.radius = 0.28;
        this.bloomPass.threshold = 1.55;
      }
      if (this.gradePass) {
        this.gradePass.uniforms.uVignette.value = 0.09;
      }
    }

    this.renderer.shadowMap.needsUpdate = true;
    const size = new THREE.Vector2();
    this.renderer.getSize(size);
    this.resize(size.x, size.y);
  }

  /**
   * Adaptive GPU guard: monitors sustained real frame times during live gameplay and scales
   * resolution / quality smoothly down on weaker hardware so frame pacing stays responsive.
   */
  public sampleFrameForAdaptive(frameMs: number, dtSec: number): void {
    if (!this.adaptiveEnabled) return;
    if (this.adaptCooldownSec > 0) {
      this.adaptCooldownSec = Math.max(0, this.adaptCooldownSec - dtSec);
      return;
    }
    this.adaptAccumMs += frameMs;
    this.adaptFrames += 1;
    if (this.adaptFrames < 30) return;

    const avgMs = this.adaptAccumMs / this.adaptFrames;
    this.adaptAccumMs = 0;
    this.adaptFrames = 0;

    if (avgMs > 20.5) {
      // If FPS is severely low (< 28 FPS) on High/Ultra HalfFloat post-processing, drop to Medium directly first!
      if (avgMs > 35.0 && (this.quality === 'high' || this.quality === 'ultra')) {
        this.quality = 'medium';
        this.resolutionScale = 1.0;
        this.applyQualityAndScale();
        this.adaptCooldownSec = 1.8;
        this.onAutoQualityAdjust?.('medium', this.resolutionScale);
        return;
      }
      // Sustained < 49 FPS: reduce resolution scale smoothly first to preserve shadows
      if (this.resolutionScale > 0.74) {
        this.resolutionScale = Math.max(0.72, Math.round((this.resolutionScale - 0.14) * 100) / 100);
        this.applyQualityAndScale();
        this.adaptCooldownSec = 1.8;
        this.onAutoQualityAdjust?.(this.quality, this.resolutionScale);
        return;
      }
      // Still struggling at 0.75x scale -> step down quality tier cleanly
      const order: GraphicsQuality[] = ['low', 'medium', 'high', 'ultra'];
      const idx = order.indexOf(this.quality);
      if (idx > 0) {
        const nextQ = order[idx - 1];
        this.quality = nextQ;
        this.resolutionScale = 1.0;
        this.applyQualityAndScale();
        this.adaptCooldownSec = 2.5;
        this.onAutoQualityAdjust?.(nextQ, this.resolutionScale);
      }
    } else if (avgMs < 13.5 && this.resolutionScale < 1.0) {
      // Plentiful GPU headroom: restore resolution scale gently
      this.resolutionScale = Math.min(1.0, Math.round((this.resolutionScale + 0.1) * 100) / 100);
      this.applyQualityAndScale();
      this.adaptCooldownSec = 6.0;
      this.onAutoQualityAdjust?.(this.quality, this.resolutionScale);
    }
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
    }
  }

  public render(): void {
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    if (this.usePostProcessing && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public dispose(): void {
    this.envTexture.dispose();
    this.renderTarget?.dispose();
    this.composer?.dispose();
  }
}
