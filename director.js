"use strict";

/* AURA DIRECTOR — guion privado por episodio dentro de Presenter Mode. Instrumento de organización: sin IA, sin APIs externas.
   Persiste hook, etapas y notas por episodio (clave de AuraPenSpace.context().episode). Las acciones audiovisuales opcionales
   reutilizan los contratos existentes (run(), imageMode.show, AuraDirection.focusClick/spotClick); no hay motor de automatización propio. */
const directorKey = "aura-studio-director", directorTemplateKey = "aura-studio-director-templates", directorPrefKey = "aura-studio-director-prefs";
const directorBuiltin = Object.freeze({
  id: "builtin-audit", name: "Auditoría e-commerce (7 etapas)", builtin: true,
  stages: ["Gancho", "Problema comercial", "Demostración", "Consecuencia", "Solución", "Antes y después", "Cierre"].map(title => ({ title }))
});

function directorUid() { return (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 18); }
function directorBlank(extra = {}) { return { id: directorUid(), title: "", script: "", idea: "", reminder: "", action: null, done: false, open: false, ...extra }; }
function directorEmpty() { return { hook: "", hookSize: 22, hookPinned: false, stages: [], active: 0, notes: "" }; }

class AuraDirectorPanel extends EventTarget {
  constructor({ host, episodeKey, run, direction, engine, imageMode, comparison, overlay, visuals }) {
    super();
    Object.assign(this, { host, episodeKey, run, direction, engine, imageMode, comparison, overlay, visuals });
    this.prefs = { assist: false, reading: false, readSize: 30, readSpacing: 1.45, showNext: true, template: "builtin-audit" };
    this.all = {}; this.templates = [];
    try { Object.assign(this.prefs, JSON.parse(localStorage.getItem(directorPrefKey)) ?? {}); } catch {}
    try { this.all = JSON.parse(localStorage.getItem(directorKey)) ?? {}; } catch {}
    try { this.templates = JSON.parse(localStorage.getItem(directorTemplateKey)) ?? []; } catch {}
    this.key = null;
    this.timer = 0;
    this.build();
    this.refresh();
  }

  get data() { return this.key ? (this.all[this.key] ??= directorEmpty()) : directorEmpty(); }
  get stages() { return this.data.stages; }

  /* ---------- persistencia ---------- */
  save(now = false) {
    clearTimeout(this.timer);
    const write = () => {
      try {
        localStorage.setItem(directorKey, JSON.stringify(this.all));
        localStorage.setItem(directorTemplateKey, JSON.stringify(this.templates));
        localStorage.setItem(directorPrefKey, JSON.stringify(this.prefs));
      } catch { this.status("El navegador no pudo guardar el guion."); }
    };
    if (now) write(); else this.timer = setTimeout(write, 250);
  }

  refresh() {
    const key = this.episodeKey();
    if (key === this.key) return;
    this.key = key;
    this.render();
  }

  status(text) { this.say.textContent = text; }

