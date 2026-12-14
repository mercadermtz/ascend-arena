import './ui/style.css';
import { GameAudio, type SfxName } from './audio/audio';
import { BotBrain, type Difficulty } from './game/ai';
import { HEROES, HERO_IDS, REALMS, itemById, teamName } from './game/data';
import type { GameEvent, HeroId } from './game/types';
import { World, type HeroInput, type HeroSetup } from './game/world';
import { modelsSettled, preloadModels } from './render/assets';
import { GameRenderer, type Quality } from './render/scene';
import { HERO_GLYPH, HERO_GRAD, Hud } from './ui/hud';
import { InputController } from './ui/input';

const DT = 1 / 60;
const SAVE_KEY = 'ascend-arena:settings';

interface Settings { hero: HeroId; difficulty: Difficulty; quality: Quality; master: number; music: number; sfx: number; duration: number }
const defaults: Settings = { hero: 'yun', difficulty: 'adept', quality: 'high', master: 0.8, music: 0.5, sfx: 0.8, duration: 600 };
function loadSettings(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') }; } catch { return { ...defaults }; }
}
function saveSettings(s: Settings) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* ignore */ } }

const params = new URLSearchParams(location.search);
let autoplay = params.has('autoplay');
const settings = loadSettings();
if (params.get('quality') === 'low' || params.get('quality') === 'high') settings.quality = params.get('quality') as Quality;
if (!params.has('quality') && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) && !localStorage.getItem(SAVE_KEY)) settings.quality = 'low';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const menuRoot = document.getElementById('menu') as HTMLDivElement;
const overlayRoot = document.getElementById('overlay') as HTMLDivElement;
const loading = document.getElementById('loading');

const modelsReady = preloadModels();
const renderer = new GameRenderer(canvas, settings.quality);
modelsSettled().then(() => renderer.map.upgradeProps?.()); // Blender props replace code-built ones (pdm.5); pdm.157: after every load settles, not at the 8 s timeout (upgradeProps runs once)
const hud = new Hud(document.body);
hud.show(false);
const input = new InputController(canvas, hud, renderer);
const audio = new GameAudio();
audio.setVolumes(settings.master, settings.music, settings.sfx);

let world: World | null = null;
let bots: BotBrain | null = null;
let state: 'menu' | 'playing' | 'paused' | 'shop' | 'results' = 'menu';
let acc = 0;
let last = performance.now();
let scoreboardOpen = false;
let resultsShownAt = 0;
let introUntil = 0;

input.bindPlayer(() => world?.player);
window.addEventListener('resize', () => renderer.resize());

// ------------------------------------------------------------------ menus
function h(html: string): HTMLElement {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}
function click(root: HTMLElement, sel: string, fn: (e: Event) => void) {
  root.querySelectorAll<HTMLElement>(sel).forEach((n) => n.addEventListener('click', (e) => { audio.unlock(); audio.play('uiClick'); fn(e); }));
}

function showTitle() {
  state = 'menu';
  renderer.setMenuMode(true);
  hud.show(false);
  input.enabled = false;
  overlayRoot.innerHTML = '';
  menuRoot.innerHTML = '';
  const t = h(`<div class="title">
    <div class="logo"><div class="cn">登 天 武 場</div><div class="en">ASCEND ARENA</div><div class="tag">A 3v3 CULTIVATION BATTLE IN THE NINE-PEAK VALLEY</div></div>
    <div class="row"><button class="btn" data-play>Enter the Arena</button><button class="btn ghost" data-help>How to Play</button><button class="btn ghost" data-settings>Settings</button></div>
    <div class="foot">Original game · procedural art & synthesized audio · desktop (keyboard + mouse) and touch</div>
  </div>`);
  menuRoot.appendChild(t);
  click(t, '[data-play]', showSelect);
  click(t, '[data-help]', () => showHelp(showTitle));
  click(t, '[data-settings]', () => showSettings(showTitle));
  audio.music('menu');
}

