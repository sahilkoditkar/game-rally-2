// Moving extras: dust, steam, tyre marks and whatever is drifting in the air.

import * as THREE from '../vendor/three.module.min.js';
import { time } from './scenery.js';

/** A fixed pool of soft round puffs, updated on the CPU. */
export class Puffs {
  constructor(max = 700) {
    this.max = max;
    this.next = 0;
    this.live = [];
    for (let i = 0; i < max; i++) this.live.push({ age: 1, life: 0 });
    const geo = (this.geo = new THREE.BufferGeometry());
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('tint', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 tint; uniform float scale; varying vec4 c;
        void main(){ c=tint; vec4 m=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*m;
          gl_PointSize = min(size*scale/max(.5,-m.z), scale*.5); c.a *= smoothstep(1.2,5.,-m.z); }`,
      fragmentShader: `varying vec4 c; void main(){ vec2 p=gl_PointCoord-.5; float r=length(p)*2.;
        float a=c.a*smoothstep(1.,.25,r); if(a<.004) discard; gl_FragColor=vec4(c.rgb*(1.05-p.y*.35),a);
        #include <colorspace_fragment>
      }`,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  spawn(x, y, z, vx, vy, vz, { color, size = 0.6, grow = 2, life = 1, alpha = 0.5, fall = 0 }) {
    const p = this.live[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { x, y, z, vx, vy, vz, r: color.r, g: color.g, b: color.b, size, grow, life, alpha, fall, age: 0 });
  }

  clear() {
    for (const p of this.live) p.age = p.life + 1;
  }

  update(dt) {
    const drag = Math.exp(-1.6 * dt);
    for (let i = 0; i < this.max; i++) {
      const p = this.live[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.size[i] = 0;
        this.col[i * 4 + 3] = 0;
        continue;
      }
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag - p.fall * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.age / p.life;
      this.pos[i * 3] = p.x;
      this.pos[i * 3 + 1] = p.y;
      this.pos[i * 3 + 2] = p.z;
      this.size[i] = p.size + p.grow * Math.sqrt(t);
      this.col[i * 4] = p.r;
      this.col[i * 4 + 1] = p.g;
      this.col[i * 4 + 2] = p.b;
      this.col[i * 4 + 3] = p.alpha * (1 - t) * Math.min(1, t * 9);
    }
    for (const k of ['position', 'tint', 'size']) this.geo.attributes[k].needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

const REAR = 1.28; // metres behind the middle of the car
const TRACK = 0.74; // metres either side

/** Dust and stones from one car's back wheels. */
export class WheelDust {
  constructor(puffs, color, seaRoad) {
    this.puffs = puffs;
    this.color = new THREE.Color(color);
    this.clod = this.color.clone().multiplyScalar(0.55);
    this.thin = seaRoad; // tarmac: hardly any dust until you slide or leave it
    this.owed = 0;
  }
  update(car, dt, amount = 1) {
    if (car.air || car.speed < 2) return;
    const slide = Math.min(1, Math.abs(car.slip) * 2.2 + (car.hand ? 0.5 : 0) + car.spin * 0.6);
    const work = this.thin ? slide * 0.8 + car.ground.rough : 0.35 + slide * 1.2 + car.throttle * 0.15 + car.ground.rough * 0.5;
    this.owed += dt * amount * Math.min(1, car.speed / 16 + car.spin * 0.7) * work * 46;
    const sh = Math.sin(car.h);
    const ch = Math.cos(car.h);
    while (this.owed > 1) {
      this.owed--;
      const s = Math.random() < 0.5 ? TRACK : -TRACK;
      const x = car.x - sh * REAR - ch * s;
      const z = car.z - ch * REAR + sh * s;
      const r = () => Math.random() - 0.5;
      this.puffs.spawn(x + r() * 0.4, car.y + 0.12, z + r() * 0.4, car.vx * 0.32 + r() * 2.2, 0.7 + Math.random() * 1.5, car.vz * 0.32 + r() * 2.2, {
        color: this.color, size: 0.5, grow: 2.2 + slide * 2.4, life: 0.8 + Math.random() * 0.8, alpha: 0.24 + slide * 0.24,
      });
      if (Math.random() < 0.14 * (slide + 0.3))
        this.puffs.spawn(x, car.y + 0.1, z, car.vx * 0.5 + r() * 5, 2 + Math.random() * 3, car.vz * 0.5 + r() * 5, {
          color: this.clod, size: 0.13, grow: 0, life: 0.6, alpha: 0.95, fall: 13,
        });
    }
  }
  burst(car, power) {
    for (let i = 0; i < 10 + power * 22; i++) {
      const a = Math.random() * 6.28;
      const v = 1.5 + Math.random() * 5 * power;
      this.puffs.spawn(car.x + Math.sin(a), car.y + 0.15, car.z + Math.cos(a), car.vx * 0.4 + Math.sin(a) * v, 0.6 + Math.random() * 2.2, car.vz * 0.4 + Math.cos(a) * v, {
        color: i % 4 ? this.color : this.clod, size: i % 4 ? 0.6 : 0.16, grow: i % 4 ? 2.6 : 0, life: 0.7 + Math.random() * 0.6, alpha: i % 4 ? 0.4 : 0.9, fall: i % 4 ? 0 : 10,
      });
    }
  }
}

/** Two tyre marks behind a car, kept in one ring buffer. */
export class TyreMarks {
  constructor(color, max = 420) {
    this.max = max;
    this.head = 0;
    this.last = null;
    this.pos = new Float32Array(max * 2 * 4 * 3);
    this.alpha = new Float32Array(max * 2 * 4);
    const idx = [];
    for (let q = 0; q < max * 2; q++) idx.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 1, q * 4 + 3, q * 4 + 2);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
      uniforms: { color: { value: new THREE.Color(color) } },
      vertexShader: 'attribute float alpha; varying float a; void main(){ a=alpha; vec4 m=modelViewMatrix*vec4(position,1.); a*=smoothstep(130.,50.,-m.z); gl_Position=projectionMatrix*m; }',
      fragmentShader: 'uniform vec3 color; varying float a; void main(){ gl_FragColor=vec4(color,a);\n#include <colorspace_fragment>\n}',
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  clear() {
    this.alpha.fill(0);
    this.last = null;
    this.geo.attributes.alpha.needsUpdate = true;
  }
  update(car, track) {
    if (car.air) {
      this.last = null;
      return;
    }
    const sh = Math.sin(car.h);
    const ch = Math.cos(car.h);
    const now = [TRACK, -TRACK].map((s) => ({ x: car.x - sh * REAR - ch * s, z: car.z - ch * REAR + sh * s }));
    if (!this.last) {
      this.last = now.map((p) => ({ ...p, edge: null }));
      return;
    }
    const mx = now[0].x - this.last[0].x;
    const mz = now[0].z - this.last[0].z;
    const len = Math.hypot(mx, mz);
    if (len < 0.55) return;
    if (len > 6) {
      this.last = null;
      return;
    }
    const strength = Math.min(0.62, 0.1 + Math.abs(car.slip) * 1.3 + (car.hand ? 0.3 : 0) + car.braking * 0.2 + car.spin * 0.25);
    const nx = (-mz / len) * 0.13;
    const nz = (mx / len) * 0.13;
    now.forEach((p, w) => {
      const y = track.sample(p.x, p.z, tmp).y + 0.035;
      p.edge = [p.x + nx, y, p.z + nz, p.x - nx, y, p.z - nz];
      p.a = strength;
      const from = this.last[w].edge ?? p.edge;
      const q = (this.head * 2 + w) * 4;
      this.pos.set(from, q * 3);
      this.pos.set(p.edge, (q + 2) * 3);
      const a0 = this.last[w].a ?? strength;
      this.alpha.set([a0, a0, strength, strength], q);
    });
    this.head = (this.head + 1) % this.max;
    this.last = now;
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.alpha.needsUpdate = true;
  }
  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
const tmp = {};

/** Snow, leaves or embers in a box that wraps around the camera. */
export class AirBits {
  constructor(kind, night) {
    const look = {
      snow: { n: 1400, color: '#ffffff', size: 0.075, fall: 1.9, drift: 0.9, alpha: 0.85 },
      leaves: { n: 130, color: '#d8c463', size: 0.09, fall: 0.8, drift: 1.6, alpha: 0.75 },
      embers: { n: 260, color: '#ff9550', size: 0.06, fall: -0.7, drift: 1.2, alpha: 0.9 },
    }[kind];
    const pos = new Float32Array(look.n * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = Math.random() * 40;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        t: time, scale: { value: 600 }, color: { value: new THREE.Color(look.color).multiplyScalar(night ? 0.8 : 1) },
        size: { value: look.size }, fall: { value: look.fall }, drift: { value: look.drift }, alpha: { value: look.alpha },
      },
      vertexShader: `uniform float t,scale,size,fall,drift; varying float f;
        void main(){ vec3 p=position; float s=p.x*7.+p.z*3.;
          p.y-=fall*t*(.7+fract(s)*.6); p.x+=sin(t*.9+s)*drift; p.z+=cos(t*.7+s)*drift;
          p=mod(p-cameraPosition,40.)-20.+cameraPosition;
          vec4 m=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m;
          f=smoothstep(20.,12.,length(m.xyz))*smoothstep(.6,2.5,-m.z); gl_PointSize=max(1.,size*scale/max(.5,-m.z)); }`,
      fragmentShader: `uniform vec3 color; uniform float alpha; varying float f;
        void main(){ float a=alpha*f*smoothstep(1.,.5,length(gl_PointCoord-.5)*2.); if(a<.01) discard; gl_FragColor=vec4(color,a);
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }
  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
