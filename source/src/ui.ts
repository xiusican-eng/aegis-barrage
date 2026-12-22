import * as THREE from 'three';
import { CONFIG, UPGRADE_DEFS, type UpgradeId } from './sim/config';
import type { GameWorld } from './sim/world';

export interface ScreenPoint { x: number; y: number }

interface FloatEntry {
  element: HTMLDivElement;
  age: number;
  life: number;
  x: number;
  z: number;
  drift: number;
  lastText: string;
  lastUpdate: number;
}

/** Scratch DOM overlay for damage/crit text, kept crisp above bloom. */
export class FloatingTextLayer {
  private readonly root: HTMLDivElement;
  private entries: FloatEntry[] = [];
  private pool: HTMLDivElement[] = [];

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'float-layer';
    parent.appendChild(this.root);
  }

  spawn(text: string, x: number, z: number, kind: 'damage' | 'crit' | 'heal' | 'pickup' | 'score'): FloatEntry {
    let element = this.pool.pop();
    if (!element) {
      element = document.createElement('div');
      element.className = 'float-text';
      this.root.appendChild(element);
    }
    element.className = `float-text ${kind}`;
    element.textContent = text;
    element.style.opacity = '1';
    element.style.transform = 'translate(-50%, -50%) scale(1)';
    const entry: FloatEntry = { element, age: 0, life: kind === 'crit' ? 0.85 : 0.65, x, z, drift: (x * 37 % 1) * 22 - 11, lastText: text, lastUpdate: 0 };
    this.entries.push(entry);
    return entry;
  }

  /**
   * Accumulate damage per target inside a short window so a 100-hit stream reads as a
   * handful of rising numbers instead of a wall of digits (PRD §5.4 / skill §2).
   */
  /** `now` is a requestAnimationFrame / performance.now() timestamp in milliseconds. */
  damage(targetKey: number, amount: number, x: number, z: number, crit: boolean, now: number): void {
    const existing = this.mergeMap.get(targetKey);
    if (existing && now - existing.openedAt < 250 && existing.entry.age / existing.entry.life < 0.55) {
      existing.total += amount;
      existing.crit = existing.crit || crit;
      existing.entry.x = x;
      existing.entry.z = z;
      existing.entry.lastText = `${Math.round(existing.total)}`;
      existing.entry.element.textContent = existing.crit ? `暴击 −${Math.round(existing.total)}` : `−${Math.round(existing.total)} 耐久`;
      existing.entry.element.classList.toggle('crit', existing.crit);
      return;
    }
    // Soft cap on simultaneous numbers keeps the frame readable.
    if (this.entries.length > 18) {
      const oldest = this.entries.shift();
      if (oldest) this.recycle(oldest);
    }
    const entry = this.spawn(crit ? `暴击 −${Math.round(amount)}` : `−${Math.round(amount)} 耐久`, x, z, crit ? 'crit' : 'damage');
    this.mergeMap.set(targetKey, { entry, total: amount, openedAt: now, crit });
  }

  private mergeMap = new Map<number, { entry: FloatEntry; total: number; openedAt: number; crit: boolean }>();

  private recycle(entry: FloatEntry): void {
    entry.element.style.opacity = '0';
    this.pool.push(entry.element);
    // A pooled element may be reused immediately in the same rAF. Never leave a merge
    // record pointing at another target's recycled DOM node.
    for (const [key, merged] of this.mergeMap) {
      if (merged.entry === entry) this.mergeMap.delete(key);
    }
  }

  update(dt: number, project: (x: number, z: number) => ScreenPoint | null): void {
    for (const entry of this.entries) {
      entry.age += dt;
      const t = entry.age / entry.life;
      if (t >= 1) {
        this.recycle(entry);
        continue;
      }
      const point = project(entry.x, entry.z);
      if (!point) { entry.element.style.opacity = '0'; continue; }
      const rise = t * 46;
      const scale = entry.element.classList.contains('crit') ? 1.25 * (1 - t * 0.25) : 1 - t * 0.15;
      entry.element.style.transform = `translate(${point.x + entry.drift * t}px, ${point.y - 18 - rise}px) translate(-50%, -50%) scale(${scale})`;
      entry.element.style.opacity = `${Math.min(1, (1 - t) * 2.2)}`;
    }
    const alive = this.entries.filter((entry) => entry.age / entry.life < 1);
    this.entries = alive;
  }

  clear(): void {
    for (const entry of this.entries) {
      entry.element.style.opacity = '0';
      this.pool.push(entry.element);
    }
    this.entries = [];
    this.mergeMap.clear();
  }
}

