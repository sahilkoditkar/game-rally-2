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
  return driveOn(pad, speed, ...plan);
}
function driveOn(ground, speed, ...plan) {
  const car = new Car(ground);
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

const surfaces = { gravel: pad, snow: { ...pad, surfaceGrip: 0.8, slide: 1.35 }, tarmac: { ...pad, surfaceGrip: 1.16, slide: 0.65 } };
const pull = [0.4, { steer: 1, hand: true }];
const angle = (car) => -car.slip; // positive while the nose points into a right-hander

test('a slide is the driver\'s to balance', () => {
  const after = (secs, o) => angle(drive(22, pull, [0.3, { steer: 1, throttle: 1 }], [secs, o]).car);
  const start = after(0, {});
  assert.ok(start > 0.35, `the handbrake starts it: ${start}`);
  assert.ok(after(0.5, { steer: 1, throttle: 1 }) > start + 0.15, 'steering in opens the angle');
  assert.ok(after(0.4, { steer: -1, throttle: 1 }) < start / 2, 'opposite lock closes it');
  assert.ok(after(1, { throttle: 1 }) > 0.25, 'on the power, it does not catch itself');
  assert.ok(Math.abs(after(1.5, {})) < 0.08, 'coming off the power ends it');
  assert.ok(after(2, { steer: 1, throttle: 1 }) < 1.4, 'and even then it is not a full spin');
});

test('the front wheels never turn against the driver', () => {
  for (const ground of Object.values(surfaces)) {
    for (const steer of [-1, -0.5, 0.5, 1]) {
      const car = new Car(ground);
      car.place(8, 0, 26);
      for (let i = 0; i < 4 / STEP; i++) {
        const t = i * STEP;
        car.step(STEP, { steer, throttle: t < 2.6 ? 1 : 0, brake: t > 3 ? 1 : 0, hand: t > 1.4 && t < 1.8 });
        if (t > 0.3 && car.speed > 4) assert.ok(car.lock * steer > -0.02, `${t.toFixed(2)} s: steering ${steer}, wheels at ${car.lock}`);
      }
    }
    // Hands off in a slide: straight ahead, not opposite lock.
    const car = driveOn(ground, 22, pull, [0.3, { steer: 1, throttle: 1 }], [0.3, { throttle: 1 }]).car;
    assert.ok(Math.abs(car.lock) < 0.03, `hands off: wheels at ${car.lock}`);
  }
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

const course = (car) => -(car.h - car.slip); // the way it travels, positive to the right

for (const [name, ground] of Object.entries(surfaces)) {
  test(`braking into a corner turns the car more, never less, on ${name}`, () => {
    for (const v of [15, 20, 25, 30]) {
      for (const before of [[0.4, {}], [0.6, { steer: 1, throttle: 0.7 }]]) {
        const turned = (o) => course(driveOn(ground, v, before, [0.7, { steer: 1, ...o }]).car);
        const coast = turned({ throttle: 0.2 });
        for (const brake of [0.5, 1]) assert.ok(turned({ brake }) > coast * 0.99, `${v} m/s, brake ${brake}: ${turned({ brake })} against ${coast}`);
        const { car, slip } = driveOn(ground, v, before, [0.7, { steer: 1, brake: 1 }]);
        assert.ok(-car.yaw > 0.3, `${v} m/s: the nose stopped turning, ${-car.yaw}`);
        assert.ok(slip < 0.5, `${v} m/s: the tail came round, ${slip}`);
      }
    }
  });

  test(`the nose does not stall part way round a long corner on ${name}`, () => {
    for (const v of [16, 25, 33]) {
      const { car } = driveOn(ground, v, [0.5, { steer: 1, throttle: 0.6 }]);
      const inp = { steer: 1, throttle: 0.6, brake: 0, hand: false };
      for (let i = 0; i < 2 / STEP; i++) {
        car.step(STEP, inp);
        const line = car.ay / car.speed;
        assert.ok(-car.yaw > line * 0.72, `${v} m/s after ${(0.5 + i * STEP).toFixed(2)} s: ${-car.yaw} against ${line}`);
      }
    }
  });
}
