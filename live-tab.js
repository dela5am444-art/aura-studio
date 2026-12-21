"use strict";

/* AURA LIVE TAB · «Transmitir pestaña».
   Fuente de imagen más del Modo Imagen (kind "live"): getDisplayMedia → <video> oculto → <canvas> dentro de la escena.
   Las herramientas existentes (lápiz, zoom, spotlight, formatos) trabajan sobre ese lienzo igual que sobre una captura.
   «Congelar» convierte el fotograma en una captura real (PNG): rayos X, revelar y «Predicción de atención» funcionan sobre ella.
   Estados: idle → live ⇄ frozen → stopped (o error). Sin dependencias; la captura es la API nativa del navegador. */

const AURA_LIVE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const AURA_LIVE_MSG = {
  browser: "Esta función necesita Chrome de escritorio.",
  insecure: "Transmitir pestaña necesita HTTPS o localhost.",
  policy: "Este visor no permite compartir pantalla. Abrí el Studio en su propia pestaña de Chrome.",
  framed: "Esta vista no permite compartir pantalla. Abrí el Studio en su propia pestaña.",
  notAllowed: "Chrome no dio permiso para compartir la pestaña. Abrí el Studio en una pestaña propia de http://localhost y volvé a intentar.",
  notSupported: "Este navegador no soporta captura de pestañas. Usá Chrome de escritorio.",
  aborted: "Cancelaste la elección de pestaña. No pasa nada, podés volver a intentar.",
  denied: "No se pudo transmitir la pestaña. Volvé a tocar «Transmitir pestaña» y elegí una pestaña.",
  ended: "La transmisión terminó. Volviste al modo anterior.",
  self: "Elegí otra pestaña, no la del Studio.",
  noFrames: "No llegan fotogramas de la pestaña. Probá cambiar de pestaña o usar «Cambiar pestaña».",
  black: "Chrome envía imagen negra de esa pestaña. Probá con otra pestaña, o poné la pestaña transmitida visible en otra ventana.",
  sharp: "Para mejor nitidez, agrandá la ventana de la pestaña que transmitís o hacé zoom en esa pestaña (Ctrl +)."
};

class AuraLiveTab {
  constructor({ imageMode, frame, canvas, stage, studio, restore, ready, getDisplayMedia }) {
    Object.assign(this, { imageMode, frame, canvas, stage, studio, restore, loaded: ready ?? (() => true) });
    this.pick = getDisplayMedia ?? (constraints => navigator.mediaDevices.getDisplayMedia(constraints));
    this.state = "idle";          // idle | live | frozen | stopped | error
    this.crop = this.loadCrop();   // {x,y,w,h} normalizado sobre el vídeo completo
    this.frames = 0;
    this.listeners = new AbortController();
    imageMode.onswitch = kind => { if (kind !== "live" && this.active && !this.stopping) this.stop({ silent: true, restore: false }); };
    this.build();
    this.reflect();
  }

  get active() { return this.state === "live" || this.state === "frozen"; }

  /* ---- compatibilidad ---- */
  static framed() { try { return window.self !== window.top; } catch { return true; } }

  /* Mensaje concreto según el error real de getDisplayMedia; los desconocidos se muestran tal cual (name: message). */
  static explain(error) {
    const name = error?.name ?? "Error", detail = error?.message ?? "";
    if (name === "NotAllowedError") return AURA_LIVE_MSG.notAllowed + (detail ? " (" + name + ": " + detail + ")" : "");
    if (name === "NotSupportedError") return AURA_LIVE_MSG.notSupported;
    if (name === "AbortError") return AURA_LIVE_MSG.aborted;
    return name + ": " + detail;
  }

