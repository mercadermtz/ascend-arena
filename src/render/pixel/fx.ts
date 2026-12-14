// Pixel effects for ?look=pixel (50z.17): the codeart2d effects (art/style_test/fx_v2.json, baked by ASF fx_build,
// packed into public/pixel/fx.png) played on game events that involve pixel units. They draw alongside the
// regular vfx.ts effects; nothing here changes the 3D look.
//
// A fixed pool of billboards sharing one atlas and one shader program ('pixel-fx'): the frame is a uniform rect,
// so a frame change never touches the texture, and the pool never allocates after construction.
import * as THREE from 'three';
import type { GameEvent, Unit } from '../../game/types';
import { pixelCam, pixelCharOf, PIXEL_LOOK } from './sprites';

interface WorldLike { get(id: number): Unit | undefined }
interface FxClip { frames: number[]; ms: number[]; total: number; loop: boolean }
interface FxAtlas { w: number; h: number; frames: number[][]; clips: Record<string, FxClip>; tex: THREE.Texture }

const POOL = 40;
const PX = 0.03;            // metres per effect pixel, close to the heroes' 0.029
const S = 144, AX = 72, AY = 108;
// per character: the effect its hits make on the target and how high (effect px above the feet)
const HIT_FX: Record<string, [string, number]> = { swordswoman: ['slash', 30], knight: ['mace_hit', 0], mage: ['bolt_hit', 48], hua: ['arrow_hit', 45], minion: ['hit', 30] };
// ranged basics that fly: the projectile effect and its height
const PROJ_FX: Record<string, [string, number]> = { mage: ['bolt', 50], hua: ['arrow', 46] };
const BOLT_TIME = 0.28;     // seconds a projectile flies

const FRAG_HEAD = 'uniform vec4 uRect; uniform float uFlip;\n';
const FRAG_MAP = `
  vec2 pUv = vec2(uFlip > 0.5 ? 1.0 - vMapUv.x : vMapUv.x, vMapUv.y);
  vec4 sampledDiffuseColor = texture2D(map, uRect.xy + pUv * uRect.zw);
  diffuseColor *= sampledDiffuseColor;`;

interface Slot {
  sp: THREE.Sprite; mat: THREE.SpriteMaterial; rect: THREE.Vector4; flip: { value: number };
  clip: FxClip | null; t: number; dy: number;
  // projectile: flies from (x0, z0) to the target unit (or its last known spot) over `fly` seconds
  fly: number; x0: number; z0: number; tgt: number; tx: number; tz: number;
}

export class PixelFx {
  root = new THREE.Group();
  private atlas: FxAtlas | null = null;
  private slots: Slot[] = [];
  private next = 0;
  private lastBy = new Map<number, number>(); // unit id -> time of its last effect (rate limit)
  private time = 0;
  private warm = 0; // frames left of the load-time warm-up draw (rule 6: no first-use shader compile mid-match)

  constructor() {
    this.root.name = 'pixel-fx';
    if (!PIXEL_LOOK) return;
    void (async () => {
      const meta = await (await fetch('/pixel/fx.json')).json() as Omit<FxAtlas, 'tex'>;
      const tex = await new THREE.TextureLoader().loadAsync('/pixel/fx.png');
      tex.magFilter = tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      for (const k in meta.clips) { const c = meta.clips[k]; c.total = c.ms.reduce((a, b) => a + b, 0); }
      this.atlas = { ...meta, tex };
      for (let i = 0; i < POOL; i++) {
        const rect = { value: new THREE.Vector4() }, flip = { value: 0 };
        const mat = new THREE.SpriteMaterial({ map: tex, alphaTest: 0.5, transparent: true, depthWrite: false, fog: false });
        mat.color.setScalar(1.7); // over the bloom threshold: effects glow, sprites and scenery do not
        mat.onBeforeCompile = (sh) => {
          sh.uniforms.uRect = rect; sh.uniforms.uFlip = flip;
          sh.fragmentShader = FRAG_HEAD + sh.fragmentShader.replace('#include <map_fragment>', FRAG_MAP);
        };
        mat.customProgramCacheKey = () => 'pixel-fx';
        const sp = new THREE.Sprite(mat);
        sp.scale.set(S * PX, S * PX, 1);
        sp.renderOrder = 6;
        sp.visible = false;
        sp.frustumCulled = false;
        this.root.add(sp);
        this.slots.push({ sp, mat, rect: rect.value, flip, clip: null, t: 0, dy: 0, fly: 0, x0: 0, z0: 0, tgt: -1, tx: 0, tz: 0 });
      }
      // draw one slot for two frames with an empty rect (samples a transparent corner): compiles 'pixel-fx' now
      this.slots[0].sp.visible = true;
      this.warm = 2;
    })();
  }

