// Shared shader code. The lamps and LED rails repeat along the track, so a surface can work out what it
// mirrors from its own track position alone: no reflection render, and the lights stream over road and cars.
import * as THREE from 'three';
import { HALF_WIDTH } from './track.js';

export const LAMP_PITCH = 12;

export const lightUniforms = {
  tlTex: { value: null }, tlLen: { value: 1 }, tlTime: { value: 0 }, noiseTex: { value: null },
};

// Rows of tlTex: 0 lamp colour + style (0 cross bar, 1 lengthwise), 1 LED colour + lamp height,
// 2 light pool colour + evenness, 3 floor colour + roughness.
export const LIGHT_GLSL = /* glsl */`
uniform sampler2D tlTex, noiseTex; uniform float tlLen, tlTime;
const float TLP = ${LAMP_PITCH.toFixed(1)}; const float TLW = ${HALF_WIDTH.toFixed(2)};
vec4 tlRow(float s, float row){ return texture2D(tlTex, vec2(s / tlLen, (row + .5) / 4.)); }
float tlBox(float u, float w, float b){ return clamp((w + b - abs(u)) / (2. * b), 0., 1.) * min(1., w / b); }
float tlPulse(float s){ float p = fract(s / 84. - tlTime * .85); return .55 + 1.5 * smoothstep(.72, 1., p); }
vec3 tlMirror(float s, float d, float h, vec3 r, float rough){
  vec3 c = vec3(0.);
  if (r.y > .012) {
    float H = tlRow(s, 1.).a, t = (H - h) / r.y;
    if (t > 0. && t < 420.) {
      float ss = s + r.x * t, dd = d + r.z * t, b = .03 + rough * min(t, 34.) * .8;
      vec4 L = tlRow(ss, 0.);
      float u = mod(ss + TLP * .5, TLP) - TLP * .5;
      float bars = tlBox(u, .30, b * 1.25) * tlBox(dd, 3.1, b);
      float rails = tlBox(dd - 2.6, .13, b) + tlBox(dd + 2.6, .13, b);
      c += L.rgb * mix(bars, rails, L.a) * exp(-t * .010);
    }
  }
  if (abs(r.z) > .008) {
    float t = ((r.z > 0. ? TLW : -TLW) - d) / r.z, y = h + r.y * t, ss = s + r.x * t;
    if (t > 0. && t < 260.) c += tlRow(ss, 1.).rgb * tlPulse(ss) * tlBox(y - .80, .05, .02 + rough * min(t, 24.) * .55) * exp(-t * .016);
  }
  return c;
}
vec3 tlPool(float s, float d){
  vec4 p = tlRow(s, 2.);
  float k = mix(.52 + .48 * cos(6.2831853 * s / TLP), .85, p.a);
  vec3 led = tlRow(s, 1.).rgb * tlPulse(s) * .10 * exp(-(TLW - min(abs(d), TLW)) * 1.1);
  return p.rgb * k * (1. - .45 * smoothstep(3., 10., abs(d))) + led;
}
`;

