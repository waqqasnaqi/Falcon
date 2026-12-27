import { MIN, HOUR, clamp, FLOWER_HEX, CENTRE_HEX, BIG_KINDS, MAGIC } from './kit.js';
import { inksOf, PlantPrint, inkAdd, TAU, pLerp, PROFILES, pStep, inkMix, NO_INK, inkThin } from './print.js';
import { RNG } from './rng.js';
import { VIEW_U } from './shared.js';

// =====================================================================================================
// Flowers, and a kitchen garden, as riso prints (see 22-print.js): each plant is cut into its petals, leaves and
// stems, and every piece is printed in dots of pink, yellow and blue, deeper toward its foot, with a line of bare
// paper where it lies over another. Sixteen kinds of flower, from forget-me-nots a hand high to sunflowers taller
// than a person; eleven kinds of fruit and vegetable grown big; four magical plants; and the beanstalk.
//
// A flower is a spec Claude chooses: { kind, petal, accent, center, height (1-3), leaves, variant (0-2), name }.
// =====================================================================================================
const STAGE_AT = [0, 2 * MIN, 20 * MIN, HOUR, 3 * HOUR];        // seed, sprout, young plant, bud, bloom
const STAGE_NAMES = ['a seed', 'a sprout', 'a young plant', 'in bud', 'in bloom'];
const stageOf = () => 4;   // every flower is drawn in full bloom as soon as it is planted
// how tall each kind grows (metres, to the head)
const KIND_HEIGHT = {
  forgetmenot: 0.5, marigold: 0.75, daisy: 0.95, tulip: 1.1, aster: 1.2, poppy: 1.4, rose: 1.15, lavender: 1.3, peony: 1.25, hydrangea: 1.35,
  cosmos: 2.1, lily: 2.0, allium: 2.35, bell: 2.45, hollyhock: 3.4, sunflower: 3.5,
  strawberry: 0.62, carrot: 0.62, pumpkin: 0.5, tomato: 1.3, corn: 2.3, cabbage: 0.45, watermelon: 0.45, aubergine: 1.15, pepper: 1.0, blueberry: 0.8, pineapple: 0.75,
  starflower: 1.45, crystal: 1.4, lantern: 1.9, moonflower: 2.0, beanstalk: 4.2,
};
const HEIGHT_K = [0.78, 1, 1.24], SIZE_K = [0.88, 1, 1.12];
const BUSHES = new Set(['rose', 'peony', 'hydrangea']);

// the inks the green things (and the soil) are printed in
const P_STEM = () => inksOf('#3f9a46'), P_LEAF = () => inksOf('#78b648'), P_LEAF2 = () => inksOf('#8cc45a'), P_DARK = () => inksOf('#3f8f4d'), P_SAGE = () => inksOf('#8fae7c');
const P_SHADE = [0, 0.95, 0.82], P_NIGHT = [1, 0.3, 1], P_SEED = [0, 0.95, 0], P_GOLD = [0.1, 1, 0], P_POLLEN = [0.85, 1, 0.12];

