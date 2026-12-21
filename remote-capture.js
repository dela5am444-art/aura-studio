"use strict";

/* AURA REMOTE CAPTURE · captura de una URL pública mediante un navegador remoto (Chromium + Playwright en una sesión efímera de la nube).
   Flujo: la página dispara la tarea «AURA worker» (fire_trigger del conector Claude Code Remote) → la sesión captura con el motor existente
   (tools/lib/capture.mjs) → sube el paquete AURA_EPISODE como activo y escribe jobs/<id> en la base de datos del artefacto → esta clase lo recoge
   y entrega el mismo File .zip que ya consume el importador. No hay secretos en el navegador: la autorización es la del propio usuario. */
const AURA_WORKER_TRIGGER = "trig_01TuCDZ6ZEf2t3nBmgZ1djpp";
const AURA_STUDIO_URL = "https://claude.ai/artifact/1DauU6uyPSrVB77HomxKGU";

class AuraRemoteCapture {
  constructor({ trigger = AURA_WORKER_TRIGGER, studio = AURA_STUDIO_URL, timeout = 8 * 60000, poll = 600 } = {}) {
    Object.assign(this, { trigger, studio, timeout, poll });
    this.caps = null;
  }

  /* Capacidades del visor: mcp (conector), db (estado del trabajo). Sin ellas la captura remota no existe. */
  async capabilities() {
    if (this.caps) return this.caps;
    const use = globalThis.claude?.use;
    if (!use) return this.caps = { ok: false, reason: "Esta vista no ofrece capacidades de Claude (abrí el Studio desde claude.ai)." };
    const [mcp, db, assets] = await Promise.all(["mcp", "db", "assets"].map(name => use(name).catch(() => null)));
    if (!mcp) return this.caps = { ok: false, reason: "El conector de Claude Code Remote no está disponible o no fue autorizado en esta vista." };
    if (!db) return this.caps = { ok: false, reason: "La base de datos del artefacto no está disponible (¿sesión cerrada?)." };
    let server = null;
    try {
      const listing = await mcp.listTools();
      server = listing?.servers?.find(item => /claude.?code.?remote/i.test(item.server) && item.tools?.some(tool => tool.name === "fire_trigger"))?.server ?? null;
    } catch { /* se informa abajo */ }
    if (!server) return this.caps = { ok: false, reason: "No se encontró la herramienta fire_trigger del conector Claude Code Remote." };
    return this.caps = { ok: true, mcp, db, assets, server };
  }

