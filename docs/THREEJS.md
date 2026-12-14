# Three.js rules for Ascend Arena

Read before changing anything under `src/render/`. Distilled from X posts by people shipping
three.js games with Claude (sources at the end), then checked against this game's own numbers.
Owner corrections go into this file.

## Pinned stack

- **three r0.187** (`"three": "^0.187.0"`), **WebGLRenderer + EffectComposer**. Not WebGPU, not TSL,
  not React Three Fiber. Code from tutorials for other revisions or for WebGPU/TSL is wrong here;
  check the API against `node_modules/three` before using it.
- Addons come from `three/examples/jsm/...` (GLTFLoader, EffectComposer, BufferGeometryUtils).

## Measured baseline (2026-12-05, quality=high, pixel ratio 1, autoplay match)

| | value |
|---|---|
| draw calls per frame | 352 early, 526 at ~6 min (includes the shadow pass) |
| triangles per frame | ~300k |
| shader programs | 35 at match start, 38 a few minutes in (3 compiled mid-match = hitches) |
| scene meshes / instanced | 960 / 16 |
| hero view | 29-40 draw calls, 11-17 materials each (`tests/render_budgets.json`) |

After the static bake and program pinning (same day):

| | before | after |
|---|---|---|
| draw calls, live frame at 2.5 min | 533 | 319 |
| draw calls, all 13 unit models | 312 | 96 |
| hero view | 29-40 | 8-14 |
| shader compiles / releases per 5 min of play | 12 / 10 | 0 / 0 (units, heroes, death-fade variants, vfx samples) |

Triangles are cheap here; **draw calls and mid-match shader compiles are the cost**. Spend effort there.

## Rules

