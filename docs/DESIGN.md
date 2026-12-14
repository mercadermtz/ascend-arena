# Ascend Arena — Design (2026-12-05)

Original 3v3 xianxia "cultivation arena" action-MOBA for the web (Three.js).
Genre reference: mobile top-down hero arenas. All names, heroes, map, art,
audio here are original; art is procedural low-poly built in code; audio is
synthesized in WebAudio. No external assets.

## Match
- 3v3: Azure Sect (player + 2 AI) vs Crimson Sect (3 AI). 10:00 countdown.
- Map: square valley, Azure base bottom-left, Crimson base top-right.
  One stone road (mid lane) diagonal between bases, each side has 2 Guardian
  Pagodas (towers) + 1 Spirit Core. River crosses the other diagonal.
  Spirit-beast camps in the wilds; Abyss Behemoth (boss) in center pit.
- Paper Puppet waves spawn from each core every 30 s and march mid.
- Win: destroy enemy Spirit Core, else more kills at 0:00, else core HP.
- Boss: spawns at 7:00 and 3:00 left. Slayer team gets "Heaven Dragon Qi"
  (+damage, regen) for 90 s.
- Spirit Pills spawn every 45 s at random wild spots (heal + qi + gold).
- Quest: "Slay 20 spirit beasts" -> big stone reward.

## Cultivation (in-match progression)
Levels 1–12 by XP. Realms: Qi Condensation (1–3), Foundation (4–6),
Golden Core (7–9), Nascent Soul (10–12). Each realm breakthrough = light
pillar + banner + stat jump. Ultimate unlocks at Foundation (lv 4).
Spirit Stones (gold) from kills/assists/camps/time; shop sells 6 artifacts.

## Heroes (4)
- Yun Shuang, Frost Sword Immortal (melee bruiser)
- Lei Ze, Thunder Talisman Sage (ranged mage)
- Shi Gang, Stone Fist Monk (tank)
- Hua Ying, Blood Lotus Archer (ranged marksman)
Each: basic attack, 3 skills, ultimate, dodge (i-frames), healing pill.

## Map theming (epic ascend-arena-50z)
Research on other MOBAs (2026-12-05) found five ways to theme maps:
- A. One neutral map, teams shown by colour only (LoL Summoner's Rift, Smite, Mobile Legends).
- B. Opposing themed halves (Dota 2 Radiant/Dire, HoN Legion/Hellbourne): about twice the structures.
- C. Many maps, each themed around its objective (Heroes of the Storm): most costly.
- D. Objective changes the map's look during a match (LoL elemental rift).
- E. Swappable looks over the same layout (Dota 2 terrain options, seasonal looks).
In every one, any hero can play for either team. DotA Allstars started with
side-locked heroes and "All Pick" mode replaced that.

Decision: **A + E + D**.
- One gameplay map. Layout, lanes, camps, objectives and balance stay fixed.
  The theme is a render-only layer; src/game/* never changes for theming.
- Biome presets: palette, sky, fog, bloom, ground-bake params, structure set,
  props and music mode in one config, selected per match (`?biome=<id>`).
  #1 Nine-Peak Valley (current), #2 Sunken Cathedral (gothic ruins, moonlit fog).
  Later candidates: Ashen Frontier (volcanic), Frostfall Pass (snow, ice bridge),
  Sky Ruins (floating islands, cloud sea).
- Behemoth kill shifts weather/time of day for the buff window (visual only).
- Heroes: a neutral cast (mortal adventurers) whose look carries no biome colour.
  Team shown by outline, ground ring and 2-3 accent parts (cape lining, gem/eye
  glow, weapon light) swapped by team: material swap only, no extra draw calls.
- Readability check: a contrast grid of heroes x teams x biomes runs as a test, so
  a new biome or palette cannot hide heroes against the ground.

## Controls
Desktop: WASD move, mouse aims, LMB/J basic, Q/E/R skills, F ultimate,
Space dodge, H heal pill, B shop, Tab scoreboard, Esc pause.
Touch: left joystick, right skill buttons; auto-aim at nearest enemy.

## Code layout
- src/game/  pure TS game logic (no three.js) -> unit-tested with vitest
- src/render/ three.js scene, procedural models, VFX, camera
- src/ui/    DOM HUD (minimap canvas, joystick, buttons, banners, shop)
- src/audio/ WebAudio synth sfx + music
