import type { HeroId, Stats, Team } from './types';

// ---------------------------------------------------------------- map layout
// World units ~ metres. Azure base bottom-left (-x,+z), Crimson top-right (+x,-z).
// Mid road runs along x = -z. The Spirit River runs along x = z.
export const MAP_HALF = 60;
export const PLAY_HALF = 57; // walkable bound

export const BASE: Record<0 | 1, { x: number; z: number }> = {
  0: { x: -46, z: 46 },
  1: { x: 46, z: -46 },
};
export const FOUNTAIN: Record<0 | 1, { x: number; z: number; r: number }> = {
  0: { x: -51, z: 51, r: 7 },
  1: { x: 51, z: -51, r: 7 },
};

// Lane waypoints from Azure to Crimson; Crimson walks it reversed.
export const LANE: [number, number][] = [
  [-40, 40], [-30, 30], [-20, 20], [-10, 10], [0, 0], [10, -10], [20, -20], [30, -30], [40, -40],
];

export interface StructureDef { kind: 'tower' | 'core'; team: 0 | 1; x: number; z: number; name: string }
export const STRUCTURES: StructureDef[] = [
  { kind: 'tower', team: 0, x: -15, z: 15, name: 'Azure Outer Pagoda' },
  { kind: 'tower', team: 0, x: -28, z: 28, name: 'Azure Inner Pagoda' },
  { kind: 'core', team: 0, x: -40, z: 40, name: 'Azure Spirit Core' },
  { kind: 'tower', team: 1, x: 15, z: -15, name: 'Crimson Outer Pagoda' },
  { kind: 'tower', team: 1, x: 28, z: -28, name: 'Crimson Inner Pagoda' },
  { kind: 'core', team: 1, x: 40, z: -40, name: 'Crimson Spirit Core' },
];

export interface CampDef { id: number; kind: 'wolves' | 'boar' | 'moths'; x: number; z: number }
const HALF_CAMPS: Omit<CampDef, 'id'>[] = [
  { kind: 'wolves', x: -36, z: 6 },
  { kind: 'boar', x: -22, z: -6 },
  { kind: 'moths', x: 6, z: 34 },
  { kind: 'boar', x: -6, z: 22 },
];
export const CAMPS: CampDef[] = [
  ...HALF_CAMPS.map((c, i) => ({ ...c, id: i })),
  ...HALF_CAMPS.map((c, i) => ({ ...c, x: -c.x, z: -c.z, id: i + HALF_CAMPS.length })),
];

export const BOSS_PIT = { x: -25, z: -25 }; // Abyss Behemoth
export const TOAD_PIT = { x: 25, z: 25 }; // Golden Jade Toad

export interface Obstacle { x: number; z: number; r: number; kind: 'rock' | 'trees' | 'pillar' }
const HALF_OBS: Obstacle[] = [
  { x: -30, z: -2, r: 3.2, kind: 'rock' },
  { x: -42, z: -8, r: 4.0, kind: 'trees' },
  { x: -18, z: -33, r: 2.6, kind: 'rock' },
  { x: -33, z: -17, r: 2.6, kind: 'rock' },
  { x: -14, z: 4, r: 2.4, kind: 'trees' },
  { x: -4, z: 30, r: 3.0, kind: 'rock' },
  { x: 2, z: 44, r: 4.0, kind: 'trees' },
  { x: 16, z: 32, r: 2.8, kind: 'trees' },
  { x: -46, z: 16, r: 3.6, kind: 'trees' },
  { x: -16, z: 46, r: 3.6, kind: 'trees' },
  { x: -50, z: -24, r: 4.5, kind: 'trees' },
  { x: -24, z: 50, r: 4.5, kind: 'trees' },
  { x: -10, z: -46, r: 4.0, kind: 'trees' },
  { x: 46, z: 10, r: 4.0, kind: 'trees' },
  { x: -36, z: 22, r: 2.2, kind: 'pillar' },
  { x: -22, z: 36, r: 2.2, kind: 'pillar' },
];
export const OBSTACLES: Obstacle[] = [
  ...HALF_OBS,
  ...HALF_OBS.map((o) => ({ ...o, x: -o.x, z: -o.z })),
];

// Pill spawn spots (wilds), symmetric.
export const PILL_SPOTS: [number, number][] = [
  [-14, -14], [14, 14], [-38, -26], [38, 26], [-26, -38], [26, 38], [-8, 12], [8, -12], [0, 0],
];