1. **Every asset has a cost, and you check it.** The model adds the prettiest thing and never asks
   what it costs per frame (a helicopter's glass took one game from 306 to 1,218 draw calls).
   `tests/render_budget.test.ts` ratchets draw calls, materials and triangles per unit model against
   `tests/render_budgets.json`. Going over fails the test. Raise a budget only on purpose
   (`UPDATE_BUDGETS=1 npx vitest run tests/render_budget.test.ts`) and say why in the change.
2. **Draw calls before triangles.** Unit models are baked automatically: `mergeStatic` in
   `src/render/models.ts` turns every static `mk()` mesh into one SkinnedMesh per material look,
   with the posed groups as bones, and bakes shared `k.std` / `k.basic` colours into vertices.
   Anything a builder moves, hides or reads on its own must be wrapped in `keep()` (mesh or
   group), or it gets baked in place. `tests/static_merge.test.ts` proves baked and unbaked models
   put every vertex in the same spot through run, attack, cast, ult and idle; `?nobake` in the URL
   turns the bake off for A/B. Elsewhere: one mesh per material per moving part. Static parts sharing a
   material get merged (`mergeGeometries`), repeated things get `InstancedMesh` (one draw call for
   all copies). Transparent and multi-material meshes cost extra draws; a mesh with two materials is
   two draw calls.
3. **No allocation in the frame loop.** No `new THREE.Vector3()`, `new Color()`, arrays or closures
   inside `update()` / `render()`. Keep module-level scratch objects and reuse them.
4. **Lerp everything that moves.** Position, rotation, camera, colour: ease toward the target with
   a frame-rate-independent factor (`1 - Math.exp(-k * dt)`), never snap or add raw increments.
5. **Shared materials, cloned only when they must differ.** Team colour and per-unit flashes are
   the only reasons to own a material (`Kit.own`). Everything else uses `Kit.std` shared materials.
6. **No first-use hitch.** Compile every model's shaders during loading:
   `warmupShaders(renderer, scene, camera, roots)` in `src/render/assets.ts` (`compileAsync`).
   three.js frees a program when the last material using it is disposed, so warm-up compiles
   kept-alive clones (pinned programs); otherwise every wave that dies recompiles on the next spawn.
   Each opaque material also gets a transparent twin pinned (death fade is a separate variant).
   The program count must not grow during a match; if it does, pass that object to the warm-up.
   Anything that changes a material after load changes its program too: scene.ts `applyEnv` adds the
   sky env map, so warm-up env-tags its roots first and `pinKey` includes `envMap` (pdm.165). Keys that
   differ per team (hero rim `hero-rim-sun-0/1`) need one warm-up view per team. To find a late compile,
   diff `renderer.info.programs` ids after match start and map each new id to its meshes with
   `renderer.properties.get(material).currentProgram` (open: towers, core, boss pit, pdm.163).
7. **Post-processing order is fixed:** RenderPass -> (AO, half-res) -> bloom on emissives only ->
   OutputPass (ACES + sRGB) -> AA -> grain. Grain after the tone curve, never before. Bloom
   threshold above 1 so only emissive materials (orbs, skills, lanterns) glow, not lit stone.
   Add effects one at a time and measure frame time after each.
8. **Light is most of the look.** Tone mapping ACES (already on), one shadow-casting sun, cheap
   fill from hemisphere / environment. One heavy shadow update per frame at most; static scenery
   doesn't need its shadow re-rendered every frame. Fake volumetrics (god rays, beams) with meshes,
   not post passes.
9. **Quality tiers come from the device, not a guess.** Pick the tier at boot, then watch frame
   time and step down when frames run long. Pixel ratio is the first knob (`setPixelRatio`), then
   shadows, then post.
10. **Generate what is math, build what is shape.** Light, colour, particles and sound in code.
    Structures and props come from the Blender pipeline (`art/BLENDER.md`) as GLB, re-skinned by
    `AA_*` material name so team colour stays in code. Heroes stay procedural until the owner
    approves a generator.
11. **Visual proof, not a green build.** Done means: typecheck, tests (including the budget test),
    `npm run build`, and the change seen in the running game at game zoom with a screenshot.
    Check the console for errors. A clean compile is not done.
12. **Parallel sessions own folders.** Before editing, check who is working in the repo. Edit only
    the files you own; message the owner of any other file instead of touching it.

## How to measure a live frame

In a browser tab on the dev server (`npm run dev`, port 5199), with `?autoplay=1`:

```js
const g = __game; g.start('yun'); g.skip(150);
const R = g.renderer.renderer; R.info.autoReset = false; R.info.reset();
requestAnimationFrame(() => console.log(R.info.render.calls, R.info.render.triangles, R.info.programs.length));
```

Use your own tab; the browser and dev server are shared with other sessions.

## Graphics v2 lessons (2026-12-05, epic ascend-arena-pdm)

- **Measure the picture, not the code.** `art/shots.js` (`__shots.go(name)`, `__shots.sample()` for
  grass/path luminance contrast, `__shots.perf()`) gives repeatable framings; a fresh critic agent
  grades each round with numbers. Three rounds max, then the owner decides.
- **Lighting balance:** a strong sun with a weak, dark hemisphere crushes ground shadows to near black
  (critic measured 3.4:1 lit/shadow). Keep hemisphere ground colour mid-grey-green (0x6a7a70) and let
  the grade pass add a slate shadow floor, not the lights.
- **MSAA with post:** `antialias: true` does nothing once EffectComposer renders to its own target;
  pass a `WebGLRenderTarget({ samples: 4 })` to the composer.
- **Hero readability stack:** inverted-hull outline tinted by team, fresnel rim, and an x-ray hull
  (depthFunc Greater + stencil, body writes stencil 1) so heroes behind buildings still show. Each is
  one extra draw per hero, ratcheted in `tests/render_budgets.json`.
- **Particles must be clamped:** `gl_PointSize` grows with 1/depth; cap it (12% of viewport height)
  and fade points within 3-8 m of the camera, or rising sparks white out the screen at close zoom.
- **Cached effect geometry** is tagged `userData.shared` so `disposeTree` does not free it.
- **Quality governor** (`src/render/governor.ts`): median frame per 1 s window, step down after 2 slow
  windows (>21 ms), probe up after 8 clean seconds, lock out a level whose probe fails. vsync hides
  headroom, so stepping up is always a probe. `?nogov` turns it off. Its last level sheds only the bloom
  (pdm.153): dropping the whole post chain left weak GPUs an ungraded frame (no shadow floor, teal shade,
  vignette; river saturation .53 -> .40). **Captures for before/after must use `?nogov`** and pass
  `__shots.check().ok` (art/shots.js): a post-load shader-compile spike can trip the governor mid-capture.
- **Low tier = same look, no composer** (pdm.154-160). Low renders straight to the canvas, where three runs
  tone mapping, sRGB and then fog inside every material. So: (1) the grade lives in one GLSL string
  (`GRADE_CORE`, scene.ts) used by the high post pass and by low's `colorspace_fragment` patch, which runs only
  for `OPAQUE` materials and those that define `AA_GRADE` (river, low minion blob): additive quads stay ungraded
  (blue-grey plates behind lantern glows otherwise). (2) Low mixes fog in `tonemapping_fragment` (before ACES,
  fogColor through `sRGBTransferEOTF`, since three passes it in output space on the canvas) and empties
  `fog_fragment`; fog after tone mapping read flat (top-band S .37-.42 vs .27-.33). (3) Additive light on low
  lands after tone mapping, so it reads ~2.4x brighter, and scaling it down leaves it too weak in shade.
  Use a screen blend on low instead (One / OneMinusSrcColor, lantern pools keep .30: within 10 RGB of high).
  Contact shadows on low are multiply decals (MultiplyBlending needs `premultipliedAlpha: true`; white = no
  change; no tone mapping, fog or grade): they tint what they land on like a real shadow (dirt B/R 1.64 = high).
  A black alpha blob reads as soot whatever its grade. Hide a unit's blob when its body is gone (`bodyVisible`).
  Check parity with `?quality=low&nogov` against the high shots; high's vignette accounts for low's top +2..+12 L.
  (4) No bloom on low: the title's dusk sky lost its glow (top third S .30 vs .22), so low's menu screens draw one
  screen-space blend toward warm white over the top half (pdm.162, +1 draw). Measure bloom's share first (toggle
  `renderer.bloom.enabled` on high) before compensating anything else on low.
