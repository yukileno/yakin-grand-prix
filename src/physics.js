// Arcade car handling, collisions and computer drivers. Pure logic: no Three.js, no DOM.
import { HALF_WIDTH, clamp, lerp, smooth, angDiff } from './track.js';

export const DT = 1 / 120;
export const CAR_L = 2.35, CAR_W = 1.0;      // half length, half width
export const VMAX = 76, VBOOST = 98;         // m/s: about 274 and 353 km/h
const G = 24;                                // stronger than real, so jumps stay snappy

export function createCar(id, opts = {}) {
  return {
    id, x: 0, y: 0, z: 0, vy: 0, psi: 0, slip: 0, th: 0, v: 0, steer: 0, yaw: 0,
    s: 0, d: 0, air: 0, drift: 0, driftT: 0, gauge: 0.35, boost: false, kick: 0, tow: 0,
    pace: 1, grip: 1, impact: 0, scrape: 0, scrapeSide: 0, landed: 0, hit: 0, stuck: 0, wrongT: 0,
    finished: false, time: 0, lap: 0, lapStart: 0, laps: [], place: 0, ...opts,
  };
}

export function placeCar(car, track, s, d) {
  const f = track.frame(s, {});
  Object.assign(car, {
    x: f.x + f.nx * d, z: f.z + f.nz * d, y: track.height(s, d), vy: 0, psi: f.th, th: f.th,
    slip: 0, v: 0, steer: 0, yaw: 0, s, d, air: 0, drift: 0, driftT: 0, boost: false, kick: 0, stuck: 0, wrongT: 0,
  });
}

/** input: {steer -1..1, throttle 0..1, brake 0..1, drift bool, boost bool} */
export function stepCar(car, input, track, dt) {
  const ground = car.air === 0;
  const speed = Math.abs(car.v);
  car.impact = car.landed = car.hit = 0;

  // --- steering
  const rate = Math.abs(input.steer) > Math.abs(car.steer) && input.steer * car.steer >= 0 ? 7 : 11;
  car.steer += clamp(input.steer - car.steer, -rate * dt, rate * dt);
  const low = smooth(0, 9, speed);
  const wMax = Math.min(1.75, (47 * car.grip) / Math.max(speed, 1)) * low;

  // --- drift: hold the key while turning; the nose leads, the car swings round
  if (!car.drift && input.drift && ground && car.v > 20 && Math.abs(input.steer) > 0.25) {
    car.drift = Math.sign(input.steer); car.driftT = 0;
  }
  if (car.drift && (!input.drift || car.v < 15)) {
    if (car.driftT > 0.55 && car.v > 25) car.kick = Math.min(1, car.driftT / 1.8);
    car.drift = 0;
  }
  let targetSlip, w;
  if (car.drift) {
    const into = car.steer * car.drift;                    // 1 = tighter, -1 = counter-steer
    w = car.drift * Math.min(1.9, (60 * car.grip) / Math.max(speed, 1)) * (0.62 + 0.46 * into);
    targetSlip = car.drift * (0.36 + 0.20 * into);
    car.driftT += dt;
    if (ground) car.gauge = Math.min(1, car.gauge + dt * (0.17 + 0.26 * Math.abs(car.slip)) * Math.min(1, speed / 45));
  } else {
    w = car.steer * wMax * (car.v < 0 ? -1 : 1);
    targetSlip = car.steer * 0.055 * low;
  }
  if (!ground) w *= 0.3;
  car.psi += w * dt;
  car.slip += (targetSlip - car.slip) * Math.min(1, (car.drift ? 6.5 : 8) * dt);
  const th0 = car.th;
  car.th = car.psi + car.slip;
  car.yaw = angDiff(car.th, th0) / dt;

  // --- speed
  car.boost = !!input.boost && car.gauge > 0 && car.v > 5;
  if (car.boost) car.gauge = Math.max(0, car.gauge - dt / 2.9);
  car.gauge = Math.min(1, car.gauge + car.tow * 0.10 * dt);
  const top = (car.boost ? VBOOST : VMAX + car.tow * 7) * car.pace;
  let a = 0;
  if (ground || car.boost) {
    if (input.throttle > 0) {
      const r = car.v / top;
      a += r < 1 ? input.throttle * (car.boost ? 40 : 25) * (1 - Math.max(0, r) ** 2.2) : -(car.v - top) * 1.1;
    } else if (car.v > 0) a -= 5 + car.v * 0.10;
    if (input.brake > 0) a -= car.v > 0.5 ? 40 * input.brake : (car.v > -13 ? 14 : 0);
    else if (car.v < 0 && !input.throttle) a += 10;
    a -= track.slope(car.s) * 7;
    a -= Math.abs(car.steer) * (car.drift ? 5.5 : 6.5) * smooth(25, 60, speed);
  }
  if (car.kick > 0) { const k = Math.min(car.kick, dt * 3.2); a += (k / dt) * 5.5; car.kick -= k; }
  const v0 = car.v;
  car.v += a * dt;
  if (v0 > 0 && car.v < 0 && input.brake === 0) car.v = 0;

  // --- move
  car.x += Math.cos(car.psi) * car.v * dt;
  car.z += Math.sin(car.psi) * car.v * dt;
  const loc = track.locate(car.x, car.z, car.s);
  car.s = loc.s; car.d = loc.d;

  // --- walls
  const f = track.frame(car.s, car._f || (car._f = {}));
  const lean = Math.abs(Math.sin(car.th - f.th)) * (CAR_L - CAR_W) * 0.7;
  const lim = HALF_WIDTH - CAR_W - lean - 0.12;
  car.scrape = Math.max(0, car.scrape - dt * 6);
  if (Math.abs(car.d) > lim) {
    const side = Math.sign(car.d), over = Math.abs(car.d) - lim;
    car.x -= f.nx * side * over; car.z -= f.nz * side * over; car.d = side * lim;
    let vt = car.v * Math.cos(car.psi - f.th), vn = car.v * Math.sin(car.psi - f.th) * side;
    if (vn > 0) {
      car.impact = vn;
      vt *= 1 - clamp(vn / 60, 0, 0.45);
      vn *= -0.22;
      if (car.drift && car.impact > 7) { car.drift = 0; car.driftT = 0; }
      car.scrape = 1; car.scrapeSide = side;
    }
    vt -= Math.sign(vt) * Math.min(Math.abs(vt), 9 * dt);
    setVelocity(car, f, vt, vn * side);
    if (!car.drift) {                                       // the wall lines the car up again
      const e = angDiff(f.th + (Math.cos(car.th - f.th) < 0 ? Math.PI : 0), car.th);
      car.slip += clamp(e, -2.6 * dt, 2.6 * dt);
      car.th = car.psi + car.slip;
    }
  }

  // --- height
  const gy = track.height(car.s, car.d);
  if (car.air === 0) {
    const free = car.y + (car.vy - G * dt) * dt;
    if (free > gy + 0.004 && speed > 12) { car.vy -= G * dt; car.y = free; if (car.y > gy + 0.10) car.air = 1e-3; }
    else { car.vy = clamp((gy - car.y) / dt, -30, 30); car.y = gy; }
  } else {
    car.air += dt; car.vy -= G * dt; car.y += car.vy * dt;
    if (car.y <= gy) {
      car.landed = Math.max(0.01, (gy - track.height(car.s - 1, car.d)) * car.v - car.vy);
      car.y = gy; car.vy = 0; car.air = 0;
    }
  }
  car.tow = Math.max(0, car.tow - dt * 2.5);

  const facing = Math.cos(car.th - f.th);
  car.wrongT = facing < -0.3 && car.v > 3 ? car.wrongT + dt : 0;
  car.stuck = car.v < 4 && input.throttle > 0 ? car.stuck + dt : 0;
}

