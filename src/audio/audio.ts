// Ascend Arena — synthesized audio (WebAudio only, no audio files).
//
// Everything here is generated at runtime: sound effects are built from
// oscillators, filtered noise and Karplus-Strong plucked-string buffers; the
// music is a generative, endlessly looping pentatonic score (zither, bamboo
// flute, warm pad drone, taiko drums, gong) written for this game.
//
// Graph:
//   voice(gain->pan) -> sfxBus ----------------\
//                    \-> sfxWet -> reverb -----+-> mix -> compressor -> master -> out
//   music mode gain -> musicBus -> musicWet ---/
//
// The AudioContext is created lazily in unlock() (browser autoplay policy).

export type SfxName =
  | 'hit' | 'hitHeavy' | 'crit' | 'slash' | 'swordWhoosh' | 'dash' | 'dodge'
  | 'arrow' | 'talisman' | 'thunder' | 'quake' | 'roar' | 'bell' | 'palm'
  | 'swordRain' | 'bloom' | 'frostBlade' | 'lotus' | 'heal' | 'pill' | 'coin'
  | 'levelUp' | 'breakthrough' | 'kill' | 'death' | 'towerShot' | 'towerFall'
  | 'bossRoar' | 'gong' | 'uiClick' | 'uiHover' | 'buy' | 'denied' | 'victory' | 'defeat' | 'countdown';

export type MusicMode = 'off' | 'menu' | 'battle' | 'intense' | 'victory' | 'defeat';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const MAJ_PENT = [0, 2, 4, 7, 9] as const;
const MIN_PENT = [0, 3, 5, 7, 10] as const;

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
const ftom = (f: number): number => 69 + 12 * Math.log2(f / 440);
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)] as T;
}
const EPS = 0.0001;

interface OscOpts {
  type?: OscillatorType;
  f: number;
  /** glide target frequency */
  f2?: number;
  /** glide time (default: dur) */
  glide?: number;
  t: number;
  dur: number;
  gain: number;
  /** attack time */
  a?: number;
  detune?: number;
  /** optional lowpass cutoff */
  lp?: number;
}

interface NoiseOpts {
  t: number;
  dur: number;
  gain: number;
  a?: number;
  filter?: BiquadFilterType;
  f?: number;
  f2?: number;
  glide?: number;
  q?: number;
  brown?: boolean;
  /** tremolo rate (Hz) — e.g. paper flutter */
  trem?: number;
  tremDepth?: number;
}

// ---------------------------------------------------------------------------
// Kit: synthesis primitives bound to one (online or offline) context.
// Noise buffers, reverb impulse and plucked-string buffers are built once.
// ---------------------------------------------------------------------------

class Kit {
  readonly white: AudioBuffer;
  readonly brown: AudioBuffer;
  private readonly ksCache = new Map<number, { buf: AudioBuffer; corr: number }>();

