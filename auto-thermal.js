"use strict";
/* AURA AUTO THERMAL V2 — capa de inteligencia ligera sobre AuraThermalField V2 (sin renderer nuevo, sin redes neuronales).
   Fuentes → detección común → puntuación contextual → focos orgánicos → mapa {zones} que consume AuraThermalField.
   Todo el resultado es una HIPÓTESIS de atención ("estimated"), nunca una medición. No dibuja nada propio en el lienzo. */

const auraAutoKey = "aura-studio-auto-thermal";
const auraAutoDefaults = {auto: true, preferAuthored: true, scenario: "first", sensitivity: 70, semantic: 35, contrast: 40,
  density: 65, dispersion: 45, variation: 35, asymmetry: 40, secondary: 45, extent: 100, connection: 20};
const auraAutoSliders = [
  ["sensitivity", "Sensibilidad visual", 0, 100], ["semantic", "Peso semántico", 0, 100], ["contrast", "Influencia del contraste", 0, 100],
  ["density", "Densidad de focos", 10, 100], ["dispersion", "Dispersión orgánica", 0, 100], ["variation", "Variación geométrica", 0, 100],
  ["asymmetry", "Asimetría", 0, 100], ["secondary", "Intensidad de focos secundarios", 0, 100],
  ["extent", "Extensión del calor", 50, 160], ["connection", "Conexión entre regiones", 0, 100]
];
/* Pesos semánticos iniciales: valores de ingeniería, no empíricos. */
const AURA_SEMANTIC = {product: 95, photo: 90, face: 85, headline: 85, price: 80, cta: 80, discount: 75, variants: 60, installments: 60,
  banner: 60, reviews: 55, subhead: 55, benefits: 50, shipping: 45, button: 45, description: 40, oldprice: 40, thumb: 35, icon: 30, nav: 15, empty: 0};
const AURA_SCENARIOS = {
  first: {label: "Primera impresión", headline: 1.1, photo: 1.1, product: 1.1, cta: .9, reviews: .7, description: .6, thumb: .8},
  evaluation: {label: "Evaluación del producto", description: 1.5, benefits: 1.4, variants: 1.2, reviews: 1.2, thumb: 1.3, headline: .95, subhead: 1.2},
  purchase: {label: "Decisión de compra", price: 1.25, cta: 1.3, discount: 1.2, installments: 1.3, variants: 1.2, shipping: 1.15, benefits: 1.1, photo: .75, product: .85, headline: .8}
};
const autoClamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const autoHash = text => { let h = 2166136261; for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const autoRng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/* ---------- C · saliencia visual por píxeles (256–512 px, multiescala, absoluta: no se normaliza por imagen) ---------- */
class AuraVisualSaliency {
  static cache = new WeakMap();
  static fromPixels(data, w, h) {
    const L = new Float32Array(w * h), C = new Float32Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      L[i] = (.2126 * r + .7152 * g + .0722 * b) / 255; C[i] = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    }
    const integral = A => { const I = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += A[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } } return I; };
    const IL = integral(L), IC = integral(C);
    const mean = (I, x, y, r) => { const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1);
      return (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)); };
    const k = w / 256, scales = [2, 5, 12].map(r => Math.max(1, Math.round(r * k)));
    const cols = Math.min(64, w), rows = Math.max(1, Math.round(cols * h / w)), grid = new Float32Array(cols * rows), count = new Float32Array(cols * rows);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cl = mean(IL, x, y, 1), cc = mean(IC, x, y, 1);
      let sl = 0, sc = 0; for (const r of scales) { sl += Math.abs(cl - mean(IL, x, y, r)); sc += Math.abs(cc - mean(IC, x, y, r)); }
      const gx = L[y * w + Math.min(w - 1, x + 1)] - L[y * w + Math.max(0, x - 1)], gy = L[Math.min(h - 1, y + 1) * w + x] - L[Math.max(0, y - 1) * w + x];
      const s = autoClamp(.45 * sl * 2.6 + .25 * sc * 2 + .3 * Math.hypot(gx, gy) * 2.2);
      const gi = Math.min(rows - 1, (y * rows / h) | 0) * cols + Math.min(cols - 1, (x * cols / w) | 0);
      grid[gi] += s; count[gi]++;
    }
    for (let i = 0; i < grid.length; i++) grid[i] = count[i] ? grid[i] / count[i] : 0;
    const smooth = new Float32Array(grid.length); // suavizado final 3×3
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < cols && yy < rows) { const wgt = dx || dy ? 1 : 2; s += grid[yy * cols + xx] * wgt; n += wgt; } }
      smooth[y * cols + x] = s / n;
    }
    return {cols, rows, data: smooth};
  }
  /** Rasteriza una fuente (img/canvas/bitmap) a ≤ max px y calcula su saliencia; null si el lienzo está contaminado. */
  static fromSource(source, sw, sh, max = 256) {
    try {
      const k = Math.min(1, max / Math.max(sw, sh)), w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k));
      const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext("2d", {willReadFrequently: true}); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h); ctx.drawImage(source, 0, 0, w, h);
      return AuraVisualSaliency.fromPixels(ctx.getImageData(0, 0, w, h).data, w, h);
    } catch { return null; }
  }
  static fromImg(img) {
    if (AuraVisualSaliency.cache.has(img)) return AuraVisualSaliency.cache.get(img);
    const g = AuraVisualSaliency.fromSource(img, img.naturalWidth, img.naturalHeight, 96);
    AuraVisualSaliency.cache.set(img, g); return g;
  }
  static async fromBlob(blob) {
    if (AuraVisualSaliency.cache.has(blob)) return AuraVisualSaliency.cache.get(blob);
    let grid = null;
    try { const bitmap = await createImageBitmap(blob, {imageOrientation: "from-image"}); grid = AuraVisualSaliency.fromSource(bitmap, bitmap.width, bitmap.height, 384); bitmap.close(); } catch { /* sin saliencia */ }
    AuraVisualSaliency.cache.set(blob, grid); return grid;
  }
  /** Media + máximo local de la grilla dentro de un rectángulo relativo (0–1). */
  static region(grid, r) {
    if (!grid) return null;
    const x0 = Math.max(0, Math.floor(r.x * grid.cols)), x1 = Math.min(grid.cols - 1, Math.max(x0, Math.ceil((r.x + r.w) * grid.cols) - 1));
    const y0 = Math.max(0, Math.floor(r.y * grid.rows)), y1 = Math.min(grid.rows - 1, Math.max(y0, Math.ceil((r.y + r.h) * grid.rows) - 1));
    let s = 0, n = 0, m = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = grid.data[y * grid.cols + x]; s += v; n++; m = Math.max(m, v); }
    return n ? {mean: s / n, max: m} : null;
  }
  /** Picos locales (coordenadas relativas al rectángulo r) con separación mínima. */
  static peaks(grid, r, count, sep = .16) {
    if (!grid) return [];
    const cells = [];
    const x0 = Math.max(0, Math.floor(r.x * grid.cols)), x1 = Math.min(grid.cols - 1, Math.ceil((r.x + r.w) * grid.cols) - 1);
    const y0 = Math.max(0, Math.floor(r.y * grid.rows)), y1 = Math.min(grid.rows - 1, Math.ceil((r.y + r.h) * grid.rows) - 1);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.push({v: grid.data[y * grid.cols + x], u: ((x + .5) / grid.cols - r.x) / r.w, t: ((y + .5) / grid.rows - r.y) / r.h});
    cells.sort((a, b) => b.v - a.v);
    const out = []; for (const c of cells) { if (out.length >= count) break; if (c.u < 0 || c.u > 1 || c.t < 0 || c.t > 1) continue;
      if (out.every(o => Math.hypot(o.u - c.u, o.t - c.t) >= sep)) out.push(c); }
    return out;
  }
}

