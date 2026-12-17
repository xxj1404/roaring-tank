# 咆哮坦克 (Roaring Tank) — One-Page Game Design Document

## Core Fantasy
Drive a stylized 3D main battle tank across a sunlit canyon battlefield and **fire every weapon by shouting sound effects into your microphone**. The louder you shout, the bigger the damage, blast radius, and VFX! Different vocal imitations select specialized weapons to counter distinct AI enemies — plus hidden anime/battle-cry Easter Egg ultimates.

## Controls
- **Drive**: `W / S` (forward/reverse) + `A / D` (turn hull) or Arrow Keys
- **Aim Turret**: Mouse cursor on 3D battlefield (auto-tracks flying drones when aiming near them)
- **Fire (Core)**: Shout into microphone!
  - `哒哒哒` (rapid staccato pulses) → **高射机枪 (MG)** — `2.4x` vs 无人机/空中
  - `呼—— / 嘶——` (sustained breath/fricative) → **烈焰喷射 (Flame)** — `2.2x` vs 步兵, `2.3x` vs 暗堡
  - `BOOM / 轰 / 砰` (low explosive burst) → **高爆榴弹 (HE)** — `1.6x` AoE vs 步兵群 & 轻载具
  - `Xiu-Doom / 咻咚` (high-to-low pitch sweep) → **穿甲弹 (AP)** — `2.4x` vs 重坦, `1.8x` vs 装甲车
- **Easter Eggs (Ultimates)**:
  - 日语/中文喊「火遁·豪火球之术 / かとん ごうかきゅうのじゅつ」→ **火遁·豪火球之术**
  - 「龟派气功 / かめはめ波 / Kamehameha」→ **龟派气功** (全屏穿透光束)
  - 「Excalibur / エクスカリバー / 誓约胜利之剑」→ **誓约胜利之剑** (金色扇形圣剑光柱)
  - 「WAAAGH / 全弹发射 / 乌拉」或持续破音咆哮 → **咆哮过载** (回血+移速+全武器增伤)
- **Utilities**: `T` 打开试音与校准台, `H` 彩蛋与克制图鉴, `Esc` 暂停, `1-4` + `Space`（可选无麦/辅助试玩模式）

## Game Modes
1. **⚔️ 实战战役 (Campaign Waves)**: 6 handcrafted escalating waves introducing each enemy type cleanly, followed by Endless Mode.
2. **🎯 试音靶场 (Sound Test & Firing Range)**: Safe sandbox with respawning Infantry, Drones, Bunker, APC, and Heavy Tank to test mic loudness, weapon imitations, counter multipliers, and Easter Eggs freely.

## Architecture
- `src/game/`: Pure headless simulation (`balance.ts`, `combat.ts`, `ai.ts`, `simulation.ts`, `trainingRange.ts`)
- `src/audio/`: Hybrid voice engine (`acousticClassifier.ts`, `speechMatcher.ts`, `voiceEngine.ts`) + procedural Web Audio synthesizer (`sfxSynth.ts`)
- `src/render/`: Three.js 3D scene (`sceneManager.ts`, `tankMesh.ts`, `enemyMeshes.ts`, `vfxManager.ts`)
- `src/ui/`: Human-friendly HUD, minimap, Sound Check Studio (`hud.ts`, `soundLab.ts`, `menus.ts`)
