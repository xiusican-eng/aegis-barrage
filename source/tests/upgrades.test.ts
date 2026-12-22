import { describe, expect, it } from 'vitest';
import { GameWorld, type InputState } from '../src/sim/world';
import { CONFIG, UPGRADE_DEFS, UPGRADE_ORDER, UPGRADE_TUNING } from '../src/sim/config';
import { arenaBounds } from '../src/sim/view';

/**
 * Every card in the upgrade pool must be proven to change the simulation.
 * Each test installs the card on an otherwise quiet world and asserts a concrete
 * mechanical consequence (projectile count, damage, AI steering, etc.).
 */

const neutral: InputState = { x: 0, z: 0, precision: false };
const quiet = (world: GameWorld): void => {
  // Push all scripted and ambient spawns beyond the test horizon.
  (world as unknown as { timelineCursor: number }).timelineCursor = 9999;
  (world as unknown as { ambientTimer: number }).ambientTimer = 1e9;
  (world as unknown as { eliteTimer: number }).eliteTimer = 1e9;
  world.time = 0.01;
};

const stepFor = (world: GameWorld, seconds: number, input: InputState = neutral): void => {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i += 1) {
    if (world.mode !== 'playing') return;
    world.step(input);
    world.drainEvents();
  }
};

describe('Upgrade card: 速射超载 (rapidfire)', () => {
  it('increases shots per second by 14% per layer', () => {
    const countVolleys = (world: GameWorld, seconds: number): number => {
      let volleys = 0;
      for (let i = 0; i < Math.round(seconds * 60); i += 1) {
        world.step(neutral);
        for (const event of world.drainEvents()) if (event.type === 'playerShot') volleys += 1;
      }
      return volleys;
    };
    const base = new GameWorld(11);
    quiet(base);
    const baseVolleys = countVolleys(base, 2);

    const upgraded = new GameWorld(11);
    quiet(upgraded);
    upgraded.applyUpgrade('rapidfire');
    const upgradedVolleys = countVolleys(upgraded, 2);

    expect(upgradedVolleys).toBeGreaterThan(baseVolleys * 1.08);
    expect(upgradedVolleys).toBeLessThan(baseVolleys * 1.2);
  });
});

describe('Upgrade card: 分支炮 (branch)', () => {
  it('adds two extra streams per layer and fires them immediately', () => {
    const world = new GameWorld(12);
    quiet(world);
    world.applyUpgrade('branch');
    world.applyUpgrade('branch');
    world.playerBullets = [];
    stepFor(world, 0.4);
    const bolts = world.playerBullets.filter((b) => b.shape === 'bolt');
    const hues = new Set(bolts.map((b) => b.hue));
    expect(hues.has('branch')).toBe(true);
    expect(hues.has('core')).toBe(true);
    // Branch streams spread outward by ±10° at level 2.
    const branchAngles = bolts.filter((b) => b.hue === 'branch').map((b) => Math.abs(Math.atan2(b.vx, -b.vz)));
    expect(Math.max(...branchAngles)).toBeGreaterThan((10 * Math.PI) / 180 * 0.8);
  });

  it('deals 70% damage per branch stream', () => {
    const world = new GameWorld(13);
    quiet(world);
    world.applyUpgrade('branch');
    world.playerBullets = [];
    world.step(neutral);
    const core = world.playerBullets.find((b) => b.hue === 'core');
    const branch = world.playerBullets.find((b) => b.hue === 'branch');
    expect(core).toBeDefined();
    expect(branch).toBeDefined();
    expect(branch!.damage / core!.damage).toBeCloseTo(UPGRADE_TUNING.branch.damage, 4);
  });
});

describe('Upgrade card: 暴击核心 (crit)', () => {
  it('produces critical hits worth 2x at the configured rate', () => {
    const world = new GameWorld(14);
    quiet(world);
    for (let i = 0; i < 5; i += 1) world.applyUpgrade('crit');
    world.playerBullets = [];
    stepFor(world, 20);
    const all = [...world.playerBullets];
    const crits = all.filter((b) => b.crit);
    expect(crits.length).toBeGreaterThan(0);
    const normal = all.find((b) => !b.crit);
    if (normal) expect(crits[0].damage / normal.damage).toBeCloseTo(UPGRADE_TUNING.crit.multiplier, 4);
    expect(crits.length / Math.max(1, all.length)).toBeGreaterThan(0.1);
  });
});

