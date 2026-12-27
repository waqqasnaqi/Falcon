import { VIEW_R, VIEW_U, VIEW_F } from './shared.js';
import { rgb } from './palette.js';
import { noise1 } from './rng.js';

const { PICTURE, projectPatch, fillPatch, drawRuns, freeStroke } = (() => {
// The hand. Given a surface, colour it in the way a person with a crayon would: back-and-forth zigzags that
// miss the edges a little, loose hatching, tufts, loops. Given a set of edges, rule them in pencil, overshooting
// the corners. Everything is generated in the picture plane (the "paper") and then laid back onto the surface,
// so the marks are evenly spaced on the page, not on the object.




// A basis is the page the hand draws on: right, up, and the direction the eye looks along.
// Static things use the camera's own picture plane; things that turn use one page per face.
const PICTURE = { r: [VIEW_R.x, VIEW_R.y, VIEW_R.z], u: [VIEW_U.x, VIEW_U.y, VIEW_U.z], f: [VIEW_F.x, VIEW_F.y, VIEW_F.z] };

// ---------------------------------------------------------------------------------------------------------
// Projection of a patch into a rotated picture frame: x runs along the stroke direction, y across it, d is depth.

function projectPatch(md, tris, angleDeg, { frontOnly = true, basis = PICTURE } = {}) {
  const R = { x: basis.r[0], y: basis.r[1], z: basis.r[2] }, Uv = { x: basis.u[0], y: basis.u[1], z: basis.u[2] }, F = { x: basis.f[0], y: basis.f[1], z: basis.f[2] };
  const a = angleDeg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
  const { V, T, TN } = md;
  const out = [], ids = [];
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
  for (const t of tris) {
    const nx = TN[t * 3], ny = TN[t * 3 + 1], nz = TN[t * 3 + 2];
    const face = -(nx * F.x + ny * F.y + nz * F.z);
    if (frontOnly && face < 0.03) continue;
    ids.push(t);
    for (let c = 0; c < 3; c++) {
      const v = T[t * 3 + c] * 3;
      const x = V[v], y = V[v + 1], z = V[v + 2];
      const px = x * R.x + y * R.y + z * R.z, py = x * Uv.x + y * Uv.y + z * Uv.z, d = x * F.x + y * F.y + z * F.z;
      const rx = px * ca + py * sa, ry = -px * sa + py * ca;
      out.push(rx, ry, d);
      if (ry < minY) minY = ry; if (ry > maxY) maxY = ry; if (rx < minX) minX = rx; if (rx > maxX) maxX = rx;
    }
  }
  return { tris: new Float32Array(out), n: out.length / 9, ids, minY, maxY, minX, maxX, ca, sa, basis };
}

// depth of the surface under a picture point
function makeLifter(P, flat) {
  const { tris, n } = P;
  if (n === 0) return () => 0;
  if (flat) {
    // one plane: d = d0 + gx (x - x0) + gy (y - y0), from the largest triangle
    let best = 0, bestA = 0;
    for (let i = 0; i < n; i++) {
      const k = i * 9;
      const ar = Math.abs((tris[k + 3] - tris[k]) * (tris[k + 7] - tris[k + 1]) - (tris[k + 6] - tris[k]) * (tris[k + 4] - tris[k + 1]));
      if (ar > bestA) { bestA = ar; best = i; }
    }
    const k = best * 9;
    const x0 = tris[k], y0 = tris[k + 1], d0 = tris[k + 2];
    const ux = tris[k + 3] - x0, uy = tris[k + 4] - y0, ud = tris[k + 5] - d0;
    const vx = tris[k + 6] - x0, vy = tris[k + 7] - y0, vd = tris[k + 8] - d0;
    const det = ux * vy - uy * vx || 1e-9;
    const gx = (ud * vy - uy * vd) / det, gy = (ux * vd - ud * vx) / det;
    return (x, y) => d0 + gx * (x - x0) + gy * (y - y0);
  }
  let last = -1;
  const f = (x, y) => liftAt(x, y);
  f.hit = -1;                      // index (into the projected list) of the triangle the last lift landed on
  const planeAt = (i, x, y) => {
    const k = i * 9;
    const x0 = tris[k], y0 = tris[k + 1], d0 = tris[k + 2];
    const ux = tris[k + 3] - x0, uy = tris[k + 4] - y0, ud = tris[k + 5] - d0;
    const vx = tris[k + 6] - x0, vy = tris[k + 7] - y0, vd = tris[k + 8] - d0;
    const det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-12) return null;
    const px = x - x0, py = y - y0;
    const s = (px * vy - py * vx) / det, t = (ux * py - uy * px) / det;
    return { s, t, d: d0 + ud * s + vd * t };
  };
  const liftAt = (x, y) => {
    let bestD = Infinity, hit = -1;
    for (let i = 0; i < n; i++) {
      const k = i * 9;
      const mnx = Math.min(tris[k], tris[k + 3], tris[k + 6]), mxx = Math.max(tris[k], tris[k + 3], tris[k + 6]);
      if (x < mnx - 1e-4 || x > mxx + 1e-4) continue;
      const mny = Math.min(tris[k + 1], tris[k + 4], tris[k + 7]), mxy = Math.max(tris[k + 1], tris[k + 4], tris[k + 7]);
      if (y < mny - 1e-4 || y > mxy + 1e-4) continue;
      const r = planeAt(i, x, y);
      if (!r) continue;
      if (r.s >= -1e-3 && r.t >= -1e-3 && r.s + r.t <= 1.001 && r.d < bestD) { bestD = r.d; hit = i; }
    }
    if (hit >= 0) { last = hit; f.hit = hit; return bestD; }
    // off the surface (an overshoot): carry on in the plane of the nearest triangle
    let bi = last, bd = Infinity;
    if (bi < 0) {
      for (let i = 0; i < n; i++) {
        const k = i * 9;
        const cx = (tris[k] + tris[k + 3] + tris[k + 6]) / 3, cy = (tris[k + 1] + tris[k + 4] + tris[k + 7]) / 3;
        const dd = (cx - x) * (cx - x) + (cy - y) * (cy - y);
        if (dd < bd) { bd = dd; bi = i; }
      }
    } else {
      for (let i = 0; i < n; i++) {
        const k = i * 9;
        const cx = (tris[k] + tris[k + 3] + tris[k + 6]) / 3, cy = (tris[k + 1] + tris[k + 4] + tris[k + 7]) / 3;
        const dd = (cx - x) * (cx - x) + (cy - y) * (cy - y);
        if (dd < bd) { bd = dd; bi = i; }
      }
    }
    f.hit = bi;
    const r = planeAt(bi, x, y);
    if (!r) return tris[bi * 9 + 2];
    // do not let a steep extrapolation run away
    const k = bi * 9;
    const dmin = Math.min(tris[k + 2], tris[k + 5], tris[k + 8]) - 0.5, dmax = Math.max(tris[k + 2], tris[k + 5], tris[k + 8]) + 0.5;
    return Math.min(dmax, Math.max(dmin, r.d));
  };
  return f;
}

// where a horizontal line at height y crosses the patch: merged [a, b] spans
function spansAt(P, y, out) {
  const { tris, n } = P;
  const raw = [];
  for (let i = 0; i < n; i++) {
    const k = i * 9;
    const y0 = tris[k + 1], y1 = tris[k + 4], y2 = tris[k + 7];
    if ((y < y0 && y < y1 && y < y2) || (y > y0 && y > y1 && y > y2)) continue;
    let a = Infinity, b = -Infinity;
    for (let e = 0; e < 3; e++) {
      const p = k + e * 3, q = k + ((e + 1) % 3) * 3;
      const ya = tris[p + 1], yb = tris[q + 1];
      if ((ya <= y && yb >= y) || (yb <= y && ya >= y)) {
        const dy = yb - ya;
        const x = Math.abs(dy) < 1e-9 ? tris[p] : tris[p] + (tris[q] - tris[p]) * (y - ya) / dy;
        if (x < a) a = x; if (x > b) b = x;
        if (Math.abs(dy) < 1e-9) { const x2 = tris[q]; if (x2 < a) a = x2; if (x2 > b) b = x2; }
      }
    }
    if (b > a) raw.push(a, b);
  }
  out.length = 0;
  if (!raw.length) return out;
  const idx = []; for (let i = 0; i < raw.length; i += 2) idx.push(i);
  idx.sort((p, q) => raw[p] - raw[q]);
  let ca = raw[idx[0]], cb = raw[idx[0] + 1];
  for (let j = 1; j < idx.length; j++) {
    const a = raw[idx[j]], b = raw[idx[j] + 1];
    if (a <= cb + 1e-3) { if (b > cb) cb = b; } else { out.push(ca, cb); ca = a; cb = b; }
  }
  out.push(ca, cb);
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// colour helpers

function pickColor(spec, rng) {
  // 'clay' | ['olive','moss'] | [['olive',3],['moss',1]]
  if (typeof spec === 'string') return rgb(spec);
  let total = 0;
  for (const s of spec) total += Array.isArray(s) ? s[1] : 1;
  let r = rng.f() * total;
  for (const s of spec) {
    const w = Array.isArray(s) ? s[1] : 1;
    if ((r -= w) <= 0) return rgb(Array.isArray(s) ? s[0] : s);
  }
  const s = spec[spec.length - 1];
  return rgb(Array.isArray(s) ? s[0] : s);
}
function vary(c, rng, amt) {
  if (!amt) return c;
  const k = 1 + (rng.f() * 2 - 1) * amt;
  const w = (rng.f() * 2 - 1) * amt * 0.5;       // a little warmer / cooler
  return [Math.min(1, c[0] * k * (1 + w)), Math.min(1, c[1] * k), Math.min(1, c[2] * k * (1 - w))];
}

// ---------------------------------------------------------------------------------------------------------
// emitting a picture-space polyline as a 3-D stroke

// normalAt(x, y) -> { n: [x, y, z], curved }: the surface under a point of the stroke (so that the mark can be
// laid flat on it), or null when unknown.
function makeEmitter(set, P, lift, bias = 0, normalAt = null) {
  const { ca, sa, basis } = P;
  const R = { x: basis.r[0], y: basis.r[1], z: basis.r[2] }, Uv = { x: basis.u[0], y: basis.u[1], z: basis.u[2] }, F = { x: basis.f[0], y: basis.f[1], z: basis.f[2] };
  let buf = new Float32Array(3 * 256);
  return (pts, count, opts) => {
    if (count * 3 > buf.length) buf = new Float32Array(count * 3 * 2);
    for (let i = 0; i < count; i++) {
      const x = pts[i * 2], y = pts[i * 2 + 1];
      const d = lift(x, y) - bias;
      const px = x * ca - y * sa, py = x * sa + y * ca;
      buf[i * 3] = R.x * px + Uv.x * py + F.x * d;
      buf[i * 3 + 1] = R.y * px + Uv.y * py + F.y * d;
      buf[i * 3 + 2] = R.z * px + Uv.z * py + F.z * d;
    }
    if (normalAt) {
      const m = count >> 1;
      const nn = normalAt(pts[m * 2], pts[m * 2 + 1]);
      if (nn) { opts.normal = nn.n; opts.curved = nn.curved; }
    }
    set.add(buf, count, opts);
  };
}

// a leg from (x0,y0) to (x1,y1), slightly bowed like a stroke made from the wrist, appended to pts
function leg(pts, n, x0, y0, x1, y1, bow, maxSeg, first) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const segs = Math.max(1, Math.min(24, Math.ceil(len / maxSeg)));
  const nx = -(y1 - y0) / (len || 1), ny = (x1 - x0) / (len || 1);
  for (let i = first ? 0 : 1; i <= segs; i++) {
    const t = i / segs, b = bow * len * 4 * t * (1 - t);
    pts[n * 2] = x0 + (x1 - x0) * t + nx * b; pts[n * 2 + 1] = y0 + (y1 - y0) * t + ny * b; n++;
  }
  return n;
}

const DEFAULT_FILL = {
  kind: 'zigzag', color: 'clay', angle: 38, angleJit: 6, spacing: 0.2, width: 0.1, widthJit: 0.25,
  pressure: 0.8, pressureJit: 0.2, over: 0.03, overSd: 0.07, bow: 0.02, lift: 14, skip: 0.0, valueJit: 0.07,
  maxSeg: 0.9, taper: 1, minSpan: 0.04, rowJit: 0.3, margin: 0,
};

// Colour in one patch. ctx: { order0, order1 } gives the window of the draw-on animation this fill occupies.
// the direction a patch runs in on the page (degrees), from the spread of its corners
function longAxis(md, tris, basis) {
  const R = { x: basis.r[0], y: basis.r[1], z: basis.r[2] }, Uv = { x: basis.u[0], y: basis.u[1], z: basis.u[2] }, F = { x: basis.f[0], y: basis.f[1], z: basis.f[2] };
  const { V, T, TN, TA } = md;
  let sx = 0, sy = 0, sw = 0;
  const pts = [];
  for (const t of tris) {
    if (-(TN[t * 3] * F.x + TN[t * 3 + 1] * F.y + TN[t * 3 + 2] * F.z) < 0.03) continue;
    const w = TA[t];
    for (let c = 0; c < 3; c++) {
      const v = T[t * 3 + c] * 3;
      const px = V[v] * R.x + V[v + 1] * R.y + V[v + 2] * R.z, py = V[v] * Uv.x + V[v + 1] * Uv.y + V[v + 2] * Uv.z;
      pts.push(px, py, w); sx += px * w; sy += py * w; sw += w;
    }
  }
  if (!sw) return 0;
  sx /= sw; sy /= sw;
  let xx = 0, xy = 0, yy = 0;
  for (let i = 0; i < pts.length; i += 3) { const dx = pts[i] - sx, dy = pts[i + 1] - sy, w = pts[i + 2]; xx += dx * dx * w; xy += dx * dy * w; yy += dy * dy * w; }
  return 0.5 * Math.atan2(2 * xy, xx - yy) * 180 / Math.PI;
}

function fillPatch(set, md, patch, styleIn, rng, ctx = {}) {
  const st = { ...DEFAULT_FILL, ...styleIn };
  const basis = ctx.basis || PICTURE;
  let base = st.angle;
  if (base === 'along') base = longAxis(md, patch.tris, basis) + (st.angleOffset || 0);
  else if (base === 'across') base = longAxis(md, patch.tris, basis) + 90 + (st.angleOffset || 0);
  const angle = base + (rng.f() * 2 - 1) * st.angleJit;
  const P = projectPatch(md, patch.tris, angle, { basis });
  if (!P.n) return 0;
  const lift = makeLifter(P, patch.flat);
  const TN = md.TN, pn = patch.n;
  const normalAt = patch.flat
    ? () => ({ n: pn, curved: false })
    : (x, y) => { lift(x, y); const t = P.ids[lift.hit]; return t === undefined ? null : { n: [TN[t * 3], TN[t * 3 + 1], TN[t * 3 + 2]], curved: true }; };
  const emit = makeEmitter(set, P, lift, 0, normalAt);
  const o0 = ctx.order0 ?? 0, o1 = ctx.order1 ?? 0;
  let made = 0;
  if (st.kind === 'zigzag') made = zigzag(P, st, rng, emit, o0, o1);
  else if (st.kind === 'hatch') made = hatch(P, st, rng, emit, o0, o1);
  else if (st.kind === 'tufts') made = tufts(P, st, rng, emit, o0, o1);
  else if (st.kind === 'loops') made = loops(P, st, rng, emit, o0, o1);
  else if (st.kind === 'tangle') made = tangle(P, st, rng, emit, o0, o1);
  if (st.second) made += fillPatch(set, md, patch, { ...st, second: null, ...st.second }, rng, ctx);
  return made;
}

function rowsOf(P, h, rng, jit, colW = 0) {
  const rows = [];
  let y = P.minY - h * rng.f();
  const tmp = [];
  // a big area is coloured in patches: cut every span at the same (slightly crooked) column lines
  const colSeed = rng.f() * 100, x0 = P.minX - rng.f() * (colW || 1);
  while (y < P.maxY + h) {
    spansAt(P, y, tmp);
    let spans = tmp.slice();
    if (colW > 0) {
      const cut = [];
      for (let i = 0; i < spans.length; i += 2) {
        let a = spans[i]; const b = spans[i + 1];
        if (b - a < colW * 1.5) { cut.push(a, b); continue; }
        let k = Math.floor((a - x0) / colW) + 1;
        for (;;) {
          const cx = x0 + k * colW + (noise1(k * 7.31 + colSeed) - 0.5) * colW * 0.5 + (noise1(y * 0.35 + k * 3.7 + colSeed) - 0.5) * colW * 0.35;
          if (cx >= b - colW * 0.3) break;
          if (cx > a + colW * 0.3) { cut.push(a, cx); a = cx; }
          k++;
        }
        cut.push(a, b);
      }
      spans = cut;
    }
    rows.push({ y, spans });
    y += h * (1 + (rng.f() * 2 - 1) * jit);
  }
  return rows;
}

function zigzag(P, st, rng, emit, o0, o1) {
  const h = st.spacing / 2;
  const rows = rowsOf(P, h, rng, st.rowJit, st.colW || 0);
  // follow each span from row to row
  const chains = [];
  let active = [];
  for (const row of rows) {
    const used = new Array(row.spans.length / 2).fill(false);
    const still = [];
    for (const ch of active) {
      const last = ch.rows[ch.rows.length - 1];
      let best = -1, bestOv = 0;
      for (let i = 0; i < used.length; i++) {
        if (used[i]) continue;
        const ov = Math.min(last.b, row.spans[i * 2 + 1]) - Math.max(last.a, row.spans[i * 2]);
        if (ov > bestOv) { bestOv = ov; best = i; }
      }
      if (best >= 0) { used[best] = true; ch.rows.push({ y: row.y, a: row.spans[best * 2], b: row.spans[best * 2 + 1] }); still.push(ch); }
      else chains.push(ch);
    }
    for (let i = 0; i < used.length; i++) if (!used[i]) still.push({ rows: [{ y: row.y, a: row.spans[i * 2], b: row.spans[i * 2 + 1] }] });
    active = still;
  }
  for (const ch of active) chains.push(ch);

  let total = 0; for (const ch of chains) total += ch.rows.length;
  let done = 0, made = 0;
  let pts = new Float32Array(2 * 64);
  const m = st.margin;
  for (const ch of chains) {
    if (ch.rows.length < 2) { done += ch.rows.length; continue; }
    const bowSign = rng.sign();
    let i = 0;
    let side = rng.chance(0.5) ? 0 : 1;
    while (i < ch.rows.length - 1) {
      // one run of the crayon before it lifts
      const legs = Math.max(2, Math.round(st.lift * (0.5 + rng.f())));
      const end = Math.min(ch.rows.length - 1, i + legs);
      let n = 0;
      const turn = k => {
        const r = ch.rows[k];
        const w = r.b - r.a;
        let ov = st.over + rng.gauss() * st.overSd;
        ov = Math.max(ov, -w * 0.35);
        const s = (k + side) % 2;
        return [s ? r.b + ov - m : r.a - ov + m, r.y];
      };
      let p0 = turn(i);
      const startRow = i;
      let first = true;
      for (let k = i + 1; k <= end; k++) {
        const r = ch.rows[k];
        if (r.b - r.a < st.minSpan) break;
        if (st.skip && rng.chance(st.skip)) { i = k; break; }
        const p1 = turn(k);
        const need = (n + 30) * 2;
        if (need > pts.length) { const g = new Float32Array(need * 2); g.set(pts); pts = g; }
        n = leg(pts, n, p0[0], p0[1], p1[0], p1[1], st.bow * bowSign * ((k % 2) ? 1 : -1), st.maxSeg, first);
        first = false; p0 = p1; i = k;
      }
      if (i === startRow) i++;
      if (n >= 2) {
        const c = vary(pickColor(st.color, rng), rng, st.valueJit);
        emit(pts, n, {
          width: st.width * (1 + (rng.f() * 2 - 1) * st.widthJit), color: c,
          pressure: st.pressure * (1 + (rng.f() * 2 - 1) * st.pressureJit), seed: rng.f() * 1000, taper: st.taper,
          order0: o0 + (o1 - o0) * ((done + startRow) / total), order1: o0 + (o1 - o0) * ((done + i) / total),
        });
        made++;
      }
    }
    done += ch.rows.length;
  }
  return made;
}

function hatch(P, st, rng, emit, o0, o1) {
  const rows = rowsOf(P, st.spacing, rng, st.rowJit);
  const pts = new Float32Array(2 * 40);
  let made = 0;
  const total = rows.length || 1;
  rows.forEach((row, ri) => {
    for (let i = 0; i < row.spans.length; i += 2) {
      let a = row.spans[i], b = row.spans[i + 1];
      if (b - a < st.minSpan) continue;
      // break long spans into a few dashes, the way shading is hatched
      const maxLen = st.dash || 1e9;
      let x = a - st.over - rng.f() * st.overSd;
      while (x < b) {
        if (st.skip && rng.chance(st.skip)) { x += maxLen * (0.4 + rng.f() * 0.6); continue; }
        let x1 = Math.min(b + st.over + rng.gauss() * st.overSd, x + maxLen * (0.55 + rng.f() * 0.9));
        if (x1 - x < 0.05) break;
        const tilt = (rng.f() * 2 - 1) * st.spacing * 0.35;
        const n = leg(pts, 0, x, row.y, x1, row.y + tilt, st.bow * rng.sign(), st.maxSeg, true);
        const c = vary(pickColor(st.color, rng), rng, st.valueJit);
        const o = o0 + (o1 - o0) * (ri / total);
        emit(pts, n, { width: st.width * (1 + (rng.f() * 2 - 1) * st.widthJit), color: c, pressure: st.pressure * (1 + (rng.f() * 2 - 1) * st.pressureJit), seed: rng.f() * 1000, taper: st.taper, order0: o, order1: o + (o1 - o0) / total });
        made++;
        x = x1 + (st.gap ?? 0.08) * (0.5 + rng.f());
      }
    }
  });
  return made;
}

// short separate marks scattered over a surface: grass, gravel, flecks
function tufts(P, st, rng, emit, o0, o1) {
  const rows = rowsOf(P, st.spacing, rng, 0.5);
  const pts = new Float32Array(2 * 12);
  let made = 0;
  const total = rows.length || 1;
  const len = st.len || 0.4, step = st.step || 0.3;
  const aj = (st.tuftJit ?? 18) * Math.PI / 180;
  rows.forEach((row, ri) => {
    for (let i = 0; i < row.spans.length; i += 2) {
      const a = row.spans[i], b = row.spans[i + 1];
      let x = a + rng.f() * step;
      while (x < b) {
        if (!(st.skip && rng.chance(st.skip))) {
          const L = len * (0.5 + rng.f());
          const an = (rng.f() * 2 - 1) * aj;
          const dx = Math.cos(an) * L / 2, dy = Math.sin(an) * L / 2;
          const n = leg(pts, 0, x - dx, row.y - dy, x + dx, row.y + dy, st.bow * rng.sign(), st.maxSeg, true);
          const c = vary(pickColor(st.color, rng), rng, st.valueJit);
          const o = o0 + (o1 - o0) * (ri / total);
          emit(pts, n, { width: st.width * (1 + (rng.f() * 2 - 1) * st.widthJit), color: c, pressure: st.pressure * (1 + (rng.f() * 2 - 1) * st.pressureJit), seed: rng.f() * 1000, taper: st.taper, order0: o, order1: o + (o1 - o0) / total });
          made++;
        }
        x += step * (0.5 + rng.f());
      }
    }
  });
  return made;
}

// rows of running cursive loops (the water)
function loops(P, st, rng, emit, o0, o1) {
  const H = st.loopH || 0.7, W = st.loopW || 0.75;
  const rows = rowsOf(P, st.spacing, rng, 0.25);
  let made = 0;
  const total = rows.length || 1;
  let pts = new Float32Array(2 * 4096);
  rows.forEach((row, ri) => {
    for (let i = 0; i < row.spans.length; i += 2) {
      const a = row.spans[i] - st.over, b = row.spans[i + 1] + st.over;
      if (b - a < W) continue;
      let x = a, n = 0, th = rng.f() * 6.28;
      const ph = rng.f() * 100;
      const lean = st.lean ?? 0.35;
      // a prolate cycloid: the pen moves along while the hand goes round
      while (x < b && n < 4000) {
        const k = x * 0.6 + ph;
        const r = H * 0.5 * (0.65 + 0.7 * noise1(k));
        const adv = W * (0.7 + 0.6 * noise1(k * 0.7 + 31.7));
        const stp = 0.38;
        th += stp;
        x += adv * stp / 6.2832;
        const cx = x - Math.sin(th) * r * 0.95 + Math.cos(th) * r * lean * 0.0;
        const cy = row.y + (1 - Math.cos(th)) * r + Math.sin(th) * r * lean * -0.25 + (noise1(k * 0.33 + 9.1) - 0.5) * H * 0.5;
        if ((n + 2) * 2 > pts.length) { const g = new Float32Array(pts.length * 2); g.set(pts); pts = g; }
        pts[n * 2] = cx + (1 - Math.cos(th)) * r * lean; pts[n * 2 + 1] = cy; n++;
        // now and then the pen lifts
        if (st.lift && n > 30 && rng.chance(1 / (st.lift * 16))) {
          flush(); n = 0; x += W * (0.3 + rng.f() * 0.8);
        }
      }
      flush();
      function flush() {
        if (n < 4) return;
        const c = vary(pickColor(st.color, rng), rng, st.valueJit);
        const o = o0 + (o1 - o0) * (ri / total);
        emit(pts, n, { width: st.width * (1 + (rng.f() * 2 - 1) * st.widthJit), color: c, pressure: st.pressure * (1 + (rng.f() * 2 - 1) * st.pressureJit), seed: rng.f() * 1000, taper: st.taper, order0: o, order1: o + (o1 - o0) / total });
        made++;
      }
    }
  });
  return made;
}

// a round-and-round scribble that fills a blob (tree crowns, bushes, smoke): the hand circles while it wanders,
// and is pulled back whenever it leaves the shape
function tangle(P, st, rng, emit, o0, o1) {
  const cx = (P.minX + P.maxX) / 2, cy = (P.minY + P.maxY) / 2;
  const rx = (P.maxX - P.minX) / 2, ry = (P.maxY - P.minY) / 2;
  if (rx < 0.05 || ry < 0.05) return 0;
  const tmp = [];
  const inside = (x, y) => {
    spansAt(P, y, tmp);
    for (let i = 0; i < tmp.length; i += 2) if (x >= tmp[i] && x <= tmp[i + 1]) return true;
    return false;
  };
  const loopR = st.loopR || Math.min(rx, ry) * 0.42;
  const area = Math.PI * rx * ry;
  const targetLen = area / (st.spacing || 0.2) * (st.density || 1);
  const strokes = Math.max(1, Math.round(st.strokes || 3));
  let made = 0;
  let pts = new Float32Array(2 * 2048);
  for (let s = 0; s < strokes; s++) {
    // the centre of the circling hand drifts round the shape
    let hx = cx + (rng.f() * 2 - 1) * rx * 0.4, hy = cy + (rng.f() * 2 - 1) * ry * 0.4;
    let dir = rng.f() * 6.283, th = rng.f() * 6.283;
    const spin = rng.sign();
    let len = 0, n = 0, px = 0, py = 0;
    const ph = rng.f() * 100;
    const goal = targetLen / strokes;
    const step = 0.3;
    let guard = 0;
    while (len < goal && guard++ < 6000) {
      const k = len * 0.5 + ph;
      const r = loopR * (0.45 + 0.9 * noise1(k));
      th += spin * step;
      const adv = r * step * (0.22 + 0.3 * noise1(k * 0.6 + 7.7));
      dir += (noise1(k * 0.8 + 3.3) - 0.5) * 0.5;
      let nx = hx + Math.cos(dir) * adv, ny = hy + Math.sin(dir) * adv;
      // stay with the shape: steer back toward the middle when the centre wanders off
      const ex = (nx - cx) / (rx * (st.reach ?? 0.78)), ey = (ny - cy) / (ry * (st.reach ?? 0.78));
      if (ex * ex + ey * ey > 1 || !inside(nx, ny)) {
        const back = Math.atan2(cy - hy, cx - hx);
        let d = back - dir; while (d > Math.PI) d -= 6.283; while (d < -Math.PI) d += 6.283;
        dir += d * 0.5; nx = hx + Math.cos(dir) * adv; ny = hy + Math.sin(dir) * adv;
      }
      hx = nx; hy = ny;
      const x = hx + Math.cos(th) * r, y = hy + Math.sin(th) * r * (st.squash ?? 0.85);
      if ((n + 2) * 2 > pts.length) { const g = new Float32Array(pts.length * 2); g.set(pts); pts = g; }
      pts[n * 2] = x; pts[n * 2 + 1] = y;
      if (n) len += Math.hypot(x - px, y - py);
      px = x; py = y; n++;
    }
    if (n > 4) {
      const c = vary(pickColor(st.color, rng), rng, st.valueJit);
      const a = o0 + (o1 - o0) * (s / strokes);
      emit(pts, n, { width: st.width * (1 + (rng.f() * 2 - 1) * st.widthJit), color: c, pressure: st.pressure * (1 + (rng.f() * 2 - 1) * st.pressureJit), seed: rng.f() * 1000, taper: st.taper, order0: a, order1: a + (o1 - o0) / strokes });
      made++;
    }
  }
  return made;
}

// ---------------------------------------------------------------------------------------------------------
// Pencil lines along runs of edges.

const DEFAULT_LINE = {
  color: 'graphite', width: 0.05, pressure: 0.95, over: 0.09, overSd: 0.08, again: 0.4, maxSeg: 0.6, taper: 0.7,
  weights: { outline: 1.15, border: 1.1, crease: 0.85, seam: 0.6 },
};

function drawRuns(set, md, runs, styleIn, rng, ctx = {}) {
  const st = { ...DEFAULT_LINE, ...styleIn, weights: { ...DEFAULT_LINE.weights, ...(styleIn && styleIn.weights) } };
  const { V } = md;
  const o0 = ctx.order0 ?? 0, o1 = ctx.order1 ?? 0;
  const xf = ctx.transform || null;       // optional function (x,y,z,out) -> transformed position
  let buf = new Float32Array(3 * 256);
  const tmp = [0, 0, 0];
  let made = 0;
  runs.forEach((run, ri) => {
    const w = st.weights[run.kind] ?? 1;
    if (w <= 0) return;
    const verts = run.verts;
    // points, subdividing long straight pieces so the wobble has somewhere to live
    let n = 0;
    const put = (x, y, z) => {
      if ((n + 1) * 3 > buf.length) { const g = new Float32Array(buf.length * 2); g.set(buf); buf = g; }
      buf[n * 3] = x; buf[n * 3 + 1] = y; buf[n * 3 + 2] = z; n++;
    };
    const P = i => {
      const v = verts[i] * 3;
      if (xf) { xf(V[v], V[v + 1], V[v + 2], tmp); return tmp; }
      tmp[0] = V[v]; tmp[1] = V[v + 1]; tmp[2] = V[v + 2]; return tmp;
    };
    let p = P(0); let px = p[0], py = p[1], pz = p[2];
    const first = [px, py, pz];
    let second = null, last = null, prevLast = null;
    let length = 0;
    for (let i = 1; i < verts.length; i++) {
      p = P(i); const qx = p[0], qy = p[1], qz = p[2];
      length += Math.hypot(qx - px, qy - py, qz - pz);
      px = qx; py = qy; pz = qz;
    }
    if (length < (st.minLen ?? 0.03)) return;
    p = P(0); px = p[0]; py = p[1]; pz = p[2];
    // overshoot the ends, the way ruled pencil lines cross at a corner
    // (small things get small overshoots, or they bristle)
    const ov0 = run.closed ? 0 : Math.min(length * 0.06, Math.max(-length * 0.04, st.over + rng.gauss() * st.overSd));
    const ov1 = run.closed ? 0 : Math.min(length * 0.06, Math.max(-length * 0.04, st.over + rng.gauss() * st.overSd));
    {
      const q = P(1); const dx = q[0] - px, dy = q[1] - py, dz = q[2] - pz; const l = Math.hypot(dx, dy, dz) || 1;
      put(px - dx / l * ov0, py - dy / l * ov0, pz - dz / l * ov0);
    }
    for (let i = 1; i < verts.length; i++) {
      p = P(i); const qx = p[0], qy = p[1], qz = p[2];
      const l = Math.hypot(qx - px, qy - py, qz - pz);
      const segs = Math.max(1, Math.min(40, Math.ceil(l / st.maxSeg)));
      const isLast = i === verts.length - 1;
      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        if (isLast && s === segs) {
          put(qx + (qx - px) / (l || 1) * ov1, qy + (qy - py) / (l || 1) * ov1, qz + (qz - pz) / (l || 1) * ov1);
        } else put(px + (qx - px) * t, py + (qy - py) * t, pz + (qz - pz) * t);
      }
      px = qx; py = qy; pz = qz;
    }
    const color = rgb(st.color);
    const o = o0 + (o1 - o0) * (ri / Math.max(1, runs.length));
    const od = (o1 - o0) / Math.max(1, runs.length) * 3;
    const passes = 1 + (rng.chance(st.again) ? 1 : 0) + (st.again > 0.8 && rng.chance(0.4) ? 1 : 0);
    for (let k = 0; k < passes; k++) {
      set.add(buf, n, {
        width: st.width * w * (k ? 0.8 : 1) * (0.85 + rng.f() * 0.3), color,
        pressure: st.pressure * (k ? 0.7 : 1) * (0.85 + rng.f() * 0.25), seed: rng.f() * 1000, taper: st.taper,
        order0: o, order1: o + od,
      });
      made++;
    }
  });
  return made;
}

// A free pencil / crayon stroke through 3-D points (flat array), for hand-placed marks.
function freeStroke(set, pts3, count, opts) { set.add(pts3, count, opts); }

return { PICTURE, projectPatch, fillPatch, drawRuns, freeStroke };
})();

export { drawRuns, fillPatch, PICTURE };
