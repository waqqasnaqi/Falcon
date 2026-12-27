import * as THREE from 'three';
import { rgb } from './palette.js';
import { Builder } from './builder.js';
import { animalPaint, clamp, strokeMat, rngOf } from './kit.js';
import { StrokeSet } from './strokes.js';

// =====================================================================================================
// Animals that live on the island. Dogs, bunnies and cats wander all over it, never through a bed, a tree or a
// pond: dogs keep to the paths and trot, bunnies hop about the grass and stop to nibble, cats stroll and sit.
// Ducks paddle round the ponds with their ducklings. They are built like the people, from turned shapes with an
// outline, out of a few parts that move: legs that trot, a tail that wags, a head that looks about.
// =====================================================================================================

// ------------------------------------------------------------------------------------------ where they can walk
// The island in half-metre squares: 0 nobody can stand there, 1 lawn, 2 path. Routes are found with A* and then
// pulled straight wherever there's a clear line, so animals cut across the grass the way animals do.
const NAV_DX = [1, -1, 0, 0, 1, 1, -1, -1], NAV_DZ = [0, 0, 1, -1, 1, -1, 1, -1];
class NavGrid {
  constructor(half, cell = 0.5) {
    this.half = half; this.cell = cell;
    const n = this.n = Math.ceil(half * 2 / cell), N = n * n;
    this.kind = new Uint8Array(N);
    this.g = new Float32Array(N); this.f = new Float32Array(N); this.from = new Int32Array(N);
    this.seen = new Uint32Array(N); this.closed = new Uint32Array(N); this.stamp = 0;
    this.heap = new Int32Array(Math.max(N, 90000));
  }
  i(x) { return Math.floor((x + this.half) / this.cell); }
  c(i) { return -this.half + (i + 0.5) * this.cell; }
  at(x, z) { const i = this.i(x), j = this.i(z), n = this.n; return i < 0 || j < 0 || i >= n || j >= n ? 0 : this.kind[j * n + i]; }
  each(fn) { const n = this.n; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.kind[j * n + i] = fn(this.c(i), this.c(j), this.kind[j * n + i]); }
  area(x0, z0, x1, z1, fn) {
    const n = this.n, i0 = Math.max(0, this.i(x0)), i1 = Math.min(n - 1, this.i(x1)), j0 = Math.max(0, this.i(z0)), j1 = Math.min(n - 1, this.i(z1));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * n + i; this.kind[k] = fn(this.c(i), this.c(j), this.kind[k]); }
  }
  disc(x, z, r) { this.area(x - r, z - r, x + r, z + r, (u, v, k) => ((u - x) ** 2 + (v - z) ** 2 <= r * r ? 0 : k)); }
  oval(x, z, a, b) { this.area(x - a, z - b, x + a, z + b, (u, v, k) => (((u - x) / a) ** 2 + ((v - z) / b) ** 2 <= 1 ? 0 : k)); }
  box(x0, z0, x1, z1) { this.area(x0, z0, x1, z1, () => 0); }
  sight(ax, az, bx, bz) {
    const k = Math.ceil(Math.hypot(bx - ax, bz - az) / (this.cell * 0.45));
    for (let s = 1; s < k; s++) if (!this.at(ax + (bx - ax) * s / k, az + (bz - az) * s / k)) return false;
    return true;
  }
  // the nearest place one can stand
  near(x, z) {
    if (this.at(x, z)) return [x, z];
    for (let r = this.cell; r < 8; r += this.cell) for (let a = 0; a < 16; a++) {
      const u = x + Math.cos(a / 16 * Math.PI * 2) * r, v = z + Math.sin(a / 16 * Math.PI * 2) * r;
      if (this.at(u, v)) return [this.c(this.i(u)), this.c(this.i(v))];
    }
    return null;
  }
  // somewhere to go, between rMin and rMax away; `want` (1 lawn, 2 path) is chosen when it can be
  pick(x, z, rMin, rMax, rnd, want = 0) {
    let any = null;
    for (let k = 0; k < 40; k++) {
      const a = rnd() * Math.PI * 2, r = rMin + rnd() * (rMax - rMin);
      const u = x + Math.cos(a) * r, v = z + Math.sin(a) * r, kind = this.at(u, v);
      if (!kind) continue;
      if (!want || kind === want) return [u, v];
      any = any || [u, v];
    }
    return any;
  }
  // A*, eight ways, never cutting a corner; cost: what a step costs on [nothing, lawn, path]
  route(ax, az, bx, bz, cost) {
    const n = this.n, K = this.kind;
    const s = this.i(az) * n + this.i(ax), t = this.i(bz) * n + this.i(bx);
    if (s < 0 || t < 0 || s >= n * n || t >= n * n || !K[s] || !K[t]) return null;
    const stamp = ++this.stamp, { g, f, from, seen, closed, heap } = this;
    const tx = t % n, tz = (t / n) | 0, low = Math.min(cost[1], cost[2]);
    const h = i => { const dx = Math.abs(i % n - tx), dz = Math.abs(((i / n) | 0) - tz); return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) * low; };
    let hn = 0;
    const push = i => { let k = hn++; while (k > 0) { const p = (k - 1) >> 1; if (f[heap[p]] <= f[i]) break; heap[k] = heap[p]; k = p; } heap[k] = i; };
    const pop = () => {
      const top = heap[0], last = heap[--hn];
      let k = 0;
      for (;;) { let c = 2 * k + 1; if (c >= hn) break; if (c + 1 < hn && f[heap[c + 1]] < f[heap[c]]) c++; if (f[heap[c]] >= f[last]) break; heap[k] = heap[c]; k = c; }
      if (hn) heap[k] = last;
      return top;
    };
    g[s] = 0; f[s] = h(s); from[s] = -1; seen[s] = stamp; push(s);
    let steps = 0;
    while (hn) {
      const cur = pop();
      if (closed[cur] === stamp) continue;
      closed[cur] = stamp;
      if (cur === t || ++steps > 12000) break;
      const cx = cur % n, cz = (cur / n) | 0;
      for (let d = 0; d < 8; d++) {
        const nx = cx + NAV_DX[d], nz = cz + NAV_DZ[d];
        if (nx < 0 || nz < 0 || nx >= n || nz >= n) continue;
        const ni = nz * n + nx, kk = K[ni];
        if (!kk || closed[ni] === stamp) continue;
        if (d >= 4 && (!K[cz * n + nx] || !K[nz * n + cx])) continue;
        const ng = g[cur] + (d >= 4 ? 1.414 : 1) * cost[kk];
        if (seen[ni] === stamp && ng >= g[ni]) continue;
        seen[ni] = stamp; g[ni] = ng; from[ni] = cur; f[ni] = ng + h(ni);
        if (hn < heap.length) push(ni);
      }
    }
    if (closed[t] !== stamp) return null;
    const cells = [];
    for (let i = t; i !== -1; i = from[i]) cells.push(i);
    cells.reverse();
    const pts = cells.map(i => [this.c(i % n), this.c((i / n) | 0)]);
    pts[0] = [ax, az]; pts[pts.length - 1] = [bx, bz];
    const out = [pts[0]];
    let a = 0;
    for (let k = 2; k < pts.length; k++) if (!this.sight(pts[a][0], pts[a][1], pts[k][0], pts[k][1])) { a = k - 1; out.push(pts[a]); }
    if (pts.length > 1) out.push(pts[pts.length - 1]);
    return out;
  }
}

