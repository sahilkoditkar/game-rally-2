// Records a run ten times a second and plays it back as a see-through car.
//
// Each frame is 12 bytes: position change in centimetres (3 x int16), heading
// (int16), pitch and roll (int8), penalty seconds (uint16). The first frame
// stores its start position in the header.

import { SPACING } from './track.js';
import { STEP } from './car.js';
import { lerp, wrapAngle, clamp } from './util.js';

const RATE = 10;
export const TICKS_PER_FRAME = Math.round(1 / STEP / RATE);
const FRAME = 12;
const HEAD = 24;
const VERSION = 1;
const KEY = (id) => `rook-rally-ghost-${id}`;

export class GhostRecorder {
  constructor() {
    this.frames = [];
  }
  /** Call once per race step, with the step count. */
  step(car, rules) {
    if (rules.ticks % TICKS_PER_FRAME) return;
    this.push(car, rules);
  }
  push(car, rules) {
    this.frames.push([car.x, car.y, car.z, car.h, car.pitch, car.roll, rules.penalty]);
  }
  encode(total) {
    const { frames } = this;
    if (!frames.length) return null;
    const buf = new ArrayBuffer(HEAD + frames.length * FRAME);
    const v = new DataView(buf);
    v.setUint16(0, VERSION);
    v.setUint16(2, frames.length);
    v.setFloat32(4, total);
    const cm = frames[0].slice(0, 3).map((n) => Math.round(n * 100));
    cm.forEach((n, i) => v.setInt32(8 + i * 4, n));
    const at = cm.slice();
    frames.forEach((f, i) => {
      const o = HEAD + i * FRAME;
      for (let a = 0; a < 3; a++) {
        // Change since the last stored position, so rounding never adds up.
        const d = clamp(Math.round(f[a] * 100) - at[a], -32768, 32767);
        at[a] += d;
        v.setInt16(o + a * 2, d);
      }
      v.setInt16(o + 6, Math.round((wrapAngle(f[3]) / Math.PI) * 32767));
      v.setInt8(o + 8, clamp(Math.round(f[4] * 100), -127, 127));
      v.setInt8(o + 9, clamp(Math.round(f[5] * 100), -127, 127));
      v.setUint16(o + 10, clamp(f[6], 0, 65535));
    });
    let s = '';
    for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
    return btoa(s);
  }
}

export class Ghost {
  constructor(text, track) {
    const raw = atob(text);
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const v = new DataView(bytes.buffer);
    if (v.getUint16(0) !== VERSION) throw new Error('unknown ghost format');
    const n = (this.n = v.getUint16(2));
    this.total = v.getFloat32(4);
    const at = [v.getInt32(8), v.getInt32(12), v.getInt32(16)];
    this.f = [];
    for (let i = 0; i < n; i++) {
      const o = HEAD + i * FRAME;
      for (let a = 0; a < 3; a++) at[a] += v.getInt16(o + a * 2);
      this.f.push({
        x: at[0] / 100, y: at[1] / 100, z: at[2] / 100, h: (v.getInt16(o + 6) / 32767) * Math.PI,
        pitch: v.getInt8(o + 8) / 100, roll: v.getInt8(o + 9) / 100, pen: v.getUint16(o + 10),
      });
    }
    this.out = {};
    if (track) this.index(track);
  }

  /** Note when the ghost first reached each road sample, for the live gap. */
  index(track) {
    this.reached = new Float64Array(track.n).fill(NaN);
    let far = track.startIdx;
    let prev = null;
    for (let i = 0; i < this.n; i++) {
      const f = this.f[i];
      const s = track.nearest(f.x, f.z);
      if (s < 0) continue;
      const pos = s + ((f.x - track.x[s]) * Math.sin(track.h[s]) + (f.z - track.z[s]) * Math.cos(track.h[s])) / SPACING;
      const t = i / RATE + f.pen;
      if (prev && pos > prev.pos && pos < prev.pos + 80) {
        for (let k = Math.max(far, Math.ceil(prev.pos)); k <= pos && k < track.n; k++) {
          this.reached[k] = lerp(prev.t, t, (k - prev.pos) / (pos - prev.pos));
          far = k + 1;
        }
      }
      if (!prev || pos > prev.pos) prev = { pos, t };
      else prev.t = t;
    }
    let last = 0;
    for (let k = 0; k < track.n; k++) {
      if (Number.isNaN(this.reached[k])) this.reached[k] = last;
      else last = this.reached[k];
    }
  }

  /** How far ahead (−) or behind (+) the ghost you are, in seconds. */
  gap(idx, time) {
    return time - this.reached[clamp(Math.round(idx), 0, this.reached.length - 1)];
  }

  /** Where the ghost is at a race time; null once it has gone. */
  at(time) {
    const p = time * RATE;
    const i = Math.floor(p);
    if (i >= this.n - 1) return null;
    const a = this.f[Math.max(0, i)];
    const b = this.f[Math.max(0, i) + 1];
    const t = clamp(p - i, 0, 1);
    const jump = Math.abs(a.x - b.x) + Math.abs(a.z - b.z) > 9; // a reset
    const u = jump ? (t < 0.5 ? 0 : 1) : t;
    for (const k of ['x', 'y', 'z', 'pitch', 'roll']) this.out[k] = lerp(a[k], b[k], u);
    this.out.h = a.h + wrapAngle(b.h - a.h) * u;
    return this.out;
  }
}

export function saveGhost(stage, text) {
  if (!text) return;
  try {
    // Yesterday's daily will never be driven again.
    if (stage.daily) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k?.startsWith(KEY('daily-')) && k !== KEY(stage.id)) localStorage.removeItem(k);
      }
    }
    localStorage.setItem(KEY(stage.id), text);
  } catch {
    // Storage is full or blocked: play on without a ghost.
  }
}

export function loadGhost(track) {
  try {
    const text = localStorage.getItem(KEY(track.stage.id));
    return text ? new Ghost(text, track) : null;
  } catch {
    return null;
  }
}

export function wipeGhosts() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(KEY(''))) localStorage.removeItem(k);
    }
  } catch {
    // Nothing to clear.
  }
}
