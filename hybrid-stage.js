"use strict";

/* AURA HÍBRIDO 70/30 — encuadre de grabación con región reservada para la cámara (Recordly) y viewport independiente para la ficha.
   No reemplaza el escenario: envuelve #canvas en #hybrid (el lienzo final 9:16). #canvas pasa a ser SOLO la región de la ficha, de modo que
   zoom, seguimiento, Spotlight, X-Ray, pincel, comparador e inserciones usan esa región como referencia sin tocar sus motores.
   La región de cámara es el fondo de #hybrid: nunca recibe transformaciones. Guías y controles son privados (no salen en Clean Output). */
const auraHybridKey = "aura-studio-hybrid";
const auraHybridBase = Object.freeze({
  cam: 30, hybW: 0, hScale: 100, hAvail: 100, hX: 0, hY: 0, hMargin: 0, camBg: "#0d0d0d", subs: 12, limit: true,
  guides: { platform: "custom", guides: "off", gTop: 0, gBottom: 18, gLeft: 5, gRight: 5, gSide: 0, gDesc: 0 }
});
const auraHybridBuiltin = Object.freeze({
  h70: { name: "AURA Hybrid 70/30", mode: "hybrid", ...auraHybridBase, cam: 30 },
  h65: { name: "AURA Hybrid 65/35", mode: "hybrid", ...auraHybridBase, cam: 35 },
  h75: { name: "AURA Hybrid 75/25", mode: "hybrid", ...auraHybridBase, cam: 25 },
  vertical: { name: "AURA Vertical completo", mode: "vertical", ...auraHybridBase, cam: 0, guides: undefined },
  custom: { name: "Personalizado", mode: "hybrid", ...auraHybridBase }
});
const auraHybridFields = ["mode", "cam", "hybW", "hScale", "hAvail", "hX", "hY", "hMargin", "camBg", "subs", "limit", "guides"];
const auraHybridSliders = [
  ["cam", "Proporción cámara / ficha (cámara)", 10, 60, 1, "%"], ["hybW", "Ancho del viewport (0 = automático)", 0, 900, 10, " px"],
  ["hAvail", "Alto disponible", 40, 100, 1, "%"], ["hScale", "Escala de la ficha en pantalla", 50, 100, 1, "%"],
  ["hX", "Posición horizontal", -100, 100, 1, "%"], ["hY", "Posición vertical", -100, 100, 1, "%"],
  ["hMargin", "Márgenes", 0, 14, .5, "%"], ["subs", "Zona de subtítulos", 0, 30, 1, "%"]
];
const auraHybClamp = (v, a, b) => Math.max(a, Math.min(b, v));

class AuraHybrid extends EventTarget {
  constructor({ studio, canvas, stagePro, direction, fitCanvas, cleanWindow }) {
    super();
    Object.assign(this, { studio, canvas, stagePro, direction, fitCanvas, cleanWindow: Boolean(cleanWindow) });
    this.cfg = { ...auraHybridBase, guides: { ...auraHybridBase.guides }, mode: "vertical", preset: "vertical", lock: false, show: false, user: [] };
    this.load();
    this.wrap = document.createElement("div");
    this.wrap.id = "hybrid"; this.wrap.className = "hybrid";
    canvas.before(this.wrap); this.wrap.append(canvas);
    this.ui = document.createElement("div"); this.ui.className = "hyb-ui hyb-private"; this.ui.setAttribute("aria-hidden", "true");
    this.ui.innerHTML = `<div class="hyb-cam"><span></span></div><div class="hyb-subs"></div><div class="hyb-safe"></div><div class="hyb-win"></div><button type="button" class="hyb-div" title="Arrastrar para ajustar la separación cámara / ficha" tabindex="-1"><i></i></button><div class="hyb-sel" hidden></div>`;
    this.ui.hidden = true; this.wrap.append(this.ui);
    this.geo = null;
    if (!this.cleanWindow) { this.build(); this.bind(); }
    addEventListener("storage", e => { if (e.key === auraHybridKey) { this.load(); this.refresh(); } });
  }

