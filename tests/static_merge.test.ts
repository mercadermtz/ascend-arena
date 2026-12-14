// The static bake (mergeStatic in src/render/models.ts) must not change what is drawn: for every
// model and a run of animation frames, the baked skinned vertices land where the original parts are.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createUnitView, setStaticMerge } from '../src/render/models';
import type { Unit } from '../src/game/types';

const MODELS: Partial<Unit>[] = [
  { kind: 'hero', heroId: 'yun' }, { kind: 'hero', heroId: 'lei' }, { kind: 'hero', heroId: 'shi' }, { kind: 'hero', heroId: 'hua' },
  ...['wolf', 'boar', 'moth', 'behemoth', 'toad', 'puppet', 'lantern', 'core'].map((v) => ({ kind: (v === 'core' ? 'core' : 'beast') as Unit['kind'], variant: v })),
];

const v3 = new THREE.Vector3();
/** world-space vertex positions of every visible opaque mesh, skinned ones through their bones */
function cloud(root: THREE.Object3D): number[][] {
  root.updateMatrixWorld(true);
  const pts: number[][] = [];
  root.traverse((o) => {
    const me = o as THREE.Mesh;
    if (!me.isMesh || (me.material as THREE.Material).transparent || me.name === 'outline') return;
    for (let q: THREE.Object3D | null = me; q; q = q.parent) if (!q.visible) return;
    const sk = me as THREE.SkinnedMesh;
    if (sk.isSkinnedMesh) sk.skeleton.update();
    const pos = me.geometry.getAttribute('position');
    const inst = (me as THREE.InstancedMesh).isInstancedMesh ? (me as THREE.InstancedMesh).count : 1;
    if (inst > 1) return; // instanced parts are untouched by the bake
    const idx = me.geometry.index;
    const count = idx ? idx.count : pos.count; // walk triangle corners on both sides
    for (let j = 0; j < count; j++) {
      const i = idx ? idx.getX(j) : j;
      v3.fromBufferAttribute(pos, i);
      if (sk.isSkinnedMesh) sk.applyBoneTransform(i, v3);
      v3.applyMatrix4(me.matrixWorld);
      pts.push([v3.x, v3.y, v3.z]);
    }
  });
  return pts;
}

function sig(pts: number[][]) {
  // order-independent summary: count, centroid, bounds, second moments
  const n = pts.length;
  const c = [0, 0, 0], q = [0, 0, 0], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { c[k] += p[k]; q[k] += p[k] * p[k]; lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  return { n, c: c.map((x) => x / n), q: q.map((x) => x / n), lo, hi };
}

function run(patch: Partial<Unit>, baked: boolean) {
  setStaticMerge(baked);
  const u = {
    id: 7, team: 0, variant: '', alive: true, statuses: [], facing: 0.7, x: 0, z: 0, px: 0, pz: 0,
    anim: 'run', animT: 0, animTag: '', ...patch,
  } as unknown as Unit;
  const v = createUnitView(u);
  const out: ReturnType<typeof sig>[] = [];
  const seq: [string, number][] = [['run', 0.3], ['attack', 0.2], ['cast', 0.25], ['ult', 0.5], ['idle', 0.2]];
  let time = 0;
  for (const [anim, dur] of seq) {
    (u as { anim: string }).anim = anim;
    (u as { animT: number }).animT = 0;
    for (let t = 0; t < dur; t += 1 / 30) {
      time += 1 / 30;
      (u as { animT: number }).animT += 1 / 30;
      v.update(u, 1 / 30, time);
    }
    out.push(sig(cloud(v.root)));
  }
  v.dispose();
  setStaticMerge(true);
  return out;
}

describe('static bake keeps every vertex where it was', () => {
  for (const m of MODELS) {
    it(`${m.heroId ?? m.variant}`, () => {
      const a = run(m, false);
      const b = run(m, true);
      for (let i = 0; i < a.length; i++) {
        expect(b[i].n).toBe(a[i].n);
        for (const k of ['c', 'q', 'lo', 'hi'] as const) {
          for (let j = 0; j < 3; j++) expect(b[i][k][j]).toBeCloseTo(a[i][k][j], 3);
        }
      }
    });
  }
});
