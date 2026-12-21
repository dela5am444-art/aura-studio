"use strict";

const framingGroups = "section, article, fieldset, figure, nav, header, footer, aside, [role=group], [role=region]";
const framingSubjects = [
  ["Miniatura", "[data-thumbnail], [class*=thumbnail i] img, [class*=thumbs i] img, [data-aura-role=gallery] label[for] img"],
  ["Estrellas", "[class*=stars i], [data-stars]"],
  ["Subtítulo", "[itemprop=description], [class~=lead], [class*=subtitle i], [id*=subtitle i], [id=intro]"],
  ["Reseña", "[itemprop=review], [itemtype$='/Review']"],
  ["Beneficio", "[data-aura-role=benefits] li, [class*=benefits i] li"],
  ["CTA", "button[type=submit], button[id=buy], button[id=purchase], button[class*=add-to-cart i], [data-add-to-cart]"],
  ["Cuotas", "[itemprop=paymentAccepted], [class*=installment i], [class*=cuotas i], [id*=cuotas i]"],
  ["Descuento", "[data-discount], [class*=discount i], [class*=compare-at i], [class*=price i] del"],
  ["Valoración", "[itemprop=aggregateRating], [data-rating], [class*=rating i]"],
  ["Precio", "[itemprop=price], [data-price], [class~=price], [class$=\"__price\"], [class*=price-value], [id*=price i], [class*=price i] del"],
  ["Título", "h1,h2,h3,h4,h5,h6,[role=heading],[itemprop=name]"],
  ["Variante", "label[for], [role=radio], [role=option], select, [id*=color i] button, [class*=variant i] button"],
  ["Botón", "button, [role=button], input[type=button], input[type=submit]"],
  ["Acordeón", "summary"],
  ["Imagen", "img,[role=img],video,canvas"],
  ["Enlace", "a"],
  ["Texto", "p,li,dt,dd,[itemprop=description]"]
];
const framingRoles = {
  heading: "Título", title: "Título", price: "Precio", installments: "Cuotas",
  variant: "Variante", button: "Botón", image: "Imagen", gallery: "Galería",
  review: "Reseña", reviews: "Reseñas", rating: "Valoración", stars: "Estrellas",
  subtitle: "Subtítulo", discount: "Descuento", selector: "Selector", thumbnail: "Miniatura", cta: "CTA", benefit: "Beneficio",
  shipping: "Envíos", delivery: "Envíos", returns: "Devoluciones", warranty: "Garantía",
  purchase: "Bloque de compra", benefits: "Beneficios", section: "Sección",
  group: "Grupo", block: "Bloque"
};
const framingGroupRoles = new Set(["gallery", "review", "reviews", "purchase", "section", "group", "block", "benefits"]);
const framingTightLabels = new Set(["Título", "Subtítulo", "Precio", "Cuotas", "Texto", "Valoración", "Estrellas", "Enlace"]);

function framingNative(node) {
  if (node.dataset?.auraImageRegion==="image") return "Imagen";
  const label = framingSubjects.find(([, selector]) => node.matches(selector))?.[0];
  if (label) return label;
  if (node.matches("span, i, b") && /^[★☆⭐\s]+$/u.test(node.textContent.trim())) return "Estrellas";
  if (!node.matches("div, li, section, article")) return;
  const heading = node.querySelector(":scope > b, :scope > strong, :scope > h2, :scope > h3");
  const name = (node.getAttribute("aria-label") || heading?.textContent || "").trim();
  if (name.length > 42) return;
  if (/^env[ií]os?\b|^entrega\b/i.test(name)) return "Envíos";
  if (/^garant[ií]a\b/i.test(name)) return "Garantía";
  if (/^devoluci[oó]n|^devoluciones|^\d+ d[ií]as de prueba/i.test(name)) return "Devoluciones";
}

const framingMedia = "img, picture, video, canvas, svg, [role=img], input, button, select, textarea, [data-aura-image-region]";
const framingRootIds = /^(root|app|__next|__nuxt|app-root|page|page-wrapper|wrapper|layout|main-wrapper|site|container|shopify-section-wrapper)$/i;
/* Contenedores estructurales sin significado comercial: la identidad (etiqueta, id, rol declarado) y la geometría real deciden,
   no solo el tamaño. Una foto hero enorme es comercial; el envoltorio raíz de la página no. */
