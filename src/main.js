// Night Shift GP: loading, race flow, camera and drawing.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { createTrack, clamp, lerp, smooth, HALF_WIDTH } from './track.js';
import { DT, VMAX, LEVELS, createCar, placeCar, stepCar, collideCars, updateTow, createDriver, drive } from './physics.js';
import { buildWorld, zoneMix } from './world.js';
import { buildCars } from './cars.js';
import { buildProps, KINDS } from './props.js';
import { buildFx } from './fx.js';
import { FinalShader } from './shaders.js';
import { TEAMS } from './textures.js';
import { createAudio } from './audio.js';
import { createHud, clock } from './hud.js';

const LAPS = 3, COUNT = 6, SAVE = 'yakin-gp:v1';
const LEVEL_NAMES = { easy: '見習い', normal: '一人前', hard: '班長' };
const NEAR = ['rack', 'pallet', 'stackA', 'stackB', 'boxL', 'boxM', 'drumBlue', 'drumFiber', 'barrel', 'cone', 'tire', 'wall', 'truss', 'lamp', 'fence', 'wetfloor', 'rim', 'cartire', 'forklift', 'fan'];
const FAR = ['pallet', 'stackA', 'stackB', 'boxL', 'barrel', 'tire', 'wall', 'truss', 'lamp', 'fence'];
const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;

const store = { level: 'normal', best: null, wins: {}, sound: true, music: true };
try { Object.assign(store, JSON.parse(localStorage.getItem(SAVE) || '{}')); } catch { /* storage is optional */ }
const save = () => { try { localStorage.setItem(SAVE, JSON.stringify(store)); } catch { /* storage is optional */ } };

// ---------------------------------------------------------------- loading
async function load(onStep) {
  const loader = new GLTFLoader(), models = {}, names = [...NEAR, ...FAR.map((n) => `${n}.far`)];
  let done = 0; const total = names.length + 3, tickUp = (x) => { onStep(++done / total); return x; };
  const parts = (gltf) => {
    const out = []; gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { if (o.isMesh) { const g = o.geometry.clone().applyMatrix4(o.matrixWorld); o.material.envMapIntensity = .7; out.push({ geometry: g, material: o.material }); } });
    return { parts: out };
  };
  const sideP = fetch('./assets/m/sidecars.json').then((r) => { if (!r.ok) throw new Error('sidecars.json'); return r.json(); }).then(tickUp);
  const carP = loader.loadAsync('./assets/m/car.glb').then(tickUp);
  const physP = import('rapier').then(async (R) => { await R.default.init(); return R.default; }).catch((e) => { console.warn('physics engine unavailable, props are left out', e); return null; }).then(tickUp);
  await Promise.all(names.map(async (n) => { models[n] = parts(await loader.loadAsync(`./assets/m/${n}.glb`)); tickUp(); }));
  await Promise.all(['800 20px "Barlow Condensed"', 'italic 800 20px "Barlow Condensed"', '700 20px "Barlow Condensed"'].map((f) => document.fonts.load(f))).catch(() => {});
  return { models, sidecars: await sideP, car: await carP, RAPIER: await physP };
}

function environment(renderer) {
  const s = new THREE.Scene(); s.background = new THREE.Color(.012, .014, .018);
  const add = (w, h, d, x, y, z, r, g, b) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), side: THREE.DoubleSide })); m.position.set(x, y, z); s.add(m); };
  add(60, .1, 60, 0, -3, 0, .05, .05, .052);
  for (let i = -3; i <= 3; i++) add(.8, .1, 7, i * 6, 7, 0, 5, 4.6, 4);
  add(60, 6, .1, 0, 2, 16, .10, .085, .07); add(60, 6, .1, 0, 2, -16, .07, .085, .10); add(60, .25, .1, 0, 1, 15.8, 2, .7, .1); add(60, .25, .1, 0, 1, -15.8, 2, .7, .1);
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, .03).texture; p.dispose(); return t;
}

