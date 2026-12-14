import { test } from 'vitest';
import { World } from '../src/game/world';
import { BotBrain } from '../src/game/ai';
import type { HeroId } from '../src/game/types';

test('who kills each hero, and where', () => {
  const agg: Record<string, Record<string, number>> = {};
  for (let seed = 1; seed <= 8; seed++) {
    const lineup: HeroId[][] = [['yun', 'lei', 'hua'], ['shi', 'lei', 'hua']];
    for (const swap of [false, true]) {
      const L = swap ? [lineup[1], lineup[0]] : lineup;
      const w = new World([...L[0].map((h) => ({ heroId: h, team: 0 as const, isPlayer: false })), ...L[1].map((h) => ({ heroId: h, team: 1 as const, isPlayer: false }))], seed, 600);
      const b = new BotBrain('adept', 'adept');
      while (!w.match.over) {
        const inp = new Map();
        for (const u of w.heroes()) inp.set(u.id, b.think(w, u));
        w.step(1 / 60, inp);
        for (const e of w.drainEvents()) {
          if (e.t !== 'death') continue;
          const v = w.get(e.unit)!; if (v.kind !== 'hero') continue;
          const k = w.get(e.killer);
          const nearTower = w.units.some((s) => s.alive && (s.kind === 'tower' || s.kind === 'core') && s.team !== v.team && Math.hypot(s.x - v.x, s.z - v.z) < 9);
          const key = `${k?.kind === 'hero' ? 'hero' : k?.kind ?? '?'}${nearTower ? '@tower' : ''}`;
          (agg[v.heroId!] ??= {})[key] = ((agg[v.heroId!] ??= {})[key] ?? 0) + 1;
        }
      }
    }
  }
  console.log(JSON.stringify(agg, null, 1));
}, 300000);
