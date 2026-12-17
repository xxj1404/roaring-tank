import './styles/main.css';
import { SfxSynth } from './audio/sfxSynth.ts';
import { VoiceEngine, type SpeechLang } from './audio/voiceEngine.ts';
import { EASTER_EGGS, WEAPONS } from './game/balance.ts';
import { GameSimulation } from './game/simulation.ts';
import type {
  GameEvent,
  GameMode,
  PlayerInputState,
  ScreenState,
  VoiceCommand,
  WeaponId,
} from './game/types.ts';
import { SceneManager } from './render/sceneManager.ts';
import { HudController } from './ui/hud.ts';
import { MenusController } from './ui/menus.ts';
import { SoundLabController } from './ui/soundLab.ts';

class RoaringTankApp {
  private readonly sim = new GameSimulation();
  private readonly voice = new VoiceEngine();
  private readonly sfx = new SfxSynth();
  private readonly sceneMgr: SceneManager;
  private readonly hud: HudController;
  private readonly soundLab: SoundLabController;
  private readonly menus: MenusController;

  private screen: ScreenState = 'title';
  private activeMode: GameMode = 'campaign';
  private pausedByModal = false;

  // Input state
  private keys = new Set<string>();
  private mouseX = window.innerWidth * 0.5;
  private mouseY = window.innerHeight * 0.4;
  private assistEnabled = false;
  private assistWeapon: WeaponId = 'he';
  private assistCharging = false;
  private assistCharge01 = 0;
  private assistContinuousTimer = 0;

  private lastTimeMs = performance.now();
  private liveLoudness01 = 0;
  private liveWinner: WeaponId | null = null;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.sceneMgr = new SceneManager(canvas);

    this.hud = new HudController({
      onOpenSoundLab: () => this.openSoundLab(),
      onOpenCodex: () => this.openCodex(),
      onToggleMute: () => {
        this.sfx.setMuted(!this.sfx.muted);
        this.hud.setMuteButtonState(this.sfx.muted);
      },
      onPause: () => this.togglePause(),
      onToggleMic: () => void this.handleHudMicClick(),
      onCycleLang: () => this.cycleSpeechLanguage(),
      onToggleAssist: () => this.setAssistEnabled(!this.assistEnabled),
      onSelectAssistWeapon: (w) => {
        this.assistWeapon = w;
        if (!this.assistEnabled) {
          this.setAssistEnabled(true);
        }
        this.sfx.playUiClick();
      },
    });

    this.soundLab = new SoundLabController(this.voice, this.sfx, {
      onClose: () => this.handleModalClosed(),
      onShakeChanged: (s) => {
        this.sceneMgr.shakeStrength = s;
      },
      onAssistToggled: (enabled) => this.setAssistEnabled(enabled),
      onLangChanged: (lang) => {
        this.hud.setLangButtonState(lang);
      },
      onMuteSync: (muted) => {
        this.hud.setMuteButtonState(muted);
      },
    });

    this.menus = new MenusController({
      onStartCampaign: () => this.startGame('campaign'),
      onStartTraining: () => this.startGame('training'),
      onOpenSoundLab: () => this.openSoundLab(),
      onToggleTitleMic: () => void this.handleTitleMicClick(),
      onResume: () => this.resumeGame(),
      onRestart: () => this.startGame(this.activeMode),
      onBackToTitle: () => this.returnToTitle(),
      onContinueEndless: () => this.continueEndless(),
      onCloseCodex: () => this.handleModalClosed(),
    });

    this.bindVoiceEvents();
    this.bindInputEvents();

    // Seed attractive 3D title scene with a couple of backdrop targets
    this.sim.startNewGame('training');
    this.sceneMgr.resetCameraToPlayer(this.sim.player);
    this.menus.showTitle();
    this.hud.setVisible(false);

