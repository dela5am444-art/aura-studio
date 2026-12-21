"use strict";

/* AURA AUDIT · publicación para clientes.
   «Publicar auditoría» genera una versión independiente y de solo lectura: la ficha se renderiza en un navegador remoto (misma tarea «AURA worker»
   que la importación), se corta en imágenes WebP nítidas, y se publica junto al visor del cliente como un artefacto propio. La versión
   publicada no cambia aunque el borrador siga: se actualiza (nueva versión, mismo enlace) o se retira a propósito.
   El estado de cada publicación vive en la base de datos del artefacto (no solo en este navegador). */
class AuraAuditPublisher {
  constructor({ audit, engine, imageMode, remote, buildDocument, imageDocument, session, panel }) {
    Object.assign(this, { audit, engine, imageMode, remote, buildDocument, imageDocument, session, panel });
    this.pub = null; this.busy = false; this.key = "";
    this.root = document.createElement("section"); this.root.className = "au-pub";
    this.root.innerHTML = `
      <div class="au-listhead"><strong>Publicar para el cliente</strong><span class="au-count" data-p="state"></span></div>
      <label>Título de la auditoría<input type="text" data-p="title" maxlength="120" placeholder="Ej.: Auditoría de ficha · Producto"></label>
      <p class="au-note" data-p="scope"></p>
      <div class="au-row"><button type="button" data-p="publish">Publicar auditoría</button><button type="button" data-p="revoke" hidden>Retirar enlace</button></div>
      <progress data-p="bar" max="100" value="0" hidden></progress>
      <div class="au-link" data-p="link" hidden></div>
      <p class="au-status pen-status" data-p="status" role="status"></p>`;
    this.q = name => this.root.querySelector(`[data-p="${name}"]`);
    this.panel.querySelector(".au-body")?.append(this.root);
    this.q("publish").addEventListener("click", () => this.publish());
    this.q("revoke").addEventListener("click", () => this.revoke());
    this.q("title").addEventListener("input", () => { if (this.pub) return; this.titleTouched = true; });
    this.audit.hooks.changed = () => this.refresh();
    setInterval(() => { if (this.audit.ctxKey() !== this.key) this.load(); }, 600);
    this.load();
  }

  say(text, warn = false) { const s = this.q("status"); s.textContent = text; s.dataset.warn = warn ? "1" : ""; }
  progress(v) { const b = this.q("bar"); b.hidden = v == null; if (v != null) b.value = Math.round(v * 100); }

  /* ---------- estado guardado ---------- */
  pubKey() { const k = this.audit.ctxKey(); let h = 5381; for (const ch of k) h = (h * 33 ^ ch.charCodeAt(0)) >>> 0; return "p" + h.toString(36); }
  async db() { const caps = await this.remote.capabilities(); return caps.ok ? caps.db : null; }
  async load() {
    const key = this.audit.ctxKey(); this.key = key; this.pub = null;
    if (!key) { this.refresh(); return; }
    let rec = null;
    try { const db = await this.db(); const snap = db ? await db.doc("pubs/" + this.pubKey()).get() : null; rec = snap?.exists ? snap.data() : null; } catch { /* sin base compartida */ }
    if (!rec) { try { rec = await this.session.lab("auditpub:" + key); } catch { /* sin almacenamiento */ } }
    if (this.key !== key) return;
    this.pub = rec ?? null;
    if (!this.q("title").value || !this.titleTouched) this.q("title").value = rec?.title ?? this.defaultTitle();
    this.refresh();
  }
  async save(rec) {
    this.pub = rec;
    try { await this.session.lab("auditpub:" + this.key, structuredClone(rec)); } catch { /* local opcional */ }
    try { const db = await this.db(); if (db) await db.doc("pubs/" + this.pubKey()).set({ ...rec, key: this.key }); } catch { this.say("La publicación se guardó solo en este navegador (la base compartida no respondió).", true); }
    this.refresh();
  }
  defaultTitle() { const e = this.engine.episode; return e ? `Auditoría · ${e.product || e.store || "ficha"}`.slice(0, 120) : "Auditoría"; }

  /* ---------- qué se publica ---------- */
  selection() {
    const data = this.audit.snapshot(), hidden = new Set(data.settings.hiddenCats);
    const items = data.items.filter(i => !i.hidden && !hidden.has(i.cat));
    return { data: { ...data, items, settings: { ...data.settings, hideAll: false, hiddenCats: [] } }, count: items.length, skipped: data.items.length - items.length };
  }
  refresh() {
    const { count, skipped } = this.selection(), pub = this.pub, live = pub?.status === "active";
    this.q("scope").textContent = count ? `Se publicarán ${count} observación${count === 1 ? "" : "es"} visible${count === 1 ? "" : "s"}${skipped ? ` (${skipped} oculta${skipped === 1 ? "" : "s"} quedan fuera)` : ""}, sobre la ficha original tal como está en el Studio ahora.` : "Todavía no hay observaciones visibles para publicar.";
    const btn = this.q("publish"); btn.textContent = live ? "Actualizar (nueva versión)" : pub?.status === "revoked" ? "Volver a publicar" : "Publicar auditoría";
    btn.disabled = this.busy || !count;
    this.q("revoke").hidden = !live; this.q("revoke").disabled = this.busy;
    this.q("state").textContent = !pub ? "sin publicar" : live ? `v${pub.version} · activa` : "retirada";
    const link = this.q("link"); link.replaceChildren(); link.hidden = !pub?.url;
    if (pub?.url) {
      const a = document.createElement("a"); a.href = pub.url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = pub.url;
      const copy = document.createElement("button"); copy.type = "button"; copy.textContent = "Copiar enlace"; copy.onclick = async () => { try { await navigator.clipboard.writeText(pub.url); copy.textContent = "Copiado"; } catch { copy.textContent = "Copialo a mano"; } setTimeout(() => copy.textContent = "Copiar enlace", 1800); };
      const note = document.createElement("p"); note.className = "au-note";
      note.textContent = live ? `Versión ${pub.version} publicada el ${new Date(pub.publishedAt).toLocaleString("es-AR")}. El borrador puede seguir cambiando: el cliente ve esta versión hasta que actualices. Para que tu cliente la abra sin cuenta, el artefacto debe estar compartido con acceso por enlace (menú Compartir del artefacto en claude.ai: esta app no puede cambiar permisos).` : "Este enlace fue retirado: ya no muestra la auditoría.";
      link.append(a, copy, note);
    }
  }