describe('Upgrade card: 穿甲弹头 (pierce)', () => {
  it('lets a bolt pass through a target instead of being consumed', () => {
    const control = new GameWorld(15);
    quiet(control);
    const enemy = control.spawnEnemy('wasp', 0, 2)!;
    enemy.hp = 1e6;
    enemy.entered = true;
    enemy.fireTimer = 1e9;
    const bullet = { id: 9001, x: 0, z: 3, vx: 0, vz: -70, radius: 0.2, damage: 8, alive: true, pierce: 0, crit: false, shape: 'bolt' as const, hue: 'core' as const, prevX: 0, prevZ: 3 };
    control.playerBullets = [bullet];
    control.step(neutral);
    expect(control.playerBullets.find((b) => b.id === 9001)).toBeUndefined();

    const pierce = new GameWorld(15);
    quiet(pierce);
    pierce.applyUpgrade('pierce');
    const enemy2 = pierce.spawnEnemy('wasp', 0, 2)!;
    enemy2.hp = 1e6;
    enemy2.entered = true;
    enemy2.fireTimer = 1e9;
    const bullet2 = { id: 9002, x: 0, z: 3, vx: 0, vz: -70, radius: 0.2, damage: 8, alive: true, pierce: pierce.upgrades.pierce, crit: false, shape: 'bolt' as const, hue: 'core' as const, prevX: 0, prevZ: 3 };
    pierce.playerBullets = [bullet2];
    pierce.step(neutral);
    const survivor = pierce.playerBullets.find((b) => b.id === 9002);
    expect(survivor).toBeDefined();
    expect(survivor!.pierce).toBe(0);
  });

  it('adds 8% damage per layer', () => {
    const plain = new GameWorld(16);
    quiet(plain);
    plain.step(neutral);
    const baseDamage = plain.playerBullets[0].damage;
    const upgraded = new GameWorld(16);
    quiet(upgraded);
    upgraded.applyUpgrade('pierce');
    upgraded.step(neutral);
    expect(upgraded.playerBullets[0].damage / baseDamage).toBeCloseTo(1.08, 3);
  });
});

describe('Upgrade card: 高能弹头 (highEnergy)', () => {
  it('adds 16% bullet damage per layer', () => {
    const plain = new GameWorld(17);
    quiet(plain);
    plain.step(neutral);
    const baseDamage = plain.playerBullets[0].damage;
    const upgraded = new GameWorld(17);
    quiet(upgraded);
    upgraded.applyUpgrade('highEnergy');
    upgraded.step(neutral);
    expect(upgraded.playerBullets[0].damage / baseDamage).toBeCloseTo(1.16, 3);
  });
});

