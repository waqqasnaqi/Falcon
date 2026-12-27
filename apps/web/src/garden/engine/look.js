import * as THREE from 'three';
import { PAL, rgb } from './palette.js';
import { U, GLSL_COMMON, LIGHT } from './shared.js';
import { TOOLS, StrokeSet } from './strokes.js';

// =====================================================================================================
// The look: gouache on white paper.
//
// The engine draws in pencil and wax crayon. The garden keeps its shapes and its stroke machinery but paints them
// another way, like the pages of a picture book: every surface is laid in with opaque, matte paint in broad brush
// strokes (up and down on walls, along the ground on tops, on a slant over round things), each stroke a little
// lighter or darker, warmer or cooler than the last, with the lines of its bristles in it. The side turned away
// from the sun, and anything in a shadow the sun casts, gets a cool violet layer over its colour; the side toward
// it a touch of warm white. Edges are drawn with a thin brush in warm umber instead of a graphite pencil, and the
// crayon's marks become dabs of paint, light over dark as well as dark over light.
//
// It all happens in the surfaces' own shaders (one pass), so the garden, the flower portraits in a plot's grid
// and the little pictures in the panels are painted alike. Only the garden itself has cast shadows: before it is
// drawn, the sun looks at it once (see Sun).
// =====================================================================================================

// ------------------------------------------------------------------------------------------ the paints
// opaque, matte, a little chalky: clear colours, no muddy browns, an umber for the dark things
Object.assign(PAL, {
  paper: '#ffffff', card: '#fbf8f2',
  graphite: '#4a3528', soft: '#93806f',
  clay: '#ee7e4f', rust: '#cf5536', brick: '#c45f45', red: '#e2483a', blush: '#f4aab8', fig: '#cf4a7f',
  heather: '#a790df', mist: '#cfe4f3', sky: '#5aaee8', bay: '#2f6fbe', ink: '#2c4174', aqua: '#86d2ea',
  jade: '#2aa585', sage: '#a3c49d', olive: '#86b04e', moss: '#3f7f45', grass: '#9fcf62', leaf: '#6cb350',
  mustard: '#f3b62a', butter: '#f8dc78', kraft: '#d9a46e', wood: '#c88e57', oat: '#eedcbf',
  sandy: '#f2deac', asphalt: '#dcdad6', board: '#e2d8c8', stone: '#ddd6cb',
});
U.uPaper.value.set(...rgb('paper'));

// The brush: a painted line holds its colour (no grain, no boil), with soft edges and a gentle swell; the
// crayon's marks are dabs from a broader, bristly brush; chalk is a creamy dab of light paint.
Object.assign(TOOLS.pencil, { uMinPx: 0.85, uMaxPx: 2.2, uWob: 0.32, uWobFreq: 0.45, uBoilAmt: 0, uCap: 0.8, uGrain: 0.05, uRag: 0.12, uStreak: 0.1, uSoft: 0.36, uEdge: 0.55, uOpacity: 0.92, uCrisp: 0.1 });
Object.assign(TOOLS.crayon, { uMinPx: 1.4, uMaxPx: 10.0, uWob: 0.2, uWobFreq: 0.45, uBoilAmt: 0, uCap: 1.0, uGrain: 0.22, uRag: 0.22, uStreak: 0.7, uSoft: 0.4, uEdge: 0.5, uOpacity: 0.95, uCrisp: 0.14 });
Object.assign(TOOLS.chalk, { uMinPx: 1.2, uMaxPx: 8.0, uWob: 0.2, uBoilAmt: 0, uGrain: 0.2, uRag: 0.18, uStreak: 0.6, uSoft: 0.45, uEdge: 0.45, uOpacity: 0.95, uCrisp: 0.14 });

// Strokes go on as paint: they cover what is under them (a dab of light green shows on dark green), where the
// crayon could only darken the paper.
function gouacheStroke(m) {
  if (m.userData.gouache) return m;
  m.userData.gouache = true;
  if (!m.defines.CHALK) {
    m.fragmentShader = m.fragmentShader.replace('gl_FragColor = vec4(mix(vec3(1.0), pig, cover), 1.0);', 'gl_FragColor = vec4(pig, cover);');
    m.blending = THREE.NormalBlending;
    m.transparent = true;
  }
  m.needsUpdate = true;
  return m;
}

