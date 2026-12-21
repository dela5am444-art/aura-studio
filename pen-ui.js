"use strict";
/* AURA PEN · plugin independiente.
   Recibe sus dependencias por inyección (como AuraImportHub); no modifica motores existentes.
   AuraPenPlugin  entrada Pointer Events → precisión → trazo → renderizado; formas, borrador, atajos, ciclo de vida
   AuraPenPanel   panel permanente OBSIDIAN con todos los controles, calibración, presets y exportación */

const AURA_PEN_ROWS = [
  ["sensitivity", "Sensibilidad de la punta", 25, 150, 1, v => v + " %"],
  ["micro", "Microprecisión (tecla mantenida)", 20, 50, 1, v => v + " %"],
  ["stab", "Estabilización adaptativa", 0, 100, 1, v => v + " %"],
  ["lazy", "Lazy Mouse · cuerda", 0, 24, 1, v => v + " px"],
  ["lazyAlpha", "Respuesta de la cuerda (α)", .18, .3, .01, v => (+v).toFixed(2)],
  ["pressure", "Presión / variación de grosor", 0, 100, 1, v => v + " %"],
  ["taperStart", "Afinado inicial", 0, 1.5, .05, v => (+v).toFixed(2)],
  ["taperEnd", "Afinado final", 0, 4, .1, v => (+v).toFixed(1)],
  ["fade", "Duración de tinta efímera", 1, 6, .1, v => (+v).toFixed(1) + " s"],
  ["tapPx", "Umbral del clic breve (movimiento máximo)", 3, 6, 1, v => v + " px"]
];
const AURA_PEN_CHECKS = [
  ["shapes", "Formas inteligentes (mantener 300 ms o Shift)"], ["assist", "Asistencia geométrica (6–10 px)"],
  ["cursor", "AURA Cursor"], ["cursorNav", "Cursor también en navegación"], ["ripple", "Onda táctil al apoyar"],
  ["real", "Mostrar puntero real"], ["calib", "Mostrar cuerda y guías de calibración"], ["sound", "Microaudio (apagado por defecto)"],
  ["tapSelect", "Seleccionar mediante clic breve izquierdo (sin moverse: selecciona y acerca)"],
  ["swapSide", "Invertir botones laterales (delantero = resaltador, trasero = pincel)"]
];

