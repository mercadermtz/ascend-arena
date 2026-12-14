// One shader for every mesh effect (epic ascend-arena-94r, Tier 1 A + B).
//
// A shape mask (ring, disc, ribbon, column or a texture) is multiplied by scrolling, tiling noise and then
// eroded: pixels whose value falls under a rising threshold disappear, and the band just above the threshold
// burns in the hot colour. Rings become shockwaves that break apart, slashes rip, columns churn upward.
//
// Blending is premultiplied (ONE, ONE_MINUS_SRC_ALPHA). The shader writes alpha * (1 - additivity): the coloured
// body blends normally (it can be darker than the ground, so it reads on bright grass and paving), the hot
// core writes alpha 0 and adds light. One material, one draw, both looks; no white blowout from stacking.
import * as THREE from 'three';
import { noiseTexture } from './textures';

export const Shape = { Tex: 0, Ring: 1, Disc: 2, Ribbon: 3, Column: 4 } as const;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform sampler2D uMask;
uniform float uShape;
// ring: radius, half-width, inner fill, fill start | disc: falloff power | ribbon: head power, band centre, band width | column: power
uniform vec4 uShapeA;
uniform vec3 uDark, uMid, uHot;
uniform float uOpacity, uErode, uSoft, uRim, uNoiseAmt, uDistort, uTime, uSeed, uAdd, uHotAdd, uFlash, uIntensity, uDensity, uMidAt, uHotAt;
uniform vec2 uNScale, uScroll;
varying vec2 vUv;

