"use strict";
/* AURA PEN · espacio de coordenadas, renderizado y cursor.
   AuraPenSpace    pantalla ⇄ ficha, medido sobre la geometría REAL del iframe (la cámara ya está aplicada: nunca se aplica dos veces)
   AuraPenBackdrop luminancia del fondo para elegir multiply/screen en el resaltador
   AuraPenRenderer capas: consolidada · resaltador (multiply/screen) · viva, vectorial y proyectada solo al viewport
   AuraPenCursor   cursor audiovisual con onda táctil */

class AuraPenSpace {
  constructor({ canvas, frame, comparison, imageMode, engine }) { Object.assign(this, { canvas, frame, comparison, imageMode, engine }); this.cache = new Map(); }
  /* Contexto lógico de la tinta: episodio · escena · lado visible. */
  context() {
    const { imageMode, engine } = this;
    if (imageMode.active && imageMode.scene) {
      const scene = imageMode.scene;
      return { episode: String(imageMode.kind ?? imageMode.project.name ?? "imagen"), scene: String(scene.id), side: Math.min(imageMode.project.side ?? 0, scene.sides.length - 1), mode: "image" };
    }
    if (engine.episode) return { episode: "html:" + engine.episode.id, scene: "html", side: engine.index > 0 ? 1 : 0, mode: "html" };
    return null;
  }
  get box() {
    const rect = this.canvas.getBoundingClientRect();
    const k = rect.width / Math.max(1, this.canvas.offsetWidth) || 1;
    return { left: rect.left, top: rect.top, k, w: this.canvas.offsetWidth, h: this.canvas.offsetHeight, width: rect.width, height: rect.height };
  }
  /* Geometría de un iframe: px locales del overlay por px CSS de la ficha, origen y desplazamiento interno. */
  measure(frame, box = this.box) {
    const rect = frame.getBoundingClientRect(), win = frame.contentWindow;
    const W = Math.max(1, frame.offsetWidth);
    const s = rect.width / W / box.k;
    const left = (rect.left - box.left) / box.k, top = (rect.top - box.top) / box.k;
    const sx = win?.scrollX ?? 0, sy = win?.scrollY ?? 0;
    return { frame, W, s, left, top, sx, sy, A: W * s, bx: left - sx * s, by: top - sy * s, key: [s.toFixed(4), (left - sx * s).toFixed(2), (top - sy * s).toFixed(2), W].join("|") };
  }
  /* Qué iframes están a la vista: [{side, m}] */
  frames(box = this.box) {
    const ctx = this.context();
    if (!ctx) return [];
    const cmp = this.comparison;
    if (cmp?.active && cmp.frames?.every(Boolean)) {
      const split = this.splitFraction();
      return cmp.frames.map((frame, side) => ({ side, frame, m: this.measure(frame, box), clip: cmp.isReveal ? cmp.penClip(side) : cmp.mode === "split" ? (side === 0 ? [0, split] : [split, 1]) : [0, 1], visible: cmp.mode === "split" || cmp.isReveal || (cmp.mode === "original") === (side === 0) }));
    }
    return [{ side: ctx.side, frame: this.frame, m: this.measure(this.frame, box), clip: [0, 1], visible: true }];
  }
  splitFraction() {
    const value = parseFloat(this.comparison?.element.style.getPropertyValue("--split"));
    return Number.isFinite(value) ? penClamp(value / 100, 0, 1) : 1;
  }
  local(clientX, clientY, box = this.box) { return { x: (clientX - box.left) / box.k, y: (clientY - box.top) / box.k }; }
  /* local → punto normalizado (X en ancho de ficha; Y en unidades de ancho: estable aunque cambie la altura). */
  toContent(x, y, m) { return [((x - m.left) / m.s + m.sx) / m.W, ((y - m.top) / m.s + m.sy) / m.W]; }
  toLocal(nx, ny, m) { return [nx * m.A + m.bx, ny * m.A + m.by]; }
  /* Rectángulos (px locales) de regiones comerciales: Image Mode, Figma/DOM (data-aura-role) y bloques semánticos. */
  commercialRects(m, box = this.box) {
    const doc = m.frame.contentDocument;
    if (!doc) return [];
    const key = doc.documentElement.getAttribute("data-pen-rev") ?? "0";
    const stamp = key + "|" + (doc.body?.childElementCount ?? 0) + "|" + m.W;
    let entry = this.cache.get(m.frame);
    if (!entry || entry.stamp !== stamp || performance.now() - entry.at > 2500) {
      const nodes = [...doc.querySelectorAll("[data-aura-image-region],[data-aura-role],img,button,h1,h2,h3,[class*=price i],[class*=Price]")];
      const list = [];
      for (const node of nodes) {
        const r = node.getBoundingClientRect();
        if (r.width < 14 || r.height < 8 || r.width > m.W * 1.02 && r.height > m.frame.offsetHeight * .8) continue;
        list.push({ x: r.left + (doc.defaultView?.scrollX ?? 0), y: r.top + (doc.defaultView?.scrollY ?? 0), w: r.width, h: r.height });
      }
      entry = { stamp, at: performance.now(), list };
      this.cache.set(m.frame, entry);
    }
    return entry.list.map(r => ({ l: m.left + (r.x - m.sx) * m.s, t: m.top + (r.y - m.sy) * m.s, r: m.left + (r.x + r.w - m.sx) * m.s, b: m.top + (r.y + r.h - m.sy) * m.s }));
  }
}