// Strokes live on a layer of their own, so the sun (which only wants the solid shapes) never sees them; every
// camera that paints the garden looks at both layers.
const STROKE_LAYER = 1;
{
  const make = StrokeSet.prototype.mesh;
  StrokeSet.prototype.mesh = function () { const m = make.call(this); m.layers.set(STROKE_LAYER); return m; };
}
const seesStrokes = cam => { cam.layers.enable(0); cam.layers.enable(STROKE_LAYER); return cam; };

// ------------------------------------------------------------------------------------------ the sun's shadows
const SUN = {
  uShadowMap: { value: null }, uShadowMat: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShadowTexel: { value: 1 / 2048 },
};

// ------------------------------------------------------------------------------------------ the paint
const GOUACHE_VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
uniform vec3 uViewR, uViewU, uViewF;
uniform float uUpp, uDpr;
#ifdef SHELL
attribute float aShell;               // 1 on the outline shell: the same body again, inside out, grown a little
attribute float aHull;
uniform float uShellW;
varying float vShell;
#endif
varying vec3 vN;
varying vec3 vWp;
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
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vec4 wp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
    objectNormal = mat3(instanceMatrix) * objectNormal;
  #endif
  wp = modelMatrix * wp;
  vec3 wn = normalize(mat3(modelMatrix) * objectNormal);
  #ifdef SHELL
    vShell = aShell;
    if (aShell > 0.5) {
      vec2 s2 = vec2(dot(wn, uViewR), dot(wn, uViewU));
      float sl = length(s2);
      s2 = sl > 1e-4 ? s2 / sl : vec2(0.0);
      float sw = clamp(uShellW, 0.75 * uDpr * uUpp, 1.8 * uDpr * uUpp) * aHull;
      wp.xyz += (uViewR * s2.x + uViewU * s2.y) * sw + uViewF * 0.02;
    }
  #endif
  vN = wn;
  vWp = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GOUACHE_FRAG = /* glsl */`
${GLSL_COMMON}
uniform vec3 uColor, uLight, uShellColor;
uniform sampler2D uCloud, uShadowMap;
uniform mat4 uShadowMat;
uniform float uShadowOn, uShadowTexel;
// how far this point is in the shade of something between it and the sun (0..1, a little soft)
float sunShadow(vec3 wp, vec3 n){
  if (uShadowOn < 0.5) return 0.0;
  vec4 s = uShadowMat * vec4(wp + n * 0.06, 1.0);
  vec3 p = s.xyz / s.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 0.0;
  float sh = 0.0;
  for (int i = 0; i < 5; i++) {
    vec2 o = i == 0 ? vec2(0.0) : vec2(i == 1 || i == 3 ? 1.0 : -1.0, i >= 3 ? 1.0 : -1.0) * 1.2 * uShadowTexel;
    sh += step(texture2D(uShadowMap, p.xy + o).r, p.z - 0.0003);
  }
  return sh * 0.2;
}
#ifdef PER_VERTEX
varying vec4 vSurf; varying float vFlatV;
#define uLit vSurf.y
#define uDeep vSurf.z
#define uShade vSurf.w
#define uFlat vFlatV
#else
uniform float uShade, uFlat, uLit, uDeep;
#endif
#ifdef SWEEP
uniform vec4 uSweep;                  // picture centre (x, y), picture radius, how far the paint has come (0..1)
#endif
#ifdef SHELL
varying float vShell;
#endif
varying vec3 vN;
varying vec3 vWp;
#ifdef USE_COLOR
varying vec3 vCol;
#endif

// one layer of brush strokes, w world units wide, running along d on the page, each two to five brush-widths
// long: how much lighter or darker each bit of paint is (x), and how much warmer or cooler (y)
vec2 brush(vec2 pic, vec2 d, float w, float seed){
  vec2 nn = vec2(-d.y, d.x);
  float u = dot(pic, nn) / w, v = dot(pic, d) / w;
  u += (vnoise(v * 0.9 + seed * 13.1) - 0.5) * 0.35;                 // the hand wavers across
  float lane = floor(u), f = u - lane;
  float len = 2.2 + 2.8 * hash11(lane * 5.3 + seed);
  float vv = v / len + hash11(lane * 7.1 + seed) + (f - 0.5) * (f - 0.5) * 0.6;   // rounded ends
  float stroke = floor(vv), g = vv - stroke;
  float id = lane * 31.7 + stroke * 7.3 + seed, prev = id - 7.3;
  // where one stroke starts it still overlaps the end of the last one
  float k = smoothstep(0.0, 0.2, g);
  float val = mix(hash11(prev), hash11(id), k) - 0.5;
  float warm = mix(hash11(prev + 17.1), hash11(id + 17.1), k) - 0.5;
  val = val * 0.08 + (0.5 - g) * 0.03;                            // more paint where the brush comes down
  val += (vnoise(f * 6.0 + id) - 0.5) * 0.025;                    // faint lines of the bristles
  return vec2(val, max(0.0, warm) * 0.09);                         // some strokes a little warmer, none colder
}

void main(){
  vec2 pic = pictureOf(vWp);
#ifdef SWEEP
  // the paint comes in from the far corner, ahead of a ragged front
  if (uSweep.w < 1.0) {
    vec2 q = (pic - uSweep.xy) / uSweep.z;
    float along = 0.5 + 0.5 * (q.x * 0.55 - q.y * 0.83);
    float rag = texture2D(uCloud, pic / 3.0 + vec2(0.23, 0.61)).r;
    if (along > uSweep.w * 1.5 - 0.25 + (rag - 0.5) * 0.3) discard;
  }
#endif
#ifdef SHELL
  if (vShell > 0.5) {
  #ifdef PER_VERTEX
    gl_FragColor = vec4(vCol, 1.0);
  #else
    gl_FragColor = vec4(uShellColor, 1.0);
  #endif
    return;
  }
#endif
  vec3 n = normalize(vN);
  float ndl = dot(n, uLight);
  // toward the sun, in between, turned away; round things grade softly from one to the next
  float soft = 1.0 - uFlat;
  float lit = smoothstep(mix(0.56, 0.3, soft), mix(0.64, 0.85, soft), ndl);
  float away = 1.0 - smoothstep(mix(0.06, -0.2, soft), mix(0.14, 0.32, soft), ndl);
#ifdef USE_COLOR
  vec3 pig = vCol;
#else
  vec3 pig = uColor;
#endif
  float tint = clamp(length(uPaper - pig) * 5.0, 0.0, 1.0);          // 0: white card, 1: a colour
  vec3 c = pig;
  c = mix(c, vec3(1.0, 0.97, 0.9), clamp((1.0 - uLit) * 1.6, 0.0, 0.28) * lit);    // a touch of warm white toward the sun
  float inShade = sunShadow(vWp, n) * (1.0 - away);          // ('cast' is a reserved word in GLSL)
  float g = max(away * mix(max(uShade, 0.6), 0.5 + uDeep * 1.3, tint), inShade * mix(0.65, 0.52 + uDeep * 1.3, tint));
  c *= mix(vec3(1.0), vec3(0.7, 0.71, 0.88), clamp(g, 0.0, 1.0));             // a cool violet layer in the shade
  // laid on in strokes: tops along the ground, walls up and down, round things on a slant
  vec2 d = uFlat < 0.5 ? vec2(0.6, 0.8) : (n.y > 0.5 ? vec2(0.878, -0.478) : vec2(0.0, 1.0));
  float seed = uFlat < 0.5 ? 4.0 : (n.y > 0.5 ? 1.0 : (abs(n.x) >= abs(n.z) ? 2.0 : 3.0));
  float L = log2(uUpp * uDpr * 14.0), l0 = floor(L), fl = L - l0, w0 = exp2(l0);
  vec2 b = mix(brush(pic, d, w0, seed), brush(pic, d, w0 * 2.0, seed + 7.0), fl);
  // more paint makes a colour deeper and a touch richer, less makes it lighter: it never goes grey. The ground
  // is laid in more evenly than the things on it.
  float amt = mix(0.45, 1.0, tint) * (uFlat > 0.5 && n.y > 0.5 ? 0.6 : 1.0);
  c = pow(max(c, vec3(0.001)), vec3(1.0 - b.x * 1.4 * amt));
  c *= mix(vec3(1.0), vec3(1.04, 1.0, 0.93), min(1.0, b.y * 10.0) * amt);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

function gouacheUniforms(extra) {
  return {
    ...U,
    uColor: { value: new THREE.Vector3(1, 1, 1) }, uLight: { value: LIGHT },
    uShade: { value: 0.5 }, uFlat: { value: 1 }, uLit: { value: 1 }, uDeep: { value: 0 },
    uSweep: { value: new THREE.Vector4(0, 0, 1, 1) },
    uShellColor: { value: new THREE.Vector3(...rgb('graphite')) }, uShellW: { value: 0.016 },
    ...SUN,
    ...extra,
  };
}
const gouacheCache = new Map();
// one colour (or vertex colours), with the same settings as the engine's card material
function gouacheMaterial({ color = 'card', shade = 0.5, flat = 1, lit = 1, deep = 0, side = THREE.FrontSide, key = null, vertexColors = false, shell = null } = {}) {
  const k = key || `${color}|${shade}|${flat}|${lit}|${deep}|${side}|${vertexColors}|${shell ? 1 : 0}`;
  let m = gouacheCache.get(k);
  if (m) return m;
  m = new THREE.ShaderMaterial({
    vertexShader: GOUACHE_VERT, fragmentShader: GOUACHE_FRAG,
    defines: shell ? { SHELL: 1 } : {},
    uniforms: gouacheUniforms({
      uColor: { value: new THREE.Vector3(...rgb(color)) },
      uShade: { value: shade }, uFlat: { value: flat }, uLit: { value: lit }, uDeep: { value: deep },
      uShellColor: { value: new THREE.Vector3(...rgb(shell ? shell.color : 'graphite')) }, uShellW: { value: shell ? shell.width : 0.016 },
    }),
    side, vertexColors,
  });
  gouacheCache.set(k, m);
  return m;
}
// colour and settings in the vertices (several styles in one draw). own: a material of its own (to paint itself
// in, or to bend in the wind); otherwise one shared by every still sheet.
let _gouacheShared = null;
function multiGouache(own = false) {
  if (!own && _gouacheShared) return _gouacheShared;
  const m = new THREE.ShaderMaterial({
    vertexShader: GOUACHE_VERT, fragmentShader: GOUACHE_FRAG, defines: own ? { PER_VERTEX: 1, SWEEP: 1 } : { PER_VERTEX: 1 },
    uniforms: gouacheUniforms(), vertexColors: true,
  });
  if (!own) _gouacheShared = m;
  return m;
}

// ------------------------------------------------------------------------------------------ the sun
// Before the garden is painted, the sun looks at the part of it on screen along LIGHT and remembers how far it
// can see; the paint then knows what is in shadow. Its grid is fixed to the ground so shadow edges do not crawl
// as the view slides. Only the garden itself does this: portraits and panel pictures have no cast shadows.
class Sun {
  constructor(renderer) {
    this.renderer = renderer;
    const SM = 2048;
    this.rt = new THREE.WebGLRenderTarget(SM, SM, { depthBuffer: true, stencilBuffer: false, generateMipmaps: false });
    this.rt.depthTexture = new THREE.DepthTexture(SM, SM);
    this.rt.depthTexture.type = THREE.UnsignedIntType;
    SUN.uShadowMap.value = this.rt.depthTexture;
    SUN.uShadowTexel.value = 1 / SM;
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 400);
    this.cam.up.set(0, 1, 0);
    this.depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
    this.bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this._v = new THREE.Vector3(); this._g = new THREE.Vector3();
  }
  _aim(view) {
    const cam = this.cam, t = view.target;
    cam.position.copy(t).addScaledVector(LIGHT, 220);
    cam.lookAt(t);
    cam.updateMatrixWorld(true);
    const inv = cam.matrixWorldInverse, v = this._v;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [sx, sy] of [[0, 0], [view.w, 0], [0, view.h], [view.w, view.h]]) {
      view.ground(sx, sy, this._g);
      for (const h of [-1, 30]) {
        v.set(this._g.x, h, this._g.z).applyMatrix4(inv);
        x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
      }
    }
    const pad = 4, span = Math.max(x1 - x0, y1 - y0) + pad * 2;
    const texel = span / this.rt.width;
    const cx = Math.round((x0 + x1) / 2 / texel) * texel, cy = Math.round((y0 + y1) / 2 / texel) * texel;
    cam.left = cx - span / 2; cam.right = cx + span / 2; cam.bottom = cy - span / 2; cam.top = cy + span / 2;
    cam.near = Math.max(0.1, -z1 - 60); cam.far = -z0 + 10;
    cam.updateProjectionMatrix();
    SUN.uShadowMat.value.multiplyMatrices(this.bias, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
  }
  // the garden, painted, with the sun's shadows in it
  render(scene, camera, view) {
    const r = this.renderer;
    this._aim(view);
    r.setRenderTarget(this.rt);
    r.clear(true, true, false);
    scene.overrideMaterial = this.depthOnly;
    SUN.uShadowOn.value = 0;
    r.render(scene, this.cam);
    scene.overrideMaterial = null;
    r.setRenderTarget(null);
    SUN.uShadowOn.value = 1;
    r.render(scene, camera);
    SUN.uShadowOn.value = 0;
  }
}

export { gouacheStroke, gouacheMaterial, multiGouache, seesStrokes, Sun };
