import { StrokeSet } from './strokes.js';
import { strokeMat, FLOWER_HEX, clamp, hash2 } from './kit.js';
import { rgb } from './palette.js';
import { VIEW_R, VIEW_U } from './shared.js';

// =====================================================================================================
// Small life on top of the drawing: butterflies that go from bloom to bloom, bees around the sunflowers (both
// redrawn in crayon every frame), and a little gardener for each person who has the garden open, walking to
// the plot they are looking at.
// =====================================================================================================
const WING_COLOURS = [['#f3d167', '#c99a2e'], ['#f8f0dc', '#a39b8a'], ['#80b6df', '#3f6f99'], ['#ef9f2d', '#9c5012'], ['#b9a2dc', '#6b5490']];

class Life {
  constructor(root) {
    this.ink = new StrokeSet('ink', { capacity: 1024, dynamic: true, material: strokeMat('ink') });
    this.chalk = new StrokeSet('chalk', { capacity: 256, dynamic: true, material: strokeMat('chalk') });
    root.add(this.ink.mesh(), this.chalk.mesh());
    this.flies = []; this.bees = [];
    this.heads = []; this.glow = []; this.spots = []; this.extent = 30;
    this.petals = []; this.nextPetal = 0;
    this.flock = null; this.nextFlock = 6;
    this.root = root;
  }

  // butterflies for the blooms, bees for the sunflowers
  tune(heads) {
    this.heads = heads.filter(h => h.stage === 4);
    const want = this.heads.length ? Math.min(16, 2 + Math.floor(this.heads.length / 10)) : 0;
    while (this.flies.length > want) this.flies.pop();
    while (this.flies.length < want) {
      const h = this.heads[(Math.random() * this.heads.length) | 0];
      this.flies.push({ p: [h.p[0] + (Math.random() - 0.5) * 6, h.p[1] + 2 + Math.random() * 2, h.p[2] + (Math.random() - 0.5) * 6], to: h, rest: 0, col: (Math.random() * WING_COLOURS.length) | 0, ph: Math.random() * 6, seed: Math.random() * 1000 });
    }
    for (const f of this.flies) if (!this.heads.includes(f.to)) f.to = this.heads[(Math.random() * this.heads.length) | 0];
    this.bees = this.heads.filter(h => h.big).slice(0, 12).map((h, i) => ({ h, ph: i * 1.7 + Math.random(), seed: Math.random() * 1000 }));
    // golden flowers and the magical ones that glow twinkle now and then
    this.glow = this.heads.filter(h => h.golden || h.kind === 'crystal' || h.kind === 'lantern' || h.kind === 'moonflower').slice(0, 40);
  }

  // a petal let go by a flower in full bloom, carried off on the breeze, tumbling, and coming to rest on the grass
  dropPetal() {
    const from = this.heads.filter(h => h.petal && h.petal !== 'white' && h.petal !== 'cream');
    if (!from.length) return;
    const h = from[(Math.random() * from.length) | 0];
    this.petals.push({ p: [h.p[0], h.p[1] + h.r * 0.2, h.p[2]], age: 0, ph: Math.random() * 6, col: rgb(FLOWER_HEX[h.petal] || '#f79cb3'), seed: Math.random() * 1000, down: 0 });
  }