// ---------------------------------------------------------------- realms
export const REALMS = ['Qi Condensation', 'Foundation Establishment', 'Golden Core', 'Nascent Soul'];
export const MAX_LEVEL = 12;
export function realmOf(level: number): number {
  return Math.min(REALMS.length - 1, Math.floor((level - 1) / 3));
}
export function xpToNext(level: number): number {
  return 80 + 60 * level;
}
export const ULT_LEVEL = 4;

// ---------------------------------------------------------------- heroes
export type AimType = 'dir' | 'point' | 'self';
export interface SkillDef {
  key: string;
  name: string;
  cd: number;
  range: number; // for AI + aim preview
  aim: AimType;
  radius?: number; // aim preview size
  width?: number;
  desc: string;
}

export interface HeroDef {
  id: HeroId;
  name: string;
  title: string;
  role: string;
  color: number; // primary robe colour
  accent: number;
  base: Stats;
  growth: { maxHp: number; atk: number; def: number };
  ranged: boolean;
  projectile: string;
  skills: [SkillDef, SkillDef, SkillDef, SkillDef]; // Q, E, R, Ult
  lore: string;
  difficulty: number;
}

const S = (o: Partial<Stats> & Pick<Stats, 'maxHp' | 'atk' | 'def' | 'moveSpeed' | 'atkRange' | 'atkSpeed'>): Stats => ({
  regen: 4,
  crit: 0.05,
  lifesteal: 0,
  cdr: 0,
  ...o,
});

