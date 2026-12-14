// Style lab v3 (ascend-arena-50z). Not part of the game: five scenes x three style-native builds.
//   ?style=painted|pixel|toon  ?scene=frost|forge|jungle|lane|lineup  ?view=game|close  ?t=4 (freeze time)
// Scenes: art/out/style_v3/scene_<scene>_<style>.glb + .json (grass points, lights) from art/style_test/build_biomes.py.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

type Style = 'painted' | 'pixel' | 'toon';
type SceneName = 'frost' | 'forge' | 'jungle' | 'lane' | 'lineup';
const STYLES: Style[] = ['painted', 'pixel', 'toon'];
const q = new URLSearchParams(location.search);
const style = (STYLES.includes(q.get('style') as Style) ? q.get('style') : 'toon') as Style;
const sceneName = (q.get('scene') ?? 'frost') as SceneName;
const view = q.get('view') ?? 'game';
// ?sprites=1: characters are 2D pixel sprites (Agent Sprite Forge) as billboards; ?rdtex=1: RD Flow 64 textures
const SPRITES = q.get('sprites') === '1';
const RDTEX = q.get('rdtex') === '1';
const PIX = Number(q.get('pix') ?? (SPRITES ? (view === 'close' ? 3 : 2) : style === 'pixel' ? 3 : 1));
const TEXEL = 1 / 32;                        // sprite and texture texel size in metres (hero 78 px ~ 2.4 m)
const S = <T,>(o: Record<Style, T>): T => o[style];

interface SceneCfg {
  bg: number; fog: [number, number]; hemi: [number, number, number]; sun: [number, number, [number, number, number]];
  exposure: number; ground: [string, string, number, number]; tex: Record<string, [string, number]>; top?: string;
  grass?: [number, number]; mist?: number; particles?: 'snow' | 'embers' | 'motes'; close: [number, number, number, number];
  marsh: number;
}
const SCENES: Record<SceneName, SceneCfg> = {
  frost: {
    bg: 0x9fb0c8, fog: [30, 62], hemi: [0xe4ecff, 0x7a8294, 1.25], sun: [0xfff1e0, 1.9, [-30, 34, -18]], exposure: 0.88,
    ground: ['snow', 'dirt', 4.5, 3.0], tex: { stone: ['stone', 3.0], wood: ['bark', 1.4], planks: ['planks', 1.6], leaves: ['pine', 1.8], roof: ['slate', 1.6], Ice: ['ice', 2.5] },
    top: 'snow', mist: 0xe8f0ff, particles: 'snow', close: [-3.0, 0.9, 2.6, 10], marsh: 0x8090a8,
  },
  forge: {
    bg: 0x140d12, fog: [26, 52], hemi: [0x5c4c80, 0x3a1a10, 0.55], sun: [0xa898ff, 0.75, [-30, 34, -18]], exposure: 1.05,
    ground: ['basalt', 'dirt', 3.6, 3.0], tex: { stone: ['stone', 3.0], wood: ['bark', 1.4], planks: ['planks', 1.6], roof: ['slate', 1.6] },
    mist: 0x3a2028, particles: 'embers', close: [3.4, 1.0, 4.6, 10.5], marsh: 0x1a0f0c,
  },
  jungle: {
    bg: 0xe2a46c, fog: [32, 66], hemi: [0xffd9a8, 0x2e4a32, 1.0], sun: [0xffb46a, 2.5, [-40, 16, -6]], exposure: 0.98,
    ground: ['grass', 'flag', 4.0, 3.0], tex: { stone: ['sandstone', 3.0], wood: ['bark', 1.4], leaves: ['jungle', 1.8], roof: ['slate', 1.6] },
    grass: [0x2f5a2c, 0x9cc850], mist: 0xffd0a0, particles: 'motes', close: [1.6, 1.2, 3.0, 12.5], marsh: 0x30402a,
  },
  lane: {
    bg: 0x8ab8de, fog: [36, 80], hemi: [0xd4e6ff, 0x55603e, 1.2], sun: [0xfff3de, 2.6, [-24, 40, -14]], exposure: 0.95,
    ground: ['lanegrass', 'dirt', 4.0, 3.2], tex: { stone: ['stone', 3.0], wood: ['bark', 1.4], leaves: ['leaves', 2.2], roof: ['slate', 1.6] },
    grass: [0x3a6a30, 0xa8d060], close: [0.3, 0.9, 0.4, 10], marsh: 0x3a5030,
  },
  lineup: {
    bg: 0x1e2534, fog: [40, 90], hemi: [0xc8d4f0, 0x40403a, 1.15], sun: [0xfff0e0, 2.2, [-18, 22, 26]], exposure: 1.0,
    ground: ['flag', 'flag', 3.0, 3.0], tex: { stone: ['stone', 3.0] }, close: [0, 1.25, 0, 0], marsh: 0x1a2030,
  },
};
const C = SCENES[sceneName];

// ------------------------------------------------------------------ renderer, camera, lights
const renderer = new THREE.WebGLRenderer({ antialias: style !== 'pixel' });
renderer.setPixelRatio(style === 'pixel' ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(Math.round(innerWidth / PIX), Math.round(innerHeight / PIX), false);
if (style === 'pixel') renderer.domElement.classList.add('pixel');
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = S({ painted: 1.3, pixel: 1.05, toon: 0.95 }) * C.exposure;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(C.bg);
scene.fog = new THREE.Fog(C.bg, C.fog[0], C.fog[1]);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 200);
const OFF = new THREE.Vector3(0, 27, 17.5).normalize();
const target = new THREE.Vector3(0, 0, 0.3);
if (view === 'close' && sceneName === 'lineup') {                // front portrait of the line-up
  target.set(0, 1.35, 0);
  camera.position.set(0, 2.6, 11.5);
} else {
  // sprites: pick the distance where one texel is exactly one render pixel
  const dist = SPRITES ? (innerHeight / PIX) / (2 * Math.tan(THREE.MathUtils.degToRad(21)) / TEXEL) : view === 'close' ? C.close[3] : 28;
  if (view === 'close') target.set(C.close[0], C.close[1], C.close[2]);
  // close: lower ~35 deg pitch so the modelling reads (the game view keeps the MOBA camera)
  camera.position.copy(target).addScaledVector(view === 'close' ? new THREE.Vector3(0, 0.7, 1).normalize() : OFF, dist);
}
camera.lookAt(target);

const hemi = new THREE.HemisphereLight(C.hemi[0], C.hemi[1], C.hemi[2] * S({ painted: 1.8, pixel: 1.1, toon: 1.0 }));
scene.add(hemi);
const sun = new THREE.DirectionalLight(C.sun[0], C.sun[1] * S({ painted: 0.5, pixel: 1.0, toon: 1.0 }));
sun.position.set(...C.sun[2]);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 13, bottom: -13, near: 1, far: 120 });
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
sun.shadow.radius = style === 'painted' ? 4 : 1;
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffe2c4, S({ painted: 0.3, pixel: 0.25, toon: 0.3 }));
fill.position.set(0, 20, 30);
scene.add(fill);

const marsh = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshLambertMaterial({ color: C.marsh }));
marsh.rotation.x = -Math.PI / 2;
marsh.position.y = -1.0;
scene.add(marsh);

