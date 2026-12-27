import * as THREE from 'three';
import { Critters, NavGrid } from './critters.js';
import { buildScenery, buildCentre, SQUARE_R, buildBridges, ISLAND_DEPTH } from './scenery.js';
import { LOT, PATH_W, lotCentre, BED_W, BED_SPOTS, MAX_PLOTS, keepsakeSpots, BED_Y, Plot } from './plot.js';
import { clamp, state } from './kit.js';
import { toPic, _pv } from './sheet.js';
import { Life } from './life.js';
import { StrokeSet, makeStrokeMaterial } from './strokes.js';
import { rgb } from './palette.js';
import { stageOf } from './flowers.js';
import { VIEW_F } from './shared.js';

// =====================================================================================================
// The garden: an island for each team, side by side on the water. Each has its square and team tree in the
// middle, a plot for each of the team's people who has been thanked, countryside round the edge and animals
// living on it. It follows the model (see ../layout.ts): new plots appear on the next free lot, beds grow,
// flowers are planted and grow through their stages, and every change draws itself in.
// =====================================================================================================
class Island {
  constructor(garden, tid) {
    this.garden = garden; this.tid = tid;
    this.scenery = null; this.key = ''; this.centre = null; this.centreKey = '';
    this.nav = null; this.navKey = '';
    this.critters = new Critters(garden.root);
    this.ox = 0; this.oz = 0; this.half = 30; this.ring = 1; this.wild = 2; this.I = null;
  }
  place(S) { S.group.position.set(this.ox, 0, this.oz); S.group.updateMatrix(); S.group.updateMatrixWorld(true); }
  sync(I, many) {
    this.I = I; this.ring = I.ring; this.wild = I.wild; this.half = I.half;
    const moved = this.ox !== I.ox || this.oz !== I.oz;
    this.ox = I.ox; this.oz = I.oz;
    const key = I.ring + '|' + I.wild + '|' + I.lots.map(l => `${l.a},${l.b}:${l.kind}${l.pond ? 'p' : ''}${l.feature || ''}`).join(';');
    let fresh = false;
    if (key !== this.key) {
      if (this.scenery) for (const k of ['main', 'plants', 'trees']) this.scenery[k].dispose();
      this.scenery = buildScenery(I.ring, I.wild, I.lots, I.tid);
      for (const k of ['main', 'plants', 'trees']) this.garden.root.add(this.scenery[k].group);
      this.key = key; fresh = true;
    }
    const ck = I.colour + '|' + Math.min(I.thanks, 160);
    let grew = false;
    if (ck !== this.centreKey) {
      if (this.centre) this.centre.dispose();
      this.centre = buildCentre(I.colour, Math.min(I.thanks, 160), I.tid);
      this.centre.setReveal(1);
      this.garden.root.add(this.centre.group);
      this.centreKey = ck; grew = true;
    }
    if (fresh || moved) for (const k of ['main', 'plants', 'trees']) this.place(this.scenery[k]);
    if (grew || moved) this.place(this.centre);
    // where the animals can walk: the island, less everything standing on it and every bed
    const navKey = key + '#' + I.lots.filter(l => l.kind === 'plot').map(l => l.a + ',' + l.b + ':' + l.beds).join(';');
    if (navKey !== this.navKey) {
      this.navKey = navKey;
      this.nav = this.buildNav(I);
      let salt = 0;
      for (const ch of I.tid) salt = (salt * 31 + ch.charCodeAt(0)) | 0;
      if (fresh) this.critters.populate(this.scenery, this.nav, I.wild, many, salt);
      else this.critters.setNav(this.nav);
    }
    this.critters.group.position.set(this.ox, 0, this.oz);
  }
  buildNav(I) {
    const sc = this.scenery, nav = new NavGrid(sc.half);
    const lines = [];
    for (let k = -I.ring; k <= I.ring + 1; k++) lines.push((k - 0.5) * LOT);
    const onPath = (x, z) => lines.some(c => Math.abs(x - c) < PATH_W / 2 || Math.abs(z - c) < PATH_W / 2);
    nav.each((x, z) => (sc.inside(x, z, 0.9) ? (onPath(x, z) ? 2 : 1) : 0));
    for (const [x, z, r] of sc.circles) nav.disc(x, z, r);
    for (const p of sc.ponds) nav.oval(p.x, p.z, p.a * 1.14, p.b * 1.14);
    for (const lot of I.lots) {
      if (lot.kind !== 'plot') continue;
      const [x, z] = lotCentre(lot.a, lot.b), m = BED_W / 2 + 0.4;
      for (const [bx, bz] of BED_SPOTS[clamp(lot.beds || 1, 1, MAX_PLOTS)]) nav.box(x + bx - m, z + bz - m, x + bx + m, z + bz + m);
      for (const [dx, dz, r] of keepsakeSpots(lot.beds || 1)) nav.disc(x + dx, z + dz, r);
    }
    return nav;
  }
  sheets() { return this.scenery ? [this.scenery.main, this.scenery.trees, this.scenery.plants, this.centre].filter(Boolean) : []; }
  sweep() { const [px, py] = toPic(this.ox, 0, this.oz); return [px, py, this.half * 1.45]; }
  dispose() {
    for (const S of this.sheets()) S.dispose();
    this.critters.dispose();
  }
}