// ------------------------------------------------------------------------------------------ the animals
// Each is a few meshes on one ground-level group facing +x: rotation.y = atan2(-dz, dx) faces it along (dx, dz).
// Builder (the people's) takes [x, y, z, ...] vertices; `turn` makes a vertex function that tips a part about a point.
const turn = (px, py, pz, az, ax = 0) => v => {
  let x = v[0] - px, y = v[1] - py, z = v[2] - pz;
  if (ax) { const c = Math.cos(ax), s = Math.sin(ax); [y, z] = [y * c - z * s, y * s + z * c]; }
  if (az) { const c = Math.cos(az), s = Math.sin(az); [x, y] = [x * c - y * s, x * s + y * c]; }
  return [x + px, y + py, z + pz, v[3], v[4], v[5]];
};
const DOGS = [
  { fur: '#d9a35b', ear: '#a8713a', muzzle: '#f1dcb6', collar: '#cf3f2f', name: 'Biscuit' },
  { fur: '#3d3631', ear: '#2b2622', muzzle: '#efe6d6', collar: '#4b80e6', name: 'Pepper' },
  { fur: '#efe6d6', ear: '#8b5a3c', muzzle: '#f7f1e6', collar: '#2e9e6b', name: 'Noodle' },
  { fur: '#8b5a3c', ear: '#5e3820', muzzle: '#d9b48a', collar: '#e0aa3c', name: 'Mochi' },
];
const BUNNIES = [{ fur: '#c9a27e', belly: '#efe2cc' }, { fur: '#f3eee4', belly: '#ffffff' }, { fur: '#8c7a6b', belly: '#d8cbbb' }, { fur: '#6b5444', belly: '#cdb8a0' }, { fur: '#d8c7ad', belly: '#f6efe2' }];
const CATS = [{ fur: '#e08a3c', muzzle: '#f6d9b0', name: 'Marmalade' }, { fur: '#2f2b28', muzzle: '#47423d', name: 'Inky' }, { fur: '#9a9690', muzzle: '#e6e2dc', name: 'Smoke' }];

