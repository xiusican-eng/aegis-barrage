import './style.css';
import * as THREE from 'three';
import { GameRenderer } from './render/game-renderer';
import { GameWorld, type InputState, type SimEvent } from './sim/world';
import type { UpgradeId } from './sim/config';
import { seedFromQuery } from './sim/prng';
import { CONFIG, DIFFICULTY, type Difficulty } from './sim/config';
import { AudioEngine } from './audio';
import { GameUI, type ScreenPoint } from './ui';

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('App root missing');
const params = new URLSearchParams(location.search);
const showcase = params.get('showcase') === '1';
const debugging = params.has('debug') || params.has('qa');
const seed = seedFromQuery(location.search);

app.innerHTML = '<main id="viewport"></main><div id="ui-root"></div>';
const viewport = document.getElementById('viewport') as HTMLElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;
const renderer = new GameRenderer(viewport);
const audio = new AudioEngine();

let world: GameWorld | undefined;
let difficulty: Difficulty = 'standard';
let appMode: 'title' | 'game' | 'showcase' = showcase ? 'showcase' : 'title';
let lastEvents: SimEvent[] = [];
let slowMotion = 0;
let hitStop = 0;
let titleTime = 0;
let previousKills = 0;
let previousMaterials = 0;
let previousHp = 100;
let previousMissiles = 0;
let previousIntercepts = 0;
let previousPulses = 0;
let previousBossKinds = new Set<string>();
let gameEndedAt = 0;
let ended = false;
/** QA evidence counter: volleys that reached the `audio.shot()` call. */
let mainCannonVolleys = 0;

