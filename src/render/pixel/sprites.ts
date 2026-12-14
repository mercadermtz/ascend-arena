// Pixel HD-2D look (epic ascend-arena-50z, v11): heroes and minions as pixel-art billboards instead of 3D rigs.
// Opt-in with ?look=pixel. The art and its animation sets come from art/style_test (Seedance clips cut onto the
// sprite grid by ASF pixel_motion), packed into public/pixel/<char>_<team>.png by art/style_test/pack_pixel_atlas.py.
//
// One draw call per unit: every unit of a character and team shares one atlas texture; the frame is picked with a
// per-material uniform rect, so changing frames never touches the texture. All pixel units share one shader program
// (customProgramCacheKey 'pixel-sprite'). The fragment adds a 1 px sun rim on the lit side and a white hit flash.
import * as THREE from 'three';
import type { Unit } from '../../game/types';
import { OBSTACLES } from '../../game/data';
import type { UnitView } from '../models';

export const PIXEL_LOOK = typeof location !== 'undefined' && new URLSearchParams(location.search).get('look') === 'pixel';

interface Clip { frames: number[]; ms: number[]; total: number; anchor: [number, number]; size: [number, number]; loop: boolean }
interface Atlas { w: number; h: number; frames: number[][]; clips: Record<string, Clip>; tex: THREE.Texture[] }

/** Which pixel character draws a unit; null keeps the 3D model (beasts, bosses, structures). */
export function pixelCharOf(u: Unit): string | null {
  if (!PIXEL_LOOK) return null;
  if (u.kind === 'hero') return u.heroId === 'yun' ? 'swordswoman' : u.heroId === 'lei' ? 'mage' : u.heroId === 'shi' ? 'knight' : u.heroId === 'hua' ? 'hua' : null;
  if (u.kind === 'minion') return 'minion';
  return null;
}
/** World height (m) of each character's idle frame: sets the metres per sprite pixel. */
const HEIGHT: Record<string, number> = { swordswoman: 2.3, mage: 2.6, knight: 2.35, hua: 2.35, minion: 1.5 };
const CHARS = Object.keys(HEIGHT);

const atlases = new Map<string, Atlas>();
let loading: Promise<void> | null = null;
/** Start loading every atlas (idempotent). Views made before it finishes stay hidden until it does. */
export function loadPixelAtlases(): Promise<void> {
  if (!loading) {
    const L = new THREE.TextureLoader();
    loading = Promise.all(CHARS.map(async (c) => {
      const meta = await (await fetch(`/pixel/${c}.json`)).json() as Omit<Atlas, 'tex'>;
      const tex = await Promise.all([0, 1].map(async (t) => {
        const x = await L.loadAsync(`/pixel/${c}_${t}.png`);
        x.magFilter = x.minFilter = THREE.NearestFilter;
        x.generateMipmaps = false;
        x.colorSpace = THREE.SRGBColorSpace;
        return x;
      }));
      for (const k in meta.clips) { const cl = meta.clips[k]; cl.total = cl.ms.reduce((a, b) => a + b, 0); }
      atlases.set(c, { ...meta, tex });
    })).then(() => undefined);
  }
  return loading;
}
if (PIXEL_LOOK) void loadPixelAtlases();

// camera of the last main-pass render (set from onBeforeRender), read next frame for facing: one frame of lag
let CAM: THREE.Camera | null = null;
/** The main camera as last rendered (null before the first pixel unit draws). */
export function pixelCam(): THREE.Camera | null { return CAM; }
const _right = new THREE.Vector3(), _fwd = new THREE.Vector3();
// sun comes from sun.position - target = (-38, 28, -16) in scene.ts: its ground direction, normalised
const SUN_X = -38 / Math.hypot(38, 16), SUN_Z = -16 / Math.hypot(38, 16);
// lantern pillars (map.ts draws a warm pool of radius 2.6 m, colour (1, .62, .25) under each): units near one warm up
// and their rim turns to face it
const LAMPS: ReadonlyArray<readonly [number, number]> = OBSTACLES.filter((o) => o.kind === 'pillar').map((o) => [o.x, o.z] as const);
const LAMP_R = 3.4, SPRITE_LIFT = 1.18;

const FRAG_HEAD = 'uniform vec4 uRect; uniform vec2 uTexel, uRimDir; uniform vec3 uRimCol; uniform float uFlip, uRimAmt, uFlash;\n';
const FRAG_MAP = `
  vec2 pUv = vec2(uFlip > 0.5 ? 1.0 - vMapUv.x : vMapUv.x, vMapUv.y);
  vec2 aUv = uRect.xy + pUv * uRect.zw;
  vec4 sampledDiffuseColor = texture2D(map, aUv);
  diffuseColor *= sampledDiffuseColor;`;
