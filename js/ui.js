// The screens around the driving: menu, garage, settings, pause and results.
// Each is a function that returns HTML; main.js hears about presses through
// data-act attributes.

import { REGIONS, REGION_IDS, regionStages, SPACING } from './track.js';
import { save, bestFor, medalTimes, medalPoints, regionMedals, MEDALS, MAX_POINTS } from './progress.js';
import { UPGRADES, PARTS, itemFor, upgradeStats, upgradeOffer, partOffer } from './economy.js';
import { formatTime, formatGap } from './util.js';
import { LEVELS } from './quality.js';

const touchy = () => document.body.classList.contains('touch');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const LETTER = { bronze: 'B', silver: 'S', gold: 'G', ace: 'A' };
const medal = (m) => `<span class="medal ${m ?? ''}" ${m ? `title="${m}"` : ''}>${m ? LETTER[m] : ''}</span>`;
const credits = (n) => `${n.toLocaleString('en')} cr`;
const ROOK = '<svg viewBox="0 0 42 48" fill="#fff" aria-hidden="true"><path d="M5 3h8v6h5V3h6v6h5V3h8v14l-6 5v13l5 5v5H6v-5l5-5V22l-6-5z"/></svg>';
const press = (act, value, on, inner, cls = '') => `<button class="${cls}" data-act="${act}" data-v="${esc(value)}" aria-pressed="${on}">${inner}</button>`;

const MODES = [['stage', 'Stage'], ['rally', 'Rally'], ['daily', 'Daily'], ['duel', 'Duel']];

export function menuScreen({ mode, region, stage, track, par }) {
  const stages = regionStages(region);
  let list = '';
  if (mode === 'daily') {
    const day = new Date().toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' });
    list = `<div class="stages"><button class="stage" aria-pressed="true" data-act="none">${medal(bestFor(stage)?.medal)}<b>${esc(stage.name)}</b><time>${formatTime(bestFor(stage)?.time)}</time></button></div>
      <p class="note">${day}. A new stage every day, the same one for everybody. Tomorrow it is gone.</p>`;
  } else {
    list = `<div class="regions">${REGION_IDS.map((r) => press('region', r, r === region, `<span>${REGIONS[r].name}</span><span class="dots">${regionMedals(r).map((m) => `<i class="dot ${m ?? ''}"></i>`).join('')}</span>`)).join('')}</div>
      <div class="stages">${stages
        .map((s) => press(mode === 'rally' ? 'none' : 'pick', s.id, mode === 'rally' || s.id === stage.id, `${medal(bestFor(s)?.medal)}<b>${esc(s.name)}</b><time>${formatTime(bestFor(s)?.time)}</time>`, 'stage'))
        .join('')}</div>`;
    if (mode === 'rally') list += `<p class="note">All three stages back to back on one clock. ${save.rallies[region] ? `Your best is ${formatTime(save.rallies[region])}.` : 'No time set yet.'}</p>`;
    if (mode === 'duel') list += `<p class="note">Two drivers, split screen. ${touchy() ? 'Red takes the first half of the screen, blue the second. The throttle is held for you both.' : 'Red drives with W A S D and Space, blue with the arrow keys and right Shift.'}</p>`;
  }
  return `<div class="menu"><section class="side">
      <div class="brand">${ROOK}<h1>Rook Rally</h1></div>
      <div class="modes">${MODES.map(([id, name]) => press('mode', id, id === mode, name)).join('')}</div>
      ${list}
      <div class="foot"><div class="purse"><span><b>${credits(save.credits)}</b></span><span><b>${medalPoints()}</b> of ${MAX_POINTS} medal points</span></div>
        <button data-act="garage">Garage</button><button data-act="settings">Settings</button>${touchy() && document.fullscreenEnabled ? '<button data-act="fullscreen">Full screen</button>' : ''}</div>
    </section>
    <section class="card brief" id="brief">${brief({ mode, region, stage, track, par })}</section></div>`;
}

