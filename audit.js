"use strict";

/* AURA AUDIT · herramienta de auditoría comercial del Studio.
   Independiente del pincel (AURA PEN): objetos editables, categorías configurables, anclados a coordenadas de la ficha (no de la pantalla).
   Reutiliza de AURA PEN solo la geometría (AuraPenSpace: medición del iframe, normalización) y la selección con clic derecho (selectAt). */
class AuraAudit {
  constructor({ canvas, pen, direction, session, comparison, panel, toggle, hooks = {} }) {
    Object.assign(this, { canvas, pen, direction, session, comparison, panel, toggle, hooks });
    this.space = pen.space;
    this.tool = "select"; this.armed = false; this.sel = null; this.drag = null; this.undo = []; this.redo = []; this.key = ""; this.data = AuraAuditShapes.emptyAudit("");
    this.rev = 0; this.lastPaint = ""; this.until = 0; this.raf = 0; this.rafCount = 0; this.focus = null; this.loaded = false;
    this.svg = document.createElementNS(AuraAuditShapes.NS, "svg");
    this.svg.id = "audit-layer"; this.svg.classList.add("audit-layer"); this.svg.setAttribute("aria-hidden", "true");
    this.canvas.appendChild(this.svg);
    this.bind(); this.buildPanel();
    this.syncKey(true);
    setInterval(() => this.poll(), 350);
  }

