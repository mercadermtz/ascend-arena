// Procedural low-poly unit models for Ascend Arena.
// Everything is built from three.js primitives in code (no external assets).
// Every model is built facing +X (right side = +Z), Y up, metres.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Unit, HeroId } from '../game/types';

/** pdm.41: low tier has no bloom, so emissive orbs/halos that relied on it read as flat clipped discs */
let LOW_TIER = false;
export function setLowTier(v: boolean) { LOW_TIER = v; }
import { modelClone } from './assets';

export interface UnitView {
  root: THREE.Group; // the scene positions root.position.x/z each frame
  /** false once the death fall has ended (dT >= 1.2 s); the scene hides the unit's ground blob with it (pdm.155 r3) */
  readonly bodyVisible?: boolean;
  height: number; // world height of the head top (HP bar anchor)
  update(u: Unit, dt: number, time: number): void;
  dispose(): void;
}

// ------------------------------------------------------------------ constants
const TAU = Math.PI * 2;
const PI = Math.PI;
const TEAM_COL = [0x3fa9f5, 0xe53935, 0x9e9e9e];
// pdm.72: roofs in glazed material colours (jade-slate / terracotta), team colour only on accents (eave underside,
// orb, halo): blue roofs read as one blob with blue heroes and minions (roof L.38 S.65 H213 vs hero L.42 S.74 H212)
const ROOF_COL = [0x3f6b1f, 0xb8823a, 0x7a7a7a]; // r3: 0x46583c rendered teal-slate H169-193 under sky fill // r2: deep jade (below minion value) / amber glaze // r1: sage glaze / terracotta (sky fill turned 0x4f6f6c team-blue)
const SKIN = 0xf7d4b2;

const cl = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const seg = (p: number, a: number, b: number) => cl((p - a) / (b - a));
const eo = (x: number) => 1 - Math.pow(1 - cl(x), 3);
const eio = (x: number) => {
  x = cl(x);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const bump = (p: number) => Math.sin(PI * cl(p));
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const teamCol = (t: number) => TEAM_COL[t] ?? TEAM_COL[2];

// ------------------------------------------------------------------ geometry cache (shared by all units)
const GEO = new Map<string, THREE.BufferGeometry>();
function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = GEO.get(key) as T | undefined;
  if (!g) {
    g = make();
    GEO.set(key, g);
  }
  return g;
}
const box = (w: number, h: number, d: number) => geo(`box${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const sph = (r: number, ws = 10, hs = 8) => geo(`sph${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const hemi = (r: number) => geo(`hemi${r}`, () => new THREE.SphereGeometry(r, 10, 5, 0, TAU, 0, PI / 2));
const cyl = (rt: number, rb: number, h: number, s = 8) =>
  geo(`cyl${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r: number, h: number, s = 8) => geo(`cone${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const tor = (r: number, t: number, rs = 4, ts = 16) =>
  geo(`tor${r},${t},${rs},${ts}`, () => new THREE.TorusGeometry(r, t, rs, ts));
const oct = (r: number) => geo(`oct${r}`, () => new THREE.OctahedronGeometry(r, 0));
const dod = (r: number) => geo(`dod${r}`, () => new THREE.DodecahedronGeometry(r, 0));
const tet = (r: number) => geo(`tet${r}`, () => new THREE.TetrahedronGeometry(r, 0));
const ico = (r: number, d = 1) => geo(`ico${r},${d}`, () => new THREE.IcosahedronGeometry(r, d));
const plane = (w: number, h: number) => geo(`pl${w},${h}`, () => new THREE.PlaneGeometry(w, h));
/** pdm.62 r1: light outer band per dark ring colour */
const RING_LITE: Record<number, number> = { 0x0e2a5e: 0x8cc8ff, 0x4a0e0e: 0xff9a8c };
/** pdm.57 r1: team ring + a dark contact disc inside it, one mesh (RGBA vertex colours), 0 extra draws */
const ringBlobG = (ri: number, ro: number, col: number, discA: number) =>
  geo(`ringblob${ri},${ro},${col},${discA}`, () => {
    const ring = new THREE.RingGeometry(ri + 0.12, ro, 32);
    const disc = new THREE.CircleGeometry(ri - 0.05, 32);
    const c = new THREE.Color(col);
    const paint = (g: THREE.BufferGeometry, r: number, gg: number, b: number, a: number) => {
      const n = g.attributes.position.count, arr = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) arr.set([r, gg, b, a], i * 4);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 4));
      g.deleteAttribute('uv'); g.deleteAttribute('normal');
    };
    // pdm.62 r1: dark inner band + light outer band (one team blue ring was dE 3 from the robe, roof and minions)
    // r2: light band inside (separates dark bodies), dark band outside (edge reads on pale stone)
    const inner = new THREE.RingGeometry(ri, ri + 0.12, 32), lite = new THREE.Color(RING_LITE[col] ?? col);
    paint(inner, lite.r, lite.g, lite.b, 1);
    paint(ring, c.r, c.g, c.b, 1);
    paint(disc, 0, 0, 0, discA);
    const g = mergeGeometries([disc, inner, ring])!;
    g.rotateX(-PI / 2);
    return g;
  });
const ringG = (ri: number, ro: number) =>
  geo(`ring${ri},${ro}`, () => {
    const g = new THREE.RingGeometry(ri, ro, 32);
    g.rotateX(-PI / 2);
    return g;
  });
const capsule = (r: number, l: number) => geo(`cap${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 3, 8));

const starGeo = () =>
  geo('star', () => {
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU + PI / 2;
      const r = i % 2 === 0 ? 0.14 : 0.06;
      if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
    g.translate(0, 0, -0.02);
    return g;
  });

const wingGeo = (rx: number, ry: number) =>
  geo(`wing${rx},${ry}`, () => {
    const s = new THREE.Shape();
    s.absellipse(0, ry, rx, ry, 0, TAU, false, 0);
    return new THREE.ShapeGeometry(s, 12);
  });

// pagoda roof: square lathe with an upturned eave
const roofGeo = (R: number) =>
  geo(`roof${R}`, () => {
    const pts = [
      new THREE.Vector2(R, 0.28),
      new THREE.Vector2(R * 0.9, 0.06),
      new THREE.Vector2(R * 0.72, 0.14),
      new THREE.Vector2(R * 0.48, 0.44),
      new THREE.Vector2(R * 0.24, 0.74),
      new THREE.Vector2(0.02, 0.86),
    ];
    const g = new THREE.LatheGeometry(pts, 4);
    g.rotateY(PI / 4);
    return g;
  });

// recurve bow (local: up = +Y, belly toward +X, grip at origin)
const bowGeo = () =>
  geo('bow', () => {
    const p = [
      [-0.16, -0.86],
      [-0.28, -0.76],
      [-0.2, -0.55],
      [-0.04, -0.3],
      [0.02, 0],
      [-0.04, 0.3],
      [-0.2, 0.55],
      [-0.28, 0.76],
      [-0.16, 0.86],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p), 28, 0.03, 5, false);
  });
const BOW_TIP_X = -0.28;
const BOW_TIP_Y = 0.76;

// ------------------------------------------------------------------ per-view material kit
interface MO {
  e?: number; // emissive colour
  ei?: number; // emissive intensity
  op?: number; // opacity
  add?: boolean; // additive
  metal?: number;
  rough?: number;
  ds?: boolean; // double sided
}

class Kit {
  mats: THREE.Material[] = [];
  inst: THREE.InstancedMesh[] = [];
  private cache = new Map<string, THREE.Material>();
  private fade = 1;

  private reg<T extends THREE.Material>(m: T): T {
    m.userData.bo = m.opacity;
    m.userData.bt = m.transparent;
    m.userData.bd = m.depthWrite;
    this.mats.push(m);
    return m;
  }

  std(color: number, o: MO = {}): THREE.MeshStandardMaterial {
    const key = `s${color}|${o.e ?? 0}|${o.ei ?? 1}|${o.op ?? 1}|${o.add ? 1 : 0}|${o.metal ?? 0}|${o.rough ?? 0.8}|${o.ds ? 1 : 0}`;
    const c = this.cache.get(key);
    if (c) return c as THREE.MeshStandardMaterial;
    const tr = (o.op ?? 1) < 1 || !!o.add;
    const m = new THREE.MeshStandardMaterial({
      color,
      flatShading: true,
      roughness: o.rough ?? 0.8,
      metalness: o.metal ?? 0,
      emissive: o.e ?? 0x000000,
      emissiveIntensity: o.ei ?? 1,
      transparent: tr,
      opacity: o.op ?? 1,
      depthWrite: !tr,
      blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: o.ds ? THREE.DoubleSide : THREE.FrontSide,
    });
    this.cache.set(key, m);
    m.userData.shared = true; // never animated per part: safe to bake its colour into vertices
    return this.reg(m);
  }

  /** unique (never shared inside this view) standard material, for per-part colour animation */
  own(color: number, o: MO = {}): THREE.MeshStandardMaterial {
    const tr = (o.op ?? 1) < 1 || !!o.add;
    return this.reg(
      new THREE.MeshStandardMaterial({
        color,
        flatShading: true,
        roughness: o.rough ?? 0.8,
        metalness: o.metal ?? 0,
        emissive: o.e ?? 0x000000,
        emissiveIntensity: o.ei ?? 1,
        transparent: tr,
        opacity: o.op ?? 1,
        depthWrite: !tr,
        blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: o.ds ? THREE.DoubleSide : THREE.FrontSide,
      }),
    );
  }

  basic(color: number, o: MO = {}): THREE.MeshBasicMaterial {
    const key = `b${color}|${o.op ?? 1}|${o.add ? 1 : 0}|${o.ds ? 1 : 0}`;
    const c = this.cache.get(key);
    if (c) return c as THREE.MeshBasicMaterial;
    const tr = (o.op ?? 1) < 1 || !!o.add;
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: tr,
      opacity: o.op ?? 1,
      depthWrite: !tr,
      blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: o.ds ? THREE.DoubleSide : THREE.FrontSide,
    });
    this.cache.set(key, m);
    m.userData.shared = true;
    return this.reg(m);
  }

  /** white, vertex-coloured twin of a shared material, one per look (mergeStatic) */
  vertexColored(src: THREE.Material, key: string): THREE.Material {
    const k = `vc|${key}`;
    const c = this.cache.get(k);
    if (c) return c;
    const m = src.clone() as THREE.MeshStandardMaterial;
    m.color.setRGB(1, 1, 1);
    m.vertexColors = true;
    m.userData = {};
    this.cache.set(k, m);
    return this.reg(m);
  }

  ownBasic(color: number, o: MO = {}): THREE.MeshBasicMaterial {
    const tr = (o.op ?? 1) < 1 || !!o.add;
    return this.reg(
      new THREE.MeshBasicMaterial({
        color,
        transparent: tr,
        opacity: o.op ?? 1,
        depthWrite: !tr,
        blending: o.add ? THREE.AdditiveBlending : THREE.NormalBlending,
        side: o.ds ? THREE.DoubleSide : THREE.FrontSide,
      }),
    );
  }

  /** set a dynamic opacity on a material while respecting the death fade */
  setOpacity(m: THREE.Material, base: number) {
    m.userData.bo = base;
    m.opacity = base * this.fade;
  }

  setFade(f: number) {
    if (f === this.fade) return;
    this.fade = f;
    for (const m of this.mats) {
      const bt = m.userData.bt as boolean;
      const tr = bt || f < 1;
      if (m.transparent !== tr) {
        m.transparent = tr;
        m.depthWrite = tr ? false : (m.userData.bd as boolean);
        m.needsUpdate = true;
      }
      m.opacity = (m.userData.bo as number) * f;
    }
  }

  dispose() {
    for (const m of this.mats) m.dispose();
    for (const i of this.inst) i.dispose();
    this.mats.length = 0;
    this.inst.length = 0;
    this.cache.clear();
  }
}

// ------------------------------------------------------------------ scene-graph helpers
type V3 = readonly [number, number, number];

function mk(
  parent: THREE.Object3D,
  g: THREE.BufferGeometry,
  m: THREE.Material,
  p?: V3,
  r?: V3,
  s?: V3 | number,
  shadow = true,
): THREE.Mesh {
  const me = new THREE.Mesh(g, m);
  if (p) me.position.set(p[0], p[1], p[2]);
  if (r) me.rotation.set(r[0], r[1], r[2]);
  if (s !== undefined) {
    if (typeof s === 'number') me.scale.setScalar(s);
    else me.scale.set(s[0], s[1], s[2]);
  }
  me.castShadow = shadow;
  me.receiveShadow = false;
  me.userData.mk = true; // static unless keep() says otherwise; see mergeStatic
  parent.add(me);
  return me;
}

/** Mark a mesh the builder moves, hides or reads on its own, so mergeStatic leaves it alone. */
function keep<T extends THREE.Object3D>(o: T): T {
  o.userData.keep = true;
  return o;
}

// ------------------------------------------------------------------ static merge (docs/THREEJS.md rule 2)
// Every mk() mesh is one draw call (two with the shadow pass). After a model is built, all of its
// static meshes are baked into one SkinnedMesh per material look, and the posed groups they hang
// from become that mesh's bones: the Poser keeps rotating the same groups, the GPU moves the
// vertices. A hero drops from ~35 draw calls to a handful. Shared k.std / k.basic materials differ
// only by colour, so their colour goes into the vertices and they share one white twin material.
// Meshes and groups the builder moves, hides or reads itself are marked keep() and left alone.
// Baked geometry is cached by content, so the 30th puppet of a match reuses the first one's buffers.
const BAKED = new Map<string, THREE.BufferGeometry>();
const _m4 = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

function mergeable(o: THREE.Object3D, root: THREE.Object3D): o is THREE.Mesh {
  const me = o as THREE.Mesh;
  if (!me.isMesh || (me as THREE.InstancedMesh).isInstancedMesh || !me.userData.mk || me.userData.keep) return false;
  if (me.children.length || Array.isArray(me.material) || me.material.transparent || !me.visible) return false;
  for (let q = me.parent; q && q !== root; q = q.parent) if (q.userData.keep || !q.visible) return false;
  return true;
}

/** Everything about a shared material's look except its colour (colour goes into the vertices). */
function lookKey(m: THREE.Material): string {
  const a = m as THREE.MeshStandardMaterial;
  return [m.type, a.roughness, a.metalness, a.emissive?.getHex(), a.emissiveIntensity, m.side, m.opacity, m.blending].join('|');
}

/** parts in root space, one bone (its parent group) per part, colour per part when vc */
function bake(parts: THREE.Mesh[], boneOf: Map<THREE.Mesh, number>, rootInv: THREE.Matrix4, vc: boolean) {
  let sig = vc ? 'vc;' : '';
  const local: THREE.Matrix4[] = [];
  for (const p of parts) {
    const m = new THREE.Matrix4().multiplyMatrices(rootInv, p.matrixWorld);
    local.push(m);
    sig += `${p.geometry.uuid}:${boneOf.get(p)}:${m.elements.map((e) => e.toFixed(4)).join(',')}`;
    if (vc) sig += ':' + (p.material as THREE.MeshBasicMaterial).color.getHexString();
    sig += ';';
  }
  const hit = BAKED.get(sig);
  if (hit) return hit;
  const geos = parts.map((p, i) => {
    const src = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    if (src.getAttribute('normal')) g.setAttribute('normal', src.getAttribute('normal'));
    else g.computeVertexNormals();
    g.applyMatrix4(local[i]);
    const n = g.getAttribute('position').count;
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    const b = boneOf.get(p)!;
    for (let v = 0; v < n; v++) { si[v * 4] = b; sw[v * 4] = 1; }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    if (vc) {
      const col = (p.material as THREE.MeshBasicMaterial).color; // linear working space, as the shader wants
      const arr = new Float32Array(n * 3);
      for (let v = 0; v < n; v++) { arr[v * 3] = col.r; arr[v * 3 + 1] = col.g; arr[v * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
    src.dispose();
    return g;
  });
  const merged = mergeGeometries(geos)!;
  for (const g of geos) g.dispose();
  BAKED.set(sig, merged);
  return merged;
}

let STATIC_MERGE = true;
/** Turn the static bake off (tests compare baked against unbaked; `?nobake` in the URL for A/B). */
export function setStaticMerge(on: boolean) {
  STATIC_MERGE = on;
}
if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('nobake')) STATIC_MERGE = false;

// ------------------------------------------------------------------ hero readability (critic baseline #1)
// Heroes measured 1.18:1 against the stone paths. Two cheap fixes, both one shader each:
//  - an inverted-hull outline: the hero's baked parts once more, pushed out along smoothed normals,
//    back faces only, dark ink colour; one extra draw call per hero, no shadow;
//  - a cool fresnel rim on the hero's own materials so silhouettes separate from the ground.
const OUTLINE_W = 0.045; // pdm.84 r1: 5-7 px team band at close zoom // pdm.57: 0.06 -> // metres in model space (x1.3 body scale -> ~0.06 m, ~2 px at game zoom)
const OUTLINE_COL = 0x1a1420;
// critic r3 #2: a team-tinted dark contour tells sides apart at 40 px; black only said "unit"
const OUTLINE_TEAM = [0x4a86d8, 0xcc5c5c] /* pdm.62 r2: L 55 contour: dL >= 15 vs robes, >= 31 vs tree shade */; // pdm.57 r1: L 84 contour vanished in tree shade (L 39-46)
const RIM_COL = new THREE.Color(0xa8dcff);
const BOSS_RIM = new THREE.Color(0xc27aff);
const BEAST_RIM = new THREE.Color(0x9fd0ff); // pdm.148: orange rim matched sunlit dirt (dE 20): cool complement
const RIM_STR = 0.2; // pdm.84: .6 + outline + ring made 63-71% of a hero team colour // pdm.57: 1.1 / pow 1.7 lit every grazing face from this top-down camera (hero S 58-74, ghosts)
// pdm.57: team-tinted rim, tight edge, never on upward faces
const RIM_TEAM = [new THREE.Color(0x6fb6ff), new THREE.Color(0xff5a4a)];

/** average the normals of coincident positions, so the pushed-out hull has no cracks at hard edges */
function smoothNormals(g: THREE.BufferGeometry): THREE.BufferAttribute {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const sum = new Map<string, [number, number, number]>();
  const key = (i: number) => `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}|${g.getAttribute('skinIndex').getX(i)}`;
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    const s0 = sum.get(k) ?? [0, 0, 0];
    s0[0] += nor.getX(i); s0[1] += nor.getY(i); s0[2] += nor.getZ(i);
    sum.set(k, s0);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = sum.get(key(i))!;
    const l = Math.hypot(x, y, z) || 1;
    out[i * 3] = x / l; out[i * 3 + 1] = y / l; out[i * 3 + 2] = z / l;
  }
  return new THREE.BufferAttribute(out, 3);
}

function outlineMaterial(kit: Kit, team: number): THREE.MeshBasicMaterial {
  const m = kit.ownBasic(OUTLINE_TEAM[team] ?? OUTLINE_COL, { ds: false });
  m.side = THREE.BackSide;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 outlineNormal;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\ntransformed += outlineNormal * ${OUTLINE_W.toFixed(4)};`);
  };
  m.customProgramCacheKey = () => 'hero-outline';
  return m;
}