export interface Hooks {
  start: (difficulty: 'easy' | 'standard' | 'hard') => void;
  resume: () => void;
  restart: () => void;
  toTitle: () => void;
  chooseUpgrade: (id: UpgradeId) => void;
  toggleMute: () => boolean;
  setVolume: (value: number) => void;
  pause: () => void;
  getBest: (difficulty: 'easy' | 'standard' | 'hard') => { score: number; time: number; victory: boolean } | null;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
};

const formatTime = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
};

export class GameUI {
  readonly floats: FloatingTextLayer;
  private hooks: Hooks;
  private upgradeOpenedAt = 0;
  private lastUpgradeSig = '';
  private toastTimer = 0;
  private hintTimer = 0;
  private banner: HTMLDivElement;
  private lastHp = -1;
  private lastBossRatio = -1;
  private damageFlash: HTMLDivElement;

  constructor(container: HTMLElement, hooks: Hooks) {
    this.hooks = hooks;
    container.innerHTML = `
      <div class="screen-vignette"></div>
      <section id="title-screen" class="title-screen">
        <div class="title-copy">
          <div class="eyebrow"><span></span> AEGIS DEFENSE NETWORK // 07</div>
          <h1>AEGIS<br><strong>BARRAGE</strong></h1>
          <div class="cn-title">星 盾 弹 幕</div>
          <p class="tagline">穿越火线。夺回星域。<br><span>击碎敌机，回收晶体，解锁战术强化。</span></p>
          <div class="difficulty-label">选择作战协议 <b>01 / MISSION</b></div>
          <div class="difficulty-group" role="group" aria-label="难度">
            <button data-difficulty="easy">巡航 <small>CRUISE</small></button>
            <button class="selected" data-difficulty="standard">标准 <small>STANDARD</small></button>
            <button data-difficulty="hard">炼狱 <small>INFERNO</small></button>
          </div>
          <div id="best-record" class="best-record"></div>
          <button id="start-button" data-testid="start-button" class="start-button" disabled><span>系统校准中</span><small>LOADING LOCAL ASSETS</small><i>↗</i></button>
          <div class="title-meta"><span><i></i> 本地离线就绪</span><span>BUILD 02 // CORE</span></div>
          <div class="volume-row"><label for="volume">音量</label><input id="volume" type="range" min="0" max="100" value="72"><span id="volume-value">72</span></div>
        </div>
        <div class="controls-rail">
          <div><kbd>WASD</kbd><span>机动规避</span></div><div><kbd>SHIFT</kbd><span>精准驾驶</span></div><div><kbd>AUTO</kbd><span>主炮开火</span></div><div><kbd>ESC</kbd><span>战术暂停</span></div>
        </div>
        <a class="showcase-link" href="?showcase=1">查看资产陈列 <span>↗</span></a>
      </section>
      <section id="hud" class="hud hidden" aria-label="战斗信息">
        <div class="hud-top">
          <div class="hp-panel"><div class="hud-label">AEGIS // 机体耐久 <b id="hp-text">100</b></div><div class="hp-track"><i id="hp-fill"></i></div><div class="micro" id="armor-note">自动主炮已就绪</div></div>
          <div class="mission-clock"><small>COMBAT TIME</small><b id="clock">00:00</b><span id="act-name">SECTOR 07 · PERSEUS ARM</span></div>
          <div class="material-panel"><div class="hud-label">回收素材 // 下次强化 <b id="material-text">0 / 10</b></div><div class="material-track"><i id="material-fill"></i></div><div class="micro" id="build-note">拾取敌机掉落的金色晶体充能</div></div>
        </div>
        <div class="hud-bottom"><div><small>分数 SCORE</small><b id="score">000000</b></div><div><small>擦弹 GRAZE</small><b id="graze">000</b></div><div><small>击毁 KILLS</small><b id="kills">000</b></div><div class="threat"><i></i> 威胁 <span id="enemy-count">00</span></div></div>
        <div id="upgrade-icons" class="upgrade-icons"></div>
        <div id="control-hint" class="control-hint"><kbd>WASD</kbd> 移动 · <kbd>SHIFT</kbd> 精准 · 靠近金色晶体拾取</div>
        <div id="precision-core" class="precision-core hidden"></div>
        <div id="boss-bar" class="boss-bar hidden"><div class="boss-bar-head"><span id="boss-name"></span><b id="boss-phase"></b></div><div class="boss-bar-track"><i id="boss-fill"></i></div><div id="boss-parts" class="boss-bar-parts"></div></div>
        <div id="banner" class="banner hidden"></div>
        <div id="dps-readout" class="dps-readout"></div>
      </section>
      <div id="damage-flash" class="damage-flash"></div>
      <section id="upgrade-screen" class="modal-layer hidden"><div class="modal-heading"><small>COMBAT AUGMENTATION</small><h2>选择战术强化</h2><p>时间已冻结 · 按 1 / 2 / 3 快速确认</p></div><div id="upgrade-cards" class="upgrade-cards"></div></section>
      <section id="pause-screen" class="modal-layer hidden"><div class="pause-card"><small>TACTICAL HOLD</small><h2>战斗暂停</h2><button id="resume-button">继续战斗 <kbd>ESC</kbd></button><button id="restart-pause">重新出击</button><button id="title-pause">返回标题</button></div></section>
      <section id="ending-screen" class="modal-layer hidden"><div class="pause-card ending"><small id="ending-kicker">SIGNAL LOST // AEGIS</small><h2 id="ending-title">战机损毁</h2><p id="final-stats"></p><button id="ending-restart" data-testid="restart-button">重新出击 <kbd>ENTER</kbd></button><button id="title-ending">返回标题</button></div></section>
      <button id="mute-button" class="mute-button" aria-label="静音">SOUND ON</button>
      <div id="loading-note" class="loading-note">INITIALIZING WEBGL2</div>
    `;
    this.floats = new FloatingTextLayer(document.querySelector<HTMLElement>('.world-overlay') ?? container);
    this.banner = $('banner');
    this.damageFlash = $('damage-flash');
    this.bind();
  }

