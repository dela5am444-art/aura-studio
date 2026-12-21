"use strict";
/* AURA PEN · núcleo.
   AuraPenPrefs    preferencias, puntas y presets
   AuraPenPrecision sensibilidad relativa · microprecisión · One Euro · Lazy Mouse
   AuraPenStroke   contorno orgánico (perfect-freehand) → Path2D
   AuraPenShapes   reconocimiento de gestos, geometría refinada y morphing
   AuraPenStore    anotaciones por episodio/escena/lado, historial y persistencia */

const penClamp = (value, min, max) => Math.min(max, Math.max(min, value));
const penLerp = (a, b, t) => a + (b - a) * t;
const penDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const penEase = { out: t => 1 - (1 - t) ** 3, outQuad: t => 1 - (1 - t) ** 2, inOut: t => (t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2) };
const penReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- Preferencias ---------- */
const AuraPenTips = Object.freeze({
  precision: { label: "Precision Pen", size: 3, thinning: .35, smoothing: .55, streamline: .62, opacity: 1, pressure: .45, taperEnd: 1.5, simulate: true },
  marker: { label: "Organic Marker", size: 8, thinning: .62, smoothing: .5, streamline: .55, opacity: 1, pressure: .85, taperEnd: 2.6, simulate: true },
  highlighter: { label: "Highlighter", size: 18, thinning: .04, smoothing: .6, streamline: .6, opacity: .32, pressure: 0, taperEnd: .35, simulate: false }
});
const AuraPenPalette = Object.freeze({ white: "#f2f2f2", red: "#ff3b30", yellow: "#ffd60a", cyan: "#32d4f5", black: "#0b0b0b" });
const AuraPenPresets = Object.freeze({
  precision: { tip: "precision", stab: 80, lazy: 4, pressure: 45, shapeStyle: "exact", life: "fixed", taperStart: .4, taperEnd: 1.5, sizes: { precision: 2.5 } },
  organic: { tip: "marker", stab: 50, lazy: 8, pressure: 85, shapeStyle: "organic", life: "fixed", taperStart: .4, taperEnd: 2.6, sizes: { marker: 8 } },
  marker: { tip: "marker", stab: 30, lazy: 0, pressure: 40, shapeStyle: "exact", life: "fixed", taperStart: .25, taperEnd: 1.2, sizes: { marker: 12 }, color: "#ff3b30" },
  laser: { tip: "marker", stab: 55, lazy: 6, pressure: 70, shapeStyle: "organic", life: "ephemeral", taperStart: .4, taperEnd: 3, sizes: { marker: 5 }, color: "#ff3b30", fade: 2.4 }
});
const AuraPenDefaults = Object.freeze({
  preset: "organic", tip: "marker", color: AuraPenPalette.red, tool: "pen",
  tips: { precision: { size: 3, opacity: 1 }, marker: { size: 8, opacity: 1 }, highlighter: { size: 18, opacity: .32, color: "#ffd60a" } },
  sensitivity: 100, micro: 35, microKey: "q", stab: 50, lazy: 8, lazyAlpha: .24, pressure: 85, taperStart: .4, taperEnd: 2.6,
  policy: "screen", shapes: true, shapeStyle: "organic", assist: false, life: "fixed", fade: 2.4,
  cursor: true, cursorNav: false, ripple: true, real: false, calib: false, sound: false,
  tapSelect: false, tapPx: 4, swapSide: false
});
const AuraPenPrefs = {
  merge(saved) {
    const base = structuredClone(AuraPenDefaults);
    if (!saved || typeof saved !== "object") return base;
    for (const key of Object.keys(base)) {
      if (key === "tips") {
        for (const tip of Object.keys(base.tips)) {
          const entry = saved.tips?.[tip];
          if (Number.isFinite(entry?.size)) base.tips[tip].size = penClamp(entry.size, .5, 60);
          if (Number.isFinite(entry?.opacity)) base.tips[tip].opacity = penClamp(entry.opacity, .05, 1);
          if (base.tips[tip].color && /^#[0-9a-f]{6}$/i.test(entry?.color)) base.tips[tip].color = entry.color;
        }
      } else if (typeof saved[key] === typeof base[key]) base[key] = saved[key];
    }
    base.sensitivity = penClamp(base.sensitivity, 25, 150);
    base.micro = penClamp(base.micro, 20, 50);
    base.stab = penClamp(base.stab, 0, 100);
    base.lazy = penClamp(base.lazy, 0, 24);
    base.lazyAlpha = penClamp(base.lazyAlpha, .1, .5);
    base.pressure = penClamp(base.pressure, 0, 100);
    base.fade = penClamp(base.fade, 1, 6);
    base.tapPx = penClamp(base.tapPx, 3, 6);
    if (!AuraPenTips[base.tip]) base.tip = "marker";
    if (!/^#[0-9a-f]{6}$/i.test(base.color)) base.color = AuraPenDefaults.color;
    if (!/^[a-z0-9]$/.test(base.microKey)) base.microKey = "q";
    return base;
  },
  applyPreset(prefs, name) {
    const preset = AuraPenPresets[name];
    if (!preset) return prefs;
    const { sizes, ...rest } = preset;
    Object.assign(prefs, rest, { preset: name });
    for (const [tip, size] of Object.entries(sizes ?? {})) prefs.tips[tip].size = size;
    if (preset.fade) prefs.fade = preset.fade;
    return prefs;
  }
};

/* ---------- Precisión del puntero ---------- */
class AuraPenOneEuro {
  constructor() { this.t = null; }
  reset() { this.t = null; }
  step(x, y, t, minCutoff, beta, settle) {
    if (this.t === null) { Object.assign(this, { t, x, y, dx: 0, dy: 0 }); return [x, y]; }
    const dt = Math.max(.001, (t - this.t) / 1000), tau = (cut) => 1 / (1 + 1 / (2 * Math.PI * cut * dt));
    const rawDx = (x - this.x) / dt, rawDy = (y - this.y) / dt, ad = tau(1.5);
    this.dx += (rawDx - this.dx) * ad; this.dy += (rawDy - this.dy) * ad;
    const speed = Math.hypot(this.dx, this.dy);
    let cutoff = minCutoff + beta * speed;
    if (speed < 14) cutoff = Math.max(cutoff, settle);   // paradas: sin deriva de la punta
    const a = tau(cutoff);
    this.x += (x - this.x) * a; this.y += (y - this.y) * a; this.t = t;
    return [this.x, this.y];
  }
}

class AuraPenPrecision {
  constructor(prefs) { this.prefs = prefs; this.filter = new AuraPenOneEuro(); this.reset(); }
  reset() {
    this.inited = false; this.gain = 1; this.virt = { x: 0, y: 0 }; this.prev = { x: 0, y: 0 };
    this.tip = { x: 0, y: 0 }; this.t = 0; this.trail = []; this.filter.reset(); this.offset = 0;
  }
  /* Punto virtual: desplazamiento relativo escalado (sensibilidad × microprecisión); no toca el ratón del sistema. */
  hover(x, y, t, micro, bounds) {
    const step = this.update(x, y, t, { drawing: false, micro, bounds });
    this.tip = { x: step.x, y: step.y };
    this.filter.reset();
    return this.tip;
  }
  begin() { this.filter.reset(); this.trail.length = 0; }
  update(x, y, t, { drawing, micro, bounds }) {
    const p = this.prefs;
    if (!this.inited) { this.virt = { x, y }; this.prev = { x, y }; this.tip = { x, y }; this.t = t; this.inited = true; }
    const dt = Math.max(1, Math.min(120, t - this.t || 16));
    const target = (p.sensitivity / 100) * (micro ? p.micro / 100 : 1);
    this.gain += (target - this.gain) * (1 - Math.exp(-dt / 55));      // transición sin saltos
    const dx = x - this.prev.x, dy = y - this.prev.y;
    this.prev = { x, y };
    this.virt.x += dx * this.gain; this.virt.y += dy * this.gain;
    if (!drawing && Math.abs(this.gain - 1) < .004) {                   // al pasar el cursor, la punta vuelve a coincidir
      const k = 1 - Math.exp(-dt / 90);
      this.virt.x += (x - this.virt.x) * k; this.virt.y += (y - this.virt.y) * k;
    }
    if (bounds) { this.virt.x = penClamp(this.virt.x, 0, bounds.w); this.virt.y = penClamp(this.virt.y, 0, bounds.h); }
    this.offset = Math.hypot(this.virt.x - x, this.virt.y - y);
    this.trail.push({ x, y, t });
    while (this.trail.length > 2 && t - this.trail[0].t > 420) this.trail.shift();
    this.t = t;
    return this.virt;
  }
  /* Estabilización adaptativa (One Euro) → cuerda Lazy Mouse. Devuelve la punta efectiva en píxeles de pantalla. */
  ink(t) {
    const p = this.prefs, lazy = p.lazy > 0;
    const strength = p.stab / 100;
    const minCutoff = penLerp(9, 1.3, strength ** .85) * (lazy ? 1.5 : 1);
    const [fx, fy] = this.filter.step(this.virt.x, this.virt.y, t, minCutoff, .022, 7);
    if (!lazy) { this.tip = { x: fx, y: fy }; return this.tip; }
    const dx = fx - this.tip.x, dy = fy - this.tip.y, d = Math.hypot(dx, dy);
    if (d > p.lazy) {
      const goalX = fx - dx / d * p.lazy, goalY = fy - dy / d * p.lazy;
      const dt = Math.max(1, Math.min(100, t - (this.lastInk ?? t - 16)));
      const alpha = Math.min(.9, p.lazyAlpha * (1 + penClamp((d - p.lazy * 2) / (p.lazy * 3), 0, 1.6)));   // si la punta se rezaga más de 2 radios, acelera
      const k = 1 - Math.pow(1 - alpha, dt / 16.667);                    // independiente de la frecuencia de cuadros
      this.tip.x += (goalX - this.tip.x) * k; this.tip.y += (goalY - this.tip.y) * k;
    }
    this.lastInk = t;
    return this.tip;
  }
  /* 300 ms con el puntero real prácticamente inmóvil (< 3 px). */
  held(t) {
    const trail = this.trail;
    if (trail.length < 2) return false;
    const last = trail.at(-1);
    let since = last.t;
    for (let i = trail.length - 2; i >= 0; i--) { if (Math.hypot(trail[i].x - last.x, trail[i].y - last.y) >= 3) break; since = trail[i].t; }
    return t - since >= 300;
  }
}

/* ---------- Trazo orgánico ---------- */
const AuraPenStroke = {
  options(prefs, tipName, size, scale, { last = false, real = false } = {}) {
    const tip = AuraPenTips[tipName], k = scale;
    const thinning = tip.thinning * (tipName === "highlighter" ? 1 : penClamp(prefs.pressure / 70, 0, 1.35));
    const start = tipName === "highlighter" ? size * k * .12 : size * k * prefs.taperStart;
    return { size: Math.max(.6, size * k), thinning: penClamp(thinning, 0, .92), smoothing: tip.smoothing, streamline: prefs.lazy > 0 ? Math.min(tip.streamline, .38) : tip.streamline,
      easing: t => t * (2 - t), simulatePressure: real ? false : tip.simulate, last,
      start: { taper: start, cap: true, easing: t => t * (2 - t) },
      end: { taper: size * k * (tipName === "highlighter" ? tip.taperEnd : prefs.taperEnd), cap: true, easing: t => --t * t * t + 1 } };
  },
  /* puntos normalizados → polígono en píxeles locales */
  outline(points, A, bx, by, options) {
    if (!points.length) return null;
    const mapped = new Array(points.length);
    for (let i = 0; i < points.length; i++) mapped[i] = [points[i][0] * A + bx, points[i][1] * A + by, points[i][2] ?? .5];
    return PerfectFreehand.getStroke(mapped, options);
  },
  /* curvas cuadráticas entre puntos medios */
  path(poly) {
    const length = poly?.length ?? 0, path = new Path2D();
    if (length < 4) { if (length) { path.arc(poly[0][0], poly[0][1], 1.2, 0, Math.PI * 2); } return path; }
    let a = poly[0], b = poly[1];
    const c = poly[2];
    path.moveTo(a[0], a[1]);
    path.quadraticCurveTo(b[0], b[1], (b[0] + c[0]) / 2, (b[1] + c[1]) / 2);
    for (let i = 2, max = length - 1; i < max; i++) {
      a = poly[i]; b = poly[i + 1];
      path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    path.closePath();
    return path;
  }
};

/* ---------- Formas inteligentes ---------- */
const AuraPenShapes = {
  length(points) { let total = 0; for (let i = 1; i < points.length; i++) total += penDist(points[i - 1], points[i]); return total; },
  resample(points, count) {
    const total = this.length(points);
    if (!total || points.length < 2) return Array.from({ length: count }, () => [...points[0]]);
    const step = total / (count - 1), out = [[...points[0]]];
    let carried = 0, i = 1, previous = points[0];
    while (out.length < count - 1 && i < points.length) {
      const segment = penDist(previous, points[i]);
      if (carried + segment >= step) {
        const ratio = (step - carried) / segment;
        previous = [previous[0] + (points[i][0] - previous[0]) * ratio, previous[1] + (points[i][1] - previous[1]) * ratio];
        out.push(previous); carried = 0;
      } else { carried += segment; previous = points[i]; i++; }
    }
    while (out.length < count) out.push([...points.at(-1)]);
    return out;
  },
  rdp(points, epsilon) {
    if (points.length < 3) return points.slice();
    const [a, b] = [points[0], points.at(-1)], span = penDist(a, b);
    let index = 0, max = 0;
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      const d = span ? Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / span : penDist(p, a);
      if (d > max) { max = d; index = i; }
    }
    if (max <= epsilon) return [a, b];
    return [...this.rdp(points.slice(0, index + 1), epsilon).slice(0, -1), ...this.rdp(points.slice(index), epsilon)];
  },
  pca(points) {
    const n = points.length;
    let cx = 0, cy = 0;
    for (const p of points) { cx += p[0]; cy += p[1]; }
    cx /= n; cy /= n;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of points) { const x = p[0] - cx, y = p[1] - cy; sxx += x * x; syy += y * y; sxy += x * y; }
    const angle = .5 * Math.atan2(2 * sxy, sxx - syy);
    return { cx, cy, angle, cos: Math.cos(angle), sin: Math.sin(angle) };
  },
  turning(poly) {
    let total = 0;
    for (let i = 1; i < poly.length - 1; i++) {
      const a = Math.atan2(poly[i][1] - poly[i - 1][1], poly[i][0] - poly[i - 1][0]), b = Math.atan2(poly[i + 1][1] - poly[i][1], poly[i + 1][0] - poly[i][0]);
      let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      total += d;
    }
    return total;
  },
  winding(points, cx, cy) {   // ángulo total recorrido alrededor del centro (robusto al ruido en los extremos)
    let total = 0, previous = Math.atan2(points[0][1] - cy, points[0][0] - cx);
    for (let i = 1; i < points.length; i++) {
      const angle = Math.atan2(points[i][1] - cy, points[i][0] - cx);
      let d = angle - previous; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      total += d; previous = angle;
    }
    return total;
  },
  angleAt(poly, i) {
    const a = Math.atan2(poly[i][1] - poly[i - 1][1], poly[i][0] - poly[i - 1][0]), b = Math.atan2(poly[i + 1][1] - poly[i][1], poly[i + 1][0] - poly[i][0]);
    let d = Math.abs(b - a); if (d > Math.PI) d = 2 * Math.PI - d;
    return d;
  },
  ellipsePoints(cx, cy, rx, ry, rot, start, dir, n = 96, overshoot = 0) {
    const out = [], total = Math.PI * 2 * (1 + overshoot), c = Math.cos(rot), s = Math.sin(rot);
    for (let i = 0; i <= n; i++) {
      const a = start + dir * total * i / n, x = rx * Math.cos(a), y = ry * Math.sin(a);
      out.push([cx + x * c - y * s, cy + x * s + y * c]);
    }
    return out;
  },
  rectPoints(cx, cy, w, h, rot, startIndex, dir) {
    const c = Math.cos(rot), s = Math.sin(rot);
    let corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
    if (dir < 0) corners = [corners[0], corners[3], corners[2], corners[1]];
    corners = [...corners.slice(startIndex), ...corners.slice(0, startIndex)];
    return [...corners, corners[0]];
  },
  /* Devuelve { type, confidence, polylines, closed, meta } o null si el gesto es ambiguo. Coordenadas de pantalla. */
  recognize(raw, style = "organic") {
    if (raw.length < 8) return null;
    const points = this.resample(raw, 72), L = this.length(raw);
    if (L < 28) return null;
    const first = raw[0], last = raw.at(-1), chord = penDist(first, last), closure = chord / L;
    const pca = this.pca(points);
    const local = points.map(p => [(p[0] - pca.cx) * pca.cos + (p[1] - pca.cy) * pca.sin, -(p[0] - pca.cx) * pca.sin + (p[1] - pca.cy) * pca.cos]);
    const along = local.map(p => p[0]), across = local.map(p => p[1]);
    const major = Math.max(...along) - Math.min(...along), minor = Math.max(...across) - Math.min(...across);
    const candidates = [];
    const simple = this.rdp(points, Math.max(3, L * .022));
    const sharp = [];
    for (let i = 1; i < simple.length - 1; i++) sharp.push(this.angleAt(simple, i));
    const reversals = sharp.filter(angle => angle > 2.0).length;
    // Inversiones a lo largo del eje principal (robusto frente a zigzags de poca amplitud)
    let axisReversals = 0, extreme = along[0], direction = 0;
    for (const value of along) {
      if (!direction) { if (Math.abs(value - extreme) > major * .3) direction = Math.sign(value - extreme); if (direction) extreme = value; continue; }
      if (direction * (value - extreme) > 0) extreme = value;
      else if (Math.abs(value - extreme) > major * .3) { axisReversals++; direction = -direction; extreme = value; }
    }

    // Tachado: zigzag fino a lo largo de un eje.
    if (axisReversals >= 2 && minor / Math.max(1, major) < .34 && major > 36) {
      {
        const passes = axisReversals + 1, offset = Math.min(9, Math.max(4, major * .06));
        const line = (shift) => [[pca.cx + (Math.min(...along)) * pca.cos - shift * pca.sin, pca.cy + Math.min(...along) * pca.sin + shift * pca.cos], [pca.cx + Math.max(...along) * pca.cos - shift * pca.sin, pca.cy + Math.max(...along) * pca.sin + shift * pca.cos]];
        const mid = (Math.max(...across) + Math.min(...across)) / 2;
        const polylines = passes >= 5 ? [line(mid - offset / 2), line(mid + offset / 2)] : [line(mid)];
        candidates.push({ type: passes >= 5 ? "strike2" : "strike", confidence: penClamp(.64 + .07 * axisReversals - (minor / major) * .5, 0, .95), polylines, closed: false });
      }
    }
    // Formas cerradas.
    const swept = this.winding(points, pca.cx, pca.cy), turning = Math.abs(swept);
    if (closure < .24 && turning > 4.9) {
      const dir = swept >= 0 ? 1 : -1;
      const midA = (Math.min(...along) + Math.max(...along)) / 2, midC = (Math.min(...across) + Math.max(...across)) / 2;
      const rx = Math.max(1, major / 2), ry = Math.max(1, minor / 2);
      const radii = local.map(p => Math.hypot((p[0] - midA) / rx, (p[1] - midC) / ry));
      const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
      const sd = Math.sqrt(radii.reduce((a, b) => a + (b - mean) ** 2, 0) / radii.length);
      const errE = sd / (mean || 1);
      const ecx = pca.cx + midA * pca.cos - midC * pca.sin, ecy = pca.cy + midA * pca.sin + midC * pca.cos;
      const isCircle = Math.min(rx, ry) / Math.max(rx, ry) > .8;
      const startAngle = Math.atan2((local[0][1] - midC) / ry, (local[0][0] - midA) / rx);
      const radius = (rx + ry) / 2, overshoot = style === "organic" ? .06 : 0;
      // rectángulo
      const lo = [Math.min(...along), Math.max(...along)], mi = [Math.min(...across), Math.max(...across)];
      const w = lo[1] - lo[0], h = mi[1] - mi[0], midX = (lo[0] + lo[1]) / 2, midY = (mi[0] + mi[1]) / 2;
      let errR = 0;
      for (const p of local) {
        const dx = Math.min(Math.abs(p[0] - lo[0]), Math.abs(p[0] - lo[1])), dy = Math.min(Math.abs(p[1] - mi[0]), Math.abs(p[1] - mi[1]));
        errR += Math.min(dx, dy);
      }
      errR /= local.length * Math.max(w, h);
      const polygon = this.rdp([...points, points[0]], Math.max(4, L * .03));
      const corners = polygon.length > 3 ? Array.from({ length: polygon.length - 2 }, (_, i) => this.angleAt(polygon, i + 1)).filter(a => a > .9 && a < 2.3).length + (this.angleAt([polygon.at(-2), polygon[0], polygon[1]], 1) > .9 ? 1 : 0) : 0;
      const wc = pca.cx + midX * pca.cos - midY * pca.sin, hc = pca.cy + midX * pca.sin + midY * pca.cos;
      if (corners >= 3 && errR < .07 && errR < errE * .85) {
        let rot = pca.angle;
        if (style === "exact") { const turn = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2); if (Math.abs(rot - turn) < .14) rot = turn; }
        const cornersNow = this.rectPoints(wc, hc, w, h, rot, 0, dir);
        let nearest = 0, best = 1e9;
        cornersNow.slice(0, 4).forEach((c, i) => { const d = penDist(c, first); if (d < best) { best = d; nearest = i; } });
        candidates.push({ type: "rect", confidence: penClamp(1 - errR / .09, .45, .97), polylines: [this.rectPoints(wc, hc, w, h, rot, nearest, dir)], closed: true, meta: { cx: wc, cy: hc, w, h, rot, dir } });
      }
      if (errE < .13) {
        const ex = ecx, ey = ecy;
        const type = isCircle ? "circle" : "ellipse";
        const polyline = isCircle ? this.ellipsePoints(ex, ey, radius, radius, 0, Math.atan2(first[1] - ey, first[0] - ex), dir, 96, overshoot)
          : this.ellipsePoints(ex, ey, rx, ry, pca.angle, startAngle, dir, 96, overshoot);
        candidates.push({ type, confidence: penClamp(1 - errE / .2, .45, .97), polylines: [polyline], closed: overshoot === 0, meta: { cx: ex, cy: ey, rx: isCircle ? radius : rx, ry: isCircle ? radius : ry, rot: isCircle ? 0 : pca.angle, dir } });
      }
    } else if (closure >= .24) {
      // Línea
      const dev = Math.max(...across.map(Math.abs)) / Math.max(chord, 1);
      if (dev < .06 && reversals === 0 && axisReversals === 0) {
        let a = [...first], b = [...last];
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (style === "exact" || Math.abs(Math.sin(angle)) < .08) { if (Math.abs(Math.sin(angle)) < .1) b[1] = a[1] = (a[1] + b[1]) / 2; else if (Math.abs(Math.cos(angle)) < .1) b[0] = a[0] = (a[0] + b[0]) / 2; }
        candidates.push({ type: Math.abs(a[1] - b[1]) < 1 && Math.abs(a[0] - b[0]) > 30 ? "underline" : "line", confidence: penClamp(1 - dev / .09, .5, .96), polylines: [[a, b]], closed: false });
      }
      // Flecha: eje + 1-2 trazos de punta que regresan hacia el origen
      if (simple.length >= 4 && simple.length <= 6) {
        let tipIndex = 0, far = 0;
        simple.forEach((p, i) => { const d = penDist(p, simple[0]); if (d > far) { far = d; tipIndex = i; } });
        const tip = simple[tipIndex], shaft = far;
        const tail = simple.slice(tipIndex + 1);
        const ok = tipIndex >= 1 && tail.length >= 1 && shaft > 40 && tail.every(p => penDist(p, tip) < shaft * .42);
        let straight = true;
        for (let i = 0; i <= tipIndex; i++) { const p = simple[i]; const d = Math.abs((tip[0] - simple[0][0]) * (simple[0][1] - p[1]) - (simple[0][0] - p[0]) * (tip[1] - simple[0][1])) / shaft; if (d > shaft * .07) straight = false; }
        if (ok && straight && reversals >= 1) {
          const base = Math.atan2(simple[0][1] - tip[1], simple[0][0] - tip[0]), barb = Math.min(shaft * .26, 30);
          const head = (sign) => [tip[0] + Math.cos(base + sign * .52) * barb, tip[1] + Math.sin(base + sign * .52) * barb];
          candidates.push({ type: "arrow", confidence: penClamp(.7 + .08 * Math.min(tail.length, 2), .5, .93), polylines: [[simple[0], tip], [head(1), tip, head(-1)]], closed: false, meta: { tip, from: simple[0], barb } });
        }
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.confidence - a.confidence);
    const [best, second] = candidates;
    if (best.confidence < .66) return null;
    if (second && best.confidence - second.confidence < .06 && second.type !== best.type && !(best.type.startsWith("strike") && second.type.startsWith("strike"))) return null;   // gesto ambiguo
    return best;
  },
  /* Asistencia discreta: ajusta la forma reconocida a regiones comerciales cercanas (rects en pantalla). */
  assist(shape, rects, radius) {
    if (!shape || !rects?.length) return shape;
    const all = shape.polylines.flat();
    const box = { l: Math.min(...all.map(p => p[0])), t: Math.min(...all.map(p => p[1])), r: Math.max(...all.map(p => p[0])), b: Math.max(...all.map(p => p[1])) };
    const area = (r) => Math.max(1, (r.r - r.l) * (r.b - r.t));
    const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const pad = 3;
    if (["rect", "circle", "ellipse"].includes(shape.type)) {
      let best = null, score = 0;
      for (const r of rects) {
        const inter = overlap(box, r), union = area(box) + area(r) - inter, iou = inter / union;
        const near = Math.abs(box.l - r.l) < radius * 3 + 4 && Math.abs(box.r - r.r) < radius * 3 + 4 && Math.abs(box.t - r.t) < radius * 3 + 4 && Math.abs(box.b - r.b) < radius * 3 + 4;
        if ((iou > .45 || near) && iou > score) { score = iou; best = r; }
      }
      if (!best) return shape;
      const cx = (best.l + best.r) / 2, cy = (best.t + best.b) / 2, w = best.r - best.l + pad * 2, h = best.b - best.t + pad * 2;
      const dir = shape.meta?.dir ?? 1;
      if (shape.type === "rect") return { ...shape, polylines: [this.rectPoints(cx, cy, w, h, 0, 0, dir)], assisted: true };
      const start = Math.atan2(shape.polylines[0][0][1] - cy, shape.polylines[0][0][0] - cx);
      return { ...shape, type: "ellipse", polylines: [this.ellipsePoints(cx, cy, w / 2 * 1.08, h / 2 * 1.2, 0, start, dir, 96, shape.polylines[0].length > 97 ? .06 : 0)], assisted: true };
    }
    if (shape.type === "underline" || shape.type === "line") {
      const [a, b] = shape.polylines[0];
      if (Math.abs(a[1] - b[1]) > 14) return shape;
      let best = null, bestGap = radius * 2 + 4;
      for (const r of rects) {
        const gap = Math.abs((a[1] + b[1]) / 2 - r.b);
        const horizontal = Math.min(Math.max(a[0], b[0]), r.r) - Math.max(Math.min(a[0], b[0]), r.l);
        if (gap < bestGap && horizontal > (r.r - r.l) * .4) { bestGap = gap; best = r; }
      }
      if (!best) return shape;
      const y = best.b + 2;
      return { ...shape, type: "underline", polylines: [[[best.l, y], [best.r, y]]], assisted: true };
    }
    if (shape.type === "arrow") {
      const tip = shape.meta.tip;
      let best = null, bestGap = radius * 2.5 + 6, snap = null;
      for (const r of rects) {
        const x = penClamp(tip[0], r.l, r.r), y = penClamp(tip[1], r.t, r.b), gap = Math.hypot(tip[0] - x, tip[1] - y);
        if (gap < bestGap) { bestGap = gap; best = r; snap = [x, y]; }
      }
      if (!best || !snap) return shape;
      const dx = snap[0] - tip[0], dy = snap[1] - tip[1];
      return { ...shape, polylines: shape.polylines.map(line => line.map(p => [p[0] + dx, p[1] + dy])), assisted: true };
    }
    return shape;
  },
  /* Correspondencia punto a punto para el morphing (polilíneas concatenadas, remuestreadas). */
  morphTargets(rawPoints, shape, count = 96) {
    const flat = [];
    shape.polylines.forEach((line, i) => { if (i && line.length) flat.push(line[0]); flat.push(...line); });
    const target = this.resample(flat, count);
    const from = this.resample(rawPoints, count);
    if (shape.closed && shape.polylines.length === 1) {
      let shift = 0, best = 1e9;
      for (let i = 0; i < count; i += 2) { const d = penDist(target[i], from[0]); if (d < best) { best = d; shift = i; } }
      return { from, to: [...target.slice(shift), ...target.slice(0, shift)] };
    }
    return { from, to: target };
  },
  spring(time, duration) {   // resorte ligeramente subamortiguado (ζ≈.72), sobreimpulso ≈ 3 %
    const t = penClamp(time / duration, 0, 1), zeta = .72, omega = 11.5, wd = omega * Math.sqrt(1 - zeta * zeta);
    return t >= 1 ? 1 : 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + zeta / Math.sqrt(1 - zeta * zeta) * Math.sin(wd * t));
  },
  wobble(points, seed, amplitude) {   // acabado artesanal reproducible (preset Organic)
    let state = seed >>> 0 || 1;
    const rnd = () => (state = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0) / 4294967296 - .5;
    const a = rnd() * 6, b = rnd() * 6, c = rnd() * 3;
    return points.map((p, i) => { const u = i / points.length * Math.PI * 2; const w = Math.sin(u * 2 + a) * .5 + Math.sin(u * 3 + b) * .35 + Math.sin(u * 5 + c) * .15; return [p[0] + w * amplitude * Math.cos(u), p[1] + w * amplitude * Math.sin(u)]; });
  }
};

