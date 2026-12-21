"use strict";

/* AURA UNIVERSAL IMPORT ENGINE · cuatro entradas: URL, Figma, HTML e imágenes.
   Reutiliza los motores existentes: Episodes (HTML), AuraImageMode (escenas), Episode Lab (guardado) y StudioSession. */
class AuraImportHub {
  constructor(root, hooks) {
    this.root = root;
    this.hooks = hooks;
    this.$ = id => root.querySelector("#hub-" + id);
    this.pending = null;
    this.busy = false;
    this.bridgeBases = [];
    if (/^https?:$/.test(location.protocol)) this.bridgeBases.push(location.origin);
    for (const base of ["http://127.0.0.1:4599", "http://localhost:4599"]) if (!this.bridgeBases.includes(base)) this.bridgeBases.push(base);
    this.tabs = [...root.querySelectorAll("[data-hub-tab]")];
    this.panes = [...root.querySelectorAll("[data-hub-pane]")];
    this.tabs.forEach(tab => tab.addEventListener("click", () => this.select(tab.dataset.hubTab)));
    root.addEventListener("click", event => {
      const action = event.target.closest("[data-hub]")?.dataset.hub;
      if (action) this.run(action).catch(error => this.fail(error));
    });
    this.$("device").addEventListener("change", () => this.device());
    // Precalentamiento: al pegar o confirmar la URL se empieza a capturar de inmediato; al pulsar «Importar» el resultado ya está en camino o listo.
    this.$("url").addEventListener("paste", () => setTimeout(() => this.warm().catch(() => {}), 60));
    this.$("url").addEventListener("change", () => this.warm().catch(() => {}));
    this.$("figma-files").addEventListener("change", event => this.files(event.target, "Figma"));
    this.$("figma-folder").addEventListener("change", event => this.files(event.target, "Figma"));
    this.$("image-files").addEventListener("change", event => this.files(event.target, "imágenes"));
    this.$("saved").addEventListener("change", () => this.updateSaved());
    root.addEventListener("toggle", () => { if (root.open) this.probe().catch(() => {}); }, true);
    this.device();
    this.loadSaved().catch(() => {});
  }

  select(name) {
    this.tabs.forEach(tab => tab.setAttribute("aria-selected", String(tab.dataset.hubTab === name)));
    this.panes.forEach(pane => { pane.hidden = pane.dataset.hubPane !== name; });
  }

  device() {
    const [width, height, dpr] = { mobile: [390, 844, 3], desktop: [1440, 900, 2] }[this.$("device").value] ?? [];
    if (width) { this.$("width").value = width; this.$("height").value = height; this.$("dpr").value = dpr; }
  }

  tell(message, state = "") {
    const output = this.$("status");
    output.textContent = message;
    output.dataset.state = state;
  }
  progress(value, message) {
    const bar = this.$("progress");
    bar.hidden = value == null;
    if (value != null) bar.value = value;
    if (message) this.tell(message, "busy");
  }
  fail(error) {
    this.busy = false;
    this.progress(null);
    this.tell(error?.message || String(error), "error");
    this.root.removeAttribute("aria-busy");
  }
  async guard(work) {
    if (this.busy) throw new Error("Hay una importación en curso. Esperá a que termine.");
    this.busy = true;
    this.root.setAttribute("aria-busy", "true");
    this.runButtons(true, false);
    try { const result = await work(); this.runButtons(false, false); return result; }
    catch (error) { this.runButtons(false, Boolean(this.lastRun)); throw error; }
    finally { this.busy = false; this.root.removeAttribute("aria-busy"); }
  }

  runButtons(running, canRetry) {
    this.root.querySelector('[data-hub="cancel"]').hidden = !(running && this.remote);
    this.root.querySelector('[data-hub="retry"]').hidden = !canRetry;
  }

  async cancel() {
    if (!this.remote) return;
    const { base, id, cancel } = this.remote;
    this.lastRun = null;
    this.tell("Cancelando la importación…", "busy");
    if (cancel) return cancel();
    await fetch(`${base}/api/jobs/${id}`, { method: "DELETE" }).catch(() => {});
  }

  retry() {
    const again = this.lastRun;
    this.root.querySelector('[data-hub="retry"]').hidden = true;
    if (again) return this.run(again);
  }

