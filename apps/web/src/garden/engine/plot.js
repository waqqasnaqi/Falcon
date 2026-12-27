import * as THREE from 'three';
import { Sheet, toPic } from './sheet.js';
import { merge, box, state, clamp, cyl, personColour, gable, ball, cone, LEAF_GREEN } from './kit.js';
import { stageOf, drawFlower } from './flowers.js';
import { bench } from './scenery.js';
import { rgb } from './palette.js';
import { registerStyles } from './styles.js';

// =====================================================================================================
// A person's patch: one lot with up to four plots on it. Each plot is a raised wooden bed of tilled earth and the
// flowers growing in it. The first plot sits in the middle of the lot; when it fills, a second is dug beside it
// and the first slides over to make room. A bed is drawn once; its flowers are redrawn when one is planted or
// grows a stage, and a new or growing flower (or a new plot) draws itself in where everyone can see.
// =====================================================================================================
const BED_N = 3;                    // every plot is a bed of 3 x 3 tiles
const MAX_PLOTS = 4;                // a person's patch holds up to four plots
const TILE = 1.5;                   // a bed tile, metres; flowers sit a quarter of a tile apart
const BED_W = BED_N * TILE;         // one plot's bed
const LOT = 13.4;                   // one lot: the plots, their lawn and half the paths around it
const BED_Y = 0.45;                 // the height of the soil in a bed
const PATH_W = 1.5;
// where the plots stand on a lot, for one to four of them (x, z from the lot's middle)
const BED_SPOTS = (() => {
  const a = (BED_W + 1.8) / 2;           // a person's plots stand well apart, with lawn to walk between
  return [null, [[0, 0]], [[-a, a], [a, -a]], [[-a, a], [a, -a], [-a, -a]], [[-a, a], [a, -a], [-a, -a], [a, a]]];
})();

const lotCentre = (a, b) => [a * LOT, b * LOT];
// lots around the plaza, nearest first, and in each ring starting from the front (the bottom of the screen)
function lotCells(ringMax) {
  const cells = [];
  for (let a = -ringMax; a <= ringMax; a++) for (let b = -ringMax; b <= ringMax; b++) {
    if (!a && !b) continue;
    const ring = Math.max(Math.abs(a), Math.abs(b));
    let ang = Math.atan2(a - b, a + b);
    if (ang < 0) ang += Math.PI * 2;
    cells.push({ a, b, ring, ang: ang + ring * 10 });
  }
  return cells.sort((p, q) => p.ang - q.ang);
}
const ringFor = n => { let r = 1; while ((2 * r + 1) ** 2 - 1 < n) r++; return r; };
const lookKey = s => `${s.kind}|${s.petal}|${s.accent}|${s.center}|${s.height}|${s.leaves}|${s.variant}|${s.golden ? 1 : 0}`;