/** add a fresnel rim to a lit material (idempotent) */
function addRim(m: THREE.Material, col: THREE.Color = RIM_COL, str = RIM_STR, key = 'hero-rim', pw = 1.7, upMask = false, sunRim = false, shade = 1) {
  if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial || m.userData.rim) return;
  m.userData.rim = true;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>${shade !== 1 || sunRim ? `
  gl_FragColor.rgb *= ${shade.toFixed(2)}; // pdm.148 r1: boars matched the dirt in value (L 61 vs 68)
  float sunF = smoothstep(0.0, 0.6, dot(normalize(normal), normalize((viewMatrix * vec4(-0.76, 0.56, -0.32, 0.0)).xyz)));` : ''}
  float rimF = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), ${pw.toFixed(2)});${upMask ? `
  rimF *= 1.0 - smoothstep(0.2, 0.7, dot(normalize(normal), normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz)));` : ''}
  gl_FragColor.rgb += vec3(${col.r.toFixed(3)}, ${col.g.toFixed(3)}, ${col.b.toFixed(3)}) * rimF * ${str.toFixed(2)}${shade !== 1 ? ' * (1.0 - sunF)' : sunRim ? ' * (1.0 - 0.7 * sunF) /* pdm.149 r2: team rim hid the warm edge */' : ''} * gl_FragColor.a;${sunRim ? `
  // pdm.149: golden-hour edge on the sun side (scene sun from (-38,28,-16))
  float rimS = pow(1.0 - clamp(abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), 2.0) * smoothstep(0.0, 0.6, dot(normalize(normal), normalize((viewMatrix * vec4(-0.76, 0.56, -0.32, 0.0)).xyz)));
  gl_FragColor.rgb += vec3(1.0, 0.82, 0.6) * rimS * 0.3 * gl_FragColor.a; // r1: .45 turned close heroes orange on the lane` : ''}`,
    );
  };
  m.customProgramCacheKey = () => key;
  m.needsUpdate = true;
}

const XRAY_TEAM = [0x6fb4e8, 0xff5a5a]; // pdm.62 r3: L 87 ghosts out-shone every lit surface
function xrayMaterial(kit: Kit, team: number): THREE.MeshBasicMaterial {
  const m = kit.ownBasic(XRAY_TEAM[team] ?? 0xffffff, { op: 0.4 });
  m.depthFunc = THREE.GreaterDepth;
  m.depthWrite = false;
  m.stencilWrite = true; // stencil test only: draw where the body did not
  m.stencilFunc = THREE.NotEqualStencilFunc;
  m.stencilRef = 1;
  m.stencilZPass = THREE.KeepStencilOp;
  m.stencilWriteMask = 0;
  return m;
}
/** body materials mark their visible pixels (stencil 1) so the x-ray hull skips them */
function markStencil(m: THREE.Material) {
  if (m.userData.xrayMark) return;
  m.userData.xrayMark = true;
  m.stencilWrite = true;
  m.stencilRef = 1;
  m.stencilFunc = THREE.AlwaysStencilFunc;
  m.stencilZPass = THREE.ReplaceStencilOp;
}

function mergeStatic(root: THREE.Object3D, kit: Kit, hero = false, team = -1) {
  if (!STATIC_MERGE) return;
  root.updateMatrixWorld(true);
  const parts: THREE.Mesh[] = [];
  root.traverse((o) => { if (mergeable(o, root)) parts.push(o); });
  if (parts.length < 2) return;
  // bones: the groups the parts hang from (any Object3D works: Skeleton only reads matrixWorld)
  const bones: THREE.Object3D[] = [];
  const boneIx = new Map<THREE.Object3D, number>();
  const boneOf = new Map<THREE.Mesh, number>();
  for (const p of parts) {
    const g = p.parent!;
    let i = boneIx.get(g);
    if (i === undefined) { i = bones.length; bones.push(g); boneIx.set(g, i); }
    boneOf.set(p, i);
  }
  const buckets = new Map<string, THREE.Mesh[]>();
  for (const p of parts) {
    const m = p.material as THREE.Material;
    // castShadow is not part of the key: a look that mixes casting and non-casting parts would cost two
    // draws for one shadow nobody can tell apart at game zoom (pdm.3)
    const key = `${m.userData.shared ? `vc|${lookKey(m)}` : m.uuid}|${p.renderOrder}`;
    const b = buckets.get(key);
    if (b) b.push(p);
    else buckets.set(key, [p]);
  }
  const rootInv = _inv.copy(root.matrixWorld).invert();
  const skeleton = new THREE.Skeleton(
    bones as unknown as THREE.Bone[],
    bones.map((b) => new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld).invert()),
  );
  for (const list of buckets.values()) {
    const fm = list[0].material as THREE.Material;
    const vc = !!fm.userData.shared;
    const me = new THREE.SkinnedMesh(bake(list, boneOf, rootInv, vc), vc ? kit.vertexColored(fm, lookKey(fm)) : fm);
    me.name = 'baked';
    me.castShadow = !fm.transparent && list.some((q) => q.castShadow); // see-through looks never cast
    me.receiveShadow = false;
    me.renderOrder = list[0].renderOrder;
    me.frustumCulled = false; // bounds follow the pose; units are small and always near the camera
    me.userData.baked = list.length;
    root.add(me);
    me.bind(skeleton, _m4.identity());
  }
  if (hero) {
    // all opaque body parts once more as one outline hull, on the same skeleton
    const og = bake(parts, boneOf, rootInv, false).clone();
    og.setAttribute('outlineNormal', smoothNormals(og));
    const ol = new THREE.SkinnedMesh(og, outlineMaterial(kit, team));
    ol.name = 'outline';
    ol.castShadow = false;
    ol.frustumCulled = false;
    root.add(ol);
    ol.bind(skeleton, _m4.identity());
    // see-through silhouette (pdm.12): the same hull, drawn only where something stands in front of the
    // hero (GreaterDepth) and not over the hero's own visible pixels (stencil set by the body, see View)
    const xr = new THREE.SkinnedMesh(og, xrayMaterial(kit, team));
    xr.name = 'xray';
    xr.castShadow = false;
    xr.frustumCulled = false;
    xr.renderOrder = 20;
    root.add(xr);
    xr.bind(skeleton, _m4.identity());
  }
  for (const p of parts) p.removeFromParent();
}

function grp(parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

/** orient a unit-length Y cylinder between two points in its parent's XY plane */
function segTo(m: THREE.Object3D, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  m.position.set((ax + bx) / 2, (ay + by) / 2, 0);
  m.rotation.set(0, 0, Math.atan2(dy, dx) - PI / 2);
  m.scale.set(1, Math.max(0.001, Math.hypot(dx, dy)), 1);
}

/** Smoothed joint rotations. Targets are relative to the rest rotation captured at reg(). */
class Poser {
  private o: THREE.Object3D[] = [];
  private t: number[] = [];
  private rest: number[] = [];
  reg(...objs: THREE.Object3D[]) {
    for (const ob of objs) {
      ob.userData.pi = this.o.length;
      this.o.push(ob);
      this.t.push(0, 0, 0);
      this.rest.push(ob.rotation.x, ob.rotation.y, ob.rotation.z);
    }
  }
  clear() {
    for (let i = 0; i < this.t.length; i++) this.t[i] = this.rest[i];
  }
  set(ob: THREE.Object3D, x: number, y: number, z: number) {
    const i = (ob.userData.pi as number) * 3;
    this.t[i] = this.rest[i] + x;
    this.t[i + 1] = this.rest[i + 1] + y;
    this.t[i + 2] = this.rest[i + 2] + z;
  }
  add(ob: THREE.Object3D, x: number, y: number, z: number) {
    const i = (ob.userData.pi as number) * 3;
    this.t[i] += x;
    this.t[i + 1] += y;
    this.t[i + 2] += z;
  }
  apply(k: number) {
    for (let j = 0; j < this.o.length; j++) {
      const r = this.o[j].rotation;
      const i = j * 3;
      r.x += (this.t[i] - r.x) * k;
      r.y += (this.t[i + 1] - r.y) * k;
      r.z += (this.t[i + 2] - r.z) * k;
    }
  }
}

// ------------------------------------------------------------------ rig contract
interface Ctx {
  lift: number; // extra vertical offset (hops, hover, jumps)
  spin: number; // extra yaw (radians, added to facing)
  deadT: number; // seconds since death (0 while alive)
  k: number; // joint smoothing factor for this frame
}
interface Rig {
  height: number;
  ringR: number; // footprint radius for status rings / team ring
  structure?: boolean; // no facing / no death fade (handles its own collapse)
  update(u: Unit, dt: number, time: number, c: Ctx): void;
  reset?(): void;
}
type Builder = (k: Kit, m: THREE.Group, u: Unit) => Rig;

// ------------------------------------------------------------------ humanoid (heroes)
interface HumOpts {
  skin: number;
  top: number; // chest / robe
  legs: number;
  shoe: number;
  upper?: number; // upper-arm colour (default top)
  fore?: number; // forearm colour when not sleeved (default skin)
  sleeve?: boolean; // wide hanfu sleeves on forearms
  chestW?: number;
  armR?: number;
  legR?: number;
  skirt?: { color: number; rt: number; rb: number; h: number } | null;
  sash: number;
}
interface Hum {
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  handL: THREE.Group;
  handR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  skirt: THREE.Group;
  tail: THREE.Group;
}

function buildHum(k: Kit, parent: THREE.Group, P: Poser, o: HumOpts): Hum {
  const skin = k.std(o.skin);
  const top = k.std(o.top);
  const legs = k.std(o.legs);
  const shoe = k.std(o.shoe);
  const cw = o.chestW ?? 1;
  const lr = o.legR ?? 0.085;
  const hips = grp(parent, 0, 0.72, 0);
  const legL = grp(hips, 0, -0.02, -0.11 * cw);
  const legR = grp(hips, 0, -0.02, 0.11 * cw);
  for (const lg of [legL, legR]) {
    mk(lg, cyl(lr, lr * 0.8, 0.6, 6), legs, [0, -0.3, 0]);
    mk(lg, box(0.25, 0.11, 0.14), shoe, [0.05, -0.64, 0]);
  }
  const torso = grp(hips);
  mk(torso, cyl(0.2, 0.16, 0.54, 8), top, [0, 0.28, 0], undefined, [0.78, 1, cw]);
  const sash = k.std(o.sash, { e: o.sash, ei: 0.3 });
  mk(torso, cyl(0.19, 0.18, 0.1, 8), sash, [0, 0.05, 0], undefined, [0.84, 1, cw * 1.02]);
  const tail = grp(torso, -0.15, 0.06, 0.07 * cw);
  mk(tail, box(0.03, 0.4, 0.08), sash, [0, -0.2, 0], undefined, undefined, false);
  mk(tail, box(0.03, 0.32, 0.08), sash, [0, -0.16, -0.1], [0.2, 0, 0], undefined, false);
  const head = grp(torso, 0, 0.55, 0);
  mk(head, cyl(0.06, 0.07, 0.12, 6), skin, [0, 0.0, 0]);
  mk(head, sph(0.21, 10, 8), skin, [0, 0.18, 0]);
  const eye = k.std(0x1a1420);
  mk(head, box(0.03, 0.06, 0.035), eye, [0.195, 0.18, -0.075], undefined, undefined, false);
  mk(head, box(0.03, 0.06, 0.035), eye, [0.195, 0.18, 0.075], undefined, undefined, false);
  const sz = 0.235 * cw + 0.03;
  const ar = o.armR ?? 0.065;
  const upper = k.std(o.upper ?? o.top);
  const fore = o.sleeve ? top : k.std(o.fore ?? o.skin);
  const arms: THREE.Group[] = [];
  const elbows: THREE.Group[] = [];
  const hands: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const a = grp(torso, 0, 0.47, side * sz);
    mk(a, cyl(ar, ar * 0.9, 0.3, 6), upper, [0, -0.14, 0]);
    const e = grp(a, 0, -0.28, 0);
    if (o.sleeve) mk(e, cyl(0.065, 0.26, 0.36, 8), fore, [0, -0.17, 0]); // pdm.100 r2: span .84 of the hem -> >=1 // pdm.100: flared hanfu sleeves break the bell outline
    else mk(e, cyl(ar * 0.9, ar * 0.8, 0.28, 6), fore, [0, -0.13, 0]);
    const h = grp(e, 0, -0.29, 0);
    mk(h, sph(0.07, 6, 5), skin, [0, 0, 0]);
    arms.push(a);
    elbows.push(e);
    hands.push(h);
  }
  const skirt = grp(hips, 0, 0.08, 0);
  if (o.skirt) mk(skirt, cyl(o.skirt.rt, o.skirt.rb, o.skirt.h, 10), k.std(o.skirt.color), [0, -o.skirt.h / 2, 0], undefined, [1, 1, cw]);
  const H: Hum = {
    hips,
    torso,
    head,
    armL: arms[0],
    armR: arms[1],
    elbowL: elbows[0],
    elbowR: elbows[1],
    handL: hands[0],
    handR: hands[1],
    legL,
    legR,
    skirt,
    tail,
  };
  P.reg(torso, head, H.armL, H.armR, H.elbowL, H.elbowR, legL, legR, skirt, tail);
  return H;
}

/** shared idle / run / dodge / dead poses for humanoids */
function humBase(H: Hum, P: Poser, u: Unit, time: number, c: Ctx, seed: number, runAmp = 1) {
  let roll = 0;
  const t = u.animT;
  if (!u.alive) {
    P.set(H.armL, 0.6, 0, 0.9);
    P.set(H.armR, -0.6, 0, 0.9);
    P.set(H.head, 0, 0, 0.4);
    P.set(H.legL, 0, 0, 0.4);
  } else if (u.anim === 'run') {
    const ph = time * TAU * 2.2 + seed;
    const s = Math.sin(ph);
    P.set(H.legL, 0, 0, 0.75 * s * runAmp);
    P.set(H.legR, 0, 0, -0.75 * s * runAmp);
    P.set(H.armL, 0.12, 0, -0.65 * s * runAmp);
    P.set(H.armR, -0.12, 0, 0.65 * s * runAmp);
    P.set(H.elbowL, 0, 0, 0.6);
    P.set(H.elbowR, 0, 0, 0.6);
    P.set(H.torso, 0, 0.12 * s, -0.24);
    P.set(H.head, 0, 0, 0.14);
    P.set(H.tail, 0.25 * s, 0, -1.0 + 0.15 * Math.sin(ph * 2));
    P.set(H.skirt, 0.05 * s, 0, 0.1);
    c.lift += Math.abs(Math.cos(ph)) * 0.08;
  } else if (u.anim === 'dodge') {
    const p = t / 0.3;
    roll = p < 1 ? -TAU * eio(p) : 0;
    P.set(H.legL, 0, 0, 1.3);
    P.set(H.legR, 0, 0, 1.3);
    P.set(H.armL, 0, 0, 1.4);
    P.set(H.armR, 0, 0, 1.4);
    P.set(H.elbowL, 0, 0, 1.2);
    P.set(H.elbowR, 0, 0, 1.2);
    P.set(H.torso, 0, 0, -0.7);
    P.set(H.tail, 0, 0, -1.2);
    c.lift += 0.25 * bump(p) - 0.15 * bump(p * 2);
  } else {
    const b = Math.sin(time * 2.1 + seed);
    P.set(H.torso, 0, 0, 0.025 * b);
    P.set(H.armL, 0.1 + 0.03 * b, 0, 0.05);
    P.set(H.armR, -0.1 - 0.03 * b, 0, 0.05);
    P.set(H.elbowL, 0, 0, 0.18);
    P.set(H.elbowR, 0, 0, 0.18);
    P.set(H.head, 0, 0.15 * Math.sin(time * 0.6 + seed), -0.03 * b);
    P.set(H.tail, 0.15 * Math.sin(time * 1.3 + seed), 0, -0.12 + 0.08 * Math.sin(time * 1.7 + seed));
    P.set(H.skirt, 0.03 * Math.sin(time * 1.1 + seed), 0, 0.02 * b);
  }
  H.hips.rotation.z = roll;
}

function genericCast(H: Hum, P: Poser, p: number) {
  const r = eo(seg(p, 0, 0.35));
  P.set(H.armL, 0.25, 0, 1.8 * r);
  P.set(H.armR, -0.25, 0, 1.8 * r);
  P.set(H.elbowL, 0, 0, 0.2);
  P.set(H.elbowR, 0, 0, 0.2);
  P.set(H.torso, 0, 0, 0.12 * r);
}

// ------------------------------------------------------------------ heroes
/** pdm.62: heroes were 5.6% of frame height (1:5.5 vs a pagoda; stylised MOBAs ~1:2.5-3). Visual only: sim radius unchanged. */
const HERO_VIS = 1.45; // pdm.100: body ~60 px (7% of frame) vs premium MOBAs 9-11%. r1: 1.2 -> 1.3 (+ tower x0.88): ~1:3 hero:tower, 2.2x a minion
function heroRig(
  k: Kit,
  m: THREE.Group,
  u: Unit,
  height: number,
  build: (k: Kit, body: THREE.Group, P: Poser, team: number) => {
    H: Hum;
    pose(u: Unit, p: number, time: number, c: Ctx): void; // attack / cast / ult overrides
    extra(u: Unit, dt: number, time: number, c: Ctx): void;
  },
): Rig {
  const P = new Poser();
  const body = grp(m);
  const vis = HERO_VIS * Math.min(1.1, Math.max(0.95, 2.5 / height)); // r2: even out short/tall heroes (64-85 px spread)
  body.scale.setScalar(1.3 * vis);
  const seed = hash(u.id) * TAU;
  const h = build(k, body, P, teamCol(u.team));
  return {
    height: height * vis,
    ringR: 1.0,
    update(u2, dt, time, c) {
      P.clear();
      humBase(h.H, P, u2, time, c, seed);
      if (u2.alive) {
        const dur = u2.anim === 'attack' ? 0.35 : u2.anim === 'cast' ? 0.4 : u2.anim === 'ult' ? 0.8 : 0;
        if (dur) h.pose(u2, u2.animT / dur, time, c);
      }
      h.extra(u2, dt, time, c);
      P.apply(c.k);
    },
  };
}

// Yun Shuang — Frost Sword Immortal
const buildYun: Builder = (k, m, u) =>
  heroRig(k, m, u, 2.35, (k, body, P, team) => {
    const robe = 0x4f80b8; // pdm.62 r3: darker than the blue tower roof (dL 13 -> ~19). pdm.57 r1: 0xe6eef8 robe was L 156 on stone L 165 (ghost); frost-blue keeps the ice identity
    const ice = 0x4fc3f7;
    const H = buildHum(k, body, P, {
      skin: SKIN,
      top: robe,
      legs: 0xc9d6e4,
      shoe: 0x56657a,
      sleeve: true,
      skirt: { color: robe, rt: 0.18, rb: 0.44, h: 0.66 },
      sash: team,
    });
    const iceM = k.std(ice, { e: ice, ei: 0.45 });
    const silver = k.std(0xd9e2ec, { metal: 0.6, rough: 0.35 });
    const hair = k.std(0x1c1a2a);
    mk(H.skirt, tor(0.43, 0.03, 4, 18), iceM, [0, -0.63, 0], [PI / 2, 0, 0], undefined, false);
    mk(H.torso, cyl(0.13, 0.28, 0.2, 8), k.std(0x9fd6f2), [0, 0.43, 0], undefined, [0.85, 1, 1.05]); // mantle
    // hair: cap, back fall, high ponytail with silver crown
    mk(H.head, hemi(0.235), hair, [-0.03, 0.22, 0], [0, 0, 0.5]);
    mk(H.head, box(0.13, 0.4, 0.36), hair, [-0.16, 0.06, 0]);
    const pony = grp(H.head, -0.1, 0.38, 0);
    P.reg(pony);
    mk(pony, cyl(0.07, 0.085, 0.1, 6), silver, [0, 0.03, 0]);
    mk(pony, box(0.04, 0.05, 0.3), silver, [0.02, 0.05, 0]); // hairpin
    mk(pony, cone(0.08, 0.7, 6), hair, [-0.12, -0.3, 0], [0, 0, PI - 0.38]);
    // jian sword (blade along local +X of sw)
    const sw = grp(H.handR);
    sw.rotation.z = -0.8;
    const steel = k.std(0xe3ecf4, { metal: 0.55, rough: 0.3 });
    const glow = k.basic(0x8ff8ff);
    mk(sw, box(1.0, 0.03, 0.08), steel, [0.62, 0, 0]);
    mk(sw, box(0.98, 0.036, 0.025), glow, [0.62, 0, 0.05], undefined, undefined, false);
    mk(sw, cone(0.04, 0.16, 4), steel, [1.2, 0, 0], [0, 0, -PI / 2]);
    mk(sw, box(0.05, 0.07, 0.24), silver, [0.1, 0, 0]);
    mk(sw, cyl(0.028, 0.028, 0.2, 5), k.std(0x23415e), [-0.02, 0, 0], [0, 0, PI / 2]);
    // second, small floating sword drifting behind the back
    const orbit = grp(body, 0, 1.3, 0);
    const fs = grp(orbit, -0.6, 0, 0);
    const fsM = k.std(0xd5f8ff, { e: 0x4fe3ff, ei: 1.3 });
    mk(fs, box(0.03, 0.62, 0.075), fsM, [0, 0.3, 0]);
    mk(fs, cone(0.04, 0.12, 4), fsM, [0, 0.67, 0]);
    mk(fs, box(0.05, 0.05, 0.18), silver, [0, -0.02, 0]);
    let orbitSpin = 0;
    return {
      H,
      pose(u, p, time, c) {
        if (u.anim === 'attack') {
          if (u.animTag === 'b') {
            const s = eo(seg(p, 0.3, 0.55));
            P.set(H.armR, -0.15, 0, lerp(2.9, 0.4, s));
            P.set(H.elbowR, 0, 0, lerp(0.6, 0, s));
            P.set(H.torso, 0, 0.2, lerp(0.15, -0.35, s));
            P.set(H.armL, 0.5, 0, -0.4);
          } else {
            const s = eo(seg(p, 0.3, 0.55));
            P.set(H.armR, 0, lerp(-1.3, 1.3, s), 1.35);
            P.set(H.elbowR, 0, 0, 0.15);
            P.set(H.torso, 0, lerp(-0.5, 0.6, s), -0.1);
            P.set(H.armL, 0.6, 0, -0.3);
          }
        } else if (u.anim === 'cast') {
          const r = eo(seg(p, 0, 0.4));
          P.set(H.armR, 0, 0.25, 1.55 * r);
          P.set(H.elbowR, 0, 0, 0.05);
          P.set(H.torso, 0, 0.45 * r, -0.25 * r);
          P.set(H.armL, 0.3, 0, -0.7 * r);
          P.set(H.legL, 0, 0, 0.5 * r);
          P.set(H.legR, 0, 0, -0.4 * r);
        } else {
          c.lift += 1.2 * bump(p);
          c.spin += TAU * eio(seg(p, 0.05, 0.6));
          const down = eo(seg(p, 0.6, 0.8));
          P.set(H.armR, -0.2, 0, lerp(3.0, 0.9, down));
          P.set(H.elbowR, 0, 0, 0);
          P.set(H.armL, 1.2, 0, 0.3);
          P.set(H.torso, 0, 0, lerp(0.1, -0.45, down));
          P.set(H.legL, 0, 0, 0.6 * bump(p));
          P.set(H.legR, 0, 0, -0.3 * bump(p));
        }
      },
      extra(u, dt, time) {
        const fast = u.alive && (u.anim === 'ult' || u.anim === 'cast');
        if (fast) orbitSpin += dt * 12;
        else orbitSpin *= Math.max(0, 1 - dt * 3);
        orbit.rotation.y = 0.75 * Math.sin(time * 1.1) + orbitSpin;
        fs.position.y = 0.1 * Math.sin(time * 2.3);
        fs.rotation.set(0, time * 1.6, 0.45);
        const run = u.alive && u.anim === 'run';
        P.set(pony, 0.12 * Math.sin(time * 1.7), 0, run ? -0.6 : 0.1 * Math.sin(time * 1.3));
      },
    };
  });

// Lei Ze — Thunder Talisman Sage
const buildLei: Builder = (k, m, u) =>
  heroRig(k, m, u, 2.65, (k, body, P, team) => {
    const robe = 0x3d3270;
    const gold = 0xffd54f;
    const H = buildHum(k, body, P, {
      skin: SKIN,
      top: robe,
      legs: 0x2a2350,
      shoe: 0x1a1630,
      sleeve: true,
      skirt: { color: robe, rt: 0.18, rb: 0.46, h: 0.66 },
      sash: team,
    });
    const goldM = k.std(gold, { e: 0x6b4c00, ei: 0.6, metal: 0.4, rough: 0.4 });
    mk(H.skirt, tor(0.45, 0.032, 4, 18), goldM, [0, -0.63, 0], [PI / 2, 0, 0], undefined, false);
    mk(H.torso, box(0.04, 0.44, 0.08), goldM, [0.155, 0.28, 0], undefined, undefined, false); // front trim
    mk(H.torso, cyl(0.12, 0.25, 0.14, 8), goldM, [0, 0.46, 0], undefined, [0.85, 1, 1.0]); // gold collar
    // tall scholar hat
    const hatM = k.std(0x3a3446); // pdm.133: 0x15141f hat + hair merged allies into a navy blob from above (11% px < L*20)
    mk(H.head, hemi(0.225), k.std(0x352f40), [-0.03, 0.22, 0], [0, 0, 0.45]);
    mk(H.head, cyl(0.08, 0.11, 0.30, 8), hatM, [-0.02, 0.44, 0]); // pdm.136: 0.13/0.16 hat was 1.9x the waist from above (bottle silhouette)
    mk(H.head, cyl(0.168, 0.168, 0.07, 8), goldM, [-0.02, 0.33, 0]);
    mk(H.head, oct(0.045), k.std(0x3ddc97, { e: 0x0e7a4a, ei: 0.8 }), [0.14, 0.42, 0], undefined, undefined, false);
    mk(H.head, cone(0.05, 0.16, 5), k.std(0x1d1b26), [0.17, 0.0, 0], [0, 0, PI]); // goatee
    // folding fan in the right hand
    const fan = grp(H.handR, 0.02, -0.04, 0);
    fan.rotation.z = PI;
    const fanG = geo('fan', () => new THREE.CircleGeometry(0.36, 9, PI / 2 - 0.95, 1.9));
    mk(fan, fanG, k.std(0xf6ecd2, { ds: true, e: 0x3a2a00, ei: 0.3 }), [0, 0.04, 0]);
    mk(fan, box(0.03, 0.12, 0.03), goldM, [0, 0.02, 0]);
    // floating talismans
    const tal = grp(body, 0, 1.05, 0);
    const paper = k.basic(0xffe066, { ds: true });
    const red = k.basic(0xd32f2f, { ds: true });
    const tals: THREE.Group[] = [];
    for (let i = 0; i < 3; i++) {
      const piv = grp(tal);
      piv.rotation.y = (i / 3) * TAU;
      const t = grp(piv, 0.72, 0, 0);
      t.rotation.set(0, PI / 2, 0);
      const inner = grp(t);
      inner.rotation.x = -0.6;
      mk(inner, plane(0.18, 0.34), paper, [0, 0, 0], undefined, undefined, false);
      mk(inner, plane(0.06, 0.26), red, [0, 0, 0.004], undefined, undefined, false);
      tals.push(t);
    }
    const sparkM = k.basic(0xfff27a);
    const sparks: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) sparks.push(keep(mk(tal, oct(0.06), sparkM, [0, 0, 0], undefined, undefined, false)));
    let talSpin = 0;
    let talR = 0.72;
    return {
      H,
      pose(u, p, time, c) {
        if (u.anim === 'attack') {
          const s = eo(seg(p, 0.25, 0.55));
          if (u.animTag === 'b') {
            P.set(H.armR, -0.2, 0.3, lerp(2.3, 1.3, s));
            P.set(H.elbowR, 0, 0, lerp(1.0, 0.0, s));
          } else {
            P.set(H.armR, 0, lerp(-0.9, 0.6, s), lerp(1.0, 1.6, s));
            P.set(H.elbowR, 0, 0, lerp(1.2, 0.1, s));
          }
          P.set(H.torso, 0, lerp(-0.3, 0.35, s), -0.05);
          P.set(H.armL, 0.2, 0, 0.5);
          P.set(H.elbowL, 0, 0, 1.4);
        } else if (u.anim === 'cast') {
          const r = eo(seg(p, 0, 0.35));
          P.set(H.armR, -0.25, 0, 2.7 * r);
          P.set(H.elbowR, 0, 0, 0.2);
          P.set(H.armL, 0.1, 0.2, 1.45 * r);
          P.set(H.elbowL, 0, 0, 0.2);
          P.set(H.torso, 0, 0, 0.1 * r);
        } else {
          const up = eo(seg(p, 0, 0.3)) * (1 - seg(p, 0.85, 1));
          c.lift += 0.8 * up;
          P.set(H.armL, 1.3 * up, 0, 1.2 * up);
          P.set(H.armR, -1.3 * up, 0, 1.2 * up);
          P.set(H.elbowL, 0, 0, 0.2);
          P.set(H.elbowR, 0, 0, 0.2);
          P.set(H.head, 0, 0, 0.3 * up);
          P.set(H.legL, 0, 0, 0.3 * up);
          P.set(H.legR, 0, 0, -0.15 * up);
        }
      },
      extra(u, dt, time) {
        const busy = u.alive && (u.anim === 'cast' || u.anim === 'ult');
        talSpin += dt * (busy ? 7 : 1.2);
        talR += ((u.alive && u.anim === 'ult' ? 1.25 : 0.72) - talR) * Math.min(1, dt * 6);
        tal.rotation.y = talSpin;
        for (let i = 0; i < 3; i++) {
          const t = tals[i];
          t.position.x = talR;
          t.position.y = 0.12 * Math.sin(time * 2 + i * 2.1);
          t.rotation.z = 0.25 * Math.sin(time * 3 + i);
        }
        for (let i = 0; i < sparks.length; i++) {
          const f = Math.floor(time * 12 + i * 3.7);
          const on = hash(f + i * 17) > 0.45;
          const s = sparks[i];
          s.visible = on && u.alive;
          const a = hash(f * 1.3 + i) * TAU;
          s.position.set(Math.cos(a) * talR * (0.7 + 0.5 * hash(f + 5)), (hash(f + 9) - 0.3) * 0.7, Math.sin(a) * talR);
          s.scale.setScalar(0.6 + hash(f + 2));
        }
      },
    };
  });

// Shi Gang — Stone Fist Monk
const buildShi: Builder = (k, m, u) =>
  heroRig(k, m, u, 2.3, (k, body, P, team) => {
    const saffron = 0xe08a2c;
    const skin = 0xc98a5a;
    const H = buildHum(k, body, P, {
      skin,
      top: skin,
      legs: 0x6b3b1c,
      shoe: 0x3a2414,
      upper: skin,
      fore: 0xb8892a,
      chestW: 1.4,
      armR: 0.09,
      legR: 0.11,
      skirt: { color: saffron, rt: 0.22, rb: 0.36, h: 0.4 },
      sash: team,
    });
    const robeM = k.std(saffron);
    // robe drape over the left shoulder, diagonal across the chest
    mk(H.torso, box(0.34, 0.66, 0.12), robeM, [0, 0.3, -0.04], [-0.62, 0, 0]);
    mk(H.torso, sph(0.13, 8, 6), robeM, [0, 0.47, -0.33], undefined, [1, 0.8, 1]);
    // head: bald, brows
    mk(H.head, box(0.05, 0.035, 0.24), k.std(0x2a1a10), [0.19, 0.24, 0], undefined, undefined, false);
    // prayer beads
    const beadM = k.std(0x3a2418, { rough: 0.5 });
    const bg = grp(H.torso, 0.02, 0.46, 0);
    bg.rotation.z = -0.45;
    const beads = new THREE.InstancedMesh(sph(0.055, 6, 4), beadM, 14);
    const mt = new THREE.Matrix4();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU;
      mt.makeTranslation(Math.cos(a) * 0.24, 0, Math.sin(a) * 0.3);
      beads.setMatrixAt(i, mt);
    }
    beads.castShadow = true;
    bg.add(beads);
    k.inst.push(beads);
    mk(bg, sph(0.085, 6, 5), beadM, [0.26, -0.04, 0]);
    // golden stone gauntlets
    const gaunt = k.std(0xd9a62a, { metal: 0.5, rough: 0.45, e: 0x3a2500, ei: 0.5 });
    mk(H.handL, dod(0.17), gaunt, [0, -0.04, 0], undefined, [1.15, 1, 1.15]);
    mk(H.handR, dod(0.17), gaunt, [0, -0.04, 0], undefined, [1.15, 1, 1.15]);
    mk(H.elbowL, cyl(0.1, 0.12, 0.12, 6), gaunt, [0, -0.2, 0]);
    mk(H.elbowR, cyl(0.1, 0.12, 0.12, 6), gaunt, [0, -0.2, 0]);
    return {
      H,
      pose(u, p, time, c) {
        if (u.anim === 'attack') {
          const right = u.animTag !== 'b';
          const arm = right ? H.armR : H.armL;
          const elb = right ? H.elbowR : H.elbowL;
          const sg = right ? 1 : -1;
          if (p < 0.3) {
            P.set(arm, 0, 0, 0.25);
            P.set(elb, 0, 0, 1.9);
            P.set(H.torso, 0, -0.35 * sg, 0);
          } else {
            P.set(arm, 0, 0.15 * sg, 1.55);
            P.set(elb, 0, 0, 0.05);
            P.set(H.torso, 0, 0.5 * sg, -0.18);
            P.set(right ? H.legR : H.legL, 0, 0, -0.35);
            P.set(right ? H.legL : H.legR, 0, 0, 0.35);
          }
          const other = right ? H.elbowL : H.elbowR;
          P.set(other, 0, 0, 1.6);
          P.set(right ? H.armL : H.armR, 0, 0, 0.4);
        } else if (u.anim === 'cast') {
          const r = eo(seg(p, 0, 0.3));
          P.set(H.armL, 1.3 * r, 0, 0.5 * r);
          P.set(H.armR, -1.3 * r, 0, 0.5 * r);
          P.set(H.elbowL, 0, 0, 0.6);
          P.set(H.elbowR, 0, 0, 0.6);
          P.set(H.torso, 0, 0, 0.22 * r);
          P.set(H.head, 0, 0, 0.35 * r);
          P.set(H.legL, 0.2 * r, 0, 0.3 * r);
          P.set(H.legR, -0.2 * r, 0, -0.3 * r);
        } else {
          c.lift += 1.6 * bump(seg(p, 0, 0.7));
          const down = eo(seg(p, 0.5, 0.7));
          P.set(H.armL, 0.2, 0, lerp(3.0, 1.3, down));
          P.set(H.armR, -0.2, 0, lerp(3.0, 1.3, down));
          P.set(H.elbowL, 0, 0, 0.1);
          P.set(H.elbowR, 0, 0, 0.1);
          P.set(H.torso, 0, 0, lerp(0.15, -0.5, down));
          P.set(H.legL, 0, 0, 0.7 * bump(p));
          P.set(H.legR, 0, 0, 0.7 * bump(p));
        }
      },
      extra() {},
    };
  });

// Hua Ying — Blood Lotus Archer
const buildHua: Builder = (k, m, u) =>
  heroRig(k, m, u, 2.3, (k, body, P, team) => {
    const crimson = 0xb3203a;
    const rose = 0xff8fb1;
    const H = buildHum(k, body, P, {
      skin: SKIN,
      top: crimson,
      legs: 0x3a1d25,
      shoe: 0x5a1f2b,
      upper: crimson,
      fore: rose,
      legR: 0.075,
      skirt: { color: rose, rt: 0.17, rb: 0.36, h: 0.34 },
      sash: team,
    });
    mk(H.skirt, cyl(0.175, 0.31, 0.22, 10), k.std(crimson), [0, -0.1, 0]); // upper skirt layer
    mk(H.torso, cyl(0.12, 0.24, 0.12, 8), k.std(rose), [0, 0.47, 0], undefined, [0.85, 1, 1]); // collar
    const hair = k.std(0x3a2a3c); // pdm.133
    mk(H.head, hemi(0.232), hair, [-0.03, 0.22, 0], [0, 0, 0.45]);
    const hairBack = grp(H.head, -0.14, 0.2, 0);
    P.reg(hairBack);
    mk(hairBack, box(0.12, 0.75, 0.34), hair, [-0.03, -0.3, 0]);
    // lotus ornament
    const lotus = k.std(0xff6fa8, { e: 0x7a1040, ei: 0.5 });
    mk(H.head, cyl(0.13, 0.03, 0.09, 6), lotus, [-0.04, 0.38, 0.14], [0.5, 0, 0]);
    mk(H.head, sph(0.045, 6, 4), k.std(0xffe066, { e: 0x7a5a00, ei: 0.6 }), [-0.04, 0.42, 0.16], undefined, undefined, false);
    // quiver
    const quiver = grp(H.torso, -0.2, 0.32, 0.06);
    quiver.rotation.set(0.35, 0, 0.3);
    mk(quiver, cyl(0.075, 0.065, 0.55, 6), k.std(0x6b3d24), [0, 0, 0]);
    mk(quiver, box(0.1, 0.12, 0.12), k.std(rose), [0, 0.32, 0], undefined, undefined, false);
    // bow in the left hand
    const bow = grp(H.handL);
    bow.rotation.z = -PI / 2;
    const lacquer = k.std(0x7a1f30, { rough: 0.45 });
    mk(bow, bowGeo(), lacquer);
    mk(bow, cyl(0.045, 0.045, 0.16, 6), k.std(0xe0b347, { metal: 0.5, rough: 0.4 }), [0.01, 0, 0]);
    const strM = k.basic(0xf2e6d8);
    const s1 = keep(mk(bow, cyl(0.009, 0.009, 1, 4), strM, undefined, undefined, undefined, false));
    const s2 = keep(mk(bow, cyl(0.009, 0.009, 1, 4), strM, undefined, undefined, undefined, false));
    const arrow = keep(grp(bow)); // shown / hidden as a whole
    mk(arrow, cyl(0.014, 0.014, 0.8, 4), k.std(0xe8d6b0), [0.4, 0, 0], [0, 0, PI / 2], undefined, false);
    mk(arrow, cone(0.04, 0.12, 4), k.std(0xff6fa8, { e: 0xff2f7a, ei: 1.2 }), [0.84, 0, 0], [0, 0, -PI / 2], undefined, false);
    let draw = 0;
    let drawT = 0;
    let arrowOn = false;
    const drawPose = (p: number, release: number, aimUp: number) => {
      const d = p < release ? eo(seg(p, 0, release * 0.9)) : 0;
      drawT = d;
      arrowOn = p < release && p > 0.03;
      P.set(H.armL, 0, -0.1, 1.57 + aimUp);
      P.set(H.elbowL, 0, 0, 0);
      if (p < release) {
        P.set(H.armR, 0, 0.5, 1.57 + aimUp);
        P.set(H.elbowR, 0, 0, 0.5 + 2.1 * d);
      } else {
        P.set(H.armR, 0, 0.9, 1.3 + aimUp);
        P.set(H.elbowR, 0, 0, 0.9);
      }
      P.set(H.torso, 0, -0.55, 0);
      P.set(H.head, 0, 0.45, 0);
    };
    return {
      H,
      pose(u, p, time, c) {
        if (u.anim === 'attack') drawPose(p, u.animTag === 'b' ? 0.55 : 0.65, 0);
        else if (u.anim === 'cast') drawPose(p, 0.6, 0.15);
        else {
          c.lift -= 0.12 * (1 - seg(p, 0.85, 1));
          drawPose(p, 0.72, 0.2);
          P.set(H.legL, 0, 0, 0.5);
          P.set(H.legR, 0, 0, -0.6);
          if (p > 0.72) P.set(H.torso, 0, -0.4, 0.25);
        }
      },
      extra(u, dt) {
        const busy = u.alive && (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult');
        if (!busy) {
          drawT = 0;
          arrowOn = false;
          P.set(hairBack, 0, 0, u.anim === 'run' ? -0.5 : 0);
        } else P.set(hairBack, 0, 0, 0);
        draw += (drawT - draw) * Math.min(1, dt * (drawT > draw ? 25 : 60));
        const nx = BOW_TIP_X - 0.5 * draw;
        segTo(s1, BOW_TIP_X, BOW_TIP_Y, nx, 0);
        segTo(s2, BOW_TIP_X, -BOW_TIP_Y, nx, 0);
        arrow.visible = arrowOn;
        arrow.position.x = nx;
      },
    };
  });

// ------------------------------------------------------------------ neutral beasts
const buildWolf: Builder = (k, m, u) => {
  const P = new Poser();
  const fur = k.std(0xcfc8be); // pdm.59 r2: 0x8b857f fur was dL ~+2..20 on the lighter camp floor
  const dark = k.std(0x4e4945);
  const light = k.std(0xeee9e2);
  const eye = k.basic(0xff9a2a);
  const seed = hash(u.id) * TAU;
  const body = grp(m, 0, 0.82, 0);
  mk(body, box(1.05, 0.44, 0.46), fur);
  mk(body, box(0.95, 0.14, 0.3), dark, [-0.05, 0.24, 0]);
  mk(body, sph(0.34, 8, 6), light, [0.42, 0.0, 0], undefined, [1, 1.05, 1.1]);
  const head = grp(body, 0.62, 0.2, 0);
  mk(head, box(0.4, 0.34, 0.36), fur, [0.04, 0, 0]);
  mk(head, box(0.32, 0.17, 0.22), light, [0.32, -0.07, 0]);
  mk(head, box(0.07, 0.07, 0.09), dark, [0.49, -0.03, 0], undefined, undefined, false);
  mk(head, cone(0.09, 0.26, 4), dark, [-0.04, 0.26, -0.11], [-0.2, 0, 0]);
  mk(head, cone(0.09, 0.26, 4), dark, [-0.04, 0.26, 0.11], [0.2, 0, 0]);
  mk(head, box(0.05, 0.05, 0.08), eye, [0.22, 0.07, -0.11], undefined, undefined, false);
  mk(head, box(0.05, 0.05, 0.08), eye, [0.22, 0.07, 0.11], undefined, undefined, false);
  const tail = grp(body, -0.52, 0.12, 0);
  tail.rotation.z = 1.0;
  mk(tail, cyl(0.1, 0.04, 0.6, 5), fur, [0, 0.28, 0]);
  const legs: THREE.Group[] = [];
  for (const [x, z] of [
    [0.36, -0.16],
    [0.36, 0.16],
    [-0.38, -0.16],
    [-0.38, 0.16],
  ]) {
    const l = grp(body, x, -0.15, z);
    mk(l, cyl(0.075, 0.055, 0.56, 5), fur, [0, -0.27, 0]);
    mk(l, box(0.15, 0.07, 0.11), dark, [0.04, -0.56, 0]);
    legs.push(l);
  }
  P.reg(body, head, tail, ...legs);
  return {
    height: 1.55,
    ringR: 0.85,
    update(u, dt, time, c) {
      P.clear();
      const t = u.animT;
      body.position.x = 0;
      if (!u.alive) {
        P.set(head, 0, 0, -0.3);
      } else if (u.anim === 'run' || u.anim === 'dodge') {
        const ph = time * TAU * 2.8 + seed;
        P.set(legs[0], 0, 0, 0.85 * Math.sin(ph));
        P.set(legs[1], 0, 0, 0.85 * Math.sin(ph + 0.5));
        P.set(legs[2], 0, 0, 0.85 * Math.sin(ph + PI));
        P.set(legs[3], 0, 0, 0.85 * Math.sin(ph + PI + 0.5));
        P.set(body, 0, 0, 0.1 * Math.sin(ph));
        P.set(head, 0, 0, -0.1 - 0.1 * Math.sin(ph));
        P.set(tail, 0, 0.2 * Math.sin(ph), -0.5);
        c.lift += 0.12 * Math.abs(Math.sin(ph));
      } else if (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult') {
        const p = t / (u.anim === 'attack' ? 0.35 : 0.5);
        const l = bump(seg(p, 0.15, 0.75));
        body.position.x = 0.45 * l;
        P.set(head, 0, 0, u.anim === 'attack' ? lerp(0.35, -0.35, seg(p, 0.3, 0.6)) : 0.8 * bump(p));
        P.set(body, 0, 0, u.anim === 'attack' ? 0.2 * l - 0.15 * bump(seg(p, 0, 0.2)) : 0.25 * bump(p));
        P.set(legs[0], 0, 0, 0.9 * l);
        P.set(legs[1], 0, 0, 0.9 * l);
        P.set(legs[2], 0, 0, -0.5 * l);
        P.set(legs[3], 0, 0, -0.5 * l);
        c.lift += 0.2 * l;
      } else {
        const b = Math.sin(time * 2 + seed);
        P.set(body, 0, 0, 0.02 * b);
        P.set(head, 0, 0.2 * Math.sin(time * 0.7 + seed), 0.05 * b);
        P.set(tail, 0, 0.35 * Math.sin(time * 4 + seed), 0);
      }
      P.apply(c.k);
    },
  };
};

const buildBoar: Builder = (k, m, u) => {
  const P = new Poser();
  // pdm.49: was all near-black (hide/plates/ridge within a few values; only tusks read). Cool slate-brown hide
  // separates from the warm dirt by hue, iron plates light enough to read as armour, rust ridge as the accent.
  const hide = k.std(0x8a6a78); // r1: rust matched the dirt hue (25 vs 31 deg) // pdm.86: rust hide (L70-82 blob on L126-151 dirt)
  const dark = k.std(0x3a2a24);
  const rust = k.std(0x8a3c22);
  const iron = k.std(0x939ca6, { metal: 0.1, rough: 0.5 }); // pdm.49 r1: 0xb4bcc6 out-shone the tusks
  const legC = k.std(0x6a5048); // pdm.24: metal read black with no env map
  const tusk = k.std(0xefe4c8);
  const snout = k.std(0xa86a58);
  const eye = k.basic(0xff5a2a);
  const seed = hash(u.id) * TAU;
  const body = grp(m, 0, 1.48, 0);
  mk(body, sph(0.75, 10, 8), hide, [0, 0, 0], undefined, [1.5, 1.08, 1.12]);
  mk(body, sph(0.55, 8, 6), hide, [0.15, 0.45, 0], undefined, [1.4, 0.85, 1.1]); // hunch
  for (let i = 0; i < 3; i++) {
    const x = 0.55 - i * 0.5;
    const y = 0.86 - Math.abs(x - 0.1) * 0.35;
    mk(body, box(0.44, 0.2, 0.98 - i * 0.1), iron, [x, y - 0.1, 0], [0, 0, (0.1 - x) * 0.25]); // r1: bands, not loose triangles
  }
  // pdm.49 r1: bristle cones along the spine (the flat ridge slab read as a red plank); mane spikes moved out of the hunch
  for (let i = 0; i < 3; i++) { const x = 0.5 - i * 0.5; mk(body, cone(0.11, 0.34, 4), rust, [x, 1.0 - Math.abs(x - 0.1) * 0.2, 0], [0, 0, 0.35]); } // 3, not 5: tri budget 546
  mk(body, cone(0.11, 0.32, 4), rust, [0.92, 0.74, 0], [0, 0, -0.5]); // mane spikes
  mk(body, cone(0.1, 0.28, 4), rust, [1.02, 0.6, 0], [0, 0, -0.7]);
  mk(body, cone(0.07, 0.22, 4), dark, [-1.15, 0.2, 0], [0, 0, 1.2]); // tail
  const head = grp(body, 1.05, -0.05, 0);
  mk(head, box(0.62, 0.6, 0.64), hide, [0.12, 0, 0], [0, 0, -0.3]);
  mk(head, cyl(0.2, 0.25, 0.34, 6), snout, [0.48, -0.2, 0], [0, 0, PI / 2 + 0.3]);
  mk(head, cone(0.2, 1.1, 5), tusk, [0.66, 0.02, -0.3], [-0.45, 0, -0.75]);
  mk(head, cone(0.2, 1.1, 5), tusk, [0.66, 0.02, 0.3], [0.45, 0, -0.75]);
  // pdm.49 r1: eyes were buried inside the head box; now on its top face, which the camera sees
  mk(head, box(0.12, 0.06, 0.1), eye, [0.38, 0.27, -0.2], [0, 0, -0.3], undefined, false);
  mk(head, box(0.12, 0.06, 0.1), eye, [0.38, 0.27, 0.2], [0, 0, -0.3], undefined, false);
  mk(head, cone(0.14, 0.3, 4), dark, [-0.05, 0.42, -0.22], [-0.4, 0, 0.3]);
  mk(head, cone(0.14, 0.3, 4), dark, [-0.05, 0.42, 0.22], [0.4, 0, 0.3]);
  const legs: THREE.Group[] = [];
  for (const [x, z] of [
    [0.6, -0.42],
    [0.6, 0.42],
    [-0.6, -0.42],
    [-0.6, 0.42],
  ]) {
    const l = grp(body, x, -0.35, z);
    mk(l, cyl(0.15, 0.11, 1.0, 6), legC, [0, -0.5, 0]); // r1: legs read as a separate part
    mk(l, box(0.22, 0.12, 0.2), dark, [0.02, -1.02, 0]);
    legs.push(l);
  }
  P.reg(body, head, ...legs);
  return {
    height: 2.2,
    ringR: 1.4,
    update(u, dt, time, c) {
      P.clear();
      body.position.x = 0;
      if (!u.alive) {
        P.set(head, 0, 0, -0.3);
      } else if (u.anim === 'run' || u.anim === 'dodge') {
        const ph = time * TAU * 2.4 + seed;
        const s = Math.sin(ph);
        P.set(legs[0], 0, 0, 0.6 * s);
        P.set(legs[3], 0, 0, 0.6 * s);
        P.set(legs[1], 0, 0, -0.6 * s);
        P.set(legs[2], 0, 0, -0.6 * s);
        P.set(body, 0.05 * s, 0, -0.06);
        P.set(head, 0, 0, -0.12);
        c.lift += 0.08 * Math.abs(Math.cos(ph));
      } else if (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult') {
        const p = u.animT / (u.anim === 'attack' ? 0.35 : 0.6);
        const l = bump(seg(p, 0.1, 0.8));
        body.position.x = 0.5 * l;
        P.set(head, 0, 0, p < 0.35 ? -0.45 : lerp(-0.45, 0.55, eo(seg(p, 0.35, 0.6))));
        P.set(body, 0, 0, -0.12 * l);
        P.set(legs[2], 0, 0, -0.5 * l);
        P.set(legs[3], 0, 0, -0.5 * l);
      } else {
        const b = Math.sin(time * 1.6 + seed);
        P.set(body, 0, 0, 0.015 * b);
        P.set(head, 0, 0.15 * Math.sin(time * 0.5 + seed), -0.1 + 0.08 * Math.max(0, Math.sin(time * 3 + seed)));
      }
      P.apply(c.k);
    },
  };
};

const buildMoth: Builder = (k, m, u) => {
  const P = new Poser();
  const seed = hash(u.id) * TAU;
  const hover = grp(m, 0, 1.6, 0);
  hover.scale.setScalar(0.55); // pdm.24: footprint matched to the 0.7 m radius; was 1.6x too big
  const bodyM = k.std(0x7a6598, { rough: 0.5 }); // pdm.86: lighter violet // pdm.59 r1: no emissive so the beast rim applies
  const wingM = k.basic(0xf2e6b8, { op: 0.88, ds: true }); /* r2: 0xd8bc5c was dL +23 */ // pdm.59 r1: 0xb89540 matched the ochre camp floor (dL 20-32) // jade-amber: off the azure/frost palette
  const veinM = k.basic(0x6a2f7a, { op: 0.9, ds: true }); // eye-spots
  const body = grp(hover);
  mk(body, capsule(0.17, 0.5), bodyM, [0, 0, 0], [0, 0, PI / 2]);
  mk(body, sph(0.17, 8, 6), bodyM, [0.42, 0.04, 0]);
  const eyeM = k.basic(0xffffff);
  mk(body, sph(0.06, 6, 4), eyeM, [0.52, 0.08, -0.09], undefined, undefined, false);
  mk(body, sph(0.06, 6, 4), eyeM, [0.52, 0.08, 0.09], undefined, undefined, false);
  const antM = k.std(0x4a3560, { e: 0x6a2f7a, ei: 0.2 });
  mk(body, cyl(0.012, 0.012, 0.42, 3), antM, [0.6, 0.26, -0.1], [-0.3, 0, -0.6], undefined, false);
  mk(body, cyl(0.012, 0.012, 0.42, 3), antM, [0.6, 0.26, 0.1], [0.3, 0, -0.6], undefined, false);
  const wings: THREE.Group[] = [];
  const wingDefs: [number, number, number, number][] = [
    // [side, xOffset, rx, ry] ; upper then lower
    [-1, 0.08, 0.34, 0.58],
    [1, 0.08, 0.34, 0.58],
    [-1, -0.15, 0.24, 0.4],
    [1, -0.15, 0.24, 0.4],
  ];
  for (let i = 0; i < 4; i++) {
    const [side, x, rx, ry] = wingDefs[i];
    const piv = grp(body, x, 0.06, side * 0.1);
    const tilt = i < 2 ? -0.45 : 0.65;
    mk(piv, wingGeo(rx, ry), wingM, [0, 0, 0], [side * PI / 2, 0, tilt], undefined, false);
    mk(piv, wingGeo(rx * 0.4, ry * 0.4), veinM, [0, 0.01, 0], [side * PI / 2, 0, tilt], [1, 1, 1], false).position.set(
      -Math.sin(tilt) * ry * 0.9,
      0.01,
      side * Math.cos(tilt) * ry * 0.9,
    );
    wings.push(piv);
  }
  P.reg(body, ...wings);
  let hoverY = 1.6;
  return {
    height: 2.4,
    ringR: 0.8,
    update(u, dt, time, c) {
      P.clear();
      const alive = u.alive;
      const fast = alive && u.anim !== 'idle';
      const amp = fast ? 0.75 : 0.55;
      for (let i = 0; i < 4; i++) {
        const side = wingDefs[i][0];
        const lag = i < 2 ? 0 : 0.25;
        P.set(wings[i], -side * (amp * (alive ? Math.sin(time * (fast ? 13 : 8) + seed - lag) : 0.3) + 0.1), 0, 0);
      }
      body.position.x = 0;
      if (alive && (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult')) {
        const p = u.animT / 0.35;
        body.position.x = 0.4 * bump(seg(p, 0.2, 0.8));
        P.set(body, 0, 0, -0.35 * bump(p));
      } else if (alive && u.anim === 'run') P.set(body, 0, 0, -0.18);
      else P.set(body, 0, 0, 0.06 * Math.sin(time * 1.3 + seed));
      const tgt = alive ? 1.6 + 0.18 * Math.sin(time * 2.4 + seed) : 0.25;
      hoverY += (tgt - hoverY) * Math.min(1, dt * (alive ? 10 : 4));
      hover.position.y = hoverY;
      P.apply(c.k);
    },
  };
};

const buildBehemoth: Builder = (k, m, u) => {
  const P = new Poser();
  const seed = hash(u.id) * TAU;
  const stone = k.std(0x4a3d62, { rough: 0.9 }); // pdm.55: was 0x2e2438, 80% near-black boulder pile; r2 +22% vs its own cast shadow
  const flesh = k.std(0x6e3470);
  const fleshL = k.std(0x7a3f72);
  const glowBase = 0xff2bd6;
  const glow = k.own(0x801070, { e: glowBase, ei: 2.0 }); // pdm.55 r2: 0xff4fe0 + emissive clipped toward white (sat 0.59 -> 0.46 once cracks widened)
  const horn = k.std(0xd8cfc0);
  const hips = grp(m, -0.4, 2.0, 0);
  const legs: THREE.Group[] = [];
  for (const z of [-1.0, 1.0]) {
    const l = grp(hips, 0, 0, z);
    mk(l, cyl(0.55, 0.45, 1.9, 7), flesh, [0, -0.95, 0]);
    mk(l, box(1.0, 0.35, 0.8), stone, [0.2, -1.85, 0]);
    legs.push(l);
  }
  const torso = grp(hips);
  mk(torso, sph(1, 10, 8), flesh, [0.6, 1.4, 0], [0, 0, -0.45], [1.85, 1.6, 1.75]);
  mk(torso, sph(0.9, 8, 6), fleshL, [1.3, 0.85, 0], [0, 0, -0.3], [1.0, 1.0, 1.25]); // belly
  mk(torso, dod(0.95), stone, [0.95, 2.45, -1.35], [0.3, 0.2, 0]);
  mk(torso, dod(0.95), stone, [0.95, 2.45, 1.35], [-0.3, 0.4, 0]);
  mk(torso, dod(0.8), stone, [-0.3, 2.55, 0], [0.4, 0.1, 0.3]);
  // curved back spikes (cone pairs give the curve)
  for (let i = 0; i < 4; i++) {
    const x = -0.9 + i * 0.62;
    const y = 2.75 + Math.sin((i / 3) * PI) * 0.45;
    const sp = grp(torso, x, y, 0);
    sp.rotation.z = 0.55 - i * 0.05;
    mk(sp, cone(0.32 - i * 0.03, 1.0, 5), stone, [0, 0.45, 0]);
    mk(sp, cone(0.12, 0.5, 4), horn, [-0.12, 1.05, 0], [0, 0, 0.55]);
  }
  // glowing cracks
  mk(torso, box(0.16, 1.2, 0.12), glow, [2.0, 1.3, -0.5], [0.3, 0, -0.5], undefined, false); // pdm.55: cracks 0.06 -> 0.16 (were 1 px hairlines)
  mk(torso, box(0.16, 0.9, 0.12), glow, [1.95, 1.0, 0.55], [-0.4, 0, -0.3], undefined, false);
  mk(torso, box(1.1, 0.16, 0.1), glow, [0.4, 2.2, 1.68], [0, 0, 0.35], undefined, false);
  // head
  const head = grp(torso, 2.0, 2.15, 0);
  mk(head, box(1.05, 0.85, 1.15), stone, [0.3, 0, 0]);
  mk(head, box(0.8, 0.35, 1.0), flesh, [0.45, -0.5, 0]);
  mk(head, box(0.12, 0.12, 0.9), glow, [0.78, -0.3, 0], undefined, undefined, false); // maw
  mk(head, box(0.12, 0.22, 0.32), glow, [0.83, 0.15, -0.3], undefined, undefined, false);
  mk(head, box(0.12, 0.22, 0.32), glow, [0.83, 0.15, 0.3], undefined, undefined, false);
  mk(head, cone(0.3, 2.0, 5), horn, [0.05, 0.6, -0.55], [-0.7, 0, -0.25]); // pdm.55: horns sweep up and out past the head
  mk(head, cone(0.3, 2.0, 5), horn, [0.05, 0.6, 0.55], [0.7, 0, -0.25]);
  // massive arms
  const arms: THREE.Group[] = [];
  const elbows: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const a = grp(torso, 1.15, 2.2, side * 1.75);
    a.rotation.set(-side * 0.18, 0, 0.35);
    mk(a, cyl(0.52, 0.42, 1.6, 7), flesh, [0, -0.75, 0]);
    const e = grp(a, 0, -1.5, 0);
    e.rotation.z = 0.15;
    mk(e, cyl(0.6, 0.85, 1.7, 7), stone, [0, -0.85, 0]);
    mk(e, dod(0.78), stone, [0.1, -1.85, 0], undefined, [0.85, 0.75, 0.85]); // pdm.55: fists, not extra rocks
    mk(e, box(0.16, 1.0, 0.1), glow, [0.62, -0.8, 0], [0, 0, 0.12], undefined, false);
    arms.push(a);
    elbows.push(e);
  }
  P.reg(torso, head, ...legs, ...arms, ...elbows);
  return {
    height: 6.6,
    ringR: 3.0,
    update(u, dt, time, c) {
      P.clear();
      const t = u.animT;
      let gi = 2.0 + 0.6 * Math.sin(time * 2.2 + seed);
      if (!u.alive) {
        gi = 0;
        P.set(head, 0, 0, -0.4);
      } else if (u.anim === 'ult' || u.anim === 'cast') {
        const p = t / 1.1;
        const raise = eio(seg(p, 0, 0.45));
        const smash = eo(seg(p, 0.5, 0.62));
        const rec = 1 - seg(p, 0.8, 1);
        const az = (2.5 * raise - 2.6 * smash) * rec;
        for (const a of arms) P.set(a, 0, 0, az);
        for (const e of elbows) P.set(e, 0, 0, (0.5 * raise - 0.5 * smash) * rec);
        P.set(torso, 0, 0, (0.28 * raise - 0.45 * smash) * rec);
        P.set(head, 0, 0, (0.35 * raise - 0.25 * smash) * rec);
        c.lift += 0.5 * bump(seg(p, 0.3, 0.58));
        gi += 3 * smash * rec;
      } else if (u.anim === 'attack') {
        const p = t / 0.5;
        const right = u.animTag !== 'b';
        const a = right ? arms[1] : arms[0];
        const sg = right ? 1 : -1;
        const s = eo(seg(p, 0.3, 0.6));
        P.set(a, sg * lerp(-0.5, 0.35, s), sg * lerp(-0.3, 0.7, s), lerp(1.7, 0.5, s));
        P.set(torso, 0, sg * lerp(-0.25, 0.3, s), -0.1 * s);
      } else if (u.anim === 'run' || u.anim === 'dodge') {
        const ph = time * TAU * 1.3 + seed;
        const s = Math.sin(ph);
        P.set(legs[0], 0, 0, 0.45 * s);
        P.set(legs[1], 0, 0, -0.45 * s);
        P.set(arms[0], 0, 0, -0.5 * s);
        P.set(arms[1], 0, 0, 0.5 * s);
        P.set(torso, 0.06 * s, 0, -0.1);
        c.lift += 0.15 * Math.abs(Math.cos(ph));
      } else {
        const b = Math.sin(time * 1.2 + seed);
        P.set(torso, 0, 0, 0.04 * b);
        P.set(head, 0, 0.12 * Math.sin(time * 0.4 + seed), 0.05 * b);
        P.set(arms[0], 0, 0, -0.04 * b);
        P.set(arms[1], 0, 0, -0.04 * b);
      }
      glow.emissiveIntensity = gi;
      P.apply(c.k);
    },
  };
};

const buildToad: Builder = (k, m, u) => {
  const P = new Poser();
  const seed = hash(u.id) * TAU;
  const skin = k.std(0xb9a83a, { metal: 0.25, rough: 0.55 });
  const back = k.std(0x8f9a2e, { metal: 0.2, rough: 0.6 });
  const belly = k.std(0xf2dc8c);
  const jade = k.std(0x2fbf8f, { e: 0x0b5a3c, ei: 0.5, rough: 0.35 });
  const coinM = k.own(0x3fd19a, { e: 0x1f8f62, ei: 0.6, rough: 0.3 });
  const gold = k.std(0xe8c547, { metal: 0.6, rough: 0.35 });
  const dark = k.std(0x1b140c);
  const body = grp(m, 0, 0, 0);
  const torso = grp(body, 0, 1.4, 0);
  mk(torso, sph(1, 12, 9), skin, [0, 0, 0], undefined, [2.1, 1.35, 1.9]);
  mk(torso, sph(1, 10, 6), back, [-0.25, 0.38, 0], undefined, [1.75, 0.95, 1.55]);
  mk(torso, sph(1, 10, 8), belly, [0.75, -0.3, 0], undefined, [1.35, 0.95, 1.45]);
  const spots = new THREE.InstancedMesh(sph(0.25, 6, 4), jade, 9);
  const mt = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pos = new THREE.Vector3();
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.3;
    const rr = 0.55 + 0.45 * hash(i + 3);
    pos.set(-0.35 + Math.cos(a) * rr * 1.1, 1.22 - rr * 0.25, Math.sin(a) * rr * 1.2);
    sc.set(1 + 0.4 * hash(i), 0.35, 1 + 0.4 * hash(i + 1));
    mt.compose(pos, q, sc);
    spots.setMatrixAt(i, mt);
  }
  spots.castShadow = false;
  torso.add(spots);
  k.inst.push(spots);
  // eyes
  for (const z of [-0.78, 0.78]) {
    mk(torso, sph(0.4, 8, 6), k.std(0xf2c94a, { e: 0x6a4a00, ei: 0.7, rough: 0.4 }), [1.05, 1.0, z]);
    mk(torso, box(0.1, 0.1, 0.3), dark, [1.42, 1.06, z * 1.06], [0, z > 0 ? 0.4 : -0.4, 0], undefined, false);
  }
  mk(torso, oct(0.22), jade, [0.6, 1.35, 0], undefined, [1, 1.4, 1]); // forehead jewel
  mk(torso, box(0.12, 0.08, 1.7), dark, [1.98, 0.05, 0], undefined, undefined, false); // mouth line
  // jade coin
  const coin = grp(torso, 2.1, -0.1, 0);
  mk(coin, cyl(0.75, 0.75, 0.18, 12), coinM, [0, 0, 0], [0, 0, PI / 2]);
  mk(coin, tor(0.75, 0.07, 4, 16), gold, [0, 0, 0], [0, PI / 2, 0]);
  mk(coin, box(0.2, 0.3, 0.3), dark, [0, 0, 0], undefined, undefined, false);
  // throat sac
  const throat = keep(mk(torso, sph(0.6, 8, 6), belly, [1.5, -0.7, 0], undefined, [1, 0.8, 1.2]));
  // legs
  const legs: THREE.Group[] = [];
  for (const z of [-1, 1]) {
    const f = grp(body, 1.1, 1.0, z * 1.15);
    mk(f, cyl(0.22, 0.18, 1.0, 6), skin, [0.05, -0.5, z * 0.1], [z * 0.2, 0, -0.1]);
    mk(f, box(0.55, 0.12, 0.5), skin, [0.25, -0.95, z * 0.15]);
    legs.push(f);
    const b = grp(body, -0.9, 0.85, z * 1.45);
    mk(b, sph(0.7, 8, 6), skin, [0, 0, 0], undefined, [1.3, 0.85, 0.75]);
    mk(b, box(0.9, 0.14, 0.55), skin, [0.45, -0.75, z * 0.1]);
    legs.push(b);
  }
  P.reg(torso, coin, ...legs);
  let squash = 1;
  return {
    height: 3.9,
    ringR: 2.4,
    update(u, dt, time, c) {
      P.clear();
      const t = u.animT;
      let puff = 1 + 0.35 * Math.max(0, Math.sin(time * 2.4 + seed));
      let glowI = 0.6;
      let sq = 1;
      torso.position.x = 0;
      if (!u.alive) {
        puff = 1;
        glowI = 0;
      } else if (u.anim === 'run' || u.anim === 'dodge') {
        const ph = time * PI * 1.8 + seed;
        const h = Math.abs(Math.sin(ph));
        c.lift += 0.7 * h;
        sq = 1 + 0.12 * (h - 0.5);
        P.set(torso, 0, 0, -0.18 * Math.cos(ph));
        P.set(legs[1], 0, 0, -0.6 * h);
        P.set(legs[3], 0, 0, -0.6 * h);
        puff = 1;
      } else if (u.anim === 'attack') {
        const p = t / 0.45;
        const l = bump(seg(p, 0.15, 0.8));
        torso.position.x = 0.6 * l;
        P.set(torso, 0, 0, -0.2 * l);
        P.set(coin, 0, 0, 0);
        glowI = 0.6 + 2.5 * l;
        puff = 1;
      } else if (u.anim === 'cast' || u.anim === 'ult') {
        const p = t / 0.9;
        c.lift += 2.6 * bump(seg(p, 0.1, 0.8));
        sq = 1 - 0.25 * bump(seg(p, 0, 0.12)) - 0.3 * bump(seg(p, 0.78, 1));
        P.set(legs[1], 0, 0, -0.9 * bump(seg(p, 0.1, 0.8)));
        P.set(legs[3], 0, 0, -0.9 * bump(seg(p, 0.1, 0.8)));
        glowI = 0.6 + 2 * bump(p);
        puff = 1.3;
      } else {
        P.set(torso, 0, 0, 0.02 * Math.sin(time * 1.2 + seed));
      }
      squash += (sq - squash) * Math.min(1, dt * 20);
      torso.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      throat.scale.set(puff, 0.8 * puff, 1.2 * puff);
      coinM.emissiveIntensity = glowI;
      P.apply(c.k);
    },
  };
};

// ------------------------------------------------------------------ minions
const buildPuppet: Builder = (k, m, u) => {
  const P = new Poser();
  const seed = hash(u.id) * TAU;
  const tc = teamCol(u.team);
  const paper = k.std(0xf4f0e6);
  const paperS = k.std(0xdcd5c4);
  const red = k.std(0xd32f2f, { e: 0x6a0000, ei: 0.5 });
  const ink = k.std(0x1a1a1a);
  const team = k.std(tc, { e: tc, ei: 0.25 });
  // pdm.24: team must read on the body, not only on a 15 px hat: tunic + hat in a mid-value team colour
  const tunic = k.std(u.team === 0 ? 0x2b4a86 : u.team === 1 ? 0x8a2228 : 0x8a7a50, { e: tc, ei: 0.1 }); // pdm.122: minion torso matched the hero robe (dE ~10); team stays on hat + spear
  const hips = grp(m, 0, 0.62, 0);
  const legs: THREE.Group[] = [];
  for (const z of [-0.1, 0.1]) {
    const l = grp(hips, 0, 0, z);
    mk(l, box(0.11, 0.6, 0.12), ink, [0, -0.3, 0]); // pdm.53: dark trousers read on the bridge stone
    legs.push(l);
  }
  const torso = grp(hips);
  mk(torso, box(0.3, 0.56, 0.5), tunic, [0, 0.3, 0]); // pdm.53: team colour on the body
  mk(torso, box(0.22, 0.08, 0.5), paper, [0, 0.06, 0]);
  const head = grp(torso, 0, 0.6, 0);
  mk(head, box(0.28, 0.3, 0.3), paper, [0, 0.16, 0]);
  mk(head, box(0.012, 0.44, 0.12), red, [0.145, 0.08, 0], undefined, undefined, false);
  mk(head, box(0.016, 0.3, 0.035), ink, [0.152, 0.08, 0], undefined, undefined, false);
  mk(head, cone(0.24, 0.26, 8), tunic, [0, 0.42, 0]); // pdm.53: was a 1 m parasol hiding the soldier
  const arms: THREE.Group[] = [];
  for (const z of [-0.3, 0.3]) {
    const a = grp(torso, 0, 0.52, z);
    mk(a, box(0.09, 0.5, 0.1), paperS, [0, -0.24, 0]);
    arms.push(a);
  }
  const spear = grp(arms[1], 0, -0.48, 0);
  spear.rotation.z = -1.2;
  mk(spear, cyl(0.05, 0.05, 1.4, 5), k.std(0x3a2a1a), [0, 0.4, 0]); // pdm.53: was hero-length
  mk(spear, cone(0.12, 0.3, 4), tunic, [0, 1.25, 0]);
  P.reg(torso, head, ...legs, ...arms);
  return {
    height: 1.8,
    ringR: 0.7,
    update(u, dt, time, c) {
      P.clear();
      const t = u.animT;
      if (!u.alive) {
        P.set(head, 0, 0, 0.4);
      } else if (u.anim === 'run' || u.anim === 'dodge') {
        const ph = time * PI * 2.6 + seed;
        const s = Math.sin(ph * 2);
        c.lift += 0.22 * Math.abs(Math.sin(ph));
        P.set(legs[0], 0, 0, 0.45 * s);
        P.set(legs[1], 0, 0, -0.45 * s);
        P.set(arms[0], 0, 0, -0.5 * s);
        P.set(arms[1], 0, 0, 0.2);
        P.set(torso, 0.08 * Math.sin(ph), 0, -0.15);
      } else if (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult') {
        const p = t / 0.35;
        const thrust = p < 0.35 ? -0.5 : lerp(-0.5, 0.5, eo(seg(p, 0.35, 0.6)));
        P.set(arms[1], 0, 0, thrust);
        P.set(torso, 0, 0.2, p < 0.35 ? 0.1 : -0.3);
        P.set(legs[0], 0, 0, 0.4);
        P.set(legs[1], 0, 0, -0.3);
      } else {
        const b = Math.sin(time * 2 + seed);
        P.set(torso, 0.04 * b, 0, 0.02 * b);
        P.set(head, 0.06 * Math.sin(time * 1.3 + seed), 0, 0);
      }
      P.apply(c.k);
    },
  };
};

const buildLantern: Builder = (k, m, u) => {
  const P = new Poser();
  const seed = hash(u.id) * TAU;
  const tint = u.team === 0 ? 0x8fd0ff : u.team === 1 ? 0xff8a7a : 0xffe0a0;
  const tc = teamCol(u.team);
  void tint;
  const paper = k.own(0xff9a3c, { e: 0xff7a1a, ei: 0.4, op: 0.9 }); // warm lantern orb (pdm.24)
  const wood = k.std(0x5a2a1a);

  const flame = k.basic(0xffd24a);
  const streamM = k.std(tc, { ds: true, e: tc, ei: 0.3 });
  const hover = grp(m, 0, 1.05, 0); // pdm.53: hero-height orb read as loot
  const lant = grp(hover);
  mk(lant, sph(0.5, 10, 8), paper, [0, 0, 0], undefined, [0.8, 0.92, 0.8]);
  mk(lant, cyl(0.42, 0.42, 0.3, 12), streamM, [0, 0, 0], undefined, undefined, false); // team band (r3); pdm.53 ~40% team
  mk(lant, cyl(0.21, 0.29, 0.2, 8), streamM, [0, 0.5, 0]);
  mk(lant, cyl(0.29, 0.21, 0.2, 8), streamM, [0, -0.5, 0]);
  mk(lant, tor(0.09, 0.025, 3, 8), wood, [0, 0.6, 0], undefined, undefined, false);
  const fl = keep(mk(lant, oct(0.17), flame, [0, -0.08, 0], undefined, [1, 1.7, 1], false));
  const eyeM = k.std(0x2a1410);
  mk(lant, box(0.04, 0.1, 0.07), eyeM, [0.39, 0.1, -0.14], undefined, undefined, false);
  mk(lant, box(0.04, 0.1, 0.07), eyeM, [0.39, 0.1, 0.14], undefined, undefined, false);
  const tails: THREE.Group[] = [];
  let parent: THREE.Object3D = lant;
  let y = -0.66;
  for (let i = 0; i < 3; i++) {
    const g = grp(parent, 0, y, 0);
    mk(g, box(0.02, 0.3, 0.12 - i * 0.025), streamM, [0, -0.15, 0], undefined, undefined, false);
    tails.push(g);
    parent = g;
    y = -0.3;
  }
  P.reg(lant, ...tails);
  let hy = 1.05;
  return {
    height: 1.9,
    ringR: 0.7,
    update(u, dt, time, c) {
      P.clear();
      const t = u.animT;
      let ei = 0.4 + 0.12 * Math.sin(time * 17 + seed) + 0.06 * Math.sin(time * 29 + seed * 2);
      lant.position.x = 0;
      const moving = u.anim === 'run' || u.anim === 'dodge';
      for (let i = 0; i < 3; i++) P.set(tails[i], 0.2 * Math.sin(time * 3 + i + seed), 0, (moving ? -0.45 : 0) + 0.3 * Math.sin(time * 4 - i * 0.9 + seed));
      if (!u.alive) ei = 0;
      else if (u.anim === 'attack' || u.anim === 'cast' || u.anim === 'ult') {
        const p = t / 0.35;
        lant.position.x = -0.25 * bump(seg(p, 0.3, 1));
        ei += 1.6 * bump(seg(p, 0, 0.6));
        P.set(lant, 0, 0, 0.3 * bump(seg(p, 0.3, 1)));
      } else if (moving) P.set(lant, 0, 0, -0.2);
      else P.set(lant, 0.08 * Math.sin(time * 1.4 + seed), 0, 0.06 * Math.sin(time * 1.1 + seed));
      const tgt = u.alive ? 1.05 + 0.1 * Math.sin(time * 2 + seed) : 0.4;
      hy += (tgt - hy) * Math.min(1, dt * (u.alive ? 10 : 4));
      hover.position.y = hy;
      paper.emissiveIntensity = Math.max(0, ei);
      fl.visible = u.alive;
      fl.scale.set(1, 1.6 + 0.35 * Math.sin(time * 19 + seed), 1);
      P.apply(c.k);
    },
  };
};

// ------------------------------------------------------------------ structures
const TOWER_VIS = 0.88;
const buildTower: Builder = (k, m, u) => {
  const team = u.team;
  const orbC = teamCol(team);
  const roofC = ROOF_COL[team] ?? ROOF_COL[2];
  const stone = k.std(0x8f8b83);
  const stoneD = k.std(0x6e6a64);
  const wood = k.own(0x7a3b22);
  const beam = k.std(0xc08040); // zjn r3: stays shared (charring it as an own material cost a 7th draw per tower)
  const gold = k.std(0xe0b347, { metal: 0.55, rough: 0.35, e: 0x3a2800, ei: 0.4 });
  const roof = k.own(roofC, { ds: true, rough: 0.6 });
  { // pdm.70: radial tile ridges (+6% / -12%) so the glazed roof is not one smooth plastic sheet; 0 draws
    const prev = roof.onBeforeCompile;
    roof.onBeforeCompile = (sh, r) => {
      prev.call(roof, sh, r);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRfL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRfL = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRfL;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          { float ra = atan(vRfL.z, vRfL.x) * 5.0930 /* r1: 32 ridges */; float st = abs(fract(ra) - .5) * 2.; float fade = 1. - smoothstep(.09, .125, fwidth(ra)); /* r2: ridges under 8 px read as pleats */
            float aw = fwidth(ra) * 2.; diffuseColor.rgb *= mix(1.0, mix(1.0, .80, smoothstep(.45 - aw, .75 + aw, st)), fade);
            float rr = length(vRfL.xz) * cos(mod(atan(vRfL.z, vRfL.x) + 0.3927, 0.7854) - 0.3927) / 0.32; /* pdm.126: octagon distance (radial rings made a moire target on the 8-sided hip roof) */ float cr = abs(fract(rr) - .5) * 2.; float cw = fwidth(rr) * 2.;
            diffuseColor.rgb *= mix(1.0, mix(1., .84, smoothstep(.5 - cw, .85 + cw, cr)), 1. - smoothstep(.09, .125, fwidth(rr))); /* r2: tile courses along the slope */ }`)
        .replace('#include <opaque_fragment>', `outgoingLight = mix(vec3(dot(outgoingLight, vec3(.2126, .7152, .0722))), outgoingLight, .75); /* pdm.72 r1/r2 (.45 read as grey plastic): sky fill tinted roofs team-blue */
          #include <opaque_fragment>`);
    };
    const pk = roof.customProgramCacheKey.bind(roof);
    roof.customProgramCacheKey = () => pk() + '_roofTiles';
  }
  roof.flatShading = false; // zjn r3: GLB roofs carry smooth-sweep normals with sharp hips; flat shading made the facets crumple
  const roofDarkBase = new THREE.Color([0x173c78, 0x781c18][team] ?? 0x2e2622); // pdm.72 r2: dark team-lacquer eaves (L ~.12, well under unit value)
  const roofD = k.own(roofDarkBase.getHex(), { rough: 0.7 });
  const orbHex = team === 1 ? 0xff2a2a : team === 0 ? 0x1e6cff : orbC; // pdm.72 r1/r2: saturated team orbs (glow pushed red to orange, blue to pale cyan)
  const orbEi = team === 1 ? 0.45 : team === 0 ? 0.32 : 1; // r1: blue .9 drove the clip (lane 1665 px) // pdm.125: the lit base colour clipped, not the emissive // pdm.123 r1: red clipped 254, blue 253 (the per-frame pulse overrides ei)
  const orbM = k.own(team === 1 ? 0x8c1a1a : team === 0 ? 0x0e3a9a : orbHex, { e: orbHex, ei: 1.5 }); // pdm.123 r2: full-value base clipped under sun // pdm.123: orb L253 S.76 was the frame's focal point, not the hero
  orbM.name = 'AA_Orb';
  // pdm.125 r3: flat plastic ball (blue SD 10.7). Facing-ratio emissive: hot core, cool rim, so it reads as a light, not a bead
  orbM.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(.45, 1.3, pow(abs(dot(normal, normalize(vViewPosition))), 2.0));'); };
  orbM.customProgramCacheKey = () => 'orbCore';
  const haloM = k.ownBasic(team === 1 ? 0xff2a2a : orbC, { op: 0.18, add: true }); // pdm.125: halo sat on the orb
  haloM.name = 'AA_Halo'; // r1: .16 -> .30, the orb carries the team read now
  const roofBase = new THREE.Color(roofC);
  const woodBase = new THREE.Color(0x7a3b22);
  const charred = new THREE.Color(0x2a2522);
  const tiers: THREE.Object3D[] = [];
  const baseY: number[] = [];
  const rubble: THREE.Object3D[] = [];
  let orb: THREE.Object3D;
  let halo: THREE.Object3D;
  let height: number;
  const glb = modelClone('pagoda');
  if (glb) {
    // Blender-built pagoda (art/build_pagoda.py): re-skin by material name, find parts by node name
    const byRole: Record<string, THREE.Material> = {
      AA_Stone: stone, AA_StoneDark: stoneD, AA_Wood: wood, AA_Beam: beam,
      AA_Gold: gold, AA_Roof: roof, AA_RoofDark: roofD, AA_Orb: orbM, AA_Halo: haloM,
    };
    glb.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh) return;
      const name = (me.material as THREE.Material).name;
      me.material = byRole[name] ?? stone;
      me.castShadow = name !== 'AA_Orb' && name !== 'AA_Halo';
      me.receiveShadow = false;
    });
    m.add(glb);
    for (let i = 0; i < 3; i++) {
      const t = glb.getObjectByName(`Tier${i}`)!;
      tiers.push(t);
      baseY.push(t.position.y);
    }
    orb = glb.getObjectByName('Orb')!;
    halo = glb.getObjectByName('Halo')!;
    for (let i = 0; ; i++) {
      const r = glb.getObjectByName(`Rubble_${i}`);
      if (!r) break;
      r.visible = false;
      rubble.push(r);
    }
    height = baseY[2] + orb.position.y + 0.55; // just above the orb, as in the procedural model
  } else {
    mk(m, cyl(2.7, 2.9, 0.35, 8), stoneD, [0, 0.175, 0]);
    mk(m, cyl(2.15, 2.35, 0.9, 8), stone, [0, 0.8, 0]);
    const W = [1.35, 1.1, 0.85];
    const Hh = [1.7, 1.45, 1.25];
    const R = [2.5, 2.05, 1.65];
    let y = 1.25;
    for (let i = 0; i < 3; i++) {
      const tg = grp(m, 0, y, 0);
      tiers.push(tg);
      baseY.push(y);
      mk(tg, cyl(W[i] * 0.95, W[i], Hh[i], 8), wood, [0, Hh[i] / 2, 0]);
      mk(tg, cyl(W[i] * 1.06, W[i] * 1.06, 0.14, 8), beam, [0, Hh[i] - 0.12, 0]);
      if (i === 0) {
        for (let j = 0; j < 4; j++) {
          const a = PI / 4 + (j * PI) / 2;
          mk(tg, cyl(0.13, 0.15, Hh[0], 6), beam, [Math.cos(a) * (W[0] + 0.12), Hh[0] / 2, Math.sin(a) * (W[0] + 0.12)]);
        }
      }
      mk(tg, roofGeo(R[i]), roof, [0, Hh[i] - 0.05, 0]);
      y += Hh[i] + 0.4;
    }
    // finial + orb on the top tier
    const top = tiers[2];
    const fy = Hh[2] + 0.75;
    mk(top, cyl(0.05, 0.09, 1.3, 6), gold, [0, fy + 0.55, 0]);
    mk(top, cyl(0.28, 0.28, 0.07, 8), gold, [0, fy + 0.25, 0]);
    mk(top, cyl(0.2, 0.2, 0.06, 8), gold, [0, fy + 0.6, 0]);
    mk(top, sph(0.18, 8, 6), gold, [0, fy + 1.2, 0]);
    orb = keep(mk(top, ico(0.45, 1), orbM, [0, fy + 1.75, 0], undefined, undefined, false));
    halo = keep(mk(top, ico(0.75, 1), haloM, [0, fy + 1.75, 0], undefined, undefined, false));
    height = baseY[2] + fy + 2.3;
    // rubble (shown when destroyed)
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + 0.4;
      const r = 2.4 + hash(i + 11) * 1.0;
      const rb = keep(mk(m, dod(0.35 + hash(i + 2) * 0.3), i % 2 ? stone : stoneD, [Math.cos(a) * r, 0.2, Math.sin(a) * r], [hash(i) * 3, hash(i + 1) * 3, 0]));
      rb.visible = false;
      rubble.push(rb);
    }
  }
  const tmp = new THREE.Color();
  m.scale.setScalar(TOWER_VIS); // pdm.62 r1: with HERO_VIS 1.3 -> hero:tower ~1:3 (was 1:5.5); footprint/sim unchanged
  return {
    height: height * TOWER_VIS,
    ringR: 2.4,
    structure: true,
    update(u, dt, time, c) {
      const e = u.alive ? 0 : eo(cl(c.deadT / 1.0));
      // collapse
      // pdm.26 critic: the ruin must sit at ~1/3 of standing height and read charred, not as a squat pagoda
      tiers[2].position.set(1.4 * e, baseY[2] - (baseY[2] - 0.9) * e, 0.5 * e);
      tiers[2].rotation.set(0.5 * e, 0.2 * e, 1.25 * e); // spire knocked over
      tiers[1].position.set(0.35 * e, baseY[1] - (baseY[1] - 0.5) * e, -0.15 * e);
      tiers[1].rotation.set(-0.25 * e, 0, -0.45 * e);
      tiers[1].scale.set(1, 1 - 0.45 * e, 1);
      tiers[0].position.set(0, baseY[0] - 1.0 * e, 0);
      tiers[0].rotation.set(0.08 * e, 0, 0.12 * e);
      tiers[0].scale.set(1, 1 - 0.4 * e, 1);
      roof.color.copy(tmp.copy(roofBase).lerp(charred, 0.6 * e)); // zjn critic r2: ruin keeps a burnt team colour
      roofD.color.copy(tmp.copy(roofDarkBase).lerp(charred, 0.6 * e));
      wood.color.copy(tmp.copy(woodBase).lerp(charred, 0.85 * e));
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      orbM.emissiveIntensity = (LOW_TIER ? 0.35 + 0.1 * pulse : 0.85 + 0.25 * pulse) * (1 - e) * orbEi; // cap 1.1 (critic #5, r2 #5: still a white blob at 1.5)
      orb.scale.setScalar(1.6 * (1 + 0.08 * pulse) * (1 - 0.6 * e)); // pdm.72 r3: wide-frame team cue 150-400 px, target 600
      halo.visible = e < 0.5;
      halo.scale.setScalar(1 + 0.15 * pulse); // pdm.125 r3: 1.6x read as a faceted glass bubble; reverted
      k.setOpacity(haloM, (LOW_TIER ? 0.1 : team === 1 ? 0.10 : 0.18) * (1 - e));
      if (!u.alive) orbM.color.setHex(0x333333);
      else orbM.color.setHex(team === 1 ? 0x8c1a1a : team === 0 ? 0x0e3a9a : orbHex); // pdm.125: full-value lit base clipped (p95 255); glow via emissive
      for (let i = 0; i < rubble.length; i++) {
        rubble[i].visible = e > 0.01;
        rubble[i].scale.setScalar(eo(seg(e, i * 0.06, 0.6 + i * 0.05)));
      }
    },
  };
};

