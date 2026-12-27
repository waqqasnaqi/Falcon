import * as THREE from 'three';
import { GLSL_COMMON, GLSL_TOOTH, GLSL_GRAIN, U, LIGHT } from './shared.js';
import { rgb } from './palette.js';

const { cardMaterial, multiCardMaterial, surfOf, hullMaterial } = (() => {
// "Card": the opaque surfaces of the model. Mostly they are the bare paper, a touch darker on the shaded
// sides (as if rubbed with the side of a pencil), so that things in front hide things behind.
// A coloured card is coloured-pencil solid: pigment with flecks of paper showing through.




const VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
uniform vec3 uViewR, uViewU, uViewF;
uniform float uUpp, uBoil;
uniform float uHull;                  // > 0: this is the outline shell, pushed out along the normal (metres)
attribute vec3 smoothN;               // optional welded normal for the outline shell
#if defined(HULL_ATTR) || defined(SHELL)
attribute float aHull;                // 0 where a part should get no outline of its own (eyes, cheeks)
#endif
#ifdef SHELL
attribute float aShell;               // 1 on the outline shell: the same body again, inside out, grown a little
uniform float uShellW;
varying float vShell;
#endif
uniform float uDpr;
varying vec3 vN;
varying vec3 vWp;
varying vec3 vOp;
#ifdef USE_COLOR
varying vec3 vCol;
#endif
#ifdef PER_VERTEX
attribute vec4 aSurf;                 // fill, lit, deep, shade
attribute float aFlat;
varying vec4 vSurf; varying float vFlatV;
#endif
void main(){
  #ifdef USE_COLOR
    vCol = color;
  #endif
  #ifdef PER_VERTEX
    vSurf = aSurf; vFlatV = aFlat;
  #endif
  #include <beginnormal_vertex>
  #ifdef HAS_SMOOTHN
    objectNormal = smoothN;
  #endif
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  vOp = position;
  #include <skinning_vertex>
  vec4 wp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    objectNormal = mat3(instanceMatrix) * objectNormal;
  #endif
  wp = modelMatrix * wp;
  vec3 wn = normalize(mat3(modelMatrix) * objectNormal);
  #ifdef HULL
    // grow the shell in the picture plane so the outline has the same weight all round
    vec2 n2 = vec2(dot(wn, uViewR), dot(wn, uViewU));
    float l = length(n2);
    n2 = l > 1e-4 ? n2 / l : vec2(0.0);
    float w = clamp(uHull, 0.85 * uDpr * uUpp, 2.6 * uDpr * uUpp);
    #ifdef HULL_ATTR
      w *= aHull;
    #endif
    // the line swells and thins a little along the body, and shifts with every boil frame
    float wob = 0.85 + 0.3 * sin(dot(position.xyz, vec3(7.1, 9.3, 5.7)) + uBoil * 1.7);
    wp.xyz += (uViewR * n2.x + uViewU * n2.y) * w * wob + uViewF * 0.02;
  #endif
  #ifdef SHELL
    vShell = aShell;
    if (aShell > 0.5) {
      vec2 s2 = vec2(dot(wn, uViewR), dot(wn, uViewU));
      float sl = length(s2);
      s2 = sl > 1e-4 ? s2 / sl : vec2(0.0);
      float sw = clamp(uShellW, 0.85 * uDpr * uUpp, 2.6 * uDpr * uUpp) * aHull;
      // the line swells and thins a little along the body, and shifts with every boil frame
      float swob = 0.85 + 0.3 * sin(dot(position.xyz, vec3(7.1, 9.3, 5.7)) + uBoil * 1.7);
      wp.xyz += (uViewR * s2.x + uViewU * s2.y) * sw * swob + uViewF * 0.02;
    }
  #endif
  vN = wn;
  vWp = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
${GLSL_TOOTH}
${GLSL_GRAIN}
uniform vec3 uColor, uLight, uShadeColor;
#ifdef PER_VERTEX
varying vec4 vSurf; varying float vFlatV;
#define uFill vSurf.x
#define uLit vSurf.y
#define uDeep vSurf.z
#define uShade vSurf.w
#define uFlat vFlatV
#else
uniform float uShade, uFill, uFlat, uLit, uDeep;
#endif
uniform sampler2D uCloud;
#ifdef SWEEP
uniform vec4 uSweep;                  // picture centre (x, y), picture radius, how far the colouring-in has got (0..1)
#endif
#ifdef SHELL
uniform vec3 uShellColor;
varying float vShell;
#endif
varying vec3 vN;
varying vec3 vWp;
varying vec3 vOp;
#ifdef USE_COLOR
varying vec3 vCol;
#endif
void main(){
  vec2 pic = pictureOf(vWp);
  float tooth = toothAt(pic);
#ifdef SWEEP
  // the room is coloured in from the top left to the bottom right, in broad ragged strokes
  if (uSweep.w < 1.0) {
    vec2 q = (pic - uSweep.xy) / uSweep.z;
    float along = 0.5 + 0.5 * (q.x * 0.55 - q.y * 0.83);
    float band = texture2D(uCloud, vec2((q.x * 0.83 + q.y * 0.55) * 1.7, 0.37)).r;       // stroke lanes across the sweep
    float edge = uSweep.w * 1.5 - 0.25 + (band - 0.5) * 0.3 + (grainAt(pic) - 0.5) * 0.12;
    if (along > edge) discard;
  }
#endif
#ifdef SHELL
  if (vShell > 0.5) {
    #ifdef PER_VERTEX
    vec3 lc = vCol;                   // each part's own line colour
    #else
    vec3 lc = uShellColor;
    #endif
    gl_FragColor = vec4(mix(uPaper, lc, 0.8 + 0.2 * smoothstep(0.08, 0.5, tooth)), 1.0); return;
  }
#endif
#ifdef HULL
  float c = smoothstep(0.08, 0.5, tooth);
  gl_FragColor = vec4(mix(uPaper, uColor, 0.8 + 0.2 * c), 1.0);
#else
  float grain = mix(tooth, grainAt(pic), 0.7);
  vec3 n = normalize(vN);
  // three values, like a drawing: toward the light, in between, turned away. The borders between them on
  // round things are broken up by the grain, the way shading is laid in with the side of a crayon.
  float ndl = dot(n, uLight) + (grain - 0.5) * 0.2 * (1.0 - uFlat);
  float lit = smoothstep(0.56, 0.64, ndl), away = 1.0 - smoothstep(0.06, 0.14, ndl);
  #ifdef USE_COLOR
  vec3 pig = vCol;
  #else
  vec3 pig = uColor;
  #endif
  // the hand never presses evenly: broad soft blotches, only where there is pigment
  float coloured = step(uFill, 0.995);
  float blotch = (texture2D(uCloud, pic / 7.0).r - 0.5) * coloured;
  pig = mix(pig, uPaper, (1.0 - uLit) * lit);                  // a lighter hand toward the light
  pig *= 1.0 - uDeep * away;                                    // pressed harder where turned away
  pig *= 1.0 + blotch * 0.07;
  float f = uFill + blotch * 0.05 - (1.0 - uLit) * lit * 0.25;
  float cover = mix(1.0, smoothstep(1.0 - f - 0.1, 1.0 - f + 0.1, grain), coloured);
  vec3 base = mix(uPaper, pig, cover);
  base = mix(base, base * uShadeColor, away * uShade * (0.9 + 0.2 * (tooth - 0.5)));
  base = mix(base, base * mix(vec3(1.0), uShadeColor, 0.45), (1.0 - lit) * (1.0 - away) * uShade);
  base *= 1.0 - 0.025 * (tooth - 0.5);
  gl_FragColor = vec4(base, 1.0);
#endif
}`;

const cache = new Map();

// color: palette name or hex. shade: grey added to faces turned away (white card). fill: 1 = flat pigment,
// lower lets flecks of paper through. lit: how much lighter the hand is on faces toward the light.
// deep: how much darker the pigment goes on faces turned away.
// shell: { color, width } draws the outline too, from a geometry made with an outline shell (see Builder.geometry
// in people.js): one draw for a body and its line.
function cardMaterial({ color = 'card', shade = 0.5, fill = 1, flat = 1, lit = 1, deep = 0, side = THREE.FrontSide, key = null, vertexColors = false, shell = null } = {}) {
  const k = key || `${color}|${shade}|${fill}|${flat}|${lit}|${deep}|${side}|${vertexColors}`;
  let m = cache.get(k);
  if (m) return m;
  m = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    defines: shell ? { SHELL: 1 } : {},
    uniforms: {
      uShellColor: { value: new THREE.Vector3(...rgb(shell ? shell.color : 'graphite')) }, uShellW: { value: shell ? shell.width : 0.016 },
      ...U,
      uColor: { value: new THREE.Vector3(...rgb(color)) },
      uLight: { value: LIGHT },
      uShadeColor: { value: new THREE.Vector3(0.90, 0.885, 0.87) },
      uShade: { value: shade }, uFill: { value: fill }, uFlat: { value: flat }, uHull: { value: 0 },
      uLit: { value: lit }, uDeep: { value: deep },
    },
    side, vertexColors,
  });
  cache.set(k, m);
  return m;
}

// One material for a mesh that carries its colour and surface settings in its vertices (several styles in one draw).
let _multi = null, _moving = null;
// kind: undefined = the shared material for still things; 'sweep' (or true) = one of its own per room, with the
// colouring-in uniform; 'moving' = shared by everything that moves, and draws the outline shell too (round
// moving shapes get their outline from it: see World.paint).
function multiCardMaterial(kind) {
  const sweep = kind === true || kind === 'sweep', moving = kind === 'moving';
  if (!sweep && !moving && _multi) return _multi;
  if (moving && _moving) return _moving;
  const defines = { PER_VERTEX: 1 };
  if (sweep) defines.SWEEP = 1;
  if (moving) defines.SHELL = 1;
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, defines,
    uniforms: {
      ...U, uColor: { value: new THREE.Vector3(1, 1, 1) }, uLight: { value: LIGHT }, uShadeColor: { value: new THREE.Vector3(0.90, 0.885, 0.87) },
      uHull: { value: 0 }, uSweep: { value: new THREE.Vector4(0, 0, 1, 1) },
      uShellColor: { value: new THREE.Vector3(...rgb('graphite')) }, uShellW: { value: 0.024 },
    },
    vertexColors: true,
  });
  if (moving) _moving = m; else if (!sweep) _multi = m;
  return m;
}
// the surface settings of a style's `solid`, as the vertex attributes above
function surfOf(solid) {
  return { col: rgb(solid.color || 'card'), surf: [solid.fill ?? 1, solid.lit ?? 1, solid.deep ?? 0, solid.shade ?? 0.5], flat: solid.flat ?? 1 };
}

// Outline shell for soft, moving bodies (people, animals): the same mesh drawn inside-out and slightly grown.
function hullMaterial({ color = 'graphite', width = 0.022, smooth = false, perVertex = false } = {}) {
  const defines = { HULL: 1 };
  if (smooth) defines.HAS_SMOOTHN = 1;
  if (perVertex) defines.HULL_ATTR = 1;
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    defines,
    uniforms: {
      ...U,
      uColor: { value: new THREE.Vector3(...rgb(color)) },
      uLight: { value: LIGHT }, uShadeColor: { value: new THREE.Vector3(1, 1, 1) },
      uShade: { value: 0 }, uFill: { value: 1 }, uFlat: { value: 0 }, uHull: { value: width },
      uLit: { value: 1 }, uDeep: { value: 0 },
    },
    side: THREE.BackSide,
  });
}

return { cardMaterial, multiCardMaterial, surfOf, hullMaterial };
})();

export { cardMaterial, surfOf };
