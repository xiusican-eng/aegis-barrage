/**
 * Single source of truth for every gameplay number.
 * sim / render / UI / audit all read from here — no hardcoded balance elsewhere.
 */

export const CONFIG = {
  fixedStep: 1 / 60,
  /** Global dial used by the balance pass (kept here so every module sees one value). */
  hpInflation: 1.5,
  camera: { fov: 50, pitch: 65, distance: 46, near: 0.1, far: 300 },
  arena: {
    /** Fraction of the projected half-width the player may reach (full hull safety). */
    xFraction: 0.91,
    /** Screen-space Y limits: top HUD 8%, bottom hull/exhaust safety. */
    topScreen: 0.08,
    bottomScreen: 0.93,
  },
  player: {
    hp: 100,
    speed: 22,
    precisionSpeed: 9,
    acceleration: 150,
    deceleration: 180,
    radius: 0.6,
    fireRate: 6.5,
    damage: 8,
    bulletSpeed: 70,
    bulletRadius: 0.2,
    invulnerability: 0.45,
    magnetRadius: 3,
    grazeRadius: 1.6,
    contactDamage: 15,
    muzzleX: 0.623,
    muzzleZ: -0.95,
    startZ: 12,
    startX: 0,
  },
  caps: {
    enemies: 40,
    bossBullets: 60,
    enemyBullets: 400,
    playerBullets: 160,
    missiles: 40,
    drops: 160,
    allies: 4,
    particles: 600,
  },
  /**
   * Salvage bounty per act. Later acts pay more per kill so a player whose DPS lags
   * behind the HP curve still keeps upgrading — this removes the "one bad wave and you
   * can never catch up" death spiral without giving idle players anything.
   */
  salvageBounty: [1.3, 1.4, 1.55, 1.7] as const,
  drops: {
    driftSpeed: 5,
    lifetime: 7.5,
    magnetSpeed: 18,
    pickupRadius: 0.95,
    grazeCooldown: 0.1,
  },
  scoring: { kill: 10, graze: 5, smallBoss: 2000, leviathan: 10000 },
  upgradeCost: (level: number): number => Math.ceil(10 + 1.2 * level),
  bossLeaveTimeout: 90,
  actNames: ['I · 前哨接触', 'II · 破碎带', 'III · 虚空跃迁', 'IV · 旗舰防线'] as const,
  actPulse: [
    { enemy: [8, 16], bullets: [40, 80] },
    { enemy: [14, 22], bullets: [80, 160] },
    { enemy: [18, 26], bullets: [150, 260] },
    { enemy: [22, 32], bullets: [220, 350] },
  ] as const,
} as const;

export type Difficulty = 'easy' | 'standard' | 'hard';

export interface DifficultyDef {
  label: string;
  playerHp: number;
  enemyHp: number;
  bossHp: number;
  enemyBulletDamage: number;
  /** Pure numeric difficulty dials; spawn tables and wave counts stay identical. */
  enemyMoveSpeed: number;
  enemyBulletSpeed: number;
  /** Fraction of incoming damage the enemy hull ignores (hard only). */
  enemyArmor: number;
  playerTaken: number;
  targetWin: [number, number];
}

export const DIFFICULTY: Record<Difficulty, DifficultyDef> = {
  easy: {
    label: '巡航 CRUISE',
    playerHp: 120,
    // A 34 HP Wasp at 0.85 needed multiple volleys even on Cruise. At 0.45 its
    // 15.3 HP falls to one 2×8 volley, while larger targets still take focused fire.
    enemyHp: 0.45,
    bossHp: 1,
    enemyBulletDamage: 4,
    enemyMoveSpeed: 0.72,
    enemyBulletSpeed: 0.68,
    enemyArmor: 0,
    playerTaken: 0.9,
    targetWin: [0.75, 0.95],
  },
  standard: {
    label: '标准 STANDARD',
    playerHp: 100,
    enemyHp: 1,
    bossHp: 1,
    enemyBulletDamage: 5.6,
    enemyMoveSpeed: 1,
    enemyBulletSpeed: 1,
    enemyArmor: 0,
    playerTaken: 1,
    targetWin: [0.4, 0.65],
  },
  hard: {
    label: '炼狱 INFERNO',
    playerHp: 90,
    enemyHp: 1.18,
    bossHp: 1.14,
    enemyBulletDamage: 5.9,
    enemyMoveSpeed: 1,
    enemyBulletSpeed: 1,
    enemyArmor: 0.03,
    playerTaken: 1.02,
    targetWin: [0.1, 0.3],
  },
};

