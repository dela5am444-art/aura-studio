"use strict";
/* AURA CINEMATIC ENGINE v1 — cámara virtual para AURA STUDIO BETA 0.6.
   Se carga DESPUÉS de framing.js y direction.js. No sustituye archivos: extiende AuraDirection.prototype
   (reframe, applyWheel, releaseZoom, pan, startHand/moveHand, paint) y envuelve frameTarget/framingRect.
   Estado de cámara = (cx, cy, z): punto de la PÁGINA en el centro del lienzo y z = ln(escala).
   Una sola trayectoria (traslación + escala) con perfil mínimo‑jerk / beta; continuidad de posición, velocidad
   y aceleración al reorientar. El scroll del iframe se deriva de la misma trayectoria (enteros) y el resto
   va en la transformación → texto vectorial nítido, sin capas rasterizadas. */
const AURA_CAMERA_LEVELS = {
  context: {label: "Contexto", fill: "fillContext", fillH: .62, max: 2.1},
  focus:   {label: "Enfoque",  fill: "fillFocus",   fillH: .74, max: 4.6},
  detail:  {label: "Detalle",  fill: "fillDetail",  fillH: .84, max: 7}
};
const AURA_CAMERA_PROFILES = {
  cinematic: {label: "Cinematic", duration: 780, accel: 2.7, decel: 3.7, damping: 1.15, follow: 55, wheelMs: 150},
  precision: {label: "Precision", duration: 520, accel: 2.2, decel: 3.1, damping: 1.05, follow: 82, wheelMs: 110},
  fluid:     {label: "Fluid",     duration: 1000, accel: 2.9, decel: 2.9, damping: 1.4, follow: 30, wheelMs: 160}
};
const AURA_CAMERA_DEFAULTS = Object.freeze({
  profile: "cinematic", level: "focus", intensity: 100, maxScale: 6.5,
  fillContext: 55, fillFocus: 84, fillDetail: 92,
  safeSide: 5, safeTop: 8, safeBottom: 14, composition: "center",
  speed: 100, wheel: 100, wheelAnchor: "target", spotlight: 100, returnMode: "origin", containerMax: 45,
  ...(({label, ...p}) => p)(AURA_CAMERA_PROFILES.cinematic)
});
const auraClamp = (v, a, b) => Math.min(b, Math.max(a, v));
const SMALL_W = .62, SMALL_H = .38;   // un objetivo es «chico» si mide menos de 62 % del ancho y 38 % del alto del lienzo

/* ---------- curvas ---------- */
const auraBetaCache = new Map();
function auraBeta(a, b) { // CDF beta(a,b) tabulada: arranque suave (a) y frenado (b) independientes
  const key = a + "|" + b; let t = auraBetaCache.get(key); if (t) return t;
  const N = 1024, f = x => x <= 0 || x >= 1 ? 0 : Math.pow(x, a - 1) * Math.pow(1 - x, b - 1), c = new Float64Array(N + 1);
  let sum = 0; for (let i = 1; i <= N; i++) { sum += (f((i - 1) / N) + f(i / N)) / 2 / N; c[i] = sum; }
  for (let i = 0; i <= N; i++) c[i] /= sum;
  t = {c, B: sum, a, b, N}; auraBetaCache.set(key, t); return t;
}
class AuraSegment { // trayectoria (x,y,z) desde (p0,v0,a0) hasta reposo en p1 durante T ms
  constructor(t0, T, p0, v0, a0, p1, ab, tol) {
    Object.assign(this, {t0, T: Math.max(1, T), p0, v0, a0, p1, goal: p1, tol: tol ?? [1.5, 1.5, .004]});
    const still = v0.every(v => Math.abs(v) < 1e-6) && a0.every(v => Math.abs(v) < 1e-9);
    this.kind = still && ab ? "beta" : "hermite"; this.table = ab ? auraBeta(ab[0], ab[1]) : null;
    if (this.kind === "hermite" && this.overshoot() > 0) { // sin rebote: se busca la duración que menos sobrepasa el destino
      const T0 = this.T; let best = [this.overshoot(), T0];
      for (const f of [1.15, 1.3, 1.5, 1.8, 2.2, .85, .7]) { this.T = T0 * f; const o = this.overshoot(); if (o < best[0]) best = [o, this.T]; if (o === 0) break; }
      this.T = best[1];
    }
  }
  overshoot() { // sobrepaso máximo (en unidades del eje) por encima de la tolerancia; 0 = trayectoria monótona hacia el destino
    const tol = this.tol, t0 = this.t0; let worst = 0;
    for (let k = 0; k < 3; k++) {
      const d = this.p1[k] - this.p0[k]; if (Math.abs(d) < tol[k] * 2 || this.v0[k] * d < 0) continue;
      for (let i = 1; i <= 28; i++) { const e = this.eval(t0 + this.T * i / 28), q = (e.p[k] - this.p0[k]) * Math.sign(d);
        worst = Math.max(worst, (q - Math.abs(d) - tol[k]) / tol[k], -q / tol[k] - 1); }
    }
    return Math.max(0, worst);
  }
  eval(now) {
    const t = auraClamp((now - this.t0) / this.T, 0, 1), T = this.T / 1000, p = [0, 0, 0], v = [0, 0, 0], a = [0, 0, 0];
    if (this.kind === "beta") {
      const {c, B, a: ba, b: bb, N} = this.table, u = t * N, i = Math.min(N - 1, Math.floor(u)), g = c[i] + (c[i + 1] - c[i]) * (u - i);
      const f = x => x <= 0 || x >= 1 ? 0 : Math.pow(x, ba - 1) * Math.pow(1 - x, bb - 1);
      const g1 = f(t) / B, g2 = t <= 0 || t >= 1 ? 0 : g1 * ((ba - 1) / t - (bb - 1) / (1 - t));
      for (let k = 0; k < 3; k++) { const d = this.p1[k] - this.p0[k]; p[k] = this.p0[k] + d * g; v[k] = d * g1 / T; a[k] = d * g2 / (T * T); }
    } else {
      const t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t;
      const H0 = 1 - 10 * t3 + 15 * t4 - 6 * t5, H0d = -30 * t2 + 60 * t3 - 30 * t4, H0dd = -60 * t + 180 * t2 - 120 * t3;
      const H1 = t - 6 * t3 + 8 * t4 - 3 * t5, H1d = 1 - 18 * t2 + 32 * t3 - 15 * t4, H1dd = -36 * t + 96 * t2 - 60 * t3;
      const H2 = .5 * t2 - 1.5 * t3 + 1.5 * t4 - .5 * t5, H2d = t - 4.5 * t2 + 6 * t3 - 2.5 * t4, H2dd = 1 - 9 * t + 18 * t2 - 10 * t3;
      const H3 = 10 * t3 - 15 * t4 + 6 * t5, H3d = 30 * t2 - 60 * t3 + 30 * t4, H3dd = 60 * t - 180 * t2 + 120 * t3;
      for (let k = 0; k < 3; k++) { const p0 = this.p0[k], v0 = this.v0[k] * T, a0 = this.a0[k] * T * T, p1 = this.p1[k];
        p[k] = p0 * H0 + v0 * H1 + a0 * H2 + p1 * H3; v[k] = (p0 * H0d + v0 * H1d + a0 * H2d + p1 * H3d) / T; a[k] = (p0 * H0dd + v0 * H1dd + a0 * H2dd + p1 * H3dd) / (T * T); }
    }
    return {p, v, a, done: t >= 1};
  }
}

