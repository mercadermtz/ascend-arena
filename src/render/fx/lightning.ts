// Ribbon lightning (epic ascend-arena-94r, Tier 2 F).
//
// The old bolts were 1-px GL lines (lost at game zoom, no core/halo) or chains of boxes (read as a white pillar).
// A Bolt is a camera-facing strip along a jagged channel plus up to three forks. The fragment shader draws a
// narrow hot core over a wide coloured halo; the halo blends mostly normally so violet stays violet on bright
// paving, the core adds light. The channel is rebuilt in place every 2-3 frames (no allocation) so the strike
// crackles instead of sitting still. Bolts are pooled: their buffers and materials are reused.
import * as THREE from 'three';

const TRUNK = 14;
const FORKS = 3;
const FORK_PTS = 6;
const PTS = TRUNK + FORKS * FORK_PTS;

const VERT = /* glsl */ `
attribute vec3 aTan;
attribute float aSide;
attribute float aW;
attribute float aI;
varying float vSide;
varying float vI;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec2 t2 = (modelViewMatrix * vec4(aTan, 0.0)).xy;
  float l = length(t2);
  t2 = l > 1e-5 ? t2 / l : vec2(0.0, 1.0);
  mv.xy += vec2(-t2.y, t2.x) * aSide * aW;
  gl_Position = projectionMatrix * mv;
  vSide = aSide;
  vI = aI;
}`;

const FRAG = /* glsl */ `
uniform vec3 uCore, uHalo;
uniform float uOpacity, uCoreW, uHaloAdd, uCoreAdd;
varying float vSide;
varying float vI;
void main() {
  float d = abs(vSide);
  float core = (1.0 - smoothstep(uCoreW * 0.5, uCoreW, d)) * vI;
  float halo = (1.0 - d) * (1.0 - d);
  float a = clamp((core + halo * 0.75 * (0.45 + 0.55 * vI)) * uOpacity, 0.0, 1.0);
  if (a < 0.003) discard;
  vec3 col = mix(uHalo, uCore, core);
  float add = mix(uHaloAdd, uCoreAdd, core);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - add));
}`;

export function createBoltMaterial(): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uCore: { value: new THREE.Color(1, 0.95, 0.7) },
      uHalo: { value: new THREE.Color(0.45, 0.25, 1) },
      uOpacity: { value: 1 },
      uCoreW: { value: 0.2 }, // critic r1 #2: with the wider strips the core stays ~0.1 m
      uHaloAdd: { value: 0.35 },
      uCoreAdd: { value: 0.45 }, // critic r2 #1: .75 additive cores summed to white over bright ground
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  m.customProgramCacheKey = () => 'bolt-v1';
  return m;
}

export interface BoltShape {
  x: number; z: number; top: number;
  /** halo half-width at the top of the trunk, metres */
  width: number;
  /** sideways wander of the channel, metres */
  jitter: number;
  /** 0..3 side branches */
  forks: number;
}

export class Bolt {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  readonly shape: BoltShape = { x: 0, z: 0, top: 14, width: 0.32, jitter: 1, forks: 2 };
  private readonly pos: Float32Array;
  private readonly tan: Float32Array;
  private readonly wid: Float32Array;
  private readonly inten: Float32Array;
  private readonly geo: THREE.BufferGeometry;
  private readonly px = new Float32Array(PTS * 3);
  /** frames until the next re-roll of the channel */
  private flickerIn = 0;

