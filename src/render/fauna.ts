import * as THREE from 'three';

// pdm.130: ambient fauna. The map had nothing alive but particles (0 creatures in 8 frames).
// A small flock of cranes crosses the view every 20-35 s high above the field, with soft ground
// shadows cast along the sun, and a few dragonflies dart low over the river near the camera.
// Three instanced draws in all; nothing here touches the sim.

const CRANES = 4, FLIES = 6;
const SUN = new THREE.Vector2(38, 16).divideScalar(40); // ground offset per metre of height (scene SUN_DIR 38,-40,16)

function craneGeometry(): THREE.BufferGeometry {
  // flat in XZ, beak toward +x: thin body diamond + two swept wings with dark tips, red crown dot
  const P: number[] = [], C: number[] = [];
  const white = [0.93, 0.92, 0.88], tip = [0.06, 0.06, 0.07], crown = [0.75, 0.12, 0.1], neck = [0.2, 0.2, 0.22];
  const tri = (a: number[], b: number[], c: number[], col: number[], cb = col, cc = col) => {
    P.push(...a, ...b, ...c); C.push(...col, ...cb, ...cc);
  };
  // body
  tri([0.55, 0, 0], [0, 0, 0.09], [-0.5, 0, 0], white); tri([0.55, 0, 0], [-0.5, 0, 0], [0, 0, -0.09], white);
  // white neck, red crown patch, dark bill (critic r1: one dark stick read as a dart)
  tri([0.9, 0, 0], [0.5, 0, 0.04], [0.5, 0, -0.04], white); tri([1.0, 0, 0], [0.86, 0, 0.07], [0.86, 0, -0.07], crown); tri([1.16, 0, 0], [0.99, 0, 0.02], [0.99, 0, -0.02], neck);
  // tail legs trailing
  tri([-0.5, 0, 0.02], [-0.95, 0, 0], [-0.5, 0, -0.02], neck);
  // wings: root on the body, swept back, dark primaries at the tip
  for (const s of [1, -1]) {
    // broad straight wing (sweep < 10 deg), outer 35% black primaries
    tri([0.2, 0, 0], [-0.2, 0, 0], [-0.2, 0, 0.55 * s], white); tri([0.2, 0, 0], [-0.2, 0, 0.55 * s], [0.08, 0, 0.55 * s], white); /* r3: taper + ~15 deg sweep, a plank read as a cross */
    tri([0.08, 0, 0.55 * s], [-0.2, 0, 0.55 * s], [-0.26, 0, 0.82 * s], tip); tri([0.08, 0, 0.55 * s], [-0.26, 0, 0.82 * s], [-0.16, 0, 0.95 * s], tip); /* r2: tapered fingers, square tips read as flags */
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals();
  return g;
}

function flyGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const P = [
    0.12, 0, 0, -0.12, 0, 0.012, -0.12, 0, -0.012, // body
    0.04, 0, 0, 0.0, 0, 0.13, -0.02, 0, 0.0, 0.04, 0, 0, -0.02, 0, 0, 0.0, 0, -0.13, // fore wings
    -0.02, 0, 0, -0.06, 0, 0.11, -0.06, 0, 0, -0.02, 0, 0, -0.06, 0, 0, -0.06, 0, -0.11, // hind wings
  ];
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.computeVertexNormals();
  return g;
}

export class Fauna {
  private cranes: THREE.InstancedMesh;
  private shadows: THREE.InstancedMesh;
  private flies: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private up = new THREE.Vector3(0, 1, 0);
  private flock = { t: -6, dur: 0, x: 0, z: 0, dx: 1, dz: 0, h: 13 };
  private last = performance.now();
  private clock = 0;
  private flyPhase = Array.from({ length: FLIES }, () => Math.random() * 100);

