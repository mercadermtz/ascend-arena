import {
  BASE, BOSS_PIT, BOSS_TIMES, CAMPS, CAMP_RESPAWN, DODGE_CD, DRAGON_QI_DURATION, FIRST_WAVE, FOUNTAIN,
  HEROES, LANE, MATCH_DURATION, MAX_ITEMS, MAX_LEVEL, NEUTRALS, OBSTACLES, PILL_CD, PILL_INTERVAL, PILL_SPOTS,
  PLAY_HALF, QUEST_REWARD, RECALL_TIME, SLOT_RECALL, QUEST_TARGET, REALMS, SLOT_DODGE, SLOT_PILL, SLOT_ULT, STRUCTURES, TOAD_PIT, TOAD_RESPAWN,
  ULT_LEVEL, WAVE_INTERVAL, itemById, realmOf, teamName, xpToNext, type NeutralDef,
} from './data';
import { mulberry32 } from './rng';
import { castSkill } from './skills';
import type {
  GameEvent, HeroId, MatchState, Pickup, Projectile, Stats, StatusType, Team, Unit, UnitKind, WorldLike, Zone,
} from './types';

export interface HeroInput {
  mx: number; // movement vector (world space), magnitude <= 1
  mz: number;
  aimX: number; // world aim point (NaN = auto)
  aimZ: number;
  attack: boolean;
  cast: number; // slot 1..6 pressed this tick, 0 none
}
export const emptyInput = (): HeroInput => ({ mx: 0, mz: 0, aimX: NaN, aimZ: NaN, attack: false, cast: 0 });

export interface HeroSetup {
  heroId: HeroId;
  team: 0 | 1;
  isPlayer: boolean;
  name?: string;
}

const ASSIST_WINDOW = 10;
const STREAK_NAMES = ['', '', 'Double Kill', 'Triple Kill', 'Quadra Kill', 'Penta Kill'];
const SPREE_NAMES: Record<number, string> = { 3: 'Killing Spree', 5: 'Rampage', 7: 'Unstoppable', 9: 'Heaven-Defying' };

export class World implements WorldLike {
  time = 0;
  units: Unit[] = [];
  projectiles: Projectile[] = [];
  zones: Zone[] = [];
  pickups: Pickup[] = [];
  events: GameEvent[] = [];
  rng: () => number;
  match: MatchState;
  campRespawn: number[] = [];
  toadNextAt = 90;
  private nextId = 1;
  private byId = new Map<number, Unit>();
  private multi = new Map<number, { count: number; last: number; spree: number }>();
  playerId = -1;

  constructor(heroes: HeroSetup[], seed = 1234, duration = MATCH_DURATION) {
    this.rng = mulberry32(seed);
    this.match = {
      time: 0, duration, score: [0, 0], over: false, winner: -1, reason: '',
      bossNextAt: [...BOSS_TIMES], dragonQiTeam: -1, dragonQiUntil: 0,
      nextWaveAt: FIRST_WAVE, wave: 0, nextPillAt: 20, questKills: 0, questDone: false, firstBlood: false,
    };
    for (const s of STRUCTURES) this.spawnStructure(s.kind, s.team, s.x, s.z, s.name);
    for (const h of heroes) {
      const u = this.spawnHero(h);
      if (h.isPlayer) this.playerId = u.id;
    }
    for (const c of CAMPS) this.spawnCamp(c.id);
    this.campRespawn = CAMPS.map(() => -1);
  }

  // ------------------------------------------------------------ lookup
  get(id: number) { return this.byId.get(id); }
  get player() { return this.byId.get(this.playerId); }
  heroes() { return this.units.filter((u) => u.kind === 'hero'); }

  // ------------------------------------------------------------ spawning
  private blankUnit(kind: UnitKind, team: Team, name: string, x: number, z: number, base: Stats, radius: number): Unit {
    const u: Unit = {
      id: this.nextId++, kind, team, name, x, z, px: x, pz: z, facing: team === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4,
      radius, hp: base.maxHp, base: { ...base }, stats: { ...base }, alive: true, respawnAt: 0, statuses: [], atkCd: 0,
      anim: 'idle', animT: 0, animTag: '', dash: null, lastHitBy: new Map(), level: 1, xp: 0, gold: 0, kills: 0,
      deaths: 0, assists: 0, cds: [0, 0, 0, 0, 0, 0, 0, 0], items: [], isPlayer: false, homeX: x, homeZ: z, campId: -1,
      targetId: -1, laneIdx: 0, variant: '', xpValue: 0, goldValue: 0, dmgDealt: 0, dmgTaken: 0, beastKills: 0, recallAt: 0,
    };
    this.units.push(u);
    this.byId.set(u.id, u);
    return u;
  }

  spawnHero(h: HeroSetup): Unit {
    const def = HEROES[h.heroId];
    const f = FOUNTAIN[h.team];
    const slot = this.units.filter((u) => u.kind === 'hero' && u.team === h.team).length;
    const off = [[0, 0], [2.5, -1], [-1, 2.5], [3, 3]][slot] ?? [0, 0];
    const sx = h.team === 0 ? 1 : -1;
    const u = this.blankUnit('hero', h.team, h.name ?? def.name, f.x + off[0] * sx + 3 * sx, f.z - off[1] * sx - 3 * sx, def.base, 0.9);
    u.heroId = h.heroId;
    u.isPlayer = h.isPlayer;
    u.gold = 300;
    u.variant = h.heroId;
    u.homeX = f.x; u.homeZ = f.z;
    this.recalc(u);
    u.hp = u.stats.maxHp;
    return u;
  }

  private spawnStructure(kind: 'tower' | 'core', team: 0 | 1, x: number, z: number, name: string) {
    const base: Stats = kind === 'tower'
      ? { maxHp: 3200, atk: 150, def: 40, moveSpeed: 0, atkRange: 9.5, atkSpeed: 0.85, regen: 0, crit: 0, lifesteal: 0, cdr: 0 }
      : { maxHp: 5200, atk: 190, def: 45, moveSpeed: 0, atkRange: 9, atkSpeed: 0.9, regen: 0, crit: 0, lifesteal: 0, cdr: 0 };
    const u = this.blankUnit(kind, team, name, x, z, base, kind === 'tower' ? 2.0 : 3.0);
    u.variant = kind;
    u.xpValue = 150;
    u.goldValue = 160;
    return u;
  }

  spawnNeutral(key: string, team: Team, x: number, z: number, campId = -1): Unit {
    const d: NeutralDef = NEUTRALS[key];
    const kind: UnitKind = key.startsWith('minion') ? 'minion' : key === 'behemoth' || key === 'toad' ? 'boss' : 'beast';
    const base: Stats = { maxHp: d.hp, atk: d.atk, def: d.def, moveSpeed: d.speed, atkRange: d.range, atkSpeed: d.atkSpeed, regen: 0, crit: 0, lifesteal: 0, cdr: 0 };
    const u = this.blankUnit(kind, team, d.name, x, z, base, d.radius);
    u.variant = d.variant;
    u.campId = campId;
    u.xpValue = d.xp;
    u.goldValue = d.gold;
    u.atkCd = 0.5 + this.rng() * 0.5;
    u.facing = this.rng() * Math.PI * 2;
    this.events.push({ t: 'spawn', unit: u.id });
    return u;
  }

