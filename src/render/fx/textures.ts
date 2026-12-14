// Procedural effect textures, built from math in plain arrays (no canvas, so node tests can import them).
// noiseTexture(): 128^2 tileable noise, four channels with different characters:
//   R = fbm (3 octaves, period 8)   G = cell edges (Worley F2-F1, period 6)
//   B = fine fbm (period 16)        A = streaks (stretched fbm, 4 x 24)
// spriteAtlas(): 4 x 4 cells of 96 px; SPRITE gives the cell index of each particle shape.
// Both are built once at boot (~60-80 ms together; 256^2 noise + 128 px cells cost ~190 ms).
import * as THREE from 'three';

const N = 128;

function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** tileable value noise: lattice period px * py over the unit square */
function valueNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px, y = v * py;
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const m = (a: number, p: number) => ((a % p) + p) % p;
  const x0 = m(xi, px), x1 = m(xi + 1, px), y0 = m(yi, py), y1 = m(yi + 1, py);
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  const sx = fade(xf), sy = fade(yf);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(u: number, v: number, px: number, py: number, oct: number, seed: number): number {
  let s = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < oct; o++) {
    s += amp * valueNoise(u, v, px << o, py << o, seed + o * 17);
    norm += amp;
    amp *= 0.5;
  }
  return s / norm;
}

/** tileable Worley: returns F2 - F1 in cell units (0 on cell borders) */
function worleyEdge(u: number, v: number, p: number, seed: number): number {
  const x = u * p, y = v * p;
  const xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j;
    const wx = ((cx % p) + p) % p, wy = ((cy % p) + p) % p;
    const fx = cx + hash2(wx, wy, seed), fy = cy + hash2(wx, wy, seed + 101);
    const d = Math.hypot(fx - x, fy - y);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return f2 - f1;
}

let noiseTex: THREE.DataTexture | null = null;
export function noiseTexture(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / N, v = j / N, k = (j * N + i) * 4;
    const r = fbm(u, v, 8, 8, 3, 11);
    const g = Math.min(1, worleyEdge(u, v, 6, 29) * 1.6);
    const b = fbm(u, v, 16, 16, 2, 47);
    const a = fbm(u, v, 4, 24, 2, 83);
    // stretch the fbm range (value-noise fbm clusters around 0.5) so erosion thresholds have room
    const st = (n: number) => Math.max(0, Math.min(1, (n - 0.5) * 1.9 + 0.5));
    data[k] = Math.round(st(r) * 255);
    data[k + 1] = Math.round(g * 255);
    data[k + 2] = Math.round(st(b) * 255);
    data[k + 3] = Math.round(st(a) * 255);
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  // no mipmaps: polar effects sample at atan() coordinates, whose derivative jumps at the seam and would pick
  // the smallest mip there (a visible spoke). The noise is soft enough that minification does not shimmer.
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  noiseTex = t;
  return t;
}

// ------------------------------------------------------------------ sprite atlas
export const SPRITE = {
  glow: 0, spark: 1, petal: 2, shard: 3, smoke: 4, star: 5, rune: 6, ring: 7,
  chunk: 8, streak: 9, flake: 10, ember: 11, zig: 12,
} as const;
export type SpriteName = keyof typeof SPRITE;

const CELL = 96, GRID = 4, PAD = 8;
const sstep = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const segDist = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(wx - vx * t, wy - vy * t);
};