  constructor(readonly ctx: BaseAudioContext) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2);
    this.white = ctx.createBuffer(1, len, sr);
    const w = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) w[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, sr);
    const b = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      b[i] = last * 3.5;
    }
  }

  makeImpulse(seconds: number, decayPow: number): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += ((Math.random() * 2 - 1) - lp) * 0.6; // slightly darkened tail
        d[i] = lp * Math.pow(1 - i / len, decayPow);
      }
    }
    return buf;
  }

  /** Linear attack to `peak`, exponential decay to silence at t+dur. */
  env(p: AudioParam, t: number, a: number, peak: number, dur: number): void {
    const pk = Math.max(peak, 2 * EPS);
    p.setValueAtTime(EPS, t);
    p.linearRampToValueAtTime(pk, t + a);
    p.exponentialRampToValueAtTime(EPS, t + Math.max(a + 0.01, dur));
  }

  osc(out: AudioNode, o: OscOpts): void {
    const ctx = this.ctx;
    const n = ctx.createOscillator();
    n.type = o.type ?? 'sine';
    n.frequency.setValueAtTime(Math.max(1, o.f), o.t);
    if (o.f2 !== undefined) {
      n.frequency.exponentialRampToValueAtTime(Math.max(1, o.f2), o.t + (o.glide ?? o.dur));
    }
    if (o.detune) n.detune.value = o.detune;
    const g = ctx.createGain();
    this.env(g.gain, o.t, o.a ?? 0.003, o.gain, o.dur);
    if (o.lp !== undefined) {
      const fl = ctx.createBiquadFilter();
      fl.type = 'lowpass';
      fl.frequency.value = o.lp;
      fl.Q.value = 0.7;
      n.connect(fl).connect(g);
    } else {
      n.connect(g);
    }
    g.connect(out);
    n.start(o.t);
    n.stop(o.t + o.dur + 0.03);
  }

  noise(out: AudioNode, o: NoiseOpts): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = o.brown ? this.brown : this.white;
    src.loop = true;
    let head: AudioNode = src;
    if (o.filter) {
      const fl = ctx.createBiquadFilter();
      fl.type = o.filter;
      fl.frequency.setValueAtTime(o.f ?? 1000, o.t);
      if (o.f2 !== undefined) {
        fl.frequency.exponentialRampToValueAtTime(Math.max(10, o.f2), o.t + (o.glide ?? o.dur));
      }
      fl.Q.value = o.q ?? 1;
      head.connect(fl);
      head = fl;
    }
    if (o.trem) {
      const depth = o.tremDepth ?? 0.6;
      const tg = ctx.createGain();
      tg.gain.value = 1 - depth;
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = o.trem;
      const lg = ctx.createGain();
      lg.gain.value = depth;
      lfo.connect(lg).connect(tg.gain);
      lfo.start(o.t);
      lfo.stop(o.t + o.dur + 0.03);
      head.connect(tg);
      head = tg;
    }
    const g = ctx.createGain();
    this.env(g.gain, o.t, o.a ?? 0.002, o.gain, o.dur);
    head.connect(g).connect(out);
    src.start(o.t, Math.random() * 1.5);
    src.stop(o.t + o.dur + 0.03);
  }

  /** Karplus-Strong plucked string rendered once per MIDI note and cached. */
  private ks(m: number): { buf: AudioBuffer; corr: number } {
    const hit = this.ksCache.get(m);
    if (hit) return hit;
    const sr = this.ctx.sampleRate;
    const f = mtof(m);
    const N = Math.max(2, Math.floor(sr / f - 0.5));
    const dur = clamp(2.6 - (m - 45) * 0.035, 0.7, 2.6);
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    // Excitation: short lowpassed noise burst (softer than raw white noise).
    let lp = 0;
    for (let i = 0; i < N && i < len; i++) {
      lp += ((Math.random() * 2 - 1) - lp) * 0.55;
      d[i] = lp;
    }
    // Per-period loss so the note reaches ~-60 dB by the end of the buffer.
    const g = Math.pow(0.001, 1 / (dur * f));
    for (let i = N; i < len; i++) {
      const a = d[i - N] as number;
      const b = i - N - 1 >= 0 ? (d[i - N - 1] as number) : 0;
      d[i] = g * 0.5 * (a + b);
    }
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i] as number));
    const norm = peak > 0 ? 0.9 / peak : 1;
    const fade = Math.min(400, len);
    for (let i = 0; i < len; i++) {
      let v = (d[i] as number) * norm;
      if (i >= len - fade) v *= (len - i) / fade;
      d[i] = v;
    }
    const entry = { buf, corr: f / (sr / (N + 0.5)) };
    this.ksCache.set(m, entry);
    return entry;
  }

  /** Zither-like pluck. `bend` > 0 slides up into the note from below (guzheng press). */
  pluck(out: AudioNode, t: number, f: number, gain: number, opts?: { bend?: number; dur?: number; tone?: number }): void {
    const ctx = this.ctx;
    const m = Math.round(ftom(f));
    const e = this.ks(clamp(m, 24, 108));
    const src = ctx.createBufferSource();
    src.buffer = e.buf;
    const rate = (e.corr * f) / mtof(clamp(m, 24, 108));
    const bend = opts?.bend ?? 0;
    if (bend > 0) {
      src.playbackRate.setValueAtTime(rate * (1 - bend), t);
      src.playbackRate.linearRampToValueAtTime(rate, t + 0.09);
    } else {
      src.playbackRate.setValueAtTime(rate, t);
    }
    const g = ctx.createGain();
    let head: AudioNode = src;
    if (opts?.tone !== undefined) {
      const fl = ctx.createBiquadFilter();
      fl.type = 'lowpass';
      fl.frequency.value = opts.tone;
      src.connect(fl);
      head = fl;
    }
    head.connect(g).connect(out);
    src.start(t);
    if (opts?.dur !== undefined) {
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(EPS, t + opts.dur);
      src.stop(t + opts.dur + 0.02);
    } else {
      g.gain.value = gain;
    }
  }

  /** Struck bell: inharmonic partials with individual decays (classic additive bell recipe). */
  bell(out: AudioNode, t: number, f: number, gain: number, dur: number): void {
    const parts: ReadonlyArray<readonly [number, number, number]> = [
      // ratio, amp, relative duration
      [0.56, 0.9, 1.0], [0.92, 0.8, 0.65], [1.19, 1.0, 0.55], [1.71, 0.6, 0.35],
      [2.0, 0.55, 0.3], [2.74, 0.45, 0.22], [3.76, 0.3, 0.12], [4.07, 0.3, 0.09],
    ];
    for (const [r, a, d] of parts) {
      this.osc(out, { f: f * r, t, dur: dur * d, gain: gain * a * 0.3, a: 0.002 });
    }
    // slow beating on the hum tone
    this.osc(out, { f: f * 0.56 + 1.1, t, dur: dur * 0.9, gain: gain * 0.2, a: 0.002 });
  }

  /** Big gong: rich inharmonic partials; upper partials swell in after the strike. */
  gong(out: AudioNode, t: number, f: number, gain: number, dur: number): void {
    const ratios = [1, 1.52, 2.03, 2.41, 2.93, 3.54, 4.15, 4.91, 5.67, 6.8];
    ratios.forEach((r, i) => {
      const amp = gain * 0.32 / (1 + i * 0.55);
      const a = 0.01 + i * 0.07; // bloom: brighter partials arrive later
      const fr = f * r * (1 + rnd(-0.003, 0.003));
      this.osc(out, { f: fr * 1.008, f2: fr, glide: 1.2, t, dur: dur * (1 - i * 0.06), gain: amp, a });
    });
    this.osc(out, { f: f * 1.0 + 0.8, t, dur: dur * 0.9, gain: gain * 0.15, a: 0.02 });
    // mallet thump + air
    this.osc(out, { f: f * 0.6, f2: f * 0.45, t, dur: 0.35, gain: gain * 0.5 });
    this.noise(out, { t, dur: 0.25, gain: gain * 0.25, filter: 'lowpass', f: 700 });
    this.noise(out, { t: t + 0.2, dur: dur * 0.7, a: 0.8, gain: gain * 0.05, filter: 'bandpass', f: f * 8, q: 2 });
  }

  /** Detuned low saws through a lowpass with an amplitude "growl" LFO. */
  growl(out: AudioNode, t: number, f: number, f2: number, dur: number, gain: number, cutoff: number, lfoHz: number): void {
    const ctx = this.ctx;
    const fl = ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(cutoff, t);
    fl.frequency.linearRampToValueAtTime(cutoff * 1.4, t + dur * 0.3);
    fl.frequency.exponentialRampToValueAtTime(cutoff * 0.5, t + dur);
    fl.Q.value = 4;
    const trem = ctx.createGain();
    trem.gain.value = 0.55;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = lfoHz;
    const lg = ctx.createGain();
    lg.gain.value = 0.45;
    lfo.connect(lg).connect(trem.gain);
    const g = ctx.createGain();
    this.env(g.gain, t, dur * 0.15, gain, dur);
    fl.connect(trem).connect(g).connect(out);
    for (const det of [-14, 0, 11]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.detune.value = det;
      o.frequency.setValueAtTime(f, t);
      o.frequency.linearRampToValueAtTime(f * 1.12, t + dur * 0.25);
      o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
      o.connect(fl);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    lfo.start(t);
    lfo.stop(t + dur + 0.03);
  }

  /** Bamboo flute: sine + a little 2nd harmonic, breath noise, delayed vibrato, bend-in. */
  flute(out: AudioNode, t: number, f: number, dur: number, gain: number): void {
    const ctx = this.ctx;
    const g = ctx.createGain();
    const rel = Math.min(0.35, dur * 0.3);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.12);
    g.gain.setValueAtTime(gain, t + dur - rel);
    g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(out);
    const vib = ctx.createOscillator();
    vib.frequency.value = rnd(4.6, 5.6);
    const vg = ctx.createGain();
    vg.gain.setValueAtTime(0, t);
    vg.gain.linearRampToValueAtTime(f * 0.007, t + Math.min(0.6, dur * 0.5));
    vib.connect(vg);
    const end = t + dur + 0.05;
    for (const [mul, amp, type] of [[1, 1, 'sine'], [2, 0.12, 'sine'], [3, 0.04, 'triangle']] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f * mul * 0.95, t);
      o.frequency.exponentialRampToValueAtTime(f * mul, t + 0.11);
      vg.connect(o.frequency);
      const og = ctx.createGain();
      og.gain.value = amp;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(end);
    }
    vib.start(t);
    vib.stop(end);
    // breath: a "chiff" at the start and a soft constant air layer
    this.noise(out, { t, dur: 0.18, gain: gain * 0.35, filter: 'bandpass', f: f * 2, q: 3 });
    const air = ctx.createBufferSource();
    air.buffer = this.white;
    air.loop = true;
    const af = ctx.createBiquadFilter();
    af.type = 'bandpass';
    af.frequency.value = f * 1.5;
    af.Q.value = 1.2;
    const ag = ctx.createGain();
    ag.gain.value = 0.06;
    air.connect(af).connect(ag).connect(g);
    air.start(t, Math.random());
    air.stop(end);
  }

  /** Warm pad: detuned saws per note, one shared lowpass, slow swell/release. */
  pad(out: AudioNode, t: number, freqs: readonly number[], dur: number, gain: number, cutoff: number): void {
    const ctx = this.ctx;
    const fl = ctx.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.setValueAtTime(cutoff * 0.7, t);
    fl.frequency.linearRampToValueAtTime(cutoff, t + dur * 0.5);
    fl.frequency.linearRampToValueAtTime(cutoff * 0.7, t + dur);
    fl.Q.value = 0.5;
    const g = ctx.createGain();
    const a = Math.min(1.4, dur * 0.35);
    const r = Math.min(1.6, dur * 0.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + a);
    g.gain.setValueAtTime(gain, t + dur - r);
    g.gain.linearRampToValueAtTime(0, t + dur);
    fl.connect(g).connect(out);
    const per = 1 / (freqs.length * 2);
    for (const f of freqs) {
      for (const det of [-8, 7]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = f;
        o.detune.value = det;
        const og = ctx.createGain();
        og.gain.value = per;
        o.connect(og).connect(fl);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }

  /** Taiko family: 1 = big don, 2 = rim "ka", 3 = small don. */
  taiko(out: AudioNode, t: number, kind: number, gain: number): void {
    if (kind === 1) {
      this.osc(out, { f: 125, f2: 46, glide: 0.3, t, dur: 0.6, gain: gain });
      this.osc(out, { f: 250, f2: 90, glide: 0.08, t, dur: 0.1, gain: gain * 0.3 });
      this.noise(out, { t, dur: 0.08, gain: gain * 0.35, filter: 'lowpass', f: 1300 });
    } else if (kind === 2) {
      this.noise(out, { t, dur: 0.035, gain: gain * 0.5, filter: 'bandpass', f: 2800, q: 4 });
      this.osc(out, { f: 1150, t, dur: 0.035, gain: gain * 0.2, type: 'triangle' });
    } else {
      this.osc(out, { f: 210, f2: 105, glide: 0.15, t, dur: 0.25, gain: gain * 0.55 });
      this.noise(out, { t, dur: 0.05, gain: gain * 0.25, filter: 'lowpass', f: 2000 });
    }
  }
}

// ---------------------------------------------------------------------------
// Sound effects
// ---------------------------------------------------------------------------

type SfxFn = (k: Kit, o: AudioNode, t: number, p: number) => number;

interface SfxDef {
  fn: SfxFn;
  /** max concurrent voices of this name */
  max: number;
  /** min seconds between two plays of this name */
  gap: number;
  /** random pitch variation (+/- fraction) */
  jitter: number;
  /** reverb send 0..1 */
  wet: number;
  gain: number;
}

const coinFn: SfxFn = (k, o, t, p) => {
  k.osc(o, { type: 'triangle', f: 1976 * p, t, dur: 0.12, gain: 0.25 });
  k.osc(o, { f: 1976 * p * 2, t, dur: 0.05, gain: 0.05 });
  k.osc(o, { type: 'triangle', f: 2637 * p, t: t + 0.07, dur: 0.24, gain: 0.25 });
  k.osc(o, { f: 2637 * p * 2, t: t + 0.07, dur: 0.07, gain: 0.05 });
  return 0.32;
};

const SFX: Record<SfxName, SfxDef> = {
  hit: {
    max: 4, gap: 0.03, jitter: 0.08, wet: 0, gain: 0.8,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.09, gain: 0.55, filter: 'bandpass', f: 2200 * p, f2: 900 * p, q: 1.3 });
      k.osc(o, { f: 150 * p, f2: 55 * p, t, dur: 0.13, gain: 0.8 });
      return 0.15;
    },
  },
  hitHeavy: {
    max: 3, gap: 0.04, jitter: 0.06, wet: 0.05, gain: 0.9,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.2, gain: 0.6, filter: 'bandpass', f: 1400 * p, f2: 350 * p, q: 1 });
      k.osc(o, { f: 120 * p, f2: 38 * p, t, dur: 0.3, gain: 1 });
      k.noise(o, { t, dur: 0.25, gain: 0.4, filter: 'lowpass', f: 500 * p, brown: true });
      return 0.32;
    },
  },
  crit: {
    max: 3, gap: 0.04, jitter: 0.05, wet: 0.15, gain: 0.85,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.05, gain: 0.6, filter: 'highpass', f: 2500 * p });
      k.osc(o, { f: 170 * p, f2: 60 * p, t, dur: 0.14, gain: 0.85 });
      for (const [r, g] of [[1, 0.22], [2.76, 0.12], [5.4, 0.05]] as const) {
        k.osc(o, { f: 1900 * p * r, t: t + 0.01, dur: 0.45 / r + 0.1, gain: g });
      }
      k.osc(o, { type: 'square', f: 3200 * p, t, dur: 0.02, gain: 0.06 });
      return 0.5;
    },
  },
  slash: {
    max: 4, gap: 0.03, jitter: 0.1, wet: 0, gain: 0.7,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.17, a: 0.03, gain: 0.55, filter: 'bandpass', f: 500 * p, f2: 4200 * p, q: 2.5 });
      k.noise(o, { t: t + 0.08, dur: 0.06, gain: 0.15, filter: 'highpass', f: 5000 });
      return 0.2;
    },
  },
  swordWhoosh: {
    max: 4, gap: 0.03, jitter: 0.1, wet: 0.05, gain: 0.7,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.3, a: 0.1, gain: 0.5, filter: 'bandpass', f: 350 * p, f2: 2600 * p, q: 3.5 });
      k.osc(o, { f: 2400 * p, f2: 2300 * p, t: t + 0.05, dur: 0.35, gain: 0.035, a: 0.05 });
      return 0.42;
    },
  },
  dash: {
    max: 3, gap: 0.04, jitter: 0.08, wet: 0, gain: 0.7,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.26, a: 0.04, gain: 0.45, filter: 'lowpass', f: 300 * p, f2: 2400 * p, q: 0.7 });
      k.osc(o, { type: 'triangle', f: 160 * p, f2: 320 * p, t, dur: 0.2, gain: 0.12 });
      return 0.3;
    },
  },
  dodge: {
    max: 3, gap: 0.04, jitter: 0.08, wet: 0, gain: 0.7,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.16, a: 0.01, gain: 0.45, filter: 'bandpass', f: 2600 * p, f2: 700 * p, q: 1.5 });
      k.noise(o, { t, dur: 0.08, gain: 0.1, filter: 'highpass', f: 6000 });
      return 0.2;
    },
  },
  arrow: {
    max: 4, gap: 0.03, jitter: 0.07, wet: 0, gain: 0.75,
    fn: (k, o, t, p) => {
      k.pluck(o, t, 220 * p, 0.5, { dur: 0.35, tone: 3000 });
      k.osc(o, { type: 'triangle', f: 220 * p, f2: 170 * p, t, dur: 0.12, gain: 0.12 });
      k.noise(o, { t: t + 0.02, dur: 0.3, a: 0.05, gain: 0.22, filter: 'bandpass', f: 5000 * p, f2: 1800 * p, q: 0.8 });
      return 0.4;
    },
  },
  talisman: {
    max: 3, gap: 0.05, jitter: 0.04, wet: 0.25, gain: 0.7,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.3, a: 0.02, gain: 0.35, filter: 'bandpass', f: 2800 * p, q: 0.9, trem: 28, tremDepth: 0.7 });
      [81, 86, 88].forEach((m, i) => {
        const f = mtof(m) * p;
        const ti = t + 0.12 + i * 0.06;
        k.osc(o, { f, t: ti, dur: 0.5, gain: 0.16 });
        k.osc(o, { f: f * 2.01, t: ti, dur: 0.25, gain: 0.04 });
      });
      return 0.8;
    },
  },
  thunder: {
    max: 2, gap: 0.08, jitter: 0.06, wet: 0.3, gain: 1,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.07, gain: 1, filter: 'highpass', f: 1200 * p });
      k.noise(o, { t: t + 0.05, dur: 0.1, gain: 0.7, filter: 'highpass', f: 800 * p });
      k.noise(o, { t, dur: 0.25, gain: 0.3, filter: 'bandpass', f: 3000 * p, q: 0.5 });
      k.noise(o, { t: t + 0.03, dur: 1.3, a: 0.05, gain: 0.9, filter: 'lowpass', f: 900 * p, f2: 120, brown: true });
      k.noise(o, { t: t + 0.35, dur: 1.0, a: 0.2, gain: 0.55, filter: 'lowpass', f: 300, brown: true });
      k.osc(o, { f: 55 * p, f2: 32, t, dur: 1.1, gain: 0.45 });
      return 1.45;
    },
  },
  quake: {
    max: 2, gap: 0.08, jitter: 0.05, wet: 0.1, gain: 1,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 95 * p, f2: 28, t, dur: 0.9, gain: 1 });
      k.osc(o, { type: 'triangle', f: 60 * p, f2: 30, t, dur: 0.6, gain: 0.3 });
      k.noise(o, { t, dur: 1.0, a: 0.01, gain: 0.8, filter: 'lowpass', f: 400 * p, f2: 100, brown: true });
      k.noise(o, { t, dur: 0.3, gain: 0.35, filter: 'bandpass', f: 600 * p, q: 0.8 });
      return 1.0;
    },
  },
  palm: {
    max: 3, gap: 0.05, jitter: 0.06, wet: 0.05, gain: 0.9,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 200 * p, f2: 48, t, dur: 0.38, gain: 0.95 });
      k.noise(o, { t, dur: 0.15, gain: 0.45, filter: 'bandpass', f: 900 * p, f2: 300 * p, q: 0.8 });
      k.noise(o, { t, dur: 0.4, gain: 0.45, filter: 'lowpass', f: 250, brown: true });
      return 0.42;
    },
  },
  roar: {
    max: 2, gap: 0.1, jitter: 0.08, wet: 0.1, gain: 0.85,
    fn: (k, o, t, p) => {
      k.growl(o, t, 150 * p, 105 * p, 0.85, 0.5, 1100, 17);
      k.noise(o, { t, dur: 0.7, a: 0.08, gain: 0.25, filter: 'bandpass', f: 700 * p, q: 1 });
      return 0.9;
    },
  },
  bell: {
    max: 2, gap: 0.08, jitter: 0.01, wet: 0.4, gain: 0.8,
    fn: (k, o, t, p) => {
      k.bell(o, t, 520 * p, 0.5, 2.6);
      return 2.7;
    },
  },
  swordRain: {
    max: 2, gap: 0.1, jitter: 0.05, wet: 0.2, gain: 0.8,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.6, a: 0.2, gain: 0.3, filter: 'bandpass', f: 400 * p, f2: 2000 * p, q: 2 });
      for (let i = 0; i < 7; i++) {
        const ti = t + i * 0.08 + rnd(0, 0.04);
        k.noise(o, { t: ti, dur: 0.05, gain: 0.25, filter: 'bandpass', f: 4500 * p, q: 4 });
        k.osc(o, { f: rnd(2200, 3400) * p, t: ti, dur: 0.25, gain: 0.06 });
      }
      return 0.95;
    },
  },
  bloom: {
    max: 2, gap: 0.08, jitter: 0.03, wet: 0.3, gain: 0.75,
    fn: (k, o, t, p) => {
      [74, 78, 81, 83, 86].forEach((m, i) => {
        k.osc(o, { type: 'triangle', f: mtof(m) * p, t: t + i * 0.05, dur: 0.5, gain: 0.12 });
      });
      k.noise(o, { t, dur: 0.6, a: 0.3, gain: 0.12, filter: 'bandpass', f: 1500 * p, f2: 4000 * p, q: 1 });
      return 0.9;
    },
  },
  frostBlade: {
    max: 3, gap: 0.06, jitter: 0.04, wet: 0.25, gain: 0.75,
    fn: (k, o, t, p) => {
      k.noise(o, { t, dur: 0.25, gain: 0.35, filter: 'bandpass', f: 500 * p, f2: 3000 * p, q: 3 });
      k.noise(o, { t, dur: 0.3, a: 0.01, gain: 0.22, filter: 'highpass', f: 5000 });
      for (const f of [2900, 4100, 5600]) k.osc(o, { f: f * p, t: t + 0.02, dur: 0.5, gain: 0.07 });
      return 0.6;
    },
  },
  lotus: {
    max: 2, gap: 0.08, jitter: 0.03, wet: 0.35, gain: 0.8,
    fn: (k, o, t, p) => {
      [74, 81, 86].forEach((m, i) => k.pluck(o, t + i * 0.03, mtof(m) * p, 0.3, { dur: 1.0 }));
      for (const m of [62, 69, 74, 78]) k.osc(o, { f: mtof(m) * p, t, dur: 1.0, a: 0.15, gain: 0.07 });
      k.noise(o, { t, dur: 0.8, a: 0.4, gain: 0.08, filter: 'bandpass', f: 2000 * p, q: 1.5 });
      return 1.2;
    },
  },
  heal: {
    max: 2, gap: 0.08, jitter: 0.02, wet: 0.35, gain: 0.7,
    fn: (k, o, t, p) => {
      [74, 76, 78, 81, 83, 86].forEach((m, i) => {
        const f = mtof(m) * p;
        const ti = t + i * 0.07;
        k.osc(o, { f, t: ti, dur: 0.7, a: 0.02, gain: 0.11 });
        k.osc(o, { f: f * 2, t: ti, dur: 0.5, a: 0.02, gain: 0.035, detune: 6 });
      });
      k.noise(o, { t, dur: 0.7, a: 0.3, gain: 0.04, filter: 'highpass', f: 7000 });
      return 1.15;
    },
  },
  pill: {
    max: 2, gap: 0.08, jitter: 0.03, wet: 0.25, gain: 0.7,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 280 * p, f2: 520 * p, t, dur: 0.12, gain: 0.25 });
      [81, 86, 90].forEach((m, i) => k.osc(o, { f: mtof(m) * p, t: t + 0.08 + i * 0.06, dur: 0.4, gain: 0.1 }));
      return 0.6;
    },
  },
  coin: { max: 3, gap: 0.04, jitter: 0.02, wet: 0.05, gain: 0.6, fn: coinFn },
  levelUp: {
    max: 1, gap: 0.2, jitter: 0, wet: 0.3, gain: 0.75,
    fn: (k, o, t, p) => {
      [62, 66, 69, 71, 74, 78, 81].forEach((m, i) => {
        k.osc(o, { type: 'triangle', f: mtof(m) * p, t: t + i * 0.065, dur: 0.35, gain: 0.18 });
      });
      k.osc(o, { f: mtof(86) * p, t: t + 0.46, dur: 0.8, gain: 0.12 });
      k.bell(o, t + 0.46, mtof(86) * p, 0.12, 1.0);
      return 1.4;
    },
  },
  breakthrough: {
    max: 1, gap: 0.3, jitter: 0, wet: 0.45, gain: 0.85,
    fn: (k, o, t, p) => {
      k.gong(o, t, 73 * p, 0.55, 4);
      [62, 64, 66, 69, 71, 74, 76, 78, 81, 83, 86].forEach((m, i) => {
        k.osc(o, { type: 'triangle', f: mtof(m) * p, t: t + 0.15 + i * 0.06, dur: 0.5, gain: 0.13 });
      });
      k.noise(o, { t, dur: 2.5, a: 1.2, gain: 0.1, filter: 'highpass', f: 6000 });
      for (const m of [50, 57, 62, 69, 74]) k.osc(o, { f: mtof(m) * p, t: t + 0.6, dur: 3, a: 0.6, gain: 0.05 });
      return 4.2;
    },
  },
  kill: {
    max: 2, gap: 0.06, jitter: 0, wet: 0.15, gain: 0.8,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 140 * p, f2: 50, t, dur: 0.15, gain: 0.7 });
      k.osc(o, { type: 'square', f: mtof(74) * p, t, dur: 0.09, gain: 0.1, lp: 3500 });
      k.osc(o, { type: 'triangle', f: mtof(74) * p, t, dur: 0.09, gain: 0.2 });
      k.osc(o, { type: 'square', f: mtof(81) * p, t: t + 0.08, dur: 0.3, gain: 0.1, lp: 3500 });
      k.osc(o, { type: 'triangle', f: mtof(81) * p, t: t + 0.08, dur: 0.3, gain: 0.22 });
      return 0.45;
    },
  },
  death: {
    max: 2, gap: 0.08, jitter: 0.03, wet: 0.2, gain: 0.75,
    fn: (k, o, t, p) => {
      k.osc(o, { type: 'triangle', f: 440 * p, f2: 110 * p, glide: 0.7, t, dur: 0.8, gain: 0.3 });
      k.osc(o, { type: 'sawtooth', f: 440 * p, f2: 110 * p, glide: 0.7, t, dur: 0.8, gain: 0.08, lp: 1200 });
      k.noise(o, { t, dur: 0.3, gain: 0.15, filter: 'lowpass', f: 600 });
      return 0.85;
    },
  },
  towerShot: {
    max: 3, gap: 0.04, jitter: 0.06, wet: 0.05, gain: 0.7,
    fn: (k, o, t, p) => {
      k.osc(o, { type: 'sawtooth', f: 1400 * p, f2: 180 * p, t, dur: 0.2, gain: 0.16, lp: 5000 });
      k.osc(o, { type: 'square', f: 700 * p, f2: 90 * p, t, dur: 0.18, gain: 0.09, lp: 4000 });
      k.osc(o, { f: 2600 * p, f2: 600 * p, t, dur: 0.1, gain: 0.1 });
      k.noise(o, { t, dur: 0.05, gain: 0.25, filter: 'highpass', f: 3000 });
      return 0.25;
    },
  },
  towerFall: {
    max: 1, gap: 0.2, jitter: 0.04, wet: 0.25, gain: 1,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 75 * p, f2: 26, t, dur: 1.4, gain: 1 });
      k.noise(o, { t, dur: 1.6, a: 0.03, gain: 0.9, filter: 'lowpass', f: 600 * p, f2: 150, brown: true });
      for (let i = 0; i < 10; i++) {
        k.noise(o, { t: t + rnd(0, 1.1), dur: rnd(0.04, 0.12), gain: rnd(0.15, 0.35), filter: 'bandpass', f: rnd(300, 1600) * p, q: 2 });
      }
      return 1.7;
    },
  },
  bossRoar: {
    max: 1, gap: 0.3, jitter: 0.03, wet: 0.3, gain: 1,
    fn: (k, o, t, p) => {
      k.growl(o, t, 72 * p, 55 * p, 1.7, 0.7, 600, 23);
      k.growl(o, t, 36 * p, 30 * p, 1.6, 0.4, 300, 11);
      k.noise(o, { t, dur: 1.6, a: 0.2, gain: 0.5, filter: 'lowpass', f: 400, brown: true });
      return 1.8;
    },
  },
  gong: {
    max: 1, gap: 0.2, jitter: 0.01, wet: 0.4, gain: 0.9,
    fn: (k, o, t, p) => {
      k.gong(o, t, 92 * p, 0.8, 4.5);
      return 4.6;
    },
  },
  uiClick: {
    max: 2, gap: 0.03, jitter: 0.02, wet: 0, gain: 0.6,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 1900 * p, f2: 1300 * p, t, dur: 0.035, gain: 0.25, a: 0.001 });
      k.noise(o, { t, dur: 0.015, gain: 0.15, filter: 'bandpass', f: 3500, q: 3 });
      return 0.05;
    },
  },
  uiHover: {
    max: 2, gap: 0.04, jitter: 0.02, wet: 0, gain: 0.5,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 3300 * p, t, dur: 0.045, gain: 0.07, a: 0.002 });
      return 0.06;
    },
  },
  buy: {
    max: 2, gap: 0.06, jitter: 0.01, wet: 0.2, gain: 0.7,
    fn: (k, o, t, p) => {
      coinFn(k, o, t, p);
      k.bell(o, t + 0.1, 1320 * p, 0.18, 1.2);
      return 1.3;
    },
  },
  denied: {
    max: 1, gap: 0.12, jitter: 0, wet: 0, gain: 0.7,
    fn: (k, o, t, p) => {
      for (let i = 0; i < 2; i++) {
        const ti = t + i * 0.13;
        k.osc(o, { type: 'square', f: 110 * p, t: ti, dur: 0.1, gain: 0.16, a: 0.005, lp: 900 });
        k.osc(o, { type: 'square', f: 116.5 * p, t: ti, dur: 0.1, gain: 0.14, a: 0.005, lp: 900 });
      }
      return 0.28;
    },
  },
  victory: {
    max: 1, gap: 0.5, jitter: 0, wet: 0.35, gain: 0.8,
    fn: (k, o, t, p) => {
      const ms = [62, 66, 69, 74, 78, 81];
      const ts = [0, 0.1, 0.2, 0.3, 0.42, 0.55];
      ms.forEach((m, i) => {
        const last = i === ms.length - 1;
        const f = mtof(m) * p;
        k.osc(o, { type: 'triangle', f, t: t + (ts[i] as number), dur: last ? 1.3 : 0.3, gain: 0.2 });
        k.pluck(o, t + (ts[i] as number), f, 0.18, { dur: last ? 1.3 : 0.4 });
      });
      for (const m of [74, 78, 81, 86]) k.osc(o, { f: mtof(m) * p, t: t + 0.55, dur: 1.4, a: 0.05, gain: 0.06 });
      k.bell(o, t + 0.55, 1175 * p, 0.14, 1.4);
      return 2.0;
    },
  },
  defeat: {
    max: 1, gap: 0.5, jitter: 0, wet: 0.35, gain: 0.8,
    fn: (k, o, t, p) => {
      const ms = [74, 72, 69, 67, 65, 62]; // D minor pentatonic, descending
      ms.forEach((m, i) => {
        const last = i === ms.length - 1;
        k.osc(o, { type: 'triangle', f: mtof(m) * p, t: t + i * 0.22, dur: last ? 1.4 : 0.35, gain: 0.18, lp: 1800 });
      });
      k.osc(o, { type: 'sawtooth', f: mtof(38) * p, t: t + 0.2, dur: 2.2, a: 0.3, gain: 0.1, lp: 400 });
      return 2.6;
    },
  },
  countdown: {
    max: 2, gap: 0.05, jitter: 0, wet: 0.05, gain: 0.8,
    fn: (k, o, t, p) => {
      k.osc(o, { f: 880 * p, t, dur: 0.07, gain: 0.45, a: 0.001 });
      k.osc(o, { f: 1950 * p, t, dur: 0.03, gain: 0.15, a: 0.001 });
      k.noise(o, { t, dur: 0.02, gain: 0.3, filter: 'bandpass', f: 1200, q: 6 });
      return 0.1;
    },
  },
};

