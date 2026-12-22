// The Rook's behaviour: arcade physics, upgrades and the built-in driver.
// The model you see is in carmodel.js.

import { clamp, clamp01, lerp, wrapAngle } from './util.js';
import { GRAVITY, SPACING } from './track.js';

export const STEP = 1 / 120; // physics always advances by this much

const BASE = {
  accel: 8.6, // m/s2 off the line
  power: 212, // W per kg-ish; accel fades as power / speed
  drag: 0.0031,
  roll: 0.45,
  brake: 13,
  grip: 15, // sideways m/s2 on gravel
  hand: 7.6,
  minRadius: 6.2,
};

// Upgrade levels. Level 0 is all ones, so an untouched car drives exactly as
// the par times expect.
export const TUNE = {
  engine: [
    { power: 1, accel: 1 },
    { power: 1.09, accel: 1.05 },
    { power: 1.18, accel: 1.1 },
    { power: 1.28, accel: 1.16 },
  ],
  tyres: [
    { grip: 1, rough: 1 },
    { grip: 1.04, rough: 0.95 },
    { grip: 1.08, rough: 0.9 },
    { grip: 1.125, rough: 0.85 },
  ],
  brakes: [
    { brake: 1, hand: 1 },
    { brake: 1.1, hand: 1.06 },
    { brake: 1.2, hand: 1.12 },
    { brake: 1.32, hand: 1.18 },
  ],
  suspension: [
    { bumps: 1, jolt: 1, damping: 1 },
    { bumps: 0.82, jolt: 0.75, damping: 1.1 },
    { bumps: 0.66, jolt: 0.52, damping: 1.2 },
    { bumps: 0.5, jolt: 0.32, damping: 1.32 },
  ],
};
export const STOCK = { engine: 0, tyres: 0, brakes: 0, suspension: 0 };

export function tuneFor(levels = STOCK) {
  const out = {};
  for (const part in TUNE) Object.assign(out, TUNE[part][levels[part] ?? 0]);
  return out;
}

const GEAR_TOP = [12.5, 20, 28, 36, 48];
const DROOP = 0.12; // how far the wheels reach down before they leave the ground
const TRAVEL = 0.3; // how far the springs compress before they bottom out
const SPRING = GRAVITY / DROOP;

export const NO_INPUT = { steer: 0, throttle: 0, brake: 0, hand: false };

export class Car {
  constructor(track, levels) {
    this.track = track;
    this.ground = { y: 0, sx: 0, sz: 0, idx: 0, lat: 0, rough: 0, hw: track.hw };
    this.setLevels(levels);
    this.events = [];
    this.prev = {};
    this.place(track.startIdx - 2);
  }

  setLevels(levels = STOCK) {
    this.levels = { ...STOCK, ...levels };
    this.tune = tuneFor(this.levels);
  }

  /** Put the car on the road at a sample, pointing along it. */
  place(idx, lat = 0, speed = 0) {
    const t = this.track;
    idx = clamp(Math.round(idx), 0, t.n - 1);
    this.h = t.h[idx];
    this.x = t.x[idx] - Math.cos(this.h) * lat;
    this.z = t.z[idx] + Math.sin(this.h) * lat;
    t.sample(this.x, this.z, this.ground);
    this.y = this.ground.y;
    this.vx = Math.sin(this.h) * speed;
    this.vz = Math.cos(this.h) * speed;
    this.vy = this.ground.sx * this.vx + this.ground.sz * this.vz;
    this.yaw = 0; // rad/s, positive to the left
    this.steer = 0;
    this.drift = 0;
    this.liftWindow = 0;
    this.lastThrottle = 0;
    this.slip = 0;
    this.load = 1;
    this.air = false;
    this.airTime = 0;
    this.airDist = 0;
    this.scrub = 0; // short loss of grip after a heavy landing
    this.gear = 0;
    this.rpm = 0.15;
    this.speed = speed;
    this.vf = speed;
    this.idx = idx;
    this.throttle = 0;
    this.braking = 0;
    this.hand = false;
    this.pitch = Math.atan(this.ground.sx * Math.sin(this.h) + this.ground.sz * Math.cos(this.h));
    this.roll = 0;
    this.bodyRoll = 0;
    this.bodyPitch = 0;
    this.wheelSpin = 0;
    this.shake = 0;
    this.keepPrev();
  }