/** rgb shade (0..1) and alpha (0..1) of a shape at local (x, y) in [-1, 1], y up */
type Shape = (x: number, y: number) => [number, number];
const ZIG = [[-0.92, 0.05], [-0.42, 0.42], [-0.02, -0.38], [0.44, 0.34], [0.92, -0.08]];
const CHUNK_POLY = [[-0.62, -0.5], [0.05, -0.78], [0.7, -0.35], [0.62, 0.4], [0.1, 0.72], [-0.55, 0.45], [-0.8, -0.05]];
const SHAPES: Record<number, Shape> = {
  // the old canvas glow profile (stops 0:1, .25:.8, .6:.18, 1:0) so retuned looks stay put
  [SPRITE.glow]: (x, y) => {
    const r = Math.hypot(x, y);
    const a = r < 0.25 ? 1 - 0.2 * (r / 0.25) : r < 0.6 ? 0.8 - 0.62 * ((r - 0.25) / 0.35) : r < 1 ? 0.18 * (1 - (r - 0.6) / 0.4) : 0;
    return [1, a];
  },
  [SPRITE.spark]: (x, y) => { const r = Math.hypot(x, y); return [1, Math.pow(Math.max(0, 1 - r), 2.2)]; },
  [SPRITE.petal]: (x, y) => {
    // pointed tip at +y, rounded base with a small notch at -y; lighter toward the tip
    const t = (y + 1) / 2; // 0 base .. 1 tip
    const half = 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.04)), 0.75) * (1 - 0.35 * t);
    const notch = y < -0.7 ? 0.18 * sstep(0.12, 0, Math.abs(x)) : 0;
    const inside = sstep(half + 0.03, half - 0.03, Math.abs(x)) * sstep(-1, -0.96, y - notch) * sstep(1, 0.95, y);
    const vein = 1 - 0.18 * sstep(0.06, 0, Math.abs(x)) * (1 - t);
    return [(0.62 + 0.38 * t) * vein, inside];
  },
  [SPRITE.shard]: (x, y) => {
    const d = Math.abs(x) / 0.38 + Math.abs(y) / 0.95;
    const a = sstep(1.03, 0.97, d);
    const face = x < 0 ? 1 : 0.62; // two facets
    const edge = 1 + 0.35 * sstep(0.8, 0.98, d);
    return [Math.min(1, face * edge * (0.85 + 0.15 * y)), a];
  },
  [SPRITE.smoke]: (x, y) => {
    const r = Math.hypot(x, y);
    const n = fbm((x + 1) / 2, (y + 1) / 2, 4, 4, 3, 7);
    const a = sstep(1, 0.25, r + (n - 0.5) * 0.55) * 0.92;
    return [0.82 + 0.18 * n, a];
  },
  [SPRITE.star]: (x, y) => {
    const r = Math.hypot(x, y);
    const ax = Math.abs(x), ay = Math.abs(y);
    const rays = Math.exp(-ax * 16) * Math.exp(-ay * 2.6) + Math.exp(-ay * 16) * Math.exp(-ax * 2.6);
    const core = Math.exp(-r * r * 14);
    return [1, Math.min(1, (rays * 0.9 + core) * sstep(1, 0.85, r))];
  },
  [SPRITE.rune]: (x, y) => {
    // talisman card: frame + vertical stroke + two cross bars + a seal dot
    const frame = Math.max(Math.abs(x) / 0.62, Math.abs(y) / 0.92);
    let d = Math.abs(frame - 1) * 0.6;
    d = Math.min(d, segDist(x, y, 0, -0.7, 0, 0.62));
    d = Math.min(d, segDist(x, y, -0.36, 0.3, 0.36, 0.3));
    d = Math.min(d, segDist(x, y, -0.28, -0.1, 0.28, -0.1));
    d = Math.min(d, Math.abs(Math.hypot(x, y + 0.45) - 0.16));
    const a = sstep(0.09, 0.04, d);
    const fill = frame < 1 ? 0.22 : 0;
    return [1, Math.max(a, fill)];
  },
  [SPRITE.ring]: (x, y) => { const r = Math.hypot(x, y); return [1, Math.exp(-Math.pow((r - 0.72) / 0.09, 2))]; },
  [SPRITE.chunk]: (x, y) => {
    // point-in-polygon + distance to edges for a soft edge; facet shading from a top-left light
    let inside = false, dm = 9;
    for (let i = 0, j = CHUNK_POLY.length - 1; i < CHUNK_POLY.length; j = i++) {
      const [xi, yi] = CHUNK_POLY[i], [xj, yj] = CHUNK_POLY[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      dm = Math.min(dm, segDist(x, y, xi, yi, xj, yj));
    }
    const a = inside ? sstep(0, 0.05, dm) : 0;
    const shade = 0.55 + 0.45 * sstep(-0.6, 0.6, -x * 0.6 + y * 0.8) - 0.2 * sstep(0.12, 0, dm);
    return [Math.max(0.3, shade), a];
  },
  [SPRITE.streak]: (x, y) => [1, Math.exp(-y * y * 40) * Math.pow(Math.max(0, 1 - Math.abs(x)), 0.6)],
  [SPRITE.flake]: (x, y) => {
    // six-armed ice crystal with small side barbs
    let d = 9;
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a);
      d = Math.min(d, segDist(x, y, -c * 0.9, -s * 0.9, c * 0.9, s * 0.9));
      for (const sg of [-1, 1]) {
        const bx = c * 0.5 * sg, by = s * 0.5 * sg;
        d = Math.min(d, segDist(x, y, bx, by, bx + Math.cos(a + 0.8) * 0.22 * sg, by + Math.sin(a + 0.8) * 0.22 * sg));
        d = Math.min(d, segDist(x, y, bx, by, bx + Math.cos(a - 0.8) * 0.22 * sg, by + Math.sin(a - 0.8) * 0.22 * sg));
      }
    }
    const r = Math.hypot(x, y);
    return [1, Math.max(sstep(0.08, 0.03, d), Math.exp(-r * r * 20) * 0.8)];
  },
  [SPRITE.ember]: (x, y) => { const r = Math.hypot(x, y); return [1, Math.max(sstep(0.42, 0.3, r), 0.35 * Math.exp(-r * r * 5))]; },
  // crackle: a four-leg zigzag along x (quads stretched along their velocity carry it as a small arc of lightning)
  [SPRITE.zig]: (x, y) => {
    let d = 9;
    for (let i = 0; i < ZIG.length - 1; i++) d = Math.min(d, segDist(x, y, ZIG[i][0], ZIG[i][1], ZIG[i + 1][0], ZIG[i + 1][1]));
    return [1, Math.max(sstep(0.12, 0.06, d), 0.45 * Math.exp(-(d * d) / 0.012))]; // critic r1 #4: .075 stroke vanished in the mips
  },
};