export const HEROES: Record<HeroId, HeroDef> = {
  yun: {
    id: 'yun',
    name: 'Yun Shuang',
    title: 'Frost Sword Immortal',
    role: 'Swordsman · Bruiser',
    color: 0xdfeaf5,
    accent: 0x4fc3f7,
    base: S({ maxHp: 690, atk: 54, def: 25, moveSpeed: 7.4, atkRange: 2.8, atkSpeed: 1.15 }),
    growth: { maxHp: 95, atk: 5.5, def: 3.2 },
    ranged: false,
    projectile: '',
    difficulty: 2,
    lore: 'A wandering sword cultivator whose blade remembers every winter it has cut.',
    skills: [
      { key: 'Q', name: 'Frost Dash', cd: 7, range: 8, aim: 'dir', width: 2, desc: 'Dash forward, cutting through foes and chilling them (slow).' },
      { key: 'E', name: 'Sword Lotus', cd: 9, range: 4.5, aim: 'self', radius: 4.5, desc: 'Spin a lotus of blades around you, striking 3 times.' },
      { key: 'R', name: 'Flying Frost Blade', cd: 8, range: 15, aim: 'dir', width: 1.6, desc: 'Hurl a spirit sword that pierces every foe in a line.' },
      { key: 'F', name: 'Ten Thousand Swords Return', cd: 45, range: 12, aim: 'point', radius: 6, desc: 'ULTIMATE · A storm of swords falls on the target area.' },
    ],
  },
  lei: {
    id: 'lei',
    name: 'Lei Ze',
    title: 'Thunder Talisman Sage',
    role: 'Talisman Mage · Burst',
    color: 0x3d3270,
    accent: 0xffd54f,
    base: S({ maxHp: 500, atk: 46, def: 15, moveSpeed: 7.0, atkRange: 9, atkSpeed: 0.95 }),
    growth: { maxHp: 66, atk: 5, def: 2 },
    ranged: true,
    projectile: 'talisman',
    difficulty: 3,
    lore: 'He paints lightning onto paper and lets the sky finish the brushstroke.',
    skills: [
      { key: 'Q', name: 'Thunder Talisman', cd: 5, range: 16, aim: 'dir', width: 1.4, desc: 'Throw a talisman that bursts with thunder on the first foe hit.' },
      { key: 'E', name: 'Lightning Seal', cd: 10, range: 12, aim: 'point', radius: 3.6, desc: 'Draw a seal on the ground; lightning strikes and stuns.' },
      { key: 'R', name: 'Wind Step', cd: 12, range: 7, aim: 'dir', desc: 'Blink a short distance and raise a qi shield.' },
      { key: 'F', name: 'Heavenly Tribulation', cd: 50, range: 11, aim: 'self', radius: 11, desc: 'ULTIMATE · Call 7 tribulation bolts on nearby foes.' },
    ],
  },
  shi: {
    id: 'shi',
    name: 'Shi Gang',
    title: 'Stone Fist Monk',
    role: 'Iron Body · Tank',
    color: 0xd9822b,
    accent: 0xffe082,
    base: S({ maxHp: 840, atk: 48, def: 30, moveSpeed: 7.0, atkRange: 2.6, atkSpeed: 1.0, regen: 6 }),
    growth: { maxHp: 112, atk: 4.5, def: 4 },
    ranged: false,
    projectile: '',
    difficulty: 1,
    lore: 'Forty years beneath a waterfall made his skin harder than the cliff behind it.',
    skills: [
      { key: 'Q', name: 'Mountain Leap', cd: 9, range: 9, aim: 'point', radius: 3.6, desc: 'Leap to a spot; the landing quake stuns foes.' },
      { key: 'E', name: 'Golden Bell', cd: 12, range: 0, aim: 'self', desc: 'A golden bell shields you and halves damage taken.' },
      { key: 'R', name: "Lion's Roar", cd: 8, range: 5.5, aim: 'self', radius: 5.5, desc: 'Roar that knocks foes back and slows them.' },
      { key: 'F', name: 'Buddha Palm', cd: 55, range: 10, aim: 'point', radius: 5.2, desc: 'ULTIMATE · A colossal golden palm crushes the area.' },
    ],
  },
  hua: {
    id: 'hua',
    name: 'Hua Ying',
    title: 'Blood Lotus Archer',
    role: 'Bow Cultivator · Marksman',
    color: 0xb3203a,
    accent: 0xff8fb1,
    base: S({ maxHp: 560, atk: 61, def: 17, moveSpeed: 7.3, atkRange: 10, atkSpeed: 1.32 }),
    growth: { maxHp: 72, atk: 6.2, def: 2 },
    ranged: true,
    projectile: 'arrow',
    difficulty: 2,
    lore: 'Every arrow is a petal from the lotus that grew over her old sect.',
    skills: [
      { key: 'Q', name: 'Petal Volley', cd: 5, range: 13, aim: 'dir', width: 3, desc: 'Fire three spirit arrows in a fan.' },
      { key: 'E', name: 'Lotus Snare', cd: 11, range: 10, aim: 'point', radius: 2, desc: 'Plant a lotus trap that roots the first foe to step in.' },
      { key: 'R', name: 'Petal Drift', cd: 9, range: 6, aim: 'dir', desc: 'Drift away on petals; next arrow deals double damage.' },
      { key: 'F', name: 'Blood Lotus Bloom', cd: 50, range: 30, aim: 'dir', width: 2.6, desc: 'ULTIMATE · A giant arrow that pierces across the valley.' },
    ],
  },
};
export const HERO_IDS: HeroId[] = ['yun', 'lei', 'shi', 'hua'];

// Slot indices into Unit.cds
export const SLOT_Q = 1, SLOT_E = 2, SLOT_R = 3, SLOT_ULT = 4, SLOT_DODGE = 5, SLOT_PILL = 6, SLOT_RECALL = 7;
export const RECALL_TIME = 3;
export const DODGE_CD = 5;
export const PILL_CD = 25;

// ---------------------------------------------------------------- items
export interface ItemDef {
  id: string;
  name: string;
  cost: number;
  icon: string; // emoji-free glyph used by UI (single CJK-ish char drawn in a badge)
  desc: string;
  mods: Partial<Stats>;
  pct?: { atkSpeed?: number };
}
export const ITEMS: ItemDef[] = [
  { id: 'jade_edge', name: 'Jade Edge', cost: 450, icon: '刃', desc: '+20 Attack', mods: { atk: 20 } },
  { id: 'cloud_boots', name: 'Cloud-Step Boots', cost: 350, icon: '靴', desc: '+1.3 Move Speed', mods: { moveSpeed: 1.3 } },
  { id: 'turtle_robe', name: 'Turtle-Shell Robe', cost: 500, icon: '甲', desc: '+25 Defense, +160 HP', mods: { def: 25, maxHp: 160 } },
  { id: 'phoenix_feather', name: 'Phoenix Feather', cost: 700, icon: '羽', desc: '+22% Attack Speed, +12% Crit', mods: { crit: 0.12 }, pct: { atkSpeed: 0.22 } },
  { id: 'soul_lamp', name: 'Soul Lamp', cost: 650, icon: '灯', desc: '-15% Cooldowns, +120 HP', mods: { cdr: 0.15, maxHp: 120 } },
  { id: 'peach_charm', name: 'Immortal Peach Charm', cost: 900, icon: '桃', desc: '+420 HP, +8 HP/s', mods: { maxHp: 420, regen: 8 } },
  { id: 'dragon_blade', name: 'Dragon-Scale Blade', cost: 1150, icon: '龍', desc: '+42 Attack, +10% Lifesteal', mods: { atk: 42, lifesteal: 0.1 } },
  { id: 'heaven_mirror', name: 'Heaven-Piercing Mirror', cost: 1000, icon: '鏡', desc: '+28 Attack, -12% Cooldowns, +8% Crit', mods: { atk: 28, cdr: 0.12, crit: 0.08 } },
];
export const MAX_ITEMS = 6;
export const itemById = (id: string) => ITEMS.find((i) => i.id === id)!;

