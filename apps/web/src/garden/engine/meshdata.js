import { LIGHT, VIEW_F } from './shared.js';

const { buildMeshData, buildPatches, toneOf, facing, lineRuns } = (() => {
// Turns a triangle mesh into what a draughtsman needs: which edges are worth a line, and which groups of
// faces make one surface to colour in.


const Q = 2000;   // weld positions to half a millimetre

// positions: Float32Array (xyz per vertex), index: optional, normals: optional per-vertex normals,
// mats: optional per-triangle material id (or a single id).
function buildMeshData(positions, index, normals, mats) {
  const nv = positions.length / 3;
  const weld = new Map();
  const vmap = new Uint32Array(nv);
  const V = [];
  for (let i = 0; i < nv; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const key = Math.round(x * Q) + ',' + Math.round(y * Q) + ',' + Math.round(z * Q);
    let id = weld.get(key);
    if (id === undefined) { id = V.length / 3; weld.set(key, id); V.push(x, y, z); }
    vmap[i] = id;
  }
  const nt = index ? index.length / 3 : nv / 3;
  const T = new Uint32Array(nt * 3);       // welded vertex ids
  const C = new Uint32Array(nt * 3);       // original corner (unwelded vertex) ids
  const TN = new Float32Array(nt * 3);
  const TM = new Uint16Array(nt);
  const TA = new Float32Array(nt);
  let keep = 0;
  for (let t = 0; t < nt; t++) {
    const i0 = index ? index[t * 3] : t * 3, i1 = index ? index[t * 3 + 1] : t * 3 + 1, i2 = index ? index[t * 3 + 2] : t * 3 + 2;
    const a = vmap[i0], b = vmap[i1], c = vmap[i2];
    if (a === b || b === c || a === c) continue;
    const ax = V[a * 3], ay = V[a * 3 + 1], az = V[a * 3 + 2];
    const ux = V[b * 3] - ax, uy = V[b * 3 + 1] - ay, uz = V[b * 3 + 2] - az;
    const vx = V[c * 3] - ax, vy = V[c * 3 + 1] - ay, vz = V[c * 3 + 2] - az;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-10) continue;
    nx /= l; ny /= l; nz /= l;
    const k = keep * 3;
    T[k] = a; T[k + 1] = b; T[k + 2] = c;
    C[k] = i0; C[k + 1] = i1; C[k + 2] = i2;
    TN[k] = nx; TN[k + 1] = ny; TN[k + 2] = nz;
    TA[keep] = l / 2;
    TM[keep] = mats ? (mats.length ? mats[t] : mats) : 0;
    keep++;
  }
  const md = {
    V: new Float32Array(V), T: T.subarray(0, keep * 3), C: C.subarray(0, keep * 3), TN: TN.subarray(0, keep * 3),
    TM: TM.subarray(0, keep), TA: TA.subarray(0, keep), nt: keep, normals,
  };
  buildEdges(md);
  return md;
}

function buildEdges(md) {
  const { T, C, TN, TM, nt, normals } = md;
  const map = new Map();
  const edges = [];
  for (let t = 0; t < nt; t++) {
    for (let e = 0; e < 3; e++) {
      const ia = t * 3 + e, ib = t * 3 + (e + 1) % 3;
      const a = T[ia], b = T[ib];
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = lo * 4294967296 + hi;
      let ed = map.get(key);
      if (!ed) {
        ed = { a: lo, b: hi, f0: t, f1: -1, ca0: a === lo ? C[ia] : C[ib], cb0: a === lo ? C[ib] : C[ia], ca1: -1, cb1: -1, extra: 0 };
        map.set(key, ed); edges.push(ed);
      } else if (ed.f1 === -1) {
        ed.f1 = t; ed.ca1 = a === lo ? C[ia] : C[ib]; ed.cb1 = a === lo ? C[ib] : C[ia];
      } else ed.extra++;
    }
  }
  for (const ed of edges) {
    if (ed.f1 === -1) { ed.dot = -1; ed.smooth = false; ed.sameMat = true; continue; }
    const i = ed.f0 * 3, j = ed.f1 * 3;
    ed.dot = TN[i] * TN[j] + TN[i + 1] * TN[j + 1] + TN[i + 2] * TN[j + 2];
    ed.sameMat = TM[ed.f0] === TM[ed.f1];
    let smooth = false;
    if (normals && ed.dot < 0.9999) {
      const same = (p, q) => normals[p * 3] * normals[q * 3] + normals[p * 3 + 1] * normals[q * 3 + 1] + normals[p * 3 + 2] * normals[q * 3 + 2] > 0.995;
      smooth = same(ed.ca0, ed.ca1) && same(ed.cb0, ed.cb1);
    }
    ed.smooth = smooth;
  }
  md.edges = edges;
}

// Groups of faces that read as one surface: same material, and either flat together or smoothly curved.
function buildPatches(md, { flatDot = 0.9995 } = {}) {
  const { nt, edges, TM } = md;
  const parent = new Int32Array(nt);
  for (let i = 0; i < nt; i++) parent[i] = i;
  const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const ed of edges) {
    if (ed.f1 === -1 || !ed.sameMat || ed.extra) continue;
    if (ed.dot > flatDot || ed.smooth) {
      const a = find(ed.f0), b = find(ed.f1);
      if (a !== b) parent[a] = b;
    }
  }
  const groups = new Map();
  for (let t = 0; t < nt; t++) {
    const r = find(t);
    let g = groups.get(r);
    if (!g) { g = { mat: TM[t], tris: [] }; groups.set(r, g); }
    g.tris.push(t);
  }
  const patches = [];
  for (const g of groups.values()) {
    let nx = 0, ny = 0, nz = 0, area = 0;
    for (const t of g.tris) { const a = md.TA[t]; nx += md.TN[t * 3] * a; ny += md.TN[t * 3 + 1] * a; nz += md.TN[t * 3 + 2] * a; area += a; }
    const l = Math.hypot(nx, ny, nz) || 1;
    g.n = [nx / l, ny / l, nz / l]; g.area = area;
    let minDot = 1;
    for (const t of g.tris) minDot = Math.min(minDot, md.TN[t * 3] * g.n[0] + md.TN[t * 3 + 1] * g.n[1] + md.TN[t * 3 + 2] * g.n[2]);
    g.flat = minDot > 0.999;
    patches.push(g);
  }
  return patches;
}

