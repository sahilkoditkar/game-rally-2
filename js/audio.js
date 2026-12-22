// All sound, made on the spot with WebAudio: engine, tyres, ground, wind,
// impacts, interface blips and a small music generator. No recordings.

import { clamp, clamp01, lerp, makeRng } from './util.js';

const now = (ctx) => ctx.currentTime;

// ------------------------------------------------------------ raw materials

function noiseBuffer(ctx, seconds, kind) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rng = makeRng(kind.length * 977 + n);
  let brown = 0;
  let ring = 0;
  let ringV = 0;
  for (let i = 0; i < n; i++) {
    const w = rng() * 2 - 1;
    if (kind === 'white') d[i] = w * 0.6;
    else if (kind === 'brown') {
      brown = (brown + 0.03 * w) / 1.03;
      d[i] = brown * 3.2;
    } else {
      // Grit: separate little stones, each a click that rings for an instant.
      if (rng() < 0.0042) ringV += (rng() - 0.5) * 1.6 * rng();
      ringV += -ring * 0.12 - ringV * 0.16;
      ring += ringV;
      d[i] = clamp(ring * 0.9 + w * 0.035, -1, 1);
    }
  }
  // Blend the ends together so the loop has no click.
  const fade = Math.min(2000, n >> 3);
  for (let i = 0; i < fade; i++) d[i] = d[i] * (i / fade) + d[n - fade + i] * (1 - i / fade);
  return { buf, end: (n - fade) / ctx.sampleRate };
}

function roomImpulse(ctx, seconds, decay) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  const rng = makeRng(5);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      low += (rng() * 2 - 1 - low) * lerp(0.7, 0.15, i / n);
      d[i] = low * (1 - i / n) ** decay;
    }
  }
  return buf;
}

function driveCurve(amount) {
  const c = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) {
    const x = (i / 511.5 - 1) * amount;
    c[i] = Math.tanh(x + 0.18 * x * x) / Math.tanh(amount);
  }
  return c;
}

const glide = (param, value, ctx, t = 0.04) => param.setTargetAtTime(value, now(ctx), t);

// ------------------------------------------------------------ one car's voice

class CarVoice {
  constructor(audio, pan) {
    this.audio = audio;
    const { ctx } = audio;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      this.out.connect(p).connect(audio.sfx);
    } else this.out.connect(audio.sfx);

