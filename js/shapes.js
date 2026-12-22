// Building blocks for low-poly models: coloured primitives that merge into one
// geometry with vertex colours.

import * as THREE from '../vendor/three.module.min.js';

const tmp = new THREE.Color();

/** Give a geometry one flat colour, or a colour per vertex from fn(x, y, z). */
export function paint(geo, color) {
  const pos = geo.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    tmp.set(typeof color === 'function' ? color(pos.getX(i), pos.getY(i), pos.getZ(i)) : color);
    arr.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/** Merge painted geometries into one, with hard edges. */
export function merge(parts, { smooth = false } = {}) {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = flat.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  let o = 0;
  for (const g of flat) {
    pos.set(g.attributes.position.array, o);
    col.set(g.attributes.color.array, o);
    if (smooth) nor.set(g.attributes.normal.array, o);
    o += g.attributes.position.array.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (smooth) out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  else out.computeVertexNormals();
  for (const g of [...parts, ...flat]) g.dispose();
  return out;
}

const place = (g, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 } = {}) => {
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
};

export const box = (w, h, d, color, at) => place(paint(new THREE.BoxGeometry(w, h, d), color), at);
export const cyl = (r0, r1, h, sides, color, at) => place(paint(new THREE.CylinderGeometry(r0, r1, h, sides), color), at);
export const cone = (r, h, sides, color, at) => place(paint(new THREE.ConeGeometry(r, h, sides), color), at);

/** A lumpy ball: an icosahedron with its corners pushed about. */
export function blob(r, color, at = {}, { detail = 0, rough = 0.25, seed = 1, sy = 1 } = {}) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    // Shared corners hash the same, so faces stay joined.
    const n = Math.sin(Math.round(x * 50) * 12.99 + Math.round(y * 50) * 78.2 + Math.round(z * 50) * 37.7 + seed * 9.1) * 43758.5;
    const f = 1 + (n - Math.floor(n) - 0.5) * 2 * rough;
    p.setXYZ(i, x * f, y * f * sy, z * f);
  }
  return place(paint(g, color), at);
}

/** Text on a coloured board, drawn on a canvas. */
export function textTexture(text, { w = 1024, h = 128, bg = '#fff', fg = '#111', checks = false, size = 0.74 } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  if (checks) {
    const s = h / 4;
    for (let x = 0; x < w / s; x++)
      for (let y = 0; y < 4; y++) {
        if (x > 7 && x < w / s - 8) continue;
        g.fillStyle = (x + y) % 2 ? '#111' : '#fff';
        g.fillRect(x * s, y * s, s, s);
      }
  }
  g.fillStyle = fg;
  g.font = `800 ${h * size}px "Saira Condensed", "Arial Narrow", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h * 0.54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Smooth normals across gentle bends, hard edges across sharp ones. */
export function crease(geo, degrees = 38) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position.array;
  const n = p.length / 3;
  const face = new Float32Array(p.length);
  const near = new Map();
  for (let i = 0; i < n; i += 3) {
    const o = i * 3;
    const [ax, ay, az] = [p[o + 3] - p[o], p[o + 4] - p[o + 1], p[o + 5] - p[o + 2]];
    const [bx, by, bz] = [p[o + 6] - p[o], p[o + 7] - p[o + 1], p[o + 8] - p[o + 2]];
    const f = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    for (let k = 0; k < 3; k++) {
      face.set(f, o + k * 3);
      const q = o + k * 3;
      const key = `${Math.round(p[q] * 500)},${Math.round(p[q + 1] * 500)},${Math.round(p[q + 2] * 500)}`;
      if (!near.has(key)) near.set(key, []);
      near.get(key).push(i + k);
    }
  }
  const limit = Math.cos((degrees * Math.PI) / 180);
  const out = new Float32Array(p.length);
  for (const group of near.values()) {
    for (const i of group) {
      const [x, y, z] = [face[i * 3], face[i * 3 + 1], face[i * 3 + 2]];
      const l = Math.hypot(x, y, z) || 1;
      let [sx, sy, sz] = [0, 0, 0];
      for (const j of group) {
        const [u, v, w] = [face[j * 3], face[j * 3 + 1], face[j * 3 + 2]];
        if ((x * u + y * v + z * w) / (l * (Math.hypot(u, v, w) || 1)) < limit) continue;
        sx += u;
        sy += v;
        sz += w;
      }
      const m = Math.hypot(sx, sy, sz) || 1;
      out.set([sx / m, sy / m, sz / m], i * 3);
    }
  }
  g.setAttribute('normal', new THREE.BufferAttribute(out, 3));
  return g;
}