// ------------------------------------------------------------------ textures
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, srgb = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
async function tileable(url: string): Promise<THREE.CanvasTexture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const s = 1024;
  const a = document.createElement('canvas'); a.width = a.height = s;
  const ga = a.getContext('2d')!;
  ga.drawImage(img, 0, 0, s, s);
  const A = ga.getImageData(0, 0, s, s);
  const out = ga.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const xs = (x + s / 2) % s, ys = (y + s / 2) % s;
    const ex = Math.min(x, s - 1 - x) / (s / 2), ey = Math.min(y, s - 1 - y) / (s / 2);
    const w = Math.min(1, Math.min(ex, ey) * 3.0);
    const ww = w * w * (3 - 2 * w);
    const i = (y * s + x) * 4, j = (ys * s + xs) * 4;
    for (let k = 0; k < 3; k++) out.data[i + k] = A.data[i + k] * ww + A.data[j + k] * (1 - ww);
    out.data[i + 3] = 255;
  }
  ga.putImageData(out, 0, 0);
  const t = new THREE.CanvasTexture(a);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const brushTex = () => canvasTex(512, (g, s) => {
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI, l = 14 + rnd() * 46, w = 4 + rnd() * 10;
    const v = Math.round(120 + rnd() * 135);
    g.save(); g.translate(x, y); g.rotate(a);
    g.globalAlpha = 0.12 + rnd() * 0.1;
    g.fillStyle = `rgb(${v},${v},${v})`;
    for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) { g.beginPath(); g.ellipse(dx, dy, l, w, 0, 0, Math.PI * 2); g.fill(); }
    g.restore();
  }
});
function ramp(levels: number[], smooth = false): THREE.DataTexture {
  const d = new Uint8Array(levels.flatMap((v) => [v, v, v, 255]));
  const t = new THREE.DataTexture(d, levels.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = smooth ? THREE.LinearFilter : THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ shader injection helpers
const U_TIME = { value: 0 };
interface Inj { frag?: string; outFrag?: string; uniforms?: Record<string, THREE.IUniform>; vert?: string; defs?: string; vdefs?: string }
function inject(m: THREE.Material, opts: Inj): THREE.Material {
  const uniforms = opts.uniforms ?? {};
  const key = JSON.stringify(opts, (k, v) => (v?.isTexture || v?.isColor ? undefined : v));
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uTime: U_TIME });
    s.vertexShader = 'uniform float uTime;\nvarying vec3 vWPos;\nvarying vec3 vWN;\n' + (opts.vdefs ?? '') + '\n' + s.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (opts.vert ?? ''))
      .replace('#include <project_vertex>',
        '#include <project_vertex>\nvec4 wp4 = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nwp4 = instanceMatrix * wp4;\n#endif\nvWPos = (modelMatrix * wp4).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
    const decl = Object.keys(uniforms).map((k) => {
      const v = uniforms[k].value;
      return `uniform ${v?.isTexture ? 'sampler2D' : v?.isColor ? 'vec3' : 'float'} ${k};`;
    }).join('\n');
    s.fragmentShader = `uniform float uTime;\nvarying vec3 vWPos;\nvarying vec3 vWN;\n${decl}\n${opts.defs ?? ''}\n` + s.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (opts.frag ?? ''))
      .replace('#include <opaque_fragment>', (opts.outFrag ?? '') + '\n#include <opaque_fragment>');
  };
  return m;
}
const TRI = `
vec3 bw = pow(abs(normalize(vWN)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
#define TRI(tex, k) (texture2D(tex, vWPos.zy * k).rgb * bw.x + texture2D(tex, vWPos.xz * k).rgb * bw.y + texture2D(tex, vWPos.xy * k).rgb * bw.z)
`;
const RIM = `
float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
outgoingLight += rimCol * smoothstep(0.35, 0.6, rimF) * 0.55;
`;
const MASK_V = { vdefs: 'attribute vec2 aMask; varying float vMask;', vert: 'vMask = aMask.x;' };

// ------------------------------------------------------------------ materials per style and group
const tex: Record<string, THREE.Texture> = {};
async function loadTextures() {
  if (style !== 'painted') return;
  const names = new Set<string>([C.ground[0], C.ground[1], ...Object.values(C.tex).map((v) => v[0])]);
  if (C.top) names.add(C.top);
  const list = [...names];
  const ts = await Promise.all(list.map((n) => tileable(`/art/out/style_v2/tex/${n}.png`)));
  list.forEach((n, i) => (tex[n] = ts[i]));
  tex.brush = brushTex();
}

function topSnow(): string {
  return C.top ? `
    float snowN = texture2D(topMap, vWPos.xz / 3.0).b;
    float snowK = smoothstep(0.55, 0.85, normalize(vWN).y + (snowN - 0.5) * 0.6);
    diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(topMap, vWPos.xz / 3.0).rgb * 1.15, snowK * snowAmt);` : '';
}

function paintedMat(group: string): THREE.Material {
  if (group === 'ground') {
    const [a, b, ka, kb] = C.ground;
    return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      ...MASK_V,
      uniforms: { mapA: { value: tex[a] }, mapB: { value: tex[b] } },
      defs: 'varying float vMask;',
      frag: `
        vec3 ca = texture2D(mapA, vWPos.xz / ${ka.toFixed(2)}).rgb;
        vec3 cb = texture2D(mapB, vWPos.xz / ${kb.toFixed(2)}).rgb;
        float wob = (texture2D(mapA, vWPos.xz / 1.3).g - 0.4) * 0.5;
        float m = smoothstep(0.35, 0.65, vMask + wob);
        vec3 c = mix(ca, cb, m);
        c *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.25, abs(vMask + wob - 0.5)));          // trodden seam
        diffuseColor.rgb *= c * 1.3;`,
    });
  }
  const t = C.tex[group];
  if (t) {
    const uniforms: Record<string, THREE.IUniform> = { map0: { value: tex[t[0]] } };
    if (C.top) uniforms.topMap = { value: tex[C.top] };
    return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      uniforms,
      frag: TRI + `float snowAmt = ${group === 'leaves' ? '0.45' : '1.0'};
        diffuseColor.rgb *= TRI(map0, ${(1 / t[1]).toFixed(4)}) * ${group === 'stone' ? '1.9' : '1.5'};
        float top = clamp(normalize(vWN).y * 0.5 + 0.5, 0.0, 1.0);
        diffuseColor.rgb *= mix(vec3(0.78, 0.82, 1.0), vec3(1.12, 1.06, 0.96), top);` + (group !== 'Ice' ? topSnow() : ''),
      outFrag: group === 'Ice' ? 'outgoingLight += vec3(0.25, 0.55, 0.85) * (0.25 + 0.6 * pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.0));' : '',
    });
  }
  return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), {
    uniforms: { brushMap: { value: tex.brush } },
    frag: TRI + `float br = TRI(brushMap, ${group === 'Hero' ? '0.9' : '0.35'}).r;
      diffuseColor.rgb *= clamp(0.95 + (br - 0.78) * 1.6, 0.7, 1.25);
      float top = clamp(normalize(vWN).y * 0.5 + 0.5, 0.0, 1.0);
      diffuseColor.rgb *= mix(vec3(0.72, 0.78, 1.0), vec3(1.2, 1.1, 0.98), top);`,
  });
}

const toonRamp = ramp([95, 95, 95, 95, 100, 150, 225, 255, 255, 255, 255, 255, 255, 255, 255, 255], true);
const pixelRamp = ramp([75, 150, 220, 255]);
const ICE_GLOW = 'outgoingLight += vec3(0.3, 0.6, 0.9) * (0.2 + 0.5 * smoothstep(0.3, 0.7, pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.0)));';
const rdTex: Record<string, THREE.Texture> = {};
async function loadRd() {
  const L = new THREE.TextureLoader();
  for (const [k, f] of Object.entries({ wall: 'tile_wall_0', grass: 'tile_grass_1', cobble: 'tile_cobble_1' })) {
    const t = await L.loadAsync(`/art/out/pixel_v4/rdflow/${f}.png`);
    t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    rdTex[k] = t;
  }
}
const BAYER = `float bayer4(vec2 p){ int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0)); int i = x + y * 4;
  int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5); return (float(b[i]) + 0.5) / 16.0; }`;
