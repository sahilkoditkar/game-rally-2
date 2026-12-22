// Stages: the seeds and settings, the road builder, terrain heights, gates and
// where the scenery stands. Everything here is plain data (no three.js), so it
// can be built and driven without a screen; scenery.js turns it into meshes.

import { clamp, lerp, smoothstep, wrapAngle, makeRng, makeNoise, hashString } from './util.js';
import { findCorners, makeNotes } from './notes.js';

export const SPACING = 2; // metres between road samples
export const GRAVITY = 13; // a little heavy, so jumps land before they get dull
export const CELL = 4; // terrain grid, metres
export const CHUNK = 32; // terrain cells along the side of a chunk

const REACH = 64; // how far from the road the terrain is shaped by it
const VIEW = 230; // how far from the road terrain is built at all

// ---------------------------------------------------------------- regions

export const REGIONS = {
  forest: {
    name: 'Forest', surface: 'Gravel', accent: '#23763f', grip: 1, slide: 1, hw: 4.0, drag: 1, valley: 16,
    base: {
      skyTop: '#3f86c9', skyLow: '#cfe3e6', sun: '#fff1d0', sunAz: 0.9, sunEl: 0.75, light: 2.7, ambient: 1.35,
      groundA: '#5d8a3a', groundB: '#7a9c45', rock: '#7d7a70', verge: '#8c8455', road: '#a58a63', rut: '#80684a',
      leafA: '#2d6237', leafB: '#4d8439', bark: '#5a4333', dust: '#b59a74', hillA: '#4a7a5c', hillB: '#8fb3b0',
      cloud: 0.55, ambientFx: 'leaves',
    },
  },
  desert: {
    name: 'Desert', surface: 'Sand', accent: '#b4530f', grip: 0.94, slide: 1.12, hw: 4.7, drag: 1.15, valley: 7,
    base: {
      skyTop: '#2f7fc4', skyLow: '#f3dcb4', sun: '#ffe7b8', sunAz: -0.8, sunEl: 0.85, light: 3.0, ambient: 1.35,
      groundA: '#d79a56', groundB: '#c67c40', rock: '#a9522e', verge: '#d9a666', road: '#e3bc80', rut: '#bf9259',
      leafA: '#5b7d45', leafB: '#8a8a4a', bark: '#8b6a45', dust: '#e0b983', hillA: '#b5663f', hillB: '#e0ae7f',
      cloud: 0.15, ambientFx: 'none',
    },
  },
  snow: {
    name: 'Snow', surface: 'Packed snow', accent: '#1f6ba8', grip: 0.8, slide: 1.35, hw: 4.3, drag: 1.1, valley: 30,
    base: {
      skyTop: '#5f97cc', skyLow: '#e6eef4', sun: '#fff4e0', sunAz: 1.4, sunEl: 0.5, light: 2.2, ambient: 1.5,
      groundA: '#e9f0f6', groundB: '#d3e0ec', rock: '#77808c', verge: '#dbe5ee', road: '#b9c8d8', rut: '#93a6bb',
      leafA: '#2f5a55', leafB: '#3e6c60', bark: '#54443c', dust: '#f2f7fb', hillA: '#a9c0d6', hillB: '#dbe6ef',
      cloud: 0.5, ambientFx: 'snow',
    },
  },
  coast: {
    name: 'Coast', surface: 'Tarmac', accent: '#0b757a', grip: 1.16, slide: 0.65, hw: 4.2, drag: 0.85, valley: 20,
    base: {
      skyTop: '#2f8ed6', skyLow: '#d6eef0', sun: '#fff3d6', sunAz: -1.2, sunEl: 0.9, light: 2.9, ambient: 1.35,
      groundA: '#86a34e', groundB: '#b3ad62', rock: '#c0a583', verge: '#cdb988', road: '#6d7076', rut: '#5b5e65',
      leafA: '#3b8a45', leafB: '#6fae4c', bark: '#8d6c4a', dust: '#cbbf9f', hillA: '#6b9a7d', hillB: '#a9cbcb',
      sea: '#1c86a0', seaDeep: '#0c5678', sand: '#e6d3a1', cloud: 0.4, ambientFx: 'none',
    },
  },
  peaks: {
    name: 'Peaks', surface: 'Cinder', accent: '#bd2f28', grip: 0.98, slide: 1.05, hw: 4.5, drag: 1.05, valley: 14,
    base: {
      skyTop: '#4a5f86', skyLow: '#e9c3a6', sun: '#ffd9ac', sunAz: 0.5, sunEl: 0.5, light: 2.9, ambient: 1.6,
      groundA: '#55494a', groundB: '#6d5750', rock: '#3f3a40', verge: '#735c50', road: '#94796a', rut: '#6f594f',
      leafA: '#6d7b45', leafB: '#8f8a4c', bark: '#4a3b36', dust: '#a08a7c', hillA: '#5d5260', hillB: '#b2938d',
      cloud: 0.6, ambientFx: 'embers',
    },
  },
};
export const REGION_IDS = Object.keys(REGIONS);

// ----------------------------------------------------------------- stages

