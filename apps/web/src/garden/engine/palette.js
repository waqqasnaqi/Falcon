import * as THREE from 'three';

// Colours are used exactly as they are written.
THREE.ColorManagement.enabled = false;

const { PAL, col, rgb, deep } = (() => {
// The whole world is drawn with one small box of crayons.


const PAL = {
  paper:    '#f3eee3',   // the sheet
  card:     '#f6f2e9',   // white card, a touch lighter than the sheet
  graphite: '#2b2a27',   // pencil
  soft:     '#6b6862',   // light pencil
  clay:     '#d9623b',   // the orange crayon (the bridge, the spark)
  rust:     '#b9482c',   // pressed harder
  kraft:    '#c99872',
  oat:      '#e0d2bb',
  wood:     '#d6a66a',
  olive:    '#7c9150',
  moss:     '#556b3b',
  sage:     '#a9c0a0',
  sky:      '#6f9fd0',
  bay:      '#4f7fb0',
  mist:     '#c3d6e6',
  fig:      '#c9668a',
  blush:    '#e9a9b4',
  mustard:  '#e0aa3c',
  butter:   '#efd58a',
  heather:  '#b9b4d6',
  brick:    '#c2664f',
  red:      '#cf3f2f',
  jade:     '#4d9a7c',
  ink:      '#3d4a63',
  chalk:    '#ffffff',
  grass:    '#b4c988',   // lawn
  leaf:     '#8fa95e',   // tree crowns
  aqua:     '#a4c9e6',   // the bay
  sandy:    '#ecdcb4',
  asphalt:  '#ded7ca',
  board:    '#d9c3a1',   // the cut edge of card and earth
  stone:    '#d8d2c6',
  skinA:    '#f1c7a5',
  skinB:    '#d9a07a',
  skinC:    '#a86f4c',
  skinD:    '#7a4b33',
};

const cache = new Map();
function col(name) {
  let c = cache.get(name);
  if (!c) {
    c = new THREE.Color(PAL[name] || name);
    cache.set(name, c);
  }
  return c;
}

// r,g,b in 0..1, with the colours treated as display values (no linear conversion: the shaders work in display space)
function rgb(name) {
  const hex = PAL[name] || name;
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// a pressed-harder version of a crayon, as a hex string (k < 1 darker)
function deep(name, k = 0.8) {
  const c = rgb(name);
  const h = v => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  // darker and a touch more saturated, the way wax builds up
  const m = (c[0] + c[1] + c[2]) / 3;
  return '#' + h((m + (c[0] - m) * 1.12) * k) + h((m + (c[1] - m) * 1.12) * k) + h((m + (c[2] - m) * 1.12) * k);
}

return { PAL, col, rgb, deep };
})();

export { rgb, deep, PAL };
