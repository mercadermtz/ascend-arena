import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BASE, BOSS_PIT, CAMPS, FOUNTAIN, MAP_HALF, OBSTACLES, TOAD_PIT } from '../game/data';
import { mulberry32 } from '../game/rng';
import { modelClone } from './assets';

// Procedural valley: painted ground texture, river shader, bridge, trees, rocks,
// pillars, bases, pits, distant mountains. Everything built in code.

const WORLD = MAP_HALF * 2 + 40; // ground plane size (extends past playable area)

/** Distance from point to the mid road (segment between bases along x=-z). */
function roadDist(x: number, z: number) {
  const ax = BASE[0].x, az = BASE[0].z, bx = BASE[1].x, bz = BASE[1].z;
  const vx = bx - ax, vz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(x - (ax + vx * t), z - (az + vz * t));
}
export function riverDist(x: number, z: number) {
  // river along x = z, meandering slightly
  const along = (x + z) / Math.SQRT2;
  const off = Math.sin(along * 0.09) * 2.2;
  return Math.abs((x - z) / Math.SQRT2 - off);
}
export const RIVER_HALF_W = 3.6;

/** Bakes the valley floor once on the GPU into a mipmapped render target (fast vs. per-pixel JS). */
function bakeGround(renderer: THREE.WebGLRenderer, size: number): THREE.Texture {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
    depthBuffer: false,
  });
  rt.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const camps = CAMPS.map((c) => new THREE.Vector2(c.x, c.z));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uWorld: { value: WORLD },
      uHalf: { value: MAP_HALF },
      uBaseA: { value: new THREE.Vector2(BASE[0].x, BASE[0].z) },
      uBaseB: { value: new THREE.Vector2(BASE[1].x, BASE[1].z) },
      uCamps: { value: camps },
      uPits: { value: [new THREE.Vector2(BOSS_PIT.x, BOSS_PIT.z), new THREE.Vector2(TOAD_PIT.x, TOAD_PIT.z)] },
      uJit: { value: PIT_J },
      uFount: { value: [new THREE.Vector2(FOUNTAIN[0].x, FOUNTAIN[0].z), new THREE.Vector2(FOUNTAIN[1].x, FOUNTAIN[1].z)] },
      uRiverW: { value: RIVER_HALF_W },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform float uWorld, uHalf, uRiverW;
      uniform vec2 uBaseA, uBaseB;
      uniform vec2 uCamps[${camps.length}];
      uniform vec2 uPits[2];
      uniform float uJit[16];
      float pitJ(vec2 d) { float t = fract(atan(d.y, d.x) / 6.2831853) * 16.; int i = int(floor(t)); float f = t - floor(t); float a = 0., b = 0.;
        for (int k = 0; k < 16; k++) { if (k == i) a = uJit[k]; if (k == (i + 1) - ((i + 1) / 16) * 16) b = uJit[k]; } return mix(a, b, f); }
      uniform vec2 uFount[2];
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
      float roadD(vec2 p){ vec2 v = uBaseB - uBaseA; float t = clamp(dot(p - uBaseA, v) / dot(v, v), 0., 1.); return length(p - (uBaseA + v * t)); }
      float riverD(vec2 p){ float along = (p.x + p.y) * 0.70710678; float off = sin(along * 0.09) * 2.2; return abs((p.x - p.y) * 0.70710678 - off); }
      void main(){
        vec2 p = vec2((vUv.x - 0.5) * uWorld, (0.5 - vUv.y) * uWorld);
        float big = vn(p * 0.06), mid = vn(p * 0.25 + 17.), fine = vn(p * 1.6 + 31.);
        // critic r3 #5: base hue pulled from chartreuse (~#739b30) toward #6e9152
        vec3 c = vec3(96. + big*36. + mid*16. + fine*12., 136. + big*34. + mid*18. + fine*14., 70. + big*18. + fine*10.);
        float dry = smoothstep(.62, .8, vn(p * 0.045 + 40.));
        c += dry * vec3(40., 14., 6.);
        c *= 0.74; // critic #2: grass was as bright as the stone lanes (1.0:1)
        // critic r2 #3: break up the flat field: 10 m and 2.5 m tone noise, +-8% / +-3%
        c *= 1. + (vn(p * 0.1 + 71.) - .5) * 0.26 + (vn(p * 0.4 + 5.) - .5) * 0.08;
        c = mix(c, c * vec3(0.92, 1.04, 0.86), smoothstep(.55, .75, vn(p * 0.08 + 13.)));
        float dirt = 0.;
        // critic #10: hard, noisy-edged dirt instead of blurred decals (0.3 m falloff)
        float cdist = 1e3; vec2 cnear = vec2(0.);
        for (int i = 0; i < ${camps.length}; i++) { float cd0 = length(p - uCamps[i]) + (mid - .5) * 4.5 /* pdm.132: raggier rim */ + (fine - .5) * .8; if (cd0 < cdist) { cdist = cd0; cnear = uCamps[i]; } }
        float campD = 1. - smoothstep(4.9, 5.5, cdist); // pdm.132: 0.3 m edge read as a cut-out disc
        dirt = max(dirt, campD);
        float pit0 = length(p - uPits[0]) - pitJ(p - uPits[0]); // pdm.50 r1: boss-pit dirt follows the crater outline
        dirt = max(dirt, 1. - smoothstep(8.2, 8.5, pit0 + (mid - .5) * 4. + (fine - .5) * .8));
        float toadD = 1. - smoothstep(6.6, 6.9, length(p - uPits[1]) + (mid - .5) * 3. + (fine - .5) * .8); // pdm.106: sandy shoal, not crater mud (read as a mauve stain)
        // critic r2 #2: round jittered pebbles 0.1-0.25 m, muted, not grid squares
        vec2 pc = floor(p * 1.6); vec2 pf = fract(p * 1.6) - 0.5 - (vec2(h21(pc + 3.1), h21(pc + 7.7)) - 0.5) * 0.5;
        float pr = 0.08 + 0.12 * h21(pc + 1.3);
        float pebble = step(.72, h21(pc)) * (1. - smoothstep(pr - 0.03, pr, length(pf))) * dirt;
        c = mix(c, vec3(106. + fine*26., 76. + fine*20., 46. + fine*14.), dirt); // pdm.19: darker (#6a4c2e) so camp edges read on grass
        // pdm.59: camp floors lighter (#96764f) so the dark beasts read on them (monster L 68 on dirt L 73); 0.5 m darker rim keeps the edge
        c = mix(c, vec3(140. + fine*22., 124. + fine*18., 104. + fine*12.) /* pdm.132 r1/r2: S .51 -> .43 in wide */ * mix(vec3(0.88, 0.92, 0.98), vec3(1.04, 1.0, 0.92) /* pdm.132: 1.14/.82 = S .56 orange disc */, floor(h21(cnear) * 3.) / 2.) /* r2: three distinct tints */ /* r1: per-camp tint */ * (1. + .06 * smoothstep(4.0, 4.4, cdist) * (1. - smoothstep(4.7, 5.0, cdist))) /* pdm.81: x.7 rim read as a burnt outline (L77 between 117 and 136); light lip */, campD);
        c = mix(c, vec3(92. + fine*12., 82. + fine*10., 64. + fine*8.), toadD); // r3 critic: core +60 over grass // pdm.111: (96,84,64) under the pond water washed teal // r3: still +69 L over grass // r1: L160 shoal was +85 over grass, 11% of frame
        c *= mix(0.62, 1., smoothstep(7.1, 8.0, pit0)); // pdm.50 r1: shaded ring outside the crater lip (was a hard 45 -> 157 step)
        c = mix(c, vec3(122., 112., 98.) + fine * 16., pebble * .85);
        float rd = riverD(p);
        float bank = 1. - smoothstep(uRiverW, uRiverW + 2.2 + mid, rd);
        c = mix(c, vec3(150. + fine*30., 140. + fine*26., 108. + fine*20.), bank);
        float wet = 1. - smoothstep(uRiverW, uRiverW + 0.6, rd);
        c *= 1. - 0.2 * wet; // critic #10: darker wet bank
        float bed = 1. - smoothstep(uRiverW - 1.5, uRiverW, rd);
        c = mix(c, vec3(60., 92., 96.), bed);
        float foam = 1. - smoothstep(0.05, 0.4, abs(rd - uRiverW + 0.15) + (fine - .5) * .25);
        c = mix(c, vec3(232., 244., 246.), foam * .2); // pdm.48: under the water mesh this doubled the lip foam
        // pdm.60: crisper lane edge (was a 0.7 m airbrush) + a 0.25 m darker grass lip just outside the kerb
        float stone = 1. - smoothstep(3.30, 3.42 + fine * 0.15, roadD(p));
        { float r0 = roadD(p); c *= mix(1., 0.82, smoothstep(3.40, 3.46, r0) * (1. - smoothstep(3.62, 3.75, r0)) * step(7.5, length(p)) * (1. - dirt)); }
        // pdm.54: plaza re-centred + widened so the core dais sits on stone (its east third was on grass)
        stone = max(stone, 1. - smoothstep(16.5, 16.62 + fine * 0.15, length(p - (uBaseA + vec2(-1.5, 1.5))))); // pdm.60 r1: crisp like the lanes
        stone = max(stone, 1. - smoothstep(16.5, 16.62 + fine * 0.15, length(p - (uBaseB + vec2(1.5, -1.5)))));
        stone = max(stone, 1. - smoothstep(6.5, 6.62 + fine * 0.15, length(p)));
        float gmask = 0.; // pdm.65: stone mask -> alpha; grout is drawn crisp in world space by withGroundDetail
        if (stone > 0. && wet < .02) { // pdm.48: no plaza grout under the shallows
          gmask = stone;
          float u = (p.x - p.y) * 0.70710678, v = (p.x + p.y) * 0.70710678;
          float tu = u / 1.6; float col = floor(tu);
          float tv = v / 1.1 + mod(col, 2.) * 0.5;
          vec2 f = fract(vec2(tu, tv));
          vec2 gdm = min(f, 1. - f) * vec2(1.6, 1.1); // pdm.65 r1: metric joint width (was 2-3.5x wider on long edges)
          float grout = 1. - smoothstep(.03, .09, min(gdm.x, gdm.y));
          float tileVar = h21(vec2(col, floor(tv)) * 1.7);
          vec3 sc = (vec3(150., 146., 136.) + tileVar * vec3(4., 4., 3.) /* pdm.65 r2; pdm.74 r1: +-7% bake tone overshot (slab SD .04-.05) */ + fine * 12. - grout * vec3(4., 4., 4.)) * 0.96; // pdm.65: grout mostly moved to the shader
          // critic #2: dark kerb along both lane borders
          float rdd = roadD(p);
          float kerb = smoothstep(2.7, 2.85, rdd) * (1. - smoothstep(3.55, 3.7, rdd)) * step(7.5, length(p)); // not on the centre plaza
          { float pa = length(p - (uBaseA + vec2(-1.5, 1.5))), pb = length(p - (uBaseB + vec2(1.5, -1.5))); // pdm.54: plaza kerb
            kerb = max(kerb, max(smoothstep(15.6, 15.75, pa) * (1. - smoothstep(16.4, 16.55, pa)), smoothstep(15.6, 15.75, pb) * (1. - smoothstep(16.4, 16.55, pb)))); }
          sc = mix(sc, vec3(110., 102., 88.) + fine * 10. - grout * 3., kerb * .9);
          // pdm.74 r1: moss mostly at the edges toward grass (was 35% of slabs everywhere: olive lane), darker edges,
          // a worn lighter centre strip on the lanes
          float pa2 = length(p - (uBaseA + vec2(-1.5, 1.5))), pb2 = length(p - (uBaseB + vec2(1.5, -1.5)));
          float edgeW = max(smoothstep(1.7, 2.6, rdd) * step(7.5, length(p)), max(smoothstep(12.8, 15.5, pa2), smoothstep(12.8, 15.5, pb2)));
          float mossW = max(smoothstep(2.3, 2.6, rdd) * step(7.5, length(p)), max(smoothstep(14.8, 15.5, pa2), smoothstep(14.8, 15.5, pb2))); // r2: a clear outer 0.5 m band, no green tint elsewhere
          float moss = smoothstep(.45, .80, mid) * .55 * mossW;
          sc = mix(sc, vec3(92., 135., 107.), moss); // pdm.74 r3: pre-compensated for the warm runtime tint (84,104,70 rendered brown)
          if (min(pa2, pb2) < 16.5) sc *= .93; // r3: plaza a shade darker than the lanes (own surface); r2/r3: no edge darkening (gutter .72-.84)
          float wear = (1. - smoothstep(.5, 1.5, rdd)) * step(7.5, length(p)) * (.6 + .4 * fine);
          sc *= mix(vec3(1.), vec3(1.09, 1.07, 1.04), wear);
          c = mix(c, sc, stone);
        }
        // sect array runes around the fountains
        for (int i = 0; i < 2; i++) {
          vec2 d = p - uFount[i];
          float r = length(d);
          float ring = 0.;
          ring = max(ring, 1. - smoothstep(0.08, 0.2, abs(r - 6.5)));
          ring = max(ring, 1. - smoothstep(0.08, 0.2, abs(r - 8.0)));
          ring = max(ring, 1. - smoothstep(0.08, 0.2, abs(r - 9.5)));
          float ang = atan(d.y, d.x) / 6.2831853 * 16.;
          float tick = (1. - smoothstep(0.03, 0.09, abs(fract(ang) - 0.5))) * step(6.6, r) * step(r, 7.9);
          ring = max(ring, tick);
          vec3 rc = i == 0 ? vec3(120., 200., 255.) : vec3(255., 130., 120.);
          c = mix(c, rc, ring * 0.55);
        }
        float edgeD = max(abs(p.x), abs(p.y));
        float outside = smoothstep(uHalf - 4., uHalf + 6., edgeD);
        c *= 1. - outside * vec3(.35, .3, .3);
        c = clamp(c / 255., 0., 1.);
        gl_FragColor = vec4(pow(c, vec3(2.2)), 1. - gmask);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const sc = new THREE.Scene();
  sc.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(sc, cam);
  renderer.setRenderTarget(prev);
  quad.geometry.dispose();
  mat.dispose();
  return rt.texture;
}

// ------------------------------------------------------------------ geometry helpers
function colored(geo: THREE.BufferGeometry, color: number, jitter = 0, rnd?: () => number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const col = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 3) {
    const j = jitter && rnd ? 1 + (rnd() - 0.5) * jitter : 1;
    for (let k = 0; k < 3 && i + k < n; k++) {
      arr[(i + k) * 3] = col.r * j; arr[(i + k) * 3 + 1] = col.g * j; arr[(i + k) * 3 + 2] = col.b * j;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

function tx(geo: THREE.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0) {
  geo.scale(sx, sy, sz);
  if (ry) geo.rotateY(ry);
  geo.translate(x, y, z);
  return geo;
}

/** pdm.50 r1: boss-pit outline offsets (m) at 16 angles, blended linearly -> a broken-stone edge, not sine lobes.
 *  Shared by the pit floor, its glow ring and the baked ground (uJit) so all three follow one outline. */
const PIT_J = [0.35, -0.2, 0.5, 0.05, -0.45, 0.3, -0.1, 0.55, -0.3, 0.2, -0.55, 0.1, 0.45, -0.25, 0.0, -0.4];
const pitJitter = (a: number) => { const t = (((a / (2 * Math.PI)) % 1) + 1) % 1 * 16, i = t | 0, f = t - i; return PIT_J[i] * (1 - f) + PIT_J[(i + 1) & 15] * f; };

const vcMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });

/** Focus point (player) used to dither away foliage that sits between camera and player. */
export const occluderUniforms = { uFocus: { value: new THREE.Vector3(9999, 0, 9999) }, uCutLow: { value: 0 } };
function seeThrough(mat: THREE.MeshStandardMaterial, nearCut = false): THREE.MeshStandardMaterial {
  if (nearCut) { mat.defines = { ...(mat.defines ?? {}), NEAR_CUT: '' }; mat.customProgramCacheKey = () => 'seeThroughNear'; }
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFocus = occluderUniforms.uFocus;
    sh.uniforms.uCutLow = occluderUniforms.uCutLow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying float vGndY;\nvarying float vObjFade;\nuniform vec3 uFocus;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 wp4 = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp4 = instanceMatrix * wp4;
        #endif
        vWPos = (modelMatrix * wp4).xyz;
        vObjFade = -1.;
        #ifdef USE_INSTANCING
        { // pdm.90: one decision per tree from its instance origin (a per-pixel cut left a broken shell + floating stubs)
          vec3 io = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz; vec3 d0 = io - uFocus;
          vObjFade = smoothstep(-2.5, -0.5, d0.z) * (1.0 - smoothstep(9.0, 14.0, d0.z)) * (1.0 - smoothstep(4.0, 6.5, abs(d0.x))); } // r1: crowns ~2.5 m wide still covered a hero 0.5 m in front of the trunk
        #endif
        { vec4 o = modelMatrix * vec4(0., 0., 0., 1.); vec4 gp = projectionMatrix * viewMatrix * vec4(o.x, 0., o.z, 1.); vGndY = length(cameraPosition - o.xyz) < 18. ? gp.y / gp.w : 1.; } // r2: only near the camera (close zoom ~12 m; game zoom ~25 m, where the gate vanished) // pdm.89 r1: per object (per-fragment ground points left roof shards mid-cut)`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying float vGndY;\nvarying float vObjFade;\nuniform vec3 uFocus;\nuniform float uCutLow;\nfloat vCutLip = 0.0;')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.rgb *= 1.0 - (vObjFade >= 0. ? 0. : mix(0.35, 0.15, uCutLow)) * smoothstep(0.1, 0.35, vCutLip); // pdm.90: no dark lip on per-tree cuts\n  if (uFocus.x < 9000.) gl_FragColor.rgb *= 1.0 - 0.06 * smoothstep(9.0, 17.0, length(vWPos.xz - uFocus.xz)); // pdm.107 r1: bright far canopy cancelled the ground falloff')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        {
          vec3 d = vWPos - uFocus;
          float inFront = smoothstep(-0.5, 1.5, d.z) * (1.0 - smoothstep(9.0, 14.0, d.z));
          float side = 1.0 - smoothstep(3.5, 6.5, abs(d.x));
          float tall = smoothstep(0.6, 1.6, vWPos.y);
          float fade = vObjFade >= 0. ? vObjFade * tall : inFront * side * tall;
          #ifdef NEAR_CUT
            // final QA: a gate 10+ m in front of the player sits at the screen's bottom edge and its
            // roof read as a big slab across the HUD band; cut its upper part away near the camera
            // pdm.71: hard cut (no dither band): the 9-12 m band put the whole visible roof in Bayer noise (|Lap| 65 vs 5-8)
            if (d.z > 10.5 && vWPos.y > 4.5) discard;
            if (vGndY < -0.50 && vWPos.y > 2.5) discard; // pdm.89: a gate whose footprint sits in the bottom screen band (close zoom) covered 18% of the frame // r1: beams too (a lone lintel sliver hung at the frame edge) // pdm.54: cut only the roof; beams + plaque (4.55-6.22) make it a gate
          #endif
          // critic r2 #1: a 2 px checker over the whole tree read as a render bug. Clean cut-away:
          // solid hole in the core, a thin 4x4-Bayer band at the edge, darkened lip around it.
          if (fade > 0.01) {
            vec2 g = mod(floor(gl_FragCoord.xy), 4.0);
            vec2 lo = mod(g, 2.0), hi = floor(g * 0.5);
            float b = (4.0 * mod(lo.x * 2.0 + lo.y * 3.0, 4.0) + mod(hi.x * 2.0 + hi.y * 3.0, 4.0) + 0.5) / 16.0;
            float cut = smoothstep(0.45, 0.52, fade); // pdm.71: narrower Bayer band (read as dead pixels)
            // pdm.42: low tier (pixel ratio ~1) hard cut, no Bayer band: the dither read as dead pixels
            #ifdef NEAR_CUT
              if (fade > 0.48) discard; // pdm.71 r1: gates never take the Bayer path (cut tips |Lap| 90-95)
            #else
              if (uCutLow > 0.5 ? fade > 0.45 : b < cut) discard;
            #endif
            vCutLip = fade;
          }
        }`);
  };
  return mat;
}
// pdm.16: vertex wind. Phase from the instance's world position so neighbours don't move in
// lockstep; top-weighted so trunks and tuft roots stay planted. Chains any earlier onBeforeCompile.
export const windUniforms = { uWindT: { value: 0 } };
function withWind<M extends THREE.Material>(mat: M, amp: number, h0: number, h1: number): M {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uWindT = windUniforms.uWindT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindT;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec2 base = modelMatrix[3].xz;
          #ifdef USE_INSTANCING
            base += instanceMatrix[3].xz;
          #endif
          float ph = dot(base, vec2(0.37, 0.23));
          float k = smoothstep(${h0.toFixed(2)}, ${h1.toFixed(2)}, position.y);
          float gust = 0.65 + 0.35 * sin(uWindT * 0.31 + base.x * 0.02);
          transformed.x += sin(uWindT * 1.35 + ph) * ${amp.toFixed(3)} * k * gust;
          transformed.z += cos(uWindT * 1.05 + ph * 1.3) * ${(amp * 0.6).toFixed(3)} * k * gust;
        }`);
  };
  mat.customProgramCacheKey = () => `wind${amp}_${h0}_${h1}_${mat.type}`;
  return mat;
}
// pdm.21: drifting cloud shadows. Scales only the direct (sun) light, so shaded ground keeps its
// ambient colour like real cloud shade. 25-40 m blobs, ~22% darkening, slow drift on the wind clock.
/** pdm.60: runtime world-space detail on the grass (the 25.6 texel/m bake magnified into a flat fill at game zoom):
 *  two octaves of value noise + sparse hand-painted strokes stretched along +x, grass pixels only. 0 draws. */
function withGroundDetail<M extends THREE.Material>(mat: M): M {
  mat.userData.uGD = { value: 1 }; // detail strength (QA A/B: set 0)
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uGD = mat.userData.uGD;
    sh.uniforms.uFocusG = occluderUniforms.uFocus;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uGD;
        uniform vec3 uFocusG;
        float gdH(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.743); }
        float gdN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(gdH(i), gdH(i+vec2(1,0)), f.x), mix(gdH(i+vec2(0,1)), gdH(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 dc = diffuseColor.rgb;
          float grass = smoothstep(0.02, 0.08, dc.g - max(dc.r, dc.b)); // green-dominant texels only (not stone/dirt/water)
          grass *= 1. - step(.004, 1. - diffuseColor.a); // pdm.74 r1: mossy stone texels took the meadow tint (olive lane)
          vec2 wp = vCloudW;
          float k = 1. - smoothstep(.04, .08, fwidth(wp.x)); // r1: no shimmer at wide zoom
          float d = 1. + (gdN(wp * 1.7) - .5) * 0.11 /* pdm.142 r1/r2: 2-4 m mottle */ + (gdN(mat2(.8, -.6, .6, .8) * wp * 7.3) - .5) * 0.04 * k; /* pdm.142: halved fine terms: ground pulled as hard as heroes (fine detail 74-82% of frame avg) */ // pdm.105: axis-aligned 8/m octave read as a 4 px checker (autocorr .82)
          vec2 sc = floor(wp * 1.8);
          float sh = gdH(sc), ang = (gdH(sc + 4.7) - .5) * 2.4;
          vec2 sf = fract(wp * 1.8) - .5 - (vec2(gdH(sc + 1.9), gdH(sc + 8.3)) - .5) * .4;
          sf = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * sf;
          float stroke = step(.55, sh) * (1. - smoothstep(.26, .29, length(sf * vec2(1., 2.5)))) * k;
          d *= 1. + stroke * (sh > .775 ? 0.07 : -0.08); // r0: uniform horizontal dark dashes read as scratches
          { // pdm.102: two-scale clumps (3 m + 0.8 m) with dark hollows and lit tips (grass high-pass SD 3.0 vs paving 12.4)
            float k2 = 1. - smoothstep(.10, .20, fwidth(wp.x));
            float cl = gdN(mat2(.6, -.8, .8, .6) * wp * 0.33 + 1.3) * .45 + (gdN(mat2(.83, -.56, .56, .83) * wp * 2.5 + 5.1) * .6 + gdN(mat2(.28, .96, -.96, .28) * wp * 2.1 + 9.7) * .4) * .55; // pdm.105 r2: two rotated lattices so value-noise squares don't read as a checker // r2: 0.4 m clumps (0.8 m read as soft blotches)
            float tip = gdN(mat2(.8, -.6, .6, .8) * wp * vec2(4.5, 11.0) + 2.7);
            d *= 1. + ((smoothstep(.30, .70, cl) - .5) * .30 + (gdN(wp * 0.33 + 1.3) - .5) * .16 + (smoothstep(.55, .85, tip) - .2) * .10 * k) * k2; // r3: x1.3 raised 3.5-6 px band energy; back to r2 // pdm.105 r1: tip streaks at ~4.5/m sat on a 4-5 px period // r3: SD 5.5-6.9 -> >=7
          }
          diffuseColor.rgb *= mix(1., d, grass * uGD);
          diffuseColor.r *= mix(1., .91, grass * uGD); // pdm.144 r2: warm low sun pushed grass R/G to .94 (olive)
          if (uFocusG.x < 9000.) { // pdm.107: gentle pool of light around the player, far ground recedes (no value falloff before)
            float fd = length(wp - uFocusG.xz);
            diffuseColor.rgb *= 1. + .16 * (1. - smoothstep(4., 8., fd)) - .08 * smoothstep(8., 16., fd); /* pdm.142: heroes stand in a lit pool; r1 -.10 washed far lane flat */ // pdm.110: -.18 over-darkened frame edges (L 66-83) // r2: frame edges sit ~14-18 m out; the 14-24 m band barely touched them
          }
          { // pdm.73: macro meadow variation (25 m + 6 m): warm yellow-green patches vs cool lush areas, L +-6%,
            // mean saturation down ~18% (grass was one golf-turf sheet: hue SD 9-10, S .55-.65 over half the frame)
            float mA = gdN(wp * 0.06 + 3.1), mB = gdN(wp * 0.16 + 7.3); // r1: ~17 m patches
            float warm = smoothstep(.40, .60, mA * .7 + mB * .3); // r2: two poles
            vec3 gc = diffuseColor.rgb * mix(vec3(.62, 1.0, 1.40), vec3(1.04, 1.04, .80), warm) * (1. + (mB - .5) * .50 + (mA - .5) * .90) * (1. - (1. - warm) * .06); // r1/r2: warm went sick-yellow (65 deg); cool pole ~120 deg, cool patches darker
            gc = mix(vec3(dot(gc, vec3(.2126, .7152, .0722))), gc, .88); // pdm.73 r3
            diffuseColor.rgb = mix(diffuseColor.rgb, gc, grass * uGD);
          }
          // pdm.65: crisp world-space tile grout (the 34 texel/m bake smeared it 1.2-2.5x up close).
          // Same running bond as the bake: 1.6 x 1.1 m tiles on the map diagonal, 6 cm grout, fwidth AA.
          float gm = 1. - diffuseColor.a; diffuseColor.a = 1.;
          if (gm > 0.004) {
            float u = (wp.x - wp.y) * 0.70710678, v = (wp.x + wp.y) * 0.70710678;
            float tu = u / 1.6, col = floor(tu), tv = v / 1.1 + mod(col, 2.) * .5;
            vec2 f = fract(vec2(tu, tv)), dm = min(f, 1. - f) * vec2(1.6, 1.1), id = vec2(col, floor(tv));
            // pdm.74: mixed slab sizes: ~35% of tiles are split into two 0.8 m slabs (one-size grid read as a UV repeat)
            float split = step(.65, gdH(id + 11.7));
            if (split > .5) { float sp = .38 + .24 * gdH(id + 19.3); dm.x = (f.x < sp ? min(f.x, sp - f.x) : min(f.x - sp, 1. - f.x)) * 1.6; id.x += step(sp, f.x) * .5; } // r1: random split point
            else if (gdH(id + 23.9) > .80) { float fy = fract(tv * 2.); dm.y = min(fy, 1. - fy) * .55; id.y += step(.5, f.y) * .5; } // r1: cross splits (4+ sizes)
            { // pdm.74 r1: plazas: concentric rings (1.2 m) of ~1.5 m slabs staggered by half a slab, not the lane grid
              vec2 pc = (wp.x < 0. ? vec2(-47.5, 47.5) : vec2(47.5, -47.5)); /* BASE (+-46) + (-1.5, 1.5) plaza offset */ vec2 dd = wp - pc; float r = length(dd);
              if (r < 15.6) { float ring = floor(r / 1.2); float n = max(6., floor(6.2832 * (ring + .5) * 1.2 / 1.5));
                float a = atan(dd.y, dd.x) / 6.2832 * n + .5 * mod(ring, 2.); vec2 fp = fract(vec2(a, r / 1.2));
                dm = min(fp, 1. - fp) * vec2(6.2832 * r / n, 1.2); id = vec2(floor(a) + ring * 97., ring + 500.); f = fp; }
            }
            // r1: hand-laid: 5-8 cm joints per tile, 5 cm rounded corners
            float hw = .02 + .03 * gdH(id + 7.1); // r2: 4-10 cm joints
            float e = (dm.x < .05 && dm.y < .05) ? .05 - length(.05 - dm) : min(dm.x, dm.y);
            vec2 aa2 = max(fwidth(vec2(u, v)), vec2(1e-4)); float aa = dm.x < dm.y ? aa2.x : aa2.y; // r3: per joint axis (foreshortened joints were thinner)
            // r1: line never thinner than 0.75 px, fainter as it widens (same mean darkness); fades only past 10 cm/px
            float w = max(hw, aa * .75) * (.8 + .4 * gdH(id + 7.1)); // r3: width varies after the pixel floor
            float g = (1. - smoothstep(w - aa * .5, w + aa * .5, e)) * sqrt(hw / w); // r2: sqrt keeps joints at the top of the view
            float far = smoothstep(.16, .26, aa);
            g = mix(g, .12, far);
            // r1: lit lip on the tile's upper edge, shade on the lower (was invisible and on 3 edges)
            // r2: lip on both joint axes (upper/right edge lit, lower/left shaded), narrower and stronger (tonemap ate +20%)
            float dmin = min(dm.x, dm.y), up = step(.5, dm.x < dm.y ? f.x : f.y);
            float band = smoothstep(w, w + aa, dmin) * (1. - smoothstep(max(.07, w + 1.5 * aa), max(.10, w + 2.5 * aa), dmin)) * (1. - far); // r3: lip starts past the line, >= 1.5 px wide
            float bev = band * up, shd = band * (1. - up);
            float tvv = (1. + (gdH(id + 3.3) - .5) * .06 /* pdm.74: +-8% per slab (was +-5%) */) * (1. + (f.x - .5) * .06 * (gdH(id + 5.) - .5) * 2.);
            diffuseColor.rgb *= mix(vec3(1.), mix(1., .58, g) * (1. + bev * .36 - shd * .22) * tvv * vec3(.96, .77, .58) /* pdm.74 r2: .74/.64/.56 went dead cool grey (Y .42, S .05); aim Y .50 S .16 H 32; lit .57-.61 still over .50-.54; paving L .62-.65 out-read the units on it (.38-.42): darker, warmer */, gm * uGD);
          }
        }`);
  };
  mat.customProgramCacheKey = () => prevKey() + '_gdetail';
  return mat;
}

function withClouds<M extends THREE.Material>(mat: M): M {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uCloudT = windUniforms.uWindT;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCloudW;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        {
          vec4 cw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            cw = instanceMatrix * cw;
          #endif
          vCloudW = (modelMatrix * cw).xz;
        }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vCloudW; uniform float uCloudT;
        float cH(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float cN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(cH(i), cH(i+vec2(1,0)), f.x), mix(cH(i+vec2(0,1)), cH(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec2 q = (vCloudW + uCloudT * vec2(1.3, 0.55)) / 32.0;
          float c = cN(q) * 0.65 + cN(q * 2.1 + 9.7) * 0.35;
          float k = 1.0 - 0.26 * smoothstep(0.5, 0.72, c);
          reflectedLight.directDiffuse *= k;
          reflectedLight.directSpecular *= k;
        }`);
  };
  mat.customProgramCacheKey = () => prevKey() + '_clouds';
  return mat;
}
/** pdm.68 r1: per-vertex self-lift (aLift) so trunks keep their brown under the grade's navy shadow floor */
function withLift<M extends THREE.Material>(mat: M): M {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLift; varying float vLift;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLift = aLift;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vLift;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.6 * vLift;');
  };
  mat.customProgramCacheKey = () => prevKey() + '_lift';
  return mat;
}
const treeMat = withLift(withClouds(withWind(seeThrough(vcMat.clone()), 0.12, 1.2, 4.5)));
// pdm.79: trees carry their own normals (canopy facets half-rounded toward the blob centre: SD 43 'balloon' facets)
/** pdm.116: leaf-clump texture on canopies (world-space 3D value noise, 0.35 m + 0.9 m): dark crevices between lit clumps,
 * so a smooth-shaded canopy reads as foliage, not a smooth ball. Trunks (aLift .5) are skipped. 0 draws. */