/* ------------------------------------------------------------------ */
/* Enemies                                                             */
/* ------------------------------------------------------------------ */

export type EnemyKind =
  | 'wasp'
  | 'razor'
  | 'pod'
  | 'lancer'
  | 'manta'
  | 'crab'
  | 'wraith'
  | 'carrier'
  | 'sower'
  | 'helix'
  | 'serpent'
  | 'bulwark';

export type EnemyWeapon =
  | 'aimed'
  | 'ring'
  | 'fan'
  | 'burst'
  | 'beam'
  | 'spiral'
  | 'mine'
  | 'carrier'
  | 'bulwark'
  | 'serpent';

export type EnemyMove = 'sine' | 'dash' | 'hover' | 'straight' | 'zigzag' | 'spin' | 'serpent' | 'slow';

export interface EnemyDef {
  kind: EnemyKind;
  name: string;
  hp: number;
  speed: number;
  radius: number;
  size: number;
  materials: number;
  /** First-shot delay once fully on screen. */
  delay: number;
  interval: number;
  weapon: EnemyWeapon;
  move: EnemyMove;
  muzzle: number;
  /** Targeted fire needs enemy to be inside this z (hover/straight). */
  holdZ?: number;
  tier: 'S' | 'M' | 'L';
}

export const ENEMY_DEFS: Record<EnemyKind, EnemyDef> = {
  wasp: {
    kind: 'wasp', name: '蜂群无人机', hp: 34, speed: 10, radius: 0.75, size: 1.6, materials: 1,
    delay: 0.3, interval: 1.2, weapon: 'aimed', move: 'sine', muzzle: 0.69, tier: 'S',
  },
  razor: {
    kind: 'razor', name: '刀锋截击机', hp: 76, speed: 24, radius: 1.15, size: 2.8, materials: 2,
    delay: 0.35, interval: 1.6, weapon: 'burst', move: 'dash', muzzle: 0.888, tier: 'M',
  },
  pod: {
    kind: 'pod', name: '浮游炮台', hp: 118, speed: 7, radius: 1.1, size: 2.6, materials: 3,
    delay: 0.4, interval: 2, weapon: 'ring', move: 'hover', muzzle: 1.2, holdZ: -8, tier: 'M',
  },
  lancer: {
    kind: 'lancer', name: '长枪巡防机', hp: 150, speed: 9, radius: 1.3, size: 3.2, materials: 3,
    delay: 0.5, interval: 3, weapon: 'beam', move: 'straight', muzzle: 1.6, tier: 'M',
  },
  manta: {
    kind: 'manta', name: '蝠鲼轰炸机', hp: 196, speed: 6, radius: 1.4, size: 3.4, materials: 3,
    delay: 0.45, interval: 2.2, weapon: 'fan', move: 'slow', muzzle: 1.078, tier: 'M',
  },
  crab: {
    kind: 'crab', name: '铁蟹重炮机', hp: 300, speed: 4, radius: 1.35, size: 3, materials: 4,
    delay: 0.5, interval: 1.4, weapon: 'fan', move: 'slow', muzzle: 0.986, tier: 'M',
  },
  wraith: {
    kind: 'wraith', name: '幽灵相位机', hp: 92, speed: 14, radius: 0.9, size: 2.2, materials: 2,
    delay: 0.3, interval: 0.9, weapon: 'aimed', move: 'zigzag', muzzle: 0.698, tier: 'M',
  },
  carrier: {
    kind: 'carrier', name: '蜂巢母舰', hp: 760, speed: 5, radius: 2.6, size: 5.2, materials: 8,
    delay: 0.5, interval: 2, weapon: 'carrier', move: 'slow', muzzle: 1.79, tier: 'L',
  },
  sower: {
    kind: 'sower', name: '布雷舰', hp: 168, speed: 8, radius: 1.2, size: 2.8, materials: 3,
    delay: 0.5, interval: 1.8, weapon: 'mine', move: 'straight', muzzle: 0.888, tier: 'M',
  },
  helix: {
    kind: 'helix', name: '双螺旋机', hp: 180, speed: 7, radius: 1.2, size: 2.8, materials: 3,
    delay: 0.4, interval: 0.3, weapon: 'spiral', move: 'spin', muzzle: 1.03, tier: 'M',
  },
  serpent: {
    kind: 'serpent', name: '蛇形装甲舰', hp: 640, speed: 9, radius: 2.1, size: 7.5, materials: 8,
    delay: 0.4, interval: 0.5, weapon: 'serpent', move: 'serpent', muzzle: 3.7, tier: 'L',
  },
  bulwark: {
    kind: 'bulwark', name: '盾卫舰', hp: 110, speed: 6, radius: 1.5, size: 3, materials: 4,
    delay: 0.4, interval: 1.3, weapon: 'bulwark', move: 'slow', muzzle: 1.12, tier: 'M',
  },
};