  async run(action) {
    if (action === "url" || action === "figma-link") this.lastRun = action;
    if (action === "url") return this.importURL();
    if (action === "figma-link") return this.importFigmaLink();
    if (action === "figma-files") return this.$("figma-files").click();
    if (action === "figma-folder") return this.$("figma-folder").click();
    if (action === "html-files") return document.querySelector("#import-files").click();
    if (action === "html-folder") return document.querySelector("#import-folder").click();
    if (action === "html-lab") return document.querySelector('[data-ui-panel="episode-lab"]')?.click();
    if (action === "image-files") return this.$("image-files").click();
    if (action === "image-pair") {
      const panel = document.querySelector("#image-mode");
      panel.open = true;
      panel.querySelector("details")?.setAttribute("open", "");
      return panel.scrollIntoView({ block: "nearest" });
    }
    if (action === "cancel") return this.cancel();
    if (action === "retry") return this.retry();
    if (action === "refresh") { this.forceFresh = true; return this.importURL(); }
    if (action === "open") return this.openPending();
    if (action === "discard") return this.clearPending();
    if (action === "attach") return this.attach();
    if (action === "detach") return this.detach();
    if (action === "open-saved") return this.openSaved();
    if (action === "open-saved-html") return this.openSaved(true);
    if (action === "check-bridge") return this.probe(true);
  }

  /* ---------- Puente local ---------- */
  async probe(announce = false) {
    for (const base of this.bridgeBases) {
      try {
        const response = await fetch(base + "/api/health", { cache: "no-store" });
        const info = await response.json();
        if (info?.name === "AURA BRIDGE") {
          this.bridge = { base, ...info };
          this.$("bridge").textContent = info.playwright ? "Puente local conectado · captura de URL disponible"
            : "Puente conectado, pero falta Playwright (npm install playwright en tools/)";
          this.$("bridge").dataset.state = info.playwright ? "ok" : "warn";
          return this.bridge;
        }
      } catch { /* siguiente candidato */ }
    }
    this.bridge = null;
    const hosted = !/^(?:127\.0\.0\.1|localhost|)$/.test(location.hostname);
    this.$("bridge").textContent = hosted
      ? "Captura por URL: navegador remoto en la nube (Chromium real, vista móvil de 390 px). Pegá la URL pública: la captura arranca sola al pegar. Primera vez ≈ 25–35 s; las fichas ya importadas vuelven al instante."
      : "Puente local no detectado. Abrí AURA STUDIO con su acceso directo («INICIAR-AURA-STUDIO») para activar las capturas";
    this.$("bridge").dataset.state = "off";
    if (announce) this.tell("El puente local no responde. Las capturas de URL y los enlaces de Figma lo necesitan; el resto funciona sin él.", "error");
    return null;
  }

  /* Captura de URL por navegador remoto (nube) cuando no hay puente local. */
  async remoteJob(payload) {
    this.remoteCapture ??= new AuraRemoteCapture();
    const abort = new AbortController();
    this.remote = { cancel: () => abort.abort(), id: "remote" };
    this.runButtons(true, false);
    try {
      return await this.remoteCapture.run(payload.url, { width: payload.width, signal: abort.signal, progress: ({ value, message }) => this.progress(value, message) });
    } finally { this.remote = null; }
  }

