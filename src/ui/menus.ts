import {
  COUNTER_MATRIX,
  EASTER_EGG_LIST,
  EASTER_EGGS,
  ENEMIES,
  WEAPON_LIST,
  WEAPONS,
  computeLoudnessPower,
} from '../game/balance.ts';
import type { EnemyType, SimulationStats } from '../game/types.ts';
import type { MicStatus } from '../audio/voiceEngine.ts';

export interface MenuCallbacks {
  onStartCampaign: () => void;
  onStartTraining: () => void;
  onOpenSoundLab: () => void;
  onToggleTitleMic: () => void;
  onResume: () => void;
  onRestart: () => void;
  onBackToTitle: () => void;
  onContinueEndless: () => void;
  onCloseCodex: () => void;
}

export class MenusController {
  private readonly titleEl = document.getElementById('screen-title')!;
  private readonly titleMicBtn = document.getElementById('btn-title-mic')!;
  private readonly titleMicStatus = document.getElementById('title-mic-status')!;
  private readonly titleMicDb = document.getElementById('title-mic-db')!;
  private readonly titleMicFill = document.getElementById('title-mic-fill')!;

  private readonly pauseEl = document.getElementById('modal-pause')!;
  private readonly codexEl = document.getElementById('modal-codex')!;
  private readonly gameOverEl = document.getElementById('modal-gameover')!;

  private readonly goBadge = document.getElementById('go-badge')!;
  private readonly goTitle = document.getElementById('go-title')!;
  private readonly goSubtitle = document.getElementById('go-subtitle')!;
  private readonly goStats = document.getElementById('go-stats')!;
  private readonly btnGoEndless = document.getElementById('btn-go-endless')!;

  public codexOpen = false;

  constructor(callbacks: MenuCallbacks) {
    document.getElementById('btn-start-campaign')!.addEventListener('click', callbacks.onStartCampaign);
    document.getElementById('btn-start-training')!.addEventListener('click', callbacks.onStartTraining);
    document.getElementById('btn-open-soundlab')!.addEventListener('click', callbacks.onOpenSoundLab);
    this.titleMicBtn.addEventListener('click', callbacks.onToggleTitleMic);

    document.getElementById('btn-pause-resume')!.addEventListener('click', callbacks.onResume);
    document.getElementById('btn-pause-soundlab')!.addEventListener('click', callbacks.onOpenSoundLab);
    document.getElementById('btn-pause-restart')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-pause-title')!.addEventListener('click', callbacks.onBackToTitle);

    document.getElementById('btn-go-endless')!.addEventListener('click', callbacks.onContinueEndless);
    document.getElementById('btn-go-retry')!.addEventListener('click', callbacks.onRestart);
    document.getElementById('btn-go-training')!.addEventListener('click', callbacks.onStartTraining);
    document.getElementById('btn-go-title')!.addEventListener('click', callbacks.onBackToTitle);

    document.getElementById('btn-close-codex')!.addEventListener('click', () => {
      this.closeCodex();
      callbacks.onCloseCodex();
    });

    this.renderCodexContent();
  }

  public showTitle(): void {
    this.titleEl.classList.remove('hidden');
    this.pauseEl.classList.add('hidden');
    this.gameOverEl.classList.add('hidden');
  }

  public hideTitle(): void {
    this.titleEl.classList.add('hidden');
  }

  public showPause(visible: boolean): void {
    this.pauseEl.classList.toggle('hidden', !visible);
  }

  public openCodex(): void {
    this.codexOpen = true;
    this.codexEl.classList.remove('hidden');
  }

  public closeCodex(): void {
    this.codexOpen = false;
    this.codexEl.classList.add('hidden');
  }

  public showGameOver(params: {
    victory: boolean;
    wave: number;
    stats: SimulationStats;
    canEndless: boolean;
  }): void {
    const { victory, wave, stats, canEndless } = params;
    this.goBadge.textContent = victory ? '🏆 战役胜利' : '💥 装甲耗尽';
    this.goTitle.textContent = victory ? '钢铁防线全线告捷！' : `止步于第 ${wave} 波`;
    this.goSubtitle.textContent = victory
      ? '你的咆哮震撼了整个峡谷战区！可以选择继续挑战无尽模式，或前往靶场测试更多奥义！'
      : '提示：非克制武器伤害一律减半！请用「哒哒哒」打无人机、「呼——」烧步兵/暗堡、高音「哔——/吹口哨」穿甲重坦！';

    const { powerMult } = computeLoudnessPower(stats.maxLoudness01);
    const totalEggs = Object.values(stats.easterEggsUsed).reduce((a, b) => a + b, 0);
    const mins = Math.floor(stats.elapsedTime / 60);
    const secs = Math.floor(stats.elapsedTime % 60);

    this.goStats.innerHTML = `
      <div class="stat-box"><div class="stat-label">最终得分</div><div class="stat-val">${stats.score}</div></div>
      <div class="stat-box"><div class="stat-label">击毁敌军</div><div class="stat-val">${stats.kills}</div></div>
      <div class="stat-box"><div class="stat-label">最高咆哮倍率</div><div class="stat-val">${powerMult.toFixed(2)}x</div></div>
      <div class="stat-box"><div class="stat-label">彩蛋奥义 / 用时</div><div class="stat-val">${totalEggs} 次 · ${mins}:${String(secs).padStart(2, '0')}</div></div>
    `;
    this.btnGoEndless.classList.toggle('hidden', !canEndless);
    this.gameOverEl.classList.remove('hidden');
  }

