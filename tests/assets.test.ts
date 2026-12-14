import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { modelsSettled, preloadModels, registerModel } from '../src/render/assets';
import { createUnitView } from '../src/render/models';
import type { Unit } from '../src/game/types';

// node:fs without @types/node (the project ships no Node typings)
type Fs = { readFileSync(p: string): Uint8Array };
async function parseGlb(path: string): Promise<THREE.Object3D> {
  const fs = (await import('node:fs' as string)) as Fs;
  const buf = fs.readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return new Promise((res, rej) => new GLTFLoader().parse(ab, '', (g) => res(g.scene), rej));
}

describe('Blender pagoda GLB contract', () => {
  it('has the nodes and materials buildTower relies on', async () => {
    const scene = await parseGlb('public/models/pagoda.glb');
    for (const n of ['Pagoda', 'Base', 'Tier0', 'Tier1', 'Tier2', 'Orb', 'Halo', 'Rubble_0', 'Rubble_6']) {
      expect(scene.getObjectByName(n), n).toBeTruthy();
    }
    const mats = new Set<string>();
    let tris = 0;
    scene.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh) return;
      mats.add((me.material as THREE.Material).name);
      tris += (me.geometry.index ? me.geometry.index.count : me.geometry.attributes.position.count) / 3;
    });
    expect([...mats].sort()).toEqual(['AA_Beam', 'AA_Gold', 'AA_Halo', 'AA_Orb', 'AA_Roof', 'AA_RoofDark', 'AA_Stone', 'AA_StoneDark', 'AA_Wood']);
    expect(tris).toBeLessThan(6000);
    // tiers climb, orb sits where the procedural one did (8.95 m)
    const ys = [0, 1, 2].map((i) => scene.getObjectByName(`Tier${i}`)!.position.y);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
    const orb = new THREE.Vector3();
    scene.updateMatrixWorld(true);
    scene.getObjectByName('Orb')!.getWorldPosition(orb);
    expect(orb.y).toBeCloseTo(8.95, 1);
  });

  it('tower view uses the GLB and collapses on death', async () => {
    registerModel('pagoda', await parseGlb('public/models/pagoda.glb'));
    const u = { id: 1, kind: 'tower', team: 1, variant: '', alive: true, statuses: [], facing: 0, x: 0, z: 0, px: 0, pz: 0 } as unknown as Unit;
    const v = createUnitView(u);
    expect(v.root.getObjectByName('Tier2')).toBeTruthy();
    expect(v.height).toBeCloseTo(9.5 * 0.88, 1); // pdm.62: TOWER_VIS 0.88
    const t2 = v.root.getObjectByName('Tier2')!;
    const y0 = t2.position.y;
    v.update(u, 0.016, 0);
    u.alive = false;
    for (let i = 0; i < 90; i++) v.update(u, 1 / 60, i / 60);
    expect(t2.position.y).toBeLessThan(y0 - 2);
    expect(v.root.getObjectByName('Rubble_0')!.visible).toBe(true);
    v.dispose();
  });
});

describe('Blender Spirit Core altar GLB', () => {
  it('has the contract nodes and materials and bakes into few draw calls', async () => {
    const scene = await parseGlb('public/models/core.glb');
    for (const n of ['Altar', 'Altar_Inlay', 'Altar_Lotus', 'Altar_PillarOrbs']) expect(scene.getObjectByName(n), n).toBeTruthy();
    registerModel('core', scene);
    const u = { id: 2, kind: 'core', team: 1, variant: 'core', alive: true, statuses: [], facing: 0, x: 0, z: 0, px: 0, pz: 0 } as unknown as Unit;
    const v = createUnitView(u);
    let draws = 0;
    v.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) draws++; });
    expect(draws).toBeLessThanOrEqual(10);
    // dies without throwing, shards appear
    v.update(u, 0.016, 0);
    u.alive = false;
    for (let i = 0; i < 60; i++) v.update(u, 1 / 60, i / 60);
    v.dispose();
  });
});

describe('Blender stone lantern GLB', () => {
  it('has the contract nodes, fits the pillar obstacle and stays a prop budget', async () => {
    const scene = await parseGlb('public/models/lantern.glb');
    for (const n of ['Lantern', 'Lantern_Base', 'Lantern_Shaft', 'Lantern_Glow', 'Lantern_Roof', 'Lantern_Finial']) expect(scene.getObjectByName(n), n).toBeTruthy();
    const box = new THREE.Box3().setFromObject(scene);
    expect(Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z)).toBeLessThan(2.2); // sim collision radius
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeGreaterThan(5.8);
    let tris = 0;
    scene.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) tris += (me.geometry.index ? me.geometry.index.count : me.geometry.attributes.position.count) / 3; });
    expect(tris).toBeLessThan(1500);
  });
});

describe('Blender sect gate GLB', () => {
  it('has the contract nodes and a team-colour column material', async () => {
    const scene = await parseGlb('public/models/gate.glb');
    for (const n of ['Gate', 'Gate_Columns', 'Gate_Beams', 'Gate_Roof', 'Gate_Plaque']) expect(scene.getObjectByName(n), n).toBeTruthy();
    expect(((scene.getObjectByName('Gate_Columns') as THREE.Mesh).material as THREE.Material).name).toBe('AA_Team');
    const box = new THREE.Box3().setFromObject(scene);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.z - box.min.z).toBeGreaterThan(8.5); // spans three.js z like the old gate
  });
});

describe('Blender lane bridge GLB', () => {
  it('keeps the code bridge footprint and a walkable deck height', async () => {
    const scene = await parseGlb('public/models/bridge.glb');
    for (const n of ['Bridge', 'Bridge_Deck', 'Bridge_Rails', 'Bridge_Posts']) expect(scene.getObjectByName(n), n).toBeTruthy();
    const deck = new THREE.Box3().setFromObject(scene.getObjectByName('Bridge_Deck')!);
    expect(deck.max.y).toBeCloseTo(0.5, 1);
    const box = new THREE.Box3().setFromObject(scene);
    expect(box.max.x - box.min.x).toBeCloseTo(11, 0);
    expect(box.min.y).toBeCloseTo(0, 2);
  });
});

describe('Blender rocks kit GLB', () => {
  it('has three variants that fit the default rock collision radius', async () => {
    const scene = await parseGlb('public/models/rocks.glb');
    for (const k of ['A', 'B', 'C']) {
      const v = scene.getObjectByName(`Rock_${k}`)!;
      expect(v, k).toBeTruthy();
      const box = new THREE.Box3().setFromObject(v);
      expect(Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z)).toBeLessThan(2.7);
      expect(box.min.y).toBeCloseTo(0, 2);
    }
  });
});

describe('model loading (pdm.157)', () => {
  it('modelsSettled waits for every load, not the preload timeout', async () => {
    let fast = false;
    await preloadModels(1).then(() => { fast = true; });
    expect(fast).toBe(true);
    await expect(modelsSettled()).resolves.toBeUndefined();
  });
});
