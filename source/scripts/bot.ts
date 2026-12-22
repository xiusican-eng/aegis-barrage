import type { GameWorld, InputState, UpgradeId } from '../src/sim/world';
import { UPGRADE_ORDER } from '../src/sim/config';
import { arenaBounds } from '../src/sim/view';

/** Deterministic little PRNG for the bot (the sim itself never uses Math.random). */
export class BotRandom {
  private state: number;
  constructor(seed: number) { this.state = (seed | 0) || 0x9e3779b9; }
  next(): number {
    let x = this.state;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.state = x | 0;
    return (x >>> 0) / 4294967296;
  }
  range(min: number, max: number): number { return min + (max - min) * this.next(); }
  pick<T>(list: T[]): T { return list[Math.floor(this.next() * list.length)]; }
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Preferred build orders the active bot cycles through so every card gets exercised. */
export type BuildStyle = 'storm' | 'bulwark' | 'missile' | 'balanced';

/**
 * Build orders. Rationale: pure defence cannot out-DPS the boss clock, so "bulwark"
 * still opens with a small offensive core before layering survival cards. The order
 * only decides which card wins when several are on offer — the game itself never
 * inspects these.
 */
const BUILD_PRIORITY: Record<BuildStyle, UpgradeId[]> = {
  storm: ['rapidfire', 'branch', 'crit', 'highEnergy', 'pierce', 'vector', 'magnet', 'repair', 'armor', 'pulse', 'wingman', 'missiles', 'reclaim'],
  bulwark: ['wingman', 'rapidfire', 'armor', 'pulse', 'branch', 'highEnergy', 'repair', 'magnet', 'vector', 'crit', 'missiles', 'pierce', 'reclaim'],
  missile: ['missiles', 'highEnergy', 'wingman', 'rapidfire', 'vector', 'branch', 'magnet', 'crit', 'armor', 'repair', 'pulse', 'pierce', 'reclaim'],
  balanced: ['rapidfire', 'branch', 'crit', 'highEnergy', 'missiles', 'wingman', 'armor', 'repair', 'vector', 'magnet', 'pulse', 'pierce', 'reclaim'],
};

/**
 * A competent-but-not-perfect active player: samples candidate moves, scores them by
 * projected bullet danger, enemy contact, pickups and distance to the vertical centre,
 * then picks the best. It also prioritises upgrades by a build order.
 */
export class ActiveBot {
  private readonly random: BotRandom;
  readonly style: BuildStyle;
  private wobbleX = 0;
  private wobbleZ = 0;
  private wobbleTimer = 0;

  constructor(seed: number, style: BuildStyle = 'balanced') {
    this.random = new BotRandom(seed * 7919 + 13);
    this.style = style;
  }

  chooseUpgrade(world: GameWorld): void {
    const offered = world.offeredUpgrades;
    if (offered.length === 0) return;
    const priority = BUILD_PRIORITY[this.style];
    let best = offered[0];
    let bestRank = Infinity;
    for (const id of offered) {
      const rank = priority.indexOf(id);
      if (rank < bestRank) { bestRank = rank; best = id; }
    }
    // Nano repair whenever genuinely hurt, regardless of build priority.
    if (offered.includes('repair') && world.player.hp < world.player.maxHp * 0.62) best = 'repair';
    world.chooseUpgrade(best);
  }

  input(world: GameWorld): InputState {
    this.wobbleTimer -= 1 / 60;
    if (this.wobbleTimer <= 0) {
      this.wobbleTimer = this.random.range(0.6, 1.6);
      this.wobbleX = this.random.range(-0.55, 0.55);
      this.wobbleZ = this.random.range(-0.4, 0.4);
    }
    const bounds = arenaBounds(1.6);
    const px = world.player.x;
    const pz = world.player.z;
    const directions: { x: number; z: number }[] = [{ x: 0, z: 0 }];
    for (const dx of [-1, -0.5, 0, 0.5, 1]) {
      for (const dz of [-1, -0.5, 0, 0.5, 1]) {
        if (dx === 0 && dz === 0) continue;
        directions.push({ x: dx, z: dz });
      }
    }
    let bestScore = Infinity;
    let best = { x: 0, z: 0 };
    for (const dir of directions) {
      const length = Math.hypot(dir.x, dir.z) || 1;
      const nx = px + (dir.x / length) * 3.2;
      const nz = pz + (dir.z / length) * 3.2;
      const limit = bounds.xAt(clamp(nz, bounds.zMin, bounds.zMax)) - 0.4;
      const score = this.scorePosition(world, clamp(nx, -limit, limit), clamp(nz, bounds.zMin + 0.3, bounds.zMax - 0.3));
      if (score < bestScore) { bestScore = score; best = dir; }
    }
    return { x: best.x, z: best.z, precision: false };
  }

