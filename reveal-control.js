"use strict";

/* Controles de AURA REVEAL PRO: ajustan AuraComparison (no hay otro comparador). Presets reutilizables en localStorage. */
const revealSliders = [
  ["ratio", "Distribución original / propuesta", 15, 85, 1, "%"], ["gap", "Separación", 0, 60, 1, " px"], ["margin", "Márgenes", 0, 60, 1, " px"],
  ["scaleA", "Escala · original", 40, 300, 5, "%"], ["scaleB", "Escala · propuesta", 40, 300, 5, "%"],
  ["inMs", "Entrada", 350, 650, 10, " ms"], ["outMs", "Salida", 250, 450, 10, " ms"]
];

class AuraRevealControl {
  constructor(host, comparison, { open, leave }) {
    Object.assign(this, { host, comparison, open, leave });
    this.presets = [];
    try { this.presets = JSON.parse(localStorage.getItem("aura-studio-reveal"))?.presets ?? []; } catch {}
    host.innerHTML = `
      <div class="row" role="group" aria-label="Modo de comparación">
        <button type="button" data-rv="split">Cortina</button><button type="button" data-rv="parallel">Paralelo</button><button type="button" data-rv="stack">Apilado</button>
        <button type="button" data-rv="close">Individual</button></div>
      <div class="row" role="group" aria-label="Cortina"><button type="button" data-rv-axis="h">Cortina horizontal</button><button type="button" data-rv-axis="v">Cortina vertical</button></div>
      <div class="row" role="group" aria-label="Estética"><button type="button" data-rv-style="clean">Clean</button><button type="button" data-rv-style="obsidian">Obsidian</button><button type="button" data-rv-style="editorial">Editorial</button><button type="button" data-rv-style="focus">Focus</button></div>
      <div class="row" role="group" aria-label="Región comparada"><button type="button" data-rv="r-full">Página</button><button type="button" data-rv="r-fold">Primer pantallazo</button><button type="button" data-rv="r-sel">Selección</button></div>
      <div class="row"><button type="button" data-rv="a-set">Fijar anclas</button><button type="button" data-rv="a-go">Ir a anclas</button><button type="button" data-rv="sweep">Barrido de cortina</button></div>
      ${revealSliders.map(([k, label, min, max, step, unit]) => `<label>${label} <output data-rv-out="${k}" data-unit="${unit}"></output><input type="range" data-rv-k="${k}" min="${min}" max="${max}" step="${step}"></label>`).join("")}
      <label class="check"><input type="checkbox" data-rv-k="linked"> Cámara vinculada (Alt + rueda: un solo lado)</label>
      <label class="check"><input type="checkbox" data-rv-k="labels"> Etiquetas Antes / Propuesta</label>
      <label class="check"><input type="checkbox" data-rv-k="frames"> Marcos</label>
      <label>Fondo <input type="color" data-rv-k="bg"></label>
      <div class="row"><button type="button" data-rv="swap">Focus Swap</button><button type="button" data-rv="sync">Restaurar sincronización</button><button type="button" data-rv="reset">Restaurar composición</button></div>
      <div class="row"><select data-rv-preset aria-label="Presets de Reveal"></select><button type="button" data-rv="p-save">Guardar</button><button type="button" data-rv="p-apply">Aplicar</button><button type="button" data-rv="p-del">Borrar</button></div>
      <p class="muted" data-rv-note></p>`;
    host.addEventListener("input", ({ target }) => {
      const k = target.dataset.rvK;
      if (!k) return;
      comparison.setReveal({ [k]: target.type === "checkbox" ? target.checked : target.type === "range" ? target.valueAsNumber : target.value });
      this.reflect();
    });
    host.addEventListener("click", ({ target }) => {
      const b = target.closest("button");
      if (!b) return;
      if (b.dataset.rvAxis) { comparison.setReveal({ axis: b.dataset.rvAxis }); this.reflect(); return; }
      if (b.dataset.rvStyle) { comparison.setReveal({ style: b.dataset.rvStyle }); this.reflect(); return; }
      const a = b.dataset.rv;
      if (["split", "parallel", "stack"].includes(a)) this.open(a);
      else if (a === "close") this.leave();
      else if (a === "swap") comparison.focusSwap() || this.note("Abrí el modo paralelo o apilado para usar Focus Swap.");
      else if (a === "sync") comparison.restoreSync();
      else if (a === "r-full") comparison.region("full") || this.note("Abrí el modo paralelo o apilado.");
      else if (a === "r-fold") comparison.region("fold") || this.note("Abrí el modo paralelo o apilado.");
      else if (a === "r-sel") comparison.region("selection") || this.note("Seleccioná un elemento (clic o Spotlight) antes de abrir la comparación.");
      else if (a === "a-set") comparison.setAnchors() ? this.note("Anclas fijadas.") : this.note("Abrí el modo paralelo o apilado.");
      else if (a === "a-go") comparison.goAnchors() || this.note("Todavía no fijaste anclas.");
      else if (a === "sweep") { if (comparison.mode !== "split") this.open("split"); setTimeout(() => comparison.sweep(), 50); }
      else if (a === "reset") { comparison.setReveal({ ...revealDefaults }); comparison.restoreSync(); }
      else if (a === "p-save") this.savePreset();
      else if (a === "p-apply") this.applyPreset();
      else if (a === "p-del") this.deletePreset();
      this.reflect();
    });
    comparison.addEventListener("geometry", () => this.reflect());
    this.reflect();
  }

  note(text) { this.host.querySelector("[data-rv-note]").textContent = text; }

  savePreset() {
    const name = prompt("Nombre del preset de Reveal", "Reveal " + (this.presets.length + 1));
    if (!name) return;
    this.presets.push({ id: Date.now().toString(36), name, config: { ...this.comparison.reveal } });
    this.comparison.saveReveal({ presets: this.presets });
  }
  selected() { return this.presets.find(p => p.id === this.host.querySelector("[data-rv-preset]").value); }
  applyPreset() { const p = this.selected(); if (p) { this.comparison.setReveal({ ...revealDefaults, ...p.config }); if (this.comparison.isReveal) this.comparison.restoreSync(); } }
  deletePreset() { const p = this.selected(); if (p) { this.presets = this.presets.filter(x => x !== p); this.comparison.saveReveal({ presets: this.presets }); } }

  reflect() {
    const c = this.comparison, r = c.reveal;
    for (const input of this.host.querySelectorAll("[data-rv-k]")) {
      const v = r[input.dataset.rvK];
      if (input.type === "checkbox") input.checked = Boolean(v); else if (document.activeElement !== input) input.value = v;
    }
    for (const out of this.host.querySelectorAll("[data-rv-out]")) out.value = r[out.dataset.rvOut] + out.dataset.unit;
    for (const b of this.host.querySelectorAll("[data-rv]")) if (["split", "parallel", "stack"].includes(b.dataset.rv)) b.setAttribute("aria-pressed", String(c.mode === b.dataset.rv));
    for (const b of this.host.querySelectorAll("[data-rv-style]")) b.setAttribute("aria-pressed", String((r.style ?? "obsidian") === b.dataset.rvStyle));
    for (const b of this.host.querySelectorAll("[data-rv-axis]")) b.setAttribute("aria-pressed", String(r.axis === b.dataset.rvAxis));
    const select = this.host.querySelector("[data-rv-preset]"), keep = select.value;
    if (select.options.length !== this.presets.length) { select.replaceChildren(...this.presets.map(p => { const o = document.createElement("option"); o.value = p.id; o.textContent = p.name; return o; })); select.value = keep; }
  }
}
