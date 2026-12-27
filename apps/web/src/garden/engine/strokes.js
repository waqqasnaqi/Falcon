import * as THREE from 'three';
import { GLSL_COMMON, GLSL_TOOTH, U } from './shared.js';

const { FLAT_BIAS, TOOLS, makeStrokeMaterial, StrokeSet, inkPair } = (() => {
// Strokes: every pencil line and every crayon mark in the world is a real stroke with a start, an end,
// a pressure and a wobble. A StrokeSet holds many of them and draws them in one call.
//
// A stroke is a polyline. Each of its segments becomes one instanced quad that always faces the picture
// plane, so marks keep their width on the "paper" whatever surface they lie on.



const VERT = /* glsl */`
${GLSL_COMMON}
attribute vec2 corner;                 // x: 0 start / 1 end of the segment, y: -1 / +1 side
attribute vec3 iP0, iP1;
attribute vec4 iU;                     // u at start, u at end (metres along the stroke), draw-order at start, at end
attribute vec4 iShape;                 // stroke length, width, pressure, seed
attribute vec4 iColor;                 // rgb, taper amount
attribute vec4 iN;                     // xyz: the surface this mark lies on (zero: none, e.g. an outline; a short
                                       // vector: a curved surface); w: 0 pencil, 1 crayon
uniform vec2 uMinPx2, uMaxPx2, uWob2, uWobFreq2, uBias2, uBoilAmt2, uCap2;     // (pencil, crayon)
varying float vTool;
uniform vec3 uSway;                    // marks that drift (water): picture x, picture y, speed
uniform float uFlatBias;               // how far a mark floats above the flat surface it is drawn on (metres)
varying float vV, vU, vLen, vPress, vSeed, vOrder, vFade, vW;
varying vec3 vColor;
varying vec2 vPic;

void main(){
  vec3 w0 = (modelMatrix * vec4(iP0, 1.0)).xyz;
  vec3 w1 = (modelMatrix * vec4(iP1, 1.0)).xyz;
  vec2 a = pictureOf(w0), b = pictureOf(w1);
  vec2 d = b - a; float dl = length(d);
  vec2 dir = dl > 1e-6 ? d / dl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);

  float t = corner.x, side = corner.y;
  float tool = iN.w; vTool = tool;
  float uMinPx = mix(uMinPx2.x, uMinPx2.y, tool), uMaxPx = mix(uMaxPx2.x, uMaxPx2.y, tool), uWob = mix(uWob2.x, uWob2.y, tool);
  float uWobFreq = mix(uWobFreq2.x, uWobFreq2.y, tool), uBias = mix(uBias2.x, uBias2.y, tool), uBoilAmt = mix(uBoilAmt2.x, uBoilAmt2.y, tool), uCap = mix(uCap2.x, uCap2.y, tool);
  float len = iShape.x, width = iShape.y, press = iShape.z, seed = iShape.w;
  float u = mix(iU.x, iU.y, t);

  // A mark keeps a sensible weight on the page at every zoom: never thinner than uMinPx, never fatter than
  // uMaxPx (CSS pixels). Close in, the drawing gains detail instead of turning into fat lines.
  float minW = uMinPx * uDpr * uUpp, maxW = uMaxPx * uDpr * uUpp;
  float wBase = clamp(width, minW, maxW);

  // the hand is never quite steady: a slow wander and a quicker tremble that stay put, plus a small
  // part that is re-rolled on every boil frame (the line being "redrawn"). All in proportion to the mark.
  float ph = seed * 91.7;
  float fq = uWobFreq * 0.07 / wBase;
  float wob = ((vnoise(u * fq * 0.5 + ph) - 0.5) * 1.5 + (vnoise(u * fq * 1.8 + ph * 1.7) - 0.5) * 0.55) * uWob * wBase;
  float bph = seed * 37.1 + mod(uBoil, 6.0) * 7.31;
  wob += (vnoise(u * fq * 1.2 + bph) - 0.5) * uWob * wBase * uBoilAmt;

  // strokes start and stop gently
  float e = min(u, len - u);
  float tl = max(1e-4, min(len * 0.22, wBase * 3.0));
  float tap = mix(1.0, smoothstep(-0.02, 1.0, e / tl), iColor.a);

  float wEff = max(wBase * mix(0.4, 1.0, tap), minW);
  // a line that would be thinner than the thinnest we draw is drawn fainter instead, so that a room seen
  // from far away does not turn into a thicket of black
  vFade = mix(0.42, 1.0, pow(clamp(width / minW, 0.0, 1.0), 0.6));

  float cap = (t * 2.0 - 1.0) * wEff * 0.5 * uCap;
  vec3 wp = mix(w0, w1, t);
  float across = side * wEff * 0.5 + wob;
  float st = floor(uTime * 10.0) / 10.0;
  vec2 sway = vec2(sin(st * uSway.z + seed * 6.283), cos(st * uSway.z * 0.77 + seed * 4.1)) * uSway.xy;

  // The mark is shaped on the page (so it keeps its weight whatever it lies on). If it knows its surface it is
  // then laid into that surface along the line of sight, and needs to float only a hair above it: things
  // placed on that surface cover it properly. Anything else (an outline, a free line) stays facing the page
  // and is pushed toward the eye by about its own width.
  vec2 off = nrm * across + dir * cap + sway;
  wp += uViewR * off.x + uViewU * off.y;
  float ln = length(iN.xyz);
  vec3 n3 = ln > 0.25 ? normalize(mat3(modelMatrix) * iN.xyz) : vec3(0.0);
  float bias;
  if (ln > 0.25) {
    float nf = min(dot(n3, uViewF), -0.15);
    wp -= uViewF * ((off.x * dot(n3, uViewR) + off.y * dot(n3, uViewU)) / nf);
    bias = ln < 0.9 ? 0.022 : uFlatBias;
  } else {
    bias = uBias * (wEff * 0.5 + abs(wob)) + 0.004;
  }
  wp -= uViewF * bias;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  if (ln > 0.25 && dot(n3, uViewF) > 0.08) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);        // on the far side of something that turns

  vV = side; vU = u + cap; vLen = len; vW = wEff;
  vPress = press * mix(0.8, 1.0, tap);
  vSeed = seed; vOrder = mix(iU.z, iU.w, t);
  vColor = iColor.rgb;
  vPic = pictureOf(wp);
}`;

const FRAG = /* glsl */`
${GLSL_COMMON}
${GLSL_TOOTH}
uniform float uReveal;
uniform vec2 uGrain2, uRag2, uStreak2, uSoft2, uOpacity2, uEdge2, uCrisp2;     // (pencil, crayon)
varying float vTool;
varying float vV, vU, vLen, vPress, vSeed, vOrder, vFade, vW;
varying vec3 vColor;
varying vec2 vPic;

void main(){
  if (vOrder > uReveal) discard;
  float uGrain = mix(uGrain2.x, uGrain2.y, vTool), uRag = mix(uRag2.x, uRag2.y, vTool), uStreak = mix(uStreak2.x, uStreak2.y, vTool), uSoft = mix(uSoft2.x, uSoft2.y, vTool);
  float uOpacity = mix(uOpacity2.x, uOpacity2.y, vTool), uEdge = mix(uEdge2.x, uEdge2.y, vTool), uCrisp = mix(uCrisp2.x, uCrisp2.y, vTool);
  float av = abs(vV);
  float un = vU / max(vW, 1e-4);                                   // distance along, in stroke widths
  float rag = (vnoise(un * 0.8 + vSeed * 53.1) - 0.5) * uRag + (vnoise(un * 3.1 + vSeed * 11.9) - 0.5) * uRag * 0.5;
  float e0 = uEdge + rag;
  float body = 1.0 - smoothstep(e0, e0 + uSoft, av);

  float tooth = toothAt(vPic);
  float lane = vnoise(vV * 3.3 + vSeed * 17.3 + floor(un * 0.12) * 5.1);     // waxy ridges running along the stroke
  float field = mix(0.5, mix(tooth, lane, uStreak), uGrain);
  float breath = vnoise(vU * 2.3 + vSeed * 7.7);                              // the hand presses harder and softer
  float p = vPress * (0.8 + 0.4 * breath);
  float th = 1.0 - clamp(p, 0.0, 1.25) * body;
  float cover = smoothstep(th - uCrisp, th + uCrisp, field) * step(0.004, body);
  cover *= vFade * uOpacity;
  if (cover < 0.004) discard;
  vec3 pig = vColor * mix(1.05, 0.93, breath);
#ifdef CHALK
  gl_FragColor = vec4(pig, cover);
#else
  gl_FragColor = vec4(mix(vec3(1.0), pig, cover), 1.0);
#endif
}`;

// How far a mark floats above its surface. 0.6 mm needs a 24-bit depth buffer; main.js raises it where the
// device only gives 16 bits.
const FLAT_BIAS = { value: 0.0006 };

// How each kind of mark behaves. Width and pressure are per stroke; these are the properties of the tool.
const TOOLS = {
  pencil: { uMinPx: 1.15, uMaxPx: 3.2, uWob: 0.45, uWobFreq: 0.5, uBias: 1.7, uBoilAmt: 0.25, uCap: 0.6, uGrain: 0.32, uRag: 0.2, uStreak: 0.1, uSoft: 0.38, uEdge: 0.56, uOpacity: 1.0, uCrisp: 0.16 },
  crayon: { uMinPx: 0.9, uMaxPx: 9.0, uWob: 0.25, uWobFreq: 0.6, uBias: 1.7, uBoilAmt: 0.2, uCap: 1.0, uGrain: 1.0, uRag: 0.3, uStreak: 0.3, uSoft: 0.36, uEdge: 0.52, uOpacity: 1.0, uCrisp: 0.15 },
  chalk:  { uMinPx: 0.9, uMaxPx: 10.0, uWob: 0.3, uWobFreq: 0.5, uBias: 1.7, uBoilAmt: 0.2, uCap: 1.0, uGrain: 1.0, uRag: 0.4, uStreak: 0.2, uSoft: 0.5, uEdge: 0.3, uOpacity: 0.9, uCrisp: 0.2 },
};

// tool: 'ink' (pencil and crayon together, each stroke says which), or 'pencil' / 'crayon' / 'chalk' alone.
function makeStrokeMaterial(tool = 'ink', overrides = {}) {
  const { sway, ...rest } = overrides;
  const a = { ...TOOLS[tool === 'ink' ? 'pencil' : tool], ...rest }, b = { ...TOOLS[tool === 'ink' ? 'crayon' : tool], ...rest };
  const uniforms = { ...U, uReveal: { value: 2 }, uSway: { value: new THREE.Vector3(...(sway || [0, 0, 0])) }, uFlatBias: FLAT_BIAS };
  for (const k in a) uniforms[k + '2'] = { value: new THREE.Vector2(a[k], b[k]) };
  const chalk = tool === 'chalk';
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, uniforms,
    defines: chalk ? { CHALK: 1 } : {},
    depthTest: true, depthWrite: false, transparent: true, side: THREE.DoubleSide,
  });
  if (chalk) {
    m.blending = THREE.NormalBlending;
  } else {
    // "darken": wax and graphite only ever take light away from the paper, and two passes of the same
    // crayon are not darker than one. It also makes the draw order irrelevant.
    m.blending = THREE.CustomBlending;
    m.blendEquation = THREE.MinEquation;
    m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor;
  }
  return m;
}