  public hideGameOver(): void {
    this.gameOverEl.classList.add('hidden');
  }

  public updateTitleMicBar(status: MicStatus, dbfs: number, loudness01: number, errorMsg: string): void {
    if (status === 'active') {
      this.titleMicBtn.textContent = '✅ 麦克风已就绪';
      const { powerMult } = computeLoudnessPower(loudness01);
      this.titleMicStatus.textContent =
        loudness01 > 0.05
          ? `检测到喊声！当前威力倍率 ${powerMult.toFixed(2)}x`
          : '麦克风监听正常，喊一声试试音量条！';
      this.titleMicDb.textContent = dbfs > -95 ? `${dbfs.toFixed(0)} dB` : '-- dB';
      const norm = Math.max(0, Math.min(1, (dbfs + 60) / 54));
      this.titleMicFill.style.width = `${(norm * 100).toFixed(1)}%`;
    } else if (status === 'requesting') {
      this.titleMicBtn.textContent = '⏳ 请求权限中...';
      this.titleMicStatus.textContent = '请在浏览器上方允许使用麦克风...';
    } else if (status === 'denied' || status === 'error' || status === 'unsupported') {
      this.titleMicBtn.textContent = '🎤 重试麦克风';
      this.titleMicStatus.textContent = errorMsg || '麦克风不可用，可在游戏内启用「键盘辅助模式」体验！';
      this.titleMicFill.style.width = '0%';
    } else {
      this.titleMicBtn.textContent = '🎤 开启麦克风并试音';
      this.titleMicStatus.textContent = '建议先开启麦克风试音，或点击右侧「试音与校准台」细调';
      this.titleMicDb.textContent = '-- dB';
      this.titleMicFill.style.width = '0%';
    }
  }

  private renderCodexContent(): void {
    const enemyOrder: EnemyType[] = ['infantry', 'drone', 'bunker', 'apc', 'heavy_tank', 'boss_tank'];
    const wrap = document.getElementById('codex-matrix-wrap')!;
    let html = `<table class="matrix-table"><thead><tr><th>敌军单位</th><th>生命值</th>`;
    for (const w of WEAPON_LIST) {
      html += `<th>${WEAPONS[w].vocalCue}<br/><small>${WEAPONS[w].shortName}</small></th>`;
    }
    html += `</tr></thead><tbody>`;

    for (const et of enemyOrder) {
      const spec = ENEMIES[et];
      html += `<tr><td><strong>${spec.name}</strong></td><td>${spec.maxHp}</td>`;
      for (const w of WEAPON_LIST) {
        const mult = COUNTER_MATRIX[et][w];
        const cls =
          mult <= 0
            ? 'matrix-cell-immune'
            : mult >= 1.55
              ? 'matrix-cell-counter'
              : mult >= 1.2
                ? 'matrix-cell-strong'
                : mult <= 0.55
                  ? 'matrix-cell-resisted'
                  : '';
        const text =
          mult <= 0
            ? '无效 ✕'
            : mult >= 1.55
              ? `${mult.toFixed(1)}x ★克制`
              : mult <= 0.55
                ? `${mult.toFixed(1)}x 减半`
                : `${mult.toFixed(1)}x`;
        html += `<td class="${cls}">${text}</td>`;
      }
      html += `</tr>`;
    }
    html += `</tbody></table>`;
    wrap.innerHTML = html;

    const eggList = document.getElementById('codex-easter-list')!;
    eggList.innerHTML = EASTER_EGG_LIST.map((id) => {
      const e = EASTER_EGGS[id];
      return `
        <div class="codex-easter-card" style="--egg-color: ${e.color}">
          <div class="codex-easter-title">${e.name}（${e.japaneseBanner}）</div>
          <div class="codex-easter-hint">喊话触发：${e.triggerHint}</div>
          <div class="codex-easter-desc">${e.description}</div>
        </div>
      `;
    }).join('');
  }
}
