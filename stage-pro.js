"use strict";

/* AURA STAGE PRO — cabina de producción vertical. No es otro Studio: reutiliza el canvas 9:16, fitCanvas(), el modo
   grabación / pantalla completa existentes y añade tres zonas (Production Control · escenario · Aura Director).
   Escala exterior (tamaño CSS del rectángulo) y zoom de cámara (AuraCamera, transform interno) son independientes:
   este módulo solo toca el tamaño/posición CSS del canvas; la ficha sigue renderizándose en su viewport lógico. */
const stageProKey = "aura-studio-stage-pro";
const stageProDefaults = Object.freeze({
  pro: false, size: 100, offX: 0, offY: 0, lock: false, lockScale: 0, hideL: false, hideR: false, margin: 0, bg: "#080808",
  device: false, tab: "director", guides: "off", platform: "both", gTop: 14, gBottom: 35, gLeft: 6, gRight: 6, gSide: 0, gDesc: 0, gOpacity: 55,
  camo: false, camoShape: "circle", camoSize: 22, camoX: 82, camoY: 78, camoOpacity: 70, camoPreset: ""
});
/* Fracciones del lienzo 9:16 (independientes del monitor). Cifras publicitarias oficiales aproximadas:
   Meta (Reels/Stories): 14 % arriba, 35 % abajo, 6 % lados. TikTok in-feed: 240/660/120 px y columna de 180 px desde 840 px sobre 1080×1920. */
const auraSafeProfiles = Object.freeze({
  reels: { name: "Instagram Reels", gTop: 14, gBottom: 35, gLeft: 6, gRight: 6, gSide: 0, gDesc: 0 },
  tiktok: { name: "TikTok", gTop: 12.5, gBottom: 34.4, gLeft: 11.1, gRight: 11.1, gSide: 16.7, gDesc: 0 },
  both: { name: "TikTok + Reels", gTop: 14, gBottom: 35, gLeft: 11.1, gRight: 11.1, gSide: 16.7, gDesc: 0 }
});
const stageProSliders = {
  esc: [["size", "Tamaño del escenario", 30, 100, 1, "%"], ["offX", "Posición horizontal", -100, 100, 1, "%"], ["offY", "Posición vertical", -100, 100, 1, "%"], ["margin", "Márgenes", 0, 80, 1, " px"]],
  guides: [["gTop", "Margen superior", 0, 40, .5, "%"], ["gBottom", "Margen inferior", 0, 50, .5, "%"], ["gLeft", "Margen izquierdo", 0, 30, .5, "%"], ["gRight", "Margen derecho", 0, 30, .5, "%"],
    ["gSide", "Zona lateral de interacción", 0, 30, .5, "%"], ["gDesc", "Altura de descripción", 0, 30, .5, "%"], ["gOpacity", "Opacidad de guías", 10, 100, 1, "%"]],
  camo: [["camoSize", "Tamaño", 8, 60, 1, "%"], ["camoX", "Posición X", 0, 100, 1, "%"], ["camoY", "Posición Y", 0, 100, 1, "%"], ["camoOpacity", "Opacidad", 15, 100, 1, "%"]]
};

function proElement(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (name === "text") node.textContent = value; else node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children);
  return node;
}

class AuraStagePro extends EventTarget {
  constructor({ studio, stage, canvas, direction, run, fitCanvas, setRecording, query }) {
    super();
    Object.assign(this, { studio, stage, canvas, direction, run, fitCanvas, setRecording });
    this.area = canvas.parentElement;
    this.state = { ...stageProDefaults };
    try { Object.assign(this.state, JSON.parse(localStorage.getItem(stageProKey)) ?? {}); } catch {}
    this.state.pro = false; // el escenario profesional vive dentro del Modo grabación
    this.cleanWindow = query === "1";
    this.build();
    this.bind();
    this.apply();
    new ResizeObserver(() => this.readout()).observe(canvas);
    document.addEventListener("fullscreenchange", () => this.reflect());
  }

