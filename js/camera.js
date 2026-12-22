// Cameras: one that chases a car, and one that films it from the side of the
// road for the menu and the garage.

import * as THREE from '../vendor/three.module.min.js';
import { clamp, damp, lerp, wrapAngle } from './util.js';

const VIEWS = [
  { back: 6, up: 2.3, aim: 1.1, ahead: 5 },
  { back: 8, up: 3.5, aim: 0.9, ahead: 6 },
  { bonnet: true, up: 1.2, forward: 0.95 },
];

export class ChaseCam {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.25, 1800);
    this.view = 0;
    this.time = 0;
    this.speed = 0;
    this.fresh = true;
    this.eye = new THREE.Vector3();
    this.look = new THREE.Vector3();
  }
  snap() {
    this.fresh = true;
  }

  /** Keeps enough to the sides in view whatever the shape of the window. */
  setFov(base, aspect) {
    const half = Math.tan((base * Math.PI) / 360);
    const need = 0.92 / aspect; // tan of half the least sideways view
    this.camera.fov = (Math.atan(clamp(Math.max(half, need), 0.1, 1.05)) * 360) / Math.PI;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  follow(root, car, track, dt, aspect) {
    const v = VIEWS[this.view];
    const p = root.position;
    const h = root.rotation.y;
    // Look partly where the car is going, not only where it points.
    const target = h - (car.vf > 2 ? car.slip * 0.72 : 0);
    if (this.fresh) {
      this.angle = target;
      this.lift = p.y;
      this.speed = car.speed;
      this.surge = 0;
    }
    this.angle += wrapAngle(target - this.angle) * damp(6, dt);
    this.lift += (p.y - this.lift) * damp(car.air ? 5 : 13, dt);
    this.speed += (car.speed - this.speed) * damp(3, dt);
    // Drops back when the car pulls away, closes up when it brakes.
    this.surge += (clamp(car.air ? 0 : car.ax, -12, 9) - this.surge) * damp(4.5, dt);
    this.fresh = false;
    this.time += dt;
    const fast = clamp(this.speed / 42, 0, 1);
    const shake = car.shake * 0.16 + fast * fast * 0.012;
    const sx = (Math.sin(this.time * 47) + Math.sin(this.time * 31.7)) * 0.5 * shake;
    const sy = (Math.sin(this.time * 53 + 1) + Math.sin(this.time * 37.3)) * 0.5 * shake;
    const s = Math.sin(this.angle);
    const c = Math.cos(this.angle);
    if (v.bonnet) {
      const hs = Math.sin(h);
      const hc = Math.cos(h);
      this.eye.set(p.x + hs * v.forward, p.y + v.up + sy * 0.6, p.z + hc * v.forward);
      this.look.set(this.eye.x + hs * 10 + sx, this.eye.y - 0.7 + Math.sin(-root.rotation.x) * 10 + sy, this.eye.z + hc * 10);
    } else {
      const back = v.back + fast * 0.9 + this.surge * 0.055;
      this.eye.set(p.x - s * back, this.lift + v.up, p.z - c * back);
      const floor = track.sample(this.eye.x, this.eye.z, tmp).y + 0.85;
      if (this.eye.y < floor) this.eye.y = floor;
      this.look.set(p.x + s * v.ahead + c * sx, lerp(this.lift, p.y, 0.5) + v.aim + sy, p.z + c * v.ahead - s * sx);
    }
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.look);
    if (!v.bonnet) this.camera.rotateZ((this.tilt = lerp(this.tilt ?? 0, clamp(car.yaw * 0.022, -0.04, 0.04), damp(5, dt))));
    this.setFov(58 + fast * 17, aspect);
  }
}
const tmp = {};

/** Is there a tree or rock close enough to a spot to fill the picture? */
function blocked(track, x, z) {
  for (const [ox, oz] of [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]])
    for (const c of track.collidersAt(x + ox, z + oz) ?? []) if (Math.hypot(c.x - x, c.z - z) < c.r + 2.4) return true;
  return false;
}

// Where to stand for each part: angle from the nose, distance, height.
const SPOTS = {
  paint: [0.95, 7, 1.9], wheels: [1.25, 5.6, 1.0], wing: [2.55, 6, 2.0], lights: [0.45, 5.8, 1.5], roof: [0.8, 6.2, 2.8], flaps: [2.2, 5.6, 1.0],
  engine: [0.4, 6, 2.0], tyres: [1.2, 5.6, 1.0], brakes: [1.35, 5.4, 0.95], suspension: [1.5, 6.4, 1.0],
};

/** Slow shots around the car for the menu, and a turntable for the garage. */
export class ShowCam {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.25, 1800);
    this.t = 0;
    this.eye = new THREE.Vector3();
  }
  /** panel: how much of the left and bottom of the window is covered, 0..1. */
  film(root, track, dt, w, h, { garage = false, card = false, left = 0, bottom = 0 }) {
    this.t += dt;
    const p = root.position;
    const cam = this.camera;
    let a;
    let d;
    let up;
    if (garage) {
      // Trying something on turns the camera to where it goes.
      const spot = SPOTS[this.focus];
      const want = spot ? { a: spot[0] + Math.sin(this.t * 0.6) * 0.16, d: spot[1], up: spot[2] } : { a: 0.75 + Math.sin(this.t * 0.22) * 1.5, d: 7.4, up: 1.75 + Math.sin(this.t * 0.17) * 0.45 };
      this.at ??= want;
      const f = damp(4, dt);
      for (const k in want) this.at[k] += (want[k] - this.at[k]) * f;
      a = root.rotation.y + (this.fixed ?? this.at.a);
      ({ d, up } = this.at);
    } else {
      const shot = Math.floor(this.t / 9) % 4;
      const u = (this.t / 9) % 1;
      const [from, turn, dist, rise] = [[2.75, 0.5, 10.5, 2.4], [0.55, -0.35, 9.5, 1.5], [-2.3, -0.6, 13, 4.4], [-0.7, 0.3, 10, 1.9]][shot];
      const h0 = root.rotation.y;
      if (shot !== this.shot) {
        this.shot = shot;
        this.base = h0;
      }
      this.base += wrapAngle(h0 - this.base) * damp(1.8, dt);
      a = this.base + from + turn * u;
      d = dist;
      up = rise;
    }
    let wide = clamp((h * 1.15) / (w * (1 - left)), 1, 2.1); // narrow windows need the camera further back
    if (card) wide = Math.max(wide, clamp(0.82 / (1 - bottom), 1, 1.9)); // and so do shallow ones
    // Step in front of any tree that would be in the way.
    if (garage) while (d * wide > 4.5 && blocked(track, p.x + Math.sin(a) * d * wide, p.z + Math.cos(a) * d * wide)) wide -= 0.05;
    this.eye.set(p.x + Math.sin(a) * d * wide, p.y + up, p.z + Math.cos(a) * d * wide);
    this.eye.y = Math.max(this.eye.y, track.sample(this.eye.x, this.eye.z, tmp).y + 0.9);
    cam.position.copy(this.eye);
    cam.lookAt(p.x, p.y + 0.75, p.z);
    cam.aspect = w / h;
    // Slide the picture so the car sits in the part that is not covered.
    cam.setViewOffset(w, h, (-left * w) / 2, (bottom * h) / 2, w, h);
    cam.updateProjectionMatrix();
  }
}