float g2(float d, float w) { return exp(-(d * d) / max(1e-4, w * w)); }

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x) * 0.15915494 + 0.5;
  vec2 nuv;
  float mask;
  vec2 drift = uScroll * uTime + vec2(uSeed, uSeed * 1.37);
  if (uShape < 0.5) {                         // texture mask (runes, seals, glow)
    nuv = vUv * uNScale;
    float d = (texture2D(uNoise, nuv * 0.5 + drift * 0.5).r - 0.5) * uDistort;
    mask = texture2D(uMask, vUv + d * 0.08).a;
  } else if (uShape < 1.5) {                  // ring: polar noise, wobbly radius, feathered inside
    nuv = vec2(ang * uNScale.x, r * uNScale.y);
    float wob = (texture2D(uNoise, vec2(ang * 3.0, 0.37) + drift * 0.3).r - 0.5) * uDistort;
    float rr = r + wob * 0.25;
    float R = uShapeA.x;
    mask = g2(rr - R, uShapeA.y) + uShapeA.z * smoothstep(uShapeA.w, R, rr) * (1.0 - smoothstep(R, R + uShapeA.y, rr));
    mask *= 1.0 - smoothstep(0.95, 1.0, r);
  } else if (uShape < 2.5) {                  // disc: soft core falling to the rim
    nuv = vec2(ang * uNScale.x, r * uNScale.y);
    float wob = (texture2D(uNoise, vec2(ang * 3.0, 0.61) + drift * 0.3).r - 0.5) * uDistort;
    float rr = r + wob * 0.25;
    mask = pow(max(0.0, 1.0 - rr), uShapeA.x) * (1.0 - smoothstep(0.9, 1.0, r));
  } else if (uShape < 3.5) {                  // ribbon: x = along (0 tail .. 1 head), y = across (0 inner .. 1 outer)
    nuv = vUv * uNScale;
    float along = pow(clamp(vUv.x, 0.0, 1.0), uShapeA.x) * (1.0 - smoothstep(0.96, 1.0, vUv.x));
    float across = pow(clamp(vUv.y, 0.0, 1.0), 1.6) * (1.0 - smoothstep(0.94, 1.0, vUv.y));
    float band = g2(vUv.y - uShapeA.y, uShapeA.z);
    mask = along * (0.6 + 0.4 * across) * smoothstep(0.0, 0.18, vUv.y) + along * along * 0.55 * band;
  } else {                                    // column: v = height (0 base .. 1 top), u = around
    nuv = vUv * uNScale;
    mask = pow(max(0.0, 1.0 - vUv.y), uShapeA.x) * smoothstep(0.0, 0.03, vUv.y);
  }
  float n = texture2D(uNoise, nuv + drift).r;
  float n2 = texture2D(uNoise, nuv * 2.0 - drift * 0.71 + 0.31).b;
  float nn = mix(n, n2, 0.4);
  float v = mask * (1.0 - uNoiseAmt + uNoiseAmt * (0.35 + 1.3 * nn));
  float a = smoothstep(uErode, uErode + uSoft, v) * min(1.0, v * uDensity);
  if (a < 0.002) discard;
  float heat = clamp(v, 0.0, 1.6);
  // body: dark -> colour up to uMidAt, holds the colour, and only peaks above uHotAt turn hot
  vec3 col = heat < uMidAt ? mix(uDark, uMid, heat / uMidAt) : mix(uMid, uHot, smoothstep(uHotAt - 0.15, uHotAt + 0.25, heat));
  float rim = (uRim > 0.0 && uErode > 0.001) ? 1.0 - smoothstep(0.0, uRim, v - uErode) : 0.0;
  // canvas path (low tier: TONE_MAPPING is only defined when drawing straight to the screen): every layer is
  // tone-mapped on its own and the additive layers then sum on the canvas with no HDR headroom, so a cast frame's
  // stacked flashes clipped to white (13% of the box for one frame). Half-strength flash there.
  #ifdef TONE_MAPPING
    float fl = uFlash * 0.5;
  #else
    float fl = uFlash;
  #endif
  float hot = clamp(max(rim, smoothstep(uHotAt, uHotAt + 0.3, heat)) + fl, 0.0, 1.0);
  col = mix(col, uHot, max(rim * 0.85, fl));
  col *= mix(1.0, uIntensity, hot);
  float add = clamp(mix(uAdd, uHotAdd, hot), 0.0, 1.0);
  float alpha = clamp(a * uOpacity * (1.0 + fl * 0.5), 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * alpha, alpha * (1.0 - add));
}`;

export interface FxUniforms {
  uNoise: THREE.IUniform<THREE.Texture>;
  uMask: THREE.IUniform<THREE.Texture>;
  uShape: THREE.IUniform<number>;
  uShapeA: THREE.IUniform<THREE.Vector4>;
  uDark: THREE.IUniform<THREE.Color>;
  uMid: THREE.IUniform<THREE.Color>;
  uHot: THREE.IUniform<THREE.Color>;
  uOpacity: THREE.IUniform<number>;
  uErode: THREE.IUniform<number>;
  uSoft: THREE.IUniform<number>;
  uRim: THREE.IUniform<number>;
  uNoiseAmt: THREE.IUniform<number>;
  uDistort: THREE.IUniform<number>;
  uTime: THREE.IUniform<number>;
  uSeed: THREE.IUniform<number>;
  uAdd: THREE.IUniform<number>;
  uHotAdd: THREE.IUniform<number>;
  uFlash: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
  uDensity: THREE.IUniform<number>;
  uMidAt: THREE.IUniform<number>;
  uHotAt: THREE.IUniform<number>;
  uNScale: THREE.IUniform<THREE.Vector2>;
  uScroll: THREE.IUniform<THREE.Vector2>;
}

export type FxMaterial = THREE.ShaderMaterial & { uniforms: FxUniforms };

let blankMask: THREE.DataTexture | null = null;
function blank(): THREE.DataTexture {
  if (!blankMask) { blankMask = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); blankMask.needsUpdate = true; }
  return blankMask;
}

/** A fresh FX material (own uniforms). Program key is fixed, so every instance shares one compiled program. */
export function createFxMaterial(): FxMaterial {
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uNoise: { value: noiseTexture() },
      uMask: { value: blank() },
      uShape: { value: Shape.Ring },
      uShapeA: { value: new THREE.Vector4() },
      uDark: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHot: { value: new THREE.Color() },
      uOpacity: { value: 1 },
      uErode: { value: 0 },
      uSoft: { value: 0.12 },
      uRim: { value: 0.1 },
      uNoiseAmt: { value: 0.6 },
      uDistort: { value: 0.3 },
      uTime: { value: 0 },
      uSeed: { value: 0 },
      uAdd: { value: 0.15 },
      uHotAdd: { value: 0.7 },
      uFlash: { value: 0 },
      uIntensity: { value: 1.25 },
      uDensity: { value: 1.6 },
      uMidAt: { value: 0.5 },
      uHotAt: { value: 1.05 },
      uNScale: { value: new THREE.Vector2(4, 2) },
      uScroll: { value: new THREE.Vector2(0, 0) },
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
  }) as FxMaterial;
  // distinct key: the warm-up pins programs by material key (src/render/assets.ts pinKey); without this every
  // custom-blended ShaderMaterial (bell shell, particles, bolts) would share one pin and never precompile
  m.customProgramCacheKey = () => 'fx-v3';
  resetFx(m.uniforms);
  return m;
}

// ------------------------------------------------------------------ colour ramps
const WHITE = new THREE.Color(1, 1, 1);
const tmp = new THREE.Color();
/**
 * Body/core ramp from one tuned colour: dark = deep version of the colour (reads on bright ground),
 * mid = the colour, hot = brighter and slightly whitened but still hued (bloom picks it up without clipping).
 */
export function setRamp(u: FxUniforms, color: THREE.ColorRepresentation, opts: { dark?: number; hot?: number; whiten?: number; hotColor?: THREE.ColorRepresentation } = {}) {
  const base = tmp.set(color);
  u.uMid.value.copy(base);
  u.uDark.value.copy(base).multiplyScalar(opts.dark ?? 0.35);
  if (opts.hotColor !== undefined) u.uHot.value.set(opts.hotColor);
  else u.uHot.value.copy(base).lerp(WHITE, opts.whiten ?? 0.22);
  u.uHot.value.multiplyScalar(opts.hot ?? 1.15);
}

/** reset every per-use uniform to defaults (pooled materials are reused across effects) */
export function resetFx(u: FxUniforms) {
  u.uMask.value = blank();
  u.uShape.value = Shape.Ring;
  u.uShapeA.value.set(0.9, 0.05, 0, 0.55);
  u.uOpacity.value = 1; u.uErode.value = 0; u.uSoft.value = 0.12; u.uRim.value = 0.1;
  u.uNoiseAmt.value = 0.6; u.uDistort.value = 0.3; u.uTime.value = 0; u.uSeed.value = Math.random() * 10;
  u.uAdd.value = 0.15; u.uHotAdd.value = 0.7; u.uFlash.value = 0; u.uIntensity.value = 1.25;
  u.uDensity.value = 1.6; u.uMidAt.value = 0.5; u.uHotAt.value = 1.05;
  u.uNScale.value.set(4, 2); u.uScroll.value.set(0, 0);
}

/** Pooled FX meshes: one material each (own uniforms), shared geometries passed in per use. */
export class FxPool {
  private free: THREE.Mesh[] = [];
  created = 0;
  get(geo: THREE.BufferGeometry): { m: THREE.Mesh; u: FxUniforms } {
    let m = this.free.pop();
    if (!m) { m = new THREE.Mesh(geo, createFxMaterial()); this.created++; }
    else { m.geometry = geo; resetFx((m.material as FxMaterial).uniforms); }
    m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    m.renderOrder = 2; m.visible = true;
    return { m, u: (m.material as FxMaterial).uniforms };
  }
  release(m: THREE.Mesh) { m.removeFromParent(); this.free.push(m); }
}
