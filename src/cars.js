// Visible cars: body with its own livery, SimReady wheels, lamps, shadows and flames.
import * as THREE from 'three';
import { carShading } from './shaders.js';
import { TEAMS, liveryTexture, plate } from './textures.js';
import { HALF_WIDTH, clamp, lerp } from './track.js';

const WHEELS = [[1.40, 1], [1.40, -1], [-1.38, 1], [-1.38, -1]];
const RADIUS = 0.336, TRACKW = 0.845;

/** Dissolve the part of a car that is nearer to the camera than `cut` metres, so a rival on your bumper never hides the road. */
function seeThrough(material, uniforms, cut) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.onBeforeCompile = (sh, renderer) => {
    before.call(material, sh, renderer); Object.assign(sh.uniforms, uniforms);
    const decl = Object.keys(uniforms)[0] === 'cCuts' ? 'uniform float cCuts[6];' : 'uniform float cCut;';
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${decl} varying vec2 vCut;`).replace('#include <project_vertex>', `#include <project_vertex>\nvCut = vec2(-mvPosition.z, ${cut});`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vCut;').replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vCut.y > 0. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) > smoothstep(vCut.y - 1., vCut.y, vCut.x)) discard;');
  };
  material.customProgramCacheKey = () => `${key}|see`;
  return material;
}