export function brief({ mode, region, stage, track, par }) {
  if (!track) return `<header><h2>${esc(stage.name)}</h2><span>Building the road…</span></header>`;
  const best = bestFor(stage)?.medal;
  const t = medalTimes(par);
  const rally = mode === 'rally';
  const targets = `<div class="targets">${MEDALS.map((m) => `<div class="${best && MEDALS.indexOf(best) >= MEDALS.indexOf(m) ? 'got' : ''}">${medal(m)}${formatTime(t[m], 1)}</div>`).join('')}</div>`;
  return `<header><h2>${rally ? `${REGIONS[region].name} rally` : esc(stage.name)}</h2>
      <span>${rally ? `Starts with ${esc(stage.name)}` : `${REGIONS[stage.region].name}, ${REGIONS[stage.region].surface.toLowerCase()}`}, ${(track.length / 1000).toFixed(1)} km</span></header>
    ${routeMap(track)}
    ${mode === 'duel' || rally ? '' : targets}
    <button class="go" data-act="start" data-main>${rally ? 'Start rally' : mode === 'duel' ? 'Start duel' : 'Start'}</button>
    <p class="keys">Arrow keys or W A S D to drive, Space for the handbrake, R to reset, C for the camera.</p>`;
}

/** The road seen from above, lying on its side: start left, finish right. */
function routeMap(track) {
  const pts = [];
  for (let i = track.startIdx; i <= track.finishIdx; i += 3) pts.push([track.z[i], -track.x[i]]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const W = 480;
  const H = 84;
  const k = Math.min((W - 24) / (x1 - x0), (H - 20) / (y1 - y0));
  const f = ([x, y]) => [((x - (x0 + x1) / 2) * k + W / 2).toFixed(1), ((y - (y0 + y1) / 2) * k + H / 2).toFixed(1)];
  const gates = track.gates.map((g) => f([g.z, -g.x])).map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#fff" stroke="#17191c" stroke-width="1.4"/>`).join('');
  const [sx, sy] = f(pts[0]);
  const [ex, ey] = f(pts[pts.length - 1]);
  return `<svg class="route" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the stage, ${Math.round((track.finishIdx - track.startIdx) * SPACING)} metres">
    <polyline points="${pts.map((p) => f(p).join()).join(' ')}" fill="none" stroke="var(--field)" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>${gates}
    <circle cx="${sx}" cy="${sy}" r="6" fill="var(--field)" stroke="#fff" stroke-width="2"/><rect x="${ex - 6}" y="${ey - 6}" width="12" height="12" fill="#17191c" stroke="#fff" stroke-width="2"/></svg>`;
}

/** pick: the upgrade or part being looked at, or null. Nothing is bought here. */
export function garageScreen(tab, pick = null) {
  const tabs = [['tune', 'Upgrades'], ...Object.entries(PARTS).map(([id, p]) => [id, p.name])];
  const cost = (o) => `${credits(o.cost)}${o.locked ? `<small>needs ${o.points} points</small>` : ''}`;
  let items;
  if (tab === 'tune') {
    items = Object.entries(UPGRADES)
      .map(([id, u]) => {
        const o = upgradeOffer(id);
        const pips = `<span class="pips">${Array.from({ length: o.max }, (_, i) => `<i class="${i < o.level ? 'on' : pick === id && i === o.level ? 'next' : ''}"></i>`).join('')}</span>`;
        return `<button class="item ${o.locked || o.short ? 'far' : ''}" data-act="look" data-v="${id}" aria-pressed="${pick === id}" ${o.done ? 'disabled' : ''}><span><b>${u.name}</b><br><small>${u.about}</small>${pips}</span><span class="price">${o.done ? 'Full' : cost(o)}</span></button>`;
      })
      .join('');
  } else {
    items = PARTS[tab].items
      .map((it) => {
        const o = partOffer(tab, it.id);
        const sw = tab === 'paint' ? `<span class="swatch" style="background:linear-gradient(90deg,${it.look.body} 68%,${it.look.accent} 68% 84%,${it.look.trim} 84%)"></span>` : tab === 'wheels' ? `<span class="swatch" style="background:${it.look}"></span>` : '';
        const price = o.fitted ? 'Fitted' : o.owned ? 'Owned' : cost(o);
        return `<button class="item ${!o.owned && (o.locked || o.short) ? 'far' : ''}" data-act="look" data-v="${it.id}" aria-pressed="${pick ? pick === it.id : o.fitted}"><span>${sw}<b>${it.name}</b></span><span class="price">${price}</span></button>`;
      })
      .join('');
  }
  return `<div class="garage ${pick ? 'picked' : ''}"><section class="side"><button class="ghostbtn back" data-act="menu">Back</button><h2>Garage</h2>
    <div class="purse"><span><b>${credits(save.credits)}</b></span><span><b>${medalPoints()}</b> medal points</span></div>
    <div class="tabs">${tabs.map(([id, n]) => press('tab', id, id === tab, n)).join('')}</div><div class="items">${items}</div></section>
    ${pick ? `<section class="card brief offer" id="brief">${offer(tab, pick)}</section>` : ''}</div>`;
}

/** The card that says what you are looking at and asks before spending. */
function offer(tab, id) {
  const tune = tab === 'tune';
  const o = tune ? upgradeOffer(id) : partOffer(tab, id);
  const name = tune ? UPGRADES[id].name : itemFor(tab, id).name;
  const about = tune ? `Level ${o.level} to ${o.level + 1}` : `${PARTS[tab].name} preview`;
  const pct = (v) => `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(Math.round(v * 100))}%`;
  const stats = !tune ? '' : `<div class="gains">${upgradeStats(id)
    .map((s) => `<span>${s.name}</span><i><u style="width:${(s.next / s.best) * 100}%"></u><s style="width:${(s.now / s.best) * 100}%"></s></i><b>${s.now ? `${pct(s.now)} to ` : ''}${pct(s.next)}</b>`)
    .join('')}</div>`;
  let main;
  let after = '';
  if (o.owned) main = `<button class="go" data-act="confirm" data-main>Fit</button>`;
  else if (o.locked) main = `<button class="go" disabled>Needs ${o.points} medal points</button>`;
  else if (o.short) main = `<button class="go" disabled>${credits(o.cost - save.credits)} short</button>`;
  else {
    main = `<button class="go" data-act="confirm" data-main>Buy for ${credits(o.cost)}</button>`;
    after = `Leaves you ${credits(save.credits - o.cost)}`;
  }
  return `<header><h2>${name}</h2><span>${after || (o.owned ? 'You own this' : credits(o.cost))}<br>${about}</span></header>${stats}
    <div class="row"><button class="go plain" data-act="unlook">Cancel</button>${main}</div>`;
}

export function settingsScreen(armed, auto) {
  const s = { ...save.settings, auto };
  const sw = (k, name, about) => `<div class="set"><span>${name}${about ? `<small>${about}</small>` : ''}</span><button class="switch" role="switch" aria-checked="${!!s[k]}" aria-label="${name}" data-act="toggle" data-v="${k}"></button></div>`;
  const sel = (k, name, opts) => `<div class="set"><label for="set-${k}">${name}</label><select id="set-${k}" data-set="${k}">${opts.map(([v, n]) => `<option value="${v}" ${String(s[k]) === String(v) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`;
  const range = (k, name) => `<div class="set"><label for="set-${k}">${name}</label><input id="set-${k}" type="range" min="0" max="1" step="0.05" value="${s[k]}" data-set="${k}"></div>`;
  return `<div class="settings"><section class="side"><button class="ghostbtn back" data-act="menu">Back</button><h2>Settings</h2>
    ${sw('auto', 'Auto accelerate', 'Holds the throttle and eases off for tight corners')}
    ${navigator.vibrate && touchy() ? sw('buzz', 'Vibration') : ''}${sw('notes', 'Pace notes')}${sw('ghost', 'Ghost of your best run')}
    ${range('sound', 'Sound')}${range('music', 'Music')}
    ${sel('units', 'Speed in', [['kmh', 'km/h'], ['mph', 'mph']])}
    ${sel('camera', 'Camera', [[0, 'Close'], [1, 'High'], [2, 'Bonnet']])}
    ${sel('quality', 'Graphics', [['auto', 'Automatic'], ...LEVELS.map((l, i) => [i, l.name])])}
    <div class="foot"><button data-act="tips">Show tips again</button><button data-act="wipe">${armed ? 'Press again to erase' : 'Erase progress'}</button></div></section></div>`;
}

export function pauseScreen() {
  return `<div class="over"><div class="card pausebox"><h2>Paused</h2><button class="go" data-act="resume" data-main>Resume</button>
    <button class="go plain" data-act="restart">Restart</button><button class="go plain" data-act="quit">Quit to menu</button></div></div>`;
}

function penaltyLines(r) {
  const out = [`<div><span>On the road</span><b>${formatTime(r.raw)}</b></div>`];
  if (r.missed) out.push(`<div><span>${r.missed} missed gate${r.missed > 1 ? 's' : ''}</span><b>+${r.missed * 5}.00</b></div>`);
  if (r.resets) out.push(`<div><span>${r.resets} reset${r.resets > 1 ? 's' : ''}</span><b>+${r.resets * 2}.00</b></div>`);
  return out.length > 1 ? out.join('') : '';
}
const payLines = (pay) => pay.map(([n, c]) => `<div><span>${n}</span><b>+${c}</b></div>`).join('') + `<div class="sum"><span>Credits</span><span>+${pay.reduce((s, p) => s + p[1], 0)}</span></div>`;

export function resultScreen({ stage, rules, result, par, pay, rally, next }) {
  const t = medalTimes(par);
  const rank = result.medal ? MEDALS.indexOf(result.medal) : -1;
  const aim = MEDALS[rank + 1];
  const diff = result.previous !== null ? rules.total - result.previous : null;
  const word = result.pb ? (result.previous === null ? 'First time on the board' : 'Personal best') : aim ? `${(rules.total - t[aim]).toFixed(2)} s off ${aim}` : 'Ace pace';
  const buttons = rally
    ? `<button class="go" data-act="rallynext" data-main>${rally.done ? 'Rally result' : `On to ${esc(rally.nextName)}`}</button>`
    : `<button class="go" data-act="restart" data-main>Drive again</button><div class="row">${next ? `<button class="go plain" data-act="next">Next: ${esc(next.name)}</button>` : ''}<button class="go plain" data-act="menu">Menu</button></div>`;
  return `<div class="over"><div class="card result"><div class="col"><header><div><h2>${esc(stage.name)}</h2><p>${word}</p></div>${medal(result.medal)}</header>
    <div class="big">${formatTime(rules.total)}${diff !== null ? `<small class="${diff < 0 ? 'good' : 'bad'}">${formatGap(diff)}</small>` : ''}</div>
    ${penaltyLines(rules) ? `<div class="lines">${penaltyLines(rules)}</div>` : ''}
    <div class="targets">${MEDALS.map((m, i) => `<div class="${i <= rank ? '' : 'got'}">${medal(m)}${formatTime(t[m], 1)}</div>`).join('')}</div></div>
    <div class="col"><div class="lines">${payLines(pay)}</div>
    ${rally ? `<div class="lines"><div class="sum"><span>Rally clock after ${rally.driven} of 3</span><span>${formatTime(rally.total)}</span></div></div>` : ''}
    ${buttons}</div></div></div>`;
}

export function rallyScreen({ region, legs, total, result, pay }) {
  const diff = result.previous !== null ? total - result.previous : null;
  return `<div class="over"><div class="card result"><div class="col"><header><div><h2>${REGIONS[region].name} rally</h2><p>${result.pb ? 'Best combined time' : 'Rally finished'}</p></div></header>
    <div class="big">${formatTime(total)}${diff !== null ? `<small class="${diff < 0 ? 'good' : 'bad'}">${formatGap(diff)}</small>` : ''}</div>
    <div class="lines">${legs.map((l) => `<div><span>${esc(l.name)}</span><b>${formatTime(l.time)}</b></div>`).join('')}</div></div><div class="col"><div class="lines">${payLines(pay)}</div>
    <button class="go" data-act="restart" data-main>Drive it again</button><button class="go plain" data-act="menu">Menu</button></div></div></div>`;
}

export function duelScreen({ stage, runs }) {
  const [a, b] = runs.map((r) => (r.finished ? r.total : Infinity));
  const win = a === b ? -1 : a < b ? 0 : 1;
  const gap = isFinite(a) && isFinite(b) ? ` by ${Math.abs(a - b).toFixed(2)} s` : '';
  const side = (r, i) => `<div class="${win === i ? 'won' : ''}"><b>${i ? 'Blue' : 'Red'}</b><strong>${r.finished ? formatTime(r.total) : 'Not in'}</strong><small>${r.missed} missed, ${r.resets} reset${r.resets === 1 ? '' : 's'}</small></div>`;
  return `<div class="over"><div class="card result"><header><div><h2>${win < 0 ? 'Dead heat' : `${win ? 'Blue' : 'Red'} wins${gap}`}</h2><p>${esc(stage.name)}, penalties included</p></div></header>
    <div class="versus">${runs.map(side).join('')}</div><button class="go" data-act="restart" data-main>Rematch</button><button class="go plain" data-act="menu">Menu</button></div></div>`;
}
