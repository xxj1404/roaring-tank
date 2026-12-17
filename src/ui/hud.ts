import {
  ARENA_HALF_SIZE,
  EASTER_EGGS,
  ENEMIES,
  WEAPON_LIST,
  WEAPONS,
  computeLoudnessPower,
} from '../game/balance.ts';
import type {
  EasterEggId,
  EnemyEntity,
  GameMode,
  PlayerTankState,
  RepairPickup,
  WeaponId,
} from '../game/types.ts';
import type { MicStatus, SpeechLang } from '../audio/voiceEngine.ts';
import type { SceneManager } from '../render/sceneManager.ts';

interface FloatingDamagePop {
  el: HTMLDivElement;
  worldX: number;
  worldY: number;
  worldZ: number;
  age: number;
  life: number;
}

export interface HudCallbacks {
  onOpenSoundLab: () => void;
  onOpenCodex: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onToggleMic: () => void;
  onCycleLang: () => void;
  onToggleAssist: () => void;
  onSelectAssistWeapon: (weapon: WeaponId) => void;
}

export class HudController {
  private readonly hudEl = document.getElementById('hud')!;
  private readonly worldOverlay = document.getElementById('world-overlay')!;
  private readonly hpText = document.getElementById('hud-hp-text')!;
  private readonly hpFill = document.getElementById('hud-hp-fill')!;
  private readonly waveEl = document.getElementById('hud-wave')!;
  private readonly enemiesEl = document.getElementById('hud-enemies')!;
  private readonly scoreEl = document.getElementById('hud-score')!;
  private readonly overdriveEl = document.getElementById('hud-overdrive')!;

  private readonly waveToast = document.getElementById('wave-toast')!;
  private readonly waveToastTitle = document.getElementById('wave-toast-title')!;
  private readonly waveToastSub = document.getElementById('wave-toast-sub')!;
  private readonly waveToastTip = document.getElementById('wave-toast-tip')!;

  private readonly easterBanner = document.getElementById('easter-banner')!;
  private readonly easterBannerJp = document.getElementById('easter-banner-jp')!;
  private readonly easterBannerCn = document.getElementById('easter-banner-cn')!;

  private readonly voiceStatusEl = document.getElementById('hud-voice-status')!;
  private readonly powerBadgeEl = document.getElementById('hud-power-badge')!;
  private readonly transcriptPillEl = document.getElementById('hud-transcript-pill')!;
  private readonly roarFillEl = document.getElementById('hud-roar-fill')!;
  private readonly roarGateEl = document.getElementById('hud-roar-gate')!;
  private readonly weaponsGridEl = document.getElementById('hud-weapons-grid')!;

  private readonly btnMute = document.getElementById('btn-hud-mute')!;
  private readonly btnMic = document.getElementById('btn-hud-mic')!;
  private readonly btnLang = document.getElementById('btn-hud-lang')!;
  private readonly btnAssist = document.getElementById('btn-hud-assist')!;
  private readonly btnHints = document.getElementById('btn-hud-hints')!;
  private readonly assistChargeWrap = document.getElementById('assist-charge-wrap')!;
  private readonly assistChargeFill = document.getElementById('assist-charge-fill')!;

  private readonly radarCanvas = document.getElementById('radar-canvas') as HTMLCanvasElement;
  private readonly radarCtx = this.radarCanvas.getContext('2d')!;

  private weaponSlots = new Map<WeaponId, { root: HTMLDivElement; cdOverlay: HTMLDivElement }>();
  private enemyTagEls = new Map<number, HTMLDivElement>();
  private damagePops: FloatingDamagePop[] = [];

  public showWeaknessHints = true;
  private waveToastTimer = 0;
  private easterBannerTimer = 0;
  private lastFiredWeapon: WeaponId | null = null;
  private lastFiredTimer = 0;

  constructor(callbacks: HudCallbacks) {
    document.getElementById('btn-hud-soundlab')!.addEventListener('click', callbacks.onOpenSoundLab);
    document.getElementById('btn-hud-codex')!.addEventListener('click', callbacks.onOpenCodex);
    this.btnMute.addEventListener('click', callbacks.onToggleMute);
    document.getElementById('btn-hud-pause')!.addEventListener('click', callbacks.onPause);
    this.btnMic.addEventListener('click', callbacks.onToggleMic);
    this.btnLang.addEventListener('click', callbacks.onCycleLang);
    this.btnAssist.addEventListener('click', callbacks.onToggleAssist);
    this.btnHints.addEventListener('click', () => {
      this.showWeaknessHints = !this.showWeaknessHints;
      this.btnHints.textContent = `🏷️ 提示: ${this.showWeaknessHints ? '开' : '关'}`;
    });

    this.buildWeaponSlots(callbacks.onSelectAssistWeapon);
  }