class Bed {
  constructor(plot, index, at, animate) {
    this.plot = plot; this.index = index;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = true;
    this.pos = at.slice(); this.goal = at.slice();
    this.group.position.set(at[0], 0, at[1]);
    plot.group.add(this.group);
    this.flowers = null;                // the settled flowers
    this.fresh = [];                    // flowers drawing themselves in: { sheet, t, centre }
    this.drawn = new Map();             // flower id -> what was drawn
    this.heads = [];                    // for pointing, in this bed's own space
    const S = new Sheet('bed:' + plot.pid + ':' + index, { sweep: true });
    const w = BED_W, t = 0.15;
    S.addStatic(merge([
      box(w, BED_Y, t, { z: -w / 2 + t / 2 }), box(w, BED_Y, t, { z: w / 2 - t / 2 }),
      box(t, BED_Y, w - 2 * t, { x: -w / 2 + t / 2 }), box(t, BED_Y, w - 2 * t, { x: w / 2 - t / 2 }),
    ]), 'plank', { order: [0, 0.3] });
    const posts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) posts.push(box(0.2, BED_Y + 0.12, 0.2, { x: sx * (w / 2 - 0.05), z: sz * (w / 2 - 0.05) }));
    S.addStatic(merge(posts), 'wood', { order: [0.05, 0.3] });
    S.addStatic(box(w - 2 * t, 0.02, w - 2 * t, { y: BED_Y - 0.04 }), 'bedsoil', { order: [0.1, 0.4] });
    S.finish();
    S.setReveal(1);
    this.group.add(S.group);
    this.sheet = S;
    // a new plot dug while the garden is open draws itself in
    this.dig = animate ? { t: -0.1 } : null;
    if (this.dig) S.setReveal(0, this.sweepCentre());
  }
  sweepCentre() {
    const g = this.plot.group.position;
    const [px, py] = toPic(g.x + this.pos[0], 0.3, g.z + this.pos[1]);
    return [px, py, BED_W * 1.1];
  }

  // flowers: [{ id, qx, qy, spec, at }]
  setFlowers(flowers, now, animate) {
    const want = new Map();
    for (const f of flowers) want.set(f.id, { f, look: lookKey(f.spec), stage: stageOf(now - f.at) });
    let changed = want.size !== this.drawn.size;
    const fresh = [];
    for (const [id, w] of want) {
      const d = this.drawn.get(id);
      if (!d || d.look !== w.look || d.stage !== w.stage || d.qx !== w.f.qx || d.qy !== w.f.qy) {
        changed = true;
        if (animate && (!d || (d.look === w.look && w.stage > d.stage))) fresh.push(id);
      }
    }
    if (!changed) return 0;
    const settled = [], drawing = [];
    for (const [id, w] of want) (fresh.includes(id) ? drawing : settled).push(w);
    if (this.flowers) this.flowers.dispose();
    for (const fr of this.fresh) fr.sheet.dispose();
    this.fresh = [];
    this.heads = [];
    this.flowers = this.draw(settled, 'settled', true);
    if (this.flowers) { this.flowers.setReveal(1); this.group.add(this.flowers.group); }
    if (drawing.length) {
      const S = this.draw(drawing, 'fresh:' + now, true);
      if (S) {
        this.group.add(S.group);
        const g = this.plot.group.position;
        const c = new THREE.Vector3();
        let n = 0;
        for (const w of drawing) { const h = this.heads.find(x => x.id === w.f.id); if (h) { c.add(new THREE.Vector3(...h.p)); n++; } }
        if (n) c.divideScalar(n);
        const [px, py] = toPic(c.x + g.x + this.pos[0], c.y, c.z + g.z + this.pos[1]);
        const centre = [px, py + 0.4, 1.6];
        S.setReveal(0, centre);
        this.fresh.push({ sheet: S, t: -0.15 - Math.random() * 0.2, centre });
      }
    }
    this.drawn = new Map([...want].map(([id, w]) => [id, { look: w.look, stage: w.stage, qx: w.f.qx, qy: w.f.qy }]));
    return drawing.length;
  }

  draw(list, tag, sweep) {
    if (!list.length) return null;
    const S = new Sheet('flowers:' + this.plot.pid + ':' + this.index + ':' + tag, { sweep, capacity: 2048 + list.length * 160, sway: { base: BED_Y - 0.03, amp: 1 } });
    // back to front, so heads overlap the way they would
    list.sort((p, q) => (p.f.qx + p.f.qy) - (q.f.qx + q.f.qy));
    for (const w of list) {
      const r = drawFlower(S, w.f.spec, [w.f.qx * TILE / 4, BED_Y - 0.02, w.f.qy * TILE / 4], w.stage, w.f.id);
      this.heads.push({ id: w.f.id, p: r.head, r: r.r, stage: w.stage });
    }
    return S.finish();
  }

  update(dt) {
    let busy = false;
    const dx = this.goal[0] - this.pos[0], dz = this.goal[1] - this.pos[1];
    if (Math.abs(dx) > 1e-3 || Math.abs(dz) > 1e-3) {
      const k = state.calm ? 1 : 1 - Math.exp(-dt * 5);
      this.pos[0] += dx * k; this.pos[1] += dz * k;
      if (Math.abs(this.goal[0] - this.pos[0]) < 0.005 && Math.abs(this.goal[1] - this.pos[1]) < 0.005) this.pos = this.goal.slice();
      this.group.position.set(this.pos[0], 0, this.pos[1]);
      this.group.updateMatrixWorld(true);
      busy = true;
    }
    if (this.dig) {
      this.dig.t += dt;
      const r = clamp(this.dig.t / 1.1, 0, 1);
      this.sheet.setReveal(r, this.sweepCentre());
      if (r >= 1) this.dig = null;
      busy = true;
    }
    for (const fr of this.fresh) {
      if (fr.t >= 1.6) continue;
      fr.t += dt;
      const r = clamp(fr.t / 1.4, 0, 1);
      fr.sheet.setReveal(r, fr.centre);
      busy = true;
    }
    return busy;
  }

  sheets() { return [this.sheet, this.flowers].filter(Boolean); }
  dispose() {
    this.sheet.dispose();
    if (this.flowers) this.flowers.dispose();
    for (const fr of this.fresh) fr.sheet.dispose();
    this.group.removeFromParent();
  }
}