// 0 = facing the light, 1 = in between, 2 = turned away
function toneOf(n) {
  const d = n[0] * LIGHT.x + n[1] * LIGHT.y + n[2] * LIGHT.z;
  return d > 0.6 ? 0 : d > 0.1 ? 1 : 2;
}

function facing(nx, ny, nz) { return -(nx * VIEW_F.x + ny * VIEW_F.y + nz * VIEW_F.z); }

// Which edges get a pencil line, joined into runs so a circle is one stroke and a box corner is two.
// mode 'picture': decided for the fixed camera (static things). mode 'surface': every hard edge (things that turn).
function lineRuns(md, { creaseDeg = 28, mode = 'picture', matBoundary = true, skipMats = null } = {}) {
  const { edges, TN, V, TM } = md;
  const creaseDot = Math.cos(creaseDeg * Math.PI / 180);
  const drawn = [];
  for (const ed of edges) {
    if (skipMats && skipMats.has(TM[ed.f0]) && (ed.f1 === -1 || skipMats.has(TM[ed.f1]))) continue;
    const f0 = facing(TN[ed.f0 * 3], TN[ed.f0 * 3 + 1], TN[ed.f0 * 3 + 2]);
    let kind = null;
    if (ed.f1 === -1) {
      if (mode === 'surface' || f0 > -0.2) kind = 'border';
    } else {
      const f1 = facing(TN[ed.f1 * 3], TN[ed.f1 * 3 + 1], TN[ed.f1 * 3 + 2]);
      const front = f0 > 0.01 || f1 > 0.01;
      if (mode === 'picture') {
        if ((f0 > 0) !== (f1 > 0) && Math.abs(f0 - f1) > 0.02) kind = 'outline';
        else if (!ed.smooth && ed.dot < creaseDot && front) kind = 'crease';
        else if (matBoundary && !ed.sameMat && front) kind = 'seam';
      } else {
        if (!ed.smooth && ed.dot < creaseDot) kind = 'crease';
        else if (matBoundary && !ed.sameMat) kind = 'seam';
      }
    }
    if (kind) { ed.kind = kind; drawn.push(ed); }
  }
  // join into runs
  const at = new Map();
  const push = (v, ed) => { let l = at.get(v); if (!l) at.set(v, l = []); l.push(ed); };
  for (const ed of drawn) { ed.used = false; push(ed.a, ed); push(ed.b, ed); }
  const dirOf = (from, to) => {
    const x = V[to * 3] - V[from * 3], y = V[to * 3 + 1] - V[from * 3 + 1], z = V[to * 3 + 2] - V[from * 3 + 2];
    const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l];
  };
  const maxTurn = Math.cos(38 * Math.PI / 180);
  const next = (v, prev, kind) => {
    const list = at.get(v); if (!list) return null;
    const d0 = dirOf(prev, v);
    let best = null, bestDot = maxTurn;
    for (const ed of list) {
      if (ed.used || ed.kind !== kind) continue;
      const o = ed.a === v ? ed.b : ed.a;
      const d1 = dirOf(v, o);
      const dot = d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2];
      if (dot > bestDot) { bestDot = dot; best = ed; }
    }
    return best;
  };
  const runs = [];
  for (const ed of drawn) {
    if (ed.used) continue;
    ed.used = true;
    const pts = [ed.a, ed.b];
    for (;;) {               // forward
      const v = pts[pts.length - 1], p = pts[pts.length - 2];
      const n = next(v, p, ed.kind); if (!n) break;
      n.used = true; pts.push(n.a === v ? n.b : n.a);
      if (pts[pts.length - 1] === pts[0]) break;
    }
    if (pts[pts.length - 1] !== pts[0]) {
      for (;;) {             // backward
        const v = pts[0], p = pts[1];
        const n = next(v, p, ed.kind); if (!n) break;
        n.used = true; pts.unshift(n.a === v ? n.b : n.a);
        if (pts[0] === pts[pts.length - 1]) break;
      }
    }
    runs.push({ kind: ed.kind, verts: pts, closed: pts.length > 3 && pts[0] === pts[pts.length - 1], mat: TM[ed.f0], mat2: ed.f1 >= 0 ? TM[ed.f1] : TM[ed.f0] });
  }
  return runs;
}



return { buildMeshData, buildPatches, toneOf, facing, lineRuns };
})();

export { buildMeshData, lineRuns, buildPatches, toneOf };
