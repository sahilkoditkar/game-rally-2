// Small maths helpers, seeded randomness and noise. No dependencies.

export const TAU = Math.PI * 2;
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Wrap an angle to -PI..PI. */
export function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  return a < 0 ? a + Math.PI : a - Math.PI;
}

/** Frame-rate independent smoothing factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** mulberry32: tiny seeded generator, returns 0..1. */
export function makeRng(seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.range = (lo, hi) => lo + (hi - lo) * rng();
  rng.int = (lo, hi) => Math.floor(rng.range(lo, hi + 1));
  rng.pick = (list) => list[Math.floor(rng() * list.length)];
  rng.chance = (p) => rng() < p;
  return rng;
}

/** FNV-1a string hash to an unsigned 32-bit seed. */
export function hashString(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

/** Seeded 2D gradient noise, roughly -1..1. */
export function makeNoise(seed) {
  const rng = makeRng(seed);
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256);
  const gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = (i / 256) * TAU;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const noise = (x, y) => {
    const xf = Math.floor(x);
    const yf = Math.floor(y);
    const X = xf & 255;
    const Y = yf & 255;
    const u = x - xf;
    const v = y - yf;
    const fu = u * u * u * (u * (u * 6 - 15) + 10);
    const fv = v * v * v * (v * (v * 6 - 15) + 10);
    const a = perm[perm[X] + Y];
    const b = perm[perm[X + 1] + Y];
    const c = perm[perm[X] + Y + 1];
    const d = perm[perm[X + 1] + Y + 1];
    const n0 = gx[a] * u + gy[a] * v;
    const n1 = gx[b] * (u - 1) + gy[b] * v;
    const n2 = gx[c] * u + gy[c] * (v - 1);
    const n3 = gx[d] * (u - 1) + gy[d] * (v - 1);
    return 1.5 * lerp(lerp(n0, n1, fu), lerp(n2, n3, fu), fv);
  };
  noise.fbm = (x, y, octaves = 4) => {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += noise(x, y) * amp;
      x = x * 2.03 + 17.1;
      y = y * 2.03 - 9.7;
      amp *= 0.5;
    }
    return sum;
  };
  return noise;
}

/** 83.456 -> "1:23.46" */
export function formatTime(t, digits = 2) {
  if (t == null || !isFinite(t)) return '–:––.––';
  const unit = 10 ** digits;
  const whole = Math.round(t * unit);
  const m = Math.floor(whole / (60 * unit));
  const s = (whole - m * 60 * unit) / unit;
  return `${m}:${s.toFixed(digits).padStart(digits ? digits + 3 : 2, '0')}`;
}

export function formatGap(t) {
  const sign = t < 0 ? '−' : '+';
  return sign + Math.abs(t).toFixed(2);
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
