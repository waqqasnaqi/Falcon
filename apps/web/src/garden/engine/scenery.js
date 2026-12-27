import { cyl, cone, merge, ball, slabShape, boxC, clamp, box, gable, STEM_GREEN, LEAF_GREEN, hash2 } from './kit.js';
import { rgb } from './palette.js';
import { Sheet } from './sheet.js';
import { VIEW_R, VIEW_U } from './shared.js';
import { LOT, PATH_W, lotCentre } from './plot.js';
import { RNG } from './rng.js';
import { drawFlower } from './flowers.js';
import { registerStyles, colored } from './styles.js';

// =====================================================================================================
// The island the garden grows on: a thick slab of earth with a lawn on top, sandy paths between the lots, a
// cobbled plaza with the thank-you stand in the middle, meadow wherever nobody has a plot yet, and all round the
// plots a ring of countryside: woods, an orchard, ponds, a picnic, beehives, a shed with a doghouse, a well and a
// fairy ring. Grasses, reeds and wildflowers go in a sheet of their own that bends in the wind. Everything that
// stands on the ground is noted, so the animals know where they can walk. Drawn once for each layout.
// =====================================================================================================
const ISLAND_DEPTH = 1.8;

// Trees: a trunk that tapers and forks, under a crown of overlapping clumps of leaves (or tiers of a pine, or the
// tall plume of a poplar, or the light, broken crown of a birch). They are drawn in a sheet of their own that
// bends a little in the wind, so the crowns sway.
function tree(S, kind, x, z, s, rng) {
  const ry = rng.f() * 6.28;
  if (kind === 'pine') {
    S.addStatic(cyl(0.17 * s, 1.2 * s, { x, z }, 7, 0.1 * s), 'bark');
    const tiers = [];
    for (let i = 0; i < 4; i++) {
      const t = i / 3;
      tiers.push(cone((1.38 - 0.8 * t) * s, (1.55 - 0.3 * t) * s, { x: x + (rng.f() - 0.5) * 0.1 * s, y: (0.62 + t * 1.95) * s, z: z + (rng.f() - 0.5) * 0.1 * s, ry: ry + i }, 11));
    }
    S.addStatic(merge(tiers), 'pine');
    return;
  }
  if (kind === 'poplar') {
    S.addStatic(cyl(0.13 * s, 1.4 * s, { x, z }, 7, 0.09 * s), 'bark');
    S.addStatic(merge([ball(0.95 * s, { x, y: 3.0 * s, z, sy: 2.0 }, 12, 9), ball(0.6 * s, { x: x + 0.35 * s, y: 2.2 * s, z: z + 0.3 * s, sy: 1.4 }, 10, 7)]), 'canopyLight');
    return;
  }
  if (kind === 'birch') {
    S.addStatic(cyl(0.11 * s, 2.6 * s, { x, z }, 7, 0.07 * s), 'birch');
    S.addStatic(cyl(0.05 * s, 0.9 * s, { x: x + 0.08 * s, y: 1.7 * s, z, rz: -0.7, ry }, 6, 0.03 * s), 'birch');
    const cl = [];
    for (let i = 0; i < 4; i++) { const a = ry + i * 1.7; cl.push(ball((0.55 + rng.f() * 0.2) * s, { x: x + Math.cos(a) * 0.55 * s, y: (2.5 + rng.f() * 0.9) * s, z: z + Math.sin(a) * 0.55 * s, sy: 0.85 }, 10, 7)); }
    S.addStatic(merge(cl), 'canopyLight');
    return;
  }
  // round, blossom and fruit trees: a forked trunk under clumps of leaves
  S.addStatic(merge([
    cyl(0.21 * s, 1.95 * s, { x, z }, 8, 0.13 * s),
    cyl(0.08 * s, 1.0 * s, { x: x + Math.cos(ry) * 0.08 * s, y: 1.45 * s, z: z + Math.sin(ry) * 0.08 * s, rz: 0.75, ry }, 6, 0.04 * s),
    cyl(0.07 * s, 0.9 * s, { x: x - Math.cos(ry) * 0.06 * s, y: 1.6 * s, z: z - Math.sin(ry) * 0.06 * s, rz: -0.7, ry }, 6, 0.04 * s),
  ]), 'bark');
  const clumps = [ball(1.0 * s, { x, y: 2.8 * s, z, sy: 0.88 }, 12, 9), ball(0.72 * s, { x: x + 0.15 * s, y: 3.45 * s, z: z - 0.1 * s, sy: 0.9 }, 11, 8)];
  const n = 3 + rng.int(2);
  for (let i = 0; i < n; i++) {
    const a = ry + i / n * 6.28 + rng.f() * 0.5, d = (0.7 + rng.f() * 0.25) * s;
    clumps.push(ball((0.55 + rng.f() * 0.22) * s, { x: x + Math.cos(a) * d, y: (2.35 + rng.f() * 0.7) * s, z: z + Math.sin(a) * d, sy: 0.85 }, 10, 7));
  }
  S.addStatic(merge(clumps), kind === 'blossom' ? 'blossom' : 'canopy');
  // fruit and blossom on the side that faces us
  const front = (k, r0) => { for (let i = 0; i < k; i++) { const a = -0.8 + rng.f() * 1.6 + Math.PI / 4, b = 0.5 + rng.f() * 1.0; const d = r0 * s; out(x + Math.cos(a) * d * Math.sin(b), 2.75 * s + Math.cos(b) * d * 0.8, z + Math.sin(a) * d * Math.sin(b)); } };
  let out;
  if (kind === 'fruit') {
    const fruit = [];
    out = (px, py, pz) => fruit.push(ball(0.11 * s, { x: px, y: py, z: pz }, 8, 6));
    front(8, 1.05);
    S.addStatic(merge(fruit), rng.chance(0.3) ? 'mustard' : 'red');
  } else if (kind === 'blossom') {
    out = (px, py, pz) => S.stroke('crayon', [px - 0.03, py, pz + 0.03, px + 0.03, py + 0.01, pz - 0.03], { width: 0.09, color: rgb(rng.chance(0.5) ? '#ffffff' : '#f7c4d2'), pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.6, order1: 0.9 });
    front(14, 1.08);
  }
}
const bush = (x, z, r = 0.55) => ball(r, { x, y: r * 0.7, z, sy: 0.8 }, 10, 6);