const AuraPenBackdrop = {
  samples: new WeakMap(),
  luminance(frame, m, x, y) {
    try {
      const doc = frame.contentDocument, view = doc?.defaultView;
      if (!doc) return .9;
      const cx = (x - m.left) / m.s, cy = (y - m.top) / m.s;
      let node = doc.elementFromPoint(cx, cy);
      for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
        if (node.localName === "img" && node.complete && node.naturalWidth) {
          const value = this.imageLuminance(node, (cx - node.getBoundingClientRect().left) / Math.max(1, node.getBoundingClientRect().width), (cy - node.getBoundingClientRect().top) / Math.max(1, node.getBoundingClientRect().height));
          if (value !== null) return value;
        }
        const color = view.getComputedStyle(node).backgroundColor.match(/[\d.]+/g);
        if (color && (color[3] === undefined || +color[3] > .6)) return (.2126 * color[0] + .7152 * color[1] + .0722 * color[2]) / 255;
      }
    } catch { /* sin muestreo: se asume ficha clara */ }
    return .9;
  },
  imageLuminance(image, u, v) {
    let sample = this.samples.get(image);
    if (!sample) {
      const canvas = document.createElement("canvas"); canvas.width = 40; canvas.height = Math.max(8, Math.round(40 * image.naturalHeight / image.naturalWidth));
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      try { ctx.drawImage(image, 0, 0, canvas.width, canvas.height); sample = { ctx, w: canvas.width, h: canvas.height, ok: true }; } catch { sample = { ok: false }; }
      this.samples.set(image, sample);
    }
    if (!sample.ok) return null;
    const px = penClamp(Math.round(u * sample.w), 1, sample.w - 2), py = penClamp(Math.round(v * sample.h), 1, sample.h - 2);
    const data = sample.ctx.getImageData(px - 1, py - 1, 3, 3).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
    return sum / (data.length / 4) / 255;
  },
  blendFor(luma) { return luma < .42 ? "screen" : "multiply"; }
};

