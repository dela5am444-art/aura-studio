"use strict";

/* AURA_EPISODE · contenedor universal.
   Envuelve el contrato existente (ficha.html + episodio.json, episode.schema.json v1/v2) y añade frames
   visuales con geometría (aura-package.json, ver aura-package.schema.json). No reemplaza ningún formato. */
const AuraPackage = (() => {
  const FORMAT = "AURA_EPISODE";
  const MANIFEST = "aura-package.json";
  const limits = { entries: 4000, entryBytes: 160 * 2 ** 20, totalBytes: 700 * 2 ** 20, ratio: 600 };
  const imageTypes = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml" };
  const roleKeys = new Set(["image", "gallery", "title", "subtitle", "price", "button", "reviews", "benefits", "purchase", "text", "block"]);
  const priority = { purchase: 9, price: 8, button: 8, title: 8, gallery: 7, image: 6, reviews: 6, benefits: 5, subtitle: 5, text: 3, block: 1 };

  function safePath(path) {
    const clean = String(path).replace(/\\/g, "/").replace(/^\.\//, "");
    if (!clean || clean.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(clean) || /^[a-z]:/i.test(clean)) {
      throw new Error(`Ruta no permitida dentro del paquete: «${path}».`);
    }
    return clean;
  }

  /* ---------- ZIP (lectura sin dependencias; deflate vía DecompressionStream) ---------- */
  async function unzip(file) {
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    let end = -1;
    for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw new Error("El archivo no es un ZIP válido.");
    const count = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    if (count > limits.entries) throw new Error("El paquete contiene demasiados archivos.");
    const entries = new Map();
    let total = 0;
    const decoder = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("Directorio ZIP dañado.");
      const flags = view.getUint16(offset + 8, true);
      const method = view.getUint16(offset + 10, true);
      const csize = view.getUint32(offset + 20, true);
      const usize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extra = view.getUint16(offset + 30, true);
      const comment = view.getUint16(offset + 32, true);
      const local = view.getUint32(offset + 42, true);
      const name = decoder.decode(new Uint8Array(buffer, offset + 46, nameLength));
      offset += 46 + nameLength + extra + comment;
      if (name.endsWith("/")) continue;
      if (flags & 1) throw new Error("El ZIP está cifrado. Exportalo sin contraseña.");
      if (usize > limits.entryBytes) throw new Error(`«${name}» supera el tamaño máximo permitido.`);
      if (csize && usize / csize > limits.ratio) throw new Error(`«${name}» tiene una compresión sospechosa.`);
      total += usize;
      if (total > limits.totalBytes) throw new Error("El paquete descomprimido supera el tamaño máximo permitido.");
      const path = safePath(name);
      if (entries.has(path)) throw new Error(`Ruta duplicada en el paquete: «${path}».`);
      entries.set(path, { path, method, csize, usize, local });
    }
    const files = new Map();
    for (const entry of entries.values()) {
      if (view.getUint32(entry.local, true) !== 0x04034b50) throw new Error("Entrada ZIP dañada.");
      const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
      const raw = new Uint8Array(buffer, start, entry.csize);
      let bytes;
      if (entry.method === 0) bytes = raw;
      else if (entry.method === 8) {
        if (typeof DecompressionStream !== "function") throw new Error("Este navegador no puede descomprimir ZIP. Usá Chrome o Edge actualizados.");
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else throw new Error(`Método de compresión no admitido en «${entry.path}».`);
      files.set(entry.path, bytes);
    }
    return files;
  }

  /* ---------- Parejas original / propuesta ---------- */
  const originalWords = "original|before|antes|base|actual|current|existente|live|produccion|producción";
  const proposalWords = "optimizad[oa]s?|optimized|optimised|propuesta|proposal|proposed|after|despu[eé]s|nuevo|nueva|new|redise[nñ]o|redesign|aura|v2|final";
  const trailing = new RegExp(`[\\s_\\-–—/·|:.()\\[\\]]*\\b(${originalWords}|${proposalWords})\\b[\\s_\\-–—/·|:.()\\[\\]]*$`, "i");
  const leading = new RegExp(`^[\\s_\\-–—/·|:.()\\[\\]]*\\b(${originalWords}|${proposalWords})\\b[\\s_\\-–—/·|:.()\\[\\]]*`, "i");

  function classifyName(raw) {
    const name = String(raw ?? "").replace(/\.[a-z0-9]{2,5}$/i, "").trim();
    const match = trailing.exec(name) || leading.exec(name);
    if (!match) return { base: name, role: null };
    const token = match[1].toLowerCase();
    const role = new RegExp(`^(${originalWords})$`, "i").test(token) ? "original" : "proposal";
    return { base: name.replace(trailing.test(name) ? trailing : leading, "").trim() || name, role };
  }

  function key(base) {
    return base.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  /* Devuelve [{id, name, original, proposal?}] a partir de frames {id,name,role?,pair?}. */
  function pairFrames(frames) {
    const groups = new Map();
    const order = [];
    for (const frame of frames) {
      const named = classifyName(frame.name);
      const role = frame.role && frame.role !== "frame" ? frame.role : named.role;
      const id = frame.pair || key(named.base) || frame.id;
      if (!groups.has(id)) { groups.set(id, { id, name: named.base || frame.name, original: null, proposal: null, extra: [] }); order.push(id); }
      const group = groups.get(id);
      if (role === "proposal" && !group.proposal) group.proposal = frame;
      else if ((role === "original" || !role) && !group.original) group.original = frame;
      else group.extra.push(frame);
    }
    const pairs = [];
    for (const id of order) {
      const group = groups.get(id);
      // Dos frames sin etiqueta bajo el mismo nombre: el primero es el original.
      if (!group.proposal && !group.original) continue;
      for (const frame of group.extra) {
        if (!group.original) group.original = frame;
        else if (!group.proposal) group.proposal = frame;
        else pairs.push({ id: frame.id, name: frame.name, original: frame, proposal: null });
      }
      if (!group.original && group.proposal) { group.original = group.proposal; group.proposal = null; group.orphanProposal = true; }
      delete group.extra;
      pairs.push(group);
    }
    return pairs;
  }

  /* ---------- Lectura de paquetes y archivos sueltos ---------- */
  function mime(path) { return imageTypes[path.split(".").pop().toLowerCase()]; }

  async function rasterizeSVG(bytes, scale = 2, maxSide = 8192) {
    const text = new TextDecoder().decode(bytes);
    // Un SVG renderizado como <img> es inerte (sin scripts ni recursos externos); <foreignObject> es el texto que exporta Penpot.
    if (/<script|\son\w+\s*=/i.test(text)) throw new Error("El SVG contiene scripts no permitidos.");
    const url = "data:image/svg+xml;base64," + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const base = Math.max(1, image.naturalWidth || 1), height = Math.max(1, image.naturalHeight || 1);
      const factor = Math.min(scale, maxSide / Math.max(base, height));
      const canvas = new OffscreenCanvas(Math.round(base * factor), Math.round(height * factor));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      return { blob: await canvas.convertToBlob({ type: "image/png" }), cssWidth: base, cssHeight: height, scale: factor };
    } finally { /* data URL: nada que liberar */ }
  }

  function validateManifest(manifest) {
    if (!manifest || manifest.format !== FORMAT || manifest.formatVersion !== 1) {
      throw new Error("aura-package.json no declara el formato AURA_EPISODE versión 1.");
    }
    if (!Array.isArray(manifest.frames)) throw new Error("aura-package.json necesita la lista «frames».");
    const ids = new Set();
    for (const frame of manifest.frames) {
      if (typeof frame?.id !== "string" || !frame.id || ids.has(frame.id) || typeof frame.file !== "string"
        || !(frame.width > 0) || !(frame.height > 0)) {
        throw new Error("Cada frame necesita id único, archivo, ancho y alto.");
      }
      ids.add(frame.id);
      safePath(frame.file);
      if (frame.nodes !== undefined && !Array.isArray(frame.nodes)) throw new Error(`Frame «${frame.name}»: nodes debe ser una lista.`);
    }
    return manifest;
  }

  /* Acepta: un ZIP AURA_EPISODE; una carpeta/varios archivos con aura-package.json; HTML+JSON+recursos del contrato
     existente; o imágenes PNG/JPG/SVG sueltas (frames exportados de Figma). Devuelve un paquete normalizado. */
  async function read(items) {
    const entries = new Map();
    for (const [path, file] of items) {
      if (/\.zip$/i.test(path) || file.type === "application/zip") {
        for (const [inner, bytes] of await unzip(file)) entries.set(inner, new Blob([bytes], { type: mime(inner) || "" }));
      } else entries.set(safePath(path), file);
    }
    const manifestPath = [...entries.keys()].find(path => path.split("/").pop() === MANIFEST);
    if (manifestPath) return fromManifest(entries, manifestPath);
    return fromLoose(entries);
  }

  async function fromManifest(entries, manifestPath) {
    const base = manifestPath.includes("/") ? manifestPath.slice(0, manifestPath.lastIndexOf("/") + 1) : "";
    let manifest;
    try { manifest = JSON.parse(await entries.get(manifestPath).text()); }
    catch { throw new Error("aura-package.json tiene un error de sintaxis."); }
    validateManifest(manifest);
    const get = path => entries.get(base + safePath(path));
    const frames = [];
    for (const frame of manifest.frames) {
      let file = get(frame.file);
      if (!file) throw new Error(`Falta el archivo «${frame.file}» del frame «${frame.name}».`);
      let width = frame.width, height = frame.height, scale = frame.scale || 1;
      if (/\.svg$/i.test(frame.file)) {
        const rendered = await rasterizeSVG(new Uint8Array(await file.arrayBuffer()), frame.scale || 2);
        file = rendered.blob; scale = rendered.scale;
        width = Math.round(rendered.cssWidth * scale); height = Math.round(rendered.cssHeight * scale);
        frame.cssWidth ??= rendered.cssWidth; frame.cssHeight ??= rendered.cssHeight;
      } else file = file.slice(0, file.size, mime(frame.file) || file.type || "image/png");
      frames.push({ ...frame, blob: file, width, height, scale,
        cssWidth: frame.cssWidth || width / scale, cssHeight: frame.cssHeight || height / scale,
        role: frame.role || null, nodes: Array.isArray(frame.nodes) ? frame.nodes : [] });
    }
    let html = null;
    if (manifest.html?.entry) {
      const prefix = base;
      const files = [];
      for (const [path, file] of entries) {
        if (!path.startsWith(prefix) || path === manifestPath || path.startsWith(prefix + "frames/")) continue;
        files.push([path.slice(prefix.length), file]);
      }
      html = { entry: manifest.html.entry, files };
    }
    return { manifest, frames, html, pairs: pairFrames(frames.map(frame => ({ ...frame, pair: frame.pair }))), source: manifest.source ?? { type: "files" } };
  }

  async function fromLoose(entries) {
    const htmlFiles = [...entries].filter(([path]) => /\.html?$/i.test(path));
    if (htmlFiles.length === 1) {
      // Contrato existente (ficha.html + JSON + recursos) dentro de un ZIP o una carpeta: se abre como HTML.
      return { manifest: { format: FORMAT, formatVersion: 1, name: htmlFiles[0][0].replace(/\.[^.]+$/, "").split("/").pop(), source: { type: "files" }, frames: [] },
        frames: [], pairs: [], html: { entry: htmlFiles[0][0], files: [...entries] }, source: { type: "files" }, loose: true };
    }
    const frames = [];
    let index = 0;
    for (const [path, file] of entries) {
      const type = mime(path);
      if (!type) continue;
      const name = path.split("/").pop().replace(/\.[^.]+$/, "");
      let blob = file, scale = 1, cssWidth, cssHeight;
      if (type === "image/svg+xml") {
        const rendered = await rasterizeSVG(new Uint8Array(await file.arrayBuffer()));
        blob = rendered.blob; scale = rendered.scale; cssWidth = rendered.cssWidth; cssHeight = rendered.cssHeight;
      } else blob = file.slice(0, file.size, type);
      const bitmap = await createImageBitmap(blob).catch(() => { throw new Error(`«${path}» no es una imagen legible.`); });
      const width = bitmap.width, height = bitmap.height;
      bitmap.close();
      const named = classifyName(name);
      frames.push({ id: "f" + (++index), name, file: path, blob, width, height, scale,
        cssWidth: cssWidth ?? width, cssHeight: cssHeight ?? height, role: named.role, nodes: [], format: type });
    }
    if (!frames.length) throw new Error("No hay imágenes PNG, JPG o SVG ni un aura-package.json en la selección.");
    frames.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
    return { manifest: { format: FORMAT, formatVersion: 1, name: "Frames importados", source: { type: "files" }, frames: [] },
      frames, html: null, pairs: pairFrames(frames), source: { type: "files" }, loose: true };
  }

  /* ---------- Paquete → proyecto de AURA IMAGE MODE ---------- */
  function regionsFor(frame) {
    const out = [];
    for (const node of frame.nodes) {
      const x = node.x / frame.cssWidth, y = node.y / frame.cssHeight, w = node.w / frame.cssWidth, h = node.h / frame.cssHeight;
      if (![x, y, w, h].every(Number.isFinite)) continue;
      const left = Math.max(0, Math.min(1, x)), top = Math.max(0, Math.min(1, y));
      const right = Math.max(0, Math.min(1, x + w)), bottom = Math.max(0, Math.min(1, y + h));
      if (right - left < .002 || bottom - top < .002) continue;
      out.push({ x: left, y: top, w: right - left, h: bottom - top,
        role: roleKeys.has(node.role) ? node.role : "block",
        text: String(node.label ?? node.text ?? "").trim().slice(0, 120), nodeId: node.id, manual: true });
    }
    return out.sort((a, b) => (priority[b.role] ?? 0) - (priority[a.role] ?? 0) || b.w * b.h - a.w * a.h).slice(0, 100);
  }

  async function resample(blob, width) {
    const bitmap = await createImageBitmap(blob);
    if (bitmap.width === width) { bitmap.close(); return blob; }
    const height = Math.round(bitmap.height * width / bitmap.width);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas.convertToBlob({ type: "image/png" });
  }

  async function makeSide(frame, detector, { alignWidth } = {}) {
    let blob = frame.blob;
    if (alignWidth && frame.width !== alignWidth) blob = await resample(blob, alignWidth);
    const regions = regionsFor(frame);
    const analysis = await detector.scan(blob, regions.length ? { regions } : undefined);
    return { ...analysis, blob, frameId: frame.id, frameName: frame.name,
      meta: { cssWidth: frame.cssWidth, cssHeight: frame.cssHeight, scale: frame.scale, sourceWidth: frame.width, sourceHeight: frame.height,
        structured: regions.length > 0 } };
  }

  async function toProject(pkg, detector, { name, report = () => {} } = {}) {
    const scenes = [];
    let done = 0;
    for (const pair of pkg.pairs) {
      report(`Analizando ${pair.name} (${++done}/${pkg.pairs.length})…`);
      const original = await makeSide(pair.original, detector);
      const sides = [original];
      const warnings = [];
      if (pair.proposal) {
        const proposal = await makeSide(pair.proposal, detector, { alignWidth: original.width });
        if (proposal.height !== original.height) {
          warnings.push(`Las alturas difieren (${original.height} y ${proposal.height} px); la comparación alinea por ancho.`);
        }
        sides.push(proposal);
      }
      scenes.push({ id: (crypto.randomUUID?.() ?? Date.now() + "-" + scenes.length), name: pair.name, pairId: pair.id,
        single: sides.length === 1, warnings, sides });
    }
    if (!scenes.length) throw new Error("El paquete no contiene frames utilizables.");
    return { name: name || pkg.manifest.name || pkg.manifest.product || "Episodio importado", copy: {}, scenes,
      scene: scenes[0].id, side: 0,
      origin: { type: pkg.source?.type ?? "files", url: pkg.source?.url, fileKey: pkg.source?.fileKey, capturedAt: pkg.source?.capturedAt,
        viewport: pkg.source?.viewport, fidelity: pkg.manifest.fidelity, generator: pkg.manifest.generator } };
  }

  /* Añade propuestas (frames de otro paquete) a las escenas de un proyecto: primero por nombre y, si ningún nombre
     coincide, en orden a partir de la escena indicada (startIndex). */
  /* Emparejamiento: por nombre de tablero/escena (inequívoco) o por asignación explícita {sceneId, frameId} elegida por la
     usuaria. Ya no se asigna por orden a ciegas: sin coincidencia de nombres y sin asignación no se asocia nada. */
  function nameMatches(project, pkg) {
    const used = new Set(), plan = [];
    for (const scene of project.scenes) {
      const target = key(classifyName(scene.name).base);
      const match = pkg.frames.find(frame => !used.has(frame.id) && key(classifyName(frame.name).base) === target);
      if (match) { used.add(match.id); plan.push([scene, match]); }
    }
    return plan;
  }
  async function attachProposals(project, pkg, detector, { assign } = {}) {
    let plan;
    if (assign) {
      const scene = project.scenes.find(item => item.id === assign.sceneId), frame = pkg.frames.find(item => item.id === assign.frameId);
      plan = scene && frame ? [[scene, frame]] : [];
    } else plan = nameMatches(project, pkg);
    const result = [];
    for (const [scene, frame] of plan) {
      const side = await makeSide(frame, detector, { alignWidth: scene.sides[0].width });
      scene.sides[1] = side;
      scene.single = false;
      scene.warnings = side.height !== scene.sides[0].height
        ? [`Las alturas difieren (${scene.sides[0].height} y ${side.height} px); la comparación alinea por ancho.`] : [];
      result.push({ scene: scene.name, frame: frame.name });
    }
    return result;
  }

  return { FORMAT, MANIFEST, read, unzip, pairFrames, classifyName, toProject, attachProposals, nameMatches, makeSide, validateManifest, safePath, regionsFor };
})();