  static support() {
    if (AuraLiveTab.framed()) return { ok: false, framed: true, message: AURA_LIVE_MSG.framed };
    if (!window.isSecureContext) {
      console.warn("[AURA live-tab] getDisplayMedia exige HTTPS o localhost; esta página no es un contexto seguro.");
      return { ok: false, message: AURA_LIVE_MSG.insecure };
    }
    const brands = navigator.userAgentData?.brands?.map(b => b.brand) ?? [];
    const chromium = brands.some(b => /Chrom|Edge/i.test(b)) || /Chrome\/|Edg\//.test(navigator.userAgent);
    if (!navigator.mediaDevices?.getDisplayMedia || !chromium || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) {
      return { ok: false, message: AURA_LIVE_MSG.browser };
    }
    if (document.permissionsPolicy?.allowsFeature && !document.permissionsPolicy.allowsFeature("display-capture")) {
      return { ok: false, message: AURA_LIVE_MSG.policy };
    }
    return { ok: true };
  }

  /* ---- interfaz ---- */
  build() {
    const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? "" });
    this.startButton = make("button", "", "Transmitir pestaña");
    this.startButton.type = "button";
    this.startButton.id = "live-start";
    this.startButton.title = "Mostrar en vivo una pestaña de Chrome (ChatGPT, una tienda, cualquier sitio)";
    const tools = document.querySelector(".stage-tools");
    tools?.insertBefore(this.startButton, document.getElementById("record"));
    this.status = Object.assign(document.createElement("span"), { className: "live-status", hidden: true });
    this.status.setAttribute("role", "status");
    this.startButton.after(this.status);
    this.startButton.addEventListener("click", () => this.start());

    this.bar = make("div", "live-bar");
    this.bar.hidden = true;
    this.bar.setAttribute("role", "toolbar");
    this.bar.setAttribute("aria-label", "Transmisión de pestaña");
    this.badge = make("span", "live-badge", "EN VIVO");
    this.buttons = {};
    const defs = [["freeze", "Congelar (Q)"], ["switch", "Cambiar pestaña"], ["crop", "Recortar zona"], ["reset", "Quitar recorte"],
      ["badge", "Ocultar «EN VIVO»"], ["diag", "Diagnóstico"], ["stop", "Detener transmisión"]];
    this.bar.append(this.badge);
    for (const [key, label] of defs) {
      const button = make("button", "", label);
      button.type = "button";
      button.dataset.liveAction = key;
      this.buttons[key] = button;
      this.bar.append(button);
    }
    this.note = make("span", "live-note");
    this.note.setAttribute("role", "status");
    this.diag = make("span", "live-diag");
    this.diag.hidden = localStorage.getItem("aura-live-diag") === "0";
    this.bar.append(this.note, this.diag);
    this.stage.append(this.bar);
    this.bar.addEventListener("click", event => {
      const action = event.target.closest("[data-live-action]")?.dataset.liveAction;
      if (action) this.act(action);
    });
    const { signal } = this.listeners;
    document.addEventListener("keydown", event => this.key(event), { signal });
    this.frame.addEventListener("load", () => this.attachKeys());
  }

  attachKeys() {
    try { this.frame.contentDocument?.addEventListener("keydown", event => this.key(event)); } catch { /* sin acceso */ }
  }

  key(event) {
    if (!this.active || event.ctrlKey || event.metaKey || event.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName) || event.target?.isContentEditable) return;
    // F, H y G ya son «Primer pantallazo» y «Gancho»: congelar usa Q (G es el borrador del lápiz). El modo limpio ya es «Modo grabación».
    if (event.key.toLowerCase() === "q") { event.preventDefault(); this.toggleFreeze().catch(error => this.say(error.message)); }
  }

  act(action) {
    const run = {
      freeze: () => this.toggleFreeze(), switch: () => this.switchTab(), crop: () => this.beginCrop(), reset: () => this.setCrop(this.fullCrop()),
      badge: () => { this.bar.dataset.noBadge = this.bar.dataset.noBadge ? "" : "1"; this.reflect(); }, stop: () => this.stop(),
      diag: () => { this.diag.hidden = !this.diag.hidden; localStorage.setItem("aura-live-diag", this.diag.hidden ? "0" : "1"); this.reflect(); }
    }[action];
    Promise.resolve(run?.()).catch(error => this.say(error.message));
  }

  say(message) { this.note.textContent = message ?? ""; this.noteStamp = Date.now(); }

  reflect() {
    const support = AuraLiveTab.support();
    this.startButton.hidden = this.active;
    // Hasta que el Studio termina de cargar el episodio inicial, una transmisión se cancelaría sola al reemplazar la escena.
    const loading = !this.active && !this.loaded();
    this.startButton.disabled = (!support.ok && !support.framed) || loading;
    this.startButton.title = loading ? "Cargando el Studio…" : support.ok ? "Mostrar en vivo una pestaña de Chrome (ChatGPT, una tienda, cualquier sitio)" : support.message;
    this.bar.hidden = !this.active;
    this.studio.dataset.live = this.active ? this.state : "";
    this.badge.hidden = this.state !== "live" || Boolean(this.bar.dataset.noBadge);
    this.buttons.freeze.textContent = this.state === "frozen" ? "Descongelar (Q)" : "Congelar (Q)";
    this.buttons.freeze.setAttribute("aria-pressed", String(this.state === "frozen"));
    this.buttons.crop.disabled = this.state === "frozen";
    this.buttons.reset.disabled = this.isFull();
    this.buttons.badge.textContent = this.bar.dataset.noBadge ? "Mostrar «EN VIVO»" : "Ocultar «EN VIVO»";
    this.buttons.diag.setAttribute("aria-pressed", String(!this.diag.hidden));
  }

  /* ---- ciclo de vida ---- */
  /* getDisplayMedia se invoca de forma síncrona dentro del clic (sin await ni timers antes): Chrome exige ese gesto. */
  request() {
    let promise;
    try {
      promise = this.pick({ video: { displaySurface: "browser" }, audio: false, preferCurrentTab: false, selfBrowserSurface: "exclude", surfaceSwitching: "include" });
    } catch (error) { promise = Promise.reject(error); }
    return promise.then(stream => {
      // Mejor calidad una vez concedida la captura (no se pide antes para no alterar el selector); si el navegador no lo admite, se ignora.
      stream.getVideoTracks()[0]?.applyConstraints?.({ frameRate: { ideal: 30, max: 60 } }).catch(() => {});
      return stream;
    }, error => {
      console.error("[live-tab]", error?.name, error?.message);
      this.lastError = { name: error?.name, message: error?.message };
      this.report(AuraLiveTab.explain(error), { error: true });
      return null;
    });
  }

  start({ picker = false } = {}) {
    if (this.starting) return Promise.resolve();
    if (this.external && !picker) { this.hintExternal(); return Promise.resolve(); }
    if (AuraLiveTab.framed()) { this.notifyFramed(); return Promise.resolve(); }
    const support = AuraLiveTab.support();
    if (!support.ok) { this.report(support.message, { error: true }); return Promise.resolve(); }
    this.starting = true;
    this.report("");
    const asked = this.request();        // ← se ejecuta dentro del clic, antes de cualquier await
    this.origin = "getDisplayMedia";
    return this.finishStart(asked);
  }

  /* Corriendo como extensión: la captura nace en el ícono de AURA de la pestaña elegida. Respaldo: el selector de Chrome. */
  hintExternal() {
    this.report(this.external.hint, { error: false });
    const fallback = Object.assign(document.createElement("button"), { type: "button", textContent: "Usar el selector de Chrome", className: "live-open" });
    fallback.addEventListener("click", () => (this.active ? this.switchTab({ picker: true }) : this.start({ picker: true })));
    this.status.append(" ", fallback);
    if (this.active) this.say(this.external.hint);
  }

  /* Stream que llega desde afuera (extensión, tabCapture). Si ya hay transmisión, reemplaza la fuente sin recargar. */
  async startWith(stream, { origin = "externo", title = "" } = {}) {
    this.origin = origin;
    this.title = title;
    this.report("");
    if (this.active) {
      await this.attach(stream);
      this.frames = 0; this.warnedEmpty = false;
      if (this.state === "frozen") await this.unfreeze(); else { this.resized(); this.watch(); }
      this.say(title ? "Transmitiendo: " + title : "Pestaña cambiada.");
      return;
    }
    if (this.starting) { stream.getTracks().forEach(t => t.stop()); return; }
    this.starting = true;
    await this.finishStart(Promise.resolve(stream));
    if (this.state === "live" && title) this.say("Transmitiendo: " + title);
  }

  async finishStart(asked) {
    try {
      const stream = await asked;
      if (!stream) return;
      await this.attach(stream);
      const previous = this.imageMode.active ? this.imageMode.kind : null;
      this.previous = previous === "live" ? this.previous : previous;
      const side = this.makeSide();
      const project = { name: "Pestaña en vivo", copy: {}, scene: "live", side: 0, scenes: [{ id: "live", name: "Pestaña en vivo", sides: [side] }] };
      this.imageMode.projects.delete("live");
      this.state = "live";
      await this.imageMode.adopt("live", project);
      this.attachKeys();
      this.frames = 0;
      this.reportedPaint = false;
      this.say("");
      this.loop();
      this.watch();
    } catch (error) {
      console.error("[live-tab]", error?.name, error?.message);
      this.release();
      this.state = "error";
      this.report(AuraLiveTab.explain(error), { error: true });
    } finally {
      this.starting = false;
      this.reflect();
    }
  }

  /* Estado visible junto al botón (no desaparece solo) + aviso flotante. */
  report(message, { error = false } = {}) {
    this.status.textContent = message ?? "";
    this.status.dataset.error = error ? "1" : "";
    this.status.hidden = !message;
    if (message) this.toast(message);
  }

  notifyFramed() {
    this.report(AURA_LIVE_MSG.framed, { error: true });
    const open = Object.assign(document.createElement("button"), { type: "button", textContent: "Abrir en pestaña nueva", className: "live-open" });
    // Abre ESTA misma página como pestaña de nivel superior (ahí Chrome sí permite compartir pantalla).
    const go = () => { const w = window.open(location.href, "_blank"); if (!w) this.report(AURA_LIVE_MSG.framed + " El navegador bloqueó la ventana nueva: copiá la dirección de esta página y abrila en una pestaña propia, o usá el lanzador local INICIAR-STUDIO.bat.", { error: true }); };
    open.addEventListener("click", go);
    this.toastNode?.append(open);
    const second = open.cloneNode(true);
    second.addEventListener("click", go);
    this.status.append(" ", second);
  }

  toast(message) {
    if (!message) return;
    this.toastNode ??= Object.assign(document.createElement("div"), { className: "live-toast" });
    this.toastNode.textContent = message;
    this.toastNode.setAttribute("role", "status");
    this.stage.append(this.toastNode);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastNode.remove(), 12000);
  }

  /* Conecta el stream: vídeo oculto + escucha del fin de la captura («Dejar de compartir», pestaña cerrada). */
  async attach(stream) {
    const log = (...a) => console.log("[live-tab]", ...a);
    const video = this.video ?? Object.assign(document.createElement("video"), { muted: true, playsInline: true, autoplay: true });
    video.muted = true; video.playsInline = true; video.autoplay = true;
    video.className = "live-video";
    video.setAttribute("aria-hidden", "true");
    if (!video.isConnected) document.body.append(video);   // en el DOM y dentro de la pantalla (no display:none ni fuera de vista)
    this.video = video;
    const old = this.stream;
    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    log("stream recibido", stream.id, "pistas de video:", stream.getVideoTracks().length);
    log("pista", track.label, "readyState:", track.readyState, "settings:", JSON.stringify(track.getSettings()));
    track.addEventListener("ended", () => { log("pista ended"); if (this.stream === stream) this.stop({ message: AURA_LIVE_MSG.ended }); });
    video.onloadedmetadata = () => log("loadedmetadata", video.videoWidth + "x" + video.videoHeight, video.videoWidth > 0 && video.videoHeight > 0 ? "OK" : "TAMAÑO CERO: el video no recibió el stream");
    video.onplaying = () => log("playing");
    video.onresize = () => { log("resize", video.videoWidth + "x" + video.videoHeight); this.resized(); };
    video.srcObject = stream;
    const played = video.play().then(() => log("video.play() ok"), error => { log("video.play() falló:", error.name, error.message); this.report("No se pudo reproducir el video de la pestaña: " + error.name + ": " + error.message, { error: true }); });
    this.startReader(track);
    if (!this.reader && video.requestVideoFrameCallback) {
      const count = () => { if (this.video !== video || this.stream !== stream) return; this.frames++; if (this.mode === "video") this.dirty = true; video.requestVideoFrameCallback(count); };
      video.requestVideoFrameCallback(count);
    }
    if (video.readyState < 2) await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      setTimeout(() => reject(Error("El vídeo de la pestaña no arrancó.")), 8000);
    });
    await played;
    log("listo", video.videoWidth + "x" + video.videoHeight, "readyState:", video.readyState, "pista:", track.readyState);
    old?.getTracks().forEach(t => t.stop());
  }

  /* Lee los fotogramas directo de la pista (no depende de que el <video> se pinte en pantalla). Si el navegador no lo ofrece, se usa el <video>. */
  startReader(track) {
    this.stopReader();
    if (!window.MediaStreamTrackProcessor) { console.log("[live-tab] MediaStreamTrackProcessor no disponible: se usa <video>"); return; }
    try {
      const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
      this.reader = reader;
      (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (this.reader !== reader) { value.close(); break; }
            this.latest?.close();
            this.latest = value; this.frames++; this.dirty = true;
          }
        } catch (error) { console.log("[live-tab] lector de pista terminó:", error.name, error.message); }
      })();
      console.log("[live-tab] lectura directa de la pista activa (MediaStreamTrackProcessor)");
    } catch (error) { console.log("[live-tab] no se pudo crear el lector:", error.name, error.message); this.reader = null; }
  }

  stopReader() {
    const reader = this.reader; this.reader = null;
    reader?.cancel().catch(() => {});
    this.latest?.close(); this.latest = null;
  }

  /* Fuente de píxeles: el último fotograma de la pista, o el <video>. Tamaño real en `size`. */
  source() {
    const mode = this.mode ?? "pista", v = this.video;
    if (mode === "pista" && this.latest) return { node: this.latest, w: this.latest.displayWidth, h: this.latest.displayHeight };
    if (mode === "grab" && this.bitmap) return { node: this.bitmap, w: this.bitmap.width, h: this.bitmap.height };
    return v && v.readyState >= 2 && v.videoWidth ? { node: v, w: v.videoWidth, h: v.videoHeight } : null;
  }

  async switchTab({ picker = false } = {}) {
    if (this.external && !picker) { this.hintExternal(); return; }
    const stream = await this.request();
    if (!stream) return;
    await this.attach(stream);
    this.origin = "getDisplayMedia";
    this.frames = 0; this.warnedEmpty = false;
    this.resized();
    this.watch();
    this.say("Pestaña cambiada. Se conservaron el recorte y el formato.");
  }

  /* ---- diagnóstico visible + salida automática si la fuente entrega imagen negra ---- */
  brightness() {
    const src = this.source();
    if (!src) return -1;
    const { sx, sy, w, h } = this.pixels();
    const t = document.createElement("canvas"); t.width = t.height = 24;
    const g = t.getContext("2d", { willReadFrequently: true }); g.drawImage(src.node, sx, sy, w, h, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data; let max = 0;
    for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
    return max;
  }

  watch() {
    clearInterval(this.watcher);
    this.mode = this.reader ? "pista" : "video"; this.blackTicks = 0; this.quietTicks = 0; this.lastFrames = -1; this.emptyTicks = 0;
    this.watcher = setInterval(() => {
      if (this.state !== "live" || !this.video) return;
      const track = this.stream?.getVideoTracks()[0], src = this.source(), b = this.brightness();
      this.diag.textContent = `${this.origin ?? "?"} · ${src ? src.w + "×" + src.h : "sin fotograma"} · fotogramas ${this.frames} · fuente ${this.mode} · pista ${track?.readyState}${track?.muted ? " (muted)" : ""} · brillo ${b}`;
      this.quietTicks = this.frames === this.lastFrames ? this.quietTicks + 1 : 0; this.lastFrames = this.frames;
      this.emptyTicks = this.frames === 0 ? this.emptyTicks + 1 : 0;
      if (this.emptyTicks >= 6 && !this.warnedEmpty) {
        this.warnedEmpty = true;
        console.log("[live-tab] 3 s sin fotogramas de la pestaña");
        this.say(AURA_LIVE_MSG.noFrames);
      }
      if (this.quietTicks === 4 && this.frames && !this.warnedQuiet) { this.warnedQuiet = true; console.log("[live-tab] sin fotogramas nuevos hace 2 s (página estática)"); }
      this.blackTicks = b === 0 ? this.blackTicks + 1 : 0;
      if (this.blackTicks >= 3) this.escalate();
    }, 500);
  }

  escalate() {
    this.blackTicks = 0;
    const order = ["pista", "video", "grab"], next = order[order.indexOf(this.mode) + 1];
    if (!next || (next === "grab" && !window.ImageCapture)) {
      console.log("[live-tab] todas las fuentes entregan imagen negra");
      this.say(AURA_LIVE_MSG.black);
      clearInterval(this.watcher);
      return;
    }
    console.log("[live-tab] imagen negra con la fuente", this.mode, "→ probando", next);
    this.mode = next; this.dirty = true;
    if (next === "grab") this.startGrab();
  }

  startGrab() {
    const track = this.stream?.getVideoTracks()[0];
    if (!track) return;
    const capture = new ImageCapture(track), stream = this.stream;
    const tick = async () => {
      if (this.stream !== stream || this.mode !== "grab" || this.state !== "live") return;
      try { const old = this.bitmap; this.bitmap = await capture.grabFrame(); old?.close?.(); this.frames++; this.dirty = true; }
      catch (error) { console.log("[live-tab] grabFrame falló:", error?.name, error?.message); if (this.mode === "grab") this.mode = "video"; return; }
      setTimeout(tick, 66);
    };
    tick();
  }

  release() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearInterval(this.watcher);
    this.bitmap?.close?.(); this.bitmap = null;
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.stopReader();
    if (this.video) { this.video.onresize = null; this.video.onloadedmetadata = null; this.video.onplaying = null; this.video.srcObject = null; this.video.remove(); this.video = null; }
    this.endCrop();
  }

  async stop({ silent = false, restore = true, message } = {}) {
    if (this.stopping || (!this.active && this.state !== "error")) return;
    this.stopping = true;
    try {
      this.release();
      this.state = "stopped";
      this.imageMode.projects.delete("live");
      if (restore) {
        const previous = this.previous;
        this.previous = null;
        if (previous) await this.imageMode.open(previous);
        else if (this.restore) await this.restore();
        else await this.imageMode.hooks.html();
      }
      if (!silent) this.toast(message ?? "Transmisión detenida.");
    } finally {
      this.stopping = false;
      this.state = "idle";
      this.reflect();
    }
  }

  /* ---- escena ---- */
  fullCrop() { return { x: 0, y: 0, w: 1, h: 1 }; }
  isFull() { const c = this.crop; return c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1; }
  loadCrop() {
    try {
      const c = JSON.parse(localStorage.getItem("aura-live-crop"));
      if ([c.x, c.y, c.w, c.h].every(Number.isFinite) && c.w > .02 && c.h > .02 && c.x >= 0 && c.y >= 0 && c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001) return c;
    } catch { /* sin recorte guardado */ }
    return this.fullCrop();
  }

  pixels() {
    const src = this.source(), vw = src?.w || this.video?.videoWidth || 1280, vh = src?.h || this.video?.videoHeight || 720, c = this.crop;
    return { vw, vh, sx: Math.round(vw * c.x), sy: Math.round(vh * c.y), w: Math.max(2, Math.round(vw * c.w)), h: Math.max(2, Math.round(vh * c.h)) };
  }

  makeSide() {
    const { w, h } = this.pixels();
    return { live: true, blob: this.placeholder ??= this.pngBlob(), width: w, height: h, regions: [], salience: [], cols: 1, rows: 1 };
  }

  pngBlob() {
    const bytes = Uint8Array.from(atob(AURA_LIVE_PNG), c => c.charCodeAt(0));
    return new Blob([bytes], { type: "image/png" });
  }

  get side() { return this.imageMode.project?.scenes?.[0]?.sides?.[0]; }

  async rerender() {
    const side = this.side;
    if (!side || !this.active) return;
    if (side.live) Object.assign(side, { width: this.pixels().w, height: this.pixels().h });
    await this.imageMode.show("live", 0, { quiet: true });
    this.dirty = true;
  }

  resized() {
    if (this.state === "live") this.rerender().catch(() => {});
  }

  async setCrop(crop) {
    if (this.state === "frozen") { this.say("Descongelá para cambiar el recorte."); return; }
    this.crop = crop;
    try { localStorage.setItem("aura-live-crop", JSON.stringify(crop)); } catch { /* sin almacenamiento */ }
    await this.rerender();
    const { w } = this.pixels();
    this.say(w < 640 && !this.isFull() ? AURA_LIVE_MSG.sharp : "");
    this.reflect();
  }

  /* ---- pintado: solo cuando llega un fotograma nuevo o la escena se volvió a montar ---- */
  loop() {
    cancelAnimationFrame(this.raf);
    const step = () => {
      if (this.state !== "live" || !this.video) return;
      this.paint();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  surface() {
    let node = this.target;
    if (node?.isConnected) return node;
    try { node = this.frame.contentDocument?.querySelector("[data-aura-live] video") ?? null; } catch { node = null; }
    this.target = node;
    this.dirty = true;
    return node;
  }

  /* Muestra el vivo: el <video> de la escena recibe el stream y el recorte se aplica por CSS (sin copiar píxeles). */
  paint() {
    const view = this.surface(), src = this.source();
    if (!view || !src) return;
    if (view.srcObject !== this.stream) {
      view.srcObject = this.stream;
      view.play?.().catch(error => console.log("[live-tab] video de la escena: play() falló:", error.name, error.message));
    }
    const c = this.crop, key = [c.x, c.y, c.w, c.h].join(",");
    if (view.dataset.crop !== key) {
      view.dataset.crop = key;
      Object.assign(view.style, { width: 100 / c.w + "%", height: 100 / c.h + "%", left: -100 * c.x / c.w + "%", top: -100 * c.y / c.h + "%" });
    }
    if (this.mode !== "video" && !this.dirty) return;          // se cuenta cada fotograma nuevo mostrado
    const { w, h } = this.pixels();
    this.dirty = false;
    this.draws = (this.draws ?? 0) + 1; this.lastDraw = [w, h];
    if (!this.reportedPaint && view.videoWidth) { this.reportedPaint = true; console.log("[live-tab] primer fotograma en pantalla", view.videoWidth + "x" + view.videoHeight, "recorte", w + "x" + h, "origen:", this.origin); }
  }

  /* ---- congelar ---- */
  async toggleFreeze() {
    if (this.state === "live") return this.freeze();
    if (this.state === "frozen") return this.unfreeze();
  }

  async freeze() {
    const { sx, sy, w, h } = this.pixels(), shot = document.createElement("canvas");
    shot.width = w; shot.height = h;
    shot.getContext("2d").drawImage(this.source().node, sx, sy, w, h, 0, 0, w, h);
    const blob = await new Promise(resolve => shot.toBlob(resolve, "image/png"));
    if (!blob || this.state !== "live") return;
    this.state = "frozen";
    cancelAnimationFrame(this.raf);
    const scene = this.imageMode.project.scenes[0];
    // Sin regiones: el modo imagen las detecta solo (igual que con una captura subida).
    scene.sides = [{ blob, width: w, height: h }];
    this.target = null;
    this.reflect();
    await this.imageMode.show("live", 0, { quiet: true });
    this.say("Fotograma congelado. Marcá con calma y tocá «Descongelar» para volver al vivo.");
  }

  async unfreeze() {
    const scene = this.imageMode.project.scenes[0];
    scene.sides = [this.makeSide()];
    this.state = "live";
    this.target = null;
    this.reflect();
    await this.imageMode.show("live", 0, { quiet: true });
    this.say("");
    this.dirty = true;
    this.loop();
    this.watch();
  }

  /* ---- recortar zona: se arrastra sobre el vídeo completo y queda guardado (normalizado) ---- */
  async beginCrop() {
    if (this.state !== "live" || this.cropping) return;
    this.cropping = true;
    this.previousCrop = this.crop;
    this.crop = this.fullCrop();
    await this.rerender();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const shield = document.createElement("div"), box = document.createElement("div");
    shield.className = "live-crop";
    box.className = "live-crop-box";
    box.hidden = true;
    shield.append(box);
    shield.tabIndex = -1;
    this.canvas.append(shield);
    this.shield = shield;
    this.say("Arrastrá un rectángulo sobre la zona que querés ver. Esc cancela.");
    const rect = event => {
      const figure = this.frame.contentDocument.querySelector("[data-aura-image-scene]");
      const f = this.frame.getBoundingClientRect(), scaleX = this.frame.clientWidth / f.width, scaleY = this.frame.clientHeight / f.height;
      const s = figure.getBoundingClientRect();
      const px = (event.clientX - f.left) * scaleX, py = (event.clientY - f.top) * scaleY;
      return [Math.min(1, Math.max(0, (px - s.left) / s.width)), Math.min(1, Math.max(0, (py - s.top) / s.height)), figure, f, scaleX, scaleY];
    };
    let start;
    const draw = event => {
      const [x, y, figure, f, sx, sy] = rect(event), s = figure.getBoundingClientRect();
      const c = this.canvas.getBoundingClientRect();
      const left = f.left - c.left + (s.left + Math.min(start[0], x) * s.width) / sx;
      const top = f.top - c.top + (s.top + Math.min(start[1], y) * s.height) / sy;
      Object.assign(box.style, { left: left + "px", top: top + "px", width: Math.abs(x - start[0]) * s.width / sx + "px", height: Math.abs(y - start[1]) * s.height / sy + "px" });
      box.hidden = false;
    };
    const cancel = () => { this.crop = this.previousCrop; this.endCrop(); this.rerender().catch(() => {}); this.say(""); };
    shield.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      event.preventDefault();
      start = rect(event).slice(0, 2);
      shield.setPointerCapture?.(event.pointerId);
    });
    shield.addEventListener("pointermove", event => { if (start) draw(event); });
    shield.addEventListener("pointerup", event => {
      if (!start) return;
      const [x, y] = rect(event), box = { x: Math.min(start[0], x), y: Math.min(start[1], y), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) };
      start = null;
      this.endCrop();
      if (box.w < .03 || box.h < .03) { this.crop = this.previousCrop; this.rerender().catch(() => {}); this.say("Marcá un rectángulo más grande."); return; }
      this.crop = this.previousCrop;
      this.setCrop(box).catch(error => this.say(error.message));
    });
    shield.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); cancel(); } });
    shield.focus();
  }

  endCrop() {
    this.shield?.remove();
    this.shield = null;
    this.cropping = false;
  }

  destroy() {
    this.listeners.abort();
    this.release();
  }
}
