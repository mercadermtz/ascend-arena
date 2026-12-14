# Blender asset rules (Ascend Arena)

Agents building 3D assets for this game follow these rules. They come from the
working Claude + Blender pipelines shared on X in Nov 2026 (Rhino, Semichenko,
Kensei, rewind, the MCP-for-Blender fishing game, SumGuy's headless pipeline).

## How to run

```bash
art/build.sh            # build every asset, export GLB, render previews, run checks
art/build.sh pagoda     # one asset
art/build.sh pagoda --update-budget   # accept a new triangle count (commit it with the change)
```

- Blender: `/opt/homebrew/bin/blender` (5.2). Always `blender -b --factory-startup --python <script>`.
- **Headless only.** Never connect to a live Blender (MCP port 9876): it is the owner's open
  session. Live MCP is only for exploring a brand-new shape with the owner watching; once the
  look is right, freeze it into a build script here.
- `art/build_<asset>.py` is the source of truth. No `.blend` is ever the master; never hand-edit
  an exported GLB. A change means editing a number in the script and rerunning.

## Where a shape comes from

- **Could you measure it with a ruler?** (pagodas, cores, lanterns, props, rocks, buildings)
  Build it in code here, part by part.
- **Would you have to sculpt it?** (hero faces, beasts, cloth folds) Do not build it in code:
  it comes out as a toy robot. Generator (Tripo/Hunyuan3D, ask owner first: no spend without
  approval) then a cleanup script here (scale, origin, decimate, split parts, rename).
- Heroes stay procedural three.js rigs (`src/render/models.ts`) until a generator route is approved.

## Units, axes, names

- Metres, real size. Z up in Blender. Origin at the base centre on Z=0.
- The game builds models facing **+X**. glTF export uses +Y up, so Blender `(x, y, z)` arrives
  in three.js as `(x, z, -y)`.
- Every object and material has a clean, stable name: the game finds parts by **node name** and
  re-skins by **material name** (`AA_<Role>`). No `Cube.001` ever reaches an export.
- Material colours in the GLB are previews only. The game swaps each `AA_<Role>` material for
  its own flat-shaded material (team colours, emissive pulses, death charring stay in code).

## Budgets (ratchet)

- `art/budgets.json` holds the accepted triangle count per asset. The checker fails a GLB that
  grows past it. Raising it takes `--update-budget` and the reason in the same commit.
- Max 8 materials per structure, flat colours, no image textures, no UVs needed.
- Structures: under 6,000 tris. Props: under 1,500. Spend triangles on the silhouette seen
  from the game camera, not on detail hidden under eaves.

## Done means

1. The build script runs headless with no errors.
2. `check.py` passes: GLB re-imports, required nodes + materials present, triangles within
   budget, bounds match the spec in the build script, base on Z=0, no stray objects.
3. Preview renders exist in `art/out/<asset>/` from the **game camera** (57 deg down, from +Z
   in three.js), front and 3/4. Someone actually looked at them.
4. The builder does not grade its own work: a fresh reviewer gets the renders plus the
   procedural original and returns at most 5 problems, each with a number and a numeric fix.
   Max 3 rounds, then show the owner.
5. In-game check: the asset loads (no procedural fallback warning in the console) and reads
   correctly at game zoom.

When the owner corrects something, the correction goes into this file.