function setVelocity(car, f, vt, vn) {                      // track frame -> psi, v; heading is kept
  const back = car.v < 0 ? -1 : 1, m = Math.hypot(vt, vn);
  if (m > 0.3) {
    const psi = f.th + Math.atan2(vn * back, vt * back);
    car.slip = clamp(angDiff(car.th, psi), -1.1, 1.1); car.psi = psi;
  }
  car.v = m * back;
}

/** Car against car. Each car is two circles, so side-by-side contact slides instead of sticking. */
export function collideCars(cars) {
  const R = 1.12, off = 1.18;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 26 || Math.abs(a.y - b.y) > 1.3) continue;
      let best = null;
      for (const p of [-off, off]) for (const q of [-off, off]) {
        const ax = a.x + Math.cos(a.th) * p, az = a.z + Math.sin(a.th) * p;
        const bx = b.x + Math.cos(b.th) * q, bz = b.z + Math.sin(b.th) * q;
        const D = Math.hypot(bx - ax, bz - az), pen = 2 * R - D;
        if (pen > 0 && (!best || pen > best.pen)) best = { pen, nx: (bx - ax) / (D || 1), nz: (bz - az) / (D || 1) };
      }
      if (!best) continue;
      const { pen, nx, nz } = best;
      a.x -= nx * pen * 0.5; a.z -= nz * pen * 0.5; b.x += nx * pen * 0.5; b.z += nz * pen * 0.5;
      const vel = (c) => [Math.cos(c.psi) * c.v, Math.sin(c.psi) * c.v];
      const va = vel(a), vb = vel(b);
      const rel = (va[0] - vb[0]) * nx + (va[1] - vb[1]) * nz;
      if (rel <= 0) continue;
      const k = rel * 0.62;
      const put = (c, v, sg) => {
        const x = v[0] + sg * nx * k, z = v[1] + sg * nz * k, m = Math.hypot(x, z);
        if (c.v > 2 && m > 1) { const psi = Math.atan2(z, x); c.slip = clamp(angDiff(c.th, psi), -1, 1); c.psi = psi; c.v = m; }
        c.hit = Math.max(c.hit, rel);
      };
      put(a, va, -1); put(b, vb, 1);
    }
  }
}