class AuraPenPlugin {
  constructor(deps) {
    Object.assign(this, deps);                 // canvas, frame, comparison, imageMode, engine, direction, sound, hotkeys, session, panel, layer, toggles, statusEl
    this.prefs = AuraPenPrefs.merge(null);
    this.armed = false; this.tool = "pen"; this.micro = false; this.inkVisible = true;
    this.space = new AuraPenSpace({ canvas: this.canvas, frame: this.frame, comparison: this.comparison, imageMode: this.imageMode, engine: this.engine });
    this.store = new AuraPenStore({
      load: episode => this.session.lab("pen:ink:" + episode),
      save: (episode, json) => this.session.lab("pen:ink:" + episode, json)
    });
    this.renderer = new AuraPenRenderer(this.layer, this.space, this.store, this.prefs);
    this.cursor = new AuraPenCursor(this.layer);
    this.precision = new AuraPenPrecision(this.prefs);
    this.draw = null; this.hand = null; this.raf = 0; this.awake = 0; this.docs = new WeakSet(); this.lastCtxKey = ""; this.errors = 0; this.pendingErase = new Set();
    this.bind();
    this.panelUI = new AuraPenPanel(this);
    this.load();
    this.wake(1200);
  }
  async load() {
    try { const saved = await this.session.lab("pen:prefs"); if (saved) { this.replacePrefs(AuraPenPrefs.merge(saved)); } } catch { /* preferencias por defecto */ }
    this.panelUI.sync(); this.applyPrefs();
  }
  replacePrefs(next) { for (const key of Object.keys(this.prefs)) delete this.prefs[key]; Object.assign(this.prefs, next); }
  savePrefs() { clearTimeout(this.prefTimer); this.prefTimer = setTimeout(() => this.session.lab("pen:prefs", structuredClone(this.prefs)).catch(() => {}), 400); }
  applyPrefs() {
    this.cursor.color(this.tipColor());
    this.renderer.invalidate(); this.updateCursorLook(); this.wake(300); this.panelUI?.sync();
  }
  changed() { this.savePrefs(); this.applyPrefs(); }
  /* Misma lógica que las teclas P/L/N: la misma punta activa y desactiva; otra punta reemplaza (exclusión mutua). */
  toggleTip(tip, extra) {
    if (this.armed && this.tool === "pen" && this.prefs.tip === tip) this.arm(false);
    else { this.tool = "pen"; this.prefs.tip = tip; Object.assign(this.prefs, extra); this.changed(); this.arm(true); }
  }
  /* Botones laterales: 4 = delantero (cerca de la punta) y 3 = trasero (cerca de la palma). swapSide los invierte. */
  bindSideButtons() {
    this.sideDocs = new WeakSet(); this.sideLast = 0;
    this.hookSide(window); this.hookSide(document);
  }
  hookSide(target) {
    if (!target || this.sideDocs.has(target)) return; this.sideDocs.add(target);
    const side = e => (e.button === 3 || e.button === 4) && !e.target?.closest?.("input,textarea,select,[contenteditable]") ? e.button : 0;
    const block = e => { if (side(e)) { e.preventDefault(); e.stopImmediatePropagation(); } };
    const down = e => {
      const b = side(e); if (!b) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type !== this.sideType && e.timeStamp - this.sideLast < 60 && this.sideBtn === b) return;   // mousedown + pointerdown del mismo clic: una sola activación
      this.sideLast = e.timeStamp; this.sideBtn = b; this.sideType = e.type;
      const front = this.prefs.swapSide ? 3 : 4;
      this.toggleTip(b === front ? "marker" : "highlighter", {});
    };
    for (const type of ["mousedown", "pointerdown"]) target.addEventListener(type, down, true);
    for (const type of ["mouseup", "pointerup", "auxclick", "click"]) target.addEventListener(type, block, true);
  }
  /* ---------- enlaces ---------- */
  bind() {
    this.bindSideButtons();
    const layer = this.layer, opts = { passive: false };
    layer.addEventListener("pointerenter", e => this.onHover(e));
    layer.addEventListener("pointerdown", e => this.onDown(e), opts);
    layer.addEventListener("pointermove", e => this.onMove(e));
    layer.addEventListener("pointerup", e => this.onUp(e));
    layer.addEventListener("pointercancel", e => this.onCancel(e));
    layer.addEventListener("lostpointercapture", e => this.onLost(e));
    layer.addEventListener("pointerleave", () => this.leave());
    layer.addEventListener("wheel", e => this.onWheel(e), opts);
    this.canvas.addEventListener("wheel", e => { if (e.ctrlKey || e.metaKey) e.preventDefault(); }, { passive: false, capture: true });
    layer.addEventListener("mousedown", e => { if (e.button === 1) this.direction.handButton(e); }, true);
    layer.addEventListener("auxclick", e => { if (e.button === 1) e.preventDefault(); });
    // Con la pluma activa el clic derecho es «seleccionar y acercar»: el menú contextual se suprime solo sobre el escenario.
    layer.addEventListener("contextmenu", e => { if (this.armed || this.draw) e.preventDefault(); });
    this.canvas.addEventListener("pointermove", e => { if (!this.armed && this.prefs.cursorNav) this.navCursor(e); }, true);
    this.canvas.addEventListener("pointerleave", () => { if (!this.armed) this.cursor.hide(); });
    window.addEventListener("keydown", e => this.onKey(e), true);
    window.addEventListener("keyup", e => this.onKeyUp(e), true);
    window.addEventListener("blur", () => this.blur());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.blur(); });
    window.addEventListener("resize", () => this.wake(400));
    new ResizeObserver(() => this.wake(300)).observe(this.canvas);
    const mutate = new MutationObserver(() => this.wake(Math.max(1000, (this.direction.duration || 800) + 500)));
    for (const camera of this.canvas.querySelectorAll(".camera")) mutate.observe(camera, { attributes: true, attributeFilter: ["style", "class"] });
    mutate.observe(this.comparison.element, { attributes: true, attributeFilter: ["style", "data-mode", "hidden"] });
    this.engine.addEventListener?.("state", () => this.wake(1200));
    this.comparison.addEventListener("geometry", () => this.wake(700));
    this.store.addEventListener("change", () => { this.renderer.invalidate(); this.wake(500); this.panelUI?.count(); });
    setInterval(() => {
      const c = this.space.context(), key = c ? c.episode + "|" + c.scene + "|" + c.side : "";
      if (key !== this.lastCtxKey || this.hasEphemeral()) this.wake(160);
    }, 300);
    for (const button of this.toggles ?? []) button.addEventListener("click", () => this.arm(!this.armed));
  }
  hasEphemeral() { for (const list of this.store.scopes.values()) for (const stroke of list) if (stroke.life === "ephemeral") return true; return false; }
  hasInk() { for (const list of this.store.scopes.values()) if (list.length) return true; return false; }
  hookDocs() {
    const docs = [this.frame.contentDocument, ...(this.comparison.active ? this.comparison.frames.map(f => f.contentDocument) : [])];
    for (const doc of docs) {
      if (!doc || this.docs.has(doc)) continue;
      this.docs.add(doc);
      this.hookSide(doc);
      doc.addEventListener("keydown", e => this.onKey(e), true);
      doc.addEventListener("keyup", e => this.onKeyUp(e), true);
      doc.defaultView?.addEventListener("scroll", () => this.wake(260), { passive: true });
    }
  }
  wake(ms = 300) { this.awake = Math.max(this.awake, performance.now() + ms); if (!this.raf) this.raf = requestAnimationFrame(t => this.tick(t)); }
  sfx(name) { if (this.prefs.sound) { try { this.sound?.play(name); } catch { /* sin audio */ } } }
  /* ---------- estado ---------- */
  arm(on) {
    on = Boolean(on);
    if (on === this.armed) return;
    if (!on) { this.finish(true); this.endHand(); }
    this.armed = on;
    this.layer.classList.toggle("armed", on);
    for (const button of this.toggles ?? []) button.setAttribute("aria-pressed", String(on));
    this.panelUI.sync();
    if (!on) { this.cursor.hide(); this.layer.classList.remove("pen-cursor-on"); this.micro = false; }
    this.sfx("select"); this.wake(400);
  }
  setTool(tool) { if (tool === this.tool) return; this.cancel(); this.tool = tool; this.updateCursorLook(); this.panelUI.sync(); this.sfx("select"); }
  setTip(tip, extra = {}) { this.prefs.tip = tip; Object.assign(this.prefs, extra); this.tool = "pen"; this.changed(); this.sfx("select"); }
  setMicro(on) { if (this.micro !== on) { this.micro = on; this.updateCursorLook(); } }
  stateName() {
    if (this.hand || this.direction.hand) return "scroll";
    if (!this.armed) return this.comparison.active ? "comparator" : "nav";
    if (this.tool === "eraser") return "eraser";
    if (this.micro) return "precision";
    if (this.prefs.life === "ephemeral" && this.prefs.preset === "laser") return "laser";
    return this.prefs.tip === "precision" ? "precision" : this.prefs.tip;
  }
  tipColor() { return this.prefs.tips[this.prefs.tip].color ?? this.prefs.color; }
  setTipColor(v) { const t = this.prefs.tips[this.prefs.tip]; if ("color" in t) t.color = v; else this.prefs.color = v; }
  effectiveSize() { const tip = this.prefs.tips[this.prefs.tip]; return this.tool === "eraser" ? 14 : tip.size * (this.micro ? 1 : 1); }
  updateCursorLook() {
    this.cursor.state(this.stateName()); this.cursor.color(this.tipColor()); this.cursor.diameter(this.armed ? this.effectiveSize() + 2 : 6);
    this.cursor.el.dataset.life = this.prefs.life; this.cursor.el.toggleAttribute("data-micro", this.micro);
  }
  /* ---------- entrada ---------- */
  get bounds() { const box = this.space.box; return { w: box.w, h: box.h }; }
  point(e, box) { return this.space.local(e.clientX, e.clientY, box); }
  navCursor(e) {
    const box = this.space.box, p = this.point(e, box);
    this.updateCursorLook(); this.cursor.move(p.x, p.y);
  }
  onHover(e) {
    if (!this.armed) return;
    this.precision.reset(); this.moveHover(e); this.hookDocs();
  }
  moveHover(e) {
    const box = this.space.box, p = this.point(e, box);
    const tip = this.precision.hover(p.x, p.y, e.timeStamp, this.micro, this.bounds);
    this.showCursor(tip, p);
  }
  showCursor(tip, raw) {
    if (!this.prefs.cursor) { this.layer.classList.remove("pen-cursor-on"); this.cursor.hide(); return; }
    this.updateCursorLook();
    this.cursor.move(tip.x, tip.y); this.cursor.ready(Boolean(this.draw));
    const showReal = this.prefs.real && Math.hypot(tip.x - raw.x, tip.y - raw.y) > 1.5;
    this.cursor.showReal(raw.x, raw.y, showReal);
    this.cursor.showRope(this.precision.virt.x, this.precision.virt.y, this.prefs.lazy, this.prefs.calib && this.prefs.lazy > 0);
    this.layer.classList.add("pen-cursor-on");
  }
  leave() {
    if (this.draw) return;
    this.cursor.hide(); this.layer.classList.remove("pen-cursor-on");
  }
  blur() { this.setMicro(false); this.finish(false); this.endHand(); this.leave(); }
  pickFrame(x, box, y = 0) {
    const frames = this.space.frames(box).filter(info => info.visible);
    if (!frames.length) return null;
    return frames.find(info => x / box.w >= info.clip[0] && x / box.w <= info.clip[1] && (info.clip[2] === undefined || y / box.h >= info.clip[2] && y / box.h <= info.clip[3])) ?? frames[0];
  }
  /* Clic derecho (o clic breve opcional) con la pluma activa: el mismo flujo de selección y encuadre que el mouse normal
     (AuraDirection.click → detección, selección, encuadre, cámara). No crea tinta ni cambia el estado de la pluma. */
  selectAt(e) {
    if (this.comparison.active) return false;            // en el comparador el mouse normal tampoco selecciona
    const box = this.space.box, p = this.point(e, box);
    if (!this.pickFrame(p.x, box, p.y)) return false;
    const rect = this.frame.getBoundingClientRect(), k = rect.width / Math.max(1, this.frame.offsetWidth) || 1;
    const picked = this.direction.pickAt((e.clientX - rect.left) / k, (e.clientY - rect.top) / k, e);
    if (picked && this.prefs.ripple) this.cursor.ripple(p.x, p.y);
    this.wake(600);
    return picked;
  }
  onDown(e) {
    if (!this.armed) return;
    if (e.button === 2) { e.preventDefault(); if (!this.draw && !this.hand) this.selectAt(e); return; }
    if (e.button !== 0) return;
    if (this.direction.hand) { this.hand = { id: e.pointerId }; this.direction.startHand(e); try { this.layer.setPointerCapture(e.pointerId); } catch { /* sin captura */ } return; }
    const ctx = this.space.context();
    if (!ctx) return;
    e.preventDefault();
    const box = this.space.box, p = this.point(e, box);
    const info = this.pickFrame(p.x, box, p.y);
    if (!info) return;
    try { this.layer.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
    this.precision.begin();
    this.precision.update(p.x, p.y, e.timeStamp, { drawing: true, micro: this.micro, bounds: this.bounds });
    this.cursor.ripple(p.x, p.y);
    if (this.tool === "eraser") { this.draw = { erase: true, id: e.pointerId, frames: this.space.frames(box) }; this.erase(p); this.wake(400); return; }
    const prefs = this.prefs, tip = prefs.tip, conf = prefs.tips[tip], m = this.space.measure(info.frame, box);
    const tipPos = this.precision.ink(e.timeStamp);
    const blend = tip === "highlighter" ? AuraPenBackdrop.blendFor(AuraPenBackdrop.luminance(info.frame, m, tipPos.x, tipPos.y)) : "normal";
    const stroke = { id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), episode: ctx.episode, scene: ctx.scene, side: info.side, tip, color: this.tipColor(),
      size: conf.size, opacity: conf.opacity, policy: prefs.policy, s0: m.s, life: prefs.life, blend, pts: [], t0: Math.round(performance.now()), t1: 0, shape: null, real: false, rev: 0, born: performance.now(), episodeKey: ctx.episode };
    this.draw = { stroke, frame: info.frame, side: info.side, id: e.pointerId, ctxKey: ctx.episode + "|" + ctx.scene + "|" + ctx.side, locked: false, morph: null, still: p, noShape: false, tip: tipPos, raw: p, predicted: [] };
    if (prefs.tapSelect) this.draw.tap = { x: e.clientX, y: e.clientY, t: e.timeStamp, moved: false };
    this.store.ensure(ctx.episode);
    this.pushPoint(e, tipPos, box, m);
    this.wake(500);
  }
  pushPoint(e, tip, box, m) {
    const d = this.draw, stroke = d.stroke;
    m ??= this.space.measure(d.frame, box);
    const [nx, ny] = this.space.toContent(tip.x, tip.y, m);
    const last = stroke.pts.at(-1);
    const pen = e.pointerType === "pen" && e.pressure > 0;
    if (pen) stroke.real = true;
    if (last && Math.hypot((nx - last[0]) * m.A, (ny - last[1]) * m.A) < .35) return;
    stroke.pts.push([nx, ny, pen ? e.pressure : .5]); stroke.rev++;
  }
  onMove(e) {
    if (this.hand) { this.direction.moveHand(e); return; }
    if (!this.armed) return;
    const box = this.space.box, d = this.draw;
    const events = e.getCoalescedEvents?.() ?? [];
    const list = events.length ? events : [e];
    let last = null;
    const m = d && !d.erase && !d.locked ? this.space.measure(d.frame, box) : null;
    for (const ev of list) {
      const p = this.point(ev, box);
      this.precision.update(p.x, p.y, ev.timeStamp, { drawing: Boolean(d), micro: this.micro, bounds: this.bounds });
      last = p;
      if (!d || d.locked || d.erase) continue;
      if (d.tap && !d.tap.moved && Math.hypot(ev.clientX - d.tap.x, ev.clientY - d.tap.y) > this.prefs.tapPx) d.tap.moved = true;
      if (Math.hypot(p.x - d.still.x, p.y - d.still.y) > 4) { d.still = p; d.noShape = false; }
      d.tip = this.precision.ink(ev.timeStamp);
      this.pushPoint(ev, d.tip, box, m);
    }
    if (!d) { const tip = this.precision.hover(last.x, last.y, e.timeStamp, this.micro, this.bounds); this.showCursor(tip, last); this.wake(100); return; }
    if (d.erase) { this.erase(last); }
    d.raw = last;
    if (!d.erase) {
      const gain = this.precision.gain, tip = d.tip;
      d.predicted = (e.getPredictedEvents?.() ?? []).slice(0, 2).map(ev => { const q = this.point(ev, box); const m = this.space.measure(d.frame, box); const [nx, ny] = this.space.toContent(tip.x + (q.x - last.x) * gain, tip.y + (q.y - last.y) * gain, m); return [nx, ny, .5]; });
      this.showCursor(this.precision.tip, last);
    } else this.showCursor(last, last);
    this.wake(300);
  }
  onUp(e) {
    if (this.hand) { this.endHand(); return; }
    const d = this.draw;
    if (!d || d.id !== e.pointerId) return;
    if (d.tap && !d.tap.moved && !d.morph && Math.hypot(e.clientX - d.tap.x, e.clientY - d.tap.y) <= this.prefs.tapPx && e.timeStamp - d.tap.t < 450) {
      this.finish(true); this.selectAt(e); return;
    }
    if (e.shiftKey && !d.erase && !d.locked && this.prefs.shapes) this.triggerShape();
    if (d.morph) { d.endAfterMorph = true; return; }
    this.finish(false);
  }
  onCancel(e) { if (this.hand) { this.endHand(); return; } if (this.draw?.id === e.pointerId) this.finish(false); }
  onLost(e) { if (this.hand?.id === e.pointerId) this.endHand(); else if (this.draw?.id === e.pointerId) this.finish(false); }
  endHand() { if (this.hand) { this.hand = null; this.direction.endHand(); } }
  /* La capa activa reenvía la rueda a los motores existentes: rueda sola = desplazamiento vertical; Ctrl/⌘ + rueda = zoom manual
     anclado al cursor. Con un trazo en curso la rueda no actúa. */
  onWheel(e) {
    if (!this.armed) return;
    e.preventDefault();
    if (this.draw) return;
    if (this.comparison.active) { this.comparison.element.dispatchEvent(new WheelEvent("wheel", e)); return; }
    const rect = this.frame.getBoundingClientRect(), k = rect.width / Math.max(1, this.frame.offsetWidth) || 1;
    const like = { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
      clientX: (e.clientX - rect.left) / k, clientY: (e.clientY - rect.top) / k, preventDefault() {} };
    const view = this.frame.contentWindow;
    if (e.ctrlKey || e.metaKey || this.direction.zoomTarget) this.direction.wheelCamera(like);
    else { const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.frame.clientHeight : 1; view?.scrollBy({ top: (e.deltaY || e.deltaX) * unit, behavior: "instant" }); }
    this.wake(900);
  }
  /* ---------- formas ---------- */
  triggerShape() {
    const d = this.draw;
    if (!d || d.locked || d.morph || d.erase || d.stroke.pts.length < 8 || !this.prefs.shapes) return false;
    const box = this.space.box, m = this.space.measure(d.frame, box);
    const raw = d.stroke.pts.map(p => this.space.toLocal(p[0], p[1], m));
    let shape = AuraPenShapes.recognize(raw, this.prefs.shapeStyle);
    if (!shape) { d.noShape = true; return false; }
    if (this.prefs.assist) shape = AuraPenShapes.assist(shape, this.space.commercialRects(m, box), 8);
    const { from, to } = AuraPenShapes.morphTargets(raw, shape);
    d.morph = { from, to, shape, m, start: performance.now(), rawPts: d.stroke.pts.slice() };
    d.locked = true; d.stroke.shape = { type: shape.type }; d.stroke.morphing = true;
    this.sfx("confirm"); this.wake(600);
    return true;
  }
  stepMorph(now) {
    const d = this.draw, mo = d?.morph;
    if (!mo) return false;
    const duration = penReduced() ? 1 : 210, t = now - mo.start, k = penReduced() ? 1 : AuraPenShapes.spring(t, duration);
    const pts = mo.from.map((a, i) => { const b = mo.to[i]; const [nx, ny] = this.space.toContent(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, mo.m); return [nx, ny, .5]; });
    d.stroke.pts = pts; d.stroke.rev++;
    if (t >= duration) { d.morph = null; d.stroke.morphing = false; d.stroke.finalShape = mo.shape; if (d.endAfterMorph) this.finish(false); return false; }
    return true;
  }
  cancelMorph() {
    const d = this.draw, mo = d?.morph;
    if (!mo) return false;
    d.stroke.pts = mo.rawPts; d.stroke.rev++; d.stroke.shape = null; d.stroke.morphing = false; d.morph = null; d.locked = true; d.endAfterMorph = false;
    return true;
  }
  shapeStrokes(stroke, d) {
    const shape = stroke.finalShape;
    if (!shape) return [stroke];
    const m = this.space.measure(d.frame, this.space.box);
    return shape.polylines.map((line, index) => {
      const count = Math.max(2, Math.ceil(AuraPenShapes.length(line) / 5));
      const pts = AuraPenShapes.resample(line, count).map(p => { const [nx, ny] = this.space.toContent(p[0], p[1], m); return [nx, ny, .5]; });
      return { ...stroke, id: stroke.id + (index ? "_" + index : ""), pts, shape: { type: shape.type }, cache: null, finalShape: null, rev: 0 };
    });
  }
  /* ---------- cierre, cancelación, borrador ---------- */
  finish(discard) {
    const d = this.draw;
    if (!d) return;
    this.draw = null;
    try { this.layer.releasePointerCapture(d.id); } catch { /* ya liberado */ }
    if (d.erase) { this.renderer.drawLive(null); this.wake(300); return; }
    const stroke = d.stroke;
    if (discard || !stroke.pts.length) { this.renderer.drawLive(null); this.wake(200); return; }
    if (stroke.pts.length === 1) stroke.pts.push(stroke.pts[0].slice());
    stroke.t1 = Math.round(performance.now()); stroke.born = performance.now(); stroke.morphing = false;
    const parts = d.morph ? [stroke] : this.shapeStrokes(stroke, d);
    if (stroke.life === "ephemeral") { for (const part of parts) { part.t1 = performance.now(); this.store.scope(part.episode, part.scene).push(part); } this.store.dispatchEvent(new Event("change")); }
    else this.store.add(parts[0], parts.slice(1));
    this.renderer.drawLive(null);
    this.renderer.layers.cons.dirty = true; this.wake(600);
  }
  cancel() { if (this.draw) this.finish(true); }
  erase(p) {
    const ctx = this.space.context();
    if (!ctx) return;
    const box = this.space.box, frames = this.space.frames(box), list = this.store.scope(ctx.episode, ctx.scene).slice();
    for (const stroke of list) {
      if (stroke.removing || stroke.morphing) continue;
      const info = frames.find(f => f.side === stroke.side) ?? frames[0];
      if (!info || (frames.length === 1 && stroke.side !== info.side && this.renderer.sideAlpha[stroke.side] < .5)) continue;
      const reach = Math.max(7, stroke.size / 2 + 5), m = info.m, pts = stroke.pts.map(q => this.space.toLocal(q[0], q[1], m));
      let hit = false;
      for (let i = 0; i < pts.length && !hit; i++) {
        const a = pts[i], b = pts[i + 1] ?? a, dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
        const u = len ? penClamp(((p.x - a[0]) * dx + (p.y - a[1]) * dy) / len, 0, 1) : 0;
        hit = Math.hypot(p.x - (a[0] + dx * u), p.y - (a[1] + dy * u)) <= reach;
      }
      if (!hit) continue;
      stroke.removing = performance.now(); this.sfx("remove");
      setTimeout(() => { if (stroke.removing) { delete stroke.removing; this.store.remove(stroke); } }, 150);
    }
  }
  undo() { const c = this.space.context(); if (c && this.store.undo(c.episode, c.scene)) this.sfx("remove"); }
  redo() { const c = this.space.context(); if (c) this.store.redo(c.episode, c.scene); }
  clearScene() { const c = this.space.context(); return c ? this.store.clearScene(c.episode, c.scene) : 0; }
  clearEpisode() { const c = this.space.context(); return c ? this.store.clearEpisode(c.episode) : 0; }
  /* ---------- teclado ---------- */
  typing(target) { return Boolean(target?.isContentEditable || target?.closest?.("textarea, select, input:not([type=range]):not([type=checkbox])")); }
  onKey(e) {
    if (e.defaultPrevented || e.isComposing || this.typing(e.composedPath?.()[0])) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (key === "Escape") {
      if (this.draw?.morph) { this.cancelMorph(); stop(); }
      else if (this.draw) { this.finish(true); stop(); }
      else if (this.tool === "eraser") { this.setTool("pen"); stop(); }
      else if (this.armed) { this.arm(false); stop(); }
      return;
    }
    if (key === "Shift" && this.draw && !this.draw.erase) { this.triggerShape(); return; }
    if (e.ctrlKey || e.metaKey) {
      if (!this.armed || e.altKey) return;
      if (key === "z") { stop(); e.shiftKey ? this.redo() : this.undo(); } else if (key === "y") { stop(); this.redo(); }
      return;
    }
    if (e.altKey || e.shiftKey && key !== "Shift") return;
    if (this.armed && key === this.prefs.microKey) { stop(); if (!e.repeat) this.setMicro(true); return; }
    if (e.repeat || this.hotkeys?.action?.(key)) return;
    const toggle = (tip, extra) => this.toggleTip(tip, extra);
    if (key === "p") { stop(); toggle("marker", {}); }
    else if (key === "l") { stop(); toggle("highlighter", {}); }
    else if (key === "n") { stop(); toggle("precision", {}); }
    else if (key === "e") { stop(); this.prefs.life = this.prefs.life === "fixed" ? "ephemeral" : "fixed"; this.changed(); }
    else if (key === "g") { stop(); if (!this.armed) this.arm(true); this.setTool(this.tool === "eraser" ? "pen" : "eraser"); }
  }
  onKeyUp(e) { if (e.key.toLowerCase() === this.prefs.microKey) this.setMicro(false); }
  /* ---------- bucle de render ---------- */
  tick(now) {
    this.raf = 0;
    const started = performance.now();
    try {
      this.hookDocs();
      const ctx = this.space.context(), box = this.space.box;
      let keep = false;
      if (ctx) {
        const ctxKey = ctx.episode + "|" + ctx.scene + "|" + ctx.side;
        if (ctxKey !== this.lastCtxKey) { this.lastCtxKey = ctxKey; this.store.ensure(ctx.episode); this.renderer.invalidate(); this.panelUI.count(); if (this.draw && !this.draw.erase && this.draw.ctxKey.split("|").slice(0, 2).join("|") !== ctxKey.split("|").slice(0, 2).join("|")) this.finish(false); }
        const frames = this.space.frames(box);
        const sides = frames.filter(f => f.visible).map(f => f.side);
        this.renderer.setSide(sides.length > 1 ? "both" : (sides[0] ?? ctx.side), now);
        keep = this.renderer.advanceSides(now);
        this.purge(ctx, now);
        const strokes = this.store.scope(ctx.episode, ctx.scene);
        if (this.draw?.morph && this.stepMorph(now)) keep = true;
        else if (this.draw?.morph === null && this.draw.stroke.morphing) keep = false;
        keep = this.renderer.draw(frames, ctx, now, strokes, !this.inkVisible) || keep;
        const d = this.draw;
        if (d && !d.erase) {
          if (!d.locked && !d.noShape && this.prefs.shapes && d.stroke.pts.length > 8 && this.precision.held(now)) { if (!this.triggerShape()) d.noShape = true; }
          this.renderer.drawLive(d.stroke, { m: this.space.measure(d.frame, box) }, d.locked ? null : d.predicted, now);
          keep = true;
        } else if (d) keep = true;
        else if (!this.renderer.layers.live.empty) this.renderer.drawLive(null);
      }
      if (this.armed && this.draw) keep = true;
      this.renderer.recordFrame(performance.now() - started);
      this.errors = 0;
      if (keep || now < this.awake) this.wake(0);
    } catch (error) {
      this.errors++; this.layer.classList.remove("pen-cursor-on"); this.cursor.hide();
      if (this.errors < 4) setTimeout(() => this.wake(300), 120); else console.error("AURA PEN detenido", error);
    }
  }
  purge(ctx, now) {
    const T = (this.prefs.fade ?? 2.4) * 1000 + 400;
    for (const [key, list] of this.store.scopes) {
      for (let i = list.length - 1; i >= 0; i--) {
        const stroke = list[i];
        if (stroke.life === "ephemeral" && now - (stroke.t1 || stroke.born) > T) list.splice(i, 1);
      }
    }
  }
  perf() { return this.renderer.perf(); }
  annotations(episode) { return this.store.exportEpisode(episode); }
}

