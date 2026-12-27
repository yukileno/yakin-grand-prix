// All sound is synthesised in the browser: engine, wind, tyres, hits and a drum and bass loop.
export function createAudio() {
  let ctx = null, on = true, music = true, nodes = null, seq = null, level = 0.9;
  const noiseBuf = (sec) => { const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; };
  const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
  const filt = (type, freq, q, to) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(to); return f; };

  function start() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; comp.connect(ctx.destination);
    const master = gain(on ? level : 0, comp), fx = gain(0.9, master), mus = gain(music ? 0.42 : 0, master);
    const noise = noiseBuf(2);
    const loop = (to) => { const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.connect(to); s.start(); return s; };
    // engine: a sub, two detuned saws and an octave, through a drive curve and a low-pass that opens with revs
    const eOut = gain(0, fx), eF = filt('lowpass', 500, 1.2, eOut), drive = ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 3.2)); drive.connect(eF);
    const osc = (type, mul, vol, det) => { const o = ctx.createOscillator(); o.type = type; o.detune.value = det; o.connect(gain(vol, drive)); o.start(); return { o, mul }; };
    const eng = [osc('sawtooth', 1, .30, -8), osc('sawtooth', 1.005, .26, 9), osc('square', .5, .24, 0), osc('sawtooth', 2, .10, 4), osc('triangle', 3.02, .10, 0)];
    const whineG = gain(0, fx), whine = ctx.createOscillator(); whine.type = 'sine'; whine.connect(whineG); whine.start();
    const windG = gain(0, fx), windF = filt('bandpass', 600, .6, windG); loop(windF);
    const sqG = gain(0, fx), sqF = filt('bandpass', 1500, 9, sqG), sq2 = filt('bandpass', 2150, 12, sqG); loop(sqF); loop(sq2);
    const scG = gain(0, fx), scF = filt('highpass', 2400, .8, scG); loop(scF);
    const boG = gain(0, fx), boF = filt('lowpass', 900, 3, boG); loop(boF);
    const rivG = gain(0, fx), rivF = filt('lowpass', 700, 1, rivG), riv = ctx.createOscillator(); riv.type = 'sawtooth'; riv.frequency.value = 120; riv.connect(rivF); riv.start();
    nodes = { master, fx, mus, noise, eOut, eF, eng, whine, whineG, windG, windF, sqG, sqF, sq2, scG, boG, boF, rivG, riv };
    seq = makeSequencer();
  }

  function makeSequencer() {
    // 172 bpm, 2-step drums, reese bass and a cold stab. Boosting opens the filter.
    const bpm = 172, step = 60 / bpm / 4, busF = filt('lowpass', 1400, .8, nodes.mus);
    const roots = [41.2, 41.2, 49.0, 36.7]; let n = 0, next = ctx.currentTime + .1, playing = false, heat = 0;
    const env = (g, t, a, d, v) => { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(v, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
    const kick = (t) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(165, t); o.frequency.exponentialRampToValueAtTime(44, t + .09); env(g, t, .002, .2, .95); o.connect(g).connect(nodes.mus); o.start(t); o.stop(t + .3); };
    const hit = (t, type, freq, d, v, q = .8) => { const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(); s.buffer = nodes.noise; f.type = type; f.frequency.value = freq; f.Q.value = q; env(g, t, .001, d, v); s.connect(f).connect(g).connect(nodes.mus); s.start(t, Math.random()); s.stop(t + d + .05); };
    const tone = (t, f0, d, v, type, dest, det = 0) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f0; o.detune.value = det; env(g, t, .008, d, v); o.connect(g).connect(dest); o.start(t); o.stop(t + d + .1); };
    const tick = () => {
      if (!playing || !music) { next = Math.max(next, ctx.currentTime + .05); return; }
      while (next < ctx.currentTime + .18) {
        const i = n % 16, bar = Math.floor(n / 16), r = roots[Math.floor(bar / 2) % 4], t = next, fill = bar % 8 === 7;
        if (i === 0 || i === 10 || (fill && i === 13)) kick(t);
        if (i === 4 || i === 12) { hit(t, 'bandpass', 1900, .15, .55); hit(t, 'highpass', 5200, .09, .3); tone(t, 190, .09, .3, 'triangle', nodes.mus); }
        if (fill && i > 12) hit(t, 'bandpass', 1700 + i * 120, .07, .3);
        hit(t, 'highpass', 8600, i % 4 === 2 ? .07 : .028, i % 2 ? .07 : .13);
        if ([0, 3, 6, 10, 11, 14].includes(i)) for (const det of [-16, 14]) tone(t, r * (i === 14 ? 1.5 : 1), step * (i === 0 ? 2.6 : 1.7), .22, 'sawtooth', busF, det);
        if (i === 0) tone(t, r, step * 7, .34, 'sine', nodes.mus);
        if (bar % 4 >= 2 && [2, 5, 8, 13].includes(i)) for (const m of [4, 4.757, 5.993]) tone(t, r * m, .11, .05, 'square', busF);
        next += step; n++;
      }
      busF.frequency.setTargetAtTime(700 + heat * 3600, ctx.currentTime, .15);
    };
    const id = setInterval(tick, 40);
    return { play(v) { if (v && !playing) { n = 0; next = ctx.currentTime + .06; } playing = v; }, heat(v) { heat = v; }, id };
  }

  const beep = (f, d, v = .3, type = 'square') => { if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; o.type = type; o.frequency.value = f; g.gain.setValueAtTime(v, t); g.gain.setValueAtTime(v, t + d * .7); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g).connect(nodes.fx); o.start(t); o.stop(t + d + .02); };
  const thump = (v, freq = 120, d = .22, hiss = 900) => {
    if (!ctx) return; const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * .35, t + d); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g).connect(nodes.fx); o.start(t); o.stop(t + d);
    const s = ctx.createBufferSource(), sg = ctx.createGain(), f = ctx.createBiquadFilter(); s.buffer = nodes.noise; f.type = 'bandpass'; f.frequency.value = hiss; f.Q.value = .7; sg.gain.setValueAtTime(v * .9, t); sg.gain.exponentialRampToValueAtTime(.0001, t + d * .8); s.connect(f).connect(sg).connect(nodes.fx); s.start(t, Math.random()); s.stop(t + d);
  };
  let gear = 0;
  return {
    start, beep, thump,
    get on() { return on; }, get music() { return music; },
    setOn(v) { on = v; if (nodes) nodes.master.gain.setTargetAtTime(v ? level : 0, ctx.currentTime, .03); },
    setMusic(v) { music = v; if (nodes) nodes.mus.gain.setTargetAtTime(v ? .42 : 0, ctx.currentTime, .05); },
    playMusic(v) { seq?.play(v); },
    duck(v) { if (nodes) nodes.fx.gain.setTargetAtTime(v ? .0001 : .9, ctx.currentTime, .06); },
    whoosh() { if (!ctx) return; const t = ctx.currentTime, s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(); s.buffer = nodes.noise; f.type = 'bandpass'; f.Q.value = 1.4; f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3200, t + .28); g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(.5, t + .08); g.gain.exponentialRampToValueAtTime(.0001, t + .6); s.connect(f).connect(g).connect(nodes.fx); s.start(t); s.stop(t + .7); },
    /** Every frame. */
    update(c, rival, active) {
      if (!nodes) return;
      const t = ctx.currentTime, v = Math.abs(c.v), set = (p, x, k = .04) => p.setTargetAtTime(x, t, k);
      const tops = [17, 29, 42, 55, 68, 110]; let g = 0; while (v > tops[g]) g++;
      const lo = g ? tops[g - 1] * .72 : 0, rev = Math.min(1, (v - lo) / (tops[g] - lo)); gear = g;
      const f = 46 + rev * 92 + (c.throttling ? 6 : 0) + (c.boost ? 14 : 0) + g * 3;
      for (const e of nodes.eng) set(e.o.frequency, f * e.mul, .03);
      set(nodes.eF.frequency, 380 + rev * 1500 + (c.throttling ? 900 : 0) + (c.boost ? 1300 : 0));
      set(nodes.eOut.gain, active ? (c.throttling ? .27 : .15) : 0, .06);
      set(nodes.whine.frequency, 500 + v * 21); set(nodes.whineG.gain, active ? .012 + v * .00022 : 0);
      set(nodes.windF.frequency, 380 + v * 15); set(nodes.windG.gain, active ? Math.min(.42, (v / 100) ** 2 * .5) : 0);
      const slide = active && c.air === 0 && (c.drift || (c.braking && v > 18)); set(nodes.sqG.gain, slide ? .30 : 0, .05); set(nodes.sqF.frequency, 1250 + v * 5 + Math.abs(c.slip) * 500);
      set(nodes.scG.gain, active && c.scrape > .1 && v > 5 ? .22 : 0, .03);
      set(nodes.boG.gain, active && c.boost ? .42 : 0, .06); set(nodes.boF.frequency, c.boost ? 1700 : 500, .2);
      const near = rival ? Math.max(0, 1 - rival.dist / 26) : 0; set(nodes.rivG.gain, active ? near * near * .13 : 0, .06); if (rival) set(nodes.riv.frequency, 70 + rival.v * 1.25 * (1 + rival.close * .0016), .05);
      seq.heat(Math.min(1, v / 100 * .7 + (c.boost ? .5 : 0)));
    },
    get gear() { return gear + 1; },
  };
}
