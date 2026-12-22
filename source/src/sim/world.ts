import {
  ACT_TINT,
  AMBIENT_CADENCE,
  AMBIENT_POOLS,
  BOSS_DEFS,
  CONFIG,
  DIFFICULTY,
  ENEMY_DEFS,
  ENVIRONMENT,
  HEAVY_KINDS,
  TIMELINE,
  UPGRADE_DEFS,
  UPGRADE_ORDER,
  UPGRADE_TUNING,
  VARIANTS,
  WEAPON_TUNING,
  actAt,
  type BossKind,
  type BossPartDef,
  type Difficulty,
  type EnemyKind,
  type TimelineEvent,
  type UpgradeId,
  type VariantKind,
} from './config';
import { SeededRandom } from './prng';
import { arenaBounds, clampToArena, projectToScreen } from './view';

export interface Vec2 { x: number; z: number }

export interface InputState { x: number; z: number; precision: boolean }

export interface PlayerState extends Vec2 {
  vx: number; vz: number;
  /**
   * Gravitational velocity, integrated separately from the input-driven velocity.
   * Folding it into `vx/vz` let the input `moveToward` cancel it every frame, which
   * reduced the PRD's 4 m/s² gravity well to an imperceptible ~0.07 m/s.
   */
  gvx: number; gvz: number;
  hp: number; maxHp: number;
  invulnerable: number;
  /** Cosmetic banking / pitching, driven from velocity. */
  bank: number;
  pitch: number;
}

export type BulletShape = 'bolt' | 'diamond' | 'orb' | 'plasma' | 'wall' | 'shard' | 'ally' | 'lance';

export interface PlayerBullet extends Vec2 {
  id: number; vx: number; vz: number; radius: number; damage: number;
  alive: boolean; pierce: number; crit: boolean; shape: BulletShape; hue: 'core' | 'branch';
  /** Position at the start of the current step, used for swept collision. */
  prevX: number; prevZ: number;
}

export interface EnemyBullet extends Vec2 {
  id: number; vx: number; vz: number; radius: number; damage: number;
  alive: boolean; shape: BulletShape; grazed: boolean; spin: number; hue: 'aimed' | 'ring' | 'plasma' | 'wall';
}

export interface Missile extends Vec2 {
  id: number; vx: number; vz: number; speed: number; damage: number;
  targetId: number; targetPart: string; targetBoss: number;
  age: number; alive: boolean; trail: { x: number; z: number }[];
}

export interface Ally {
  id: number; index: number; x: number; z: number; vx: number; vz: number;
  alive: boolean; respawn: number; fireTimer: number; phase: number;
}

export interface Enemy extends Vec2 {
  id: number; kind: EnemyKind; variant: VariantKind;
  hp: number; maxHp: number; shieldHp: number; shieldMax: number;
  age: number; phase: number; fireTimer: number; entered: boolean; alive: boolean;
  radius: number; speed: number; hasFired: boolean; tint: number; scale: number;
  burstLeft: number; burstTimer: number; holdDone: boolean;
  spin: number; hitFlash: number; isElite: boolean;
  podLeftHp: number; podRightHp: number; podLeftMax: number; podRightMax: number;
  secondaryTimer: number; beamTimer: number; droneTimer: number;
  /** Remaining warning + active beam time during which the firing ship is stationary. */
  beamLock: number;
  tailAngle: number; label: string; holdReleased: boolean;
}

export interface Asteroid extends Vec2 {
  id: number; vx: number; vz: number; hp: number; maxHp: number;
  radius: number; spin: number; spinRate: number; alive: boolean; variant: number; hitFlash: number;
}

export interface Beam extends Vec2 {
  id: number; angle: number; length: number; width: number;
  warning: number; duration: number; age: number; damage: number;
  active: boolean; hitPlayer: boolean; alive: boolean; tint: 'red' | 'magenta';
  /** Enemy beams stay anchored to their muzzle even on the spawn/lock boundary frame. */
  sourceEnemy: number;
  sourceOffsetZ: number;
}

export interface Mine extends Vec2 {
  id: number; age: number; alive: boolean; armed: boolean;
}

export interface GravityWell extends Vec2 {
  id: number; age: number; life: number; alive: boolean;
}

export interface WarpGate extends Vec2 {
  id: number; side: number; age: number; life: number; spawnTimer: number; alive: boolean;
}

export interface Warning extends Vec2 {
  id: number; age: number; life: number; text: string; kind: 'wall' | 'boss' | 'beam' | 'gate'; alive: boolean; width: number;
}

export interface PulseRing extends Vec2 {
  id: number; radius: number; age: number; life: number; alive: boolean;
}

export interface MaterialDrop extends Vec2 {
  id: number; age: number; alive: boolean; spin: number; value: number; magnet: boolean;
}

export interface BossPart extends Vec2 {
  key: string; label: string; hp: number; maxHp: number; radius: number;
  alive: boolean; node: string; materials: number;
}

export interface BossShip extends Vec2 {
  id: number; kind: BossKind; x: number; z: number; targetZ: number;
  hp: number; maxHp: number; phase: number; phaseHp: number; phaseMax: number;
  transition: number; invulnerable: boolean; alive: boolean; entered: boolean;
  parts: BossPart[]; age: number; fireTimer: number; wallTimer: number; spawnTimer: number;
  cannonTimer: number; gateTimer: number; spiralTimer: number; ringTimer: number;
  lateral: number; enraged: boolean; overcharge: number; hotTimer: number;
  wallThresholds: number[]; label: string; flank: number; hitFlash: number; tailAngle: number;
}

export interface SimEvent {
  type: string;
  x: number;
  z: number;
  value: number;
  text?: string;
  id?: number;
}

export interface WorldStats {
  kills: number;
  grazes: number;
  score: number;
  materials: number;
  upgradeLevel: number;
  offscreenShots: number;
  enemyShots: number;
  enemyEntered: number;
  attackKills: number;
  attackFiredKills: number;
  damageDealt: number;
  damageTaken: number;
  missilesFired: number;
  missilesHit: number;
  intercepts: number;
  pulseCasts: number;
  bossKills: number;
  elitesSpawned: number;
  /** Gate for PRD §3.2: Hornet / Raptor must actually enter the late-game field. */
  heavySpawned: number;
  peakEnemies: number;
  peakBullets: number;
  wallEvents: number;
  upgrades: UpgradeId[];
  playSeconds: number;
}

export type PlayMode = 'playing' | 'upgrade' | 'paused' | 'gameover' | 'victory';

export interface BossLogEntry { kind: BossKind; spawnedAt: number; endedAt: number; defeated: boolean }

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const moveToward = (value: number, target: number, amount: number): number =>
  value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);
const normalizeAngle = (angle: number): number => {
  let value = angle;
  while (value > Math.PI) value -= Math.PI * 2;
  while (value < -Math.PI) value += Math.PI * 2;
  return value;
};

function emptyStats(): WorldStats {
  return {
    kills: 0, grazes: 0, score: 0, materials: 0, upgradeLevel: 0,
    offscreenShots: 0, enemyShots: 0, enemyEntered: 0, attackKills: 0, attackFiredKills: 0,
    damageDealt: 0, damageTaken: 0, missilesFired: 0, missilesHit: 0,
    intercepts: 0, pulseCasts: 0, bossKills: 0, elitesSpawned: 0, heavySpawned: 0,
    peakEnemies: 0, peakBullets: 0, wallEvents: 0, upgrades: [], playSeconds: 0,
  };
}

function zeroUpgrades(): Record<UpgradeId, number> {
  const record = {} as Record<UpgradeId, number>;
  for (const id of UPGRADE_ORDER) record[id] = 0;
  return record;
}

export class GameWorld {
  mode: PlayMode = 'playing';
  time = 0;
  difficulty: Difficulty = 'standard';
  player: PlayerState = { x: CONFIG.player.startX, z: CONFIG.player.startZ, vx: 0, vz: 0, gvx: 0, gvz: 0, hp: 100, maxHp: 100, invulnerable: 1, bank: 0, pitch: 0 };
  enemies: Enemy[] = [];
  playerBullets: PlayerBullet[] = [];
  enemyBullets: EnemyBullet[] = [];
  missiles: Missile[] = [];
  allies: Ally[] = [];
  drops: MaterialDrop[] = [];
  asteroids: Asteroid[] = [];
  beams: Beam[] = [];
  mines: Mine[] = [];
  wells: GravityWell[] = [];
  gates: WarpGate[] = [];
  warnings: Warning[] = [];
  pulses: PulseRing[] = [];
  bosses: BossShip[] = [];
  events: SimEvent[] = [];
  offeredUpgrades: UpgradeId[] = [];
  upgrades: Record<UpgradeId, number> = zeroUpgrades();
  stats: WorldStats = emptyStats();
  bossLog: BossLogEntry[] = [];
  bossActive = false;
  bossKind: BossKind | null = null;
  bossTimer = 0;
  act = 0;
  mk2Active = false;
  heavyActive = false;
  /** First ambient wave after 14:00 always carries a Hornet / Raptor (PRD §3.2). */
  private heavyGuarantee = false;
  seed = 0xa3615;
  nextId = 1;

  private rng: SeededRandom;
  private aspect = 16 / 9;
  private fireTimer = 0;
  private missileTimer = 0;
  private pulseTimer = 0;
  private grazeCooldown = 0;
  private timelineCursor = 0;
  private ambientTimer = 2.4;
  private eliteTimer = 210;
  private wallEventCount = 0;
  private damageTakenMult = 1;
  private speedMult = 1;
  private invulnBonus = 0;
  private dropLifeBonus = 0;
  private dropDriftMult = 1;

