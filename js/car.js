// The Rook's behaviour: arcade physics, upgrades and the built-in driver.
// The model you see is in carmodel.js.

import { clamp, clamp01, lerp, wrapAngle } from './util.js';
import { GRAVITY, SPACING } from './track.js';

export const STEP = 1 / 120; // physics always advances by this much

const BASE = {
  accel: 9.4, // m/s2 off the line
  power: 222, // W per kg-ish; accel fades as power / speed
  drag: 0.0031,
  roll: 0.45,
  brake: 13.5,
  grip: 18.2, // sideways m/s2 on gravel with the car's weight evenly spread
};

// The chassis: metres from the middle of the car, and how freely it turns.
const AXLE = 1.28;
const HALF_TRACK = 0.735;
const CG = 0.5; // height of the weight above the road; it is what makes the car lean
const YAW_INERTIA = 1.75; // all three are per unit of mass, m2
const PITCH_INERTIA = 1.25;
const ROLL_INERTIA = 0.42;

// Tyres on a loose surface push hardest when they slide a little.
const PEAK_FRONT = 0.17; // rad of slip at full grip
const PEAK_REAR = 0.37;
const REAR_BITE = 1.09; // spare grip at the back: keeps the car steady on the throttle
const CALM = 5.5; // how firmly the nose settles onto the line of a corner
const MAX_LOCK = 0.62; // rad at the front wheels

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
const DROOP = 0.13; // how far the wheels reach down before they leave the ground
const TRAVEL = 0.24; // how far the springs compress before they meet the stops
const SPRING = GRAVITY / DROOP / 4; // each wheel, per unit of mass
const DAMP = 3.1;
const STOP = 5; // the bump stops, times as stiff again
const SHIFT_TIME = 0.11;
// Left then right, front then back; right is positive, as everywhere else.
const WHEELS = [[AXLE, -HALF_TRACK], [AXLE, HALF_TRACK], [-AXLE, -HALF_TRACK], [-AXLE, HALF_TRACK]];

export const NO_INPUT = { steer: 0, throttle: 0, brake: 0, hand: false };

