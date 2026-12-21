"use strict";

const revealKey = "aura-studio-reveal";
const revealDefaults = Object.freeze({ gap: 10, margin: 8, ratio: 50, scaleA: 100, scaleB: 100, bg: "#0b0b0b", labels: true, frames: true,
  linked: true, inMs: 500, outMs: 350, axis: "h", layout: "parallel", style: "obsidian" });
/* Estéticas de composición: solo cambian el escenario de comparación (fondo, aire, marcos, rótulos). */
const revealStyles = Object.freeze({
  clean: { bg: "#f3f3f1", gap: 14, margin: 14, frames: false, labels: false },
  obsidian: { bg: "#0b0b0b", gap: 10, margin: 8, frames: true, labels: true },
  editorial: { bg: "#e8e5de", gap: 26, margin: 24, frames: true, labels: true },
  focus: { bg: "#000000", gap: 4, margin: 0, frames: false, labels: false }
});
const revealLayouts = ["parallel", "stack"];

class AuraComparison extends EventTarget {
  constructor(element, engine, direction, settings, previewFrame, mount, markup) {
    super();
    this.element = element;
    this.engine = engine;
    this.direction = direction;
    this.settings = settings;
    this.previewFrame = previewFrame;
    this.mount = mount;
    this.markup = markup;
    this.slider = element.querySelector("input");
    this.reveal = { ...revealDefaults };
    this.sideScroll = [0, 0];
    this.p = { t: 0, ratio: 100 };
    this.focus = "both";
    try { Object.assign(this.reveal, JSON.parse(localStorage.getItem(revealKey))?.config ?? {}); } catch {}
    this.frames = [element.querySelector(".compare-original iframe"), element.querySelector(".compare-proposal iframe")];
    this.slider.addEventListener("pointerdown", () => this.stopSweep());
    this.slider.addEventListener("input", () => {
      this.stopSweep();
      this.setSplit(+this.slider.value);
    });
    element.addEventListener("wheel", event => {
      if (!this.baselines) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.previewFrame.clientHeight : 1;
      const max = Math.max(...this.frames.map((frame, index) => {
        const root = frame.contentDocument.scrollingElement;
        return root.scrollHeight - frame.clientHeight - this.baselines[index].top;
      }));
      const min = -Math.max(...this.baselines.map(base => base.top));
      const delta = (event.deltaY || event.deltaX) * unit;
      if (this.isReveal && (!this.reveal.linked || event.altKey)) {
        const side = this.sideAt(event);
        this.sideScroll[side] = Math.max(-this.baselines[side].top, this.sideScroll[side] + delta);
      } else this.scrollBy = Math.min(max, Math.max(min, this.scrollBy + delta));
      this.applyScroll();
      this.dispatchEvent(new Event("geometry"));
    }, { passive: false });
  }

  get active() { return this.mode !== undefined; }
  get isReveal() { return revealLayouts.includes(this.mode); }

  saveReveal(extra) {
    try { localStorage.setItem(revealKey, JSON.stringify({ ...(JSON.parse(localStorage.getItem(revealKey)) ?? {}), config: this.reveal, ...extra })); } catch {}
  }

  ready() {
    if (!this.loading) {
      this.loading = Promise.all(this.frames.map(frame => new Promise(resolve => {
        frame.addEventListener("load", () => resolve(frame.contentDocument), { once: true });
        frame.srcdoc = this.markup;
      })));
    }
    return this.loading;
  }

