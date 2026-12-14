import { describe, expect, it } from 'vitest';
import { FOUNTAIN, SLOT_RECALL } from '../src/game/data';
import { World, emptyInput } from '../src/game/world';

const step = (w: World, n: number, inputs = new Map()) => { for (let i = 0; i < n; i++) w.step(1 / 60, inputs); };

describe('mechanics', () => {
  it('recall teleports to fountain after 3s and cancels on damage', () => {
    const w = new World([{ heroId: 'yun', team: 0, isPlayer: true }, { heroId: 'lei', team: 1, isPlayer: false }], 5);
    const p = w.player!;
    p.x = 0; p.z = 0;
    const inp = emptyInput(); inp.cast = SLOT_RECALL;
    w.step(1 / 60, new Map([[p.id, inp]]));
    expect(p.recallAt).toBeGreaterThan(0);
    step(w, 60 * 3 + 5);
    expect(Math.hypot(p.x - FOUNTAIN[0].x, p.z - FOUNTAIN[0].z)).toBeLessThan(3);

    p.x = 0; p.z = 0;
    w.step(1 / 60, new Map([[p.id, inp]]));
    const e = w.heroes().find((h) => h.team === 1)!;
    w.dealDamage(e, p, 50, 'skill');
    expect(p.recallAt).toBe(0);
  });

  it('bots chase a chosen target beyond basic range', () => {
    const w = new World([{ heroId: 'shi', team: 0, isPlayer: false }], 5);
    const h = w.heroes()[0];
    const wolf = w.units.find((u) => u.variant === 'wolf')!;
    h.x = wolf.x + 7; h.z = wolf.z;
    h.targetId = wolf.id;
    const before = Math.hypot(h.x - wolf.x, h.z - wolf.z);
    const inp = emptyInput(); inp.attack = true;
    for (let i = 0; i < 30; i++) w.step(1 / 60, new Map([[h.id, inp]]));
    expect(Math.hypot(h.x - wolf.x, h.z - wolf.z)).toBeLessThan(before);
  });

  it('a hero killed by a neutral beast does not score for anyone', () => {
    const w = new World([{ heroId: 'lei', team: 0, isPlayer: true }], 5);
    const p = w.player!;
    const wolf = w.units.find((u) => u.variant === 'wolf')!;
    p.hp = 1;
    w.dealDamage(wolf, p, 500, 'basic');
    expect(p.alive).toBe(false);
    expect(w.match.score).toEqual([0, 0]);
  });

  it('ultimate stays locked until level 4', () => {
    const w = new World([{ heroId: 'hua', team: 0, isPlayer: true }], 5);
    const p = w.player!;
    expect(w.tryCast(p, 4, p.x + 3, p.z)).toBe(false);
    p.level = 4;
    expect(w.tryCast(p, 4, p.x + 3, p.z)).toBe(true);
  });
});
