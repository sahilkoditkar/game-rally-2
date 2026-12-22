// Runs the game: renderer, light and fog, the screens (boot, menu, countdown,
// race, finish) and the main loop.

import * as THREE from '../vendor/three.module.min.js';
import { Track, STAGES, REGIONS, SPACING, regionStages, stageById, dailyStage } from './track.js';
import { Car, STEP, autopilot, bumpCars } from './car.js';
import { CarModel } from './carmodel.js';
import { World, time } from './scenery.js';
import { Puffs, WheelDust, TyreMarks, AirBits } from './effects.js';
import { RunRules, MISS_PENALTY, RESET_PENALTY } from './rules.js';
import { NoteReader } from './notes.js';
import { save, persist, wipe, parTime, recordRun, recordRally } from './progress.js';
import { payFor, payForRally, bank, buyUpgrade, takePart, owns, itemFor, lookFor, RIVAL_LOOK, UPGRADES } from './economy.js';
import { GhostRecorder, saveGhost, loadGhost, wipeGhosts } from './ghost.js';
import { autoAccelerate } from './assist.js';
import { Tutorial } from './tutorial.js';
import { Quality } from './quality.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Hud } from './hud.js';
import { ChaseCam, ShowCam } from './camera.js';
import { localDate, clamp } from './util.js';
import * as ui from './ui.js';

const STUCK_TIME = 2.5; // seconds pinned in place before auto accelerate resets

const $ = (s) => document.querySelector(s);
const canvas = $('#view');
const settings = () => save.settings;
/** Auto accelerate: the player's choice, or on by default for thumbs. */
const autoOn = () => (game.mode === 'duel' && input.device === 'touch') || (settings().auto ?? input.coarse);
const buzz = (ms) => {
  if (settings().buzz && input.device === 'touch') navigator.vibrate?.(ms);
};

const rumble = (d, strong, weak, ms) => {
  if (settings().buzz) input.rumble(d.player, game.drivers.length === 2, strong, weak, ms);
};

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setScissorTest(true);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#ffffff', 100, 400);
const hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1);
const sun = new THREE.DirectionalLight('#ffffff', 2);
sun.castShadow = true;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.05;
Object.assign(sun.shadow.camera, { left: -46, right: 46, top: 46, bottom: -46, near: 10, far: 330 });
scene.add(hemi, sun, sun.target);

const audio = new Audio();
const input = new Input();
const showCam = new ShowCam();
const quality = new Quality(applyQuality, input.coarse ? 1 : 2); // phones start a step lower
const puffs = new Puffs();
scene.add(puffs.points);

const game = {
  screen: 'boot', // boot, menu, garage, settings, countdown, race, finish
  mode: 'stage', // stage, rally, daily, duel
  region: 'forest',
  stage: STAGES[0],
  tab: 'tune',
  paused: false,
  track: null,
  world: null,
  drivers: [], // everything about each car on the road
  par: 0,
  ghost: null,
  rally: null,
  clock: 0,
};

// ------------------------------------------------------------------ display

function applyQuality(q) {
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.ratio));
  sun.castShadow = q.shadow > 0;
  if (q.shadow && sun.shadow.mapSize.x !== q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  }
  resize();
}

const canvasSize = { w: 0, h: 0 };
function resize() {
  canvasSize.w = innerWidth;
  canvasSize.h = innerHeight;
  renderer.setSize(innerWidth, innerHeight, false);
}

const pmrem = new THREE.PMREMGenerator(renderer);
/** Film the stage's own sky and ground, for the paintwork to reflect. */
function makeReflections() {
  const { world, track } = game;
  game.env?.dispose();
  const room = new THREE.Scene();
  const sky = new THREE.Mesh(world.sky.geometry, world.sky.material);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1200, 24).rotateX(-Math.PI / 2).translate(0, -40, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(track.palette.groundA).lerp(new THREE.Color(track.palette.road), 0.5).multiplyScalar(0.55) }));
  room.add(sky, floor);
  renderer.setScissorTest(false);
  game.env = pmrem.fromScene(room, 0, 1, 2000);
  renderer.setScissorTest(true);
  floor.geometry.dispose();
  floor.material.dispose();
}