// The middle of every island is its team's square: cobbles round a great tree (drawn in a sheet of its own, see
// buildCentre), lamps strung with bunting, benches facing the tree, and a post box for thank-yous.
function teamSquare(S, x, z, block) {
  const disc = [];
  for (let i = 0; i < 40; i++) { const t = i / 40 * Math.PI * 2; disc.push([x + Math.cos(t) * SQUARE_R, z + Math.sin(t) * SQUARE_R]); }
  S.addStatic(slabShape(disc, 0.02, 0.05), 'cobble', { order: [0.1, 0.4] });
  for (const [dx, dz] of SQUARE_LAMPS) { lamp(S, x + dx, z + dz); block(x + dx, z + dz, 0.3); }
  bench(S, x + 4.4, z - 0.5, Math.PI / 2); block(x + 4.4, z - 0.5, 1.05);
  bench(S, x - 0.5, z + 4.4, 0); block(x - 0.5, z + 4.4, 1.05);
  postbox(S, x + 2.3, z + 4.1); block(x + 2.3, z + 4.1, 0.45);
  const pots = [];
  for (const [dx, dz] of [[4.7, 2.2], [-4.3, -2.6], [-2.6, -4.3]]) { pots.push(cyl(0.32, 0.5, { x: x + dx, z: z + dz }, 10, 0.38)); block(x + dx, z + dz, 0.45); }
  S.addStatic(merge(pots), 'pot');
  block(x, z, 2.1);
}
const SQUARE_R = 5.7;
const SQUARE_LAMPS = [[3.4, 3.4], [-3.4, 3.4], [3.4, -3.4], [-3.4, -3.4]];
function postbox(S, x, z) {
  S.addStatic(cyl(0.26, 1.05, { x, z }, 14), 'red');
  S.addStatic(ball(0.27, { x, y: 1.05, z, sy: 0.55 }, 14, 7), 'red');
  S.addStatic(boxC(0.3, 0.05, 0.04, { x: x + 0.19, y: 0.86, z: z + 0.19, ry: Math.PI / 4 }), 'graphite');
}

// The team's tree, in the middle of the square: it grows with the thanks the team gets this month, a blossom in the
// team's colour for each one, with lanterns in its branches and bunting from the lamps. Rebuilt when the count moves.
function buildCentre(colour, thanks, seed) {
  const T = new Sheet('centre:' + seed + ':' + thanks, { capacity: 8192, sway: { base: 0, amp: 0.2 } });
  const rng = T.rng, g = 0.92 + 0.28 * Math.min(1, thanks / 60), hex = colour;
  T.addStatic(merge([cyl(0.6 * g, 3.4 * g, {}, 12, 0.36 * g), cyl(0.95 * g, 0.45, {}, 12, 0.6 * g)]), 'bark');
  const limbs = [];
  for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; limbs.push(cyl(0.2 * g, 1.9 * g, { x: Math.cos(a) * 0.15, y: 2.7 * g, z: Math.sin(a) * 0.15, rz: 0.75, ry: a }, 8, 0.1 * g)); }
  T.addStatic(merge(limbs), 'bark');
  const clumps = [ball(2.3 * g, { y: 5.7 * g, sy: 0.82 }, 16, 11), ball(1.5 * g, { y: 7.0 * g, x: -0.3, z: 0.2, sy: 0.85 }, 14, 10)];
  for (let i = 0; i < 7; i++) { const a = i / 7 * 6.28 + 0.3; clumps.push(ball((1.25 + rng.f() * 0.45) * g, { x: Math.cos(a) * 2.0 * g, y: (4.9 + rng.f() * 0.9) * g, z: Math.sin(a) * 2.0 * g, sy: 0.85 }, 12, 8)); }
  T.addStatic(merge(clumps), 'canopy');
  // a blossom in the team's colour for every thank-you this month, on the side of the tree we see
  const n = clamp(12 + thanks, 12, 160), col = rgb(hex), light = rgb(mixHex(hex, '#ffffff', 0.45));
  for (let i = 0; i < n; i++) {
    const a = Math.PI / 4 + (rng.f() - 0.5) * 2.3, b = 0.35 + rng.f() * 1.15, d = (2.35 + rng.f() * 0.5) * g;
    const px = Math.cos(a) * d * Math.sin(b), py = 5.6 * g + Math.cos(b) * d * 0.85, pz = Math.sin(a) * d * Math.sin(b);
    T.stroke('crayon', [px - 0.05, py, pz + 0.05, px + 0.05, py + 0.02, pz - 0.05], { width: 0.16, color: i % 4 ? col : light, pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.6, order1: 0.95 });
  }
  // lanterns hanging in the branches
  for (let i = 0; i < 7; i++) {
    const a = Math.PI / 4 + (i - 3) * 0.42, px = Math.cos(a) * 2.6 * g, pz = Math.sin(a) * 2.6 * g, top = 4.3 * g + (i % 2) * 0.25, y = top - 0.55;
    T.stroke('pencil', [px, top, pz, px, y + 0.17, pz], { width: 0.02, color: rgb('graphite'), pressure: 0.9, seed: i, taper: 0.2, order0: 0.5, order1: 0.7 });
    T.addStatic(ball(0.17, { x: px, y, z: pz, sy: 1.15 }, 10, 7), { solid: { color: hex, shade: 0, fill: 0.96, lit: 0.95, deep: 0.1, flat: 0 }, fill: null, line: { color: 'graphite', width: 0.05, pressure: 0.9, over: 0, overSd: 0.01, again: 0 } });
  }
  // bunting from each lamp to the tree, little flags in the team's colour and cream
  for (const [lx, lz] of SQUARE_LAMPS) {
    const ex = lx * 0.45, ez = lz * 0.45, ey = 4.0 * g, k = 10;
    const pts = [];
    for (let i = 0; i <= k; i++) { const t = i / k; pts.push(lx + (ex - lx) * t, 3.15 + (ey - 3.15) * t - Math.sin(t * Math.PI) * 0.5, lz + (ez - lz) * t); }
    T.stroke('pencil', pts, { width: 0.02, color: rgb('graphite'), pressure: 0.85, seed: lx * 3 + lz, taper: 0.1, order0: 0.5, order1: 0.8 });
    for (let i = 1; i < k; i++) {
      const j = i * 3, P = [pts[j], pts[j + 1] - 0.01, pts[j + 2]], w = 0.15, h = 0.24;
      const A = [P[0] - VIEW_R.x * w, P[1], P[2] - VIEW_R.z * w], B = [P[0] - VIEW_U.x * h, P[1] - VIEW_U.y * h, P[2] - VIEW_U.z * h], C = [P[0] + VIEW_R.x * w, P[1], P[2] + VIEW_R.z * w];
      T.tris([...A, ...B, ...C], rgb(i % 2 ? hex : '#fff4d8'));
    }
  }
  // the bench round the trunk
  const seats = [];
  for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; seats.push(box(0.8, 0.42, 0.34, { x: Math.cos(a) * 1.45, z: Math.sin(a) * 1.45, ry: -a + Math.PI / 2 })); }
  T.addStatic(merge(seats), 'plank');
  return T.finish();
}
const mixHex = (a, b, t) => { const A = rgb(a), B = rgb(b); return '#' + [0, 1, 2].map(i => Math.round((A[i] + (B[i] - A[i]) * t) * 255).toString(16).padStart(2, '0')).join(''); };

