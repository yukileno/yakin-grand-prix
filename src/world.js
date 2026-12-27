// Everything that stands still: road, barriers, warehouse, cold store, yard, skyline.
import * as THREE from 'three';
import { HALF_WIDTH as W, WALL_HEIGHT, clamp, lerp, smooth } from './track.js';
import { LAMP_PITCH, lightUniforms, roadMaterial, barrierMaterial } from './shaders.js';
import { noiseTexture, plate, fit, barcode, JP, EN } from './textures.js';

const CHUNK = 48, RANGE = { rack: 250, wall: 250, truss: 210, lamp: 170, fan: 170, fence: 190, tire: 150 };
const ZONES = {
  yard: { lamp: [0, 0, 0, 0], led: [3.0, 0.62, 0.06], pool: [0.95, 0.60, 0.30, 0.45], floor: [0.060, 0.062, 0.068, 0.17], lampY: 9, tint: [0.36, 0.32, 0.30] },
  racks: { lamp: [8.5, 7.7, 6.3, 0], led: [3.2, 1.25, 0.10], pool: [1.9, 1.75, 1.48, 0], floor: [0.135, 0.132, 0.126, 0.075], lampY: 7.6, tint: [0.95, 0.90, 0.82] },
  cold: { lamp: [3.4, 5.4, 6.4, 1], led: [0.22, 1.7, 2.9], pool: [0.80, 1.22, 1.40, 1], floor: [0.150, 0.180, 0.200, 0.050], lampY: 5.35, tint: [0.62, 0.86, 0.98] },
};
export const rng = (seed) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

/** Blend of the zone settings at s, eased over 14 m at each boundary. */
export function zoneMix(track, s, key) {
  const zs = track.zones, L = track.length; s = ((s % L) + L) % L;
  let i = 0; for (let k = 0; k < zs.length; k++) if (s >= zs[k].s) i = k;
  const cur = ZONES[zs[i].id][key], prev = ZONES[zs[(i + zs.length - 1) % zs.length].id][key];
  const t = smooth(-2, 12, s - zs[i].s);
  return Array.isArray(cur) ? cur.map((v, k) => lerp(prev[k], v, t)) : lerp(prev, cur, t);
}

function lightTexture(track) {
  const N = 1024, data = new Float32Array(N * 4 * 4);
  for (let i = 0; i < N; i++) {
    const s = ((i + 0.5) / N) * track.length;
    const lamp = zoneMix(track, s, 'lamp'), led = zoneMix(track, s, 'led'), pool = zoneMix(track, s, 'pool'), floor = zoneMix(track, s, 'floor');
    data.set(lamp, i * 4); data.set([...led, zoneMix(track, s, 'lampY') - track.at(track.y, s)], (N + i) * 4);
    data.set(pool, (2 * N + i) * 4); data.set(floor, (3 * N + i) * 4);
  }
  const half = new Uint16Array(data.length); for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const t = new THREE.DataTexture(half, N, 4, THREE.RGBAFormat, THREE.HalfFloatType);
  t.wrapS = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

/** Strip of quads along the track. section(s) -> [[d, y, extra...]] with y absolute; same point count for every s. */
function sweep(track, s0, s1, step, section, { extra = 0, flip = false, uv = null } = {}) {
  const n = Math.max(1, Math.round((s1 - s0) / step)), pos = [], ex = [], tan = [], uvs = [], idx = [];
  const f = {}; let k = 0;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n; track.frame(s, f);
    const pts = section(s, f); k = pts.length;
    for (const p of pts) {
      pos.push(f.x + f.nx * p[0], p[1], f.z + f.nz * p[0]); tan.push(f.tx, f.tz);
      if (extra) ex.push(...p.slice(2, 2 + extra));
      if (uv) uvs.push(...uv(s, p));
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < k - 1; j++) {
    const a = i * k + j, b = a + 1, c = a + k, d = c + 1;
    if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tan, 2));
  if (extra) g.setAttribute('aSD', new THREE.Float32BufferAttribute(ex, extra));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Instances of downloaded models, split into track chunks so far ones are culled or simplified. */
class Field {
  constructor(models) { this.models = models; this.bins = new Map(); this.chunks = []; this.root = new THREE.Group(); }
  add(kind, s, matrix, tint) {
    const c = Math.floor(s / CHUNK), key = `${kind}|${c}`;
    if (!this.bins.has(key)) this.bins.set(key, { kind, c, list: [] });
    this.bins.get(key).list.push([matrix, tint]);
  }
  build() {
    const col = new THREE.Color();
    for (const { kind, list } of this.bins.values()) {
      const make = (parts) => parts.map(({ geometry, material }) => {
        const m = new THREE.InstancedMesh(geometry, material, list.length);
        list.forEach(([mx, t], i) => { m.setMatrixAt(i, mx); m.setColorAt(i, col.setRGB(...t)); });
        m.computeBoundingSphere(); m.matrixAutoUpdate = false; this.root.add(m);
        return m;
      });
      const near = make(this.models[kind].parts), far = this.models[`${kind}.far`] ? make(this.models[`${kind}.far`].parts) : null;
      this.chunks.push({ near, far, sphere: near[0].boundingSphere, kind });
    }
  }
  update(cam, range, lite) {
    for (const c of this.chunks) {
      const d = cam.distanceTo(c.sphere.center) - c.sphere.radius;
      const on = d < Math.min(range, RANGE[c.kind] || 165) * (lite ? .7 : 1), close = !c.far || (!lite && d < 12);
      for (const m of c.near) m.visible = on && close;
      if (c.far) for (const m of c.far) m.visible = on && !close;
    }
  }
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
/** Additive haze that thins out with distance instead of piling up. */
const haze = (o, far) => { const m = new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, ...o }); m.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vFar;').replace('#include <project_vertex>', '#include <project_vertex>\nvFar = -mvPosition.z;'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFar;').replace('#include <opaque_fragment>', `#include <opaque_fragment>\ngl_FragColor.a *= smoothstep(${far.toFixed(1)}, ${(far * .3).toFixed(1)}, vFar) * smoothstep(1., 7., vFar);`); }; m.customProgramCacheKey = () => `haze${far}`; return m; };
const glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), fog: true });