/** Light, sky and fog for the current stage. */
function applyLight() {
  const { track, world } = game;
  const p = track.palette;
  hemi.color.set(p.skyTop).lerp(new THREE.Color('#ffffff'), 0.55);
  hemi.groundColor.set(p.groundA).lerp(new THREE.Color('#ffffff'), 0.15);
  hemi.intensity = p.ambient * 1.4;
  sun.color.set(p.sun).lerp(new THREE.Color('#ffffff'), 0.25);
  sun.intensity = p.light;
  // A sun on the horizon looks right in the sky but would leave the road dark.
  const el = Math.max(0.46, p.sunEl);
  game.lightDir = new THREE.Vector3(Math.sin(p.sunAz) * Math.cos(el), Math.sin(el), Math.cos(p.sunAz) * Math.cos(el));
  scene.fog.color.copy(world.fogColor);
  document.documentElement.style.setProperty('--field', track.region.accent);
}

function drawView(camera, focus, x, y, w, h) {
  const { world, track } = game;
  const distance = quality.settings.distance * track.palette.fog;
  scene.fog.near = distance * 0.22;
  scene.fog.far = distance;
  world.prepare(camera, distance);
  // Shadows only cover the ground near the car. Moving them in whole texels
  // keeps their edges from crawling.
  const texel = 92 / sun.shadow.mapSize.x;
  const fx = Math.round((focus.x + Math.sin(focus.h) * 20) / texel) * texel;
  const fz = Math.round((focus.z + Math.cos(focus.h) * 20) / texel) * texel;
  sun.target.position.set(fx, focus.y, fz);
  sun.position.copy(sun.target.position).addScaledVector(game.lightDir, 160);
  puffs.mat.uniforms.scale.value = (h * renderer.getPixelRatio()) / Math.tan((camera.fov * Math.PI) / 360) / 2;
  if (game.airBits) game.airBits.mat.uniforms.scale.value = puffs.mat.uniforms.scale.value;
  renderer.setViewport(x, y, w, h);
  renderer.setScissor(x, y, w, h);
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------- stages

function loadStage(stage) {
  if (game.track?.stage.id === stage.id) return;
  clearDrivers();
  game.world?.dispose();
  if (game.airBits) {
    scene.remove(game.airBits.points);
    game.airBits.dispose();
    game.airBits = null;
  }
  puffs.clear();
  const track = (game.track = new Track(stage));
  game.world = new World(track);
  scene.add(game.world.group);
  if (track.palette.ambientFx !== 'none') {
    game.airBits = new AirBits(track.palette.ambientFx, track.palette.night);
    scene.add(game.airBits.points);
  }
  game.par = parTime(track);
  makeReflections();
  applyLight();
}

function clearDrivers() {
  for (const d of game.drivers) {
    d.model.dispose();
    scene.remove(d.marks.mesh);
    d.marks.dispose();
    d.hud?.remove();
  }
  game.drivers = [];
  game.ghostModel?.dispose();
  game.ghostModel = null;
  game.ghost = null;
}

function addDriver(player, { rival = false, levels = save.levels, lat = 0, idx } = {}) {
  const { track } = game;
  const car = new Car(track, levels);
  car.place(idx ?? track.startIdx - 2, lat);
  const model = new CarModel(rival ? RIVAL_LOOK(save.fitted.paint) : lookFor(), { env: game.env.texture, sheet: input.coarse ? 1024 : 2048 });
  if (track.palette.night) model.addHeadlight();
  scene.add(model.root);
  const p = track.palette;
  const marks = new TyreMarks(new THREE.Color(p.rut).multiplyScalar(track.sea ? 0.3 : 0.5));
  scene.add(marks.mesh);
  const d = {
    player, car, model, marks,
    dust: new WheelDust(puffs, p.dust, track.sea),
    cam: new ChaseCam(),
    input: { steer: 0, throttle: 0, brake: 0, hand: false },
    auto: {},
    rules: new RunRules(track),
    notes: new NoteReader(track.notes),
    done: 0,
  };
  d.cam.view = +settings().camera;
  game.drivers.push(d);
  return d;
}

// ------------------------------------------------------------------ screens

function setScreen(name) {
  // Leaving the garage takes off anything that was only being tried on.
  if (game.screen === 'garage' && name !== 'garage') wear(null);
  game.screen = name;
  document.body.dataset.screen = name;
  input.racing = name === 'race' || name === 'countdown';
  input.release();
}

function show(html) {
  $('#ui').innerHTML = html;
  focusMain();
}
/** Ready for the Enter key or a gamepad; pointless, and a stray ring, on touch. */
function focusMain() {
  if (input.device !== 'touch') $('#ui [data-main]')?.focus({ preventScroll: true });
}

function selectedStage() {
  if (game.mode === 'daily') return dailyStage(localDate());
  if (game.mode === 'rally') return regionStages(game.region)[0];
  const pick = stageById(game.pick?.[game.region]);
  return pick ?? regionStages(game.region)[0];
}

function openMenu() {
  game.rally = null;
  game.paused = false;
  setScreen('menu');
  const stage = selectedStage();
  game.stage = stage;
  const ready = game.track?.stage.id === stage.id;
  document.documentElement.style.setProperty('--field', REGIONS[stage.region].accent);
  const draw = () => show(ui.menuScreen({ ...game, track: game.track?.stage.id === stage.id ? game.track : null }));
  draw();
  const build = () => {
    if (game.stage !== stage || !['menu', 'garage', 'settings'].includes(game.screen)) return;
    loadStage(stage);
    startShow();
    if (game.screen === 'menu') $('#brief').innerHTML = ui.brief(game);
    focusMain();
  };
  clearTimeout(game.building);
  // Let the menu paint first, and skip stages that are only being passed over.
  if (ready) build();
  else game.building = setTimeout(build, 130);
}

/** The car driving itself behind the menu. */
function startShow() {
  clearDrivers();
  game.world.resetGates();
  puffs.clear();
  const d = addDriver(0, { idx: game.track.startIdx + 6 });
  d.car.place(game.track.startIdx + 6, 0, 14);
  audio.playMusic('menu', game.stage.region, game.stage.seed);
}

function openGarage() {
  setScreen('garage');
  lookAt(null);
}
/** Show an upgrade or part before it is bought; null goes back to the real car. */
function lookAt(id) {
  wear(id);
  redrawKeepingPlace(ui.garageScreen(game.tab, id));
  // The card may have opened on top of what was pressed.
  if (id) $('.item[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
}
function wear(id) {
  const { tab } = game;
  const fitted = id && tab !== 'tune' ? { ...save.fitted, [tab]: id } : save.fitted;
  const worn = JSON.stringify(fitted);
  game.preview = id;
  showCam.focus = id ? (tab === 'tune' ? id : tab) : null;
  if (worn === (game.worn ?? JSON.stringify(save.fitted))) return;
  game.worn = worn;
  game.drivers[0]?.model.setLook(lookFor(fitted));
}

function begin() {
  if (game.building) clearTimeout(game.building);
  audio.unlock();
  game.rally = game.mode === 'rally' ? { region: game.region, leg: 0, legs: [] } : null;
  startRace(selectedStage());
}

function startRace(stage) {
  game.stage = stage;
  loadStage(stage);
  clearDrivers();
  puffs.clear();
  game.paused = false;
  const duel = game.mode === 'duel';
  const { track, world } = game;
  world.resetGates();
  // A duel is about the drivers, so both get a standard car.
  if (duel) {
    addDriver(0, { levels: {}, lat: -1.9 });
    addDriver(1, { levels: {}, lat: 1.9, rival: true });
  } else addDriver(0);
  $('#huds').className = duel ? 'two' : '';
  document.body.classList.toggle('split', duel);
  for (const d of game.drivers) {
    d.hud = new Hud($('#huds'), track, d.player);
    d.hud.el.classList.toggle('duo', duel);
    input.bindTouch(d.hud.el, d.player);
  }
  document.body.classList.toggle('auto', autoOn());
  game.recorder = duel ? null : new GhostRecorder();
  game.ghost = !duel && settings().ghost ? loadGhost(track) : null;
  if (game.ghost) {
    game.ghostModel = new CarModel(lookFor(), { ghost: true });
    scene.add(game.ghostModel.root);
  }
  game.auto = autoOn();
  game.tutorial = duel ? null : new Tutorial();
  game.gap = null;
  game.count = 3.6;
  game.lit = 0;
  accumulator = 0;
  show('');
  setScreen('countdown');
  audio.playMusic('race', stage.region, stage.seed);
  input.flush();
}

function finishRace() {
  setScreen('finish');
  const { stage, par, track } = game;
  if (game.mode === 'duel') {
    audio.finish(true);
    show(ui.duelScreen({ stage, runs: game.drivers.map((d) => d.rules) }));
    return;
  }
  const { rules } = game.drivers[0];
  const firstDaily = !!stage.daily && save.daily?.date !== stage.daily;
  const result = recordRun(stage, rules.total, par);
  if (result.pb) saveGhost(stage, game.recorder.encode(rules.total));
  const pay = payFor({ result, clean: rules.clean, stage, firstDaily });
  bank(pay);
  let rally = null;
  if (game.rally) {
    const r = game.rally;
    r.legs.push({ name: stage.name, time: rules.total });
    const stages = regionStages(r.region);
    rally = { driven: r.legs.length, total: r.legs.reduce((s, l) => s + l.time, 0), done: r.legs.length === stages.length, nextName: stages[r.legs.length]?.name };
  }
  audio.finish(!!result.gained || result.pb);
  const at = STAGES.indexOf(stage);
  show(ui.resultScreen({ stage, rules, result, par, pay, rally, next: at >= 0 ? STAGES[(at + 1) % STAGES.length] : null, track }));
}

function rallyNext() {
  const r = game.rally;
  const stages = regionStages(r.region);
  if (r.legs.length < stages.length) return startRace(stages[r.legs.length]);
  const total = r.legs.reduce((s, l) => s + l.time, 0);
  const result = recordRally(r.region, total);
  const pay = payForRally(result);
  bank(pay);
  audio.finish(result.pb);
  show(ui.rallyScreen({ region: r.region, legs: r.legs, total, result, pay }));
}

function setPause(on) {
  if (!input.racing || game.paused === on) return;
  game.paused = on;
  input.release();
  audio.pause(on);
  show(on ? ui.pauseScreen() : '');
}

function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 1800);
}