/* ---------- cámara ---------- */
class AuraCamera {
  constructor(direction, cfg) {
    this.d = direction;
    this.cfg = {...AURA_CAMERA_DEFAULTS};
    this.applyConfig(cfg);
    this.p = [0, 0, 0]; this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.seg = null; this.mode = "idle"; this.lastNow = 0;
    this.listeners = new Set();
  }
  get W() { return this.d.frame.clientWidth; } get H() { return this.d.frame.clientHeight; }
  get busy() { return this.mode === "flight" || this.moving; }
  page() { const r = this.d.doc.scrollingElement; return {w: Math.max(r.scrollWidth, this.W), h: Math.max(r.scrollHeight, this.H)}; }
  syncRest() {
    const v = this.d.view;
    this.p = [v.scrollX + this.W / 2, v.scrollY + this.H / 2, 0];
    this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.seg = null; this.mode = "idle";
    this.releasing = this.moving = this.manualHold = false;
    this.lastNow = 0;
    this.expS = [v.scrollX, v.scrollY];
    this.renderedCenter = this.p.slice(0, 2);
    this.centerHeld = false;
  }
  applyConfig(patch) {
    const profile = patch.profile;
    if (Object.hasOwn(AURA_CAMERA_PROFILES, profile) && profile !== this.cfg.profile) {
      const {label, ...settings} = AURA_CAMERA_PROFILES[profile];
      Object.assign(this.cfg, settings);
    }
    Object.assign(this.cfg, patch);
  }
  setConfig(patch, reframe = true) {
    this.applyConfig(patch);
    this.save();
    for (const listener of this.listeners) listener(this.cfg);
    if (reframe && this.d.zoomTarget) {
      Object.assign(this.d.zoomTarget, {manualScale: undefined, frozen: false, level: undefined});
      this.d.reframe();
    }
    this.d.queuePaint();
  }
  static clean(config) {
    const result = {};
    for (const [key, , min, max] of AuraCameraControl.fields) {
      if (Number.isFinite(config?.[key])) result[key] = auraClamp(config[key], min, max);
    }
    for (const [key, , options] of AuraCameraControl.selects) {
      if (options.some(([value]) => value === config?.[key])) result[key] = config[key];
    }
    if (Object.hasOwn(AURA_CAMERA_PROFILES, config?.profile)) result.profile = config.profile;
    return result;
  }
  import(json) {
    const source = JSON.parse(json);
    if (!source || typeof source !== "object" || Array.isArray(source)
      || (source.format && (source.format !== "aura-camera-config" || source.version !== 1))) {
      throw new Error("Elegí una configuración de AURA CAMERA CONTROL.");
    }
    const settings = AuraCamera.clean(source.camera ?? source);
    if (!Object.keys(settings).length) throw new Error("No se encontraron ajustes válidos.");
    this.setConfig(settings);
  }
  save() {
    try { localStorage.setItem("aura-studio-camera", JSON.stringify(this.cfg)); } catch {}
  }
  static load(legacy) {
    try {
      const saved = JSON.parse(localStorage.getItem("aura-studio-camera"));
      const settings = AuraCamera.clean(saved);
      if (settings.spotlight === 85) settings.spotlight = 100;
      if (Object.keys(settings).length) return settings;
    } catch {}
    const migrated = {};
    if (legacy.zoom !== directionDefaults.zoom) migrated.maxScale = legacy.zoom;
    if (legacy.wheel !== directionDefaults.wheel) migrated.wheel = legacy.wheel;
    if (legacy.speed !== directionDefaults.speed) migrated.duration = legacy.speed;
    if (legacy.margin !== directionDefaults.margin) migrated.safeSide = legacy.margin;
    return AuraCamera.clean(migrated);
  }