/* ---------- A · anatomía comercial del DOM ---------- */
const autoRx = {
  price: /(?:US\$|U\$S|R\$|\$|€|£|USD|ARS|EUR)\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|USD|ARS|EUR|\$)/i,
  discount: /[-−]\s?\d{1,2}\s?%|\d{1,2}\s?%\s?(?:off|dto|desc)|\boff\b|descuento|\bsave\b|ahorr/i,
  installments: /\d+\s?(?:x|cuotas|pagos)\b|sin inter[eé]s|installments|interest-free/i,
  shipping: /env[ií]o|shipping|entrega|delivery|devoluci|returns?\b/i,
  reviews: /[★⭐]|\d[.,]\d\s*(?:\/\s*5|estrellas|stars)|\b\d+\s*(?:reseñas|opiniones|reviews|valoraciones|calificaciones)/i,
  cta: /comprar|agregar|añadir|a[ñn]adir|buy|add to|cart|carrito|reserv|pedir|checkout|ver oferta|quiero|get started|shop now|suscrib/i
};
class AuraAttentionAnalyzer {
  static memo = new WeakMap();
  static memoHits = 0;
  static color(value) { const m = /rgba?\(([^)]+)\)/.exec(value ?? ""); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return {r: p[0], g: p[1], b: p[2], a: p[3] ?? 1}; }
  static lum(c) { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); }
  static sat(c) { const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b); return mx ? (mx - mn) / mx : 0; }
  static background(el, win) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const c = AuraAttentionAnalyzer.color(win.getComputedStyle(n).backgroundColor); if (c && c.a > .5) return c; }
    return {r: 255, g: 255, b: 255, a: 1};
  }
  /** Análisis único por documento y contenido: lo comparten Auto Thermal y Structural V2 (sin detección duplicada). */
  static shared(doc, win, quick) {
    const hit = AuraAttentionAnalyzer.memo.get(doc);
    if (hit?.quick === quick) { AuraAttentionAnalyzer.memoHits++; return hit.result; }
    const result = AuraAttentionAnalyzer.analyze(doc, win);
    AuraAttentionAnalyzer.memo.set(doc, {quick, result});
    return result;
  }
  static quick(doc) { return [doc.body.scrollHeight, doc.body.innerText?.length ?? 0, doc.images.length, [...doc.images].filter(i => i.complete && i.naturalWidth).length].join(":"); }
  /** Devuelve {items, page} con rectángulos en coordenadas de página. */
  static analyze(doc, win) {
    const t0 = performance.now(), body = doc.body, root = doc.documentElement;
    const vw = Math.max(320, win.innerWidth || root.clientWidth), vh = Math.max(400, win.innerHeight || 800);
    const W = Math.max(root.scrollWidth, vw), H = Math.max(root.scrollHeight, body.scrollHeight, vh), sx = win.scrollX || 0, sy = win.scrollY || 0;
    const items = [], covered = new Set(), pending = {unloaded: 0};
    const page = {w: W, h: H, vw, vh};
    // elementos fijos/sticky: se miden como si la página estuviera en el origen (el resultado no depende del scroll actual)
    const fixedCache = new Map();
    const isFixed = el => { if (!el || el === body) return false; if (fixedCache.has(el)) return fixedCache.get(el);
      const p = win.getComputedStyle(el).position, v = p === "fixed" || p === "sticky" || isFixed(el.parentElement); fixedCache.set(el, v); return v; };
    const rectOf = el => { const r = el.getBoundingClientRect(), shift = (sx || sy) && isFixed(el); return {x: r.left + (shift ? 0 : sx), y: r.top + (shift ? 0 : sy), w: r.width, h: r.height}; };
    const inPage = r => r.w >= 8 && r.h >= 8 && r.x + r.w > 0 && r.y + r.h > 0 && r.x < W - 2 && r.y < H;
    const visible = (el, cs) => cs.display !== "none" && cs.visibility !== "hidden" && Number(cs.opacity) > .05;
    const nodes = body.querySelectorAll("*"), N = Math.min(nodes.length, 6000);
    const bodyFs = 16;
    const media = [], bgMedia = [];
    for (let i = 0; i < N; i++) {
      const el = nodes[i], tag = el.localName;
      if (/^(script|style|noscript|link|meta|template|path|g|defs|use|source|track|br|option|head)$/.test(tag)) continue;
      if (el.closest("[hidden],[inert]") && !el.closest("[hidden]")?.matches("[aria-hidden=false]")) continue;
      // medios
      if (tag === "img" || tag === "video" || tag === "canvas" || tag === "svg" || tag === "picture") {
        if (tag === "picture") continue;
        const r = rectOf(el); if (!inPage(r)) { continue; }
        const cs = win.getComputedStyle(el); if (!visible(el, cs)) continue;
        if (tag === "img" && (!el.currentSrc || !el.complete || !el.naturalWidth)) { pending.unloaded++; continue; }
        if (tag === "svg" && Math.max(r.w, r.h) < 120) continue;
        media.push({el, tag, r}); continue;
      }
    }
    // fondos con imagen (hero, banners)
    for (let i = 0; i < N; i++) {
      const el = nodes[i]; if (el.localName === "img") continue;
      const r0 = el.getBoundingClientRect(); if (r0.width < 120 || r0.height < 80) continue;
      const cs = win.getComputedStyle(el); if (cs.backgroundImage === "none" || !/url\(/.test(cs.backgroundImage) || !visible(el, cs)) continue;
      const r = rectOf(el); if (inPage(r)) bgMedia.push({el, tag: "bg", r});
    }
    // texto, botones y controles
    const textual = [];
    const skipInside = el => el.closest("button,[role=button],select,label") ?? null;
    for (let i = 0; i < N; i++) {
      const el = nodes[i], tag = el.localName;
      if (/^(script|style|noscript|svg|path|img|video|canvas|picture|source|br|option|head|html|body|main)$/.test(tag)) continue;
      if (el.closest("svg")) continue;
      let own = ""; for (const c of el.childNodes) if (c.nodeType === 3) own += c.textContent; own = own.replace(/\s+/g, " ").trim();
      const full = (el.textContent || "").replace(/\s+/g, " ").trim();
      const isButton = tag === "button" || el.getAttribute("role") === "button" || tag === "select" || (tag === "input" && /^(submit|button)$/.test(el.type));
      const linkBtn = tag === "a" && full.length > 0 && full.length <= 34 && el.children.length <= 3;
      if (!own && !isButton && !linkBtn) {
        if (tag === "input" && /radio|checkbox/.test(el.type)) textual.push({el, kind: "control", own: "", full: ""});
        continue;
      }
      if (!isButton && !linkBtn && skipInside(el)) continue; // texto dentro de un botón: lo cubre el botón
      textual.push({el, kind: isButton ? "button" : linkBtn ? "link" : "text", own: own || full, full});
    }
    // clasificación
    const mk = (el, r, role, extra = {}) => items.push({el, r, role, ...extra});
    const place = (el) => el.closest("nav,[role=navigation]") ? "nav" : el.closest("header,[role=banner]") ? "header" : el.closest("footer,[role=contentinfo]") ? "footer" : "";
    // medios → producto / foto / miniatura / banner
    const all = [...media, ...bgMedia].filter(m => m.r.w * m.r.h >= 32 * 32);
    const aboveFold = all.filter(m => m.r.y < vh * 1.6 && m.r.w * m.r.h > .06 * vw * vh);
    aboveFold.sort((a, b) => b.r.w * b.r.h - a.r.w * a.r.h);
    const hero = aboveFold[0]?.el;
    const small = all.filter(m => Math.max(m.r.w, m.r.h) <= 150);
    const thumbSet = new Set(); // grupos de ≥3 miniaturas alineadas
    const byRow = new Map(); for (const m of small) { const key = Math.round(m.r.y / 24); (byRow.get(key) ?? byRow.set(key, []).get(key)).push(m); }
    for (const list of byRow.values()) if (list.length >= 3) list.forEach(m => thumbSet.add(m.el));
    for (const m of all) {
      const {el, r} = m, area = r.w * r.h;
      if (Math.max(r.w, r.h) < 48) continue;
      let role = "photo";
      if (thumbSet.has(el) || (Math.max(r.w, r.h) <= 150 && area < 150 * 150)) role = "thumb";
      else if (el === hero && !place(el)) role = "product";
      else if (r.y < 150 && r.h < 160 && r.w > vw * .7) role = "banner";
      else if (place(el) === "footer") role = "icon";
      else if (/logo/i.test((el.className?.baseVal ?? el.className ?? "") + (el.getAttribute?.("alt") ?? "") + (el.id ?? ""))) role = "icon";
      let pix = null;
      if (m.tag === "img") pix = AuraVisualSaliency.fromImg(el);
      mk(el, r, role, {media: true, pix, text: el.getAttribute?.("alt") ?? ""});
    }
    // texto
    const fsOf = cs => parseFloat(cs.fontSize) || bodyFs;
    const mapped = [];
    for (const t of textual) {
      const {el, kind, own, full} = t, r = rectOf(el);
      if (!inPage(r) && kind !== "control") continue;
      if (r.w < 8 || r.h < 8) continue;
      const cs = win.getComputedStyle(el); if (!visible(el, cs)) continue;
      const fs = fsOf(cs), where = place(el), str = own.length > 0 ? own : full, tag = el.localName;
      const oldp = /line-through/.test(cs.textDecorationLine || cs.textDecoration) || /^(s|del|strike)$/.test(tag) || /\b(old|was|before|tachad|antes|compare)/i.test(el.className?.toString?.() ?? "");
      let role = null, shortText = str.length <= 48;
      if (kind === "control") role = "variants";
      else if (kind === "button" || kind === "link") {
        const bg = AuraAttentionAnalyzer.color(cs.backgroundColor), pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingTop), border = parseFloat(cs.borderTopWidth) > 0;
        const boxy = (bg && bg.a > .15) || border || pad >= 12;
        if (kind === "link" && !boxy) { role = where === "nav" || where === "header" || where === "footer" ? "nav" : null; if (role) shortText = true; else continue; }
        else role = where === "nav" || where === "footer" ? "nav" : autoRx.cta.test(full) ? "cta" : /^(select)$/.test(tag) ? "variants" : "button";
        if (kind === "button" && /color|talle|size|variant|swatch|opci/i.test((el.className?.toString?.() ?? "") + (el.getAttribute("aria-label") ?? ""))) role = "variants";
      } else if (/^h1$/.test(tag)) role = "headline";
      else if (/^h[2-3]$/.test(tag) || (/^h[4-6]$/.test(tag) && fs >= 18)) role = fs >= 28 ? "headline" : "subhead";
      else if (shortText && autoRx.price.test(str) && /\d/.test(str)) role = oldp ? "oldprice" : "price";
      else if (shortText && autoRx.discount.test(str)) role = "discount";
      else if (shortText && autoRx.installments.test(str)) role = "installments";
      else if (autoRx.reviews.test(str) || /rating|review|stars?\b/i.test(el.className?.toString?.() ?? "")) role = shortText ? "reviews" : "description";
      else if (shortText && autoRx.shipping.test(str)) role = "shipping";
      else if (where === "nav" || where === "footer") role = "nav";
      else if (str.length >= 40) role = "description";
      else if (fs >= bodyFs * 1.6 && str.length >= 4) role = "subhead";
      else if (el.closest("ul,ol") && str.length >= 8) role = "benefits";
      else continue;
      if (role === "headline" && str.length < 3) continue;
      mapped.push({el, r, role, text: str.slice(0, 120), fs, cs, kind});
    }
    for (const m of mapped) {
      const bgc = AuraAttentionAnalyzer.background(m.el, win), fg = AuraAttentionAnalyzer.color(m.cs.color) ?? {r: 0, g: 0, b: 0, a: 1};
      const own = AuraAttentionAnalyzer.color(m.cs.backgroundColor), boxed = own && own.a > .15;
      const l1 = AuraAttentionAnalyzer.lum(boxed ? own : bgc), l2 = AuraAttentionAnalyzer.lum(fg);
      const contrast = boxed && m.kind !== "text" ? Math.abs(AuraAttentionAnalyzer.lum(own) - AuraAttentionAnalyzer.lum(bgc)) * 1.1 + (AuraAttentionAnalyzer.sat(own) * .5) : Math.abs(l1 - l2);
      mk(m.el, m.r, m.role, {text: m.text, fs: m.fs, contrast: autoClamp(contrast), chroma: boxed ? AuraAttentionAnalyzer.sat(own) : AuraAttentionAnalyzer.sat(fg),
        boxed, bold: Number(m.cs.fontWeight) >= 600, lines: Math.max(1, Math.round(m.r.h / ((parseFloat(m.cs.lineHeight) || m.fs * 1.3)))), lineH: parseFloat(m.cs.lineHeight) || m.fs * 1.3});
    }
    // eliminar duplicados: mismo rol y alta superposición, o contenedor/contenido del mismo grupo
    const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    const kept = [];
    const rank = it => (AURA_SEMANTIC[it.role] ?? 0) * 1e6 - it.r.w * it.r.h;
    for (const it of items.sort((a, b) => rank(b) - rank(a))) {
      const a = it.r.w * it.r.h;
      if (kept.some(k => { const i = inter(k.r, it.r); const b = k.r.w * k.r.h; return i > 0 && ((k.media === it.media) && (i / Math.min(a, b) > .85) && (k.role === it.role || i / Math.max(a, b) > .6)); })) continue;
      kept.push(it);
    }
    page.ms = performance.now() - t0; page.unloaded = pending.unloaded; page.nodes = N;
    // aislamiento: distancia al vecino más cercano relativa a su tamaño
    for (const it of kept) {
      const cx = it.r.x + it.r.w / 2, cy = it.r.y + it.r.h / 2; let best = Infinity;
      for (const o of kept) if (o !== it) best = Math.min(best, Math.hypot(cx - (o.r.x + o.r.w / 2), cy - (o.r.y + o.r.h / 2)) - (Math.max(it.r.w, it.r.h) + Math.max(o.r.w, o.r.h)) / 2);
      it.isolation = autoClamp((isFinite(best) ? best : 200) / 160);
    }
    return {items: kept, page};
  }
}

