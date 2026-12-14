import { describe, expect, it } from 'vitest';
import { BotBrain } from '../src/game/ai';
import { HERO_IDS } from '../src/game/data';
import { World, emptyInput, type HeroInput } from '../src/game/world';

function runMatch(seed: number, duration = 600) {
  const w = new World([
    { heroId: 'yun', team: 0, isPlayer: false },
    { heroId: 'shi', team: 0, isPlayer: false },
    { heroId: 'lei', team: 0, isPlayer: false },
    { heroId: 'hua', team: 1, isPlayer: false },
    { heroId: 'lei', team: 1, isPlayer: false },
    { heroId: 'shi', team: 1, isPlayer: false },
  ], seed, duration);
  const bots = new BotBrain('adept', 'adept');
  const dt = 1 / 30;
  const stats = { casts: 0, deaths: 0, towers: 0, levelups: 0, boss: 0 };
  while (!w.match.over && w.time < duration + 1) {
    const inputs = new Map<number, HeroInput>();
    for (const h of w.heroes()) inputs.set(h.id, bots.think(w, h));
    w.step(dt, inputs);
    for (const e of w.drainEvents()) {
      if (e.t === 'cast') stats.casts++;
      if (e.t === 'kill') stats.deaths++;
      if (e.t === 'structure') stats.towers++;
      if (e.t === 'levelup') stats.levelups++;
      if (e.t === 'announce' && e.style === 'boss') stats.boss++;
    }
    for (const u of w.units) {
      if (!Number.isFinite(u.x) || !Number.isFinite(u.z) || !Number.isFinite(u.hp)) throw new Error(`NaN on ${u.name}`);
    }
  }
  return { w, stats };
}

describe('match simulation', () => {
  it('runs a full bot match to a result without NaNs', () => {
    const { w, stats } = runMatch(7);
    console.log(JSON.stringify({ time: Math.round(w.time), score: w.match.score, winner: w.match.winner, reason: w.match.reason, ...stats, levels: w.heroes().map((h) => `${h.heroId}${h.team}:L${h.level} ${h.kills}/${h.deaths}/${h.assists} items${h.items.length}`) }));
    expect(w.match.over).toBe(true);
    expect(stats.casts).toBeGreaterThan(20);
    expect(stats.deaths).toBeGreaterThan(0);
    expect(stats.levelups).toBeGreaterThan(10);
  });

  it('player hero can cast every slot', () => {
    const w = new World([{ heroId: 'yun', team: 0, isPlayer: true }, { heroId: 'lei', team: 1, isPlayer: false }], 3);
    const p = w.player!;
    p.level = 5;
    for (const hid of HERO_IDS) {
      p.heroId = hid;
      for (const slot of [1, 2, 3, 4, 5, 6]) {
        p.cds.fill(0); p.dash = null;
        const inp = emptyInput(); inp.cast = slot; inp.aimX = p.x + 5; inp.aimZ = p.z - 5;
        w.step(1 / 60, new Map([[p.id, inp]]));
        expect(p.cds[slot]).toBeGreaterThan(0);
        for (let i = 0; i < 60; i++) w.step(1 / 60, new Map());
      }
    }
  });

  it('inner tower and core are protected until earlier structures fall', () => {
    const w = new World([{ heroId: 'hua', team: 0, isPlayer: true }], 1);
    const core = w.units.find((u) => u.kind === 'core' && u.team === 1)!;
    const p = w.player!;
    expect(w.dealDamage(p, core, 1000, 'basic')).toBe(0);
  });

  it('several seeds finish', () => {
    for (const s of [11, 23]) {
      const { w, stats } = runMatch(s);
      console.log(s, w.match.score, w.match.reason, stats.towers);
      expect(w.match.over).toBe(true);
    }
  });
});