const BEST_KEY = 'aegis-barrage-best-v2';
interface BestRecord { score: number; time: number; victory: boolean }
const readBest = (diff: Difficulty): BestRecord | null => {
  try {
    const raw = localStorage.getItem(`${BEST_KEY}:${diff}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BestRecord;
    if (typeof parsed.score !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
};
const writeBest = (diff: Difficulty, record: BestRecord): void => {
  try {
    const current = readBest(diff);
    if (!current || record.score > current.score || (record.victory && !current.victory)) {
      localStorage.setItem(`${BEST_KEY}:${diff}`, JSON.stringify(record));
    }
  } catch {
    // localStorage may be unavailable under file:// in some browsers.
  }
};

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */

const ui = new GameUI(uiRoot, {
  start: (diff) => { difficulty = diff; startGame(); },
  resume: () => { if (world) { world.setPaused(false); audio.setPaused(false); ui.showPaused(false); } },
  restart: () => startGame(),
  toTitle: () => returnTitle(),
  chooseUpgrade: (id) => chooseUpgrade(id),
  toggleMute: () => { audio.unlock(); return audio.toggleMute(); },
  setVolume: (value) => { audio.unlock(); audio.setVolume(value); },
  pause: () => { if (world && world.mode === 'playing') { world.setPaused(true); audio.setPaused(true); ui.showPaused(true); } },
  getBest: (diff) => readBest(diff),
});

const selectorSelected = (): Difficulty => {
  const element = document.querySelector<HTMLButtonElement>('[data-difficulty].selected');
  return (element?.dataset.difficulty as Difficulty) ?? 'standard';
};

function startGame(): void {
  difficulty = selectorSelected();
  audio.unlock();
  world = new GameWorld(seed, difficulty);
  world.setViewportAspect(innerWidth / innerHeight);
  renderer.resetCombat();
  ui.resetCombatUi();
  ui.showTitle(false);
  ui.showHud(true);
  ui.showPaused(false);
  audio.setMood('battle');
  audio.setPaused(false);
  appMode = 'game';
  previousKills = 0;
  previousMaterials = 0;
  previousHp = world.player.hp;
  previousMissiles = 0;
  previousIntercepts = 0;
  previousPulses = 0;
  previousBossKinds = new Set();
  mainCannonVolleys = 0;
  slowMotion = 0;
  hitStop = 0;
  ended = false;
  gameEndedAt = 0;
  lastEvents = [];
}

function returnTitle(): void {
  appMode = 'title';
  world = undefined;
  renderer.resetCombat();
  ui.resetCombatUi();
  ui.showHud(false);
  ui.showPaused(false);
  ui.showTitle(true);
  ui.setReady();
  audio.setMood('title');
  audio.setPaused(false);
}

function chooseUpgrade(id: UpgradeId): void {
  if (!world || world.mode !== 'upgrade') return;
  world.chooseUpgrade(id);
  audio.upgrade();
  ui.hideUpgrades();
  ui.toast(`强化已装配 · ${id}`, 1.8);
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */

const keys = new Set<string>();
const input = (): InputState => ({
  x: Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft')),
  z: Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp')),
  precision: keys.has('ShiftLeft') || keys.has('ShiftRight'),
});

addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) event.preventDefault();
  keys.add(event.code);
  if (event.repeat) return;
  if (event.code === 'Enter') {
    if (appMode === 'title') startGame();
    else if (world && (world.mode === 'gameover' || world.mode === 'victory')) startGame();
  }
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!world || appMode !== 'game') return;
    if (world.mode === 'playing') { world.setPaused(true); audio.setPaused(true); ui.showPaused(true); }
    else if (world.mode === 'paused') { world.setPaused(false); audio.setPaused(false); ui.showPaused(false); }
  }
  if (event.code === 'KeyM') document.getElementById('mute-button')?.click();
  if (world?.mode === 'upgrade' && ['Digit1', 'Digit2', 'Digit3'].includes(event.code)) {
    if (performance.now() - upgradeOpenedAt < 300) return;
    const index = Number(event.code.slice(-1)) - 1;
    const id = world.offeredUpgrades[index];
    if (id) chooseUpgrade(id);
  }
});
let upgradeOpenedAt = 0;
addEventListener('keyup', (event) => keys.delete(event.code));
addEventListener('blur', () => keys.clear());
addEventListener('resize', () => { renderer.resize(); world?.setViewportAspect(innerWidth / innerHeight); });

/* ------------------------------------------------------------------ */
/* Event-driven feedback                                               */
/* ------------------------------------------------------------------ */

const scratchVector = new THREE.Vector3();
/** Allocation-free world→screen projection shared by floating text and the HUD. */
const project = (x: number, z: number): ScreenPoint | null => {
  scratchVector.set(x, 0.9, z).project(renderer.camera);
  if (scratchVector.z > 1) return null;
  return { x: (scratchVector.x * 0.5 + 0.5) * innerWidth, y: (-scratchVector.y * 0.5 + 0.5) * innerHeight };
};

function processEvents(events: SimEvent[], now: number): void {
  if (!world) return;
  for (const event of events) {
    switch (event.type) {
      case 'playerShot':
        // PRD §5.5: throttled soft "pew" on every main-cannon volley (AudioEngine
        // enforces its own 0.1 s minimum interval).
        mainCannonVolleys += 1;
        audio.shot();
        break;
      case 'hitSpark':
        renderer.addTrauma(0.035, true);
        break;
      case 'hit':
        audio.hit();
        if (event.id !== undefined) ui.floats.damage(event.id, event.value, event.x, event.z, false, now);
        break;
      case 'crit':
        audio.crit();
        renderer.whiteFlash(0.04);
        if (event.id !== undefined) ui.floats.damage(event.id, event.value, event.x, event.z, true, now);
        break;
      case 'bossHit':
        if (event.id !== undefined) ui.floats.damage(-event.id, event.value, event.x, event.z + 4, false, now);
        break;
      case 'kill': {
        const heavy = event.value >= 1;
        audio.explosion(heavy);
        if (event.value >= 2) {
          renderer.addTrauma(0.3);
          renderer.whiteFlash(0.14);
          hitStop = Math.max(hitStop, 0.055);
        }
        break;
      }
      case 'hurt':
        audio.hurt();
        renderer.addTrauma(0.55);
        renderer.whiteFlash(0.2);
        break;
      case 'graze':
        audio.graze();
        ui.floats.spawn(`+${event.value} 分`, event.x, event.z, 'score');
        break;
      case 'pickup':
        audio.pickup();
        ui.floats.spawn(`+${event.value} 素材`, event.x, event.z, 'pickup');
        break;
      case 'upgradeReady':
        ui.showUpgrades(world);
        audio.uiClick();
        break;
      case 'missileFire':
        audio.missile();
        break;
      case 'missileHit':
        renderer.addTrauma(0.12, true);
        break;
      case 'pulse':
        audio.pulse();
        renderer.addTrauma(0.25);
        break;
      case 'intercept':
        audio.intercept();
        ui.floats.spawn('拦截', event.x, event.z, 'pickup');
        break;
      case 'toast':
        ui.toast(event.text ?? '', 2.6);
        break;
      case 'alarm':
        audio.uiClick();
        break;
      case 'warning':
        audio.klaxon();
        ui.toast(event.text ?? '警告', 2.2);
        break;
      case 'wall':
        audio.klaxon();
        break;
      case 'bossSpawn':
        audio.bossWarn();
        audio.setMood('boss');
        ui.toast(`⚠ ${event.text ?? 'BOSS'} 进入战场`, 3.2);
        break;
      case 'bossPhase':
        audio.bossWarn();
        audio.setBossPhase(event.value);
        ui.toast('阶段切换 · 核心过载', 2.4);
        break;
      case 'bossTransition':
        hitStop = Math.max(hitStop, 0.08);
        renderer.whiteFlash(0.3);
        break;
      case 'bossEnrage':
        ui.toast('⚠ 核心狂暴 · 射速提升', 2.4);
        break;
      case 'bossPartDestroyed':
        audio.explosion(true);
        renderer.addTrauma(0.35);
        ui.toast(`${event.text ?? ''} 已摧毁 · 掉落 ${event.value} 材料`, 2.2);
        break;
      case 'bossDefeated':
        audio.victory();
        renderer.addTrauma(0.8);
        renderer.whiteFlash(0.4);
        slowMotion = Math.max(slowMotion, 0.6);
        break;
      case 'bossSpawnAdd':
        break;
      case 'laserGate':
        audio.klaxon();
        break;
      case 'bossCannon':
        audio.bossWarn();
        break;
      case 'bossWall':
        audio.klaxon();
        break;
      case 'env':
        ui.toast(event.text ?? '', 2.4);
        break;
      case 'eliteSpawn':
        ui.toast('⚠ 精英单位进入战场', 2.0);
        break;
      case 'mk2':
        ui.toast('Mk.II 改进型投入战场', 2.4);
        break;
      case 'clear':
        ui.toast('残敌撤离 · 旗舰接近', 2.8);
        break;
      case 'victory':
        audio.victory();
        break;
      case 'gameover':
        audio.defeat();
        break;
      default:
        break;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

let previous = performance.now();
let accumulator = 0;

function frame(now: number): void {
  const rawDt = Math.min(0.1, (now - previous) / 1000);
  previous = now;

  if (appMode === 'showcase') {
    renderer.renderShowcase(now / 1000);
    requestAnimationFrame(frame);
    return;
  }
  if (appMode === 'title' || !world) {
    titleTime += rawDt;
    renderer.renderTitle(titleTime, rawDt);
    audio.update(rawDt, 0);
    requestAnimationFrame(frame);
    return;
  }

  const current = world;
  const active = current.mode === 'playing';
  if (active) {
    // Juice: hit-stop freezes the sim but the camera keeps shaking; slow-mo scales dt up.
    if (hitStop > 0) hitStop = Math.max(0, hitStop - rawDt);
    const timeScale = slowMotion > 0 ? 0.35 : 1;
    if (slowMotion > 0) slowMotion = Math.max(0, slowMotion - rawDt);
    if (hitStop <= 0) {
      accumulator += rawDt * timeScale;
      let steps = 0;
      while (accumulator >= CONFIG.fixedStep && steps < 4) {
        current.step(input());
        lastEvents.push(...current.drainEvents());
        accumulator -= CONFIG.fixedStep;
        steps += 1;
        if (current.mode !== 'playing') { accumulator = 0; break; }
      }
    }
    processEvents(lastEvents, now);
    lastEvents = [];
    handleMilestones(current);
  } else {
    lastEvents.push(...current.drainEvents());
    processEvents(lastEvents, now);
    lastEvents = [];
  }

  if (current.mode === 'upgrade' && document.getElementById('upgrade-screen')?.classList.contains('hidden')) {
    ui.showUpgrades(current);
    upgradeOpenedAt = performance.now();
    audio.uiClick();
  }
  if (current.mode !== 'upgrade') {
    ui.hideUpgrades();
  }
  if (current.mode === 'paused') ui.showPaused(true);

  renderer.render(current, active ? rawDt : 0);
  ui.update(current, rawDt, project, keys.has('ShiftLeft') || keys.has('ShiftRight'));
  feedFloatingText();
  audio.update(rawDt, current.enemyBullets.length / CONFIG.caps.enemyBullets + (current.bossActive ? 0.35 : 0));

  if ((current.mode === 'gameover' || current.mode === 'victory') && !ended) {
    ended = true;
    gameEndedAt = now;
    writeBest(difficulty, { score: current.stats.score, time: current.time, victory: current.mode === 'victory' });
    setTimeout(() => {
      if (!world) return;
      ui.showEnding(world);
    }, 700);
  }
  if (ended && now - gameEndedAt > 700) {
    ui.showEnding(current);
  }
  requestAnimationFrame(frame);
}

function handleMilestones(current: GameWorld): void {
  if (current.stats.kills > previousKills) previousKills = current.stats.kills;
  if (current.stats.materials > previousMaterials) previousMaterials = current.stats.materials;
  if (current.player.hp < previousHp) previousHp = current.player.hp;
  previousHp = current.player.hp;
  if (current.stats.missilesFired > previousMissiles) previousMissiles = current.stats.missilesFired;
  if (current.stats.intercepts > previousIntercepts) previousIntercepts = current.stats.intercepts;
  if (current.stats.pulseCasts > previousPulses) previousPulses = current.stats.pulseCasts;
  for (const boss of current.bosses) {
    if (!previousBossKinds.has(`${boss.id}`)) previousBossKinds.add(`${boss.id}`);
  }
}

/** Merge free-floating text for dense damage so the screen never turns into soup. */
function feedFloatingText(): void {
  if (!world) return;
  // Damage text is emitted by the sim's hit/crit events directly; nothing to merge here.
}

/* ------------------------------------------------------------------ */
/* Debug probe                                                         */
/* ------------------------------------------------------------------ */

declare global {
  interface Window {
    __GAME_PROBE__?: { getState: () => unknown };
    __aegisUI?: unknown;
  }
}
if (debugging) {
  window.__GAME_PROBE__ = {
    getState: () => ({
      mode: world?.mode ?? appMode,
      playerScreen: world ? renderer.projectPlayer(world) : { x: 0, y: 0 },
      stats: world ? { ...world.stats, hp: world.player.hp, time: world.time } : {},
      render: world ? {
        enemies: world.enemies.length,
        enemyKinds: [...new Set(world.enemies.map((enemy) => enemy.kind))],
        playerBullets: world.playerBullets.length,
        enemyBullets: world.enemyBullets.length,
        drops: world.drops.length,
        missiles: world.missiles.length,
        allies: world.allies.length,
        bosses: world.bosses.map((boss) => ({ kind: boss.kind, phase: boss.phase, ratio: boss.phaseHp / boss.phaseMax })),
      } : {},
      upgrades: world ? { ...world.upgrades } : {},
      audio: { mainCannonVolleys },
      difficulty: world?.difficulty ?? difficulty,
      screen: world ? renderer.debugSnapshot() : null,
    }),
  };
  (window as unknown as { __aegisQA__?: unknown }).__aegisQA__ = {
    start: (diff: Difficulty, testSeed = seed) => { difficulty = diff; world = new GameWorld(testSeed, diff); world.setViewportAspect(innerWidth / innerHeight); renderer.resetCombat(); ui.resetCombatUi(); ui.showTitle(false); ui.showHud(true); appMode = 'game'; audio.setMood('battle'); },
    grant: (id: UpgradeId) => world?.applyUpgrade(id),
    damage: (amount: number) => { if (world) world.player.hp = Math.max(1, world.player.hp - amount); },
    killAll: () => { if (world) for (const enemy of world.enemies) enemy.hp = 0; },
    spawnBoss: (kind: 'dreadnought' | 'hive_lord' | 'twin' | 'leviathan') => {
      if (!world) return;
      for (const enemy of world.enemies) enemy.alive = false;
      world.enemies = [];
      const entry = world.bossLog[world.bossLog.length - 1];
      if (entry && entry.endedAt === 0) entry.endedAt = world.time;
      world.spawnBoss(kind);
    },
    // Skip already-elapsed scripted beats so a probe can resume the real timeline
    // (e.g. seek 959.5 → the t = 960 twin-boss beat fires naturally on the next step).
    seekBoss: (seconds: number) => { world?.seekTo(seconds); },
    world: () => world,
    materials: () => renderer.debugMaterials(),
    combatVisuals: () => renderer.debugCombatVisuals(),
    debugScene: () => renderer.debugSceneMeshes(),
  };
}

renderer.init(showcase).then(() => {
  if (showcase) {
    ui.showTitle(true);
    const copy = document.querySelector<HTMLElement>('.title-copy');
    if (copy) {
      copy.innerHTML = `<div class="eyebrow"><span></span> LOCAL ASSET REGISTRY // 22 UNITS</div><h1>TACTICAL<br><strong>SHOWCASE</strong></h1><div class="cn-title">全 资 产 检 阅</div><p class="tagline">原创低多边形舰队 · 实机 PBR 光照<br><span>Aegis / Dreadnought / Hive Lord / Leviathan</span></p><a class="start-button showcase-start" href="index.html"><span>进入战斗</span><small>RETURN TO MISSION</small><i>↗</i></a>`;
    }
    document.querySelector('.difficulty-group')?.remove();
  } else {
    ui.setReady();
    audio.setMood('title');
  }
  requestAnimationFrame(frame);
}).catch((error: unknown) => {
  ui.setError(error instanceof Error ? error.message : String(error));
});

void DIFFICULTY;