/* ---------- pesos semánticos y puntuación contextual ---------- */
class AuraSemanticWeights {
  static weight(role, scenario) { return autoClamp((AURA_SEMANTIC[role] ?? 0) * (AURA_SCENARIOS[scenario]?.[role] ?? 1) / 100); }
  /** Mezcla ≈35 % semántica · 40 % saliencia · 15 % jerarquía · 10 % posición; redistribuye si falta una señal. */
  static score(items, page, cfg) {
    const areas = items.map(i => i.r.w * i.r.h).sort((a, b) => a - b), fss = items.filter(i => i.fs).map(i => i.fs).sort((a, b) => a - b);
    const pct = (arr, v) => arr.length ? arr.findIndex(x => x >= v) / arr.length : 0;
    for (const it of items) {
      const area = it.r.w * it.r.h, cx = it.r.x + it.r.w / 2;
      const sem = AuraSemanticWeights.weight(it.role, cfg.scenario);
      // saliencia por fuente disponible
      let sal = null;
      if (it.media) {
        const g = AuraVisualSaliency.region(it.pix, it.pixRect ?? {x: 0, y: 0, w: 1, h: 1});
        const size = autoClamp(Math.sqrt(area) / (.5 * page.vw));
        sal = g ? autoClamp(.55 * g.mean * 1.8 + .25 * g.max + .2 * size) : autoClamp(.5 * size + .12);
      } else {
        const size = it.fs ? autoClamp(it.fs / 44) : autoClamp(Math.sqrt(area) / (.4 * page.vw));
        sal = autoClamp(.30 * (it.contrast ?? .4) + .2 * (it.chroma ?? 0) * (it.boxed ? 1.2 : .7) + .22 * size + .16 * it.isolation + .12 * (it.bold ? 1 : .3));
      }
      const hier = autoClamp(.5 * pct(areas, area) + .5 * (it.fs ? pct(fss, it.fs) : pct(areas, area)));
      const pos = autoClamp(.6 * Math.exp(-it.r.y / (1.7 * page.vh)) + .25 * (1 - Math.abs(cx - page.w / 2) / (page.w / 2)) + .15 * (1 - cx / page.w));
      const w = {s: cfg.semantic, v: cfg.contrast, h: 15, p: 10}, tot = w.s + w.v + w.h + w.p || 1;
      it.signals = {sem, sal, hier, pos};
      it.score = autoClamp((w.s * sem + w.v * sal + w.h * hier + w.p * pos) / tot);
      // el dato visual real puede desmentir al peso semántico (un CTA diminuto y gris no domina)
      if (!it.media && sal < .22 && sem > .6) it.score *= .72 + sal;
      // atenuación por pliegue: la primera impresión se juega en las primeras pantallas (más suave en evaluación, nula en decisión de compra)
      const foldK = {first: .4, evaluation: .15, purchase: 0}[cfg.scenario] ?? 0, below = autoClamp((it.r.y / page.vh - 1.2) / 2.2);
      it.score *= 1 - foldK * below * below * (3 - 2 * below);
      if (it.role === "empty") it.score = 0;
    }
    return items;
  }
}

