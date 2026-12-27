import * as THREE from 'three';
import { rgb } from './palette.js';
import { U, GLSL_COMMON, VIEW_R, VIEW_U, VIEW_F } from './shared.js';
import { clamp } from './kit.js';
import { SWAY_GLSL } from './sheet.js';

// =====================================================================================================
// The plants are printed, not painted: a riso print standing in a gouache garden.
//
// Every colour is mixed from three inks (fluorescent pink, yellow and blue) laid over one another on warm white
// paper. Each ink is a screen of dots at its own angle, and each is printed a hair off the others, so thin edges of
// a single ink show round the shapes. Where one petal or leaf lies over another, a fine line of bare paper is left
// between them; pale pieces get a fine violet edge instead.
//
// A shape is triangles that carry, at every corner, how much of each ink goes there, how far that corner is from
// the shape's edge and which way is in (for the inks' offsets and the line of paper), and where it is on the plant.
// The dots are fixed to the plant, not to the screen, so they move with it in the wind instead of shimmering; they
// keep about the same size at every zoom, and melt into flat tints when a plant is too small to show them.
// =====================================================================================================
const PRINT_INKS = ['#ff4aa8', '#ffe100', '#0a74c9'].map(h => rgb(h));      // pink, yellow, blue
const PRINT_PAPER = [0.985, 0.975, 0.945];
U.uDots = { value: 1 };                                  // 0: flat tints, for drawings too small for dots

// how much of each ink mixes a colour: [pink, yellow, blue], 0 to 1
const printInks = new Map();
function inksOf(hex) {
  const known = printInks.get(hex);
  if (known) return known;
  const want = rgb(hex), weight = [1, 1.4, 0.8];
  let best = Infinity, out = [0, 0, 0];
  const off = (a, b, c) => {
    let e = 0;
    for (let n = 0; n < 3; n++) {
      const v = PRINT_PAPER[n] * (1 + (PRINT_INKS[0][n] - 1) * a) * (1 + (PRINT_INKS[1][n] - 1) * b) * (1 + (PRINT_INKS[2][n] - 1) * c);
      e += (v - want[n]) ** 2 * weight[n];
    }
    return e;
  };
  for (let a = 0; a <= 20; a++) for (let b = 0; b <= 20; b++) for (let c = 0; c <= 20; c++) {
    const e = off(a / 20, b / 20, c / 20);
    if (e < best) { best = e; out = [a / 20, b / 20, c / 20]; }
  }
  printInks.set(hex, out);
  return out;
}
const inkAdd = (a, b, k = 1) => [clamp(a[0] + b[0] * k, 0, 1), clamp(a[1] + b[1] * k, 0, 1), clamp(a[2] + b[2] * k, 0, 1)];
const inkMix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const inkThin = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const NO_INK = [0, 0, 0];

// ------------------------------------------------------------------------------------------ the press
const PRINT_VERT = /* glsl */`
uniform vec3 uViewR, uViewU, uViewF;
attribute vec3 aInk;
attribute vec4 aEdge;                  // distance from the edge, which way is in (picture plane), room for a line of paper
attribute vec2 aRest;                  // where this is on the plant (metres on the picture, before the wind)
varying vec3 vInk;
varying vec4 vEdge;
varying vec2 vRest;
varying vec3 vWp;
void main(){
  vInk = aInk; vEdge = aEdge; vRest = aRest;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const glVec = v => `vec3(${v.map(x => x.toFixed(4)).join(', ')})`;
const PRINT_FRAG = /* glsl */`
${GLSL_COMMON}
uniform sampler2D uCloud;
uniform float uDots;
uniform vec4 uSweep;
varying vec3 vInk;
varying vec4 vEdge;
varying vec2 vRest;
varying vec3 vWp;
const vec3 PAPER = ${glVec(PRINT_PAPER)};
const vec3 PINK = ${glVec(PRINT_INKS[0])};
const vec3 YELLOW = ${glVec(PRINT_INKS[1])};
const vec3 BLUE = ${glVec(PRINT_INKS[2])};