class Plot {
  constructor(world, pid) {
    this.world = world;
    this.pid = pid;
    this.group = new THREE.Group();
    this.group.name = 'plot:' + pid;
    this.beds = [];
    this.a = null; this.b = null;
  }

  // a lot on the island of the person's team (ox, oz: where that island is)
  setLot(a, b, ox = 0, oz = 0) {
    this.a = a; this.b = b;
    const [x, z] = lotCentre(a, b);
    this.group.position.set(ox + x, 0, oz + z);
    this.group.updateMatrixWorld(true);
  }

  // how many plots this person has: new ones are dug, the others slide over to make room
  setBeds(count, animate) {
    count = clamp(count, 1, MAX_PLOTS);
    while (this.beds.length > count) this.beds.pop().dispose();
    const spots = BED_SPOTS[count];
    for (let i = 0; i < count; i++) {
      if (!this.beds[i]) this.beds[i] = new Bed(this, i, spots[i], animate);
      const bed = this.beds[i];
      bed.goal = spots[i].slice();
      if (!animate) { bed.pos = bed.goal.slice(); bed.group.position.set(bed.pos[0], 0, bed.pos[1]); }
    }
    this.group.updateMatrixWorld(true);
  }

  setFlowers(flowers, now, animate) {
    const byBed = this.beds.map(() => []);
    for (const f of flowers) (byBed[f.bed] || byBed[0]).push(f);
    let n = 0;
    this.beds.forEach((bed, i) => { n += bed.setFlowers(byBed[i], now, animate); });
    return n;
  }
  drawnStage(id) { for (const b of this.beds) { const d = b.drawn.get(id); if (d) return d.stage; } return undefined; }

  // every flower head in world space, for pointing at them and for the butterflies
  get heads() {
    const out = [], g = this.group.position;
    for (const b of this.beds) for (const h of b.heads) out.push({ id: h.id, p: [h.p[0] + g.x + b.pos[0], h.p[1], h.p[2] + g.z + b.pos[1]], r: h.r, stage: h.stage });
    return out;
  }
  // in front of the patch, centred: where the name tag stands
  front() {
    let reach = 0;
    for (const b of this.beds) reach = Math.max(reach, (b.goal[0] + b.goal[1]) / 2);
    const g = this.group.position, d = reach + BED_W / 2 + 0.4;
    return [g.x + d, g.z + d];
  }

