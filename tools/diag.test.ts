import { it } from 'vitest';
import { BotBrain } from '../src/game/ai';
import { World, type HeroInput } from '../src/game/world';
it('diag', () => {
  const a = ['yun', 'shi', 'lei'] as const;
  const w = new World([...a.map((h) => ({ heroId: h, team: 0 as const, isPlayer: false })), ...a.map((h) => ({ heroId: h, team: 1 as const, isPlayer: false }))], 2 * 31, 600);
  const bots = new BotBrain('adept', 'adept');
  let next = 0;
  const kills: string[] = [];
  while (!w.match.over) {
    const inputs = new Map<number, HeroInput>();
    for (const h of w.heroes()) inputs.set(h.id, bots.think(w, h));
    w.step(1 / 30, inputs);
    for (const e of w.drainEvents()) if (e.t === 'kill') { const k = w.get(e.killer)!, v = w.get(e.victim)!; kills.push(`${Math.round(w.time)} ${k.name}${k.team}(${k.kind}) L${k.level} -> ${v.name}${v.team} L${v.level} at ${v.x.toFixed(0)},${v.z.toFixed(0)}`); }
    if (w.time >= next) {
      next += 40;
      console.log(Math.round(w.time), w.heroes().map((h) => `${h.heroId}${h.team} L${h.level} ${bots.mem.get(h.id)?.mode} (${h.x.toFixed(0)},${h.z.toFixed(0)}) hp${Math.round(h.hp)}/${Math.round(h.stats.maxHp)} g${Math.round(h.gold)} it${h.items.length}`).join(' | '));
    }
  }
  console.log(kills.slice(0, 30).join('\n'));
}, 100000);
