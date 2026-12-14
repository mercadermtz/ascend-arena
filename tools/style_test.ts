// Style test viewer (ascend-arena-50z.6). Not part of the game.
//   ?style=flat     today's look: per-face flat colours, MeshStandard, flat shading
//   ?style=painted  AO + height/moonlight baked into vertex colours, 3-step toon ramp, hero outline
//   ?view=game|close
// Loads art/out/style_test/vignette_<flat|painted>.glb built by art/style_test/build_vignette.py.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const q = new URLSearchParams(location.search);
const style = q.get('style') === 'flat' ? 'flat' : 'painted';
const view = q.get('view') ?? 'game';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const BG = 0x18222e;
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG);
scene.fog = new THREE.Fog(BG, 30, 70);

const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.3, 300);
const OFF = new THREE.Vector3(0, 27, 17.5).normalize();
const [target, dist] = view === 'close'
  ? [new THREE.Vector3(-1.4, 0.7, 0.9), 9]
  : [new THREE.Vector3(0.5, 0, -0.5), 32.2];
camera.position.copy(target).addScaledVector(OFF, dist);
camera.lookAt(target);

// moonlight key + cool sky fill + warm camera-side bounce
const hemi = new THREE.HemisphereLight(0x6f86b8, 0x3a3a30, style === 'painted' ? 1.25 : 1.0);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0xc9d6ff, 2.0);
moon.position.set(-38, 28, -16);
moon.castShadow = true;
moon.shadow.mapSize.set(2048, 2048);
Object.assign(moon.shadow.camera, { left: -18, right: 18, top: 14, bottom: -14, near: 1, far: 120 });
moon.shadow.bias = -0.0006;
moon.shadow.normalBias = 0.03;
scene.add(moon);
const fill = new THREE.DirectionalLight(0xffe2c4, 0.25);
fill.position.set(0, 20, 30);
scene.add(fill);

// marsh under the slab
const marsh = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ color: 0x1d2a2c }));
marsh.rotation.x = -Math.PI / 2;
marsh.position.y = -1.0;
scene.add(marsh);

function toonRamp(): THREE.DataTexture {
  const d = new Uint8Array([95, 95, 95, 255, 175, 175, 175, 255, 225, 225, 225, 255, 255, 255, 255, 255]);
  const t = new THREE.DataTexture(d, 4, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

function fogCardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// low-lying fog: a handful of drifting cards (one InstancedMesh = one draw)
const FOG_N = 14;
const fog = new THREE.InstancedMesh(
  new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ map: fogCardTexture(), color: 0x9fb2c8, transparent: true, opacity: 0.09, depthWrite: false, fog: false }),
  FOG_N,
);
const fogSeed = Array.from({ length: FOG_N }, (_, i) => ({
  x: -13 + ((i * 7.3) % 26), z: -8 + ((i * 5.1) % 16), s: 6 + (i % 4) * 2, y: 0.3 + (i % 3) * 0.25, v: 0.25 + (i % 5) * 0.06,
}));
scene.add(fog);
const m4 = new THREE.Matrix4();

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.45, 0.72));
composer.addPass(new OutputPass());

const ramp = toonRamp();
function surface(): THREE.Material {
  return style === 'painted'
    ? new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: ramp })
    : new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
}

function outline(mesh: THREE.Mesh, color: number, w: number): THREE.Mesh {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normal * ${w.toFixed(3)};`);
  };
  const o = new THREE.Mesh(mesh.geometry, m);
  o.position.copy(mesh.position); o.quaternion.copy(mesh.quaternion); o.scale.copy(mesh.scale);
  return o;
}

const info = document.getElementById('info')!;
new GLTFLoader().load(`/art/out/style_test/vignette_${style}.glb`, (gltf) => {
  const extra: THREE.Object3D[] = [];
  let draws = 0;
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const name = mesh.name;
    if (name.includes('Glow')) {
      mesh.material = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });
      (mesh.material as THREE.MeshBasicMaterial).color.setScalar(2.2); // push past the bloom threshold
    } else if (name === 'Water') {
      mesh.material = new THREE.MeshStandardMaterial({ color: 0x24414c, roughness: 0.15, metalness: 0.4 });
      mesh.receiveShadow = true;
    } else {
      mesh.material = surface();
      mesh.castShadow = mesh.receiveShadow = true;
      if (name === 'Hero' && style === 'painted') extra.push(outline(mesh, 0x16305e, 0.035));
    }
    draws++;
  });
  scene.add(gltf.scene, ...extra);
  draws += extra.length;

  // warm point lights at each flame cluster (from the Glow mesh)
  const glow = gltf.scene.getObjectByName('Glow') as THREE.Mesh;
  const pos = glow.geometry.getAttribute('position');
  const seen: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(glow.matrixWorld);
    if (v.y > 0.4 && seen.every((s) => s.distanceTo(v) > 2.5)) seen.push(v.clone());
  }
  for (const s of seen.slice(0, 8)) {
    const L = new THREE.PointLight(0xffb26a, 4, 6, 1.8);
    L.position.copy(s).add(new THREE.Vector3(0, 0.4, 0));
    scene.add(L);
  }
  info.textContent = `style=${style}  view=${view}  meshes=${draws}  lights=${seen.slice(0, 8).length}+3  (art/out/style_test)`;
  (window as any).__ready = true;
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const t = q.has('t') ? Number(q.get('t')) : clock.getElapsedTime();
  fogSeed.forEach((f, i) => {
    m4.makeScale(f.s, 1, f.s * 0.6).setPosition(((f.x + t * f.v + 13) % 26) - 13, f.y, f.z);
    fog.setMatrixAt(i, m4);
  });
  fog.instanceMatrix.needsUpdate = true;
  composer.render();
});
