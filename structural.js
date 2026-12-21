"use strict";

/* AURA STRUCTURAL V2 — comprensión estructural de la ficha. No es otro detector: consume los items de AuraAttentionAnalyzer
   (DOM) o las regiones/OCR/saliencia de Image Mode a través de AuraAutoThermal.structureInput() y los organiza en una jerarquía
   sección › componente › subcomponente › elemento. La jerarquía visual es una estimación estructural, no una medición de compradores. */
const structuralKey = "aura-studio-structural";
const structuralDefaults = Object.freeze({
  anatomy: true, spacing: false, hierarchy: false, wireframe: false, simplify: 0, intensity: 70, stroke: 1.2, opacity: 85,
  group: 50, depth: 3, names: false, measures: false, align: false, mode: "anatomy", background: "graphite", ms: 350
});
/* Cuatro modos exclusivos (cada uno enciende su capa) y cuatro presets. Los nombres y medidas quedan apagados por defecto. */
const structuralModes = ["anatomy", "spacing", "hierarchy", "wireframe"];
const structuralBackgrounds = { original: { bg: "rgba(0,0,0,0)", gray: 0 }, graphite: { bg: "rgba(20,20,21,.6)", gray: 1 }, obsidian: { bg: "rgba(6,6,7,.86)", gray: 1 } };
const structuralPresets = Object.freeze({
  minimal: { mode: "anatomy", depth: 2, intensity: 45, stroke: .8, opacity: 60, background: "graphite", names: false, measures: false, align: false, simplify: 0, ms: 300 },
  architecture: { mode: "anatomy", depth: 4, intensity: 80, stroke: 1.2, opacity: 90, background: "obsidian", names: false, measures: false, align: true, simplify: 0, ms: 350 },
  precision: { mode: "spacing", depth: 3, intensity: 85, stroke: 1, opacity: 95, background: "obsidian", names: false, measures: true, align: true, simplify: 0, ms: 250 },
  cinematic: { mode: "wireframe", depth: 3, intensity: 70, stroke: 1.4, opacity: 90, background: "obsidian", names: false, measures: false, align: false, simplify: 75, ms: 500 }
});
const structuralModePatch = mode => Object.fromEntries(structuralModes.map(m => [m, m === mode]));
const structuralNames = {
  product: "Imagen principal", photo: "Fotografía", thumb: "Miniatura", banner: "Banner", headline: "Titular", subhead: "Propuesta de valor",
  description: "Texto", price: "Precio", oldprice: "Oferta", discount: "Oferta", installments: "Cuotas", variants: "Variantes", cta: "CTA", button: "Botón",
  benefits: "Beneficio", shipping: "Envío", warranty: "Garantía", delivery: "Envío", reviews: "Reseñas", rating: "Prueba social", nav: "Navegación", icon: "Icono",
  faq: "Pregunta frecuente", empty: "Vacío"
};
const structuralFamily = role => ({ product: "media", photo: "media", thumb: "media", banner: "media", headline: "text", subhead: "text", description: "text",
  price: "buy", oldprice: "buy", discount: "buy", installments: "buy", variants: "buy", cta: "buy", button: "buy", shipping: "buy", warranty: "buy", delivery: "buy",
  reviews: "proof", benefits: "proof", rating: "proof", nav: "chrome", icon: "chrome" })[role] ?? "text";