function rdMat(group: string): THREE.Material | null {
  const k = (2 * TEXEL * 32).toFixed(3);    // one 64-px tile = 2 m: texel density matches the sprites
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: pixelRamp });
  const shade = 'float vl = dot(diffuseColor.rgb, vec3(0.333)); float ao = clamp(vl / 0.55, 0.55, 1.15);';
  if (group === 'stone') return inject(m, { uniforms: { wallMap: { value: rdTex.wall } }, frag: TRI.replace(/texture2D/g, 'texture2D') + `${shade}
      diffuseColor.rgb = TRI(wallMap, ${(1 / Number(k)).toFixed(3)}) * ao * 1.05;` });
  if (group === 'ground') return inject(m, {
    ...MASK_V, uniforms: { grassMap: { value: rdTex.grass }, cobbleMap: { value: rdTex.cobble } },
    defs: 'varying float vMask;\n' + BAYER,
    frag: `${shade}
      vec3 ga = texture2D(grassMap, vWPos.xz / ${k}).rgb, cb = texture2D(cobbleMap, vWPos.xz / ${k}).rgb;
      float m = step(bayer4(gl_FragCoord.xy), smoothstep(0.3, 0.7, vMask));
      diffuseColor.rgb = mix(ga, cb, m) * ao;` });
  return null;
}
function surface(group: string): THREE.Material {
  if (style === 'painted') return paintedMat(group);
  if (style === 'pixel' && RDTEX) { const r = rdMat(group); if (r) return r; }
  if (style === 'pixel') {
    const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: pixelRamp });
    return group === 'Ice' ? inject(m, { outFrag: ICE_GLOW }) : m;
  }
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp });
  return inject(m, {
    uniforms: { rimCol: { value: new THREE.Color(group === 'Hero' ? 0xbfd4ff : 0x8fa8e0) } },
    outFrag: RIM + (group === 'Ice' ? ICE_GLOW : ''),
  });
}

const NOISE = `
float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h1(i), h1(i+vec2(1,0)), f.x), mix(h1(i+vec2(0,1)), h1(i+vec2(1,1)), f.x), f.y); }`;
const VERT_UV = 'attribute vec2 aMask; varying vec3 vW; varying float vE; void main(){ vE = aMask.x; vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
function waterMat(): THREE.Material {
  const deep = S({ painted: 0x163c40, pixel: 0x1d3c4c, toon: 0x1f6a78 }), shallow = S({ painted: 0x3f8a80, pixel: 0x3a7a7c, toon: 0x5fc8c0 });
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U_TIME, deep: { value: new THREE.Color(deep) }, shallow: { value: new THREE.Color(shallow) } },
    vertexShader: VERT_UV,
    fragmentShader: NOISE + `
      uniform float uTime; uniform vec3 deep, shallow; varying vec3 vW; varying float vE;
      void main(){
        vec3 c = mix(shallow, deep, smoothstep(0.1, 0.8, vE));
        vec2 flow = vec2(vW.x * 0.6 + uTime * 0.2, vW.z * 0.6 + uTime * 0.07);
        float ripple = n2(flow * 2.0) * 0.6 + n2(flow * 4.7 + 3.0) * 0.4;
        float foam = step(0.8, ripple + (1.0 - smoothstep(0.0, 0.25, vE)) * 0.6);
        c = mix(c, vec3(0.8, 0.92, 0.95), foam * 0.45);
        c += vec3(1.0, 0.9, 0.7) * step(0.94, n2(flow * 9.0)) * 0.3;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
function lavaMat(): THREE.Material {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U_TIME, steps: { value: style === 'pixel' ? 5 : style === 'toon' ? 3 : 0 } },
    vertexShader: VERT_UV,
    fragmentShader: NOISE + `
      uniform float uTime, steps; varying vec3 vW; varying float vE;
      void main(){
        vec2 p = vec2(vW.x * 0.45 - uTime * 0.25, vW.z * 0.7);
        float f = n2(p * 1.5) * 0.55 + n2(p * 3.7 + 7.0) * 0.3 + n2(p * 8.0 - uTime * 0.2) * 0.15;
        float heat = clamp(f * 0.9 + vE * 0.55 - 0.15, 0.0, 1.0);
        float crust = smoothstep(0.45, 0.3, heat);
        if (steps > 0.0) heat = floor(heat * steps + 0.5) / steps;
        vec3 c = mix(vec3(0.75, 0.16, 0.03), vec3(1.15, 0.62, 0.16), heat);
        c = mix(c, vec3(0.07, 0.035, 0.045), crust * (steps > 0.0 ? step(0.5, crust) : 1.0));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ------------------------------------------------------------------ instanced grass from build JSON
function grass(pts: number[]): THREE.InstancedMesh {
  const N = pts.length / 3;
  const segs = 3;
  const g = new THREE.BufferGeometry();
  const pos: number[] = [], col: number[] = [], nrm: number[] = [];
  const base = new THREE.Color(C.grass![0]), tip = new THREE.Color(C.grass![1]);
  const W = S({ painted: 0.09, pixel: 0.07, toon: 0.06 });
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, w = W * (1 - t * 0.92);
    for (const s of [-1, 1]) {
      pos.push(s * w, t, 0);
      const c = base.clone().lerp(tip, t ** 1.2);
      col.push(c.r, c.g, c.b);
      nrm.push(0, 1, 0);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2, a, a + 3, a + 1, a, a + 2, a + 3); }
  g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  const mat = inject(
    style === 'pixel' ? new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: pixelRamp }) : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { vert: `float bend = transformed.y * transformed.y; transformed.x += bend * (0.12 * sin(uTime * 1.7 + instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.4)); transformed.z += bend * 0.06 * sin(uTime * 1.3 + instanceMatrix[3].x);` });
  const im = new THREE.InstancedMesh(g, mat, N);
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), cc = new THREE.Color();
  for (let n = 0; n < N; n++) {
    const x = pts[n * 3], y = pts[n * 3 + 1], z = pts[n * 3 + 2];
    const patch = 0.5 + 0.5 * Math.sin(x * 0.55 + 1.3) * Math.cos(y * 0.6 - 0.7) + 0.3 * Math.sin(x * 1.7 + y * 1.1);
    const h = S({ painted: 0.38, pixel: 0.32, toon: 0.32 }) * (0.6 + rnd() * 0.8) * (0.7 + 0.5 * Math.min(1, patch));
    p.set(x, z - 0.02, -y);
    qn.setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.5, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.5));
    sc.set(1, h, 1);
    im.setMatrixAt(n, m4.compose(p, qn, sc));
    im.setColorAt(n, cc.setScalar(0.8 + rnd() * 0.4));
  }
  im.receiveShadow = true;
  return im;
}
function flowers(pts: number[]): THREE.InstancedMesh {
  const N = Math.min(500, Math.floor(pts.length / 3 / 12));
  const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.06, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), N);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  const pal = sceneName === 'jungle' ? [0xff7ab0, 0xffd060, 0xff9a50, 0xc890ff] : [0xfff0a0, 0xffffff, 0x9fd0ff, 0xf0a6c8];
  for (let n = 0; n < N; n++) {
    const i = Math.floor(rnd() * (pts.length / 3));
    im.setMatrixAt(n, m4.makeTranslation(pts[i * 3], pts[i * 3 + 2] + 0.22 + rnd() * 0.12, -pts[i * 3 + 1]));
    im.setColorAt(n, c.setHex(pal[n % pal.length]).multiplyScalar(0.85));
  }
  return im;
}

