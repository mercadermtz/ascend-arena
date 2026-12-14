// Style lab (ascend-arena-50z.7). Not part of the game: six render styles on the same Cathedral vignette.
//   ?style=moebius|pixel|diorama|toon|painted|pbr   ?view=game|close   ?t=4 (freeze fog drift)
// Scene: art/out/style_test/vignette_{flat,painted}.glb from art/style_test/build_vignette.py.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Style = 'moebius' | 'pixel' | 'diorama' | 'toon' | 'painted' | 'pbr';
const STYLES: Style[] = ['moebius', 'pixel', 'diorama', 'toon', 'painted', 'pbr'];
const q = new URLSearchParams(location.search);
const style = (STYLES.includes(q.get('style') as Style) ? q.get('style') : 'toon') as Style;
const view = q.get('view') ?? 'game';
const PIX = style === 'pixel' ? 4 : 1; // pixel art: render at 1/3 resolution, upscale nearest

// ------------------------------------------------------------------ renderer, camera, lights
const renderer = new THREE.WebGLRenderer({ antialias: style !== 'pixel' });
renderer.setPixelRatio(style === 'pixel' ? 1 : Math.min(devicePixelRatio, 2));
renderer.setSize(Math.round(innerWidth / PIX), Math.round(innerHeight / PIX), false);
if (style === 'pixel') renderer.domElement.classList.add('pixel');
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = { moebius: 1.35, pixel: 1.1, diorama: 1.15, toon: 1.1, painted: 1.1, pbr: 1.0 }[style];
document.body.appendChild(renderer.domElement);

const BG = { moebius: 0xe9e1cc, pixel: 0x141b26, diorama: 0x2a3550, toon: 0x18222e, painted: 0x1c2533, pbr: 0x18202b }[style];
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 200);
const OFF = new THREE.Vector3(0, 27, 17.5).normalize();
const [target, dist] = view === 'close'
  ? [new THREE.Vector3(-1.4, 0.7, 0.9), 9]
  : [new THREE.Vector3(0.5, 0, -0.5), 32.2];
camera.position.copy(target).addScaledVector(OFF, dist);
camera.lookAt(target);

const hemi = new THREE.HemisphereLight(0x6f86b8, 0x3a3a30, { moebius: 1.8, pixel: 1.2, diorama: 1.9, toon: 1.2, painted: 1.9, pbr: 0.5 }[style]);
scene.add(hemi);
const moon = new THREE.DirectionalLight(style === 'moebius' ? 0xfff2dc : 0xc9d6ff, { moebius: 3.0, pixel: 2.2, diorama: 1.1, toon: 2.2, painted: 0.9, pbr: 2.4 }[style]);
moon.position.set(-38, 28, -16);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -18, right: 18, top: 14, bottom: -14, near: 1, far: 120 });
moon.shadow.bias = -0.0006;
moon.shadow.normalBias = 0.03;
moon.shadow.radius = style === 'diorama' ? 6 : 1;
scene.add(moon);
const fill = new THREE.DirectionalLight(0xffe2c4, 0.25);
fill.position.set(0, 20, 30);
scene.add(fill);
if (style === 'pbr') {
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;
}

const marsh = new THREE.Mesh(new THREE.PlaneGeometry(200, 200),
  new THREE.MeshLambertMaterial({ color: style === 'moebius' ? 0xd9cfb4 : style === 'diorama' ? 0x34405c : 0x1d2a2c }));
marsh.rotation.x = -Math.PI / 2;
marsh.position.y = -1.0;
scene.add(marsh);