function dogGeometries(look) {
  const fur = rgb(look.fur), ear = rgb(look.ear), muzzle = rgb(look.muzzle), collar = rgb(look.collar), dark = rgb('graphite'), white = [1, 1, 1], pink = rgb('#e46f86');
  const b = new Builder(1);                        // the body, about the back hips (x -0.2, y 0.38)
  b.xf = v => [v[0] + 0.2, v[1] - 0.38, v[2], v[3], v[4], v[5]];
  b.ball(-0.02, 0.45, 0, 0.3, 0.165, 0.15, 0, fur, { nLon: 14, nLat: 8 });
  b.ball(0.19, 0.48, 0, 0.17, 0.175, 0.145, 0, fur, { nLon: 12, nLat: 8 });
  b.ball(0.27, 0.43, 0, 0.09, 0.1, 0.1, 0, muzzle, { nLon: 10, nLat: 6 });
  b.tube([{ y: 0.53, cx: 0.3, rx: 0.1, rz: 0.115, b0: 0 }, { y: 0.585, cx: 0.31, rx: 0.1, rz: 0.115, b0: 0 }], 12, collar);
  b.ball(0.405, 0.53, 0, 0.025, 0.03, 0.012, 0, rgb('#e0aa3c'), { nLon: 8, nLat: 4 });
  const body = b.geometry();
  const h = new Builder(1);                        // the head, about the top of the neck
  h.ball(0.05, 0.08, 0, 0.13, 0.125, 0.12, 0, fur, { nLon: 12, nLat: 8 });
  h.ball(0.17, 0.025, 0, 0.105, 0.075, 0.08, 0, muzzle, { nLon: 10, nLat: 6 });
  for (const s of [1, -1]) { h.xf = turn(0.02, 0.15, 0.1 * s, 0, 0.3 * s); h.ball(0.0, 0.06, 0.12 * s, 0.06, 0.12, 0.03, 0, ear, { nLon: 10, nLat: 6 }); }
  h.xf = null;
  h.outline = 0;
  h.ball(0.272, 0.05, 0, 0.034, 0.028, 0.036, 0, dark, { nLon: 8, nLat: 5 });
  h.ball(0.2, -0.03, 0.025, 0.04, 0.012, 0.03, 0, pink, { nLon: 8, nLat: 4 });
  for (const s of [1, -1]) { h.ball(0.15, 0.12, 0.062 * s, 0.018, 0.024, 0.016, 0, dark, { nLon: 8, nLat: 5 }); h.ball(0.163, 0.13, 0.058 * s, 0.006, 0.007, 0.005, 0, white, { nLon: 6, nLat: 4 }); }
  const head = h.geometry();
  const l = new Builder(1);
  l.tube([{ y: -0.36, rx: 0.046, rz: 0.046, b0: 0 }, { y: -0.18, rx: 0.05, rz: 0.05, b0: 0 }, { y: 0, rx: 0.066, rz: 0.06, b0: 0 }], 9, fur);
  l.ball(0.03, -0.345, 0, 0.066, 0.036, 0.052, 0, look.fur === '#efe6d6' ? fur : muzzle, { nLon: 9, nLat: 5, floor: -0.38 });
  const leg = l.geometry();
  const t = new Builder(1);
  t.tube([{ y: 0, cx: 0, rx: 0.042, rz: 0.042, b0: 0 }, { y: 0.12, cx: -0.05, rx: 0.036, rz: 0.036, b0: 0 }, { y: 0.24, cx: -0.075, rx: 0.02, rz: 0.02, b0: 0 }], 8, y => (y > 0.17 ? muzzle : fur));
  const tail = t.geometry();
  return { body, head, leg, tail };
}
function catGeometries(look) {
  const fur = rgb(look.fur), muzzle = rgb(look.muzzle), dark = rgb('graphite'), pink = rgb('#e98aa0'), eye = rgb('#9bbd4a');
  const b = new Builder(1);                        // about the back hips (x -0.18, y 0.3)
  b.xf = v => [v[0] + 0.18, v[1] - 0.3, v[2], v[3], v[4], v[5]];
  b.ball(-0.01, 0.34, 0, 0.27, 0.125, 0.115, 0, fur, { nLon: 14, nLat: 8 });
  b.ball(0.17, 0.36, 0, 0.12, 0.125, 0.105, 0, fur, { nLon: 12, nLat: 8 });
  const body = b.geometry();
  const h = new Builder(1);
  h.ball(0.05, 0.07, 0, 0.11, 0.1, 0.11, 0, fur, { nLon: 12, nLat: 8 });
  h.ball(0.13, 0.035, 0, 0.05, 0.04, 0.055, 0, muzzle, { nLon: 9, nLat: 5 });
  for (const s of [1, -1]) h.tube([{ y: 0.13, cx: 0.03, cz: 0.065 * s, rx: 0.042, rz: 0.03, b0: 0 }, { y: 0.225, cx: 0.035, cz: 0.075 * s, rx: 0.004, rz: 0.004, b0: 0 }], 6, fur, { capTop: false });
  h.outline = 0;
  h.ball(0.172, 0.05, 0, 0.016, 0.012, 0.018, 0, pink, { nLon: 6, nLat: 4 });
  for (const s of [1, -1]) { h.ball(0.135, 0.095, 0.05 * s, 0.014, 0.02, 0.016, 0, eye, { nLon: 8, nLat: 5 }); h.ball(0.146, 0.095, 0.05 * s, 0.006, 0.016, 0.008, 0, dark, { nLon: 6, nLat: 4 }); }
  const head = h.geometry();
  const l = new Builder(1);
  l.tube([{ y: -0.29, rx: 0.034, rz: 0.034, b0: 0 }, { y: 0, rx: 0.046, rz: 0.044, b0: 0 }], 8, fur);
  l.ball(0.015, -0.28, 0, 0.042, 0.026, 0.036, 0, look.fur === '#2f2b28' ? fur : muzzle, { nLon: 8, nLat: 5, floor: -0.3 });
  const leg = l.geometry();
  const t = new Builder(1);
  t.tube([{ y: 0, cx: 0, rx: 0.034, rz: 0.034, b0: 0 }, { y: 0.16, cx: -0.08, rx: 0.032, rz: 0.032, b0: 0 }, { y: 0.32, cx: -0.08, rx: 0.03, rz: 0.03, b0: 0 }, { y: 0.44, cx: -0.01, rx: 0.026, rz: 0.026, b0: 0 }], 8, fur);
  const tail = t.geometry();
  return { body, head, leg, tail };
}
function bunnyGeometries(look) {
  const fur = rgb(look.fur), belly = rgb(look.belly), dark = rgb('graphite'), pink = rgb('#eaa0ae'), white = [1, 1, 1];
  const b = new Builder(1);
  b.ball(-0.03, 0.17, 0, 0.19, 0.16, 0.145, 0, fur, { nLon: 12, nLat: 8 });
  b.ball(0.06, 0.15, 0, 0.11, 0.11, 0.1, 0, belly, { nLon: 10, nLat: 6 });
  b.ball(-0.215, 0.2, 0, 0.065, 0.065, 0.065, 0, white, { nLon: 8, nLat: 6 });
  for (const s of [1, -1]) {
    b.ball(-0.06, 0.045, 0.1 * s, 0.115, 0.045, 0.05, 0, fur, { nLon: 9, nLat: 5, floor: 0 });
    b.ball(0.13, 0.035, 0.055 * s, 0.045, 0.035, 0.035, 0, belly, { nLon: 8, nLat: 5, floor: 0 });
  }
  const body = b.geometry();
  const h = new Builder(1);                        // about the neck (0.12, 0.26)
  h.ball(0.06, 0.06, 0, 0.1, 0.09, 0.09, 0, fur, { nLon: 12, nLat: 8 });
  h.ball(0.13, 0.03, 0, 0.05, 0.045, 0.06, 0, belly, { nLon: 9, nLat: 5 });
  for (const s of [1, -1]) {
    h.xf = turn(0.03, 0.12, 0.035 * s, 0.28, 0.18 * s);
    h.ball(0.03, 0.25, 0.035 * s, 0.036, 0.13, 0.022, 0, fur, { nLon: 9, nLat: 6 });
    h.outline = 0;
    h.ball(0.05, 0.25, 0.035 * s, 0.018, 0.1, 0.012, 0, pink, { nLon: 7, nLat: 5 });
    h.outline = 1;
  }
  h.xf = null; h.outline = 0;
  h.ball(0.172, 0.045, 0, 0.017, 0.014, 0.02, 0, pink, { nLon: 6, nLat: 4 });
  for (const s of [1, -1]) { h.ball(0.115, 0.085, 0.066 * s, 0.022, 0.024, 0.016, 0, dark, { nLon: 8, nLat: 5 }); h.ball(0.128, 0.094, 0.064 * s, 0.006, 0.007, 0.005, 0, white, { nLon: 6, nLat: 4 }); }
  const head = h.geometry();
  return { body, head };
}
function duckGeometries(look) {
  const body = rgb(look.body), head = rgb(look.head), wing = rgb(look.wing), beak = rgb('#f2a43a'), dark = rgb('graphite');
  const b = new Builder(1);
  b.ball(0, 0.1, 0, 0.17, 0.09, 0.11, 0, body, { nLon: 12, nLat: 7 });
  b.ball(-0.15, 0.15, 0, 0.06, 0.04, 0.05, 0, body, { nLon: 8, nLat: 5 });
  for (const s of [1, -1]) b.ball(-0.02, 0.13, 0.075 * s, 0.11, 0.05, 0.04, 0, wing, { nLon: 9, nLat: 5 });
  b.tube([{ y: 0.12, cx: 0.11, rx: 0.045, rz: 0.045, b0: 0 }, { y: 0.22, cx: 0.13, rx: 0.04, rz: 0.04, b0: 0 }], 8, head, { capTop: false, capBottom: false });
  b.ball(0.135, 0.255, 0, 0.068, 0.066, 0.062, 0, head, { nLon: 10, nLat: 7 });
  b.ball(0.205, 0.245, 0, 0.055, 0.017, 0.034, 0, beak, { nLon: 8, nLat: 4 });
  b.outline = 0;
  for (const s of [1, -1]) b.ball(0.165, 0.275, 0.045 * s, 0.012, 0.014, 0.01, 0, dark, { nLon: 6, nLat: 4 });
  return { body: b.geometry() };
}

