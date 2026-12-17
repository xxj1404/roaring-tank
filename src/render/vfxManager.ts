import * as THREE from 'three';
import type { ProjectileEntity, RepairPickup } from '../game/types.ts';
import { EASTER_EGGS, WEAPONS } from '../game/balance.ts';

interface ParticleItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  active: boolean;
}

interface ShockwaveItem {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  maxScale: number;
}

interface BeamItem {
  group: THREE.Group;
  materials: THREE.MeshBasicMaterial[];
  age: number;
  life: number;
}

export class VfxManager {
  private readonly scene: THREE.Scene;
  private readonly particlePool: ParticleItem[] = [];
  private readonly shockwaves: ShockwaveItem[] = [];
  private readonly beams: BeamItem[] = [];
  private readonly projectileMeshes = new Map<number, THREE.Object3D>();
  private readonly pickupMeshes = new Map<number, THREE.Group>();

  private readonly sharedSphereGeo = new THREE.SphereGeometry(0.45, 7, 7);
  private readonly sharedRingGeo = new THREE.RingGeometry(0.72, 1.0, 32);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    // Pre-allocate 260 pooled particles to avoid runtime GC spikes (performance-optimization skill)
    for (let i = 0; i < 260; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffaa33,
        transparent: true,
        opacity: 1,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.sharedSphereGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.particlePool.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        age: 0,
        life: 0.5,
        startScale: 1,
        endScale: 0,
        active: false,
      });
    }
  }

  public clearDynamicMeshes(): void {
    for (const p of this.particlePool) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const s of this.shockwaves) {
      this.scene.remove(s.mesh);
      s.mat.dispose();
    }
    this.shockwaves.length = 0;

    for (const b of this.beams) {
      this.scene.remove(b.group);
      for (const m of b.materials) m.dispose();
    }
    this.beams.length = 0;

    for (const obj of this.projectileMeshes.values()) {
      this.scene.remove(obj);
    }
    this.projectileMeshes.clear();

    for (const obj of this.pickupMeshes.values()) {
      this.scene.remove(obj);
    }
    this.pickupMeshes.clear();
  }

  private spawnParticle(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    color: number;
    life: number;
    startScale: number;
    endScale: number;
    gravity?: number;
  }): void {
    let slot: ParticleItem | null = null;
    for (const p of this.particlePool) {
      if (!p.active) {
        slot = p;
        break;
      }
    }
    if (!slot) {
      // Reuse oldest particle
      slot = this.particlePool[Math.floor(Math.random() * this.particlePool.length)];
    }
    slot.active = true;
    slot.age = 0;
    slot.life = opts.life;
    slot.vx = opts.vx;
    slot.vy = opts.vy;
    slot.vz = opts.vz;
    slot.gravity = opts.gravity ?? 0;
    slot.startScale = opts.startScale;
    slot.endScale = opts.endScale;
    slot.mat.color.setHex(opts.color);
    slot.mat.opacity = 0.95;
    slot.mesh.position.set(opts.x, opts.y, opts.z);
    slot.mesh.scale.setScalar(opts.startScale);
    slot.mesh.visible = true;
  }

  public spawnDustPuff(x: number, z: number): void {
    this.spawnParticle({
      x: x + (Math.random() - 0.5) * 1.4,
      y: 0.35,
      z: z + (Math.random() - 0.5) * 1.4,
      vx: (Math.random() - 0.5) * 1.6,
      vy: 0.9 + Math.random() * 0.9,
      vz: (Math.random() - 0.5) * 1.6,
      color: 0xd6b588,
      life: 0.55,
      startScale: 0.45,
      endScale: 1.5,
      gravity: -0.3,
    });
  }

  public spawnMuzzleBurst(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    colorHex: number,
    vfxScale: number,
    isFlame = false,
  ): void {
    if (isFlame) {
      const count = Math.round(14 + vfxScale * 14);
      const speed = 22 + vfxScale * 15;
      for (let i = 0; i < count; i++) {
        const spread = (Math.random() - 0.5) * (0.55 + vfxScale * 0.14);
        const cosS = Math.cos(spread);
        const sinS = Math.sin(spread);
        const rx = dirX * cosS - dirZ * sinS;
        const rz = dirX * sinS + dirZ * cosS;
        const spd = speed * (0.55 + Math.random() * 0.65);
        // Super-loud flames get scorching white-blue inner sparks!
        const palette =
          vfxScale > 1.75 && i % 4 === 0
            ? 0x7dd3fc
            : i % 3 === 0
              ? 0xfef08a
              : i % 2 === 0
                ? 0xff7b00
                : 0xef4444;
        this.spawnParticle({
          x: x + (Math.random() - 0.5) * 0.4,
          y: y + (Math.random() - 0.5) * 0.35,
          z: z + (Math.random() - 0.5) * 0.4,
          vx: rx * spd,
          vy: (Math.random() - 0.25) * 3.2,
          vz: rz * spd,
          color: palette,
          life: 0.36 + Math.random() * 0.24,
          startScale: 0.55 * vfxScale,
          endScale: 2.35 * vfxScale,
          gravity: -2.2,
        });
      }
      return;
    }

    const count = Math.round(6 + vfxScale * 6);
    for (let i = 0; i < count; i++) {
      const spd = (6 + Math.random() * 14) * vfxScale;
      this.spawnParticle({
        x,
        y,
        z,
        vx: dirX * spd + (Math.random() - 0.5) * 5,
        vy: dirY * spd + (Math.random() - 0.3) * 4,
        vz: dirZ * spd + (Math.random() - 0.5) * 5,
        color: i % 2 === 0 ? colorHex : 0xffffff,
        life: 0.18 + Math.random() * 0.16,
        startScale: 0.42 * vfxScale,
        endScale: 0.05,
        gravity: 8,
      });
    }
  }

  public spawnExplosion(
    x: number,
    y: number,
    z: number,
    radius: number,
    colorHex: number,
    intensity: number,
  ): void {
    const count = Math.min(48, Math.round(14 + intensity * 16));
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.65;
      const spd = (4 + Math.random() * (radius * 1.45)) * Math.max(0.7, intensity * 0.85);
      const col = i % 3 === 0 ? 0xfef08a : i % 3 === 1 ? colorHex : 0x3f3f46;
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 0.6,
        y: Math.max(0.4, y + (Math.random() - 0.5) * 0.6),
        z: z + (Math.random() - 0.5) * 0.6,
        vx: Math.cos(theta) * Math.sin(phi) * spd,
        vy: Math.cos(phi) * spd * 0.9 + 3,
        vz: Math.sin(theta) * Math.sin(phi) * spd,
        color: col,
        life: 0.35 + Math.random() * 0.45,
        startScale: (0.6 + Math.random() * 0.8) * Math.max(0.75, intensity * 0.7),
        endScale: i % 3 === 2 ? 2.4 : 0.1,
        gravity: i % 3 === 2 ? -2.5 : 15,
      });
    }

    // Expanding ground shockwave ring!
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.sharedRingGeo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, Math.max(0.18, y * 0.2), z);
    ring.scale.setScalar(0.5);
    this.scene.add(ring);
    this.shockwaves.push({
      mesh: ring,
      mat,
      age: 0,
      life: 0.42 + intensity * 0.14,
      maxScale: Math.max(2.5, radius * 1.15),
    });
  }

  public spawnBeam(
    kind: 'kamehameha' | 'excalibur' | 'ap_trail',
    fromX: number,
    fromY: number,
    fromZ: number,
    toX: number,
    toY: number,
    toZ: number,
    width: number,
    colorHex: number,
  ): void {
    const group = new THREE.Group();
    const materials: THREE.MeshBasicMaterial[] = [];
    const dx = toX - fromX;
    const dy = toY - fromY;
    const dz = toZ - fromZ;
    const len = Math.hypot(dx, dy, dz) || 1;
    const yaw = Math.atan2(dx, dz);

    group.position.set(fromX, fromY, fromZ);
    group.rotation.y = yaw;

    if (kind === 'excalibur') {
      // Sweeping golden fan + vertical pillar of holy light!
      const coneMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      materials.push(coneMat);
      const blade = new THREE.Mesh(new THREE.ConeGeometry(width * 0.9, len, 16, 1, true), coneMat);
      blade.rotation.x = -Math.PI / 2;
      blade.position.set(0, 1.0, len * 0.5);
      group.add(blade);

      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      materials.push(coreMat);
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(width * 0.25, 16, len), coreMat);
      pillar.position.set(0, 6.5, len * 0.5);
      group.add(pillar);
    } else {
      // Kamehameha or AP rail beam
      const outerMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      });
      const innerMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      materials.push(outerMat, innerMat);

      const outer = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.5, width * 0.38, len, 14, 1, true),
        outerMat,
      );
      outer.rotation.x = Math.PI / 2;
      outer.position.set(0, 0, len * 0.5);
      group.add(outer);

      const inner = new THREE.Mesh(
        new THREE.CylinderGeometry(width * 0.22, width * 0.18, len, 10),
        innerMat,
      );
      inner.rotation.x = Math.PI / 2;
      inner.position.set(0, 0, len * 0.5);
      group.add(inner);

      // Origin energy sphere
      const orb = new THREE.Mesh(new THREE.SphereGeometry(width * 0.7, 14, 14), outerMat);
      group.add(orb);
    }

    this.scene.add(group);
    this.beams.push({
      group,
      materials,
      age: 0,
      life: kind === 'ap_trail' ? 0.24 : 0.9,
    });
  }

  public syncProjectiles(projectiles: ProjectileEntity[], dt: number): void {
    const aliveIds = new Set<number>();

    for (const p of projectiles) {
      if (!p.alive) continue;
      aliveIds.add(p.id);

      let obj = this.projectileMeshes.get(p.id);
      if (!obj) {
        obj = this.createProjectileMesh(p);
        this.scene.add(obj);
        this.projectileMeshes.set(p.id, obj);
      }

      obj.position.set(p.x, p.y, p.z);
      const yaw = Math.atan2(p.vx, p.vz);
      const horiz = Math.hypot(p.vx, p.vz) || 0.001;
      const pitch = -Math.atan2(p.vy, horiz);
      obj.rotation.set(pitch, yaw, 0, 'YXZ');

      // Special fiery trail for Katon Great Fireball & AP Sabot & HE Shell
      if (p.easterEgg === 'katon') {
        obj.rotation.z += dt * 7;
        for (let i = 0; i < 3; i++) {
          this.spawnParticle({
            x: p.x + (Math.random() - 0.5) * p.radius * 1.1,
            y: p.y + (Math.random() - 0.5) * p.radius * 0.8,
            z: p.z + (Math.random() - 0.5) * p.radius * 1.1,
            vx: (Math.random() - 0.5) * 6,
            vy: 2 + Math.random() * 5,
            vz: (Math.random() - 0.5) * 6,
            color: i === 0 ? 0xfef08a : 0xff4500,
            life: 0.45,
            startScale: 1.4 * p.vfxScale * 0.65,
            endScale: 0.1,
            gravity: -2,
          });
        }
      } else if (p.fromPlayer && p.weapon === 'ap') {
        this.spawnParticle({
          x: p.x,
          y: p.y,
          z: p.z,
          vx: 0,
          vy: 0.3,
          vz: 0,
          color: WEAPONS.ap.accentHex,
          life: 0.2,
          startScale: 0.45 * p.vfxScale,
          endScale: 0.02,
        });
      } else if (p.fromPlayer && p.weapon === 'he') {
        this.spawnParticle({
          x: p.x,
          y: p.y,
          z: p.z,
          vx: (Math.random() - 0.5) * 1.5,
          vy: 1,
          vz: (Math.random() - 0.5) * 1.5,
          color: 0xe5e7eb,
          life: 0.28,
          startScale: 0.35 * p.vfxScale,
          endScale: 1.1,
        });
      }
    }

    for (const [id, obj] of this.projectileMeshes.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(obj);
        this.projectileMeshes.delete(id);
      }
    }
  }

  private createProjectileMesh(p: ProjectileEntity): THREE.Object3D {
    if (p.easterEgg === 'katon') {
      // Colossal blazing Fireball Jutsu sphere + twin fiery rings!
      const group = new THREE.Group();
      const r = p.radius * 0.78;
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(r, 18, 14),
        new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      );
      const outer = new THREE.Mesh(
        new THREE.SphereGeometry(r * 1.24, 16, 12),
        new THREE.MeshBasicMaterial({
          color: EASTER_EGGS.katon.accentHex,
          transparent: true,
          opacity: 0.72,
          depthWrite: false,
        }),
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r * 1.4, r * 0.18, 8, 24),
        new THREE.MeshBasicMaterial({ color: 0xff7b00 }),
      );
      ring.rotation.x = Math.PI / 2;
      group.add(core, outer, ring);
      return group;
    }

    if (!p.fromPlayer) {
      return new THREE.Mesh(
        new THREE.SphereGeometry(p.radius * 0.9, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
      );
    }

    const scale = Math.max(0.85, p.vfxScale);
    if (p.weapon === 'mg') {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.16 * scale, 0.16 * scale, 2.2 * scale),
        new THREE.MeshBasicMaterial({ color: 0x7dd3fc }),
      );
      return m;
    }
    if (p.weapon === 'ap') {
      const grp = new THREE.Group();
      const dart = new THREE.Mesh(
        new THREE.ConeGeometry(0.24 * scale, 2.6 * scale, 8),
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
      );
      dart.rotation.x = Math.PI / 2;
      const halo = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32 * scale, 0.12 * scale, 3.2 * scale, 8),
        new THREE.MeshBasicMaterial({
          color: WEAPONS.ap.accentHex,
          transparent: true,
          opacity: 0.75,
          depthWrite: false,
        }),
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.z = -0.6 * scale;
      grp.add(dart, halo);
      return grp;
    }

    // HE shell
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.45 * scale, 10, 10),
      new THREE.MeshBasicMaterial({ color: WEAPONS.he.accentHex }),
    );
    shell.scale.set(0.8, 0.8, 1.6);
    return shell;
  }

  public syncPickups(pickups: RepairPickup[], dt: number): void {
    const aliveIds = new Set<number>();
    for (const pk of pickups) {
      if (!pk.alive) continue;
      aliveIds.add(pk.id);
      let grp = this.pickupMeshes.get(pk.id);
      if (!grp) {
        grp = new THREE.Group();
        const box = new THREE.Mesh(
          new THREE.BoxGeometry(1.3, 1.0, 1.3),
          new THREE.MeshStandardMaterial({
            color: 0x16a34a,
            emissive: 0x15803d,
            emissiveIntensity: 0.45,
            roughness: 0.35,
          }),
        );
        box.castShadow = true;
        const crossMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
        const cross1 = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.22, 0.25), crossMat);
        cross1.position.y = 0.56;
        const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.22, 0.85), crossMat);
        cross2.position.y = 0.56;
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.15, 1.45, 24),
          new THREE.MeshBasicMaterial({
            color: 0x4ade80,
            transparent: true,
            opacity: 0.65,
            side: THREE.DoubleSide,
            depthWrite: false,
          }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = -0.5;
        grp.add(box, cross1, cross2, ring);
        this.scene.add(grp);
        this.pickupMeshes.set(pk.id, grp);
      }
      grp.position.set(pk.x, 0.85 + Math.sin(pk.age * 4) * 0.22, pk.z);
      grp.rotation.y += dt * 1.8;
    }

    for (const [id, grp] of this.pickupMeshes.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(grp);
        this.pickupMeshes.delete(id);
      }
    }
  }

  public update(dt: number): void {
    // Update particles
    for (const p of this.particlePool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.1, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      const s = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(Math.max(0.01, s));
      p.mat.opacity = (1 - t) * 0.92;
    }

    // Update shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.life) {
        this.scene.remove(sw.mesh);
        sw.mat.dispose();
        this.shockwaves.splice(i, 1);
        continue;
      }
      const t = sw.age / sw.life;
      const eased = 1 - Math.pow(1 - t, 3);
      sw.mesh.scale.setScalar(0.5 + eased * sw.maxScale);
      sw.mat.opacity = (1 - t) * 0.85;
    }

    // Update beams
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.age += dt;
      if (b.age >= b.life) {
        this.scene.remove(b.group);
        for (const m of b.materials) m.dispose();
        this.beams.splice(i, 1);
        continue;
      }
      const t = b.age / b.life;
      const pulse = 1 - t * 0.45;
      b.group.scale.set(pulse, pulse, 1);
      for (const m of b.materials) {
        m.opacity = Math.max(0, (1 - t) * 0.9);
      }
    }
  }
}