const buildCore: Builder = (k, m, u) => {
  const tc = teamCol(u.team);
  const light = new THREE.Color(tc).lerp(new THREE.Color(0xffffff), 0.2).getHex();
  const lightC = new THREE.Color(light);
  const deadC = new THREE.Color(0x5a5a62);
  const s1 = k.std(0x8b867c);
  const s2 = k.std(0xa8a397);
  const s3 = k.std(0xc4beb1);
  const inlayM = k.own(tc, { e: tc, ei: 1.4 });
  const glb = modelClone('core');
  if (glb) {
    // Blender altar (art/build_core.py): static stonework, re-skinned by material name and tagged
    // for the static bake; crystal, rings and shards below stay in code
    const byRole: Record<string, THREE.Material> = {
      AA_Stone: k.std(0x3c362c), AA_StoneLight: k.std(0x524b3e), AA_StoneDark: k.std(0x221e19), // r2 // r1: deck rendered .55 = plaza // pdm.76: plinth L .63-.68 = plaza .66 (no hierarchy): dark bronze-stone
      AA_Inlay: inlayM, AA_Gold: k.std(0xe0b347, { metal: 0.35, rough: 0.55, e: 0x3a2800, ei: 0.4 }), // pdm.76 r2: lotus highlight out-shone the crystal
      AA_Jade: k.std(0x2f7a62, { rough: 0.4 }), // pdm.76: mint dome L .77 was the brightest part, not the crystal
    };
    glb.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh) return;
      const name = (me.material as THREE.Material).name;
      me.material = byRole[name] ?? byRole.AA_Stone;
      me.castShadow = name !== 'AA_Inlay';
      me.receiveShadow = false;
      me.userData.mk = true;
    });
    m.add(glb);
  } else {
    mk(m, cyl(3.6, 3.75, 0.4, 8), s1, [0, 0.2, 0], [0, PI / 8, 0]);
    mk(m, cyl(3.0, 3.15, 0.4, 8), s2, [0, 0.6, 0], [0, PI / 8, 0]);
    mk(m, cyl(2.3, 2.45, 0.4, 8), s3, [0, 1.0, 0], [0, PI / 8, 0]);
    mk(m, tor(1.85, 0.07, 3, 32), inlayM, [0, 1.21, 0], [PI / 2, 0, 0], undefined, false);
    for (let j = 0; j < 4; j++) {
      const a = PI / 4 + (j * PI) / 2;
      const x = Math.cos(a) * 3.05;
      const z = Math.sin(a) * 3.05;
      mk(m, box(0.45, 1.5, 0.45), s1, [x, 1.55, z], [0, -a, 0]);
      mk(m, oct(0.26), inlayM, [x, 2.55, z], undefined, undefined, false);
    }
  }
  const cg = grp(m, 0, 3.7, 0);
  const inlayBase = inlayM.color.clone();
  const crystM = k.own(new THREE.Color(tc).offsetHSL(0, 0.25, 0).multiplyScalar(0.3).getHex(), { e: tc, ei: 0.6, rough: 0.35, metal: 0.1 }); // pdm.128 r3: S .49, push chroma // pdm.128: full-value lit base washed it to S .31
  // pdm.76: crystal 1.5x taller, emissive gradient core -> tips (was one flat colour, L SD .05)
  crystM.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCp = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCp;') // r1: per-vertex length was 1.0 on all 6 tips (flat .35)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(1.2, .45, smoothstep(.45, 1.0, length(vCp) / 1.15)); // r3: 4.0 core = 2.7% white blob, tips .60');
  };
  crystM.customProgramCacheKey = () => 'coreCrystal';
  const crystal = keep(mk(cg, oct(1.15), crystM, [0, 0, 0], undefined, [1.1, 2.1, 1.1]));
  // pdm.76: slow vertical light shaft in the team colour (additive, fades to black at the top): +1 draw
  const shaftG = new THREE.CylinderGeometry(0.75, 1.0, 9, 12, 2, true); // r0: 16 m reached the camera: the open tube filled the screen as haze
  // r1: normal blend in the team colour with an alpha fade (additive turned blue teal and red tan over grass),
  // front faces only with a soft view-facing edge (read as a flat tube), starting above the crystal tip
  { const pp = shaftG.attributes.position, cc = new Float32Array(pp.count * 4), sc = new THREE.Color(tc);
    for (let v = 0; v < pp.count; v++) { const f = (1 - (pp.getY(v) + 4.5) / 9) ** 2; cc[v * 4] = sc.r; cc[v * 4 + 1] = sc.g; cc[v * 4 + 2] = sc.b; cc[v * 4 + 3] = f; }
    shaftG.setAttribute('color', new THREE.BufferAttribute(cc, 4)); }
  const shaftM = k.ownBasic(0xffffff, { op: 0.16 });
  shaftM.vertexColors = true;
  shaftM.depthWrite = false;
  shaftM.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vShE;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvShE = abs(normalize(normalMatrix * normal).z);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vShE;').replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= vShE * vShE;');
  };
  shaftM.customProgramCacheKey = () => 'coreShaft';
  const shaft = keep(mk(m, shaftG, shaftM, [0, 6.1 + 4.5, 0], undefined, undefined, false));
  const ringM = k.own(light, { e: tc, ei: 0.9 });
  const rg1 = grp(m, 0, 3.7, 0);
  const rg2 = grp(m, 0, 3.7, 0);
  const r1 = keep(mk(rg1, tor(2.0, 0.05, 3, 40), ringM, [0, 0, 0], [PI / 2 + 0.35, 0, 0], undefined, false));
  const r2 = keep(mk(rg2, tor(2.35, 0.04, 3, 40), ringM, [0, 0, 0], [PI / 2 - 0.5, 0, 0], undefined, false));
  // shards (shown when destroyed)
  const shardM = k.own(tc, { rough: 0.4 });
  const shards: THREE.Mesh[] = [];
  const vel: [number, number, number][] = [];
  for (let i = 0; i < 9; i++) {
    const sh = keep(mk(m, tet(0.35 + hash(i + 4) * 0.25), shardM, [0, 3.7, 0], undefined, [1, 1.6, 1]));
    sh.visible = false;
    shards.push(sh);
    const a = (i / 9) * TAU + hash(i) * 0.5;
    const sp = 1.3 + hash(i + 7) * 1.6;
    vel.push([Math.cos(a) * sp, 3 + hash(i + 9) * 3, Math.sin(a) * sp]);
  }
  return {
    height: 6.6,
    ringR: 3.6,
    structure: true,
    update(u, dt, time, c) {
      const dead = !u.alive;
      crystal.visible = !dead;
      if (dead) shaft.visible = false;
      const e = dead ? eo(cl(c.deadT / 1.2)) : 0;
      inlayM.emissiveIntensity = 0.8 * (1 - e) + 0.2 * Math.sin(time * 2) * (1 - e); // r2: near-white gems out-shone the crystal
      inlayM.color.copy(inlayBase).lerp(deadC, 0.85 * e); // pdm.31 critic: gems still read live on the fallen core
      ringM.emissiveIntensity = 0.5 * (1 - e);
      ringM.color.copy(lightC).lerp(deadC, e);
      if (!dead) {
        cg.position.y = 3.7 + 0.25 * Math.sin(time * 1.3);
        shaft.visible = true; shaftM.opacity = 0.60 + 0.06 * Math.sin(time * 0.9); // r3: +.015-.05 L, right edge 1.6:1 // r2: .16 x n.z^2 left alpha ~.04 (invisible)
        crystal.rotation.y = time * 0.5;
        crystM.emissiveIntensity = 0.75 + 0.15 * Math.sin(time * 2.2); // r2: core p90 .81 vs .90
        rg1.position.y = cg.position.y;
        rg2.position.y = cg.position.y;
        rg1.rotation.y = time * 0.7;
        rg2.rotation.y = -time * 0.5;
        r1.rotation.z = time * 0.3;
        r2.rotation.z = -time * 0.4;
        for (const s of shards) s.visible = false;
      } else {
        const t = c.deadT;
        // rings drop onto the altar
        const fall = eo(cl(t / 0.8));
        rg1.position.y = lerp(3.7, 1.3, fall);
        rg2.position.y = lerp(3.7, 1.25, fall);
        r1.rotation.x = lerp(PI / 2 + 0.35, PI / 2, fall);
        r2.rotation.x = lerp(PI / 2 - 0.5, PI / 2, fall);
        for (let i = 0; i < shards.length; i++) {
          const s = shards[i];
          s.visible = true;
          const [vx, vy, vz] = vel[i];
          // find landing time
          let x = vx * t;
          let z = vz * t;
          const floorY = Math.hypot(x, z) < 2.3 ? 1.35 : 0.25;
          let yy = 3.7 + vy * t - 9.8 * t * t * 0.5;
          if (yy <= floorY) {
            const tl = (vy + Math.sqrt(vy * vy + 2 * 9.8 * (3.7 - floorY))) / 9.8;
            x = vx * tl;
            z = vz * tl;
            yy = floorY;
            s.rotation.set(hash(i) * 3, hash(i + 1) * 3, PI / 2 + hash(i + 2));
          } else {
            s.rotation.set(t * 6 + i, t * 4, t * 5);
          }
          s.position.set(x, yy, z);
        }
      }
    },
    reset() {
      for (const s of shards) s.visible = false;
    },
  };
};