// Prints one flower into a sheet. base: [x, y, z] where the stem meets the soil (sheet space). Returns the head's
// centre and size, for pointing at it. Inside, everything is in metres on the picture (x right, y up from the soil).
function drawFlower(S, spec, base, stage, seedKey) {
  const rng = new RNG('flower:' + seedKey), PI = Math.PI, R = (a, b) => rng.range(a, b);
  const kind = KIND_HEIGHT[spec.kind] ? spec.kind : 'daisy';
  const hi = clamp((spec.height | 0) - 1, 0, 2);
  const tall = HEIGHT_K[hi] * R(0.94, 1.06);                        // how tall, and how big, next to the usual
  const k = SIZE_K[hi] * R(0.95, 1.05);
  const H = KIND_HEIGHT[kind] * tall * VIEW_U.y;                    // up the picture
  const petHex = FLOWER_HEX[spec.golden ? 'gold' : spec.petal] || FLOWER_HEX.coral;
  const accHex = FLOWER_HEX[spec.golden ? 'butter' : (spec.accent || spec.petal)] || petHex;
  const pet = inksOf(petHex), acc = inksOf(accHex), cen = inksOf(CENTRE_HEX[spec.center] || CENTRE_HEX.sun);
  const twoTone = accHex !== petHex;
  const variant = (spec.variant | 0) % 3, lean = (variant - 1) * 0.035 + R(-0.018, 0.018);
  const round = spec.leaves === 'round', bare = spec.leaves === 'none';
  const p = new PlantPrint(S, base);
  const wob = a => R(-a, a);
  const isPale = ink => ink[0] + ink[1] * 0.7 + ink[2] < 0.22;
  const edged = ink => (ink[0] + ink[2] < 0.62 && ink[1] < 0.5 ? -1 : 1);       // pale pieces have a violet edge, not a line of paper
  const deeper = (ink, a = 1) => inkAdd(ink, [0.2, 0, 0.3], a);
  const done = (x, y, r, h = y) => ({ head: p.hold(y).at(x, y, p.front), r, h: h / VIEW_U.y });

  // ---- pieces
  const circle = (c, rx, ry = rx, n = 22, wobble = 0) => Array.from({ length: n }, (_, i) => { const a = i / n * TAU, q = 1 + (wobble ? wob(wobble) : 0); return [c[0] + Math.cos(a) * rx * q, c[1] + Math.sin(a) * ry * q]; });
  const along = (pts, t) => { const f = clamp(t, 0, 1) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), u = f - i; return [pLerp(pts[i][0], pts[i + 1][0], u), pLerp(pts[i][1], pts[i + 1][1], u)]; };
  // a smooth line from a to c by way of b
  const bend = (a, b, c, n = 8) => { const q = [2 * b[0] - (a[0] + c[0]) / 2, 2 * b[1] - (a[1] + c[1]) / 2], out = []; for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * q[0] + t * t * c[0], u * u * a[1] + 2 * u * t * q[1] + t * t * c[1]]); } return out; };
  // a blade of any outline from a middle c, out along angle a
  const blade = (c, a, r0, r1, w, prof, { curl = 0, sq = 1, n = 11, jit = 0, notch = 0, ruffle = 0 } = {}) => {
    const A = [], M = [], B = [], f = PROFILES[prof] || prof, ph = ruffle ? rng.f() * 6 : 0;
    for (let i = 0; i <= n; i++) {
      const t = 1 - (1 - i / n) ** 1.35, r = pLerp(r0, r1, t), b = a + curl * t * t, ca = Math.cos(b), sa = Math.sin(b);
      const edge = i > 1 && i < n ? 1 + wob(jit * 0.5) : 1, e = ruffle * pStep(0.35, 0.8, t);
      let hw = w / 2 * f(t) * edge, ra = r * (1 + e * Math.sin(i * 1.25 + ph)), rb = r * (1 + e * Math.sin(i * 1.15 + ph + 2)), rm = r;
      if (notch && i === n) { hw = w * 0.17; rm = r - w * notch; }
      A.push([c[0] + ca * ra - sa * hw, c[1] + (sa * ra + ca * hw) * sq]);
      B.push([c[0] + ca * rb + sa * hw, c[1] + (sa * rb - ca * hw) * sq]);
      M.push([c[0] + ca * rm, c[1] + sa * rm * sq]);
    }
    const on = (L, fi) => { const i = Math.min(n - 1, Math.floor(fi)), u = fi - i; return [pLerp(L[i][0], L[i + 1][0], u), pLerp(L[i][1], L[i + 1][1], u)]; };
    // a point t of the way along, s across (-1 to 1)
    const q = (t, s = 0) => { const fi = (1 - (1 - clamp(t, 0, 1)) ** (1 / 1.35)) * n, m = on(M, fi), e = on(s >= 0 ? A : B, fi), z = Math.abs(s); return [pLerp(m[0], e[0], z), pLerp(m[1], e[1], z)]; };
    return { A, M, B, q };
  };
  // deeper toward the foot, a little thinner at the tip
  const petalInk = (ink, rosy) => {
    const white = isPale(ink), foot = inkAdd(ink, white ? [0.2, 0, 0.36] : rosy ? (edged(ink) < 0 ? [0.42, 0, 0.26] : [0.2, 0, 0.34]) : [0.3, 0, 0.3]), turn = white ? 0.42 : 0.6;
    const tip = white ? inkAdd(ink, [0.02, 0, 0.06]) : [ink[0] * 0.8, ink[1], ink[2] * 0.8];
    return i => { const t = 1 - (1 - i) ** 1.35; return t < turn ? inkMix(foot, ink, t / turn) : inkMix(ink, tip, (t - turn) / (1 - turn)); };
  };
  const petal = (c, a, r0, r1, w, prof, o = {}) => {
    const ink = o.ink || pet, white = isPale(ink), b = blade(c, a, r0, r1, w, prof, { jit: 0.05, ...o });
    p.strip(b.A, b.M, b.B, petalInk(ink, o.rosy), { gap: o.gap ?? edged(ink), lay: o.lay !== false });
    const vs = o.veins ?? (white ? [] : [-0.35, 0, 0.35]);
    if (vs.length && w > 0.07) { const v = inkAdd(ink, [0.25, 0, 0.3]); for (const s of vs) p.line([b.q(0.1, s), b.q(0.35, s), b.q(o.veinTo || 0.6, s)], 0.0085, v); p.next(0.4); }
    return b;
  };
  const leaf = (foot, a, len, w, o = {}) => {
    const ink = o.ink || P_LEAF(), fw = o.plain ? 1 : round ? 1.5 : 1, fl = !o.plain && round ? 0.84 : 1;
    const b = blade(foot, a, 0, len * fl, w * fw, o.prof || 'leaf', { curl: o.curl ?? (Math.cos(a) > 0 ? -0.35 : 0.35), n: o.n || 10, jit: 0.02 });
    const mid = Math.floor(b.M.length / 2), low = b.A[mid][1] < b.B[mid][1] ? 1 : -1, foots = inkAdd(ink, [0, 0, 0.34]);
    p.strip(b.A, b.M, b.B, (i, s) => { const c = inkMix(foots, ink, 1 - (1 - i) ** 1.35); return s * low > 0 && len > 0.1 ? inkMix(c, P_SHADE, 0.55) : c; }, { split: true, gap: 1 });
    return b;
  };
  const ribbon = (pts, w0, w1) => {
    const A = [], B = [], n = pts.length;
    for (let i = 0; i < n; i++) { const u = pts[Math.max(0, i - 1)], v = pts[Math.min(n - 1, i + 1)], l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1, w = pLerp(w0, w1, i / (n - 1)) / 2, nx = -(v[1] - u[1]) / l * w, ny = (v[0] - u[0]) / l * w; A.push([pts[i][0] + nx, pts[i][1] + ny]); B.push([pts[i][0] - nx, pts[i][1] - ny]); }
    return [A, B];
  };
  const strand = (pts, w0, w1 = w0 * 0.8, ink = P_STEM(), o = {}) => { const [A, B] = ribbon(pts, w0, w1); p.strip(A, pts, B, ink instanceof Function ? ink : () => ink, { lay: false, ...o }); return pts; };
  // a stem from the soil, leaning a little
  const stemTo = (x1, y1, w0, w1, x0 = 0, y0 = 0, ink) => { p.hold(null); const n = Math.max(4, Math.ceil((y1 - y0) / 0.16)), pts = []; for (let i = 0; i <= n; i++) { const t = i / n; pts.push([x0 + (x1 - x0) * t * t, pLerp(y0, y1, t)]); } return strand(pts, w0, w1, ink); };
  const shadeRound = (c, r, ink, dark) => { const e = inkAdd(ink, [0.45, 0, dark]); return (x, y) => inkMix(ink, e, clamp(Math.hypot(x - c[0] + r * 0.3, y - c[1] - r * 0.3) / (r * 1.35), 0, 1)); };
  const disc = (c, r, ink, { dots = 0, dot = P_POLLEN, size = 0.0115, dark = 0.05, sq = 0.95 } = {}) => {
    p.round(circle(c, r, r * sq), c, shadeRound(c, r, ink, dark), { gap: 1 });
    for (let i = 0; i < dots; i++) { const rr = r * 0.86 * Math.sqrt((i + 0.5) / dots), t = i * 2.39996; p.dot(c[0] + Math.cos(t) * rr, c[1] + Math.sin(t) * rr * sq, size, dot); }
    p.next();
  };
  // a fruit: lit from the top left, deepening to the bottom right
  const fruitInk = (c, rx, ry, ink) => {
    const light = [ink[0] * 0.62, ink[1], ink[2] * 0.6], dark = inkAdd(ink, [0.2, 0, 0.48]);
    return (x, y) => { const t = clamp(Math.hypot((x - c[0]) / rx + 0.4, (y - c[1]) / ry - 0.45) / 1.55, 0, 1); return t < 0.42 ? inkMix(light, ink, t / 0.42) : inkMix(ink, dark, (t - 0.42) / 0.58); };
  };
  const fruit = (poly, c, rx, ry, ink, o = {}) => p.round(poly, c, fruitInk(c, rx, ry, ink), { rings: [0.7, 0.4], ...o });
  const gleam = ([a, b, c], w = 0.02) => { p.line(bend(a, b, c), w, NO_INK, w * 0.35); p.next(0.4); };
  const twinkles = (c, r, n = 4) => { for (let i = 0; i < n; i++) { const a = PI / 2 + PI / 5 + [0, 1, 3, 4, 2.4][i % 5] * TAU / 5; p.twinkle(c[0] + Math.cos(a) * r * (i % 2 ? 1.12 : 1), c[1] + Math.sin(a) * r * (i % 2 ? 1.12 : 1), 0.05 + (i % 2) * 0.018); } };
  // petals round a middle, the far ones first
  const head = (c, n, r0, r1, w, prof, o = {}) => {
    const turn = o.turn ?? rng.f() * PI, l = [];
    for (let i = 0; i < n; i++) l.push(turn + i / n * TAU + wob(0.05));
    l.sort((a, b) => Math.sin(b) - Math.sin(a));
    for (const a of l) petal(c, a, r0, r1 * R(0.94, 1.05), w * R(0.94, 1.07), prof, { sq: 0.95, ...o, curl: (o.curl || 0) + wob(0.06) });
  };
  // a small flower cut in one piece, with n round petals
  const lobed = (c, r, n, turn) => { const pts = [], m = n * 6; for (let i = 0; i < m; i++) { const a = i / m * TAU, q = r * (0.5 + 0.5 * Math.pow(Math.abs(Math.cos(a * n / 2)), 0.55)); pts.push([c[0] + Math.cos(a + turn) * q, c[1] + Math.sin(a + turn) * q]); } return pts; };
  // a closed bud in its green cup
  const bud = (c, r, ink = pet, up = PI / 2) => {
    petal(c, up - 0.16, 0, r * 2.1, r * 1.15, 'bud', { ink, veins: [] });
    petal(c, up + 0.14, 0, r * 2.2, r * 1.2, 'bud', { ink, veins: [0] });
    for (const d of [0.62, -0.62, 0]) leaf(c, up + d, r * (d ? 1.15 : 1.0), r * 0.62, { ink: P_LEAF(), curl: 0, plain: true, n: 5 });
  };

  // ---- the first two stages are the same for everything
  if (stage === 0) {
    p.hold(0.06);
    const c = [0, 0.012], soil = inksOf('#7a5236');
    p.round(circle(c, 0.085, 0.036, 16, 0.06), c, (x, y) => inkMix(soil, inkAdd(soil, [0.1, 0, 0.3]), clamp((0.03 - y) * 16, 0, 1)));
    p.dot(0.002, 0.034, 0.021, [0.12, 0.45, 0.05], 0.028, 0.3, 10); p.next();
    return done(0, 0.05, 0.07);
  }
  const big = BIG_KINDS.includes(kind);
  if (stage === 1) {
    const h = big ? 0.16 : 0.1, f = big ? 1.5 : 1;
    stemTo(lean * 0.3, h, 0.024 * f, 0.02 * f);
    p.hold(h);
    leaf([lean * 0.3, h - 0.005], 0.5, 0.1 * f, 0.056 * f, { ink: P_LEAF2(), plain: true, n: 7 });
    leaf([lean * 0.3, h - 0.005], PI - 0.5, 0.1 * f, 0.056 * f, { plain: true, n: 7 });
    return done(0, h, 0.09 * f);
  }

  // ---- helpers for whole plants
  const young = stage === 2, budding = stage === 3;
  // an upright stem with its leaves; returns the points up it
  const upright = (h, { w0 = 0.03, w1 = w0 * 0.8, up = 2, len = clamp(h * 0.3, 0.14, 0.3), wide = 0.4, basal = 1.12, from = 0.28, to = 0.64 } = {}) => {
    const s = stemTo(lean * h, h, w0, w1);
    if (basal) { p.hold(0); leaf([0, 0.01], 0.55 + wob(0.08), len * basal, len * basal * wide, { curl: -0.35 }); leaf([0, 0.01], PI - 0.55 + wob(0.08), len * basal, len * basal * wide, { curl: 0.35, ink: P_LEAF2() }); }
    if (!bare || big) for (let i = 0; i < up; i++) {
      const t = up > 1 ? pLerp(from, to, i / (up - 1)) : (from + to) / 2, f = along(s, t + wob(0.02)), right = (i + variant) % 2 === 0;
      p.hold(f[1]);
      leaf(f, right ? R(0.35, 0.65) : PI - R(0.35, 0.65), len * R(0.86, 1.04), len * wide * 0.96, { ink: i % 2 ? P_LEAF2() : P_LEAF() });
    }
    return s;
  };
  // a low mound of leaves, w half its width and h its height. It is held at its top, so stems rise from behind it
  const mound = (w, h, size = 1) => {
    p.hold(h);
    const dome = []; for (let i = 0; i < 36; i++) { const t = i / 36 * TAU, up = Math.sin(t), b = 1 + (up > 0 ? 0.06 * Math.abs(Math.sin(t * 4.5)) : 0); dome.push([Math.cos(t) * w * b * (up < 0 ? 1 - 0.1 * up * up : 1), 0.11 + up * (up < 0 ? 0.12 : h - 0.1) * b]); }
    p.round(dome, [0, h * 0.4], P_DARK());
    for (const [ring, cnt, len] of size < 0.8 ? [[1, 10, 0.22], [0.74, 8, 0.21], [0.48, 6, 0.2], [0.2, 4, 0.2]] : [[1, 8, 0.22], [0.61, 6, 0.21], [0.22, 4, 0.2]]) for (let i = 0; i < cnt; i++) {
      const a = PI * ((i + 0.5) / cnt) + wob(0.1);
      leaf([Math.cos(a) * ring * w * 0.72, Math.sin(a) * ring * h * 0.69 + 0.03], a * 0.8 + PI * 0.1, len * size * R(0.9, 1.08), 0.125 * size, { ink: (i + cnt) % 2 ? P_LEAF() : P_LEAF2(), curl: 0, n: 8 });
    }
  };
  // leaves up both sides of a stem, smaller toward the top
  const leavesUp = (s, n, len, wide, t0 = 0.14, dt = 0.14) => {
    for (let i = 0; i < n; i++) { const t = t0 + i * dt, f = along(s, Math.min(0.94, t)), right = (i + variant) % 2 === 0; p.hold(f[1]); leaf(f, right ? R(0.2, 0.5) : PI - R(0.2, 0.5), len * (1 - t * 0.3), wide * (1 - t * 0.2), { ink: i % 2 ? P_LEAF2() : P_LEAF() }); }
  };
  // the young leaves at the top of a stem
  const crown = (s, len) => { const t = s[s.length - 1], c = [t[0], t[1] - 0.015]; p.hold(c[1]); for (const [a, l] of [[0.75, 1], [PI - 0.75, 1], [PI / 2, 0.92]]) leaf(c, a, len * l, len * 0.5, { curl: 0, plain: true, n: 8, ink: a === PI / 2 ? P_LEAF2() : P_LEAF() }); };
  // a little green star where a fruit hangs from its stalk
  const calyx = (c, r, n = 5) => { for (let i = 0; i < n; i++) leaf(c, PI * (1.04 + 0.92 * i / (n - 1)), r, r * 0.42, { ink: i % 2 ? P_STEM() : P_DARK(), curl: 0, plain: true, n: 5 }); };
  const layered = (c, r, layers) => {
    for (const [m, q, kr, kw, ink, turn] of layers) {
      const l = []; for (let i = 0; i < m; i++) l.push(turn + i / m * TAU + wob(0.12));
      l.sort((a, b) => Math.sin(b) - Math.sin(a));
      for (const a of l) petal(c, a, q * r, r * kr, r * kw, 'wide', { ink, rosy: true, sq: 0.95, veins: [], n: 9 });
    }
  };

  // =================================================================================== flowers on a stem
  const heads = {
    daisy(c) { head(c, 12 + variant, 0.07 * k, 0.35 * k, 0.118 * k, 'strap', { veins: [] }); disc(c, 0.105 * k, cen, { dots: 18 }); return 0.36 * k; },
    aster(c) {
      const n = 15 + variant * 2;
      head(c, n, 0.05 * k, 0.33 * k, 0.062 * k, 'strap', { ink: deeper(pet, 0.5), veins: [], n: 7 });
      head(c, n, 0.05 * k, 0.28 * k, 0.062 * k, 'strap', { veins: [], n: 7 });
      disc(c, 0.085 * k, cen, { dots: 14, size: 0.0105 }); return 0.33 * k;
    },
    marigold(c) {
      layered(c, 0.235 * k, [[10, 0.2, 1, 0.5, deeper(pet, 0.35), 0.2], [9, 0.12, 0.76, 0.46, pet, 0.5], [7, 0.06, 0.52, 0.42, twoTone ? acc : inkThin(pet, 0.85), 0.1], [5, 0, 0.29, 0.3, deeper(pet, 0.6), 0.4]]);
      return 0.24 * k;
    },
    tulip(b) {
      const c = [b[0], b[1] - 0.02]; p.hold(c[1]);
      const one = (a, len, w, curl, o = {}) => petal(c, a, 0, len * k, w * k, 'tulip', { curl, ...o });
      one(PI / 2 - 0.21, 0.405, 0.22, 0, { veins: [], ink: deeper(pet, 0.45) }); one(PI / 2 + 0.21, 0.405, 0.22, 0, { veins: [], ink: deeper(pet, 0.45) });
      one(PI / 2 + 0.56, 0.5, 0.25, -0.2); one(PI / 2 - 0.56, 0.5, 0.25, 0.2);
      one(PI / 2, 0.455, 0.28, 0, variant === 1 && twoTone ? { veins: [] } : {});
      if (variant === 1 && twoTone) { const b = blade(c, PI / 2, 0.06 * k, 0.33 * k, 0.11 * k, 'point', { n: 8 }); p.strip(b.A, b.M, b.B, i => inkMix(acc, inkMix(acc, pet, 0.5), i), { gap: 0, lay: false }); }
      return 0.26 * k;
    },
    poppy(c0) {
      const c = [c0[0], c0[1] + 0.03 * k], mk = P_NIGHT;
      for (const [a, r, w] of [[PI * 0.5, 0.4, 0.58], [PI * 0.97, 0.43, 0.5], [PI * 0.03, 0.43, 0.5], [PI * 1.5, 0.33, 0.6]]) {
        const b = petal(c, a + wob(0.08), 0, r * k, w * k, 'wide', { sq: 0.92, n: 15, ruffle: 0.035, veins: [-0.6, -0.3, 0, 0.3, 0.6], veinTo: 0.52 });
        p.flat([b.q(0, -0.95), b.q(0.2, -0.62), b.q(0.36, -0.3), b.q(0.38, 0), b.q(0.36, 0.3), b.q(0.2, 0.62), b.q(0, 0.95)], mk, b.q(0.16, 0)); p.next(0.4);
      }
      disc(c, 0.085 * k, inksOf(spec.center === 'sun' ? CENTRE_HEX.wine : CENTRE_HEX[spec.center] || CENTRE_HEX.wine), { dots: 8, dot: P_GOLD, sq: 0.9 });
      for (let i = 0; i < 16; i++) { const t = i / 16 * TAU; p.dot(c[0] + Math.cos(t) * 0.132 * k, c[1] + Math.sin(t) * 0.123 * k, 0.0115, P_GOLD); }
      return 0.4 * k;
    },
    cosmos(c) {
      head(c, 8, 0.05 * k, 0.375 * k, 0.225 * k, 'wide', { notch: 0.1 });
      if (variant === 1 && twoTone) head(c, 8, 0.03 * k, 0.17 * k, 0.1 * k, 'round', { ink: acc, veins: [], n: 7 });
      disc(c, 0.078 * k, cen, { dots: 14, size: 0.011 }); return 0.38 * k;
    },
    lily(c) {
      const curl = variant === 2 ? -0.3 : 0.3, ink2 = twoTone ? inkMix(pet, acc, 0.45) : deeper(pet, 0.3);
      head(c, 3, 0.02, 0.46 * k, 0.19 * k, 'point', { ink: ink2, curl, turn: PI / 6, veins: [0] });
      const turn = PI / 2, l = [0, 1, 2].map(i => turn + i / 3 * TAU).sort((a, b) => Math.sin(b) - Math.sin(a));
      for (const a of l) { const b = petal(c, a, 0.02, 0.48 * k, 0.215 * k, 'point', { curl, veins: [0], sq: 0.95 }); for (let i = 0; i < 7; i++) { const q = b.q(0.16 + i * 0.07, wob(0.5)); p.dot(q[0], q[1], 0.0085, deeper(pet, 1.6)); } p.next(0.4); }
      for (let i = 0; i < 6; i++) { const a = PI / 2 + (i - 2.5) * 0.34 + wob(0.05), l2 = (0.18 + 0.05 * ((i * 2) % 3)) * k, e = [c[0] + Math.cos(a) * l2, c[1] + Math.sin(a) * l2]; p.line([c, [c[0] + Math.cos(a) * l2 * 0.55, c[1] + Math.sin(a) * l2 * 0.48], e], 0.012, [0, 0.7, 0.3], 0.009); p.dot(e[0], e[1], 0.03 * k, [0.55, 1, 0.12], 0.0145, a + PI / 2); }
      p.next(); return 0.42 * k;
    },
    allium(c0) {
      const r = 0.25 * k, c = [c0[0], c0[1] + r * 0.6]; p.hold(c[1]);
      fruit(circle(c, r, r, 26, 0.03), c, r, r, deeper(pet, 0.35));
      for (let i = 0; i < 34; i++) {
        const rr = r * 0.98 * Math.sqrt((i + 0.5) / 34), t = i * 2.39996, x = c[0] + Math.cos(t) * rr, y = c[1] + Math.sin(t) * rr, s = 0.054 * k, turn = rng.f() * 2, pts = [];
        for (let j = 0; j < 12; j++) { const a = turn + j / 12 * TAU, q = j % 2 ? s * 0.34 : s; pts.push([x + Math.cos(a) * q, y + Math.sin(a) * q]); }
        p.flat(pts, i % 3 === 0 ? (twoTone ? acc : inkThin(pet, 0.35)) : i % 3 === 1 ? inkThin(pet, 0.62) : pet, [x, y]); p.dot(x, y, 0.0095, NO_INK); p.next(0.15);
      }
      p.next(); return r;
    },
    sunflower(c) {
      const n = 16 + variant, deep = inkAdd(pet, [0.22, 0, 0]);
      head(c, n, 0.2 * k, 0.62 * k, 0.155 * k, 'point', { ink: deep, turn: PI / 2 + PI / n, veins: [0] });
      head(c, n, 0.2 * k, 0.55 * k, 0.155 * k, 'point', { turn: PI / 2, veins: [0] });
      disc(c, 0.255 * k, cen, { dots: 64, dot: P_GOLD, size: 0.0135, dark: 0.4, sq: 0.96 }); return 0.6 * k;
    },
    starflower(c) {
      head(c, 5, 0.03 * k, 0.54 * k, 0.335 * k, 'point', { turn: PI / 2, sq: 1 });
      if (twoTone) head(c, 5, 0.03 * k, 0.27 * k, 0.2 * k, 'round', { ink: acc, turn: PI / 2, veins: [] });
      disc(c, 0.11 * k, cen, { dots: 16 }); twinkles(c, 0.54 * k); return 0.5 * k;
    },
    moonflower(c) {
      head(c, 5, 0.04 * k, 0.55 * k, 0.55 * k, 'wide', { turn: PI / 2, sq: 0.97, veins: [0], n: 13 });
      const ray = twoTone ? acc : inkAdd(pet, [0.05, 0.4, 0.1]);
      for (let i = 0; i < 5; i++) { const a = PI / 2 + i / 5 * TAU, b = blade(c, a, 0.06 * k, 0.43 * k, 0.095 * k, 'point', { n: 6, sq: 0.97 }); p.strip(b.A, b.M, b.B, () => ray, { gap: 0, lay: false }); }
      // a crescent moon at its heart, in a patch of night
      const r = 0.15 * k;
      p.round(circle(c, r * 1.08), c, [0.62, 0, 1], { gap: 1 });
      const pts = []; for (let i = 0; i <= 14; i++) { const t = 0.9 + i / 14 * 4.3; pts.push([c[0] + Math.cos(t) * r * 0.78, c[1] + Math.sin(t) * r * 0.78]); }
      for (let i = 14; i >= 0; i--) { const t = 1.18 + i / 14 * 3.74; pts.push([c[0] + r * 0.3 + Math.cos(t) * r * 0.62, c[1] + r * 0.06 + Math.sin(t) * r * 0.62]); }
      for (let i = 0; i < 14; i++) { const a = pts[i], b = pts[i + 1], u = pts[29 - i], w = pts[28 - i], id = [a, b, u, w].map(q => p.v(q[0], q[1], [0, 0.85, 0])); p.quad(id[0], id[1], id[2], id[3]); }
      for (const [x, y] of [[0.42, 0.32], [0.5, -0.22]]) p.dot(c[0] + r * x, c[1] + r * y, 0.011, NO_INK);
      p.next(); twinkles(c, 0.6 * k); return 0.5 * k;
    },
  };
  const FRAME = {
    sunflower: { w0: 0.085, w1: 0.065, up: 4, len: 0.46, wide: 0.52, from: 0.24, to: 0.7 }, cosmos: { up: 3, w0: 0.028 }, lily: { up: 4, w0: 0.034, len: 0.3, wide: 0.3, to: 0.74 },
    allium: { up: 0, w0: 0.034, basal: 0 }, tulip: { up: 0, w0: 0.034, basal: 0 }, marigold: { up: 2, w0: 0.03, len: 0.2, to: 0.56 }, daisy: { up: 2, to: 0.5, len: 0.25 },
    poppy: { up: 3 }, aster: { up: 3 }, starflower: { up: 2, to: 0.55 }, moonflower: { up: 3, to: 0.6 },
  };
  if (heads[kind]) {
    const magic = MAGIC.has(kind), grown = magic ? (young ? 0.55 : budding ? 0.8 : 1) : young ? 0.5 : 1, h = H * grown;
    const s = upright(h, { ...FRAME[kind] }), top = s[s.length - 1];
    if (kind === 'tulip' || kind === 'allium') {
      p.hold(0);
      const g = young ? 0.75 : 1, n = kind === 'allium' ? 4 : 2, wide = kind === 'allium' ? 0.085 : 0.15, len = (kind === 'allium' ? 0.5 : 0.6) * g * k;
      for (let i = 0; i < n; i++) { const sd = i % 2 ? -1 : 1, a = (i < 2 ? 0.95 : 1.25) + wob(0.06); leaf([0, 0.01], sd > 0 ? a : PI - a, len * (i === 1 ? 0.9 : i > 1 ? 0.8 : 1), wide, { curl: -0.5 * sd, ink: i % 2 ? P_LEAF2() : P_LEAF(), n: 12, plain: kind === 'allium' }); }
    }
    p.hold(top[1]);
    if (young) { bud([top[0], top[1] - 0.01], (big ? 0.055 : 0.032), P_LEAF2()); return done(top[0], top[1], big ? 0.12 : 0.08, h); }
    if (budding) { const r = big ? 0.17 : kind === 'allium' ? 0.1 : 0.088 * k; bud([top[0], top[1] - 0.02], r); if (magic) twinkles([top[0], top[1] + r], r * 2.2, 2); return done(top[0], top[1] + r, r * 1.5, h); }
    const r = heads[kind](top);
    if (spec.golden) twinkles([top[0], top[1]], r * 1.2, 5);
    return done(top[0], top[1], r, h);
  }

  // =================================================================================== bushes
  if (BUSHES.has(kind)) {
    const g = young ? 0.78 : 1, w = 0.36 * g * (0.85 + 0.15 * k), hh = 0.5 * g * Math.min(1.08, 0.5 + 0.5 * tall);
    const f = H / (1.15 * VIEW_U.y), all = { rose: [[0.03, 1.13, 0.185], [-0.27, 0.87, 0.19], [0.26, 0.97, 0.215]], peony: [[0.1, 1.06, 0.26], [-0.13, 0.82, 0.31], [0.26, 0.74, 0.22]], hydrangea: [[0.02, 1.08, 0.25], [-0.21, 0.79, 0.29], [0.23, 0.82, 0.27]] }[kind];
    const n = kind === 'rose' ? 2 + Math.min(1, variant) : kind === 'peony' ? 1 + Math.min(1, variant) : 2 + (variant === 2 ? 1 : 0);
    const list = (n === 1 ? [[0, 0.92, 0.33]] : n === 2 ? all.slice(0, 2).map(([x, y, r], i) => [x + (i ? -0.02 : 0.13), y - (i ? 0 : 0.06), r]) : all).map(([x, y, r]) => [x * k, Math.max(y * f, hh + 0.16), r * k]);
    if (!young) for (const [x, y] of list) {
      stemTo(x, y - 0.06, 0.03, 0.024, x * 0.15, 0.2);
      const at = [x * 0.15 + x * 0.85 * 0.6, 0.2 + (y - 0.26) * 0.78]; if (!bare) { p.hold(at[1]); leaf(at, x < 0.02 ? PI - 0.5 : 0.5, 0.16, 0.085, { ink: P_LEAF2(), n: 7 }); }
    }
    mound(w, hh, g);
    if (young) return done(0, hh * 0.6, w, hh);
    list.forEach(([x, y, r], i) => {
      p.hold(y); p.front += 0.2;                    // each bloom in front of the one before, whatever its height
      if (budding) { bud([x, y - 0.08], r * 0.42); return; }
      const c = [x, y + 0.02];
      if (kind === 'rose') {
        layered(c, r, [[5, 0.1, 1, 1.28, inkThin(pet, 0.78), 0.3], [4, 0.04, 0.74, 0.98, pet, 0.9], [3, 0, 0.5, 0.72, deeper(pet, 0.4), 0.2]]);
        disc(c, r * 0.2, deeper(pet, 0.9), {});
      } else if (kind === 'peony') {
        layered(c, r, [[8, 0.15, 1, 0.86, inkThin(pet, 0.72), 0.2], [7, 0.1, 0.8, 0.74, inkThin(pet, 0.88), 0.6], [6, 0.05, 0.6, 0.6, pet, 0.1], [5, 0, 0.4, 0.46, deeper(pet, 0.45), 0.5]]);
        disc(c, r * 0.17, twoTone ? acc : deeper(pet, 0.8), { dots: 6, dot: P_GOLD, size: 0.0105 });
      } else {
        const under = twoTone ? inkMix(deeper(pet, 0.6), acc, 0.3) : deeper(pet, 0.7);
        fruit(circle(c, r * 0.96, r * 0.86, 26, 0.04), c, r, r * 0.9, under);
        const m = 22;
        for (let j = m - 1; j >= 0; j--) {
          const rr = r * 0.9 * Math.sqrt((j + 0.5) / m), t = j * 2.39996 + i, x2 = c[0] + Math.cos(t) * rr, y2 = c[1] + Math.sin(t) * rr * 0.9, s = r * 0.255, ink = j % 3 === 0 && twoTone ? inkMix(pet, acc, 0.6) : j % 2 ? inkThin(pet, 0.68) : pet;
          p.round(lobed([x2, y2], s, 4, rng.f() * 1.6), [x2, y2], ink, { gap: 0.7 * edged(ink), rings: [], lay: true });
          p.dot(x2, y2, s * 0.13, inkAdd(pet, [0.1, 0.4, 0.25]));
        }
        p.next();
      }
      if (spec.golden && i === 0) twinkles(c, r * 1.3, 5);
    });
    const a = list[0], b = list[list.length - 1];
    return done((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.36 * k, H);
  }

  // =================================================================================== spikes and clumps
  if (kind === 'lavender') {
    p.hold(0);
    const h = H * (young ? 0.55 : 1), n = 6 + (variant > 0 ? 1 : 0), m = h / (1.3 * VIEW_U.y);
    for (let i = 0; i < 6; i++) leaf([0, 0.01], PI * (0.16 + i * 0.136) + wob(0.05), 0.35 + wob(0.04), 0.055, { ink: P_SAGE(), curl: 0, plain: true });
    const stems = [];
    for (let i = 0; i < n; i++) { const q = i - (n - 1) / 2, y = (1.1 - Math.abs(q) * 0.06 - (i % 2 ? 0.1 : 0) + wob(0.03)) * m; stems.push([stemTo((q * 0.125 + wob(0.02)) * (young ? 0.7 : 1), y, 0.019, 0.013, q * 0.01, 0, P_SAGE()), Math.abs(q)]); }
    stems.sort((a, b) => b[1] - a[1]);
    if (!young) for (const [s] of stems) for (let j = 0; j < 7; j++) {
      const t = 0.54 + j * 0.07, c = along(s, t), e = along(s, t + 0.03), up = Math.atan2(e[1] - c[1], e[0] - c[0]), z = (1 - j * 0.085) * k * (budding ? 0.62 : 1);
      const ink = budding ? inkMix(P_SAGE(), pet, 0.5) : j % 3 === 2 ? inkThin(pet, 0.66) : j % 2 ? deeper(pet, 0.35) : pet;
      p.hold(c[1]);
      for (const sd of j === 6 ? [0] : [-1, 1, 0]) { const b = blade(c, up + sd * 0.85 + wob(0.12), -0.004, (sd ? 0.07 : 0.062) * z + 0.008, 0.044 * z, 'round', { n: 5 }); p.strip(b.A, b.M, b.B, i => inkMix(deeper(ink, 0.5), ink, i), { gap: 0.7, lay: sd !== 0 }); }
    }
    if (spec.golden && stage === 4) twinkles([0, h * 0.8], 0.45, 5);
    return done(0, h * 0.8, 0.3, h);
  }
  if (kind === 'forgetmenot') {
    const g = young ? 0.72 : 1, w = 0.35 * g * (0.8 + 0.2 * k), h = clamp(H * 0.86, 0.28, 0.46) * g;
    mound(w, h, 0.66 * g);
    if (young) return done(0, h * 0.5, w, h);
    const spots = [[0, 0.98], [-0.42, 0.84], [0.43, 0.8], [-0.14, 0.7], [0.2, 0.6], [-0.74, 0.5], [0.76, 0.46], [-0.42, 0.44], [0.47, 0.32], [-0.06, 0.36], [-0.8, 0.2], [0.14, 0.14]];
    spots.slice(0, 10 + variant).forEach(([x, y], i) => {
      const c = [x * w + wob(0.012), y * h * 0.95 + 0.05 + wob(0.012)], r = 0.066 * k * R(0.92, 1.08);
      if (budding) { p.round(circle(c, r * 0.45, r * 0.45, 10), c, i % 2 ? pet : inkThin(pet, 0.7), { gap: edged(pet), rings: [] }); return; }
      p.round(lobed(c, r, 5, rng.f() * 2), c, (a, b) => inkMix(deeper(pet, 0.5), i % 3 ? pet : inkThin(pet, 0.72), clamp(Math.hypot(a - c[0], b - c[1]) / (r * 0.6), 0, 1)), { gap: edged(pet), rings: [0.5] });
      p.dot(c[0], c[1], r * 0.2, P_SEED); p.next(0.3);
    });
    if (spec.golden) twinkles([0, h * 0.6], w * 1.15, 5);
    return done(0, h * 0.6, w, h);
  }
  if (kind === 'bell') {
    const h = H * (young ? 0.5 : 1), s = upright(h, { w0: 0.04, w1: 0.018, up: young ? 2 : 3, len: 0.3, wide: 0.42, from: 0.14, to: 0.36, basal: 1.15 });
    const n = young ? 0 : 9, mouth = twoTone ? inkMix(acc, NO_INK, 0.3) : inkThin(pet, 0.3);
    if (young) { const t = s[s.length - 1]; p.hold(t[1]); bud([t[0], t[1] - 0.02], 0.032, P_LEAF2()); return done(t[0], t[1], 0.09, h); }
    for (let i = 0; i < n; i++) {
      const z = (1 - i / n * 0.58) * k * (budding ? 0.6 : 1), f = along(s, 0.44 + i / n * 0.5), sd = (i + variant) % 2 ? -1 : 1, a = -PI / 2 + sd * 0.5, len = 0.285 * z, w = 0.205 * z;
      p.hold(f[1]); p.next(2);
      const c = [f[0] + sd * 0.012, f[1] + 0.01];
      const b = petal(c, a, 0, len, w, t => pLerp(0.34, 0.95, pStep(0, 0.6, t)) + 0.12 * pStep(0.8, 1, t), { veins: [], n: 8, ink: budding ? inkMix(P_LEAF2(), pet, 0.6) : pet });
      const e = b.q(1, 0);
      if (!budding) {
        p.round(circle(e, w * 0.56, w * 0.3, 16).map(([x, y]) => { const u = x - e[0], v = y - e[1], ca = Math.cos(a + PI / 2), sa = Math.sin(a + PI / 2); return [e[0] + u * ca - v * sa, e[1] + u * sa + v * ca]; }), e, (x, y) => inkMix(deeper(pet, 1.5), mouth, clamp(Math.hypot(x - e[0], y - e[1]) / (w * 0.4), 0, 1)), { rings: [0.6] });
        for (let d = 0; d < 3; d++) { const q = b.q(0.62 + d * 0.11, wob(0.4)); p.dot(q[0], q[1], 0.0085, deeper(pet, 1.6)); }
      }
      leaf(c, a + PI + sd * 0.5, 0.05 * z + 0.02, 0.035, { plain: true, n: 4, curl: 0 });
    }
    const t = s[s.length - 1];
    for (let i = 0; i < 4; i++) { const f = along(s, 0.94 + i * 0.022); p.hold(f[1]); petal([f[0], f[1] - 0.01], PI / 2 + (i % 2 ? 0.5 : -0.5) * (i < 3 ? 1 : 0), 0, 0.055, 0.036, 'bud', { ink: i > 1 ? P_LEAF2() : inkMix(P_LEAF2(), pet, 0.5), veins: [], n: 5 }); }
    if (spec.golden && !budding) twinkles(along(s, 0.72), 0.5, 5);
    const c = along(s, 0.7); return done(c[0], c[1], 0.34 * k, h);
  }
  if (kind === 'hollyhock') {
    const h = H * (young ? 0.5 : 1), s = upright(h, { w0: 0.05, w1: 0.026, up: young ? 2 : 3, len: 0.34, wide: 0.74, from: 0.1, to: 0.34, basal: 1 });
    if (young) { const t = s[s.length - 1]; p.hold(t[1]); bud([t[0], t[1] - 0.02], 0.035, P_LEAF2()); return done(t[0], t[1], 0.1, h); }
    const n = 5 + variant, heart = twoTone ? acc : deeper(pet, 1.3);
    for (let i = 0; i < n; i++) {
      const z = (1 - i / n * 0.5) * k, t = 0.42 + i / n * 0.47, f = along(s, t), sd = i % 2 ? -1 : 1, c = [f[0] + sd * 0.1 * z, f[1]], r = 0.245 * z;
      p.hold(c[1]); p.next(3);
      if (budding) { bud([c[0] - sd * 0.06, c[1] - 0.03], r * 0.3, pet, PI / 2 - sd * 0.5); continue; }
      const turn = rng.f() * 2, l = [0, 1, 2, 3, 4].map(q => turn + q / 5 * TAU).sort((a, b) => Math.sin(b) - Math.sin(a));
      for (const a of l) petal(c, a, 0.02, r, r * 1.24, 'wide', { sq: 0.93, n: 10, ruffle: 0.03, veins: [-0.45, 0, 0.45], veinTo: 0.7 });
      disc(c, r * 0.27, heart, {}); p.dot(c[0], c[1], r * 0.11, P_SEED); p.next();
    }
    for (let i = 0; i < 4; i++) { const f = along(s, 0.92 + i * 0.027), sd = i % 2 ? -1 : 1; p.hold(f[1]); bud([f[0] + sd * 0.012 * (i < 3 ? 1 : 0), f[1] - 0.02], 0.034 - i * 0.004, i > 1 ? P_LEAF2() : pet, PI / 2 - sd * (i < 3 ? 0.45 : 0)); }
    if (spec.golden && !budding) twinkles(along(s, 0.66), 0.6, 5);
    const c = along(s, 0.66); return done(c[0], c[1], 0.42 * k, h);
  }

  // =================================================================================== the kitchen garden, and magic
  // These swell up rather than bud: g is how grown they are, z how big next to the usual
  const g = young ? 0.48 : budding ? 0.74 : 1, z = k * g, h = H * (0.5 + 0.5 * g);
  // fruit and vegetables keep colours they really come in, so they are known at a glance
  const real = (allowed, usual) => inksOf(spec.golden ? FLOWER_HEX.gold : FLOWER_HEX[allowed.includes(spec.petal) ? spec.petal : usual]);
  const finish = (x, y, r, top = y + r) => { if (spec.golden) twinkles([x, y], r * 1.25, 5); return done(x, y, r, top); };

  if (kind === 'strawberry') {
    const tops = [[-0.47, 0.17, PI - 0.15], [0.47, 0.17, 0.15], [-0.31, 0.44, PI * 0.75], [0.31, 0.44, PI * 0.25], [0, 0.55, PI / 2]].map(([x, y, a]) => [x * z * 0.92, y * z, a]);
    p.hold(0);
    for (const [x, y] of tops) strand(bend([0, 0], [x * 0.3, y * 0.55], [x, y], 6), 0.018, 0.016);
    tops.forEach(([x, y, a], i) => { for (const d of [0.95, -0.95, 0]) leaf([x * 0.8, y * 0.86], a + d, 0.23 * z * (d ? 0.9 : 1), 0.17 * z, { ink: i % 2 ? P_LEAF() : P_LEAF2(), curl: 0, plain: true, n: 8 }); });
    const fl = [0.42 * z, 0.6 * z], white = NO_INK;
    strand(bend([0.1 * z, 0], [0.28 * z, 0.36 * z], fl), 0.016, 0.014);
    for (let i = 0; i < 5; i++) petal(fl, PI / 2 + [0, 1, 4, 2, 3][i] * TAU / 5, 0.01, 0.115 * z, 0.115 * z, 'wide', { ink: white, veins: [], n: 7 });
    disc(fl, 0.036 * z, inksOf(CENTRE_HEX.sun), { dots: 4, size: 0.008 });
    const ink = real(['poppy', 'rose', 'coral', 'magenta', 'blush', 'white', 'cream'], 'poppy');
    const berries = [[[0, 0.28, 1.08]], [[-0.22, 0.31, 1], [0.22, 0.25, 0.92]], [[0.02, 0.4, 0.8], [-0.27, 0.27, 0.84], [0.26, 0.23, 0.8]]][variant];
    let at = null;
    for (const [bx, by, s0] of berries) {
      const s = s0 * z, x = bx * z, y = by * z, bw = 0.24 * s, bh = 0.3 * s, c = [x, y], poly = [];
      for (let j = 0; j < 28; j++) { const t = j / 28 * TAU, q = Math.cos(t), f = 0.5 + 0.5 * Math.pow((1 + q) / 2, 0.62); poly.push([x + Math.sin(t) * bw * f * 1.13, y + q * bh * (q > 0 ? 0.86 : 1)]); }
      const a = [x * 0.15, 0.04], b = [x * 0.35, y + bh * 1.75], d = [x, y + bh * 0.8], arc = []; for (let i = 0; i <= 10; i++) { const t = i / 10; arc.push([(1 - t) ** 2 * a[0] + 2 * t * (1 - t) * b[0] + t * t * d[0], (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * b[1] + t * t * d[1]]); }
      strand(arc, 0.02, 0.018);
      fruit(poly, c, bw, bh, ink, { gap: edged(ink) });
      for (let r = 0; r < 5; r++) { const m = [4, 5, 4, 3, 2][r]; for (let q = 0; q < m; q++) p.dot(x + (q - (m - 1) / 2) * bw * 0.4 + wob(0.006), y + (0.52 - r * 0.29) * bh + wob(0.006), 0.0095 * s, isPale(ink) ? [1, 0.7, 0.1] : P_SEED, 0.0145 * s); }
      p.next(0.5); calyx([x, y + bh * 0.83], 0.135 * s, 7);
      if (!at) at = c;
    }
    return finish(at[0], at[1], 0.42 * z, 0.7 * z);
  }
  if (kind === 'carrot') {
    const w = 0.56 * z, ht = 0.6 * z, top = [0, ht * 0.95], ink = real(['tangerine', 'marigold', 'coral', 'butter', 'cream', 'plum', 'poppy'], 'tangerine');
    p.hold(top[1]);
    for (let i = 0; i < 7; i++) {
      const a = PI * (0.2 + 0.6 * [0, 6, 1, 5, 2, 4, 3][i] / 6) + wob(0.05), len = (0.6 + rng.f() * 0.14) * z, pts = [];
      for (let j = 0; j <= 6; j++) { const t = j / 6; pts.push([top[0] + Math.cos(a) * len * t, top[1] + Math.sin(a) * len * t - len * 0.1 * t * t * Math.abs(Math.cos(a)) * 2]); }
      strand(pts, 0.026, 0.012);
      for (let j = 2; j <= 6; j++) for (const sd of j === 6 ? [0] : [-1, 1]) leaf(pts[j], a + sd * 0.85, 0.115 * z * (1.15 - j * 0.07), 0.06 * z, { ink: (j + i) % 2 ? P_LEAF() : P_LEAF2(), curl: 0, plain: true, n: 4 });
    }
    p.hold(0); p.front += 0.2;
    const poly = [[-0.36, -0.06], [-0.4, 0.2], [-0.5, 0.55], [-0.53, 0.78], [-0.44, 0.95], [-0.22, 1.03], [0, 0.97], [0.22, 1.03], [0.44, 0.95], [0.53, 0.78], [0.5, 0.55], [0.4, 0.2], [0.36, -0.06], [0, -0.1]].map(([x, y]) => [x * w, y * ht]);
    const soft = []; poly.forEach((a, i) => { const b = poly[(i + 1) % poly.length]; soft.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); });
    fruit(soft, [0, ht * 0.5], w * 0.5, ht * 0.6, ink);
    for (const [x0, x1, y] of [[-0.42, -0.1, 0.62], [0.08, 0.44, 0.74], [-0.36, 0.02, 0.28], [0.1, 0.38, 0.4], [-0.2, 0.1, 0.46], [0.02, 0.3, 0.12]]) p.line([[x0 * w, y * ht], [(x0 + x1) / 2 * w, (y - 0.02) * ht], [x1 * w, y * ht]], 0.014, deeper(ink, 1.1));
    p.next(); gleam([[-w * 0.34, ht * 0.86], [-w * 0.38, ht * 0.7], [-w * 0.35, ht * 0.5]], 0.024 * z);
    return finish(0, ht * 0.6, w * 0.6, ht * 1.9);
  }
  if (kind === 'pumpkin') {
    const rw = 0.44 * z, rh = 0.33 * z, c = [0, rh * 0.93], ink = real(['tangerine', 'marigold', 'butter', 'cream', 'peach', 'coral', 'mint', 'sky'], 'tangerine');
    p.hold(0);
    leaf([-rw * 0.5, 0.04], PI - 0.45, rw * 1.02, rw * 0.7, { plain: true }); leaf([rw * 0.5, 0.04], 0.45, rw * 1.02, rw * 0.7, { ink: P_LEAF2(), plain: true });
    const st = [c[0], c[1] + rh * 0.84];
    strand([[st[0], st[1] - 0.03], [st[0] + 0.01 * z, st[1] + 0.06 * z], [st[0] + 0.05 * z, st[1] + 0.13 * z], [st[0] + 0.11 * z, st[1] + 0.16 * z]], 0.085 * z, 0.06 * z, P_DARK());
    for (const [x, w2] of [[-0.64, 0.38], [0.64, 0.38], [-0.34, 0.42], [0.34, 0.42], [0, 0.36]]) { const q = [c[0] + x * rw, c[1] - Math.abs(x) * rh * 0.04]; p.round(circle(q, w2 * rw, rh * (1 - Math.abs(x) * 0.16), 24), q, fruitInk(c, rw, rh, ink), { gap: edged(ink) }); }
    gleam([[-rw * 0.5, c[1] + rh * 0.5], [-rw * 0.56, c[1] + rh * 0.2], [-rw * 0.54, c[1] - rh * 0.08]], 0.024 * z);
    const curl = []; for (let i = 0; i <= 18; i++) { const t = i / 18 * PI * 3.4, r = (0.012 + 0.05 * (1 - i / 18)) * z; curl.push([st[0] - 0.06 * z - 0.07 * z * i / 18 + Math.cos(t) * r, st[1] + 0.07 * z + Math.sin(t) * r]); }
    p.line(curl, 0.013, P_STEM(), 0.009); p.next();
    return finish(c[0], c[1], rw, rh * 2.2);
  }
  if (kind === 'tomato') {
    p.hold(null); strand([[0.1, 0], [0.1, h * 0.5], [0.1, h * 1.08]], 0.026, 0.024, inksOf('#b88a55'));
    const s = stemTo(lean * h * 0.5, h, 0.034, 0.024);
    leavesUp(s, 7, 0.34 * z, 0.17 * z, 0.1, 0.135); crown(s, 0.24 * z);
    const ink = real(['poppy', 'tangerine', 'marigold', 'butter', 'rose', 'coral'], 'poppy');
    const hang = [[[0.4, 1], [0.6, -1], [0.82, 1]], [[0.36, 1], [0.52, -1], [0.7, 1], [0.88, -1]], [[0.4, -1], [0.62, 1], [0.84, -1]]][variant];
    let at = null;
    hang.forEach(([t, sd], i) => {
      const f = along(s, t), r = 0.165 * z * (1 - i * 0.06), c = [f[0] + sd * r * 1.12, f[1] - r * 0.8];
      p.hold(f[1]); p.next(40);
      p.line(bend(f, [f[0] + sd * r * 0.75, f[1] + r * 0.26], [c[0], c[1] + r * 0.85]), 0.018, P_STEM(), 0.016); p.next();
      fruit(circle(c, r * 1.07, r * 0.97, 24), c, r, r, ink); gleam([[c[0] - r * 0.62, c[1] + r * 0.18], [c[0] - r * 0.5, c[1] + r * 0.46], [c[0] - r * 0.25, c[1] + r * 0.62]], 0.026 * z);
      calyx([c[0], c[1] + r * 0.88], r * 0.62, 5);
      if (!at) at = c;
    });
    const m = along(s, 0.6); return finish(m[0], m[1], 0.36 * z, h);
  }
  if (kind === 'corn') {
    const s = stemTo(lean * h * 0.4, h, 0.06, 0.03);
    for (let i = 0; i < 5; i++) { const a = PI * (0.34 + i * 0.08), t = s[s.length - 1]; p.hold(t[1]); p.line([t, [t[0] + Math.cos(a) * 0.14 * z, t[1] + Math.sin(a) * 0.2 * z], [t[0] + Math.cos(a) * 0.24 * z, t[1] + Math.sin(a) * 0.3 * z]], 0.022, [0.18, 0.9, 0.1], 0.012); }
    p.next();
    for (let i = 0; i < 6; i++) { const t = 0.08 + i * 0.15, f = along(s, t), right = (i + variant) % 2 === 0; p.hold(f[1]); leaf(f, right ? 0.95 : PI - 0.95, (0.56 - t * 0.2) * z, 0.12 * z, { curl: right ? -1.15 : 1.15, ink: i % 2 ? P_LEAF2() : P_LEAF(), n: 12, plain: true }); }
    const cobs = variant === 2 ? [[0.44, 1], [0.64, -1]] : [[0.5, variant ? -1 : 1]];
    let at = null;
    for (const [t, sd] of cobs) {
      const f = along(s, t), cw = 0.135 * z, ch = 0.36 * z, tip = sd * 0.22, c = [f[0] + sd * cw * 1.05, f[1] + ch * 0.35];
      const turn = ([x, y]) => [c[0] + x * Math.cos(tip) + y * Math.sin(tip), c[1] - x * Math.sin(tip) + y * Math.cos(tip)];
      p.hold(c[1]); p.next(30);
      for (let j = 0; j < 5; j++) p.line([turn([0, ch * 0.9]), turn([(j - 2) * cw * 0.2, ch * 1.1]), turn([(j - 2) * cw * 0.46, ch * 1.24])], 0.012, [0.5, 0.85, 0.25], 0.008);
      p.next();
      const body = circle([0, 0], cw, ch, 24).map(([x, y]) => turn([x * (1 - 0.28 * Math.max(0, y / ch)), y]));
      p.round(body, c, shadeRound(c, ch * 0.7, [0.06, 0.95, 0], 0.02));
      for (let r = -6; r <= 6; r++) for (let q = -2; q <= 2; q++) { const x = (q + (r % 2 ? 0.5 : 0)) * cw * 0.36, y = r * ch * 0.145; if ((x / cw) ** 2 + (y / ch) ** 2 < 0.74) { const d = turn([x * (1 - 0.28 * Math.max(0, y / ch)), y]); p.dot(d[0], d[1], cw * 0.135, [0.28, 1, 0.02], ch * 0.052, -tip, 7); } }
      p.next();
      const foot = turn([0, -ch * 1.04]);
      for (const [a, len, w] of [[PI / 2 - tip + 0.36, ch * 1.75, cw * 1.25], [PI / 2 - tip - 0.36, ch * 1.6, cw * 1.25], [PI / 2 - tip, ch * 0.95, cw * 1.35]]) leaf(foot, a, len, w, { ink: P_LEAF2(), curl: a > PI / 2 - tip ? 0.12 : a < PI / 2 - tip ? -0.12 : 0, plain: true, n: 10 });
      if (!at) at = c;
    }
    return finish(at[0], at[1], 0.34 * z, h);
  }
  if (kind === 'cabbage') {
    const red = ['plum', 'violet', 'magenta', 'lilac'].includes(spec.petal), outer = inksOf(red ? '#8a4f9e' : '#5fa856'), inner = inksOf(spec.golden ? FLOWER_HEX.gold : red ? '#b47cc4' : '#b8dd8a'), rw = 0.42 * z, c = [0, rw * 0.66];
    p.hold(rw * 0.75);
    for (const [a, l] of [[1.25, 1.12], [PI - 1.25, 1.12], [0.68, 1.1], [PI - 0.68, 1.1], [0.14, 1.04], [PI - 0.14, 1.04], [-0.36, 0.84], [PI + 0.36, 0.84], [-0.92, 0.6], [PI + 0.92, 0.6], [-PI / 2, 0.52]]) {
      const b = blade([0, rw * 0.36], a, 0, rw * l, rw * 0.95, 'wide', { ruffle: 0.045, n: 18 });
      p.strip(b.A, b.M, b.B, i => inkMix(inkAdd(outer, [0.1, 0, 0.15]), outer, i), {});
      p.line([b.q(0.1), b.q(0.5), b.q(0.9)], 0.018, inkThin(inner, 0.3)); for (const sd of [-1, 1]) for (const t of [0.3, 0.5, 0.68]) p.line([b.q(t), b.q(t + 0.12, sd * 0.4), b.q(t + 0.2, sd * 0.74)], 0.011, inkThin(inner, 0.3));
      p.next();
    }
    const r = rw * 0.68;
    fruit(circle(c, r, r * 0.92, 28, 0.015), c, r, r, inner);
    for (const [a, len, w, curl] of [[PI * 0.78, 1.5, 1.35, -0.75], [PI * 0.2, 1.4, 1.2, 0.75]]) {
      const b = blade([c[0] - Math.cos(a) * r * 0.62, c[1] - r * 0.84], a * 0.55 + PI * 0.225, 0, r * len, r * w, 'wide', { curl: curl * 0.4, n: 12 });
      const keep = L => L.map(([x, y]) => { const d = Math.hypot(x - c[0], (y - c[1]) / 0.92), m = r * 0.985; return d > m ? [c[0] + (x - c[0]) * m / d, c[1] + (y - c[1]) * m / d] : [x, y]; });
      const A = keep(b.A), M = keep(b.M), B = keep(b.B), ink = fruitInk(c, r, r, inkAdd(inner, red ? [0.05, 0, 0.04] : [0, 0.05, 0.05]));
      p.strip(A, M, B, i => { const q = M[Math.round(i * (M.length - 1))]; return ink(q[0], q[1]); }, {});
      p.line([M[1], M[5], M[10]], 0.016, inkThin(inner, 0.25)); p.next(0.5);
    }
    return finish(c[0], c[1], rw, rw * 1.3);
  }
  if (kind === 'watermelon') {
    const rw = 0.43 * z, rh = 0.29 * z, c = [-rw * 0.1, rh * 0.95], rind = inksOf('#58ad46');
    p.hold(0);
    leaf([-rw * 0.62, 0.05], PI - 0.6, rw * 0.9, rw * 0.62, { plain: true }); leaf([rw * 0.35, rh * 1.35], 0.75, rw * 0.75, rw * 0.5, { ink: P_LEAF2(), plain: true });
    fruit(circle(c, rw, rh, 30), c, rw, rh, rind);
    for (const q of [-0.8, -0.48, -0.16, 0.16, 0.48, 0.8]) { const pts = []; for (let i = 0; i <= 12; i++) { const t = i / 12, y = rh * 0.955 * (1 - 2 * t), x = q * rw * Math.sqrt(Math.max(0, 1 - (y / rh) ** 2)); pts.push([c[0] + x + Math.sin(t * 19 + q * 9) * rw * 0.018 * Math.sin(t * PI), c[1] + y]); } const m = Math.floor(pts.length / 2); p.line(pts.slice(0, m + 1).reverse(), 0.062 * z, [0.12, 1, 1], 0.01); p.line(pts.slice(m), 0.062 * z, [0.12, 1, 1], 0.01); }
    p.next(); gleam([[c[0] - rw * 0.7, c[1] + rh * 0.25], [c[0] - rw * 0.56, c[1] + rh * 0.52], [c[0] - rw * 0.34, c[1] + rh * 0.7]], 0.024 * z);
    const flesh = real(['poppy', 'rose', 'coral', 'magenta', 'butter', 'peach'], 'rose'), sr = 0.28 * z, sc = [rw * 0.62, sr * 0.95];
    const half = r => { const l = []; for (let i = 0; i <= 18; i++) { const t = PI + PI * i / 18; l.push([sc[0] + Math.cos(t) * r, sc[1] + Math.sin(t) * r * 0.92]); } return l; };
    p.next(20);
    p.round(half(sr), [sc[0], sc[1] - sr * 0.4], rind, { rings: [0.5] }); p.flat(half(sr * 0.9), NO_INK, [sc[0], sc[1] - sr * 0.3]); p.next(); p.flat(half(sr * 0.8), flesh, [sc[0], sc[1] - sr * 0.3]); p.next();
    for (let i = 0; i < 6; i++) { const a = PI * (1.14 + i * 0.145); p.dot(sc[0] + Math.cos(a) * sr * (i % 2 ? 0.58 : 0.42), sc[1] + Math.sin(a) * sr * (i % 2 ? 0.54 : 0.4) - 0.01, 0.0105 * z + 0.002, P_NIGHT, 0.019 * z + 0.002, a + PI / 2); }
    p.next();
    return finish(c[0], c[1], rw, rh * 2);
  }
  if (kind === 'aubergine' || kind === 'pepper') {
    const egg = kind === 'aubergine', s = stemTo(lean * h * 0.6, h, 0.036, 0.024);
    leavesUp(s, 6, (egg ? 0.36 : 0.33) * z, (egg ? 0.24 : 0.17) * z, 0.12, 0.165); crown(s, (egg ? 0.28 : 0.24) * z);
    const ink = egg ? real(['plum', 'violet', 'magenta', 'lilac', 'white', 'cream'], 'plum') : real(['poppy', 'tangerine', 'marigold', 'butter', 'mint'], 'poppy');
    const gap = edged(ink), spots = egg ? (variant === 1 ? [[0.62, 1], [0.8, -1], [0.97, 1]] : [[0.68, variant ? -1 : 1], [0.92, variant ? 1 : -1]]) : (variant === 2 ? [[0.5, 1], [0.7, -1], [0.92, 1]] : [[0.56, variant ? -1 : 1], [0.84, variant ? 1 : -1]]);
    spots.forEach(([t, sd], i) => {
      const f = along(s, t), z2 = z * (1 - i * 0.07);
      p.hold(f[1]); p.next(40);
      if (egg) {
        const fw = 0.14 * z2, fh = 0.235 * z2, c = [f[0] + sd * fw * 1.35, f[1] - fh * 0.92], poly = [];
        for (let j = 0; j < 26; j++) { const a = j / 26 * TAU, sn = Math.sin(a); poly.push([c[0] + Math.cos(a) * fw * (0.72 - 0.28 * sn), c[1] + sn * fh]); }
        strand(bend(f, [f[0] + sd * fw * 0.8, f[1] + 0.055 * z2], [c[0], c[1] + fh * 0.96]), 0.024, 0.026);
        fruit(poly, c, fw, fh, ink, { gap }); gleam([[c[0] - fw * 0.28, c[1] + fh * 0.4], [c[0] - fw * 0.5, c[1]], [c[0] - fw * 0.52, c[1] - fh * 0.4]], 0.026 * z2);
        calyx([c[0], c[1] + fh * 0.98], fw * 0.95, 5);
      } else {
        const pw = 0.15 * z2, ph = 0.185 * z2, c = [f[0] + sd * pw * 1.4, f[1] - ph * 1.0], ii = fruitInk(c, pw * 1.1, ph, ink);
        strand(bend(f, [f[0] + sd * pw * 0.8, f[1] + 0.055 * z2], [c[0], c[1] + ph * 0.98]), 0.026, 0.03);
        for (const [x, w2, l] of [[-0.56, 0.58, 0.94], [0.56, 0.58, 0.94], [0, 0.56, 1]]) { const q = [c[0] + x * pw, c[1]], poly = circle(q, w2 * pw, ph * l, 22).map(([a, b]) => [c[0] + (a - c[0]) * (b < c[1] ? 1 - 0.2 * (c[1] - b) / ph : 1), b]); p.round(poly, q, ii, { gap }); }
        gleam([[c[0] - pw * 0.66, c[1] + ph * 0.52], [c[0] - pw * 0.78, c[1] + ph * 0.1], [c[0] - pw * 0.68, c[1] - ph * 0.3]], 0.024 * z2);
        calyx([c[0], c[1] + ph * 0.94], pw * 0.5, 4);
      }
    });
    const m = along(s, 0.6); return finish(m[0], m[1], 0.36 * z, h);
  }
  if (kind === 'blueberry') {
    const w = 0.39 * z, hh = clamp(H * 0.8, 0.4, 0.62) * g, ink = real(['cornflower', 'sky', 'violet', 'plum', 'lilac'], 'cornflower');
    mound(w, hh, 0.98 * z);
    const bunches = [[-0.5, 0.3], [0.44, 0.42], [-0.05, 0.74], [0.16, 0.16]].slice(0, variant === 1 ? 4 : 3);
    bunches.forEach(([x, y], i) => {
      const c = [x * w, y * hh + 0.04], r = 0.062 * z;
      for (let j = 0; j < 5; j++) {
        const a = [0.6, 2.5, 3.9, 5.5, 1.6][j] + i, q = j === 4 ? [c[0], c[1]] : [c[0] + Math.cos(a) * r * 1.2, c[1] + Math.sin(a) * r * 1.05];
        fruit(circle(q, r, r, 16), q, r, r, ink, { rings: [0.5] });
        const st = []; for (let m = 0; m < 10; m++) { const b = m / 10 * TAU, l = r * (m % 2 ? 0.16 : 0.4); st.push([q[0] + r * 0.12 + Math.cos(b) * l, q[1] + r * 0.14 + Math.sin(b) * l]); } p.flat(st, inkAdd(ink, [0.5, 0, 0.5])); p.next(0.4);
      }
    });
    return finish(0, hh * 0.55, w, hh);
  }
  if (kind === 'pineapple') {
    const bw = 0.26 * z, bh = 0.35 * z, c = [0, bh + 0.05 * z], ink = [0.22, 1, 0.02];
    p.hold(0);
    for (const [a, l] of [[0.22, 1], [PI - 0.22, 1], [0.6, 0.9], [PI - 0.6, 0.9]]) leaf([0, 0.02], a, 0.5 * l * z, 0.1 * z, { ink: Math.cos(a) > 0 ? P_LEAF() : P_DARK(), curl: Math.cos(a) > 0 ? 0.25 : -0.25, plain: true });
    const top = [0, c[1] + bh * 0.84];
    for (const i of [0, 8, 1, 7, 2, 6, 3, 5, 4]) { const a = PI * (0.14 + 0.72 * i / 8); leaf(top, a, (0.3 + 0.13 * Math.sin(a) ** 3) * z, 0.1 * z, { ink: i % 2 ? P_LEAF() : P_DARK(), curl: (a < PI / 2 ? -1 : 1) * 0.3 * Math.abs(Math.cos(a)), plain: true, n: 8 }); }
    p.front += 0.02;
    fruit(circle(c, bw, bh, 28), c, bw, bh, ink);
    const inIt = (x, y) => ((x - c[0]) / bw) ** 2 + ((y - c[1]) / bh) ** 2 < 0.93, step = 0.135 * z, dark = [0.75, 1, 0.3];
    for (const d of [1, -1]) for (let q = -6; q <= 6; q++) { const pts = []; for (let j = 0; j <= 22; j++) { const t = j / 22 * 2 - 1, x = c[0] + q * step + d * t * bh * 0.72, y = c[1] + t * bh; if (inIt(x, y)) pts.push([x, y]); } if (pts.length > 1) p.line(pts, 0.0115, dark, 0.0115); }
    for (let a = -5; a <= 5; a++) for (let b = -6; b <= 6; b++) { if ((a + b) % 2 === 0) continue; const x = c[0] + a * step / 2, y = c[1] + b * step / 2 / 0.72; if (((x - c[0]) / bw) ** 2 + ((y - c[1]) / bh) ** 2 < 0.72) p.dot(x, y, 0.0105 * z + 0.002, dark); }
    p.next();
    return finish(c[0], c[1], 0.36 * z, top[1] + 0.4 * z);
  }
  if (kind === 'crystal') {
    const s = upright(h, { up: 2, to: 0.55, w0: 0.03 }), t = s[s.length - 1], c = [t[0], t[1] - 0.02], side = twoTone ? acc : deeper(pet, 0.9);
    p.hold(c[1]);
    for (const i of [0, 4, 1, 3, 2]) {
      const a = PI / 2 + (i - 2) * 0.46 + wob(0.04), len = (0.56 + (i === 2 ? 0.2 : i % 2 ? 0.08 : 0)) * z, w = (i === 2 ? 0.25 : 0.215) * z, ca = Math.cos(a), sa = Math.sin(a), f = 0.4, at = (u, v) => [c[0] + ca * u - sa * v, c[1] + sa * u + ca * v];
      const A = [at(0, 0.012), at(len * f, w / 2), at(len, 0.003)], M = [at(0, 0), at(len * f, w * 0.06), at(len, 0)], B = [at(0, -0.012), at(len * f, -w / 2), at(len, -0.003)];
      const white = isPale(pet);
      p.strip(A, M, B, (q, sd) => (sd > 0 ? inkMix(deeper(pet, 0.3), inkThin(pet, 0.5), q) : inkMix(deeper(side, 0.5), side, q)), { split: true, gap: edged(pet) });
      p.line([at(len * 0.5, w * 0.3), at(len * 0.68, w * 0.18), at(len * 0.84, w * 0.08)], 0.017 * z, NO_INK, 0.005); p.next();
    }
    leaf(c, PI / 2 + 1.05, 0.16 * z, 0.08 * z, { plain: true, curl: 0, n: 6 }); leaf(c, PI / 2 - 1.05, 0.16 * z, 0.08 * z, { plain: true, curl: 0, n: 6, ink: P_LEAF2() });
    twinkles([c[0], c[1] + 0.35 * z], 0.52 * z);
    return done(c[0], c[1] + 0.34 * z, 0.42 * z, h);
  }
  if (kind === 'lantern') {
    const d = variant === 2 ? -1 : 1, P1 = [0, h * 1.3], P2 = [d * 1.04 * z, h * 0.78], B = t => [2 * (1 - t) * t * P1[0] + t * t * P2[0], 2 * (1 - t) * t * P1[1] + t * t * P2[1]];
    const shift = -d * 0.44 * z, arc = []; for (let i = 0; i <= 22; i++) { const q = B(i / 22); arc.push([q[0] + shift * pStep(0, 0.5, i / 22) * 0.6, q[1]]); }
    p.hold(0); leaf([0, 0.01], 0.6, 0.32 * z, 0.13 * z); leaf([0, 0.01], PI - 0.6, 0.32 * z, 0.13 * z, { ink: P_LEAF2() });
    p.hold(null); strand(arc, 0.036, 0.018);
    for (const [t, sd] of [[0.2, 1], [0.36, -1], [0.52, 1]]) { const f = along(arc, t); p.hold(f[1]); leaf(f, sd * d > 0 ? 0.5 : PI - 0.5, 0.24 * z, 0.11 * z, { ink: sd > 0 ? P_LEAF() : P_LEAF2() }); }
    const ts = variant === 1 ? [0.5, 0.68, 0.84, 1] : [0.54, 0.78, 1], glow = [0, 0.75, 0];
    let at = null;
    ts.forEach((t, i) => {
      const q = along(arc, t), z2 = z * (0.78 + 0.1 * i) * (variant === 1 ? 0.8 : 1), lw = 0.165 * z2, lh = 0.22 * z2, c = [q[0], q[1] - lh * 1.5];
      p.hold(c[1]); p.next(60);
      p.line([q, [q[0], c[1] + lh]], 0.011, P_DARK(), 0.011); p.next();
      for (let j = 0; j < 12; j++) { const a = j / 12 * TAU; p.dot(c[0] + Math.cos(a) * lw * 1.42, c[1] + Math.sin(a) * lh * 1.36, 0.0115 * z2, glow); }
      const white = isPale(pet);
      p.round(circle(c, lw, lh, 24), c, (x, y) => inkMix(inkMix(pet, glow, 0.75), white ? inkAdd(pet, [0.08, 0.3, 0.02]) : pet, pStep(0.1, 0.85, Math.hypot((x - c[0]) / lw, (y - c[1]) / lh))), { rings: [0.75, 0.5, 0.25], gap: edged(pet) });
      for (const r of [-0.62, 0, 0.62]) { const l = []; for (let j = 0; j <= 8; j++) { const y = lh * 0.94 * (1 - j / 4); l.push([c[0] + r * lw * Math.sqrt(Math.max(0, 1 - (y / lh) ** 2)), c[1] + y]); } p.line(l, 0.0095, white ? [0.3, 0.3, 0.4] : deeper(pet, 0.9), 0.0095); }
      p.next();
      for (const sd of [1, -1]) { const y = c[1] + sd * lh; p.flat([[c[0] - lw * 0.42, y - sd * 0.02 * z2], [c[0] + lw * 0.42, y - sd * 0.02 * z2], [c[0] + lw * 0.3, y + sd * 0.028 * z2], [c[0] - lw * 0.3, y + sd * 0.028 * z2]], P_NIGHT); }
      p.line([[c[0], c[1] - lh], [c[0], c[1] - lh - 0.07 * z2]], 0.02 * z2, P_POLLEN, 0.008); p.next();
      at = c;
    });
    if (spec.golden) twinkles(at, 0.4 * z, 5);
    const m = along(arc, 0.8); return done(m[0], m[1] - 0.2 * z, 0.45 * z, h);
  }
  // the beanstalk: two vines twisting round each other, up into a little cloud
  const turns = 3.2, amp = 0.2 * z, vine = ph => { const pts = []; for (let i = 0; i <= 54; i++) { const t = i / 54; pts.push([Math.sin(t * PI * turns + ph) * amp * (1 - t * 0.35), h * t]); } return pts; };
  p.hold(null);
  const back = vine(PI), front = vine(0);
  const L = [];
  for (let i = 0; i < 9; i++) { const t = 0.1 + i * 0.095, sd = i % 2 ? 1 : -1; L.push([along(i % 2 ? front : back, t), sd, (0.5 - t * 0.16) * z, i]); }
  strand(back, 0.075, 0.05, P_DARK(), { lay: true });
  for (const [f, sd, size, i] of L) if (i % 2 === 0) { p.hold(f[1]); leaf(f, sd > 0 ? R(0.2, 0.5) : PI - R(0.2, 0.5), size, size * 0.6, { ink: P_LEAF2(), plain: true }); }
  p.hold(null); p.front += 0.004; strand(front, 0.085, 0.055, P_STEM());
  for (const [f, sd, size, i] of L) {
    p.hold(f[1]);
    if (i % 2) leaf(f, sd > 0 ? R(0.2, 0.5) : PI - R(0.2, 0.5), size, size * 0.6, { ink: P_LEAF(), plain: true });
    if (i % 3 === 1) { const x = f[0] - sd * 0.1 * z, pod = twoTone ? acc : P_LEAF2(), b = blade([x, f[1]], -PI / 2 - sd * 0.15, 0, 0.36 * z, 0.085 * z, 'strap', { curl: sd * 0.25, n: 10 }); p.line([f, [x, f[1] + 0.02]], 0.014, P_STEM(), 0.012); p.strip(b.A, b.M, b.B, (q, s) => (s > 0 ? pod : deeper(pod, 0.45)), { split: true }); for (const t of [0.22, 0.42, 0.62, 0.8]) { const q = b.q(t); p.dot(q[0], q[1], 0.017 * z, deeper(pod, 0.9)); } p.next(); }
    if (i % 3 === 2) { const c = [f[0] + sd * 0.16 * z, f[1] + 0.13 * z]; p.line([f, c], 0.014, P_STEM(), 0.012); for (let q = 0; q < 5; q++) petal(c, PI / 2 + [0, 1, 4, 2, 3][q] * TAU / 5, 0.01, 0.11 * z, 0.11 * z, 'wide', { veins: [], n: 7 }); disc(c, 0.032 * z, inksOf(CENTRE_HEX.sun)); }
    if (i % 4 === 0) { const l = []; for (let j = 0; j <= 16; j++) { const a = j / 16 * PI * 3.2, r = (0.014 + 0.06 * (1 - j / 16)) * z; l.push([f[0] - sd * (0.09 * z + Math.cos(a) * r), f[1] + 0.07 * z + Math.sin(a) * r]); } p.line(l, 0.013, P_LEAF(), 0.009); p.next(); }
  }
  const top = [0, h * 1.0];
  p.hold(top[1]); p.next(20);
  const puff = (x, y, r) => { const c = [top[0] + x * z, top[1] + y * z]; p.round(circle(c, r * z, r * z * 0.92, 24), c, (a, b) => inkMix([0.05, 0, 0.42], [0, 0, 0.03], pStep(-0.75, 0.25, (b - c[1]) / (r * z))), { gap: -1 }); };
  for (const [x, y, r] of [[-0.46, 0.02, 0.2], [0.48, 0.03, 0.19], [-0.2, 0.2, 0.25], [0.25, 0.17, 0.24], [0.03, 0.06, 0.27]]) puff(x, y, r);
  twinkles([top[0], top[1] + 0.1 * z], 0.74 * z);
  return done(top[0], top[1] + 0.1 * z, 0.5 * z, h);
}

export { stageOf, drawFlower };