function heroCard(id: HeroId, sel: boolean) {
  const d = HEROES[id];
  return `<div class="card ${sel ? 'sel' : ''}" data-hero="${id}"><div class="bust"><img alt="" src="${renderer.heroPortrait(id)}"><div class="glyph" style="background:${HERO_GRAD[id]}">${HERO_GLYPH[id]}</div></div><div class="nm">${d.name}</div><div class="ti">${d.title}</div><div class="ro">${d.role}</div><div class="stars">${'◆'.repeat(d.difficulty)}${'◇'.repeat(3 - d.difficulty)} difficulty</div></div>`;
}

function showSelect() {
  menuRoot.innerHTML = '';
  renderer.setMenuMode(true);
  const render = () => {
    renderer.setShowcase(settings.hero);
    const d = HEROES[settings.hero];
    const keys = ['Q', 'E', 'R', 'F'];
    const sk = d.skills.map((s, i) => `<div><kbd>${keys[i]}</kbd><b>${s.name}</b><br>${s.desc}</div>`).join('');
    const seg = (name: string, opts: [string, string][], cur: string) => `<span class="lbl">${name}</span><span class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</span>`;
    const el = h(`<div class="select">
      <h1>Choose Your Cultivator</h1>
      <div class="detail"><div class="lore">“${d.lore}”</div><div class="sk">${sk}</div></div>
      <div class="cards">${HERO_IDS.map((id) => heroCard(id, id === settings.hero)).join('')}</div>
      <div class="opts">${seg('Rivals', [['novice', 'Novice'], ['adept', 'Adept'], ['master', 'Master']], settings.difficulty)}
        ${seg('Length', [['300', '5 min'], ['600', '10 min']], String(settings.duration))}
        <button class="btn ghost" data-back>Back</button><button class="btn" data-go>Begin Battle</button></div>
    </div>`);
    menuRoot.innerHTML = '';
    menuRoot.appendChild(el);
    click(el, '[data-hero]', (e) => { settings.hero = (e.currentTarget as HTMLElement).dataset.hero as HeroId; saveSettings(settings); render(); });
    el.querySelectorAll<HTMLElement>('[data-seg] button').forEach((b) => b.addEventListener('click', () => {
      audio.play('uiClick');
      const seg = (b.parentElement as HTMLElement).dataset.seg;
      if (seg === 'Rivals') settings.difficulty = b.dataset.v as Difficulty;
      if (seg === 'Length') settings.duration = Number(b.dataset.v);
      saveSettings(settings);
      render();
    }));
    click(el, '[data-back]', () => { renderer.setShowcase(null); renderer.camPos.set(0, 0, 0); showTitle(); });
    click(el, '[data-go]', () => { renderer.setShowcase(null); startMatch(); });
  };
  render();
}

function showHelp(back: () => void) {
  // pdm.39: sectioned two-column layout + key table (was 8 run-on bullets, ~120 chars per line)
  const el = h(`<div class="overlay"><div class="panel help"><h2>How to Play</h2><div class="cols">
    <section><h3>Goal</h3><p>Shatter the enemy <b>Spirit Core</b>. Its two Guardian Pagodas must fall first. If time runs out, the sect with more kills wins.</p>
      <h3>Controls</h3><dl class="keys">
        <dt><kbd>WASD</kbd></dt><dd>Move (arrows too; touch: left stick)</dd>
        <dt><kbd>LMB</kbd> <kbd>J</kbd></dt><dd>Attack, hold; locks onto the nearest foe. Aim with the mouse</dd>
        <dt><kbd>Q</kbd> <kbd>E</kbd> <kbd>R</kbd></dt><dd>Arts</dd>
        <dt><kbd>F</kbd></dt><dd>Ultimate (awakens at Foundation realm, level 4)</dd>
        <dt><kbd>Space</kbd></dt><dd>Dodge, brief invulnerability</dd>
        <dt><kbd>H</kbd></dt><dd>Healing pill</dd>
        <dt><kbd>B</kbd></dt><dd>Spirit Market</dd>
      </dl><p class="note">On touch: tap a button to auto-aim, or drag from it to aim.</p></section>
    <section><h3>Growth</h3><p><b>Cultivate:</b> gain qi from kills to rise through the realms: Qi Condensation → Foundation → Golden Core → Nascent Soul.</p>
      <p><b>Spirit stones</b> buy artifacts at the Spirit Market. Spirit Pills appear in the wilds; grab them for health and stones.</p>
      <h3>The Wilds</h3><p><b>The Abyss Behemoth</b> awakens at 7:00 and 3:00. Slay it for <b>Heaven Dragon Qi</b>. The Golden Jade Toad in the east pond pays stones to every member of the sect that slays it.</p>
      <p>Paper Puppets march down the stone road every 30 s. Pagodas hit hard: let your puppets walk in first.</p>
      <p>Your fountain heals you. The enemy fountain will burn you.</p></section>
  </div><div style="text-align:right;margin-top:14px"><button class="btn" data-close>Got it</button></div></div></div>`);
  overlayRoot.innerHTML = '';
  overlayRoot.appendChild(el);
  click(el, '[data-close]', () => { overlayRoot.innerHTML = ''; back(); });
}