const QUAD = new Float32Array([0, -1, 1, -1, 1, 1, 0, 1]);
const QUAD_INDEX = [0, 1, 2, 0, 2, 3];

class StrokeSet {
  // tool: 'ink' holds pencil and crayon strokes together (one draw); 'chalk' is separate (it adds light).
  constructor(tool = 'ink', { capacity = 2048, dynamic = false, material = null } = {}) {
    this.tool = tool;
    this.counts = [0, 0];               // segments of pencil, of crayon
    this.n = 0; this.cap = capacity;
    this.p0 = new Float32Array(capacity * 3); this.p1 = new Float32Array(capacity * 3);
    this.u = new Float32Array(capacity * 4); this.shape = new Float32Array(capacity * 4);
    this.color = new Uint8Array(capacity * 4);
    this.nrm = new Int8Array(capacity * 4);
    this.dynamic = dynamic;
    this.material = material;
    this.min = [Infinity, Infinity, Infinity]; this.max = [-Infinity, -Infinity, -Infinity];
    this._mesh = null;
    this.strokes = 0;
  }

  _grow(need) {
    if (this.n + need <= this.cap) return;
    let cap = this.cap; while (cap < this.n + need) cap *= 2;
    const g = (old, k, T) => { const a = new T(cap * k); a.set(old.subarray(0, this.n * k)); return a; };
    this.p0 = g(this.p0, 3, Float32Array); this.p1 = g(this.p1, 3, Float32Array);
    this.u = g(this.u, 4, Float32Array); this.shape = g(this.shape, 4, Float32Array);
    this.color = g(this.color, 4, Uint8Array);
    this.nrm = g(this.nrm, 4, Int8Array);
    this.cap = cap;
  }