/* ---------- focos orgánicos deterministas ---------- */
class AuraFocusGenerator {
  static words(text) { const out = []; let i = 0; for (const w of String(text).split(/\s+/).filter(Boolean)) { out.push({u: (i + w.length / 2) / Math.max(1, text.length), wgt: Math.sqrt(w.length) * (/^[A-ZÁÉÍÓÚÑ0-9$€]/.test(w) ? 1.3 : 1)}); i += w.length + 1; } return out; }
  static generate(it, cfg, seed, ctx) {
    const rnd = autoRng(seed), dens = cfg.density / 65, vary = cfg.variation / 100, disp = .6 + cfg.dispersion / 100 * .8, asym = cfg.asymmetry / 100, sec = cfg.secondary / 100, ext = cfg.extent / 100;
    const range = (a, b) => a + (b - a) * rnd(), count = (lo, hi) => Math.max(1, Math.round((lo + (hi - lo) * rnd()) * dens));
    const foci = [], aspect = it.r.w / Math.max(1, it.r.h);
    const add = (x, y, w, h, k, rot = 0) => foci.push({x: autoClamp(x, .04, .96), y: autoClamp(y, .06, .94), width: autoClamp(w * ext, .06, 1.3), height: autoClamp(h * ext, .06, 1.3), intensity: foci.length ? k * sec * range(.65, 1.15) : k, rot});
    const pull = (u, v) => [.5 + (u - .5) * disp - asym * .09 * rnd(), .5 + (v - .5) * disp - asym * .05 * rnd()];
    const role = it.role;
    if (it.media || ["product", "photo", "face", "banner"].includes(role)) {
      const n = Math.min(6, Math.max(2, count(role === "thumb" ? 1 : 2, Math.min(6, 2 + Math.round(Math.sqrt(it.r.w * it.r.h) / 260)))));
      const pr = it.pixRect ?? {x: 0, y: 0, w: 1, h: 1}, peaks = AuraVisualSaliency.peaks(it.pix, pr, n, .17);
      for (let i = 0; i < n; i++) {
        const pk = peaks[i], j = (.15 + .2 * vary) * (pk ? .45 : 1);
        const [u, v] = pull(pk ? pk.u + (rnd() - .5) * j * .5 : .5 + (rnd() - .5) * j * 2, pk ? pk.t + (rnd() - .5) * j * .5 : .5 + (rnd() - .5) * j * 2);
        const strength = pk ? .6 + .6 * autoClamp((it.pix ? AuraVisualSaliency.region(it.pix, pr)?.max ?? .5 : .5)) : 1;
        add(u, v, range(.28, .56) * (i ? .8 : 1), range(.28, .56) * (i ? .8 : 1) * (aspect > 1.6 ? 1.2 : 1), (i ? 1 : 1) * Math.min(1.1, strength), (rnd() - .5) * vary * .9);
      }
    } else if (role === "headline" || role === "subhead") {
      const words = AuraFocusGenerator.words(it.text || "xxxx xxxx"), lines = Math.max(1, it.lines ?? 1), n = Math.min(5, Math.max(2, count(2, 5)));
      const pool = words.slice(); const picked = [];
      while (picked.length < Math.min(n, pool.length) && pool.length) { const tot = pool.reduce((s, w) => s + w.wgt, 0); let t = rnd() * tot, k = 0; for (; k < pool.length - 1; k++) { t -= pool[k].wgt; if (t <= 0) break; } picked.push(pool.splice(k, 1)[0]); }
      while (picked.length < 2) picked.push({u: range(.2, .7)});
      picked.sort((a, b) => a.u - b.u);
      const lead = picked.reduce((b, p) => p.wgt > (b.wgt ?? 0) ? p : b, picked[0]);
      picked.forEach(p => { const [u, v] = pull(lines > 1 ? (p.u * lines) % 1 : p.u, lines > 1 ? ((Math.floor(p.u * lines) + .5) / lines) : .5 + (rnd() - .5) * .25 * vary);
        add(u, v, range(.12, .28) * (aspect > 6 ? 1 : 1.4), range(.7, 1.1) / lines, p === lead ? 1 : .8, (rnd() - .5) * .08 * vary); });
      foci.sort((a, b) => b.intensity - a.intensity); foci.forEach((f, i) => f.intensity = i ? f.intensity * 1 : 1);
    } else if (role === "price" || role === "oldprice" || role === "discount" || role === "installments") {
      const n = Math.min(3, count(1, 3)), lead = range(.3, .55);
      for (let i = 0; i < n; i++) { const [u, v] = pull(lead + i * range(.15, .25), .5 + (rnd() - .5) * .2 * vary); add(u, v, range(.3, .5) * (i ? .8 : 1), range(.8, 1.05), role === "oldprice" ? .5 : 1, 0); }
    } else if (role === "cta" || role === "button") {
      const n = Math.min(3, Math.max(2, count(2, 3))), base = range(.28, .45);
      for (let i = 0; i < n; i++) { const [u, v] = pull(i === 0 ? base : i === 1 ? 1 - base * range(.7, 1) : .5, .5 + (rnd() - .5) * .3 * vary); add(u, v, range(.32, .5), range(.7, 1), i === 0 ? 1 : .9, 0); }
    } else if (role === "description" || role === "benefits" || role === "shipping") {
      const lines = Math.max(1, it.lines ?? Math.round(it.r.h / 22)), bands = Math.min(4, Math.max(2, count(2, 4)), lines > 1 ? lines : 2);
      const used = new Set();
      for (let i = 0; i < bands; i++) { let line = Math.floor(rnd() * Math.max(1, lines)); let guard = 0; while (used.has(line) && guard++ < 6) line = Math.floor(rnd() * Math.max(1, lines)); used.add(line);
        const [u, v] = pull(range(.22, .7), lines > 1 ? (line + .5) / lines : .5); add(u, v, range(.5, .9), Math.min(1, 1.2 / Math.max(1, lines)) * range(.8, 1.2), i ? .7 : 1, 0); }
    } else if (role === "reviews") {
      const n = Math.min(2, count(1, 2)); for (let i = 0; i < n; i++) { const [u, v] = pull(range(.15, .5) + i * .25, .5); add(u, v, range(.25, .45), range(.8, 1), i ? .6 : 1, 0); }
    } else {
      const n = Math.min(2, count(1, 2)); for (let i = 0; i < n; i++) { const [u, v] = pull(.5 + (rnd() - .5) * .5, .5 + (rnd() - .5) * .4); add(u, v, range(.3, .6), range(.4, .8), i ? .6 : 1, 0); }
    }
    return foci;
  }
}