    // Expose read-only diagnostics + safe test handle for browser QA
    Object.assign(window, {
      __roaringApp: {
        getState: () => ({
          screen: this.screen,
          mode: this.activeMode,
          wave: this.sim.currentWave,
          hp: this.sim.player.hp,
          maxHp: this.sim.player.maxHp,
          score: this.sim.stats.score,
          kills: this.sim.stats.kills,
          shotsFired: this.sim.stats.shotsFired,
          enemiesAlive: this.sim.enemies.filter((e) => e.alive).length,
          playerX: Number(this.sim.player.x.toFixed(2)),
          playerZ: Number(this.sim.player.z.toFixed(2)),
          assistEnabled: this.assistEnabled,
          soundLabOpen: this.soundLab.isOpen,
        }),
        simulateVoice: (weapon: WeaponId, loudness01 = 0.75) =>
          this.voice.triggerSimulatedWeapon(weapon, loudness01, 'simulated'),
        simulateText: (text: string, loudness01 = 0.8) =>
          this.voice.submitTextCommand(text, loudness01),
      },
    });

    // Start single render/update loop
    this.sceneMgr.renderer.setAnimationLoop(() => this.tick());
  }

  private bindVoiceEvents(): void {
    this.voice.onStatus((status, err) => {
      this.hud.setMicButtonState(status, this.voice.micEnabled);
      this.menus.updateTitleMicBar(status, -90, 0, err ?? '');
      this.soundLab.syncMicUi();
    });

    this.voice.onTranscript(({ text, matchedLabel }) => {
      const display = matchedLabel ? `${matchedLabel}（「${text}」）` : `听到: 「${text}」`;
      this.hud.setTranscriptText(display);
      this.soundLab.setTranscript(text, matchedLabel);
    });

    this.voice.onCommand((cmd: VoiceCommand) => {
      // On title screen (e.g. testing inside Sound Lab), play immediate audio feedback!
      if (this.screen === 'title') {
        if (this.soundLab.isOpen) {
          if (cmd.kind === 'weapon' && cmd.weapon) {
            this.sfx.playWeaponFire(cmd.weapon, cmd.loudness01);
          } else if (cmd.kind === 'easter_egg' && cmd.easterEgg) {
            this.sfx.playEasterEgg(cmd.easterEgg);
          }
        }
        return;
      }
      if (this.screen !== 'playing' && !this.pausedByModal) return;
      if (this.screen !== 'playing' && cmd.source !== 'simulated') return;

      const aim = this.sceneMgr.screenToAim(this.mouseX, this.mouseY, this.sim.enemies);
      const input: PlayerInputState = {
        forward: 0,
        turn: 0,
        aimX: aim.x,
        aimY: aim.y,
        aimZ: aim.z,
        aimTargetEnemyId: aim.hoveredEnemy?.id ?? null,
      };
      this.sim.handleVoiceCommand(cmd, input);
    });
  }

  private bindInputEvents(): void {
    window.addEventListener('keydown', (ev) => {
      const target = ev.target as HTMLElement | null;
      const isTextInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if (isTextInput) {
        if (ev.key === 'Escape' && this.soundLab.isOpen) {
          this.soundLab.close();
          this.handleModalClosed();
        }
        return;
      }

      if (ev.key === 'Escape' && !ev.repeat) {
        if (this.soundLab.isOpen) {
          this.soundLab.close();
          this.handleModalClosed();
        } else if (this.menus.codexOpen) {
          this.menus.closeCodex();
          this.handleModalClosed();
        } else if (this.screen === 'playing' || this.screen === 'paused') {
          this.togglePause();
        }
        return;
      }

      if ((ev.key === 't' || ev.key === 'T') && !ev.repeat) {
        if (this.soundLab.isOpen) {
          this.soundLab.close();
          this.handleModalClosed();
        } else {
          this.openSoundLab();
        }
        return;
      }

      if ((ev.key === 'h' || ev.key === 'H') && !ev.repeat) {
        if (this.menus.codexOpen) {
          this.menus.closeCodex();
          this.handleModalClosed();
        } else if (this.screen === 'playing' || this.screen === 'paused') {
          this.openCodex();
        }
        return;
      }

      if (ev.code === 'KeyV') {
        this.voice.pttHeld = true;
      }

      if (this.screen === 'playing') {
        if (ev.key === '1') this.selectAssistWeapon('mg');
        else if (ev.key === '2') this.selectAssistWeapon('flame');
        else if (ev.key === '3') this.selectAssistWeapon('he');
        else if (ev.key === '4') this.selectAssistWeapon('ap');

        if (ev.code === 'Space' && this.assistEnabled) {
          ev.preventDefault();
          this.assistCharging = true;
        }
      }

      this.keys.add(ev.code);
    });

    window.addEventListener('keyup', (ev) => {
      this.keys.delete(ev.code);
      if (ev.code === 'KeyV') {
        this.voice.pttHeld = false;
      }
      if (ev.code === 'Space' && this.assistCharging) {
        this.releaseAssistFire();
      }
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.voice.pttHeld = false;
      this.assistCharging = false;
      this.assistCharge01 = 0;
    });

    const canvas = this.sceneMgr.renderer.domElement;
    window.addEventListener('mousemove', (ev) => {
      this.mouseX = ev.clientX;
      this.mouseY = ev.clientY;
    });

    canvas.addEventListener('contextmenu', (ev) => {
      if (this.voice.pttEnabled) ev.preventDefault();
    });

    window.addEventListener('mousedown', (ev) => {
      if (ev.button === 2 && this.voice.pttEnabled) {
        this.voice.pttHeld = true;
      }
    });

    canvas.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0 || this.screen !== 'playing') return;
      this.sfx.ensureUnlocked();
      if (this.assistEnabled) {
        this.assistCharging = true;
      }
    });

    window.addEventListener('mouseup', (ev) => {
      if (ev.button === 2) {
        this.voice.pttHeld = false;
      }
      if (ev.button !== 0) return;
      if (this.assistCharging) {
        this.releaseAssistFire();
      }
    });
  }

  private selectAssistWeapon(w: WeaponId): void {
    this.assistWeapon = w;
    if (!this.assistEnabled) {
      this.setAssistEnabled(true);
    }
  }

  private setAssistEnabled(enabled: boolean): void {
    this.assistEnabled = enabled;
    this.assistCharging = false;
    this.assistCharge01 = 0;
    this.hud.setAssistButtonState(enabled);
    this.soundLab.setAssistChecked(enabled);
  }

  private releaseAssistFire(): void {
    this.assistCharging = false;
    if (this.screen !== 'playing') {
      this.assistCharge01 = 0;
      return;
    }
    const power = Math.max(0.22, this.assistCharge01);
    if (this.assistWeapon === 'he' || this.assistWeapon === 'ap') {
      this.voice.triggerSimulatedWeapon(this.assistWeapon, power, 'assist');
    }
    this.assistCharge01 = 0;
  }

  private async handleTitleMicClick(): Promise<void> {
    this.sfx.ensureUnlocked();
    this.sfx.playUiClick();
    if (this.voice.status === 'active') {
      this.openSoundLab();
      return;
    }
    await this.voice.startMicrophone();
  }

  private async handleHudMicClick(): Promise<void> {
    this.sfx.ensureUnlocked();
    this.sfx.playUiClick();
    if (this.voice.status !== 'active') {
      await this.voice.startMicrophone();
      this.voice.micEnabled = true;
    } else {
      this.voice.micEnabled = !this.voice.micEnabled;
    }
    this.hud.setMicButtonState(this.voice.status, this.voice.micEnabled);
  }

  private cycleSpeechLanguage(): void {
    this.sfx.playUiClick();
    const order: SpeechLang[] = ['zh-CN', 'ja-JP', 'en-US'];
    const idx = order.indexOf(this.voice.speechLang);
    const next = order[(idx + 1) % order.length];
    this.voice.setSpeechLanguage(next);
    this.hud.setLangButtonState(next);
    this.soundLab.setSpeechLangValue(next);
    const hint =
      next === 'ja-JP'
        ? '已切换日语识别 (ja-JP)：快喊「火遁・豪火球の術 / かめはめ波」!'
        : next === 'en-US'
          ? 'Switched to en-US: shout BOOM / Xiu-Doom / Excalibur!'
          : '已切换中/英通用识别 (zh-CN)';
    this.hud.setTranscriptText(hint);
  }

  private startGame(mode: GameMode): void {
    this.sfx.ensureUnlocked();
    this.sfx.playUiClick();
    this.activeMode = mode;
    this.screen = 'playing';
    this.pausedByModal = false;
    this.keys.clear();
    this.assistCharging = false;
    this.assistCharge01 = 0;

    this.menus.hideTitle();
    this.menus.showPause(false);
    this.menus.hideGameOver();
    this.menus.closeCodex();
    this.soundLab.close();
    this.hud.clearWorldOverlays();
    this.sceneMgr.vfx.clearDynamicMeshes();

    this.sim.startNewGame(mode);
    this.sceneMgr.resetCameraToPlayer(this.sim.player);
    this.hud.setVisible(true);
    this.hud.setTranscriptText('喊出音效即可开炮');
    this.hud.setMicButtonState(this.voice.status, this.voice.micEnabled);
    this.hud.setLangButtonState(this.voice.speechLang);
    this.hud.setAssistButtonState(this.assistEnabled);
    this.processSimEvents();
  }

  private continueEndless(): void {
    this.sfx.playUiClick();
    this.menus.hideGameOver();
    this.sim.continueEndless();
    this.screen = 'playing';
    this.processSimEvents();
  }

  private togglePause(): void {
    if (this.screen === 'playing') {
      this.screen = 'paused';
      this.menus.showPause(true);
      this.sfx.updateEngineHum(0, false);
      this.keys.clear();
    } else if (this.screen === 'paused') {
      this.resumeGame();
    }
  }

  private resumeGame(): void {
    this.sfx.playUiClick();
    this.screen = 'playing';
    this.pausedByModal = false;
    this.menus.showPause(false);
  }

  private returnToTitle(): void {
    this.sfx.playUiClick();
    this.screen = 'title';
    this.pausedByModal = false;
    this.keys.clear();
    this.sfx.updateEngineHum(0, false);
    this.hud.setVisible(false);
    this.menus.showPause(false);
    this.menus.hideGameOver();
    this.menus.closeCodex();
    this.soundLab.close();
    this.sceneMgr.vfx.clearDynamicMeshes();
    this.sim.startNewGame('training');
    this.menus.showTitle();
  }

  private openSoundLab(): void {
    this.sfx.ensureUnlocked();
    this.sfx.playUiClick();
    if (this.screen === 'playing') {
      this.screen = 'paused';
      this.pausedByModal = true;
      this.sfx.updateEngineHum(0, false);
      this.keys.clear();
    }
    this.menus.showPause(false);
    this.menus.closeCodex();
    this.soundLab.open();
  }

  private openCodex(): void {
    this.sfx.playUiClick();
    if (this.screen === 'playing') {
      this.screen = 'paused';
      this.pausedByModal = true;
      this.sfx.updateEngineHum(0, false);
      this.keys.clear();
    }
    this.menus.showPause(false);
    this.soundLab.close();
    this.menus.openCodex();
  }

  private handleModalClosed(): void {
    if (this.pausedByModal && !this.soundLab.isOpen && !this.menus.codexOpen) {
      this.pausedByModal = false;
      this.screen = 'playing';
    }
  }

  private buildInputState(hoveredEnemyId: number | null, aimX: number, aimY: number, aimZ: number): PlayerInputState {
    let forward = 0;
    let turn = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) turn -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) turn += 1;
    return {
      forward,
      turn,
      aimX,
      aimY,
      aimZ,
      aimTargetEnemyId: hoveredEnemyId,
    };
  }

  private tick(): void {
    const nowMs = performance.now();
    const dt = Math.min(Math.max((nowMs - this.lastTimeMs) / 1000, 0), 0.1);
    this.lastTimeMs = nowMs;

    // 1. Live Voice Analysis runs across title, Sound Lab, and active battle!
    const voiceRes = this.voice.update(nowMs / 1000);
    this.liveLoudness01 = voiceRes?.features.loudness01 ?? 0;
    this.liveWinner = voiceRes?.winner ?? null;

    if (this.screen === 'title') {
      this.menus.updateTitleMicBar(
        this.voice.status,
        voiceRes?.features.dbfs ?? -90,
        this.liveLoudness01,
        this.voice.errorMessage,
      );
    }

    if (this.soundLab.isOpen) {
      this.soundLab.renderLiveFrame(voiceRes);
    }

    // 2. Raycast mouse aim onto 3D battlefield
    const aim = this.sceneMgr.screenToAim(this.mouseX, this.mouseY, this.sim.enemies);

    // 3. Handle Keyboard Assist Mode continuous / charged firing (when enabled)
    if (this.screen === 'playing' && this.assistEnabled && this.assistCharging) {
      this.assistCharge01 = Math.min(1, this.assistCharge01 + dt * 0.95);
      if (this.assistWeapon === 'mg' || this.assistWeapon === 'flame') {
        this.assistContinuousTimer -= dt;
        if (this.assistContinuousTimer <= 0) {
          this.assistContinuousTimer = this.assistWeapon === 'mg' ? 0.15 : 0.19;
          this.voice.triggerSimulatedWeapon(
            this.assistWeapon,
            Math.max(0.35, this.assistCharge01),
            'assist',
          );
        }
      }
    } else {
      this.assistContinuousTimer = 0;
    }

    // 4. Advance simulation when actively playing
    if (this.screen === 'playing') {
      const input = this.buildInputState(aim.hoveredEnemy?.id ?? null, aim.x, aim.y, aim.z);
      this.sim.step(dt, input);
      this.processSimEvents();

      const speedRatio = Math.hypot(this.sim.player.vx, this.sim.player.vz) / this.sim.player.speed;
      this.sfx.updateEngineHum(speedRatio, true);
    } else if (this.pausedByModal) {
      // Still process Sound Lab simulated preview events cleanly!
      this.processSimEvents();
    }

    // 5. Sync 3D visuals & render frame
    this.sceneMgr.vfx.syncProjectiles(this.sim.projectiles, dt);
    this.sceneMgr.vfx.syncPickups(this.sim.pickups, dt);
    this.sceneMgr.syncWorld({
      player: this.sim.player,
      enemies: this.sim.enemies,
      aimX: aim.x,
      aimZ: aim.z,
      hoveredEnemy: aim.hoveredEnemy,
      liveLoudness01: Math.max(this.liveLoudness01, this.assistCharging ? this.assistCharge01 : 0),
      activeWeapon: this.liveWinner ?? (this.assistEnabled ? this.assistWeapon : null),
      dt,
      isTitleOrbit: this.screen === 'title',
    });

    // 6. Update HUD when playing / paused
    if (this.screen !== 'title') {
      this.hud.updateStats({
        player: this.sim.player,
        mode: this.activeMode,
        wave: this.sim.currentWave,
        totalWaves: this.sim.totalCampaignWaves,
        remainingEnemies: this.sim.getRemainingEnemyCount(),
        score: this.sim.stats.score,
        assistEnabled: this.assistEnabled,
        assistWeapon: this.assistWeapon,
        assistCharge01: this.assistCharge01,
      });

      this.hud.updateVoiceMeter({
        dbfs: voiceRes?.features.dbfs ?? (this.assistCharging ? -42 + this.assistCharge01 * 34 : -80),
        loudness01: Math.max(this.liveLoudness01, this.assistCharging ? this.assistCharge01 : 0),
        noiseGateDbfs: this.voice.classifier.config.noiseGateDbfs,
        winner: this.liveWinner,
        micStatus: this.voice.status,
        micEnabled: this.voice.micEnabled,
        pttEnabled: this.voice.pttEnabled,
        pttHeld: this.voice.pttHeld,
        isCalibrating: this.voice.isCalibrating,
        noiseFloorWarning: voiceRes?.features.noiseFloorWarning,
      });

      this.hud.updateOverlays(
        this.sceneMgr,
        this.sim.player,
        this.sim.enemies,
        this.sim.pickups,
        aim.hoveredEnemy,
        dt,
      );
    }
  }

  private processSimEvents(): void {
    const events: GameEvent[] = this.sim.drainEvents();
    for (const ev of events) {
      switch (ev.type) {
        case 'weapon_fired': {
          const spec = WEAPONS[ev.weapon];
          this.sfx.playWeaponFire(ev.weapon, ev.loudness01);
          // Brief acoustic echo guard so loud cannon SFX from speakers doesn't re-trigger mic!
          if (ev.weapon === 'he' || ev.weapon === 'ap') {
            this.voice.bumpEchoGuard(260, 7);
          }
          this.sceneMgr.tankVisual.flashMuzzle(spec.accentHex, ev.vfxScale);
          this.sceneMgr.vfx.spawnMuzzleBurst(
            ev.x,
            ev.y,
            ev.z,
            ev.dirX,
            ev.dirY,
            ev.dirZ,
            spec.accentHex,
            ev.vfxScale,
            ev.weapon === 'flame',
          );
          this.sceneMgr.addTrauma(spec.baseTrauma * ev.vfxScale * 0.72);
          this.hud.highlightWeaponFired(ev.weapon);
          break;
        }
        case 'easter_egg_triggered': {
          const spec = EASTER_EGGS[ev.easterEgg];
          this.sfx.playEasterEgg(ev.easterEgg);
          this.sceneMgr.tankVisual.flashMuzzle(spec.accentHex, 2.2);
          this.sceneMgr.addTrauma(0.85);
          this.hud.showEasterEggBanner(ev.easterEgg, ev.powerMult);
          break;
        }
        case 'explosion': {
          this.sceneMgr.vfx.spawnExplosion(
            ev.x,
            ev.y,
            ev.z,
            ev.radius,
            ev.colorHex,
            ev.intensity,
          );
          if (ev.kind !== 'enemy_hit' || ev.intensity > 0.7) {
            this.sfx.playExplosion(ev.intensity, ev.kind);
          }
          if (ev.kind === 'he' || ev.kind === 'katon' || ev.kind === 'enemy_death') {
            this.sceneMgr.addTrauma(Math.min(0.65, 0.16 * ev.intensity));
          }
          break;
        }
        case 'beam_vfx': {
          this.sceneMgr.vfx.spawnBeam(
            ev.kind,
            ev.fromX,
            ev.fromY,
            ev.fromZ,
            ev.toX,
            ev.toY,
            ev.toZ,
            ev.width,
            ev.colorHex,
          );
          break;
        }
        case 'damage_number': {
          this.hud.spawnDamageNumber(ev);
          if (
            !ev.isPlayerHit &&
            (ev.effectiveness === 'counter' ||
              ev.effectiveness === 'resisted' ||
              ev.effectiveness === 'immune')
          ) {
            this.sfx.playHitFeedback(ev.effectiveness);
          }
          break;
        }
        case 'wave_started': {
          this.hud.showWaveToast(ev.title, ev.subtitle, ev.tip, ev.wave === 0 ? 6.5 : 5.0);
          break;
        }
        case 'wave_cleared': {
          this.sfx.playPickup();
          const repairMsg = ev.repaired > 0 ? ` · 战地维修 +${ev.repaired} 装甲` : '';
          this.hud.showWaveToast(
            `✅ 第 ${ev.wave} 波防线清空！`,
            `波次奖励 +${ev.bonus} 分${repairMsg}`,
            '下一波敌军即将抵达，调整站位准备咆哮！',
            3.0,
          );
          break;
        }
        case 'player_damaged': {
          this.sceneMgr.addTrauma(0.28);
          break;
        }
        case 'player_healed': {
          this.sfx.playPickup();
          break;
        }
        case 'game_over': {
          this.sfx.updateEngineHum(0, false);
          this.screen = ev.victory ? 'victory' : 'gameover';
          this.menus.showGameOver({
            victory: ev.victory,
            wave: ev.wave,
            stats: this.sim.stats,
            canEndless: ev.victory && this.sim.endlessUnlocked,
          });
          break;
        }
        case 'enemy_killed':
          break;
      }
    }
  }
}

new RoaringTankApp();
