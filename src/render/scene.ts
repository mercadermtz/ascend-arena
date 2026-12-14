import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { buildSky } from './sky';
import { Governor, levelsFor, type GovLevel } from './governor';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { HEROES } from '../game/data';
import type { GameEvent, HeroId, Unit } from '../game/types';
import type { World } from '../game/world';
import { warmupShaders } from './assets';
import { buildMap, occluderUniforms, type MapView } from './map';
import { createUnitView, setEdgeCam, setLowTier, type UnitView } from './models';
import { createPixelView } from './pixel/sprites';
import { PixelFx } from './pixel/fx';
import { Vfx, vfxWarmupSamples } from './vfx';

export type Quality = 'high' | 'low';

/** Minimal stand-in unit for previews and shader warmup (never enters the sim). */
/** Display-space colour grade after tone mapping (docs/THREEJS.md rule 7): split tone (cool
 * shadows, warm highlights), +6% saturation, soft vignette. Cheap: one full-screen pass. */
const FLASH_ALLY = new THREE.Color(0x6fb6ff), FLASH_ENEMY = new THREE.Color(0xff5a4a);
// pdm.64 r1: light-space axes for texel snapping (sun direction from position (-30,50,-18) toward the target)
const SUN_DIR = new THREE.Vector3(38, -28, 16).normalize(); // pdm.144: lower late-afternoon sun (was 40 high: flat noon) // pdm.118: matches the sun offset
const SUN_R = new THREE.Vector3().crossVectors(SUN_DIR, new THREE.Vector3(0, 1, 0)).normalize();
const SUN_U = new THREE.Vector3().crossVectors(SUN_R, SUN_DIR).normalize();
const FOG_TOP = new THREE.Vector2(0, 1); // pdm.158: top-centre of the screen in NDC
const FOG_COL = 0xe3d2b7; // pdm.152 r1: 0xeadfcb milky, 0xdcc6a4 heavy. Low mixes it before tone mapping too (pdm.160, AA_FOG_LINEAR)
const GROUND_PLANE = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
// pdm.154: one grade for both tiers. High runs it as the post pass below; low has no post chain and appends it
// to every opaque material's colorspace chunk (scene constructor). aa-prefixed names so it can sit inside any main().
const GRADE_CORE = `
      float aaL = dot(aaC, vec3(0.2126, 0.7152, 0.0722));
      aaC += vec3(-0.012, 0.004, 0.022) * (1.0 - smoothstep(0.0, 0.45, aaL));   // teal shadows
      aaC += vec3(0.022, 0.010, -0.014) * smoothstep(0.5, 1.0, aaL);            // warm highlights
      // +6% saturation except on greens (critic r3 #5: grass was already chartreuse)
      float aaG = smoothstep(0.03, 0.10, aaC.g - max(aaC.r, aaC.b)); // r2: (.05,.12) pushed grass yellow (hue<75 share 1% -> 57% close) // pdm.114: shaded paving half-counted as grass
      aaC = mix(vec3(aaL), aaC, mix(1.10, 1.03, aaG)); // pdm.63 r2: cool sky fill desaturated sunlit areas
      aaC += vec3(-0.05, 0.0, 0.08) * (1.0 - smoothstep(0.20, 0.45, aaL)) * aaG; // pdm.151: cool complement to the warm low sun // pdm.63 r1: shadowed greens go teal, not green-black
      aaC += vec3(-0.05, -0.02, 0.10) * (1.0 - smoothstep(0.34, 0.68, aaL)) * (1.0 - aaG) * max(smoothstep(0.04, 0.30, aaL), smoothstep(0.02, 0.07, aaC.r - aaC.b)); // pdm.159: fade in from L .04-.30 (a full +.10 B on a L .15 pixel read navy, dais B/R 4.4); r1: warm darks (ochre canopy undersides, trunks) keep it or go olive // pdm.114 r2: shaded paving stayed G-R +7..+10 // r2: stone/path shadows were warmer than lit stone
      // shadow floor (critic r3 #1): lift the darkest tones toward a cool slate instead of black
      // pdm.63: bluer slate + wider range (tree shadows read green-black, L .20-.21, 2.5-3.3:1)
      aaC = mix(aaC, vec3(0.27, 0.29, 0.33), 0.35 * (1.0 - smoothstep(0.06, 0.22, aaL))); // r3: .6/.40 washed every black to L47+ // pdm.85 r2: the grade floor set the shadow ratio (2.6-2.8:1, R 26-38), warmer + stronger lift
      // pdm.63: gentle S-curve for highlight pop (p98 was .65-.79)
      // r3: lift weighted to greens and eased off near-white channels (pale stone clipped, grass missed p98 .82)
      float aaLift = mix(0.10, 0.10, aaG) /* pdm.85 r2: .24 green lift widened lit:shadow */ * (1.0 - 0.6 * smoothstep(0.78, 0.95, max(aaC.r, max(aaC.g, aaC.b))));
      aaC *= 1.0 + aaLift * smoothstep(0.35, 0.80, aaL);
`;
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uVig: { value: 0.21 /* r1/r2: corners .19-.21; r3: .15 lost the focus (1.03) */ }, uFocus: { value: new THREE.Vector2(0.5, 0.5) } } /* pdm.145: vignette centred on the player */ /* pdm.110: .38 x far-ground x far-prop darkening left corners at .58 */, // pdm.107: centre-edge L +8..-2, no pull to the player
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uVig; uniform vec2 uFocus; varying vec2 vUv;
    void main(){
      vec4 t = texture2D(tDiffuse, vUv);
      vec3 aaC = t.rgb;
${GRADE_CORE}
      vec3 c = aaC; float l = aaL;
      vec2 d = vUv - mix(vec2(0.5), uFocus, 0.6); d.x *= 1.2; // pdm.145: pull toward the player, still anchored to the frame
      c *= 1.0 - uVig * smoothstep(0.32, 0.95, length(d));
      c *= 1.0 + 0.06 * (1.0 - smoothstep(0.45, 0.7, l)) * (1.0 - smoothstep(0.0, 0.22, length((vUv - uFocus) * vec2(1.2, 1.0)))); // soft lift around the player
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), t.a);
    }`,
};

function fakeUnit(kind: Unit['kind'], variant: string, heroId?: HeroId, team: 0 | 1 | 2 = 0): Unit {
  const stats = { maxHp: 1, atk: 1, def: 0, moveSpeed: 0, atkRange: 1, atkSpeed: 1, regen: 0, crit: 0, lifesteal: 0, cdr: 0 };
  return {
    id: -1, kind, team, name: '', x: 0, z: 0.5, px: 0, pz: 0.5, facing: Math.PI / 2 - 0.35, radius: 0.9, hp: 1,
    base: stats, stats, alive: true, respawnAt: 0, statuses: [], atkCd: 0, anim: 'idle', animT: 0, animTag: 'a', dash: null,
    lastHitBy: new Map(), heroId, level: 1, xp: 0, gold: 0, kills: 0, deaths: 0, assists: 0, cds: [], items: [], isPlayer: !!heroId,
    homeX: 0, homeZ: 0, campId: -1, targetId: -1, laneIdx: 0, variant, xpValue: 0, goldValue: 0, dmgDealt: 0, dmgTaken: 0,
    beastKills: 0, recallAt: 0,
  } as Unit;
}

export class GameRenderer {
  private pixelFx = new PixelFx();
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  composer: EffectComposer | null = null;
  bloom: UnrealBloomPass | null = null;
  /** frame-time quality governor (pdm.9); `?nogov` turns it off, __game.renderer.governor.level reads it */
  governor: Governor;
  private postOn = true;
  private lastFrameT = 0;
  map: MapView;
  vfx: Vfx;
  sun: THREE.DirectionalLight;
  private gradePass?: ShaderPass; // pdm.145
  private tmpFocus = new THREE.Vector3();
  private fogRay = new THREE.Raycaster(); // pdm.158
  private fogHit = new THREE.Vector3();
  private titleLift?: THREE.Mesh; // pdm.162: low tier, title only
  views = new Map<number, UnitView>();
  pickupViews = new Map<number, THREE.Object3D>();
  camTarget = new THREE.Vector3();
  camPos = new THREE.Vector3();
  camOffset = new THREE.Vector3(0, 27, 17.5);
  zoom = 0.86;
  shake = 0;
  time = 0;
  quality: Quality;
  aim: THREE.Group;
  private aimRing: THREE.Mesh;
  private aimArrow: THREE.Mesh;
  private aimCircle: THREE.Mesh;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private targetRing: THREE.Mesh;
  menuMode = false;
  /** capture determinism (art/shots.js __shots.freeze): pins wind/cloud/river time at 100 and centres the grade vignette */
  captureFreeze = false;
  /** Screenshot / debug hook: hold the camera on a point instead of following the player (art/shots.js). */
  camLock: { x: number; z: number } | null = null;
  private flashes = new Map<number, number>();
  private flashMats = new WeakMap<UnitView, THREE.MeshStandardMaterial[]>();
  hitStop = 0;
  private showcase: { view: UnitView; unit: Unit; t: number } | null = null;
  private showcaseKey: THREE.PointLight | null = null;
  menuAngle = 0;
  /** pdm.45: the title holds one composed angle with a slow sway (was a full 126 s orbit, never a fixed key-art frame) */
  menuBase = 2.36; // road runs up the screen centre into the logo; river crosses low
  menuY = 32;

  private envTex: THREE.Texture | null = null;
  private envTick = 0;
  /** pdm.103: tag shiny standard materials (metal >= .3 or rough <= .5) with the sky env map; matte ground keeps its tuned look */
  private applyEnv(root: THREE.Object3D = this.scene) {
    root.traverse((o) => {
      const me = o as THREE.Mesh; if (!me.isMesh) return;
      for (const m of ([] as THREE.Material[]).concat(me.material)) {
        const sm = m as THREE.MeshStandardMaterial;
        if (!sm.isMeshStandardMaterial || sm.userData.envSet) continue;
        sm.userData.envSet = true;
        if (sm.metalness < 0.3 && sm.roughness > 0.5) continue;
        sm.envMap = this.envTex; sm.envMapIntensity = sm.metalness >= 0.3 ? 1.2 : 0.35; if (sm.metalness >= 0.3) sm.roughness = Math.min(sm.roughness, 0.35); // r3 (.22/1.0) shrank highlights: reverted to r2 sm.needsUpdate = true; // r2: trim sheen 0.10% px
      }
    });
  }

  constructor(canvas: HTMLCanvasElement, quality: Quality) {
    this.quality = quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, /* pdm.41: low renders straight to the canvas, so built-in MSAA is its only AA */ powerPreference: 'high-performance', stencil: true }); // stencil: hero x-ray (pdm.12)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality === 'high' ? 2 : 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // r0.187: Soft was removed (falls back); softness = shadow.radius
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.20; // pdm.144 r1: p95 .65-.71 under the low sun // pdm.118 r1: p98 fell to 170-172 // pdm.63: 1.12 -> 1.04 (sun 2.55 + cool sky fill + highlight lift carry the brightness)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 600);
    setEdgeCam(this.camera);
    this.scene.background = new THREE.Color(0xcfe0e6);
    // critic #7: lighter, cooler, farther fog so the far view keeps its colour; sky dome + mist peaks
    this.scene.fog = new THREE.Fog(FOG_COL, 45, 170); // pdm.63: 95-260 never reached the ~28 m camera: no depth haze
    buildSky(this.scene);
    { // pdm.103: one small sky env map for shiny materials only (gold, lacquer, metal), so they read as different materials
      const tmp = new THREE.Scene(); buildSky(tmp);
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.envTex = pm.fromScene(tmp, 0.04, 1, 700).texture; pm.dispose();
      tmp.traverse((o) => { const me = o as THREE.Mesh; if (me.isMesh) { me.geometry.dispose(); ([] as THREE.Material[]).concat(me.material).forEach((m) => m.dispose()); } });
    }

    // critic #8: warm key, cool and weaker fill -> shadows ~45% darker and blue-tinted, forms read
    // critic r3: 0x9cc4ff/0x4a5a30 @0.75 + sun 2.7 crushed shadows to green-black (3.4:1) and stone to navy
    const hemi = new THREE.HemisphereLight(0x88a4ff /* pdm.151: bluer sky fill, shade read olive (B/R .71-1.04) */, 0x8c8272, 0.66 /* pdm.144 r1: lit:shade 2.1: 1.15 lifted shade, flat */) /* pdm.118 r1: shade went warmer (B/R .79-1.10) */; /* pdm.114: G>R sky turned shaded warm paving olive (G-R +11) */ // pdm.85: warm ground bounce (shadows went green, R~18) // pdm.63 r1: cool sky carries the shadow side (B/R ~1.4) // pdm.63: 0x6a7a70 @0.95 -> lift shaded sides
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xffdcb8 /* r3: 0xffd2a8 kept grass R/G .91;  pdm.144 r1: 0xffc89a turned grass olive (R/G .96) */, 5.9 /* lower sun: ground irradiance x.8, so 3.35 -> 4.4 */) /* pdm.118 r3: fight lit:shade 2.15, p98 175-191 */; // pdm.118: warmer, lower late-morning sun (lit:shade 2.0, p98 169-207) // pdm.63 r2: 2.35 -> 2.55 (sunlit colour was washing toward the sky blue)
    this.sun.position.set(-38, 28, -16);
    this.sun.castShadow = true;
    const sm = quality === 'high' ? 2048 : 1024;
    this.sun.shadow.mapSize.set(sm, sm);
    const sc = this.sun.shadow.camera;
    sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34; sc.near = 1; sc.far = 140;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.intensity = 0.90; // pdm.144 r3: .80 held lit:shade ~2 // pdm.144 // pdm.85 r1: .82 moved the ratio 2.9 -> 2.7 only
    this.sun.shadow.radius = quality === 'high' ? 2.0 : 1.5; // pdm.63: shadows kept 28% of the sun -> lit:shadow ~2:1 (was 2.3-2.8:1, green-black under trees)
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight(0xe0ecff, 0.35); // pdm.63 r1: was warm 0xffe6cc (neutralised the shadows) // warm camera-side fill keeps shaded faces off navy
    fill.position.set(30, 20, 30);
    this.scene.add(fill);

    if (quality === 'low') {
      // pdm.41: the low tier has no grade pass, so its shadows crushed to green-black. Put the grade's
      // shadow floor into every material's final colour-space chunk instead (no extra pass).
      if (!THREE.ShaderChunk.colorspace_fragment.includes('AA_SHADOW_FLOOR')) {
        THREE.ShaderChunk.colorspace_fragment += `
          // AA_SHADOW_FLOOR (pdm.154: the shared grade; opaque materials + AA_GRADE only: the old floor/tints ran in
          // additive quads and laid blue-grey plates behind lantern glows; old lift .12/.24 glared lit grass +6-13%)
          #if defined(OPAQUE) || defined(AA_GRADE)
          { vec3 aaC = gl_FragColor.rgb;
${GRADE_CORE}
            gl_FragColor.rgb = clamp(aaC, 0.0, 1.0); }
          #endif`;
      }
      // pdm.160 (low critic r1 #1): straight to the canvas, three adds fog after tone mapping + sRGB, while high mixes it
      // in the linear RT before ACES: low's top band kept S .37-.42 vs .27-.33. Mix fog before tone mapping here too; on
      // the canvas fogColor arrives in sRGB (getUnlitUniformColorSpace), hence the EOTF. fog_fragment is emptied.
      if (!THREE.ShaderChunk.tonemapping_fragment.includes('AA_FOG_LINEAR')) {
        THREE.ShaderChunk.tonemapping_fragment = `
          // AA_FOG_LINEAR
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              float aaFogF = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
            #else
              float aaFogF = smoothstep( fogNear, fogFar, vFogDepth );
            #endif
            gl_FragColor.rgb = mix( gl_FragColor.rgb, sRGBTransferEOTF( vec4( fogColor, 1.0 ) ).rgb, aaFogF );
          #endif
` + THREE.ShaderChunk.tonemapping_fragment;
        THREE.ShaderChunk.fog_fragment = '// AA_FOG_LINEAR: low tier mixes fog in tonemapping_fragment\n';
      }
      // pdm.162: the title's dusk sky leans on high's bloom (top third L 169 -> 184, S .29 -> .22 with it); low has none,
      // so its peaks read indigo. One screen-space blend toward warm white over the top half stands in for it on the
      // title only (measured +13.7 L / -.076 S vs bloom's +14.5 / -.073). Writes display values: no colour chunks.
      const lift = new THREE.BufferGeometry();
      lift.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      this.titleLift = new THREE.Mesh(lift, new THREE.ShaderMaterial({
        // r1 critic: at z 0 with no depth test it veiled the hero-select busts too (robe S .63 -> .46); at NDC z .99333
        // (120 m) the depth test keeps it on the sky, peaks and far ring only (robe S .631)
        vertexShader: 'varying float vY; void main() { vY = position.y * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.99333, 1.0); }',
        fragmentShader: 'varying float vY; void main() { gl_FragColor = vec4(0.98, 0.92, 0.86, 0.40 * smoothstep(0.60, 0.86, vY)); }', // r1: (.50, 1.0) left the peak bodies 147/.202 vs high 155/.154
        transparent: true, depthTest: true, depthWrite: false,
      }));
      this.titleLift.frustumCulled = false; this.titleLift.renderOrder = 9999; this.titleLift.visible = false;
      this.scene.add(this.titleLift);
      setLowTier(true);
    }
    this.map = buildMap(this.scene, quality, this.renderer);
    this.vfx = new Vfx(this.scene);
    this.vfx.blossoms = this.map.blossoms ?? [];
    this.vfx.lowTier = quality === 'low';

    // aim indicator
    this.aim = new THREE.Group();
    const aimMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.aimRing = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 64).rotateX(-Math.PI / 2), aimMat);
    this.aimArrow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0), aimMat.clone());
    (this.aimArrow.material as THREE.MeshBasicMaterial).opacity = 0.4;
    this.aimCircle = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48).rotateX(-Math.PI / 2), aimMat.clone());
    (this.aimCircle.material as THREE.MeshBasicMaterial).opacity = 0.6;
    this.aim.add(this.aimRing, this.aimArrow, this.aimCircle);
    this.aim.position.y = 0.14;
    this.aim.visible = false;
    this.aim.renderOrder = 5;
    this.scene.add(this.aim);

    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4040, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);

    if (quality === 'high') {
      // MSAA on the composer target: without it, antialias:true does nothing once post is on
      const rt = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType, stencilBuffer: true });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.34, 0.4, 0.72) /* pdm.78 r1: .8 still 0.05%; bright+saturated px .01-.05%: nothing glowed */ /* critic #5: was 0.38, 0.45 (white blowouts) */;
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
      this.gradePass = new ShaderPass(GradeShader); this.composer.addPass(this.gradePass);
    }
    this.governor = new Governor(levelsFor(quality, window.devicePixelRatio || 1), (l) => this.applyLevel(l));
    this.governor.enabled = !new URLSearchParams(location.search).has('nogov');
    this.resize();
  }

  /** apply one governor level: pixel ratio, shadow map size, post on/off */
  applyLevel(l: GovLevel) {
    this.renderer.setPixelRatio(l.pixelRatio);
    this.composer?.setPixelRatio(l.pixelRatio);
    if (this.sun.shadow.mapSize.x !== l.shadowSize) {
      this.sun.shadow.mapSize.set(l.shadowSize, l.shadowSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    // pdm.153: post=false used to drop the whole chain, leaving weak-GPU players an ungraded frame (no shadow floor,
    // teal shade, vignette, player focus; river S .53 -> .25). Keep render + output + grade; shed only the bloom.
    if (this.bloom) this.bloom.enabled = l.post;
    this.postOn = true;
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep a similar horizontal view on portrait / narrow screens
    this.camera.fov = w / h < 1.2 ? 58 : 42;
    this.camera.updateProjectionMatrix();
    this.composer?.setSize(w, h);
    this.vfx.setViewportHeight(h * this.renderer.getPixelRatio());
  }

  /** Mouse -> ground point. */
  screenToGround(clientX: number, clientY: number): THREE.Vector3 | null {
    const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, p) ? p : null;
  }

  worldToScreen(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    out.x = (v.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    out.visible = v.z < 1 && v.x > -1.2 && v.x < 1.2 && v.y > -1.3 && v.y < 1.3;
    return out;
  }

  setAim(show: boolean, px = 0, pz = 0, range = 0, aimType: 'dir' | 'point' | 'self' = 'dir', ax = 0, az = 0, radius = 0, width = 1) {
    this.aim.visible = show;
    if (!show) return;
    this.aim.position.set(px, 0.14, pz);
    this.aimRing.scale.set(range, 1, range);
    const dx = ax - px, dz = az - pz;
    const ang = Math.atan2(dz, dx);
    this.aimArrow.visible = aimType === 'dir';
    this.aimCircle.visible = aimType !== 'dir';
    if (aimType === 'dir') {
      this.aimArrow.scale.set(range, 1, Math.max(0.6, width));
      this.aimArrow.rotation.y = -ang;
    } else if (aimType === 'point') {
      const d = Math.min(range, Math.hypot(dx, dz));
      this.aimCircle.position.set(Math.cos(ang) * d, 0, Math.sin(ang) * d);
      this.aimCircle.scale.set(radius, 1, radius);
    } else {
      this.aimCircle.position.set(0, 0, 0);
      this.aimCircle.scale.set(radius || range, 1, radius || range);
    }
  }

  handleEvents(events: GameEvent[], w: World) {
    for (const e of events) {
      this.vfx.handle(e, w);
      this.pixelFx.handle(e, w); // ?look=pixel only (50z.17)
      if (e.t === 'shake') this.shake = Math.min(1.6, this.shake + e.amount);
      if (e.t === 'cast' && e.slot === 4) {
        // pdm.15: a light kick for any ultimate cast near the view (0.2 ~ 0.15 m peak offset)
        const u = w.get(e.unit);
        if (u && u.kind === 'hero' && Math.hypot(u.x - this.camTarget.x, u.z - this.camTarget.z) < 18) this.shake = Math.min(1.6, this.shake + 0.2);
      }
      if (e.t === 'damage') {
        this.flashes.set(e.target, 0.11);
        if (e.source === w.playerId && (e.crit || e.amount > 220)) this.hitStop = Math.max(this.hitStop, e.crit ? 0.05 : 0.04);
        if (e.target === w.playerId && e.amount > 150) this.shake = Math.min(1.6, this.shake + 0.25);
      }
    }
  }

  private syncUnits(w: World, alpha: number, dt: number) {
    const seen = new Set<number>();
    for (const u of w.units) {
      seen.add(u.id);
      let v = this.views.get(u.id);
      if (!v) {
        v = createPixelView(u) ?? createUnitView(u); // ?look=pixel: pixel billboards for mapped units (50z.17)
        if (u.kind !== 'tower' && u.kind !== 'core' && u.kind !== 'boss') {
          // pdm.147: under the low sun units looked pasted on; heroes and beasts cast real shadows (not on low quality),
          // minions get the contact blob stretched along the sun (ground direction (+.92, +.39))
          const bigUnit = u.kind === 'hero' || u.kind === 'beast';
          const realShadow = bigUnit && this.quality !== 'low' && !v.root.userData.pixel; // a billboard's shadow is a card: pixel units take the blob
          if (!realShadow) v.root.traverse((o) => { o.castShadow = false; });
          const blob = new THREE.Mesh(BLOB_GEO, BLOB_MAT);
          const s = u.radius * (u.kind === 'hero' ? 1.5 : 1.7);
          if (realShadow) blob.scale.set(s * 0.8, 1, s * 0.8);
          else { // pdm.155: low-tier heroes/beasts took the minion blob (boar stain 16.7k px vs high's real shadow 9.5k): shorter + narrower
            const k = bigUnit ? 0.75 : 1;
            blob.scale.set(s * (bigUnit ? 0.65 : 1), 1, s * (bigUnit ? 1.16 : 1.6)); /* pdm.155 r2: .7 x 1.25 ran +6..+23% over high's shadow area */ blob.rotation.y = Math.atan2(0.92, 0.39); blob.position.x = 0.32 * s * k; blob.position.z = 0.14 * s * k; blob.material = this.quality === 'low' ? (bigUnit ? BLOB_MAT_LOW : BLOB_MAT_MINION_LOW) : BLOB_MAT_DARK; }
          blob.position.y = 0.1; // pdm.147 r2: minion blob unreadable (paving sits above .04?)
          blob.renderOrder = 2;
          v.root.add(blob);
          v.root.userData.blob = blob; // pdm.155 r3: hidden with the body once the death fall ends
        }
        this.views.set(u.id, v);
        this.scene.add(v.root);
      }
      v.root.position.x = u.px + (u.x - u.px) * alpha;
      v.root.position.z = u.pz + (u.z - u.pz) * alpha;
      v.update(u, dt, this.time);
      const bl = v.root.userData.blob as THREE.Object3D | undefined;
      if (bl) bl.visible = v.bodyVisible !== false; // pdm.155 r3: a dead hero's blob stayed on the ground (navy patch, no unit)
      const f = this.flashes.get(u.id);
      if (f !== undefined) {
        let mats = this.flashMats.get(v);
        if (!mats) {
          const set = new Set<THREE.MeshStandardMaterial>();
          v.root.traverse((o) => {
            const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
            if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial && m.emissive.getHex() === 0 && !m.transparent) set.add(m);
          });
          mats = [...set];
          this.flashMats.set(v, mats);
        }
        const nf = f - dt;
        // critic r3 #4: towers under minion fire flashed almost every frame and read as a white blob
        const peak = u.kind === 'tower' || u.kind === 'core' ? 0.3 : u.kind === 'boss' ? 0.25 : 0.35; // pdm.75 r3: .6 turned hero bodies white // pdm.55: boss flashed near-white ~25-59% of a fight
        const k = nf > 0 ? peak * Math.min(1, nf / 0.11) : 0;
        // critic: a white flash erased the team colour just when it matters; half white, half team tint
        const tc = u.team === 0 ? FLASH_ALLY : FLASH_ENEMY;
        for (const m of mats) { m.emissive.setRGB(k * (0.2 + 0.8 * tc.r), k * (0.2 + 0.8 * tc.g), k * (0.2 + 0.8 * tc.b)); }
        // pdm.28: a quick squash on mobile units sells the hit (structures stay rigid)
        if (u.kind !== 'tower' && u.kind !== 'core') {
          const q = nf > 0 ? Math.sin(Math.min(1, nf / 0.11) * Math.PI) : 0;
          v.root.scale.set(1 + 0.07 * q, 1 - 0.11 * q, 1 + 0.07 * q);
        }
        if (nf <= 0) this.flashes.delete(u.id); else this.flashes.set(u.id, nf);
      }
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) { this.scene.remove(v.root); v.dispose(); this.views.delete(id); }
    }
    // pickups
    const seenP = new Set<number>();
    for (const p of w.pickups) {
      seenP.add(p.id);
      let o = this.pickupViews.get(p.id);
      if (!o) { o = makePill(); o.position.set(p.x, 0, p.z); this.scene.add(o); this.pickupViews.set(p.id, o); }
      o.children[0].position.y = 1 + Math.sin(this.time * 3) * 0.2;
      o.children[0].rotation.y = this.time * 2;
      o.children[1].rotation.y = this.time;
    }
    for (const [id, o] of this.pickupViews) if (!seenP.has(id)) { this.scene.remove(o); this.pickupViews.delete(id); }
  }

  focusUnit(u: Unit | undefined, alpha: number) {
    if (!u) return;
    this.camTarget.set(u.px + (u.x - u.px) * alpha, 0, u.pz + (u.z - u.pz) * alpha);
  }

  render(w: World | null, alpha: number, dt: number, follow?: Unit) {
    if (this.envTex && (this.envTick++ % 60) === 0) this.applyEnv();
    this.time += dt;
    this.map.update(this.captureFreeze ? 100 : this.time, !!w && w.units.some((u) => u.alive && u.variant === 'behemoth')); // pdm.55: awake pit churns
    if (w) {
      this.syncUnits(w, alpha, dt);
      this.vfx.update(w, dt);
      this.pixelFx.update(dt, w, this.scene);
      this.vfx.ambient(w, this.camTarget.x, this.camTarget.z);
    }
    this.updateShowcase(dt);
    if (this.menuMode && this.showcase) {
      const k = 1 - Math.exp(-dt * 4);
      // pdm.27 critic r1: look ALONG the bridge (lane runs along (1,0,-1)), so the rails frame the hero
      // instead of crossing the body; slight side offset keeps it from feeling like a corridor
      const desired = new THREE.Vector3(5.5, 2.85, -3.45); // r3: 0.6 m further back (sword tip/feet were clipping title/panel)
      if (this.camPos.lengthSq() === 0 || this.camPos.distanceTo(desired) > 30) this.camPos.copy(new THREE.Vector3(10, 12, 20));
      this.camPos.lerp(desired, k);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(0, 1.0, 0.5);
    } else if (this.menuMode) {
      this.menuAngle += dt;
      const a = this.menuBase + Math.sin(this.menuAngle * 0.08) * 0.3;
      this.camera.position.set(Math.cos(a) * 62, this.menuY, Math.sin(a) * 62);
      this.camera.lookAt(0, 4, 0);
    } else {
      if (this.camLock) this.camTarget.set(this.camLock.x, 0, this.camLock.z);
      else if (follow) this.focusUnit(follow, alpha);
      const off = this.camOffset.clone().multiplyScalar(this.zoom);
      const desired = this.camTarget.clone().add(off);
      const k = 1 - Math.exp(-dt * 8);
      if (this.camPos.lengthSq() === 0) this.camPos.copy(desired);
      this.camPos.lerp(desired, k);
      this.camera.position.copy(this.camPos);
      if (this.shake > 0.01) {
        this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.8;
        this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.5;
        this.camera.position.z += (Math.random() - 0.5) * this.shake * 0.8;
        this.shake *= Math.exp(-dt * 6);
      }
      const look = this.camPos.clone().sub(off);
      this.camera.lookAt(look.x, 1, look.z - 1.5);
    }
    const tgt = w && follow && follow.alive && follow.targetId >= 0 ? w.get(follow.targetId) : undefined;
    if (tgt && tgt.alive && tgt.team !== follow!.team && !this.menuMode) {
      this.targetRing.visible = true;
      this.targetRing.position.set(tgt.px + (tgt.x - tgt.px) * alpha, 0.15, tgt.pz + (tgt.z - tgt.pz) * alpha);
      const r = tgt.radius + 0.7 + Math.sin(this.time * 8) * 0.08;
      this.targetRing.scale.set(r, 1, r);
      this.targetRing.rotation.y = this.time * 1.5;
    } else this.targetRing.visible = false;
    if (this.gradePass) { // pdm.145: screen-space player focus for the grade vignette
      const fu = this.gradePass.uniforms.uFocus.value as THREE.Vector2;
      if (follow && !this.menuMode && follow.alive && !this.captureFreeze) { this.tmpFocus.set(follow.x, 1, follow.z).project(this.camera); const on = Math.abs(this.tmpFocus.x) < 0.9 && Math.abs(this.tmpFocus.y) < 0.9; fu.lerp(on ? new THREE.Vector2(this.tmpFocus.x * 0.5 + 0.5, this.tmpFocus.y * 0.5 + 0.5) : new THREE.Vector2(0.5, 0.5), 0.15); } // off-screen player: frame centre; eased so camera snaps don't jump the vignette
      else fu.set(0.5, 0.5);
    }
    if (follow && !this.menuMode && follow.alive) occluderUniforms.uFocus.value.set(follow.x, 0, follow.z);
    else occluderUniforms.uFocus.value.set(9999, 0, 9999);
    // shadow camera follows the view focus
    const fx = this.menuMode ? 0 : this.camTarget.x, fz = this.menuMode ? 0 : this.camTarget.z;
    this.sun.position.set(fx - 38, 28, fz - 16); // pdm.118
    this.sun.target.position.set(fx, 0, fz);
    if (!this.menuMode) { // pdm.64: frustum fitted to the view (was a fixed ±34 m: 1.4-2.8 screen px per shadow texel)
      const h = 4 * Math.ceil(7 * Math.max(1, this.zoom / 0.86)), sc = this.sun.shadow.camera; // r2: quantised (texel size changed every wheel tick)
      if (sc.right !== h) { sc.left = -h; sc.right = h; sc.top = h; sc.bottom = -h; sc.updateProjectionMatrix(); }
      // r1: snap the focus to whole shadow texels along the light's right/up axes (edges crawled while panning)
      const t = (2 * h) / this.sun.shadow.mapSize.x;
      const R = SUN_R, U = SUN_U;
      const p = new THREE.Vector3(fx, 0, fz), u = p.dot(R), v = p.dot(U);
      p.addScaledVector(R, Math.round(u / t) * t - u).addScaledVector(U, Math.round(v / t) * t - v);
      this.sun.position.set(p.x - 38, 28 + p.y, p.z - 16);
      this.sun.target.position.copy(p);
      // r1: fog tracks the camera distance so a light depth haze shows at every zoom (45 m never reached the 28 m camera)
      const d = this.camOffset.length() * this.zoom;
      // pdm.158: set from the view depth of the ground at the top screen edge, not the camera distance: pitch (49-55 deg)
      // and the 42/58 deg aspect FOV switch made top-edge fog run 4.7-24%. near .55 dT / far 2.7 dT = ~11% at the edge.
      this.fogRay.setFromCamera(FOG_TOP, this.camera);
      const hit = this.fogRay.ray.intersectPlane(GROUND_PLANE, this.fogHit);
      const dT = hit ? -hit.applyMatrix4(this.camera.matrixWorldInverse).z : 3 * d;
      if (this.scene.fog instanceof THREE.Fog) { this.scene.fog.near = 0.55 * dT; this.scene.fog.far = 2.7 * dT; } // pdm.152 r1: three fog is smoothstep and ground spans .8-1.33d; 1.0d/6.0d left no depth (far contrast = near), .8d/4.8d milked the top band // pdm.146: warm depth haze (top band S = bottom) // r3: top band lost 35-60% saturation at 0.95d-4.5d
    }
    if (this.menuMode) { const sc = this.sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.updateProjectionMatrix(); }
    const now = performance.now();
    if (dt > 0 && !this.menuMode && this.lastFrameT) this.governor.frame((now - this.lastFrameT) / 1000);
    this.lastFrameT = now;
    if (this.composer && this.postOn) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Hero-select showcase: one hero standing on the bridge, cycling poses. */
  /** pdm.29: a bust of the hero rendered once offscreen (2x, transparent) for the select cards; cached as a data URL. */
  private portraits = new Map<HeroId, string>();
  heroPortrait(id: HeroId): string {
    const hit = this.portraits.get(id);
    if (hit) return hit;
    const S = 240, R = S * 2;
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xfff2dc, 0x2a2430, 1.5));
    // critic r1: warm key 30 deg up from the front-left, strong cool rim from behind-above
    const key = new THREE.DirectionalLight(0xffe2b8, id === 'shi' ? 2.2 : 1.6); key.position.set(-2.3, 2.3, 4); scene.add(key);
    const rim = new THREE.DirectionalLight(0xcfe6ff, 1.4); rim.position.set(2.5, 5.5, -3.5); scene.add(rim); // r2: softer + higher, catches hair/shoulders
    const unit = fakeUnit('hero', id, id);
    unit.facing = Math.PI / 2 - (id === 'hua' ? 0.87 : 0.44); // 25-35 deg turn so the weapon arm reads
    const view = createUnitView(unit);
    view.root.traverse((o) => { if (o.name === 'xray' || o.name === 'outline') o.visible = false; });
    if (id === 'yun') { unit.anim = 'attack'; unit.animTag = 'b'; unit.animT = 0; } // pdm.35: sword raised in the wind-up
    for (let i = 0; i < 40; i++) view.update(unit, 1 / 60, i / 60); // let pose blending settle
    scene.add(view.root);
    scene.updateMatrixWorld(true);
    // critic r1: one camera distance for every hero, anchored on the head (view.height = head top), so heads
    // match in size; the frame shows head to mid-chest. Tall hats/ornaments nudge the frame up (max 0.25 m).
    const box = new THREE.Box3().setFromObject(view.root);
    const c = box.getCenter(new THREE.Vector3());
    // critic r2: anchor on the eye line (measured 1.83-1.88 m on all four bodies), not the head top, so eyes sit
    // at the same height on every card (0.42 of the window); tall hats may leave the top edge
    const EYE_Y = 1.86;
    const span = 1.45; // metres visible vertically: head ~42 px, down to the chest so props read
    const lookY = EYE_Y + 0.42 * span - span / 2;
    const D = span / 2 / Math.tan((28 / 2) * Math.PI / 180);
    const cam = new THREE.PerspectiveCamera(28, 1, 0.05, 60);
    cam.position.set(c.x + 0.25 * D, lookY + 0.2 * D * 0.35, c.z + D);
    cam.lookAt(c.x, lookY, c.z);
    const rt = new THREE.WebGLRenderTarget(R, R);
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    const r = this.renderer;
    const prevRT = r.getRenderTarget();
    const prevCol = r.getClearColor(new THREE.Color());
    const prevA = r.getClearAlpha();
    r.setRenderTarget(rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, cam);
    const buf = new Uint8Array(R * R * 4);
    r.readRenderTargetPixels(rt, 0, 0, R, R, buf);
    r.setRenderTarget(prevRT);
    r.setClearColor(prevCol, prevA);
    rt.dispose();
    view.dispose();
    const big = document.createElement('canvas'); big.width = R; big.height = R;
    const img = new ImageData(R, R);
    for (let y = 0; y < R; y++) img.data.set(buf.subarray((R - 1 - y) * R * 4, (R - y) * R * 4), y * R * 4); // GL rows are bottom-up
    big.getContext('2d')!.putImageData(img, 0, 0);
    const out = document.createElement('canvas'); out.width = S; out.height = S;
    const ctx = out.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(big, 0, 0, S, S);
    const url = out.toDataURL('image/png');
    this.portraits.set(id, url);
    return url;
  }

  setShowcase(heroId: HeroId | null) {
    if (this.showcase) { this.scene.remove(this.showcase.view.root); this.showcase.view.dispose(); this.showcase = null; }
    if (!heroId) { if (this.showcaseKey) this.showcaseKey.intensity = 0; return; }
    const unit = fakeUnit('hero', heroId, heroId);
    unit.facing = Math.atan2(-3.5, 5.0) + 0.3; // face the along-bridge showcase camera, slight 3/4 turn
    const view = createUnitView(unit);
    view.root.position.set(0, 0.5, 0.5);
    view.root.scale.setScalar(1.25);
    // pdm.27: the bridge rail sits between camera and hero, so the behind-cover x-ray silhouette drew the
    // whole showcase hero as a pale ghost. The showcase is never behind real cover: no x-ray here.
    // the inverted-hull outline is sized for ~2 px at game zoom; at showcase close-up it became a thick
    // "selection" band (critic r1 #2). A warm key light from the camera side carries the form instead.
    view.root.traverse((o) => { if (o.name === 'xray' || o.name === 'outline') o.visible = false; });
    if (!this.showcaseKey) {
      this.showcaseKey = new THREE.PointLight(0xffd9a0, 30, 14, 2);
      this.showcaseKey.position.set(3.6, 4.2, -1.2);
      this.scene.add(this.showcaseKey);
    }
    this.showcaseKey.intensity = 30; // intensity, not visibility: a light-count change recompiles every shader
    this.scene.add(view.root);
    this.showcase = { view, unit, t: 0 };
  }

  private updateShowcase(dt: number) {
    const sc = this.showcase;
    if (!sc) return;
    sc.t += dt;
    const cycle: [Unit['anim'], number, string][] = [['idle', 2.2, 'a'], ['attack', 0.6, 'a'], ['attack', 0.6, 'b'], ['idle', 1.2, 'a'], ['cast', 1.0, 'a'], ['idle', 1.0, 'a'], ['ult', 1.6, 'a'], ['run', 1.6, 'a']];
    const total = cycle.reduce((a, c) => a + c[1], 0);
    let t = sc.t % total;
    for (const [anim, d, tag] of cycle) {
      if (t < d) {
        if (sc.unit.anim !== anim || sc.unit.animTag !== tag) { sc.unit.anim = anim; sc.unit.animTag = tag; sc.unit.animT = 0; }
        break;
      }
      t -= d;
    }
    sc.unit.animT += dt;
    sc.view.update(sc.unit, dt, this.time);
  }

  /** Compile every unit shader variant up front (parallel, during the match intro) so spawns mid-match don't hitch. */
  async warmup() {
    const specs: [Unit['kind'], string, 0 | 1 | 2][] = [
      ['boss', 'behemoth', 2], ['boss', 'toad', 2], ['minion', 'puppet', 0], ['minion', 'lantern', 1],
      ['beast', 'wolf', 2], ['beast', 'boar', 2], ['beast', 'moth', 2],
    ];
    const views = specs.map(([k, v, t]) => createUnitView(fakeUnit(k, v, undefined, t)));
    // heroes too: their death fade switches materials to transparent, a separate shader variant
    // both teams: the hero rim shader is keyed per team (hero-rim-sun-0/1), so team 0 alone left enemy heroes compiling mid-match
    for (const h of ['yun', 'lei', 'shi', 'hua'] as HeroId[]) for (const t of [0, 1] as const) views.push(createUnitView(fakeUnit('hero', '', h, t)));
    for (const v of views) v.root.position.set(this.camPos.x, -50, this.camPos.z);
    try {
      // env tagging first (peer trace: applyEnv tagged units after warmup, 9 env variants compiled at 47 s and the death-fade
      // twins at 58-64 s); the pins then compile the env variants applyEnv would create mid-match
      const roots = [...views.map((v) => v.root), ...vfxWarmupSamples()];
      if (this.envTex) for (const r of roots) this.applyEnv(r);
      await warmupShaders(this.renderer, this.scene, this.camera, roots);
    } catch (e) {
      console.warn('[warmup] shader precompile failed', e);
    } finally {
      for (const v of views) { v.root.removeFromParent(); v.dispose(); }
    }
  }

  setMenuMode(on: boolean) {
    this.menuMode = on;
    if (this.titleLift) this.titleLift.visible = on; // pdm.162
    // pdm.45: closer warm haze on the title so far peaks/trees recede (aerial perspective); game fog restored after
    const fog = this.scene.fog as THREE.Fog;
    // pdm.45 r2: the violet boss pit sat cut off at the left edge, the only cool hue on the title; hidden there
    const pit = this.scene.getObjectByName('bossPit'); if (pit) pit.visible = !on;
    // pdm.97 r2: more saturated dusk: grey title haze (L194 S22) -> warm dusk. pdm.118 r3: the else branch sat inside this comment, so the game kept the dusk fog (milky base, p2 46 -> 88)
    if (on) { fog.near = 80; fog.far = 240; fog.color.set(0xdca472); } else { fog.near = 95; fog.far = 260; fog.color.set(FOG_COL); } // pdm.146: warm haze matches the low sun
    if (!on) {
      const sc = this.sun.shadow.camera;
      sc.left = -34; sc.right = 34; sc.top = 34; sc.bottom = -34;
      sc.updateProjectionMatrix();
      this.camPos.set(0, 0, 0);
    }
  }

  clearUnits() {
    for (const v of this.views.values()) { this.scene.remove(v.root); v.dispose(); }
    this.views.clear();
    for (const o of this.pickupViews.values()) this.scene.remove(o);
    this.pickupViews.clear();
  }

  heroColor(id: string) { return HEROES[id as keyof typeof HEROES]?.accent ?? 0xffffff; }
}