  get active() { return this.state.pro && !this.cleanWindow; }
  get relayout() { return this.studio.classList.contains("recording") || this.studio.classList.contains("capture-only"); }
  get clean() { return this.relayout || this.studio.hasAttribute("data-clean"); }

  save() { try { localStorage.setItem(stageProKey, JSON.stringify(this.state)); } catch {} }

  /* ---------- geometría del escenario ---------- */
  scale(fit, width, height, vw, vh) {
    const s = this.state, m = this.relayout ? 0 : s.margin;
    const room = Math.min((width - 2 * m) / vw, (height - 2 * m) / vh);
    this.fitScale = Math.max(0, room);
    let scale = s.lock && s.lockScale ? s.lockScale : this.fitScale * s.size / 100;
    this.freeX = Math.max(0, (width - vw * scale) / 2); this.freeY = Math.max(0, (height - vh * scale) / 2);
    this.currentScale = scale;
    return scale;
  }

  place() {
    const s = this.state, x = this.relayout ? 0 : s.offX / 100 * (this.freeX || 0), y = this.relayout ? 0 : s.offY / 100 * (this.freeY || 0);
    const hy = this.hybrid?.on && this.hybrid.geo;
    if (hy) { this.canvas.style.translate = ""; this.hybrid.wrap.style.translate = `${x}px ${y}px`; } else this.canvas.style.translate = `${x}px ${y}px`;
    this.canvas.toggleAttribute("data-device", s.device);
    this.area.style.setProperty("--pro-bg", s.bg);
    this.updateGuides();
    this.readout();
  }

