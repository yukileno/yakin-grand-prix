// Things to crash into. Real masses and collision shapes from the SimReady sidecars, simulated by Rapier.
import * as THREE from 'three';
import { HALF_WIDTH as W, WALL_HEIGHT } from './track.js';
import { zoneMix, rng } from './world.js';

/** What a hit means for the player: gauge gained, speed lost. */
export const KINDS = {
  boxL: { gauge: .055, slow: .35, soft: true }, boxM: { gauge: .045, slow: .25, soft: true },
  cone: { gauge: 0, slow: .8 }, wetfloor: { gauge: 0, slow: .8 },
  barrel: { gauge: 0, slow: 2.6, heavy: true }, drumBlue: { gauge: 0, slow: 2.2, heavy: true }, drumFiber: { gauge: 0, slow: 4, heavy: true },
};

function layout() {
  const r = rng(77), out = [], put = (kind, s, d, h = 0, yaw = 0) => out.push({ kind, s, d, h, yaw });
  const pyramid = (s, d, n, kind = 'boxL') => { const q = kind === 'boxL' ? .62 : .525; for (let v = 0; v < n; v++) for (let i = 0; i < n - v; i++) put(kind, s + (r() - .5) * .06, d + (i - (n - v - 1) / 2) * (q + .03), v * q, (r() - .5) * .1); };
  const row = (kind, s0, s1, step, d) => { for (let s = s0; s <= s1; s += step) put(kind, s, d); };
  pyramid(228, 3.4, 4); pyramid(300, -4.0, 3); pyramid(352, 4.4, 3, 'boxM');
  row('drumFiber', 436, 440, 1.0, -5.4); pyramid(492, -3.6, 4); put('wetfloor', 560, -4.2); put('wetfloor', 566, 3.9);
  pyramid(622, -3.6, 4); row('cone', 688, 712, 6, 6.2); pyramid(752, 3.8, 3); row('barrel', 806, 811, 1.1, -5.3);
  row('cone', 888, 960, 8, 6.45); pyramid(1012, 0, 5); pyramid(1046, 4.6, 3, 'boxM');
  row('cone', 1196, 1268, 8, -6.45); row('barrel', 1172, 1176, 1.1, 5.2);
  put('wetfloor', 1398, -4.4); pyramid(1424, 4.3, 3); row('drumBlue', 1478, 1482, .9, -5.2); pyramid(1518, 4.4, 4, 'boxM');
  row('cone', 1604, 1664, 8, 6.45); pyramid(1700, -4.2, 4); pyramid(58, 4.2, 4);
  return out;
}