export const SFX_NAMES = Object.keys(SFX) as SfxName[];

// ---------------------------------------------------------------------------
// Generative music
// ---------------------------------------------------------------------------

interface ModeCfg {
  bpm: number;
  root: number; // MIDI of the tonic for the melody register (D4 = 62)
  scale: readonly number[];
  /** chord roots as scale-degree offsets; every chord root + 3 degrees is a perfect fifth */
  chords: readonly number[];
  barsPerChord: number;
  density: number; // melody note probability per eighth
  bend: number; // chance a zither note bends in from below
  flute: number; // chance per 4-bar phrase
  zither: number;
  pad: number;
  padCut: number;
  drums: readonly number[] | null;
  fill: readonly number[] | null;
  drumGain: number;
  ostinato: 0 | 8 | 16;
  gongEvery: number; // bars (0 = never)
  swing: number;
  register: number; // melody degree offset
  intro: boolean;
}

const MODES: Record<Exclude<MusicMode, 'off'>, ModeCfg> = {
  menu: {
    bpm: 70, root: 62, scale: MAJ_PENT, chords: [0, -1, -2, 1], barsPerChord: 2,
    density: 0.45, bend: 0.22, flute: 0.65, zither: 0.32, pad: 0.15, padCut: 900,
    drums: null, fill: null, drumGain: 0, ostinato: 0, gongEvery: 0, swing: 0.08, register: 0, intro: false,
  },
  battle: {
    bpm: 100, root: 62, scale: MAJ_PENT, chords: [0, -1, 1, -2], barsPerChord: 2,
    density: 0.58, bend: 0.15, flute: 0.3, zither: 0.3, pad: 0.12, padCut: 1100,
    drums: [1, 0, 0, 0, 2, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 0],
    fill: [1, 0, 0, 0, 2, 0, 1, 0, 1, 0, 3, 3, 1, 3, 1, 1],
    drumGain: 0.55, ostinato: 8, gongEvery: 16, swing: 0.04, register: 0, intro: false,
  },
  intense: {
    bpm: 120, root: 62, scale: MIN_PENT, chords: [0, 1, -1, -3], barsPerChord: 2,
    density: 0.7, bend: 0.12, flute: 0.2, zither: 0.28, pad: 0.12, padCut: 1300,
    drums: [1, 0, 3, 0, 2, 0, 1, 3, 1, 0, 3, 0, 2, 3, 1, 0],
    fill: [1, 0, 3, 0, 2, 0, 1, 3, 1, 3, 1, 3, 1, 3, 1, 1],
    drumGain: 0.6, ostinato: 16, gongEvery: 8, swing: 0, register: 0, intro: false,
  },
  victory: {
    bpm: 88, root: 62, scale: MAJ_PENT, chords: [0, -2, -1, -2], barsPerChord: 2,
    density: 0.6, bend: 0.2, flute: 0.75, zither: 0.32, pad: 0.14, padCut: 1200,
    drums: [1, 0, 0, 0, 0, 0, 0, 0, 3, 0, 2, 0, 0, 0, 0, 0], fill: null,
    drumGain: 0.35, ostinato: 0, gongEvery: 0, swing: 0.06, register: 2, intro: true,
  },
  defeat: {
    bpm: 56, root: 62, scale: MIN_PENT, chords: [0, -3, 1, -1], barsPerChord: 2,
    density: 0.3, bend: 0.3, flute: 0.4, zither: 0.28, pad: 0.15, padCut: 700,
    drums: null, fill: null, drumGain: 0, ostinato: 0, gongEvery: 0, swing: 0, register: -1, intro: false,
  },
};

