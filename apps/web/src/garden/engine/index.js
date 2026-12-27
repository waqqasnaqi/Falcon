// The drawing engine of the Kudos Garden, copied from the page of the same name in Claude's gallery and split into
// modules at the section marks it already had. Left out: its own data, Slack, page and people walking about. Falcon
// decides what grows where in ../layout.ts, and ../stage.ts runs it. Only what is exported here is used outside.
export { U, VIEW_R, loadTextureAsync } from './shared.js';
export { createRenderer, createScene } from './renderer.js';
export { hashStr } from './rng.js';
export { state, hash2, rngOf, personColour, PETALS } from './kit.js';
export { seesStrokes, Sun } from './look.js';
export { pokePlant } from './sheet.js';
export { BED_N, LOT, MAX_PLOTS, lotCells, ringFor } from './plot.js';
export { View } from './view.js';
export { FlowerArt } from './art.js';
export { Garden } from './world.js';
