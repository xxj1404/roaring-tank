export type WeaponId = 'mg' | 'flame' | 'he' | 'ap';

export type EasterEggId = 'katon' | 'kamehameha' | 'excalibur' | 'waaagh';

export type EnemyType = 'infantry' | 'drone' | 'bunker' | 'apc' | 'heavy_tank' | 'boss_tank';

export type LoudnessTier = 'idle' | 'whisper' | 'shout' | 'roar';

export type GameMode = 'campaign' | 'training';

export type ScreenState = 'title' | 'playing' | 'paused' | 'victory' | 'gameover';

export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Obstacle {
  id: string;
  x: number;
  z: number;
  radius: number;
  height: number;
  kind: 'rock' | 'wall' | 'crate' | 'ruin';
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  shortName: string;
  vocalCue: string;
  vocalHint: string;
  roleTag: string;
  baseDamage: number;
  cooldown: number;
  range: number;
  projectileSpeed: number;
  splashRadius: number;
  coneAngleRad: number;
  burstCount: number;
  pierceCount: number;
  burnDps: number;
  burnDuration: number;
  recoil: number;
  baseTrauma: number;
  color: string;
  accentHex: number;
}

export interface EasterEggSpec {
  id: EasterEggId;
  name: string;
  japaneseBanner: string;
  triggerHint: string;
  description: string;
  baseDamage: number;
  cooldown: number;
  range: number;
  radius: number;
  color: string;
  accentHex: number;
}

export interface EnemySpec {
  type: EnemyType;
  name: string;
  weaknessHint: string;
  preferredWeapon: WeaponId;
  maxHp: number;
  speed: number;
  radius: number;
  altitude: number;
  attackRange: number;
  attackDamage: number;
  attackCooldown: number;
  projectileSpeed: number;
  telegraphTime: number;
  score: number;
  dropRepairChance: number;
  isFlying: boolean;
  isStatic: boolean;
  colorHex: number;
  scale: number;
}

export interface WaveGroup {
  type: EnemyType;
  count: number;
  delay: number;
  spacing: number;
}

export interface WaveSpec {
  wave: number;
  title: string;
  subtitle: string;
  tip: string;
  groups: WaveGroup[];
  clearBonus: number;
}

export interface PlayerTankState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  hullAngle: number;
  turretAngle: number;
  barrelPitch: number;
  barrelRecoil: number;
  hp: number;
  maxHp: number;
  speed: number;
  turnSpeed: number;
  weaponCooldowns: Record<WeaponId, number>;
  easterEggCooldowns: Record<EasterEggId, number>;
  overdriveTimer: number;
  lastWeapon: WeaponId;
  hitFlashTimer: number;
  trackDistance: number;
}

export type EnemyAIState = 'advance' | 'engage' | 'telegraph' | 'orbit' | 'flank' | 'panic';

export interface EnemyEntity {
  id: number;
  type: EnemyType;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  turretAngle: number;
  hp: number;
  maxHp: number;
  radius: number;
  aiState: EnemyAIState;
  stateTimer: number;
  attackTimer: number;
  telegraphTimer: number;
  burnTimer: number;
  burnDps: number;
  hitFlashTimer: number;
  orbitDir: 1 | -1;
  reinforceTimer: number;
  animPhase: number;
  isDummy: boolean;
  spawnPos: Vec2;
  alive: boolean;
}

export interface ProjectileEntity {
  id: number;
  fromPlayer: boolean;
  weapon?: WeaponId;
  easterEgg?: EasterEggId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  damage: number;
  loudness01: number;
  powerMult: number;
  vfxScale: number;
  splashRadius: number;
  pierceLeft: number;
  hitIds: Set<number>;
  age: number;
  maxAge: number;
  radius: number;
  alive: boolean;
}

export interface RepairPickup {
  id: number;
  x: number;
  z: number;
  healAmount: number;
  age: number;
  maxAge: number;
  alive: boolean;
}

export interface VoiceCommand {
  kind: 'weapon' | 'easter_egg';
  weapon?: WeaponId;
  easterEgg?: EasterEggId;
  loudness01: number; // 0..1 above noise gate
  dbfs: number;
  source: 'acoustic' | 'speech' | 'assist' | 'simulated';
  transcript?: string;
}

export type GameEvent =
  | {
      type: 'weapon_fired';
      weapon: WeaponId;
      x: number;
      y: number;
      z: number;
      dirX: number;
      dirY: number;
      dirZ: number;
      loudness01: number;
      powerMult: number;
      vfxScale: number;
      tier: LoudnessTier;
    }
  | {
      type: 'easter_egg_triggered';
      easterEgg: EasterEggId;
      x: number;
      y: number;
      z: number;
      dirX: number;
      dirZ: number;
      loudness01: number;
      powerMult: number;
      vfxScale: number;
    }
  | {
      type: 'explosion';
      x: number;
      y: number;
      z: number;
      radius: number;
      colorHex: number;
      intensity: number;
      kind: 'he' | 'ap' | 'katon' | 'excalibur' | 'enemy_death' | 'enemy_hit';
    }
  | {
      type: 'beam_vfx';
      kind: 'kamehameha' | 'excalibur' | 'ap_trail';
      fromX: number;
      fromY: number;
      fromZ: number;
      toX: number;
      toY: number;
      toZ: number;
      width: number;
      colorHex: number;
      intensity: number;
    }
  | {
      type: 'damage_number';
      x: number;
      y: number;
      z: number;
      amount: number;
      multiplier: number;
      effectiveness: 'counter' | 'strong' | 'normal' | 'resisted' | 'immune';
      isPlayerHit?: boolean;
      label?: string;
    }
  | {
      type: 'enemy_killed';
      enemyType: EnemyType;
      x: number;
      y: number;
      z: number;
      score: number;
    }
  | {
      type: 'wave_started';
      wave: number;
      title: string;
      subtitle: string;
      tip: string;
    }
  | {
      type: 'wave_cleared';
      wave: number;
      bonus: number;
      repaired: number;
    }
  | {
      type: 'player_damaged';
      amount: number;
      hp: number;
      maxHp: number;
    }
  | {
      type: 'player_healed';
      amount: number;
      hp: number;
      maxHp: number;
    }
  | {
      type: 'game_over';
      victory: boolean;
      score: number;
      wave: number;
    };

export interface PlayerInputState {
  forward: number; // -1..1
  turn: number; // -1..1
  aimX: number;
  aimY: number;
  aimZ: number;
  aimTargetEnemyId: number | null;
}

export interface SimulationStats {
  score: number;
  kills: number;
  shotsFired: number;
  maxLoudness01: number;
  maxDbfs: number;
  easterEggsUsed: Record<EasterEggId, number>;
  weaponKills: Record<WeaponId, number>;
  elapsedTime: number;
}