function showSettings(back: () => void) {
  const el = h(`<div class="overlay"><div class="panel"><h2>Settings</h2>
    <div class="slider"><span class="lbl">Master</span><input type="range" min="0" max="1" step="0.05" value="${settings.master}" data-k="master" style="--p:${settings.master * 100}%"></div>
    <div class="slider"><span class="lbl">Music</span><input type="range" min="0" max="1" step="0.05" value="${settings.music}" data-k="music" style="--p:${settings.music * 100}%"></div>
    <div class="slider"><span class="lbl">Effects</span><input type="range" min="0" max="1" step="0.05" value="${settings.sfx}" data-k="sfx" style="--p:${settings.sfx * 100}%"></div>
    <div class="slider"><span class="lbl">Graphics</span><span class="seg" data-q><button data-v="high" class="${settings.quality === 'high' ? 'on' : ''}">High</button><button data-v="low" class="${settings.quality === 'low' ? 'on' : ''}">Fast</button></span></div>
    <p style="font-size:12px;color:#a9a190">High adds bloom and soft shadows. Changing it reloads the page.</p>
    <div style="text-align:right"><button class="btn" data-close>Done</button></div></div></div>`);
  overlayRoot.innerHTML = '';
  overlayRoot.appendChild(el);
  el.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((inp) => inp.addEventListener('input', () => {
    (settings as unknown as Record<string, number>)[inp.dataset.k!] = Number(inp.value);
    inp.style.setProperty('--p', Number(inp.value) * 100 + '%');
    audio.setVolumes(settings.master, settings.music, settings.sfx);
    saveSettings(settings);
  }));
  el.querySelectorAll<HTMLElement>('[data-q] button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.v !== settings.quality) { settings.quality = b.dataset.v as Quality; saveSettings(settings); location.reload(); }
  }));
  click(el, '[data-close]', () => { overlayRoot.innerHTML = ''; back(); });
}

// ------------------------------------------------------------------ match lifecycle
const NAMES: Record<HeroId, string[]> = {
  yun: ['Yun Shuang', 'Bai Xue', 'Ling Han'],
  lei: ['Lei Ze', 'Mo Yan', 'Zhao Ming'],
  shi: ['Shi Gang', 'Tie Shan', 'Ku Mu'],
  hua: ['Hua Ying', 'Liu Fei', 'Qiao Yue'],
};

