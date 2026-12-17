import {
  EASTER_EGG_LIST,
  EASTER_EGGS,
  WEAPON_LIST,
  WEAPONS,
  computeLoudnessPower,
} from '../game/balance.ts';
import type { EasterEggId, WeaponId } from '../game/types.ts';
import type { ClassificationResult } from '../audio/acousticClassifier.ts';
import type { SfxSynth } from '../audio/sfxSynth.ts';
import type { SpeechLang, VoiceEngine } from '../audio/voiceEngine.ts';

export interface SoundLabCallbacks {
  onClose: () => void;
  onShakeChanged: (strength01: number) => void;
  onAssistToggled: (enabled: boolean) => void;
  onLangChanged: (lang: SpeechLang) => void;
  onMuteSync?: (muted: boolean) => void;
}

/**
 * Interactive Sound Check & Calibration Studio ("试音与校准台").
 * Displays 60fps oscilloscope + spectrum, auto-calibrates noise floor,
 * plays synthesized vocal imitation references, and lets players test
 * every weapon & Easter Egg with real mic OR quick simulation!
 */
export class SoundLabController {
  private readonly modal = document.getElementById('modal-soundlab')!;
  private readonly scopeCanvas = document.getElementById('lab-scope-canvas') as HTMLCanvasElement;
  private readonly scopeCtx = this.scopeCanvas.getContext('2d')!;
  private readonly btnMicToggle = document.getElementById('btn-lab-mic-toggle')!;
  private readonly micMessage = document.getElementById('lab-mic-message')!;
  private readonly liveDbEl = document.getElementById('lab-live-db')!;
  private readonly roarFill = document.getElementById('lab-roar-fill')!;
  private readonly roarGate = document.getElementById('lab-roar-gate')!;
  private readonly powerMultEl = document.getElementById('lab-power-mult')!;
  private readonly vfxMultEl = document.getElementById('lab-vfx-mult')!;
  private readonly btnAutoCal = document.getElementById('btn-lab-autocal') as HTMLButtonElement;
  private readonly calStatusEl = document.getElementById('lab-cal-status')!;

  private readonly sliderGate = document.getElementById('slider-gate') as HTMLInputElement;
  private readonly valGate = document.getElementById('val-gate')!;
  private readonly sliderGain = document.getElementById('slider-gain') as HTMLInputElement;
  private readonly valGain = document.getElementById('val-gain')!;
  private readonly selectLang = document.getElementById('select-speech-lang') as HTMLSelectElement;
  private readonly sliderSfx = document.getElementById('slider-sfx') as HTMLInputElement;
  private readonly valSfx = document.getElementById('val-sfx')!;
  private readonly sliderShake = document.getElementById('slider-shake') as HTMLInputElement;
  private readonly valShake = document.getElementById('val-shake')!;

  private readonly winnerPill = document.getElementById('lab-winner-pill')!;
  private readonly reasonEl = document.getElementById('lab-reason')!;
  private readonly weaponBarsEl = document.getElementById('lab-weapon-bars')!;
  private readonly sliderSimVol = document.getElementById('slider-sim-vol') as HTMLInputElement;
  private readonly valSimVol = document.getElementById('val-sim-vol')!;
  private readonly transcriptEl = document.getElementById('lab-transcript-text')!;
  private readonly inputTextCmd = document.getElementById('input-text-cmd') as HTMLInputElement;
  private readonly easterButtonsEl = document.getElementById('lab-easter-buttons')!;
  private readonly chkAssist = document.getElementById('chk-lab-assist') as HTMLInputElement;
  private readonly chkPtt = document.getElementById('chk-lab-ptt') as HTMLInputElement;
  private readonly chkNs = document.getElementById('chk-lab-ns') as HTMLInputElement;

