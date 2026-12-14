// Sky dome + layered mist mountains (critic baseline #7: grey, washed-out title and far view).
// One gradient dome and three rings of low-poly peaks, each ring a single merged mesh with vertex
// colours fading toward the horizon mist. Everything is unlit, fog-free and drawn behind the map.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TOP = new THREE.Color(0x2c4a78); // pdm.97: deeper dusk zenith (title sky S 21.6 vs map 94)
const HORIZON = new THREE.Color(0xf3d9a6);
const MIST = new THREE.Color(0xcfe0e6);

function dome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(480, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTop: { value: TOP }, uHorizon: { value: HORIZON } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uTop, uHorizon; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 c = mix(uHorizon, uTop, pow(smoothstep(-0.02, 0.55, h), 0.8));
        // soft warm band just above the horizon
        c += vec3(0.10, 0.06, 0.02) * (1.0 - smoothstep(0.0, 0.12, abs(h - 0.03)));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.name = 'sky-dome';
  m.renderOrder = -10;
  m.frustumCulled = false;
  return m;
}

/** one ring of peaks: n cones with jittered height, coloured from mist (base) to the layer tint (top) */
function ridge(radius: number, n: number, hMin: number, hMax: number, tint: THREE.Color, seed: number): THREE.BufferGeometry {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.12;
    const h = hMin + rnd() * (hMax - hMin);
    const w = h * (1.5 + rnd() * 0.8); // pdm.137: 46% sky gaps, peaks read as cut-out cones
    const g = new THREE.ConeGeometry(w, h, 5 + Math.floor(rnd() * 3), 1).toNonIndexed();
    g.rotateY(rnd() * 3);
    g.translate(Math.cos(a) * radius, h / 2 - 12, Math.sin(a) * radius);
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let v = 0; v < pos.count; v++) {
      const t = THREE.MathUtils.clamp((pos.getY(v) + 12) / h, 0, 1);
      c.copy(MIST).lerp(tint, Math.pow(t, 0.7));
      col[v * 3] = c.r; col[v * 3 + 1] = c.g; col[v * 3 + 2] = c.b;
    }
    { // pdm.121: unlit ridges had no face shading (lit/shade faces 1.15:1, read as paper cut-outs): bake a sun term per face
      const L = new THREE.Vector3(-38, 40, -16).normalize(), a0 = new THREE.Vector3(), b0 = new THREE.Vector3(), c0 = new THREE.Vector3(), nn = new THREE.Vector3();
      for (let f = 0; f < pos.count; f += 3) {
        a0.fromBufferAttribute(pos, f); b0.fromBufferAttribute(pos, f + 1); c0.fromBufferAttribute(pos, f + 2);
        nn.subVectors(c0, b0).cross(a0.sub(b0)).normalize();
        const k = 0.55 + 0.45 * Math.max(0, nn.dot(L)); // r1: .72 floor left ratio 1.26-1.39
        for (let q = f; q < f + 3; q++) { col[q * 3] *= k; col[q * 3 + 1] *= k; col[q * 3 + 2] *= k; }
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    parts.push(g);
  }
  return mergeGeometries(parts)!;
}

export function buildSky(scene: THREE.Scene): THREE.Group {
  const g = new THREE.Group();
  g.name = 'sky';
  g.add(dome());
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: true });
  const layers: [number, number, number, number, number, number][] = [
    // radius, count, min h, max h, tint, seed
    [455, 48, 20, 35, 0xc9a98a, 11], // pdm.97: peaks crossed the title's top edge (no summits); warm dusk far ring
    [400, 40, 14, 26, 0x8f8ea6, 23],
    [345, 34, 9, 18, 0x5b6f8a, 37], // critic r3: navy near ring read in front of the haze
  ];
  for (const [r, n, h0, h1, tint, seed] of layers) {
    const m = new THREE.Mesh(ridge(r, n, h0, h1, new THREE.Color(tint), seed), mat);
    m.renderOrder = -9;
    m.frustumCulled = false;
    g.add(m);
  }
  scene.add(g);
  return g;
}
