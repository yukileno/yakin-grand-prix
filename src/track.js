// Circuit geometry. Pure maths, no Three.js and no DOM, so it also runs in Node.
//
// Coordinates: metres, +Y up. `s` is the distance along the centre line, `d` the
// offset to the right of it. Heading `th` has forward = (cos th, sin th) in (x, z).

export const HALF_WIDTH = 7.2;          // drivable half width
export const WALL_HEIGHT = 0.95;

// Centre line in plan view [x, z], driven in this order.
const WAYPOINTS = [
  [-150, -1], [-90, 0], [0, 0], [90, -7], [168, -4], [230, 26], [258, 84],
  [238, 142], [182, 172], [112, 170], [52, 149], [-6, 156], [-60, 172], [-108, 164],
  [-128, 156], [-136, 135], [-128, 114], [-108, 106], [-62, 102], [0, 108], [62, 113], [112, 114],
  [133, 105], [142, 84], [133, 63], [112, 54], [60, 52], [0, 55], [-52, 46], [-100, 60], [-150, 46],
  [-195, 53], [-214, 45], [-222, 26], [-214, 7], [-195, -1],
];

// Sections, each beginning at the point of the centre line nearest to [x, z].
const ZONE_STARTS = [
  { at: [-150, -1], id: 'yard' }, { at: [36, -2], id: 'racks' }, { at: [14, 152], id: 'yard' },
  { at: [-12, 54], id: 'cold' }, { at: [-178, 51], id: 'yard' },
];

const wrap = (v, n) => ((v % n) + n) % n;
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function catmull(p0, p1, p2, p3, t) {   // centripetal Catmull-Rom
  const k = (a, b) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]) ** 0.5, 1e-4);
  const t1 = k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3), u = lerp(t1, t2, t);
  const mix = (a, b, ta, tb) => [0, 1].map((i) => (a[i] * (tb - u) + b[i] * (u - ta)) / (tb - ta));
  const a1 = mix(p0, p1, 0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
  return mix(mix(a1, a2, 0, t2), mix(a2, a3, t1, t3), t1, t2);
}