  keepPrev() {
    const p = this.prev;
    p.x = this.x;
    p.y = this.y;
    p.z = this.z;
    p.h = this.h;
    p.pitch = this.pitch;
    p.roll = this.roll;
    p.bodyRoll = this.bodyRoll;
    p.bodyPitch = this.bodyPitch;
    p.wheelSpin = this.wheelSpin;
    p.steer = this.steer;
  }

  /** One fixed step. Same inputs, same track, same result. */
  step(dt, input) {
    this.keepPrev();
    const { track, tune, ground } = this;

    // Steering takes a moment to move and comes back faster than it goes.
    const want = clamp(input.steer, -1, 1);
    const rate = Math.abs(want) < Math.abs(this.steer) || want * this.steer < 0 ? 8.5 : 5.2;
    this.steer += clamp(want - this.steer, -rate * dt, rate * dt);
    const throttle = clamp01(input.throttle);
    const brake = clamp01(input.brake);
    const hand = !!input.hand;
    this.throttle = throttle;
    this.hand = hand;

    const sh = Math.sin(this.h);
    const ch = Math.cos(this.h);
    let vf = this.vx * sh + this.vz * ch;
    let vr = -this.vx * ch + this.vz * sh; // sideways, positive to the right
    const speed = Math.hypot(vf, vr);
    const rough = ground.rough;

    // ---- springs: they carry the car, let go over crests and catch landings
    const slopeV = ground.sx * this.vx + ground.sz * this.vz;
    const gap = this.y - ground.y;
    let lift = 0;
    if (gap < DROOP) lift = Math.max(0, GRAVITY - gap * SPRING - 12.5 * tune.damping * (this.vy - slopeV));
    const wasAir = this.air;
    this.load = clamp(lift / GRAVITY, 0, 1.25);
    this.air = gap > DROOP;
    if (this.air) {
      this.airTime += dt;
      this.airDist += speed * dt;
    } else if (wasAir) {
      const hit = slopeV - this.vy;
      if (this.airTime > 0.16) {
        const jolt = clamp01((hit - 1.2) / 8) * tune.jolt;
        vf *= 1 - 0.14 * jolt;
        vr *= 1 - 0.1 * jolt;
        this.scrub = Math.max(this.scrub, jolt * 0.5);
        this.shake = Math.max(this.shake, jolt);
        this.events.push({ type: 'land', power: clamp01(hit / 8), time: this.airTime, dist: this.airDist });
      }
      this.airTime = 0;
      this.airDist = 0;
    }
    this.vy += (lift - GRAVITY) * dt;
    this.scrub = Math.max(0, this.scrub - dt);
    this.shake = Math.max(0, this.shake - dt * 2.4);

    // ---- grip available right now
    const load = Math.min(1, this.load);
    const grip = BASE.grip * tune.grip * track.surfaceGrip * load * (1 - 0.26 * rough * tune.rough) * (1 - 0.5 * clamp01(this.scrub * 2));

    // ---- drifting only ever starts from the driver: handbrake, or a lift mid-turn
    if (this.lastThrottle > 0.5 && throttle < 0.12 && !this.air) this.liftWindow = 0.3;
    else this.liftWindow = Math.max(0, this.liftWindow - dt);
    this.lastThrottle = throttle;
    if (hand && speed > 4) this.drift = Math.min(1, this.drift + dt * 7);
    else if (this.liftWindow > 0 && throttle < 0.12 && Math.abs(this.steer) > 0.55 && speed > 11) this.drift = Math.min(0.8, this.drift + dt * 5);
    else {
      // Holding the throttle with the tail out keeps the slide alive for longer.
      const held = throttle > 0.4 && Math.abs(this.slip) > 0.16 && Math.abs(this.steer) > 0.15;
      this.drift = Math.max(0, this.drift - dt * (held ? 0.55 : 1.9));
    }
    const drift = this.drift;

    // ---- drive and brakes
    let push = 0;
    let braking = 0;
    if (throttle > 0) push += Math.min(BASE.accel * tune.accel, (BASE.power * tune.power) / Math.max(6, vf)) * throttle;
    else if (vf > 0.3) push -= 0.9;
    if (brake > 0) {
      if (vf > 0.6) braking = BASE.brake * tune.brake * brake;
      else if (vf > -7) push -= 5 * brake;
    }
    if (hand) braking += BASE.hand * tune.hand * 0.62;
    push = clamp(push, -grip, grip);
    const stop = Math.min(braking, grip * 1.05 * (0.5 + 0.5 * tune.brake));
    this.braking = brake > 0 && vf > 0.6 ? brake : 0;

    // Whatever the tyres spend on speed is not there for turning.
    const spend = clamp01((Math.abs(push) * 0.6 + stop) / Math.max(1, grip * 1.1));
    const side = grip * Math.sqrt(1 - 0.72 * spend * spend) * (1 - 0.44 * drift);

    // ---- turning
    const vAbs = Math.max(Math.abs(vf), 0.01);
    let turn = Math.min(vAbs / BASE.minRadius, (grip * 1.13) / Math.max(4, vAbs) + 0.06);
    turn *= 1 + 0.6 * drift + (hand ? 0.3 : 0);
    turn = Math.min(turn, 2.5);
    const target = -this.steer * turn * (vf < -0.3 ? -1 : 1);
    const slip = speed > 1.5 && vf > 0 ? Math.atan2(vr, vAbs) : 0;
    this.slip = slip;
    if (load > 0) {
      this.yaw += (target - this.yaw) * Math.min(1, lerp(9, 5.5, drift) * load * dt);
      // The nose follows the direction of travel; much less so in a slide.
      const rollOn = clamp01(speed / 8) * load;
      this.yaw -= slip * lerp(13, 3.2, drift) * rollOn * dt;
      // Past a useful angle, push back hard so a slide does not become a spin.
      const over = Math.abs(slip) - lerp(0.3, 0.82, drift);
      if (over > 0) {
        this.yaw -= Math.sign(slip) * over * 34 * rollOn * dt;
        if (this.yaw * slip > 0) this.yaw *= 1 - Math.min(1, 5 * over * dt * 4);
      }
      if (speed < 0.6) this.yaw *= 1 - Math.min(1, 10 * dt);
    } else this.yaw *= 1 - 0.5 * dt;

    // ---- add it all up along the car and across it
    const slopeF = ground.sx * sh + ground.sz * ch;
    const slopeR = -ground.sx * ch + ground.sz * sh;
    let af = push - 8 * slopeF * load;
    vf += af * dt;
    const resist =
      stop +
      BASE.drag * vf * vf +
      (BASE.roll * track.surfaceDrag + rough * tune.rough * (2.6 + 0.11 * Math.abs(vf))) * load;
    vf -= Math.sign(vf) * Math.min(Math.abs(vf), resist * dt);
    vr -= 6 * slopeR * load * (rough * 0.7 + 0.1) * dt;
    vr += clamp(-vr * 11, -side, side) * dt;

    this.h += this.yaw * dt;
    this.vx = vf * sh - vr * ch;
    this.vz = vf * ch + vr * sh;

    // Rough ground shakes the car about. The bumps are fixed to the land, so
    // the same line always gets the same ride.
    if (rough > 0.05 && load > 0 && speed > 2) {
      const b = Math.sin(this.x * 2.1 + this.z * 0.7) * Math.sin(this.z * 2.7 - this.x * 0.9);
      const hitBy = rough * tune.bumps * Math.min(1, speed / 18);
      this.vy += b * hitBy * 15 * dt;
      this.yaw += Math.sin(this.x * 1.3 - this.z * 1.7) * hitBy * 3 * dt;
      this.shake = Math.max(this.shake, hitBy * 0.32);
    }

    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.y += this.vy * dt;

    this.collide(dt);
    track.sample(this.x, this.z, ground);
    if (this.y < ground.y - TRAVEL) {
      this.y = ground.y - TRAVEL;
      this.vy = Math.max(this.vy, ground.sx * this.vx + ground.sz * this.vz);
    }
    // Progress only follows the road the car is really on; cutting across to
    // another part of the stage counts, but the gates in between are missed.
    if (ground.idx >= 0 && (Math.abs(ground.idx - this.idx) < 12 || Math.abs(ground.lat) < ground.hw + 3)) this.idx = ground.idx;

    this.speed = Math.hypot(this.vx, this.vz);
    this.vf = vf;
    this.pose(dt, af - (vf > 0 ? stop : -stop), drift);
    this.gearbox(dt, vf, throttle);
  }