function bench(S, x, z, ry) {
  const ax = Math.abs(Math.sin(ry)) > 0.5;
  S.addStatic(merge([
    box(1.8, 0.08, 0.5, { x, y: 0.45, z, ry }),
    boxC(1.8, 0.45, 0.07, { x: x - (ax ? 0.24 : 0), y: 0.8, z: z - (ax ? 0 : 0.24), ry }),
  ]), 'wood');
  S.addStatic(merge([box(0.08, 0.45, 0.45, { x: x - (ax ? 0 : 0.8), z: z - (ax ? 0.8 : 0), ry }), box(0.08, 0.45, 0.45, { x: x + (ax ? 0 : 0.8), z: z + (ax ? 0.8 : 0), ry })]), 'graphite');
}
function lamp(S, x, z) {
  S.addStatic(cyl(0.06, 3.2, { x, z }, 6), 'graphite');
  S.addStatic(ball(0.22, { x, y: 3.3, z }, 8, 6), 'butter');
}
function pond(S, P, x, z, a, b, rng, out) {
  const pts = [];
  for (let i = 0; i < 28; i++) { const t = i / 28 * Math.PI * 2, k = 0.86 + 0.14 * Math.sin(t * 3 + 1) + 0.06 * Math.sin(t * 5); pts.push([x + Math.cos(t) * a * k, z + Math.sin(t) * b * k]); }
  S.addStatic(slabShape(pts, 0.02, 0.04), 'water');
  const stones = [];
  for (let i = 0; i < 28; i += 2) { const [px, pz] = pts[i]; stones.push(ball(0.2 + rng.f() * 0.12, { x: x + (px - x) * 1.05, y: 0.06, z: z + (pz - z) * 1.05, sy: 0.6 }, 8, 5)); }
  S.addStatic(merge(stones), 'stone');
  for (let i = 0; i < 3 + (a > 2.8 ? 2 : 0); i++) S.addStatic(cyl(0.28, 0.03, { x: x + (rng.f() - 0.5) * a * 0.9, y: 0.07, z: z + (rng.f() - 0.5) * b * 0.9 }, 10), 'olive');
  // reeds at the back of the pond, where they hide nothing
  for (let i = 0; i < 9; i++) { const [px, pz] = pts[(i + 17) % 28]; reed(P, x + (px - x) * 1.12, z + (pz - z) * 1.12, 1.0 + rng.f() * 0.6, rng); }
  for (let i = 0; i < 4; i++) { const [px, pz] = pts[(i * 7 + 3) % 28]; grassClump(P, x + (px - x) * 1.18, z + (pz - z) * 1.18, 0.45, rng); }
  if (out) out.ponds.push({ x, z, a, b });
}
function beehives(S, x, z, rng) {
  for (let i = 0; i < 3; i++) {
    const hx = x + i * 1.3, hz = z + (i % 2) * 0.5;
    S.addStatic(box(0.9, 0.35, 0.7, { x: hx, z: hz }), 'graphite');
    const tiers = 2 + (i % 2);
    for (let k = 0; k < tiers; k++) S.addStatic(box(0.8, 0.45, 0.62, { x: hx, y: 0.35 + k * 0.45, z: hz }), rng.pick(['butter', 'mustard', 'wood', 'card']));
    S.addStatic(gable(hx, hz, 0.8, 0.62, 0.35 + tiers * 0.45, 0.28, 'z', 0.08), 'card');
  }
}

