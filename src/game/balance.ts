import type {
  EasterEggId,
  EasterEggSpec,
  EnemySpec,
  EnemyType,
  LoudnessTier,
  Obstacle,
  WaveSpec,
  WeaponId,
  WeaponSpec,
} from './types.ts';

export const ARENA_HALF_SIZE = 54;
export const PLAYER_RADIUS = 2.1;
export const PLAYER_MAX_HP = 300;
export const PLAYER_FORWARD_SPEED = 14.5;
export const PLAYER_REVERSE_SPEED = 9.5;
export const PLAYER_TURN_SPEED = 2.15;
export const PLAYER_TURRET_SLEW_SPEED = 7.5;
export const WAVE_REPAIR_AMOUNT = 50;
export const REPAIR_PICKUP_HEAL = 35;

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  mg: {
    id: 'mg',
    name: '高射机枪',
    shortName: '机枪',
    vocalCue: '哒哒哒',
    vocalHint: '快速连发「哒哒哒 / 突突突」',
    roleTag: '防空 · 克无人机',
    baseDamage: 16,
    cooldown: 0.14,
    range: 70,
    projectileSpeed: 118,
    splashRadius: 0,
    coneAngleRad: 0.04,
    burstCount: 3,
    pierceCount: 1,
    burnDps: 0,
    burnDuration: 0,
    recoil: 0.08,
    baseTrauma: 0.09,
    color: '#38bdf8',
    accentHex: 0x38bdf8,
  },
  flame: {
    id: 'flame',
    name: '烈焰喷射器',
    shortName: '喷火',
    vocalCue: '呼—— / 嘶——',
    vocalHint: '持续吹气/气流声「呼—— / 嘶——」（松口即停火）',
    roleTag: '克步兵 · 克暗堡',
    baseDamage: 28,
    cooldown: 0.18,
    range: 25,
    projectileSpeed: 0,
    splashRadius: 0,
    coneAngleRad: 0.34, // half-angle (~39 deg total cone)
    burstCount: 1,
    pierceCount: 99,
    burnDps: 0,
    burnDuration: 0,
    recoil: 0.05,
    baseTrauma: 0.08,
    color: '#fb923c',
    accentHex: 0xff6b1a,
  },
  he: {
    id: 'he',
    name: '高爆榴弹',
    shortName: '高爆弹',
    vocalCue: 'BOOM / 轰!',
    vocalHint: '低沉爆发音「BOOM / 轰 / 咚」（对空中无效）',
    roleTag: '克步兵群 · 炸暗堡',
    baseDamage: 78,
    cooldown: 0.8,
    range: 66,
    projectileSpeed: 50,
    splashRadius: 8.8,
    coneAngleRad: 0,
    burstCount: 1,
    pierceCount: 1,
    burnDps: 0,
    burnDuration: 0,
    recoil: 0.45,
    baseTrauma: 0.36,
    color: '#facc15',
    accentHex: 0xfacc15,
  },
  ap: {
    id: 'ap',
    name: '穿甲尾翼弹',
    shortName: '穿甲弹',
    vocalCue: '哔—— / Biu!',
    vocalHint: '尖锐高音或口哨「哔—— / 咻—— / Biu!」（与低音BOOM完全区分）',
    roleTag: '破甲 · 克重甲',
    baseDamage: 120,
    cooldown: 0.9,
    range: 88,
    projectileSpeed: 125,
    splashRadius: 2.2,
    coneAngleRad: 0,
    burstCount: 1,
    pierceCount: 2,
    burnDps: 0,
    burnDuration: 0,
    recoil: 0.62,
    baseTrauma: 0.44,
    color: '#a855f7',
    accentHex: 0xc084fc,
  },
};

export const WEAPON_LIST: WeaponId[] = ['mg', 'flame', 'he', 'ap'];