  private readonly voice: VoiceEngine;
  private readonly sfx: SfxSynth;
  private readonly onMuteSync?: (muted: boolean) => void;
  private readonly weaponRowMap = new Map<
    WeaponId,
    { row: HTMLDivElement; bar: HTMLDivElement; pct: HTMLSpanElement; refBtn: HTMLButtonElement }
  >();
  private simLoudness01 = 0.75;
  private demoWeapon: WeaponId | null = null;
  private demoUntilMs = 0;
  public isOpen = false;

  constructor(voice: VoiceEngine, sfx: SfxSynth, callbacks: SoundLabCallbacks) {
    this.voice = voice;
    this.sfx = sfx;
    this.onMuteSync = callbacks.onMuteSync;

    document.getElementById('btn-close-soundlab')!.addEventListener('click', () => {
      this.sfx.playUiClick();
      this.close();
      callbacks.onClose();
    });

    this.btnMicToggle.addEventListener('click', async () => {
      this.sfx.playUiClick();
      if (this.voice.status === 'active') {
        this.voice.stopMicrophone();
      } else {
        await this.voice.startMicrophone();
      }
      this.syncMicUi();
    });

    this.btnAutoCal.addEventListener('click', async () => {
      this.sfx.playUiClick();
      if (this.voice.status !== 'active') {
        const ok = await this.voice.startMicrophone();
        if (!ok) {
          this.syncMicUi();
          return;
        }
      }
      this.btnAutoCal.disabled = true;
      this.calStatusEl.textContent = '请保持环境安静，正在采样底噪 (2秒)...';
      const newGate = await this.voice.autoCalibrateNoiseFloor(1800);
      this.sliderGate.value = String(newGate);
      this.valGate.textContent = `${newGate} dB`;
      this.calStatusEl.textContent = `✅ 校准完成！已将底噪门限设为 ${newGate} dB`;
      this.btnAutoCal.disabled = false;
      this.updateGateIndicator();
    });

    this.sliderGate.addEventListener('input', () => {
      const val = Number(this.sliderGate.value);
      this.voice.classifier.config.noiseGateDbfs = val;
      this.valGate.textContent = `${val} dB`;
      this.updateGateIndicator();
    });

    this.sliderGain.addEventListener('input', () => {
      const val = Number(this.sliderGain.value);
      this.voice.classifier.config.micGain = val;
      this.valGain.textContent = `${val.toFixed(2)}x`;
    });

    this.selectLang.addEventListener('change', () => {
      const lang = this.selectLang.value as SpeechLang;
      this.voice.setSpeechLanguage(lang);
      callbacks.onLangChanged(lang);
    });

    this.sliderSfx.addEventListener('input', () => {
      const pct = Number(this.sliderSfx.value);
      this.valSfx.textContent = `${pct}%`;
      this.sfx.masterVolume = pct / 100;
      this.sfx.applyVolumes();
    });

    this.sliderShake.addEventListener('input', () => {
      const pct = Number(this.sliderShake.value);
      this.valShake.textContent = `${pct}%`;
      callbacks.onShakeChanged(pct / 100);
    });

    this.sliderSimVol.addEventListener('input', () => {
      const pct = Number(this.sliderSimVol.value);
      this.simLoudness01 = pct / 100;
      const { powerMult } = computeLoudnessPower(this.simLoudness01);
      this.valSimVol.textContent = `${pct}% (${powerMult.toFixed(1)}x)`;
    });

    const submitText = (): void => {
      const text = this.inputTextCmd.value.trim();
      if (!text) return;
      this.sfx.playUiClick();
      this.voice.submitTextCommand(text, this.simLoudness01);
    };
    document.getElementById('btn-submit-text-cmd')!.addEventListener('click', submitText);
    this.inputTextCmd.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submitText();
      }
    });

    this.chkAssist.addEventListener('change', () => {
      callbacks.onAssistToggled(this.chkAssist.checked);
    });

    this.chkPtt.addEventListener('change', () => {
      this.voice.pttEnabled = this.chkPtt.checked;
      this.voice.pttHeld = false;
      this.syncMicUi();
    });

    this.chkNs.addEventListener('change', async () => {
      this.voice.browserNoiseSuppression = this.chkNs.checked;
      if (this.voice.status === 'active') {
        this.voice.stopMicrophone();
        await this.voice.startMicrophone();
        this.syncMicUi();
      }
    });

    this.voice.onCalibration((gateDbfs, ambientDbfs) => {
      this.sliderGate.value = String(gateDbfs);
      this.valGate.textContent = `${gateDbfs} dB`;
      this.calStatusEl.textContent = `✅ 自动校准完成：环境底噪 ${ambientDbfs} dB → 门限已设为 ${gateDbfs} dB`;
      this.updateGateIndicator();
    });

    this.buildWeaponPracticeRows();
    this.buildEasterEggQuickButtons();
    this.updateGateIndicator();
    this.syncMicUi();
  }

  private buildWeaponPracticeRows(): void {
    this.weaponBarsEl.innerHTML = '';
    for (const id of WEAPON_LIST) {
      const spec = WEAPONS[id];
      const row = document.createElement('div');
      row.className = 'lab-weapon-row';
      row.style.setProperty('--row-color', spec.color);
      row.innerHTML = `
        <div class="lab-weapon-head">
          <span class="lab-weapon-title">${spec.vocalCue} · ${spec.name}</span>
          <div class="lab-weapon-btns">
            <span class="lab-weapon-pct" style="font-size:11px;color:#cbd5e1;margin-right:4px">0%</span>
            <button type="button" class="mini-btn btn-ref">🔊 听示范</button>
            <button type="button" class="mini-btn btn-sim">⚡ 试射</button>
          </div>
        </div>
        <div class="bar-track" style="height:7px">
          <div class="bar-fill lab-conf-bar" style="width:0%;background:${spec.color}"></div>
        </div>
        <div class="lab-weapon-sub">${spec.vocalHint} · ${spec.roleTag}</div>
      `;
      const refBtn = row.querySelector('.btn-ref') as HTMLButtonElement;
      refBtn.addEventListener('click', () => {
        void this.playDemoForWeapon(id);
      });
      row.querySelector('.btn-sim')!.addEventListener('click', () => {
        this.voice.triggerSimulatedWeapon(id, this.simLoudness01, 'simulated');
        this.winnerPill.textContent = `模拟试射: ${spec.name}`;
      });
      const bar = row.querySelector('.lab-conf-bar') as HTMLDivElement;
      const pct = row.querySelector('.lab-weapon-pct') as HTMLSpanElement;
      this.weaponBarsEl.appendChild(row);
      this.weaponRowMap.set(id, { row, bar, pct, refBtn });
    }
  }

  private async playDemoForWeapon(id: WeaponId): Promise<void> {
    const spec = WEAPONS[id];
    const tips: Record<WeaponId, string> = {
      mg: '🔊 示范「哒哒哒」：短促有力地快速连喊 4~6 声「哒哒哒哒哒」，每声间略有停顿！',
      flame: '🔊 示范「呼——/嘶——」：持续均匀吹气发气流声（松口即刻停火，不再持续滞留灼烧）！',
      he: '🔊 示范「BOOM/轰!」：低沉爆发地大喊一声「BOOM!」或「轰!」（低频，对空中无效）！',
      ap: '🔊 示范「哔—— / Biu!」：发出清亮尖锐的高音「哔——/咻——」或吹口哨，和低音 BOOM 完全区分！',
    };

    const res = await this.sfx.playReferenceCue(id);
    // Prevent demo speaker audio from looping back into the live microphone!
    this.voice.suppressEchoFor((res.durationMs || 950) + 180);
    if (res.unmuted) {
      this.onMuteSync?.(false);
    }
    this.sliderSfx.value = String(Math.round(this.sfx.masterVolume * 100));
    this.valSfx.textContent = `${Math.round(this.sfx.masterVolume * 100)}%`;

    const dur = Math.max(900, res.durationMs || 950);
    this.demoWeapon = id;
    this.demoUntilMs = performance.now() + dur;

    for (const [wid, ui] of this.weaponRowMap.entries()) {
      ui.refBtn.textContent = wid === id ? '🔊 播放中...' : '🔊 听示范';
      ui.refBtn.style.borderColor = wid === id ? WEAPONS[wid].color : '';
    }

    this.winnerPill.textContent = `🔊 示范中: ${spec.vocalCue}`;
    this.winnerPill.style.background = `${spec.color}33`;
    this.winnerPill.style.color = spec.color;
    this.reasonEl.textContent = res.ok
      ? tips[id]
      : `${tips[id]}（浏览器音频输出被系统静音或受限，请检查系统/标签页音量）`;

    window.setTimeout(() => {
      if (performance.now() >= this.demoUntilMs - 40 && this.demoWeapon === id) {
        this.demoWeapon = null;
        const ui = this.weaponRowMap.get(id);
        if (ui) {
          ui.refBtn.textContent = '🔊 听示范';
          ui.refBtn.style.borderColor = '';
        }
      }
    }, dur + 30);
  }

  private buildEasterEggQuickButtons(): void {
    this.easterButtonsEl.innerHTML = '';
    const samplePhrases: Record<EasterEggId, string> = {
      katon: '火遁・豪火球の術',
      kamehameha: 'かめはめ波',
      excalibur: 'Excalibur',
      waaagh: 'WAAAGH 全弹发射',
    };
    for (const id of EASTER_EGG_LIST) {
      const spec = EASTER_EGGS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-btn';
      btn.style.borderColor = spec.color;
      btn.textContent = `✨ 试放: ${spec.name}`;
      btn.title = spec.triggerHint;
      btn.addEventListener('click', () => {
        this.inputTextCmd.value = samplePhrases[id];
        this.voice.triggerSimulatedEasterEgg(id, this.simLoudness01);
        this.transcriptEl.textContent = `模拟彩蛋触发: 「${samplePhrases[id]}」→ ${spec.name}`;
      });
      this.easterButtonsEl.appendChild(btn);
    }
  }

  public open(): void {
    this.isOpen = true;
    this.modal.classList.remove('hidden');
    this.sliderGate.value = String(this.voice.classifier.config.noiseGateDbfs);
    this.valGate.textContent = `${this.voice.classifier.config.noiseGateDbfs} dB`;
    this.sliderGain.value = String(this.voice.classifier.config.micGain);
    this.valGain.textContent = `${this.voice.classifier.config.micGain.toFixed(2)}x`;
    this.chkPtt.checked = this.voice.pttEnabled;
    this.chkNs.checked = this.voice.browserNoiseSuppression;
    this.updateGateIndicator();
    this.syncMicUi();
    this.selectLang.value = this.voice.speechLang;
  }

  public close(): void {
    this.isOpen = false;
    this.modal.classList.add('hidden');
  }

  public setAssistChecked(checked: boolean): void {
    this.chkAssist.checked = checked;
  }

  public setSpeechLangValue(lang: SpeechLang): void {
    this.selectLang.value = lang;
  }

  public setTranscript(text: string, matchedLabel: string | null): void {
    this.transcriptEl.textContent = matchedLabel ? `「${text}」→ ${matchedLabel}` : `「${text}」`;
  }

  public syncMicUi(): void {
    const st = this.voice.status;
    if (st === 'active') {
      this.btnMicToggle.textContent = '⏹ 关闭麦克风';
      this.btnMicToggle.classList.add('live');
      const pttNote = this.voice.pttEnabled
        ? '【按住说话模式】按住 V 键或鼠标右键说话即可识别。'
        : '已自动校准房间底噪；若环境较吵可勾选下方「按住说话模式」。';
      this.micMessage.textContent = `✅ 麦克风已连接 (${this.voice.speechLang})！${pttNote}`;
      this.micMessage.classList.remove('error');
    } else if (st === 'requesting') {
      this.btnMicToggle.textContent = '⏳ 正在请求权限...';
      this.btnMicToggle.classList.remove('live');
      this.micMessage.textContent = '请在浏览器顶部弹窗中点击「允许」使用麦克风。';
      this.micMessage.classList.remove('error');
    } else if (st === 'denied' || st === 'error' || st === 'unsupported') {
      this.btnMicToggle.textContent = '🎤 重试开启麦克风';
      this.btnMicToggle.classList.remove('live');
      this.micMessage.textContent = this.voice.errorMessage || '无法启动麦克风，可开启下方键盘辅助模式游玩。';
      this.micMessage.classList.add('error');
    } else {
      this.btnMicToggle.textContent = '🎤 开启麦克风';
      this.btnMicToggle.classList.remove('live');
      this.micMessage.textContent = '点击「开启麦克风」即可实时观察你的声音波形、音量倍率与武器识别结果。';
      this.micMessage.classList.remove('error');
    }
  }

  private updateGateIndicator(): void {
    const gate = this.voice.classifier.config.noiseGateDbfs;
    const norm = Math.max(0.04, Math.min(0.85, (gate + 60) / 54));
    this.roarGate.style.left = `${(norm * 100).toFixed(1)}%`;
  }

  /**
   * Called every animation frame while Sound Lab is open to animate waveform, spectrum, & scores.
   */
  public renderLiveFrame(res: ClassificationResult | null): void {
    if (!this.isOpen) return;

    const isDemo = this.demoWeapon !== null && performance.now() < this.demoUntilMs;
    const demoSignal = isDemo ? this.sfx.sampleOutputSignal() : null;

    this.drawScope(this.voice.status === 'active', demoSignal);

    if (isDemo && this.demoWeapon) {
      const demoDb = demoSignal && demoSignal.rms > 1e-5 ? 20 * Math.log10(demoSignal.rms) : -18;
      this.liveDbEl.textContent = `示范输出 ${demoDb.toFixed(1)} dB`;
      const norm = Math.max(0.15, Math.min(1, (demoDb + 55) / 48));
      this.roarFill.style.width = `${(norm * 100).toFixed(1)}%`;
      for (const id of WEAPON_LIST) {
        const ui = this.weaponRowMap.get(id);
        if (!ui) continue;
        const isCurrent = id === this.demoWeapon;
        const pct = isCurrent ? Math.round(72 + norm * 26) : 0;
        ui.bar.style.width = `${pct}%`;
        ui.pct.textContent = `${pct}%`;
        ui.row.classList.toggle('winning', isCurrent);
      }
      return;
    }

    if (!res) {
      this.liveDbEl.textContent = '-- dBFS';
      this.roarFill.style.width = '0%';
      this.powerMultEl.textContent = '威力倍率: 1.00x';
      this.vfxMultEl.textContent = '特效倍率: 0.85x';
      return;
    }

    const { features, scores, winner, reason } = res;
    const dbText = features.dbfs > -95 ? `${features.dbfs.toFixed(1)} dBFS` : '-∞ dBFS';
    this.liveDbEl.textContent = dbText;

    const dbNorm = Math.max(0, Math.min(1, (features.dbfs + 60) / 54));
    this.roarFill.style.width = `${(dbNorm * 100).toFixed(1)}%`;

    const { powerMult, vfxScale } = computeLoudnessPower(features.loudness01);
    this.powerMultEl.textContent = `威力倍率: ${powerMult.toFixed(2)}x`;
    this.vfxMultEl.textContent = `特效倍率: ${vfxScale.toFixed(2)}x`;

    if (this.voice.isCalibrating) {
      this.calStatusEl.textContent = `🪄 正在采样环境底噪... ${Math.round(this.voice.calibrationProgress * 100)}%（请保持安静）`;
      this.winnerPill.textContent = '自动校准底噪中...';
      this.reasonEl.textContent = '保持安静 1~2 秒，系统正在自动测量你的房间噪声并设定防误触门限...';
      return;
    }

    if (features.noiseFloorWarning) {
      this.micMessage.textContent = `⚠️ 检测到环境噪声 (${features.dbfs.toFixed(0)} dB) 持续高于当前门限 (${this.voice.classifier.config.noiseGateDbfs} dB)！请点击「2秒自动校准」或调高门限 / 开启「按住说话」。`;
      this.micMessage.classList.add('error');
    } else if (this.voice.status === 'active') {
      this.micMessage.classList.remove('error');
    }

    if (this.voice.pttEnabled && !this.voice.pttHeld) {
      this.winnerPill.textContent = '按住 V / 右键说话';
      this.winnerPill.style.background = '';
      this.winnerPill.style.color = '';
      this.reasonEl.textContent = '按住说话模式已开启：按住键盘 V 键或鼠标右键再发声即可识别开炮。';
    } else {
      this.reasonEl.textContent = reason;
      if (winner) {
        this.winnerPill.textContent = `命中: ${WEAPONS[winner].vocalCue} (${WEAPONS[winner].shortName})`;
        this.winnerPill.style.background = `${WEAPONS[winner].color}33`;
        this.winnerPill.style.color = WEAPONS[winner].color;
      } else {
        this.winnerPill.textContent = '等待发声...';
        this.winnerPill.style.background = '';
        this.winnerPill.style.color = '';
      }
    }

    for (const id of WEAPON_LIST) {
      const ui = this.weaponRowMap.get(id);
      if (!ui) continue;
      const pct = Math.round(scores[id] * 100);
      ui.bar.style.width = `${pct}%`;
      ui.pct.textContent = `${pct}%`;
      ui.row.classList.toggle('winning', winner === id);
    }
  }

  private drawScope(
    hasLiveMic: boolean,
    demoSignal: { time: Float32Array; mag: Float32Array; rms: number } | null,
  ): void {
    const ctx = this.scopeCtx;
    const w = this.scopeCanvas.width;
    const h = this.scopeCanvas.height;
    ctx.fillStyle = '#09101d';
    ctx.fillRect(0, 0, w, h);

    // Mid divider
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    const useDemo = Boolean(demoSignal);
    if (!hasLiveMic && !useDemo) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('开启麦克风或点击右侧「🔊 听示范」，即可查看实时声波与频谱', w / 2, h / 2 - 12);
      return;
    }

    // Upper half: Time-domain waveform
    const timeBuf = useDemo ? demoSignal!.time : this.voice.getTimeDomainBuffer();
    const gain = useDemo ? 1.8 : this.voice.classifier.config.micGain;
    ctx.strokeStyle = useDemo && this.demoWeapon ? WEAPONS[this.demoWeapon].color : '#38bdf8';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    const waveMid = h * 0.26;
    const waveAmp = h * 0.22;
    const step = Math.max(1, Math.floor(timeBuf.length / w));
    for (let x = 0; x < w; x++) {
      const idx = Math.min(timeBuf.length - 1, x * step);
      const sample = Math.max(-1, Math.min(1, timeBuf[idx] * gain));
      const y = waveMid - sample * waveAmp;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Lower half: 32-band Frequency Spectrum (voice range 0..6kHz)
    const magBuf = useDemo ? demoSignal!.mag : this.voice.getMagnitudeBuffer();
    const bars = 32;
    const usefulBins = Math.min(magBuf.length, useDemo ? 160 : 260);
    const binsPerBar = Math.max(1, Math.floor(usefulBins / bars));
    const barW = w / bars;
    for (let b = 0; b < bars; b++) {
      let peak = 0;
      for (let k = 0; k < binsPerBar; k++) {
        const v = magBuf[b * binsPerBar + k] ?? 0;
        if (v > peak) peak = v;
      }
      const norm = Math.max(0, Math.min(1, Math.pow(peak * (useDemo ? 5.0 : 3.8), 0.55)));
      const bh = norm * (h * 0.45);
      // Low freq amber (BOOM), mid cyan (哒哒哒), high orange-pink (喷火/Xiu)
      ctx.fillStyle = b < 6 ? '#facc15' : b < 17 ? '#38bdf8' : '#fb923c';
      ctx.fillRect(b * barW + 2, h - bh - 2, barW - 4, bh);
    }
  }
}
