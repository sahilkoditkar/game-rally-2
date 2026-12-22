// The Rook: a short, wide-hipped rally hatchback. The body is lofted from
// cross-sections, the livery is painted on a canvas, and the paint reflects
// the sky of whichever stage it is on. Paint and parts come from economy.js.

import * as THREE from '../vendor/three.module.min.js';
import { lerp, clamp, clamp01, smoothstep } from './util.js';
import { box, cyl, paint, merge, crease } from './shapes.js';

const WHEEL_R = 0.33;
const AXLE = 1.28;
const HALF_TRACK = 0.735;
const ARCH = 0.405;
const DARK = '#16181b';
const RUBBER = '#1b1c1e';
const NUMBER = '64';

// ------------------------------------------------------------------- body

/** Piecewise-linear lookup with eased steps: [[position, value], ...]. */
const curve = (keys) => (v) => {
  if (v <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (v > keys[i][0]) continue;
    const [a, b] = [keys[i - 1], keys[i]];
    return lerp(a[1], b[1], (v - a[0]) / (b[0] - a[0]));
  }
  return keys[keys.length - 1][1];
};
const topLine = curve([[-1.96, 0.8], [-1.92, 0.87], [-1.84, 0.915], [-1.5, 0.935], [0.7, 0.925], [0.95, 0.905], [1.5, 0.815], [1.78, 0.745], [1.88, 0.7], [1.94, 0.63]]);
const floorLine = curve([[-1.96, 0.42], [-1.8, 0.3], [-1.45, 0.21], [1.5, 0.19], [1.85, 0.2], [1.94, 0.27]]);
const planLine = curve([[-1.96, 0.66], [-1.92, 0.735], [-1.8, 0.785], [-1.4, 0.81], [-0.7, 0.795], [0.6, 0.795], [1.2, 0.8], [1.6, 0.775], [1.8, 0.735], [1.9, 0.68], [1.94, 0.61]]);

/** One half of the body's outline at z, from under the middle up to the crown. */
function section(z) {
  const w = planLine(z);
  const top = topLine(z);
  const low = floorLine(z);
  const pts = [[0, low], [w * 0.5, low], [w - 0.11, low], [w - 0.03, low + 0.035]];
  const y0 = low + 0.1;
  const y1 = top - 0.12;
  const rows = 13;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    // A waistline: the sides swell to a soft crease two thirds of the way up.
    const swell = 0.022 * Math.sin(Math.PI * Math.min(1, t * 1.25)) - 0.035 * smoothstep(0.72, 1, t);
    pts.push([w + swell, lerp(y0, y1, t)]);
  }
  pts.push([w - 0.052, top - 0.062], [w - 0.085, top - 0.026], [w - 0.13, top - 0.006], [w * 0.62, top + 0.012], [w * 0.3, top + 0.022], [0, top + 0.026]);
  return pts;
}

