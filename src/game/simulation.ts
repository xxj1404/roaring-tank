import { updateEnemyAI, rotateToward } from './ai.ts';
import {
  ARENA_HALF_SIZE,
  ARENA_OBSTACLES,
  CAMPAIGN_WAVES,
  EASTER_EGGS,
  ENEMIES,
  PLAYER_FORWARD_SPEED,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  PLAYER_REVERSE_SPEED,
  PLAYER_TURRET_SLEW_SPEED,
  PLAYER_TURN_SPEED,
  REPAIR_PICKUP_HEAL,
  WAVE_REPAIR_AMOUNT,
  WEAPONS,
  computeLoudnessPower,
  getWaveSpec,
} from './balance.ts';
import {
  calculateEasterEggDamage,
  calculateWeaponDamage,
  computeSplashFalloff,
} from './combat.ts';
import type {
  EasterEggId,
  EnemyEntity,
  EnemyType,
  GameEvent,
  GameMode,
  Obstacle,
  PlayerInputState,
  PlayerTankState,
  ProjectileEntity,
  RepairPickup,
  SimulationStats,
  VoiceCommand,
  WeaponId,
} from './types.ts';

interface PendingSpawn {
  type: EnemyType;
  triggerTime: number;
}

interface DummyRespawn {
  type: EnemyType;
  x: number;
  z: number;
  respawnAt: number;
}

export class GameSimulation {
  public mode: GameMode = 'campaign';
  public obstacles: Obstacle[] = ARENA_OBSTACLES;
  public player: PlayerTankState;
  public enemies: EnemyEntity[] = [];
  public projectiles: ProjectileEntity[] = [];
  public pickups: RepairPickup[] = [];
  public stats: SimulationStats;

  public currentWave = 0;
  public totalCampaignWaves = CAMPAIGN_WAVES.length;
  public endlessUnlocked = false;
  public endlessMode = false;
  public isVictory = false;
  public isGameOver = false;
  public betweenWaveTimer = 0;
  public hitStopTimer = 0;

  private nextEntityId = 1;
  private pendingSpawns: PendingSpawn[] = [];
  private waveElapsed = 0;
  private dummyRespawns: DummyRespawn[] = [];
  private eventQueue: GameEvent[] = [];

  constructor() {
    this.player = this.createInitialPlayer();
    this.stats = this.createInitialStats();
  }

  private createInitialPlayer(): PlayerTankState {
    return {
      x: 0,
      z: 6,
      vx: 0,
      vz: 0,
      hullAngle: Math.PI, // facing -Z initially
      turretAngle: Math.PI,
      barrelPitch: 0,
      barrelRecoil: 0,
      hp: PLAYER_MAX_HP,
      maxHp: PLAYER_MAX_HP,
      speed: PLAYER_FORWARD_SPEED,
      turnSpeed: PLAYER_TURN_SPEED,
      weaponCooldowns: { mg: 0, flame: 0, he: 0, ap: 0 },
      easterEggCooldowns: { katon: 0, kamehameha: 0, excalibur: 0, waaagh: 0 },
      overdriveTimer: 0,
      lastWeapon: 'he',
      hitFlashTimer: 0,
      trackDistance: 0,
    };
  }

  private createInitialStats(): SimulationStats {
    return {
      score: 0,
      kills: 0,
      shotsFired: 0,
      maxLoudness01: 0,
      maxDbfs: -60,
      easterEggsUsed: { katon: 0, kamehameha: 0, excalibur: 0, waaagh: 0 },
      weaponKills: { mg: 0, flame: 0, he: 0, ap: 0 },
      elapsedTime: 0,
    };
  }

  public startNewGame(mode: GameMode): void {
    this.mode = mode;
    this.player = this.createInitialPlayer();
    this.stats = this.createInitialStats();
    this.enemies = [];
    this.projectiles = [];
    this.pickups = [];
    this.pendingSpawns = [];
    this.dummyRespawns = [];
    this.eventQueue = [];
    this.currentWave = 0;
    this.endlessUnlocked = false;
    this.endlessMode = false;
    this.isVictory = false;
    this.isGameOver = false;
    this.betweenWaveTimer = 0;
    this.hitStopTimer = 0;
    this.waveElapsed = 0;

    if (mode === 'campaign') {
      this.startWave(1);
    } else {
      this.setupTrainingRange();
    }
  }

  public continueEndless(): void {
    this.isVictory = false;
    this.endlessMode = true;
    this.startWave(this.currentWave + 1);
  }

  /**
   * Training Range ("试音靶场"): places one clear target group of each armor archetype
   * so players can test every vocalization & Easter Egg safely with instant feedback.
   */
  private setupTrainingRange(): void {
    const layout: Array<{ type: EnemyType; x: number; z: number }> = [
      // Left-front: Infantry squad (test Flamethrower "呼——" & HE "BOOM")
      { type: 'infantry', x: -16, z: -12 },
      { type: 'infantry', x: -13, z: -14 },
      { type: 'infantry', x: -18, z: -15 },
      // Left-mid: Concrete Bunker (test Flamethrower 2.3x!)
      { type: 'bunker', x: -20, z: -4 },
      // Center-front aerial: Drones (test MG "哒哒哒" 2.4x!)
      { type: 'drone', x: -5, z: -18 },
      { type: 'drone', x: 5, z: -18 },
      // Right-front: Armored APC & Heavy Tank (test AP "Xiu-Doom" 2.4x!)
      { type: 'apc', x: 16, z: -12 },
      { type: 'heavy_tank', x: 20, z: -2 },
    ];
    for (const item of layout) {
      this.spawnEnemy(item.type, item.x, item.z, true);
    }
    this.eventQueue.push({
      type: 'wave_started',
      wave: 0,
      title: '试音靶场 · 自由演练',
      subtitle: '靶标不会主动击毁你，被摧毁 3 秒后自动刷新！尽情喊出各种武器与彩蛋！',
      tip: '左前方：步兵/暗堡(呼——喷火) | 正上方：无人机(哒哒哒) | 右前方：重坦(高音哔——/Biu)',
    });
  }