class AuraPenRenderer {
  constructor(layer, space, store, prefs) {
    Object.assign(this, { layer, space, store, prefs });
    this.layers = {};
    for (const name of ["cons", "hlM", "hlS", "live"]) {
      const canvas = document.createElement("canvas");
      canvas.className = "pen-canvas pen-" + name; canvas.setAttribute("aria-hidden", "true");
      layer.append(canvas);
      this.layers[name] = { name, canvas, ctx: canvas.getContext("2d"), dirty: true, empty: true };
    }
    this.layers.hlM.canvas.style.mixBlendMode = "multiply";
    this.layers.hlS.canvas.style.mixBlendMode = "screen";
    this.signature = ""; this.px = 1; this.sideAlpha = [1, 1]; this.sideFrom = [1, 1]; this.sideTarget = [1, 1]; this.sideAt = 0;
    this.stats = { frames: [], strokes: 0 };
  }
  resize(box) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let pxW = Math.round(box.width * dpr), pxH = Math.round(box.height * dpr);
    const cap = Math.min(1, 4096 / Math.max(pxW, pxH));      // límite de memoria: nunca un canvas gigante
    pxW = Math.round(pxW * cap); pxH = Math.round(pxH * cap);
    this.px = pxW / Math.max(1, box.w);
    for (const layer of Object.values(this.layers)) {
      if (layer.canvas.width !== pxW || layer.canvas.height !== pxH) { layer.canvas.width = pxW; layer.canvas.height = pxH; layer.dirty = true; }
    }
    this.size = { w: box.w, h: box.h, width: box.width }; this.dpr = window.devicePixelRatio || 1;
  }
  invalidate() { for (const layer of Object.values(this.layers)) if (layer.name !== "live") layer.dirty = true; this.signature = ""; }
  /* Lado visible: desvanece (300–400 ms) la tinta del lado que deja de verse; no se destruye. */
  setSide(side, now, instant) {
    const target = side === "both" ? [1, 1] : [side === 0 ? 1 : 0, side === 1 ? 1 : 0];
    if (target[0] === this.sideTarget[0] && target[1] === this.sideTarget[1]) return;
    this.sideFrom = this.sideAlpha.slice(); this.sideTarget = target; this.sideAt = instant || penReduced() ? -1e9 : now;
  }
  advanceSides(now) {
    const t = penClamp((now - this.sideAt) / 360, 0, 1), e = penEase.outQuad(t);
    const next = this.sideFrom.map((from, i) => penLerp(from, this.sideTarget[i], e));
    const changed = next.some((v, i) => Math.abs(v - this.sideAlpha[i]) > .001);
    this.sideAlpha = next;
    return changed || t < 1;
  }
  strokeAlpha(stroke, now, frameInfo) {
    let alpha = stroke.opacity;
    if (stroke.life === "ephemeral") {
      const T = (this.prefs.fade ?? 2.4) * 1000, age = now - (stroke.t1 || stroke.born);
      if (age <= T * .55) alpha *= 1;
      else alpha *= 1 - penEase.outQuad(penClamp((age - T * .55) / (T * .45), 0, 1));
    }
    if (stroke.removing) alpha *= 1 - penClamp((now - stroke.removing) / 140, 0, 1);
    return alpha * (this.sideAlpha[stroke.side] ?? 1);
  }
  /* Dibuja la tinta consolidada de la escena actual. Devuelve true si hay animación pendiente. */
  draw(frames, ctxInfo, now, strokes, hidden) {
    const box = this.space.box, dpr = window.devicePixelRatio || 1;
    if (!this.size || this.size.w !== box.w || this.size.h !== box.h || this.dpr !== dpr || Math.abs(this.size.width - box.width) > .5) this.resize(box);
    const byFrame = new Map(frames.map(info => [info.side, info]));
    const signature = frames.map(info => info.side + ":" + info.m.key + ":" + info.clip.join(",") + info.visible).join(";") + "|" + this.sideAlpha.map(v => v.toFixed(3)) + "|" + strokes.length + "|" + this.prefs.fade + "|" + (hidden ? 1 : 0);
    let animating = false;
    for (const stroke of strokes) if (stroke.life === "ephemeral" || stroke.removing || stroke.morphing) { animating = true; break; }
    if (!animating && signature === this.signature && !this.layers.cons.dirty) return false;
    this.signature = signature;
    const { cons, hlM, hlS } = this.layers;
    for (const layer of [cons, hlM, hlS]) { layer.ctx.setTransform(1, 0, 0, 1, 0, 0); layer.ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height); layer.ctx.setTransform(this.px, 0, 0, this.px, 0, 0); }
    let drawn = 0;
    if (!hidden) for (const stroke of strokes) {
      const info = byFrame.get(stroke.side) ?? frames[0];
      if (!info) continue;
      const alpha = this.strokeAlpha(stroke, now);
      if (alpha <= .002) continue;
      const target = stroke.blend === "multiply" ? hlM : stroke.blend === "screen" ? hlS : cons;
      this.paint(target.ctx, stroke, info, alpha);
      drawn++;
    }
    for (const layer of [cons, hlM, hlS]) { layer.dirty = false; layer.empty = drawn === 0; }
    this.stats.strokes = drawn;
    return animating || this.sideAlpha.some((v, i) => Math.abs(v - this.sideTarget[i]) > .001);
  }
  paint(ctx, stroke, info, alpha) {
    const m = info.m, size = stroke.policy === "content" ? stroke.size * m.s / (stroke.s0 || 1) : stroke.size;
    const cache = stroke.cache;
    if (!cache || Math.abs(cache.A - m.A) > .004 * m.A + .01 || Math.abs(cache.size - size) > .01 || cache.rev !== stroke.rev) {
      const options = AuraPenStroke.options(this.prefs, stroke.tip, size / 1, 1, { last: true, real: stroke.real });
      options.size = Math.max(.6, size);
      options.start.taper = stroke.tip === "highlighter" ? size * .12 : size * (stroke.taperStart ?? this.prefs.taperStart);
      options.end.taper = size * (stroke.tip === "highlighter" ? AuraPenTips.highlighter.taperEnd : (stroke.taperEnd ?? this.prefs.taperEnd));
      if (stroke.shape) { options.simulatePressure = false; options.thinning = Math.min(options.thinning, .25); }
      const poly = AuraPenStroke.outline(stroke.pts, m.A, 0, 0, options);
      stroke.cache = { A: m.A, size, rev: stroke.rev, path: AuraPenStroke.path(poly), poly };
    }
    const bounds = stroke.cache.poly;
    if (!bounds?.length) return;
    ctx.save();
    if (info.clip[0] > 0 || info.clip[1] < 1 || info.clip[2] > 0 || info.clip[3] < 1) {
      const box = this.space.box, y0 = info.clip[2] ?? 0, y1 = info.clip[3] ?? 1; ctx.beginPath(); ctx.rect(info.clip[0] * box.w, y0 * box.h, (info.clip[1] - info.clip[0]) * box.w, (y1 - y0) * box.h); ctx.clip();
    }
    ctx.translate(m.bx, m.by);
    ctx.globalAlpha = penClamp(alpha, 0, 1);
    ctx.fillStyle = stroke.color;
    ctx.fill(stroke.cache.path);
    ctx.restore();
  }
  /* Trazo en curso (capa viva), con puntos predichos solo para la vista. */
  drawLive(stroke, info, predicted, now) {
    const live = this.layers.live, ctx = live.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, live.canvas.width, live.canvas.height);
    live.empty = !stroke;
    if (!stroke) return;
    const m = info.m, size = stroke.policy === "content" ? stroke.size * m.s / (stroke.s0 || 1) : stroke.size;
    const options = AuraPenStroke.options(this.prefs, stroke.tip, size, 1, { last: false, real: stroke.real });
    options.start.taper = stroke.tip === "highlighter" ? size * .12 : size * this.prefs.taperStart;
    options.end.taper = 0;
    const pts = predicted?.length ? stroke.pts.concat(predicted) : stroke.pts;
    const poly = AuraPenStroke.outline(pts, m.A, 0, 0, options);
    live.canvas.style.mixBlendMode = stroke.blend === "normal" ? "normal" : stroke.blend;
    ctx.setTransform(this.px, 0, 0, this.px, 0, 0); ctx.translate(m.bx, m.by);
    ctx.globalAlpha = stroke.opacity; ctx.fillStyle = stroke.color; ctx.fill(AuraPenStroke.path(poly));
  }
  recordFrame(ms) { const f = this.stats.frames; f.push(ms); if (f.length > 600) f.shift(); }
  perf() {
    const sorted = this.stats.frames.slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const at = q => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
    return { frames: sorted.length, median: +at(.5).toFixed(3), p95: +at(.95).toFixed(3), max: +sorted.at(-1).toFixed(3), strokes: this.stats.strokes };
  }
}