  update(dt) {
    let busy = false;
    for (const b of this.beds) if (b.update(dt)) busy = true;
    if (this.keepT !== null && this.keepT !== undefined && this.keep) {
      this.keepT += dt;
      const r = clamp(this.keepT / 1.1, 0, 1);
      this.keep.setReveal(r, this.sweepCentre());
      if (r >= 1) this.keepT = null;
      busy = true;
    }
    return busy;
  }
  sheets() { return this.beds.flatMap(b => b.sheets()).concat(this.keep ? [this.keep] : []); }
  // the keepsakes the thanks have built round the plots (see below); rebuilt only when something new is earned
  setKeepsakes(p, animate) {
    this.tid = p.tid;
    const k = keepsakesFor(p);
    const key = k.key;
    if (key === this.keepKey) return;
    this.keepKey = key;
    if (this.keep) this.keep.dispose();
    this.keep = buildKeepsakes(k, 'keep:' + this.pid);
    this.group.add(this.keep.group);
    if (animate && this.keepKey0 !== undefined) { this.keep.setReveal(0, this.sweepCentre()); this.keepT = -0.2; }
    else { this.keep.setReveal(1); this.keepT = null; }
    this.keepKey0 = key;
  }
  sweepCentre() { const g = this.group.position; const [px, py] = toPic(g.x + 3, 0.3, g.z + 3); return [px, py, 5]; }
  dispose() { for (const b of this.beds) b.dispose(); this.beds = []; if (this.keep) this.keep.dispose(); this.group.removeFromParent(); }
}