  clear() { this.n = 0; this.strokes = 0; }

  // pts: flat [x,y,z, ...]; count: number of points. Options: width (m), color [r,g,b] 0..1, pressure 0..1.2,
  // seed, taper 0..1, order0/order1 (when in the drawing this stroke starts and ends, for the draw-on).
  add(pts, count, o) {
    if (count < 2) return;
    const segs = count - 1;
    this._grow(segs);
    let total = 0;
    for (let i = 0; i < segs; i++) {
      const j = i * 3;
      total += Math.hypot(pts[j + 3] - pts[j], pts[j + 4] - pts[j + 1], pts[j + 5] - pts[j + 2]);
    }
    if (total < 1e-5) return;
    const width = o.width, press = o.pressure ?? 1, seed = o.seed ?? Math.random() * 100;
    const o0 = o.order0 ?? 0, o1 = o.order1 ?? 0;
    const r = Math.round(o.color[0] * 255), g = Math.round(o.color[1] * 255), b = Math.round(o.color[2] * 255);
    const taper = Math.round((o.taper ?? 1) * 255);
    const nk = o.curved ? 95 : 127;        // a shorter vector says "curved": the mark is given more clearance
    const nx = o.normal ? Math.round(o.normal[0] * nk) : 0, ny = o.normal ? Math.round(o.normal[1] * nk) : 0, nz = o.normal ? Math.round(o.normal[2] * nk) : 0;
    const tool = (o.tool ?? (this.tool === 'pencil' ? 0 : 1)) ? 127 : 0;
    this.counts[tool ? 1 : 0] += segs;
    let acc = 0, n = this.n;
    const { min, max } = this;
    for (let i = 0; i < segs; i++) {
      const j = i * 3;
      const x0 = pts[j], y0 = pts[j + 1], z0 = pts[j + 2], x1 = pts[j + 3], y1 = pts[j + 4], z1 = pts[j + 5];
      const l = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
      const k3 = n * 3, k4 = n * 4;
      this.p0[k3] = x0; this.p0[k3 + 1] = y0; this.p0[k3 + 2] = z0;
      this.p1[k3] = x1; this.p1[k3 + 1] = y1; this.p1[k3 + 2] = z1;
      this.u[k4] = acc; this.u[k4 + 1] = acc + l;
      this.u[k4 + 2] = o0 + (o1 - o0) * (acc / total); this.u[k4 + 3] = o0 + (o1 - o0) * ((acc + l) / total);
      this.shape[k4] = total; this.shape[k4 + 1] = width; this.shape[k4 + 2] = press; this.shape[k4 + 3] = seed;
      this.color[k4] = r; this.color[k4 + 1] = g; this.color[k4 + 2] = b; this.color[k4 + 3] = taper;
      this.nrm[k4] = nx; this.nrm[k4 + 1] = ny; this.nrm[k4 + 2] = nz; this.nrm[k4 + 3] = tool;
      acc += l; n++;
      if (x0 < min[0]) min[0] = x0; if (y0 < min[1]) min[1] = y0; if (z0 < min[2]) min[2] = z0;
      if (x0 > max[0]) max[0] = x0; if (y0 > max[1]) max[1] = y0; if (z0 > max[2]) max[2] = z0;
      if (x1 < min[0]) min[0] = x1; if (y1 < min[1]) min[1] = y1; if (z1 < min[2]) min[2] = z1;
      if (x1 > max[0]) max[0] = x1; if (y1 > max[1]) max[1] = y1; if (z1 > max[2]) max[2] = z1;
    }
    this.n = n; this.strokes++;
  }