  private buildWeaponSlots(onSelect: (w: WeaponId) => void): void {
    this.weaponsGridEl.innerHTML = '';
    WEAPON_LIST.forEach((id, idx) => {
      const spec = WEAPONS[id];
      const slot = document.createElement('div');
      slot.className = 'weapon-slot';
      slot.style.setProperty('--slot-color', spec.color);
      slot.title = `${spec.name} — ${spec.vocalHint} (${spec.roleTag})`;
      slot.innerHTML = `
        <div class="weapon-slot-cd"></div>
        <div class="weapon-slot-top">
          <span>${spec.vocalCue}</span>
          <kbd>${idx + 1}</kbd>
        </div>
        <div class="weapon-slot-name">${spec.shortName}</div>
        <div class="weapon-slot-role">${spec.roleTag}</div>
      `;
      slot.addEventListener('click', () => onSelect(id));
      const cdOverlay = slot.querySelector('.weapon-slot-cd') as HTMLDivElement;
      this.weaponsGridEl.appendChild(slot);
      this.weaponSlots.set(id, { root: slot, cdOverlay });
    });
  }

  public setVisible(visible: boolean): void {
    this.hudEl.classList.toggle('hidden', !visible);
    if (!visible) {
      this.clearWorldOverlays();
    }
  }

  public clearWorldOverlays(): void {
    for (const el of this.enemyTagEls.values()) el.remove();
    this.enemyTagEls.clear();
    for (const p of this.damagePops) p.el.remove();
    this.damagePops.length = 0;
  }

  public updateStats(params: {
    player: PlayerTankState;
    mode: GameMode;
    wave: number;
    totalWaves: number;
    remainingEnemies: number;
    score: number;
    assistEnabled: boolean;
    assistWeapon: WeaponId;
    assistCharge01: number;
  }): void {
    const { player, mode, wave, totalWaves, remainingEnemies, score, assistEnabled, assistWeapon, assistCharge01 } =
      params;
    const pct = Math.max(0, Math.min(100, (player.hp / Math.max(1, player.maxHp)) * 100));
    this.hpText.textContent = `${Math.ceil(player.hp)} / ${player.maxHp}`;
    this.hpFill.style.width = `${pct.toFixed(1)}%`;
    this.hpFill.classList.toggle('warn', pct <= 55 && pct > 28);
    this.hpFill.classList.toggle('danger', pct <= 28);

    this.waveEl.textContent =
      mode === 'training'
        ? '🎯 试音靶场'
        : wave <= totalWaves
          ? `第 ${wave} / ${totalWaves} 波`
          : `无尽第 ${wave} 波`;
    this.enemiesEl.textContent = mode === 'training' ? `靶标: ${remainingEnemies}` : `敌军: ${remainingEnemies}`;
    this.scoreEl.textContent = `得分: ${score}`;
    this.overdriveEl.classList.toggle('hidden', player.overdriveTimer <= 0);
    if (player.overdriveTimer > 0) {
      this.overdriveEl.textContent = `⚡ 咆哮过载 ${player.overdriveTimer.toFixed(1)}s`;
    }

    // Update weapon slot cooldown overlays & highlight
    for (const id of WEAPON_LIST) {
      const slot = this.weaponSlots.get(id);
      if (!slot) continue;
      const spec = WEAPONS[id];
      const cd = player.weaponCooldowns[id];
      const ratio = Math.max(0, Math.min(1, cd / Math.max(0.05, spec.cooldown)));
      slot.cdOverlay.style.height = `${(ratio * 100).toFixed(0)}%`;
      slot.root.classList.toggle('active', this.lastFiredWeapon === id && this.lastFiredTimer > 0);
      slot.root.classList.toggle('selected-assist', assistEnabled && assistWeapon === id);
    }

    this.assistChargeWrap.classList.toggle('hidden', !assistEnabled);
    if (assistEnabled) {
      this.assistChargeFill.style.width = `${Math.round(assistCharge01 * 100)}%`;
    }
  }