class Critter {
  constructor(kind, look, rnd) {
    this.kind = kind; this.look = look; this.rnd = rnd;
    this.g = new THREE.Group();
    this.x = 0; this.z = 0; this.ang = rnd() * Math.PI * 2;
    this.route = []; this.go = false; this.wait = rnd() * 3; this.mode = 'stand';
    this.phase = rnd() * 10; this.seed = rnd() * 100; this.sit = 0; this.hop = 0;
    const mat = animalPaint();
    const mesh = geo => new THREE.Mesh(geo, mat);
    this.geos = [];
    const own = o => { for (const k in o) this.geos.push(o[k]); return o; };
    if (kind === 'dog' || kind === 'cat') {
      const dog = kind === 'dog';
      const G = own(dog ? dogGeometries(look) : catGeometries(look));
      const HX = dog ? -0.2 : -0.18, HY = dog ? 0.38 : 0.3;
      this.HY = HY;
      this.torso = new THREE.Group(); this.torso.position.set(HX, HY, 0); this.g.add(this.torso);
      this.torso.add(mesh(G.body));
      this.head = mesh(G.head); this.head.position.set((dog ? 0.33 : 0.27) - HX, (dog ? 0.58 : 0.44) - HY, 0); this.torso.add(this.head);
      this.legs = [];
      const fx = (dog ? 0.22 : 0.17) - HX, bx = (dog ? -0.18 : -0.16) - HX, lz = dog ? 0.09 : 0.065;
      for (const [x, z] of [[fx, lz], [fx, -lz], [bx, lz], [bx, -lz]]) { const m = mesh(G.leg); m.position.set(x, 0, z); this.torso.add(m); this.legs.push(m); }
      this.tail = mesh(G.tail); this.tail.position.set((dog ? -0.3 : -0.27) - HX, (dog ? 0.5 : 0.37) - HY, 0); this.torso.add(this.tail);
      this.size = dog ? 1.3 : 1.35;
      this.speed = dog ? 1.7 : 0.85;
    } else if (kind === 'bunny') {
      const G = own(bunnyGeometries(look));
      this.torso = new THREE.Group(); this.g.add(this.torso);
      this.torso.add(mesh(G.body));
      this.head = mesh(G.head); this.head.position.set(0.12, 0.26, 0); this.torso.add(this.head);
      this.size = 1.45; this.speed = 1.6;
    } else {
      const G = own(duckGeometries(look));
      this.torso = new THREE.Group(); this.g.add(this.torso);
      this.torso.add(mesh(G.body));
      this.size = look.small ? 0.55 : 1.25; this.speed = 0.5;
    }
    this.g.scale.setScalar(this.size);
  }
  place(x, z) { this.x = x; this.z = z; this.route = []; this.go = false; this.g.position.set(x, 0.03, z); this.g.rotation.y = this.ang; }
  dispose() { this.g.removeFromParent(); for (const g of this.geos) g.dispose(); }

