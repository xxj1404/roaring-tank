import type { WeaponId } from '../game/types.ts';

export interface AcousticFeatures {
  rms: number;
  dbfs: number;
  loudness01: number; // 0..1 above noise gate
  zcr: number; // 0..1 zero crossing rate
  spectralCentroidHz: number;
  spectralFlatness: number; // 0..1 (higher = more noise-like / breathy)
  spectralPeakiness: number; // maxBinPower / avgBinPower (higher = narrow tonal/whistle)
  lowBandRatio: number; // energy 95..600 Hz
  midBandRatio: number; // energy 600..2200 Hz
  highBandRatio: number; // energy 2200..7500 Hz
  tonality: number; // 0..1 harmonic periodicity (95..2400 Hz: voice + whistle!)
  onsetRateHz: number; // detected syllable pulses per second in rolling window
  pitchDropRatio: number; // 0..1 drop from recent peak centroid to current
  recentPeakCentroidHz: number;
  isAboveGate: boolean;
  noiseFloorWarning: boolean;
}

export interface ClassificationResult {
  features: AcousticFeatures;
  scores: Record<WeaponId, number>; // 0..1 confidence per weapon
  winner: WeaponId | null;
  confidence: number;
  shouldFire: boolean;
  sustainedRoarTriggered: boolean;
  reason: string;
}

export interface ClassifierConfig {
  noiseGateDbfs: number; // e.g. -28 dBFS (calibrated +9 dB above room ambient)
  maxLoudDbfs: number; // e.g. -4 dBFS
  micGain: number; // 0.4..2.5
  sampleRate: number;
}

interface HistoryFrame {
  timeSec: number;
  rms: number;
  dbfs: number;
  loudness01: number;
  centroidHz: number;
  flatness: number;
  zcr: number;
  lowBandRatio: number;
  highBandRatio: number;
}

export const DEFAULT_CLASSIFIER_CONFIG: ClassifierConfig = {
  noiseGateDbfs: -28,
  maxLoudDbfs: -4,
  micGain: 1.0,
  sampleRate: 48000,
};

/**
 * Orthogonal 4-corner real-time DSP classifier:
 *  - MG (哒哒哒): rapid staccato syllable pulses (2+ attacks with valleys)
 *  - Flame (呼——/嘶——): sustained UNVOICED turbulent breath (high flatness, low tonality; stops instantly on release!)
 *  - HE (BOOM/轰): LOW-FREQUENCY voiced burst (lowBand >= 54%, centroid <= 880 Hz)
 *  - AP (哔——/咻——/Biu!/口哨): HIGH-PITCHED TONAL voice or whistle (lowBand <= 44%, centroid >= 900 Hz, tonal/peaky)
 *    Completely disjoint from BOOM so AP and HE never confuse!
 */
export class AcousticClassifier {
  public config: ClassifierConfig;
  private history: HistoryFrame[] = [];
  private onsetTimestamps: number[] = [];
  private prevRms = 0;
  private valleyRms = 0;
  private lastOnsetTime = -10;
  private gateOpen = false;
  private gateOnTime = 0;
  private flameStreakStart = -1;
  private apToneStreakStart = -1;
  private lastBoomTriggerTime = -10;
  private lastApTriggerTime = -10;
  private lastMgTriggerTime = -10;
  private highLoudStartTime = -1;
  private roarConsumed = false;
  private apArmedTime = -10;
  private apPeakCentroid = 0;
  private apHighFrames = 0;
  private smoothedScores: Record<WeaponId, number> = { mg: 0, flame: 0, he: 0, ap: 0 };
  private continuousAboveSeconds = 0;
  private lastAnalyzeTime = -1;

  public transientGateOffsetDb = 0;

  constructor(config?: Partial<ClassifierConfig>) {
    this.config = { ...DEFAULT_CLASSIFIER_CONFIG, ...config };
  }