function withLeaves<M extends THREE.Material>(mat: M): M {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        float lfH(vec3 p){ return fract(sin(dot(p, vec3(27.1, 91.7, 47.3))) * 43758.5453); }
        float lfN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(mix(lfH(i), lfH(i+vec3(1,0,0)), f.x), mix(lfH(i+vec3(0,1,0)), lfH(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(lfH(i+vec3(0,0,1)), lfH(i+vec3(1,0,1)), f.x), mix(lfH(i+vec3(0,1,1)), lfH(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vLift < 0.45) {
          float aaL = smoothstep(.05, .12, length(fwidth(vWPos))); // fade the fine octave where a cell is under ~2 px
          // pdm.143: painted leaf clusters, not photo noise (audit20: canopies read as JPEG noise next to flat-shaded props).
          // Two coarse octaves (0.7 / 1.6 m), hard-ish two-tone step, no 0.2 m octave.
          float n1 = lfN(vWPos / 1.2 + 2.3), n2 = lfN(vWPos / 2.8 + 4.1); // r1: .7/1.6 m still fine (hp .8x)
          float clump = smoothstep(.47, .53, n1 * .55 + n2 * .45);
          clump = mix(clump, .5, .7 * smoothstep(.025, .07, length(fwidth(vWPos)))); // r2: far canopies kept full detail (.98x); fade to 40% at wide zoom
          diffuseColor.rgb *= mix(.80, 1.14, clump) * mix(vec3(1.), vec3(1.04, 1.0, .9), clump); // lit clumps warmer
        }`);
  };
  mat.customProgramCacheKey = () => prevKey() + '_leaves';
  return mat;
}
const treeSoftMat = (() => { const m = vcMat.clone(); m.flatShading = false; return withLeaves(withLift(withClouds(withWind(seeThrough(m), 0.12, 1.2, 4.5)))); })();
const tuftMat = withClouds(withWind(vcMat.clone(), 0.07, 0.05, 0.6));
/** pdm.67 r2: brush needs smooth up-bent normals (vcMat is flatShading, which discards them: L 65-72 teal) */
const brushMat = (() => { const m0 = vcMat.clone(); m0.flatShading = false; return withClouds(withWind(m0, 0.07, 0.05, 0.6)); })();
/** pdm.70: stone surfaces read as untextured plastic: world-space value noise (0.6 m + 2.5 m, +-9%),
 * ground-contact darkening below 0.25 m, and a moss tint on up-facing facets. 0 draws, one program variant. */
function withSurface<M extends THREE.Material>(mat: M): M {
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSfW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 sw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sw = instanceMatrix * sw;
          #endif
          vSfW = (modelMatrix * sw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vSfW;
        float sfH(vec3 p){ return fract(sin(dot(p, vec3(17.1, 113.7, 59.3))) * 43758.5453); }
        float sfN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(mix(sfH(i), sfH(i+vec3(1,0,0)), f.x), mix(sfH(i+vec3(0,1,0)), sfH(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(sfH(i+vec3(0,0,1)), sfH(i+vec3(1,0,1)), f.x), mix(sfH(i+vec3(0,1,1)), sfH(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float nz = (sfN(vSfW / 0.12) - .5) * .95 + (sfN(vSfW / 0.18) - .5) * .95 + (sfN(vSfW / 0.6) - .5) * .45 + (sfN(vSfW / 2.5 + 7.) - .5) * .16; // r2: linear +-15% moved L* < 1
          diffuseColor.rgb *= clamp(1. + nz, .50, 1.50) /* r3 */;
          diffuseColor.rgb *= mix(vec3(1.08, 1.0, .82), vec3(1.), smoothstep(-.05, .35, vSfW.y)); // r1/r2: bases went navy
          vec3 fn = normalize(cross(dFdx(vSfW), dFdy(vSfW)));
          float up = smoothstep(.82, .97, abs(fn.y)) * smoothstep(.15, .4, vSfW.y) * smoothstep(.45, .65, sfN(vSfW / 1.3 + 3.)) * smoothstep(.42, .62, sfN(vSfW / 0.3 + 11.));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.62, .74, .48), up * .45); // r1: moss read as lime paint
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(.42, .36, .26) * (1. - smoothstep(0., 1.0, vSfW.y)) /* r3: sky fill keeps shaded bases navy */; // r2: warm lift so bases are not navy (L* 22)`);
  };
  mat.customProgramCacheKey = () => prevKey() + '_surf';
  return mat;
}
const rockMat = withSurface(withClouds(seeThrough(vcMat.clone())));

function treeGeometry(kind: 'maple' | 'pine' | 'willow' | 'blossom', rnd: () => number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // pdm.68: shorter, warmer trunks with a dark root -> lit top gradient (0x5b3a26 graded to navy-black L~36: lollipop sticks)
  const h = kind === 'pine' ? 2.2 + rnd() * 1.2 : 1.6 + rnd() * 0.8;
  const trunk = colored(tx(new THREE.CylinderGeometry(0.22, 0.34, h, 6), 0, h / 2, 0), 0xa87a4c /* r1 */, 0.15, rnd);
  { const tp = trunk.attributes.position, tc = trunk.attributes.color;
    for (let v = 0; v < tp.count; v++) { const g = 0.9 + 0.1 * Math.min(1, Math.max(0, tp.getY(v) / h)); tc.setXYZ(v, tc.getX(v) * g, tc.getY(v) * g, tc.getZ(v) * g); } }
  trunk.setAttribute('aLift', new THREE.BufferAttribute(new Float32Array(trunk.attributes.position.count).fill(0.5) /* r3: flat, brighter than canopy */, 1));
  parts.push(trunk);
  if (kind === 'pine') {
    for (let i = 0; i < 3; i++) {
      const r = 1.7 - i * 0.45, y = h * 0.7 + i * 1.1;
      const cone = colored(tx(new THREE.ConeGeometry(r, 1.8, 7), 0, y, 0, 1, 1, 1, rnd() * 3), i % 2 ? 0x4f8c44 : 0x447f3a /* r3: shade went teal */ /* pdm.68 r2: L* 20 navy-black holes */, 0.18, rnd);
      cone.setAttribute('aLift', new THREE.BufferAttribute(new Float32Array(cone.attributes.position.count).fill(0.35), 1));
      parts.push(cone);
    }
  } else {
    // pdm.58: red is reserved for the enemy team (maple canopies were S 210, 180x the enemy's red pixels): amber/gold
    const palette = kind === 'maple' ? [0xc8b066, 0xd4bc70, 0xa8925a, 0xd2b86a] /* pdm.101 r2: S .64 -> ~.50, V +8%; hue 40 -> 46 deg, off the camp dirt (149,111,71) */ /* pdm.68 r2: shade hue 92-95 still olive; r1: hue 87 (95-98 read olive when darkened); x0.88 (canopy L 139-206 out-shone roofs and heroes) */ /* r2: lighter, wider value span (r1 read olive, L 57 C 39) */ /* r1: ginkgo hue ~52 deg, S <= 130: amber S 186-199 out-shouted units and matched gold FX */
      : kind === 'blossom' ? [0xf2a7c3, 0xf7c5d6, 0xe88bb0, 0xf4b8cc]
        : kind === 'willow' ? [0x8fae7a, 0x9ab88a, 0x7f9c6c, 0xa6c497] /* pdm.68 r1: real sage C~28 (was the broadleaf green) */ : [0x5f9a48, 0x6fb24a, 0x4f8540, 0x7cc05a];
    const blobs = 4 + Math.floor(rnd() * 3);
    const canopy: THREE.BufferGeometry[] = [];
    for (let i = 0; i < blobs; i++) {
      const a = rnd() * Math.PI * 2, d = i === 0 ? 0 : 0.8 + rnd() * 0.6;
      const s = i === 0 ? 1.6 : 0.9 + rnd() * 0.6;
      // pdm.58: detail-1 lumpy canopy (±12% radial jitter) with a baked dark-underside -> lit-crown gradient
      // detail 1 on the main blob only: detail 1 everywhere doubled scene tris (275k -> 560k, ~650 trees)
      const ico = mergeVertices(new THREE.IcosahedronGeometry(s, i === 0 ? 2 : 1) /* pdm.116: rounder clumps (detail 1/0 read as boulders) */.deleteAttribute('normal').deleteAttribute('uv'));
      const ip = ico.attributes.position;
      const jit = i === 0 ? 0.30 : 0.34; // pdm.116 r1: bumpier outline (chord edges read as stone) // r1: ±12% left small blobs reading as dice
      for (let v = 0; v < ip.count; v++) { const k = 1 + (rnd() - 0.5) * jit; ip.setXYZ(v, ip.getX(v) * k, ip.getY(v) * k, ip.getZ(v) * k); }
      if (kind === 'maple') for (let v = 0; v < ip.count; v++) { const y = ip.getY(v); if (y < -0.2 * s) { const k = 1.18; ip.setXYZ(v, ip.getX(v) * k, y - 0.12 * s, ip.getZ(v) * k); } } // pdm.101: scalloped skirt, a canopy not a rock
      const blob = colored(tx(ico, Math.cos(a) * d, h + 0.5 + rnd() * 0.9 - (i === 0 ? 0 : 0.3), Math.sin(a) * d, 0.85 + rnd() * 0.3, 0.7, 0.85 + rnd() * 0.3, rnd() * 3), palette[i % palette.length], 0, rnd); // pdm.116: no per-face jitter (each triangle a different value = dice)
      blob.userData.round = true;
      if (kind === 'maple') { const bc0 = blob.attributes.color, vk = i === 0 ? 1.08 : 0.7 + rnd() * 0.32; for (let v = 0; v < bc0.count; v++) bc0.setXYZ(v, bc0.getX(v) * vk, bc0.getY(v) * vk, bc0.getZ(v) * vk); } // pdm.101 r3: per-cluster value spread (one vertical ramp did not read at game distance)
      canopy.push(blob);
    }
    if (kind === 'willow') { // pdm.68: drooping strands so the willow is a different silhouette, not a green blob
      const n = 18; // r3
      for (let i = 0; i < n; i++) {
        // r2: 11 short thin strands from under the rim (long ones read as dark table legs); bottom >= 0.9 m; lit, no gradient
        const a = (i / n) * Math.PI * 2 + rnd() * 0.5, rr = 1.0 + rnd() * 0.5, len = 1.0 + rnd() * 0.6;
        const st = new THREE.CylinderGeometry(0.15, 0.11, len, 5) /* r3: tapered read as fangs */; st.rotateZ(Math.cos(a) * 0.12); st.rotateX(-Math.sin(a) * 0.12);
        const sg = colored(tx(st, Math.cos(a) * rr, h + 0.9 - len / 2, Math.sin(a) * rr), 0x9fb07a /* r3: hue 120 */, 0.15, rnd);
        sg.userData.strand = true;
        sg.setAttribute('aLift', new THREE.BufferAttribute(new Float32Array(sg.attributes.position.count).fill(0.3), 1));
        canopy.push(sg);
      }
    }
    // r1: one gradient over the whole canopy (per-blob gradients outlined every sphere)
    let y0 = Infinity, y1 = -Infinity;
    for (const b of canopy) { b.computeBoundingBox(); y0 = Math.min(y0, b.boundingBox!.min.y); y1 = Math.max(y1, b.boundingBox!.max.y); }
    for (const b of canopy) {
      if (b.userData.strand) { parts.push(b); continue; }
      const bp = b.attributes.position, bc = b.attributes.color;
      const lift = kind === 'blossom' ? new Float32Array(bp.count) : null;
      for (let v = 0; v < bp.count; v++) {
        const t = (bp.getY(v) - y0) / Math.max(1e-3, y1 - y0);
        if (kind === 'maple') { // r2: per-channel so shade stays warm instead of desaturating to olive
          bc.setXYZ(v, bc.getX(v) * (0.38 + 0.97 * t), bc.getY(v) * (0.42 + 0.93 * t), bc.getZ(v) * (0.3 + 1.05 * t)); // r3: underside .35-.4 -> top 1.35 (jungle L range 15) // pdm.101: deeper amber-green underside so the canopy reads as foliage over shade, not a boulder
        } else if (kind === 'blossom') { // r1/r2: undersides went indigo: lighter floor, less blue low, self-lift
          const g = 0.85 + 0.2 * t;
          bc.setXYZ(v, bc.getX(v) * g, bc.getY(v) * g, bc.getZ(v) * g * (0.72 + 0.28 * t)); // r3: darkest 30% violet
          lift![v] = 0.5 * (1 - t) + 0.15;
        } else {
          const g = 0.7 + 0.35 * t; bc.setXYZ(v, bc.getX(v) * g, bc.getY(v) * g, bc.getZ(v) * g);
        }
      }
      if (lift) b.setAttribute('aLift', new THREE.BufferAttribute(lift, 1));
      parts.push(b);
    }
  }
  for (const g of parts) if (!g.attributes.aLift) g.setAttribute('aLift', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
  // pdm.79: flat normals everywhere; canopy blobs bend 55% toward the radial from their centre so a blob shades
  // round with soft facets instead of a pile of high-contrast dice
  for (const g of parts) {
    if (g.index) continue;
    g.computeVertexNormals();
    if (!g.userData.round) continue;
    // r2: bent normals made it worse twice (facet SD 30-32): keep the facets, compress their range instead:
    // colour x.78 with a flat self-lift (emissive .6 x aLift .33 ~ +.2 of the colour) -> SD x~.78, tops down
    const gc = g.attributes.color; for (let v = 0; v < gc.count; v++) gc.setXYZ(v, gc.getX(v) * 0.70, gc.getY(v) * 0.70, gc.getZ(v) * 0.70); // r3: x.78 + lift raised the tops (p95 186)
    const la = g.attributes.aLift as THREE.BufferAttribute; for (let v = 0; v < la.count; v++) la.setX(v, Math.max(la.getX(v), 0.25));
  }
  { // pdm.116: one soft canopy volume: normals 85% toward the radial from the whole canopy's centre (per-clump bending failed
    // twice: every clump became its own ball), plus smooth per-position leaf-clump value noise instead of per-face dice
    const round = parts.filter((g) => g.userData.round);
    if (round.length) {
      const bb = new THREE.Box3(); for (const g of round) { g.computeBoundingBox(); bb.union(g.boundingBox!); }
      const C = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.min.y + (bb.max.y - bb.min.y) * 0.3, (bb.min.z + bb.max.z) / 2);
      const n = new THREE.Vector3(), r = new THREE.Vector3();
      for (const g of round) {
        const gp = g.attributes.position, gn = g.attributes.normal, gc = g.attributes.color;
        for (let v = 0; v < gp.count; v++) {
          const x = gp.getX(v), y = gp.getY(v), z = gp.getZ(v);
          r.set(x - C.x, (y - C.y) * 1.3, z - C.z).normalize();
          n.set(gn.getX(v), gn.getY(v), gn.getZ(v)).lerp(r, 1.0).normalize(); // r2: .93 unchanged facet SD; r1: .85 left facet SD 8.3/12.5
          gn.setXYZ(v, n.x, n.y, n.z);
          const k = 1 + 0.10 * Math.sin(x * 3.1 + y * 1.7) * Math.sin(z * 2.9 - y * 2.3) + 0.06 * Math.sin(x * 7.3 + z * 6.1 + y * 5.2);
          gc.setXYZ(v, gc.getX(v) * k, gc.getY(v) * k, gc.getZ(v) * k);
        }
      }
    }
  }
  return mergeGeometries(parts)!;
}

function rockGeometry(rnd: () => number, scale = 1): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const s = (0.8 + rnd() * 1.1) * scale;
    const a = rnd() * Math.PI * 2, d = i === 0 ? 0 : (0.6 + rnd() * 0.9) * scale;
    const g = new THREE.DodecahedronGeometry(s, 0);
    g.rotateX(rnd() * 3); g.rotateZ(rnd() * 3);
    parts.push(colored(tx(g, Math.cos(a) * d, s * 0.55, Math.sin(a) * d, 1, 0.75 + rnd() * 0.4, 1), [0x8a8f96, 0x7a7f86, 0x9aa0a6, 0x6f747b][i % 4], 0.12, rnd));
  }
  // moss caps
  parts.push(colored(tx(new THREE.IcosahedronGeometry(0.7 * scale, 0), 0, 1.25 * scale, 0, 1.4, 0.35, 1.2), 0x5e6573 /* pdm.70 r3: the shader moss pass greens it; 0x6c7d53 still rendered lime */, 0.2, rnd));
  return mergeGeometries(parts)!;
}

function pillarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(colored(tx(new THREE.BoxGeometry(2.4, 0.5, 2.4), 0, 0.25, 0), 0x8c8a84));
  parts.push(colored(tx(new THREE.CylinderGeometry(0.75, 0.9, 4.2, 8), 0, 2.6, 0), 0xa8a39a));
  parts.push(colored(tx(new THREE.BoxGeometry(1.8, 0.35, 1.8), 0, 4.8, 0), 0x8c8a84));
  // lantern glass is its own emissive mesh (lanternGlass); here only the roof
  parts.push(colored(tx(new THREE.ConeGeometry(0.95, 0.6, 6), 0, 6.2, 0), 0x6a4630));
  return mergeGeometries(parts)!;
}

export interface MapView {
  group: THREE.Group;
  update(time: number, bossAwake?: boolean): void;
  /** swap code-built props for Blender GLBs once assets.preloadModels() resolved (pdm.5) */
  upgradeProps?: () => void;
  setStructureGlow?: (team: 0 | 1, on: boolean) => void;
  /** blossom tree spots (x, z, scale) for drifting petals (pdm.23) */
  blossoms?: { x: number; z: number; s: number }[];
}

export function buildMap(scene: THREE.Scene, quality: 'high' | 'low', renderer: THREE.WebGLRenderer): MapView {
  const group = new THREE.Group();
  scene.add(group);
  const rnd = mulberry32(4242);

  // ground
  occluderUniforms.uCutLow.value = quality === 'low' ? 1 : 0;
  const groundTex = bakeGround(renderer, quality === 'high' ? 4096 : 2048);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD, WORLD, 1, 1).rotateX(-Math.PI / 2),
    withClouds(withGroundDetail(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95, metalness: 0 }))),
  );
  ground.receiveShadow = true;
  group.add(ground);

  // far ground ring so the edge never shows
  const far = new THREE.Mesh(new THREE.RingGeometry(WORLD * 0.5, 600, 32, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3e6b33, roughness: 1 }));
  far.position.y = -0.02;
  group.add(far);

  // river
  const riverLen = MAP_HALF * 2 * Math.SQRT2 + 20;
  const riverGeo = new THREE.PlaneGeometry(RIVER_HALF_W * 2 + 0.6, riverLen, 8, 160);
  // bend along the meander
  const pos = riverGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const across = pos.getX(i), along = pos.getY(i);
    const off = Math.sin(along * 0.09) * 2.2;
    // local frame: along axis = (1,1)/√2, across = (1,-1)/√2
    const wx = (along + 0) * Math.SQRT1_2 + (across + off) * Math.SQRT1_2;
    const wz = along * Math.SQRT1_2 - (across + off) * Math.SQRT1_2;
    pos.setXYZ(i, wx, 0.06, wz);
  }
  riverGeo.computeVertexNormals();
  const riverMat = new THREE.ShaderMaterial({
    transparent: true,
    defines: { AA_GRADE: '' }, // pdm.154: transparent, so the low-tier grade chunk needs this to include it
    side: THREE.DoubleSide,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uPit: { value: new THREE.Vector2(BOSS_PIT.x, BOSS_PIT.z) } },
    vertexShader: `
      varying vec2 vUv; varying vec3 vW;
      void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `
      uniform float uTime; uniform vec2 uPit; varying vec2 vUv; varying vec3 vW;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      void main(){
        float edge = min(vUv.x, 1.-vUv.x);
        vec2 p = vec2(vUv.x*4., vUv.y*120. - uTime*1.6);
        float w = n(p) * .6 + n(p*2.3 + 7.) * .4;
        // pdm.17 (critic r1): muted teal so the river sits with grass/stone instead of shouting over heroes.
        // Linear values, sRGB in comments. Ramp shallow->deep over 0.22 of the half-width.
        // critic r2: the grade's teal shadows strip red, so red is lifted here to land near #1c5f68 / #2f7a7c
        vec3 deep = vec3(.030,.110,.135);
        vec3 mid = vec3(.045,.195,.205);
        vec3 shallow = vec3(.051,.230,.204); // pdm.69 r1: x0.85 (bank band 2x the core read milky) // pdm.48: lip was 1.8x the core and brighter than dry sand
        float d = smoothstep(0.0, 0.22, edge);
        vec3 col = mix(shallow, mid, smoothstep(0.0, 0.5, d));
        col = mix(col, deep, smoothstep(0.5, 1.0, d));
        col *= 1.0 + (n(vW.xz * 0.15) - 0.5) * 0.22 * d;           // +-11% core variation (pdm.48: core was flat, 5%)
        // slow lengthwise flow streaks, ~0.05 of the width, low contrast
        float st = n(vec2(vUv.x * 12., vUv.y * 6. - uTime * 0.6));
        col *= 1.0 + smoothstep(.55, .75, st) * .18 * d;
        // pdm.69: deeper core + two world-scale flow layers (+-8%) so the body is not one flat teal (local SD 6.6-13.5)
        col *= mix(1., .84, smoothstep(.20, .50, edge)); /* r2: .72 was 27% darker */ // r1: a true centre (d saturated at edge .22)
        float fa = n(vec2(vW.x + vW.z, vW.x - vW.z) * vec2(.12, .6) * .7071 + vec2(-uTime * .35, 0.));
        float fb = n(vec2(vW.x + vW.z, vW.x - vW.z) * vec2(.3, 1.7) * .7071 + vec2(-uTime * .5, 3.));
        col *= 1. + ((smoothstep(.3, .7, fa) - .5) * .36 + (smoothstep(.3, .7, fb) - .5) * .20) * d; // r1: noise only spans +-.15: stretched
        // ripples: thin, stretched 4:1 along the flow, broken by noise, small shift toward #2f8a8f
        float rb = n(vec2(vUv.x * 28., vUv.y * 28. - uTime * 2.0)) * n(vec2(vUv.x * 7. + 5., vUv.y * 70. - uTime * 1.2));
        col = mix(col, vec3(.028,.254,.275), smoothstep(.30, .42, rb) * .12);
        col += smoothstep(.62,.8,w) * .02;
        // sun glints: tiny, warm, sparse, twinkling
        vec2 gp = vW.xz * 1.6; // pdm.48: glints were 1-3 px specks (L 219), read as dead pixels
        float gl = n(gp + uTime * vec2(.8, .3)) * n(gp * 1.37 - uTime * vec2(.4, .7));
        col += smoothstep(.78, .92, gl) * .35 * d * vec3(1., .89, .60);
        // foam only on the bank lip and only where noise breaks it (~45%)
        float lip = 1.0 - smoothstep(0.0, 0.055, edge); // pdm.33: a touch wider so the bank line reads at game zoom
        float fn = n(vec2(vUv.x * 10., vUv.y * 35. - uTime * 1.1)); // pdm.48: ~2 m gaps so the breakup shows at game zoom
        float foam = lip * smoothstep(.50, .62, fn);
        { vec2 b0 = abs(vec2(vW.x - vW.z, vW.x + vW.z) * 0.7071) - vec2(5.5, 3.5); foam *= smoothstep(0.5, 2.0, length(max(b0, 0.0)) + min(max(b0.x, b0.y), 0.0)); }
        // inside the boss pit the bank is dark floor: thinner foam, tinted to water (critic r2 #3)
        float inPit = 1.0 - smoothstep(8.0, 9.5, length(vW.xz - uPit)); // pdm.50 r1: covers the outline bulges
        foam *= 1.0 - inPit * smoothstep(0.012, 0.03, edge); // narrow to ~0.015 of the width
        // pit: shallows darkened toward the core so the pit edge isn't a bright band (critic r3 #1)
        col = mix(col, mid * 0.35, inPit); // pdm.50 r2: (1-d) zeroed it at the bank, the only water the pit touches
        // bank foam peak #9cc4b6 (<= 1.6x the core), pit foam #4e7f80 at 0.6
        col = mix(col, mix(vec3(.26,.45,.39), vec3(.075,.21,.215), inPit), foam * mix(.4, .6, inPit)); // pdm.33 r2: lip peak <= hero median
        // bridge contact: no foam seam, water ~35% darker in the deck's shade (bridge at origin, rotated 45 deg)
        vec2 bl = vec2(vW.x - vW.z, vW.x + vW.z) * 0.7071;
        vec2 bq = abs(bl) - vec2(5.5, 3.5);
        float bd = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0);
        float under = 1.0 - smoothstep(0.0, bl.y > 0.0 ? 0.9 : 0.4, bd); // pdm.33 r2: one-sided, short deck shade
        under *= 1.0 - smoothstep(4.4, 5.4, abs(bl.x)); // pdm.48: deck shade stops at the arch foot (was a straight-edged quad)
        col = mix(col, col * 0.65, under);
        // pdm.33: bridge wake. Water breaks along both deck edges (bl.y = +-3.5); the downstream side trails
        // longer streaks that drift with the flow, the upstream side is a short pressure line. Arch feet
        // (deck ends, |bl.x| ~ 5.5) get a soft churn ring.
        float outside = smoothstep(-0.2, 0.2, bd);
        float across = 1.0 - smoothstep(4.6, 5.6, abs(bl.x));               // only over the water span
        float dn = bl.y - 3.5, up = -3.5 - bl.y;                             // metres past each deck edge
        float sw = n(vec2(bl.x * 2.6, bl.y * 0.9 - uTime * 1.4)) * n(vec2(bl.x * 5.0 + 3.0, bl.y * 0.6 - uTime * 2.1)); // ~8:1 streaks
        float wl = 1.4 * (0.6 + 0.8 * n(vec2(bl.x * 1.5, 0.0)));            // ragged tail length, no ruled end line
        float tail = 1.0 - smoothstep(0.0, wl, dn); tail *= tail;
        float wakeDn = tail * step(0.0, dn) * smoothstep(.32, .52, sw + (1.0 - smoothstep(0.0, 0.35, dn)) * .12);
        // upstream pressure line sits past the rail/deck occlusion (0.5-1.4 m out)
        float wakeUp = step(0.5, up) * (1.0 - smoothstep(0.5, 1.4, up)) * smoothstep(.22, .40, sw + .12);
        // churn where the arch feet meet the water: at the river edge (3.2 m) on each deck edge
        float churn = (1.0 - smoothstep(0.3, 1.1, length(vec2(abs(bl.x) - 3.6, abs(bl.y) - 3.5)))) * smoothstep(.35, .55, n(bl * 3.0 + uTime * .9));
        float wake = clamp((wakeDn * .85 + wakeUp * .7) * across * outside * edge * 8.0 + churn * .9, 0.0, 1.0);
        { // pdm.88: view-dependent sky sheen on a flow-perturbed normal (the water had nothing angle-dependent)
          vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vec3((fa - .5) * .5, 1., (fb - .5) * .5));
          float fr = pow(1. - max(dot(N, V), 0.), 3.);
          col = mix(col, vec3(.46, .60, .74), clamp(fr * .55, 0., .38) * (1. - inPit));
          }
        col = mix(col, vec3(.20,.40,.38), wake * .30); // critic r1: peak <= L140, never brighter than heroes   // same foam tone as the bank (#9cc4b6-ish after grade)
        foam = max(foam, wake * .8);
        col = mix(vec3(dot(col, vec3(.2126, .7152, .0722))), col, mix(.62, .46, smoothstep(.20, .50, edge))); // r2: core S 192 // pdm.69: -18% saturation (body S 166 out-shouted grass)
        col = mix(col, vec3(1., .9, .72), .85 * smoothstep(.50, .64, fa * fb * 1.6) * smoothstep(.74, .86, n(vW.xz * 11. + uTime * vec2(2.7, 1.8))) * smoothstep(.15, .45, edge) * (1. - inPit)); // pdm.135 post-cap: after the desat so the warm tint survives (was R-B -37)
        float a = smoothstep(0., .03, edge) * (.82 + .12 * d) + foam * .15 * (1.0 - under);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const river = new THREE.Mesh(riverGeo, riverMat);
  river.renderOrder = 1;
  group.add(river);

  // bridge over river at the centre (road crosses here)
  const bridge = new THREE.Group();
  const deck = new THREE.Mesh(colored(new THREE.BoxGeometry(11, 0.5, 7), 0xa29a8c), vcMat);
  deck.position.y = 0.25;
  deck.receiveShadow = true;
  bridge.add(deck);
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(colored(new THREE.BoxGeometry(11, 0.7, 0.4), 0xc7c0b2), vcMat);
    rail.position.set(0, 0.85, side * 3.3);
    rail.castShadow = true;
    bridge.add(rail);
    for (let i = -2; i <= 2; i++) {
      const post = new THREE.Mesh(colored(new THREE.BoxGeometry(0.6, 1.3, 0.6), 0xb3ab9c), vcMat);
      post.position.set(i * 2.6, 0.9, side * 3.3);
      post.castShadow = true;
      bridge.add(post);
    }
  }
  bridge.rotation.y = Math.PI / 4; // deck length along river-crossing direction (x=-z)
  group.add(bridge);

  // trees: instanced per kind
  type TreeKind = 'maple' | 'pine' | 'willow' | 'blossom';
  const treeSpots: { x: number; z: number; s: number; kind: TreeKind; r: number; b?: number }[] = [];
  const kindsFor = (x: number, z: number): TreeKind => {
    const v = rnd();
    if (Math.abs(x) > MAP_HALF || Math.abs(z) > MAP_HALF) return v < 0.6 ? 'pine' : v < 0.75 ? 'maple' : 'willow'; // pdm.92: ochre maples were 32-44% of every edge frame
    return v < 0.4 ? 'maple' : v < 0.65 ? 'pine' : v < 0.85 ? 'willow' : 'blossom';
  };
  // obstacle clusters
  for (const o of OBSTACLES) {
    if (o.kind !== 'trees') continue;
    const n = Math.round(o.r * 1.6);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd();
      const d = i === 0 ? 0 : o.r * (0.4 + rnd() * 0.5);
      treeSpots.push({ x: o.x + Math.cos(a) * d, z: o.z + Math.sin(a) * d, s: 1 + rnd() * 0.5, kind: kindsFor(o.x, o.z), r: rnd() * 6 });
    }
  }
  // border forest
  const borderStep = quality === 'high' ? 3.2 : 4.5;
  for (let ring = 0; ring < 4; ring++) {
    const half = MAP_HALF - 1 + ring * 4.2;
    for (let t = -half; t <= half; t += borderStep) {
      for (const [x, z] of [[t, -half], [t, half], [-half, t], [half, t]] as const) {
        const jx = x + (rnd() - 0.5) * 2.5, jz = z + (rnd() - 0.5) * 2.5;
        // keep base corners open a bit
        if (Math.hypot(jx - BASE[0].x, jz - BASE[0].z) < 10 || Math.hypot(jx - BASE[1].x, jz - BASE[1].z) < 10) continue;
        // pdm.54: rings 0-1 near the pool covered 25% of the spawn fountain on the camera side
        if (Math.hypot(jx - FOUNTAIN[0].x, jz - FOUNTAIN[0].z) < 15 || Math.hypot(jx - FOUNTAIN[1].x, jz - FOUNTAIN[1].z) < 15) continue;
        treeSpots.push({ x: jx, z: jz, s: 1.1 + rnd() * 0.8 + ring * 0.15, kind: kindsFor(jx * 2, jz * 2), r: rnd() * 6, b: [1, 0.92, 0.82, 0.72][ring] }); // pdm.92: outer rings recede
      }
    }
  }
  // scattered decorative trees in wilds (away from road/river/camps)
  for (let i = 0; i < (quality === 'high' ? 70 : 35); i++) {
    const x = (rnd() - 0.5) * (MAP_HALF * 2 - 10), z = (rnd() - 0.5) * (MAP_HALF * 2 - 10);
    if (roadDist(x, z) < 9 || riverDist(x, z) < 7) continue;
    if (CAMPS.some((c) => Math.hypot(c.x - x, c.z - z) < 8)) continue;
    if (Math.hypot(x - BOSS_PIT.x, z - BOSS_PIT.z) < 12 || Math.hypot(x - TOAD_PIT.x, z - TOAD_PIT.z) < 11) continue;
    if (Math.hypot(x - BASE[0].x, z - BASE[0].z) < 18 || Math.hypot(x - BASE[1].x, z - BASE[1].z) < 18) continue;
    if (OBSTACLES.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + 3)) continue;
    // decorative trees in the play space would block visually but not physically; keep them sparse & small
    treeSpots.push({ x, z, s: 0.75 + rnd() * 0.3, kind: kindsFor(x, z), r: rnd() * 6 });
  }
  const kinds: TreeKind[] = ['maple', 'pine', 'willow', 'blossom'];
  for (const kind of kinds) {
    const spots = treeSpots.filter((s) => s.kind === kind);
    if (!spots.length) continue;
    // 3 shape variants per kind
    for (let v = 0; v < 3; v++) {
      const vs = spots.filter((_, i) => i % 3 === v);
      if (!vs.length) continue;
      const geo = treeGeometry(kind, rnd);
      const mesh = new THREE.InstancedMesh(geo, treeSoftMat, vs.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), tc = new THREE.Color();
      vs.forEach((t, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.r);
        s.setScalar(t.s);
        p.set(t.x, 0, t.z);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        const h = Math.abs(Math.sin(t.x * 12.9898 + t.z * 78.233) * 43758.5453) % 1; // pdm.92: +-8% per tree, position hash keeps the seeded layout
        mesh.setColorAt(i, tc.setScalar((t.b ?? 1) * (0.92 + 0.16 * h)));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      group.add(mesh);
    }
  }

  let proceduralRocks: THREE.Mesh | null = null;
  let proceduralPillars: THREE.Mesh | null = null, proceduralLamps: THREE.Mesh | null = null;
  let lanternGlowMat: THREE.MeshStandardMaterial | null = null;
  // rocks & pillars (obstacles): one merged mesh (was one draw each), lantern glass a second, glowing one
  {
    const rockParts: THREE.BufferGeometry[] = [];
    const pillarParts: THREE.BufferGeometry[] = [];
    const glass: THREE.BufferGeometry[] = [];
    for (const o of OBSTACLES) {
      if (o.kind === 'rock') rockParts.push(rockGeometry(rnd, o.r / 2.2).translate(o.x, 0, o.z));
      else if (o.kind === 'pillar') {
        pillarParts.push(pillarGeometry().translate(o.x, 0, o.z));
        glass.push(new THREE.CylinderGeometry(0.5, 0.5, 0.9, 6).toNonIndexed().translate(o.x, 5.45, o.z));
      }
    }
    const rocks = new THREE.Mesh(mergeGeometries(rockParts)!, rockMat);
    rocks.castShadow = true; rocks.receiveShadow = true;
    group.add(rocks);
    proceduralRocks = rocks;
    if (pillarParts.length) {
      proceduralPillars = new THREE.Mesh(mergeGeometries(pillarParts)!, rockMat);
      proceduralPillars.castShadow = true;
      group.add(proceduralPillars);
    }
    if (glass.length) {
      // critic r3 #3: lantern caps went dull after the relight; emissive so they read as lit at night tones
      const lanternMat = seeThrough(new THREE.MeshStandardMaterial({ color: 0xff8a2a, emissive: 0xff7010, emissiveIntensity: 1.35, /* r2: 39% of glass clipped R>=250 */ flatShading: true, roughness: 0.6, toneMapped: false }) /* pdm.119: glass read as dull cream (L179) */);
      for (const g of glass) g.deleteAttribute('uv');
      const lamps = new THREE.Mesh(mergeGeometries(glass)!, lanternMat);
      group.add(lamps);
      proceduralLamps = lamps;
      lanternGlowMat = lanternMat;
      // pdm.118: warm light pool on the ground under each lantern (one merged additive draw)
      const pools: THREE.BufferGeometry[] = [];
      for (const o of OBSTACLES) if (o.kind === 'pillar') {
        const pg = new THREE.CircleGeometry(2.6, 24).rotateX(-Math.PI / 2);
        const pp = pg.attributes.position, pc = new Float32Array(pp.count * 3);
        for (let v = 0; v < pp.count; v++) { const r = Math.hypot(pp.getX(v), pp.getZ(v)) / 2.6, a = Math.pow(1 - r, 1.6) * 0.30; pc.set([a, a * 0.62, a * 0.25], v * 3); }
        pg.setAttribute('color', new THREE.BufferAttribute(pc, 3)); pg.deleteAttribute('uv'); pg.deleteAttribute('normal');
        pools.push(pg.translate(o.x, 0.06, o.z));
      }
      if (pools.length) {
        const poolM = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
        // pdm.154: on low the light lands after tone mapping: additive .30 gave 2.4x high's light, .10 was too weak in
        // shade (dR -36). Screen blend (src + dst(1 - src)) stays strong on dark ground and gentle on lit ground.
        if (quality === 'low') Object.assign(poolM, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor });
        const pm = new THREE.Mesh(mergeGeometries(pools)!, poolM);
        pm.name = 'lanternPools'; pm.renderOrder = 2; group.add(pm);
      }
    }
  }
  // small scattered rocks & grass tufts (non-blocking decoration)
  {
    const tuftParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const g = new THREE.ConeGeometry(0.09, 0.6 + rnd() * 0.3, 3);
      g.rotateZ((rnd() - 0.5) * 0.6); g.rotateX((rnd() - 0.5) * 0.6);
      tuftParts.push(colored(tx(g, (rnd() - 0.5) * 0.5, 0.3, (rnd() - 0.5) * 0.5), [0x6aa84f, 0x7dbb5a, 0x5c9a45][i % 3]));
    }
    const tuftGeo = mergeGeometries(tuftParts)!;
    const flowerParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) flowerParts.push(colored(tx(new THREE.CircleGeometry(0.1, 5).rotateX(-Math.PI / 2 + (rnd() - 0.5) * 0.5), (rnd() - 0.5) * 0.6, 0.07 + rnd() * 0.05, (rnd() - 0.5) * 0.6), [0xc4c4c0, 0xc9b350, 0xc9708a, 0xd9a0b0][i] /* pdm.140: flat 5-petal heads on the ground (ico balls at y .25 floated as candy gems; blue 0x8d7cad matched team blue) */ /* critic #4: -25% so no prop out-shines VFX */));
    const flowerGeo = mergeGeometries(flowerParts)!;
    const count = quality === 'high' ? 240 : 120; /* pdm.142 r1: tufts were the busiest ground element */ // pdm.73: -40%, open fields stay open (117-341 even specks per frame)
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, count);
    const flowers = new THREE.InstancedMesh(flowerGeo, vcMat, Math.floor(count / 3));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    let ti = 0, fi = 0;
    for (let i = 0; i < count * 2 && (ti < count || fi < flowers.count); i++) {
      const x = (rnd() - 0.5) * (MAP_HALF * 2), z = (rnd() - 0.5) * (MAP_HALF * 2);
      if (roadDist(x, z) < 4 || riverDist(x, z) < RIVER_HALF_W + 0.5 || Math.hypot(x, z) < 7.5 || Math.hypot(x - BOSS_PIT.x, z - BOSS_PIT.z) < 8.2
        || Math.hypot(x - (BASE[0].x - 1.5), z - (BASE[0].z + 1.5)) < 17.3 || Math.hypot(x - (BASE[1].x + 1.5), z - (BASE[1].z - 1.5)) < 17.3) continue; // pdm.54 r2: no tufts through the pool / on the plaza
      // patches: dense where a low-frequency field is high, mostly empty elsewhere (~30% of ground)
      const patch = Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.17 - 0.7) + 0.6 * Math.sin((x + z) * 0.073);
      if (patch < 0.62 && rnd() < 0.95) continue; // pdm.73: was 0.8 (a fifth of the tufts sprinkled evenly)
      const nearLane = roadDist(x, z) < 5.5;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6);
      s.setScalar(0.8 + rnd() * 0.7);
      p.set(x, 0, z);
      m.compose(p, q, s);
      if (rnd() < 0.75) { if (ti < count) tufts.setMatrixAt(ti++, m); }
      else if (fi < flowers.count && !nearLane) flowers.setMatrixAt(fi++, m);
    }
    tufts.count = ti; flowers.count = fi;
    group.add(tufts, flowers);
  }

  // pdm.67: set dressing so the open grass between objects is not bare (empty discs r 124-166 px).
  // r1: themed clusters (ruin / grove) on a 10 m grid (the 5 m grid read as even confetti, Clark-Evans R 1.39).
  {
    const occ: [number, number, number][] = treeSpots.map((t) => [t.x, t.z, 2.2 * t.s] as [number, number, number]);
    for (const o of OBSTACLES) occ.push([o.x, o.z, o.r + 1.2]);
    for (const c of CAMPS) occ.push([c.x, c.z, 6.8]);
    occ.push([BOSS_PIT.x, BOSS_PIT.z, 11], [TOAD_PIT.x, TOAD_PIT.z, 9], [BASE[0].x, BASE[0].z, 19], [BASE[1].x, BASE[1].z, 19], [0, 0, 9]);
    const free = (x: number, z: number, pad: number) => roadDist(x, z) > 5.5 + pad && riverDist(x, z) > RIVER_HALF_W + 2 + pad
      && Math.abs(x) < MAP_HALF - 3 && Math.abs(z) < MAP_HALF - 3 && occ.every(([ox, oz, or]) => Math.hypot(x - ox, z - oz) > or + pad);
    /** camp-stone moss pass: up-facing facets mixed 0.75 toward moss */
    const mossTop = (g: THREE.BufferGeometry) => {
      const gg = g.index ? g.toNonIndexed() : g; gg.computeVertexNormals();
      const nn = gg.attributes.normal, cc = gg.attributes.color;
      for (let v = 0; v < nn.count; v++) if (nn.getY(v) > 0.93) cc.setXYZ(v, cc.getX(v) * 0.7 + 0.107 * 0.3, cc.getY(v) * 0.7 + 0.147 * 0.3, cc.getZ(v) * 0.7 + 0.073 * 0.3 /* r2: grey moss (.36,.42,.30) at 0.3; the shader adds its own */ /* linear (was sRGB values) */ /* 0.75 to camp moss read as mint chips on small props */);
      return gg;
    };
    let mossN = 0; // r2: moss only on low pieces (slabs, plinths); shafts/tablets got green lids
    const stone = (g: THREE.BufferGeometry, low = false) => { stoneProps.push(low && mossN++ % 2 ? mossTop(g) : g); };
    // brush clump: 7 broad blades, normals bent up (3-sided cones under a high sun rendered L 51 teal holes)
    const brushParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const g = new THREE.ConeGeometry(0.16, 0.75 + rnd() * 0.25, 3); g.translate(0, 0.4, 0);
      g.rotateZ((rnd() - 0.5) * 0.9); g.rotateX((rnd() - 0.5) * 0.9);
      const cg = colored(tx(g, (rnd() - 0.5) * 0.7, 0, (rnd() - 0.5) * 0.7), [0x4e6f2a, 0x557830, 0x5e7e37][i % 3] /* r3: lit L 142-153 > heroes */, 0.1, rnd);
      cg.computeVertexNormals();
      const nn = cg.attributes.normal, nv = new THREE.Vector3();
      for (let v = 0; v < nn.count; v++) { nv.set(nn.getX(v), nn.getY(v) + 1.2, nn.getZ(v)).normalize(); nn.setXYZ(v, nv.x, nv.y, nv.z); }
      brushParts.push(cg);
    }
    const brushMax = quality === 'high' ? 1000 : 500; // r3: 520 cap starved the +x side
    const brush = new THREE.InstancedMesh(mergeGeometries(brushParts)!, brushMat, brushMax);
    // bamboo: one 6-stalk cluster drawn instanced so every cluster gets its own wind phase
    const bambooParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const hh = 1.8 + rnd() * 1.0, bx = (rnd() - 0.5) * 1.1, bz = (rnd() - 0.5) * 1.1;
      const c = new THREE.CylinderGeometry(0.07, 0.09, hh, 5); c.rotateZ((rnd() - 0.5) * 0.15);
      bambooParts.push(colored(tx(c, bx, hh / 2, bz), [0x7fa64a, 0x8fb455, 0x6f9440][i % 3], 0.08, rnd));
      const lf = new THREE.ConeGeometry(0.35, 0.8, 4); lf.rotateZ(Math.PI * 0.5 + (rnd() - 0.5));
      bambooParts.push(colored(tx(lf, bx + 0.2, hh * 0.85, bz, 1, 0.35, 1, rnd() * 6), 0x5e8c4e /* r2: crown vanished into grass */, 0.1, rnd));
    }
    for (const g of bambooParts) { if (g.index) continue; g.setAttribute('aLift', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1)); }
    const bambooMax = quality === 'high' ? 60 : 30;
    const bamboo = new THREE.InstancedMesh(mergeGeometries(bambooParts)!, treeMat, bambooMax);
    const stoneProps: THREE.BufferGeometry[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    let bi = 0, bbi = 0;
    const brushPatch = (cx: number, cz: number, rad = 1.6) => {
      const n = 6 + Math.floor(rnd() * 6);
      for (let i = 0; i < n && bi < brushMax; i++) {
        const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * rad, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        if (!free(x, z, -1.2)) continue;
        q.setFromAxisAngle(Y, rnd() * 6); sc.setScalar(0.8 + rnd() * 0.5); pv.set(x, 0, z);
        m.compose(pv, q, sc); brush.setMatrixAt(bi++, m);
      }
    };
    const tablet = (x: number, z: number) => { // stone tablet standing (leaning) in its base slab
      const ry = rnd() * 6, lean = rnd() < 0.6;
      stone(colored(tx(new THREE.BoxGeometry(1.0, 0.22, 0.55), x, 0.11, z, 1, 1, 1, ry), 0x77756f, 0.1, rnd), true);
      const t = new THREE.BoxGeometry(0.75, lean ? 1.2 : 0.18, lean ? 0.2 : 1.1);
      if (lean) t.rotateX(0.25);
      stone(colored(tx(t, x, lean ? 0.22 + 0.55 : 0.22 + 0.09, z, 1, 1, 1, ry), [0x84827b, 0x8e8b84][Math.floor(rnd() * 2)], 0.1, rnd));
    };
    const lanternBase = (x: number, z: number) => { // broken lantern: plinth, snapped shaft, fallen roof cap
      const ry = rnd() * 6;
      stone(colored(tx(new THREE.CylinderGeometry(0.55, 0.65, 0.3, 6), x, 0.15, z, 1, 1, 1, ry), 0x7f7d76, 0.08, rnd), true);
      const sh = 0.5 + rnd() * 0.2; // r2: tall bare shaft read as a bollard: short shaft + firebox, cap leaning on the plinth
      stone(colored(tx(new THREE.CylinderGeometry(0.2, 0.24, sh, 6), x, 0.3 + sh / 2, z, 1, 1, 1, ry), 0x8e8b84, 0.08, rnd));
      // r3: open firebox (sill + 4 corner posts, grass shows through) so it reads as a lantern, not a cube
      const fy = 0.3 + sh;
      stone(colored(tx(new THREE.BoxGeometry(0.5, 0.06, 0.5), x, fy + 0.03, z, 1, 1, 1, ry), 0x8e8b84, 0.08, rnd));
      for (const [px, pz] of [[0.16, 0.16], [-0.16, 0.16], [0.16, -0.16], [-0.16, -0.16]]) {
        const c = Math.cos(ry), sn = Math.sin(ry);
        stone(colored(tx(new THREE.BoxGeometry(0.1, 0.38, 0.1), x + px * c + pz * sn, fy + 0.25, z - px * sn + pz * c, 1, 1, 1, ry), 0x8e8b84, 0.08, rnd));
      }
      if (rnd() < 0.5) { // roof still on
        const roofG = new THREE.ConeGeometry(0.62, 0.32, 4); roofG.rotateY(Math.PI / 4);
        stone(colored(tx(roofG, x, fy + 0.45 + 0.16, z, 1, 1, 1, ry), 0x6e6c66, 0.08, rnd));
        stone(colored(tx(new THREE.ConeGeometry(0.1, 0.18, 4), x, fy + 0.45 + 0.32 + 0.09, z, 1, 1, 1, ry), 0x6e6c66, 0.08, rnd));
      } else {
        const capG = new THREE.ConeGeometry(0.7, 0.4, 4); capG.rotateZ(Math.PI / 2 - 0.6);
        stone(colored(tx(capG, x + Math.cos(ry) * 0.6, 0.35, z - Math.sin(ry) * 0.6, 1, 1, 1, ry), 0x6e6c66, 0.08, rnd));
      }
    };
    const bambooAt = (x: number, z: number) => {
      if (bbi >= bambooMax) return;
      q.setFromAxisAngle(Y, rnd() * 6); sc.setScalar(0.85 + rnd() * 0.3); pv.set(x, 0, z);
      m.compose(pv, q, sc); bamboo.setMatrixAt(bbi++, m);
    };
    const near = (cx: number, cz: number) => { const a = rnd() * Math.PI * 2, d = 1.2 + rnd() * 1.8; return [cx + Math.cos(a) * d, cz + Math.sin(a) * d]; };
    const patchN = (x: number, z: number) => Math.sin(x * 0.21 + 1.3) * Math.sin(z * 0.17 - 0.7) + 0.6 * Math.sin((x + z) * 0.073);
    for (let gx = -MAP_HALF + 4; gx < MAP_HALF - 4; gx += 6) for (let gz = -MAP_HALF + 4; gz < MAP_HALF - 4; gz += 6) { // r3: 6 m, R 1.15 -> ~1.0
      // r2: keep cells by the tuft patch noise (random keep left a lattice, centres R 1.43), +-4 m jitter, 3 re-rolls
      if (patchN(gx, gz) < 0.2) continue;
      let x = 0, z = 0, ok = false;
      for (let t = 0; t < 4 && !ok; t++) { x = gx + (rnd() - 0.5) * 8; z = gz + (rnd() - 0.5) * 8; ok = free(x, z, 0.8); }
      if (!ok) continue;
      if (rnd() < 0.5) { // ruin: tablet + lantern + brush
        tablet(x, z);
        const [lx, lz] = near(x, z); if (free(lx, lz, 0)) lanternBase(lx, lz);
        const [bx, bz] = near(x, z); brushPatch(bx, bz, 1.0);
      } else { // grove: bamboo + 2 brush
        bambooAt(x, z);
        for (let k = 0; k < 2; k++) { const [bx, bz] = near(x, z); brushPatch(bx, bz); }
      }
      occ.push([x, z, 3.5]);
    }
    // stone ledges: 2-3 low, tilted, darker-than-rock slabs hugging one side of each rock obstacle
    for (const o of OBSTACLES) {
      if (o.kind !== 'rock') continue;
      const side = rnd() * Math.PI * 2, n = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < n; i++) {
        // r0: long axis was radial (a grey star). r1: lower, shorter, tilted, below the rock's value
        const a = side + (i - (n - 1) / 2) * 0.6, d = o.r * 0.85 + 0.3, hh = 0.25 + rnd() * 0.2;
        const g = new THREE.DodecahedronGeometry(0.5, 0).scale(1.3, hh / 0.5, 1.0); // r2: boxes read as loose paving tiles
        g.rotateX((rnd() - 0.5) * 0.3); g.rotateZ((rnd() - 0.5) * 0.3);
        stoneProps.push(colored(tx(g, o.x + Math.cos(a) * d, hh * 0.3, o.z + Math.sin(a) * d, 1, 1, 1, Math.PI / 2 - a + (rnd() - 0.5) * 0.3), [0x62676d, 0x6a6f75][i % 2], 0.08, rnd));
      }
    }
    brush.count = bi; group.add(brush);
    bamboo.count = bbi; bamboo.castShadow = true; group.add(bamboo);
    if (stoneProps.length) { const sp = new THREE.Mesh(mergeGeometries(stoneProps)!, rockMat); sp.castShadow = true; sp.receiveShadow = true; group.add(sp); }
  }

  // boss pit: dark crater with violet glow and spikes
  const pitGroup = new THREE.Group();
  pitGroup.position.set(BOSS_PIT.x, 0, BOSS_PIT.z);
  pitGroup.name = 'bossPit';
  // critic r1: lighter grey-violet floor with a brighter centre so the boss and heroes read on it
  const pitFloorGeo = new THREE.RingGeometry(0.001, 7, 64, 14).rotateX(-Math.PI / 2); // pdm.50: 64 segs carry the outline jitter; r1: 14 rings so the lip gradient is sampled
  {
    const pp = pitFloorGeo.attributes.position, cols = new Float32Array(pp.count * 3);
    const cIn = new THREE.Color(0x05030c) /* pdm.127 */, cOut = new THREE.Color(0x3a3352) /* pdm.80: core L72 was lighter than the lip (a raised puddle): darkest at the centre */ /* lit result lands near #3a3550 / #5b4a7a */, c = new THREE.Color();
    const pitArm = new THREE.Color(0x3c2c78), cWall = new THREE.Color(0x6a5a86), cShadow = new THREE.Color(0x46082e) /* r3: sits just above the grade's slate shadow floor so it keeps its violet */;
    for (let v = 0; v < pp.count; v++) {
      const x = pp.getX(v), z = pp.getZ(v), r = Math.hypot(x, z);
      c.copy(cIn).lerp(cOut, THREE.MathUtils.smoothstep(r, 1.0, 5.6));
      { const sw = Math.sin(Math.atan2(z, x) * 6 + r * 1.3) * THREE.MathUtils.smoothstep(r, 0.6, 2.0) * (1 - THREE.MathUtils.smoothstep(r, 4.5, 5.6)); if (sw > 0.3) c.lerp(pitArm, Math.min(1, (sw - 0.3) * 2.2)); } // pdm.127 r3: x-scale of a near-black was invisible; lerp arms to a lit violet // pdm.127: 6-arm swirl (floor was a flat hole, L SD 8.3)
      // pdm.50 r1: depth cue. The camera looks toward -z, so the far rim shows a lit wall band and the
      // near rim falls into shadow under the lip (was an even dark ring all round: no sense of a drop)
      const far = THREE.MathUtils.clamp(-z / Math.max(r, 1e-3), 0, 1);
      c.lerp(cWall, far * THREE.MathUtils.smoothstep(r, 5.6, 6.0) * (1 - THREE.MathUtils.smoothstep(r, 6.8, 7.0))); // r2: full strength, wider
      c.lerp(cShadow, THREE.MathUtils.smoothstep(r, 5.0, 6.4) * 0.95 * (1 - far)); // r3: near-rim shadow band 11 -> 25+ px
      c.lerp(cShadow, THREE.MathUtils.smoothstep(r, 6.0, 7.0) * (0.95 - 0.5 * far));
      cols.set([c.r, c.g, c.b], v * 3);
      // pdm.50: irregular crater outline (was a perfect circle laid over river/dirt like a sticker)
      const k = 1 + pitJitter(Math.atan2(z, x)) * (r / 7) / 7;
      pp.setXYZ(v, x * k, pp.getY(v), z * k);
    }
    pitFloorGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }
  const pitFloor = new THREE.Mesh(pitFloorGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  pitFloor.position.y = 0.08; // above the river (0.06): the river pours into the abyss instead of over it
  pitFloor.receiveShadow = true;
  pitGroup.add(pitFloor);
  // pdm.50 r1: glow sits inside the lip and fades both ways (was a flat L 64 outline outside it: the 'sticker' edge)
  const pitGlowGeo = new THREE.RingGeometry(5.5, 6.9, 64, 2).rotateX(-Math.PI / 2);
  { const gp = pitGlowGeo.attributes.position, gc = new Float32Array(gp.count * 3), mid = new THREE.Color(0x8a3cc0);
    for (let v = 0; v < gp.count; v++) {
      const x = gp.getX(v), z = gp.getZ(v), r = Math.hypot(x, z), k = (r + pitJitter(Math.atan2(z, x)) * (r / 7)) / r;
      gp.setXYZ(v, x * k, gp.getY(v), z * k);
      const far = THREE.MathUtils.clamp(-z / Math.max(r, 1e-3), 0, 1); // r2: glow lights the far inner wall the camera sees
      const m = (Math.abs(r - 6.2) < 0.1 ? 1 : 0) * (far < 0.3 ? 0 : far); // pdm.80: near-side glow read as a lit band on the floor gc.set([mid.r * m, mid.g * m, mid.b * m], v * 3);
    }
    pitGlowGeo.setAttribute('color', new THREE.BufferAttribute(gc, 3)); }
  const pitGlow = new THREE.Mesh(pitGlowGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
  pitGlow.position.y = 0.09;
  pitGroup.add(pitGlow);
  // pdm.19: obsidian spikes (violet-tipped) + broken rim slabs, merged into one draw (was 14)
  const pitParts: THREE.BufferGeometry[] = [];
  // critic r1: 8 spikes on the far half only (camera looks toward -z), <= 3 m, set 1.5 m outside the rim
  const tip = new THREE.Color(0xb070ff), tmpC = new THREE.Color();
  const tipParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI + 0.25 + (i / 7) * (Math.PI - 0.5);
    const h = 1.8 + rnd() * 1.2;
    const g = colored(new THREE.ConeGeometry(0.5 + rnd() * 0.4, h, 5), 0x2e2338, 0.2, rnd);
    const pos = g.attributes.position, col = g.attributes.color;
    for (let v = 0; v < pos.count; v++) {
      const k = THREE.MathUtils.smoothstep(pos.getY(v), h * 0.2, h * 0.45);
      tmpC.setRGB(col.getX(v), col.getY(v), col.getZ(v)).lerp(tip, k);
      col.setXYZ(v, tmpC.r, tmpC.g, tmpC.b);
    }
    const rx = (rnd() - 0.5) * 0.5, rz = (rnd() - 0.5) * 0.5, sr = 8.5 + rnd() * 0.6;
    g.rotateX(rx); g.rotateZ(rz);
    pitParts.push(g.translate(Math.cos(a) * sr, h / 2 - 0.2, Math.sin(a) * sr));
    // emissive cap over the top 22% (critic r2): same transform as the spike
    const t = new THREE.ConeGeometry(0.06 + 0.26 * 0.55, h * 0.26, 5).translate(0, h / 2 - h * 0.13 + 0.01, 0);
    t.rotateX(rx); t.rotateZ(rz);
    tipParts.push(t.translate(Math.cos(a) * sr, h / 2 - 0.2, Math.sin(a) * sr));
  }
  for (let i = 0; i < 11; i++) {
    const a = ((i + 0.5) / 11) * Math.PI * 2 + (rnd() - 0.5) * 0.2;
    if (Math.sin(a) > 0.35) continue; // keep the camera-facing rim clear
    // half-buried broken blocks, not planks
    const g = colored(new THREE.DodecahedronGeometry(0.55 + rnd() * 0.3, 0), 0x51485a, 0.18, rnd);
    g.scale(1.5, 0.75, 1.0); g.rotateY(-a + (rnd() - 0.5) * 0.6);
    pitParts.push(g.translate(Math.cos(a) * 8.2, 0.18, Math.sin(a) * 8.2));
  }
  const pitRim = new THREE.Mesh(mergeGeometries(pitParts)!, rockMat);
  pitRim.castShadow = true;
  pitGroup.add(pitRim);
  pitGroup.add(new THREE.Mesh(mergeGeometries(tipParts)!, new THREE.MeshBasicMaterial({ color: 0x9a58e0 }) /* bloom + grade lift it to ~#c07aff */));
  // rune circle: ring + 8 spokes + inner ring, one additive mesh, turns slowly
  const runeParts: THREE.BufferGeometry[] = [new THREE.RingGeometry(4.45, 4.8, 64), new THREE.RingGeometry(1.95, 2.1, 48)]; // pdm.127: 0.10/0.04 m lines were sub-pixel in wide
  for (let i = 0; i < 8; i++) runeParts.push(new THREE.PlaneGeometry(0.14, 2.4).translate(0, 3.3, 0).rotateZ((i / 8) * Math.PI * 2));
  const rune = new THREE.Mesh(mergeGeometries(runeParts)!.rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xb060ff, transparent: true, opacity: 0.8, depthWrite: false })); // normal blend: real 0.3 mix, additive read ~0.9
  rune.position.y = 0.1;
  pitGroup.add(rune);
  group.add(pitGroup);

  // pdm.19: camp dressing so each camp reads as a place: a loose ring of stones and a stele, all camps one draw
  const campParts: THREE.BufferGeometry[] = [];
  for (const c of CAMPS) {
    const back = Math.atan2(c.z, c.x); // stele on the side away from the map centre
    // pdm.66: 5 weathered, half-sunk flat stones with mossy tops (7 identical dark dodecahedra read as coal / dice);
    // mid-grey (~L .3): below the beasts' contrast, above the near-black of pdm.59
    // r2: 7 stones straddling the dirt edge (r 4.7-5.2) so the ring frames the clearing; 0.5-0.85 m, long in plan
    for (let i = 0; i < 7; i++) {
      const a = back + Math.PI / 7 + (i / 7) * Math.PI * 2 + (rnd() - 0.5) * 0.25;
      const r = 4.7 + rnd() * 0.5, sz = 0.5 + rnd() * 0.35;
      // r1: per-corner hash jitter (shared corners move together, no cracks) breaks the regular D12 read
      const dg = new THREE.DodecahedronGeometry(sz, 0), dp = dg.attributes.position;
      for (let v = 0; v < dp.count; v++) {
        const h = Math.abs(Math.sin(Math.round(dp.getX(v) * 1e3) * 12.9898 + Math.round(dp.getY(v) * 1e3) * 78.233 + Math.round(dp.getZ(v) * 1e3) * 37.719 + c.x * 3.1 + i * 7.7) * 43758.5453) % 1;
        const k = 0.86 + 0.24 * h; dp.setXYZ(v, dp.getX(v) * k, dp.getY(v) * k, dp.getZ(v) * k);
      }
      dg.computeVertexNormals();
      if (i % 2) dg.scale(0.9, 0.6, 1.25); else dg.scale(1.25, 0.6, 0.9); dg.rotateX((rnd() - 0.5) * 0.36); dg.rotateZ((rnd() - 0.5) * 0.36);
      // r1: sunk to 0.05*size (the dark lower face ring sat at ground level); cool grey like the boulders (B/R ~1)
      if (i >= 4) continue; // pdm.108: 4-stone arc (~200 deg), not a repeated full ring
      const st = colored(tx(dg, c.x + Math.cos(a) * r, sz * 0.05, c.z + Math.sin(a) * r, 1, 1, 1, rnd() * 6), [0x6c6254, 0x6f6557, 0x72685a] /* pdm.108 r1: x.75 more (p90 178-201 still out-shone beasts); -18% (stones L170-180 out-shone beasts 108-111) */ /* r3: warmth carries separation */ /* r2: +6..10 L* over sunlit grass, chalky C 3-6: warm, a touch under the critic's 0xb8b0a4 (sugar-cube ceiling) */[i % 3] /* pdm.70: peak L 184 read as sugar cubes; between the r3 floor (+15 L over grass) and audit5 */, 0.12, rnd);
      const sn = st.attributes.normal, scol = st.attributes.color;
      // r1: moss on the top facets (> 0.9) of every other stone, mixed 60% toward moss so it is not a shrub
      if (i % 2 === 0) for (let v = 0; v < sn.count; v += 3) if (sn.getY(v) > 0.93) for (let k2 = 0; k2 < 3; k2++) { // r2: boulder moss 0x5f9a43 @0.75, crown only
        const q = v + k2; scol.setXYZ(q, 0.4 * scol.getX(q) + 0.6 * 0.150, 0.4 * scol.getY(q) + 0.6 * 0.204, 0.4 * scol.getZ(q) + 0.6 * 0.086);
      }
      campParts.push(st);
    }
    const sx = c.x + Math.cos(back) * 6.6, sz = c.z + Math.sin(back) * 6.6;
    campParts.push(colored(tx(new THREE.BoxGeometry(0.9, 0.3, 0.6), sx, 0.15, sz, 1, 1, 1, -back), 0x6e675c));
    campParts.push(colored(tx(new THREE.BoxGeometry(0.6, 1.8, 0.26), sx, 1.2, sz, 1, 1, 1, -back), 0xbdb6a4));
    campParts.push(colored(tx(new THREE.BoxGeometry(0.8, 0.3, 0.4), sx, 2.25, sz, 1, 1, 1, -back), 0x66784f /* pdm.67 r3: signpost cap S .52 in hero value range */));
    { // pdm.104: each camp tells whose lair it is (all camps were one dirt disc + 7 stones + stele)
      const at = (ang: number, r: number) => [c.x + Math.cos(back + ang) * r, c.z + Math.sin(back + ang) * r] as const;
      const lie = (g: THREE.BufferGeometry, ang: number, r: number, y: number, yaw: number, hex: number) => { const [px, pz] = at(ang, r); campParts.push(colored(tx(g.rotateZ(Math.PI / 2), px, y, pz, 1, 1, 1, yaw), hex, 0.1, rnd)); };
      const bone = (ang: number, r: number, yaw: number, len = 0.9, s = 1) => lie(new THREE.CylinderGeometry(0.07 * s, 0.07 * s, len * s, 5), ang, r, 0.08 * s, yaw, 0xa09682); // r1: +38 L out-shone the beasts
      if (c.kind === 'boar') { // trampled kill site: bones, a skull, a broken spear
        bone(2.2, 3.0, 0.4); bone(2.35, 3.3, 1.7, 0.7); bone(2.0, 3.5, 2.6, 0.6);
        { const [px, pz] = at(2.6, 3.1); campParts.push(colored(tx(new THREE.IcosahedronGeometry(0.28, 0).scale(1, 0.75, 1.4), px, 0.2, pz, 1, 1, 1, rnd() * 6), 0xb0a68e, 0.08, rnd)); }
        { const [px, pz] = at(-2.3, 3.2); const sp = new THREE.CylinderGeometry(0.05, 0.05, 2.2, 5).rotateZ(0.95); campParts.push(colored(tx(sp, px, 0.55, pz, 1, 1, 1, back + 0.7), 0x6b4a2e, 0.1, rnd));
          const tip = new THREE.ConeGeometry(0.11, 0.38, 4).rotateZ(-Math.PI / 2 + 0.95); campParts.push(colored(tx(tip, px + Math.cos(-(back + 0.7)) * 0.95, 1.2, pz + Math.sin(-(back + 0.7)) * 0.95, 1, 1, 1, 0), 0x8f9496, 0.06, rnd)); }
      } else if (c.kind === 'wolves') { // den: a fallen hollow log and gnawed bones
        lie(new THREE.CylinderGeometry(0.38, 0.42, 2.8, 7), -2.2, 3.1, 0.36, back + 0.4, 0x7a5a3a);
        { const [px, pz] = at(-2.2, 3.1); campParts.push(colored(tx(new THREE.CylinderGeometry(0.4, 0.4, 0.06, 7).rotateZ(Math.PI / 2), px, 0.36, pz, 1, 1, 1, back + 0.4), 0xc7a576, 0.08, rnd)); }
        bone(2.3, 3.0, 0.9, 0.9, 1.2); bone(2.5, 3.4, 2.2, 0.65, 1.2);
      } else { // moths: a toppled shrine lantern and violet glow-caps
        { const [px, pz] = at(-2.4, 3.2); campParts.push(colored(tx(new THREE.BoxGeometry(1.5, 0.12, 1.1).rotateZ(0.5), px, 0.5, pz, 1, 1, 1, back), 0x6e4a32, 0.1, rnd)); // r3: toppled two-tier eave (a pyramid read as a crystal/gem)
          campParts.push(colored(tx(new THREE.BoxGeometry(1.0, 0.1, 0.8).rotateZ(0.5), px + 0.15, 0.78, pz, 1, 1, 1, back), 0x5a3c28, 0.1, rnd));
          campParts.push(colored(tx(new THREE.BoxGeometry(0.1, 0.1, 1.15).rotateZ(0.5), px - 0.55, 0.2, pz, 1, 1, 1, back), 0xd0a040, 0.06, rnd));
          campParts.push(colored(tx(new THREE.BoxGeometry(0.5, 0.5, 0.5).rotateZ(1.3), px + 0.2, 0.28, pz - 0.6, 1, 1, 1, back), 0xbdb6a4, 0.1, rnd)); }
        for (let m = 0; m < 5; m++) { const [px, pz] = at(2.0 + m * 0.18, 2.9 + (m % 2) * 0.5), hh = 0.18 + (m % 3) * 0.08;
          campParts.push(colored(tx(new THREE.CylinderGeometry(0.05, 0.06, hh, 5), px, hh / 2, pz), 0xd8d0c0, 0.06, rnd));
          campParts.push(colored(tx(new THREE.SphereGeometry(0.16 + (m % 2) * 0.05, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2), px, hh, pz), 0xd6c0ff, 0.06, rnd)); } // r1: +6 L over dirt, did not glow
      }
    }
  }
  const campDeco = new THREE.Mesh(mergeGeometries(campParts)!, rockMat);
  campDeco.castShadow = true; campDeco.receiveShadow = true;
  group.add(campDeco);

  // toad pond: round pond with lily pads
  const pond = new THREE.Group();
  pond.position.set(TOAD_PIT.x, 0, TOAD_PIT.z);
  // pdm.41: radial alpha falloff (was a hard-edged disc: 70-step red jump at the bank). Rings at r 0..6.5,
  // per-vertex alpha 0.6 centre -> 0.85 at r 4.8 -> 0 at the rim.
  const pondGeo = new THREE.RingGeometry(0, 6.5, 40, 5).rotateX(-Math.PI / 2);
  { const pp = pondGeo.attributes.position, ca = new Float32Array(pp.count * 4);
    for (let i = 0; i < pp.count; i++) {
      const r = Math.hypot(pp.getX(i), pp.getZ(i));
      const a = r <= 4.6 ? 0.6 + 0.25 * (r / 4.6) : 0.85 * (1 - (r - 4.6) / 1.0); // pdm.111: fade ends at 5.6 m so the shoal stays sand
      ca.set([1, 1, 1, Math.max(0, a)], i * 4);
    }
    pondGeo.setAttribute('color', new THREE.BufferAttribute(ca, 4)); }
  const pondWater = new THREE.Mesh(pondGeo, new THREE.MeshStandardMaterial({ color: 0x2f6a7c, roughness: 0.62, metalness: 0, transparent: true, opacity: 1, vertexColors: true, depthWrite: false }) /* sun glint bloomed to a white disc on the title */);
  pondWater.position.y = 0.04;
  pond.add(pondWater);
  // pdm.69: every lily pad + lotus (pond and river shallows) merged into one vertex-coloured mesh (was 12 meshes, 12 materials)
  const padParts: THREE.BufferGeometry[] = [];
  const addPad = (x: number, z: number, y: number, lotus: boolean) => {
    const pg = new THREE.CircleGeometry(0.6 + rnd() * 0.4, 10, 0.3, Math.PI * 1.8).rotateX(-Math.PI / 2);
    pg.rotateY(rnd() * 6);
    padParts.push(colored(tx(pg, x, y, z), [0x5a7c48, 0x607f4f, 0x557344] /* r3: S near grass */ /* r2: L 83-90, too cool */[padParts.length % 3] /* r1: pads were 1.6x the water (stickers) */, 0.12, rnd));
    if (lotus) padParts.push(colored(tx(new THREE.IcosahedronGeometry(0.28, 0), x, y + 0.18, z), 0x9f6d7f /* r1/r2: lotus p90 L 165 > heroes */, 0.1, rnd));
  };
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, d = 3 + rnd() * 3;
    addPad(TOAD_PIT.x + Math.cos(a) * d, TOAD_PIT.z + Math.sin(a) * d, 0.07, i % 3 === 0);
  }
  // river shallows: 8 clusters of 2-4 pads near the banks, away from the bridge and the boss pit
  const riverPt = (along: number, perp: number) => {
    const off = Math.sin(along * 0.09) * 2.2, pp = off + perp;
    return [(along + pp) * Math.SQRT1_2, (along - pp) * Math.SQRT1_2] as const;
  };
  for (let c = 0, tries = 0; c < 8 && tries < 80; tries++) {
    const along = (rnd() - 0.5) * MAP_HALF * 2.4, side = rnd() < 0.5 ? -1 : 1;
    const [cx, cz] = riverPt(along, side * (RIVER_HALF_W - 0.9));
    if (Math.abs(along) < 9 || Math.hypot(cx - BOSS_PIT.x, cz - BOSS_PIT.z) < 10 || Math.abs(cx) > MAP_HALF - 4 || Math.abs(cz) > MAP_HALF - 4) continue;
    const n = 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < n; i++) addPad(cx + (rnd() - 0.5) * 1.6, cz + (rnd() - 0.5) * 1.6, 0.09, i === 0 && rnd() < 0.5);
    c++;
  }
  const pads = new THREE.Mesh(mergeGeometries(padParts)!, vcMat);
  group.add(pads);
  group.add(pond);

  // pdm.69: reed clumps along both river banks (instanced, wind) + flattened shore stones (one merged mesh)
  {
    const reedParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) { // r0: 3 thin blades read as dark sticks: 5 broader, lighter blades
      const g = new THREE.ConeGeometry(0.1, 1.15, 3); g.translate(0, 0.575, 0);
      g.rotateZ((rnd() - 0.5) * 0.6); g.rotateX((rnd() - 0.5) * 0.6);
      reedParts.push(colored(tx(g, (rnd() - 0.5) * 0.4, 0, (rnd() - 0.5) * 0.4), [0xaac573, 0xb3cb7d, 0x9ebc68] /* r3: x0.87, blended into sand */[i % 3] /* r2: rendered at ~0.5x */ /* r1: blades 0.7x grass read as bristle */));
    }
    reedParts.push(colored(tx(new THREE.CylinderGeometry(0.045, 0.045, 0.20, 5), 0.06, 1.1, 0), 0xc49a66)); // r2: L 46 heads read as black stubble // cattail head
    const reedCount = quality === 'high' ? 320 : 160;
    const reeds = new THREE.InstancedMesh(mergeGeometries(reedParts)!, tuftMat, reedCount);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3();
    const stoneParts: THREE.BufferGeometry[] = [];
    let ri = 0;
    for (let tries = 0; tries < 400 && ri < reedCount; tries++) {
      const along = (rnd() - 0.5) * MAP_HALF * 2.6, side = rnd() < 0.5 ? -1 : 1;
      if (Math.sin(along * 0.37 + side) < -0.2) continue; // ~40% of the bank stays open
      const [cx, cz] = riverPt(along, side * (RIVER_HALF_W + 0.1 + rnd() * 0.5));
      if (Math.abs(along) < 8 || Math.hypot(cx - BOSS_PIT.x, cz - BOSS_PIT.z) < 10 || roadDist(cx, cz) < 4.5 || Math.hypot(cx - TOAD_PIT.x, cz - TOAD_PIT.z) < 7 || Math.abs(cx) > MAP_HALF - 2 || Math.abs(cz) > MAP_HALF - 2) continue;
      const n = 5 + Math.floor(rnd() * 5);
      for (let i = 0; i < n && ri < reedCount; i++) {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6);
        sc.set(1, 0.8 + rnd() * 0.6, 1);
        pv.set(cx + (rnd() - 0.5) * 0.8, 0, cz + (rnd() - 0.5) * 0.8); // r2: one mass, not stubble
        m.compose(pv, q, sc); reeds.setMatrixAt(ri++, m);
      }
      if (stoneParts.length < 60 && rnd() < 0.8) for (let k = 0; k < 2; k++) {
        const sz = 0.35 + rnd() * 0.25, [sx, sz2] = riverPt(along + (rnd() - 0.5) * 3, side * (RIVER_HALF_W - 0.1 + rnd() * 0.6));
        stoneParts.push(colored(tx(new THREE.DodecahedronGeometry(sz, 0), sx, sz * 0.12, sz2, 1.2, 0.5, 0.95, rnd() * 6), [0x72726f, 0x6c6c6a, 0x787774] /* r3: neutral, grade adds the blue */ /* r2: grade pushed B/R to 1.8 (cobalt) */[k + (stoneParts.length % 2)] /* r1: L 144-160 read as white pebbles */, 0.12, rnd));
      }
    }
    reeds.count = ri;
    group.add(reeds);
    if (stoneParts.length) { const shore = new THREE.Mesh(mergeGeometries(stoneParts)!, rockMat); shore.receiveShadow = true; group.add(shore); }
  }

  const gates: { gate: THREE.Group; team: 0 | 1; pillarMat: THREE.MeshStandardMaterial }[] = [];
  const springs: { water: THREE.MeshLambertMaterial; col: THREE.Mesh; ripple: THREE.Mesh; rMax: number }[] = [];
  // bases: jade fountain platform + glowing array + gate arches
  const arrays: THREE.Mesh[] = [];
  for (const team of [0, 1] as const) {
    const f = FOUNTAIN[team];
    const col = team === 0 ? 0x8fb4c4 : 0xc49a9a; // pdm.139 r2: rim S .36 -> 30% toward grey
    const platG = colored(new THREE.CylinderGeometry(f.r, f.r + 0.6, 0.5, 8), 0x5d6f78); /* pdm.34: dais was 1.8x the heroes' luminance */
    { // pdm.159: warm stone on the sloped sides; slate there sat at the sun terminator under blue sky light and read navy (17,33,75)
      const pp = platG.attributes.position, cc = platG.attributes.color, side = new THREE.Color(0xa08a72 /* r1: 0x958a7a still B/R 1.87 indigo */), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), a0 = new THREE.Vector3();
      for (let t = 0; t < pp.count; t += 3) {
        a0.fromBufferAttribute(pp, t); e1.fromBufferAttribute(pp, t + 1).sub(a0); e2.fromBufferAttribute(pp, t + 2).sub(a0);
        if (Math.abs(e1.cross(e2).normalize().y) < 0.95) for (let k = 0; k < 3; k++) cc.setXYZ(t + k, side.r, side.g, side.b);
      }
    }
    const plat = new THREE.Mesh(platG, vcMat);
    plat.position.set(f.x, 0.25, f.z);
    plat.receiveShadow = true;
    group.add(plat);
    const arr = new THREE.Mesh(new THREE.RingGeometry(f.r - 0.9, f.r - 0.2, 8, 1) /* pdm.54: glow on the lip, not over the water */.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12 /* pdm.139: .35 made the rim the brightest mass in spawn (L161) */, blending: THREE.AdditiveBlending, depthWrite: false }));
    arr.position.set(f.x, 0.53, f.z);
    group.add(arr);
    arrays.push(arr);
    // pdm.54: real water below the rim (was a 10% additive disc over the grey dais: one flat colour, 32% of the pool)
    // pdm.61 r1: radial depth (dark edge 0x0f4a63 -> lit centre 0x2a8fb0) via vertex colours; one flat colour read as a plate
    const waterG = new THREE.CircleGeometry(f.r - 1.4, 24).rotateX(-Math.PI / 2);
    {
      const wp = waterG.attributes.position, wc = new Float32Array(wp.count * 3), edge = new THREE.Color(0x55767a) /* pdm.112: interior L73 vs plaza 105 */, mid = new THREE.Color(0x759693) /* pdm.112 r1: x.92, matched the plaza L */ /* pdm.87: S.85 flat disc -> calmer teal */, tmp = new THREE.Color();
      for (let i = 0; i < wp.count; i++) { tmp.copy(mid).lerp(edge, Math.min(1, Math.hypot(wp.getX(i), wp.getZ(i)) / (f.r - 1.4))); wc.set([tmp.r, tmp.g, tmp.b], i * 3); }
      waterG.setAttribute('color', new THREE.BufferAttribute(wc, 3));
    }
    const innerM = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, emissive: col, emissiveIntensity: 0 }); // pdm.87 r1: the team glow kept it saturated blue
    // pdm.87: moving caustic web + a pale foam lip so the pool reads as water, not a flat disc (0 draws)
    innerM.onBeforeCompile = (sh) => {
      sh.uniforms.uWindT = windUniforms.uWindT;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFw;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFw = position.xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec2 vFw; uniform float uWindT;
        float fwC(vec2 p){ vec2 q = p; float c = 0.; for (int i = 0; i < 3; i++) { q = vec2(q.x * .8 - q.y * .6, q.x * .6 + q.y * .8) * 1.7 + uWindT * .35; c += abs(sin(q.x) * sin(q.y)); } return c / 3.; }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        { float r = length(vFw); float c = fwC(vFw * .9);
          diffuseColor.rgb *= .8 + .25 * smoothstep(.62, .78, c); // pdm.112: dalmatian spots (p5/p95 42/149) // r3: dots -> veins // pdm.87 r2: soft blobs, L SD 20
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.62, .72, .70), smoothstep(${(f.r - 2.0).toFixed(2)}, ${(f.r - 1.45).toFixed(2)}, r) * .45); }`);
    };
    innerM.customProgramCacheKey = () => 'fountainWater' + f.r;
    const inner = new THREE.Mesh(waterG, innerM); // r1: Standard's grazing specular still read milky near the camera; the ripple is the surface cue // pdm.61: rough 0.12 sun specular + bloom = milky blow-out (L 202, S 31)
    inner.position.set(f.x, 0.52, f.z); // r2: 0.46 sat under the dais's solid top (y 0.5)
    group.add(inner);
    // pdm.54: the healing spring itself, a soft rotating light column (+1 draw per team)
    const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 1.5, 4.5, 8, 1, true), // r2: thin beam, not a block
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    // pdm.61: fade the column out when the camera is close (it filled the near screen as a white wash)
    (spring.material as THREE.MeshBasicMaterial).onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCamD; varying float vY;').replace('#include <project_vertex>', '#include <project_vertex>\nvCamD = length(mvPosition.xyz); vY = position.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCamD; varying float vY;').replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb *= smoothstep(14.0, 22.0, vCamD) * smoothstep(-2.25, -0.5, vY);');
    };
    (spring.material as THREE.MeshBasicMaterial).customProgramCacheKey = () => 'spring-fade';
    spring.position.set(f.x, 2.75, f.z);
    group.add(spring);
    // pdm.61 r1: a ripple ring spreading from the spring = moving surface glint (+1 draw per team)
    const ripple = new THREE.Mesh(new THREE.RingGeometry(0.84, 0.9, 32) /* r2: width scaled with the ring into a 1.8 m band */.rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    ripple.position.set(f.x, 0.54, f.z);
    group.add(ripple);
    springs.push({ water: inner.material as THREE.MeshLambertMaterial, col: spring, ripple, rMax: f.r - 1.6 });
    // torii-like sect gate toward the road (original design: twin jade pillars + curved lintel)
    const gate = new THREE.Group();
    const pillarMat = seeThrough(new THREE.MeshStandardMaterial({ color: team === 0 ? 0x2b6cb0 : 0xa82828, flatShading: true }), true); // pdm.89: pillars share the gate's bottom-band cut (a lone 5.5 m pole read as a log)
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 5.5, 8), pillarMat);
      p.position.set(0, 2.75, s * 3.2);
      p.castShadow = true;
      gate.add(p);
    }
    // critic #9: the near-black lintel read as a render bar from above; vermilion lacquer + light cap
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 8.6), seeThrough(new THREE.MeshStandardMaterial({ color: 0x9c3224, roughness: 0.5, flatShading: true })));
    lintel.position.y = 5.6;
    lintel.castShadow = true;
    gate.add(lintel);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 9.2), seeThrough(new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.4, roughness: 0.4, flatShading: true })));
    cap.position.y = 5.91;
    gate.add(cap);
    const lintel2 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 7.2), pillarMat);
    lintel2.position.y = 4.8;
    gate.add(lintel2);
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.9, 1.4), seeThrough(new THREE.MeshStandardMaterial({ color: 0xffd54f, emissive: 0x6b5200 })));
    plaque.position.y = 5.1;
    gate.add(plaque);
    const gx = team === 0 ? BASE[0].x + 12 : BASE[1].x - 12, gz = team === 0 ? BASE[0].z - 12 : BASE[1].z + 12;
    gate.position.set(gx + (team === 0 ? 4 : -4), 0, gz - (team === 0 ? -4 : 4));
    gate.rotation.y = Math.PI / 4;
    group.add(gate);
    gates.push({ gate, team, pillarMat });
  }

  // distant mountains (outside play area)
  // critic #7: fog turned these into a grey wall; no fog, blue-green aerial tint baked into the colour instead
  const mtnMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, fog: false, emissive: 0x6a6a86, emissiveIntensity: 0.14 }); // pdm.121: .45 flattened the faces (ratio 1.15, ghost cut-outs) // pdm.97: dusk violet-blue, not icy white
  const mtnParts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 40; i++) { // pdm.137 r2: 52 re-rolled the ring and opened wider gaps (37% at y175); 40 measured best: 26 -> 40 + wider bases: 46% sky gaps read as cut-out cones
    const a = (i / 40) * Math.PI * 2 + rnd() * 0.2;
    const d = 115 + rnd() * 50;
    const h = 18 + rnd() * 18; // pdm.97: 30-70 m spires ran off the title's top edge with no summits
    const g = new THREE.ConeGeometry(28 + rnd() * 16, h, 6 + Math.floor(rnd() * 3), 3);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) if (p.getY(k) < h / 2 - 0.1) { p.setX(k, p.getX(k) * (0.85 + rnd() * 0.3)); p.setZ(k, p.getZ(k) * (0.85 + rnd() * 0.3)); }
    const cg = colored(g, 0x2e3650 /* pdm.121 r2/r1: lit faces still L141-179 */, 0.12, rnd);
    // warm-lit snow caps only near the summit
    const cols = cg.attributes.color as THREE.BufferAttribute, ps = cg.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < ps.count; k++) if (ps.getY(k) > h * 0.3) cols.setXYZ(k, 0.66, 0.6, 0.56); // pdm.121 r2: warm-white tips lit the top third (L 168 over sky 153)
      else if (ps.getY(k) < -h * 0.3) cols.setXYZ(k, cols.getX(k) * 0.72, cols.getY(k) * 0.72, cols.getZ(k) * 0.78); // pdm.121 r1: bases L204 floated over the gold band
    cg.translate(Math.cos(a) * d, h / 2 - 4, Math.sin(a) * d);
    mtnParts.push(cg.index ? cg.toNonIndexed() : cg);
  }
  { const m = new THREE.Mesh(mergeGeometries(mtnParts)!, mtnMat); m.name = 'farMountains'; group.add(m); } // pdm.97: 26 draws -> 1

  // drifting cloud wisps (cheap sprites) at the map edges
  const cloudTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const clouds: THREE.Sprite[] = [];
  for (let i = 0; i < 18; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.22, depthWrite: false, fog: false, color: 0x9088b0 })); // pdm.150: white wisps fogged to beige laid a pale band over the dusk peaks (pale 37 -> 23%, violet 23 -> 35%)
    const a = rnd() * Math.PI * 2, d = 92 + rnd() * 26; // pdm.118 r3: at d 70 a 42 m wisp sat over the base corner (base frame p2 46 -> 59, milky)
    sp.position.set(Math.cos(a) * d, 10 + rnd() * 10, Math.sin(a) * d);
    sp.scale.set(30 + rnd() * 20, 12 + rnd() * 6, 1);
    clouds.push(sp);
    group.add(sp);
  }

  return {
    group,
    blossoms: treeSpots.filter((t) => t.kind === 'blossom').map((t) => ({ x: t.x, z: t.z, s: t.s })),
    upgradeProps() {
      const src = modelClone('lantern');
      if (!src || !proceduralPillars) return;
      const spots = OBSTACLES.filter((o) => o.kind === 'pillar');
      const role: Record<string, THREE.Material> = {
        AA_Stone: seeThrough(new THREE.MeshStandardMaterial({ color: 0xa39d92, roughness: 0.9, flatShading: true })),
        AA_StoneDark: seeThrough(new THREE.MeshStandardMaterial({ color: 0x5f5a53, roughness: 0.9, flatShading: true })),
        AA_Roof: seeThrough(new THREE.MeshStandardMaterial({ color: 0x6a4630 /* pdm.72 r1/r2: red was a false enemy cue, grey-brown rendered navy */, roughness: 0.85, flatShading: true })),
        AA_Gold: seeThrough(new THREE.MeshStandardMaterial({ color: 0xd9a93e, metalness: 0.45, roughness: 0.4, flatShading: true })),
        AA_Glow: lanternGlowMat ?? new THREE.MeshStandardMaterial({ color: 0xffd58a, emissive: 0xffc860, emissiveIntensity: 0.9 }),
      };
      // one InstancedMesh per material across every lantern: draws stay constant however many there are
      src.updateMatrixWorld(true);
      const byMat = new Map<string, THREE.BufferGeometry[]>();
      src.traverse((o) => {
        const me = o as THREE.Mesh;
        if (!me.isMesh) return;
        const name = (me.material as THREE.Material).name;
        const g = me.geometry.clone().applyMatrix4(me.matrixWorld);
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
        (byMat.get(name) ?? byMat.set(name, []).get(name)!).push(g.index ? g.toNonIndexed() : g);
      });
      const m4 = new THREE.Matrix4();
      for (const [name, geos] of byMat) {
        const mat = role[name];
        if (!mat) continue;
        const inst = new THREE.InstancedMesh(mergeGeometries(geos)!, mat, spots.length);
        spots.forEach((o, i) => inst.setMatrixAt(i, m4.makeTranslation(o.x, 0, o.z)));
        inst.castShadow = name !== 'AA_Glow';
        inst.name = `lantern:${name}`;
        group.add(inst);
      }
      proceduralPillars.visible = false;
      if (proceduralLamps) proceduralLamps.visible = false;

      // sect gates: Blender paifang replaces the box columns + beams (pdm.5)
      const gateSrc = modelClone('gate');
      if (gateSrc) {
        const gm: Record<string, THREE.Material> = {
          AA_Stone: role.AA_Stone,
          AA_Lacquer: seeThrough(new THREE.MeshStandardMaterial({ color: 0x9c3224, roughness: 0.45, flatShading: true }), true),
          AA_Roof: seeThrough(new THREE.MeshStandardMaterial({ color: 0x3f7d6b, roughness: 0.45, flatShading: true }), true), // jade glazed tile: dark slate read as a black bar from above
          AA_Plaque: seeThrough(new THREE.MeshStandardMaterial({ color: 0x1e2a3a, roughness: 0.5, flatShading: true }), true),
          AA_GateGold: seeThrough(new THREE.MeshStandardMaterial({ color: 0xd9a93e, metalness: 0.45, roughness: 0.4, flatShading: true }), true),
        };
        for (const { gate, pillarMat } of gates) {
          const g = gateSrc.clone(true);
          g.traverse((o) => {
            const me = o as THREE.Mesh;
            if (!me.isMesh) return;
            const n = (me.material as THREE.Material).name;
            me.material = n === 'AA_Team' ? pillarMat : n === 'AA_Gold' ? gm.AA_GateGold : gm[n] ?? me.material;
            me.castShadow = true;
          });
          for (const c of gate.children) c.visible = false;
          gate.add(g);
        }
      }

      // rock obstacles: 3 Blender variants, baked per material into 3 meshes for every rock (pdm.20)
      const rocksSrc = modelClone('rocks');
      if (rocksSrc && proceduralRocks) {
        rocksSrc.updateMatrixWorld(true);
        const variants = ['Rock_A', 'Rock_B', 'Rock_C'].map((n) => rocksSrc.getObjectByName(n)).filter((o): o is THREE.Object3D => !!o);
        const byMat = new Map<string, THREE.BufferGeometry[]>();
        const rr = mulberry32(911), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
        OBSTACLES.filter((o) => o.kind === 'rock').forEach((o, i) => {
          const v = variants[i % variants.length];
          if (!v) return;
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rr() * Math.PI * 2);
          const slab = i % 10 < 3; // pdm.109: 30% low slabs; per-rock palette (all were one cool-grey stamp, hue 158-180)
          m4.compose(ps.set(o.x, 0, o.z), q, sc.set(o.r / 2.2 * (slab ? 1.2 : 1), o.r / 2.2 * (slab ? 0.35 : 1), o.r / 2.2 * (slab ? 1.2 : 1)));
          const tint = [[0.95, 1, 1.06], [1.0, 0.92, 0.78] /* pdm.113 r1: L gap to dirt 7-16;: ochre merged with camp dirt */, [0.8, 1.0, 0.7]][(i * 7 + 3) % 3]; // r1: x1.2/.88 vanished under the blue fill
          v.traverse((c) => {
            const me = c as THREE.Mesh;
            if (!me.isMesh) return;
            const g = me.geometry.clone();
            for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
            const gi = (g.index ? g.toNonIndexed() : g).applyMatrix4(me.matrixWorld).applyMatrix4(m4);
            const tc = new Float32Array(gi.attributes.position.count * 3); for (let v = 0; v < tc.length; v += 3) { tc[v] = tint[0]; tc[v + 1] = tint[1]; tc[v + 2] = tint[2]; }
            gi.setAttribute('color', new THREE.BufferAttribute(tc, 3));
            const name = (me.material as THREE.Material).name;
            (byMat.get(name) ?? byMat.set(name, []).get(name)!).push(gi);
          });
        });
        const rm: Record<string, THREE.Material> = {
          AA_Stone: withSurface(seeThrough(new THREE.MeshStandardMaterial({ color: 0x84817a /* pdm.131: lavender bias */, vertexColors: true, roughness: 0.92, flatShading: true, emissive: 0x1e2122 }))), // cool grey; emissive lift keeps the shade side off black
          AA_StoneDark: withSurface(seeThrough(new THREE.MeshStandardMaterial({ color: 0x5f6058, vertexColors: true, roughness: 0.92, flatShading: true, emissive: 0x1e2122 }))),
          AA_Moss: withSurface(seeThrough(new THREE.MeshStandardMaterial({ color: 0x5f7046, vertexColors: true, roughness: 0.95, flatShading: true }))), // pdm.131: was grass hue 0x7a9440 (read as lawn)
        };
        for (const [name, geos] of byMat) {
          const mesh = new THREE.Mesh(mergeGeometries(geos)!, rm[name] ?? rm.AA_Stone);
          mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = `rocks:${name}`;
          group.add(mesh);
        }
        proceduralRocks.visible = false;
      }

      // lane bridge: paved deck, lotus posts, lacquer rails (pdm.18)
      const bridgeSrc = modelClone('bridge');
      if (bridgeSrc) {
        const bm: Record<string, THREE.Material> = {
          AA_Stone: role.AA_Stone, AA_StoneDark: role.AA_StoneDark, AA_Gold: role.AA_Gold,
          AA_Lacquer: new THREE.MeshStandardMaterial({ color: 0x9c3224, roughness: 0.45, flatShading: true }),
        };
        // pdm.82: the deck was flat AA_Stone (L167, SD 12.6), the brightest lane surface: darker weathered stone
        const deckM = new THREE.MeshStandardMaterial({ vertexColors: true, color: 0x796954 /* r3: wide deck 131 vs 118-122; r2: warm timber-stone, grey read as a placeholder */, roughness: 0.9, flatShading: true }); // rock surface noise read as gravel at deck scale
        bridgeSrc.traverse((o) => {
          const me = o as THREE.Mesh;
          if (!me.isMesh) return;
          me.material = me.name.startsWith('Bridge_Deck') ? deckM : bm[(me.material as THREE.Material).name] ?? me.material;
          if (me.name.startsWith('Bridge_Deck')) { // r2: +-7% per slab so the deck stops reading as one flat slab
            const pp = me.geometry.attributes.position, cc = new Float32Array(pp.count * 3);
            for (let v = 0; v < pp.count; v++) { const k = 0.85 + 0.30 * /* r3: +-7% did not show */ (Math.sin(Math.floor(pp.getX(v) / 2.2 + 5.5) * 12.9898) * 43758.5453 % 1 + 1) % 1; cc.set([k, k, k], v * 3); }
            me.geometry.setAttribute('color', new THREE.BufferAttribute(cc, 3));
          }
          me.castShadow = true; me.receiveShadow = true;
        });
        for (const c of bridge.children) c.visible = false;
        bridge.add(bridgeSrc);
      }
    },
    update(time: number, bossAwake = false) {
      riverMat.uniforms.uTime.value = time;
      windUniforms.uWindT.value = time;
      // pdm.55: awake = dimmer, faster rim pulse (stays under the boss rim light) and a visibly churning rune
      pitGlow.material.opacity = bossAwake ? 0.18 + Math.sin(time * 4.5) * 0.06 : 0.3 + Math.sin(time * 2.2) * 0.1; // pdm.32 critic r2: rim was brighter than the boss
      rune.rotation.y = bossAwake ? time * 0.45 : time * 0.08;
      (rune.material as THREE.MeshBasicMaterial).opacity = bossAwake ? 0.25 + Math.sin(time * 3) * 0.08 : 0.15 + Math.sin(time * 1.1) * 0.04; // post grade lifts it ~2x: measured mix ~0.3
      for (const sp of springs) { sp.water.emissiveIntensity = 0; (sp.col.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.03 * Math.sin(time * 2.5); { const ph = (time % 2.4) / 2.4; sp.ripple.scale.setScalar(1 + ph * (sp.rMax / 0.9 - 1)); (sp.ripple.material as THREE.MeshBasicMaterial).opacity = 0.22 * (1 - ph) * (1 - ph); } sp.col.rotation.y = time * 0.4; }
      for (const a of arrays) { a.rotation.y = time * 0.25; (a.material as THREE.MeshBasicMaterial).opacity = 0.12 + Math.sin(time * 3) * 0.03; } // pdm.34: dimmer array; pdm.139: .3 pulse kept the rim the brightest mass in spawn (L161)
      clouds.forEach((c, i) => { c.position.x += Math.sin(time * 0.05 + i) * 0.01; });
    },
  };
}