    // Engine: a firing pulse, an octave of growl under it and a little rasp,
    // pushed through soft clipping and a filter that opens with the throttle.
    this.osc = [];
    const mix = ctx.createGain();
    for (const [type, ratio, level, detune] of [['sawtooth', 1, 0.42, 0], ['sawtooth', 0.5, 0.5, 7], ['square', 1.5, 0.12, -5], ['triangle', 0.25, 0.5, 0], ['sawtooth', 2.01, 0.12, 0]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(mix);
      o.start();
      this.osc.push({ o, ratio });
    }
    // Uneven firing makes it sound like four cylinders rather than an organ.
    this.lump = ctx.createOscillator();
    this.lump.type = 'square';
    this.lumpGain = ctx.createGain();
    this.lumpGain.gain.value = 0.16;
    const throb = ctx.createGain();
    this.lump.connect(this.lumpGain).connect(throb.gain);
    this.lump.start();
    this.shaper = ctx.createWaveShaper();
    this.shaper.curve = driveCurve(2.6);
    this.engineTone = ctx.createBiquadFilter();
    this.engineTone.type = 'lowpass';
    this.engineTone.Q.value = 1.2;
    this.body = ctx.createBiquadFilter();
    this.body.type = 'peaking';
    this.body.frequency.value = 190;
    this.body.gain.value = 7;
    this.body.Q.value = 0.9;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    mix.connect(throb).connect(this.shaper).connect(this.engineTone).connect(this.body).connect(this.engineGain).connect(this.out);

    this.intake = this.noise('white', 'bandpass', 900, 1.4);
    this.gravel = this.noise('grit', 'bandpass', 1500, 0.5);
    this.rumble = this.noise('brown', 'lowpass', 160, 0.7);
    this.scrape = this.noise('white', 'bandpass', 2100, 1.1);
    this.wind = this.noise('white', 'bandpass', 520, 0.45);

    // Tarmac squeal: two close tones that wander against each other.
    this.squeal = ctx.createGain();
    this.squeal.gain.value = 0;
    this.squealOsc = [760, 1010].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = i ? 'triangle' : 'sawtooth';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i ? 0.5 : 0.22;
      o.connect(g).connect(this.squeal);
      o.start();
      return o;
    });
    const sq = ctx.createBiquadFilter();
    sq.type = 'bandpass';
    sq.frequency.value = 1100;
    sq.Q.value = 1.6;
    this.squeal.connect(sq).connect(this.out);
    this.cut = 0;
    this.wasThrottle = 0;
  }

  noise(kind, type, freq, q) {
    const { ctx, buffers } = this.audio;
    const s = ctx.createBufferSource();
    s.buffer = buffers[kind].buf;
    s.loop = true;
    s.loopEnd = buffers[kind].end;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    s.connect(f).connect(g).connect(this.out);
    s.start(0, Math.random() * buffers[kind].end);
    return { s, f, g };
  }

  update(car, surface, dt) {
    const { ctx } = this.audio;
    const set = (p, v, t) => glide(p, v, ctx, t);
    const rpm = clamp(car.rpm, 0.1, 1.1);
    const thr = car.throttle;
    const speed = car.speed;
    const v = clamp01(speed / 42);
    const slide = car.air ? 0 : clamp01(Math.abs(car.slip) * 2.4 - 0.12 + (car.hand && speed > 3 ? 0.55 : 0)) * clamp01(speed / 8) + car.spin * 0.35;
    const onRoad = car.air ? 0 : 1 - car.ground.rough;
    const rough = car.air ? 0 : car.ground.rough;

    this.cut = Math.max(0, this.cut - dt);
    const f0 = 34 + rpm * 148;
    for (const { o, ratio } of this.osc) set(o.frequency, f0 * ratio, 0.025);
    set(this.lump.frequency, f0 * 0.25, 0.03);
    set(this.lumpGain.gain, lerp(0.3, 0.08, rpm));
    set(this.engineTone.frequency, 260 + rpm * 1500 + thr * rpm * 2300, 0.05);
    const load = this.cut > 0 ? 0.25 : 0.42 + 0.58 * thr;
    set(this.engineGain.gain, 0.2 * load * (0.65 + 0.35 * rpm), this.cut > 0 ? 0.012 : 0.04);
    set(this.intake.f.frequency, 500 + rpm * 1500);
    set(this.intake.g.gain, 0.05 * thr * rpm);

    const loud = { Gravel: 1, Sand: 0.65, 'Packed snow': 0.55, Tarmac: 0.16, Cinder: 1.05 }[surface] ?? 1;
    const pitch = { Gravel: 1700, Sand: 900, 'Packed snow': 620, Tarmac: 1200, Cinder: 1350 }[surface] ?? 1500;
    set(this.gravel.f.frequency, pitch * (0.7 + v * 0.7));
    set(this.gravel.g.gain, (onRoad * loud + rough * 0.8) * (0.1 + slide * 0.25) * Math.min(1, speed / 10) * 2.1);
    this.gravel.s.playbackRate.setTargetAtTime(0.6 + v * 0.9, now(ctx), 0.1);
    set(this.rumble.g.gain, (0.1 * onRoad + 0.55 * rough) * v * 1.3);
    const tar = surface === 'Tarmac' ? onRoad : 0;
    set(this.scrape.f.frequency, surface === 'Packed snow' ? 1200 : 1500 + slide * 1100);
    set(this.scrape.g.gain, slide * (tar ? 0.05 : 0.17) * (surface === 'Packed snow' ? 0.7 : 1));
    set(this.squeal.gain, tar * clamp01(slide * 1.3 - 0.15) * 0.085, 0.05);
    this.squealOsc.forEach((o, i) => set(o.frequency, (i ? 1010 : 760) * (0.86 + 0.2 * v + 0.05 * Math.sin(now(ctx) * (9 + i * 4)))));
    set(this.wind.f.frequency, 380 + v * 700);
    set(this.wind.g.gain, v * v * 0.13 + (car.air ? 0.05 * v : 0));

    // Lifting off at high revs pops and burbles.
    if (this.wasThrottle > 0.6 && thr < 0.3 && rpm > 0.62) this.pops = 3;
    if (this.pops > 0 && Math.random() < dt * 14) {
      this.pops--;
      this.audio.burst({ freq: 420 + Math.random() * 500, q: 1.1, gain: 0.2, time: 0.05, to: this.out });
    }
    this.wasThrottle = thr;
  }

  shift(up) {
    this.cut = up ? 0.09 : 0.04;
    this.audio.burst({ freq: up ? 1500 : 900, q: 2, gain: 0.07, time: 0.035, to: this.out });
    if (up && Math.random() < 0.6) this.audio.burst({ freq: 480, q: 0.9, gain: 0.2, time: 0.07, to: this.out, wait: 0.05 });
  }
  level(v) {
    glide(this.out.gain, v, this.audio.ctx, 0.12);
  }
}

