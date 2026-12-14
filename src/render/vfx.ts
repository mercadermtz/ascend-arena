import { Fauna } from './fauna';
import * as THREE from 'three';
import type { GameEvent, Projectile, Unit, Zone } from '../game/types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { World } from '../game/world';
import { BOSS_PIT } from '../game/data';
import { ParticleSystem, type PStyle } from './fx/particles';
import { SPRITE } from './fx/textures';
import { FxPool, Shape, setRamp, createFxMaterial, type FxUniforms } from './fx/fxmat';
import { Bolt, BoltPool } from './fx/lightning';
import { easeOutQuart, easeOutCubic, easeOutBack, easeInQuad, flash } from './fx/ease';

// VFX v3 (epic ascend-arena-94r).
// - Mesh effects (ring, disc, mark, slash, pillar, rising rings) run on one noise-erosion shader with premultiplied
//   body/core blending (fx/fxmat.ts): a saturated body that reads on bright ground, an additive hot core, edges
//   that burn away instead of fading flat. Meshes and materials are pooled.
// - Particles are one instanced draw (fx/particles.ts): GPU-integrated motion, sprite atlas, velocity stretch,
//   spin, colour over life. `add` / `soft` keep the old emitter API; hero signatures use styled sprites.
// - Lightning is ribbon strips with a hot core, a coloured halo and forks that re-roll every 2-3 frames (fx/lightning.ts).
// - Effects owned by an ally draw at 55% (own and enemy at 100%); enemy telegraphs carry a red edge.
// - Timing: impact flash in the first frames, ease-out expansion with a little overshoot, ease-in decay, and a
//   short gather before each ultimate (fx/ease.ts).

// ------------------------------------------------------------------ textures
function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function runeTexture(color: string): THREE.Texture {
  // procedural seal: concentric rings, radial spokes, glyph-like ticks
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.strokeStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 8;
  g.lineWidth = 5;
  g.beginPath(); g.arc(0, 0, S * 0.46, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3;
  g.beginPath(); g.arc(0, 0, S * 0.38, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(0, 0, S * 0.18, 0, Math.PI * 2); g.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.beginPath();
    g.moveTo(Math.cos(a) * S * 0.18, Math.sin(a) * S * 0.18);
    g.lineTo(Math.cos(a) * S * 0.38, Math.sin(a) * S * 0.38);
    g.stroke();
    // glyph ticks between rings
    const b = a + Math.PI / 8;
    g.save();
    g.rotate(b);
    g.translate(S * 0.42, 0);
    g.beginPath(); g.moveTo(-6, -6); g.lineTo(6, -6); g.moveTo(0, -6); g.lineTo(0, 7); g.moveTo(-5, 2); g.lineTo(5, 2); g.stroke();
    g.restore();
  }
  // trigram-like bars in the centre
  for (let i = 0; i < 3; i++) {
    g.fillStyle = color;
    g.fillRect(-S * 0.08, -S * 0.08 + i * S * 0.06, S * 0.16, S * 0.03);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const GLOW = glowTexture();
const RUNE_GOLD = runeTexture('#ffd54f');
const RUNE_BLUE = runeTexture('#8fe3ff');
const RUNE_RED = runeTexture('#ff5a5a');
const RUNE_PINK = runeTexture('#ff9ec4');

// ------------------------------------------------------------------ particles
/**
 * The classic emitter API (every pdm-tuned call site) over the one shared particle draw:
 * `add` = additive glow motes, `soft` = normal-blend puffs, both on the radial glow sprite.
 */
class Emitter {
  constructor(private readonly ps: ParticleSystem, private readonly additive: number) {}
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, life: number, gravity = 0, drag = 1.5, grow = 0) {
    this.ps.emit(x, y, z, vx, vy, vz, color, size, life, gravity, drag, grow, null, this.additive);
  }
}

/** particle looks beyond the glow mote (Tier 2 E): impact streaks and the hero signatures */
const ST = {
  spark: { sprite: SPRITE.spark, add: 1, stretch: 0.045, hot: 1 },
  /** a spark that keeps its colour (critic r1 #1: 80 white-hot sparks made the tower blast 3.1% white) */
  sparkSoft: { sprite: SPRITE.spark, add: 1, stretch: 0.045, hot: 0.4 },
  shard: { sprite: SPRITE.shard, add: 0.25, spin: 11 },
  flake: { sprite: SPRITE.flake, add: 0.6, spin: 2.5 },
  zig: { sprite: SPRITE.zig, add: 0.6, stretch: 0.02, hot: 0.3 }, // critic r1 #4: hot .7 whitened the bolt shape away; add .9 went white on stone
  rune: { sprite: SPRITE.rune, add: 0.5, spin: 3.5 },
  chunk: { sprite: SPRITE.chunk, add: 0, spin: 8 },
  smoke: { sprite: SPRITE.smoke, add: 0, spin: 0.6 },
  petal: { sprite: SPRITE.petal, add: 0.06, spin: 4.5 },
} satisfies Record<string, PStyle>;

// ------------------------------------------------------------------ transient effects
interface Fx {
  /** null for timers and emitters: not drawn, not counted against the cap */
  obj: THREE.Object3D | null;
  age: number;
  life: number;
  /** owner opacity when the effect started (Tier 1 C): own / enemy 1, ally ALLY_A */
  a: number;
  update(fx: Fx, dt: number): void;
  /** pooled objects go back to their pool instead of being disposed */
  release: ((o: THREE.Object3D) => void) | null;
}
type ZoneView = { obj: THREE.Object3D; a: number; update: (z: Zone, dt: number, t: number) => void; end?: () => void };

const MAX_MESH_FX = 80; // pdm.15: cap live mesh effects so a big team fight cannot stack layers to white
const ALLY_A = 0.55; // Tier 1 C: allied effects recede so your own and the enemy's read first

const C = (hex: number) => new THREE.Color(hex);
const TEAM_COL = [C(0x5ec8ff), C(0xff5a5a), C(0xc9a2ff)];

// pdm.22: shared ultimate geometry (never disposed by disposeTree)
const shared = <G extends THREE.BufferGeometry>(g: G) => { g.userData.shared = true; return g; };
const BLADE_GEO = shared((() => {
  // pdm.95 r2: a sword, not an ice shard: flat blade (tip down) + crossguard + grip + pommel
  const blade = new THREE.ConeGeometry(0.42, 4.6, 4).scale(1, 1, 0.35).rotateX(Math.PI).translate(0, -0.4, 0);
  const guard = new THREE.BoxGeometry(1.2, 0.16, 0.22).translate(0, 1.95, 0);
  const grip = new THREE.BoxGeometry(0.14, 0.75, 0.14).translate(0, 2.4, 0);
  const pommel = new THREE.OctahedronGeometry(0.16, 0).translate(0, 2.85, 0);
  return mergeGeometries([blade, guard, grip, pommel].map((g) => g.toNonIndexed()))!.scale(1.4, 1.4, 1.4); // r3: 2/7 reached 120 px
})());
const TOWER_CORE_GEO = shared(new THREE.IcosahedronGeometry(0.32, 0));
const PALM_GEO = shared((() => {
  // palm + 4 fingers (0.8 m wide, 0.3 m gaps) + splayed thumb, so the hand shape survives at game zoom
  const parts = [new THREE.BoxGeometry(4.1, 0.5, 3.2)];
  for (let i = 0; i < 4; i++) parts.push(new THREE.BoxGeometry(0.8, 0.45, 2.3 + (i === 1 || i === 2 ? 0.5 : 0)).translate(-1.65 + i * 1.1, 0, 1.6 + (2.3 + (i === 1 || i === 2 ? 0.5 : 0)) / 2 + 0.05));
  parts.push(new THREE.BoxGeometry(0.85, 0.45, 2.0).rotateY(0.9).translate(2.75, 0, 0.3));
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
})());
const PETAL_GEO = shared((() => {
  // pdm.96: cupped petal (edges lifted) so light and the tip gradient give it form, not a flat ellipse
  const g = new THREE.CircleGeometry(1, 12).scale(0.45, 1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, 2.0 * z * z + 0.4 * Math.max(0, x)); // sides curl up, tip lifts (r2: cup ~25 deg)
    const k = 0.15 + 0.85 * Math.min(1, (x + 1) / 0.7); // r3: dark heart at the inner end (local -x points to the flower centre)
    c[i * 3] = k; c[i * 3 + 1] = k; c[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
})());
/** unit ground plane for FX-shader effects: uv 0..1 spans [-1, 1] m before scaling */
const FX_PLANE = shared(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2));
/** unit column: radius 1 at the top, 1.2 at the base, height 1, base at y = 0 (uv.y = 0 at the base) */
const FX_COLUMN = shared(new THREE.CylinderGeometry(1, 1.2, 1, 24, 1, true).translate(0, 0.5, 0));

const addMat = (color: number, opacity = 1, map: THREE.Texture | null = null) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, map });

/**
 * Slash arc, cached per (r, arc): uv.x runs along the swing (0 tail .. 1 head), uv.y across it (0 at half the
 * radius .. 1 at the outer edge). The FX shader's ribbon shape puts the brightness where the old vertex colours
 * did (pdm.8 / pdm.117): rising toward the head, peaking in a hot band just inside the outer edge.
 */
const SLASH_GEO = new Map<string, THREE.BufferGeometry>();
function slashGeometry(r: number, arc: number): THREE.BufferGeometry {
  const key = `${r.toFixed(2)}|${arc.toFixed(2)}`;
  let geo = SLASH_GEO.get(key);
  if (geo) return geo;
  geo = new THREE.RingGeometry(r * 0.5, r, 32, 6, -arc / 2, arc); // pdm.117: 6 radial rows so the hot core band has room
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const rr = Math.hypot(x, z) / r; // 0.5 .. 1
    const a = Math.atan2(-z, x); // matches RingGeometry theta after rotateX(-90)
    uv.setXY(i, THREE.MathUtils.clamp((a + arc / 2) / arc, 0, 1), THREE.MathUtils.clamp((rr - 0.5) / 0.5, 0, 1));
  }
  geo.userData.shared = true; // cached: disposeTree must not free it
  SLASH_GEO.set(key, geo);
  return geo;
}

/** pdm.56: fresnel shell, premultiplied over-blend: clear centre (units inside keep team colour), gold edge that
 *  stays gold on bright stone (pure additive edges read cream, sat 0.25). */
function bellMat(color: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: new THREE.Color(color) }, opacity: { value: 0.3 } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uCol; uniform float opacity; varying vec3 vN; varying vec3 vV; void main() { float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.5); float a = clamp(1.5 * f * opacity * 4.0, 0.0, 0.6); gl_FragColor = vec4(uCol * (0.1 + 1.4 * f) * a, a); }',
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

/** One object per material/program variant transient effects use, for shader warmup (scene.warmup). */
export function vfxWarmupSamples(): THREE.Object3D[] {
  const g = new THREE.PlaneGeometry(1, 1);
  const box = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  // VFX v3 programs (each ShaderMaterial carries its own customProgramCacheKey, so each gets its own pin)
  const ps = new ParticleSystem(4);
  ps.emit(0, 1, 0, 0, 0, 0, new THREE.Color(1, 1, 1), 1, 1);
  ps.update(0);
  const bolt = new Bolt();
  bolt.start({ x: 0, z: 0, top: 2 }, 0xffffff, 0xffffff);
  return [
    new THREE.Mesh(g, addMat(0xffffff, 1)),
    new THREE.Mesh(g, bellMat(0xffffff)), // pdm.56: compile the bell shell before the first fight
    new THREE.Mesh(g, addMat(0xffffff, 1, GLOW)),
    new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff })),
    new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })),
    new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })),
    new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false })), // sword blades
    new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffa000, transparent: true, opacity: 0.9, flatShading: true })),
    new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, flatShading: true, side: THREE.DoubleSide })),
    new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })),
    new THREE.Mesh(FX_PLANE, createFxMaterial()),
    ps.mesh,
    bolt.mesh,
  ];
}

const flatCircle = (r: number) => new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2);
const flatRing = (r0: number, r1: number, seg = 64) => new THREE.RingGeometry(r0, r1, seg).rotateX(-Math.PI / 2);
const flatPlane = (s: number) => new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2);

// shared simple sword mesh for sword effects
function swordMesh(color = 0xbff3ff, op = 0.95): THREE.Group {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 0.05), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: Math.min(op, 0.85), depthWrite: false })); // pdm.120 r1: additive clipped to white over paving
  blade.position.y = -1.2;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.4, 4), blade.material);
  tip.rotation.x = Math.PI;
  tip.position.y = -2.6;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.12, 0.12), new THREE.MeshBasicMaterial({ color: 0xffe082 }));
  const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.6, 0.1), new THREE.MeshBasicMaterial({ color: 0x4a3326 }));
  hilt.position.y = 0.32;
  g.add(blade, tip, guard, hilt);
  return g;
}

