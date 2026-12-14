// Blender-built GLB models (art/build_<name>.py -> public/models/<name>.glb).
// Loaded once at startup; builders clone them and fall back to procedural geometry when a
// model is missing or `?procedural=1` is in the URL.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const MODEL_NAMES = ['pagoda', 'core', 'lantern', 'gate', 'bridge', 'rocks'] as const;
export type ModelName = (typeof MODEL_NAMES)[number];

const cache = new Map<ModelName, THREE.Object3D>();
// pdm.157: every load settled (loaded or failed), with no timeout; see modelsSettled()
let settled: Promise<void> | null = null;

export async function preloadModels(timeoutMs = 8000): Promise<void> {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('procedural')) { settled = Promise.resolve(); return; }
  const loader = new GLTFLoader();
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? './';
  const one = async (name: ModelName) => {
    try {
      const gltf = await loader.loadAsync(`${base}models/${name}.glb`);
      cache.set(name, gltf.scene);
    } catch (e) {
      console.warn(`[assets] ${name}.glb not loaded, using procedural model`, e);
    }
  };
  settled = Promise.all(MODEL_NAMES.map(one)).then(() => undefined);
  const timeout = new Promise<void>((r) => setTimeout(r, timeoutMs));
  await Promise.race([settled, timeout]);
}

/**
 * Resolves once every model load has finished or failed, however long that takes. preloadModels' timeout
 * only gates the loading screen; anything that swaps procedural props for GLBs must wait on this instead,
 * or a slow device keeps the fallback props for the whole match (pdm.157).
 */
export function modelsSettled(): Promise<void> {
  return settled ?? Promise.resolve();
}

/** A fresh copy of a loaded model (geometry shared, materials left for the caller to replace). */
export function modelClone(name: ModelName): THREE.Object3D | null {
  const src = cache.get(name);
  return src ? src.clone(true) : null;
}

/** Test hook: register a model without loading a file. */
export function registerModel(name: ModelName, obj: THREE.Object3D) {
  cache.set(name, obj);
}

/**
 * Materials kept alive only to hold their shader programs. three.js frees a program when the last
 * material using it is disposed, so a unit type whose views all die (a minion wave, an effect)
 * loses its program and recompiles it, with a hitch, on the next spawn. A never-disposed clone
 * per program keeps it cached for the whole session. Clones are tiny: no geometry, no textures
 * of their own (maps are shared references).
 */
const pinned = new Map<string, THREE.Material>();

/** Material.clone() drops onBeforeCompile / customProgramCacheKey; a pin must compile the same program */
function withHooks(c: THREE.Material, src: THREE.Material): THREE.Material {
  c.onBeforeCompile = src.onBeforeCompile;
  c.customProgramCacheKey = src.customProgramCacheKey;
  return c;
}

function pinKey(m: THREE.Material, o: THREE.Object3D): string {
  const a = m as THREE.Material & Record<string, unknown>;
  const me = o as THREE.Mesh & { isInstancedMesh?: boolean; isSkinnedMesh?: boolean };
  const g = me.geometry as THREE.BufferGeometry | undefined;
  // object-side inputs to the program key: instancing, skinning, shadows, colour attribute
  const obj = [!!me.isInstancedMesh, !!me.isSkinnedMesh, o.receiveShadow, !!g?.attributes.color, !!g?.morphAttributes.position];
  return [...obj, m.type, m.transparent, m.side, m.blending, m.depthWrite, m.alphaTest, a.flatShading, a.vertexColors,
    !!a.map, !!a.emissiveMap, !!a.alphaMap, !!a.envMap /* env variant is its own program (scene applyEnv) */, a.fog, m.customProgramCacheKey?.()].join('|');
}

/** Number of programs pinned so far (for tests and the perf probe). */
export function pinnedCount(): number {
  return pinned.size;
}

/**
 * Compile every model's shaders before the match starts (docs/THREEJS.md rule 6) and keep them.
 * three.js compiles a program the first time it draws it, so the first boss, beast or skill of a
 * match hitches. Pass the live renderer, scene and camera and one root per model or effect; each
 * mesh is compiled with a pinned clone of its material, so disposing the roots afterwards (or the
 * last unit of a kind dying) no longer frees the program. Roots are left as they came in.
 */
export async function warmupShaders(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  roots: THREE.Object3D[],
): Promise<{ before: number; after: number; pinned: number }> {
  const before = renderer.info.programs?.length ?? 0;
  const holder = new THREE.Group();
  holder.name = 'shader-warmup';
  const fadeTwins: [THREE.Mesh, THREE.Material][] = [];
  const restore: [THREE.Mesh, THREE.Material | THREE.Material[], boolean, boolean][] = [];
  const parents: [THREE.Object3D, THREE.Object3D | null][] = [];
  for (const r of roots) {
    r.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh && !(o as THREE.Points).isPoints && !(o as THREE.Line).isLine && !(o as THREE.Sprite).isSprite) return;
      restore.push([me, me.material, me.visible, me.frustumCulled]);
      const swap = (m: THREE.Material) => {
        const k = pinKey(m, me);
        let c = pinned.get(k);
        if (!c) { c = withHooks(m.clone(), m); c.name = `pin:${k}`; pinned.set(k, c); }
        // units fade out on death by turning their materials transparent: a separate shader
        // variant, so pin that one too (compiled below on the same object)
        if (!m.transparent) {
          const kt = pinKey(Object.assign(m.clone(), { transparent: true }), me);
          if (!pinned.has(kt)) {
            const t = withHooks(m.clone(), m);
            t.transparent = true;
            t.depthWrite = false;
            t.name = `pin:${kt}`;
            pinned.set(kt, t);
            fadeTwins.push([me, t]);
          }
        }
        return c;
      };
      me.material = Array.isArray(me.material) ? me.material.map(swap) : swap(me.material);
      me.visible = true;
      me.frustumCulled = false;
    });
    parents.push([r, r.parent]);
    holder.add(r);
  }
  scene.add(holder);
  try {
    await renderer.compileAsync(scene, camera);
    // second pass: the transparent (death fade) twins, on the same objects
    for (const [me, t] of fadeTwins) me.material = t;
    if (fadeTwins.length) await renderer.compileAsync(scene, camera);
  } finally {
    scene.remove(holder);
    for (const [me, m, vis, fc] of restore) { me.material = m; me.visible = vis; me.frustumCulled = fc; }
    for (const [r, p] of parents) { if (p) p.add(r); else holder.remove(r); }
  }
  return { before, after: renderer.info.programs?.length ?? 0, pinned: pinned.size };
}
