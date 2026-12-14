// VFX lab (epic ascend-arena-94r): stage heroes at a fixed spot, fire real casts / events, measure the
// picture, freeze the moment for a screenshot. Load in a dev-server tab (?autoplay=1) by evaluating this file.
//
//   await __vfx.setup('lei')            // fresh match, bots idle, no waves, player at SPOT, enemy hero 3.6 m east
//   await __vfx.play('Q', 0.15)         // cast slot 1 at the enemy, measure every frame for 0.15 s, then freeze
//   __vfx.resume()                      // unfreeze (effects continue)
//   await __vfx.clear()                 // wait until no mesh effects are live
//
// play() names: basic | Q | E | R | F | enemyQ.. enemyF | death | levelup | telegraph | tower | boss | recall,
// or a function (vfx, world, player, enemy, spot) => ... to fire one primitive in isolation
// Metrics: white = share of near-white px (all channels > 240) inside the effect box (projected SPOT +- box m),
// worstWhite over the run, frame = same over the whole frame, sat = mean HSV saturation of changed px in the box.
(() => {
  const SPOT = { x: -8, z: 8 };
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  const wait = async (cond, n = 200) => { for (let i = 0; i < n && !cond(); i++) await new Promise((r) => setTimeout(r, 50)); };
  const S = { frozen: false, measuring: false, box: 6, worst: 0, last: null, baseline: null };
  let g, w, r, v, P, E, A;

  function stage() {
    w = g.world; r = g.renderer; v = r.vfx;
    P = w.heroes().find((u) => u.isPlayer);
    E = w.heroes().find((u) => u.team !== P.team);
    A = w.heroes().find((u) => u.team === P.team && u !== P); // an ally, for the owner-opacity check (allyQ..allyF)
    const others = w.heroes().filter((u) => u !== P && u !== E && u !== A);
    const put = (u, x, z, f) => { u.x = u.px = x; u.z = u.pz = z; u.facing = f; u.dash = null; u.targetId = -1; u.anim = 'idle'; u.animT = 0; };
    put(P, SPOT.x, SPOT.z, 0);
    put(E, SPOT.x + 3.6, SPOT.z, Math.PI);
    if (A) put(A, SPOT.x - 0.4, SPOT.z + 3.2, 0);
    for (const o of others) { const s = o.team === 0 ? -1 : 1; put(o, 50 * s, -50 * s, 0); }
    for (const u of [P, E, A]) if (u) { u.level = 9; u.hp = u.stats.maxHp; u.cds.fill(0); u.statuses = []; u.recallAt = 0; }
  }

  async function setup(hero = 'yun') {
    await wait(() => window.__game);
    g = window.__game;
    g.autoplay = false;
    g.start(hero);
    await wait(() => g.world && g.world.time > 0.2);
    w = g.world;
    w.match.nextWaveAt = 1e9;
    w.units = w.units.filter((u) => u.kind !== 'minion');
    if (!w.__origStep) w.__origStep = w.step;
    const orig = w.__origStep;
    w.step = function (dt) { if (S.frozen) return; stage.keep && stage.keep(); return orig.call(this, dt, new Map()); };
    stage();
    stage.keep = () => { for (const u of [P, E]) { u.hp = Math.max(u.hp, u.stats.maxHp * 0.5); u.respawnAt = 0; } };
    r = g.renderer; r.zoom = 0.86; r.camLock = { x: SPOT.x + 1.8, z: SPOT.z }; r.camTarget.set(SPOT.x + 1.8, 0, SPOT.z); r.camPos.set(0, 0, 0);
    if (!r.__origRender) r.__origRender = r.render;
    r.render = function (...a) { r.__origRender.apply(this, a); if (S.measuring) measure(); }; // re-wrap: a reloaded lab has a new S
    for (let i = 0; i < 40; i++) await raf();
    S.baseline = null; S.baseline = grab();
    return { hero, P: P.heroId, E: E.heroId, A: A && A.heroId, spot: SPOT };
  }

  // ---- picture metrics ------------------------------------------------------------------------
  const cv2 = document.createElement('canvas');
  const ctx2 = cv2.getContext('2d', { willReadFrequently: true });
  function grab() {
    const cv = document.querySelector('canvas');
    cv2.width = cv.width >> 1; cv2.height = cv.height >> 1;
    ctx2.drawImage(cv, 0, 0, cv2.width, cv2.height);
    return ctx2.getImageData(0, 0, cv2.width, cv2.height);
  }
  function boxRect() {
    const cam = r.camera, V = cam.position.constructor;
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new V(SPOT.x + 1.8 + a * S.box, b > 0 ? 3 : 0, SPOT.z + b * S.box).project(cam));
    const up = new V(SPOT.x + 1.8, 4, SPOT.z).project(cam);
    pts.push(up);
    const xs = pts.map((p) => (p.x * 0.5 + 0.5) * cv2.width), ys = pts.map((p) => (1 - (p.y * 0.5 + 0.5)) * cv2.height);
    const cl = (n, m) => Math.max(0, Math.min(m, Math.round(n)));
    return [cl(Math.min(...xs), cv2.width), cl(Math.min(...ys), cv2.height), cl(Math.max(...xs), cv2.width), cl(Math.max(...ys), cv2.height)];
  }
  function stats(img) {
    const d = img.data, W = img.width, b = S.baseline?.data;
    const [x0, y0, x1, y1] = boxRect();
    let n = 0, white = 0, pale = 0, ch = 0, satSum = 0, allW = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) allW++;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4, R = d[i], G = d[i + 1], B = d[i + 2];
      n++;
      if (R > 240 && G > 240 && B > 240) white++;
      if (b && Math.abs(R - b[i]) + Math.abs(G - b[i + 1]) + Math.abs(B - b[i + 2]) > 40) {
        ch++; const mx = Math.max(R, G, B), mn = Math.min(R, G, B); satSum += mx ? (mx - mn) / mx : 0;
        // critic r2 #3: 'all > 240' missed cream and lilac cores; pale = bright and nearly unsaturated, effect pixels only
        if (mx > 225 && (mx - mn) / mx < 0.12) pale++;
      }
    }
    return { white: +(white / Math.max(1, n)).toFixed(4), pale: +(pale / Math.max(1, n)).toFixed(4), frame: +(allW / (d.length / 4)).toFixed(4), changed: +(ch / Math.max(1, n)).toFixed(3), sat: ch ? +(satSum / ch).toFixed(3) : 0 };
  }
  function measure() {
    const s = stats(grab());
    S.last = s;
    if (s.white > S.worst) { S.worst = s.white; S.worstAt = +(v.time - S.t0).toFixed(3); } // effect age of the worst frame
    if (s.pale > S.worstPale) { S.worstPale = s.pale; S.worstPaleAt = +(v.time - S.t0).toFixed(3); }
  }

  // ---- effects ---------------------------------------------------------------------------------
  const SLOT = { Q: 1, E: 2, R: 3, F: 4 };
  function fire(name) {
    stage();
    const t = w.time;
    if (typeof name === 'function') { name(v, w, P, E, SPOT); return; } // custom: (vfx, world, player, enemy, spot) => ...
    if (SLOT[name]) { w.tryCast(P, SLOT[name], E.x, E.z); return; }
    if (name.startsWith('enemy')) { w.tryCast(E, SLOT[name.slice(5)], P.x, P.z); return; }
    if (name.startsWith('ally')) { w.tryCast(A, SLOT[name.slice(4)], E.x, E.z); return; }
    switch (name) {
      case 'basic': v.handle({ t: 'basic', unit: P.id, target: E.id, ranged: false }, w); v.handle({ t: 'damage', target: E.id, source: P.id, amount: 80, crit: false, x: E.x, z: E.z, kind: 'basic' }, w); break;
      case 'enemyBasic': v.handle({ t: 'basic', unit: E.id, target: P.id, ranged: false }, w); break;
      case 'death': v.handle({ t: 'death', unit: E.id, killer: P.id, x: E.x, z: E.z }, w); break;
      case 'levelup': v.handle({ t: 'levelup', unit: P.id, level: 5, realm: 2, breakthrough: true }, w); break;
      case 'recall': v.handle({ t: 'recall', unit: P.id, phase: 'done' }, w); break;
      case 'telegraph': w.spawnZone({ owner: E.id, team: E.team, x: P.x, z: P.z, radius: 4.5, kind: 'bossSlam', delay: 1.1, ticks: 1, life: 1.3, onTrigger: () => {} }); break;
      case 'tower': v.handle({ t: 'death', unit: w.units.find((u) => u.kind === 'tower').id, killer: P.id, x: SPOT.x + 1.8, z: SPOT.z }, w); break;
      case 'boss': v.handle({ t: 'zone', zone: -1, kind: 'bossSlam', x: SPOT.x + 1.8, z: SPOT.z, radius: 6.5, phase: 'trigger' }, w); break;
      default: throw new Error('unknown effect ' + name);
    }
    void t;
  }

  async function play(name, snapAt = 0.15, box = 6) {
    resume();
    S.box = box; S.worst = 0; S.last = null;
    await raf(); // fire right after a frame: the first update then gets one frame of dt, not the eval stall (dt clamps at .25 s)
    // effects advance a fixed 1/60 s per rendered frame while measuring: a stalled lab tab (dt up to .25 s) skipped
    // whole effects, so snapshots landed at random ages
    if (!v.__origUpdate) v.__origUpdate = v.update;
    const upd = v.__origUpdate;
    v.update = function (ww, dt, ...rest) { return upd.call(this, ww, dt > 0 ? 1 / 60 : 0, ...rest); };
    S.t0 = v.time; S.worstAt = 0; S.worstPale = 0; S.worstPaleAt = 0;
    fire(name);
    const t0 = v.time; // effect clock (advances with render dt), so a snapshot lands at the same effect age every run
    S.measuring = true;
    for (let i = 0; i < 600 && v.time - t0 < snapAt; i++) await raf();
    S.frozen = true;
    v.update = function () {};
    await raf(); await raf();
    S.measuring = false;
    return { name: typeof name === 'function' ? 'fn' : name, snapAt, worstWhite: S.worst, worstAt: S.worstAt, worstPale: S.worstPale, worstPaleAt: S.worstPaleAt, ...S.last, liveFx: v.fx.length, programs: r.renderer.info.programs.length };
  }
  function resume() { S.frozen = false; if (v && v.__origUpdate) { v.update = v.__origUpdate; } }
  async function clear() {
    resume();
    for (let i = 0; i < 120 && (v.fx.length > 0 || w.zones.length > 0 || w.projectiles.length > 0); i++) await raf();
    for (let i = 0; i < 70; i++) await raf(); // let particles finish
    stage();
    return { liveFx: v.fx.length, zones: w.zones.length };
  }
  async function perf(n = 120) {
    const R = r.renderer; R.info.autoReset = false; R.info.reset();
    const t0 = performance.now(); for (let i = 0; i < n; i++) await raf();
    const out = { calls: Math.round(R.info.render.calls / n), ms: +((performance.now() - t0) / n).toFixed(2), programs: R.info.programs.length };
    R.info.autoReset = true; return out;
  }
  /** re-grab the no-effects reference picture (after a zoom change), once effects have cleared */
  async function rebase() { await clear(); for (let i = 0; i < 10; i++) await raf(); S.baseline = grab(); return true; }
  window.__vfx = { setup, play, resume, clear, perf, rebase, stage: () => stage(), get state() { return { ...S, baseline: !!S.baseline }; } };
  return 'vfxlab ready';
})();