  /* --- geometría --- */
  rectOf(target) { // rectángulo del objetivo en coordenadas de PÁGINA
    const r = target && framingRect(target); if (!r) return null; const v = this.d.view;
    return {l: r.left + v.scrollX, t: r.top + v.scrollY, r: r.right + v.scrollX, b: r.bottom + v.scrollY};
  }
  /* Límite del centro de la cámara en un eje. Con zoom manual / mano (libre) el centro puede llegar al borde de la página,
     de modo que lo que está en la orilla también se puede centrar; en automático se mantiene el recorte a la página. */
  lim(v, view, page) { return this.d.zoomTarget?.manualScale !== undefined ? auraClamp(v, 0, page) : page > view ? auraClamp(v, view / 2, page - view / 2) : page / 2; }
  /* Configuración efectiva: en el encuadre híbrido la zona segura de la ficha (hybridSafe) amplía los márgenes de la cámara. */
  eff() { const c = this.cfg, h = this.hybridSafe; return h ? {...c, safeSide: Math.max(c.safeSide, Math.max(h.l, h.r) * 100), safeTop: Math.max(c.safeTop, h.t * 100), safeBottom: Math.max(c.safeBottom, h.b * 100)} : c; }
  usable() { const c = this.eff(), W = this.W, H = this.H;
    return {UW: W * (1 - 2 * c.safeSide / 100), UH: H * (1 - (c.safeTop + c.safeBottom) / 100)}; }
  anchorY() { const c = this.eff(), t = c.safeTop / 100, bt = c.safeBottom / 100, u = 1 - t - bt;
    return c.composition === "upper" ? t + u / 6 : c.composition === "lower" ? t + u * 5 / 6 : (t + 1 - bt) / 2; }
  /* Objetivo «chico»: ocupa poco del lienzo (un precio, una etiqueta, un icono). Se acerca siempre con nivel Detalle y se centra
     en la mitad vertical exacta; lo que ya es grande (fotos, bloques) conserva el nivel normal y no se fuerza. */
  isSmall(rw, rh) { return rw < SMALL_W * this.W && rh < SMALL_H * this.H; }
  solve(rect, o = {}) {
    const c = this.eff(), W = this.W, H = this.H, {UW, UH} = this.usable();
    const rw = Math.max(1, rect.r - rect.l), rh = Math.max(1, rect.b - rect.t);
    const small = !o.scale && !o.level && !o.manual && this.isSmall(rw, rh);
    const lv = small ? AURA_CAMERA_LEVELS.detail : AURA_CAMERA_LEVELS[o.level ?? c.level] ?? AURA_CAMERA_LEVELS.focus;
    let s;
    if (o.scale) s = o.scale;
    else {
      const raw = Math.min(c[lv.fill] / 100 * UW / rw, lv.fillH * UH / rh), fit = Math.min(UW / rw, UH / rh);
      s = 1 + (raw - 1) * c.intensity / 100; s = Math.max(1, Math.min(s, Math.max(1, fit), lv.max, c.maxScale));
    }
    s = auraClamp(s, 1, c.maxScale);
    const vw = W / s, vh = H / s, ay = small ? .5 : this.anchorY(), cx = (rect.l + rect.r) / 2, cy = (rect.t + rect.b) / 2;
    let x = cx, y = cy + (.5 - ay) * vh;
    if (!o.manual && rh * s > UH * 1.02) y = rect.t + vh * (.5 - c.safeTop / 100);          // objetivo alto: alinear su inicio
    if (!o.manual && rw * s > UW * 1.02) x = rect.l + vw * (.5 - c.safeSide / 100);         // objetivo ancho: alinear su inicio
    const pg = this.page(), ux = x, uy = y;
    x = pg.w > vw ? auraClamp(x, vw / 2, pg.w - vw / 2) : pg.w / 2; y = pg.h > vh ? auraClamp(y, vh / 2, pg.h - vh / 2) : pg.h / 2;
    return {x, y, z: Math.log(s), s, clampX: Math.abs(x - ux) > .5, clampY: Math.abs(y - uy) > .5};
  }
  goalNow() {
    const t = this.d.zoomTarget; if (!t || this.releasing) return null;
    if (t.frozen && t.frozenGoal) return t.frozenGoal;
    const rect = this.rectOf(t); if (!rect) return null; this.lastRect = rect;
    if (t.outgoing && t.lockScale === undefined) t.lockScale = Math.exp(this.p[2]);   // el elemento se retira: mantener la escala, solo seguirlo
    return this.solve(rect, {level: t.level, scale: t.outgoing ? t.lockScale : t.manualScale, manual: t.manualScale !== undefined && !t.outgoing});
  }

  /* --- duración adaptativa: depende de la distancia (en pantallas) y del cambio de escala --- */
  duration(p0, p1, kind = "move") {
    const c = this.cfg, W = this.W, H = this.H, sb = Math.exp((p0[2] + p1[2]) / 2);
    const D = Math.hypot((p1[0] - p0[0]) / (W / sb), (p1[1] - p0[1]) / (H / sb)), dz = Math.abs(p1[2] - p0[2]);
    const factor = .36 + .30 * Math.min(D, 3) + .42 * Math.min(dz, 2);
    const sp = c.speed / 100, ms = kind === "wheel" ? c.wheelMs : c.duration * factor;
    return auraClamp(ms / sp, (kind === "wheel" ? 90 : 240) / sp, 1900 / sp);
  }
  now() { return performance.now(); }
  sample(now) { if (this.seg) { const e = this.seg.eval(now); return {p: e.p, v: e.v, a: e.a}; } return {p: this.p, v: this.v, a: this.a}; }

  flyTo(goal, o = {}) {
    const now = this.lastNow && this.busy ? this.lastNow : this.now(), cur = this.sample(now), p1 = [goal.x, goal.y, goal.z]; // mismo reloj que el último cuadro mostrado: sin tirón al reorientar
    this.p = [...cur.p]; this.v = [...cur.v]; this.a = [...cur.a];
    if (this.centerHeld) {
      [this.p[0], this.p[1]] = this.renderedCenter;
      for (let axis = 0; axis < 2; axis++) {
        if (Math.abs(this.p[axis] - cur.p[axis]) > .01) {
          this.v[axis] = this.a[axis] = 0;
        }
      }
    }
    if (!this.d.duration || o.instant) { this.p = p1; this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.seg = null; this.mode = this.releasing ? "idle" : "hold"; this.moving = false; this.apply(); this.afterMove(); return; }
    const T = o.ms ?? this.duration(this.p, p1, o.kind);
    const k = Math.exp(p1[2]);
    this.seg = new AuraSegment(now, T, this.p, this.v, this.a, p1, [this.cfg.accel, this.cfg.decel], [Math.max(2, .015 * this.W / k), Math.max(2, .015 * this.H / k), .008]);
    this.seg.goal = p1; this.mode = "flight"; this.moving = true; this.d.animation?.cancel?.(); this.d.animation = null; this.d.queuePaint();
  }
  /* seguimiento: tras llegar, la cámara sigue al objetivo con un resorte críticamente amortiguado */
  springTo(g, dt) {
    const c = this.cfg, w = 18 - 15 * c.follow / 100, z = Math.max(1, c.damping), P = [g.x, g.y, g.z];
    // Mantener estable el mismo resorte cuando Thermal u otra capa demora un cuadro.
    const steps = Math.max(1, Math.ceil(dt * 60)), step = dt / steps;
    for (let i = 0; i < steps; i++) {
      for (let k = 0; k < 3; k++) {
        this.a[k] = w * w * (P[k] - this.p[k]) - 2 * z * w * this.v[k];
        this.v[k] += this.a[k] * step;
        this.p[k] += this.v[k] * step;
      }
    }
    this.moving = false;
    for (let k = 0; k < 3; k++) {
      const eps = k === 2 ? 4e-4 : .12;
      if (Math.abs(P[k] - this.p[k]) < eps && Math.abs(this.v[k]) < (k === 2 ? 2e-3 : .6)) {
        this.p[k] = P[k]; this.v[k] = 0; this.a[k] = 0;
      } else this.moving = true;
    }
  }
  drift(g) { const W = this.W, H = this.H, s = Math.exp(this.p[2]); return Math.max(Math.abs(g.x - this.p[0]) / (W / s), Math.abs(g.y - this.p[1]) / (H / s), Math.abs(g.z - this.p[2]) * 1.5); }

