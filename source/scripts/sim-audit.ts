/**
 * Headless balance audit. Runs the pure sim in Node across all difficulties,
 * idle + active strategies, and multiple build styles.
 *
 *   npx vite-node scripts/sim-audit.ts -- --games 20 --minutes 24
 */
import { GameWorld } from '../src/sim/world';
import { CONFIG, DIFFICULTY, UPGRADE_ORDER, type Difficulty } from '../src/sim/config';
import { ActiveBot, idleInput, type BuildStyle } from './bot';

interface GameResult {
  difficulty: Difficulty;
  strategy: 'idle' | 'active';
  build: BuildStyle | '-';
  seed: number;
  seconds: number;
  victory: boolean;
  kills: number;
  grazes: number;
  upgrades: number;
  dps: number;
  maxHp: number;
  hp: number;
  materials: number;
  damageDealt: number;
  damageTaken: number;
  attackFireRatio: number;
  missilesFired: number;
  missilesHit: number;
  intercepts: number;
  pulses: number;
  enemyShots: number;
  offscreenShots: number;
  heavySpawned: number;
  peakEnemies: number;
  peakBullets: number;
  bossLog: { kind: string; spawnedAt: number; endedAt: number; defeated: boolean }[];
  wallEvents: number;
  cardLevels: Record<string, number>;
  bossDurations: { kind: string; seconds: number; defeated: boolean }[];
}

const args = process.argv.slice(2);
const getArg = (name: string, fallback: number): number => {
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && args[index + 1]) return Number(args[index + 1]);
  return fallback;
};
const games = getArg('games', 20);
const minutes = getArg('minutes', 24);
const maxSeconds = minutes * 60;
const difficulties: Difficulty[] = ['easy', 'standard', 'hard'];
const builds: BuildStyle[] = ['storm', 'bulwark', 'missile', 'balanced'];