  private bind(): void {
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-difficulty]')) {
      button.addEventListener('click', () => {
        for (const other of document.querySelectorAll('[data-difficulty]')) other.classList.toggle('selected', other === button);
        this.refreshBest();
      });
    }
    $('start-button').addEventListener('click', () => this.hooks.start(this.selectedDifficulty));
    $('resume-button').addEventListener('click', () => this.hooks.resume());
    $('restart-pause').addEventListener('click', () => this.hooks.restart());
    $('title-pause').addEventListener('click', () => this.hooks.toTitle());
    $('ending-restart').addEventListener('click', () => this.hooks.restart());
    $('title-ending').addEventListener('click', () => this.hooks.toTitle());
    $('mute-button').addEventListener('click', () => {
      const muted = this.hooks.toggleMute();
      $('mute-button').textContent = muted ? 'SOUND OFF' : 'SOUND ON';
    });
    $('upgrade-cards').addEventListener('click', (event) => {
      if (performance.now() - this.upgradeOpenedAt < 300) return;
      const card = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-upgrade]');
      if (!card) return;
      this.hooks.chooseUpgrade(card.dataset.upgrade as UpgradeId);
    });
    const volume = $('volume') as HTMLInputElement;
    volume.addEventListener('input', () => {
      const value = Number(volume.value) / 100;
      this.hooks.setVolume(value);
      $('volume-value').textContent = String(volume.value);
    });
    (window as unknown as { __aegisUI?: GameUI }).__aegisUI = this;
  }

  get selectedDifficulty(): 'easy' | 'standard' | 'hard' {
    const selected = document.querySelector<HTMLButtonElement>('[data-difficulty].selected');
    return (selected?.dataset.difficulty as 'easy' | 'standard' | 'hard') ?? 'standard';
  }

  setReady(): void {
    const button = $('start-button') as HTMLButtonElement;
    button.disabled = false;
    button.innerHTML = '<span>开始出击</span><small>LAUNCH MISSION</small><i>↗</i>';
    $('loading-note').classList.add('hidden');
    this.refreshBest();
  }

  setError(message: string): void {
    $('loading-note').textContent = `ASSET INITIALIZATION FAILED: ${message}`;
    $('loading-note').classList.add('error');
  }

  refreshBest(): void {
    const best = this.hooks.getBest(this.selectedDifficulty);
    const label = $('best-record');
    label.innerHTML = best
      ? `本机最高纪录 · <b>${String(best.score).padStart(6, '0')}</b> · ${formatTime(best.time)} · ${best.victory ? '已通关' : '未通关'}`
      : '本机无记录 · 首次出击';
  }

  showTitle(visible: boolean): void {
    $('title-screen').classList.toggle('hidden', !visible);
    if (visible) this.refreshBest();
  }

  showHud(visible: boolean): void {
    $('hud').classList.toggle('hidden', !visible);
  }

  showPaused(visible: boolean): void {
    $('pause-screen').classList.toggle('hidden', !visible);
  }

  showUpgrades(world: GameWorld): void {
    const signature = world.offeredUpgrades.join(',');
    if (signature === this.lastUpgradeSig && !$('upgrade-screen').classList.contains('hidden')) return;
    this.lastUpgradeSig = signature;
    $('upgrade-cards').innerHTML = world.offeredUpgrades.map((id, index) => {
      const def = UPGRADE_DEFS[id];
      const level = world.upgrades[id];
      const maxed = def.max <= 20;
      return `<button class="upgrade-card family-${def.family}" data-upgrade="${id}">
        <span class="card-number">0${index + 1}</span>
        <div class="card-icon">${def.icon}</div>
        <small>${def.family.toUpperCase()} // ${def.en}</small>
        <h3>${def.name}${maxed ? ` <em>Lv.${level + 1}/${def.max}</em>` : ''}</h3>
        <p>${def.text.replace('\n', '<br>')}</p>
        <b>INSTALL <i>↗</i></b>
      </button>`;
    }).join('');
    $('upgrade-screen').classList.remove('hidden');
    $('hud').setAttribute('inert', '');
    this.upgradeOpenedAt = performance.now();
  }

  hideUpgrades(): void {
    $('upgrade-screen').classList.add('hidden');
    $('hud').removeAttribute('inert');
    this.lastUpgradeSig = '';
  }

  showEnding(world: GameWorld): void {
    const victory = world.mode === 'victory';
    $('ending-kicker').textContent = victory ? 'MISSION COMPLETE // AEGIS' : 'SIGNAL LOST // AEGIS';
    $('ending-title').textContent = victory ? '星域夺回' : '战机损毁';
    const cards = Object.entries(world.upgrades)
      .filter(([, value]) => value > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id, value]) => `${UPGRADE_DEFS[id as UpgradeId].name}${value > 1 ? `×${value}` : ''}`)
      .join(' · ');
    $('final-stats').innerHTML = `
      <span>坚持 <b>${formatTime(world.time)}</b></span>
      <span>击毁 <b>${world.stats.kills}</b></span>
      <span>擦弹 <b>${world.stats.grazes}</b></span>
      <span>得分 <b>${world.stats.score}</b></span>
      <span>DPS <b>${Math.round(world.estimatedDps)}</b></span>
      <span>强化 <b>${world.stats.upgradeLevel}</b> 次</span>
      <em>${cards || '未获得强化'}</em>`;
    $('ending-screen').classList.remove('hidden');
    $('hud').classList.add('dimmed');
  }

  hideEnding(): void {
    $('ending-screen').classList.add('hidden');
    $('hud').classList.remove('dimmed');
  }

  toast(text: string, seconds = 2.6): void {
    this.banner.textContent = text;
    this.banner.classList.remove('hidden');
    this.banner.classList.remove('fade');
    this.toastTimer = seconds;
  }

  /** Called each frame with sim events already drained. */
  update(world: GameWorld, dt: number, project: (x: number, z: number) => ScreenPoint | null, precision: boolean): void {
    this.floats.update(dt, project);
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.banner.classList.add('fade');
    }
    if (this.hintTimer < 15) {
      this.hintTimer += dt;
      if (this.hintTimer >= 15) $('control-hint').classList.add('hidden');
    }
    $('hp-text').textContent = `${Math.max(0, Math.ceil(world.player.hp))} / ${world.player.maxHp}`;
    ($('hp-fill')).style.width = `${Math.max(0, world.player.hp / world.player.maxHp) * 100}%`;
    $('hp-fill').classList.toggle('critical', world.player.hp < world.player.maxHp * 0.3);
    const cost = world.currentCost;
    $('material-text').textContent = `${world.stats.materials} / ${cost}`;
    ($('material-fill')).style.width = `${Math.min(1, world.progress) * 100}%`;
    $('score').textContent = String(world.stats.score).padStart(6, '0');
    $('graze').textContent = String(world.stats.grazes).padStart(3, '0');
    $('kills').textContent = String(world.stats.kills).padStart(3, '0');
    $('enemy-count').textContent = String(world.enemies.length + world.bosses.length * 4).padStart(2, '0');
    $('clock').textContent = formatTime(world.time);
    $('act-name').textContent = `${CONFIG.actNames[world.act]} · SECTOR 07`;
    $('build-note').textContent = world.stats.upgradeLevel > 0
      ? `强化 ${world.stats.upgradeLevel} 次 · ${world.stats.bossKills > 0 ? `Boss ${world.stats.bossKills}` : '构筑成型中'}`
      : '拾取敌机掉落的金色晶体充能';
    $('armor-note').textContent = world.upgrades.armor > 0
      ? `装甲 ${world.upgrades.armor} 层 · 承伤 ×${(Math.pow(0.94, world.upgrades.armor) * 100).toFixed(0)}%`
      : '自动主炮已就绪 · 擦弹仅奖励分数';
    this.updateBuildIcons(world);
    $('precision-core').classList.toggle('hidden', !precision);
    if (precision) {
      const screen = project(world.player.x, world.player.z);
      if (screen) {
        $('precision-core').style.left = `${screen.x - 7}px`;
        $('precision-core').style.top = `${screen.y - 7}px`;
      }
    }
    this.updateBossBar(world);
    $('dps-readout').textContent = `DPS ${Math.round(world.estimatedDps)} · ${world.enemies.length} HOSTILES · ${world.enemyBullets.length} SHOTS`;
    if (world.player.hp < this.lastHp && this.lastHp > 0) {
      this.damageFlash.classList.add('active');
      setTimeout(() => this.damageFlash.classList.remove('active'), 220);
    }
    this.lastHp = world.player.hp;
  }

  private updateBuildIcons(world: GameWorld): void {
    const signature = Object.entries(world.upgrades).map(([, value]) => value).join('');
    if (signature === this.buildSignature) return;
    this.buildSignature = signature;
    const owned = Object.entries(world.upgrades).filter(([, value]) => value > 0);
    $('upgrade-icons').innerHTML = owned.map(([id, value]) => {
      const def = UPGRADE_DEFS[id as UpgradeId];
      return `<span class="build-chip family-${def.family}" title="${def.name}">${def.icon}<b>${value}</b></span>`;
    }).join('');
  }

  private buildSignature = '';

  private updateBossBar(world: GameWorld): void {
    const bar = $('boss-bar');
    const tracked = world.bosses;
    const active = tracked.filter((boss) => boss.alive);
    if (tracked.length === 0) {
      bar.classList.add('hidden');
      this.lastBossRatio = -1;
      return;
    }
    bar.classList.remove('hidden');
    const boss = active[0] ?? tracked[0];
    // Twin encounters show the combined hull pool and separate A/B part rows. Keeping
    // the destroyed ship in `tracked` prevents the bar jumping back to 100% on a kill.
    const phaseHp = tracked.reduce((sum, entry) => sum + Math.max(0, entry.phaseHp), 0);
    const phaseMax = tracked.reduce((sum, entry) => sum + entry.phaseMax, 0);
    const ratio = phaseMax > 0 ? Math.max(0, phaseHp / phaseMax) : 0;
    if (Math.abs(ratio - this.lastBossRatio) > 0.001) {
      this.lastBossRatio = ratio;
      ($('boss-fill')).style.width = `${ratio * 100}%`;
      $('boss-fill').classList.toggle('critical', ratio < 0.3);
    }
    const name = world.bossKind === 'leviathan' ? '利维坦 LEVIATHAN' : world.bossKind === 'hive_lord' ? '蜂巢领主 HIVE LORD' : world.bossKind === 'twin' ? '双子无畏 TWIN DREADNOUGHT' : '无畏级 DREADNOUGHT';
    $('boss-name').textContent = name;
    $('boss-phase').textContent = tracked.length > 1 ? `剩余 ${active.length} / ${tracked.length}` : `PHASE ${boss.phase + 1}${boss.enraged ? ' · ENRAGED' : ''}`;
    $('boss-parts').innerHTML = tracked.flatMap((ship, shipIndex) => ship.parts.map((part) => {
      const alive = ship.alive && part.alive;
      const partRatio = alive ? Math.max(0, part.hp / part.maxHp) : 0;
      const label = tracked.length > 1 ? `${shipIndex === 0 ? 'A' : 'B'} · ${part.label}` : part.label;
      const status = !ship.alive ? '舰体已毁' : alive ? `${Math.ceil(part.hp)}/${Math.ceil(part.maxHp)}` : '已摧毁';
      return `<span class="${alive ? '' : 'dead'}"><b>${label}<small>${status}</small></b><i><em style="width:${partRatio * 100}%"></em></i></span>`;
    })).join('');
  }

  resetCombatUi(): void {
    this.floats.clear();
    this.hintTimer = 0;
    this.toastTimer = 0;
    this.banner.classList.add('hidden');
    this.lastHp = -1;
    this.buildSignature = '';
    $('upgrade-icons').innerHTML = '';
    $('control-hint').classList.remove('hidden');
    $('boss-bar').classList.add('hidden');
    this.hideUpgrades();
    this.hideEnding();
  }

  /** Project a world point through the live camera. */
  static makeProjector(camera: THREE.Camera, width: number, height: number): (x: number, z: number) => ScreenPoint | null {
    const vector = new THREE.Vector3();
    return (x: number, z: number) => {
      vector.set(x, 0.9, z).project(camera);
      if (vector.z > 1) return null;
      return { x: (vector.x * 0.5 + 0.5) * width, y: (-vector.y * 0.5 + 0.5) * height };
    };
  }
}
