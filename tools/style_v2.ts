// Style lab v2 (ascend-arena-50z.8). Not part of the game: three style-native builds of the Cathedral corner.
//   ?style=painted|pixel|toon   ?view=game|close   ?t=4 (freeze animation time)
// Scenes: art/out/style_v2/scene_<style>.glb from art/style_test/build_styled.py (each modelled for its style).
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

type Style = 'painted' | 'pixel' | 'toon';
const STYLES: Style[] = ['painted', 'pixel', 'toon'];
const q = new URLSearchParams(location.search);
const style = (STYLES.includes(q.get('style') as Style) ? q.get('style') : 'toon') as Style;
const view = q.get('view') ?? 'game';
const PIX = style === 'pixel' ? 3 : 1;
const S = <T,>(o: Record<Style, T>): T => o[style];

// ------------------------------------------------------------------ renderer, camera, lights
const renderer = new THREE.WebGLRenderer({ antialias: style !== 'pixel' });
renderer.setPixelRatio(style === 'pixel' ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(Math.round(innerWidth / PIX), Math.round(innerHeight / PIX), false);
if (style === 'pixel') renderer.domElement.classList.add('pixel');
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = style === 'painted' ? THREE.PCFShadowMap : THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = S({ painted: 1.35, pixel: 1.05, toon: 0.95 });
document.body.appendChild(renderer.domElement);

const BG = S({ painted: 0x26324a, pixel: 0x1a2232, toon: 0x2b3a5e });
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
scene.fog = new THREE.Fog(BG, 34, 60);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 200);
const OFF = new THREE.Vector3(0, 27, 17.5).normalize();
const [target, dist] = view === 'close'
  ? [new THREE.Vector3(-1.4, 0.8, 0.9), 8.2]
  : [new THREE.Vector3(0.5, 0, -0.5), 32.2];
camera.position.copy(target).addScaledVector(OFF, dist);
if (view === 'hero') {          // portrait: in front of the hero (Blender facing -0.75 rad), slightly above
  target.set(-1.2, 1.55, 0.84);
  camera.position.set(-1.2 + Math.cos(-0.75) * 4.6, 2.9, 0.84 - Math.sin(-0.75) * 4.6);
}
camera.lookAt(target);

const hemi = new THREE.HemisphereLight(S({ painted: 0x8fa2d0, pixel: 0x7f94c4, toon: 0x9fb4ec }), S({ painted: 0x4a4436, pixel: 0x3a3a30, toon: 0x4f4a40 }),
  S({ painted: 2.1, pixel: 1.25, toon: 1.15 }));
scene.add(hemi);
const moon = new THREE.DirectionalLight(S({ painted: 0xd6dcff, pixel: 0xc9d6ff, toon: 0xe4e8ff }), S({ painted: 1.0, pixel: 2.3, toon: 2.3 }));
moon.position.set(-38, 28, -16);
moon.castShadow = true;
moon.shadow.mapSize.set(4096, 4096);
Object.assign(moon.shadow.camera, { left: -18, right: 18, top: 14, bottom: -14, near: 1, far: 120 });
moon.shadow.bias = -0.0005;
moon.shadow.normalBias = 0.03;
moon.shadow.radius = style === 'painted' ? 4 : 1;
scene.add(moon);
const fill = new THREE.DirectionalLight(0xffe2c4, S({ painted: 0.35, pixel: 0.25, toon: 0.3 }));
fill.position.set(0, 20, 30);
scene.add(fill);

const marsh = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshLambertMaterial({ color: S({ painted: 0x24343a, pixel: 0x1d2a2c, toon: 0x2c4450 }) }));
marsh.rotation.x = -Math.PI / 2;
marsh.position.y = -1.0;
scene.add(marsh);