/* ---------- Almacén, historial y persistencia ---------- */
class AuraPenStore extends EventTarget {
  constructor(persist) {
    super();
    this.scopes = new Map();     // `${episodio}|${escena}` → trazos
    this.loaded = new Set();     // episodios cargados desde persistencia
    this.history = []; this.future = [];
    this.persistApi = persist;   // { load(episode) → Promise<json|null>, save(episode, json) }
    this.timers = new Map();
  }
  scope(episode, scene) { const key = episode + "|" + scene; let list = this.scopes.get(key); if (!list) this.scopes.set(key, list = []); return list; }
  async ensure(episode) {
    if (this.loaded.has(episode)) return;
    this.loaded.add(episode);
    try {
      const saved = await this.persistApi?.load(episode);
      if (saved?.v === 1 && Array.isArray(saved.strokes)) {
        for (const raw of saved.strokes) {
          const stroke = AuraPenStore.revive(raw);
          if (stroke) this.scope(episode, stroke.scene).push(stroke);
        }
        this.dispatchEvent(new Event("change"));
      }
    } catch { /* sin persistencia: la tinta queda solo en memoria */ }
  }
  static revive(raw) {
    if (!raw || !Array.isArray(raw.pts) || raw.pts.length < 1 || !AuraPenTips[raw.tip]) return null;
    return { id: String(raw.id), tip: raw.tip, color: String(raw.color), size: +raw.size, opacity: +raw.opacity, policy: raw.policy === "content" ? "content" : "screen", s0: +raw.s0 || 1,
      life: "fixed", scene: String(raw.scene), side: raw.side ? 1 : 0, blend: raw.blend === "screen" ? "screen" : raw.blend === "multiply" ? "multiply" : "normal",
      pts: raw.pts.map(point => [point[0], point[1], point[2] ?? .5]), t0: raw.t0 ?? 0, t1: raw.t1 ?? 0, shape: raw.shape ?? null, real: Boolean(raw.real), episode: String(raw.episode) };
  }
  static pack(stroke) {
    const round = value => Math.round(value * 1e5) / 1e5;
    return { id: stroke.id, episode: stroke.episode, scene: stroke.scene, side: stroke.side, tip: stroke.tip, color: stroke.color, size: stroke.size, opacity: stroke.opacity,
      policy: stroke.policy, s0: round(stroke.s0), blend: stroke.blend, life: "fixed", t0: Math.round(stroke.t0), t1: Math.round(stroke.t1), shape: stroke.shape, real: stroke.real,
      pts: stroke.pts.map(p => (stroke.real ? [round(p[0]), round(p[1]), Math.round(p[2] * 100) / 100] : [round(p[0]), round(p[1])])) };
  }
  add(stroke, extra = []) {
    this.scope(stroke.episode, stroke.scene).push(stroke, ...extra);
    if (stroke.life === "fixed") { this.history.push({ type: "add", stroke, extra }); this.future.length = 0; this.touch(stroke.episode); }
    this.dispatchEvent(new Event("change"));
  }
  remove(stroke, record = true) {
    const list = this.scope(stroke.episode, stroke.scene), index = list.indexOf(stroke);
    if (index < 0) return;
    list.splice(index, 1);
    if (record && stroke.life === "fixed") { this.history.push({ type: "remove", strokes: [stroke] }); this.future.length = 0; this.touch(stroke.episode); }
    this.dispatchEvent(new Event("change"));
  }
  clearScene(episode, scene) {
    const list = this.scope(episode, scene), removed = list.filter(stroke => stroke.life === "fixed");
    if (!removed.length) return 0;
    for (const stroke of removed) list.splice(list.indexOf(stroke), 1);
    this.history.push({ type: "remove", strokes: removed }); this.future.length = 0; this.touch(episode);
    this.dispatchEvent(new Event("change"));
    return removed.length;
  }
  clearEpisode(episode) {
    const removed = [];
    for (const [key, list] of this.scopes) {
      if (!key.startsWith(episode + "|")) continue;
      for (const stroke of list.filter(item => item.life === "fixed")) { list.splice(list.indexOf(stroke), 1); removed.push(stroke); }
    }
    if (removed.length) { this.history.push({ type: "remove", strokes: removed }); this.future.length = 0; this.touch(episode); this.dispatchEvent(new Event("change")); }
    return removed.length;
  }
  undo(episode, scene) {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const op = this.history[i], sample = op.stroke ?? op.strokes[0];
      if (sample.episode !== episode || sample.scene !== scene) continue;
      this.history.splice(i, 1); this.future.push(op);
      if (op.type === "add") for (const item of [op.stroke, ...(op.extra ?? [])]) this.scope(episode, scene).splice(this.scope(episode, scene).indexOf(item), 1);
      else for (const stroke of op.strokes) this.scope(episode, scene).push(stroke);
      this.touch(episode); this.dispatchEvent(new Event("change"));
      return true;
    }
    return false;
  }
  redo(episode, scene) {
    for (let i = this.future.length - 1; i >= 0; i--) {
      const op = this.future[i], sample = op.stroke ?? op.strokes[0];
      if (sample.episode !== episode || sample.scene !== scene) continue;
      this.future.splice(i, 1); this.history.push(op);
      if (op.type === "add") this.scope(episode, scene).push(op.stroke, ...(op.extra ?? []));
      else for (const stroke of op.strokes) this.scope(episode, scene).splice(this.scope(episode, scene).indexOf(stroke), 1);
      this.touch(episode); this.dispatchEvent(new Event("change"));
      return true;
    }
    return false;
  }
  count(episode) { let total = 0; for (const [key, list] of this.scopes) if (key.startsWith(episode + "|")) total += list.filter(s => s.life === "fixed").length; return total; }
  touch(episode) {
    clearTimeout(this.timers.get(episode));
    this.timers.set(episode, setTimeout(() => this.flush(episode), 500));
  }
  flush(episode) {
    clearTimeout(this.timers.get(episode)); this.timers.delete(episode);
    const strokes = [];
    for (const [key, list] of this.scopes) if (key.startsWith(episode + "|")) for (const stroke of list) if (stroke.life === "fixed") strokes.push(AuraPenStore.pack(stroke));
    return Promise.resolve(this.persistApi?.save(episode, { v: 1, strokes })).catch(() => {});
  }
  flushAll() { return Promise.all([...this.timers.keys()].map(episode => this.flush(episode))); }
  exportEpisode(episode) {
    const strokes = [];
    for (const [key, list] of this.scopes) if (key.startsWith(episode + "|")) for (const stroke of list) if (stroke.life === "fixed") strokes.push(AuraPenStore.pack(stroke));
    return { format: "AURA_PEN_INK", version: 1, episode, strokes };
  }
}