// ------------------------------------------------------------------ presses

const redrawKeepingPlace = (html) => {
  const side = $('.side');
  const top = side?.scrollTop ?? 0;
  const f = document.activeElement?.dataset;
  const mark = f?.act ? `[data-act="${f.act}"]${f.v ? `[data-v="${CSS.escape(f.v)}"]` : ''}` : null;
  $('#ui').innerHTML = html;
  if ($('.side')) $('.side').scrollTop = top;
  if (mark) $(mark)?.focus({ preventScroll: true });
};

const actions = {
  none() {},
  mode(v) {
    game.mode = v;
    openMenu();
  },
  region(v) {
    game.region = v;
    openMenu();
  },
  pick(v) {
    game.pick = { ...game.pick, [game.region]: v };
    openMenu();
  },
  start: begin,
  garage: openGarage,
  settings() {
    game.armed = false;
    setScreen('settings');
    show(ui.settingsScreen(false, autoOn()));
  },
  menu() {
    // Drop the finished race, so the stage starts its show again.
    openMenu();
  },
  tab(v) {
    game.tab = v;
    lookAt(null);
  },
  // Trying something on costs nothing. Only confirm spends credits.
  look(v) {
    const worn = game.tab !== 'tune' && save.fitted[game.tab] === v;
    lookAt(worn ? null : v);
  },
  unlook: () => lookAt(null),
  confirm() {
    const { tab, preview } = game;
    if (!preview) return;
    const owned = tab !== 'tune' && owns(tab, preview);
    if (!(tab === 'tune' ? buyUpgrade(preview) : takePart(tab, preview))) return audio.click('no');
    audio.click('buy');
    game.drivers[0]?.car.setLevels(save.levels);
    const name = tab === 'tune' ? `${UPGRADES[preview].name} level ${save.levels[preview]}` : itemFor(tab, preview).name;
    lookAt(null);
    toast(owned ? `${name} fitted` : `${name} bought and fitted`);
  },
  toggle(v) {
    settings()[v] = !(v === 'auto' ? autoOn() : settings()[v]);
    changed(v);
    redrawKeepingPlace(ui.settingsScreen(false, autoOn()));
  },
  tips() {
    save.seen = {};
    persist();
    toast('Tips will show on your next run');
  },
  wipe() {
    if (!game.armed) {
      game.armed = true;
      return redrawKeepingPlace(ui.settingsScreen(true, autoOn()));
    }
    game.armed = false;
    wipe();
    wipeGhosts();
    game.drivers[0]?.model.setLook(lookFor());
    redrawKeepingPlace(ui.settingsScreen(false, autoOn()));
    toast('Progress erased');
  },
  pause: () => setPause(true),
  resume: () => setPause(false),
  restart() {
    audio.pause(false);
    if (game.rally) {
      // A rally restarts from its first stage: it is one clock.
      game.rally = { region: game.rally.region, leg: 0, legs: [] };
      return startRace(regionStages(game.rally.region)[0]);
    }
    startRace(game.stage);
  },
  quit() {
    audio.pause(false);
    openMenu();
  },
  fullscreen() {
    if (document.fullscreenElement) return document.exitFullscreen();
    // Landscape suits driving; phones that cannot lock it just carry on.
    document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  },
  rallynext: rallyNext,
  next() {
    const next = STAGES[(STAGES.indexOf(game.stage) + 1) % STAGES.length];
    game.region = next.region;
    game.pick = { ...game.pick, [next.region]: next.id };
    startRace(next);
  },
};