// ------------------------------------------------------------------ status visuals
class StatusFx {
  private stars: THREE.Group | null = null;
  private shield: THREE.Mesh | null = null;
  private shieldM: THREE.Material | null = null;
  private slow: THREE.Mesh | null = null;
  private vine: THREE.Group | null = null;
  private qi: THREE.Mesh | null = null;
  private qiM: THREE.Material | null = null;
  constructor(
    private k: Kit,
    private feet: THREE.Object3D,
    private top: THREE.Object3D,
    private r: number,
    private h: number,
  ) {}

  update(u: Unit, time: number) {
    let stun = false;
    let shield = false;
    let slow = false;
    let root = false;
    let qi = false;
    if (u.alive) {
      for (const s of u.statuses) {
        if (s.type === 'stun') stun = true;
        else if (s.type === 'shield') shield = true;
        else if (s.type === 'slow') slow = true;
        else if (s.type === 'root') root = true;
        else if (s.type === 'dragonqi') qi = true;
      }
    }
    if (stun) {
      if (!this.stars) {
        this.stars = grp(this.top, 0, this.h + 0.35, 0);
        const m = this.k.basic(0xffe14d);
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * TAU;
          mk(this.stars, starGeo(), m, [Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45], [-0.9, 0, 0], 1.2, false);
        }
      }
      this.stars.visible = true;
      this.stars.rotation.y = time * 4;
      this.stars.position.y = this.h + 0.35 + 0.08 * Math.sin(time * 6);
    } else if (this.stars) this.stars.visible = false;