const STEPS = [-2, -1, -1, 0, 1, 1, 2] as const;

class MusicInst {
  readonly out: GainNode;
  next: number;
  step = 0;
  fadingOut = false;
  endAt = Infinity;
  private phrase: Array<number | null> = [];
  private chordDeg = 0;
  private chordI = -1;

  constructor(readonly mode: Exclude<MusicMode, 'off'>, readonly cfg: ModeCfg, out: GainNode, start: number) {
    this.out = out;
    this.next = start;
  }

  get stepDur(): number {
    return 60 / this.cfg.bpm / 4;
  }

  private midi(deg: number): number {
    const sc = this.cfg.scale;
    const n = sc.length;
    const o = Math.floor(deg / n);
    return this.cfg.root + 12 * o + (sc[deg - o * n] as number);
  }

  /** One bar = 8 eighth-note slots of relative scale degrees (null = rest). */
  private motif(): Array<number | null> {
    const m: Array<number | null> = [];
    let d = pick([0, 3, 5]);
    for (let i = 0; i < 8; i++) {
      if (i === 0 || Math.random() < this.cfg.density) {
        m.push(d);
        d = clamp(d + pick(STEPS), -2, 9);
      } else {
        m.push(null);
      }
    }
    return m;
  }

  /** 4-bar phrase, A A' B A'' — repetition with variation so it reads as music, not noise. */
  private makePhrase(): void {
    const a = this.motif();
    const a2 = a.slice();
    const b = this.motif();
    for (let i = 5; i < 8; i++) a2[i] = Math.random() < this.cfg.density ? clamp((a[i] ?? 2) + pick(STEPS), -2, 9) : null;
    const a3 = a.slice(0, 6);
    a3.push(null, pick([0, 5])); // resolve to a chord tone
    this.phrase = [...a, ...a2, ...b, ...a3];
  }

