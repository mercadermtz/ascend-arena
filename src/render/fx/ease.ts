// Easing curves for effect timing (epic ascend-arena-94r, Tier 2 D).
// Effects read in three beats: a fast impact (flash + overshoot), a hold, and a long ease-out decay.
// Linear `1 - t` fades (the old default) read as a flat stamp that slowly evaporates.

export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

export const easeOutCubic = (t: number) => { const u = 1 - clamp01(t); return 1 - u * u * u; };
export const easeOutQuart = (t: number) => { const u = 1 - clamp01(t); return 1 - u * u * u * u; };
export const easeOutExpo = (t: number) => { const c = clamp01(t); return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c); };
export const easeInQuad = (t: number) => { const c = clamp01(t); return c * c; };
export const easeInCubic = (t: number) => { const c = clamp01(t); return c * c * c; };
/** overshoots to ~1.1 around t = 0.55, settles at 1 */
export const easeOutBack = (t: number, s = 1.70158) => { const c = clamp01(t) - 1; return 1 + (s + 1) * c * c * c + s * c * c; };

/**
 * Opacity envelope: rises over `attack` (fraction of life), holds until `hold`, then decays with an
 * ease-in curve (stays bright longer, then drops), so the eye catches the shape before it goes.
 */
export function envelope(t: number, attack = 0.06, hold = 0.35): number {
  const c = clamp01(t);
  if (c < attack) return attack > 0 ? c / attack : 1;
  if (c <= hold) return 1;
  const k = (c - hold) / Math.max(1e-4, 1 - hold);
  return 1 - k * k;
}

/** Impact flash: 1 at birth, gone after `dur` seconds (age in seconds). */
export const flash = (age: number, dur = 0.07) => (age >= dur ? 0 : 1 - age / dur);
