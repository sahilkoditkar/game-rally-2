// Credits and the shop: what runs pay, what upgrades and parts cost, and
// which of them also need medal points.

import { save, persist, medalPoints, medalRank, MEDALS } from './progress.js';
import { TUNE } from './car.js';

const MEDAL_PAY = { bronze: 120, silver: 180, gold: 280, ace: 420 };
const PAY = { finish: 80, pb: 60, clean: 50, daily: 120, rally: 250, rallyPb: 150 };

/** Credits for one finished run, as lines for the results card. */
export function payFor({ result, clean, stage, firstDaily }) {
  const lines = [['Stage finished', PAY.finish]];
  // Skipping straight to gold pays for the medals below it too.
  if (result.gained) {
    let sum = 0;
    for (let r = medalRank(result.firstMedal); r < medalRank(result.gained); r++) sum += MEDAL_PAY[MEDALS[r]];
    lines.push([`${title(result.gained)} medal`, sum]);
  }
  if (result.pb && result.previous !== null) lines.push(['Personal best', PAY.pb]);
  if (clean) lines.push(['Clean run', PAY.clean]);
  if (stage.daily && firstDaily) lines.push(['Daily stage', PAY.daily]);
  return lines;
}
export function payForRally({ pb }) {
  return [['Rally finished', PAY.rally], ...(pb ? [['Rally best', PAY.rallyPb]] : [])];
}
export function bank(lines) {
  const sum = lines.reduce((s, l) => s + l[1], 0);
  save.credits += sum;
  persist();
  return sum;
}
const title = (s) => s[0].toUpperCase() + s.slice(1);

// ----------------------------------------------------------------- upgrades

export const UPGRADES = {
  engine: { name: 'Engine', about: 'Pulls harder and tops out higher', cost: [350, 800, 1600], points: [0, 6, 18] },
  tyres: { name: 'Tyres', about: 'More grip, on the road and off it', cost: [350, 800, 1600], points: [0, 6, 18] },
  brakes: { name: 'Brakes', about: 'Brake later, sharper handbrake', cost: [250, 600, 1200], points: [0, 4, 14] },
  suspension: { name: 'Suspension', about: 'Softer landings, calmer in the rough', cost: [250, 600, 1200], points: [0, 4, 14] },
};

export function upgradeOffer(part) {
  const level = save.levels[part];
  const max = TUNE[part].length - 1;
  if (level >= max) return { level, max, done: true };
  const cost = UPGRADES[part].cost[level];
  const points = UPGRADES[part].points[level];
  return { level, max, cost, points, locked: medalPoints() < points, short: save.credits < cost };
}

const STATS = {
  engine: [['accel', 'Acceleration'], ['power', 'Power at speed']],
  tyres: [['grip', 'Grip'], ['rough', 'Drag off the road']],
  brakes: [['brake', 'Braking'], ['hand', 'Handbrake']],
  suspension: [['jolt', 'Jolt on landing'], ['bumps', 'Bumps felt'], ['damping', 'Body control']],
};
/** What the next level changes, each as a share of the standard car. */
export function upgradeStats(part) {
  const levels = TUNE[part];
  const { level, done } = upgradeOffer(part);
  const at = (k, i) => levels[i][k] - 1;
  return STATS[part].map(([k, name]) => ({ name, now: at(k, level), next: at(k, done ? level : level + 1), best: at(k, levels.length - 1) }));
}

export function buyUpgrade(part) {
  const o = upgradeOffer(part);
  if (o.done || o.locked || o.short) return false;
  save.credits -= o.cost;
  save.levels[part]++;
  persist();
  return true;
}

// -------------------------------------------------------------------- parts