function changed(key) {
  const s = settings();
  if (key === 'music' || key === 'sound') audio.setVolume({ music: s.music, sound: s.sound });
  if (key === 'quality') quality.setMode(s.quality);
  if (key === 'auto') document.body.classList.toggle('auto', autoOn());
  persist();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest?.('[data-act]');
  if (!el || el.disabled) return;
  audio.unlock();
  if (el.dataset.act !== 'confirm') audio.click(['start', 'restart', 'rallynext', 'next'].includes(el.dataset.act) ? 'ok' : 'move');
  actions[el.dataset.act]?.(el.dataset.v);
});
document.addEventListener('input', (e) => {
  const k = e.target.dataset?.set;
  if (!k) return;
  const v = e.target.value;
  settings()[k] = e.target.type === 'range' || k === 'camera' ? +v : v;
  changed(k);
});
addEventListener('pointerdown', (e) => {
  audio.unlock();
  input.device = e.pointerType === 'mouse' ? 'keyboard' : 'touch';
  document.body.classList.toggle('touch', input.device === 'touch');
});
// iOS only lets sound start when the finger comes up.
addEventListener('touchend', () => audio.unlock(), { passive: true });
for (const ev of ['gesturestart', 'contextmenu']) addEventListener(ev, (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    setPause(true);
    audio.quiet();
  }
});