// ------------------------------------------------------------------- music

// Scale steps from the root, and four-bar chord loops as scale degrees.
const MOODS = {
  forest: { root: 45, scale: [0, 2, 3, 5, 7, 9, 10], bpm: 116, loops: [[0, 3, 6, 4], [0, 5, 3, 6]] },
  desert: { root: 43, scale: [0, 1, 4, 5, 7, 8, 10], bpm: 108, loops: [[0, 1, 0, 6], [0, 5, 1, 0]] },
  snow: { root: 48, scale: [0, 2, 4, 6, 7, 9, 11], bpm: 112, loops: [[0, 1, 4, 5], [5, 1, 0, 4]] },
  coast: { root: 47, scale: [0, 2, 4, 5, 7, 9, 11], bpm: 120, loops: [[0, 4, 5, 3], [3, 0, 4, 5]] },
  peaks: { root: 41, scale: [0, 2, 3, 5, 7, 8, 11], bpm: 126, loops: [[0, 5, 3, 4], [0, 0, 5, 4]] },
};
const midi = (n) => 440 * 2 ** ((n - 69) / 12);

class Music {
  constructor(audio) {
    this.audio = audio;
    const { ctx } = audio;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.duck = ctx.createGain();
    this.out.connect(this.duck).connect(audio.musicBus);
    this.send = ctx.createGain();
    this.send.gain.value = 0.35;
    this.send.connect(audio.room);
    this.echo = ctx.createDelay(1);
    const fb = ctx.createGain();
    fb.gain.value = 0.36;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2300;
    this.echo.connect(tone).connect(fb).connect(this.echo);
    tone.connect(this.out);
    this.step = 0;
    this.playing = false;
    this.setMood('forest', 1);
  }