export const ENEMY_ORDER: EnemyKind[] = [
  'wasp', 'razor', 'pod', 'lancer', 'manta', 'crab',
  'wraith', 'carrier', 'sower', 'helix', 'serpent', 'bulwark',
];

export type VariantKind = 'standard' | 'mk2' | 'elite' | 'heavy';

export interface VariantDef {
  label: string;
  hpMult: number;
  sizeMult: number;
  materialsMult: number;
  extraShots: number;
  deathBloom: boolean;
  color: number;
  emissive: number;
}

export const VARIANTS: Record<VariantKind, VariantDef> = {
  standard: { label: '标准型', hpMult: 1, sizeMult: 1, materialsMult: 1, extraShots: 0, deathBloom: false, color: 0xffffff, emissive: 0xffffff },
  mk2: { label: 'Mk.II', hpMult: 1.6, sizeMult: 1.15, materialsMult: 1, extraShots: 1, deathBloom: false, color: 0xa8b4c8, emissive: 0xfff3e0 },
  elite: { label: '精英型', hpMult: 4, sizeMult: 1.35, materialsMult: 4, extraShots: 0, deathBloom: true, color: 0x6a3f8f, emissive: 0xff3bd4 },
  // PRD §3.2 gives Hornet / Raptor a fixed HP and no material bonus. Paying 3× salvage
  // for a unit that melts in a few volleys inflated the late-game economy enough to push
  // standard win rate past its 40–65% band, so heavies now inherit the standard payout.
  heavy: { label: '重型衍生', hpMult: 3.3, sizeMult: 1.4, materialsMult: 1, extraShots: 2, deathBloom: false, color: 0x8a3020, emissive: 0xff6a32 },
};

export const ACT_TINT = [0xff5a4a, 0xff8a3d, 0xa56bff, 0xffcf6a] as const;

/** Heavy derivatives existing in the roster (Wasp→Hornet, Razor→Raptor). */
export const HEAVY_KINDS: Partial<Record<EnemyKind, { name: string; hp: number }>> = {
  wasp: { name: '大黄蜂 Hornet', hp: 78 },
  razor: { name: '猛禽 Raptor', hp: 150 },
};

/* ------------------------------------------------------------------ */
/* Bosses                                                             */
/* ------------------------------------------------------------------ */

export type BossKind = 'dreadnought' | 'hive_lord' | 'twin' | 'leviathan';

export interface BossPartDef {
  key: string;
  label: string;
  hp: number;
  x: number;
  z: number;
  radius: number;
  materials: number;
  /** Visual node name inside the GLB. */
  node: string;
}

export interface BossPhaseDef {
  hp: number;
  label: string;
}

export interface BossDef {
  kind: BossKind;
  name: string;
  model: string;
  size: number;
  phases: BossPhaseDef[];
  parts: BossPartDef[];
  materials: number;
  score: number;
  turretFan?: { count: number; spread: number; speed: number; interval: number };
  ringCount?: number;
  ringInterval?: number;
  wallCount?: number;
  spawnInterval?: number;
  enrageAt: number;
  coreGuard?: number;
}