  /** How the body sits: for looks only, nothing here feeds back into driving. */
  pose(dt, along, drift) {
    const { ground } = this;
    const sh = Math.sin(this.h);
    const ch = Math.cos(this.h);
    if (!this.air) {
      const p = Math.atan(ground.sx * sh + ground.sz * ch);
      const r = Math.atan(-ground.sx * ch + ground.sz * sh);
      const f = Math.min(1, 16 * dt);
      this.pitch += (p - this.pitch) * f;
      this.roll += (r - this.roll) * f;
    } else {
      this.pitch += (-0.13 - this.pitch) * Math.min(1, 1.1 * dt);
      this.roll *= 1 - Math.min(1, 1.2 * dt);
    }
    const lean = clamp(-this.yaw * this.vf * 0.0062, -0.12, 0.12) * (1 - 0.3 * drift);
    this.bodyRoll += (lean - this.bodyRoll) * Math.min(1, 9 * dt);
    this.bodyPitch += (clamp(along * 0.0058, -0.075, 0.06) - this.bodyPitch) * Math.min(1, 8 * dt);
    this.wheelSpin += (this.hand ? 0 : this.vf) * dt * 3;
  }

  gearbox(dt, vf, throttle) {
    const v = Math.abs(vf);
    if (this.gear < GEAR_TOP.length - 1 && v > GEAR_TOP[this.gear] * 0.96) {
      this.gear++;
      this.events.push({ type: 'shift', up: true });
    } else if (this.gear > 0 && v < GEAR_TOP[this.gear - 1] * 0.74) {
      this.gear--;
      this.events.push({ type: 'shift', up: false });
    }
    let rpm = 0.16 + (0.84 * v) / GEAR_TOP[this.gear];
    if (v < 4) rpm = Math.max(rpm, 0.16 + 0.5 * throttle);
    if (this.air) rpm += 0.18 * throttle;
    this.rpm += (Math.min(1.06, rpm) - this.rpm) * Math.min(1, 14 * dt);
  }

