// Pace notes, worked out from the shape of the road alone. Nothing here is
// stored per stage, so generated stages such as the daily get notes for free.

import { SPACING } from './track.js';

// Tightest radius (m) that still counts as each grade: 1 is a hairpin, 6 a kink.
const GRADE_RADIUS = [
  [1, 17],
  [2, 26],
  [3, 38],
  [4, 58],
  [5, 90],
  [6, 160],
];
const CORNER_K = 1 / 160;
const MIN_TURN = 0.16; // radians; anything less is not worth calling

export function gradeFor(k) {
  const r = 1 / Math.max(1e-6, Math.abs(k));
  for (const [g, max] of GRADE_RADIUS) if (r < max) return g;
  return 0;
}

/** Split the road into corners: runs of same-sign curvature. */
export function findCorners(track) {
  const { k, n } = track;
  const corners = [];
  let i = 1;
  while (i < n - 1) {
    if (Math.abs(k[i]) < CORNER_K) {
      i++;
      continue;
    }
    const sign = Math.sign(k[i]);
    const start = i;
    let gap = 0;
    let end = i;
    while (i < n - 1 && gap <= 3) {
      if (Math.sign(k[i]) === sign && Math.abs(k[i]) >= CORNER_K) {
        end = i;
        gap = 0;
      } else if (Math.sign(k[i]) !== sign && Math.abs(k[i]) >= CORNER_K) break;
      else gap++;
      i++;
    }
    const c = describe(track, start, end, sign);
    if (c) corners.push(c);
    i = Math.max(i, end + 1);
  }
  return corners;
}

function describe(track, start, end, sign) {
  const { k } = track;
  let turn = 0;
  let peak = 0;
  for (let i = start; i <= end; i++) {
    turn += Math.abs(k[i]) * SPACING;
    peak = Math.max(peak, Math.abs(k[i]));
  }
  if (turn < MIN_TURN) return null;
  // The apex is where half of the turning has been done.
  let half = 0;
  let apex = start;
  for (let i = start; i <= end; i++) {
    half += Math.abs(k[i]) * SPACING;
    if (half >= turn / 2) {
      apex = i;
      break;
    }
  }
  const len = end - start + 1;
  let tag = '';
  if (len >= 9) {
    const cut = Math.floor(len / 2);
    let a = 0;
    let b = 0;
    for (let i = 0; i < cut; i++) {
      a = Math.max(a, Math.abs(k[start + i]));
      b = Math.max(b, Math.abs(k[end - i]));
    }
    if (b > a * 1.35) tag = 'tightens';
    else if (a > b * 1.35) tag = 'opens';
  }
  return {
    type: 'corner',
    start,
    end,
    apex,
    // Positive curvature turns towards +heading, which is the driver's left.
    dir: sign > 0 ? 'left' : 'right',
    grade: gradeFor(peak),
    turn,
    long: len * SPACING > 75,
    tag,
  };
}

/** Crests and jumps: places where the slope falls away under the car. */
export function findCrests(track) {
  const { y, n } = track;
  const found = [];
  const reach = 4;
  for (let i = reach + 2; i < n - reach - 2; i++) {
    // A lip is a kink from one sample to the next; a crest rolls over slowly.
    const kink = y[i] - (y[i - 1] + y[i + 1]) / 2;
    const wide = (2 * y[i] - y[i - reach] - y[i + reach]) / (reach * SPACING);
    const jump = kink > 0.08;
    if (!jump && wide < 0.085) continue;
    const score = jump ? 1 + kink : wide;
    const last = found[found.length - 1];
    if (last && i - last.start < 16) {
      if (score > last.score) Object.assign(last, { start: i, apex: i, end: i, score, type: jump ? 'jump' : 'crest' });
    } else found.push({ type: jump ? 'jump' : 'crest', start: i, apex: i, end: i, score });
  }
  return found;
}

/** Every note for a stage, in driving order. */
export function makeNotes(track) {
  const notes = [...findCorners(track), ...findCrests(track)];
  notes.sort((a, b) => a.start - b.start);
  return notes.filter((n) => n.start > track.startIdx - 5 && n.start < track.finishIdx);
}

export function noteText(n) {
  if (n.type === 'jump') return 'Jump';
  if (n.type === 'crest') return 'Crest';
  const name = n.grade === 1 && n.turn > 1.9 ? `Hairpin ${n.dir}` : `${n.dir === 'left' ? 'Left' : 'Right'} ${n.grade}`;
  return [name, n.long && 'long', n.tag].filter(Boolean).join(' ');
}

/** Follows one car through the notes. */
export class NoteReader {
  constructor(notes) {
    this.notes = notes;
    this.reset(0);
  }
  reset(idx) {
    this.next = 0;
    this.update(idx);
  }
  /** Returns the current note and the one after it, dropping finished ones. */
  update(idx) {
    while (this.next < this.notes.length && this.notes[this.next].end < idx) this.next++;
    return this.upcoming(idx);
  }
  upcoming(idx, count = 3) {
    const out = [];
    for (let i = this.next; i < this.notes.length && out.length < count; i++) {
      const note = this.notes[i];
      out.push({ note, id: i, dist: Math.max(0, (note.start - idx) * SPACING) });
    }
    return out;
  }
}
