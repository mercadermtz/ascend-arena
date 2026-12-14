// Visual check for src/render/models.ts.
// Query params:
//   ?anim=run          fix every unit to one anim (default: cycle idle/run/attack a/attack b/cast/ult/dodge)
//   ?t=0.2             freeze time (anim time = t within each anim) for repeatable screenshots
//   ?cam=game&focus=4  in-game camera (offset 0,26,17) looking at unit index 4
//   ?cam=top           straight-down-ish overview
//   ?status=1          put stun/shield/slow/root/dragonqi on some units
import * as THREE from 'three';
import { createUnitView, type UnitView } from '../src/render/models';
import type { Unit, UnitKind, Team, AnimState, StatusType } from '../src/game/types';

const q = new URLSearchParams(location.search);
const fixedAnim = q.get('anim') as AnimState | null;
const freeze = q.has('t') ? Number(q.get('t')) : null;
const camMode = q.get('cam') ?? 'row';
const focus = Number(q.get('focus') ?? 0);
const showStatus = q.get('status') === '1';

function mkUnit(id: number, kind: UnitKind, variant: string, team: Team, radius: number, extra: Partial<Unit> = {}): Unit {
  return {
    id, kind, team, name: variant, x: 0, z: 0, px: 0, pz: 0, facing: Math.PI / 2, radius, hp: 1,
    base: {} as Unit['base'], stats: {} as Unit['stats'], alive: true, respawnAt: 0, statuses: [], atkCd: 0,
    anim: 'idle', animT: 0, animTag: 'a', dash: null, lastHitBy: new Map(), level: 1, xp: 0, gold: 0, kills: 0,
    deaths: 0, assists: 0, cds: [], items: [], isPlayer: false, homeX: 0, homeZ: 0, campId: 0, targetId: -1,
    laneIdx: 0, variant, xpValue: 0, goldValue: 0, dmgDealt: 0, dmgTaken: 0, beastKills: 0, ...extra,
  } as Unit;
}

const list: { u: Unit; gap: number; row: number }[] = [];
let id = 1;
const heroes = ['yun', 'lei', 'shi', 'hua'] as const;
for (const t of [0, 1] as Team[]) for (const h of heroes)
  list.push({ u: mkUnit(id++, 'hero', h, t, 0.9, { heroId: h, isPlayer: t === 0 && h === 'yun' }), gap: 3, row: t });
const neutrals: [UnitKind, string, number, number][] = [
  ['beast', 'wolf', 0.8, 2.6], ['beast', 'boar', 1.4, 3.6], ['beast', 'moth', 0.7, 3],
  ['minion', 'puppet', 0.7, 2.4], ['minion', 'lantern', 0.7, 2.4],
];
for (const [k, v, r, g] of neutrals) list.push({ u: mkUnit(id++, k, v, v === 'puppet' || v === 'lantern' ? 0 : 2, r), gap: g, row: 2 });
list.push({ u: mkUnit(id++, 'minion', 'puppet', 1, 0.7), gap: 2.4, row: 2 });
list.push({ u: mkUnit(id++, 'minion', 'lantern', 1, 0.7), gap: 2.4, row: 2 });
list.push({ u: mkUnit(id++, 'boss', 'toad', 2, 2.4), gap: 7, row: 3 });
list.push({ u: mkUnit(id++, 'boss', 'behemoth', 2, 3), gap: 9, row: 3 });
list.push({ u: mkUnit(id++, 'tower', 'tower', 0, 2), gap: 7, row: 4 });
list.push({ u: mkUnit(id++, 'tower', 'tower', 1, 2), gap: 7, row: 4 });
list.push({ u: mkUnit(id++, 'tower', 'tower', 1, 2, { alive: false }), gap: 7, row: 4 });
list.push({ u: mkUnit(id++, 'core', 'core', 0, 3.5), gap: 9, row: 5 });
list.push({ u: mkUnit(id++, 'core', 'core', 1, 3.5), gap: 9, row: 5 });
list.push({ u: mkUnit(id++, 'core', 'core', 0, 3.5, { alive: false }), gap: 9, row: 5 });

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b2230);
scene.add(new THREE.HemisphereLight(0xdfeaff, 0x3a4a2a, 1.4));
const sun = new THREE.DirectionalLight(0xfff2dc, 2.2);
sun.position.set(-20, 40, 18);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, far: 120 });
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ color: 0x4f6b3a }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// layout: each row centred on x = 0, rows stacked along Z
const rowZ = [-9, -4, 2, 10, 21, 34];
const rowW = new Map<number, number>();
for (const e of list) rowW.set(e.row, (rowW.get(e.row) ?? 0) + e.gap);
const rowX = new Map<number, number>();
const views: UnitView[] = [];
for (const e of list) {
  const x0 = rowX.get(e.row) ?? -rowW.get(e.row)! / 2;
  const x = x0 + e.gap / 2;
  rowX.set(e.row, x0 + e.gap);
  e.u.x = e.u.px = x;
  e.u.z = e.u.pz = rowZ[e.row];
  const v = createUnitView(e.u);
  v.root.position.set(x, 0, rowZ[e.row]);
  scene.add(v.root);
  views.push(v);
}
const rowSel = q.has('row') ? Number(q.get('row')) : null;
if (showStatus) {
  const st: StatusType[] = ['stun', 'shield', 'slow', 'root', 'dragonqi'];
  list.slice(0, 8).forEach((e, i) => e.u.statuses.push({ type: st[i % st.length], until: 1e9, value: 0 }));
}