  public updateVoiceMeter(params: {
    dbfs: number;
    loudness01: number;
    noiseGateDbfs: number;
    winner: WeaponId | null;
    micStatus: MicStatus;
    micEnabled: boolean;
    pttEnabled?: boolean;
    pttHeld?: boolean;
    isCalibrating?: boolean;
    noiseFloorWarning?: boolean;
  }): void {
    const {
      dbfs,
      loudness01,
      noiseGateDbfs,
      winner,
      micStatus,
      micEnabled,
      pttEnabled,
      pttHeld,
      isCalibrating,
      noiseFloorWarning,
    } = params;
    // Map -60 dB .. -6 dB onto meter width 0..100%
    const dbNorm = Math.max(0, Math.min(1, (dbfs + 60) / 54));
    const gateNorm = Math.max(0.04, Math.min(0.92, (noiseGateDbfs + 60) / 54));
    this.roarFillEl.style.width = `${(dbNorm * 100).toFixed(1)}%`;
    this.roarGateEl.style.left = `${(gateNorm * 100).toFixed(1)}%`;

    const { powerMult, tier } = computeLoudnessPower(loudness01);
    if (micStatus !== 'active') {
      this.voiceStatusEl.textContent = '🎙️ 麦克风未开启';
      this.voiceStatusEl.classList.remove('live');
    } else if (isCalibrating) {
      this.voiceStatusEl.textContent = '🪄 正在校准房间底噪...';
      this.voiceStatusEl.classList.remove('live');
    } else if (!micEnabled) {
      this.voiceStatusEl.textContent = '🔇 语音开火已静音';
      this.voiceStatusEl.classList.remove('live');
    } else if (pttEnabled && !pttHeld) {
      this.voiceStatusEl.textContent = '🎙️ 按住 V / 右键喊话';
      this.voiceStatusEl.classList.remove('live');
    } else if (noiseFloorWarning) {
      this.voiceStatusEl.textContent = '⚠️ 环境太吵，按 T 校准';
      this.voiceStatusEl.classList.remove('live');
    } else if (winner) {
      this.voiceStatusEl.textContent = `🎤 识别: ${WEAPONS[winner].vocalCue} (${WEAPONS[winner].shortName})`;
      this.voiceStatusEl.classList.add('live');
    } else {
      this.voiceStatusEl.textContent = pttEnabled ? '🎤 松开停止监听...' : '🎤 麦克风监听中...';
      this.voiceStatusEl.classList.add('live');
    }

    const tierLabel =
      tier === 'roar'
        ? '破音咆哮!!'
        : tier === 'shout'
          ? '战吼强化!'
          : tier === 'whisper'
            ? '轻声开火'
            : '待机';
    this.powerBadgeEl.textContent = `${tierLabel} · ${powerMult.toFixed(2)}x`;
    this.powerBadgeEl.classList.toggle('shout', tier === 'shout');
    this.powerBadgeEl.classList.toggle('roar', tier === 'roar');
  }

  public setMicButtonState(status: MicStatus, enabled: boolean): void {
    if (status === 'active') {
      this.btnMic.textContent = enabled ? '🎤 语音: 开' : '🔇 语音: 关';
      this.btnMic.classList.toggle('live', enabled);
    } else if (status === 'requesting') {
      this.btnMic.textContent = '🎤 请求中...';
      this.btnMic.classList.remove('live');
    } else {
      this.btnMic.textContent = '🎤 开启麦';
      this.btnMic.classList.remove('live');
    }
  }

  public setLangButtonState(lang: SpeechLang): void {
    const label = lang === 'ja-JP' ? '🌐 日语忍术' : lang === 'en-US' ? '🌐 English' : '🌐 中/英';
    this.btnLang.textContent = label;
  }

  public setAssistButtonState(enabled: boolean): void {
    this.btnAssist.textContent = `⌨️ 辅助: ${enabled ? '开' : '关'}`;
    this.btnAssist.style.borderColor = enabled ? '#fde047' : '';
  }

  public setMuteButtonState(muted: boolean): void {
    this.btnMute.textContent = muted ? '🔇' : '🔊';
  }

  public setTranscriptText(text: string): void {
    this.transcriptPillEl.textContent = text;
  }

  public highlightWeaponFired(weapon: WeaponId): void {
    this.lastFiredWeapon = weapon;
    this.lastFiredTimer = 0.35;
  }