  spawnCamp(campId: number) {
    const c = CAMPS[campId];
    if (c.kind === 'wolves') {
      this.spawnNeutral('wolf', 2, c.x - 1.4, c.z, campId);
      this.spawnNeutral('wolf', 2, c.x + 1.4, c.z + 0.6, campId);
      this.spawnNeutral('wolf', 2, c.x, c.z - 1.6, campId);
    } else if (c.kind === 'moths') {
      this.spawnNeutral('moth', 2, c.x - 1.2, c.z + 0.8, campId);
      this.spawnNeutral('moth', 2, c.x + 1.2, c.z + 0.8, campId);
      this.spawnNeutral('moth', 2, c.x, c.z - 1.2, campId);
      this.spawnNeutral('moth', 2, c.x + 0.2, c.z + 2.2, campId);
    } else {
      this.spawnNeutral('boar', 2, c.x, c.z, campId);
    }
  }

  private spawnWave() {
    this.match.wave++;
    const w = this.match.wave;
    const scale = 1 + Math.min(1.5, (w - 1) * 0.06);
    for (const team of [0, 1] as const) {
      const start = team === 0 ? LANE[0] : LANE[LANE.length - 1];
      const keys = ['minion_melee', 'minion_melee', 'minion_melee', 'minion_ranged'];
      keys.forEach((k, i) => {
        const sx = team === 0 ? 1 : -1;
        const u = this.spawnNeutral(k, team, start[0] + sx * (i * 0.9 - 1), start[1] - sx * (i * 0.9 + 0.5));
        u.base.maxHp *= scale; u.base.atk *= scale; u.hp = u.base.maxHp; u.stats = { ...u.base };
        u.laneIdx = 1;
        u.facing = team === 0 ? -Math.PI / 4 : (3 * Math.PI) / 4;
      });
    }
  }

  private spawnPill() {
    const free = PILL_SPOTS.filter(([x, z]) => !this.pickups.some((p) => p.alive && Math.hypot(p.x - x, p.z - z) < 1));
    if (!free.length) return;
    const [x, z] = free[Math.floor(this.rng() * free.length)];
    this.pickups.push({ id: this.nextId++, x, z, kind: 'pill', alive: true });
    this.events.push({ t: 'announce', text: 'A Spirit Pill has appeared', team: -1, style: 'info' });
  }

  // ------------------------------------------------------------ stats
  recalc(u: Unit) {
    const s: Stats = { ...u.base };
    if (u.kind === 'hero' && u.heroId) {
      const g = HEROES[u.heroId].growth;
      const l = u.level - 1;
      s.maxHp = (s.maxHp + g.maxHp * l) * 1.15; s.atk += g.atk * l; s.def += g.def * l;
      s.regen += l * 0.6;
      let asPct = 0;
      for (const id of u.items) {
        const it = itemById(id);
        for (const k of Object.keys(it.mods) as (keyof Stats)[]) s[k] += it.mods[k]!;
        asPct += it.pct?.atkSpeed ?? 0;
      }
      s.atkSpeed *= 1 + asPct + l * 0.02;
      s.cdr = Math.min(0.4, s.cdr);
      s.crit = Math.min(0.75, s.crit);
    }
    for (const st of u.statuses) {
      if (st.type === 'slow') s.moveSpeed *= 1 - st.value;
      if (st.type === 'haste') s.moveSpeed *= 1 + st.value;
      if (st.type === 'dragonqi') { s.atk *= 1.18; s.regen += 10; s.moveSpeed *= 1.06; }
      if (st.type === 'regen') s.regen += st.value;
    }
    const ratio = u.stats.maxHp > 0 ? u.hp / u.stats.maxHp : 1;
    const oldMax = u.stats.maxHp;
    u.stats = s;
    if (oldMax !== s.maxHp && u.alive) u.hp = Math.min(s.maxHp, Math.max(1, ratio * s.maxHp));
  }

  has(u: Unit, t: StatusType) { return u.statuses.some((s) => s.type === t); }
  statusVal(u: Unit, t: StatusType) { return u.statuses.filter((s) => s.type === t).reduce((a, s) => Math.max(a, s.value), 0); }
  canAct(u: Unit) { return u.alive && !this.has(u, 'stun'); }
  canMove(u: Unit) { return this.canAct(u) && !this.has(u, 'root'); }

  addStatus(u: Unit, type: StatusType, dur: number, value = 0, source?: number) {
    if (!u.alive) return;
    if ((type === 'stun' || type === 'root' || type === 'slow') && (u.kind === 'tower' || u.kind === 'core')) return;
    if ((type === 'stun' || type === 'root') && u.kind === 'boss') dur *= 0.3;
    const ex = u.statuses.find((s) => s.type === type && type !== 'shield');
    if (ex) { ex.until = Math.max(ex.until, this.time + dur); ex.value = Math.max(ex.value, value); }
    else u.statuses.push({ type, until: this.time + dur, value, source });
    if (type === 'stun' && u.dash && !u.dash.arc) u.dash = null;
    if ((type === 'stun' || type === 'root') && u.recallAt > 0) this.cancelRecall(u);
    this.recalc(u);
  }

  // ------------------------------------------------------------ combat
  isEnemy(a: Unit, b: Unit) { return a.team !== b.team; }

  targetable(by: Unit, t: Unit) {
    if (!t.alive || !this.isEnemy(by, t)) return false;
    if (t.kind === 'tower' || t.kind === 'core') return !this.structureProtected(t);
    return true;
  }

  structureProtected(t: Unit) {
    // Inner tower needs outer down, core needs both towers down.
    const own = this.units.filter((u) => u.team === t.team && u.kind === 'tower');
    if (t.kind === 'core') return own.some((u) => u.alive);
    if (t.kind === 'tower') {
      const outer = own.find((u) => u.name.includes('Outer'));
      return t.name.includes('Inner') && !!outer && outer.alive;
    }
    return false;
  }

  dealDamage(src: Unit, target: Unit, raw: number, kind = 'skill', opts: { trueDmg?: boolean; noCrit?: boolean } = {}): number {
    if (!target.alive || !src) return 0;
    if (target.kind === 'tower' || target.kind === 'core') {
      if (this.structureProtected(target)) return 0;
      // backdoor protection: structures take less damage when no enemy minions are near
      const minionsNear = this.units.some((m) => m.alive && m.kind === 'minion' && m.team === src.team && Math.hypot(m.x - target.x, m.z - target.z) < 12);
      if (!minionsNear) raw *= 0.55;
      if (kind !== 'basic' && kind !== 'tower') raw *= 0.5; // skills are weak vs structures
    }
    if (this.has(target, 'iframe')) return 0;
    let crit = false;
    if (kind === 'basic' && !opts.noCrit && this.rng() < src.stats.crit) { raw *= 1.75; crit = true; }
    if (src.kind === 'hero' && kind === 'skill') raw *= 0.8;
    if (src.kind === 'hero' && src.statuses.some((s) => s.type === 'dragonqi')) raw *= 1.08;
    if ((src.kind === 'minion') && (target.kind === 'hero')) raw *= 0.6;
    if ((src.kind === 'tower' || src.kind === 'core') && target.kind === 'minion') raw *= 1.6;
    let dmg = opts.trueDmg ? raw : (raw * 100) / (100 + Math.max(0, target.stats.def));
    const dr = this.statusVal(target, 'dmgReduce');
    if (dr > 0) dmg *= 1 - dr;
    dmg = Math.max(1, Math.round(dmg));
    // shields absorb
    for (const s of target.statuses) {
      if (s.type !== 'shield' || s.value <= 0) continue;
      const a = Math.min(s.value, dmg);
      s.value -= a;
      dmg -= a;
      if (dmg <= 0) break;
    }
    dmg = Math.max(0, Math.round(dmg));
    target.statuses = target.statuses.filter((s) => s.type !== 'shield' || s.value > 0);
    if (target.recallAt > 0) this.cancelRecall(target);
    const dealt = Math.min(target.hp, dmg);
    target.hp -= dmg;
    target.dmgTaken += dealt;
    src.dmgDealt += dealt;
    if (src.kind === 'hero') target.lastHitBy.set(src.id, this.time);
    this.events.push({ t: 'damage', target: target.id, source: src.id, amount: dmg, crit, x: target.x, z: target.z, kind });
    if (src.stats.lifesteal > 0 && dealt > 0 && (kind === 'basic' || src.kind === 'hero')) this.heal(src, dealt * src.stats.lifesteal * (kind === 'basic' ? 1 : 0.4), true);
    // neutrals aggro on attacker
    if ((target.kind === 'beast' || target.kind === 'boss') && target.targetId === -1) target.targetId = src.id;
    if (target.kind === 'hero' && src.kind === 'hero') this.towerAggro(src, target);
    if (target.hp <= 0) this.kill(target, src);
    return dmg;
  }