export const PARTS = {
  paint: {
    name: 'Paint',
    items: [
      { id: 'signal', name: 'Signal red', cost: 0, look: { body: '#d8352a', trim: '#2a2c31', accent: '#f5f1e6' } },
      { id: 'chalk', name: 'Chalk', cost: 200, look: { body: '#f1eee4', trim: '#2a2c31', accent: '#d8352a' } },
      { id: 'lake', name: 'Lake blue', cost: 200, look: { body: '#2463b8', trim: '#1d2a44', accent: '#ffd23f' } },
      { id: 'moss', name: 'Moss', cost: 250, look: { body: '#3f7a46', trim: '#23352a', accent: '#f1e9c9' } },
      { id: 'marigold', name: 'Marigold', cost: 250, points: 5, look: { body: '#f2a51d', trim: '#2c2a26', accent: '#23262b' } },
      { id: 'lilac', name: 'Lilac', cost: 300, points: 10, look: { body: '#a58bd6', trim: '#33294a', accent: '#f6f1ff' } },
      { id: 'coal', name: 'Coal', cost: 400, points: 20, look: { body: '#2b2d33', trim: '#17181b', accent: '#ff6a2b' } },
      { id: 'gilt', name: 'Gilt', cost: 900, points: 40, look: { body: '#c99a2e', trim: '#3a2c12', accent: '#fff3c9' } },
    ],
  },
  wheels: {
    name: 'Wheels',
    items: [
      { id: 'white', name: 'White', cost: 0, look: '#f0eee6' },
      { id: 'gold', name: 'Gold', cost: 150, look: '#d6a53a' },
      { id: 'steel', name: 'Steel', cost: 150, look: '#9aa0a8' },
      { id: 'red', name: 'Red', cost: 200, points: 8, look: '#d8352a' },
    ],
  },
  wing: {
    name: 'Rear wing',
    items: [
      { id: 'none', name: 'None', cost: 0 },
      { id: 'duck', name: 'Ducktail', cost: 250 },
      { id: 'tall', name: 'Tall wing', cost: 500, points: 12 },
    ],
  },
  lights: {
    name: 'Lamps',
    items: [
      { id: 'none', name: 'None', cost: 0 },
      { id: 'spots', name: 'Twin spots', cost: 200 },
      { id: 'pod', name: 'Lamp pod', cost: 400, points: 8 },
    ],
  },
  roof: {
    name: 'Roof',
    items: [
      { id: 'none', name: 'None', cost: 0 },
      { id: 'scoop', name: 'Air scoop', cost: 250 },
      { id: 'rack', name: 'Spare wheel', cost: 300, points: 6 },
    ],
  },
  flaps: {
    name: 'Mudflaps',
    items: [
      { id: 'none', name: 'None', cost: 0 },
      { id: 'black', name: 'Black', cost: 80 },
      { id: 'red', name: 'Red', cost: 120 },
    ],
  },
};

const key = (slot, id) => `${slot}:${id}`;
export const itemFor = (slot, id) => PARTS[slot].items.find((i) => i.id === id) ?? PARTS[slot].items[0];
export const owns = (slot, id) => !itemFor(slot, id).cost || save.owned.includes(key(slot, id));

export function partOffer(slot, id) {
  const it = itemFor(slot, id);
  return {
    owned: owns(slot, id), fitted: save.fitted[slot] === id, cost: it.cost, points: it.points ?? 0,
    locked: medalPoints() < (it.points ?? 0), short: save.credits < it.cost,
  };
}

/** Fit a part, buying it first if needed. Returns false if it cannot be had. */
export function takePart(slot, id) {
  const o = partOffer(slot, id);
  if (!o.owned) {
    if (o.locked || o.short) return false;
    save.credits -= o.cost;
    save.owned.push(key(slot, id));
  }
  save.fitted[slot] = id;
  persist();
  return true;
}

/** What the model needs to know to draw the car as it is fitted. */
export function lookFor(fitted = save.fitted) {
  return {
    paint: itemFor('paint', fitted.paint).look,
    wheels: itemFor('wheels', fitted.wheels).look,
    wing: fitted.wing, lights: fitted.lights, roof: fitted.roof, flaps: fitted.flaps,
  };
}
export const RIVAL_LOOK = (mine) => lookFor({ ...save.fitted, paint: mine === 'lake' ? 'signal' : 'lake', wheels: 'white' });