export const BOSS_DEFS: Record<BossKind, BossDef> = {
  dreadnought: {
    kind: 'dreadnought',
    name: '无畏级',
    model: 'dreadnought',
    size: 7,
    phases: [{ hp: 13000, label: '舰体' }],
    parts: [
      { key: 'turret_L', label: '左炮塔', hp: 600, x: -1.85, z: -0.15, radius: 0.9, materials: 4, node: 'turret_L' },
      { key: 'turret_R', label: '右炮塔', hp: 600, x: 1.85, z: -0.15, radius: 0.9, materials: 4, node: 'turret_R' },
    ],
    materials: 12,
    score: 2000,
    turretFan: { count: 5, spread: 0.16, speed: 24, interval: 1.2 },
    wallCount: 24,
    enrageAt: 0,
  },
  hive_lord: {
    kind: 'hive_lord',
    name: '蜂巢领主',
    model: 'hive_lord',
    size: 7.5,
    phases: [{ hp: 20000, label: '核心' }],
    parts: [
      { key: 'node_1', label: '护盾节点 I', hp: 800, x: 1.591, z: -1.5203, radius: 1.25, materials: 3, node: 'shield_node_01' },
      { key: 'node_2', label: '护盾节点 II', hp: 800, x: -1.591, z: -1.5203, radius: 1.25, materials: 3, node: 'shield_node_02' },
      { key: 'node_3', label: '护盾节点 III', hp: 800, x: -1.591, z: 1.5203, radius: 1.25, materials: 3, node: 'shield_node_03' },
      { key: 'node_4', label: '护盾节点 IV', hp: 800, x: 1.591, z: 1.5203, radius: 1.25, materials: 3, node: 'shield_node_04' },
    ],
    materials: 12,
    score: 2000,
    ringCount: 16,
    ringInterval: 2,
    spawnInterval: 4,
    enrageAt: 0,
    /** Fraction of damage the core still takes while shield nodes are alive. */
    coreGuard: 0.35,
  },
  twin: {
    kind: 'twin',
    name: '双子无畏',
    model: 'dreadnought',
    size: 7,
    phases: [{ hp: 42000, label: '舰体' }],
    parts: [
      { key: 'turret_L', label: '左炮塔', hp: 800, x: -1.85, z: -0.15, radius: 0.9, materials: 4, node: 'turret_L' },
      { key: 'turret_R', label: '右炮塔', hp: 800, x: 1.85, z: -0.15, radius: 0.9, materials: 4, node: 'turret_R' },
    ],
    materials: 14,
    score: 2000,
    turretFan: { count: 5, spread: 0.16, speed: 26, interval: 1.4 },
    wallCount: 20,
    enrageAt: 0,
  },
  leviathan: {
    kind: 'leviathan',
    name: '利维坦',
    model: 'leviathan',
    size: 20,
    phases: [
      { hp: 62000, label: 'P1 · 外层装甲' },
      { hp: 42000, label: 'P2 · 棱晶舱' },
      { hp: 32000, label: 'P3 · 核心' },
    ],
    parts: [
      { key: 'turret_FL', label: '前左炮塔', hp: 1500, x: -3.15, z: -4.15, radius: 1.3, materials: 4, node: 'turret_FL' },
      { key: 'turret_FR', label: '前右炮塔', hp: 1500, x: 3.15, z: -4.15, radius: 1.3, materials: 4, node: 'turret_FR' },
      { key: 'turret_AL', label: '后左炮塔', hp: 1500, x: -4.35, z: 3.45, radius: 1.3, materials: 4, node: 'turret_AL' },
      { key: 'turret_AR', label: '后右炮塔', hp: 1500, x: 4.35, z: 3.45, radius: 1.3, materials: 4, node: 'turret_AR' },
    ],
    materials: 20,
    score: 10000,
    turretFan: { count: 3, spread: 0.15, speed: 26, interval: 1.5 },
    ringCount: 24,
    ringInterval: 2.2,
    spawnInterval: 6,
    enrageAt: 0.15,
  },
};

/* ------------------------------------------------------------------ */
/* Upgrades (13 cards)                                                */
/* ------------------------------------------------------------------ */

export type UpgradeId =
  | 'rapidfire'
  | 'branch'
  | 'crit'
  | 'pierce'
  | 'highEnergy'
  | 'missiles'
  | 'wingman'
  | 'armor'
  | 'repair'
  | 'vector'
  | 'magnet'
  | 'pulse'
  | 'reclaim';

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  en: string;
  icon: string;
  family: 'offense' | 'defense' | 'utility';
  max: number;
  text: string;
  /** Human-readable first-trigger guarantee, mirrored by an automated test. */
  firstTrigger: string;
}