  /* ¿Se aplica el encuadre híbrido ahora? Solo con el modo grabación / salida limpia, nunca en preparación. */
  get on() {
    if (this.cfg.mode === "vertical") return false;
    return this.cleanWindow || this.studio.classList.contains("recording") || this.studio.classList.contains("capture-only");
  }
  get showUi() { return this.on && !this.cleanWindow && Boolean(this.stagePro?.state.pro) && this.cfg.show && !this.studio.hasAttribute("data-clean") && !this.studio.classList.contains("capture-only"); }

  load() {
    try {
      const saved = JSON.parse(localStorage.getItem(auraHybridKey));
      if (saved && typeof saved === "object") {
        for (const k of [...auraHybridFields, "preset", "base", "lock", "user", "show"]) if (saved[k] !== undefined) this.cfg[k] = k === "guides" ? { ...this.cfg.guides, ...saved[k] } : saved[k];
      }
    } catch { /* sin almacenamiento */ }
  }
  save() { try { localStorage.setItem(auraHybridKey, JSON.stringify(this.cfg)); } catch { /* sin almacenamiento */ } }

  /* ---------- geometría ---------- */
  layout(width, height, outW, fit) {
    const c = this.cfg, wrap = this.wrap, canvas = this.canvas, sp = this.stagePro, outH = outW * 16 / 9;
    const s0 = sp?.active ? sp.scale(fit, width, height, outW, outH) : fit;
    const Wp = outW * s0, Hp = outH * s0;
    const camH = Hp * c.cam / 100, rH = Hp - camH, m = Wp * c.hMargin / 100;
    const ww = Math.max(40, (Wp - 2 * m) * c.hScale / 100), wh = Math.max(40, (rH - 2 * m) * c.hAvail / 100);
    const x = m + ((Wp - 2 * m) - ww) / 2 * (1 + c.hX / 100), y = camH + m + ((rH - 2 * m) - wh) / 2 * (1 + c.hY / 100);
    const fw = c.hybW > 0 ? c.hybW : outW, sc = ww / fw, fh = wh / sc;
    wrap.dataset.on = "1"; this.studio.dataset.hybrid = "1";
    Object.assign(wrap.style, { width: `${Wp}px`, height: `${Hp}px`, background: c.camBg });
    Object.assign(canvas.style, { position: "absolute", left: `${x}px`, top: `${y}px`, width: `${ww}px`, height: `${wh}px`, translate: "" });
    canvas.style.setProperty("--frame-width", `${fw}px`); canvas.style.setProperty("--frame-height", `${fh}px`); canvas.style.setProperty("--scale", sc);
    if (sp?.layer && sp.layer.parentElement !== wrap) wrap.append(sp.layer);
    this.geo = { Wp, Hp, camH, x, y, ww, wh, fw, fh, sc, s0 };
    this.decorate();
    return s0;
  }
  release() {
    if (this.wrap.dataset.on !== "1") return;
    delete this.wrap.dataset.on; delete this.studio.dataset.hybrid;
    this.wrap.removeAttribute("style");
    for (const p of ["position", "left", "top"]) this.canvas.style.removeProperty(p);
    const sp = this.stagePro; if (sp?.layer && sp.layer.parentElement !== this.canvas) this.canvas.append(sp.layer);
    this.direction.safe = null; this.geo = null; this.ui.hidden = true; if (this.direction.cam) this.direction.cam.hybridSafe = null;
  }