export const EASTER_EGGS: Record<EasterEggId, EasterEggSpec> = {
  katon: {
    id: 'katon',
    name: '火遁·豪火球之术',
    japaneseBanner: '火遁・豪火球の術！！',
    triggerHint: '日语喊「火遁 豪火球の術 / かとん ごうかきゅうのじゅつ」或中文「火遁豪火球之术」',
    description: '结印发射超大烈焰火球，横扫路径上的一切敌军并点燃暗堡与步兵！',
    baseDamage: 165,
    cooldown: 11,
    range: 68,
    radius: 7.0,
    color: '#ff4500',
    accentHex: 0xff4500,
  },
  kamehameha: {
    id: 'kamehameha',
    name: '龟派气功波',
    japaneseBanner: 'かめはめ波ーーー！！',
    triggerHint: '喊「龟派气功 / かめはめ波 / Kamehameha」',
    description: '炮口汇聚苍蓝气弹，射出贯穿全场的超高压等离子光束，无视重装甲！',
    baseDamage: 215,
    cooldown: 13,
    range: 86,
    radius: 3.8,
    color: '#00d4ff',
    accentHex: 0x00d4ff,
  },
  excalibur: {
    id: 'excalibur',
    name: '誓约胜利之剑',
    japaneseBanner: 'エクスカリバー！！',
    triggerHint: '喊「Excalibur / エクスカリバー / 誓约胜利之剑 / 咖喱棒」',
    description: '挥洒璀璨的金色扇形圣剑光流，同时清扫前方陆地与空中目标！',
    baseDamage: 185,
    cooldown: 12,
    range: 52,
    radius: 10,
    color: '#fde047',
    accentHex: 0xfde047,
  },
  waaagh: {
    id: 'waaagh',
    name: '咆哮过载 WAAAGH!',
    japaneseBanner: 'WAAAGH!! 全弹过载！！',
    triggerHint: '喊「WAAAGH / 乌拉 / 全弹发射」或持续高音咆哮 1 秒',
    description: '立刻回复 30 点装甲，5 秒内移速 +35%、全武器伤害 +35%、装填减半！',
    baseDamage: 0,
    cooldown: 14,
    range: 0,
    radius: 0,
    color: '#22c55e',
    accentHex: 0x22c55e,
  },
};

export const EASTER_EGG_LIST: EasterEggId[] = ['katon', 'kamehameha', 'excalibur', 'waaagh'];

/**
 * Rock-paper-scissors armor counter multiplier matrix:
 * - Counter matchups: 1.6x .. 2.4x
 * - HE & AP vs Drone: 0.0x (immune / ineffective against flying units)
 * - Every non-counter matchup: strictly 0.5x (halved damage)
 */
export const COUNTER_MATRIX: Record<EnemyType, Record<WeaponId, number>> = {
  infantry: {
    mg: 0.5,
    flame: 2.2,
    he: 1.8,
    ap: 0.5,
  },
  drone: {
    mg: 2.4,
    flame: 0.5,
    he: 0.0,
    ap: 0.0,
  },
  bunker: {
    mg: 0.5,
    flame: 2.3,
    he: 1.6,
    ap: 0.5,
  },
  apc: {
    mg: 0.5,
    flame: 0.5,
    he: 0.5,
    ap: 2.0,
  },
  heavy_tank: {
    mg: 0.5,
    flame: 0.5,
    he: 0.5,
    ap: 2.4,
  },
  boss_tank: {
    mg: 0.5,
    flame: 0.5,
    he: 0.5,
    ap: 2.4,
  },
};

export const ENEMIES: Record<EnemyType, EnemySpec> = {
  infantry: {
    type: 'infantry',
    name: '突击步兵',
    weaknessHint: '🔥 怕喷火',
    preferredWeapon: 'flame',
    maxHp: 55,
    speed: 5.8,
    radius: 0.85,
    altitude: 0,
    attackRange: 23,
    attackDamage: 5,
    attackCooldown: 1.25,
    projectileSpeed: 34,
    telegraphTime: 0.15,
    score: 50,
    dropRepairChance: 0.06,
    isFlying: false,
    isStatic: false,
    colorHex: 0x3b82f6,
    scale: 1.0,
  },
  drone: {
    type: 'drone',
    name: '蜂群无人机',
    weaknessHint: '✈️ 怕哒哒哒',
    preferredWeapon: 'mg',
    maxHp: 62,
    speed: 10.8,
    radius: 1.25,
    altitude: 7.2,
    attackRange: 27,
    attackDamage: 8,
    attackCooldown: 1.45,
    projectileSpeed: 38,
    telegraphTime: 0.35,
    score: 95,
    dropRepairChance: 0.1,
    isFlying: true,
    isStatic: false,
    colorHex: 0x06b6d4,
    scale: 1.0,
  },
  bunker: {
    type: 'bunker',
    name: '混凝土暗堡',
    weaknessHint: '🔥 怕喷火',
    preferredWeapon: 'flame',
    maxHp: 245,
    speed: 0,
    radius: 2.8,
    altitude: 0,
    attackRange: 34,
    attackDamage: 12,
    attackCooldown: 2.1,
    projectileSpeed: 40,
    telegraphTime: 0.45,
    score: 190,
    dropRepairChance: 0.65,
    isFlying: false,
    isStatic: true,
    colorHex: 0x78716c,
    scale: 1.0,
  },
  apc: {
    type: 'apc',
    name: '装甲突击车',
    weaknessHint: '🛡️ 怕哔——穿甲',
    preferredWeapon: 'ap',
    maxHp: 170,
    speed: 8.4,
    radius: 2.0,
    altitude: 0,
    attackRange: 29,
    attackDamage: 12,
    attackCooldown: 1.85,
    projectileSpeed: 42,
    telegraphTime: 0.3,
    score: 160,
    dropRepairChance: 0.35,
    isFlying: false,
    isStatic: false,
    colorHex: 0xd97706,
    scale: 1.0,
  },
  heavy_tank: {
    type: 'heavy_tank',
    name: '重型主战坦克',
    weaknessHint: '🛡️ 怕哔——穿甲',
    preferredWeapon: 'ap',
    maxHp: 390,
    speed: 4.3,
    radius: 2.6,
    altitude: 0,
    attackRange: 42,
    attackDamage: 26,
    attackCooldown: 3.1,
    projectileSpeed: 44,
    telegraphTime: 0.72,
    score: 360,
    dropRepairChance: 0.85,
    isFlying: false,
    isStatic: false,
    colorHex: 0xdc2626,
    scale: 1.15,
  },
  boss_tank: {
    type: 'boss_tank',
    name: '钢铁统帅 · 超重坦',
    weaknessHint: '🛡️ 高音哔——穿甲 / 奥义',
    preferredWeapon: 'ap',
    maxHp: 780,
    speed: 3.4,
    radius: 3.3,
    altitude: 0,
    attackRange: 48,
    attackDamage: 34,
    attackCooldown: 2.75,
    projectileSpeed: 48,
    telegraphTime: 0.85,
    score: 1000,
    dropRepairChance: 1.0,
    isFlying: false,
    isStatic: false,
    colorHex: 0x991b1b,
    scale: 1.5,
  },
};