let atlasTex: THREE.DataTexture | null = null;
export function spriteAtlas(): THREE.DataTexture {
  if (atlasTex) return atlasTex;
  const S = CELL * GRID;
  const data = new Uint8Array(S * S * 4);
  // white, fully transparent everywhere first: mip levels average colour across shape edges, and a black
  // surround would darken every sprite's rim once it is drawn small
  for (let k = 0; k < data.length; k += 4) { data[k] = data[k + 1] = data[k + 2] = 255; }
  const inner = CELL - PAD * 2;
  for (let cell = 0; cell < GRID * GRID; cell++) {
    const shape = SHAPES[cell];
    if (!shape) continue;
    const cx = (cell % GRID) * CELL, cy = Math.floor(cell / GRID) * CELL; // row 0 = top of the atlas image
    for (let j = 0; j < CELL; j++) for (let i = 0; i < CELL; i++) {
      const x = ((i - PAD + 0.5) / inner) * 2 - 1, y = 1 - ((j - PAD + 0.5) / inner) * 2;
      if (Math.abs(x) > 1.04 || Math.abs(y) > 1.04) continue;
      const [shade, a] = shape(x, y);
      // DataTexture rows run bottom-up (no flipY): image row (cy + j) from the top -> data row S-1-(cy+j)
      const k = ((S - 1 - (cy + j)) * S + (cx + i)) * 4;
      const sh = Math.round(Math.max(0, Math.min(1, shade)) * 255);
      data[k] = data[k + 1] = data[k + 2] = sh;
      data[k + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  atlasTex = t;
  return t;
}
/** atlas layout for shaders: GRID cells per side, cell 0 at the top-left of the image; PAD_UV = cell padding
 *  as a fraction of the cell (the quad maps to the inner, unpadded square so sprites match the old point size) */
export const ATLAS_GRID = GRID;
export const ATLAS_PAD = PAD / CELL;