  /* Zona segura de atención = ficha ∩ (guías de plataforma, subtítulos y cámara). Se entrega a los motores como insets de la región visible. */
  decorate() {
    const g = this.geo, c = this.cfg, sp = this.stagePro, sg = c.show && sp ? sp.state : c.guides, ui = this.ui; if (!g) return;
    if (sp && sp.state.guides !== (c.show ? "sim" : "off") && sp.state.pro) { sp.state.guides = c.show ? "sim" : "off"; sp.updateGuides(); }
    const pct = (v, t) => `${v / t * 100}%`;
    const left = Math.max(g.x, g.Wp * sg.gLeft / 100), right = Math.min(g.x + g.ww, g.Wp * (1 - (sg.gRight + (sg.gSide || 0)) / 100));
    const top = Math.max(g.y, g.camH, g.Hp * sg.gTop / 100), bottom = Math.min(g.y + g.wh, g.Hp * (1 - Math.max(sg.gBottom, c.subs) / 100));
    const ok = right > left + 20 && bottom > top + 20;
    ui.querySelector(".hyb-cam").style.cssText = `top:0;left:0;right:0;height:${pct(g.camH, g.Hp)}`;
    ui.querySelector(".hyb-cam span").textContent = `CÁMARA · Recordly · ${Math.round(1920 * c.cam / 100)} px de alto sobre 1080×1920`;
    ui.querySelector(".hyb-win").style.cssText = `left:${pct(g.x, g.Wp)};top:${pct(g.y, g.Hp)};width:${pct(g.ww, g.Wp)};height:${pct(g.wh, g.Hp)}`;
    ui.querySelector(".hyb-safe").style.cssText = ok ? `left:${pct(left, g.Wp)};top:${pct(top, g.Hp)};width:${pct(right - left, g.Wp)};height:${pct(bottom - top, g.Hp)}` : "display:none";
    ui.querySelector(".hyb-subs").style.cssText = c.subs ? `left:0;right:0;bottom:0;height:${c.subs}%` : "display:none";
    ui.querySelector(".hyb-div").style.top = pct(g.camH, g.Hp);
    this.direction.safe = c.limit && ok ? {
      l: auraHybClamp((left - g.x) / g.ww, 0, .4), r: auraHybClamp((g.x + g.ww - right) / g.ww, 0, .4),
      t: auraHybClamp((top - g.y) / g.wh, 0, .4), b: auraHybClamp((g.y + g.wh - bottom) / g.wh, 0, .4)
    } : null;
    if (this.direction.cam) this.direction.cam.hybridSafe = this.direction.safe;
    ui.hidden = !this.showUi;
    this.reflectReadout();
  }

  refresh() { this.reflect?.(); this.fitCanvas(); }

  /* ---------- panel (tarjeta dentro de Production Control) ---------- */
  build() {
    const sp = this.stagePro; if (!sp?.panel) return;
    const sliders = auraHybridSliders.map(([k, label, min, max, step, unit]) =>
      `<label class="pro-slider">${label} <output data-hy-out="${k}" data-unit="${unit}"></output><input type="range" data-hy-k="${k}" min="${min}" max="${max}" step="${step}"></label>`).join("");
    const card = document.createElement("details");
    card.className = "pro-sec hyb-card"; card.dataset.card = "hyb";
    card.innerHTML = `<summary>Encuadre de grabación · híbrido</summary><div class="pro-body">
      <div class="pro-row" role="group" aria-label="Modo de grabación">
        <button type="button" data-hy-mode="vertical">Vertical completo</button><button type="button" data-hy-mode="h70">Híbrido 70/30</button><button type="button" data-hy-mode="custom">Híbrido personalizado</button></div>
      <label class="pro-field">Preset <select data-hy-preset aria-label="Preset de encuadre"></select></label>
      <div class="pro-row"><input type="text" data-hy-name maxlength="40" placeholder="Nombre del preset" aria-label="Nombre del preset"><button type="button" data-hy-act="save">Guardar</button><button type="button" data-hy-act="del">Eliminar</button></div>
      ${sliders}
      <div class="pro-row"><button type="button" data-hy-act="fitw">Ajustar al ancho</button><button type="button" data-hy-act="center">Centrar</button><button type="button" data-hy-act="reset">Restablecer encuadre</button></div>
      <div class="pro-row"><button type="button" data-hy-act="guides" aria-pressed="false" title="Muestra u oculta las líneas de TikTok / Instagram, la cámara y la zona segura. Nunca salen en la grabación limpia.">Simular TikTok / Instagram</button></div>
      <div class="pro-row"><button type="button" data-hy-act="frame" title="Encaja el elemento seleccionado en la región visible (o dibujá un rectángulo)">Encuadrar elemento <kbd>E</kbd></button></div>
      <label class="pro-check"><input type="checkbox" data-hy-k="limit"> Mantener el zoom dentro de la zona segura</label>
      <label class="pro-check"><input type="checkbox" data-hy-k="lock"> Bloquear encuadre</label>
      <label class="pro-field">Fondo de la región de cámara <input type="color" data-hy-k="camBg"></label>
      <output class="pro-info" data-hy-info aria-live="off"></output>
      <p class="pro-note" data-hy-note>La región de cámara queda vacía en la salida limpia: ahí colocás la cámara de Recordly. Guías y controles nunca salen en Clean Output.</p></div>`;
    sp.panel.querySelector(".pro-head").after(card);
    this.card = card;
    const st = (() => { try { return JSON.parse(localStorage.getItem("aura-pro-cards")) || {}; } catch { return {}; } })();
    card.open = st.hyb ?? true;
    card.addEventListener("toggle", () => { try { const s = JSON.parse(localStorage.getItem("aura-pro-cards")) || {}; s.hyb = card.open; localStorage.setItem("aura-pro-cards", JSON.stringify(s)); } catch { /* sin almacenamiento */ } });
    this.reflect();
  }