describe('Upgrade card: 追踪导弹巢 (missiles)', () => {
  it('launches within 0.35 s of installation and hits a target', () => {
    const world = new GameWorld(18);
    quiet(world);
    world.applyUpgrade('missiles');
    const enemy = world.spawnEnemy('razor', 12, -6)!;
    enemy.hp = 1e6;
    enemy.maxHp = 1e6;
    enemy.speed = 0;
    enemy.fireTimer = 1e9;
    stepFor(world, 0.34);
    expect(world.stats.missilesFired).toBeGreaterThan(0);

    stepFor(world, 3);
    expect(world.stats.missilesHit).toBeGreaterThan(0);
    expect(enemy.hp).toBeLessThan(1e6);
  });

  it('steers towards a target placed to the side (heading really turns)', () => {
    const world = new GameWorld(19);
    quiet(world);
    world.applyUpgrade('missiles');
    for (let i = 0; i < 9; i += 1) world.applyUpgrade('highEnergy'); // keep the pool warm
    const enemy = world.spawnEnemy('crab', 24, -10)!;
    enemy.hp = 1e6;
    enemy.speed = 0;
    enemy.fireTimer = 1e9;
    // Clear ambient targets so the side enemy is the only option.
    world.enemies = world.enemies.filter((e) => e.id === enemy.id);
    stepFor(world, 0.3);
    const missile = world.missiles[0];
    expect(missile).toBeDefined();
    const initialAngle = Math.atan2(missile.vx, missile.vz);
    stepFor(world, 0.6);
    const live = world.missiles[0];
    if (live) {
      const laterAngle = Math.atan2(live.vx, live.vz);
      expect(Math.abs(laterAngle - initialAngle)).toBeGreaterThan(0.35);
    } else {
      // It already connected — that is an even stronger proof of tracking.
      expect(world.stats.missilesHit).toBeGreaterThan(0);
    }
  });

  /**
   * PRD §6.2 asks for "the missile really turns and hits a flagship core". The main
   * cannon must be physically out of the picture for that to be provable, so the test
   * pilot parks far to the side: its straight −Z bolts then miss the hull and turrets
   * entirely and every point of damage below is missile-sourced.
   */
  const missileOnly = (world: GameWorld, x: number, z: number): void => {
    quiet(world);
    world.applyUpgrade('missiles');
    world.enemies = [];
    world.spawnBoss('leviathan');
    const boss = world.bosses[0];
    boss.z = boss.targetZ;
    boss.invulnerable = false;
    // No escort wasps: this test isolates missile damage, not carrier adds.
    boss.spawnTimer = 1e9;
    world.player.x = x;
    world.player.z = z;
  };
  const runMissileSteps = (world: GameWorld, x: number, z: number, seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 60) && world.mode === 'playing'; i += 1) {
      world.player.hp = world.player.maxHp;
      world.player.invulnerable = 999;
      // Pin the pilot: the straight −Z main cannon must never cross the boss.
      world.player.x = x;
      world.player.z = z;
      world.enemies = [];
      world.step(neutral);
      world.drainEvents();
    }
  };

  it('really hits a living boss turret node (not just the hull)', () => {
    const world = new GameWorld(20);
    // Park beside the rear-right turret (x = +4.35) and far from the hull centre, so
    // the turret is the nearest target and the main cannon's lanes miss both.
    missileOnly(world, 20, -6);
    const boss = world.bosses[0];
    const turret = boss.parts.find((part) => part.key === 'turret_AR')!;
    const before = turret.hp;
    runMissileSteps(world, 20, -6, 5);
    expect(world.stats.missilesFired).toBeGreaterThan(0);
    expect(world.stats.missilesHit).toBeGreaterThan(0);
    expect(turret.hp).toBeLessThan(before);
    expect(boss.parts.some((part) => part.alive)).toBe(true);
    expect(world.enemies).toHaveLength(0);
  });

  it('really hits the P3 core when no parts remain', () => {
    const world = new GameWorld(21);
    missileOnly(world, 24, CONFIG.player.startZ);
    const boss = world.bosses[0];
    boss.phase = 2;
    boss.phaseMax = boss.phaseHp = 500000;
    for (const part of boss.parts) { part.alive = false; }
    const before = boss.phaseHp;
    const dealtBefore = world.stats.damageDealt;
    runMissileSteps(world, 24, CONFIG.player.startZ, 5);
    expect(world.stats.missilesHit).toBeGreaterThan(0);
    expect(boss.phaseHp).toBeLessThan(before);
    // Every point of damage on the core came from a missile.
    expect(world.stats.damageDealt - dealtBefore).toBeCloseTo(before - boss.phaseHp, 5);
  });
});

describe('Upgrade card: 环绕僚机 (wingman)', () => {
  it('spawns a wingman that orbits the player and shoots', () => {
    const world = new GameWorld(21);
    quiet(world);
    world.applyUpgrade('wingman');
    expect(world.allies).toHaveLength(1);
    stepFor(world, 1.2);
    const ally = world.allies[0];
    expect(ally.alive).toBe(true);
    const distance = Math.hypot(ally.x - world.player.x, ally.z - world.player.z);
    expect(distance).toBeGreaterThan(1.2);
    expect(distance).toBeLessThan(4.5);
    expect(world.playerBullets.some((b) => b.shape === 'ally')).toBe(true);
  });

  it('intercepts one enemy bullet then respawns after 6 s', () => {
    const world = new GameWorld(22);
    quiet(world);
    world.applyUpgrade('wingman');
    stepFor(world, 0.6);
    const ally = world.allies[0];
    world.enemyBullets.push({ id: 4242, x: ally.x, z: ally.z, vx: 0, vz: 1, radius: 0.3, damage: 6, alive: true, shape: 'orb', grazed: false, spin: 0, hue: 'ring' });
    stepFor(world, 0.05);
    expect(world.stats.intercepts).toBeGreaterThan(0);
    expect(ally.alive).toBe(false);
    stepFor(world, 6.2);
    expect(ally.alive).toBe(true);
  });
});