  private towerAggro(attacker: Unit, victim: Unit) {
    for (const t of this.units) {
      if ((t.kind !== 'tower' && t.kind !== 'core') || !t.alive || t.team !== victim.team) continue;
      if (Math.hypot(t.x - attacker.x, t.z - attacker.z) <= t.stats.atkRange + 1) t.targetId = attacker.id;
    }
  }

  heal(target: Unit, amount: number, silent = false) {
    if (!target.alive || amount <= 0) return;
    const h = Math.min(target.stats.maxHp - target.hp, amount);
    target.hp += h;
    if (!silent && h >= 1) this.events.push({ t: 'heal', target: target.id, amount: Math.round(h), x: target.x, z: target.z });
  }

  giveGold(u: Unit, amount: number, show = true) {
    if (u.kind !== 'hero') return;
    u.gold += Math.round(amount);
    if (show && amount >= 5) this.events.push({ t: 'gold', unit: u.id, amount: Math.round(amount), x: u.x, z: u.z });
  }

  giveXp(u: Unit, amount: number) {
    if (u.kind !== 'hero' || u.level >= MAX_LEVEL) return;
    u.xp += amount;
    while (u.level < MAX_LEVEL && u.xp >= xpToNext(u.level)) {
      u.xp -= xpToNext(u.level);
      const oldRealm = realmOf(u.level);
      u.level++;
      this.recalc(u);
      const realm = realmOf(u.level);
      const bt = realm !== oldRealm;
      u.hp = Math.min(u.stats.maxHp, u.hp + u.stats.maxHp * (bt ? 0.3 : 0.08));
      this.events.push({ t: 'levelup', unit: u.id, level: u.level, realm, breakthrough: bt });
      if (bt && u.isPlayer) this.events.push({ t: 'announce', text: `Breakthrough: ${REALMS[realm]}`, sub: u.level === ULT_LEVEL ? 'Ultimate technique awakened! [F]' : `Level ${u.level}`, team: u.team, style: 'realm' });
    }
    if (u.level >= MAX_LEVEL) u.xp = 0;
  }

  private nearbyHeroes(team: Team, x: number, z: number, r: number) {
    return this.units.filter((h) => h.kind === 'hero' && h.alive && h.team === team && Math.hypot(h.x - x, h.z - z) <= r);
  }

  private resolveCredit(victim: Unit, killer: Unit): Unit {
    // If a non-hero got the kill, credit the most recent enemy hero who hit the victim.
    if (killer.kind === 'hero') return killer;
    let best: Unit | null = null, bt = -1;
    for (const [id, t] of victim.lastHitBy) {
      const h = this.get(id);
      if (h && h.team !== victim.team && this.time - t <= ASSIST_WINDOW && t > bt) { best = h; bt = t; }
    }
    return best ?? killer;
  }