export function buildProps(RAPIER, track, models, sidecars, carCount) {
  const root = new THREE.Group(), list = layout(), f = {}, up = new THREE.Vector3(0, 1, 0);
  const world = new RAPIER.World({ x: 0, y: -14, z: 0 }); world.timestep = 1 / 60;
  // Track surface and barriers as one triangle mesh, plus the yard floor.
  const v = [], idx = [], n = Math.round(track.length / 3);
  for (let i = 0; i < n; i++) {
    const s = (i / n) * track.length; track.frame(s, f);
    for (const [d, h] of [[-W, WALL_HEIGHT], [-W, 0], [W, 0], [W, WALL_HEIGHT]]) v.push(f.x + f.nx * d, track.height(s, d) + h, f.z + f.nz * d);
    const a = i * 4, b = ((i + 1) % n) * 4;
    for (let k = 0; k < 3; k++) idx.push(a + k, a + k + 1, b + k, a + k + 1, b + k + 1, b + k);
  }
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(idx)).setFriction(.7));
  world.createCollider(RAPIER.ColliderDesc.cuboid(700, 1, 600).setTranslation(15, -1.08, 85).setFriction(.8));

  const shapes = (kind) => {
    const sc = sidecars[kind], [w, h, d] = sc.size_m, m = sc.physics.mass_kg, C = RAPIER.ColliderDesc;
    const mk = (c, y, mass) => c.setTranslation(0, y, 0).setMass(mass).setFriction(sc.physics.dynamic_friction ?? .5).setRestitution(.18);
    if (kind === 'cone') return [mk(C.cuboid(w / 2, .035, d / 2), .035, m * .6), mk(C.cone(h / 2 - .03, w * .3), h / 2 + .02, m * .4)];
    if (kind === 'wetfloor') return [mk(C.cone(h / 2, w * .42), h / 2, m)];
    if (['barrel', 'drumBlue', 'drumFiber'].includes(kind)) return [mk(C.cylinder(h / 2, w / 2), h / 2, m)];
    return [mk(C.cuboid(w / 2, h / 2, d / 2), h / 2, m)];
  };
  const byKind = {};
  for (const p of list) {
    track.frame(p.s, f);
    p.home = { x: f.x + f.nx * p.d, y: track.height(p.s, p.d) + p.h + .01, z: f.z + f.nz * p.d };
    p.rot = new THREE.Quaternion().setFromAxisAngle(up, -f.th + p.yaw);
    p.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(p.home.x, p.home.y, p.home.z).setRotation(p.rot).setLinearDamping(.12).setAngularDamping(.4).setCcdEnabled(true));
    for (const c of shapes(p.kind)) world.createCollider(c, p.body);
    p.body.sleep(); p.moved = false;
    (byKind[p.kind] ||= []).push(p);
  }
  const col = new THREE.Color();
  const sets = Object.entries(byKind).map(([kind, items]) => {
    const meshes = models[kind].parts.map(({ geometry, material }) => {
      const m = new THREE.InstancedMesh(geometry, material, items.length); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.frustumCulled = false;
      items.forEach((p, i) => { const t = zoneMix(track, p.s, 'tint'); m.setColorAt(i, col.setRGB(...t.map((q) => Math.max(q * 1.25, .55)))); });
      root.add(m); return m;
    });
    return { items, meshes };
  });
  const carBodies = Array.from({ length: carCount }, () => {
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0));
    world.createCollider(RAPIER.ColliderDesc.cuboid(2.3, .42, .98).setTranslation(0, .55, 0).setFriction(.3).setRestitution(.35), b);
    return b;
  });
  const M = new THREE.Matrix4(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
  const place = (p, i, meshes) => { const t = p.body.translation(), r = p.body.rotation(); M.compose(P.set(t.x, t.y, t.z), Q.set(r.x, r.y, r.z, r.w), one); for (const m of meshes) m.setMatrixAt(i, M); };
  const drawAll = () => { for (const { items, meshes } of sets) { items.forEach((p, i) => place(p, i, meshes)); for (const m of meshes) m.instanceMatrix.needsUpdate = true; } };
  const home = (p) => { p.body.setTranslation(p.home, false); p.body.setRotation(p.rot, false); p.body.setLinvel({ x: 0, y: 0, z: 0 }, false); p.body.setAngvel({ x: 0, y: 0, z: 0 }, false); p.body.sleep(); p.moved = false; };
  drawAll();
  let tick = 0;
  return {
    root, list, world,
    reset() { list.forEach(home); drawAll(); },
    teleport(cars) { cars.forEach((c, i) => carBodies[i].setTranslation({ x: c.x, y: c.y, z: c.z }, true)); },
    /** One 1/60 s step. onHit(prop, car) fires the first time something is knocked over. */
    step(cars, focus, onHit) {
      cars.forEach((c, i) => {
        carBodies[i].setNextKinematicTranslation({ x: c.x, y: c.y, z: c.z });
        const h = -c.th / 2; carBodies[i].setNextKinematicRotation({ x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) });
      });
      world.step(); tick++;
      const L = track.length;
      for (const p of list) {
        if (!p.moved) {
          const l = p.body.linvel();
          if (l.x * l.x + l.y * l.y + l.z * l.z > 2.2) {
            p.moved = true; const t = p.body.translation(); let who = null, bd = 30;
            for (const c of cars) { const q = (c.x - t.x) ** 2 + (c.z - t.z) ** 2; if (q < bd) { bd = q; who = c; } }
            if (who) onHit(p, who);
          }
        } else if (tick % 30 === 0) {                 // tidy up behind the player
          const gap = (((p.s - focus.s) % L) + L) % L;
          if (gap > 330 && gap < L - 140) home(p);
        }
      }
    },
    draw() {
      for (const { items, meshes } of sets) { let any = false; items.forEach((p, i) => { if (p.moved || p.drawn !== p.moved) { place(p, i, meshes); any = true; p.drawn = p.moved; } }); if (any) for (const m of meshes) m.instanceMatrix.needsUpdate = true; }
    },
  };
}
