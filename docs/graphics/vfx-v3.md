# VFX v3 (epic ascend-arena-94r, 2026-12-05)

Tier 1 + Tier 2 of the VFX plan: a noise-erosion shader, premultiplied mixed blending, the owner opacity rule,
timing curves, particles v2 and ribbon lightning. Every texture is generated in code at boot, so there are no
external assets and no licences to track.

## Files

| file | what it holds |
|---|---|
| `src/render/fx/fxmat.ts` | the noise-erosion FX material, its colour ramp and the pool. Shapes: `Tex`, `Ring`, `Disc`, `Ribbon`, `Column` |
| `src/render/fx/particles.ts` | `ParticleSystem`: one instanced draw for every particle. Motion is computed on the GPU from emission time. `particlePos` is the CPU mirror |
| `src/render/fx/lightning.ts` | `Bolt` / `BoltPool`: camera-facing ribbon strikes with a core, a halo and forks, re-rolled every 2-3 frames |
| `src/render/fx/textures.ts` | 128² tileable noise (RGBA = fbm / Worley edge / fine fbm / stretched fbm) and a 4x4 sprite atlas of 96 px cells |
| `src/render/fx/ease.ts` | timing curves: `easeOut*`, `easeOutBack`, `envelope`, `flash` |
| `src/render/vfx.ts` | the effects themselves, built from the pieces above. Owner opacity, enemy telegraph edge, ult gather |
| `art/vfxlab.js` | browser harness, pasted into the dev page (see Lab below) |

## How the FX material blends

The fragment shader writes `vec4(rgb * a, a * (1 - add))`. Blending is One / OneMinusSrcAlpha.
- `add = 1` gives a purely additive light.
- `add = 0` gives a normal alpha-blended body.
- `uAdd` sets the body and `uHotAdd` sets the hot parts, so one pass can draw a coloured body that holds its hue
  on bright stone with an additive core on top.
- Ramp: dark → colour up to `uMidAt`; only heat above `uHotAt` turns hot.
- `uRim` heats the edge that erosion is eating.
- `uFlash` adds the impact frames.

## Tuning knobs per effect

- **Erosion:** `uErode` from 0 to about 0.7 over the second half of life.
- **Noise:** `uNoiseAmt` and `uNScale`. Polar shapes need an integer `uNScale.x`, or a seam shows.
- **Brightness:** `uIntensity` scales the hot parts. Keep near-white pixels at or under 2% of the effect box.
- **Particles:** `ST.*` presets in vfx.ts hold sprite, additivity, stretch, spin and `hot` (colour over life).
  Hero signatures:
  - Yun: shards and flakes
  - Lei: zig sparks and runes
  - Shi: chunks and smoke
  - Hua: petals

## Rules

- **Owner opacity:** own effects 1.0, allies 0.55 (`ALLY_A`), enemies 1.0.
  - Enemy ground telegraphs get a pooled red edge ring that pulses faster as the strike nears.
  - Zone and projectile owners are remembered at spawn, because world zones are dropped at the end of a step.
- **No mid-match compiles:**
  - Each ShaderMaterial has a unique `customProgramCacheKey` (`fx-v3`, `ps-v3`, `bolt-v1`) and a sample in
    `vfxWarmupSamples()`.
  - VFX lit materials set `userData.envSet = true`, so the scene's `applyEnv` pass never moves them to an unwarmed
    env-map variant mid-effect.
- **No frame-loop allocation:** FX meshes and bolts are pooled. Particles live in a ring buffer of `MAX_P` slots.
  The effects list is compacted in place.
- **Cap:** 80 mesh effects (`MAX_MESH_FX`); at the cap the oldest is evicted.
- **Low tier** (`?quality=low`) draws straight to the canvas. Every layer is tone-mapped on its own, and the additive
  layers then sum with no HDR headroom. There, under `#ifdef TONE_MAPPING` (the define exists only on the canvas
  path, so the high tier is untouched):
  - the impact flash (`uFlash`) runs at half strength
  - particle colour-over-life whitening (`hot`) runs at half strength
  - zone ground layers (seal, fill, outline) run at 55% (`lt` in `makeZone`)
- **Hold the hue:** an additive layer over pale paving or planks clips toward white whatever its colour. Use a
  saturated colour, keep additive opacity at or below about .55, or move the layer to the FX material with a
  normal-blended body (`uAdd` .3-.5).

## Lab

Paste `art/vfxlab.js` into the dev page console (or `agent-browser eval`), then:

```js
await __vfx.setup('yun')                    // stage player and enemy on the bridge; camera locked
await __vfx.play('F', 0.45)                 // fire, freeze at 0.45 s of effect time, return metrics
await __vfx.play((v, w, P, E, S) => v.ring(S.x + 1.8, S.z, 4, 0x5ec8ff, 0.5), 0.12) // one primitive alone
__vfx.resume(); await __vfx.perf()           // draw calls, ms, programs
```

`play` names:
- `basic`, `Q`, `E`, `R`, `F`
- `enemyQ` … `enemyF`
- `allyQ` … `allyF`
- `death`, `levelup`, `telegraph`, `tower`, `boss`, `recall`

The metrics are:
- `worstWhite`: the peak share of strict-white pixels (R, G and B all > 240) in the effect box
- `worstPale`: the peak share of pale pixels. A pale pixel changed against the pre-cast baseline, has max > 225 and
  has saturation < .12. It catches cream and lilac cores that the strict test misses. It also counts lit steel and
  the bright weapons of heroes standing in the box, so read it with the picture.
- `sat`: mean saturation of the changed pixels

While `play` runs, effects advance exactly 1/60 s per rendered frame, and every frame is measured. Snapshots land at
the stated effect age even when the lab tab stalls. The world sim still runs on wall-clock time. Compare like with
like.

## Results (game zoom, worst white % of box, before → after)

| effect | before | after |
|---|---|---|
| Yun ult | 3.2 | 0.7–1.4 |
| Lei ult | 4.1 | 0.0 |
| Lei E | 0.9 | 0.0 |
| tower destroyed | 3.1 | 1.3–3.1 (varies with spark placement) |

Saturation rose on the ults: Yun 0.27 → 0.34, Lei 0.30 → 0.39. Four simultaneous ults add 22 draw calls; all
particles are one draw.
