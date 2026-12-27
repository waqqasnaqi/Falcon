import * as THREE from 'three';
import { VIEW_R, VIEW_U, VIEW_F, U } from './shared.js';
import { RNG } from './rng.js';
import { StrokeSet, inkPair } from './strokes.js';
import { styleOf, drawGeometry } from './draw.js';
import { surfOf } from './solid.js';
import { STYLES } from './styles.js';
import { rgb } from './palette.js';
import { multiGouache } from './look.js';
import { printMaterial } from './print.js';
import { strokeMat, clamp, state } from './kit.js';

// =====================================================================================================
// A sheet: one drawing made once for the fixed camera (Client Town's Room, made general). Solid colour goes into
// one mesh (painted in gouache, see 05-look.js), every line and dab into one set of strokes and one of chalk.
// Things are added either as geometry with a style (drawn with Seven by Seven's edges, fills and hatching) or
// straight as strokes and triangles. Plants are printed instead (see 22-print.js): they go into a mesh of their own.
// =====================================================================================================
const _pv = new THREE.Vector3();
const toPic = (x, y, z) => [x * VIEW_R.x + y * VIEW_R.y + z * VIEW_R.z, x * VIEW_U.x + y * VIEW_U.y + z * VIEW_U.z];

class Sheet {
  // sway: { base, amp } bends everything above `base` (a world height) in the wind (see swayAt)
  constructor(seed, { sweep = false, capacity = 4096, sway = null } = {}) {
    this.swayOn = sway;
    this.rng = new RNG(seed);
    this.ink = new StrokeSet('ink', { capacity });
    this.chalk = new StrokeSet('chalk', { capacity: 256 });
    this.sets = { ...inkPair(this.ink), chalk: this.chalk };
    this.solid = { pos: [], nor: [], col: [], surf: [], flat: [] };
    this.printed = null;                // a PrintSet, once a plant is printed here
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = false;
    this.sweep = sweep;
    this.objects = 0;
    this.meshes = [];
    this.own = [];
    this.top = 0;
  }