  // somewhere new to go
  plan(nav, home) {
    const r = this.rnd, k = this.kind;
    let to = null;
    if (k === 'dog' && home && r() < 0.2) to = nav.near(home[0] + (r() - 0.5), home[1] + (r() - 0.5));
    if (!to) to = k === 'dog' ? nav.pick(this.x, this.z, 6, 24, r, 2) : k === 'bunny' ? nav.pick(this.x, this.z, 2, 8, r, 1) : nav.pick(this.x, this.z, 4, 14, r);
    if (!to) { this.wait = 2; return; }
    const cost = k === 'dog' ? [0, 1.6, 1] : k === 'bunny' ? [0, 1, 2.4] : [0, 1.2, 1];
    const path = nav.route(this.x, this.z, to[0], to[1], cost);
    if (!path || path.length < 2) { this.wait = 1 + r() * 2; return; }
    this.route = path.slice(1); this.go = true; this.mode = 'go';
  }
  rest() {
    const r = this.rnd(), k = this.kind;
    this.go = false;
    if (k === 'dog') { this.mode = r < 0.55 ? 'sit' : r < 0.85 ? 'sniff' : 'stand'; this.wait = 2 + this.rnd() * 5; }
    else if (k === 'cat') { this.mode = r < 0.7 ? 'sit' : 'stand'; this.wait = 4 + this.rnd() * 9; }
    else { this.mode = r < 0.6 ? 'nibble' : 'look'; this.wait = 1.5 + this.rnd() * 5; }
  }