  /* ---------- fuente de la ficha ---------- */
  async source() {
    if (this.imageMode.active) return this.imageDocument();
    const html = this.buildDocument();
    if (!html) throw new Error("Abrí una ficha antes de publicar.");
    return html;
  }

  /* ---------- trabajos remotos ---------- */
  async job(payload, { label, assetBlob, onProgress }) {
    const caps = await this.remote.capabilities();
    if (!caps.ok) throw new Error(caps.reason);
    const id = AuraRemoteCapture.newId(), doc = caps.db.doc("jobs/" + id); let assetId = null;
    try {
      if (assetBlob) {
        if (!caps.assets) throw new Error("Publicar requiere permisos de edición del artefacto (capacidad de archivos).");
        onProgress(.05, "Subiendo la ficha al servicio de publicación…");
        const up = await caps.assets.upload(assetBlob); assetId = up.id;
      }
      onProgress(.12, "Solicitando el navegador remoto…");
      await caps.mcp.callTool(caps.server, "fire_trigger", { trigger_id: this.remote.trigger, text: JSON.stringify({ ...payload, job: payload.job, id, asset: assetId, studio: this.remote.studio }) });
      const started = Date.now(); let last = "";
      for (;;) {
        if (Date.now() - started > 10 * 60000) throw new Error("La publicación tardó más de lo permitido. Revisá si el enlace quedó actualizado antes de reintentar.");
        await new Promise(r => setTimeout(r, 2500));
        let snap; try { snap = await doc.get(); } catch { continue; }
        const data = snap?.exists ? snap.data() : null, s = Math.round((Date.now() - started) / 1000);
        if (!data) { onProgress(.15 + Math.min(.1, s / 300), `Iniciando la sesión remota… ${s} s`); continue; }
        if (data.status === "running") { const t = `${label}… ${s} s${data.step ? " · " + data.step : ""}`; if (t !== last) onProgress(.3 + Math.min(.6, s / 150), last = t); continue; }
        if (data.status === "error") throw new Error(data.message || "El servicio de publicación falló.");
        if (data.status === "done") return data;
      }
    } finally {
      try { if (assetId) await caps.assets.delete(assetId); } catch { /* el activo ya no existe */ }
      try { await doc.delete(); } catch { /* sin permisos o ya borrado */ }
    }
  }

  async publish() {
    if (this.busy) return;
    const { data, count } = this.selection();
    if (!count) { this.say("Primero creá al menos una observación visible.", true); return; }
    const title = (this.q("title").value || this.defaultTitle()).trim().slice(0, 120);
    this.busy = true; this.refresh(); this.say("Preparando la ficha…"); this.progress(.02);
    try {
      await this.audit.flush();
      const html = await this.source();
      const frame = this.audit.pen.frame, width = Math.round(frame?.offsetWidth || 390);
      const body = JSON.stringify({ html, width, title, audit: data });
      if (body.length > 28 * 2 ** 20) throw new Error("La ficha pesa demasiado para publicarla (más de 28 MB). Reducí las imágenes de la ficha original.");
      const prev = this.pub?.status === "active" ? this.pub : null, version = (this.pub?.version ?? 0) + 1;
      const result = await this.job({ job: "publish", version, pub: this.pubKey(), url: prev?.url ?? "", title }, {
        label: "Renderizando y publicando", assetBlob: new Blob([body], { type: "text/plain" }), onProgress: (v, m) => { this.progress(v); this.say(m); }
      });
      if (!result.url || !/^https:\/\//.test(result.url)) throw new Error("El servicio no devolvió un enlace válido.");
      await this.save({ status: "active", url: result.url, slug: result.slug ?? null, version, title, count, publishedAt: new Date().toISOString(), tiles: result.tiles ?? null, bytes: result.bytes ?? null, pageHeight: result.pageHeight ?? null });
      this.say(`Auditoría publicada (v${version}). Compartí el artefacto con acceso por enlace para que el cliente la abra sin cuenta.`);
    } catch (error) {
      this.say(String(error?.message || error), true);
    } finally { this.busy = false; this.progress(null); this.refresh(); }
  }

  async revoke() {
    if (this.busy || !this.pub?.url) return;
    if (!confirm("¿Retirar el enlace? El cliente dejará de ver la auditoría (el enlace seguirá existiendo, pero mostrará que fue retirada).")) return;
    this.busy = true; this.refresh(); this.say("Retirando el enlace…"); this.progress(.05);
    try {
      await this.job({ job: "revoke", pub: this.pubKey(), url: this.pub.url }, { label: "Retirando", onProgress: (v, m) => { this.progress(v); this.say(m); } });
      await this.save({ ...this.pub, status: "revoked", revokedAt: new Date().toISOString() });
      this.say("Enlace retirado: ya no muestra la auditoría.");
    } catch (error) { this.say(String(error?.message || error), true); }
    finally { this.busy = false; this.progress(null); this.refresh(); }
  }
}