  // geometry (in this sheet's space) drawn in a style: a style object, a style name, or one per geometry group
  addStatic(geo, style, opts = {}) {
    const styles = (Array.isArray(style) ? style : [style]).map(s => (typeof s === 'string' ? styleOf(s) : s));
    geo.computeBoundingBox();
    this.top = Math.max(this.top, geo.boundingBox.max.y);
    const [o0, o1] = opts.order || [0, 0.4];
    drawGeometry(geo, styles.length === 1 ? styles[0] : styles, this.sets, this.rng.fork(this.objects++), { order0: o0, order1: o1, mode: 'picture', creaseDeg: opts.creaseDeg });
    const src = geo.index ? geo.toNonIndexed() : geo;
    const groups = src.groups && src.groups.length ? src.groups : [{ start: 0, count: src.attributes.position.count, materialIndex: 0 }];
    const P = src.attributes.position.array, N = src.attributes.normal.array, S = this.solid;
    for (const g of groups) {
      const s = styles[g.materialIndex] || styles[0];
      if (!s.solid) continue;
      const { col, surf, flat } = surfOf(s.solid);
      for (let i = g.start; i < g.start + g.count; i++) {
        S.pos.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); S.nor.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
        S.col.push(col[0], col[1], col[2]); S.surf.push(surf[0], surf[1], surf[2], surf[3]); S.flat.push(flat);
      }
    }
    geo.dispose();
  }

  // a free line through points [[x,y,z], ...] in a style's wire (or line) settings
  addWire(points, style, opts = {}) {
    const s = typeof style === 'string' ? styleOf(style) : style;
    const ls = s.wire || s.line || STYLES.card.line;
    const [o0, o1] = opts.order || [0.1, 0.5];
    const set = ls.tool === 'crayon' ? this.sets.fill : ls.tool === 'chalk' ? this.chalk : this.sets.line;
    const dense = [];
    for (let i = 0; i < points.length; i++) {
      if (i) {
        const a = points[i - 1], b = points[i];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const k = Math.min(60, Math.ceil(l / 0.4));
        for (let j = 1; j < k; j++) dense.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k, a[2] + (b[2] - a[2]) * j / k]);
      }
      dense.push(points[i]);
    }
    const passes = 1 + (this.rng.chance(ls.again ?? 0.3) ? 1 : 0);
    for (let k = 0; k < passes; k++) {
      set.add(new Float32Array(dense.flat()), dense.length, {
        width: (opts.width ?? ls.width ?? 0.05) * (k ? 0.85 : 1), color: rgb(opts.color || ls.color || 'graphite'),
        pressure: (opts.pressure ?? ls.pressure ?? 0.9) * (k ? 0.75 : 1), seed: this.rng.f() * 1000, taper: opts.taper ?? ls.taper ?? 0.7, order0: o0, order1: o1,
      });
    }
  }

  // a stroke straight into the drawing. tool: 'pencil' | 'crayon' | 'chalk'. pts: flat [x,y,z,...]
  stroke(tool, pts, o) {
    const n = pts.length / 3;
    if (n < 2) return;
    const arr = pts instanceof Float32Array ? pts : new Float32Array(pts);
    if (tool === 'chalk') this.chalk.add(arr, n, o);
    else this.ink.add(arr, n, { ...o, tool: tool === 'crayon' ? 1 : 0 });
  }

  // triangles of flat colour facing the viewer. pts: flat [x,y,z,...] (three per triangle); colour [r,g,b]
  tris(pts, colour, surf = SURF_PETAL) {
    const S = this.solid;
    const nx = -VIEW_F.x, ny = -VIEW_F.y, nz = -VIEW_F.z;
    for (let i = 0; i < pts.length; i += 3) {
      S.pos.push(pts[i], pts[i + 1], pts[i + 2]); S.nor.push(nx, ny, nz);
      S.col.push(colour[0], colour[1], colour[2]); S.surf.push(surf[0], surf[1], surf[2], surf[3]); S.flat.push(1);
      if (pts[i + 1] > this.top) this.top = pts[i + 1];
    }
  }

  finish() {
    const S = this.solid;
    if (S.pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(S.nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(S.col, 3));
      g.setAttribute('aSurf', new THREE.Float32BufferAttribute(S.surf, 4));
      g.setAttribute('aFlat', new THREE.Float32BufferAttribute(S.flat, 1));
      g.computeBoundingSphere();
      // a sheet that colours itself in, or bends in the wind, needs a material of its own
      const own = this.sweep || !!this.swayOn;
      const mat = multiGouache(own);
      if (this.swayOn) swaySolid(mat, this.swayOn);
      if (own) { mat.uniforms.uSweep.value = this.sweepUniform(); this.own.push(mat); }
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh); this.meshes.push(mesh); this.solidMesh = mesh;
      this.own.push(g);
    }
    this.solid = null;
    if (this.printed) {
      const g = this.printed.geometry(), mat = printMaterial(this.swayOn);
      mat.uniforms.uSweep.value = this.sweepUniform();
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh); this.meshes.push(mesh); this.printMesh = mesh;
      this.own.push(g, mat);
      this.printed = null;
    }
    this.strokeMeshes = [];
    for (const set of [this.ink, this.chalk]) {
      if (!set.n) continue;
      set.material = strokeMat(set.tool);
      if (this.swayOn) swayStrokes(set.material, this.swayOn);
      const m = set.mesh();
      m.matrixAutoUpdate = false;
      this.group.add(m); this.strokeMeshes.push(m); this.meshes.push(m);
      this.own.push(m.geometry, m.material);
    }
    this.group.updateMatrixWorld(true);
    return this;
  }

  // one front for everything on the sheet that colours itself in
  sweepUniform() { return this.sweepU || (this.sweepU = new THREE.Vector4(0, 0, 1, this.sweep ? 0 : 1)); }
  // every corner drawn so far, for framing a portrait: [[x, y, z], ...]. Before finish()
  corners() {
    const out = [];
    for (const P of [this.solid && this.solid.pos, this.printed && this.printed.pos]) if (P) for (let i = 0; i < P.length; i += 3) out.push([P[i], P[i + 1], P[i + 2]]);
    return out;
  }

  // 0 nothing .. 1 all there: the pencil goes first, the colour follows (centre and radius in picture space)
  setReveal(r, centre) {
    // (printed plants have no pencil lines to wait for, so theirs starts at once)
    const wait = this.strokeMeshes.length ? 0.25 : 0;
    const lines = Math.min(1, r / 0.7), colour = clamp((r - wait) / (0.95 - wait), 0, 1);
    for (const m of this.strokeMeshes) m.material.uniforms.uReveal.value = r >= 1 ? 2 : lines;
    if (this.sweepU) {
      if (centre) this.sweepU.set(centre[0], centre[1], centre[2], this.sweepU.w);
      this.sweepU.w = r >= 1 ? 1 : colour;
    }
    for (const m of [this.solidMesh, this.printMesh]) if (m) m.visible = r > 0.02;
  }

  dispose() {
    this.group.removeFromParent();
    for (const o of this.own) o.dispose && o.dispose();
    this.own = [];
  }
}
// ------------------------------------------------------------------------------------------ wind
// Plants sway: everything above the ground of a sheet leans with the breeze, more toward the top of the stem, on
// a drawn-animation beat (15 a second). Gusts roll slowly across the garden. A plant someone points at gives a
// little shiver. Solid shapes and strokes bend together, so flowers stay whole.
U.uWind = { value: state.calm ? 0 : 1 };
U.uPoke = { value: new THREE.Vector4(0, 0, -99, 0) };       // x, z, when (on the 15-a-second beat), how hard
const SWAY_GLSL = `
uniform float uWind;
uniform vec4 uPoke;
uniform vec2 uSwayK;                  // the ground under this sheet (world y), how far it bends
vec3 swayAt(vec3 w){
  float h = max(0.0, w.y - uSwayK.x);
  if (h <= 0.0 || uWind <= 0.0) return w;
  float k = h * h / (h + 0.5) * uSwayK.y;
  float t = floor(uTime * 15.0) / 15.0;
  float ph = dot(w.xz, vec2(0.23, 0.19));
  float gust = 0.55 + 0.45 * sin(t * 0.33 + dot(w.xz, vec2(0.045, 0.03)));
  float s = (sin(t * 1.5 + ph) * 0.7 + sin(t * 2.6 + ph * 1.9) * 0.3) * gust;
  vec2 d = w.xz - uPoke.xy;
  float age = t - uPoke.z;
  float poke = (age > 0.0 && age < 2.5) ? exp(-dot(d, d) * 3.0) * sin(age * 13.0) * exp(-age * 2.2) * uPoke.w : 0.0;
  w.xz += vec2(0.7071, -0.7071) * (s * 0.06 + poke * 0.16) * k * uWind;
  return w;
}
`;
function swaySolid(m, { base = 0, amp = 1 } = {}) {
  m.uniforms.uWind = U.uWind; m.uniforms.uPoke = U.uPoke;
  m.uniforms.uSwayK = { value: new THREE.Vector2(base, amp) };
  m.vertexShader = m.vertexShader
    .replace('void main(){', 'uniform float uTime;\n' + SWAY_GLSL + 'void main(){')
    .replace('  vN = wn;\n  vWp = wp.xyz;', '  wp.xyz = swayAt(wp.xyz);\n  vN = wn;\n  vWp = wp.xyz;');
  m.needsUpdate = true;
  return m;
}
function swayStrokes(m, { base = 0, amp = 1 } = {}) {
  m.uniforms.uWind = U.uWind; m.uniforms.uPoke = U.uPoke;
  m.uniforms.uSwayK = { value: new THREE.Vector2(base, amp) };
  m.vertexShader = m.vertexShader
    .replace('void main(){', SWAY_GLSL + 'void main(){')
    .replace('vec3 w1 = (modelMatrix * vec4(iP1, 1.0)).xyz;', 'vec3 w1 = (modelMatrix * vec4(iP1, 1.0)).xyz;\n  w0 = swayAt(w0); w1 = swayAt(w1);');
  m.needsUpdate = true;
  return m;
}
// a little shiver for the plant at a world point (the pointer found it, or it was picked)
function pokePlant(p, how = 1) {
  if (state.calm || !p) return;
  U.uPoke.value.set(p[0], p[2], Math.floor(U.uTime.value * 15) / 15, how);
}

// surface settings for flat colour: fill (how solid), lit, deep, shade
const SURF_PETAL = [0.99, 0.97, 0.03, 0];
const SURF_LEAF = [0.97, 0.94, 0.05, 0];

export { SWAY_GLSL, Sheet, toPic, _pv, pokePlant };