  /* ---------- construcción de la interfaz privada ---------- */
  build() {
    this.studio.toggleAttribute("data-pro", this.state.pro);
    if (this.cleanWindow) return;
    this.panel = proElement("aside", { id: "production", class: "production-panel", "aria-label": "Production Control" });
    this.panel.innerHTML = `
      <header class="pro-head"><strong>PRODUCTION CONTROL</strong>
        <span class="pro-hide" role="group" aria-label="Paneles">
          <button type="button" data-pro-act="hide-left" title="Ocultar panel izquierdo">◧</button>
          <button type="button" data-pro-act="hide-both" title="Ocultar ambos paneles">▭</button>
          <button type="button" data-pro-act="hide-right" title="Ocultar panel derecho">◨</button></span></header>
      <details class="pro-sec" data-card="esc"><summary>Escenario y posición</summary><div class="pro-body">
        ${this.sliders(stageProSliders.esc)}
        <div class="pro-row"><button type="button" data-pro-act="size-down" aria-label="Reducir">−</button><button type="button" data-pro-act="size-up" aria-label="Aumentar">+</button>
          <button type="button" data-pro-act="fit">Ajustar al máximo</button><button type="button" data-pro-act="center">Centrar</button><button type="button" data-pro-act="reset-size">Restaurar</button></div>
        <label class="pro-check"><input type="checkbox" data-pro-k="lock"> Recording Lock (bloquear tamaño y posición)</label>
        <label class="pro-field">Fondo <input type="color" data-pro-k="bg"></label>
        </div></details>
      <details class="pro-sec" data-card="rec"><summary>Grabación y salida</summary><div class="pro-body">
        <div class="pro-row"><button type="button" data-pro-act="fullscreen-director">Pantalla completa · Director View</button>
          <button type="button" data-pro-act="fullscreen-clean">Pantalla completa · Salida limpia</button>
          <button type="button" data-pro-act="clean">Clean Output <kbd>K</kbd></button>
          <button type="button" data-pro-act="clean-window" title="Ventana de salida limpia sincronizada">Ventana limpia</button></div>
          <button type="button" data-pro-act="exit-rec" title="Volver al Studio (Esc)">Salir del modo grabación</button>
        <label class="pro-check"><input type="checkbox" data-pro-k="__cursor"> Mostrar cursor audiovisual</label>
        <label class="pro-check"><input type="checkbox" data-pro-k="__guides"> Mostrar guías privadas <kbd>Z</kbd></label>
        <p class="pro-note" data-pro-fsnote></p></div></details>
      <details class="pro-sec" data-card="safe"><summary>Zonas seguras</summary><div class="pro-body">
        <div class="pro-row" role="group" aria-label="Plataforma">
          <button type="button" data-pro-platform="tiktok">TikTok</button><button type="button" data-pro-platform="reels">Reels</button>
          <button type="button" data-pro-platform="both">Ambas</button><button type="button" data-pro-platform="custom">Personalizado</button></div>
        <div class="pro-row" role="group" aria-label="Modo de guía">
          <button type="button" data-pro-guides="tech">Técnico</button><button type="button" data-pro-guides="sim">Simulación</button><button type="button" data-pro-guides="off">Ocultas</button></div>
        ${this.sliders(stageProSliders.guides)}
        <p class="pro-note">Márgenes publicitarios aproximados sobre 9:16 (Meta: 14 % / 35 % / 6 %; TikTok in-feed: 240 / 660 / 120 px y columna de 180 px sobre 1080 × 1920). La interfaz orgánica varía por dispositivo: son referencias, no límites exactos.</p></div></details>
      <details class="pro-sec" data-card="adv"><summary>Configuración avanzada</summary><div class="pro-body">
        <details class="pro-sec" data-card="camo"><summary>Guía de cámara personal (Camo)</summary><div class="pro-body">
        <label class="pro-check"><input type="checkbox" data-pro-k="camo"> Mostrar guía</label>
        <div class="pro-row" role="group" aria-label="Forma"><button type="button" data-pro-shape="circle">Circular</button><button type="button" data-pro-shape="rect">Rectángulo</button><button type="button" data-pro-shape="round">Redondeado</button></div>
        ${this.sliders(stageProSliders.camo)}
        <div class="pro-row" role="group" aria-label="Esquinas"><button type="button" data-pro-corner="tl">↖</button><button type="button" data-pro-corner="tr">↗</button><button type="button" data-pro-corner="bl">↙</button><button type="button" data-pro-corner="br">↘</button></div>
        <p class="pro-note">Solo planifica dónde irá tu rostro. No es una cámara y nunca entra en la salida limpia.</p></div></details>
      <details class="pro-sec" data-card="presets"><summary>Composición y presets</summary><div class="pro-body">
        <div class="pro-row"><button type="button" data-pro-preset="reels">Preset Reels</button><button type="button" data-pro-preset="tiktok">Preset TikTok</button><button type="button" data-pro-preset="max">Máxima nitidez</button></div>
        <div class="pro-row"><button type="button" data-pro-act="reveal">Reveal / comparar</button><button type="button" data-pro-act="restore-all">Restaurar todo</button></div></div></details>
        <details class="pro-sec" data-card="device"><summary>Marco de dispositivo y datos técnicos</summary><div class="pro-body">
          <label class="pro-check"><input type="checkbox" data-pro-k="device"> Marco de dispositivo</label>
          <output class="pro-info" data-pro-info aria-live="off"></output></div></details>
      </div></details>`;
    this.studio.insertBefore(this.panel, this.studio.querySelector(".stage"));
    this.director = proElement("aside", { id: "director", class: "director-panel", "aria-label": "Aura Director" });
    this.studio.append(this.director);
    this.edgeL = proElement("button", { type: "button", class: "pro-edge pro-edge-l", "data-pro-act": "show-left", title: "Mostrar Production Control", text: "▸" });
    this.edgeR = proElement("button", { type: "button", class: "pro-edge pro-edge-r", "data-pro-act": "show-right", title: "Mostrar panel derecho", text: "◂" });
    this.grip = proElement("div", { class: "pro-grip", title: "Arrastrar para cambiar el tamaño", "aria-hidden": "true" });
    this.layer = proElement("div", { id: "safe-layer", class: "safe-layer", "aria-hidden": "true" });
    this.camoGuide = proElement("div", { id: "camo-guide", class: "camo-guide", "aria-hidden": "true" });
    this.layer.append(this.camoGuide);
    this.area.append(this.edgeL, this.edgeR, this.grip);
    this.canvas.append(this.layer);
    this.toggle = proElement("button", { id: "pro-toggle", type: "button", "aria-pressed": "false", text: "Escenario Pro" });
    this.tabs = proElement("div", { class: "pro-tabs", role: "tablist" },
      proElement("button", { type: "button", role: "tab", "data-pro-tab": "director", text: "Aura Director" }),
      proElement("button", { type: "button", role: "tab", "data-pro-tab": "studio", text: "Estudio" }));
    const tools = document.querySelector(".stage-tools"), record = document.getElementById("record");
    tools.insertBefore(this.tabs, record); tools.insertBefore(this.toggle, this.tabs);
    this.toggle.hidden = true; this.tabs.hidden = true;
  }