const BLOB_GEO = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
const blobMat = (peak: number) => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, `rgba(0,0,0,${peak})`); gr.addColorStop(0.6, `rgba(0,0,0,${(peak * 0.55).toFixed(2)})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
};
const BLOB_MAT = blobMat(0.55);

const BLOB_MAT_DARK = blobMat(0.8); // pdm.147 r2: minion sun blob (.55 peak unreadable on paving)
// pdm.155 r3: low minions keep round 2's graded blob (core B/R .89-1.00 vs high .79-1.02); the multiply decal below
// pushed them to 1.11-1.24
const BLOB_MAT_MINION_LOW = blobMat(0.9);
BLOB_MAT_MINION_LOW.defines = { AA_GRADE: '' };
// pdm.155: on low the hero/beast blob read as soot (r1: black, B/R .72 on dirt; r2: graded black still neutral (46,46,51)
// where high's real shadow is cool (42,43,69)). A multiply decal tints whatever it lands on, like a real shadow:
// white = no change, centre rgb(46,71,138). Multiply needs premultiplied alpha; no tone mapping, fog or grade on it.
const BLOB_MAT_LOW = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgb(46,71,138)'); gr.addColorStop(0.6, 'rgb(140,154,191)'); gr.addColorStop(1, 'rgb(255,255,255)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false, fog: false });
})();

function makePill(): THREE.Group {
  const g = new THREE.Group();
  const pill = new THREE.Group();
  const gourdMat = new THREE.MeshStandardMaterial({ color: 0x5dff8a, emissive: 0x1fbf4a, emissiveIntensity: 1.2, flatShading: true });
  const a = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), gourdMat);
  const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1), gourdMat);
  b.position.y = 0.55;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.25, 6), new THREE.MeshStandardMaterial({ color: 0xc62828 }));
  cap.position.y = 0.88;
  pill.add(a, b, cap);
  g.add(pill);
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.25, 6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x7dff9a, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.position.y = 0.1;
  ring.rotation.x = 0;
  const ringHolder = new THREE.Group();
  ringHolder.add(ring);
  g.add(ringHolder);
  pill.castShadow = true;
  return g;
}
