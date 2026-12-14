import { HEROES, SLOT_DODGE, SLOT_PILL } from '../game/data';
import type { Unit } from '../game/types';
import { emptyInput, type HeroInput } from '../game/world';
import type { GameRenderer } from '../render/scene';
import type { Hud } from './hud';

/** Collects keyboard / mouse / touch input into a HeroInput each sim tick. */
export class InputController {
  keys = new Set<string>();
  mouseX = window.innerWidth / 2;
  mouseY = window.innerHeight / 2;
  mouseActive = false;
  lmb = false;
  attackHeld = false;
  queuedCast = 0;
  queuedAimX = NaN;
  queuedAimZ = NaN;
  joy = { active: false, id: -1, cx: 0, cy: 0, dx: 0, dy: 0 };
  // touch drag-aim on a skill button
  drag = { active: false, id: -1, slot: 0, sx: 0, sy: 0, dx: 0, dy: 0 };
  onAction: (a: 'shop' | 'score' | 'scoreUp' | 'pause') => void = () => {};
  enabled = false;
  private player: () => Unit | undefined = () => undefined;

  constructor(private canvas: HTMLCanvasElement, private hud: Hud, private r: GameRenderer) {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') this.onAction('scoreUp');
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.lmb = false; });
    canvas.addEventListener('mousemove', (e) => { this.mouseX = e.clientX; this.mouseY = e.clientY; this.mouseActive = true; });
    canvas.addEventListener('mousedown', (e) => { if (e.button === 0) this.lmb = true; this.mouseActive = true; });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.lmb = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { this.r.zoom = Math.max(0.62, Math.min(1.35, this.r.zoom + e.deltaY * 0.0008)); }, { passive: true });

    // touch joystick
    const j = hud.joystick;
    j.addEventListener('pointerdown', (e) => {
      j.setPointerCapture(e.pointerId);
      const rc = j.getBoundingClientRect();
      this.joy = { active: true, id: e.pointerId, cx: rc.left + rc.width / 2, cy: rc.top + rc.height / 2, dx: 0, dy: 0 };
      this.updateJoy(e.clientX, e.clientY);
    });
    j.addEventListener('pointermove', (e) => { if (this.joy.active && e.pointerId === this.joy.id) this.updateJoy(e.clientX, e.clientY); });
    const endJoy = (e: PointerEvent) => { if (e.pointerId === this.joy.id) { this.joy.active = false; this.joy.dx = this.joy.dy = 0; hud.knob.style.transform = ''; } };
    j.addEventListener('pointerup', endJoy);
    j.addEventListener('pointercancel', endJoy);

    // skill buttons (click = quick cast; touch drag = aimed cast)
    hud.skillBtns.forEach((b, slot) => {
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('pressed');
        if (slot === 0) { this.attackHeld = true; b.setPointerCapture(e.pointerId); return; }
        if (e.pointerType === 'mouse') { this.cast(slot); return; }
        b.setPointerCapture(e.pointerId);
        this.drag = { active: true, id: e.pointerId, slot, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0 };
      });
      b.addEventListener('pointermove', (e) => {
        if (this.drag.active && e.pointerId === this.drag.id) { this.drag.dx = e.clientX - this.drag.sx; this.drag.dy = e.clientY - this.drag.sy; }
      });
      const up = (e: PointerEvent) => {
        b.classList.remove('pressed');
        if (slot === 0) { this.attackHeld = false; return; }
        if (this.drag.active && e.pointerId === this.drag.id) {
          const d = this.drag;
          this.drag = { ...d, active: false };
          if (e.type === 'pointercancel') return;
          const p = this.player();
          if (Math.hypot(d.dx, d.dy) > 18 && p && slot !== SLOT_PILL) {
            const [ax, az] = this.dragAim(p, d.slot, d.dx, d.dy);
            this.cast(slot, ax, az);
          } else this.cast(slot);
        }
      };
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('pointerleave', () => { if (slot === 0 && !this.hud.touchMode) { this.attackHeld = false; b.classList.remove('pressed'); } });
    });
    window.addEventListener('touchstart', () => { if (!this.hud.touchMode) this.hud.setTouchMode(true); }, { passive: true });
  }

  bindPlayer(fn: () => Unit | undefined) { this.player = fn; }

  private updateJoy(x: number, y: number) {
    let dx = x - this.joy.cx, dy = y - this.joy.cy;
    const max = 55;
    const d = Math.hypot(dx, dy);
    if (d > max) { dx = (dx / d) * max; dy = (dy / d) * max; }
    this.joy.dx = dx / max; this.joy.dy = dy / max;
    this.hud.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  /** Converts a screen-space drag vector to a world aim point using camera orientation (camera looks toward -Z). */
  private dragAim(p: Unit, slot: number, dx: number, dy: number): [number, number] {
    const range = slot === SLOT_DODGE ? 6 : HEROES[p.heroId!].skills[slot - 1]?.range ?? 6;
    const len = Math.min(1, Math.hypot(dx, dy) / 90);
    const d = Math.hypot(dx, dy) || 1;
    return [p.x + (dx / d) * range * Math.max(0.35, len), p.z + (dy / d) * range * Math.max(0.35, len)];
  }

  private keyDown(e: KeyboardEvent) {
    if (!this.enabled) {
      // overlays (shop / pause) are open: only their toggle keys work
      if (e.repeat) return;
      if (e.code === 'KeyB') this.onAction('shop');
      else if (e.code === 'Escape' || e.code === 'KeyP') this.onAction('pause');
      return;
    }
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) { this.keys.add(e.code); return; }
    this.keys.add(e.code);
    switch (e.code) {
      case 'KeyQ': case 'Digit1': this.cast(1); break;
      case 'KeyE': case 'Digit2': this.cast(2); break;
      case 'KeyR': case 'Digit3': this.cast(3); break;
      case 'KeyF': case 'Digit4': this.cast(4); break;
      case 'Space': case 'ShiftLeft': this.cast(5); break;
      case 'KeyH': case 'Digit5': this.cast(6); break;
      case 'KeyT': this.cast(7); break;
      case 'KeyB': this.onAction('shop'); break;
      case 'Tab': this.onAction('score'); break;
      case 'Escape': case 'KeyP': this.onAction('pause'); break;
    }
  }

  cast(slot: number, ax = NaN, az = NaN) {
    if (!this.enabled) return;
    this.queuedCast = slot;
    if (Number.isNaN(ax) && this.mouseActive && !this.hud.touchMode) {
      const g = this.r.screenToGround(this.mouseX, this.mouseY);
      if (g) { ax = g.x; az = g.z; }
    }
    this.queuedAimX = ax;
    this.queuedAimZ = az;
  }

  sample(): HeroInput {
    const inp = emptyInput();
    if (!this.enabled) return inp;
    let mx = 0, mz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;
    if (this.joy.active) { mx = this.joy.dx; mz = this.joy.dy; }
    const m = Math.hypot(mx, mz);
    if (m > 1) { mx /= m; mz /= m; }
    inp.mx = mx; inp.mz = mz;
    inp.attack = this.lmb || this.attackHeld || this.keys.has('KeyJ');
    if (this.queuedCast) {
      inp.cast = this.queuedCast;
      inp.aimX = this.queuedAimX;
      inp.aimZ = this.queuedAimZ;
      this.queuedCast = 0;
    }
    return inp;
  }

  /** Aim preview data for the renderer. */
  aimPreview(p: Unit): { show: boolean; slot: number; ax: number; az: number } {
    if (this.drag.active && p) {
      const [ax, az] = this.dragAim(p, this.drag.slot, this.drag.dx, this.drag.dy);
      return { show: Math.hypot(this.drag.dx, this.drag.dy) > 18, slot: this.drag.slot, ax, az };
    }
    if (!this.hud.touchMode && this.mouseActive) {
      const held = [['KeyQ', 1], ['KeyE', 2], ['KeyR', 3], ['KeyF', 4]].find(([k]) => this.keys.has(k as string));
      const g = this.r.screenToGround(this.mouseX, this.mouseY);
      if (g) return { show: true, slot: held ? (held[1] as number) : 0, ax: g.x, az: g.z };
    }
    return { show: false, slot: 0, ax: 0, az: 0 };
  }
}