  async open(mode) {
    if (this.active) {
      this.show(mode);
      return;
    }
    const source = this.imageSource;
    const snapshots = source ? [source.snapshot(0),source.snapshot(1)]
      : [this.engine.snapshot(0), this.engine.snapshot(this.engine.total)];
    // Ficha HTML con una propuesta de Penpot/Figma asociada: el original es la ficha y la propuesta es ese diseño.
    const external = !source && await this.proposalSource?.(this.engine.episode).catch(() => null);
    if (external) snapshots[1] = external;
    this.externalProposal = Boolean(external);
    const episode = this.engine.episode;
    const doc = this.previewFrame.contentDocument;
    const view = this.previewFrame.contentWindow;
    const matrix = new DOMMatrix(getComputedStyle(this.direction.camera).transform);
    const normalizedY = (0.47 - matrix.f / this.direction.canvas.clientHeight) / matrix.d;
    const normalizedX = (0.5 - matrix.e / this.direction.canvas.clientWidth) / matrix.a;
    const reference = doc.elementFromPoint(
      this.previewFrame.clientWidth * normalizedX,
      this.previewFrame.clientHeight * normalizedY)?.closest("[data-aura-id], [id]");
    const key = !source && reference && directionKey(reference);
    this.selectionNode = source ? null : (this.direction.spotTarget?.node ?? this.direction.zoomTarget?.node ?? null);
    this.anchors = null;
    const top = reference?.getBoundingClientRect().top;
    const y = view.scrollY, x = view.scrollX;
    const request = this.request = Symbol();
    const documents = await this.ready();
    if (this.request !== request || this.engine.episode !== episode) return;
    documents.forEach((before, index) => this.mount(before, snapshots[index]));
    for (const frame of this.frames) {
      frame.parentElement.style.transform = `translate(${matrix.e / this.direction.canvas.clientWidth * 100}%, ${matrix.f / this.direction.canvas.clientHeight * 100}%) scale(${matrix.a})`;
    }
    this.scrollBy = 0;
    this.sideScroll = [0, 0];
    this.baseCamera = { x: matrix.e, y: matrix.f, s: matrix.a };
    this.direction.hidePointer();
    this.element.hidden = false;
    this.baselines = documents.map(frameDoc => {
      const anchor = key && frameDoc.querySelector(key);
      return { x, top: anchor && Number.isFinite(top)
        ? Math.max(0, anchor.getBoundingClientRect().top + frameDoc.defaultView.scrollY - top)
        : y };
    });
    this.applyScroll();
    this.show(mode);
  }

  show(mode) {
    this.stopSweep();
    const was = this.isReveal;
    this.mode = mode;
    if (!this.isReveal) this.clearLayout(was);
    this.element.dataset.mode = mode;
    this.element.dataset.axis = this.reveal.axis;
    this.element.toggleAttribute("data-reverse",this.settings.reverse);
    this.setSplit(100);
    this.focusBefore ??= document.activeElement;
    if (mode === "split") {
      this.slider.focus({ preventScroll: true });
      if (this.settings.auto && motionAllowed()) this.sweep();
    } else {
      this.element.focus({ preventScroll: true });
    }
    if (this.isReveal) { this.reveal.layout = mode; this.element.focus({ preventScroll: true }); this.runReveal(); }
    this.dispatchEvent(new Event("geometry"));
  }

  applyScroll() {
    this.frames.forEach((frame, index) => {
      const base = this.baselines[index];
      frame.contentWindow.scrollTo({ left: base.x, top: base.top + this.scrollBy + (this.sideScroll[index] ?? 0), behavior: "instant" });
    });
  }

  /* ---------- AURA REVEAL PRO: paneles simultáneos dentro del mismo escenario 9:16 ---------- */
  sideAt(event) {
    const box = this.element.getBoundingClientRect();
    const x = event.clientX - box.left, y = event.clientY - box.top, r = this.rects(this.p);
    const inside = (q, px, py) => px >= q.x && px <= q.x + q.w && py >= q.y && py <= q.y + q.h;
    return inside(r[1], x, y) && !inside(r[0], x, y) ? 1 : 0;
  }

  /* Recorte del panel en fracciones del escenario [x0, x1, y0, y1] (tinta por lado). */
  penClip(side) {
    const W = this.element.clientWidth || 1, H = this.element.clientHeight || 1, r = this.rects(this.p)[side];
    return [r.x / W, (r.x + r.w) / W, r.y / H, (r.y + r.h) / H];
  }

