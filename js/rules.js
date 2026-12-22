// The rules of a run: the clock, the gates, penalties and the watchdog.

import { SPACING } from './track.js';

export const MISS_PENALTY = 5;
export const RESET_PENALTY = 2;

const OFF_COURSE = 34; // metres from the road edge before the watchdog steps in
const LOST_TIME = 0.8; // seconds it waits first
const CAR_LONG = 2; // half the car's length and width, metres
const CAR_WIDE = 0.88;
const PASS_MARGIN = 5; // samples past a gate before it counts as missed

export class RunRules {
  constructor(track) {
    this.track = track;
    this.gateState = new Uint8Array(track.gates.length); // 0 ahead, 1 passed, 2 missed
    this.nextGate = 0;
    this.ticks = 0;
    this.raw = 0;
    this.missed = 0;
    this.passed = 0;
    this.resets = 0;
    this.hits = 0;
    this.lost = 0;
    this.dropped = -1; // a gate the car was put down beyond, so it cannot claim it
    this.finished = false;
    this.px = null;
    this.pz = null;
  }

  get penalty() {
    return this.missed * MISS_PENALTY + this.resets * RESET_PENALTY;
  }
  /** The time that counts, everywhere. */
  get total() {
    return this.raw + this.penalty;
  }
  get clean() {
    return this.missed === 0 && this.resets === 0;
  }

  /** Forget the last position so a teleport is not read as driving. */
  forget() {
    this.px = this.pz = null;
    this.lost = 0;
  }

  addReset() {
    if (!this.finished) this.resets++;
    this.forget();
  }

  /**
   * Advance by one physics step. Returns a list of events:
   * {type:'gate'|'miss'|'finish'|'lost', gate?, why?}
   */
  step(car, dt) {
    const events = [];
    if (this.finished) return events;
    const { track } = this;
    this.ticks++;
    this.raw = this.ticks * dt;

    if (this.px === null) {
      const gate = track.gates[this.nextGate];
      this.dropped = gate && ahead(gate, car) >= 0 ? this.nextGate : -1;
    } else {
      while (this.nextGate < track.gates.length) {
        const gate = track.gates[this.nextGate];
        if (this.nextGate !== this.dropped && between(gate, car)) {
          this.gateState[this.nextGate++] = 1;
          this.passed++;
          events.push({ type: 'gate', gate });
        } else if (car.idx > gate.idx + PASS_MARGIN) {
          this.gateState[this.nextGate++] = 2;
          this.missed++;
          events.push({ type: 'miss', gate });
        } else break;
      }
      const line = crossing(track.finish, this.px, this.pz, car.x, car.z);
      if ((line && Math.abs(line.lat) < 30) || car.idx > track.finishIdx + 3) {
        // Any gate still open when the car crosses the line was skipped.
        while (this.nextGate < track.gates.length) {
          events.push({ type: 'miss', gate: track.gates[this.nextGate] });
          this.gateState[this.nextGate++] = 2;
          this.missed++;
        }
        // Time the crossing inside the step, so results are not rounded to it.
        if (line) this.raw = (this.ticks - 1 + line.t) * dt;
        this.finished = true;
        events.push({ type: 'finish' });
        return events;
      }
    }
    this.px = car.x;
    this.pz = car.z;

    const g = car.ground;
    const drowned = track.sea && car.y < -0.35;
    const strayed = Math.abs(g.lat) - g.hw > OFF_COURSE;
    this.lost = drowned || strayed ? this.lost + dt : 0;
    if (this.lost > (drowned ? 0.45 : LOST_TIME)) {
      this.lost = 0;
      events.push({ type: 'lost', why: drowned ? 'sea' : 'course' });
    }
    return events;
  }
}

/** How far a car's middle is past a gate's line, in metres. */
const ahead = (gate, car) => (car.x - gate.x) * Math.sin(gate.h) + (car.z - gate.z) * Math.cos(gate.h);

/**
 * Is any part of the car between the two posts? Cuts the car's outline along
 * the gate's line and sees whether that slice reaches inside them.
 */
function between(gate, car) {
  const a = ahead(gate, car);
  if (Math.abs(a) > CAR_LONG + CAR_WIDE) return false;
  const lat = -(car.x - gate.x) * Math.cos(gate.h) + (car.z - gate.z) * Math.sin(gate.h);
  const c = Math.cos(car.h - gate.h);
  const s = Math.sin(car.h - gate.h);
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([f, r]) => [a + f * CAR_LONG * c + r * CAR_WIDE * s, lat - f * CAR_LONG * s + r * CAR_WIDE * c]);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < 4; i++) {
    const [a0, l0] = corners[i];
    const [a1, l1] = corners[(i + 1) % 4];
    if (a0 < 0 === a1 < 0) continue;
    const l = l0 + ((l1 - l0) * a0) / (a0 - a1);
    lo = Math.min(lo, l);
    hi = Math.max(hi, l);
  }
  return lo <= gate.half && hi >= -gate.half;
}

/** Where the move p->q crosses a gate's line, going forwards; null if it does not. */
function crossing(gate, px, pz, qx, qz) {
  const fx = Math.sin(gate.h);
  const fz = Math.cos(gate.h);
  const a = (px - gate.x) * fx + (pz - gate.z) * fz;
  const b = (qx - gate.x) * fx + (qz - gate.z) * fz;
  if (a >= 0 || b < 0) return null;
  const t = a / (a - b);
  const x = px + (qx - px) * t - gate.x;
  const z = pz + (qz - pz) * t - gate.z;
  const lat = -x * fz + z * fx;
  if (Math.abs(lat) > 40) return null;
  return { t, lat };
}

/** Distance left to the finish, for the progress strip. */
export function progress(track, idx) {
  return Math.min(1, Math.max(0, (idx - track.startIdx) / (track.finishIdx - track.startIdx)));
}
export const metresToGo = (track, idx) => Math.max(0, (track.finishIdx - idx) * SPACING);
