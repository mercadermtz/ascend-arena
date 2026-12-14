import {
  BOSS_PIT, BUILDS, CAMPS, FOUNTAIN, HEROES, ITEMS, LANE, MAP_HALF, MAX_ITEMS, OBSTACLES, QUEST_TARGET, REALMS, SLOT_ULT,
  TOAD_PIT, ULT_LEVEL, itemById, realmOf, teamName, xpToNext,
} from '../game/data';
import type { GameEvent, HeroId, Unit } from '../game/types';
import type { World } from '../game/world';
import type { GameRenderer } from '../render/scene';

export const HERO_GLYPH: Record<HeroId, string> = { yun: '霜', lei: '雷', shi: '石', hua: '華' };
export const SKILL_GLYPH: Record<HeroId, string[]> = {
  yun: ['突', '莲', '飛', '萬'],
  lei: ['符', '印', '風', '劫'],
  shi: ['躍', '鐘', '吼', '掌'],
  hua: ['箭', '陷', '飄', '綻'],
};
export const HERO_GRAD: Record<HeroId, string> = {
  yun: 'radial-gradient(circle at 40% 35%, #d8f6ff, #2b7fb8 75%)',
  lei: 'radial-gradient(circle at 40% 35%, #fff0a8, #4b3b9a 75%)',
  shi: 'radial-gradient(circle at 40% 35%, #ffe2a6, #b3591a 75%)',
  hua: 'radial-gradient(circle at 40% 35%, #ffd0e0, #a3123a 75%)',
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const fmtTime = (s: number) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

interface BarEl { root: HTMLDivElement; nm: HTMLDivElement; fill: HTMLElement; shield: HTMLElement; lag: HTMLElement; st: HTMLDivElement; lastHp: number; kind: string }

export class Hud {
  root: HTMLDivElement;
  floaters: HTMLDivElement;
  private scoreA: HTMLDivElement;
  private scoreB: HTMLDivElement;
  private clock: HTMLDivElement;
  private objective: HTMLDivElement;
  minimap: HTMLCanvasElement;
  private mctx: CanvasRenderingContext2D;
  private questbox: HTMLDivElement;
  private gold: HTMLSpanElement;
  shopBtn: HTMLButtonElement;
  pauseBtn: HTMLButtonElement;
  private feed: HTMLDivElement;
  private announce: HTMLDivElement;
  private portrait: HTMLDivElement;
  private pName: HTMLDivElement;
  private pRealm: HTMLDivElement;
  private hpFill: HTMLElement;
  private hpShield: HTMLElement;
  private hpText: HTMLSpanElement;
  private xpFill: HTMLElement;
  private statRow: HTMLDivElement;
  private itemsRow: HTMLDivElement;
  skillBtns: HTMLDivElement[] = []; // index = slot (0 = attack)
  private cdEls: HTMLDivElement[] = [];
  private lastReady: boolean[] = [];
  joystick: HTMLDivElement;
  knob: HTMLDivElement;
  keyhint: HTMLDivElement;
  private panel!: HTMLDivElement;
  private panelRect: DOMRect | null = null;
  private panelRectAt = 0;
  private death: HTMLDivElement;
  private deathT: HTMLElement;
  private bars = new Map<number, BarEl>();
  private announceQ: { e: Extract<GameEvent, { t: 'announce' }>; }[] = [];
  private announceUntil = 0;
  private tmp = { x: 0, y: 0, visible: false };
  private heroId: HeroId = 'yun';
  private arrows = new Map<number, HTMLDivElement>();
  private lowHp: HTMLDivElement;
  private killBanner: HTMLDivElement;
  private dodgeWarn: HTMLDivElement;
  private minimapBg: HTMLCanvasElement | null = null;
  touchMode = false;

  constructor(parent: HTMLElement) {
    this.root = el('div');
    this.root.id = 'hud';
    // pdm.51: portrait phones get a rotate card (CSS decides when it shows)
    const rot = el('div', 'rotatehint', '<div class="ph"></div><b>Turn your device</b><span>The arena is fought in landscape.</span>');
    this.root.appendChild(rot);
    this.floaters = el('div');
    this.floaters.id = 'floaters';
    this.root.appendChild(this.floaters);

    const top = el('div', 'topbar');
    this.scoreA = el('div', 'score az', '0');
    this.clock = el('div', 'clock', '10:00');
    this.scoreB = el('div', 'score cr', '0');
    top.append(this.scoreA, this.clock, this.scoreB);
    this.objective = el('div', 'objective');
    this.minimap = el('canvas', 'minimap interactive');
    this.minimap.width = this.minimap.height = 336;
    this.mctx = this.minimap.getContext('2d')!;
    this.questbox = el('div', 'questbox');

    const tr = el('div', 'topright');
    const gb = el('div', 'goldbox interactive');
    this.gold = el('span', '', '◆ 0');
    this.shopBtn = el('button', 'shopbtn', 'SHOP [B]');
    gb.append(this.gold, this.shopBtn);
    this.pauseBtn = el('button', 'iconbtn', '☰');
    tr.append(gb, this.pauseBtn);
    this.feed = el('div', 'killfeed');
    this.announce = el('div', 'announce');

    const pp = el('div', 'playerpanel');
    this.panel = pp;
    this.portrait = el('div', 'portrait');
    const info = el('div', 'pinfo');
    this.pName = el('div', 'nm');
    this.pRealm = el('div', 'realm');
    const hp = el('div', 'hpbar');
    this.hpFill = el('i');
    this.hpShield = el('s');
    this.hpText = el('span');
    hp.append(this.hpFill, this.hpShield, this.hpText);
    const xp = el('div', 'xpbar');
    this.xpFill = el('i');
    xp.append(this.xpFill);
    this.statRow = el('div', 'statrow');
    this.itemsRow = el('div', 'items');
    info.append(this.pName, this.pRealm, hp, xp, this.statRow, this.itemsRow);
    pp.append(this.portrait, info);

    const skills = el('div', 'skills');
    const mk = (cls: string, glyph: string, key: string) => {
      const b = el('div', `sbtn interactive ${cls}`, `<span class="g">${glyph}</span><span class="key">${key}</span>`);
      const cd = el('div', 'cd');
      b.appendChild(cd);
      skills.appendChild(b);
      this.skillBtns.push(b);
      this.cdEls.push(cd);
      this.lastReady.push(true);
      return b;
    };
    mk('attack', '攻', 'LMB');
    mk('s1', '', 'Q');
    mk('s2', '', 'E');
    mk('s3', '', 'R');
    mk('ult', '', 'F');
    mk('dodge', '閃', 'SPACE');
    mk('pill', '丹', 'H');
    mk('recall', '歸', 'T');

    this.joystick = el('div', 'joystick interactive hidden');
    this.knob = el('div', 'knob');
    this.joystick.appendChild(this.knob);
    this.keyhint = el('div', 'keyhint', '<b>WASD</b> move · <b>LMB</b> attack · <b>Q E R</b> arts · <b>F</b> ultimate · <b>Space</b> dodge · <b>B</b> shop');

    this.death = el('div', 'deathveil hidden');
    const dm = el('div', 'msg', 'Your soul returns in<big>0</big>');
    this.death.appendChild(dm);
    this.deathT = dm.querySelector('big')!;

    this.lowHp = el('div', 'lowhp');
    this.killBanner = el('div', 'killbanner');
    this.dodgeWarn = el('div', 'dodgewarn hidden', 'DODGE!');
    this.root.append(this.killBanner);

    this.root.append(this.lowHp, this.death, top, this.objective, this.minimap, this.questbox, tr, this.feed, this.announce, pp, skills, this.joystick, this.keyhint);
    parent.appendChild(this.root);
  }

  setHero(h: HeroId) {
    this.heroId = h;
    this.portrait.textContent = HERO_GLYPH[h];
    this.portrait.style.background = HERO_GRAD[h];
    const lv = el('div', 'lv', '1');
    this.portrait.appendChild(lv);
    const g = SKILL_GLYPH[h];
    for (let i = 1; i <= 4; i++) {
      (this.skillBtns[i].querySelector('.g') as HTMLElement).textContent = g[i - 1];
      this.skillBtns[i].style.background = HERO_GRAD[h];
      this.skillBtns[i].title = HEROES[h].skills[i - 1].name + ' — ' + HEROES[h].skills[i - 1].desc;
    }
  }

  setTouchMode(on: boolean) {
    this.touchMode = on;
    document.body.classList.toggle('touch', on);
    this.joystick.classList.toggle('hidden', !on);
    this.keyhint.classList.toggle('hidden', on);
    for (const b of this.skillBtns) { const k = b.querySelector('.key') as HTMLElement; k.style.display = on ? 'none' : ''; }
  }

  show(on: boolean) { this.root.classList.toggle('hidden', !on); }

  reset() {
    // pdm.10: key hint shows for the first 30 s of a match, then fades out (Esc menu lists every key)
    this.keyhint.classList.remove('fadeout'); void this.keyhint.offsetWidth; this.keyhint.classList.add('fadeout');
    for (const a of this.arrows.values()) a.remove();
    this.arrows.clear();
    for (const b of this.bars.values()) b.root.remove();
    this.bars.clear();
    this.feed.innerHTML = '';
    this.announce.innerHTML = '';
    this.killBanner.innerHTML = '';
    this.announceQ = [];
    this.floaters.querySelectorAll('.dmg').forEach((d) => d.remove());
    this.minimapBg = null;
  }

  // ------------------------------------------------------------ events
  handleEvents(events: GameEvent[], w: World, r: GameRenderer) {
    const pid = w.playerId;
    for (const e of events) {
      switch (e.t) {
        case 'damage': {
          const t = w.get(e.target);
          if (!t) break;
          const involvesPlayer = e.source === pid || e.target === pid;
          const src = w.get(e.source);
          const allyHeroSrc = src && src.kind === 'hero' && src.team === 0;
          if (!involvesPlayer && !(allyHeroSrc && t.kind === 'hero')) break;
          const cls = e.target === pid ? 'taken' : e.crit ? 'crit' : e.kind === 'skill' ? 'skill' : '';
          if (e.amount >= 1) this.damageText(e.target, e.amount, t.x, 2.6 + (t.kind === 'boss' ? 3 : 0), t.z, r, cls + (involvesPlayer ? '' : ' small'));
          break;
        }
        case 'heal':
          if (e.target === pid && e.amount >= 20) { const t = w.get(e.target); if (t) this.floatText(`+${Math.round(e.amount)}`, t.x, 3, t.z, r, 'heal'); }
          break;
        case 'gold':
          if (e.unit === pid) this.floatText(`+${Math.round(e.amount)}◆`, e.x, 3.4, e.z, r, 'gold');
          break;
        case 'feed': this.pushFeed(e.text, e.team); break;
        case 'kill': {
          const k = w.get(e.killer), v = w.get(e.victim);
          if (!k || !v || v.kind !== 'hero') break;
          const mine = e.killer === pid, assist = e.assists.includes(pid), died = e.victim === pid;
          if (!mine && !assist && !died) break;
          const portrait = (u: Unit) => u.heroId ? `<i class="t${u.team}" style="background:${HERO_GRAD[u.heroId]}">${HERO_GLYPH[u.heroId]}</i>` : '<i>☠</i>';
          const txt = mine ? `You slew <b>${v.name}</b>` : assist ? `Assist on <b>${v.name}</b>` : `Slain by <b>${k.name}</b>`;
          this.killBanner.innerHTML = `<div class="kb ${died ? 'bad' : ''}">${portrait(k)}<span class="x">⚔</span>${portrait(v)}<div class="t">${txt}${mine ? ' <em>+300◆</em>' : ''}</div></div>`;
          break;
        }
        case 'announce': this.announceQ.push({ e }); break;
        case 'levelup': {
          const u = w.get(e.unit);
          if (u && u.isPlayer && !e.breakthrough) this.floatText(`Level ${e.level}`, u.x, 4, u.z, r, 'gold');
          if (u && u.isPlayer && e.level === ULT_LEVEL) this.skillBtns[SLOT_ULT].classList.add('flash');
          break;
        }
      }
    }
  }

  /** pdm.8 critic: 8 numbers inside 180x140 px buried the fight. Hits on one target with the same
   *  style within 0.25 s merge into one number that counts up; at most 3 live numbers per target. */
  private merge = new Map<string, { d: HTMLDivElement; total: number; at: number }>();
  private anchors = new Map<HTMLDivElement, { x: number; y: number; z: number; jx: number; dy: number }>();
  private trackFloaters(r: GameRenderer) {
    for (const [d, a] of this.anchors) {
      if (!d.isConnected) { this.anchors.delete(d); continue; }
      r.worldToScreen(a.x, a.y, a.z, this.tmp);
      d.style.left = `${this.tmp.x + a.jx}px`;
      d.style.top = `${this.tmp.y + a.dy}px`;
    }
  }
  private perTarget = new Map<number, HTMLDivElement[]>();
  private damageText(target: number, amount: number, x: number, y: number, z: number, r: GameRenderer, cls: string) {
    const key = `${target}|${cls}`;
    const now = performance.now();
    if (this.merge.size > 200) { this.merge.clear(); this.perTarget.clear(); }
    const m = this.merge.get(key);
    if (m && now - m.at < 250 && m.d.isConnected) {
      m.total += amount;
      m.at = now;
      m.d.textContent = String(Math.round(m.total));
      m.d.style.animation = 'none'; void m.d.offsetWidth; m.d.style.animation = ''; // restart the rise
      return;
    }
    const live = (this.perTarget.get(target) ?? []).filter((d) => d.isConnected);
    while (live.length >= 3) live.shift()!.remove();
    const d = this.floatText(String(Math.round(amount)), x, y, z, r, cls, (cls.includes('small') ? -15 : -20) * live.length + (cls.includes('taken') ? -52 : 0)); // pdm.91: taken numbers sat on the hero's torso (1.2:1); now above, right of the plate // pdm.28: stack without merging outlines; taken clears the target ring
    if (!d) return;
    live.push(d);
    this.perTarget.set(target, live);
    this.merge.set(key, { d, total: amount, at: now });
  }

  private floatText(text: string, x: number, y: number, z: number, r: GameRenderer, cls: string, dy = 0): HTMLDivElement | null {
    r.worldToScreen(x, y, z, this.tmp);
    if (!this.tmp.visible) return null;
    while (this.floaters.childElementCount >= 36) this.floaters.firstElementChild?.remove(); // pdm.28: teamfight cap
    const d = el('div', `dmg ${cls}`, text);
    const jx = (Math.random() - 0.5) * 28 + (cls.includes('taken') ? 60 : 0); // r1: +36 clipped the plate end
    d.style.left = `${this.tmp.x + jx}px`;
    d.style.top = `${this.tmp.y + dy}px`;
    this.floaters.appendChild(d);
    this.anchors.set(d, { x, y, z, jx, dy }); // pdm.30: re-projected every frame so numbers stay on their target while the camera pans
    setTimeout(() => d.remove(), cls.includes('crit') ? 950 : 800);
    return d;
  }

  private pushFeed(text: string, team: number) {
    // pdm.47: "A × B" rows split into team-coloured killer ⚔ victim (was one off-white string + a 3 px stripe)
    const k = el('div', `k t${team}`);
    const p = text.split(/ [⚔×] /);
    const name = (t: string, tm: number) => { const b = el('b', `n t${tm}`); b.textContent = t; return b; };
    if (p.length === 2 && (team === 0 || team === 1)) k.append(name(p[0], team), el('span', 'x', '⚔'), name(p[1], 1 - team));
    else k.textContent = text;
    this.feed.prepend(k);
    while (this.feed.childElementCount > 5) this.feed.lastElementChild!.remove();
    setTimeout(() => k.remove(), 7000);
  }

  // ------------------------------------------------------------ per frame
  update(w: World, r: GameRenderer, alpha: number) {
    this.trackFloaters(r);
    const m = w.match;
    const p = w.player;
    this.scoreA.textContent = String(m.score[0]);
    this.scoreB.textContent = String(m.score[1]);
    this.clock.textContent = fmtTime(m.duration - m.time);
    this.clock.style.color = m.duration - m.time < 60 ? '#ff8080' : '';
    // objective line
    const boss = w.units.find((u) => u.alive && u.variant === 'behemoth');
    let obj = '';
    if (boss) obj = `<b>Abyss Behemoth</b> is awake — ${Math.round((boss.hp / boss.stats.maxHp) * 100)}%`;
    else if (m.bossNextAt.length) obj = `Abyss Behemoth awakens in <b>${fmtTime(m.bossNextAt[0] - m.time)}</b>`;
    else if (m.dragonQiTeam !== -1) obj = `${teamName(m.dragonQiTeam)} holds <b>Heaven Dragon Qi</b> (${fmtTime(m.dragonQiUntil - m.time)})`;
    else obj = 'Destroy the enemy <b>Spirit Core</b> or lead in kills when time runs out';
    if (this.objective.innerHTML !== obj) this.objective.innerHTML = obj;

    // announcements
    if (this.announceQ.length && w.time >= this.announceUntil) {
      const { e } = this.announceQ.shift()!;
      this.announce.innerHTML = '';
      const a = el('div', `a ${e.style} t${e.team}`);
      a.appendChild(el('div', 'main', e.text));
      if (e.sub) a.appendChild(el('div', 'sub', e.sub));
      this.announce.appendChild(a);
      this.announceUntil = w.time + (this.announceQ.length > 2 ? 1.2 : 2.2);
    }

    if (p) { this.updatePlayer(w, p); this.updateArrows(w, r, p); }
    this.updateBars(w, r, alpha);
    this.drawMinimap(w);
  }

  private updatePlayer(w: World, p: Unit) {
    const def = HEROES[p.heroId!];
    this.gold.textContent = `◆ ${Math.floor(p.gold)}`;
    const lv = this.portrait.querySelector('.lv');
    if (lv) lv.textContent = String(p.level);
    this.pName.textContent = `${def.name} · ${def.title}`;
    this.pRealm.textContent = `${REALMS[realmOf(p.level)]} · Lv ${p.level}`;
    const hpPct = Math.max(0, p.hp / p.stats.maxHp);
    const shield = p.statuses.filter((s) => s.type === 'shield').reduce((a, s) => a + s.value, 0);
    this.hpFill.style.width = `${hpPct * 100}%`;
    this.hpFill.style.background = hpPct < 0.3 ? 'linear-gradient(180deg,#ff8a80,#c62828)' : '';
    this.hpShield.style.left = `${hpPct * 100}%`;
    this.hpShield.style.width = `${Math.min(1 - hpPct, shield / p.stats.maxHp) * 100}%`;
    this.hpText.textContent = `${Math.min(Math.ceil(p.hp), Math.round(p.stats.maxHp))} / ${Math.round(p.stats.maxHp)}${shield > 0 ? ` (+${Math.round(shield)})` : ''}`;
    this.xpFill.style.width = `${p.level >= 12 ? 100 : (p.xp / xpToNext(p.level)) * 100}%`;
    const kda = `${p.kills}/${p.deaths}/${p.assists}`;
    const st = `<span>⚔ ${Math.round(p.stats.atk)}</span><span>🛡 ${Math.round(p.stats.def)}</span><span>➶ ${p.stats.moveSpeed.toFixed(1)}</span><span>KDA ${kda}</span>`;
    if (this.statRow.innerHTML !== st) this.statRow.innerHTML = st;
    const its = Array.from({ length: MAX_ITEMS }, (_, i) => p.items[i] ? `<div class="it" title="${itemById(p.items[i]).name}">${itemById(p.items[i]).icon}</div>` : '<div class="it empty"></div>').join('');
    if (this.itemsRow.innerHTML !== its) this.itemsRow.innerHTML = its;

    // skills
    const maxCd = [0, ...def.skills.map((s) => s.cd * (1 - p.stats.cdr)), 5, 25];
    for (let slot = 1; slot <= 6; slot++) {
      const cd = p.cds[slot];
      const b = this.skillBtns[slot];
      const cdEl = this.cdEls[slot];
      const locked = slot === SLOT_ULT && p.level < ULT_LEVEL;
      b.classList.toggle('locked', locked);
      if (locked) {
        cdEl.style.background = '';
        cdEl.textContent = `Lv${ULT_LEVEL}`;
        cdEl.style.fontSize = '11px';
        continue;
      }
      cdEl.style.fontSize = '';
      const ready = cd <= 0;
      if (ready) { cdEl.style.background = ''; cdEl.textContent = ''; }
      else {
        const frac = Math.min(1, cd / maxCd[slot]);
        cdEl.style.background = `conic-gradient(rgba(13,20,32,.80) ${frac * 360 - 3}deg, rgba(240,210,140,.6) ${frac * 360 - 3}deg ${frac * 360}deg, rgba(13,20,32,.25) 0)`; // r2: elapsed side lighter + gold sweep edge // pdm.34: numeral >= 4.5:1 on bright faces
        cdEl.textContent = cd > 1 ? String(Math.ceil(cd)) : cd.toFixed(1);
      }
      b.classList.toggle('cooling', !ready);
      if (ready && !this.lastReady[slot]) { b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash'); }
      this.lastReady[slot] = ready;
    }
    // danger telegraph under the player -> dodge prompt
    let danger = false;
    if (p.alive) for (const z of w.zones) {
      if (z.team === p.team || z.trap || z.ticks <= 0 || z.age >= z.delay) continue;
      if (Math.hypot(z.x - p.x, z.z - p.z) <= z.radius + p.radius) { danger = true; break; }
    }
    if (danger) {
      const b = this.skillBtns[5];
      if (this.dodgeWarn.parentElement !== b.parentElement) b.parentElement!.appendChild(this.dodgeWarn);
      this.dodgeWarn.style.left = `${b.offsetLeft - 8}px`;
      this.dodgeWarn.style.top = `${b.offsetTop + b.offsetHeight / 2}px`;
    }
    this.dodgeWarn.classList.toggle('hidden', !danger || p.cds[5] > 0);
    this.skillBtns[5].classList.toggle('warn', danger && p.cds[5] <= 0);
    // recall channel progress
    const rc = this.cdEls[7];
    if (p.recallAt > 0) {
      const frac = Math.max(0, (p.recallAt - w.time) / 3);
      rc.style.background = `conic-gradient(rgba(120,200,255,.75) ${(1 - frac) * 360}deg, rgba(0,0,0,.2) 0)`;
      rc.textContent = (p.recallAt - w.time).toFixed(1);
    } else if (rc.textContent) { rc.style.background = ''; rc.textContent = ''; }
    const stunned = p.statuses.some((s) => s.type === 'stun');
    this.skillBtns.forEach((b) => (b.style.opacity = stunned ? '0.55' : ''));

    // quests & buffs
    let q = '';
    const m = w.match;
    q += `<div class="quest">Trial · Slay spirit beasts ${Math.min(m.questKills, QUEST_TARGET)}/${QUEST_TARGET}${m.questDone ? ' ✓' : ''}<div class="bar"><i style="width:${(Math.min(m.questKills, QUEST_TARGET) / QUEST_TARGET) * 100}%"></i></div></div>`;
    if (p.statuses.some((s) => s.type === 'dragonqi')) q += `<div class="buff">龍 Heaven Dragon Qi</div>`;
    if (p.statuses.some((s) => s.type === 'empower')) q += `<div class="buff">Empowered arrow</div>`;
    if (p.statuses.some((s) => s.type === 'haste')) q += `<div class="buff" style="background:linear-gradient(90deg,rgba(80,220,140,.85),rgba(0,100,60,.5))">Swiftness</div>`;
    if (this.questbox.innerHTML !== q) this.questbox.innerHTML = q;

    // death veil
    this.death.classList.toggle('hidden', p.alive || w.match.over);
    if (!p.alive) this.deathT.textContent = String(Math.max(0, Math.ceil(p.respawnAt - w.time)));
  }

  private updateBars(w: World, r: GameRenderer, alpha: number) {
    const seen = new Set<number>();
    const pid = w.playerId;
    const player = w.player;
    for (const u of w.units) {
      if (!u.alive) continue;
      const view = r.views.get(u.id);
      const h = view ? view.height : 2.5;
      const x = u.px + (u.x - u.px) * alpha, z = u.pz + (u.z - u.pz) * alpha;
      r.worldToScreen(x, h + 0.4, z, this.tmp);
      if (!this.tmp.visible) continue;
      // hide full-hp neutrals/minions far from the player to cut clutter
      if (player && u.kind !== 'hero' && u.kind !== 'tower' && u.kind !== 'core' && u.kind !== 'boss' && u.hp >= u.stats.maxHp && Math.hypot(u.x - player.x, u.z - player.z) > 18) continue;
      seen.add(u.id);
      let b = this.bars.get(u.id);
      if (!b) b = this.makeBar(u, pid);
      const pct = Math.max(0, u.hp / u.stats.maxHp);
      b.fill.style.width = `${pct * 100}%`;
      if (pct < b.lastHp) b.lag.style.width = `${b.lastHp * 100}%`;
      b.lastHp = pct;
      b.lag.style.width = `${pct * 100}%`;
      const shield = u.statuses.reduce((a, s) => (s.type === 'shield' ? a + s.value : a), 0);
      if (shield > 0) { b.shield.style.left = `${pct * 100}%`; b.shield.style.width = `${Math.min(1 - pct, shield / u.stats.maxHp) * 100}%`; }
      else b.shield.style.width = '0';
      if (u.kind === 'hero') {
        const s = `<span class="lvl">${u.level}</span>${u.name}`;
        if (b.nm.innerHTML !== s) b.nm.innerHTML = s;
        const sts = u.statuses.some((s) => s.type === 'stun') ? 'STUNNED' : u.statuses.some((s) => s.type === 'root') ? 'ROOTED' : '';
        if (b.st.textContent !== sts) b.st.textContent = sts;
      }
      const prot = (u.kind === 'tower' || u.kind === 'core') && w.structureProtected(u);
      // pdm.124: a nameplate under a HUD panel read as a cut-off label ("Azure Spirit..." half under the player card): hide it there
      const tx = this.tmp.x, ty = this.tmp.y;
      this.arrowBlock(); const hw = u.kind === 'hero' ? 60 : 75; // label box: anchor-centred, ~40 px tall above the anchor
      const underPanel = u.id !== pid && this.plateRects.some((q) => tx + hw > q.left && tx - hw < q.right && ty > q.top && ty - 40 < q.bottom);
      b.root.style.opacity = underPanel ? '0' : prot ? '0.55' : '';
      b.root.style.transform = `translate(${this.tmp.x}px, ${this.tmp.y}px) translate(-50%, -100%)`;
      if (u.id === pid) {
        // pdm.10: the hero card must never hide the player's own hero; fade it while the body
        // (plate anchor down to ~70 px below it) is inside the card's rect + 24 px
        const now = performance.now();
        if (!this.panelRect || now - this.panelRectAt > 500) { this.panelRect = this.panel.getBoundingClientRect(); this.panelRectAt = now; }
        const pr = this.panelRect, x = this.tmp.x, y = this.tmp.y;
        const hide = x > pr.left - 24 && x < pr.right + 24 && y + 70 > pr.top - 24 && y - 30 < pr.bottom;
        this.panel.classList.toggle('occluding', hide);
      }
    }
    for (const [id, b] of this.bars) if (!seen.has(id)) { b.root.remove(); this.bars.delete(id); }
  }

  private updateArrows(w: World, r: GameRenderer, p: Unit) {
    const seen = new Set<number>();
    const W = window.innerWidth, H = window.innerHeight;
    const pct = p.hp / p.stats.maxHp;
    this.lowHp.style.opacity = p.alive && pct < 0.3 ? String(0.35 + (0.3 - pct) * 2) : '0';
    if (p.alive) for (const e of w.heroes()) {
      if (e.team === p.team || !e.alive) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d > 32) continue;
      r.worldToScreen(e.x, 1, e.z, this.tmp);
      const on = this.tmp.x > 20 && this.tmp.x < W - 20 && this.tmp.y > 20 && this.tmp.y < H - 20;
      if (on) continue;
      seen.add(e.id);
      let a = this.arrows.get(e.id);
      if (!a) { a = el('div', 'edgearrow', `<i>${HERO_GLYPH[e.heroId!]}</i>`); this.root.appendChild(a); this.arrows.set(e.id, a); }
      const cx = W / 2, cy = H / 2;
      const ang = Math.atan2(this.tmp.y - cy, this.tmp.x - cx);
      const rx = W / 2 - 40, ry = H / 2 - 40;
      const k = Math.min(rx / Math.abs(Math.cos(ang) || 1e-3), ry / Math.abs(Math.sin(ang) || 1e-3));
      let ax = cx + Math.cos(ang) * k, ay = cy + Math.sin(ang) * k;
      // pdm.52: the edge ring ran under the HUD panels (enemy glyph drawn over the player portrait); step out of
      // any panel toward the screen centre along the shorter axis
      for (const b of this.arrowBlock()) {
        if (ax < b.left || ax > b.right || ay < b.top || ay > b.bottom) continue;
        const dx = ax < cx ? b.right - ax : ax - b.left, dy = ay < cy ? b.bottom - ay : ay - b.top;
        if (dx < dy) ax += ax < cx ? dx : -dx; else ay += ay < cy ? dy : -dy;
      }
      a.style.transform = `translate(${ax}px, ${ay}px) translate(-50%, -50%) rotate(${ang}rad)`;
      (a.firstElementChild as HTMLElement).style.transform = `rotate(${-ang}rad)`;
      a.style.opacity = String(Math.max(0.35, 1 - d / 34));
    }
    for (const [id, a] of this.arrows) if (!seen.has(id)) { a.remove(); this.arrows.delete(id); }
  }

  /** pdm.52: HUD panel rects (+30 px: half the arrow's rotated box) the edge arrows must not sit on; refreshed every 30 frames. */
  private blockRects: { left: number; right: number; top: number; bottom: number }[] = [];
  private blockAge = 99;
  private plateRects: { left: number; right: number; top: number; bottom: number }[] = [];
  private arrowBlock() {
    if (this.blockAge++ < 30) return this.blockRects;
    this.blockAge = 0;
    this.blockRects = [];
    for (const sel of ['.minimap', '.questbox', '.playerpanel', '.skills', '.goldbox', '.iconbtn', '.topbar']) {
      const e = this.root.querySelector(sel) as HTMLElement | null;
      if (!e || !e.offsetParent) continue;
      const r = e.getBoundingClientRect();
      if (r.width && r.height) this.blockRects.push({ left: r.left - 30, right: r.right + 30, top: r.top - 30, bottom: r.bottom + 30 });
    }
    // pdm.124 r1: nameplates also avoid the key hint, objective banner and kill feed (unpadded, only while visible)
    this.plateRects = this.blockRects.map((q) => ({ left: q.left + 22, right: q.right - 22, top: q.top + 22, bottom: q.bottom - 22 }));
    for (const sel of ['.keyhint', '.objective', '.killfeed']) {
      const e = this.root.querySelector(sel) as HTMLElement | null;
      if (!e || !e.offsetParent || Number(getComputedStyle(e).opacity) < 0.1) continue;
      for (const c of (sel === '.killfeed' ? Array.from(e.children) : [e]) as HTMLElement[]) {
        const r = c.getBoundingClientRect();
        if (r.width && r.height) this.plateRects.push({ left: r.left - 8, right: r.right + 8, top: r.top - 8, bottom: r.bottom + 8 });
      }
    }
    return this.blockRects;
  }

  private makeBar(u: Unit, pid: number): BarEl {
    const size = u.kind === 'hero' ? 'hero' : u.kind === 'boss' || u.kind === 'core' || u.kind === 'tower' ? 'big' : u.kind === 'minion' ? 'small' : '';
    const root = el('div', `ubar ${size}${u.id === pid ? ' me' : ''}`);
    // pdm.10: stack order so the player's own plate is never printed over by a minion bar
    root.style.zIndex = u.id === pid ? '30' : u.kind === 'hero' ? '20' : u.kind === 'minion' ? '5' : '10';
    root.style.left = '0'; root.style.top = '0';
    const nm = el('div', 'nm');
    if (u.kind === 'boss' || u.kind === 'tower' || u.kind === 'core') nm.textContent = u.name;
    const hb = el('div', 'hb');
    const lag = el('b');
    const fill = el('i');
    const shield = el('s');
    const color = u.id === pid ? 'linear-gradient(180deg,#9dffb6,#2fbf5a)' : u.team === 0 ? 'linear-gradient(180deg,#8fd6ff,#2a86d6)' : u.team === 1 ? 'linear-gradient(180deg,#ff9b9b,#d12f2f)' : 'linear-gradient(180deg,#ffd08a,#d98a1c)';
    fill.style.background = color;
    hb.append(lag, fill, shield);
    if (u.kind === 'hero') { const t = el('div', 'ticks'); t.style.setProperty('--ticks', String(Math.max(1, Math.round(u.stats.maxHp / 250)))); hb.appendChild(t); }
    const st = el('div', 'st');
    root.append(st, nm, hb);
    if (u.id === pid) nm.style.color = '#c9ffd8';
    else if (u.team === 1) nm.style.color = '#ffc9c9';
    else if (u.team === 0) nm.style.color = '#cfeaff';
    this.floaters.appendChild(root);
    const b: BarEl = { root, nm, fill, shield, lag, st, lastHp: 1, kind: u.kind };
    this.bars.set(u.id, b);
    return b;
  }

  // ------------------------------------------------------------ minimap
  private drawMinimapBg(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    const S = this.minimap.width;
    c.width = c.height = S;
    const g = c.getContext('2d')!;
    const k = S / (MAP_HALF * 2);
    const P = (x: number, z: number): [number, number] => [(x + MAP_HALF) * k, (z + MAP_HALF) * k];
    // pdm.44: painted look matching the world (was flat programmer fills: huge fountain blobs, grey dots)
    const grd = g.createRadialGradient(S / 2, S / 2, S * 0.1, S / 2, S / 2, S * 0.75);
    grd.addColorStop(0, '#5f8a42'); grd.addColorStop(1, '#3d6330');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
    // grass mottling (seeded so it never shimmers)
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 260; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(120,160,70,.16)' : 'rgba(30,60,25,.16)'; g.beginPath(); g.arc(rnd() * S, rnd() * S, 3 + rnd() * 7, 0, Math.PI * 2); g.fill(); }
    const line = (x0: number, z0: number, x1: number, z1: number, wdt: number, col: string) => { g.strokeStyle = col; g.lineWidth = wdt * k; g.lineCap = 'round'; g.beginPath(); g.moveTo(...P(x0, z0)); g.lineTo(...P(x1, z1)); g.stroke(); };
    // river: dark bank, water, light centre
    line(-MAP_HALF, -MAP_HALF, MAP_HALF, MAP_HALF, 9, '#6b5a3a');
    line(-MAP_HALF, -MAP_HALF, MAP_HALF, MAP_HALF, 7, '#3f8fb0');
    line(-MAP_HALF, -MAP_HALF, MAP_HALF, MAP_HALF, 2.5, 'rgba(160,220,235,.45)');
    // road: dark curb + paving
    const L0 = LANE[0], L1 = LANE[LANE.length - 1];
    line(L0[0] - 6, L0[1] + 6, L1[0] + 6, L1[1] - 6, 7.5, '#5e5648');
    line(L0[0] - 6, L0[1] + 6, L1[0] + 6, L1[1] - 6, 6, '#c2b89f');
    for (const o of OBSTACLES) {
      const [x, y] = P(o.x, o.z), r = o.r * k;
      if (o.kind === 'trees') { const rr = r * 0.8; g.fillStyle = 'rgba(16,32,14,.18)'; g.beginPath(); g.arc(x + 1, y + 1.5, rr, 0, Math.PI * 2); g.fill(); g.fillStyle = '#456f34'; g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(110,150,70,.3)'; g.beginPath(); g.arc(x - rr * 0.3, y - rr * 0.3, rr * 0.45, 0, Math.PI * 2); g.fill(); } // r1 #3: trees out-shouted markers (2.16:1)
      else { g.fillStyle = '#7d7c74'; g.beginPath(); g.arc(x, y, r * 0.75, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(x - r * 0.2, y - r * 0.25, r * 0.35, 0, Math.PI * 2); g.fill(); }
    }
    for (const c2 of CAMPS) { const [x, y] = P(c2.x, c2.z); g.fillStyle = 'rgba(120,90,55,.75)'; g.beginPath(); g.arc(x, y, 3.2 * k, 0, Math.PI * 2); g.fill(); }
    { const [x, y] = P(BOSS_PIT.x, BOSS_PIT.z); const rg = g.createRadialGradient(x, y, 0, x, y, 6.5 * k); rg.addColorStop(0, '#2a1640'); rg.addColorStop(0.75, '#4a2a6e'); rg.addColorStop(1, 'rgba(74,42,110,0)'); g.fillStyle = rg; g.beginPath(); g.arc(x, y, 6.5 * k, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(190,140,255,.7)'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 4.2 * k, 0, Math.PI * 2); g.stroke(); }
    { const [x, y] = P(TOAD_PIT.x, TOAD_PIT.z); g.fillStyle = '#3a8a78'; g.beginPath(); g.arc(x, y, 5.2 * k, 0, Math.PI * 2); g.fill(); g.strokeStyle = 'rgba(214,178,96,.8)'; g.lineWidth = 2; g.stroke(); }
    for (const t of [0, 1] as const) {
      const f = FOUNTAIN[t], [x, y] = P(f.x, f.z), r = 8 * k;
      const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, t === 0 ? 'rgba(90,170,255,.85)' : 'rgba(255,90,90,.85)'); rg.addColorStop(1, t === 0 ? 'rgba(42,95,158,.0)' : 'rgba(158,42,42,.0)');
      g.fillStyle = rg; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    // inner vignette instead of the flat green border band
    const vg = g.createRadialGradient(S / 2, S / 2, S * 0.45, S / 2, S / 2, S * 0.72);
    vg.addColorStop(0, 'rgba(10,12,8,0)'); vg.addColorStop(1, 'rgba(10,12,8,.55)');
    g.fillStyle = vg; g.fillRect(0, 0, S, S);
    return c;
  }

  private drawMinimap(w: World) {
    const g = this.mctx;
    const S = this.minimap.width;
    if (!this.minimapBg) this.minimapBg = this.drawMinimapBg();
    g.drawImage(this.minimapBg, 0, 0);
    const k = S / (MAP_HALF * 2);
    const P = (x: number, z: number): [number, number] => [(x + MAP_HALF) * k, (z + MAP_HALF) * k];
    const p = w.player;
    for (const u of w.units) {
      if (!u.alive && u.kind !== 'tower' && u.kind !== 'core') continue;
      const [x, y] = P(u.x, u.z);
      const col = u.team === 0 ? '#5ec8ff' : u.team === 1 ? '#ff5a5a' : '#ffb74d';
      if (u.kind === 'tower' || u.kind === 'core') {
        // pdm.44: pagoda = tiered roof glyph, core = hexagon; gold rim, grey when fallen
        g.globalAlpha = u.alive ? 1 : 0.45; // r1 #2: a fallen pagoda out-read a live one (4.49:1 vs 1.05:1)
        g.fillStyle = u.alive ? col : '#6b6458';
        g.strokeStyle = u.alive ? '#1a1206' : 'rgba(0,0,0,.4)'; g.lineWidth = 2;
        if (u.kind === 'core') {
          g.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * 9, y + Math.sin(a) * 9); } g.closePath(); g.fill(); g.stroke();
          if (u.alive) { g.strokeStyle = '#ffd45e'; g.lineWidth = 1.5; g.stroke(); }
        } else {
          g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 7, y - 2); g.lineTo(x + 4, y - 2); g.lineTo(x + 8, y + 5); g.lineTo(x - 8, y + 5); g.lineTo(x - 4, y - 2); g.lineTo(x - 7, y - 2); g.closePath(); g.fill(); g.stroke();
          if (u.alive) { g.strokeStyle = '#ffd45e'; g.lineWidth = 1; g.stroke(); }
        }
        g.globalAlpha = 1;
      } else if (u.kind === 'hero') {
        // enemy heroes only visible when near an ally (simple fog)
        if (u.team === 1 && !w.units.some((a) => a.alive && a.team === 0 && a.kind !== 'beast' && Math.hypot(a.x - u.x, a.z - u.z) < 20)) continue;
        if (u.isPlayer) continue; // drawn last, on top (r1 #1)
        // r1 #4: glyph text was 4.5 CSS px noise; ink rim, enemies get an inner pink ring
        g.fillStyle = col; g.strokeStyle = '#0d0f0a'; g.lineWidth = 3;
        g.beginPath(); g.arc(x, y, 8, 0, Math.PI * 2); g.fill(); g.stroke();
        if (u.team === 1) { g.strokeStyle = '#ffd0d0'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.stroke(); }
      } else if (u.kind === 'boss') {
        g.fillStyle = u.variant === 'behemoth' ? '#d14bff' : '#ffd54f';
        g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#000'; g.lineWidth = 2; g.stroke();
      } else {
        g.fillStyle = col; g.strokeStyle = '#0d0f0a'; g.lineWidth = 2; // r1 #2: ally on road was 1.05:1; ink rim 9.4:1
        g.beginPath(); g.arc(x, y, u.kind === 'beast' ? 4 : 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }
    for (const pk of w.pickups) { const [x, y] = P(pk.x, pk.z); g.fillStyle = '#f4f1e6'; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill(); } // green now means only 'you'
    // camera rect
    if (p) {
      const [x, y] = P(p.x, p.z);
      // pdm.44: gold hairline, clamped inside the map so it never runs off the edge
      const rw = 52 * k, rh = 32 * k, rx = Math.max(2, Math.min(S - rw - 2, x - 26 * k)), ry = Math.max(2, Math.min(S - rh - 2, y - 15 * k));
      g.strokeStyle = 'rgba(10,12,8,.6)'; g.lineWidth = 4; g.strokeRect(rx, ry, rw, rh);
      g.strokeStyle = 'rgba(255,246,220,.85)'; g.lineWidth = 2; g.strokeRect(rx, ry, rw, rh); // r1 #5: view frame, not another gold marker
      if (p.alive) { g.fillStyle = '#2fbf5a'; g.strokeStyle = '#0d0f0a'; g.lineWidth = 5; g.beginPath(); g.arc(x, y, 10, 0, Math.PI * 2); g.fill(); g.stroke(); g.strokeStyle = '#c9ffd8'; g.lineWidth = 2; g.stroke(); }
    }
  }

  // ------------------------------------------------------------ overlays
  scoreboardHtml(w: World): string {
    const rows = (t: 0 | 1) => w.heroes().filter((h) => h.team === t).map((h) => {
      const it = h.items.map((i) => `<i>${itemById(i).icon}</i>`).join('');
      return `<tr class="${h.isPlayer ? 'me' : ''}"><td><b style="font-family:var(--serif)">${HERO_GLYPH[h.heroId!]}</b> ${h.name}${h.isPlayer ? ' (you)' : ''}</td><td>${h.level}</td><td>${h.kills} / ${h.deaths} / ${h.assists}</td><td>${(h.dmgDealt / 1000).toFixed(1)}k</td><td>${h.beastKills}</td><td><span class="itl">${it}</span></td><td>${h.alive ? '' : `☠ ${Math.ceil(h.respawnAt - w.time)}s`}</td></tr>`;
    }).join('');
    const head = '<tr><th>Cultivator</th><th>Lv</th><th>K / D / A</th><th>Damage</th><th>Beasts</th><th>Artifacts</th><th></th></tr>';
    return `<div class="panel sb"><h2>Battle Record</h2><table>
      <tr><td colspan="7" class="tname t0">Azure Sect — ${killsLabel(w.match.score[0])}${w.match.over && w.match.winner === 0 ? ' <span class="victors">· VICTORS</span>' : ''}</td></tr>${head}${rows(0)}
      <tr><td colspan="7" class="tname t1">Crimson Sect — ${killsLabel(w.match.score[1])}${w.match.over && w.match.winner === 1 ? ' <span class="victors">· VICTORS</span>' : ''}</td></tr>${head}${rows(1)}</table></div>`;
  }

  shopHtml(p: Unit): string {
    const build = BUILDS[p.heroId!];
    const nextRec = build.find((id) => !p.items.includes(id));
    const cards = ITEMS.map((it) => {
      const owned = p.items.filter((i) => i === it.id).length;
      const isRec = it.id === nextRec;
      const can = p.gold >= it.cost && p.items.length < MAX_ITEMS;
      const short = Math.ceil(it.cost - p.gold);
      const step = build.indexOf(it.id);
      // pdm.38: recommended / buyable / short states each read at rest, not only on hover
      return `<div class="item ${can ? 'can' : 'cant'} ${isRec ? 'rec' : ''} ${owned ? 'owned' : ''}" style="order:${step >= 0 ? step : 99}" data-item="${it.id}">${step >= 0 ? `<span class="step">${step + 1}</span>` : ''}<div class="ic">${it.icon}</div><div class="tx">${isRec ? '<span class="rec-tag">★ Next pick</span>' : ''}<div class="nm">${it.name}${owned ? ` ×${owned}` : ''}</div><div class="ds">${it.desc}</div><div class="cost">◆ ${it.cost}${!can && short > 0 ? ` · need ${short}` : ''}</div></div></div>`;
    }).join('');
    return `<div class="panel shop"><div class="head"><h2>Spirit Market</h2><div class="cost" style="font-size:18px">◆ ${Math.floor(p.gold)} · ${p.items.length}/${MAX_ITEMS} slots</div><button class="btn ghost" data-close>Close [B]</button></div><div class="grid">${cards}</div>
    <p class="shopfoot">Battle paused · artifacts stack · numbers mark ${HEROES[p.heroId!].name}'s suggested build order</p></div>`;
  }
}

function killsLabel(n: number): string { return `${n} ${n === 1 ? 'kill' : 'kills'}`; }