  sliders(list) {
    return list.map(([key, label, min, max, step, unit]) =>
      `<label class="pro-slider">${label} <output data-pro-out="${key}" data-unit="${unit}"></output><input type="range" data-pro-k="${key}" min="${min}" max="${max}" step="${step}"></label>`).join("");
  }

  bind() {
    if (this.cleanWindow) return;
    const set = (key, value) => { this.state[key] = value; };
    this.panel.addEventListener("input", ({ target }) => {
      const key = target.dataset.proK;
      if (!key) return;
      if (key === "__cursor") { this.direction.settings.cursor = target.checked; this.direction.applySettings(); return; }
      if (key === "__guides") { set("guides", target.checked ? (this.state.guides === "off" ? "tech" : this.state.guides) : "off"); this.apply(); return; }
      if (this.state.lock && ["size", "offX", "offY", "margin"].includes(key)) return;
      set(key, target.type === "checkbox" ? target.checked : target.type === "range" ? target.valueAsNumber : target.value);
      if (/^g[A-Z]/.test(key) && key !== "gOpacity") this.state.platform = "custom";
      if (key === "lock") this.state.lockScale = target.checked ? this.currentScale : 0;
      this.apply();
    });
    document.addEventListener("click", ({ target }) => {
      const b = target.closest?.("[data-pro-act],[data-pro-platform],[data-pro-guides],[data-pro-shape],[data-pro-corner],[data-pro-preset],[data-pro-tab]");
      if (!b || (!this.panel.contains(b) && !this.edgeL.contains(b) && !this.edgeR.contains(b) && !this.tabs.contains(b))) return;
      const d = b.dataset;
      if (d.proPlatform) this.profile(d.proPlatform);
      else if (d.proGuides) { this.state.guides = d.proGuides; this.apply(); }
      else if (d.proShape) { this.state.camoShape = d.proShape; this.state.camo = true; this.apply(); }
      else if (d.proCorner) { const [x, y] = { tl: [18, 22], tr: [82, 22], bl: [18, 78], br: [82, 78] }[d.proCorner]; Object.assign(this.state, { camoX: x, camoY: y, camo: true }); this.apply(); }
      else if (d.proPreset) this.preset(d.proPreset);
      else if (d.proTab) { this.state.tab = d.proTab; this.apply(); }
      else this.act(d.proAct);
    });
    this.toggle.addEventListener("click", () => this.enable(!this.state.pro));
    this.grip.addEventListener("pointerdown", event => this.drag(event));
    document.addEventListener("keydown", event => this.key(event));
  }