async function boot() {
  const track = createTrack(), res = await load((k) => { $('prog').style.width = `${k * 100}%`; });
  const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.info.autoReset = false;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(66, 1.7, .12, 1900);
  scene.fog = new THREE.FogExp2(0x0e1016, .0042); scene.environment = environment(renderer); scene.environmentIntensity = .55;
  scene.add(new THREE.HemisphereLight(0xe8eefc, 0x54504a, 1.15));
  const sun = new THREE.DirectionalLight(0xfff2e0, 1.0); sun.castShadow = true; sun.shadow.mapSize.set(1536, 1536); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 70 }); scene.add(sun, sun.target);
  const beam = new THREE.SpotLight(0xdfe8ff, 90, 70, .52, .75, 1.5); scene.add(beam, beam.target);

  const world = buildWorld(track, res.models); scene.add(world.root);
  const carView = buildCars(track, res.car, res.models, COUNT); scene.add(carView.root);
  const props = res.RAPIER ? buildProps(res.RAPIER, track, res.models, res.sidecars, COUNT) : null; if (props) scene.add(props.root);
  const fx = buildFx(track, COUNT); scene.add(fx.root);
  const audio = createAudio(), hud = createHud(track);
  audio.setOn(store.sound); audio.setMusic(store.music);

  const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), .26, .5, 1.25); composer.addPass(bloom);
  const final = new ShaderPass(FinalShader); composer.addPass(final); const U = final.uniforms;

  // ---- resolution follows the frame rate
  let ratio = Math.min(devicePixelRatio || 1, 1.5), top = ratio;
  const resize = () => { const w = innerWidth, h = innerHeight; renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); composer.setPixelRatio(ratio); composer.setSize(w, h); bloom.setSize(w * ratio * .5, h * ratio * .5); camera.aspect = w / h; U.aspect.value = w / h; fx.smoke.material.uniforms.scale.value = h * ratio * .9; };
  addEventListener('resize', resize); resize();

  // ---------------------------------------------------------------- state
  const cars = Array.from({ length: COUNT }, (_, i) => createCar(i)), me = cars[0], prev = cars.map((c) => ({ x: 0, y: 0, z: 0, th: 0 }));
  const drivers = cars.map((_, i) => createDriver([1.0, 1.0, .985, .972, .958, .944][i], i + 1));
  let mode = 'title', level = LEVELS[store.level] ? store.level : 'normal', raceT = 0, countT = 0, lampN = -1, acc = 0, time = 0, pausedFrom = null, order = [...cars], camMode = 0, autopilot = false, tick = 0, press = -9, bestLap = null, hitStop = 0;
  const keys = new Set(), inputs = cars.map(() => ({ steer: 0, throttle: 0, brake: 0, drift: false, boost: false }));

  const grid = (attract) => {
    cars.forEach((c, i) => {
      const slot = attract ? i : (i === 0 ? COUNT - 1 : i - 1);              // the player starts last
      placeCar(c, track, track.startS - 5.5 - slot * 7.6 + (attract ? 170 : 0), slot % 2 ? 2.7 : -2.7);
      Object.assign(c, { gauge: .35, lap: 0, laps: [], lapStart: 0, finished: false, time: 0, pace: 1, grip: 1, tow: 0, launch: false, scrape: 0 });
      if (attract) c.v = 40;
      Object.assign(drivers[i], { drift: false, useBoost: false, avoid: 0 });
    });
    snap(); fx.clear(); props?.reset(); props?.teleport(cars); order = ranking(); carView.views.forEach((v) => { v.first = true; });
  };
  const snap = () => cars.forEach((c, i) => { const p = prev[i]; p.x = c.x; p.y = c.y; p.z = c.z; p.th = c.th; });
  const ranking = () => [...cars].sort((a, b) => (a.finished && b.finished ? a.time - b.time : a.finished ? -1 : b.finished ? 1 : b.s - a.s));

  const go = (m) => {
    mode = m; hud.show('title', m === 'title'); hud.show('result', m === 'result'); hud.show('pause', m === 'pause'); hud.show('hud', ['grid', 'race', 'pause', 'done'].includes(m));
    audio.duck(['title', 'result', 'pause'].includes(m));
  };
  const toTitle = () => { grid(true); go('title'); audio.playMusic(false); shot.t = 0; $('go').focus({ preventScroll: true }); };
  const toGrid = () => {
    level = document.querySelector('input[name=lv]:checked')?.value || level; store.level = level; save();
    audio.start(); audio.playMusic(false); hud.reset(); grid(false); raceT = 0; countT = -1.6; lampN = -1; press = -9; bestLap = null; world.setStartLamps(0, false); cam.cut = true; go('grid');
  };
  const pause = () => { if (mode === 'race' || mode === 'grid') { pausedFrom = mode; go('pause'); audio.playMusic(false); $('resume').focus({ preventScroll: true }); } };
  const resume = () => { if (mode !== 'pause') return; go(pausedFrom); if (pausedFrom === 'race') audio.playMusic(true); last = performance.now(); };

  const finish = () => {
    go('done'); const pos = ranking().indexOf(me) + 1; audio.thump(.5, 300, .4, 3000); hud.toast(pos === 1 ? '1位でゴール' : `${pos}位でゴール`, clock(me.time)); doneT = 0;
  };
  let doneT = 0;
  const showResult = () => {
    // Drivers still on the road get an estimate from their pace so far.
    const rows = ranking().map((c, i) => { const left = LAPS * track.length + track.startS - c.s, t = c.finished ? c.time : raceT + left / 58; return { pos: i + 1, me: c === me, name: TEAMS[c.id].name, color: TEAMS[c.id].base, time: clock(t), best: clock(Math.min(...(c.laps.length ? c.laps : [Infinity]))) }; });
    const pos = rows.findIndex((r) => r.me) + 1, best = Math.min(...me.laps); let note = '';
    if (store.best == null || best < store.best) { note = store.best == null ? `最速ラップ ${clock(best)} を記録しました` : `最速ラップを ${(store.best - best).toFixed(2)}秒 更新しました`; store.best = best; } else note = `自己ベストまであと ${(best - store.best).toFixed(2)}秒`;
    if (pos === 1) store.wins[level] = (store.wins[level] || 0) + 1;
    if (pos === 1 && level !== 'hard') note += `。次は「${LEVEL_NAMES[level === 'easy' ? 'normal' : 'hard']}」に挑戦できます`;
    save(); hud.result({ rows, pos, time: me.time, note, level: LEVEL_NAMES[level] }); go('result'); audio.playMusic(false); $('again').focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- input
  const down = (...c) => c.some((k) => keys.has(k));
  const BLOCK = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const playing = ['race', 'grid', 'done'].includes(mode);
    if (playing && BLOCK.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (!$('credits').hidden) { if (e.code === 'Escape') $('credits').hidden = true; return; }
    keys.add(e.code);
    if (mode === 'title') {
      if (['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code) && document.activeElement?.name !== 'lv') { const l = ['easy', 'normal', 'hard'], i = clamp(l.indexOf(document.querySelector('input[name=lv]:checked').value) + (/Right|D$/.test(e.code) ? 1 : -1), 0, 2); document.querySelector(`input[value=${l[i]}]`).checked = true; e.preventDefault(); }
      if (e.code === 'Enter' && document.activeElement?.id !== 'creditsBtn') { e.preventDefault(); toGrid(); }
    } else if (mode === 'result') { if (e.code === 'Enter' && document.activeElement?.id !== 'home') { e.preventDefault(); toGrid(); } } else if (e.code === 'KeyP' || e.code === 'Escape') { e.preventDefault(); if (mode === 'pause') resume(); else pause(); } else if (playing) {
      if (down('ArrowUp', 'KeyW') && ['ArrowUp', 'KeyW'].includes(e.code)) press = countT;
      if (e.code === 'KeyC') { camMode = (camMode + 1) % 3; cam.cut = true; }
      if (e.code === 'KeyR' && mode === 'race') rescue(me);
    }
    if (e.code === 'KeyM') sound(!audio.on);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); if (!autopilot) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && !autopilot) pause(); });
  const sound = (v) => { audio.setOn(v); store.sound = v; $('optSound').checked = v; save(); };
  $('go').onclick = toGrid; $('again').onclick = toGrid; $('restart').onclick = toGrid; $('home').onclick = toTitle; $('quit').onclick = toTitle; $('resume').onclick = resume;
  $('creditsBtn').onclick = () => { $('credits').hidden = false; $('creditsClose').focus(); }; $('creditsClose').onclick = () => { $('credits').hidden = true; $('creditsBtn').focus(); };
  $('optSound').checked = store.sound; $('optMusic').checked = store.music; $('optSound').onchange = (e) => sound(e.target.checked); $('optMusic').onchange = (e) => { audio.setMusic(e.target.checked); store.music = e.target.checked; save(); };
  { const r = document.querySelector(`input[value=${level}]`); if (r) r.checked = true; }
  $('creditList').replaceChildren(...Object.entries(res.sidecars).filter(([n]) => NEAR.includes(n)).map(([, s]) => { const li = document.createElement('li'), a = document.createElement('a'); li.textContent = `${s.license.attribution} `; a.href = s.license.source; a.textContent = '配布元'; li.append(a); return li; }));

  const rescue = (c) => { const d = clamp(track.line(c.s), -3, 3), keep = { gauge: c.gauge }; placeCar(c, track, c.s, d); Object.assign(c, keep); c.v = 14; const p = prev[c.id]; p.x = c.x; p.y = c.y; p.z = c.z; p.th = c.th; carView.views[c.id].first = true; if (c === me) cam.cut = true; };

  // ---------------------------------------------------------------- simulation
  const onHit = (p, c) => {
    const k = KINDS[p.kind], mine = c === me && mode === 'race', dist = Math.hypot(c.x - me.x, c.z - me.z);
    c.v = Math.max(8, c.v - k.slow);
    if (k.gauge) { c.gauge = Math.min(1, c.gauge + k.gauge); if (mine) hud.got(); }
    if (dist < 45 && mode !== 'title') { const a = 1 - dist / 45; k.soft ? audio.thump(.30 * a, 150 + Math.random() * 60, .16, 700) : k.heavy ? audio.thump(.42 * a, 92, .34, 420) : audio.thump(.22 * a, 260, .1, 1700); }
    if (mine) shake = Math.max(shake, k.heavy ? .5 : .16);
    if (k.soft) { const b = zoneMix(track, c.s, 'tint')[0]; for (let i = 0; i < 2; i++) fx.puff(p.home.x, p.home.y + .4, p.home.z, Math.cos(c.psi) * c.v * .3, 1.2, Math.sin(c.psi) * c.v * .3, 1.1, .5, b * .6, .28); }
  };
  let shake = 0;
  const simulate = () => {
    snap(); time += DT; tick++;
    if (mode === 'grid') {
      countT += DT;
      const n = countT < 0 ? 0 : Math.min(5, Math.floor(countT / .72) + 1);
      if (n !== lampN) { lampN = n; world.setStartLamps(n, false); if (n) { audio.beep(440, .14); if (n >= 3) hud.count(String(6 - n)); } }
      if (countT >= 5 * .72 + .25) {
        world.setStartLamps(5, true); hud.count('GO', true); audio.beep(880, .5); audio.playMusic(true); mode = 'race'; audio.duck(false);
        const early = countT - press; cars.forEach((c) => { c.launch = true; });
        if (early < .62 && down('ArrowUp', 'KeyW')) { me.v = 9; me.kick = 1.6; me.gauge = Math.min(1, me.gauge + .25); hud.toast('ロケットスタート', '', true); }
      }
    }
    if (mode === 'race' || mode === 'done') raceT += DT;
    const live = mode !== 'grid';
    updateTow(cars, track.length);
    cars.forEach((c, i) => {
      const inp = inputs[i], human = c === me && !autopilot && (mode === 'race' || mode === 'grid');
      if (human) {
        inp.steer = (down('ArrowRight', 'KeyD') ? 1 : 0) - (down('ArrowLeft', 'KeyA') ? 1 : 0); inp.throttle = down('ArrowUp', 'KeyW') ? 1 : 0; inp.brake = down('ArrowDown', 'KeyS') ? 1 : 0;
        inp.drift = down('Space', 'KeyK', 'KeyZ'); const b = down('KeyX', 'KeyJ'); if (b && !inp.boost && c.gauge > .05 && live) { audio.whoosh(); flash = .5; } inp.boost = b; c.pace = 1; c.grip = 1;
      } else drive(c, drivers[i], track, cars, mode === 'title' || autopilot || c === me ? null : me, LEVELS[mode === 'title' ? 'hard' : level], DT, inp);
      c.throttling = inp.throttle > 0; c.braking = inp.brake > .2 && c.v > 1;
      if (!live) { c.steer = lerp(c.steer, inp.steer, .1); return; }
      stepCar(c, inp, track, DT);
      if (c.launch && c.v > 24) c.launch = false;
      if (c !== me || autopilot) { if (c.stuck > 1.6 || c.wrongT > 1.6) rescue(c); }
      if (c === me && mode !== 'title') {
        if (c.impact > 2.5) { audio.thump(Math.min(.8, c.impact * .045), 85, .26, 1300); shake = Math.max(shake, Math.min(1.1, c.impact * .055)); fx.burst(c.x + Math.cos(c.th), c.y + .5, c.z + Math.sin(c.th), Math.cos(c.psi) * c.v, Math.sin(c.psi) * c.v, 22); }
        if (c.landed > 3) { audio.thump(.6, 70, .3, 500); shake = Math.max(shake, .55); fx.burst(c.x, c.y + .1, c.z, Math.cos(c.psi) * c.v, Math.sin(c.psi) * c.v, 26, 4); }
      }
    });
    if (live) collideCars(cars);
    if (me.hit > 2 && mode !== 'title') { audio.thump(Math.min(.5, me.hit * .05), 130, .16, 2000); shake = Math.max(shake, Math.min(.7, me.hit * .05)); fx.burst(me.x, me.y + .5, me.z, Math.cos(me.psi) * me.v, Math.sin(me.psi) * me.v, 10); }
    if (props && live && tick % 2 === 0) props.step(cars, me, onHit);
    if (mode === 'race' || mode === 'done') for (const c of cars) {
      const lap = Math.floor((c.s - track.startS) / track.length);
      if (!c.finished && lap > c.lap) {
        c.lap = lap; const t = raceT - c.lapStart; c.laps.push(t); c.lapStart = raceT;
        if (c === me) { const rec = store.best != null && t < store.best && (bestLap == null || t < bestLap); if (bestLap == null || t < bestLap) bestLap = t; audio.beep(rec ? 1320 : 990, .12, .2); if (lap === LAPS - 1) hud.toast('ファイナルラップ', clock(t)); else if (lap < LAPS) hud.toast(rec ? '自己ベスト' : `${lap}周目`, clock(t), true); }
        if (lap >= LAPS) { c.finished = true; c.time = raceT; if (c === me) finish(); }
      }
    }
    if (tick % 12 === 0) order = ranking();
  };

  // ---------------------------------------------------------------- camera
  const cam = { yaw: 0, y: 0, dist: 6, fov: 66, roll: 0, cut: true, look: new THREE.Vector3(), swing: 0 }, shot = { t: 0, kind: 0, s: 0, d: 0, h: 0, who: 0 };
  let flash = 0, blur = 0; const v3 = new THREE.Vector3(), tmp = {}, carBox = new THREE.Vector4(.5, .3, .2, .2);
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const camera_ = (dt) => {
    if (mode === 'title') {                         // trackside television
      shot.t -= dt; const lead = cars[shot.who];
      if (shot.t <= 0 || (shot.kind === 0 && lead.s - shot.s > 46)) {
        shot.kind = Math.random() < .55 ? 0 : 1 + Math.floor(Math.random() * 2); shot.who = Math.floor(Math.random() * COUNT); shot.t = shot.kind ? 5.5 : 6.5; const c = cars[shot.who]; shot.s = c.s + 74; const side = Math.random() < .5 ? -1 : 1; shot.d = side * 5.7; shot.h = .55 + Math.random() * 1.7; cam.cut = true;
      }
      const c = cars[shot.who], p = carView.views[shot.who].pos;
      if (shot.kind === 0) { track.frame(shot.s, tmp); camera.position.set(tmp.x + tmp.nx * shot.d, track.height(shot.s, shot.d) + shot.h, tmp.z + tmp.nz * shot.d); v3.set(p.x, p.y + .7, p.z); const D = camera.position.distanceTo(v3); cam.fov = clamp(1500 / Math.max(D, 12), 24, 72); } else {
        const a = c.psi + (shot.kind === 1 ? Math.PI * .86 : -.42), r = shot.kind === 1 ? 6.4 : 5.6; camera.position.set(p.x + Math.cos(a) * r, p.y + (shot.kind === 1 ? 1.25 : .75), p.z + Math.sin(a) * r); v3.set(p.x + Math.cos(c.psi) * 1.5, p.y + .75, p.z + Math.sin(c.psi) * 1.5); cam.fov = 64;
      }
      cam.look.lerp(v3, cam.cut ? 1 : 1 - Math.exp(-dt * 14)); cam.cut = false; camera.up.set(0, 1, 0); camera.lookAt(cam.look); camera.fov = cam.fov;
      camera.setViewOffset(innerWidth, innerHeight, innerWidth > 900 ? -innerWidth * .15 : 0, 0, innerWidth, innerHeight); blur = lerp(blur, .05 * calm, .1); return me;
    }
    camera.clearViewOffset();
    const c = me, vw = carView.views[0], p = vw.pos, k = clamp(Math.abs(c.v) / VMAX, 0, 1.35), cut = cam.cut; cam.cut = false;
    const orbit = mode === 'done' || mode === 'result', want = c.psi + c.slip * .32;
    cam.yaw = cut ? want : cam.yaw + wrapA(want - cam.yaw) * (1 - Math.exp(-dt * (c.drift ? 6 : 9)));
    cam.swing = orbit ? cam.swing + dt * .35 : mode === 'grid' ? smooth(0, 1, (-countT) / 1.6) * 2.4 : 0;
    const a = cam.yaw + cam.swing, inside = camMode === 2 && !orbit;
    const dist = [5.7, 4.5, 0][orbit ? 0 : camMode] + (inside ? 0 : clamp(k, 0, 1) * .9 + (c.boost ? 1.0 : 0));
    cam.dist = cut ? dist : lerp(cam.dist, dist, 1 - Math.exp(-dt * 4));
    const fov = (inside ? 72 : 64) + 17 * smooth(.25, 1.05, k) + (c.boost ? 11 : 0) + (c.kick > .05 ? 4 : 0);
    cam.fov = cut ? fov : lerp(cam.fov, fov, 1 - Math.exp(-dt * 5)); camera.fov = cam.fov;
    cam.y = cut || Math.abs(cam.y - p.y) > 6 ? p.y : lerp(cam.y, p.y, 1 - Math.exp(-dt * 13));
    const hgt = [1.95, 1.45, 1.02][orbit ? 0 : camMode] - (inside ? 0 : clamp(k, 0, 1) * .22);
    if (inside) camera.position.set(p.x + Math.cos(vw.th) * .75, p.y + hgt, p.z + Math.sin(vw.th) * .75); else {
      camera.position.set(p.x - Math.cos(a) * cam.dist, cam.y + hgt, p.z - Math.sin(a) * cam.dist);
      const q = track.locate(camera.position.x, camera.position.z, c.s - cam.dist * Math.cos(cam.swing)); camera.position.y = Math.max(camera.position.y, track.height(q.s, clamp(q.d, -HALF_WIDTH, HALF_WIDTH)) + .85);
      if (Math.abs(q.d) > 7.5 && !orbit) { track.frame(q.s, tmp); const o = Math.sign(q.d) * (Math.abs(q.d) - 7.5); camera.position.x -= tmp.nx * o; camera.position.z -= tmp.nz * o; }
    }
    shake = Math.max(0, shake - dt * 2.4); const sh = (shake * shake * .16 + clamp(k - .55, 0, 1) ** 2 * .030 + (c.boost ? .016 : 0)) * calm, w = time;
    camera.position.x += Math.sin(w * 71) * sh; camera.position.y += Math.sin(w * 93 + 1) * sh * .8; camera.position.z += Math.cos(w * 83) * sh;
    const ahead = inside ? 14 : orbit ? 0 : 5.5; const lk = inside ? vw.th : cam.yaw; track.frame(c.s + 10, tmp);
    const rise = clamp(track.slope(c.s + 9), -.12, .2) * ahead * (c.air ? .3 : 1);
    cam.look.set(p.x + Math.cos(lk) * ahead, (inside ? p.y + .95 : cam.y + 1.02) + rise, p.z + Math.sin(lk) * ahead);
    cam.roll = lerp(cam.roll, clamp(-c.yaw * k * .055 - (inside ? 0 : track.at(track.bank, c.s) * .35), -.10, .10) * calm, 1 - Math.exp(-dt * 5));
    camera.up.set(0, 1, 0); camera.lookAt(cam.look); camera.rotateZ(cam.roll);
    const b = (smooth(.45, 1.1, k) * .075 + (c.boost ? .075 : 0)) * calm; blur = lerp(blur, orbit ? 0 : b, 1 - Math.exp(-dt * 6));
    return me;
  };

  // ---------------------------------------------------------------- frame
  // Lower the resolution, then the detail, while that buys speed. If neither does (a display or
  // browser that caps the rate), put the quality back and leave it alone.
  let cut = null, capped = false, raises = 0;
  const setRatio = (r) => { ratio = Math.min(top, Math.max(.6, r)); slow = 0; resize(); };
  const tune = (ms) => {
    if (ms > 19.5) {
      if (capped) { if (cut && ms < cut.ms * 1.3) return; capped = false; cut = null; }
      slow = Math.max(0, slow) + 1; if (slow < 2) return; slow = 0; cut ||= { ms, ratio, n: 0 };
      const helped = ms < cut.ms * .92;
      if (cut.n >= 2 && !helped && world.lite) { capped = true; world.lite = false; setRatio(cut.ratio); } else if ((cut.n >= 2 && !helped) || ratio <= .6) world.lite = true; else { cut.n++; setRatio(ratio * .86); }
    } else {
      slow -= ms < 13.5 ? 1 : ms < 17.4 ? .34 : 0;
      if (slow <= -4 && raises < 6 && (ratio < top || world.lite)) { raises++; cut = null; capped = false; if (ratio < top) setRatio(ratio * 1.1); else { world.lite = false; slow = 0; } }
    }
  };
  let last = performance.now(), slow = 0, seen = 0, sum = 0; const col = new THREE.Color();
  const frame = (now, force) => {
    if (!force) requestAnimationFrame(frame);
    const raw = Math.min(.1, (now - last) / 1000); last = now; if (document.hidden && !force) return;
    let dt = raw;
    if (mode !== 'pause') { acc += dt; let n = 0; while (acc >= DT && n < 14) { simulate(); acc -= DT; n++; } if (n === 14) acc = 0; } else dt = 0;
    if (mode === 'done') { doneT += dt; if (doneT > 3.4) showResult(); }
    draw(dt);
    if (raw < .09 && !document.hidden) { sum += raw; if (++seen === 50) { tune((sum / 50) * 1000); seen = sum = 0; } }
  };
  const draw = (dt) => {
    const a = acc / DT; carView.update(cars, prev, a, dt, time); const focus = camera_(dt), v = carView.views[0];
    if (dt > 0) cars.forEach((c, i) => { const t = zoneMix(track, c.s, 'pool'); fx.car(i, c, carView.views[i], clamp((t[0] + t[1] + t[2]) * .17, .16, .62), dt); });
    camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    carView.clearView(camera, mode === 'title' || camMode === 2 ? 0 : Math.max(0, cam.dist - 2.7));
    props?.draw(); world.update(time, camera.position);
    const cv = mode === 'title' ? cars[shot.who] : focus; fx.update(dt, camera, cv, mode === 'title' ? .5 : smooth(.35, 1.15, Math.abs(cv.v) / VMAX) * calm); col.setRGB(...zoneMix(track, cv.s, 'pool').slice(0, 3)); fx.dust.material.uniforms.tint.value.copy(col).multiplyScalar(.6);
    const f = mode === 'title' ? carView.views[shot.who] : v; sun.target.position.copy(f.pos); sun.position.copy(f.pos).add(v3.set(7, 26, 5)); 
    beam.position.set(v.pos.x + Math.cos(v.th) * 1.9, v.pos.y + .75, v.pos.z + Math.sin(v.th) * 1.9); beam.target.position.set(v.pos.x + Math.cos(v.th) * 24, v.pos.y - .6, v.pos.z + Math.sin(v.th) * 24);
    // keep the player's car sharp inside the speed blur
    if (mode !== 'title') { v3.copy(v.pos); v3.y += .62; v3.project(camera); const s = 1 / Math.max(2, camera.position.distanceTo(v.pos)) / Math.tan(camera.fov * Math.PI / 360); carBox.set(v3.x * .5 + .5, v3.y * .5 + .5, s * 1.55 / camera.aspect, s * 1.0); if (camMode === 2) carBox.set(.5, -.2, .5, .2); } else carBox.set(.5, .5, .25, .25);
    flash = Math.max(0, flash - dt * 2.2);
    U.amount.value = blur; U.car.value.copy(carBox); U.center.value.set(.5 + clamp(-me.yaw * .05, -.08, .08) * (mode === 'title' ? 0 : 1), .55); U.time.value = time % 10; U.split.value = (blur * .10 + shake * .010) * calm; U.flash.value.set(.35, .6, 1, flash * .5); U.dim.value = lerp(U.dim.value, mode === 'pause' ? 1 : 0, .2);
    renderer.info.reset(); composer.render(Math.max(dt, .001));
    if (mode !== 'title' && mode !== 'result') hud.update(me, cars, order, { laps: LAPS, time: raceT, best: bestLap == null ? store.best : store.best == null ? bestLap : Math.min(bestLap, store.best) });
    let near = null; for (const c of cars) if (c !== me) { const d = Math.hypot(c.x - me.x, c.z - me.z); if (!near || d < near.dist) near = { dist: d, v: c.v, close: (c.v - me.v) * Math.sign((c.x - me.x) * -Math.cos(me.psi) + (c.z - me.z) * -Math.sin(me.psi)) }; }
    audio.update(me, near, mode === 'race' || mode === 'done' || mode === 'grid');
  };

  // Hooks for checks from the console.
  window.__race = { tune, world, track, cars, me, renderer, scene, camera, props, get mode() { return mode; }, get order() { return order.map((c) => c.id); }, get time() { return raceT; }, get ratio() { return ratio; }, auto(v) { autopilot = v; }, start: toGrid, title: toTitle, skip(sec) { for (let i = 0; i < sec / DT; i++) simulate(); acc = 0; }, render(dt = 1 / 60) { draw(dt); }, raw() { U.amount.value = 0; composer.render(.016); }, frame(n = 1) { for (let i = 0; i < n; i++) { simulate(); simulate(); draw(1 / 60); } }, view(n) { camMode = n; cam.cut = true; }, press(...k) { keys.clear(); k.forEach((q) => keys.add(q)); }, goto(s, v = 60) { placeCar(me, track, s, track.line(s)); me.v = v; snap(); cam.cut = true; }, shot };
  toTitle(); renderer.compile(scene, camera); draw(.016); window.__booted = true;
  $('loading').style.opacity = 0; setTimeout(() => { $('loading').hidden = true; }, 500); requestAnimationFrame((t) => { last = t; frame(t); });
}
boot().catch((e) => { console.error(e); const b = $('err'); b.hidden = false; b.textContent = `読み込みに失敗しました: ${e.message || e}`; });