  bind() {
    if (!this.card) return;
    const card = this.card;
    card.addEventListener("input", e => {
      const t = e.target, k = t.dataset.hyK; if (!k) return;
      if (k === "lock") { this.cfg.lock = t.checked; this.save(); this.reflect(); return; }
      if (this.cfg.lock) { this.reflect(); return; }
      this.cfg[k] = t.type === "checkbox" ? t.checked : t.type === "range" ? t.valueAsNumber : t.value;
      this.touch();
    });
    card.addEventListener("change", e => { if (e.target.matches("[data-hy-preset]")) this.applyPreset(e.target.value); });
    card.addEventListener("click", e => {
      const b = e.target.closest("[data-hy-mode],[data-hy-act]"); if (!b) return;
      if (b.dataset.hyMode) { this.applyPreset(b.dataset.hyMode); return; }
      const a = b.dataset.hyAct, c = this.cfg;
      if (a === "frame") { this.frameElement(); return; }
      if (a === "guides") { this.setGuides(!c.show); return; }
      if (a === "save") { this.savePreset(card.querySelector("[data-hy-name]").value.trim()); return; }
      if (a === "del") { this.deletePreset(b); return; }
      if (c.lock) { this.note("Encuadre bloqueado: desbloquealo para modificarlo."); return; }
      if (a === "fitw") Object.assign(c, { hScale: 100, hMargin: 0, hX: 0 });
      else if (a === "center") Object.assign(c, { hX: 0, hY: 0 });
      else if (a === "reset") { this.applyPreset(c.base || "h70"); return; }
      this.touch();
    });
    this.ui.querySelector(".hyb-div").addEventListener("pointerdown", e => this.dragDivider(e));
    this.ui.querySelector(".hyb-div").addEventListener("dblclick", () => { if (!this.cfg.lock) { this.cfg.cam = 30; this.touch(); } });
    document.addEventListener("keydown", e => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== "e" && e.key !== "E")) return;
      const t = e.composedPath()[0]; if (t.isContentEditable || t.closest?.("textarea, select, input:not([type=range]):not([type=checkbox])")) return;
      if (!this.on || !this.stagePro?.state.pro) return;
      e.preventDefault(); this.frameElement();
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && this.sel) { e.stopImmediatePropagation(); this.endSelect(); } }, true);
  }

  /* Cualquier ajuste manual pasa a «Personalizado»; el preset activo se conserva solo mientras no se edita. */
  touch() { if (this.cfg.mode === "vertical") this.cfg.mode = "hybrid"; this.cfg.preset = "custom"; this.save(); this.reflect(); this.fitCanvas(); }

  applyPreset(id) {
    const c = this.cfg, user = c.user.find(p => p.id === id), src = user?.data ?? auraHybridBuiltin[id]; if (!src) return;
    if (c.lock) { this.note("Encuadre bloqueado: desbloquealo para cambiar de preset."); this.reflect(); return; }
    if (id === "custom" && !user) { if (c.mode === "vertical") c.mode = "hybrid"; }   // «Personalizado» conserva los valores actuales
    else for (const k of auraHybridFields) if (src[k] !== undefined) c[k] = k === "guides" ? { ...src[k] } : src[k];
    c.preset = id; if (id !== "custom" || user) c.base = id; this.save();
    const sp = this.stagePro;
    if (sp && src.guides && !(id === "custom" && !user)) { Object.assign(sp.state, src.guides, { guides: c.show ? "sim" : "off" }); if (sp.state.pro) sp.apply(); }
    this.reflect(); this.fitCanvas(); this.dispatchEvent(new CustomEvent("change", { detail: c.preset }));
  }
  savePreset(name) {
    if (!name) { this.note("Escribí un nombre para el preset."); return; }
    const c = this.cfg, sp = this.stagePro, data = {};
    for (const k of auraHybridFields) data[k] = c[k];
    data.guides = Object.fromEntries(Object.keys(auraHybridBase.guides).map(g => [g, sp?.state[g] ?? c.guides[g]]));
    c.guides = { ...data.guides }; if (data.mode === "vertical") data.mode = "hybrid";
    const old = c.user.find(p => p.name === name);
    if (old) old.data = data; else c.user.push({ id: "u" + Date.now().toString(36), name, data });
    c.preset = (old ?? c.user.at(-1)).id; this.save(); this.reflect(); this.note(`Preset «${name}» guardado.`);
  }
  deletePreset(btn) {
    const c = this.cfg, p = c.user.find(x => x.id === c.preset);
    if (!p) { this.note("Elegí un preset propio para eliminarlo (los iniciales no se borran)."); return; }
    if (btn.dataset.confirm !== p.id) { btn.dataset.confirm = p.id; btn.textContent = "¿Confirmar?"; setTimeout(() => { delete btn.dataset.confirm; btn.textContent = "Eliminar"; }, 3000); return; }
    c.user = c.user.filter(x => x.id !== p.id); c.preset = "custom"; delete btn.dataset.confirm; btn.textContent = "Eliminar"; this.save(); this.reflect();
  }
  /* Botón «Simular TikTok / Instagram»: activa o desactiva TODAS las guías privadas (por defecto ocultas). */
  setGuides(on) {
    const c = this.cfg, sp = this.stagePro; c.show = Boolean(on);
    if (sp) { if (c.show) Object.assign(sp.state, auraSafeProfiles.both, { platform: "both", guides: "sim" }); else Object.assign(sp.state, c.guides, { guides: "off" }); sp.state.pro && sp.apply(); }
    this.save(); this.reflect(); this.fitCanvas();
  }
  note(text) { const n = this.card?.querySelector("[data-hy-note]"); if (n) n.textContent = text; }

  reflect() {
    const card = this.card; if (!card) return;
    const c = this.cfg, g = this.geo;
    for (const input of card.querySelectorAll("[data-hy-k]")) {
      const k = input.dataset.hyK, v = c[k];
      if (input.type === "checkbox") input.checked = Boolean(v); else if (document.activeElement !== input) input.value = k === "hybW" && !v ? 0 : v;
      input.disabled = c.lock && k !== "lock";
    }
    for (const out of card.querySelectorAll("[data-hy-out]")) { const k = out.dataset.hyOut; out.value = k === "hybW" && !c[k] ? "auto" : c[k] + out.dataset.unit; }
    const sel = card.querySelector("[data-hy-preset]");
    const opts = [...Object.entries(auraHybridBuiltin).map(([id, p]) => [id, p.name]), ...c.user.map(p => [p.id, "★ " + p.name])];
    if (sel.options.length !== opts.length || opts.some(([id, n], i) => sel.options[i].value !== id || sel.options[i].textContent !== n)) sel.replaceChildren(...opts.map(([id, n]) => Object.assign(document.createElement("option"), { value: id, textContent: n })));
    sel.value = c.preset; sel.disabled = c.lock;
    for (const b of card.querySelectorAll("[data-hy-mode]")) b.setAttribute("aria-pressed", String(b.dataset.hyMode === "vertical" ? c.mode === "vertical" : b.dataset.hyMode === "h70" ? c.mode !== "vertical" && c.preset === "h70" : c.mode !== "vertical" && c.preset !== "h70"));
    card.querySelector('[data-hy-act="guides"]')?.setAttribute("aria-pressed", String(c.show));
    for (const b of card.querySelectorAll("[data-hy-act]")) if (["fitw", "center", "reset"].includes(b.dataset.hyAct)) b.disabled = c.lock;
    this.studio.toggleAttribute("data-hybrid-lock", c.lock && this.on);
    this.reflectReadout();
  }
  reflectReadout() {
    const out = this.card?.querySelector("[data-hy-info]"), g = this.geo, c = this.cfg; if (!out) return;
    if (!g) { out.value = this.cfg.mode === "vertical" ? "Modo vertical completo: la ficha ocupa todo el 9:16." : "Se aplicará al entrar en modo grabación."; return; }
    const k = 1080 / g.Wp, r = n => Math.round(n * k);
    out.value = `Salida 1080×1920 · cámara 1080×${r(g.camH)} · ficha 1080×${r(g.Hp - g.camH)}\nViewport lógico ${Math.round(g.fw)}×${Math.round(g.fh)} px · escala ${(g.sc).toFixed(2)}× · ventana ${r(g.ww)}×${r(g.wh)} en x ${r(g.x)}, y ${r(g.y)}${c.lock ? " · BLOQUEADO" : ""}`;
  }

  /* ---------- divisoria arrastrable ---------- */
  dragDivider(e) {
    e.preventDefault();
    if (this.cfg.lock || !this.geo) return;
    const r = this.wrap.getBoundingClientRect();
    const move = ev => { this.cfg.cam = Math.round(auraHybClamp((ev.clientY - r.top) / r.height * 100, 10, 60) * (ev.shiftKey ? 10 : 2)) / (ev.shiftKey ? 10 : 2); this.touch(); };
    const stop = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", stop); };
    addEventListener("pointermove", move); addEventListener("pointerup", stop);
  }

  /* ---------- Encuadrar elemento ---------- */
  frameElement() {
    const d = this.direction, t = d.zoomTarget && !d.zoomTarget.manual ? d.zoomTarget : d.lastPick?.node?.isConnected ? d.lastPick : null;
    if (!t) { this.startSelect(); return "select"; }
    if (d.zoomTarget?.node === t.node) { Object.assign(d.zoomTarget, { manualScale: undefined, frozen: false, level: undefined }); d.reframe(); return "refit"; }
    const r = framingRect(t); if (!r) { this.startSelect(); return "select"; }
    d.focusClick(t, { clientX: (r.left + r.right) / 2, clientY: (r.top + r.bottom) / 2 }, true);
    return "focus";
  }
  startSelect() {
    if (this.sel) return;
    const box = this.ui.querySelector(".hyb-sel"), ov = document.createElement("div"); ov.className = "hyb-catch hyb-private";
    ov.innerHTML = "<b>Dibujá un rectángulo sobre el elemento · Esc cancela</b>";
    const c = this.canvas; c.append(ov); this.sel = ov; this.note("Dibujá un rectángulo sobre el elemento a encuadrar.");
    let x0, y0;
    ov.addEventListener("pointerdown", e => {
      e.preventDefault(); ov.setPointerCapture(e.pointerId); x0 = e.clientX; y0 = e.clientY; box.hidden = false;
      const wr = this.wrap.getBoundingClientRect(), draw = ev => { Object.assign(box.style, { left: `${Math.min(x0, ev.clientX) - wr.left}px`, top: `${Math.min(y0, ev.clientY) - wr.top}px`, width: `${Math.abs(ev.clientX - x0)}px`, height: `${Math.abs(ev.clientY - y0)}px` }); };
      const up = ev => { ov.removeEventListener("pointermove", draw); ov.removeEventListener("pointerup", up); box.hidden = true; this.endSelect(); this.frameRect(Math.min(x0, ev.clientX), Math.min(y0, ev.clientY), Math.abs(ev.clientX - x0), Math.abs(ev.clientY - y0)); };
      ov.addEventListener("pointermove", draw); ov.addEventListener("pointerup", up);
    });
  }
  endSelect() { this.sel?.remove(); this.sel = null; const b = this.ui.querySelector(".hyb-sel"); if (b) b.hidden = true; }
  /* Rectángulo en px de pantalla → elemento del documento que mejor lo contiene → mismo flujo que un clic de encuadre. */
  frameRect(x, y, w, h) {
    const d = this.direction, fr = d.frame.getBoundingClientRect(), k = d.frame.clientWidth / fr.width, doc = d.doc;
    if (!doc || w < 6 || h < 6) { this.note("Rectángulo demasiado pequeño."); return false; }
    const L = (x - fr.left) * k, T = (y - fr.top) * k, R = L + w * k, B = T + h * k, area = (R - L) * (B - T);
    let node = doc.elementFromPoint((L + R) / 2, (T + B) / 2), best = null;
    for (let n = node; n && n !== doc.body && n !== doc.documentElement; n = n.parentElement) {
      const q = n.getBoundingClientRect(), ix = Math.max(0, Math.min(R, q.right) - Math.max(L, q.left)) * Math.max(0, Math.min(B, q.bottom) - Math.max(T, q.top)), qa = Math.max(1, q.width * q.height);
      if (ix / area > .6) { best = n; if (qa > area * 2.4) break; }
    }
    if (!best) { this.note("No se detectó un elemento: probá un rectángulo más ajustado."); return false; }
    const q = best.getBoundingClientRect(), cx = (q.left + q.right) / 2, cy = (q.top + q.bottom) / 2;
    const target = frameTarget({ target: best, clientX: cx, clientY: cy, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false });
    if (!target) { this.note("El elemento no se puede encuadrar."); return false; }
    if (d.zoomTarget?.node === target.node) { Object.assign(d.zoomTarget, { manualScale: undefined, frozen: false, level: undefined }); d.reframe(); }
    else d.focusClick(target, { clientX: cx, clientY: cy }, true);
    this.note("Elemento encuadrado en la región visible.");
    return true;
  }

  /* El modo grabación llama a sync(): se muestra el selector de encuadre y se respeta la última configuración usada. */
  sync(recording) {
    if (this.cleanWindow) return;
    if (!recording) { this.hideChooser(); this.fitCanvas(); return; }
    if (this.card) { this.card.open = true; this.card.dataset.pulse = "1"; setTimeout(() => this.card && delete this.card.dataset.pulse, 1800); }
    this.showChooser();
  }
  showChooser() {
    this.hideChooser();
    const el = document.createElement("div"); el.className = "hyb-chooser hyb-private"; el.setAttribute("role", "group"); el.setAttribute("aria-label", "Modo de grabación");
    const last = this.cfg.mode === "vertical" ? "vertical" : this.cfg.preset === "h70" ? "h70" : "custom";
    el.innerHTML = `<b>Encuadre de grabación</b><button type="button" data-ch="vertical">Vertical completo</button><button type="button" data-ch="h70">Híbrido 70/30</button><button type="button" data-ch="custom">Híbrido personalizado</button><button type="button" data-ch="keep" aria-label="Cerrar">✕</button>`;
    el.querySelector(`[data-ch="${last}"]`)?.setAttribute("data-last", "");
    el.addEventListener("click", e => { const b = e.target.closest("[data-ch]"); if (!b) return; if (b.dataset.ch !== "keep") this.applyPreset(b.dataset.ch); this.hideChooser(); });
    document.body.append(el); this.chooser = el; this.chooserTimer = setTimeout(() => this.hideChooser(), 9000);
    this.chooserAway = e => { if (!el.contains(e.target)) this.hideChooser(); }; document.addEventListener("pointerdown", this.chooserAway, true);
  }
  hideChooser() { clearTimeout(this.chooserTimer); if (this.chooserAway) document.removeEventListener("pointerdown", this.chooserAway, true); this.chooserAway = null; this.chooser?.remove(); this.chooser = null; }
}