  update(dt, t, calm) {
    const ink = this.ink, chalk = this.chalk;
    ink.clear(); chalk.clear();
    if (!calm) {
      const R = VIEW_R, Uv = VIEW_U;
      const at = (p, r, u) => [p[0] + R.x * r + Uv.x * u, p[1] + R.y * r + Uv.y * u, p[2] + R.z * r + Uv.z * u];
      const step = Math.floor(t * 10) / 10;           // marks move in small steps, like a flip book
      for (const b of this.flies) {
        if (b.rest > 0) {
          b.rest -= dt;
          if (b.rest <= 0) {
            let best = null;
            for (let k = 0; k < 10; k++) { const h = this.heads[(Math.random() * this.heads.length) | 0]; if (!h) break; const d = Math.hypot(h.p[0] - b.p[0], h.p[2] - b.p[2]); if (d > 0.5 && d < 9) { best = h; break; } best = best || h; }
            if (best) b.to = best;
          }
        } else if (b.to) {
          const target = [b.to.p[0], b.to.p[1] + b.to.r * 0.4, b.to.p[2]];
          const dx = target[0] - b.p[0], dy = target[1] - b.p[1], dz = target[2] - b.p[2], d = Math.hypot(dx, dy, dz);
          if (d < 0.08) { b.rest = 2 + Math.random() * 4; }
          else { const s = Math.min(d, 1.4 * dt); b.p[0] += dx / d * s; b.p[1] += dy / d * s; b.p[2] += dz / d * s; }
        }
        const flying = b.rest <= 0;
        const bob = flying ? Math.sin(step * 9 + b.ph) * 0.12 : 0;
        const open = flying ? (Math.floor(step * 8 + b.ph) % 2 ? 1 : 0.35) : 0.8 + 0.2 * Math.sin(step * 1.5 + b.ph);
        const c = at(b.p, 0, bob + 0.05);
        const [wa, wb] = WING_COLOURS[b.col];
        const s = 0.11 * open;
        for (const side of [-1, 1]) {
          ink.add(new Float32Array([...at(c, side * 0.02, 0), ...at(c, side * s, 0.07)]), 2, { width: 0.09, color: rgb(wa), pressure: 0.95, seed: b.seed + side, taper: 0.3, tool: 1 });
          ink.add(new Float32Array([...at(c, side * 0.02, -0.01), ...at(c, side * s * 0.75, -0.06)]), 2, { width: 0.06, color: rgb(wb), pressure: 0.9, seed: b.seed + side * 3, taper: 0.3, tool: 1 });
        }
        ink.add(new Float32Array([...at(c, 0, -0.06), ...at(c, 0, 0.07)]), 2, { width: 0.022, color: rgb('graphite'), pressure: 1, seed: b.seed, taper: 0.5, tool: 0 });
      }
      // petals on the wind
      this.nextPetal -= dt;
      if (this.nextPetal <= 0 && this.petals.length < 12) { this.dropPetal(); this.nextPetal = 0.9 + Math.random() * 1.6; }
      for (const q of this.petals) {
        q.age += dt;
        if (!q.down) {
          const k = Math.min(1, q.age);
          q.p[0] += (R.x * 0.7 + Math.sin(q.age * 1.3 + q.ph) * 0.15) * dt * k; q.p[2] += (R.z * 0.7 + Math.cos(q.age * 1.1 + q.ph) * 0.15) * dt * k;
          q.p[1] += (-0.16 + Math.sin(q.age * 2.2 + q.ph) * 0.22) * dt;
          if (q.p[1] <= 0.06) { q.p[1] = 0.06; q.down = q.age; }
        }
        const a = q.down ? q.ph : step * 4 + q.ph, fade = q.down ? clamp(1 - (q.age - q.down) / 6, 0, 1) : 1;
        if (fade <= 0) continue;
        const dr = Math.cos(a) * 0.05, du = Math.sin(a) * 0.035;
        ink.add(new Float32Array([...at(q.p, -dr, -du), ...at(q.p, dr, du)]), 2, { width: 0.06, color: q.col, pressure: 0.95 * fade, seed: q.seed, taper: 0.5, tool: 1, normal: q.down ? [0, 1, 0] : undefined });
      }
      this.petals = this.petals.filter(q => !(q.down && q.age - q.down > 6) && q.age < 40);
      // twinkles about the golden and glowing flowers, and over the fairy ring
      const twinkle = (c, size, seed, col) => {
        const s2 = size * (0.5 + 0.5 * Math.sin(step * 7 + seed));
        chalk.add(new Float32Array([...at(c, -s2, 0), ...at(c, s2, 0)]), 2, { width: 0.025, color: col, pressure: 0.95, seed, taper: 0.9 });
        chalk.add(new Float32Array([...at(c, 0, -s2 * 1.3), ...at(c, 0, s2 * 1.3)]), 2, { width: 0.025, color: col, pressure: 0.95, seed: seed + 1, taper: 0.9 });
      };
      const beat = Math.floor(step * 2.5);
      this.glow.forEach((h, i) => {
        if (hash2(beat, i, 11) > 0.45) return;
        const a = hash2(beat, i, 12) * Math.PI * 2, d = h.r * (0.6 + hash2(beat, i, 13) * 0.6);
        twinkle(at(h.p, Math.cos(a) * d, Math.sin(a) * d * 0.8 + h.r * 0.2), 0.07, i * 7.1, h.golden ? [1, 0.95, 0.7] : [1, 1, 1]);
      });
      this.spots.forEach(([x, z], i) => {
        for (let j = 0; j < 4; j++) {
          if (hash2(beat, i * 9 + j, 14) > 0.6) continue;
          const a = hash2(beat, i * 9 + j, 15) * Math.PI * 2, d = 0.4 + hash2(beat, i * 9 + j, 16) * 1.6;
          twinkle([x + Math.cos(a) * d, 0.5 + hash2(beat, i * 9 + j, 17) * 1.4, z + Math.sin(a) * d], 0.08, i * 13 + j, [1, 0.97, 0.8]);
        }
      });
      // now and then a few birds fly over, high up
      this.nextFlock -= dt;
      if (!this.flock && this.nextFlock <= 0) {
        const a = Math.random() * Math.PI * 2, e = this.extent + 12, n = 3 + ((Math.random() * 3) | 0);
        const from = [Math.cos(a) * e, Math.sin(a) * e], to = [-Math.cos(a + 0.4) * e, -Math.sin(a + 0.4) * e];
        this.flock = { from, to, t: 0, dur: Math.hypot(to[0] - from[0], to[1] - from[1]) / 5, y: 10 + Math.random() * 3, birds: Array.from({ length: n }, (_, i) => ({ dx: (i ? (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.9 : 0), back: Math.ceil(i / 2) * 1.1, ph: Math.random() * 6, dy: (Math.random() - 0.5) * 0.6 })) };
      }
      if (this.flock) {
        const F = this.flock;
        F.t += dt;
        const k = F.t / F.dur;
        if (k >= 1) { this.flock = null; this.nextFlock = 18 + Math.random() * 22; }
        else {
          const dx = F.to[0] - F.from[0], dz = F.to[1] - F.from[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
          for (const b of F.birds) {
            const cx = F.from[0] + dx * k - ux * b.back - uz * b.dx, cz = F.from[1] + dz * k - uz * b.back + ux * b.dx;
            const c = [cx, F.y + b.dy, cz], flap = Math.sin(t * 9 + b.ph) * 0.14;
            ink.add(new Float32Array([...at(c, -0.42, flap), ...at(c, -0.2, 0.1), ...at(c, 0, 0)]), 3, { width: 0.05, color: rgb('graphite'), pressure: 0.9, seed: b.ph, taper: 0.7, tool: 0 });
            ink.add(new Float32Array([...at(c, 0, 0), ...at(c, 0.2, 0.1), ...at(c, 0.42, flap)]), 3, { width: 0.05, color: rgb('graphite'), pressure: 0.9, seed: b.ph + 1, taper: 0.7, tool: 0 });
          }
        }
      }
      for (const bee of this.bees) {
        const h = bee.h, a = step * 2.6 + bee.ph;
        const c = at(h.p, Math.cos(a) * h.r * 0.9, Math.sin(a * 1.3) * h.r * 0.5 + h.r * 0.2);
        ink.add(new Float32Array([...at(c, -0.035, 0), ...at(c, 0.035, 0)]), 2, { width: 0.05, color: rgb('#f2c33a'), pressure: 1, seed: bee.seed, taper: 0.3, tool: 1 });
        ink.add(new Float32Array([...at(c, -0.005, -0.02), ...at(c, 0.005, 0.02)]), 2, { width: 0.016, color: rgb('graphite'), pressure: 1, seed: bee.seed + 1, taper: 0.3, tool: 0 });
        chalk.add(new Float32Array([...at(c, 0, 0.02), ...at(c, (Math.floor(step * 12) % 2 ? 0.03 : -0.03), 0.06)]), 2, { width: 0.03, color: [1, 1, 1], pressure: 0.9, seed: bee.seed + 2, taper: 0.4 });
      }
    }
    ink.flush(); chalk.flush();
  }
}

export { Life };
