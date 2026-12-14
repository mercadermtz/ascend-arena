// VFX v3 building blocks (epic ascend-arena-94r): timing curves, GPU-integrated particles, procedural
// textures, the noise-erosion material pool and ribbon lightning. Pure data checks, no WebGL context.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { clamp01, easeInQuad, easeOutBack, easeOutCubic, easeOutQuart, envelope, flash } from '../src/render/fx/ease';
import { MAX_P, ParticleSystem, particlePos } from '../src/render/fx/particles';
import { ATLAS_GRID, ATLAS_PAD, SPRITE, noiseTexture, spriteAtlas } from '../src/render/fx/textures';
import { FxPool, Shape, createFxMaterial, setRamp, type FxMaterial } from '../src/render/fx/fxmat';
import { Bolt, BoltPool } from '../src/render/fx/lightning';

describe('ease curves', () => {
  it('clamp their input and hit both endpoints', () => {
    for (const f of [easeOutCubic, easeOutQuart, easeInQuad]) {
      expect(f(-1)).toBe(f(0));
      expect(f(2)).toBe(f(1));
      expect(f(0)).toBeCloseTo(0, 9);
      expect(f(1)).toBeCloseTo(1, 9);
    }
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(1.3)).toBe(1);
  });

  it('easeOutBack overshoots to ~1.1 and settles at 1', () => {
    let peak = 0;
    for (let i = 0; i <= 100; i++) peak = Math.max(peak, easeOutBack(i / 100));
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.15);
    expect(easeOutBack(1)).toBeCloseTo(1, 9);
  });

  it('envelope attacks, holds, then decays to 0', () => {
    expect(envelope(0)).toBe(0);
    expect(envelope(0.03, 0.06, 0.35)).toBeCloseTo(0.5, 5);
    expect(envelope(0.2, 0.06, 0.35)).toBe(1);
    expect(envelope(0.7, 0.06, 0.35)).toBeGreaterThan(0);
    expect(envelope(0.7, 0.06, 0.35)).toBeLessThan(1);
    expect(envelope(1)).toBeCloseTo(0, 9);
  });

  it('flash lasts its duration only', () => {
    expect(flash(0)).toBe(1);
    expect(flash(0.035, 0.07)).toBeCloseTo(0.5, 5);
    expect(flash(0.07, 0.07)).toBe(0);
    expect(flash(1)).toBe(0);
  });
});