  private play(name: string, x: number, z: number, dy: number, flip: boolean): Slot | null {
    const a = this.atlas;
    const c = a?.clips[name];
    if (!a || !c) return null;
    const s = this.slots[this.next];
    this.next = (this.next + 1) % POOL; // the oldest effect gives way when all are busy
    s.clip = c; s.t = 0; s.dy = dy; s.fly = 0; s.tgt = -1;
    s.flip.value = flip ? 1 : 0;
    s.sp.position.set(x, 0, z);
    s.sp.center.set(flip ? 1 - AX / S : AX / S, 1 - (AY + dy) / S);
    s.sp.visible = true;
    this.frame(s);
    return s;
  }

  /** true when, seen from the camera, b lies to the left of a (effects drawn facing right get mirrored) */
  private leftOf(ax: number, az: number, bx: number, bz: number): boolean {
    const cam = pixelCam();
    if (!cam) return bx < ax;
    const e = cam.matrixWorld.elements; // column 0 = camera right
    return (bx - ax) * e[0] + (bz - az) * e[2] < 0;
  }

  private ready(id: number, gap: number): boolean {
    const last = this.lastBy.get(id);
    if (last !== undefined && this.time - last < gap) return false;
    this.lastBy.set(id, this.time);
    return true;
  }

  handle(e: GameEvent, w: WorldLike) {
    if (!this.atlas) return;
    if (e.t === 'damage') {
      const src = w.get(e.source), tgt = w.get(e.target);
      const sc = src ? pixelCharOf(src) : null, tc = tgt ? pixelCharOf(tgt) : null;
      if (sc && src && HIT_FX[sc]) {
        if (!this.ready(src.id, 0.15)) return;
        const [fx, dy] = HIT_FX[sc];
        this.play(fx, e.x, e.z, dy, this.leftOf(src.x, src.z, e.x, e.z));
      } else if (tc && tgt) {
        if (!this.ready(tgt.id, 0.2)) return;
        this.play('hit', e.x, e.z, 30, src ? this.leftOf(src.x, src.z, e.x, e.z) : false);
      }
    } else if (e.t === 'basic' && e.ranged) {
      const src = w.get(e.unit), tgt = w.get(e.target);
      const pc = src ? pixelCharOf(src) : null, pf = pc ? PROJ_FX[pc] : undefined;
      if (!src || !tgt || !pf) return;
      const s = this.play(pf[0], src.x, src.z, pf[1], this.leftOf(src.x, src.z, tgt.x, tgt.z));
      if (s) { s.fly = BOLT_TIME; s.x0 = src.x; s.z0 = src.z; s.tgt = tgt.id; s.tx = tgt.x; s.tz = tgt.z; }
    } else if (e.t === 'cast') {
      const u = w.get(e.unit), c = u ? pixelCharOf(u) : null;
      if (!c || c === 'minion') return;
      if (c === 'knight') this.play('guard', e.x, e.z, 9, false);
      else this.play('cast', e.x, e.z, 0, false);
    } else if (e.t === 'death') {
      const u = w.get(e.unit);
      if (u && pixelCharOf(u)) this.play('poof', e.x, e.z, 0, false);
    }
  }

  private frame(s: Slot) {
    const a = this.atlas!, c = s.clip!;
    let ms = s.t * 1000, i = 0;
    if (c.loop) ms %= c.total;
    while (i < c.ms.length - 1 && ms >= c.ms[i]) { ms -= c.ms[i]; i++; }
    const r = a.frames[c.frames[i]];
    s.rect.set(r[0] / a.w, 1 - (r[1] + r[3]) / a.h, r[2] / a.w, r[3] / a.h);
  }

  update(dt: number, w: WorldLike | null, scene: THREE.Scene) {
    if (!PIXEL_LOOK) return;
    if (!this.root.parent) scene.add(this.root);
    this.time += dt;
    if (this.warm > 0 && --this.warm === 0 && !this.slots[0].clip) this.slots[0].sp.visible = false;
    for (const s of this.slots) {
      if (!s.clip) continue;
      s.t += dt;
      const life = s.fly > 0 ? s.fly : s.clip.total / 1000;
      if (s.t >= life) {
        s.clip = null; s.sp.visible = false;
        continue;
      }
      if (s.fly > 0) {
        const t = w ? w.get(s.tgt) : undefined;
        if (t && t.alive) { s.tx = t.x; s.tz = t.z; }
        const k = s.t / s.fly;
        s.sp.position.set(s.x0 + (s.tx - s.x0) * k, 0, s.z0 + (s.tz - s.z0) * k);
      }
      this.frame(s);
    }
  }
}