  public startWave(waveNum: number): void {
    this.currentWave = waveNum;
    this.waveElapsed = 0;
    this.pendingSpawns = [];
    const spec = getWaveSpec(waveNum);

    for (const grp of spec.groups) {
      for (let i = 0; i < grp.count; i++) {
        this.pendingSpawns.push({
          type: grp.type,
          triggerTime: grp.delay + i * grp.spacing,
        });
      }
    }

    this.eventQueue.push({
      type: 'wave_started',
      wave: spec.wave,
      title: spec.title,
      subtitle: spec.subtitle,
      tip: spec.tip,
    });
  }

  public drainEvents(): GameEvent[] {
    if (this.eventQueue.length === 0) return [];
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }

  public getRemainingEnemyCount(): number {
    let alive = 0;
    for (const e of this.enemies) {
      if (e.alive) alive++;
    }
    return alive + this.pendingSpawns.length;
  }

  /**
   * Handle a voice or assist firing command. Returns true if fired.
   */
  public handleVoiceCommand(cmd: VoiceCommand, input: PlayerInputState): boolean {
    if (this.isGameOver || this.isVictory) return false;

    if (cmd.loudness01 > this.stats.maxLoudness01) {
      this.stats.maxLoudness01 = cmd.loudness01;
    }
    if (cmd.dbfs > this.stats.maxDbfs) {
      this.stats.maxDbfs = cmd.dbfs;
    }

    if (cmd.kind === 'easter_egg' && cmd.easterEgg) {
      return this.tryTriggerEasterEgg(cmd.easterEgg, cmd.loudness01);
    }
    if (cmd.kind === 'weapon' && cmd.weapon) {
      return this.tryFireWeapon(cmd.weapon, cmd.loudness01, input);
    }
    return false;
  }

  private tryFireWeapon(weapon: WeaponId, loudness01: number, input: PlayerInputState): boolean {
    if (this.player.weaponCooldowns[weapon] > 0) return false;

    const spec = WEAPONS[weapon];
    const { powerMult, vfxScale, tier } = computeLoudnessPower(loudness01);
    const cdMult = this.player.overdriveTimer > 0 ? 0.55 : 1.0;

    this.player.weaponCooldowns[weapon] = spec.cooldown * cdMult;
    this.player.lastWeapon = weapon;
    this.player.barrelRecoil = Math.min(0.85, this.player.barrelRecoil + spec.recoil * vfxScale * 0.7);
    this.stats.shotsFired++;

    const muzzleLen = 3.1;
    const sinT = Math.sin(this.player.turretAngle);
    const cosT = Math.cos(this.player.turretAngle);
    const muzzleX = this.player.x + sinT * muzzleLen;
    const muzzleY = 1.95;
    const muzzleZ = this.player.z + cosT * muzzleLen;

    // Direction vector: MG auto-elevates smoothly toward airborne drones near the aim line!
    let dirX = sinT;
    let dirY = 0;
    let dirZ = cosT;

    if (weapon === 'mg') {
      const targetDrone = this.findAntiAirAssistTarget(input);
      if (targetDrone) {
        const dx = targetDrone.x - muzzleX;
        const dy = targetDrone.y - muzzleY;
        const dz = targetDrone.z - muzzleZ;
        const d = Math.hypot(dx, dy, dz) || 1;
        dirX = dx / d;
        dirY = dy / d;
        dirZ = dz / d;
        this.player.barrelPitch = Math.asin(Math.max(-0.2, Math.min(0.65, dirY)));
      } else {
        this.player.barrelPitch *= 0.7;
      }

      // Spawn 3-round rapid tracer burst (slightly staggered in spread)
      for (let i = 0; i < spec.burstCount; i++) {
        const spread = (i - 1) * (0.022 / Math.max(0.8, vfxScale * 0.75));
        const cosS = Math.cos(spread);
        const sinS = Math.sin(spread);
        const rx = dirX * cosS - dirZ * sinS;
        const rz = dirX * sinS + dirZ * cosS;
        const offsetDist = i * 1.15;
        this.projectiles.push({
          id: this.nextEntityId++,
          fromPlayer: true,
          weapon: 'mg',
          x: muzzleX + rx * offsetDist,
          y: muzzleY + dirY * offsetDist,
          z: muzzleZ + rz * offsetDist,
          vx: rx * spec.projectileSpeed,
          vy: dirY * spec.projectileSpeed,
          vz: rz * spec.projectileSpeed,
          damage: spec.baseDamage,
          loudness01,
          powerMult,
          vfxScale,
          splashRadius: 0,
          pierceLeft: 1,
          hitIds: new Set(),
          age: 0,
          maxAge: spec.range / spec.projectileSpeed,
          radius: 0.65 + loudness01 * 0.35,
          alive: true,
        });
      }
    } else if (weapon === 'flame') {
      // Instant cone fire damage + burn DoT! Scales reach & cone width with voice loudness!
      const effectiveRange = spec.range * (0.88 + loudness01 * 0.42); // up to ~32.5m when roaring!
      const halfCone = spec.coneAngleRad * (0.9 + loudness01 * 0.28);
      const cosLimit = Math.cos(halfCone);

      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const ex = enemy.x - muzzleX;
        const ez = enemy.z - muzzleZ;
        const horizDist = Math.hypot(ex, ez);
        if (horizDist > effectiveRange + enemy.radius) continue;
        // Flamethrower is ground-hugging, low effectiveness on high drones
        if (enemy.y > 4.5 && horizDist > 12) continue;

        const dot = horizDist > 0.01 ? (ex * sinT + ez * cosT) / horizDist : 1;
        if (dot >= cosLimit || horizDist < enemy.radius + 2.2) {
          const dmgRes = calculateWeaponDamage({
            baseDamage: spec.baseDamage,
            weapon: 'flame',
            enemyType: enemy.type,
            loudness01,
            overdriveActive: this.player.overdriveTimer > 0,
          });
          this.applyDamageToEnemy(enemy, dmgRes.finalDamage, dmgRes.armorMultiplier, dmgRes.effectiveness, 'flame');
          // Only apply burn DoT if configured (flamethrower now burns strictly while spraying!)
          if (spec.burnDuration > 0 && spec.burnDps > 0) {
            enemy.burnTimer = Math.max(enemy.burnTimer, spec.burnDuration);
            enemy.burnDps = Math.max(enemy.burnDps, spec.burnDps * powerMult);
          }
        }
      }
    } else if (weapon === 'he') {
      // Arced explosive shell with huge volume-scaled blast radius!
      const distToAim = Math.max(
        10,
        Math.min(spec.range, Math.hypot(input.aimX - muzzleX, input.aimZ - muzzleZ)),
      );
      const flightTime = distToAim / spec.projectileSpeed;
      const gravity = 16;
      const vy = (0.3 - muzzleY + 0.5 * gravity * flightTime * flightTime) / Math.max(0.15, flightTime);
      this.projectiles.push({
        id: this.nextEntityId++,
        fromPlayer: true,
        weapon: 'he',
        x: muzzleX,
        y: muzzleY,
        z: muzzleZ,
        vx: sinT * spec.projectileSpeed,
        vy: Math.max(-2, Math.min(18, vy)),
        vz: cosT * spec.projectileSpeed,
        damage: spec.baseDamage,
        loudness01,
        powerMult,
        vfxScale,
        splashRadius: spec.splashRadius * (0.85 + loudness01 * 0.6), // up to 12.8m!
        pierceLeft: 1,
        hitIds: new Set(),
        age: 0,
        maxAge: 2.2,
        radius: 0.7,
        alive: true,
      });
    } else if (weapon === 'ap') {
      // Hyper-velocity armor-piercing sabot round (pierces up to 2 targets + dramatic rail trail!)
      this.projectiles.push({
        id: this.nextEntityId++,
        fromPlayer: true,
        weapon: 'ap',
        x: muzzleX,
        y: muzzleY,
        z: muzzleZ,
        vx: sinT * spec.projectileSpeed,
        vy: 0,
        vz: cosT * spec.projectileSpeed,
        damage: spec.baseDamage,
        loudness01,
        powerMult,
        vfxScale,
        splashRadius: spec.splashRadius * (0.9 + loudness01 * 0.3),
        pierceLeft: spec.pierceCount + (loudness01 >= 0.7 ? 1 : 0),
        hitIds: new Set(),
        age: 0,
        maxAge: spec.range / spec.projectileSpeed,
        radius: 0.85,
        alive: true,
      });
    }

