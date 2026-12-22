// Measures how the car handles on a flat, empty pad: how fast it turns in, how
// it slides and how it comes back. Run it before and after touching car.js.
//   node tools/handling.js [path to another car.js]
import { pathToFileURL } from 'node:url';

const file = process.argv[2] ? pathToFileURL(process.argv[2]).href : '../js/car.js';
const { Car, STEP } = await import(file);

const pad = (grip) => ({
  slide: { 0.8: 1.35, 1.16: 0.65 }[grip] ?? 1,
  n: 1e6, startIdx: 10, hw: 1e3, surfaceGrip: grip, surfaceDrag: 1,
  h: { 8: 0 }, x: { 8: 0 }, z: { 8: 0 },
  collidersAt: () => null,
  sample: (x, z, out) => Object.assign(out, { y: 0, sx: 0, sz: 0, idx: 8, lat: 0, rough: 0, hw: 1e3 }),
});
const inp = (o) => ({ steer: 0, throttle: 0, brake: 0, hand: false, ...o });
const deg = (r) => `${((r * 180) / Math.PI).toFixed(0)}°`;

function drive(speed, plan, grip = 1) {
  const car = new Car(pad(grip));
  car.place(8, 0, speed);
  const log = [];
  let t = 0;
  for (const [secs, input] of plan) {
    for (let i = 0; i < Math.round(secs / STEP); i++) {
      car.step(STEP, typeof input === 'function' ? input(t, car) : inp(input));
      car.events.length = 0;
      t += STEP;
      log.push({ t, yaw: car.yaw, slip: car.slip, speed: car.speed, h: car.h, x: car.x, z: car.z });
    }
  }
  return { car, log };
}
const peak = (log, k) => log.reduce((m, s) => Math.max(m, Math.abs(s[k])), 0);
const settle = (log, k, lim) => {
  let last = 0;
  for (const s of log) if (Math.abs(s[k]) > lim) last = s.t;
  return Math.max(0, last - log[0].t);
};

for (const [name, grip] of [['gravel', 1], ['snow', 0.8], ['tarmac', 1.16]]) {
  console.log(`\n${name}`);
  for (const v of [14, 25, 36]) {
    const { log } = drive(v, [[1.6, { steer: 1, throttle: 0.6 }], [1.4, { throttle: 0.6 }]], grip);
    const on = log.slice(0, Math.round(1.6 / STEP));
    const off = log.slice(on.length);
    const end = on[on.length - 1];
    const quick = on.find((s) => Math.abs(s.yaw) > 0.63 * Math.abs(end.yaw))?.t ?? NaN;
    const over = off.reduce((m, s) => Math.max(m, Math.sign(s.yaw) !== Math.sign(end.yaw) ? Math.abs(s.yaw) : 0), 0);
    console.log(`  turn at ${(v * 3.6).toFixed(0).padStart(3)} km/h: bites in ${quick.toFixed(2)} s, ${(Math.abs(end.yaw * end.speed) / 9.81).toFixed(2)} g, slip ${deg(end.slip)}; let go: straight in ${settle(off, 'yaw', 0.06).toFixed(2)} s, swings back ${deg(over)}/s`);
  }
  for (const v of [18, 30]) {
    const turned = (o) => {
      const { car } = drive(v, [[0.6, { steer: 1, throttle: 0.7 }], [0.7, { steer: 1, ...o }]], grip);
      return deg(-(car.h - car.slip));
    };
    console.log(`  corner at ${(v * 3.6).toFixed(0).padStart(3)} km/h, path turned: power ${turned({ throttle: 0.7 })}, coasting ${turned({ throttle: 0.2 })}, half brake ${turned({ brake: 0.5 })}, full brake ${turned({ brake: 1 })}`);
  }
  const hb = drive(19, [[0.45, { steer: 1, hand: true }], [0.9, { steer: 1, throttle: 1 }], [1.6, { throttle: 1 }]], grip);
  const rel = hb.log.slice(Math.round(1.35 / STEP));
  console.log(`  handbrake turn: angle ${deg(peak(hb.log, 'slip'))}, turned ${deg(rel[0].h)}, leaves at ${(rel[0].speed * 3.6).toFixed(0)} km/h, straight again in ${settle(rel, 'slip', 0.05).toFixed(2)} s`);
  const lift = drive(26, [[0.6, { steer: 1, throttle: 1 }], [0.5, { steer: 1 }], [0.9, { steer: 1, throttle: 1 }], [1.5, { throttle: 1 }]], grip);
  console.log(`  lift-off: angle ${deg(peak(lift.log, 'slip'))}, straight again in ${settle(lift.log.slice(Math.round(2 / STEP)), 'slip', 0.05).toFixed(2)} s`);
  const slide = (o) => {
    const { log } = drive(22, [[0.4, { steer: 1, hand: true }], [0.25, { steer: 1, throttle: 1 }], [1.5, o]], grip);
    return [0.65, 1.15, 1.65, 2.14].map((t) => deg(-log[Math.round(t / STEP)].slip)).join(' ');
  };
  console.log(`  in a slide, angle every half second: steer in ${slide({ steer: 1, throttle: 1 })} | hands off ${slide({ throttle: 1 })} | lift ${slide({})} | opposite lock ${slide({ steer: -1, throttle: 1 })}`);
  // Mashing the keys, with and without the handbrake.
  for (const hand of [false, true]) {
    let worst = 0;
    let spins = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let a = seed * 7919;
      const rnd = () => ((a = (a * 48271) % 2147483647) / 2147483647);
      let cur = inp();
      let next = 0;
      const { log } = drive(30, [[8, (t) => {
        if (t >= next) {
          next = t + 0.15 + rnd() * 0.6;
          cur = inp({ steer: Math.floor(rnd() * 3) - 1, throttle: rnd() < 0.65 ? 1 : 0, brake: rnd() < 0.25 ? 1 : 0, hand: hand && rnd() < 0.25 });
        }
        return cur;
      }]], grip);
      worst = Math.max(worst, peak(log, 'slip'));
      if (log.some((s) => Math.abs(s.slip) > 1.35 && s.speed > 3)) spins++;
    }
    console.log(`  mashing keys${hand ? ' and handbrake' : ''}: worst angle ${deg(worst)}, spins ${spins}/40`);
  }
}
const go = drive(0, [[14, { throttle: 1 }]]).log;
const stop = drive(27.8, [[5, { brake: 1 }]]).log;
console.log(`\n0-100 km/h ${go.find((s) => s.speed > 27.78)?.t.toFixed(1)} s, top ${(go[go.length - 1].speed * 3.6).toFixed(0)} km/h after 14 s, 100-0 in ${stop.find((s) => s.speed < 0.3)?.z.toFixed(0)} m`);