/** Road surface: painted lines, rubbered groove, damp patches and streaming reflections. */
export function roadMaterial(track) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, lightUniforms, { startS: { value: track.startS } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSD; attribute vec2 aT; varying vec4 vSD; varying vec2 vT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSD = aSD; vT = aT;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIGHT_GLSL}\nuniform float startS; varying vec4 vSD; varying vec2 vT; float gRough; float gPaint;`)
      .replace('#include <map_fragment>', /* glsl */`
        float s = vSD.x, d = vSD.y, kerb = vSD.z, lane = vSD.w, ad = abs(d);
        vec4 base = tlRow(s, 3.);
        float n1 = texture2D(noiseTex, vec2(d, s) * .13).r, n2 = texture2D(noiseTex, vec2(d, s) * .9).g, n3 = texture2D(noiseTex, vec2(d * 1.6, s) * .017).b;
        vec3 col = base.rgb * (.62 + .55 * n1) * (.8 + .4 * n2);
        float aa = fwidth(d) * .8 + .004, as = fwidth(s) * .8 + .004;
        #define BAND(v, w, e) (1. - smoothstep((w) - (e), (w) + (e), abs(v)))
        float groove = exp(-pow((d - lane) / 1.5, 2.)) * .42 + exp(-pow((d - lane * .4) / 3.2, 2.)) * .12;
        col *= 1. - groove;
        // slab joints: the regular beat under the car
        float joint = BAND(mod(s + 3., 6.) - 3., .025, as);
        col *= 1. - .55 * joint * (1. - smoothstep(.0, .5, as));
        float wear = smoothstep(.22, .55, n2 * .6 + n1 * .5);
        float line = BAND(ad - (TLW - .62), .075, aa);
        float dash = BAND(d, .06, aa) * smoothstep(.0, .02, sin(s * 1.0472)) * .55;
        vec3 yellow = vec3(.92, .55, .03);
        gPaint = max(line, dash) * wear;
        col = mix(col, mix(yellow, vec3(.75), step(.5, dash)), gPaint * .85);
        float hz = smoothstep(-.04 - as, .04 + as, sin((s + d * sign(d)) * 4.2));
        float kb = smoothstep(TLW - .50 - aa, TLW - .50 + aa, ad) * kerb;
        col = mix(col, mix(vec3(.02), yellow, hz), kb * (.55 + .45 * wear));
        gPaint = max(gPaint, kb);
        float inStart = step(startS, s) * step(s, startS + 1.8);
        float ck = step(.5, fract(floor((s - startS) / .6) * .5 + floor((d + 20.) / .6) * .5));
        col = mix(col, vec3(mix(.03, .82, ck)), inStart * step(ad, TLW - .7));
        float wet = smoothstep(.50, .64, n3 + n1 * .12);
        col *= 1. - .45 * wet;
        gRough = mix(base.a * (.55 + .9 * n2 * n1 * 2.), .012, wet * .94) + gPaint * .08;
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough * 2.6 + .22, .16, 1.);')
      .replace('#include <emissivemap_fragment>', /* glsl */`
        {
          vec3 V = normalize(vViewPosition);
          float g = texture2D(noiseTex, vec2(vSD.y, vSD.x) * .47).r - .5, g2 = texture2D(noiseTex, vec2(vSD.y, vSD.x) * 1.9).g - .5;
          vec3 R = inverseTransformDirection(reflect(-V, normal), viewMatrix);
          vec2 T = normalize(vT), Nn = vec2(-T.y, T.x);
          vec3 r = vec3(dot(R.xz, T), R.y, dot(R.xz, Nn));
          float bump = .012 + gRough * .22; r.z += g * bump; r.y = abs(r.y + (g2 * .4 + g * .3) * bump);
          r = normalize(r);
          float nv = clamp(dot(normal, V), 0., 1.), F = .04 + .92 * pow(1. - nv, 3.4);
          totalEmissiveRadiance += tlMirror(vSD.x, vSD.y, 0., r, gRough) * F * (1. - .55 * gPaint);
          totalEmissiveRadiance += diffuseColor.rgb * tlPool(vSD.x, vSD.y);
        }`);
  };
  return m;
}