// the paper a screen of dots covers, so flat tints are the same colour as the dots they stand in for
float tintOf(float v){ float x = min(v, 1.0 - v); float a = 0.64 * x + 0.72 * x * x; return v < 0.5 ? a : 1.0 - a; }
float dotsAt(vec2 d, float pitch){
  vec2 r = vec2(dot(vRest, d), dot(vRest, vec2(-d.y, d.x))) * 6.2831853 / pitch;
  return 0.5 - 0.25 * (cos(r.x) + cos(r.y));
}
float screenOf(float v, vec2 d, float pitch, float soft, float flatten){
  float th = dotsAt(d, pitch);
  float dots = v > 0.955 ? 1.0 : smoothstep(th - soft, th + soft, v) * smoothstep(0.0, 0.03, v);
  return mix(dots, tintOf(clamp(v, 0.0, 1.0)), flatten);
}
float grain(vec2 p){
  vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

void main(){
  if (uSweep.w < 1.0) {
    vec2 q = (pictureOf(vWp) - uSweep.xy) / uSweep.z;
    float along = 0.5 + 0.5 * (q.x * 0.55 - q.y * 0.83);
    float rag = texture2D(uCloud, pictureOf(vWp) / 3.0 + vec2(0.23, 0.61)).r;
    if (along > uSweep.w * 1.5 - 0.25 + (rag - 0.5) * 0.3) discard;
  }
  float px = uUpp, css = uUpp * uDpr;                        // a device pixel and a CSS pixel, in metres
  vec3 ink = clamp(vInk, 0.0, 1.0);

  // the line of bare paper where this lies over another piece (pale pieces have a fine violet edge instead, all
  // the way round, so a white flower still shows on white paper)
  float room = abs(vEdge.w);
  float line = min(room, clamp(0.0095, 0.55 * css, 1.7 * css));
  float edged = 0.0;
  if (vEdge.w < 0.0) {
    edged = 1.0 - smoothstep(line * 0.5 - px * 0.6, line * 0.5 + px * 0.6, vEdge.x);
    line = 0.0;
  }
  // each ink a hair off the others
  float off = min(0.0075, 1.7 * css);
  vec3 in3 = vEdge.x - line - off * vec3(dot(vec2(0.95, 0.45), vEdge.yz), 0.0, dot(vec2(-0.75, -0.6), vEdge.yz));
  vec3 there = smoothstep(vec3(-1.4 * px), vec3(0.0), in3);

  // dots about the same size on screen at every zoom (reprinted at each half-doubling of it, so they stay put on the
  // plant in between), but never coarser than 1/32 m, or a petal would be only a dot or two wide; once those are
  // too fine to see, flat tints instead
  float want = max(2.4 * uDpr, 4.4) * px;
  float pitch = exp2(min(floor(log2(want) * 2.0 + 0.5) * 0.5, -5.0));
  float soft = 0.95 * px / pitch;
  float flatten = 1.0 - uDots * smoothstep(2.3, 4.4, pitch / px);
  vec3 cov = vec3(
    screenOf(ink.x, vec2(0.2579, 0.9662), pitch, soft, flatten),
    screenOf(ink.y, vec2(0.9928, 0.1197), pitch, soft, flatten),
    screenOf(ink.z, vec2(0.7038, 0.7104), pitch, soft, flatten)) * there;

  // ink never goes down quite evenly, and leaves the odd pinhole
  float cloud = texture2D(uCloud, vRest / 1.1 + vec2(0.11, 0.37)).r;
  cov *= 0.9 + 0.1 * smoothstep(0.2, 0.8, cloud);
  float close = smoothstep(70.0, 160.0, 1.0 / css) * uDots;
  vec3 holes = vec3(grain(vRest * 310.0), grain(vRest * 310.0 + 40.0), grain(vRest * 310.0 + 90.0));
  cov *= 1.0 - 0.75 * close * smoothstep(0.88, 0.97, holes);

  vec3 c = PAPER * mix(vec3(1.0), PINK, cov.x) * mix(vec3(1.0), YELLOW, cov.y) * mix(vec3(1.0), BLUE, cov.z);
  c *= mix(vec3(1.0), mix(vec3(1.0), PINK, 0.34) * mix(vec3(1.0), BLUE, 0.42), edged);       // solid, so it stays a line
  gl_FragColor = vec4(c, 1.0);
}`;

function printMaterial(sway) {
  const m = new THREE.ShaderMaterial({
    vertexShader: PRINT_VERT, fragmentShader: PRINT_FRAG, side: THREE.DoubleSide,
    uniforms: { ...U, uSweep: { value: new THREE.Vector4(0, 0, 1, 1) } },
  });
  if (sway) {
    m.uniforms.uSwayK = { value: new THREE.Vector2(sway.base ?? 0, sway.amp ?? 1) };
    m.vertexShader = m.vertexShader
      .replace('void main(){', 'uniform float uTime;\n' + SWAY_GLSL + 'void main(){')
      .replace('  vWp = wp.xyz;', '  wp.xyz = swayAt(wp.xyz);\n  vWp = wp.xyz;');
  }
  return m;
}

// everything printed on a sheet
class PrintSet {
  constructor() { this.pos = []; this.ink = []; this.edge = []; this.rest = []; this.idx = []; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aInk', new THREE.Float32BufferAttribute(this.ink, 3));
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(this.edge, 4));
    g.setAttribute('aRest', new THREE.Float32BufferAttribute(this.rest, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// ------------------------------------------------------------------------------------------ shapes
const pLerp = (a, b, t) => a + (b - a) * t;
const pStep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;
// how wide a petal or leaf is along its length (0 the foot, 1 the tip), as a share of its widest
const cap = (t, k) => (t > k ? Math.sqrt(Math.max(0, 1 - ((t - k) / (1 - k)) ** 2)) : 1);
const PROFILES = {
  round: t => pLerp(0.34, 1, pStep(0, 0.62, t)) * cap(t, 0.68),
  strap: t => pLerp(0.5, 1, pStep(0, 0.55, t)) * cap(t, 0.86),
  wide: t => pLerp(0.3, 1, pStep(0, 0.5, t)) * cap(t, 0.55),
  point: t => Math.max(0, Math.sin(Math.PI * Math.pow(t * 0.93 + 0.07, 0.86))) ** 0.9,
  leaf: t => Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.82))) ** 0.95,
  tulip: t => pLerp(0.35, 1, pStep(0, 0.4, t)) * Math.max(0, 1 - Math.pow(Math.max(0, (t - 0.34) / 0.66), 1.7)),
  bud: t => Math.max(0, Math.sin(Math.PI * Math.pow(t * 0.96 + 0.04, 0.72))) ** 0.8,
};
const insidePoly = (poly, x, y) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
};

// Prints one plant. Points are metres on the picture from where the plant meets the soil: x right, y up. The stem
// stands straight up, so plants hide one another properly; a head or a leaf faces the viewer about its own anchor
// (`hold(y)`), so the sun sees it and it casts a shadow.
const PRINT_EDGE = 0.024;              // how far in from an edge its line of paper and its offset inks can reach
class PlantPrint {
  constructor(S, base) {
    this.P = S.printed || (S.printed = new PrintSet());
    this.S = S; this.base = base;
    this.front = 0.006; this.y0 = null; this.under = [];
  }
  hold(y = null) { this.y0 = y; return this; }
  // a point of the picture, in the sheet's space
  at(x, y, toward = 0) {
    const a = this.y0 === null ? y : this.y0, up = y - a, b = this.base;
    return [
      b[0] + VIEW_R.x * x + VIEW_U.x * up - VIEW_F.x * toward,
      b[1] + a / VIEW_U.y + VIEW_U.y * up - VIEW_F.y * toward,
      b[2] + VIEW_R.z * x + VIEW_U.z * up - VIEW_F.z * toward,
    ];
  }
  v(x, y, ink, d = 1, nx = 0, ny = 0, gap = 0) {
    const P = this.P, p = this.at(x, y, this.front);
    P.pos.push(p[0], p[1], p[2]); P.ink.push(ink[0], ink[1], ink[2]); P.edge.push(d, nx, ny, gap); P.rest.push(x, y);
    if (p[1] > this.S.top) this.S.top = p[1];
    return P.pos.length / 3 - 1;
  }
  tri(a, b, c) { this.P.idx.push(a, b, c); }
  quad(a, b, c, d) { this.P.idx.push(a, b, c, b, d, c); }        // a-b along one side, c-d along the other
  // is there already something of this plant just outside this point of an edge?
  over(x, y, nx, ny) {
    const qx = x - nx * 0.013, qy = y - ny * 0.013;
    for (const u of this.under) if (qx > u.x0 && qx < u.x1 && qy > u.y0 && qy < u.y1 && insidePoly(u.poly, qx, qy)) return true;
    return false;
  }
  lay(poly) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    this.under.push({ poly, x0, y0, x1, y1 });
  }
  next(k = 1) { this.front += 0.0007 * k; }

  // a long shape (petal, leaf, stem) given by its two sides and the line between them. ink(t, s): the ink t of
  // the way along, on side s (1 the first side, -1 the other, 0 the middle)
  strip(A, M, B, ink, { gap = 1, split = false, lay = true } = {}) {
    const n = M.length - 1;
    const row = [];
    const normal = (L, i) => {
      const p = L[Math.max(0, i - 1)], q = L[Math.min(n, i + 1)];
      let nx = -(q[1] - p[1]), ny = q[0] - p[0];
      const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const j = clamp(i, 1, n - 1);                      // judged a step in from the ends, where the sides meet
      if (nx * (M[j][0] - L[j][0]) + ny * (M[j][1] - L[j][1]) < 0) { nx = -nx; ny = -ny; }
      return [nx, ny];
    };
    for (let i = 0; i <= n; i++) {
      const t = i / n, out = [];
      for (const [L, s] of [[A, 1], [B, -1]]) {
        const half = Math.hypot(L[i][0] - M[i][0], L[i][1] - M[i][1]), w = Math.min(PRINT_EDGE, half * 0.8), k = Math.min(1, half / 0.018);
        const [nx, ny] = normal(L, i), edge = ink(t, s);
        const g = gap && half > 0.004 && (gap < 0 || this.over(L[i][0], L[i][1], nx, ny)) ? gap * Math.min(0.02, half * 0.5) : 0;
        out.push([
          this.v(L[i][0], L[i][1], edge, 0, nx * k, ny * k, g),
          this.v(L[i][0] + nx * w, L[i][1] + ny * w, inkMix(edge, ink(t, split ? s * 0.01 : 0), half ? w / half : 0), w, nx * k, ny * k, g),
          this.v(M[i][0], M[i][1], ink(t, split ? s * 0.01 : 0), half, 0, 0, 0),
        ]);
      }
      row.push(out);
    }
    for (let i = 0; i < n; i++) for (const s of [0, 1]) {
      const a = row[i][s], b = row[i + 1][s];
      this.quad(a[0], b[0], a[1], b[1]); this.quad(a[1], b[1], a[2], b[2]);
    }
    if (lay) this.lay([...A, ...B.slice().reverse()]);
    this.next();
  }

  // a shape round a middle c (a disc, a fruit, a leaf mound). ink(x, y) or one ink for all of it
  round(poly, c, ink, { gap = 1, rings = [0.6, 0.28], lay = true } = {}) {
    const n = poly.length, at = typeof ink === 'function' ? ink : () => ink;
    let area = 0;
    for (let i = 0; i < n; i++) { const p = poly[i], q = poly[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    const turn = area >= 0 ? 1 : -1, edge = [], inner = [], loops = rings.map(() => []);
    for (let i = 0; i < n; i++) {
      const p = poly[i], a = poly[(i + n - 1) % n], b = poly[(i + 1) % n];
      let nx = -(b[1] - a[1]) * turn, ny = (b[0] - a[0]) * turn;
      const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const R = Math.hypot(p[0] - c[0], p[1] - c[1]), w = Math.min(PRINT_EDGE, R * 0.34), k = Math.min(1, R / 0.03);
      const g = gap && (gap < 0 || this.over(p[0], p[1], nx, ny)) ? gap * Math.min(0.02, R * 0.4) : 0;
      edge.push(this.v(p[0], p[1], at(p[0], p[1]), 0, nx * k, ny * k, g));
      const ix = p[0] + nx * w, iy = p[1] + ny * w;
      inner.push(this.v(ix, iy, at(ix, iy), w, nx * k, ny * k, g));
      rings.forEach((r, j) => { const x = c[0] + (p[0] - c[0]) * r, y = c[1] + (p[1] - c[1]) * r; loops[j].push(this.v(x, y, at(x, y), Math.max(w, R * (1 - r) * 0.8))); });
    }
    const mid = this.v(c[0], c[1], at(c[0], c[1]));
    const all = [edge, inner, ...loops];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (let r = 0; r + 1 < all.length; r++) this.quad(all[r][i], all[r][j], all[r + 1][i], all[r + 1][j]);
      this.tri(all[all.length - 1][i], all[all.length - 1][j], mid);
    }
    if (lay) this.lay(poly);
    this.next();
  }

  // small things printed on top: no edges of their own
  flat(pts, ink, c = null) {
    if (!c) { c = [0, 0]; for (const p of pts) { c[0] += p[0] / pts.length; c[1] += p[1] / pts.length; } }
    const m = this.v(c[0], c[1], ink), ids = pts.map(p => this.v(p[0], p[1], ink));
    for (let i = 0; i < ids.length; i++) this.tri(m, ids[i], ids[(i + 1) % ids.length]);
  }
  dot(x, y, rx, ink, ry = rx, rot = 0, n = 8) {
    const c = Math.cos(rot), s = Math.sin(rot), pts = [];
    for (let i = 0; i < n; i++) { const a = i / n * TAU, u = Math.cos(a) * rx, w = Math.sin(a) * ry; pts.push([x + u * c - w * s, y + u * s + w * c]); }
    this.flat(pts, ink, [x, y]);
  }
  // a fine line that tapers from w0 to w1
  line(pts, w0, ink, w1 = w0 * 0.25) {
    const n = pts.length - 1;
    let pa = -1, pb = -1;
    for (let i = 0; i <= n; i++) {
      const p = pts[Math.max(0, i - 1)], q = pts[Math.min(n, i + 1)], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, w = pLerp(w0, w1, i / n) / 2;
      const ox = -(q[1] - p[1]) / l * w, oy = (q[0] - p[0]) / l * w;
      const a = this.v(pts[i][0] + ox, pts[i][1] + oy, ink), b = this.v(pts[i][0] - ox, pts[i][1] - oy, ink);
      if (i) this.quad(pa, a, pb, b);
      pa = a; pb = b;
    }
  }
  twinkle(x, y, r, ink = [0, 1, 0]) {
    const pts = [];
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + Math.PI / 2, q = i % 2 ? r * 0.3 : r; pts.push([x + Math.cos(a) * q, y + Math.sin(a) * q]); }
    this.flat(pts, ink, [x, y]);
  }
}

export { printMaterial, inksOf, PlantPrint, inkAdd, TAU, pLerp, PROFILES, pStep, inkMix, NO_INK, inkThin };