  static newId() { return "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  static validate(raw) {
    let url;
    try { url = new URL(raw); } catch { throw new Error("La URL no es válida. Pegá la dirección completa, por ejemplo https://tienda.com/producto."); }
    if (!/^https?:$/.test(url.protocol)) throw new Error("Solo se admiten direcciones http o https.");
    if (url.username || url.password) throw new Error("La URL no puede incluir usuario ni contraseña.");
    if (/^(?:localhost|.*\.(?:local|internal|localhost|lan|home|corp))$/i.test(url.hostname) || /^(?:\d+\.){3}\d+$|^\[/.test(url.hostname) || !url.hostname.includes("."))
      throw new Error("Por seguridad solo se capturan sitios públicos de Internet (no direcciones locales ni IP).");
    if (raw.length > 1800) throw new Error("La URL es demasiado larga.");
    return url;
  }

  /* progress({value, message}) · signal para dejar de esperar (la sesión remota termina sola; su resultado se descarta). */
  async run(rawUrl, { width = 390, progress = () => {}, signal } = {}) {
    const url = AuraRemoteCapture.validate(rawUrl);
    const caps = await this.capabilities();
    if (!caps.ok) throw new Error(caps.reason);
    const id = AuraRemoteCapture.newId();
    const doc = caps.db.doc("jobs/" + id);
    progress({ value: 0.03, message: "Solicitando un navegador remoto…" });
    try {
      await caps.mcp.callTool(caps.server, "fire_trigger", { trigger_id: this.trigger, text: JSON.stringify({ job: "capture", id, url: url.href, width: Math.round(width), studio: this.studio }) });
    } catch (error) {
      throw new Error("No se pudo iniciar la captura remota: " + (error?.message || error?.code || "el conector rechazó la solicitud") + ".");
    }
    const started = Date.now();
    let last = "";
    for (;;) {
      if (signal?.aborted) throw new Error("Importación cancelada.");
      if (Date.now() - started > this.timeout) throw new Error("La captura remota tardó más de lo permitido. Probá de nuevo o importá una exportación manual.");
      await new Promise(resolve => setTimeout(resolve, this.poll));
      let snap; try { snap = await doc.get(); } catch { continue; }
      const data = snap?.exists ? snap.data() : null;
      const elapsed = Math.round((Date.now() - started) / 1000);
      if (!data) { progress({ value: 0.06 + Math.min(.1, elapsed / 300), message: `Iniciando la sesión remota… ${elapsed} s` }); continue; }
      if (data.status === "running") { const text = `Capturando en el navegador remoto… ${elapsed} s${data.step ? " · " + data.step : ""}`; if (text !== last) progress({ value: 0.2 + Math.min(.45, elapsed / 200), message: last = text }); continue; }
      if (data.status === "error") { this.cleanup(doc, null); throw new Error(data.message || "La captura remota falló."); }
      if (data.status === "done" && data.asset?.url) {
        progress({ value: 0.75, message: "Descargando la captura…" });
        const response = await fetch(data.asset.url);
        if (!response.ok) throw new Error("No se pudo descargar el paquete capturado (HTTP " + response.status + ").");
        const text = (await response.text()).trim();
        if (!/^[A-Za-z0-9+/=\s]+$/.test(text)) throw new Error("El paquete recibido no es válido.");
        const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
        if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("El paquete recibido no es un ZIP válido.");
        this.cleanup(doc, data.asset.id);
        return { file: new File([bytes], "AURA_EPISODE.zip", { type: "application/zip" }),
          summary: { remote: true, seconds: Math.round((Date.now() - started) / 1000), bytes: bytes.length, pageHeight: data.pageHeight, fidelity: data.fidelity, width: data.width } };
      }
    }
  }

  /* Almacenamiento: el paquete ya vive en este navegador; se borran el activo y el documento del trabajo. */
  async cleanup(doc, assetId) {
    const caps = this.caps;
    try { if (assetId && caps?.assets) await caps.assets.delete(assetId); } catch { /* el activo puede pertenecer a otra sesión */ }
    try { await doc.delete(); } catch { /* sin permisos o ya borrado */ }
  }
}

/* Caché de capturas por URL (IndexedDB del navegador): una ficha ya importada vuelve al instante; «Actualizar» fuerza una captura nueva.
   Guarda el mismo ZIP AURA_EPISODE que consume el importador, por lo que calidad y resolución son idénticas a la captura original. */
class AuraCaptureCache {
  static MAX = 16;
  static key(payload) {
    let url = String(payload.url ?? "").trim();
    try { const u = new URL(url); u.hash = ""; url = u.href; } catch { /* se deja tal cual */ }
    return [url, payload.device ?? "mobile", payload.width ?? "", payload.height ?? "", payload.dpr ?? "", payload.capture ?? "", payload.hideOverlays ? 1 : 0].join("|");
  }
  static open() {
    return new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) return reject(new Error("sin IndexedDB"));
      const request = indexedDB.open("aura-capture-cache", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("zips", { keyPath: "key" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  static async tx(mode, work) {
    const db = await this.open();
    try { return await new Promise((resolve, reject) => { const tx = db.transaction("zips", mode); const out = work(tx.objectStore("zips")); tx.oncomplete = () => resolve(out?.result ?? out); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); }); }
    finally { db.close(); }
  }
  static async get(key) {
    try {
      const row = await this.tx("readonly", store => store.get(key));
      if (!row?.blob) return null;
      this.tx("readwrite", store => store.put({ ...row, used: Date.now() })).catch(() => {});
      return { file: new File([row.blob], "AURA_EPISODE.zip", { type: "application/zip" }), summary: { ...row.summary, cached: true, cachedAt: row.at } };
    } catch { return null; }
  }
  static async put(key, file, summary) {
    try {
      await this.tx("readwrite", store => store.put({ key, blob: file, summary: { ...summary, cached: undefined }, at: Date.now(), used: Date.now() }));
      const all = await this.tx("readonly", store => store.getAll());
      const extra = all.sort((a, b) => b.used - a.used).slice(this.MAX);
      if (extra.length) await this.tx("readwrite", store => { extra.forEach(row => store.delete(row.key)); });
    } catch { /* sin espacio o sin permisos: la importación sigue sin caché */ }
  }
}
