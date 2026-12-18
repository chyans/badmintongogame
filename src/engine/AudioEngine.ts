import type { ShotType } from '@shared/types.ts';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbBus: ConvolverNode | null = null;
  private reverbWet: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambienceSrc: AudioBufferSourceNode | null = null;
  private ambienceGain: GainNode | null = null;
  private ambienceActive = false;
  public muted = false;
  public volume = 0.85;
  public reverbEnabled = true;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) {
        this.ctx = new AC();
        this.setupBuses(this.ctx);
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private setupBuses(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    master.connect(ctx.destination);
    this.masterGain = master;

    const dry = ctx.createGain();
    dry.gain.value = 1.0;
    dry.connect(master);
    this.dryBus = dry;

    // Synthesize a realistic 0.44s indoor sports hall acoustic impulse response
    const irLen = Math.floor(ctx.sampleRate * 0.44);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        const env = Math.pow(1 - t, 2.6);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env * 0.55;
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = this.muted || !this.reverbEnabled ? 0 : 0.24;
    conv.connect(wet);
    wet.connect(master);
    this.reverbBus = conv;
    this.reverbWet = wet;

    // Reusable 1.2s white noise buffer for string snaps, whooshes, dive slides & crowd
    const nLen = Math.floor(ctx.sampleRate * 1.2);
    const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
    const nData = nBuf.getChannelData(0);
    for (let i = 0; i < nLen; i++) {
      nData[i] = Math.random() * 2 - 1;
    }
    this.noiseBuf = nBuf;
  }

  private route(node: AudioNode, sendReverb = true, panX = 0): void {
    let output: AudioNode = node;
    if (this.ctx && Math.abs(panX) > 0.03 && typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.68, Math.min(0.68, panX));
      node.connect(panner);
      output = panner;
    }
    if (this.dryBus) output.connect(this.dryBus);
    if (sendReverb && this.reverbBus) output.connect(this.reverbBus);
  }

  public unlock(): void {
    this.ensureContext();
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
    if (this.reverbWet && this.ctx) {
      this.reverbWet.gain.setTargetAtTime(
        m || !this.reverbEnabled ? 0 : 0.24,
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.ambienceGain && this.ctx) {
      this.ambienceGain.gain.setTargetAtTime(
        m || !this.ambienceActive ? 0.0001 : 0.016,
        this.ctx.currentTime,
        0.15
      );
    }
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public setReverbEnabled(enabled: boolean): void {
    this.reverbEnabled = enabled;
    if (this.reverbWet && this.ctx) {
      this.reverbWet.gain.setTargetAtTime(
        this.muted || !enabled ? 0 : 0.24,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public playHit(speedKmh: number, shotType?: ShotType | null, courtX = 0): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const pan = Math.max(-0.65, Math.min(0.65, courtX / 3.2));

    const isSmash = shotType === 'smash';
    const isSoft = shotType === 'net' || shotType === 'drop' || shotType === 'serve_low';
    const power = Math.min(1, Math.max(0.18, speedKmh / 210));
    const jitter = 0.96 + Math.random() * 0.08;

    // 1. Cork body thump + high-tension string punch
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = isSoft ? 'triangle' : 'sine';
    const startFreq = (isSmash ? 680 : isSoft ? 410 : 520 + power * 130) * jitter;
    const endFreq = isSmash ? 82 : isSoft ? 168 : 112;
    bodyOsc.frequency.setValueAtTime(startFreq, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(endFreq, now + (isSmash ? 0.09 : 0.062));

    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(
      isSmash ? 0.45 : isSoft ? 0.16 : 0.25 + power * 0.16,
      now + 0.003
    );
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + (isSmash ? 0.125 : 0.078));
    bodyOsc.connect(bodyGain);
    this.route(bodyGain, true, pan);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.135);

    // 2. High-tension 28lb graphite string resonance ("PING!")
    if (!isSoft) {
      const pingOsc = ctx.createOscillator();
      const pingGain = ctx.createGain();
      pingOsc.type = 'triangle';
      const pFreq = (isSmash ? 2680 : 2160) * jitter;
      pingOsc.frequency.setValueAtTime(pFreq, now);
      pingOsc.frequency.exponentialRampToValueAtTime(pFreq * 0.78, now + 0.058);
      pingGain.gain.setValueAtTime(0.001, now);
      pingGain.gain.linearRampToValueAtTime(isSmash ? 0.165 : 0.08 * power, now + 0.002);
      pingGain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
      pingOsc.connect(pingGain);
      this.route(pingGain, true, pan);
      pingOsc.start(now);
      pingOsc.stop(now + 0.068);
    }

    // 3. String-snap feather air transient
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isSmash ? 3450 : isSoft ? 1480 : 2400 + power * 1150;
    filter.Q.value = isSoft ? 1.2 : 1.9;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(isSmash ? 0.48 : isSoft ? 0.11 : 0.22 + power * 0.2, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + (isSmash ? 0.072 : 0.046));

    noise.connect(filter);
    filter.connect(nGain);
    this.route(nGain, true, pan);
    noise.start(now, Math.random() * 0.4, 0.09);

    if (isSmash) {
      this.playSwingWhoosh(1.0);
    }
  }

  /**
   * Subtle crystalline lock-in cue played once when a held shot reaches OPTIMAL power (35%).
   */
  public playOptimalChargeCue(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1174.66, now + 0.036);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(gain);
    this.route(gain, false);
    osc.start(now);
    osc.stop(now + 0.072);
  }

  public playSwingWhoosh(intensity = 0.7): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1450 * intensity, now + 0.07);
    filter.frequency.exponentialRampToValueAtTime(320, now + 0.16);
    filter.Q.value = 2.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    src.connect(filter);
    filter.connect(gain);
    this.route(gain, false);
    src.start(now, Math.random() * 0.5, 0.18);
  }

  public playDiveSlide(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(380, now + 0.28);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.30);

    src.connect(filter);
    filter.connect(gain);
    this.route(gain, true);
    src.start(now, Math.random() * 0.3, 0.32);
  }

  public playJumpThud(isLanding = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isLanding ? 125 : 155, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isLanding ? 0.16 : 0.1, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
    osc.connect(gain);
    this.route(gain, true);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playNetClip(isFault = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isFault ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isFault ? 180 : 340, now);
    osc.frequency.exponentialRampToValueAtTime(isFault ? 58 : 115, now + 0.13);
    gain.gain.setValueAtTime(isFault ? 0.14 : 0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    this.route(gain, true);
    osc.start(now);
    osc.stop(now + 0.15);

    // Subtle nylon tape buzz / cord tension flutter
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isFault ? 920 : 1450;
      bp.Q.value = 3.6;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.07, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      src.connect(bp);
      bp.connect(nGain);
      this.route(nGain, true);
      src.start(now, 0.1, 0.11);
    }
  }

  public playShoeSqueak(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const f0 = 1950 + Math.random() * 520;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * (1.1 + Math.random() * 0.12), now + 0.05);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.028, now + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
    osc.connect(gain);
    this.route(gain, true);
    osc.start(now);
    osc.stop(now + 0.068);
  }

  public playCrowdGasp(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(520, now);
    filter.frequency.exponentialRampToValueAtTime(860, now + 0.22);
    filter.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.09);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(filter);
    filter.connect(gain);
    this.route(gain, true);
    src.start(now, 0, 0.45);
  }

  public playCrowdApplause(big = false): void {
    this.playCrowdReaction(big ? 'roar' : 'soft');
  }

  /**
   * Multi-intensity broadcast stadium crowd reactions:
   * - 'soft': Polite rally applause
   * - 'excited': Rising cheer on long rallies, huge smashes & diving saves
   * - 'roar': Standing ovation roar on match points, game wins & championships
   */
  public playCrowdReaction(level: 'soft' | 'excited' | 'roar'): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const dur = level === 'roar' ? 1.85 : level === 'excited' ? 1.05 : 0.65;
    const peak = level === 'roar' ? 0.16 : level === 'excited' ? 0.115 : 0.07;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(level === 'roar' ? 880 : 1120, now);
    if (level !== 'soft') {
      filter.frequency.exponentialRampToValueAtTime(level === 'roar' ? 1480 : 1340, now + 0.35);
    }
    filter.Q.value = level === 'roar' ? 0.68 : 0.88;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + (level === 'roar' ? 0.16 : 0.09));
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    this.route(gain, true);
    src.start(now);
    src.stop(now + dur + 0.05);
  }

  /**
   * Subtle continuous indoor tournament hall crowd murmur while a match is live.
   */
  public setMatchAmbience(active: boolean): void {
    this.ambienceActive = active;
    if (!active) {
      if (this.ambienceGain && this.ctx) {
        this.ambienceGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.25);
      }
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuf) return;
    if (!this.ambienceSrc) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.value = 420;
      lp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.value = 0.0001;
      src.connect(lp);
      lp.connect(g);
      this.route(g, true);
      src.start();
      this.ambienceSrc = src;
      this.ambienceGain = g;
    }
    if (this.ambienceGain) {
      this.ambienceGain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.016, ctx.currentTime, 0.4);
    }
  }

  /**
   * Triumphant broadcast championship victory chord fanfare.
   */
  public playVictoryFanfare(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sawtooth';
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.value = 2200;
      const t0 = now + i * 0.085;
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.085, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.95);
      osc.connect(filt);
      filt.connect(gain);
      this.route(gain, true);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    });
    this.playCrowdReaction('roar');
  }

  public playPointChime(won: boolean, bigWin = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = bigWin
      ? [523.25, 659.25, 783.99, 1046.5]
      : won
      ? [523.25, 659.25]
      : [392.0, 311.13];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.085;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.08, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      this.route(gain, true);
      osc.start(t);
      osc.stop(t + 0.26);
    });

    if (won || bigWin) {
      this.playCrowdApplause(bigWin);
    }
  }
}
