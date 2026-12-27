import * as THREE from 'three';

class Builder {
  // q: quality. 1 is the full figure; lower makes a lighter one for when people are a few pixels tall.
  constructor(q = 1) { this.p = []; this.c = []; this.si = []; this.sw = []; this.h = []; this.xf = null; this.outline = 1; this.q = q; }
  // one vertex record: [x, y, z, bone0, bone1, weight1]
  tri(a, b, c, col) {
    for (const v0 of [a, b, c]) {
      const v = this.xf ? this.xf(v0) : v0;
      this.p.push(v[0], v[1], v[2]); this.c.push(col[0], col[1], col[2]);
      this.si.push(v[3], v[4] || 0, 0, 0); this.sw.push(1 - (v[5] || 0), v[5] || 0, 0, 0);
      this.h.push(this.outline);
    }
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  // a tube standing along y. sections bottom to top: { y, cx, cz, rx, rz, b0, b1, w1 }.
  // col: a colour, or a function (y, angle) -> colour for the face whose centre is there.
  tube(sections, n, col, { capTop = true, capBottom = true, rot = 0 } = {}) {
    n = Math.max(4, Math.round(n * this.q));
    const rings = sections.map(s => {
      const r = [];
      for (let i = 0; i < n; i++) {
        const a = rot + 2 * Math.PI * i / n;
        r.push([(s.cx || 0) + Math.cos(a) * s.rx, s.y, (s.cz || 0) + Math.sin(a) * s.rz, s.b0, s.b1 || 0, s.w1 || 0]);
      }
      return r;
    });
    const colorAt = (y, a) => typeof col === 'function' ? col(y, a) : col;
    for (let k = 0; k + 1 < rings.length; k++) {
      const A = rings[k], B = rings[k + 1];
      const ym = (sections[k].y + sections[k + 1].y) / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const am = rot + 2 * Math.PI * (i + 0.5) / n;
        this.quad(A[i], B[i], B[j], A[j], colorAt(ym, am));
      }
    }
    if (capTop) {
      const s = sections[sections.length - 1], R = rings[rings.length - 1];
      const c = [s.cx || 0, s.y, s.cz || 0, s.b0, s.b1 || 0, s.w1 || 0];
      for (let i = 0; i < n; i++) this.tri(c, R[(i + 1) % n], R[i], colorAt(s.y, rot + 2 * Math.PI * (i + 0.5) / n));
    }
    if (capBottom) {
      const s = sections[0], R = rings[0];
      const c = [s.cx || 0, s.y, s.cz || 0, s.b0, s.b1 || 0, s.w1 || 0];
      for (let i = 0; i < n; i++) this.tri(c, R[i], R[(i + 1) % n], colorAt(s.y, rot + 2 * Math.PI * (i + 0.5) / n));
    }
  }
  // an egg: centre, radii, bone. limit(angle) -> how far down from the top the shell goes (radians, default all
  // the way), for hair and hats. floor: nothing goes below this y (flat soles).
  ball(cx, cy, cz, rx, ry, rz, bone, col, { nLon = 12, nLat = 8, limit = null, floor = -Infinity, bulge = null } = {}) {
    nLon = Math.max(5, Math.round(nLon * this.q)); nLat = Math.max(3, Math.round(nLat * this.q));
    const P = (i, j) => {
      const ph = 2 * Math.PI * i / nLon;
      const top = limit ? limit(ph) : Math.PI;
      const th = top * j / nLat;
      const k = bulge ? bulge(th, ph) : 1;
      return [cx + Math.sin(th) * Math.cos(ph) * rx * k, Math.max(floor, cy + Math.cos(th) * ry * k), cz + Math.sin(th) * Math.sin(ph) * rz * k, bone, 0, 0];
    };
    for (let j = 0; j < nLat; j++) for (let i = 0; i < nLon; i++) {
      const U0 = P(i, j), U1 = P(i + 1, j), L0 = P(i, j + 1), L1 = P(i + 1, j + 1);
      const c = typeof col === 'function' ? col((U0[1] + L0[1]) / 2, 2 * Math.PI * (i + 0.5) / nLon) : col;
      if (j === 0) this.tri(L0, U0, L1, c);
      else this.quad(L0, U0, U1, L1, c);
    }
  }
  // The finished mesh, packed small because there are hundreds of people: corners that share a place, a colour
  // and their bones share one vertex, and everything but the positions is stored in bytes.
  // shell: the body again, inside out, flagged as the outline shell; the material grows it a little and draws
  // it in line colour, so a body and its outline are one draw. geometry.userData.body is the number of indices
  // of the body alone (setDrawRange(0, body) leaves the outline off).
  geometry({ shell = true } = {}) {
    const P = this.p, C = this.c, SI = this.si, SW = this.sw, H = this.h;
    const nc = P.length / 3;                       // corners (three per triangle)
    // smooth normals: every corner that shares a position shares a normal, whatever its colour
    const pkey = new Array(nc), acc = new Map();
    for (let i = 0; i < nc; i++) pkey[i] = Math.round(P[i * 3] * 4000) + ',' + Math.round(P[i * 3 + 1] * 4000) + ',' + Math.round(P[i * 3 + 2] * 4000);
    for (let t = 0; t < nc; t += 3) {
      const ax = P[t * 3], ay = P[t * 3 + 1], az = P[t * 3 + 2];
      const ux = P[t * 3 + 3] - ax, uy = P[t * 3 + 4] - ay, uz = P[t * 3 + 5] - az;
      const vx = P[t * 3 + 6] - ax, vy = P[t * 3 + 7] - ay, vz = P[t * 3 + 8] - az;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (let k = 0; k < 3; k++) {
        let a = acc.get(pkey[t + k]); if (!a) acc.set(pkey[t + k], a = [0, 0, 0]);
        a[0] += nx; a[1] += ny; a[2] += nz;
      }
    }
    // weld
    const seen = new Map(), index = new Uint16Array(nc * (shell ? 2 : 1)), from = [];
    for (let i = 0; i < nc; i++) {
      const key = pkey[i] + '|' + Math.round(C[i * 3] * 255) + ',' + Math.round(C[i * 3 + 1] * 255) + ',' + Math.round(C[i * 3 + 2] * 255)
        + '|' + SI[i * 4] + ',' + SI[i * 4 + 1] + ',' + Math.round(SW[i * 4 + 1] * 100) + '|' + H[i];
      let v = seen.get(key);
      if (v === undefined) { v = from.length; seen.set(key, v); from.push(i); }
      index[i] = v;
    }
    const nv = from.length, copies = shell ? 2 : 1, total = nv * copies;
    const pos = new Float32Array(total * 3), nor = new Int8Array(total * 3), col = new Uint8Array(total * 3);
    const si = new Uint8Array(total * 4), sw = new Uint8Array(total * 4), hull = new Uint8Array(total), flag = new Uint8Array(total);
    for (let v = 0; v < nv; v++) {
      const i = from[v], n = acc.get(pkey[i]), l = Math.hypot(n[0], n[1], n[2]) || 1;
      const w1 = Math.round(SW[i * 4 + 1] * 255);                       // two weights that add up to exactly 255
      for (let d = 0; d < copies; d++) {
        const o = v + d * nv;
        pos[o * 3] = P[i * 3]; pos[o * 3 + 1] = P[i * 3 + 1]; pos[o * 3 + 2] = P[i * 3 + 2];
        nor[o * 3] = Math.round(n[0] / l * 127); nor[o * 3 + 1] = Math.round(n[1] / l * 127); nor[o * 3 + 2] = Math.round(n[2] / l * 127);
        col[o * 3] = Math.round(C[i * 3] * 255); col[o * 3 + 1] = Math.round(C[i * 3 + 1] * 255); col[o * 3 + 2] = Math.round(C[i * 3 + 2] * 255);
        si[o * 4] = SI[i * 4]; si[o * 4 + 1] = SI[i * 4 + 1];
        sw[o * 4] = 255 - w1; sw[o * 4 + 1] = w1;
        hull[o] = H[i] ? 255 : 0; flag[o] = d ? 255 : 0;
      }
    }
    // the shell: the same triangles the other way round, on the second copy of the vertices
    if (shell) for (let t = 0; t < nc; t += 3) { index[nc + t] = index[t + 2] + nv; index[nc + t + 1] = index[t + 1] + nv; index[nc + t + 2] = index[t] + nv; }
    const g = new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
    g.setAttribute('aHull', new THREE.BufferAttribute(hull, 1, true));
    g.setAttribute('aShell', new THREE.BufferAttribute(flag, 1, true));
    g.userData.body = nc;
    return g;
  }
}

export { Builder };