  update(dt, t, nav, home, moving) {
    if (moving) {
      if (!this.go) { this.wait -= dt; if (this.wait <= 0) this.plan(nav, home); }
      else {
        const [tx, tz] = this.route[0];
        const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz);
        if (d < 0.06) { this.route.shift(); if (!this.route.length) this.rest(); }
        else {
          // turn toward where it's going, then go
          const want = Math.atan2(-dz, dx);
          let da = want - this.ang; da = Math.atan2(Math.sin(da), Math.cos(da));
          this.ang += clamp(da, -7 * dt, 7 * dt);
          const facing = Math.cos(da) > 0.3;
          let step = 0;
          if (this.kind === 'bunny') {
            // hops: a third of a second in the air, a moment on the ground
            this.hop = (this.hop + dt / 0.46) % 1;
            step = this.hop < 0.7 && facing ? this.speed * dt : 0;
          } else step = facing ? this.speed * dt : this.speed * dt * 0.3;
          step = Math.min(step, d);
          this.x += dx / d * step; this.z += dz / d * step;
          this.phase += step / this.size * (this.kind === 'dog' ? 7.5 : 9);
        }
      }
    }
    this.pose(dt, t, moving);
    this.g.position.set(this.x, 0.03, this.z);
    this.g.rotation.y = this.ang;
  }

  pose(dt, t, moving) {
    const k = this.kind, going = this.go && moving;
    const ease = (v, to, rate) => v + (to - v) * Math.min(1, dt * rate);
    if (k === 'dog' || k === 'cat') {
      this.sit = ease(this.sit, !going && this.mode === 'sit' ? 1 : 0, 5);
      const s = this.sit, swing = going ? Math.sin(this.phase) * (k === 'dog' ? 0.55 : 0.4) : 0;
      this.torso.rotation.z = 0.62 * s;
      this.torso.position.y = this.HY - 0.19 * s * (k === 'dog' ? 1 : 0.85) + (going ? Math.abs(Math.cos(this.phase)) * 0.025 : 0);
      const [fl, fr, bl, br] = this.legs;
      fl.rotation.z = swing - 0.62 * s; br.rotation.z = swing - 1.5 * s;
      fr.rotation.z = -swing - 0.62 * s; bl.rotation.z = -swing - 1.5 * s;
      // the head looks about, or down at a smell
      const sniff = !going && this.mode === 'sniff' ? 1 : 0;
      this.head.rotation.z = ease(this.head.rotation.z, sniff ? -0.55 + Math.sin(t * 9) * 0.05 : -0.62 * s + (going ? Math.sin(this.phase * 2) * 0.04 : 0), 6);
      this.head.rotation.y = ease(this.head.rotation.y, going ? 0 : Math.sin(t * 0.7 + this.seed) * 0.55, 3);
      if (k === 'dog') { this.tail.rotation.x = Math.sin(t * (going ? 16 : 10) + this.seed) * (going || s > 0.5 ? 0.6 : 0.25); this.tail.rotation.z = -0.3 * s; }
      else { this.tail.rotation.x = Math.sin(t * 1.3 + this.seed) * 0.35; this.tail.rotation.z = going ? 0.1 : -0.5 * s; }
    } else if (k === 'bunny') {
      const air = going && this.hop < 0.7 ? Math.sin(this.hop / 0.7 * Math.PI) : 0;
      this.torso.position.y = air * 0.13;
      this.torso.rotation.z = going ? (this.hop < 0.35 ? 0.18 : -0.12) * air : ease(this.torso.rotation.z, this.mode === 'look' ? 0.35 : 0, 4);
      this.torso.scale.set(1 - air * 0.06, 1 + air * 0.1, 1);
      const nib = !going && this.mode === 'nibble';
      this.head.rotation.z = ease(this.head.rotation.z, nib ? -0.45 + Math.sin(t * 13 + this.seed) * 0.06 : 0, 6);
      this.head.rotation.y = ease(this.head.rotation.y, nib || going ? 0 : Math.sin(t * 0.9 + this.seed) * 0.5, 3);
    }
  }
}