const camera = new THREE.PerspectiveCamera(camMode === 'game' ? 40 : 38, innerWidth / innerHeight, 0.1, 400);
if (camMode === 'game') {
  const f = list[focus]?.u ?? list[0].u;
  camera.position.set(f.x, 26, f.z + 17);
  camera.lookAt(f.x, 1, f.z);
  camera.fov = 20; camera.updateProjectionMatrix();
} else if (camMode === 'top') {
  camera.position.set(4, 70, 32); camera.lookAt(4, 0, 10);
} else if (rowSel !== null) {
  const w = rowW.get(rowSel) ?? 20;
  const z = rowZ[rowSel];
  const d = rowSel >= 4 ? w * 1.0 : Math.max(9, w * 0.75);
  views.forEach((v, i) => (v.root.visible = list[i].row === rowSel));
  camera.position.set(0, d * 0.55, z + d); camera.lookAt(0, rowSel >= 4 ? 4 : rowSel === 3 ? 2.5 : 0.9, z);
} else {
  camera.position.set(0, 52, 62); camera.lookAt(0, 0, 12);
}

const anims: [AnimState, string, number][] = [
  ['idle', 'a', 1.5], ['run', 'a', 1.5], ['attack', 'a', 0.6], ['attack', 'b', 0.6], ['cast', 'a', 0.8], ['ult', 'a', 1.3], ['dodge', 'a', 0.6],
];
const info = document.getElementById('info')!;
let last = performance.now();
let time = 0;
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  let label = '';
  for (let i = 0; i < list.length; i++) {
    const u = list[i].u;
    if (u.kind === 'tower' || u.kind === 'core') { views[i].update(u, dt, time); continue; }
    if (fixedAnim) {
      u.anim = fixedAnim; u.animTag = 'a';
      u.animT = freeze ?? (time % (fixedAnim === 'ult' ? 1.3 : 0.8));
      if (fixedAnim === 'dead') u.alive = false;
    } else {
      const total = anims.reduce((s, a) => s + a[2], 0);
      let tt = (time + i * 0.13) % total;
      for (const [a, tag, d] of anims) { if (tt < d) { u.anim = a; u.animTag = tag; u.animT = tt; break; } tt -= d; }
      if (i === 0) label = `${u.anim} ${u.animTag}`;
    }
    views[i].update(u, dt, freeze ?? time);
  }
  info.textContent = `models preview — ${fixedAnim ?? label}  (${renderer.info.render.calls} draw calls)`;
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
(window as unknown as { __ready: boolean }).__ready = true;
