const { hashStr, RNG, noise1, noise2 } = (() => {
// Seeded randomness. Everything drawn in this world is generated from seeds so that it is the same on every visit.

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

class RNG {
  constructor(seed = 1) {
    this.a = (typeof seed === 'string' ? hashStr(seed) : seed) >>> 0;
  }
  f() {
    this.a = (this.a + 0x6D2B79F5) | 0;
    let t = Math.imul(this.a ^ (this.a >>> 15), 1 | this.a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a, b) { return a + (b - a) * this.f(); }
  int(n) { return Math.floor(this.f() * n); }
  chance(p) { return this.f() < p; }
  pick(arr) { return arr[Math.floor(this.f() * arr.length)]; }
  sign() { return this.f() < 0.5 ? -1 : 1; }
  // roughly normal, mean 0, sd 1
  gauss() { return (this.f() + this.f() + this.f() + this.f() - 2) * 1.2247; }
  jitter(v, amount) { return v * (1 + (this.f() * 2 - 1) * amount); }
  fork(tag) { return new RNG((this.a ^ hashStr(String(tag))) >>> 0); }
}

// smooth 1-D value noise, period-free, in [0,1]
function h1(i) {
  let x = Math.imul(i | 0, 374761393) ^ 668265263;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function noise1(x) {
  const i = Math.floor(x), f = x - i;
  const s = f * f * (3 - 2 * f);
  return h1(i) * (1 - s) + h1(i + 1) * s;
}
function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
  const a = h1(xi + yi * 57), b = h1(xi + 1 + yi * 57), c = h1(xi + (yi + 1) * 57), d = h1(xi + 1 + (yi + 1) * 57);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

return { hashStr, RNG, noise1, noise2 };
})();

export { noise1, hashStr, RNG };