// ------------------------------------------------------------------------------------------ small plants that sway
// drawn straight in pencil and crayon, standing up in the picture like the flowers in the beds
const GRASS = ['#7fa452', '#93b863', '#6d9443', '#a3c06a'];
const WILD_HEX = ['#f6f1e4', '#ffd640', '#ee3a2b', '#4b80e6', '#b590ec', '#f79cb3', '#ff9e1c', '#ffffff'];
const sideOf = (x, y, z, r) => [x + VIEW_R.x * r, y, z + VIEW_R.z * r];
function grassClump(P, x, z, h, rng) {
  const n = 4 + rng.int(3);
  for (let i = 0; i < n; i++) {
    const lean = (i / (n - 1) - 0.5) * 0.5 + (rng.f() - 0.5) * 0.12, hh = h * (0.6 + rng.f() * 0.5);
    P.stroke('crayon', [...sideOf(x, 0, z, lean * 0.15), ...sideOf(x, hh * 0.55, z, lean * 0.55), ...sideOf(x, hh, z, lean)], { width: 0.045, color: rgb(rng.pick(GRASS)), pressure: 0.85, seed: rng.f() * 1000, taper: 1, order0: 0.4, order1: 0.8 });
  }
}
function reed(P, x, z, h, rng) {
  const lean = (rng.f() - 0.5) * 0.25;
  P.stroke('pencil', [x, 0, z, ...sideOf(x, h * 0.6, z, lean * 0.4), ...sideOf(x, h, z, lean)], { width: 0.03, color: rgb('moss'), pressure: 0.9, seed: rng.f() * 1000, taper: 0.8, order0: 0.4, order1: 0.8 });
  P.stroke('crayon', [...sideOf(x, h * 0.78, z, lean * 0.78), ...sideOf(x, h * 0.93, z, lean * 0.93)], { width: 0.075, color: rgb('#7a4a2a'), pressure: 1, seed: rng.f() * 1000, taper: 0.4, order0: 0.6, order1: 0.9 });
  P.stroke('crayon', [...sideOf(x, h * 0.3, z, lean * 0.3), ...sideOf(x, h * 0.62, z, lean * 0.3 + 0.16)], { width: 0.035, color: rgb(GRASS[2]), pressure: 0.85, seed: rng.f() * 1000, taper: 1, order0: 0.5, order1: 0.8 });
}
function wildflower(P, x, z, h, hex, rng) {
  const lean = (rng.f() - 0.5) * 0.18;
  P.stroke('pencil', [x, 0, z, ...sideOf(x, h * 0.55, z, lean * 0.4), ...sideOf(x, h, z, lean)], { width: 0.022, color: rgb(STEM_GREEN), pressure: 0.85, seed: rng.f() * 1000, taper: 0.7, order0: 0.4, order1: 0.7 });
  if (rng.chance(0.5)) P.stroke('crayon', [...sideOf(x, h * 0.3, z, lean * 0.3), ...sideOf(x, h * 0.42, z, lean * 0.3 + 0.09)], { width: 0.04, color: rgb(LEAF_GREEN), pressure: 0.9, seed: rng.f() * 1000, taper: 1, order0: 0.5, order1: 0.7 });
  const [hx, hy, hz] = sideOf(x, h, z, lean);
  const w = 0.07 + rng.f() * 0.05;
  P.stroke('crayon', [...sideOf(hx, hy, hz, -w * 0.4), ...sideOf(hx, hy + 0.012, hz, w * 0.4)], { width: w, color: rgb(hex), pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.7, order1: 0.95 });
  if (hex === '#f6f1e4' || hex === '#ffffff') P.stroke('crayon', [...sideOf(hx, hy, hz, -0.012), ...sideOf(hx, hy + 0.004, hz, 0.012)], { width: 0.035, color: rgb('#ffc928'), pressure: 1, seed: rng.f() * 1000, taper: 0.3, order0: 0.9, order1: 1 });
}
function fern(P, x, z, rng) {
  for (let i = 0; i < 5; i++) {
    const lean = (i / 4 - 0.5) * 0.9, h = 0.45 + rng.f() * 0.2;
    const pts = [];
    for (let k = 0; k <= 4; k++) { const t = k / 4; pts.push(...sideOf(x, h * Math.sin(t * 1.4) / Math.sin(1.4), z, lean * t * t)); }
    P.stroke('crayon', pts, { width: 0.06, color: rgb(rng.pick(['#5f8a3c', '#6f9a46'])), pressure: 0.9, seed: rng.f() * 1000, taper: 1, order0: 0.4, order1: 0.8 });
  }
}