  constructor(root: THREE.Object3D) {
    const g = craneGeometry();
    this.cranes = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0xa8a49c /* r0: white + emissive bloomed to paper-white */, vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }), CRANES);
    this.shadows = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0x102018, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }), CRANES);
    this.flies = new THREE.InstancedMesh(flyGeometry(), new THREE.MeshBasicMaterial({ color: 0x3fc9c0, transparent: true, opacity: 0.9, side: THREE.DoubleSide }), FLIES);
    for (const im of [this.cranes, this.shadows, this.flies]) { im.frustumCulled = false; im.count = 0; root.add(im); }
    this.shadows.renderOrder = 1;
  }

  update(camX: number, camZ: number) {
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now; this.clock += dt;
    this.updateFlock(dt, camX, camZ);
    this.updateFlies(camX, camZ);
  }

  private updateFlock(dt: number, camX: number, camZ: number) {
    const f = this.flock;
    f.t += dt;
    if (f.t > f.dur + 4 + Math.random() * 12) {
      // new crossing: enter 34 m from the camera focus on a random heading, pass near it, leave the far side
      const a = Math.random() * Math.PI * 2, miss = (Math.random() - 0.5) * 14;
      f.dx = Math.cos(a); f.dz = Math.sin(a); f.h = 9.5 + Math.random() * 1.5; /* r1: 8 m overlapped heroes */ // camera sits ~23 m up: 12 m birds were half-way to the lens, off-frame most of the pass
      f.x = camX - f.dx * 34 - f.dz * miss; f.z = camZ - f.dz * 34 + f.dx * miss;
      f.dur = 68 / 4.5; f.t = 0;
    }
    if (f.t > f.dur) { this.cranes.count = this.shadows.count = 0; return; }
    const yaw = Math.atan2(-f.dz, f.dx);
    for (let i = 0; i < CRANES; i++) {
      // loose V: each bird behind and to one side of the lead, each on its own wing beat
      const side = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2), back = Math.abs(side) * 1.6;
      const along = f.t * 4.5 - back, lat = side * 1.4;
      const x = f.x + f.dx * along - f.dz * lat, z = f.z + f.dz * along + f.dx * lat;
      const y = f.h + Math.sin(this.clock * 0.7 + i) * 0.4;
      const beat = Math.sin(this.clock * 5.2 + i * 1.7);
      this.q.setFromAxisAngle(this.up, yaw);
      this.s.set(0.95, 1, 1.7 * (0.75 + 0.25 * Math.abs(beat))); // r3: length/span was 1.57 (a dart); now ~0.7 like a crane
      this.m.compose(this.p.set(x, y, z), this.q, this.s);
      this.cranes.setMatrixAt(i, this.m);
      this.m.compose(this.p.set(x + SUN.x * y * 0.2, 0.22, z + SUN.y * y * 0.2) /* r3: true sun offset put shadows 300 px from the flock, unlinked */, this.q, this.s);
      this.shadows.setMatrixAt(i, this.m);
    }
    this.cranes.count = this.shadows.count = CRANES;
    this.cranes.instanceMatrix.needsUpdate = this.shadows.instanceMatrix.needsUpdate = true;
  }

  private updateFlies(camX: number, camZ: number) {
    // river runs along x = z (off = (x - z)/sqrt2 ~ 2.2 sin(along * .09)); anchor flies on it near the focus
    const along0 = (camX + camZ) / Math.SQRT2;
    let n = 0;
    for (let i = 0; i < FLIES; i++) {
      const ph = this.flyPhase[i], t = this.clock + ph;
      const along = along0 + (i - FLIES / 2) * 4.5 + Math.sin(t * 0.37) * 2.5;
      const off = Math.sin(along * 0.09) * 2.2 + Math.sin(t * 0.53 + i) * 1.6;
      const x = (along + off) / Math.SQRT2, z = (along - off) / Math.SQRT2;
      if (Math.hypot(x, z) < 9) continue; // keep off the centre bridge
      // darting: hover, then a quick hop (step-shaped heading)
      const yaw = Math.floor(t * 0.8 + ph) * 2.399 + Math.sin(t * 3) * 0.2;
      this.q.setFromAxisAngle(this.up, yaw);
      this.s.set(1.6, 1, 1.6 * (0.6 + 0.4 * Math.abs(Math.sin(t * 40))));
      this.m.compose(this.p.set(x, 0.55 + Math.sin(t * 2.1) * 0.12, z), this.q, this.s);
      this.flies.setMatrixAt(n++, this.m);
    }
    this.flies.count = n;
    this.flies.instanceMatrix.needsUpdate = true;
  }
}