// points: how many corners' worth of road. twist: how far it swings from side
// to side (radians). sharp: 0 flowing .. 1 tight. hills: height of the land.
export const STAGES = [
  { id: 'forest-1', region: 'forest', name: 'Fernhollow', seed: 4108, points: 21, twist: 0.8, sharp: 0.2, hills: 0.7, palette: {} },
  { id: 'forest-2', region: 'forest', name: 'Timberline', seed: 1177, points: 27, twist: 0.98, sharp: 0.45, hills: 1, palette: {
    skyTop: '#5f7fb8', skyLow: '#ffd9a0', sun: '#ffce86', sunAz: 1.25, sunEl: 0.32, light: 3.1, ambient: 1.1,
    groundA: '#7f8a35', groundB: '#a08b38', leafA: '#b5651d', leafB: '#d3982b', hillA: '#8a6d45', hillB: '#d9ae80', cloud: 0.5 } },
  { id: 'forest-3', region: 'forest', name: 'Stag Moor', seed: 902, points: 32, twist: 1.12, sharp: 0.7, hills: 1.2, palette: {
    skyTop: '#93a7ae', skyLow: '#d3dcd8', sun: '#f2f0e2', sunEl: 0.6, light: 1.7, ambient: 1.75, fog: 0.72,
    groundA: '#59763f', groundB: '#6d7d4b', leafA: '#264f3a', leafB: '#3d6b45', hillA: '#839a92', hillB: '#b9c7c3', cloud: 0.9 } },

  { id: 'desert-1', region: 'desert', name: 'Dry Fork', seed: 777, points: 21, twist: 0.72, sharp: 0.1, hills: 0.6, palette: {} },
  { id: 'desert-2', region: 'desert', name: 'Redmesa', seed: 5150, points: 27, twist: 0.95, sharp: 0.4, hills: 0.9, palette: {
    groundA: '#c9713f', groundB: '#b4552f', rock: '#8f3d22', verge: '#cf8450', road: '#dda070', rut: '#b97a4c', dust: '#d89a6c', hillA: '#a34b2c', hillB: '#dd9d78' } },
  { id: 'desert-3', region: 'desert', name: 'Scorpion Wash', seed: 3391, points: 32, twist: 1.1, sharp: 0.65, hills: 1.15, palette: {
    skyTop: '#51549a', skyLow: '#ffb27a', sun: '#ffb36b', sunAz: -1.3, sunEl: 0.24, light: 3.1, ambient: 1.15,
    groundA: '#cf8b5a', groundB: '#b46a4b', hillA: '#8d4f58', hillB: '#e39a78', cloud: 0.35 } },

  { id: 'snow-1', region: 'snow', name: 'Whitebarrow', seed: 266, points: 20, twist: 0.76, sharp: 0.15, hills: 0.8, palette: {} },
  { id: 'snow-2', region: 'snow', name: 'Frostgate', seed: 8420, points: 25, twist: 0.95, sharp: 0.4, hills: 1.1, palette: {
    skyTop: '#7a8fc0', skyLow: '#fbdcd2', sun: '#ffd2b4', sunAz: -1.1, sunEl: 0.28, light: 2.5, ambient: 1.35,
    groundA: '#f1e9ee', groundB: '#d3d6ea', hillA: '#a7aed0', hillB: '#efd3d2' } },
  { id: 'snow-3', region: 'snow', name: 'Long Night', seed: 6613, points: 29, twist: 1.08, sharp: 0.6, hills: 1.25, palette: {
    skyTop: '#0c1836', skyLow: '#2f4b74', sun: '#a9c4ff', sunAz: 0.7, sunEl: 0.7, light: 1.35, ambient: 1.15, night: 1,
    groundA: '#aebfdd', groundB: '#93a8cd', verge: '#a5b8d6', road: '#7f93b3', rut: '#64789a', hillA: '#26395e', hillB: '#3a5680', cloud: 0.1 } },

  { id: 'coast-1', region: 'coast', name: 'Gull Point', seed: 1420, points: 22, twist: 0.74, sharp: 0.15, hills: 0.6, palette: {} },
  { id: 'coast-2', region: 'coast', name: 'Saltmarsh', seed: 2718, points: 28, twist: 0.95, sharp: 0.45, hills: 0.8, palette: {
    skyTop: '#6f9fc6', skyLow: '#f6e5c4', sunAz: 1.1, sunEl: 0.42, sun: '#ffe0a8', groundA: '#9aa257', groundB: '#c2ac63', sea: '#3c96a0', seaDeep: '#1f6480' } },
  { id: 'coast-3', region: 'coast', name: 'Lantern Cliffs', seed: 9035, points: 33, twist: 1.1, sharp: 0.7, hills: 1.3, palette: {
    skyTop: '#46508f', skyLow: '#ffb59a', sun: '#ffab78', sunAz: -1.45, sunEl: 0.2, light: 3, ambient: 1.2,
    groundA: '#7f8f4d', groundB: '#a5925a', sea: '#3f6f9c', seaDeep: '#263f70', hillA: '#6b5f86', hillB: '#d79a98' } },

  { id: 'peaks-1', region: 'peaks', name: 'Cinder Pass', seed: 311, points: 7, twist: 0.35, sharp: 0.2, hills: 0.8, palette: {} },
  { id: 'peaks-2', region: 'peaks', name: 'Obsidian Steps', seed: 4242, points: 8, twist: 0.6, sharp: 0.55, hills: 1, palette: {
    skyTop: '#5d7f9f', skyLow: '#dfe3da', sun: '#fff0d8', sunEl: 0.7, light: 2.8, ambient: 1.4,
    groundA: '#4a4c52', groundB: '#5f6656', rock: '#34343b', hillA: '#5e6a78', hillB: '#a9b4b8', road: '#85807c', rut: '#66615e' } },
  { id: 'peaks-3', region: 'peaks', name: 'The Caldera', seed: 1883, points: 8, twist: 0.95, sharp: 0.85, hills: 1.2, palette: {
    skyTop: '#2b1f3a', skyLow: '#e0683c', sun: '#ff8a4c', sunAz: 0.3, sunEl: 0.22, light: 3.2, ambient: 1.75,
    groundA: '#5c4a4e', groundB: '#77524e', rock: '#3b3138', road: '#a07c6c', rut: '#775b50', hillA: '#40283a', hillB: '#a14a3a', cloud: 0.8 } },
];

