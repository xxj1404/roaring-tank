import * as THREE from 'three';
import type { EnemyEntity, EnemyType } from '../game/types.ts';

export interface EnemyMeshBundle {
  root: THREE.Group;
  turret?: THREE.Object3D;
  rotors?: THREE.Object3D[];
  groundShadowRing?: THREE.Mesh;
  telegraphLaser?: THREE.Mesh;
  burnGlow?: THREE.Mesh;
  primaryMaterials: THREE.MeshStandardMaterial[];
  baseColors: number[];
}

export function createEnemyMesh(type: EnemyType): EnemyMeshBundle {
  const root = new THREE.Group();
  const primaryMaterials: THREE.MeshStandardMaterial[] = [];
  const baseColors: number[] = [];
  let turret: THREE.Object3D | undefined;
  let rotors: THREE.Object3D[] | undefined;
  let groundShadowRing: THREE.Mesh | undefined;
  let telegraphLaser: THREE.Mesh | undefined;

  const trackMat = (color: number, roughness = 0.55, metalness = 0.25): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    primaryMaterials.push(m);
    baseColors.push(color);
    return m;
  };

  if (type === 'infantry') {
    const suit = trackMat(0x2563eb, 0.7, 0.1);
    const helmet = trackMat(0x1e293b, 0.5, 0.3);
    const skin = new THREE.MeshStandardMaterial({ color: 0xfdba74, roughness: 0.75 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4, metalness: 0.6 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 1.05, 8), suit);
    body.position.y = 0.85;
    body.castShadow = true;
    root.add(body);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 10), skin);
    head.position.y = 1.58;
    head.castShadow = true;
    root.add(head);

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.29, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), helmet);
    cap.position.y = 1.63;
    root.add(cap);

    const rifle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.95), gunMat);
    rifle.position.set(0.26, 1.08, 0.45);
    root.add(rifle);
  } else if (type === 'drone') {
    const bodyMat = trackMat(0x0891b2, 0.35, 0.55);
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.6 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const rotorMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 1), bodyMat);
    core.scale.set(1.2, 0.65, 1.2);
    core.castShadow = true;
    root.add(core);

    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), eyeMat);
    eye.position.set(0, -0.05, 0.68);
    root.add(eye);

    rotors = [];
    const offsets = [
      [-1.05, 0.2, -1.05],
      [1.05, 0.2, -1.05],
      [-1.05, 0.2, 1.05],
      [1.05, 0.2, 1.05],
    ];
    for (const [ox, oy, oz] of offsets) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 1.55), dark);
      arm.position.set(ox * 0.5, 0.05, oz * 0.5);
      arm.rotation.y = Math.atan2(ox, oz);
      root.add(arm);

      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.04, 12), rotorMat);
      disc.position.set(ox, oy, oz);
      root.add(disc);
      rotors.push(disc);
    }

    // Altitude shadow ring projected onto ground directly below the drone!
    groundShadowRing = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1.25, 24),
      new THREE.MeshBasicMaterial({
        color: 0x06b6d4,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    groundShadowRing.rotation.x = -Math.PI / 2;
    root.add(groundShadowRing);
  } else if (type === 'bunker') {
    const concrete = trackMat(0x78716c, 0.9, 0.05);
    const sandbag = new THREE.MeshStandardMaterial({ color: 0xb49768, roughness: 0.95 });
    const slitMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.6 });

    // Heavy hexagonal concrete base
    const base = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 3.1, 2.2, 6), concrete);
    base.position.y = 1.1;
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    const roof = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.8, 0.45, 6), concrete);
    roof.position.y = 2.35;
    roof.castShadow = true;
    root.add(roof);

    // Sandbag perimeter skirt
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const bag = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 0.65), sandbag);
      bag.position.set(Math.cos(a) * 3.05, 0.28, Math.sin(a) * 3.05);
      bag.rotation.y = -a + Math.PI / 2;
      bag.receiveShadow = true;
      root.add(bag);
    }

    // Rotating gun slit & roof dish
    const tGroup = new THREE.Group();
    tGroup.position.y = 1.75;
    const slit = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.34, 0.3), slitMat);
    slit.position.set(0, 0, 2.68);
    tGroup.add(slit);
    const gun = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.5, 8), steel);
    gun.rotation.x = Math.PI / 2;
    gun.position.set(0, 0, 3.1);
    tGroup.add(gun);
    const dish = new THREE.Mesh(new THREE.ConeGeometry(0.6, 0.4, 10), steel);
    dish.position.set(0, 1.15, 0);
    dish.rotation.x = -0.6;
    tGroup.add(dish);
    root.add(tGroup);
    turret = tGroup;
  } else if (type === 'apc') {
    const bodyMat = trackMat(0xd97706, 0.5, 0.4);
    const dark = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6, metalness: 0.4 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.1, 3.7), bodyMat);
    hull.position.y = 1.05;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    // 6 wheels
    for (const side of [-1, 1]) {
      for (const wz of [-1.25, 0, 1.25]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.36, 10), dark);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 1.18, 0.46, wz);
        wheel.castShadow = true;
        root.add(wheel);
      }
    }

    const tGroup = new THREE.Group();
    tGroup.position.set(0, 1.75, 0.25);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 0.5, 8), bodyMat);
    top.castShadow = true;
    tGroup.add(top);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 1.8, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.05, 1.05);
    tGroup.add(barrel);
    root.add(tGroup);
    turret = tGroup;
  } else {
    // heavy_tank & boss_tank
    const isBoss = type === 'boss_tank';
    const scale = isBoss ? 1.38 : 1.08;
    const armorMat = trackMat(isBoss ? 0x991b1b : 0xb91c1c, 0.42, 0.48);
    const trimMat = new THREE.MeshStandardMaterial({
      color: isBoss ? 0xf59e0b : 0x27272a,
      roughness: 0.4,
      metalness: 0.65,
    });
    const trackColor = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.85 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.95, 4.4), armorMat);
    hull.position.y = 0.95;
    hull.castShadow = true;
    hull.receiveShadow = true;
    root.add(hull);

    for (const side of [-1, 1]) {
      const tr = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.9, 4.7), trackColor);
      tr.position.set(side * 1.65, 0.48, 0);
      tr.castShadow = true;
      root.add(tr);
    }

    const tGroup = new THREE.Group();
    tGroup.position.set(0, 1.6, -0.1);
    const tBody = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.88, 2.7), armorMat);
    tBody.position.y = 0.35;
    tBody.castShadow = true;
    tGroup.add(tBody);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.2, 0.65), trimMat);
    stripe.position.set(0, 0.55, -0.6);
    tGroup.add(stripe);

    // Boss gets twin heavy cannons!
    const barrelOffsets = isBoss ? [-0.36, 0.36] : [0];
    for (const bx of barrelOffsets) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 2.8, 10), trimMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0.35, 2.1);
      barrel.castShadow = true;
      tGroup.add(barrel);
    }

    // Red laser telegraph beam (shown during LockOn before enemy cannon shoots!)
    telegraphLaser = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.14, 34),
      new THREE.MeshBasicMaterial({
        color: 0xff2222,
        transparent: true,
        opacity: 0.75,
      }),
    );
    telegraphLaser.position.set(0, 0.35, 19);
    telegraphLaser.visible = false;
    tGroup.add(telegraphLaser);

    root.add(tGroup);
    turret = tGroup;
    root.scale.setScalar(scale);
  }

  // Burning flame aura (shown when ignited by flamethrower / Katon fireball)
  const burnGlow = new THREE.Mesh(
    new THREE.ConeGeometry(type === 'infantry' ? 0.6 : 1.7, type === 'infantry' ? 1.8 : 2.6, 8),
    new THREE.MeshBasicMaterial({
      color: 0xff6b00,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    }),
  );
  burnGlow.position.y = type === 'infantry' ? 1.1 : 1.6;
  burnGlow.visible = false;
  root.add(burnGlow);

  return {
    root,
    turret,
    rotors,
    groundShadowRing,
    telegraphLaser,
    burnGlow,
    primaryMaterials,
    baseColors,
  };
}