/** A tyre's push against its slip, where 1 is the best angle. Falls off gently. */
function tyre(s) {
  const a = Math.abs(s);
  const f = a < 1 ? a * (1.5 - 0.5 * a * a) : 1 - 0.1 * clamp01((a - 1) / 2.5);
  return s < 0 ? -f : f;
}
/** What a tyre has left for turning after `used` of its `hold` goes on speed. */
const spare = (used, hold) => Math.sqrt(1 - 0.62 * clamp01(Math.abs(used) / Math.max(0.5, hold)) ** 2);
/** Small bumps, the same every time at the same place. */
const ripple = (x, z) => Math.sin(x * 1.9 + z * 0.7) * Math.sin(z * 1.5 - x * 0.8);
const axleGround = { y: 0, sx: 0, sz: 0, idx: 0, lat: 0, rough: 0, hw: 0 };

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
    const sh = Math.sin(this.h);
    const ch = Math.cos(this.h);
    this.pitch = Math.atan(this.ground.sx * sh + this.ground.sz * ch);
    this.roll = Math.atan(-this.ground.sx * ch + this.ground.sz * sh);
    this.pitchRate = 0;
    this.rollRate = 0;
    this.wheelY = [0, 0, 0, 0]; // each wheel against the body: up is positive
    this.squash = [DROOP, DROOP, DROOP, DROOP];
    this.frontLoad = 1;
    this.rearLoad = 1;
    this.ax = 0; // what the tyres are doing to the car, for its lean
    this.ay = 0;
    this.lock = 0; // rad at the front wheels, positive to the right
    this.spin = 0; // 0..1 how much the driven wheels are slipping
    this.shiftTime = 0;
    this.wheelSpin = 0;
    this.rearSpin = 0;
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
    p.lock = this.lock;
    p.wheelSpin = this.wheelSpin;
    p.rearSpin = this.rearSpin;
    p.wheelY = [...this.wheelY];
  }

  /**
   * One fixed step. Same inputs, same track, same result.
   *
   * Four sprung wheels carry the body, so weight moves to the nose under
   * brakes, to the tail on the power and to the outside in a corner. Each axle
   * then grips by how much weight is on it and how far its tyres are slipping.
   * On top of that sit a few helping hands, marked "Help" below, which keep
   * the car friendly with keys and thumbs.
   */
  step(dt, input) {
    this.keepPrev();
    const { track, tune, ground } = this;

    // Steering takes a moment to move and comes back faster than it goes.
    const want = clamp(input.steer, -1, 1);
    const rate = Math.abs(want) < Math.abs(this.steer) || want * this.steer < 0 ? 14 : 5.8;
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

    this.suspend(dt, sh, ch, speed);
    const front = this.frontLoad;
    const rear = this.rearLoad;
    const load = Math.min(1, (front + rear) / 2);

    // ---- grip each axle has to give right now, sideways or lengthways
    const surface = BASE.grip * tune.grip * track.surfaceGrip * (1 - 0.24 * rough * tune.rough) * (1 - 0.45 * clamp01(this.scrub * 2));
    const holdF = surface * 0.5 * front ** 0.7;
    const holdR = surface * 0.5 * rear ** 0.7;

    // ---- drifting only ever starts from the driver: handbrake, or a lift mid-turn
    if (this.lastThrottle > 0.5 && throttle < 0.12 && brake < 0.1 && !this.air) this.liftWindow = 0.35;
    else this.liftWindow = Math.max(0, this.liftWindow - dt);
    this.lastThrottle = throttle;
    const slide = Math.abs(this.slip);
    if (hand && speed > 4) this.drift = Math.min(1, this.drift + dt * 9);
    else if (this.liftWindow > 0 && throttle < 0.12 && brake < 0.1 && Math.abs(this.steer) > 0.6 && speed > 10) this.drift = Math.min(0.4, this.drift + dt * 2);
    else {
      // A sideways car stays loose until somebody brings it straight. Power
      // keeps the tail light; coming off it lets the tyres find their grip.
      const sideways = clamp01((slide - 0.12) / 0.14);
      this.drift = Math.max(0, this.drift - dt * lerp(2.4, throttle > 0.3 ? 0.05 : 0.5, sideways));
    }
    const drift = this.drift;

    // ---- engine and brakes, shared between the axles
    let drive = 0;
    this.shiftTime = Math.max(0, this.shiftTime - dt);
    if (throttle > 0) {
      const pull = Math.min(BASE.accel * tune.accel, (BASE.power * tune.power) / Math.max(6, vf));
      drive = pull * throttle * (this.shiftTime > 0 ? 0.35 : 1) * (0.94 + 0.12 * Math.sin(Math.min(1, this.rpm) * 2.6));
    } else if (vf > 0.3) drive = -1.3 * clamp01(vf / 6); // engine braking
    let stop = 0;
    if (brake > 0) {
      if (vf > 0.6) stop = BASE.brake * tune.brake * brake * (1 - 0.3 * Math.abs(this.steer));
      else if (vf > -7) drive -= 5 * brake;
    }
    this.braking = brake > 0 && vf > 0.6 ? brake : 0;
    if (hand && drive > 0) drive *= 0.25; // the clutch is in
    // A brake can only pull as hard as the tyres hold; it never locks them.
    // Help: turning comes first. With the wheel turned the brakes ease off, most
    // of all at the back, so there is grip left to follow the corner.
    const turning = Math.abs(this.steer);
    const bias = 0.62 - 0.06 * drift;
    const stopF = Math.min(stop * bias, holdF * lerp(0.94, 0.62, turning) * tune.brake ** 0.4);
    const stopR = Math.min(stop * (1 - bias), holdR * lerp(0.88, 0.4, turning) * tune.brake ** 0.4);
    const trail = this.braking * turning; // braking into a corner
    const pushF = clamp(drive * 0.45, -holdF, holdF);
    const pushR = clamp(drive * 0.55, -holdR, holdR);
    const asked = (Math.abs(drive) / (surface * 0.92)) * (1 + 0.5 * rough);
    this.spin += (clamp01((asked - 0.52) * 1.6) * clamp01(1.3 - speed / 26) * throttle - this.spin) * Math.min(1, 10 * dt);

    // ---- which way each axle is really travelling, against where it points
    const back = vf < -0.4;
    const vLong = Math.max(Math.abs(vf), 3.2);
    const slip = speed > 1.5 && vf > 0 ? Math.atan2(vr, Math.max(vf, 0.01)) : 0;
    this.slip = slip;
    const slipF = Math.atan2(vr - this.yaw * AXLE, vLong);
    const slipR = Math.atan2(vr + this.yaw * AXLE, vLong);

    // Help: with the car in line, full lock is always full grip and never a
    // plough: the wheels turn as far as the tyres can use and no further.
    let ask = this.steer * (0.62 + 0.38 * turning);
    const reach = 0.62 * Math.max(1, track.slide ?? 1);
    if (ask * slip < 0) ask *= 1 - clamp01((slide - reach * 0.5) / (reach * 0.5)) * 0.96;
    let aim = slipF + ask * PEAK_FRONT * 1.02;
    // But they only ever turn the way the driver steers. In a slide they do
    // exactly what the driver does, so catching it is the driver's job.
    // Short of that, in a plain corner, the car still straightens itself.
    const loose = clamp01((slide - 0.13) / 0.13) * clamp01(drift * 2.5);
    if (this.steer * aim < 0) aim *= 1 - Math.min(1, turning * 8);
    const catching = this.steer * slip > 0;
    aim = lerp(aim, this.steer * (catching ? MAX_LOCK : 0.3), loose);
    if (back) aim = this.steer * MAX_LOCK;
    this.lock += (clamp(aim, -MAX_LOCK, MAX_LOCK) - this.lock) * Math.min(1, 38 * dt);
    const alphaF = back ? slipF + this.lock : slipF - this.lock;

    // Braking into a corner bites harder: the reward for slowing down on the way in.
    const bite = 1 + 0.16 * trail;
    const sideF = -tyre(alphaF / PEAK_FRONT) * holdF * bite * spare(pushF - stopF, holdF);
    // The tail has a little grip in hand, and gives it up in a drift.
    // Under brakes the weight leaves it, so it is not let go as light as it might be.
    const holdTail = lerp(holdR, Math.max(holdR, holdF * 0.95), trail) * REAR_BITE * bite * (1 - 0.5 * drift);
    // Help: the tail only goes soft while the driver is turning. Hands off the
    // wheel, it stiffens and the car runs straight.
    const peakRear = lerp(0.2, PEAK_REAR * (track.slide ?? 1), clamp01(Math.abs(this.steer) * 1.5 + drift));
    let sideR = -tyre(slipR / peakRear) * holdTail * spare(pushR - stopR, holdR);
    let locked = 0;
    if (hand && vf > 0) {
      // Locked wheels just scrape along, against whatever way they are going.
      const scrape = holdR * 0.84 * tune.hand;
      locked = scrape * Math.cos(slipR);
      sideR = -scrape * Math.sin(slipR) * 0.85;
    }

    // ---- turn the car
    if (load > 0.02) {
      this.yaw += ((sideR - sideF * Math.cos(this.lock)) * AXLE * dt) / YAW_INERTIA;
      const roll = clamp01(speed / 7) * load;
      // Letting go of the wheel straightens the car: damp what is left of the turn.
      const free = 1 - Math.min(1, Math.abs(this.steer) * 2.5);
      this.yaw *= 1 - Math.min(1, (0.8 + (1 - drift) * (0.9 + 16 * free) + 1.4 * free) * roll * dt);
      // The turn the car is really making. The helps below bring the nose back
      // to this, never to dead ahead, so they cannot take a corner away.
      const path = -this.ay / Math.max(6, speed);
      // Help: settle into the corner in one move, not a swing in and back out.
      this.yaw -= (this.yaw - path) * Math.min(1, CALM * turning * (1 - drift) * roll * dt);
      // A slide is balanced by the driver, by hand. Steering in opens the angle,
      // opposite lock closes it, power pushes the tail out and lifting off
      // brings it back. Left alone on the power it keeps on going round.
      const sliding = hand || vf < 4 ? 0 : loose * roll;
      if (sliding > 0) {
        const dir = -Math.sign(slip); // the way the nose is pointing into it
        const into = this.steer * dir;
        const open = (into > 0 ? into * 0.75 : into * 2.2) + (throttle > 0.3 ? 0.32 * throttle : -0.55) - 0.5 * trail;
        const turn = path - dir * open;
        this.yaw = lerp(this.yaw, turn, Math.min(1, sliding * 11 * dt));
      }
      // Help: braking into a corner tucks the nose in and holds it there.
      const tuck = trail * (1 - sliding);
      if (tuck > 0 && vf > 4 && !hand) this.yaw += tuck * roll * ((-this.steer * 0.2 - slip) * 15 - (this.yaw - path) * 3.4) * dt;
      // Help: past a useful angle, push back hard so a slide is not a spin.
      const over = slide - lerp(0.36 * Math.max(1, track.slide ?? 1), 0.95, clamp01(drift * 1.5));
      if (over > 0) {
        this.yaw -= Math.sign(slip) * over * (hand ? 60 : 34) * roll * dt;
        if ((this.yaw - path) * slip < 0) this.yaw -= (this.yaw - path) * Math.min(1, 14 * over * dt);
      }
      if (speed < 1) this.yaw *= 1 - Math.min(1, 8 * dt);
    } else this.yaw *= 1 - 0.35 * dt;

    // ---- add it all up along the car and across it
    const slopeF = ground.sx * sh + ground.sz * ch;
    const slopeR = -ground.sx * ch + ground.sz * sh;
    const sinL = Math.sin(this.lock);
    vf += (pushF + pushR - 8 * slopeF * load) * dt;
    // The front tyre's sideways push has a part that holds the car back.
    const drag = Math.max(0, sideF * sinL) * 0.35;
    const resist =
      stopF + stopR + locked + drag +
      BASE.drag * vf * vf +
      (BASE.roll * track.surfaceDrag + rough * tune.rough * (2.4 + 0.1 * Math.abs(vf))) * load;
    vf -= Math.sign(vf) * Math.min(Math.abs(vf), resist * dt);
    let side = sideF * Math.cos(this.lock) + sideR;
    if (speed < 2) side -= vr * 5 * (1 - speed / 2) * load; // settle when parked
    vr += (side - 6 * slopeR * load * (rough * 0.6 + 0.1)) * dt;
    this.ax = pushF + pushR - (vf > 0 ? stopF + stopR + locked : -(stopF + stopR));
    this.ay = side;

    this.h += this.yaw * dt;
    this.vx = vf * sh - vr * ch;
    this.vz = vf * ch + vr * sh;

    // Rough ground tugs at the wheel. It is fixed to the land, so the same
    // line always gets the same ride.
    if (rough > 0.05 && load > 0 && speed > 2) {
      const tug = rough * tune.bumps * Math.min(1, speed / 18);
      this.yaw += Math.sin(this.x * 1.3 - this.z * 1.7) * tug * 2.4 * dt;
      this.shake = Math.max(this.shake, tug * 0.26);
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
    this.wheelSpin += vf * dt * 3;
    this.rearSpin += (hand ? 0 : vf + this.spin * 14) * dt * 3;
    this.gearbox(dt, vf, throttle);
  }

  /** Springs, dampers and the lean of the body: one wheel at a time. */
  suspend(dt, sh, ch, speed) {
    const { track, tune, ground } = this;
    const slopeV = ground.sx * this.vx + ground.sz * this.vz;
    let lift = 0;
    let pitchPush = 0;
    let rollPush = 0;
    let frontLift = 0;
    let down = 0;
    const damp = DAMP * tune.damping;
    const sinP = Math.sin(this.pitch);
    const sinR = Math.sin(this.roll);
    const shaky = Math.min(1, speed / 12) * tune.bumps;
    for (let end = 0; end < 2; end++) {
      const f = end ? -AXLE : AXLE;
      const g = track.sample(this.x + sh * f, this.z + ch * f, axleGround);
      const across = -g.sx * ch + g.sz * sh;
      for (let s = 0; s < 2; s++) {
        const w = end * 2 + s;
        const r = WHEELS[w][1];
        const px = this.x + sh * f - ch * r;
        const pz = this.z + ch * f + sh * r;
        const bump = shaky > 0 ? ripple(px, pz) * (0.007 + 0.034 * g.rough) * shaky : 0;
        // How far this wheel is pushed up into the body.
        const up = g.y + across * r + bump - (this.y + f * sinP + r * sinR);
        const squash = up + DROOP;
        let push = 0;
        if (squash > 0) {
          down++;
          push = SPRING * squash + damp * clamp((squash - this.squash[w]) / dt, -6, 6);
          if (squash > TRAVEL) push += SPRING * STOP * (squash - TRAVEL);
          push = clamp(push, 0, GRAVITY * 1.3);
        }
        this.squash[w] = squash;
        this.wheelY[w] = clamp(up, -DROOP * 0.9, TRAVEL * 0.7);
        lift += push;
        if (!end) frontLift += push;
        pitchPush += push * f;
        rollPush += push * r;
      }
    }

    const wasAir = this.air;
    this.air = down === 0;
    if (this.air) {
      this.airTime += dt;
      this.airDist += speed * dt;
    } else if (wasAir) {
      const hit = slopeV - this.vy;
      if (this.airTime > 0.16) {
        const jolt = clamp01((hit - 1.2) / 8) * tune.jolt;
        this.vx *= 1 - 0.09 * jolt;
        this.vz *= 1 - 0.09 * jolt;
        this.scrub = Math.max(this.scrub, jolt * 0.5);
        this.shake = Math.max(this.shake, jolt);
        this.events.push({ type: 'land', power: clamp01(hit / 8), time: this.airTime, dist: this.airDist });
      }
      this.airTime = 0;
      this.airDist = 0;
    }
    this.scrub = Math.max(0, this.scrub - dt);
    this.shake = Math.max(0, this.shake - dt * 2.4);

    this.vy += (lift - GRAVITY) * dt;
    this.load = clamp(lift / GRAVITY, 0, 1.5);
    // Tyres take a moment to feel a change of weight, which also smooths ripples.
    const ease = Math.min(1, 24 * dt);
    this.frontLoad += (clamp((frontLift * 2) / GRAVITY, 0, 1.55) - this.frontLoad) * ease;
    this.rearLoad += (clamp(((lift - frontLift) * 2) / GRAVITY, 0, 1.55) - this.rearLoad) * ease;

    if (down) {
      // Weight up high leans against the tyres down low.
      const slopeR = -ground.sx * ch + ground.sz * sh;
      this.pitchRate += ((pitchPush + this.ax * CG) / PITCH_INERTIA) * dt;
      this.rollRate += ((rollPush + this.ay * CG * 0.85 - (sinR - slopeR) * 26) / ROLL_INERTIA) * dt;
      const settle = 1 - Math.min(1, 1.5 * dt);
      this.pitchRate *= settle;
      this.rollRate *= settle;
    } else {
      // In the air: the nose follows the flight a little, throttle lifts it
      // and the brake drops it, as the spinning wheels would.
      const flight = Math.atan2(this.vy, Math.max(8, speed));
      this.pitchRate += ((flight * 0.7 - 0.03 - this.pitch) * 5 - this.pitchRate * 2.6 + (this.throttle - this.braking * 1.6) * 0.35) * dt;
      this.rollRate += (-this.roll * 7 - this.rollRate * 3) * dt;
    }
    this.pitchRate = clamp(this.pitchRate, -4, 4);
    this.rollRate = clamp(this.rollRate, -4, 4);
    this.pitch = clamp(this.pitch + this.pitchRate * dt, -0.6, 0.6);
    this.roll = clamp(this.roll + this.rollRate * dt, -0.55, 0.55);
  }

  gearbox(dt, vf, throttle) {
    const v = Math.abs(vf);
    if (this.gear < GEAR_TOP.length - 1 && v > GEAR_TOP[this.gear] * 0.96) {
      this.gear++;
      this.shiftTime = SHIFT_TIME;
      this.events.push({ type: 'shift', up: true });
    } else if (this.gear > 0 && v < GEAR_TOP[this.gear - 1] * 0.74) {
      this.gear--;
      this.events.push({ type: 'shift', up: false });
    }
    let rpm = 0.16 + (0.84 * v) / GEAR_TOP[this.gear];
    if (v < 4) rpm = Math.max(rpm, 0.16 + 0.5 * throttle);
    // The engine runs away when the wheels have nothing to push against.
    rpm += (this.air ? 0.2 * throttle : 0.16 * this.spin) * (1 - 0.4 * rpm);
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
    // Bounce a little, and scrape in proportion to how hard the hit was: a
    // glancing blow slides off and carries on, a square one stops the car.
    const sx = this.vx - nx * into;
    const sz = this.vz - nz * into;
    const along = Math.hypot(sx, sz);
    const keep = along > 0.01 ? Math.max(0, 1 - (0.35 * -into) / along) : 0;
    this.vx = sx * keep - nx * into * 0.22;
    this.vz = sz * keep - nz * into * 0.22;
    // A hit on a corner of the car turns it, away from what it hit.
    const sh = Math.sin(this.h);
    const ch = Math.cos(this.h);
    const across = -nx * ch + nz * sh;
    this.yaw = clamp(this.yaw - across * end * Math.min(9, -into) * 0.2, -2.6, 2.6);
    this.rollRate += across * Math.min(6, -into) * 0.12;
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
  const dx = tx - car.x;
  const dz = tz - car.z;
  const err = wrapAngle(Math.atan2(dx, dz) - car.h);
  // Aim along the way the car is travelling, not the way it points: it is
  // usually a little sideways. Then ask the tyres for the arc that gets there.
  const course = wrapAngle(err + car.slip * clamp01(car.speed / 6));
  const arc = (2 * Math.sin(clamp(course, -1.5, 1.5))) / Math.max(4, Math.hypot(dx, dz));
  const need = (arc * car.speed * car.speed) / (BASE.grip * car.tune.grip * t.surfaceGrip);
  const slow = clamp01(1 - car.speed / 9);
  out.steer = clamp(-need * 0.95 - err * 3 * slow + (car.yaw - arc * car.speed) * 0.12, -1, 1);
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