  tick(now) {
    const d = this.d; if (!d.view || !this.W || !this.H) return false;
    if (this.mode === "idle" && !this.seg) this.syncRest();
    now = Math.max(now, this.lastNow); const dt = this.lastNow ? Math.min(.05, (now - this.lastNow) / 1000) : .016; this.lastNow = now;
    const v = d.view;
    if (this.expS && (Math.abs(v.scrollX - this.expS[0]) > .6 || Math.abs(v.scrollY - this.expS[1]) > .6)) { // scroll externo (Shift+rueda, usuario)
      const dx = v.scrollX - this.expS[0], dy = v.scrollY - this.expS[1]; this.p[0] += dx; this.p[1] += dy;
      if (d.zoomTarget && now - (this.userScrollAt ?? -Infinity) < 400) {
        const goal = this.seg?.p1 ?? this.p;
        d.zoomTarget.frozen = true;
        d.zoomTarget.frozenGoal = {
          x: goal[0] + (this.seg ? dx : 0), y: goal[1] + (this.seg ? dy : 0), z: goal[2]
        };
      }
      if (this.seg) { this.seg.p0 = [this.seg.p0[0] + dx, this.seg.p0[1] + dy, this.seg.p0[2]]; this.seg.p1 = [this.seg.p1[0] + dx, this.seg.p1[1] + dy, this.seg.p1[2]]; }
    }
    if (this.mode === "flight" && this.seg) {
      if (!d.duration) {
        const [x, y, z] = this.seg.p1;
        this.flyTo(this.goalNow() ?? {x, y, z}, {instant: true});
        return false;
      }
      const goal = d.zoomTarget ? this.goalNow() : null;
      if (goal && now - this.seg.t0 > 90) { const k = Math.exp(goal.z), q = this.seg.p1;
        if (Math.max(Math.abs(goal.x - q[0]) / (this.W / k), Math.abs(goal.y - q[1]) / (this.H / k), Math.abs(goal.z - q[2]) * 1.5) > .05) {
          this.flyTo(goal);
          if (!this.seg) return false;
        } }
      const e = this.seg.eval(now); this.p = e.p; this.v = e.v; this.a = e.a;
      if (e.done) { this.seg = null; this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.moving = false; this.mode = this.releasing ? "idle" : "hold"; this.afterMove(); }
    } else if (this.mode === "hold" && d.zoomTarget && !this.manualHold) {
      const goal = this.goalNow();
      if (goal && (this.drift(goal) > 0 || this.moving)) {
        if (!d.duration || (this.drift(goal) > .5 && !d.zoomTarget.outgoing)) this.flyTo(goal);
        else this.springTo(goal, dt);
      }
    } else if (this.mode === "hold") this.moving = false;
    this.p[2] = auraClamp(this.p[2], 0, Math.log(this.cfg.maxScale));
    this.apply(); this.spotRamp();
    if (!this.busy) this.lastNow = 0;
    return this.busy;
  }
  afterMove() {
    const d = this.d;
    if (this.releasing && this.mode === "idle") {
      this.releasing = false; this.p[2] = 0; this.apply();
      if (d.spotPendingClear) { d.spotPendingClear = false; if (d.spotTarget?.combined) d.setSpot(null); }
      d.observeTargets(); this.zFocus = 0;
    }
  }
  apply() {
    const d = this.d, W = this.W, H = this.H;
    if (!W || !H) return;
    const s = Math.exp(this.p[2]), pg = this.page(), vw = W / s, vh = H / s;
    let cx = this.p[0], cy = this.p[1];
    this.centerHeld = false;
    const target = d.zoomTarget;
    if (this.mode === "flight" && target && target === this.visibleDuringFlight && !target.frozen
        && target.manualScale === undefined && !target.outgoing) {
      // Mantener en cuadro el objetivo del clic mientras el zoom reduce el campo visible.
      const r = this.lastRect;
      if (r.r - r.l <= vw) cx = auraClamp(cx, r.r - vw / 2, r.l + vw / 2);
      if (r.b - r.t <= vh) cy = auraClamp(cy, r.b - vh / 2, r.t + vh / 2);
      this.centerHeld = cx !== this.p[0] || cy !== this.p[1];
    }
    cx = this.lim(cx, vw, pg.w); cy = this.lim(cy, vh, pg.h);
    const sx = auraClamp(Math.round(cx - W / 2), 0, Math.max(0, pg.w - W)), sy = auraClamp(Math.round(cy - H / 2), 0, Math.max(0, pg.h - H));
    if (Math.abs(this.p[2]) < 1e-5) { cx = sx + W / 2; cy = sy + H / 2; }
    this.renderedCenter = [cx, cy];
    if (d.view.scrollX !== sx || d.view.scrollY !== sy) d.view.scrollTo({left: sx, top: sy, behavior: "instant"});
    this.expS = [d.view.scrollX, d.view.scrollY];
    let tx = .5 - s * (cx - this.expS[0]) / W, ty = .5 - s * (cy - this.expS[1]) / H;
    let str;
    if (Math.abs(this.p[2]) < 1e-5 && Math.abs(tx) < 1e-4 && Math.abs(ty) < 1e-4) { tx = ty = 0; str = "translate(0%, 0%) scale(1)"; }
    else str = `translate(${tx * 100}%, ${ty * 100}%) scale(${s})`;
    if (d.camera.style.transform !== str) d.camera.style.transform = str;
    d.cameraX = tx; d.cameraY = ty;
  }
  spotRamp() {
    const d = this.d; if (!d.spotTarget) { this.lastRamp = null; return; }
    const ref = d.spotTarget.combined && this.zFocus > .02 ? this.zFocus : null;
    // «Inicio del aislamiento»: el oscurecimiento arranca cuando el acercamiento recorrió ese porcentaje (0 % = a la vez).
    const lead = auraClamp((d.settings.spotLead ?? 0) / 100, 0, .8);
    const ramp = ref ? auraClamp((this.p[2] / ref - lead) / (1 - lead), 0, 1) : 1;
    const k = this.cfg.spotlight / 100, key = [d.settings.shade, d.settings.blur, (ramp * k).toFixed(3)].join("|"); if (key === this.lastRamp) return; this.lastRamp = key;
    d.spot.style.setProperty("--spot-shade", `${Math.min(100, d.settings.shade * k * ramp)}%`); d.spot.style.setProperty("--spot-blur", `${d.settings.blur * k * ramp}px`);
  }
  /* --- operaciones de alto nivel --- */
  focus(reset = true) { // llamado por reframe(): fija el objetivo actual (clic, nivel, D/A)
    if (this.mode === "idle") this.syncRest();
    this.releasing = false;
    const g = this.goalNow();
    if (!g) return;
    this.manualHold = false; if (reset) this.zFocus = g.z;
    const d = this.d, scale = Math.exp(this.p[2]), r = this.lastRect;
    const [x, y] = this.renderedCenter ?? this.p;
    const halfWidth = this.W / scale / 2, halfHeight = this.H / scale / 2;
    this.visibleDuringFlight = r && r.l >= x - halfWidth - 1 && r.r <= x + halfWidth + 1
      && r.t >= y - halfHeight - 1 && r.b <= y + halfHeight + 1 ? d.zoomTarget : null;
    if (d.spotPendingClear) d.setSpot(null);
    clearTimeout(this.restoreTimer); this.flyTo(g);
  }
  track(g) { // reorientación suave por D/A: si la distancia es pequeña, solo seguimiento
    this.releasing = false; this.manualHold = false; this.zFocus = Math.max(this.zFocus || 0, g.z);
    if (!this.d.duration || this.drift(g) > .5) this.flyTo(g); else if (this.mode !== "flight") { this.mode = "hold"; this.moving = true; }
  }
  release(o = {}) {
    const d = this.d, t = o.target, W = this.W, H = this.H, v = d.view; let x = v.scrollX + W / 2, y = v.scrollY + H / 2;
    if (o.mode === "origin" && t?.origin) { x = t.origin.x + W / 2; y = t.origin.y + H / 2; }
    else if (o.mode === "target" && (this.lastRect || t)) { const r = this.lastRect; if (r) { const pg = this.page(); x = auraClamp((r.l + r.r) / 2, W / 2, pg.w - W / 2); y = auraClamp((r.t + r.b) / 2, H / 2, pg.h - H / 2); } }
    this.releasing = true; this.manualHold = false;
    if (!o.animate || !d.duration || (Math.abs(this.p[2]) < 1e-4 && Math.abs(x - this.p[0]) < 1 && Math.abs(y - this.p[1]) < 1)) { this.flyTo({x, y, z: 0}, {instant: true}); return; }
    this.flyTo({x, y, z: 0});
  }
  wheel(delta, pointer) {
    const d = this.d, t = d.zoomTarget; if (!t) return; const c = this.cfg, z0 = t.manualScale ? Math.log(t.manualScale) : (this.seg ? this.seg.p1[2] : this.p[2]);
    const z = auraClamp(z0 - auraClamp(delta, -180, 180) * c.wheel / 72000, 0, Math.log(c.maxScale)), cur = this.seg ? this.seg.p1 : this.p;
    t.manualScale = Math.exp(z); this.manualHold = false;
    if (c.wheelAnchor === "cursor" && pointer) {
      const k = Math.exp(z0 - z); t.frozen = true;
      let x = pointer.x - (pointer.x - cur[0]) * k, y = pointer.y - (pointer.y - cur[1]) * k; const pg = this.page(), vw = this.W / Math.exp(z), vh = this.H / Math.exp(z);
      x = this.lim(x, vw, pg.w); y = this.lim(y, vh, pg.h);
      t.frozenGoal = {x, y, z, s: Math.exp(z)};
    } else t.frozen = false;
    const g = this.goalNow(); if (g) this.flyTo(g, {ms: this.duration(this.p, [g.x, g.y, g.z], "wheel"), kind: "wheel"});
  }
  /* Zoom manual anclado al cursor: el punto de la ficha bajo el puntero permanece fijo. Escala multiplicativa (logarítmica);
     el anclaje se calcula sobre el estado YA renderizado, de modo que una ráfaga de eventos no acumula errores. */
  zoomAt(delta, pointer) {
    const d = this.d, t = d.zoomTarget; if (!t || !pointer) return;
    const c = this.cfg, now = this.sample(this.lastNow || this.now()).p, zt = t.manualScale ? Math.log(t.manualScale) : (this.seg ? this.seg.p1[2] : this.p[2]);
    const z = auraClamp(zt - auraClamp(delta, -180, 180) * c.wheel / 72000, 0, Math.log(c.maxScale)), k = Math.exp(now[2] - z);
    t.manualScale = Math.exp(z); t.frozen = true; this.manualHold = false;
    const pg = this.page(), vw = this.W / Math.exp(z), vh = this.H / Math.exp(z);
    let x = pointer.x - (pointer.x - now[0]) * k, y = pointer.y - (pointer.y - now[1]) * k;
    x = this.lim(x, vw, pg.w); y = this.lim(y, vh, pg.h);
    t.frozenGoal = {x, y, z, s: Math.exp(z)};
    this.flyTo(t.frozenGoal, {ms: this.duration(this.p, [x, y, z], "wheel"), kind: "wheel"});
  }
  nudge(dx, dy) { // paneo por teclado: desplazamiento en fracciones de pantalla
    const t = this.d.zoomTarget; if (!t) return; const s = Math.exp(this.seg ? this.seg.p1[2] : this.p[2]), cur = this.seg ? this.seg.p1 : this.p;
    t.frozen = true; const pg = this.page(), vw = this.W / s, vh = this.H / s;
    const x = this.lim(cur[0] + dx * vw, vw, pg.w), y = this.lim(cur[1] + dy * vh, vh, pg.h);
    t.frozenGoal = {x, y, z: cur[2], s}; this.flyTo(t.frozenGoal, {ms: 140});
  }
  setImmediate(x, y) { const s = Math.exp(this.p[2]), pg = this.page(), vw = this.W / s, vh = this.H / s;
    this.seg = null; this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.mode = "hold"; this.manualHold = true;
    this.p[0] = this.lim(x, vw, pg.w); this.p[1] = this.lim(y, vh, pg.h); this.apply(); }
  stop() {
    const current = this.sample(this.lastNow || this.now());
    this.p = this.centerHeld ? [...this.renderedCenter, current.p[2]] : [...current.p];
    this.v = [0, 0, 0]; this.a = [0, 0, 0]; this.seg = null;
    this.mode = "hold"; this.moving = false;
  }
}