export const UPGRADE_DEFS: Record<UpgradeId, UpgradeDef> = {
  rapidfire: {
    id: 'rapidfire', name: '速射超载', en: 'RAPID OVERLOAD', icon: '⌁', family: 'offense', max: 5,
    text: '射速 +14%\n炮口闪光节奏肉眼变快。', firstTrigger: '下一轮齐射即生效',
  },
  branch: {
    id: 'branch', name: '分支炮', en: 'SPLIT CANNON', icon: '⋔', family: 'offense', max: 3,
    text: '+2 路弹流（平行 → ±10° → ±20°）\n新增弹流造成 70% 伤害。', firstTrigger: '下一轮齐射即出现',
  },
  crit: {
    id: 'crit', name: '暴击核心', en: 'CRIT CORE', icon: '✦', family: 'offense', max: 5,
    text: '暴击率 +9%，暴击伤害 2.0×\n黄白火花与放大飘字。', firstTrigger: '立即',
  },
  pierce: {
    id: 'pierce', name: '穿甲弹头', en: 'PIERCE ROUNDS', icon: '➤', family: 'offense', max: 2,
    text: '穿透 +1，伤害 +8%\n弹体变长变白。', firstTrigger: '立即',
  },
  highEnergy: {
    id: 'highEnergy', name: '高能弹头', en: 'HIGH ENERGY', icon: '◇', family: 'offense', max: 5,
    text: '伤害 +16%\n弹体变粗，青色光晕。', firstTrigger: '立即',
  },
  missiles: {
    id: 'missiles', name: '追踪导弹巢', en: 'MISSILE NEST', icon: '⌇', family: 'offense', max: 4,
    text: '每 2.2 s 发射 N 枚追踪导弹\n单枚 45 伤，2.5 m 溅射 50%。', firstTrigger: '关闭卡片后 ≤0.35 s 首射',
  },
  wingman: {
    id: 'wingman', name: '环绕僚机', en: 'WINGMAN', icon: '⌬', family: 'defense', max: 4,
    text: '+1 架环绕僚机，每 0.8 s 射击\n拦截 1 发敌弹后损毁，6 s 重生。', firstTrigger: '关闭卡片后 ≤0.35 s 入场',
  },
  armor: {
    id: 'armor', name: '复合装甲', en: 'COMPOSITE ARMOR', icon: '▤', family: 'defense', max: 4,
    text: '最大耐久 +20 并回复 20\n承伤 −6%（乘法叠加）。', firstTrigger: '立即',
  },
  repair: {
    id: 'repair', name: '纳米修复', en: 'NANO REPAIR', icon: '✚', family: 'defense', max: 99,
    text: '回复 35% 最大耐久\n仅耐久 <70% 时进入卡池。', firstTrigger: '立即',
  },
  vector: {
    id: 'vector', name: '矢量引擎', en: 'VECTOR ENGINE', icon: '≫', family: 'utility', max: 3,
    text: '移速 +12%，无敌帧 +0.05 s\n尾焰变长，压坡更利落。', firstTrigger: '立即',
  },
  magnet: {
    id: 'magnet', name: '牵引磁场', en: 'TRACTOR FIELD', icon: '◎', family: 'utility', max: 2,
    text: '磁吸半径 +2.5 m\n舰体周围淡金色光环。', firstTrigger: '立即',
  },
  pulse: {
    id: 'pulse', name: '脉冲冲击环', en: 'PULSE RING', icon: '◉', family: 'defense', max: 2,
    text: '每 8 s 释放冲击环（6 m，+3 m/层）\n清除敌弹并对敌 30 伤。', firstTrigger: '关闭卡片后 ≤0.35 s 首放',
  },
  reclaim: {
    id: 'reclaim', name: '回收协议', en: 'RECLAIM PROTOCOL', icon: '⟁', family: 'utility', max: 2,
    text: '晶体存活 +3 s、漂移速度 −40%\n大幅降低上前抢料的风险。', firstTrigger: '立即',
  },
};

export const UPGRADE_ORDER: UpgradeId[] = [
  'rapidfire', 'branch', 'crit', 'pierce', 'highEnergy', 'missiles',
  'wingman', 'armor', 'repair', 'vector', 'magnet', 'pulse', 'reclaim',
];

export const UPGRADE_TUNING = {
  branch: { damage: 0.7, offsets: [1.3, 0, 0], angles: [0, 10, 20] },
  crit: { chance: 0.09, multiplier: 2 },
  pierce: { damage: 0.08 },
  highEnergy: { damage: 0.16 },
  missiles: { interval: 2.2, damage: 45, splash: 2.5, splashRatio: 0.5, turnRate: 240, speed: 46, range: 50 },
  wingman: { orbitRadius: 2.6, orbitSpeed: 1.4, fireInterval: 0.8, damage: 6, interceptRadius: 0.8, respawn: 6 },
  armor: { maxHp: 20, heal: 20, taken: 0.94 },
  repair: { ratio: 0.35, threshold: 0.7, lowHpWeight: 3 },
  vector: { speed: 0.12, invulnerable: 0.05 },
  magnet: { radius: 2.5 },
  pulse: { interval: 8, radius: 6, radiusPerLayer: 3, damage: 30 },
  reclaim: { lifetime: 3, drift: 0.4 },
} as const;