function giantPalm(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0xffa000, emissiveIntensity: 0.9, transparent: true, opacity: 0.9, flatShading: true });
  const palm = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.3, 5.6), mat);
  g.add(palm);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.0, 3.4), mat);
    f.position.set(-1.95 + i * 1.3, 0, -4.2 - (i === 1 || i === 2 ? 0.4 : 0));
    g.add(f);
  }
  const thumb = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 2.6), mat);
  thumb.position.set(3.2, 0, -0.6);
  thumb.rotation.y = -0.7;
  g.add(thumb);
  // wrist cuff with rune glow
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 1.2, 8), new THREE.MeshBasicMaterial({ color: 0xffb22e, transparent: true, opacity: 0.45 }) /* pdm.75 r3: additive cream cuff = 19k white px */);
  cuff.rotation.x = Math.PI / 2;
  cuff.position.z = 3.4;
  g.add(cuff);
  return g;
}

function lotusFlower(color: number): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, flatShading: true, side: THREE.DoubleSide });
  for (let ring = 0; ring < 2; ring++) {
    const n = ring ? 6 : 8;
    for (let i = 0; i < n; i++) {
      const p = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.2, 4, 1, true), mat);
      const a = (i / n) * Math.PI * 2 + ring * 0.3;
      p.position.set(Math.cos(a) * (0.55 - ring * 0.25), 0.35 + ring * 0.15, Math.sin(a) * (0.55 - ring * 0.25));
      p.rotation.set(0, -a, 0);
      p.rotateZ(-Math.PI / 2 + 0.6 + ring * 0.4);
      g.add(p);
    }
  }
  const center = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffe082 }));
  center.position.y = 0.4;
  g.add(center);
  return g;
}

/** scale the opacity of every already-transparent material under `o` (ally zones); opaque parts stay opaque,
 *  so no new shader variant is needed */
function fadeTransparent(o: THREE.Object3D, k: number) {
  if (k >= 1) return;
  o.traverse((c) => {
    const m = (c as THREE.Mesh).material as THREE.Material | undefined;
    if (m && !Array.isArray(m) && m.transparent && !(m as THREE.ShaderMaterial).isShaderMaterial && !m.userData.faded) { m.opacity *= k; m.userData.faded = true; }
  });
}

// ------------------------------------------------------------------ main VFX manager
export class Vfx {
  root = new THREE.Group();
  /** one draw for every particle in the game (Tier 2 E) */
  readonly ps = new ParticleSystem();
  add = new Emitter(this.ps, 1);
  soft = new Emitter(this.ps, 0);
  private fx: Fx[] = [];
  private meshFx = 0;
  private pool = new FxPool();
  private bolts = new BoltPool();
  private projViews = new Map<number, THREE.Object3D>();
  private stepT = new Map<number, number>();
  private recallDiscs = new Map<number, THREE.Mesh>();
  private zoneViews = new Map<number, ZoneView>();
  private zoneOwner = new Map<number, number>();
  private projOwner = new Map<number, number>();
  private tmpCol = new THREE.Color();
  /** owner opacity for effects started right now: set per event in handle(), per effect while effects update */
  private ctxA = 1;
  private readonly releaseMesh = (o: THREE.Object3D) => this.pool.release(o as THREE.Mesh);
  private readonly releaseBolt = (o: THREE.Object3D) => this.bolts.release(o.userData.bolt as Bolt);
  time = 0;

  private fauna!: Fauna;
  constructor(scene: THREE.Scene) {
    scene.add(this.root);
    this.fauna = new Fauna(this.root); // pdm.130
    this.root.add(this.ps.mesh);
  }

  setViewportHeight(px: number) {
    this.ps.setViewportHeight(px);
  }