    if (shield) {
      if (!this.shield) {
        this.shieldM = this.k.ownBasic(0xb8923a, { op: 0.14, add: true });
        const rr = Math.max(0.9, this.h * 0.52); // pdm.62: x0.75 (shield bubble was 2x the hero's height)
        this.shield = mk(this.top, ico(1, 2), this.shieldM, [0, this.h * 0.5, 0], undefined, [rr, rr * 1.05, rr], false);
      }
      this.shield.visible = true;
      const rr = Math.max(0.9, this.h * 0.52) * (1 + 0.04 * Math.sin(time * 5));
      this.shield.scale.set(rr, rr * 1.05, rr);
      if (this.shieldM) this.k.setOpacity(this.shieldM, 0.1 + 0.05 * Math.sin(time * 5));
    } else if (this.shield) this.shield.visible = false;

    if (slow) {
      if (!this.slow) this.slow = mk(this.feet, ringG(0.52, 0.7) /* pdm.57 r2: inside the contact disc, the team ring stays clear */, this.k.basic(0x8fdcff, { op: 0.55, add: true }), [0, 0.06, 0], undefined, this.r * 1.05, false);
      this.slow.visible = true;
      this.slow.rotation.y = time * 0.8;
    } else if (this.slow) this.slow.visible = false;