/* ---------- puente hacia AuraThermalField: contrato {zones:[{id,target,x,y,width,height,intensity,shape,foci,group}]} ---------- */
class AuraThermalAdapter {
  static families = [["headline", "subhead"], ["price", "oldprice", "discount", "installments"], ["price", "cta"], ["cta", "installments"]];
  static zones(items, cfg, seed, edits, page, make) {
    const thr = .55 - cfg.sensitivity / 100 * .4, out = [];
    for (const it of items) {
      const id = it.id, off = edits?.off?.[id], boost = edits?.boost?.[id] ?? 0;
      if (off) continue;
      const k = autoClamp(it.score * (1 + boost * .25));
      if (k < thr && !boost) continue;
      if (!(it.score > 0) || (AURA_SEMANTIC[it.role] ?? 0) === 0) continue;
      const foci = AuraFocusGenerator.generate(it, cfg, autoHash(seed + "|" + id), page);
      out.push({...make(it), intensity: autoClamp(Math.pow(k, 1.05) * 1.05), foci, shape: "organic", role: it.role, score: Number(k.toFixed(3))});
    }
    out.sort((a, b) => b.score - a.score);
    const cut = out.slice(0, Math.max(6, Math.round(14 + cfg.density * .35)));
    // conexiones suaves: solo entre familias semánticas vecinas
    if (cfg.connection > 0) {
      const maxGap = cfg.connection / 100 * 4;
      let g = 0;
      for (let i = 0; i < cut.length; i++) for (let j = i + 1; j < cut.length; j++) {
        const a = cut[i], b = cut[j];
        if (!AuraThermalAdapter.families.some(f => f.includes(a.role) && f.includes(b.role)) || !a.geo || !b.geo) continue;
        const ya = a.geo, yb = b.geo, gap = Math.max(0, Math.max(ya.y, yb.y) - Math.min(ya.y + ya.h, yb.y + yb.h)), overlapX = Math.min(ya.x + ya.w, yb.x + yb.w) - Math.max(ya.x, yb.x);
        if (gap <= Math.max(ya.h, yb.h) * maxGap && (overlapX > 0 || Math.abs(ya.x - yb.x) < 200)) { const gid = a.group ?? b.group ?? "auto-g" + (++g); a.group = b.group = gid; }
      }
    }
    return cut;
  }
}

