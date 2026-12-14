// Frame-time quality governor (docs/THREEJS.md rule 9).
// Pure state machine: feed it frame times, it says which level to run at. Level 0 is the boot tier
// at full quality; each step down drops the next most expensive knob (pixel ratio first, then shadow
// map size, then post). The renderer applies the level (GameRenderer.applyLevel).
//
// vsync caps frames at ~16.7 ms, so a fast GPU never shows "spare" time. Stepping up is therefore a
// probe: after UP_AFTER seconds of clean frames it tries one level higher, and if frames go long again
// within PROBE_FAIL seconds that level is marked bad and never tried again this session.

export interface GovLevel { pixelRatio: number; shadowSize: number; post: boolean }

export const SLOW_MS = 21; // a window whose median frame is slower than this (~48 fps) steps down
const FAST_MS = 18.5; // median at or under this counts as a clean window
const WINDOW = 1.0; // seconds per measurement window
const DOWN_AFTER = 2; // consecutive slow windows before stepping down
const UP_AFTER = 8; // consecutive clean windows before probing one level up
const PROBE_FAIL = 5; // seconds after a step up during which a slow window marks it bad

export function levelsFor(tier: 'high' | 'low', dpr: number): GovLevel[] {
  const top = Math.min(dpr, tier === 'high' ? 2 : 1.25);
  // pdm.41: low tier sheds shadow size before dropping under 1.0 (0.85 stair-stepped every silhouette)
  const ratios = (tier === 'high' ? [top, Math.min(top, 1.5), Math.min(top, 1.0), Math.min(top, 0.85)] : [top, Math.min(top, 1.0)]).filter((r, i, a) => i === 0 || r < a[i - 1] - 0.01);
  const shadow = tier === 'high' ? 2048 : 1024;
  const post = tier === 'high';
  const levels: GovLevel[] = ratios.map((pixelRatio) => ({ pixelRatio, shadowSize: shadow, post }));
  const last = levels[levels.length - 1];
  levels.push({ ...last, shadowSize: shadow / 2 });
  if (post) levels.push({ ...last, shadowSize: shadow / 2, post: false });
  return levels;
}

export class Governor {
  level = 0;
  private samples: number[] = [];
  private t = 0;
  private slow = 0;
  private fast = 0;
  private sinceUp = Infinity;
  private bad = new Set<number>();
  enabled = true;

  constructor(readonly levels: GovLevel[], private onChange: (l: GovLevel, i: number) => void) {}

  /** Feed one rendered frame's duration in seconds. Ignore paused/menu frames by not calling. */
  frame(dt: number) {
    if (!this.enabled || dt <= 0 || dt > 0.25) return; // tab switches and stalls are not load
    this.samples.push(dt * 1000);
    this.t += dt;
    this.sinceUp += dt;
    if (this.t < WINDOW) return;
    const s = this.samples.sort((a, b) => a - b);
    const median = s[s.length >> 1];
    this.samples.length = 0;
    this.t = 0;
    if (median > SLOW_MS) {
      this.fast = 0;
      if (this.sinceUp < PROBE_FAIL && this.level < this.levels.length - 1) {
        // the probe failed: this level is too heavy for this machine, go back and remember it
        this.bad.add(this.level);
        this.sinceUp = Infinity; // one probe, one verdict
        this.set(this.level + 1);
        return;
      }
      if (++this.slow >= DOWN_AFTER && this.level < this.levels.length - 1) this.set(this.level + 1);
    } else {
      this.slow = 0;
      if (median <= FAST_MS && ++this.fast >= UP_AFTER && this.level > 0 && !this.bad.has(this.level - 1)) {
        this.set(this.level - 1);
        this.sinceUp = 0;
      }
    }
  }

  private set(i: number) {
    this.level = i;
    this.slow = 0;
    this.fast = 0;
    this.onChange(this.levels[i], i);
  }
}
