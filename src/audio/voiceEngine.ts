import {
  AcousticClassifier,
  type ClassificationResult,
  type ClassifierConfig,
  DEFAULT_CLASSIFIER_CONFIG,
} from './acousticClassifier.ts';
import { matchSpeechTranscript } from './speechMatcher.ts';
import type { EasterEggId, VoiceCommand, WeaponId } from '../game/types.ts';

export type MicStatus = 'idle' | 'requesting' | 'active' | 'denied' | 'unsupported' | 'error';
export type SpeechLang = 'zh-CN' | 'ja-JP' | 'en-US';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type CommandListener = (cmd: VoiceCommand) => void;
type FrameListener = (res: ClassificationResult) => void;
type TranscriptListener = (info: {
  text: string;
  isFinal: boolean;
  matchedLabel: string | null;
}) => void;
type StatusListener = (status: MicStatus, errorMessage?: string) => void;
type CalibrationListener = (gateDbfs: number, ambientDbfs: number) => void;

export class VoiceEngine {
  public readonly classifier: AcousticClassifier;
  public status: MicStatus = 'idle';
  public errorMessage = '';
  public speechSupported = false;
  public speechActive = false;
  public speechLang: SpeechLang = 'zh-CN';
  public micEnabled = true;
  public browserNoiseSuppression = true;
  public pttEnabled = false;
  public pttHeld = false;
  public isCalibrating = false;
  public calibrationProgress = 0;
  public lastAmbientDbfs = -50;

  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private highPassFilter: BiquadFilterNode | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private timeBuffer = new Float32Array(2048);
  private freqDbBuffer = new Float32Array(1024);
  private magBuffer = new Float32Array(1024);

  private recognition: SpeechRecognitionLike | null = null;
  private wantSpeechRestart = false;
  private lastTranscriptText = '';
  private lastSpeechTriggerKey = '';
  private lastSpeechTriggerTime = 0;
  private echoSuppressUntilMs = 0;
  private echoBumpUntilMs = 0;
  private echoBumpDb = 0;

  // Rolling peak loudness memory (1.4s) so speech recognition triggers use the shout's real peak loudness
  private loudnessHistory: Array<{ t: number; loudness01: number; dbfs: number }> = [];
  private calibrationSamples: number[] = [];
  private calibrationEndTime = 0;
  private calibrationStartTime = 0;
  private calibrationResolve: ((gateDbfs: number) => void) | null = null;

  private commandListeners = new Set<CommandListener>();
  private frameListeners = new Set<FrameListener>();
  private transcriptListeners = new Set<TranscriptListener>();
  private statusListeners = new Set<StatusListener>();
  private calibrationListeners = new Set<CalibrationListener>();

  public latestResult: ClassificationResult | null = null;