/* ---------- integración con AuraDirection (sin editar direction.js) ---------- */
const AuraCameraPlugin = {
  cameraFor(direction) {
    return direction.cam ??= new AuraCamera(direction, AuraCamera.load(direction.settings));
  },
  rangeFor(target) {
    const node = target.node, word = target.word;
    if (!node.isConnected) return null;
    if (word.node === node && (word.range?.toString() === word.text
        || (!word.range && word.content === node.textContent))) return word.range;
    word.node = node;
    word.content = node.textContent;
    // D/A reemplaza el árbol: volver a localizar la misma palabra dentro del nodo emparejado.
    const doc = node.ownerDocument;
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let closest = null, distance = Infinity, offset = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      for (let at = text.data.indexOf(word.text); at !== -1; at = text.data.indexOf(word.text, at + word.text.length)) {
        const d = Math.abs(offset + at - word.offset);
        if (d < distance) { closest = {text, at}; distance = d; }
      }
      offset += text.length;
    }
    if (!closest) return word.range = null;
    const range = doc.createRange();
    range.setStart(closest.text, closest.at);
    range.setEnd(closest.text, closest.at + word.text.length);
    word.range = range;
    return range;
  },
  install() {
    if (this.installed) return;
    this.installed = true;
    const P = AuraDirection.prototype;
    const orig = {attach: P.attach, paint: P.paint, setSpot: P.setSpot, afterRender: P.afterRender, wheel: P.wheelCamera};
    const cameras = new WeakMap();
    const baseRect = framingRect;
    framingRect = function (target) {
      const r = target.word && AuraCameraPlugin.rangeFor(target)?.getBoundingClientRect();
      return r?.width && r.height ? r : baseRect(target);
    };
    const baseTarget = frameTarget;
    frameTarget = function (event) {
      const target = baseTarget(event);
      const hit = event.target?.closest?.("svg") ?? event.target;
      const doc = hit?.ownerDocument, cam = cameras.get(doc);
      if (!target || event.altKey || !cam || hit === target.node || !target.node.contains(hit)) return target;
      const viewport = cam.W * cam.H;
      const area = node => { const r = node.getBoundingClientRect(); return r.width * r.height / viewport; };
      if (!viewport || area(target.node) < cam.cfg.containerMax / 100) return target;
      const leaf = hit.closest("p,li,h1,h2,h3,h4,h5,h6,span,a,button,img,label,dt,dd,strong,b,small,td,th,summary,svg");
      if (!leaf || leaf === target.node || !target.node.contains(leaf) || area(leaf) > .14) return target;
      return framingDescriptor(leaf);
    };
    P.attach = function (doc) {
      orig.attach.call(this, doc);
      const cam = AuraCameraPlugin.cameraFor(this);
      cameras.set(doc, cam);
      cam.syncRest();
      doc.addEventListener("dblclick", event => this.zoomWord(event), true);
    };
    P.paint = function (now) {
      this.applyWheel();
      const busy = this.cam?.tick(now);
      orig.paint.call(this, now);
      if (busy) this.queuePaint();
    };
    P.afterRender = function (matched, ghosts) {
      const cam = this.cam;
      if (this.zoomTarget) cam.expS = [this.view.scrollX, this.view.scrollY];
      else if (!cam.releasing) cam.syncRest();
      orig.afterRender.call(this, matched, ghosts);
    };
    /* ¿El objetivo es chico respecto del lienzo? (lo decide la misma regla que el nivel Detalle automático de la cámara) */
    P.spotWantsZoom = function (target) {
      const cam = this.cam, r = target && framingRect(target);
      if (this.settings.spotAutoZoom === false) return false;
      return Boolean(cam?.W && cam?.H && r && cam.isSmall(Math.max(1, r.right - r.left), Math.max(1, r.bottom - r.top)));
    };
    P.reframe = function (previous) {
      const cam = this.cam;
      if (!cam.W || !cam.H) return;
      const goal = previous && cam.goalNow();
      if (goal) cam.track(goal);
      else cam.focus();
    };
    /* Rueda sola: desplazamiento vertical, siempre (con o sin selección). Ctrl/⌘ + rueda: único zoom manual, anclado al cursor. */
    P.wheelCamera = function (event) {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.frame.clientHeight : 1;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();                                   // el zoom nativo de Chrome no actúa dentro del lienzo
        if (!this.zoomTarget && !this.beginManualZoom()) return;
        this.wheelDelta = (this.wheelDelta || 0) + (event.deltaY || event.deltaX) * unit;
        this.cam.pointer = {x: event.clientX + this.view.scrollX, y: event.clientY + this.view.scrollY};
        this.queuePaint();
        return;
      }
      if (!this.zoomTarget) return;                               // sin cámara ampliada: desplazamiento nativo del documento
      event.preventDefault();
      this.returnScroll = null;
      this.cam.userScrollAt = performance.now();
      this.view.scrollBy({top: (event.deltaY || event.deltaX) * unit, behavior: "instant"});
    };
    P.beginManualZoom = function () {
      const cam = this.cam, body = this.doc?.body;
      if (!cam || !body || !cam.W) return false;
      cam.syncRest();
      this.zoomTarget = {...framingDescriptor(body), manual: true, origin: {x: this.view.scrollX, y: this.view.scrollY}, anchor: directionAnchor(body),
        fractionX: .5, fractionY: .5, manualScale: Math.exp(cam.p[2]), frozen: true, frozenGoal: {x: cam.p[0], y: cam.p[1], z: cam.p[2]}};
      this.observeTargets();
      return true;
    };
    P.applyWheel = function () {
      const delta = this.wheelDelta;
      this.wheelDelta = 0;
      if (delta && this.zoomTarget) this.cam.zoomAt(delta, this.cam.pointer);
    };
    P.pan = function (key) {
      if (!this.zoomTarget) return false;
      const movement = {ArrowLeft: [-.08, 0], ArrowRight: [.08, 0], ArrowUp: [0, -.08], ArrowDown: [0, .08]}[key];
      if (!movement) return false;
      this.cam.nudge(...movement);
      return true;
    };
    P.startHand = function (event) {
      if (!this.hand || !this.zoomTarget || event.button !== 0) return;
      event.preventDefault();
      const cam = this.cam;
      cam.stop();
      const r = this.canvas.getBoundingClientRect();
      this.zoomTarget.frozen = true;
      this.zoomTarget.manualScale = Math.exp(cam.p[2]);
      this.zoomTarget.frozenGoal = {x: cam.p[0], y: cam.p[1], z: cam.p[2]};
      this.drag = {x: event.screenX, y: event.screenY, p: [...cam.p], k: r.width / cam.W};
      this.doc.documentElement.setAttribute("data-aura-drag", "");
      try { event.target.setPointerCapture?.(event.pointerId); } catch {}
    };
    P.moveHand = function (event) {
      if (!this.drag) return;
      const drag = this.drag, cam = this.cam, s = Math.exp(drag.p[2]);
      cam.setImmediate(drag.p[0] - (event.screenX - drag.x) / (drag.k * s), drag.p[1] - (event.screenY - drag.y) / (drag.k * s));
      this.zoomTarget.frozenGoal = {x: cam.p[0], y: cam.p[1], z: drag.p[2]};
      this.queuePaint();
    };
    P.releaseZoom = function (animate = true, restoreScroll = true) {
      this.clearWordClick();
      const target = this.zoomTarget, cam = this.cam;
      if (this.hand) this.setHand(false);
      this.zoomTarget = null; this.wheelDelta = 0; this.returnScroll = null;
      if (this.spotTarget?.combined) {
        if (animate && this.duration > 0 && cam.p[2] > 1e-3) {
          this.spotPendingClear = true;
          cam.zFocus = Math.max(cam.zFocus || 0, cam.p[2]);
        } else this.setSpot(null);
      } else this.observeTargets();
      const mode = !restoreScroll ? "stay" : target?.outgoing ? "target" : cam.cfg.returnMode;
      cam.release({animate, mode, target});
    };
    P.setSpot = function (target, anchor) {
      this.spotPendingClear = false;
      const cam = this.cam;
      // Zoom + Spotlight desde cero: la máscara nace transparente y la rampa del acercamiento la lleva a su intensidad.
      if (target?.combined && !this.spotTarget) { this.spot.style.setProperty("--spot-shade", "0%"); this.spot.style.setProperty("--spot-blur", "0px"); }
      if (cam) {
        cam.lastRamp = null;
        clearTimeout(cam.restoreTimer);
        if (!target?.combined) {
          const restore = () => {
            if (this.spotTarget?.combined) return;
            this.spot.style.setProperty("--spot-shade", `${this.settings.shade}%`);
            this.spot.style.setProperty("--spot-blur", `${this.settings.blur}px`);
          };
          if (target) restore();
          else cam.restoreTimer = setTimeout(restore, 260);
        }
      }
      return orig.setSpot.call(this, target, anchor);
    };
    P.cancel = function () {
      if (!this.zoomTarget && (!this.spotTarget || this.spotPendingClear)) return false;
      if (this.spotTarget && !this.spotTarget.combined) this.setSpot(null);
      if (this.zoomTarget) this.releaseZoom();
      else if (this.spotTarget) this.setSpot(null);
      return true;
    };
    P.clearWordClick = function () {
      const word = this.wordOnClick;
      this.wordOnClick = null;
      clearTimeout(word?.timer);
      return word;
    };
    P.startWordClick = function (word, target, event) {
      this.wordOnClick = word;
      const previous = this.zoomTarget;
      const same = previous?.node === target.node;
      // El primer encuadre puede empezar ya. El sonido y un eventual regreso
      // esperan el doble clic, para que la palabra no dispare dos acciones.
      if (!same) {
        this.focusClick(target, event, Boolean(previous));
        if (!previous) {
          word.played = true;
          return;
        }
      }
      const selection = this.zoomTarget;
      word.timer = setTimeout(() => {
        if (this.zoomTarget !== selection) return;
        word.played = true;
        if (same) {
          this.focusClick(target, event);
          this.wordOnClick = word;
        } else this.cue(previous ? "select" : "zoom");
      }, 450);
    };
    P.rememberWord = function (event) {
      const {clientX: x, clientY: y, screenX, screenY} = event;
      const caret = this.doc.caretPositionFromPoint?.(x, y);
      const fallback = !caret && this.doc.caretRangeFromPoint?.(x, y);
      const node = caret?.offsetNode ?? fallback?.startContainer;
      const offset = caret?.offset ?? fallback?.startOffset;
      if (node?.nodeType !== Node.TEXT_NODE) return null;
      const text = node.data;
      let from = offset, to = offset;
      while (from > 0 && /\S/.test(text[from - 1])) from--;
      while (to < text.length && /\S/.test(text[to])) to++;
      if (from === to) return null;
      const range = this.doc.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      const rect = range.getBoundingClientRect();
      if (x < rect.left - 2 || x > rect.right + 2 || y < rect.top || y > rect.bottom) return null;
      const prefix = this.doc.createRange();
      prefix.selectNodeContents(node.parentElement);
      prefix.setEnd(node, from);
      return {range, node: node.parentElement, text: range.toString(), offset: prefix.toString().length, screenX, screenY};
    };
    P.zoomWord = function (event) {
      if (this.hand || this.settings.mode === "spot" || event.button !== 0
          || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
      const first = this.clearWordClick();
      if (!first?.range?.startContainer.isConnected) return;
      const word = Math.hypot(first.screenX - event.screenX, first.screenY - event.screenY) < 8
        ? first : this.rememberWord(event);
      if (!word) return;
      const node = word.range.startContainer.parentElement;
      const target = {...framingDescriptor(node), label: "Texto", tight: true, word};
      if (!framingRect(target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const origin = this.zoomTarget?.origin ?? {x: this.view.scrollX, y: this.view.scrollY};
      this.zoomTarget = {...target, origin, anchor: directionAnchor(node), fractionX: .5, fractionY: .5, level: "detail"};
      if (this.settings.mode === "cinematic") this.setSpot({...target, combined: true});
      this.observeTargets();
      this.reframe();
      if (!first.played) this.cue("zoom");
    };
  }
};

/* ---------- AURA CAMERA CONTROL: panel reutilizable ---------- */
const AuraCameraControl = {
  fields: [
    ["intensity", "Intensidad de zoom", 50, 160, 5, "%"], ["maxScale", "Escala máxima", 1.4, 8, .1, "×"],
    ["fillContext", "Contexto · ancho útil", 30, 70, 1, "%"], ["fillFocus", "Enfoque · ancho útil", 60, 92, 1, "%"], ["fillDetail", "Detalle · ancho útil", 70, 96, 1, "%"],
    ["safeSide", "Margen lateral", 0, 15, 1, "%"], ["safeTop", "Margen superior", 0, 25, 1, "%"], ["safeBottom", "Margen inferior (presentador)", 0, 30, 1, "%"],
    ["duration", "Duración base", 180, 1800, 10, " ms"], ["speed", "Velocidad", 50, 200, 5, "%"],
    ["wheelMs", "Duración del zoom con rueda", 90, 500, 10, " ms"],
    ["accel", "Aceleración (suavidad de arranque)", 1.5, 4.5, .1, ""], ["decel", "Desaceleración (frenado)", 1.5, 5, .1, ""],
    ["damping", "Amortiguación del seguimiento", 1, 2, .05, ""], ["follow", "Suavidad del seguimiento", 0, 100, 5, "%"],
    ["wheel", "Sensibilidad de la rueda", 30, 220, 10, "%"], ["spotlight", "Intensidad del Spotlight", 0, 150, 5, "%"],
    ["containerMax", "Evitar contenedores mayores a", 20, 90, 5, "%"]
  ],
  selects: [
    ["level", "Nivel de encuadre", [["context", "Contexto"], ["focus", "Enfoque"], ["detail", "Detalle"]]],
    ["composition", "Posición de composición", [["center", "Centro"], ["upper", "Tercio superior"], ["lower", "Tercio inferior"]]],
    ["wheelAnchor", "Ancla del zoom con rueda", [["target", "Centro del objetivo"], ["cursor", "Posición del cursor"]]],
    ["returnMode", "Regreso al contexto", [["origin", "Posición original"], ["stay", "Donde estoy"], ["target", "Centrado en el objetivo"]]]
  ],
  mount(root, cam) {
    const panel = root.querySelector("[data-camera-settings]");
    const status = root.querySelector("[data-camera-status]");
    root.querySelector("[data-camera-reset]").onclick = () => {
      cam.setConfig({...AURA_CAMERA_DEFAULTS});
      status.textContent = "Valores predeterminados restaurados.";
    };
    root.querySelector("[data-camera-export]").onclick = () => {
      const config = {format: "aura-camera-config", version: 1, engine: "AuraCinematicEngine v1", camera: cam.cfg};
      labDownload("aura-camera-config.json", JSON.stringify(config, null, 2), "application/json");
      status.textContent = "Configuración exportada.";
    };
    const file = root.querySelector("[data-camera-file]");
    root.querySelector("[data-camera-import]").onclick = () => file.click();
    file.onchange = async () => {
      try {
        if (!file.files.length) return;
        cam.import(await file.files[0].text());
        status.textContent = "Configuración importada.";
      } catch (error) {
        status.textContent = error instanceof SyntaxError ? "El archivo JSON no es válido." : error.message;
      } finally {
        file.value = "";
      }
    };
    const el = (tag, content) => {
      const element = document.createElement(tag);
      if (content) element.textContent = content;
      return element;
    };
    const prof = el("div"); prof.className = "ac-row"; prof.setAttribute("role", "group"); prof.setAttribute("aria-label", "Perfil de cámara");
    for (const [k, p] of Object.entries(AURA_CAMERA_PROFILES)) { const b = el("button", p.label); b.dataset.profile = k; b.type = "button"; b.onclick = () => cam.setConfig({profile: k}); prof.append(b); }
    panel.append(prof);
    const lv = el("div"); lv.className = "ac-row"; lv.setAttribute("role", "group"); lv.setAttribute("aria-label", "Nivel de encuadre");
    for (const [k, l] of Object.entries(AURA_CAMERA_LEVELS)) { const b = el("button", l.label); b.dataset.level = k; b.type = "button"; b.onclick = () => cam.setConfig({level: k}); lv.append(b); }
    panel.append(lv);
    const inputs = new Map();
    for (const [key, label, opts] of this.selects.slice(1)) {
      const l = el("label"), select = el("select");
      for (const [v, t] of opts) select.append(new Option(t, v));
      select.onchange = () => cam.setConfig({[key]: select.value});
      l.append(el("span", label), select); panel.append(l); inputs.set(key, select);
    }
    for (const [key, label, min, max, step, unit] of this.fields) {
      const l = el("label"), output = el("output"), input = el("input");
      input.type = "range"; input.min = min; input.max = max; input.step = step;
      input.oninput = () => cam.setConfig({[key]: input.valueAsNumber},
        !["wheel", "wheelMs", "spotlight", "containerMax"].includes(key));
      output.setAttribute("aria-hidden", "true");
      l.append(el("span", label), output, input); panel.append(l); inputs.set(key, [input, output, unit]);
    }
    const sync = c => {
      for (const [k, v] of inputs) { if (Array.isArray(v)) { v[0].value = c[k]; v[1].textContent = c[k] + v[2]; } else v.value = c[k]; }
      for (const b of panel.querySelectorAll("[data-profile]")) b.setAttribute("aria-pressed", b.dataset.profile === c.profile);
      for (const b of panel.querySelectorAll("[data-level]")) b.setAttribute("aria-pressed", b.dataset.level === c.level);
    };
    cam.listeners.add(sync);
    sync(cam.cfg);
  }
};
if (typeof AuraDirection !== "undefined" && typeof framingRect !== "undefined") AuraCameraPlugin.install();