const FRAG_RIM = `outgoingLight = diffuseColor.rgb;
  float rimA = texture2D(map, aUv + uRimDir * uTexel).a, rimB = texture2D(map, aUv + vec2(uRimDir.x, 0.0) * uTexel).a;
  outgoingLight = mix(outgoingLight, uRimCol, (1.0 - step(0.5, min(rimA, rimB))) * uRimAmt);
  outgoingLight = mix(outgoingLight, vec3(2.2), uFlash);`;

// x-ray for heroes behind scenery, as the 3D heroes have (models.ts xrayMaterial): a flat team-coloured silhouette
// drawn only where something is in front (GreaterDepth). The body writes depth at the same spot, so the ghost never
// covers the hero's own visible pixels. One extra draw per hero, like the 3D hull.
const XRAY_TEAM = [0x6fb4e8, 0xff5a5a];
const FRAG_XRAY = `
  vec2 pUv = vec2(uFlip > 0.5 ? 1.0 - vMapUv.x : vMapUv.x, vMapUv.y);
  diffuseColor.a *= step(0.5, texture2D(map, uRect.xy + pUv * uRect.zw).a);`;

class PixelView implements UnitView {
  root = new THREE.Group();
  /** HP-bar anchor: the HUD lifts the bar straight up in world space, which reads shorter on screen than the
   *  camera-facing sprite (by the camera's up.y), so the head top sits at h / up.y */
  get height() { return this.h / (CAM ? Math.max(0.45, CAM.matrixWorld.elements[5]) : 0.65); }
  private h: number;
  private sp: THREE.Sprite;
  private mat: THREE.SpriteMaterial;
  private xr: THREE.Sprite | null = null;
  private atlas: Atlas | null = null;
  private px: number; // metres per sprite pixel
  private u = {
    uRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
    uRimDir: { value: new THREE.Vector2(1, 1) }, uRimCol: { value: new THREE.Color(1.5, 1.32, 1.0) },
    uFlip: { value: 0 }, uRimAmt: { value: 0.35 }, uFlash: { value: 0 },
  };
  private deadT = 0;
  private walkT = 0;
  private lastHp = -1;
  private flashT = 0;
  private wasAlive = true;
  get bodyVisible() { return this.deadT < 2.4; }

