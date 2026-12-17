import { describe, expect, it } from 'vitest';
import {
  ARENA_OBSTACLES,
  CAMPAIGN_WAVES,
  COUNTER_MATRIX,
  ENEMIES,
  PLAYER_RADIUS,
  WEAPONS,
  computeLoudnessPower,
  getWaveSpec,
} from '../src/game/balance.ts';
import { calculateWeaponDamage, computeSplashFalloff } from '../src/game/combat.ts';

describe('Game Balance & Counter Matrix', () => {
  it('scales loudness power & VFX monotonically with voice volume', () => {
    const idle = computeLoudnessPower(0);
    const quiet = computeLoudnessPower(0.15);
    const medium = computeLoudnessPower(0.5);
    const loud = computeLoudnessPower(0.85);
    const max = computeLoudnessPower(1.0);

    expect(idle.powerMult).toBe(1.0);
    expect(quiet.powerMult).toBeGreaterThan(1.0);
    expect(medium.powerMult).toBeGreaterThan(quiet.powerMult);
    expect(loud.powerMult).toBeGreaterThan(medium.powerMult);
    expect(max.powerMult).toBeCloseTo(2.8, 2);

    expect(max.vfxScale).toBeGreaterThan(medium.vfxScale);
    expect(quiet.tier).toBe('whisper');
    expect(medium.tier).toBe('shout');
    expect(loud.tier).toBe('roar');
  });

  it('enforces rock-paper-scissors counters, drone immunity to HE/AP, and 0.5x halved non-counter damage', () => {
    // Drone: MG counters (2.4x), HE & AP are immune (0x), Flame halved (0.5x)
    expect(COUNTER_MATRIX.drone.mg).toBeGreaterThanOrEqual(2.0);
    expect(COUNTER_MATRIX.drone.he).toBe(0);
    expect(COUNTER_MATRIX.drone.ap).toBe(0);
    expect(COUNTER_MATRIX.drone.flame).toBe(0.5);

    // Infantry & Bunker: Flame & HE counter, MG & AP halved (0.5x)
    expect(COUNTER_MATRIX.infantry.flame).toBeGreaterThanOrEqual(2.0);
    expect(COUNTER_MATRIX.infantry.he).toBeGreaterThanOrEqual(1.6);
    expect(COUNTER_MATRIX.infantry.mg).toBe(0.5);
    expect(COUNTER_MATRIX.infantry.ap).toBe(0.5);

    expect(COUNTER_MATRIX.bunker.flame).toBeGreaterThanOrEqual(2.0);
    expect(COUNTER_MATRIX.bunker.he).toBeGreaterThanOrEqual(1.5);
    expect(COUNTER_MATRIX.bunker.mg).toBe(0.5);
    expect(COUNTER_MATRIX.bunker.ap).toBe(0.5);

    // Armored units: AP counters, all other weapons strictly halved (0.5x)
    for (const armored of ['apc', 'heavy_tank', 'boss_tank'] as const) {
      expect(COUNTER_MATRIX[armored].ap).toBeGreaterThanOrEqual(2.0);
      expect(COUNTER_MATRIX[armored].mg).toBe(0.5);
      expect(COUNTER_MATRIX[armored].flame).toBe(0.5);
      expect(COUNTER_MATRIX[armored].he).toBe(0.5);
    }

    // Flamethrower does not linger burn DoT after stopping
    expect(WEAPONS.flame.burnDuration).toBe(0);
    expect(WEAPONS.flame.burnDps).toBe(0);
  });

  it('returns 0 damage immune for HE/AP vs Drone and strictly higher damage for louder counter shouts', () => {
    const heVsDrone = calculateWeaponDamage({
      baseDamage: WEAPONS.he.baseDamage,
      weapon: 'he',
      enemyType: 'drone',
      loudness01: 1.0,
      overdriveActive: true,
    });
    const apVsDrone = calculateWeaponDamage({
      baseDamage: WEAPONS.ap.baseDamage,
      weapon: 'ap',
      enemyType: 'drone',
      loudness01: 1.0,
      overdriveActive: true,
    });
    expect(heVsDrone.finalDamage).toBe(0);
    expect(heVsDrone.effectiveness).toBe('immune');
    expect(apVsDrone.finalDamage).toBe(0);
    expect(apVsDrone.effectiveness).toBe('immune');

    const quietAp = calculateWeaponDamage({
      baseDamage: WEAPONS.ap.baseDamage,
      weapon: 'ap',
      enemyType: 'heavy_tank',
      loudness01: 0.15,
      overdriveActive: false,
    });
    const roarAp = calculateWeaponDamage({
      baseDamage: WEAPONS.ap.baseDamage,
      weapon: 'ap',
      enemyType: 'heavy_tank',
      loudness01: 0.95,
      overdriveActive: false,
    });
    const mgVsTank = calculateWeaponDamage({
      baseDamage: WEAPONS.mg.baseDamage,
      weapon: 'mg',
      enemyType: 'heavy_tank',
      loudness01: 0.95,
      overdriveActive: false,
    });

    expect(roarAp.finalDamage).toBeGreaterThan(quietAp.finalDamage * 1.9);
    expect(roarAp.effectiveness).toBe('counter');
    expect(mgVsTank.effectiveness).toBe('resisted');
    expect(roarAp.finalDamage).toBeGreaterThan(mgVsTank.finalDamage * 15);
  });

  it('applies smooth splash falloff from center to edge', () => {
    expect(computeSplashFalloff(0, 10)).toBeCloseTo(1.0, 4);
    expect(computeSplashFalloff(5, 10)).toBeGreaterThan(0.7);
    expect(computeSplashFalloff(9.9, 10)).toBeGreaterThanOrEqual(0.35);
    expect(computeSplashFalloff(10, 10)).toBe(0);
  });

  it('has escalating campaign and endless wave curves with valid enemies', () => {
    let prevTotalHp = 0;
    for (let w = 1; w <= CAMPAIGN_WAVES.length + 3; w++) {
      const spec = getWaveSpec(w);
      let waveHp = 0;
      for (const g of spec.groups) {
        const enemySpec = ENEMIES[g.type];
        expect(enemySpec).toBeDefined();
        expect(g.count).toBeGreaterThan(0);
        waveHp += enemySpec.maxHp * g.count;
      }
      expect(waveHp).toBeGreaterThan(0);
      if (w >= 3) {
        // Wave 2 is aerial teaching wave, from wave 3 onward total threat ramps up steadily
        expect(waveHp).toBeGreaterThanOrEqual(prevTotalHp * 0.95);
      }
      prevTotalHp = waveHp;
    }
  });

  it('keeps player spawn zone clear of all arena obstacles', () => {
    const spawnX = 0;
    const spawnZ = 6;
    for (const obs of ARENA_OBSTACLES) {
      const dist = Math.hypot(obs.x - spawnX, obs.z - spawnZ);
      expect(dist).toBeGreaterThan(obs.radius + PLAYER_RADIUS + 6);
    }
  });
});