// ------------------------------------------------------------------------------------------ the countryside
function mushroom(S, x, z, s, cap = 'red') {
  S.addStatic(cyl(0.05 * s, 0.2 * s, { x, z }, 8, 0.04 * s), 'card');
  S.addStatic(ball(0.13 * s, { x, y: 0.2 * s, z, sy: 0.62 }, 10, 6), cap);
}
function boulder(S, x, z, r, rng) { S.addStatic(ball(r, { x, y: r * 0.35, z, sy: 0.72, ry: rng.f() * 3 }, 9, 6), 'stone'); }
function shed(S, x, z) {
  S.addStatic(box(2.6, 1.9, 2.0, { x, z }), 'oat');
  S.addStatic(gable(x, z, 2.6, 2.0, 1.9, 0.95, 'x', 0.25), 'brick');
  S.addStatic(boxC(0.8, 1.4, 0.05, { x: x + 0.4, y: 0.7, z: z + 1.02 }), 'bay');
  S.addStatic(boxC(0.6, 0.5, 0.05, { x: x - 0.7, y: 1.2, z: z + 1.02 }), 'mist');
}
function doghouse(S, x, z) {
  S.addStatic(box(1.0, 0.7, 1.1, { x, z }), 'clay');
  S.addStatic(gable(x, z, 1.0, 1.1, 0.7, 0.5, 'z', 0.12), 'graphite');
  S.addStatic(boxC(0.42, 0.48, 0.04, { x: x + 0.51, y: 0.24, z, ry: Math.PI / 2 }), 'graphite');
  S.addStatic(cyl(0.16, 0.08, { x: x + 0.95, z: z + 0.45 }, 12, 0.18), 'sky');
}
function well(S, x, z) {
  S.addStatic(cyl(0.75, 0.7, { x, z }, 16), 'stone');
  S.addStatic(cyl(0.6, 0.02, { x, y: 0.66, z }, 16), 'water');
  S.addStatic(merge([cyl(0.06, 1.75, { x: x - 0.72, z }, 6), cyl(0.06, 1.75, { x: x + 0.72, z }, 6)]), 'wood');
  S.addStatic(gable(x, z, 1.9, 1.3, 1.7, 0.6, 'z', 0.1), 'brick');
  S.addStatic(cyl(0.12, 0.2, { x: x + 0.15, y: 0.72, z: z + 0.25 }, 10, 0.14), 'wood');
}
function picnic(S, x, z, rng) {
  S.addStatic(box(2.4, 0.03, 1.8, { x, y: 0.0, z }), 'card');
  const checks = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2 === 0) checks.push(box(0.36, 0.012, 0.4, { x: x - 1.02 + i * 0.4, y: 0.03, z: z - 0.65 + j * 0.43 }));
  S.addStatic(merge(checks), 'red');
  S.addStatic(box(0.6, 0.34, 0.4, { x: x + 0.55, y: 0.04, z: z - 0.3 }), 'wood');
  S.addWire([[x + 0.3, 0.38, z - 0.3], [x + 0.4, 0.62, z - 0.3], [x + 0.7, 0.62, z - 0.3], [x + 0.8, 0.38, z - 0.3]], 'crayon_kraft_thin');
  S.addStatic(ball(0.26, { x: x - 0.6, y: 0.1, z: z + 0.3, sy: 0.35 }, 10, 6), 'mustard');
  S.addStatic(ball(0.24, { x: x - 0.2, y: 0.1, z: z + 0.5, sy: 0.35 }, 10, 6), 'sky');
  for (let i = 0; i < 3; i++) S.addStatic(ball(0.08, { x: x + 0.1 + i * 0.18, y: 0.08, z: z + 0.15 + (i % 2) * 0.1 }, 8, 6), i % 2 ? 'mustard' : 'red');
}