- **Grade pushes are ratios, not offsets, in the darks.** An additive +.10 B on a luma .15 pixel turns stone navy
  (spawn dais B/R 4.8). Fade any additive tint in from luma .04-.30, and keep warm darks (R-B > .02) pushed or
  they go olive (pdm.159).
- **Fog follows the frame, not the camera** (pdm.158): near .55 / far 2.7 of the view depth of the ground at the
  top screen edge (raycast each frame), so the top edge gets ~11% haze at any zoom, pitch and aspect.
- **Capture determinism:** `__shots.freeze(true)` pins wind/cloud/river time and centres the vignette for pixel
  A/B diffs (cloud drift moved L by up to 16 between runs). Judge at player zoom: `close` .62, `far` 1.35
  (`wide` 1.6 and `macro` .4 are outside the wheel range and exist for continuity only).
- **Shadows:** three.js keeps one shadow map per light, so "static once, units per frame" means a
  second shadow texture in every lit material. Not worth it here; cheaper: one merged mesh for all
  rocks/pillars, bake looks not split by castShadow, transparent looks never cast.

## Next wins, in order (beads)

1. Done: warm-up wired (scene.ts `warmup()`), programs pinned; hero bake (8-14 draws per hero).
2. Done: vfx warm-up samples (incl. additive vertex-colour variant); programs flat mid-match.
3. Done (re-scoped, see above): shadow pass 134 -> 85 calls.
4. Done: frame-time governor.
5. Next: Blender set-dressing kit (pdm.5), HUD art (pdm.10), owner reel (pdm.11).

