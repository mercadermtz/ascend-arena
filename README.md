# Ascend Arena

Original 3v3 xianxia (cultivation-fantasy) action arena for the browser, built with Three.js.
You are one cultivator of the Azure Sect, fighting beside two AI allies against three AI rivals
of the Crimson Sect in the Nine-Peak Valley.

The default look is original and generated in code: procedural low-poly heroes, beasts, pagodas
and terrain, procedural VFX, and WebAudio-synthesized sound effects and music. The pagoda, gate,
bridge, lantern, rocks and core models in `public/models/` are built by the Blender scripts in `art/`.

The optional pixel look (`?look=pixel`) uses character sprite sheets in `public/pixel/` that were
drawn with AI image and video tools and then cleaned up onto a fixed pixel grid by the scripts in
`art/style_test/`. No third-party or commercial art, sound or fonts are included.

## License

MIT, see `LICENSE`.

## Run

```bash
npm install
npm run dev        # http://localhost:5199
npm run build      # static build in dist/ (open via any static server)
npm test           # headless simulation tests (vitest)
npm run balance    # 24 mirrored bot-vs-bot matches, prints side/hero balance
npm run typecheck
```

URL options: `?quality=low` (no bloom, cheaper shadows) or `?quality=high`.

## How to play

- Goal: shatter the enemy **Spirit Core** (its two Guardian Pagodas must fall first),
  or lead in kills when the timer ends.
- Desktop: `WASD` move · mouse aim · hold `LMB`/`J` attack · `Q` `E` `R` arts · `F` ultimate
  (unlocks at level 4) · `Space` dodge (brief invulnerability) · `H` healing pill · `B` shop ·
  `Tab` scoreboard · mouse wheel zoom · `Esc` pause.
- Touch: left joystick; tap a skill to auto-aim, or drag from it to aim.
- Cultivation realms: Qi Condensation → Foundation → Golden Core → Nascent Soul (levels 1–12).
- Objectives: Abyss Behemoth (7:00 and 3:00 remaining) grants Heaven Dragon Qi; the Golden Jade
  Toad pays spirit stones; Spirit Pills spawn in the wilds; Paper Puppet waves march every 30 s.

## Heroes

| Hero | Role | Arts |
|---|---|---|
| Yun Shuang, Frost Sword Immortal | Bruiser | Frost Dash · Sword Lotus · Flying Frost Blade · **Ten Thousand Swords Return** |
| Lei Ze, Thunder Talisman Sage | Mage | Thunder Talisman · Lightning Seal · Wind Step · **Heavenly Tribulation** |
| Shi Gang, Stone Fist Monk | Tank | Mountain Leap · Golden Bell · Lion's Roar · **Buddha Palm** |
| Hua Ying, Blood Lotus Archer | Marksman | Petal Volley · Lotus Snare · Petal Drift · **Blood Lotus Bloom** |

## Code layout

- `src/game/` – pure TypeScript simulation (no three.js): units, combat, skills, bots, match rules. Fixed 60 Hz step, seeded RNG.
- `src/render/` – Three.js scene, procedural map, unit models, VFX, bloom.
- `src/ui/` – DOM HUD (minimap, skill buttons, bars, kill feed, shop, scoreboard), input.
- `src/audio/` – synthesized SFX and generative music.
- `tests/` – vitest simulation tests. `tools/` – balance runner and model/audio preview pages.