// lots: [{ a, b, kind: 'plaza' | 'plot' | 'meadow' | 'wild', pond, feature }]
function buildScenery(ring, wild, lots, seed = 'garden') {
  const S = new Sheet('island:' + ring + ':' + wild + ':' + seed, { capacity: 65536 });
  const P = new Sheet('plants:' + ring + ':' + wild + ':' + seed, { capacity: 8192, sway: { base: 0, amp: 2.4 } });
  const Tr = new Sheet('trees:' + ring + ':' + wild + ':' + seed, { capacity: 32768, sway: { base: 0, amp: 0.32 } });
  const rng = S.rng;
  const half = (wild + 0.5) * LOT + 2.0, rr = Math.min(9.5, LOT * 0.85);
  // what stands on the ground, for the animals: circles [x, z, r], and the ponds
  const out = { circles: [], ponds: [], fairies: [], half, rr };
  const block = (x, z, r) => out.circles.push([x, z, r]);
  // the island: a rounded slab of earth with a lawn on top
  const pts = [];
  for (let q = 0; q < 4; q++) {
    const cx = (q === 0 || q === 3 ? 1 : -1) * (half - rr), cz = (q < 2 ? 1 : -1) * (half - rr);
    for (let i = 0; i <= 8; i++) {
      const t = q * Math.PI / 2 + i / 8 * Math.PI / 2;
      const wob = 1 + (hash2(q, i, 5) - 0.5) * 0.05;
      pts.push([cx + Math.cos(t) * rr * wob, cz + Math.sin(t) * rr * wob]);
    }
  }
  S.addStatic(slabShape(pts, -ISLAND_DEPTH, ISLAND_DEPTH), ['meadow', 'cutEarth'], { order: [0, 0.3], creaseDeg: 50 });
  const inside = (x, z, m) => {
    const qx = Math.abs(x) - (half - rr), qz = Math.abs(z) - (half - rr);
    if (qx <= 0 || qz <= 0) return Math.abs(x) <= half - m && Math.abs(z) <= half - m;
    return Math.hypot(qx, qz) <= rr - m;
  };
  out.inside = inside;
  // paths along every lot edge among the plots, and earth tracks on out across the countryside
  const paths = [], tracks = [], span = (ring + 0.5) * LOT, P2 = PATH_W / 2;
  for (let k = -ring; k <= ring + 1; k++) {
    const c = (k - 0.5) * LOT;
    paths.push(box(2 * span + PATH_W, 0.03, PATH_W, { z: c }), box(PATH_W, 0.03, 2 * span + PATH_W, { x: c }));
    if (wild > ring) {
      // as far as the coast lets it go, less a little
      let end = span;
      while (end < half && inside(end + 0.5, c, 1.6) && inside(c, end + 0.5, 1.6)) end += 0.5;
      const len = end - span - P2;
      if (len > 1) for (const sgn of [1, -1]) {
        const mid = sgn * (span + P2 + len / 2);
        tracks.push(box(len, 0.025, TRACK_W, { x: mid, z: c }), box(TRACK_W, 0.025, len, { x: c, z: mid }));
      }
    }
  }
  S.addStatic(merge(paths), 'gravel', { order: [0.05, 0.35] });
  if (tracks.length) S.addStatic(merge(tracks), 'track', { order: [0.05, 0.35] });
  // tall grass all along the coast
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % pts.length];
    const L = Math.hypot(bx - ax, bz - az), n = Math.floor(L / 3.2);
    for (let k = 0; k < n; k++) {
      const t = (k + rng.f()) / n, px = ax + (bx - ax) * t, pz = az + (bz - az) * t, l = Math.hypot(px, pz) || 1;
      if (rng.chance(0.75)) grassClump(P, px - px / l * 0.9, pz - pz / l * 0.9, 0.5 + rng.f() * 0.3, rng);
    }
  }
  for (const lot of lots) {
    const [x, z] = lotCentre(lot.a, lot.b);
    const r = new RNG('lot:' + lot.a + ',' + lot.b);
    if (lot.kind === 'plaza') { teamSquare(S, x, z, block); continue; }
    if (lot.kind !== 'meadow' && lot.kind !== 'wild') continue;
    // everything here has a footprint, and nothing is put where it would touch something else, or the sea
    const room = LOT / 2 - PATH_W / 2 - 0.25;
    const taken = [];
    const free = (u, v, q) => Math.abs(u - x) <= room - q && Math.abs(v - z) <= room - q && inside(u, v, q + 0.8) && taken.every(([a, b, t]) => Math.hypot(a - u, b - v) >= t + q);
    const take = (u, v, q, walk = q) => { taken.push([u, v, q]); if (walk > 0) block(u, v, walk); };
    const spot = (q, tries = 60, near = null) => {
      for (let k = 0; k < tries; k++) {
        const u = near ? near[0] + (r.f() - 0.5) * near[2] * 2 : x - room + r.f() * room * 2, v = near ? near[1] + (r.f() - 0.5) * near[2] * 2 : z - room + r.f() * room * 2;
        if (free(u, v, q)) return [u, v];
      }
      return null;
    };
    const trees = (n, kinds) => {
      for (let k = 0, made = 0; k < 90 && made < n; k++) {
        const s2 = r.range(0.85, 1.15), q = 1.3 * s2, at = spot(q, 1);
        if (!at) continue;
        const kind = r.pick(kinds);
        tree(Tr, kind, at[0], at[1], s2, r);
        take(at[0], at[1], q, kind === 'pine' ? 1.3 * s2 : 0.5 * s2);
        made++;
      }
    };
    const bushes = n => {
      const bs = [];
      for (let k = 0; k < 40 && bs.length < n; k++) {
        const rb = r.range(0.45, 0.62), at = spot(rb + 0.1, 1);
        if (!at) continue;
        bs.push(bush(at[0], at[1], rb));
        take(at[0], at[1], rb + 0.1, rb + 0.15);
      }
      if (bs.length) S.addStatic(merge(bs), 'foliage');
    };
    const meadowFlowers = (n, cols, hMin = 0.3, hMax = 0.6) => {
      for (let k = 0; k < n; k++) {
        const at = spot(0.15, 8);
        if (!at) continue;
        const hex = r.pick(cols);
        for (let j = 0, m = 2 + r.int(4); j < m; j++) wildflower(P, at[0] + (r.f() - 0.5) * 0.8, at[1] + (r.f() - 0.5) * 0.8, r.range(hMin, hMax), hex, r);
      }
    };
    const grass = n => { for (let k = 0; k < n; k++) { const at = spot(0.2, 6); if (at) grassClump(P, at[0], at[1], 0.4 + r.f() * 0.3, r); } };
    if (lot.kind === 'meadow') {
      if (lot.pond) { pond(S, P, x + 0.4, z - 0.3, 2.5, 1.8, r, out); take(x + 0.4, z - 0.3, 2.85, 0); }
      trees(lot.pond ? 1 : 1 + r.int(2), ['round', 'round', 'blossom', 'pine', 'fruit', 'birch', 'poplar']);
      bushes(2);
      meadowFlowers(4, WILD_HEX);
      grass(6);
      continue;
    }
    // the countryside
    const f = lot.feature;
    if (f === 'pond') {
      pond(S, P, x, z + 0.2, 3.4, 2.6, r, out); take(x, z + 0.2, 3.9, 0);
      trees(1, ['round', 'blossom']); bushes(2); grass(8);
    } else if (f === 'woods') {
      trees(4 + r.int(3), ['pine', 'pine', 'pine', 'round', 'birch', 'poplar']);
      const lg = spot(1.0, 30);
      if (lg) { S.addStatic(cyl(0.22, 1.8, { rz: Math.PI / 2, ry: r.f() * 3, x: lg[0], y: 0.22, z: lg[1] }, 10), 'wood'); take(lg[0], lg[1], 1.0, 1.0); }
      for (let k = 0; k < 5; k++) { const at = spot(0.35, 10); if (at) { fern(P, at[0], at[1], r); take(at[0], at[1], 0.3, 0); } }
      bushes(2);
    } else if (f === 'orchard') {
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const u = x - 1.8 + i * 3.6 + (r.f() - 0.5) * 0.3, v = z - 1.8 + j * 3.6 + (r.f() - 0.5) * 0.3;
        if (!free(u, v, 1.25)) continue;
        tree(Tr, 'fruit', u, v, 0.92, r); take(u, v, 1.25, 0.5);
      }
      const c = spot(0.5, 30);
      if (c) { S.addStatic(box(0.7, 0.4, 0.5, { x: c[0], z: c[1] }), 'wood'); for (let k = 0; k < 5; k++) S.addStatic(ball(0.1, { x: c[0] - 0.2 + (k % 3) * 0.2, y: 0.45, z: c[1] - 0.08 + (k > 2 ? 0.16 : 0) }, 8, 6), 'red'); take(c[0], c[1], 0.6); }
      grass(8); meadowFlowers(3, ['#ffffff', '#f79cb3']);
    } else if (f === 'picnic') {
      tree(Tr, 'round', x - 2.6, z - 2.4, 1.15, r); take(x - 2.6, z - 2.4, 1.5, 0.6);
      picnic(S, x + 0.4, z + 0.4, r); taken.push([x + 0.4, z + 0.4, 1.6]); block(x + 0.95, z + 0.1, 0.45);
      bench(S, x + 3.0, z - 2.2, Math.PI / 2); take(x + 3.0, z - 2.2, 1.1);
      bushes(2); meadowFlowers(5, WILD_HEX); grass(5);
    } else if (f === 'flowers') {
      meadowFlowers(30, WILD_HEX, 0.3, 0.75);
      bench(S, x - 1.5, z - 2.5, 0); take(x - 1.5, z - 2.5, 1.1);
      bushes(2); grass(10);
    } else if (f === 'hives') {
      const hx = x - 2.0, hz = z - 1.5;
      beehives(S, hx, hz, r);
      for (let k = 0; k < 3; k++) take(hx + k * 1.3, hz + (k % 2) * 0.5, 0.75);
      meadowFlowers(16, ['#b590ec', '#7b55dc', '#b590ec', '#ffd640'], 0.35, 0.7);
      bushes(2); grass(6);
    } else if (f === 'shed') {
      shed(S, x - 1.8, z - 1.6); take(x - 1.8, z - 1.6, 1.9); block(x - 1.8, z - 2.4, 1.4); block(x - 1.8, z - 0.8, 1.4);
      doghouse(S, x + 2.0, z + 0.6); take(x + 2.0, z + 0.6, 1.0); out.home = [x + 3.0, z + 1.6];
      const pots = [];
      for (const [dx, dz] of [[-0.5, 0.0], [-3.2, -0.2]]) pots.push(cyl(0.26, 0.42, { x: x + dx, z: z + dz }, 10, 0.32));
      S.addStatic(merge(pots), 'pot');
      for (const [dx, dz] of [[-0.5, 0.0], [-3.2, -0.2]]) take(x + dx, z + dz, 0.4);
      trees(1, ['round', 'fruit']); bushes(2); grass(6); meadowFlowers(4, ['#ee3a2b', '#ffd640']);
    } else if (f === 'well') {
      well(S, x, z); take(x, z, 1.25);
      lamp(S, x + 1.8, z + 1.2); take(x + 1.8, z + 1.2, 0.4);
      trees(1, ['round', 'blossom', 'birch']); bushes(2); grass(6); meadowFlowers(5, WILD_HEX);
    } else if (f === 'fairy') {
      // a ring of starflowers, and magical plants in the middle of it
      const n = 12;
      for (let k = 0; k < n; k++) { const t = k / n * Math.PI * 2; drawFlower(P, { kind: 'starflower', petal: k % 3 ? 'lilac' : 'butter', accent: 'cream', center: 'sun', height: 1, leaves: 'round', variant: k % 3, golden: false }, [x + Math.cos(t) * 1.9, 0, z + Math.sin(t) * 1.9], 4, 'ring' + k); }
      taken.push([x, z, 2.4]);
      for (let k = 0; k < n; k++) { const t = k / n * Math.PI * 2; block(x + Math.cos(t) * 1.9, z + Math.sin(t) * 1.9, 0.3); }
      const glow = [['crystal', 'lilac', 'sky'], ['moonflower', 'cream', 'butter'], ['lantern', 'marigold', 'butter']];
      glow.forEach(([kind, petal, accent], k) => drawFlower(P, { kind, petal, accent, center: 'sun', height: 1.6, leaves: 'round', variant: k, golden: false }, [x + (k - 1) * 0.7, 0, z + (k === 1 ? -0.5 : 0.3)], 4, 'fairy' + k));
      block(x, z, 1.2);
      out.fairies.push([x, z]);
      trees(1, ['pine', 'birch']); bushes(2); grass(6);
    } else if (f === 'rocks') {
      for (let k = 0; k < 5; k++) { const q = r.range(0.45, 0.9), at = spot(q + 0.2, 20); if (at) { boulder(S, at[0], at[1], q, r); take(at[0], at[1], q + 0.2, q + 0.15); } }
      trees(2, ['pine', 'poplar']); grass(10); meadowFlowers(4, ['#ffffff', '#ffd640']);
    }
  }
  S.finish(); P.finish(); Tr.finish();
  return { main: S, plants: P, trees: Tr, ...out };
}
const TRACK_W = 1.1;
registerStyles({
  chalkLine: { solid: null, fill: null, wire: { tool: 'chalk', color: 'chalk', width: 0.06, pressure: 0.95, again: 0.2, taper: 0.4 } },
  chalkThin: { solid: null, fill: null, wire: { tool: 'chalk', color: 'chalk', width: 0.04, pressure: 0.9, again: 0.1, taper: 0.4 } },
  // leaves: clumps of crayon tufts in two greens and a light one, outlined in a deep green; the shaded side deeper
  canopy: {
    solid: { color: '#95b968', shade: 0, fill: 0.96, lit: 0.84, deep: 0.26, flat: 0 },
    fill: [{ kind: 'tufts', color: [['#6b9443', 3], ['#577f37', 2], ['#b6d385', 1]], angle: 55, tuftJit: 80, spacing: 0.33, step: 0.46, len: 0.24, width: 0.085, widthJit: 0.35, pressure: 0.78, pressureJit: 0.3, bow: 0.4, valueJit: 0.08, maxSeg: 0.1, skip: 0.15 }],
    line: { color: '#45632c', width: 0.07, pressure: 0.95, over: 0, overSd: 0.02, again: 0.3, weights: { outline: 1, border: 1, crease: 0, seam: 0 } },
  },
  canopyLight: {
    solid: { color: '#b3cf83', shade: 0, fill: 0.95, lit: 0.88, deep: 0.2, flat: 0 },
    fill: [{ kind: 'tufts', color: [['#8db35a', 3], ['#a4c46e', 2], ['#d2e6a6', 1]], angle: 60, tuftJit: 80, spacing: 0.32, step: 0.44, len: 0.22, width: 0.08, widthJit: 0.35, pressure: 0.75, pressureJit: 0.3, bow: 0.4, valueJit: 0.08, maxSeg: 0.1, skip: 0.15 }],
    line: { color: '#55773a', width: 0.065, pressure: 0.95, over: 0, overSd: 0.02, again: 0.3, weights: { outline: 1, border: 1, crease: 0, seam: 0 } },
  },
  bark: colored('#a5764f', '#5b3c24', { fill: { angle: 'along', angleJit: 6, spacing: 0.1, dash: 0.6, gap: 0.25, skip: 0.2, pressure: 0.55 } }),
  birch: colored('#f3eee3', '#3d3832', { fill: { angle: 0, angleJit: 8, spacing: 0.3, dash: 0.1, gap: 0.35, skip: 0.3, pressure: 0.85 } }),
  // the earth tracks out across the countryside: worn, a little greener at the edges
  track: {
    solid: { color: '#dcc9a0', shade: 0, fill: 0.88, lit: 1, deep: 0.05, flat: 0 },
    fill: [{ kind: 'tufts', color: [['kraft', 2], ['#9fbd72', 1]], angle: 8, tuftJit: 80, spacing: 0.55, step: 0.8, len: 0.12, width: 0.08, widthJit: 0.4, pressure: 0.55, pressureJit: 0.3, bow: 0.05, valueJit: 0.08 }],
    line: null,
  },
});