  kill(victim: Unit, killerRaw: Unit) {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.dash = null;
    victim.recallAt = 0;
    victim.statuses = [];
    victim.anim = 'dead';
    victim.animT = 0;
    const killer = this.resolveCredit(victim, killerRaw);
    this.events.push({ t: 'death', unit: victim.id, killer: killer.id, x: victim.x, z: victim.z });

    if (victim.kind === 'hero') {
      victim.deaths++;
      victim.respawnAt = this.time + 5 + victim.level * 1.6;
      const assists: number[] = [];
      for (const [id, t] of victim.lastHitBy) {
        const h = this.get(id);
        if (h && h.id !== killer.id && h.kind === 'hero' && h.team !== victim.team && this.time - t <= ASSIST_WINDOW) assists.push(h.id);
      }
      const kTeam = killer.team;
      if ((kTeam === 0 || kTeam === 1) && kTeam !== victim.team) this.match.score[kTeam]++;
      const vm = this.multi.get(victim.id);
      const bounty = vm && vm.spree >= 3 ? 150 + 50 * vm.spree : 0;
      if (vm) vm.spree = 0;
      let streak = 0;
      if (killer.kind === 'hero') {
        killer.kills++;
        const m = this.multi.get(killer.id) ?? { count: 0, last: -99, spree: 0 };
        m.count = this.time - m.last <= 10 ? m.count + 1 : 1;
        m.last = this.time;
        m.spree++;
        this.multi.set(killer.id, m);
        streak = m.count;
        const catchUp = 1 + 0.2 * Math.max(0, victim.level - killer.level);
        this.giveGold(killer, (300 + bounty) * Math.min(1.6, catchUp));
        this.giveXp(killer, (160 + victim.level * 35) * catchUp);
        if (!this.match.firstBlood) {
          this.match.firstBlood = true;
          this.events.push({ t: 'announce', text: 'First Blood!', sub: `${killer.name} slays ${victim.name}`, team: killer.team, style: 'kill' });
        } else if (streak >= 2) {
          this.events.push({ t: 'announce', text: STREAK_NAMES[Math.min(5, streak)], sub: killer.name, team: killer.team, style: 'kill' });
        } else if (SPREE_NAMES[m.spree]) {
          this.events.push({ t: 'announce', text: SPREE_NAMES[m.spree], sub: killer.name, team: killer.team, style: 'kill' });
        } else if (bounty) {
          this.events.push({ t: 'announce', text: 'Shutdown!', sub: `${killer.name} ends ${victim.name}'s rampage`, team: killer.team, style: 'kill' });
        }
      }
      for (const id of assists) {
        const h = this.get(id)!;
        h.assists++;
        this.giveGold(h, 120);
        this.giveXp(h, 80 + victim.level * 15);
      }
      this.events.push({ t: 'kill', killer: killer.id, victim: victim.id, assists, streak });
      this.events.push({ t: 'feed', text: killer.team === 2 ? `${victim.name} fell to the ${killer.name}` : `${killer.name} ⚔ ${victim.name}`, team: killer.team === 2 ? -1 : killer.team });
      victim.lastHitBy.clear();
      return;
    }

    if (victim.kind === 'tower' || victim.kind === 'core') {
      this.events.push({ t: 'structure', unit: victim.id, destroyed: true });
      this.events.push({ t: 'shake', amount: 1.2 });
      const t = (1 - victim.team) as Team;
      for (const h of this.units) if (h.kind === 'hero' && h.team === t) { this.giveGold(h, victim.goldValue); this.giveXp(h, victim.xpValue); }
      if (victim.kind === 'core') {
        this.endMatch(t, `${victim.name} shattered`);
      } else {
        this.events.push({ t: 'announce', text: `${victim.name} has fallen`, team: t, style: 'big' });
        this.events.push({ t: 'feed', text: `${teamName(t)} destroyed ${victim.name}`, team: t });
      }
      return;
    }

    // minions / beasts / bosses
    const credit = killer.kind === 'hero' ? killer : null;
    const shareTeam = credit ? credit.team : killer.team;
    if (shareTeam === 0 || shareTeam === 1) {
      const near = this.nearbyHeroes(shareTeam, victim.x, victim.z, 14);
      const xpEach = near.length ? (victim.xpValue * (near.length > 1 ? 1.3 : 1)) / near.length : 0;
      for (const h of near) this.giveXp(h, xpEach);
      if (credit) this.giveGold(credit, victim.goldValue);
      for (const h of near) if (h !== credit) this.giveGold(h, victim.goldValue * 0.25, false);
    }
    if (victim.kind === 'beast' && credit) {
      credit.beastKills++;
      if (credit.isPlayer && !this.match.questDone) {
        this.match.questKills++;
        if (this.match.questKills >= QUEST_TARGET) {
          this.match.questDone = true;
          this.giveGold(credit, QUEST_REWARD);
          this.giveXp(credit, 300);
          this.events.push({ t: 'announce', text: 'Trial Complete: Beast Hunter', sub: `+${QUEST_REWARD} spirit stones`, team: credit.team, style: 'realm' });
        }
      }
    }
    if (victim.kind === 'boss') {
      const t = shareTeam === 0 || shareTeam === 1 ? shareTeam : -1;
      if (victim.variant === 'behemoth' && t !== -1) {
        this.match.dragonQiTeam = t;
        this.match.dragonQiUntil = this.time + DRAGON_QI_DURATION;
        for (const h of this.units) if (h.kind === 'hero' && h.team === t) { this.addStatus(h, 'dragonqi', DRAGON_QI_DURATION, 1); this.giveGold(h, 150); }
        this.events.push({ t: 'announce', text: `${teamName(t)} slays the Abyss Behemoth`, sub: 'Heaven Dragon Qi empowers their cultivators', team: t, style: 'boss' });
        this.events.push({ t: 'feed', text: `${killer.name} slew the Abyss Behemoth`, team: t });
      } else if (victim.variant === 'toad' && t !== -1) {
        for (const h of this.units) if (h.kind === 'hero' && h.team === t) this.giveGold(h, 200);
        this.events.push({ t: 'announce', text: `${teamName(t)} claims the Golden Jade Toad`, sub: '+200 spirit stones each', team: t, style: 'boss' });
        this.events.push({ t: 'feed', text: `${killer.name} claimed the Golden Toad`, team: t });
        this.toadNextAt = this.time + TOAD_RESPAWN;
      }
      this.events.push({ t: 'shake', amount: 1.0 });
    }
  }

  endMatch(winner: Team | -1, reason: string) {
    if (this.match.over) return;
    this.match.over = true;
    this.match.winner = winner;
    this.match.reason = reason;
    this.events.push({ t: 'announce', text: winner === -1 ? 'Draw' : `${teamName(winner)} Victory`, sub: reason, team: winner, style: 'big' });
  }

  // ------------------------------------------------------------ spatial queries
  enemiesInRadius(team: Team, x: number, z: number, r: number, includeStructures = true): Unit[] {
    return this.units.filter((u) => u.alive && u.team !== team && (includeStructures || (u.kind !== 'tower' && u.kind !== 'core')) && Math.hypot(u.x - x, u.z - z) <= r + u.radius);
  }

  enemiesInLine(team: Team, x: number, z: number, dx: number, dz: number, len: number, width: number): Unit[] {
    return this.units.filter((u) => {
      if (!u.alive || u.team === team) return false;
      const rx = u.x - x, rz = u.z - z;
      const along = rx * dx + rz * dz;
      if (along < -u.radius || along > len + u.radius) return false;
      const perp = Math.abs(rx * dz - rz * dx);
      return perp <= width / 2 + u.radius;
    });
  }

  knockback(u: Unit, fromX: number, fromZ: number, dist: number) {
    if (!u.alive || u.kind === 'tower' || u.kind === 'core' || u.kind === 'boss') return;
    let dx = u.x - fromX, dz = u.z - fromZ;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    u.dash = { tx: u.x + dx * dist, tz: u.z + dz * dist, speed: 22, hitIds: new Set(), startX: u.x, startZ: u.z };
  }

  clampToMap(x: number, z: number): [number, number] {
    return [Math.max(-PLAY_HALF, Math.min(PLAY_HALF, x)), Math.max(-PLAY_HALF, Math.min(PLAY_HALF, z))];
  }

  spawnProjectile(p: Partial<Projectile> & { owner: number; x: number; z: number; dx: number; dz: number; onHit: Projectile['onHit'] }): Projectile {
    const o = this.get(p.owner);
    const pr: Projectile = {
      id: this.nextId++, team: o ? o.team : 2, speed: 24, range: 12, traveled: 0, radius: 0.6, pierce: false, homing: -1,
      hitIds: new Set(), kind: 'bolt', alive: true, ...p,
    } as Projectile;
    this.projectiles.push(pr);
    this.events.push({ t: 'projectile', proj: pr.id, kind: pr.kind, phase: 'spawn', x: pr.x, z: pr.z });
    return pr;
  }

  spawnZone(z: Partial<Zone> & { owner: number; x: number; z: number; radius: number; onTrigger: Zone['onTrigger'] }): Zone {
    const o = this.get(z.owner);
    const zn: Zone = {
      id: this.nextId++, team: o ? o.team : 2, kind: 'ring', delay: 0, interval: 0, ticks: 1, life: 1, age: 0,
      followOwner: false, trap: false, alive: true, ...z,
    } as Zone;
    if (zn.life < zn.delay + zn.interval * (zn.ticks - 1)) zn.life = zn.delay + zn.interval * Math.max(0, zn.ticks - 1) + 0.1;
    this.zones.push(zn);
    this.events.push({ t: 'zone', zone: zn.id, kind: zn.kind, x: zn.x, z: zn.z, radius: zn.radius, phase: 'spawn' });
    return zn;
  }

  // ------------------------------------------------------------ movement
  private moveUnit(u: Unit, vx: number, vz: number, dt: number) {
    if (vx === 0 && vz === 0) return;
    u.x += vx * dt;
    u.z += vz * dt;
  }

