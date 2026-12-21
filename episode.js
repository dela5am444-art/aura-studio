"use strict";

const Episodes = (() => {
  const origin = "https://episode.invalid/";
  const htmlNS = "http://www.w3.org/1999/xhtml";
  const svgNS = "http://www.w3.org/2000/svg";
  const mimeTypes = {
    avif: "image/avif", gif: "image/gif", jpeg: "image/jpeg", jpg: "image/jpeg",
    png: "image/png", svg: "image/svg+xml", webp: "image/webp",
    woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
    mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg"
  };
  const safeData = /^data:(?:image\/(?:avif|gif|jpeg|png|svg\+xml|webp)|font\/(?:woff2?|ttf|otf)|video\/(?:mp4|webm)|audio\/(?:mpeg|ogg));base64,[a-z0-9+/]+=*$/i;
  const dropped = "script, iframe, frame, frameset, object, embed, portal, fencedframe, base, meta, link, template, noscript, applet, foreignObject, animate, animateMotion, animateTransform, set, discard, mpath";
  const blockedAttrs = new Set([
    "action", "autofocus", "formaction", "formtarget", "target", "ping", "download",
    "background", "cite", "longdesc", "srcdoc", "codebase", "data", "attributionsrc", "autoplay"
  ]);

  function dataURL(file, type) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([file], { type }));
    });
  }

  function localPath(reference, from) {
    if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(reference)) return;
    try {
      const url = new URL(reference, new URL(from, origin));
      if (url.origin === new URL(origin).origin) {
        return decodeURIComponent(url.pathname.slice(1));
      }
    } catch {
      return undefined;
    }
  }

  function makeAssets(entries, htmlPath) {
    const missing = new Set();
    function resolve(reference, from = htmlPath) {
      const value = reference.trim();
      if (safeData.test(value)) return value;
      const entry = entries.get(localPath(value, from));
      if (typeof entry === "string") return entry;
      if (localPath(value, from) || /^(?:https?:)?\/\//i.test(value)) missing.add(value.slice(0,240));
      return undefined;
    }

    function css(text, from = htmlPath) {
      return text.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi,
        (_, double, single, bare) => {
          const reference = (double ?? single ?? bare).trim();
          const url = /^#[\w:.-]+$/.test(reference) ? reference : resolve(reference, from);
          return `url("${url || "data:,"}")`;
        });
    }

    // The URL token can contain commas, including the comma in a data URL.
    function srcset(text) {
      const candidates = [];
      for (const match of text.matchAll(/[^\s,][^\s]*/g)) {
        const token = match[0];
        const end = match.index + token.length;
        const descriptor = token.endsWith(",") ? null : /^\s+((?:[1-9]\d*w|\d*\.?\d+x))(?=\s*(?:,|$))/.exec(text.slice(end));
        const url = resolve(token.replace(/,+$/, ""));
        if (url) candidates.push(url + (descriptor ? " " + descriptor[1] : ""));
      }
      return candidates.join(", ");
    }

    function clean(root) {
      for (const node of root.querySelectorAll(dropped)) {
        if (node.namespaceURI === htmlNS && node.localName === "link"
            && node.relList.contains("stylesheet") && !node.disabled) {
          const path = localPath(node.getAttribute("href")?.trim(), htmlPath);
          const sheet = entries.get(path);
          if (!sheet && node.getAttribute("href")) missing.add(node.getAttribute("href").slice(0,240));
          if (sheet?.css !== undefined) {
            const style = node.ownerDocument.createElement("style");
            style.media = node.media;
            style.textContent = css(sheet.css, path);
            node.replaceWith(style);
            continue;
          }
        }
        node.remove();
      }
      for (const node of root.querySelectorAll("*")) {
        if (node.localName === "style") node.textContent = css(node.textContent);
        for (const attr of [...node.attributes]) {
          const name = attr.localName.toLowerCase();
          const tag = node.localName;
          if (name.startsWith("on") || blockedAttrs.has(name)) {
            node.removeAttributeNode(attr);
          } else if (name === "href") {
            const fragment = /^#[\w:.-]+$/.test(attr.value);
            const svgResource = node.namespaceURI === svgNS && tag !== "a" && fragment;
            if (!svgResource) node.removeAttributeNode(attr);
          } else if (name === "src" || name === "poster") {
            const allowed = node.namespaceURI === htmlNS &&
              (name === "poster" ? tag === "video" : ["img", "source", "audio", "video"].includes(tag));
            const url = allowed && resolve(attr.value);
            if (url) attr.value = url;
            else node.removeAttributeNode(attr);
          } else if (name === "srcset" || name === "style" || /url\(/i.test(attr.value) && node.namespaceURI === svgNS) {
            const value = name === "srcset" ? srcset(attr.value) : css(attr.value);
            if (value) attr.value = value;
            else node.removeAttributeNode(attr);
          }
        }
        if (node.namespaceURI === htmlNS && node.localName === "img") node.loading = "eager";
      }
    }

    return { resolve, css, clean, missing };
  }

  function string(value) {
    return typeof value === "string" && value.trim() !== "";
  }

  function normalize(raw) {
    if (!raw || ![1, 2].includes(raw.version) || !["id", "store", "product"].every(key => string(raw[key]))
        || !["hook", "script", "notes"].every(key => typeof raw[key] === "string")
        || !Array.isArray(raw.interventions) || !Array.isArray(raw.objections)
        || !Array.isArray(raw.evidence)) {
      throw new Error("Los datos del episodio no coinciden con episode.schema.json (versiones 1 y 2).");
    }

    const collections = [
      [raw.interventions, ["id", "title", "why"]],
      [raw.objections, ["id", "text"]],
      [raw.evidence, ["id", "label", "reference"]]
    ];
    for (const [items, fields] of collections) {
      if (!items.every(item => item && fields.every(key => string(item[key])))
          || new Set(items.map(item => item.id)).size !== items.length) {
        throw new Error("Revisá los campos requeridos y los identificadores únicos del episodio.");
      }
    }

    const objections = new Map(raw.objections.map(item => [item.id, item.text]));
    const evidence = new Map(raw.evidence.map(item => [item.id, item]));
    for (const step of raw.interventions) {
      if (!Array.isArray(step.operations) || !step.operations.length
          || (step.objectionId !== undefined && !objections.has(step.objectionId))
          || (step.evidenceIds !== undefined && (!Array.isArray(step.evidenceIds)
            || !step.evidenceIds.every(id => evidence.has(id))))) {
        throw new Error(`Revisá las operaciones y referencias de «${step.title}».`);
      }
    }
    if (raw.keywords !== undefined && (!Array.isArray(raw.keywords) || !raw.keywords.every(string))) {
      throw new Error("Palabras clave: usá una lista de textos no vacíos.");
    }
    for (const step of raw.interventions) {
      if (step.targets !== undefined && (!Array.isArray(step.targets) || !step.targets.every(target=>
        target && string(target.selector) && [undefined,"before","after"].includes(target.state)
        && (target.framing === undefined || string(target.framing))))) {
        throw new Error(`Revisá los objetivos visuales de «${step.title}»: selector, estado y encuadre.`);
      }
    }
    return { ...raw, objections, evidence, ...avNormalize(raw) };
  }

  function pathsFor(files) {
    return Array.from(files, file => [file.webkitRelativePath?.replace(/^[^/]+\//, "") || file.name, file]);
  }

  async function read(paths, { draft, allowUnprepared = false } = {}) {
    const htmlFiles = paths.filter(([path]) => /\.html?$/i.test(path));
    const jsonFiles = paths.filter(([path]) => /\.json$/i.test(path));
    if (htmlFiles.length !== 1 || jsonFiles.length > 1) {
      throw new Error("Seleccioná un HTML y, si las instrucciones están separadas, un JSON.");
    }
    const [htmlPath, html] = htmlFiles[0];
    const [jsonPath, json] = jsonFiles[0] || [];
    const [source, instructions] = await Promise.all([html.text(), json?.text()]);
    const doc = new DOMParser().parseFromString(source, "text/html");
    const embedded = doc.querySelectorAll('script[type="application/json"][id="aura-episode"]');
    const count = embedded.length + Number(Boolean(json));
    if (!draft && count !== 1 && !(allowUnprepared && count === 0)
      && !(embedded.length === 1 && jsonPath === "aura-preparado.json")) {
      throw new Error("Incluí un único origen de instrucciones: JSON adjunto o bloque aura-episode.");
    }
    let raw = draft;
    if (!raw) {
      try {
        raw = count ? JSON.parse(instructions ?? embedded[0].textContent) : {
          version: 2, id: "ficha", store: doc.title || "Tienda", product: doc.querySelector("h1")?.textContent.trim() || "Producto",
          hook: "", script: "", notes: "", objections: [], evidence: [], interventions: [], generatedIds: true
        };
      } catch { throw new Error("El JSON del episodio tiene un error de sintaxis."); }
    }
    const episode = normalize(raw);
    const entries = new Map();
    const seen = new Set();
    await Promise.all(paths.map(async ([path, file]) => {
      if (seen.has(path)) throw new Error(`Hay dos archivos con la ruta «${path}».`);
      seen.add(path);
      if (path === htmlPath || path === jsonPath) return;
      const extension = path.split(".").pop().toLowerCase();
      if (extension === "css") entries.set(path, { css: await file.text() });
      if (mimeTypes[extension]) entries.set(path, await dataURL(file, mimeTypes[extension]));
    }));
    const assets = makeAssets(entries, htmlPath);
    // Rebase stylesheets before the general sanitization pass.
    assets.clean(doc);
    if (raw.generatedIds === true) {
      const reserved = new Set([...doc.querySelectorAll("[data-aura-id]")].map(node => node.dataset.auraId));
      let sequence = 0;
      for (const node of doc.body.querySelectorAll("*")) {
        if (node.id || node.hasAttribute("data-aura-id") || node.matches("script,style,svg *,option")) continue;
        let id;
        do { id = `lab-${++sequence}`; } while (reserved.has(id));
        node.setAttribute("data-aura-id", id);
        node.setAttribute("data-aura-generated", "");
      }
    }
    if (raw.semanticTargets !== undefined) {
      if (!Array.isArray(raw.semanticTargets)) throw new Error("semanticTargets debe ser una lista.");
      const seenNodes=new Set(), aliases=new Set([...doc.querySelectorAll("[data-aura-key]")].map(node=>node.dataset.auraKey));
      const declared=raw.semanticTargets.map((entry,index)=>{
        const prefix=`Objetivo semántico ${index+1}`;
        if (typeof entry?.target!=="string" || typeof entry.role!=="string" || !entry.role.trim()
          || (entry.label!==undefined&&typeof entry.label!=="string")
          || (entry.group!==undefined&&typeof entry.group!=="boolean")
          || (entry.id!==undefined&&(typeof entry.id!=="string"||!/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id)||aliases.has(entry.id)))) {
          throw new Error(`${prefix}: declaración o identificador inválido.`);
        }
        const node=avTarget(doc,entry.target);
        if (!node||seenNodes.has(node)) throw new Error(`${prefix}: «${entry.target}» debe identificar un único elemento sin repetirlo.`);
        seenNodes.add(node);
        if (entry.id) aliases.add(entry.id);
        return [node,entry];
      });
      for (const [node,entry] of declared) {
        node.dataset.auraRole=entry.role.trim().toLowerCase();
        if (entry.label) node.dataset.auraLabel=entry.label.trim();
        if (entry.id) node.dataset.auraKey=entry.id;
        if (entry.group) node.dataset.auraGroup="";
      }
    }
    const resources = new Map([...entries].filter(([, asset]) => typeof asset === "string").map(([path, asset]) => [asset, path]));
    return { episode, doc, assets, raw, resources };
  }

  return { pathsFor, read };
})();
