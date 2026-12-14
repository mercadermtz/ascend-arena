import { SLOT_E, SLOT_Q, SLOT_R, SLOT_ULT } from './data';
import type { Unit, WorldLike } from './types';

type Handler = (w: WorldLike, u: Unit, ax: number, az: number, dx: number, dz: number) => void;

const atk = (u: Unit) => u.stats.atk;

// ------------------------------------------------------------------ Yun Shuang — Frost Sword
const yun: Record<number, Handler> = {
  [SLOT_Q]: (w, u, _ax, _az, dx, dz) => {
    const [tx, tz] = w.clampToMap(u.x + dx * 8, u.z + dz * 8);
    const dmg = 100 + atk(u) * 1.15;
    u.dash = {
      tx, tz, speed: 30, hitIds: new Set(), startX: u.x, startZ: u.z,
      onHit: (ww, t) => { ww.dealDamage(u, t, dmg, 'skill'); ww.addStatus(t, 'slow', 1.6, 0.35); },
    };
    w.addStatus(u, 'iframe', 0.15);
  },
  [SLOT_E]: (w, u) => {
    const dmg = 50 + atk(u) * 0.65;
    w.spawnZone({
      owner: u.id, x: u.x, z: u.z, radius: 4.5, kind: 'swordLotus', delay: 0.05, interval: 0.33, ticks: 3, life: 1.0, followOwner: true,
      onTrigger: (ww, z) => { for (const e of ww.enemiesInRadius(u.team, z.x, z.z, z.radius)) ww.dealDamage(u, e, dmg, 'skill'); },
    });
  },
  [SLOT_R]: (w, u, _ax, _az, dx, dz) => {
    const dmg = 130 + atk(u) * 1.45;
    w.spawnProjectile({
      owner: u.id, x: u.x + dx, z: u.z + dz, dx, dz, speed: 34, range: 15, radius: 0.9, pierce: true, kind: 'frostBlade',
      onHit: (ww, t) => { ww.dealDamage(u, t, dmg, 'skill'); ww.addStatus(t, 'slow', 1.2, 0.25); },
    });
  },
  [SLOT_ULT]: (w, u, ax, az) => {
    const dmg = 72 + atk(u) * 0.75;
    w.spawnZone({
      owner: u.id, x: ax, z: az, radius: 6, kind: 'swordRain', delay: 0.6, interval: 0.32, ticks: 6, life: 2.6,
      onTrigger: (ww, z) => {
        for (const e of ww.enemiesInRadius(u.team, z.x, z.z, z.radius)) { ww.dealDamage(u, e, dmg, 'skill'); ww.addStatus(e, 'slow', 0.6, 0.4); }
        ww.events.push({ t: 'shake', amount: 0.25 });
      },
    });
  },
};

// ------------------------------------------------------------------ Lei Ze — Thunder Talisman
const lei: Record<number, Handler> = {
  [SLOT_Q]: (w, u, _ax, _az, dx, dz) => {
    const dmg = 125 + atk(u) * 1.45;
    w.spawnProjectile({
      owner: u.id, x: u.x + dx, z: u.z + dz, dx, dz, speed: 28, range: 16, radius: 0.8, kind: 'thunderTalisman',
      onHit: (ww, t, p) => {
        ww.dealDamage(u, t, dmg, 'skill');
        for (const e of ww.enemiesInRadius(u.team, p.x, p.z, 2.4)) if (e !== t) ww.dealDamage(u, e, dmg * 0.5, 'skill');
      },
    });
  },
  [SLOT_E]: (w, u, ax, az) => {
    const dmg = 160 + atk(u) * 1.6;
    w.spawnZone({
      owner: u.id, x: ax, z: az, radius: 3.6, kind: 'lightningSeal', delay: 0.85, ticks: 1, life: 1.1,
      onTrigger: (ww, z) => {
        for (const e of ww.enemiesInRadius(u.team, z.x, z.z, z.radius)) { ww.dealDamage(u, e, dmg, 'skill'); ww.addStatus(e, 'stun', 1.0); }
        ww.events.push({ t: 'shake', amount: 0.35 });
      },
    });
  },
  [SLOT_R]: (w, u, _ax, _az, dx, dz) => {
    const [tx, tz] = w.clampToMap(u.x + dx * 7, u.z + dz * 7);
    u.x = tx; u.z = tz; // blink
    u.px = tx; u.pz = tz;
    w.addStatus(u, 'shield', 3, 90 + u.level * 22 + atk(u) * 0.6);
    w.addStatus(u, 'haste', 1.5, 0.3);
  },
  [SLOT_ULT]: (w, u) => {
    const dmg = 110 + atk(u) * 1.15;
    w.spawnZone({
      owner: u.id, x: u.x, z: u.z, radius: 11, kind: 'tribulation', delay: 0.4, interval: 0.34, ticks: 7, life: 2.9, followOwner: true,
      onTrigger: (ww, z) => {
        const foes = ww.enemiesInRadius(u.team, z.x, z.z, z.radius);
        if (!foes.length) return;
        foes.sort((a, b) => (a.kind === 'hero' ? 0 : 1) - (b.kind === 'hero' ? 0 : 1) || a.hp - b.hp);
        const t = foes[Math.floor(ww.rng() * Math.min(2, foes.length))];
        ww.dealDamage(u, t, dmg, 'skill');
        ww.addStatus(t, 'slow', 0.5, 0.5);
        ww.events.push({ t: 'zone', zone: z.id, kind: 'bolt', x: t.x, z: t.z, radius: 1.5, phase: 'trigger' });
        ww.events.push({ t: 'shake', amount: 0.2 });
      },
    });
  },
};