/* ---------- Panel ---------- */
class AuraPenPanel {
  constructor(plugin) {
    this.pen = plugin; this.panel = plugin.panel; this.body = this.panel.querySelector(".pen-body");
    this.build(); this.bind(); this.sync();
  }
  build() {
    const rows = AURA_PEN_ROWS.map(([key, label, min, max, step]) => `<label class="pen-row">${label}<output data-out="${key}"></output><input type="range" data-pref="${key}" min="${min}" max="${max}" step="${step}"></label>`).join("");
    const checks = AURA_PEN_CHECKS.map(([key, label]) => `<label class="pen-check"><input type="checkbox" data-pref="${key}"> ${label}</label>`).join("");
    const swatches = Object.entries(AuraPenPalette).map(([name, hex]) => `<button type="button" class="pen-swatch" data-color="${hex}" title="${name}" aria-label="Color ${name}" style="--c:${hex}"></button>`).join("");
    this.body.innerHTML = `
      <button id="pen-arm" type="button" aria-pressed="false">Pluma <kbd>P</kbd> <small>activar / desactivar</small></button>
      <label for="pen-preset">Preset</label>
      <select id="pen-preset" data-act="preset"><option value="precision">PRECISION</option><option value="organic">ORGANIC</option><option value="marker">MARKER</option><option value="laser">CINEMATIC LASER</option></select>
      <div class="pen-tips" role="group" aria-label="Punta">
        <button type="button" data-tip="precision">Precision <kbd>N</kbd></button><button type="button" data-tip="marker">Marker <kbd>P</kbd></button>
        <button type="button" data-tip="highlighter">Resaltador <kbd>L</kbd></button><button type="button" data-tip="laser">Láser</button>
      </div>
      <div class="pen-swatches" role="group" aria-label="Color de tinta">${swatches}<input type="color" data-act="custom" aria-label="Color personalizado"></div>
      <label class="pen-row">Grosor de la punta <output data-out="size"></output><input type="range" data-act="size" min="0.5" max="40" step="0.5"></label>
      <label class="pen-row">Opacidad <output data-out="opacity"></output><input type="range" data-act="opacity" min="5" max="100" step="1"></label>
      ${rows}
      <label>Grosor <select data-pref="policy"><option value="screen">Constante en pantalla</option><option value="content">Relativo al contenido</option></select></label>
      <label>Formas <select data-pref="shapeStyle"><option value="organic">Orgánicas</option><option value="exact">Exactas</option></select></label>
      <label>Tecla de microprecisión <input data-pref="microKey" maxlength="1" size="2" aria-label="Tecla de microprecisión"></label>
      ${checks}
      <div class="pen-actions">
        <button type="button" data-act="life">Tinta: <b data-out="life"></b> <kbd>E</kbd></button>
        <button type="button" data-act="eraser" aria-pressed="false">Borrador <kbd>G</kbd></button>
        <button type="button" data-act="undo">Deshacer</button><button type="button" data-act="redo">Rehacer</button>
        <button type="button" data-act="hide" aria-pressed="false">Ocultar tinta</button>
        <button type="button" data-act="clear-scene">Limpiar escena</button><button type="button" data-act="clear-episode">Limpiar episodio</button>
      </div>
      <fieldset class="pen-calib"><legend>Calibración</legend><canvas id="pen-pad" width="260" height="110" aria-label="Zona de prueba"></canvas>
        <button type="button" data-act="pad-clear">Borrar zona</button></fieldset>
      <div class="pen-actions">
        <button type="button" data-act="export-prefs">Exportar preferencias</button><button type="button" data-act="import-prefs">Importar preferencias</button>
        <button type="button" data-act="export-ink">Exportar tinta del episodio</button><button type="button" data-act="reset">Restaurar valores</button>
      </div>
      <input id="pen-file" type="file" accept=".json,application/json" hidden>
      <p class="pen-status" role="status"></p>`;
    this.pad = this.body.querySelector("#pen-pad"); this.status = this.body.querySelector(".pen-status");
    this.padPrecision = new AuraPenPrecision(this.pen.prefs); this.padStrokes = [];
  }
  bind() {
    const pen = this.pen, body = this.body, prefs = pen.prefs;
    body.addEventListener("input", e => {
      const t = e.target;
      if (t.dataset.pref) {
        const key = t.dataset.pref;
        prefs[key] = t.type === "checkbox" ? t.checked : t.type === "range" ? t.valueAsNumber : t.value;
        if (key === "microKey") { prefs.microKey = /^[a-z0-9]$/i.test(t.value) ? t.value.toLowerCase() : "q"; }
        Object.assign(prefs, AuraPenPrefs.merge(prefs)); pen.changed();
      } else if (t.dataset.act === "size") { prefs.tips[prefs.tip].size = t.valueAsNumber; pen.changed(); }
      else if (t.dataset.act === "opacity") { prefs.tips[prefs.tip].opacity = t.valueAsNumber / 100; pen.changed(); }
      else if (t.dataset.act === "custom") { pen.setTipColor(t.value); pen.changed(); }
    });
    body.addEventListener("change", e => { if (e.target.dataset.act === "preset") { AuraPenPrefs.applyPreset(prefs, e.target.value); pen.tool = "pen"; pen.changed(); pen.sfx("select"); } });
    body.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.id === "pen-arm") return pen.arm(!pen.armed);
      if (b.dataset.tip) { if (b.dataset.tip === "laser") { AuraPenPrefs.applyPreset(prefs, "laser"); pen.tool = "pen"; pen.changed(); } else pen.setTip(b.dataset.tip, prefs.preset === "laser" ? { life: "fixed", preset: "organic" } : {}); if (!pen.armed) pen.arm(true); return; }
      if (b.dataset.color) { pen.setTipColor(b.dataset.color); return pen.changed(); }
      const act = b.dataset.act;
      if (act === "life") { prefs.life = prefs.life === "fixed" ? "ephemeral" : "fixed"; pen.changed(); }
      else if (act === "eraser") { if (!pen.armed) pen.arm(true); pen.setTool(pen.tool === "eraser" ? "pen" : "eraser"); }
      else if (act === "undo") pen.undo(); else if (act === "redo") pen.redo();
      else if (act === "hide") { pen.inkVisible = !pen.inkVisible; pen.renderer.invalidate(); pen.wake(300); this.sync(); }
      else if (act === "clear-scene") this.confirm(b, () => this.say(pen.clearScene() + " trazos retirados de la escena."));
      else if (act === "clear-episode") this.confirm(b, () => this.say(pen.clearEpisode() + " trazos retirados del episodio."));
      else if (act === "pad-clear") { this.padStrokes = []; this.drawPad(); }
      else if (act === "export-prefs") this.download("aura-pen-preferencias.json", { format: "AURA_PEN_PREFS", version: 1, prefs: structuredClone(prefs) });
      else if (act === "export-ink") { const c = pen.space.context(); if (c) { pen.store.flush(c.episode); this.download("aura-pen-tinta-" + c.episode.replace(/[^\w-]+/g, "_") + ".json", pen.annotations(c.episode)); } }
      else if (act === "import-prefs") { this.importKind = "prefs"; this.body.querySelector("#pen-file").click(); }
      else if (act === "reset") { pen.replacePrefs(AuraPenPrefs.merge(null)); pen.changed(); this.say("Valores restaurados."); }
    });
    body.querySelector("#pen-file").addEventListener("change", async e => {
      const file = e.target.files[0]; e.target.value = "";
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (data?.format !== "AURA_PEN_PREFS" || data.version !== 1) throw new Error("Elegí un archivo de preferencias de AURA PEN.");
        pen.replacePrefs(AuraPenPrefs.merge(data.prefs)); pen.changed(); this.say("Preferencias importadas.");
      } catch (error) { this.say(error.message); }
    });
    const pad = this.pad;
    pad.addEventListener("pointerdown", e => {
      pad.setPointerCapture(e.pointerId); const p = this.padPoint(e);
      this.padPrecision.reset(); this.padPrecision.update(p.x, p.y, e.timeStamp, { drawing: true, micro: pen.micro, bounds: { w: pad.width, h: pad.height } });
      this.padPrecision.begin(); this.padStroke = { pts: [], tip: prefs.tip, size: prefs.tips[prefs.tip].size, color: pen.tipColor(), opacity: prefs.tips[prefs.tip].opacity };
      this.padStrokes.push(this.padStroke); this.padAdd(e);
    });
    pad.addEventListener("pointermove", e => { if (this.padStroke) for (const ev of (e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e])) this.padAdd(ev); });
    for (const type of ["pointerup", "pointercancel"]) pad.addEventListener(type, () => { this.padStroke = null; });
    this.drawPad();
  }
  padPoint(e) { const r = this.pad.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.pad.width / r.width, y: (e.clientY - r.top) * this.pad.height / r.height }; }
  padAdd(e) {
    const p = this.padPoint(e), pen = this.pen;
    this.padPrecision.update(p.x, p.y, e.timeStamp, { drawing: true, micro: pen.micro, bounds: { w: this.pad.width, h: this.pad.height } });
    const tip = this.padPrecision.ink(e.timeStamp);
    this.padStroke.pts.push([tip.x / this.pad.width, tip.y / this.pad.width, e.pointerType === "pen" && e.pressure > 0 ? e.pressure : .5]);
    this.drawPad();
  }
  drawPad() {
    const ctx = this.pad.getContext("2d"), prefs = this.pen.prefs;
    ctx.clearRect(0, 0, this.pad.width, this.pad.height);
    ctx.fillStyle = "#0e0e0e"; ctx.fillRect(0, 0, this.pad.width, this.pad.height);
    if (prefs.calib) { ctx.strokeStyle = "#ffffff22"; ctx.lineWidth = 1; for (let x = 20; x < this.pad.width; x += 20) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.pad.height); ctx.stroke(); } for (let y = 20; y < this.pad.height; y += 20) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.pad.width, y); ctx.stroke(); } }
    for (const stroke of this.padStrokes) {
      if (!stroke.pts.length) continue;
      const options = AuraPenStroke.options(prefs, stroke.tip, stroke.size, 1, { last: stroke !== this.padStroke });
      const poly = AuraPenStroke.outline(stroke.pts, this.pad.width, 0, 0, options);
      ctx.globalAlpha = stroke.opacity; ctx.fillStyle = stroke.color; ctx.fill(AuraPenStroke.path(poly));
    }
    ctx.globalAlpha = 1;
  }
  confirm(button, action) {
    if (button.dataset.armed) { clearTimeout(button.timer); delete button.dataset.armed; button.textContent = button.dataset.label; action(); return; }
    button.dataset.label = button.textContent; button.dataset.armed = "1"; button.textContent = "Confirmar";
    button.timer = setTimeout(() => { delete button.dataset.armed; button.textContent = button.dataset.label; }, 3000);
  }
  download(name, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: name });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    navigator.clipboard?.writeText(JSON.stringify(data)).then(() => this.say("Archivo generado y copiado al portapapeles (si el navegador bloquea la descarga, pegalo en un .json)."), () => {});
  }
  say(text) { this.status.textContent = text; }
  count() { const c = this.pen.space.context(); if (c) this.say(this.pen.store.count(c.episode) + " trazos fijos en este episodio."); }
  sync() {
    const pen = this.pen, prefs = pen.prefs, body = this.body;
    body.querySelector("#pen-arm").setAttribute("aria-pressed", String(pen.armed));
    body.querySelector("#pen-preset").value = prefs.preset in AuraPenPresets ? prefs.preset : "organic";
    for (const input of body.querySelectorAll("[data-pref]")) {
      const key = input.dataset.pref;
      if (input.type === "checkbox") input.checked = Boolean(prefs[key]); else if (document.activeElement !== input || input.type !== "text") input.value = prefs[key];
      const row = AURA_PEN_ROWS.find(r => r[0] === key), out = body.querySelector(`[data-out="${key}"]`);
      if (out && row) out.textContent = row[5](prefs[key]);
    }
    const conf = prefs.tips[prefs.tip];
    body.querySelector("[data-act=size]").value = conf.size; body.querySelector("[data-out=size]").textContent = conf.size + " px";
    body.querySelector("[data-act=opacity]").value = Math.round(conf.opacity * 100); body.querySelector("[data-out=opacity]").textContent = Math.round(conf.opacity * 100) + " %";
    body.querySelector("[data-act=custom]").value = pen.tipColor();
    body.querySelector("[data-out=life]").textContent = prefs.life === "fixed" ? "fija" : "efímera";
    for (const b of body.querySelectorAll("[data-tip]")) b.setAttribute("aria-pressed", String(b.dataset.tip === "laser" ? prefs.preset === "laser" : b.dataset.tip === prefs.tip && prefs.preset !== "laser"));
    for (const b of body.querySelectorAll("[data-color]")) b.setAttribute("aria-pressed", String(b.dataset.color.toLowerCase() === pen.tipColor().toLowerCase()));
    body.querySelector("[data-act=eraser]").setAttribute("aria-pressed", String(pen.tool === "eraser"));
    body.querySelector("[data-act=hide]").setAttribute("aria-pressed", String(!pen.inkVisible));
    for (const toggle of pen.toggles ?? []) toggle.setAttribute("aria-pressed", String(pen.armed));
    this.drawPad();
  }
}
