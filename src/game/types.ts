// Pure game-logic types. No three.js / DOM imports anywhere under src/game.

export type Team = 0 | 1 | 2; // 0 = Azure (player side), 1 = Crimson, 2 = neutral
export const AZURE: Team = 0;
export const CRIMSON: Team = 1;
export const NEUTRAL: Team = 2;

export type UnitKind = 'hero' | 'minion' | 'beast' | 'boss' | 'tower' | 'core';

export type HeroId = 'yun' | 'lei' | 'shi' | 'hua';

export type StatusType =
  | 'stun'
  | 'slow'
  | 'root'
  | 'shield'
  | 'iframe'
  | 'dragonqi'
  | 'empower' // next basic attack bonus
  | 'haste'
  | 'dmgReduce'
  | 'regen';

export interface Status {
  type: StatusType;
  until: number; // match time (s)
  value: number;
  source?: number;
}

export interface Stats {
  maxHp: number;
  atk: number;
  def: number;
  moveSpeed: number; // units / s
  atkRange: number;
  atkSpeed: number; // attacks / s
  regen: number; // hp / s
  crit: number; // 0..1
  lifesteal: number; // 0..1
  cdr: number; // 0..0.4
}

export type AnimState = 'idle' | 'run' | 'attack' | 'cast' | 'dodge' | 'dead' | 'ult';

export interface Dash {
  tx: number;
  tz: number;
  speed: number;
  hitIds: Set<number>;
  onHit?: (w: WorldLike, target: Unit) => void;
  onEnd?: (w: WorldLike) => void;
  arc?: number; // jump height for leaps
  startX: number;
  startZ: number;
}

export interface Unit {
  id: number;
  kind: UnitKind;
  team: Team;
  name: string;
  x: number;
  z: number;
  px: number; // previous position (render interpolation)
  pz: number;
  facing: number; // radians, 0 = +x
  radius: number;
  hp: number;
  base: Stats; // base stats before items/buffs
  stats: Stats; // effective stats (recomputed)
  alive: boolean;
  respawnAt: number;
  statuses: Status[];
  atkCd: number; // seconds until next basic attack
  anim: AnimState;
  animT: number; // time since anim state began
  animTag: string; // which skill / attack variant
  dash: Dash | null;
  lastHitBy: Map<number, number>; // attacker id -> time (for assists)
  // Hero fields
  heroId?: HeroId;
  level: number;
  xp: number;
  gold: number;
  kills: number;
  deaths: number;
  assists: number;
  cds: number[]; // [basic unused, q, e, r, ult, dodge, pill]
  items: string[];
  isPlayer: boolean;
  // Non-hero fields
  homeX: number;
  homeZ: number;
  campId: number; // beasts: camp index
  targetId: number; // current attack target
  laneIdx: number; // minions: waypoint index
  variant: string; // model variant
  xpValue: number;
  goldValue: number;
  dmgDealt: number;
  dmgTaken: number;
  beastKills: number;
  recallAt: number; // >0 while channelling recall
}

export interface Projectile {
  id: number;
  owner: number;
  team: Team;
  x: number;
  z: number;
  dx: number; // normalised direction
  dz: number;
  speed: number;
  range: number;
  traveled: number;
  radius: number;
  pierce: boolean;
  homing: number; // target id for homing (basic ranged attacks), -1 none
  hitIds: Set<number>;
  kind: string; // visual kind
  onHit: (w: WorldLike, target: Unit, p: Projectile) => void;
  alive: boolean;
}

export interface Zone {
  id: number;
  owner: number;
  team: Team;
  x: number;
  z: number;
  radius: number;
  kind: string; // visual kind
  delay: number; // seconds until first trigger
  interval: number; // re-trigger interval (0 = once)
  ticks: number; // remaining triggers
  life: number; // remaining lifetime
  age: number;
  followOwner: boolean;
  trap: boolean; // triggers on enemy contact instead of timer
  onTrigger: (w: WorldLike, z: Zone) => void;
  alive: boolean;
}

export interface Pickup {
  id: number;
  x: number;
  z: number;
  kind: 'pill';
  alive: boolean;
}

export type GameEvent =
  | { t: 'damage'; target: number; source: number; amount: number; crit: boolean; x: number; z: number; kind: string }
  | { t: 'heal'; target: number; amount: number; x: number; z: number }
  | { t: 'death'; unit: number; killer: number; x: number; z: number }
  | { t: 'kill'; killer: number; victim: number; assists: number[]; streak: number }
  | { t: 'levelup'; unit: number; level: number; realm: number; breakthrough: boolean }
  | { t: 'cast'; unit: number; slot: number; skill: string; x: number; z: number; tx: number; tz: number }
  | { t: 'basic'; unit: number; target: number; ranged: boolean }
  | { t: 'zone'; zone: number; kind: string; x: number; z: number; radius: number; phase: 'spawn' | 'trigger' | 'end' }
  | { t: 'projectile'; proj: number; kind: string; phase: 'spawn' | 'hit' | 'end'; x: number; z: number }
  | { t: 'announce'; text: string; sub?: string; team: Team | -1; style: 'info' | 'kill' | 'boss' | 'realm' | 'big' }
  | { t: 'feed'; text: string; team: Team | -1 }
  | { t: 'gold'; unit: number; amount: number; x: number; z: number }
  | { t: 'pickup'; unit: number; x: number; z: number }
  | { t: 'spawn'; unit: number }
  | { t: 'dodge'; unit: number }
  | { t: 'recall'; unit: number; phase: 'start' | 'cancel' | 'done' }
  | { t: 'shake'; amount: number }
  | { t: 'structure'; unit: number; destroyed: boolean };

export interface MatchState {
  time: number; // elapsed seconds
  duration: number;
  score: [number, number];
  over: boolean;
  winner: Team | -1;
  reason: string;
  bossNextAt: number[]; // remaining boss spawn times (elapsed)
  dragonQiTeam: Team | -1;
  dragonQiUntil: number;
  nextWaveAt: number;
  wave: number;
  nextPillAt: number;
  questKills: number; // player's beast kills
  questDone: boolean;
  firstBlood: boolean;
}

// Minimal interface skills use, implemented by World (avoids import cycles).
export interface WorldLike {
  time: number;
  units: Unit[];
  events: GameEvent[];
  rng: () => number;
  get(id: number): Unit | undefined;
  dealDamage(src: Unit, target: Unit, raw: number, kind?: string, opts?: { trueDmg?: boolean; noCrit?: boolean }): number;
  heal(target: Unit, amount: number): void;
  addStatus(u: Unit, type: StatusType, dur: number, value?: number, source?: number): void;
  spawnProjectile(p: Partial<Projectile> & { owner: number; x: number; z: number; dx: number; dz: number; onHit: Projectile['onHit'] }): Projectile;
  spawnZone(z: Partial<Zone> & { owner: number; x: number; z: number; radius: number; onTrigger: Zone['onTrigger'] }): Zone;
  enemiesInRadius(team: Team, x: number, z: number, r: number, includeStructures?: boolean): Unit[];
  enemiesInLine(team: Team, x: number, z: number, dx: number, dz: number, len: number, width: number): Unit[];
  knockback(u: Unit, fromX: number, fromZ: number, dist: number): void;
  clampToMap(x: number, z: number): [number, number];
}
