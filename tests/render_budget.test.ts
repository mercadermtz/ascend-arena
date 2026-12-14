// Per-model render cost ratchet (docs/THREEJS.md, rule "every asset has a cost").
// Counts draw calls (meshes), triangles and distinct materials for each unit view, and fails
// when a model gets more expensive than tests/render_budgets.json allows.
// Raise a budget only on purpose: UPDATE_BUDGETS=1 npx vitest run tests/render_budget.test.ts
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createUnitView } from '../src/render/models';
import type { Unit } from '../src/game/types';

type Cost = { draws: number; tris: number; materials: number };
type Fs = {
  readFileSync(p: string, enc: string): string;
  writeFileSync(p: string, s: string): void;
  existsSync(p: string): boolean;
};
const BUDGETS = 'tests/render_budgets.json';
const SLACK = 1.05; // 5% headroom on triangles; draws and materials have none

const MODELS: [string, Partial<Unit>][] = [
  ['hero:yun', { kind: 'hero', heroId: 'yun' }],
  ['hero:lei', { kind: 'hero', heroId: 'lei' }],
  ['hero:shi', { kind: 'hero', heroId: 'shi' }],
  ['hero:hua', { kind: 'hero', heroId: 'hua' }],
  ...['wolf', 'boar', 'moth', 'behemoth', 'toad', 'puppet', 'lantern', 'tower', 'core'].map(
    (v) => [v, { kind: v === 'tower' || v === 'core' ? v : 'beast', variant: v }] as [string, Partial<Unit>],
  ),
];

export function measure(root: THREE.Object3D): Cost {
  let draws = 0;
  let tris = 0;
  const mats = new Set<string>();
  root.traverse((o) => {
    const me = o as THREE.Mesh;
    if (!me.isMesh || !me.visible) return;
    const g = me.geometry;
    const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const n = (me as THREE.InstancedMesh).isInstancedMesh ? (me as THREE.InstancedMesh).count : 1;
    draws += 1; // an InstancedMesh is one draw call
    tris += t * n;
    for (const m of Array.isArray(me.material) ? me.material : [me.material]) mats.add(m.uuid);
  });
  return { draws, tris: Math.round(tris), materials: mats.size };
}

describe('render budgets per model', async () => {
  const fs = (await import('node:fs' as string)) as Fs;
  const budgets: Record<string, Cost> = fs.existsSync(BUDGETS) ? JSON.parse(fs.readFileSync(BUDGETS, 'utf8')) : {};
  const update = (globalThis as { process?: { env: Record<string, string> } }).process?.env.UPDATE_BUDGETS === '1';
  const seen: Record<string, Cost> = {};

  for (const [name, patch] of MODELS) {
    it(name, () => {
      const u = { id: 1, team: 0, variant: '', alive: true, statuses: [], facing: 0, x: 0, z: 0, px: 0, pz: 0, ...patch } as unknown as Unit;
      const v = createUnitView(u);
      const c = measure(v.root);
      seen[name] = c;
      v.dispose();
      const b = budgets[name];
      if (!b || update) return;
      expect(c.draws, `${name} draw calls`).toBeLessThanOrEqual(b.draws);
      expect(c.materials, `${name} materials`).toBeLessThanOrEqual(b.materials);
      expect(c.tris, `${name} triangles`).toBeLessThanOrEqual(Math.ceil(b.tris * SLACK));
    });
  }

  it('writes missing budgets (first run or UPDATE_BUDGETS=1)', () => {
    const missing = Object.keys(seen).filter((k) => !budgets[k]);
    if (!update && missing.length === 0) return;
    const next = update ? seen : { ...budgets, ...Object.fromEntries(missing.map((k) => [k, seen[k]])) };
    fs.writeFileSync(BUDGETS, JSON.stringify(next, Object.keys(next).sort().concat(['draws', 'tris', 'materials']), 2) + '\n');
  });
});