export function syncEnemyMesh(bundle: EnemyMeshBundle, enemy: EnemyEntity, dt: number): void {
  bundle.root.position.set(enemy.x, enemy.y, enemy.z);

  if (enemy.type === 'infantry') {
    // Walking hop animation
    const speed = Math.hypot(enemy.vx, enemy.vz);
    bundle.root.position.y = speed > 0.4 ? Math.abs(Math.sin(enemy.animPhase * 2.2)) * 0.22 : 0;
    bundle.root.rotation.y = enemy.facing;
  } else if (enemy.type === 'drone') {
    bundle.root.rotation.y = enemy.turretAngle;
    if (bundle.rotors) {
      for (const r of bundle.rotors) {
        r.rotation.y += dt * 32;
      }
    }
    if (bundle.groundShadowRing) {
      // Keep shadow ring flat on ground directly under drone
      bundle.groundShadowRing.position.y = -enemy.y + 0.09;
    }
  } else if (enemy.type === 'bunker') {
    if (bundle.turret) {
      bundle.turret.rotation.y = enemy.turretAngle;
    }
  } else {
    bundle.root.rotation.y = enemy.facing;
    if (bundle.turret) {
      bundle.turret.rotation.y = enemy.turretAngle - enemy.facing;
    }
  }

  if (bundle.telegraphLaser) {
    bundle.telegraphLaser.visible = enemy.aiState === 'telegraph';
  }

  if (bundle.burnGlow) {
    bundle.burnGlow.visible = enemy.burnTimer > 0;
    if (enemy.burnTimer > 0) {
      const flicker = 0.85 + Math.sin(performance.now() * 0.025 + enemy.id) * 0.25;
      bundle.burnGlow.scale.set(flicker, 0.9 + flicker * 0.3, flicker);
      bundle.burnGlow.rotation.y += dt * 8;
    }
  }

  // Hit flash white emissive
  for (let i = 0; i < bundle.primaryMaterials.length; i++) {
    const m = bundle.primaryMaterials[i];
    if (enemy.hitFlashTimer > 0) {
      m.emissive.setHex(0xffffff);
      m.emissiveIntensity = 0.65;
    } else if (enemy.aiState === 'telegraph') {
      m.emissive.setHex(0xdc2626);
      m.emissiveIntensity = 0.45;
    } else if (enemy.burnTimer > 0) {
      m.emissive.setHex(0xea580c);
      m.emissiveIntensity = 0.4;
    } else {
      m.emissive.setHex(0x000000);
      m.emissiveIntensity = 0;
    }
  }
}