export function createTrack() {
  const W = WAYPOINTS, nW = W.length;
  // Dense samples, then an even spacing close to one metre.
  const dense = [];
  for (let i = 0; i < nW; i++) {
    for (let k = 0; k < 80; k++) {
      dense.push(catmull(W[wrap(i - 1, nW)], W[i], W[(i + 1) % nW], W[(i + 2) % nW], k / 80));
    }
  }
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const L0 = cum[dense.length], n = Math.round(L0);
  let px = new Float64Array(n), pz = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const t = (i / n) * L0;
    while (cum[j + 1] < t) j++;
    const f = (t - cum[j]) / (cum[j + 1] - cum[j]);
    const a = dense[j], b = dense[(j + 1) % dense.length];
    px[i] = lerp(a[0], b[0], f); pz[i] = lerp(a[1], b[1], f);
  }
  const blur = (arr, r, times) => {
    for (let q = 0; q < times; q++) {
      const out = new Float64Array(n);
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += arr[wrap(k, n)];
      for (let i = 0; i < n; i++) { out[i] = sum / (2 * r + 1); sum += arr[(i + r + 1) % n] - arr[wrap(i - r, n)]; }
      arr = out;
    }
    return arr;
  };
  px = blur(px, 6, 2); pz = blur(pz, 6, 2);

  // Exact length after smoothing; ds is very close to 1 m.
  let length = 0;
  for (let i = 0; i < n; i++) length += Math.hypot(px[(i + 1) % n] - px[i], pz[(i + 1) % n] - pz[i]);
  const ds = length / n;
  const tx = new Float64Array(n), tz = new Float64Array(n);
  let curv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = (i + 1) % n;
    const dx = px[b] - px[a], dz = pz[b] - pz[a], m = Math.hypot(dx, dz);
    tx[i] = dx / m; tz[i] = dz / m;
  }
  for (let i = 0; i < n; i++) {
    const a = wrap(i - 1, n), b = (i + 1) % n;
    curv[i] = angDiff(Math.atan2(tz[b], tx[b]), Math.atan2(tz[a], tx[a])) / (2 * ds);
  }
  curv = blur(curv, 4, 2);

  const near = ([x, z]) => {            // plan point -> distance along the track
    let best = 0, bd = 1e18;
    for (let i = 0; i < n; i++) { const q = (px[i] - x) ** 2 + (pz[i] - z) ** 2; if (q < bd) { bd = q; best = i; } }
    return best * ds;
  };

  // Height: a ramp up to a 7 m deck after the hairpin, then a kicker and a drop.
  const jump = near([94, 53]);
  const keys = [
    [near([-34, 105]), 0], [near([54, 112]), 7], [jump - 34, 7], [jump - 16, 7.15], [jump, 8.5],
    [jump + 1.5, 8.35], [jump + 46, 0.25], [jump + 58, 0],
  ];
  const profile = (s) => {
    if (s <= keys[0][0] || s >= keys[keys.length - 1][0]) return 0;
    let i = 0;
    while (keys[i + 1][0] < s) i++;
    const [a, ya] = keys[i], [b, yb] = keys[i + 1];
    const t = (s - a) / (b - a);
    return i === 0 ? lerp(ya, yb, t * t * (3 - 2 * t)) : lerp(ya, yb, i === 3 ? t * t * 0.55 + t * 0.45 : t);
  };
  let y = new Float64Array(n), bank = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    y[i] = profile(i * ds);
    bank[i] = clamp(curv[i] * 7.5, -0.13, 0.13);   // right-hand bend: left (outer) edge up
  }
  y = blur(y, 1, 1);
  bank = blur(bank, 14, 2);
  for (let i = 0; i < n; i++) y[i] += HALF_WIDTH * Math.tan(Math.abs(bank[i]));

  const at = (arr, s) => {
    const f = wrap(s / ds, n), i = Math.floor(f) % n;
    return lerp(arr[i], arr[(i + 1) % n], f - Math.floor(f));
  };
  const zones = ZONE_STARTS.map((z) => ({ id: z.id, s: near(z.at) }));
  const zoneAt = (s) => {
    s = wrap(s, length);
    let id = zones[0].id;
    for (const z of zones) if (s >= z.s) id = z.id;
    return id;
  };

  const T = {
    n, ds, length, px, pz, y, tx, tz, curv, bank, zones, zoneAt, jump,
    startS: near([-40, 0]),
    at,
    /** Position, tangent and right normal on the centre line. */
    frame(s, out = {}) {
      const f = wrap(s / ds, n), i = Math.floor(f) % n, j = (i + 1) % n, t = f - Math.floor(f);
      out.x = lerp(px[i], px[j], t); out.z = lerp(pz[i], pz[j], t); out.y = lerp(y[i], y[j], t);
      const a = lerp(tx[i], tx[j], t), b = lerp(tz[i], tz[j], t), m = Math.hypot(a, b);
      out.tx = a / m; out.tz = b / m; out.nx = -out.tz; out.nz = out.tx;
      out.bank = lerp(bank[i], bank[j], t); out.curv = lerp(curv[i], curv[j], t);
      out.th = Math.atan2(out.tz, out.tx);
      return out;
    },
    height(s, d) { return at(y, s) - d * Math.tan(at(bank, s)); },
    slope(s) { return (at(y, s + 1) - at(y, s - 1)) / 2; },
    /** Closest point on the centre line, starting from a guess. */
    locate(x, z, guess) {
      let s = guess;
      const f = T._f;
      for (let k = 0; k < 4; k++) {
        T.frame(s, f);
        const ex = x - f.x, ez = z - f.z;
        const along = ex * f.tx + ez * f.tz, d = ex * f.nx + ez * f.nz;
        const step = along / Math.max(0.35, 1 - d * f.curv);
        s += clamp(step, -12, 12);
        if (Math.abs(step) < 0.01) break;
      }
      T.frame(s, f);
      return { s, d: (x - f.x) * f.nx + (z - f.z) * f.nz };
    },
    /** Global search, for tests and respawns. */
    search(x, z) {
      let b = 0, bd = 1e18;
      for (let i = 0; i < n; i++) { const q = (px[i] - x) ** 2 + (pz[i] - z) ** 2; if (q < bd) { bd = q; b = i; } }
      return T.locate(x, z, b * ds);
    },
    _f: {},
  };

  // Racing line: smallest change of direction inside the track, on a 6 m grid.
  const m = Math.round(length / 6), ld = new Float64Array(m), lim = HALF_WIDTH - 2.0;
  const fr = Array.from({ length: m }, (_, i) => T.frame((i / m) * length, {}));
  const pt = (i) => { const f = fr[wrap(i, m)], q = ld[wrap(i, m)]; return [f.x + f.nx * q, f.z + f.nz * q]; };
  for (let it = 0; it < 900; it++) {
    for (let i = 0; i < m; i++) {
      const a = pt(i - 1), b = pt(i + 1), a2 = pt(i - 2), b2 = pt(i + 2), f = fr[i];
      const gx = (4 * (a[0] + b[0]) - a2[0] - b2[0]) / 6, gz = (4 * (a[1] + b[1]) - a2[1] - b2[1]) / 6;
      const want = (gx - f.x) * f.nx + (gz - f.z) * f.nz;
      ld[i] = clamp(lerp(ld[i], want, 0.8), -lim, lim);
    }
  }
  T.line = (s) => { const f = wrap(s / length, 1) * m, i = Math.floor(f) % m; return lerp(ld[i], ld[(i + 1) % m], f - Math.floor(f)); };
  T.lineCurv = new Float64Array(n);
  const lp = (s) => { const f = T.frame(s, {}), q = T.line(s); return [f.x + f.nx * q, f.z + f.nz * q]; };
  for (let i = 0; i < n; i++) {
    const a = lp(i * ds - 7), b = lp(i * ds), c = lp(i * ds + 7);
    T.lineCurv[i] = angDiff(Math.atan2(c[1] - b[1], c[0] - b[0]), Math.atan2(b[1] - a[1], b[0] - a[0])) / 7;
  }
  T.lineCurv = blur(T.lineCurv, 4, 1);
  return T;
}