/* ------------------------------------------------------------------ */
/* Enemy tuning shared by weapons                                     */
/* ------------------------------------------------------------------ */

export const WEAPON_TUNING = {
  aimed: { speed: 26, radius: 0.28, shape: 'diamond' as const },
  burst: { speed: 30, radius: 0.26, shape: 'diamond' as const, count: 3, gap: 0.12 },
  ring: { speed: 16, radius: 0.34, shape: 'orb' as const, count: 10 },
  fan: { speed: 13, radius: 0.34, shape: 'orb' as const, count: 5, spread: 0.22 },
  beam: { length: 40, width: 0.8, duration: 0.25, warning: 0.7, damage: 10 },
  spiral: { speed: 15, radius: 0.28, shape: 'orb' as const, perVolley: 2, step: (17 * Math.PI) / 180 },
  mine: { drift: 6, armDelay: 1.2, triggerRadius: 4, shards: 8, shardSpeed: 18, damage: 10 },
  carrier: { spawnCount: 4, spawnCap: 8, aimedCount: 2 },
  bulwark: { podHp: 60, podX: 1.18, damageReduction: 0.8 },
  serpent: { tailCount: 3, tailSpeed: 11, beamInterval: 3 },
  crab: { plasmaEvery: 4, plasmaSpeed: 10, plasmaDamage: 12 },
} as const;

export const TIMELINE_ACTS: { start: number; end: number }[] = [
  { start: 0, end: 210 },
  { start: 210, end: 570 },
  { start: 570, end: 990 },
  { start: 990, end: 2400 },
];

export function actAt(time: number): number {
  if (time < 210) return 0;
  if (time < 570) return 1;
  if (time < 990) return 2;
  return 3;
}

export interface TimelineEvent {
  t: number;
  kind: 'wave' | 'elite' | 'boss' | 'env' | 'clear' | 'alarm' | 'mk2';
  /** Formation / enemy kind(s). */
  enemies?: EnemyKind[];
  count?: number;
  formation?: 'line' | 'v' | 'column' | 'sides' | 'leftCurve' | 'rightColumn';
  boss?: BossKind;
  env?: 'asteroids' | 'asteroidRain' | 'gravity' | 'gates' | 'wall';
  message?: string;
}