  focusRatio() { return this.focus === "a" ? 100 : this.focus === "b" ? 0 : this.reveal.ratio; }

  /* Rectángulos de cada panel (px del escenario) según el progreso de entrada p.t y la distribución p.ratio. */
  rects({ t, ratio }, cfgRatio = this.reveal.ratio) {
    const W = this.element.clientWidth, H = this.element.clientHeight, c = this.reveal;
    const m = c.margin * t, g = c.gap * t, stack = this.mode === "stack";
    const along = (stack ? H : W) - 2 * m - g, across = (stack ? W : H) - 2 * m;
    const sizes = [along * ratio / 100, along * (100 - ratio) / 100], base = [along * cfgRatio / 100, along * (100 - cfgRatio) / 100];
    const make = i => {
      const offset = m + (i ? sizes[0] + g : 0);
      return stack ? { x: m, y: offset, w: across, h: sizes[i], bw: across, bh: base[i] } : { x: offset, y: m, w: sizes[i], h: across, bw: base[i], bh: across };
    };
    return [make(0), make(1)];
  }

  runReveal() {
    const goal = { t: 1, ratio: this.focusRatio() };
    this.animate(goal, motionAllowed() ? this.reveal.inMs : 0);
  }

  animate(goal, ms, done) {
    cancelAnimationFrame(this.fxRequest);
    const from = { ...this.p }, start = performance.now();
    const ease = u => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    const step = now => {
      const u = ms ? Math.min(1, (now - start) / ms) : 1, e = ease(u);
      this.p = { t: from.t + (goal.t - from.t) * e, ratio: from.ratio + (goal.ratio - from.ratio) * e };
      this.paintReveal();
      this.fxRequest = u < 1 ? requestAnimationFrame(step) : 0;
      if (u >= 1) done?.();
    };
    step(start);
  }

  paintReveal() {
    if (!this.isReveal || !this.element.clientWidth) return;
    const W = this.element.clientWidth, H = this.element.clientHeight, c = this.reveal, { t } = this.p, base = this.baseCamera ?? { x: 0, y: 0, s: 1 };
    const rects = this.rects(this.p), sides = [...this.element.querySelectorAll(".compare-side")];
    const originalSide = this.element.querySelector(".compare-original"), proposalSide = this.element.querySelector(".compare-proposal");
    const items = [originalSide, proposalSide], mult = [c.scaleA, c.scaleB], visible = [];
    items.forEach((side, i) => {
      const r = rects[i], stack = this.mode === "stack";
      const k = Math.max(0.0001, (stack ? Math.max(r.w, r.bw) : Math.max(r.w, r.bw)) / W * mult[i] / 100);
      // encuadre horizontal: centrado (por defecto) o sobre el elemento comparado, sin dejar huecos dentro del panel
      const fx = this.focusX?.[i] ?? .5, kw = k * W, kh = k * H;
      const tx = kw <= r.w ? r.x + (r.w - kw) / 2 : Math.min(r.x, Math.max(r.x + r.w - kw, r.x + r.w / 2 - kw * fx));
      // si la pantalla escalada es más baja que el panel, se centra y el recorte se ajusta a lo visible (sin franjas vacías)
      const ty = kh < r.h ? r.y + (r.h - kh) / 2 : r.y;
      const v = { x: Math.max(r.x, tx), y: Math.max(r.y, ty), w: Math.min(r.x + r.w, tx + kw) - Math.max(r.x, tx), h: Math.min(r.y + r.h, ty + kh) - Math.max(r.y, ty) };
      visible[i] = v;
      const cam = { x: base.x + (tx - base.x) * t, y: base.y + (ty - base.y) * t, s: base.s + (k - base.s) * t };
      side.firstElementChild.style.transform = `translate(${cam.x / W * 100}%, ${cam.y / H * 100}%) scale(${cam.s})`;
      side.style.clipPath = `inset(${v.y}px ${W - v.x - v.w}px ${H - v.y - v.h}px ${v.x}px ${c.frames ? "round 2px" : ""})`;
      const tag = this.element.querySelector(i ? ".tag-proposal" : ".tag-original");
      Object.assign(tag.style, { left: `${v.x + 6}px`, top: `${v.y + 6}px`, right: "auto", visibility: c.labels && v.w > 24 && v.h > 24 ? "visible" : "hidden" });
    });
    this.visible = visible;
    this.element.style.setProperty("--reveal-bg", c.bg);
    this.element.dataset.style = c.style ?? "obsidian";
    this.element.toggleAttribute("data-frames", c.frames);
    this.paintFrames(visible);
    this.dispatchEvent(new Event("geometry"));
  }