  public reset(): void {
    this.history = [];
    this.onsetTimestamps = [];
    this.prevRms = 0;
    this.valleyRms = 0;
    this.lastOnsetTime = -10;
    this.gateOpen = false;
    this.gateOnTime = 0;
    this.flameStreakStart = -1;
    this.apToneStreakStart = -1;
    this.lastBoomTriggerTime = -10;
    this.lastApTriggerTime = -10;
    this.lastMgTriggerTime = -10;
    this.highLoudStartTime = -1;
    this.roarConsumed = false;
    this.apArmedTime = -10;
    this.apPeakCentroid = 0;
    this.apHighFrames = 0;
    this.smoothedScores = { mg: 0, flame: 0, he: 0, ap: 0 };
    this.continuousAboveSeconds = 0;
    this.lastAnalyzeTime = -1;
    this.transientGateOffsetDb = 0;
  }

  public analyze(
    timeDomain: Float32Array,
    magSpectrum: Float32Array,
    timeSec: number,
  ): ClassificationResult {
    const dt =
      this.lastAnalyzeTime >= 0 ? Math.max(0, Math.min(0.2, timeSec - this.lastAnalyzeTime)) : 0.016;
    this.lastAnalyzeTime = timeSec;

    const n = timeDomain.length;
    const gain = this.config.micGain;

    // 1. Remove DC offset + lightweight high-pass (~110 Hz) to strip fan rumble & AC mains hum
    let mean = 0;
    for (let i = 0; i < n; i++) mean += timeDomain[i];
    mean /= Math.max(1, n);

    const hpAlpha = 0.985;
    let hpPrevIn = 0;
    let hpPrevOut = 0;
    let sumSq = 0;
    let zeroCrossings = 0;
    let prevFiltered = 0;

    // Keep 1024 filtered samples so autocorrelation down to 95Hz (lag ~505) has >500 samples
    const filtered = new Float32Array(Math.min(n, 1024));

    for (let i = 0; i < n; i++) {
      const x = (timeDomain[i] - mean) * gain;
      const y = hpAlpha * (hpPrevOut + x - hpPrevIn);
      hpPrevIn = x;
      hpPrevOut = y;

      const s = Math.max(-1, Math.min(1, y));
      if (i < filtered.length) filtered[i] = s;
      sumSq += s * s;
      if (i > 0 && ((s >= 0 && prevFiltered < 0) || (s < 0 && prevFiltered >= 0))) {
        zeroCrossings++;
      }
      prevFiltered = s;
    }

    const rms = Math.sqrt(sumSq / Math.max(1, n));
    const dbfs = rms > 1e-6 ? 20 * Math.log10(rms) : -100;
    const zcr = zeroCrossings / Math.max(1, n - 1);

    // Schmitt-trigger hysteresis noise gate (4.5 dB hysteresis prevents boundary chatter)
    const effectiveOpenDb = this.config.noiseGateDbfs + this.transientGateOffsetDb;
    const effectiveCloseDb = effectiveOpenDb - 4.5;
    const wasGateOpen = this.gateOpen;

    if (!this.gateOpen && dbfs >= effectiveOpenDb) {
      this.gateOpen = true;
      this.gateOnTime = timeSec;
    } else if (this.gateOpen && dbfs < effectiveCloseDb) {
      this.gateOpen = false;
    }

    const isAboveGate = this.gateOpen;
    const gateSpan = Math.max(8, this.config.maxLoudDbfs - effectiveOpenDb);
    const loudness01 = isAboveGate
      ? Math.max(0.05, Math.min(1, (dbfs - effectiveCloseDb) / (gateSpan + 4.5)))
      : 0;

    if (isAboveGate && loudness01 < 0.42) {
      this.continuousAboveSeconds += dt;
    } else if (!isAboveGate) {
      this.continuousAboveSeconds = Math.max(0, this.continuousAboveSeconds - dt * 2);
    }
    const noiseFloorWarning = this.continuousAboveSeconds >= 3.2;

    // 2. Spectral features in vocal band (95 Hz .. 7500 Hz)
    const binCount = magSpectrum.length;
    const nyquist = this.config.sampleRate / 2;
    const binHz = nyquist / Math.max(1, binCount);

    let totalPower = 0;
    let weightedFreq = 0;
    let lowPower = 0;
    let midPower = 0;
    let highPower = 0;
    let maxBinPower = 0;
    let logMagSum = 0;
    let linMagSum = 0;
    let activeBins = 0;

    for (let i = 1; i < binCount; i++) {
      const freq = i * binHz;
      if (freq < 95) continue;
      if (freq > 7500) break;
      const mag = Math.max(1e-7, magSpectrum[i]);
      const power = mag * mag;
      totalPower += power;
      weightedFreq += freq * power;
      if (power > maxBinPower) maxBinPower = power;
      if (freq < 600) lowPower += power;
      else if (freq < 2200) midPower += power;
      else highPower += power;

      logMagSum += Math.log(mag);
      linMagSum += mag;
      activeBins++;
    }

    const spectralCentroidHz = totalPower > 1e-12 ? weightedFreq / totalPower : 0;
    const lowBandRatio = totalPower > 1e-12 ? lowPower / totalPower : 0;
    const midBandRatio = totalPower > 1e-12 ? midPower / totalPower : 0;
    const highBandRatio = totalPower > 1e-12 ? highPower / totalPower : 0;
    const upperBandRatio = midBandRatio + highBandRatio;
    const avgBinPower = activeBins > 0 ? totalPower / activeBins : 1e-12;
    const spectralPeakiness = avgBinPower > 1e-12 ? maxBinPower / avgBinPower : 0;

    const geoMean = activeBins > 0 ? Math.exp(logMagSum / activeBins) : 0;
    const arithMean = activeBins > 0 ? linMagSum / activeBins : 1e-7;
    const spectralFlatness = Math.max(0, Math.min(1, geoMean / Math.max(1e-7, arithMean)));

    // 3. Exact normalized autocorrelation tonality across 95..2400 Hz (catches both voice & whistle!)
    const tonality = isAboveGate ? this.estimateTonality(filtered) : 0;

    // 4. Rolling history & strict syllable onset detection ("哒哒哒")
    this.history.push({
      timeSec,
      rms,
      dbfs,
      loudness01,
      centroidHz: spectralCentroidHz,
      flatness: spectralFlatness,
      zcr,
      lowBandRatio,
      highBandRatio,
    });
    while (this.history.length > 0 && timeSec - this.history[0].timeSec > 0.72) {
      this.history.shift();
    }

    if (!isAboveGate) {
      this.valleyRms = rms;
    } else if (rms < this.valleyRms) {
      this.valleyRms = rms;
    } else {
      this.valleyRms = this.valleyRms * 0.96 + rms * 0.04;
    }

    const minPulseRms = Math.pow(10, effectiveOpenDb / 20);
    const risingJump =
      isAboveGate &&
      rms >= minPulseRms &&
      rms > this.prevRms * 1.22 &&
      rms > Math.max(minPulseRms * 0.9, this.valleyRms * 1.65) &&
      timeSec - this.lastOnsetTime >= 0.085;

    if (risingJump) {
      this.onsetTimestamps.push(timeSec);
      this.lastOnsetTime = timeSec;
      this.valleyRms = rms * 0.9;
    }
    while (this.onsetTimestamps.length > 0 && timeSec - this.onsetTimestamps[0] > 0.65) {
      this.onsetTimestamps.shift();
    }
    const onsetRateHz = this.onsetTimestamps.length / 0.65;

    // 5. Legacy high-to-low pitch glide tracker (still works as bonus if player says "Xiu-Doom")
    if (isAboveGate && spectralCentroidHz >= 1350 && spectralFlatness < 0.36 && loudness01 >= 0.14) {
      this.apHighFrames++;
      if (spectralCentroidHz > this.apPeakCentroid || timeSec - this.apArmedTime > 0.65) {
        this.apPeakCentroid = spectralCentroidHz;
      }
      this.apArmedTime = timeSec;
    } else if (!isAboveGate || timeSec - this.apArmedTime > 0.65) {
      this.apHighFrames = 0;
    }

    let recentPeakCentroidHz = spectralCentroidHz;
    for (const h of this.history) {
      if (timeSec - h.timeSec >= 0.07 && timeSec - h.timeSec <= 0.62 && h.loudness01 >= 0.12) {
        if (h.centroidHz > recentPeakCentroidHz) {
          recentPeakCentroidHz = h.centroidHz;
        }
      }
    }
    const armedPeak =
      this.apHighFrames >= 2 && timeSec - this.apArmedTime <= 0.62
        ? this.apPeakCentroid
        : recentPeakCentroidHz;
    const pitchDropRatio =
      armedPeak > 1200 ? Math.max(0, (armedPeak - spectralCentroidHz) / armedPeak) : 0;

    // 6. Sustained peak roar tracking (WAAAGH overdrive)
    if (!isAboveGate) {
      this.highLoudStartTime = -1;
      this.roarConsumed = false;
      this.flameStreakStart = -1;
      this.apToneStreakStart = -1;
    }

    let sustainedRoarTriggered = false;
    if (isAboveGate && loudness01 >= 0.84) {
      if (this.highLoudStartTime < 0) {
        this.highLoudStartTime = timeSec;
      } else if (!this.roarConsumed && timeSec - this.highLoudStartTime >= 1.15) {
        sustainedRoarTriggered = true;
        this.roarConsumed = true;
      }
    } else if (loudness01 < 0.68) {
      this.highLoudStartTime = -1;
    }

    const activeDuration = isAboveGate ? timeSec - this.gateOnTime : 0;

    const features: AcousticFeatures = {
      rms,
      dbfs,
      loudness01,
      zcr,
      spectralCentroidHz,
      spectralFlatness,
      spectralPeakiness,
      lowBandRatio,
      midBandRatio,
      highBandRatio,
      tonality,
      onsetRateHz,
      pitchDropRatio,
      recentPeakCentroidHz: armedPeak,
      isAboveGate,
      noiseFloorWarning,
    };

    if (!isAboveGate) {
      // Stop Flame & AP instantly on silence so flame NEVER lingers after stopping!
      this.smoothedScores.flame = 0;
      this.smoothedScores.ap *= 0.4;
      this.smoothedScores.mg *= 0.55;
      this.smoothedScores.he *= 0.55;
      this.prevRms = rms;
      return {
        features,
        scores: { ...this.smoothedScores },
        winner: null,
        confidence: 0,
        shouldFire: false,
        sustainedRoarTriggered: false,
        reason: '静音 / 低于触发门限',
      };
    }

    // --- Raw per-frame weapon acoustic scores (strictly orthogonal!) ---
    const rawScores: Record<WeaponId, number> = { mg: 0, flame: 0, he: 0, ap: 0 };

    // A) Flamethrower ("呼—— / 嘶——"):
    // Must be UNVOICED broadband airflow (low tonality, flat spectrum, low peakiness, >=140ms)
    const isBreathyNoise =
      dbfs >= effectiveOpenDb &&
      tonality < 0.38 &&
      spectralPeakiness < 10 &&
      (spectralFlatness >= 0.25 || (zcr >= 0.15 && highBandRatio >= 0.24));

    if (isBreathyNoise) {
      if (this.flameStreakStart < 0) this.flameStreakStart = timeSec;
    } else {
      this.flameStreakStart = -1;
      this.smoothedScores.flame = 0; // instant shutoff when breath stops!
    }
    const flameStreakDur = this.flameStreakStart >= 0 ? timeSec - this.flameStreakStart : 0;

    if (isBreathyNoise && this.onsetTimestamps.length < 3) {
      const noiseStrength =
        Math.min(1, spectralFlatness / 0.38) * 0.48 +
        Math.min(1, zcr / 0.18) * 0.32 +
        Math.min(1, highBandRatio / 0.36) * 0.2;
      const sustainRamp = Math.min(1, flameStreakDur / 0.14);
      rawScores.flame = clamp01(noiseStrength * (0.32 + 0.68 * sustainRamp) * 1.12);
    }

    // B) Machine Gun ("哒哒哒 / 突突突"):
    // 2+ sharp syllable pulses with clear valleys
    const pulseCount = this.onsetTimestamps.length;
    if (pulseCount >= 3) {
      rawScores.mg = clamp01(0.84 + Math.min(0.16, (pulseCount - 3) * 0.06));
    } else if (pulseCount === 2) {
      const gap = this.onsetTimestamps[1] - this.onsetTimestamps[0];
      if (gap >= 0.085 && gap <= 0.36) {
        rawScores.mg = 0.72;
      }
    }
    if (spectralFlatness > 0.45 && zcr > 0.22 && pulseCount < 3) {
      rawScores.mg *= 0.35;
    }

    // C) Armor-Piercing ("哔—— / 咻—— / Biu! / 吹口哨"):
    // High-pitched BRIGHT TONAL sound or whistle — completely disjoint from low-voiced BOOM & noisy Flame!
    const isBrightTonal =
      dbfs >= effectiveOpenDb &&
      upperBandRatio >= 0.56 && // lowBandRatio <= 0.44 (BOOM requires lowBandRatio >= 0.54!)
      spectralCentroidHz >= 900 &&
      spectralFlatness <= 0.29 &&
      (tonality >= 0.36 || spectralPeakiness >= 8.5);

    if (isBrightTonal) {
      if (this.apToneStreakStart < 0) this.apToneStreakStart = timeSec;
    } else {
      this.apToneStreakStart = -1;
    }
    const apToneDur = this.apToneStreakStart >= 0 ? timeSec - this.apToneStreakStart : 0;

    if (isBrightTonal && pulseCount < 3) {
      const brightness =
        Math.min(1, upperBandRatio / 0.78) * 0.42 +
        Math.min(1, (spectralCentroidHz - 750) / 1100) * 0.33 +
        Math.min(1, Math.max(tonality, spectralPeakiness / 20) / 0.72) * 0.25;
      const toneConfirm = Math.min(1, (apToneDur + 0.025) / 0.06);
      rawScores.ap = clamp01(brightness * (0.45 + 0.55 * toneConfirm) * 1.12);
    }

    // Bonus path: still recognize rapid high→low "Xiu-Doom" sweep if performed!
    if (
      this.apHighFrames >= 2 &&
      armedPeak >= 1350 &&
      pitchDropRatio >= 0.48 &&
      armedPeak - spectralCentroidHz >= 580 &&
      lowBandRatio >= 0.38 &&
      spectralFlatness < 0.36
    ) {
      rawScores.ap = Math.max(rawScores.ap, clamp01(0.72 + (pitchDropRatio - 0.48) * 0.8));
    }

    // D) High-Explosive ("BOOM / 轰 / 咚"):
    // Strictly LOW-FREQUENCY voiced burst (lowBand >= 54%, centroid <= 880 Hz) — NEVER overlaps with AP!
    const isFreshBurst = !wasGateOpen || risingJump || activeDuration < 0.18;
    if (
      dbfs >= effectiveOpenDb &&
      lowBandRatio >= 0.54 &&
      spectralCentroidHz <= 880 &&
      spectralFlatness <= 0.28 &&
      tonality >= 0.3
    ) {
      const lowFactor =
        Math.min(1, lowBandRatio / 0.68) * 0.48 +
        Math.max(0, Math.min(1, (920 - spectralCentroidHz) / 620)) * 0.3 +
        Math.min(1, tonality / 0.62) * 0.22;
      const burstFactor = isFreshBurst ? 1.1 : 0.65;
      let he = clamp01(lowFactor * burstFactor * (pulseCount >= 3 ? 0.35 : 1.0));
      if (rawScores.ap >= 0.62) he *= 0.35;
      rawScores.he = he;
    }

    // Temporal smoothing (flame resets instantly when !isBreathyNoise above)
    for (const id of ['mg', 'flame', 'he', 'ap'] as WeaponId[]) {
      const raw = rawScores[id];
      const alpha = raw > this.smoothedScores[id] ? 0.66 : 0.42;
      this.smoothedScores[id] = this.smoothedScores[id] * (1 - alpha) + raw * alpha;
    }

    // Winner selection with strict confidence >= 0.56
    let winner: WeaponId | null = null;
    let bestScore = 0.56;
    const priority: WeaponId[] = ['ap', 'mg', 'flame', 'he'];
    for (const id of priority) {
      const val =
        id === 'ap' || id === 'he'
          ? Math.max(rawScores[id], this.smoothedScores[id])
          : this.smoothedScores[id];
      if (val > bestScore) {
        bestScore = val;
        winner = id;
      }
    }

    let shouldFire = false;
    let reason = noiseFloorWarning
      ? '⚠️ 环境底噪持续高于门限！请点「2秒自动校准」或开启「按住说话」'
      : '请清晰发出「哒哒哒 / 呼—— / BOOM / 高音哔——」';

    if (winner === 'ap' && timeSec - this.lastApTriggerTime >= 0.55) {
      if (apToneDur >= 0.04 || pitchDropRatio >= 0.48) {
        shouldFire = true;
        this.lastApTriggerTime = timeSec;
        this.apPeakCentroid = 0;
        this.apArmedTime = -10;
        this.apHighFrames = 0;
        reason = `高频纯音/口哨 (${Math.round(spectralCentroidHz)}Hz, 声调 ${(tonality * 100).toFixed(0)}%) → 穿甲弹`;
      } else {
        reason = '高音蓄能中（稍延长「哔—— / 咻——」即可发射穿甲弹）';
      }
    } else if (winner === 'mg' && dbfs >= effectiveOpenDb && timeSec - this.lastMgTriggerTime >= 0.1) {
      shouldFire = true;
      this.lastMgTriggerTime = timeSec;
      reason = `清晰连发节奏 (${pulseCount} 脉冲/窗) → 高射机枪`;
    } else if (winner === 'flame' && isBreathyNoise && flameStreakDur >= 0.14) {
      shouldFire = true;
      reason = `持续喷火气流 (平坦度 ${(spectralFlatness * 100).toFixed(0)}%) → 烈焰喷射`;
    } else if (winner === 'he' && timeSec - this.lastBoomTriggerTime >= 0.48) {
      if (isFreshBurst) {
        shouldFire = true;
        this.lastBoomTriggerTime = timeSec;
        reason = `低频有声爆发 (${Math.round(spectralCentroidHz)}Hz, 低频 ${(lowBandRatio * 100).toFixed(0)}%) → 高爆榴弹`;
      } else {
        reason = '低频余音（停顿后再喊 BOOM 可再次开炮）';
      }
    }

    this.prevRms = rms;

    return {
      features,
      scores: { ...this.smoothedScores },
      winner,
      confidence: bestScore,
      shouldFire,
      sustainedRoarTriggered,
      reason,
    };
  }

