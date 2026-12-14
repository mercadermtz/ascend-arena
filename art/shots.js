// Fixed camera shot set for before/after comparisons (docs/THREEJS.md, epic ascend-arena-pdm).
// Load in a browser tab on the dev server with ?autoplay=1&nogov, then: await __shots.go('lane') etc.
// Always ?nogov: a shader-compile spike after load can trip the governor to pixel ratio .85 with post
// off, and that frame is not comparable (audit 23: r81 read 'olive and heavy' only because of it).
// __shots.check() reports the governor state and canvas size; reject any frame where ok is false.
// Pixel A/B diffs: __shots.freeze(true) first pins wind/cloud/river time and centres the vignette (fog critic pdm.158:
// cloud drift and the player-centred vignette moved L by up to 16 between runs). Runs r69-r88 were captured unfrozen.
// Zoom: players reach .62-1.35 (src/ui/input.ts). close = .62, far = 1.35; wide (1.6) and macro (.4) sit outside it and
// are kept for continuity with earlier runs, not for judging what a player sees.
(() => {
  const frames = (n) => new Promise((res) => { let k = 0; const f = () => { if (++k >= n) res(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  const wait = async (cond) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 50)); };
  let started = false;
  async function match() {
    await wait(() => window.__game);
    const g = window.__game;
    if (!started || !g.world || g.world.match.over) {
      g.autoplay = true; g.start('yun'); await wait(() => g.world); started = true; await frames(10);
    }
    return g;
  }
  function look(g, x, z, zoom) {
    const r = g.renderer; r.zoom = zoom; r.camLock = { x, z }; r.camTarget.set(x, 0, z); r.camPos.set(0, 0, 0);
  }
  const SHOTS = {
    async title() { await wait(() => window.__game); const g = window.__game; if (g.world) { location.reload(); } await frames(60); return 'title'; },
    async lane() { const g = await match(); g.skip(70); const p = g.world.heroes().find((u) => u.isPlayer); look(g, p.x, p.z, 0.86); await frames(30); return 'lane fight, game zoom'; },
    // pdm.158: close = the closest zoom a player can reach (wheel min .62, src/ui/input.ts); .4 was unreachable and
    // over-read the haze. macro keeps the old .4 for model-detail checks only.
    async close() { const g = await match(); const p = g.world.heroes().find((u) => u.isPlayer); look(g, p.x, p.z, 0.62); await frames(30); return 'player close-up'; },
    async macro() { const g = await match(); const p = g.world.heroes().find((u) => u.isPlayer); look(g, p.x, p.z, 0.4); await frames(30); return 'model detail (below player zoom)'; },
    async base() { const g = await match(); const c = g.world.units.find((u) => u.kind === 'core' && u.team === 0); look(g, c.x, c.z, 0.86); await frames(30); return 'blue base, core'; },
    async jungle() { const g = await match(); const b = g.world.units.find((u) => u.kind === 'beast' && u.alive); look(g, b.x, b.z, 0.7); await frames(30); return 'jungle camp'; },
    async boss() { const g = await match(); if (g.world.time < 185) g.skip(185 - g.world.time); const b = g.world.units.find((u) => u.kind === 'boss' && u.alive) || g.world.units.find((u) => u.kind === 'boss'); look(g, b.x, b.z, 0.9); await frames(40); return 'boss pit'; },
    async fight() { const g = await match(); g.skip(60); const hs = g.world.heroes().filter((u) => u.alive); let best = hs[0], bn = -1; for (const h of hs) { const n = hs.filter((o) => Math.hypot(o.x - h.x, o.z - h.z) < 9).length; if (n > bn) { bn = n; best = h; } } look(g, best.x, best.z, 0.86); await frames(20); return `teamfight (${bn} heroes)`; },
    async wide() { const g = await match(); look(g, 0, 0, 1.6); await frames(30); return 'wide map'; },
    async far() { const g = await match(); look(g, 0, 0, 1.35); await frames(30); return 'farthest player zoom'; },
  };
  // luminance contrast of grass vs stone path in the current frame (critic #2 metric)
  async function sample() {
    const cv = document.querySelector('canvas');
    const c2 = document.createElement('canvas'); c2.width = cv.width; c2.height = cv.height;
    const ctx = c2.getContext('2d');
    await new Promise((res) => requestAnimationFrame(() => { ctx.drawImage(cv, 0, 0); res(); }));
    const d = ctx.getImageData(0, 0, c2.width, c2.height).data;
    const lin = (v) => (v / 255) ** 2.2;
    const L = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const g = [0, 0, 0, 0], p = [0, 0, 0, 0];
    for (let y = Math.floor(c2.height * 0.15); y < c2.height * 0.8; y += 5) for (let x = Math.floor(c2.width * 0.2); x < c2.width * 0.95; x += 5) {
      const i = (y * c2.width + x) * 4, r = d[i], gg = d[i + 1], b = d[i + 2];
      if (gg > r + 25 && gg > b + 40) { g[0] += r; g[1] += gg; g[2] += b; g[3]++; }
      else if (Math.abs(r - gg) < 14 && Math.abs(gg - b) < 20 && r > 110) { p[0] += r; p[1] += gg; p[2] += b; p[3]++; }
    }
    const avg = (a) => a[3] ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]].map(Math.round) : [0, 0, 0];
    const ga = avg(g), pa = avg(p), lg = L(...ga), lp = L(...pa);
    return { grass: ga, path: pa, contrast: +((Math.max(lg, lp) + 0.05) / (Math.min(lg, lp) + 0.05)).toFixed(2), n: [g[3], p[3]] };
  }
  window.__shots = { list: Object.keys(SHOTS), go: (n) => SHOTS[n](), sample,
    freeze: (on = true) => { window.__game.renderer.captureFreeze = !!on; return on; },
    check: () => { const r = window.__game.renderer, gv = r.governor, cv = r.renderer.domElement; return { ok: !gv.enabled && r.renderer.getPixelRatio() === Math.min(window.devicePixelRatio || 1, r.quality === 'high' ? 2 : 1.25), governor: gv.enabled, pixelRatio: r.renderer.getPixelRatio(), size: [cv.width, cv.height], bloom: r.bloom ? r.bloom.enabled : null }; },
    perf: async () => { const g = await match(); const R = g.renderer.renderer; R.info.autoReset = false; R.info.reset(); const t0 = performance.now(); await frames(60); const ms = (performance.now() - t0) / 60; const out = { calls: Math.round(R.info.render.calls / 60), tris: Math.round(R.info.render.triangles / 60), msPerFrame: +ms.toFixed(2), programs: R.info.programs.length }; R.info.autoReset = true; return out; } };
  return window.__shots.list;
})();