input.onKey = (e) => {
  audio.unlock();
  if (e.code === 'KeyM') toast(audio.toggleMute() ? 'Sound off' : 'Sound on');
  if (input.racing) {
    if (e.code === 'Escape' || (e.code === 'KeyP' && game.mode !== 'duel')) setPause(!game.paused);
    if (e.code === 'KeyC' && !game.paused) cycleCamera();
    if (e.code === 'Escape' || !game.paused) return;
  } else if (e.code === 'Escape' && ['garage', 'settings', 'finish'].includes(game.screen)) return goBack();
  const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
  if (dir && !/^(INPUT|SELECT)$/.test(document.activeElement?.tagName)) {
    e.preventDefault();
    moveFocus(dir);
  }
};

/** Back out of a preview first, then out of the screen. */
function goBack() {
  if (game.screen === 'garage' && game.preview) lookAt(null);
  else openMenu();
}

function cycleCamera() {
  const view = (game.drivers[0].cam.view + 1) % 3;
  settings().camera = view;
  persist();
  for (const d of game.drivers) {
    d.cam.view = view;
    d.cam.snap();
  }
}

/** Arrow keys and the d-pad step to the nearest button that way. */
function moveFocus(dir) {
  const all = [...document.querySelectorAll('#ui button:not(:disabled), #ui input, #ui select')].filter((el) => el.offsetParent);
  if (!all.length) return;
  const cur = all.includes(document.activeElement) ? document.activeElement : null;
  if (!cur) return all[0].focus();
  const c = cur.getBoundingClientRect();
  const [cx, cy] = [c.left + c.width / 2, c.top + c.height / 2];
  const [dx, dy] = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir];
  let best = null;
  let score = Infinity;
  for (const el of all) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    // Measure to the nearest edge, so wide buttons are not unfairly far.
    const nx = clamp(cx, r.left, r.right) - cx;
    const ny = clamp(cy, r.top, r.bottom) - cy;
    const ox = r.left + r.width / 2 - cx;
    const oy = r.top + r.height / 2 - cy;
    if ((dx ? ox * dx : oy * dy) < 4) continue;
    const s = Math.abs(dx ? ox : oy) + 2.5 * Math.abs(dx ? ny : nx);
    if (s < score) {
      score = s;
      best = el;
    }
  }
  best?.focus();
}

function padMenu() {
  for (const p of input.menuPresses()) {
    if (input.racing && !game.paused) {
      if (p === 'start') setPause(true);
      continue;
    }
    if (['up', 'down', 'left', 'right'].includes(p)) moveFocus(p);
    else if (p === 'ok') document.activeElement?.closest?.('#ui') && document.activeElement.click();
    else if (p === 'start' && game.paused) setPause(false);
    else if (p === 'back') {
      if (game.paused) setPause(false);
      else if (game.screen !== 'menu') goBack();
    }
  }
}

// ------------------------------------------------------------------ physics

