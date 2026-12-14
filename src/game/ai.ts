import { BUILDS, CAMPS, FOUNTAIN, HEROES, LANE, SLOT_DODGE, SLOT_PILL, SLOT_RECALL, SLOT_ULT, itemById } from './data';
import type { Unit } from './types';
import { emptyInput, type HeroInput, type World } from './world';

interface BotMemory {
  nextThink: number;
  mode: 'lane' | 'jungle' | 'fight' | 'retreat' | 'boss';
  targetId: number;
  goalX: number;
  goalZ: number;
  castDelay: number;
  role: 'lane' | 'jungle';
}

export type Difficulty = 'novice' | 'adept' | 'master';
const DIFF = {
  novice: { think: 0.45, castChance: 0.35, dodgeChance: 0.1, aimError: 2.4, gap: 1.8 },
  adept: { think: 0.25, castChance: 0.6, dodgeChance: 0.3, aimError: 1.1, gap: 1.0 },
  master: { think: 0.12, castChance: 0.9, dodgeChance: 0.55, aimError: 0.35, gap: 0.55 },
};

const dist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

export class BotBrain {
  mem = new Map<number, BotMemory>();
  constructor(public difficulty: Difficulty = 'adept', public allyDifficulty: Difficulty = 'adept') {}

  private memFor(w: World, u: Unit): BotMemory {
    let m = this.mem.get(u.id);
    if (!m) {
      // one jungler per team: the 2nd hero on each side
      const teamHeroes = w.heroes().filter((h) => h.team === u.team);
      const idx = teamHeroes.indexOf(u);
      m = { nextThink: 0, mode: 'lane', targetId: -1, goalX: u.x, goalZ: u.z, castDelay: 0, role: idx === 1 ? 'jungle' : 'lane' };
      this.mem.set(u.id, m);
    }
    return m;
  }

