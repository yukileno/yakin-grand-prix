// Smoke, sparks, skid marks, light trails and the dust that streaks past the camera.
import * as THREE from 'three';
import { HALF_WIDTH } from './track.js';

export function buildFx(track, carCount) {
  const root = new THREE.Group();
  // --- smoke
  const N = 420, sp = new Float32Array(N * 3), sa = new Float32Array(N * 4), sv = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N); let si = 0;
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3).setUsage(THREE.DynamicDrawUsage)); sg.setAttribute('aA', new THREE.BufferAttribute(sa, 4).setUsage(THREE.DynamicDrawUsage));
  const smoke = new THREE.Points(sg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { scale: { value: 700 } },
    vertexShader: 'attribute vec4 aA; varying vec4 vA; uniform float scale; void main(){ vA = aA; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; gl_PointSize = min(420., aA.w * scale / max(.5, -p.z)); }',
    fragmentShader: 'varying vec4 vA; void main(){ vec2 q = gl_PointCoord - .5; float r = length(q) * 2.; float a = smoothstep(1., .1, r); gl_FragColor = vec4(vec3(vA.y), vA.x * a * a * .55); }',
  })); smoke.frustumCulled = false; smoke.renderOrder = 5; root.add(smoke);
  // --- sparks
  const S = 260, kp = new Float32Array(S * 3), kv = new Float32Array(S * 3), kl = new Float32Array(S), kb = new Float32Array(S * 6), kc = new Float32Array(S * 6); let ki = 0;
  const kg = new THREE.BufferGeometry(); kg.setAttribute('position', new THREE.BufferAttribute(kb, 3).setUsage(THREE.DynamicDrawUsage)); kg.setAttribute('color', new THREE.BufferAttribute(kc, 3).setUsage(THREE.DynamicDrawUsage));
  const sparks = new THREE.LineSegments(kg, new THREE.LineBasicMaterial({ vertexColors: true, fog: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })); sparks.frustumCulled = false; root.add(sparks);
  // --- skid marks
  const K = 1400, qp = new Float32Array(K * 12), qa = new Float32Array(K * 4), qi = new Uint32Array(K * 6); let qn = 0, qDirty = false;
  for (let i = 0; i < K; i++) qi.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
  const qg = new THREE.BufferGeometry(); qg.setAttribute('position', new THREE.BufferAttribute(qp, 3).setUsage(THREE.DynamicDrawUsage)); qg.setAttribute('a', new THREE.BufferAttribute(qa, 1).setUsage(THREE.DynamicDrawUsage)); qg.setIndex(new THREE.BufferAttribute(qi, 1));
  const skids = new THREE.Mesh(qg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide, vertexShader: 'attribute float a; varying float vA; void main(){ vA = a; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(.004, .004, .005, vA); }' })); skids.frustumCulled = false; root.add(skids);
  const last = Array.from({ length: carCount }, () => [null, null]);
  // --- light trails behind the tail lamps
  const T = 14, tp = new Float32Array(carCount * 2 * T * 6), tc = new Float32Array(carCount * 2 * T * 6), ti = []; const hist = Array.from({ length: carCount }, () => []);
  for (let r = 0; r < carCount * 2; r++) for (let k = 0; k < T - 1; k++) { const a = (r * T + k) * 2; ti.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(tp, 3).setUsage(THREE.DynamicDrawUsage)); tg.setAttribute('color', new THREE.BufferAttribute(tc, 3).setUsage(THREE.DynamicDrawUsage)); tg.setIndex(ti);
  const trails = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide })); trails.frustumCulled = false; root.add(trails);
  // --- streaking dust, fixed in the world and wrapped round the camera
  const D = 260, db = new Float32Array(D * 6), dt_ = new Float32Array(D * 2);
  for (let i = 0; i < D; i++) { const p = [Math.random(), Math.random(), Math.random()]; db.set([...p, ...p], i * 6); dt_[i * 2 + 1] = 1; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(db, 3)); dg.setAttribute('e', new THREE.BufferAttribute(dt_, 1));
  const dust = new THREE.LineSegments(dg, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { cam: { value: new THREE.Vector3() }, tail: { value: new THREE.Vector3() }, power: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: 'attribute float e; uniform vec3 cam, tail; uniform float power; varying float vA; void main(){ vec3 B = vec3(64., 9., 64.); vec3 p = mod(position * B - cam, B) - B * .5; vec3 w = cam + p; w.y = cam.y - 1.7 + position.y * position.y * 4.6; w += tail * e; float r = length(p.xz); vA = power * (1. - e) * smoothstep(32., 12., r) * smoothstep(1.5, 5., r); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }',
    fragmentShader: 'uniform vec3 tint; varying float vA; void main(){ gl_FragColor = vec4(tint * vA, 1.); }',
  })); dust.frustumCulled = false; root.add(dust);

  const puff = (x, y, z, vx, vy, vz, size, l, shade, alpha) => { const i = si; si = (si + 1) % N; sp.set([x, y, z], i * 3); sv.set([vx, vy, vz], i * 3); life[i] = max[i] = l; sa.set([alpha, shade, alpha, size], i * 4); };
  const spark = (x, y, z, vx, vy, vz, l = .5) => { const i = ki; ki = (ki + 1) % S; kp.set([x, y, z], i * 3); kv.set([vx, vy, vz], i * 3); kl[i] = l; };
  const R = () => Math.random() - .5;
  return {
    root, puff, spark, smoke, dust,
    clear() { life.fill(0); kl.fill(0); qa.fill(0); qDirty = true; hist.forEach((h) => (h.length = 0)); last.forEach((l) => l.fill(null)); },
    burst(x, y, z, vx, vz, n, power = 6) { for (let i = 0; i < n; i++) spark(x, y, z, vx * .7 + R() * power * 2, 1 + Math.random() * power * .7, vz * .7 + R() * power * 2, .3 + Math.random() * .5); },
    car(i, c, view, bright, dt) {
      const cos = Math.cos(view.th), sin = Math.sin(view.th), x = view.pos.x, z = view.pos.z, y = view.pos.y;
      const vx = Math.cos(c.psi) * c.v, vz = Math.sin(c.psi) * c.v, slide = c.air === 0 && (c.drift || (c.braking && c.v > 18) || (c.launch && c.v < 22));
      for (const [n, side] of [[0, -1], [1, 1]]) {
        const wx = x - cos * 1.38 - sin * side * .85, wz = z - sin * 1.38 + cos * side * .85, wy = track.height(c.s, c.d) + .022;
        if (slide) {
          if (Math.random() < dt * (c.drift ? 62 : 26)) puff(wx, wy + .2, wz, vx * .22 + R() * 2.4, .7 + Math.random(), vz * .22 + R() * 2.4, .9, .55 + Math.random() * .5, bright, c.drift ? .52 : .34);
          const p = last[i][n], nx = -sin * .13, nz = cos * .13;
          if (p && Math.hypot(p[0] - wx, p[2] - wz) < 4) {
            if (Math.hypot(p[0] - wx, p[2] - wz) > .4) { const k = qn % K; qn++; qp.set([p[0] - nx, p[1], p[2] - nz, p[0] + nx, p[1], p[2] + nz, wx - nx, wy, wz - nz, wx + nx, wy, wz + nz], k * 12); qa.fill(.62, k * 4, k * 4 + 4); qDirty = true; last[i][n] = [wx, wy, wz]; }
          } else last[i][n] = [wx, wy, wz];
        } else last[i][n] = null;
      }
      if (c.scrape > .2 && c.v > 8 && Math.random() < dt * 90) { const s = c.scrapeSide; track.frame(c.s, c._g || (c._g = {})); const g = c._g, d = s * (HALF_WIDTH - .05), q = R() * 3; const px = g.x + g.nx * d + g.tx * q, pz = g.z + g.nz * d + g.tz * q; for (let k = 0; k < 3; k++) spark(px, y + .3 + Math.random() * .5, pz, vx * .75 - g.nx * s * Math.random() * 7 + R() * 5, 1 + Math.random() * 4, vz * .75 - g.nz * s * Math.random() * 7 + R() * 5, .25 + Math.random() * .4); }
      // trails
      const h = hist[i]; h.unshift([x - cos * 2.24, y + .66, z - sin * 2.24, -sin * .72, cos * .72]); if (h.length > T) h.pop();
      const pw = Math.min(1, Math.max(0, (c.v - 30) / 45)) * (c.boost ? 1.2 : i === 0 ? 0 : .30), rgb = c.boost ? [.9, 1.6, 4.2] : [2.4, .05, .03];
      for (let r = 0; r < 2; r++) for (let k = 0; k < T; k++) {
        const e = h[Math.min(k, h.length - 1)], o = ((i * 2 + r) * T + k) * 6, sg_ = r ? 1 : -1, wd = .022 * (1 - k / T) + .003, a = pw * (1 - k / T) ** 2 * (k ? 1 : 0);
        const ex = e[0] + e[3] * sg_, ez = e[2] + e[4] * sg_;
        tp[o] = ex; tp[o + 1] = e[1] - wd; tp[o + 2] = ez; tp[o + 3] = ex; tp[o + 4] = e[1] + wd; tp[o + 5] = ez;
        for (let q = 0; q < 6; q++) tc[o + q] = rgb[q % 3] * a;
      }
    },
    update(dt, cam, focus, speedK) {
      for (let i = 0; i < N; i++) if (life[i] > 0) {
        life[i] -= dt; const k = Math.max(0, life[i] / max[i]); for (let q = 0; q < 3; q++) sp[i * 3 + q] += sv[i * 3 + q] * dt;
        const dr = Math.exp(-dt * 2.2); sv[i * 3] *= dr; sv[i * 3 + 2] *= dr; sa[i * 4 + 3] += dt * 3.4; sa[i * 4] = sa[i * 4 + 2] * k;
      } else sa[i * 4] = sa[i * 4 + 3] = 0;
      sg.attributes.position.needsUpdate = sg.attributes.aA.needsUpdate = true;
      for (let i = 0; i < S; i++) {
        const a = i * 3, b = i * 6; if (kl[i] <= 0) { for (let q = 0; q < 6; q++) kc[b + q] = 0; continue; }
        kl[i] -= dt; kv[a + 1] -= 17 * dt; for (let q = 0; q < 3; q++) kp[a + q] += kv[a + q] * dt;
        const e = Math.min(1, kl[i] * 4); for (let q = 0; q < 3; q++) { kb[b + q] = kp[a + q]; kb[b + 3 + q] = kp[a + q] - kv[a + q] * .022; }
        kc.set([9 * e, 4.6 * e, 1.1 * e, 2 * e, .4 * e, 0], b);
      }
      kg.attributes.position.needsUpdate = kg.attributes.color.needsUpdate = true;
      if (qDirty) { qg.attributes.position.needsUpdate = qg.attributes.a.needsUpdate = true; qDirty = false; }
      tg.attributes.position.needsUpdate = tg.attributes.color.needsUpdate = true;
      const u = dust.material.uniforms; u.cam.value.copy(cam.position); u.power.value = speedK * speedK * .5;
      const l = .018 + speedK * .016; u.tail.value.set(-Math.cos(focus.psi) * focus.v * l, 0, -Math.sin(focus.psi) * focus.v * l);
    },
  };
}