  constructor() {
    const V = PTS * 2;
    this.pos = new Float32Array(V * 3);
    this.tan = new Float32Array(V * 3);
    this.wid = new Float32Array(V);
    this.inten = new Float32Array(V);
    const side = new Float32Array(V);
    for (let i = 0; i < V; i++) side[i] = i % 2 ? 1 : -1;
    const idx: number[] = [];
    const strip = (from: number, n: number) => {
      for (let i = 0; i < n - 1; i++) {
        const a = (from + i) * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    };
    strip(0, TRUNK);
    for (let f = 0; f < FORKS; f++) strip(TRUNK + f * FORK_PTS, FORK_PTS);
    const g = new THREE.BufferGeometry();
    const dyn = (arr: Float32Array, n: number) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', dyn(this.pos, 3));
    g.setAttribute('aTan', dyn(this.tan, 3));
    g.setAttribute('aW', dyn(this.wid, 1));
    g.setAttribute('aI', dyn(this.inten, 1));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(idx);
    this.geo = g;
    this.mat = createBoltMaterial();
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11;
    this.mesh.userData.bolt = this;
  }

  /** set a point (index into the PTS list) */
  private setP(i: number, x: number, y: number, z: number) { this.px[i * 3] = x; this.px[i * 3 + 1] = y; this.px[i * 3 + 2] = z; }

  /** build a new channel for the current shape: jagged trunk sky -> ground, forks off its upper two thirds */
  reroll() {
    const s = this.shape;
    const ox = (Math.random() - 0.5) * 2 * s.jitter, oz = (Math.random() - 0.5) * 2 * s.jitter; // top offset
    for (let i = 0; i < TRUNK; i++) {
      const t = i / (TRUNK - 1);
      // macro lean from the top offset to the strike point + alternating kinks that shrink near the ground
      const amp = s.jitter * (i % 2 ? 0.8 : 0.35) * (1 - t * 0.75) * (i === 0 || i === TRUNK - 1 ? 0 : 1);
      const kx = (Math.random() - 0.5) * 2 * amp, kz = (Math.random() - 0.5) * 2 * amp;
      this.setP(i, s.x + ox * (1 - t) + kx, s.top * (1 - t), s.z + oz * (1 - t) + kz);
    }
    for (let f = 0; f < FORKS; f++) {
      const base = TRUNK + f * FORK_PTS;
      const on = f < s.forks;
      const from = 2 + Math.floor(Math.random() * (TRUNK * 0.6));
      const fx = this.px[from * 3], fy = this.px[from * 3 + 1], fz = this.px[from * 3 + 2];
      const a = Math.random() * Math.PI * 2;
      const len = (1.6 + Math.random() * 2.2) * Math.max(0.5, s.top / 14);
      for (let k = 0; k < FORK_PTS; k++) {
        const t = k / (FORK_PTS - 1);
        const j = k === 0 ? 0 : s.jitter * 0.35;
        this.setP(base + k,
          fx + Math.cos(a) * len * t + (Math.random() - 0.5) * 2 * j,
          Math.max(0.1, fy - len * 1.1 * t),
          fz + Math.sin(a) * len * t + (Math.random() - 0.5) * 2 * j);
      }
      // a switched-off fork collapses to zero width (no index change, no draw-call change)
      if (!on) for (let k = 0; k < FORK_PTS; k++) this.wid[(base + k) * 2] = this.wid[(base + k) * 2 + 1] = 0;
    }
    this.writeStrip(0, TRUNK, s.width, 1, 0.7); // critic r1 #2: .45 taper thinned the strike to a thread at the ground
    for (let f = 0; f < s.forks && f < FORKS; f++) this.writeStrip(TRUNK + f * FORK_PTS, FORK_PTS, s.width * 0.55, 0.7, 0.1);
    for (const n of ['position', 'aTan', 'aW', 'aI']) (this.geo.getAttribute(n) as THREE.BufferAttribute).needsUpdate = true;
  }

  /** expand points [from, from+n) into vertex pairs with tangents, tapering width and intensity to the end */
  private writeStrip(from: number, n: number, w0: number, i0: number, endScale: number) {
    for (let k = 0; k < n; k++) {
      const p = from + k;
      const a = Math.max(from, p - 1), b = Math.min(from + n - 1, p + 1);
      const tx = this.px[b * 3] - this.px[a * 3], ty = this.px[b * 3 + 1] - this.px[a * 3 + 1], tz = this.px[b * 3 + 2] - this.px[a * 3 + 2];
      const t = k / (n - 1);
      const w = w0 * (1 - (1 - endScale) * t);
      const it = i0 * (1 - (1 - endScale) * t * 0.6);
      for (let s = 0; s < 2; s++) {
        const v = p * 2 + s;
        this.pos[v * 3] = this.px[p * 3]; this.pos[v * 3 + 1] = this.px[p * 3 + 1]; this.pos[v * 3 + 2] = this.px[p * 3 + 2];
        this.tan[v * 3] = tx; this.tan[v * 3 + 1] = ty; this.tan[v * 3 + 2] = tz;
        this.wid[v] = w;
        this.inten[v] = it;
      }
    }
  }

  /** call once per rendered frame while alive: re-rolls the channel every 2-3 frames; returns true on a re-roll */
  tick(): boolean {
    if (--this.flickerIn > 0) return false;
    this.flickerIn = 2 + (Math.random() < 0.5 ? 1 : 0);
    this.reroll();
    return true;
  }

  start(shape: Partial<BoltShape>, core: THREE.ColorRepresentation, halo: THREE.ColorRepresentation) {
    Object.assign(this.shape, { width: 0.32, jitter: 1, forks: 2, top: 14 }, shape);
    (this.mat.uniforms.uCore.value as THREE.Color).set(core);
    (this.mat.uniforms.uHalo.value as THREE.Color).set(halo);
    this.mat.uniforms.uOpacity.value = 1;
    this.flickerIn = 0;
    this.tick();
  }
}

export class BoltPool {
  private free: Bolt[] = [];
  get(): Bolt { return this.free.pop() ?? new Bolt(); }
  release(b: Bolt) { b.mesh.removeFromParent(); this.free.push(b); }
}