  think(w: World, u: Unit): HeroInput {
    const inp = emptyInput();
    if (!u.alive) return inp;
    const m = this.memFor(w, u);
    const p = DIFF[u.team === 0 ? this.allyDifficulty : this.difficulty];
    this.shop(w, u);

    const hpPct = u.hp / u.stats.maxHp;
    const f = FOUNTAIN[u.team as 0 | 1];
    const enemyHeroes = w.heroes().filter((h) => h.alive && h.team !== u.team);
    const nearFoes = enemyHeroes.filter((h) => dist(h, u) < 12);
    const allies = w.heroes().filter((h) => h.alive && h.team === u.team && h !== u);

    // ---------- re-evaluate mode
    if (w.time >= m.nextThink) {
      m.nextThink = w.time + p.think * (0.7 + w.rng() * 0.6);
      if (m.mode === 'retreat') {
        if (hpPct > 0.92 || (dist(u, f) > 30 && hpPct > 0.6)) m.mode = m.role;
      } else if (hpPct < 0.28 || (hpPct < 0.45 && nearFoes.length >= 2)) {
        m.mode = 'retreat';
      } else {
        const target = this.pickFightTarget(w, u, enemyHeroes, allies);
        if (target) {
          if (m.mode !== 'fight' || m.targetId !== target.id) m.castDelay = Math.max(m.castDelay, w.time + p.gap * 0.5);
          m.mode = 'fight'; m.targetId = target.id;
        }
        else {
          const boss = w.units.find((b) => b.alive && b.kind === 'boss');
          const alliesNearBoss = boss ? allies.filter((a) => dist(a, boss) < 20).length : 0;
          if (boss && (u.level >= 6 || alliesNearBoss >= 1) && dist(u, boss) < 45 && hpPct > 0.5 && (boss.variant === 'behemoth' || m.role === 'jungle')) {
            m.mode = 'boss'; m.targetId = boss.id;
          } else m.mode = m.role;
        }
      }
    }

    // ---------- act
    switch (m.mode) {
      case 'retreat': {
        if (u.recallAt > 0) break; // channelling: stand still
        if (dist(u, f) > 25 && !nearFoes.some((h) => dist(h, u) < 13)) { inp.cast = SLOT_RECALL; break; }
        this.moveTo(w, u, inp, f.x, f.z);
        const chaser = nearFoes.find((h) => dist(h, u) < 6);
        if (chaser && u.cds[SLOT_DODGE] <= 0 && w.rng() < p.dodgeChance) { inp.cast = SLOT_DODGE; inp.aimX = f.x; inp.aimZ = f.z; }
        else if (u.cds[SLOT_PILL] <= 0 && hpPct < 0.5) inp.cast = SLOT_PILL;
        // mobility skills that move away
        if (!inp.cast && chaser && hpPct < 0.25) this.escapeSkill(w, u, inp, f.x, f.z);
        break;
      }
      case 'fight': {
        const t = w.get(m.targetId);
        if (!t || !t.alive || dist(t, u) > 16) { m.mode = m.role; m.nextThink = 0; break; }
        this.fight(w, u, t, inp, p);
        break;
      }
      case 'boss': {
        const b = w.get(m.targetId);
        if (!b || !b.alive) { m.mode = m.role; m.nextThink = 0; break; }
        this.fightNeutral(w, u, b, inp, p);
        break;
      }
      case 'jungle': {
        const camp = this.pickCamp(w, u);
        if (camp) {
          const beast = w.units.filter((b) => b.alive && b.campId === camp.id).sort((a, b) => dist(a, u) - dist(b, u))[0];
          if (beast && dist(beast, u) < 8) this.fightNeutral(w, u, beast, inp, p);
          else this.moveTo(w, u, inp, camp.x, camp.z);
        } else this.lane(w, u, inp, p);
        break;
      }
      default:
        this.lane(w, u, inp, p);
    }
    // stuck pill usage
    if (!inp.cast && hpPct < 0.4 && u.cds[SLOT_PILL] <= 0 && u.recallAt <= 0) inp.cast = SLOT_PILL;
    // recall to shop when rich and idle in lane
    if (!inp.cast && m.mode === m.role && u.recallAt <= 0 && dist(u, f) > 30 && nearFoes.length === 0) {
      if (hpPct < 0.45) { inp.cast = SLOT_RECALL; inp.mx = inp.mz = 0; inp.attack = false; }
    }
    if (u.recallAt > 0 && !inp.cast) { inp.mx = inp.mz = 0; inp.attack = false; }
    return inp;
  }

  private shop(w: World, u: Unit) {
    const build = BUILDS[u.heroId!];
    const next = build.find((id) => !u.items.includes(id));
    if (next && u.gold >= itemById(next).cost) w.buyItem(u, next);
  }

