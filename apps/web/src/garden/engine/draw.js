import * as THREE from 'three';
import { STYLES, wireStyle } from './styles.js';
import { buildMeshData, lineRuns, buildPatches, toneOf } from './meshdata.js';
import { drawRuns, fillPatch, PICTURE } from './scribble.js';
import { cardMaterial } from './solid.js';

const { styleOf, drawGeometry, solidsFor } = (() => {
// Drawing a model: card for the surfaces, crayon for the colour, pencil for the edges.






const warned = new Set();
function styleOf(name) {
  if (!name) return STYLES.card;
  if (STYLES[name]) return STYLES[name];
  const base = name.replace(/\.\d+$/, '');          // "clay.001" from Blender
  if (STYLES[base]) return STYLES[base];
  const w = wireStyle(base);
  if (w) return (STYLES[base] = w);
  if (!warned.has(name)) { warned.add(name); console.warn('no style for material', name); }
  return STYLES.card;
}

// per-triangle material ids from geometry groups
function matIds(geo) {
  const nt = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  if (!geo.groups || geo.groups.length === 0) return 0;
  const ids = new Uint16Array(nt);
  for (const g of geo.groups) {
    const s = g.start / 3, e = s + g.count / 3;
    for (let t = s; t < e; t++) ids[t] = g.materialIndex;
  }
  return ids;
}

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

// the page for one face of a thing that turns: looking straight at it, with "right" kept level
function surfaceBasis(n) {
  const f = [-n[0], -n[1], -n[2]];
  const r = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : norm(cross([0, 1, 0], n));
  return { r, u: cross(r, f), f };
}
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// geo: BufferGeometry in the space of the set (bake world transforms in first for static things).
// styles: one style, or an array indexed by material id.
// sets: { fill: StrokeSet, line: StrokeSet }.
// ctx: { order0, order1, mode: 'picture' (static, drawn for the camera) | 'surface' (things that turn) }
function drawGeometry(geo, styles, sets, rng, ctx = {}) {
  const pos = geo.attributes.position.array;
  const nor = geo.attributes.normal ? geo.attributes.normal.array : null;
  const idx = geo.index ? geo.index.array : null;
  const list = Array.isArray(styles) ? styles : [styles];
  const md = buildMeshData(pos, idx, nor, list.length > 1 ? matIds(geo) : 0);
  const o0 = ctx.order0 ?? 0, o1 = ctx.order1 ?? 0;
  const oMid = o0 + (o1 - o0) * 0.3;
  const mode = ctx.mode || 'picture';
  const stats = { fills: 0, lines: 0 };

  // pencil first
  const byLine = new Map();
  const noLine = new Set();
  list.forEach((s, i) => { if (!s.line) noLine.add(i); });
  const runs = lineRuns(md, { mode, creaseDeg: ctx.creaseDeg ?? 28, skipMats: noLine.size ? noLine : null });
  for (const run of runs) {
    let s = list[run.mat] || list[0];
    if (!s.line) s = list[run.mat2] || s;
    if (!s.line) continue;
    let l = byLine.get(s.line); if (!l) byLine.set(s.line, l = []);
    l.push(run);
  }
  for (const [lineStyle, rs] of byLine) stats.lines += drawRuns(sets.line, md, rs, lineStyle, rng, { order0: o0, order1: oMid });

  // then the marks. Most go into the room's crayon set; marks that drift (water) and chalk have their own.
  const setFor = layer => layer.chalk ? ((layer.sway && sets.swayChalk) || sets.chalk || sets.fill) : ((layer.sway && sets.sway) || sets.fill);
  if (list.some(s => s.fill)) {
    const patches = buildPatches(md);
    patches.sort((a, b) => b.area - a.area);
    const n = patches.length;
    patches.forEach((patch, pi) => {
      const s = list[patch.mat] || list[0];
      if (!s.fill) return;
      const layers = Array.isArray(s.fill) ? s.fill : [s.fill];
      const a = oMid + (o1 - oMid) * (pi / n), b = oMid + (o1 - oMid) * Math.min(1, (pi + 1.5) / n);
      if (mode === 'picture') {
        const tone = toneOf(patch.n);
        for (const layer of layers) {
          if (layer.tones && !layer.tones.includes(tone)) continue;
          const st = layer.byTone ? { ...layer, ...layer.byTone[tone] } : layer;
          stats.fills += fillPatch(setFor(layer), md, patch, st, rng, { order0: a, order1: b, basis: PICTURE });
        }
      } else {
        // one page per face (or per side, for round things)
        const parts = [];
        if (patch.flat) parts.push({ tris: patch.tris, n: patch.n, flat: true });
        else {
          const groups = AXES.map(() => []);
          for (const t of patch.tris) {
            let best = 0, bd = -2;
            for (let k = 0; k < 6; k++) { const d = md.TN[t * 3] * AXES[k][0] + md.TN[t * 3 + 1] * AXES[k][1] + md.TN[t * 3 + 2] * AXES[k][2]; if (d > bd) { bd = d; best = k; } }
            groups[best].push(t);
          }
          groups.forEach((tris, k) => { if (tris.length) parts.push({ tris, n: AXES[k], flat: false }); });
        }
        for (const part of parts) {
          const tone = part.n[1] > 0.6 ? 0 : 1;
          for (const layer of layers) {
            if (layer.tones && !layer.tones.includes(tone)) continue;
            const st = layer.byTone ? { ...layer, ...layer.byTone[tone] } : layer;
            stats.fills += fillPatch(setFor(layer), md, part, st, rng, { order0: a, order1: b, basis: surfaceBasis(part.n) });
          }
        }
      }
    });
  }
  return stats;
}

// The opaque card for a geometry with several materials: returns a mesh to add to the scene.
const hidden = new THREE.MeshBasicMaterial({ visible: false });
function solidsFor(geo, styles) {
  const list = Array.isArray(styles) ? styles : [styles];
  const mats = list.map(s => s.solid ? cardMaterial(s.solid) : null);
  if (list.length === 1) {
    if (!mats[0]) return null;
    return new THREE.Mesh(geo, mats[0]);
  }
  return new THREE.Mesh(geo, mats.map(m => m || hidden));
}

return { styleOf, drawGeometry, solidsFor };
})();

export { styleOf, drawGeometry };