  collide() {
    for (const end of [1.05, -1.05]) {
      const cx = this.x + Math.sin(this.h) * end;
      const cz = this.z + Math.cos(this.h) * end;
      const list = this.track.collidersAt(cx, cz);
      if (!list) continue;
      for (const c of list) {
        const dx = cx - c.x;
        const dz = cz - c.z;
        const reach = c.r + 0.9;
        const d2 = dx * dx + dz * dz;
        if (d2 >= reach * reach) continue;
        const d = Math.sqrt(d2) || 0.001;
        this.shove(dx / d, dz / d, reach - d, end, c.kind);
      }
    }
  }

  /** Push the car out of something solid along (nx, nz). */
  shove(nx, nz, depth, end, kind) {
    this.x += nx * depth;
    this.z += nz * depth;
    const into = this.vx * nx + this.vz * nz;
    if (into >= 0) return;
    this.vx -= nx * into * 1.28;
    this.vz -= nz * into * 1.28;
    this.vx *= 0.94;
    this.vz *= 0.94;
    // A hit on a corner of the car turns it.
    const sh = Math.sin(this.h);
    const ch = Math.cos(this.h);
    const across = -nx * ch + nz * sh;
    this.yaw = clamp(this.yaw - across * end * Math.min(9, -into) * 0.16, -2.6, 2.6);
    const power = clamp01(-into / 16);
    this.shake = Math.max(this.shake, power);
    if (power > 0.06) this.events.push({ type: 'hit', power, kind });
  }
}

