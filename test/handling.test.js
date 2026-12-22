import test from 'node:test';
import assert from 'node:assert/strict';
import { Car, STEP } from '../js/car.js';

// A flat, empty pad: only the car is being tested.
const pad = {
  n: 1e6, startIdx: 10, hw: 1e3, surfaceGrip: 1, surfaceDrag: 1, slide: 1,
  h: { 8: 0 }, x: { 8: 0 }, z: { 8: 0 },
  collidersAt: () => null,
  sample: (x, z, out) => Object.assign(out, { y: 0, sx: 0, sz: 0, idx: 8, lat: 0, rough: 0, hw: 1e3 }),
};
function drive(speed, ...plan) {
  const car = new Car(pad);
  car.place(8, 0, speed);
  let slip = 0;
  for (const [secs, o] of plan) {
    slip = 0;
    for (let i = 0; i < Math.round(secs / STEP); i++) {
      car.step(STEP, { steer: 0, throttle: 0, brake: 0, hand: false, ...o });
      slip = Math.max(slip, Math.abs(car.slip));
    }
  }
  return { car, slip };
}

test('steering alone never starts a drift, and the car straightens itself', () => {
  assert.ok(drive(28, [2, { steer: 1, throttle: 1 }]).slip < 0.25);
  const { car } = drive(28, [1, { steer: 1, throttle: 0.6 }], [0.8, { throttle: 0.6 }]);
  assert.ok(Math.abs(car.yaw) < 0.06 && Math.abs(car.slip) < 0.05);
});

test('the handbrake swings the tail out and the throttle holds it there', () => {
  const pull = [0.4, { steer: 1, hand: true }];
  assert.ok(drive(20, pull, [0.3, { steer: 1, throttle: 1 }]).slip > 0.4);
  const { car } = drive(22, pull, [2.5, { steer: 1, throttle: 1 }]);
  assert.ok(Math.abs(car.slip) > 0.3 && Math.abs(car.slip) < 0.9, `${car.slip}`);
  const after = drive(22, pull, [1, { steer: 1, throttle: 1 }], [1.2, { throttle: 1 }]).car;
  assert.ok(Math.abs(after.slip) < 0.06, 'letting go of the wheel ends it');
});

test('lifting off mid-corner loosens the tail a little', () => {
  const on = drive(26, [0.6, { steer: 1, throttle: 1 }], [0.6, { steer: 1, throttle: 1 }]).slip;
  const off = drive(26, [0.6, { steer: 1, throttle: 1 }], [0.6, { steer: 1 }]).slip;
  assert.ok(off > on * 1.4, `${off} ${on}`);
});

test('weight moves: nose down on the brakes, up on the power, out in a corner', () => {
  const brake = drive(30, [0.5, { brake: 1 }]).car;
  assert.ok(brake.pitch < -0.02 && brake.frontLoad > 1.1 && brake.rearLoad < 0.9);
  const go = drive(4, [0.5, { throttle: 1 }]).car;
  assert.ok(go.pitch > 0.01 && go.rearLoad > go.frontLoad);
  const right = drive(25, [0.7, { steer: 1, throttle: 0.5 }]).car;
  assert.ok(right.roll > 0.02, `${right.roll}`); // right side up: leaning left
});

test('left and right are mirror images', () => {
  const plan = (s) => drive(24, [0.8, { steer: s, throttle: 1 }], [0.4, { steer: s, hand: true }], [1, { steer: s, throttle: 1 }]).car;
  const [r, l] = [plan(1), plan(-1)];
  // The ripples in the road are not mirrored, so allow for them.
  assert.ok(Math.abs(r.x + l.x) < 0.6 && Math.abs(r.h + l.h) < 0.05, `${r.x} ${l.x} ${r.h} ${l.h}`);
});

test('the car sits still and level when nobody touches it', () => {
  const { car } = drive(0, [4, {}]);
  assert.ok(car.speed < 0.02 && Math.abs(car.pitch) < 0.01 && Math.abs(car.y) < 0.02);
});