// ------------------------------------------------------------------------------------------ bridges
// A plank-and-rope bridge from one island's shore to its neighbour's, sagging over the water between, for teams
// whose people have thanked each other. With more thanks between them it gets bunting in both teams' colours,
// and then lanterns on its posts.
function buildBridges(list, islands) {
  const S = new Sheet('bridges:' + list.map(b => b.a + b.b + b.n).join(','), { capacity: 8192 });
  const rope = rgb('#7a5a3a');
  for (const b of list) {
    const A = islands.get(b.a), B = islands.get(b.b);
    if (!A || !B || !A.scenery || !B.scenery) continue;
    const dx = B.ox - A.ox, dz = B.oz - A.oz, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
    // where each shore is, along the line between the islands
    const shore = (I, sx, sz) => { let t = I.half * 0.5; while (t < I.half * 1.6 && I.scenery.inside(sx * t, sz * t, 0.3)) t += 0.25; return t - 0.9; };
    const ta = shore(A, ux, uz), tb = shore(B, -ux, -uz);
    const P0 = [A.ox + ux * ta, A.oz + uz * ta], P1 = [B.ox - ux * tb, B.oz - uz * tb];
    const span = Math.hypot(P1[0] - P0[0], P1[1] - P0[1]), nx = -uz, nz = ux, ry = Math.atan2(-uz, ux);
    const sag = Math.min(1.6, span * 0.055), deck = t => -Math.sin(Math.PI * t) * sag;
    const at = (t, side, up) => [P0[0] + (P1[0] - P0[0]) * t + nx * side, deck(t) + up, P0[1] + (P1[1] - P0[1]) * t + nz * side];
    const planks = [], m = Math.max(6, Math.round(span / 0.46));
    for (let i = 0; i <= m; i++) { const [x, y, z] = at(i / m, 0, 0.03); planks.push(box(0.34, 0.07, 1.4, { x, y, z, ry: ry + (hash2(i, m, 3) - 0.5) * 0.06 })); }
    S.addStatic(merge(planks), 'plank');
    const posts = [];
    for (const t of [0, 1]) for (const side of [-0.78, 0.78]) { const [x, y, z] = at(t, side, 0); posts.push(cyl(0.07, 1.35, { x, y, z }, 7)); }
    S.addStatic(merge(posts), 'wood');
    for (const side of [-0.74, 0.74]) {
      const pts = [], k = 24;
      for (let i = 0; i <= k; i++) { const t = i / k; pts.push(...at(t, side, 1.18 - Math.sin(Math.PI * t) * 0.18)); }
      S.stroke('pencil', pts, { width: 0.035, color: rope, pressure: 0.95, seed: side * 10 + span, taper: 0.15, order0: 0.4, order1: 0.8 });
      for (let i = 1; i < k; i += 2) { const t = i / k; S.stroke('pencil', [...at(t, side, 1.18 - Math.sin(Math.PI * t) * 0.18), ...at(t, side * 0.92, 0.08)], { width: 0.02, color: rope, pressure: 0.85, seed: i + side, taper: 0.2, order0: 0.5, order1: 0.8 }); }
      // bunting in both teams' colours
      if (b.n >= 5) for (let i = 1; i < k; i++) {
        const t = i / k, P = at(t, side, 1.16 - Math.sin(Math.PI * t) * 0.18), w = 0.13, h = 0.22;
        const Aa = [P[0] - VIEW_R.x * w, P[1], P[2] - VIEW_R.z * w], Bb = [P[0] - VIEW_U.x * h, P[1] - VIEW_U.y * h, P[2] - VIEW_U.z * h], Cc = [P[0] + VIEW_R.x * w, P[1], P[2] + VIEW_R.z * w];
        S.tris([...Aa, ...Bb, ...Cc], rgb(i % 2 ? (A.I && A.I.colour) || '#d9623b' : (B.I && B.I.colour) || '#4f7fb0'));
      }
    }
    if (b.n >= 12) for (const t of [0, 1]) for (const side of [-0.78, 0.78]) { const [x, y, z] = at(t, side, 1.45); S.addStatic(ball(0.13, { x, y, z, sy: 1.15 }, 9, 6), t ? 'butter' : 'mustard'); }
  }
  return S.finish();
}

export { bench, buildScenery, buildCentre, SQUARE_R, buildBridges, ISLAND_DEPTH };