  /* ---------- interfaz ---------- */
  build() {
    this.host.innerHTML = `
      <header class="dir-head"><strong>AURA DIRECTOR</strong><span class="dir-mode" role="group" aria-label="Vista">
        <button type="button" data-dir="edit" aria-pressed="true">Guion</button><button type="button" data-dir="read" aria-pressed="false">Lectura</button></span></header>
      <p class="dir-episode" data-dir-ep></p>
      <section class="dir-hook"><label>HOOK / GANCHO <span class="dir-tools"><button type="button" data-dir="hook-pin" title="Fijar" aria-pressed="false">Fijar</button>
        <button type="button" data-dir="hook-copy" title="Copiar">Copiar</button></span></label>
        <textarea data-dir-hook rows="3" placeholder="Primeras palabras del video…" aria-label="Hook"></textarea>
        <label class="dir-size">Tamaño de texto <output data-dir-out="hookSize"></output><input type="range" data-dir-pref="hookSize" min="14" max="44" step="1"></label></section>
      <nav class="dir-nav" aria-label="Navegación del guion"><button type="button" data-dir="back" title="Etapa anterior [">◀</button>
        <output data-dir-pos>0/0</output><button type="button" data-dir="next" title="Etapa siguiente ]">▶</button>
        <button type="button" data-dir="restart">Reiniciar</button>
        <label class="dir-assist"><input type="checkbox" data-dir-pref="assist"> Asistido</label></nav>
      <section class="dir-read" hidden><div class="dir-card" data-dir-current></div><div class="dir-card dir-next" data-dir-next></div>
        <label class="dir-size">Tamaño de letra <output data-dir-out="readSize"></output><input type="range" data-dir-pref="readSize" min="16" max="64" step="1"></label>
        <label class="dir-size">Espaciado <output data-dir-out="readSpacing"></output><input type="range" data-dir-pref="readSpacing" min="1" max="2.2" step=".05"></label>
        <label class="dir-check"><input type="checkbox" data-dir-pref="showNext"> Mostrar la etapa siguiente</label></section>
      <section class="dir-edit"><ol class="dir-stages" data-dir-list></ol>
        <div class="dir-row"><button type="button" data-dir="add">+ Etapa</button></div>
        <section class="dir-tpl"><label>Plantillas <select data-dir-tpl aria-label="Plantillas"></select></label>
          <div class="dir-row"><button type="button" data-dir="tpl-apply">Aplicar</button><button type="button" data-dir="tpl-save">Guardar actual</button>
            <button type="button" data-dir="tpl-dup">Duplicar</button><button type="button" data-dir="tpl-rename">Renombrar</button><button type="button" data-dir="tpl-del">Eliminar</button>
            <button type="button" data-dir="tpl-export">Exportar</button><button type="button" data-dir="tpl-import">Importar</button></div>
          <input type="file" accept="application/json" data-dir-file hidden></section></section>
      <section class="dir-notes"><label>IDEAS / RECORDATORIOS <span class="dir-tools"><button type="button" data-dir="notes-copy">Copiar</button></span></label>
        <textarea data-dir-notes rows="5" placeholder="Objeciones, cifras, cierre…" aria-label="Ideas y recordatorios"></textarea></section>
      <p class="dir-status" role="status" data-dir-status></p>`;
    this.say = this.host.querySelector("[data-dir-status]");
    this.q = sel => this.host.querySelector(sel);
    this.host.addEventListener("input", event => this.input(event));
    this.host.addEventListener("click", event => this.click(event));
    this.host.addEventListener("change", event => { if (event.target.matches("[data-dir-file]")) this.importFile(event.target); });
    this.list = this.q("[data-dir-list]");
    this.list.addEventListener("dragstart", event => { this.dragId = event.target.closest("li")?.dataset.id; });
    this.list.addEventListener("dragover", event => { if (this.dragId) event.preventDefault(); });
    this.list.addEventListener("drop", event => {
      event.preventDefault();
      const to = event.target.closest("li")?.dataset.id;
      if (this.dragId && to && to !== this.dragId) this.move(this.dragId, to);
      this.dragId = null;
    });
    document.addEventListener("keydown", event => this.onKey(event));
  }