  setMood(region, seed) {
    this.mood = MOODS[region] ?? MOODS.forest;
    const rng = makeRng(seed);
    this.loops = this.mood.loops;
    this.echo.delayTime.value = (60 / this.mood.bpm) * 0.75;
    // A stage's own riff: which steps play, and which chord tone each one takes.
    this.riff = Array.from({ length: 16 }, (_, i) => (rng() < (i % 4 === 0 ? 0.85 : i % 2 ? 0.34 : 0.6) ? rng.pick([0, 1, 2, 2, 3, 4]) : -1));
    this.riff2 = this.riff.map((n) => (rng() < 0.3 ? rng.pick([-1, 0, 2, 3, 5]) : n));
    this.bass = Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : rng() < (i % 4 === 2 ? 0.7 : i % 2 ? 0.2 : 0.4) ? (rng() < 0.2 ? 2 : 1) : 0));
    this.kick = [1, 0, 0, 0, rng() < 0.5 ? 1 : 0, 0, rng() < 0.4 ? 1 : 0, 0, 1, 0, rng() < 0.6 ? 1 : 0, 0, rng() < 0.4 ? 1 : 0, 0, 0, 0];
  }

  /** mode: 'menu' is soft and drumless, 'race' has everything. */
  start(mode) {
    this.mode = mode;
    glide(this.out.gain, mode === 'menu' ? 0.5 : 0.62, this.audio.ctx, 0.5);
    if (this.playing) return;
    this.playing = true;
    this.step = 0;
    this.nextAt = now(this.audio.ctx) + 0.1;
  }
  stop() {
    this.playing = false;
    glide(this.out.gain, 0, this.audio.ctx, 0.25);
  }

  note(degree, octave = 0) {
    const s = this.mood.scale;
    const o = Math.floor(degree / s.length);
    return this.mood.root + s[degree - o * s.length] + 12 * (o + octave);
  }

  /** Schedule everything due in the next moment. Call often. */
  update() {
    if (!this.playing) return;
    const { ctx } = this.audio;
    if (this.nextAt < now(ctx) - 0.3) this.nextAt = now(ctx) + 0.05; // was asleep
    while (this.nextAt < now(ctx) + 0.14) {
      this.tick(this.nextAt, this.step);
      const s16 = 60 / this.mood.bpm / 4;
      this.nextAt += this.step % 2 ? s16 * 0.94 : s16 * 1.06;
      this.step++;
    }
  }

  tick(t, step) {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const part = Math.floor(bar / 8) % 4; // the arrangement changes every eight bars
    const loop = this.loops[Math.floor(bar / 16) % this.loops.length];
    const chord = loop[bar % 4];
    const race = this.mode === 'race';
    const { audio } = this;
    const beat = 60 / this.mood.bpm;

    if (s === 0) this.pad([0, 2, 4, part % 2 ? 6 : 4].map((d) => this.note(chord + d, 1)), t, beat * 4, race ? 0.05 : 0.085);
    if (this.bass[s] && (race || s % 8 === 0)) this.bassNote(this.note(chord, this.bass[s] - 2), t, beat * (race ? 0.32 : 1.2), race ? 0.3 : 0.2);
    const riff = bar % 4 === 3 ? this.riff2 : this.riff;
    if (riff[s] >= 0 && (part !== 0 || !race) && (race || s % 2 === 0)) this.pluck(this.note(chord + riff[s] * 2 - (riff[s] > 3 ? 1 : 0), 2), t, race ? 0.075 : 0.06, s % 4 === 0);
    if (!race) return;
    if (this.kick[s]) this.kickDrum(t);
    if (s === 4 || s === 12) audio.burst({ freq: 1900, q: 0.6, gain: 0.2, time: 0.13, to: this.out, at: t });
    if (part !== 0 || bar > 1) if (s % 2 === 0 || (part === 2 && s % 4 === 3)) audio.burst({ freq: 8200, q: 0.8, gain: s % 4 === 2 ? 0.085 : 0.045, time: s % 8 === 6 ? 0.09 : 0.03, to: this.out, at: t });
    if (bar % 8 === 7 && s > 11) audio.burst({ freq: 900 + s * 90, q: 1.2, gain: 0.16, time: 0.09, to: this.out, at: t });
  }

  voice(type, freq, t, attack, hold, gain, filter, to = this.out) {
    const { ctx } = this.audio;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setTargetAtTime(0, t + attack + hold * 0.4, hold * 0.3);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(filter[0], t);
    f.frequency.setTargetAtTime(filter[1], t, filter[2]);
    o.connect(f).connect(g).connect(to);
    o.start(t);
    o.stop(t + attack + hold * 2 + 0.1);
    return { o, g };
  }
  pad(notes, t, len, gain) {
    for (const n of notes)
      for (const d of [-6, 6]) {
        const { o, g } = this.voice('sawtooth', midi(n), t, len * 0.25, len * 0.75, gain * 0.5, [500, 1100, len * 0.4]);
        o.detune.value = d;
        g.connect(this.send);
      }
  }
  bassNote(n, t, len, gain) {
    this.voice('sawtooth', midi(n), t, 0.006, len, gain, [900, 220, 0.09]);
    this.voice('sine', midi(n), t, 0.006, len, gain * 0.8, [2000, 2000, 1]);
  }
  pluck(n, t, gain, strong) {
    const { g } = this.voice('square', midi(n), t, 0.004, 0.16, gain, [strong ? 3400 : 2300, 500, 0.08]);
    g.connect(this.echo);
    g.connect(this.send);
  }
  kickDrum(t) {
    const { ctx } = this.audio;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.26);
  }
}

// ---------------------------------------------------------------- the lot

export class Audio {
  constructor() {
    this.ctx = null;
    this.volume = { music: 0.5, sound: 0.8 };
    this.muted = false;
  }

  /** Browsers only allow sound after a press, so this runs on the first one. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AC) return;
    let ctx;
    try {
      ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      return; // no sound device: play silently
    }
    this.ctx = ctx;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.room = ctx.createConvolver();
    this.room.buffer = roomImpulse(ctx, 1.7, 2.4);
    this.roomGain = ctx.createGain();
    this.roomGain.gain.value = 0.5;
    this.room.connect(this.roomGain).connect(this.musicBus);
    this.buffers = { white: noiseBuffer(ctx, 2.1, 'white'), brown: noiseBuffer(ctx, 3.3, 'brown'), grit: noiseBuffer(ctx, 2.7, 'grit') };
    this.voices = [new CarVoice(this, 0), new CarVoice(this, 0.55)];
    this.music = new Music(this);
    this.setVolume(this.volume);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (this.wanted) this.playMusic(...this.wanted);
  }

  setVolume(v) {
    this.volume = { ...this.volume, ...v };
    if (!this.ctx) return;
    glide(this.master.gain, this.muted ? 0 : 0.9, this.ctx);
    glide(this.sfx.gain, this.volume.sound, this.ctx);
    glide(this.musicBus.gain, this.volume.music * 0.8, this.ctx);
  }
  toggleMute() {
    this.muted = !this.muted;
    this.setVolume({});
    return this.muted;
  }

  playMusic(mode, region, seed) {
    this.wanted = [mode, region, seed];
    if (!this.ctx) return;
    this.music.setMood(region, seed);
    this.music.start(mode);
  }
  /** Quieten everything but the interface while the game is paused. */
  pause(on) {
    if (!this.ctx) return;
    glide(this.music.duck.gain, on ? 0.25 : 1, this.ctx, 0.1);
    if (on) this.quiet();
  }
  quiet() {
    if (this.ctx) this.voices.forEach((v) => v.level(0));
  }

