import type { EasterEggId, WeaponId } from '../game/types.ts';

/**
 * Procedural Web Audio synthesizer following audio-design bus architecture:
 * Master <- [SFX, UI, Ambience] with squared slider-to-gain mapping and pitch variation.
 */
export class SfxSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private outputTimeBuf = new Float32Array(1024);
  private outputFreqBuf = new Float32Array(512);
  private outputMagBuf = new Float32Array(512);
  private noiseBuffer: AudioBuffer | null = null;
  public activeDemoUntilMs = 0;

  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;

  public masterVolume = 0.8;
  public sfxVolume = 0.85;
  public ambienceVolume = 0.45;
  public muted = false;

  public ensureUnlocked(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      // Master limiter / compressor to protect ears during loud multi-explosions
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 8;
      comp.attack.value = 0.004;
      comp.release.value = 0.15;

      this.masterGain = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.uiBus = this.ctx.createGain();
      this.ambienceBus = this.ctx.createGain();

      this.outputAnalyser = this.ctx.createAnalyser();
      this.outputAnalyser.fftSize = 1024;
      this.outputAnalyser.smoothingTimeConstant = 0.3;
      this.outputTimeBuf = new Float32Array(this.outputAnalyser.fftSize);
      this.outputFreqBuf = new Float32Array(this.outputAnalyser.frequencyBinCount);
      this.outputMagBuf = new Float32Array(this.outputAnalyser.frequencyBinCount);

      // Set gains synchronously on creation so the very first click never gets attenuated!
      const m = this.muted ? 0 : this.masterVolume * this.masterVolume;
      const s = this.sfxVolume * this.sfxVolume;
      const a = this.ambienceVolume * this.ambienceVolume;
      this.masterGain.gain.value = m;
      this.sfxBus.gain.value = s;
      this.uiBus.gain.value = Math.min(1, s * 0.9);
      this.ambienceBus.gain.value = a;

      this.sfxBus.connect(comp);
      this.uiBus.connect(comp);
      this.ambienceBus.connect(comp);
      comp.connect(this.masterGain);
      this.masterGain.connect(this.outputAnalyser);
      this.outputAnalyser.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public async ensureRunning(): Promise<AudioContext | null> {
    const ctx = this.ensureUnlocked();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return ctx;
      }
    }
    return ctx;
  }

  public isDemoPlaying(): boolean {
    return performance.now() < this.activeDemoUntilMs;
  }

  public sampleOutputSignal(): { time: Float32Array; mag: Float32Array; rms: number } | null {
    if (!this.outputAnalyser) return null;
    this.outputAnalyser.getFloatTimeDomainData(this.outputTimeBuf);
    this.outputAnalyser.getFloatFrequencyData(this.outputFreqBuf);
    let sumSq = 0;
    for (let i = 0; i < this.outputTimeBuf.length; i++) {
      const s = this.outputTimeBuf[i];
      sumSq += s * s;
    }
    for (let i = 0; i < this.outputFreqBuf.length; i++) {
      const db = this.outputFreqBuf[i];
      this.outputMagBuf[i] = Number.isFinite(db) && db > -120 ? Math.pow(10, db / 20) : 1e-6;
    }
    return {
      time: this.outputTimeBuf,
      mag: this.outputMagBuf,
      rms: Math.sqrt(sumSq / Math.max(1, this.outputTimeBuf.length)),
    };
  }

  public applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.sfxBus || !this.uiBus || !this.ambienceBus) return;
    const now = this.ctx.currentTime;
    const m = this.muted ? 0 : this.masterVolume * this.masterVolume;
    const s = this.sfxVolume * this.sfxVolume;
    const a = this.ambienceVolume * this.ambienceVolume;
    this.masterGain.gain.setTargetAtTime(m, now, 0.02);
    this.sfxBus.gain.setTargetAtTime(s, now, 0.02);
    this.uiBus.gain.setTargetAtTime(Math.min(1, s * 0.9), now, 0.02);
    this.ambienceBus.gain.setTargetAtTime(a, now, 0.04);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolumes();
  }

  public updateEngineHum(speedRatio: number, active: boolean): void {
    if (!this.ctx || !this.ambienceBus) return;
    if (!active) {
      if (this.engineGain) {
        this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      }
      return;
    }
    if (!this.engineOsc) {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = 46;
      filter.type = 'lowpass';
      filter.frequency.value = 140;
      gain.gain.value = 0;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ambienceBus);
      osc.start();
      this.engineOsc = osc;
      this.engineGain = gain;
    }
    const now = this.ctx.currentTime;
    const freq = 44 + Math.min(1, Math.abs(speedRatio)) * 34;
    const amp = 0.07 + Math.min(1, Math.abs(speedRatio)) * 0.09;
    this.engineOsc.frequency.setTargetAtTime(freq, now, 0.06);
    this.engineGain?.gain.setTargetAtTime(amp, now, 0.06);
  }

  public playWeaponFire(weapon: WeaponId, loudness01: number): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;
    const power = 0.65 + loudness01 * 0.55;
    const jitter = 0.94 + Math.random() * 0.12;

    if (weapon === 'mg') {
      // Crisp 3-round metallic burst
      for (let i = 0; i < 3; i++) {
        const t = now + i * 0.042;
        this.burstNoise(ctx, this.sfxBus, t, 0.036, 1600 * jitter, 'bandpass', 0.28 * power);
        this.tone(ctx, this.sfxBus, t, 0.045, 220 * jitter, 75, 'square', 0.18 * power);
      }
    } else if (weapon === 'flame') {
      // Roaring pressurized fire jet
      this.burstNoise(
        ctx,
        this.sfxBus,
        now,
        0.24,
        520 + loudness01 * 480,
        'bandpass',
        0.34 * power,
      );
      this.burstNoise(ctx, this.sfxBus, now, 0.22, 1800, 'highpass', 0.12 * power);
    } else if (weapon === 'he') {
      // Heavy cannon thump + explosive boom
      this.tone(ctx, this.sfxBus, now, 0.34, 155 * jitter, 34, 'sine', 0.58 * power);
      this.tone(ctx, this.sfxBus, now, 0.18, 95 * jitter, 40, 'triangle', 0.36 * power);
      this.burstNoise(ctx, this.sfxBus, now, 0.42, 420, 'lowpass', 0.48 * power);
    } else if (weapon === 'ap') {
      // Hyper-velocity whistle-crack ("xiu-doom")
      this.tone(ctx, this.sfxBus, now, 0.18, 1650 * jitter, 140, 'sawtooth', 0.26 * power);
      this.tone(ctx, this.sfxBus, now + 0.04, 0.32, 220 * jitter, 42, 'sine', 0.55 * power);
      this.burstNoise(ctx, this.sfxBus, now, 0.2, 2400, 'bandpass', 0.38 * power);
    }
  }

  public playExplosion(intensity: number, kind: string): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;
    const p = Math.min(1.3, 0.45 + intensity * 0.55);
    const dur = kind === 'katon' || kind === 'excalibur' ? 0.85 : 0.5;
    this.tone(ctx, this.sfxBus, now, dur * 0.7, 110, 26, 'sine', 0.5 * p);
    this.burstNoise(ctx, this.sfxBus, now, dur, 360 + intensity * 240, 'lowpass', 0.45 * p);
  }

  public playHitFeedback(effectiveness: 'counter' | 'strong' | 'normal' | 'resisted' | 'immune'): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;
    if (effectiveness === 'immune') {
      // Hollow nullified deflection clink
      this.tone(ctx, this.sfxBus, now, 0.12, 1450, 920, 'sine', 0.18);
    } else if (effectiveness === 'resisted') {
      // Metallic half-damage deflection ping
      this.tone(ctx, this.sfxBus, now, 0.12, 1950 + Math.random() * 350, 1280, 'triangle', 0.16);
    } else if (effectiveness === 'counter') {
      // Punchy critical armor-break chime + crunch
      this.tone(ctx, this.sfxBus, now, 0.09, 680, 1020, 'triangle', 0.2);
      this.tone(ctx, this.sfxBus, now + 0.04, 0.12, 1020, 1360, 'sine', 0.16);
    }
  }

  public playEasterEgg(id: EasterEggId): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    if (id === 'katon') {
      // Rapid ninja hand-seal wooden clacks + huge fiery eruption
      const notes = [523, 659, 784, 1046];
      notes.forEach((f, idx) => {
        this.tone(ctx, this.sfxBus!, now + idx * 0.05, 0.08, f, f * 0.9, 'triangle', 0.22);
      });
      this.burstNoise(ctx, this.sfxBus, now + 0.16, 0.95, 650, 'bandpass', 0.55);
      this.tone(ctx, this.sfxBus, now + 0.18, 0.7, 160, 38, 'sawtooth', 0.4);
    } else if (id === 'kamehameha') {
      // Rising plasma charge -> piercing beam blast
      this.tone(ctx, this.sfxBus, now, 0.25, 220, 1180, 'sine', 0.3);
      this.tone(ctx, this.sfxBus, now + 0.22, 0.85, 880, 310, 'sawtooth', 0.36);
      this.burstNoise(ctx, this.sfxBus, now + 0.22, 0.85, 1900, 'bandpass', 0.42);
    } else if (id === 'excalibur') {
      // Radiant golden triad chord + sweeping holy wave
      [523.25, 659.25, 783.99, 1046.5].forEach((freq) => {
        this.tone(ctx, this.sfxBus!, now, 0.95, freq, freq * 1.02, 'triangle', 0.18);
      });
      this.burstNoise(ctx, this.sfxBus, now + 0.08, 0.75, 2200, 'highpass', 0.26);
    } else if (id === 'waaagh') {
      // War horn overdrive
      this.tone(ctx, this.sfxBus, now, 0.65, 146.8, 220, 'sawtooth', 0.35);
      this.tone(ctx, this.sfxBus, now + 0.05, 0.65, 220, 293.6, 'sawtooth', 0.28);
    }
  }

  public playUiClick(): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.uiBus) return;
    this.tone(ctx, this.uiBus, ctx.currentTime, 0.05, 580, 760, 'sine', 0.14);
  }

  public playPickup(): void {
    const ctx = this.ensureUnlocked();
    if (!ctx || !this.uiBus) return;
    const now = ctx.currentTime;
    this.tone(ctx, this.uiBus, now, 0.09, 520, 780, 'sine', 0.2);
    this.tone(ctx, this.uiBus, now + 0.08, 0.13, 780, 1040, 'sine', 0.22);
  }

  /**
   * Plays a loud, unmistakable acoustic reference cue inside the Sound Lab so players
   * clearly hear (and see on the scope) the ideal rhythm / timbre to imitate for each weapon.
   */
  public async playReferenceCue(weapon: WeaponId): Promise<{ ok: boolean; durationMs: number; unmuted: boolean }> {
    const ctx = await this.ensureRunning();
    if (!ctx || !this.sfxBus) {
      return { ok: false, durationMs: 0, unmuted: false };
    }

    let unmuted = false;
    if (this.muted) {
      this.setMuted(false);
      unmuted = true;
    }
    if (this.masterVolume < 0.25) {
      this.masterVolume = 0.75;
      this.applyVolumes();
    }
    if (this.masterGain) {
      this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
      this.masterGain.gain.setValueAtTime(this.masterVolume * this.masterVolume, ctx.currentTime);
    }

    const now = ctx.currentTime + 0.02;
    let durationSec = 0.95;

    if (weapon === 'mg') {
      // 6 crisp, rhythmic staccato "da-da-da-da-da-da" vocal-like pulses
      durationSec = 0.95;
      for (let i = 0; i < 6; i++) {
        const t = now + i * 0.135;
        this.tone(ctx, this.sfxBus, t, 0.085, 420, 175, 'sawtooth', 0.65);
        this.tone(ctx, this.sfxBus, t, 0.07, 210, 110, 'triangle', 0.5);
        this.burstNoise(ctx, this.sfxBus, t, 0.045, 1900, 'bandpass', 0.55);
      }
    } else if (weapon === 'flame') {
      // Sustained rushing turbulent breath/flame "呼————嘶————" (full sustain across 75% of duration!)
      durationSec = 1.05;
      this.burstNoise(ctx, this.sfxBus, now, 1.0, 950, 'bandpass', 0.95, 0.72);
      this.burstNoise(ctx, this.sfxBus, now + 0.03, 0.95, 2400, 'bandpass', 0.75, 0.72);
      this.burstNoise(ctx, this.sfxBus, now, 0.9, 3200, 'highpass', 0.35, 0.7);
      this.tone(ctx, this.sfxBus, now, 0.95, 130, 95, 'triangle', 0.28);
    } else if (weapon === 'he') {
      // Heavy booming "BOOM! 轰——!" explosion impulse
      durationSec = 0.9;
      this.burstNoise(ctx, this.sfxBus, now, 0.07, 1100, 'bandpass', 0.65);
      this.tone(ctx, this.sfxBus, now, 0.62, 230, 44, 'sine', 0.95);
      this.tone(ctx, this.sfxBus, now, 0.45, 145, 38, 'triangle', 0.65);
      this.burstNoise(ctx, this.sfxBus, now + 0.03, 0.75, 480, 'lowpass', 0.78);
    } else if (weapon === 'ap') {
      // Crisp high-pitched piercing "哔————! / Biu——!" laser-whistle (completely distinct from low BOOM!)
      durationSec = 0.85;
      this.tone(ctx, this.sfxBus, now, 0.72, 1680, 1420, 'sine', 0.78);
      this.tone(ctx, this.sfxBus, now, 0.72, 840, 710, 'triangle', 0.34);
      this.tone(ctx, this.sfxBus, now, 0.25, 2520, 2100, 'sine', 0.22);
    }

    this.activeDemoUntilMs = performance.now() + durationSec * 1000;
    return { ok: ctx.state === 'running', durationMs: Math.round(durationSec * 1000), unmuted };
  }

  private tone(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    duration: number,
    startFreq: number,
    endFreq: number,
    type: OscillatorType,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.015, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(g);
    g.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private burstNoise(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    duration: number,
    filterFreq: number,
    filterType: BiquadFilterType,
    peakGain: number,
    sustainFraction = 0,
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, startTime);
    filter.Q.value = filterType === 'bandpass' ? 1.1 : 0.7;

    const g = ctx.createGain();
    const attackEnd = startTime + Math.min(0.03, duration * 0.15);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(peakGain, attackEnd);
    if (sustainFraction > 0) {
      const holdUntil = startTime + duration * Math.min(0.85, sustainFraction);
      g.gain.setValueAtTime(peakGain, Math.max(attackEnd, holdUntil));
    }
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 1.5;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }
}