## Sources (X, read in full 2026-12-05)

- alex saint, "How to make a three.js game that looks like Unreal Engine with Claude (FULL GUIDE)":
  https://x.com/alexsssaint/status/2118297765092442622 (effect order, shader warm-up, draw-call
  check per asset, one shadow update per frame, GPU tier at boot)
- Alex (@mustache_dev), 5 lessons from a JS kart game: https://x.com/mustache_dev/status/1913639235514495431
  (lerp everything, keep React out of the frame loop, instancing)
- Meta Alchemist, 25 repos + CLAUDE.md rules: https://x.com/meta_alchemist/status/2113952206546219207
  (pin the engine version, no allocation in the frame loop, folder ownership, visual proof gate)
- Shikhar, game in 24 h with Blender + three.js: https://x.com/xikhar/status/2117776295534997818
- Daniel Beauchamp, single-draw-call instanced fireworks: https://x.com/pushmatrix/status/1856340314757206353
- Dan Greenheck, tone mapping tip: https://x.com/dangreenheck/status/1942325938995290214
- Anderson Mancini, fake god rays with meshes: https://x.com/andersonmancini/status/1510930175747313668

### Graphics v2 lessons, part 2 (2026-12-05)
- **Props as Blender GLBs, upgraded after load.** `map.upgradeProps()` runs once on `modelsSettled()` (every load finished or failed, no timeout) and swaps code props for GLBs; one InstancedMesh per material keeps 4 lanterns at 5 draws. Keep the procedural prop as the fallback. `modelsReady` (8 s timeout) only gates the loading screen: anything hung on it misses late GLBs, and slow devices kept navy fallback props all match (pdm.157).
- **Foreground cut near the camera.** Tall props 10+ m in front of the player sit on the screen's bottom edge, under the HUD band. `seeThrough(mat, true)` (NEAR_CUT define) cuts their upper part; use it only on props that span the lane (gates), not trees.
- **Effects budget.** Cap live mesh effects (80) and measure white-pixel share over 15 s of real fighting at game zoom (target worst < 5%).
- **HUD never hides the player.** The hero card fades to 35% while the player's plate is inside its rect + 24 px.

### Pixel look, opt-in (`?look=pixel`, epic ascend-arena-50z, 50z.17)
- `src/render/pixel/sprites.ts`: all four heroes and minions draw as pixel-art billboards (beasts, bosses and
  structures stay 3D). One `THREE.Sprite` per unit = 1 draw call (a 3D hero is 8-14): the lane frame at 0.86 zoom drew
  248 calls vs 393 in 3D. All units of a character and team share one atlas (`public/pixel/<char>_<team>.png`); the
  frame is a per-material uniform rect, so frame changes never touch the texture. One program for every pixel unit
  (`customProgramCacheKey` 'pixel-sprite'), compiled when the first hero spawns at match start.
- `src/render/pixel/fx.ts`: the codeart2d pixel effects on damage/basic/cast/death events of pixel units, a 40-slot
  pool sharing `public/pixel/fx.png`; warms its program up at load (two frames, empty rect). Draws next to vfx.ts.
- Art pipeline: `art/style_test/pack_pixel_atlas.py` packs the viewer sets (art/out/pixel_v6..v10) into
  `public/pixel/`; red team = blue hues swapped to red. The HUD lifts HP bars straight up, which reads shorter than a
  camera-facing sprite, so the view's `height` divides by the camera's up.y.
- Pixel heroes get the same x-ray as 3D heroes: a second sprite, team colour at .4, `depthFunc: GreaterDepth`,
  renderOrder 9 (the body's own depth keeps it off the visible pixels; no stencil needed). +1 draw per hero.
  Lantern pillars (data OBSTACLES kind 'pillar') warm pixel units within 3.4 m and turn their rim toward the lamp.