  constructor(u: Unit, private char: string) {
    this.h = HEIGHT[char];
    this.px = HEIGHT[char] / 90;
    this.mat = new THREE.SpriteMaterial({ alphaTest: 0.5, transparent: true, depthWrite: true });
    this.mat.color.setScalar(SPRITE_LIFT); // ACES in the output pass darkens the baked shading: lift it back
    const uni = this.u;
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uni);
      sh.fragmentShader = FRAG_HEAD + sh.fragmentShader
        .replace('#include <map_fragment>', FRAG_MAP)
        .replace('outgoingLight = diffuseColor.rgb;', FRAG_RIM);
    };
    this.mat.customProgramCacheKey = () => 'pixel-sprite';
    this.sp = new THREE.Sprite(this.mat);
    this.sp.castShadow = false;
    this.sp.visible = false;
    this.sp.onBeforeRender = (_r, _s, cam) => { if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) CAM = cam; };
    this.root.add(this.sp);
    this.root.userData.pixel = true;
    if (u.kind === 'hero') {
      const xm = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.4, alphaTest: 0.2, fog: false });
      xm.depthFunc = THREE.GreaterDepth;
      xm.color.setHex(XRAY_TEAM[u.team] ?? 0xffffff);
      xm.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, uni);
        sh.fragmentShader = FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FRAG_XRAY);
      };
      xm.customProgramCacheKey = () => 'pixel-xray';
      this.xr = new THREE.Sprite(xm);
      this.xr.renderOrder = 9; // after the body, so its depth is already there
      this.xr.visible = false;
      this.root.add(this.xr);
    }
    const take = () => {
      const a = atlases.get(char)!;
      this.atlas = a;
      this.mat.map = a.tex[u.team === 1 ? 1 : 0];
      this.mat.needsUpdate = true;
      if (this.xr) { const xm = this.xr.material as THREE.SpriteMaterial; xm.map = this.mat.map; xm.needsUpdate = true; }
      this.u.uTexel.value.set(1 / a.w, 1 / a.h);
      const idle = a.clips.idle;
      this.px = HEIGHT[char] / idle.size[1];
      this.sp.visible = true;
    };
    if (atlases.has(char)) take(); else void loadPixelAtlases().then(take);
  }

  private clip(n: string): Clip {
    const c = this.atlas!.clips;
    return c[n] ?? (n === 'cast' ? c.attack : undefined) ?? c.idle;
  }

  update(u: Unit, dt: number, _time: number) {
    if (!this.atlas) return;
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (u.alive && !this.wasAlive) { this.deadT = 0; this.lastHp = -1; }
    this.wasAlive = u.alive;
    if (!u.alive) this.deadT += dt;
    // hit flash on any hp drop: white for 60 ms, then back
    if (this.lastHp >= 0 && u.hp < this.lastHp - 0.5) this.flashT = 0.12;
    this.lastHp = u.hp;
    this.flashT = Math.max(0, this.flashT - dt);
    this.u.uFlash.value = this.flashT > 0.06 ? 0.85 : 0;

    // facing on screen: art faces right; mirror when the unit faces the camera's left
    const fx = Math.cos(u.facing), fz = Math.sin(u.facing);
    let side = 1, toward = 0;
    if (CAM) {
      _right.setFromMatrixColumn(CAM.matrixWorld, 0);
      _fwd.setFromMatrixColumn(CAM.matrixWorld, 2); // points back toward the camera
      const rl = Math.hypot(_right.x, _right.z) || 1, fl = Math.hypot(_fwd.x, _fwd.z) || 1;
      side = (fx * _right.x + fz * _right.z) / rl;
      toward = (fx * _fwd.x + fz * _fwd.z) / fl;   // +1: walking at the camera
    }
    const flip = side < 0;

    // light: the nearest lantern pool tints the sprite warm and owns the rim; otherwise a sun rim on the lit side
    let lf = 0, lx = 0, lz = 0;
    for (const l of LAMPS) {
      const d = Math.hypot(u.x - l[0], u.z - l[1]);
      if (d >= LAMP_R) continue;
      const f = Math.pow(1 - d / LAMP_R, 1.6);
      if (f > lf) { lf = f; lx = l[0] - u.x; lz = l[1] - u.z; }
    }
    const k = 0.45 * lf;
    this.mat.color.setRGB(SPRITE_LIFT * (1 + k), SPRITE_LIFT * (1 + 0.62 * k), SPRITE_LIFT * (1 + 0.25 * k));
    const rl = Math.hypot(_right.x, _right.z) || 1;
    const lit = lf > 0.15 ? (lx * _right.x + lz * _right.z) / (rl * (Math.hypot(lx, lz) || 1)) : (SUN_X * _right.x + SUN_Z * _right.z) / rl;
    this.u.uRimDir.value.set(Math.abs(lit) < 0.25 ? 0 : Math.sign(lit) * (flip ? -1 : 1), 1);
    if (lf > 0.15) { this.u.uRimCol.value.setRGB(1.9, 1.25, 0.6); this.u.uRimAmt.value = 0.35 + 0.4 * lf; }
    else { this.u.uRimCol.value.setRGB(1.5, 1.32, 1.0); this.u.uRimAmt.value = 0.35; }

    // state -> clip and clip time (ms)
    let name = 'idle', ms = 0;
    if (!u.alive) { name = 'defeat'; ms = this.deadT * 1000; }
    else if (u.anim === 'attack') {
      name = 'attack';
      const c = this.clip(name), period = 1 / Math.max(0.2, u.stats.atkSpeed);
      ms = u.animT * 1000 * Math.max(1, c.total / 1000 / (0.85 * period));
    } else if (u.anim === 'cast' || u.anim === 'ult') { name = 'cast'; ms = u.animT * 1000 * 1.15; }
    else if (u.anim === 'run' || u.anim === 'dodge') {
      name = toward > 0.72 ? 'walkF' : toward < -0.72 ? 'walkB' : 'walk';
      this.walkT += dt * Math.max(0.6, u.stats.moveSpeed / 4.2) * (u.anim === 'dodge' ? 1.8 : 1);
      ms = this.walkT * 1000;
    } else { this.walkT += dt; ms = this.walkT * 1000; }
    const c = this.clip(name);
    if (c.loop) ms %= c.total;
    let i = 0;
    while (i < c.ms.length - 1 && ms >= c.ms[i]) { ms -= c.ms[i]; i++; }
    const r = this.atlas.frames[c.frames[i]], W = this.atlas.w, H = this.atlas.h;
    this.u.uRect.value.set(r[0] / W, 1 - (r[1] + r[3]) / H, r[2] / W, r[3] / H);
    this.u.uFlip.value = flip ? 1 : 0;
    this.sp.scale.set(c.size[0] * this.px, c.size[1] * this.px, 1);
    const ax = c.anchor[0] / c.size[0];
    this.sp.center.set(flip ? 1 - ax : ax, 1 - c.anchor[1] / c.size[1]);
    // the corpse lies still, then fades
    this.mat.opacity = u.alive ? 1 : 1 - Math.min(1, Math.max(0, (this.deadT - 1.6) / 0.8));
    this.sp.visible = this.bodyVisible;
    if (this.xr) {
      this.xr.scale.copy(this.sp.scale);
      this.xr.center.copy(this.sp.center);
      this.xr.visible = u.alive;
    }
  }

  dispose() {
    this.root.removeFromParent();
    if (this.xr) (this.xr.material as THREE.Material).dispose();
    this.mat.dispose(); // atlases stay: shared by every unit of that character
  }
}

/** A pixel billboard view for this unit, or null when it keeps its 3D model. */
export function createPixelView(u: Unit): UnitView | null {
  const c = pixelCharOf(u);
  return c ? new PixelView(u, c) : null;
}