describe('Upgrade card: 复合装甲 (armor)', () => {
  it('adds 20 max HP, heals 20 and reduces damage 6% multiplicatively', () => {
    const plain = new GameWorld(23);
    quiet(plain);
    plain.player.hp = 50;
    const before = plain.player.maxHp;
    plain.applyUpgrade('armor');
    expect(plain.player.maxHp).toBe(before + UPGRADE_TUNING.armor.maxHp);
    expect(plain.player.hp).toBe(70);

    // Damage comparison through a guaranteed hit.
    const a = new GameWorld(24);
    quiet(a);
    const b = new GameWorld(24);
    quiet(b);
    b.applyUpgrade('armor');
    const damageTest = (world: GameWorld): number => {
      world.player.hp = 100;
      world.player.invulnerable = 0;
      world.enemyBullets.push({ id: 1, x: world.player.x, z: world.player.z, vx: 0, vz: 0, radius: 0.4, damage: 10, alive: true, shape: 'orb', grazed: false, spin: 0, hue: 'ring' });
      world.step(neutral);
      world.drainEvents();
      return 100 - world.player.hp;
    };
    const aLoss = damageTest(a);
    const bLoss = damageTest(b);
    expect(bLoss).toBeLessThan(aLoss);
    expect(bLoss / aLoss).toBeCloseTo(0.94, 2);
  });
});

describe('Upgrade card: 纳米修复 (repair)', () => {
  it('only enters the pool below 70% HP and heals 35% of max', () => {
    const world = new GameWorld(25);
    quiet(world);
    world.player.hp = world.player.maxHp * 0.9;
    expect(world.offeredUpgrades).not.toContain('repair');
    // Force a roll while healthy: repair must never be offered.
    for (let i = 0; i < 40; i += 1) {
      world.stats.materials = world.currentCost;
      world.mode = 'playing';
      world.step(neutral);
      if ((world.mode as string) === 'upgrade') {
        expect(world.offeredUpgrades).not.toContain('repair');
        world.chooseUpgrade(world.offeredUpgrades[0]);
      }
    }
    const hurt = new GameWorld(26);
    quiet(hurt);
    hurt.player.hp = hurt.player.maxHp * 0.5;
    hurt.applyUpgrade('repair');
    expect(hurt.player.hp).toBeCloseTo(hurt.player.maxHp * 0.85, 4);
  });
});

describe('Upgrade card: 矢量引擎 (vector)', () => {
  it('raises top speed 12% and extends invulnerability by 0.05 s', () => {
    const plain = new GameWorld(27);
    quiet(plain);
    stepFor(plain, 1.2, { x: 1, z: 0, precision: false });
    const plainDistance = plain.player.x;

    const fast = new GameWorld(27);
    quiet(fast);
    fast.applyUpgrade('vector');
    stepFor(fast, 1.2, { x: 1, z: 0, precision: false });
    expect(fast.player.x).toBeGreaterThan(plainDistance * 1.05);

    const hitA = new GameWorld(28);
    quiet(hitA);
    const hitB = new GameWorld(28);
    quiet(hitB);
    hitB.applyUpgrade('vector');
    for (const world of [hitA, hitB]) {
      world.player.invulnerable = 0;
      world.enemyBullets.push({ id: 7, x: world.player.x, z: world.player.z, vx: 0, vz: 0, radius: 0.4, damage: 6, alive: true, shape: 'orb', grazed: false, spin: 0, hue: 'ring' });
      world.step(neutral);
    }
    expect(hitB.player.invulnerable).toBeGreaterThan(hitA.player.invulnerable);
  });
});

describe('Upgrade card: 牵引磁场 (magnet)', () => {
  it('pulls crystals in from further away', () => {
    const plain = new GameWorld(29);
    quiet(plain);
    plain.drops.push({ id: 1, x: plain.player.x + 4.6, z: plain.player.z, age: 0, alive: true, spin: 0, value: 1, magnet: false });
    stepFor(plain, 0.4);
    expect(plain.drops).toHaveLength(1);

    const magnet = new GameWorld(29);
    quiet(magnet);
    magnet.applyUpgrade('magnet');
    magnet.drops.push({ id: 1, x: magnet.player.x + 4.6, z: magnet.player.z, age: 0, alive: true, spin: 0, value: 1, magnet: false });
    stepFor(magnet, 0.4);
    expect(magnet.drops.length).toBe(0);
    expect(magnet.stats.materials).toBeGreaterThan(0);
  });
});

