// Particles v2 (epic ascend-arena-94r, Tier 2 E).
//
// One instanced quad per particle, one draw call for every particle in the game:
// - motion is integrated on the GPU from spawn data (drag + gravity solved in closed form), so a frame uploads
//   only the particles born that frame, not 5000 x 4 attributes (the old CPU loop re-sent ~320 KB per frame);
// - quads can spin, or stretch along their screen-space velocity (sparks become streaks);
// - a 16-cell sprite atlas gives shapes (petal, shard, chunk, smoke, star, rune, flake ...);
// - colour over life (white-hot -> colour -> ember) for "hot" particles;
// - premultiplied blending with a per-particle additivity, so glow and soft smoke share the draw.
//
// Sizes keep the old gl_PointSize mapping (size * 0.9 * viewport height / depth px) so every tuned emitter
// still reads at the same size, with the same 12%-of-viewport cap and the same near-lens fade.
import * as THREE from 'three';
import { spriteAtlas, ATLAS_GRID, ATLAS_PAD } from './textures';

export const MAX_P = 6000;

const VERT = /* glsl */ `
attribute vec4 aP0;    // x y z spawnTime
attribute vec4 aV0;    // vx vy vz life
attribute vec4 aPhys;  // gravity drag size grow
attribute vec4 aCol;   // r g b alpha
attribute vec4 aMisc;  // sprite additivity rot0 spin
attribute vec2 aMisc2; // stretch hot
uniform float uTime, uViewH, uMaxPx;
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd, vT, vHot;
void main() {
  float age = uTime - aP0.w;
  float life = aV0.w;
  if (life <= 0.0 || age < 0.0 || age >= life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vCol = vec4(0.0); vUv = vec2(0.0); vAdd = 0.0; vT = 0.0; vHot = 0.0; return; }
  float t = age / life;
  float k = max(aPhys.y, 0.001);
  float e = exp(-k * age);
  float g = aPhys.x;
  float fall = (1.0 - e) / k;
  vec3 p = aP0.xyz;
  p.xz += aV0.xz * fall;
  p.y += (aV0.y + g / k) * fall - g * age / k;
  p.y = max(p.y, 0.05);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float depth = max(0.1, -mv.z);
  float p11 = projectionMatrix[1][1];
  float hs = aPhys.z * (1.0 + aPhys.w * t) * 0.9 / p11;      // world half-size
  float px = hs * uViewH * p11 / depth;                         // projected diameter in px
  hs *= min(1.0, uMaxPx / max(px, 0.001));
  vec2 c = position.xy;
  vec2 off;
  if (aMisc2.x > 0.0) {
    vec3 vel = vec3(aV0.x * e, (aV0.y + g / k) * e - g / k, aV0.z * e);
    vec2 vv = (modelViewMatrix * vec4(vel, 0.0)).xy;
    float vl = length(vv);
    vec2 dir = vl > 0.001 ? vv / vl : vec2(1.0, 0.0);
    off = dir * c.x * (hs + vl * aMisc2.x) + vec2(-dir.y, dir.x) * c.y * hs;
  } else {
    float rot = aMisc.z + aMisc.w * age;
    float cs = cos(rot), sn = sin(rot);
    off = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * hs;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  float cell = aMisc.x;
  float col = mod(cell, ${ATLAS_GRID}.0), row = floor(cell / ${ATLAS_GRID}.0);
  vec2 luv = ${ATLAS_PAD.toFixed(5)} + (c * 0.5 + 0.5) * ${(1 - 2 * ATLAS_PAD).toFixed(5)}; // inner, unpadded square of the cell
  vUv = vec2((col + luv.x) / ${ATLAS_GRID}.0, 1.0 - (row + 1.0 - luv.y) / ${ATLAS_GRID}.0);
  float fade = t > 0.7 ? (1.0 - t) / 0.3 : 1.0;
  vCol = vec4(aCol.rgb, aCol.a * fade * smoothstep(3.0, 8.0, depth));
  vAdd = aMisc.y; vT = t; vHot = aMisc2.y;
}`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vCol;
varying float vAdd, vT, vHot;
void main() {
  vec4 s = texture2D(uAtlas, vUv);
  float a = s.a * vCol.a;
  if (a < 0.004) discard;
  vec3 base = vCol.rgb;
  vec3 c = base;
  // the white-hot birth of a spark, at half strength on the canvas path (low tier, no HDR headroom: see fxmat)
  #ifdef TONE_MAPPING
    float hk = vHot * 0.5;
  #else
    float hk = vHot;
  #endif
  if (hk > 0.0) {
    vec3 lifeCol = mix(mix(base, vec3(1.0), 0.45) * 1.25, base, smoothstep(0.0, 0.3, vT));
    lifeCol = mix(lifeCol, base * 0.4, smoothstep(0.6, 1.0, vT));
    c = mix(base, lifeCol, hk);
  }
  c *= s.rgb;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * (1.0 - vAdd));
}`;

/** Look of a particle beyond the classic emit() arguments. */
export interface PStyle {
  sprite: number;  // SPRITE.* cell
  add: number;     // 1 = pure additive glow, 0 = normal blend (smoke, petals)
  stretch?: number; // seconds of velocity smear (0 = round, spins instead)
  spin?: number;   // rad/s (random sign)
  hot?: number;    // 0..1 colour-over-life (white-hot -> colour -> ember)
}

export function createParticleMaterial(): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: spriteAtlas() }, uTime: { value: 0 }, uViewH: { value: 720 }, uMaxPx: { value: 86 } },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  m.customProgramCacheKey = () => 'ps-v3';
  return m;
}

export function createParticleGeometry(max: number): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const mk = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aP0', mk(4));
  g.setAttribute('aV0', mk(4));
  g.setAttribute('aPhys', mk(4));
  g.setAttribute('aCol', mk(4));
  g.setAttribute('aMisc', mk(4));
  g.setAttribute('aMisc2', mk(2));
  g.instanceCount = 1;
  return g;
}

export class ParticleSystem {
  readonly mesh: THREE.Mesh;
  /** multiplies every new particle's alpha (own/ally/enemy rule, set by Vfx per event) */
  alphaMul = 1;
  /** clock the GPU integrates against; Vfx advances it (frozen while paused) */
  time = 0;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly P0: Float32Array; private readonly V0: Float32Array; private readonly PH: Float32Array;
  private readonly CO: Float32Array; private readonly MI: Float32Array; private readonly M2: Float32Array;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private cursor = 0;
  private high = 0;
  private dmin = Number.POSITIVE_INFINITY;
  private dmax = -1;

  constructor(readonly max = MAX_P) {
    this.geo = createParticleGeometry(max);
    this.mat = createParticleMaterial();
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    const a = (n: string) => this.geo.getAttribute(n) as THREE.InstancedBufferAttribute;
    this.attrs = ['aP0', 'aV0', 'aPhys', 'aCol', 'aMisc', 'aMisc2'].map(a);
    [this.P0, this.V0, this.PH, this.CO, this.MI, this.M2] = this.attrs.map((x) => x.array as Float32Array) as [Float32Array, Float32Array, Float32Array, Float32Array, Float32Array, Float32Array];
  }

  setViewportHeight(px: number) {
    this.mat.uniforms.uViewH.value = px;
    this.mat.uniforms.uMaxPx.value = Math.max(24, px * 0.12); // no particle wider than 12% of the viewport (pdm.8)
  }

  /** classic emitter arguments + optional style; colour is linear (THREE.Color) */
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, life: number,
    gravity = 0, drag = 1.5, grow = 0, style: PStyle | null = null, add = 1, alpha = 1) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.max;
    if (this.cursor === 0) this.high = this.max; else if (this.cursor > this.high) this.high = this.cursor;
    const i4 = i * 4;
    this.P0[i4] = x; this.P0[i4 + 1] = y; this.P0[i4 + 2] = z; this.P0[i4 + 3] = this.time;
    this.V0[i4] = vx; this.V0[i4 + 1] = vy; this.V0[i4 + 2] = vz; this.V0[i4 + 3] = life;
    this.PH[i4] = gravity; this.PH[i4 + 1] = drag; this.PH[i4 + 2] = size; this.PH[i4 + 3] = grow;
    this.CO[i4] = color.r; this.CO[i4 + 1] = color.g; this.CO[i4 + 2] = color.b; this.CO[i4 + 3] = alpha * this.alphaMul;
    const spin = style?.spin ?? 0;
    this.MI[i4] = style ? style.sprite : 0;
    this.MI[i4 + 1] = style ? style.add : add;
    this.MI[i4 + 2] = spin ? Math.random() * Math.PI * 2 : 0;
    this.MI[i4 + 3] = spin ? (Math.random() < 0.5 ? -spin : spin) * (0.6 + Math.random() * 0.8) : 0;
    this.M2[i * 2] = style?.stretch ?? 0;
    this.M2[i * 2 + 1] = style?.hot ?? 0;
    if (i < this.dmin) this.dmin = i;
    if (i > this.dmax) this.dmax = i;
  }

  /** advance the clock to `time` and upload only the slots written since the last call */
  update(time: number) {
    this.time = time;
    this.mat.uniforms.uTime.value = time;
    this.geo.instanceCount = Math.max(1, this.high);
    if (this.dmax < 0) return;
    const from = this.dmin, count = this.dmax - this.dmin + 1;
    // ranges accumulate until the renderer uploads them (it clears them after the upload), so two update()
    // calls in one frame (effects pass + ambient pass) both reach the GPU
    for (const a of this.attrs) {
      a.addUpdateRange(from * a.itemSize, count * a.itemSize);
      a.needsUpdate = true;
    }
    this.dmin = Number.POSITIVE_INFINITY;
    this.dmax = -1;
  }

  /** number of particles alive at the current clock (tests / perf probe; walks the arrays) */
  alive(): number {
    let n = 0;
    for (let i = 0; i < this.high; i++) { const age = this.time - this.P0[i * 4 + 3]; if (this.V0[i * 4 + 3] > 0 && age >= 0 && age < this.V0[i * 4 + 3]) n++; }
    return n;
  }
}

/** CPU mirror of the vertex-shader motion (tests compare it against the old Euler integration) */
export function particlePos(p0: [number, number, number], v0: [number, number, number], gravity: number, drag: number, age: number): [number, number, number] {
  const k = Math.max(drag, 0.001), e = Math.exp(-k * age), fall = (1 - e) / k;
  return [p0[0] + v0[0] * fall, Math.max(0.05, p0[1] + (v0[1] + gravity / k) * fall - (gravity * age) / k), p0[2] + v0[2] * fall];
}
