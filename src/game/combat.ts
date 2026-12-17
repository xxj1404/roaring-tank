import { COUNTER_MATRIX, computeLoudnessPower } from './balance.ts';
import type { EnemyType, WeaponId } from './types.ts';

export type EffectivenessTag = 'counter' | 'strong' | 'normal' | 'resisted' | 'immune';

export interface DamageResult {
  finalDamage: number;
  armorMultiplier: number;
  effectiveness: EffectivenessTag;
}

export function classifyEffectiveness(multiplier: number): EffectivenessTag {
  if (multiplier <= 0) return 'immune';
  if (multiplier >= 1.55) return 'counter';
  if (multiplier >= 1.2) return 'strong';
  if (multiplier <= 0.55) return 'resisted';
  return 'normal';
}

export function calculateWeaponDamage(params: {
  baseDamage: number;
  weapon: WeaponId;
  enemyType: EnemyType;
  loudness01: number;
  overdriveActive: boolean;
  splashFalloff?: number; // 1 = direct hit, 0.35..1 = edge splash
}): DamageResult {
  const { powerMult } = computeLoudnessPower(params.loudness01);
  const armorMultiplier = COUNTER_MATRIX[params.enemyType][params.weapon];
  if (armorMultiplier <= 0) {
    return {
      finalDamage: 0,
      armorMultiplier: 0,
      effectiveness: 'immune',
    };
  }
  const overdriveMult = params.overdriveActive ? 1.35 : 1.0;
  const falloff = params.splashFalloff ?? 1.0;
  const raw = params.baseDamage * powerMult * armorMultiplier * overdriveMult * falloff;
  return {
    finalDamage: Math.max(1, Math.round(raw)),
    armorMultiplier,
    effectiveness: classifyEffectiveness(armorMultiplier),
  };
}

export function calculateEasterEggDamage(params: {
  baseDamage: number;
  enemyType: EnemyType;
  loudness01: number;
  easterEgg: 'katon' | 'kamehameha' | 'excalibur';
}): DamageResult {
  const { powerMult } = computeLoudnessPower(Math.max(0.45, params.loudness01));
  let mult = 1.25;
  if (params.easterEgg === 'katon') {
    mult = params.enemyType === 'infantry' || params.enemyType === 'bunker' ? 1.85 : 1.25;
  } else if (params.easterEgg === 'kamehameha') {
    mult =
      params.enemyType === 'heavy_tank' ||
      params.enemyType === 'boss_tank' ||
      params.enemyType === 'apc'
        ? 1.65
        : 1.3;
  } else if (params.easterEgg === 'excalibur') {
    mult = params.enemyType === 'drone' ? 1.7 : 1.45;
  }
  const finalDamage = Math.max(1, Math.round(params.baseDamage * powerMult * mult));
  return {
    finalDamage,
    armorMultiplier: mult,
    effectiveness: classifyEffectiveness(mult),
  };
}

export function computeSplashFalloff(distance: number, radius: number): number {
  if (radius <= 0) return distance <= 0.1 ? 1 : 0;
  if (distance >= radius) return 0;
  const t = 1 - distance / radius;
  return 0.35 + 0.65 * Math.sqrt(t);
}
