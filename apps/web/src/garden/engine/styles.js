import { deep } from './palette.js';

const { pencil, pencilSoft, shadeHatch, marks, crayon, colored, wireStyle, STYLES, registerStyles } = (() => {
// How each material is drawn. A model made in Blender only names its materials; the look lives here.
//
// The picture is made of solid, clearly readable shapes: every coloured thing is laid in with one crayon
// (lighter on the faces toward the light, pressed harder on the faces turned away), given a firm outline,
// and finished with a few deliberate marks. White things are bare card with an outline.
//
//   solid: the surface itself  { color, fill (how solidly it is coloured), lit, deep, shade }   (null = marks only)
//   fill:  crayon marks laid on top: one layer or several; a layer may be limited to faces of a given tone
//          (0 toward the light, 1 in between, 2 turned away) with `tones`, or changed per tone with `byTone`
//   line:  the pencil (or crayon) used on its edges, null for none
//   wire:  for loose lines (Blender wires): { tool, color, width, ... }


const pencil = { color: 'graphite', width: 0.07, pressure: 1.0, over: 0.035, overSd: 0.035, again: 0.15 };
const pencilSoft = { color: 'soft', width: 0.05, pressure: 0.85, over: 0.03, overSd: 0.03, again: 0.1 };

// light pencil shading for the turned-away side of white things (not used by default: white card stays clean)
const shadeHatch = {
  kind: 'hatch', color: 'soft', angle: 52, angleJit: 5, spacing: 0.3, width: 0.05, widthJit: 0.3, pressure: 0.45, pressureJit: 0.3,
  over: 0.0, overSd: 0.06, bow: 0.015, dash: 1.9, gap: 0.14, skip: 0.2, valueJit: 0.0, tones: [2],
};

// A few strokes of the same crayon pressed harder, laid over a solid colour so that it looks hand-coloured.
function marks(color, o = {}) {
  return {
    kind: 'hatch', color: deep(color, 0.82), angle: 38, angleJit: 8, spacing: 0.6, width: 0.12, widthJit: 0.3, pressure: 0.55, pressureJit: 0.3,
    over: 0.0, overSd: 0.05, bow: 0.02, dash: 2.0, gap: 0.5, skip: 0.3, valueJit: 0.05,
    byTone: [
      { spacing: 1.1, pressure: 0.4, skip: 0.5 },        // toward the light: hardly any
      {},
      { spacing: 0.4, pressure: 0.7, skip: 0.15 },       // turned away: worked over
    ],
    ...o,
  };
}

// Back-and-forth colouring-in (scribble). Kept for the few places that want a loose patch of colour with no
// surface under it; do not use it as the only colour of a solid thing.
function crayon(color, o = {}) {
  return {
    kind: 'zigzag', color, angle: 40, angleJit: 10, spacing: 0.24, width: 0.15, widthJit: 0.3, pressure: 0.85, pressureJit: 0.2,
    over: 0.03, overSd: 0.06, bow: 0.025, lift: 12, valueJit: 0.06,
    ...o,
  };
}

// One crayon: a solid coloured surface in three tones, a few marks, an outline.
// o.cover: how solid (default 0.94). o.plain: no marks. o.fill: changes to the marks. o.solid: changes to the surface.
function colored(color, lineColor, o = {}) {
  return {
    solid: { color, shade: 0, fill: o.cover ?? 0.94, lit: 0.86, deep: 0.17, ...(o.solid || {}) },
    fill: o.plain ? null : [marks(color, o.fill)],
    line: { color: lineColor || 'graphite', width: 0.075, pressure: 1.0, over: 0.03, overSd: 0.035, again: 0.15, ...(o.line || {}) },
  };
}

// 'crayon_<colour>' and 'crayon_<colour>_thin' / '_thick' wires: a single crayon line in any colour of the box
function wireStyle(name) {
  const m = /^crayon_([a-zA-Z]+)(_thin|_thick)?$/.exec(name);
  if (!m) return null;
  const w = m[2] === '_thin' ? 0.085 : m[2] === '_thick' ? 0.22 : 0.14;
  return { solid: null, fill: null, wire: { tool: 'crayon', color: m[1], width: w, pressure: 1.0, again: 0.35, taper: 0.4 } };
}

const outlineOnly = { outline: 1, border: 1, crease: 0, seam: 0 };

const STYLES = {
  // white card with pencil edges; the turned-away sides a shade greyer
  card: { solid: { color: 'card', shade: 0.95 }, fill: null, line: pencil },
  cardPlain: { solid: { color: 'card', shade: 0.95 }, fill: null, line: pencil },
  cardHatch: { solid: { color: 'card', shade: 0.95 }, fill: [shadeHatch], line: pencil },
  cardSoft: { solid: { color: 'card', shade: 0.7 }, fill: null, line: pencilSoft },
  paper: { solid: { color: 'paper', shade: 0 }, fill: null, line: null },
  hidden: { solid: { color: 'card', shade: 0.3 }, fill: null, line: null },
  concrete: { solid: { color: 'stone', shade: 0, fill: 0.86, lit: 0.72, deep: 0.1 }, fill: null, line: pencil },

  // the slab every room stands on: a board of card, its cut edge in board-brown
  slabTop: { solid: { color: 'card', shade: 0 }, fill: null, line: pencil },
  slabSide: {
    solid: { color: 'board', shade: 0, fill: 0.9, lit: 1, deep: 0.14 },
    fill: [{ kind: 'hatch', color: deep('board', 0.84), angle: 'along', angleJit: 1.5, spacing: 0.2, width: 0.08, pressure: 0.5, pressureJit: 0.3, over: -0.02, overSd: 0.06, dash: 5, gap: 0.5, skip: 0.2, valueJit: 0.05 }],
    line: pencil,
  },

  // one crayon each
  clay: colored('clay', 'rust'),
  rust: colored('rust', deep('rust', 0.6)),
  kraft: colored('kraft'),
  oat: colored('oat'),
  wood: colored('wood', null, { fill: { angle: 'along', angleJit: 3, spacing: 0.45, dash: 3 } }),
  olive: colored('olive', 'moss'),
  moss: colored('moss', deep('moss', 0.6)),
  sage: colored('sage'),
  sky: colored('sky', 'ink'),
  bay: colored('bay', 'ink'),
  mist: colored('mist'),
  fig: colored('fig'),
  blush: colored('blush'),
  mustard: colored('mustard'),
  butter: colored('butter'),
  heather: colored('heather'),
  brick: colored('brick', 'rust'),
  red: colored('red', deep('red', 0.55)),
  jade: colored('jade', deep('jade', 0.55)),
  ink: colored('ink'),
  graphite: colored('graphite'),
  grass: colored('grass', 'moss'),
  leaf: colored('leaf', 'moss'),
  aqua: colored('aqua', 'ink'),
  stone: colored('stone'),
  board: colored('board'),

  tyre: { solid: { color: 'graphite', shade: 0, fill: 0.96, lit: 0.95, deep: 0.1 }, fill: null, line: null },
  soft: colored('soft', null, { plain: true, line: { width: 0 } }),
  hub: { solid: { color: 'card', shade: 0 }, fill: null, line: null },

  // dark openings (doorways, tunnels) and window glass
  shadow: { solid: { color: 'ink', shade: 0, fill: 0.95, lit: 1, deep: 0 }, fill: null, line: pencil },
  glass: {
    solid: { color: 'mist', shade: 0, fill: 0.92, lit: 1, deep: 0.08 },
    fill: [{ kind: 'hatch', color: 'sky', angle: 54, angleJit: 4, spacing: 0.34, width: 0.07, pressure: 0.5, pressureJit: 0.3, over: -0.03, overSd: 0.03, dash: 0.7, gap: 0.5, skip: 0.45 }],
    line: pencil,
  },

  // tree crowns and bushes: a solid green lump with a soft outline and a few leaf marks
  foliage: {
    solid: { color: 'leaf', shade: 0, fill: 0.95, lit: 0.88, deep: 0.16, flat: 0 },
    fill: [{ kind: 'tufts', color: [['moss', 2], ['olive', 1]], angle: 30, tuftJit: 70, spacing: 0.42, step: 0.6, len: 0.32, width: 0.1, widthJit: 0.3, pressure: 0.7, pressureJit: 0.3, bow: 0.25, valueJit: 0.08, maxSeg: 0.12, skip: 0.2 }],
    line: { color: 'moss', width: 0.07, pressure: 0.95, over: 0.0, overSd: 0.02, again: 0.25, weights: outlineOnly },
  },

  // terrain
  lawn: {
    solid: { color: 'grass', shade: 0, fill: 0.92, lit: 1, deep: 0.1, flat: 0 },
    fill: [{ kind: 'tufts', color: [['olive', 3], ['moss', 1], ['leaf', 2]], angle: 66, tuftJit: 18, spacing: 0.5, step: 0.85, len: 0.42, width: 0.1, widthJit: 0.3, pressure: 0.7, pressureJit: 0.3, bow: 0.08, valueJit: 0.08, maxSeg: 0.25 }],
    line: null,
  },
  scrub: {
    solid: { color: 'grass', shade: 0, fill: 0.9, lit: 1, deep: 0.16, flat: 0 },
    fill: [{ kind: 'tufts', color: [['olive', 3], ['moss', 1.5], ['kraft', 1.5]], angle: 64, tuftJit: 26, spacing: 0.45, step: 0.7, len: 0.5, width: 0.11, widthJit: 0.35, pressure: 0.7, pressureJit: 0.3, bow: 0.08, valueJit: 0.1, maxSeg: 0.25 }],
    line: { color: 'moss', width: 0.07, pressure: 0.9, over: 0.0, overSd: 0.03, again: 0.2, weights: { outline: 1, border: 0, crease: 0, seam: 0 } },
  },
  hill: {
    solid: { color: 'leaf', shade: 0, fill: 0.93, lit: 0.88, deep: 0.12, flat: 0 },
    fill: [{ kind: 'tufts', color: [['moss', 2], ['olive', 2]], angle: 64, tuftJit: 30, spacing: 0.6, step: 0.95, len: 0.6, width: 0.12, widthJit: 0.3, pressure: 0.65, pressureJit: 0.3, bow: 0.1, valueJit: 0.1, maxSeg: 0.25 }],
    line: { color: 'moss', width: 0.075, pressure: 0.95, over: 0.0, overSd: 0.03, again: 0.25, weights: { outline: 1, border: 0, crease: 0, seam: 0 } },
  },
  cutEarth: {
    solid: { color: 'board', shade: 0, fill: 0.9, lit: 1, deep: 0.14 },
    fill: [{ kind: 'hatch', color: deep('board', 0.82), angle: 'along', angleJit: 3, spacing: 0.34, width: 0.09, pressure: 0.5, pressureJit: 0.3, over: -0.02, overSd: 0.06, dash: 3.5, gap: 0.6, skip: 0.3, valueJit: 0.06 }],
    line: pencil,
  },
  sand: {
    solid: { color: 'sandy', shade: 0, fill: 0.9, lit: 1, deep: 0.08, flat: 0 },
    fill: [{ kind: 'tufts', color: [['kraft', 2], ['oat', 1]], angle: 8, tuftJit: 60, spacing: 0.55, step: 0.95, len: 0.14, width: 0.09, widthJit: 0.4, pressure: 0.65, pressureJit: 0.3, bow: 0.05, valueJit: 0.08 }],
    line: pencilSoft,
  },
  rock: { solid: { color: 'stone', shade: 0, fill: 0.9, lit: 0.8, deep: 0.2 }, fill: null, line: pencil },
  road: { solid: { color: 'asphalt', shade: 0, fill: 0.85, lit: 1, deep: 0.05 }, fill: null, line: pencilSoft },

  // the bay: a calm sheet of blue with small wave marks that drift
  water: {
    solid: { color: 'aqua', shade: 0, fill: 0.9, lit: 1, deep: 0 },
    fill: [
      { kind: 'tufts', sway: true, color: [['bay', 2], ['sky', 2]], angle: 0, tuftJit: 5, spacing: 0.8, step: 2.0, len: 1.0, width: 0.09, widthJit: 0.25, pressure: 0.85, pressureJit: 0.15, bow: 0.16, valueJit: 0.06, maxSeg: 0.2 },
      { kind: 'tufts', sway: true, chalk: true, color: 'chalk', angle: 0, tuftJit: 5, spacing: 1.7, step: 3.6, len: 0.7, width: 0.1, widthJit: 0.25, pressure: 0.9, pressureJit: 0.1, bow: 0.16, valueJit: 0, maxSeg: 0.2 },
    ],
    line: null,
  },

  // free lines (Blender wires)
  cable: { solid: null, fill: null, wire: { tool: 'crayon', color: 'clay', width: 0.15, pressure: 1.0, again: 0.5, taper: 0.3 } },
  suspender: { solid: null, fill: null, wire: { tool: 'pencil', color: 'rust', width: 0.05, pressure: 0.9, again: 0.05, taper: 0.4 } },
  pencil: { solid: null, fill: null, wire: { tool: 'pencil', color: 'graphite', width: 0.07, pressure: 1.0, again: 0.2 } },
  pencil_thin: { solid: null, fill: null, wire: { tool: 'pencil', color: 'graphite', width: 0.045, pressure: 0.9, again: 0.1 } },
  pencil_soft: { solid: null, fill: null, wire: { tool: 'pencil', color: 'soft', width: 0.05, pressure: 0.8, again: 0.1 } },
  dash_mustard: { solid: null, fill: null, wire: { tool: 'crayon', color: 'mustard', width: 0.11, pressure: 0.8, again: 0, dash: [0.7, 0.75] } },
};

// A room may bring styles of its own: registerStyles({ myRoom_awning: colored('red'), ... }).
// Prefix the names with the room's id so two rooms never fight over one.
function registerStyles(extra) {
  for (const k in extra) STYLES[k] = extra[k];
}

return { pencil, pencilSoft, shadeHatch, marks, crayon, colored, wireStyle, STYLES, registerStyles };
})();

export { STYLES, wireStyle, colored, pencilSoft, registerStyles };
