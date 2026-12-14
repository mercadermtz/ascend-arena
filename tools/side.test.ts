import { it } from 'vitest';
import { BotBrain } from '../src/game/ai';
import { HERO_IDS } from '../src/game/data';
import { World, type HeroInput } from '../src/game/world';
import { mulberry32 } from '../src/game/rng';
it('side bias', () => {
  let a = 0, b = 0, kA = 0, kB = 0, d = 0;
  for (let s = 0; s < 40; s++) {
    const r = mulberry32(s + 100);
    const line = [0, 1, 2].map(() => HERO_IDS[Math.floor(r() * 4)]);
    const w = new World([...line.map((h) => ({ heroId: h, team: 0 as const, isPlayer: false })), ...line.map((h) => ({ heroId: h, team: 1 as const, isPlayer: false }))], s * 977, 600);
    const bots = new BotBrain('adept', 'adept');
    while (!w.match.over) {
      const inputs = new Map<number, HeroInput>();
      for (const h of w.heroes()) inputs.set(h.id, bots.think(w, h));
      w.step(1 / 30, inputs); w.drainEvents();
    }
    if (w.match.winner === 0) a++; else if (w.match.winner === 1) b++; else d++;
    kA += w.match.score[0]; kB += w.match.score[1];
  }
  console.log('AZURE', a, 'CRIMSON', b, 'draw', d, 'kills', kA, kB);
}, 900000);
