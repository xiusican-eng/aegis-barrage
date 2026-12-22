import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ASSET_SOURCES } from 'virtual:aegis-assets';
import {
  CONFIG, ENEMY_DEFS, PALETTE,
  type BossKind, type EnemyKind,
} from '../sim/config';
import type { GameWorld, PlayerBullet, MaterialDrop } from '../sim/world';
import { anchorInRoot, loadEnvironment, loadNormalizedModel, type NormalizedModel } from './asset-loader';
import { SpaceBackground } from './background';
import {
  createBoltGeometry, createCrystalGeometry, createHdrGlowMaterial, createMissileMesh,
  createThruster, InstancedBulletBatch, ParticleField, TrailRibbon,
} from './vfx';
import { createShowcase } from './showcase';

type ModelName = EnemyKind | 'aegis' | 'drone' | 'turret' | 'shield_node' | 'asteroid_01' | 'asteroid_02' | 'asteroid_03' | BossKind;

interface ShipView {
  root: THREE.Group;
  flame: THREE.Group;
  model: NormalizedModel;
  tintMaterials: { material: THREE.MeshStandardMaterial; baseColor: THREE.Color }[];
  baseEmissive: { material: THREE.MeshStandardMaterial; color: THREE.Color; intensity: number }[];
  lastHp: number;
  shadow?: THREE.Mesh;
}

interface RingEffect { mesh: THREE.Mesh; age: number; life: number; grow: number; startScale: number }
interface BeamView { group: THREE.Group; beam: THREE.Mesh; warning: THREE.Mesh; core: THREE.Mesh; halo: THREE.Mesh }

const MODEL_FILES: Record<ModelName, string> = {
  aegis: 'aegis', drone: 'drone', turret: 'turret', shield_node: 'shield_node',
  asteroid_01: 'asteroid_01', asteroid_02: 'asteroid_02', asteroid_03: 'asteroid_03',
  wasp: 'wasp', razor: 'razor', pod: 'pod', lancer: 'lancer', manta: 'manta', crab: 'crab',
  wraith: 'wraith', carrier: 'carrier', sower: 'sower', helix: 'helix', serpent: 'serpent', bulwark: 'bulwark',
  dreadnought: 'dreadnought', hive_lord: 'hive_lord', twin: 'dreadnought', leviathan: 'leviathan',
};

const MODEL_SIZES: Record<ModelName, number> = {
  aegis: 3, drone: 1, turret: 1.4, shield_node: 1.7,
  asteroid_01: 2.4, asteroid_02: 2.9, asteroid_03: 3.4,
  wasp: 1.6, razor: 2.8, pod: 2.6, lancer: 3.2, manta: 3.4, crab: 3,
  wraith: 2.2, carrier: 5.2, sower: 2.8, helix: 2.8, serpent: 7.5, bulwark: 3,
  dreadnought: 7, hive_lord: 7.5, twin: 7, leviathan: 20,
};

const FLASH_COLOR = new THREE.Color(0xffffff);
/** Ships hover above the combat plane so the ground shadow separates from the hull. */
const PLAYER_HOVER_Y = 0.9;

const BOSS_PART_ANCHORS: Record<string, string> = {
  turret_L: 'turret_L', turret_R: 'turret_R',
  turret_FL: 'turret_FL', turret_FR: 'turret_FR',
  turret_AL: 'turret_AL', turret_AR: 'turret_AR',
  node_1: 'shield_node_01', node_2: 'shield_node_02', node_3: 'shield_node_03', node_4: 'shield_node_04',
};

export class GameRenderer {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly composer: EffectComposer;
  readonly overlay: HTMLDivElement;
  private bloom: UnrealBloomPass;
  private background = new SpaceBackground();
  private particles = new ParticleField(900);
  private models = new Map<ModelName, NormalizedModel>();
  private enemies = new Map<number, ShipView>();
  private bossViews = new Map<number, ShipView>();
  private bossPartNodes = new Map<string, THREE.Object3D>();
  private player?: ShipView;
  private playerShield?: THREE.Mesh;
  private allyViews: ShipView[] = [];
  private titleFleet: THREE.Object3D[] = [];
  private playerBolts: InstancedBulletBatch;
  private enemyDiamonds: InstancedBulletBatch;
  private enemyOrbs: InstancedBulletBatch;
  private enemyWalls: InstancedBulletBatch;
  private enemyShards: InstancedBulletBatch;
  private allyBolts: InstancedBulletBatch;
  private missileMeshes: THREE.Group[] = [];
  private missileRibbons: TrailRibbon[] = [];
  private dropMesh: THREE.InstancedMesh;
  private asteroidMeshes: Map<number, { mesh: THREE.Group; variant: number }> = new Map();
  private beamViews: Map<number, BeamView> = new Map();
  private mineMeshes: Map<number, THREE.Group> = new Map();
  private wellMeshes: Map<number, THREE.Group> = new Map();
  private gateMeshes: Map<number, THREE.Group> = new Map();
  private ringMesh: THREE.Mesh;
  private rings: RingEffect[] = [];
  private bars = new Map<number, HTMLDivElement>();
  private bossBarElements = new Map<string, { container: HTMLDivElement; fill: HTMLDivElement; label: HTMLSpanElement }>();
  private previousHp = 100;
  private trauma = 0;
  private traumaBudget = 0;
  private showcase?: THREE.Group;
  private viewportWidth = 1280;
  private viewportHeight = 720;
  private flashWhite = 0;

