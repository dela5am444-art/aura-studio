/* AURA THERMAL ENGINE v2 — reemplazo directo de dist/thermal-field.js (BETA 0.6).
   Interfaz conservada: new AuraThermalField(layer); paint(next, settings, width, height) → true mientras anima.
   next = {map, zones: Map(id → [x, y, rx, ry, intensidad, extra?])}  (extra opcional: ver CONTRATO).
   Arquitectura: 1) cada zona declarada se expande a lóbulos gaussianos anisotrópicos (relativos al elemento),
   2) se acumulan en UN campo escalar común, 3) tone-map suave sin renormalizar, 4) una sola LUT cromática,
   5) el campo se cachea y las transformaciones de cámara (zoom/scroll/paneo) solo reubican la imagen. */
const AURA_THERMAL_STOPS = {
  scientific: [[0,6,10,92],[.14,16,52,232],[.28,14,140,255],[.42,0,214,230],[.55,32,208,96],[.68,240,226,36],[.82,255,136,16],[1,232,14,30]],
  cinematic:  [[0,10,8,74],[.15,44,34,204],[.3,20,118,255],[.45,0,206,226],[.58,40,214,138],[.7,255,214,40],[.84,255,108,20],[1,255,28,52]],
  precision:  [[0,0,40,150],[.16,0,96,255],[.3,0,186,255],[.44,0,232,200],[.57,60,226,90],[.7,255,230,0],[.84,255,130,0],[1,226,0,30]],
  vivid:      [[0,0,20,140],[.15,0,70,255],[.3,0,170,255],[.43,0,240,230],[.56,20,235,70],[.69,255,240,0],[.83,255,110,0],[1,240,0,20]]
};
const AURA_THERMAL_PRESETS = {
  scientific: {palette:"scientific", size:1, sq:0, tail:1, core:1, satellites:1, floor:.55, bloom:0, contour:0, brackets:false, transition:650, scan:"#bfe9ff"},
  cinematic:  {palette:"cinematic",  size:1.08, sq:0, tail:1.25, core:1.1, satellites:1, floor:.7, bloom:.32, contour:.17, brackets:false, transition:900, scan:"#a8d4ff"},
  precision:  {palette:"precision",  size:.86, sq:.8, tail:.55, core:.9, satellites:0, floor:.45, bloom:0, contour:0, brackets:true, transition:520, scan:"#e6fbff"}
};

class AuraThermalField {
  constructor(layer) {
    this.layer = layer;
    this.surface = document.createElement("canvas");
    this.context = this.surface.getContext("2d");
    this.fieldCanvas = document.createElement("canvas");
    this.bloomCanvas = document.createElement("canvas");
    this.states = new Map();     // estado vigente (id → zona normalizada)
    this.stats = {recomputes:0, reuses:0, computeMs:0, drawMs:0, cells:0, lobes:0};
    layer.append(this.surface);
  }

  /* ---------- API pública extra ---------- */
  reveal(duration) { this.revealStart = performance.now(); this.revealDuration = motionAllowed() ? Math.max(200, duration || 900) : 0; this.sig = null; }
  cancelReveal() { this.revealStart = null; this.sig = null; }
  release() {
    for (const c of [this.surface, this.fieldCanvas, this.bloomCanvas]) { c.width = 1; c.height = 1; }
    this.cache = this.sig = this.current = this.from = this.F = this.T = null;
    this.map = undefined; this.changedAt = undefined; this.cancelReveal();
  }

