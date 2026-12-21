"use strict";

/* AURA CRO LIBRARY — biblioteca visual global (IndexedDB) + inserción adaptativa sobre la ficha activa.
   No es otro Studio: vive en el panel Production Control, reutiliza el iframe #preview (fichas HTML y escenas de imagen),
   el contexto del lápiz (episodio · escena · lado) y la ventana limpia (BroadcastChannel).
   Biblioteca global  = originales + miniaturas + categorías (IndexedDB "aura-cro-library").
   Intervenciones     = por episodio/escena, locales y reversibles; nunca modifican la ficha original ni el archivo de la plantilla. */
(() => {
  if (typeof pen === "undefined" || typeof frame === "undefined" || typeof stagePro === "undefined") return;
  const SLAVE = new URLSearchParams(location.search).get("lienzo") === "1";
  const DEFAULT_CATS = ["Reseñas y prueba social", "Prestaciones y beneficios", "Dimensiones y escala", "Comparaciones", "Materiales y calidad", "Zona de compra",
    "Contexto de uso", "Contenido incluido", "Guías de elección", "Garantías y confianza", "Envíos y devoluciones", "Galerías de producto", "Propuesta de valor", "Referencias generales"];
  const KINDS = { none: "Sin etiqueta", ref: "Referencia visual", prop: "Propuesta conceptual", impl: "Ejemplo de implementación", ba: "Comparación antes/después" };
  const MODES = { auto: "Auto", replace: "Reemplazar", insert: "Insertar", float: "Flotante" };
  const OK_TYPES = /^image\/(png|jpeg|webp|avif|gif)$/;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const h = (tag, attrs = {}, html) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (html != null) n.innerHTML = html; return n; };

  /* ───────────── almacenamiento ───────────── */
  const DB = (() => {
    let opening;
    const open = () => opening ??= new Promise((res, rej) => {
      const r = indexedDB.open("aura-cro-library", 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("items", { keyPath: "id" }); d.createObjectStore("cats", { keyPath: "id" }); d.createObjectStore("kv"); d.createObjectStore("episodes"); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error("Almacenamiento ocupado"));
    });
    const run = async (store, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(store, mode); const req = fn(t.objectStore(store)); t.oncomplete = () => res(req?.result); t.onabort = () => rej(t.error); }); };
    return {
      all: s => run(s, "readonly", st => st.getAll()), get: (s, k) => run(s, "readonly", st => st.get(k)),
      put: (s, v, k) => run(s, "readwrite", st => k === undefined ? st.put(v) : st.put(v, k)), del: (s, k) => run(s, "readwrite", st => st.delete(k)),
      putMany: (s, list) => run(s, "readwrite", st => { for (const v of list) st.put(v); return null; })
    };
  })();

  const S = {
    cats: [], items: [], set: { th: 96, anim: "fade", kind: "ref", showTag: true, lastBackup: 0 },
    view: { m: "cats", cat: null, q: "", fav: false, recent: false }, sel: null, placing: null, swapFor: null,
    ivs: [], ctx: "", hist: [], redo: [], iv: null, fresh: new Set(), rev: 0, clip: null, urls: new Map(), lastBatch: [], edit: null, coalesce: ["", 0]
  };
  const itemOf = id => S.items.find(i => i.id === id);
  /* La CSP del Studio y de la ficha solo admite img-src data: → las imágenes se sirven como data URL (nunca blob:). */
  const readURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const origURL = it => S.urls.get("o" + it.id) || "";
  const thumbURL = it => S.urls.get("t" + it.id) || "";
  const loadThumb = async it => { if (!S.urls.has("t" + it.id)) S.urls.set("t" + it.id, await readURL(it.thumb || it.blob)); };
  const loadOrig = async it => { if (!S.urls.has("o" + it.id)) S.urls.set("o" + it.id, await readURL(it.blob)); };
  const loadCover = async c => { if (c.coverBlob && !S.urls.has("c" + c.id + c.coverTs)) S.urls.set("c" + c.id + c.coverTs, await readURL(c.coverBlob)); };
  const catCover = c => {
    if (c.coverBlob) return S.urls.get("c" + c.id + c.coverTs) || "";
    const it = (c.coverItem && itemOf(c.coverItem)) || S.items.filter(i => i.cat === c.id).sort((a, b) => b.ts - a.ts)[0];
    return it ? thumbURL(it) : "";
  };
  const slug = t => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "cat";

  async function loadLibrary() {
    S.cats = await DB.all("cats"); S.items = await DB.all("items");
    if (!SLAVE) { await Promise.all(S.items.map(loadThumb)); await Promise.all(S.cats.map(loadCover)); }
    const kv = await DB.get("kv", "settings"); if (kv) Object.assign(S.set, kv);
    if (!S.cats.length && !SLAVE) {
      S.cats = DEFAULT_CATS.map((name, i) => ({ id: "c-" + slug(name), name, order: i }));
      await DB.putMany("cats", S.cats);
    }
    S.cats.sort((a, b) => a.order - b.order);
  }
  const saveSettings = () => DB.put("kv", { ...S.set }, "settings").catch(() => {});
  async function ensureItems(ivs) {
    for (const iv of ivs) { if (!itemOf(iv.item)) { const it = await DB.get("items", iv.item); if (it) S.items.push(it); } const it = itemOf(iv.item); if (it) await loadOrig(it); }
  }

  /* ───────────── mensajes ───────────── */
  let msgTimer;
  function say(text, bad) {
    const n = document.getElementById("cro-msg"); if (!n) return;
    n.textContent = text; n.dataset.bad = bad ? "1" : ""; clearTimeout(msgTimer); msgTimer = setTimeout(() => { n.textContent = ""; }, bad ? 9000 : 4500);
  }
  const dbFail = (e, what) => say(e?.name === "QuotaExceededError" ? "Almacenamiento lleno: " + what + " NO se guardó. Exportá la biblioteca y liberá espacio." : "No se pudo guardar " + what + ": " + (e?.message || e), true);

  /* ───────────── importación ───────────── */
  async function makeThumb(blob) {
    const bmp = await createImageBitmap(blob), W = bmp.width, H = bmp.height, k = Math.min(1, 480 / W);
    const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k));
    cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
    const thumb = await new Promise(r => cv.toBlob(r, "image/webp", .82));
    return { w: W, h: H, thumb };
  }
  async function addFiles(files, catId) {
    const list = [...files].filter(f => f && OK_TYPES.test(f.type));
    const skipped = files.length - list.length; const done = [];
    let fail = 0;
    navigator.storage?.persist?.().catch(() => {});
    for (const f of list) {
      try {
        const m = await makeThumb(f);
        const base = f.name && !/^image\.(png|jpe?g|webp)$/i.test(f.name) ? f.name.replace(/\.[^.]+$/, "") : "Captura " + new Date().toLocaleString("es", { dateStyle: "short", timeStyle: "short" });
        const it = { id: uid("i-"), name: base, cat: catId ?? S.view.cat ?? "c-referencias-generales", tags: [], fav: false, ts: Date.now(), used: 0, w: m.w, h: m.h, size: f.size, type: f.type, blob: f, thumb: m.thumb };
        await DB.put("items", it); S.items.push(it); await loadThumb(it); done.push(it.id);
      } catch (e) { fail++; if (e?.name === "QuotaExceededError") { dbFail(e, "«" + f.name + "»"); break; } }
    }
    S.lastBatch = done; renderLib();
    if (done.length) say(`${done.length} importada${done.length > 1 ? "s" : ""}${skipped || fail ? ` · ${skipped + fail} omitida${skipped + fail > 1 ? "s" : ""} (formato no compatible o ilegible)` : ""}.`);
    else if (skipped || fail) say("Ninguna imagen importada: formatos admitidos PNG, JPG, WebP (y AVIF/GIF si el navegador los decodifica).", true);
    return done;
  }

  /* ───────────── geometría de la ficha ───────────── */
  const docOf = () => { try { return frame.contentDocument; } catch { return null; } };
  const geom = () => { const ir = frame.getBoundingClientRect(); return { ir, s: ir.width / (frame.offsetWidth || 1), vw: frame.clientWidth, vh: frame.clientHeight }; };
  const ctxInfo = () => { try { return pen.space.context(); } catch { return null; } };
  const ctxKey = () => { const c = ctxInfo(); return c ? c.episode + "|" + c.scene : ""; };
  const isStatic = doc => Boolean(doc?.querySelector("[data-aura-image-scene]"));
  const kids = el => [...el.children].filter(c => !c.hasAttribute("data-aura-cro") && !c.hasAttribute("data-aura-cro-seq"));
  const sigOf = el => el.tagName + "|" + (el.id || "") + "|" + (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 28);
  function pathOf(el, root) { const p = []; while (el && el !== root) { const par = el.parentElement; if (!par) return null; p.unshift(kids(par).indexOf(el)); el = par; } return p; }
  function anchorOf(doc, el, pos) { return { t: "h", path: pathOf(el, doc.body), sig: sigOf(el), tag: el.tagName, pos }; }
  function resolve(doc, a) {
    let el = doc.body;
    for (const i of a.path || []) { el = kids(el)[i]; if (!el) break; }
    if (el && sigOf(el) === a.sig) return el;
    return [...doc.body.querySelectorAll(a.tag)].find(e => !e.closest("[data-aura-cro]") && sigOf(e) === a.sig) || null;
  }
  const BUY = /agregar al carrito|a[ñn]adir al carrito|comprar ahora|add to cart|buy now|comprar/i;
  const isBuy = el => Boolean(el.querySelector('form[action*="cart"],[name="add"],[data-add-to-cart],[class*="add-to-cart"],[class*="addtocart"],[type="submit"]')) || BUY.test((el.textContent || "").slice(0, 4000));

  /* bloques reales del documento HTML (solo contenedores en flujo; sin fixed/sticky/absolute) */
  function htmlCache(doc) {
    const view = doc.defaultView, vw = doc.documentElement.clientWidth, sy = view.scrollY, blocks = [];
    const walk = (parent, depth) => {
      const pcs = view.getComputedStyle(parent);
      const flow = parent === doc.body ? pcs.display !== "flex" || pcs.flexDirection.startsWith("column") : pcs.display === "block" || pcs.display === "flow-root" || (pcs.display === "flex" && pcs.flexDirection.startsWith("column"));
      for (const c of kids(parent)) {
        if (/^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE|BR)$/.test(c.tagName)) continue;
        const cs = view.getComputedStyle(c);
        if (cs.display === "none" || cs.visibility === "hidden" || ["fixed", "sticky", "absolute"].includes(cs.position)) continue;
        const r = c.getBoundingClientRect();
        if (r.width < vw * .5 || r.height < 36) continue;
        if (flow) blocks.push({ el: c, top: r.top + sy, bottom: r.bottom + sy, height: r.height, left: r.left, width: r.width, depth, prot: isBuy(c) });
        if (depth < 6) walk(c, depth + 1);
      }
    };
    walk(doc.body, 0);
    const raw = [];
    for (const b of blocks) { raw.push({ y: b.top, el: b.el, pos: "before", depth: b.depth, x: b.left, w: b.width }); raw.push({ y: b.bottom, el: b.el, pos: "after", depth: b.depth, x: b.left, w: b.width }); }
    raw.sort((a, b) => a.y - b.y || a.depth - b.depth);
    const lines = [];
    for (const l of raw) { const last = lines[lines.length - 1]; if (last && Math.abs(last.y - l.y) < 6) { if (l.depth < last.depth) lines[lines.length - 1] = l; } else lines.push(l); }
    return { blocks, lines };
  }

  /* escena de imagen: segmentos (original / intervención) y regiones detectadas */
  function staticInfo(doc) {
    const fig = doc.querySelector("[data-aura-image-scene]"), img = fig?.querySelector(":scope>img[src]") || fig?.querySelector("img[data-cro-src],img");
    if (!fig || !img) return null;
    const W = +img.getAttribute("width") || img.naturalWidth, H = +img.getAttribute("height") || img.naturalHeight;
    const side = imageMode.scene?.sides?.[Math.min(ctxInfo()?.side ?? 0, (imageMode.scene?.sides?.length ?? 1) - 1)];
    return { fig, img, W, H, regions: (side?.regions || []).filter(r => r.role) };
  }
  function staticSegs(doc, info) {
    const seq = info.fig.querySelector("[data-aura-cro-seq]");
    if (!seq) { const r = info.fig.getBoundingClientRect(); return [{ kind: "orig", y0: 0, y1: 1, top: r.top, bottom: r.bottom, left: r.left, width: r.width }]; }
    return [...seq.children].map(c => { const r = c.getBoundingClientRect(); return c.hasAttribute("data-aura-cro-seg") ? { kind: "orig", y0: +c.dataset.y0, y1: +c.dataset.y1, top: r.top, bottom: r.bottom, left: r.left, width: r.width } : { kind: "iv", id: c.dataset.auraCro, top: r.top, bottom: r.bottom, left: r.left, width: r.width }; });
  }
  const segAt = (segs, y) => segs.find(s => y >= s.top && y <= s.bottom) || null;
  const scrOfFrac = (segs, f) => { const s = segs.find(s => s.kind === "orig" && f >= s.y0 - 1e-6 && f <= s.y1 + 1e-6); return s ? s.top + (f - s.y0) / ((s.y1 - s.y0) || 1) * (s.bottom - s.top) : null; };

  /* ───────────── elección de destino (Modo A reemplazar · B insertar · C flotante) ───────────── */
  function pick(cx, cy, mode, it, cache) {
    const doc = docOf(); if (!doc || !doc.body) return null;
    const g = geom(), px = (cx - g.ir.left) / g.s, py = (cy - g.ir.top) / g.s;
    if (px < 0 || py < 0 || px > g.vw || py > g.vh) return null;
    if (mode === "float") return { kind: "float", a: { t: "f", x: clamp(px / g.vw * 100 - 30, 0, 70), y: clamp(py / g.vh * 100 - 4, 0, 85) } };
    if (isStatic(doc)) return pickStatic(doc, g, cx, cy, mode, it);
    const sy = doc.defaultView.scrollY, ay = py + sy;
    let best = null, bd = 1e9;
    for (const l of cache.lines) { const d = Math.abs(l.y - ay); if (d < bd) { bd = d; best = l; } }
    const near = best && bd * g.s <= 26;
    const asLine = () => ({ kind: "insert", a: anchorOf(doc, best.el, best.pos), line: { x: g.ir.left + best.x * g.s, w: best.w * g.s, y: g.ir.top + (best.y - sy) * g.s } });
    if (mode === "insert" || (mode === "auto" && near)) return best ? asLine() : null;
    let blk = null;
    for (const b of cache.blocks) if (ay >= b.top && ay <= b.bottom && px >= b.left && px <= b.left + b.width && b.height >= 100 && b.width >= g.vw * .7 && (!blk || b.depth > blk.depth)) blk = b;
    if (!blk) return mode === "auto" && best ? asLine() : null;
    return { kind: "replace", prot: blk.prot, a: anchorOf(doc, blk.el, "replace"), box: { x: g.ir.left + blk.left * g.s, y: g.ir.top + (blk.top - sy) * g.s, w: blk.width * g.s, h: blk.height * g.s } };
  }
  function pickStatic(doc, g, cx, cy, mode, it) {
    const info = staticInfo(doc); if (!info) return null;
    const segs = staticSegs(doc, info), seg = segAt(segs, cy); if (!seg) return null;
    const fr = info.regions, prot = r => ["purchase", "button", "price"].includes(r.role);
    const fig = info.fig.getBoundingClientRect(), xf = (cx - fig.left) / (fig.width || 1);
    const fracOf = s => clamp(s.y0 + (cy - s.top) / ((s.bottom - s.top) || 1) * (s.y1 - s.y0), s.y0, s.y1);
    const edges = []; for (const r of fr) { edges.push(r.y, r.y + r.h); }
    const lineAt = f => ({ kind: "insert", a: { t: "s", y0: f, y1: f }, line: { x: fig.left, w: fig.width, y: scrOfFrac(segs, f) ?? cy } });
    if (mode === "insert" || mode === "auto") {
      let f;
      if (seg.kind === "iv") { const iv = S.ivs.find(v => v.id === seg.id); f = cy < (seg.top + seg.bottom) / 2 ? iv.a.y0 : iv.a.y1; }
      else {
        f = fracOf(seg);
        const near = edges.map(e => [Math.abs((scrOfFrac(segs, e) ?? 1e9) - cy), e]).sort((a, b) => a[0] - b[0])[0];
        if (near && near[0] <= 14) f = near[1];
        const inP = fr.find(r => prot(r) && f > r.y + 1e-4 && f < r.y + r.h - 1e-4);
        if (inP) f = (f - inP.y < inP.y + inP.h - f) ? inP.y : inP.y + inP.h;
      }
      if (mode === "insert" || seg.kind === "iv" || edges.some(e => Math.abs((scrOfFrac(segs, e) ?? 1e9) - (scrOfFrac(segs, f) ?? -1e9)) < 1) || mode === "insert") return lineAt(f);
    }
    if (seg.kind !== "orig") return null;
    const f = fracOf(seg), inR = fr.filter(r => xf >= r.x && xf <= r.x + r.w && f >= r.y && f <= r.y + r.h).sort((a, b) => a.w * a.h - b.w * b.h)[0];
    const topS = r => scrOfFrac(segs, r.y), botS = r => scrOfFrac(segs, r.y + r.h);
    if (inR && topS(inR) != null && botS(inR) != null) return { kind: "replace", prot: prot(inR), a: { t: "s", y0: inR.y, y1: inR.y + inR.h }, box: { x: fig.left, y: topS(inR), w: fig.width, h: botS(inR) - topS(inR) }, detected: true };
    const band = clamp(((it?.h || 1) / (it?.w || 1)) * (info.W / info.H), .06, .5), y0 = clamp(f - band / 2, seg.y0, Math.max(seg.y0, seg.y1 - band)), y1 = Math.min(seg.y1, y0 + band);
    const a = scrOfFrac(segs, y0), b = scrOfFrac(segs, y1);
    return { kind: "replace", a: { t: "s", y0, y1 }, box: { x: fig.left, y: a ?? cy - 20, w: fig.width, h: (b ?? cy + 20) - (a ?? cy - 20) } };
  }

  /* ───────────── intervenciones: modelo y render ───────────── */
  const defAdj = () => ({ w: 100, h: 0, mt: 0, mb: 0, align: "center", fit: "contain", bg: "", scale: 100, dx: 0, dy: 0, vis: true });
  function newIv(itemId, target) {
    const a = target.a, adj = defAdj(); if (a.t === "f") adj.w = 60;
    return { id: uid("v-"), item: itemId, kind: S.set.kind, tag: S.set.showTag, a, adj };
  }
  const modeOf = iv => iv.a.t === "f" ? "float" : iv.a.t === "s" ? (iv.a.y1 > iv.a.y0 ? "replace" : "insert") : (iv.a.pos === "replace" ? "replace" : "insert");
  function ensureStyle(doc) {
    if (doc.head.querySelector("style[data-aura-cro-style]")) return;
    const st = doc.createElement("style"); st.setAttribute("data-aura-cro-style", "");
    st.textContent = `[data-aura-cro]{display:block;box-sizing:border-box;position:relative;line-height:0;overflow:hidden;clear:both}
[data-aura-cro] img{display:block;max-width:none;user-select:none;-webkit-user-drag:none}
[data-aura-cro][data-tag]::after{content:attr(data-tag);position:absolute;left:10px;top:10px;font:600 11px/1 system-ui,sans-serif;letter-spacing:.04em;padding:5px 9px;border-radius:999px;background:#0c0e12d9;color:#fff;box-shadow:0 1px 6px #0006;pointer-events:none}
[data-aura-cro-seq]{display:block}[data-aura-cro-seg]{display:block;overflow:hidden;position:relative;line-height:0}
[data-aura-cro-seg] img{display:block;width:100%;height:auto}
[data-aura-cro][data-cro-float]{position:fixed;z-index:2147483000;overflow:hidden;box-shadow:0 14px 44px #0007;border-radius:10px;cursor:move;touch-action:none}
.cro-in{animation:croIn .26s cubic-bezier(.2,.8,.2,1) backwards}@keyframes croIn{from{opacity:0;transform:translateY(16px) scale(.985)}}`;
    doc.head.append(st);
  }
  function mkBlock(doc, iv, it, tw) {
    const b = iv.adj, blk = doc.createElement("div"), img = doc.createElement("img"), flt = iv.a.t === "f";
    blk.setAttribute("data-aura-cro", iv.id); img.src = origURL(it); img.alt = it.name; img.decoding = "async"; img.draggable = false;
    const st = blk.style, tr = `translate(${b.dx}px,${b.dy}px) scale(${b.scale / 100})`;
    if (b.bg) st.background = b.bg;
    if (flt) { blk.setAttribute("data-cro-float", ""); Object.assign(st, { left: iv.a.x + "%", top: iv.a.y + "%", width: b.w + "%", transform: tr, transformOrigin: "top left" }); }
    else {
      const ml = b.align === "left" ? "0" : "auto", mr = b.align === "right" ? "0" : "auto";
      Object.assign(st, { width: tw ? Math.round(tw * b.w / 100) + "px" : b.w + "%", maxWidth: "100%", margin: `${b.mt}px ${mr} ${b.mb}px ${ml}`, transform: tr, transformOrigin: "top center" });
    }
    if (b.h > 0) { st.height = b.h + "px"; Object.assign(img.style, { width: "100%", height: "100%", objectFit: b.fit }); } else Object.assign(img.style, { width: "100%", height: "auto" });
    blk.append(img);
    if (iv.tag && iv.kind !== "none") blk.dataset.tag = KINDS[iv.kind];
    if (S.fresh.has(iv.id) && S.set.anim !== "instant") blk.classList.add("cro-in");
    if (b.vis === false) st.display = "none";
    return blk;
  }
  function cleanDoc(doc) {
    for (const n of doc.querySelectorAll("[data-aura-cro],[data-aura-cro-seq]")) n.remove();
    for (const n of doc.querySelectorAll("[data-cro-hid]")) { n.style.display = n.getAttribute("data-cro-hid"); n.removeAttribute("data-cro-hid"); if (!n.getAttribute("style")) n.removeAttribute("style"); }
    const fig = doc.querySelector("[data-aura-image-scene][data-cro-aspect]");
    if (fig) { fig.style.aspectRatio = fig.getAttribute("data-cro-aspect"); fig.removeAttribute("data-cro-aspect"); }
  }
  const hide = el => { el.setAttribute("data-cro-hid", el.style.display || ""); el.style.display = "none"; };
  function apply() {
    const doc = docOf(); if (!doc || !doc.body) return;
    const need = S.ivs.map(v => itemOf(v.item)).filter(it => it && !S.urls.has("o" + it.id));
    if (need.length) { Promise.all(need.map(loadOrig)).then(() => apply()).catch(() => {}); return; }
    cleanDoc(doc); doc.body.dataset.croApplied = String(S.rev);
    if (S.ivs.some(v => v.a.t === "f")) ensureStyle(doc);
    if (!S.ivs.length) { S.fresh.clear(); return; }
    ensureStyle(doc);
    if (isStatic(doc)) applyStatic(doc); else applyHtml(doc);
    for (const iv of S.ivs.filter(v => v.a.t === "f")) { const it = itemOf(iv.item); if (it) doc.body.append(mkBlock(doc, iv, it)); }
    S.fresh.clear(); hookDoc(doc);
    drawSel();
  }
  function applyHtml(doc) {
    for (const iv of S.ivs) {
      if (iv.a.t !== "h") continue; const it = itemOf(iv.item); if (!it) continue;
      const el = resolve(doc, iv.a); iv.lost = !el; if (!el) continue;
      const blk = mkBlock(doc, iv, it, iv.a.pos === "replace" ? el.getBoundingClientRect().width : 0);
      if (iv.a.pos === "after") el.after(blk); else el.before(blk);
      if (iv.a.pos === "replace" && iv.adj.vis !== false) hide(el);
    }
  }
  function applyStatic(doc) {
    const info = staticInfo(doc); if (!info) return;
    const list = S.ivs.filter(v => v.a.t === "s").sort((a, b) => a.a.y0 - b.a.y0);
    if (!list.length) return;
    const { fig, img, W, H } = info, seq = doc.createElement("div"); seq.setAttribute("data-aura-cro-seq", "");
    const seg = (f0, f1) => {
      if ((f1 - f0) * H < .5) return null;
      const d = doc.createElement("div"), im = doc.createElement("img"); d.setAttribute("data-aura-cro-seg", ""); d.dataset.y0 = f0; d.dataset.y1 = f1;
      d.style.aspectRatio = `${W} / ${(f1 - f0) * H}`; im.src = img.src; im.alt = ""; im.draggable = false; im.style.marginTop = -(f0 * H / W * 100) + "%"; d.append(im); return d;
    };
    let cur = 0;
    for (const iv of list) {
      const it = itemOf(iv.item); if (!it) continue;
      if (iv.a.y0 < cur - 1e-6) { iv.lost = true; continue; } iv.lost = false;
      const s = seg(cur, iv.a.y0); if (s) seq.append(s);
      const blk = mkBlock(doc, iv, it, 0);
      if (iv.a.y1 > iv.a.y0 && iv.adj.h === 0 && iv.adj.vis !== false) { /* reemplazo: la plantilla ocupa su proporción natural al ancho de la ficha */ }
      seq.append(blk); cur = iv.adj.vis === false && iv.a.y1 > iv.a.y0 ? iv.a.y0 : iv.a.y1;
    }
    const last = seg(cur, 1); if (last) seq.append(last);
    img.style.display = "none"; for (const r of fig.querySelectorAll("[data-aura-image-region],.aura-image-heat,.aura-image-drawing")) hide(r);
    if (!fig.hasAttribute("data-cro-aspect")) { fig.setAttribute("data-cro-aspect", fig.style.aspectRatio || "auto"); fig.style.aspectRatio = "auto"; }
    fig.append(seq);
    img.setAttribute("data-cro-src", "1");
  }
  /* la ficha se vuelve a montar entera en cada render: se reaplican las intervenciones */
  let obsDoc = null, obs;
  function watchDoc() {
    const doc = docOf(); if (!doc || obsDoc === doc) return; obsDoc = doc; obs?.disconnect();
    obs = new MutationObserver(() => { if (doc.body && doc.body.dataset.croApplied !== String(S.rev) && S.ivs.length) requestAnimationFrame(apply); });
    obs.observe(doc.documentElement, { childList: true });
    hookDoc(doc);
  }
  const hooked = new WeakSet();
  function hookDoc(doc) {
    if (hooked.has(doc) || SLAVE) return; hooked.add(doc);
    doc.addEventListener("paste", onPaste, true);
    doc.addEventListener("pointerdown", e => {
      if (S.placing) return; const blk = e.target.closest?.("[data-aura-cro]");
      if (!blk) { if (S.iv && !e.target.closest?.("[data-aura-cro]")) { /* clic fuera: no se deselecciona para no interferir con la cámara */ } return; }
      if (pen.armed && e.button === 0) return;
      selectIv(blk.getAttribute("data-aura-cro"), true);
      if (blk.hasAttribute("data-cro-float") && e.button === 0) startFloatDrag(e, blk);
    }, true);
  }
  function startFloatDrag(e, blk) {
    const iv = S.ivs.find(v => v.id === blk.getAttribute("data-aura-cro")); if (!iv) return;
    const vw = blk.ownerDocument.documentElement.clientWidth, vh = blk.ownerDocument.documentElement.clientHeight, sx = e.clientX, sy = e.clientY, x0 = iv.a.x, y0 = iv.a.y; let moved = false;
    try { blk.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
    const mv = ev => { if (!moved) { S.hist.push(snap()); S.redo = []; } moved = true; iv.a.x = clamp(x0 + (ev.clientX - sx) / vw * 100, -20, 100); iv.a.y = clamp(y0 + (ev.clientY - sy) / vh * 100, -20, 100); blk.style.left = iv.a.x + "%"; blk.style.top = iv.a.y + "%"; };
    const up = () => { blk.removeEventListener("pointermove", mv); blk.removeEventListener("pointerup", up); if (moved) { iv.a.x = +iv.a.x.toFixed(2); iv.a.y = +iv.a.y.toFixed(2); S.rev++; persist(); renderIvs(); } };
    blk.addEventListener("pointermove", mv); blk.addEventListener("pointerup", up);
  }

  /* ───────────── historial y persistencia por episodio ───────────── */
  const snap = () => JSON.stringify(S.ivs);
  function mutate(fn, group, quiet) {
    const now = Date.now(), same = group && S.coalesce[0] === group && now - S.coalesce[1] < 900; S.coalesce = [group || "", now];
    if (!same) { S.hist.push(snap()); if (S.hist.length > 60) S.hist.shift(); S.redo = []; }
    fn(); S.rev++; apply(); persist(); if (!quiet) renderIvs();
  }
  function undo() { if (!S.hist.length) return; S.redo.push(snap()); S.ivs = JSON.parse(S.hist.pop()); S.rev++; apply(); persist(); renderIvs(); }
  function redo() { if (!S.redo.length) return; S.hist.push(snap()); S.ivs = JSON.parse(S.redo.pop()); S.rev++; apply(); persist(); renderIvs(); }
  let bc; try { bc = new BroadcastChannel("aura-cro-" + (typeof presenterLink !== "undefined" && presenterLink.key || "x")); } catch { /* sin canal */ }
  function persist() {
    const key = S.ctx; if (!key) return;
    DB.put("episodes", { ivs: S.ivs, ts: Date.now() }, key).catch(e => dbFail(e, "las intervenciones"));
    bc?.postMessage({ t: "ivs", key, ivs: S.ivs });
  }
  async function loadEpisode() {
    S.ctx = ctxKey(); S.hist = []; S.redo = []; S.iv = null;
    const rec = S.ctx ? await DB.get("episodes", S.ctx).catch(() => null) : null;
    S.ivs = rec?.ivs || []; await ensureItems(S.ivs); S.rev++; apply(); renderIvs(); drawSel();
  }
  if (bc) bc.onmessage = async ({ data }) => {
    if (data?.t === "ivs" && data.key === S.ctx) { S.ivs = data.ivs; await ensureItems(S.ivs); S.rev++; apply(); if (!SLAVE) renderIvs(); }
    else if (data?.t === "hello" && !SLAVE) persist();
  };

  /* ───────────── acciones sobre intervenciones ───────────── */
  function commitTarget(itemId, target) {
    const doc = docOf(); if (!doc?.body || !target) return;
    if (target.prot) { say("Zona de compra protegida: elegí «Insertar» antes o después de ese bloque.", true); return; }
    const iv = newIv(itemId, target), it = itemOf(itemId);
    mutate(() => { S.ivs.push(iv); S.fresh.add(iv.id); });
    if (it) { it.used = Date.now(); DB.put("items", it).catch(() => {}); }
    S.iv = iv.id; renderIvs(); renderLib(); drawSel();
    say(`«${it?.name}» ${target.kind === "replace" ? "reemplaza la región" : target.kind === "float" ? "como referencia flotante" : "insertada"}. Ajustala abajo o seguí explicando.`);
  }
  function suggest() {
    const doc = docOf(); if (!doc?.body) return null;
    const g = geom(); const c = isStatic(doc) ? null : htmlCache(doc);
    return pick(g.ir.left + g.ir.width / 2, g.ir.top + g.ir.height * .5, "insert", null, c);
  }
  function insertSuggested(id) {
    if (!docOf()?.body || (!engine.episode && !imageMode.active)) { say("Abrí una ficha primero.", true); return; }
    const t = suggest(); if (!t) { say("No encontré una posición válida; usá arrastrar o clic sobre la sección.", true); return; }
    commitTarget(id, t);
  }
  function selectIv(id, fromStage) { S.iv = id; renderIvs(); drawSel(); if (fromStage) document.getElementById("cro-ivs")?.scrollIntoView?.({ block: "nearest" }); }
  const curIv = () => S.ivs.find(v => v.id === S.iv);
  function removeIv(id) { mutate(() => { S.ivs = S.ivs.filter(v => v.id !== id); }); if (S.iv === id) S.iv = null; drawSel(); }
  function changeMode(iv, mode) {
    const doc = docOf();
    if (mode === modeOf(iv)) return;
    mutate(() => {
      if (mode === "float") { iv.a = { t: "f", x: 20, y: 12 }; iv.adj.w = 60; iv.adj.dx = iv.adj.dy = 0; return; }
      if (iv.a.t === "f") { const t = suggest(); if (!t) return; iv.a = t.a; iv.adj.w = 100; }
      const a = iv.a;
      if (a.t === "h") iv.a = { ...a, pos: mode === "replace" ? "replace" : (a.pos === "after" ? "after" : "before") };
      else if (a.t === "s") {
        if (mode === "replace") { const info = staticInfo(doc), it = itemOf(iv.item), band = clamp(((it?.h || 1) / (it?.w || 1)) * (info.W / info.H), .06, .5); iv.a = { t: "s", y0: a.y0, y1: Math.min(1, a.y0 + band) }; }
        else iv.a = { t: "s", y0: a.y0, y1: a.y0 };
      }
    });
  }
  function regionHeight(iv) {
    const doc = docOf(); if (!doc) return;
    if (iv.a.t === "h") { const el = resolve(doc, iv.a); if (el) { const was = el.style.display, hid = el.getAttribute("data-cro-hid"); if (hid != null) el.style.display = hid; const r = el.getBoundingClientRect().height; if (hid != null) el.style.display = "none"; else el.style.display = was; return Math.round(r); } }
    if (iv.a.t === "s") { const info = staticInfo(doc); if (info) return Math.round((iv.a.y1 - iv.a.y0) * info.H * (info.fig.getBoundingClientRect().width / info.W)); }
  }

  /* ───────────── capa privada del escenario (zonas, vista previa, selección) ───────────── */
  let layer, zoneEl, ghostEl, catchEl, chipsEl, selEl, hintEl;
  function buildLayer() {
    layer = h("div", { class: "cro-layer cro-private", "aria-hidden": "true" });
    zoneEl = h("div", { class: "cro-zone" }); ghostEl = h("img", { class: "cro-ghost" }); selEl = h("div", { class: "cro-selbox" });
    catchEl = h("div", { class: "cro-catch" }); chipsEl = h("div", { class: "cro-chips" }); hintEl = h("div", { class: "cro-hint" });
    layer.append(catchEl, zoneEl, selEl, ghostEl, chipsEl, hintEl);
    studio.append(layer);
    catchEl.addEventListener("pointermove", e => { if (S.placing && !S.placing.drag) updatePlacing(e.clientX, e.clientY, e); });
    catchEl.addEventListener("click", e => { if (S.placing && !S.placing.drag) { const t = S.placing.target; if (t) { const id = S.placing.id; stopPlacing(); commitTarget(id, t); } else say("Elegí una zona válida del escenario.", true); } });
    catchEl.addEventListener("contextmenu", e => { e.preventDefault(); stopPlacing(); });
    catchEl.addEventListener("wheel", e => { e.preventDefault(); canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, clientX: e.clientX, clientY: e.clientY, bubbles: true, cancelable: true })); }, { passive: false });
    chipsEl.addEventListener("click", e => { const b = e.target.closest("[data-m]"); if (b && S.placing) { S.placing.mode = b.dataset.m; renderChips(); } if (e.target.closest("[data-cancel]")) stopPlacing(); });
  }
  function renderChips() {
    chipsEl.innerHTML = Object.entries(MODES).map(([k, v]) => `<button type="button" data-m="${k}" aria-pressed="${S.placing?.mode === k}">${v}</button>`).join("") + `<button type="button" data-cancel>Cancelar</button>`;
  }
  function startPlacing(id, drag) {
    if (!docOf()?.body || (!engine.episode && !imageMode.active)) { say("Abrí una ficha primero.", true); return false; }
    const doc = docOf(); S.placing = { id, mode: "auto", drag: Boolean(drag), cache: isStatic(doc) ? null : htmlCache(doc), target: null };
    const r = canvas.getBoundingClientRect();
    Object.assign(catchEl.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px", pointerEvents: drag ? "none" : "auto" });
    const it = itemOf(id); ghostEl.src = thumbURL(it); ghostEl.style.display = "none";
    layer.dataset.on = "1"; renderChips(); chipsEl.style.left = r.left + r.width / 2 + "px"; chipsEl.style.top = r.top + 8 + "px"; chipsEl.style.display = drag ? "none" : "flex";
    hintEl.style.left = r.left + r.width / 2 + "px"; hintEl.style.top = r.bottom - 34 + "px";
    hintEl.textContent = drag ? "Soltá sobre la sección · Shift reemplaza · Ctrl inserta · Alt flota" : "Hacé clic sobre la sección · Esc cancela"; hintEl.style.display = "block";
    return true;
  }
  function stopPlacing() {
    S.placing = null; S.swapFor = null; delete layer.dataset.on; zoneEl.style.display = "none"; ghostEl.style.display = "none"; chipsEl.style.display = "none"; hintEl.style.display = "none"; catchEl.style.pointerEvents = "none";
    document.querySelector(".cro-th[data-armed]")?.removeAttribute("data-armed");
  }
  function updatePlacing(cx, cy, e) {
    const P = S.placing; if (!P) return;
    let mode = P.mode; if (e && P.drag) mode = e.altKey ? "float" : e.shiftKey ? "replace" : (e.ctrlKey || e.metaKey) ? "insert" : "auto";
    const t = pick(cx, cy, mode, itemOf(P.id), P.cache); P.target = t;
    const z = zoneEl.style;
    if (!t) { z.display = "none"; return; }
    z.display = "block"; zoneEl.dataset.k = t.kind; zoneEl.dataset.prot = t.prot ? "1" : "";
    if (t.kind === "insert") Object.assign(z, { left: t.line.x + "px", top: t.line.y - 2 + "px", width: t.line.w + "px", height: "4px" });
    else if (t.kind === "replace") Object.assign(z, { left: t.box.x + "px", top: t.box.y + "px", width: t.box.w + "px", height: t.box.h + "px" });
    else Object.assign(z, { left: cx - 60 + "px", top: cy - 30 + "px", width: "120px", height: "60px" });
    zoneEl.dataset.label = t.prot ? "Zona de compra protegida" : t.kind === "insert" ? "Insertar aquí" : t.kind === "replace" ? (t.detected ? "Reemplazar región (detección por imagen)" : "Reemplazar región") : "Referencia flotante";
    if (P.drag) Object.assign(ghostEl.style, { display: "block", left: cx + 14 + "px", top: cy + 10 + "px" });
  }
  function drawSel() { if (S.iv) kickLoop();
    if (!selEl) return;
    const doc = docOf(), iv = curIv(), blk = iv && doc?.querySelector(`[data-aura-cro="${iv.id}"]`);
    if (!blk || iv.adj.vis === false) { selEl.style.display = "none"; return; }
    const g = geom(), r = blk.getBoundingClientRect();
    Object.assign(selEl.style, { display: "block", left: g.ir.left + r.left * g.s + "px", top: g.ir.top + r.top * g.s + "px", width: r.width * g.s + "px", height: r.height * g.s + "px" });
  }
  /* el bucle solo corre mientras haya una intervención seleccionada (en reposo no consume cuadros) */
  let looping = false;
  function kickLoop() { if (looping || SLAVE) return; looping = true; const loop = () => { if (!S.iv) { looping = false; drawSel(); return; } drawSel(); requestAnimationFrame(loop); }; requestAnimationFrame(loop); }

  /* ───────────── interfaz de la biblioteca ───────────── */
  let sec;
  const catName = id => S.cats.find(c => c.id === id)?.name || "Sin categoría";
  const thumbCard = it => `<div class="cro-th" role="button" tabindex="0" data-id="${it.id}" aria-label="Plantilla ${esc(it.name)}" ${S.sel === it.id ? "data-sel" : ""}>
    <img src="${thumbURL(it)}" alt="" draggable="false" loading="lazy"><span class="cro-nm">${esc(it.name)}</span>
    <button type="button" class="cro-fav" data-act="tfav" aria-label="Favorito" aria-pressed="${it.fav}">★</button><button type="button" class="cro-more" data-act="tedit" aria-label="Editar plantilla">⋯</button></div>`;
  function filtered() {
    const v = S.view; let list = S.items.slice();
    if (v.q) { const q = v.q.toLowerCase(); list = list.filter(i => i.name.toLowerCase().includes(q) || i.tags.some(t => t.toLowerCase().includes(q)) || catName(i.cat).toLowerCase().includes(q)); }
    else if (v.fav) list = list.filter(i => i.fav);
    else if (v.recent) list = list.filter(i => i.used).sort((a, b) => b.used - a.used).slice(0, 24);
    else if (v.cat) list = list.filter(i => (i.cat || "") === (v.cat === "none" ? "" : v.cat) || (v.cat === "none" && !itemOfCat(i)));
    return v.recent && !v.q ? list : list.sort((a, b) => b.ts - a.ts);
  }
  const itemOfCat = i => S.cats.some(c => c.id === i.cat);
  function renderLib() {
    if (!sec) return;
    const body = sec.querySelector("#cro-body"), v = S.view;
    sec.style.setProperty("--cro-th", S.set.th + "px");
    sec.querySelector('[data-act="fav"]').setAttribute("aria-pressed", String(v.fav)); sec.querySelector('[data-act="recent"]').setAttribute("aria-pressed", String(v.recent));
    sec.querySelector("#cro-th").value = S.set.th;
    const assign = sec.querySelector("#cro-assign");
    if (S.lastBatch.length) { assign.hidden = false; assign.innerHTML = `<small>Asignar ${S.lastBatch.length} imagen${S.lastBatch.length > 1 ? "es" : ""} a:</small>` + S.cats.map(c => `<button type="button" data-act="assign" data-c="${c.id}">${esc(c.name)}</button>`).join(""); } else assign.hidden = true;
    const bk = sec.querySelector("#cro-backup"), days = S.set.lastBackup ? Math.floor((Date.now() - S.set.lastBackup) / 864e5) : null;
    bk.textContent = !S.items.length ? "Respaldo: sin plantillas todavía" : days == null ? "Respaldo: nunca exportado — exportá una copia" : "Respaldo: hace " + (days ? days + " d" : "menos de 1 d");
    bk.dataset.warn = S.items.length && (days == null || days > 7) ? "1" : "";
    const listView = v.q || v.fav || v.recent || v.cat;
    if (!listView) {
      const un = S.items.filter(i => !itemOfCat(i)).length;
      body.innerHTML = `<div class="cro-cats">` + S.cats.map(c => { const n = S.items.filter(i => i.cat === c.id).length, cov = catCover(c);
        return `<button type="button" class="cro-cat" data-act="cat" data-c="${c.id}">${cov ? `<img src="${cov}" alt="" draggable="false" loading="lazy">` : `<span class="cro-nocov">Sin portada</span>`}<span class="cro-catname">${esc(c.name)}</span><b>${n}</b></button>`; }).join("")
        + (un ? `<button type="button" class="cro-cat" data-act="cat" data-c="none"><span class="cro-nocov">Sin portada</span><span class="cro-catname">Sin categoría</span><b>${un}</b></button>` : "")
        + `<button type="button" class="cro-cat cro-add" data-act="newcat">＋ Categoría</button></div>`;
      return;
    }
    const list = filtered(), cat = S.cats.find(c => c.id === v.cat);
    let head = `<div class="cro-head"><button type="button" data-act="back">← Categorías</button>`;
    if (cat) head += S.edit === "rename" ? `<input id="cro-rn" value="${esc(cat.name)}" aria-label="Nombre de la categoría">` : `<strong>${esc(cat.name)}</strong>`;
    else head += `<strong>${v.q ? "Resultados" : v.fav ? "Favoritos" : v.recent ? "Recientes" : "Sin categoría"}</strong>`;
    if (cat) head += `<span class="cro-ch"><button type="button" data-act="rename" title="Renombrar">✎</button><button type="button" data-act="cover" title="Portada">🖼</button><button type="button" data-act="catleft" title="Mover antes">◀</button><button type="button" data-act="catright" title="Mover después">▶</button><button type="button" data-act="catdel" title="Eliminar categoría">${S.edit === "del" ? "¿Seguro?" : "🗑"}</button></span>`;
    head += `</div>`;
    let extra = "";
    if (S.edit === "cover" && cat) extra = `<div class="cro-pop"><small>Portada: elegí una plantilla de esta categoría o subí una imagen</small><div class="cro-covpick">${S.items.filter(i => i.cat === cat.id).map(i => `<button type="button" data-act="setcover" data-id="${i.id}"><img src="${thumbURL(i)}" alt="${esc(i.name)}"></button>`).join("") || "<em>Sin plantillas todavía</em>"}</div><div class="cro-row"><button type="button" data-act="covfile">Subir imagen…</button><button type="button" data-act="covclear">Quitar portada propia</button></div></div>`;
    if (typeof S.edit === "string" && S.edit.startsWith("item:")) {
      const it = itemOf(S.edit.slice(5));
      if (it) extra = `<div class="cro-pop"><label>Nombre <input data-f="name" value="${esc(it.name)}"></label><label>Etiquetas <input data-f="tags" value="${esc(it.tags.join(", "))}" placeholder="separadas por coma"></label>
        <label>Categoría <select data-f="cat">${S.cats.map(c => `<option value="${c.id}" ${c.id === it.cat ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <small>${it.w}×${it.h} px · ${(it.size / 1048576).toFixed(2)} MB${it.w >= 3840 || it.h >= 2160 ? " · resolución 4K real" : ""}</small>
        <div class="cro-row"><button type="button" data-act="prev" data-id="${it.id}">Previsualizar</button><button type="button" data-act="ascover" data-id="${it.id}">Usar como portada</button><button type="button" data-act="itdel" data-id="${it.id}">${S.edit2 === it.id ? "¿Eliminar de la biblioteca?" : "Eliminar"}</button><button type="button" data-act="closeedit">Listo</button></div></div>`;
    }
    body.innerHTML = head + extra + `<div class="cro-grid">${list.map(thumbCard).join("") || `<p class="cro-empty">Arrastrá imágenes acá, pegalas con Ctrl+V o usá «＋ Imagen».</p>`}</div>`;
  }
  const f2 = n => n.toFixed(0);
  function renderIvs() {
    if (!sec) return;
    const box = sec.querySelector("#cro-ivs"), iv = curIv();
    const rows = S.ivs.map(v => { const it = itemOf(v.item); return `<div class="cro-iv" data-id="${v.id}" ${v.id === S.iv ? "data-sel" : ""}><button type="button" class="cro-ivsel" data-act="ivsel" data-id="${v.id}">${it ? `<img src="${thumbURL(it)}" alt="">` : ""}<span>${esc(it?.name || "(plantilla eliminada)")}<small>${{ replace: "Reemplaza región", insert: "Sección insertada", float: "Flotante" }[modeOf(v)]}${v.lost ? " · ⚠ ancla no encontrada" : ""}</small></span></button><button type="button" data-act="ivvis" data-id="${v.id}" aria-pressed="${v.adj.vis !== false}" title="Visibilidad">👁</button><button type="button" data-act="ivdel" data-id="${v.id}" title="Quitar de la ficha">✕</button></div>`; }).join("");
    let adj = "";
    if (iv) {
      const b = iv.adj, mode = modeOf(iv), sl = (k, label, min, max, unit = "") => `<label class="cro-sl">${label}<output>${b[k]}${unit}</output><input type="range" data-adj="${k}" min="${min}" max="${max}" value="${b[k]}"></label>`;
      adj = `<div class="cro-adj"><div class="cro-row"><button type="button" data-act="auto">Ajustar automáticamente</button><button type="button" data-act="center">Centrar</button><button type="button" data-act="ratio">Restaurar proporción</button>${mode === "replace" ? `<button type="button" data-act="fitregion">Alto = región</button>` : ""}<button type="button" data-act="swap">${S.swapFor ? "Elegí otra plantilla…" : "Reemplazar plantilla"}</button></div>
        ${sl("w", "Ancho", 10, mode === "float" ? 100 : 100, "%")}${sl("h", "Alto (0 = auto)", 0, 2400, " px")}${sl("scale", "Escala", 30, 200, "%")}${sl("mt", "Margen superior", 0, 200, " px")}${sl("mb", "Margen inferior", 0, 200, " px")}${sl("dx", "Posición horizontal", -400, 400, " px")}${sl("dy", "Posición vertical", -400, 400, " px")}
        <div class="cro-row"><label>Modalidad <select data-adj="mode"><option value="insert" ${mode === "insert" ? "selected" : ""}>B · Insertar sección</option><option value="replace" ${mode === "replace" ? "selected" : ""}>A · Reemplazar región</option><option value="float" ${mode === "float" ? "selected" : ""}>C · Flotante</option></select></label>
        <label>Alineación <select data-adj="align">${["left", "center", "right"].map(a => `<option value="${a}" ${b.align === a ? "selected" : ""}>${{ left: "Izquierda", center: "Centro", right: "Derecha" }[a]}</option>`).join("")}</select></label>
        <label>Ajuste <select data-adj="fit"><option value="contain" ${b.fit === "contain" ? "selected" : ""}>Contener</option><option value="cover" ${b.fit === "cover" ? "selected" : ""}>Cubrir</option></select></label>
        <label>Fondo <input type="color" data-adj="bg" value="${b.bg || "#ffffff"}"><button type="button" data-act="bgclear">sin</button></label></div>
        <div class="cro-row"><label>Etiqueta <select data-adj="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${iv.kind === k ? "selected" : ""}>${v}</option>`).join("")}</select></label><label class="cro-ck"><input type="checkbox" data-adj="tag" ${iv.tag ? "checked" : ""}> Mostrar etiqueta en la salida</label></div></div>`;
    }
    box.innerHTML = `<div class="cro-ivh"><strong>En esta ficha</strong><span><button type="button" data-act="undo" ${S.hist.length ? "" : "disabled"}>↶ Deshacer</button><button type="button" data-act="redo" ${S.redo.length ? "" : "disabled"}>↷ Rehacer</button></span></div>${rows || `<p class="cro-empty">Sin intervenciones. La ficha original está intacta.</p>`}${S.ivs.length ? `<button type="button" class="cro-restore" data-act="restore">Restaurar ficha original</button>` : ""}${adj}`;
  }
  function preview(id) {
    const it = itemOf(id); if (!it) return;
    const o = h("div", { class: "cro-prev cro-private" }, `<div><img src="${origURL(it)}" alt="${esc(it.name)}"><p><strong>${esc(it.name)}</strong> · ${it.w}×${it.h} px · ${(it.size / 1048576).toFixed(2)} MB ${it.w >= 3840 || it.h >= 2160 ? "· 4K real" : ""}<br><small>Se usa el original sin recomprimir; no se amplía artificialmente.</small></p><div class="cro-row"><button type="button" data-p="ins">Insertar en posición sugerida</button><button type="button" data-p="x">Cerrar</button></div></div>`);
    o.addEventListener("click", e => { if (e.target === o || e.target.dataset.p === "x") o.remove(); else if (e.target.dataset.p === "ins") { o.remove(); insertSuggested(id); } });
    studio.append(o);
  }

  function buildUI() {
    const panel = stagePro.panel; if (!panel) return;
    sec = h("section", { id: "cro-lib", class: "cro-lib cro-private", "aria-label": "Biblioteca CRO" }, `
      <header><strong>BIBLIOTECA CRO</strong><span class="cro-tools"><button type="button" data-act="import" title="Importar imágenes (también Ctrl+V o arrastrar)">＋ Imagen</button><button type="button" data-act="menu" aria-label="Más opciones" aria-expanded="false">⋯</button></span></header>
      <div class="cro-menu" id="cro-menu" hidden>
        <button type="button" data-act="export">Exportar biblioteca (.json)</button><button type="button" data-act="importlib">Importar biblioteca…</button>
        <label>Transición <select id="cro-anim"><option value="fade">Breve</option><option value="instant">Instantánea</option></select></label>
        <label>Etiqueta por defecto <select id="cro-kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
        <label class="cro-ck"><input type="checkbox" id="cro-showtag"> Mostrar etiqueta en la salida</label>
        <small id="cro-persist"></small></div>
      <div class="cro-bar"><input id="cro-q" type="search" placeholder="Buscar por nombre o etiqueta" aria-label="Buscar plantillas"><button type="button" data-act="fav" aria-pressed="false" title="Favoritos">★</button><button type="button" data-act="recent" aria-pressed="false" title="Recientes">🕘</button><input id="cro-th" type="range" min="64" max="180" value="96" aria-label="Tamaño de miniaturas"></div>
      <div id="cro-assign" class="cro-assign" hidden></div><div id="cro-body"></div>
      <div id="cro-msg" role="status" aria-live="polite"></div><small id="cro-backup" class="cro-backup"></small>
      <div id="cro-ivs" class="cro-ivs"></div>
      <input type="file" id="cro-file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" multiple hidden><input type="file" id="cro-libfile" accept=".json,application/json" hidden><input type="file" id="cro-covfile" accept="image/png,image/jpeg,image/webp" hidden>`);
    const lastCard = [...panel.querySelectorAll(":scope > details.pro-sec")].pop(); (lastCard || panel.querySelector(".pro-head")).after(sec);
    sec.querySelector("#cro-anim").value = S.set.anim; sec.querySelector("#cro-kind").value = S.set.kind; sec.querySelector("#cro-showtag").checked = S.set.showTag;
    navigator.storage?.persisted?.().then(p => { sec.querySelector("#cro-persist").textContent = p ? "Almacenamiento persistente: activo" : "Almacenamiento persistente: no garantizado — exportá respaldos"; }).catch(() => {});
    sec.addEventListener("click", onClick); sec.addEventListener("input", onInput); sec.addEventListener("change", onInput);
    sec.addEventListener("keydown", e => {
      const th = e.target.closest?.(".cro-th");
      if (th && (e.key === "Enter")) { e.preventDefault(); insertSuggested(th.dataset.id); }
      if (th && e.key === " ") { e.preventDefault(); preview(th.dataset.id); }
      if (e.key === "Enter" && e.target.id === "cro-rn") renameCat(e.target.value);
      if (e.key === "Escape") { S.edit = null; stopPlacing(); renderLib(); }
    });
    sec.addEventListener("pointerdown", onThumbDown);
    for (const ev of ["dragenter", "dragover"]) sec.addEventListener(ev, e => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); sec.dataset.drop = "1"; } });
    sec.addEventListener("dragleave", () => { delete sec.dataset.drop; });
    // tarjetas plegables del panel: estado persistente
    const KEY = "aura-pro-cards", st = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })();
    for (const d of panel.querySelectorAll("details[data-card]")) { if (d.dataset.card in st) d.open = st[d.dataset.card]; d.addEventListener("toggle", () => { st[d.dataset.card] = d.open; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* sin almacenamiento */ } }); }
    renderLib(); renderIvs();
  }

  /* arrastre de miniaturas hacia el escenario */
  function onThumbDown(e) {
    const th = e.target.closest(".cro-th"); if (!th || e.target.closest("button") || e.button !== 0) return;
    const id = th.dataset.id, sx = e.clientX, sy = e.clientY; let drag = false;
    try { th.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
    const mv = ev => {
      if (!drag && Math.hypot(ev.clientX - sx, ev.clientY - sy) > 6) { stopPlacing(); if (!startPlacing(id, true)) { cleanup(); return; } drag = true; th.dataset.drag = "1"; }
      if (drag) updatePlacing(ev.clientX, ev.clientY, ev);
    };
    const up = ev => {
      cleanup();
      if (drag) { const P = S.placing, t = P?.target, r = canvas.getBoundingClientRect(), inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; stopPlacing(); delete th.dataset.drag; if (inside && t) commitTarget(id, t); else if (inside) say("Soltá sobre una zona válida de la ficha.", true); return; }
      if (S.swapFor) { const iv = S.ivs.find(v => v.id === S.swapFor); S.swapFor = null; if (iv) mutate(() => { iv.item = id; }); return; }
      const now = Date.now(), dbl = S.lastTap && S.lastTap[0] === id && now - S.lastTap[1] < 380; S.lastTap = [id, now];
      S.sel = id; for (const n of sec.querySelectorAll(".cro-th[data-sel]")) n.removeAttribute("data-sel"); th.setAttribute("data-sel", "");
      if (dbl) { stopPlacing(); insertSuggested(id); return; }
      if (S.placing?.id === id && !S.placing.drag) { stopPlacing(); return; }
      stopPlacing(); if (startPlacing(id, false)) th.setAttribute("data-armed", "");
    };
    const cleanup = () => { th.removeEventListener("pointermove", mv); th.removeEventListener("pointerup", up); th.removeEventListener("pointercancel", up); };
    th.addEventListener("pointermove", mv); th.addEventListener("pointerup", up); th.addEventListener("pointercancel", () => { cleanup(); stopPlacing(); });
  }

  async function renameCat(name) {
    const c = S.cats.find(x => x.id === S.view.cat); S.edit = null; if (!c) return;
    name = name.trim(); if (name) { c.name = name; await DB.put("cats", c).catch(e => dbFail(e, "la categoría")); }
    renderLib();
  }
  async function moveCat(dir) {
    const i = S.cats.findIndex(c => c.id === S.view.cat), j = i + dir; if (i < 0 || j < 0 || j >= S.cats.length) return;
    [S.cats[i], S.cats[j]] = [S.cats[j], S.cats[i]]; S.cats.forEach((c, k) => { c.order = k; });
    await DB.putMany("cats", S.cats).catch(e => dbFail(e, "el orden")); renderLib();
  }

  async function onClick(e) {
    const b = e.target.closest("[data-act]"), act = b?.dataset.act; if (!act) return;
    const id = b.dataset.id, v = S.view;
    switch (act) {
      case "import": sec.querySelector("#cro-file").click(); break;
      case "menu": { const m = sec.querySelector("#cro-menu"); m.hidden = !m.hidden; b.setAttribute("aria-expanded", String(!m.hidden)); break; }
      case "fav": v.fav = !v.fav; v.recent = false; renderLib(); break;
      case "recent": v.recent = !v.recent; v.fav = false; renderLib(); break;
      case "cat": v.cat = b.dataset.c; v.q = ""; sec.querySelector("#cro-q").value = ""; S.edit = null; renderLib(); break;
      case "back": S.view = { m: "cats", cat: null, q: "", fav: false, recent: false }; sec.querySelector("#cro-q").value = ""; S.edit = null; renderLib(); break;
      case "newcat": { const c = { id: uid("c-"), name: "Nueva categoría", order: S.cats.length }; S.cats.push(c); await DB.put("cats", c).catch(x => dbFail(x, "la categoría")); v.cat = c.id; S.edit = "rename"; renderLib(); sec.querySelector("#cro-rn")?.select(); break; }
      case "rename": S.edit = S.edit === "rename" ? null : "rename"; renderLib(); sec.querySelector("#cro-rn")?.select(); break;
      case "cover": S.edit = S.edit === "cover" ? null : "cover"; renderLib(); break;
      case "catleft": moveCat(-1); break;
      case "catright": moveCat(1); break;
      case "catdel": if (S.edit !== "del") { S.edit = "del"; renderLib(); break; }
        { const c = S.cats.find(x => x.id === v.cat); if (c) { const mv = S.items.filter(i => i.cat === c.id); for (const i of mv) i.cat = ""; await DB.putMany("items", mv).catch(x => dbFail(x, "las plantillas")); await DB.del("cats", c.id); S.cats = S.cats.filter(x => x.id !== c.id); say(`Categoría eliminada. ${mv.length} plantilla(s) conservadas en «Sin categoría».`); }
          S.edit = null; S.view = { m: "cats", cat: null, q: "", fav: false, recent: false }; renderLib(); } break;
      case "setcover": { const c = S.cats.find(x => x.id === v.cat); c.coverItem = id; delete c.coverBlob; await DB.put("cats", c).catch(x => dbFail(x, "la portada")); S.edit = null; renderLib(); break; }
      case "ascover": { const it = itemOf(id), c = S.cats.find(x => x.id === it.cat); if (c) { c.coverItem = id; delete c.coverBlob; await DB.put("cats", c).catch(x => dbFail(x, "la portada")); say("Portada de la categoría actualizada."); } break; }
      case "covfile": sec.querySelector("#cro-covfile").click(); break;
      case "covclear": { const c = S.cats.find(x => x.id === v.cat); delete c.coverBlob; delete c.coverItem; await DB.put("cats", c); S.edit = null; renderLib(); break; }
      case "tfav": { const it = itemOf(b.closest(".cro-th").dataset.id); it.fav = !it.fav; await DB.put("items", it).catch(x => dbFail(x, "el favorito")); renderLib(); break; }
      case "tedit": { const tid = b.closest(".cro-th").dataset.id; S.edit = S.edit === "item:" + tid ? null : "item:" + tid; S.edit2 = null; renderLib(); break; }
      case "closeedit": S.edit = null; renderLib(); break;
      case "prev": preview(id); break;
      case "itdel": if (S.edit2 !== id) { S.edit2 = id; renderLib(); break; }
        { const it = itemOf(id); await DB.del("items", id); S.items = S.items.filter(i => i.id !== id); S.urls.delete("o" + id); S.urls.delete("t" + id); S.edit = S.edit2 = null; say(`«${it?.name}» eliminada de la biblioteca (las intervenciones que la usaban muestran aviso).`); apply(); renderLib(); renderIvs(); } break;
      case "assign": { const c = b.dataset.c, moved = S.items.filter(i => S.lastBatch.includes(i.id)); for (const i of moved) i.cat = c; await DB.putMany("items", moved).catch(x => dbFail(x, "la categoría")); say(`${moved.length} imagen(es) asignadas a «${catName(c)}».`); S.lastBatch = []; renderLib(); break; }
      case "export": exportLib(); break;
      case "importlib": sec.querySelector("#cro-libfile").click(); break;
      case "ivsel": selectIv(id); break;
      case "ivvis": { const iv = S.ivs.find(x => x.id === id); mutate(() => { iv.adj.vis = iv.adj.vis === false; }); break; }
      case "ivdel": removeIv(id); break;
      case "undo": undo(); break;
      case "redo": redo(); break;
      case "restore": mutate(() => { S.ivs = []; }); S.iv = null; drawSel(); say("Ficha original restaurada. La biblioteca no cambió."); break;
      case "auto": { const iv = curIv(); mutate(() => { const w = iv.a.t === "f" ? 60 : 100; Object.assign(iv.adj, { w, h: 0, mt: 0, mb: 0, dx: 0, dy: 0, scale: 100, align: "center", fit: "contain" }); }); break; }
      case "center": { const iv = curIv(); mutate(() => { iv.adj.align = "center"; iv.adj.dx = 0; if (iv.a.t === "f") { iv.a.x = (100 - iv.adj.w * iv.adj.scale / 100) / 2; } }); break; }
      case "ratio": { const iv = curIv(); mutate(() => { iv.adj.h = 0; iv.adj.scale = 100; }); break; }
      case "fitregion": { const iv = curIv(), hh = regionHeight(iv); if (hh) mutate(() => { iv.adj.h = hh; }); break; }
      case "swap": S.swapFor = S.swapFor ? null : S.iv; say(S.swapFor ? "Tocá otra plantilla de la biblioteca para reemplazarla." : ""); renderIvs(); break;
      case "bgclear": { const iv = curIv(); mutate(() => { iv.adj.bg = ""; }); break; }
    }
  }
  function onInput(e) {
    const t = e.target;
    if (t.id === "cro-q") { if (e.type === "change") return; S.view.q = t.value; S.view.fav = S.view.recent = false; renderLib(); sec.querySelector("#cro-q").focus(); return; }
    if (t.id === "cro-th") { S.set.th = +t.value; sec.style.setProperty("--cro-th", S.set.th + "px"); saveSettings(); return; }
    if (t.id === "cro-anim") { S.set.anim = t.value; saveSettings(); return; }
    if (t.id === "cro-kind") { S.set.kind = t.value; saveSettings(); return; }
    if (t.id === "cro-showtag") { S.set.showTag = t.checked; saveSettings(); return; }
    if (t.id === "cro-file" && e.type === "change") { addFiles(t.files, S.view.cat && S.view.cat !== "none" ? S.view.cat : "c-referencias-generales"); t.value = ""; return; }
    if (t.id === "cro-libfile" && e.type === "change") { importLib(t.files[0]); t.value = ""; return; }
    if (t.id === "cro-covfile" && e.type === "change") { setCoverFile(t.files[0]); t.value = ""; return; }
    if (t.dataset.f && S.edit?.startsWith("item:")) {
      const it = itemOf(S.edit.slice(5)); if (!it) return;
      if (t.dataset.f === "name") it.name = t.value; else if (t.dataset.f === "tags") it.tags = t.value.split(",").map(x => x.trim()).filter(Boolean); else if (t.dataset.f === "cat") it.cat = t.value;
      if (e.type === "change") DB.put("items", it).catch(x => dbFail(x, "los cambios")).then(() => { if (t.dataset.f === "cat") { S.view.cat = it.cat; S.edit = "item:" + it.id; renderLib(); } });
      return;
    }
    const k = t.dataset.adj; if (!k) return; const iv = curIv(); if (!iv) return;
    if (k === "mode") { changeMode(iv, t.value); return; }
    const live = t.type === "range" || t.type === "color";
    mutate(() => {
      if (t.type === "range") iv.adj[k] = +t.value; else if (k === "tag") iv.tag = t.checked; else if (k === "kind") iv.kind = t.value; else iv.adj[k] = t.value;
    }, live ? "adj-" + k : "", live && e.type === "input");
    if (t.type === "range") { const o = t.parentElement.querySelector("output"); if (o) o.textContent = t.value + (o.textContent.replace(/^-?[\d.]+/, "")); }
    if (e.type === "change") renderIvs();
    drawSel();
  }
  async function setCoverFile(file) {
    const c = S.cats.find(x => x.id === S.view.cat); if (!file || !c || !OK_TYPES.test(file.type)) return;
    try { const m = await makeThumb(file); c.coverBlob = m.thumb; c.coverTs = Date.now(); delete c.coverItem; await loadCover(c); await DB.put("cats", c); S.edit = null; renderLib(); say("Portada actualizada."); } catch (e) { dbFail(e, "la portada"); }
  }

  /* ───────────── exportación / importación de la biblioteca completa ───────────── */
  const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  const unb64 = (s, type) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  async function exportLib() {
    try {
      const parts = ['{"format":"AURA_CRO_LIBRARY","version":1,"exported":' + Date.now() + ',"settings":' + JSON.stringify(S.set) + ',"cats":['];
      for (let i = 0; i < S.cats.length; i++) { const c = { ...S.cats[i] }; if (c.coverBlob) { c.coverB64 = await b64(c.coverBlob); c.coverType = c.coverBlob.type; } delete c.coverBlob; parts.push((i ? "," : "") + JSON.stringify(c)); }
      parts.push('],"items":[');
      for (let i = 0; i < S.items.length; i++) { const { blob, thumb, ...m } = S.items[i]; parts.push((i ? "," : "") + JSON.stringify({ ...m, b64: await b64(blob) })); }
      parts.push("]}");
      const out = new Blob(parts, { type: "application/json" }), a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(out), download: "aura-biblioteca-cro-" + new Date().toISOString().slice(0, 10) + ".json" });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      S.set.lastBackup = Date.now(); saveSettings(); renderLib(); say(`Biblioteca exportada: ${S.items.length} plantillas, ${S.cats.length} categorías (${(out.size / 1048576).toFixed(1)} MB).`);
    } catch (e) { say("No se pudo exportar: " + (e?.message || e), true); }
  }
  async function importLib(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.format !== "AURA_CRO_LIBRARY") throw new Error("no es una biblioteca AURA CRO");
      let added = 0, skipped = 0, failed = 0;
      for (const c of data.cats || []) { if (!S.cats.some(x => x.id === c.id)) { if (c.coverB64) { c.coverBlob = unb64(c.coverB64, c.coverType || "image/webp"); c.coverTs = Date.now(); await loadCover(c); } delete c.coverB64; delete c.coverType; c.order = S.cats.length; S.cats.push(c); await DB.put("cats", c); } }
      for (const m of data.items || []) {
        if (itemOf(m.id)) { skipped++; continue; }
        try { const blob = unb64(m.b64, m.type), t = await makeThumb(blob); delete m.b64; const it = { ...m, blob, thumb: t.thumb, w: t.w, h: t.h }; await DB.put("items", it); S.items.push(it); await loadThumb(it); added++; }
        catch (e) { failed++; if (e?.name === "QuotaExceededError") { dbFail(e, "una plantilla"); break; } }
      }
      if (data.settings) { for (const k of ["th", "anim", "kind", "showTag"]) if (k in data.settings) S.set[k] = data.settings[k]; saveSettings(); }
      renderLib(); say(`Biblioteca importada: ${added} nuevas, ${skipped} ya existían${failed ? `, ${failed} con error` : ""}.`, Boolean(failed));
    } catch (e) { say("No se pudo importar la biblioteca: " + (e?.message || e), true); }
  }

  /* ───────────── portapapeles, soltar archivos, teclado ───────────── */
  const inText = el => el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== "range" && el.type !== "checkbox" || el.isContentEditable);
  async function onPaste(e) {
    if (inText(e.target) || SLAVE) return;
    const files = [...(e.clipboardData?.files || [])].filter(f => OK_TYPES.test(f.type));
    if (files.length) { e.preventDefault(); await addFiles(files, S.view.cat && S.view.cat !== "none" ? S.view.cat : "c-referencias-generales"); return; }
    if (S.clip && itemOf(S.clip)) { e.preventDefault(); insertSuggested(S.clip); }
  }
  function onKey(e) {
    if (SLAVE) return;
    if (e.key === "Escape" && (S.placing || S.swapFor)) { e.stopPropagation(); stopPlacing(); document.querySelector(".cro-prev")?.remove(); renderIvs(); return; }
    if (e.key === "Escape" && document.querySelector(".cro-prev")) { document.querySelector(".cro-prev").remove(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || inText(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === "c" && !String(getSelection?.() || "").length) { const id = S.sel || curIv()?.item; if (id && itemOf(id)) { S.clip = id; say("Plantilla copiada: Ctrl+V la inserta en la ficha."); } }
    else if ((k === "z" || k === "y") && !pen.armed && (S.hist.length || S.redo.length)) { e.preventDefault(); e.stopPropagation(); (k === "y" || e.shiftKey) ? redo() : undo(); }
  }

  /* ───────────── arranque ───────────── */
  async function start() {
    try { await loadLibrary(); } catch (e) { if (!SLAVE) stagePro.note?.("La biblioteca CRO no pudo abrir su almacenamiento: " + (e?.message || e)); return; }
    if (!SLAVE) {
      buildLayer(); buildUI();
      document.addEventListener("paste", onPaste, true);
      window.addEventListener("keydown", onKey, true);
      for (const ev of ["dragover", "drop"]) document.addEventListener(ev, async e => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        const files = [...e.dataTransfer.files].filter(f => OK_TYPES.test(f.type)); if (!files.length) return;
        e.preventDefault(); if (ev === "dragover") return;
        delete sec.dataset.drop;
        const r = canvas.getBoundingClientRect(), onStage = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        const ids = await addFiles(files, S.view.cat && S.view.cat !== "none" ? S.view.cat : "c-referencias-generales");
        if (onStage && ids.length) { const doc = docOf(); const t = doc?.body ? pick(e.clientX, e.clientY, "auto", itemOf(ids[0]), isStatic(doc) ? null : htmlCache(doc)) : null; if (t) commitTarget(ids[0], t); }
      });
      studio.addEventListener("fullscreenchange", () => {});
      DB.put("kv", { ...S.set }, "settings").catch(() => {});
    } else bc?.postMessage({ t: "hello" });
    setInterval(() => { watchDoc(); const k = ctxKey(); if (k !== S.ctx) loadEpisode(); }, 400);
    window.auraCro = { state: S, pick, apply, addFiles, insertSuggested, commitTarget, exportLib, undo, redo, htmlCache, itemOf, geom };
    loadEpisode();
  }
  start();
})();