function runGame(difficulty: Difficulty, strategy: 'idle' | 'active', build: BuildStyle, seed: number): GameResult {
  const world = new GameWorld(seed, difficulty);
  world.setViewportAspect(16 / 9);
  const bot = strategy === 'active' ? new ActiveBot(seed, build) : undefined;
  let steps = 0;
  const limit = Math.ceil(maxSeconds * 60);
  while ((world.mode === 'playing' || world.mode === 'upgrade') && steps < limit) {
    if (world.mode === 'upgrade') {
      if (bot) bot.chooseUpgrade(world);
      else world.chooseUpgrade(world.offeredUpgrades[0]);
      continue;
    }
    world.step(bot ? bot.input(world) : idleInput());
    world.drainEvents();
    steps += 1;
    while (world.mode === 'upgrade' && steps < limit) {
      if (bot) bot.chooseUpgrade(world);
      else world.chooseUpgrade(world.offeredUpgrades[0]);
    }
  }
  // Guarantee the loop terminates even if a modal got stuck.
  if (world.mode === 'upgrade') {
    if (bot) bot.chooseUpgrade(world);
    else world.chooseUpgrade(world.offeredUpgrades[0]);
  }
  const cardLevels: Record<string, number> = {};
  for (const id of UPGRADE_ORDER) cardLevels[id] = world.upgrades[id];
  return {
    difficulty,
    strategy,
    build: strategy === 'active' ? build : '-',
    seed,
    seconds: world.time,
    victory: world.mode === 'victory',
    kills: world.stats.kills,
    grazes: world.stats.grazes,
    upgrades: world.stats.upgradeLevel,
    dps: Math.round(world.estimatedDps),
    maxHp: world.player.maxHp,
    hp: world.player.hp,
    materials: world.stats.materials,
    damageDealt: Math.round(world.stats.damageDealt),
    damageTaken: Math.round(world.stats.damageTaken),
    attackFireRatio: Number(world.attackFireRatio.toFixed(3)),
    missilesFired: world.stats.missilesFired,
    missilesHit: world.stats.missilesHit,
    intercepts: world.stats.intercepts,
    pulses: world.stats.pulseCasts,
    enemyShots: world.stats.enemyShots,
    offscreenShots: world.stats.offscreenShots,
    heavySpawned: world.stats.heavySpawned,
    peakEnemies: world.stats.peakEnemies,
    peakBullets: world.stats.peakBullets,
    bossLog: world.bossLog.map((entry) => ({ ...entry })),
    wallEvents: world.stats.wallEvents,
    cardLevels,
    bossDurations: world.bossLog.filter((entry) => entry.endedAt > 0).map((entry) => ({
      kind: entry.kind, seconds: entry.endedAt - entry.spawnedAt, defeated: entry.defeated,
    })),
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

const results: GameResult[] = [];
const totalRuns = difficulties.length * (1 + builds.length) * games;
let run = 0;
for (const difficulty of difficulties) {
  for (let i = 0; i < games; i += 1) {
    const seed = 1000 + i * 37;
    results.push(runGame(difficulty, 'idle', 'balanced', seed));
    run += 1;
    if (run % 20 === 0) process.stderr.write(`\r${run}/${totalRuns}`);
  }
  for (const build of builds) {
    for (let i = 0; i < games; i += 1) {
      const seed = 1000 + i * 37;
      results.push(runGame(difficulty, 'active', build, seed));
      run += 1;
      if (run % 20 === 0) process.stderr.write(`\r${run}/${totalRuns}`);
    }
  }
}
process.stderr.write('\n');

const summary = [] as Record<string, unknown>[];
for (const difficulty of difficulties) {
  const idle = results.filter((r) => r.difficulty === difficulty && r.strategy === 'idle');
  const active = results.filter((r) => r.difficulty === difficulty && r.strategy === 'active');
  const activeWins = active.filter((r) => r.victory).length;
  const idleSeconds = idle.map((r) => r.seconds);
  summary.push({
    difficulty,
    idleGames: idle.length,
    idleWinRate: Number((idle.filter((r) => r.victory).length / idle.length).toFixed(3)),
    idleMedianSeconds: Number(median(idleSeconds).toFixed(1)),
    idleMaxSeconds: Number(Math.max(...idleSeconds).toFixed(1)),
    activeGames: active.length,
    activeWinRate: Number((activeWins / active.length).toFixed(3)),
    activeMedianSeconds: Number(median(active.map((r) => r.seconds)).toFixed(1)),
    targetWin: DIFFICULTY[difficulty].targetWin,
    perBuildWin: Object.fromEntries(builds.map((build) => {
      const runs = active.filter((r) => r.build === build);
      return [build, runs.length ? Number((runs.filter((r) => r.victory).length / runs.length).toFixed(2)) : null];
    })),
    medianUpgrades: Number(median(active.map((r) => r.upgrades)).toFixed(1)),
    deathMinute: (() => {
      const losses = active.filter((r) => !r.victory).map((r) => r.seconds);
      return losses.length === 0 ? '-' : (median(losses) / 60).toFixed(1);
    })(),
    attackFireRatio: Number(median(active.map((r) => r.attackFireRatio)).toFixed(3)),
    offscreenShots: active.reduce((sum, r) => sum + r.offscreenShots, 0),
    peakEnemies: Number(median(active.map((r) => r.peakEnemies)).toFixed(1)),
    peakBullets: Number(median(active.map((r) => r.peakBullets)).toFixed(1)),
    wallEvents: Number(median(active.map((r) => r.wallEvents)).toFixed(1)),
    /** Share of active runs that reached 14:00 AND spawned a Hornet / Raptor. */
    heavyRunRate: Number((
      active.filter((r) => r.seconds >= 840).filter((r) => r.heavySpawned > 0).length /
      Math.max(1, active.filter((r) => r.seconds >= 840).length)
    ).toFixed(3)),
    heavyRunsReaching14: active.filter((r) => r.seconds >= 840).length,
    medianDps: Number(median(active.map((r) => r.dps)).toFixed(0)),
  });
}

const bossStats: Record<string, { wins: number; losses: number; leave: number; durations: number[] }> = {};
for (const result of results.filter((r) => r.strategy === 'active')) {
  for (const boss of result.bossLog) {
    const entry = (bossStats[boss.kind] ??= { wins: 0, losses: 0, leave: 0, durations: [] });
    const duration = boss.endedAt - boss.spawnedAt;
    if (boss.defeated) { entry.wins += 1; entry.durations.push(duration); }
    else if (duration >= 30) entry.leave += 1;
    else entry.losses += 1;
  }
}
const bossSummary = Object.fromEntries(Object.entries(bossStats).map(([kind, entry]) => [kind, {
  encounters: entry.wins + entry.losses + entry.leave,
  defeated: entry.wins,
  leave: entry.leave,
  medianSeconds: entry.durations.length ? Number(median(entry.durations).toFixed(1)) : null,
}]));

const cardCoverage: Record<string, number> = {};
for (const id of UPGRADE_ORDER) cardCoverage[id] = results.filter((r) => r.strategy === 'active' && r.cardLevels[id] > 0).length;

const report = {
  config: { gamesPerCell: games, minutes, totalRuns, fixedStep: CONFIG.fixedStep },
  summary,
  bossSummary,
  cardCoverage,
  failures: [] as string[],
};
for (const row of summary) {
  const idleWin = row.idleWinRate as number;
  const activeWin = row.activeWinRate as number;
  const idleMedian = row.idleMedianSeconds as number;
  const difficulty = row.difficulty as Difficulty;
  if (idleWin !== 0) report.failures.push(`${difficulty}: idle win rate ${idleWin} != 0`);
  const idleLimit = difficulty === 'easy' ? 60 : 40;
  if (idleMedian >= idleLimit) report.failures.push(`${difficulty}: idle median survival ${idleMedian}s >= ${idleLimit}s`);
  if ((row.offscreenShots as number) !== 0) report.failures.push(`${difficulty}: offscreen shots ${row.offscreenShots}`);
  if ((row.attackFireRatio as number) < 0.4) report.failures.push(`${difficulty}: attack fire ratio ${row.attackFireRatio} < 0.4`);
  // PRD §3.2 heavy derivatives: every run that survives past 14:00 must have met one.
  if ((row.heavyRunRate as number) < 0.99) report.failures.push(`${difficulty}: heavy variant coverage ${row.heavyRunRate} < 1.0 for runs reaching 14:00`);
  const [lo, hi] = row.targetWin as number[];
  if (activeWin < lo || activeWin > hi) report.failures.push(`${difficulty}: active win rate ${activeWin} outside ${lo}-${hi}`);
}
const ordered = summary.map((row) => row.activeWinRate as number);
if (!(ordered[0] > ordered[1] && ordered[1] > ordered[2])) report.failures.push(`difficulty gradient not strictly decreasing: ${ordered.join(' > ')}`);

// Boss windows on STANDARD must match the PRD design targets (evaluated independently of bot skill).
const bossWindows: Record<string, { min: number; max: number }> = {
  dreadnought: { min: 20, max: 90 },
  hive_lord: { min: 25, max: 90 },
  twin: { min: 22, max: 90 },
  leviathan: { min: 55, max: 180 },
};
const standardBosses = results.filter((r) => r.strategy === 'active' && r.difficulty === 'standard');
for (const [kind, window] of Object.entries(bossWindows)) {
  const durations = standardBosses.flatMap((r) => r.bossDurations).filter((entry) => entry.kind === kind && entry.defeated).map((entry) => entry.seconds);
  const value = durations.length ? median(durations) : 0;
  if (value < window.min || value > window.max) report.failures.push(`standard ${kind} median ${value.toFixed(1)}s outside ${window.min}-${window.max}s`);
  (report as unknown as { bossWindows: Record<string, unknown> }).bossWindows = {
    ...((report as unknown as { bossWindows?: Record<string, unknown> }).bossWindows ?? {}),
    [kind]: { median: Number(value.toFixed(1)), samples: durations.length, window },
  };
}

const outIndex = args.indexOf('--out');
const outPath = outIndex !== -1 ? args[outIndex + 1] : 'artifacts/sim-audit/report.json';
const { mkdirSync, writeFileSync } = await import('node:fs');
const { dirname } = await import('node:path');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(`report: ${outPath}`);
console.log(JSON.stringify({ summary: report.summary, bossSummary: report.bossSummary, failures: report.failures }, null, 2));
process.exitCode = report.failures.length === 0 ? 0 : 1;