// ducks: a mother and her ducklings in a line, or a pair, paddling round a pond
class Ducks {
  constructor(pond, rnd, family) {
    this.pond = pond; this.list = [];
    this.t = rnd() * 50; this.dir = rnd() < 0.5 ? 1 : -1; this.seed = rnd() * 100;
    const mallard = { body: '#d9cdb8', head: '#2f6b4f', wing: '#8a7a66' }, white = { body: '#f7f3ea', head: '#f7f3ea', wing: '#e3dccd' };
    const looks = family ? [rnd() < 0.5 ? mallard : white, ...Array.from({ length: 3 }, () => ({ body: '#f6d54a', head: '#f6d54a', wing: '#e8bf2e', small: true }))] : [mallard, white];
    for (const look of looks) this.list.push(new Critter('duck', look, rnd));
  }
  update(dt, moving) {
    if (moving) this.t += dt * 0.12 * this.dir;
    const { x, z, a, b } = this.pond;
    this.list.forEach((d, i) => {
      // round a gently wobbling loop well inside the bank; the little ones follow on behind
      const s = this.t - (i ? 0.05 + (i - 1) * 0.04 : 0) * this.dir;
      const w = 0.5 + 0.08 * Math.sin(s * 3 + this.seed);
      const px = x + Math.cos(s * 2 * Math.PI) * a * w, pz = z + Math.sin(s * 2 * Math.PI) * b * w;
      const dx = -Math.sin(s * 2 * Math.PI) * a * this.dir, dz = Math.cos(s * 2 * Math.PI) * b * this.dir;
      d.x = px; d.z = pz; d.ang = Math.atan2(-dz, dx);
      d.g.position.set(px, 0.035 + Math.sin(this.t * 40 + i * 1.7) * 0.006, pz);
      d.g.rotation.y = d.ang;
      d.torso.rotation.z = Math.sin(this.t * 25 + i) * 0.04;
    });
  }
}