  schedule(k: Kit, t: number): void {
    const c = this.cfg;
    const s = this.step;
    const sib = s % 16;
    const bar = Math.floor(s / 16);
    const o = this.out;
    const sd = this.stepDur;

    if (sib === 0) {
      if (bar % c.barsPerChord === 0) {
        this.chordI = (this.chordI + 1) % c.chords.length;
        this.chordDeg = c.chords[this.chordI] as number;
        const cd = this.chordDeg;
        const len = c.barsPerChord * 16 * sd;
        const notes = [this.midi(cd - 5) - 12, this.midi(cd - 5), this.midi(cd - 2), this.midi(cd)];
        k.pad(o, t, notes.map(mtof), len + 1.2, c.pad, c.padCut);
      }
      if (bar % 4 === 0) {
        this.makePhrase();
        if (Math.random() < c.flute) this.scheduleFlute(k, t + 16 * sd * pick([0.5, 1]));
      }
      if (c.gongEvery && bar > 0 && bar % c.gongEvery === 0) k.gong(o, t, mtof(this.cfg.root - 26), 0.22, 4);
      if (c.intro && bar === 0) {
        for (let j = 0; j < 8; j++) k.pluck(o, t + j * 0.045, mtof(this.midi(j + c.register)), c.zither * 0.7, { dur: 1.2 });
      }
    }

    const tt = t + (s % 2 === 1 ? c.swing * sd : 0);

    // zither melody on the eighth-note grid
    if (sib % 2 === 0 && !(c.intro && bar === 0 && sib < 4)) {
      const slot = (bar % 4) * 8 + sib / 2;
      const rel = this.phrase[slot];
      if (rel !== null && rel !== undefined) {
        const f = mtof(this.midi(rel + this.chordDeg + c.register));
        const accent = sib % 8 === 0 ? 1 : 0.8;
        k.pluck(o, tt, f, c.zither * accent * rnd(0.85, 1), { bend: Math.random() < c.bend ? 0.055 : 0 });
        // occasional upper-octave doubling for shimmer
        if (sib === 0 && Math.random() < 0.25) k.pluck(o, tt + 0.012, f * 2, c.zither * 0.3);
      }
    }

    // low zither ostinato for battle modes
    if (c.ostinato === 8 && sib % 2 === 0) {
      const pat = [0, 0, 3, 5, 0, 3, 5, 3];
      const rel = pat[(sib / 2) % 8] as number;
      k.pluck(o, tt, mtof(this.midi(this.chordDeg + rel - 5) - 12), c.zither * 0.45, { dur: 0.5, tone: 1400 });
    } else if (c.ostinato === 16) {
      const pat = [0, 3, 5, 3];
      const rel = pat[sib % 4] as number;
      k.pluck(o, tt, mtof(this.midi(this.chordDeg + rel - 5) - 12), c.zither * (sib % 4 === 0 ? 0.5 : 0.32), { dur: 0.3, tone: 1600 });
    }

    // taiko
    if (c.drums) {
      const pat = c.fill && bar % 4 === 3 ? c.fill : c.drums;
      const kind = pat[sib] as number;
      if (kind) k.taiko(o, tt, kind, c.drumGain * rnd(0.85, 1));
    }

    this.step++;
  }