/** Swept side barrier: concrete with hazard panels in bends and an LED rail that runs with the race. */
export function barrierMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, lightUniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSD; varying vec4 vSD;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSD = aSD;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIGHT_GLSL}\nvarying vec4 vSD;`)
      .replace('#include <map_fragment>', /* glsl */`
        float s = vSD.x, h = vSD.y, bend = vSD.z, inner = vSD.w;
        float n1 = texture2D(noiseTex, vec2(s, h) * .21).r, n2 = texture2D(noiseTex, vec2(s, h * 2.) * .07).b;
        vec3 col = vec3(.17, .175, .18) * (.6 + .7 * n1) * (.75 + .5 * n2);
        float seam = 1. - smoothstep(.03, .05 + fwidth(s), abs(mod(s, 3.) - 1.5));
        col *= 1. - .6 * seam;
        float hz = smoothstep(-.05, .05, sin((s * sign(bend + .0001) + h * .9) * 3.4));
        float panel = step(.14, h) * step(h, .62) * smoothstep(.2, .5, abs(bend)) * inner;
        col = mix(col, mix(vec3(.015), vec3(.95, .50, .02), hz), panel * .92);
        diffuseColor.rgb = col;`)
      .replace('#include <emissivemap_fragment>', /* glsl */`
        { float rail = (1. - smoothstep(.040, .052, abs(vSD.y - .80))) * vSD.w;
          vec4 E = tlRow(vSD.x, 1.);
          totalEmissiveRadiance += E.rgb * tlPulse(vSD.x) * rail * 1.7;
          float near = exp(-abs(vSD.y - .80) * 9.) * vSD.w;
          totalEmissiveRadiance += diffuseColor.rgb * (tlPool(vSD.x, 6.) * .8 + E.rgb * tlPulse(vSD.x) * near * .8); }`);
  };
  return m;
}

/** Car surfaces: same streaming lights, seen from the car's own place on the track. */
export function carShading(material, car, { livery = null, strength = 1 } = {}) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, lightUniforms, car, livery ? { livTex: { value: livery } } : {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOP, vON, vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vON = normal; vWP = (modelMatrix * vec4(position, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIGHT_GLSL}\nuniform vec4 cSD; uniform vec2 cT; uniform vec3 cP; varying vec3 vOP, vON, vWP;${livery ? '\nuniform sampler2D livTex;' : ''}`)
      .replace('#include <map_fragment>', livery ? /* glsl */`
        { vec3 on = normalize(vON);
          vec2 top = vec2((vOP.x + 2.55) / 5.1, (vOP.z + 1.1) / 2.2 * .44);
          vec2 sR = vec2((vOP.x + 2.55) / 5.1, .44 + (1. - clamp(vOP.y / 1.4, 0., 1.)) * .28);
          vec2 sL = vec2((2.55 - vOP.x) / 5.1, .72 + (1. - clamp(vOP.y / 1.4, 0., 1.)) * .28);
          vec3 a = texture2D(livTex, top).rgb, b = texture2D(livTex, on.z > 0. ? sR : sL).rgb;
          diffuseColor.rgb = mix(a, b, smoothstep(.60, .68, abs(on.z))); }` : '')
      .replace('#include <emissivemap_fragment>', /* glsl */`
        { vec3 V = normalize(vViewPosition);
          vec3 R = inverseTransformDirection(reflect(-V, normal), viewMatrix), Nw = inverseTransformDirection(normal, viewMatrix);
          vec2 Nn = vec2(-cT.y, cT.x), q = vWP.xz - cP.xz;
          float s = cSD.x + dot(q, cT), d = cSD.y + dot(q, Nn), h = max(.02, vWP.y - cP.y);
          vec3 r = vec3(dot(R.xz, cT), R.y, dot(R.xz, Nn));
          float nv = clamp(dot(normal, V), 0., 1.), F = mix(.13 + .87 * pow(1. - nv, 3.), .8, metalnessFactor * .7);
          totalEmissiveRadiance += tlMirror(s, d, h, r, roughnessFactor * .10) * F * ${strength.toFixed(2)};
          totalEmissiveRadiance += diffuseColor.rgb * tlPool(s, 0.) * (.45 + .55 * max(Nw.y, 0.)); }`);
  };
  material.customProgramCacheKey = () => `car${livery ? 1 : 0}${strength}`;
  return material;
}

/** Last pass: speed blur from the vanishing point, slight lens split, tone mapping, vignette, grain. */
export const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, amount: { value: 0 }, center: { value: new THREE.Vector2(0.5, 0.56) },
    car: { value: new THREE.Vector4(0.5, 0.3, 0.2, 0.2) }, aspect: { value: 1.7 }, time: { value: 0 },
    split: { value: 0 }, flash: { value: new THREE.Vector4(1, 1, 1, 0) }, exposure: { value: 1 }, fade: { value: 0 }, dim: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float amount, aspect, time, split, exposure, fade, dim; uniform vec2 center; uniform vec4 car, flash; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + time * 7.13) * 43758.5453); }
    vec3 aces(vec3 x){ x *= .72; return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
    void main(){
      vec2 dir = vUv - center; float r = length(dir * vec2(aspect, 1.));
      vec2 q = (vUv - car.xy) / car.zw; float keep = smoothstep(.75, 1.35, length(q));
      float a = amount * smoothstep(.10, .95, r) * keep;
      vec3 c = vec3(0.);
      if (a > .0015) {
        float j = hash(gl_FragCoord.xy); float w = 0.;
        for (int i = 0; i < 12; i++) { float t = (float(i) + j) / 12.; vec2 p = vUv - dir * a * t; float k = 1. - t * .5; c += min(texture2D(tDiffuse, p).rgb, vec3(12.)) * k; w += k; }
        c /= w;
      } else c = texture2D(tDiffuse, vUv).rgb;
      if (split > .0005) { vec2 o = dir * split * r; c.r = mix(c.r, texture2D(tDiffuse, vUv - o).r, .7); c.b = mix(c.b, texture2D(tDiffuse, vUv + o).b, .7); }
      c *= exposure * (1. - .38 * smoothstep(.45, 1.15, r));
      c += flash.rgb * flash.a * (.25 + .75 * smoothstep(.2, 1., r));
      c = aces(c);
      c = pow(c, vec3(1. / 2.2));
      c = mix(c, c * c * (3. - 2. * c), .28);
      c += (hash(gl_FragCoord.xy + 3.1) - .5) * .022;
      c = mix(c, vec3(dot(c, vec3(.3, .6, .1))) * .42, dim * .55);
      gl_FragColor = vec4(c * (1. - fade), 1.);
    }`,
};