// all the animals on the island
class Critters {
  constructor(root) {
    this.group = new THREE.Group();
    root.add(this.group);
    this.list = []; this.ducks = [];
    this.nav = null; this.home = null;
    // a soft scribble of shadow under each, so they stand on the grass (and hop off it)
    this.shadow = new StrokeSet('crayon', { capacity: 128, dynamic: true, material: strokeMat('crayon') });
    this.group.add(this.shadow.mesh());
    this.key = '';
  }
  // a new island: new animals, as many as it has room for
  dispose() {
    for (const c of this.list) c.dispose();
    for (const d of this.ducks) for (const c of d.list) c.dispose();
    this.list = []; this.ducks = [];
    this.group.removeFromParent();
  }
  populate(sc, nav, wild, many = false, salt = 0) {
    for (const c of this.list) c.dispose();
    for (const d of this.ducks) for (const c of d.list) c.dispose();
    this.list = []; this.ducks = [];
    this.nav = nav; this.home = sc.home || null;
    const rnd = rngOf(1234 + wild * 7 + salt);
    const add = (kind, look, near) => {
      const c = new Critter(kind, look, rnd);
      let at = null;
      if (near) at = nav.near(near[0] + (rnd() - 0.5) * 3, near[1] + (rnd() - 0.5) * 3);
      for (let k = 0; !at && k < 40; k++) at = nav.near((rnd() - 0.5) * sc.half * 1.7, (rnd() - 0.5) * sc.half * 1.7);
      if (!at) { c.dispose(); return; }
      c.place(at[0], at[1]);
      if (kind === 'dog' || kind === 'cat') { c.mode = 'sit'; c.sit = 1; }
      this.group.add(c.g);
      this.list.push(c);
    };
    // fewer to an island when there are several islands
    const nDogs = many ? 1 : 2 + (wild > 2 ? 1 : 0), nCats = many ? 1 : 2, nBunnies = many ? 3 : 5 + Math.min(4, wild);
    const o = Math.abs(salt) % 7;
    for (let i = 0; i < nDogs; i++) add('dog', DOGS[(i + o) % DOGS.length], i === 0 ? this.home : null);
    for (let i = 0; i < nCats; i++) add('cat', CATS[(i + o) % CATS.length]);
    for (let i = 0; i < nBunnies; i++) add('bunny', BUNNIES[(i + o) % BUNNIES.length]);
    sc.ponds.forEach((p, i) => {
      const d = new Ducks(p, rnd, p.a > 3);
      for (const c of d.list) this.group.add(c.g);
      d.update(0, false);
      this.ducks.push(d);
    });
    for (const c of this.list) c.pose(1, 0, false);
  }
  // the beds changed: anyone now standing in one steps out, and finds a new way
  setNav(nav) {
    this.nav = nav;
    for (const c of this.list) {
      if (!nav.at(c.x, c.z)) { const at = nav.near(c.x, c.z); if (at) c.place(at[0], at[1]); }
      if (c.go) { c.route = []; c.go = false; c.wait = 0.2; }
    }
  }
  update(dt, t, moving) {
    if (!this.nav) return;
    for (const c of this.list) c.update(dt, t, this.nav, this.home, moving);
    for (const d of this.ducks) d.update(dt, moving);
    const sh = this.shadow;
    sh.clear();
    // shading under each, hatched in pencil like the shadows of the drawing: a few short strokes along the body
    const col = rgb('#7d776a');
    const hatch = (x, z, rx, rz, ang, k) => {
      const ca = Math.cos(ang), sa = -Math.sin(ang);
      for (let i = -2; i <= 2; i++) {
        const off = i * rz * 0.42, len = rx * Math.sqrt(Math.max(0.05, 1 - (i / 2.7) ** 2));
        const cx = x - sa * off, cz = z + ca * off;
        sh.add(new Float32Array([cx - ca * len, 0.05, cz - sa * len, cx + ca * len, 0.05, cz + sa * len]), 2, { width: 0.075, color: col, pressure: 0.8 * k, seed: i * 7 + 3, taper: 0.7 });
      }
    };
    for (const c of this.list) {
      const air = c.kind === 'bunny' && c.go && c.hop < 0.7 ? Math.sin(c.hop / 0.7 * Math.PI) : 0;
      const s = c.size * (c.kind === 'dog' ? 0.36 : c.kind === 'cat' ? 0.3 : 0.24);
      hatch(c.x - Math.cos(c.ang) * 0.04 * c.size, c.z + Math.sin(c.ang) * 0.04 * c.size, s * (1 - air * 0.25), s * 0.42 * (1 - air * 0.25), c.ang, 1 - air * 0.5);
    }
    sh.flush();
  }
  set visible(v) { this.group.visible = v; }
}

export { Critters, NavGrid };