  /* ---------- paint ---------- */
  paint(next, settings, width, height) {
    if (!width || !height) return false;
    const now = performance.now(), cfg = AuraThermalField.config(settings), dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const sw = Math.round(width * dpr), sh = Math.round(height * dpr);
    if (this.surface.width !== sw || this.surface.height !== sh) { this.surface.width = sw; this.surface.height = sh; this.sig = null; }
    // transición entre estados: se parte siempre del estado interpolado actual (sin saltos si se interrumpe)
    const target = AuraThermalField.expand(next.zones, cfg);
    if (this.map !== next.map || this.changedAt === undefined) {
      this.from = this.current ? AuraThermalField.bake(this.current) : new Map();
      this.map = next.map; this.changedAt = now; this.sig = null;
    }
    const dur = motionAllowed() ? cfg.transition : 0;
    const p = dur ? Math.min(1, (now - this.changedAt) / dur) : 1, mix = p * p * (3 - 2 * p);
    const live = AuraThermalField.blend(this.from ?? new Map(), target, mix);
    this.current = mix >= 1 ? target : live;
    if (mix >= 1) this.from = null;
    const revealing = this.revealStart != null;
    const e = revealing ? this.revealProgress(now) : 1;
    if (revealing && e >= 1) this.revealStart = null;
    const lobes = AuraThermalField.flatten(live, cfg);
    this.stats.lobes = lobes.length / 8;
    // ¿mismo campo salvo semejanza (zoom/scroll/paneo)? → solo reubicar la imagen
    let place = this.cache && this.cache.cfgKey === cfg.key ? AuraThermalField.similar(this.cache.lobes, lobes) : null;
    const animating = mix < 1 || revealing;
    const clip = this.cache?.clip;
    if (place && clip && (clip.left * place.s + place.tx > 0 || clip.top * place.s + place.ty > 0
      || clip.right * place.s + place.tx < width || clip.bottom * place.s + place.ty < height)) place = null;
    if (!place) { this.compute(lobes, cfg, width, height); place = {s: 1, tx: 0, ty: 0}; this.stats.recomputes++; } else this.stats.reuses++;
    const sig = [sw, sh, cfg.key, place.s.toFixed(4), place.tx.toFixed(2), place.ty.toFixed(2), this.cache.id].join("|");
    this.layer.style.filter = `saturate(${settings.saturation ?? 107}%)`;
    if (!animating && sig === this.sig) return false;
    this.sig = sig;
    const t0 = performance.now();
    this.draw(place, cfg, dpr, sw, sh, e, revealing, live);
    this.stats.drawMs = performance.now() - t0;
    return animating;
  }