    this.eventQueue.push({
      type: 'weapon_fired',
      weapon,
      x: muzzleX,
      y: muzzleY,
      z: muzzleZ,
      dirX,
      dirY,
      dirZ,
      loudness01,
      powerMult,
      vfxScale,
      tier,
    });
    return true;
  }

  private tryTriggerEasterEgg(id: EasterEggId, loudness01: number): boolean {
    if (this.player.easterEggCooldowns[id] > 0) return false;
    const spec = EASTER_EGGS[id];
    const effectiveLoudness = Math.max(0.55, loudness01);
    const { powerMult, vfxScale } = computeLoudnessPower(effectiveLoudness);

    this.player.easterEggCooldowns[id] = this.mode === 'training' ? 2.5 : spec.cooldown;
    this.stats.easterEggsUsed[id]++;
    this.player.barrelRecoil = 0.85;

    const sinT = Math.sin(this.player.turretAngle);
    const cosT = Math.cos(this.player.turretAngle);
    const muzzleX = this.player.x + sinT * 3.4;
    const muzzleY = 2.2;
    const muzzleZ = this.player.z + cosT * 3.4;

    if (id === 'katon') {
      // Launch colossal blazing Great Fireball projectile that rolls forward scorching everything!
      const speed = 28;
      this.projectiles.push({
        id: this.nextEntityId++,
        fromPlayer: true,
        easterEgg: 'katon',
        x: muzzleX,
        y: 2.8,
        z: muzzleZ,
        vx: sinT * speed,
        vy: 0,
        vz: cosT * speed,
        damage: spec.baseDamage,
        loudness01: effectiveLoudness,
        powerMult,
        vfxScale: vfxScale * 1.25,
        splashRadius: spec.radius * (0.9 + effectiveLoudness * 0.45),
        pierceLeft: 99,
        hitIds: new Set(),
        age: 0,
        maxAge: spec.range / speed,
        radius: 3.4 * (0.9 + effectiveLoudness * 0.35),
        alive: true,
      });
    } else if (id === 'kamehameha') {
      // Instant piercing azure plasma beam across 86m!
      const endX = muzzleX + sinT * spec.range;
      const endZ = muzzleZ + cosT * spec.range;
      const beamHalfWidth = spec.radius * (0.85 + effectiveLoudness * 0.45);
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const proj = (enemy.x - muzzleX) * sinT + (enemy.z - muzzleZ) * cosT;
        if (proj < -1 || proj > spec.range) continue;
        const perp = Math.abs((enemy.x - muzzleX) * cosT - (enemy.z - muzzleZ) * sinT);
        if (perp <= beamHalfWidth + enemy.radius) {
          const res = calculateEasterEggDamage({
            baseDamage: spec.baseDamage,
            enemyType: enemy.type,
            loudness01: effectiveLoudness,
            easterEgg: 'kamehameha',
          });
          this.applyDamageToEnemy(
            enemy,
            res.finalDamage,
            res.armorMultiplier,
            res.effectiveness,
            undefined,
            '龟派气功!',
          );
        }
      }
      this.eventQueue.push({
        type: 'beam_vfx',
        kind: 'kamehameha',
        fromX: muzzleX,
        fromY: muzzleY,
        fromZ: muzzleZ,
        toX: endX,
        toY: muzzleY,
        toZ: endZ,
        width: beamHalfWidth * 1.4,
        colorHex: spec.accentHex,
        intensity: vfxScale,
      });
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.06);
    } else if (id === 'excalibur') {
      // Sweeping golden cone wave hitting ground AND air units!
      const range = spec.range * (0.9 + effectiveLoudness * 0.25);
      const halfAngle = 0.52; // ~60 deg total holy fan
      const cosLimit = Math.cos(halfAngle);
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const ex = enemy.x - muzzleX;
        const ez = enemy.z - muzzleZ;
        const d = Math.hypot(ex, ez);
        if (d > range + enemy.radius) continue;
        const dot = d > 0.01 ? (ex * sinT + ez * cosT) / d : 1;
        if (dot >= cosLimit || d < 4) {
          const res = calculateEasterEggDamage({
            baseDamage: spec.baseDamage,
            enemyType: enemy.type,
            loudness01: effectiveLoudness,
            easterEgg: 'excalibur',
          });
          this.applyDamageToEnemy(
            enemy,
            res.finalDamage,
            res.armorMultiplier,
            res.effectiveness,
            undefined,
            'EXCALIBUR!',
          );
        }
      }
      this.eventQueue.push({
        type: 'beam_vfx',
        kind: 'excalibur',
        fromX: muzzleX,
        fromY: 1.5,
        fromZ: muzzleZ,
        toX: muzzleX + sinT * range,
        toY: 4.0,
        toZ: muzzleZ + cosT * range,
        width: 9.5 * vfxScale,
        colorHex: spec.accentHex,
        intensity: vfxScale,
      });
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.06);
    } else if (id === 'waaagh') {
      // Battle Roar Overdrive: heal + 5s speed/damage/cooldown boost!
      this.player.overdriveTimer = 5.5;
      const heal = 30;
      const prev = this.player.hp;
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
      const gained = this.player.hp - prev;
      if (gained > 0) {
        this.eventQueue.push({
          type: 'player_healed',
          amount: gained,
          hp: this.player.hp,
          maxHp: this.player.maxHp,
        });
      }
      this.eventQueue.push({
        type: 'explosion',
        x: this.player.x,
        y: 1.8,
        z: this.player.z,
        radius: 12,
        colorHex: spec.accentHex,
        intensity: 1.3,
        kind: 'excalibur',
      });
    }

    this.eventQueue.push({
      type: 'easter_egg_triggered',
      easterEgg: id,
      x: muzzleX,
      y: muzzleY,
      z: muzzleZ,
      dirX: sinT,
      dirZ: cosT,
      loudness01: effectiveLoudness,
      powerMult,
      vfxScale,
    });
    return true;
  }

  private findAntiAirAssistTarget(input: PlayerInputState): EnemyEntity | null {
    // Prefer explicitly hovered enemy if flying
    if (input.aimTargetEnemyId !== null) {
      const hovered = this.enemies.find(
        (e) => e.alive && e.id === input.aimTargetEnemyId && ENEMIES[e.type].isFlying,
      );
      if (hovered) return hovered;
    }

    // Otherwise find flying enemy closest to the turret aim line within 22 degrees
    const sinT = Math.sin(this.player.turretAngle);
    const cosT = Math.cos(this.player.turretAngle);
    let best: EnemyEntity | null = null;
    let bestScore = Infinity;

    for (const e of this.enemies) {
      if (!e.alive || !ENEMIES[e.type].isFlying) continue;
      const dx = e.x - this.player.x;
      const dz = e.z - this.player.z;
      const dist = Math.hypot(dx, dz);
      if (dist > WEAPONS.mg.range || dist < 1) continue;
      const dot = (dx * sinT + dz * cosT) / dist;
      if (dot < Math.cos(0.36)) continue; // ~20.6 degree AA tracking cone
      const angularErr = 1 - dot;
      const score = angularErr * 100 + dist * 0.25;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  /**
   * Main simulation step. Clamped dt, deterministic structure.
   */
  public step(rawDt: number, input: PlayerInputState): void {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    if (this.isGameOver || this.isVictory) return;

    // Brief hit-stop slows simulation without freezing timers
    let simDt = dt;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      simDt = dt * 0.12;
    }

    this.stats.elapsedTime += simDt;
    this.updatePlayer(simDt, input);
    this.updateSpawns(simDt);
    this.updateEnemies(simDt);
    this.updateProjectiles(simDt);
    this.updatePickups(simDt);
    this.checkWaveCompletion(simDt);
  }

  private updatePlayer(dt: number, input: PlayerInputState): void {
    const p = this.player;
    const speedBoost = p.overdriveTimer > 0 ? 1.35 : 1.0;

    if (p.overdriveTimer > 0) p.overdriveTimer = Math.max(0, p.overdriveTimer - dt);
    if (p.hitFlashTimer > 0) p.hitFlashTimer = Math.max(0, p.hitFlashTimer - dt);
    p.barrelRecoil = Math.max(0, p.barrelRecoil - dt * 2.8);
    p.barrelPitch *= Math.max(0, 1 - dt * 2.5);

    for (const w of ['mg', 'flame', 'he', 'ap'] as WeaponId[]) {
      if (p.weaponCooldowns[w] > 0) p.weaponCooldowns[w] = Math.max(0, p.weaponCooldowns[w] - dt);
    }
    for (const e of ['katon', 'kamehameha', 'excalibur', 'waaagh'] as EasterEggId[]) {
      if (p.easterEggCooldowns[e] > 0) {
        p.easterEggCooldowns[e] = Math.max(0, p.easterEggCooldowns[e] - dt);
      }
    }

    // Hull turn & movement
    p.hullAngle -= input.turn * p.turnSpeed * dt;
    const moveSpd =
      input.forward >= 0
        ? input.forward * PLAYER_FORWARD_SPEED * speedBoost
        : input.forward * PLAYER_REVERSE_SPEED * speedBoost;
    const targetVx = Math.sin(p.hullAngle) * moveSpd;
    const targetVz = Math.cos(p.hullAngle) * moveSpd;
    p.vx += (targetVx - p.vx) * Math.min(1, dt * 10);
    p.vz += (targetVz - p.vz) * Math.min(1, dt * 10);
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.trackDistance += Math.hypot(p.vx, p.vz) * dt * (input.forward < -0.1 ? -1 : 1);

    // Arena boundary clamp
    const bound = ARENA_HALF_SIZE - PLAYER_RADIUS - 0.5;
    p.x = Math.max(-bound, Math.min(bound, p.x));
    p.z = Math.max(-bound, Math.min(bound, p.z));

    // Resolve obstacle collisions smoothly
    for (const obs of this.obstacles) {
      const dx = p.x - obs.x;
      const dz = p.z - obs.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const minD = obs.radius + PLAYER_RADIUS;
      if (d < minD) {
        p.x = obs.x + (dx / d) * minD;
        p.z = obs.z + (dz / d) * minD;
      }
    }

    // Turret tracks aim point smoothly
    const aimDx = input.aimX - p.x;
    const aimDz = input.aimZ - p.z;
    if (aimDx * aimDx + aimDz * aimDz > 0.2) {
      const desiredTurret = Math.atan2(aimDx, aimDz);
      p.turretAngle = rotateToward(p.turretAngle, desiredTurret, PLAYER_TURRET_SLEW_SPEED * dt);
    }
  }

  private updateSpawns(dt: number): void {
    if (this.mode === 'training') {
      for (let i = this.dummyRespawns.length - 1; i >= 0; i--) {
        const d = this.dummyRespawns[i];
        if (this.stats.elapsedTime >= d.respawnAt) {
          this.spawnEnemy(d.type, d.x, d.z, true);
          this.dummyRespawns.splice(i, 1);
        }
      }
      return;
    }

    if (this.betweenWaveTimer > 0) {
      this.betweenWaveTimer -= dt;
      if (this.betweenWaveTimer <= 0) {
        this.startWave(this.currentWave + 1);
      }
      return;
    }

    this.waveElapsed += dt;
    for (let i = this.pendingSpawns.length - 1; i >= 0; i--) {
      if (this.waveElapsed >= this.pendingSpawns[i].triggerTime) {
        const item = this.pendingSpawns[i];
        this.pendingSpawns.splice(i, 1);
        const pos = this.pickSpawnPosition(item.type);
        this.spawnEnemy(item.type, pos.x, pos.z, false);
      }
    }
  }

  private pickSpawnPosition(type: EnemyType): { x: number; z: number } {
    const spec = ENEMIES[type];
    if (spec.isStatic) {
      // Bunkers spawn at tactical mid-perimeter spots not too close to player or obstacles
      const candidates = [
        { x: -28, z: -30 },
        { x: 28, z: -28 },
        { x: -30, z: 28 },
        { x: 30, z: 26 },
        { x: 0, z: -38 },
        { x: 38, z: 8 },
        { x: -38, z: -8 },
      ];
      const shuffled = [...candidates].sort(() => Math.random() - 0.5);
      for (const c of shuffled) {
        const distPlayer = Math.hypot(c.x - this.player.x, c.z - this.player.z);
        const occupied = this.enemies.some(
          (e) => e.alive && Math.hypot(e.x - c.x, e.z - c.z) < 9,
        );
        if (distPlayer > 18 && !occupied) return c;
      }
      return { x: 0, z: -38 };
    }

    // Mobile & aerial units spawn around arena perimeter away from player
    for (let attempt = 0; attempt < 16; attempt++) {
      const side = Math.floor(Math.random() * 4);
      const edge = ARENA_HALF_SIZE - 4;
      const spread = (Math.random() * 2 - 1) * (edge - 6);
      const x = side === 0 ? -edge : side === 1 ? edge : spread;
      const z = side === 2 ? -edge : side === 3 ? edge : spread;
      if (Math.hypot(x - this.player.x, z - this.player.z) >= 26) {
        return { x, z };
      }
    }
    return { x: 0, z: -(ARENA_HALF_SIZE - 5) };
  }

  public spawnEnemy(type: EnemyType, x: number, z: number, isDummy: boolean): EnemyEntity {
    const spec = ENEMIES[type];
    // Endless gentle HP growth (1.13x per wave past wave 6)
    const endlessScale =
      this.mode === 'campaign' && this.currentWave > CAMPAIGN_WAVES.length
        ? Math.pow(1.13, this.currentWave - CAMPAIGN_WAVES.length)
        : 1.0;
    const maxHp = Math.round(spec.maxHp * endlessScale);

    const entity: EnemyEntity = {
      id: this.nextEntityId++,
      type,
      x,
      y: spec.altitude,
      z,
      vx: 0,
      vz: 0,
      facing: Math.atan2(this.player.x - x, this.player.z - z),
      turretAngle: Math.atan2(this.player.x - x, this.player.z - z),
      hp: maxHp,
      maxHp,
      radius: spec.radius,
      aiState: spec.isFlying ? 'orbit' : spec.isStatic ? 'engage' : 'advance',
      stateTimer: 0,
      attackTimer: 0.9 + Math.random() * 1.1,
      telegraphTimer: 0,
      burnTimer: 0,
      burnDps: 0,
      hitFlashTimer: 0,
      orbitDir: Math.random() < 0.5 ? 1 : -1,
      reinforceTimer: 12 + Math.random() * 4,
      animPhase: Math.random() * Math.PI * 2,
      isDummy,
      spawnPos: { x, z },
      alive: true,
    };
    this.enemies.push(entity);
    return entity;
  }

  private updateEnemies(dt: number): void {
    const activeInfantry = this.enemies.filter((e) => e.alive && e.type === 'infantry').length;
    let extraInfantrySpawned = 0;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;

      // Burn DoT from flamethrower / Katon fireball
      if (enemy.burnTimer > 0) {
        enemy.burnTimer = Math.max(0, enemy.burnTimer - dt);
        const burnTick = enemy.burnDps * dt;
        enemy.hp -= burnTick;
        if (enemy.hp <= 0) {
          this.killEnemy(enemy, 'flame');
          continue;
        }
      }

      updateEnemyAI(
        enemy,
        this.player,
        this.enemies,
        this.obstacles,
        dt,
        (req) => this.spawnEnemyProjectile(req.enemy, req.targetX, req.targetY, req.targetZ),
        (req) => {
          // Cap bunker reinforcements so field never floods
          if (activeInfantry + extraInfantrySpawned < 14) {
            extraInfantrySpawned++;
            const ang = Math.random() * Math.PI * 2;
            this.spawnEnemy(
              'infantry',
              req.bunker.x + Math.cos(ang) * 4.2,
              req.bunker.z + Math.sin(ang) * 4.2,
              false,
            );
          }
        },
      );
    }

    // Prune dead enemies
    this.enemies = this.enemies.filter((e) => e.alive);
  }

  private spawnEnemyProjectile(
    enemy: EnemyEntity,
    targetX: number,
    targetY: number,
    targetZ: number,
  ): void {
    const spec = ENEMIES[enemy.type];
    const startY = spec.isFlying ? enemy.y - 0.3 : enemy.type === 'bunker' ? 1.8 : 1.5;
    const dx = targetX - enemy.x;
    const dy = targetY - startY;
    const dz = targetZ - enemy.z;
    const d = Math.hypot(dx, dy, dz) || 1;

    this.projectiles.push({
      id: this.nextEntityId++,
      fromPlayer: false,
      x: enemy.x + (dx / d) * (enemy.radius + 0.6),
      y: startY,
      z: enemy.z + (dz / d) * (enemy.radius + 0.6),
      vx: (dx / d) * spec.projectileSpeed,
      vy: (dy / d) * spec.projectileSpeed,
      vz: (dz / d) * spec.projectileSpeed,
      damage: spec.attackDamage,
      loudness01: 0,
      powerMult: 1,
      vfxScale: enemy.type === 'heavy_tank' || enemy.type === 'boss_tank' ? 1.5 : 0.85,
      splashRadius: enemy.type === 'heavy_tank' || enemy.type === 'boss_tank' ? 3.0 : 0,
      pierceLeft: 1,
      hitIds: new Set(),
      age: 0,
      maxAge: 2.6,
      radius: enemy.type === 'heavy_tank' || enemy.type === 'boss_tank' ? 0.65 : 0.4,
      alive: true,
    });
  }

  private updateProjectiles(dt: number): void {
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        if (p.fromPlayer && (p.weapon === 'he' || p.easterEgg === 'katon')) {
          this.detonateProjectile(p);
        }
        p.alive = false;
        continue;
      }

      if (p.fromPlayer && p.weapon === 'he') {
        p.vy -= 16 * dt; // parabolic arc
      }

      const prevX = p.x;
      const prevZ = p.z;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      // Ground impact
      if (p.y <= 0.25 && p.easterEgg !== 'katon') {
        if (p.fromPlayer && p.weapon === 'he') {
          this.detonateProjectile(p);
        } else if (!p.fromPlayer && p.splashRadius > 0) {
          this.checkEnemySplashOnPlayer(p);
        }
        p.alive = false;
        continue;
      }

      // Obstacle impact (Katon fireball burns right over low cover; flying shots pass above obstacle height)
      if (p.easterEgg !== 'katon') {
        let hitObstacle = false;
        for (const obs of this.obstacles) {
          if (p.y <= obs.height + 0.3) {
            const d = Math.hypot(p.x - obs.x, p.z - obs.z);
            if (d < obs.radius + p.radius * 0.5) {
              hitObstacle = true;
              break;
            }
          }
        }
        if (hitObstacle) {
          if (p.fromPlayer && p.weapon === 'he') {
            this.detonateProjectile(p);
          } else {
            this.eventQueue.push({
              type: 'explosion',
              x: p.x,
              y: Math.max(0.6, p.y),
              z: p.z,
              radius: 1.6,
              colorHex: 0xd6d3d1,
              intensity: 0.35,
              kind: 'enemy_hit',
            });
          }
          p.alive = false;
          continue;
        }
      }

      if (p.fromPlayer) {
        // Check hits against enemies
        for (const enemy of this.enemies) {
          if (!enemy.alive || p.hitIds.has(enemy.id)) continue;

          const spec = ENEMIES[enemy.type];
          const enemyCenterY = spec.isFlying ? enemy.y : 1.4;
          const horizD = pointToSegmentDist2D(enemy.x, enemy.z, prevX, prevZ, p.x, p.z);
          const verticalD = Math.abs(p.y - enemyCenterY);
          const hitRadius = enemy.radius + p.radius + (p.weapon === 'mg' && spec.isFlying ? 1.15 : 0.25);
          const verticalTolerance =
            p.easterEgg === 'katon'
              ? 6.5
              : p.weapon === 'ap' || p.weapon === 'he'
                ? 2.6 // ground-level shells pass under high drones; even if hit, drones are immune (0x)!
                : spec.isFlying
                  ? 2.8
                  : 2.6;

          if (horizD <= hitRadius && verticalD <= verticalTolerance) {
            p.hitIds.add(enemy.id);

            if (p.easterEgg === 'katon') {
              const res = calculateEasterEggDamage({
                baseDamage: p.damage,
                enemyType: enemy.type,
                loudness01: p.loudness01,
                easterEgg: 'katon',
              });
              this.applyDamageToEnemy(
                enemy,
                res.finalDamage,
                res.armorMultiplier,
                res.effectiveness,
                undefined,
                '豪火球!',
              );
              enemy.burnTimer = Math.max(enemy.burnTimer, 4.5);
              enemy.burnDps = Math.max(enemy.burnDps, 34 * p.powerMult);
              this.eventQueue.push({
                type: 'explosion',
                x: enemy.x,
                y: enemyCenterY,
                z: enemy.z,
                radius: p.splashRadius * 0.7,
                colorHex: EASTER_EGGS.katon.accentHex,
                intensity: p.vfxScale,
                kind: 'katon',
              });
            } else if (p.weapon === 'he') {
              this.detonateProjectile(p);
              p.alive = false;
              break;
            } else if (p.weapon) {
              const res = calculateWeaponDamage({
                baseDamage: p.damage,
                weapon: p.weapon,
                enemyType: enemy.type,
                loudness01: p.loudness01,
                overdriveActive: this.player.overdriveTimer > 0,
              });
              this.applyDamageToEnemy(
                enemy,
                res.finalDamage,
                res.armorMultiplier,
                res.effectiveness,
                p.weapon,
              );
              if (p.weapon === 'ap') {
                this.eventQueue.push({
                  type: 'explosion',
                  x: enemy.x,
                  y: enemyCenterY,
                  z: enemy.z,
                  radius: 3.4 * p.vfxScale,
                  colorHex: WEAPONS.ap.accentHex,
                  intensity: p.vfxScale * 0.9,
                  kind: 'ap',
                });
                if (res.effectiveness === 'counter') {
                  this.hitStopTimer = Math.max(this.hitStopTimer, 0.04);
                }
              }
              p.pierceLeft--;
              if (p.pierceLeft <= 0) {
                p.alive = false;
                break;
              }
            }
          }
        }
      } else {
        // Enemy projectile vs Player tank
        const d = Math.hypot(p.x - this.player.x, p.z - this.player.z);
        if (d <= PLAYER_RADIUS + p.radius && p.y <= 3.1) {
          this.damagePlayer(p.damage);
          this.eventQueue.push({
            type: 'explosion',
            x: p.x,
            y: 1.4,
            z: p.z,
            radius: p.splashRadius > 0 ? p.splashRadius : 2.0,
            colorHex: 0xef4444,
            intensity: p.splashRadius > 0 ? 0.9 : 0.45,
            kind: 'enemy_hit',
          });
          p.alive = false;
        }
      }
    }

    this.projectiles = this.projectiles.filter((p) => p.alive);
  }

  private detonateProjectile(p: ProjectileEntity): void {
    const isKaton = p.easterEgg === 'katon';
    const radius = p.splashRadius;

    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const spec = ENEMIES[enemy.type];
      const dist = Math.hypot(enemy.x - p.x, enemy.z - p.z);
      // Ground HE splash barely reaches high flying drones
      const effDist = spec.isFlying && !isKaton ? dist + enemy.y * 0.85 : dist;
      const falloff = computeSplashFalloff(Math.max(0, effDist - enemy.radius), radius);
      if (falloff <= 0) continue;

      if (isKaton) {
        if (p.hitIds.has(enemy.id)) continue;
        const res = calculateEasterEggDamage({
          baseDamage: p.damage * falloff,
          enemyType: enemy.type,
          loudness01: p.loudness01,
          easterEgg: 'katon',
        });
        this.applyDamageToEnemy(
          enemy,
          res.finalDamage,
          res.armorMultiplier,
          res.effectiveness,
          undefined,
          '火遁爆燃!',
        );
        enemy.burnTimer = Math.max(enemy.burnTimer, 4.0);
        enemy.burnDps = Math.max(enemy.burnDps, 30 * p.powerMult);
      } else if (p.weapon) {
        const res = calculateWeaponDamage({
          baseDamage: p.damage,
          weapon: p.weapon,
          enemyType: enemy.type,
          loudness01: p.loudness01,
          overdriveActive: this.player.overdriveTimer > 0,
          splashFalloff: falloff,
        });
        this.applyDamageToEnemy(
          enemy,
          res.finalDamage,
          res.armorMultiplier,
          res.effectiveness,
          p.weapon,
        );
      }
    }

    this.eventQueue.push({
      type: 'explosion',
      x: p.x,
      y: Math.max(0.8, p.y),
      z: p.z,
      radius,
      colorHex: isKaton ? EASTER_EGGS.katon.accentHex : WEAPONS.he.accentHex,
      intensity: p.vfxScale,
      kind: isKaton ? 'katon' : 'he',
    });
  }

  private checkEnemySplashOnPlayer(p: ProjectileEntity): void {
    const d = Math.hypot(p.x - this.player.x, p.z - this.player.z);
    const falloff = computeSplashFalloff(Math.max(0, d - PLAYER_RADIUS), p.splashRadius);
    if (falloff > 0) {
      this.damagePlayer(Math.round(p.damage * falloff));
    }
    this.eventQueue.push({
      type: 'explosion',
      x: p.x,
      y: 0.6,
      z: p.z,
      radius: p.splashRadius,
      colorHex: 0xf97316,
      intensity: 0.75,
      kind: 'enemy_hit',
    });
  }

  private applyDamageToEnemy(
    enemy: EnemyEntity,
    amount: number,
    multiplier: number,
    effectiveness: 'counter' | 'strong' | 'normal' | 'resisted' | 'immune',
    weapon?: WeaponId,
    label?: string,
  ): void {
    if (!enemy.alive) return;

    const spec = ENEMIES[enemy.type];
    if (effectiveness === 'immune' || amount <= 0) {
      this.eventQueue.push({
        type: 'damage_number',
        x: enemy.x,
        y: (spec.isFlying ? enemy.y : 2.3) + 0.5,
        z: enemy.z,
        amount: 0,
        multiplier: 0,
        effectiveness: 'immune',
        label: spec.isFlying ? '对空无效!' : '无效!',
      });
      return;
    }

    enemy.hp -= amount;
    enemy.hitFlashTimer = 0.14;

    this.eventQueue.push({
      type: 'damage_number',
      x: enemy.x,
      y: (spec.isFlying ? enemy.y : 2.3) + 0.5,
      z: enemy.z,
      amount,
      multiplier,
      effectiveness,
      label,
    });

    if (enemy.hp <= 0) {
      this.killEnemy(enemy, weapon);
    }
  }

  private killEnemy(enemy: EnemyEntity, weapon?: WeaponId): void {
    if (!enemy.alive) return;
    enemy.alive = false;
    const spec = ENEMIES[enemy.type];
    this.stats.kills++;
    this.stats.score += spec.score;
    if (weapon) {
      this.stats.weaponKills[weapon]++;
    }

    if (enemy.isDummy) {
      this.dummyRespawns.push({
        type: enemy.type,
        x: enemy.spawnPos.x,
        z: enemy.spawnPos.z,
        respawnAt: this.stats.elapsedTime + 3.0,
      });
    } else if (Math.random() < spec.dropRepairChance && this.player.hp < this.player.maxHp) {
      this.pickups.push({
        id: this.nextEntityId++,
        x: enemy.x,
        z: enemy.z,
        healAmount: REPAIR_PICKUP_HEAL,
        age: 0,
        maxAge: 22,
        alive: true,
      });
    }

    if (enemy.type === 'heavy_tank' || enemy.type === 'boss_tank' || enemy.type === 'bunker') {
      this.hitStopTimer = Math.max(this.hitStopTimer, 0.045);
    }

    this.eventQueue.push({
      type: 'explosion',
      x: enemy.x,
      y: spec.isFlying ? enemy.y : 1.5,
      z: enemy.z,
      radius: spec.radius * 2.4,
      colorHex: 0xff7b00,
      intensity: spec.scale * 1.1,
      kind: 'enemy_death',
    });

    this.eventQueue.push({
      type: 'enemy_killed',
      enemyType: enemy.type,
      x: enemy.x,
      y: spec.isFlying ? enemy.y : 1.5,
      z: enemy.z,
      score: spec.score,
    });
  }

  private damagePlayer(amount: number): void {
    if (this.mode === 'training') return; // Safe training range!
    const dmg = Math.max(1, Math.round(amount));
    this.player.hp = Math.max(0, this.player.hp - dmg);
    this.player.hitFlashTimer = 0.22;

    this.eventQueue.push({
      type: 'player_damaged',
      amount: dmg,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
    });
    this.eventQueue.push({
      type: 'damage_number',
      x: this.player.x,
      y: 3.1,
      z: this.player.z,
      amount: dmg,
      multiplier: 1,
      effectiveness: 'normal',
      isPlayerHit: true,
    });

    if (this.player.hp <= 0) {
      this.isGameOver = true;
      this.eventQueue.push({
        type: 'game_over',
        victory: false,
        score: this.stats.score,
        wave: this.currentWave,
      });
    }
  }

  private updatePickups(dt: number): void {
    for (const pk of this.pickups) {
      if (!pk.alive) continue;
      pk.age += dt;
      if (pk.age >= pk.maxAge) {
        pk.alive = false;
        continue;
      }
      const d = Math.hypot(pk.x - this.player.x, pk.z - this.player.z);
      if (d <= PLAYER_RADIUS + 1.9) {
        const prev = this.player.hp;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + pk.healAmount);
        const gained = this.player.hp - prev;
        pk.alive = false;
        this.eventQueue.push({
          type: 'player_healed',
          amount: gained > 0 ? gained : pk.healAmount,
          hp: this.player.hp,
          maxHp: this.player.maxHp,
        });
      }
    }
    this.pickups = this.pickups.filter((pk) => pk.alive);
  }

  private checkWaveCompletion(_dt: number): void {
    if (this.mode !== 'campaign' || this.betweenWaveTimer > 0) return;
    if (this.pendingSpawns.length > 0) return;
    if (this.enemies.some((e) => e.alive)) return;

    const spec = getWaveSpec(this.currentWave);
    this.stats.score += spec.clearBonus;

    const prevHp = this.player.hp;
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + WAVE_REPAIR_AMOUNT);
    const repaired = this.player.hp - prevHp;

    this.eventQueue.push({
      type: 'wave_cleared',
      wave: this.currentWave,
      bonus: spec.clearBonus,
      repaired,
    });

    if (this.currentWave >= CAMPAIGN_WAVES.length && !this.endlessMode) {
      this.endlessUnlocked = true;
      this.isVictory = true;
      this.eventQueue.push({
        type: 'game_over',
        victory: true,
        score: this.stats.score,
        wave: this.currentWave,
      });
    } else {
      this.betweenWaveTimer = 3.2;
    }
  }
}

function pointToSegmentDist2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}
