import * as THREE from 'three';
import { seesStrokes } from './look.js';
import { DIST } from './view.js';
import { lookKey } from './plot.js';
import { Sheet, toPic } from './sheet.js';
import { cyl } from './kit.js';
import { drawFlower } from './flowers.js';
import { VIEW_R, VIEW_U, VIEW_F, U } from './shared.js';

// =====================================================================================================
// Portraits of single flowers, for the grid of a plot's flowers: each one drawn alone on a little patch of
// soil, printed the same way and seen from the same angle as in the garden, into an offscreen picture.
// A few are drawn each frame, so opening a plot never stalls the garden.
// =====================================================================================================
const ART_W = 168, ART_H = 184, ART_K = 2;          // CSS pixels, and the resolution they're drawn at

class FlowerArt {
  constructor(renderer) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(ART_W * ART_K, ART_H * ART_K, { depthBuffer: true, samples: 4 });
    this.scene = new THREE.Scene();
    this.cam = seesStrokes(new THREE.OrthographicCamera(-1, 1, 1, -1, DIST - 300, DIST + 300));
    this.cache = new Map();             // key -> canvas
    this.waiting = new Map();           // key -> { spec, stage, seed, targets: [element] }
    this.pixels = new Uint8Array(ART_W * ART_K * ART_H * ART_K * 4);
  }

  // puts a portrait of the flower into `holder` (now, or as soon as it's drawn)
  into(holder, spec, stage, seed) {
    const key = lookKey(spec) + '|' + stage;
    const done = this.cache.get(key);
    if (done) { holder.replaceChildren(copyCanvas(done)); return; }
    let w = this.waiting.get(key);
    if (!w) { w = { spec, stage, seed, targets: [] }; this.waiting.set(key, w); }
    w.targets.push(holder);
  }

  // draws a few of the waiting portraits; called once a frame
  pump(n = 3) {
    for (const [key, w] of this.waiting) {
      if (n-- <= 0) break;
      this.waiting.delete(key);
      const cv = this.draw(w.spec, w.stage, w.seed);
      this.cache.set(key, cv);
      for (const t of w.targets) if (t.isConnected) t.replaceChildren(copyCanvas(cv));
    }
  }

  draw(spec, stage, seed) {
    const S = new Sheet('art:' + seed, { capacity: 4096 });
    S.addStatic(cyl(0.36, 0.07, { y: -0.07 }, 20, 0.33), 'bedsoil', { order: [0, 0.1] });
    drawFlower(S, spec, [0, 0, 0], stage, seed);
    // frame everything that was drawn (and a little sky above small plants): solid shapes and every mark
    const pts = [[0, 0.7, 0], ...S.corners()];
    for (const set of [S.ink, S.chalk]) {
      if (!set.n) continue;
      const a = set.min, b = set.max;
      for (const x of [a[0], b[0]]) for (const y of [a[1], b[1]]) for (const z of [a[2], b[2]]) pts.push([x, y, z]);
    }
    S.finish();
    S.setReveal(1);
    this.scene.add(S.group);
    let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity;
    for (const [x, y, z] of pts) { const [pr, pu] = toPic(x, y, z); r0 = Math.min(r0, pr); r1 = Math.max(r1, pr); u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); }
    r0 -= 0.05; r1 += 0.05; u0 -= 0.04; u1 += 0.05;
    const W = ART_W * ART_K, H = ART_H * ART_K;
    const ppm = Math.min(W / ((r1 - r0) * 1.18), H / ((u1 - u0) * 1.14));
    const cr = (r0 + r1) / 2, cu = (u0 + u1) / 2;
    const target = new THREE.Vector3().addScaledVector(VIEW_R, cr).addScaledVector(VIEW_U, cu);
    const cam = this.cam;
    cam.left = -W / ppm / 2; cam.right = W / ppm / 2; cam.top = H / ppm / 2; cam.bottom = -H / ppm / 2;
    cam.position.copy(target).addScaledVector(VIEW_F, -DIST);
    cam.up.copy(VIEW_U); cam.lookAt(target);
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
    // stroke widths follow the picture's own scale while it's drawn
    const upp = U.uUpp.value, dpr = U.uDpr.value;
    U.uUpp.value = 1 / ppm; U.uDpr.value = ART_K;
    const rd = this.renderer;
    rd.setRenderTarget(this.rt);
    rd.clear();
    rd.render(this.scene, cam);
    rd.readRenderTargetPixels(this.rt, 0, 0, W, H, this.pixels);
    rd.setRenderTarget(null);
    U.uUpp.value = upp; U.uDpr.value = dpr;
    this.scene.remove(S.group);
    S.dispose();
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const img = c.createImageData(W, H);
    // the render target is upside down
    for (let y = 0; y < H; y++) img.data.set(this.pixels.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    c.putImageData(img, 0, 0);
    return cv;
  }
}
function copyCanvas(src) {
  const cv = document.createElement('canvas');
  cv.width = src.width; cv.height = src.height;
  cv.getContext('2d').drawImage(src, 0, 0);
  cv.setAttribute('aria-hidden', 'true');
  return cv;
}

export { FlowerArt };