// ------------------------------------------------------------------ procedural textures
function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, srgb = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const brushTex = () => canvasTex(512, (g, s) => {   // hand-painted: overlapping soft brush strokes
  g.fillStyle = '#c8c8c8';
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI, l = 14 + rnd() * 46, w = 4 + rnd() * 10;
    const v = Math.round(120 + rnd() * 135);
    g.save();
    g.translate(x, y);
    g.rotate(a);
    g.globalAlpha = 0.12 + rnd() * 0.1;
    g.fillStyle = `rgb(${v},${v},${v})`;
    for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) { // wrap so tiles are seamless
      g.beginPath();
      g.ellipse(dx, dy, l, w, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
});
const noiseTex = () => canvasTex(256, (g, s) => {
  const im = g.createImageData(s, s);
  for (let i = 0; i < s * s; i++) { const v = 90 + rnd() * 165; im.data.set([v, v, v, 255], i * 4); }
  g.putImageData(im, 0, 0);
  g.filter = 'blur(2px)';
  g.drawImage(g.canvas, 0, 0);
});

function toonRamp(levels: number[]): THREE.DataTexture {
  const d = new Uint8Array(levels.flatMap((v) => [v, v, v, 255]));
  const t = new THREE.DataTexture(d, levels.length, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// world position / normal varyings + a fragment snippet after <color_fragment>
function inject(m: THREE.Material, frag: string, uniforms: Record<string, THREE.IUniform> = {}, replaceFog = ''): THREE.Material {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWN;\n' + s.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
    const decl = Object.keys(uniforms).map((k) => {
      const v = uniforms[k].value;
      return `uniform ${v?.isTexture ? 'sampler2D' : v?.isColor ? 'vec3' : 'float'} ${k};`;
    }).join('\n');
    s.fragmentShader = `varying vec3 vWPos;\nvarying vec3 vWN;\n${decl}\n` + s.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + frag)
      .replace('#include <fog_fragment>', replaceFog + '\n#include <fog_fragment>');
  };
  return m;
}
const TRIPLANAR = `
vec3 bw = pow(abs(normalize(vWN)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
#define TRI(tex, k) (texture2D(tex, vWPos.zy * k).r * bw.x + texture2D(tex, vWPos.xz * k).r * bw.y + texture2D(tex, vWPos.xy * k).r * bw.z)
`;

// ------------------------------------------------------------------ per-style surface materials
const lin = (hex: number) => new THREE.Color(hex); // THREE.Color stores linear
const PALETTE = [0x557a5c, 0x6f9068, 0x8c93a6, 0xaab0c0, 0x4e5a7a, 0x3a3f4f, 0xd6b064, 0x6e5848, 0x4f86e8, 0xe8c0a8,
  0xe6ecf4, 0x4a4a45, 0x6b7f55].map(lin);

function recolour(geo: THREE.BufferGeometry, fn: (c: THREE.Color) => void) {
  const a = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
  if (!a) return;
  const c = new THREE.Color();
  for (let i = 0; i < a.count; i++) {
    c.setRGB(a.getX(i), a.getY(i), a.getZ(i));
    fn(c);
    a.setXYZ(i, c.r, c.g, c.b);
  }
  a.needsUpdate = true;
}
const hsl = { h: 0, s: 0, l: 0 };

function surfaceFor(mesh: THREE.Mesh): THREE.Material {
  switch (style) {
    case 'moebius':
      mesh.geometry = toCreasedNormals(mesh.geometry, THREE.MathUtils.degToRad(40));
      return new THREE.MeshLambertMaterial({ vertexColors: true });
    case 'pixel':
      return new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp([90, 170, 255]) });
    case 'toon':
      recolour(mesh.geometry, (c) => { c.getHSL(hsl); c.setHSL(hsl.h, Math.min(1, hsl.s * 1.35), hsl.l); });
      return new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonRamp([80, 160, 255]) });
    case 'diorama': {
      // few colours: snap every vertex colour to a 13-entry pastel palette; smooth normals except at hard creases
      recolour(mesh.geometry, (c) => {
        let best = PALETTE[0], bd = 1e9;
        for (const p of PALETTE) { const d = (p.r - c.r) ** 2 + (p.g - c.g) ** 2 * 1.3 + (p.b - c.b) ** 2; if (d < bd) { bd = d; best = p; } }
        c.copy(best);
      });
      mesh.geometry = toCreasedNormals(mesh.geometry, THREE.MathUtils.degToRad(40));
      return inject(new THREE.MeshLambertMaterial({ vertexColors: true }),
        'diffuseColor.rgb *= mix(0.62, 1.25, smoothstep(-0.8, 8.0, vWPos.y));',
        { fogTint: { value: lin(0x9aa6cc) } },
        'gl_FragColor.rgb = mix(gl_FragColor.rgb, fogTint * 0.35, (1.0 - smoothstep(-0.9, 0.15, vWPos.y)) * 0.5);');
    }
    case 'painted':
      return inject(new THREE.MeshLambertMaterial({ vertexColors: true }), TRIPLANAR + `
        float br = TRI(brushMap, 0.11);
        diffuseColor.rgb *= clamp(0.95 + (br - 0.78) * 3.2, 0.45, 1.45);
        float top = clamp(normalize(vWN).y * 0.5 + 0.5, 0.0, 1.0);
        diffuseColor.rgb *= mix(vec3(0.62, 0.68, 0.95), vec3(1.25, 1.14, 0.98), top);   // light painted in: warm tops, cool undersides
        diffuseColor.rgb *= mix(0.7, 1.2, smoothstep(-0.3, 5.0, vWPos.y));               // dark feet, light heads`,
        { brushMap: { value: brushTex() } });
    case 'pbr': {
      mesh.geometry = toCreasedNormals(mesh.geometry, THREE.MathUtils.degToRad(35));
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0 });
      const nt = noiseTex();
      m.onBeforeCompile = (s) => {
        s.uniforms.noiseMap = { value: nt };
        s.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWN;\n' + s.vertexShader.replace('#include <project_vertex>',
          '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
        s.fragmentShader = 'varying vec3 vWPos;\nvarying vec3 vWN;\nuniform sampler2D noiseMap;\n' + s.fragmentShader.replace(
          '#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
          ${TRIPLANAR}
          vec3 vc = vColor.rgb;
          float mx = max(vc.r, max(vc.g, vc.b)), mn = min(vc.r, min(vc.g, vc.b)), sat = (mx - mn) / max(mx, 1e-3);
          float n = TRI(noiseMap, 0.5);
          roughnessFactor = mix(0.62, 0.9, n);
          float gold = step(0.3, mx) * step(0.6, sat) * step(vc.b * 2.5, vc.r);
          float iron = step(mx, 0.07) * step(sat, 0.3);
          metalnessFactor = max(gold, iron * 0.8);
          roughnessFactor = mix(roughnessFactor, 0.32 + 0.15 * n, max(gold, iron));`);
      };
      return m;
    }
  }
}

// ------------------------------------------------------------------ fog cards (not for ink / pixel)
const FOG_N = 14;
const fogCards = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({
    map: canvasTex(128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    }, true),
    color: style === 'diorama' ? 0xc9d0ee : 0x9fb2c8, transparent: true, opacity: style === 'diorama' ? 0.07 : 0.09, depthWrite: false,
  }),
  FOG_N,
);
fogCards.visible = style !== 'moebius' && style !== 'pixel';
const fogSeed = Array.from({ length: FOG_N }, (_, i) => ({
  x: -13 + ((i * 7.3) % 26), z: -8 + ((i * 5.1) % 16), s: 6 + (i % 4) * 2, y: 0.3 + (i % 3) * 0.25, v: 0.25 + (i % 5) * 0.06,
}));
scene.add(fogCards);

// ------------------------------------------------------------------ depth + normal prepass for line styles
const W = () => renderer.domElement.width, H = () => renderer.domElement.height;
const nd = new THREE.WebGLRenderTarget(W(), H(), { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(W(), H()) });
const normalMat = new THREE.MeshNormalMaterial();
const needPrepass = ['moebius', 'pixel', 'toon', 'pbr'].includes(style);
function prepass() {
  const fv = fogCards.visible;
  fogCards.visible = false;
  scene.overrideMaterial = normalMat;
  renderer.setRenderTarget(nd);
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  renderer.setRenderTarget(null);
  fogCards.visible = fv;
}

const EDGE_COMMON = `
#include <packing>
uniform sampler2D tDiffuse, tDepth, tNormal;
uniform vec2 res;
uniform float cNear, cFar;
varying vec2 vUv;
float ld(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(tDepth, uv).x, cNear, cFar); }
vec3 nn(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }
// relative depth jump and normal change around uv, sampled px pixels away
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
const STYLE_FRAG: Partial<Record<Style, string>> = {
  moebius: `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec2 px = vUv * res;
    vec2 wob = vec2(sin(px.y * 0.07) + 0.6 * sin(px.y * 0.023 + 1.7), cos(px.x * 0.06) + 0.6 * sin(px.x * 0.019)) * 1.3 / res;
    vec2 uv = vUv + wob;
    float ink = max(step(0.04, depthEdge(uv, 2.2)), step(0.7, normalEdge(uv, 2.2)));
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 base = mix(c, vec3(l), 0.12) * 1.1;                       // flatter, slightly desaturated fills
    base = mix(base, vec3(0.93, 0.88, 0.76) * (0.25 + 2.0 * l), 0.12);      // paper tone
    float s = 7.0, h = 0.0;
    if (l < 0.05) h = max(h, step(mod(px.x + px.y, s), 1.1));
    if (l < 0.022) h = max(h, step(mod(px.x - px.y, s), 1.1));
    if (l < 0.008) h = max(h, step(mod(px.y + hash(floor(px / 40.0)) * 3.0, s * 0.8), 1.0));
    vec3 inkC = vec3(0.09, 0.08, 0.12);
    vec3 outC = mix(base, inkC, max(ink, h * 0.8));
    gl_FragColor = vec4(mix(outC, c, isBg(vUv)), 1.0);
  }`,
  pixel: `
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    vec2 o = 1.0 / res; float d = ld(vUv);
    float outl = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 off = i == 0 ? vec2(o.x, 0.0) : i == 1 ? vec2(-o.x, 0.0) : i == 2 ? vec2(0.0, o.y) : vec2(0.0, -o.y);
      outl = max(outl, clamp(((ld(vUv + off) - d) / d - 0.04) * 20.0, 0.0, 1.0));   // neighbour further away: I am the silhouette
    }
    float hi = (1.0 - outl) * step(0.5, normalEdge(vUv, 1.0)) * step(depthEdge(vUv, 1.0), 0.02);
    c = mix(c * (1.0 + 0.45 * hi), c * 0.35, outl);
    gl_FragColor = vec4(mix(c, texture2D(tDiffuse, vUv).rgb, isBg(vUv)), 1.0);
  }`,
  toon: `
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float ink = max(smoothstep(0.035, 0.07, depthEdge(vUv, 1.5)), smoothstep(0.7, 1.1, normalEdge(vUv, 1.5)));
    c = mix(c, c * 0.18 + vec3(0.01, 0.012, 0.03), ink * (1.0 - isBg(vUv)));
    gl_FragColor = vec4(c, 1.0);
  }`,
  pbr: `
  void main() {
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float convex = step(0.55, normalEdge(vUv, 1.0)) * step(depthEdge(vUv, 1.0), 0.03);   // lighten hard edges (bevel read)
    c *= 1.0 + 0.22 * convex * (1.0 - isBg(vUv));
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l), c, 1.12);                                                            // grade: +sat
    c = (c - 0.18) * 1.08 + 0.18;                                                         // +contrast around mid grey
    gl_FragColor = vec4(max(c, 0.0), 1.0);
  }`,
};

const composer = new EffectComposer(renderer);
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(Math.round(innerWidth / PIX), Math.round(innerHeight / PIX));
composer.addPass(new RenderPass(scene, camera));
if (style === 'pbr') {
  const ao = new GTAOPass(scene, camera, W(), H());
  ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1, scale: 1.2 });
  composer.addPass(ao);
}
let stylePass: ShaderPass | null = null;
if (STYLE_FRAG[style]) {
  stylePass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, tDepth: { value: nd.depthTexture }, tNormal: { value: nd.texture },
      res: { value: new THREE.Vector2(W(), H()) }, cNear: { value: camera.near }, cFar: { value: camera.far },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: EDGE_COMMON + STYLE_FRAG[style],
  });
  // ShaderPass clones uniforms and drops render-target textures: assign them after construction
  stylePass.uniforms.tDepth.value = nd.depthTexture;
  stylePass.uniforms.tNormal.value = nd.texture;
  composer.addPass(stylePass);
}
if (style !== 'moebius') composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), style === 'pixel' ? 0.35 : 0.5, 0.45, 0.72));
composer.addPass(new OutputPass());

