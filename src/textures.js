// Canvas textures: noise, signs, floor stencils and car liveries. Nothing is downloaded.
import * as THREE from 'three';

export const JP = '"BIZ UDPGothic","Yu Gothic UI","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif';
export const EN = '"Barlow Condensed","Arial Narrow",sans-serif';

export function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return c;
}
export function texture(c, { repeat = false, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

/** Tileable value noise: r medium, g fine, b broad. */
export function noiseTexture(size = 256) {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const layer = (freqs) => {
    const out = new Float32Array(size * size); let amp = 1, tot = 0;
    for (const f of freqs) {
      const g = Float32Array.from({ length: f * f }, rnd);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = (x / size) * f, v = (y / size) * f, i = Math.floor(u), j = Math.floor(v);
        let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
        const G = (p, q) => g[(q % f) * f + (p % f)];
        out[y * size + x] += amp * ((G(i, j) * (1 - a) + G(i + 1, j) * a) * (1 - b) + (G(i, j + 1) * (1 - a) + G(i + 1, j + 1) * a) * b);
      }
      tot += amp; amp *= 0.55;
    }
    let lo = 9, hi = -9; for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return out.map((v) => (v - lo) / (hi - lo));
  };
  const r = layer([8, 16, 32, 64]), g = layer([64, 128]), b = layer([4, 8, 16, 32]);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([r[i] * 255, g[i] * 255, b[i] * 255, 255], i * 4);
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

export function barcode(g, x, y, w, h, seed = 1, color = '#111') {
  g.fillStyle = color; let s = seed * 97 + 13, p = x;
  while (p < x + w) { s = (s * 1103 + 377) % 9973; const b = 1 + (s % 4), gap = 1 + ((s >> 3) % 3); g.fillRect(p, y, Math.min(b * w / 160, x + w - p), h); p += (b + gap) * w / 160; }
}

// Everyone races for a delivery label. The player is the night shift.
export const TEAMS = [
  { name: '夜勤', en: 'NIGHT SHIFT', no: 1, base: '#ff4d0a', alt: '#111214', ink: '#ffffff', wing: '#f4f4f2' },
  { name: '天地無用', en: 'THIS WAY UP', no: 10, base: '#e9ecee', alt: '#d3121a', ink: '#d3121a', wing: '#d3121a' },
  { name: '割れ物注意', en: 'FRAGILE', no: 24, base: '#c40f18', alt: '#f5f5f3', ink: '#ffffff', wing: '#f5f5f3' },
  { name: '時間指定', en: 'ON THE DOT', no: 7, base: '#1846c9', alt: '#f2d21b', ink: '#ffffff', wing: '#f2d21b' },
  { name: '着払い', en: 'PAY ON ARRIVAL', no: 33, base: '#0a7a4b', alt: '#e8efe9', ink: '#ffffff', wing: '#111214' },
  { name: '再配達', en: 'MISSED YOU', no: 88, base: '#f3c20c', alt: '#111214', ink: '#111214', wing: '#111214' },
];

/** 1024 square: top view (0-.44), right side (.44-.72), left side (.72-1). 1 m is about 200 px. */
export function liveryTexture(t) {
  const c = canvas(1024, 1024, (g) => {
    const px = 1024 / 5.1, T = 0.44 * 1024, SH = 0.28 * 1024;
    g.fillStyle = t.base; g.fillRect(0, 0, 1024, 1024);
    // top: two stripes and a number for the camera behind
    const X = (x) => (x + 2.55) * px, Z = (z) => ((z + 1.1) / 2.2) * T;
    g.fillStyle = t.alt;
    g.beginPath(); g.moveTo(X(2.5), Z(-.20)); g.lineTo(X(-2.5), Z(-.46)); g.lineTo(X(-2.5), Z(-.20)); g.lineTo(X(2.5), Z(-.09)); g.fill();
    g.beginPath(); g.moveTo(X(2.5), Z(.20)); g.lineTo(X(-2.5), Z(.46)); g.lineTo(X(-2.5), Z(.20)); g.lineTo(X(2.5), Z(.09)); g.fill();
    g.save(); g.translate(X(1.42), Z(0)); g.rotate(Math.PI / 2);
    g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 47, 0, 7); g.fill();
    g.fillStyle = '#111'; g.font = `800 74px ${EN}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t.no, 0, 5); g.restore();
    // sides
    for (const [y0, flip] of [[T, 1], [T + SH, -1]]) {
      g.save(); g.beginPath(); g.rect(0, y0, 1024, SH); g.clip();
      const x = (v) => (flip > 0 ? v + 2.55 : 2.55 - v) * px, y = (h) => y0 + (1 - h / 1.4) * SH;
      g.fillStyle = t.alt;
      g.beginPath(); g.moveTo(x(-2.55), y(.62)); g.lineTo(x(-.75), y(.34)); g.lineTo(x(2.5), y(.18)); g.lineTo(x(2.5), y(0)); g.lineTo(x(-2.55), y(0)); g.fill();
      g.beginPath(); g.moveTo(x(-1.05), y(1.4)); g.lineTo(x(-1.30), y(1.4)); g.lineTo(x(-1.85), y(.4)); g.lineTo(x(-1.60), y(.4)); g.fill();
      g.fillStyle = t.ink; g.textBaseline = 'middle'; g.textAlign = 'center';
      let size = 54; g.font = `800 ${size}px ${JP}`;
      while (g.measureText(t.name).width > 262) g.font = `800 ${--size}px ${JP}`;
      g.fillText(t.name, x(.30), y(.50));
      // shipping sticker with bar code on the door
      g.fillStyle = '#fff'; g.fillRect(x(-1.98) - 32, y(.70), 64, 40);
      barcode(g, x(-1.98) - 26, y(.70) + 5, 52, 20, t.no); g.fillStyle = '#111'; g.font = `700 11px ${EN}`; g.fillText(`No.${t.no}`, x(-1.98), y(.70) + 33);
      g.restore();
    }
  });
  const tex = texture(c, { aniso: 8 }); tex.flipY = false;
  return tex;
}

/** Text plate for signs, portals and floor stencils. */
export function plate(w, h, bg, draw, opt) {
  return texture(canvas(w, h, (g) => { if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); } draw(g, w, h); }), opt);
}
export function fit(g, text, x, y, maxW, size, font, weight = 800) {
  g.font = `${weight} ${size}px ${font}`;
  while (g.measureText(text).width > maxW && size > 8) g.font = `${weight} ${--size}px ${font}`;
  g.fillText(text, x, y);
}