function pickLineup(playerHero: HeroId): HeroSetup[] {
  const others = HERO_IDS.filter((x) => x !== playerHero);
  const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const allies = shuffle(others).slice(0, 2);
  const enemies = shuffle(HERO_IDS).slice(0, 3);
  const used = new Map<HeroId, number>();
  const nameFor = (id: HeroId) => { const n = used.get(id) ?? 0; used.set(id, n + 1); return NAMES[id][n % 3]; };
  return [
    { heroId: playerHero, team: 0, isPlayer: true, name: nameFor(playerHero) },
    ...allies.map((id) => ({ heroId: id, team: 0 as const, isPlayer: false, name: nameFor(id) })),
    ...enemies.map((id) => ({ heroId: id, team: 1 as const, isPlayer: false, name: nameFor(id) })),
  ];
}

async function startMatch() {
  audio.unlock();
  await modelsReady;
  menuRoot.innerHTML = '';
  overlayRoot.innerHTML = '';
  renderer.clearUnits();
  renderer.setMenuMode(false);
  const seed = Math.floor(Math.random() * 1e9);
  world = new World(pickLineup(settings.hero), seed, settings.duration);
  bots = new BotBrain(settings.difficulty, settings.difficulty === 'master' ? 'adept' : settings.difficulty);
  hud.reset();
  hud.setHero(settings.hero);
  hud.show(true);
  input.enabled = true;
  state = 'playing';
  acc = 0;
  introUntil = 2.5;
  world.events.push({ t: 'announce', text: 'Welcome to the Nine-Peak Valley', sub: 'Shatter the Crimson Spirit Core', team: 0, style: 'big' });
  audio.play('gong');
  audio.music('battle');
  void renderer.warmup();
}

function togglePause() {
  if (state === 'playing') {
    state = 'paused';
    input.enabled = false;
    const el = h(`<div class="overlay"><div class="panel" style="text-align:center;min-width:300px"><h2>Meditation</h2><p style="color:#cfc6b2">The battle is paused.</p>
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px"><button class="btn" data-resume>Resume</button><button class="btn ghost" data-help>How to Play</button><button class="btn ghost" data-settings>Settings</button><button class="btn ghost danger" data-quit style="margin-top:14px">Abandon Battle</button></div></div></div>`);
    overlayRoot.innerHTML = '';
    overlayRoot.appendChild(el);
    click(el, '[data-resume]', togglePause);
    click(el, '[data-help]', () => showHelp(() => { state = 'playing'; togglePause(); }));
    click(el, '[data-settings]', () => showSettings(() => { state = 'playing'; togglePause(); }));
    click(el, '[data-quit]', () => { overlayRoot.innerHTML = ''; world = null; renderer.clearUnits(); showTitle(); });
  } else if (state === 'paused') {
    overlayRoot.innerHTML = '';
    state = 'playing';
    input.enabled = true;
  }
}

function toggleShop() {
  if (!world?.player) return;
  if (state === 'playing') {
    state = 'shop';
    input.enabled = false;
    renderShop();
  } else if (state === 'shop') {
    overlayRoot.innerHTML = '';
    state = 'playing';
    input.enabled = true;
  }
}

function renderShop() {
  const p = world!.player!;
  const el = h(`<div class="overlay">${hud.shopHtml(p)}</div>`);
  overlayRoot.innerHTML = '';
  overlayRoot.appendChild(el);
  el.querySelectorAll<HTMLElement>('[data-item]').forEach((n) => n.addEventListener('click', () => {
    if (world!.buyItem(p, n.dataset.item!)) { audio.play('buy'); renderShop(); }
    else audio.play('denied');
  }));
  click(el, '[data-close]', toggleShop);
  el.addEventListener('click', (e) => { if (e.target === el) toggleShop(); });
}

input.onAction = (a) => {
  if (a === 'shop') { if (state === 'playing' || state === 'shop') toggleShop(); }
  if (a === 'pause') { if (state === 'shop') toggleShop(); else if (state === 'playing' || state === 'paused') togglePause(); }
  if (a === 'score' && world) { scoreboardOpen = true; renderScoreboard(); }
  if (a === 'scoreUp') { scoreboardOpen = false; if (state === 'playing') overlayRoot.innerHTML = ''; }
};
hud.shopBtn.addEventListener('click', () => { audio.play('uiClick'); toggleShop(); });
hud.pauseBtn.addEventListener('click', () => { audio.play('uiClick'); togglePause(); });
// pdm.51 r1: a portrait phone sees the rotate card, so pause the battle instead of letting the hero die behind it
const portraitMq = matchMedia('(orientation: portrait) and (pointer: coarse) and (max-width: 600px)');
const pauseIfPortrait = () => { if (portraitMq.matches && state === 'playing') togglePause(); };
portraitMq.addEventListener('change', pauseIfPortrait);
setInterval(pauseIfPortrait, 1000); // also covers a match that starts while already in portrait