  mesh() {
    if (this._mesh) return this._mesh;
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('corner', new THREE.BufferAttribute(QUAD, 2));
    geo.setIndex(QUAD_INDEX);
    const usage = this.dynamic ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage;
    const mk = (arr, size, norm) => {
      const a = new THREE.InstancedBufferAttribute(arr, size, !!norm); a.setUsage(usage); return a;
    };
    const len = this.dynamic ? this.cap : this.n;
    this.attrs = {
      iP0: mk(this.dynamic ? this.p0 : this.p0.slice(0, len * 3), 3),
      iP1: mk(this.dynamic ? this.p1 : this.p1.slice(0, len * 3), 3),
      iU: mk(this.dynamic ? this.u : this.u.slice(0, len * 4), 4),
      iShape: mk(this.dynamic ? this.shape : this.shape.slice(0, len * 4), 4),
      iColor: mk(this.dynamic ? this.color : this.color.slice(0, len * 4), 4, true),
      iN: mk(this.dynamic ? this.nrm : this.nrm.slice(0, len * 4), 4, true),
    };
    for (const k in this.attrs) geo.setAttribute(k, this.attrs[k]);
    geo.instanceCount = this.n;
    this.count = this.n;
    this._bounds(geo);
    const mesh = new THREE.Mesh(geo, this.material || makeStrokeMaterial(this.tool));
    mesh.renderOrder = this.tool === 'chalk' ? 30 : 10;
    mesh.matrixAutoUpdate = true;
    this._mesh = mesh;
    if (!this.dynamic) { this.p0 = this.p1 = this.u = this.shape = this.color = this.nrm = null; }
    return mesh;
  }