  constructor(container: HTMLElement) {
    this.scene.background = new THREE.Color(0x060a14);
    this.scene.fog = new THREE.FogExp2(0x050912, 0.0055);
    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 16 / 9, CONFIG.camera.near, CONFIG.camera.far);
    this.positionGameCamera();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute('aria-label', 'Aegis Barrage 3D battlefield');
    container.appendChild(this.renderer.domElement);
    this.overlay = document.createElement('div');
    this.overlay.className = 'world-overlay';
    container.appendChild(this.overlay);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.38, 0.32, 0.72);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    const hemisphere = new THREE.HemisphereLight(0x8bb9d8, 0x101426, 0.95);
    this.scene.add(hemisphere);
    const key = new THREE.DirectionalLight(0xffe2bd, 2.55);
    key.position.set(-16, 30, 14);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -44; key.shadow.camera.right = 44;
    key.shadow.camera.top = 42; key.shadow.camera.bottom = -42;
    key.shadow.camera.near = 1; key.shadow.camera.far = 96;
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(PALETTE.friendly, 1.9);
    rim.position.set(14, 14, -24);
    this.scene.add(rim);
    const fill = new THREE.DirectionalLight(0x7458ff, 0.55);
    fill.position.set(24, 8, 22);
    this.scene.add(fill);
    const heroLight = new THREE.PointLight(0xbfeaff, 14, 26, 2);
    heroLight.position.set(0, 9, 10);
    this.scene.add(heroLight);
    this.scene.add(this.background.group, this.particles.points);

    this.playerBolts = new InstancedBulletBatch(createBoltGeometry(0.078, 0.86), createHdrGlowMaterial(PALETTE.friendlyBullet, 1.55), CONFIG.caps.playerBullets, this.scene);
    this.allyBolts = new InstancedBulletBatch(createBoltGeometry(0.07, 0.72), createHdrGlowMaterial(0x9cf0ff, 1.7), 64, this.scene);
    this.enemyDiamonds = new InstancedBulletBatch(createBoltGeometry(0.22, 0.82), createHdrGlowMaterial(PALETTE.enemyAimed, 2.4), CONFIG.caps.enemyBullets, this.scene, true);
    this.enemyOrbs = new InstancedBulletBatch(new THREE.IcosahedronGeometry(0.32, 1), createHdrGlowMaterial(PALETTE.enemyRing, 2.1), CONFIG.caps.enemyBullets, this.scene, true);
    this.enemyWalls = new InstancedBulletBatch(new THREE.BoxGeometry(0.46, 0.46, 0.46), createHdrGlowMaterial(0xff8a2a, 2.5), 128, this.scene);
    this.enemyShards = new InstancedBulletBatch(new THREE.TetrahedronGeometry(0.3), createHdrGlowMaterial(PALETTE.enemyPlasma, 3), 96, this.scene);
    this.dropMesh = new THREE.InstancedMesh(createCrystalGeometry(), createHdrGlowMaterial(PALETTE.gold, 2.0, 0.95), CONFIG.caps.drops);
    this.dropMesh.count = 0;
    this.dropMesh.frustumCulled = false;
    this.scene.add(this.dropMesh);
    this.ringMesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64), createHdrGlowMaterial(0x7dffea, 1.5, 0.4));
    this.ringMesh.rotation.x = -Math.PI / 2;
    this.ringMesh.visible = false;
    this.scene.add(this.ringMesh);
    this.resize();
  }

  async init(showcase = false): Promise<void> {
    const hdrPath = Object.keys(ASSET_SOURCES).find((path) => path.startsWith('assets/hdri/') && path.endsWith('.hdr'));
    if (hdrPath) this.scene.environment = await loadEnvironment(this.renderer, hdrPath as `assets/${string}`);
    else {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
    }
    this.scene.environmentIntensity = 0.55;
    if (showcase) {
      this.showcase = await createShowcase(this.scene);
      this.camera.fov = 48;
      this.camera.far = 600;
      this.scene.background = new THREE.Color(0x071426);
      this.camera.position.set(25, 24, 40);
      this.camera.lookAt(0, 0, -9);
      this.camera.updateProjectionMatrix();
      return;
    }
    const names = new Set<ModelName>(Object.values(MODEL_FILES) as ModelName[]);
    const loaded = await Promise.all([...names].map(async (name) => {
      const file = MODEL_FILES[name];
      return [name, await loadNormalizedModel(`assets/models/${file}.glb`, MODEL_SIZES[name])] as const;
    }));
    this.models = new Map(loaded);
    this.player = this.createShip('aegis', true);
    // Armor read-out is a slim hull contour, not a big ring around the ship.
    this.playerShield = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.028, 8, 56), createHdrGlowMaterial(PALETTE.friendly, 1.3, 0.3));
    this.playerShield.rotation.x = -Math.PI / 2;
    this.playerShield.position.y = -0.32;
    this.playerShield.scale.set(1, 0.72, 1);
    this.player.root.add(this.playerShield);
    this.scene.add(this.player.root);
    this.createTitleFleet();
  }

  resize(): void {
    const width = window.innerWidth, height = window.innerHeight;
    this.viewportWidth = width; this.viewportHeight = height;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.particles.setPixelScale(height);
  }

  resetCombat(): void {
    for (const view of this.enemies.values()) {
      this.scene.remove(view.root);
      this.disposeOwnedShip(view);
    }
    this.enemies.clear();
    for (const view of this.bossViews.values()) {
      this.scene.remove(view.root);
      this.disposeOwnedShip(view);
    }
    this.bossViews.clear();
    this.bossPartNodes.clear();
    for (const ally of this.allyViews) {
      this.scene.remove(ally.root);
      this.disposeSharedShipThruster(ally);
    }
    this.allyViews = [];
    this.clearBars();
    this.clearBossBars();
    this.playerBolts.update([]);
    this.enemyDiamonds.update([]);
    this.enemyOrbs.update([]);
    this.enemyWalls.update([]);
    this.enemyShards.update([]);
    this.allyBolts.update([]);
    for (const missile of this.missileMeshes) this.scene.remove(missile);
    this.missileMeshes = [];
    for (const ribbon of this.missileRibbons) this.scene.remove(ribbon.mesh);
    this.missileRibbons = [];
    for (const { mesh } of this.asteroidMeshes.values()) this.scene.remove(mesh);
    this.asteroidMeshes.clear();
    for (const view of this.beamViews.values()) this.scene.remove(view.group);
    this.beamViews.clear();
    for (const mesh of this.mineMeshes.values()) this.scene.remove(mesh);
    this.mineMeshes.clear();
    for (const mesh of this.wellMeshes.values()) this.scene.remove(mesh);
    this.wellMeshes.clear();
    for (const mesh of this.gateMeshes.values()) this.scene.remove(mesh);
    this.gateMeshes.clear();
    this.dropMesh.count = 0;
    for (const effect of this.rings) {
      this.scene.remove(effect.mesh);
      effect.mesh.geometry.dispose();
      (effect.mesh.material as THREE.Material).dispose();
    }
    this.rings = [];
    for (const mesh of this.shadowBlobs.values()) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.shadowBlobs.clear();
    this.particles.reset();
    this.trauma = 0;
    this.traumaBudget = 0;
    this.previousHp = 100;
    this.flashWhite = 0;
  }

  render(world: GameWorld, frameDt: number): void {
    this.frameCount += 1;
    this.positionGameCamera();
    this.background.update(world.time, world.player.x, this.viewportHeight);
    this.updatePlayer(world);
    this.updateAllies(world);
    this.updateEnemies(world);
    this.updateBosses(world);
    this.updateBullets(world);
    this.updateMissiles(world);
    this.updateHazards(world, frameDt);
    this.updateDrops(world);
    this.updateEffects(world, frameDt);
    this.updateBars(world);
    this.updateBossBars();
    this.previousHp = world.player.hp;
    const density = world.enemyBullets.length / CONFIG.caps.enemyBullets;
    const target = 0.38 * (1 - Math.min(0.4, density * 0.55));
    this.bloom.strength = THREE.MathUtils.lerp(this.bloom.strength, target, 0.05);
    this.composer.render();
  }

  renderTitle(time: number, dt: number): void {
    this.frameCount += 1;
    this.positionGameCamera();
    this.background.update(time, Math.sin(time * 0.3) * 3, this.viewportHeight);
    if (this.player) {
      if (this.playerShield) this.playerShield.visible = false;
      this.player.root.visible = true;
      this.player.root.position.set(Math.sin(time * 0.55) * 1.2, 0.8, 12);
      this.player.root.rotation.z = Math.sin(time * 0.55) * -0.12;
      this.animateFlame(this.player.flame, time);
    }
    for (let i = 0; i < this.titleFleet.length; i += 1) {
      const ship = this.titleFleet[i];
      ship.visible = true;
      ship.position.z += dt * (2.2 + i * 0.2);
      if (ship.position.z > 2) ship.position.z = -24 - i * 3;
      ship.rotation.z = Math.sin(time + i) * 0.08;
    }
    for (const batch of [this.playerBolts, this.enemyDiamonds, this.enemyOrbs, this.enemyWalls, this.enemyShards, this.allyBolts]) batch.update([]);
    this.dropMesh.count = 0;
    this.updateEffects(undefined, dt);
    this.clearBars();
    this.composer.render();
  }

  renderShowcase(time: number): void {
    this.background.update(time, 0, this.viewportHeight);
    if (this.showcase) {
      for (let i = 0; i < this.showcase.children.length; i += 1) {
        const model = this.showcase.children[i];
        model.position.y = 0.9 + Math.sin(time * 0.8 + i) * 0.12;
      }
    }
    this.composer.render();
  }

  projectPlayer(world: GameWorld): { x: number; y: number } {
    const point = new THREE.Vector3(world.player.x, 0.7, world.player.z).project(this.camera);
    return { x: (point.x * 0.5 + 0.5) * this.viewportWidth, y: (-point.y * 0.5 + 0.5) * this.viewportHeight };
  }

  /** QA probe: normalised screen coordinates of key entities. */
  debugSnapshot(): { enemies: { kind: string; x: number; y: number }[]; boss: { kind: string; x: number; y: number } | null; bullets: number } {
    const enemies: { kind: string; x: number; y: number }[] = [];
    for (const [id, view] of this.enemies) {
      const point = view.root.getWorldPosition(new THREE.Vector3()).project(this.camera);
      enemies.push({ kind: String(id), x: point.x * 0.5 + 0.5, y: -point.y * 0.5 + 0.5 });
    }
    let boss: { kind: string; x: number; y: number } | null = null;
    for (const view of this.bossViews.values()) {
      const point = view.root.getWorldPosition(new THREE.Vector3()).project(this.camera);
      boss = { kind: 'boss', x: point.x * 0.5 + 0.5, y: -point.y * 0.5 + 0.5 };
      break;
    }
    return { enemies, boss, bullets: this.enemyOrbs.mesh.count + this.enemyDiamonds.mesh.count };
  }

  debugSceneMeshes(): unknown[] {
    const out: unknown[] = [];
    for (const view of this.bossViews.values()) {
      view.root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        // `visible` is the mesh's own flag; `rendered` also honours hidden ancestors
        // (e.g. a destroyed turret's parent group), which is what QA actually needs.
        let rendered = object.visible;
        for (let node: THREE.Object3D | null = object; node && rendered; node = node.parent) rendered = node.visible;
        out.push({
          name: object.name,
          visible: object.visible,
          rendered,
          scale: object.scale.toArray().map((v) => Number(v.toFixed(2))),
          position: object.position.toArray().map((v) => Number(v.toFixed(2))),
          mats: materials.map((m) => ({
            name: m.name,
            color: (m as THREE.MeshStandardMaterial).color?.getHexString(),
            emissive: (m as THREE.MeshStandardMaterial).emissive?.getHexString(),
            ei: (m as THREE.MeshStandardMaterial).emissiveIntensity,
            opacity: m.transparent ? (m as THREE.MeshStandardMaterial).opacity : 1,
          })),
        });
      });
      break;
    }
    return out;
  }

  debugMaterials(): unknown[] {
    const out: unknown[] = [];
    for (const view of this.bossViews.values()) {
      for (const entry of view.tintMaterials) {
        out.push({ name: entry.material.name, color: entry.material.color.getHexString(), metal: entry.material.metalness, rough: entry.material.roughness, emissive: entry.material.emissive.getHexString(), ei: entry.material.emissiveIntensity, env: entry.material.envMapIntensity });
      }
      break;
    }
    return out;
  }

  /** Read-only QA view proving material/flash isolation and rendered beam anchoring. */
  debugCombatVisuals(): unknown {
    return {
      memory: { geometries: this.renderer.info.memory.geometries },
      enemies: [...this.enemies.entries()].map(([id, view]) => ({
        id,
        flash: view.baseEmissive.map((entry) => Number(entry.material.emissiveIntensity.toFixed(4))),
        emissive: view.baseEmissive.map((entry) => entry.material.emissive.getHexString()),
        materials: view.tintMaterials.map((entry) => entry.material.uuid),
      })),
      beams: [...this.beamViews.entries()].map(([id, view]) => ({
        id,
        x: view.group.position.x,
        z: view.group.position.z,
        angle: view.group.rotation.y,
        active: view.beam.visible,
      })),
    };
  }

  /** Kick a trauma impulse (screen shake). `budgeted` clamps rapid-fire small kills. */
  addTrauma(amount: number, budgeted = false): void {
    if (budgeted) {
      if (this.traumaBudget > 0.55) return;
      this.traumaBudget = Math.min(1, this.traumaBudget + 0.06);
    }
    this.trauma = Math.min(1, this.trauma + amount);
  }

  whiteFlash(amount: number): void {
    this.flashWhite = Math.min(0.8, this.flashWhite + amount);
  }

  /** Deterministic per-frame emission gate (render-only; keeps the sim's PRNG untouched). */
  private frameCount = 0;
  private frameTick(id: number, every: number): boolean {
    return (this.frameCount + id) % every === 0;
  }

  private positionGameCamera(): void {
    const pitch = CONFIG.camera.pitch * Math.PI / 180;
    this.trauma = Math.max(0, this.trauma - 0.028);
    this.traumaBudget = Math.max(0, this.traumaBudget - 0.018);
    const shake = this.trauma * this.trauma * 0.62;
    const now = performance.now();
    this.camera.position.set(
      Math.sin(now * 0.051) * shake,
      Math.sin(pitch) * CONFIG.camera.distance,
      Math.cos(pitch) * CONFIG.camera.distance + Math.cos(now * 0.043) * shake,
    );
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
  }

  private buildMaterials(view: ShipView, tint: number, elite: boolean): void {
    view.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (view.tintMaterials.some((entry) => entry.material === material)) continue;
        view.tintMaterials.push({ material, baseColor: material.color.clone() });
        view.baseEmissive.push({ material, color: material.emissive.clone(), intensity: material.emissiveIntensity });
      }
    });
    if (elite) {
      for (let i = 0; i < view.tintMaterials.length; i += 1) {
        const entry = view.tintMaterials[i];
        entry.material.emissive.lerp(new THREE.Color(PALETTE.elite), 0.5);
        entry.material.emissiveIntensity = Math.max(entry.material.emissiveIntensity, 1.4);
        // Hit-flash restores this elite-treated baseline, not the pre-tint GLB value.
        view.baseEmissive[i].color.copy(entry.material.emissive);
        view.baseEmissive[i].intensity = entry.material.emissiveIntensity;
      }
    } else if (tint !== 0xffffff) {
      const color = new THREE.Color(tint);
      // Warm accent on the darkest shells keeps hostile silhouettes legible against the
      // cold background without tinting the entire hull.
      for (const entry of view.tintMaterials) {
        const luminance = entry.material.color.r * 0.3 + entry.material.color.g * 0.6 + entry.material.color.b * 0.1;
        entry.material.color.lerp(color, luminance < 0.16 ? 0.32 : 0.1);
      }
    }
  }

  /**
   * `Object3D.clone()` shares materials. Cached materials are only for static title /
   * friendly views; every live hostile gets an owned copy so hit flash is instance-local.
   */
  private materialCache = new Map<string, THREE.Material | THREE.Material[]>();

  /**
   * `unique` bypasses the shared cache entirely: the caller owns fresh materials and
   * must dispose them when the view goes away. Used by bosses, whose hulls are mutated
   * in place (darkening, hit flash, enrage) and can exist as two indistinguishable twins.
   */
  private cloneWithOwnMaterials(root: THREE.Object3D, key: string, unique = false): THREE.Object3D {
    const clone = root.clone(true);
    clone.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
      const cloned = sourceMaterials.map((material, index) => {
        if (unique) return (material as THREE.Material).clone();
        const cacheKey = `${key}:${material.uuid}:${index}`;
        let existing = this.materialCache.get(cacheKey);
        if (!existing) {
          existing = (material as THREE.Material).clone();
          this.materialCache.set(cacheKey, existing);
        }
        return existing as THREE.Material;
      });
      object.material = Array.isArray(object.material) ? cloned : cloned[0];
    });
    return clone;
  }

  /** Dispose materials owned by one combat instance (never dispose shared cache entries). */
  private disposeOwnedMaterials(root: THREE.Object3D): void {
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    });
  }

  /** GLB geometry is shared; only the per-ship thruster owns freshly allocated geometry. */
  private disposeOwnedShip(view: ShipView): void {
    view.flame.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    this.disposeOwnedMaterials(view.root);
  }

  /** Cached hull materials stay alive, but a removed wingman's private flame is released. */
  private disposeSharedShipThruster(view: ShipView): void {
    view.flame.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    });
  }

  private createShip(name: ModelName, friendly: boolean, tint = 0xffffff, elite = false, uniqueInstance = false): ShipView {
    // Never throw out of the rAF callback: an uncaught error there kills the render
    // loop permanently. Fall back to the hull actually present, then to the aegis.
    const model = this.models.get(name) ?? this.models.get(MODEL_FILES[name] as ModelName) ?? this.models.get('aegis');
    if (!model) throw new Error(`No models loaded (requested: ${name})`);
    // A cache is safe only for immutable/static instances. Combat hulls mutate their
    // emissive channels on every hit and therefore always take the unique path.
    const cacheKey = `${name}:${tint}:${elite ? 1 : 0}:${friendly ? 1 : 0}`;
    const root = this.cloneWithOwnMaterials(model.root, cacheKey, uniqueInstance) as THREE.Group;
    root.visible = true;
    root.position.y = 0.7;
    const flame = createThruster(friendly ? PALETTE.friendly : 0xff6338, friendly ? 2.4 : 1.1, friendly ? 0.3 : 0.18);
    flame.position.copy(anchorInRoot(root, 'anchor_tail', new THREE.Vector3(0, 0, model.size.z * 0.35)));
    root.add(flame);
    const view: ShipView = { root, flame, model, tintMaterials: [], baseEmissive: [], lastHp: Infinity };
    this.buildMaterials(view, tint, elite);
    return view;
  }

  private createTitleFleet(): void {
    (['wasp', 'razor', 'manta', 'crab'] as EnemyKind[]).forEach((name, index) => {
      const view = this.createShip(name, false);
      view.root.rotation.y = Math.PI;
      view.root.position.set((index - 1.5) * 9, 0.8, -10 - index * 6);
      this.titleFleet.push(view.root);
      this.scene.add(view.root);
    });
    const boss = this.createShip('leviathan', false);
    boss.root.rotation.y = Math.PI;
    boss.root.position.set(0, 1.4, -30);
    this.titleFleet.push(boss.root);
    this.scene.add(boss.root);
  }

  private updatePlayer(world: GameWorld): void {
    if (!this.player) return;
    for (const ship of this.titleFleet) ship.visible = false;
    const visible = world.mode !== 'gameover' || world.player.hp > 0;
    this.player.root.visible = visible;
    this.player.root.position.set(world.player.x, PLAYER_HOVER_Y + Math.sin(world.time * 4) * 0.04, world.player.z);
    this.player.root.rotation.z = THREE.MathUtils.lerp(this.player.root.rotation.z, world.player.bank, 0.18);
    this.player.root.rotation.x = THREE.MathUtils.lerp(this.player.root.rotation.x, world.player.pitch, 0.16);
    if (this.playerShield) {
      this.playerShield.visible = visible && (world.player.invulnerable > 0 || world.upgrades.armor > 0);
      (this.playerShield.material as THREE.MeshBasicMaterial).opacity = world.player.invulnerable > 0
        ? 0.34 + Math.sin(world.time * 12) * 0.14
        : 0.13 + world.upgrades.armor * 0.02;
    }
    this.animateFlame(this.player.flame, world.time);
    this.particles.trail(world.player.x, 0.62, world.player.z + 1.5, -world.player.vx * 0.2, 1.4, PALETTE.friendly, 2, 0.16, 0.3);
    if (world.player.hp < this.previousHp) {
      this.addTrauma(0.75);
      this.whiteFlash(0.22);
      this.particles.burst(world.player.x, world.player.z, PALETTE.friendly, 26, 8);
      this.spawnRing(world.player.x, world.player.z, 0x65dfff, 0.42, 8, 0.7, 0.65);
    }
  }

  private updateAllies(world: GameWorld): void {
    while (this.allyViews.length < world.allies.length) {
      const view = this.createShip('drone', true);
      this.allyViews.push(view);
      this.scene.add(view.root);
    }
    for (let i = 0; i < this.allyViews.length; i += 1) {
      const view = this.allyViews[i];
      const ally = world.allies[i];
      if (!ally) { view.root.visible = false; continue; }
      view.root.visible = ally.alive;
      if (!ally.alive) continue;
      view.root.position.set(ally.x, 0.62 + Math.sin(world.time * 6 + ally.index) * 0.05, ally.z);
      view.root.rotation.z = THREE.MathUtils.lerp(view.root.rotation.z, -ally.vx * 0.02, 0.2);
      this.animateFlame(view.flame, world.time + ally.index * 1.7);
      this.particles.trail(ally.x, 0.55, ally.z + 0.5, 0, 0.8, PALETTE.friendly, 1, 0.1, 0.22);
    }
  }

  private updateEnemies(world: GameWorld): void {
    const aliveIds = new Set<number>();
    for (const enemy of world.enemies) {
      aliveIds.add(enemy.id);
      let view = this.enemies.get(enemy.id);
      if (!view) {
        view = this.createShip(enemy.kind as ModelName, false, enemy.tint, enemy.isElite, true);
        view.root.rotation.y = Math.PI;
        view.root.scale.setScalar(enemy.scale);
        this.enemies.set(enemy.id, view);
        this.scene.add(view.root);
      }
      view.root.visible = enemy.alive;
      const bob = Math.sin(enemy.age * 3 + enemy.phase) * 0.08;
      view.root.position.set(enemy.x, 0.66 + bob, enemy.z);
      view.root.rotation.z = enemy.kind === 'wraith'
        ? Math.sin(enemy.age * 2.2 + enemy.phase) * -0.26
        : Math.sin(enemy.age * 2.8 + enemy.phase) * 0.06;
      if (enemy.kind === 'pod' || enemy.kind === 'helix') view.root.rotation.y = Math.PI + enemy.spin;
      this.animateFlame(view.flame, world.time + enemy.phase, enemy.variant === 'elite' ? 1.4 : 1.0);
      this.applyHitFlash(view, enemy.hitFlash, enemy.radius > 2 ? 0.22 : 0.58);
      if (enemy.z > -26 && enemy.z < 22 && this.frameTick(enemy.id, 2)) {
        this.particles.trail(enemy.x, 0.6 + bob, enemy.z + ENEMY_DEFS[enemy.kind].size * 0.4, 0, 1.4, enemy.isElite ? PALETTE.elite : 0xff6a32, 1, 0.12, 0.26);
      }
      // Contact shadow blobs keep the 3D reading even for tiny S-tier ships.
      if (enemy.variant === 'elite' || enemy.radius > 1.6) {
        this.shadowBlob(enemy.id, enemy.x, enemy.z, enemy.radius, enemy.isElite);
      }
      view.lastHp = enemy.hp;
    }
    this.pruneShadowBlobs(aliveIds);
    for (const [id, view] of this.enemies) {
      if (aliveIds.has(id)) continue;
      const position = view.root.position;
      const onscreen = position.z > -32 && position.z < 26 && Math.abs(position.x) < 64;
      if (view.lastHp <= 0 && onscreen) {
        const heavy = view.model.size.x > 3.4;
        this.particles.burst(position.x, position.z, 0xff7a2a, heavy ? 46 : 30, heavy ? 12 : 9, { size: heavy ? 0.3 : 0.22, life: heavy ? 0.65 : 0.45 });
        this.particles.burst(position.x, position.z, 0xfff0c0, heavy ? 14 : 8, 5, { size: 0.34, life: 0.2, gravity: 0 });
        this.spawnRing(position.x, position.z, 0xff8a45, heavy ? 0.55 : 0.4, heavy ? 9 : 6, 0.8, 0.55);
        this.addTrauma(heavy ? 0.28 : 0.14, true);
      } else if (onscreen) {
        // Exited the field: no explosion, just recycle.
      }
      this.scene.remove(view.root);
      this.disposeOwnedShip(view);
      this.enemies.delete(id);
      const bar = this.bars.get(id);
      bar?.remove(); this.bars.delete(id);
    }
  }

  private applyHitFlash(view: ShipView, flash: number, max: number): void {
    const amount = Math.min(max, flash);
    for (let i = 0; i < view.tintMaterials.length; i += 1) {
      const entry = view.tintMaterials[i];
      const base = view.baseEmissive[i];
      // Pure assignment (never read-modify-write) so the flash always settles back to base.
      entry.material.emissive.copy(base.color).lerp(FLASH_COLOR, amount * 0.7);
      // A crisp pulse, not an HDR stack: repeated hits restart the same bounded curve.
      entry.material.emissiveIntensity = base.intensity + amount * 0.9;
    }
  }

  private updateBosses(world: GameWorld): void {
    const aliveIds = new Set<number>();
    for (const boss of world.bosses) {
      aliveIds.add(boss.id);
      let view = this.bossViews.get(boss.id);
      if (!view) {
        // `boss.kind` is a BossKind, not necessarily a loaded model key: the twin
        // dreadnought reuses the dreadnought hull. Always resolve through MODEL_FILES.
        const modelName = (MODEL_FILES[boss.kind] ?? 'dreadnought') as ModelName;
        const tint = boss.kind === 'hive_lord' ? 0xc07dff : boss.kind === 'twin' ? 0xa9bde0 : 0xffffff;
        // Each boss owns its materials: the twin pair and the repeated dreadnought
        // encounters must not share hit-flash / enrage / darkening state.
        view = this.createShip(modelName, false, tint, false, true);
        // Capital ships read as dark armour with glowing accents, never white plastic.
        for (const entry of view.tintMaterials) {
          entry.material.color.multiplyScalar(0.34);
          entry.material.envMapIntensity = 0.34;
          entry.material.metalness = Math.min(1, entry.material.metalness + 0.12);
          entry.baseColor.copy(entry.material.color);
        }
        if (boss.kind === 'twin') {
          // PRD §3.2: the twin dreadnoughts wear Mk.II livery — cooler armour with
          // white-hot trim so they never read as a recolour of boss #1.
          for (let i = 0; i < view.tintMaterials.length; i += 1) {
            const entry = view.tintMaterials[i];
            const base = view.baseEmissive[i];
            entry.material.color.lerp(new THREE.Color(0x9fb6dc), 0.22);
            entry.baseColor.copy(entry.material.color);
            if (base && base.intensity > 0) {
              base.color.lerp(new THREE.Color(0xe6f0ff), 0.6);
              base.intensity = Math.max(base.intensity, 1.7);
              entry.material.emissive.copy(base.color);
              entry.material.emissiveIntensity = base.intensity;
            }
          }
        }
        view.root.rotation.y = Math.PI;
        this.bossViews.set(boss.id, view);
        this.scene.add(view.root);
        // Every boss with destructible parts registers its visual nodes, so a destroyed
        // turret / shield node actually disappears instead of firing from a phantom.
        for (const part of boss.parts) {
          const node = view.root.getObjectByName(BOSS_PART_ANCHORS[part.key] ?? part.key);
          if (node) this.bossPartNodes.set(`${boss.id}:${part.key}`, node);
        }
      }
      view.root.visible = boss.alive;
      const z = boss.z;
      view.root.position.set(boss.x, 1.05 + Math.sin(boss.age * 1.2) * 0.1, z);
      view.root.rotation.z = Math.sin(boss.age * 0.7) * 0.03;
      if (boss.transition > 0) {
        view.root.visible = Math.sin(boss.age * 40) > -0.3;
        this.particles.burst(boss.x, z, 0x7dffea, 3, 6, { y: 1.2, size: 0.3, life: 0.4 });
      }
      if (boss.enraged && !view.root.userData.enragedBaseline) {
        view.root.userData.enragedBaseline = true;
        for (let i = 0; i < view.tintMaterials.length; i += 1) {
          const base = view.baseEmissive[i];
          // Enrage recolours real reactors / trim only; lighting plain armour turns the
          // entire capital ship into a pink emissive shell.
          if (base.intensity <= 0) continue;
          base.color.lerp(new THREE.Color(0xff2a3c), 0.65);
          base.intensity = Math.max(base.intensity, 1.6);
        }
      }
      this.applyHitFlash(view, boss.hitFlash, 0.22);
      for (const part of boss.parts) {
        const node = this.bossPartNodes.get(`${boss.id}:${part.key}`);
        if (!node) continue;
        // Destroyed this frame: real explosion + shockwave at the part's world position.
        if (node.visible && !part.alive) {
          const px = boss.x + part.x;
          const pz = boss.z + part.z;
          this.particles.burst(px, pz, 0xffc857, 30, 11, { y: 1.2, size: 0.34, life: 0.7 });
          this.particles.burst(px, pz, 0xffffff, 12, 7, { y: 1.2, size: 0.3, life: 0.26, gravity: 0 });
          // Localised on the part, not a screen-spanning shockwave: this is a sub-part
          // kill, and a wide ring would wash over the HUD and the falling bullet field.
          this.spawnRing(px, pz, 0xffd08a, 0.45, 4.5, 0.5, 0.7);
          this.addTrauma(0.22, true);
        }
        node.visible = part.alive;
      }
      if (this.frameTick(boss.id, 2)) {
        this.particles.trail(boss.x, 1.1, z + 5, 0, 1.5, boss.kind === 'leviathan' ? 0x9a6bff : 0xff7a2a, 2, 0.2, 0.4);
      }
      view.lastHp = boss.hp;
    }
    for (const [id, view] of this.bossViews) {
      if (aliveIds.has(id)) continue;
      const position = view.root.position;
      this.particles.burst(position.x, position.z, 0xffc857, 70, 16, { y: 1.4, size: 0.4, life: 0.9 });
      this.particles.burst(position.x, position.z, 0xffffff, 26, 9, { y: 1.4, size: 0.5, life: 0.3, gravity: 0 });
      this.spawnRing(position.x, position.z, 0xffd08a, 1.0, 26, 0.7, 0.8);
      this.addTrauma(0.6);
      this.scene.remove(view.root);
      this.disposeOwnedShip(view);
      this.bossViews.delete(id);
      for (const key of [...this.bossPartNodes.keys()]) if (key.startsWith(`${id}:`)) this.bossPartNodes.delete(key);
    }
  }

  private updateBullets(world: GameWorld): void {
    let count = 0;
    for (const bullet of world.playerBullets) {
      if (count >= CONFIG.caps.playerBullets) break;
      if (bullet.shape === 'ally') continue;
      this.playerBolts.setTransform(count, bullet.x, 0.62, bullet.z, bullet.vx, bullet.vz, bullet.crit ? 1.45 : 1);
      count += 1;
    }
    this.playerBolts.finish(count);

    const allyShots: PlayerBullet[] = [];
    for (const bullet of world.playerBullets) if (bullet.shape === 'ally') allyShots.push(bullet);
    this.allyBolts.update(allyShots);

    let diamonds = 0, orbs = 0, walls = 0, shards = 0;
    for (const bullet of world.enemyBullets) {
      const y = 0.62;
      switch (bullet.shape) {
        case 'diamond':
          if (diamonds < CONFIG.caps.enemyBullets) {
            this.enemyDiamonds.setTransform(diamonds, bullet.x, y, bullet.z, bullet.vx, bullet.vz);
            this.enemyDiamonds.setColor(diamonds, bullet.hue === 'plasma' ? PALETTE.enemyPlasma : bullet.hue === 'wall' ? 0xff8a2a : PALETTE.enemyAimed, 1.2);
            diamonds += 1;
          }
          break;
        case 'wall':
          if (walls < 128) {
            this.enemyWalls.setTransform(walls, bullet.x, y, bullet.z, 0, 1);
            walls += 1;
          }
          break;
        case 'lance':
          if (shards < 96) {
            this.enemyShards.setTransform(shards, bullet.x, y, bullet.z, bullet.vx, bullet.vz, 1.5);
            shards += 1;
          }
          break;
        default:
          if (orbs < CONFIG.caps.enemyBullets) {
            this.enemyOrbs.setTransform(orbs, bullet.x, y, bullet.z, bullet.vx, bullet.vz, bullet.radius / 0.34);
            this.enemyOrbs.setColor(orbs, bullet.hue === 'plasma' ? PALETTE.enemyPlasma : PALETTE.enemyRing, 1.1);
            orbs += 1;
          }
          break;
      }
    }
    this.enemyDiamonds.finish(diamonds);
    this.enemyOrbs.finish(orbs);
    this.enemyWalls.finish(walls);
    this.enemyShards.finish(shards);
  }

  private updateMissiles(world: GameWorld): void {
    while (this.missileMeshes.length < world.missiles.length) {
      const mesh = createMissileMesh();
      this.missileMeshes.push(mesh);
      this.scene.add(mesh);
      const ribbon = new TrailRibbon(16, PALETTE.missile, this.scene, 0.16);
      this.missileRibbons.push(ribbon);
    }
    for (let i = 0; i < this.missileMeshes.length; i += 1) {
      const mesh = this.missileMeshes[i];
      const ribbon = this.missileRibbons[i];
      const missile = world.missiles[i];
      if (!missile) {
        mesh.visible = false;
        ribbon.update([], false);
        continue;
      }
      mesh.visible = missile.alive;
      mesh.position.set(missile.x, 0.68, missile.z);
      const angle = Math.atan2(missile.vx, missile.vz);
      mesh.rotation.set(0, angle, 0);
      // TrailRibbon expects points[0] to be the newest sample (head). The sim appends
      // samples chronologically, so feed it the array as-is instead of reversing it —
      // reversing made the ribbon stretch backwards from a stale point and detach.
      ribbon.update(missile.trail, missile.alive);
      if (missile.alive && this.frameTick(missile.id, 2)) {
        this.particles.trail(missile.x, 0.68, missile.z, -missile.vx * 0.08, -missile.vz * 0.08, PALETTE.missile, 1, 0.16, 0.3);
      }
    }
    for (let i = this.missileMeshes.length - 1; i >= world.missiles.length; i -= 1) {
      const mesh = this.missileMeshes.pop();
      if (mesh) this.scene.remove(mesh);
      const ribbon = this.missileRibbons.pop();
      if (ribbon) this.scene.remove(ribbon.mesh);
    }
  }

  private updateHazards(world: GameWorld, dt: number): void {
    // Asteroids
    const seenAsteroids = new Set<number>();
    for (const asteroid of world.asteroids) {
      seenAsteroids.add(asteroid.id);
      let entry = this.asteroidMeshes.get(asteroid.id);
      if (!entry) {
        const name = (`asteroid_0${asteroid.variant + 1}`) as ModelName;
        const model = this.models.get(name);
        if (!model) continue;
        const root = model.root.clone(true);
        entry = { mesh: root, variant: asteroid.variant };
        this.asteroidMeshes.set(asteroid.id, entry);
        this.scene.add(root);
      }
      entry.mesh.visible = asteroid.alive;
      entry.mesh.position.set(asteroid.x, asteroid.radius * 0.55, asteroid.z);
      entry.mesh.rotation.set(asteroid.spin * 0.7, asteroid.spin, asteroid.spin * 0.4);
      entry.mesh.scale.setScalar(asteroid.radius / 1.4);
      if (asteroid.alive && asteroid.z > -25 && this.frameTick(asteroid.id, 3)) {
        this.particles.trail(asteroid.x, asteroid.radius * 0.6, asteroid.z - asteroid.radius * 0.8, 0, 2, 0xff8a3d, 1, 0.14, 0.4);
      }
    }
    for (const [id, entry] of this.asteroidMeshes) {
      if (seenAsteroids.has(id)) continue;
      this.particles.burst(entry.mesh.position.x, entry.mesh.position.z, 0x8a6a52, 18, 8, { size: 0.3, life: 0.55 });
      this.scene.remove(entry.mesh);
      this.asteroidMeshes.delete(id);
    }

    // Beams
    const seenBeams = new Set<number>();
    for (const beam of world.beams) {
      seenBeams.add(beam.id);
      let view = this.beamViews.get(beam.id);
      if (!view) {
        const group = new THREE.Group();
        // Beam widths are gameplay values (hit width); the visual is a slim core with a
        // soft halo so a Lancer lane reads as a laser, not a white wall.
        const halo = new THREE.Mesh(new THREE.BoxGeometry(beam.width * 0.9, 0.05, beam.length), createHdrGlowMaterial(beam.tint === 'magenta' ? 0xff4de0 : PALETTE.enemyBeam, 1.15, 0.24));
        halo.position.z = beam.length / 2;
        const beamMesh = new THREE.Mesh(new THREE.BoxGeometry(beam.width * 0.26, 0.07, beam.length), createHdrGlowMaterial(beam.tint === 'magenta' ? 0xff7ae8 : 0xff5a5f, 1.9, 0.72));
        beamMesh.position.z = beam.length / 2;
        const core = new THREE.Mesh(new THREE.BoxGeometry(beam.width * 0.075, 0.09, beam.length), createHdrGlowMaterial(0xfff2f0, 2.2, 0.95));
        core.position.z = beam.length / 2;
        const warning = new THREE.Mesh(new THREE.BoxGeometry(beam.width * 0.18, 0.04, beam.length), createHdrGlowMaterial(0xff2a3c, 2.2, 0.42));
        warning.position.z = beam.length / 2;
        group.add(halo);
        group.add(beamMesh, core, warning);
        group.position.set(beam.x, 0.5, beam.z);
        this.scene.add(group);
        view = { group, beam: beamMesh, warning, core, halo };
        this.beamViews.set(beam.id, view);
      }
      view.group.position.set(beam.x, 0.5, beam.z);
      view.group.rotation.y = beam.angle;
      const expired = beam.age > beam.warning + beam.duration;
      const active = beam.active;
      view.group.visible = !expired;
      const pulse = active ? 1 : 0.35 + Math.sin(beam.age * 40) * 0.25;
      view.beam.visible = active;
      view.core.visible = active;
      view.halo.visible = active;
      view.warning.visible = !active && !expired;
      view.warning.scale.x = pulse;
      if (!expired) this.particles.trail(beam.x + Math.sin(beam.angle) * beam.length, 0.5, beam.z + Math.cos(beam.angle) * beam.length, 0, 0, 0xff2a3c, 1, 0.3, 0.2);
    }
    for (const [id, view] of this.beamViews) {
      if (seenBeams.has(id)) continue;
      this.scene.remove(view.group);
      this.beamViews.delete(id);
    }

    // Mines
    const seenMines = new Set<number>();
    for (const mine of world.mines) {
      seenMines.add(mine.id);
      let mesh = this.mineMeshes.get(mine.id);
      if (!mesh) {
        mesh = new THREE.Group();
        const outer = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), createHdrGlowMaterial(0xff8a2a, 2.6, 0.6));
        const spikes = new THREE.Mesh(new THREE.IcosahedronGeometry(0.85, 0), createHdrGlowMaterial(0xff3b3b, 1.8, 0.25));
        mesh.add(outer, spikes);
        this.mineMeshes.set(mine.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(mine.x, 0.5, mine.z);
      mesh.rotation.y += dt * 1.6;
      mesh.scale.setScalar(0.8 + Math.min(0.3, mine.age * 0.4));
      if (mine.alive && mine.age > 0.15 && this.frameTick(mine.id, 4)) this.particles.trail(mine.x, 0.5, mine.z, 0, 0, 0xff3b3b, 1, 0.14, 0.3);
    }
    for (const [id, mesh] of this.mineMeshes) {
      if (seenMines.has(id)) continue;
      this.particles.burst(mesh.position.x, mesh.position.z, 0xff5a3a, 14, 7, { size: 0.3, life: 0.4 });
      this.spawnRing(mesh.position.x, mesh.position.z, 0xff5a3a, 0.35, 6, 0.7, 0.5);
      this.scene.remove(mesh);
      this.mineMeshes.delete(id);
    }

    // Gravity wells — a swirling distortion disc, intentionally translucent so it reads
    // as a force field under the ships rather than an opaque billboard on top of them.
    const seenWells = new Set<number>();
    for (const well of world.wells) {
      seenWells.add(well.id);
      let mesh = this.wellMeshes.get(well.id);
      if (!mesh) {
        mesh = new THREE.Group();
        const ringA = new THREE.Mesh(new THREE.RingGeometry(0.94, 1.0, 72), createHdrGlowMaterial(0x8a5cff, 0.9, 0.2));
        ringA.rotation.x = -Math.PI / 2;
        const ringB = new THREE.Mesh(new THREE.RingGeometry(0.6, 0.66, 56), createHdrGlowMaterial(0x4de0ff, 0.8, 0.16));
        ringB.rotation.x = -Math.PI / 2;
        const ringC = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.32, 40), createHdrGlowMaterial(0xc9a6ff, 0.9, 0.22));
        ringC.rotation.x = -Math.PI / 2;
        const core = new THREE.Mesh(new THREE.CircleGeometry(0.12, 24), createHdrGlowMaterial(0xe4d0ff, 1.2, 0.4));
        core.rotation.x = -Math.PI / 2;
        mesh.add(ringA, ringB, ringC, core);
        (mesh.userData as { rings: THREE.Mesh[] }).rings = [ringA, ringB, ringC, core];
        mesh.position.set(well.x, 0.18, well.z);
        this.wellMeshes.set(well.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(well.x, 0.18, well.z);
      mesh.rotation.y += dt * 0.7;
      const scale = Math.sin(Math.min(1, well.age / 1.2) * Math.PI / 2) * 7.2;
      mesh.scale.setScalar(Math.max(0.2, scale));
      const rings = (mesh.userData as { rings: THREE.Mesh[] }).rings;
      rings.forEach((ring, index) => {
        ring.rotation.z += dt * (index % 2 === 0 ? 0.6 : -0.9);
        (ring.material as THREE.MeshBasicMaterial).opacity = (index === 3 ? 0.36 : 0.2) * (0.7 + Math.sin(well.age * 2 + index) * 0.3);
      });
      if (this.frameTick(well.id, 2)) {
        const angle = (well.age * 2.7 + well.id) % (Math.PI * 2);
        const radius = 4 + ((well.id * 7 + Math.floor(well.age * 3)) % 4);
        this.particles.trail(well.x + Math.cos(angle) * radius, 0.4, well.z + Math.sin(angle) * radius, -Math.cos(angle) * 9, -Math.sin(angle) * 9, 0x9a6bff, 1, 0.2, 0.5);
      }
    }
    for (const [id, mesh] of this.wellMeshes) {
      if (seenWells.has(id)) continue;
      this.scene.remove(mesh);
      this.wellMeshes.delete(id);
    }

    // Warp gates
    const seenGates = new Set<number>();
    for (const gate of world.gates) {
      seenGates.add(gate.id);
      let mesh = this.gateMeshes.get(gate.id);
      if (!mesh) {
        mesh = new THREE.Group();
        const ring = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.16, 8, 48), createHdrGlowMaterial(0x7dffea, 2.6, 0.7));
        const inner = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.08, 8, 40), createHdrGlowMaterial(0xb14dff, 2.2, 0.45));
        mesh.add(ring, inner);
        mesh.rotation.y = Math.PI / 2;
        mesh.position.set(gate.x, 2.2, gate.z);
        this.gateMeshes.set(gate.id, mesh);
        this.scene.add(mesh);
      }
      mesh.rotation.z += dt * 1.2;
      mesh.position.set(gate.x, 2.2, gate.z);
      mesh.scale.setScalar(Math.min(1, gate.age * 2.2));
      if (this.frameTick(gate.id, 2)) {
        this.particles.trail(gate.x, 2.2, gate.z, 0, 0, 0x7dffea, 1, 0.24, 0.4);
      }
    }
    for (const [id, mesh] of this.gateMeshes) {
      if (seenGates.has(id)) continue;
      this.scene.remove(mesh);
      this.gateMeshes.delete(id);
    }
  }

  private updateDrops(world: GameWorld): void {
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3(1, 1, 1);
    const count = Math.min(world.drops.length, CONFIG.caps.drops);
    for (let i = 0; i < count; i += 1) {
      const drop: MaterialDrop = world.drops[i];
      quaternion.setFromEuler(new THREE.Euler(drop.spin * 0.6, drop.spin, drop.spin * 0.25));
      const blink = drop.age > 5.5 ? 0.4 + Math.abs(Math.sin(drop.age * 14)) * 0.6 : 1;
      const s = drop.magnet ? 1.35 : blink;
      scale.set(s, s, s);
      matrix.compose(new THREE.Vector3(drop.x, 0.78 + Math.sin(drop.spin * 2) * 0.16, drop.z), quaternion, scale);
      this.dropMesh.setMatrixAt(i, matrix);
    }
    this.dropMesh.count = count;
    this.dropMesh.instanceMatrix.needsUpdate = true;
  }

  private shadowBlobs = new Map<number, THREE.Mesh>();
  private shadowBlob(id: number, x: number, z: number, radius: number, elite: boolean): void {
    let mesh = this.shadowBlobs.get(id);
    if (!mesh) {
      mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 18), new THREE.MeshBasicMaterial({
        color: elite ? 0xff3bd4 : 0xff6a32, transparent: true, opacity: 0.1,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      mesh.rotation.x = -Math.PI / 2;
      this.shadowBlobs.set(id, mesh);
      this.scene.add(mesh);
    }
    mesh.visible = true;
    mesh.position.set(x, 0.03, z);
    mesh.scale.setScalar(radius * 1.15);
  }

  private pruneShadowBlobs(alive: Set<number>): void {
    for (const [id, mesh] of this.shadowBlobs) {
      if (alive.has(id)) continue;
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.shadowBlobs.delete(id);
    }
  }

  private spawnRing(x: number, z: number, color: number, life: number, grow = 7, startScale = 1, opacity = 0.7): void {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), createHdrGlowMaterial(color, 2.5, opacity));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.42, z);
    mesh.scale.setScalar(startScale);
    this.scene.add(mesh);
    this.rings.push({ mesh, age: 0, life, grow, startScale });
  }

  private updateEffects(world: GameWorld | undefined, dt: number): void {
    this.particles.update(dt);
    for (const effect of this.rings) {
      effect.age += dt;
      const t = Math.min(1, effect.age / effect.life);
      effect.mesh.scale.setScalar(effect.startScale + t * effect.grow);
      (effect.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.7 * (1 - t));
    }
    const expired = this.rings.filter((effect) => effect.age >= effect.life);
    for (const effect of expired) {
      this.scene.remove(effect.mesh);
      effect.mesh.geometry.dispose();
      (effect.mesh.material as THREE.Material).dispose();
    }
    this.rings = this.rings.filter((effect) => effect.age < effect.life);

    // Player pulse rings
    if (world && world.pulses.length > 0) {
      const pulse = world.pulses[0];
      if (pulse) {
        this.ringMesh.visible = true;
        const t = Math.min(1, pulse.age / pulse.life);
        this.ringMesh.position.set(pulse.x, 0.35, pulse.z);
        this.ringMesh.scale.setScalar(pulse.radius * (0.15 + t * 0.9));
        (this.ringMesh.material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - t);
      }
    } else {
      this.ringMesh.visible = false;
    }
    void this.flashWhite;
  }

  private updateBars(world: GameWorld): void {
    const visible = new Set<number>();
    for (const enemy of world.enemies) {
      if (!enemy.alive) continue;
      // Any hull that cannot die to one starting volley gets a persistent, readable bar.
      // One-volley fodder stays uncluttered; elites always retain their bar.
      const needsHealthBar = enemy.isElite || enemy.maxHp > CONFIG.player.damage * 2;
      if (!needsHealthBar || enemy.z < -29) continue;
      visible.add(enemy.id);
      let bar = this.bars.get(enemy.id);
      if (!bar) {
        bar = document.createElement('div');
        bar.className = enemy.isElite ? 'enemy-health elite' : 'enemy-health';
        bar.innerHTML = '<i></i>';
        this.overlay.appendChild(bar);
        this.bars.set(enemy.id, bar);
      }
      const view = this.enemies.get(enemy.id);
      if (!view) continue;
      const position = view.root.getWorldPosition(new THREE.Vector3());
      position.y += 1.4;
      position.project(this.camera);
      bar.style.transform = `translate(${(position.x * 0.5 + 0.5) * this.viewportWidth}px, ${(-position.y * 0.5 + 0.5) * this.viewportHeight}px)`;
      bar.style.opacity = position.z > 1 ? '0' : '1';
      (bar.firstElementChild as HTMLElement).style.width = `${Math.max(0, enemy.hp / enemy.maxHp) * 100}%`;
    }
    for (const [id, bar] of this.bars) {
      if (!visible.has(id)) { bar.remove(); this.bars.delete(id); }
    }
  }

  /**
   * Boss HP is owned by GameUI's HUD (single source of truth). The renderer only needs
   * to drop any legacy overlay elements so old sessions cannot leave a stale bar behind.
   */
  private updateBossBars(): void {
    if (this.bossBarElements.size > 0) this.clearBossBars();
  }

  private clearBossBars(): void {
    for (const elements of this.bossBarElements.values()) elements.container.remove();
    this.bossBarElements.clear();
  }

  private animateFlame(flame: THREE.Group, time: number, intensity = 1): void {
    const pulse = 0.9 + Math.sin(time * 31) * 0.1 + Math.sin(time * 13) * 0.07;
    flame.scale.set(intensity, intensity, pulse * intensity);
  }

  private clearBars(): void {
    for (const bar of this.bars.values()) bar.remove();
    this.bars.clear();
  }
}