  /* ---------- acciones ---------- */
  act(name) {
    const s = this.state, locked = s.lock;
    if (["size-down", "size-up", "fit", "center", "reset-size", "hide-left", "hide-right", "hide-both", "show-left", "show-right"].includes(name) && locked) { this.note("Desbloqueá Recording Lock para modificar el escenario."); return; }
    switch (name) {
      case "size-down": s.size = Math.max(30, s.size - 5); break;
      case "size-up": s.size = Math.min(100, s.size + 5); break;
      case "fit": s.size = 100; s.offX = s.offY = 0; break;
      case "center": s.offX = s.offY = 0; break;
      case "reset-size": s.size = 100; s.offX = s.offY = 0; s.margin = 0; break;
      case "hide-left": s.hideL = !s.hideL; break;
      case "hide-right": s.hideR = !s.hideR; break;
      case "hide-both": s.hideL = s.hideR = !(s.hideL && s.hideR); break;
      case "show-left": s.hideL = false; break;
      case "show-right": s.hideR = false; break;
      case "clean": this.setClean(!this.studio.hasAttribute("data-clean")); return;
      case "fullscreen-director": this.fullscreen(document.documentElement); return;
      case "fullscreen-clean": document.getElementById("fullscreen").click(); return;
      case "clean-window": this.openCleanWindow(); return;
      case "exit-rec": document.getElementById("record").click(); return;
      case "reveal": this.run("compare"); return;
      case "restore-all": Object.assign(s, { size: 100, offX: 0, offY: 0, margin: 0, lock: false, lockScale: 0, hideL: false, hideR: false, device: false, guides: "off", camo: false }); break;
    }
    this.apply();
  }

  enable(on) {
    this.state.pro = on;
    this.state.tab = "director";
    this.apply();
  }

  /* Modo grabación = escenario profesional: guion, hook y tamaño del escenario junto a la pantalla completa. */
  sync(recording) {
    this.enable(Boolean(recording));
    if (!recording && !this.studio.hasAttribute("data-clean")) return;
    if (!recording) this.setClean(false);
  }

  /* Salida limpia: oculta todo lo privado SIN re-maquetar, de modo que el rectángulo de captura no se mueve. */
  setClean(on) {
    this.studio.toggleAttribute("data-clean", Boolean(on));
    this.direction.setRecording(Boolean(on) || this.relayout);
    this.reflect();
    this.dispatchEvent(new CustomEvent("clean", { detail: Boolean(on) }));
  }

  exitClean() {
    if (!this.studio.hasAttribute("data-clean")) return false;
    this.setClean(false);
    return true;
  }

  async fullscreen(element) {
    try {
      if (!document.fullscreenEnabled || !element.requestFullscreen) throw new Error("no disponible");
      await element.requestFullscreen({ navigationUI: "hide" });
      this.note("Pantalla completa activa. Esc para volver.");
    } catch {
      this.note("Chrome no permitió la pantalla completa dentro de esta página (permiso del iframe del alojamiento). Usá «Ventana limpia» o F11 del navegador.");
    }
  }

  openCleanWindow() {
    const url = new URL(location.href); url.searchParams.set("lienzo", "1");
    document.getElementById("capture-window").href = url.href;
    if (!window.open(url.href, "aura-clean-output", "popup,width=520,height=940")) this.note("El navegador bloqueó la ventana emergente: habilitala para usar la salida limpia desacoplada.");
    else { this.dispatchEvent(new Event("clean-window")); this.note("Ventana limpia abierta."); }
  }

  note(text) {
    const p = this.panel?.querySelector("[data-pro-fsnote]");
    if (p) p.textContent = text;
  }

  profile(name) {
    this.state.platform = name;
    if (auraSafeProfiles[name]) Object.assign(this.state, auraSafeProfiles[name]);
    delete this.state.name;
    if (this.state.guides === "off") this.state.guides = "tech";
    this.apply();
  }

  preset(name) {
    const s = this.state;
    if (name === "max") Object.assign(s, { size: 100, offX: 0, offY: 0, margin: 0, guides: "off", camo: false });
    else { Object.assign(s, { size: 100, offX: 0, offY: 0, margin: 8, guides: "tech", camo: true }); this.profile(name); return; }
    this.apply();
  }