  // ---------------------------------------------------- particle helpers
  burst(x: number, y: number, z: number, n: number, color: number | THREE.Color, speed = 6, life = 0.6, size = 0.6, gravity = 4, up = 2, style: PStyle | null = null) {
    const col = color instanceof THREE.Color ? color : this.tmpCol.set(color);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.ps.emit(x, y, z, Math.cos(a) * s, up * (0.5 + Math.random()), Math.sin(a) * s, col, size * (0.6 + Math.random() * 0.8), life * (0.6 + Math.random() * 0.6), gravity, 2.5, 0, style, 1);
    }
  }

  ringBurst(x: number, z: number, r: number, n: number, color: number, speed = 4, y = 0.3) {
    const col = this.tmpCol.set(color);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.add.emit(x + Math.cos(a) * r, y, z + Math.sin(a) * r, Math.cos(a) * speed, 0.6 + Math.random(), Math.sin(a) * speed, col, 0.7, 0.7, 0.5, 2);
    }
  }

  // pdm.75: combat smoke read as a mud stain (80x50 px L .30 S .25 over the bridge): light cool dust, short life.
  // life 1.0-1.6 s -> 0.35-0.55 s by default; long smoke (tower ruins) passes its own life.
  // v3: a ragged smoke sprite (denser than the glow blob, so 0.7x the size)
  smoke(x: number, z: number, n: number, color = 0xb4b8bc, r = 1.5, life = 0.35) {
    const col = this.tmpCol.set(color);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.random() * r;
      this.ps.emit(x + Math.cos(a) * d, 0.3 + Math.random() * 0.5, z + Math.sin(a) * d, Math.cos(a) * 1.0, 1 + Math.random() * 1.5, Math.sin(a) * 1.0, col, (0.8 + Math.random() * 0.5) * 0.7 /* r1: smoke outgrew its cause */, life + Math.random() * 0.2, -0.3, 1.8, 1.5, ST.smoke, 0);
    }
  }

  /** one styled particle */
  private sp(style: PStyle, x: number, y: number, z: number, vx: number, vy: number, vz: number, color: number | THREE.Color, size: number, life: number, gravity = 0, drag = 1.5, grow = 0) {
    this.ps.emit(x, y, z, vx, vy, vz, typeof color === 'number' ? this.tmpCol.set(color) : color, size, life, gravity, drag, grow, style, 1);
  }

  /** Yun: steel-blue ice shards flung off an impact, a frost flake in every third */
  private shards(x: number, y: number, z: number, n: number, speed = 5) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      if (i % 3 === 2) this.sp(ST.flake, x, y, z, Math.cos(a) * s * 0.6, 1 + Math.random() * 2, Math.sin(a) * s * 0.6, 0x8fd0ff, 0.7, 0.5 + Math.random() * 0.3, 1.5, 2); // 0xbfe6ff at add .8 counted as white
      else this.sp(ST.shard, x, y, z, Math.cos(a) * s, 2 + Math.random() * 3, Math.sin(a) * s, i % 2 ? 0x8fd2ff : 0x4fa8e8, 0.75 + Math.random() * 0.3, 0.45 + Math.random() * 0.25, 12, 1.6);
    }
  }

  /** Lei: zigzag crackles that dart out and fizzle, plus one spinning talisman rune */
  private crackle(x: number, y: number, z: number, n: number, speed = 7, color = 0xffd54f, rune = true) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.5 + Math.random() * 0.5);
      // critic r1 #4: 0.7-1 m / 0.16-0.28 s sparks read as 5 px yellow specks with no zigzag; r2 #4: born at the
      // caster's centre they never left the silhouette: start 0.9 m out, less drag
      this.sp(ST.zig, x + Math.cos(a) * 0.9, y, z + Math.sin(a) * 0.9, Math.cos(a) * s, (Math.random() - 0.3) * s * 0.6, Math.sin(a) * s, color, 1.2 + Math.random() * 0.4, 0.26 + Math.random() * 0.12, 0, 3);
    }
    if (rune) this.sp(ST.rune, x, y + 0.3, z, (Math.random() - 0.5) * 1.5, 1.6, (Math.random() - 0.5) * 1.5, 0xffd54f, 0.9, 0.55, 2.5, 2.5);
  }

  /** Shi: rock chunks thrown up and falling back, with a little ground dust */
  private chunks(x: number, z: number, n: number, r = 1, speed = 5, dust = true) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.random() * r, s = speed * (0.4 + Math.random() * 0.6);
      this.sp(ST.chunk, x + Math.cos(a) * d, 0.3, z + Math.sin(a) * d, Math.cos(a) * s, 3 + Math.random() * 4, Math.sin(a) * s, i % 3 ? 0x8a7c66 : 0xa8946c, 0.55 + Math.random() * 0.4, 0.6 + Math.random() * 0.3, 16, 0.8);
    }
    if (dust) this.smoke(x, z, Math.ceil(n / 3), 0xc2b398, r);
  }

  /** Hua: petals that burst out and flutter down, pink and crimson (pdm.37 colours) */
  private petals(x: number, y: number, z: number, n: number, speed = 3, pink = 0xff8fb1, crimson = 0xb3203a) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.sp(ST.petal, x, y, z, Math.cos(a) * s, 1 + Math.random() * 1.5, Math.sin(a) * s, i % 2 ? pink : crimson, 0.55 + Math.random() * 0.2, 0.8 + Math.random() * 0.5, 1.2, 2.2);
    }
  }

  // ---------------------------------------------------- mesh effects
  private push(obj: THREE.Object3D | null, life: number, update: Fx['update'], release: Fx['release'] = null) {
    if (obj) {
      if (this.meshFx >= MAX_MESH_FX) this.evictOldest();
      this.root.add(obj);
      this.meshFx++;
    }
    this.fx.push({ obj, age: 0, life, a: this.ctxA, update, release });
  }

  private endFx(f: Fx) {
    if (!f.obj) return;
    if (f.release) f.release(f.obj);
    else { this.root.remove(f.obj); disposeTree(f.obj); }
    this.meshFx--;
  }

  private evictOldest() {
    const i = this.fx.findIndex((f) => f.obj !== null);
    if (i < 0) return;
    this.endFx(this.fx[i]);
    this.fx.splice(i, 1);
  }

  /** run fn once after `delay` seconds (rides the effect list, so it pauses and clears with it) */
  private later(delay: number, fn: () => void) {
    let fired = false;
    this.push(null, delay + 0.02, (fx) => { if (!fired && fx.age >= delay) { fired = true; fn(); } });
  }

  // pdm.22: signature ultimates. Each is a readable shape + colour + rhythm on top of the shared team mark.
  /** ruins keep smoking and spitting embers for `dur` seconds after a structure falls (pdm.26) */
  private smolder(x: number, z: number, dur: number) {
    this.push(null, dur, (fx) => {
      const k = 1 - fx.age / fx.life;
      // soft particles are opaque: a few thin wisps, never a wall that hides units on the lane
      if (Math.random() < 0.25 * k) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * 2.2;
        this.sp(ST.smoke, x + Math.cos(a) * d, 0.8, z + Math.sin(a) * d, 0.3, 1.6, 0.2, 0x4d4844, 0.65, 2.2, -0.05, 0.3, 0.8);
      }
      if (Math.random() < 0.4 * k) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * 2.2;
        this.add.emit(x + Math.cos(a) * d, 0.4, z + Math.sin(a) * d, (Math.random() - 0.5) * 0.6, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 0.6, this.tmpCol.set(0xff8a2a), 0.18, 1.4, 0.2, 0.3);
      }
    });
  }

  /** n rings rising from the ground around a unit (level-up read, pdm.25) */
  private risingRings(x: number, z: number, color: number, n = 3, r = 1.3) {
    for (let i = 0; i < n; i++) {
      this.later(i * 0.15, () => {
        // critic r2: the soft ring texture read as one filled dome; thin rings read as rings
        const { m, u } = this.pool.get(FX_PLANE);
        m.renderOrder = 3;
        setRamp(u, color, { whiten: 0.25 });
        u.uShape.value = Shape.Ring;
        u.uShapeA.value.set(0.95, 0.03, 0, 0.5);
        u.uNoiseAmt.value = 0.25; u.uNScale.value.set(4, 1); u.uScroll.value.set(0.2, 0);
        u.uAdd.value = 0; u.uHotAdd.value = 0.45; u.uDensity.value = 2;
        const rr = r * (0.7 + 0.15 * i);
        this.push(m, 0.6, (fx) => {
          const t = fx.age / fx.life;
          m.position.set(x, 0.2 + easeOutCubic(t) * 2, z);
          const s = rr * (0.9 + 0.1 * easeOutBack(t * 3));
          m.scale.set(s, 1, s);
          u.uTime.value = fx.age;
          u.uErode.value = 0.5 * easeInQuad((t - 0.5) / 0.5);
          u.uOpacity.value = 0.9 * fx.a * (1 - t);
        }, this.releaseMesh);
      });
    }
  }

  /** a crisp area edge: fixed radius, quick fade in, hold, then the edge burns away (critic r1: the area must read) */
  private mark(x: number, z: number, r: number, color: number, life: number, opacity = 0.8, y = 0.13, fill = 0.32) {
    const { m, u } = this.pool.get(FX_PLANE);
    m.position.set(x, y, z);
    m.scale.set(r, 1, r);
    setRamp(u, color);
    u.uShape.value = Shape.Ring;
    u.uShapeA.value.set(0.92, 0.035, fill, 0.55); // the old RING_TEX profile: crisp rim, feathered inside (fill = inner wash)
    u.uNoiseAmt.value = 0.35; u.uNScale.value.set(5, 1); u.uScroll.value.set(0.03, -0.2);
    u.uAdd.value = 0.3; u.uHotAdd.value = 0.7; u.uRim.value = 0.12;
    this.push(m, life, (fx) => {
      const t = fx.age / fx.life;
      u.uTime.value = fx.age;
      u.uFlash.value = flash(fx.age, 0.06) * 0.5;
      u.uErode.value = 0.7 * easeInQuad((t - 0.62) / 0.38);
      u.uOpacity.value = opacity * fx.a * Math.min(1, t / 0.08) * (t > 0.85 ? (1 - t) / 0.15 : 1);
    }, this.releaseMesh);
  }

  /** ult anticipation (Tier 2 D): a ring contracting onto the point with motes drawn in, ~0.2 s */
  private gather(x: number, z: number, r: number, color: number) {
    const { m, u } = this.pool.get(FX_PLANE);
    m.position.set(x, 0.14, z);
    setRamp(u, color, { whiten: 0.3 });
    u.uShape.value = Shape.Ring;
    u.uShapeA.value.set(0.9, 0.05, 0.2, 0.55);
    u.uNoiseAmt.value = 0.35; u.uNScale.value.set(4, 1); u.uScroll.value.set(-0.3, 0.6);
    u.uAdd.value = 0.5; u.uHotAdd.value = 0.8;
    this.push(m, 0.2, (fx) => {
      const t = fx.age / fx.life;
      const s = r * (1 - 0.75 * easeInQuad(t));
      m.scale.set(s, 1, s);
      u.uTime.value = fx.age;
      u.uOpacity.value = 0.7 * fx.a * Math.min(1, t * 4);
    }, this.releaseMesh);
    const col = this.tmpCol.set(color);
    const k = 4, T = 0.2, v = (r * 0.9 * k) / (1 - Math.exp(-k * T)); // reach the centre after T s under drag k
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.3;
      this.ps.emit(x + Math.cos(a) * r, 0.4 + Math.random() * 0.8, z + Math.sin(a) * r, -Math.cos(a) * v, 0, -Math.sin(a) * v, col, 0.4, T, 0, k, 0, ST.sparkSoft, 1); // hued motes: 14 white-hot streaks whitened the cast frame
    }
  }

  /** a ribbon lightning strike from the sky (Tier 2 F); flickers and re-forks every 2-3 frames */
  private boltFx(x: number, z: number, top: number, core: number, halo: number, life: number, width = 0.3, op = 1, forks = 2) {
    const b = this.bolts.get();
    b.start({ x, z, top, width, jitter: Math.min(1.3, 0.5 + top / 22), forks }, core, halo);
    const u = b.mat.uniforms;
    let flick = 1;
    this.push(b.mesh, life, (fx) => {
      const t = fx.age / fx.life;
      if (b.tick()) flick = Math.random() < 0.18 ? 0.3 : 0.65 + Math.random() * 0.35;
      u.uOpacity.value = op * fx.a * (fx.age < 0.05 ? 1 : flick) * (1 - easeInQuad(t)); // full-strength impact frames
    }, this.releaseBolt);
  }

  /** Lei ult strike (pdm.99 / critic r1 #2): violet halo, lilac core, forks; read at game zoom without a white pillar */
  private bolt(x: number, z: number) {
    // critic r1 #2: .34 m read as a 2-5 px thread; r2 #1: lilac-white 0xc9b6ff cores read white (S .03-.10)
    this.boltFx(x, z, 14, 0x9a7cff, 0x5a3cff, 0.3, 0.6, 1, 2);
  }

  /** Yun · Ten Thousand Swords Return: 16 frost blades rain into the target circle */
  private ultYun(x: number, z: number) {
    this.gather(x, z, 6, 0x4fa8e8);
    this.mark(x, z, 6, 0x2f8fe0, 1.3, 0.5); // r3: the dome tint washed the blades and hid team rings
    this.disc(x, z, 6, 0x123a5c, 1.1, null, 0, 0.8, 1); // additive: a dark-navy body would read as a stain
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 5.5;
      const bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d;
      this.later(0.05 + i * 0.035 + Math.random() * 0.05, () => {
        const m = new THREE.Mesh(BLADE_GEO, new THREE.MeshStandardMaterial({ color: 0xd4d6da, emissive: 0x000000, emissiveIntensity: 0, metalness: 0.1, roughness: 0.45, flatShading: true, transparent: true, opacity: 0.97, depthWrite: false })); // pdm.95 r2: steel (cyan read as ice)
        // the scene's applyEnv pass (every 60 frames) env-maps shiny standard materials; a blade it caught mid-fall
        // switched to an env shader variant the warm-up never compiled (a mid-match compile, and a look that
        // depended on tick timing). VFX opt out: one variant, warmed by vfxWarmupSamples.
        m.material.userData.envSet = true;
        m.rotation.y = Math.random() * Math.PI;
        m.rotation.z = (Math.random() < 0.5 ? -1 : 1) * (0.17 + Math.random() * 0.09); // r2: 10-15 deg lean
        this.push(m, 0.85, (fx) => {
          const t = fx.age;
          const k = Math.min(1, t / 0.2);
          m.position.set(bx, 15 - easeInQuad(k) * 12.8, bz); // accelerates into the ground; planted, tip in the ground
          (m.material as THREE.MeshStandardMaterial).opacity = fx.a * (t < 0.65 ? 0.95 : 0.95 * (1 - (t - 0.65) / 0.2)); // pdm.95: hold 0.45 s
        });
        // v3: 20 overlapping impact rings at .9 stacked to white (3.1% of the box); .5 keeps each landing readable
        this.later(0.2, () => { this.ring(bx, bz, 1.1, 0x2f8fe0, 0.3, 0.12, 0.35, 0.5); this.burst(bx, 0.4, bz, 4, 0x7fd4ff, 4, 0.3, 0.35, 6, 2); this.shards(bx, 0.4, bz, 2, 4); });
      });
    }
  }

  /** Lei · Heavenly Tribulation: 7 staggered bolts on foes within 11 m (random spots if fewer) */
  private ultLei(w: World, u: Unit) {
    this.gather(u.x, u.z, 3, 0x9a6cff);
    // pdm.99: the 11 m wash took 31% of the frame; critic r2 #5: at .15 the band read team blue on grass (hue 207-225):
    // a stronger violet rim with almost no inner wash keeps the frame share down
    this.mark(u.x, u.z, 11, 0xa040ff, 1.1, 0.35, undefined, 0.05);
    const foes = w.units.filter((o) => o.alive && o.team !== u.team && o.kind !== 'tower' && o.kind !== 'core' && Math.hypot(o.x - u.x, o.z - u.z) <= 11);
    for (let i = 0; i < 7; i++) {
      const f = foes[i % Math.max(1, foes.length)];
      const a = Math.random() * Math.PI * 2, d = 3 + Math.random() * 7;
      // critic r2 #1: several strikes on one foe stacked into a white column; scatter them up to 0.8 m around it
      const ja = Math.random() * Math.PI * 2, jr = 0.8 * Math.sqrt(Math.random());
      const bx = f ? f.x + Math.cos(ja) * jr : u.x + Math.cos(a) * d, bz = f ? f.z + Math.sin(ja) * jr : u.z + Math.sin(a) * d;
      this.later(0.08 + i * 0.1, () => {
        // seven strikes land within 0.8 m of one foe: their marks, sparks and zigs overlap, so each one is light
        // (at .6 marks / white-hot sparks / 4 zigs the overlap summed to a white-violet ball over the target)
        this.bolt(bx, bz);
        this.mark(bx, bz, 1.5, 0x9a6cff, 0.6, 0.3, undefined, 0.05); // rim only: 7 overlapping filled marks summed to white on stone
        this.burst(bx, 0.6, bz, 4, 0xa58cff, 7, 0.25, 0.35, 0, 3, ST.sparkSoft);
        this.crackle(bx, 0.7, bz, 3, 6, 0xb89cff, false);
      });
    }
  }

  /** Shi · Buddha Palm: a golden palm slams down on the target, then the quake ring */
  private ultShi(x: number, z: number, facing: number) {
    this.gather(x, z, 5.2, 0xd08a10);
    this.mark(x, z, 5.2, 0xd08a10, 0.5, 0.6);
    const m = new THREE.Mesh(PALM_GEO, new THREE.MeshStandardMaterial({ color: 0xd8961c, emissive: 0x3a2400, emissiveIntensity: 0.5, metalness: 0.2, /* pdm.134: flat gold slab, 4.8% of frame L>215 */ roughness: 0.4, flatShading: true, transparent: true, opacity: 0.92, depthWrite: false })); // pdm.95: lit so finger sides/gaps read (flat std 8.8)
    m.material.userData.envSet = true; // no env-map variant mid-slam (see ultYun blades)
    m.scale.setScalar(1.15);
    m.rotation.set(-0.35, -facing + Math.PI / 2, 0, 'YXZ');
    this.push(m, 0.9, (fx) => {
      const t = fx.age;
      m.position.set(x, t < 0.3 ? 7 - easeInQuad(t / 0.3) * 6.4 : 0.6, z); // pdm.134: 11 m drop swelled toward the lens (17% of frame); v3: accelerates into the slam
      (m.material as THREE.MeshStandardMaterial).opacity = fx.a * (t < 0.55 ? 0.92 : 0.92 * (1 - (t - 0.55) / 0.35));
    });
    this.later(0.3, () => {
      this.mark(x, z, 5.2, 0xffa000, 1.2, 0.5);
      this.ring(x, z, 5.2, 0xc98a2a, 0.35);
      this.ringBurst(x, z, 2.5, 18, 0xb08850, 9);
      this.smoke(x, z, 10, 0xc2b398, 4.5);
      this.chunks(x, z, 14, 3.5, 7, false);
    });
  }

  /** Hua · Blood Lotus Bloom: eight petals open around the archer as the great arrow looses */
  private ultHua(x: number, z: number, facing: number) {
    this.gather(x, z, 2.6, 0xe848c0);
    for (let i = 0; i < 8; i++) {
      const a = facing + (i / 8) * Math.PI * 2;
      const m = new THREE.Mesh(PETAL_GEO, new THREE.MeshLambertMaterial({ color: i % 2 ? 0xe848c0 : 0x9a2a9a, emissive: i % 2 ? 0x4a0f4a : 0x2a0a30, vertexColors: true, transparent: true, opacity: 0.96, depthWrite: true, side: THREE.DoubleSide })); // r3: floor showed through; pdm.96: magenta-violet, not enemy red
      m.rotation.y = -a;
      this.push(m, 0.75, (fx) => {
        const t = fx.age / fx.life;
        const o = easeOutBack(Math.min(1, t * 1.6), 1.4); // v3: the bloom snaps open and settles
        const r = 0.4 + 2.6 * Math.sqrt(t);
        m.position.set(x + Math.cos(a) * r, 0.25 + t * 0.6, z + Math.sin(a) * r);
        m.scale.setScalar(0.9 + 1.5 * Math.sqrt(t) * o);
        // critic r2 #2: alpha blends in linear light, so a .53 petal still read 70-85% opaque: ally petals use a^2 (.29)
        (m.material as THREE.MeshLambertMaterial).opacity = 0.96 * fx.a * fx.a * (1 - t * t * t);
      });
    }
  }

  ring(x: number, z: number, r: number, color: number, life = 0.5, y = 0.12, width = 0.35, op = 0.9) {
    const { m, u } = this.pool.get(FX_PLANE);
    m.position.set(x, y, z);
    setRamp(u, color);
    u.uShape.value = Shape.Ring;
    // pdm.8 profile (was RING_TEX): hot rim near the edge, feathered inside; `width` (m) sets the rim thickness
    u.uShapeA.value.set(0.9, THREE.MathUtils.clamp((width / r) * 0.3, 0.035, 0.08), 0.3, 0.5);
    u.uNScale.value.set(3, 1.2); u.uScroll.value.set(0.04, -0.5); u.uRim.value = 0.14;
    this.push(m, life, (fx) => {
      const t = fx.age / fx.life;
      const s = r * (0.3 + 0.7 * easeOutQuart(t)); // v3: snaps out, then coasts (was sqrt)
      m.scale.set(s, 1, s);
      u.uTime.value = fx.age;
      u.uErode.value = 0.62 * easeInQuad(t); // breaks apart from its weakest parts as it fades
      u.uFlash.value = flash(fx.age, 0.05) * 0.6;
      u.uOpacity.value = op * fx.a * (1 - t * t);
    }, this.releaseMesh);
  }

  /** ground glow. `add` = how additive the body is (1 = the old pure additive look, for dark tuned colours) */
  disc(x: number, z: number, r: number, color: number, life = 0.4, map: THREE.Texture | null = null, spin = 0, op = 0.8, add = 0.75) {
    const { m, u } = this.pool.get(FX_PLANE);
    m.position.set(x, 0.1, z);
    setRamp(u, color, { whiten: 0.15 });
    if (map && map !== GLOW) { u.uShape.value = Shape.Tex; u.uMask.value = map; u.uNoiseAmt.value = 0.3; u.uDistort.value = 0.12; u.uDensity.value = 2.2; }
    else { u.uShape.value = Shape.Disc; u.uShapeA.value.set(map === GLOW ? 1.7 : 0.3, 0, 0, 0); u.uNoiseAmt.value = map === GLOW ? 0.3 : 0.45; }
    u.uNScale.value.set(2, 1); u.uScroll.value.set(0.02, -0.3);
    u.uAdd.value = add; u.uHotAdd.value = Math.max(add, 0.8); u.uHotAt.value = 1.15;
    this.push(m, life, (fx) => {
      const t = fx.age / fx.life;
      const s = r * (0.82 + 0.18 * easeOutBack(fx.age / 0.16));
      m.scale.set(s, 1, s);
      u.uTime.value = fx.age;
      u.uErode.value = 0.45 * easeInQuad((t - 0.4) / 0.6);
      u.uFlash.value = flash(fx.age, 0.05) * 0.45;
      u.uOpacity.value = op * fx.a * (1 - t);
      m.rotation.y += spin * 0.016;
    }, this.releaseMesh);
  }

  pillar(x: number, z: number, color: number, life = 1.4, r = 1.3, h = 14) {
    // pdm.25: additive full-strength columns bloomed into white cylinders. Fade up the height and keep the body
    // alpha-blended (critic r1: additive drifted gold to cream on stone, blue to teal on grass); v3: the noise
    // churns upward and the column burns away from the top down
    const { m, u } = this.pool.get(FX_COLUMN);
    m.position.set(x, 0, z);
    setRamp(u, color, { dark: 0.55, whiten: 0.15 });
    u.uShape.value = Shape.Column;
    u.uShapeA.value.set(1.6, 0, 0, 0); // alpha ~ (1 - h)^1.6: a third of the base at half height (critic r1 #3)
    u.uNScale.value.set(2, Math.max(1, Math.round(h / 7))); u.uScroll.value.set(0.05, -0.9);
    u.uNoiseAmt.value = 0.7; u.uAdd.value = 0; u.uHotAdd.value = 0.5; u.uDensity.value = 1.0; u.uHotAt.value = 1.3;
    this.push(m, life, (fx) => {
      const t = fx.age / fx.life;
      const s = t < 0.15 ? easeOutBack(t / 0.15) : 1 - ((t - 0.15) / 0.85) * 0.6;
      m.scale.set(r * s, h, r * s);
      u.uTime.value = fx.age;
      u.uErode.value = 0.5 * easeInQuad((t - 0.3) / 0.7);
      u.uFlash.value = flash(fx.age, 0.06) * 0.35;
      u.uOpacity.value = 0.65 * fx.a * (1 - t);
    }, this.releaseMesh);
    const col = this.tmpCol.set(color).multiplyScalar(0.6);
    for (let i = 0; i < 18; i++) { // pdm.25: 40 full-strength sparks stacked into a white puff
      const a = Math.random() * Math.PI * 2, d = r * (0.6 + Math.random() * 0.4);
      this.ps.emit(x + Math.cos(a) * d, Math.random() * 2, z + Math.sin(a) * d, 0, 4 + Math.random() * 8, 0, col, 0.3 + Math.random() * 0.3, 1 + Math.random(), 0, 0.5, 0, ST.spark, 1);
    }
  }

  slash(x: number, z: number, facing: number, color: number, r = 2.4, arc = Math.PI * 0.9, y = 1.1, flip = false, peak = 1.6) {
    // brightness rises toward the head of the swing and peaks in a band inside the outer edge (pdm.8);
    // v3: mirrored when flipped so the head leads both swings, decelerating sweep, the tail burns off first
    const dir = flip ? -1 : 1;
    const { m, u } = this.pool.get(slashGeometry(r, arc));
    m.position.set(x, y, z);
    m.rotation.x = flip ? 0.35 : -0.35;
    setRamp(u, color, { whiten: 0.12, dark: 0.45 });
    u.uShape.value = Shape.Ribbon;
    u.uShapeA.value.set(0.6, 0.8, 0.1, 0);
    u.uNScale.value.set(3, 1.5); u.uScroll.value.set(-2.5, 0);
    // the slash stays a mostly additive light (its pdm-tuned look); v3 adds the torn noise, the burn-off and the timing
    // body mostly normal-blended so a pale colour still tints bright stone; critic r1 #3: additive pale blue over tan
    // paving cancelled to grey (S .04 at the head), so the head is only half additive
    u.uNoiseAmt.value = 0.5; u.uAdd.value = 0.35; u.uHotAdd.value = 0.5; u.uRim.value = 0.1;
    u.uIntensity.value = peak; u.uHotAt.value = 1.1;
    this.push(m, 0.22, (fx) => {
      const t = fx.age / fx.life, e = easeOutCubic(t);
      u.uTime.value = fx.age;
      u.uOpacity.value = Math.min(1, peak) * fx.a * (1 - t * t);
      u.uFlash.value = flash(fx.age, 0.04) * 0.5;
      u.uErode.value = 0.7 * easeInQuad((t - 0.25) / 0.75);
      m.rotation.y = -facing + dir * (e - 0.5) * 0.9;
      const s = 0.9 + e * 0.25;
      m.scale.set(s, 1, s * dir);
    }, this.releaseMesh);
    // pdm.117: trailing echo half a beat behind at half strength: the swing reads as motion, not a flat stamp
    const { m: em, u: eu } = this.pool.get(slashGeometry(r * 0.94, arc));
    em.position.set(x, y - 0.05, z);
    em.rotation.x = m.rotation.x;
    em.scale.set(1, 1, dir);
    setRamp(eu, color, { whiten: 0.05, dark: 0.3 });
    eu.uShape.value = Shape.Ribbon;
    eu.uShapeA.value.set(0.6, 0.8, 0.1, 0);
    eu.uNScale.value.set(3, 1.5); eu.uScroll.value.set(-2.5, 0);
    eu.uNoiseAmt.value = 0.7; eu.uAdd.value = 0.5; eu.uHotAdd.value = 1; eu.uHotAt.value = 1.3;
    this.push(em, 0.28, (fx) => {
      const t = fx.age / fx.life;
      eu.uTime.value = fx.age;
      eu.uOpacity.value = Math.min(1, peak) * 0.4 * fx.a * Math.min(1, t * 4) * (1 - t);
      eu.uErode.value = 0.15 + 0.55 * easeInQuad(t); // an afterimage that is already tearing
      em.rotation.y = -facing + dir * (easeOutCubic(t) - 0.5) * 0.9 - dir * 0.3;
    }, this.releaseMesh);
  }

  lightning(x: number, z: number, color = 0xffd54f /* critic r2 #1: 0xfff59d cores read cream-white */, life = 0.28, top = 22) {
    // pdm.36 critic r1: the strike in its colour over a violet halo (Lei's hue) plus a thinner violet shadow strike;
    // impact warmer + smaller (was a cream ball)
    // critic r1 #2: .3/.18 m strips drew 2-4 px lines at game zoom (the look the ribbons replaced): wider halo
    this.boltFx(x, z, top, color, 0x7e57c2, life, 0.5, 1, 2);
    this.boltFx(x, z, top * 0.9, 0x9a7cff, 0x4a2c9a, life * 0.9, 0.3, 0.75, 1); // was 0xb39ddb: a pale-lilac core reads white
    this.disc(x, z, 1.6, 0xffb300, 0.35, null, 0, 0.45);
    this.burst(x, 0.5, z, 12, 0xffd54f, 9, 0.45, 0.4, 6, 5, ST.spark);
    for (let i = 0; i < 8; i++) { // pdm.36 r3: normal blend so the violet survives inside the gold disc
      const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 2;
      this.soft.emit(x, 0.6, z, Math.cos(a) * sp, 1.5 + Math.random(), Math.sin(a) * sp, this.tmpCol.set(0x7e57c2), 0.5, 0.5, 3, 0.3, 0.2);
    }
  }

  shockwave(x: number, z: number, r: number, color: number, smokeCol = 0xa7adb4, puffs = 18, spread = 0.6) {
    this.ring(x, z, r, color, 0.45);
    this.ring(x, z, r * 0.7, this.tmpCol.set(color).multiplyScalar(0.8).getHex(), 0.3); // was white: bloomed to a cream annulus
    this.smoke(x, z, puffs, smokeCol, r * spread);
    this.burst(x, 0.3, z, 30, color, r * 2, 0.6, 0.45, 9, 4, ST.sparkSoft); // hued: white-hot sparks peaked the tower blast at 2.3%
  }

  // ---------------------------------------------------- projectile visuals
  private projTeam = new Map<number, number>();
  private makeProjectile(p: Projectile): THREE.Object3D {
    this.remember(this.projTeam, p.id, p.team);
    const g = new THREE.Group();
    const add = (color: number, size: number) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      s.scale.setScalar(size);
      g.add(s);
      return s;
    };
    switch (p.kind) {
      case 'talisman':
      case 'thunderTalisman': {
        const big = p.kind === 'thunderTalisman';
        const paper = new THREE.Mesh(new THREE.PlaneGeometry(big ? 0.9 : 0.55, big ? 1.4 : 0.85), new THREE.MeshBasicMaterial({ color: 0xffe066, side: THREE.DoubleSide }));
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(big ? 0.2 : 0.12, big ? 1.1 : 0.65), new THREE.MeshBasicMaterial({ color: 0xc62828, side: THREE.DoubleSide }));
        stripe.position.z = 0.01;
        const card = new THREE.Group();
        card.add(paper, stripe);
        card.name = 'spin';
        g.add(card);
        add(0xfff176, big ? 2.6 : 1.6);
        break;
      }
      case 'arrow':
      case 'petalArrow': {
        const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.07, 0.07), new THREE.MeshBasicMaterial({ color: p.kind === 'petalArrow' ? 0xb3203a : 0xfff0f5 }));
        g.add(shaft);
        add(p.kind === 'petalArrow' ? 0xff6fa0 : 0xff9ec4, p.kind === 'petalArrow' ? 0.9 : 1.2);
        break;
      }
      case 'frostBlade': {
        const s = swordMesh(0x4fc3f7);
        s.rotation.z = Math.PI / 2;
        s.scale.setScalar(1.8); // pdm.36: the solid blade carries the read, not the glow
        g.add(s);
        add(0x29b6f6, 2.2);
        break;
      }
      case 'bloodLotus': {
        const shaft = new THREE.Mesh(new THREE.ConeGeometry(0.55, 4.5, 6), new THREE.MeshBasicMaterial({ color: 0xb0102a }));
        shaft.rotation.z = -Math.PI / 2;
        g.add(shaft);
        const fl = lotusFlower(0xff4f7b);
        fl.rotation.z = Math.PI / 2;
        fl.position.x = -1.8;
        fl.scale.setScalar(1.4);
        g.add(fl);
        add(0xff3366, 5);
        break;
      }
      case 'towerbolt': {
        // pdm.26: team-coloured glow + a solid team core so bolt team and direction read (white core washed out)
        add(TEAM_COL[p.team].getHex(), 2.0);
        const core = new THREE.Mesh(TOWER_CORE_GEO, new THREE.MeshBasicMaterial({ color: TEAM_COL[p.team].clone().multiplyScalar(0.75) }));
        g.add(core);
        break;
      }
      case 'lanternfire':
        add(0xffa040, 1.1);
        break;
      case 'mothdust':
        add(0xd9b44a, 1.1);
        break;
      default:
        add(0xffffff, 1);
    }
    g.position.y = 1.3;
    return g;
  }

  private trail(p: Projectile) {
    const y = 1.3;
    switch (p.kind) {
      case 'talisman':
        this.add.emit(p.x, y, p.z, 0, 0.3, 0, this.tmpCol.set(0xffe066), 0.45, 0.3, 0, 2);
        if (Math.random() < 0.12) this.sp(ST.rune, p.x, y, p.z, (Math.random() - 0.5) * 0.8, 0.4, (Math.random() - 0.5) * 0.8, 0xffd54f, 0.3, 0.35, 0, 2); // paper scraps of the seal
        break;
      case 'thunderTalisman':
        if (Math.random() < 0.5) this.add.emit(p.x + (Math.random() - 0.5) * 0.6, y + (Math.random() - 0.5) * 0.6, p.z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3, this.tmpCol.set(0xfff59d), 0.5, 0.35, 0, 2);
        else this.sp(ST.zig, p.x + (Math.random() - 0.5) * 0.6, y + (Math.random() - 0.5) * 0.6, p.z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 5, 0xfff59d, 0.4, 0.15, 0, 3);
        break;
      case 'arrow': this.add.emit(p.x, y, p.z, 0, 0, 0, this.tmpCol.set(0xff8fb1), 0.35, 0.25, 0, 0); break;
      case 'petalArrow': // pdm.37: denser crimson/pink trail, not pearl beads
        this.add.emit(p.x, y, p.z, 0, 0, 0, this.tmpCol.set(0xff8fb1), 0.28, 0.18, 0, 0);
        this.add.emit(p.x + (Math.random() - 0.5) * 0.3, y, p.z + (Math.random() - 0.5) * 0.3, 0, 0, 0, this.tmpCol.set(0xb3203a), 0.28, 0.18, 0, 0);
        if (Math.random() < 0.25) this.sp(ST.petal, p.x, y, p.z, (Math.random() - 0.5), 0.3, (Math.random() - 0.5), Math.random() < 0.5 ? 0xff8fb1 : 0xb3203a, 0.26, 0.6, 0.8, 1.5);
        break;
      case 'frostBlade':
        this.add.emit(p.x, y, p.z, 0, 0.5, 0, this.tmpCol.set(0x29b6f6), 0.9, 0.35, 0, 1);
        for (let k = 0; k < 2; k++) // continuous ice line, not white puffs (pdm.36)
          this.soft.emit(p.x + (Math.random() - 0.5) * 0.6, 0.3, p.z + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 2, 0.5, (Math.random() - 0.5) * 2, this.tmpCol.set(0x4fc3f7), 0.4, 0.35, 0, 1, 1);
        if (Math.random() < 0.4) this.sp(ST.shard, p.x, y, p.z, (Math.random() - 0.5) * 2, 0.8, (Math.random() - 0.5) * 2, 0x8fd2ff, 0.38, 0.4, 6, 1.5);
        break;
      case 'bloodLotus':
        for (let i = 0; i < 2; i++) this.add.emit(p.x + (Math.random() - 0.5) * 2, y + (Math.random() - 0.5), p.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, this.tmpCol.set(i ? 0xd0203f : 0xff6b81), 0.8, 0.6, 1, 1);
        this.sp(ST.petal, p.x + (Math.random() - 0.5) * 2, y + (Math.random() - 0.5), p.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0.6, (Math.random() - 0.5) * 2, Math.random() < 0.5 ? 0xff6b81 : 0xd0203f, 0.4, 0.8, 0.8, 1.2);
        break;
      case 'towerbolt': this.add.emit(p.x, y, p.z, 0, 0, 0, this.tmpCol.copy(TEAM_COL[p.team]).multiplyScalar(0.7), 0.6, 0.4, 0, 0); break;
      case 'lanternfire': this.add.emit(p.x, y, p.z, 0, 0.6, 0, this.tmpCol.set(0xff8a30), 0.45, 0.25, 0, 0); break;
      case 'mothdust': this.add.emit(p.x, y, p.z, 0, -0.5, 0, this.tmpCol.set(0xd9b44a), 0.4, 0.4, 0, 0); break;
    }
  }

  // ---------------------------------------------------- zone visuals
  private makeZone(z: Zone, w: World): ZoneView {
    const g = new THREE.Group();
    g.position.set(z.x, 0, z.z);
    const za = this.ownerA(w, z.owner);
    const enemy = this.isEnemy(w, z.team);
    const pooled: THREE.Mesh[] = [];
    // low tier draws straight to the canvas: each additive layer is tone-mapped alone and the sum clips with no HDR
    // headroom (see fxmat), so the seal + fill + outline over pale paving read as a white-cyan disc (Yun ult 7.5%
    // white of the box at the cast frame, pre-v3 8-16%). The ground layers run at 55% there; high tier unchanged.
    const lt = this.lowTier ? 0.55 : 1;
    const telegraph = (color: number, map: THREE.Texture | null, edgeA = 0.9) => {
      const ek = edgeA / 0.9;
      const outline = new THREE.Mesh(flatRing(z.radius - 0.18, z.radius, 64), addMat(color, edgeA * za * lt));
      outline.position.y = 0.11;
      // v3: the fill is the colour at 60% and the seal is tinted by it (was white x the rune texture): pale cyan
      // fill + white-tinted seal made Yun's 6 m ult target a near-white wash (1.5-2% of the box on their own)
      const fill = new THREE.Mesh(flatCircle(1), addMat(new THREE.Color(color).multiplyScalar(0.6).getHex(), 0.28 * za * lt));
      fill.position.y = 0.1;
      g.add(outline, fill);
      let seal: THREE.Mesh | null = null;
      if (map) { seal = new THREE.Mesh(flatPlane(z.radius * 2), addMat(color, 0.85 * za * lt, map)); seal.position.y = 0.12; g.add(seal); }
      // Tier 1 C: an enemy telegraph carries a red edge just outside its own colour. Dark-red body + hot rim,
      // alpha-blended, so it reads on warm dirt and sunlit paving alike; it pulses faster as the strike nears.
      let edge: FxUniforms | null = null;
      if (enemy) {
        const { m, u } = this.pool.get(FX_PLANE);
        const S = z.radius + 0.45;
        m.scale.set(S, 1, S);
        m.position.y = 0.115;
        setRamp(u, 0xe0202c, { dark: 0.4, hotColor: 0xff6a3a, hot: 1.1 });
        u.uShape.value = Shape.Ring;
        u.uShapeA.value.set((z.radius + 0.12) / S, 0.1 / S, 0, 0.5);
        u.uNoiseAmt.value = 0.2; u.uNScale.value.set(6, 1); u.uScroll.value.set(0.25, 0);
        u.uAdd.value = 0; u.uHotAdd.value = 0.45; u.uDensity.value = 2.2; u.uHotAt.value = 0.95; u.uRim.value = 0;
        g.add(m);
        pooled.push(m);
        edge = u;
      }
      return (zz: Zone, _dt: number, t: number) => {
        const k = Math.min(1, zz.age / Math.max(0.05, zz.delay));
        fill.scale.set(z.radius * k, 1, z.radius * k);
        (fill.material as THREE.MeshBasicMaterial).opacity = (0.18 + 0.2 * k) * za * lt;
        if (seal) seal.rotation.y = t * 1.5;
        const done = zz.age > zz.delay + 0.1 && zz.ticks <= 0;
        const oa = done ? Math.max(0, 0.9 - (zz.age - zz.delay) * 3) : 0.9;
        (outline.material as THREE.MeshBasicMaterial).opacity = oa * za * lt * ek;
        if (edge) {
          edge.uTime.value = t;
          edge.uOpacity.value = (oa / 0.9) * (0.8 + 0.2 * k);
          edge.uFlash.value = done ? 0 : 0.3 * k * (0.5 + 0.5 * Math.sin(t * (8 + 10 * k)));
        }
      };
    };
    const v = this.zoneBody(z, g, za, telegraph);
    if (pooled.length) v.end = () => { for (const m of pooled) this.pool.release(m); pooled.length = 0; };
    fadeTransparent(g, za);
    return v;
  }

  private zoneBody(z: Zone, g: THREE.Group, za: number, telegraph: (color: number, map: THREE.Texture | null, edgeA?: number) => ZoneView['update']): ZoneView {
    switch (z.kind) {
      case 'swordLotus': {
        const blades: THREE.Object3D[] = [];
        for (let i = 0; i < 8; i++) {
          const s = swordMesh(0x3f8fd8, 0.8); // pdm.120: 0xcff6ff additive blades clipped white (8.8% of the box)
          s.rotation.z = Math.PI / 2;
          const holder = new THREE.Group();
          holder.add(s);
          s.position.x = z.radius * 0.75;
          holder.rotation.y = (i / 8) * Math.PI * 2;
          holder.position.y = 1.1;
          g.add(holder);
          blades.push(holder);
        }
        const disc = new THREE.Mesh(flatPlane(z.radius * 2.1), addMat(0x3f9fe8, 0.25, RUNE_BLUE)); // r3: .5 still 4% near-white // pdm.120 r2: 0x9fe8ff rune clipped white (6.5% near-white)
        disc.position.y = 0.12;
        g.add(disc);
        return {
          obj: g,
          a: za,
          update: (zz, dt, t) => {
            g.position.set(zz.x, 0, zz.z);
            blades.forEach((b, i) => { b.rotation.y = (i / 8) * Math.PI * 2 + t * 14; });
            disc.rotation.y = -t * 3;
            (disc.material as THREE.MeshBasicMaterial).opacity = Math.min(0.6, zz.life * 2) * za;
            if (Math.random() < 0.6) { // v3: frost flakes riding the blade ring (were round glow motes)
              const a = Math.random() * Math.PI * 2;
              this.sp(ST.flake, zz.x + Math.cos(a) * z.radius * 0.8, 1.1, zz.z + Math.sin(a) * z.radius * 0.8, -Math.sin(a) * 6, 0.5, Math.cos(a) * 6, 0x7fc8ff, 0.5, 0.3, 0, 3);
            }
          },
        };
      }
      // v3 pale check: 0x8fe3ff with a .9 additive outline clipped pale cyan-white on the bridge planks and paving
      // (the ring was most of the ult's pale pixels besides the steel blades); Yun blue, outline .55
      case 'swordRain': return { obj: g, a: za, update: telegraph(0x3f9fe8, RUNE_BLUE, 0.55) };
      case 'lightningSeal': return { obj: g, a: za, update: telegraph(0xffe066, RUNE_GOLD) };
      case 'buddhaPalm': {
        const up = telegraph(0xffc107, RUNE_GOLD);
        const palm = giantPalm();
        palm.position.y = 18;
        palm.scale.setScalar(z.radius / 3.2);
        g.add(palm);
        return {
          obj: g,
          a: za,
          update: (zz, dt, t) => {
            up(zz, dt, t);
            const k = Math.min(1, zz.age / zz.delay);
            palm.position.y = 0.8 + 17 * (1 - k * k);
            palm.rotation.y = 0.4;
            palm.visible = zz.age < zz.delay + 0.5;
            palm.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && 'opacity' in m) (m as THREE.MeshBasicMaterial).opacity = za * (zz.age > zz.delay ? Math.max(0, 0.9 - (zz.age - zz.delay) * 2) : 0.9); });
          },
        };
      }
      case 'tribulation': {
        const cloud = new THREE.Group();
        for (let i = 0; i < 9; i++) {
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: i % 2 ? 0x37304f : 0x4a4168, transparent: true, opacity: 0.85, depthWrite: false }));
          const a = (i / 9) * Math.PI * 2;
          s.position.set(Math.cos(a) * 4, 14 + Math.random() * 1.5, Math.sin(a) * 4);
          s.scale.set(9, 5, 1);
          cloud.add(s);
        }
        g.add(cloud);
        const disc = new THREE.Mesh(flatRing(z.radius - 0.2, z.radius, 64), addMat(0xffe066, 0.5));
        disc.position.y = 0.1;
        g.add(disc);
        return {
          obj: g,
          a: za,
          update: (zz, _dt, t) => {
            g.position.set(zz.x, 0, zz.z);
            cloud.rotation.y = t * 0.6;
            const fade = Math.min(1, zz.life * 2) * za;
            cloud.children.forEach((c) => ((c as THREE.Sprite).material.opacity = 0.85 * fade));
            (disc.material as THREE.MeshBasicMaterial).opacity = 0.4 * fade;
          },
        };
      }
      case 'goldenBell': {
        // pdm.56: fresnel shell, bright at the silhouette and clear in the middle. The flat 12% additive dome
        // turned a blue minion inside it grey (rgb 119,123,125, sat 0.28)
        const bell = new THREE.Mesh(new THREE.SphereGeometry(1.25, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), bellMat(0xc99a1e));
        bell.scale.set(1, 2.15, 1); // r2: dome ~1.1x hero height // pdm.62 r1: self-only shield; the 2 m dome read as an ally zone (1.8x hero height)
        const rim = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.07, 6, 32), addMat(0xc99a1e, 0.5)); // pdm.37: was cream over the caster
        rim.rotation.x = Math.PI / 2;
        rim.position.y = 0.5;
        const runes = new THREE.Mesh(flatPlane(2.3), addMat(0xd9822b, 0.35, RUNE_GOLD));
        runes.position.y = 0.12;
        g.add(bell, rim, runes);
        return {
          obj: g,
          a: za,
          update: (zz, _dt, t) => {
            g.position.set(zz.x, 0, zz.z);
            bell.rotation.y = t;
            runes.rotation.y = -t * 2;
            const fade = Math.min(1, zz.life * 3) * za;
            (bell.material as THREE.ShaderMaterial).uniforms.opacity.value = (0.12 + Math.sin(t * 8) * 0.03) * fade;
            (rim.material as THREE.MeshBasicMaterial).opacity = 0.5 * fade;
          },
        };
      }
      case 'lotusTrap': {
        const fl = lotusFlower(0xff6f9f);
        fl.scale.setScalar(0.9);
        const ring = new THREE.Mesh(flatPlane(z.radius * 2.2), addMat(0xff9ec4, 0.4, RUNE_PINK));
        ring.position.y = 0.1;
        g.add(fl, ring);
        return {
          obj: g,
          a: za,
          update: (zz, _dt, t) => {
            const armed = zz.age >= zz.delay;
            fl.scale.setScalar(Math.min(0.9, zz.age * 2.5) * (armed ? 1 + Math.sin(t * 4) * 0.05 : 1));
            ring.rotation.y = t * 0.8;
            (ring.material as THREE.MeshBasicMaterial).opacity = (armed ? 0.32 : 0.12) * za;
          },
        };
      }
      case 'bossSlam': case 'toadQuake': return { obj: g, a: za, update: telegraph(z.kind === 'bossSlam' ? 0xff2d55 : 0xffb300, RUNE_RED) };
      default: return { obj: g, a: za, update: telegraph(0xffffff, null) };
    }
  }

  // ---------------------------------------------------- ownership (Tier 1 C)
  /** own / enemy / neutral effects at full strength, an ally's at ALLY_A */
  private ownerA(w: World, id: number | undefined): number {
    if (id === undefined) return 1;
    const p = w.player, u = w.get(id);
    if (!p || !u || u.id === p.id || u.team !== p.team) return 1;
    return ALLY_A;
  }

  private isEnemy(w: World, team: number): boolean {
    const p = w.player;
    return !!p && team !== p.team;
  }

  private remember(m: Map<number, number>, k: number, v: number) {
    m.set(k, v);
    if (m.size > 400) m.delete(m.keys().next().value!);
  }

  /** owner opacity for the effects an event starts */
  private eventA(e: GameEvent, w: World): number {
    switch (e.t) {
      case 'zone': {
        let owner = this.zoneOwner.get(e.zone);
        if (owner === undefined) { const z = w.zones.find((q) => q.id === e.zone); if (z) { owner = z.owner; this.remember(this.zoneOwner, e.zone, owner); } }
        return this.ownerA(w, owner);
      }
      case 'projectile': {
        let owner = this.projOwner.get(e.proj);
        if (owner === undefined) {
          const p = w.projectiles.find((q) => q.id === e.proj);
          if (p) { owner = p.owner; this.remember(this.projOwner, e.proj, owner); this.remember(this.projTeam, e.proj, p.team); }
        }
        return this.ownerA(w, owner);
      }
      case 'cast': case 'basic': case 'dodge': return this.ownerA(w, e.unit);
      default: return 1;
    }
  }

  // ---------------------------------------------------- events
  /** pdm.32: the Abyss Behemoth breaking out of its pit: glyph ring ramps up, the ground cracks with dark
   *  debris, a violet column, and a roar wave timed to the body cresting the rim (~0.9 s, see models rise). */
  bossAwaken(x: number, z: number) {
    // critic r1: the pit should open DARK, not glow: a normal-blend abyss decal under a fainter glyph ring
    const pit = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2a1a40, transparent: true, opacity: 0, depthWrite: false }));
    pit.position.set(x, 0.11, z);
    pit.scale.set(6.7, 1, 6.7); // closes the lavender band up to the rim glow
    pit.renderOrder = 1;
    this.push(pit, 2.2, (fx) => {
      const t = fx.age;
      (pit.material as THREE.MeshBasicMaterial).opacity = 0.2 * Math.min(1, t / 0.3) * (t > 1.6 ? Math.max(0, 1 - (t - 1.6) / 0.6) : 1);
    });
    this.mark(x, z, 7.5, 0x6a2cc0, 1.6, 0.22);
    for (let i = 0; i < 3; i++) this.later(i * 0.25, () => this.mark(x, z, 4 + i * 1.6, 0x7a34c8, 0.9, 0.3));
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.random() * 4.5;
      this.sp(ST.chunk, x + Math.cos(a) * d, 0.3, z + Math.sin(a) * d, Math.cos(a) * 2, 5 + Math.random() * 5, Math.sin(a) * 2,
        Math.random() < 0.5 ? 0x2a2230 : 0x40343c, 0.35 + Math.random() * 0.3, 1.4, 14, 0.2, 0); // v3: dark rock chunks (were round soft motes)
    }
    // (critic r1: the column drew over the rising body; dropped. The body itself is the vertical beat.)
    this.later(0.9, () => {
      this.shockwave(x, z, 9.5, 0x7a3ad0, 0x6a4a9a, 10, 0.4); // pdm.75 r1: abyss dust violet, not a black cloud // stays inside the hero line, abyss-dark dust
      for (let i = 0; i < 14; i++) { // critic r2: 14 scattered motes, not a dotted 28-ring
        const a = (i / 14) * Math.PI * 2 + (Math.random() - 0.5) * 0.8, sp = 5 + Math.random() * 3;
        this.add.emit(x + Math.cos(a) * 3, 0.6, z + Math.sin(a) * 3, Math.cos(a) * sp, 2, Math.sin(a) * sp, this.tmpCol.set(0x6a34b0), 0.35, 0.6, 4, 2.5);
      }
      for (let i = 0; i < 24; i++) {
        const a = Math.random() * Math.PI * 2, d = 2 + Math.random() * 3;
        this.sp(ST.smoke, x + Math.cos(a) * d, 0.5, z + Math.sin(a) * d, Math.cos(a) * 1.2, 1.2, Math.sin(a) * 1.2, 0x6a4a9a, 1.15, 0.8, -0.1, 0.4, 1.2);
      }
    });
  }

  handle(e: GameEvent, w: World) {
    const a = this.eventA(e, w);
    this.ctxA = a;
    this.ps.alphaMul = a;
    this.handleEvent(e, w);
    this.ctxA = 1;
    this.ps.alphaMul = 1;
  }

  private handleEvent(e: GameEvent, w: World) {
    switch (e.t) {
      case 'announce': {
        if (e.style === 'boss' && /awakened/.test(e.text)) this.bossAwaken(BOSS_PIT.x, BOSS_PIT.z);
        break;
      }
      case 'zone': {
        if (e.phase !== 'trigger') break;
        switch (e.kind) {
          case 'swordRain': {
            for (let i = 0; i < 5; i++) {
              const a = Math.random() * Math.PI * 2, d = Math.random() * e.radius * 0.85;
              this.fallingSword(e.x + Math.cos(a) * d, e.z + Math.sin(a) * d);
            }
            break;
          }
          case 'lightningSeal':
            this.lightning(e.x, e.z, 0xffd54f, 0.35);
            this.lightning(e.x + 1, e.z - 0.6, 0xb39ddb, 0.3);
            this.ring(e.x, e.z, e.radius * 1.2, 0xffe066, 0.5);
            this.crackle(e.x, 0.6, e.z, 8, 8, 0xffe066);
            break;
          case 'bolt': // a Lei ult tribulation tick on a foe (ultLei draws the cosmetic strikes around it)
            // critic r2 #1 follow-up: lightning()'s amber disc + its pale-lilac second core + a 2.5 m pale-lilac ring at
            // .9 + the slow ring summed to a white shell on the foe (the cosmetic strikes alone stayed violet)
            this.bolt(e.x, e.z);
            this.ring(e.x, e.z, 2.0, 0x8a5cff, 0.35, undefined, undefined, 0.5);
            this.crackle(e.x, 0.6, e.z, 4, 7, 0xa58cff, false);
            break;
          case 'quake':
            this.shockwave(e.x, e.z, e.radius, 0xffc46b, 0xc2b398, 8, 0.4); // pdm.75: warm light dust, was mud 0x5e4630 // pdm.37: default pale smoke washed the caster out
            this.chunks(e.x, e.z, 10, e.radius * 0.5, 6, false);
            break;
          case 'roar':
            // pdm.37: was a pale-gold wash over the caster; amber + iron-earth dust
            this.ring(e.x, e.z, e.radius, 0xd9822b, 0.4);
            this.ring(e.x, e.z, e.radius * 1.3, 0x8a5a2b, 0.55, 0.12, 0.35, 0.5);
            this.burst(e.x, 1.2, e.z, 10, 0xffb74d, 12, 0.4, 0.35, 0, 0.5, ST.spark);
            this.smoke(e.x, e.z, 12, 0xb8a98e, e.radius * 0.6);
            this.chunks(e.x, e.z, 6, e.radius * 0.4, 5, false);
            break;
          case 'buddhaPalm':
            this.shockwave(e.x, e.z, e.radius * 1.3, 0xffd54f);
            this.chunks(e.x, e.z, 12, e.radius * 0.6, 7, false);
            break; // pdm.25: the signature palm (ultShi) carries this moment; the extra gold column washed white
          case 'lotusTrap':
            this.burst(e.x, 0.6, e.z, 12, 0xff6f9f, 6, 0.8, 0.6, 2, 3);
            this.petals(e.x, 0.8, e.z, 18, 4, 0xff9ec4, 0xd0203f);
            this.ring(e.x, e.z, 3, 0xff9ec4, 0.5);
            break;
          case 'bossSlam': case 'toadQuake':
            this.shockwave(e.x, e.z, e.radius, e.kind === 'bossSlam' ? 0xd14bff : 0xffc400);
            this.chunks(e.x, e.z, 10, e.radius * 0.5, 7, false);
            break;
        }
        break;
      }
      case 'projectile':
        if (e.phase === 'spawn' && e.kind === 'towerbolt') {
          // firing glint at the pagoda orb (~8.5 m)
          const tc = TEAM_COL[this.projTeam.get(e.proj) ?? w.projectiles.find((q) => q.id === e.proj)?.team ?? 0] ?? TEAM_COL[0];
          this.burst(e.x, 8.5, e.z, 8, tc.getHex(), 3, 0.3, 0.45, 0, 0);
        }
        if (e.phase === 'hit') {
          const pt = e.kind === 'towerbolt' ? this.projTeam.get(e.proj) : undefined;
          const col = e.kind === 'thunderTalisman' ? 0xfff59d : e.kind === 'frostBlade' ? 0x9fe8ff : e.kind === 'bloodLotus' || e.kind === 'petalArrow' || e.kind === 'arrow' ? 0xff6f9f : e.kind === 'towerbolt' ? (TEAM_COL[pt ?? 0] ?? TEAM_COL[0]).getHex() : 0xffcc80;
          if (e.kind === 'towerbolt') this.ring(e.x, e.z, 1.4, col, 0.3);
          this.burst(e.x, 1.2, e.z, e.kind === 'thunderTalisman' ? 10 : 8, e.kind === 'thunderTalisman' ? 0xffc107 : col, e.kind === 'thunderTalisman' ? 8 : 4, 0.35, 0.5, 3, 2, ST.spark);
          if (e.kind === 'thunderTalisman') { this.ring(e.x, e.z, 2.6, 0xffd54f, 0.35); /* critic r1 #4: 0xfff59d read cream (S .27) */ this.lightning(e.x, e.z, 0xffd54f, 0.2, 8); this.crackle(e.x, 1.2, e.z, 6, 8, 0xb89cff); /* r2 #4: gold zigs on the gold disc had no contrast */ }
          else if (e.kind === 'talisman') this.crackle(e.x, 1.2, e.z, 2, 5, 0xffe066);
          else if (e.kind === 'frostBlade') this.shards(e.x, 1.2, e.z, 7, 5);
          else if (e.kind === 'bloodLotus') this.petals(e.x, 1.2, e.z, 12, 5, 0xff6b81, 0xd0203f);
          else if (e.kind === 'arrow' || e.kind === 'petalArrow') this.petals(e.x, 1.2, e.z, 3, 2.5);
        }
        break;
      case 'cast': {
        const u = w.get(e.unit);
        if (!u) break;
        if (e.skill === 'pill') { this.burst(u.x, 1, u.z, 20, 0x8cff9e, 3, 0.9, 0.5, -2, 1); break; }
        const hid = u.heroId;
        if (u.kind === 'hero' && e.slot === 4) {
          // pdm.15: every ultimate gets a team-coloured ground mark and a double shockwave, so the
          // moment reads at game zoom and both teams can tell whose it is
          const tc = TEAM_COL[u.team].getHex();
          this.disc(u.x, u.z, 3.5, tc, 0.9, GLOW, 0, 0.35); // pdm.138: hard-edged additive .8 disc clipped to white on stone
          this.ring(u.x, u.z, 4, tc, 0.45, 0.12, 0.35, 0.3); // pdm.138 r1: hard 4 m edge (dL 93 / 12 px)
          this.ring(u.x, u.z, 2.8, TEAM_COL[u.team].clone().multiplyScalar(0.6).getHex(), 0.35); // pdm.26: was white, read as a cream ring on stone
        }
        if (hid === 'yun' && e.slot === 1) {
          this.burst(u.x, 1, u.z, 10, 0x4fc3f7, 5, 0.5, 0.5, 0, 1);
          // pdm.36: frost streak along the dash path (the per-frame trail is in update())
          const sx = e.x ?? u.x, sz = e.z ?? u.z, tx = e.tx ?? sx, tz = e.tz ?? sz;
          for (let i = 0; i <= 12; i++) { // pdm.75 r2: 24 x 0.8 m pale puffs fogged over the target (2433 px, S .34)
            const f = i / 12;
            this.soft.emit(sx + (tx - sx) * f, 0.2, sz + (tz - sz) * f, 0, 0.1, 0, this.tmpCol.set(0x29b6f6), 0.4, 0.3, 0, 0.5, 0.2);
            if (i % 3 === 1) this.sp(ST.shard, sx + (tx - sx) * f, 0.5, sz + (tz - sz) * f, (Math.random() - 0.5) * 2, 1.5 + Math.random() * 1.5, (Math.random() - 0.5) * 2, 0x8fd2ff, 0.42, 0.45, 9, 1.5); // v3: ice shards kicked up along the dash
          }
        }
        if (hid === 'yun' && e.slot === 4) this.ultYun(e.x ?? u.x, e.z ?? u.z);
        if (hid === 'lei' && e.slot === 3) { for (let i = 0; i < 14; i++) { // pdm.36 r2: normal-blend violet (additive went grey on grass)
            const a = Math.random() * Math.PI * 2, sp = 2 + Math.random() * 4;
            this.soft.emit(e.x, 1, e.z, Math.cos(a) * sp, 1 + Math.random(), Math.sin(a) * sp, this.tmpCol.set(0x7e57c2), 0.6, 0.4, 0, 0.3, 0.3);
          }
          this.ring(e.x, e.z, 1.5, 0x9c4dff, 0.4, 0.12, 0.5); this.burst(u.x, 1, u.z, 6, 0xffc107, 5, 0.5, 0.5, 0, 2); this.crackle(u.x, 1, u.z, 6, 6, 0xffc107, false); this.ring(u.x, u.z, 2, 0xffd54f, 0.4); }
        if (hid === 'lei' && e.slot === 4) this.ultLei(w, u);
        if (hid === 'shi' && e.slot === 2) { this.ring(u.x, u.z, 2.4, 0xd9822b, 0.35); }
        if (hid === 'shi' && e.slot === 1) { // pdm.37: Mountain Leap had no VFX of its own
          for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2, d = Math.random() * 1.2;
            this.sp(ST.smoke, u.x + Math.cos(a) * d, 0.3, u.z + Math.sin(a) * d, Math.cos(a) * 1.5, 0.8, Math.sin(a) * 1.5, 0xb8a98e, 0.5, 0.4, -0.2, 1.5, 0.5);
          }
          this.chunks(u.x, u.z, 5, 0.8, 3, false); // v3: the take-off cracks the ground
          this.ring(u.x, u.z, 2, 0xd9822b, 0.35);
          if (e.tx !== undefined && e.tz !== undefined) this.disc(e.tx, e.tz, 3.6, 0xd9822b, 0.45, null, 0, 0.25);
        }
        if (hid === 'shi' && e.slot === 4) this.ultShi(e.x ?? u.x, e.z ?? u.z, u.facing);
        if (hid === 'hua' && e.slot === 3) {
          this.burst(e.x ?? u.x, 1, e.z ?? u.z, 8, 0xff9ec4, 5, 0.9, 0.5, -1, 1);
          const sx = e.x ?? u.x, sz = e.z ?? u.z, tx = e.tx ?? u.x, tz = e.tz ?? u.z; // pdm.37: petals along the drift path
          for (let i = 0; i < 14; i++) {
            const f = i / 13;
            this.sp(ST.petal, sx + (tx - sx) * f + (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 0.6, sz + (tz - sz) * f + (Math.random() - 0.5) * 1.6,
              (Math.random() - 0.5) * 1.2, 0.2 + Math.random() * 0.6, (Math.random() - 0.5) * 1.2, i % 2 ? 0xff8fb1 : 0xb3203a, i % 2 ? 0.36 + Math.random() * 0.3 : 0.5 + Math.random() * 0.25, 0.6 + Math.random() * 0.4, 0.4, 0.5, 0); // v3: real petals (were round soft dots)
          }
        }
        if (hid === 'hua' && e.slot === 4) { this.ultHua(u.x, u.z, u.facing); this.burst(u.x, 1.4, u.z, 10, 0xff6fd8, 6, 0.7, 0.6, 0, 2); this.petals(u.x, 1.4, u.z, 14, 5, 0xff6fd8, 0x9a2a9a); }
        break;
      }
      case 'basic': {
        const u = w.get(e.unit), t = w.get(e.target);
        if (!u || !t) break;
        if (!e.ranged) {
          const col = u.kind === 'hero' ? (u.heroId === 'yun' ? 0x6fcfff /* pdm.56: 0xbff3ff was near-white */ : u.heroId === 'shi' ? 0xffd54f : [0x109cff, 0xff2020][u.team] ?? TEAM_COL[u.team].getHex() /* pdm.56 r2: white fan washed the target; pdm.75 r1: weakest channel <= 0x20 so peak 1.15 stays team-coloured */) : u.kind === 'boss' ? 0xd14bff : 0xffffff;
          if (u.kind === 'hero' || u.kind === 'boss' || u.variant === 'boar') {
            this.slash(u.x, u.z, u.facing, col, u.kind === 'boss' ? 5 : u.heroId === 'shi' ? 2.0 : 2.8, Math.PI * 0.9, u.kind === 'boss' ? 2.5 : 1.1, u.animTag === 'b', u.kind === 'hero' && u.heroId !== 'yun' && u.heroId !== 'shi' ? 1.15 /* pdm.75: 0.8 read as nothing in the fight frame */ : u.heroId === 'yun' ? 1.2 /* r2: 1.6 clipped G/B */ : 1.6);
          }
          // pdm.56: burst at the contact edge, not the target's centre, 4 not 6, cream not pure white: the white
          // additive burst over the body read a red minion as salmon (206,118,120)
          const dx = u.x - t.x, dz = u.z - t.z, d = Math.hypot(dx, dz) || 1;
          const cx = t.x + (dx / d) * 0.6, cz = t.z + (dz / d) * 0.6;
          this.burst(cx, 1.1, cz, 4, col === 0xffffff ? 0xfff0d0 : col, 1.5, 0.3, 0.4, 3, 2); // speed 4 -> 1.5: max travel 0.54 m < 0.6 m offset, stays off the body
          // pdm.75: 2-frame hit flash (14-20 px), cream core at the contact edge, off the target body
          if (u.kind === 'hero' || u.kind === 'boss') this.add.emit(cx, 1.15, cz, 0, 0, 0, this.tmpCol.set(u.team === 1 ? 0xff6a6a : 0x5ab8ff), 0.7, 0.12, /* r3: 1.4 cream over light targets = 270 white px */ 0, 0, 0); // r1: visible (4 frames was missed), team-lightened not cream
          if (u.kind === 'hero') {
            // pdm.15: impact spark at the contact point in the attacker's team colour (who hit whom)
            this.ring(t.x, t.z, 1.6, u.team === 1 ? 0xff7060 : 0x6ac4ff, 0.2, 0.1, 0.25, 0.55); // pdm.117: ground shock ring under the hit target
            this.burst(cx, 1.2, cz, 10, this.tmpCol.copy(TEAM_COL[u.team]).multiplyScalar(u.team === 0 ? 1.25 : 1.6) /* pdm.78 r2/r3: HDR core so bloom picks up a saturated spark; blue clipped at 1.6 */, 2.0, 0.35, 0.40 /* pdm.75 r1 */, 0, 1, ST.spark); // pdm.56 r2: speed 5 -> 2 (travel 0.9 -> 0.36 m), stays off the target body
            if (u.heroId === 'yun') this.shards(cx, 1.1, cz, 3, 3); // v3: hero signature on the hit
            else if (u.heroId === 'shi') this.chunks(cx, cz, 3, 0.3, 3, false);
          }
        }
        break;
      }
      case 'dodge': {
        const u = w.get(e.unit);
        if (u) { // pdm.40: smoke was 5-7x bigger/longer than the 0.21 s roll
          for (let i = 0; i < 3; i++) {
            const a = Math.random() * Math.PI * 2;
            this.sp(ST.smoke, u.x + Math.cos(a) * 0.3, 0.4, u.z + Math.sin(a) * 0.3, Math.cos(a), 0.6, Math.sin(a), 0xb4b8bc, (0.7 + Math.random() * 0.3) * 0.7, 0.5 + Math.random() * 0.2, 0, 1.5, 0.8);
          }
        } // critic: pale dust stacked to white; ground-tinted, fewer
        break;
      }
      case 'death': {
        const u = w.get(e.unit);
        if (!u) break;
        if (u.kind === 'hero') { // pdm.25: soul motes in team colour rising, no white column
          // pdm.43 r1: 16 bigger, brighter team motes starting above the dust so they read as rising
          const soul = this.tmpCol.copy(TEAM_COL[u.team]).multiplyScalar(1.6);
          for (let i = 0; i < 16; i++) { const a = Math.random() * Math.PI * 2, d = Math.random() * 0.8; this.add.emit(e.x + Math.cos(a) * d, 0.8 + Math.random() * 0.8, e.z + Math.sin(a) * d, 0, 2.5 + Math.random() * 2.5, 0, soul, 0.5, 1.3, -0.4, 0.4); }
          // pdm.43: small short stone dust (was 8x 0x5a5650 size 1.4-2.4: a dark mud cloud left after every kill;
          // r1: then pale fog). Below sunlit-lane luminance, 0.7-1.1 m, gone in < 0.9 s.
          for (let i = 0; i < 5; i++) { const a = Math.random() * Math.PI * 2, d = Math.random() * 0.6; this.sp(ST.smoke, e.x + Math.cos(a) * d, 0.3 + Math.random() * 0.3, e.z + Math.sin(a) * d, Math.cos(a) * 0.8, 0.6 + Math.random() * 0.6, Math.sin(a) * 0.8, 0x8a8274, (0.7 + Math.random() * 0.4) * 0.7, 0.6 + Math.random() * 0.3, -0.3, 1.8, 1.2); }
          this.burst(e.x, 1.2, e.z, 24, TEAM_COL[u.team].getHex(), 6, 1.0, 0.6, -1, 3);
        }
        else if (u.kind === 'tower' || u.kind === 'core') {
          // critic r1 #1: 80 + 30 white-hot sparks and 42 puffs: 3.1% white, saturation .39 -> .27. Fewer, smaller, hued
          this.smoke(e.x, e.z, 12, 0x8e8a84, 4, 1.0); // ruin smoke keeps a long life
          this.burst(e.x, 4, e.z, 48, TEAM_COL[u.team].getHex(), 12, 1.2, 0.7, 8, 6, ST.sparkSoft);
          this.shockwave(e.x, e.z, 9, TEAM_COL[u.team].clone().multiplyScalar(0.7).getHex(), undefined, 8); // pdm.26: was white
          this.chunks(e.x, e.z, 14, 3, 9, false); // v3: masonry debris
          this.smolder(e.x, e.z, 8);
        }
        else if (u.kind === 'boss') { this.burst(e.x, 2, e.z, 45, new THREE.Color(u.variant === 'behemoth' ? 0xd14bff : 0xffd54f).multiplyScalar(0.6), 10, 1.5, 0.6, 2, 6); /* pdm.138: 120 x 0.9 additive sparks */ this.pillar(e.x, e.z, u.variant === 'behemoth' ? 0xd14bff : 0xffd54f, 2, 3, 20); }
        else if (u.variant === 'puppet' || u.variant === 'lantern') { this.burst(e.x, 1, e.z, 14, 0xf5f0e6, 3, 0.9, 0.5, 2, 3); }
        else if (u.kind === 'minion') this.burst(e.x, 1, e.z, 10, u.team === 1 ? new THREE.Color(0xcc273f).multiplyScalar(0.6) : TEAM_COL[u.team].clone().multiplyScalar(0.6), 3, 1.0, 0.5, -1, 2); // r2: additive red cored toward orange (hue +27) // pdm.141: was one teal (171 deg) for every death
        else { this.burst(e.x, 1, e.z, 10, 0xb08850, 3, 1.0, 0.5, -1, 2); this.smoke(e.x, e.z, 4, 0x8e8a84, 1.2, 0.6); } // pdm.141: beasts: earthy sparks + dust
        break;
      }
      case 'levelup': {
        const u = w.get(e.unit);
        if (!u) break;
        if (e.breakthrough) { this.pillar(u.x, u.z, 0xffb22e, 1.2, 1.1, 9); this.ringBurst(u.x, u.z, 1, 14, 0xffe082, 8); this.ring(u.x, u.z, 4, TEAM_COL[u.team].getHex(), 0.6); this.disc(u.x, u.z, 3.5, TEAM_COL[u.team].getHex(), 0.9, null, 0, 0.35); } // pdm.75 r2: op .8 disc blew out (1174 white px) // pdm.8: shorter pillar (was 26 m, reached the camera), team-coloured ground mark
        else { this.risingRings(u.x, u.z, 0xffc23a, 3, 1.3); this.burst(u.x, 1, u.z, 10, 0xe8c25a, 3, 0.7, 0.35, -1, 2); }
        break;
      }
      case 'pickup': this.burst(e.x, 1, e.z, 40, 0x7dff9a, 6, 1, 0.6, -1, 3); this.ring(e.x, e.z, 3, 0x7dff9a, 0.5); break;
      case 'spawn': {
        const u = w.get(e.unit);
        if (u && u.kind === 'hero') this.pillar(u.x, u.z, u.team === 0 ? 0x2f62ff : 0xe0303a, 1, 1.1, 10); // true team hue, not the cyan UI blue
        if (u && u.kind === 'boss' && u.variant !== 'behemoth') this.shockwave(u.x, u.z, 8, 0xffd54f); // behemoth: bossAwaken owns the moment (critic r2 #2)
        break;
      }
      case 'recall': {
        const u = w.get(e.unit);
        if (!u) break;
        if (e.phase === 'start') this.ring(u.x, u.z, 2.2, 0x9fd8ff, 0.6);
        if (e.phase === 'done') { this.pillar(u.x, u.z, 0x9fd8ff, 1.0, 1.2, 12); this.ringBurst(u.x, u.z, 1, 30, 0x9fd8ff, 6); }
        break;
      }
      case 'heal': if (e.amount > 30) this.burst(e.x, 1, e.z, 6, 0x8cff9e, 2, 0.8, 0.4, -2, 1); break;
    }
  }

  fallingSword(x: number, z: number) {
    const s = swordMesh(0x5ab8ff); // pdm.117 r3: 0xcff6ff blades read white (S .11), team blue keeps Yun's frost identity
    s.scale.setScalar(1.6);
    s.position.set(x + 2, 14, z - 2);
    const delay = Math.random() * 0.15;
    this.push(s, 0.9 + delay, (fx) => {
      const t = Math.max(0, fx.age - delay);
      const k = easeInQuad(Math.min(1, t / 0.22)); // v3: accelerates into the ground
      s.position.set(x + 2 * (1 - k), 4.2 + 10 * (1 - k), z - 2 * (1 - k));
      s.rotation.z = -0.15 * (1 - k);
      if (k >= 1 && !(s.userData.hit)) {
        s.userData.hit = true;
        this.burst(x, 0.3, z, 6, 0x6fcfff, 6, 0.35, 0.45, 6, 3, ST.spark);
        this.shards(x, 0.4, z, 4, 5);
        this.ring(x, z, 1.6, 0x4fb4ff, 0.3);
      }
      const fade = (fx.age > fx.life - 0.3 ? (fx.life - fx.age) / 0.3 : 1) * fx.a;
      s.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined; if (m) { m.transparent = true; m.opacity = fade; } });
    });
  }

  // ---------------------------------------------------- per-frame sync
  update(w: World, dt: number) {
    this.time += dt;
    for (const u of w.units) { // pdm.36: Yun's Frost Dash leaves a frost trail
      if (!u.dash || !u.alive || u.heroId !== 'yun' || u.anim === 'dodge') continue;
      for (let k = 0; k < 3; k++)
        this.soft.emit(u.x + (Math.random() - 0.5) * 0.5, 0.25, u.z + (Math.random() - 0.5) * 0.5, 0, 0.3, 0, this.tmpCol.set(0x4fc3f7), 0.5, 0.45, 0, 1, 0.5);
    }
    // projectiles
    const seenP = new Set<number>();
    for (const p of w.projectiles) {
      if (!p.alive) continue;
      seenP.add(p.id);
      let v = this.projViews.get(p.id);
      if (!v) {
        v = this.makeProjectile(p);
        fadeTransparent(v, this.ownerA(w, p.owner)); // critic r1 #5: ally glows drew at 100% (only their trails were faded)
        this.projViews.set(p.id, v); this.root.add(v);
      }
      v.position.x = p.x; v.position.z = p.z;
      v.rotation.y = -Math.atan2(p.dz, p.dx);
      const spin = v.getObjectByName('spin');
      if (spin) spin.rotation.x += dt * 14;
      this.ps.alphaMul = this.ownerA(w, p.owner);
      this.trail(p);
    }
    this.ps.alphaMul = 1;
    for (const [id, v] of this.projViews) if (!seenP.has(id)) { this.root.remove(v); this.projViews.delete(id); disposeTree(v); }
    // zones
    const seenZ = new Set<number>();
    for (const z of w.zones) {
      if (!z.alive) continue;
      seenZ.add(z.id);
      let v = this.zoneViews.get(z.id);
      if (!v) { v = this.makeZone(z, w); this.zoneViews.set(z.id, v); this.root.add(v.obj); }
      this.ps.alphaMul = v.a;
      v.update(z, dt, this.time);
    }
    this.ps.alphaMul = 1;
    for (const [id, v] of this.zoneViews) if (!seenZ.has(id)) { v.end?.(); this.root.remove(v.obj); this.zoneViews.delete(id); disposeTree(v.obj); }
    // transient fx: each runs with its own owner opacity, so effects it spawns inherit it
    for (let i = 0; i < this.fx.length; i++) {
      const f = this.fx[i];
      f.age += dt;
      this.ctxA = this.ps.alphaMul = f.a;
      f.update(f, dt);
    }
    this.ctxA = this.ps.alphaMul = 1;
    let n = 0;
    for (let i = 0; i < this.fx.length; i++) { const f = this.fx[i]; if (f.age < f.life) this.fx[n++] = f; else this.endFx(f); }
    this.fx.length = n;
    this.ps.update(this.time);
  }

  blossoms: { x: number; z: number; s: number }[] = [];
  lowTier = false;

  /** pdm.23: world life near the camera focus. Soft, slow, low count; nothing that reads as a pickup or a shot. */
  private ambientLife(camX: number, camZ: number) {
    if (this.lowTier) return;
    this.fauna.update(camX, camZ);
    // petals drifting off blossom canopies (soft blend, pink, fall slowly with the wind); v3: real tumbling petals
    for (const b of this.blossoms) {
      if (Math.abs(b.x - camX) > 26 || Math.abs(b.z - camZ) > 20 || Math.random() > 0.05) continue;
      const a = Math.random() * Math.PI * 2, d = Math.random() * 2.2 * b.s;
      this.sp(ST.petal, b.x + Math.cos(a) * d, (3 + Math.random() * 2) * b.s, b.z + Math.sin(a) * d,
        0.7 + Math.random() * 0.4, -0.35, 0.3 + Math.random() * 0.3, Math.random() < 0.6 ? 0xf2a7c3 : 0xf7c5d6, 0.17, 6, 0.06, 0.05);
    }
    // river mist: faint low puffs on the water within view
    // (normal blend has no per-particle opacity here, so the haze is a water-adjacent tint, not white)
    if (Math.random() < 0.04) { // pdm.48: half the puffs
      const along = (camX + camZ) / Math.SQRT2 + (Math.random() - 0.5) * 40;
      const off = Math.sin(along * 0.09) * 2.2 + (Math.random() - 0.5) * 4;
      const x = (along + off) / Math.SQRT2, z = (along - off) / Math.SQRT2;
      if (Math.abs(x - camX) < 26 && Math.abs(z - camZ) < 20 && Math.hypot(x, z) > 8 && Math.hypot(x - BOSS_PIT.x, z - BOSS_PIT.z) > 8.5) {
        // pdm.83: S255 cyan blobs over the pit lip and banks read as stains; quieter colour, smaller, wider exclusion
        if (Math.hypot(x - BOSS_PIT.x, z - BOSS_PIT.z) > 13) this.soft.emit(x, 2.5, z, 0.25, 0.02, 0.25, this.tmpCol.set(0x3c6a70), 1.6, 4, 0, 0.2, 0.25); /* pdm.48: was 0x326e72 size 3.6, read as grey stains */ // pdm.33 r1: high enough that the grown sprite never cuts into the ground
      }
    }
    // boss pit: violet motes rising out of the abyss
    if (Math.abs(BOSS_PIT.x - camX) < 34 && Math.abs(BOSS_PIT.z - camZ) < 28 && Math.random() < 0.45) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * 6.5;
      this.add.emit(BOSS_PIT.x + Math.cos(a) * d, 0.2, BOSS_PIT.z + Math.sin(a) * d, 0, 0.6 + Math.random() * 0.6, 0, this.tmpCol.set(0x9b5cf0), 0.2, 2.5, -0.05, 0.1);
    }
  }

  private lastAmbT = -1;
  ambient(w: World, camX: number, camZ: number) {
    // paused (dt 0): nothing new spawns; motes emitted with a stopped clock would all wake up at once
    const live = this.time !== this.lastAmbT;
    this.lastAmbT = this.time;
    if (!live) { this.ambientStill(w); return; }
    this.ambientLife(camX, camZ);
    // fireflies / spirit motes near the camera focus
    if (Math.random() < 0.5) {
      const x = camX + (Math.random() - 0.5) * 40, z = camZ + (Math.random() - 0.5) * 30;
      this.add.emit(x, 0.5 + Math.random() * 2, z, (Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4, this.tmpCol.set(Math.random() < 0.5 ? 0xd4ffb0 : 0xfff1a8), 0.18, 3 + Math.random() * 2, -0.02, 0.1);
    }
    // pills glow
    for (const p of w.pickups) {
      if (Math.random() < 0.4) this.add.emit(p.x + (Math.random() - 0.5) * 0.8, 0.4, p.z + (Math.random() - 0.5) * 0.8, 0, 2, 0, this.tmpCol.set(0x7dff9a), 0.35, 0.8, 0, 0.5);
    }
    for (const u of w.units) {
      if (u.kind !== 'hero' || !u.alive) {
        const d = u.kind === 'hero' ? this.recallDiscs.get(u.id) : undefined;
        if (d) { this.root.remove(d); this.recallDiscs.delete(u.id); disposeTree(d); }
        continue;
      }
      // pdm.40 movement feel: ground-tinted footstep puffs while running (every ~0.3 s per hero)
      if (u.anim === 'run' && !u.dash) {
        if (this.time - (this.stepT.get(u.id) ?? 0) > 0.3) {
          this.stepT.set(u.id, this.time);
          this.sp(ST.smoke, u.x - Math.cos(u.facing) * 0.4, 0.15, u.z - Math.sin(u.facing) * 0.4, 0, 0.25, 0, 0xa89f8e, 0.36, 0.4, 0, 1.5, 1.2);
        }
      }
      // dodge: short team-coloured streak behind the roll (normal blend, keeps the hue)
      if (u.dash && u.anim === 'dodge') {
        const bx = u.x - Math.cos(u.facing) * 0.3, bz = u.z - Math.sin(u.facing) * 0.3;
        for (let k = 0; k < 3; k++)
          this.soft.emit(bx + (Math.random() - 0.5) * 0.4, 0.3 + Math.random() * 0.3, bz + (Math.random() - 0.5) * 0.4, 0, 0.2, 0, TEAM_COL[u.team] ?? TEAM_COL[0], 0.55, 0.18, 0, 1, -0.6); // r2: ~2 m tapering swish, not a 5 m rail
      }
      // recall channel: spinning blue rune disc under the hero for the whole channel
      let disc = this.recallDiscs.get(u.id);
      if (u.recallAt > 0 && !disc) {
        disc = new THREE.Mesh(flatPlane(1), addMat(0x4aa6f0, 0.48, RUNE_BLUE));
        disc.scale.set(3.2, 1, 3.2);
        disc.renderOrder = 1;
        this.root.add(disc);
        this.recallDiscs.set(u.id, disc);
      } else if (u.recallAt <= 0 && disc) {
        this.root.remove(disc);
        this.recallDiscs.delete(u.id);
        disposeTree(disc);
        disc = undefined;
      }
      if (disc) {
        disc.position.set(u.x, 0.11, u.z);
        disc.rotation.y = this.time * 1.5;
        (disc.material as THREE.MeshBasicMaterial).opacity = 0.48 + Math.sin(this.time * 6) * 0.08;
      }
      if (u.recallAt > 0) {
        if (Math.random() < 0.5) { // pdm.40: 3/frame stacked to white over the rune disc
          const a = Math.random() * Math.PI * 2;
          this.add.emit(u.x + Math.cos(a) * 1.4, 0.2, u.z + Math.sin(a) * 1.4, 0, 3 + Math.random() * 3, 0, this.tmpCol.set(0x4fa8e8), 0.35, 0.7, 0, 0.5);
        }
      }
      if (Math.random() < 0.25 && u.statuses.some((s) => s.type === 'dragonqi')) {
        const a = Math.random() * Math.PI * 2;
        this.add.emit(u.x + Math.cos(a) * 0.9, 0.3, u.z + Math.sin(a) * 0.9, 0, 2.5, 0, this.tmpCol.set(0xffb347), 0.5, 0.7, 0, 0.5);
      }
    }
    this.ps.update(this.time); // upload what the ambient pass emitted this frame
  }

  /** paused frame: recall discs follow their state, nothing is emitted */
  private ambientStill(w: World) {
    for (const [id, d] of this.recallDiscs) {
      const u = w.get(id);
      if (!u || !u.alive || u.recallAt <= 0) { this.root.remove(d); this.recallDiscs.delete(id); disposeTree(d); }
    }
  }
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else if (mat) mat.dispose();
  });
}
