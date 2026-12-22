import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, Track, dailyStage } from '../js/track.js';
import { Car, STEP, STOCK, TUNE, tuneFor, autopilot } from '../js/car.js';
import { autoAccelerate } from '../js/assist.js';
import { simulate, parTime } from '../js/progress.js';

const tracks = new Map();
const trackFor = (s) => tracks.get(s.id) ?? tracks.set(s.id, new Track(s)).get(s.id);

for (const s of STAGES) {
  test(`${s.id} can be driven cleanly in the standard car`, () => {
    const r = simulate(trackFor(s));
    assert.ok(r.finished);
    assert.equal(r.missed, 0);
    assert.equal(r.resets, 0);
    assert.ok(r.total > 40 && r.total < 200, `${r.total}`);
  });
}

test('two weeks of dailies all finish and give a par', () => {
  for (let d = 1; d <= 14; d++) {
    const s = dailyStage(`2026-03-${String(d).padStart(2, '0')}`);
    const par = parTime(new Track(s));
    assert.ok(par > 30 && par < 250, `${s.id} ${par}`);
  }
});

test('the same inputs always give the same time', () => {
  const t = trackFor(STAGES[7]);
  assert.deepEqual(simulate(t), simulate(t));
});

test('tuning level 0 is exactly the original car, and more tuning is faster', () => {
  const base = tuneFor(STOCK);
  for (const [k, v] of Object.entries(base)) assert.equal(v, 1, k);
  for (const part of Object.keys(TUNE)) assert.ok(part in STOCK);
  const t = trackFor(STAGES[0]);
  const full = simulate(t, { levels: { engine: 3, tyres: 3, brakes: 3, suspension: 3 } });
  assert.ok(full.finished && full.raw < simulate(t).raw);
});

const roll = (inputs, seconds, speed = 24) => {
  const t = trackFor(STAGES[0]);
  const car = new Car(t);
  car.place(t.startIdx, 0, speed);
  let slip = 0;
  for (let i = 0; i < seconds / STEP; i++) {
    car.step(STEP, inputs);
    slip = Math.max(slip, Math.abs(car.slip ?? 0));
  }
  return { car, slip };
};
const inp = (o) => ({ steer: 0, throttle: 0, brake: 0, hand: false, ...o });

test('the handbrake slows the car, and the brakes slow it more', () => {
  const coast = roll(inp({}), 1).car.speed;
  const hand = roll(inp({ hand: true }), 1).car.speed;
  const brake = roll(inp({ brake: 1 }), 1).car.speed;
  assert.ok(hand < coast - 1, `${hand} ${coast}`);
  assert.ok(brake < hand, `${brake} ${hand}`);
});

test('the car stays finite whatever is held down', () => {
  for (const steer of [-1, 1]) for (const hand of [false, true]) for (const throttle of [0, 1]) {
    const { car } = roll(inp({ steer, hand, throttle }), 12, 38);
    for (const k of ['x', 'y', 'z', 'h', 'speed']) assert.ok(Number.isFinite(car[k]), k);
  }
});

test('auto accelerate only touches the pedals, and gets round every stage', () => {
  for (const s of STAGES) {
    const t = trackFor(s);
    const car = new Car(t);
    const raw = {};
    let time = 0;
    for (; car.idx < t.finishIdx && time < 300; time += STEP) {
      const a = autopilot(car, { out: raw });
      const mine = { steer: a.steer, throttle: 0, brake: 0, hand: false };
      const out = autoAccelerate(car, mine);
      assert.equal(out.steer, a.steer);
      assert.equal(out.hand, false);
      car.step(STEP, out);
      car.events.length = 0;
    }
    assert.ok(time < 220, `${s.id} took ${time}`);
  }
});

test('auto accelerate gives way to the brake', () => {
  const car = new Car(trackFor(STAGES[0]));
  assert.deepEqual(autoAccelerate(car, inp({ throttle: 1, brake: 1 })), inp({ brake: 1 }));
});
