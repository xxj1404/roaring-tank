import * as THREE from 'three';
import type { PlayerTankState, WeaponId } from '../game/types.ts';
import { WEAPONS } from '../game/balance.ts';

/**
 * Stylized 3D main battle tank with articulated hull, rotating turret,
 * recoiling main cannon, coaxial anti-air MG, flamethrower nozzle,
 * rolling road-wheels, dynamic muzzle light, and a diegetic acoustic roar halo!
 */
export class PlayerTankVisual {
  public readonly root = new THREE.Group();
  private readonly hullGroup = new THREE.Group();
  private readonly turretGroup = new THREE.Group();
  private readonly barrelPivot = new THREE.Group();
  private readonly mainBarrelGroup = new THREE.Group();
  private readonly wheels: THREE.Mesh[] = [];
  private readonly roarHalo: THREE.Mesh;
  private readonly roarHaloMat: THREE.MeshBasicMaterial;
  private readonly overdriveRing: THREE.Mesh;
  private readonly muzzleLight: THREE.PointLight;
  private readonly hullMat: THREE.MeshStandardMaterial;
  private readonly turretMat: THREE.MeshStandardMaterial;
  private readonly speakerCones: THREE.Mesh[] = [];

  private muzzleFlashTimer = 0;

  constructor() {
    this.hullMat = new THREE.MeshStandardMaterial({
      color: 0x4b6344,
      roughness: 0.52,
      metalness: 0.28,
    });
    this.turretMat = new THREE.MeshStandardMaterial({
      color: 0x5c7752,
      roughness: 0.45,
      metalness: 0.32,
    });
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.5,
      metalness: 0.65,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.45,
      metalness: 0.2,
    });
    const trackMat = new THREE.MeshStandardMaterial({
      color: 0x1e2024,
      roughness: 0.85,
      metalness: 0.25,
    });

    this.root.add(this.hullGroup);

    // Lower chassis body
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.78, 4.1), this.hullMat);
    lowerHull.position.set(0, 0.85, 0);
    lowerHull.castShadow = true;
    lowerHull.receiveShadow = true;
    this.hullGroup.add(lowerHull);

    // Sloped glacis armor nose (+Z is forward)
    const glacis = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.5, 0.9), this.hullMat);
    glacis.position.set(0, 0.92, 2.15);
    glacis.rotation.x = 0.42;
    glacis.castShadow = true;
    this.hullGroup.add(glacis);

    // Rear engine deck + twin exhaust vents
    const engineDeck = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.3, 1.3), darkMetal);
    engineDeck.position.set(0, 1.32, -1.35);
    engineDeck.castShadow = true;
    this.hullGroup.add(engineDeck);

    // Front hazard bumper accents
    for (const side of [-1, 1]) {
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 0.28), hazardMat);
      bumper.position.set(side * 1.15, 0.78, 2.38);
      this.hullGroup.add(bumper);

      // Left/Right track housings
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.82, 4.45), trackMat);
      track.position.set(side * 1.55, 0.46, 0);
      track.castShadow = true;
      track.receiveShadow = true;
      this.hullGroup.add(track);

      // Side armor skirts
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 4.1), this.hullMat);
      skirt.position.set(side * 1.9, 0.82, 0);
      skirt.castShadow = true;
      this.hullGroup.add(skirt);

      // Road wheels (5 per side)
      for (let w = -2; w <= 2; w++) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.72, 10), darkMetal);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * 1.55, 0.34, w * 0.84);
        this.hullGroup.add(wheel);
        this.wheels.push(wheel);
      }

      // Headlights
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.16, 0.12),
        new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      );
      lamp.position.set(side * 0.85, 1.12, 2.28);
      this.hullGroup.add(lamp);
    }

    // --- Turret Assembly ---
    this.turretGroup.position.set(0, 1.36, -0.05);
    this.root.add(this.turretGroup);

    const turretBody = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.78, 2.45), this.turretMat);
    turretBody.position.set(0, 0.4, -0.1);
    turretBody.castShadow = true;
    turretBody.receiveShadow = true;
    this.turretGroup.add(turretBody);

    // Commander cupola + radio antenna
    const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.52, 0.28, 12), darkMetal);
    cupola.position.set(-0.48, 0.9, -0.45);
    cupola.castShadow = true;
    this.turretGroup.add(cupola);

    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 1.6, 6), darkMetal);
    antenna.position.set(-0.85, 1.45, -1.05);
    this.turretGroup.add(antenna);

    // Acoustic Megaphone / Roar Speakers mounted on both cheeks of the turret (signature "Roaring Tank" silhouette!)
    const speakerMat = new THREE.MeshStandardMaterial({
      color: 0xea580c,
      roughness: 0.35,
      metalness: 0.45,
    });
    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.58, 12, 1, true), speakerMat);
      horn.rotation.x = -Math.PI / 2;
      horn.position.set(side * 1.24, 0.48, 0.45);
      horn.castShadow = true;
      this.turretGroup.add(horn);
      this.speakerCones.push(horn);
    }

    // Barrel pivot (for AA pitch elevation)
    this.barrelPivot.position.set(0, 0.45, 1.0);
    this.turretGroup.add(this.barrelPivot);

    // Mantlet
    const mantlet = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.56, 0.55), darkMetal);
    mantlet.castShadow = true;
    this.barrelPivot.add(mantlet);

    // Recoiling main cannon barrel
    this.barrelPivot.add(this.mainBarrelGroup);
    const barrelTube = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.21, 2.35, 12), darkMetal);
    barrelTube.rotation.x = Math.PI / 2;
    barrelTube.position.set(0, 0, 1.2);
    barrelTube.castShadow = true;
    this.mainBarrelGroup.add(barrelTube);

    const muzzleBrake = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.36, 0.55), darkMetal);
    muzzleBrake.position.set(0, 0, 2.42);
    muzzleBrake.castShadow = true;
    this.mainBarrelGroup.add(muzzleBrake);

    // Coaxial Anti-Air MG barrel (right side)
    const mgBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.4, 8), darkMetal);
    mgBarrel.rotation.x = Math.PI / 2;
    mgBarrel.position.set(0.55, 0.14, 0.85);
    this.barrelPivot.add(mgBarrel);

    // Flamethrower ignition nozzle (left side)
    const flameNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.25, 8), hazardMat);
    flameNozzle.rotation.x = Math.PI / 2;
    flameNozzle.position.set(-0.55, 0.05, 0.78);
    this.barrelPivot.add(flameNozzle);

    // Dynamic muzzle flash point light
    this.muzzleLight = new THREE.PointLight(0xffaa33, 0, 18, 1.6);
    this.muzzleLight.position.set(0, 0.2, 2.8);
    this.mainBarrelGroup.add(this.muzzleLight);

    // Diegetic Acoustic Roar Halo on the ground around tank (reacts live to microphone loudness!)
    this.roarHaloMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.roarHalo = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.05, 40), this.roarHaloMat);
    this.roarHalo.rotation.x = -Math.PI / 2;
    this.roarHalo.position.y = 0.08;
    this.root.add(this.roarHalo);

    // Overdrive aura ring (visible during WAAAGH overdrive)
    this.overdriveRing = new THREE.Mesh(
      new THREE.RingGeometry(3.2, 3.65, 36),
      new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.overdriveRing.rotation.x = -Math.PI / 2;
    this.overdriveRing.position.y = 0.11;
    this.root.add(this.overdriveRing);
  }

  public flashMuzzle(colorHex: number, intensity: number): void {
    this.muzzleLight.color.setHex(colorHex);
    this.muzzleLight.intensity = 6 + intensity * 12;
    this.muzzleFlashTimer = 0.14;
  }

  public sync(state: PlayerTankState, liveLoudness01: number, activeWeapon: WeaponId | null, dt: number): void {
    this.root.position.set(state.x, 0, state.z);
    this.hullGroup.rotation.y = state.hullAngle;
    this.turretGroup.rotation.y = state.turretAngle;
    this.barrelPivot.rotation.x = -state.barrelPitch;
    this.mainBarrelGroup.position.z = -state.barrelRecoil;

    // Spin wheels according to traveled distance
    for (const w of this.wheels) {
      w.rotation.x = state.trackDistance * 1.8;
    }

    // Speaker cones pulse dynamically with your voice!
    const pulse = 1 + liveLoudness01 * 0.42;
    for (const cone of this.speakerCones) {
      cone.scale.set(pulse, 1 + liveLoudness01 * 0.2, pulse);
    }

    // Roar halo reflects live mic power + weapon color
    const haloScale = 1 + liveLoudness01 * 0.85;
    this.roarHalo.scale.set(haloScale, haloScale, 1);
    const haloWeapon = activeWeapon ?? state.lastWeapon;
    this.roarHaloMat.color.setHex(WEAPONS[haloWeapon].accentHex);
    this.roarHaloMat.opacity = 0.16 + liveLoudness01 * 0.65;

    // Overdrive ring
    const odMat = this.overdriveRing.material as THREE.MeshBasicMaterial;
    if (state.overdriveTimer > 0) {
      odMat.opacity = 0.45 + Math.sin(performance.now() * 0.015) * 0.25;
      this.overdriveRing.rotation.z += dt * 3;
    } else {
      odMat.opacity = 0;
    }

    // Hit flash feedback on armor
    if (state.hitFlashTimer > 0) {
      this.hullMat.emissive.setHex(0x991b1b);
      this.turretMat.emissive.setHex(0x991b1b);
    } else if (state.overdriveTimer > 0) {
      this.hullMat.emissive.setHex(0x14532d);
      this.turretMat.emissive.setHex(0x14532d);
    } else {
      this.hullMat.emissive.setHex(0x000000);
      this.turretMat.emissive.setHex(0x000000);
    }

    // Decay muzzle light
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - dt);
      if (this.muzzleFlashTimer <= 0) {
        this.muzzleLight.intensity = 0;
      }
    }
  }
}
