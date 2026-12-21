"use strict";
/* AURA · Plan de intervención — modelo de datos ÚNICO (audit.json).
   UMD: lo cargan el Studio (global AuraPlan), el visor del cliente, el generador de PDF y las pruebas (Node, require).
   El visor y el PDF se arman SOLO desde un objeto normalizado por este módulo. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api; else root.AuraPlan = api;
})(typeof self !== "undefined" ? self : this, function () {
  const SCHEMA = 1, FORMAT = "AURA_PLAN";
  const CATS = {
    corregir: { name: "Corregir", color: "#e5383b" },
    optimizar: { name: "Optimizar", color: "#f77f00" },
    conservar: { name: "Conservar", color: "#2a9d5c" }
  };
  const PRIOS = { P0: "Bloqueo crítico", P1: "Obstáculo importante", P2: "Oportunidad por validar", P3: "Cosmético" };
  const EFFORTS = { bajo: "Esfuerzo bajo", medio: "Esfuerzo medio", alto: "Esfuerzo alto" };
  const EVID = { observado: "Observado", hipotesis: "Hipótesis" };
  const DISCLAIMER_ATTENTION = "Visualización ilustrativa de atención; no mide el comportamiento real de visitantes.";
  const CLOSING = "Este plan no modifica tu tienda. La implementación se cotiza aparte.";
  const num = (v, d = 0) => Number.isFinite(+v) ? +v : d;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const str = (v, n) => String(v ?? "").replace(/\u0000/g, "").slice(0, n);
  const oneOf = (v, map, d) => Object.prototype.hasOwnProperty.call(map, v) ? v : d;
  const safeUrl = v => { const s = str(v, 500).trim(); return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : ""; };
  const PRANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

  /* ---- marca ---- */
  function normalizeMark(m, i) {
    const cat = oneOf(m?.categoria, CATS, "corregir");
    const r = m?.rect ?? {};
    const mark = {
      id: str(m?.id ?? "m" + i, 30).replace(/[^\w-]/g, "") || "m" + i,
      n: Math.max(1, Math.round(num(m?.n, i + 1))),
      categoria: cat,
      prioridad: cat === "conservar" ? null : oneOf(m?.prioridad, PRIOS, "P2"),
      esfuerzo: oneOf(m?.esfuerzo, EFFORTS, "medio"),
      tramo: Math.max(0, Math.round(num(m?.tramo, 0))),
      rect: { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) },
      titulo: str(m?.titulo, 160).trim(),
      ve: str(m?.ve, 1200).trim(),
      porque: str(m?.porque, 1200).trim(),
      hacer: str(m?.hacer, 1200).trim(),
      texto: str(m?.texto, 1500).trim(),
      medir: str(m?.medir, 400).trim(),
      evidencia: oneOf(m?.evidencia, EVID, "observado"),
      criterio: str(m?.criterio, 20).trim(),
      videoT: m?.videoT == null || m.videoT === "" ? null : Math.max(0, Math.round(num(m.videoT, 0)))
    };
    if (m?.sugerida) mark.sugerida = true;
    if (m?.recortada) mark.recortada = true;
    return mark;
  }
  function normalize(raw) {
    const plan = {
      format: FORMAT, schema: SCHEMA, id: str(raw?.id, 60).replace(/[^\w-]/g, "") || "plan",
      fecha: str(raw?.fecha, 10) || new Date().toISOString().slice(0, 10), idioma: str(raw?.idioma, 8) || "es",
      tienda: str(raw?.tienda, 120), producto: str(raw?.producto, 160), url: str(raw?.url, 500), plataforma: str(raw?.plataforma, 30) || "otra",
      veredicto: str(raw?.veredicto, 600).trim(),
      principales: (Array.isArray(raw?.principales) ? raw.principales : []).map(v => str(v, 30)).filter(Boolean).slice(0, 3),
      video: safeUrl(raw?.video),
      imagenes: (Array.isArray(raw?.imagenes) ? raw.imagenes : []).slice(0, 80).map((t, i) => ({ orden: Math.round(num(t?.orden, i + 1)), archivo: str(t?.archivo, 200), ancho: num(t?.ancho), alto: num(t?.alto), y: num(t?.y) })),
      marcas: (Array.isArray(raw?.marcas) ? raw.marcas : []).slice(0, 200).map(normalizeMark)
    };
    return plan;
  }

  /* ---- orden y numeración (el número visible sigue el orden de prioridad) ---- */
  const effortRank = { bajo: 0, medio: 1, alto: 2 };
  function sorted(marcas) {
    const key = m => m.categoria === "conservar" ? 9 : PRANK[m.prioridad] ?? 2;
    return [...marcas].sort((a, b) => key(a) - key(b) || (num(a.orden, a.n) - num(b.orden, b.n)) || a.n - b.n);
  }
  /* Renumera de 1..N según prioridad (P0→P3) y deja las de conservar al final. Conserva el orden manual dentro de cada prioridad. */
  function order(plan) {
    const marcas = sorted(plan.marcas);
    marcas.forEach((m, i) => { m.n = i + 1; m.orden = i + 1; });
    plan.marcas = marcas;
    plan.principales = plan.principales.filter(id => marcas.some(m => m.id === id && m.categoria !== "conservar")).slice(0, 3);
    if (!plan.principales.length) plan.principales = marcas.filter(m => m.categoria === "corregir").slice(0, 3).map(m => m.id);
    return plan;
  }
  const counts = plan => ({ corregir: plan.marcas.filter(m => m.categoria === "corregir").length, optimizar: plan.marcas.filter(m => m.categoria === "optimizar").length, conservar: plan.marcas.filter(m => m.categoria === "conservar").length });
  const actionable = plan => plan.marcas.filter(m => m.categoria !== "conservar");

  /* ---- validación ---- */
  function validate(plan, ctx = {}) {
    const errors = [], warnings = [], add = (list, code, msg, id) => list.push({ code, msg, id: id ?? null });
    if (!plan.veredicto) add(errors, "veredicto", "Falta el veredicto (2 o 3 líneas).");
    if (!plan.marcas.length) add(errors, "sin-marcas", "No hay marcas.");
    let prev = 0;
    for (const m of plan.marcas) {
      const tag = `Marca ${m.n}`;
      if (!m.titulo) add(errors, "sin-titulo", `${tag}: falta el título.`, m.id);
      if (!m.hacer) add(errors, "sin-hacer", `${tag}: falta «qué hacer».`, m.id);
      if (m.categoria === "conservar" && m.prioridad) add(errors, "conservar-prioridad", `${tag}: una marca «conservar» no lleva prioridad de corrección.`, m.id);
      if (m.categoria !== "conservar" && !m.prioridad) add(errors, "sin-prioridad", `${tag}: falta la prioridad.`, m.id);
      if (m.n < prev) add(errors, "orden", `${tag}: el número no sigue el orden de prioridad.`, m.id);
      prev = m.n;
      if (m.rect.w <= 0 || m.rect.h <= 0) add(errors, "sin-area", `${tag}: no tiene un área marcada.`, m.id);
      const r = m.rect;
      if (r.x < -1e-6 || r.y < -1e-6 || r.x + r.w > 1 + 1e-6 || r.y + r.h > 1 + 1e-6) add(errors, "fuera-de-tramo", `${tag}: el área sale de su tramo.`, m.id);
      if (m.evidencia === "observado" && !m.ve) add(warnings, "sin-ve", `${tag}: sin «qué ve el comprador».`, m.id);
      if (m.categoria !== "conservar" && !m.porque) add(warnings, "sin-porque", `${tag}: sin «por qué cuesta ventas».`, m.id);
    }
    const n = actionable(plan).length;
    if (n < 3) add(warnings, "pocas", `Hay ${n} marcas de corregir/optimizar (lo recomendable es de 3 a 10).`);
    if (n > 10) add(warnings, "muchas", `Hay ${n} marcas de corregir/optimizar (lo recomendable es de 3 a 10; entre 5 y 8 se siente más premium).`);
    for (const id of ctx.imagesFailed ?? []) add(errors, "imagen", `La imagen ${id} no carga.`);
    if (ctx.checkedImages === false) add(warnings, "imagenes-sin-verificar", "Las imágenes todavía no se verificaron.");
    return { errors, warnings, ok: !errors.length };
  }

  /* ---- de coordenadas globales a tramos ----
     Autoría: rect global { x: fracción del ancho, y y h en unidades de ancho }. W = ancho CSS de la ficha. */
  function cuts(marcas, W, height, opts = {}) {
    const target = opts.tile ?? 1200, min = opts.min ?? 700, max = opts.max ?? 1700;
    const spans = marcas.map(m => [m.rect.y * W, (m.rect.y + m.rect.h) * W]).sort((a, b) => a[0] - b[0]);
    const inside = y => spans.some(([a, b]) => y > a + 1 && y < b - 1);
    const out = [0];
    while (height - out.at(-1) > max) {
      const start = out.at(-1);
      let best = null;
      for (let d = 0; d <= max - target; d += 8) {                  // busca el hueco más cercano al alto objetivo (primero hacia abajo, luego hacia arriba)
        for (const y of [start + target + d, start + target - d]) if (y - start >= min && y - start <= max && !inside(y)) { best = y; break; }
        if (best != null) break;
      }
      out.push(Math.round(best ?? start + target));
    }
    out.push(Math.ceil(height));
    return out;
  }
  /* tiles: [{src, y, h}] en px CSS. Devuelve el plan con rects relativos a su tramo. */
  function toTramos(plan, tiles, W) {
    const out = structuredClone(plan);
    out.imagenes = tiles.map((t, i) => ({ orden: i + 1, archivo: t.src, ancho: W, alto: t.h, y: t.y }));
    out.marcas = out.marcas.map(m => {
      const top = m.rect.y * W, hh = m.rect.h * W, mid = top + hh / 2;
      let i = tiles.findIndex(t => mid >= t.y && mid < t.y + t.h); if (i < 0) i = tiles.length - 1;
      const t = tiles[i], rel = { x: clamp(m.rect.x, 0, 1), y: (top - t.y) / t.h, w: m.rect.w, h: hh / t.h };
      const o = { ...m, tramo: i, rect: rel };
      if (rel.y < 0 || rel.y + rel.h > 1 || rel.x + rel.w > 1) { o.recortada = true; rel.y = clamp(rel.y, 0, 1); rel.h = Math.min(rel.h, 1 - rel.y); rel.w = Math.min(rel.w, 1 - rel.x); }
      return o;
    });
    return out;
  }
  /* y global (px) de una marca ya relativa al tramo. */
  const globalRect = (plan, m) => { const t = plan.imagenes[m.tramo]; return { x: m.rect.x, w: m.rect.w, y: t.y + m.rect.y * t.alto, h: m.rect.h * t.alto }; };

  /* ---- desde la herramienta de auditoría (items con .plan) ---- */
  const CAT_TO_AUDIT = { corregir: "error", optimizar: "improve", conservar: "ok" };
  const AUDIT_TO_CAT = { error: "corregir", improve: "optimizar", ok: "conservar", add: "optimizar", remove: "corregir" };
  const PRIO_TO_AUDIT = { P0: "alta", P1: "alta", P2: "media", P3: "baja" };
  function fromAudit(audit, meta = {}) {
    const marcas = (audit.items ?? []).filter(i => !i.hidden && i.plan && !i.plan.borrador).map((i, k) => {
      const p = i.plan, b = { x: Math.min(i.x, i.x + i.w), y: Math.min(i.y, i.y + i.h), w: Math.abs(i.w), h: Math.abs(i.h) };
      const categoria = oneOf(p.categoria, CATS, AUDIT_TO_CAT[i.cat] ?? "optimizar");
      return { id: i.id, n: k + 1, orden: num(p.orden, k + 1), categoria, prioridad: p.prioridad, esfuerzo: p.esfuerzo, rect: b, titulo: i.title || p.titulo, ve: p.ve, porque: p.porque, hacer: p.hacer, texto: p.texto, medir: p.medir, evidencia: p.evidencia, criterio: p.criterio, videoT: p.videoT, sugerida: p.sugerida };
    });
    return order(normalize({ ...meta, marcas }));
  }

  /* ---- biblioteca de hallazgos habituales (criterios reales del método: cubos C00–C06) ---- */
  const LIBRARY = [
    { clave: "propuesta-valor", criterio: "C01-01", titulo: "Aclarar la propuesta de valor en el primer pantallazo", cat: "corregir", prio: "P0", esfuerzo: "bajo", porque: "Si el comprador no entiende en segundos qué obtiene y por qué esta opción, se va a comparar y la decisión se posterga.", hacer: "Reescribir el título y el subtítulo para nombrar el resultado, para quién es y qué lo diferencia. Una sola promesa." },
    { clave: "beneficio-mecanismo", criterio: "C01-03", titulo: "Pasar de características a beneficio + mecanismo + prueba", cat: "optimizar", prio: "P1", esfuerzo: "medio", porque: "Una lista de características obliga al comprador a deducir el beneficio; quien no lo deduce, no lo valora.", hacer: "Para cada característica clave: qué logra la persona, cómo funciona y una prueba concreta (dato, foto, demostración)." },
    { clave: "objecion-principal", criterio: "C01-05", titulo: "Responder la objeción principal antes del botón de compra", cat: "corregir", prio: "P0", esfuerzo: "medio", porque: "La duda sin respuesta es la causa más común de abandono en alta consideración: el comprador no pregunta, se va.", hacer: "Identificar la objeción dominante y responderla en la zona de compra, con evidencia (garantía, prueba, comparación honesta)." },
    { clave: "copy-especifico", criterio: "C01-08", titulo: "Sustituir frases genéricas por afirmaciones específicas", cat: "optimizar", prio: "P2", esfuerzo: "bajo", porque: "Las frases que cualquier marca podría decir no persuaden ni se recuerdan.", hacer: "Cambiar adjetivos vagos por números, materiales, tiempos y resultados verificables." },
    { clave: "primer-pantallazo", criterio: "C02-02", titulo: "Ordenar el primer pantallazo: producto, precio y acción visibles", cat: "corregir", prio: "P0", esfuerzo: "medio", porque: "En celular, lo que no aparece sin hacer scroll compite con todo lo demás; la zona de compra tiene que estar a la vista.", hacer: "Subir título, precio, variantes y botón; reducir elementos que empujan la compra hacia abajo." },
    { clave: "jerarquia", criterio: "C02-03", titulo: "Reforzar la jerarquía visual de lo que decide la compra", cat: "optimizar", prio: "P1", esfuerzo: "medio", porque: "Si todo pesa igual, el ojo no sabe dónde ir y lo importante se pierde.", hacer: "Definir un foco por pantalla con tamaño, contraste y espacio; bajar el peso de lo secundario." },
    { clave: "galeria-demostracion", criterio: "C02-07", titulo: "Agregar fotos que demuestren el uso real del producto", cat: "corregir", prio: "P1", esfuerzo: "alto", porque: "Sin ver el producto en uso, escala y contexto, el comprador no puede imaginarlo suyo.", hacer: "Sumar imágenes de uso, escala y detalle; ordenar la galería para que la primera responda «qué es» y las siguientes «cómo se usa»." },
    { clave: "galeria-orden", criterio: "C02-08", titulo: "Ordenar la galería y hacerla descubrible en celular", cat: "optimizar", prio: "P2", esfuerzo: "bajo", porque: "Si el comprador no sabe que hay más imágenes o no puede ampliarlas, se queda con una idea incompleta.", hacer: "Indicadores visibles de cantidad, zoom al toque y orden pensado para la decisión." },
    { clave: "variantes", criterio: "C03-02", titulo: "Hacer claro el estado de variantes y disponibilidad", cat: "corregir", prio: "P1", esfuerzo: "medio", porque: "Una variante agotada o ambigua genera fricción y sensación de error justo antes de comprar.", hacer: "Mostrar disponibilidad por variante, sincronizar foto y precio, y evitar estados que parezcan elegibles sin serlo." },
    { clave: "precio-justificado", criterio: "C03-04", titulo: "Justificar el precio y mostrar sus condiciones", cat: "corregir", prio: "P1", esfuerzo: "bajo", porque: "Un precio sin contexto se compara solo con el más barato; el valor debe estar explicado junto al número.", hacer: "Añadir qué incluye, cuotas o medios si existen, y la razón de ser del precio." },
    { clave: "envio", criterio: "C03-08", titulo: "Mostrar el costo y el plazo de envío antes del checkout", cat: "optimizar", prio: "P1", esfuerzo: "medio", porque: "El costo sorpresa al final es una de las causas principales de abandono de carrito.", hacer: "Calculadora o aviso de envío cerca del botón, con plazo estimado y condiciones." },
    { clave: "prueba-social", criterio: "C04-03", titulo: "Mostrar reseñas y prueba social cerca de la decisión", cat: "corregir", prio: "P1", esfuerzo: "medio", porque: "La opinión de otros compradores reduce la incertidumbre; si no está o está lejos, el comprador la busca en otro lado.", hacer: "Resumen de calificación bajo el título y reseñas con fotos y contenido específico más abajo." },
    { clave: "prueba-afirmacion", criterio: "C04-02", titulo: "Respaldar cada afirmación fuerte con una prueba", cat: "optimizar", prio: "P2", esfuerzo: "medio", porque: "Una promesa sin respaldo parece publicidad y se descuenta mentalmente.", hacer: "Vincular la afirmación con certificación, dato, comparativa o testimonio verificable." },
    { clave: "devolucion-garantia", criterio: "C04-07", titulo: "Hacer visible la política de cambios, devolución y garantía", cat: "corregir", prio: "P1", esfuerzo: "bajo", porque: "El riesgo percibido baja cuando el comprador sabe que puede arrepentirse sin costo.", hacer: "Resumen corto junto al botón, con enlace a la política completa." },
    { clave: "cta", criterio: "C05-01", titulo: "Reforzar el botón de compra y su texto", cat: "optimizar", prio: "P1", esfuerzo: "bajo", porque: "Un botón poco visible o con un texto ambiguo frena la acción.", hacer: "Mayor contraste, ancho completo en celular y un texto que nombre la acción concreta." },
    { clave: "sticky-movil", criterio: "C05-02", titulo: "Revisar elementos fijos que tapan contenido en celular", cat: "optimizar", prio: "P2", esfuerzo: "bajo", porque: "Barras y avisos fijos reducen el espacio útil y pueden tapar el botón o el contenido.", hacer: "Limitar a un solo elemento fijo y comprobar que no cubre botones ni campos." },
    { clave: "rendimiento", criterio: "C05-09", titulo: "Reducir el peso de las imágenes y el tiempo de carga", cat: "optimizar", prio: "P2", esfuerzo: "medio", porque: "Cada segundo extra de carga en celular resta compradores antes de que vean la propuesta.", hacer: "Formatos modernos, dimensiones correctas y carga diferida de lo que está bajo el primer pantallazo." },
    { clave: "ya-funciona", criterio: "", titulo: "Mantener este elemento tal como está", cat: "conservar", prio: null, esfuerzo: "bajo", porque: "", hacer: "No modificar: cumple su función y es parte de lo que ya convierte." }
  ];

  return { FORMAT, SCHEMA, CATS, PRIOS, EFFORTS, EVID, DISCLAIMER_ATTENTION, CLOSING, LIBRARY, CAT_TO_AUDIT, AUDIT_TO_CAT, PRIO_TO_AUDIT,
    normalize, normalizeMark, order, sorted, counts, actionable, validate, cuts, toTramos, globalRect, fromAudit, str, clamp };
});
