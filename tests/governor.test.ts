import { describe, expect, it } from 'vitest';
import { Governor, levelsFor } from '../src/render/governor';

const run = (g: Governor, ms: number, seconds: number) => {
  for (let t = 0; t < seconds; t += ms / 1000) g.frame(ms / 1000);
};

describe('quality governor', () => {
  it('builds levels from pixel ratio down to shadows then post', () => {
    const L = levelsFor('high', 2);
    expect(L[0]).toEqual({ pixelRatio: 2, shadowSize: 2048, post: true });
    expect(L.map((l) => l.pixelRatio)).toEqual([2, 1.5, 1, 0.85, 0.85, 0.85]);
    expect(L[L.length - 2].shadowSize).toBe(1024);
    expect(L[L.length - 1].post).toBe(false);
    expect(levelsFor('low', 1).every((l) => !l.post)).toBe(true);
  });

  it('stays put at 60 fps', () => {
    const changes: number[] = [];
    const g = new Governor(levelsFor('high', 2), (_, i) => changes.push(i));
    run(g, 16.7, 30);
    expect(changes).toEqual([]);
  });

  it('steps down after two slow seconds and ignores a single hitch', () => {
    const changes: number[] = [];
    const g = new Governor(levelsFor('high', 2), (_, i) => changes.push(i));
    run(g, 16.7, 3);
    g.frame(0.2); // one 200 ms hitch
    run(g, 16.7, 3);
    expect(changes).toEqual([]);
    run(g, 33, 2.2);
    expect(changes).toEqual([1]);
  });

  it('probes up after clean time and locks out a level that fails the probe', () => {
    const changes: number[] = [];
    const g = new Governor(levelsFor('high', 2), (_, i) => changes.push(i));
    run(g, 33, 2.2); // -> 1
    run(g, 16.7, 9); // clean -> probe 0
    expect(changes).toEqual([1, 0]);
    run(g, 33, 2.2); // probe fails -> back to 1, level 0 marked bad
    expect(changes).toEqual([1, 0, 1]);
    run(g, 16.7, 30); // never retries 0
    expect(changes).toEqual([1, 0, 1]);
    expect(g.level).toBe(1);
  });
});