describe('particles v2', () => {
  // the per-frame integration the old CPU particle loop used: v -= (k v + g) dt, p += v dt
  const euler = (p: number[], v: number[], g: number, k: number, t: number) => {
    const P = p.slice(), V = v.slice(), dt = 1e-4;
    for (let s = 0; s < Math.round(t / dt); s++) {
      V[0] -= k * V[0] * dt; V[1] -= (k * V[1] + g) * dt; V[2] -= k * V[2] * dt;
      P[0] += V[0] * dt; P[1] += V[1] * dt; P[2] += V[2] * dt;
    }
    return P;
  };

  it('closed-form motion matches step integration (drag + gravity)', () => {
    for (const [g, k] of [[0, 1.5], [9, 2], [-2, 1], [6, 0.3]]) {
      const p0: [number, number, number] = [1, 3, -2], v0: [number, number, number] = [4, 5, -3];
      for (const t of [0.1, 0.4, 0.8]) {
        const a = particlePos(p0, v0, g, k, t), b = euler(p0, v0, g, k, t);
        expect(a[0]).toBeCloseTo(b[0], 2);
        expect(a[2]).toBeCloseTo(b[2], 2);
        if (b[1] > 0.05) expect(a[1]).toBeCloseTo(b[1], 2);
      }
    }
  });

  it('never sinks below the ground', () => {
    expect(particlePos([0, 0.5, 0], [0, -8, 0], 20, 1, 2)[1]).toBe(0.05);
  });

  it('counts live particles against its own clock and recycles slots past the cap', () => {
    const ps = new ParticleSystem(8);
    const c = new THREE.Color(1, 1, 1);
    for (let i = 0; i < 5; i++) ps.emit(0, 1, 0, 0, 0, 0, c, 0.3, 0.5);
    ps.update(0.1);
    expect(ps.alive()).toBe(5);
    ps.update(0.6); // all five are past their 0.5 s life
    expect(ps.alive()).toBe(0);
    for (let i = 0; i < 20; i++) ps.emit(0, 1, 0, 0, 0, 0, c, 0.3, 1);
    ps.update(0.7);
    expect(ps.alive()).toBe(8); // ring buffer: the cap holds, oldest slots were overwritten
    expect((ps.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(8);
  });

  it('uploads only the written slots, and ranges from two passes in a frame both survive', () => {
    const ps = new ParticleSystem(100);
    const c = new THREE.Color(1, 0, 0);
    const attr = ps.mesh.geometry.getAttribute('aP0') as THREE.InstancedBufferAttribute;
    ps.emit(0, 0, 0, 0, 0, 0, c, 1, 1);
    ps.emit(0, 0, 0, 0, 0, 0, c, 1, 1);
    ps.update(0);
    ps.emit(0, 0, 0, 0, 0, 0, c, 1, 1); // a second pass in the same frame (ambient after effects)
    ps.update(0);
    expect(attr.updateRanges).toEqual([{ start: 0, count: 8 }, { start: 8, count: 4 }]);
    ps.update(0.016); // nothing new: no extra range
    expect(attr.updateRanges.length).toBe(2);
  });

  it('applies the owner alpha multiplier at emission', () => {
    const ps = new ParticleSystem(4);
    ps.alphaMul = 0.55;
    ps.emit(0, 0, 0, 0, 0, 0, new THREE.Color(1, 1, 1), 1, 1, 0, 1.5, 0, null, 1, 0.8);
    const col = ps.mesh.geometry.getAttribute('aCol') as THREE.InstancedBufferAttribute;
    expect(col.getW(0)).toBeCloseTo(0.44, 5);
  });

  it('caps the pool at MAX_P', () => {
    expect(MAX_P).toBeGreaterThanOrEqual(2000);
    expect(MAX_P).toBeLessThanOrEqual(10000);
  });
});

describe('procedural FX textures', () => {
  it('noise is a 128 px tile without mipmaps (polar UVs would pick a seam mip)', () => {
    const t = noiseTexture();
    expect(t.image.width).toBe(128);
    expect(t.image.height).toBe(128);
    expect(t.wrapS).toBe(THREE.RepeatWrapping);
    expect(t.generateMipmaps).toBe(false);
    expect(noiseTexture()).toBe(t); // singleton
  });

  it('noise tiles: the wrap seam is no rougher than the inside of the tile', () => {
    const t = noiseTexture(), N = t.image.width, d = t.image.data as Uint8Array;
    for (const ch of [0, 1, 2, 3]) {
      let seam = 0, inner = 0;
      for (let j = 0; j < N; j++) {
        seam += Math.abs(d[(j * N + N - 1) * 4 + ch] - d[(j * N) * 4 + ch]);
        inner += Math.abs(d[(j * N + 63) * 4 + ch] - d[(j * N + 64) * 4 + ch]);
      }
      expect(seam / N).toBeLessThan(Math.max(6, (inner / N) * 3));
    }
  });

  it('atlas cells hold every sprite and keep a transparent border (no bleeding between cells)', () => {
    const t = spriteAtlas(), S = t.image.width, d = t.image.data as Uint8Array, cell = S / ATLAS_GRID;
    expect(S).toBe(t.image.height);
    expect(ATLAS_PAD).toBeGreaterThan(0);
    const ids = Object.values(SPRITE);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toBeLessThan(ATLAS_GRID * ATLAS_GRID);
      const cx = (id % ATLAS_GRID) * cell, cyTop = Math.floor(id / ATLAS_GRID) * cell;
      let sum = 0, border = 0;
      for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) {
        const row = S - 1 - (cyTop + j); // data rows run bottom-up
        const a = d[(row * S + cx + i) * 4 + 3];
        sum += a;
        if (i < 2 || j < 2 || i >= cell - 2 || j >= cell - 2) border += a;
      }
      expect(sum, `sprite ${id} drew nothing`).toBeGreaterThan(255 * 20);
      expect(border, `sprite ${id} touches its cell edge`).toBe(0);
    }
  });
});

