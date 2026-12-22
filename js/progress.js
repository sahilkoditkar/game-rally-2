// Best times, medals and medal points. Saved in local storage.

import { STAGES, REGION_IDS, regionStages } from './track.js';
import { Car, STEP, autopilot } from './car.js';
import { RunRules } from './rules.js';

export const MEDALS = ['bronze', 'silver', 'gold', 'ace'];
export const MEDAL_POINTS = { bronze: 1, silver: 2, gold: 3, ace: 5 };
// Multiples of the par time that the built-in driver sets in a standard car.
const THRESHOLD = { bronze: 1.3, silver: 1.12, gold: 1.0, ace: 0.94 };

export function medalTimes(par) {
  const out = {};
  // Whole tenths read better on a card; rounding up keeps par itself a gold.
  for (const m of MEDALS) out[m] = Math.ceil(par * THRESHOLD[m] * 10) / 10;
  return out;
}

export function medalFor(time, par) {
  const t = medalTimes(par);
  let best = null;
  for (const m of MEDALS) if (time <= t[m]) best = m;
  return best;
}
export const medalRank = (m) => (m ? MEDALS.indexOf(m) + 1 : 0);

const pars = new Map();
/** Par: the built-in driver takes a standard car down the stage once. */
export function parTime(track) {
  const known = pars.get(track.stage.id);
  if (known) return known;
  // If it slips up, it tries again a little slower: par is always a clean run.
  let run;
  for (const pace of [1, 0.95, 0.9, 0.84, 0.78]) {
    run = simulate(track, { pace });
    if (run.finished && !run.missed && !run.resets) break;
  }
  pars.set(track.stage.id, run.total);
  return run.total;
}

export function simulate(track, { levels, pace = 1, onStep } = {}) {
  const car = new Car(track, levels);
  const rules = new RunRules(track);
  const input = {};
  let hits = 0;
  let resets = 0;
  while (!rules.finished && rules.ticks * STEP < 600) {
    car.step(STEP, autopilot(car, { pace, out: input }));
    for (const e of rules.step(car, STEP)) {
      if (e.type === 'lost') {
        car.place(car.idx);
        rules.addReset();
        resets++;
      }
    }
    for (const e of car.events) if (e.type === 'hit') hits++;
    onStep?.(car, rules);
    car.events.length = 0;
  }
  return { total: rules.total, raw: rules.raw, missed: rules.missed, resets, hits, finished: rules.finished };
}

// ------------------------------------------------------------------- saving

const KEY = 'rook-rally-save-v1';
const fresh = () => ({
  best: {}, // stage id -> { time, medal }
  rallies: {}, // region -> best combined time
  daily: null, // { date, time, medal } for the latest daily only
  credits: 0,
  levels: { engine: 0, tyres: 0, brakes: 0, suspension: 0 },
  owned: [],
  fitted: { paint: 'signal', wheels: 'white', wing: 'none', lights: 'none', roof: 'none', flaps: 'none' },
  seen: {}, // tutorial tips already shown
  settings: { auto: null, buzz: true, ghost: true, music: 0.5, sound: 0.8, units: 'kmh', quality: 'auto', camera: 0, notes: true },
});

export const save = load();

function load() {
  const base = fresh();
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return base;
    for (const k in base) {
      if (raw[k] == null) continue;
      const nested = base[k] && typeof base[k] === 'object' && !Array.isArray(base[k]);
      base[k] = nested ? { ...base[k], ...raw[k] } : raw[k];
    }
  } catch {
    // Storage can be blocked or damaged; the game still plays, it just forgets.
  }
  return base;
}

export function persist() {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(save));
  } catch {
    // See load().
  }
}

export function wipe() {
  const settings = save.settings;
  Object.assign(save, fresh(), { settings });
  persist();
}

export function bestFor(stage) {
  if (stage.daily) return save.daily?.date === stage.daily ? save.daily : null;
  return save.best[stage.id] ?? null;
}

/** File a finished run. Returns what was new about it. */
export function recordRun(stage, time, par) {
  const medal = medalFor(time, par);
  const old = bestFor(stage);
  const pb = !old || time < old.time;
  const gained = medalRank(medal) > medalRank(old?.medal) ? medal : null;
  const entry = { time: pb ? time : old.time, medal: gained ?? old?.medal ?? medal };
  if (stage.daily) save.daily = { date: stage.daily, ...entry };
  else save.best[stage.id] = entry;
  persist();
  return { medal, pb, gained, firstMedal: old?.medal ?? null, previous: old?.time ?? null };
}

export function recordRally(region, time) {
  const old = save.rallies[region] ?? null;
  const pb = old === null || time < old;
  if (pb) save.rallies[region] = time;
  persist();
  return { pb, previous: old };
}

/** Points from the best medal on every stage; the daily does not count. */
export function medalPoints(s = save) {
  let sum = 0;
  for (const stage of STAGES) sum += MEDAL_POINTS[s.best[stage.id]?.medal] ?? 0;
  return sum;
}
export const MAX_POINTS = STAGES.length * MEDAL_POINTS.ace;

export function regionMedals(region) {
  return regionStages(region).map((s) => save.best[s.id]?.medal ?? null);
}
export { REGION_IDS };