/** Scripted beats from PRD §3.4. Ambient filler runs between them. */
export const TIMELINE: TimelineEvent[] = [
  { t: 2, kind: 'wave', enemies: ['wasp'], count: 8, formation: 'leftCurve', message: '敌机接近 · 保持机动' },
  { t: 10, kind: 'wave', enemies: ['razor'], count: 6, formation: 'rightColumn' },
  { t: 25, kind: 'alarm', message: '首次强化可用' },
  { t: 40, kind: 'wave', enemies: ['pod'], count: 2, formation: 'line' },
  { t: 65, kind: 'wave', enemies: ['lancer'], count: 3, formation: 'line' },
  { t: 95, kind: 'wave', enemies: ['wasp'], count: 8, formation: 'sides' },
  { t: 130, kind: 'wave', enemies: ['wraith'], count: 4, formation: 'sides', message: '幽灵相位机 · 横穿' },
  { t: 165, kind: 'wave', enemies: ['manta'], count: 2, formation: 'line' },
  { t: 200, kind: 'elite', enemies: ['razor'], count: 1, message: '⚠ 精英单位' },
  { t: 215, kind: 'env', env: 'asteroids', message: '小行星带 · 注意岩体' },
  { t: 235, kind: 'wave', enemies: ['sower'], count: 2, formation: 'line' },
  { t: 260, kind: 'wave', enemies: ['manta', 'lancer'], count: 4, formation: 'line' },
  { t: 300, kind: 'boss', boss: 'dreadnought', message: '⚠ 无畏级来袭' },
  { t: 350, kind: 'wave', enemies: ['helix'], count: 2, formation: 'sides' },
  { t: 390, kind: 'wave', enemies: ['crab'], count: 2, formation: 'line' },
  { t: 420, kind: 'env', env: 'asteroidRain', message: '陨石雨' },
  { t: 450, kind: 'elite', enemies: ['manta'], count: 1 },
  { t: 480, kind: 'env', env: 'gravity', message: '重力井 · 走位受阻' },
  { t: 495, kind: 'wave', enemies: ['serpent'], count: 1, formation: 'line' },
  { t: 520, kind: 'wave', enemies: ['wraith'], count: 5, formation: 'sides' },
  { t: 555, kind: 'env', env: 'gates', message: '跃迁门开启' },
  { t: 585, kind: 'wave', enemies: ['bulwark'], count: 2, formation: 'line' },
  { t: 610, kind: 'wave', enemies: ['carrier'], count: 1, formation: 'line' },
  { t: 620, kind: 'mk2', message: 'Mk.II 改进型出现' },
  { t: 660, kind: 'boss', boss: 'hive_lord', message: '⚠ 蜂巢领主来袭' },
  { t: 720, kind: 'wave', enemies: ['carrier', 'serpent'], count: 3, formation: 'line' },
  { t: 735, kind: 'env', env: 'gravity' },
  { t: 780, kind: 'env', env: 'wall', message: '⚠ 弹幕墙' },
  { t: 810, kind: 'elite', enemies: ['crab'], count: 1 },
  { t: 840, kind: 'wave', enemies: ['helix', 'sower'], count: 4, formation: 'sides' },
  { t: 870, kind: 'wave', enemies: ['lancer', 'bulwark'], count: 4, formation: 'line' },
  { t: 900, kind: 'wave', enemies: ['carrier'], count: 2, formation: 'sides' },
  { t: 930, kind: 'wave', enemies: ['serpent'], count: 2, formation: 'line' },
  { t: 960, kind: 'boss', boss: 'twin', message: '⚠ 双子无畏来袭' },
  { t: 1010, kind: 'wave', enemies: ['bulwark', 'serpent', 'carrier'], count: 7, formation: 'line' },
  { t: 1050, kind: 'env', env: 'wall', message: '⚠ 弹幕墙' },
  { t: 1080, kind: 'elite', enemies: ['carrier'], count: 1 },
  { t: 1110, kind: 'wave', enemies: ['crab', 'lancer', 'manta'], count: 6, formation: 'line' },
  { t: 1140, kind: 'clear', message: '残敌撤离 · 旗舰警报' },
  { t: 1200, kind: 'boss', boss: 'leviathan', message: '⚠⚠ 利维坦 · 最终决战' },
];

/** Ambient wave cadence (seconds) by act; keeps density even between scripted beats. */
export const AMBIENT_CADENCE: [number, number][] = [
  [4.2, 5.6],
  [3.4, 4.6],
  [2.8, 3.8],
  [2.2, 3.2],
];

export const AMBIENT_POOLS: EnemyKind[][] = [
  ['wasp', 'wasp', 'razor', 'pod', 'wraith'],
  ['razor', 'manta', 'pod', 'wraith', 'sower', 'lancer', 'wasp'],
  ['helix', 'crab', 'wraith', 'bulwark', 'manta', 'sower', 'lancer'],
  ['crab', 'helix', 'bulwark', 'serpent', 'carrier', 'manta', 'lancer', 'wraith'],
];

export const ENVIRONMENT = {
  asteroidHp: 60,
  asteroidDamage: 15,
  asteroidSpeed: [10, 14] as [number, number],
  asteroidMaterials: 1,
  gravityRadius: 8,
  /** PRD §3.6: 4 m/s² inward pull inside the 8 m swirl. */
  gravityForce: 4,
  /** Cap on the accumulated gravitational velocity so a well never slingshots you. */
  gravityTerminal: 7,
  gravityDrift: 3,
  gateX: 30,
  gateInterval: 4,
  wallCount: 24,
  wallGap: 3,
  wallSpeed: 14,
  wallWarning: 1,
} as const;

export const PALETTE = {
  friendly: 0x37d6ff,
  friendlyBullet: 0x65dfff,
  missile: 0x7dff5a,
  gold: 0xffc857,
  enemyAimed: 0xff7a32,
  enemyRing: 0xff3bd4,
  enemyPlasma: 0xb14dff,
  enemyBeam: 0xff2a3c,
  elite: 0xff3bd4,
} as const;