    if (root) {
      if (!this.vine) {
        this.vine = grp(this.feet, 0, 0.08, 0);
        this.vine.scale.setScalar(this.r * 0.9);
        const vm = this.k.std(0x3fae4a, { e: 0x0f4a14, ei: 0.6 });
        mk(this.vine, tor(1, 0.07, 4, 20), vm, [0, 0, 0], [PI / 2, 0, 0], undefined, false);
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU + 0.4;
          mk(this.vine, cone(0.09, 0.4, 4), vm, [Math.cos(a), 0.15, Math.sin(a)], [Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5], undefined, false);
        }
      }
      this.vine.visible = true;
    } else if (this.vine) this.vine.visible = false;

    if (qi) {
      if (!this.qi) {
        this.qiM = this.k.ownBasic(0xffa726, { op: 0.6, add: true });
        this.qi = mk(this.feet, ringG(0.6, 1), this.qiM, [0, 0.05, 0], undefined, this.r * 1.15, false);
      }
      this.qi.visible = true;
      const f = 0.5 + 0.5 * Math.sin(time * 9) * Math.sin(time * 5.3);
      this.qi.scale.setScalar(this.r * (1.1 + 0.08 * f));
      this.qi.rotation.y = -time * 1.5;
      if (this.qiM) this.k.setOpacity(this.qiM, 0.35 + 0.35 * f);
    } else if (this.qi) this.qi.visible = false;
  }
}