class AuraStructure {
  static gap(a, b) {
    return { x: Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w)), y: Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h)) };
  }
  static union(list) {
    const x0 = Math.min(...list.map(r => r.x)), y0 = Math.min(...list.map(r => r.y)), x1 = Math.max(...list.map(r => r.x + r.w)), y1 = Math.max(...list.map(r => r.y + r.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /* Devuelve {nodes, roots, page, source}. Cada nodo: {id, level 0..3, role, label, rect(página), children, parent, score, tier, els}. */
  static build(input, { group = 50 } = {}) {
    const { items, page, source } = input;
    const u = Math.max(.6, page.w / 390), factor = .4 + group / 100 * 1.2, vh = page.vh;
    const neutral = { scenario: "neutral", semantic: 35, contrast: 40 };
    // 1 · elementos únicos (sin duplicar contenedores ni medios anidados)
    let els = items.filter(i => i.role !== "empty" && i.r.w >= 8 && i.r.h >= 8).map(i => ({ item: i, role: i.role, r: i.r }));
    const copies = els.map(e => ({ ...e.item }));
    AuraSemanticWeights.score(copies, page, neutral);
    els.forEach((e, i) => { e.score = copies[i].score; e.signals = copies[i].signals; });
    els.sort((a, b) => b.r.w * b.r.h - a.r.w * a.r.h);
    const kept = [];
    for (const e of els) {
      const dup = kept.some(k => {
        const ix = Math.max(0, Math.min(k.r.x + k.r.w, e.r.x + e.r.w) - Math.max(k.r.x, e.r.x)), iy = Math.max(0, Math.min(k.r.y + k.r.h, e.r.y + e.r.h) - Math.max(k.r.y, e.r.y));
        return ix * iy / Math.min(k.r.w * k.r.h, e.r.w * e.r.h) > .85 && structuralFamily(k.role) === structuralFamily(e.role);
      });
      if (!dup) kept.push(e);
    }
    els = kept.sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
    els.forEach((e, i) => { e.id = "s-" + e.role + "-" + i; e.level = 3; e.children = []; e.label = structuralNames[e.role] ?? e.role; });
    // 2 · componentes por proximidad, alineación y familia semántica
    const parent = els.map((_, i) => i), find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const bounds = els.map(e => ({ ...e.r })), sizes = els.map(() => 1);
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = els[i], b = els[j];
      if (b.r.y - (a.r.y + a.r.h) > 60 * u * factor) break;
      const fa = structuralFamily(a.role), fb = structuralFamily(b.role);
      if (fa === "chrome" || fb === "chrome" || fa !== fb && !(fa === "buy" && fb === "text" && b.role === "subhead" || fb === "buy" && fa === "text" && a.role === "headline")) continue;
      const g = AuraStructure.gap(a.r, b.r), ox = Math.min(a.r.x + a.r.w, b.r.x + b.r.w) - Math.max(a.r.x, b.r.x), oy = Math.min(a.r.y + a.r.h, b.r.y + b.r.h) - Math.max(a.r.y, b.r.y);
      const aligned = ox / Math.min(a.r.w, b.r.w) >= .3 || oy / Math.min(a.r.h, b.r.h) >= .3 || Math.abs(a.r.x - b.r.x) < 4 * u;
      if (g.x > 28 * u * factor || g.y > 24 * u * factor || !aligned) continue;
      const ra = find(i), rb = find(j);
      if (ra === rb) continue;
      const merged = AuraStructure.union([bounds[ra], bounds[rb]]);
      if (merged.h > vh * 1.5 || merged.w > page.w * 1.05 && merged.h > vh * .7 || sizes[ra] + sizes[rb] > 40) continue;
      parent[rb] = ra; bounds[ra] = merged; sizes[ra] += sizes[rb];
    }
    const groups = new Map();
    els.forEach((e, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)).push(e); });
    const units = [];
    let n = 0;
    for (const members of groups.values()) {
      if (members.length === 1) { units.push(members[0]); continue; }
      const roles = new Set(members.map(m => m.role));
      const label = roles.has("cta") && (roles.has("price") || roles.has("variants")) ? "Bloque de compra" : roles.has("price") ? "Precio y oferta" : roles.has("reviews") ? "Reseñas"
        : roles.has("benefits") ? "Beneficios" : roles.has("shipping") || roles.has("warranty") ? "Envíos y garantías" : roles.has("thumb") || roles.has("product") ? "Galería"
        : roles.has("headline") && roles.has("subhead") ? "Titular y propuesta de valor" : roles.has("photo") ? "Imagen" : roles.has("variants") ? "Variantes" : "Texto";
      const comp = { id: "s-comp-" + n++, level: 1, role: "component", label, rect: AuraStructure.union(members.map(m => m.r)), children: members, els: members };
      members.forEach(m => { m.parent = comp; });
      // subcomponentes: filas con ≥2 elementos cuando el componente es grande
      if (members.length >= 6) {
        const rows = [];
        for (const m of members) { const row = rows.find(r => Math.abs(r.cy - (m.r.y + m.r.h / 2)) < Math.max(m.r.h, r.minH) * .6); if (row) { row.list.push(m); row.cy = row.list.reduce((s, x) => s + x.r.y + x.r.h / 2, 0) / row.list.length; row.minH = Math.min(row.minH, m.r.h); } else rows.push({ cy: m.r.y + m.r.h / 2, minH: m.r.h, list: [m] }); }
        const subs = rows.filter(r => r.list.length >= 2 && r.list.length < members.length);
        if (subs.length) {
          comp.children = [];
          const inSub = new Set();
          for (const r of subs) { const sub = { id: "s-sub-" + n++, level: 2, role: "sub", label: "Fila", rect: AuraStructure.union(r.list.map(m => m.r)), children: r.list, els: r.list, parent: comp }; r.list.forEach(m => { m.parent = sub; inSub.add(m); }); comp.children.push(sub); }
          for (const m of members) if (!inSub.has(m)) comp.children.push(m);
        }
      }
      units.push(comp);
    }
    // 3 · secciones: bandas verticales separadas por espacio; el texto del rótulo sale de la semántica dominante
    units.sort((a, b) => (a.rect?.y ?? a.r.y) - (b.rect?.y ?? b.r.y));
    const rectOf = x => x.rect ?? x.r, sections = [];
    let current = null;
    for (const unit of units) {
      const r = rectOf(unit);
      if (current && r.y <= current.bottom + 110 * u * factor && !(structuralFamily(unit.role) === "chrome") === !current.chrome) { current.units.push(unit); current.bottom = Math.max(current.bottom, r.y + r.h); }
      else { current = { units: [unit], bottom: r.y + r.h, chrome: structuralFamily(unit.role) === "chrome" }; sections.push(current); }
    }
    const nodes = [], roots = [];
    sections.forEach((s, i) => {
      const all = s.units.flatMap(x => x.els ?? [x]);
      const roles = new Set(all.map(x => x.role));
      const top = s.units[0] && rectOf(s.units[0]).y;
      const label = s.chrome ? "Navegación" : roles.has("product") && top < vh * 1.3 ? "Hero" : roles.has("cta") && roles.has("price") ? "Compra" : roles.has("reviews") ? "Reseñas"
        : roles.has("benefits") ? "Beneficios" : roles.has("shipping") || roles.has("warranty") ? "Envíos y garantías"
        : all.filter(x => structuralFamily(x.role) === "media").length >= 3 ? "Galería" : all.every(x => structuralFamily(x.role) === "text") ? "Contenido" : `Sección ${i + 1}`;
      const rect = AuraStructure.union(s.units.map(rectOf));
      const sec = { id: "s-sec-" + i, level: 0, role: "section", label, rect, children: s.units, els: all };
      s.units.forEach(x => { x.parent = sec; });
      roots.push(sec);
    });
    const walk = (node, depth = 0) => { node.depth = depth; nodes.push(node); for (const c of node.children ?? []) walk(c, depth + 1); };
    roots.forEach(r => walk(r));
    // 4 · puntuación estructural relativa y niveles dominante / secundario / terciario
    for (const node of nodes.slice().reverse()) {
      if (node.level === 3) continue;
      const scores = node.els.map(e => e.score ?? 0);
      node.score = Math.max(...scores) * .6 + scores.reduce((s, v) => s + v, 0) / scores.length * .4;
    }
    for (const level of [3, 2, 1, 0]) {
      const list = nodes.filter(x => x.level === level).sort((a, b) => b.score - a.score);
      list.forEach((x, i) => { const q = i / Math.max(1, list.length); x.tier = q < .15 ? 0 : q < .5 ? 1 : 2; x.rank = i + 1; });
    }
    return { nodes, roots, elements: els, page, source, u };
  }

  /* Alineaciones: bordes izquierdos / centros compartidos por ≥3 elementos (tolerancia 2 px lógicos). */
  static alignments(model) {
    const tol = 2 * model.u, buckets = new Map();
    for (const e of model.elements) for (const [kind, x] of [["left", e.r.x], ["center", e.r.x + e.r.w / 2], ["right", e.r.x + e.r.w]]) {
      const key = kind + ":" + Math.round(x / tol);
      (buckets.get(key) ?? buckets.set(key, { kind, x, n: 0 }).get(key)).n++;
    }
    return [...buckets.values()].filter(b => b.n >= 3).sort((a, b) => b.n - a.n).slice(0, 6);
  }

  /* Componente más pequeño de nivel ≤1 que contiene al elemento DOM (o a la región de imagen) indicado. */
  static containing(model, node) {
    if (!node) return null;
    const hit = model.nodes.filter(n => n.level <= 1 && n.els.some(e => e.item.el === node || e.item.el?.contains?.(node) || node.contains?.(e.item.el)));
    return hit.sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h)[0] ?? null;
  }
}

