import { describe, expect, it } from 'vitest';
import { GameSimulation } from '../src/game/simulation.ts';
import { ARENA_OBSTACLES, PLAYER_MAX_HP, PLAYER_RADIUS } from '../src/game/balance.ts';
import type { PlayerInputState } from '../src/game/types.ts';

const idleInput = (aimX = 0, aimZ = -20): PlayerInputState => ({
  forward: 0,
  turn: 0,
  aimX,
  aimY: 0,
  aimZ,
  aimTargetEnemyId: null,
});

describe('GameSimulation Headless Integration', () => {
  it('moves tank cleanly with WASD and blocks walking through arena obstacles', () => {
    const sim = new GameSimulation();
    sim.startNewGame('training');
    const startZ = sim.player.z;

    // Facing hullAngle = PI (-Z direction), forward=1 should decrease z
    for (let i = 0; i < 30; i++) {
      sim.step(0.033, { ...idleInput(), forward: 1 });
    }
    expect(sim.player.z).toBeLessThan(startZ - 8);

    // Push directly into an obstacle and verify tank never penetrates inside
    const obs = ARENA_OBSTACLES[0];
    sim.player.x = obs.x;
    sim.player.z = obs.z + obs.radius + PLAYER_RADIUS + 0.5;
    sim.player.hullAngle = Math.PI;
    for (let i = 0; i < 40; i++) {
      sim.step(0.033, { ...idleInput(), forward: 1 });
    }
    const dist = Math.hypot(sim.player.x - obs.x, sim.player.z - obs.z);
    expect(dist).toBeGreaterThanOrEqual(obs.radius + PLAYER_RADIUS - 0.05);
  });

  it('auto-tracks flying drones with MG ("哒哒哒") and destroys them rapidly', () => {
    const sim = new GameSimulation();
    sim.startNewGame('training');
    sim.enemies = [];
    const drone = sim.spawnEnemy('drone', 0, -16, true);
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.turretAngle = Math.PI; // facing -Z toward drone

    const input = idleInput(0, -16);
    for (let t = 0; t < 45; t++) {
      sim.handleVoiceCommand(
        { kind: 'weapon', weapon: 'mg', loudness01: 0.75, dbfs: -16, source: 'acoustic' },
        input,
      );
      sim.step(0.04, input);
    }

    expect(drone.alive).toBe(false);
    expect(sim.stats.weaponKills.mg).toBeGreaterThanOrEqual(1);
  });

  it('melts Infantry & Bunkers while spraying Flamethrower without lingering after-burn', () => {
    const sim = new GameSimulation();
    sim.startNewGame('training');
    sim.enemies = [];
    const bunker = sim.spawnEnemy('bunker', 0, -14, true);
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.turretAngle = Math.PI;

    const input = idleInput(0, -14);
    // Single flame spray deals immediate counter damage, then stops completely when player stops spraying!
    sim.handleVoiceCommand(
      { kind: 'weapon', weapon: 'flame', loudness01: 0.7, dbfs: -16, source: 'acoustic' },
      input,
    );
    const hpAfterSpray = bunker.hp;
    expect(hpAfterSpray).toBeLessThan(bunker.maxHp);
    expect(bunker.burnTimer).toBe(0);

    // Advance 3 seconds without firing -> HP must NOT keep ticking down!
    for (let i = 0; i < 60; i++) sim.step(0.05, input);
    expect(bunker.hp).toBe(hpAfterSpray);

    // Continued spraying destroys the bunker cleanly
    for (let i = 0; i < 25; i++) {
      sim.handleVoiceCommand(
        { kind: 'weapon', weapon: 'flame', loudness01: 0.8, dbfs: -14, source: 'acoustic' },
        input,
      );
      sim.step(0.05, input);
    }
    expect(bunker.alive).toBe(false);
  });

  it('deals 0 damage to flying Drones from HE explosions and AP shells', () => {
    const sim = new GameSimulation();
    sim.startNewGame('training');
    sim.enemies = [];
    const drone = sim.spawnEnemy('drone', 0, -16, true);
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.turretAngle = Math.PI;

    const input = idleInput(0, -16);
    sim.handleVoiceCommand(
      { kind: 'weapon', weapon: 'he', loudness01: 0.95, dbfs: -8, source: 'acoustic' },
      input,
    );
    sim.handleVoiceCommand(
      { kind: 'weapon', weapon: 'ap', loudness01: 0.95, dbfs: -8, source: 'acoustic' },
      input,
    );
    for (let i = 0; i < 40; i++) sim.step(0.04, input);

    expect(drone.alive).toBe(true);
    expect(drone.hp).toBe(drone.maxHp);
  });

  it('destroys Heavy Tank far more effectively with AP ("哔——") than non-counter MG', () => {
    const simAp = new GameSimulation();
    simAp.startNewGame('training');
    simAp.enemies = [];
    const tankA = simAp.spawnEnemy('heavy_tank', 0, -22, true);
    simAp.player.x = 0;
    simAp.player.z = 0;
    simAp.player.turretAngle = Math.PI;

    simAp.handleVoiceCommand(
      { kind: 'weapon', weapon: 'ap', loudness01: 0.85, dbfs: -12, source: 'acoustic' },
      idleInput(0, -22),
    );
    for (let i = 0; i < 20; i++) simAp.step(0.03, idleInput(0, -22));
    const apDmgDealt = tankA.maxHp - Math.max(0, tankA.hp);

    const simMg = new GameSimulation();
    simMg.startNewGame('training');
    simMg.enemies = [];
    const tankB = simMg.spawnEnemy('heavy_tank', 0, -22, true);
    simMg.player.x = 0;
    simMg.player.z = 0;
    simMg.player.turretAngle = Math.PI;

    simMg.handleVoiceCommand(
      { kind: 'weapon', weapon: 'mg', loudness01: 0.85, dbfs: -12, source: 'acoustic' },
      idleInput(0, -22),
    );
    for (let i = 0; i < 20; i++) simMg.step(0.03, idleInput(0, -22));
    const mgDmgDealt = tankB.maxHp - Math.max(0, tankB.hp);

    expect(apDmgDealt).toBeGreaterThan(350);
    expect(apDmgDealt).toBeGreaterThan(mgDmgDealt * 5);
  });

  it('fires Katon Great Fireball & Kamehameha Easter Eggs and enforces cooldowns', () => {
    const sim = new GameSimulation();
    sim.startNewGame('campaign');
    sim.enemies = [];
    const bunker = sim.spawnEnemy('bunker', 0, -18, false);
    const inf = sim.spawnEnemy('infantry', 1, -15, false);
    sim.player.x = 0;
    sim.player.z = 0;
    sim.player.turretAngle = Math.PI;

    const first = sim.handleVoiceCommand(
      { kind: 'easter_egg', easterEgg: 'katon', loudness01: 0.9, dbfs: -10, source: 'speech' },
      idleInput(0, -18),
    );
    // Immediate repeat must be blocked by cooldown
    const second = sim.handleVoiceCommand(
      { kind: 'easter_egg', easterEgg: 'katon', loudness01: 0.9, dbfs: -10, source: 'speech' },
      idleInput(0, -18),
    );

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(sim.stats.easterEggsUsed.katon).toBe(1);

    for (let i = 0; i < 45; i++) sim.step(0.04, idleInput(0, -18));
    expect(inf.alive).toBe(false);
    expect(bunker.alive).toBe(false);
  });

  it('auto-respawns destroyed dummies in Training Range and resets cleanly on restart', () => {
    const sim = new GameSimulation();
    sim.startNewGame('training');
    const initialCount = sim.enemies.length;
    expect(initialCount).toBeGreaterThanOrEqual(8);

    // Destroy one dummy via Kamehameha
    const target = sim.enemies.find((e) => e.type === 'infantry')!;
    sim.player.turretAngle = Math.atan2(target.x - sim.player.x, target.z - sim.player.z);
    sim.handleVoiceCommand(
      { kind: 'easter_egg', easterEgg: 'kamehameha', loudness01: 0.9, dbfs: -10, source: 'speech' },
      idleInput(target.x, target.z),
    );
    sim.step(0.05, idleInput());
    expect(sim.enemies.length).toBeLessThan(initialCount);

    // Advance 3.5 seconds -> destroyed dummies should respawn!
    for (let i = 0; i < 75; i++) sim.step(0.05, idleInput());
    expect(sim.enemies.length).toBe(initialCount);

    // Restart cleanly
    sim.startNewGame('campaign');
    expect(sim.player.hp).toBe(PLAYER_MAX_HP);
    expect(sim.stats.score).toBe(0);
    expect(sim.stats.kills).toBe(0);
    expect(sim.currentWave).toBe(1);
    expect(sim.projectiles.length).toBe(0);
  });
});
