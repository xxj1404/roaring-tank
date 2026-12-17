import { describe, expect, it } from 'vitest';
import {
  AcousticClassifier,
  computeMagnitudeSpectrum,
} from '../src/audio/acousticClassifier.ts';

const SAMPLE_RATE = 48000;
const FFT_SIZE = 2048;

function makeSineFrame(freqHz: number, amp: number, phaseOffset = 0): Float32Array {
  const buf = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    const t = i / SAMPLE_RATE;
    buf[i] =
      amp * Math.sin(2 * Math.PI * freqHz * t + phaseOffset) +
      amp * 0.25 * Math.sin(2 * Math.PI * freqHz * 2 * t + phaseOffset);
  }
  return buf;
}

function makeNoiseFrame(amp: number, seed = 1337): Float32Array {
  const buf = new Float32Array(FFT_SIZE);
  let s = seed;
  let prev = 0;
  for (let i = 0; i < FFT_SIZE; i++) {
    // Deterministic LCG PRNG + high-pass emphasis like human blowing/hissing air ("呼—— / 嘶——")
    s = (s * 1664525 + 1013904223) >>> 0;
    const raw = (s / 0xffffffff) * 2 - 1;
    buf[i] = amp * (raw - 0.35 * prev);
    prev = raw;
  }
  return buf;
}

