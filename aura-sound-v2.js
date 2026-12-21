"use strict";
/* AURA SOUND ENGINE v1.0-lab — síntesis procedural determinista + prerenderizado OfflineAudioContext.
   Sin dependencias. Tres familias: A Precision, B Cinematic, C Intelligence. 12 cues. */
(function (root) {
  const VERSION = "1.0.0-lab";
  const SR = 48000;
  const CUES = ["select","zoom","out","spot","transform","confirm","remove","thermal","xray","compare","objection","objconfirm"];
  const LABELS = {select:"Selección",zoom:"Zoom de entrada",out:"Zoom de salida",spot:"Spotlight",transform:"Transformación",
    confirm:"Confirmación",remove:"Eliminación",thermal:"Radiografía térmica",xray:"Rayos X",compare:"Comparador",
    objection:"Objeción",objconfirm:"Confirmación de objeción"};
  // Cues que existen hoy en av.js (auraCues). El resto necesita un punto de conexión nuevo.
  const STUDIO_CUES = ["zoom","out","spot","transform","confirm","remove","thermal","compare","objection"];
  const FAMILIES = {A:"Precision",B:"Cinematic",C:"Intelligence"};
  const TARGET_RMS = -25, PEAK_CAP = -3.5; // dBFS: sonoridad común y techo de picos

  function mulberry(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hash = s => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
  const EPS = .0001;

  /* ---------- contexto de render: primitivas ---------- */
  function Kit(ctx, family, seed) {
    const rnd = mulberry(seed);
    const k = {ctx, rnd};
    // ruido blanco determinista (1.6 s, mono)
    const nb = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 1.6), ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rnd() * 2 - 1;
    // cadena máster: pasaaltos, bolsillo de voz (-2.5 dB 2.4k), pasabajos, compresor/limitador suave
    const master = ctx.createGain();
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 42; hp.Q.value = .6;
    const pocket = ctx.createBiquadFilter(); pocket.type = "peaking"; pocket.frequency.value = 2400; pocket.Q.value = .8; pocket.gain.value = -2.5;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = family === "B" ? 11000 : 15000; lp.Q.value = .5;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = .002; comp.release.value = .07;
    master.connect(hp).connect(pocket).connect(lp).connect(comp).connect(ctx.destination);
    k.out = master;
    // reverberación corta procedural (IR decorrelacionada, mono-segura por energía)
    const rt = {A:.14, B:.62, C:.32}[family], len = Math.floor(ctx.sampleRate * rt * 1.4);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); let lpz = 0;
      const damp = family === "C" ? .55 : family === "B" ? .18 : .3;
      for (let i = 0; i < len; i++) { const x = i / len; lpz += ((rnd() * 2 - 1) - lpz) * (damp + (1 - damp) * (1 - x));
        d[i] = lpz * Math.pow(1 - x, 3.2) * Math.exp(-i / (ctx.sampleRate * rt * .38)); } }
    const conv = ctx.createConvolver(); conv.buffer = ir; conv.normalize = true;
    const wet = ctx.createGain(); wet.gain.value = 1; conv.connect(wet).connect(master);
    k.rev = conv;
    const curves = {};
    k.sat = amt => curves[amt] ??= (() => { const c = new Float32Array(1025);
      for (let i = 0; i < 1025; i++) { const x = i / 512 - 1; c[i] = Math.tanh(x * amt) / Math.tanh(amt); } return c; })();
    k.noiseBuf = nb;
    return k;
  }

  const A_ = (g, t, a, peak, d) => { g.gain.setValueAtTime(EPS, t); g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(EPS, t + Math.max(d, a + .004)); };
  function route(k, node, o) {
    let n = node;
    if (o.sat) { const s = k.ctx.createWaveShaper(); s.curve = k.sat(o.sat); n.connect(s); n = s; }
    if (o.pan) { const p = k.ctx.createStereoPanner(); p.pan.value = o.pan; n.connect(p); n = p; }
    n.connect(k.out);
    if (o.rev) { const s = k.ctx.createGain(); s.gain.value = o.rev; n.connect(s).connect(k.rev); }
  }
  // oscilador con barrido exponencial f→f2 y envolvente
  function osc(k, o) {
    const c = k.ctx, t = o.t ?? 0, d = o.d, f2 = o.f2 ?? o.f;
    const s = c.createOscillator(), g = c.createGain();
    s.type = o.type ?? "sine"; s.frequency.setValueAtTime(o.f, t);
    if (f2 !== o.f) s.frequency.exponentialRampToValueAtTime(f2, t + d * (o.sweep ?? .9));
    if (o.det) s.detune.value = o.det;
    A_(g, t, o.a ?? .004, o.g ?? .3, t + d);
    let n = s; if (o.lp) { const f = c.createBiquadFilter(); f.type = "lowpass"; f.frequency.setValueAtTime(o.lp, t);
      if (o.lp2) f.frequency.exponentialRampToValueAtTime(o.lp2, t + d); f.Q.value = o.lq ?? .7; s.connect(f); n = f; }
    n.connect(g); route(k, g, o); s.start(t); s.stop(t + d + .03);
  }
  // ruido filtrado con barrido
  function nz(k, o) {
    const c = k.ctx, t = o.t ?? 0, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = k.noiseBuf; const off = k.rnd() * 1.0;
    f.type = o.type ?? "bandpass"; f.Q.value = o.q ?? 1; f.frequency.setValueAtTime(o.f, t);
    if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, t + o.d * .95);
    A_(g, t, o.a ?? .002, o.g ?? .3, t + o.d);
    s.connect(f).connect(g); route(k, g, o); s.start(t, off, o.d + .05);
  }
  // modos inarmónicos aditivos (campana / metal / cristal): partials [[ratio, gain, decay]]
  function modes(k, o) {
    for (const [r, g, dec] of o.p) osc(k, {t: o.t, f: o.f * r, d: dec * (o.dec ?? 1), g: g * (o.g ?? .2), a: o.a ?? .0015,
      rev: o.rev, pan: o.pan, sat: o.sat});
  }
  // FM de dos operadores: portadora fc, moduladora fc*ratio, índice con caída
  function fm(k, o) {
    const c = k.ctx, t = o.t ?? 0, d = o.d, car = c.createOscillator(), mod = c.createOscillator();
    const mg = c.createGain(), g = c.createGain();
    car.type = "sine"; mod.type = "sine";
    car.frequency.setValueAtTime(o.fc, t); if (o.fc2) car.frequency.exponentialRampToValueAtTime(o.fc2, t + d * .9);
    const fmod = (o.fc2 ? Math.sqrt(o.fc * o.fc2) : o.fc) * o.ratio;
    mod.frequency.setValueAtTime(fmod, t);
    mg.gain.setValueAtTime(fmod * o.idx, t); mg.gain.exponentialRampToValueAtTime(Math.max(fmod * (o.idx2 ?? .05), EPS), t + d * .8);
    mod.connect(mg).connect(car.frequency);
    A_(g, t, o.a ?? .003, o.g ?? .25, t + d);
    car.connect(g); route(k, g, o);
    car.start(t); mod.start(t); car.stop(t + d + .03); mod.stop(t + d + .03);
  }
  // resonador: excitación de ruido breve en bandpass de Q alto
  function res(k, o) {
    nz(k, {t: o.t, f: o.f, d: o.d, q: o.q ?? 28, g: o.g ?? 1.4, a: .0008, rev: o.rev, pan: o.pan, sat: o.sat});
  }
  // nube de granos filtrados con densidad/frecuencia en rampa
  function grains(k, o) {
    for (let i = 0; i < o.n; i++) { const x = i / (o.n - 1), tt = (o.t ?? 0) + o.d * Math.pow(x, o.curve ?? 1);
      const f = o.f * Math.pow(o.f2 / o.f, x), gain = (o.g ?? .15) * (o.fade ? 1 - .6 * x : .6 + .4 * x) * (.7 + .3 * k.rnd());
      nz(k, {t: tt, f: f * (.94 + .12 * k.rnd()), d: o.len ?? .012, q: o.q ?? 6, g: gain * 3, a: .0008, pan: o.pan ? (k.rnd() - .5) * o.pan : 0, rev: o.rev}); }
  }
  const click = (k, t, f = 2600, g = .8, o = {}) => { nz(k, {t, type: "bandpass", f, f2: f * .55, d: .014, q: 1.4, g, a: .0004, ...o}); };

  /* ---------- recetas ---------- */
  const R = {};
  /* A — PRECISION: seco, táctil, mecánico. Reverb casi nula. */
  R.A = {
    select(k) { click(k, 0, 3400, 1.1); res(k, {t: 0, f: 1250, d: .05, q: 22, g: 1.3});
      osc(k, {f: 190, f2: 80, d: .04, g: .55, a: .001}); },
    zoom(k) { nz(k, {f: 500, f2: 2600, d: .3, q: 1.8, g: .5, a: .24}); osc(k, {type: "triangle", f: 210, f2: 430, d: .28, g: .12, a: .2, lp: 900});
      click(k, 0, 2200, .5); click(k, .29, 4200, .9); res(k, {t: .29, f: 1500, d: .06, g: 1}); },
    out(k) { click(k, 0, 3800, .7); nz(k, {t: .01, f: 2800, f2: 450, d: .3, q: 1.8, g: .45, a: .05}); osc(k, {t: .01, type: "triangle", f: 440, f2: 190, d: .28, g: .11, a: .03, lp: 900});
      click(k, .31, 1800, .4); },
    spot(k) { click(k, 0, 2800, .9); res(k, {t: 0, f: 2100, d: .08, g: 1.2}); osc(k, {f: 150, f2: 62, d: .1, g: .7, a: .001});
      nz(k, {t: .02, type: "highpass", f: 6500, d: .12, q: .5, g: .09, a: .04}); },
    transform(k) { for (let i = 0; i < 7; i++) { click(k, i * .034, 1500 + i * 180, .35 + i * .04, {pan: 0}); }
      nz(k, {f: 900, f2: 1900, d: .26, q: 4.5, g: .22, a: .1}); click(k, .27, 3000, 1); osc(k, {t: .27, f: 170, f2: 78, d: .05, g: .6}); },
    confirm(k) { click(k, 0, 4200, .55); modes(k, {t: .004, f: 1760, g: .26, p: [[1, 1, .42], [2.76, .38, .2], [5.4, .16, .1]]}); },
    remove(k) { osc(k, {f: 125, f2: 46, d: .17, g: .95, a: .002, sat: 2.2}); nz(k, {type: "lowpass", f: 520, f2: 140, d: .12, q: .6, g: .6, a: .001});
      click(k, 0, 1500, .5); },
    thermal(k) { nz(k, {f: 300, f2: 5200, d: .85, q: 2.6, g: .42, a: .6}); osc(k, {type: "sawtooth", f: 110, f2: 640, d: .85, g: .09, a: .6, lp: 400, lp2: 4200, lq: 2});
      for (let i = 0; i < 9; i++) click(k, .05 + i * .085, 1800 + i * 260, .16); modes(k, {t: .82, f: 2093, g: .12, p: [[1, 1, .25], [2.7, .3, .12]]}); },
    xray(k) { for (let i = 0; i < 4; i++) click(k, i * .045, 2400 + i * 300, .5);
      nz(k, {t: .1, f: 420, f2: 3900, d: .55, q: 14, g: .7, a: .18}); osc(k, {t: .6, f: 140, f2: 70, d: .1, g: .6}); click(k, .6, 2500, .8); },
    compare(k) { nz(k, {f: 800, f2: 1650, d: .42, q: 5, g: .3, a: .15}); osc(k, {f: 300, f2: 540, d: .4, g: .16, a: .12, lp: 1500});
      click(k, 0, 2200, .5); click(k, .42, 3000, .7); },
    objection(k) { modes(k, {t: 0, f: 880, g: .13, a: .018, p: [[1, 1, .16], [2.76, .25, .09]]}); nz(k, {type: "highpass", f: 5200, d: .08, q: .5, g: .04, a: .03}); },
    objconfirm(k) { click(k, 0, 2600, .6); modes(k, {t: .01, f: 1318, g: .2, p: [[1, 1, .2], [2.76, .3, .1]]}); modes(k, {t: .09, f: 1760, g: .22, p: [[1, 1, .26], [2.76, .3, .12]]}); }
  };
  /* B — CINEMATIC: sub, aire, saturación y espacio. */
  R.B = {
    select(k) { osc(k, {f: 96, f2: 52, d: .11, g: .95, a: .002, sat: 2}); nz(k, {type: "lowpass", f: 1800, f2: 700, d: .05, g: .7, q: .5, a: .001});
      modes(k, {t: .002, f: 690, g: .1, rev: .5, p: [[1, 1, .14], [2.4, .3, .08]]}); },
    zoom(k) { nz(k, {f: 260, f2: 1900, d: .55, q: .9, g: .55, a: .42, rev: .45, pan: -.15}); osc(k, {f: 52, f2: 118, d: .52, g: .5, a: .4, sat: 1.8});
      osc(k, {type: "sawtooth", f: 70, f2: 150, d: .5, g: .12, a: .4, lp: 350, lp2: 900, sat: 1.6, rev: .3});
      osc(k, {t: .53, f: 70, f2: 44, d: .14, g: .9, sat: 2.4, rev: .3}); click(k, .53, 1400, .5, {rev: .3}); },
    out(k) { osc(k, {t: .02, f: 128, f2: 48, d: .5, g: .55, a: .03, sat: 1.8, rev: .3}); nz(k, {f: 1900, f2: 220, d: .5, q: .8, g: .5, a: .06, rev: .6, pan: .15});
      osc(k, {f: 90, f2: 50, d: .08, g: .6}); },
    spot(k) { osc(k, {f: 74, f2: 54, d: .26, g: .9, a: .003, sat: 2, rev: .25});
      modes(k, {t: .01, f: 1175, g: .15, rev: .9, dec: 1.3, p: [[1, 1, .4], [2.01, .4, .3], [3.9, .2, .2]]});
      osc(k, {f: 220, d: .34, g: .07, a: .12, lp: 600, rev: .6}); osc(k, {f: 330, d: .34, g: .05, a: .12, lp: 700, rev: .6}); },
    transform(k) { osc(k, {type: "sawtooth", f: 82, f2: 168, d: .42, g: .16, a: .2, lp: 280, lp2: 1800, lq: 3, sat: 1.7, rev: .25});
      nz(k, {f: 480, f2: 980, d: .38, q: 2.2, g: .38, a: .18, rev: .3}); osc(k, {t: .4, f: 88, f2: 48, d: .12, g: .8, sat: 2});
      click(k, .4, 2000, .6, {rev: .2}); },
    confirm(k) { fm(k, {fc: 880, ratio: 2, idx: 1.7, idx2: .05, d: .8, g: .26, a: .004, rev: .7}); osc(k, {f: 56, f2: 48, d: .22, g: .6, a: .004});
      modes(k, {t: .01, f: 1760, g: .06, rev: .8, p: [[1, 1, .5]]}); },
    remove(k) { nz(k, {f: 520, f2: 180, d: .12, q: .7, g: .45, a: .09}); osc(k, {t: .09, f: 92, f2: 33, d: .34, g: 1.15, a: .003, sat: 2.8, rev: .3});
      nz(k, {t: .09, type: "lowpass", f: 300, f2: 110, d: .2, q: .5, g: .6, a: .001}); },
    thermal(k) { osc(k, {f: 98, f2: 220, d: .86, g: .22, a: .62, sat: 1.4, rev: .12});
      osc(k, {type: "sawtooth", f: 120, f2: 520, d: .86, g: .1, a: .62, lp: 300, lp2: 2800, lq: 2.5, rev: .2});
      nz(k, {f: 400, f2: 5000, d: .88, q: 1.8, g: .4, a: .62, rev: .2, pan: .2}); modes(k, {t: .8, f: 1568, g: .1, rev: .25, p: [[1, 1, .45], [2.4, .3, .25]]}); },
    xray(k) { fm(k, {fc: 200, fc2: 1700, ratio: 1.5, idx: .8, idx2: .1, d: .72, g: .12, a: .3, rev: .4});
      nz(k, {f: 500, f2: 4200, d: .68, q: 9, g: .55, a: .3, rev: .4, pan: -.15}); osc(k, {f: 46, f2: 52, d: .7, g: .22, a: .35});
      osc(k, {t: .66, f: 78, f2: 44, d: .16, g: .85, sat: 2.2, rev: .4}); modes(k, {t: .66, f: 440, g: .12, rev: .8, p: [[1, 1, .4], [2.76, .3, .2]]}); },
    compare(k) { nz(k, {f: 650, f2: 1500, d: .3, q: 1.4, g: .45, a: .2, pan: -.35, rev: .3}); nz(k, {t: .26, f: 1500, f2: 640, d: .3, q: 1.4, g: .4, a: .02, pan: .35, rev: .4});
      osc(k, {f: 130, f2: 218, d: .3, g: .3, a: .15, sat: 1.4}); osc(k, {t: .26, f: 218, f2: 126, d: .3, g: .26, a: .02, sat: 1.4}); },
    objection(k) { osc(k, {f: 330, d: .4, g: .12, a: .12, lp: 650, rev: .6}); osc(k, {f: 495, d: .4, g: .08, a: .12, lp: 800, rev: .6});
      modes(k, {t: .14, f: 990, g: .1, rev: .9, p: [[1, 1, .3], [2.4, .25, .15]]}); },
    objconfirm(k) { osc(k, {f: 84, f2: 56, d: .14, g: .7, sat: 1.8}); modes(k, {t: .01, f: 990, g: .2, rev: .85, p: [[1, 1, .42], [2.01, .35, .3], [3.9, .15, .15]]}); }
  };
  /* C — INTELLIGENCE: FM cristalina, aditiva inarmónica, granos, magnética. */
  R.C = {
    select(k) { fm(k, {fc: 2400, ratio: 3.5, idx: 3.2, idx2: .1, d: .1, g: .3, a: .0015, rev: .15}); nz(k, {type: "highpass", f: 5600, d: .012, q: .5, g: .5, a: .0004});
      osc(k, {f: 300, f2: 150, d: .03, g: .3, a: .001}); },
    zoom(k) { fm(k, {fc: 480, fc2: 2200, ratio: 1.5, idx: 1.4, idx2: .1, d: .36, g: .17, a: .26, rev: .25});
      osc(k, {f: 720, f2: 3300, d: .34, g: .05, a: .25, rev: .3}); grains(k, {t: 0, d: .34, n: 11, f: 1500, f2: 5000, curve: 1.8, g: .12, rev: .2});
      modes(k, {t: .36, f: 3136, g: .1, rev: .4, p: [[1, 1, .18], [2.4, .4, .1]]}); },
    out(k) { fm(k, {fc: 2300, fc2: 520, ratio: 1.5, idx: 1.2, idx2: .1, d: .36, g: .15, a: .04, rev: .35});
      grains(k, {t: 0, d: .3, n: 9, f: 5200, f2: 1300, curve: .6, g: .1, fade: true, rev: .3}); modes(k, {t: .01, f: 1568, g: .08, rev: .4, p: [[1, 1, .15]]}); },
    spot(k) { modes(k, {t: 0, f: 1568, g: .24, rev: .3, p: [[1, 1, .28], [2.4, .5, .16], [5.4, .3, .09]]});
      osc(k, {f: 392, f2: 330, d: .16, g: .22, a: .003, lp: 800}); nz(k, {type: "highpass", f: 7000, d: .01, g: .5, a: .0004}); },
    transform(k) { osc(k, {f: 400, f2: 800, d: .38, g: .13, a: .12, lp: 2200, rev: .2}); osc(k, {f: 403, f2: 806, d: .38, g: .13, a: .12, lp: 2200, rev: .2});
      grains(k, {t: 0, d: .36, n: 14, f: 1400, f2: 3800, g: .1, pan: 1}); modes(k, {t: .37, f: 1760, g: .14, rev: .35, p: [[1, 1, .22], [2.4, .35, .12]]}); },
    confirm(k) { const f = 1319; modes(k, {t: 0, f, g: .2, rev: .55, p: [[1, 1, .6], [1.5, .55, .5], [2, .45, .45], [3, .28, .3], [4.2, .16, .22]]});
      nz(k, {type: "highpass", f: 6500, d: .01, g: .4, a: .0004}); },
    remove(k) { fm(k, {fc: 230, fc2: 84, ratio: 1.41, idx: 2.2, idx2: .1, d: .26, g: .5, a: .002, rev: .15, sat: 1.6});
      nz(k, {type: "lowpass", f: 700, f2: 150, d: .12, q: .5, g: .55, a: .001}); osc(k, {f: 100, f2: 40, d: .2, g: .75, a: .002}); },
    thermal(k) { osc(k, {f: 180, f2: 3000, d: .84, g: .1, a: .6, rev: .3}); fm(k, {fc: 300, fc2: 2400, ratio: 2.01, idx: 1.2, idx2: .2, d: .84, g: .1, a: .6, rev: .3});
      grains(k, {t: 0, d: .8, n: 26, f: 1200, f2: 6200, curve: 2.2, g: .12, pan: 1, rev: .2});
      modes(k, {t: .82, f: 2637, g: .1, rev: .35, p: [[1, 1, .35], [2.4, .4, .2], [5.4, .2, .1]]}); },
    xray(k) { for (let i = 0; i < 13; i++) fm(k, {t: i * .048, fc: 1500 * Math.pow(3, i / 12), ratio: 2.76, idx: 1.4, idx2: .1, d: .06, g: .1 + i * .004, a: .001, rev: .2, pan: i % 2 ? .3 : -.3});
      osc(k, {f: 180, f2: 720, d: .62, g: .12, a: .4, lp: 1500}); modes(k, {t: .62, f: 880, g: .12, rev: .5, p: [[1, 1, .3], [2.76, .35, .15]]}); },
    compare(k) { osc(k, {f: 500, f2: 720, d: .44, g: .2, a: .12, lp: 1900, rev: .2, pan: -.2}); osc(k, {f: 504, f2: 727, d: .44, g: .2, a: .12, lp: 1900, rev: .2, pan: .2});
      nz(k, {f: 1400, f2: 2600, d: .4, q: 3.5, g: .2, a: .15}); grains(k, {t: .02, d: .38, n: 8, f: 3000, f2: 4800, g: .08}); click(k, .44, 4000, .4); },
    objection(k) { fm(k, {fc: 1760, ratio: 2, idx: 1, idx2: .05, d: .32, g: .12, a: .014, rev: .5}); },
    objconfirm(k) { fm(k, {fc: 1320, ratio: 2.76, idx: 1.4, idx2: .05, d: .34, g: .17, a: .002, rev: .45});
      fm(k, {t: .015, fc: 1980, ratio: 2.76, idx: 1.4, idx2: .05, d: .36, g: .14, a: .002, rev: .45}); }
  };

  /* ---------- render, análisis y normalización ---------- */
  const dB = x => 20 * Math.log10(Math.max(x, 1e-9));
  function analyze(buf) {
    const ch = [...Array(buf.numberOfChannels).keys()].map(i => buf.getChannelData(i)), n = buf.length;
    let peak = 0, sum = 0, act = 0, mono = 0, side = 0, end = 0;
    for (let i = 0; i < n; i++) { let m = 0; for (const d of ch) { const a = Math.abs(d[i]); if (a > peak) peak = a; m += d[i]; }
      m /= ch.length; mono += m * m; const e = ch.reduce((s, d) => s + d[i] * d[i], 0) / ch.length; sum += e; if (e > 1e-5) { act++; end = i; } }
    const rms = Math.sqrt(sum / Math.max(act, 1)), monoRms = Math.sqrt(mono / Math.max(act, 1));
    // centroide espectral aproximado por cruces de cero (barato) para diferenciar familias
    let zc = 0; const d0 = ch[0]; for (let i = 1; i <= end; i++) if ((d0[i - 1] < 0) !== (d0[i] < 0)) zc++;
    return {peakDb: dB(peak), rmsDb: dB(rms), monoDeltaDb: dB(monoRms) - dB(rms), durationMs: Math.round(end / buf.sampleRate * 1000),
      zcHz: Math.round(zc / 2 / Math.max(end / buf.sampleRate, .001))};
  }
  async function render(family, cue, sampleRate = SR) {
    const recipe = R[family]?.[cue]; if (!recipe) throw new Error(`Cue inexistente: ${family}/${cue}`);
    const Off = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    const ctx = new Off(2, Math.ceil(sampleRate * 1.5), sampleRate);
    const k = Kit(ctx, family, hash(family + cue));
    recipe(k);
    const raw = await ctx.startRendering();
    // normalizar: techo de pico + sonoridad común + fundido de salida limpio
    let st = analyze(raw), gain = Math.min(Math.pow(10, (TARGET_RMS - st.rmsDb) / 20), Math.pow(10, (PEAK_CAP - st.peakDb) / 20));
    const n = Math.min(raw.length, Math.floor((st.durationMs / 1000 + .02) * sampleRate));
    const out = new (root.AudioBuffer || Object)({numberOfChannels: 2, length: n, sampleRate});
    const fadeIn = Math.floor(sampleRate * .0015), fadeOut = Math.floor(sampleRate * .018);
    for (let c = 0; c < 2; c++) { const s = raw.getChannelData(c), d = out.getChannelData(c);
      for (let i = 0; i < n; i++) { let v = s[i] * gain; if (i < fadeIn) v *= i / fadeIn; if (n - i < fadeOut) { const q = (n - i) / fadeOut; v *= q * q * (3 - 2 * q); } d[i] = v; } }
    return {buffer: out, stats: analyze(out), family, cue};
  }

  /* ---------- reproductor con caché (reutiliza buffers, sin duplicados) ---------- */
  class Player {
    constructor(ctx, dest) {
      this.ctx = ctx; this.dest = dest ?? ctx?.destination;
      this.cache = new Map(); this.active = new Set(); this.generation = 0;
    }
    ensure(family, cue) {
      const key = family + "/" + cue;
      if (!this.cache.has(key)) this.cache.set(key, render(family, cue, SR).catch(error => {
        this.cache.delete(key);
        throw error;
      }));
      return this.cache.get(key);
    }
    warm(map) { return Promise.all(Object.entries(map).map(([cue, fam]) => this.ensure(fam, cue))); }
    async play(family, cue, o = {}) {
      if (o.exclusive !== false) this.stop();
      const generation = this.generation;
      const r = await this.ensure(family, cue), c = this.ctx;
      if (generation !== this.generation || !c || c.state !== "running") return;
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = r.buffer; g.gain.value = o.gain ?? 1; src.connect(g).connect(o.dest ?? this.dest);
      const at = o.when ?? c.currentTime + .005;
      const entry = {src, g, cue, preview:o.preview===true};
      this.active.add(entry);
      src.onended = () => { src.disconnect(); g.disconnect(); this.active.delete(entry); };
      src.start(at);
      return r;
    }
    stop() {
      this.generation++;
      if (!this.ctx) return;
      const t = this.ctx.currentTime;
      for (const {src, g} of this.active) {
        g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(.0001, t, .009);
        try { src.stop(t + .025); } catch {}
      }
      this.active.clear();
    }
  }

  /* Render offline from the lab recipes. A gesture only unlocks the playback context. */
  class AuraSoundV2 extends EventTarget {
    constructor(settings, selection = {}) {
      super(); this.settings = settings; this.selection = selection; this.ticket = 0;
      this.player = new Player(); this.bank = new Map();
    }
    familyOf(name) { return this.selection[name] ?? this.settings.family ?? "A"; }
    prepare() {
      if (!this.preparing) this.preparing = (async () => {
        for (const cue of CUES) for (const family of Object.keys(FAMILIES)) {
          const key = family + "/" + cue;
          if (this.bank.has(key)) continue;
          const r = await this.player.ensure(family, cue);
          this.bank.set(key,r);
          this.dispatchEvent(new CustomEvent("prepared",{detail:r}));
        }
        this.ready = true;
      })().catch(error => { this.preparing = null; throw error; });
      return this.preparing;
    }
    unlock(event) {
      if (!event.isTrusted || !this.settings.enabled) return;
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      try {
        if (!this.context) {
          this.context = new AC({sampleRate: SR, latencyHint: "interactive"});
          this.output = this.context.createGain(); this.output.connect(this.context.destination);
          this.player.ctx = this.context; this.player.dest = this.output;
          this.applyLevels();
        }
        if (this.context.state === "suspended" && !this.waking) this.waking = this.context.resume().catch(() => {}).finally(() => { this.waking = null; });
      } catch {}
    }
    stop() { this.ticket++; this.player.stop(); }
    gain(name, preview = false) {
      return (preview || this.settings.active[name] ? this.settings.effects[name] : 0) / 100;
    }
    isEnabled(name) { return Boolean(this.settings.enabled && this.settings.volume && this.gain(name)); }
    applyLevels() {
      if (!this.context) return;
      if (!this.settings.enabled) this.stop();
      const now = this.context.currentTime;
      this.output.gain.setTargetAtTime(this.settings.enabled ? this.settings.volume / 100 : 0, now, .006);
      for (const entry of this.player.active) entry.g.gain.setTargetAtTime(this.gain(entry.cue, entry.preview),now,.006);
    }
    async play(name, preview = false, family = this.familyOf(name)) {
      const cfg = this.settings;
      if (!this.ready || !this.context || !cfg.enabled || !cfg.volume || !this.gain(name,preview)) return;
      this.stop(); const ticket = this.ticket; await this.waking;
      if (ticket !== this.ticket || this.context.state !== "running" || !cfg.enabled) return;
      const r = await this.player.play(family, name, {gain:this.gain(name,preview),preview,exclusive:false});
      if (!r || ticket !== this.ticket) return;
      this.dispatchEvent(new CustomEvent("played", {detail: {name, family, preview}}));
      return r;
    }
    async sequence(list) {
      if (!this.ready || !this.context || !this.settings.enabled || !this.settings.volume) return;
      this.stop(); const ticket = this.ticket; await this.waking;
      if (ticket !== this.ticket || this.context.state !== "running") return;
      const start = this.context.currentTime + .05;
      await Promise.all(list.map(({family,cue,at,preview}) => this.player.play(family,cue,
        {when:start+at,gain:this.gain(cue,preview),preview,exclusive:false})));
    }
  }

  root.AuraSoundEngine = {VERSION, SR, CUES, LABELS, STUDIO_CUES, FAMILIES, TARGET_RMS, PEAK_CAP, render, analyze, Player, AuraSoundV2};
})(typeof window !== "undefined" ? window : globalThis);