  private scheduleFlute(k: Kit, t: number): void {
    const c = this.cfg;
    const beat = 60 / c.bpm;
    let at = t;
    const n = pick([2, 3, 3]);
    for (let i = 0; i < n; i++) {
      const beats = pick([2, 3, 4]);
      const rel = pick([5, 6, 7, 8, 10]);
      const f = mtof(this.midi(rel + this.chordDeg + c.register));
      k.flute(this.out, at, f, beats * beat * 0.95, 0.07);
      at += beats * beat;
    }
  }
}

// ---------------------------------------------------------------------------
// Public engine
// ---------------------------------------------------------------------------

interface Bus {
  sfxBus: GainNode;
  sfxWet: GainNode;
  musicBus: GainNode;
  master: GainNode;
}

function buildBus(ctx: BaseAudioContext, kit: Kit): Bus {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  const master = ctx.createGain();
  comp.connect(master).connect(ctx.destination);
  const mix = ctx.createGain();
  mix.gain.value = 0.9;
  mix.connect(comp);
  const reverb = ctx.createConvolver();
  reverb.buffer = kit.makeImpulse(2.4, 3);
  const rvOut = ctx.createGain();
  rvOut.gain.value = 0.5;
  reverb.connect(rvOut).connect(mix);
  const sfxBus = ctx.createGain();
  sfxBus.connect(mix);
  const sfxWet = ctx.createGain();
  sfxWet.connect(reverb);
  const musicBus = ctx.createGain();
  musicBus.connect(mix);
  const musicWet = ctx.createGain();
  musicWet.gain.value = 0.35;
  musicBus.connect(musicWet).connect(reverb);
  return { sfxBus, sfxWet, musicBus, master };
}