describe('AcousticClassifier DSP Engine', () => {
  it('stays silent below noise gate', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -40, micGain: 1 });
    const silent = makeSineFrame(200, 0.001);
    const res = cls.analyze(silent, computeMagnitudeSpectrum(silent), 0.1);
    expect(res.features.isAboveGate).toBe(false);
    expect(res.winner).toBeNull();
    expect(res.shouldFire).toBe(false);
  });

  it('measures strictly higher loudness01 for louder signals', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -42, micGain: 1 });
    const soft = makeSineFrame(180, 0.04);
    const loud = makeSineFrame(180, 0.35);
    const rSoft = cls.analyze(soft, computeMagnitudeSpectrum(soft), 0.1);
    cls.reset();
    const rLoud = cls.analyze(loud, computeMagnitudeSpectrum(loud), 0.1);
    expect(rLoud.features.dbfs).toBeGreaterThan(rSoft.features.dbfs + 12);
    expect(rLoud.features.loudness01).toBeGreaterThan(rSoft.features.loudness01 + 0.3);
  });

  it('classifies low-frequency plosive burst ("BOOM / 轰") as HE shell', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -42, micGain: 1 });
    // Brief quiet frame then strong 165Hz vocal BOOM burst
    const quiet = new Float32Array(FFT_SIZE);
    cls.analyze(quiet, computeMagnitudeSpectrum(quiet), 0.0);

    const boom = makeSineFrame(165, 0.32);
    const res = cls.analyze(boom, computeMagnitudeSpectrum(boom), 0.05);
    expect(res.winner).toBe('he');
    expect(res.shouldFire).toBe(true);
    expect(res.features.lowBandRatio).toBeGreaterThan(0.6);
  });

  it('classifies sustained breathy turbulence ("呼—— / 嘶——") as Flamethrower and stops immediately on silence', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -42, micGain: 1 });
    let lastRes = null;
    for (let i = 0; i < 8; i++) {
      const frame = makeNoiseFrame(0.24, 100 + i * 71);
      lastRes = cls.analyze(frame, computeMagnitudeSpectrum(frame), i * 0.03);
    }
    expect(lastRes).not.toBeNull();
    expect(lastRes!.winner).toBe('flame');
    expect(lastRes!.shouldFire).toBe(true);
    expect(lastRes!.features.spectralFlatness).toBeGreaterThan(0.25);

    // First quiet frame immediately stops flame (never keeps burning!)
    const silent = new Float32Array(FFT_SIZE);
    const afterStop = cls.analyze(silent, computeMagnitudeSpectrum(silent), 0.25);
    expect(afterStop.shouldFire).toBe(false);
    expect(afterStop.scores.flame).toBe(0);
  });

  it('classifies rapid rhythmic staccato bursts ("哒哒哒") as Anti-Air Machine Gun', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -42, micGain: 1 });
    // Simulate 3 crisp bursts at 0.05s, 0.19s, 0.33s with valleys in between (~7 Hz staccato)
    const timeline: Array<{ t: number; amp: number }> = [
      { t: 0.0, amp: 0.004 },
      { t: 0.05, amp: 0.28 },
      { t: 0.11, amp: 0.012 },
      { t: 0.19, amp: 0.3 },
      { t: 0.25, amp: 0.01 },
      { t: 0.33, amp: 0.31 },
    ];
    let last = null;
    for (const step of timeline) {
      const frame = makeSineFrame(720, step.amp);
      last = cls.analyze(frame, computeMagnitudeSpectrum(frame), step.t);
    }
    expect(last!.winner).toBe('mg');
    expect(last!.shouldFire).toBe(true);
  });

  it('classifies high-pitched tonal sound / whistle ("哔—— / Biu!") as AP without confusing with BOOM', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -36, micGain: 1 });
    let firedAp = false;
    let firedHe = false;
    // High-pitched 1350 Hz tonal "哔——" / whistle across 120ms
    for (let i = 0; i < 5; i++) {
      const frame = makeSineFrame(1350, 0.26);
      const res = cls.analyze(frame, computeMagnitudeSpectrum(frame), i * 0.03);
      if (res.shouldFire && res.winner === 'ap') firedAp = true;
      if (res.shouldFire && res.winner === 'he') firedHe = true;
    }
    expect(firedAp).toBe(true);
    expect(firedHe).toBe(false);
  });

  it('also recognizes legacy high-to-low sweep ("Xiu-Doom!") as AP', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -42, micGain: 1 });
    const sweep: Array<{ t: number; freq: number; amp: number }> = [
      { t: 0.0, freq: 2200, amp: 0.22 },
      { t: 0.06, freq: 1850, amp: 0.24 },
      { t: 0.12, freq: 1100, amp: 0.22 },
      { t: 0.2, freq: 210, amp: 0.36 },
    ];
    let firedAp = false;
    for (const s of sweep) {
      const frame = makeSineFrame(s.freq, s.amp);
      const res = cls.analyze(frame, computeMagnitudeSpectrum(frame), s.t);
      if (res.shouldFire && res.winner === 'ap') firedAp = true;
    }
    expect(firedAp).toBe(true);
  });

  it('rejects 55Hz AC hum / fan rumble and brief keyboard clicks without false triggers', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -28, micGain: 1 });

    // 55 Hz loud fan / mains hum should be heavily attenuated by high-pass + <95Hz exclusion
    const hum = makeSineFrame(55, 0.08);
    const resHum = cls.analyze(hum, computeMagnitudeSpectrum(hum), 0.1);
    expect(resHum.shouldFire).toBe(false);

    // Single brief 30ms click/tap should NOT falsely fire Flamethrower (needs >= 140ms sustained)
    cls.reset();
    const click = makeNoiseFrame(0.25, 999);
    const resClick = cls.analyze(click, computeMagnitudeSpectrum(click), 0.2);
    expect(resClick.shouldFire).toBe(false);
  });

  it('prevents Schmitt-trigger boundary chatter when ambient noise fluctuates near gate', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -28, micGain: 1 });
    let fireCount = 0;
    // Oscillate around -31 dB .. -29 dB (just below gate) — must trigger zero times!
    for (let i = 0; i < 25; i++) {
      const amp = i % 2 === 0 ? 0.025 : 0.032; // ~ -32 dB to -30 dB
      const frame = makeNoiseFrame(amp, 500 + i * 17);
      const res = cls.analyze(frame, computeMagnitudeSpectrum(frame), i * 0.04);
      if (res.shouldFire) fireCount++;
    }
    expect(fireCount).toBe(0);
  });

  it('triggers sustainedRoarTriggered when shouting at peak volume for >1s', () => {
    const cls = new AcousticClassifier({ sampleRate: SAMPLE_RATE, noiseGateDbfs: -30, micGain: 1 });
    let triggered = false;
    for (let i = 0; i < 40; i++) {
      const frame = makeSineFrame(240, 0.65);
      const res = cls.analyze(frame, computeMagnitudeSpectrum(frame), i * 0.04);
      if (res.sustainedRoarTriggered) triggered = true;
    }
    expect(triggered).toBe(true);
  });
});
