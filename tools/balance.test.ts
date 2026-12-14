import { it } from 'vitest';
import { BotBrain } from '../src/game/ai';
import { World, type HeroInput } from '../src/game/world';
import type { HeroId } from '../src/game/types';

function run(a: HeroId[], b: HeroId[], seed: number, diff: any = 'adept') {
  const w = new World([...a.map((h) => ({ heroId: h, team: 0 as const, isPlayer: false })), ...b.map((h) => ({ heroId: h, team: 1 as const, isPlayer: false }))], seed, 600);
  const bots = new BotBrain(diff, diff);
  while (!w.match.over) {
    const inputs = new Map<number, HeroInput>();
    for (const h of w.heroes()) inputs.set(h.id, bots.think(w, h));
    w.step(1 / 30, inputs);
    w.drainEvents();
  }
  return w;
}
it('balance', () => {
  const lineups: [HeroId[], HeroId[]][] = [
    [['yun', 'shi', 'lei'], ['yun', 'shi', 'lei']],
    [['hua', 'lei', 'shi'], ['hua', 'lei', 'shi']],
    [['yun', 'hua', 'shi'], ['lei', 'lei', 'hua']],
  ];
  const kills: Record<string, number[]> = {};
  let az = 0, cr = 0, dr = 0;
  for (const [a, b] of lineups) for (let s = 1; s <= 4; s++) {
    for (const flip of [false, true]) {
      const w = run(flip ? b : a, flip ? a : b, s * 31 + (flip ? 7 : 0));
      if (w.match.winner === 0) az++; else if (w.match.winner === 1) cr++; else dr++;
      for (const h of w.heroes()) (kills[h.heroId!] ??= []).push(h.kills - h.deaths);
      console.log(`${(flip ? b : a).join(',')} vs ${(flip ? a : b).join(',')} s${s}: ${w.match.score} ${w.match.reason} t=${Math.round(w.time)}`);
    }
  }
  console.log('azure', az, 'crimson', cr, 'draw', dr);
  for (const k in kills) console.log(k, 'avg K-D', (kills[k].reduce((x, y) => x + y, 0) / kills[k].length).toFixed(2));
}, 300000);