/* ---------- fachada: caché, semillas, variantes, persistencia ---------- */
class AuraAutoThermal {
  constructor(visuals) {
    this.visuals = visuals; this.cache = new Map(); this.regions = []; this.stats = {builds: 0, hits: 0, lastMs: 0, lastNodes: 0, retries: 0};
    this.config = {...auraAutoDefaults}; this.state = {variants: {}, edits: {}}; this.listeners = new Set(); this.retry = new WeakMap();
    try { const saved = JSON.parse(localStorage.getItem(auraAutoKey)); if (saved) { Object.assign(this.config, saved.config); this.state = {variants: saved.variants ?? {}, edits: saved.edits ?? {}}; } } catch { /* sin datos previos */ }
  }
  save() { try { localStorage.setItem(auraAutoKey, JSON.stringify({config: this.config, variants: this.state.variants, edits: this.state.edits})); } catch { /* sin almacenamiento */ } }
  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const fn of this.listeners) fn(); }
  epKey() { const v = this.visuals; if (v.imageSource?.scene) return "image:" + v.imageSource.scene.id; const e = v.episode; return e ? [e.store, e.product, e.id].join("|") : "none"; }
  cfgKey() { const c = this.config; return [c.scenario, c.sensitivity, c.semantic, c.contrast, c.density, c.dispersion, c.variation, c.asymmetry, c.secondary, c.extent, c.connection].join(","); }
  variant() { return this.state.variants[this.epKey()] ?? 0; }
  setVariant(n) { this.state.variants[this.epKey()] = n; this.save(); this.refresh(); }
  regenerate() { this.setVariant(this.variant() + 1 + autoHash(String(performance.now())) % 7); }
  restoreVariant() { this.setVariant(0); }
  edits() { return this.state.edits[this.epKey()] ?? {off: {}, boost: {}}; }
  edit(id, patch) { const e = this.edits(); this.state.edits[this.epKey()] = {off: {...e.off}, boost: {...e.boost}}; const t = this.state.edits[this.epKey()];
    if ("off" in patch) { if (patch.off) t.off[id] = 1; else delete t.off[id]; } if ("boost" in patch) { if (patch.boost) t.boost[id] = patch.boost; else delete t.boost[id]; } this.save(); this.refresh(); }
  resetEdits() { delete this.state.edits[this.epKey()]; this.save(); this.refresh(); }
  refresh() { this.cache.clear(); this.visuals.update(); this.emit(); }
  set(patch) { Object.assign(this.config, patch); this.save(); this.refresh(); }
  reset() { this.config = {...auraAutoDefaults}; this.save(); this.refresh(); }
  /* Semilla global: episodio + escenario + variante. El estado (original/propuesta) NO entra: lo que no cambia conserva su patrón. */
  seed() { return autoHash([this.epKey(), this.config.scenario, this.variant()].join("#")); }

  /** Punto de entrada desde AuraVisuals.update(): devuelve un mapa térmico o null para usar el mapa del episodio. */
  resolve(scene, index, side, legacy) {
    if (!this.config.auto) return null;
    return side != null ? this.resolveImage(scene, side) : this.resolveDom(scene, index, legacy);
  }
  resolveDom(scene, index, legacy) {
    const frame = scene.frame, doc = frame.contentDocument, win = frame.contentWindow;
    if (!doc?.body || !win) return null;
    if (this.config.preferAuthored) { const a = legacy(); if (a?.zones?.length) return null; }
    const stateKey = this.visuals.stateKey(index);
    const quick = [doc.body.scrollHeight, doc.body.innerText?.length ?? 0, doc.images.length, [...doc.images].filter(i => i.complete && i.naturalWidth).length].join(":");
    const key = ["dom", stateKey, quick, this.cfgKey(), this.variant(), JSON.stringify(this.edits())].join("|");
    const hit = this.cache.get(scene);
    if (hit?.key === key) { this.stats.hits++; return hit.map; }
    const t0 = performance.now();
    const {items, page} = AuraAttentionAnalyzer.shared(doc, win, quick);
    for (const it of items) { it.sel = it.sel ?? null; }
    const named = items.filter(it => { try { it.sel = avSelector(it.el); return avTarget(doc, it.sel) === it.el; } catch { return false; } });
    for (const it of named) it.id = "auto-" + it.role + "-" + autoHash(it.sel).toString(36);
    AuraSemanticWeights.score(named, page, this.config);
    const seed = this.seed();
    const zones = AuraThermalAdapter.zones(named, this.config, seed, this.edits(), page, it => ({
      id: it.id, target: it.sel, x: .5, y: .5, width: 1, height: 1, geo: it.r}));
    for (const z of zones) delete z.geo;
    const map = {state: stateKey, zones, auto: true, estimated: true, meta: {scenario: this.config.scenario, variant: this.variant(), seed, items: named.length, unloaded: page.unloaded, ms: +(performance.now() - t0).toFixed(1)}};
    this.regions = named.slice().sort((a, b) => b.score - a.score).slice(0, 16).map(it => ({id: it.id, role: it.role, text: it.text || it.role, score: it.score}));
    this.stats.builds++; this.stats.lastMs = map.meta.ms; this.stats.lastNodes = page.nodes;
    this.cache.set(scene, {key, map});
    // contenido diferido: reintento acotado (máx. 3) si aún quedan imágenes sin cargar
    const tries = this.retry.get(scene) ?? 0;
    if ((doc.readyState !== "complete" || [...doc.images].some(i => i.currentSrc && !i.complete)) && tries < 3) {
      this.retry.set(scene, tries + 1); this.stats.retries++; setTimeout(() => this.visuals.heat && this.visuals.update(), 700);
    }
    queueMicrotask(() => this.emit());
    return map;
  }
  imageItems(side, grid) {
    const page = {w: side.width, h: side.height, vw: side.width, vh: side.height};
    const roleMap = {image: "photo", gallery: "thumb", title: "headline", subtitle: "subhead", price: "price", button: "cta", reviews: "reviews", benefits: "benefits", text: "description"};
    const items = [], big = side.regions.filter(r => r.role === "image").sort((a, b) => b.w * b.h - a.w * a.h)[0];
    for (const r of side.regions) {
      let role = roleMap[r.role]; if (!role) continue;
      if (r === big && r.w * r.h > .06) role = "product";
      const rect = {x: r.x * side.width, y: r.y * side.height, w: r.w * side.width, h: r.h * side.height};
      const g = AuraVisualSaliency.region(grid, r) ?? {mean: r.signal ?? .3, max: r.signal ?? .3};
      const lines = Math.max(1, Math.round(rect.h / Math.max(10, side.height * .022)));
      items.push({id: "auto-" + role + "-" + autoHash([r.x, r.y, r.w, r.h].map(v => Math.round(v * 200)).join(",")).toString(36), role, r: rect, rel: r, text: r.text ?? "", lines, media: role === "photo" || role === "product" || role === "thumb",
        contrast: autoClamp(g.mean * 1.6), chroma: autoClamp(g.max), fs: role === "headline" ? 34 : role === "subhead" ? 22 : role === "cta" ? 18 : 16, isolation: .5, boxed: role === "cta", bold: role === "headline",
        pix: grid, pixRect: {x: r.x, y: r.y, w: r.w, h: r.h}, region: r});
    }
    // fuente C complementaria: picos de saliencia fuera de las regiones ya detectadas (sin duplicar)
    if (grid) {
      const covered = (u, v) => side.regions.some(r => r.role !== "block" && r.role !== "purchase" && u >= r.x && u <= r.x + r.w && v >= r.y && v <= r.y + r.h);
      let n = 0; for (const pk of AuraVisualSaliency.peaks(grid, {x: 0, y: 0, w: 1, h: 1}, 14, .14)) { const u = pk.u, v = pk.t; if (pk.v < .32 || covered(u, v) || n >= 5) continue; n++;
        const rel = {x: autoClamp(u - .12, 0, .76), y: autoClamp(v - .09, 0, .82), w: .24, h: .18};
        items.push({id: "auto-peak-" + autoHash(u.toFixed(2) + v.toFixed(2)).toString(36), role: "photo", r: {x: rel.x * side.width, y: rel.y * side.height, w: rel.w * side.width, h: rel.h * side.height}, rel, text: "", media: true,
          contrast: pk.v, chroma: pk.v, isolation: .6, pix: null, peak: pk.v}); }
    }
    for (const it of items) it.isolation ??= .5;
    return {items, page};
  }
  /** Entrada de Structural V2: mismos items que Auto Thermal (DOM, regiones/OCR o saliencia), sin detección propia. */
  structureInput(frame) {
    const im = this.visuals.imageSource;
    if (im?.scene) {
      const side = im.scene.sides[Math.min(im.project.side ?? 0, im.scene.sides.length - 1)];
      if (!side) return null;
      const grid = AuraVisualSaliency.cache.get(side.blob);
      const {items, page} = this.imageItems(side, grid);
      return {source: "image", key: ["img", im.scene.id, side.regions.length, grid ? "g" : "n"].join("|"), items, page};
    }
    const doc = frame.contentDocument, win = frame.contentWindow;
    if (!doc?.body || !win) return null;
    const quick = AuraAttentionAnalyzer.quick(doc);
    const {items, page} = AuraAttentionAnalyzer.shared(doc, win, quick);
    return {source: "dom", key: "dom|" + quick, items, page};
  }
  resolveImage(scene, sideIndex) {
    const im = this.visuals.imageSource, side = im.scene?.sides[Math.min(sideIndex, im.scene.sides.length - 1)];
    if (!side) return null;
    const grid = AuraVisualSaliency.cache.get(side.blob);
    if (grid === undefined) { AuraVisualSaliency.fromBlob(side.blob).then(() => this.visuals.heat && this.visuals.update()); }
    const stateKey = sideIndex ? "proposal" : "original";
    const key = ["img", im.scene.id, stateKey, side.regions.length, side.regions.map(r => r.id + r.x.toFixed(3)).join(""), grid ? "g" : "n", this.cfgKey(), this.variant(), JSON.stringify(this.edits())].join("|");
    const hit = this.cache.get(side);
    if (hit?.key === key) { this.stats.hits++; return hit.map; }
    const t0 = performance.now(), {items, page} = this.imageItems(side, grid);
    for (const it of items) it.isolation ??= .5;
    AuraSemanticWeights.score(items, page, this.config);
    for (const it of items) if (it.peak) it.score *= .6 + it.peak * .4; // un pico suelto no iguala a un elemento semántico
    const seed = this.seed();
    const zones = AuraThermalAdapter.zones(items, this.config, seed, this.edits(), page, it => ({
      id: it.id, target: "#image-region-" + it.rel.id, x: .5, y: .5, width: 1, height: 1, rect: {x: it.rel.x, y: it.rel.y, w: it.rel.w, h: it.rel.h}, geo: it.r}));
    for (const z of zones) delete z.geo;
    const map = {state: stateKey, zones, auto: true, estimated: true, meta: {scenario: this.config.scenario, variant: this.variant(), seed, items: items.length, saliency: Boolean(grid), ms: +(performance.now() - t0).toFixed(1)}};
    this.regions = items.slice().sort((a, b) => b.score - a.score).slice(0, 16).map(it => ({id: it.id, role: it.role, text: it.text || it.role, score: it.score}));
    this.stats.builds++; this.stats.lastMs = map.meta.ms;
    this.cache.set(side, {key, map});
    queueMicrotask(() => this.emit());
    return map;
  }
}

