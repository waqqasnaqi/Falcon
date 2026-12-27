import * as THREE from 'three';
import { rgb } from './palette.js';

const { ELEV, VIEW_F, VIEW_R, VIEW_U, LIGHT, U, GLSL_COMMON, GLSL_TOOTH, GLSL_GRAIN, loadTexture, loadTextureAsync } = (() => {
// Values every shader in the drawing shares: where the sheet of paper is, how far in we are, which "boil" frame we are on.



// Camera direction never changes (that is what lets a 3-D world be drawn like a flat picture),
// so the picture plane has one fixed right and up vector for the whole life of the page.
const ELEV = 33 * Math.PI / 180;          // how far the camera looks down
const ce = Math.cos(ELEV), se = Math.sin(ELEV);
const VIEW_F = new THREE.Vector3(-ce * Math.SQRT1_2, -se, -ce * Math.SQRT1_2);   // into the picture
const VIEW_R = new THREE.Vector3(Math.SQRT1_2, 0, -Math.SQRT1_2);                 // picture right
const VIEW_U = new THREE.Vector3().crossVectors(VIEW_R, VIEW_F).normalize();      // picture up

// Where the light comes from, for deciding which faces get shaded harder.
const LIGHT = new THREE.Vector3(-0.45, 0.75, 0.48).normalize();

const U = {
  uTooth:  { value: null },                       // paper tooth (tileable grey noise)
  uCloud:  { value: null },                       // soft blotches: the hand never presses evenly
  uViewR:  { value: VIEW_R },
  uViewU:  { value: VIEW_U },
  uViewF:  { value: VIEW_F },
  uUpp:    { value: 0.05 },                       // world units per device pixel
  uDpr:    { value: 1 },
  uBoil:   { value: 0 },                          // steps a few times a second: lines are "redrawn"
  uTime:   { value: 0 },
  uPaper:  { value: new THREE.Vector3(...rgb('paper')) },
};

// GLSL shared by every material ------------------------------------------------------------------
const GLSL_COMMON = /* glsl */`
precision highp float;
uniform sampler2D uTooth;
uniform vec3 uViewR, uViewU, uViewF;
uniform float uUpp, uDpr, uBoil, uTime;
uniform vec3 uPaper;

float hash11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float vnoise(float x){ float i = floor(x); float f = x - i; f = f*f*(3.0-2.0*f); return mix(hash11(i), hash11(i+1.0), f); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }

// picture-plane position of a world point, in world units
vec2 pictureOf(vec3 w){ return vec2(dot(w, uViewR), dot(w, uViewU)); }
`;

const GLSL_TOOTH = /* glsl */`
// Paper tooth that keeps the same apparent grain at every zoom: two octaves, cross-faded.
// It is pinned to the sheet, so it slides with the drawing when you pan.
float toothAt(vec2 pic){
  float texel = uUpp * 1.35 * uDpr;                 // one tooth texel is about this many world units
  float L = log2(texel);
  float l0 = floor(L), f = L - l0;
  float s0 = exp2(l0) * 512.0;
  float a = texture2D(uTooth, pic / s0).r;
  float b = texture2D(uTooth, pic / (s0 * 2.0) + vec2(0.37, 0.61)).r;
  return mix(a, b, f);
}
`;

const GLSL_GRAIN = /* glsl */`
// The grain of a crayon dragged across the page: the paper's tooth, drawn out along the direction of the hand.
float grainAt(vec2 pic){
  vec2 r = vec2(pic.x * 0.766 + pic.y * 0.643, -pic.x * 0.643 + pic.y * 0.766);     // the hand works at about 40 degrees
  float texel = uUpp * 1.35 * uDpr;
  float L = log2(texel);
  float l0 = floor(L), f = L - l0;
  float s0 = exp2(l0) * 512.0;
  vec2 q = r * vec2(0.16, 1.0);
  float a = texture2D(uTooth, q / s0 + vec2(0.11, 0.53)).r;
  float b = texture2D(uTooth, q / (s0 * 2.0) + vec2(0.71, 0.29)).r;
  return mix(a, b, f);
}
`;

function loadTexture(url, { repeat = true, srgb = false, mip = true } = {}) {
  const t = new THREE.TextureLoader().load(url);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  return t;
}

function loadTextureAsync(url, opts) {
  return new Promise((res, rej) => {
    const t = new THREE.TextureLoader().load(url, () => res(t), undefined, rej);
    const { repeat = true, mip = true } = opts || {};
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
    t.colorSpace = THREE.NoColorSpace;
    t.generateMipmaps = mip;
    t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 4;
  });
}

return { ELEV, VIEW_F, VIEW_R, VIEW_U, LIGHT, U, GLSL_COMMON, GLSL_TOOTH, GLSL_GRAIN, loadTexture, loadTextureAsync };
})();

export { GLSL_COMMON, GLSL_TOOTH, GLSL_GRAIN, U, LIGHT, VIEW_F, VIEW_R, VIEW_U, loadTextureAsync };