  private estimateTonality(samples: Float32Array): number {
    const n = samples.length;
    // Wide lag window covering 95 Hz (deep BOOM) up to 2400 Hz (high "哔——" & whistle!)
    const minLag = Math.max(14, Math.floor(this.config.sampleRate / 2400));
    const maxLag = Math.min(n - 20, Math.floor(this.config.sampleRate / 95));
    if (maxLag <= minLag) return 0;

    const len = n - maxLag;
    let energy0 = 0;
    for (let i = 0; i < len; i += 2) {
      const a = samples[i];
      energy0 += a * a;
    }
    if (energy0 < 1e-6) return 0;

    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag += lag < 85 ? 1 : 2) {
      let sum = 0;
      let energyLag = 0;
      for (let i = 0; i < len; i += 2) {
        const a = samples[i];
        const b = samples[i + lag];
        sum += a * b;
        energyLag += b * b;
      }
      const denom = Math.sqrt(energy0 * energyLag);
      if (denom > 1e-6) {
        const corr = sum / denom;
        if (corr > bestCorr) bestCorr = corr;
      }
    }
    return clamp01(bestCorr);
  }
}

/**
 * Helper to compute linear magnitude spectrum via radix-2 FFT for offline / unit tests.
 */
export function computeMagnitudeSpectrum(samples: Float32Array): Float32Array {
  const n = samples.length;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
    real[i] = samples[i] * w;
  }

  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenR = Math.cos(ang);
    const wlenI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const uR = real[i + k];
        const uI = imag[i + k];
        const vR = real[i + k + half] * wR - imag[i + k + half] * wI;
        const vI = real[i + k + half] * wI + imag[i + k + half] * wR;
        real[i + k] = uR + vR;
        imag[i + k] = uI + vI;
        real[i + k + half] = uR - vR;
        imag[i + k + half] = uI - vI;
        const nextR = wR * wlenR - wI * wlenI;
        wI = wR * wlenI + wI * wlenR;
        wR = nextR;
      }
    }
  }

  const out = new Float32Array(n / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.hypot(real[i], imag[i]) / n;
  }
  return out;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
