// Keyboard, gamepad and touch, all turned into the same four controls.

import { clamp } from './util.js';

const SOLO = {
  left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], gas: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], hand: ['Space', 'ShiftLeft', 'ShiftRight'], reset: ['KeyR'],
};
const DUEL = [
  { left: ['KeyA'], right: ['KeyD'], gas: ['KeyW'], brake: ['KeyS'], hand: ['Space', 'ShiftLeft'], reset: ['KeyR'] },
  { left: ['ArrowLeft'], right: ['ArrowRight'], gas: ['ArrowUp'], brake: ['ArrowDown'], hand: ['ShiftRight', 'Slash', 'Enter'], reset: ['Backspace', 'KeyP'] },
];
const DRIVING = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Slash']);

const blankTouch = () => ({ steer: 0, gas: false, brake: false, hand: false, reset: false });
const capture = (el, id) => {
  try {
    el.setPointerCapture(id);
  } catch {
    // The finger has already gone.
  }
};

export class Input {
  constructor() {
    this.down = new Set();
    this.pressed = new Set();
    this.device = matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'keyboard';
    this.coarse = this.device === 'touch';
    this.touch = [blankTouch(), blankTouch()];
    this.padWas = [new Set(), new Set()];
    this.racing = false;
    addEventListener('keydown', (e) => {
      if (this.racing && DRIVING.has(e.code)) e.preventDefault();
      if (e.repeat || e.ctrlKey || e.metaKey) return;
      this.device = 'keyboard';
      this.down.add(e.code);
      this.pressed.add(e.code);
      this.onKey?.(e);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.release());
  }

  release() {
    this.down.clear();
    for (const t of this.touch) t.clear?.();
  }

  /**
   * Wire up one player's on-screen controls. The steering pad is analogue: the
   * further from its middle, the more lock. A finger can slide from one pedal
   * to the next without lifting.
   */
  bindTouch(root, player) {
    const t = (this.touch[player] = blankTouch());
    const steer = root.querySelector('.steer');
    const knob = steer.querySelector('i');
    let finger = null;
    const aim = (e) => {
      const r = steer.getBoundingClientRect();
      const x = (e.clientX - r.left - r.width / 2) / (r.width * 0.34);
      t.steer = Math.abs(x) < 0.1 ? 0 : clamp(x, -1, 1);
      knob.style.transform = `translateX(${clamp(x, -1, 1) * r.width * 0.3}px)`;
    };
    const drop = (e) => {
      if (e.pointerId !== finger) return;
      finger = null;
      t.steer = 0;
      knob.style.transform = '';
      steer.classList.remove('held');
    };
    steer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.device = 'touch';
      finger = e.pointerId;
      capture(steer, finger);
      steer.classList.add('held');
      aim(e);
    });
    steer.addEventListener('pointermove', (e) => e.pointerId === finger && aim(e));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) steer.addEventListener(ev, drop);

    const pedals = root.querySelector('.pedals');
    const keys = [...pedals.children];
    const on = new Map(); // finger -> pedal
    const refresh = () => {
      const held = new Set(on.values());
      for (const el of keys) {
        t[el.dataset.t] = held.has(el);
        el.classList.toggle('held', held.has(el));
      }
    };
    const press = (e) => {
      // The nearest pedal wins, so a thumb that drifts off the edge still counts.
      let best = null;
      let bd = 34;
      for (const el of keys) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        const d = Math.hypot(e.clientX - clamp(e.clientX, r.left, r.right), e.clientY - clamp(e.clientY, r.top, r.bottom));
        if (d < bd) {
          bd = d;
          best = el;
        }
      }
      if (best) on.set(e.pointerId, best);
      else on.delete(e.pointerId);
      refresh();
    };
    pedals.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.device = 'touch';
      capture(pedals, e.pointerId);
      press(e);
    });
    pedals.addEventListener('pointermove', (e) => on.has(e.pointerId) && press(e));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
      pedals.addEventListener(ev, (e) => {
        on.delete(e.pointerId);
        refresh();
      });
    root.querySelector('.treset').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      t.reset = true;
    });
    // Losing focus lets go of everything.
    t.clear = () => {
      finger = null;
      t.steer = 0;
      knob.style.transform = '';
      steer.classList.remove('held');
      on.clear();
      refresh();
    };
  }

  pads() {
    try {
      return [...(navigator.getGamepads?.() ?? [])].filter((p) => p?.connected);
    } catch {
      return [];
    }
  }

  /** Controls for a player: 0 alone, or 0 and 1 in a duel. */
  read(player, duel, out = {}) {
    const map = duel ? DUEL[player] : SOLO;
    const on = (k) => map[k].some((c) => this.down.has(c));
    const hit = (k) => map[k].some((c) => this.pressed.has(c));
    let steer = (on('right') ? 1 : 0) - (on('left') ? 1 : 0);
    let throttle = on('gas') ? 1 : 0;
    let brake = on('brake') ? 1 : 0;
    let hand = on('hand');
    let reset = hit('reset');

    const pads = this.pads();
    // With one pad in a duel it goes to player two, who has the worse keys.
    const pad = duel ? (pads.length > 1 ? pads[player] : player === 1 ? pads[0] : null) : pads[0];
    if (pad) {
      const b = (i) => pad.buttons[i]?.value ?? 0;
      const raw = pad.axes[0] ?? 0;
      const x = Math.abs(raw) < 0.12 ? 0 : Math.sign(raw) * ((Math.abs(raw) - 0.12) / 0.88) ** 1.4;
      const dpad = b(15) - b(14);
      if (x || dpad) steer = x || dpad;
      throttle = Math.max(throttle, b(7));
      brake = Math.max(brake, b(6));
      hand = hand || b(0) > 0.5 || b(5) > 0.5;
      if (this.padHit(pad, player, 3)) reset = true;
      if (x || b(7) > 0.1) this.device = 'pad';
    }
    const t = this.touch[player];
    if (t.steer) steer = t.steer;
    if (t.gas) throttle = 1;
    if (t.brake) brake = 1;
    hand = hand || t.hand;
    if (t.reset) reset = true;
    t.reset = false;
    out.steer = clamp(steer, -1, 1);
    out.throttle = throttle;
    out.brake = brake;
    out.hand = hand;
    out.reset = reset;
    return out;
  }

  /** Shake a player's gamepad, where the browser can. */
  rumble(player, duel, strong, weak, ms) {
    if (this.device !== 'pad') return;
    const pads = this.pads();
    const pad = duel && pads.length > 1 ? pads[player] : pads[0];
    pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) })?.catch?.(() => {});
  }

  /** True once per press of a gamepad button. */
  padHit(pad, slot, i) {
    const was = this.padWas[slot];
    const is = (pad.buttons[i]?.value ?? 0) > 0.5;
    const hit = is && !was.has(i);
    if (is) was.add(i);
    else was.delete(i);
    return hit;
  }

  /** Menu moves from the first pad: 'up' 'down' 'left' 'right' 'ok' 'back' 'start'. */
  menuPresses() {
    const pad = this.pads()[0];
    if (!pad) return [];
    const out = [];
    for (const [i, name] of [[12, 'up'], [13, 'down'], [14, 'left'], [15, 'right'], [0, 'ok'], [1, 'back'], [9, 'start']]) if (this.padHit(pad, 0, i)) out.push(name);
    const y = pad.axes[1] ?? 0;
    const x = pad.axes[0] ?? 0;
    const stick = Math.abs(y) > 0.6 ? (y > 0 ? 'down' : 'up') : Math.abs(x) > 0.6 ? (x > 0 ? 'right' : 'left') : '';
    if (stick && stick !== this.stick) out.push(stick);
    this.stick = stick;
    return out;
  }

  /** Forget this frame's presses. */
  flush() {
    this.pressed.clear();
  }
}