function framingStructural(node) {
  const doc = node.ownerDocument, view = doc.defaultView;
  if (node === doc.documentElement || node === doc.body || node.localName === "iframe" || node.localName === "html" || node.localName === "body") return true;
  if (node.matches(framingMedia)) return false;
  const role = node.getAttribute("data-aura-role")?.trim().toLowerCase();
  const rect = node.getBoundingClientRect(), scroller = doc.scrollingElement, vw = view.innerWidth || 1;
  const pageH = Math.max(scroller?.scrollHeight ?? 0, view.innerHeight);
  if (framingRootIds.test(node.id) || ["page", "root", "wrapper", "app"].includes(role)) return true;
  if (node.localName === "main" || node.getAttribute("role") === "main") return rect.height > pageH * .6;
  const spansWidth = rect.width >= vw * .9, spansPage = rect.height >= pageH * .85;
  if (spansWidth && spansPage) return true;                                   // agrupa la totalidad de la página
  if (role) return false;
  const children = Array.from(node.children).filter(child => child.getBoundingClientRect().height > 0);
  const ownText = Array.from(node.childNodes).some(child => child.nodeType === 3 && child.textContent.trim());
  return !ownText && children.length === 1 && spansWidth && rect.height >= pageH * .6 && !framingMedia.split(", ").some(sel => node.matches(sel)); // envoltorio de un único hijo
}

function framingDescriptor(node) {
  const role=node.getAttribute("data-aura-role")?.trim().toLowerCase();
  const identified=Boolean(role || node.hasAttribute("data-aura-key") || node.hasAttribute("data-aura-id")&&!node.hasAttribute("data-aura-generated"));
  const group=node.hasAttribute("data-aura-group") || framingGroupRoles.has(role) || node.matches(framingGroups);
  const native=framingNative(node);
  const label=node.getAttribute("data-aura-label") || (role==="button"&&native==="CTA"?native:framingRoles[role])
    || role || native || (group?"Sección":"Elemento");
  return {node,label,native,group,identified,tight:!group&&framingTightLabels.has(framingRoles[role]||native)};
}

function frameTarget(event) {
  const doc = event.target?.ownerDocument;
  if (!doc) return null;
  const image=event.target.closest?.("[data-aura-image-scene]");
  if (image) {
    if (image.hasAttribute("data-editing")) return null;
    const region=event.altKey && doc.elementsFromPoint(event.clientX,event.clientY)
      .find(node=>node.hasAttribute("data-aura-image-region") && framingDescriptor(node).group);
    return framingDescriptor(region || event.target.closest("[data-aura-image-region]") || image);
  }
  const hit = event.target.closest?.("svg") ?? event.target;
  const x = event.clientX;
  const y = event.clientY;
  let fallback;
  let ordinary;
  let group;

  for (let node = hit; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
    if (framingStructural(node)) continue;
    const target=framingDescriptor(node);
    const {native,group:isGroup,identified}=target;
    const rectangles = target.tight ? framingText(node).getClientRects() : node.getClientRects();
    const hitTarget = Array.from(rectangles).some(rect =>
      rect.width > 0 && rect.height > 0
      && x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2);
    if (!hitTarget) continue;
    if (isGroup) {
      if (!event.altKey && ["Envíos", "Garantía", "Devoluciones", "Reseña"].includes(native) && !identified) return target;
      group ??= target;
      if (identified && !ordinary) ordinary = target;
    } else if (identified) {
      // A named ancestor can define a commercial unit, such as a price split into several spans.
      if (!event.altKey) return target;
      ordinary ??= target;
    } else if (native && native !== "Texto" && native !== "Enlace") {
      if (!event.altKey) return target;
      ordinary ??= target;
    } else if (native) {
      ordinary ??= target;
    } else if (!fallback) {
      const view = doc.defaultView;
      const style = view.getComputedStyle(node);
      const directText = Array.from(node.childNodes).some(child => child.nodeType === 3 && child.textContent.trim());
      if (directText || node.matches("svg,hr,input") || node.children.length === 0
          && (style.backgroundImage !== "none" || style.backgroundColor !== "rgba(0, 0, 0, 0)")) {
        fallback = target;
      }
    }
  }
  const found = event.altKey && group ? group : ordinary ?? fallback ?? (group?.node === hit && !framingStructural(hit) ? group : null);
  return found ?? framingVisualAt(doc, x, y);
}

