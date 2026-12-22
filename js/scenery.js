// Turns a Track (plain data) into meshes: road, land, sea, sky and everything
// that stands beside the road.

import * as THREE from '../vendor/three.module.min.js';
import { clamp, lerp, smoothstep, makeRng, makeNoise } from './util.js';
import { SPACING, CELL, CHUNK } from './track.js';
import { box, cyl, cone, blob, merge, textTexture } from './shapes.js';

// Clock shared by every shader that moves.
export const time = { value: 0 };

const GRAIN = /* glsl */ `
  varying vec3 vGrainPos;
  float ghash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
  float gnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(ghash(i),ghash(i+vec2(1,0)),f.x),mix(ghash(i+vec2(0,1)),ghash(i+vec2(1,1)),f.x),f.y); }`;

/** Adds fine speckle to a ground material, so large faces do not look flat. */
function grainy(mat, strength, scale = 1) {
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrainPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrainPos = position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${GRAIN}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        { float far = exp(-length(vViewPosition) * .022);
          vec2 g = vGrainPos.xz * ${scale.toFixed(2)};
          float n = (gnoise(g*7.)*.55 + gnoise(g*2.1)*.45) * far + gnoise(g*.31)*.5 + (1.-far)*.5 - .75;
          diffuseColor.rgb *= 1. + n * ${strength.toFixed(2)}; }`,
      );
  };
  return mat;
}

const mixColor = (a, b, t) => a.clone().lerp(b, t);

export class World {
  constructor(track) {
    this.track = track;
    this.group = new THREE.Group();
    this.garbage = [];
    this.cullable = []; // { mesh, x, z, r } hidden when beyond the draw distance
    const p = (this.colors = {});
    for (const [k, v] of Object.entries(track.palette)) if (typeof v === 'string' && v[0] === '#') p[k] = new THREE.Color(v);
    this.fogColor = p.skyLow.clone();

    this.buildLand();
    this.buildRoad();
    this.buildSky();
    this.buildBackdrop();
    if (track.sea) this.buildSea();
    this.buildScenery();
    this.buildGates();
    this.buildArch('START', track.start, false);
    this.buildArch('FINISH', track.finish, true);
  }

  keep(...things) {
    this.garbage.push(...things);
    return things[0];
  }

  add(geo, mat, { cull = false, cast = false, receive = false } = {}) {
    this.keep(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    this.group.add(m);
    if (cull) {
      geo.computeBoundingSphere();
      const s = geo.boundingSphere;
      this.cullable.push({ mesh: m, x: s.center.x, z: s.center.z, r: s.radius });
    }
    return m;
  }

  // ----------------------------------------------------------------- land

  buildLand() {
    const { track, colors: c } = this;
    const g = track.grid;
    const mat = this.keep(grainy(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), 0.3));
    const noise = makeNoise(track.stage.seed + 31);
    const col = new THREE.Color();
    const region = track.stage.region;
    const hAt = (a, b) => g.height[clamp(b, 0, g.nz - 1) * g.nx + clamp(a, 0, g.nx - 1)];
    const isLive = (ca, cb) => ca >= 0 && cb >= 0 && ca < g.cx && cb < g.cz && g.live[cb * g.cx + ca];
    for (let cb = 0; cb < g.cz; cb++) {
      for (let ca = 0; ca < g.cx; ca++) {
        if (!isLive(ca, cb)) continue;
        const side = CHUNK + 1;
        const pos = new Float32Array(side * side * 3);
        const colr = new Float32Array(side * side * 3);
        let o = 0;
        for (let b = 0; b < side; b++) {
          for (let a = 0; a < side; a++, o += 3) {
            const gi = ca * CHUNK + a;
            const gj = cb * CHUNK + b;
            const x = g.x0 + gi * CELL;
            const z = g.z0 + gj * CELL;
            const y = hAt(gi, gj);
            pos[o] = x;
            pos[o + 1] = y;
            pos[o + 2] = z;
            // Neighbouring chunks that were never built have no heights to read.
            const l = isLive(Math.floor((gi - 1) / CHUNK), cb) ? hAt(gi - 1, gj) : y;
            const r = isLive(Math.floor((gi + 1) / CHUNK), cb) ? hAt(gi + 1, gj) : y;
            const d = isLive(ca, Math.floor((gj - 1) / CHUNK)) ? hAt(gi, gj - 1) : y;
            const u = isLive(ca, Math.floor((gj + 1) / CHUNK)) ? hAt(gi, gj + 1) : y;
            const steep = Math.hypot(r - l, u - d) / (2 * CELL);
            const patch = noise.fbm(x / 60, z / 60, 3) + 0.35 * noise(x / 9, z / 9);
            col.copy(c.groundA).lerp(c.groundB, smoothstep(-0.45, 0.5, patch));
            const rockAt = region === 'peaks' ? 0.42 : region === 'snow' ? 0.62 : 0.55;
            col.lerp(c.rock, smoothstep(rockAt, rockAt + 0.35, steep + patch * 0.12));
            const dist = g.dist[gj * g.nx + gi];
            col.lerp(c.verge, 0.85 * (1 - smoothstep(track.hw + 1, track.hw + 9, dist + patch * 4)));
            if (track.sea) col.lerp(c.sand, 1 - smoothstep(1.2, 3.4, y + patch));
            colr[o] = col.r;
            colr[o + 1] = col.g;
            colr[o + 2] = col.b;
          }
        }
        const idx = new Uint16Array(CHUNK * CHUNK * 6);
        let q = 0;
        for (let b = 0; b < CHUNK; b++) {
          for (let a = 0; a < CHUNK; a++) {
            const i = b * side + a;
            // Alternate the diagonal so slopes do not show a grain.
            if ((a + b) & 1) idx.set([i, i + side, i + 1, i + 1, i + side, i + side + 1], q);
            else idx.set([i, i + side + 1, i + 1, i, i + side, i + side + 1], q);
            q += 6;
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        geo.computeVertexNormals();
        this.add(geo, mat, { cull: true, receive: true });
      }
    }
  }

  // ----------------------------------------------------------------- road

  /** A strip that follows the road. rows: [lateral, lift, colour(i) or Color]. */
  strip(i0, i1, rows, mat, opts) {
    const { track } = this;
    const w = rows.length;
    const count = i1 - i0 + 1;
    const pos = new Float32Array(count * w * 3);
    const col = new Float32Array(count * w * 3);
    const idx = [];
    let o = 0;
    for (let i = i0; i <= i1; i++) {
      const rx = -Math.cos(track.h[i]);
      const rz = Math.sin(track.h[i]);
      for (let r = 0; r < w; r++, o += 3) {
        const [lat, lift, color] = rows[r];
        const y = typeof lift === 'function' ? lift(i) : track.y[i] + lift;
        pos[o] = track.x[i] + rx * lat;
        pos[o + 1] = y;
        pos[o + 2] = track.z[i] + rz * lat;
        const cc = typeof color === 'function' ? color(i, lat) : color;
        col[o] = cc.r;
        col[o + 1] = cc.g;
        col[o + 2] = cc.b;
      }
      if (i < i1)
        for (let r = 0; r < w - 1; r++) {
          const a = (i - i0) * w + r;
          idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1);
        }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // Lateral goes right as rows go on, so flip the winding to face up.
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return this.add(geo, mat, { cull: true, receive: true, ...opts });
  }

  buildRoad() {
    const { track, colors: c } = this;
    const { hw, n } = track;
    const noise = makeNoise(track.stage.seed + 71);
    const mat = this.keep(grainy(new THREE.MeshLambertMaterial({ vertexColors: true }), track.sea ? 0.16 : 0.34, 1.3));
    const col = new THREE.Color();
    const tone = (base) => (i, lat) => col.copy(base).multiplyScalar(1 + 0.13 * noise(i / 7, lat * 0.8) + 0.08 * noise(i / 31, 4));
    const mid = tone(c.road);
    const rut = tone(c.rut);
    const edge = tone(mixColor(c.road, c.verge, 0.6));
    const under = tone(c.verge);
    const foot = (i) => Math.min(track.y[i], track.baseY[i]) - 0.85;
    const rows = [
      [-hw - 1.9, foot, under], [-hw - 0.25, -0.05, edge], [-hw * 0.82, 0, mid], [-hw * 0.6, -0.01, mid],
      [-hw * 0.4, -0.03, rut], [-hw * 0.2, -0.01, mid], [0, 0.02, mid], [hw * 0.2, -0.01, mid],
      [hw * 0.4, -0.03, rut], [hw * 0.6, -0.01, mid], [hw * 0.82, 0, mid], [hw + 0.25, -0.05, edge], [hw + 1.9, foot, under],
    ];
    const step = 60;
    for (let i = 0; i < n - 1; i += step) this.strip(i, Math.min(n - 1, i + step), rows, mat);

    const paintMat = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    if (track.sea) {
      const white = new THREE.Color('#e9e6da');
      for (let i = 0; i < n - 1; i += step) {
        const j = Math.min(n - 1, i + step);
        for (const s of [-1, 1]) this.strip(i, j, [[s * (hw - 0.42) - 0.07, 0.025, white], [s * (hw - 0.42) + 0.07, 0.025, white]], paintMat);
      }
      for (let i = 4; i < n - 4; i += 6) this.strip(i, i + 2, [[-0.07, 0.045, white], [0.07, 0.045, white]], paintMat);
    }
    // A bright band on every lip so a jump can be read from a distance.
    const accent = new THREE.Color('#f2f0e6');
    for (const j of track.jumps)
      this.strip(j.idx - 1, j.idx, [[-hw * 0.95, 0.05, accent], [0, 0.07, accent], [hw * 0.95, 0.05, accent]], paintMat);
  }

  // ------------------------------------------------------------------ sky

  buildSky() {
    const { track, colors: c } = this;
    const p = track.palette;
    this.sunDir = new THREE.Vector3(
      Math.sin(p.sunAz) * Math.cos(p.sunEl), Math.sin(p.sunEl), Math.cos(p.sunAz) * Math.cos(p.sunEl),
    );
    const mat = this.keep(
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: c.skyTop }, low: { value: c.skyLow }, sun: { value: c.sun }, dir: { value: this.sunDir },
          cloud: { value: p.cloud }, night: { value: p.night }, t: time,
        },
        vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: /* glsl */ `
          uniform vec3 top,low,sun,dir; uniform float cloud,night,t; varying vec3 d;
          float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
          float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
            return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
          float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=n(p)*a; p=p*2.1+7.3; a*=.5; } return s; }
          void main(){
            vec3 v=normalize(d); float up=max(v.y,0.);
            vec3 c=mix(low,top,pow(smoothstep(0.,.62,up),.72));
            float s=max(dot(v,dir),0.);
            c+=sun*(pow(s,7.)*.22+pow(s,60.)*.3)*(1.-night*.75);
            float disc=night>.5?.99965:.9991;
            c=mix(c,mix(sun,vec3(1.),.6),smoothstep(disc,disc+.0003,s));
            vec2 q=v.xz/(up+.16);
            float cl=smoothstep(.72-cloud*.34,1.02-cloud*.2,fbm(q*1.5+t*.004)+.12*fbm(q*6.));
            vec3 lit=mix(low,vec3(1.),.45)+sun*pow(s,4.)*.25;
            c=mix(c,mix(lit,low*.5+top*.2,night*.8),cl*smoothstep(.02,.22,up)*.78);
            if(night>.5){
              vec2 g=v.xz/(up+.35)*95.; float st=h(floor(g)); vec2 f=fract(g)-.5;
              c+=smoothstep(.985,1.,st)*smoothstep(.22,.0,length(f))*smoothstep(.05,.3,up)*(1.-cl);
              float band=n(vec2(v.x*3.+t*.03,2.))*.35+.3;
              float a=smoothstep(.0,.08,up-band*.6)*exp(-max(0.,up-band*.6)*5.5);
              float ray=.45+.55*n(vec2(v.x*26.+t*.12,t*.05));
              c+=mix(vec3(.1,.85,.5),vec3(.45,.25,.8),smoothstep(.1,.5,up-band*.4))*a*ray*.55*smoothstep(-.35,.5,v.z);
            }
            gl_FragColor=vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.sky = this.add(new THREE.SphereGeometry(1500, 32, 20), mat);
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
  }

  /** Two rings of far hills that travel with the camera. */
  buildBackdrop() {
    const { track, colors: c } = this;
    const region = track.stage.region;
    const noise = makeNoise(track.stage.seed + 5);
    this.backdrop = new THREE.Group();
    this.group.add(this.backdrop);
    const mat = this.keep(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    const tall = { forest: 120, desert: 95, snow: 250, coast: 105, peaks: 190 }[region];
    const rings = [
      { r: 1250, h: tall * 1.25, near: c.hillB, k: 0 },
      { r: 950, h: tall * 0.62, near: c.hillA, k: 1 },
    ];
    for (const { r, h, near, k } of rings) {
      const seg = 160;
      const pos = [];
      const col = [];
      const idx = [];
      const foot = mixColor(near, c.skyLow, 0.86);
      const head = mixColor(near, c.skyLow, k ? 0.3 : 0.25);
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        const ca = Math.sin(a);
        const sa = Math.cos(a);
        let y = Math.abs(noise.fbm(ca * 3.2 + k * 9, sa * 3.2, 4)) * 1.9 + 0.12;
        if (region === 'desert') y = smoothstep(0.35, 0.5, y) * 0.55 + y * 0.3; // flat-topped mesas
        if (region === 'snow' || region === 'peaks') y += Math.abs(noise(ca * 11 + k, sa * 11)) * 0.35;
        if (track.sea) y *= smoothstep(-0.25, 0.3, -ca * track.seaSide); // leave the sea open
        const top = y * h;
        const capped = region === 'snow' ? mixColor(head, new THREE.Color('#ffffff'), 0.55) : head;
        for (const [yy, cc] of [[-90, foot], [top * 0.45, mixColor(foot, head, 0.6)], [top, capped]]) {
          pos.push(ca * r, yy, sa * r);
          col.push(cc.r, cc.g, cc.b);
        }
        if (i < seg)
          for (const s of [0, 1]) {
            const q = i * 3 + s;
            idx.push(q, q + 3, q + 1, q + 1, q + 3, q + 4);
          }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      this.keep(geo);
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = -9 + k;
      m.material.depthWrite = false;
      this.backdrop.add(m);
      if (region === 'peaks' && k === 0) this.addVolcano(head);
    }
  }

  addVolcano(head) {
    const { colors: c } = this;
    const dark = mixColor(head, c.hillA, 0.55);
    const foot = mixColor(dark, c.skyLow, 0.8);
    const glow = new THREE.Color('#ff7a33');
    const geo = merge([
      cyl(70, 460, 430, 14, (x, y) => (y > 0 ? dark : foot), { y: 125 }),
      cyl(52, 60, 14, 14, glow, { y: 336 }),
    ]);
    this.keep(geo);
    const front = this.keep(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, depthWrite: false }));
    const m = new THREE.Mesh(geo, front);
    m.position.set(330, 0, 1120);
    m.renderOrder = -8.5;
    m.frustumCulled = false;
    this.backdrop.add(m);
  }

  buildSea() {
    const { colors: c } = this;
    const mat = this.keep(
      new THREE.ShaderMaterial({
        uniforms: {
          near: { value: c.sea }, deep: { value: c.seaDeep }, sky: { value: c.skyLow }, sun: { value: c.sun },
          dir: { value: this.sunDir }, t: time, far: { value: 900 },
        },
        vertexShader: 'varying vec3 w; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }',
        fragmentShader: /* glsl */ `
          uniform vec3 near,deep,sky,sun,dir; uniform float t,far; varying vec3 w;
          float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
          float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
            return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
          float wave(vec2 p){ return n(p*.22+t*.35)+.5*n(p*.55-t*.5)+.25*n(p*1.3+t*.8); }
          void main(){
            vec3 v=cameraPosition-w; float d=length(v); v/=d;
            float e=.6, a=wave(w.xz); vec2 g=vec2(wave(w.xz+vec2(e,0.))-a,wave(w.xz+vec2(0.,e))-a)*exp(-d*.006);
            vec3 nn=normalize(vec3(-g.x*.55,1.,-g.y*.55));
            float fr=pow(1.-max(dot(nn,v),0.),4.);
            vec3 c=mix(mix(deep,near,.35+a*.4),sky,fr*.75);
            float sp=pow(max(dot(reflect(-dir,nn),v),0.),90.);
            c+=sun*sp*.9;
            c+=vec3(.5)*smoothstep(1.38,1.52,a)*exp(-d*.012);
            c=mix(c,sky,smoothstep(far*.25,far,d));
            gl_FragColor=vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.sea = this.add(new THREE.PlaneGeometry(2600, 2600).rotateX(-Math.PI / 2), mat);
    this.sea.frustumCulled = false;
  }

  // -------------------------------------------------------------- scenery

  buildScenery() {
    const { track, colors: c } = this;
    const models = makeModels(c, track.stage.region);
    const solid = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    const crowdMat = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    crowdMat.onBeforeCompile = (s) => {
      s.uniforms.t = time;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float t;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { float ph = instanceMatrix[3].x*3.1+instanceMatrix[3].z*1.7;
            float hop = max(0., sin(t*(5.+fract(ph)*3.)+ph)); transformed.y += hop*.2;
            if (position.y > 1.05 && abs(position.x) > .22) transformed.y += hop*.25; }`);
    };
    // Group by type and by patch of land, so far-off patches can be skipped.
    const PATCH = 110;
    const buckets = new Map();
    for (const o of track.objects) {
      const key = `${o.type}|${Math.floor(o.x / PATCH)}|${Math.floor(o.z / PATCH)}|${o.type === 'chevron' && o.flip ? 1 : Math.floor(o.v * (models[o.type]?.length ?? 1))}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(o);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    const shirts = ['#d8412f', '#2f6fd0', '#f0b429', '#f4f1ea', '#2c9c67', '#8a4fbf', '#e8743b'];
    for (const [key, list] of buckets) {
      const [type, , , variant] = key.split('|');
      const model = models[type]?.[Math.min(+variant, models[type].length - 1)];
      if (!model) continue;
      const small = ['tuft', 'bush', 'drift', 'log'].includes(type);
      const mesh = new THREE.InstancedMesh(model, type === 'fan' ? crowdMat : solid, list.length);
      let cx = 0;
      let cz = 0;
      list.forEach((o, i) => {
        q.setFromAxisAngle(up, o.r);
        const wide = o.s * (0.92 + 0.16 * ((o.v * 7) % 1));
        m.compose(pos.set(o.x, o.y - 0.06, o.z), q, scale.set(wide, o.s, wide));
        mesh.setMatrixAt(i, m);
        if (type === 'fan') tint.set(shirts[Math.floor(o.v * 97) % shirts.length]);
        else if (type === 'chevron' || type === 'lighthouse') tint.set('#fff');
        else tint.setScalar(0.84 + 0.3 * ((o.v * 13) % 1));
        mesh.setColorAt(i, tint);
        cx += o.x / list.length;
        cz += o.z / list.length;
      });
      mesh.castShadow = type !== 'tuft' && type !== 'mesa';
      mesh.receiveShadow = false;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
      this.garbage.push(mesh);
      this.cullable.push({ mesh, x: cx, z: cz, r: PATCH * 0.7, near: small ? 0.42 : type === 'fan' || type === 'chevron' ? 0.6 : 1 });
    }
    for (const list of Object.values(models)) this.keep(...list);
    this.vents = track.objects.filter((o) => o.type === 'vent');
  }

  // ---------------------------------------------------------------- gates

  buildGates() {
    const { track } = this;
    const n = track.gates.length;
    const poleGeo = this.keep(merge([
      cyl(0.055, 0.075, 3.3, 6, (x, y) => (Math.floor((y + 9) * 1.4) % 2 ? '#f4f2ea' : '#d63a2c'), { y: 1.65 }),
      cyl(0.3, 0.36, 0.2, 8, '#2a2a2c', { y: 0.08 }),
    ]));
    const flagGeo = this.keep(new THREE.PlaneGeometry(1.15, 0.72, 6, 1).translate(0.6, 2.86, 0));
    const poleMat = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    const flagMat = this.keep(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    flagMat.onBeforeCompile = (s) => {
      s.uniforms.t = time;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float t;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          transformed.z += sin(position.x*4. - t*7. + instanceMatrix[3].x)*.13*position.x;
          transformed.y -= position.x*.08;`);
    };
    this.poles = new THREE.InstancedMesh(poleGeo, poleMat, Math.max(1, n * 2));
    this.flags = new THREE.InstancedMesh(flagGeo, flagMat, Math.max(1, n * 2));
    this.poles.castShadow = true;
    const o = new THREE.Object3D();
    this.gateColors = ['#ff5a1f', '#33b26a', '#8d8d92'].map((x) => new THREE.Color(x));
    track.gates.forEach((g, i) => {
      [1, -1].forEach((side, j) => {
        o.position.set(g.x - Math.cos(g.h) * g.half * side, 0, g.z + Math.sin(g.h) * g.half * side);
        o.position.y = track.sample(o.position.x, o.position.z, {}).y;
        // Flags fly outwards, away from the road.
        o.rotation.set(0, side > 0 ? g.h + Math.PI : g.h, 0);
        o.updateMatrix();
        this.poles.setMatrixAt(i * 2 + j, o.matrix);
        this.flags.setMatrixAt(i * 2 + j, o.matrix);
        this.flags.setColorAt(i * 2 + j, this.gateColors[0]);
      });
    });
    this.poles.frustumCulled = this.flags.frustumCulled = false;
    this.group.add(this.poles, this.flags);
    this.garbage.push(this.poles, this.flags);
  }

  /** state: 0 ahead, 1 passed, 2 missed */
  setGate(i, state) {
    this.flags.setColorAt(i * 2, this.gateColors[state]);
    this.flags.setColorAt(i * 2 + 1, this.gateColors[state]);
    this.flags.instanceColor.needsUpdate = true;
  }
  resetGates() {
    for (let i = 0; i < this.track.gates.length; i++) this.setGate(i, 0);
  }

  buildArch(text, line, checks) {
    const { track } = this;
    const accent = track.region.accent;
    const g = new THREE.Group();
    const half = track.hw + 1.7;
    const tube = new THREE.CatmullRomCurve3(
      [[-half, -0.6], [-half, 3.6], [-half + 0.5, 5.1], [-half + 2, 5.75], [0, 5.9], [half - 2, 5.75], [half - 0.5, 5.1], [half, 3.6], [half, -0.6]]
        .map(([x, y]) => new THREE.Vector3(x, y, 0)),
    );
    const archMat = this.keep(new THREE.MeshLambertMaterial({ color: accent, flatShading: true }));
    const arch = new THREE.Mesh(this.keep(new THREE.TubeGeometry(tube, 36, 0.52, 8)), archMat);
    arch.castShadow = true;
    const tex = this.keep(textTexture(text, { bg: '#f6f4ee', fg: '#151515', checks }));
    const face = this.keep(new THREE.MeshBasicMaterial({ map: tex }));
    const board = this.keep(new THREE.PlaneGeometry(track.hw * 1.7, track.hw * 0.2125));
    // The sign reads correctly to a driver coming up the road, who faces +heading.
    const front = new THREE.Mesh(board, face);
    front.position.set(0, 5.05, -0.62);
    front.rotation.y = Math.PI;
    const back = new THREE.Mesh(board, face);
    back.position.set(0, 5.05, 0.62);
    g.add(arch, front, back);
    g.position.set(line.x, line.y, line.z);
    g.rotation.y = line.h;
    this.group.add(g);
    // A painted line across the road.
    const chk = this.keep(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const a = new THREE.Color('#f4f2ea');
    const b = new THREE.Color('#1b1b1d');
    const cells = 10;
    const w = (track.hw * 1.9) / cells;
    for (let i = 0; i < cells; i++) {
      const l = -track.hw * 0.95 + i * w;
      const cc = i % 2 ? a : b;
      if (checks || i % 2) this.strip(line.idx, line.idx + 1, [[l, 0.04, cc], [l + w, 0.04, cc]], chk);
    }
  }

  // ---------------------------------------------------------------- frame

  /** Call before drawing from a camera: hides what is out of range. */
  prepare(camera, distance) {
    const { x, y, z } = camera.position;
    this.sky.position.set(x, y, z);
    this.backdrop.position.set(x, Math.min(y - 14, this.track.sea ? 0 : y - 14), z);
    if (this.sea) {
      this.sea.position.set(x, 0, z);
      this.sea.material.uniforms.far.value = distance * 1.9;
    }
    for (const c of this.cullable) {
      const d = Math.hypot(c.x - x, c.z - z) - c.r;
      c.mesh.visible = d < distance * (c.near ?? 1);
    }
  }

  dispose() {
    this.group.parent?.remove(this.group);
    for (const g of this.garbage) g.dispose();
    this.garbage.length = 0;
  }
}