  public showWaveToast(title: string, sub: string, tip: string, duration = 4.6): void {
    this.waveToastTitle.textContent = title;
    this.waveToastSub.textContent = sub;
    this.waveToastTip.textContent = tip;
    this.waveToast.classList.remove('hidden');
    this.waveToastTimer = duration;
  }

  public showEasterEggBanner(id: EasterEggId, powerMult: number): void {
    const spec = EASTER_EGGS[id];
    this.easterBannerJp.textContent = spec.japaneseBanner;
    this.easterBannerCn.textContent = `${spec.name} · 咆哮威力 ${powerMult.toFixed(2)}x!`;
    this.easterBanner.style.borderColor = spec.color;
    this.easterBanner.classList.remove('hidden');
    this.easterBannerTimer = 2.6;
  }

  public spawnDamageNumber(params: {
    x: number;
    y: number;
    z: number;
    amount: number;
    multiplier: number;
    effectiveness: 'counter' | 'strong' | 'normal' | 'resisted' | 'immune';
    isPlayerHit?: boolean;
    label?: string;
  }): void {
    const el = document.createElement('div');
    el.className = `dmg-pop ${params.isPlayerHit ? 'player-hit' : params.effectiveness}`;
    if (params.isPlayerHit) {
      el.textContent = `-${params.amount}`;
    } else if (params.effectiveness === 'immune') {
      el.textContent = params.label ?? '无效!';
    } else if (params.label) {
      el.textContent = `${params.label} ${params.amount}`;
    } else if (params.effectiveness === 'counter') {
      el.textContent = `${params.amount} 克制 ${params.multiplier.toFixed(1)}x!`;
    } else if (params.effectiveness === 'resisted') {
      el.textContent = `${params.amount} 减半`;
    } else {
      el.textContent = `${params.amount}`;
    }
    this.worldOverlay.appendChild(el);
    this.damagePops.push({
      el,
      worldX: params.x + (Math.random() - 0.5) * 0.9,
      worldY: params.y,
      worldZ: params.z + (Math.random() - 0.5) * 0.9,
      age: 0,
      life: params.effectiveness === 'counter' || params.label ? 1.05 : 0.78,
    });
  }

  public updateOverlays(
    sceneMgr: SceneManager,
    player: PlayerTankState,
    enemies: EnemyEntity[],
    pickups: RepairPickup[],
    hoveredEnemy: EnemyEntity | null,
    dt: number,
  ): void {
    // Timers for toasts & highlights
    if (this.lastFiredTimer > 0) this.lastFiredTimer = Math.max(0, this.lastFiredTimer - dt);
    if (this.waveToastTimer > 0) {
      this.waveToastTimer -= dt;
      if (this.waveToastTimer <= 0) this.waveToast.classList.add('hidden');
    }
    if (this.easterBannerTimer > 0) {
      this.easterBannerTimer -= dt;
      if (this.easterBannerTimer <= 0) this.easterBanner.classList.add('hidden');
    }

    // 1. Floating Enemy HP & Weakness Hints (de-cluttered: show full text hint on hovered, boss, dummy, or nearest unit of each type)
    const activeIds = new Set<number>();
    const nearestByType = new Map<string, number>();
    const nearestDistByType = new Map<string, number>();
    for (const e of enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.x - player.x, e.z - player.z);
      if (d < (nearestDistByType.get(e.type) ?? Infinity)) {
        nearestDistByType.set(e.type, d);
        nearestByType.set(e.type, e.id);
      }
    }

    const viewW = window.innerWidth;
    const viewH = window.innerHeight;