// ------------------------------------------------------------------ view
const HERO_BUILDERS: Record<HeroId, Builder> = { yun: buildYun, lei: buildLei, shi: buildShi, hua: buildHua };
const VARIANT_BUILDERS: Record<string, Builder> = {
  wolf: buildWolf,
  boar: buildBoar,
  moth: buildMoth,
  behemoth: buildBehemoth,
  toad: buildToad,
  puppet: buildPuppet,
  lantern: buildLantern,
  tower: buildTower,
  core: buildCore,
};

function pickBuilder(u: Unit): Builder {
  if (u.kind === 'hero') {
    const id = (u.heroId ?? u.variant) as HeroId;
    return HERO_BUILDERS[id] ?? buildYun;
  }
  if (u.kind === 'tower') return buildTower;
  if (u.kind === 'core') return buildCore;
  const b = VARIANT_BUILDERS[u.variant];
  if (b) return b;
  if (u.kind === 'minion') return buildPuppet;
  if (u.kind === 'boss') return buildBehemoth;
  return buildWolf;
}

const wrapPi = (a: number) => {
  a = (a + PI) % TAU;
  if (a < 0) a += TAU;
  return a - PI;
};

let edgeCam: THREE.Camera | null = null;
/** pdm.77 r2: the camera the tower cutaway is decided against (scene.ts) */
export function setEdgeCam(c: THREE.Camera) { edgeCam = c; }
const ecV = new THREE.Vector3();