  paintFrames(rects) {
    let layer = this.element.querySelector(".reveal-frames");
    if (!layer) { layer = document.createElement("div"); layer.className = "reveal-frames"; layer.setAttribute("aria-hidden", "true"); this.element.append(layer); }
    layer.replaceChildren(...rects.map(r => { const box = document.createElement("i"); Object.assign(box.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" }); return box; }));
    layer.hidden = !this.reveal.frames || this.p.t < .02;
  }

  /* Focus Swap: ambos → original ampliado → propuesta ampliada → ambos. Conserva escena, tinta y estado. */
  focusSwap(to) {
    if (!this.isReveal) return false;
    this.focus = to ?? (this.focus === "both" ? "a" : this.focus === "a" ? "b" : "both");
    this.animate({ t: 1, ratio: this.focusRatio() }, motionAllowed() ? Math.min(450, this.reveal.inMs) : 0);
    return true;
  }

  restoreSync() {
    this.sideScroll = [0, 0]; this.focusX = null;
    this.reveal.scaleA = this.reveal.scaleB = 100;
    this.focus = "both";
    this.applyScroll();
    this.saveReveal();
    this.animate({ t: 1, ratio: this.reveal.ratio }, motionAllowed() ? 280 : 0);
  }

  /* ---------- Legibilidad móvil: misma región, mismo recorte y misma escala en ambos lados ---------- */
  /* Ruta de índices desde <body> (para ubicar el mismo nodo en la copia de cada lado cuando no tiene id). */
  static pathOf(node) { const out = []; for (let n = node; n && n.parentElement && n.localName !== "body"; n = n.parentElement) out.unshift([...n.parentElement.children].indexOf(n)); return out; }
  static resolve(doc, path) { let n = doc.body; for (const i of path) { n = n?.children[i]; if (!n) return null; } return n; }

  /* Regiones equivalentes: por id/data-aura-id; si no, por ruta en el DOM; si no, por texto; si no, por posición relativa. */
  bandFor(kind) {
    const docs = this.frames.map(f => f.contentDocument), pad = 14;
    if (kind === "fold") return this.frames.map(f => ({ y: 0, h: f.clientHeight, pad: 0 }));
    const node = this.selectionNode;
    if (!node?.isConnected) return null;
    const keyed = node.closest?.("[data-aura-id],[id],[data-aura-key]"), key = keyed && keyed === node ? directionKey(node) : null;
    const path = AuraComparison.pathOf(node), text = node.textContent?.trim().slice(0, 60);
    const vh = node.ownerDocument.documentElement.scrollHeight || 1, rel = (node.getBoundingClientRect().top + node.ownerDocument.defaultView.scrollY) / vh;
    const found = docs.map(d => {
      let el = key && d.querySelector(key);
      if (!el) { const p = AuraComparison.resolve(d, path); if (p && p.localName === node.localName && (!text || p.textContent?.trim().slice(0, 60) === text)) el = p; }
      if (!el && text && text.length > 3) el = [...d.body.querySelectorAll(node.localName)].find(n => n.textContent?.trim().slice(0, 60) === text);
      return el;
    });
    const bands = found.map(el => { if (!el) return null; const q = el.getBoundingClientRect(); return { y: q.top + el.ownerDocument.defaultView.scrollY, h: Math.max(24, q.height), pad, el }; });
    if (!bands[0] && !bands[1]) return null;
    return bands.map((b, i) => b ?? { y: rel * (docs[i].documentElement.scrollHeight || 1), h: (bands[1 - i] ?? bands[i]).h, pad, estimated: true });
  }

  region(kind = "fold") {
    if (!this.isReveal || !this.baselines) return false;
    if (kind === "full") { this.regionKind = "full"; this.focusX = null; this.tweenTo([0, 0], 100); return true; }
    const bands = this.bandFor(kind);
    if (!bands) return false;
    this.regionKind = kind;
    // escala ÚNICA para los dos lados: la que hace caber la región más alta en su panel (sin deformar: escala uniforme)
    const rects = this.rects({ t: 1, ratio: this.focusRatio() }), W = this.element.clientWidth;
    const ppc = rects.map((r, i) => W * Math.max(r.w, r.bw) / W / (this.frames[i].clientWidth || 390));
    // cabe a lo alto Y a lo ancho (nunca se recorta la región elegida); escala uniforme = la menor de los dos lados
    const fit = rects.map((r, i) => { const b = bands[i], css = this.frames[i].clientWidth || 390, bw = b.el ? Math.min(css, b.el.getBoundingClientRect().width + 2 * b.pad) : css;
      return Math.min(r.h / ((b.h + 2 * b.pad) * ppc[i]), r.w / (bw * ppc[i])); });
    const z = Math.round(Math.min(300, Math.max(40, 100 * Math.min(...fit))));
    // centrado: horizontal en el elemento (fracción del ancho de la página), vertical en el panel
    this.focusX = bands.map((b, i) => { if (!b.el) return .5; const q = b.el.getBoundingClientRect(), css = this.frames[i].clientWidth || 390; return (q.left + q.width / 2) / css; });
    const tops = bands.map((b, i) => { const visible = rects[i].h / (ppc[i] * z / 100); const y = kind === "fold" ? 0 : b.y + b.h / 2 - visible / 2;
      return Math.max(0, y) - this.baselines[i].top - this.scrollBy; });
    this.lastBands = bands;
    this.tweenTo(tops, z);
    return true;
  }

  /* Anclas manuales: ajustá cada lado con Alt+rueda y fijá; «Ir a anclas» vuelve a esa correspondencia. */
  setAnchors() { if (!this.isReveal) return false; this.anchors = { side: [...this.sideScroll], scroll: this.scrollBy, scale: [this.reveal.scaleA, this.reveal.scaleB] }; return true; }
  goAnchors() { if (!this.isReveal || !this.anchors) return false; this.scrollBy = this.anchors.scroll; this.tweenTo(this.anchors.side, this.anchors.scale[0], this.anchors.scale[1]); return true; }

  /* Transición cinematográfica de encuadre (reutiliza el easing de la entrada). */
  tweenTo(sideGoal, scaleA, scaleB = scaleA) {
    cancelAnimationFrame(this.regionRequest);
    const from = { side: [...this.sideScroll], a: this.reveal.scaleA, b: this.reveal.scaleB }, ms = motionAllowed() ? this.reveal.inMs : 0, start = performance.now();
    const ease = u => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    const step = now => {
      const u = ms ? Math.min(1, (now - start) / ms) : 1, e = ease(u);
      this.sideScroll = from.side.map((v, i) => v + (sideGoal[i] - v) * e);
      this.reveal.scaleA = from.a + (scaleA - from.a) * e; this.reveal.scaleB = from.b + (scaleB - from.b) * e;
      if (u >= 1) { this.reveal.scaleA = scaleA; this.reveal.scaleB = scaleB; this.saveReveal(); }
      this.applyScroll(); this.paintReveal();
      this.regionRequest = u < 1 ? requestAnimationFrame(step) : 0;
    };
    step(start);
  }

  setReveal(patch) {
    if (patch.style && revealStyles[patch.style]) patch = { ...revealStyles[patch.style], ...patch };
    Object.assign(this.reveal, patch);
    if (this.reveal.linked && ("scaleA" in patch || "scaleB" in patch)) this.reveal.scaleA = this.reveal.scaleB = patch.scaleA ?? patch.scaleB;
    this.saveReveal();
    if (this.isReveal) {
      this.element.dataset.axis = this.reveal.axis;
      if ("ratio" in patch && this.focus === "both") this.p.ratio = this.reveal.ratio;
      this.paintReveal();
    } else if (this.mode === "split") this.element.dataset.axis = this.reveal.axis;
  }

  /* Salida animada (250–450 ms): la propuesta se repliega y vuelve la vista individual. */
  leave(then) {
    if (!this.isReveal) { this.close(); return; }
    this.animate({ t: 0, ratio: 100 }, motionAllowed() ? this.reveal.outMs : 0, () => { this.close(); then?.(); });
  }

  clearLayout(wasReveal) {
    cancelAnimationFrame(this.fxRequest); this.fxRequest = 0;
    this.p = { t: 0, ratio: 100 };
    if (!wasReveal) return;
    for (const side of this.element.querySelectorAll(".compare-side")) { side.style.clipPath = ""; if (this.baseCamera) { const { x, y, s } = this.baseCamera; side.firstElementChild.style.transform = `translate(${x / this.element.clientWidth * 100}%, ${y / this.element.clientHeight * 100}%) scale(${s})`; } }
    for (const tag of this.element.querySelectorAll(".compare-tag")) { tag.style.left = tag.style.top = tag.style.right = tag.style.visibility = ""; }
    this.element.querySelector(".reveal-frames")?.setAttribute("hidden", "");
    this.sideScroll = [0, 0];
  }

  setSplit(percent) {
    this.element.style.setProperty("--split", (this.element.hasAttribute("data-reverse")?100-percent:percent) + "%");
    this.element.toggleAttribute("data-original-only",percent===100);
    this.element.toggleAttribute("data-narrow-original", percent < 19);
    this.element.toggleAttribute("data-narrow-proposal", percent > 79);
    this.slider.value = percent;
    const visible=percent===100?"original":percent===0?"proposal":"both";
    if (visible!==this.splitVisible) {
      this.splitVisible=visible;
      this.dispatchEvent(new Event("geometry"));
    }
  }

  sweep() {
    if (this.mode!=="split") return;
    this.stopSweep();
    if (!motionAllowed()) { this.setSplit(0); return; }
    this.dispatchEvent(new Event("sweep"));
    const start = performance.now();
    const ease = t => t * t * (3 - 2 * t);
    const paint = now => {
      const t = Math.min(1, Math.max(0, (now - start) / this.settings.sweep));
      const split = 100 * (1 - ease(t));
      this.setSplit(split);
      this.sweepRequest = t < 1 ? requestAnimationFrame(paint) : 0;
    };
    this.setSplit(100);
    this.sweepRequest = requestAnimationFrame(paint);
  }

  stopSweep() {
    if (this.sweepRequest) cancelAnimationFrame(this.sweepRequest);
    this.sweepRequest = 0;
  }

  close() {
    this.request = null;
    if (!this.active) return false;
    this.stopSweep();
    const was = this.isReveal;
    this.element.hidden = true;
    this.mode = undefined;
    this.clearLayout(was);
    this.focus = "both";
    this.baselines = null;
    if (this.focusBefore?.isConnected) this.focusBefore.focus({ preventScroll: true });
    this.focusBefore = null;
    this.dispatchEvent(new Event("geometry"));
    return true;
  }
}