// ------------------------------------------------------------------ Shi Gang — Stone Fist
const shi: Record<number, Handler> = {
  [SLOT_Q]: (w, u, ax, az) => {
    const dmg = 85 + atk(u) * 0.9;
    u.dash = {
      tx: ax, tz: az, speed: 20, hitIds: new Set(), arc: 3.2, startX: u.x, startZ: u.z,
      onEnd: (ww) => {
        for (const e of ww.enemiesInRadius(u.team, u.x, u.z, 3.6)) { ww.dealDamage(u, e, dmg, 'skill'); ww.addStatus(e, 'stun', 0.85); }
        ww.events.push({ t: 'zone', zone: -1, kind: 'quake', x: u.x, z: u.z, radius: 3.6, phase: 'trigger' });
        ww.events.push({ t: 'shake', amount: 0.6 });
      },
    };
  },
  [SLOT_E]: (w, u) => {
    w.addStatus(u, 'shield', 3.5, 160 + u.level * 35 + u.stats.maxHp * 0.06);
    w.addStatus(u, 'dmgReduce', 3.5, 0.4);
    w.spawnZone({ owner: u.id, x: u.x, z: u.z, radius: 1.8, kind: 'goldenBell', delay: 99, ticks: 0, life: 3.5, followOwner: true, onTrigger: () => {} });
  },
  [SLOT_R]: (w, u) => {
    const dmg = 70 + atk(u) * 0.8;
    for (const e of w.enemiesInRadius(u.team, u.x, u.z, 5.5)) {
      w.dealDamage(u, e, dmg, 'skill');
      w.knockback(e, u.x, u.z, 4);
      w.addStatus(e, 'slow', 2, 0.35);
    }
    w.events.push({ t: 'zone', zone: -1, kind: 'roar', x: u.x, z: u.z, radius: 5.5, phase: 'trigger' });
  },
  [SLOT_ULT]: (w, u, ax, az) => {
    const dmg = 260 + atk(u) * 2.0;
    w.spawnZone({
      owner: u.id, x: ax, z: az, radius: 5.2, kind: 'buddhaPalm', delay: 0.75, ticks: 1, life: 1.6,
      onTrigger: (ww, z) => {
        for (const e of ww.enemiesInRadius(u.team, z.x, z.z, z.radius)) { ww.dealDamage(u, e, dmg, 'skill'); ww.addStatus(e, 'stun', 1.4); }
        ww.events.push({ t: 'shake', amount: 1.1 });
      },
    });
  },
};

// ------------------------------------------------------------------ Hua Ying — Blood Lotus Archer
const hua: Record<number, Handler> = {
  [SLOT_Q]: (w, u, _ax, _az, dx, dz) => {
    const dmg = 72 + atk(u) * 0.95;
    const base = Math.atan2(dz, dx);
    for (const off of [-0.26, 0, 0.26]) {
      const a = base + off;
      w.spawnProjectile({
        owner: u.id, x: u.x + Math.cos(a), z: u.z + Math.sin(a), dx: Math.cos(a), dz: Math.sin(a), speed: 36, range: 13, radius: 0.6, kind: 'petalArrow',
        onHit: (ww, t) => ww.dealDamage(u, t, dmg, 'skill'),
      });
    }
  },
  [SLOT_E]: (w, u, ax, az) => {
    const dmg = 70 + atk(u) * 0.6;
    w.spawnZone({
      owner: u.id, x: ax, z: az, radius: 2.0, kind: 'lotusTrap', delay: 0.5, ticks: 1, life: 14, trap: true,
      onTrigger: (ww, z) => {
        for (const e of ww.enemiesInRadius(u.team, z.x, z.z, z.radius + 0.6, false)) { ww.dealDamage(u, e, dmg, 'skill'); ww.addStatus(e, 'root', 1.6); }
      },
    });
  },
  [SLOT_R]: (w, u, _ax, _az, dx, dz) => {
    const [tx, tz] = w.clampToMap(u.x + dx * 6, u.z + dz * 6);
    u.dash = { tx, tz, speed: 24, hitIds: new Set(), startX: u.x, startZ: u.z };
    w.addStatus(u, 'empower', 5, 1.0);
    w.addStatus(u, 'iframe', 0.2);
    u.atkCd = 0;
  },
  [SLOT_ULT]: (w, u, _ax, _az, dx, dz) => {
    const dmg = 300 + atk(u) * 2.2;
    w.spawnProjectile({
      owner: u.id, x: u.x + dx, z: u.z + dz, dx, dz, speed: 40, range: 30, radius: 1.3, pierce: true, kind: 'bloodLotus',
      onHit: (ww, t) => { ww.dealDamage(u, t, t.kind === 'hero' ? dmg : dmg * 0.6, 'skill'); ww.addStatus(t, 'slow', 2, 0.5); ww.events.push({ t: 'shake', amount: 0.3 }); },
    });
  },
};

const ALL: Record<string, Record<number, Handler>> = { yun, lei, shi, hua };

export function castSkill(w: WorldLike, u: Unit, slot: number, ax: number, az: number, dx: number, dz: number) {
  const h = ALL[u.heroId!]?.[slot];
  if (h) h(w, u, ax, az, dx, dz);
}
