import * as THREE from 'three';
import { U } from './shared.js';
import { makeStrokeMaterial } from './strokes.js';
import { gouacheStroke, gouacheMaterial } from './look.js';
import { colored, pencilSoft, registerStyles } from './styles.js';
import { hashStr } from './rng.js';

// =====================================================================================================
// The kit: page-wide state, seeded noise, plain shapes built straight into place (metres; x runs right-and-down
// on the page, z left-and-down, y up; the camera looks from +x,+z), the extra crayon styles the garden uses, and
// people (from Client Town, after Seven by Seven).
// =====================================================================================================
/** Shared by everything that moves. `calm` stops all motion; the garden page sets it. */
const state = { time: 0, frames: 0, calm: false };

const DEG = Math.PI / 180;
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash2 = (x, y, s = 0) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const rngOf = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

// ------------------------------------------------------------------------------------------ shapes
function tf(g, o = {}) {
  const { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = o;
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  if (rz) g.rotateZ(rz);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (x || y || z) g.translate(x, y, z);
  return g;
}
const box = (w, h, d, o) => tf(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), o);
const boxC = (w, h, d, o) => tf(new THREE.BoxGeometry(w, h, d), o);
const cyl = (r, h, o, sides = 12, top = null) => tf(new THREE.CylinderGeometry(top ?? r, r, h, sides).translate(0, h / 2, 0), o);
const cone = (r, h, o, sides = 10) => tf(new THREE.ConeGeometry(r, h, sides).translate(0, h / 2, 0), o);
const ball = (r, o, w = 12, h = 8) => tf(new THREE.SphereGeometry(r, w, h), o);
function prismGeo(pts, depth, o) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, steps: 1, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  return tf(g, o);
}
// a flat shape on the ground (pts in x, z), raised to y, `h` thick
function slabShape(pts, y, h) {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], -p[1])));
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, steps: 1, curveSegments: 6 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}
function gable(cx, cz, w, d, y, h, along = 'x', over = 0.35) {
  if (along === 'z') return prismGeo([[-w / 2 - over, 0], [w / 2 + over, 0], [0, h]], d + over * 2, { x: cx, y, z: cz });
  return prismGeo([[-d / 2 - over, 0], [d / 2 + over, 0], [0, h]], w + over * 2, { ry: Math.PI / 2, x: cx, y, z: cz });
}

// geometry with only what the drawing needs, non-indexed
function plain(geo, matrix) {
  const g = new THREE.BufferGeometry();
  const src = geo.index ? geo.toNonIndexed() : geo;
  g.setAttribute('position', src.attributes.position.clone());
  if (src.attributes.normal) g.setAttribute('normal', src.attributes.normal.clone());
  else g.computeVertexNormals();
  if (matrix) g.applyMatrix4(matrix);
  return g;
}
// several geometries as one (positions and normals only, one style)
function merge(geos) {
  const parts = geos.filter(Boolean).map(g => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const s of parts) { if (!s.attributes.normal) s.computeVertexNormals(); n += s.attributes.position.count; }
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const s of parts) {
    pos.set(s.attributes.position.array.subarray(0, s.attributes.position.count * 3), o * 3);
    nor.set(s.attributes.normal.array.subarray(0, s.attributes.position.count * 3), o * 3);
    o += s.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return g;
}

// Seen from far away, a crayon mark is a fraction of a pixel: every stroke material can drop them then (the
// solid colour and the pencil outlines stay). The shared uniform uHideMarks sends crayon strokes off screen.
U.uHideMarks = { value: 0 };
function strokeMat(tool, opts) {
  const m = makeStrokeMaterial(tool, opts);
  m.uniforms.uHideMarks = U.uHideMarks;
  m.vertexShader = m.vertexShader
    .replace('void main(){', 'uniform float uHideMarks;\nvoid main(){')
    .replace('float tool = iN.w; vTool = tool;', 'float tool = iN.w; vTool = tool;\n  if (uHideMarks > 0.5 && tool > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }');
  return gouacheStroke(m);
}

