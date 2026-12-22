// One-line tips during the first race. Each shows once, when it is useful.

import { save, persist } from './progress.js';

const TIPS = [
  { id: 'go', when: (g) => g.rules.raw > 0.3 && g.rules.raw < 6, text: (k) => (k.auto ? `Steer with ${k.steer}. The throttle is held for you.` : `${k.gas} to go, ${k.steer} to steer.`) },
  { id: 'notes', when: (g) => g.next && g.next.note.type === 'corner' && g.next.dist < 110, text: () => 'Pace notes up top: 1 is the tightest corner, 6 is barely a bend.' },
  { id: 'gate', when: (g) => g.gateDist < 70, text: () => 'Drive between the flags. A missed gate costs 5 seconds.' },
  { id: 'brake', when: (g) => g.next && g.next.note.grade <= 3 && g.next.dist < 60 && g.car.speed > 20, text: (k) => `${k.brake} to brake. Slow down before the corner, not in it.` },
  { id: 'hand', when: (g) => g.next && g.next.note.grade <= 2 && g.next.dist < 30, text: (k) => `${k.hand} pulls the handbrake: steer in and tap it, then steer the other way to catch the slide.` },
  { id: 'rough', when: (g) => g.car.ground.rough > 0.7 && g.car.speed > 6, text: () => 'Off the road the car drags and bounces. Get back on.' },
  { id: 'stuck', when: (g) => g.car.speed < 2 && g.rules.raw > 5, text: (k) => `Stuck? ${k.reset} puts you back on the road for 2 seconds.` },
];

const KEYS = {
  keyboard: { gas: 'W or ↑', steer: 'A D or ← →', brake: 'S or ↓', hand: 'Space', reset: 'R' },
  pad: { gas: 'Right trigger', steer: 'left stick', brake: 'Left trigger', hand: 'A', reset: 'Y' },
  touch: { gas: 'Hold Gas', steer: 'the arrows', brake: 'Brake', hand: 'Drift', reset: 'Reset' },
};

export class Tutorial {
  constructor() {
    this.left = TIPS.filter((t) => !save.seen[t.id]);
    this.show = null;
    this.timer = 0;
    this.rest = 0;
  }
  /** Returns the line to show, or null. */
  update(dt, state, device, auto) {
    if (this.show) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.show = null;
        this.rest = 0.8;
      }
      return this.show;
    }
    this.rest -= dt;
    if (this.rest > 0 || !this.left.length) return null;
    const i = this.left.findIndex((t) => t.when(state));
    if (i < 0) return null;
    const [tip] = this.left.splice(i, 1);
    save.seen[tip.id] = 1;
    persist();
    this.show = tip.text({ ...KEYS[device], auto });
    this.timer = 4.6;
    return this.show;
  }
}
