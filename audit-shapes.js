"use strict";

/* AURA AUDIT · modelo y dibujo de anotaciones (módulo COMPARTIDO: lo usan el Studio y el visor del cliente, así ambos pintan igual).
   Coordenadas normalizadas: x en fracciones del ancho de la ficha; y en unidades de ancho (estable aunque cambie la altura). */
const AuraAuditShapes = (() => {
  const NS = "http://www.w3.org/2000/svg", XH = "http://www.w3.org/1999/xhtml";
  const CATEGORIES = [
    { id: "error", name: "Error", color: "#ef4444" },
    { id: "ok", name: "Acierto", color: "#22c55e" },
    { id: "improve", name: "Oportunidad de mejora", color: "#f5b301" },
    { id: "add", name: "Incorporación", color: "#3b82f6" },
    { id: "remove", name: "Eliminación", color: "#a855f7" }
  ];
  const TYPES = { rect: "Rectángulo", ellipse: "Elipse", arrow: "Flecha", line: "Línea", highlight: "Resaltador", marker: "Marcador", text: "Recuadro de texto", label: "Etiqueta" };
  const PRIORITIES = { alta: "Alta", media: "Media", baja: "Baja" };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const el = (tag, attrs = {}, parent) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, value);
    parent?.appendChild(node); return node;
  };
  const html = (tag, css, text, parent) => {
    const node = document.createElementNS(XH, tag);
    if (css) node.setAttribute("style", css);
    if (text != null) node.textContent = text;
    parent?.appendChild(node); return node;
  };
  const isLine = item => item.type === "arrow" || item.type === "line";
  const isBox = item => !isLine(item) && item.type !== "marker";
  const text = value => String(value ?? "").slice(0, 2000);

  /* Estado vacío y saneo (el JSON viene de almacenamiento o de una base compartida: nunca es confiable). */
  function emptyAudit(episode) { return { v: 1, episode: episode ?? "", categories: CATEGORIES.map(c => ({ ...c })), items: [], settings: { hideAll: false, hiddenCats: [], hideOnRecord: true }, seq: 0, updatedAt: 0 }; }
  function sanitize(raw) {
    const out = emptyAudit(raw?.episode);
    if (!raw || typeof raw !== "object") return out;
    const color = value => /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
    if (Array.isArray(raw.categories) && raw.categories.length) {
      out.categories = raw.categories.slice(0, 24).map((c, i) => ({ id: String(c?.id ?? "c" + i).replace(/[^\w-]/g, "").slice(0, 24) || "c" + i, name: text(c?.name).slice(0, 60) || "Categoría", color: color(c?.color) ?? "#888888" }));
    }
    const cats = new Set(out.categories.map(c => c.id));
    out.settings = { hideAll: Boolean(raw.settings?.hideAll), hiddenCats: (raw.settings?.hiddenCats ?? []).filter(id => cats.has(id)), hideOnRecord: raw.settings?.hideOnRecord !== false };
    const num = (v, d = 0) => Number.isFinite(+v) ? +v : d;
    out.items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 500).filter(i => TYPES[i?.type]).map((i, k) => ({
      id: String(i.id ?? "a" + k).replace(/[^\w-]/g, "").slice(0, 24), n: Math.max(1, Math.round(num(i.n, k + 1))), type: i.type,
      x: num(i.x), y: num(i.y), w: num(i.w), h: num(i.h), x2: num(i.x2), y2: num(i.y2), cx: num(i.cx, num(i.x) + .05), cy: num(i.cy, num(i.y) - .08), cw: clamp(num(i.cw, .5), .2, 1),
      cat: cats.has(i.cat) ? i.cat : out.categories[0].id, title: text(i.title).slice(0, 160), desc: text(i.desc), rec: text(i.rec),
      prio: PRIORITIES[i.prio] ? i.prio : null, color: color(i.color), sw: clamp(num(i.sw, 3), 1, 14), opacity: clamp(num(i.opacity, 1), .1, 1), fill: clamp(num(i.fill, i.type === "highlight" ? .35 : 0), 0, .9),
      hidden: Boolean(i.hidden), anchor: i.anchor && typeof i.anchor === "object" ? { sel: text(i.anchor.sel).slice(0, 200), text: text(i.anchor.text).slice(0, 160), role: text(i.anchor.role).slice(0, 40) } : null
    }));
    out.seq = Math.max(num(raw.seq), ...out.items.map(i => i.n), 0); out.updatedAt = num(raw.updatedAt);
    return out;
  }
  const colorOf = (audit, item) => item.color ?? audit.categories.find(c => c.id === item.cat)?.color ?? "#ef4444";
  const visible = (audit, item) => !audit.settings.hideAll && !item.hidden && !audit.settings.hiddenCats.includes(item.cat);

  /* Límites normalizados de una anotación (para encuadrar, seleccionar y navegar). */
  function bounds(item) {
    if (isLine(item)) return { x: Math.min(item.x, item.x2), y: Math.min(item.y, item.y2), w: Math.abs(item.x2 - item.x), h: Math.abs(item.y2 - item.y) };
    if (item.type === "marker") return { x: item.x - .03, y: item.y - .03, w: .06, h: .06 };
    return { x: Math.min(item.x, item.x + item.w), y: Math.min(item.y, item.y + item.h), w: Math.abs(item.w), h: Math.abs(item.h) };
  }

  /* map: { pt(nx, ny) → [px, py], k: px por px de ficha, A: px por unidad normalizada }.
     Devuelve el grupo <g data-id>. opts: { selected, focus, dim, interactive } */
  function draw(parent, audit, item, map, opts = {}) {
    const color = colorOf(audit, item), k = map.k, sw = Math.max(1, item.sw * k);
    const g = el("g", { "data-id": item.id, "data-type": item.type, opacity: opts.dim ? .25 : item.opacity }, parent);
    const fillOpacity = item.type === "highlight" ? Math.max(item.fill, .12) : item.fill;
    const stroke = { stroke: color, "stroke-width": sw, "stroke-linejoin": "round", "stroke-linecap": "round" };
    const box = () => { const [x1, y1] = map.pt(item.x, item.y), [x2, y2] = map.pt(item.x + item.w, item.y + item.h); return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }; };
    const badge = (x, y) => {
      const r = clamp(9 * k, 7, 16);
      el("circle", { cx: x, cy: y, r, fill: color, stroke: "#fff", "stroke-width": Math.max(1, r / 7) }, g);
      const t = el("text", { x, y: y + r * .36, "text-anchor": "middle", "font-size": r * 1.1, "font-weight": 700, fill: "#fff", style: "font-family:Inter,system-ui,sans-serif;paint-order:stroke;stroke:#0006;stroke-width:.6px" }, g);
      t.textContent = String(item.n);
    };
    let anchorPoint = null, hit = null;
    if (item.type === "rect" || item.type === "highlight" || item.type === "text" || item.type === "label") {
      const b = box();
      if (item.type === "highlight") el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, fill: color, "fill-opacity": fillOpacity, style: "mix-blend-mode:multiply" }, g);
      else if (item.type === "text") {
        el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 6 * k, fill: color, "fill-opacity": Math.max(.12, item.fill || .16), ...stroke }, g);
        const fo = el("foreignObject", { x: b.x, y: b.y, width: b.w, height: b.h }, g);
        html("div", `box-sizing:border-box;width:100%;height:100%;padding:${4 * k}px ${6 * k}px;overflow:hidden;font:600 ${clamp(13 * k, 8, 26)}px/1.25 Inter,system-ui,sans-serif;color:#111;word-break:break-word`, item.title || item.desc || "Texto", fo);
      } else el("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 3 * k, fill: color, "fill-opacity": item.type === "rect" ? fillOpacity : 0, ...stroke }, g);
      anchorPoint = [b.x, b.y]; hit = b;
      if (item.type === "label") {
        const [lx, ly] = map.pt(item.cx, item.cy), cw = item.cw * map.A, fs = clamp(12.5 * k, 8, 24);
        const tx = clamp(b.x + b.w / 2, lx, lx + cw), ty = ly + fs * 1.6;
        el("line", { x1: tx, y1: ly + fs, x2: b.x + b.w / 2, y2: b.y + b.h / 2, stroke: color, "stroke-width": Math.max(1, 1.6 * k), "stroke-dasharray": `${5 * k} ${3 * k}` }, g);
        const card = el("foreignObject", { x: lx, y: ly, width: cw, height: 600, "data-card": item.id, style: "overflow:visible" }, g);
        const box2 = html("div", `box-sizing:border-box;width:${cw}px;padding:${8 * k}px ${10 * k}px;border-radius:${10 * k}px;background:#111418f2;color:#f5f1e8;border:${Math.max(1, 1.4 * k)}px solid ${color};box-shadow:0 ${6 * k}px ${22 * k}px #0008;font:${fs}px/1.35 Inter,system-ui,sans-serif`, null, card);
        const head = html("div", `display:flex;gap:${6 * k}px;align-items:center;font-weight:700;font-size:${fs * 1.04}px`, null, box2);
        html("span", `flex:none;width:${fs * .7}px;height:${fs * .7}px;border-radius:50%;background:${color}`, null, head);
        html("span", "", `${item.n}. ${item.title || (audit.categories.find(c => c.id === item.cat)?.name ?? "Observación")}`, head);
        if (item.desc) html("div", `margin-top:${3 * k}px;color:#d8d3c8;font-size:${fs * .92}px`, item.desc.length > 220 ? item.desc.slice(0, 217) + "…" : item.desc, box2);
        hit = { x: Math.min(b.x, lx), y: Math.min(b.y, ly), w: Math.max(b.x + b.w, lx + cw) - Math.min(b.x, lx), h: Math.max(b.y + b.h, ly + fs * 4) - Math.min(b.y, ly) };
        void ty;
      }
    } else if (item.type === "ellipse") {
      const b = box(); el("ellipse", { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2, fill: color, "fill-opacity": fillOpacity, ...stroke }, g);
      anchorPoint = [b.x + b.w / 2, b.y]; hit = b;
    } else if (isLine(item)) {
      const [x1, y1] = map.pt(item.x, item.y), [x2, y2] = map.pt(item.x2, item.y2);
      el("line", { x1, y1, x2, y2, ...stroke }, g);
      if (item.type === "arrow") {
        const a = Math.atan2(y2 - y1, x2 - x1), len = Math.max(8, sw * 4.2), spread = .45;
        el("polygon", { points: `${x2},${y2} ${x2 - len * Math.cos(a - spread)},${y2 - len * Math.sin(a - spread)} ${x2 - len * Math.cos(a + spread)},${y2 - len * Math.sin(a + spread)}`, fill: color, stroke: color, "stroke-width": 1, "stroke-linejoin": "round" }, g);
      }
      anchorPoint = [x1, y1]; hit = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    } else if (item.type === "marker") {
      const [x, y] = map.pt(item.x, item.y), r = clamp(11 * k, 9, 22);
      el("circle", { cx: x, cy: y, r, fill: color, stroke: "#fff", "stroke-width": Math.max(1.5, r / 6) }, g);
      const t = el("text", { x, y: y + r * .38, "text-anchor": "middle", "font-size": r * 1.05, "font-weight": 800, fill: "#fff", style: "font-family:Inter,system-ui,sans-serif;paint-order:stroke;stroke:#0007;stroke-width:.8px" }, g);
      t.textContent = String(item.n); hit = { x: x - r, y: y - r, w: r * 2, h: r * 2 };
    }
    if (anchorPoint && item.type !== "label" && item.type !== "text" && (item.title || item.desc)) badge(anchorPoint[0], anchorPoint[1]);
    if (opts.focus) { const p = hit; if (p) el("rect", { x: p.x - 6, y: p.y - 6, width: p.w + 12, height: p.h + 12, rx: 8, fill: "none", stroke: "#fff", "stroke-width": 2, "stroke-dasharray": "6 4", "data-focus": "1" }, g); }
    if (opts.interactive && hit) el("rect", { x: hit.x - 4, y: hit.y - 4, width: hit.w + 8, height: hit.h + 8, fill: "transparent", "data-hit": item.id, style: "pointer-events:all" }, g).style.cursor = "pointer";
    g.__hit = hit;
    return g;
  }

  return { NS, CATEGORIES, TYPES, PRIORITIES, emptyAudit, sanitize, colorOf, visible, bounds, draw, isLine, isBox, clamp };
})();