  private pickFightTarget(w: World, u: Unit, foes: Unit[], allies: Unit[]): Unit | null {
    let best: Unit | null = null, bestScore = -Infinity;
    for (const e of foes) {
      const d = dist(e, u);
      if (d > 13) continue;
      // avoid diving under enemy towers unless the target is very low
      const enemyTower = w.units.find((s) => s.alive && (s.kind === 'tower' || s.kind === 'core') && s.team === e.team && dist(s, e) < s.stats.atkRange + 1);
      const ePct = e.hp / e.stats.maxHp;
      if (enemyTower && ePct > 0.3 && !w.units.some((m) => m.alive && m.kind === 'minion' && m.team === u.team && dist(m, enemyTower) < 9)) continue;
      const alliesNear = allies.filter((a) => dist(a, e) < 12).length;
      const foesNear = foes.filter((f) => dist(f, e) < 10).length;
      const myPower = (u.hp / u.stats.maxHp) * (1 + u.level * 0.2 + u.items.length * 0.12) + alliesNear * 0.8;
      const theirPower = ePct * (1 + e.level * 0.2 + e.items.length * 0.12) + (foesNear - 1) * 0.8;
      const score = myPower - theirPower - d * 0.04 + (1 - ePct);
      if (score > -0.1 && score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  private pickCamp(w: World, u: Unit) {
    let best: (typeof CAMPS)[number] | null = null, bd = Infinity;
    for (const c of CAMPS) {
      if (!w.units.some((b) => b.alive && b.campId === c.id)) continue;
      // prefer own side (x - z sign)
      const own = u.team === 0 ? c.x - c.z < 0 : c.x - c.z > 0;
      const d = dist(c, u) + (own ? 0 : 25);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  private moveTo(w: World, u: Unit, inp: HeroInput, x: number, z: number) {
    if (Math.hypot(x - u.x, z - u.z) < 0.6) return;
    const [sx, sz] = w.steer(u, x, z);
    inp.mx = sx; inp.mz = sz;
  }

  private escapeSkill(w: World, u: Unit, inp: HeroInput, x: number, z: number) {
    const id = u.heroId!;
    const slot = id === 'lei' ? 3 : id === 'hua' ? 3 : id === 'yun' ? 1 : 1;
    if (u.cds[slot] <= 0) { inp.cast = slot; inp.aimX = x; inp.aimZ = z; }
  }

  private trySkills(w: World, u: Unit, t: Unit, inp: HeroInput, p: (typeof DIFF)[Difficulty], vsHero: boolean) {
    const m = this.mem.get(u.id)!;
    if (w.time < m.castDelay) return;
    const def = HEROES[u.heroId!];
    const d = dist(t, u);
    const order = [4, 1, 2, 3];
    for (const slot of order) {
      if (!w.skillReady(u, slot)) continue;
      const sk = def.skills[slot - 1];
      if (slot === SLOT_ULT && !vsHero && t.kind !== 'boss') continue;
      if (slot === SLOT_ULT && vsHero && t.hp / t.stats.maxHp > 0.85 && u.level < 8) continue;
      if (w.rng() > p.castChance * 0.35) continue;
      let ok = false;
      if (sk.aim === 'self') ok = d <= (sk.radius ?? 3) + (sk.range === 0 ? 6 : 0) || (sk.range === 0 && u.hp < u.stats.maxHp * 0.7);
      else ok = d <= sk.range * 0.92;
      // Movement skills: Lei/Hua R = reposition, only use offensively if far
      if ((u.heroId === 'lei' || u.heroId === 'hua') && slot === 3) ok = d < 4 && vsHero;
      if (!ok) continue;
      const err = p.aimError;
      // lead the target a bit
      inp.cast = slot;
      m.castDelay = w.time + p.gap * (0.7 + w.rng() * 0.6);
      inp.aimX = t.x + (t.x - t.px) * 8 + (w.rng() - 0.5) * err;
      inp.aimZ = t.z + (t.z - t.pz) * 8 + (w.rng() - 0.5) * err;
      if ((u.heroId === 'lei' || u.heroId === 'hua') && slot === 3) { inp.aimX = u.x - (t.x - u.x); inp.aimZ = u.z - (t.z - u.z); }
      return;
    }
  }

  private fight(w: World, u: Unit, t: Unit, inp: HeroInput, p: (typeof DIFF)[Difficulty]) {
    this.trySkills(w, u, t, inp, p, true);
    const d = dist(t, u);
    const ranged = HEROES[u.heroId!].ranged;
    u.targetId = t.id;
    inp.attack = true;
    if (ranged && d < u.stats.atkRange * 0.45 && u.atkCd > 0.15) {
      // kite
      const [ax, az] = [u.x - (t.x - u.x), u.z - (t.z - u.z)];
      this.moveTo(w, u, inp, ax, az);
    } else if (d > u.stats.atkRange + t.radius + u.radius) {
      inp.attack = true; // world will path toward target
    }
    // react to incoming big skills by dodging occasionally
    if (!inp.cast && u.cds[SLOT_DODGE] <= 0 && (t.anim === 'ult' && t.animT < 0.2) && w.rng() < p.dodgeChance) {
      inp.cast = SLOT_DODGE;
      inp.aimX = u.x + (u.z - t.z); inp.aimZ = u.z - (u.x - t.x);
    }
  }

  private fightNeutral(w: World, u: Unit, t: Unit, inp: HeroInput, p: (typeof DIFF)[Difficulty]) {
    u.targetId = t.id;
    inp.attack = true;
    if (w.rng() < 0.25) this.trySkills(w, u, t, inp, p, false);
  }

  /** Relative strength of nearby enemy heroes vs allies (>1 = outmatched). */
  private danger(w: World, u: Unit): number {
    const power = (h: Unit) => (h.hp / h.stats.maxHp) * (1 + h.level * 0.25 + h.items.length * 0.15);
    let foe = 0, ally = power(u);
    for (const h of w.heroes()) {
      if (!h.alive || h === u) continue;
      const d = dist(h, u);
      if (h.team !== u.team && d < 15) foe += power(h);
      else if (h.team === u.team && d < 12) ally += power(h);
    }
    const ownTower = w.units.some((s) => s.alive && (s.kind === 'tower' || s.kind === 'core') && s.team === u.team && dist(s, u) < 10);
    if (ownTower) ally += 1.5;
    return foe / Math.max(0.1, ally);
  }

  private lane(w: World, u: Unit, inp: HeroInput, p: (typeof DIFF)[Difficulty]) {
    if (this.danger(w, u) > 1.25) {
      // outmatched: fall back behind the nearest own structure
      const own = w.units.filter((s) => s.alive && (s.kind === 'tower' || s.kind === 'core') && s.team === u.team).sort((a, b) => dist(a, u) - dist(b, u))[0];
      if (own) {
        const sign = u.team === 0 ? -1 : 1;
        this.moveTo(w, u, inp, own.x + sign * 3, own.z - sign * 3);
        const near = w.nearestEnemy(u, u.stats.atkRange + 1, (e) => e.kind === 'minion');
        if (near && dist(own, u) < 8) { u.targetId = near.id; inp.attack = true; inp.mx = inp.mz = 0; }
        return;
      }
    }
    // follow the front-most allied minion, fight whatever is near it
    const minions = w.units.filter((m) => m.alive && m.kind === 'minion' && m.team === u.team);
    const progress = (x: number, z: number) => (u.team === 0 ? x - z : z - x);
    let front: Unit | null = null;
    for (const m of minions) if (!front || progress(m.x, m.z) > progress(front.x, front.z)) front = m;
    const enemyNear = w.nearestEnemy(u, 9, (e) => e.kind === 'minion') ?? w.nearestEnemy(u, 9, (e) => (e.kind === 'tower' || e.kind === 'core') && minions.some((m) => dist(m, e) < 10));
    if (enemyNear) {
      u.targetId = enemyNear.id;
      inp.attack = true;
      if (enemyNear.kind === 'minion' && w.rng() < 0.04) this.trySkills(w, u, enemyNear, inp, p, false);
      return;
    }
    if (front) {
      const sign = u.team === 0 ? -1 : 1; // stay slightly behind the wave
      this.moveTo(w, u, inp, front.x + sign * 2.2, front.z - sign * 2.2);
    } else {
      // hold behind own outer-most alive tower
      const towers = w.units.filter((s) => s.alive && s.kind === 'tower' && s.team === u.team);
      towers.sort((a, b) => progress(b.x, b.z) - progress(a.x, a.z));
      const hold = towers[0] ?? { x: LANE[u.team === 0 ? 1 : 7][0], z: LANE[u.team === 0 ? 1 : 7][1] };
      const sign = u.team === 0 ? -1 : 1;
      this.moveTo(w, u, inp, hold.x + sign * 3, hold.z - sign * 3);
    }
  }
}
