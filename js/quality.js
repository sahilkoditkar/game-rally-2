// Keeps the frame rate up: lowers resolution, shadows and draw distance when
// frames take too long, and raises them again when there is headroom.

// ratio: most device pixels drawn per CSS pixel. distance: metres to full fog.
export const LEVELS = [
  { name: 'Low', ratio: 0.8, shadow: 0, distance: 250 },
  { name: 'Medium', ratio: 1.15, shadow: 1024, distance: 330 },
  { name: 'High', ratio: 1.5, shadow: 1536, distance: 430 },
  { name: 'Ultra', ratio: 2, shadow: 2048, distance: 560 },
];

const SLOW = 1 / 48; // average frame longer than this: step down
const FAST = 1 / 57; // shorter than this for a good while: try stepping up

export class Quality {
  constructor(onChange, start = 2) {
    this.onChange = onChange;
    this.mode = 'auto';
    this.level = start;
    this.ceiling = LEVELS.length - 1;
    this.reset();
  }
  get settings() {
    return LEVELS[this.level];
  }
  setMode(mode) {
    this.mode = mode;
    this.ceiling = LEVELS.length - 1;
    if (mode !== 'auto') this.go(+mode);
    this.reset();
  }
  reset() {
    this.avg = 1 / 60;
    this.good = 0;
    this.wait = 1.5; // let things settle before judging
  }
  go(level) {
    if (level === this.level) return;
    this.level = level;
    this.onChange(this.settings);
    this.reset();
  }
  /** dt is the real time since the last frame. */
  update(dt) {
    if (this.mode !== 'auto' || dt > 0.4) return; // a hidden tab is not a slow frame
    this.wait -= dt;
    this.avg += (dt - this.avg) * 0.05;
    if (this.wait > 0) return;
    if (this.avg > SLOW && this.level > 0) {
      // If going up is what broke it, do not try that again this session.
      this.ceiling = Math.min(this.ceiling, this.level - 1 + (this.avg < SLOW * 1.15 ? 1 : 0));
      this.go(this.level - 1);
    } else if (this.avg < FAST) {
      this.good += dt;
      if (this.good > 9 && this.level < this.ceiling) this.go(this.level + 1);
    } else this.good = 0;
  }
}
