import { it } from 'vitest';
import { BotBrain } from '../src/game/ai';
import { World, emptyInput, type HeroInput } from '../src/game/world';
it('burst diag', () => {
  const w = new World([{ heroId: 'lei', team: 0, isPlayer: true }, { heroId: 'yun', team: 0, isPlayer: false }, { heroId: 'shi', team: 0, isPlayer: false },
    { heroId: 'hua', team: 1, isPlayer: false }, { heroId: 'lei', team: 1, isPlayer: false }, { heroId: 'yun', team: 1, isPlayer: false }], 9);
  const p = w.player!; p.level = 6; w.recalc(p); p.hp = p.stats.maxHp;
  w.heroes().filter((h) => h.team === 1).forEach((h, i) => { h.x = h.px = -2 + i * 1.5; h.z = h.pz = -4 - i; });
  p.x = p.px = -4; p.z = p.pz = 3;
  const bots = new BotBrain('adept');
  for (let i = 0; i < 120; i++) {
    const inputs = new Map<number, HeroInput>();
    for (const h of w.heroes()) inputs.set(h.id, h.isPlayer ? emptyInput() : bots.think(w, h));
    w.step(1 / 60, inputs);
    for (const e of w.drainEvents()) {
      if (e.t === 'damage' && e.target === p.id) console.log(w.time.toFixed(2), w.get(e.source)?.name, w.get(e.source)?.kind, e.kind, e.amount, 'hp', Math.round(p.hp));
      if (e.t === 'cast') console.log(w.time.toFixed(2), 'cast', w.get(e.unit)?.name, e.skill);
    }
  }
}, 60000);
