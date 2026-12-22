// The rules of a run: the clock, the gates, penalties and the watchdog.

import { SPACING } from './track.js';

export const MISS_PENALTY = 5;
export const RESET_PENALTY = 2;

const OFF_COURSE = 34; // metres from the road edge before the watchdog steps in
const LOST_TIME = 0.8; // seconds it waits first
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

    if (this.px !== null) {
      while (this.nextGate < track.gates.length) {
        const gate = track.gates[this.nextGate];
        const cross = crossing(gate, this.px, this.pz, car.x, car.z);
        if (cross && Math.abs(cross.lat) <= gate.half) {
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