function renderScoreboard() {
  if (!world || state !== 'playing') return;
  overlayRoot.innerHTML = `<div class="overlay" style="background:rgba(5,8,14,.35);pointer-events:none">${hud.scoreboardHtml(world)}</div>`;
}

function showResults() {
  if (!world) return;
  state = 'results';
  input.enabled = false;
  const m = world.match;
  const p = world.player!;
  const won = m.winner === 0;
  const draw = m.winner === -1;
  audio.music(won ? 'victory' : 'defeat');
  audio.play(won ? 'victory' : 'defeat');
  const el = h(`<div class="overlay resultsov ${won ? 'win' : 'lose'}"><div class="panel results">
    <div class="banner"><span class="orn"></span><h1 class="verdict ${won ? 'win' : 'lose'}">${draw ? 'STALEMATE' : won ? 'VICTORY' : 'DEFEAT'}</h1><span class="orn"></span></div>
    <div class="verdict-cn">${draw ? '勝負未分' : won ? '登 天 得 勝' : '道 心 未 堅'}</div>
    <div class="reason">${m.reason}</div>
    <div class="stats">
      <div><b>${p.kills}/${p.deaths}/${p.assists}</b><span>K / D / A</span></div>
      <div><b>${p.level}</b><span>${REALMS[Math.min(3, Math.floor((p.level - 1) / 3))]}</span></div>
      <div><b>${Math.round(p.dmgDealt).toLocaleString()}</b><span>Damage dealt</span></div>
      <div><b>${p.beastKills}</b><span>Beasts slain</span></div>
      <div><b>${p.items.map((i) => itemById(i).icon).join('') || '—'}</b><span>Artifacts</span></div>
    </div>
    ${hud.scoreboardHtml(world).replace('<div class="panel sb">', '<div class="sb">').replace('<h2>Battle Record</h2>', '')}
    <div style="display:flex;gap:10px;justify-content:center;margin-top:16px"><button class="btn" data-again>Fight Again</button><button class="btn ghost" data-select>Change Cultivator</button><button class="btn ghost" data-title>Title</button></div>
  </div></div>`);
  overlayRoot.innerHTML = '';
  overlayRoot.appendChild(el);
  hud.show(false); // pdm.31: the battlefield, not the HUD, is the backdrop
  const unlock = () => { renderer.camLock = null; renderer.zoom = 0.86; };
  click(el, '[data-again]', () => { unlock(); startMatch(); });
  click(el, '[data-select]', () => { unlock(); overlayRoot.innerHTML = ''; world = null; renderer.clearUnits(); hud.show(false); renderer.setMenuMode(true); showSelect(); });
  click(el, '[data-title]', () => { unlock(); world = null; renderer.clearUnits(); showTitle(); });
}