// ------------------------------------------------------------------------------------------ keepsakes
// Thanks build more than flowers. Round each person's plots, things appear as their thanks add up: a stepping
// stone for every person who has thanked them (with a dot of that person's colour), then a birdhouse, a bench, a
// picket fence, a rose arch over the path, string lights, and a little greenhouse. Each golden flower brings a
// garden gnome. They stand in the front corner of the lot, where the plots leave room.
const KEEPSAKES = [[3, 'birdhouse'], [6, 'bench'], [10, 'fence'], [15, 'arch'], [20, 'lights'], [30, 'greenhouse']];
function keepsakesFor(p) {
  const givers = [];
  for (const s of p.seeds.slice().sort((a, b) => a.at - b.at)) if (s.from && !givers.includes(s.from)) givers.push(s.from);
  const n = p.seeds.length, golden = Math.min(3, p.seeds.filter(s => s.golden).length);
  const have = KEEPSAKES.filter(([at]) => n >= at).map(([, what]) => what);
  const beds = clamp(p.beds || 1, 1, MAX_PLOTS);
  return { beds, givers: givers.slice(0, 10), have, golden, key: beds + '|' + givers.slice(0, 10).join(',') + '|' + have.join(',') + '|' + golden };
}
// where keepsakes can go on a lot with this many plots (lot space), and how much room each takes, for the animals
function keepsakeSpots(beds) {
  if (beds >= 4) return [[0, 0, 0.45]];
  const c = beds === 1 ? 4.35 : 3.6;
  return [[5.2, 2.9, 0.3], [2.9, 5.2, 1.0], [c + 0.75, c + 0.75, 0.25], [c - 0.75, c - 0.75, 0.25], [4.6, 0.6, 1.0], [3.35, 3.55, 0.25], [3.75, 3.1, 0.25]];
}
const _keepStyles = new Map();
const paintStyle = hex => {
  if (!_keepStyles.has(hex)) _keepStyles.set(hex, { solid: { color: hex, shade: 0, fill: 0.96, lit: 0.92, deep: 0.12, flat: 0 }, fill: null, line: { color: 'graphite', width: 0.05, pressure: 0.9, over: 0, overSd: 0.01, again: 0 } });
  return _keepStyles.get(hex);
};
function buildKeepsakes(k, seed) {
  const S = new Sheet(seed + ':' + k.key, { sweep: true, capacity: 4096 });
  const rng = S.rng, has = w => k.have.includes(w);
  const four = k.beds >= 4;
  // the path of stepping stones, from the front corner of the lot in toward the plots
  const from = four ? [0, LOT / 2 - PATH_W / 2 - 0.35] : [LOT / 2 - PATH_W / 2 - 0.4, LOT / 2 - PATH_W / 2 - 0.4];
  const to = four ? [0, 1.0] : k.beds === 1 ? [BED_W / 2 + 0.5, BED_W / 2 + 0.5] : [1.2, 1.2];
  const n = k.givers.length;
  k.givers.forEach((g, i) => {
    const t = n > 1 ? i / (n - 1) : 0.5, L = Math.min(1, n * 0.45 / Math.hypot(to[0] - from[0], to[1] - from[1]));
    const x = from[0] + (to[0] - from[0]) * t * L + (i % 2 ? 0.12 : -0.12), z = from[1] + (to[1] - from[1]) * t * L + (i % 2 ? -0.12 : 0.12);
    S.addStatic(cyl(0.2, 0.05, { x, z, sx: 1.15, ry: rng.f() * 3 }, 9), 'stone');
    S.addStatic(cyl(0.065, 0.015, { x, y: 0.05, z }, 8), paintStyle(personColour(g)));
  });
  if (four) {
    // only the middle is free: a bird bath where the four plots meet
    if (has('birdhouse')) { S.addStatic(cyl(0.12, 0.6, {}, 10), 'stone'); S.addStatic(cyl(0.38, 0.12, { y: 0.6 }, 14, 0.42), 'stone'); S.addStatic(cyl(0.32, 0.02, { y: 0.71 }, 14), 'water'); }
    return S.finish();
  }
  const c = k.beds === 1 ? 4.35 : 3.6;
  if (has('birdhouse')) {
    const [x, z] = [5.2, 2.9];
    S.addStatic(cyl(0.05, 1.35, { x, z }, 6), 'wood');
    S.addStatic(box(0.4, 0.42, 0.36, { x, y: 1.3, z }), paintStyle(rng.pick(['#6f9fd0', '#e9a9b4', '#efd58a', '#a9c0a0'])));
    S.addStatic(gable(x, z, 0.4, 0.36, 1.72, 0.24, 'x', 0.08), 'brick');
    S.addStatic(ball(0.065, { x: x + 0.15, y: 1.53, z: z + 0.15, sx: 0.6, sz: 0.6 }, 8, 6), 'graphite');
    // and somebody living in it
    S.addStatic(ball(0.075, { x: x - 0.05, y: 2.0, z, sx: 1.3 }, 8, 6), 'bay');
    S.addStatic(ball(0.05, { x: x + 0.06, y: 2.06, z: z + 0.02 }, 8, 6), 'bay');
    S.addStatic(cone(0.018, 0.05, { x: x + 0.11, y: 2.05, z: z + 0.03, rz: -Math.PI / 2 }, 5), 'mustard');
  }
  if (has('bench')) bench(S, 2.9, 5.2, 0);
  if (has('fence')) {
    const rail = (x0, z0, x1, z1) => {
      const L = Math.hypot(x1 - x0, z1 - z0), m = Math.floor(L / 0.5), parts = [];
      for (let i = 0; i <= m; i++) { const t = i / m; parts.push(box(0.11, 0.52, 0.05, { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, ry: Math.atan2(-(z1 - z0), x1 - x0) })); }
      const ang = Math.atan2(-(z1 - z0), x1 - x0);
      for (const y of [0.18, 0.4]) parts.push(box(L, 0.05, 0.03, { x: (x0 + x1) / 2, y, z: (z0 + z1) / 2, ry: ang }));
      S.addStatic(merge(parts), 'card');
    };
    const e = LOT / 2 - PATH_W / 2 - 0.3;
    rail(e, -1.6, e, e - 1.15); rail(-1.6, e, e - 1.15, e);
  }
  if (has('arch')) {
    // over the path where it starts: two posts and a curve, climbing roses
    const ax = c + 0.75, d = 0.62, p1 = [ax + d * 0.707, ax - d * 0.707], p2 = [ax - d * 0.707, ax + d * 0.707];
    S.addStatic(merge([cyl(0.045, 1.75, { x: p1[0], z: p1[1] }, 6), cyl(0.045, 1.75, { x: p2[0], z: p2[1] }, 6)]), 'card');
    const arc = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8, a = Math.PI * t; arc.push([p1[0] + (p2[0] - p1[0]) * t, 1.75 + Math.sin(a) * 0.55, p1[1] + (p2[1] - p1[1]) * t]); }
    const beads = [];
    for (let i = 0; i < arc.length - 1; i++) for (let j = 0; j < 3; j++) { const t = j / 3, [x0, y0, z0] = arc[i], [x1, y1, z1] = arc[i + 1]; beads.push(ball(0.05, { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, z: z0 + (z1 - z0) * t }, 6, 4)); }
    S.addStatic(merge(beads), 'card');
    for (let i = 0; i < 26; i++) {
      const j = rng.int(arc.length - 1), t = rng.f(), [x0, y0, z0] = arc[j], [x1, y1, z1] = arc[j + 1];
      const x = x0 + (x1 - x0) * t + (rng.f() - 0.5) * 0.12, y = y0 + (y1 - y0) * t + (rng.f() - 0.5) * 0.12, z = z0 + (z1 - z0) * t;
      S.stroke('crayon', [x - 0.03, y, z + 0.03, x + 0.03, y + 0.01, z - 0.03], { width: i % 3 ? 0.1 : 0.08, color: rgb(i % 3 ? '#e8466f' : LEAF_GREEN), pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.6, order1: 0.9 });
    }
    for (const q of [p1, p2]) for (let i = 0; i < 6; i++) { const y = 0.2 + i * 0.27; S.stroke('crayon', [q[0] - 0.03, y, q[1] + 0.03, q[0] + 0.03, y + 0.01, q[1] - 0.03], { width: 0.09, color: rgb(i % 2 ? LEAF_GREEN : '#e8466f'), pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.6, order1: 0.9 }); }
  }
  if (has('lights')) {
    // a string of lights from the birdhouse post to the bench
    const a = [5.2, 1.6, 2.9], b = [2.9, 1.25, 5.2], pts = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * 0.35, a[2] + (b[2] - a[2]) * t]); }
    S.addWire(pts, 'crayon_graphite_thin');
    for (let i = 1; i < 12; i++) S.addStatic(ball(0.05, { x: pts[i][0], y: pts[i][1] - 0.06, z: pts[i][2] }, 8, 6), i % 2 ? 'butter' : 'mustard');
  }
  if (has('greenhouse')) {
    const [x, z] = [4.6, 0.6];
    S.addStatic(box(1.5, 0.3, 1.2, { x, z }), 'brick');
    S.addStatic(box(1.5, 0.9, 1.2, { x, y: 0.3, z }), 'glass');
    S.addStatic(gable(x, z, 1.5, 1.2, 1.2, 0.5, 'x', 0.05), 'glass');
    for (let i = 0; i < 3; i++) S.addStatic(ball(0.18, { x: x - 0.4 + i * 0.4, y: 0.5, z: z, sy: 0.8 }, 8, 6), 'foliage');
  }
  // a gnome for each golden flower
  const gnomes = [[3.35, 3.55], [3.75, 3.1], [3.0, 3.95]];
  for (let i = 0; i < k.golden; i++) {
    const [x, z] = gnomes[i];
    S.addStatic(cone(0.15, 0.32, { x, z }, 10), 'bay');
    S.addStatic(ball(0.085, { x, y: 0.38, z }, 10, 7), 'skinA');
    S.addStatic(cone(0.08, 0.16, { x: x + 0.05, y: 0.26, z: z + 0.05, rz: Math.PI }, 8), 'card');
    S.addStatic(cone(0.09, 0.26, { x, y: 0.43, z }, 10), 'red');
  }
  return S.finish();
}
registerStyles({
  glass: { solid: { color: '#dcebf0', shade: 0, fill: 0.9, lit: 0.98, deep: 0.05, flat: 0 }, fill: null, line: { color: '#7d97a3', width: 0.04, pressure: 0.9, over: 0.01, overSd: 0.01, again: 0, weights: { outline: 1, border: 1, crease: 1, seam: 1 } } },
});

export { LOT, PATH_W, lotCentre, lookKey, BED_W, BED_SPOTS, MAX_PLOTS, keepsakeSpots, BED_Y, Plot, BED_N, lotCells, ringFor };