/** One fixed step of the world. Everything that affects a time happens here. */
function stepPhysics() {
  const { drivers, track, screen } = game;
  if (screen === 'countdown') return;
  const racing = screen === 'race';
  for (const d of drivers) {
    let inp;
    if (racing && !d.rules.finished) inp = d.input;
    else if (racing || screen === 'finish' || screen === 'garage') inp = autopilot(d.car, { stop: true, out: d.auto });
    else {
      inp = autopilot(d.car, { pace: 0.92, out: d.auto });
      if (d.car.idx > track.finishIdx + 20 || (d.car.speed < 0.5 && d.auto.throttle > 0.9 && (d.stuck = (d.stuck ?? 0) + STEP) > 3)) {
        d.car.place(track.startIdx + 6, 0, 14);
        d.stuck = 0;
        d.marks.last = null;
      }
    }
    if (racing && !d.rules.finished && game.auto) {
      // Work on a copy: the driver's own input is only read once per frame.
      Object.assign(d.auto, d.input);
      inp = autoAccelerate(d.car, d.auto);
      // Nobody is holding a throttle, so nobody would know to let go of it:
      // a car wedged against something is put back without being asked.
      d.stuck = d.car.speed < 1.2 && d.auto.throttle > 0.9 ? (d.stuck ?? 0) + STEP : 0;
      if (d.stuck > STUCK_TIME) {
        d.stuck = 0;
        resetCar(d, 'Stuck');
      }
    }
    d.car.step(STEP, inp);
  }
  if (drivers.length === 2) bumpCars(drivers[0].car, drivers[1].car);
  if (racing) {
    for (const d of drivers) {
      if (d.rules.finished) continue;
      for (const e of d.rules.step(d.car, STEP)) onRule(d, e);
      if (game.recorder && !d.rules.finished) game.recorder.step(d.car, d.rules);
    }
  }
  for (const d of drivers) {
    for (const e of d.car.events) onCar(d, e);
    d.car.events.length = 0;
  }
}

function onRule(d, e) {
  const { hud, rules } = d;
  if (e.type === 'gate' || e.type === 'miss') {
    const i = game.track.gates.indexOf(e.gate);
    const state = e.type === 'gate' ? 1 : 2;
    hud.gate(i, state);
    if (game.drivers.length === 1) game.world.setGate(i, state);
    if (state === 1) audio.gate();
    else {
      audio.miss();
      buzz([40, 50, 40]);
      hud.flash(`Missed gate +${MISS_PENALTY} s`, true);
    }
  } else if (e.type === 'lost') resetCar(d, e.why === 'sea' ? 'In the sea' : 'Off course');
  else if (e.type === 'finish') {
    game.recorder?.push(d.car, rules);
    hud.flash('Finish', false, 3);
    d.done = 0;
  }
}

function resetCar(d, why = 'Reset') {
  d.car.place(d.car.idx);
  d.rules.addReset();
  d.cam.snap();
  d.marks.last = null;
  d.hud.flash(`${why} +${RESET_PENALTY} s`, true);
  audio.resetCar();
}

function onCar(d, e) {
  if (game.screen === 'menu' || game.screen === 'garage' || game.screen === 'settings') return;
  if (e.type === 'shift') audio.shift(d.player, e.up);
  else if (e.type === 'hit') {
    audio.hit(e.power, e.kind);
    buzz(20 + e.power * 90);
    rumble(d, 0.3 + e.power, 0.4, 90 + e.power * 160);
    d.rules.hits++;
    if (e.power > 0.15) d.dust.burst(d.car, e.power);
  } else if (e.type === 'land' && e.power > 0.08) {
    audio.land(e.power);
    if (e.power > 0.25) buzz(18);
    rumble(d, e.power, 0.2, 110);
    d.dust.burst(d.car, e.power * 0.7);
  }
}

// ---------------------------------------------------------------- main loop

let last = 0;
let accumulator = 0;

function readInputs() {
  const duel = game.drivers.length === 2;
  for (const d of game.drivers) {
    input.read(d.player, duel, d.input);
    if (d.input.reset && game.screen === 'race' && !d.rules.finished) resetCar(d);
  }
  document.body.classList.toggle('touch', input.device === 'touch');
}

