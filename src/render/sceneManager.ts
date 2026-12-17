import * as THREE from 'three';
import { ARENA_HALF_SIZE, ARENA_OBSTACLES, ENEMIES } from '../game/balance.ts';
import type { EnemyEntity, PlayerTankState, WeaponId } from '../game/types.ts';
import { createEnemyMesh, syncEnemyMesh, type EnemyMeshBundle } from './enemyMeshes.ts';
import { PlayerTankVisual } from './tankMesh.ts';
import { VfxManager } from './vfxManager.ts';

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly tankVisual: PlayerTankVisual;
  public readonly vfx: VfxManager;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly enemyMeshes = new Map<number, EnemyMeshBundle>();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly reticleGroup: THREE.Group;
  private readonly reticleRingMat: THREE.MeshBasicMaterial;
  private readonly aaMarker: THREE.Mesh;

  // Camera state & trauma-based screen shake (game-feel + camera-systems)
  private camPos = new THREE.Vector3(0, 27, 29);
  private camLook = new THREE.Vector3(0, 0, 0);
  public shakeStrength = 0.85; // accessibility 0..1
  private trauma = 0;
  private shakePhase = 0;
  private dustAccum = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x8ec5e8);
    this.scene.fog = new THREE.FogExp2(0xd6be9e, 0.0062);

    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 240);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    // Lighting rig (threejs-materials-lighting: Hemisphere fill + sunlit Directional key with fitted shadow camera)
    const hemi = new THREE.HemisphereLight(0xbbe1ff, 0x9b7248, 1.05);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff4db, 2.75);
    this.sunLight.position.set(28, 42, 24);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0005;
    const sc = this.sunLight.shadow.camera;
    sc.near = 5;
    sc.far = 120;
    sc.left = -46;
    sc.right = 46;
    sc.top = 46;
    sc.bottom = -46;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.buildArenaEnvironment();

    this.tankVisual = new PlayerTankVisual();
    this.scene.add(this.tankVisual.root);

    this.vfx = new VfxManager(this.scene);

    // 3D Ground Aim Reticle
    this.reticleGroup = new THREE.Group();
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.42, 28), this.reticleRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    const centerDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.24, 14),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, depthWrite: false }),
    );
    centerDot.rotation.x = -Math.PI / 2;
    this.reticleGroup.add(outerRing, centerDot);
    this.reticleGroup.position.set(0, 0.12, -10);
    this.scene.add(this.reticleGroup);

    // Anti-air lock ring around hovered drone
    this.aaMarker = new THREE.Mesh(
      new THREE.RingGeometry(1.5, 1.85, 24),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.aaMarker.visible = false;
    this.scene.add(this.aaMarker);

    window.addEventListener('resize', this.handleResize);

    // Debug handles per threejs-scene-setup skill
    Object.assign(window, { __roaringScene: this.scene, __roaringRenderer: this.renderer });
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private buildArenaEnvironment(): void {
    // Procedural textured sandy desert battlefield floor with crisp tactical grid
    const groundTex = this.createTerrainTexture();
    const floorSize = ARENA_HALF_SIZE * 2 + 44;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(floorSize, floorSize),
      new THREE.MeshStandardMaterial({
        map: groundTex,
        roughness: 0.92,
        metalness: 0.02,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Arena perimeter hazard border & canyon cliffs
    const cliffMat = new THREE.MeshStandardMaterial({
      color: 0xb66a44,
      roughness: 0.9,
      metalness: 0.05,
    });
    const borderMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      roughness: 0.65,
    });

    const half = ARENA_HALF_SIZE;
    const wallThickness = 2.4;
    const borderSpecs: Array<[number, number, number, number]> = [
      [0, -half - 1.2, half * 2 + 4, wallThickness],
      [0, half + 1.2, half * 2 + 4, wallThickness],
      [-half - 1.2, 0, wallThickness, half * 2 + 4],
      [half + 1.2, 0, wallThickness, half * 2 + 4],
    ];
    for (const [bx, bz, bw, bd] of borderSpecs) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.3, bd), borderMat);
      curb.position.set(bx, 0.65, bz);
      curb.castShadow = true;
      curb.receiveShadow = true;
      this.scene.add(curb);
    }

    // Stylized mesas around outer rim for strong horizon depth & framing
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      const dist = half + 15 + (i % 3) * 7;
      const h = 8 + (i % 4) * 5;
      const r = 6 + (i % 3) * 3.5;
      const mesa = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r, h, 7), cliffMat);
      mesa.position.set(Math.cos(angle) * dist, h * 0.5 - 0.5, Math.sin(angle) * dist);
      mesa.rotation.y = i * 0.8;
      mesa.receiveShadow = true;
      this.scene.add(mesa);
    }

    // Build tactical cover matching ARENA_OBSTACLES 1:1
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xa46542, roughness: 0.88 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b8680, roughness: 0.85 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x6b705c, roughness: 0.7, metalness: 0.15 });

    for (const obs of ARENA_OBSTACLES) {
      if (obs.kind === 'rock') {
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(obs.radius, 0), rockMat);
        rock.scale.set(1, obs.height / (obs.radius * 1.35), 1);
        rock.position.set(obs.x, obs.height * 0.42, obs.z);
        rock.rotation.y = obs.x * 0.3;
        rock.castShadow = true;
        rock.receiveShadow = true;
        this.scene.add(rock);
      } else if (obs.kind === 'wall') {
        const wall = new THREE.Mesh(
          new THREE.BoxGeometry(obs.radius * 1.9, obs.height, obs.radius * 0.9),
          concreteMat,
        );
        wall.position.set(obs.x, obs.height * 0.5, obs.z);
        wall.castShadow = true;
        wall.receiveShadow = true;
        this.scene.add(wall);
      } else if (obs.kind === 'ruin') {
        const ruin = new THREE.Mesh(
          new THREE.CylinderGeometry(obs.radius * 0.85, obs.radius, obs.height, 6),
          concreteMat,
        );
        ruin.position.set(obs.x, obs.height * 0.5, obs.z);
        ruin.castShadow = true;
        ruin.receiveShadow = true;
        this.scene.add(ruin);
      } else {
        const crate = new THREE.Mesh(
          new THREE.BoxGeometry(obs.radius * 1.45, obs.height, obs.radius * 1.45),
          crateMat,
        );
        crate.position.set(obs.x, obs.height * 0.5, obs.z);
        crate.rotation.y = 0.4;
        crate.castShadow = true;
        crate.receiveShadow = true;
        this.scene.add(crate);
      }
    }
  }

  private createTerrainTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    // Warm desert sand base
    ctx.fillStyle = '#cfa978';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle organic grain & dune ripples
    for (let i = 0; i < 3200; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(182, 134, 82, 0.28)' : 'rgba(235, 206, 162, 0.26)';
      ctx.fillRect(x, y, 3, 3);
    }

    // Subtle tactical training range grid
    ctx.strokeStyle = 'rgba(120, 82, 42, 0.22)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 512; p += 128) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    tex.anisotropy = 4;
    return tex;
  }

  public addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + Math.max(0, amount));
  }

  public resetCameraToPlayer(player: PlayerTankState): void {
    this.trauma = 0;
    this.camPos.set(player.x, 26, player.z + 23);
    this.camLook.set(player.x, 0, player.z - 4);
  }

  /**
   * Projects screen mouse coordinates onto the ground plane and detects if aiming over an enemy.
   */
  public screenToAim(
    clientX: number,
    clientY: number,
    enemies: EnemyEntity[],
  ): { x: number; y: number; z: number; hoveredEnemy: EnemyEntity | null } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    // Check ray distance to airborne drones & ground enemies first
    let hoveredEnemy: EnemyEntity | null = null;
    let bestDist = Infinity;
    const ray = this.raycaster.ray;
    const temp = new THREE.Vector3();

    for (const e of enemies) {
      if (!e.alive) continue;
      const spec = ENEMIES[e.type];
      const cy = spec.isFlying ? e.y : 1.4;
      temp.set(e.x, cy, e.z);
      const dToRay = ray.distanceToPoint(temp);
      const pickR = e.radius + (spec.isFlying ? 1.6 : 0.9);
      if (dToRay <= pickR) {
        const dFromCam = ray.origin.distanceTo(temp);
        if (dFromCam < bestDist) {
          bestDist = dFromCam;
          hoveredEnemy = e;
        }
      }
    }

    const hit = new THREE.Vector3();
    const ok = ray.intersectPlane(this.groundPlane, hit);
    if (!ok) {
      return { x: 0, y: 0, z: -10, hoveredEnemy };
    }
    const clampedX = Math.max(-ARENA_HALF_SIZE, Math.min(ARENA_HALF_SIZE, hit.x));
    const clampedZ = Math.max(-ARENA_HALF_SIZE, Math.min(ARENA_HALF_SIZE, hit.z));
    return {
      x: hoveredEnemy ? hoveredEnemy.x : clampedX,
      y: hoveredEnemy && ENEMIES[hoveredEnemy.type].isFlying ? hoveredEnemy.y : 0,
      z: hoveredEnemy ? hoveredEnemy.z : clampedZ,
      hoveredEnemy,
    };
  }

  /**
   * Projects a 3D world point to 2D viewport CSS pixels for crisp HTML HUD overlays.
   */
  public projectToScreen(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) {
      return { x: -999, y: -999, visible: false };
    }
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: (v.x * 0.5 + 0.5) * rect.width,
      y: (-v.y * 0.5 + 0.5) * rect.height,
      visible: true,
    };
  }

  public syncWorld(params: {
    player: PlayerTankState;
    enemies: EnemyEntity[];
    aimX: number;
    aimZ: number;
    hoveredEnemy: EnemyEntity | null;
    liveLoudness01: number;
    activeWeapon: WeaponId | null;
    dt: number;
    isTitleOrbit?: boolean;
  }): void {
    const { player, enemies, aimX, aimZ, hoveredEnemy, liveLoudness01, activeWeapon, dt, isTitleOrbit } =
      params;

    // 1. Sync player tank + rolling track dust
    this.tankVisual.sync(player, liveLoudness01, activeWeapon, dt);
    const speed = Math.hypot(player.vx, player.vz);
    if (speed > 2.2) {
      this.dustAccum += dt * speed;
      if (this.dustAccum >= 2.2) {
        this.dustAccum = 0;
        const backX = player.x - Math.sin(player.hullAngle) * 2.1;
        const backZ = player.z - Math.cos(player.hullAngle) * 2.1;
        this.vfx.spawnDustPuff(backX, backZ);
      }
    }

    // 2. Sync enemy meshes
    const aliveIds = new Set<number>();
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      aliveIds.add(enemy.id);
      let bundle = this.enemyMeshes.get(enemy.id);
      if (!bundle) {
        bundle = createEnemyMesh(enemy.type);
        this.scene.add(bundle.root);
        this.enemyMeshes.set(enemy.id, bundle);
      }
      syncEnemyMesh(bundle, enemy, dt);
    }
    for (const [id, bundle] of this.enemyMeshes.entries()) {
      if (!aliveIds.has(id)) {
        this.scene.remove(bundle.root);
        this.enemyMeshes.delete(id);
      }
    }

    // 3. Move shadow frustum with player tank for crisp shadows everywhere
    this.sunLight.position.set(player.x + 26, 42, player.z + 22);
    this.sunLight.target.position.set(player.x, 0, player.z);
    this.sunLight.target.updateMatrixWorld();

    // 4. Reticle & AA lock indicator
    this.reticleGroup.visible = !isTitleOrbit;
    this.reticleGroup.position.set(aimX, 0.14, aimZ);
    this.reticleGroup.rotation.y += dt * 2.4;
    if (hoveredEnemy) {
      this.reticleRingMat.color.setHex(0xef4444);
      if (ENEMIES[hoveredEnemy.type].isFlying) {
        this.aaMarker.visible = true;
        this.aaMarker.position.set(hoveredEnemy.x, hoveredEnemy.y, hoveredEnemy.z);
        this.aaMarker.lookAt(this.camera.position);
      } else {
        this.aaMarker.visible = false;
      }
    } else {
      this.reticleRingMat.color.setHex(0xfef08a);
      this.aaMarker.visible = false;
    }

    // 5. Smooth tactical chase camera + subtle look-ahead + trauma screen shake
    if (isTitleOrbit) {
      const t = performance.now() * 0.00025;
      this.camera.position.set(
        player.x + Math.sin(t) * 20,
        13.5,
        player.z + Math.cos(t) * 20,
      );
      this.camera.lookAt(player.x, 1.8, player.z);
    } else {
      const lookAheadX = Math.max(-7, Math.min(7, (aimX - player.x) * 0.22));
      const lookAheadZ = Math.max(-7, Math.min(7, (aimZ - player.z) * 0.22));
      const targetCamX = player.x + lookAheadX * 0.55;
      const targetCamY = 26.5;
      const targetCamZ = player.z + 23.5 + lookAheadZ * 0.45;
      const smooth = 1 - Math.exp(-dt * 6.5);
      this.camPos.x += (targetCamX - this.camPos.x) * smooth;
      this.camPos.y += (targetCamY - this.camPos.y) * smooth;
      this.camPos.z += (targetCamZ - this.camPos.z) * smooth;

      const desiredLookX = player.x + lookAheadX;
      const desiredLookZ = player.z + lookAheadZ - 2.2;
      this.camLook.x += (desiredLookX - this.camLook.x) * smooth;
      this.camLook.z += (desiredLookZ - this.camLook.z) * smooth;

      // Real-time trauma decay (independent of hit-stop!)
      if (this.trauma > 0) {
        this.trauma = Math.max(0, this.trauma - dt * 1.45);
        this.shakePhase += dt * 36;
      }
      const shake = this.trauma * this.trauma * this.shakeStrength * 1.35;
      const offX = Math.sin(this.shakePhase * 1.7) * shake;
      const offY = Math.cos(this.shakePhase * 2.3) * shake * 0.65;
      this.camera.position.set(this.camPos.x + offX, this.camPos.y + offY, this.camPos.z);
      this.camera.lookAt(this.camLook.x + offX * 0.4, 0.8, this.camLook.z);
    }

    this.vfx.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
