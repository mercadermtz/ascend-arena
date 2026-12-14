# Baseline visual critique (2026-12-05, fresh critic, shots art/out/shots/baseline/)

Perf at capture: 338 draw calls, 304k tris, 16.7 ms/frame (vsync-capped), 91 programs.

Ranked worst first (numbers measured on 1036x892 screenshots):

1. **Heroes vanish into the ground.** Hero #aabdc6 on path #b0ab9d = 1.18:1. Fix: inverted-hull outline 2 px (scale 1.04, 0x1a1420) on heroes; rim light 0x9fd6ff 0.7; hero mid-tones -15% to reach >= 3:1.
2. **Grass and path same luminance** (#a1c257 vs #bab6a9 ~1.0:1). Fix: grass albedo -18% (~#84a648), path -8% with +-6% tile noise, 0.6 m dark kerb 0x6e6658 on lane borders.
3. **Trees hide play space** (canopies ~45% of wide shot; dither see-through shows 2 px stipple). Fix: smooth alpha fade to 0.35 within 6 m of heroes, canopy scale -25%, red/orange canopy saturation -20%.
4. **Uniform tiny clutter** (250-350 tufts, 80-120 flower specks per screen). Fix: halve tufts into blue-noise patches (2x density in ~30% cells), no flowers within 1.5 m of lanes, flowers -25% brightness.
5. **Glows blow out to white** (60-90 px blobs). Fix: bloom threshold 0.9, strength -40%, radius 0.4; emissive cap 1.5; ring-falloff auras.
6. **Flat large structures** (bridge one colour; core plinth 1.15:1 vs plaza). Fix: vertex AO -20% at bases, plank seams every 0.5 m -10%, plinth trim 0x8a7f6c + gold band (2:1).
7. **Grey washed title** (mean lum 0.18, fog kills 70% saturation). Fix: fog 0.018 -> 0.008 tinted 0xbfd8e6, sky gradient 0x6fa8dc -> 0xf3d9a6, 2-3 mist mountain silhouettes, 35% vignette behind logo, subtitle 15 px + shadow.
8. **Flat one-direction lighting** (shadows only 25% darker). Fix: key 0xfff1d6 2.2, hemisphere sky 0x9cc4ff / ground 0x4a5a30 0.6, shadows ~45% darker tinted 0x2c3a5a.
9. **Props read as glitches** (black gate lintel from above; bare grey rocks; creeps 1.3:1 on dirt). Fix: lacquer red lintel 0xb8352a, mossy rock tops (+15% green on up normals), creeps +30% albedo + 1.5 px outline.
10. **Placeholder dirt and water** (blurred decal dirt, no shoreline). Fix: hard-edged dirt (noise threshold, 0.3 m falloff) + pebbles, 0.4 m shore foam 0xe8f4f6 60%, 0.5 m wet bank -20%, scrolling normals 0.03 m/s.

Best value: #1 outline + rim, #2 grass/path + kerb, #5 bloom.
Keep: the saturated lacquer palette (blue/red pagodas, autumn canopies, gold kanji HUD).