/** Once per screen refresh: catch the physics up, then draw. */
function frame(ms) {
  requestAnimationFrame(frame);
  const real = Math.min(1, (ms - last) / 1000 || 0);
  last = ms;
  // After a hitch, slow down rather than leap ahead.
  const dt = Math.min(real, 0.1);
  padMenu();
  // Phones change size without always saying so: turning, or a bar sliding away.
  if (canvasSize.w !== innerWidth || canvasSize.h !== innerHeight) resize();
  if (!game.track || !game.drivers.length) return;
  const { drivers, screen } = game;

  // Through a gamepad you feel the grass, and the tyres letting go.
  if (!game.paused && screen === 'race' && (game.feel = (game.feel ?? 0) + dt) > 0.1) {
    game.feel = 0;
    for (const { car, rules, player } of drivers) {
      const rub = car.air || rules.finished ? 0 : Math.min(1, car.speed / 15) * (car.ground.rough * 0.45 + Math.max(0, Math.abs(car.slip) - 0.15) * 0.5);
      if (rub > 0.04) rumble({ player }, rub * 0.5, rub, 120);
    }
  }

  if (!game.paused) {
    if (input.racing) readInputs();
    if (screen === 'countdown') countdown(dt);
    accumulator += dt;
    while (accumulator >= STEP) {
      stepPhysics();
      accumulator -= STEP;
    }
    time.value += dt;
    if (game.screen === 'race') watchFinish(dt);
  }
  input.flush();
  // stepPhysics may have replaced the drivers through a screen change.
  draw(game.paused ? 0 : dt, game.drivers.length ? game.drivers : drivers);
  quality.update(real);
}

function countdown(dt) {
  game.count -= dt;
  const lit = Math.min(3, Math.max(0, Math.floor(3.9 - game.count)));
  for (const d of game.drivers) {
    // Let the engine rev on the line without moving the car.
    d.car.throttle = d.input.throttle;
    d.car.rpm += (0.17 + d.input.throttle * 0.72 - d.car.rpm) * Math.min(1, dt * 7);
    d.hud.lights(game.count <= 0 ? 'go' : lit);
  }
  if (lit > game.lit) {
    game.lit = lit;
    audio.count(false);
  }
  if (game.count <= 0) {
    audio.count(true);
    setScreenRace();
  }
}
function setScreenRace() {
  // Keys held since the lights must keep working, so do not release them.
  game.screen = 'race';
  document.body.dataset.screen = 'race';
  accumulator = 0;
  game.since = 0;
}

/** Leave a moment after the line, and do not wait forever in a duel. */
function watchFinish(dt) {
  game.since += dt;
  if (game.since > 0.9) for (const d of game.drivers) d.hud.lights(null);
  for (const d of game.drivers) if (d.rules.finished) d.done += dt;
  const ins = game.drivers.filter((d) => d.rules.finished);
  if (ins.length === game.drivers.length && ins.every((d) => d.done > 1.7)) return finishRace();
  if (ins.length && ins.length < game.drivers.length) {
    const left = 30 - Math.max(...ins.map((d) => d.done));
    const other = game.drivers.find((d) => !d.rules.finished);
    if (left < 10) other.hud.flash(`${Math.ceil(left)}`, true, 0.3);
    if (left <= 0) finishRace();
  }
}

function draw(dt, drivers) {
  const alpha = clamp(accumulator / STEP, 0, 1);
  const { track, screen } = game;
  const show = !input.racing && screen !== 'finish';
  for (const d of drivers) {
    d.model.pose(d.car, screen === 'countdown' ? 1 : alpha);
    if (dt) {
      d.dust.update(d.car, dt, show ? 0.7 : 1);
      if (screen !== 'countdown') d.marks.update(d.car, track);
    }
  }
  if (dt) {
    steam(dt, drivers[0].car);
    puffs.update(dt);
  }
  drawGhost(drivers[0]);

  const w = innerWidth;
  const h = innerHeight;
  if (show) {
    const portrait = w < 760 && h > w;
    const side = document.querySelector('.side')?.getBoundingClientRect();
    const garage = screen === 'garage';
    const lowered = portrait && garage;
    const film = {
      garage,
      left: portrait ? 0 : (side?.width ?? 0) / w,
      card: garage && !lowered && !!game.preview,
      bottom: lowered ? 0.6 : (document.querySelector('#brief')?.getBoundingClientRect().height ?? 0) / h,
    };
    showCam.film(drivers[0].model.root, track, dt, w, h, film);
    const p = drivers[0].model.root.position;
    drawView(showCam.camera, { x: p.x, y: p.y, z: p.z, h: showCam.camera.rotation.y }, 0, 0, w, h);
  } else {
    const n = drivers.length;
    const across = w >= h;
    drivers.forEach((d, i) => {
      const vw = n === 2 && across ? w / 2 : w;
      const vh = n === 2 && !across ? h / 2 : h;
      const x = across ? i * vw : 0;
      const y = across ? 0 : (n - 1 - i) * vh;
      d.cam.follow(d.model.root, d.car, track, dt || 1e-4, vw / vh);
      const p = d.model.root.position;
      drawView(d.cam.camera, { x: p.x, y: p.y, z: p.z, h: d.cam.angle }, x, y, vw, vh);
    });
    if (screen !== 'finish') for (const d of drivers) updateHud(dt, d);
  }
  const loud = show || game.paused ? 0 : screen === 'finish' ? 0.35 : 1;
  audio.update(drivers.map((d) => d.car), track.region.surface, dt || 1e-3, loud);
}