// ------------------------------------------------------------------------------------------ the garden's crayons
// The box of crayons from Seven by Seven, plus the flower colours (names the flower artist chooses from).
const FLOWER_HEX = {
  coral: '#f46c48', rose: '#e8466f', blush: '#f79cb3', magenta: '#d4369a', plum: '#9a3d92', lilac: '#b590ec',
  violet: '#7b55dc', cornflower: '#4b80e6', sky: '#4fb2ee', butter: '#ffd640', marigold: '#ff9e1c', tangerine: '#ff742a',
  poppy: '#ee3a2b', peach: '#ffab87', cream: '#fff4d8', white: '#ffffff', mint: '#4fcfac', gold: '#f6b81c',
};
const CENTRE_HEX = { sun: '#ffc928', amber: '#e98a12', brown: '#5e3820', wine: '#5a1e3e', olive: '#6f8a2a', cream: '#f7e6bd' };
const PETALS = ['coral', 'rose', 'blush', 'magenta', 'plum', 'lilac', 'violet', 'cornflower', 'sky', 'mint', 'butter', 'marigold', 'tangerine', 'poppy', 'peach', 'cream', 'white'];
const CENTRES = Object.keys(CENTRE_HEX);
const KINDS = ['forgetmenot', 'marigold', 'daisy', 'tulip', 'aster', 'poppy', 'rose', 'lavender', 'peony', 'hydrangea', 'cosmos', 'lily', 'allium', 'bell', 'hollyhock',
  'strawberry', 'carrot', 'pumpkin', 'tomato', 'corn', 'cabbage', 'watermelon', 'aubergine', 'pepper', 'blueberry', 'pineapple',
  'starflower', 'crystal', 'lantern', 'moonflower'];
// the kitchen garden: fruit and vegetables, grown big
const CROPS = new Set(['strawberry', 'carrot', 'pumpkin', 'tomato', 'corn', 'cabbage', 'watermelon', 'aubergine', 'pepper', 'blueberry', 'pineapple']);
// magical plants, drawn their own way; the big ones are for shout-outs
const MAGIC = new Set([...CROPS, 'starflower', 'crystal', 'lantern', 'moonflower', 'beanstalk']);
const BIG_KINDS = ['sunflower', 'beanstalk'];
const STEM_GREEN = '#4c8a34', LEAF_GREEN = '#78b648', LEAF_LINE = '#3a6a26';
const pale = hex => hex === FLOWER_HEX.white || hex === FLOWER_HEX.cream;