// ------------------------------------------------------------------ load the vignette
const info = document.getElementById('info')!;
const glb = ['painted', 'pixel'].includes(style) ? 'painted' : 'flat';
new GLTFLoader().load(`/art/out/style_test/vignette_${glb}.glb`, (gltf) => {
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.name.includes('Glow')) {
      const m = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
      m.color.setScalar(style === 'moebius' ? 1.2 : 2.2);
      mesh.material = m;
    } else if (mesh.name === 'Water') {
      mesh.material = style === 'pbr'
        ? new THREE.MeshStandardMaterial({ color: 0x1c3a46, roughness: 0.08, metalness: 0.0 })
        : new THREE.MeshLambertMaterial({ color: style === 'moebius' ? 0x7fa3b0 : style === 'diorama' ? 0x5f86b0 : 0x24414c });
      mesh.receiveShadow = true;
    } else {
      mesh.material = surfaceFor(mesh);
      mesh.castShadow = mesh.receiveShadow = true;
    }
  });
  scene.add(gltf.scene);
  const glow = gltf.scene.getObjectByName('Glow') as THREE.Mesh;
  const pos = glow.geometry.getAttribute('position');
  const seen: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(glow.matrixWorld);
    if (v.y > 0.4 && seen.every((s) => s.distanceTo(v) > 2.5)) seen.push(v.clone());
  }
  if (style !== 'moebius') for (const s of seen.slice(0, 8)) {
    const L = new THREE.PointLight(0xffb26a, 4, 6, 1.8);
    L.position.copy(s).add(new THREE.Vector3(0, 0.4, 0));
    scene.add(L);
  }
  info.textContent = `${STYLES.indexOf(style) + 1}. ${style}   view=${view}`;
  requestAnimationFrame(() => requestAnimationFrame(() => { (window as any).__ready = true; }));
});

// ------------------------------------------------------------------ loop
const m4 = new THREE.Matrix4();
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = q.has('t') ? Number(q.get('t')) : clock.getElapsedTime();
  fogSeed.forEach((f, i) => {
    m4.makeScale(f.s, 1, f.s * 0.6).setPosition(((f.x + t * f.v + 13) % 26) - 13, f.y, f.z);
    fogCards.setMatrixAt(i, m4);
  });
  fogCards.instanceMatrix.needsUpdate = true;
  if (needPrepass) prepass();
  composer.render();
});