  /* ---------- contexto y persistencia ---------- */
  ctxKey() { const c = this.space.context(); return c ? c.episode + "|" + c.scene : ""; }
  async syncKey(force = false) {
    const key = this.ctxKey();
    if (!force && key === this.key) return;
    await this.flush();
    this.key = key; this.sel = null; this.undo = []; this.redo = []; this.loaded = false;
    this.data = AuraAuditShapes.emptyAudit(key);
    if (key) { try { const saved = await this.session.lab("audit:" + key); if (this.key === key && saved) this.data = AuraAuditShapes.sanitize({ ...saved, episode: key }); } catch { /* sin almacenamiento */ } }
    this.loaded = true; this.touch(); this.refreshPanel(); this.wake(600);
  }
  touch() { this.rev++; this.data.updatedAt = Date.now(); this.dirty = true; clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => this.flush(), 450); this.hooks.changed?.(this); }
  async flush() {
    clearTimeout(this.saveTimer);
    if (!this.dirty || !this.key || !this.loaded) return;
    this.dirty = false;
    try { await this.session.lab("audit:" + this.key, structuredClone(this.data)); this.say("Auditoría guardada automáticamente."); } catch { this.say("No se pudo guardar localmente.", true); }
  }
  snapshot() { return structuredClone(this.data); }
  replace(next) { this.data = AuraAuditShapes.sanitize({ ...next, episode: this.key }); this.sel = null; this.touch(); this.refreshPanel(); this.wake(300); }

  /* ---------- historial ---------- */
  push() { this.undo.push(JSON.stringify(this.data)); if (this.undo.length > 120) this.undo.shift(); this.redo.length = 0; }
  restore(json) { this.data = AuraAuditShapes.sanitize({ ...JSON.parse(json), episode: this.key }); if (!this.get(this.sel)) this.sel = null; this.touch(); this.refreshPanel(); this.wake(300); }
  doUndo() { if (!this.undo.length) return; this.redo.push(JSON.stringify(this.data)); this.restore(this.undo.pop()); }
  doRedo() { if (!this.redo.length) return; this.undo.push(JSON.stringify(this.data)); this.restore(this.redo.pop()); }
  get(id) { return this.data.items.find(i => i.id === id); }
  nextId() { return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ---------- modo ---------- */
  setArmed(on) {
    on = Boolean(on);
    if (on === this.armed) return;
    if (on && this.pen.armed) this.pen.arm(false);
    this.armed = on;
    if (on && this.data.settings.hideAll) { this.data.settings.hideAll = false; this.touch(); }
    this.svg.classList.toggle("armed", on); this.svg.dataset.tool = this.tool;
    if (on) this.panel.open = true;
    this.toggle?.setAttribute("aria-pressed", String(on));
    this.panel.querySelector('[data-au="arm"]')?.setAttribute("aria-pressed", String(on));
    if (!on) this.drag = null;
    this.refreshPanel(); this.wake(300);
  }
  setTool(tool) { this.tool = tool; this.svg.dataset.tool = tool; if (tool !== "select") this.sel = null; if (!this.armed) this.setArmed(true); this.refreshPanel(); this.wake(200); }
  say(text, warn = false) { const out = this.panel.querySelector(".au-status"); if (out) { out.textContent = text; out.dataset.warn = warn ? "1" : ""; } }

  /* ---------- geometría ---------- */
  frameInfo() {
    const box = this.space.box, list = this.space.frames(box);
    const entry = list.find(f => f.side === 0 && f.visible) ?? list.find(f => f.visible) ?? list[0];
    if (!entry) return null;
    return { box, m: entry.m, entry };
  }
  toNorm(e, info) { const p = this.space.local(e.clientX, e.clientY, info.box); return this.space.toContent(p.x, p.y, info.m); }
  mapper(info) { const { m } = info; return { pt: (nx, ny) => this.space.toLocal(nx, ny, m), k: m.s, A: m.A }; }
  anchorAt(nx, ny, info) {
    try {
      const doc = info.m.frame.contentDocument, win = info.m.frame.contentWindow, W = info.m.W;
      const x = nx * W - win.scrollX, y = ny * W - win.scrollY;
      if (x < 0 || y < 0 || x > win.innerWidth || y > win.innerHeight) return null;
      let node = doc.elementFromPoint(x, y);
      if (!node || node === doc.documentElement || node === doc.body) return null;
      const label = node.getAttribute("data-aura-role") || node.tagName.toLowerCase();
      const path = []; for (let n = node; n && n !== doc.body && path.length < 4; n = n.parentElement) path.unshift(n.tagName.toLowerCase() + (n.id ? "#" + n.id : n.classList[0] ? "." + n.classList[0] : ""));
      return { sel: path.join(" > "), text: (node.innerText || node.alt || "").trim().replace(/\s+/g, " ").slice(0, 120), role: label };
    } catch { return null; }
  }

  /* ---------- pintura ---------- */
  wake(ms = 900) { this.until = Math.max(this.until, performance.now() + ms); if (!this.raf) this.raf = requestAnimationFrame(t => this.loop(t)); }
  loop() { this.raf = 0; this.rafCount++; this.paint(); if (performance.now() < this.until) this.raf = requestAnimationFrame(t => this.loop(t)); }
  poll() {
    if (!this.loaded && !this.key) { this.syncKey(); return; }
    if (this.ctxKey() !== this.key) { this.syncKey(); return; }
    if (!this.data.items.length && !this.armed) return;
    const info = this.frameInfo(); const sig = info ? info.m.key + "|" + info.box.width : "";
    if (sig !== this.lastSig) { this.lastSig = sig; this.wake(500); }
  }
  paint() {
    const info = this.frameInfo();
    const svg = this.svg;
    if (!info) { svg.replaceChildren(); this.lastPaint = ""; return; }
    const { box, m } = info;
    const sig = [m.key, box.width, box.height, this.rev, this.sel, this.focus, this.armed, this.tool, this.drag?.rev ?? ""].join("|");
    if (sig === this.lastPaint) return;
    this.lastPaint = sig;
    svg.setAttribute("viewBox", `0 0 ${box.w} ${box.h}`); svg.setAttribute("width", box.w); svg.setAttribute("height", box.h);
    const map = this.mapper(info), frag = document.createDocumentFragment();
    svg.dataset.hideRecord = this.data.settings.hideOnRecord ? "1" : "";
    for (const item of this.data.items) {
      if (!AuraAuditShapes.visible(this.data, item)) continue;
      const g = AuraAuditShapes.draw(frag, this.data, item, map, { interactive: this.armed && this.tool === "select", focus: item.id === this.focus || item.id === this.sel, dim: this.focus && item.id !== this.focus && !this.armed });
      if (item.id === this.sel) g.dataset.selected = "1";
    }
    if (this.drag?.preview) AuraAuditShapes.draw(frag, this.data, this.drag.preview, map, {});
    const sel = this.armed && this.tool === "select" ? this.get(this.sel) : null;
    if (sel && AuraAuditShapes.visible(this.data, sel)) this.handles(frag, sel, map);
    svg.replaceChildren(frag);
  }
  handles(parent, item, map) {
    const mk = (x, y, id) => { const h = document.createElementNS(AuraAuditShapes.NS, "rect"); const s = 9; for (const [a, v] of Object.entries({ x: x - s / 2, y: y - s / 2, width: s, height: s, rx: 2, fill: "#fff", stroke: "#111", "stroke-width": 1.5, "data-h": id, style: "pointer-events:all;cursor:" + (id.length === 2 ? id + "-resize" : "move") })) h.setAttribute(a, v); parent.appendChild(h); };
    if (AuraAuditShapes.isLine(item)) { const [x1, y1] = map.pt(item.x, item.y), [x2, y2] = map.pt(item.x2, item.y2); mk(x1, y1, "p1"); mk(x2, y2, "p2"); return; }
    if (item.type === "marker") return;
    const [x1, y1] = map.pt(item.x, item.y), [x2, y2] = map.pt(item.x + item.w, item.y + item.h);
    const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), b = Math.max(y1, y2), cx = (l + r) / 2, cy = (t + b) / 2;
    for (const [x, y, id] of [[l, t, "nw"], [cx, t, "n"], [r, t, "ne"], [r, cy, "e"], [r, b, "se"], [cx, b, "s"], [l, b, "sw"], [l, cy, "w"]]) mk(x, y, id);
    if (item.type === "label") { const [lx, ly] = map.pt(item.cx, item.cy); mk(lx, ly, "card"); mk(lx + item.cw * map.A, ly, "cw"); }
  }

  /* ---------- puntero ---------- */
  bind() {
    const svg = this.svg;
    svg.addEventListener("pointerdown", e => this.onDown(e));
    svg.addEventListener("pointermove", e => this.onMove(e));
    svg.addEventListener("pointerup", e => this.onUp(e));
    svg.addEventListener("pointercancel", () => { this.drag = null; this.wake(200); });
    svg.addEventListener("dblclick", e => { const id = e.target.closest?.("[data-id]")?.dataset.id; if (id) { this.select(id); this.panel.querySelector('[data-f="title"]')?.focus(); } });
    svg.addEventListener("contextmenu", e => { if (this.armed) e.preventDefault(); });
    svg.addEventListener("wheel", e => this.onWheel(e), { passive: false });
    new ResizeObserver(() => this.wake(400)).observe(this.canvas);
    const mutate = new MutationObserver(() => this.wake(Math.max(1200, (this.direction.duration || 800) + 600)));
    for (const camera of this.canvas.querySelectorAll(".camera")) mutate.observe(camera, { attributes: true, attributeFilter: ["style", "class"] });
    mutate.observe(this.comparison.element, { attributes: true, attributeFilter: ["style", "data-mode", "hidden"] });
    window.addEventListener("resize", () => this.wake(400));
    this.docs = new WeakSet();
    const hook = frame => { try { const doc = frame.contentDocument; if (!doc || this.docs.has(doc)) return; this.docs.add(doc); doc.defaultView.addEventListener("keydown", e => this.onKey(e), true); doc.defaultView.addEventListener("scroll", () => this.wake(300), { passive: true }); } catch { /* origen distinto */ } };
    for (const frame of this.canvas.querySelectorAll("iframe")) { frame.addEventListener("load", () => { hook(frame); this.wake(500); }); hook(frame); }
    this.comparison.addEventListener?.("geometry", () => this.wake(700));
  }
  onWheel(e) {
    if (!this.armed) return;
    e.preventDefault();
    if (this.drag) return;
    const pen = this.pen;
    if (pen.comparison.active) { pen.comparison.element.dispatchEvent(new WheelEvent("wheel", e)); return; }
    const frame = pen.frame, rect = frame.getBoundingClientRect(), k = rect.width / Math.max(1, frame.offsetWidth) || 1;
    const like = { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, clientX: (e.clientX - rect.left) / k, clientY: (e.clientY - rect.top) / k, preventDefault() {} };
    if (e.ctrlKey || e.metaKey || this.direction.zoomTarget) this.direction.wheelCamera(like);
    else { const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? frame.clientHeight : 1; frame.contentWindow?.scrollBy({ top: (e.deltaY || e.deltaX) * unit, behavior: "instant" }); }
    this.wake(900);
  }
  onDown(e) {
    if (!this.armed) return;
    if (e.button === 2) { e.preventDefault(); this.pen.selectAt?.(e); return; }       // clic derecho = selección y zoom cinematográfico existentes
    if (e.button === 1) { this.direction.handButton?.(e); return; }
    if (e.button !== 0) return;
    const info = this.frameInfo(); if (!info) return;
    const target = e.target, handle = target.closest?.("[data-h]")?.dataset.h, hitId = target.closest?.("[data-hit]")?.dataset.hit ?? target.closest?.("[data-id]")?.dataset.id;
    const [nx, ny] = this.toNorm(e, info);
    this.svg.setPointerCapture?.(e.pointerId);
    if (this.tool === "select") {
      if (handle && this.sel) { this.begin("resize", e, info, nx, ny, handle); return; }
      if (hitId) { this.select(hitId); this.begin(target.closest?.("[data-card]") ? "card" : "move", e, info, nx, ny); return; }
      this.select(null); return;
    }
    // herramienta de dibujo
    const item = this.blank(this.tool, nx, ny, info);
    this.drag = { mode: "create", info, x0: nx, y0: ny, preview: item, px0: e.clientX, py0: e.clientY, rev: 0 };
    this.wake(300);
  }
  begin(mode, e, info, nx, ny, handle) {
    const item = this.get(this.sel); if (!item) return;
    this.push();
    this.drag = { mode, info, x0: nx, y0: ny, start: JSON.parse(JSON.stringify(item)), handle, moved: false, rev: 0, px0: e.clientX, py0: e.clientY };
  }
  blank(type, nx, ny, info) {
    const cat = this.data.categories.find(c => c.id === this.curCat)?.id ?? this.data.categories[0].id;
    const item = { id: this.nextId(), n: 0, type, x: nx, y: ny, w: 0, h: 0, x2: nx, y2: ny, cx: nx + .03, cy: ny - .1, cw: .5, cat, title: "", desc: "", rec: "", prio: null, color: null, sw: 3, opacity: 1, fill: type === "highlight" ? .35 : 0, hidden: false, anchor: null };
    item.n = this.data.seq + 1; void info; return item;
  }
  onMove(e) {
    const d = this.drag; if (!d || !this.armed) return;
    const info = this.frameInfo(); if (!info) return;
    const [nx, ny] = this.toNorm(e, info), dx = nx - d.x0, dy = ny - d.y0;
    if (d.mode === "create") {
      const it = d.preview;
      if (AuraAuditShapes.isLine(it)) { it.x2 = nx; it.y2 = ny; if (e.shiftKey) { const a = Math.atan2(dy, dx), snap = Math.round(a / (Math.PI / 4)) * Math.PI / 4, len = Math.hypot(dx, dy); it.x2 = d.x0 + len * Math.cos(snap); it.y2 = d.y0 + len * Math.sin(snap); } }
      else { it.w = dx; it.h = dy; if (e.shiftKey && (it.type === "rect" || it.type === "ellipse")) it.h = Math.sign(dy || 1) * Math.abs(dx); }
      d.rev++; this.wake(100); return;
    }
    const s = d.start, it = this.get(this.sel); if (!it) return;
    if (!d.moved && Math.hypot(e.clientX - d.px0, e.clientY - d.py0) < 3) return;
    d.moved = true;
    const A = info.m.A;
    if (d.mode === "move") {
      it.x = s.x + dx; it.y = s.y + dy; it.x2 = s.x2 + dx; it.y2 = s.y2 + dy; it.cx = s.cx + dx; it.cy = s.cy + dy;
    } else if (d.mode === "card") { it.cx = s.cx + dx; it.cy = s.cy + dy; }
    else if (d.mode === "resize") {
      const h = d.handle;
      if (h === "p1") { it.x = s.x + dx; it.y = s.y + dy; } else if (h === "p2") { it.x2 = s.x2 + dx; it.y2 = s.y2 + dy; }
      else if (h === "card") { it.cx = s.cx + dx; it.cy = s.cy + dy; } else if (h === "cw") it.cw = AuraAuditShapes.clamp(s.cw + dx, .2, 1);
      else {
        let x1 = Math.min(s.x, s.x + s.w), y1 = Math.min(s.y, s.y + s.h), x2 = Math.max(s.x, s.x + s.w), y2 = Math.max(s.y, s.y + s.h);
        if (h.includes("w")) x1 += dx; if (h.includes("e")) x2 += dx; if (h.includes("n")) y1 += dy; if (h.includes("s")) y2 += dy;
        it.x = Math.min(x1, x2); it.w = Math.abs(x2 - x1); it.y = Math.min(y1, y2); it.h = Math.abs(y2 - y1);
      }
    }
    void A; d.rev++; this.rev++; this.wake(100);
  }
  onUp(e) {
    const d = this.drag; this.drag = null;
    this.svg.releasePointerCapture?.(e.pointerId);
    if (!d) return;
    if (d.mode === "create") {
      const it = d.preview, info = d.info, px = Math.hypot(e.clientX - d.px0, e.clientY - d.py0);
      const k = info.m.s, W = info.m.W;
      const click = px < 5;
      if (click) {
        if (it.type === "marker") { /* se queda en el punto */ }
        else if (it.type === "text") { it.w = .38; it.h = .1; }
        else if (it.type === "label") { it.w = .3; it.h = .09; it.x -= .15; it.y -= .045; it.cx = it.x + .02; it.cy = it.y - .16; }
        else if (it.type === "rect" || it.type === "ellipse" || it.type === "highlight") { it.w = .3; it.h = .08; it.x -= .15; it.y -= .04; }
        else { it.x2 = it.x + .25; it.y2 = it.y; }
      } else if (!AuraAuditShapes.isLine(it) && it.type !== "marker") { if (it.w < 0) { it.x += it.w; it.w = -it.w; } if (it.h < 0) { it.y += it.h; it.h = -it.h; } }
      if (!AuraAuditShapes.isLine(it) && it.type !== "marker" && (it.w * W * k < 6 || it.h * W * k < 6) && !click) { this.wake(200); return; }
      this.push();
      it.n = ++this.data.seq; it.anchor = this.anchorAt(it.x + (it.w || 0) / 2, it.y + (it.h || 0) / 2, info);
      this.data.items.push(it); this.sel = it.id; this.touch();
      if (!e.shiftKey) this.tool = "select", this.svg.dataset.tool = "select";
      this.refreshPanel(); this.wake(300);
      return;
    }
    if (d.moved) { this.touch(); this.refreshPanel(); } else this.undo.pop();
    this.wake(200);
  }

  /* ---------- teclado ---------- */
  onKey(e) {
    if (!this.armed) return;
    if (e.target.closest?.("input,textarea,select,[contenteditable]")) { if (e.key === "Escape") e.target.blur(); return; }
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    let handled = true;
    if (mod && k === "z") e.shiftKey ? this.doRedo() : this.doUndo();
    else if (mod && k === "y") this.doRedo();
    else if (mod && k === "d") this.duplicate();
    else if (k === "enter" && this.sel) this.panel.querySelector('[data-f="title"]')?.focus();
    else if (k === "delete" || k === "backspace") this.remove();
    else if (k === "escape") { if (this.drag) { this.drag = null; this.wake(100); } else if (this.sel) this.select(null); else this.setArmed(false); }
    else if (!mod && !e.altKey && AuraAudit.hotkeys[k]) this.setTool(AuraAudit.hotkeys[k]);
    else if (!mod && this.sel && k.startsWith("arrow")) { const it = this.get(this.sel), step = (e.shiftKey ? .02 : .004) * (k === "arrowleft" || k === "arrowup" ? -1 : 1); this.push(); if (k === "arrowleft" || k === "arrowright") { it.x += step; it.x2 += step; it.cx += step; } else { it.y += step; it.y2 += step; it.cy += step; } this.touch(); this.wake(100); }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); }
  }

  /* ---------- operaciones ---------- */
  select(id) { this.sel = id; if (id) this.panel.open = true; this.refreshPanel(); this.wake(150); }
  duplicate() { const it = this.get(this.sel); if (!it) return; this.push(); const copy = { ...JSON.parse(JSON.stringify(it)), id: this.nextId(), n: ++this.data.seq }; for (const key of ["x", "x2", "cx"]) copy[key] += .03; for (const key of ["y", "y2", "cy"]) copy[key] += .03; this.data.items.push(copy); this.sel = copy.id; this.touch(); this.refreshPanel(); this.wake(150); }
  remove() { const it = this.get(this.sel); if (!it) return; this.push(); this.data.items = this.data.items.filter(i => i.id !== it.id); this.sel = null; this.touch(); this.refreshPanel(); this.wake(150); }
  front() { const it = this.get(this.sel); if (!it) return; this.push(); this.data.items = this.data.items.filter(i => i !== it).concat(it); this.touch(); this.wake(100); }
  /* Lleva la ficha hasta una observación y la resalta. */
  reveal(id) {
    const it = this.get(id); if (!it) return;
    const info = this.frameInfo(); if (!info) return;
    const b = AuraAuditShapes.bounds(it), win = info.m.frame.contentWindow, W = info.m.W;
    if (this.direction.zoomTarget) this.direction.releaseZoom?.(false, false);
    win?.scrollTo({ top: Math.max(0, (b.y + b.h / 2) * W - win.innerHeight / 3), behavior: "instant" });
    this.focus = id; this.wake(2400); clearTimeout(this.focusTimer); this.focusTimer = setTimeout(() => { this.focus = null; this.wake(200); }, 2200);
  }
  setField(field, value) {
    const it = this.get(this.sel); if (!it) return;
    if (this.fieldStamp !== this.sel + field) { this.push(); this.fieldStamp = this.sel + field; clearTimeout(this.fieldTimer); }
    clearTimeout(this.fieldTimer); this.fieldTimer = setTimeout(() => { this.fieldStamp = ""; }, 1200);
    it[field] = value; this.touch(); this.refreshList(); this.wake(100);
  }

  /* ---------- panel ---------- */
  buildPanel() {
    const body = this.panel.querySelector(".au-body");
    const tools = [["select", "Seleccionar", "v"], ["rect", "Rectángulo", "r"], ["ellipse", "Elipse", "e"], ["arrow", "Flecha", "a"], ["line", "Línea", "l"], ["highlight", "Resaltador", "h"], ["marker", "Marcador", "n"], ["text", "Texto", "t"], ["label", "Etiqueta", "g"]];
    body.innerHTML = `
      <div class="au-row"><button type="button" data-au="arm" aria-pressed="false">Herramienta activa <kbd>U</kbd></button>
        <button type="button" data-au="hide" aria-pressed="false" title="Ocultar todas las anotaciones (producción de contenido)">Ocultar todo</button></div>
      <div class="au-tools" role="toolbar" aria-label="Herramientas de auditoría">${tools.map(([t, n, k]) => `<button type="button" data-au-tool="${t}" title="${n} (${k.toUpperCase()})" aria-pressed="false">${n}<kbd>${k.toUpperCase()}</kbd></button>`).join("")}</div>
      <div class="au-cats" aria-label="Categoría de la próxima anotación"></div>
      <details class="au-catedit"><summary>Editar categorías</summary><div class="au-catlist"></div><button type="button" data-au="addcat">Añadir categoría</button></details>
      <div class="au-inspector" hidden></div>
      <label class="pen-check"><input type="checkbox" data-au="hiderec"> Ocultar anotaciones al grabar / Clean Output</label>
      <div class="au-listhead"><strong>Observaciones</strong><span class="au-count"></span></div>
      <ol class="au-list"></ol>
      <div class="au-row"><button type="button" data-au="undo">Deshacer</button><button type="button" data-au="redo">Rehacer</button><button type="button" data-au="export">Exportar JSON</button></div>
      <p class="au-status pen-status" role="status"></p>`;
    this.panel.addEventListener("click", e => {
      const b = e.target.closest("button,li[data-id]"); if (!b) return;
      if (b.dataset.auTool) return this.setTool(b.dataset.auTool);
      if (b.dataset.cat) { this.curCat = b.dataset.cat; if (this.sel) { this.push(); this.get(this.sel).cat = b.dataset.cat; this.touch(); } this.refreshPanel(); return this.wake(100); }
      const a = b.dataset.au;
      if (a === "arm") this.setArmed(!this.armed);
      else if (a === "hide") { this.data.settings.hideAll = !this.data.settings.hideAll; this.touch(); this.refreshPanel(); this.wake(100); }
      else if (a === "undo") this.doUndo(); else if (a === "redo") this.doRedo();
      else if (a === "export") this.exportJSON();
      else if (a === "addcat") { this.data.categories.push({ id: "c" + Date.now().toString(36), name: "Nueva categoría", color: "#06b6d4" }); this.touch(); this.refreshPanel(); }
      else if (a === "dup") this.duplicate(); else if (a === "del") this.remove(); else if (a === "front") this.front();
      else if (a === "delcat") { const id = b.dataset.id; if (this.data.categories.length > 1) { this.push(); this.data.categories = this.data.categories.filter(c => c.id !== id); const fb = this.data.categories[0].id; for (const it of this.data.items) if (it.cat === id) it.cat = fb; this.touch(); this.refreshPanel(); this.wake(100); } }
      else if (a === "eye") { const it = this.get(b.dataset.id); it.hidden = !it.hidden; this.touch(); this.refreshPanel(); this.wake(100); }
      else if (a === "cateye") { const id = b.dataset.id, h = this.data.settings.hiddenCats; this.data.settings.hiddenCats = h.includes(id) ? h.filter(x => x !== id) : [...h, id]; this.touch(); this.refreshPanel(); this.wake(100); }
      else if (b.matches("li[data-id]") && !e.target.closest("button")) { this.select(b.dataset.id); this.reveal(b.dataset.id); }
    });
    this.panel.addEventListener("input", e => {
      const t = e.target;
      if (t.dataset.f) { const v = t.type === "range" ? +t.value : t.type === "checkbox" ? t.checked : t.value; this.setField(t.dataset.f, t.dataset.f === "prio" && !v ? null : t.dataset.f === "color" && t.dataset.auto ? null : v); }
      else if (t.dataset.cn) { const c = this.data.categories.find(x => x.id === t.dataset.cn); c.name = t.value.slice(0, 60); this.touch(); this.refreshCats(); this.refreshList(); }
      else if (t.dataset.cc) { const c = this.data.categories.find(x => x.id === t.dataset.cc); c.color = t.value; this.touch(); this.refreshCats(); this.refreshList(); this.wake(100); }
      else if (t.dataset.au === "hiderec") { this.data.settings.hideOnRecord = t.checked; this.touch(); this.wake(100); }
    });
  }
  refreshPanel() { this.refreshTools(); this.refreshCats(); this.refreshCatEdit(); this.refreshInspector(); this.refreshList(); this.panel.querySelector('[data-au="hide"]')?.setAttribute("aria-pressed", String(this.data.settings.hideAll)); const h = this.panel.querySelector('[data-au="hiderec"]'); if (h) h.checked = this.data.settings.hideOnRecord; this.toggle?.setAttribute("aria-pressed", String(this.armed)); this.panel.querySelector('[data-au="arm"]')?.setAttribute("aria-pressed", String(this.armed)); }
  refreshTools() { for (const b of this.panel.querySelectorAll("[data-au-tool]")) b.setAttribute("aria-pressed", String(this.armed && b.dataset.auTool === this.tool)); }
  refreshCats() {
    const box = this.panel.querySelector(".au-cats"); if (!box) return;
    this.curCat = this.data.categories.some(c => c.id === this.curCat) ? this.curCat : this.data.categories[0].id;
    const current = this.get(this.sel)?.cat ?? this.curCat;
    box.replaceChildren(...this.data.categories.map(c => { const b = document.createElement("button"); b.type = "button"; b.dataset.cat = c.id; b.className = "au-chip"; b.style.setProperty("--c", c.color); b.textContent = c.name; b.setAttribute("aria-pressed", String(c.id === current)); return b; }));
  }
  refreshCatEdit() {
    const box = this.panel.querySelector(".au-catlist"); if (!box || box.contains(document.activeElement)) return;
    box.replaceChildren(...this.data.categories.map(c => { const row = document.createElement("div"); row.className = "au-catrow"; row.innerHTML = `<input type="color" data-cc="${c.id}" aria-label="Color"><input type="text" data-cn="${c.id}" aria-label="Nombre" maxlength="60"><button type="button" data-au="delcat" data-id="${c.id}" title="Quitar categoría" ${this.data.categories.length < 2 ? "disabled" : ""}>×</button>`; row.querySelector("[data-cc]").value = c.color; row.querySelector("[data-cn]").value = c.name; return row; }));
  }
  refreshInspector() {
    const box = this.panel.querySelector(".au-inspector"), it = this.get(this.sel);
    if (!box) return;
    if (!it) { box.hidden = true; return; }
    if (box.dataset.for === it.id && box.contains(document.activeElement)) { return; }
    box.hidden = false; box.dataset.for = it.id;
    const cat = AuraAuditShapes.TYPES[it.type];
    box.innerHTML = `<div class="au-ihead"><strong>#${it.n} · ${cat}</strong><span>${it.anchor?.role ? "vinculada a «" + it.anchor.role.replace(/[<>&"]/g, "") + "»" : "sin elemento vinculado"}</span></div>
      <label>Título<input type="text" data-f="title" maxlength="160" placeholder="Ej.: Cambiar el título"></label>
      <label>Categoría<select data-f="cat"></select></label>
      <label>Descripción<textarea data-f="desc" rows="2" placeholder="Qué ocurre y por qué importa"></textarea></label>
      <label>Recomendación<textarea data-f="rec" rows="2" placeholder="Qué cambiar"></textarea></label>
      <label>Prioridad<select data-f="prio"><option value="">Sin prioridad</option><option value="alta">Alta</option><option value="media">Media</option><option value="baja">Baja</option></select></label>
      <div class="au-two"><label>Color<input type="color" data-f="color"></label><label class="pen-check"><input type="checkbox" data-auto="1" data-au="autocolor"> Color de la categoría</label></div>
      <label>Grosor<input type="range" data-f="sw" min="1" max="14" step="1"></label>
      <label>Transparencia<input type="range" data-f="opacity" min=".1" max="1" step=".05"></label>
      <label>Relleno<input type="range" data-f="fill" min="0" max=".9" step=".05"></label>
      <div class="au-row"><button type="button" data-au="dup">Duplicar <kbd>Ctrl+D</kbd></button><button type="button" data-au="front">Al frente</button><button type="button" data-au="del">Eliminar <kbd>Supr</kbd></button></div>`;
    const sel = box.querySelector('[data-f="cat"]'); for (const c of this.data.categories) sel.add(new Option(c.name, c.id));
    box.querySelector('[data-f="title"]').value = it.title; sel.value = it.cat; box.querySelector('[data-f="desc"]').value = it.desc; box.querySelector('[data-f="rec"]').value = it.rec;
    box.querySelector('[data-f="prio"]').value = it.prio ?? ""; box.querySelector('[data-f="color"]').value = AuraAuditShapes.colorOf(this.data, it);
    const auto = box.querySelector('[data-au="autocolor"]'); auto.checked = !it.color;
    auto.addEventListener("input", () => { this.push(); it.color = auto.checked ? null : box.querySelector('[data-f="color"]').value; this.touch(); this.wake(100); });
    box.querySelector('[data-f="color"]').addEventListener("input", () => { auto.checked = false; });
    for (const f of ["sw", "opacity", "fill"]) box.querySelector(`[data-f="${f}"]`).value = it[f];
  }
  refreshList() {
    const list = this.panel.querySelector(".au-list"); if (!list) return;
    const items = [...this.data.items].sort((a, b) => a.n - b.n);
    this.panel.querySelector(".au-count").textContent = items.length ? `${items.length} · ${items.filter(i => AuraAuditShapes.visible(this.data, i)).length} visibles` : "ninguna todavía";
    list.replaceChildren(...items.map(it => {
      const li = document.createElement("li"); li.dataset.id = it.id; li.setAttribute("aria-current", String(it.id === this.sel)); li.style.setProperty("--c", AuraAuditShapes.colorOf(this.data, it));
      const label = document.createElement("span"); label.textContent = `${it.n}. ${it.title || AuraAuditShapes.TYPES[it.type]}`;
      const eye = document.createElement("button"); eye.type = "button"; eye.dataset.au = "eye"; eye.dataset.id = it.id; eye.title = it.hidden ? "Mostrar" : "Ocultar"; eye.textContent = it.hidden ? "◌" : "●"; eye.setAttribute("aria-pressed", String(!it.hidden));
      li.append(label, eye); return li;
    }));
    // visibilidad por categoría
    let bar = this.panel.querySelector(".au-catvis");
    if (!bar) { bar = document.createElement("div"); bar.className = "au-catvis"; list.before(bar); }
    bar.replaceChildren(...this.data.categories.map(c => { const b = document.createElement("button"); b.type = "button"; b.dataset.au = "cateye"; b.dataset.id = c.id; b.className = "au-chip"; b.style.setProperty("--c", c.color); b.textContent = `${this.data.settings.hiddenCats.includes(c.id) ? "◌" : "●"} ${c.name}`; b.title = "Mostrar u ocultar esta categoría"; b.setAttribute("aria-pressed", String(!this.data.settings.hiddenCats.includes(c.id))); return b; }));
  }
  exportJSON() {
    const blob = new Blob([JSON.stringify({ format: "AURA_AUDIT", version: 1, exportedAt: new Date().toISOString(), audit: this.snapshot() }, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "aura-auditoria.json"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    this.say("Auditoría exportada como JSON.");
  }
}
AuraAudit.hotkeys = { v: "select", r: "rect", e: "ellipse", a: "arrow", l: "line", h: "highlight", n: "marker", t: "text", g: "label" };
/* El oyente de teclado se registra al cargar el script (antes que AURA PEN y los atajos del Studio) para que, con la auditoría activa,
   sus teclas de herramienta tengan prioridad sobre los atajos de la pluma. */
window.addEventListener("keydown", e => window.auraAudit?.onKey(e), true);