  /** cars: one or two. level 0..1 is how close the car feels (the menu is far). */
  update(cars, surface, dt, level = 1) {
    if (!this.ctx) return;
    this.music.update();
    this.voices.forEach((voice, i) => {
      const car = cars[i];
      if (!car) return voice.level(0);
      voice.level(level * (cars.length > 1 ? 0.7 : 1));
      voice.update(car, surface, dt);
    });
  }

  /** A shaped puff of noise: the basis of most short sounds. */
  burst({ freq, q = 1, gain = 0.3, time = 0.1, to = this.sfx, wait = 0, at, type = 'bandpass', sweep }) {
    if (!this.ctx) return;
    const { ctx } = this;
    const t = at ?? now(ctx) + wait;
    const s = ctx.createBufferSource();
    s.buffer = this.buffers.white.buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + time);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.004 + time * 2);
    s.connect(f).connect(g).connect(to);
    s.start(t, Math.random() * 1.5);
    s.stop(t + time * 2 + 0.05);
  }

  tone(freq, { gain = 0.2, time = 0.12, type = 'triangle', wait = 0, to = freq, out = this.sfx } = {}) {
    if (!this.ctx) return;
    const { ctx } = this;
    const t = now(ctx) + wait;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to !== freq) o.frequency.exponentialRampToValueAtTime(to, t + time);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + time * 1.8);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + time * 1.8 + 0.05);
  }

  // ---- things that happen
  shift(i, up) {
    this.voices?.[i]?.shift(up);
  }
  hit(power, kind) {
    const wood = kind === 'pine' || kind === 'tree' || kind === 'palm' || kind === 'bare' || kind === 'cactus';
    this.tone(wood ? 120 : 85, { to: 38, gain: 0.25 + 0.55 * power, time: 0.18, type: 'sine' });
    this.burst({ freq: wood ? 700 : 1200, q: 0.7, gain: 0.25 + 0.5 * power, time: 0.09 + power * 0.1, sweep: 240 });
    if (power > 0.25) {
      this.burst({ freq: 3400, q: 3, gain: 0.16 * power, time: 0.16, wait: 0.02 });
      for (const [f, w] of [[431, 0.01], [683, 0.03], [1130, 0.05]]) this.tone(f * (0.9 + Math.random() * 0.2), { gain: 0.05 * power, time: 0.14, type: 'square', wait: w });
    }
  }
  land(power) {
    this.tone(100, { to: 42, gain: 0.18 + 0.5 * power, time: 0.14, type: 'sine' });
    this.burst({ freq: 500, q: 0.5, gain: 0.12 + 0.4 * power, time: 0.12, sweep: 160 });
  }
  gate() {
    this.tone(880, { gain: 0.09, time: 0.07 });
    this.tone(1318, { gain: 0.09, time: 0.12, wait: 0.06 });
  }
  miss() {
    this.tone(233, { gain: 0.2, time: 0.16, type: 'sawtooth', to: 200 });
    this.tone(165, { gain: 0.2, time: 0.26, type: 'sawtooth', wait: 0.15, to: 140 });
  }
  resetCar() {
    this.burst({ freq: 400, q: 1, gain: 0.2, time: 0.22, sweep: 2400 });
  }
  count(go) {
    this.tone(go ? 988 : 494, { gain: 0.24, time: go ? 0.42 : 0.14, type: 'square' });
    if (go) this.tone(1482, { gain: 0.1, time: 0.42 });
  }
  finish(good) {
    const notes = good ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    notes.forEach((f, i) => {
      this.tone(f, { gain: 0.17, time: 0.26, wait: i * 0.09 });
      this.tone(f / 2, { gain: 0.1, time: 0.26, type: 'square', wait: i * 0.09 });
    });
  }
  click(kind = 'move') {
    if (kind === 'move') this.tone(620, { gain: 0.045, time: 0.03 });
    else if (kind === 'ok') {
      this.tone(520, { gain: 0.08, time: 0.05 });
      this.tone(780, { gain: 0.08, time: 0.08, wait: 0.05 });
    } else if (kind === 'buy') [660, 880, 1175].forEach((f, i) => this.tone(f, { gain: 0.1, time: 0.09, wait: i * 0.06 }));
    else this.tone(190, { gain: 0.1, time: 0.1, type: 'square', to: 150 });
  }
}