describe('noise-erosion FX material', () => {
  it('uses premultiplied mixed blending and one fixed program key', () => {
    const m = createFxMaterial();
    expect(m.blending).toBe(THREE.CustomBlending);
    expect(m.blendSrc).toBe(THREE.OneFactor);
    expect(m.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
    expect(m.depthWrite).toBe(false);
    expect(m.customProgramCacheKey()).toBe('fx-v3');
    expect(createFxMaterial().customProgramCacheKey()).toBe('fx-v3');
  });

  it('builds a dark -> colour -> hot ramp that stays hued', () => {
    const m = createFxMaterial();
    setRamp(m.uniforms, 0x2f8fe0);
    const { uDark, uMid, uHot } = m.uniforms;
    expect(uDark.value.b).toBeLessThan(uMid.value.b);
    expect(uHot.value.b).toBeGreaterThan(uMid.value.b);
    expect(uHot.value.r).toBeLessThan(uHot.value.b); // whitened, not white
    setRamp(m.uniforms, 0xe0202c, { hotColor: 0xff6a3a, hot: 1 });
    expect(uHot.value.getHex()).toBe(new THREE.Color(0xff6a3a).getHex());
  });

  it('pool reuses meshes and resets their state', () => {
    const pool = new FxPool();
    const geo = new THREE.PlaneGeometry(2, 2);
    const a = pool.get(geo);
    a.m.position.set(3, 4, 5); a.m.scale.set(7, 1, 7); a.m.visible = false;
    a.u.uShape.value = Shape.Column; a.u.uErode.value = 0.6; a.u.uOpacity.value = 0.1;
    const parent = new THREE.Group();
    parent.add(a.m);
    pool.release(a.m);
    expect(a.m.parent).toBeNull();
    const b = pool.get(geo);
    expect(b.m).toBe(a.m);
    expect(pool.created).toBe(1);
    expect(b.m.position.toArray()).toEqual([0, 0, 0]);
    expect(b.m.scale.toArray()).toEqual([1, 1, 1]);
    expect(b.m.visible).toBe(true);
    expect(b.u.uShape.value).toBe(Shape.Ring);
    expect(b.u.uErode.value).toBe(0);
    expect(b.u.uOpacity.value).toBe(1);
    expect((b.m.material as FxMaterial).uniforms).toBe(b.u);
  });
});

describe('ribbon lightning', () => {
  const pos = (b: Bolt) => b.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const wid = (b: Bolt) => b.mesh.geometry.getAttribute('aW') as THREE.BufferAttribute;

  it('strikes from the sky to the exact ground point', () => {
    const b = new Bolt();
    b.start({ x: 4, z: -2, top: 14, forks: 2 }, 0xc9b6ff, 0x5a3cff);
    const p = pos(b);
    // trunk: first vertex pair at the top, last trunk pair (index 13) on the strike point
    expect(p.getY(0)).toBeCloseTo(14, 5);
    expect(p.getX(13 * 2)).toBeCloseTo(4, 5);
    expect(p.getY(13 * 2)).toBeCloseTo(0, 5);
    expect(p.getZ(13 * 2)).toBeCloseTo(-2, 5);
    for (let i = 0; i < p.count; i++) {
      expect(p.getY(i)).toBeGreaterThanOrEqual(0);
      expect(p.getY(i)).toBeLessThanOrEqual(14.0001);
    }
    expect(b.mat.customProgramCacheKey()).toBe('bolt-v1');
  });

  it('switched-off forks collapse to zero width (no index change)', () => {
    const b = new Bolt();
    const indexCount = b.mesh.geometry.index!.count;
    b.start({ x: 0, z: 0, top: 10, forks: 0 }, 0xffffff, 0x7e57c2);
    const w = wid(b);
    for (let v = 14 * 2; v < w.count; v++) expect(w.getX(v)).toBe(0);
    for (let v = 0; v < 14 * 2; v++) expect(w.getX(v)).toBeGreaterThan(0);
    b.shape.forks = 3;
    b.reroll();
    let forkWidth = 0;
    for (let v = 14 * 2; v < w.count; v++) forkWidth += w.getX(v);
    expect(forkWidth).toBeGreaterThan(0);
    expect(b.mesh.geometry.index!.count).toBe(indexCount);
  });

  it('re-rolls its channel every 2-3 frames', () => {
    const b = new Bolt();
    b.start({ x: 0, z: 0, top: 14 }, 0xffffff, 0x7e57c2);
    let rolls = 0;
    for (let f = 0; f < 60; f++) if (b.tick()) rolls++;
    expect(rolls).toBeGreaterThanOrEqual(20);
    expect(rolls).toBeLessThanOrEqual(30);
  });

  it('pool hands back released bolts', () => {
    const pool = new BoltPool();
    const a = pool.get();
    new THREE.Group().add(a.mesh);
    pool.release(a);
    expect(a.mesh.parent).toBeNull();
    expect(pool.get()).toBe(a);
  });
});