/** Two cars leaning on each other in a duel. */
export function bumpCars(a, b) {
  for (const ea of [1.05, -1.05]) {
    for (const eb of [1.05, -1.05]) {
      const dx = a.x + Math.sin(a.h) * ea - b.x - Math.sin(b.h) * eb;
      const dz = a.z + Math.cos(a.h) * ea - b.z - Math.cos(b.h) * eb;
      const d = Math.hypot(dx, dz);
      if (d >= 1.9 || d < 0.001 || Math.abs(a.y - b.y) > 1.3) continue;
      const nx = dx / d;
      const nz = dz / d;
      const push = (1.9 - d) / 2;
      a.x += nx * push;
      a.z += nz * push;
      b.x -= nx * push;
      b.z -= nz * push;
      const close = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      if (close >= 0) continue;
      const j = close * 0.62;
      a.vx -= nx * j;
      a.vz -= nz * j;
      b.vx += nx * j;
      b.vz += nz * j;
      const power = clamp01(-close / 14);
      if (power > 0.08) a.events.push({ type: 'hit', power, kind: 'car' });
    }
  }
}

// ---------------------------------------------------------- built-in driver

/** The speed the road allows here, looking far enough ahead to brake in time. */
export function safeSpeed(car, pace = 1, reaction = 0.12) {
  const { vmax, n } = car.track;
  const i = clamp(Math.round(car.idx + (car.speed * reaction) / SPACING), 0, n - 1);
  return vmax[i] * pace * Math.sqrt(car.tune.grip);
}

/**
 * Drives the car: aim at a point down the road, slow for what is coming.
 * Used behind the menu, to set par times and to park after the finish.
 */
export function autopilot(car, { pace = 1, stop = false, out = {} } = {}) {
  const t = car.track;
  const ahead = 5 + car.speed * 0.36;
  const i = clamp(car.idx + Math.round(ahead / SPACING), 0, t.n - 1);
  // Clip towards the inside of whatever corner is coming.
  const inside = clamp(-t.k[i] * 60, -1, 1) * (t.hw - 2.3);
  const tx = t.x[i] - Math.cos(t.h[i]) * inside;
  const tz = t.z[i] + Math.sin(t.h[i]) * inside;
  const err = wrapAngle(Math.atan2(tx - car.x, tz - car.z) - car.h);
  out.steer = clamp(-err * 2.9 - car.slip * -0.35, -1, 1);
  out.hand = false;
  if (stop) {
    out.throttle = 0;
    out.brake = car.vf > 0.6 ? 0.75 : 0;
    return out;
  }
  const v = safeSpeed(car, pace);
  // Running wide, or already off: come off the power until it bites.
  const wide = Math.max(0, Math.abs(car.ground.lat) - t.hw + 1.1);
  const over = car.speed - v * (1 - Math.min(0.4, wide * 0.09)) + (Math.abs(err) > 0.5 ? 3 : 0);
  out.brake = over > 0.6 && car.speed > 6 ? clamp01(over * 0.35) : 0;
  // Never lift completely mid-corner: that is how a slide starts.
  out.throttle = over > 0.6 && car.speed > 6 ? 0.2 : over > -0.8 && car.speed > 6 ? 0.5 : 1;
  return out;
}