export const stageById = (id) => STAGES.find((s) => s.id === id);
export const regionStages = (region) => STAGES.filter((s) => s.region === region);

const DAILY_FIRST = ['Lost', 'Broken', 'Silent', 'Copper', 'Windy', 'Hollow', 'Bitter', 'Long', 'Crooked', 'Lucky', 'Hidden', 'Iron'];
const DAILY_LAST = ['Mile', 'Bridge', 'Ridge', 'Bend', 'Gate', 'Cross', 'Hollow', 'Reach', 'Drift', 'Saddle', 'Notch', 'Fold'];

/** The stage of the day: the date is the seed, so everyone gets the same one. */
export function dailyStage(date) {
  const seed = hashString(`rook-daily-${date}`);
  const rng = makeRng(seed);
  const region = rng.pick(REGION_IDS);
  const like = rng.pick(regionStages(region));
  const peaks = region === 'peaks';
  return {
    id: `daily-${date}`,
    daily: date,
    region,
    name: `${rng.pick(DAILY_FIRST)} ${rng.pick(DAILY_LAST)}`,
    seed: seed & 0x7fffffff,
    points: peaks ? rng.int(7, 10) : rng.int(22, 31),
    twist: peaks ? rng.range(0.3, 0.95) : rng.range(0.75, 1.1),
    sharp: rng.range(0.15, 0.75),
    hills: rng.range(0.7, 1.25),
    palette: like.palette,
  };
}

// ------------------------------------------------------------ road builders

const MAX_HEADING = 1.3; // the road never swings further than this from "forward"
const RUN_UP = 30; // metres of road behind the start line
const RUN_OFF = 130; // metres of road after the finish

/**
 * The usual road: random points that always move forward, a smooth curve
 * through them, cut into samples SPACING apart.
 */
export function samplePath(stage) {
  const rng = makeRng(stage.seed);
  const pts = [[0, 0], [0, 45], [0, 90]];
  let x = 0;
  let z = 90;
  let side = rng.chance(0.5) ? 1 : -1;
  let h = 0;
  for (let i = 0; i < stage.points; i++) {
    const straight = i > 1 && rng.chance(0.16);
    let len = lerp(98, 66, stage.sharp) * rng.range(0.65, 1.5);
    if (straight) len *= 1.25;
    else {
      if (rng.chance(0.82)) side = -side;
      h = side * stage.twist * lerp(0.1, 1.08, rng());
      h -= clamp(x / 520, -0.45, 0.45); // drift back towards the middle
      h = clamp(h, -MAX_HEADING, MAX_HEADING);
    }
    x += Math.sin(h) * len;
    z += Math.cos(h) * len;
    pts.push([x, z]);
  }
  h *= 0.4;
  for (const len of [60, 70, 80]) {
    x += Math.sin(h) * len;
    z += Math.cos(h) * len;
    pts.push([x, z]);
  }
  let line = resample(catmullRom(pts));
  // Spread each bend out a little; flowing stages get more of it.
  const soft = Math.round(lerp(9, 4, stage.sharp));
  for (let pass = 0; pass < 2; pass++) {
    const xs = blur(line.map((p) => p[0]), soft);
    const zs = blur(line.map((p) => p[1]), soft);
    line = line.map((p, i) => (i < 20 || i > line.length - 20 ? p : [xs[i], zs[i]]));
  }
  line = resample(line);
  // Open out anything tighter than the car can reasonably take.
  const kMax = 1 / lerp(24, 13, stage.sharp);
  for (let pass = 0; pass < 60; pass++) {
    const k = curvature(line);
    let tight = false;
    const next = line.map((p) => p.slice());
    for (let i = 4; i < line.length - 4; i++) {
      if (Math.abs(k[i]) <= kMax) continue;
      tight = true;
      for (let j = i - 3; j <= i + 3; j++) {
        next[j][0] = lerp(line[j][0], (line[j - 1][0] + line[j + 1][0]) / 2, 0.8);
        next[j][1] = lerp(line[j][1], (line[j - 1][1] + line[j + 1][1]) / 2, 0.8);
      }
    }
    if (!tight) break;
    line = resample(next);
  }
  return { line, jumps: [] };
}