  constructor(seed = 0xa3615, difficulty: Difficulty = 'standard') {
    this.rng = new SeededRandom(seed);
    this.reset(seed, difficulty);
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                        */
  /* ---------------------------------------------------------------- */

  reset(seed = this.seed, difficulty = this.difficulty): void {
    this.seed = seed;
    this.difficulty = difficulty;
    this.rng = new SeededRandom(seed);
    const def = DIFFICULTY[difficulty];
    this.mode = 'playing';
    this.time = 0;
    this.player = {
      x: CONFIG.player.startX, z: CONFIG.player.startZ, vx: 0, vz: 0, gvx: 0, gvz: 0,
      hp: def.playerHp, maxHp: def.playerHp, invulnerable: 1, bank: 0, pitch: 0,
    };
    this.enemies = [];
    this.playerBullets = [];
    this.enemyBullets = [];
    this.missiles = [];
    this.allies = [];
    this.drops = [];
    this.asteroids = [];
    this.beams = [];
    this.mines = [];
    this.wells = [];
    this.gates = [];
    this.warnings = [];
    this.pulses = [];
    this.bosses = [];
    this.events = [];
    this.offeredUpgrades = [];
    this.upgrades = zeroUpgrades();
    this.stats = emptyStats();
    this.bossLog = [];
    this.bossActive = false;
    this.bossKind = null;
    this.bossTimer = 0;
    this.act = 0;
    this.mk2Active = false;
    this.heavyActive = false;
    this.heavyGuarantee = false;
    this.nextId = 1;
    this.fireTimer = 0;
    this.missileTimer = 0;
    this.pulseTimer = 0;
    this.grazeCooldown = 0;
    this.timelineCursor = 0;
    this.ambientTimer = 2.4;
    this.eliteTimer = 210;
    this.wallEventCount = 0;
    this.damageTakenMult = 1;
    this.speedMult = 1;
    this.invulnBonus = 0;
    this.dropLifeBonus = 0;
    this.dropDriftMult = 1;
  }

  setViewportAspect(aspect: number): void {
    this.aspect = Math.max(0.6, Math.min(3.2, aspect));
  }

  /**
   * QA / probe seek: jump the clock forward WITHOUT replaying every past scripted beat.
   * Past-but-unrun timeline entries are skipped and their persistent flags applied, so
   * a probe can drop in at 15:59 and watch the real timeline spawn the twin bosses.
   */
  seekTo(seconds: number): void {
    this.time = Math.max(this.time, seconds);
    this.act = actAt(this.time);
    while (this.timelineCursor < TIMELINE.length && TIMELINE[this.timelineCursor].t <= this.time) {
      this.timelineCursor += 1;
    }
    if (this.time >= 620) this.mk2Active = true;
    if (this.time >= 840) { this.heavyActive = true; this.heavyGuarantee = true; }
  }

  setPaused(paused: boolean): void {
    if (this.mode === 'gameover' || this.mode === 'victory' || this.mode === 'upgrade') return;
    this.mode = paused ? 'paused' : 'playing';
  }

  get currentCost(): number {
    return CONFIG.upgradeCost(this.stats.upgradeLevel);
  }

  get progress(): number {
    return this.stats.materials / this.currentCost;
  }

  /** Theoretical on-target DPS for the results screen (assumes nothing misses). */
  get estimatedDps(): number {
    const rate = CONFIG.player.fireRate * Math.pow(1.14, this.upgrades.rapidfire);
    const damage = CONFIG.player.damage * Math.pow(1.16, this.upgrades.highEnergy) * Math.pow(1.08, this.upgrades.pierce);
    const critFactor = 1 + UPGRADE_TUNING.crit.chance * UPGRADE_TUNING.crit.multiplier * this.upgrades.crit;
    const volley = 2 * damage + this.upgrades.branch * 2 * damage * UPGRADE_TUNING.branch.damage;
    let dps = rate * volley * critFactor;
    if (this.upgrades.missiles > 0) {
      dps += (UPGRADE_TUNING.missiles.damage * this.upgrades.missiles / UPGRADE_TUNING.missiles.interval) *
        Math.pow(1.16, this.upgrades.highEnergy);
    }
    if (this.upgrades.wingman > 0) dps += this.upgrades.wingman * UPGRADE_TUNING.wingman.damage / UPGRADE_TUNING.wingman.fireInterval;
    return dps;
  }

  get attackFireRatio(): number {
    return this.stats.attackKills === 0 ? 1 : this.stats.attackFiredKills / this.stats.attackKills;
  }

  /* ---------------------------------------------------------------- */
  /* Main step                                                        */
  /* ---------------------------------------------------------------- */

  step(input: InputState): void {
    if (this.mode !== 'playing') return;
    const dt = CONFIG.fixedStep;
    this.time += dt;
    this.stats.playSeconds = this.time;
    this.act = actAt(this.time);
    this.player.invulnerable = Math.max(0, this.player.invulnerable - dt);
    this.grazeCooldown = Math.max(0, this.grazeCooldown - dt);

    this.updatePlayer(input, dt);
    this.updateTimeline();
    this.updateAmbient(dt);
    this.updateEnemies(dt);
    this.updateBosses(dt);
    this.updateMines(dt);
    this.updateWells(dt);
    this.updateGates(dt);
    this.updateWarnings(dt);
    this.updateAsteroids(dt);
    this.updateBeams(dt);
    this.updatePlayerFire(dt);
    this.updateMissiles(dt);
    this.updateAllies(dt);
    this.updatePulse(dt);
    this.updateProjectiles(dt);
    this.updateDrops(dt);
    this.resolveCollisions();
    this.cleanup();
    this.checkUpgradeReady();

    if (this.stats.peakEnemies < this.enemies.length) this.stats.peakEnemies = this.enemies.length;
    if (this.stats.peakBullets < this.enemyBullets.length) this.stats.peakBullets = this.enemyBullets.length;

    if (this.player.hp <= 0) {
      this.player.hp = 0;
      this.mode = 'gameover';
      this.emit('gameover', this.player.x, this.player.z, 0);
    }
  }

  drainEvents(): SimEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  private emit(type: string, x: number, z: number, value = 0, text?: string, id?: number): void {
    if (this.events.length > 260) this.events.splice(0, 60);
    this.events.push({ type, x, z, value, text, id });
  }

  /* ---------------------------------------------------------------- */
  /* Player                                                           */
  /* ---------------------------------------------------------------- */

  private updatePlayer(input: InputState, dt: number): void {
    const length = Math.hypot(input.x, input.z) || 1;
    const baseSpeed = input.precision ? CONFIG.player.precisionSpeed : CONFIG.player.speed;
    const speed = baseSpeed * this.speedMult;
    const tx = input.x === 0 ? 0 : (input.x / length) * speed;
    const tz = input.z === 0 ? 0 : (input.z / length) * speed;
    const ax = input.x === 0 ? CONFIG.player.deceleration : CONFIG.player.acceleration;
    const az = input.z === 0 ? CONFIG.player.deceleration : CONFIG.player.acceleration;
    this.player.vx = moveToward(this.player.vx, tx, ax * dt);
    this.player.vz = moveToward(this.player.vz, tz, az * dt);

    // Gravity wells: a separate velocity channel, integrated before the position update.
    // Folding it into vx/vz made `moveToward` wipe it out every frame (≈0.07 m/s net).
    let gravityX = 0;
    let gravityZ = 0;
    let pulled = false;
    for (const well of this.wells) {
      if (!well.alive) continue;
      const dx = well.x - this.player.x;
      const dz = well.z - this.player.z;
      const distance = Math.hypot(dx, dz);
      if (distance <= 0.01 || distance >= ENVIRONMENT.gravityRadius) continue;
      // PRD §3.6: a flat 4 m/s² inward pull anywhere inside the 8 m swirl.
      gravityX += (dx / distance) * ENVIRONMENT.gravityForce;
      gravityZ += (dz / distance) * ENVIRONMENT.gravityForce;
      pulled = true;
    }
    if (pulled) {
      this.player.gvx += gravityX * dt;
      this.player.gvz += gravityZ * dt;
      // Terminal speed keeps an 18 s well from becoming a slingshot.
      const gspeed = Math.hypot(this.player.gvx, this.player.gvz);
      if (gspeed > ENVIRONMENT.gravityTerminal) {
        this.player.gvx = (this.player.gvx / gspeed) * ENVIRONMENT.gravityTerminal;
        this.player.gvz = (this.player.gvz / gspeed) * ENVIRONMENT.gravityTerminal;
      }
    } else {
      const decay = Math.max(0, 1 - 6 * dt);
      this.player.gvx *= decay;
      this.player.gvz *= decay;
    }
    this.player.x += (this.player.vx + this.player.gvx) * dt;
    this.player.z += (this.player.vz + this.player.gvz) * dt;

    const clamped = clampToArena(this.player.x, this.player.z, this.aspect);
    if (clamped.x !== this.player.x) { this.player.vx = 0; this.player.gvx = 0; }
    if (clamped.z !== this.player.z) { this.player.vz = 0; this.player.gvz = 0; }
    this.player.x = clamped.x;
    this.player.z = clamped.z;

    const visualVx = this.player.vx + this.player.gvx;
    const visualVz = this.player.vz + this.player.gvz;
    this.player.bank = moveToward(this.player.bank, -visualVx / (CONFIG.player.speed * this.speedMult) * 0.32, dt * 4.2);
    this.player.pitch = moveToward(this.player.pitch, visualVz / (CONFIG.player.speed * this.speedMult) * 0.14, dt * 3.6);
  }

  private updatePlayerFire(dt: number): void {
    this.fireTimer -= dt;
    if (this.fireTimer > 0) return;
    const rate = CONFIG.player.fireRate * Math.pow(1.14, this.upgrades.rapidfire);
    this.fireTimer += 1 / rate;
    if (this.fireTimer < -0.2) this.fireTimer = 0;
    this.firePlayerVolley();
  }

  private firePlayerVolley(): void {
    if (this.playerBullets.length >= CONFIG.caps.playerBullets) return;
    const damage = CONFIG.player.damage * Math.pow(1.16, this.upgrades.highEnergy) * Math.pow(1.08, this.upgrades.pierce);
    const critChance = UPGRADE_TUNING.crit.chance * this.upgrades.crit;
    const makeBullet = (x: number, angle: number, factor: number, hue: 'core' | 'branch'): void => {
      if (this.playerBullets.length >= CONFIG.caps.playerBullets) return;
      const crit = critChance > 0 && this.rng.next() < critChance;
      const speed = CONFIG.player.bulletSpeed;
      this.playerBullets.push({
        id: this.nextId++, x, z: this.player.z + CONFIG.player.muzzleZ,
        vx: Math.sin(angle) * speed, vz: -Math.cos(angle) * speed,
        radius: CONFIG.player.bulletRadius, damage: damage * factor * (crit ? UPGRADE_TUNING.crit.multiplier : 1),
        alive: true, pierce: this.upgrades.pierce, crit, shape: 'bolt', hue,
        prevX: x, prevZ: this.player.z + CONFIG.player.muzzleZ,
      });
    };
    makeBullet(this.player.x - CONFIG.player.muzzleX, 0, 1, 'core');
    makeBullet(this.player.x + CONFIG.player.muzzleX, 0, 1, 'core');
    const branch = this.upgrades.branch;
    if (branch > 0) {
      const angle = branch === 1 ? 0 : branch === 2 ? (10 * Math.PI) / 180 : (20 * Math.PI) / 180;
      const offset = branch === 1 ? 1.3 : 0.9;
      makeBullet(this.player.x - offset, -angle, UPGRADE_TUNING.branch.damage, 'branch');
      makeBullet(this.player.x + offset, angle, UPGRADE_TUNING.branch.damage, 'branch');
    }
    this.emit('playerShot', this.player.x, this.player.z, 0);
  }

  /* ---------------------------------------------------------------- */
  /* Upgrades                                                         */
  /* ---------------------------------------------------------------- */

  private checkUpgradeReady(): void {
    if (this.mode !== 'playing') return;
    if (this.stats.materials < this.currentCost) return;
    this.offeredUpgrades = this.rollUpgrades();
    if (this.offeredUpgrades.length === 0) return;
    this.mode = 'upgrade';
    this.emit('upgradeReady', this.player.x, this.player.z, this.stats.materials);
  }

  private rollUpgrades(): UpgradeId[] {
    const pool: { id: UpgradeId; weight: number }[] = [];
    const hpRatio = this.player.hp / this.player.maxHp;
    for (const id of UPGRADE_ORDER) {
      const def = UPGRADE_DEFS[id];
      if (this.upgrades[id] >= def.max) continue;
      if (id === 'repair') {
        if (hpRatio >= UPGRADE_TUNING.repair.threshold) continue;
        pool.push({ id, weight: hpRatio < 0.4 ? UPGRADE_TUNING.repair.lowHpWeight : 1 });
        continue;
      }
      pool.push({ id, weight: 1 });
    }
    const chosen: UpgradeId[] = [];
    while (chosen.length < 3 && pool.length > 0) {
      let total = 0;
      for (const entry of pool) total += entry.weight;
      let roll = this.rng.next() * total;
      let index = 0;
      for (; index < pool.length; index += 1) {
        roll -= pool[index].weight;
        if (roll <= 0) break;
      }
      const pick = pool.splice(Math.min(index, pool.length - 1), 1)[0];
      if (pick) chosen.push(pick.id);
    }
    return chosen;
  }

  chooseUpgrade(id: UpgradeId): void {
    if (this.mode !== 'upgrade' || !this.offeredUpgrades.includes(id)) return;
    this.applyUpgrade(id);
    this.stats.materials = Math.max(0, this.stats.materials - this.currentCost);
    this.stats.upgradeLevel += 1;
    this.offeredUpgrades = [];
    this.player.invulnerable = Math.max(this.player.invulnerable, 0.5);
    this.mode = 'playing';
  }

  /** QA / test hook: install a card without paying salvage or opening the modal. */
  applyUpgrade(id: UpgradeId): void {
    const def = UPGRADE_DEFS[id];
    if (this.upgrades[id] >= def.max) return;
    this.upgrades[id] += 1;
    this.stats.upgrades.push(id);
    const level = this.upgrades[id];
    switch (id) {
      case 'rapidfire':
        break;
      case 'branch':
        break;
      case 'crit':
        break;
      case 'pierce':
        break;
      case 'highEnergy':
        break;
      case 'missiles':
        this.missileTimer = Math.min(this.missileTimer, 0.2);
        break;
      case 'wingman': {
        this.allies.push({
          id: this.nextId++, index: this.allies.length, x: this.player.x, z: this.player.z,
          vx: 0, vz: 0, alive: true, respawn: 0, fireTimer: 0.15, phase: this.allies.length,
        });
        break;
      }
      case 'armor': {
        this.player.maxHp += UPGRADE_TUNING.armor.maxHp;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + UPGRADE_TUNING.armor.heal);
        this.damageTakenMult *= UPGRADE_TUNING.armor.taken;
        break;
      }
      case 'repair':
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.maxHp * UPGRADE_TUNING.repair.ratio);
        break;
      case 'vector':
        this.speedMult *= 1 + UPGRADE_TUNING.vector.speed;
        this.invulnBonus += UPGRADE_TUNING.vector.invulnerable;
        break;
      case 'magnet':
        break;
      case 'pulse':
        this.pulseTimer = Math.min(this.pulseTimer, 0.2);
        break;
      case 'reclaim':
        this.dropLifeBonus += UPGRADE_TUNING.reclaim.lifetime;
        this.dropDriftMult *= UPGRADE_TUNING.reclaim.drift;
        break;
    }
    this.emit('upgradeChosen', this.player.x, this.player.z, level, id);
  }

  /* ---------------------------------------------------------------- */
  /* Timeline / spawning                                              */
  /* ---------------------------------------------------------------- */

  private updateTimeline(): void {
    while (this.timelineCursor < TIMELINE.length && this.time >= TIMELINE[this.timelineCursor].t) {
      const event = TIMELINE[this.timelineCursor];
      this.timelineCursor += 1;
      this.runTimelineEvent(event);
    }
  }

  private runTimelineEvent(event: TimelineEvent): void {
    if (event.message) this.emit('toast', 0, 0, 0, event.message);
    switch (event.kind) {
      case 'wave':
      case 'elite': {
        if (this.bossActive) break;
        if (!event.enemies || !event.count) break;
        const variant: VariantKind = event.kind === 'elite' ? 'elite' : 'standard';
        for (let i = 0; i < event.count; i += 1) {
          const kind = event.enemies[i % event.enemies.length];
          const point = this.formationPoint(event.formation ?? 'line', i, event.count);
          this.spawnEnemy(kind, point.x, point.z, variant);
        }
        if (event.kind === 'elite') this.stats.elitesSpawned += event.count;
        break;
      }
      case 'boss':
        if (event.boss) this.spawnBoss(event.boss);
        break;
      case 'env':
        this.runEnvironment(event.env);
        break;
      case 'clear':
        for (const enemy of this.enemies) enemy.alive = false;
        this.enemies = [];
        this.enemyBullets = [];
        this.mines = [];
        this.emit('clear', 0, 0, 0);
        break;
      case 'mk2':
        this.mk2Active = true;
        this.emit('mk2', 0, 0, 0, 'Mk.II 改进型已投入战场');
        break;
      case 'alarm':
        this.emit('alarm', 0, 0, 0, event.message);
        break;
    }
    if (event.t >= 840 && !this.heavyActive) {
      this.heavyActive = true;
      this.heavyGuarantee = true;
    }
  }

  private runEnvironment(env: TimelineEvent['env']): void {
    if (!env) return;
    if (env === 'asteroids' || env === 'asteroidRain') {
      const count = env === 'asteroids' ? 8 : 12;
      for (let i = 0; i < count; i += 1) {
        const x = this.rng.range(-0.82, 0.82) * arenaBounds(this.aspect).xAt(-20);
        const z = -30 - this.rng.range(0, 18);
        this.spawnAsteroid(x, z);
      }
      this.emit('env', 0, -20, count, env);
    } else if (env === 'gravity') {
      this.wells.push({ id: this.nextId++, x: this.rng.range(-16, 16), z: -6, age: 0, life: 18, alive: true });
      this.emit('env', 0, -6, 0, '重力井');
    } else if (env === 'gates') {
      for (const side of [-1, 1]) {
        this.gates.push({ id: this.nextId++, x: side * ENVIRONMENT.gateX, z: -8, side, age: 0, life: 34, spawnTimer: 1, alive: true });
      }
      this.emit('env', 0, -8, 0, '跃迁门');
    } else if (env === 'wall') {
      this.wallEventCount += 1;
      this.stats.wallEvents += 1;
      this.warnings.push({ id: this.nextId++, x: 0, z: -26, age: 0, life: ENVIRONMENT.wallWarning, text: '弹幕墙', kind: 'wall', alive: true, width: 0 });
      this.emit('warning', 0, -26, 1, '弹幕墙');
    }
  }

  private formationPoint(formation: NonNullable<TimelineEvent['formation']>, index: number, count: number): Vec2 {
    const halfWidth = arenaBounds(this.aspect).xAt(-28) * 0.82;
    switch (formation) {
      case 'leftCurve':
        return { x: -halfWidth * 0.55 + index * (halfWidth * 0.1), z: -33 - Math.abs(index - count / 2) * 0.9 };
      case 'rightColumn':
        // Rapier column: offset each wingman laterally and stagger depth so the whole
        // squadron is on screen within ~2 s instead of trailing in one behind another.
        return { x: halfWidth * 0.62 - Math.abs(index - 2.5) * 3.4, z: -33 - index * 0.65 };
      case 'column':
        return { x: this.rng.range(-4, 4), z: -33 - index * 1.5 };
      case 'sides':
        return { x: (index % 2 === 0 ? -1 : 1) * (halfWidth * 0.55 + (index % 3) * 2), z: -32 - index * 0.7 };
      case 'v':
        return { x: (index - (count - 1) / 2) * 4.5, z: -32 - Math.abs(index - (count - 1) / 2) * 2 };
      default:
        return { x: (index - (count - 1) / 2) * Math.min(5.2, (halfWidth * 1.3) / Math.max(1, count)), z: -32 - (index % 2) * 1.4 };
    }
  }

  private updateAmbient(dt: number): void {
    if (this.bossActive) return;
    const bounds = arenaBounds(this.aspect);
    this.ambientTimer -= dt;
    this.eliteTimer -= dt;
    const [low, high] = CONFIG.actPulse[this.act].enemy;
    const enemyCeiling = Math.min(high + 4, CONFIG.caps.enemies - 3);
    if (this.eliteTimer <= 0 && this.time > 195 && this.enemies.length < enemyCeiling) {
      const pool = AMBIENT_POOLS[this.act];
      const kind = pool[Math.floor(this.rng.next() * pool.length)];
      this.spawnEnemy(kind, this.rng.range(-bounds.xAt(-28) * 0.5, bounds.xAt(-28) * 0.5), -33, 'elite');
      this.stats.elitesSpawned += 1;
      this.eliteTimer = this.rng.range(60, 90);
      this.emit('eliteSpawn', 0, -30, 0);
    }
    if (this.ambientTimer > 0) return;
    const [minGap, maxGap] = AMBIENT_CADENCE[this.act];
    // Drill the opening act at a quicker tempo so the first 30 s already feel alive.
    const gapScale = this.act === 0 ? 0.8 : 1;
    this.ambientTimer = this.rng.range(minGap * gapScale, maxGap * gapScale);
    if (this.enemies.length >= enemyCeiling) return;
    // Keep the field within the PRD's density band. When the player clears a wave the
    // deficit term tops the screen back up immediately instead of waiting a full cadence.
    const deficit = low - this.enemies.length;
    const pool = AMBIENT_POOLS[this.act];
    const kind = pool[Math.floor(this.rng.next() * pool.length)];
    const base = this.act === 0 ? 5 : this.act === 1 ? 4 : 3;
    const cap = this.act === 0 ? 8 : this.act === 1 ? 7 : 6;
    const deficitBonus = deficit > 5 ? 2 : deficit > 1 ? 1 : 0;
    const count = clamp(base + Math.floor(this.rng.next() * 3) + deficitBonus, base, cap);
    const formation = this.rng.next() < 0.45 ? 'sides' : this.rng.next() < 0.5 ? 'line' : 'v';
    const room = Math.min(count, enemyCeiling - this.enemies.length);
    for (let i = 0; i < room; i += 1) {
      const point = this.formationPoint(formation, i, count);
      let variant: VariantKind = 'standard';
      if (this.heavyActive && (kind === 'wasp' || kind === 'razor') && this.rng.next() < 0.24) variant = 'heavy';
      else if (this.mk2Active && this.rng.next() < 0.16) variant = 'mk2';
      this.spawnEnemy(kind, point.x + this.rng.range(-2, 2), point.z, variant);
    }
    // PRD §3.2 heavy derivatives (14:00+). Acts II–III pools omit wasp / razor, so the
    // roll above could never fire late. Escorts are ADDED here rather than substituted:
    // replacing a Serpent (850 HP) with a Hornet (78 HP) would quietly make the field
    // easier and push the standard win rate over its 40–65% band. The first wave after
    // 14:00 always brings one, so the player is guaranteed to meet the archetype.
    const heavyWindow = this.heavyActive && this.act >= 2;
    if (heavyWindow && this.enemies.length < enemyCeiling) {
      const guaranteed = this.heavyGuarantee;
      this.heavyGuarantee = false;
      if (guaranteed || this.rng.next() < 0.5) {
        const escortCount = guaranteed ? 2 : 1;
        for (let i = 0; i < escortCount && this.enemies.length < enemyCeiling; i += 1) {
          const heavyKind: EnemyKind = this.rng.next() < 0.55 ? 'wasp' : 'razor';
          const point = this.formationPoint(formation, i, escortCount);
          this.spawnEnemy(heavyKind, point.x + this.rng.range(-3, 3), point.z - i, 'heavy');
        }
      }
    }
  }


  spawnEnemy(kind: EnemyKind, x: number, z: number, variant: VariantKind = 'standard'): Enemy | undefined {
    if (this.enemies.length >= CONFIG.caps.enemies) return undefined;
    const base = ENEMY_DEFS[kind];
    const heavy = variant === 'heavy' ? HEAVY_KINDS[kind] : undefined;
    // Only Wasp / Razor have heavy derivatives (Hornet / Raptor); anything else stays
    // standard so a mis-routed variant can never mutate an unrelated archetype.
    const effectiveVariant: VariantKind = variant === 'heavy' && !heavy ? 'standard' : variant;
    const variantDef = VARIANTS[effectiveVariant];
    const def = DIFFICULTY[this.difficulty];
    let hp = (heavy ? heavy.hp : base.hp) * variantDef.hpMult;
    if (heavy) hp = heavy.hp;
    hp *= def.enemyHp;
    const isElite = effectiveVariant === 'elite';
    const enemy: Enemy = {
      id: this.nextId++, kind, variant: effectiveVariant, x, z, hp, maxHp: hp,
      shieldHp: kind === 'bulwark' ? WEAPON_TUNING.bulwark.podHp * def.enemyHp : 0,
      shieldMax: kind === 'bulwark' ? WEAPON_TUNING.bulwark.podHp * def.enemyHp : 0,
      age: 0, phase: this.rng.range(0, Math.PI * 2), fireTimer: base.delay,
      entered: z >= -28, alive: true, radius: base.radius * variantDef.sizeMult,
      speed: base.speed * def.enemyMoveSpeed, hasFired: false,
      tint: isElite ? 0x8a4bd6 : effectiveVariant === 'heavy' ? 0xb4442c : effectiveVariant === 'mk2' ? 0x94a8c4 : ACT_TINT[this.act],
      scale: variantDef.sizeMult,
      burstLeft: 0, burstTimer: 0, holdDone: false, spin: 0, hitFlash: 0,
      isElite,
      podLeftHp: kind === 'bulwark' ? WEAPON_TUNING.bulwark.podHp * def.enemyHp * variantDef.hpMult : 0,
      podRightHp: kind === 'bulwark' ? WEAPON_TUNING.bulwark.podHp * def.enemyHp * variantDef.hpMult : 0,
      podLeftMax: WEAPON_TUNING.bulwark.podHp * def.enemyHp * variantDef.hpMult,
      podRightMax: WEAPON_TUNING.bulwark.podHp * def.enemyHp * variantDef.hpMult,
      secondaryTimer: WEAPON_TUNING.crab.plasmaEvery,
      beamTimer: WEAPON_TUNING.beam.warning + 0.2,
      beamLock: 0,
      droneTimer: 1.5, tailAngle: 0,
      label: heavy ? heavy.name : isElite ? `精英 ${base.name}` : variantDef.label,
      holdReleased: false,
    };
    if (enemy.entered) this.stats.enemyEntered += 1;
    if (effectiveVariant === 'heavy') this.stats.heavySpawned += 1;
    this.enemies.push(enemy);
    return enemy;
  }

  spawnAsteroid(x: number, z: number): Asteroid {
    const size = this.rng.next();
    const radius = 1.1 + size * 0.6;
    const speed = this.rng.range(ENVIRONMENT.asteroidSpeed[0], ENVIRONMENT.asteroidSpeed[1]);
    const asteroid: Asteroid = {
      id: this.nextId++, x, z, vx: this.rng.range(-1.6, 1.6), vz: speed,
      hp: ENVIRONMENT.asteroidHp, maxHp: ENVIRONMENT.asteroidHp,
      radius, spin: this.rng.range(0, Math.PI * 2), spinRate: this.rng.range(-1.2, 1.2),
      alive: true, variant: Math.floor(this.rng.next() * 3), hitFlash: 0,
    };
    this.asteroids.push(asteroid);
    return asteroid;
  }

  /* ---------------------------------------------------------------- */
  /* Enemies                                                          */
  /* ---------------------------------------------------------------- */

  private updateEnemies(dt: number): void {
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      enemy.age += dt;
      // Every hit starts the same short, readable pulse instead of an accumulating,
      // order-dependent brightness value.
      enemy.hitFlash = Math.max(0, enemy.hitFlash - dt * 7.5);
      const base = ENEMY_DEFS[enemy.kind];
      const moveMult = DIFFICULTY[this.difficulty].enemyMoveSpeed;
      const beamLocked = enemy.beamLock > 0;
      enemy.beamLock = Math.max(0, enemy.beamLock - dt);
      let speed = beamLocked ? 0 : enemy.speed;
      let moveX = 0;
      if (!beamLocked) {
        switch (base.move) {
          case 'dash':
            speed = enemy.speed * (enemy.z > 0 ? 10 / ENEMY_DEFS.razor.speed : 1);
            break;
          case 'hover':
            if (!enemy.holdDone && !enemy.holdReleased && enemy.z >= (base.holdZ ?? -8)) {
              enemy.holdDone = true;
              enemy.secondaryTimer = 8;
            }
            if (enemy.holdDone) {
              speed = 0;
              moveX = Math.sin(enemy.age * 0.9 + enemy.phase) * 2.4;
              enemy.secondaryTimer -= dt;
              if (enemy.secondaryTimer <= 0) {
                enemy.holdDone = false;
                enemy.holdReleased = true;
              }
            }
            break;
          case 'sine':
            moveX = Math.sin(enemy.age * 2.8 + enemy.phase) * 6;
            break;
          case 'zigzag':
            moveX = Math.sin(enemy.age * 2.2 + enemy.phase) * 14;
            break;
          case 'serpent':
            moveX = Math.sin(enemy.age * 0.9 + enemy.phase) * 10;
            break;
          case 'spin':
            enemy.spin += dt * 2.4;
            break;
          case 'slow':
          case 'straight':
            break;
        }
      }
      enemy.z += speed * dt;
      enemy.x += moveX * moveMult * dt;
      if (!enemy.entered && enemy.z >= -28) {
        enemy.entered = true;
        this.stats.enemyEntered += 1;
      }
      if (!enemy.entered) continue;
      // The visible plane ends near z = +19.6; anything drifting past it is gone, not
      // lingering off the bottom of the screen taking pot-shots. Same for wide lateral
      // strays: both are outside the real viewport frustum.
      if (enemy.z > 19.4 || Math.abs(enemy.x) > 60) {
        enemy.alive = false;
        continue;
      }
      this.updateEnemyWeapon(enemy, dt);
    }
  }

  private updateEnemyWeapon(enemy: Enemy, dt: number): void {
    const base = ENEMY_DEFS[enemy.kind];
    const onScreen = this.enemyOriginOnScreen(enemy.x, enemy.z + base.muzzle);
    const canFire = onScreen && this.enemyBullets.length < CONFIG.caps.enemyBullets;

    switch (base.weapon) {
      case 'beam': {
        enemy.beamTimer -= dt;
        if (enemy.beamTimer <= 0 && onScreen) {
          const angle = Math.atan2(this.player.x - enemy.x, this.player.z - enemy.z);
          this.spawnBeam(enemy.x, enemy.z + base.muzzle, angle, WEAPON_TUNING.beam.warning, WEAPON_TUNING.beam.duration, WEAPON_TUNING.beam.damage, WEAPON_TUNING.beam.length, WEAPON_TUNING.beam.width, 'red', enemy);
          enemy.beamTimer = base.interval;
          if (!enemy.hasFired) { enemy.hasFired = true; }
          this.stats.enemyShots += 1;
          this.emit('beamCharge', enemy.x, enemy.z, 0);
        }
        break;
      }
      case 'burst': {
        if (enemy.burstLeft > 0) {
          enemy.burstTimer -= dt;
          if (enemy.burstTimer <= 0 && canFire) {
            this.fireAimed(enemy, WEAPON_TUNING.burst.speed, WEAPON_TUNING.burst.radius, 'diamond', 'aimed', DIFFICULTY[this.difficulty].enemyBulletDamage);
            enemy.burstLeft -= 1;
            enemy.burstTimer = WEAPON_TUNING.burst.gap;
            enemy.hasFired = true;
          }
        }
        enemy.fireTimer -= dt;
        if (enemy.fireTimer <= 0 && canFire) {
          enemy.burstLeft = WEAPON_TUNING.burst.count + VARIANTS[enemy.variant].extraShots;
          enemy.burstTimer = 0;
          enemy.fireTimer = base.interval;
        }
        break;
      }
      default: {
        enemy.fireTimer -= dt;
        if (enemy.fireTimer > 0 || !canFire) return;
        enemy.fireTimer = base.interval;
        enemy.hasFired = true;
        this.fireEnemyWeapon(enemy);
        break;
      }
    }
  }

  private fireEnemyWeapon(enemy: Enemy): void {
    const base = ENEMY_DEFS[enemy.kind];
    const extra = VARIANTS[enemy.variant].extraShots;
    const def = DIFFICULTY[this.difficulty];
    const damage = def.enemyBulletDamage;
    switch (base.weapon) {
      case 'aimed':
        for (let i = 0; i <= extra; i += 1) {
          this.fireAimed(enemy, WEAPON_TUNING.aimed.speed, WEAPON_TUNING.aimed.radius, 'diamond', 'aimed', damage, i * 0.14);
        }
        break;
      case 'ring': {
        const total = WEAPON_TUNING.ring.count + extra * 2;
        for (let i = 0; i < total; i += 1) {
          const angle = (i / total) * Math.PI * 2 + enemy.phase;
          this.addEnemyBullet(enemy.x, enemy.z + base.muzzle, Math.sin(angle) * WEAPON_TUNING.ring.speed, Math.cos(angle) * WEAPON_TUNING.ring.speed, WEAPON_TUNING.ring.radius, damage, 'orb', 'orb', 'ring');
        }
        break;
      }
      case 'fan': {
        const count = enemy.kind === 'crab' ? 3 : WEAPON_TUNING.fan.count + extra;
        const spread = enemy.kind === 'crab' ? 0.2 : WEAPON_TUNING.fan.spread;
        const targetAngle = Math.atan2(this.player.x - enemy.x, this.player.z - enemy.z);
        const sides = enemy.kind === 'crab' ? [-1, 1] : [0];
        for (const side of sides) {
          for (let i = 0; i < count; i += 1) {
            const angle = targetAngle + (i - (count - 1) / 2) * spread + side * 0.18;
            const speed = enemy.kind === 'crab' ? 22 : WEAPON_TUNING.fan.speed;
            this.addEnemyBullet(enemy.x + side * (base.muzzle * 0.5), enemy.z + base.muzzle * 0.4, Math.sin(angle) * speed, Math.cos(angle) * speed, WEAPON_TUNING.fan.radius, damage, 'orb', 'orb', 'ring');
          }
        }
        if (enemy.kind === 'crab') {
          enemy.secondaryTimer -= base.interval;
          if (enemy.secondaryTimer <= 0) {
            enemy.secondaryTimer = WEAPON_TUNING.crab.plasmaEvery;
            this.fireAimed(enemy, WEAPON_TUNING.crab.plasmaSpeed, 0.55, 'orb', 'plasma', WEAPON_TUNING.crab.plasmaDamage, 0);
          }
        }
        break;
      }
      case 'spiral': {
        enemy.tailAngle += WEAPON_TUNING.spiral.step * (1 + extra * 0.1);
        for (let i = 0; i < WEAPON_TUNING.spiral.perVolley; i += 1) {
          const angle = enemy.tailAngle + i * Math.PI;
          this.addEnemyBullet(enemy.x, enemy.z + base.muzzle, Math.sin(angle) * WEAPON_TUNING.spiral.speed, Math.cos(angle) * WEAPON_TUNING.spiral.speed, WEAPON_TUNING.spiral.radius, damage, 'orb', 'orb', 'ring');
        }
        break;
      }
      case 'mine': {
        this.mines.push({ id: this.nextId++, x: enemy.x, z: enemy.z + base.muzzle, age: 0, alive: true, armed: false });
        this.emit('mine', enemy.x, enemy.z, 0);
        break;
      }
      case 'carrier': {
        const wasps = this.enemies.filter((other) => other.kind === 'wasp' && other.alive && other.variant !== 'elite').length;
        if (wasps < WEAPON_TUNING.carrier.spawnCap) {
          for (let i = 0; i < WEAPON_TUNING.carrier.spawnCount; i += 1) {
            if (wasps + i >= WEAPON_TUNING.carrier.spawnCap || this.enemies.length >= CONFIG.caps.enemies) break;
            this.spawnEnemy('wasp', enemy.x + (i - 1.5) * 1.6, enemy.z + 1.2);
          }
        }
        for (let i = 0; i < WEAPON_TUNING.carrier.aimedCount + extra; i += 1) {
          this.fireAimed(enemy, WEAPON_TUNING.aimed.speed, WEAPON_TUNING.aimed.radius, 'diamond', 'aimed', damage, i * 0.16);
        }
        break;
      }
      case 'bulwark': {
        const lanes = [enemy.podLeftHp > 0 ? -1 : 0, enemy.podRightHp > 0 ? 1 : 0].filter(Boolean);
        for (const side of lanes) {
          this.fireAimedAt(enemy.x + side * WEAPON_TUNING.bulwark.podX, enemy.z + base.muzzle * 0.7, WEAPON_TUNING.aimed.speed, WEAPON_TUNING.aimed.radius, 'diamond', 'aimed', damage);
        }
        if (lanes.length === 0) {
          for (let i = 0; i <= extra; i += 1) this.fireAimed(enemy, WEAPON_TUNING.aimed.speed, WEAPON_TUNING.aimed.radius, 'diamond', 'aimed', damage, i * 0.14);
        }
        break;
      }
      case 'serpent': {
        const count = WEAPON_TUNING.serpent.tailCount;
        enemy.tailAngle += 0.42;
        for (let i = 0; i < count; i += 1) {
          const angle = enemy.tailAngle + (i - (count - 1) / 2) * 0.24 + Math.PI;
          this.addEnemyBullet(enemy.x, enemy.z + base.muzzle, Math.sin(angle) * WEAPON_TUNING.serpent.tailSpeed, Math.cos(angle) * WEAPON_TUNING.serpent.tailSpeed, 0.28, damage, 'orb', 'orb', 'ring');
        }
        enemy.beamTimer -= 0.5;
        if (enemy.beamTimer <= 0) {
          enemy.beamTimer = WEAPON_TUNING.serpent.beamInterval;
          const angle = Math.atan2(this.player.x - enemy.x, this.player.z - enemy.z);
          this.spawnBeam(enemy.x, enemy.z - base.muzzle, angle, WEAPON_TUNING.beam.warning, WEAPON_TUNING.beam.duration, WEAPON_TUNING.beam.damage, WEAPON_TUNING.beam.length, WEAPON_TUNING.beam.width, 'magenta', enemy);
          this.emit('beamCharge', enemy.x, enemy.z, 0);
        }
        break;
      }
      default:
        break;
    }
    this.stats.enemyShots += 1;
  }

  private fireAimed(enemy: Enemy, speed: number, radius: number, shape: BulletShape, hue: EnemyBullet['hue'], damage: number, delay = 0): void {
    if (delay > 0) {
      this.fireAimedAtDelayed(enemy.x, enemy.z + ENEMY_DEFS[enemy.kind].muzzle, speed, radius, shape, hue, damage, delay);
      return;
    }
    this.fireAimedAt(enemy.x, enemy.z + ENEMY_DEFS[enemy.kind].muzzle, speed, radius, shape, hue, damage);
  }

  private fireAimedAt(x: number, z: number, speed: number, radius: number, shape: BulletShape, hue: EnemyBullet['hue'], damage: number): void {
    const angle = Math.atan2(this.player.x - x, this.player.z - z);
    this.addEnemyBullet(x, z, Math.sin(angle) * speed, Math.cos(angle) * speed, radius, damage, shape, 'orb', hue);
  }

  /** Scheduled aimed shots are modelled as instantly-spread shots to keep the sim allocation-light. */
  private fireAimedAtDelayed(x: number, z: number, speed: number, radius: number, shape: BulletShape, hue: EnemyBullet['hue'], damage: number, delay: number): void {
    const angle = Math.atan2(this.player.x - x, this.player.z - z);
    const drift = this.rng.range(-0.04, 0.04) + delay * 0.35;
    this.addEnemyBullet(x, z, Math.sin(angle + drift) * speed, Math.cos(angle + drift) * speed, radius, damage, shape, 'orb', hue);
  }

  private addEnemyBullet(x: number, z: number, vx: number, vz: number, radius: number, damage: number, shape: BulletShape, _cosmetic: 'orb', hue: EnemyBullet['hue']): void {
    if (this.enemyBullets.length >= CONFIG.caps.enemyBullets) return;
    // Invariant: no hostile fire may originate off-screen.
    if (!this.enemyOriginOnScreen(x, z)) this.stats.offscreenShots += 1;
    const speedMult = DIFFICULTY[this.difficulty].enemyBulletSpeed;
    this.enemyBullets.push({
      id: this.nextId++, x, z, vx: vx * speedMult, vz: vz * speedMult, radius, damage, alive: true,
      shape, grazed: false, spin: this.rng.range(0, Math.PI * 2), hue,
    });
  }

  /**
   * PRD §3.3 forbids hostile fire whose muzzle is literally outside the viewport.
   * Uses the real perspective projection (with a 3% margin) rather than the inset
   * player-movement box, so screen-wide curtain patterns are not false positives.
   */
  private enemyOriginOnScreen(x: number, z: number): boolean {
    const point = projectToScreen(x, z, this.aspect);
    return point.depth > 0 && point.x > -0.03 && point.x < 1.03 && point.y > -0.03 && point.y < 1.03;
  }

  private spawnBeam(x: number, z: number, angle: number, warning: number, duration: number, damage: number, length: number, width: number, tint: 'red' | 'magenta', source?: Enemy): void {
    if (!this.enemyOriginOnScreen(x, z)) this.stats.offscreenShots += 1;
    this.beams.push({
      id: this.nextId++, x, z, angle, length, width,
      warning, duration, age: 0, damage, active: false, hitPlayer: false, alive: true, tint,
      sourceEnemy: source?.id ?? 0, sourceOffsetZ: source ? z - source.z : 0,
    });
    if (source) source.beamLock = Math.max(source.beamLock, warning + duration);
  }

  /* ---------------------------------------------------------------- */
  /* Projectiles                                                      */
  /* ---------------------------------------------------------------- */

  private updateBullets(dt: number): void {
    const bounds = arenaBounds(this.aspect);
    for (const bullet of this.playerBullets) {
      if (!bullet.alive) continue;
      bullet.prevX = bullet.x;
      bullet.prevZ = bullet.z;
      bullet.x += bullet.vx * dt;
      bullet.z += bullet.vz * dt;
      if (bullet.z < -52 || bullet.z > bounds.zMax + 12 || Math.abs(bullet.x) > 72) bullet.alive = false;
    }
    for (const bullet of this.enemyBullets) {
      if (!bullet.alive) continue;
      bullet.x += bullet.vx * dt;
      bullet.z += bullet.vz * dt;
      bullet.spin += dt * 1.6;
      if (bullet.z > bounds.zMax + 4 || bullet.z < -48 || Math.abs(bullet.x) > 74) bullet.alive = false;
    }
  }

  private updateProjectiles(dt: number): void {
    this.updateBullets(dt);
  }

  /** Missiles are simulated even when the nest is maxed out; this keeps the visual batch alive. */
  private updateMissiles(dt: number): void {
    if (this.upgrades.missiles > 0) {
      this.missileTimer -= dt;
      if (this.missileTimer <= 0) {
        this.missileTimer = UPGRADE_TUNING.missiles.interval;
        this.launchMissiles();
      }
    }
    for (const missile of this.missiles) {
      if (!missile.alive) continue;
      missile.age += dt;
      const target = this.findMissileTarget(missile);
      if (target) {
        const desired = Math.atan2(target.x - missile.x, target.z - missile.z);
        let current = Math.atan2(missile.vx, missile.vz);
        const delta = normalizeAngle(desired - current);
        const maxTurn = (UPGRADE_TUNING.missiles.turnRate * Math.PI / 180) * dt;
        current += clamp(delta, -maxTurn, maxTurn);
        missile.vx = Math.sin(current) * missile.speed;
        missile.vz = Math.cos(current) * missile.speed;
      }
      missile.x += missile.vx * dt;
      missile.z += missile.vz * dt;
      missile.trail.push({ x: missile.x, z: missile.z });
      if (missile.trail.length > 14) missile.trail.shift();
      if (missile.age > 4) missile.alive = false;
      if (target) {
        const distance = Math.hypot(target.x - missile.x, target.z - missile.z);
        if (distance < (target.radius + 0.55)) {
          this.detonateMissile(missile, target);
        }
      }
    }
  }

  private launchMissiles(): void {
    const count = this.upgrades.missiles;
    if (count <= 0) return;
    const targets = this.collectTargets();
    if (targets.length === 0) return;
    for (let i = 0; i < count; i += 1) {
      if (this.missiles.length >= CONFIG.caps.missiles) break;
      const target = targets[i % targets.length];
      const angle = -Math.PI / 2 + (i - (count - 1) / 2) * 0.22;
      const missile: Missile = {
        id: this.nextId++, x: this.player.x + (i - (count - 1) / 2) * 0.5, z: this.player.z - 0.6,
        vx: Math.sin(angle) * UPGRADE_TUNING.missiles.speed * 0.4,
        vz: -UPGRADE_TUNING.missiles.speed,
        speed: UPGRADE_TUNING.missiles.speed,
        damage: UPGRADE_TUNING.missiles.damage * Math.pow(1.16, this.upgrades.highEnergy),
        targetId: target.id, targetPart: target.part, targetBoss: target.boss,
        age: 0, alive: true, trail: [{ x: this.player.x, z: this.player.z }],
      };
      missile.vx = Math.sin(angle) * missile.speed;
      missile.vz = Math.cos(angle) * missile.speed;
      this.missiles.push(missile);
      this.stats.missilesFired += 1;
    }
    this.emit('missileFire', this.player.x, this.player.z, count);
  }

  private collectTargets(): { id: number; x: number; z: number; radius: number; part: string; boss: number }[] {
    const targets: { id: number; x: number; z: number; radius: number; part: string; boss: number }[] = [];
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      targets.push({ id: enemy.id, x: enemy.x, z: enemy.z, radius: enemy.radius, part: '', boss: 0 });
    }
    for (const boss of this.bosses) {
      if (!boss.alive) continue;
      for (const part of boss.parts) {
        if (!part.alive) continue;
        targets.push({ id: boss.id, x: boss.x + part.x, z: boss.z + part.z, radius: part.radius, part: part.key, boss: boss.id });
      }
      targets.push({ id: boss.id, x: boss.x, z: boss.z, radius: 4.5, part: '', boss: boss.id });
    }
    return targets.sort((a, b) => {
      const da = (a.x - this.player.x) ** 2 + (a.z - this.player.z) ** 2;
      const db = (b.x - this.player.x) ** 2 + (b.z - this.player.z) ** 2;
      return da - db;
    }).filter((target) => Math.hypot(target.x - this.player.x, target.z - this.player.z) <= UPGRADE_TUNING.missiles.range);
  }

  private findMissileTarget(missile: Missile): { x: number; z: number; radius: number } | undefined {
    if (missile.targetBoss > 0) {
      const boss = this.bosses.find((candidate) => candidate.id === missile.targetBoss && candidate.alive);
      if (!boss) return undefined;
      if (missile.targetPart) {
        const part = boss.parts.find((candidate) => candidate.key === missile.targetPart && candidate.alive);
        if (part) return { x: boss.x + part.x, z: boss.z + part.z, radius: part.radius };
      }
      return { x: boss.x, z: boss.z, radius: 4.5 };
    }
    const enemy = this.enemies.find((candidate) => candidate.id === missile.targetId && candidate.alive);
    return enemy ? { x: enemy.x, z: enemy.z, radius: enemy.radius } : undefined;
  }

  private detonateMissile(missile: Missile, target: { x: number; z: number; radius: number }): void {
    missile.alive = false;
    this.stats.missilesHit += 1;
    this.emit('missileHit', missile.x, missile.z, missile.damage);
    const splash = UPGRADE_TUNING.missiles.splash;
    if (missile.targetBoss > 0) {
      this.damageBoss(missile.targetBoss, missile.targetPart, missile.damage);
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const distance = Math.hypot(enemy.x - target.x, enemy.z - target.z);
      if (distance > splash + enemy.radius) continue;
      const falloff = distance < 0.3 ? 1 : UPGRADE_TUNING.missiles.splashRatio;
      this.damageEnemy(enemy, missile.damage * falloff, false, missile.x, missile.z);
    }
    for (const boss of this.bosses) {
      if (!boss.alive) continue;
      if (Math.hypot(boss.x - target.x, boss.z - target.z) > splash + 4) continue;
      if (missile.targetBoss === boss.id) continue;
      this.damageBoss(boss.id, '', missile.damage * UPGRADE_TUNING.missiles.splashRatio);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Allies                                                           */
  /* ---------------------------------------------------------------- */

  private updateAllies(dt: number): void {
    const tuning = UPGRADE_TUNING.wingman;
    for (const ally of this.allies) {
      if (!ally.alive) {
        ally.respawn -= dt;
        if (ally.respawn <= 0) {
          ally.alive = true;
          ally.x = this.player.x;
          ally.z = this.player.z;
          ally.vx = 0;
          ally.vz = 0;
          ally.fireTimer = 0.2;
        }
        continue;
      }
      const angle = this.player.x === 0 && this.player.z === 0 ? 0 : (this.time * tuning.orbitSpeed) + (ally.index / Math.max(1, this.allies.length)) * Math.PI * 2;
      const targetX = this.player.x + Math.cos(angle) * tuning.orbitRadius;
      const targetZ = this.player.z + Math.sin(angle) * tuning.orbitRadius;
      const stiffness = 40;
      const damping = 8;
      ally.vx += ((targetX - ally.x) * stiffness - ally.vx * damping) * dt;
      ally.vz += ((targetZ - ally.z) * stiffness - ally.vz * damping) * dt;
      ally.x += ally.vx * dt;
      ally.z += ally.vz * dt;

      ally.fireTimer -= dt;
      if (ally.fireTimer <= 0) {
        ally.fireTimer = tuning.fireInterval;
        if (this.playerBullets.length < CONFIG.caps.playerBullets) {
          this.playerBullets.push({
            id: this.nextId++, x: ally.x, z: ally.z - 0.5, vx: 0, vz: -CONFIG.player.bulletSpeed,
            radius: 0.16, damage: tuning.damage * Math.pow(1.16, this.upgrades.highEnergy),
            alive: true, pierce: 0, crit: false, shape: 'ally', hue: 'core',
            prevX: ally.x, prevZ: ally.z - 0.5,
          });
        }
      }

      for (const bullet of this.enemyBullets) {
        if (!bullet.alive) continue;
        if (Math.hypot(bullet.x - ally.x, bullet.z - ally.z) <= tuning.interceptRadius + bullet.radius) {
          bullet.alive = false;
          ally.alive = false;
          ally.respawn = tuning.respawn;
          this.stats.intercepts += 1;
          this.emit('intercept', ally.x, ally.z, 0);
          break;
        }
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Pulse / hazards                                                  */
  /* ---------------------------------------------------------------- */

  private updatePulse(dt: number): void {
    if (this.upgrades.pulse > 0) {
      this.pulseTimer -= dt;
      if (this.pulseTimer <= 0) {
        this.pulseTimer = UPGRADE_TUNING.pulse.interval;
        this.castPulse();
      }
    }
    for (const ring of this.pulses) {
      ring.age += dt;
      if (ring.age >= ring.life) ring.alive = false;
    }
  }

  private castPulse(): void {
    const radius = UPGRADE_TUNING.pulse.radius + (this.upgrades.pulse - 1) * UPGRADE_TUNING.pulse.radiusPerLayer;
    this.pulses.push({ id: this.nextId++, x: this.player.x, z: this.player.z, radius, age: 0, life: 0.55, alive: true });
    this.stats.pulseCasts += 1;
    for (const bullet of this.enemyBullets) {
      if (!bullet.alive) continue;
      if (Math.hypot(bullet.x - this.player.x, bullet.z - this.player.z) <= radius + bullet.radius) bullet.alive = false;
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      if (Math.hypot(enemy.x - this.player.x, enemy.z - this.player.z) <= radius + enemy.radius) {
        this.damageEnemy(enemy, UPGRADE_TUNING.pulse.damage, false, this.player.x, this.player.z);
      }
    }
    for (const boss of this.bosses) {
      if (!boss.alive) continue;
      if (Math.hypot(boss.x - this.player.x, boss.z - this.player.z) <= radius + 4.5) {
        this.damageBoss(boss.id, '', UPGRADE_TUNING.pulse.damage);
      }
    }
    this.emit('pulse', this.player.x, this.player.z, radius);
  }

  private updateAsteroids(dt: number): void {
    const bounds = arenaBounds(this.aspect);
    for (const asteroid of this.asteroids) {
      if (!asteroid.alive) continue;
      asteroid.x += asteroid.vx * dt;
      asteroid.z += asteroid.vz * dt;
      asteroid.spin += asteroid.spinRate * dt;
      asteroid.hitFlash = Math.max(0, asteroid.hitFlash - dt * 4);
      if (asteroid.z > bounds.zMax + 6) asteroid.alive = false;
    }
  }

  private updateMines(dt: number): void {
    for (const mine of this.mines) {
      if (!mine.alive) continue;
      mine.age += dt;
      mine.z += WEAPON_TUNING.mine.drift * dt;
      const distance = Math.hypot(mine.x - this.player.x, mine.z - this.player.z);
      if (!mine.armed && (mine.age >= WEAPON_TUNING.mine.armDelay || distance < WEAPON_TUNING.mine.triggerRadius)) {
        mine.armed = true;
        mine.alive = false;
        // A mine that drifted below the visible plane fizzles instead of firing an
        // off-screen eight-way burst (most visible on slower Cruise traversals).
        if (!this.enemyOriginOnScreen(mine.x, mine.z)) continue;
        for (let i = 0; i < WEAPON_TUNING.mine.shards; i += 1) {
          const angle = (i / WEAPON_TUNING.mine.shards) * Math.PI * 2;
          this.addEnemyBullet(mine.x, mine.z, Math.sin(angle) * WEAPON_TUNING.mine.shardSpeed, Math.cos(angle) * WEAPON_TUNING.mine.shardSpeed, 0.3, WEAPON_TUNING.mine.damage, 'orb', 'orb', 'ring');
        }
        this.emit('mineBlast', mine.x, mine.z, 0);
      }
    }
  }

  private updateWells(dt: number): void {
    for (const well of this.wells) {
      if (!well.alive) continue;
      well.age += dt;
      well.x += Math.sin(well.age * 0.6) * ENVIRONMENT.gravityDrift * dt;
      if (well.age >= well.life) well.alive = false;
    }
  }

  private updateGates(dt: number): void {
    for (const gate of this.gates) {
      if (!gate.alive) continue;
      gate.age += dt;
      gate.spawnTimer -= dt;
      if (gate.spawnTimer <= 0) {
        gate.spawnTimer = ENVIRONMENT.gateInterval;
        if (this.enemies.length < CONFIG.caps.enemies - 2) {
          const kind: EnemyKind = this.rng.next() < 0.55 ? 'wasp' : 'helix';
          this.spawnEnemy(kind, gate.x + this.rng.range(-2, 2), -30, this.mk2Active && this.rng.next() < 0.2 ? 'mk2' : 'standard');
        }
      }
      if (gate.age >= gate.life) gate.alive = false;
    }
  }

  private updateWarnings(dt: number): void {
    for (const warning of this.warnings) {
      if (!warning.alive) continue;
      warning.age += dt;
      if (warning.age < warning.life) continue;
      warning.alive = false;
      if (warning.kind === 'wall') this.spawnWall();
    }
  }

  private spawnWall(): void {
    const bounds = arenaBounds(this.aspect);
    const width = bounds.xAt(-26);
    const count = ENVIRONMENT.wallCount;
    const gapStart = Math.floor(this.rng.next() * (count - ENVIRONMENT.wallGap * 2 - 1)) + 1;
    const gapSecond = gapStart + ENVIRONMENT.wallGap + Math.floor(this.rng.next() * (count - gapStart - ENVIRONMENT.wallGap * 2));
    const gapCells = new Set<number>();
    for (let i = 0; i < ENVIRONMENT.wallGap; i += 1) {
      gapCells.add(gapStart + i);
      gapCells.add(Math.min(count - 1, gapSecond + i));
    }
    for (let i = 0; i < count; i += 1) {
      if (gapCells.has(i)) continue;
      const x = -width + (i / (count - 1)) * width * 2;
      this.addEnemyBullet(x, -26, 0, ENVIRONMENT.wallSpeed, 0.36, DIFFICULTY[this.difficulty].enemyBulletDamage, 'wall', 'orb', 'wall');
    }
    this.stats.enemyShots += count;
    this.emit('wall', 0, -26, count);
  }

  private updateBeams(dt: number): void {
    for (const beam of this.beams) {
      if (!beam.alive) continue;
      if (beam.sourceEnemy > 0) {
        const source = this.enemies.find((enemy) => enemy.id === beam.sourceEnemy && enemy.alive);
        // A destroyed emitter cancels its shot instead of leaving a phantom beam.
        if (!source) { beam.alive = false; continue; }
        beam.x = source.x;
        beam.z = source.z + beam.sourceOffsetZ;
      }
      beam.age += dt;
      const active = beam.age >= beam.warning && beam.age <= beam.warning + beam.duration;
      beam.active = active;
      if (active && !beam.hitPlayer && this.player.invulnerable <= 0) {
        const distance = this.distanceToSegment(beam);
        if (distance <= beam.width * 0.5 + CONFIG.player.radius) {
          beam.hitPlayer = true;
          this.hurtPlayer(beam.damage);
        }
      }
      if (beam.age > beam.warning + beam.duration + 0.05) beam.alive = false;
    }
  }

  private distanceToSegment(beam: Beam): number {
    const dx = Math.sin(beam.angle);
    const dz = Math.cos(beam.angle);
    const px = this.player.x - beam.x;
    const pz = this.player.z - beam.z;
    const t = clamp(px * dx + pz * dz, 0, beam.length);
    const cx = beam.x + dx * t;
    const cz = beam.z + dz * t;
    return Math.hypot(this.player.x - cx, this.player.z - cz);
  }

  /* ---------------------------------------------------------------- */
  /* Drops / collisions                                               */
  /* ---------------------------------------------------------------- */

  private updateDrops(dt: number): void {
    const lifetime = CONFIG.drops.lifetime + this.dropLifeBonus;
    const magnet = CONFIG.player.magnetRadius + this.upgrades.magnet * UPGRADE_TUNING.magnet.radius;
    const drift = CONFIG.drops.driftSpeed * this.dropDriftMult;
    for (const drop of this.drops) {
      if (!drop.alive) continue;
      drop.age += dt;
      drop.spin += dt * 2.5;
      if (drop.age >= lifetime) {
        drop.alive = false;
        continue;
      }
      const dx = this.player.x - drop.x;
      const dz = this.player.z - drop.z;
      const distance = Math.hypot(dx, dz);
      if (distance < magnet && distance > 0.01) {
        drop.magnet = true;
        drop.x += (dx / distance) * CONFIG.drops.magnetSpeed * dt;
        drop.z += (dz / distance) * CONFIG.drops.magnetSpeed * dt;
      } else {
        drop.z += drift * dt;
      }
      if (distance < CONFIG.drops.pickupRadius) {
        drop.alive = false;
        this.stats.materials += drop.value;
        this.stats.score += CONFIG.scoring.kill / 2;
        this.emit('pickup', drop.x, drop.z, drop.value);
      }
    }
    if (this.drops.length >= CONFIG.caps.drops) this.drops.splice(0, this.drops.length - CONFIG.caps.drops);
  }

  private spawnDrops(x: number, z: number, count: number, value = 1): void {
    for (let i = 0; i < count; i += 1) {
      this.drops.push({
        id: this.nextId++, x: x + (i - (count - 1) / 2) * 0.55, z: z + (i % 2) * 0.35,
        age: 0, alive: true, spin: i * 0.7, value, magnet: false,
      });
    }
  }

  private damageEnemy(enemy: Enemy, amount: number, crit: boolean, hitX: number, hitZ: number): void {
    if (!enemy.alive) return;
    let dealt = amount * (1 - DIFFICULTY[this.difficulty].enemyArmor);
    // Bulwark support pods: while any pod lives the hull shrugs off 80% damage.
    // PRD §3.1 #12: while either support pod lives the hull shrugs off 80% damage.
    // The pods are individually destroyable — that is the intended counterplay.
    const podsAlive = enemy.kind === 'bulwark' && (enemy.podLeftHp > 0 || enemy.podRightHp > 0);
    if (enemy.kind === 'bulwark' && podsAlive) {
      // Hits that are not aligned with a living pod splash into the nearest pod.
      const side = this.player.x < enemy.x ? 'left' : 'right';
      const primaryPod = side === 'left' ? 'podLeftHp' : 'podRightHp';
      const fallback = side === 'left' ? 'podRightHp' : 'podLeftHp';
      const podKey = enemy[primaryPod] > 0 ? primaryPod : fallback;
      enemy[podKey] = Math.max(0, enemy[podKey] - dealt * 0.45);
      dealt *= 1 - WEAPON_TUNING.bulwark.damageReduction;
    }
    enemy.hp -= dealt;
    enemy.hitFlash = 1;
    this.stats.damageDealt += dealt;
    this.emit(crit ? 'crit' : 'hit', hitX, hitZ, dealt, undefined, enemy.id);
    if (enemy.hp <= 0) {
      enemy.alive = false;
      this.stats.kills += 1;
      this.stats.score += CONFIG.scoring.kill;
      if (enemy.entered) {
        this.stats.attackKills += 1;
        if (enemy.hasFired) this.stats.attackFiredKills += 1;
      }
      const base = ENEMY_DEFS[enemy.kind];
      const variant = VARIANTS[enemy.variant];
      const bounty = CONFIG.salvageBounty[this.act] ?? 1;
      const drops = Math.max(1, Math.round(base.materials * variant.materialsMult * bounty));
      this.spawnDrops(enemy.x, enemy.z, drops);
      this.emit('kill', enemy.x, enemy.z, enemy.isElite ? 2 : enemy.radius > 2 ? 1 : 0, enemy.label, enemy.id);
      if (variant.deathBloom && enemy.entered && this.enemyOriginOnScreen(enemy.x, enemy.z)) this.deathBloom(enemy.x, enemy.z);
    }
  }

  private deathBloom(x: number, z: number): void {
    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2;
      this.addEnemyBullet(x, z, Math.sin(angle) * 14, Math.cos(angle) * 14, 0.28, DIFFICULTY[this.difficulty].enemyBulletDamage, 'orb', 'orb', 'ring');
    }
  }

  /**
   * Continuous (swept) collision: a 70 m/s bolt travels 1.17 m per 60 Hz step, which is
   * larger than a Wasp's radius — a point test would let it tunnel straight through.
   * We test the swept segment [prev, current] against the target circle instead.
   */
  private damagePlayerBulletTarget(bullet: PlayerBullet, target: { x: number; z: number; radius: number }): boolean {
    const reach = target.radius + bullet.radius;
    const startX = bullet.prevX ?? bullet.x;
    const startZ = bullet.prevZ ?? bullet.z;
    const dx = bullet.x - startX;
    const dz = bullet.z - startZ;
    const lengthSq = dx * dx + dz * dz;
    let t = 0;
    if (lengthSq > 1e-9) {
      t = ((target.x - startX) * dx + (target.z - startZ) * dz) / lengthSq;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
    }
    const cx = startX + dx * t;
    const cz = startZ + dz * t;
    return (cx - target.x) ** 2 + (cz - target.z) ** 2 <= reach * reach;
  }

  private resolveCollisions(): void {
    // Player bullets vs enemies
    for (const bullet of this.playerBullets) {
      if (!bullet.alive) continue;
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        if (!this.damagePlayerBulletTarget(bullet, enemy)) continue;
        this.emit('hitSpark', bullet.x, bullet.z, 0, undefined, enemy.id);
        this.damageEnemy(enemy, bullet.damage, bullet.crit, bullet.x, bullet.z);
        this.consumeBullet(bullet);
        if (!bullet.alive) break;
      }
      if (!bullet.alive) continue;
      for (const asteroid of this.asteroids) {
        if (!asteroid.alive) continue;
        if (!this.damagePlayerBulletTarget(bullet, asteroid)) continue;
        asteroid.hp -= bullet.damage;
        asteroid.hitFlash = 1;
        this.consumeBullet(bullet);
        if (asteroid.hp <= 0) {
          asteroid.alive = false;
          this.spawnDrops(asteroid.x, asteroid.z, ENVIRONMENT.asteroidMaterials);
          this.emit('asteroidBreak', asteroid.x, asteroid.z, 0);
        }
        break;
      }
      if (!bullet.alive) continue;
      for (const boss of this.bosses) {
        if (!boss.alive) continue;
        for (const part of boss.parts) {
          if (!part.alive) continue;
          if (!this.damagePlayerBulletTarget(bullet, { x: boss.x + part.x, z: boss.z + part.z, radius: part.radius })) continue;
          this.damageBoss(boss.id, part.key, bullet.damage);
          this.consumeBullet(bullet);
          break;
        }
        if (!bullet.alive) break;
        const hull = { x: boss.x, z: boss.z, radius: boss.kind === 'leviathan' ? 7 : 4.2 };
        if (this.damagePlayerBulletTarget(bullet, hull)) {
          this.damageBoss(boss.id, '', bullet.damage);
          this.consumeBullet(bullet);
          break;
        }
      }
    }

    this.collideEnemyFire();
    this.collideHazards();
  }

  private consumeBullet(bullet: PlayerBullet): void {
    if (bullet.pierce > 0) {
      bullet.pierce -= 1;
    } else {
      bullet.alive = false;
    }
  }

  private collideEnemyFire(): void {
    const playerRadius = CONFIG.player.radius;
    for (const bullet of this.enemyBullets) {
      if (!bullet.alive) continue;
      const distance = Math.hypot(bullet.x - this.player.x, bullet.z - this.player.z);
      const hitRadius = playerRadius + bullet.radius;
      if (distance < hitRadius && this.player.invulnerable <= 0) {
        bullet.alive = false;
        this.hurtPlayer(bullet.damage);
      } else if (!bullet.grazed && distance < CONFIG.player.grazeRadius && distance >= hitRadius) {
        bullet.grazed = true;
        if (this.grazeCooldown <= 0) {
          this.stats.grazes += 1;
          this.stats.score += CONFIG.scoring.graze;
          this.grazeCooldown = CONFIG.drops.grazeCooldown;
          this.emit('graze', bullet.x, bullet.z, CONFIG.scoring.graze);
        }
      }
    }
  }

  private collideHazards(): void {
    for (const mine of this.mines) {
      if (!mine.alive) continue;
      if (Math.hypot(mine.x - this.player.x, mine.z - this.player.z) < 2.4) {
        mine.alive = false;
        this.emit('mineBlast', mine.x, mine.z, 0);
      }
    }
    for (const asteroid of this.asteroids) {
      if (!asteroid.alive || this.player.invulnerable > 0) continue;
      if (Math.hypot(asteroid.x - this.player.x, asteroid.z - this.player.z) < asteroid.radius + CONFIG.player.radius) {
        asteroid.hp -= 999;
        asteroid.alive = false;
        this.hurtPlayer(ENVIRONMENT.asteroidDamage);
      }
    }
    for (const enemy of this.enemies) {
      if (!enemy.alive || this.player.invulnerable > 0) continue;
      if (Math.hypot(enemy.x - this.player.x, enemy.z - this.player.z) < enemy.radius + CONFIG.player.radius) {
        this.damageEnemy(enemy, enemy.hp + 1, false, this.player.x, this.player.z);
        this.hurtPlayer(CONFIG.player.contactDamage);
      }
    }
    for (const boss of this.bosses) {
      if (!boss.alive || this.player.invulnerable > 0) continue;
      const radius = boss.kind === 'leviathan' ? 6.5 : 3.6;
      if (Math.hypot(boss.x - this.player.x, boss.z - this.player.z) < radius + CONFIG.player.radius) {
        this.hurtPlayer(CONFIG.player.contactDamage);
      }
    }
  }

  private hurtPlayer(amount: number): void {
    if (this.mode !== 'playing') return;
    const taken = amount * DIFFICULTY[this.difficulty].playerTaken * this.damageTakenMult;
    this.player.hp -= taken;
    this.stats.damageTaken += taken;
    this.player.invulnerable = CONFIG.player.invulnerability + this.invulnBonus;
    if (this.player.hp < 0) this.player.hp = 0;
    this.emit('hurt', this.player.x, this.player.z, taken);
  }

  /* ---------------------------------------------------------------- */
  /* Bosses                                                           */
  /* ---------------------------------------------------------------- */

  spawnBoss(kind: BossKind): void {
    const def = BOSS_DEFS[kind];
    const hpMult = DIFFICULTY[this.difficulty].bossHp;
    const zTarget = kind === 'leviathan' ? -16 : -12;
    const flanks = kind === 'twin' ? [-9, 9] : [0];
    this.bosses = [];
    for (const flank of flanks) {
      const parts: BossPart[] = def.parts.map((part: BossPartDef) => ({
        key: part.key, label: part.label, hp: part.hp * hpMult, maxHp: part.hp * hpMult,
        x: part.x, z: part.z, radius: part.radius, alive: true, node: part.node, materials: part.materials,
      }));
      const phaseMax = def.phases[0].hp * hpMult;
      this.bosses.push({
        id: this.nextId++, kind, x: flank, z: -34, targetZ: zTarget,
        hp: phaseMax, maxHp: phaseMax, phase: 0, phaseHp: phaseMax, phaseMax,
        transition: 0, invulnerable: true, alive: true, entered: false,
        parts, age: 0, fireTimer: 1.2, wallTimer: 8, spawnTimer: 3,
        cannonTimer: 4, gateTimer: 7, spiralTimer: 0.2, ringTimer: 2,
        lateral: 0, enraged: false, overcharge: 0, hotTimer: 0,
        wallThresholds: kind === 'leviathan' ? [] : [0.66, 0.33],
        label: def.name, flank, hitFlash: 0, tailAngle: 0,
      });
    }
    this.bossActive = true;
    this.bossKind = kind;
    this.bossTimer = 0;
    this.bossLog.push({ kind, spawnedAt: this.time, endedAt: 0, defeated: false });
    this.emit('bossSpawn', 0, -30, 0, def.name);
  }

  get bossHealthRatio(): number {
    let current = 0;
    let max = 0;
    for (const boss of this.bosses) {
      const def = BOSS_DEFS[boss.kind];
      for (let i = 0; i < def.phases.length; i += 1) {
        const pool = def.phases[i].hp * DIFFICULTY[this.difficulty].bossHp;
        max += pool;
        if (i < boss.phase) current += 0;
        else if (i === boss.phase) current += boss.phaseHp;
        else current += pool;
      }
      for (const part of boss.parts) {
        max += part.maxHp;
        current += part.alive ? Math.max(0, part.hp) : 0;
      }
    }
    return max > 0 ? current / max : 0;
  }

  private updateBosses(dt: number): void {
    if (!this.bossActive) return;
    this.bossTimer += dt;
    let anyAlive = false;
    for (const boss of this.bosses) {
      if (!boss.alive) continue;
      anyAlive = true;
      boss.age += dt;
      boss.hitFlash = Math.max(0, boss.hitFlash - dt * 6);
      if (boss.overcharge > 0) boss.overcharge = Math.max(0, boss.overcharge - dt);
      if (boss.transition > 0) {
        boss.transition -= dt;
        boss.invulnerable = true;
        if (boss.transition <= 0) {
          boss.invulnerable = false;
          boss.phase += 1;
          const phasePool = BOSS_DEFS[boss.kind].phases[boss.phase]?.hp ?? 0;
          boss.phaseMax = phasePool * DIFFICULTY[this.difficulty].bossHp;
          boss.phaseHp = boss.phaseMax;
          boss.hp = boss.phaseHp;
          this.emit('bossPhase', boss.x, boss.z, boss.phase, boss.kind);
        }
        continue;
      }
      if (boss.z < boss.targetZ) {
        boss.z = Math.min(boss.targetZ, boss.z + dt * 8);
        boss.invulnerable = boss.z < boss.targetZ - 1;
        if (boss.z >= boss.targetZ - 0.4) {
          boss.invulnerable = false;
          boss.entered = true;
        }
        continue;
      }
      boss.invulnerable = false;
      const speedMult = boss.enraged ? 1.25 : 1;
      if (boss.kind === 'leviathan') {
        this.updateLeviathan(boss, dt, speedMult);
      } else if (boss.kind === 'hive_lord') {
        boss.x = Math.sin(boss.age * 0.35) * 6;
        boss.z = boss.targetZ + Math.sin(boss.age * 0.5) * 1.2;
        this.updateHiveLord(boss, dt, speedMult);
      } else if (boss.kind === 'twin') {
        boss.x = boss.flank + Math.sin(boss.age * 0.5 + (boss.flank > 0 ? Math.PI : 0)) * 5;
        this.updateDreadnought(boss, dt, speedMult);
      } else {
        boss.x = Math.sin(boss.age * 0.32) * 8;
        this.updateDreadnought(boss, dt, speedMult);
      }
    }

    if (!anyAlive) {
      this.bossActive = false;
      const entry = this.bossLog[this.bossLog.length - 1];
      if (entry && entry.endedAt === 0) entry.endedAt = this.time;
      this.bosses = [];
      this.bossKind = null;
    } else if (this.bossKind !== 'leviathan' && this.bossTimer > CONFIG.bossLeaveTimeout) {
      this.retreatBoss();
    }
  }

  private retreatBoss(): void {
    this.emit('toast', 0, 0, 0, 'Boss 撤离 · 继续保持警戒');
    for (const boss of this.bosses) boss.alive = false;
    this.bosses = [];
    this.bossActive = false;
    const entry = this.bossLog[this.bossLog.length - 1];
    if (entry && entry.endedAt === 0) entry.endedAt = this.time;
    this.bossKind = null;
    this.enemyBullets = this.enemyBullets.filter((bullet) => bullet.hue !== 'wall');
    this.beams = [];
  }

  private fireTurretFan(boss: BossShip, part: BossPart, count: number, spread: number, speed: number): void {
    const gunX = boss.x + part.x;
    const gunZ = boss.z + part.z - 1.1;
    const angle = Math.atan2(this.player.x - gunX, this.player.z - gunZ);
    const damage = DIFFICULTY[this.difficulty].enemyBulletDamage;
    for (let i = 0; i < count; i += 1) {
      const offset = (i - (count - 1) / 2) * spread;
      this.addEnemyBullet(gunX, gunZ, Math.sin(angle + offset) * speed, Math.cos(angle + offset) * speed, 0.32, damage, 'diamond', 'orb', 'aimed');
    }
    this.stats.enemyShots += count;
  }

  private bossWall(boss: BossShip): void {
    const count = BOSS_DEFS[boss.kind].wallCount ?? 20;
    // Keep the wall inside the projected screen so no shot ever originates off-screen.
    const bounds = arenaBounds(this.aspect);
    const width = Math.min(bounds.xAt(Math.max(bounds.zMin, boss.z - 2)) * 0.9, bounds.xAt(0) * 0.9);
    const gapStart = Math.floor(this.rng.next() * (count - 6)) + 2;
    const gaps = new Set<number>();
    for (let i = 0; i < 3; i += 1) gaps.add(gapStart + i);
    for (let i = 0; i < count; i += 1) {
      if (gaps.has(i)) continue;
      const x = clamp((i / (count - 1)) * width * 2 - width, -width, width);
      this.addEnemyBullet(x, boss.z - 2, 0, 16, 0.34, DIFFICULTY[this.difficulty].enemyBulletDamage, 'wall', 'orb', 'wall');
    }
    this.stats.enemyShots += count;
    this.emit('bossWall', boss.x, boss.z, count);
  }

  private updateDreadnought(boss: BossShip, dt: number, speedMult: number): void {
    const def = BOSS_DEFS[boss.kind];
    const fan = def.turretFan;
    if (fan) {
      boss.fireTimer -= dt * speedMult;
      if (boss.fireTimer <= 0) {
        boss.fireTimer = fan.interval;
        const alive = boss.parts.filter((part) => part.alive);
        const part = alive[Math.floor(this.rng.next() * Math.max(1, alive.length))];
        if (part) this.fireTurretFan(boss, part, fan.count, fan.spread, fan.speed);
      }
    }
    const ratio = boss.phaseHp / boss.phaseMax;
    for (const threshold of [...boss.wallThresholds]) {
      if (ratio <= threshold) {
        boss.wallThresholds = boss.wallThresholds.filter((value) => value !== threshold);
        this.bossWall(boss);
        this.emit('warning', boss.x, boss.z, 1, '弹幕墙');
      }
    }
  }

  private updateHiveLord(boss: BossShip, dt: number, speedMult: number): void {
    const def = BOSS_DEFS[boss.kind];
    boss.ringTimer -= dt * speedMult;
    if (boss.ringTimer <= 0) {
      boss.ringTimer = def.ringInterval ?? 2;
      const count = def.ringCount ?? 16;
      const angleOffset = boss.age * 0.8;
      for (let i = 0; i < count; i += 1) {
        const angle = angleOffset + (i / count) * Math.PI * 2;
        this.addEnemyBullet(boss.x, boss.z, Math.sin(angle) * 16, Math.cos(angle) * 16, 0.34, DIFFICULTY[this.difficulty].enemyBulletDamage, 'orb', 'orb', 'ring');
      }
      this.stats.enemyShots += count;
    }
    boss.spawnTimer -= dt * speedMult;
    if (boss.spawnTimer <= 0) {
      boss.spawnTimer = def.spawnInterval ?? 4;
      const wasps = this.enemies.filter((enemy) => enemy.kind === 'wasp' && enemy.alive).length;
      for (let i = 0; i < 3 && wasps + i < 8; i += 1) {
        this.spawnEnemy('wasp', boss.x + (i - 1) * 3, boss.z + 3);
        this.emit('bossSpawnAdd', boss.x, boss.z, 0);
      }
    }
  }

  private updateLeviathan(boss: BossShip, dt: number, speedMult: number): void {
    const def = BOSS_DEFS[boss.kind];
    if (boss.phase === 0) {
      boss.fireTimer -= dt * speedMult;
      if (boss.fireTimer <= 0) {
        boss.fireTimer = 1.5;
        const alive = boss.parts.filter((part) => part.alive);
        for (const part of alive) this.fireTurretFan(boss, part, 3, 0.15, 26);
      }
      boss.cannonTimer -= dt * speedMult;
      if (boss.cannonTimer <= 0) {
        boss.cannonTimer = 4;
        const angle = Math.atan2(this.player.x - boss.x, this.player.z - boss.z);
        for (let i = 0; i < 12; i += 1) {
          const shot = angle + (i - 5.5) * 0.12;
          this.addEnemyBullet(boss.x, boss.z - 8, Math.sin(shot) * 22, Math.cos(shot) * 22, 0.36, DIFFICULTY[this.difficulty].enemyBulletDamage, 'diamond', 'orb', 'aimed');
        }
        this.stats.enemyShots += 12;
        this.emit('bossCannon', boss.x, boss.z, 12);
      }
      boss.spawnTimer -= dt * speedMult;
      if (boss.spawnTimer <= 0) {
        boss.spawnTimer = 6;
        for (let i = 0; i < 4; i += 1) this.spawnEnemy('wasp', boss.x + (i - 1.5) * 3, boss.z + 4);
      }
    } else if (boss.phase === 1) {
      boss.lateral = Math.sin(boss.age * 0.45) * 12;
      boss.x = boss.lateral;
      boss.spiralTimer -= dt * speedMult;
      if (boss.spiralTimer <= 0) {
        boss.spiralTimer = 0.15;
        boss.tailAngle += 0.28;
        for (const side of [-1, 1]) {
          const angle = boss.tailAngle * side;
          this.addEnemyBullet(boss.x + side * 4.4, boss.z + 1.5, Math.sin(angle) * 14, Math.cos(angle) * 14, 0.3, DIFFICULTY[this.difficulty].enemyBulletDamage, 'orb', 'orb', 'ring');
        }
        this.stats.enemyShots += 2;
      }
      boss.gateTimer -= dt * speedMult;
      if (boss.gateTimer <= 0) {
        boss.gateTimer = 7;
        for (const x of [-11, 0, 11]) {
          this.beams.push({
            id: this.nextId++, x: boss.x + x, z: -30, angle: 0, length: 54, width: 2.4,
            warning: 1, duration: 0.8, age: 0, damage: 15, active: false, hitPlayer: false, alive: true, tint: 'red',
            sourceEnemy: 0, sourceOffsetZ: 0,
          });
        }
        this.emit('laserGate', boss.x, boss.z, 3);
      }
    } else {
      boss.fireTimer -= dt * speedMult;
      if (boss.fireTimer <= 0) {
        boss.fireTimer = 2.5;
        const count = 24;
        const offset = boss.age * 0.7;
        for (let i = 0; i < count; i += 1) {
          const angle = offset + (i / count) * Math.PI * 2;
          this.addEnemyBullet(boss.x, boss.z + 1, Math.sin(angle) * 15, Math.cos(angle) * 15, 0.34, DIFFICULTY[this.difficulty].enemyBulletDamage, 'orb', 'orb', 'ring');
        }
        this.stats.enemyShots += count;
      }
      boss.cannonTimer -= dt * speedMult;
      if (boss.cannonTimer <= 0) {
        boss.cannonTimer = 1.2;
        const angle = Math.atan2(this.player.x - boss.x, this.player.z - boss.z);
        for (const offset of [-0.03, 0.03]) {
          this.addEnemyBullet(boss.x, boss.z - 6, Math.sin(angle + offset) * 36, Math.cos(angle + offset) * 36, 0.32, DIFFICULTY[this.difficulty].enemyBulletDamage, 'lance', 'orb', 'plasma');
        }
        this.stats.enemyShots += 2;
      }
      boss.spawnTimer -= dt * speedMult;
      if (boss.spawnTimer <= 0) {
        boss.spawnTimer = 7;
        for (let i = 0; i < 3; i += 1) this.spawnEnemy('wasp', boss.x + (i - 1) * 3, boss.z + 4);
      }
      if (!boss.enraged && boss.phaseHp / boss.phaseMax <= def.enrageAt) {
        boss.enraged = true;
        this.emit('bossEnrage', boss.x, boss.z, 1);
      }
    }
  }

  private damageBoss(bossId: number, partKey: string, amount: number): void {
    const boss = this.bosses.find((candidate) => candidate.id === bossId && candidate.alive);
    if (!boss || boss.transition > 0) return;
    if (boss.invulnerable) return;
    const def = BOSS_DEFS[boss.kind];
    let dealt = amount * (1 - DIFFICULTY[this.difficulty].enemyArmor);
    if (partKey) {
      const part = boss.parts.find((candidate) => candidate.key === partKey);
      if (part && part.alive) {
        part.hp -= dealt;
        boss.hitFlash = 1;
        this.stats.damageDealt += dealt;
        this.emit('bossPartHit', boss.x + part.x, boss.z + part.z, dealt, part.label, boss.id);
        if (part.hp <= 0) {
          part.alive = false;
          part.hp = 0;
          this.spawnDrops(boss.x + part.x, boss.z + part.z, part.materials);
          this.stats.score += CONFIG.scoring.kill * 4;
          this.emit('bossPartDestroyed', boss.x + part.x, boss.z + part.z, part.materials, part.label, boss.id);
        }
        return;
      }
    }
    if (boss.kind === 'hive_lord') {
      const nodesAlive = boss.parts.filter((part) => part.alive).length;
      if (nodesAlive > 0) {
        // PRD wants "break the nodes first"; 0.35 keeps that true without turning a
        // defensive build's 90 s window into an impossible 5x HP wall.
        dealt *= def.coreGuard ?? 0.35;
      } else {
        if (boss.overcharge <= 0) boss.overcharge = 10;
        dealt *= 1.25;
      }
    }
    if (boss.kind === 'leviathan') {
      const turretsAlive = boss.parts.filter((part) => part.alive).length;
      if (boss.phase === 0 && turretsAlive > 0) dealt *= 0.75;
    }
    boss.phaseHp -= dealt;
    boss.hp = boss.phaseHp;
    boss.hitFlash = 1;
    this.stats.damageDealt += dealt;
    this.emit('bossHit', boss.x, boss.z, dealt, undefined, boss.id);
    if (boss.kind === 'hive_lord' && boss.parts.every((part) => !part.alive) && boss.overcharge === 0) {
      boss.overcharge = 10;
    }
    if (boss.phaseHp > 0) return;
    boss.phaseHp = 0;
    boss.hp = 0;
    const hasNext = boss.phase + 1 < def.phases.length;
    if (hasNext) {
      boss.transition = 2.5;
      boss.invulnerable = true;
      this.spawnDrops(boss.x, boss.z, 20);
      this.emit('bossTransition', boss.x, boss.z, boss.phase + 1, boss.label);
      return;
    }
    boss.alive = false;
    this.stats.bossKills += 1;
    this.stats.score += def.score;
    this.spawnDrops(boss.x, boss.z, 12);
    this.emit('bossDefeated', boss.x, boss.z, def.score, def.name);
    const entry = this.bossLog[this.bossLog.length - 1];
    if (entry && entry.endedAt === 0) {
      entry.endedAt = this.time;
      entry.defeated = true;
    }
    if (boss.kind === 'leviathan') {
      this.bossActive = false;
      this.bosses = [];
      this.mode = 'victory';
      this.emit('victory', this.player.x, this.player.z, this.stats.score);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Cleanup                                                          */
  /* ---------------------------------------------------------------- */

  private cleanup(): void {
    if (this.enemies.some((enemy) => !enemy.alive)) this.enemies = this.enemies.filter((enemy) => enemy.alive);
    if (this.playerBullets.some((bullet) => !bullet.alive)) this.playerBullets = this.playerBullets.filter((bullet) => bullet.alive);
    if (this.enemyBullets.some((bullet) => !bullet.alive)) this.enemyBullets = this.enemyBullets.filter((bullet) => bullet.alive);
    if (this.missiles.some((missile) => !missile.alive)) this.missiles = this.missiles.filter((missile) => missile.alive);
    if (this.drops.some((drop) => !drop.alive)) this.drops = this.drops.filter((drop) => drop.alive);
    if (this.asteroids.some((asteroid) => !asteroid.alive)) this.asteroids = this.asteroids.filter((asteroid) => asteroid.alive);
    if (this.beams.some((beam) => !beam.alive)) this.beams = this.beams.filter((beam) => beam.alive);
    if (this.mines.some((mine) => !mine.alive)) this.mines = this.mines.filter((mine) => mine.alive);
    if (this.wells.some((well) => !well.alive)) this.wells = this.wells.filter((well) => well.alive);
    if (this.gates.some((gate) => !gate.alive)) this.gates = this.gates.filter((gate) => gate.alive);
    if (this.warnings.some((warning) => !warning.alive)) this.warnings = this.warnings.filter((warning) => warning.alive);
    if (this.pulses.some((pulse) => !pulse.alive)) this.pulses = this.pulses.filter((pulse) => pulse.alive);
    for (const missile of this.missiles) if (missile.trail.length > 16) missile.trail.splice(0, missile.trail.length - 16);
  }
}