  private scorePosition(world: GameWorld, x: number, z: number): number {
    let danger = 0;
    for (const bullet of world.enemyBullets) {
      if (!bullet.alive) continue;
      // Sample the bullet's trajectory at several horizons so the bot starts moving early.
      for (const horizon of [0, 0.18, 0.36, 0.58, 0.85]) {
        const futureX = bullet.x + bullet.vx * horizon;
        const futureZ = bullet.z + bullet.vz * horizon;
        const distance = Math.hypot(x - futureX, z - futureZ);
        const radius = 2.6;
        if (distance < radius) {
          const weight = 2.6 - horizon * 1.6;
          danger += ((radius - distance) ** 2) * weight;
        }
      }
    }
    for (const enemy of world.enemies) {
      if (!enemy.alive || enemy.z < -30) continue;
      const distance = Math.hypot(x - enemy.x, z - enemy.z);
      if (distance < 4.5) danger += (4.5 - distance) ** 3 * 1.4;
    }
    for (const asteroid of world.asteroids) {
      if (!asteroid.alive) continue;
      const distance = Math.hypot(x - asteroid.x, z - asteroid.z);
      if (distance < 4.8) danger += (4.8 - distance) ** 3 * 2.2;
    }
    for (const mine of world.mines) {
      if (!mine.alive) continue;
      const distance = Math.hypot(x - mine.x, z - mine.z);
      if (distance < 5.5) danger += (5.5 - distance) ** 2 * 1.6;
    }
    for (const beam of world.beams) {
      if (!beam.alive) continue;
      const dx = Math.sin(beam.angle);
      const dz = Math.cos(beam.angle);
      const t = clamp((x - beam.x) * dx + (z - beam.z) * dz, 0, beam.length);
      const cx = beam.x + dx * t;
      const cz = beam.z + dz * t;
      const distance = Math.hypot(x - cx, z - cz);
      const untilFire = beam.warning - beam.age;
      const weight = beam.active ? 4 : untilFire < 0.5 ? 3 : 1;
      if (distance < beam.width * 0.5 + 3.5) danger += (beam.width * 0.5 + 3.5 - distance) * weight;
    }
    for (const boss of world.bosses) {
      if (!boss.alive) continue;
      const distance = Math.hypot(x - boss.x, z - boss.z);
      const safe = boss.kind === 'leviathan' ? 9 : 6;
      if (distance < safe) danger += (safe - distance) ** 3 * 1.4;
    }
    for (const well of world.wells) {
      if (!well.alive) continue;
      const distance = Math.hypot(x - well.x, z - well.z);
      if (distance < 9) danger += (9 - distance) * 0.12;
    }

    let reward = 0;
    for (const drop of world.drops) {
      if (!drop.alive) continue;
      const distance = Math.hypot(x - drop.x, z - drop.z);
      if (distance < 11) reward += 6.0 / (1 + distance * 0.5);
    }
    // Line the guns up with the most valuable target in front of the player.
    reward += this.targetReward(world, x, z);

    const homeZ = 11;
    const comfort = ((x - this.wobbleX * 12) ** 2) * 0.0035 + ((z - homeZ - this.wobbleZ * 4) ** 2) * 0.0022;
    return danger - reward + comfort;
  }

  private targetReward(world: GameWorld, x: number, z: number): number {
    let best = 0;
    for (const enemy of world.enemies) {
      if (!enemy.alive || enemy.z > z - 1.5 || enemy.z < -32) continue;
      const lateral = Math.abs(enemy.x - x);
      if (lateral > 5.5) continue;
      // Wide/time-to-kill weighting so tanky high-value targets earn attention.
      const value = Math.min(3, 1.2 + (enemy.maxHp / Math.max(60, world.estimatedDps)));
      const alignment = 1 - lateral / 5.5;
      const score = value * alignment * 1.5;
      if (score > best) best = score;
    }
    for (const boss of world.bosses) {
      if (!boss.alive) continue;
      const lateral = Math.abs(boss.x - x);
      if (lateral < 6) best += (1 - lateral / 6) * 0.6;
    }
    return best;
  }
}

/** A completely idle player: validates the anti-idle gate. */
export function idleInput(): InputState {
  return { x: 0, z: 0, precision: false };
}

export const ALL_BUILDS: BuildStyle[] = ['storm', 'bulwark', 'missile', 'balanced'];

export { UPGRADE_ORDER };
