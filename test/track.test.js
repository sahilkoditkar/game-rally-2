import test from 'node:test';
import assert from 'node:assert/strict';
import { STAGES, REGION_IDS, Track, dailyStage, samplePath, samplePeaks, regionStages, SPACING } from '../js/track.js';
import { findCorners, makeNotes } from '../js/notes.js';

test('fifteen stages, three in each of five regions', () => {
  assert.equal(STAGES.length, 15);
  assert.equal(REGION_IDS.length, 5);
  for (const r of REGION_IDS) assert.equal(regionStages(r).length, 3);
  assert.equal(new Set(STAGES.map((s) => s.id)).size, 15);
});

test('road samples are evenly spaced, and ordinary roads always lead forwards', () => {
  for (const s of STAGES) {
    const { line } = (s.region === 'peaks' ? samplePeaks : samplePath)(s);
    for (let i = 1; i < line.length; i++) {
      const d = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      assert.ok(d > SPACING * 0.8 && d < SPACING * 1.2, `${s.id} sample ${i}: ${d}`);
      if (s.region !== 'peaks') assert.ok(line[i][1] > line[i - 1][1], `${s.id} turns back at ${i}`);
    }
  }
});

test('a stage is built the same way every time', () => {
  const a = new Track(STAGES[4]);
  const b = new Track(STAGES[4]);
  assert.deepEqual(a.x, b.x);
  assert.deepEqual(a.y, b.y);
  assert.deepEqual(makeNotes(a), makeNotes(b));
  assert.equal(a.gates.length, b.gates.length);
});

test('one daily per date, and different dates differ', () => {
  assert.deepEqual(dailyStage('2026-01-05'), dailyStage('2026-01-05'));
  assert.notEqual(dailyStage('2026-01-05').seed, dailyStage('2026-01-06').seed);
});

test('pace notes grade corners 1 to 6, in the order they are driven', () => {
  for (const s of STAGES) {
    const c = findCorners(new Track(s));
    assert.ok(c.length > 4, s.id);
    for (const n of c) assert.ok(n.grade >= 1 && n.grade <= 6);
    for (let i = 1; i < c.length; i++) assert.ok(c[i].start >= c[i - 1].start);
  }
});
