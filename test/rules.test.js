import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, Track } from '../js/track.js';
import { STEP } from '../js/car.js';
import { RunRules } from '../js/rules.js';
import { GhostRecorder, Ghost } from '../js/ghost.js';
import { simulate, medalTimes, medalFor, recordRun, medalPoints, save, wipe, MAX_POINTS } from '../js/progress.js';
import { payFor, bank, UPGRADES, upgradeOffer, upgradeStats, buyUpgrade, PARTS, partOffer, takePart } from '../js/economy.js';

const track = new Track(STAGES[0]);

/** Slide a fake car along the road, `side` metres off the middle. */
function slide(side, turn = 0) {
  const rules = new RunRules(track);
  const events = [];
  for (let i = track.startIdx; !rules.finished && i < track.finishIdx + 8; i++) {
    const h = track.h[i];
    const lat = side(i);
    const car = { x: track.x[i] - Math.cos(h) * lat, z: track.z[i] + Math.sin(h) * lat, h: h + turn, y: 5, idx: i, ground: { lat, hw: 4 } };
    events.push(...rules.step(car, STEP));
  }
  return { rules, events };
}

test('through every gate is a clean run', () => {
  const { rules } = slide(() => 0);
  assert.ok(rules.finished && rules.clean);
  assert.equal(rules.passed, track.gates.length);
  assert.equal(rules.total, rules.raw);
});

test('each missed gate adds five seconds and each reset two', () => {
  const g = track.gates[3];
  const { rules, events } = slide((i) => (Math.abs(i - g.idx) < 8 ? g.half + 4 : 0));
  assert.equal(rules.missed, 1);
  assert.equal(events.filter((e) => e.type === 'miss').length, 1);
  assert.ok(Math.abs(rules.total - rules.raw - 5) < 1e-9);
  const r = new RunRules(track);
  r.addReset();
  r.addReset();
  assert.equal(r.total, 4);
});

test('a gate counts if any part of the car goes between the posts', () => {
  const g = track.gates[3];
  const at = (off, turn) => slide((i) => (Math.abs(i - g.idx) < 8 ? off : 0), turn).rules.missed;
  for (const side of [1, -1]) {
    assert.equal(at(side * (g.half + 0.1)), 0, 'half the car');
    assert.equal(at(side * (g.half + 0.75)), 0, 'just a wing');
    assert.equal(at(side * (g.half + 1.2)), 1, 'all of it outside');
    assert.equal(at(side * (g.half + 1.7), Math.PI / 2), 0, 'sideways, with its nose or tail inside');
    assert.equal(at(side * (g.half + 2.4), Math.PI / 2), 1, 'sideways and outside');
  }
});

test('resetting just past a gate does not claim it', () => {
  const g = track.gates[0];
  const rules = new RunRules(track);
  const put = (i, lat) => {
    const h = track.h[i];
    return rules.step({ x: track.x[i] - Math.cos(h) * lat, z: track.z[i] + Math.sin(h) * lat, h, y: 5, idx: i, ground: { lat, hw: 4 } }, STEP);
  };
  for (let i = track.startIdx; i <= g.idx; i++) put(i, 12);
  rules.addReset();
  for (let i = g.idx; i < g.idx + 8; i++) put(i, 0);
  assert.equal(rules.missed, 1);
  assert.equal(rules.passed, 0);
});

test('the watchdog calls a car back when it strays too far', () => {
  const r = new RunRules(track);
  const i = track.startIdx + 10;
  const car = { x: track.x[i], z: track.z[i], y: 5, idx: i, ground: { lat: 60, hw: 4 } };
  let called = false;
  for (let k = 0; k < 2 / STEP && !called; k++) called = r.step(car, STEP).some((e) => e.type === 'lost');
  assert.ok(called);
});

test('a ghost replays the run it recorded, and has no gap to itself', () => {
  const rec = new GhostRecorder();
  const path = [];
  const r = simulate(track, {
    onStep(car, rules) {
      if (!rules.finished) rec.step(car, rules);
      else rec.push(car, rules);
      path.push([car.x, car.z, car.idx, rules.total]);
    },
  });
  const text = rec.encode(r.total);
  assert.ok(text.length < 40000, `${text.length} characters`);
  const ghost = new Ghost(text, track);
  assert.ok(Math.abs(ghost.total - r.total) < 0.01);
  for (let k = 2400; k < path.length - 240; k += 600) {
    const [x, z, idx, t] = path[k];
    // Frames are stored from step 12, one tenth in, so allow that much slip.
    const at = ghost.at(t);
    assert.ok(Math.hypot(at.x - x, at.z - z) < 4.5, `${Math.hypot(at.x - x, at.z - z)} m at ${t}`);
    assert.ok(Math.abs(ghost.gap(idx, t)) < 0.35, `gap ${ghost.gap(idx, t)} at ${t}`);
  }
});

test('medals get harder, and par itself is worth gold', () => {
  const t = medalTimes(100);
  assert.ok(t.bronze > t.silver && t.silver > t.gold && t.gold > t.ace);
  assert.equal(medalFor(100, 100), 'gold');
  assert.equal(medalFor(1000, 100), null);
});

test('only an improvement is kept as the best', () => {
  wipe();
  const s = STAGES[0];
  const first = recordRun(s, 105, 100);
  assert.ok(first.pb && first.previous === null);
  assert.equal(recordRun(s, 120, 100).pb, false);
  assert.equal(save.best[s.id].time, 105);
  recordRun(s, 60, 100);
  assert.equal(medalPoints(), MAX_POINTS / STAGES.length);
  assert.ok(payFor({ result: first, clean: true, stage: s }).length > 0);
});

test('the garage takes the money, and says no without it', () => {
  wipe();
  const id = Object.keys(UPGRADES)[0];
  assert.equal(buyUpgrade(id), false);
  bank([['test', 100000]]);
  const { cost } = upgradeOffer(id);
  assert.ok(buyUpgrade(id));
  assert.equal(save.credits, 100000 - cost);
  assert.equal(save.levels[id], 1);
  // Something in the shop has to be earned with medals, not only money.
  const locked = Object.keys(PARTS).flatMap((slot) => PARTS[slot].items.map((i) => [slot, i.id])).find(([slot, i]) => partOffer(slot, i).locked);
  assert.ok(locked);
  assert.equal(takePart(...locked), false);
  wipe();
});

test('looking at an upgrade says what it changes and costs nothing', () => {
  wipe();
  bank([['test', 5000]]);
  for (const id of Object.keys(UPGRADES)) {
    for (const s of upgradeStats(id)) assert.ok(s.now === 0 && s.next !== 0 && Math.abs(s.next) < Math.abs(s.best), `${id} ${s.name}`);
  }
  assert.equal(save.credits, 5000);
  assert.ok(Object.values(save.levels).every((l) => l === 0));
  wipe();
});