// ------------------------------------------------------------------ particles: snowfall, embers, pollen motes (one Points draw)
function particles(kind: 'snow' | 'embers' | 'motes'): THREE.Points {
  const N = kind === 'snow' ? 1800 : kind === 'embers' ? 500 : 300;
  const pos = new Float32Array(N * 3), sd = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = -14 + rnd() * 28; pos[i * 3 + 1] = rnd() * 8; pos[i * 3 + 2] = -10 + rnd() * 20; sd[i] = rnd(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
  const col = kind === 'snow' ? 0xffffff : kind === 'embers' ? 0xff8a30 : 0xfff0a0;
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: U_TIME, col: { value: new THREE.Color(col).multiplyScalar(kind === 'snow' ? 1 : 2.2) }, px: { value: style === 'pixel' ? 1 : 0 } },
    transparent: true, depthWrite: false, blending: kind === 'snow' ? THREE.NormalBlending : THREE.AdditiveBlending,
    vertexShader: `
      attribute float seed; uniform float uTime, px; varying float vA;
      void main(){
        vec3 p = position;
        float t = uTime * ${kind === 'snow' ? '0.6' : kind === 'embers' ? '0.5' : '0.15'} + seed * 10.0;
        ${kind === 'snow'
    ? 'p.y = 8.0 - mod(p.y + t * 1.5, 8.0); p.x += sin(t * 1.3 + seed * 6.0) * 0.4;'
    : kind === 'embers' ? 'p.y = mod(p.y * 0.6 + t * 1.2, 6.0); p.x += sin(t * 2.0 + seed * 9.0) * 0.3; p.z += cos(t * 1.7) * 0.2;'
      : 'p.y = 0.4 + mod(p.y * 0.3 + sin(t + seed * 6.0) * 0.6, 3.0); p.x += sin(t * 0.7 + seed * 5.0) * 1.0;'}
        vA = ${kind === 'embers' ? '1.0 - p.y / 6.0' : '1.0'};
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = ${kind === 'snow' ? '0.09' : '0.07'} * (0.6 + seed) * 900.0 / -mv.z;
        gl_PointSize = px > 0.5 ? clamp(floor(s / 3.0 + 0.5), 1.0, 2.0) : min(s, 9.0);
      }`,
    fragmentShader: `
      uniform vec3 col; uniform float px; varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = px > 0.5 ? 1.0 : smoothstep(0.5, 0.15, d);
        gl_FragColor = vec4(col, a * vA * ${kind === 'snow' ? '0.85' : '1.0'});
      }`,
  });
  return new THREE.Points(g, m);
}

// ------------------------------------------------------------------ mist cards
const FOG_N = 14;
const fogCards = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    map: canvasTex(128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    }, true),
    color: C.mist ?? 0xffffff, transparent: true, opacity: sceneName === 'forge' ? 0.18 : 0.08, depthWrite: false,
  }),
  FOG_N,
);
fogCards.visible = style !== 'pixel' && C.mist !== undefined;
const fogSeed = Array.from({ length: FOG_N }, (_, i) => ({
  x: -13 + ((i * 7.3) % 26), z: -8 + ((i * 5.1) % 16), s: 6 + (i % 4) * 2, y: 0.3 + (i % 3) * 0.25, v: 0.25 + (i % 5) * 0.06,
}));
scene.add(fogCards);

// ------------------------------------------------------------------ post: outlines (pixel, toon), palette (pixel)
const W = () => renderer.domElement.width, H = () => renderer.domElement.height;
const nd = new THREE.WebGLRenderTarget(W(), H(), { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W(), H()) });
const normalMat = new THREE.MeshNormalMaterial();
const noOutline: THREE.Object3D[] = [];
// Occluder fade (HD-2D): scenery more than 1.2 m in front of a unit dithers away inside an ellipse around it, so
// palms and walls never hide a character. One shared uniform set: xy = unit centre in 0..1 screen space,
// z = ellipse half-height (0..1 of screen height), w = the unit's view depth. ?cut=0 turns it off.
const CUT_N = 12;
const CUT = {
  uCut: { value: Array.from({ length: CUT_N }, () => new THREE.Vector4()) },
  uCutRes: { value: new THREE.Vector2(1, 1) },
  uCutNF: { value: new THREE.Vector2(camera.near, camera.far) },
};
const CUT_ON = q.get('cut') !== '0';
const CUT_GLSL = `
uniform vec4 uCut[${CUT_N}]; uniform vec2 uCutRes, uCutNF;
float cutBayer(vec2 p) {
  vec2 a = mod(floor(p), 2.0), b = mod(floor(p / 2.0), 2.0);
  return (4.0 * mod(2.0 * a.x + 3.0 * a.y, 4.0) + mod(2.0 * b.x + 3.0 * b.y, 4.0) + 0.5) / 16.0;
}
void cutOccluder() {
  float vz = uCutNF.x * uCutNF.y / (uCutNF.y - gl_FragCoord.z * (uCutNF.y - uCutNF.x));
  vec2 sp = gl_FragCoord.xy / uCutRes, asp = vec2(uCutRes.x / uCutRes.y, 1.0);
  float fade = 0.0;
  for (int i = 0; i < ${CUT_N}; i++) {
    vec4 c = uCut[i];
    if (c.z <= 0.0 || vz > c.w - 1.2) continue;
    vec2 d = (sp - c.xy) * asp / vec2(c.z * 0.7, c.z);
    fade = max(fade, 0.8 * (1.0 - smoothstep(0.55, 1.0, dot(d, d))));
  }
  if (fade > cutBayer(gl_FragCoord.xy)) discard;
}
`;
function cutPatch(m: THREE.Material) {
  if (!CUT_ON || (m as any).__cut) return;
  (m as any).__cut = true;
  const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey();
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r);
    Object.assign(sh.uniforms, CUT);
    sh.fragmentShader = CUT_GLSL + sh.fragmentShader.replace(/void main\(\)\s*\{/, 'void main() {\n  cutOccluder();');
  };
  m.customProgramCacheKey = () => prevKey + '|cut';
}
cutPatch(normalMat);
function prepass() {
  const vis = noOutline.map((o) => o.visible);
  noOutline.forEach((o) => (o.visible = false));
  scene.overrideMaterial = normalMat;
  renderer.setRenderTarget(nd);
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  renderer.setRenderTarget(null);
  noOutline.forEach((o, i) => (o.visible = vis[i]));
}
const EDGE_COMMON = `
#include <packing>
uniform sampler2D tDiffuse, tDepth, tNormal;
uniform vec2 res;
uniform float cNear, cFar;
varying vec2 vUv;
float ld(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cNear, cFar); }
vec3 nn(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
float depthEdge(vec2 uv, float px) {
  vec2 o = px / res; float d = ld(uv);
  return (abs(ld(uv - vec2(o.x, 0.0)) - d) + abs(ld(uv + vec2(o.x, 0.0)) - d) + abs(ld(uv + vec2(0.0, o.y)) - d) + abs(ld(uv - vec2(0.0, o.y)) - d)) / max(d, 1.0);
}
float normalEdge(vec2 uv, float px) {
  vec2 o = px / res; vec3 n = nn(uv);
  return (1.0 - dot(n, nn(uv - vec2(o.x, 0.0)))) + (1.0 - dot(n, nn(uv + vec2(o.x, 0.0)))) + (1.0 - dot(n, nn(uv + vec2(0.0, o.y)))) + (1.0 - dot(n, nn(uv - vec2(0.0, o.y))));
}
float isBg(vec2 uv) { return step(0.99999, texture2D(tDepth, uv).x); }
`;
const EDGE_FRAG: Partial<Record<Style, string>> = {
  pixel: `
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    vec2 o = 1.0 / res; float d = ld(vUv);
    float outl = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 off = i == 0 ? vec2(o.x, 0.0) : i == 1 ? vec2(-o.x, 0.0) : i == 2 ? vec2(0.0, o.y) : vec2(0.0, -o.y);
      outl = max(outl, clamp(((ld(vUv + off) - d) / d - 0.008) * 80.0, 0.0, 1.0));
    }
    float hi = (1.0 - outl) * step(0.45, normalEdge(vUv, 1.0)) * step(depthEdge(vUv, 1.0), 0.02);
    c = mix(c * (1.0 + 0.45 * hi), c * 0.25, outl);
    gl_FragColor = vec4(mix(c, texture2D(tDiffuse, vUv).rgb, isBg(vUv)), 1.0);
  }`,
  toon: `
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float ink = max(smoothstep(0.03, 0.06, depthEdge(vUv, 1.2)), smoothstep(0.9, 1.3, normalEdge(vUv, 1.2)));
    c = mix(c, c * 0.28 + vec3(0.01, 0.012, 0.035), ink * 0.9 * (1.0 - isBg(vUv)));
    gl_FragColor = vec4(c, 1.0);
  }`,
};
const PALETTE_FRAG = `
uniform sampler2D tDiffuse; uniform vec2 res; varying vec2 vUv;
float bayer(vec2 p) { int x = int(mod(p.x, 4.0)), y = int(mod(p.y, 4.0)); int i = x + y * 4;
  int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5); return float(b[i]) / 16.0 - 0.5; }
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float L = 14.0;
  c = floor(c * L + 0.5 + bayer(vUv * res) * 0.18) / L;
  gl_FragColor = vec4(c, 1.0);
}`;