    for (const e of enemies) {
      if (!e.alive) continue;
      const spec = ENEMIES[e.type];
      const isHovered = hoveredEnemy?.id === e.id;
      const isLeadOfType = nearestByType.get(e.type) === e.id;
      const showLabelText =
        this.showWeaknessHints &&
        (isHovered || e.type === 'boss_tank' || e.type === 'heavy_tank' || e.type === 'bunker' || isLeadOfType);
      const shouldShow = showLabelText || e.hp < e.maxHp || e.isDummy;
      if (!shouldShow) continue;

      const proj = sceneMgr.projectToScreen(
        e.x,
        (spec.isFlying ? e.y : 2.3 * spec.scale) + 1.0,
        e.z,
      );
      if (!proj.visible || proj.x < 16 || proj.x > viewW - 16 || proj.y < 36 || proj.y > viewH - 135) {
        continue;
      }
      activeIds.add(e.id);

      let tag = this.enemyTagEls.get(e.id);
      if (!tag) {
        tag = document.createElement('div');
        tag.className = 'enemy-tag';
        tag.innerHTML = `
          <div class="enemy-tag-name"></div>
          <div class="enemy-tag-bar"><div class="enemy-tag-fill ${e.type === 'boss_tank' ? 'boss' : ''}"></div></div>
        `;
        this.worldOverlay.appendChild(tag);
        this.enemyTagEls.set(e.id, tag);
      }

      const nameEl = tag.firstElementChild as HTMLDivElement;
      const fillEl = tag.querySelector('.enemy-tag-fill') as HTMLDivElement;
      if (showLabelText) {
        nameEl.classList.remove('hidden');
        nameEl.textContent =
          isHovered || e.type === 'boss_tank'
            ? `${spec.name} · ${spec.weaknessHint}`
            : spec.weaknessHint;
      } else {
        nameEl.classList.add('hidden');
      }
      fillEl.style.width = `${Math.max(0, Math.min(100, (e.hp / Math.max(1, e.maxHp)) * 100)).toFixed(1)}%`;
      tag.style.left = `${proj.x.toFixed(1)}px`;
      tag.style.top = `${Math.max(66, proj.y).toFixed(1)}px`;
    }

    for (const [id, el] of this.enemyTagEls.entries()) {
      if (!activeIds.has(id)) {
        el.remove();
        this.enemyTagEls.delete(id);
      }
    }

    // 2. Floating Damage Numbers
    for (let i = this.damagePops.length - 1; i >= 0; i--) {
      const pop = this.damagePops[i];
      pop.age += dt;
      if (pop.age >= pop.life) {
        pop.el.remove();
        this.damagePops.splice(i, 1);
        continue;
      }
      const t = pop.age / pop.life;
      const proj = sceneMgr.projectToScreen(pop.worldX, pop.worldY + t * 2.6, pop.worldZ);
      if (!proj.visible) {
        pop.el.style.opacity = '0';
        continue;
      }
      pop.el.style.left = `${proj.x.toFixed(1)}px`;
      pop.el.style.top = `${proj.y.toFixed(1)}px`;
      pop.el.style.opacity = `${Math.max(0, 1 - Math.pow(t, 2)).toFixed(2)}`;
    }

    // 3. Draw Tactical Minimap Radar
    this.drawRadar(player, enemies, pickups);
  }

  private drawRadar(player: PlayerTankState, enemies: EnemyEntity[], pickups: RepairPickup[]): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width;
    const h = this.radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = w / 2 - 4;
    const scale = r / ARENA_HALF_SIZE;

    ctx.clearRect(0, 0, w, h);

    // Concentric range rings & crosshairs
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.22)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Repair pickups
    for (const pk of pickups) {
      if (!pk.alive) continue;
      const px = cx + pk.x * scale;
      const py = cy + pk.z * scale;
      ctx.fillStyle = '#4ade80';
      ctx.fillRect(px - 3, py - 1, 6, 2);
      ctx.fillRect(px - 1, py - 3, 2, 6);
    }

    // Enemies
    for (const e of enemies) {
      if (!e.alive) continue;
      const ex = cx + e.x * scale;
      const ey = cy + e.z * scale;
      if (e.type === 'drone') {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
        ctx.stroke();
      } else if (e.type === 'bunker') {
        ctx.fillStyle = '#fb923c';
        ctx.fillRect(ex - 3.5, ey - 3.5, 7, 7);
      } else if (e.type === 'heavy_tank' || e.type === 'boss_tank') {
        ctx.fillStyle = e.type === 'boss_tank' ? '#fde047' : '#ef4444';
        ctx.beginPath();
        ctx.moveTo(ex, ey - 5);
        ctx.lineTo(ex + 5, ey);
        ctx.lineTo(ex, ey + 5);
        ctx.lineTo(ex - 5, ey);
        ctx.closePath();
        ctx.fill();
      } else if (e.type === 'apc') {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(ex, ey, 3.3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#60a5fa';
        ctx.beginPath();
        ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player tank arrow + turret sight cone
    const px = cx + player.x * scale;
    const py = cy + player.z * scale;
    const tx = Math.sin(player.turretAngle);
    const tz = Math.cos(player.turretAngle);
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + tx * 16, py + tz * 16);
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(px, py, 4, 0, Math.PI * 2);
    ctx.fill();
  }
}