export const CAMPAIGN_WAVES: WaveSpec[] = [
  {
    wave: 1,
    title: '第一波 · 先遣步兵与暗堡',
    subtitle: '熟悉声控开火：喊「BOOM」轰炸，或「呼——」喷火清场',
    tip: '提示：靠近暗堡持续「呼——」喷火可触发 2.3x 克制伤害！',
    groups: [
      { type: 'infantry', count: 6, delay: 0.5, spacing: 0.9 },
      { type: 'bunker', count: 1, delay: 1.2, spacing: 0 },
    ],
    clearBonus: 150,
  },
  {
    wave: 2,
    title: '第二波 · 蜂群空袭',
    subtitle: '高空无人机来袭！快速喊「哒哒哒」启动防空机枪',
    tip: '提示：高射机枪会自动追踪准星附近的空中无人机，伤害高达 2.4x！',
    groups: [
      { type: 'drone', count: 5, delay: 0.5, spacing: 1.1 },
      { type: 'infantry', count: 5, delay: 2.5, spacing: 0.8 },
    ],
    clearBonus: 220,
  },
  {
    wave: 3,
    title: '第三波 · 钢铁先锋',
    subtitle: '装甲单位出动！发尖锐高音或口哨「哔—— / Biu!」发射穿甲弹',
    tip: '提示：非克制武器伤害减半！高音「哔—— / 咻——」穿甲弹可对重坦造成 2.4x 破甲伤害！',
    groups: [
      { type: 'apc', count: 2, delay: 0.5, spacing: 1.8 },
      { type: 'heavy_tank', count: 1, delay: 2.8, spacing: 0 },
      { type: 'infantry', count: 4, delay: 1.5, spacing: 0.9 },
    ],
    clearBonus: 320,
  },
  {
    wave: 4,
    title: '第四波 · 堡垒封锁线',
    subtitle: '双暗堡配合多兵种推进，善用掩体与烈焰喷射',
    tip: '彩蛋提示：试试喊「火遁豪火球之术」或日语「火遁 豪火球の術」清场！',
    groups: [
      { type: 'bunker', count: 2, delay: 0.4, spacing: 0.8 },
      { type: 'infantry', count: 8, delay: 1.0, spacing: 0.65 },
      { type: 'drone', count: 4, delay: 2.5, spacing: 1.0 },
      { type: 'apc', count: 2, delay: 4.0, spacing: 1.5 },
    ],
    clearBonus: 420,
  },
  {
    wave: 5,
    title: '第五波 · 立体联合作战',
    subtitle: '空中蜂群与重坦编队夹击，灵活切换发音克敌制胜',
    tip: '提示：摧毁重坦和暗堡会掉落绿色维修箱，开车碾过即可回血！',
    groups: [
      { type: 'heavy_tank', count: 2, delay: 0.6, spacing: 2.4 },
      { type: 'drone', count: 6, delay: 1.2, spacing: 0.9 },
      { type: 'bunker', count: 1, delay: 2.2, spacing: 0 },
      { type: 'infantry', count: 6, delay: 3.0, spacing: 0.7 },
    ],
    clearBonus: 550,
  },
  {
    wave: 6,
    title: '第六波 · 钢铁统帅决战',
    subtitle: '敌军旗舰超重坦亲自压阵！用你最响亮的咆哮粉碎防线！',
    tip: '提示：大喊「龟派气功 / Excalibur / 火遁豪火球之术」扭转战局！',
    groups: [
      { type: 'boss_tank', count: 1, delay: 0.5, spacing: 0 },
      { type: 'heavy_tank', count: 2, delay: 2.2, spacing: 2.5 },
      { type: 'drone', count: 5, delay: 1.5, spacing: 1.0 },
      { type: 'bunker', count: 2, delay: 1.0, spacing: 0.5 },
      { type: 'infantry', count: 6, delay: 3.5, spacing: 0.7 },
    ],
    clearBonus: 1000,
  },
];