// ------------------------------------------------------------------ layout (mirrors build_styled.py; Blender (x, y) = three (x, -z))
const ROAD_K = 0.45, ROAD_W = 2.3, CH_A = -0.8, CH_B = 3.0, CH_X0 = 6.0, CH_W = 1.0;
const CORE = [-11.0, -4.95];
const roadD = (x: number, y: number) => Math.abs(y - ROAD_K * x) * Math.cos(Math.atan(ROAD_K));
const chanD = (x: number, y: number) => (x < CH_X0 - 0.5 ? 99 : Math.abs(y - (CH_A * x + CH_B)) * Math.cos(Math.atan(CH_A)));
const groundH = (x: number, y: number) => 0.16 * Math.sin(0.7 * x) * Math.cos(0.5 * y) + 0.07 * Math.sin(1.9 * x + 0.4) * Math.sin(1.3 * y);
const grassOk = (x: number, y: number) => roadD(x, y) > ROAD_W + 0.35 && chanD(x, y) > CH_W + 0.55 && Math.hypot(x - CORE[0], y - CORE[1]) > 4.3
  && !(-8.6 < x && x < -4.4 && 2.5 < y && y < 6.7) && !(-3.6 < x && x < 6.6 && 8.9 < y && y < 9.9) && !(-14.5 < x && x < -10.4 && 2.0 < y && y < 3.0)
  && Math.abs(x) < 14.8 && Math.abs(y) < 10.8;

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
// AI-painted tiles are not seamless: cross-fade with a half-offset copy so the seams fall inside a blend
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
    const w = Math.min(1, Math.min(ex, ey) * 3.0);          // 1 = original (centre), 0 = shifted copy (edges)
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
function inject(m: THREE.Material, opts: { frag?: string; outFrag?: string; uniforms?: Record<string, THREE.IUniform>; vert?: string; defs?: string }): THREE.Material {
  const uniforms = opts.uniforms ?? {};
  const key = JSON.stringify(opts, (k, v) => (v?.isTexture || v?.isColor ? undefined : v));
  m.customProgramCacheKey = () => key;   // different injected code must not share a cached program
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uTime: U_TIME });
    s.vertexShader = 'uniform float uTime;\nvarying vec3 vWPos;\nvarying vec3 vWN;\n' + s.vertexShader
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
// Blender layout in GLSL (three z = -blender y)
const LAYOUT_GLSL = `
float roadD(vec2 p) { return abs(p.y - 0.45 * p.x) * 0.91192; }
float chanD(vec2 p) { return p.x < 5.5 ? 99.0 : abs(p.y - (-0.8 * p.x + 3.0)) * 0.78087; }
`;
const RIM = `
float rimF = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
outgoingLight += rimCol * smoothstep(0.35, 0.6, rimF) * 0.55;
`;

// ------------------------------------------------------------------ materials per style and group
const tex: Record<string, THREE.Texture> = {};
async function loadTextures() {
  if (style !== 'painted') return;
  const names = ['stone', 'flag', 'grass', 'slate', 'bark', 'leaves'];
  const ts = await Promise.all(names.map((n) => tileable(`/art/out/style_v2/tex/${n}.png`)));
  names.forEach((n, i) => (tex[n] = ts[i]));
  tex.brush = brushTex();
}

function paintedMat(group: string): THREE.Material {
  const texFor: Record<string, [string, number]> = { stone: ['stone', 1 / 3.2], slate: ['slate', 1 / 1.6], wood: ['bark', 1 / 1.4], leaves: ['leaves', 1 / 2.2] };
  if (group === 'ground') {
    return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      uniforms: { grassMap: { value: tex.grass }, flagMap: { value: tex.flag } },
      defs: LAYOUT_GLSL,
      frag: `
        vec2 bp = vec2(vWPos.x, -vWPos.z);
        vec3 gr = texture2D(grassMap, vWPos.xz / 4.0).rgb;
        vec3 fl = texture2D(flagMap, vec2(dot(bp, vec2(0.9119, 0.4104)), dot(bp, vec2(-0.4104, 0.9119))) / 3.2).rgb;
        float wob = (texture2D(grassMap, vWPos.xz / 1.3).g - 0.3) * 1.4;
        float rd = min(roadD(bp) - 2.3, length(bp - vec2(-11.0, -4.95)) - 3.9) + wob * 0.5;
        float m = 1.0 - smoothstep(-0.25, 0.25, rd);
        vec3 dirt = vec3(0.16, 0.12, 0.08);
        vec3 c = mix(gr, fl, m);
        c = mix(c, dirt, (1.0 - smoothstep(0.0, 0.7, abs(rd))) * 0.55);              // trodden dirt seam
        c = mix(c, dirt * 0.7, (1.0 - smoothstep(1.4, 1.9, chanD(bp))) * 0.8);        // muddy bank
        diffuseColor.rgb *= c * 1.35;`,
    });
  }
  if (texFor[group]) {
    const [t, k] = texFor[group];
    return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), {
      uniforms: { map0: { value: tex[t] } },
      frag: TRI + `diffuseColor.rgb *= TRI(map0, ${k.toFixed(4)}) * ${group === 'stone' ? '2.0' : '1.5'};
        float top = clamp(normalize(vWN).y * 0.5 + 0.5, 0.0, 1.0);
        diffuseColor.rgb *= mix(vec3(0.78, 0.82, 1.0), vec3(1.12, 1.06, 0.96), top);`,
    });
  }
  // untextured (metal, gold, cloth, wax) and the hero: soft painted strokes + painted top light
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
function surface(group: string, mesh: THREE.Mesh): THREE.Material {
  if (style === 'painted') return paintedMat(group);
  if (style === 'pixel') return new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: pixelRamp });
  // toon: smooth-edged 2-tone ramp, cool rim on silhouettes
  const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp });
  return inject(m, { uniforms: { rimCol: { value: new THREE.Color(group === 'Hero' ? 0xbfd4ff : 0x8fa8e0) } }, outFrag: RIM });
}