function hull() {
  const zs = [];
  for (let z = 1.94; z > 1.76; z -= 0.03) zs.push(z);
  for (let z = 1.76; z > -1.8; z -= 0.06) zs.push(z);
  for (let z = -1.8; z >= -1.961; z -= 0.032) zs.push(z);
  const rings = zs.map((z) =>
    section(z).map(([x, y]) => {
      const axle = z > 0 ? AXLE : -AXLE;
      const dz = z - axle;
      const dy = y - WHEEL_R;
      const d = Math.hypot(dz, dy);
      // Blistered arches: the skin swells outwards as it nears a wheel.
      const out = x > 0.5 ? 0.088 * smoothstep(ARCH + 0.27, ARCH + 0.05, d) * smoothstep(0.2, 0.42, y) : 0;
      const cut = x > 0.45 && d < ARCH;
      const k = cut ? ARCH / Math.max(0.001, d) : 1;
      return { x: x + out, y: cut ? Math.max(0.12, WHEEL_R + dy * k) : y, z: cut ? axle + dz * k : z, cut };
    }),
  );
  const pos = [];
  const tri = (a, b, c) => {
    if (a.cut && b.cut && c.cut) return; // inside the wheel opening
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, -a.x, a.y, a.z, -c.x, c.y, c.z, -b.x, b.y, b.z);
  };
  for (let i = 0; i < rings.length - 1; i++) {
    const [f, r] = [rings[i], rings[i + 1]]; // front, rear
    for (let j = 0; j < f.length - 1; j++) {
      tri(f[j], r[j], f[j + 1]);
      tri(f[j + 1], r[j], r[j + 1]);
    }
  }
  // Close the nose and the tail with a slight bow.
  for (const [ring, z, flip] of [[rings[0], 1.955, false], [rings[rings.length - 1], -1.97, true]]) {
    for (let j = 0; j < ring.length - 1; j++) {
      const low = { x: 0, y: ring[j].y, z };
      const high = { x: 0, y: ring[j + 1].y, z };
      if (flip) {
        tri(ring[j], low, ring[j + 1]);
        tri(ring[j + 1], low, high);
      } else {
        tri(ring[j], ring[j + 1], low);
        tri(ring[j + 1], high, low);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** The cabin: rounded rings stacked from the waist up to the roof. */
function cabin() {
  const levels = [
    // height, front, rear, half width, corner roundness
    [0.88, 0.97, -1.79, 0.735, 0.16], [0.95, 0.87, -1.765, 0.728, 0.16], [1.05, 0.7, -1.71, 0.708, 0.17], [1.15, 0.535, -1.655, 0.685, 0.18], [1.25, 0.375, -1.6, 0.66, 0.19],
    [1.34, 0.235, -1.55, 0.634, 0.2], [1.385, 0.15, -1.51, 0.607, 0.22], [1.412, 0.04, -1.44, 0.565, 0.24], [1.428, -0.12, -1.3, 0.48, 0.26], [1.436, -0.35, -1.05, 0.3, 0.2],
  ];
  const per = 6;
  const rings = levels.map(([y, f, r, w, c]) => {
    const pts = [];
    const corner = (cx, cz, a0) => {
      for (let i = 0; i <= per; i++) {
        const a = a0 + (i / per) * (Math.PI / 2);
        pts.push([cx + Math.sin(a) * c, y, cz + Math.cos(a) * c]);
      }
    };
    // Right round: front +x corner, back along that side, and home again. The
    // screens bow outwards a little.
    corner(w - c, f - c, 0);
    corner(w - c, r + c, Math.PI / 2);
    corner(-w + c, r + c, Math.PI);
    corner(-w + c, f - c, Math.PI * 1.5);
    return pts;
  });
  const pos = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const [a, b] = [rings[i], rings[i + 1]];
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length;
      pos.push(...a[j], ...a[k], ...b[j], ...a[k], ...b[k], ...b[j]);
    }
  }
  const last = rings[rings.length - 1];
  for (let j = 0; j < last.length; j++) pos.push(...last[j], ...last[(j + 1) % last.length], 0, 1.438, -0.7);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

// ---------------------------------------------------------------- livery

// Where each view of the car lives on the livery sheet, as fractions of it:
// x, y, width, height, and the span of the car it covers in metres.
const SPAN = 4.2;
const SHEET = {
  left: { x: 0, y: 0, w: 1, h: 0.27 }, right: { x: 0, y: 0.27, w: 1, h: 0.27 },
  top: { x: 0, y: 0.54, w: 0.6, h: 0.46 }, front: { x: 0.6, y: 0.54, w: 0.4, h: 0.23 }, rear: { x: 0.6, y: 0.77, w: 0.4, h: 0.23 },
};
const TALL = 1.6;
const WIDE = 1.9;

/** Lay the livery on from the side, the top, the front or the back. */
function project(geo, isCabin) {
  const p = geo.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i += 3) {
    const v = [0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]);
    const e = [0, 1, 2].map((a) => v[1][a] - v[0][a]);
    const f = [0, 1, 2].map((a) => v[2][a] - v[0][a]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(...n) || 1;
    const [nx, ny, nz] = n.map((a) => a / l);
    let view;
    if (Math.abs(nx) > (isCabin ? 0.62 : 0.5)) view = nx > 0 ? 'left' : 'right';
    else if (isCabin && ny < 0.93 && Math.abs(nz) > 0.3) view = nz > 0 ? 'front' : 'rear';
    else if (Math.abs(ny) >= Math.abs(nz)) view = 'top';
    else view = nz > 0 ? 'front' : 'rear';
    const s = SHEET[view];
    v.forEach(([x, y, z], k) => {
      let a;
      let b = 1 - y / TALL;
      if (view === 'left') a = 0.5 - z / SPAN;
      else if (view === 'right') a = 0.5 + z / SPAN;
      else if (view === 'front') a = 0.5 + x / WIDE;
      else if (view === 'rear') a = 0.5 - x / WIDE;
      else {
        a = 0.5 + z / SPAN;
        b = 0.5 - x / WIDE;
      }
      uv[(i + k) * 2] = s.x + clamp(a, 0.004, 0.996) * s.w;
      uv[(i + k) * 2 + 1] = 1 - (s.y + clamp(b, 0.004, 0.996) * s.h);
    });
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function rookPath(g, x, y, s) {
  const pts = [[-7, 10], [-7, 7], [-5, 5], [-4, -2], [-6.5, -4.5], [-6.5, -10], [-3.6, -10], [-3.6, -7.4], [-1.5, -7.4], [-1.5, -10], [1.5, -10], [1.5, -7.4], [3.6, -7.4], [3.6, -10], [6.5, -10], [6.5, -4.5], [4, -2], [5, 5], [7, 7], [7, 10]];
  g.beginPath();
  pts.forEach(([a, b], i) => (i ? g.lineTo(x + a * s, y + b * s) : g.moveTo(x + a * s, y + b * s)));
  g.closePath();
  g.fill();
}

/** Paint the whole car on one canvas, working in metres. */
function drawLivery(look, size) {
  const { body, trim, accent } = look.paint;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = body;
  g.fillRect(0, 0, size, size);
  const font = (h) => `800 ${h}px "Saira Condensed", "Arial Narrow", sans-serif`;
  const poly = (pts, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    pts.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
    g.closePath();
    g.fill();
  };
  const glass = '#0a0e13';
  const seam = 'rgba(10,10,12,.62)';
  /** Work inside one view; metres across `wide`, y up from the ground. */
  const inside = (name, wide, tall, fn) => {
    const s = SHEET[name];
    g.save();
    g.beginPath();
    g.rect(s.x * size, s.y * size, s.w * size, s.h * size);
    g.clip();
    g.translate(s.x * size, s.y * size);
    g.scale((s.w * size) / wide, (s.h * size) / tall);
    fn();
    g.restore();
  };
  const text = (str, x, y, h, fill, squash = 1) => {
    g.save();
    g.translate(x, y);
    g.scale(squash / 100, 1 / 100);
    g.font = font(h * 100);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = fill;
    g.fillText(str, 0, 0);
    g.restore();
  };
  const plate = (x, y, w, h) => {
    g.fillStyle = '#f7f5ee';
    g.beginPath();
    g.roundRect(x - w / 2, y - h / 2, w, h, 0.05);
    g.fill();
    g.lineWidth = 0.012;
    g.strokeStyle = DARK;
    g.stroke();
  };

  for (const name of ['left', 'right']) {
    inside(name, SPAN, TALL, () => {
      // d: which way along the canvas the nose points, so text always reads.
      const d = name === 'right' ? 1 : -1;
      const P = (pts) => pts.map(([z, y]) => [SPAN / 2 + z * d, TALL - y]);
      // Slashes that climb from the sill over the rear haunch.
      poly(P([[-2.1, 1], [-0.98, 1], [0.02, 0.16], [-2.1, 0.16]]), accent);
      poly(P([[-2.1, 0.72], [-1.62, 0.72], [-1.08, 0.16], [-2.1, 0.16]]), trim);
      poly(P([[-0.86, 1], [-0.76, 1], [0.24, 0.16], [0.14, 0.16]]), accent);
      poly(P([[-0.66, 1], [-0.62, 1], [0.38, 0.16], [0.34, 0.16]]), accent);
      poly(P([[2.1, 0.33], [0.72, 0.33], [0.5, 0.1], [2.1, 0.1]]), trim);
      text('ROOK', SPAN / 2 - 1.5 * d, TALL - 0.845, 0.13, body);
      // Side glass, split by the door pillar.
      poly(P([[0.7, 0.965], [0.63, 1.04], [0.2, 1.315], [0.08, 1.345], [-0.47, 1.35], [-0.47, 0.965]]), glass);
      poly(P([[-0.545, 0.965], [-0.545, 1.35], [-1.05, 1.335], [-1.2, 1.3], [-1.41, 1.0], [-1.38, 0.965]]), glass);
      g.lineWidth = 0.02;
      g.strokeStyle = '#26282c';
      g.beginPath();
      P([[0.74, 0.945], [-1.42, 0.945]]).forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
      g.stroke();
      // Door, fuel cap, wing seam and handle.
      g.lineWidth = 0.011;
      g.strokeStyle = seam;
      for (const line of [[[0.66, 0.94], [0.7, 0.7], [0.68, 0.36], [0.62, 0.27], [-0.44, 0.27], [-0.5, 0.36], [-0.51, 0.94]], [[1.72, 0.76], [1.68, 0.5]], [[-1.74, 0.92], [-1.76, 0.5]]]) {
        g.beginPath();
        P(line).forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
        g.stroke();
      }
      g.beginPath();
      g.arc(...P([[-1.12, 0.86]])[0], 0.045, 0, 7);
      g.stroke();
      g.fillStyle = DARK;
      const [hx, hy] = P([[-0.38, 0.83]])[0];
      g.fillRect(hx - 0.075, hy - 0.016, 0.15, 0.032);
      for (let i = 0; i < 3; i++) poly(P([[0.84 + i * 0.045, 0.74], [0.815 + i * 0.045, 0.74], [0.79 + i * 0.045, 0.6], [0.815 + i * 0.045, 0.6]]), DARK);
      // Door plate: the number, with a rook beside it.
      const [px, py] = P([[0.14, 0.62]])[0];
      plate(px, py, 0.72, 0.42);
      text(NUMBER, px + 0.1, py + 0.02, 0.44, '#121316', 1);
      g.fillStyle = '#121316';
      rookPath(g, px - 0.225, py, 0.0135);
      // Road dirt thrown up along the bottom.
      const dirt = g.createLinearGradient(0, TALL - 0.6, 0, TALL - 0.16);
      dirt.addColorStop(0, 'rgba(122,98,68,0)');
      dirt.addColorStop(1, 'rgba(122,98,68,.5)');
      g.fillStyle = dirt;
      g.fillRect(0, TALL - 0.6, SPAN, 0.6);
    });
  }

  inside('top', SPAN, WIDE, () => {
    const X = (z) => SPAN / 2 + z;
    const m = WIDE / 2;
    // Bonnet and roof stripes, one broad and one fine, off centre.
    g.fillStyle = accent;
    g.fillRect(X(-2.1), m - 0.36, SPAN, 0.2);
    g.fillRect(X(-2.1), m - 0.11, SPAN, 0.045);
    g.lineWidth = 0.011;
    g.strokeStyle = seam;
    g.strokeRect(X(0.98), m - 0.6, 0.78, 1.2);
    plate(X(-0.62), m + 0.2, 0.5, 0.52);
    g.save();
    g.translate(X(-0.62), m + 0.2);
    g.rotate(Math.PI / 2);
    text(NUMBER, 0, 0.02, 0.44, '#121316');
    g.restore();
    // Bonnet pins.
    g.fillStyle = '#c9ccd0';
    for (const s of [-0.46, 0.46]) {
      g.beginPath();
      g.arc(X(1.64), m + s, 0.022, 0, 7);
      g.fill();
    }
  });
  inside('front', WIDE, TALL, () => {
    const m = WIDE / 2;
    poly([[m - 0.605, TALL - 0.93], [m + 0.605, TALL - 0.93], [m + 0.535, TALL - 1.35], [m - 0.535, TALL - 1.35]], glass);
    poly([[m - 0.56, TALL - 1.245], [m + 0.56, TALL - 1.245], [m + 0.535, TALL - 1.35], [m - 0.535, TALL - 1.35]], accent);
    text('ROOK RALLY', m, TALL - 1.292, 0.1, trim, 1.35);
    g.fillStyle = trim;
    g.fillRect(0, TALL - 0.42, WIDE, 0.42);
  });
  inside('rear', WIDE, TALL, () => {
    const m = WIDE / 2;
    poly([[m - 0.57, TALL - 1.0], [m + 0.57, TALL - 1.0], [m + 0.5, TALL - 1.33], [m - 0.5, TALL - 1.33]], glass);
    g.fillStyle = trim;
    g.fillRect(0, TALL - 0.5, WIDE, 0.5);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// --------------------------------------------------------------- fittings

const ring = (r, tube, color, at, arc = Math.PI * 2) => {
  const g = paint(new THREE.TorusGeometry(r, tube, 6, 22, arc), color);
  if (at.arch) g.rotateZ(at.arch).rotateY(Math.PI / 2);
  return g.translate(at.x, at.y, at.z);
};
const QUAD = [0.3, 0.52]; // the four headlamps, metres from the middle

/** Everything on the car that is not painted bodywork or lit glass. */
function trimParts(look) {
  const { body, trim, accent } = look.paint;
  const parts = [
    // Nose: grille between the lamps, a mouth below it, and a splitter.
    box(1.32, 0.18, 0.05, '#0d0e10', { y: 0.585, z: 1.925 }),
    box(0.46, 0.015, 0.02, '#74797f', { y: 0.62, z: 1.955 }), box(0.46, 0.015, 0.02, '#74797f', { y: 0.585, z: 1.956 }), box(0.46, 0.015, 0.02, '#74797f', { y: 0.55, z: 1.956 }),
    box(1.36, 0.014, 0.03, accent, { y: 0.685, z: 1.935 }), box(1.36, 0.014, 0.03, accent, { y: 0.488, z: 1.945 }),
    box(0.8, 0.15, 0.05, '#0b0c0e', { y: 0.345, z: 1.935 }),
    box(1.42, 0.035, 0.3, DARK, { y: 0.185, z: 1.85 }),
    // Bonnet louvres and a bulge over the engine.
    ...[-1, 1].flatMap((s) => [0, 1, 2, 3].map((i) => box(0.27, 0.014, 0.035, '#0e0f11', { x: s * 0.36, y: 0.872 - i * 0.0115, z: 1.27 + i * 0.07, rx: 0.3 }))),
    box(1.12, 0.018, 0.05, DARK, { y: 0.935, z: 0.95 }), // wipers' tray
    ...[-0.34, 0.12].map((x) => box(0.4, 0.012, 0.014, '#0c0d0f', { x, y: 0.965, z: 0.92, rz: 0.1, rx: 0.5 })),
    // Tail: dark panel, plate, diffuser and twin pipes.
    box(1.36, 0.15, 0.04, '#0f1012', { y: 0.735, z: -1.965 }), box(0.36, 0.1, 0.02, '#f4c22b', { y: 0.735, z: -1.99 }),
    box(1.1, 0.13, 0.12, DARK, { y: 0.375, z: -1.92, rx: 0.35 }),
    ...[-0.3, -0.1, 0.1, 0.3].map((x) => box(0.02, 0.14, 0.18, '#0b0c0e', { x, y: 0.34, z: -1.91 })),
    box(1.32, 0.05, 2.9, '#0b0b0d', { y: 0.225 }),
    // Aerial.
    cyl(0.004, 0.007, 0.42, 5, DARK, { rx: -0.45, x: 0.3, y: 1.6, z: -1.2 }),
  ];
  for (const s of [1, -1]) {
    parts.push(
      box(0.06, 0.075, 1.72, DARK, { x: s * 0.79, y: 0.235 }), // sill
      box(0.045, 0.03, 0.1, DARK, { x: s * 0.72, y: 0.985, z: 0.6 }),
      box(0.17, 0.11, 0.085, body, { x: s * 0.83, y: 1.01, z: 0.58, ry: s * 0.12 }),
      box(0.14, 0.085, 0.01, '#5d6a74', { x: s * 0.83, y: 1.01, z: 0.534, ry: s * 0.12 }),
      box(0.025, 0.02, 1.15, DARK, { x: s * 0.6, y: 1.402, z: -0.62 }), // gutter
      ring(0.054, 0.014, '#a9adb2', { x: s * 0.42, y: 0.325, z: -2.0 }),
    );
    for (const z of [AXLE, -AXLE]) parts.push(ring(ARCH, 0.017, DARK, { arch: -0.12, x: s * 0.884, y: WHEEL_R, z }, Math.PI + 0.24));
    for (const x of QUAD) parts.push(ring(0.083, 0.012, '#c4c8cc', { x: s * x, y: 0.587, z: 1.952 }));
    if (look.flaps !== 'none') for (const z of [AXLE, -AXLE]) parts.push(box(0.27, 0.33, 0.02, look.flaps === 'red' ? '#cf3529' : '#202226', { x: s * 0.75, y: 0.245, z: z - 0.47, rx: 0.1 }));
  }
  if (look.wing === 'none') parts.push(box(1.08, 0.022, 0.13, body, { y: 1.402, z: -1.55, rx: 0.22 }));
  if (look.wing === 'duck') parts.push(box(1.22, 0.035, 0.3, body, { y: 1.425, z: -1.62, rx: 0.2 }), box(1.22, 0.05, 0.03, accent, { y: 1.468, z: -1.765 }));
  if (look.wing === 'tall') {
    for (const s of [1, -1]) parts.push(box(0.025, 0.24, 0.42, trim, { x: s * 0.66, y: 1.545, z: -1.68 }), box(0.03, 0.3, 0.1, DARK, { x: s * 0.34, y: 1.46, z: -1.56, rx: 0.45 }));
    parts.push(box(1.32, 0.032, 0.33, body, { y: 1.615, z: -1.68, rx: 0.16 }), box(1.32, 0.028, 0.14, accent, { y: 1.545, z: -1.83, rx: 0.45 }));
  }
  if (look.roof === 'scoop') parts.push(box(0.4, 0.1, 0.5, body, { y: 1.452, z: -0.24, rx: 0.02 }), box(0.33, 0.062, 0.02, '#08090a', { y: 1.458, z: 0.014 }));
  if (look.roof === 'rack') {
    parts.push(cyl(0.33, 0.33, 0.2, 20, RUBBER, { y: 1.57, z: -0.72 }), cyl(0.2, 0.2, 0.21, 12, look.wheels, { y: 1.57, z: -0.72 }));
    for (const z of [-0.35, -1.1]) parts.push(box(1.05, 0.025, 0.03, DARK, { y: 1.475, z }));
  }
  if (look.lights === 'pod') {
    parts.push(box(1.14, 0.03, 0.05, DARK, { y: 0.775, z: 1.76 }));
    for (const x of [-0.42, -0.14, 0.14, 0.42]) parts.push(cyl(0.122, 0.07, 0.13, 18, DARK, { rx: Math.PI / 2, x, y: 0.89, z: 1.79 }), ring(0.117, 0.012, '#c4c8cc', { x, y: 0.89, z: 1.855 }));
  }
  if (look.lights === 'spots') for (const s of [1, -1]) parts.push(cyl(0.125, 0.08, 0.12, 18, DARK, { rx: Math.PI / 2, x: s * 0.25, y: 0.39, z: 2.0 }), ring(0.12, 0.012, '#c4c8cc', { x: s * 0.25, y: 0.39, z: 2.06 }));
  return parts;
}

function lampParts(look) {
  const lens = (r, color, x, y, z) => cyl(r, r, 0.02, 18, color, { rx: Math.PI / 2, x, y, z });
  const parts = [];
  for (const s of [1, -1]) {
    for (const x of QUAD) parts.push(lens(0.08, '#fff6dc', s * x, 0.587, 1.948));
    parts.push(box(0.05, 0.09, 0.05, '#ff9a2e', { x: s * 0.655, y: 0.587, z: 1.915 }), box(0.2, 0.05, 0.03, '#ffb04a', { x: s * 0.52, y: 0.4, z: 1.925 }));
  }
  if (look.lights === 'pod') for (const x of [-0.42, -0.14, 0.14, 0.42]) parts.push(lens(0.112, '#fff3c4', x, 0.89, 1.853));
  if (look.lights === 'spots') for (const s of [1, -1]) parts.push(lens(0.115, '#ffe38f', s * 0.25, 0.39, 2.058));
  return parts;
}

/** Facing +x. The tyre is turned on a lathe, the rim is dished with spokes. */
function wheelGeometry(color) {
  const lathe = (pts, c, seg = 28) => paint(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg).rotateZ(-Math.PI / 2), c);
  const R = WHEEL_R;
  const parts = [
    lathe([[0.2, -0.115], [0.27, -0.128], [R - 0.015, -0.112], [R - 0.003, -0.075], [R - 0.003, 0.075], [R - 0.015, 0.112], [0.27, 0.128], [0.212, 0.115], [0.2, 0.09]], RUBBER),
    lathe([[0.213, 0.116], [0.216, 0.1], [0.196, 0.085], [0.188, -0.11]], color),
    lathe([[0.001, 0.075], [0.035, 0.075], [0.055, 0.06], [0.06, 0.02]], '#33363b', 12),
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const spoke = box(0.03, 0.165, 0.045, color, { y: 0.125 });
    // Lean the spokes out towards the rim, for a dished face.
    spoke.rotateZ(-0.2).translate(0.062, 0, 0).rotateX(a);
    parts.push(spoke);
  }
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    for (const s of [1, -1]) parts.push(box(0.105, 0.014, 0.034, '#141516', { rx: 0, y: R + 0.001, x: s * 0.058, ry: s * 0.35 }).rotateX(a + (s > 0 ? 0.12 : 0)));
  }
  return crease(merge(parts), 32);
}

function brakeGeometry() {
  return crease(merge([cyl(0.155, 0.155, 0.02, 24, '#9a9da1', { rz: Math.PI / 2, x: -0.005 }), cyl(0.07, 0.07, 0.04, 12, '#3a3c40', { rz: Math.PI / 2 }), box(0.06, 0.14, 0.08, '#d63a2c', { x: 0.0, y: 0.05, z: -0.12, rx: -0.35 })]), 30);
}

/** Open drums that close off the wheel arches, so there is no seeing through. */
function wellGeometry() {
  const parts = [];
  for (const s of [1, -1])
    for (const z of [AXLE, -AXLE]) {
      parts.push(paint(new THREE.CylinderGeometry(ARCH + 0.005, ARCH + 0.005, 0.44, 20, 1, true, 0, Math.PI), '#0a0a0b').rotateZ(Math.PI / 2).translate(s * 0.64, WHEEL_R, z));
      parts.push(paint(new THREE.CircleGeometry(ARCH, 20, -0.1, Math.PI + 0.2), '#0a0a0b').rotateY(Math.PI / 2).translate(s * 0.44, WHEEL_R, z));
    }
  return merge(parts);
}

let blobMap = null;
let glowMap = null;
function spotTexture(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  for (const [at, color] of stops) r.addColorStop(at, color);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// The bodywork is the same whatever the car wears, so build it once.
let shells = null;
function shell() {
  shells ??= [project(crease(hull(), 34), false), project(crease(cabin(), 40), true)];
  return shells;
}

// ------------------------------------------------------------------ model

export class CarModel {
  /** env: reflections of the stage's sky. sheet: livery size in pixels. */
  constructor(look, { ghost = false, env = null, sheet = 2048 } = {}) {
    this.ghost = ghost;
    this.sheet = sheet;
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.chassis = new THREE.Group();
    this.chassis.rotation.order = 'YXZ';
    this.root.add(this.chassis);
    this.owned = [];
    if (ghost) this.mats = { body: new THREE.MeshBasicMaterial({ color: '#d9f1ff', transparent: true, opacity: 0.3 }) };
    else {
      const std = (o) => new THREE.MeshStandardMaterial({ envMap: env, vertexColors: true, ...o });
      this.mats = {
        body: new THREE.MeshPhysicalMaterial({ envMap: env, envMapIntensity: 0.62, roughness: 0.5, metalness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, shadowSide: THREE.DoubleSide }),
        trim: std({ roughness: 0.55, metalness: 0.15, envMapIntensity: 0.7 }),
        wheel: std({ roughness: 0.6, metalness: 0.1, envMapIntensity: 0.8 }),
        well: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
        lamp: new THREE.MeshBasicMaterial({ vertexColors: true }),
        tail: new THREE.MeshBasicMaterial({ color: '#7c1210' }),
        glow: new THREE.SpriteMaterial({ map: (glowMap ??= spotTexture([[0, 'rgba(255,90,60,1)'], [0.3, 'rgba(255,40,25,.45)'], [1, 'rgba(255,20,10,0)']])), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
        blob: new THREE.MeshBasicMaterial({ map: (blobMap ??= spotTexture([[0, 'rgba(0,0,0,.75)'], [0.45, 'rgba(0,0,0,.55)'], [1, 'rgba(0,0,0,0)']])), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      };
      // Darkens the ground right under the car, which seats it on the road
      // even when real shadows are switched off.
      this.blob = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 4.9).rotateX(-Math.PI / 2).translate(0, 0.035, 0), this.mats.blob);
      this.blob.renderOrder = 3;
      this.root.add(this.blob);
    }
    this.setLook(look);
  }

  setLook(look) {
    for (const g of this.owned) g.dispose();
    this.owned = [];
    this.chassis.clear();
    this.wheels?.forEach((w) => this.root.remove(w));
    const { mats, ghost } = this;
    const mesh = (geo, mat, { cast = true, shared = false } = {}) => {
      if (!shared) this.owned.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast && !ghost;
      if (ghost) m.renderOrder = 4;
      return m;
    };
    for (const geo of shell()) this.chassis.add(mesh(geo, mats.body, { shared: true }));
    this.wheelGeo = wheelGeometry(look.wheels);
    this.owned.push(this.wheelGeo);
    if (!ghost) {
      mats.body.map?.dispose();
      mats.body.map = drawLivery(look, this.sheet);
      mats.body.needsUpdate = true;
      this.chassis.add(mesh(crease(merge(trimParts(look)), 40), mats.trim), mesh(wellGeometry(), mats.well), mesh(merge(lampParts(look)), mats.lamp, { cast: false }));
      const tail = [1, -1].flatMap((s) => [0.36, 0.5].map((x) => box(0.125, 0.105, 0.03, '#fff', { x: s * (x + 0.02), y: 0.735, z: -1.985 })));
      this.chassis.add(mesh(merge(tail), mats.tail, { cast: false }));
      this.glows = [1, -1].map((s) => {
        const g = new THREE.Sprite(mats.glow);
        g.position.set(s * 0.45, 0.735, -2.04);
        g.scale.setScalar(0.95);
        g.renderOrder = 7;
        this.chassis.add(g);
        return g;
      });
      if (this.beam) this.chassis.add(this.beam, this.beam.target);
    }
    const brake = ghost ? null : brakeGeometry();
    if (brake) this.owned.push(brake);
    this.wheels = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([side, end]) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * HALF_TRACK, WHEEL_R, end * AXLE);
      const spin = new THREE.Group();
      const m = mesh(this.wheelGeo, ghost ? mats.body : mats.wheel, { shared: true });
      if (side < 0) m.rotation.y = Math.PI; // the dished face goes outwards
      spin.add(m);
      pivot.add(spin);
      if (brake) {
        const b = mesh(brake, mats.trim, { shared: true, cast: false });
        if (side < 0) b.rotation.y = Math.PI;
        pivot.add(b);
      }
      pivot.front = end > 0;
      this.root.add(pivot);
      return pivot;
    });
  }

  /** Real light from the headlamps, for the night stage. */
  addHeadlight() {
    if (this.beam) return;
    this.beam = new THREE.SpotLight('#ffe9bd', 46, 110, 0.46, 1, 0.55);
    // Set high and aimed far, so the road ahead is lit and not only the bumper's shadow.
    this.beam.position.set(0, 1.5, 1.6);
    this.beam.target.position.set(0, 0.2, 20);
    this.chassis.add(this.beam, this.beam.target);
  }

  /** Draw the car between its last two physics steps. */
  pose(car, alpha) {
    const p = car.prev;
    const mix = (k) => lerp(p[k], car[k], alpha);
    let dh = car.h - p.h;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    const y = mix('y');
    const pitch = mix('pitch');
    const roll = mix('roll');
    this.root.position.set(mix('x'), y, mix('z'));
    this.root.rotation.set(-pitch, p.h + dh * alpha, -roll);
    // The springs move the body for real; this only leans it a touch further
    // against the road, so it still reads from the chase camera.
    const { ground } = car;
    const sh = Math.sin(car.h);
    const ch = Math.cos(car.h);
    const calm = car.air ? 0 : 1;
    this.dive = lerp(this.dive ?? 0, clamp(pitch - Math.atan(ground.sx * sh + ground.sz * ch), -0.09, 0.09) * calm, 0.3);
    this.lean = lerp(this.lean ?? 0, clamp(roll - Math.atan(-ground.sx * ch + ground.sz * sh), -0.1, 0.1) * calm, 0.3);
    this.chassis.position.y = 0.045;
    this.chassis.rotation.set(-this.dive * 0.7, 0, -this.lean * 0.6);
    const gap = y - ground.y;
    // Hands off the wheel, it stays near the middle while the car straightens.
    const turn = Math.abs(car.steer) > 0.05 ? mix('lock') : clamp(mix('lock'), -0.05, 0.05);
    this.wheels.forEach((w, i) => {
      // Every wheel follows the ground under it and hangs down in the air.
      w.position.y = WHEEL_R + lerp(p.wheelY[i], car.wheelY[i], alpha);
      w.rotation.y = w.front ? -turn : 0;
      w.children[0].rotation.x = w.front ? mix('wheelSpin') : mix('rearSpin');
    });
    if (this.ghost) return;
    const on = car.braking > 0.05 || car.hand;
    this.mats.tail.color.set(on ? '#ff4530' : '#7c1210');
    this.mats.glow.opacity = on ? 0.85 : 0;
    this.blob.visible = gap < 1.2;
    this.blob.position.y = -Math.max(0, gap - 0.02);
    this.mats.blob.opacity = clamp01(1 - gap / 1.2) * 0.8;
  }

  /** Place the see-through car from a ghost frame. */
  poseGhost(f) {
    this.root.position.set(f.x, f.y, f.z);
    this.root.rotation.set(-f.pitch, f.h, -f.roll);
  }

  dispose() {
    for (const g of this.owned) g.dispose();
    this.blob?.geometry.dispose();
    this.mats.body.map?.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.beam?.dispose();
    this.root.parent?.remove(this.root);
  }
}