/**
 * Generates endless waves beyond wave 6 with gentle 1.14x geometric scaling.
 */
export function getWaveSpec(waveNumber: number): WaveSpec {
  if (waveNumber <= CAMPAIGN_WAVES.length) {
    return CAMPAIGN_WAVES[waveNumber - 1];
  }
  const extra = waveNumber - CAMPAIGN_WAVES.length;
  return {
    wave: waveNumber,
    title: `第 ${waveNumber} 波 · 无尽铁潮`,
    subtitle: '敌军增援持续增强，坚持咆哮守护阵地！',
    tip: '提示：无尽模式中合理利用奥义冷却与掩体走位！',
    groups: [
      { type: 'boss_tank', count: 1 + Math.floor(extra / 3), delay: 0.5, spacing: 3.0 },
      { type: 'heavy_tank', count: 2 + Math.min(3, extra), delay: 1.8, spacing: 2.0 },
      { type: 'drone', count: 5 + Math.min(6, extra * 2), delay: 1.0, spacing: 0.85 },
      { type: 'apc', count: 2 + Math.min(3, extra), delay: 2.4, spacing: 1.4 },
      { type: 'bunker', count: 2, delay: 0.8, spacing: 0.6 },
      { type: 'infantry', count: 7 + Math.min(8, extra * 2), delay: 1.5, spacing: 0.6 },
    ],
    clearBonus: 600 + extra * 200,
  };
}

/**
 * Tactical arena cover layout — ensures clear center spawn zone (radius 14m around 0,0)
 * and symmetric sightlines so neither player nor AI gets trapped.
 */
export const ARENA_OBSTACLES: Obstacle[] = [
  { id: 'rock-nw', x: -24, z: -20, radius: 4.0, height: 3.8, kind: 'rock' },
  { id: 'rock-ne', x: 25, z: -18, radius: 3.6, height: 3.5, kind: 'rock' },
  { id: 'rock-sw', x: -22, z: 23, radius: 3.8, height: 3.6, kind: 'rock' },
  { id: 'rock-se', x: 24, z: 22, radius: 4.2, height: 4.0, kind: 'rock' },
  { id: 'wall-n', x: 0, z: -26, radius: 3.0, height: 2.3, kind: 'wall' },
  { id: 'wall-s', x: 0, z: 27, radius: 3.0, height: 2.3, kind: 'wall' },
  { id: 'ruin-w', x: -34, z: 2, radius: 3.4, height: 3.0, kind: 'ruin' },
  { id: 'ruin-e', x: 34, z: -3, radius: 3.4, height: 3.0, kind: 'ruin' },
  { id: 'crate-1', x: -14, z: 10, radius: 2.0, height: 1.8, kind: 'crate' },
  { id: 'crate-2', x: 15, z: -11, radius: 2.0, height: 1.8, kind: 'crate' },
];

export function computeLoudnessPower(loudness01: number): {
  powerMult: number;
  vfxScale: number;
  tier: LoudnessTier;
} {
  const clamped = Math.max(0, Math.min(1, loudness01));
  if (clamped <= 0.001) {
    return { powerMult: 1.0, vfxScale: 0.85, tier: 'idle' };
  }
  const powerMult = 1.0 + 1.8 * Math.pow(clamped, 1.15); // 1.0x .. 2.8x
  const vfxScale = 0.85 + 1.55 * clamped; // 0.85x .. 2.40x
  const tier: LoudnessTier = clamped >= 0.68 ? 'roar' : clamped >= 0.32 ? 'shout' : 'whisper';
  return { powerMult, vfxScale, tier };
}