/* ---------- panel: sección "AUTO THERMAL INTELLIGENCE" dentro de AURA THERMAL CONTROL ---------- */
class AuraAutoThermalControl {
  constructor(host, auto) {
    this.host = host; this.auto = auto;
    host.innerHTML = `<h4 class="auto-title">AUTO THERMAL INTELLIGENCE</h4>
      <label class="direction-toggle"><input type="checkbox" data-auto="auto"> Activar análisis automático</label>
      <label class="direction-toggle"><input type="checkbox" data-auto="preferAuthored"> Respetar el mapa del episodio si existe</label>
      <label for="auto-scenario">Escenario <small>(hipótesis, no medido)</small></label>
      <select id="auto-scenario" data-auto="scenario">${Object.entries(AURA_SCENARIOS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join("")}</select>
      <div class="auto-sliders"></div>
      <div class="av-previews"><button type="button" data-auto-act="regen">Regenerar variante</button><button type="button" data-auto-act="restore">Restaurar variante</button><button type="button" data-auto-act="reset">Restaurar configuración</button></div>
      <p class="auto-note">Resultado estimado: hipótesis de atención, no una medición. No se muestran etiquetas sobre el lienzo.</p>
      <details class="auto-regions"><summary>Edición manual de regiones</summary><div class="auto-region-list"></div><button type="button" data-auto-act="resetEdits">Deshacer ediciones</button></details>`;
    const sliders = host.querySelector(".auto-sliders");
    for (const [id, label, min, max] of auraAutoSliders) {
      const row = document.createElement("label"); row.htmlFor = "auto-" + id;
      row.innerHTML = `${label} <output></output><input id="auto-${id}" data-auto="${id}" type="range" min="${min}" max="${max}" step="1">`; sliders.append(row);
    }
    host.addEventListener("input", ({target}) => { const id = target.dataset.auto; if (!id) return;
      this.auto.set({[id]: target.type === "checkbox" ? target.checked : target.type === "range" ? target.valueAsNumber : target.value}); this.sync(); });
    host.addEventListener("click", ({target}) => {
      const b = target.closest("button"); if (!b) return;
      const act = b.dataset.autoAct, id = b.dataset.region;
      if (act === "regen") this.auto.regenerate(); else if (act === "restore") this.auto.restoreVariant(); else if (act === "reset") { this.auto.reset(); }
      else if (act === "resetEdits") this.auto.resetEdits();
      else if (act === "boost") this.auto.edit(id, {boost: Math.max(-2, Math.min(2, (this.auto.edits().boost[id] ?? 0) + Number(b.dataset.d))) });
      this.sync();
    });
    host.addEventListener("change", ({target}) => { if (target.dataset.regionOff) this.auto.edit(target.dataset.regionOff, {off: !target.checked}); });
    auto.onChange(() => this.regions());
    this.sync();
  }
  sync() {
    const c = this.auto.config;
    for (const input of this.host.querySelectorAll("[data-auto]")) {
      const v = c[input.dataset.auto]; if (input.type === "checkbox") input.checked = Boolean(v); else input.value = v;
      if (input.type === "range") input.labels[0].querySelector("output").value = v + "%";
    }
    this.regions();
  }
  regions() {
    const list = this.host.querySelector(".auto-region-list"), e = this.auto.edits(); if (!list) return;
    list.replaceChildren(...this.auto.regions.slice(0, 14).map(r => {
      const row = document.createElement("div"); row.className = "auto-region";
      row.innerHTML = `<label><input type="checkbox" data-region-off="${r.id}"${e.off[r.id] ? "" : " checked"}> <span></span></label>
        <button type="button" data-auto-act="boost" data-d="-1" data-region="${r.id}" aria-label="Menos calor">−</button><button type="button" data-auto-act="boost" data-d="1" data-region="${r.id}" aria-label="Más calor">+</button>`;
      row.querySelector("span").textContent = `${r.role} · ${String(r.text).slice(0, 26)} · ${Math.round(r.score * 100)}`;
      return row;
    }));
  }
}