class Garden {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.plots = new Map();
    this.islands = new Map();
    this.life = new Life(this.root);
    this.intro = null;
    this.lastStage = 0;
    this.model = null;
    this.flowersByPlot = new Map();
    // the outline around the plot under the pointer (or with keyboard focus), around the open one, and the
    // ring around a flower picked from the list: a firm line that keeps at least 3 px at every zoom
    this.hl = new StrokeSet('pencil', { capacity: 1024, dynamic: true, material: makeStrokeMaterial('pencil', { uMinPx: 3, uMaxPx: 6, uWob: 0.12, uBoilAmt: 0.08, uCap: 0.9, uGrain: 0.2, uRag: 0.06, uSoft: 0.18, uCrisp: 0.1 }) });
    this.root.add(this.hl.mesh());
    this.hlKey = '';
    this.hover = null; this.open = null; this.ringed = null;
    this.hoverTeam = null; this.openTeam = null;      // a team's square under the pointer, and the open one
    this.hoverLot = null;                             // an empty lot among the plots, under the pointer
  }

  drawOutlines() {
    const parts = [];
    const add = (pid, hex, w) => { const plot = pid && this.plots.get(pid); if (plot) parts.push([plot, hex, w]); };
    add(this.open, '#2b2a27', 0.16);
    if (this.hover !== this.open) add(this.hover, '#a8411f', 0.14);
    const ring = this.ringed && this.findHead(this.ringed);
    const squares = [];
    const addSq = (tid, hex, w) => { const i = tid && this.islands.get(tid); if (i) squares.push([i, hex, w]); };
    addSq(this.openTeam, '#2b2a27', 0.16);
    if (this.hoverTeam !== this.openTeam) addSq(this.hoverTeam, '#a8411f', 0.14);
    const lot = this.hoverLot;
    const key = parts.map(([p, h]) => p.pid + h + p.beds.map(b => b.pos[0].toFixed(2) + ',' + b.pos[1].toFixed(2)).join(';')).join('|') + '|' + (ring ? ring.id : '') + '|' + squares.map(([i, h]) => i.tid + h + i.ox + ',' + i.oz).join(';') + '|' + (lot ? lot.x + ',' + lot.z : '');
    if (key === this.hlKey) return;
    this.hlKey = key;
    const set = this.hl;
    set.clear();
    const loop = (pts, w, hex) => {
      pts.push(pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]);       // run past the start so the loop closes cleanly
      set.add(new Float32Array(pts), pts.length / 3, { width: w, color: rgb(hex), pressure: 1.1, seed: 7, taper: 0.1 });
    };
    for (const [plot, hex, w] of parts) {
      const g = plot.group.position;
      for (const b of plot.beds) {
        const cx = g.x + b.pos[0], cz = g.z + b.pos[1], h = BED_W / 2 + 0.55, rc = 0.6, e = h - rc;
        const pts = [];
        for (const [ox, oz, k] of [[e, e, 0], [-e, e, 0.5], [-e, -e, 1], [e, -e, 1.5]]) for (let i = 0; i <= 5; i++) { const t = (k + i / 10) * Math.PI; pts.push(cx + ox + Math.cos(t) * rc, 0.05, cz + oz + Math.sin(t) * rc); }
        loop(pts, w, hex);
      }
    }
    // round an empty lot, inside its paths: room for someone new
    if (lot) {
      const h = LOT / 2 - PATH_W / 2 - 0.35, rc = 0.9, e = h - rc, pts = [];
      for (const [ox, oz, k] of [[e, e, 0], [-e, e, 0.5], [-e, -e, 1], [e, -e, 1.5]]) for (let i = 0; i <= 5; i++) { const t = (k + i / 10) * Math.PI; pts.push(lot.x + ox + Math.cos(t) * rc, 0.06, lot.z + oz + Math.sin(t) * rc); }
      loop(pts, 0.12, '#d9623b');
    }
    // round a team's square, just outside its cobbles
    for (const [i, hex, w] of squares) {
      const pts = [], r = SQUARE_R + 0.45;
      for (let k = 0; k < 48; k++) { const t = k / 48 * Math.PI * 2; pts.push(i.ox + Math.cos(t) * r, 0.08, i.oz + Math.sin(t) * r); }
      loop(pts, w, hex);
    }
    if (ring) {
      const pts = [];
      for (let i = 0; i < 24; i++) { const t = i / 24 * Math.PI * 2; pts.push(ring.p[0] + Math.cos(t) * 0.5, BED_Y + 0.02, ring.p[2] + Math.sin(t) * 0.5); }
      loop(pts, 0.1, '#a8411f');
    }
    set.flush();
  }
  findHead(id) {
    for (const plot of this.plots.values()) for (const h of plot.heads) if (h.id === id) return h;
    return null;
  }

  sync(model, now, animate = true) {
    this.model = model;
    const first = !this.islands.size, many = model.islands.length > 2;
    const seen = new Set();
    for (const I of model.islands) {
      let isl = this.islands.get(I.tid);
      if (!isl) { isl = new Island(this, I.tid); this.islands.set(I.tid, isl); }
      isl.sync(I, many);
      seen.add(I.tid);
    }
    for (const [tid, isl] of this.islands) if (!seen.has(tid)) { isl.dispose(); this.islands.delete(tid); }
    // bridges between islands whose teams thank each other; sturdier and more festive the more they do
    const bkey = model.bridges.map(b => `${b.a}|${b.b}|${b.n >= 12 ? 2 : b.n >= 5 ? 1 : 0}`).join(';') + '@' + model.islands.map(I => I.tid + ':' + I.ox + ',' + I.oz + I.colour + I.wild).join(';');
    if (bkey !== this.bridgeKey) {
      this.bridgeKey = bkey;
      if (this.bridges) this.bridges.dispose();
      // a decoration: if it can't be drawn, the garden goes on without it
      try { this.bridges = model.bridges.length ? buildBridges(model.bridges, this.islands) : null; } catch (e) { this.bridges = null; console.warn('bridges', e); }
      if (this.bridges) this.root.add(this.bridges.group);
    }
    this.life.spots = [...this.islands.values()].flatMap(i => i.scenery.fairies.map(([x, z]) => [x + i.ox, z + i.oz]));
    this.life.extent = this.extent();
    const byPlot = new Map();
    for (const f of model.flowers) { if (!byPlot.has(f.pid)) byPlot.set(f.pid, []); byPlot.get(f.pid).push(f); }
    this.flowersByPlot = byPlot;
    const seenP = new Set();
    for (const p of model.plots) {
      const isl = this.islands.get(p.tid);
      let plot = this.plots.get(p.pid);
      if (!plot) { plot = new Plot(this, p.pid); this.plots.set(p.pid, plot); this.root.add(plot.group); }
      const anim = animate && !first && !state.calm;
      plot.setLot(p.a, p.b, isl.ox, isl.oz);
      plot.setBeds(p.beds, anim && plot.beds.length > 0);
      plot.setFlowers(byPlot.get(p.pid) || [], now, anim);
      plot.setKeepsakes(p, anim);
      seenP.add(p.pid);
    }
    for (const [pid, plot] of this.plots) if (!seenP.has(pid)) { plot.dispose(); this.plots.delete(pid); }
    this.life.tune(this.heads());
    if (first) this.startIntro();
  }

  heads() {
    const out = [];
    for (const plot of this.plots.values()) for (const h of plot.heads) {
      const f = (this.model && this.model.flowerById && this.model.flowerById.get(h.id)) || {}, sp = f.spec || {};
      out.push({ ...h, pid: plot.pid, big: f.big, golden: !!sp.golden, kind: sp.kind, petal: sp.petal });
    }
    return out;
  }
  islandAt(x, z) { for (const i of this.islands.values()) if (Math.abs(x - i.ox) <= i.half && Math.abs(z - i.oz) <= i.half) return i; return null; }

  // everything draws itself in when the garden first opens: the islands, then the beds, then the flowers
  startIntro() {
    if (state.calm) { this.intro = null; this.setAllReveal(1); return; }
    this.intro = { t: 0 };
    this.setAllReveal(0);
  }
  sheets() {
    const out = [];
    for (const isl of this.islands.values()) {
      const sw = isl.sweep();
      isl.sheets().forEach((S, i) => out.push({ s: S, delay: i * 0.25, dur: 1.0, centre: sw }));
    }
    for (const plot of this.plots.values()) {
      const isl = this.islands.get(plot.tid) || null;
      const d = 0.35 + Math.hypot(plot.a, plot.b) * 0.12;
      plot.beds.forEach((bed, i) => {
        out.push({ s: bed.sheet, delay: d + i * 0.12, dur: 0.8, bed });
        if (bed.flowers) out.push({ s: bed.flowers, delay: d + 0.35 + i * 0.12, dur: 1.0, bed });
      });
      if (plot.keep) out.push({ s: plot.keep, delay: d + 0.5, dur: 0.8, centre: isl ? isl.sweep() : null, plot });
    }
    return out;
  }
  revealOf(o) { return o.bed ? o.bed.sweepCentre() : o.plot ? o.plot.sweepCentre() : o.centre; }
  setAllReveal(r) { for (const o of this.sheets()) o.s.setReveal(r, this.revealOf(o)); }

  busy() { return !!this.intro || [...this.plots.values()].some(p => p.beds.some(b => b.dig || b.fresh.some(f => f.t < 1.6))); }

  update(dt, t, now) {
    if (this.intro) {
      this.intro.t += dt;
      let done = true;
      for (const o of this.sheets()) {
        const r = clamp((this.intro.t - o.delay) / o.dur, 0, 1);
        if (r < 1) done = false;
        o.s.setReveal(r, this.revealOf(o));
      }
      if (done) this.intro = null;
    }
    let slid = false;
    for (const plot of this.plots.values()) if (plot.update(dt)) slid = true;
    if (this.sliding && !slid) this.life.tune(this.heads());
    this.sliding = slid;
    // flowers grow on their own: look every few seconds for one that has moved on a stage
    if (now - this.lastStage > 5000 && this.model) {
      this.lastStage = now;
      let grew = false;
      for (const plot of this.plots.values()) {
        const list = this.flowersByPlot.get(plot.pid) || [];
        if (list.some(f => { const d = plot.drawnStage(f.id); return d !== undefined && d !== stageOf(now - f.at); })) { plot.setFlowers(list, now, !state.calm); grew = true; }
      }
      if (grew) this.life.tune(this.heads());
    }
    this.life.update(dt, t, state.calm);
    const show = !this.intro || this.intro.t > 1.0;
    for (const isl of this.islands.values()) { isl.critters.visible = show; isl.critters.update(dt, t, !state.calm); }
    this.drawOutlines();
  }

  // ---------------------------------------------------------------------------------------- the page
  // the whole archipelago, an island, and the part of an island with the plots on it
  bounds() {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of this.islands.values()) { x0 = Math.min(x0, i.ox - i.half); x1 = Math.max(x1, i.ox + i.half); z0 = Math.min(z0, i.oz - i.half); z1 = Math.max(z1, i.oz + i.half); }
    return x0 === Infinity ? { minX: -30, maxX: 30, minZ: -30, maxZ: 30 } : { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
  }
  extent() { const b = this.bounds(); return Math.max(-b.minX, b.maxX, -b.minZ, b.maxZ); }
  fitPoints(tid) {
    const isl = this.islands.get(tid) || this.islands.values().next().value;
    if (!isl) return [[-20, 0, -20], [20, 0, 20]];
    const h = (isl.ring + 0.5) * LOT + 1.0, x = isl.ox, z = isl.oz;
    return [[x - h, 0, z - h], [x + h, 0, z - h], [x - h, 0, z + h], [x + h, 0, z + h], [x - h, 3.5, z - h], [x, 7.5, z]];
  }
  wholePoints() {
    const b = this.bounds();
    return [[b.minX, 0, b.minZ], [b.maxX, 0, b.minZ], [b.minX, 0, b.maxZ], [b.maxX, 0, b.maxZ], [b.minX, -ISLAND_DEPTH, b.maxZ], [b.maxX, -ISLAND_DEPTH, b.maxZ], [b.minX, 3.5, b.minZ]];
  }
  plotPoints(pid) {
    const plot = this.plots.get(pid);
    if (!plot) return null;
    const g = plot.group.position, h = LOT / 2;
    return [[g.x - h, 0, g.z - h], [g.x + h, 0, g.z - h], [g.x - h, 0, g.z + h], [g.x + h, 0, g.z + h], [g.x - h, 2.4, g.z - h]];
  }
  // where a person's name tag stands: just in front of their front-most plot
  tagAnchor(pid) {
    const plot = this.plots.get(pid);
    if (!plot) return null;
    const [x, z] = plot.front();
    return new THREE.Vector3(x, 0, z);
  }
  // where a team's sign stands: at the front of its square
  centreAnchor(tid) { const i = this.islands.get(tid); return i ? new THREE.Vector3(i.ox + SQUARE_R * 0.74, 0, i.oz + SQUARE_R * 0.74) : null; }

  // the flower under a screen point: the nearest head the point is inside, front-most first
  pickFlower(view, sx, sy) {
    let best = null, bestScore = Infinity;
    const s = { x: 0, y: 0 };
    for (const plot of this.plots.values()) for (const h of plot.heads) {
      view.screen(_pv.set(h.p[0], h.p[1], h.p[2]), s);
      const rp = Math.max(9, h.r * view.ppm);
      const d = Math.hypot(s.x - sx, s.y - sy);
      if (d > rp) continue;
      const depth = h.p[0] * VIEW_F.x + h.p[1] * VIEW_F.y + h.p[2] * VIEW_F.z;
      const score = depth * 0.6 + d / rp;
      if (score < bestScore) { bestScore = score; best = { ...h, pid: plot.pid }; }
    }
    return best;
  }
  pickPlot(view, sx, sy) {
    const g = view.ground(sx, sy);
    for (const plot of this.plots.values()) {
      const c = plot.group.position, h = LOT / 2 - PATH_W / 2;
      // the bed stands up off the ground: look a little behind where the pointer meets the lawn too
      for (const k of [0, 0.5]) { const bx = g.x + k * 0.6, bz = g.z + k * 0.6; if (Math.abs(bx - c.x) < h && Math.abs(bz - c.z) < h) return plot.pid; }
    }
    return null;
  }
  // an empty lot among an island's plots (not its countryside): { tid, a, b, x, z }
  pickFreeLot(view, sx, sy) {
    const g = view.ground(sx, sy);
    for (const isl of this.islands.values()) {
      const I = isl.I;
      if (!I) continue;
      const a = Math.round((g.x - isl.ox) / LOT), b = Math.round((g.z - isl.oz) / LOT);
      if ((!a && !b) || Math.max(Math.abs(a), Math.abs(b)) > I.ring) continue;
      const lx = g.x - isl.ox - a * LOT, lz = g.z - isl.oz - b * LOT, h = LOT / 2 - PATH_W / 2;
      if (Math.abs(lx) > h || Math.abs(lz) > h) continue;
      const lot = I.lots.find(l => l.a === a && l.b === b);
      if (lot && lot.kind === 'meadow') return { tid: I.tid, a, b, x: isl.ox + a * LOT, z: isl.oz + b * LOT };
    }
    return null;
  }
  // a team's square: the cobbles, or anywhere on its great tree
  pickCentre(view, sx, sy) {
    const g = view.ground(sx, sy), s = { x: 0, y: 0 };
    for (const i of this.islands.values()) {
      if (Math.hypot(g.x - i.ox, g.z - i.oz) < SQUARE_R) return i.tid;
      view.screen(_pv.set(i.ox, 5.4, i.oz), s);
      if (Math.hypot(s.x - sx, (s.y - sy) * 1.15) < 2.9 * view.ppm) return i.tid;
      view.screen(_pv.set(i.ox, 1.6, i.oz), s);
      if (Math.abs(s.x - sx) < 0.8 * view.ppm && Math.abs(s.y - sy) < 1.8 * view.ppm) return i.tid;
    }
    return null;
  }
}

export { Garden };