/* Foto hero: suele estar detrás de una capa sin texto (o ser un fondo CSS). Si no hay otro objetivo, se aísla la imagen visible bajo el puntero. */
function framingVisualAt(doc, x, y) {
  const view = doc.defaultView, minArea = view.innerWidth * view.innerHeight * .03;
  for (const node of doc.elementsFromPoint(x, y)) {
    if (node === doc.body || node === doc.documentElement || framingStructural(node)) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width * rect.height < minArea) continue;
    const bg = view.getComputedStyle(node).backgroundImage;
    if (node.matches("img, picture, video, canvas") || /url\(/.test(bg)) return { ...framingDescriptor(node), label: "Imagen", native: "Imagen" };
  }
  return null;
}

function framingText(node) {
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(node);
  return range;
}

function framingRect({ node, tight, union }) {
  if (union) {
    const rects = union.filter(item => item.isConnected && item.getClientRects().length).map(item => item.getBoundingClientRect()).filter(r => r.width && r.height);
    if (!rects.length) return null;
    const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top)), right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
    return new DOMRect(left, top, right - left, bottom - top);
  }
  if (!node.isConnected || !node.getClientRects().length) return null;
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  if (!tight) return rect;
  const ink = framingText(node).getBoundingClientRect();
  return ink.width && ink.height ? ink : rect;
}

function framingName(target) {
  const { node, label } = target;
  const detail = node.getAttribute("aria-label") || node.getAttribute("alt") || node.textContent.trim();
  const short = detail.replace(/\s+/g, " ").slice(0, 65);
  return short && short.toLowerCase() !== label.toLowerCase() ? `${label} · ${short}` : label;
}

function framingMeasure(target, frame, view, point) {
  const rect = framingRect(target);
  if (!rect) return null;
  const width = frame.clientWidth;
  const height = frame.clientHeight;
  if (!width || !height) return null;
  const available = view.document.scrollingElement;
  const tall = rect.height > height;
  const wide = rect.width > width;
  const regionWidth = wide ? Math.min(rect.width, width * .86) : rect.width;
  const regionHeight = tall ? Math.min(rect.height, height * .68) : rect.height;
  const localX = point ? point.x : (rect.left + rect.right) / 2;
  const localY = point ? point.y : (rect.top + rect.bottom) / 2;
  const centerX = wide ? clampDirection(localX, rect.left + regionWidth / 2, rect.right - regionWidth / 2)
    : (rect.left + rect.right) / 2;
  const centerY = tall ? clampDirection(localY, rect.top + regionHeight / 2, rect.bottom - regionHeight / 2)
    : (rect.top + rect.bottom) / 2;
  const nextScrollX = clampDirection(view.scrollX + clampDirection(0, centerX + regionWidth / 2 - width, centerX - regionWidth / 2),
    0, Math.max(0, available.scrollWidth - width));
  const nextScrollY = clampDirection(view.scrollY + clampDirection(0, centerY + regionHeight / 2 - height, centerY - regionHeight / 2),
    0, Math.max(0, available.scrollHeight - height));
  return {
    x: centerX / width, y: centerY / height,
    relativeWidth: regionWidth / width, relativeHeight: regionHeight / height,
    futureX: (centerX + view.scrollX - nextScrollX) / width,
    futureY: (centerY + view.scrollY - nextScrollY) / height,
    scrollX: nextScrollX, scrollY: nextScrollY,
    oversized: tall || wide
  };
}

function framingContext(frame,canvas) {
  const outer=frame.getBoundingClientRect(), box=canvas.getBoundingClientRect();
  const width=frame.clientWidth,height=frame.clientHeight;
  if (!width||!height) return null;
  return {box,width,height,x:outer.left-box.left,y:outer.top-box.top,sx:outer.width/width,sy:outer.height/height};
}

function framingOverlay(target, frame, canvas, clip = true, context = framingContext(frame,canvas)) {
  const actual = framingRect(target);
  if (!actual||!context) return null;
  const rect = visibleMotionRect(target.node, actual);
  const {box,width,height,x,y,sx,sy}=context;
  if (!clip) return {left:x+rect.left*sx, top:y+rect.top*sy, right:x+rect.right*sx, bottom:y+rect.bottom*sy};
  const bounds = {
    left: clampDirection(x + Math.max(rect.left, 0) * sx, 0, box.width),
    top: clampDirection(y + Math.max(rect.top, 0) * sy, 0, box.height),
    right: clampDirection(x + Math.min(rect.right, width) * sx, 0, box.width),
    bottom: clampDirection(y + Math.min(rect.bottom, height) * sy, 0, box.height)
  };
  return bounds.right - bounds.left > 1 && bounds.bottom - bounds.top > 1 ? bounds : null;
}