  constructor(config?: Partial<ClassifierConfig>) {
    this.classifier = new AcousticClassifier({ ...DEFAULT_CLASSIFIER_CONFIG, ...config });
    const w = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {};
    this.speechSupported = Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  public onCommand(cb: CommandListener): () => void {
    this.commandListeners.add(cb);
    return () => this.commandListeners.delete(cb);
  }

  public onFrame(cb: FrameListener): () => void {
    this.frameListeners.add(cb);
    return () => this.frameListeners.delete(cb);
  }

  public onTranscript(cb: TranscriptListener): () => void {
    this.transcriptListeners.add(cb);
    return () => this.transcriptListeners.delete(cb);
  }

  public onStatus(cb: StatusListener): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  public onCalibration(cb: CalibrationListener): () => void {
    this.calibrationListeners.add(cb);
    return () => this.calibrationListeners.delete(cb);
  }

  public suppressEchoFor(durationMs: number): void {
    this.echoSuppressUntilMs = Math.max(this.echoSuppressUntilMs, performance.now() + durationMs);
  }

  public bumpEchoGuard(durationMs = 240, offsetDb = 7): void {
    this.echoBumpUntilMs = Math.max(this.echoBumpUntilMs, performance.now() + durationMs);
    this.echoBumpDb = Math.max(this.echoBumpDb, offsetDb);
  }

  public isListeningForTriggers(): boolean {
    if (!this.micEnabled) return false;
    if (this.pttEnabled && !this.pttHeld) return false;
    if (performance.now() < this.echoSuppressUntilMs) return false;
    return true;
  }

  private setStatus(status: MicStatus, err = ''): void {
    this.status = status;
    this.errorMessage = err;
    for (const cb of this.statusListeners) {
      cb(status, err);
    }
  }

  public async startMicrophone(): Promise<boolean> {
    if (this.status === 'active') return true;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.setStatus('unsupported', '当前浏览器不支持麦克风采集，请使用最新版 Chrome/Edge，或使用无麦辅助模式。');
      return false;
    }

    this.setStatus('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: this.browserNoiseSuppression, // suppresses PC fan & room hiss cleanly!
          autoGainControl: false, // preserve real shout loudness dynamics!
        },
        video: false,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const highPass = ctx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 95;
      highPass.Q.value = 0.7;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.35;

      const source = ctx.createMediaStreamSource(stream);
      source.connect(highPass);
      highPass.connect(analyser);

      this.mediaStream = stream;
      this.audioCtx = ctx;
      this.highPassFilter = highPass;
      this.analyser = analyser;
      this.sourceNode = source;
      this.timeBuffer = new Float32Array(analyser.fftSize);
      this.freqDbBuffer = new Float32Array(analyser.frequencyBinCount);
      this.magBuffer = new Float32Array(analyser.frequencyBinCount);
      this.classifier.config.sampleRate = ctx.sampleRate;
      this.classifier.reset();

      this.setStatus('active');
      this.startSpeechRecognition();
      // Immediately run a fast 1.1s room noise-floor adaptation so noisy rooms never false-trigger!
      void this.autoCalibrateNoiseFloor(1100);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/denied|NotAllowedError|Permission/i.test(msg)) {
        this.setStatus('denied', '麦克风权限被拒绝。请在浏览器地址栏允许麦克风权限，或使用键盘辅助/试音模拟模式。');
      } else {
        this.setStatus('error', `麦克风启动失败: ${msg}`);
      }
      return false;
    }
  }

  public stopMicrophone(): void {
    this.stopSpeechRecognition();
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.highPassFilter) {
      this.highPassFilter.disconnect();
      this.highPassFilter = null;
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.analyser = null;
    this.setStatus('idle');
  }

  public setSpeechLanguage(lang: SpeechLang): void {
    this.speechLang = lang;
    if (this.recognition && this.speechActive) {
      this.stopSpeechRecognition();
      this.startSpeechRecognition();
    }
  }

  private startSpeechRecognition(): void {
    if (!this.speechSupported) return;
    const w = window as unknown as Record<string, new () => SpeechRecognitionLike>;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;

    this.stopSpeechRecognition();
    try {
      const rec = new Ctor();
      rec.lang = this.speechLang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;

      rec.onresult = (ev) => {
        if (!this.isListeningForTriggers() || this.isCalibrating) return;
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const result = ev.results[i];
          let matched = false;
          let displayText = '';
          for (let alt = 0; alt < result.length; alt++) {
            const text = result[alt].transcript.trim();
            if (alt === 0) displayText = text;
            const m = matchSpeechTranscript(text);
            if (m.kind) {
              this.handleSpeechMatch(m.kind, m.weapon, m.easterEgg, text, m.matchedPhrase ?? text);
              matched = true;
              break;
            }
          }
          if (!matched && displayText) {
            this.emitTranscript(displayText, result.isFinal, null);
          }
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.wantSpeechRestart = false;
          this.speechActive = false;
        }
      };

      rec.onend = () => {
        this.speechActive = false;
        if (this.wantSpeechRestart && this.status === 'active') {
          window.setTimeout(() => {
            if (this.wantSpeechRestart && this.status === 'active') {
              try {
                rec.start();
                this.speechActive = true;
              } catch {
                // Ignore transient restart races
              }
            }
          }, 260);
        }
      };

      this.recognition = rec;
      this.wantSpeechRestart = true;
      rec.start();
      this.speechActive = true;
    } catch {
      this.speechActive = false;
    }
  }

  private stopSpeechRecognition(): void {
    this.wantSpeechRestart = false;
    this.speechActive = false;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
  }

  private handleSpeechMatch(
    kind: 'weapon' | 'easter_egg',
    weapon: WeaponId | undefined,
    easterEgg: EasterEggId | undefined,
    rawText: string,
    matchedPhrase: string,
  ): void {
    const now = performance.now() / 1000;
    const dedupeKey = `${kind}:${weapon ?? easterEgg}:${matchedPhrase}`;
    const minGap = kind === 'easter_egg' ? 2.0 : 0.45;
    if (dedupeKey === this.lastSpeechTriggerKey && now - this.lastSpeechTriggerTime < minGap) {
      return;
    }
    this.lastSpeechTriggerKey = dedupeKey;
    this.lastSpeechTriggerTime = now;

    const peak = this.getRecentPeakLoudness(now);
    const loudness = Math.max(0.42, peak.loudness01);

    const label =
      kind === 'easter_egg'
        ? `彩蛋奥义: ${matchedPhrase}`
        : `语音确认: ${matchedPhrase}`;
    this.emitTranscript(rawText, true, label);

    this.emitCommand({
      kind,
      weapon,
      easterEgg,
      loudness01: loudness,
      dbfs: peak.dbfs,
      source: 'speech',
      transcript: rawText,
    });
  }

  private getRecentPeakLoudness(nowSec: number): { loudness01: number; dbfs: number } {
    let bestL = 0.45;
    let bestDb = -26;
    for (const h of this.loudnessHistory) {
      if (nowSec - h.t <= 1.5 && h.loudness01 > bestL) {
        bestL = h.loudness01;
        bestDb = h.dbfs;
      }
    }
    return { loudness01: bestL, dbfs: bestDb };
  }

  /**
   * Measure room ambient noise for durationMs (default 1800ms) and auto-set noise gate.
   */
  public autoCalibrateNoiseFloor(durationMs = 1800): Promise<number> {
    if (this.status !== 'active') {
      return Promise.resolve(this.classifier.config.noiseGateDbfs);
    }
    const now = performance.now() / 1000;
    this.isCalibrating = true;
    this.calibrationProgress = 0;
    this.calibrationSamples = [];
    this.calibrationStartTime = now;
    this.calibrationEndTime = now + durationMs / 1000;

    return new Promise((resolve) => {
      this.calibrationResolve = resolve;
    });
  }

  /**
   * Called once per animation frame (~60Hz) to analyze live microphone input.
   */
  public update(nowSec: number): ClassificationResult | null {
    if (!this.analyser || this.status !== 'active' || !this.micEnabled) {
      return null;
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }

    const nowMs = performance.now();
    this.classifier.transientGateOffsetDb = nowMs < this.echoBumpUntilMs ? this.echoBumpDb : 0;
    if (nowMs >= this.echoBumpUntilMs) {
      this.echoBumpDb = 0;
    }

    this.analyser.getFloatTimeDomainData(this.timeBuffer);
    this.analyser.getFloatFrequencyData(this.freqDbBuffer);

    for (let i = 0; i < this.freqDbBuffer.length; i++) {
      const db = this.freqDbBuffer[i];
      this.magBuffer[i] = Number.isFinite(db) && db > -120 ? Math.pow(10, db / 20) : 1e-6;
    }

    const result = this.classifier.analyze(this.timeBuffer, this.magBuffer, nowSec);
    this.latestResult = result;

    // Handle calibration sampling
    if (this.isCalibrating) {
      if (result.features.dbfs > -95) {
        this.calibrationSamples.push(result.features.dbfs);
      }
      const span = Math.max(0.1, this.calibrationEndTime - this.calibrationStartTime);
      this.calibrationProgress = Math.max(
        0,
        Math.min(1, (nowSec - this.calibrationStartTime) / span),
      );
      if (nowSec >= this.calibrationEndTime) {
        this.isCalibrating = false;
        this.calibrationProgress = 1;
        const sorted = [...this.calibrationSamples].sort((a, b) => a - b);
        const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? -42;
        this.lastAmbientDbfs = Math.round(p90);
        // Set gate comfortably +9 dB above 90th-percentile ambient room noise!
        const newGate = Math.max(-46, Math.min(-14, Math.round(p90 + 9)));
        this.classifier.config.noiseGateDbfs = newGate;
        this.classifier.reset();
        for (const cb of this.calibrationListeners) cb(newGate, this.lastAmbientDbfs);
        this.calibrationResolve?.(newGate);
        this.calibrationResolve = null;
      }
      for (const cb of this.frameListeners) cb(result);
      return result;
    }

    // Track recent loudness for speech recognition lag alignment
    if (result.features.isAboveGate) {
      this.loudnessHistory.push({
        t: nowSec,
        loudness01: result.features.loudness01,
        dbfs: result.features.dbfs,
      });
    }
    while (this.loudnessHistory.length > 0 && nowSec - this.loudnessHistory[0].t > 1.6) {
      this.loudnessHistory.shift();
    }

    for (const cb of this.frameListeners) cb(result);

    if (!this.isListeningForTriggers()) {
      return result;
    }

    if (result.sustainedRoarTriggered) {
      this.emitCommand({
        kind: 'easter_egg',
        easterEgg: 'waaagh',
        loudness01: result.features.loudness01,
        dbfs: result.features.dbfs,
        source: 'acoustic',
        transcript: '持续破音咆哮!!',
      });
    } else if (result.shouldFire && result.winner) {
      this.emitCommand({
        kind: 'weapon',
        weapon: result.winner,
        loudness01: result.features.loudness01,
        dbfs: result.features.dbfs,
        source: 'acoustic',
      });
    }

    return result;
  }

  /**
   * Direct helper for Sound Lab / Assist mode / testing: submit text as if spoken.
   */
  public submitTextCommand(text: string, loudness01 = 0.72): boolean {
    const m = matchSpeechTranscript(text);
    if (!m.kind) {
      this.emitTranscript(text, true, '未匹配到武器或彩蛋');
      return false;
    }
    const label =
      m.kind === 'easter_egg' ? `彩蛋命中: ${m.matchedPhrase}` : `武器命中: ${m.matchedPhrase}`;
    this.emitTranscript(text, true, label);
    this.emitCommand({
      kind: m.kind,
      weapon: m.weapon,
      easterEgg: m.easterEgg,
      loudness01,
      dbfs: -42 + loudness01 * 34,
      source: 'simulated',
      transcript: text,
    });
    return true;
  }

  /**
   * Direct helper for Sound Lab quick-test buttons & optional keyboard assist mode.
   */
  public triggerSimulatedWeapon(
    weapon: WeaponId,
    loudness01: number,
    source: 'assist' | 'simulated' = 'simulated',
  ): void {
    this.emitCommand({
      kind: 'weapon',
      weapon,
      loudness01: Math.max(0.05, Math.min(1, loudness01)),
      dbfs: -42 + loudness01 * 34,
      source,
    });
  }

  public triggerSimulatedEasterEgg(easterEgg: EasterEggId, loudness01 = 0.85): void {
    this.emitCommand({
      kind: 'easter_egg',
      easterEgg,
      loudness01: Math.max(0.3, Math.min(1, loudness01)),
      dbfs: -42 + loudness01 * 34,
      source: 'simulated',
    });
  }

  public getTimeDomainBuffer(): Float32Array {
    return this.timeBuffer;
  }

  public getMagnitudeBuffer(): Float32Array {
    return this.magBuffer;
  }

  public getLastTranscript(): string {
    return this.lastTranscriptText;
  }

  private emitCommand(cmd: VoiceCommand): void {
    for (const cb of this.commandListeners) cb(cmd);
  }

  private emitTranscript(text: string, isFinal: boolean, matchedLabel: string | null): void {
    this.lastTranscriptText = text;
    for (const cb of this.transcriptListeners) {
      cb({ text, isFinal, matchedLabel });
    }
  }
}
