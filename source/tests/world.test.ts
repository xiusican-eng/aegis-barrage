import { describe, expect, it } from 'vitest';
import { GameWorld, type InputState } from '../src/sim/world';
import { CONFIG, UPGRADE_ORDER } from '../src/sim/config';

const neutral: InputState = { x: 0, z: 0, precision: false };
const run = (world: GameWorld, seconds: number, input: InputState = neutral): void => {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps && world.mode === 'playing'; i += 1) world.step(input);
  world.drainEvents();
};
const quiet = (world: GameWorld): void => {
  const internals = world as unknown as { timelineCursor: number; ambientTimer: number; eliteTimer: number };
  internals.timelineCursor = 9999;
  internals.ambientTimer = 1e9;
  internals.eliteTimer = 1e9;
};

describe('GameWorld · determinism & contracts', () => {
  it('uses a 60 Hz fixed step', () => {
    expect(CONFIG.fixedStep).toBe(1 / 60);
  });

  it('is deterministic for a fixed seed', () => {
    const a = new GameWorld(1234);
    const b = new GameWorld(1234);
    for (let i = 0; i < 60 * 20; i += 1) { a.step(neutral); b.step(neutral); }
    expect(a.enemies.map((e) => [e.id, e.x, e.z, e.hp])).toEqual(b.enemies.map((e) => [e.id, e.x, e.z, e.hp]));
    expect(a.stats.kills).toBe(b.stats.kills);
    expect(a.stats.score).toBe(b.stats.score);
  });

  it('maps screen controls to shared world axes', () => {
    const world = new GameWorld(7);
    const startX = world.player.x;
    run(world, 0.4, { x: 1, z: 0, precision: false });
    expect(world.player.x).toBeGreaterThan(startX);
    const startZ = world.player.z;
    run(world, 0.4, { x: 0, z: -1, precision: false });
    expect(world.player.z).toBeLessThan(startZ);
  });

  it('never fires from off-screen enemies', () => {
    for (const difficulty of ['easy', 'standard', 'hard'] as const) {
      const world = new GameWorld(99, difficulty);
      for (let i = 0; i < 60 * 90 && (world.mode === 'playing' || world.mode === 'upgrade'); i += 1) {
        if (world.mode === 'upgrade') world.chooseUpgrade(world.offeredUpgrades[0]);
        else world.step(neutral);
      }
      expect(world.stats.offscreenShots, difficulty).toBe(0);
      expect(world.stats.enemyShots, difficulty).toBeGreaterThan(0);
    }
  });

  it('keeps the player inside the projected arena bounds', () => {
    const world = new GameWorld(5);
    world.setViewportAspect(16 / 9);
    (world as unknown as { timelineCursor: number }).timelineCursor = 9999;
    (world as unknown as { ambientTimer: number }).ambientTimer = 1e9;
    (world as unknown as { eliteTimer: number }).eliteTimer = 1e9;
    run(world, 6, { x: -1, z: 0, precision: false });
    const leftX = world.player.x;
    run(world, 6, { x: 1, z: 0, precision: false });
    const rightX = world.player.x;
    run(world, 6, { x: 0, z: -1, precision: false });
    const topZ = world.player.z;
    expect(leftX).toBeLessThan(-28);
    expect(rightX).toBeGreaterThan(28);
    expect(topZ).toBeLessThan(-20);
    expect(world.player.x).toBeGreaterThan(-50);
    expect(world.player.x).toBeLessThan(50);
  });

  it('resets every combat collection and modifier (no cross-run leakage)', () => {
    const world = new GameWorld(1);
    for (let i = 0; i < 60 * 40 && (world.mode === 'playing' || world.mode === 'upgrade'); i += 1) {
      if (world.mode === 'upgrade') world.chooseUpgrade(world.offeredUpgrades[0]);
      else world.step(neutral);
    }
    world.applyUpgrade('armor');
    world.reset(1, 'hard');
    expect(world.time).toBe(0);
    expect(world.enemies).toHaveLength(0);
    expect(world.playerBullets).toHaveLength(0);
    expect(world.enemyBullets).toHaveLength(0);
    expect(world.missiles).toHaveLength(0);
    expect(world.allies).toHaveLength(0);
    expect(world.drops).toHaveLength(0);
    expect(world.bosses).toHaveLength(0);
    expect(world.bossLog).toHaveLength(0);
    expect(world.upgrades.armor).toBe(0);
    expect(world.player.maxHp).toBe(90);
    expect(world.stats.upgrades).toHaveLength(0);
    for (const id of UPGRADE_ORDER) expect(world.upgrades[id]).toBe(0);
  });

  it('cancels elite death bloom when the emitter was destroyed before entering view', () => {
    const world = new GameWorld(515, 'easy');
    quiet(world);
    const elite = world.spawnEnemy('razor', 0, -34, 'elite')!;
    expect(elite.entered).toBe(false);
    const damage = world as unknown as { damageEnemy: (target: typeof elite, amount: number, crit: boolean, x: number, z: number) => void };
    damage.damageEnemy(elite, elite.hp + 1, false, elite.x, elite.z);
    expect(elite.alive).toBe(false);
    expect(world.enemyBullets).toHaveLength(0);
    expect(world.stats.offscreenShots).toBe(0);
  });

  it('does not detonate a mine into bullets after it drifts off screen', () => {
    const world = new GameWorld(516, 'easy');
    quiet(world);
    world.mines.push({ id: 903, x: 0, z: 30, age: 2, alive: true, armed: false });
    world.step(neutral);
    expect(world.enemyBullets).toHaveLength(0);
    expect(world.stats.offscreenShots).toBe(0);
  });

  it('lets Cruise players break the opening Wasp with one starting volley', () => {
    const world = new GameWorld(510, 'easy');
    quiet(world);
    const wasp = world.spawnEnemy('wasp', world.player.x, 3)!;
    wasp.speed = 0;
    wasp.fireTimer = 1e9;
    expect(wasp.maxHp).toBeLessThanOrEqual(CONFIG.player.damage * 2);
    run(world, 0.5);
    expect(wasp.alive).toBe(false);
    expect(world.stats.kills).toBe(1);
  });

  it('slows both hostile movement and projectile velocity on Cruise only', () => {
    const easy = new GameWorld(511, 'easy');
    const standard = new GameWorld(511, 'standard');
    for (const world of [easy, standard]) {
      quiet(world);
      const enemy = world.spawnEnemy('wasp', 0, -20)!;
      enemy.fireTimer = 1e9;
      world.step(neutral);
    }
    expect(easy.enemies[0].speed).toBeLessThan(standard.enemies[0].speed);
    expect(easy.enemies[0].z).toBeLessThan(standard.enemies[0].z);

    const shoot = (world: GameWorld): number => {
      const enemy = world.spawnEnemy('wasp', 0, -10)!;
      enemy.fireTimer = 0;
      world.player.invulnerable = 999;
      world.step(neutral);
      const bullet = world.enemyBullets.at(-1)!;
      return Math.hypot(bullet.vx, bullet.vz);
    };
    expect(shoot(easy)).toBeLessThan(shoot(standard));
  });

  it('charges upgrades only from collected salvage, never from grazing', () => {
    const world = new GameWorld(512, 'easy');
    quiet(world);
    world.player.invulnerable = 0;
    world.enemyBullets.push({
      id: 901, x: world.player.x + 1.1, z: world.player.z, vx: 0, vz: 0,
      radius: 0.28, damage: 4, alive: true, shape: 'diamond', grazed: false, spin: 0, hue: 'aimed',
    });
    run(world, CONFIG.fixedStep);
    expect(world.stats.grazes).toBe(1);
    expect(world.stats.score).toBe(CONFIG.scoring.graze);
    expect(world.stats.materials).toBe(0);
    expect(world.mode).toBe('playing');

    world.drops.push({ id: 902, x: world.player.x, z: world.player.z, age: 0, alive: true, spin: 0, value: 1, magnet: false });
    run(world, CONFIG.fixedStep);
    expect(world.stats.materials).toBe(1);
  });

  it('locks a Lancer in place and anchors its beam from warning through active fire', () => {
    const world = new GameWorld(513, 'standard');
    quiet(world);
    const lancer = world.spawnEnemy('lancer', 4, -10)!;
    lancer.beamTimer = 0;
    world.player.invulnerable = 999;
    world.step(neutral);
    world.drainEvents();
    const beam = world.beams[0];
    expect(beam).toBeDefined();
    expect(beam.sourceEnemy).toBe(lancer.id);
    const locked = { x: lancer.x, z: lancer.z };
    for (let i = 0; i < Math.round((CONFIG.fixedStep + 0.82) * 60); i += 1) {
      world.step(neutral);
      world.drainEvents();
      expect(lancer.x).toBeCloseTo(locked.x, 8);
      expect(lancer.z).toBeCloseTo(locked.z, 8);
      expect(beam.x).toBeCloseTo(lancer.x, 8);
      expect(beam.z).toBeCloseTo(lancer.z + beam.sourceOffsetZ, 8);
    }
    expect(beam.active).toBe(true);
    run(world, 0.3);
    expect(lancer.beamLock).toBe(0);
    expect(lancer.z).toBeGreaterThan(locked.z);
  });

  it('restarts a full hit-flash pulse on every non-lethal enemy hit', () => {
    const world = new GameWorld(514);
    quiet(world);
    const enemy = world.spawnEnemy('crab', 30, -20)!;
    enemy.hp = enemy.maxHp = 1000;
    enemy.fireTimer = 1e9;
    const damage = world as unknown as { damageEnemy: (target: typeof enemy, amount: number, crit: boolean, x: number, z: number) => void };
    damage.damageEnemy(enemy, 1, false, enemy.x, enemy.z);
    expect(enemy.hitFlash).toBe(1);
    run(world, 0.08);
    expect(enemy.hitFlash).toBeGreaterThan(0);
    expect(enemy.hitFlash).toBeLessThan(1);
    damage.damageEnemy(enemy, 1, false, enemy.x, enemy.z);
    expect(enemy.hitFlash).toBe(1);
  });

  it('gravity wells really pull an idle pilot (PRD §3.6: 4 m/s² inside 8 m)', () => {
    const world = new GameWorld(31);
    world.setViewportAspect(16 / 9);
    const internals = world as unknown as { timelineCursor: number; ambientTimer: number; eliteTimer: number };
    internals.timelineCursor = 9999;
    internals.ambientTimer = 1e9;
    internals.eliteTimer = 1e9;
    world.time = 0.01;
    world.player.x = 0;
    world.player.z = 0;
    world.wells.push({ id: 9001, x: 0, z: -4, age: 0, life: 20, alive: true });
    const startZ = world.player.z;
    run(world, 1, { x: 0, z: 0, precision: false });
    // One second of an unopposed well 4 m away must move the hull at least 2 m.
    expect(Math.abs(world.player.z - startZ)).toBeGreaterThanOrEqual(2);
    // Gravity alone must never fling the pilot past the intended pull.
    expect(Math.abs(world.player.z - startZ)).toBeLessThan(8);
  });

  it('spawns Hornet / Raptor heavy derivatives after 14:00 (PRD §3.2)', () => {
    const world = new GameWorld(44, 'standard');
    world.setViewportAspect(16 / 9);
    // Jump straight to 14:05 through the production seek path (skips past script beats
    // and applies the heavy flag), then let the ambient director work.
    (world as unknown as { eliteTimer: number }).eliteTimer = 1e9;
    world.seekTo(845);
    expect(world.heavyActive).toBe(true);
    const labels = new Set<string>();
    for (let i = 0; i < 60 * 120; i += 1) {
      world.player.hp = world.player.maxHp;
      world.player.invulnerable = 999;
      world.step({ x: 0, z: 0, precision: false });
      world.drainEvents();
      if (world.mode === 'upgrade') world.chooseUpgrade(world.offeredUpgrades[0]);
      for (const enemy of world.enemies) if (enemy.variant === 'heavy') labels.add(enemy.label);
      if (world.time > 1200) break;
    }
    expect([...labels].some((label) => label.includes('Hornet'))).toBe(true);
    expect([...labels].some((label) => label.includes('Raptor'))).toBe(true);
  });

  it('drives every scripted beat of the 21 minute timeline without crashing', () => {
    const world = new GameWorld(2024, 'easy');
    world.setViewportAspect(16 / 9);
    const seen = new Set<string>();
    // Walk the full timeline with an invulnerable test pilot so every beat executes.
    for (let i = 0; i < 60 * 60 * 22 && world.mode === 'playing'; i += 1) {
      world.player.hp = world.player.maxHp;
      world.player.invulnerable = 999;
      world.step({ x: 0, z: 0, precision: false });
      for (const event of world.drainEvents()) seen.add(event.type);
      if ((world.mode as string) === 'upgrade') world.chooseUpgrade(world.offeredUpgrades[0]);
    }
    expect(['playing', 'victory', 'gameover']).toContain(world.mode);
    expect(world.bossLog.length).toBeGreaterThanOrEqual(3);
    expect(seen.has('warning')).toBe(true);
    expect(seen.has('bossSpawn')).toBe(true);
    for (const value of [world.stats.damageDealt, world.stats.damageTaken, world.player.hp, world.player.x, world.player.z]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });
});
