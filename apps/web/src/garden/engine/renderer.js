import * as THREE from 'three';
import { FLAT_BIAS } from './strokes.js';

/** Throws if the browser cannot draw in 3D. */
export function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  const gl = renderer.getContext();
  if (gl.getParameter(gl.DEPTH_BITS) < 24) FLAT_BIAS.value = 0.012;
  return renderer;
}
export const createScene = () => new THREE.Scene();