class AuraStructuralView {
  constructor(overlay) {
    Object.assign(this, { overlay, direction: overlay.direction, auto: null, cache: null, fs: new WeakMap() });
    this.state = { ...structuralDefaults };
    try { Object.assign(this.state, JSON.parse(localStorage.getItem(structuralKey)) ?? {}); } catch {}
    if (!structuralModes.includes(this.state.mode)) this.state.mode = structuralModes.find(m => this.state[m]) ?? "anatomy";
    if (!structuralBackgrounds[this.state.background]) this.state.background = "graphite";
    this.state.ms = Math.min(500, Math.max(250, +this.state.ms || 350));
    this.state.simplify = Math.round(this.state.simplify / 25) * 25;
    Object.assign(this.state, structuralModePatch(this.state.mode));
    this.stats = { builds: 0, hits: 0, lastMs: 0 };
    this.selected = null;
  }

  /* Precalienta en tiempo ocioso la lectura del DOM que hacen los detectores existentes (la primera tarda cientos de ms):
     así la primera entrada a Rayos X no pierde fotogramas. No dibuja nada. */
  prewarm() {
    cancelIdleCallback?.(this.idle);
    const run = () => { try { if (!this.overlay.xrayVisible) this.model(); } catch {} };
    this.idle = typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 4000 }) : setTimeout(run, 1500);
  }

  save() { try { localStorage.setItem(structuralKey, JSON.stringify(this.state)); } catch {} }

  set(patch) {
    if (patch.mode) Object.assign(patch, structuralModePatch(patch.mode));
    Object.assign(this.state, patch); this.save(); if ("group" in patch) this.cache = null; this.overlay.paint(); }

  model() {
    const input = this.auto?.structureInput(this.overlay.frame);
    if (!input) return null;
    const key = input.key + "|" + this.state.group;
    if (this.cache?.key === key) { this.stats.hits++; return this.cache.model; }
    const t0 = performance.now();
    const model = AuraStructure.build(input, { group: this.state.group });
    model.alignments = AuraStructure.alignments(model);
    this.cache = { key, model };
    this.stats.builds++; this.stats.lastMs = +(performance.now() - t0).toFixed(1);
    this.dispatch?.();
    return model;
  }

  /* página → px del escenario (misma geometría que framingOverlay: cámara, zoom y scroll incluidos) */
  mapper(model, context) {
    const frame = this.overlay.frame, win = frame.contentWindow, doc = frame.contentDocument;
    if (model.source === "image") {
      const img = doc.querySelector("[data-aura-image-scene] img, img");
      const q = img?.getBoundingClientRect();
      if (!q?.width) return null;
      const sx = context.sx, kx = q.width / model.page.w, ky = q.height / model.page.h;
      return r => ({ left: context.x + (q.left + r.x * kx) * sx, top: context.y + (q.top + r.y * ky) * context.sy, right: context.x + (q.left + (r.x + r.w) * kx) * sx, bottom: context.y + (q.top + (r.y + r.h) * ky) * context.sy });
    }
    const scrollX = win.scrollX || 0, scrollY = win.scrollY || 0;
    return r => ({ left: context.x + (r.x - scrollX) * context.sx, top: context.y + (r.y - scrollY) * context.sy, right: context.x + (r.x + r.w - scrollX) * context.sx, bottom: context.y + (r.y + r.h - scrollY) * context.sy });
  }

  fontSize(el) {
    if (!el?.ownerDocument) return 16;
    let v = this.fs.get(el);
    if (v === undefined) { v = parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).fontSize) || 16; this.fs.set(el, v); }
    return v;
  }

  /* Devuelve nodos SVG. Todo se calcula desde la caché del modelo; aquí solo se transforma y se dibuja. */
  render(width, height, context) {
    const model = this.model();
    if (!model || !context) return null;
    const map = this.mapper(model, context);
    if (!map) return null;
    const s = this.state, svg = (tag, a) => this.overlay.svg(tag, a);
    const out = [], labels = [];
    const k = s.simplify / 100, op = s.opacity / 100, inten = s.intensity / 100, w0 = s.stroke;
    const selectedDom = this.direction.spotTarget?.node ?? this.direction.zoomTarget?.node ?? this.direction.inspectionTarget?.node;
    const sel = this.selected && model.nodes.includes(this.selected) ? this.selected : AuraStructure.containing(model, selectedDom);
    this.current = sel;
    const visible = r => r.bottom > 0 && r.top < height && r.right > 0 && r.left < width;
    const tone = tier => [1, .62, .34][tier] * inten;
    const draw = (node, extra = {}) => {
      const b = map(node.rect ?? node.r);
      if (!visible(b)) return null;
      const bw = b.right - b.left, bh = b.bottom - b.top;
      if (bw < 5 || bh < 5) return null;
      return { b, bw, bh };
    };
    // fondo graphite al simplificar: el contenido real se desvanece, la estructura permanece
    this.fade(k);
    // jerarquía: relleno por nivel de protagonismo
    if (s.hierarchy) {
      // niveles relativos a lo que está en pantalla: siempre hay un dominante, algunos secundarios y el resto terciario
      const shown = model.elements.map(e => ({ e, d: draw(e) })).filter(x => x.d).sort((a, b) => (b.e.score ?? 0) - (a.e.score ?? 0));
      shown.forEach((x, i) => { x.tier = i === 0 || i / shown.length < .12 ? 0 : i / shown.length < .45 ? 1 : 2; });
      for (const { e, d, tier } of shown) {
        // dominante / secundario / terciario: grosor y brillo del trazo (relleno apenas insinuado solo en el dominante)
        const bright = [1, .58, .26][tier] * (.55 + .45 * inten) * op;
        out.push(svg("rect", { x: d.b.left, y: d.b.top, width: d.bw, height: d.bh, class: "sx-tier", "data-tier": tier, fill: tier === 0 ? `rgba(242,242,242,${(.07 * op).toFixed(3)})` : "none",
          stroke: `rgba(244,244,244,${bright.toFixed(3)})`, "stroke-width": (w0 * [2.4, 1.3, .7][tier]).toFixed(2), rx: 2 }));
        if (s.names && e.rank <= 5 && tier === 0 && d.bh > 16 && d.bw > 22) { const t = svg("text", { x: d.b.left + 4, y: d.b.top + 13, class: "sx-rank" }); t.textContent = e.rank; labels.push(t); }
      }
    }
    // anatomía: contornos por nivel (sección › componente › subcomponente › elemento)
    if (s.anatomy || s.wireframe) {
      for (const node of model.nodes) {
        // un elemento suelto dentro de una sección ES su componente (sin contenedor artificial): cuenta como nivel 1
        const level = node.level === 3 ? Math.min(3, (node.parent?.level ?? 2) + 1) : node.level;
        if (level + 1 > s.depth) continue;
        const d = draw(node); if (!d) continue;
        const base = level === 0 ? .26 : level === 1 ? .46 + .3 * k : level === 2 ? .34 + .2 * k : (.5 + .4 * k) * tone(node.tier);
        const alpha = Math.min(1, base * (level === 3 ? 1 : inten + .25)) * op;
        const attrs = { x: d.b.left, y: d.b.top, width: d.bw, height: d.bh, class: "sx-box", "data-level": level, "data-tier": node.tier, stroke: `rgba(238,238,238,${alpha.toFixed(3)})`, "stroke-width": (w0 * (level === 0 ? .8 : level === 1 ? 1.15 : 1) * (level === 3 ? [1.4, 1, .7][node.tier] : 1)).toFixed(2), rx: level === 3 ? 2 : 3 };
        if (level === 0) attrs["stroke-dasharray"] = "6 5";
        if (node === sel) { attrs.stroke = "#fff"; attrs["stroke-width"] = (w0 * 2).toFixed(2); delete attrs["stroke-dasharray"]; }
        out.push(svg("rect", attrs));
        if (s.names && level <= 1 && d.bw > 60 && d.bh > 24 && labels.length < 40) { const t = svg("text", { x: d.b.left + 5, y: d.b.top + 12, class: "sx-name" }); t.textContent = node.label; labels.push(t); }
        if (s.names && level === 3 && node === sel) { const t = svg("text", { x: d.b.left + 5, y: d.b.top + 12, class: "sx-name" }); t.textContent = node.label; labels.push(t); }
      }
    }
    // wireframe: forma esquemática por tipo (imagen, texto, botón…) que conserva posición, proporción y jerarquía
    if (s.wireframe && k > 0) {
      const strength = Math.min(1, .25 + k * .75) * op;
      for (const e of model.elements) {
        const d = draw(e); if (!d) continue;
        const stroke = `rgba(242,242,242,${(strength * (.35 + .6 * tone(e.tier))).toFixed(3)})`;
        out.push(...this.shape(e, d, stroke, w0, context, svg));
      }
    }
    // espaciado desde la geometría disponible (DOM: px CSS · imagen: estimación)
    if (s.spacing) out.push(...this.spacing(model, map, sel, width, height, context, svg, labels));
    if (s.align) for (const a of model.alignments) {
      const p = map({ x: a.x, y: 0, w: 0, h: 1 }), x = p.left;
      if (x < 0 || x > width) continue;
      out.push(svg("line", { x1: x, x2: x, y1: 0, y2: height, class: "sx-align" }));
    }
    return [...out, ...labels];
  }

  /* Fondo de Rayos X: una capa propia (no toca la cámara) con transición de entrada/salida. En Wireframe la simplificación
     la vuelve casi opaca para que solo quede la estructura. */
  fade(k) {
    const dim = this.overlay.dim; if (!dim) return;
    const base = structuralBackgrounds[this.state.background] ?? structuralBackgrounds.graphite, wire = this.state.wireframe && k > 0;
    const alpha = Number(base.bg.match(/[\d.]+\)$/)?.[0].slice(0, -1) ?? 0), a = wire ? alpha + (.97 - alpha) * k : alpha;
    dim.style.setProperty("--sx-bg", wire ? `rgba(11,11,11,${a.toFixed(3)})` : base.bg);
    dim.style.setProperty("--sx-gray", String(wire ? 1 : base.gray));
    this.overlay.canvas.toggleAttribute("data-wire", Boolean(wire));
  }

  restoreFade() { this.direction.camera.style.opacity = ""; this.overlay.canvas.removeAttribute("data-wire"); }

  applyPreset(name) { const p = structuralPresets[name]; if (!p) return false; this.set({ ...p, preset: name }); return true; }

  shape(e, d, stroke, w0, context, svg) {
    const { left: x, top: y } = d.b, w = d.bw, h = d.bh, role = e.role, g = [];
    const line = (x1, y1, x2, y2, width = w0) => svg("line", { x1, y1, x2, y2, stroke, "stroke-width": width, "stroke-linecap": "round", class: "sx-wire" });
    const media = structuralFamily(role) === "media";
    if (media) {
      g.push(svg("rect", { x, y, width: w, height: h, fill: "none", stroke, "stroke-width": w0, rx: 2, class: "sx-wire" }));
      if (role !== "thumb" || w > 18) { g.push(line(x, y, x + w, y + h, w0 * .6)); g.push(line(x + w, y, x, y + h, w0 * .6)); }
    } else if (role === "button" || role === "cta") {
      g.push(svg("rect", { x, y, width: w, height: h, fill: "none", stroke, "stroke-width": w0 * 1.2, rx: Math.min(h / 2, 8), class: "sx-wire" }));
      g.push(line(x + w * .25, y + h / 2, x + w * .75, y + h / 2, Math.max(1.2, h * .12)));
    } else if (role === "variants" || role === "icon") {
      g.push(svg("rect", { x, y, width: w, height: h, fill: "none", stroke, "stroke-width": w0, rx: Math.min(w, h) / 2, class: "sx-wire" }));
    } else {
      const fs = Math.max(6, (e.item.fs ?? this.fontSize(e.item.el)) * context.sy * (this.overlay.frame.contentDocument ? 1 : 1) * (e.item.fs ? 1 : 1));
      const lineHeight = fs * 1.3, count = Math.max(1, Math.min(12, Math.round(h / Math.max(5, lineHeight))));
      const thick = role === "headline" || role === "price" ? Math.max(2, fs * .42) : Math.max(1.2, fs * .26);
      for (let i = 0; i < count; i++) {
        const yy = y + (count === 1 ? h / 2 : (h * (i + .5)) / count);
        g.push(line(x, yy, x + w * (i === count - 1 && count > 1 ? .6 : 1), yy, Math.min(thick, h / count * .7)));
      }
    }
    return g;
  }

  spacing(model, map, sel, width, height, context, svg, labels) {
    const out = [], exact = model.source === "dom", unit = (px) => `${exact ? "" : "≈ "}${Math.round(px)} px`;
    const draw = (r, extra) => { const b = map(r); return b; };
    const dim = (x1, y1, x2, y2, value, vertical) => {
      out.push(svg("line", { x1, y1, x2, y2, class: "sx-dim" }));
      const cap = vertical ? [[x1 - 4, y1, x1 + 4, y1], [x2 - 4, y2, x2 + 4, y2]] : [[x1, y1 - 4, x1, y1 + 4], [x2, y2 - 4, x2, y2 + 4]];
      for (const [a, b, c, d] of cap) out.push(svg("line", { x1: a, y1: b, x2: c, y2: d, class: "sx-dim" }));
      if (this.state.measures) { const t = svg("text", { x: (x1 + x2) / 2 + (vertical ? 6 : 0), y: (y1 + y2) / 2 + (vertical ? 3 : -4), class: "sx-measure", "text-anchor": vertical ? "start" : "middle" }); t.textContent = unit(value); labels.push(t); }
    };
    // sin selección: relaciones dentro de la sección que ocupa el centro de la vista (no toda la página: no inundar de números)
    const inView = model.roots.find(r => { const b = map(r.rect); return b.top <= height / 2 && b.bottom >= height / 2; });
    const siblings = sel ? (sel.parent?.children ?? model.roots) : inView?.children?.length > 1 ? inView.children : model.roots;
    const list = siblings.map(n => ({ n, r: n.rect ?? n.r })).sort((a, b) => a.r.y - b.r.y);
    let shown = 0;
    for (let i = 0; i < list.length - 1 && shown < 14; i++) {
      const a = list[i].r, b = list[i + 1].r, gapY = b.y - (a.y + a.h);
      if (sel && list[i].n !== sel && list[i + 1].n !== sel) continue;
      if (gapY > 2) {
        const ba = map(a), bb = map(b), x = Math.max(ba.left, bb.left) + Math.min(ba.right, bb.right) > 0 ? (Math.max(ba.left, bb.left) + Math.min(ba.right, bb.right)) / 2 : ba.left;
        const ys = ba.bottom, ye = bb.top;
        if (ye > 0 && ys < height) {
          out.push(svg("rect", { x: Math.min(ba.left, bb.left), y: ys, width: Math.max(ba.right, bb.right) - Math.min(ba.left, bb.left), height: Math.max(0, ye - ys), class: "sx-gap" }));
          dim(x, ys, x, ye, gapY, true); shown++;
        }
      }
    }
    if (sel) {
      const b = map(sel.rect), page = model.page;
      const left = sel.rect.x, right = page.w - (sel.rect.x + sel.rect.w);
      const y = (b.top + b.bottom) / 2;
      if (left > 2) dim(context.x + (model.source === "dom" ? 0 : b.left - left * (b.right - b.left) / sel.rect.w), y, b.left, y, left, false);
      if (right > 2) dim(b.right, y, b.right + right * (b.right - b.left) / Math.max(1, sel.rect.w), y, right, false);
    }
    // densidad visual por sección (cobertura de elementos sobre el área de la sección)
    if (this.state.measures) for (const sec of model.roots) {
      const b = map(sec.rect);
      if (b.bottom < 0 || b.top > height || b.bottom - b.top < 60) continue;
      const area = sec.els.reduce((s, e) => s + e.r.w * e.r.h, 0), density = Math.min(1, area / Math.max(1, sec.rect.w * sec.rect.h));
      const t = svg("text", { x: b.right - 5, y: Math.max(12, b.top + 12), class: "sx-measure", "text-anchor": "end" }); t.textContent = `densidad ${Math.round(density * 100)} %`; labels.push(t);
    }
    return out;
  }

  /* Aislar componente con Spotlight: reutiliza la máscara de AuraDirection con la unión de los elementos del componente. */
  isolate() {
    const sel = this.current;
    if (!sel || !this.cache) return false;
    const nodes = sel.els.map(e => e.item.el).filter(el => el?.isConnected);
    if (!nodes.length) return false;
    this.direction.spotExtras = [];
    this.direction.setSpot({ node: nodes[0], union: nodes, label: sel.label, native: "Componente", group: true, tight: false });
    return true;
  }
}