const LOOKAHEAD = 0.15;
const TICK_MS = 25;

export class GameAudio {
  private ctx: AudioContext | null = null;
  private kit: Kit | null = null;
  private bus: Bus | null = null;
  private vol = { master: 0.8, music: 0.5, sfx: 0.8 };
  private readonly voices = new Map<SfxName, number[]>();
  private readonly lastAt = new Map<SfxName, number>();
  private mode: MusicMode = 'off';
  private playingMode: MusicMode = 'off';
  private insts: MusicInst[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    // Intentionally empty: no AudioContext before a user gesture.
  }

  get unlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      let ctx: AudioContext;
      try {
        ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      this.ctx = ctx;
      this.kit = new Kit(ctx);
      this.bus = buildBus(ctx, this.kit);
      this.applyVolumes();
      // iOS: a silent buffer started inside the gesture fully unlocks output.
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      s.connect(ctx.destination);
      s.start();
    }
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => undefined);
    this.applyMode();
  }

  play(name: SfxName, opts?: { volume?: number; pan?: number; pitch?: number }): void {
    const ctx = this.ctx;
    const kit = this.kit;
    const bus = this.bus;
    if (!ctx || !kit || !bus || ctx.state !== 'running') return;
    const def = SFX[name];
    if (!def) return;
    const vol = opts?.volume ?? 1;
    if (vol <= 0.001 || this.vol.sfx <= 0 || this.vol.master <= 0) return;
    const now = ctx.currentTime;

    // rate limit identical names
    const last = this.lastAt.get(name);
    if (last !== undefined && now - last < def.gap) return;
    // concurrent voice cap
    let ends = this.voices.get(name);
    if (!ends) {
      ends = [];
      this.voices.set(name, ends);
    }
    for (let i = ends.length - 1; i >= 0; i--) if ((ends[i] as number) <= now) ends.splice(i, 1);
    if (ends.length >= def.max) return;
    this.lastAt.set(name, now);

    const t = now + 0.005;
    const p = (opts?.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * def.jitter);
    const g = ctx.createGain();
    g.gain.value = clamp(vol, 0, 2) * def.gain;
    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(opts?.pan ?? 0, -1, 1);
    g.connect(pan);
    pan.connect(bus.sfxBus);
    let wet: GainNode | null = null;
    if (def.wet > 0) {
      wet = ctx.createGain();
      wet.gain.value = def.wet;
      pan.connect(wet).connect(bus.sfxWet);
    }
    let dur = 0.5;
    try {
      dur = def.fn(kit, g, t, p);
    } catch (e) {
      console.warn('[audio] sfx failed', name, e);
    }
    ends.push(t + dur);
    setTimeout(() => {
      g.disconnect();
      pan.disconnect();
      wet?.disconnect();
    }, (dur + 0.3) * 1000);
  }

  playAt(name: SfxName, x: number, z: number, listenerX: number, listenerZ: number, opts?: { volume?: number }): void {
    const dx = x - listenerX;
    const dz = z - listenerZ;
    const d = Math.hypot(dx, dz);
    const NEAR = 8;
    const FAR = 40;
    if (d >= FAR) return;
    const k = d <= NEAR ? 1 : 1 - (d - NEAR) / (FAR - NEAR);
    const att = k * k; // perceptually smoother falloff
    const pan = clamp(dx / 18, -1, 1) * 0.85;
    this.play(name, { volume: (opts?.volume ?? 1) * att, pan });
  }

  music(mode: MusicMode): void {
    this.mode = mode;
    this.applyMode();
  }

  setVolumes(master: number, music: number, sfx: number): void {
    this.vol = { master: clamp(master, 0, 1), music: clamp(music, 0, 1), sfx: clamp(sfx, 0, 1) };
    this.applyVolumes();
  }

  get volumes(): { master: number; music: number; sfx: number } {
    return { ...this.vol };
  }

  // -- internals ------------------------------------------------------------

  private applyVolumes(): void {
    const ctx = this.ctx;
    const bus = this.bus;
    if (!ctx || !bus) return;
    const t = ctx.currentTime;
    // squared curve so sliders feel even
    bus.master.gain.setTargetAtTime(this.vol.master * this.vol.master, t, 0.03);
    bus.musicBus.gain.setTargetAtTime(this.vol.music * this.vol.music, t, 0.03);
    const s = this.vol.sfx * this.vol.sfx;
    bus.sfxBus.gain.setTargetAtTime(s, t, 0.03);
    bus.sfxWet.gain.setTargetAtTime(s, t, 0.03);
  }

  private applyMode(): void {
    const ctx = this.ctx;
    const bus = this.bus;
    if (!ctx || !bus) return;
    if (this.mode === this.playingMode) return;
    const now = ctx.currentTime;
    const next = this.mode;
    this.playingMode = next;
    const quick = next === 'victory' || next === 'defeat';
    const fadeOut = quick ? 0.6 : 1.6;
    for (const inst of this.insts) {
      if (inst.fadingOut) continue;
      const g = inst.out.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + fadeOut);
      inst.fadingOut = true;
      inst.endAt = now + fadeOut;
    }
    if (next !== 'off') {
      const out = ctx.createGain();
      out.gain.setValueAtTime(0, now);
      out.gain.linearRampToValueAtTime(1, now + (quick ? 0.3 : 1.8));
      out.connect(bus.musicBus);
      this.insts.push(new MusicInst(next, MODES[next], out, now + 0.1));
    }
    if (!this.timer && this.insts.length) this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private tick(): void {
    const ctx = this.ctx;
    const kit = this.kit;
    if (!ctx || !kit) return;
    const now = ctx.currentTime;
    for (let i = this.insts.length - 1; i >= 0; i--) {
      const inst = this.insts[i] as MusicInst;
      if (inst.fadingOut) {
        if (now > inst.endAt + 0.2) {
          inst.out.disconnect();
          this.insts.splice(i, 1);
        }
        continue;
      }
      if (ctx.state !== 'running') continue;
      // After a stall (background tab, suspended context) skip ahead instead of bursting.
      if (inst.next < now - 0.05) inst.next = now + 0.02;
      let guard = 0;
      while (inst.next < now + LOOKAHEAD && guard++ < 16) {
        try {
          inst.schedule(kit, inst.next);
        } catch (e) {
          console.warn('[audio] music step failed', e);
          inst.step++;
        }
        inst.next += inst.stepDur;
      }
    }
    if (!this.insts.length && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

/**
 * Render one sound effect into an OfflineAudioContext (dry, no reverb) —
 * for tests / previews that cannot listen. Resolves with the rendered buffer.
 */
export async function renderSfxOffline(name: SfxName, seconds = 5, sampleRate = 44100): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const kit = new Kit(ctx);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 6;
  comp.connect(ctx.destination);
  const g = ctx.createGain();
  g.gain.value = SFX[name].gain;
  g.connect(comp);
  SFX[name].fn(kit, g, 0.01, 1);
  return ctx.startRendering();
}

/** Render `seconds` of a music mode offline (for tests / previews). */
export async function renderMusicOffline(mode: Exclude<MusicMode, 'off'>, seconds = 8, sampleRate = 44100): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
  const kit = new Kit(ctx);
  const g = ctx.createGain();
  g.gain.value = 0.5;
  g.connect(ctx.destination);
  const inst = new MusicInst(mode, MODES[mode], g, 0.05);
  while (inst.next < seconds) {
    inst.schedule(kit, inst.next);
    inst.next += inst.stepDur;
  }
  return ctx.startRendering();
}