  revealProgress(now) {
    if (!this.revealDuration) return 1;
    const x = Math.min(1, (now - this.revealStart) / this.revealDuration);
    return x >= 1 ? 1 : AuraThermalField.ease(x);
  }
  static ease(x) { // cubic-bezier(.35,.04,.4,1), la misma curva del barrido del Studio
    const bx = t => 3 * (1 - t) * (1 - t) * t * .35 + 3 * (1 - t) * t * t * .4 + t * t * t;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 18; i++) { t = (lo + hi) / 2; if (bx(t) < x) lo = t; else hi = t; }
    return 3 * (1 - t) * (1 - t) * t * .04 + 3 * (1 - t) * t * t + t * t * t;
  }

  /* ---------- configuración ---------- */
  static config(s) {
    const base = AURA_THERMAL_PRESETS[s.thermalPreset] ?? AURA_THERMAL_PRESETS.scientific, o = s.thermal ?? {};
    const c = {...base, ...o};
    c.level = (s.level ?? 100) / 100; c.opacity = (s.opacity ?? 76) / 100;
    c.soft = s.softness ?? 62; c.spread = (s.spread ?? 118) / 118;
    c.key = [c.palette, c.size, c.sq, c.tail, c.core, c.satellites, c.floor, c.bloom, c.contour, c.brackets, c.level, c.opacity, c.soft, c.spread].join(",");
    return c;
  }

  /* ---------- zonas → lóbulos normalizados (relativos al elemento) ---------- */
  static hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
  static rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  static expand(zones, cfg) {
    const out = new Map();
    for (const [id, a] of zones) {
      const [x, y, rx, ry, I] = a, ex = a[5] ?? {};
      const box = ex.box ?? [x - rx / 2, y - ry / 2, x + rx / 2, y + ry / 2];
      const bw = Math.max(1, box[2] - box[0]), bh = Math.max(1, box[3] - box[1]);
      const ax = ex.ax ?? .5, ay = ex.ay ?? .5, zw = ex.zw ?? rx / bw, zh = ex.zh ?? ry / bh;
      out.set(id, {id, target: ex.target ?? id, box, I, group: ex.group, lobes: AuraThermalField.lobes(id, ex.shape ?? "organic", ex.foci, bw / bh, ax, ay, zw, zh, cfg)});
    }
    // agrupaciones: lóbulos puente entre zonas del mismo grupo (fusión natural)
    const groups = new Map();
    for (const z of out.values()) if (z.group) (groups.get(z.group) ?? groups.set(z.group, []).get(z.group)).push(z);
    for (const list of groups.values()) {
      list.sort((p, q) => p.box[1] - q.box[1] || p.box[0] - q.box[0]);
      for (let i = 0; i < list.length - 1; i++) {
        const A = list[i], B = list[i + 1], aw = A.box[2] - A.box[0], ah = A.box[3] - A.box[1];
        const mx = (A.box[0] + A.box[2] + B.box[0] + B.box[2]) / 4, my = (A.box[1] + A.box[3] + B.box[1] + B.box[3]) / 4;
        const dx = Math.abs((B.box[0] + B.box[2]) / 2 - (A.box[0] + A.box[2]) / 2), dy = Math.abs((B.box[1] + B.box[3]) / 2 - (A.box[1] + A.box[3]) / 2);
        A.lobes.push({u: (mx - A.box[0]) / aw, v: (my - A.box[1]) / ah, sx: Math.max(.3, dx / aw * .6 + .35), sy: Math.max(.3, dy / ah * .6 + .35), rot: 0, wt: .5 * Math.min(A.I, B.I) / Math.max(A.I, .01), sq: 0});
      }
    }
    return out;
  }
  static lobes(id, shape, foci, aspect, ax, ay, zw, zh, cfg) {
    const rnd = AuraThermalField.rng(AuraThermalField.hash(id)), L = [], hx = zw * .56 * cfg.size, hy = zh * .56 * cfg.size;
    const push = (u, v, sx, sy, rot, wt, sq = cfg.sq) => L.push({u, v, sx, sy, rot, wt, sq});
    if (Array.isArray(foci) && foci.length) {
      for (const f of foci) { const k = f.intensity ?? 1, fw = (f.width ?? .5) * zw, fh = (f.height ?? .5) * zh;
        const r = f.rot ?? 0; push(f.x, f.y, fw * .5 * cfg.size, fh * .5 * cfg.size, r, .72 * k); push(f.x, f.y, fw * .21 * cfg.size, fh * .21 * cfg.size, r, .28 * k * cfg.core); }
      return L;
    }
    if (shape === "organic" && aspect > 3.2) shape = "band";
    if (shape === "band") {
      const n = Math.max(2, Math.min(7, Math.round(aspect * zw / 1.6)));
      for (let i = 0; i < n; i++) { const f = (i + .5) / n, u = .5 + (f - .5) * zw, g = Math.exp(-(((f - ax) / .42) ** 2)), noise = .72 + .28 * rnd();
        push(u, ay + (rnd() - .5) * .08, (zw / n) * 1.12 * cfg.size, hy * 1.2, 0, .5 * g * noise, Math.max(cfg.sq, .35)); }
      push(ax, ay, hx * .14, hy * .5, 0, .34 * cfg.core, Math.max(cfg.sq, .35));
      return L;
    }
    if (shape === "rect") { push(ax, ay, zw * .5 * cfg.size, zh * .5 * cfg.size, 0, .74, 1); push(ax, ay, zw * .26 * cfg.size, zh * .26 * cfg.size, 0, .28 * cfg.core, 1); return L; }
    push(ax, ay, hx, hy, 0, .68, shape === "ellipse" ? 0 : cfg.sq);
    push(ax, ay, hx * .42, hy * .42, 0, .27 * cfg.core, shape === "ellipse" ? 0 : cfg.sq);
    if (shape !== "ellipse" && cfg.satellites) {
      const n = 2 + (rnd() < .5 ? 1 : 0);
      for (let i = 0; i < n; i++) { const ang = rnd() * 6.283, d = .28 + .22 * rnd(), k = .5 + .25 * rnd();
        push(ax + Math.cos(ang) * d * zw * .5, ay + Math.sin(ang) * d * zh * .5, hx * k * (.8 + .5 * rnd()), hy * k * (.8 + .5 * rnd()), (rnd() - .5) * .9, .12 + .09 * rnd(), 0); }
    }
    return L;
  }

  /* ---------- interpolación entre estados (en el espacio del elemento) ---------- */
  static blend(from, to, mix) {
    if (mix >= 1 || !from.size) return mix >= 1 ? to : AuraThermalField.fade(to, mix);
    const out = new Map(), L = (a, b, m) => a + (b - a) * m;
    for (const id of new Set([...from.keys(), ...to.keys()])) {
      const a = from.get(id), b = to.get(id);
      if (a && !b) { out.set(id, {...a, I: a.I, fade: 1 - mix, lobes: a.lobes}); continue; }
      if (!a && b) { out.set(id, {...b, fade: mix}); continue; }
      const sameTarget = a.target === b.target, n = Math.max(a.lobes.length, b.lobes.length), lobes = [];
      for (let i = 0; i < n; i++) {
        const p = a.lobes[i] ?? {...a.lobes[0], wt: 0}, q = b.lobes[i] ?? {...b.lobes[0], wt: 0};
        lobes.push({u: L(p.u, q.u, mix), v: L(p.v, q.v, mix), sx: L(p.sx, q.sx, mix), sy: L(p.sy, q.sy, mix), rot: L(p.rot, q.rot, mix), wt: L(p.wt, q.wt, mix), sq: L(p.sq, q.sq, mix)});
      }
      const box = sameTarget ? b.box : b.box.map((v, k) => L(a.box[k], v, mix));
      out.set(id, {id, target: b.target, box, I: L(a.I, b.I, mix), group: b.group, lobes, fade: 1});
    }
    return out;
  }
  static bake(map) { const o = new Map(); for (const [k, z] of map) o.set(k, {...z, I: z.I * (z.fade ?? 1), fade: 1}); return o; }
  static fade(map, m) { const o = new Map(); for (const [k, z] of map) o.set(k, {...z, fade: m}); return o; }

  /* ---------- lóbulos → arreglo plano en coordenadas del lienzo ---------- */
  static flatten(states, cfg) {
    const a = [];
    for (const z of states.values()) {
      const bw = z.box[2] - z.box[0], bh = z.box[3] - z.box[1], k = z.I * (z.fade ?? 1) * cfg.level;
      for (const l of z.lobes) {
        const hx = Math.max(8, l.sx * bw * cfg.spread), hy = Math.max(8, l.sy * bh * cfg.spread);
        a.push(z.box[0] + l.u * bw, z.box[1] + l.v * bh, hx, hy, l.rot, l.wt * k, l.sq, 0);
      }
    }
    return Float32Array.from(a);
  }
  /* semejanza: ¿los lóbulos actuales son los del caché con escala s y traslación? (zoom/scroll/paneo) */
  static similar(base, now) {
    if (base.length !== now.length) return null;
    if (!base.length) return {s:1, tx:0, ty:0};
    let s = null;
    for (let i = 0; i < base.length; i += 8) if (base[i + 2] > 0) { s = now[i + 2] / base[i + 2]; break; }
    if (!s || !isFinite(s) || s <= 0) return null;
    const tx = now[0] - s * base[0], ty = now[1] - s * base[1], tol = Math.max(.9, .002 * s * Math.max(base[2], base[3]));
    for (let i = 0; i < base.length; i += 8) {
      if (Math.abs(now[i] - (s * base[i] + tx)) > tol || Math.abs(now[i + 1] - (s * base[i + 1] + ty)) > tol
        || Math.abs(now[i + 2] - s * base[i + 2]) > tol || Math.abs(now[i + 3] - s * base[i + 3]) > tol
        || Math.abs(now[i + 4] - base[i + 4]) > 1e-4 || Math.abs(now[i + 5] - base[i + 5]) > 1e-4 || Math.abs(now[i + 6] - base[i + 6]) > 1e-4) return null;
    }
    return {s, tx, ty};
  }

  /* ---------- campo escalar común → imagen cromática ---------- */
  static profile(soft, tail) { // perfil radial g(r): núcleo gaussiano + cola exponencial, tapering suave a r=2.7
    const key = soft + "|" + tail, c = (AuraThermalField.profiles ??= new Map());
    if (c.has(key)) return c.get(key);
    const N = 1024, p = new Float32Array(N + 1), a = 3.1 - soft * .0165, tl = .2 * tail * (.5 + soft / 124);
    for (let i = 0; i <= N; i++) { const r = i / N * 2.7, tp = r < 1.9 ? 1 : Math.max(0, 1 - (r - 1.9) / .8) ** 2;
      p[i] = (Math.exp(-a * r * r) * (1 - tl) + tl * Math.exp(-1.7 * r)) * tp; }
    c.set(key, p); return p;
  }
  static palette(name) {
    const c = (AuraThermalField.palettes ??= {});
    if (c[name]) return c[name];
    const st = AURA_THERMAL_STOPS[name] ?? AURA_THERMAL_STOPS.scientific, lut = new Uint8ClampedArray(1024 * 3);
    for (let i = 0; i < 1024; i++) { const t = i / 1023, k = Math.max(1, st.findIndex(s => s[0] >= t)), [m0, ...a] = st[k - 1], [m1, ...b] = st[k], u = (t - m0) / (m1 - m0);
      for (let j = 0; j < 3; j++) lut[i * 3 + j] = a[j] + (b[j] - a[j]) * u; }
    return c[name] = lut;
  }
  compute(lobes, cfg, width, height) {
    const t0 = performance.now();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < lobes.length; i += 8) {
      if (lobes[i + 5] <= .003) continue;
      const r = Math.max(lobes[i + 2], lobes[i + 3]) * 2.7;
      x0 = Math.min(x0, lobes[i] - r); x1 = Math.max(x1, lobes[i] + r); y0 = Math.min(y0, lobes[i + 1] - r); y1 = Math.max(y1, lobes[i + 1] + r);
    }
    this.cacheId = (this.cacheId ?? 0) + 1;
    // On long pages, keep a padded viewport tile instead of one document-sized raster.
    const clip = isFinite(x0) && Math.max(x1 - x0, y1 - y0) > 6400
      ? {left:-width, top:-height, right:width*2, bottom:height*2} : null;
    if (clip) {
      x0 = Math.max(x0, clip.left); y0 = Math.max(y0, clip.top);
      x1 = Math.min(x1, clip.right); y1 = Math.min(y1, clip.bottom);
    }
    if (!isFinite(x0) || x1 <= x0 || y1 <= y0) { this.cache = {lobes: Float32Array.from(lobes), cfgKey: cfg.key, empty: true, id: this.cacheId, clip}; this.fieldCanvas.width = 1; this.fieldCanvas.height = 1; return; }
    const long = Math.max(x1 - x0, y1 - y0), cs = Math.min(10, Math.max(2.5, long / 640));
    const fw = Math.max(2, Math.ceil((x1 - x0) / cs)), fh = Math.max(2, Math.ceil((y1 - y0) / cs));
    const n = fw * fh;
    if (!this.F || this.F.length < n) { this.F = new Float32Array(n); this.T = new Float32Array(n); }
    const F = this.F, T = this.T; F.fill(0, 0, n);
    const prof = AuraThermalField.profile(cfg.soft, cfg.tail), K = 1024 / 2.7;
    for (let i = 0; i < lobes.length; i += 8) {
      const cx = lobes[i], cy = lobes[i + 1], hx = lobes[i + 2], hy = lobes[i + 3], rot = lobes[i + 4], wt = lobes[i + 5], sq = lobes[i + 6];
      if (wt <= .003) continue;
      const c = Math.cos(rot), s = Math.sin(rot), R = Math.max(hx, hy) * 2.7;
      const ix0 = Math.max(0, Math.floor((cx - R - x0) / cs)), ix1 = Math.min(fw - 1, Math.ceil((cx + R - x0) / cs));
      const iy0 = Math.max(0, Math.floor((cy - R - y0) / cs)), iy1 = Math.min(fh - 1, Math.ceil((cy + R - y0) / cs));
      for (let iy = iy0; iy <= iy1; iy++) {
        const dy = y0 + (iy + .5) * cs - cy; let o = iy * fw;
        for (let ix = ix0; ix <= ix1; ix++) {
          const dx = x0 + (ix + .5) * cs - cx, u = (dx * c + dy * s) / hx, v = (-dx * s + dy * c) / hy;
          let r = Math.sqrt(u * u + v * v);
          if (sq > 0) { const u2 = u * u, v2 = v * v, r4 = Math.sqrt(Math.sqrt(u2 * u2 + v2 * v2)); r += (r4 - r) * sq; }
          if (r < 2.7) F[o + ix] += wt * prof[(r * K) | 0];
        }
      }
    }
    // tone-map con rodilla suave (sin renormalizar por estado): lineal hasta .85, saturación suave después
    for (let i = 0; i < n; i++) { const s = F[i], k = s < .85 ? s : .85 + .15 * (1 - Math.exp(-(s - .85) / .15)); T[i] = Math.min(1, 1.06 * Math.pow(k, .82)); } // curva fija y monótona: no depende del estado
    const fc = this.fieldCanvas; if (fc.width !== fw || fc.height !== fh) { fc.width = fw; fc.height = fh; }
    const fx = fc.getContext("2d"), img = fx.createImageData(fw, fh), d = img.data, pal = AuraThermalField.palette(cfg.palette);
    const fl = cfg.floor, alpha = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const t = i / 1023, sm = (a, b, x) => { const q = Math.min(1, Math.max(0, (x - a) / (b - a))); return q * q * (3 - 2 * q); };
      alpha[i] = .92 * sm(.012, .2, t) * (fl + (1 - fl) * sm(.15, .75, t)); }
    const op = cfg.opacity, ct = cfg.contour;
    for (let iy = 0, i = 0; iy < fh; iy++) for (let ix = 0; ix < fw; ix++, i++) {
      const t = Math.min(1, T[i]), k = (t * 1023) | 0, p = k * 3, j = i * 4;
      let r = pal[p], g = pal[p + 1], b = pal[p + 2], a = alpha[k] * op;
      if (ct && t > .05) { // isolíneas técnicas finas (cada .125 de intensidad), ancho constante en píxeles
        const gx = (T[Math.min(fw - 1, ix + 1) + iy * fw] - T[Math.max(0, ix - 1) + iy * fw]) * .5, gy = (T[ix + Math.min(fh - 1, iy + 1) * fw] - T[ix + Math.max(0, iy - 1) * fw]) * .5;
        const grad = Math.hypot(gx, gy) + 1e-4, f = (t * 8) % 1, dist = Math.min(f, 1 - f) / grad;
        const line = Math.max(0, 1 - dist / 1.0) * ct * Math.min(1, grad * 60);
        r += (255 - r) * line * .55; g += (255 - g) * line * .55; b += (255 - b) * line * .55; a = Math.min(1, a + line * .5 * op);
      }
      d[j] = r; d[j + 1] = g; d[j + 2] = b; d[j + 3] = a * 255;
    }
    fx.putImageData(img, 0, 0);
    if (cfg.bloom) { // brillo suave: copia a media resolución desenfocada (solo al recalcular)
      const bc = this.bloomCanvas, bw = Math.max(2, fw >> 1), bh = Math.max(2, fh >> 1); bc.width = bw; bc.height = bh;
      const bx = bc.getContext("2d"); if ("filter" in bx) bx.filter = "blur(1.6px)"; bx.drawImage(fc, 0, 0, bw, bh);
    }
    this.cache = {lobes: Float32Array.from(lobes), cfgKey: cfg.key, id: this.cacheId, x0, y0, w: fw * cs, h: fh * cs, boxes: null, clip};
    this.stats.computeMs = performance.now() - t0; this.stats.cells = n;
  }

  /* ---------- dibujo: reubica el campo cacheado, aplica el barrido y marcas ---------- */
  draw(place, cfg, dpr, sw, sh, e, revealing, states) {
    const ctx = this.context, c = this.cache, W = sw / dpr, H = sh / dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, sw, sh); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!c.empty) {
      const x = place.s * c.x0 + place.tx, y = place.s * c.y0 + place.ty, w = place.s * c.w, h = place.s * c.h;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.globalAlpha = revealing ? .86 + .14 * Math.min(1, Math.max(0, (e - .7) / .3)) : 1;
      ctx.drawImage(this.fieldCanvas, x, y, w, h);
      if (cfg.bloom && this.bloomCanvas.width > 1) { ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = cfg.bloom * cfg.opacity; ctx.drawImage(this.bloomCanvas, x, y, w, h); ctx.globalCompositeOperation = "source-over"; }
      ctx.globalAlpha = 1;
    }
    if (cfg.brackets) this.brackets(ctx, states, cfg);
    if (revealing) { // revelación: el campo aparece detrás de la línea de escaneo
      const y = (-.02 + 1.03 * e) * H, edge = Math.max(90, H * .2);
      ctx.globalCompositeOperation = "destination-in";
      const g = ctx.createLinearGradient(0, y - edge, 0, y); g.addColorStop(0, "#000"); g.addColorStop(1, "#0000");
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, y); ctx.globalCompositeOperation = "source-over";
      const raw = this.revealDuration ? Math.min(1, (performance.now() - this.revealStart) / this.revealDuration) : 1;
      const op = Math.min(1, raw / .16) * (1 - Math.max(0, (raw - .88) / .12)) * .9;
      const glow = ctx.createLinearGradient(0, y - 34, 0, y); glow.addColorStop(0, "#0000"); glow.addColorStop(1, cfg.scan + "38");
      ctx.globalAlpha = op; ctx.fillStyle = glow; ctx.fillRect(0, y - 34, W, 34);
      const ln = ctx.createLinearGradient(0, 0, W, 0); ln.addColorStop(0, cfg.scan + "00"); ln.addColorStop(.5, "#ffffff"); ln.addColorStop(1, cfg.scan + "00");
      ctx.fillStyle = ln; ctx.shadowColor = cfg.scan; ctx.shadowBlur = 10; ctx.fillRect(0, y - 1, W, 2); ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
  }
  brackets(ctx, states, cfg) { // Precision: esquinas finas sobre los elementos comerciales vinculados
    ctx.save(); ctx.lineWidth = 1; ctx.strokeStyle = "#e8f6ffcc"; ctx.globalAlpha = .75;
    for (const z of states.values()) {
      if ((z.fade ?? 1) < .5 || !z.box) continue;
      const [l, t, r, b] = z.box, k = Math.min(9, (r - l) / 4, (b - t) / 3);
      if (k < 3) continue;
      ctx.beginPath();
      for (const [x, y, dx, dy] of [[l, t, 1, 1], [r, t, -1, 1], [l, b, 1, -1], [r, b, -1, -1]]) { ctx.moveTo(x + dx * k, y + .5 * dy); ctx.lineTo(x + .5 * dx, y + .5 * dy); ctx.lineTo(x + .5 * dx, y + dy * k); }
      ctx.stroke();
    }
    ctx.restore();
  }
}