// ------------------------------------------------------------------ audio mapping
const SKILL_SFX: Record<string, SfxName[]> = {
  yun: ['dash', 'swordWhoosh', 'frostBlade', 'swordRain'],
  lei: ['talisman', 'talisman', 'dash', 'thunder'],
  shi: ['dash', 'bell', 'roar', 'palm'],
  hua: ['arrow', 'lotus', 'dash', 'bloom'],
};
function playEvents(events: GameEvent[], w: World) {
  const p = w.player;
  const lx = p ? p.x : 0, lz = p ? p.z : 0;
  for (const e of events) {
    switch (e.t) {
      case 'cast': {
        const u = w.get(e.unit);
        if (!u?.heroId) break;
        const name = e.skill === 'pill' ? 'pill' : e.slot === 5 ? 'dodge' : SKILL_SFX[u.heroId][e.slot - 1];
        if (name) audio.playAt(name, e.x, e.z, lx, lz, { volume: u.isPlayer ? 1 : 0.8 });
        break;
      }
      case 'basic': {
        const u = w.get(e.unit);
        if (!u) break;
        if (u.kind === 'tower' || u.kind === 'core') audio.playAt('towerShot', u.x, u.z, lx, lz, { volume: 0.7 });
        else if (u.kind === 'hero') audio.playAt(e.ranged ? (u.heroId === 'hua' ? 'arrow' : 'talisman') : 'slash', u.x, u.z, lx, lz, { volume: u.isPlayer ? 0.7 : 0.45 });
        break;
      }
      case 'damage': {
        if (e.source !== w.playerId && e.target !== w.playerId) {
          const t = w.get(e.target);
          if (t && t.kind === 'hero') audio.playAt('hit', e.x, e.z, lx, lz, { volume: 0.35 });
          break;
        }
        audio.playAt(e.crit ? 'crit' : e.amount > 200 ? 'hitHeavy' : 'hit', e.x, e.z, lx, lz, { volume: e.target === w.playerId ? 0.8 : 0.6 });
        break;
      }
      case 'zone':
        if (e.phase === 'trigger') {
          const map: Record<string, SfxName> = { lightningSeal: 'thunder', bolt: 'thunder', quake: 'quake', buddhaPalm: 'palm', lotusTrap: 'lotus', bossSlam: 'quake', toadQuake: 'quake', roar: 'roar' };
          if (map[e.kind]) audio.playAt(map[e.kind], e.x, e.z, lx, lz);
        }
        break;
      case 'projectile':
        if (e.phase === 'hit' && e.kind === 'thunderTalisman') audio.playAt('thunder', e.x, e.z, lx, lz, { volume: 0.6 });
        break;
      case 'kill':
        if (e.killer === w.playerId || e.assists.includes(w.playerId)) audio.play('kill');
        else if (e.victim === w.playerId) audio.play('death');
        break;
      case 'levelup':
        if (e.unit === w.playerId) audio.play(e.breakthrough ? 'breakthrough' : 'levelUp');
        break;
      case 'pickup': if (e.unit === w.playerId) audio.play('pill'); break;
      case 'gold': if (e.unit === w.playerId && e.amount >= 20) audio.play('coin', { volume: 0.5 }); break;
      case 'structure': if (e.destroyed) audio.play('towerFall'); break;
      case 'announce': if (e.style === 'boss') audio.play('bossRoar'); else if (e.style === 'kill' || e.style === 'big') audio.play('gong', { volume: 0.6 }); break;
      case 'dodge': { const u = w.get(e.unit); if (u?.isPlayer) audio.play('dodge'); break; }
      case 'recall': if (e.unit === w.playerId) audio.play(e.phase === 'done' ? 'breakthrough' : e.phase === 'start' ? 'bell' : 'denied', { volume: 0.5 }); break;
    }
  }
}