function waterMat(): THREE.Material {
  const deep = S({ painted: 0x183a4a, pixel: 0x1d3c4c, toon: 0x1f5a78 }), shallow = S({ painted: 0x3f7f86, pixel: 0x3a6f7c, toon: 0x4fb3c8 });
  return new THREE.ShaderMaterial({
    uniforms: { uTime: U_TIME, deep: { value: new THREE.Color(deep) }, shallow: { value: new THREE.Color(shallow) }, steps: { value: style === 'pixel' ? 1 : 0 } },
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: LAYOUT_GLSL + `
      uniform float uTime, steps; uniform vec3 deep, shallow; varying vec3 vW;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 bp = vec2(vW.x, -vW.z);
        float d = chanD(bp) / 1.0;
        vec3 c = mix(shallow, deep, smoothstep(0.2, 0.95, 1.0 - d));
        vec2 flow = vec2(vW.x * 0.6 + uTime * 0.35, vW.z * 0.6);
        float ripple = n2(flow * 2.0) * 0.6 + n2(flow * 4.7 + 3.0) * 0.4;
        float foam = step(0.78, ripple + smoothstep(0.7, 1.0, d) * 0.5);
        c = mix(c, vec3(0.75, 0.88, 0.95), foam * 0.4);
        c += vec3(0.6, 0.7, 0.9) * step(0.93, n2(flow * 9.0)) * 0.25;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// ------------------------------------------------------------------ instanced grass
function grass(): THREE.InstancedMesh {
  const N = S({ painted: 9000, pixel: 26000, toon: 60000 });
  const segs = 3;
  const g = new THREE.BufferGeometry();
  const pos: number[] = [], col: number[] = [], nrm: number[] = [], uv: number[] = [];
  const base = new THREE.Color(S({ painted: 0x2a4a34, pixel: 0x3a6040, toon: 0x4a8650 }));
  const tip = new THREE.Color(S({ painted: 0x8fb04a, pixel: 0x7fa452, toon: 0xa8d86a }));
  const W = S({ painted: 0.09, pixel: 0.07, toon: 0.06 });
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, w = W * (1 - t * 0.92);
    for (const s of [-1, 1]) {
      pos.push(s * w, t, 0);
      const c = base.clone().lerp(tip, t ** 1.2);
      col.push(c.r, c.g, c.b);
      nrm.push(0, 1, 0);
      uv.push(s * 0.5 + 0.5, t);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2, a, a + 3, a + 1, a, a + 2, a + 3); } // both windings, normals stay up (DoubleSide would flip them dark)
  g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const mat = inject(
    style === 'pixel' ? new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: pixelRamp })
      : new THREE.MeshLambertMaterial({ vertexColors: true }),
    { vert: `float bend = transformed.y * transformed.y; transformed.x += bend * (0.12 * sin(uTime * 1.7 + instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.4)); transformed.z += bend * 0.06 * sin(uTime * 1.3 + instanceMatrix[3].x);` });
  const im = new THREE.InstancedMesh(g, mat, N);
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const cc = new THREE.Color();
  let n = 0;
  for (let k = 0; n < N && k < N * 6; k++) {
    const x = -15 + rnd() * 30, y = -11 + rnd() * 22;
    if (!grassOk(x, y)) continue;
    // patchy density: clumps where low-frequency noise is high
    const patch = 0.5 + 0.5 * Math.sin(x * 0.55 + 1.3) * Math.cos(y * 0.6 - 0.7) + 0.3 * Math.sin(x * 1.7 + y * 1.1);
    if (rnd() > patch + 0.15) continue;
    const h = S({ painted: 0.35, pixel: 0.32, toon: 0.3 }) * (0.6 + rnd() * 0.8) * (0.7 + 0.5 * Math.min(1, patch));
    p.set(x, groundH(x, y) - 0.02, -y);
    qn.setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.5, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.5));
    sc.set(1, h, 1);
    m4.compose(p, qn, sc);
    im.setMatrixAt(n, m4);
    cc.setScalar(0.8 + rnd() * 0.4);
    im.setColorAt(n, cc);
    n++;
  }
  im.count = n;
  im.receiveShadow = true;
  im.name = 'Grass';
  return im;
}

// small flowers for painted/toon (one instanced draw)
function flowers(): THREE.InstancedMesh {
  const g = new THREE.IcosahedronGeometry(0.06, 0);
  const im = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff }), 500);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  const pal = [0xe8e0ff, 0xffe39a, 0x9fd0ff, 0xf0a6c8];
  let n = 0;
  for (let k = 0; n < 500 && k < 6000; k++) {
    const x = -15 + rnd() * 30, y = -11 + rnd() * 22;
    if (!grassOk(x, y)) continue;
    m4.makeTranslation(x, groundH(x, y) + 0.2 + rnd() * 0.12, -y);
    im.setMatrixAt(n, m4);
    im.setColorAt(n, c.setHex(pal[n % pal.length]).multiplyScalar(0.8));
    n++;
  }
  im.count = n;
  im.name = 'Flowers';
  return im;
}

// ------------------------------------------------------------------ mist cards (painted, toon)
const FOG_N = 14;
const fogCards = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    map: canvasTex(128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    }, true),
    color: 0xaec0e0, transparent: true, opacity: 0.07, depthWrite: false,
  }),
  FOG_N,
);
fogCards.visible = style !== 'pixel';
const fogSeed = Array.from({ length: FOG_N }, (_, i) => ({
  x: -13 + ((i * 7.3) % 26), z: -8 + ((i * 5.1) % 16), s: 6 + (i % 4) * 2, y: 0.3 + (i % 3) * 0.25, v: 0.25 + (i % 5) * 0.06,
}));
scene.add(fogCards);

// ------------------------------------------------------------------ post: outlines (pixel, toon), palette (pixel)
const W = () => renderer.domElement.width, H = () => renderer.domElement.height;
const nd = new THREE.WebGLRenderTarget(W(), H(), { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W(), H()) });
const normalMat = new THREE.MeshNormalMaterial();
const noOutline: THREE.Object3D[] = [];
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
      outl = max(outl, clamp(((ld(vUv + off) - d) / d - 0.012) * 60.0, 0.0, 1.0));
    }
    float hi = (1.0 - outl) * step(0.45, normalEdge(vUv, 1.0)) * step(depthEdge(vUv, 1.0), 0.02);
    c = mix(c * (1.0 + 0.5 * hi), c * 0.3, outl);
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
  c = floor(c * L + 0.5 + bayer(vUv * res) * 0.18) / L;      // limited colour ramp per channel, ordered dither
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
  p.uniforms.tDepth.value = nd.depthTexture;   // ShaderPass clones uniforms and drops render-target textures
  p.uniforms.tNormal.value = nd.texture;
  composer.addPass(p);
}
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), S({ painted: 0.45, pixel: 0.35, toon: 0.4 }), 0.5, 0.9));
composer.addPass(new OutputPass());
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
const gltf = await new GLTFLoader().loadAsync(`/art/out/style_v2/scene_${style}.glb?v=${Date.now()}`);
let tris = 0;
gltf.scene.traverse((o) => {
  const mesh = o as THREE.Mesh;
  if (!mesh.isMesh) return;
  const g = mesh.name.replace(/_\d+$/, '');
  tris += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute('position').count) / 3;
  if (g.includes('Glow')) {
    const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    m.color.setScalar(2.2);
    mesh.material = m;
  } else if (g === 'Water') {
    mesh.material = waterMat();
  } else {
    mesh.material = surface(g, mesh);
    mesh.castShadow = g !== 'ground';
    mesh.receiveShadow = true;
  }
});
scene.add(gltf.scene);
const gr = grass();
scene.add(gr);
noOutline.push(gr, fogCards);
if (style !== 'pixel') { const f = flowers(); scene.add(f); noOutline.push(f); }

const glow = gltf.scene.getObjectByName('Glow') as THREE.Mesh;
const pos = glow.geometry.getAttribute('position');
const seen: THREE.Vector3[] = [];
const v = new THREE.Vector3();
for (let i = 0; i < pos.count; i++) {
  v.fromBufferAttribute(pos, i).applyMatrix4(glow.matrixWorld);
  if (v.y > 0.4 && seen.every((s) => s.distanceTo(v) > 2.5)) seen.push(v.clone());
}
for (const s of seen.slice(0, 8)) {
  const L = new THREE.PointLight(0xffb26a, S({ painted: 5, pixel: 3.5, toon: 3 }), 6, 1.8);
  L.position.copy(s).add(new THREE.Vector3(0, 0.4, 0));
  scene.add(L);
}
info.textContent = `${style}   view=${view}   ~${Math.round((tris + gr.count * 6) / 1000)}k tris`;
requestAnimationFrame(() => requestAnimationFrame(() => { (window as any).__ready = true; }));

// ------------------------------------------------------------------ loop
const m4 = new THREE.Matrix4();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = q.has('t') ? Number(q.get('t')) : clock.getElapsedTime();
  U_TIME.value = t;
  fogSeed.forEach((f, i) => {
    m4.makeScale(f.s, 1, f.s * 0.6).setPosition(((f.x + t * f.v + 13) % 26) - 13, f.y, f.z);
    fogCards.setMatrixAt(i, m4);
  });
  fogCards.instanceMatrix.needsUpdate = true;
  if (needPrepass) prepass();
  composer.render();
});