class AuraPenCursor {
  constructor(layer) {
    this.layer = layer;
    this.el = document.createElement("div");
    this.el.className = "pen-cursor"; this.el.setAttribute("aria-hidden", "true"); this.el.dataset.state = "nav"; this.el.hidden = true;
    this.el.innerHTML = '<i class="pen-size"></i><i class="pen-dot"></i>';
    this.real = Object.assign(document.createElement("i"), { className: "pen-real" }); this.real.dataset.penPrivate = ""; this.real.hidden = true;
    this.rope = Object.assign(document.createElement("i"), { className: "pen-rope" }); this.rope.dataset.penPrivate = ""; this.rope.hidden = true;
    layer.append(this.rope, this.real, this.el);
    this.size = this.el.querySelector(".pen-size");
    this.shown = false;
  }
  state(name) { if (this.el.dataset.state !== name) this.el.dataset.state = name; }
  color(color) { this.el.style.setProperty("--pen-ink", color); }
  diameter(px) { this.size.style.width = this.size.style.height = Math.max(4, px) + "px"; }
  move(x, y) { this.el.style.transform = `translate3d(${x}px,${y}px,0)`; if (!this.shown) { this.el.hidden = false; this.shown = true; } }
  showReal(x, y, on) { this.real.hidden = !on; if (on) this.real.style.transform = `translate3d(${x}px,${y}px,0)`; }
  showRope(x, y, radius, on) { this.rope.hidden = !on || radius <= 0; if (!this.rope.hidden) { this.rope.style.width = this.rope.style.height = radius * 2 + "px"; this.rope.style.transform = `translate3d(${x}px,${y}px,0)`; } }
  ready(on) { this.el.toggleAttribute("data-ready", on); }
  hide() { this.el.hidden = true; this.shown = false; this.real.hidden = true; this.rope.hidden = true; }
  ripple(x, y) {
    if (penReduced()) return;
    const ring = document.createElement("i");
    ring.className = "pen-ripple"; ring.style.transform = `translate3d(${x}px,${y}px,0)`;
    this.layer.append(ring);
    const animation = ring.animate([{ opacity: .55, width: "6px", height: "6px" }, { opacity: 0, width: "24px", height: "24px" }], { duration: 220, easing: "cubic-bezier(.2,.7,.2,1)" });
    animation.onfinish = animation.oncancel = () => ring.remove();
  }
}