  /** Direction toward (tx,tz) that slides around obstacles. */
  steer(u: Unit, tx: number, tz: number): [number, number] {
    let dx = tx - u.x, dz = tz - u.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) return [0, 0];
    dx /= d; dz /= d;
    for (const o of OBSTACLES) {
      const ox = o.x - u.x, oz = o.z - u.z;
      const along = ox * dx + oz * dz;
      if (along < 0 || along > Math.min(d, 6)) continue;
      const perp = ox * dz - oz * dx;
      const clear = o.r + u.radius + 0.4;
      if (Math.abs(perp) < clear) {
        const side = perp > 0 ? -1 : 1; // steer to the side away from obstacle centre
        const tx2 = -dz * side, tz2 = dx * side;
        const w = 1 - along / 6;
        dx = dx * (1 - w) + tx2 * w * 1.2;
        dz = dz * (1 - w) + tz2 * w * 1.2;
        const n = Math.hypot(dx, dz) || 1;
        dx /= n; dz /= n;
      }
    }
    return [dx, dz];
  }

  private resolveCollisions() {
    const mobile = this.units.filter((u) => u.alive && u.kind !== 'tower' && u.kind !== 'core');
    for (const u of mobile) {
      for (const o of OBSTACLES) {
        const dx = u.x - o.x, dz = u.z - o.z;
        const d = Math.hypot(dx, dz);
        const min = o.r + u.radius;
        if (d < min && d > 1e-5) { u.x = o.x + (dx / d) * min; u.z = o.z + (dz / d) * min; }
      }
      for (const s of this.units) {
        if (!s.alive || (s.kind !== 'tower' && s.kind !== 'core')) continue;
        const dx = u.x - s.x, dz = u.z - s.z;
        const d = Math.hypot(dx, dz);
        const min = s.radius + u.radius;
        if (d < min && d > 1e-5) { u.x = s.x + (dx / d) * min; u.z = s.z + (dz / d) * min; }
      }
      [u.x, u.z] = this.clampToMap(u.x, u.z);
    }
    // soft separation between mobile units
    for (let i = 0; i < mobile.length; i++) {
      const a = mobile[i];
      for (let j = i + 1; j < mobile.length; j++) {
        const b = mobile[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const min = (a.radius + b.radius) * 0.85;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min || d2 < 1e-8) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.5;
        const nx = dx / d, nz = dz / d;
        const wa = a.kind === 'boss' ? 0 : b.kind === 'boss' ? 1 : 0.5;
        if (!a.dash) { a.x -= nx * push * 2 * wa; a.z -= nz * push * 2 * wa; }
        if (!b.dash) { b.x += nx * push * 2 * (1 - wa); b.z += nz * push * 2 * (1 - wa); }
      }
    }
  }

  // ------------------------------------------------------------ hero control
  nearestEnemy(u: Unit, r: number, filter?: (t: Unit) => boolean): Unit | null {
    let best: Unit | null = null, bd = Infinity;
    for (const t of this.units) {
      if (!this.targetable(u, t) || (filter && !filter(t))) continue;
      const d = Math.hypot(t.x - u.x, t.z - u.z) - t.radius;
      if (d <= r && d < bd) { bd = d; best = t; }
    }
    return best;
  }

  /** Auto-target for basic attacks: prefer heroes, then minions/beasts, then structures. */
  pickBasicTarget(u: Unit, extra = 3): Unit | null {
    const r = u.stats.atkRange + extra;
    const cur = u.targetId >= 0 ? this.get(u.targetId) : undefined;
    const keep = u.isPlayer ? r + 1 : r + 12; // bots chase their chosen target
    if (cur && this.targetable(u, cur) && Math.hypot(cur.x - u.x, cur.z - u.z) - cur.radius <= keep) return cur;
    return this.nearestEnemy(u, r, (t) => t.kind === 'hero')
      ?? this.nearestEnemy(u, r, (t) => t.kind !== 'tower' && t.kind !== 'core')
      ?? this.nearestEnemy(u, r);
  }

  private performBasic(u: Unit, t: Unit) {
    u.facing = Math.atan2(t.z - u.z, t.x - u.x);
    u.atkCd = 1 / Math.max(0.2, u.stats.atkSpeed);
    u.anim = 'attack'; u.animT = 0; u.animTag = this.rng() < 0.5 ? 'a' : 'b';
    let mult = 1;
    const emp = u.statuses.find((s) => s.type === 'empower');
    if (emp) { mult += emp.value; u.statuses = u.statuses.filter((s) => s !== emp); }
    const ranged = u.kind === 'hero' ? HEROES[u.heroId!].ranged : (u.variant === 'lantern' || u.variant === 'moth' || u.kind === 'tower' || u.kind === 'core');
    this.events.push({ t: 'basic', unit: u.id, target: t.id, ranged });
    if (ranged) {
      const dx = t.x - u.x, dz = t.z - u.z, d = Math.hypot(dx, dz) || 1;
      const kind = u.kind === 'hero' ? HEROES[u.heroId!].projectile : u.kind === 'tower' || u.kind === 'core' ? 'towerbolt' : u.variant === 'moth' ? 'mothdust' : 'lanternfire';
      const atk = u.stats.atk * mult;
      this.spawnProjectile({
        owner: u.id, x: u.x + (dx / d) * 0.8, z: u.z + (dz / d) * 0.8, dx: dx / d, dz: dz / d, speed: u.kind === 'tower' || u.kind === 'core' ? 26 : 30,
        range: u.stats.atkRange + 6, homing: t.id, radius: 0.5, kind,
        onHit: (w, target) => { w.dealDamage(u, target, atk, u.kind === 'tower' || u.kind === 'core' ? 'tower' : 'basic'); },
      });
    } else {
      // melee: small delay is cosmetic only; apply instantly
      const dmg = u.stats.atk * mult * (u.kind === 'boss' ? 1 : 1);
      this.dealDamage(u, t, dmg, 'basic');
      if (u.kind === 'boss') {
        for (const e of this.enemiesInRadius(u.team, t.x, t.z, 2.2, false)) if (e !== t) this.dealDamage(u, e, dmg * 0.5, 'basic', { noCrit: true });
      }
    }
  }

  private heroControl(u: Unit, inp: HeroInput, dt: number) {
    if (!this.canAct(u)) return;
    // casting
    if (inp.cast) this.tryCast(u, inp.cast, inp.aimX, inp.aimZ);
    if (u.dash) return;
    const moving = Math.hypot(inp.mx, inp.mz) > 0.15;
    const casting = (u.anim === 'cast' || u.anim === 'ult') && u.animT < 0.22;
    if (u.recallAt > 0) {
      if (moving || inp.attack) this.cancelRecall(u);
      else { this.stepRecall(u); return; }
    }
    if (moving && this.canMove(u) && !casting) {
      let mx = inp.mx, mz = inp.mz;
      const m = Math.hypot(mx, mz);
      if (m > 1) { mx /= m; mz /= m; }
      this.moveUnit(u, mx * u.stats.moveSpeed, mz * u.stats.moveSpeed, dt);
      u.facing = Math.atan2(mz, mx);
      if (u.anim !== 'run' && (u.anim !== 'attack' || u.animT > 0.25)) { u.anim = 'run'; u.animT = 0; }
      if (!inp.attack) u.targetId = -1;
      return;
    }
    if (inp.attack) {
      const t = this.pickBasicTarget(u, u.isPlayer ? 4 : 2);
      if (t) {
        u.targetId = t.id;
        const d = Math.hypot(t.x - u.x, t.z - u.z) - t.radius - u.radius;
        if (d > u.stats.atkRange) {
          if (this.canMove(u) && !casting) {
            const [sx, sz] = this.steer(u, t.x, t.z);
            this.moveUnit(u, sx * u.stats.moveSpeed, sz * u.stats.moveSpeed, dt);
            u.facing = Math.atan2(sz, sx);
            if (u.anim !== 'run') { u.anim = 'run'; u.animT = 0; }
          }
        } else if (u.atkCd <= 0 && !casting) {
          this.performBasic(u, t);
        } else if (u.anim === 'run') { u.anim = 'idle'; u.animT = 0; }
        return;
      }
    }
    if (u.anim === 'run' || (u.anim === 'attack' && u.animT > 0.45) || ((u.anim === 'cast' || u.anim === 'ult') && u.animT > 0.6) || (u.anim === 'dodge' && !u.dash)) {
      u.anim = 'idle'; u.animT = 0;
    }
  }

  skillReady(u: Unit, slot: number) {
    if (slot === SLOT_ULT && u.level < ULT_LEVEL) return false;
    return u.cds[slot] <= 0;
  }

  tryCast(u: Unit, slot: number, aimX: number, aimZ: number): boolean {
    if (!this.canAct(u) || !u.heroId || !this.skillReady(u, slot)) return false;
    if (u.dash && slot !== SLOT_DODGE) return false;
    const def = HEROES[u.heroId];
    if (slot === SLOT_RECALL) {
      if (u.recallAt > 0) return false;
      u.recallAt = this.time + RECALL_TIME;
      u.anim = 'cast'; u.animT = 0; u.animTag = 'recall';
      this.events.push({ t: 'recall', unit: u.id, phase: 'start' });
      return true;
    }
    if (u.recallAt > 0) this.cancelRecall(u);
    if (slot === SLOT_PILL) {
      u.cds[slot] = PILL_CD;
      this.addStatus(u, 'regen', 4, u.stats.maxHp * 0.09);
      this.heal(u, u.stats.maxHp * 0.08);
      this.events.push({ t: 'cast', unit: u.id, slot, skill: 'pill', x: u.x, z: u.z, tx: u.x, tz: u.z });
      return true;
    }
    // resolve aim
    if (Number.isNaN(aimX) || Number.isNaN(aimZ)) {
      const range = slot === SLOT_DODGE ? 6 : def.skills[slot - 1].range;
      const t = this.nearestEnemy(u, Math.max(range, 8) + 2, (e) => e.kind === 'hero') ?? this.nearestEnemy(u, Math.max(range, 8) + 2);
      if (t && slot !== SLOT_DODGE) { aimX = t.x; aimZ = t.z; }
      else { aimX = u.x + Math.cos(u.facing) * 6; aimZ = u.z + Math.sin(u.facing) * 6; }
    }
    let dx = aimX - u.x, dz = aimZ - u.z;
    let d = Math.hypot(dx, dz);
    if (d < 0.01) { dx = Math.cos(u.facing); dz = Math.sin(u.facing); d = 1; aimX = u.x + dx; aimZ = u.z + dz; }
    else { dx /= d; dz /= d; }
    if (slot === SLOT_DODGE) {
      if (!this.canMove(u)) return false;
      u.cds[slot] = DODGE_CD;
      const [tx, tz] = this.clampToMap(u.x + dx * 5.5, u.z + dz * 5.5);
      u.dash = { tx, tz, speed: 26, hitIds: new Set(), startX: u.x, startZ: u.z };
      this.addStatus(u, 'iframe', 0.3);
      u.facing = Math.atan2(dz, dx);
      u.anim = 'dodge'; u.animT = 0;
      this.events.push({ t: 'dodge', unit: u.id });
      return true;
    }
    const sk = def.skills[slot - 1];
    if (sk.aim === 'point' && d > sk.range) { aimX = u.x + dx * sk.range; aimZ = u.z + dz * sk.range; }
    [aimX, aimZ] = this.clampToMap(aimX, aimZ);
    u.cds[slot] = sk.cd * (1 - u.stats.cdr);
    u.facing = Math.atan2(dz, dx);
    u.anim = slot === SLOT_ULT ? 'ult' : 'cast';
    u.animT = 0;
    u.animTag = `${u.heroId}${slot}`;
    this.events.push({ t: 'cast', unit: u.id, slot, skill: sk.name, x: u.x, z: u.z, tx: aimX, tz: aimZ });
    castSkill(this, u, slot, aimX, aimZ, dx, dz);
    return true;
  }

  cancelRecall(u: Unit) {
    if (u.recallAt <= 0) return;
    u.recallAt = 0;
    this.events.push({ t: 'recall', unit: u.id, phase: 'cancel' });
  }

  private stepRecall(u: Unit) {
    if (u.recallAt <= 0 || this.time < u.recallAt) return;
    u.recallAt = 0;
    const f = FOUNTAIN[u.team as 0 | 1];
    u.x = u.px = f.x + (this.rng() - 0.5) * 2;
    u.z = u.pz = f.z + (this.rng() - 0.5) * 2;
    u.dash = null;
    u.anim = 'idle'; u.animT = 0;
    this.events.push({ t: 'recall', unit: u.id, phase: 'done' });
  }

  buyItem(u: Unit, itemId: string): boolean {
    const it = itemById(itemId);
    if (!it || u.gold < it.cost || u.items.length >= MAX_ITEMS) return false;
    u.gold -= it.cost;
    u.items.push(itemId);
    this.recalc(u);
    return true;
  }

  // ------------------------------------------------------------ npc behaviour
  private npcBehaviour(u: Unit, dt: number) {
    if (!this.canAct(u) || u.dash) return;
    const st = u.kind;
    let target = u.targetId >= 0 ? this.get(u.targetId) : undefined;
    if (target && (!this.targetable(u, target))) { target = undefined; u.targetId = -1; }

    if (st === 'tower' || st === 'core') {
      if (target && Math.hypot(target.x - u.x, target.z - u.z) - target.radius > u.stats.atkRange) { target = undefined; u.targetId = -1; }
      if (!target) {
        const t = this.nearestEnemy(u, u.stats.atkRange, (e) => e.kind === 'minion') ?? this.nearestEnemy(u, u.stats.atkRange, (e) => e.kind !== 'tower' && e.kind !== 'core');
        if (t) { u.targetId = t.id; target = t; }
      }
      if (target && u.atkCd <= 0) this.performBasic(u, target);
      return;
    }

    if (st === 'minion') {
      if (target && Math.hypot(target.x - u.x, target.z - u.z) > 10) { target = undefined; u.targetId = -1; }
      if (!target || target.kind === 'hero') {
        const t = this.nearestEnemy(u, 7, (e) => e.kind === 'minion')
          ?? this.nearestEnemy(u, 7, (e) => e.kind === 'tower' || e.kind === 'core')
          ?? this.nearestEnemy(u, 6, (e) => e.kind === 'hero');
        if (t) { u.targetId = t.id; target = t; }
      }
      if (target) { this.npcEngage(u, target, dt); return; }
      // walk the lane
      const path = u.team === 0 ? LANE : [...LANE].reverse();
      const wp = path[Math.min(u.laneIdx, path.length - 1)];
      if (Math.hypot(wp[0] - u.x, wp[1] - u.z) < 1.5 && u.laneIdx < path.length - 1) u.laneIdx++;
      let tx = wp[0], tz = wp[1];
      if (u.laneIdx >= path.length - 1) { const eb = BASE[(1 - u.team) as 0 | 1]; tx = eb.x; tz = eb.z; }
      this.npcWalk(u, tx, tz, dt);
      return;
    }

    // beasts & bosses
    const leash = st === 'boss' ? 16 : 12;
    if (target) {
      if (Math.hypot(u.x - u.homeX, u.z - u.homeZ) > leash || Math.hypot(target.x - u.homeX, target.z - u.homeZ) > leash + 4) {
        u.targetId = -1; target = undefined;
        u.statuses.push({ type: 'regen', until: this.time + 3, value: u.stats.maxHp * 0.35 });
        this.recalc(u);
      }
    }
    // camp members share aggro
    if (target && u.campId >= 0) {
      for (const m of this.units) if (m.alive && m.campId === u.campId && m.targetId === -1) m.targetId = target.id;
    }
    if (target) {
      if (st === 'boss') this.bossAbilities(u, target);
      this.npcEngage(u, target, dt);
    } else {
      if (Math.hypot(u.x - u.homeX, u.z - u.homeZ) > 0.8) this.npcWalk(u, u.homeX, u.homeZ, dt);
      else if (u.anim === 'run') { u.anim = 'idle'; u.animT = 0; }
      if (u.hp < u.stats.maxHp) this.heal(u, u.stats.maxHp * 0.2 * dt, true);
    }
  }

  private bossCd = new Map<number, number>();
  private bossAbilities(u: Unit, target: Unit) {
    const next = this.bossCd.get(u.id) ?? this.time + 4;
    if (!this.bossCd.has(u.id)) this.bossCd.set(u.id, next);
    if (this.time < next) return;
    this.bossCd.set(u.id, this.time + (u.variant === 'behemoth' ? 6.5 : 8));
    u.anim = 'ult'; u.animT = 0;
    const radius = u.variant === 'behemoth' ? 6.5 : 5;
    const x = u.variant === 'behemoth' ? target.x : u.x, z = u.variant === 'behemoth' ? target.z : u.z;
    const dmg = u.stats.atk * 1.8;
    this.spawnZone({
      owner: u.id, x, z, radius, kind: u.variant === 'behemoth' ? 'bossSlam' : 'toadQuake', delay: 1.1, ticks: 1, life: 1.3,
      onTrigger: (w, zn) => {
        for (const e of w.enemiesInRadius(u.team, zn.x, zn.z, zn.radius, false)) { w.dealDamage(u, e, dmg, 'skill'); w.addStatus(e, 'slow', 1.5, 0.4); }
        w.events.push({ t: 'shake', amount: 0.7 });
      },
    });
  }

  private npcWalk(u: Unit, tx: number, tz: number, dt: number) {
    if (!this.canMove(u)) return;
    const [sx, sz] = this.steer(u, tx, tz);
    this.moveUnit(u, sx * u.stats.moveSpeed, sz * u.stats.moveSpeed, dt);
    if (sx || sz) u.facing = Math.atan2(sz, sx);
    if (u.anim !== 'run' && (u.anim !== 'attack' || u.animT > 0.4) && (u.anim !== 'ult' || u.animT > 1.2)) { u.anim = 'run'; u.animT = 0; }
  }

  private npcEngage(u: Unit, t: Unit, dt: number) {
    const d = Math.hypot(t.x - u.x, t.z - u.z) - t.radius - u.radius;
    if (d > u.stats.atkRange) this.npcWalk(u, t.x, t.z, dt);
    else {
      u.facing = Math.atan2(t.z - u.z, t.x - u.x);
      if (u.atkCd <= 0 && (u.anim !== 'ult' || u.animT > 1.1)) this.performBasic(u, t);
      else if (u.anim === 'run') { u.anim = 'idle'; u.animT = 0; }
    }
  }

  // ------------------------------------------------------------ main step
  step(dt: number, inputs: Map<number, HeroInput>) {
    if (this.match.over) { this.time += dt; this.updateAnims(dt); return; }
    this.time += dt;
    this.match.time = this.time;
    const m = this.match;

    for (const u of this.units) { u.px = u.x; u.pz = u.z; }

    // timers & spawns
    if (this.time >= m.nextWaveAt) { this.spawnWave(); m.nextWaveAt += WAVE_INTERVAL; }
    if (this.time >= m.nextPillAt) { this.spawnPill(); m.nextPillAt += PILL_INTERVAL; }
    if (m.bossNextAt.length && this.time >= m.bossNextAt[0]) {
      m.bossNextAt.shift();
      if (!this.units.some((u) => u.alive && u.variant === 'behemoth')) {
        const b = this.spawnNeutral('behemoth', 2, BOSS_PIT.x, BOSS_PIT.z);
        b.facing = Math.PI / 4;
        this.events.push({ t: 'announce', text: 'The Abyss Behemoth has awakened', sub: 'Slay it to claim Heaven Dragon Qi', team: -1, style: 'boss' });
        this.events.push({ t: 'shake', amount: 0.8 });
      }
    }
    if (this.toadNextAt > 0 && this.time >= this.toadNextAt) {
      this.toadNextAt = -1;
      if (!this.units.some((u) => u.alive && u.variant === 'toad')) {
        this.spawnNeutral('toad', 2, TOAD_PIT.x, TOAD_PIT.z);
        this.events.push({ t: 'announce', text: 'The Golden Jade Toad surfaces', team: -1, style: 'info' });
      }
    }
    if (m.dragonQiTeam !== -1 && this.time >= m.dragonQiUntil) m.dragonQiTeam = -1;
    for (const c of CAMPS) {
      const alive = this.units.some((u) => u.alive && u.campId === c.id);
      if (!alive && this.campRespawn[c.id] < 0) this.campRespawn[c.id] = this.time + CAMP_RESPAWN;
      if (!alive && this.campRespawn[c.id] >= 0 && this.time >= this.campRespawn[c.id]) {
        this.units = this.units.filter((u) => !(u.campId === c.id && !u.alive));
        this.spawnCamp(c.id);
        this.campRespawn[c.id] = -1;
      }
    }

    // statuses, cooldowns, regen, respawn
    for (const u of this.units) {
      if (!u.alive) {
        if (u.kind === 'hero' && this.time >= u.respawnAt) this.respawn(u);
        continue;
      }
      const before = u.statuses.length;
      u.statuses = u.statuses.filter((s) => s.until > this.time);
      if (u.statuses.length !== before) this.recalc(u);
      u.atkCd = Math.max(0, u.atkCd - dt);
      for (let i = 1; i < u.cds.length; i++) u.cds[i] = Math.max(0, u.cds[i] - dt);
      if (u.stats.regen > 0) this.heal(u, u.stats.regen * dt, true);
      if (u.kind === 'hero') {
        this.giveGold(u, 3.2 * dt, false);
        // passive cultivation; heroes behind the enemy average level cultivate faster
        const foes = this.units.filter((h) => h.kind === 'hero' && h.team !== u.team);
        const avg = foes.length ? foes.reduce((a, h) => a + h.level, 0) / foes.length : u.level;
        this.giveXp(u, dt * (2 + Math.max(0, avg - u.level) * 3));
        const f = FOUNTAIN[u.team as 0 | 1];
        if (Math.hypot(u.x - f.x, u.z - f.z) < f.r) this.heal(u, u.stats.maxHp * 0.14 * dt, true);
        const ef = FOUNTAIN[(1 - u.team) as 0 | 1];
        if (Math.hypot(u.x - ef.x, u.z - ef.z) < ef.r + 2) { u.hp -= 500 * dt; if (u.hp <= 0) { const core = this.units.find((s) => s.kind === 'core' && s.team !== u.team); this.kill(u, core ?? u); } }
      }
    }

    // control
    for (const u of this.units) {
      if (!u.alive) continue;
      if (u.dash) { this.stepDash(u, dt); continue; }
      if (u.kind === 'hero') this.heroControl(u, inputs.get(u.id) ?? emptyInput(), dt);
      else this.npcBehaviour(u, dt);
    }

    this.resolveCollisions();
    this.stepProjectiles(dt);
    this.stepZones(dt);
    this.stepPickups();
    this.updateAnims(dt);
    // cleanup dead non-heroes after a while
    this.units = this.units.filter((u) => {
      const keep = u.alive || u.kind === 'hero' || u.kind === 'tower' || u.kind === 'core' || u.animT < 3 || (u.campId >= 0 && u.kind === 'beast' && this.campRespawn[u.campId] >= 0 && u.animT < 3);
      if (!keep) this.byId.delete(u.id);
      return keep;
    });
    this.projectiles = this.projectiles.filter((p) => p.alive);
    this.zones = this.zones.filter((z) => z.alive);
    this.pickups = this.pickups.filter((p) => p.alive);

    if (this.time >= m.duration) {
      const [a, b] = m.score;
      if (a !== b) this.endMatch(a > b ? 0 : 1, `Time — ${a} to ${b} in kills`);
      else {
        const hpOf = (t: Team) => this.units.filter((s) => (s.kind === 'tower' || s.kind === 'core') && s.team === t).reduce((acc, s) => acc + (s.alive ? s.hp : 0), 0);
        const ha = hpOf(0), hb = hpOf(1);
        if (Math.abs(ha - hb) > 1) this.endMatch(ha > hb ? 0 : 1, 'Time — kills tied, decided by structures');
        else this.endMatch(-1, 'Time — perfectly matched');
      }
    }
  }

  private respawn(u: Unit) {
    const f = FOUNTAIN[u.team as 0 | 1];
    u.alive = true;
    u.x = u.px = f.x + (this.rng() - 0.5) * 3;
    u.z = u.pz = f.z + (this.rng() - 0.5) * 3;
    u.statuses = [];
    this.recalc(u);
    u.hp = u.stats.maxHp;
    u.anim = 'idle'; u.animT = 0; u.targetId = -1;
    if (this.match.dragonQiTeam === u.team) this.addStatus(u, 'dragonqi', this.match.dragonQiUntil - this.time, 1);
    this.events.push({ t: 'spawn', unit: u.id });
  }

  private stepDash(u: Unit, dt: number) {
    const ds = u.dash!;
    const dx = ds.tx - u.x, dz = ds.tz - u.z;
    const d = Math.hypot(dx, dz);
    const stepLen = ds.speed * dt;
    if (d <= stepLen) { u.x = ds.tx; u.z = ds.tz; }
    else { u.x += (dx / d) * stepLen; u.z += (dz / d) * stepLen; }
    if (ds.onHit) {
      for (const e of this.enemiesInRadius(u.team, u.x, u.z, u.radius + 1.2, true)) {
        if (ds.hitIds.has(e.id) || !this.targetable(u, e)) continue;
        ds.hitIds.add(e.id);
        ds.onHit(this, e);
      }
    }
    if (d <= stepLen) {
      u.dash = null;
      ds.onEnd?.(this);
    }
  }

  private stepProjectiles(dt: number) {
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (p.homing >= 0) {
        const t = this.get(p.homing);
        if (!t || !t.alive) { p.alive = false; this.events.push({ t: 'projectile', proj: p.id, kind: p.kind, phase: 'end', x: p.x, z: p.z }); continue; }
        const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
        if (d <= p.speed * dt + t.radius) {
          p.x = t.x; p.z = t.z;
          p.alive = false;
          const o = this.get(p.owner);
          if (o) p.onHit(this, t, p);
          this.events.push({ t: 'projectile', proj: p.id, kind: p.kind, phase: 'hit', x: p.x, z: p.z });
          continue;
        }
        p.dx = dx / d; p.dz = dz / d;
      }
      const step = p.speed * dt;
      p.x += p.dx * step; p.z += p.dz * step; p.traveled += step;
      if (p.homing < 0) {
        const o = this.get(p.owner);
        for (const e of this.units) {
          if (!e.alive || e.team === p.team || p.hitIds.has(e.id)) continue;
          if (o && !this.targetable(o, e)) continue;
          if (Math.hypot(e.x - p.x, e.z - p.z) <= e.radius + p.radius) {
            p.hitIds.add(e.id);
            if (o) p.onHit(this, e, p);
            this.events.push({ t: 'projectile', proj: p.id, kind: p.kind, phase: 'hit', x: p.x, z: p.z });
            if (!p.pierce) { p.alive = false; break; }
          }
        }
      }
      if (p.alive && p.traveled >= p.range) {
        p.alive = false;
        this.events.push({ t: 'projectile', proj: p.id, kind: p.kind, phase: 'end', x: p.x, z: p.z });
      }
    }
  }

  private stepZones(dt: number) {
    for (const z of this.zones) {
      if (!z.alive) continue;
      z.age += dt;
      z.life -= dt;
      if (z.followOwner) { const o = this.get(z.owner); if (o && o.alive) { z.x = o.x; z.z = o.z; } }
      if (z.trap) {
        if (z.age >= z.delay && this.enemiesInRadius(z.team, z.x, z.z, z.radius, false).length) {
          z.onTrigger(this, z);
          z.alive = false;
          this.events.push({ t: 'zone', zone: z.id, kind: z.kind, x: z.x, z: z.z, radius: z.radius, phase: 'trigger' });
          continue;
        }
      } else if (z.ticks > 0 && z.age >= z.delay) {
        z.onTrigger(this, z);
        z.ticks--;
        this.events.push({ t: 'zone', zone: z.id, kind: z.kind, x: z.x, z: z.z, radius: z.radius, phase: 'trigger' });
        z.delay += z.interval > 0 ? z.interval : 1e9;
      }
      if (z.life <= 0) { z.alive = false; this.events.push({ t: 'zone', zone: z.id, kind: z.kind, x: z.x, z: z.z, radius: z.radius, phase: 'end' }); }
    }
  }

  private stepPickups() {
    for (const p of this.pickups) {
      if (!p.alive) continue;
      for (const h of this.units) {
        if (h.kind !== 'hero' || !h.alive || Math.hypot(h.x - p.x, h.z - p.z) > 1.9) continue;
        p.alive = false;
        this.heal(h, h.stats.maxHp * 0.3);
        this.addStatus(h, 'haste', 3, 0.25);
        this.giveGold(h, 80);
        this.giveXp(h, 60);
        this.events.push({ t: 'pickup', unit: h.id, x: p.x, z: p.z });
        if (h.isPlayer) this.events.push({ t: 'announce', text: 'Spirit Pill consumed', sub: '+30% HP · +80 stones · swiftness', team: h.team, style: 'info' });
        break;
      }
    }
  }

  private updateAnims(dt: number) {
    for (const u of this.units) u.animT += dt;
  }

  drainEvents(): GameEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }
}