/** Peaks roads: arcs and straights laid end to end, with jumps on the straights. */
export function samplePeaks(stage) {
  const rng = makeRng(stage.seed);
  const segs = []; // [length, curvature, jump?]
  let h = 0;
  const straight = (len, jump) => segs.push([len, 0, jump]);
  const turnTo = (to, r) => {
    const d = to - h;
    if (Math.abs(d) < 0.02) return;
    segs.push([Math.abs(d) * r, Math.sign(d) / r]);
    h = to;
  };
  const hairpinR = () => lerp(16, 12.5, stage.sharp) * rng.range(0.95, 1.15);
  const legHeading = lerp(1.18, 1.42, stage.sharp);
  const JUMPS = { S: [46, 46], M: [68, 62], L: [98, 84] };
  const jump = (size) => {
    const [before, after] = JUMPS[size];
    straight(before, size);
    straight(after);
  };
  straight(RUN_UP + 50);
  const bag = [];
  let last = '';
  let side = rng.chance(0.5) ? 1 : -1;
  for (let i = 0; i < stage.points; i++) {
    if (!bag.length) {
      bag.push('switch', 'jump', 'sweep', stage.twist > 0.5 ? 'switch' : 'sweep', 'jump');
      bag.sort(() => rng() - 0.5);
    }
    let pick = bag.findIndex((f) => f !== last);
    if (pick < 0) pick = 0;
    const feature = bag.splice(pick, 1)[0];
    last = feature;
    if (feature === 'switch') {
      const pins = 1 + rng.int(0, 1) + Math.round(stage.twist * 1.6);
      turnTo(side * legHeading, rng.range(24, 34));
      for (let p = 0; p < pins; p++) {
        const long = rng.range(48, 82);
        if (long > 70 && rng.chance(0.6)) jump('S');
        else straight(long);
        side = -side;
        turnTo(side * legHeading, hairpinR());
      }
      straight(rng.range(40, 60));
      turnTo(0, rng.range(24, 36));
      side = -side;
    } else if (feature === 'jump') {
      const lean = side * rng.range(0, 0.45);
      turnTo(lean, rng.range(50, 80));
      jump(rng.chance(0.45) ? 'L' : 'M');
      if (rng.chance(0.4)) jump('S');
      side = -side;
    } else {
      const n = rng.int(2, 3);
      for (let s = 0; s < n; s++) {
        turnTo(side * rng.range(0.4, 0.95), rng.range(38, 78));
        straight(rng.range(12, 40));
        side = -side;
      }
    }
  }
  turnTo(h * 0.3, 45);
  straight(70 + RUN_OFF);

  // Lay the segments out as curvature, ease the joins, then integrate.
  let k = [];
  const jumps = [];
  let pos = 0;
  for (const [len, curve, size] of segs) {
    const count = Math.max(1, Math.round(len / SPACING));
    // Rounding the length must not change how far the segment turns.
    const kk = curve ? (curve * len) / (count * SPACING) : 0;
    for (let i = 0; i < count; i++) k.push(kk);
    pos += count;
    if (size) jumps.push({ idx: pos, size });
  }
  for (let pass = 0; pass < 2; pass++) k = blur(k, 2);
  const line = [];
  let x = 0;
  let z = 0;
  h = 0;
  for (let i = 0; i < k.length; i++) {
    line.push([x, z]);
    const mid = h + (k[i] * SPACING) / 2;
    x += Math.sin(mid) * SPACING;
    z += Math.cos(mid) * SPACING;
    h += k[i] * SPACING;
  }
  return { line, jumps };
}

function blur(a, r) {
  const out = new Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let sum = 0;
    for (let j = -r; j <= r; j++) sum += a[clamp(i + j, 0, a.length - 1)];
    out[i] = sum / (2 * r + 1);
  }
  return out;
}

function catmullRom(pts) {
  const out = [];
  const at = (i) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const steps = 40;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const f = (a) =>
        0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t * t +
          (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t * t * t);
      out.push([f(0), f(1)]);
    }
  }
  out.push(pts[pts.length - 1].slice());
  return out;
}

function resample(line) {
  const out = [line[0].slice()];
  let need = SPACING;
  let [px, pz] = line[0];
  for (let i = 1; i < line.length; i++) {
    const [qx, qz] = line[i];
    let d = Math.hypot(qx - px, qz - pz);
    while (d >= need) {
      const t = need / d;
      px += (qx - px) * t;
      pz += (qz - pz) * t;
      out.push([px, pz]);
      d -= need;
      need = SPACING;
    }
    need -= d;
    px = qx;
    pz = qz;
  }
  return out;
}

function headings(line) {
  return line.map((_, i) => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(line.length - 1, i + 1)];
    return Math.atan2(b[0] - a[0], b[1] - a[1]);
  });
}

/** Signed bend at each sample (1/m); positive turns left. */
function curvature(line) {
  const h = headings(line);
  const raw = h.map((_, i) => {
    const a = Math.max(0, i - 1);
    const b = Math.min(h.length - 1, i + 1);
    return wrapAngle(h[b] - h[a]) / ((b - a) * SPACING);
  });
  return blur(raw, 1);
}

// ---------------------------------------------------------------- the track

export class Track {
  constructor(stage) {
    this.stage = stage;
    this.region = REGIONS[stage.region];
    this.palette = { fog: 1, night: 0, ...this.region.base, ...stage.palette };
    this.hw = this.region.hw;
    this.surfaceGrip = this.region.grip;
    this.surfaceDrag = this.region.drag;
    this.slide = this.region.slide; // how far the tail steps out before it grips
    this.sea = stage.region === 'coast';

    const { line, jumps } = stage.region === 'peaks' ? samplePeaks(stage) : samplePath(stage);
    const n = (this.n = line.length);
    this.x = Float64Array.from(line, (p) => p[0]);
    this.z = Float64Array.from(line, (p) => p[1]);
    this.h = Float64Array.from(headings(line));
    this.k = Float64Array.from(curvature(line));
    this.startIdx = Math.round(RUN_UP / SPACING);
    this.finishIdx = n - 1 - Math.round(RUN_OFF / SPACING);
    this.length = (this.finishIdx - this.startIdx) * SPACING;

    this.vmax = this.speedProfile();
    this.shapeHills();
    this.shapeJumps(jumps);
    this.buildGrid();

    this.notes = makeNotes(this);
    this.gates = placeGates(this);
    this.start = this.lineAt(this.startIdx);
    this.finish = this.lineAt(this.finishIdx);

    this.objects = [];
    this.colliders = new Map();
    placeScenery(this);
  }

  lineAt(idx) {
    return { idx, x: this.x[idx], z: this.z[idx], y: this.y[idx], h: this.h[idx], half: this.hw + 0.9 };
  }