export function buildCars(track, carGltf, models, count) {
  const root = new THREE.Group(), views = [];
  const soft = plate(128, 128, null, (g) => { const q = g.createRadialGradient(64, 64, 4, 64, 64, 64); q.addColorStop(0, 'rgba(0,0,0,.95)'); q.addColorStop(.55, 'rgba(0,0,0,.72)'); q.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = q; g.fillRect(0, 0, 128, 128); });
  const beam = plate(128, 128, null, (g) => { for (const y of [48, 80]) { g.save(); g.translate(44, y); g.scale(1.3, .72); const q = g.createRadialGradient(-10, 0, 1, 0, 0, 60); q.addColorStop(0, 'rgba(255,255,255,.7)'); q.addColorStop(.45, 'rgba(255,255,255,.22)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(-60, -60, 120, 120); g.restore(); } g.globalCompositeOperation = 'destination-in'; const e = g.createLinearGradient(0, 0, 128, 0); e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(.16, '#000'); e.addColorStop(.6, '#000'); e.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = e; g.fillRect(0, 0, 128, 128); });
  const flameTex = plate(16, 64, null, (g) => { const q = g.createLinearGradient(0, 0, 0, 64); q.addColorStop(0, 'rgba(255,255,255,0)'); q.addColorStop(.7, 'rgba(255,255,255,.7)'); q.addColorStop(1, '#fff'); g.fillStyle = q; g.fillRect(0, 0, 16, 64); });
  const flameG = new THREE.ConeGeometry(.085, 1, 12, 1, true).rotateZ(Math.PI / 2).translate(-.5, 0, 0);

  const wheelMesh = (parts) => parts.map(({ geometry, material }) => { const m = new THREE.InstancedMesh(geometry, material, count * 4); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.castShadow = true; root.add(m); return m; });
  const tyres = wheelMesh(models.cartire.parts), rims = wheelMesh(models.rim.parts);
  for (const m of rims) { m.material = m.material.clone(); m.material.metalness = .55; m.material.roughness = .5; m.material.metalnessMap = m.material.roughnessMap = m.material.normalMap = null; m.material.color.setRGB(.42, .42, .44); }

  const cuts = { cCuts: { value: new Array(6).fill(0) } };
  for (const m of [...tyres, ...rims]) { m.material = m.material.clone(); seeThrough(m.material, cuts, 'cCuts[gl_InstanceID / 4]'); }

  for (let i = 0; i < count; i++) {
    const team = TEAMS[i], cut = { cCut: { value: 0 } }, u = { cSD: { value: new THREE.Vector4() }, cT: { value: new THREE.Vector2(1, 0) }, cP: { value: new THREE.Vector3() } };
    const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
    const mats = {
      paint: carShading(new THREE.MeshPhysicalMaterial({ roughness: .30, metalness: .05, clearcoat: 1, clearcoatRoughness: .05 }), u, { livery: liveryTexture(team), strength: 1.15 }),
      glass: carShading(new THREE.MeshStandardMaterial({ color: 0x050608, roughness: .06, metalness: .1 }), u, { strength: 1.4 }),
      carbon: carShading(new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: .42 }), u, { strength: .8 }),
      accent: carShading(new THREE.MeshStandardMaterial({ color: team.wing, roughness: .35 }), u, { strength: .9 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x030303, roughness: .95 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x9a9488, roughness: .3, metalness: 1 }),
      head: new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 8, 9.5) }),
      tail: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, .05, .03) }),
    };
    if (i) for (const m of Object.values(mats)) seeThrough(m, cut, 'cCut');
    carGltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = new THREE.Mesh(o.geometry, mats[o.material.name] || mats.dark);
      m.castShadow = ['paint', 'carbon', 'accent'].includes(o.material.name); m.receiveShadow = false;
      body.add(m);
    });
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 3.1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    const lights = new THREE.Mesh(new THREE.PlaneGeometry(15, 5.6).rotateX(-Math.PI / 2).translate(9.6, 0, 0), new THREE.MeshBasicMaterial({ map: beam, transparent: true, opacity: .26, color: new THREE.Color(.75, .82, 1), blending: THREE.AdditiveBlending, fog: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
    blob.renderOrder = 1; lights.renderOrder = 2;
    const ground = new THREE.Group(); ground.add(blob, lights); root.add(ground);
    const flames = [-.1, .1].map((z) => { const m = new THREE.Mesh(flameG, new THREE.MeshBasicMaterial({ map: flameTex, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); m.position.set(-2.32, .43, z); m.visible = false; body.add(m); return m; });
    root.add(group);
    views.push({ team, group, body, ground, mats, u, cut, flames, blob, spin: 0, roll: 0, pitch: 0, squat: 0, q: new THREE.Quaternion(), pos: new THREE.Vector3(), first: true });
  }

  const f = {}, up = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), M = new THREE.Matrix4(), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4(), qt = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), V = new THREE.Vector3(), E = new THREE.Euler();
  return {
    root, views,
    /** depth = how far in front of the camera rivals stay see-through while they are in line with it. */
    clearView(camera, depth) {
      for (let i = 1; i < count; i++) { V.copy(views[i].pos).applyMatrix4(camera.matrixWorldInverse); const k = clamp((2.5 - Math.abs(V.x)) / 1.1, 0, 1) * (V.z > -(depth + 3) ? 1 : 0); cuts.cCuts.value[i] = views[i].cut.cCut.value = depth * k; }
    },
    /** a = blend between the last two physics states. */
    update(cars, prev, a, dt, time) {
      cars.forEach((c, i) => {
        const v = views[i], p = prev[i], th = p.th + Math.atan2(Math.sin(c.th - p.th), Math.cos(c.th - p.th)) * a;
        v.pos.set(lerp(p.x, c.x, a), lerp(p.y, c.y, a), lerp(p.z, c.z, a)); v.th = th;
        track.frame(c.s, f);
        const slope = track.slope(c.s), tb = Math.tan(f.bank);
        // ground normal from the slope along the track and the bank across it
        up.set(-f.tx * slope + f.nx * tb, 1, -f.tz * slope + f.nz * tb).normalize();
        X.set(Math.cos(th), 0, Math.sin(th)); X.addScaledVector(up, -X.dot(up)).normalize();
        if (c.air > 0) { X.y = lerp(X.y, clamp(c.vy / Math.max(c.v, 20), -.25, .2), .5); X.normalize(); }
        Z.crossVectors(X, up).normalize(); Y.crossVectors(Z, X);
        qt.setFromRotationMatrix(M.makeBasis(X, Y, Z));
        if (v.first) { v.q.copy(qt); v.first = false; } else v.q.slerp(qt, 1 - Math.exp(-dt * (c.air ? 5 : 16)));
        v.group.position.copy(v.pos); v.group.quaternion.copy(v.q);
        // body leans out of the bend, squats under power and dives on the brakes
        const acc = dt > 0 ? clamp((c.v - (v.v0 ?? c.v)) / dt, -45, 45) : 0; v.v0 = c.v;
        const k = 1 - Math.exp(-dt * 9);
        v.roll += (clamp(c.yaw * c.v * .0011, -.07, .07) - v.roll) * k; v.pitch += (clamp(acc * .0011, -.045, .035) - v.pitch) * k;
        if (c.landed > 2) v.squat = -Math.min(.09, c.landed * .012); v.squat += (0 - v.squat) * (1 - Math.exp(-dt * 7));
        v.body.rotation.set(v.roll, 0, v.pitch); v.body.position.y = v.squat + Math.sin(time * 61 + i) * .0022 * Math.min(1, c.v / 40);
        const gy = track.height(c.s, c.d);
        v.u.cSD.value.set(c.s, c.d, 0, 0); v.u.cT.value.set(f.tx, f.tz); v.u.cP.value.set(v.pos.x, gy, v.pos.z);
        v.ground.position.set(v.pos.x, gy + .03, v.pos.z); v.ground.quaternion.copy(v.q);
        v.blob.material.opacity = clamp(1 - (v.pos.y - gy) * .5, .15, 1);
        const brake = c.braking || c.v < .5 ? 13 : 3.4; v.mats.tail.color.setRGB(brake, brake * .022, brake * .012);
        const on = c.boost || c.kick > .05;
        v.flames.forEach((m, n) => { m.visible = on; if (on) { const l = (c.boost ? 1.25 : .7) * (.75 + .5 * Math.random()); m.scale.set(l, 1 + Math.random() * .4, 1 + Math.random() * .4); m.material.color.setRGB(...(c.boost ? [3.2, 5.2, 11] : [10, 4.2, 1])); } });
        v.spin += (c.v * dt) / RADIUS;
        WHEELS.forEach(([x, side], n) => {
          const steer = n < 2 ? clamp(c.steer * .30 - c.slip * .55, -.6, .6) : 0;
          E.set(0, -steer + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 0, 'YXZ');
          M2.compose(V.set(x, RADIUS + .005, side * TRACKW), qt.setFromEuler(E), one);
          M3.makeRotationX(side > 0 ? -v.spin : v.spin); M2.multiply(M3); M3.makeTranslation(0, -RADIUS, 0); M2.multiply(M3);
          M2.premultiply(M.compose(v.group.position, v.group.quaternion, one));
          for (const m of tyres) m.setMatrixAt(i * 4 + n, M2);
          M3.makeTranslation(0, RADIUS - .2607, 0); M2.multiply(M3);
          for (const m of rims) m.setMatrixAt(i * 4 + n, M2);
        });
      });
      for (const m of [...tyres, ...rims]) m.instanceMatrix.needsUpdate = true;
    },
  };
}