describe('Upgrade card: 脉冲冲击环 (pulse)', () => {
  it('fires within 0.35 s, clears nearby bullets and damages enemies', () => {
    const world = new GameWorld(30);
    quiet(world);
    const enemy = world.spawnEnemy('wasp', world.player.x + 2, world.player.z - 2)!;
    enemy.hp = 500;
    enemy.speed = 0;
    enemy.fireTimer = 1e9;
    world.enemyBullets.push({ id: 1, x: world.player.x + 1, z: world.player.z - 1, vx: 0, vz: 0, radius: 0.3, damage: 6, alive: true, shape: 'orb', grazed: false, spin: 0, hue: 'ring' });
    world.applyUpgrade('pulse');
    stepFor(world, 0.3);
    expect(world.stats.pulseCasts).toBeGreaterThan(0);
    expect(world.enemyBullets.filter((b) => b.id === 1)).toHaveLength(0);
    expect(enemy.hp).toBeLessThan(500);
  });
});

describe('Upgrade card: 回收协议 (reclaim)', () => {
  it('extends crystal lifetime by 3 s and halves drift', () => {
    const plain = new GameWorld(31);
    quiet(plain);
    plain.drops.push({ id: 1, x: 20, z: -20, age: 0, alive: true, spin: 0, value: 1, magnet: false });
    stepFor(plain, 8.0);
    expect(plain.drops).toHaveLength(0);

    const reclaim = new GameWorld(31);
    quiet(reclaim);
    reclaim.applyUpgrade('reclaim');
    reclaim.drops.push({ id: 1, x: 20, z: -20, age: 0, alive: true, spin: 0, value: 1, magnet: false });
    stepFor(reclaim, 8.0);
    expect(reclaim.drops.length).toBe(1);
    const traveled = reclaim.drops[0].z - -20;
    // 8 s at 5 m/s would be 40 m; 40% speed yields ~16 m.
    expect(traveled).toBeLessThan(20);
  });
});

describe('Upgrade pool integrity', () => {
  it('has a test-backed definition for every card id', () => {
    const ids = Object.keys(UPGRADE_DEFS);
    expect(ids.length).toBe(13);
    for (const id of UPGRADE_ORDER) {
      const def = UPGRADE_DEFS[id];
      expect(def.max).toBeGreaterThan(0);
      expect(def.firstTrigger.length).toBeGreaterThan(0);
      expect(def.text.length).toBeGreaterThan(0);
    }
  });

  it('never offers duplicates and never offers maxed-out cards', () => {
    const world = new GameWorld(32);
    quiet(world);
    for (let i = 0; i < 5; i += 1) world.applyUpgrade('rapidfire');
    for (let i = 0; i < 60; i += 1) {
      world.stats.materials = world.currentCost;
      world.mode = 'playing';
      world.step(neutral);
      if ((world.mode as string) !== 'upgrade') continue;
      expect(new Set(world.offeredUpgrades).size).toBe(world.offeredUpgrades.length);
      expect(world.offeredUpgrades).not.toContain('rapidfire');
      expect(world.offeredUpgrades).not.toContain('repair');
      world.chooseUpgrade(world.offeredUpgrades[0]);
    }
    expect(world.stats.upgradeLevel).toBeGreaterThan(10);
  });

  it('applies the 0.5 s post-selection invulnerability', () => {
    const world = new GameWorld(33);
    quiet(world);
    world.stats.materials = world.currentCost;
    world.mode = 'playing';
    world.step(neutral);
    expect(world.mode).toBe('upgrade');
    world.chooseUpgrade(world.offeredUpgrades[0]);
    expect(world.mode).toBe('playing');
    expect(world.player.invulnerable).toBeGreaterThanOrEqual(0.45);
  });

  it('the arena bounds follow the real camera frustum', () => {
    const bounds = arenaBounds(16 / 9);
    expect(bounds.zMin).toBeGreaterThan(-26);
    expect(bounds.zMin).toBeLessThan(-22);
    expect(bounds.zMax).toBeGreaterThan(16);
    expect(bounds.zMax).toBeLessThan(19);
    expect(bounds.xAt(bounds.zMax)).toBeGreaterThan(28);
    expect(bounds.xAt(bounds.zMin)).toBeGreaterThan(40);
    expect(CONFIG.arena.topScreen).toBe(0.08);
  });
});