/** Far stand-in for the racking: posts, beams and decks only. */
function farRack() {
  const parts = [], add = (w, h, d, x, y, z) => { const g = box(w, h, d).toNonIndexed(); g.translate(x, y, z); parts.push(g); };
  for (const x of [-1.95, 1.95]) for (const z of [-.47, .47]) add(.09, 3, .07, x, 1.5, z);
  for (const y of [.52, 2.52]) { for (const z of [-.47, .47]) add(3.85, .13, .05, 0, y, z); add(3.85, .03, .9, 0, y + .05, 0); }
  for (const x of [-1.95, 1.95]) for (const y of [.9, 1.7, 2.8]) add(.03, .03, .9, x, y, 0);
  const n = parts.reduce((a, g) => a + g.attributes.position.count, 0), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
  for (const g of parts) { pos.set(g.attributes.position.array, o); nor.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  const m = new THREE.MeshStandardMaterial({ color: 0xc4c4c4, roughness: .55, envMapIntensity: .7 });
  return { parts: [{ geometry: g, material: m }] };
}

export function buildWorld(track, models) {
  models['rack.far'] = farRack();
  const root = new THREE.Group(), L = track.length, R = rng(20261227), up = new THREE.Vector3(0, 1, 0);
  const noise = noiseTexture();
  lightUniforms.noiseTex.value = noise; lightUniforms.tlTex.value = lightTexture(track); lightUniforms.tlLen.value = L;
  const mesh = (g, m, o = {}) => { const x = new THREE.Mesh(g, m); Object.assign(x, o); x.matrixAutoUpdate = false; x.updateMatrix(); root.add(x); return x; };
  const f = {};
  /** Transform at (s, d): local x follows the track, local z points right. y is absolute unless rel. */
  const at = (s, d, y, { yaw = 0, scale = [1, 1, 1], rel = false } = {}) => {
    track.frame(s, f);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(f.x + f.nx * d, rel ? track.height(s, d) + y : y, f.z + f.nz * d),
      new THREE.Quaternion().setFromAxisAngle(up, -f.th + yaw), new THREE.Vector3(...scale));
  };
  const bendAt = (s) => track.at(track.curv, s);

  // ---- road, in pieces so it can be culled
  const roadMat = roadMaterial(track), barMat = barrierMaterial(), edges = [-W - .1, -W + .5, -4.6, -2.3, 0, 2.3, 4.6, W - .5, W + .1];
  const kerbAt = (s) => { let m = 0; for (let q = -14; q <= 14; q += 7) m = Math.max(m, Math.abs(bendAt(s + q))); return smooth(.007, .012, m); };
  const boardAt = (s) => Math.sign(bendAt(s)) * smooth(.008, .014, Math.abs(bendAt(s)));
  const pieces = 24;
  for (let p = 0; p < pieces; p++) {
    const s0 = (p / pieces) * L, s1 = ((p + 1) / pieces) * L;
    const g = sweep(track, s0, s1, 2, (s) => { const k = kerbAt(s), l = track.line(s); return edges.map((d) => [d, track.height(s, d), s, d, k, l]); }, { extra: 4 });
    mesh(g, roadMat, { receiveShadow: true });
    for (const side of [-1, 1]) {
      const prof = [[0, 0, 1], [0.03, WALL_HEIGHT * .62, 1], [0.05, WALL_HEIGHT, 1], [0.38, WALL_HEIGHT, 0], [0.42, -.3, 0]];
      const outer = (s) => boardAt(s) * -side > 0 ? boardAt(s) : 0;       // hazard panels only on the outside
      mesh(sweep(track, s0, s1, 2, (s) => prof.map(([o, h, inner]) => {
        const d = side * (W + o), y = h < 0 ? -.1 : track.height(s, side * W) + h;
        return [d, y, s, h < 0 ? 0 : h, outer(s), inner];
      }), { extra: 4, flip: side < 0 }), barMat, {});
    }
  }

  // ---- ground
  const gt = plate(512, 512, '#2a2c2f', (g, w, h) => {
    const r = rng(5); for (let i = 0; i < 5200; i++) { g.fillStyle = `rgba(${r() < .5 ? '0,0,0' : '150,150,150'},${r() * .07})`; const q = 1 + r() * 22; g.fillRect(r() * w, r() * h, q, q * r()); }
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 2; g.strokeRect(0, 0, w, h);
  }, { repeat: true });
  gt.repeat.set(110, 90);
  const ground = mesh(new THREE.PlaneGeometry(1320, 1080), new THREE.MeshStandardMaterial({ map: gt, color: 0x5a5c62, roughness: .62 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(15, -.08, 85); ground.updateMatrix(); ground.receiveShadow = true;

  const field = new Field(models);
  const tintAt = (s, k = 1) => { const z = zoneMix(track, s, 'tint'); return [z[0] * k, z[1] * k, z[2] * k]; };
  const zoneRange = (id, n = 0) => { const zs = track.zones, i = zs.map((z, k) => (z.id === id ? k : -1)).filter((k) => k >= 0)[n]; return [zs[i].s, i + 1 < zs.length ? zs[i + 1].s : L]; };
  const [ra, rb] = zoneRange('racks'), [ca, cb] = zoneRange('cold');

  // ---- warehouse 1: racking, walls, roof trusses, lamps
  const WALLD = 11.4, floorCol = new THREE.MeshStandardMaterial({ color: 0x8b8a86, roughness: .5 });
  const pooled = (g, s0, s1, k) => { // bake lamp pools into vertex colours
    const n = g.attributes.position.count, per = n / (Math.round((s1 - s0) / 3) + 1), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const s = s0 + ((s1 - s0) * Math.floor(i / per)) / (n / per - 1), t = tintAt(s, k * (.62 + .38 * Math.cos(s / LAMP_PITCH * 6.2832))); c.set(t, i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g;
  };
  floorCol.vertexColors = true;
  for (const [a, b, dOut] of [[ra, rb, WALLD + .5], [ca, cb, 9.7]]) for (const side of [-1, 1])
    mesh(pooled(sweep(track, a, b, 3, () => [[side * (W + .4), .01], [side * dOut, .01]], { flip: side < 0 }), a, b, .8), floorCol);

  const rackKinds = ['stackA', 'stackA', 'stackB', 'boxes', 'stackB', 'drums'];
  const RACK = 4.06, sides = [-1, 1];
  const shelfLoad = (s, d, y, k) => {
    const what = rackKinds[Math.floor(R() * rackKinds.length)], t = tintAt(s, k * (.75 + .5 * R()));
    if (R() < .13) return;
    if (what === 'boxes') {
      for (let i = 0; i < 3; i++) if (R() < .85) field.add('boxL', s, at(s - .75 + i * .72, d + (R() - .5) * .2, y, { yaw: (R() - .5) * .3 }), t);
      if (R() < .5) field.add('boxL', s, at(s - .3 + R() * .5, d, y + .61, { yaw: (R() - .5) * .5 }), t);
    } else if (what === 'drums') {
      field.add('pallet', s, at(s, d, y), t);
      for (const q of [-.3, .3]) field.add('barrel', s, at(s + q, d, y + .21), t.map((v, i) => v * [.35, .55, .95][i]));
    } else field.add(what, s, at(s, d, y, { yaw: Math.PI / 2 * (R() < .5 ? 1 : -1) }), t);
  };
  for (const side of sides) {
    const n = Math.floor((rb - ra - 14) / RACK);
    for (let i = 0; i < n; i++) {
      const s = ra + 9 + i * RACK, bay = i % 13;
      const d = side * (W + 1.22), k = 1 - side * bendAt(s) * Math.abs(d);
      if (bay === 12) {                               // a gap in the racking: floor storage
        if (R() < .6) field.add('forklift', s, at(s, side * (W + 1.9), 0, { yaw: side * (1.2 + R()) }), tintAt(s));
        else for (let q = 0; q < 3; q++) field.add('drumFiber', s, at(s - 1 + q * .8, side * (W + 1.2 + R()), 0), tintAt(s, .8 + .4 * R()));
        continue;
      }
      const levels = 3, blue = [0.10, 0.20, 0.42], or = [1.0, 0.27, 0.03], paint = (Math.floor(i / 13) + (side > 0 ? 1 : 0)) % 2 ? blue : or;
      for (let v = 0; v < levels; v++) {
        const lit = [.80, 1, 1.12][v];
        field.add('rack', s, at(s, d, v * 3.0, { scale: [1 * clamp(k, .84, 1.2), 1, 1] }), tintAt(s, lit).map((c, q) => c * paint[q] * 1.25));
        for (const sh of [.62, 2.62]) for (const q of [-1.2, 0, 1.2]) if (!(v === 2 && sh > 2)) shelfLoad(s + q, d, v * 3 + sh, lit);
      }
    }
    const nw = Math.round((rb - ra) / 6);
    for (let i = 0; i < nw; i++) {
      const s = ra + ((i + .5) / nw) * (rb - ra), d = side * (WALLD + .8), k = 1 - side * bendAt(s) * Math.abs(d);
      field.add('wall', s, at(s, d, 0, { yaw: side > 0 ? Math.PI / 2 : -Math.PI / 2, scale: [1, 1, Math.max(.4, k) * 1.01] }), tintAt(s, .55));
    }
  }
  const lampS = []; for (let s = Math.ceil((ra + 6) / LAMP_PITCH) * LAMP_PITCH; s < rb - 4; s += LAMP_PITCH) lampS.push(s);
  const bars = new THREE.InstancedMesh(box(.44, .05, 6.1), glow(9, 8.1, 6.6), lampS.length);
  lampS.forEach((s, i) => {
    bars.setMatrixAt(i, at(s, 0, 7.58));
    for (let q = -2; q <= 2; q++) field.add('lamp', s, at(s, q * 1.22, 7.62, { yaw: Math.PI / 2, scale: [1.2, 1, 1] }), [.8, .8, .8]);
    for (let q = -2; q < 2; q++) field.add('truss', s, at(s + 6, (q + .5) * 6.1, 8.75, { yaw: Math.PI / 2, scale: [1.13, 1, 1.4] }), tintAt(s, .8));
    if (i % 6 === 3) field.add('fan', s, at(s + 6, 0, 7.5), tintAt(s, 1.1));
  });
  bars.computeBoundingSphere(); root.add(bars);
  mesh(sweep(track, ra, rb, 6, () => [[-WALLD - 1, 10.75], [0, 11.1], [WALLD + 1, 10.75]], { flip: true }), new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: .8, side: THREE.DoubleSide }));

  // light shafts under the lamps
  const shaftTex = plate(64, 64, null, (g) => { const q = g.createLinearGradient(0, 0, 0, 64); q.addColorStop(0, 'rgba(255,255,255,.9)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); });
  const shaftGeo = new THREE.BufferGeometry();
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -3, 0, 0, 3, 0, -7.4, 6.2, 0, -7.4, -6.2], 3));
  shaftGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); shaftGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const shaft = new THREE.InstancedMesh(shaftGeo, haze({ map: shaftTex, color: new THREE.Color(1, .92, .75), opacity: .016 }, 60), lampS.length);
  lampS.forEach((s, i) => shaft.setMatrixAt(i, at(s, 0, 7.5))); shaft.computeBoundingSphere(); root.add(shaft);

  // ---- cold store: white panels, two long light rails, frost-blue rings
  const panelTex = plate(256, 256, '#c9d4da', (g, w, h) => {
    g.fillStyle = '#7f8d96'; g.fillRect(0, 0, 3, h); g.fillRect(w / 2, 0, 3, h); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(4, 0, 3, h); g.fillRect(w / 2 + 4, 0, 3, h);
    g.fillStyle = '#0c6ea6'; g.fillRect(0, h * .70, w, 14); g.fillStyle = 'rgba(30,50,60,.35)'; g.fillRect(0, h * .93, w, h * .07);
  }, { repeat: true });
  const panel = new THREE.MeshStandardMaterial({ map: panelTex, roughness: .35, color: 0x9fb6c2, emissive: 0x16323f, emissiveMap: panelTex, side: THREE.DoubleSide });
  for (const side of sides) mesh(sweep(track, ca, cb, 4, () => [[side * 9.7, 0, 0], [side * 9.7, 5.9, 1]], { flip: side < 0, uv: (s, p) => [s / 5, p[2]] }), panel);
  mesh(sweep(track, ca, cb, 4, () => [[-9.8, 5.9, 0], [9.8, 5.9, 1]], { flip: true, uv: (s, p) => [p[2] * 4, s / 5] }), new THREE.MeshStandardMaterial({ color: 0x31424c, roughness: .5, side: THREE.DoubleSide }));
  for (const d of [-2.6, 2.6]) mesh(sweep(track, ca + 2, cb - 2, 3, () => [[d - .13, 5.42], [d + .13, 5.42]], { flip: true }), glow(2.9, 4.7, 5.6));
  const ringG = new THREE.Shape(); ringG.moveTo(-9.5, 0); ringG.lineTo(-9.5, 5.7); ringG.lineTo(9.5, 5.7); ringG.lineTo(9.5, 0); ringG.lineTo(9.3, 0); ringG.lineTo(9.3, 5.5); ringG.lineTo(-9.3, 5.5); ringG.lineTo(-9.3, 0);
  const ringS = []; for (let s = ca + 12; s < cb - 4; s += 24) ringS.push(s);
  const rings = new THREE.InstancedMesh(new THREE.ExtrudeGeometry(ringG, { depth: .14, bevelEnabled: false }).rotateY(Math.PI / 2), glow(.22, 1.5, 2.6), ringS.length);
  ringS.forEach((s, i) => rings.setMatrixAt(i, at(s, 0, 0))); rings.computeBoundingSphere(); root.add(rings);
  for (const side of sides) for (let s = ca + 5; s < cb - 5; s += 1.45) {
    const r = R(), t = tintAt(s, .9 + R() * .3);
    if (r < .42) field.add('stackA', s, at(s, side * 8.75, 0, { yaw: R() < .5 ? 0 : Math.PI }), t);
    else if (r < .66) { field.add('drumBlue', s, at(s, side * 8.5, 0), t); field.add('drumBlue', s, at(s + .5, side * 8.95, 0), t); }
    else if (r < .85) { field.add('barrel', s, at(s, side * 8.6, 0), t); field.add('barrel', s, at(s + .56, side * 8.8, 0), t); }
  }

  // ---- building fronts with signs
  const siding = plate(256, 256, '#3c4249', (g, w, h) => { for (let i = 0; i < 16; i++) { const q = g.createLinearGradient(i * 16, 0, i * 16 + 16, 0); q.addColorStop(0, '#2b3036'); q.addColorStop(.5, '#59616a'); q.addColorStop(1, '#2b3036'); g.fillStyle = q; g.fillRect(i * 16, 0, 16, h); } }, { repeat: true });
  siding.repeat.set(.28, .28);
  const sidingM = new THREE.MeshStandardMaterial({ map: siding, roughness: .6, color: 0xa9adb3 });
  const front = (s, half, open, h, led, jp, en, dir) => {
    const M = at(s, 0, 0), g = new THREE.Group(); g.matrixAutoUpdate = false; g.matrix.copy(M);
    const put = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
    for (const q of sides) { put(box(.5, h, half - W - .5), sidingM, 0, h / 2, q * (half + W + .5) / 2); put(box(.7, open, .16), glow(...led), -dir * .1, open / 2, q * (W + .55)); }
    put(box(.5, h - open, 2 * W + 1), sidingM, 0, (h + open) / 2, 0); put(box(.7, .16, 2 * W + 1.2), glow(...led), -dir * .1, open, 0);
    const sign = plate(1024, 224, '#101214', (c, w, hh) => { c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = '#fff'; fit(c, jp, 36, 92, 640, 128, JP); c.font = `700 60px ${EN}`; c.fillText(en, 40, 186); c.fillStyle = '#ff5a14'; c.fillRect(w - 250, 0, 250, hh); c.fillStyle = '#101214'; c.beginPath(); c.moveTo(w - 200, 60); c.lineTo(w - 50, 60); c.lineTo(w - 125, 180); c.fill(); });
    const sm = put(new THREE.PlaneGeometry(11.5, 2.5), new THREE.MeshBasicMaterial({ map: sign, color: new THREE.Color(1.7, 1.7, 1.7) }), -dir * .29, open + Math.min(1.7, (h - open) / 2 + .1), 0);
    sm.rotation.y = -dir * Math.PI / 2; root.add(g); g.updateMatrixWorld(true);
  };
  front(ra + .5, 24, 7.0, 12, [6, 2.4, .2], '第一倉庫', 'WAREHOUSE 1  /  RACKING', 1);
  front(rb - .5, 20, 7.0, 12, [6, 1.4, .15], '出荷ヤード', 'DISPATCH YARD', 1);
  front(ca + .5, 15, 5.6, 9, [.4, 2.8, 4.8], '冷凍庫 −25℃', 'COLD STORE  /  KEEP MOVING', 1);
  front(cb - .5, 13, 5.6, 9, [.4, 2.8, 4.8], '出口', 'WAY OUT', 1);

  // ---- yard: containers, fences, masts, tyres
  const free = (x, z, r) => { let m = 1e9; for (let i = 0; i < track.n; i += 3) m = Math.min(m, (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2); return Math.sqrt(m) > r; };
  const inBuilding = (x, z) => { for (const [a, b, h] of [[ra, rb, 14], [ca, cb, 11.5]]) for (let s = a; s < b; s += 5) { track.frame(s, f); if ((f.x - x) ** 2 + (f.z - z) ** 2 < h * h) return true; } return false; };
  const contTex = plate(1024, 256, '#ffffff', (g, w, h) => {
    for (let i = 0; i < 64; i++) { const q = g.createLinearGradient(i * 16, 0, i * 16 + 16, 0); q.addColorStop(0, '#8b8b8b'); q.addColorStop(.35, '#ffffff'); q.addColorStop(.65, '#ffffff'); q.addColorStop(1, '#8b8b8b'); g.fillStyle = q; g.fillRect(i * 16, 0, 16, h); }
    const r = rng(3); for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(70,40,20,${r() * .25})`; g.fillRect(r() * w, r() * h, 2 + r() * 5, 10 + r() * 70); }
    g.fillStyle = '#777'; g.fillRect(0, 0, w, 10); g.fillRect(0, h - 12, w, 12); g.fillRect(0, 0, 14, h); g.fillRect(w - 14, 0, 14, h);
  });
  const contG = box(12.2, 2.59, 2.44), spots = [], colors = [[.62, .16, .05], [.05, .17, .36], [.45, .46, .46], [.05, .26, .17], [.55, .36, .04], [.28, .05, .05]];
  for (const z of track.zones.filter((q) => q.id === 'yard')) {
    const a = z.s, b = track.zones[(track.zones.indexOf(z) + 1) % track.zones.length].s || L;
    for (const side of sides) for (let s = a + 8; s < b - 8; s += 13.4) {
      if (Math.abs(s - track.startS) < 18) continue;
      for (const row of [0, 1]) {
        const d = side * (W + 4.6 + row * 3.4); track.frame(s, f);
        const x = f.x + f.nx * d, zz = f.z + f.nz * d;
        if (R() < .12 || Math.abs(bendAt(s)) > .02 || !free(x, zz, W + 3.4 + row * 1.6) || inBuilding(x, zz)) continue;
        const top = 1 + Math.floor(R() * (row ? 3.7 : 2.6));
        for (let v = 0; v < top; v++) { const c = colors[Math.floor(R() * colors.length)], k = .42 + .3 * R(); spots.push([at(s + (R() - .5) * .6, d, 1.3 + v * 2.6 - .05), c.map((q) => q * k)]); }
      }
    }
  }
  const cont = new THREE.InstancedMesh(contG, new THREE.MeshStandardMaterial({ map: contTex, roughness: .7 }), spots.length), cc = new THREE.Color();
  spots.forEach(([m, c], i) => { cont.setMatrixAt(i, m); cont.setColorAt(i, cc.setRGB(...c)); }); cont.computeBoundingSphere(); root.add(cont);

  // floodlight masts
  const masts = [], poleG = new THREE.CylinderGeometry(.11, .16, 11, 8).translate(0, 5.5, 0);
  let alt = 1;
  for (const z of track.zones.filter((q) => q.id === 'yard')) {
    const i = track.zones.indexOf(z), b = track.zones[(i + 1) % track.zones.length].s || L;
    for (let s = Math.ceil((z.s + 6) / 36) * 36; s < b - 6; s += 36) { alt = -alt; masts.push([s, alt * (W + 1.4)]); }
  }
  const pole = new THREE.InstancedMesh(poleG, new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: .5, metalness: .6 }), masts.length);
  const head = new THREE.InstancedMesh(box(1.9, .5, .16), glow(14, 8.2, 3.6), masts.length);
  const cone = new THREE.InstancedMesh(new THREE.ConeGeometry(5.6, 11, 20, 1, true).translate(0, -5.5, 0), haze({ map: shaftTex, color: new THREE.Color(1, .62, .3), opacity: .050 }, 150), masts.length);
  const tilt = new THREE.Matrix4();
  masts.forEach(([s, d], i) => {
    const y0 = track.height(s, 0) > .5 ? track.height(s, d) - 1 : 0, sg = Math.sign(d);
    pole.setMatrixAt(i, at(s, d, y0)); tilt.makeRotationX(sg * .75);
    head.setMatrixAt(i, at(s, d - sg * .6, y0 + 10.9).multiply(tilt));
    cone.setMatrixAt(i, at(s, d - sg * .7, y0 + 10.8).multiply(new THREE.Matrix4().makeRotationX(sg * .42)));
  });
  for (const m of [pole, head, cone]) { m.computeBoundingSphere(); root.add(m); }

  // fences on open edges, tyre walls outside the hairpins
  for (let s = 6; s < L; s += 2.16) if (track.zoneAt(s) === 'yard' && track.height(s, 0) < .4) for (const side of sides) {
    const d = side * (W + 2.3); track.frame(s, f);
    if (Math.abs(bendAt(s)) < .016 && Math.sin(s * .021 + side) > -.1 && free(f.x + f.nx * d, f.z + f.nz * d, W + 1.8)) field.add('fence', s, at(s, d, 0), tintAt(s, 1.1));
  }
  for (let s = 0; s < L; s += .7) {
    const k = bendAt(s); if (Math.abs(k) < .022 || track.zoneAt(s) !== 'yard') continue;
    const side = -Math.sign(k), white = Math.floor(s / 2.8) % 2;
    for (let v = 0; v < 6; v++) field.add('tire', s, at(s * (1), side * (W + .82), track.height(s, side * W) - .05 + v * .213, {}), white ? [2.6, 2.5, 2.3] : [1.9, .28, .10]);
  }

  // ---- arrow boards on the outside of bends
  const arrowTex = plate(256, 128, '#0b0c0d', (g, w, h) => { g.fillStyle = '#ff9a1c'; for (const x of [20, 98, 176]) { g.beginPath(); g.moveTo(x, 14); g.lineTo(x + 30, 14); g.lineTo(x + 66, 64); g.lineTo(x + 30, 114); g.lineTo(x, 114); g.lineTo(x + 36, 64); g.fill(); } });
  const boards = [];
  for (let s = 0; s < L; s += 8) { let k = 0; for (let q = -8; q <= 16; q += 8) if (Math.abs(bendAt(s + q)) > Math.abs(k)) k = bendAt(s + q); if (Math.abs(k) > .0125) boards.push([s, k]); }
  const arrow = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.6, 1.3), new THREE.MeshBasicMaterial({ map: arrowTex, color: new THREE.Color(2.6, 2.6, 2.6) }), boards.length);
  boards.forEach(([s, k], i) => {
    const side = -Math.sign(k), y = track.height(s, side * W) + WALL_HEIGHT + .85;
    // turned towards the oncoming driver; mirrored so the arrows point into the bend
    arrow.setMatrixAt(i, at(s, side * (W + .25), y, { yaw: side > 0 ? Math.PI * .84 : Math.PI * .16, scale: [side > 0 ? -1 : 1, 1, 1] }));
  });
  arrow.material.side = THREE.DoubleSide; arrow.computeBoundingSphere(); root.add(arrow);

  // ---- floor stencils
  const stencil = (s, d, len, wid, tex, k = .55) => {
    const g = sweep(track, s, s + len, 2, (q) => [-.5, 0, .5].map((t) => [d + t * wid, track.height(q, d + t * wid) + .014, t]), { uv: (q, p) => [p[2] + .5, (q - s) / len] });
    mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: new THREE.Color(k, k, k), depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  };
  const word = (t, font = JP, col = '#f4b30a', w = 512, h = 1024) => plate(w, h, null, (g) => {
    g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
    const n = [...t].length; g.save(); g.scale(1, 1); [...t].forEach((c, i) => { g.font = `800 ${Math.min(w * .82, h / n * .92)}px ${font}`; g.fillText(c, w / 2, (h / n) * (i + .5)); }); g.restore();
    g.globalCompositeOperation = 'destination-out'; const r = rng(11); for (let i = 0; i < 700; i++) { g.globalAlpha = r() * .5; g.fillRect(r() * w, r() * h, r() * 26, r() * 5); }
  });
  stencil(ra + 24, -3.4, 22, 4.4, word('構内徐行')); stencil(ra + 24, 3.4, 22, 4.4, word('構内徐行'));
  stencil(ca + 14, 0, 20, 5, word('冷凍', JP, '#dff4ff'), .8);
  stencil(track.jump - 62, 0, 24, 5.4, word('段差注意', JP, '#ffffff'));
  stencil(L - 40, 0, 24, 5, word('出荷口'));
  const chev = plate(256, 256, null, (g) => { g.fillStyle = '#ffb000'; for (const y of [20, 140]) { g.beginPath(); g.moveTo(0, y + 90); g.lineTo(128, y); g.lineTo(256, y + 90); g.lineTo(256, y + 130 - 20); g.lineTo(128, y + 26); g.lineTo(0, y + 110); g.fill(); } });
  for (let q = 0; q < 4; q++) stencil(track.jump - 32 + q * 7.4, 0, 6, 11, chev, 1.6);

  // ---- start gantry
  const gantry = new THREE.Group(); gantry.matrixAutoUpdate = false; gantry.matrix.copy(at(track.startS + .9, 0, 0));
  const steel = new THREE.MeshStandardMaterial({ color: 0x2c2f34, roughness: .5, metalness: .5 });
  const gp = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); gantry.add(m); return m; };
  for (const q of sides) { gp(box(.6, 8.6, .6), steel, 0, 4.3, q * (W + 1.1)); gp(box(.7, 6.4, .1), glow(5, 1.2, .12), -.02, 3.6, q * (W + .76)); }
  gp(box(.9, 2.5, 2 * W + 2.8), steel, 0, 7.4, 0);
  const title = plate(1536, 256, '#0d0e10', (g, w, h) => {
    g.textBaseline = 'middle'; g.fillStyle = '#ffffff'; fit(g, '夜勤グランプリ', 40, 134, 820, 176, JP);
    g.fillStyle = '#ff5414'; g.fillRect(w - 610, 0, 610, h); g.fillStyle = '#0d0e10'; g.font = `800 150px ${EN}`; g.fillText('NIGHT SHIFT', w - 582, 104); g.font = `700 58px ${EN}`; g.fillText('GP  /  3 LAPS', w - 578, 206); barcode(g, w - 250, 178, 220, 56, 9, '#0d0e10');
  });
  for (const q of [-1, 1]) { const m = gp(new THREE.PlaneGeometry(2 * W - .4, 2.35), new THREE.MeshBasicMaterial({ map: title, color: new THREE.Color(1.5, 1.5, 1.5) }), q * .47, 7.4, 0); m.rotation.y = q * Math.PI / 2; }
  const startLamps = [];
  for (let i = 0; i < 5; i++) { const m = gp(new THREE.CylinderGeometry(.34, .34, .2, 24).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x180202 }), -.5, 5.6, (i - 2) * 1.05); startLamps.push(m.material); }
  gp(box(.3, 1.0, 5.6), steel, -.3, 5.6, 0); root.add(gantry); gantry.updateMatrixWorld(true);

  // ---- far away: sky, port skyline, cranes
  const sky = new THREE.Mesh(new THREE.SphereGeometry(880, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { noiseTex: lightUniforms.noiseTex },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 vP; uniform sampler2D noiseTex; void main(){ vec3 d = normalize(vP); float h = max(d.y, 0.);
      vec3 c = mix(vec3(.085,.060,.052), vec3(.010,.014,.026), smoothstep(0., .34, h));
      vec2 q = d.xz / (h + .16); float n = texture2D(noiseTex, q * .05).b * .65 + texture2D(noiseTex, q * .17).r * .35;
      c += vec3(.055,.038,.030) * smoothstep(.45, .85, n) * exp(-h * 3.) ;
      float st = step(.9965, fract(sin(dot(floor(d * 260.), vec3(12.9, 78.2, 37.7))) * 43758.5)); c += st * .28 * smoothstep(.12, .5, h) * (1. - smoothstep(.4, .7, n));
      gl_FragColor = vec4(c, 1.); }`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10; root.add(sky);
  const win = plate(128, 256, '#05070a', (g, w, h) => { const r = rng(8); for (let y = 4; y < h; y += 8) for (let x = 3; x < w; x += 7) if (r() < .34) { g.fillStyle = r() < .72 ? `rgba(255,${180 + r() * 50 | 0},${110 + r() * 60 | 0},${.25 + r() * .7})` : `rgba(170,215,255,${.2 + r() * .6})`; g.fillRect(x, y, 4, 4); } });
  const N = 150, city = new THREE.InstancedMesh(box(1, 1, 1).translate(0, .5, 0), new THREE.MeshBasicMaterial({ map: win, color: new THREE.Color(.75, .75, .8), fog: false }), N), m4 = new THREE.Matrix4();
  for (let i = 0; i < N; i++) { const a = R() * 6.283, r = 470 + R() * 260, h = 18 + R() ** 3 * 120; city.setMatrixAt(i, m4.compose(new THREE.Vector3(15 + Math.cos(a) * r, -1, 85 + Math.sin(a) * r), new THREE.Quaternion().setFromAxisAngle(up, R() * 3), new THREE.Vector3(18 + R() * 26, h, 18 + R() * 26))); }
  city.frustumCulled = false; root.add(city);
  const craneM = new THREE.MeshStandardMaterial({ color: 0x8c2b10, roughness: .7, emissive: 0x1a0803 }), red = [];
  for (const [x, z, a] of [[-60, -86, .1], [48, -96, -.05], [-300, 95, 1.5], [340, 60, 1.6], [120, 290, .05], [-70, 285, 0]]) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = a;
    const q = (w, h, d, px, py, pz, rz = 0) => { const m = new THREE.Mesh(box(w, h, d), craneM); m.position.set(px, py, pz); m.rotation.z = rz; g.add(m); };
    for (const sx of [-9, 9]) for (const sz of [-7, 7]) q(1.3, 44, 1.3, sx, 22, sz);
    q(20, 1.6, 1.2, 0, 20, -7); q(20, 1.6, 1.2, 0, 20, 7); q(74, 2.2, 2.2, 12, 44, 0); q(1.2, 22, 1.2, -4, 55, 0); q(42, .7, .7, 16, 55, 0, -.52); q(26, .7, .7, -15, 55, 0, .85); q(7, 4, 5, -14, 47, 0);
    for (const p of [[49, 45.6, 0], [-4, 66.6, 0], [-24, 45.6, 0]]) { const m = new THREE.Mesh(new THREE.SphereGeometry(.55, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff0000, fog: false })); m.position.set(...p); g.add(m); red.push(m.material); }
    root.add(g);
  }

  field.build(); root.add(field.root);
  return {
    root, field, startLamps, sky,
    lite: false,
    update(time, cam) {
      lightUniforms.tlTime.value = time;
      field.update(cam, 250, this.lite); sky.position.set(cam.x, 0, cam.z);
      const b = Math.sin(time * 2.6) > .2 ? 9 : .6; for (const m of red) m.color.setRGB(b, .02, .02);
    },
    setStartLamps(n, go) { startLamps.forEach((m, i) => m.color.setRGB(...(go ? [.4, 9, 1.2] : i < n ? [11, .3, .12] : [.05, .008, .008]))); },
  };
}