  onKey(event) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const t = event.composedPath()[0];
    if (t.isContentEditable || t.closest?.("textarea, select, input:not([type=range]):not([type=checkbox])")) return;
    if (event.key === "]") { event.preventDefault(); this.step(1); }
    else if (event.key === "[") { event.preventDefault(); this.step(-1); }
  }

  input(event) {
    const t = event.target, d = this.data;
    if (t.matches("[data-dir-hook]")) { d.hook = t.value; this.save(); }
    else if (t.matches("[data-dir-notes]")) { d.notes = t.value; this.save(); }
    else if (t.dataset.dirPref) {
      const k = t.dataset.dirPref, v = t.type === "checkbox" ? t.checked : t.type === "range" ? t.valueAsNumber : t.value;
      if (k === "hookSize") d.hookSize = v; else this.prefs[k] = v;
      this.save(); this.reflect();
    } else if (t.dataset.field) {
      const stage = this.stages.find(s => s.id === t.closest("li").dataset.id);
      if (stage) { stage[t.dataset.field] = t.value; this.save(); if (t.dataset.field === "title") this.updateCards(); this.updateReading(); }
    }
  }

  click(event) {
    const b = event.target.closest("[data-dir],[data-act]");
    if (!b) return;
    const d = this.data, id = b.closest("li")?.dataset.id, stage = this.stages.find(s => s.id === id);
    const name = b.dataset.dir ?? b.dataset.act;
    switch (name) {
      case "edit": case "read": this.prefs.reading = name === "read"; this.save(); this.reflect(); return;
      case "hook-pin": d.hookPinned = !d.hookPinned; this.save(); this.reflect(); return;
      case "hook-copy": this.copy(d.hook, "Hook copiado."); return;
      case "notes-copy": this.copy(d.notes, "Notas copiadas."); return;
      case "back": this.step(-1); return;
      case "next": this.step(1); return;
      case "restart": d.active = 0; for (const s of this.stages) s.done = false; this.save(); this.render(); return;
      case "add": this.stages.push(directorBlank({ title: `Etapa ${this.stages.length + 1}`, open: true })); d.active = this.stages.length - 1; this.save(); this.render(); return;
      case "tpl-apply": this.applyTemplate(); return;
      case "tpl-save": this.saveTemplate(); return;
      case "tpl-dup": this.dupTemplate(); return;
      case "tpl-rename": this.renameTemplate(); return;
      case "tpl-del": this.deleteTemplate(); return;
      case "tpl-export": this.exportTemplate(); return;
      case "tpl-import": this.q("[data-dir-file]").click(); return;
    }
    if (!stage) return;
    const index = this.stages.indexOf(stage);
    if (name === "toggle") stage.open = !stage.open;
    else if (name === "select") d.active = index;
    else if (name === "done") stage.done = !stage.done;
    else if (name === "dup") this.stages.splice(index + 1, 0, directorBlank({ ...stage, id: directorUid(), title: stage.title + " (copia)", done: false }));
    else if (name === "del") { this.stages.splice(index, 1); d.active = Math.min(d.active, Math.max(0, this.stages.length - 1)); }
    else if (name === "up" && index > 0) [this.stages[index - 1], this.stages[index]] = [this.stages[index], this.stages[index - 1]];
    else if (name === "down" && index < this.stages.length - 1) [this.stages[index + 1], this.stages[index]] = [this.stages[index], this.stages[index + 1]];
    else if (name === "capture") { stage.action = this.captureState(); this.status("Estado audiovisual guardado en la etapa."); }
    else if (name === "run") { this.execute(stage.action); return; }
    else if (name === "clear-action") stage.action = null;
    this.save(); this.render();
  }

  copy(text, message) {
    navigator.clipboard?.writeText(text).then(() => this.status(message), () => this.status("No se pudo copiar."));
  }

  move(from, to) {
    const list = this.stages, a = list.findIndex(s => s.id === from), b = list.findIndex(s => s.id === to);
    const active = list[this.data.active];
    list.splice(b, 0, list.splice(a, 1)[0]);
    this.data.active = Math.max(0, list.indexOf(active));
    this.save(); this.render();
  }

  /* Navegación: Manual solo cambia el bloque; Asistido además ejecuta la acción asociada. */
  step(delta, quiet) {
    const d = this.data, count = this.stages.length;
    if (!count) return;
    if (delta > 0 && this.stages[d.active]) this.stages[d.active].done = true;
    d.active = Math.min(count - 1, Math.max(0, d.active + delta));
    this.save(); this.render();
    if (this.prefs.assist && !quiet) this.execute(this.stages[d.active]?.action);
  }

  /* ---------- acciones audiovisuales opcionales ---------- */
  captureState() {
    const { direction, imageMode, comparison, overlay, visuals } = this;
    const state = { thermal: Boolean(visuals.heat), xray: Boolean(overlay.xrayVisible), fold: Boolean(overlay.foldVisible), compare: comparison.active ? comparison.mode : null };
    if (imageMode.active && imageMode.scene) Object.assign(state, { image: { scene: imageMode.scene.id, side: imageMode.project.side ?? 0 } });
    else if (this.engine.episode) state.step = this.engine.index;
    if (direction.zoomTarget) state.zoom = { anchor: direction.zoomTarget.anchor ?? directionAnchor(direction.zoomTarget.node) };
    const spots = direction.spotList().filter(item => !item.combined);
    if (spots.length) state.spot = spots.map(item => item.anchor ?? directionAnchor(item.node));
    return state;
  }

  async execute(state) {
    if (!state) { this.status("Esta etapa no tiene acción audiovisual."); return; }
    const { direction, imageMode, comparison, overlay, visuals, engine, run } = this;
    try {
      direction.cancel();
      if (state.image && imageMode.active) await imageMode.show(state.image.scene, state.image.side);
      else if (Number.isInteger(state.step) && !imageMode.active && engine.episode) {
        while (engine.index < state.step) { run("next"); await new Promise(r => setTimeout(r, 30)); }
        while (engine.index > state.step) { run("back"); await new Promise(r => setTimeout(r, 30)); }
      }
      if (Boolean(visuals.heat) !== state.thermal) run("thermal");
      if (Boolean(overlay.xrayVisible) !== state.xray) run("xray");
      if (Boolean(overlay.foldVisible) !== state.fold) run("fold");
      if (state.compare && !comparison.active) run("compare");
      else if (!state.compare && comparison.active) run("compare");
      await new Promise(r => setTimeout(r, 60));
      const doc = direction.doc;
      const find = anchor => doc && resolveDirectionAnchor(doc, anchor);
      if (state.zoom) {
        const node = find(state.zoom.anchor);
        if (node) { const rect = node.getBoundingClientRect(); direction.focusClick(framingDescriptor(node), { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }, true); }
      }
      if (state.spot) {
        const targets = state.spot.map(find).filter(Boolean).map(framingDescriptor);
        if (targets.length) { direction.spotExtras = targets.slice(0, -1).map(t => ({ ...t, anchor: directionAnchor(t.node) })); direction.setSpot(targets.at(-1)); }
      }
      this.status("Acción audiovisual ejecutada.");
    } catch (error) { this.status("No se pudo ejecutar la acción: " + error.message); }
  }

  /* ---------- plantillas ---------- */
  allTemplates() { return [directorBuiltin, ...this.templates]; }
  currentTemplate() { return this.allTemplates().find(t => t.id === this.prefs.template) ?? directorBuiltin; }

  applyTemplate() {
    const t = this.currentTemplate(), d = this.data;
    if (d.stages.length && !confirm("Reemplazar las etapas de este episodio por la plantilla (se conserva el hook y las notas)?")) return;
    d.stages = t.stages.map(s => directorBlank({ title: s.title, reminder: s.reminder ?? "" }));   // sin observaciones particulares ni acciones
    d.active = 0; this.save(true); this.render(); this.status(`Plantilla «${t.name}» aplicada.`);
  }

  saveTemplate() {
    const name = prompt("Nombre de la plantilla", "Mi estructura");
    if (!name) return;
    const t = { id: directorUid(), name, stages: this.stages.map(s => ({ title: s.title, reminder: s.reminder })) };
    this.templates.push(t); this.prefs.template = t.id; this.save(true); this.renderTemplates(); this.status("Plantilla guardada (solo estructura).");
  }

  dupTemplate() { const t = this.currentTemplate(); const c = { id: directorUid(), name: t.name + " (copia)", stages: t.stages.map(s => ({ ...s })) }; this.templates.push(c); this.prefs.template = c.id; this.save(true); this.renderTemplates(); }
  renameTemplate() { const t = this.templates.find(x => x.id === this.prefs.template); if (!t) return this.status("La plantilla integrada no se renombra."); const n = prompt("Nuevo nombre", t.name); if (n) { t.name = n; this.save(true); this.renderTemplates(); } }
  deleteTemplate() { const i = this.templates.findIndex(x => x.id === this.prefs.template); if (i < 0) return this.status("La plantilla integrada no se elimina."); this.templates.splice(i, 1); this.prefs.template = directorBuiltin.id; this.save(true); this.renderTemplates(); }
  exportTemplate() {
    const t = this.currentTemplate();
    labDownload(`aura-director-${t.name.replace(/[^\w-]+/g, "_")}.json`, JSON.stringify({ format: "aura-director-template", version: 1, name: t.name, stages: t.stages.map(s => ({ title: s.title, reminder: s.reminder ?? "" })) }, null, 2), "application/json");
  }
  async importFile(input) {
    const file = input.files[0]; input.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== "aura-director-template" || !Array.isArray(data.stages)) throw new Error("Archivo de plantilla no compatible.");
      const t = { id: directorUid(), name: String(data.name || "Plantilla importada").slice(0, 80), stages: data.stages.slice(0, 40).map(s => ({ title: String(s.title ?? "").slice(0, 120), reminder: String(s.reminder ?? "").slice(0, 300) })) };
      this.templates.push(t); this.prefs.template = t.id; this.save(true); this.renderTemplates(); this.status("Plantilla importada.");
    } catch (error) { this.status(error.message || "No se pudo importar."); }
  }

  /* ---------- dibujo ---------- */
  render() {
    const d = this.data;
    this.q("[data-dir-ep]").textContent = this.key ? "Episodio: " + this.key.replace(/^html:/, "") : "Sin episodio";
    this.q("[data-dir-hook]").value = d.hook; this.q("[data-dir-notes]").value = d.notes;
    this.list.replaceChildren(...this.stages.map((s, i) => this.item(s, i)));
    this.renderTemplates(); this.reflect();
  }

  renderTemplates() {
    const select = this.q("[data-dir-tpl]");
    select.replaceChildren(...this.allTemplates().map(t => { const o = document.createElement("option"); o.value = t.id; o.textContent = t.name; o.selected = t.id === this.prefs.template; return o; }));
    select.onchange = () => { this.prefs.template = select.value; this.save(); };
  }

  item(stage, index) {
    const li = document.createElement("li");
    li.dataset.id = stage.id; li.draggable = true;
    li.className = `dir-stage${index === this.data.active ? " is-active" : ""}${stage.done ? " is-done" : ""}${stage.open ? " is-open" : ""}`;
    const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    li.innerHTML = `<div class="dir-stage-head"><span class="dir-grip" aria-hidden="true">⋮⋮</span>
      <button type="button" data-act="select" class="dir-num" title="Seleccionar etapa activa">${index + 1}</button>
      <input data-field="title" value="${esc(stage.title)}" placeholder="Título breve" aria-label="Título de la etapa ${index + 1}">
      <button type="button" data-act="done" aria-pressed="${stage.done}" title="Completada">✓</button>
      <button type="button" data-act="toggle" aria-expanded="${stage.open}" title="Expandir o contraer">${stage.open ? "▾" : "▸"}</button></div>
      <div class="dir-stage-body" ${stage.open ? "" : "hidden"}>
        <textarea data-field="script" rows="3" placeholder="Texto del guion" aria-label="Guion">${esc(stage.script)}</textarea>
        <input data-field="idea" value="${esc(stage.idea)}" placeholder="Idea principal" aria-label="Idea principal">
        <input data-field="reminder" value="${esc(stage.reminder)}" placeholder="Recordatorio" aria-label="Recordatorio">
        <div class="dir-row"><button type="button" data-act="capture">${stage.action ? "Actualizar" : "Guardar"} estado audiovisual</button>
          ${stage.action ? '<button type="button" data-act="run">Ejecutar</button><button type="button" data-act="clear-action">Quitar</button>' : ""}</div>
        <div class="dir-row"><button type="button" data-act="up">↑</button><button type="button" data-act="down">↓</button><button type="button" data-act="dup">Duplicar</button><button type="button" data-act="del">Eliminar</button></div></div>`;
    return li;
  }

  updateCards() { const cards = this.list.querySelectorAll("li"); this.stages.forEach((s, i) => { const t = cards[i]?.querySelector("[data-field=title]"); if (t && t !== document.activeElement) t.value = s.title; }); }

  reflect() {
    const d = this.data, p = this.prefs, count = this.stages.length;
    this.q("[data-dir-pos]").value = `${count ? d.active + 1 : 0}/${count}`;
    this.q("[data-dir-pos]").textContent = this.q("[data-dir-pos]").value;
    for (const b of this.host.querySelectorAll(".dir-mode button")) b.setAttribute("aria-pressed", String(b.dataset.dir === (p.reading ? "read" : "edit")));
    this.q(".dir-read").hidden = !p.reading; this.q(".dir-edit").hidden = p.reading;
    const hook = this.q("[data-dir-hook]"); hook.style.fontSize = d.hookSize + "px";
    this.q('[data-dir="hook-pin"]').setAttribute("aria-pressed", String(d.hookPinned));
    this.q(".dir-hook").toggleAttribute("data-pinned", d.hookPinned);
    for (const out of this.host.querySelectorAll("[data-dir-out]")) { const k = out.dataset.dirOut; out.value = k === "hookSize" ? d.hookSize + " px" : k === "readSize" ? p.readSize + " px" : p.readSpacing; }
    for (const input of this.host.querySelectorAll("[data-dir-pref]")) {
      const k = input.dataset.dirPref, v = k === "hookSize" ? d.hookSize : p[k];
      if (input.type === "checkbox") input.checked = Boolean(v); else if (document.activeElement !== input) input.value = v;
    }
    for (const li of this.list.children) { const i = [...this.list.children].indexOf(li); li.classList.toggle("is-active", i === d.active); }
    this.host.style.setProperty("--read-size", p.readSize + "px"); this.host.style.setProperty("--read-spacing", p.readSpacing);
    this.updateReading();
  }

  updateReading() {
    const d = this.data, p = this.prefs, cur = this.stages[d.active], nxt = this.stages[d.active + 1];
    const fill = (node, s, label) => { node.replaceChildren(); if (!s) { node.hidden = true; return; } node.hidden = false;
      const h = document.createElement("b"); h.textContent = `${label} ${this.stages.indexOf(s) + 1} · ${s.title || "Sin título"}`;
      const t = document.createElement("p"); t.textContent = s.script || s.idea || "";
      node.append(h, t);
      for (const [k, text] of [["Idea", s.idea], ["Recordar", s.reminder]]) if (text && s.script) { const m = document.createElement("small"); m.textContent = `${k}: ${text}`; node.append(m); } };
    fill(this.q("[data-dir-current]"), cur, "Ahora");
    fill(this.q("[data-dir-next]"), p.showNext ? nxt : null, "Sigue");
  }

  /* Hook fijo opcional sobre las demás vistas del panel */
  get hookText() { return this.data.hook; }
}