function drawGhost(d) {
  const { ghost, ghostModel } = game;
  if (!ghost) return;
  const f = game.screen === 'race' || game.screen === 'countdown' ? ghost.at(game.screen === 'race' ? d.rules.raw : 0) : null;
  // Fade out of the way when it would sit on top of the player's car.
  const near = f ? Math.hypot(f.x - d.car.x, f.z - d.car.z) : 0;
  ghostModel.root.visible = !!f && near > 1.2;
  if (!f) return;
  ghostModel.poseGhost(f);
  ghostModel.mats.body.opacity = clamp((near - 1.2) / 7, 0, 1) * 0.3;
  game.ghostAt = ghostIdx(f);
}
const ghostIdx = (f) => {
  const i = game.track.nearest(f.x, f.z);
  return i < 0 ? game.ghostAt : i;
};

function updateHud(dt, d) {
  const { ghost, rally, tutorial, screen } = game;
  const s = settings();
  const notes = d.notes.update(d.car.idx);
  if (ghost && screen === 'race' && !d.rules.finished) {
    // Four times a second is as fast as anyone can read it.
    game.gapWait = (game.gapWait ?? 0) - dt;
    if (d.rules.raw > 2 && (game.gapWait <= 0 || game.gap === null)) {
      game.gap = ghost.gap(d.car.idx, d.rules.total);
      game.gapWait = 0.25;
    }
  }
  d.hud.update(dt, {
    car: d.car, rules: d.rules, notes, gap: game.gap, ghostIdx: ghost && screen === 'race' ? game.ghostAt : null, units: s.units,
    base: rally ? rally.legs.reduce((t, l) => t + l.time, 0) : 0, showNotes: s.notes,
  });
  if (tutorial && screen === 'race' && !d.rules.finished) {
    const g = game.track.gates[d.rules.nextGate];
    d.hud.tip(tutorial.update(dt, { car: d.car, rules: d.rules, next: notes[0], gateDist: g ? (g.idx - d.car.idx) * SPACING : 999 }, input.device, game.auto));
  } else d.hud.tip('');
}

const steamColor = new THREE.Color('#e9e2dc');
/** Volcanic vents near the car breathe out steam. */
function steam(dt, car) {
  for (const v of game.world.vents) {
    if (Math.abs(v.x - car.x) > 130 || Math.abs(v.z - car.z) > 130 || Math.random() > dt * 5) continue;
    puffs.spawn(v.x, v.y + 1.1 * v.s, v.z, Math.random() - 0.5, 3 + Math.random() * 1.6, Math.random() - 0.5, { color: steamColor, size: 0.9, grow: 4.5, life: 2.6, alpha: 0.3 });
  }
}

// --------------------------------------------------------------------- boot

async function boot() {
  document.body.classList.toggle('touch', input.coarse);
  audio.setVolume({ music: settings().music, sound: settings().sound });
  // Signs beside the road are drawn with this font, so have it ready.
  await Promise.race([
    Promise.all([500, 600, 800].map((w) => document.fonts.load(`${w} 20px "Saira Condensed"`))).catch(() => {}),
    new Promise((r) => setTimeout(r, 1500)),
  ]);
  quality.setMode(settings().quality);
  applyQuality(quality.settings);
  loadStage(selectedStage());
  openMenu();
  requestAnimationFrame(frame);
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  toast('Graphics were interrupted. Reload to carry on.');
});

/** Let the built-in driver take a race forward by some seconds, at once. */
function drive(seconds, pace = 1) {
  if (game.screen === 'countdown') game.count = 0;
  if (game.screen === 'countdown') countdown(0);
  for (let i = 0; i < seconds / STEP && game.screen === 'race'; i++) {
    for (const d of game.drivers) autopilot(d.car, { pace, out: d.input });
    stepPhysics();
  }
}

// For poking at the game from the console, and for the browser test.
globalThis.rookRally = { game, save, input, quality, actions, startRace, renderer, drive, view: (angle) => (showCam.fixed = angle) };

boot().catch((err) => {
  console.error(err);
  $('#ui').innerHTML = '<div class="boot"><h1>Rook Rally</h1><p>This browser could not start 3D graphics. Try another one, or turn on hardware acceleration.</p></div>';
});
