import * as THREE from 'three';
import { VIEW_R, VIEW_U, VIEW_F, U } from './shared.js';
import { state } from './kit.js';

// =====================================================================================================
// The camera, from seven-by-seven's view.js: a fixed-angle orthographic view that slides over the sheet and
// zooms into it. Drag to pan, pinch / wheel / double-tap to zoom, arrow keys and + / - too. Added: hover
// (for the card), and keys are left alone while someone is typing.
// =====================================================================================================
const DIST = 600;

class View {
  constructor(canvas) {
    this.canvas = canvas;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, DIST - 300, DIST + 300);
    this.target = new THREE.Vector3(0, 0, 0);
    this.ppm = 12;
    this.minPpm = 2; this.maxPpm = 150;
    this.bounds = { minX: -60, maxX: 60, minZ: -60, maxZ: 60 };
    this.w = 1; this.h = 1; this.dpr = 1;
    this.vel = new THREE.Vector3();
    this.zoomGoal = null;
    this.fly = null;
    this.pointers = new Map();
    this.dragging = false;
    this.lastTap = 0;
    this.onUserMove = null;
    this.onTap = null;
    this.onHover = null;
    this.onLeave = null;
    this.touched = false;
    this._bind();
  }

  resize(w, h, dpr) { this.w = w; this.h = h; this.dpr = dpr; this._fit(); this.apply(); }

  setFit(points, { padBottom = 0, padTop = 0 } = {}) {
    let minR = Infinity, maxR = -Infinity, minU = Infinity, maxU = -Infinity;
    for (const p of points) {
      const r = p[0] * VIEW_R.x + p[1] * VIEW_R.y + p[2] * VIEW_R.z, u = p[0] * VIEW_U.x + p[1] * VIEW_U.y + p[2] * VIEW_U.z;
      minR = Math.min(minR, r); maxR = Math.max(maxR, r); minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    }
    if (!points.length) { minR = -12; maxR = 12; minU = -12; maxU = 12; }
    this.pic = { minR, maxR, minU, maxU, padBottom, padTop };
    this._fit();
  }
  _fit() {
    if (!this.pic) return;
    const { minR, maxR, minU, maxU, padBottom, padTop } = this.pic;
    const usable = Math.max(120, this.h - padBottom - padTop);
    this.fitPpm = Math.min(150, Math.min(this.w / ((maxR - minR) * 1.08), usable / ((maxU - minU) * 1.1)));
    this.minPpm = Math.min(this.fitPpm * 0.7, 3);
    const rc = (minR + maxR) / 2, uc = (minU + maxU) / 2 - ((padBottom - padTop) / 2) / this.fitPpm;
    const det = VIEW_R.x * VIEW_U.z - VIEW_R.z * VIEW_U.x;
    this.fitCenter = { x: (rc * VIEW_U.z - VIEW_R.z * uc) / det, z: (VIEW_R.x * uc - rc * VIEW_U.x) / det };
  }

  setBounds(b, pad = 30) { this.bounds = { minX: b.minX - pad, maxX: b.maxX + pad, minZ: b.minZ - pad, maxZ: b.maxZ + pad }; }

  ground(sx, sy, out = new THREE.Vector3()) {
    const upp = 1 / this.ppm;
    const px = (sx - this.w / 2) * upp, py = (this.h / 2 - sy) * upp;
    out.copy(this.camera.position).addScaledVector(VIEW_R, px).addScaledVector(VIEW_U, py);
    const t = -out.y / VIEW_F.y;
    return out.addScaledVector(VIEW_F, t);
  }

  screen(p, out = { x: 0, y: 0 }) {
    const dx = p.x - this.camera.position.x, dy = p.y - this.camera.position.y, dz = p.z - this.camera.position.z;
    out.x = this.w / 2 + (dx * VIEW_R.x + dy * VIEW_R.y + dz * VIEW_R.z) * this.ppm;
    out.y = this.h / 2 - (dx * VIEW_U.x + dy * VIEW_U.y + dz * VIEW_U.z) * this.ppm;
    return out;
  }

  apply() {
    const cam = this.camera, upp = 1 / this.ppm;
    cam.left = -this.w * upp / 2; cam.right = this.w * upp / 2;
    cam.top = this.h * upp / 2; cam.bottom = -this.h * upp / 2;
    cam.position.copy(this.target).addScaledVector(VIEW_F, -DIST);
    cam.up.copy(VIEW_U);
    cam.lookAt(this.target);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);
    U.uUpp.value = upp / this.dpr;
    U.uDpr.value = this.dpr;
  }

  clamp() {
    const b = this.bounds;
    this.target.x = Math.min(b.maxX, Math.max(b.minX, this.target.x));
    this.target.z = Math.min(b.maxZ, Math.max(b.minZ, this.target.z));
    this.ppm = Math.min(this.maxPpm, Math.max(this.minPpm, this.ppm));
  }

  zoomAbout(sx, sy, ppm) {
    const before = this.ground(sx, sy);
    this.ppm = Math.min(this.maxPpm, Math.max(this.minPpm, ppm));
    this.apply();
    const after = this.ground(sx, sy);
    this.target.add(before).sub(after);
    this.clamp(); this.apply();
  }

  flyTo(x, z, ppm, seconds = 1.6, ease = 'inout') {
    if (state.calm) seconds = Math.min(seconds, 0.01);
    this.fly = { x0: this.target.x, z0: this.target.z, p0: this.ppm, x1: x, z1: z, p1: Math.min(this.maxPpm, Math.max(this.minPpm, ppm)), t: 0, d: Math.max(0.01, seconds), ease };
    this.vel.set(0, 0, 0); this.zoomGoal = null;
  }

  update(dt) {
    if (this.fly) {
      const f = this.fly; f.t += dt;
      let k = Math.min(1, f.t / f.d);
      k = f.ease === 'out' ? 1 - Math.pow(1 - k, 3) : (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
      this.target.x = f.x0 + (f.x1 - f.x0) * k; this.target.z = f.z0 + (f.z1 - f.z0) * k;
      this.ppm = Math.exp(Math.log(f.p0) + (Math.log(f.p1) - Math.log(f.p0)) * k);
      if (f.t >= f.d) this.fly = null;
      this.apply();
      return true;
    }
    let moved = false;
    if (this.zoomGoal) {
      const g = this.zoomGoal;
      const k = 1 - Math.exp(-dt * 14);
      const next = Math.exp(Math.log(this.ppm) + (Math.log(g.ppm) - Math.log(this.ppm)) * k);
      this.zoomAbout(g.sx, g.sy, next);
      if (Math.abs(Math.log(g.ppm / this.ppm)) < 0.002) this.zoomGoal = null;
      moved = true;
    }
    if (!this.dragging && this.vel.lengthSq() > 1e-5) {
      this.target.addScaledVector(this.vel, dt);
      this.vel.multiplyScalar(Math.exp(-dt * 4.2));
      this.clamp(); this.apply();
      moved = true;
    }
    return moved;
  }

  zoomBy(k) { this.zoomGoal = { ppm: Math.min(this.maxPpm, Math.max(this.minPpm, (this.zoomGoal ? this.zoomGoal.ppm : this.ppm) * k)), sx: this.w / 2, sy: this.h / 2 }; this._user(); }

  _user() { this.fly = null; this.touched = true; if (this.onUserMove) this.onUserMove(); }

  _bind() {
    const c = this.canvas;
    c.style.touchAction = 'none';
    const pos = e => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    let grab = null, lastT = 0, pinch = null, downAt = null;

    c.addEventListener('pointerdown', e => {
      try { c.setPointerCapture(e.pointerId); } catch { /* a pointer the browser no longer tracks */ }
      const p = pos(e); this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1) {
        this.dragging = true; this.vel.set(0, 0, 0); this.zoomGoal = null;
        grab = this.ground(p.x, p.y); lastT = performance.now(); downAt = { x: p.x, y: p.y, t: lastT, moved: false };
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), ppm: this.ppm, mid: this.ground((a.x + b.x) / 2, (a.y + b.y) / 2) };
        downAt = null;
        this._user();
      }
    });
    c.addEventListener('pointermove', e => {
      const p = pos(e);
      if (!this.pointers.has(e.pointerId)) {
        if (e.pointerType === 'mouse' && this.onHover) this.onHover(p.x, p.y);
        return;
      }
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 1 && grab) {
        if (downAt && !downAt.moved && Math.hypot(p.x - downAt.x, p.y - downAt.y) > 6) { downAt.moved = true; this._user(); }
        if (downAt && !downAt.moved) return;
        const now = this.ground(p.x, p.y);
        this.target.add(grab).sub(now);
        this.clamp(); this.apply();
        const t = performance.now(), dt = Math.max(8, t - lastT) / 1000;
        const cur = this.target.clone();
        if (this._lastTarget) this.vel.lerp(cur.clone().sub(this._lastTarget).divideScalar(dt), 0.5);
        this._lastTarget = cur; lastT = t;
      } else if (this.pointers.size === 2 && pinch) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.ppm = Math.min(this.maxPpm, Math.max(this.minPpm, pinch.ppm * d / Math.max(1, pinch.d)));
        this.apply();
        const now = this.ground(mx, my);
        this.target.add(pinch.mid).sub(now);
        this.clamp(); this.apply();
      }
    });
    const up = e => {
      if (!this.pointers.has(e.pointerId)) return;
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (this.pointers.size === 0) {
        this.dragging = false; grab = null; pinch = null; this._lastTarget = null;
        const t = performance.now();
        if (t - lastT > 80) this.vel.set(0, 0, 0);
        const vmax = 2.2 * Math.max(this.w, this.h) / this.ppm;
        if (this.vel.length() > vmax) this.vel.setLength(vmax);
        if (downAt && !downAt.moved && t - downAt.t < 450) {
          this.vel.set(0, 0, 0);
          if (t - this.lastTap < 320 && e.pointerType !== 'mouse') {
            this.zoomGoal = { ppm: Math.min(this.maxPpm, this.ppm * 2), sx: p.x, sy: p.y };
            this.lastTap = 0; this._user();
          } else {
            this.lastTap = t;
            if (this.onTap) this.onTap(p.x, p.y, e.pointerType);
          }
        }
        downAt = null;
      } else if (this.pointers.size === 1) {
        const q = [...this.pointers.values()][0];
        grab = this.ground(q.x, q.y); pinch = null; this._lastTarget = null; this.vel.set(0, 0, 0);
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && this.onLeave) this.onLeave(); });
    c.addEventListener('dblclick', e => { const p = pos(e); this.zoomGoal = { ppm: Math.min(this.maxPpm, this.ppm * 2), sx: p.x, sy: p.y }; this._user(); });
    c.addEventListener('wheel', e => {
      e.preventDefault();
      this._user();
      const p = pos(e);
      const unit = e.deltaMode === 1 ? 33 : 1;
      const dy = e.deltaY * unit;
      const base = this.zoomGoal ? this.zoomGoal.ppm : this.ppm;
      const k = Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0022));
      this.zoomGoal = { ppm: Math.min(this.maxPpm, Math.max(this.minPpm, base * k)), sx: p.x, sy: p.y };
    }, { passive: false });
    c.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const step = 60 / this.ppm;
      const flat = v => new THREE.Vector3(v.x, 0, v.z).normalize();
      let used = true;
      if (e.key === '+' || e.key === '=') this.zoomBy(1.5);
      else if (e.key === '-' || e.key === '_') this.zoomBy(1 / 1.5);
      else if (e.key === 'ArrowLeft') this.vel.addScaledVector(flat(VIEW_R), -step * 5);
      else if (e.key === 'ArrowRight') this.vel.addScaledVector(flat(VIEW_R), step * 5);
      else if (e.key === 'ArrowUp') this.vel.addScaledVector(flat(VIEW_F), step * 5);
      else if (e.key === 'ArrowDown') this.vel.addScaledVector(flat(VIEW_F), -step * 5);
      else used = false;
      if (used) { this.touched = true; this.fly = null; if (this.onUserMove) this.onUserMove(); e.preventDefault(); }
    });
  }
}

export { DIST, View };