// ------------------------------------------------------------------ models

function makeModels(c, region) {
  const rng = makeRng(99);
  const snowy = region === 'snow';
  const white = '#f3f7fb';
  const shade = (col, f) => col.clone().multiplyScalar(f);
  const out = {};

  const pine = (h, w, tiers) => {
    const parts = [cyl(0.13, 0.2, h * 0.3, 5, c.bark, { y: h * 0.14 })];
    for (let t = 0; t < tiers; t++) {
      const f = t / tiers;
      const r = w * (1 - f * 0.72);
      const th = (h / tiers) * 1.25;
      const y = h * 0.2 + (h * 0.8 * t) / tiers + th / 2;
      const col = mixColor(c.leafA, c.leafB, f * 0.8);
      parts.push(cone(r, th, 7, (x, yy) => (yy < 0 ? shade(col, 0.72) : col), { y, ry: t * 0.7 }));
      if (snowy) parts.push(cone(r * 0.76, th * 0.74, 7, white, { y: y + th * 0.17, ry: t * 0.7 }));
    }
    return merge(parts);
  };
  out.pine = [pine(6.4, 1.75, 4), pine(7.8, 1.6, 5), pine(5, 1.65, 3)];

  const tree = (s) => {
    const a = c.leafB;
    const b = mixColor(c.leafA, c.leafB, 0.4);
    return merge([
      cyl(0.13, 0.22, 2.4, 5, c.bark, { y: 1.1 }),
      blob(1.35, (x, y) => (y < -0.3 ? shade(b, 0.75) : a), { y: 3.2 }, { seed: s }),
      blob(0.95, (x, y) => (y < -0.2 ? shade(b, 0.75) : b), { x: 0.85, y: 2.7, z: 0.3 }, { seed: s + 1 }),
      blob(0.85, a, { x: -0.7, y: 3, z: -0.5 }, { seed: s + 2 }),
    ]);
  };
  out.tree = [tree(1), tree(7)];

  out.bush = [3, 8].map((s) =>
    merge([
      blob(0.62, (x, y) => (y < 0 ? shade(c.leafA, 0.8) : c.leafB), { y: 0.35 }, { seed: s, sy: 0.75 }),
      blob(0.42, c.leafA, { x: 0.5, y: 0.25, z: 0.2 }, { seed: s + 1, sy: 0.75 }),
    ]),
  );
  out.rock = [2, 5, 9].map((s) => {
    const lit = mixColor(c.rock, new THREE.Color('#ffffff'), 0.14);
    return merge([
      blob(1, (x, y) => (snowy && y > 0.35 ? new THREE.Color(white) : y > 0.2 ? lit : c.rock), { y: 0.35 }, { seed: s, rough: 0.3, sy: 0.8 }),
      blob(0.5, c.rock, { x: 0.8, y: 0.15, z: 0.4 }, { seed: s + 3, rough: 0.3, sy: 0.8 }),
    ]);
  });
  const blade = (x, z, h, r) => {
    const g = cone(0.07, h, 3, (a, y) => (y > 0 ? mixColor(c.groundB, c.leafB, 0.35) : c.leafA), { y: h / 2 });
    return g.rotateX(r).rotateY(x * 9).translate(x, 0, z);
  };
  out.tuft = [0, 1].map(() => merge(Array.from({ length: 6 }, () => blade(rng.range(-0.3, 0.3), rng.range(-0.3, 0.3), rng.range(0.35, 0.75), rng.range(-0.4, 0.4)))));
  out.log = [merge([
    cyl(0.3, 0.34, 3.6, 7, c.bark, { rz: Math.PI / 2, y: 0.3 }),
    cyl(0.24, 0.24, 3.64, 7, shade(c.road, 1.1), { rz: Math.PI / 2, y: 0.32 }),
    cyl(0.3, 0.3, 3.4, 7, shade(c.bark, 0.8), { rz: Math.PI / 2, y: 0.3, z: 0.62 }),
  ])];
  const branch = (h) => {
    const col = snowy ? c.bark : shade(c.bark, 1.1);
    const parts = [cyl(0.07, 0.2, h, 5, col, { y: h / 2 })];
    for (let i = 0; i < 6; i++) {
      const l = rng.range(0.9, 1.7);
      const g = cyl(0.02, 0.07, l, 4, snowy && i % 2 ? mixColor(col, new THREE.Color(white), 0.5) : col, { y: l / 2 });
      parts.push(g.rotateZ(rng.range(0.5, 1.1)).rotateY(i * 1.9).translate(0, h * rng.range(0.4, 0.95), 0));
    }
    return merge(parts);
  };
  out.bare = [branch(4.2), branch(3.4)];
  out.drift = [blob(1.6, (x, y) => (y > 0.2 ? white : '#d5e2ee'), { y: 0.05 }, { seed: 4, sy: 0.32, rough: 0.12, detail: 1 })].map((g) => merge([g]));

  const cactus = (arms) => {
    const g = c.leafA;
    const lit = mixColor(c.leafA, c.leafB, 0.7);
    const col = (x, y, z) => ((Math.round(Math.atan2(x, z) * 4) & 1) ? g : lit);
    const parts = [cyl(0.3, 0.34, 3.2, 8, col, { y: 1.6 }), cone(0.3, 0.3, 8, lit, { y: 3.35 })];
    for (const [side, y, h] of arms) {
      parts.push(cyl(0.18, 0.18, 0.8, 6, g, { rz: Math.PI / 2, x: side * 0.55, y }));
      parts.push(cyl(0.18, 0.2, h, 7, col, { x: side * 0.92, y: y + h / 2 - 0.12 }));
      parts.push(cone(0.18, 0.2, 7, lit, { x: side * 0.92, y: y + h - 0.02 }));
    }
    return merge(parts);
  };
  out.cactus = [cactus([[1, 1.4, 1.3], [-1, 1.9, 0.9]]), cactus([[-1, 1.2, 1.5]]), cactus([])];

  const strata = [shade(c.rock, 0.86), c.rock, mixColor(c.rock, c.groundA, 0.4), shade(c.rock, 0.95), mixColor(c.rock, c.groundA, 0.7)];
  const mesa = (s) => {
    const r2 = makeRng(s);
    const parts = [];
    let y = -3;
    let r = 13;
    for (let i = 0; i < 5; i++) {
      const h = i === 0 ? 8 : r2.range(3, 6.5);
      const next = i === 0 ? r * 0.76 : r * r2.range(0.9, 0.98);
      const g = cyl(next, r, h, 9, strata[i], { y: y + h / 2, ry: i * 0.2 });
      parts.push(g);
      y += h;
      r = next * (i % 2 ? 1.02 : 0.95);
    }
    return merge(parts);
  };
  out.mesa = [mesa(3), mesa(12)];
  out.arch = [merge([
    cyl(2.2, 3.4, 12, 7, strata[1], { x: -7, y: 5 }), cyl(2, 3, 11, 7, strata[0], { x: 7, y: 4.5 }),
    blob(3.4, strata[2], { x: -4.8, y: 12 }, { seed: 3, sy: 0.7 }), blob(3.3, strata[1], { y: 13 }, { seed: 5, sy: 0.6 }),
    blob(3.4, strata[2], { x: 4.8, y: 11.8 }, { seed: 8, sy: 0.7 }),
  ])];

  const palm = (h, bend) => {
    const parts = [];
    const seg = 5;
    let x = 0;
    for (let i = 0; i < seg; i++) {
      const l = h / seg;
      parts.push(cyl(0.15 - i * 0.012, 0.2 - i * 0.012, l * 1.08, 6, i % 2 ? c.bark : shade(c.bark, 1.15), { x: x + bend * i * 0.1, y: l * (i + 0.5), rz: -bend * 0.16 * i }));
      x += bend * i * 0.1;
    }
    for (let i = 0; i < 8; i++) {
      const g = new THREE.PlaneGeometry(0.75, 2.7, 1, 4).translate(0, 1.35, 0);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) {
        const t = p.getY(v) / 2.7;
        const w = p.getX(v) * (0.35 + 1.5 * t * (1 - t) + 0.15);
        p.setXYZ(v, w, 0.55 * Math.sin(t * 2.5) - t * t * 1.15 - Math.abs(w) * 0.5, t * 2.6);
      }
      // Two-sided, so the fronds show from below as well.
      const under = g.clone();
      const ix = under.index.array;
      for (let t = 0; t < ix.length; t += 3) [ix[t], ix[t + 1]] = [ix[t + 1], ix[t]];
      for (const [f, tone] of [[g, i % 2 ? c.leafA : c.leafB], [under, shade(c.leafA, 0.7)]])
        parts.push(paintOver(f, tone).rotateY((i / 8) * Math.PI * 2 + 0.2).translate(x, h, 0));
    }
    for (let i = 0; i < 3; i++) parts.push(blob(0.16, '#6a4a2c', { x: x + Math.sin(i * 2.1) * 0.2, y: h - 0.15, z: Math.cos(i * 2.1) * 0.2 }));
    return merge(parts);
  };
  out.palm = [palm(5.6, 1), palm(6.8, -0.8), palm(4.8, 0.3)];

  const hut = (wall, roof) => merge([
    box(3.6, 2.5, 3, wall, { y: 1.6 }), box(3.9, 0.3, 3.3, '#cbb890', { y: 0.2 }),
    box(1, 1.8, 0.08, '#f4f0e4', { y: 1.25, z: 1.53 }), box(0.8, 0.7, 0.08, '#35505a', { x: 1.15, y: 1.9, z: 1.53 }),
    cone(3.1, 1.6, 4, roof, { y: 3.6, ry: Math.PI / 4 }),
  ]);
  out.hut = [hut('#e9dfc9', '#c65a3a'), hut('#8fc1c4', '#f0ead8'), hut('#e8b7a0', '#4d6f7c')];
  const bands = ['#f4f1e8', '#cf3f33', '#f4f1e8', '#cf3f33', '#f4f1e8'];
  out.lighthouse = [merge([
    blob(6.5, c.rock, { y: -1 }, { seed: 2, sy: 0.45 }), cyl(3.2, 3.8, 2, 10, '#d8d2c0', { y: 2.2 }),
    ...bands.map((b, i) => cyl(2 - i * 0.2, 2.2 - i * 0.2, 3.4, 12, b, { y: 4.6 + i * 3.4 })),
    cyl(1.9, 1.9, 0.3, 12, '#2c3034', { y: 20.1 }), cyl(0.95, 0.95, 1.7, 8, '#ffe9a3', { y: 21 }), cone(1.35, 1.2, 10, '#cf3f33', { y: 22.4 }),
  ])];

  const column = (s) => {
    const r2 = makeRng(s);
    const parts = [];
    const spots = [[0, 0], [0.86, 0.5], [0.86, -0.5], [0, 1], [0, -1], [-0.86, 0.5], [-0.86, -0.5]];
    for (const [x, z] of spots) {
      const h = r2.range(1.2, 5.6) * (x || z ? 0.75 : 1.15);
      const col = shade(c.rock, r2.range(0.85, 1.25));
      parts.push(cyl(0.56, 0.58, h + 1, 6, (a, y) => (y > 0 ? shade(col, 1.25) : col), { x, z, y: h / 2 - 0.5 }));
    }
    return merge(parts);
  };
  out.column = [column(1), column(4), column(8)];
  out.vent = [merge([
    cyl(0.5, 1.5, 1, 8, c.rock, { y: 0.4 }), cyl(0.36, 0.42, 0.1, 8, '#ff7b3a', { y: 0.88 }),
    blob(0.4, shade(c.rock, 1.2), { x: 1.3, y: 0.1 }, { seed: 3 }),
  ])];

  // The shirt is white so each spectator's own colour shows through it.
  out.fan = ['#e0a884', '#8f5d3f', '#c98f68'].map((skin) => merge([
    box(0.16, 0.72, 0.2, '#39414f', { x: -0.11, y: 0.36 }), box(0.16, 0.72, 0.2, '#39414f', { x: 0.11, y: 0.36 }),
    box(0.46, 0.6, 0.28, '#ffffff', { y: 1.02 }), box(0.12, 0.56, 0.14, '#ffffff', { x: -0.33, y: 1.42, rz: 0.35 }),
    box(0.12, 0.56, 0.14, '#ffffff', { x: 0.33, y: 1.42, rz: -0.35 }), blob(0.17, skin, { y: 1.52 }, { rough: 0.05 }),
  ]));

  const chevron = (flip) => {
    const parts = [
      box(0.08, 1.1, 0.08, '#4a4a4d', { x: -0.7, y: 0.5 }), box(0.08, 1.1, 0.08, '#4a4a4d', { x: 0.7, y: 0.5 }),
      box(2, 0.8, 0.07, '#d63a2c', { y: 1.15 }),
    ];
    // Seen by the driver, who looks at the board's +z face from in front.
    const s = flip ? -1 : 1;
    for (const x of [-0.6, 0, 0.6])
      for (const v of [1, -1]) parts.push(box(0.46, 0.15, 0.03, '#f7f5ee', { x: x, y: 1.15 + v * 0.15, z: 0.05, rz: -v * s * 0.75 }));
    return merge(parts);
  };
  out.chevron = [chevron(false), chevron(true)];
  return out;
}

function paintOver(geo, color) {
  const n = geo.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([color.r, color.g, color.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