// ------------------------------------------------------------------ main loop
let fpsT = 0, fpsN = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.25) dt = 0.25;
  fpsT += dt; fpsN++;
  if (fpsT > 1) { (window as unknown as { __fps: number }).__fps = fpsN / fpsT; fpsT = 0; fpsN = 0; }

  if (world && state === 'playing') {
    if (renderer.hitStop > 0) { renderer.hitStop -= dt; acc += dt * 0.15; } else acc += dt;
    let steps = 0;
    while (acc >= DT && steps < 5) {
      const inputs = new Map<number, HeroInput>();
      for (const u of world.heroes()) {
        if (u.isPlayer && !autoplay) inputs.set(u.id, input.sample());
        else inputs.set(u.id, bots!.think(world, u));
      }
      world.step(DT, inputs);
      const ev = world.drainEvents();
      renderer.handleEvents(ev, world);
      hud.handleEvents(ev, world, renderer);
      playEvents(ev, world);
      acc -= DT;
      steps++;
    }
    if (steps === 5) acc = 0;
    if (world.match.over) {
      if (!resultsShownAt) {
        resultsShownAt = performance.now();
        // pdm.31: end-of-match camera beat: swing onto the fallen core (or the player on a timeout)
        const loser = world.match.winner === 0 ? 1 : world.match.winner === 1 ? 0 : -1;
        const core = loser >= 0 ? world.units.find((u) => u.kind === 'core' && u.team === loser) : undefined;
        const at = core ?? world.player;
        if (at) {
          // the results panel docks right: shift the target along camera-right so the fallen core sits in the open left third
          const e = renderer.camera.matrixWorld.elements; // column 0 = camera right
          const rl = Math.hypot(e[0], e[2]) || 1;
          renderer.camLock = { x: at.x + (e[0] / rl) * 8.7, z: at.z + (e[2] / rl) * 8.7 };
          renderer.zoom = 0.86 * 0.85;
        }
      }
      if (performance.now() - resultsShownAt > 3500) { resultsShownAt = 0; showResults(); }
    }
    // intensity music
    const p = world.player;
    if (p && Math.floor(world.time * 2) % 4 === 0) {
      const fighting = world.heroes().some((h) => h.alive && h.team === 1 && Math.hypot(h.x - p.x, h.z - p.z) < 14);
      audio.music(fighting || world.match.duration - world.time < 60 ? 'intense' : 'battle');
    }
    if (scoreboardOpen && Math.floor(world.time * 4) % 2 === 0) renderScoreboard();
  }

  if (world) {
    const alpha = state === 'playing' ? acc / DT : 1;
    const p = world.player;
    renderer.render(world, alpha, state === 'playing' ? dt : 0, p);
    if (p && state === 'playing') {
      const prev = input.aimPreview(p);
      if (prev.show && p.alive) {
        if (prev.slot === 0) renderer.setAim(true, p.x, p.z, p.stats.atkRange + 1, 'dir', prev.ax, prev.az, 0, 0.25);
        else {
          const sk = HEROES[p.heroId!].skills[prev.slot - 1];
          renderer.setAim(true, p.x, p.z, sk.range || sk.radius || 4, sk.aim, prev.ax, prev.az, sk.radius ?? 2, sk.width ?? 1);
        }
      } else renderer.setAim(false);
    } else renderer.setAim(false);
    hud.update(world, renderer, alpha);
    void introUntil;
  } else {
    renderer.render(null, 1, dt);
  }
}

// debug / automation hooks
(window as unknown as Record<string, unknown>).__game = {
  get world() { return world; },
  get state() { return state; },
  start: (hero?: HeroId) => { if (hero) settings.hero = hero; startMatch(); },
  set autoplay(v: boolean) { autoplay = v; },
  /** fast-forward the simulation (bots drive every hero) */
  skip: (seconds: number) => {
    if (!world || !bots) return;
    for (let t = 0; t < seconds && !world.match.over; t += DT) {
      const inputs = new Map<number, HeroInput>();
      for (const u of world.heroes()) inputs.set(u.id, bots.think(world, u));
      world.step(DT, inputs);
      const ev = world.drainEvents();
      hud.handleEvents(ev.filter((e) => e.t === 'feed'), world, renderer);
    }
  },
  renderer,
  settings,
  input,
  hud,
};


// pdm.46: hold the loader until the Blender props have swapped in (cap 4 s), let two frames render, then fade,
// so the title never shows stand-in props popping to final ones
if (loading) {
  const reveal = () => requestAnimationFrame(() => requestAnimationFrame(() => { loading.classList.add('out'); setTimeout(() => loading.remove(), 700); }));
  Promise.race([modelsReady.then(() => undefined), new Promise((r) => setTimeout(r, 4000))]).then(reveal);
}
showTitle();
requestAnimationFrame(frame);
