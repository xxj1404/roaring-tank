import { ARENA_HALF_SIZE, ENEMIES } from './balance.ts';
import type { EnemyEntity, Obstacle, PlayerTankState } from './types.ts';

export interface EnemyFireRequest {
  enemy: EnemyEntity;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export interface EnemyReinforceRequest {
  bunker: EnemyEntity;
}

/**
 * Updates a single enemy's FSM, steering, obstacle avoidance, and attack timing.
 * Follows game-ai skill: hysteresis thresholds, priority-truncated avoidance, no flickering.
 */
export function updateEnemyAI(
  enemy: EnemyEntity,
  player: PlayerTankState,
  allEnemies: EnemyEntity[],
  obstacles: Obstacle[],
  dt: number,
  onFire: (req: EnemyFireRequest) => void,
  onReinforce: (req: EnemyReinforceRequest) => void,
): void {
  if (!enemy.alive) return;

  const spec = ENEMIES[enemy.type];
  enemy.animPhase += dt * (spec.isFlying ? 9.0 : 5.5);
  enemy.stateTimer += dt;
  if (enemy.attackTimer > 0) enemy.attackTimer = Math.max(0, enemy.attackTimer - dt);
  if (enemy.hitFlashTimer > 0) enemy.hitFlashTimer = Math.max(0, enemy.hitFlashTimer - dt);

  // Training range dummies stand gently / orbit gently without hurting the player!
  if (enemy.isDummy) {
    if (spec.isFlying) {
      const orbitR = 5.5;
      const angle = enemy.animPhase * 0.16;
      const tx = enemy.spawnPos.x + Math.cos(angle) * orbitR;
      const tz = enemy.spawnPos.z + Math.sin(angle) * orbitR;
      enemy.vx = (tx - enemy.x) * 2.5;
      enemy.vz = (tz - enemy.z) * 2.5;
      enemy.x += enemy.vx * dt;
      enemy.z += enemy.vz * dt;
      enemy.y = spec.altitude + Math.sin(enemy.animPhase * 0.45) * 0.65;
      enemy.facing = Math.atan2(enemy.vx, enemy.vz);
    } else {
      enemy.facing = Math.atan2(player.x - enemy.x, player.z - enemy.z);
      enemy.turretAngle = enemy.facing;
    }
    return;
  }

  const dx = player.x - enemy.x;
  const dz = player.z - enemy.z;
  const dist = Math.hypot(dx, dz) || 0.001;
  const dirX = dx / dist;
  const dirZ = dz / dist;
  const angleToPlayer = Math.atan2(dx, dz);

  // Smooth turret/facing tracking
  enemy.turretAngle = rotateToward(enemy.turretAngle, angleToPlayer, dt * 3.8);

  // Infantry panics when burning from flamethrower!
  if (enemy.type === 'infantry' && enemy.burnTimer > 0) {
    if (enemy.aiState !== 'panic') {
      enemy.aiState = 'panic';
      enemy.stateTimer = 0;
    }
  } else if (enemy.aiState === 'panic' && enemy.burnTimer <= 0) {
    enemy.aiState = 'advance';
    enemy.stateTimer = 0;
  }

  // Telegraph countdown -> fire when ready
  if (enemy.aiState === 'telegraph') {
    enemy.telegraphTimer -= dt;
    enemy.vx *= 0.85;
    enemy.vz *= 0.85;
    if (enemy.telegraphTimer <= 0) {
      onFire({
        enemy,
        targetX: player.x,
        targetY: 1.2,
        targetZ: player.z,
      });
      enemy.attackTimer = spec.attackCooldown * (0.9 + Math.random() * 0.2);
      enemy.aiState = spec.isFlying ? 'orbit' : spec.isStatic ? 'engage' : 'advance';
      enemy.stateTimer = 0;
    }
    if (spec.isFlying) {
      enemy.y = spec.altitude + Math.sin(enemy.animPhase * 0.5) * 0.55;
    }
    return;
  }

  // Bunker: static structure, fires bursts & periodically reinforces 1 infantry (capped in sim)
  if (spec.isStatic) {
    enemy.facing = enemy.turretAngle;
    enemy.reinforceTimer -= dt;
    if (enemy.reinforceTimer <= 0) {
      enemy.reinforceTimer = 15.0;
      onReinforce({ bunker: enemy });
    }
    if (dist <= spec.attackRange && enemy.attackTimer <= 0) {
      enemy.aiState = 'telegraph';
      enemy.telegraphTimer = spec.telegraphTime;
      enemy.stateTimer = 0;
    }
    return;
  }

  // Compute desired velocity based on enemy archetype & FSM state (with hysteresis)
  let desiredVx = 0;
  let desiredVz = 0;

  if (enemy.aiState === 'panic') {
    // Run erratically away/sideways while on fire
    const wobble = Math.sin(enemy.animPhase * 1.4 + enemy.id) * 1.3;
    const fleeAngle = Math.atan2(-dx, -dz) + wobble;
    desiredVx = Math.sin(fleeAngle) * spec.speed * 1.15;
    desiredVz = Math.cos(fleeAngle) * spec.speed * 1.15;
  } else if (spec.isFlying) {
    // Drone: orbits player at preferred 15-22m radius while bobbing
    const preferredR = 17.5;
    const radialFactor = clamp((dist - preferredR) / 9, -1, 1);
    const tangentX = -dirZ * enemy.orbitDir;
    const tangentZ = dirX * enemy.orbitDir;
    const moveX = dirX * radialFactor * 0.75 + tangentX * 0.85;
    const moveZ = dirZ * radialFactor * 0.75 + tangentZ * 0.85;
    const mag = Math.hypot(moveX, moveZ) || 1;
    desiredVx = (moveX / mag) * spec.speed;
    desiredVz = (moveZ / mag) * spec.speed;
    enemy.y = spec.altitude + Math.sin(enemy.animPhase * 0.55 + enemy.id) * 0.65;

    if (dist <= spec.attackRange && enemy.attackTimer <= 0 && enemy.stateTimer >= 0.45) {
      enemy.aiState = 'telegraph';
      enemy.telegraphTimer = spec.telegraphTime;
      enemy.stateTimer = 0;
    }
  } else if (enemy.type === 'apc') {
    // APC: circles / flanks around player at ~20-26m
    const preferredR = 22;
    const radial = clamp((dist - preferredR) / 8, -0.7, 1);
    const tangentX = -dirZ * enemy.orbitDir;
    const tangentZ = dirX * enemy.orbitDir;
    const mx = dirX * radial + tangentX * 0.9;
    const mz = dirZ * radial + tangentZ * 0.9;
    const mag = Math.hypot(mx, mz) || 1;
    desiredVx = (mx / mag) * spec.speed;
    desiredVz = (mz / mag) * spec.speed;

    if (dist <= spec.attackRange && enemy.attackTimer <= 0 && enemy.stateTimer >= 0.4) {
      enemy.aiState = 'telegraph';
      enemy.telegraphTimer = spec.telegraphTime;
      enemy.stateTimer = 0;
    }
  } else if (enemy.type === 'heavy_tank' || enemy.type === 'boss_tank') {
    // Heavy / Boss tank: advances to optimal firing distance (~26-34m), stops cleanly to lock & shoot
    const engageDist = spec.attackRange * 0.72;
    const retreatDist = 14;
    if (enemy.aiState === 'advance' && dist <= engageDist && enemy.stateTimer >= 0.4) {
      enemy.aiState = 'engage';
      enemy.stateTimer = 0;
    } else if (enemy.aiState === 'engage' && dist > engageDist + 7 && enemy.stateTimer >= 0.5) {
      enemy.aiState = 'advance';
      enemy.stateTimer = 0;
    }

    if (enemy.aiState === 'advance') {
      desiredVx = dirX * spec.speed;
      desiredVz = dirZ * spec.speed;
    } else if (dist < retreatDist) {
      desiredVx = -dirX * spec.speed * 0.45;
      desiredVz = -dirZ * spec.speed * 0.45;
    } else {
      // Slight lateral shift while lining up shot
      desiredVx = -dirZ * enemy.orbitDir * spec.speed * 0.25;
      desiredVz = dirX * enemy.orbitDir * spec.speed * 0.25;
    }

    if (dist <= spec.attackRange && enemy.attackTimer <= 0 && enemy.stateTimer >= 0.35) {
      enemy.aiState = 'telegraph';
      enemy.telegraphTimer = spec.telegraphTime;
      enemy.stateTimer = 0;
    }
  } else {
    // Infantry: advance to ~15-21m, then strafe and fire
    if (enemy.aiState === 'advance' && dist <= 18 && enemy.stateTimer >= 0.35) {
      enemy.aiState = 'engage';
      enemy.stateTimer = 0;
    } else if (enemy.aiState === 'engage' && dist > 23 && enemy.stateTimer >= 0.45) {
      enemy.aiState = 'advance';
      enemy.stateTimer = 0;
    }

    if (enemy.aiState === 'advance') {
      desiredVx = dirX * spec.speed;
      desiredVz = dirZ * spec.speed;
    } else {
      const tangentX = -dirZ * enemy.orbitDir;
      const tangentZ = dirX * enemy.orbitDir;
      const radial = dist < 11 ? -0.5 : 0.1;
      desiredVx = (tangentX * 0.75 + dirX * radial) * spec.speed * 0.7;
      desiredVz = (tangentZ * 0.75 + dirZ * radial) * spec.speed * 0.7;
    }

    if (dist <= spec.attackRange && enemy.attackTimer <= 0) {
      onFire({
        enemy,
        targetX: player.x + (Math.random() - 0.5) * 1.4,
        targetY: 1.1,
        targetZ: player.z + (Math.random() - 0.5) * 1.4,
      });
      enemy.attackTimer = spec.attackCooldown * (0.85 + Math.random() * 0.3);
    }
  }

  // Separation from neighboring units of same layer (air vs ground)
  let sepX = 0;
  let sepZ = 0;
  const sepRadius = enemy.radius * 2.5 + 1.2;
  for (const other of allEnemies) {
    if (!other.alive || other.id === enemy.id) continue;
    if (ENEMIES[other.type].isFlying !== spec.isFlying) continue;
    const ox = enemy.x - other.x;
    const oz = enemy.z - other.z;
    const d = Math.hypot(ox, oz);
    if (d > 0.001 && d < sepRadius) {
      const push = ((sepRadius - d) / sepRadius) * spec.speed * 0.9;
      sepX += (ox / d) * push;
      sepZ += (oz / d) * push;
    }
  }

  // Obstacle avoidance (priority-truncated for ground units so they never stick!)
  let avoidX = 0;
  let avoidZ = 0;
  if (!spec.isFlying) {
    for (const obs of obstacles) {
      const ox = enemy.x - obs.x;
      const oz = enemy.z - obs.z;
      const d = Math.hypot(ox, oz) || 0.001;
      const clearance = obs.radius + enemy.radius + 1.8;
      if (d < clearance) {
        const strength = ((clearance - d) / clearance) * spec.speed * 1.65;
        // Add perpendicular slide component so enemy steers cleanly around cover
        avoidX += (ox / d) * strength + (-oz / d) * strength * 0.55 * enemy.orbitDir;
        avoidZ += (oz / d) * strength + (ox / d) * strength * 0.55 * enemy.orbitDir;
      }
    }
  }

  // Priority combine: avoidance first, then separation + desired velocity
  const targetVx = avoidX + sepX * 0.65 + desiredVx;
  const targetVz = avoidZ + sepZ * 0.65 + desiredVz;
  const maxSpd = spec.speed * (enemy.aiState === 'panic' ? 1.2 : 1.05);
  const mag = Math.hypot(targetVx, targetVz);
  const finalVx = mag > maxSpd ? (targetVx / mag) * maxSpd : targetVx;
  const finalVz = mag > maxSpd ? (targetVz / mag) * maxSpd : targetVz;

  enemy.vx += (finalVx - enemy.vx) * Math.min(1, dt * 7);
  enemy.vz += (finalVz - enemy.vz) * Math.min(1, dt * 7);
  enemy.x += enemy.vx * dt;
  enemy.z += enemy.vz * dt;

  // Resolve hard obstacle collision for ground units
  if (!spec.isFlying) {
    for (const obs of obstacles) {
      const ox = enemy.x - obs.x;
      const oz = enemy.z - obs.z;
      const d = Math.hypot(ox, oz) || 0.001;
      const minD = obs.radius + enemy.radius;
      if (d < minD) {
        enemy.x = obs.x + (ox / d) * minD;
        enemy.z = obs.z + (oz / d) * minD;
      }
    }
  }

  // Keep inside arena bounds
  const bound = ARENA_HALF_SIZE - enemy.radius - 1;
  enemy.x = clamp(enemy.x, -bound, bound);
  enemy.z = clamp(enemy.z, -bound, bound);

  if (Math.hypot(enemy.vx, enemy.vz) > 0.35) {
    const moveAngle = Math.atan2(enemy.vx, enemy.vz);
    enemy.facing = rotateToward(enemy.facing, moveAngle, dt * 6);
  }
}

export function rotateToward(current: number, target: number, maxStep: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