/* ---------- panel ---------- */
class AuraStructuralControl {
  constructor(host, view) {
    this.host = host; this.view = view;
    const t = (k, label) => `<label class="sx-check"><input type="checkbox" data-sx="${k}"> ${label}</label>`;
    const r = (k, label, min, max, step, unit) => `<label class="sx-slider">${label} <output data-sx-out="${k}" data-unit="${unit}"></output><input type="range" data-sx="${k}" min="${min}" max="${max}" step="${step}"></label>`;
    const seg = (k, opts) => `<div class="sx-seg" role="radiogroup" data-sx-seg="${k}">${opts.map(([v, l]) => `<button type="button" role="radio" data-sx-val="${v}">${l}</button>`).join("")}</div>`;
    host.innerHTML = `<span class="sx-cap">Modo</span>${seg("mode", [["anatomy", "Anatomía"], ["spacing", "Espaciado"], ["hierarchy", "Jerarquía"], ["wireframe", "Wireframe"]])}
      <span class="sx-cap">Preset</span>${seg("preset", [["minimal", "Minimal"], ["architecture", "Architecture"], ["precision", "Precision"], ["cinematic", "Cinematic"]])}
      <span class="sx-cap">Fondo</span>${seg("background", [["original", "Original"], ["graphite", "Graphite"], ["obsidian", "Obsidian"]])}
      ${r("simplify", "Simplificación (wireframe)", 0, 100, 25, "%")}${r("intensity", "Intensidad de contornos", 20, 100, 1, "%")}${r("stroke", "Grosor", .5, 3, .1, " px")}${r("opacity", "Opacidad", 20, 100, 1, "%")}
      ${r("group", "Agrupación", 0, 100, 1, "%")}${r("depth", "Profundidad jerárquica", 1, 4, 1, "")}
      ${r("ms", "Transición", 250, 500, 10, " ms")}
      ${t("names", "Mostrar nombres")}${t("measures", "Mostrar medidas")}${t("align", "Mostrar alineaciones")}
      <div class="sx-row"><button type="button" data-sx-act="isolate">Aislar componente</button><button type="button" data-sx-act="reset">Restaurar</button></div>
      <p class="sx-note" data-sx-note>La jerarquía es una estimación visual de la estructura, no una medición de compradores. En imágenes, las medidas son estimadas.</p>`;
    host.addEventListener("input", ({ target }) => {
      const k = target.dataset.sx; if (!k) return;
      view.set({ [k]: target.type === "checkbox" ? target.checked : target.valueAsNumber });
      if (k !== "names" && k !== "measures" && k !== "align") view.state.preset = "";
      this.reflect();
    });
    host.addEventListener("click", ({ target }) => {
      const v = target.closest("[data-sx-val]");
      if (v) { const k = v.parentElement.dataset.sxSeg;
        if (k === "preset") view.applyPreset(v.dataset.sxVal);
        else { view.set({ [k]: v.dataset.sxVal, preset: "" }); if (k === "mode" && v.dataset.sxVal === "wireframe" && !view.state.simplify) view.set({ simplify: 75 }); }
        this.reflect(); return; }
      const b = target.closest("[data-sx-act]"); if (!b) return;
      if (b.dataset.sxAct === "reset") { view.restoreFade(); view.set({ ...structuralDefaults }); }
      else if (!view.isolate()) host.querySelector("[data-sx-note]").textContent = "Activá Rayos X y seleccioná un componente (clic o inspector) para aislarlo.";
      this.reflect();
    });
    this.reflect();
  }

  reflect() {
    const s = this.view.state;
    for (const i of this.host.querySelectorAll("[data-sx]")) { const v = s[i.dataset.sx]; if (i.type === "checkbox") i.checked = Boolean(v); else if (document.activeElement !== i) i.value = v; }
    for (const o of this.host.querySelectorAll("[data-sx-out]")) o.value = s[o.dataset.sxOut] + o.dataset.unit;
    for (const g of this.host.querySelectorAll("[data-sx-seg]")) for (const b of g.children) b.setAttribute("aria-checked", String(s[g.dataset.sxSeg] === b.dataset.sxVal));
  }
}