  async job(payload) {
    const bridge = await this.probe();
    if (!bridge && payload.type === "url") {
      const caps = await (this.remoteCapture ??= new AuraRemoteCapture()).capabilities();
      if (caps.ok) return this.remoteJob(payload);
      throw new Error("No hay captura disponible: " + caps.reason + " Alternativas: abrí el Studio con el acceso directo (puente local) o importá imágenes / AURA_EPISODE.zip.");
    }
    if (!bridge) throw new Error("Esta importación necesita el servicio local de AURA STUDIO. Abrí el Studio con el acceso directo «AURA STUDIO» (INICIAR-AURA-STUDIO.bat).");
    if (payload.type === "url" && !bridge.playwright) throw new Error("Faltan las dependencias de captura: ejecutá «npm install» dentro de la carpeta tools/ (INICIAR-AURA-STUDIO.bat lo hace solo).");
    const start = await fetch(bridge.base + "/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const { id, error } = await start.json();
    if (!start.ok) throw new Error(error || "El puente rechazó la solicitud.");
    this.remote = { base: bridge.base, id };
    this.runButtons(true, false);
    try {
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 700));
      const state = await (await fetch(`${bridge.base}/api/jobs/${id}`, { cache: "no-store" })).json();
      this.progress(state.progress ?? 0, state.message);
      if (state.state === "error") throw new Error(state.error || "La importación falló.");
      if (state.state === "done") {
        const zip = await fetch(`${bridge.base}/api/jobs/${id}/package.zip`);
        if (!zip.ok) throw new Error("No se pudo descargar el paquete.");
        return { file: new File([await zip.blob()], "AURA_EPISODE.zip", { type: "application/zip" }), summary: state.summary };
      }
    }
    } finally { this.remote = null; }
  }

  async openSeed() {
    const seeded = await StudioSession.lab("seed:bo");
    const record = seeded?.id && await StudioSession.lab("pkg:" + seeded.id);
    if (!record) { await StudioSession.lab("seed:bo", null); if (!(await this.seed())) throw new Error("No se encontró el episodio incluido."); return; }
    if (record.frames && !record.htmlKey) return this.hooks.imageMode.open(record.kind);
    return this.hooks.openHTML(record.htmlKey, "bo");
  }

  /* Contenedor .zip si el servidor lo sirve; si no (alojamiento web que solo publica archivos sueltos), la misma captura como carpeta. */
  async seedItems() {
    const zip = await fetch("examples/beoplay-h100/AURA_EPISODE.zip").catch(() => null);
    if (zip?.ok && !/html/i.test(zip.headers.get("content-type") ?? "")) return [["AURA_EPISODE.zip", new File([await zip.blob()], "AURA_EPISODE.zip")]];
    const index = await fetch("examples/beoplay-h100/pkg/files.json").then(r => r.ok ? r.json() : null).catch(() => null);
    if (!Array.isArray(index?.files)) return null;
    const items = [], root = "examples/beoplay-h100/pkg/";
    for (let i = 0; i < index.files.length; i += 8) {
      items.push(...await Promise.all(index.files.slice(i, i + 8).map(async ({ path, src, enc }) => {
        const response = await fetch(root + src);
        if (!response.ok) throw new Error("Falta el recurso " + path + " del episodio incluido.");
        const blob = enc === "b64" ? new Blob([Uint8Array.from(atob((await response.text()).trim()), c => c.charCodeAt(0))]) : await response.blob();
        return [path, new File([blob], path.split("/").pop())];
      })));
      this.progress(0.1 + 0.1 * Math.min(1, (i + 8) / index.files.length), "Descargando el episodio incluido…");
    }
    return items;
  }

  /* Episodio de fábrica: BANG & OLUFSEN · BEOPLAY H100 (captura auténtica empaquetada). Se guarda una sola vez. */
  async seed() {
    if (await StudioSession.lab("seed:bo")) return false;
    const items = await this.seedItems();
    if (!items) return false;
    this.seeding = true;
    try {
      this.progress(0.1, "Preparando el episodio BANG & OLUFSEN · BEOPLAY H100…");
      await this.prepare(items, "Incluido en el Studio");
      this.pending.mode = "html";
      this.root.querySelector('input[name="hub-mode"][value="html"]').checked = true;
      await this.openPending();
      const index = (await StudioSession.lab("pkg:index")) ?? [];
      await StudioSession.lab("seed:bo", { at: new Date().toISOString(), id: index.at(-1)?.id });
    } catch (error) { this.fail(error); return false; }
    finally { this.seeding = false; }
    return true;
  }

  /* ---------- Entradas ---------- */
  urlPayload(url) {
    return { type: "url", url, device: this.$("device").value === "desktop" ? "desktop" : "mobile",
      width: Number(this.$("width").value), height: Number(this.$("height").value), dpr: Number(this.$("dpr").value),
      capture: this.$("capture").value, hideOverlays: this.$("overlays").checked };
  }

  /* Captura anticipada (solo con navegador remoto; el puente local ya es inmediato). Un solo trabajo por URL y configuración. */
  async warm() {
    const url = this.$("url").value.trim();
    if (!url || this.bridge || this.busy) return;
    try { AuraRemoteCapture.validate(url); } catch { return; }
    const payload = this.urlPayload(url), key = AuraCaptureCache.key(payload);
    if (this.warming?.key === key || await AuraCaptureCache.get(key)) return;
    const caps = await (this.remoteCapture ??= new AuraRemoteCapture()).capabilities();
    if (!caps.ok) return;
    const entry = { key, progress: null };
    entry.promise = this.remoteCapture.run(url, { width: payload.width, progress: info => entry.progress?.(info) })
      .then(result => { AuraCaptureCache.put(key, result.file, result.summary); return result; });
    entry.promise.catch(() => { if (this.warming === entry) this.warming = null; });
    this.warming = entry;
  }

  async importURL() {
    const url = this.$("url").value.trim();
    if (!url) throw new Error("Pegá la URL de la ficha, por ejemplo https://tienda.com/producto.");
    return this.guard(async () => {
      this.clearPending();
      this.progress(0.01, "Conectando con el puente local…");
      const payload = this.urlPayload(url);
      const key = AuraCaptureCache.key(payload), fresh = this.forceFresh; this.forceFresh = false;
      const hit = fresh ? null : await AuraCaptureCache.get(key);
      if (hit) this.progress(0.6, "Ficha recuperada de la memoria del Studio (instantáneo). Usá «Actualizar desde la web» para capturarla de nuevo.");
      else this.progress(0.01, "Conectando con el puente local…");
      const early = !hit && !fresh && this.warming?.key === key ? this.warming : null;
      let got = hit;
      if (early) {
        this.progress(0.1, "La captura ya estaba en marcha desde que pegaste la URL…");
        const abort = new Promise((_, reject) => { this.remote = { cancel: () => { early.progress = null; reject(new Error("Importación cancelada.")); }, id: "remote" }; });
        this.runButtons(true, false); early.progress = ({ value, message }) => this.progress(value, message);
        try { got = await Promise.race([early.promise, abort]); } catch (error) { if (/cancelada/i.test(error.message)) throw error; got = null; } finally { this.remote = null; early.progress = null; }
        if (this.warming === early) this.warming = null;
      }
      const { file, summary } = got ?? await this.job(payload);
      if (!hit && !got) AuraCaptureCache.put(key, file, summary);
      this.lastURLKey = key;
      this.root.querySelector('[data-hub="refresh"]').hidden = false;
      await this.prepare([[file.name, file]], "URL", summary);
    });
  }

  async importFigmaLink() {
    const url = this.$("figma-url").value.trim();
    if (!url) throw new Error("Pegá el enlace de Figma (clic derecho sobre el frame → Copiar enlace de la selección).");
    const token = this.$("figma-token").value.trim();
    if (!token) throw new Error("Hace falta un token personal de Figma con permiso de lectura. Se envía solo al puente local y no se guarda.");
    return this.guard(async () => {
      this.clearPending();
      this.progress(0.01, "Conectando con Figma…");
      const { file, summary } = await this.job({ type: "figma", url, token, scale: Number(this.$("figma-scale").value), svg: this.$("figma-svg").checked });
      await this.prepare([[file.name, file]], "Figma", summary);
    });
  }

  async files(input, label) {
    const items = Array.from(input.files, file => [file.webkitRelativePath?.replace(/^[^/]+\//, "") || file.name, file]);
    input.value = "";
    if (!items.length) return;
    return this.guard(async () => {
      this.clearPending();
      this.progress(0.05, "Leyendo los archivos…");
      await this.prepare(items, label);
    }).catch(error => this.fail(error));
  }

  /* Lee, valida y previsualiza; nada se guarda hasta pulsar «Abrir en el estudio». */
  async prepare(items, label, summary) {
    this.progress(0.1, "Validando el paquete…");
    const pkg = await AuraPackage.read(items);
    if (!pkg.frames.length && !pkg.html) throw new Error("El paquete no contiene frames ni una ficha HTML.");
    const fidelity = pkg.manifest.fidelity;
    const structured = Boolean(pkg.html);
    const fidelityOk = (pkg.manifest.quality?.level !== "fail") && (typeof fidelity?.score === "number" ? fidelity.score >= 0.85 : structured && !pkg.frames.length);
    this.pending = { pkg, label, summary, mode: pkg.frames.length && (!structured || !fidelityOk) ? "scenes" : "html", urls: [] };
    this.preview();
    this.progress(null);
    this.tell(`Importación lista para revisar: ${pkg.frames.length} frames${structured ? " + ficha HTML" : ""}.`, "ok");
  }

  preview() {
    const { pkg, mode } = this.pending;
    const card = this.$("preview");
    card.hidden = false;
    const origin = pkg.source?.type === "url" ? "URL · " + new URL(pkg.source.url).host
      : pkg.source?.type === "figma" ? "Figma · archivo " + (pkg.source.fileKey ?? "") : "Archivos importados";
    this.$("preview-title").textContent = pkg.manifest.name || "Episodio importado";
    const pairs = pkg.pairs.filter(pair => pair.proposal).length;
    const nodes = pkg.frames.reduce((total, frame) => total + frame.nodes.length, 0);
    const fidelity = pkg.manifest.fidelity;
    const lines = [origin,
      pkg.frames.length ? `${pkg.frames.length} frames · ${pairs} parejas original/propuesta · ${nodes} bloques con geometría` : "Sin frames visuales",
      pkg.source?.viewport ? `Viewport ${pkg.source.viewport.width}×${pkg.source.viewport.height} @${pkg.source.viewport.deviceScaleFactor}x` : "",
      pkg.html ? `HTML estructurado (${pkg.manifest.html?.assets ?? "—"} recursos locales)` : "",
      typeof fidelity?.score === "number" ? `Fidelidad del HTML frente a la página real: ${Math.round(fidelity.score * 100)} %` : ""].filter(Boolean);
    this.$("preview-info").replaceChildren(...lines.map(line => Object.assign(document.createElement("li"), { textContent: line })));
    this.pending.urls = [];
    Promise.all(pkg.frames.slice(0, 6).map(frame => this.thumbnail(frame.blob))).then(urls => {
      if (!this.pending || this.pending.pkg !== pkg) return;
      this.$("thumbs").replaceChildren(...urls.map((url, index) => Object.assign(document.createElement("img"),
        { src: url, alt: pkg.frames[index].name, height: 96 })));
    }).catch(() => {});
    this.showQuality(pkg.manifest.quality);
    const modeBox = this.$("mode");
    modeBox.hidden = !(pkg.html && pkg.frames.length);
    this.root.querySelector(`input[name="hub-mode"][value="${mode}"]`).checked = true;
    this.$("mode-note").textContent = typeof fidelity?.score === "number" && fidelity.score < 0.85
      ? "La fidelidad del HTML estático es baja: se recomienda la captura visual fiel (imágenes de alta resolución con geometría)."
      : "";
    this.fillAssign(pkg);
    this.$("open").textContent = pkg.frames.length && !pkg.html ? "Abrir escenas en el estudio" : "Abrir en el estudio";
  }

  /* Aviso automático de fidelidad: una importación con diferencias nunca se presenta como correcta. */
  showQuality(quality) {
    const box = this.$("quality");
    if (!box) return;
    const issues = (quality?.issues ?? []).filter(item => item.severity !== "info");
    box.hidden = !issues.length;
    box.dataset.level = quality?.level ?? "ok";
    box.replaceChildren();
    if (!issues.length) return;
    const title = document.createElement("strong");
    title.textContent = quality.level === "fail"
      ? "⚠ Esta ficha no se pudo reproducir fielmente"
      : "⚠ Importación con diferencias respecto a la página real";
    const list = document.createElement("ul");
    for (const item of issues.slice(0, 6)) { const li = document.createElement("li"); li.textContent = item.message; list.append(li); }
    box.append(title, list);
    if (quality.advice) { const p = document.createElement("p"); p.textContent = quality.advice; box.append(p); }
  }

  /* Miniatura como data: URL (la CSP del Studio solo admite data: para imágenes). */
  async thumbnail(blob) {
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(96, 192);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, 96, Math.max(1, Math.round(bitmap.height * 96 / bitmap.width)));
    bitmap.close();
    const out = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.7 });
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(out); });
  }

  clearPending() {
    this.pending = null;
    this.$("preview").hidden = true;
  }

  /* ---------- Guardado y apertura ---------- */
  async openPending() {
    if (!this.pending) throw new Error("Importá primero una ficha o un paquete.");
    const mode = this.root.querySelector('input[name="hub-mode"]:checked')?.value ?? this.pending.mode;
    return this.guard(async () => {
      const { pkg, label } = this.pending;
      const id = (pkg.manifest.id || "importado").replace(/[^a-z0-9._-]/gi, "-").slice(0, 70) + "-" + Date.now().toString(36);
      const kind = "pkg:" + id;
      const record = { id, kind, name: pkg.manifest.name || "Episodio importado", source: pkg.source, label, createdAt: new Date().toISOString(),
        frames: pkg.frames.length, fidelity: pkg.manifest.fidelity };
      let project = null;
      if (pkg.frames.length) {
        this.progress(0.15, "Analizando el encuadre y las regiones…");
        project = await AuraPackage.toProject(pkg, this.hooks.imageMode.detector, { name: record.name, report: message => this.progress(null, message) });
        project.packageId = id;
      }
      if (pkg.html) {
        this.progress(0.6, "Guardando la ficha HTML y sus recursos…");
        record.htmlKey = await this.hooks.saveHTML(pkg.html.files, record.name);
      }
      await this.hooks.store(kind, project);
      await StudioSession.lab("pkg:" + id, record);
      const index = (await StudioSession.lab("pkg:index")) ?? [];
      await StudioSession.lab("pkg:index", [...index.filter(item => item.id !== id), { id, name: record.name, label, createdAt: record.createdAt,
        scenes: project?.scenes.length ?? 0, html: Boolean(pkg.html) }]);
      this.progress(0.85, "Abriendo en el estudio…");
      if (mode === "html" && pkg.html) await this.hooks.openHTML(record.htmlKey, this.seeding ? "bo" : undefined);
      else if (project) await this.hooks.imageMode.adopt(kind, project);
      this.clearPending();
      this.progress(null);
      const q = pkg.manifest.quality, flagged = (q?.issues ?? []).some(item => item.severity !== "info");
      this.tell(`Episodio «${record.name}» guardado y abierto${mode === "html" && pkg.html ? " como HTML estructurado." : " como escenas visuales."}`
        + (flagged ? ` ⚠ ${q.level === "fail" ? "No se reprodujo fielmente" : "Con diferencias respecto a la página real"}: ${q.issues.find(item => item.severity !== "info").message}` : ""), flagged ? "warn" : "ok");
      await this.loadSaved();
    });
  }

  /* Emparejamiento original / propuesta (Penpot, Figma o imágenes): por nombre cuando es inequívoco; si no, la usuaria elige
     el tablero y el destino (escena del episodio visual abierto, o la ficha HTML original abierta). Nunca por orden a ciegas. */
  fillAssign(pkg) {
    const imageMode = this.hooks.imageMode, episode = this.hooks.htmlEpisode?.();
    const visual = imageMode.active && /^pkg:/.test(imageMode.kind ?? ""), html = !imageMode.active && Boolean(episode);
    const box = this.$("assign-box"), frames = this.$("assign-frame"), target = this.$("assign");
    const can = Boolean(pkg.frames.length && (visual || html));
    this.$("attach").hidden = box.hidden = !can;
    if (!can) return;
    const preferred = pkg.frames.find(frame => AuraPackage.classifyName(frame.name).role === "proposal") ?? pkg.frames[0];
    frames.replaceChildren(...pkg.frames.map(frame => new Option(`${frame.name} · ${frame.width}×${frame.height}`, frame.id)));
    frames.value = preferred.id;
    if (visual) {
      const matches = AuraPackage.nameMatches(imageMode.project, pkg);
      target.replaceChildren(...(matches.length ? [new Option(`Por nombre · ${matches.map(([scene, frame]) => `${scene.name} ← ${frame.name}`).join(" · ")}`.slice(0, 140), "auto")] : []),
        ...imageMode.project.scenes.map(scene => new Option(`Escena «${scene.name}»${scene.sides.length > 1 ? " · reemplaza su propuesta" : ""}`, "scene:" + scene.id)));
      target.value = matches.length ? "auto" : "scene:" + imageMode.scene.id;
      this.$("attach").textContent = "Asociar propuesta";
    } else {
      target.replaceChildren(new Option(`Ficha original «${episode.product ?? episode.id}» (antes y después con Comparar)`, "html"));
      this.$("attach").textContent = "Asociar propuesta a la ficha original";
    }
    const sync = () => { frames.disabled = target.value === "auto"; };
    target.onchange = sync; sync();
  }

  async attach() {
    if (!this.pending) throw new Error("Importá primero las propuestas.");
    const { imageMode, detector } = { imageMode: this.hooks.imageMode, detector: this.hooks.imageMode.detector };
    const choice = this.$("assign").value, frameId = this.$("assign-frame").value;
    if (choice === "html") {
      const episode = this.hooks.htmlEpisode?.();
      if (!episode || imageMode.active) throw new Error("Abrí antes la ficha original (HTML) a la que pertenece la propuesta.");
      return this.guard(async () => {
        const frame = this.pending.pkg.frames.find(item => item.id === frameId) ?? this.pending.pkg.frames[0];
        this.progress(0.3, `Analizando «${frame.name}» (geometría, OCR y detección)…`);
        const side = await AuraPackage.makeSide(frame, detector);
        await StudioSession.lab("proposal:html:" + episode.id, { name: frame.name, side, at: Date.now() });
        this.hooks.proposalChanged?.();
        this.clearPending();
        this.progress(null);
        this.tell(`Propuesta «${frame.name}» asociada a «${episode.product ?? episode.id}». Comparar (C) muestra el antes y después.`, "ok");
      });
    }
    if (!imageMode.active || !/^pkg:/.test(imageMode.kind ?? "")) throw new Error("Abrí antes un episodio importado para añadirle las propuestas.");
    return this.guard(async () => {
      this.progress(0.2, "Asignando propuestas a las escenas…");
      const assign = choice.startsWith("scene:") ? { sceneId: choice.slice(6), frameId } : undefined;
      const matched = await AuraPackage.attachProposals(imageMode.project, this.pending.pkg, detector, { assign });
      if (!matched.length) throw new Error("Ningún tablero coincide por nombre con las escenas. Elegí la escena en «Asociar con».");
      await imageMode.show(imageMode.scene.id, imageMode.project.side, { quiet: true });
      await imageMode.persist();
      this.clearPending();
      this.progress(null);
      this.tell(`Propuestas añadidas a ${matched.length} escenas: ${matched.map(item => item.scene).join(", ")}.`, "ok");
    });
  }

  async detach() {
    const episode = this.hooks.htmlEpisode?.();
    if (!episode || !await StudioSession.lab("proposal:html:" + episode.id)) { this.tell("La ficha abierta no tiene un diseño asociado."); return; }
    await StudioSession.lab("proposal:html:" + episode.id, null);
    this.hooks.proposalChanged?.();
    this.tell(`Se quitó el diseño asociado a «${episode.product ?? episode.id}».`, "ok");
  }

  async loadSaved() {
    const index = (await StudioSession.lab("pkg:index")) ?? [];
    const select = this.$("saved");
    const current = select.value;
    select.replaceChildren(new Option(index.length ? "Elegí un episodio importado" : "Todavía no hay episodios importados", ""),
      ...[...index].reverse().map(item => new Option(`${item.name} · ${[item.scenes ? item.scenes + " escenas" : "", item.html ? "HTML" : ""].filter(Boolean).join(" + ")}`, item.id)));
    select.value = index.some(item => item.id === current) ? current : "";
    this.updateSaved();
  }

  updateSaved() {
    const has = Boolean(this.$("saved").value);
    this.$("open-saved").disabled = this.$("open-saved-html").disabled = !has;
  }

  async openSaved(forceHTML = false) {
    const id = this.$("saved").value;
    const record = id && await StudioSession.lab("pkg:" + id);
    if (!record) throw new Error("Elegí un episodio importado.");
    return this.guard(async () => {
      this.progress(0.3, "Recuperando el episodio…");
      if ((forceHTML || !record.frames) && record.htmlKey) await this.hooks.openHTML(record.htmlKey);
      else await this.hooks.imageMode.open(record.kind);
      this.progress(null);
      this.tell(`«${record.name}» recuperado${forceHTML ? " como HTML." : "."}`, "ok");
    });
  }
}