const composer = new EffectComposer(renderer);
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(Math.round(innerWidth / PIX), Math.round(innerHeight / PIX));
composer.addPass(new RenderPass(scene, camera));
const needPrepass = !!EDGE_FRAG[style];
if (EDGE_FRAG[style]) {
  const p = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: null }, tNormal: { value: null },
      res: { value: new THREE.Vector2(W(), H()) }, cNear: { value: camera.near }, cFar: { value: camera.far },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: EDGE_COMMON + EDGE_FRAG[style],
  });
  p.uniforms.tDepth.value = nd.depthTexture;
  p.uniforms.tNormal.value = nd.texture;
  composer.addPass(p);
}
const BLOOM_T: Record<SceneName, number> = { frost: 1.6, forge: 1.0, jungle: 1.2, lane: 1.4, lineup: 1.2 };
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), S({ painted: 0.45, pixel: 0.3, toon: 0.4 }), 0.45, BLOOM_T[sceneName]));
composer.addPass(new OutputPass());
// HD-2D grade (ASF generate2dmap hd2d-presentation §4-5): tilt-shift blur above/below the action band,
// saturation, split tone, vignette. ?grade=0 turns it off, ?dof=0 keeps the grade but drops the blur.
const GRADE = style === 'pixel' && q.get('grade') !== '0';
const GR: Record<SceneName, { sat: number; sh: number[]; hi: number[]; vig: number }> = {
  lane: { sat: 1.08, sh: [0.004, 0.012, 0.03], hi: [0.03, 0.022, 0.008], vig: 0.26 },
  jungle: { sat: 1.1, sh: [0.0, 0.016, 0.024], hi: [0.034, 0.02, 0.004], vig: 0.32 },
  frost: { sat: 1.04, sh: [0.012, 0.014, 0.034], hi: [0.02, 0.022, 0.026], vig: 0.28 },
  forge: { sat: 1.06, sh: [0.02, 0.006, 0.01], hi: [0.036, 0.018, 0.0], vig: 0.3 },
  lineup: { sat: 1.06, sh: [0.004, 0.01, 0.026], hi: [0.026, 0.02, 0.01], vig: 0.22 },
};
if (GRADE) {
  const g = GR[sceneName], band = view === 'close' ? [0.1, 0.8] : [0.06, 0.86];
  composer.addPass(new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, res: { value: new THREE.Vector2(W(), H()) }, band: { value: new THREE.Vector2(...band) },
      dof: { value: q.get('dof') === '0' ? 0 : 1 }, sat: { value: g.sat }, shT: { value: new THREE.Vector3(...g.sh) },
      hiT: { value: new THREE.Vector3(...g.hi) }, vig: { value: g.vig },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
uniform sampler2D tDiffuse; uniform vec2 res, band; uniform float dof, sat, vig; uniform vec3 shT, hiT; varying vec2 vUv;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float far = smoothstep(0.0, 0.2, vUv.y - band.y), near = smoothstep(0.0, 0.12, band.x - vUv.y);
  float b = clamp(far * 0.85 + near * 0.6, 0.0, 1.0) * dof;
  if (b > 0.01) {                                   // 12-tap disc, radius up to 2.2 low-res pixels
    vec3 acc = c; float r = 2.2 * b;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.39996, d = sqrt((float(i) + 0.5) / 12.0);
      acc += texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * d * r / res).rgb;
    }
    c = mix(c, acc / 13.0, min(1.0, b * 1.4));
  }
  float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(L), c, sat);
  c += shT * (1.0 - smoothstep(0.0, 0.35, L)) * (0.4 + 0.6 * smoothstep(0.0, 0.12, L)) + hiT * smoothstep(0.5, 1.0, L);
  c *= 1.0 - smoothstep(0.34, 0.98, length((vUv - 0.5) * vec2(1.0, 0.82))) * vig;
  gl_FragColor = vec4(c, 1.0);
}`,
  }));
}
if (style === 'pixel') {
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null }, res: { value: new THREE.Vector2(W(), H()) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: PALETTE_FRAG,
  }));
}

// ------------------------------------------------------------------ load
const info = document.getElementById('info')!;
await loadTextures();
if (RDTEX) await loadRd();
const base = `/art/out/style_v3/scene_${sceneName}_${style}` + (SPRITES ? '_nochars' : '');
const [gltf, meta] = await Promise.all([
  new GLTFLoader().loadAsync(`${base}.glb?v=${Date.now()}`),
  fetch(`${base}.json?v=${Date.now()}`).then((r) => r.json()) as Promise<{ grass: number[]; lights: number[][]; tris: number; chars?: [string, string, number, number, number, number][] }>,
]);
gltf.scene.traverse((o) => {
  const mesh = o as THREE.Mesh;
  if (!mesh.isMesh) return;
  const g = mesh.name.replace(/_\d+$/, '');
  const uv = mesh.geometry.getAttribute('uv');
  if (uv) mesh.geometry.setAttribute('aMask', uv);
  if (g.includes('Glow')) {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    m.color.setScalar(2.2 * Math.max(1, BLOOM_T[sceneName] / 0.9));
    mesh.material = m;
  } else if (g === 'Water') {
    mesh.material = waterMat();
    mesh.receiveShadow = true;
  } else if (g === 'Lava') {
    mesh.material = lavaMat();
  } else {
    mesh.material = surface(g);
    mesh.castShadow = g !== 'ground';
    mesh.receiveShadow = true;
  }
});
gltf.scene.traverse((o) => {
  const mesh = o as THREE.Mesh;
  const g = mesh.isMesh ? mesh.name.replace(/_\d+$/, '') : '';
  if (mesh.isMesh && !g.includes('Glow') && g !== 'Water' && g !== 'Lava' && g !== 'ground') {
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach(cutPatch);
  }
});
scene.add(gltf.scene);
if (meta.grass.length && C.grass) {
  const gr = grass(meta.grass);
  scene.add(gr);
  noOutline.push(gr);
  if (style !== 'pixel') { const f = flowers(meta.grass); scene.add(f); noOutline.push(f); }
}
if (C.particles) { const p = particles(C.particles); scene.add(p); noOutline.push(p); }
noOutline.push(fogCards);

// ------------------------------------------------------------------ sprite billboards: 1 texel = 1 render pixel, snapped to the pixel grid
interface Bill { team?: string; seg?: { clip: string }; lt?: number; flip?: boolean; tgt?: Bill | null; flash?: number; rim?: Rim; kind?: string; fxb?: THREE.Sprite[]; phase?: number; demo?: Demo; mirror?: boolean; sp: THREE.Sprite; foot: THREE.Vector3; sh?: THREE.Mesh; frames?: THREE.Texture[]; x0?: number; fps?: number; set?: Record<string, Clip>; z0?: number }
interface Clip { tex: THREE.Texture[]; ms: number[]; total: number; anchor: [number, number]; size: [number, number]; loop: boolean }
// anim=set: the hero's full set (art/out/pixel_v6/hero_set.json) on a demo loop: a walked square, then attack, cast, defeat
const DEMO: { clip: string; move?: [number, number]; flip?: boolean; dur?: number }[] = [
  { clip: 'walk', move: [2.4, 0] }, { clip: 'idle', dur: 1.2 }, { clip: 'attack' }, { clip: 'idle', dur: 0.8 },
  { clip: 'cast' }, { clip: 'idle', dur: 0.8 }, { clip: 'defeat', dur: 2.6 }, { clip: 'idle', dur: 0.6 },
  { clip: 'walkF', move: [0, 1.4] }, { clip: 'walk', move: [-2.4, 0], flip: true }, { clip: 'walkB', move: [0, -1.4] },
];
const WALK_SPEED = 1.3;
// code-drawn pixel FX (art/out/pixel_v9/fx, ASF codeart2d fx_build) tied to the demo clips: at = seconds into the clip,
// dx/dy = pixels (96 px authoring canvas) forward/up from the unit's feet. travel: a projectile that flies from dx to the
// target over dur seconds; onTarget: drawn at the target's feet. hit: seconds after `at` when the target flashes and
// recoils; area: every enemy within that many metres is hit (else only the target).
interface FxUse { fx: string; at: number; dx?: number; dy?: number; dur?: number; travel?: boolean; onTarget?: boolean; hit?: number; area?: number }
const FXMAP: Record<string, Record<string, FxUse[]>> = {
  swordswoman: { attack: [{ fx: 'slash', at: 0.12, dx: 16, dy: 18, hit: 0.15 }], cast: [{ fx: 'cast', at: 0.0 }], defeat: [{ fx: 'poof', at: 0.45 }] },
  knight: { attack: [{ fx: 'mace_hit', at: 0.36, dx: 44, hit: 0 }], guard: [{ fx: 'guard', at: 0.2, dx: 4, dy: 6 }], cast: [{ fx: 'guard', at: 0.2, dx: 4, dy: 6 }], defeat: [{ fx: 'poof', at: 0.45 }] },
  mage: { attack: [{ fx: 'bolt', at: 0.2, dx: 34, dy: 34, dur: 0.4, travel: true }, { fx: 'bolt_hit', at: 0.6, onTarget: true, dy: 30, hit: 0 }],
    cast: [{ fx: 'cast', at: 0.0 }], defeat: [{ fx: 'poof', at: 0.45 }] },
  minion: { attack: [{ fx: 'hit', at: 0.2, dx: 40, dy: -8, hit: 0 }], defeat: [{ fx: 'poof', at: 0.35 }] },
  golem: { attack: [{ fx: 'slam', at: 0.32, dy: -4, hit: 0.05, area: 2.2 }], defeat: [{ fx: 'poof', at: 0.3 }, { fx: 'slam', at: 0.3 }] },
};
const REACH: Record<string, number> = { mage: 12, golem: 2.4 };   // metres a unit looks for a target; default melee 1.8
// sprite shader extras: 1 px rim light on the side facing the light, and a white hit flash
interface Rim { texel: { value: THREE.Vector2 }; dir: { value: THREE.Vector2 }; col: { value: THREE.Color }; amt: { value: number }; flash: { value: number } }
function rimSprite(sm: THREE.SpriteMaterial): Rim {
  const u: Rim = { texel: { value: new THREE.Vector2(0.01, 0.01) }, dir: { value: new THREE.Vector2(1, 1) }, col: { value: new THREE.Color(1, 1, 1) }, amt: { value: 0 }, flash: { value: 0 } };
  sm.onBeforeCompile = (sh) => {
    sh.uniforms.uTexel = u.texel; sh.uniforms.uRimDir = u.dir; sh.uniforms.uRimCol = u.col; sh.uniforms.uRimAmt = u.amt; sh.uniforms.uFlash = u.flash;
    sh.fragmentShader = 'uniform vec2 uTexel, uRimDir; uniform vec3 uRimCol; uniform float uRimAmt, uFlash;\n' + sh.fragmentShader.replace(
      'outgoingLight = diffuseColor.rgb;',
      `outgoingLight = diffuseColor.rgb;
      float rimA = texture2D(map, vMapUv + uRimDir * uTexel).a, rimB = texture2D(map, vMapUv + vec2(uRimDir.x, 0.0) * uTexel).a;
      outgoingLight = mix(outgoingLight, uRimCol, (1.0 - step(0.5, min(rimA, rimB))) * uRimAmt);
      outgoingLight = mix(outgoingLight, vec3(2.4), uFlash);`);
  };
  sm.customProgramCacheKey = () => 'sprite-rim';
  return u;
}
interface FxClip { tex: THREE.Texture[]; ms: number[]; total: number; loop: boolean }
let FX: Record<string, FxClip> | null = null;
const FX_ANCHOR = [72, 108], FX_SIZE = 144;
type Demo = typeof DEMO;
const DEMOS: Record<string, Demo> = {
  minion: [{ clip: 'walk', move: [1.6, 0] }, { clip: 'attack' }, { clip: 'attack' }, { clip: 'idle', dur: 0.6 },
    { clip: 'walk', move: [-1.6, 0], flip: true }, { clip: 'idle', dur: 0.8 }, { clip: 'walkF', move: [0, 0.8] },
    { clip: 'walkB', move: [0, -0.8] }, { clip: 'defeat', dur: 2.0 }],
  mage: [{ clip: 'idle', dur: 1.0 }, { clip: 'attack' }, { clip: 'idle', dur: 0.9 }, { clip: 'attack' }, { clip: 'idle', dur: 0.9 },
    { clip: 'cast' }, { clip: 'idle', dur: 1.0 }, { clip: 'walk', move: [1.0, 0] }, { clip: 'walk', move: [-1.0, 0], flip: true },
    { clip: 'defeat', dur: 2.4 }, { clip: 'idle', dur: 0.6 }],
  golem: [{ clip: 'idle', dur: 1.6 }, { clip: 'attack' }, { clip: 'idle', dur: 1.2 }, { clip: 'walk', dur: 2.0 },
    { clip: 'attack' }, { clip: 'idle', dur: 0.8 }, { clip: 'defeat', dur: 2.6 }, { clip: 'idle', dur: 0.8 }],
};
const ANIM = q.get('anim');          // sheet | video: the hero walks back and forth on its walk frames (art/out/pixel_v5/<anim>_frames)
let animDone = false;
const setDone = new Set<string>();
const bills: Bill[] = [];
if (SPRITES && meta.chars) {
  const L = new THREE.TextureLoader();
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
  // sprite-only placement fixes: the jungle mage stood behind the foreground palm
  const NUDGE: Record<string, [number, number]> = { 'jungle:mage': [1.4, -0.3] };
  for (const [kind, team, x0, y0, z, facing] of meta.chars) {
    const [nx, ny] = NUDGE[`${sceneName}:${kind}`] ?? [0, 0], x = x0 + nx, y = y0 + ny;
    const t = await L.loadAsync(`/art/out/pixel_v4/sprites/${kind}_${team}.png`);
    t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
    if (Math.cos(facing) < -0.05) { t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1; }   // art faces right
    const w = t.image.width, h = t.image.height;
    const sm = new THREE.SpriteMaterial({ map: t, alphaTest: 0.5, fog: false });
    const rim = rimSprite(sm);
    sm.color.setScalar(1.3);          // the frame's ACES pass darkens the sprite's baked shading: lift it back
    const sp = new THREE.Sprite(sm);
    sp.center.set(0.5, 0.04);
    sp.scale.set(w * TEXEL, h * TEXEL, 1);
    const foot = new THREE.Vector3(x, z, -y);
    scene.add(sp);
    noOutline.push(sp);
    const sh = new THREE.Mesh(new THREE.CircleGeometry(w * TEXEL * 0.32, 20).rotateX(-Math.PI / 2), shadowMat);
    sh.scale.z = 0.55; sh.position.copy(foot).add(new THREE.Vector3(0, 0.03, 0));
    scene.add(sh);
    noOutline.push(sh);
    const b: Bill = { sp, foot, sh, rim, team };
    const SETS: Record<string, string> = {
      swordswoman: '/art/out/pixel_v6/hero', knight: '/art/out/pixel_v8/knight/knight',
      mage: '/art/out/pixel_v8/mage/mage', minion: '/art/out/pixel_v8/minion/minion', golem: '/art/out/pixel_v8/golem/golem',
    };
    if (ANIM === 'set' && SETS[kind] && (kind === 'minion' || !setDone.has(kind))) {
      setDone.add(kind);
      const root = SETS[kind].slice(0, SETS[kind].lastIndexOf('/'));
      const man = await (await fetch(`${SETS[kind]}${team === 'red' ? '_red' : ''}_set.json`)).json();
      b.set = {};
      for (const [name, c] of Object.entries<any>(man.clips)) {
        const tex = await Promise.all(c.files.map(async (f: string) => {
          const ft = await L.loadAsync(`${root}/${f}`);
          ft.magFilter = ft.minFilter = THREE.NearestFilter; ft.generateMipmaps = false; ft.colorSpace = THREE.SRGBColorSpace;
          return ft;
        }));
        b.set[name] = { tex, ms: c.ms, total: c.ms.reduce((a: number, v: number) => a + v, 0), anchor: c.anchor, size: c.size, loop: c.loop };
      }
      b.x0 = x; b.z0 = foot.z; b.mirror = Math.cos(facing) < -0.05; b.demo = DEMOS[kind] ?? DEMO; b.kind = kind;
      if (!FX) {
        const fj = await (await fetch('/art/out/pixel_v9/fx/clips.json')).json();
        FX = {};
        for (const [name, c] of Object.entries<any>(fj.clips)) {
          const tex = await Promise.all(c.frames.map(async (f: string) => {
            const ft = await L.loadAsync(`/art/out/pixel_v9/fx/frames/${f}.png`);
            ft.magFilter = ft.minFilter = THREE.NearestFilter; ft.generateMipmaps = false; ft.colorSpace = THREE.SRGBColorSpace;
            return ft;
          }));
          const ms = Array.isArray(c.duration_ms) ? c.duration_ms : c.frames.map(() => c.duration_ms);
          FX[name] = { tex, ms, total: ms.reduce((a: number, v: number) => a + v, 0), loop: c.loop };
        }
      }
      b.fxb = [0, 1].map(() => {
        const fm = new THREE.SpriteMaterial({ alphaTest: 0.5, fog: false, depthTest: false });
        fm.color.setScalar(1.7);                       // over the bloom threshold: effects glow, sprites do not
        const fs = new THREE.Sprite(fm); fs.visible = false; fs.renderOrder = 5;
        fs.scale.set(FX_SIZE * TEXEL, FX_SIZE * TEXEL, 1);
        scene.add(fs); noOutline.push(fs);
        bills.push({ sp: fs, foot: new THREE.Vector3() });
        return fs;
      });
      if (kind === 'minion') b.phase = (x * 7.3 + foot.z * 3.1) % 5;   // minions out of step with each other
    } else if (ANIM && ANIM !== 'set' && kind === 'swordswoman' && !animDone) {
      animDone = true;
      const man = await (await fetch(`/art/out/pixel_v5/${ANIM}_frames/walk.json`)).json();
      b.frames = await Promise.all(man.frames.map(async (f: string) => {
        const ft = await L.loadAsync(`/art/out/pixel_v5/${ANIM}_frames/${f}`);
        ft.magFilter = ft.minFilter = THREE.NearestFilter; ft.generateMipmaps = false; ft.colorSpace = THREE.SRGBColorSpace;
        return ft;
      }));
      b.fps = man.fps; b.x0 = x;
      const f0 = b.frames![0].image;
      sp.scale.set(f0.width * TEXEL, f0.height * TEXEL, 1);
    }
    bills.push(b);
  }
}
const pv = new THREE.Vector3();
function snapSprites() {
  const Wp = renderer.domElement.width, Hp = renderer.domElement.height;
  for (const b of bills) {
    pv.copy(b.foot).project(camera);
    // whole render pixel for the anchor; sprite width odd/even keeps texel edges on pixel edges
    // half a pixel when the anchor sits on a texel's middle: a centred odd-width sprite, or a clip anchor like 39.5
    const odd = b.set ? (b.sp.userData.ax % 1) : Math.round(Math.abs(b.sp.scale.x) / TEXEL) % 2 * 0.5;
    const sx = Math.round((pv.x * 0.5 + 0.5) * Wp - odd) + odd;
    const sy = Math.round((pv.y * 0.5 + 0.5) * Hp);
    pv.set((sx / Wp) * 2 - 1, (sy / Hp) * 2 - 1, pv.z).unproject(camera);
    b.sp.position.copy(pv);
  }
}
const LK = S({ painted: 1.2, pixel: 0.9, toon: 0.8 });
const LIGHTS: { L: THREE.PointLight; base: number; ph: number; hz: number; flame: boolean }[] = [];
for (const [x, y, z, hex, inten, dist] of meta.lights.slice(0, 14)) {
  const L = new THREE.PointLight(hex, inten * LK, dist, 1.8);
  L.position.set(x, z, -y);
  scene.add(L);
  const col = new THREE.Color(hex);
  // warm lights are flames: they breathe (0.25 Hz) and flutter a little; cool ones (crystals, wisps) only breathe
  LIGHTS.push({ L, base: L.intensity, ph: LIGHTS.length * 1.7, hz: 0.2 + 0.08 * (LIGHTS.length % 3), flame: col.r > col.b * 1.4 });
}
// sprite light: ambient per scene, plus each scene light's colour by distance to the unit's feet
const RIM_SUN: Record<SceneName, number> = { lane: 0.38, jungle: 0.22, frost: 0.32, forge: 0.18, lineup: 0.3 };
const SPR_AMB: Record<SceneName, number[]> = { lane: [1.0, 1.0, 1.0], jungle: [0.82, 0.9, 0.98], frost: [0.9, 0.95, 1.06], forge: [0.85, 0.82, 0.86], lineup: [1, 1, 1] };
const _tc = new THREE.Color(), _lp = new THREE.Vector3();
function tintSprite(b: Bill) {
  const a = SPR_AMB[sceneName];
  let r = a[0], g = a[1], bl = a[2], best = 0, bestL: THREE.PointLight | null = null;
  for (const { L } of LIGHTS) {
    _lp.copy(L.position); const d = _lp.distanceTo(b.foot);
    if (d >= L.distance) continue;
    const f = (1 - d / L.distance) ** 2 * Math.min(1, L.intensity / (6 * LK)) * 0.55;
    r += L.color.r * f; g += L.color.g * f; bl += L.color.b * f;
    if (f > best) { best = f; bestL = L; }
  }
  const m = Math.max(r, g, bl), k = m > 1.35 ? 1.35 / m : 1;
  const sm = b.sp.material as THREE.SpriteMaterial;
  sm.color.setRGB(1.3 * r * k, 1.3 * g * k, 1.3 * bl * k);
  if (!b.rim) return;
  // rim: from a near light if one is strong, else the sun; light on the left of the unit lights its left edge
  const lx = bestL && best > 0.08 ? bestL.position.x - b.foot.x : sun.position.x - sun.target.position.x;
  const sx = Math.abs(lx) < 0.3 ? 0 : Math.sign(lx) * Math.sign(b.sp.scale.x);
  const img = sm.map?.image as { width: number; height: number } | undefined;
  if (img) b.rim.texel.value.set(1 / img.width, 1 / img.height);
  b.rim.dir.value.set(sx, 1);
  if (bestL && best > 0.08) { b.rim.col.value.copy(bestL.color).multiplyScalar(1.7); b.rim.amt.value = Math.min(0.75, 0.3 + best * 2); }
  else { b.rim.col.value.copy(sun.color).multiplyScalar(1.5); b.rim.amt.value = RIM_SUN[sceneName]; }
  b.rim.flash.value = b.flash ?? 0;
}
info.textContent = `${sceneName} · ${style}${SPRITES ? ' + ASF sprites' : ''}${RDTEX ? ' + RD Flow textures' : ''} · ${view} · ~${Math.round((meta.tris + meta.grass.length / 3 * 6) / 1000)}k tris`;
requestAnimationFrame(() => requestAnimationFrame(() => { (window as any).__ready = true; }));

// ------------------------------------------------------------------ loop
const m4 = new THREE.Matrix4();
const _cv = new THREE.Vector3(), _ct = new THREE.Vector3();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = (window as any).__t ?? (q.has('t') ? Number(q.get('t')) : clock.getElapsedTime());
  (window as any).__frame = ((window as any).__frame ?? 0) + 1;
  U_TIME.value = t;
  fogSeed.forEach((f, i) => {
    m4.makeScale(f.s, 1, f.s * 0.6).setPosition(((f.x + t * f.v + 13) % 26) - 13, f.y, f.z);
    fogCards.setMatrixAt(i, m4);
  });
  fogCards.instanceMatrix.needsUpdate = true;
  for (const b of bills) if (b.set) {
    // where on the demo loop: segment, time in it, position
    const clipOf = (n: string) => b.set![n] ?? b.set![n === 'cast' ? 'guard' : 'idle'] ?? b.set!.idle;
    const DM = b.demo ?? DEMO;
    const segLen = (d: typeof DEMO[0]) => d.move ? Math.hypot(...d.move) / WALK_SPEED : d.dur ?? clipOf(d.clip).total / 1000;
    const loopT = DM.reduce((a, d) => a + segLen(d), 0);
    const mx = b.mirror ? -1 : 1;
    const walks = DM.some(d => d.move);
    let lt = (t + (b.mirror ? 2.5 : 0) + (b.phase ?? 0)) % loopT, px = b.x0! - (walks ? 1.2 * mx : 0), pz = b.z0! - (walks ? 0.7 : 0), seg = DM[0];
    for (const d of DM) {
      const L = segLen(d);
      if (lt < L) { seg = d; if (d.move) { px += mx * d.move[0] * lt / L; pz += d.move[1] * lt / L; } break; }
      lt -= L; if (d.move) { px += mx * d.move[0]; pz += d.move[1]; }
    }
    const c = clipOf(seg.clip);
    const flip = b.mirror ? !seg.flip : seg.flip;
    let ms = lt * 1000, i = 0;
    if (c.loop) ms %= c.total;
    while (i < c.ms.length - 1 && ms >= c.ms[i]) { ms -= c.ms[i]; i++; }
    const sm = b.sp.material as THREE.SpriteMaterial;
    sm.map = c.tex[i];
    const fl = flip ? -1 : 1;
    b.sp.scale.set(c.size[0] * TEXEL * fl, c.size[1] * TEXEL, 1);
    b.sp.center.set(flip ? 1 - c.anchor[0] / c.size[0] : c.anchor[0] / c.size[0], 1 - c.anchor[1] / c.size[1]);
    b.sp.userData.ax = c.anchor[0];
    b.foot.set(px, b.foot.y, pz);
    b.sh!.position.set(px, b.sh!.position.y, pz);
    b.seg = seg; b.lt = lt; b.flip = flip; b.flash = 0;
  }
  // second pass, once every unit stands where it is this frame: targets, effects, hit reactions
  const units = bills.filter(b => b.set && b.team);
  for (const b of units) {
    const dir = b.flip ? -1 : 1, reach = REACH[b.kind!] ?? 1.8;
    b.tgt = null; let bd = reach;
    for (const o of units) {
      if (o === b || o.team === b.team || o.seg?.clip === 'defeat') continue;
      const ox = (o.foot.x - b.foot.x) * dir, d = Math.hypot(ox, o.foot.z - b.foot.z);
      if (ox > 0.1 && Math.abs(o.foot.z - b.foot.z) < 1.4 && d < bd) { bd = d; b.tgt = o; }
    }
  }
  for (const b of units) {
    const uses = FXMAP[b.kind ?? '']?.[b.seg!.clip] ?? [], flip = b.flip!, dir = flip ? -1 : 1, lt = b.lt!;
    for (const u of uses) {                         // hit reactions: flash white, recoil away from the attacker
      if (u.hit === undefined) continue;
      const ht = lt - u.at - u.hit;
      if (ht < 0 || ht > 0.22) continue;
      const k = 1 - ht / 0.22;
      const hitList = u.area ? units.filter(o => o.team !== b.team && o.seg?.clip !== 'defeat' && o.foot.distanceTo(b.foot) < u.area!) : b.tgt ? [b.tgt] : [];
      for (const o of hitList) {
        o.flash = Math.max(o.flash ?? 0, ht < 0.07 ? 0.85 : 0.0);
        const away = Math.sign(o.foot.x - b.foot.x) || dir;
        o.foot.x += away * 0.08 * Math.sin(Math.PI * Math.min(1, ht / 0.22)) * k;
        o.sh!.position.x = o.foot.x;
      }
    }
    b.fxb?.forEach((fs, k) => {
      const u = uses[k], fc = u && FX ? FX[u.fx] : undefined;
      const ft = u ? lt - u.at : -1;
      fs.visible = !!fc && ft >= 0 && ft * 1000 < (u!.dur ? u!.dur * 1000 : fc!.total);
      if (!fs.visible) return;
      let fms = (ft * 1000) % fc!.total, j = 0;
      while (j < fc!.ms.length - 1 && fms >= fc!.ms[j]) { fms -= fc!.ms[j]; j++; }
      (fs.material as THREE.SpriteMaterial).map = fc!.tex[j];
      // offsets were authored for the 96 px canvas; the effects are drawn 1.5x larger
      const fb = bills.find(x => x.sp === fs)!;
      let dx = 1.5 * (u!.dx ?? 0), dy = Math.round(1.5 * (u!.dy ?? 0)), fl = flip;
      fb.foot.copy(b.foot);
      const tg = b.tgt;
      if (u!.onTarget && tg) { fb.foot.copy(tg.foot); dx = 0; }
      else if (u!.travel) {
        const far = tg ? Math.abs(tg.foot.x - b.foot.x) / TEXEL : 300;     // pixels to the target
        dx += (far - dx) * Math.min(1, ft / u!.dur!);
        if (tg) fb.foot.z = b.foot.z + (tg.foot.z - b.foot.z) * Math.min(1, ft / u!.dur!);
      }
      dx = Math.round(dx);
      const cx = (FX_ANCHOR[0] - dx) / FX_SIZE, cy = 1 - (FX_ANCHOR[1] + dy) / FX_SIZE;
      fs.center.set(fl ? 1 - cx : cx, cy);
      fs.scale.x = FX_SIZE * TEXEL * (fl ? -1 : 1);
    });
  }
  for (const b of bills) if (b.frames) {
    // 3 m out and back at walk speed; frame from distance walked so the feet do not skate
    const speed = 1.4, span = 3, per = (2 * span) / speed, ph = (t % per) / per;
    const dir = ph < 0.5 ? 1 : -1, off = ph < 0.5 ? ph * 2 * span : (1 - ph) * 2 * span;
    b.foot.x = b.x0! - span / 2 + off;
    const n = b.frames.length, i = Math.floor(t * b.fps!) % n;
    (b.sp.material as THREE.SpriteMaterial).map = b.frames[i];
    b.sp.scale.x = Math.abs(b.sp.scale.x) * dir;
    b.sh!.position.x = b.foot.x;
  }
  for (const l of LIGHTS) {
    const breath = 0.5 + 0.5 * Math.sin(6.2832 * (l.hz * t + l.ph));
    const flut = l.flame ? 0.06 * Math.sin(t * 7.3 + l.ph * 3) * Math.sin(t * 2.9 + l.ph) : 0;
    l.L.intensity = l.base * (1 - 0.15 * breath + flut);
  }
  for (const b of bills) if ((b.set || b.frames) && !b.fxb?.includes(b.sp)) tintSprite(b);
  if (bills.length) snapSprites();
  if (CUT_ON) {
    let n = 0;
    for (const b of bills) {
      if (!b.set || !b.sp.visible || n >= CUT_N) continue;
      const hgt = Math.abs(b.sp.scale.y), cy = b.sp.position.y + hgt * (0.5 - b.sp.center.y);
      _cv.set(b.sp.position.x, cy, b.sp.position.z).applyMatrix4(camera.matrixWorldInverse);
      const depth = -_cv.z;
      _cv.set(b.sp.position.x, cy, b.sp.position.z).project(camera);
      _ct.set(b.sp.position.x, cy + hgt * 0.5, b.sp.position.z).project(camera);
      CUT.uCut.value[n++].set(_cv.x * 0.5 + 0.5, _cv.y * 0.5 + 0.5, Math.max(0.02, (_ct.y - _cv.y) * 0.5 * 1.15), depth);
    }
    for (let i = n; i < CUT_N; i++) CUT.uCut.value[i].set(0, 0, 0, 0);
  }
  CUT.uCutRes.value.set(nd.width, nd.height);
  if (needPrepass) prepass();
  CUT.uCutRes.value.set(composer.renderTarget1.width, composer.renderTarget1.height);
  composer.render();
});