  drag(event) {
    if (this.state.lock) return;
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect(), cy = rect.top + rect.height / 2, fit = this.fitScale * this.canvas.clientHeight / this.canvas.clientHeight;
    const vh = this.canvas.clientHeight / this.currentScale;
    const move = e => { const half = Math.abs(e.clientY - cy); this.state.size = Math.max(30, Math.min(100, Math.round(half * 2 / (vh * this.fitScale) * 100))); this.apply(); };
    const stop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", stop); };
    addEventListener("pointermove", move); addEventListener("pointerup", stop);
  }

  key(event) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    const t = event.composedPath()[0];
    if (t.isContentEditable || t.closest?.("textarea, select, input:not([type=range]):not([type=checkbox])")) return;
    if (event.key === "k" || event.key === "K") { if (this.state.pro || this.studio.hasAttribute("data-clean")) { event.preventDefault(); this.setClean(!this.studio.hasAttribute("data-clean")); } }
    else if (event.key === "z" || event.key === "Z") { if (this.state.pro) { event.preventDefault(); this.state.guides = this.state.guides === "off" ? "tech" : "off"; this.apply(); } }
  }

  /* ---------- reflejo del estado en la interfaz ---------- */
  apply() {
    const s = this.state, studio = this.studio;
    if (s.lock && !s.lockScale) s.lockScale = this.currentScale || 0;
    studio.toggleAttribute("data-pro", s.pro && !this.cleanWindow);
    studio.dataset.right = s.tab;
    studio.toggleAttribute("data-hide-left", s.hideL);
    studio.toggleAttribute("data-hide-right", s.hideR);
    this.save();
    this.reflect();
    this.fitCanvas();
  }

  reflect() {
    if (this.cleanWindow) return;
    const s = this.state;
    this.toggle.setAttribute("aria-pressed", String(s.pro));
    const sync = (node, key) => {
      const k = key ?? node.dataset.proK, v = k === "__cursor" ? this.direction.settings.cursor : k === "__guides" ? s.guides !== "off" : s[k];
      if (node.type === "checkbox") node.checked = Boolean(v); else if (document.activeElement !== node || node.type !== "range") node.value = v;
      if (node.disabled !== (s.lock && ["size", "offX", "offY", "margin"].includes(k))) node.disabled = s.lock && ["size", "offX", "offY", "margin"].includes(k);
    };
    for (const input of this.panel.querySelectorAll("[data-pro-k]")) sync(input);
    for (const out of this.panel.querySelectorAll("[data-pro-out]")) out.value = this.state[out.dataset.proOut] + out.dataset.unit;
    const mark = (selector, attr, value) => { for (const b of this.panel.querySelectorAll(selector)) b.setAttribute("aria-pressed", String(b.dataset[attr] === value)); };
    mark("[data-pro-platform]", "proPlatform", s.platform); mark("[data-pro-guides]", "proGuides", s.guides); mark("[data-pro-shape]", "proShape", s.camoShape);
    for (const b of this.tabs.children) b.setAttribute("aria-selected", String(b.dataset.proTab === s.tab));
    this.edgeL.hidden = !(s.pro && s.hideL) || this.clean; this.edgeR.hidden = !(s.pro && s.hideR) || this.clean;
    this.grip.hidden = !s.pro || this.clean || s.lock || Boolean(this.hybrid?.on);
    this.panel.querySelector('[data-pro-act="clean"]').setAttribute("aria-pressed", String(this.studio.hasAttribute("data-clean")));
    for (const b of this.panel.querySelectorAll("[data-pro-act]")) if (/^(size|fit|center|reset|hide)/.test(b.dataset.proAct)) b.disabled = s.lock;
    this.updateGuides();
  }

  readout() {
    const info = this.panel?.querySelector("[data-pro-info]");
    if (!info || !this.canvas.clientWidth) return;
    const r = (this.hybrid?.on && this.hybrid.geo ? this.hybrid.wrap : this.canvas).getBoundingClientRect(), dpr = devicePixelRatio || 1;
    const vw = this.canvas.style.getPropertyValue("--frame-width").replace("px", ""), vh = this.canvas.style.getPropertyValue("--frame-height").replace("px", "");
    const pw = Math.round(r.width * dpr), ph = Math.round(r.height * dpr);
    info.value = `Visible ${r.width.toFixed(0)} × ${r.height.toFixed(0)} px CSS · DPR ${dpr} · físico ≈ ${pw} × ${ph} px (estimado)\n` +
      `Viewport lógico ${Math.round(vw)} × ${Math.round(vh)} · proporción 9:16 · objetivo 1080 × 1920 (${(ph / 1920 * 100).toFixed(0)} % de la altura, estimado)\n` +
      `Región de captura (ventana): x ${r.left.toFixed(0)} · y ${r.top.toFixed(0)} · ${r.width.toFixed(0)} × ${r.height.toFixed(0)}${this.state.lock ? " · BLOQUEADA" : ""}`;
  }

  /* ---------- zonas seguras y guía de Camo (capa privada) ---------- */
  updateGuides() {
    if (!this.layer) return;
    const s = this.state, hidden = this.clean || this.cleanWindow || !s.pro;
    this.layer.hidden = hidden;
    this.layer.style.setProperty("--g-op", s.gOpacity / 100);
    const sim = s.guides === "sim";
    const zone = (cls, css, text = "") => `<i class="sz ${cls}" style="${css}">${text ? `<small>${text}</small>` : ""}</i>`;
    let html = "";
    if (s.guides !== "off") {
      html += zone("sz-top", `height:${s.gTop}%`, "superior") + zone("sz-bottom", `height:${s.gBottom}%`, "inferior") + zone("sz-left", `width:${s.gLeft}%`) + zone("sz-right", `width:${s.gRight}%`);
      html += `<i class="sz-safe" style="inset:${s.gTop}% ${s.gRight}% ${s.gBottom}% ${s.gLeft}%"></i>`;
      if (s.gSide) html += zone("sz-col", `width:${s.gSide}%;top:${43.75}%;bottom:${s.gBottom}%;right:${s.gRight - s.gRight}%`, "botones");
      if (s.gDesc) html += zone("sz-desc", `height:${s.gDesc}%;bottom:${s.gBottom - s.gDesc}%;right:${s.gSide + s.gRight}%;left:${s.gLeft}%`, "descripción");
      if (sim) html += this.simulation();
    }
    this.layer.innerHTML = html;
    this.layer.dataset.mode = s.guides;
    this.layer.append(this.camoGuide);
    const c = this.camoGuide, size = s.camoSize;
    c.hidden = !s.camo;
    Object.assign(c.style, { left: `${s.camoX}%`, top: `${s.camoY}%`, width: `${size}%`, opacity: s.camoOpacity / 100 });
    c.dataset.shape = s.camoShape;
    c.style.aspectRatio = s.camoShape === "rect" ? "16 / 10" : "1";
  }

  simulation() {
    const s = this.state, r = s.gRight, col = Math.max(s.gSide, 12);
    const btn = (top, label) => `<b class="sim-btn" style="right:${r + col / 2 - 3.2}%;top:${top}%" title="${label}"></b>`;
    return btn(46, "Me gusta") + btn(55, "Comentarios") + btn(63, "Guardar") + btn(71, "Compartir") +
      `<b class="sim-user" style="left:${s.gLeft}%;bottom:${s.gBottom - 4}%"></b><b class="sim-caption" style="left:${s.gLeft}%;bottom:${s.gBottom - 8.5}%;right:${r + col + 2}%"></b>`;
  }
}
