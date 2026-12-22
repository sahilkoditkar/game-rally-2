// The driver's display: clock, gap, pace notes, speed and progress. One per
// player, so a duel simply has two.

import { formatTime, formatGap, clamp01 } from './util.js';
import { progress } from './rules.js';
import { noteText } from './notes.js';

const BEND = { 1: [165, 8], 2: [118, 11], 3: [88, 14], 4: [62, 19], 5: [40, 26], 6: [22, 40] };

/** An arrow that bends as hard as the corner does. */
export function noteIcon(note) {
  if (note.type === 'jump') return '<svg viewBox="0 0 48 48"><path d="M4 40h15l11-13v13"/><path d="M33 17l10-3M33 17M36 9l7 5-4 8" stroke-width="4.5"/></svg>';
  if (note.type === 'crest') return '<svg viewBox="0 0 48 48"><path d="M4 36c10 0 11-20 20-20s10 20 20 20"/></svg>';
  const [deg, r] = BEND[note.grade] ?? BEND[6];
  const s = note.dir === 'left' ? -1 : 1;
  const pts = [[0, 0], [0, note.grade === 1 ? 17 : 12]];
  let [x, y, a] = [0, pts[1][1], 0];
  const steps = 12;
  for (let i = 0; i < steps; i++) {
    a += ((deg / steps) * Math.PI) / 180;
    x += (Math.sin(a) * r * deg * Math.PI) / 180 / steps;
    y += (Math.cos(a) * r * deg * Math.PI) / 180 / steps;
    pts.push([x, y]);
  }
  const tail = note.grade < 3 ? 7 : 5;
  x += Math.sin(a) * tail;
  y += Math.cos(a) * tail;
  pts.push([x, y]);
  const head = [2.5, -2.5].map((o) => [x + Math.sin(a + o) * 9, y + Math.cos(a + o) * 9]);
  const all = [...pts, ...head];
  const [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const k = Math.min(1.25, 38 / Math.max(x1 - x0, y1 - y0));
  const f = ([px, py]) => `${(24 + s * (px - (x0 + x1) / 2) * k).toFixed(1)} ${(24 - (py - (y0 + y1) / 2) * k).toFixed(1)}`;
  return `<svg viewBox="0 0 48 48"><path d="M${pts.map(f).join('L')}"/><path d="M${f(head[0])}L${f(pts[pts.length - 1])}L${f(head[1])}"/></svg>`;
}

const tone = (n) => (n.type !== 'corner' ? 'air' : n.grade <= 2 ? 'hard' : n.grade <= 4 ? 'mid' : '');

export class Hud {
  constructor(root, track, player) {
    this.track = track;
    this.el = document.createElement('div');
    this.el.className = 'hud';
    const gates = track.gates.map((g) => `<i style="bottom:${progress(track, g.idx) * 100}%"></i>`).join('');
    this.el.innerHTML = `
      <div class="clock"><div class="t">0:00.0</div><div class="p"><span class="gt"></span><span class="pen"></span></div></div>
      <div class="gap"></div><div class="notes"></div>
      <div class="strip">${gates}<u class="gh" hidden></u><u class="me"></u></div>
      <div class="speed"><div class="v"><b>0</b><span class="u"></span><span class="g">N</span></div><div class="rpm"><i></i></div></div>
      <div class="lights" hidden><i></i><i></i><i></i></div><div class="flash"></div><div class="tip"></div>
      <div class="thumbs"><div class="steer" aria-label="Steering"><svg viewBox="0 0 24 24"><path d="M15 4 7 12l8 8"/></svg><i></i><svg viewBox="0 0 24 24"><path d="m9 4 8 8-8 8"/></svg></div>
        <div class="pedals"><button data-t="hand">Drift</button><button data-t="brake">Brake</button><button data-t="gas">Gas</button></div><button class="treset">Reset</button></div>`;
    root.append(this.el);
    const q = (s) => this.el.querySelector(s);
    this.$ = {
      t: q('.t'), gates: q('.gt'), pen: q('.pen'), gap: q('.gap'), notes: q('.notes'), me: q('.me'), gh: q('.gh'), v: q('.speed b'),
      u: q('.u'), g: q('.g'), rpm: q('.rpm'), bar: q('.rpm i'), lights: q('.lights'), flash: q('.flash'), tip: q('.tip'), marks: [...this.el.querySelectorAll('.strip i')],
    };
    this.last = {};
    this.flashFor = 0;
    this.player = player;
  }

  /** Touch the page only when a value has really changed. */
  put(key, value, fn) {
    if (this.last[key] === value) return;
    this.last[key] = value;
    fn(value);
  }
  text(key, value) {
    this.put(key, value, (v) => (this.$[key].textContent = v));
  }

  update(dt, { car, rules, notes, gap, ghostIdx, units, base = 0, showNotes }) {
    this.text('t', formatTime(base + rules.raw, 1));
    this.text('gates', `${rules.passed}/${this.track.gates.length} gates`);
    this.text('pen', rules.penalty ? `+${rules.penalty} s` : '');
    this.put('gapv', gap == null ? '' : formatGap(gap), (v) => {
      this.$.gap.textContent = v;
      this.$.gap.classList.toggle('behind', gap > 0);
    });
    const speed = Math.round(car.speed * (units === 'mph' ? 2.237 : 3.6));
    this.text('v', String(speed));
    this.text('u', units === 'mph' ? 'mph' : 'km/h');
    this.text('g', car.vf < -0.4 ? 'R' : String(car.gear + 1));
    this.put('rpmv', clamp01(car.rpm).toFixed(2), (v) => (this.$.bar.style.transform = `scaleX(${v})`));
    this.put('red', car.rpm > 0.93, (v) => this.$.rpm.classList.toggle('red', v));
    this.put('mev', (progress(this.track, car.idx) * 100).toFixed(1), (v) => (this.$.me.style.bottom = `${v}%`));
    this.put('ghv', ghostIdx == null ? null : (progress(this.track, ghostIdx) * 100).toFixed(1), (v) => {
      this.$.gh.hidden = v == null;
      if (v != null) this.$.gh.style.bottom = `${v}%`;
    });

    const shown = showNotes ? notes.filter((n, i) => n.dist < (i ? 260 : 220)) : [];
    this.put('noteIds', shown.map((n) => n.id).join(), () => {
      this.$.notes.innerHTML = shown
        .map(({ note }) => {
          const big = note.type === 'corner' ? note.grade : note.type === 'jump' ? 'Jump' : 'Crest';
          return `<div class="pn ${tone(note)}" title="${noteText(note)}">${noteIcon(note)}<b>${big}</b><small></small></div>`;
        })
        .join('');
      this.noteLines = [...this.$.notes.querySelectorAll('small')];
    });
    shown.forEach(({ note, dist }, i) => {
      const extra = [note.tag, note.long && !note.tag && 'long'].filter(Boolean)[0];
      const line = i === 0 ? (dist > 8 ? `${Math.round(dist / 10) * 10} m` : extra || 'now') : extra || (dist < 6 ? 'now' : `${Math.round(dist / 10) * 10} m`);
      this.put(`line${i}`, line, (v) => (this.noteLines[i].textContent = v));
    });
    for (let i = shown.length; i < 3; i++) this.last[`line${i}`] = null;

    if (this.flashFor > 0) {
      this.flashFor -= dt;
      if (this.flashFor <= 0) this.$.flash.classList.remove('on');
    }
  }

  gate(i, state) {
    this.$.marks[i]?.classList.add(state === 1 ? 'ok' : 'no');
  }
  flash(text, bad = false, time = 1.1) {
    this.$.flash.textContent = text;
    this.$.flash.className = `flash on${bad ? ' bad' : ''}`;
    this.flashFor = time;
  }
  /** n lit lights, or 'go', or null to put them away. */
  lights(n) {
    this.put('lightsv', n, () => {
      const { lights } = this.$;
      lights.hidden = n === null;
      lights.classList.toggle('green', n === 'go');
      [...lights.children].forEach((el, i) => el.classList.toggle('on', i < n));
    });
  }
  tip(text) {
    this.text('tip', text ?? '');
  }
  remove() {
    this.el.remove();
  }
}