  /**
   * Fastest sensible speed at each sample for a standard car: what the corner
   * allows, then backwards so there is always room to brake for the next one.
   */
  speedProfile() {
    const { n, k } = this;
    const grip = 12.5 * this.surfaceGrip * 0.86;
    const brake = 8.2 * this.surfaceGrip;
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = Math.min(60, Math.sqrt(grip / Math.max(1e-4, Math.abs(k[i]))));
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * brake * SPACING));
    return v;
  }

  // ------------------------------------------------------------- elevation

  /** Set up the land and lay the road over it. */
  shapeHills() {
    const { stage, region, n, x, z } = this;
    const noise = (this.noise = makeNoise(stage.seed * 7 + 13));
    this.zEnd = z[n - 1];
    // The road only ever moves forwards, so its middle line is a function of z.
    const bins = Math.ceil(this.zEnd / 20) + 1;
    const sum = new Array(bins).fill(0);
    const count = new Array(bins).fill(0);
    for (let i = 0; i < n; i++) {
      const b = clamp(Math.round(z[i] / 20), 0, bins - 1);
      sum[b] += x[i];
      count[b]++;
    }
    let mid = sum.map((s, i) => (count[i] ? s / count[i] : NaN));
    for (let i = 0; i < bins; i++) if (Number.isNaN(mid[i])) mid[i] = mid[i - 1] ?? 0;
    mid = blur(blur(mid, 3), 3);
    this.middle = (zz) => {
      const f = clamp(zz / 20, 0, bins - 1.001);
      const i = Math.floor(f);
      return lerp(mid[i], mid[i + 1] ?? mid[i], f - i);
    };
    this.seaSide = makeRng(stage.seed + 5)() < 0.5 ? 1 : -1;
    const hills = stage.hills;
    const peakH = stage.region === 'peaks' ? this.zEnd * 0.078 * hills : 0;

    this.natural = (px, pz) => {
      const off = px - this.middle(pz);
      let y = noise.fbm(px / 260, pz / 260, 4) * 27 * hills;
      y += noise(px / 46 + 40, pz / 46) * 1.5 * hills;
      y += smoothstep(45, 230, Math.abs(off)) * region.valley * hills * (0.75 + 0.6 * noise(pz / 130 + 9, off > 0 ? 3.3 : 8.8));
      if (peakH) {
        const p = clamp(pz / this.zEnd, -0.1, 1.1);
        const up = p < 0.62 ? p / 0.62 : 1 - ((p - 0.62) / 0.38) * 0.55;
        y += peakH * (0.5 - 0.5 * Math.cos(Math.PI * clamp(up, 0, 1)));
        y += Math.abs(noise(px / 70, pz / 70 + 20)) * 9 * hills * smoothstep(14, 60, Math.abs(off));
      }
      if (this.sea) {
        const shore = 52 + 26 * noise(pz / 120, 4.4) + 8 * noise(pz / 31, 1.2);
        const inland = shore - off * this.seaSide;
        const land = 7 + Math.max(-3.5, y * 0.55 + 2);
        const cliff = lerp(34, 12, clamp(hills - 0.5, 0, 1));
        y = lerp(-7, land, smoothstep(-14, cliff, inland));
      }
      return y;
    };

    let y = Array.from({ length: n }, (_, i) => this.natural(x[i], z[i]));
    if (this.sea) y = y.map((v) => Math.max(v, 3.2));
    const r = stage.region === 'peaks' ? 11 : 13;
    for (let pass = 0; pass < 3; pass++) y = blur(y, r);
    // Short crests on the open parts, more of them on hillier stages.
    if (stage.region !== 'peaks') {
      const rng = makeRng(stage.seed + 77);
      for (let i = this.startIdx + 50; i < this.finishIdx - 30; i += rng.int(50, 110)) {
        if (Math.abs(this.k[i]) > 1 / 70) continue;
        const tall = rng.range(0.35, 0.8) * Math.min(1.1, hills);
        for (let j = -14; j <= 14; j++) y[i + j] += tall * Math.exp(-((j / 4.6) ** 2));
      }
    }
    this.y = Float64Array.from(y);
    this.softenCrests(stage.region === 'peaks' ? 0.8 : 1.25);
  }

  /** Round off crests that would throw the car further than `allow` permits. */
  softenCrests(allow) {
    const { y, n, vmax } = this;
    for (let pass = 0; pass < 400; pass++) {
      let sharp = false;
      for (let i = 2; i < n - 2; i++) {
        const mid = (y[i - 1] + y[i + 1]) / 2;
        const limit = (allow * GRAVITY * SPACING ** 2) / (2 * Math.min(38, vmax[i]) ** 2);
        if (y[i] - mid <= limit) continue;
        sharp = true;
        y[i] = mid + limit * 0.98;
      }
      if (!sharp) break;
    }
  }

  /**
   * Build ramps for the jumps. Each lip is sized for the speed the car should
   * have there, so small, medium and large fly about 8, 14 and 22 m.
   */
  shapeJumps(jumps) {
    // Even out the hill under each jump, or the slope would decide the flight.
    for (const { idx, size } of jumps) {
      const a = idx - 14;
      const b = idx + 12 + { S: 6, M: 10, L: 16 }[size];
      const [ya, yb] = [this.y[a], this.y[b]];
      for (let pass = 0; pass < 2; pass++)
        for (let i = a - 10; i <= b + 10; i++) {
          const w = smoothstep(a - 10, a, i) * (1 - smoothstep(b, b + 10, i));
          this.y[i] = lerp(this.y[i], ya + ((yb - ya) * (i - a)) / (b - a), w);
        }
    }
    if (jumps.length) this.softenCrests(0.8);
    this.baseY = this.y.slice(); // the road without its ramps, for the terrain
    const FLIGHT = { S: 8, M: 14, L: 22 };
    const RAMP = { S: 10, M: 14, L: 18 };
    const TRIM = { S: 1.33, M: 1.07, L: 0.97 }; // makes up for the soft lip and the springs
    this.jumps = [];
    // A quick forward pass gives the speed a standard car reaches by each lip.
    const v = new Float64Array(this.n);
    v[this.startIdx] = 3;
    for (let i = this.startIdx; i < this.n - 1; i++) {
      const slope = (this.y[i + 1] - this.y[i]) / SPACING;
      const push = Math.min(8.5, 205 / Math.max(6, v[i])) - 0.0032 * v[i] ** 2 - 0.5 - 8 * slope;
      v[i + 1] = Math.min(Math.sqrt(Math.max(9, v[i] ** 2 + 2 * push * SPACING)), this.vmax[i + 1]);
    }
    for (const { idx, size } of jumps) {
      const range = FLIGHT[size] * TRIM[size];
      const ramp = RAMP[size];
      const ease = ramp * 0.6;
      const speed = v[idx];
      const slope = clamp((GRAVITY * range ** 2) / (2 * speed ** 2) / (ramp - ease / 2 + range), 0.03, 0.24);
      const count = ramp / SPACING;
      let lip = 0;
      for (let j = -count; j <= 0; j++) {
        const d = ramp + j * SPACING;
        const up = d < ease ? (slope * d * d) / (2 * ease) : slope * (d - ease / 2);
        this.y[idx + j] += up;
        lip = up;
      }
      this.y[idx + 1] += lip * 0.42;
      this.y[idx + 2] += lip * 0.06;
      this.jumps.push({ idx, size, lip, slope, speed, flight: FLIGHT[size] });
    }
  }

  /** Terrain heights on a grid, pulled to the road wherever the road is near. */
  buildGrid() {
    const { n, x, z, baseY, hw } = this;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < n; i++) {
      minX = Math.min(minX, x[i]);
      maxX = Math.max(maxX, x[i]);
    }
    const size = CELL * CHUNK;
    const g = (this.grid = {});
    g.x0 = Math.floor((minX - VIEW) / size) * size;
    g.z0 = Math.floor((-VIEW) / size) * size;
    g.cx = Math.ceil((maxX + VIEW - g.x0) / size);
    g.cz = Math.ceil((this.zEnd + VIEW - g.z0) / size);
    g.nx = g.cx * CHUNK + 1;
    g.nz = g.cz * CHUNK + 1;
    const total = g.nx * g.nz;
    g.height = new Float32Array(total);
    g.dist = new Float32Array(total).fill(999);
    g.near = new Int32Array(total).fill(-1);
    const wSum = new Float32Array(total);
    const wY = new Float32Array(total);
    const span = Math.ceil(REACH / CELL);
    for (let i = 0; i < n; i++) {
      const ci = Math.round((x[i] - g.x0) / CELL);
      const cj = Math.round((z[i] - g.z0) / CELL);
      for (let a = ci - span; a <= ci + span; a++) {
        for (let b = cj - span; b <= cj + span; b++) {
          const dx = g.x0 + a * CELL - x[i];
          const dz = g.z0 + b * CELL - z[i];
          const d2 = dx * dx + dz * dz;
          if (d2 > REACH * REACH) continue;
          const c = b * g.nx + a;
          const w = 1 / ((d2 + 3) * (d2 + 3));
          wSum[c] += w;
          wY[c] += w * baseY[i];
          const d = Math.sqrt(d2);
          if (d < g.dist[c]) {
            g.dist[c] = d;
            g.near[c] = i;
          }
        }
      }
    }
    // Only chunks the player could see get heights.
    g.live = new Uint8Array(g.cx * g.cz);
    for (let i = 0; i < n; i += 8) {
      const x0 = Math.floor((x[i] - VIEW - g.x0) / size);
      const x1 = Math.floor((x[i] + VIEW - g.x0) / size);
      const z0 = Math.floor((z[i] - VIEW - g.z0) / size);
      const z1 = Math.floor((z[i] + VIEW - g.z0) / size);
      for (let a = Math.max(0, x0); a <= Math.min(g.cx - 1, x1); a++)
        for (let b = Math.max(0, z0); b <= Math.min(g.cz - 1, z1); b++) g.live[b * g.cx + a] = 1;
    }
    const done = new Uint8Array(total);
    const outer = this.stage.region === 'peaks' ? 34 : 48;
    for (let cb = 0; cb < g.cz; cb++) {
      for (let ca = 0; ca < g.cx; ca++) {
        if (!g.live[cb * g.cx + ca]) continue;
        for (let b = cb * CHUNK; b <= (cb + 1) * CHUNK; b++) {
          for (let a = ca * CHUNK; a <= (ca + 1) * CHUNK; a++) {
            const c = b * g.nx + a;
            if (done[c]) continue;
            done[c] = 1;
            const wild = this.natural(g.x0 + a * CELL, g.z0 + b * CELL);
            if (wSum[c] > 0) {
              const road = wY[c] / wSum[c] - 0.32;
              const t = smoothstep(hw + 2, outer, g.dist[c]);
              g.height[c] = lerp(road, wild, t);
            } else g.height[c] = wild;
          }
        }
      }
    }
  }

  /** Terrain height at a point, straight from the grid. */
  terrain(px, pz, out) {
    const g = this.grid;
    const fx = clamp((px - g.x0) / CELL, 0, g.nx - 1.001);
    const fz = clamp((pz - g.z0) / CELL, 0, g.nz - 1.001);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const c = j * g.nx + i;
    const a = g.height[c];
    const b = g.height[c + 1];
    const d = g.height[c + g.nx];
    const e = g.height[c + g.nx + 1];
    if (out) {
      out.sx = ((b - a) * (1 - v) + (e - d) * v) / CELL;
      out.sz = ((d - a) * (1 - u) + (e - b) * u) / CELL;
    }
    return lerp(lerp(a, b, u), lerp(d, e, u), v);
  }

  /** How far a point is from the middle of the road (999 when nowhere near). */
  roadDistance(px, pz) {
    const i = this.nearest(px, pz);
    return i < 0 ? 999 : Math.hypot(px - this.x[i], pz - this.z[i]);
  }

  /** Index of the closest road sample, or -1 if the road is far away. */
  nearest(px, pz) {
    const g = this.grid;
    const i = clamp(Math.floor((px - g.x0) / CELL), 0, g.nx - 2);
    const j = clamp(Math.floor((pz - g.z0) / CELL), 0, g.nz - 2);
    const c = j * g.nx + i;
    let best = -1;
    let bd = Infinity;
    for (let q = 0; q < 4; q++) {
      const s = g.near[c + (q & 1) + (q >> 1) * g.nx];
      if (s < 0) continue;
      const d = (px - this.x[s]) ** 2 + (pz - this.z[s]) ** 2;
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (best < 0) return -1;
    for (const dir of [1, -1]) {
      for (let s = best + dir; s >= 0 && s < this.n; s += dir) {
        const d = (px - this.x[s]) ** 2 + (pz - this.z[s]) ** 2;
        if (d >= bd) break;
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /**
   * Everything the car needs to know about the ground under a point:
   * y, slope (sx, sz), nearest sample idx, lat (metres right of the middle)
   * and rough (0 on the road .. 1 off it).
   */
  sample(px, pz, out) {
    out.hw = this.hw;
    const hm = this.terrain(px, pz, out);
    const i = this.nearest(px, pz);
    if (i < 0) {
      out.idx = -1;
      out.lat = 99;
      out.rough = 1;
      out.y = hm;
      return out;
    }
    const tx = Math.sin(this.h[i]);
    const tz = Math.cos(this.h[i]);
    const dx = px - this.x[i];
    const dz = pz - this.z[i];
    const along = (dx * tx + dz * tz) / SPACING;
    out.idx = i;
    out.lat = -dx * tz + dz * tx;
    const off = smoothstep(this.hw + 0.2, this.hw + 2.6, Math.abs(out.lat));
    out.rough = smoothstep(this.hw - 0.3, this.hw + 1, Math.abs(out.lat));
    if (off >= 1) {
      out.y = hm;
      return out;
    }
    const a = along >= 0 ? i : i - 1;
    const t = clamp(along >= 0 ? along : along + 1, 0, 1);
    const at = (s) => this.y[clamp(s, 0, this.n - 1)];
    const y0 = at(a);
    const y1 = at(a + 1);
    const m0 = (y1 - at(a - 1)) / 2;
    const m1 = (at(a + 2) - y0) / 2;
    const t2 = t * t;
    const t3 = t2 * t;
    const y = (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * y1 + (t3 - t2) * m1;
    const dy = ((6 * t2 - 6 * t) * (y0 - y1) + (3 * t2 - 4 * t + 1) * m0 + (3 * t2 - 2 * t) * m1) / SPACING;
    out.y = lerp(y, hm, off);
    out.sx = lerp(tx * dy, out.sx, off);
    out.sz = lerp(tz * dy, out.sz, off);
    return out;
  }

  // ------------------------------------------------------------- colliders

  addCollider(x, z, r, kind) {
    const c = { x, z, r, kind };
    const reach = r + 2;
    for (let i = Math.floor((x - reach) / 8); i <= Math.floor((x + reach) / 8); i++)
      for (let j = Math.floor((z - reach) / 8); j <= Math.floor((z + reach) / 8); j++) {
        const key = i * 8192 + j;
        const list = this.colliders.get(key);
        if (list) list.push(c);
        else this.colliders.set(key, [c]);
      }
  }
  collidersAt(x, z) {
    return this.colliders.get(Math.floor(x / 8) * 8192 + Math.floor(z / 8));
  }
}

// ------------------------------------------------------------------- gates

const GATE_GAP = 170; // longest stretch without a gate, metres
const GATE_MIN = 44; // never closer together than this

/** A gate at the middle of each corner, and more wherever the gap is too long. */
export function placeGates(track) {
  const at = [];
  const min = GATE_MIN / SPACING;
  const first = track.startIdx + min;
  const last = track.finishIdx - 14;
  const blocked = (i) => track.jumps.some((j) => i > j.idx - 8 && i < j.idx + 20);
  const corners = findCorners(track)
    .filter((c) => c.grade <= 5 && c.apex > first && c.apex < last)
    .sort((a, b) => a.grade - b.grade || a.apex - b.apex);
  // Tightest corners choose first: they are the ones worth cutting.
  for (const c of corners) if (at.every((i) => Math.abs(i - c.apex) >= min)) at.push(c.apex);
  at.sort((a, b) => a - b);
  const all = [];
  let prev = track.startIdx;
  for (const stop of [...at, track.finishIdx]) {
    const gap = (stop - prev) * SPACING;
    const extra = Math.ceil(gap / GATE_GAP) - 1;
    for (let e = 1; e <= extra; e++) {
      let i = Math.round(prev + ((stop - prev) * e) / (extra + 1));
      while (blocked(i) && i < stop - 12) i++;
      if (i - (all[all.length - 1] ?? 0) >= 12) all.push(i);
    }
    if (stop !== track.finishIdx) all.push(stop);
    prev = stop;
  }
  return all.map((idx) => ({ ...track.lineAt(idx), corner: at.includes(idx) }));
}

// ----------------------------------------------------------------- scenery

// type, how many per 100 m of road, nearest and furthest from the road edge,
// collision radius (0 = drive through), scale range.
const PLANTING = {
  forest: [
    ['pine', 46, 3.4, 95, 0.55, 0.8, 1.6], ['tree', 18, 4, 80, 0.55, 0.8, 1.4], ['bush', 9, 1.8, 40, 0, 0.6, 1.3],
    ['rock', 2.6, 3, 60, 0.9, 0.6, 1.5], ['log', 0.8, 4, 24, 0, 0.8, 1.2], ['tuft', 34, 0.7, 26, 0, 0.7, 1.4],
  ],
  desert: [
    ['cactus', 6, 3.2, 75, 0.45, 0.7, 1.5], ['rock', 5, 3, 70, 0.9, 0.6, 1.9], ['bush', 9, 1.8, 60, 0, 0.5, 1.1],
    ['mesa', 0.55, 62, 175, 13, 0.8, 1.9], ['tuft', 16, 0.7, 40, 0, 0.6, 1.2], ['arch', 0.09, 34, 90, 0, 0.9, 1.4],
  ],
  snow: [
    ['pine', 34, 3.6, 95, 0.55, 0.8, 1.7], ['bare', 3.5, 3.6, 50, 0.4, 0.8, 1.3], ['rock', 3, 3, 70, 0.9, 0.7, 1.9],
    ['drift', 7, 2.4, 40, 0, 0.7, 1.6],
  ],
  coast: [
    ['palm', 12, 3.2, 60, 0.4, 0.8, 1.35], ['bush', 11, 1.8, 50, 0, 0.6, 1.3], ['rock', 4, 3, 70, 0.9, 0.6, 1.7],
    ['tuft', 22, 0.7, 34, 0, 0.7, 1.3], ['hut', 0.45, 11, 46, 3.4, 0.9, 1.2],
  ],
  peaks: [
    ['column', 9, 4, 80, 1.5, 0.7, 1.7], ['rock', 7, 3, 80, 0.9, 0.7, 2.1], ['vent', 1.1, 7, 50, 1.3, 0.8, 1.4],
    ['bare', 2, 3.6, 50, 0.4, 0.7, 1.1], ['tuft', 9, 0.7, 30, 0, 0.6, 1.1],
  ],
};

function placeScenery(track) {
  const { stage, hw } = track;
  const rng = makeRng(stage.seed * 3 + 101);
  const metres = track.n * SPACING;
  const put = (type, x, z, opts = {}) => {
    const y = track.terrain(x, z);
    track.objects.push({ type, x, y, z, s: 1, r: 0, v: rng(), ...opts });
  };
  for (const [type, per100, near, far, radius, s0, s1] of PLANTING[stage.region]) {
    const count = Math.round((metres / 100) * per100);
    for (let c = 0; c < count; c++) {
      const i = rng.int(0, track.n - 1);
      const side = rng.chance(0.5) ? 1 : -1;
      const d = hw + near + (far - near) * rng() ** 1.7;
      const x = track.x[i] - Math.cos(track.h[i]) * d * side;
      const z = track.z[i] + Math.sin(track.h[i]) * d * side;
      const s = rng.range(s0, s1);
      const r = radius * (radius > 0.7 ? s : 1);
      // The spot may be next to another bit of road, so check against all of it.
      if (track.roadDistance(x, z) < hw + Math.max(near, r + 2.4) - 0.1) continue;
      const y = track.terrain(x, z);
      if (track.sea && y < (type === 'rock' ? -1 : 1)) continue;
      put(type, x, z, { s, r: rng() * Math.PI * 2 });
      if (radius) track.addCollider(x, z, r, type);
    }
  }

  // Spectators on the outside of the tight corners, at jumps and at both ends.
  const crowd = (idx, side, size) => {
    const i = clamp(idx, 2, track.n - 3);
    for (let p = 0; p < size; p++) {
      const j = clamp(i + rng.int(-6, 6), 0, track.n - 1);
      const d = hw + rng.range(4.6, 8.5);
      const x = track.x[j] - Math.cos(track.h[j]) * d * side;
      const z = track.z[j] + Math.sin(track.h[j]) * d * side;
      if (track.roadDistance(x, z) < hw + 4.2 || track.terrain(x, z) < 1 * (track.sea ? 1 : -999)) continue;
      put('fan', x, z, { r: Math.atan2(track.x[i] - x, track.z[i] - z), s: rng.range(0.92, 1.08) });
    }
  };
  for (const n of track.notes) {
    if (n.type === 'corner' && n.grade <= 3 && rng.chance(0.6)) crowd(n.apex, n.dir === 'left' ? 1 : -1, rng.int(4, 9));
    if (n.type === 'jump') crowd(n.apex + 5, rng.chance(0.5) ? 1 : -1, rng.int(6, 11));
    // Chevron boards on the outside of the tightest corners.
    if (n.type === 'corner' && n.grade <= 2) {
      const side = n.dir === 'left' ? 1 : -1;
      const step = Math.max(3, Math.round((n.end - n.start) / 4));
      for (let i = n.start + 2; i <= n.end - 1; i += step) {
        const d = hw + 2.1;
        const x = track.x[i] - Math.cos(track.h[i]) * d * side;
        const z = track.z[i] + Math.sin(track.h[i]) * d * side;
        if (track.roadDistance(x, z) < hw + 1.8) continue;
        put('chevron', x, z, { r: track.h[i] + Math.PI, flip: n.dir === 'left' });
      }
    }
  }
  if (track.sea) {
    for (const f of [0.3, 0.78]) {
      const i = Math.round(track.n * f);
      const x = track.middle(track.z[i]) + track.seaSide * 74;
      const z = track.z[i];
      if (track.roadDistance(x, z) > 24) {
        put('lighthouse', x, z, { y: Math.max(0.2, track.terrain(x, z)) });
        track.addCollider(x, z, 5, 'rock');
      }
    }
  }
  for (const side of [1, -1]) {
    crowd(track.startIdx + 5, side, 12);
    crowd(track.finishIdx + 2, side, 16);
  }
}