  _bounds(geo) {
    const { min, max } = this;
    if (min[0] === Infinity) { geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); return; }
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const r = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + 1;
    geo.boundingSphere = new THREE.Sphere(c, r);
  }

  // for dynamic sets: after clear() and add(...) calls, push the new marks to the GPU
  flush() {
    const m = this.mesh(), geo = m.geometry;
    if (this.attrs.iP0.array !== this.p0) {          // the arrays grew: rebind
      const usage = THREE.DynamicDrawUsage;
      const mk = (arr, size, norm) => { const a = new THREE.InstancedBufferAttribute(arr, size, !!norm); a.setUsage(usage); return a; };
      this.attrs = { iP0: mk(this.p0, 3), iP1: mk(this.p1, 3), iU: mk(this.u, 4), iShape: mk(this.shape, 4), iColor: mk(this.color, 4, true), iN: mk(this.nrm, 4, true) };
      for (const k in this.attrs) geo.setAttribute(k, this.attrs[k]);
    } else {
      for (const k in this.attrs) { const a = this.attrs[k]; a.clearUpdateRanges?.(); a.addUpdateRange?.(0, this.n * a.itemSize); a.needsUpdate = true; }
    }
    geo.instanceCount = this.n;
    this._bounds(geo);
  }
}

// Two doors into one set: marks go in as crayon through `fill`, lines as pencil through `line`.
function inkPair(set) {
  return {
    fill: { add: (p, n, o) => set.add(p, n, { ...o, tool: 1 }), get n() { return set.counts[1]; } },
    line: { add: (p, n, o) => set.add(p, n, { ...o, tool: 0 }), get n() { return set.counts[0]; } },
  };
}

return { FLAT_BIAS, TOOLS, makeStrokeMaterial, StrokeSet, inkPair };
})();

export { TOOLS, StrokeSet, makeStrokeMaterial, inkPair, FLAT_BIAS };