/** pdm.77: screen-space cutaway for structures. A tower near the camera sat in the bottom/side screen band as a
 * 60k px roof slab (6.5% of the close frame); the world-x window in map.ts never fires off-axis. Anything above
 * 2 m whose fragment lands in the bottom 22% or the outer 8% at each side is discarded, with a darkened lip. */
function withEdgeCut(m: THREE.Material, teamHex: number, cut: { value: number }) {
  if (m.userData.edgeCut) return;
  m.userData.edgeCut = true;
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    const tc = new THREE.Color(teamHex);
    // r1: the band is decided once per tower from where its base lands on screen (a per-fragment row cut left
    // the two-sided roof backs standing like a cardboard strip), with a screen-door fade over the 0.1 NDC ramp
    // r2: one per-tower uniform eased on the CPU with hysteresis (a screen-position ramp left still towers
    // stippled, and per-mesh origins cut parts of one tower differently); a hard cut at the lip top
    sh.uniforms.uEcCut = cut;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vEcY;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvEcY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uEcCut; varying float vEcY; float ecLip = 0.0;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        { float hi = step(1.80, vEcY);
          if (uEcCut * hi > fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(.0671, .00584))))) discard;
          ecLip = uEcCut * (1. - step(1.80, vEcY)) * smoothstep(1.3, 1.5, vEcY); }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(gl_FragColor.rgb * .65, vec3(${tc.r.toFixed(3)}, ${tc.g.toFixed(3)}, ${tc.b.toFixed(3)}), .5), ecLip); // r1: team-tinted lip`);
  };
  m.customProgramCacheKey = () => prevKey() + '_edgecut' + teamHex;
}

class View implements UnitView {
  root = new THREE.Group();
  get bodyVisible() { return this.fall.visible; }
  height: number;
  private lift = new THREE.Group();
  private yaw = new THREE.Group();
  private fall = new THREE.Group();
  private model = new THREE.Group();
  private kit = new Kit();
  private rig: Rig;
  private yawCur: number;
  private deadT = 0;
  private aliveT = 0;
  private wasAlive: boolean;
  private ring: THREE.Mesh | null = null;
  private ringX: THREE.Mesh | null = null;
  private ringM: THREE.Material | null = null;
  private ringOp = 0.5;
  private fx: StatusFx;
  private ctx: Ctx = { lift: 0, spin: 0, deadT: 0, k: 1 };
  private isPlayer: boolean;

  constructor(u: Unit) {
    this.root.name = `unit-${u.id}-${u.variant || u.heroId || u.kind}`;
    this.root.add(this.lift);
    this.lift.add(this.yaw);
    this.yaw.add(this.fall);
    this.fall.add(this.model);
    this.rig = pickBuilder(u)(this.kit, this.model, u);
    const hero = u.kind === 'hero';
    mergeStatic(this.model, this.kit, hero, u.team);
    if (hero) this.model.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) for (const m of [].concat(me.material as never) as THREE.Material[]) { if (me.name === 'xray') continue; addRim(m, RIM_TEAM[u.team] ?? RIM_COL, RIM_STR, `hero-rim-sun-${u.team}`, 3.0, true, true); markStencil(m); } });
    // pdm.55: the behemoth's body (L 38) sank into the crater floor (L 45-55); violet fresnel rim, 0 extra draws
    // pdm.59: camp beasts sank into their own dirt (monster L 68 on floor L 73): warm tight rim, off upward faces, 0 draws
    if (u.kind === 'beast') this.model.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) for (const m of [].concat(me.material as never) as THREE.Material[]) if (!(m as THREE.MeshStandardMaterial).emissive?.getHex()) addRim(m, BEAST_RIM, 0.35, 'beast-rim2', 4.0, true, false, 0.75); });
    if (u.variant === 'toad') this.model.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) for (const m of [].concat(me.material as never) as THREE.Material[]) if (!(m as THREE.MeshStandardMaterial).emissive?.getHex()) addRim(m, new THREE.Color(0xfff3c0), 0.9, 'toad-rim', 3); }); // pdm.106: objective presence (only 35 deg off the lily pads)
    if (u.variant === 'behemoth') this.model.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) for (const m of [].concat(me.material as never) as THREE.Material[]) if (!(m as THREE.MeshStandardMaterial).emissive?.getHex()) addRim(m, BOSS_RIM, 0.8, 'boss-rim', 3.5); }); // r2: not on the glow (lavender washed the magenta) // tight edge only: 1.3 / pow 1.7 lit every facet lavender
    if (u.kind === 'tower') this.model.traverse((o) => { const me = o as THREE.Mesh; if (!me.isMesh) return;
      for (const m of [].concat(me.material as never) as THREE.Material[]) {
        if (m.name === 'AA_Orb' || m.name === 'AA_Halo') { this.ecOrbs.push(me); continue; } // r2: the orb drops onto the stump instead
        withEdgeCut(m, u.team === 1 ? 0xff2a2a : teamCol(u.team), this.ecCut); } });
    this.height = this.rig.height;
    this.isPlayer = !!u.isPlayer;
    if (u.kind === 'hero' && (u.team === 0 || u.team === 1)) {
      const big = this.isPlayer;
      this.ringOp = big ? 0.85 : 0.5;
      // pdm.57 r1: no white lerp on the player ring (pale halo merged with pale robes and stone); dark contact disc inside
      this.ringM = this.kit.ownBasic(0xffffff, { op: this.ringOp });
      this.ringM.vertexColors = true;
      const col = [0x0e2a5e, 0x4a0e0e][u.team] /* pdm.62 r1: dark inner band; light outer band from RING_LITE */, discA = Math.min(1, 0.35 / this.ringOp);
      this.ring = mk(this.root, big ? ringBlobG(1.0, 1.38, col, discA) : ringBlobG(0.95, 1.2, col, discA) /* r1: grew with the 1.3x hero */, this.ringM, [0, 0.04, 0], undefined, undefined, false);
      this.ring.renderOrder = 1;
      { // pdm.98: x-ray band where a body hides the ring (stacked teamfight heroes merged into one blob)
        const gm = this.kit.ownBasic(u.team === 1 ? 0xff3030 : teamCol(u.team), { op: 0.55 }); // r3: red washed to pink in the pile
        gm.depthFunc = THREE.GreaterDepth; gm.depthWrite = false;
        // pdm.100 r1: skip pixels where a hero body is drawn (stencil 1, same as the x-ray hull): the band crossed robes and chests
        gm.stencilWrite = true; gm.stencilFunc = THREE.NotEqualStencilFunc; gm.stencilRef = 1; gm.stencilZPass = THREE.KeepStencilOp; gm.stencilWriteMask = 0;
        const r0 = big ? 1.0 : 0.95, r1 = big ? 1.38 : 1.2;
        const gr = new THREE.Mesh(new THREE.RingGeometry(r0 + (r1 - r0) * 0.45, r1, 40).rotateX(-Math.PI / 2), gm);
        gr.position.y = 0.05; gr.renderOrder = 21; gr.name = 'ringXray';
        this.root.add(gr); this.ringX = gr;
      }
    }
    this.fx = new StatusFx(this.kit, this.root, this.lift, this.rig.ringR, this.height);
    this.yawCur = u.facing;
    this.wasAlive = u.alive;
  }

  private ecCut = { value: 0 };
  private ecOn = false;
  private ecOrbs: THREE.Mesh[] = [];
  private ecOrbY: number[] = [];
  private ecOrbD: number[] = [];

  update(u: Unit, dt: number, time: number) {
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (this.ecOrbs.length && edgeCam) { // pdm.77 r2: tower cutaway, decided from the tower base with hysteresis
      ecV.set(u.x, 0, u.z).project(edgeCam);
      const ax = Math.abs(ecV.x);
      const by = ecV.y, tall = ecV.set(u.x, 7, u.z).project(edgeCam).y - by > 0.30; // r3: no cut when the tower is small on screen (wide view)
      if (!this.ecOn && tall && (by < -0.60 || (ax > 0.78 && by < -0.20))) this.ecOn = true; // r3: side band .88/-.28 missed a tower at x -.88
      else if (this.ecOn && (!tall || (by > -0.54 && (ax < 0.72 || by > -0.14)))) this.ecOn = false;
      const tgt = this.ecOn ? 1 : 0;
      let c = this.ecCut.value + (tgt - this.ecCut.value) * (1 - Math.exp(-15 * dt));
      if (Math.abs(c - tgt) < 0.02) c = tgt;
      this.ecCut.value = c;
      if (!this.ecOrbY.length) { this.root.updateMatrixWorld(true); this.ecOrbY = this.ecOrbs.map((o) => o.position.y); this.ecOrbD = this.ecOrbs.map((o) => o.getWorldPosition(ecV).y - 2.3); }
      this.ecOrbs.forEach((o, i) => { o.position.y = this.ecOrbY[i] - c * this.ecOrbD[i]; }); // the orb sits on the stump as the team marker
    }
    if (u.alive && !this.wasAlive) this.reset(u);
    this.wasAlive = u.alive;
    if (!u.alive) this.deadT += dt; else this.aliveT += dt;
    const rig = this.rig;
    if (!rig.structure && u.alive) {
      const diff = wrapPi(u.facing - this.yawCur);
      const step = 15 * dt;
      this.yawCur += diff > step ? step : diff < -step ? -step : diff;
      this.yawCur = wrapPi(this.yawCur);
    }
    const c = this.ctx;
    c.lift = 0;
    c.spin = 0;
    c.deadT = this.deadT;
    c.k = 1 - Math.exp(-26 * dt);
    rig.update(u, dt, time, c);

    let leap = 0;
    const d = u.dash;
    if (d && d.arc && u.alive) {
      const tot = Math.hypot(d.tx - d.startX, d.tz - d.startZ);
      if (tot > 1e-3) {
        const t = cl(Math.hypot(u.x - d.startX, u.z - d.startZ) / tot);
        leap = d.arc * 4 * t * (1 - t);
      }
    }
    this.lift.position.y = c.lift + leap;
    if (!rig.structure) this.yaw.rotation.y = -(this.yawCur + c.spin);

    if (!rig.structure) {
      if (!u.alive) {
        const dT = this.deadT;
        const e = eo(cl(dT / 0.6));
        this.fall.rotation.z = 1.45 * e;
        this.fall.position.y = -0.5 * cl((dT - 0.55) / 0.65) * Math.min(1.5, this.height * 0.25);
        this.kit.setFade(1 - cl((dT - 0.45) / 0.75));
        this.fall.visible = dT < 1.2;
      } else if (u.kind === 'boss' && this.aliveT < 1.6) {
        // pdm.32: the Behemoth erupts from its pit: held under for 0.3 s (rumble), heaves up to a +0.35 m
        // overshoot at 0.9 s (the roar lands there), settles by 1.2 s; forward lean peaks at 0.8 s
        const a = this.aliveT;
        let y: number;
        if (a < 0.3) y = -6;
        else if (a < 0.9) { const t = (a - 0.3) / 0.6; y = -6 + 6.35 * (t * t * (3 - 2 * t)); }
        else if (a < 1.05) y = 0.35 - 0.5 * ((a - 0.9) / 0.15);
        else y = -0.15 + 0.15 * Math.min(1, (a - 1.05) / 0.15);
        this.fall.position.y = y;
        this.fall.rotation.z = 0;
        this.fall.rotation.x = 0.35 * Math.max(0, 1 - Math.abs(a - 0.8) / 0.6);
      } else {
        this.fall.rotation.set(0, 0, 0);
        this.fall.position.y = 0;
      }
    }
    if (this.ring && this.ringM) {
      this.ring.visible = u.alive; if (this.ringX) this.ringX.visible = u.alive;
      if (this.isPlayer) this.kit.setOpacity(this.ringM, this.ringOp * (0.8 + 0.2 * Math.sin(time * 3)));
    }
    this.fx.update(u, time);
  }

  private reset(u: Unit) {
    this.deadT = 0;
    this.aliveT = 0;
    this.fall.rotation.set(0, 0, 0);
    this.fall.position.set(0, 0, 0);
    this.fall.visible = true;
    this.kit.setFade(1);
    this.yawCur = u.facing;
    this.rig.reset?.();
  }

  dispose() {
    this.root.removeFromParent();
    this.kit.dispose();
  }
}

export function createUnitView(u: Unit): UnitView {
  return new View(u);
}