/** Slipstream: 0..1 when close behind another car. */
export function updateTow(cars, len) {
  for (const a of cars) {
    let t = 0;
    for (const b of cars) {
      if (a === b) continue;
      const gap = (((b.s - a.s) % len) + len) % len;
      if (gap > 4 && gap < 34 && Math.abs(a.d - b.d) < 1.9 && a.v > 40) t = Math.max(t, 1 - (gap - 4) / 40);
    }
    a.tow = Math.max(a.tow, t);
  }
}

// ---------------------------------------------------------------- computer drivers
export const LEVELS = {
  easy: { pace: 0.885, grip: 0.90, boost: 0.35, catchUp: 0.05 },
  normal: { pace: 0.945, grip: 0.97, boost: 0.65, catchUp: 0.05 },
  hard: { pace: 1.0, grip: 1.04, boost: 1, catchUp: 0.03 },
};

export function createDriver(skill, seed) {
  return { skill, lane: Math.sin(seed * 7.3) * 1.6, laneT: 0, avoid: 0, wob: seed * 3.7, useBoost: false, drift: false };
}

export function drive(car, ai, track, cars, target, level, dt, out) {
  const len = track.length, v = Math.max(car.v, 8);
  ai.wob += dt;
  const gap = target ? target.s - car.s : 0;
  // Rubber band, small on purpose: hang back a little when far ahead, push when far behind.
  const band = target ? clamp(gap / 160, -1, 1) * level.catchUp : 0;
  car.pace = level.pace * ai.skill * (1 + band);
  car.grip = level.grip * lerp(1, ai.skill, 0.5);

  // Corner speed: the slowest point within braking distance.
  let vt = 200;
  for (let q = 4; q < 130; q += 6) {
    const k = Math.abs(track.at(track.lineCurv, car.s + q));
    const vc = Math.sqrt((49 * car.grip) / Math.max(k, 1e-3));
    vt = Math.min(vt, Math.sqrt(vc * vc + 2 * 27 * Math.max(0, q - 6)));
  }
  // Lane: racing line, plus room for whoever is in the way.
  let avoid = 0;
  for (const o of cars) {
    if (o === car) continue;
    const g = (((o.s - car.s + len / 2) % len) + len) % len - len / 2;
    if (g > -4 && g < 26 && (car.v > o.v - 3 || g < 5) && Math.abs(o.d - car.d) < 2.7) {
      const side = car.d >= o.d ? 1 : -1, room = side > 0 ? HALF_WIDTH - o.d : HALF_WIDTH + o.d;
      const dir = room > 3.6 ? side : -side;
      avoid = o.d + dir * 2.9 - track.line(car.s);
      if (g > 2 && g < 7 && Math.abs(o.d - car.d) < 1.8) vt = Math.min(vt, o.v + 1);
    }
  }
  ai.avoid += (avoid - ai.avoid) * Math.min(1, 3.5 * dt);
  const look = 9 + v * 0.42;
  const f = track.frame(car.s + look, ai._f || (ai._f = {}));
  const lane = clamp(track.line(car.s + look) + ai.avoid + ai.lane * 0.5 + Math.sin(ai.wob * 0.5) * 0.4, -(HALF_WIDTH - 1.7), HALF_WIDTH - 1.7);
  const gx = f.x + f.nx * lane - car.x, gz = f.z + f.nz * lane - car.z;
  const err = angDiff(Math.atan2(gz, gx), car.psi);
  const need = (2 * Math.sin(err) * v) / Math.hypot(gx, gz);  // yaw rate for the arc to the aim point
  const wMax = Math.min(1.75, (47 * car.grip) / v);

  // Tight corners are taken sideways, like a player would.
  const kNow = track.at(track.lineCurv, car.s + 6);
  if (!ai.drift && Math.abs(need) > wMax * 0.80 && v > 24 && v < 62 && Math.abs(kNow) > 0.014 && Math.abs(car.d) < HALF_WIDTH - 2.2) ai.drift = true;
  if (ai.drift && (Math.abs(track.at(track.lineCurv, car.s + 10)) < 0.008 || (car.drift && need * car.drift < 0))) ai.drift = false;
  let steer;
  if (car.drift) {
    const wd = Math.min(1.9, (60 * car.grip) / v);
    steer = clamp(((need * car.drift) / wd - 0.62) / 0.46, -1, 1) * car.drift;
  } else steer = clamp(need / wMax, -1, 1);

  // Boost on the straights.
  let ahead = 0;
  for (let q = 0; q < 110; q += 10) ahead = Math.max(ahead, Math.abs(track.at(track.lineCurv, car.s + q)));
  if (!ai.useBoost && car.gauge > 1.25 - level.boost * 0.7 && ahead < 0.006 && car.v > 40) ai.useBoost = true;
  if (ai.useBoost && (car.gauge < 0.03 || ahead > 0.0085)) ai.useBoost = false;

  out.steer = steer;
  out.drift = ai.drift;
  out.throttle = car.v < vt ? 1 : 0;
  out.brake = car.v > vt + 2.5 ? clamp((car.v - vt) / 9, 0, 1) : 0;
  out.boost = ai.useBoost;
  return out;
}