// AI build orders per hero
export const BUILDS: Record<HeroId, string[]> = {
  yun: ['jade_edge', 'cloud_boots', 'dragon_blade', 'turtle_robe', 'phoenix_feather', 'peach_charm'],
  lei: ['soul_lamp', 'cloud_boots', 'heaven_mirror', 'jade_edge', 'peach_charm', 'turtle_robe'],
  shi: ['turtle_robe', 'cloud_boots', 'peach_charm', 'soul_lamp', 'jade_edge', 'dragon_blade'],
  hua: ['jade_edge', 'phoenix_feather', 'cloud_boots', 'dragon_blade', 'heaven_mirror', 'turtle_robe'],
};

// ---------------------------------------------------------------- neutral units
export interface NeutralDef {
  name: string;
  variant: string;
  hp: number;
  atk: number;
  def: number;
  range: number;
  atkSpeed: number;
  speed: number;
  radius: number;
  xp: number;
  gold: number;
}
export const NEUTRALS: Record<string, NeutralDef> = {
  wolf: { name: 'Ash Wolf', variant: 'wolf', hp: 360, atk: 22, def: 8, range: 2, atkSpeed: 1.1, speed: 6.5, radius: 0.8, xp: 38, gold: 32 },
  boar: { name: 'Iron-Tusk Boar', variant: 'boar', hp: 1100, atk: 44, def: 18, range: 2.6, atkSpeed: 0.8, speed: 5.5, radius: 1.4, xp: 95, gold: 80 },
  moth: { name: 'Spirit Moth', variant: 'moth', hp: 260, atk: 18, def: 4, range: 5, atkSpeed: 0.9, speed: 6, radius: 0.7, xp: 30, gold: 26 },
  behemoth: { name: 'Abyss Behemoth', variant: 'behemoth', hp: 7000, atk: 120, def: 35, range: 4.5, atkSpeed: 0.6, speed: 4.5, radius: 3, xp: 420, gold: 250 },
  toad: { name: 'Golden Jade Toad', variant: 'toad', hp: 3600, atk: 70, def: 25, range: 4, atkSpeed: 0.7, speed: 4, radius: 2.4, xp: 260, gold: 200 },
  minion_melee: { name: 'Paper Puppet', variant: 'puppet', hp: 300, atk: 20, def: 6, range: 2, atkSpeed: 0.9, speed: 5.2, radius: 0.7, xp: 26, gold: 20 },
  minion_ranged: { name: 'Lantern Puppet', variant: 'lantern', hp: 220, atk: 28, def: 3, range: 6.5, atkSpeed: 0.8, speed: 5.2, radius: 0.7, xp: 24, gold: 22 },
};

export const MATCH_DURATION = 600;
export const WAVE_INTERVAL = 30;
export const FIRST_WAVE = 8;
export const BOSS_TIMES = [180, 420]; // elapsed seconds (7:00 and 3:00 remaining)
export const TOAD_RESPAWN = 120;
export const CAMP_RESPAWN = 55;
export const PILL_INTERVAL = 40;
export const QUEST_TARGET = 20;
export const QUEST_REWARD = 600;
export const DRAGON_QI_DURATION = 90;

export function teamName(t: Team | -1): string {
  return t === 0 ? 'Azure Sect' : t === 1 ? 'Crimson Sect' : 'Wilds';
}