{
  const extra = {
    blossom: {
      solid: { color: 'blush', shade: 0, fill: 0.95, lit: 0.88, deep: 0.14, flat: 0 },
      fill: [{ kind: 'tufts', color: [['fig', 2], ['blush', 1]], angle: 30, tuftJit: 70, spacing: 0.42, step: 0.6, len: 0.3, width: 0.1, widthJit: 0.3, pressure: 0.7, pressureJit: 0.3, bow: 0.25, valueJit: 0.08, maxSeg: 0.12, skip: 0.25 }],
      line: { color: 'fig', width: 0.07, pressure: 0.95, over: 0, overSd: 0.02, again: 0.25, weights: { outline: 1, border: 1, crease: 0, seam: 0 } },
    },
    pine: {
      solid: { color: 'olive', shade: 0, fill: 0.95, lit: 0.86, deep: 0.18, flat: 0 },
      fill: [{ kind: 'tufts', color: [['moss', 3], ['olive', 1]], angle: 60, tuftJit: 40, spacing: 0.4, step: 0.55, len: 0.32, width: 0.1, widthJit: 0.3, pressure: 0.7, pressureJit: 0.3, bow: 0.2, valueJit: 0.08, maxSeg: 0.12, skip: 0.2 }],
      line: { color: 'moss', width: 0.07, pressure: 0.95, over: 0, overSd: 0.02, again: 0.25, weights: { outline: 1, border: 1, crease: 0.5, seam: 0 } },
    },
    // tilled earth in a bed: dark kraft with rows scratched across it
    bedsoil: {
      solid: { color: '#6b4630', shade: 0, fill: 0.97, lit: 0.95, deep: 0.08, flat: 0 },
      fill: [{ kind: 'hatch', color: '#4a2d1c', angle: 'along', angleJit: 2, spacing: 0.36, width: 0.06, widthJit: 0.3, pressure: 0.5, pressureJit: 0.3, over: -0.02, overSd: 0.05, dash: 2.2, gap: 0.45, skip: 0.25, valueJit: 0.05 }],
      line: null,
    },
    // the wooden boards of a raised bed
    plank: colored('#dca865', '#8a5a2e', { fill: { angle: 'along', angleJit: 2, spacing: 0.16, dash: 6, gap: 0.12, skip: 0.15, pressure: 0.45 } }),
    // sandy garden paths
    gravel: {
      solid: { color: 'sandy', shade: 0, fill: 0.9, lit: 1, deep: 0.06, flat: 0 },
      fill: [{ kind: 'tufts', color: [['kraft', 2], ['oat', 1], ['stone', 1]], angle: 8, tuftJit: 80, spacing: 0.42, step: 0.7, len: 0.1, width: 0.08, widthJit: 0.4, pressure: 0.6, pressureJit: 0.3, bow: 0.05, valueJit: 0.08 }],
      line: null,
    },
    // the island's lawn: the same as Seven by Seven's, tufts a little longer
    meadow: {
      solid: { color: '#bdd394', shade: 0, fill: 0.95, lit: 1, deep: 0.06, flat: 0 },
      fill: [{ kind: 'tufts', color: [['#9fbd72', 3], ['#8fb065', 1]], angle: 70, tuftJit: 25, spacing: 1.7, step: 2.1, len: 0.17, width: 0.07, widthJit: 0.3, pressure: 0.42, pressureJit: 0.2, bow: 0.1, valueJit: 0.04, maxSeg: 0.2, skip: 0.3 }],
      line: null,
    },
    awning: colored('clay', 'rust', { plain: true }),
    awningCard: { solid: { color: 'card', shade: 0.6 }, fill: null, line: { color: 'rust', width: 0.06, pressure: 0.9, over: 0.02, overSd: 0.02, again: 0.1 } },
    chalkboard: colored('graphite', 'graphite', { plain: true }),
    pot: colored('brick', 'rust'),
    cobble: {
      solid: { color: 'stone', shade: 0, fill: 0.88, lit: 0.9, deep: 0.08, flat: 0 },
      fill: [{ kind: 'hatch', color: '#b8b0a2', angle: 'along', angleJit: 30, spacing: 0.55, width: 0.07, widthJit: 0.3, pressure: 0.45, pressureJit: 0.3, over: -0.02, overSd: 0.05, dash: 0.5, gap: 0.6, skip: 0.3, valueJit: 0.05 }],
      line: pencilSoft,
    },
  };
  registerStyles(extra);
}

// the paint the animals share
let ANIMAL_PAINT = null;
const animalPaint = () => ANIMAL_PAINT || (ANIMAL_PAINT = gouacheMaterial({ vertexColors: true, lit: 0.9, deep: 0.15, flat: 0, shade: 0, key: 'people-body', shell: { color: 'graphite', width: 0.014 } }));

/** Everyone's own colour: on their tag, and on the stepping stones they earned for others. */
const PERSON_COLOURS = ['#d9623b', '#4d9a7c', '#6f9fd0', '#c9668a', '#e0aa3c', '#7c9150', '#b9b4d6', '#c2664f'];
const personColour = pid => PERSON_COLOURS[hashStr(pid || '') % PERSON_COLOURS.length];

export { strokeMat, clamp, state, MIN, HOUR, FLOWER_HEX, CENTRE_HEX, BIG_KINDS, MAGIC, merge, box, cyl, personColour, gable, ball, cone, LEAF_GREEN, slabShape, boxC, STEM_GREEN, hash2, animalPaint, rngOf, PETALS };
