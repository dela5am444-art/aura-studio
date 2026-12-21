/* AURA CLEAR · «Borrar todo lo marcado» (pluma + anotaciones de auditoría) con restauración.
   Seguridad contra toques accidentales: el botón exige MANTENER presionado 1,5 s (o Enter/Espacio sostenido).
   Un toque corto solo avisa. Lo borrado se guarda en memoria y «Restaurar» lo devuelve. */
(() => {
  const HOLD_MS = 1500;
  const rail = document.querySelector(".tool-rail");
  if (!rail || document.getElementById("clear-all")) return;

  const group = document.createElement("div");
  group.className = "clear-group";
  group.innerHTML = `
    <button type="button" id="clear-restore" hidden title="Restaurar lo que se borró" aria-label="Restaurar lo borrado">
      <svg class="ui-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M9 7H5v-4M5 7a8 8 0 1 1-1.6 6"/></svg><span>Restaurar</span>
    </button>
    <button type="button" id="clear-all" title="Borrar todo lo marcado (mantené presionado 1,5 s)" aria-label="Borrar todo lo marcado: mantené presionado">
      <svg class="ui-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg><span>Borrar todo</span><i class="clear-fill" aria-hidden="true"></i>
    </button>`;
  rail.append(group);

  const toast = document.createElement("div");
  toast.id = "clear-toast"; toast.setAttribute("role", "status"); toast.hidden = true;
  document.querySelector(".stage")?.append(toast);

  const btn = group.querySelector("#clear-all"), restoreBtn = group.querySelector("#clear-restore"), fill = btn.querySelector(".clear-fill");
  let snap = null, timer = 0, raf = 0, started = 0, toastTimer = 0, holding = false;

  const say = (text, withRestore = false, ms = 9000) => {
    clearTimeout(toastTimer);
    toast.replaceChildren(document.createTextNode(text));
    if (withRestore) { const b = document.createElement("button"); b.type = "button"; b.textContent = "Restaurar"; b.addEventListener("click", restore); toast.append(b); }
    toast.hidden = false; toastTimer = setTimeout(() => { toast.hidden = true; }, ms);
  };

  const counts = () => {
    const pen = window.auraPen, audit = window.auraAudit;
    const c = pen?.space?.context?.();
    let strokes = 0;
    if (c && pen?.store?.scopes) for (const [key, list] of pen.store.scopes) if (key.startsWith(c.episode + "|")) strokes += list.filter(s => s.life === "fixed").length;
    return { strokes, marks: audit?.data?.items?.length ?? 0, episode: c?.episode };
  };

  function clearAll() {
    const pen = window.auraPen, audit = window.auraAudit, before = counts();
    if (!before.strokes && !before.marks) return say("No hay nada para borrar.");
    const next = { strokes: [], op: null, episode: before.episode, auditKey: audit?.key ?? "", items: [] };
    if (before.strokes && pen?.store) {
      const store = pen.store, length = store.history.length;
      store.clearEpisode(before.episode);
      const op = store.history.length > length ? store.history[store.history.length - 1] : null;
      if (op?.type === "remove") { next.strokes = op.strokes.slice(); next.op = op; }
    }
    if (before.marks && audit?.data) {
      next.items = structuredClone(audit.data.items);
      audit.push(); audit.data.items = []; audit.sel = null; audit.touch(); audit.refreshPanel?.(); audit.wake?.(150);
    }
    // Si ya había algo por restaurar de un borrado anterior, se conserva junto con lo nuevo.
    if (snap) { next.strokes = snap.strokes.concat(next.strokes); if (snap.auditKey === next.auditKey) next.items = snap.items.concat(next.items); }
    snap = next;
    restoreBtn.hidden = false;
    say(`Se borraron ${before.strokes} trazos y ${before.marks} anotaciones.`, true);
  }

  function restore() {
    if (!snap) return;
    const pen = window.auraPen, audit = window.auraAudit;
    let strokes = 0, marks = 0, pending = false;
    if (snap.strokes.length && pen?.store) {
      const store = pen.store;
      for (const stroke of snap.strokes) { const list = store.scope(stroke.episode, stroke.scene); if (!list.includes(stroke)) { list.push(stroke); strokes++; } }
      for (const op of snap.op ? [snap.op] : []) { const i = store.history.indexOf(op); if (i >= 0) store.history.splice(i, 1); }
      store.touch(snap.episode); store.dispatchEvent(new Event("change"));
    }
    if (snap.items.length && audit) {
      if (audit.key === snap.auditKey) {
        audit.push(); audit.data.items = snap.items.concat(audit.data.items); audit.sel = null; audit.touch(); audit.refreshPanel?.(); audit.wake?.(200); marks = snap.items.length;
        snap.items = [];
      } else pending = true;
    }
    if (pending) { snap.strokes = []; say(`Se restauraron ${strokes} trazos. Las anotaciones vuelven al abrir la escena donde estaban.`, false, 11000); return; }
    snap = null; restoreBtn.hidden = true;
    say(`Restaurado: ${strokes} trazos y ${marks} anotaciones.`);
  }

  /* ---- mantener presionado ---- */
  const reset = () => { clearTimeout(timer); cancelAnimationFrame(raf); holding = false; btn.classList.remove("holding"); fill.style.transform = "scaleX(0)"; };
  const frame = () => { const p = Math.min(1, (performance.now() - started) / HOLD_MS); fill.style.transform = `scaleX(${p})`; if (holding && p < 1) raf = requestAnimationFrame(frame); };
  const start = () => {
    if (holding) return;
    holding = true; started = performance.now(); btn.classList.add("holding"); raf = requestAnimationFrame(frame);
    timer = setTimeout(() => { reset(); clearAll(); }, HOLD_MS);
  };
  const stop = () => { if (!holding) return; const short = performance.now() - started < HOLD_MS - 50; reset(); if (short) say("Mantené presionado 1,5 s para borrar todo."); };
  btn.addEventListener("pointerdown", e => { if (e.button !== 0) return; e.preventDefault(); btn.setPointerCapture?.(e.pointerId); start(); });
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) btn.addEventListener(type, stop);
  btn.addEventListener("contextmenu", e => e.preventDefault());
  btn.addEventListener("keydown", e => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) { e.preventDefault(); start(); } });
  btn.addEventListener("keyup", e => { if (e.key === "Enter" || e.key === " ") stop(); });
  btn.addEventListener("blur", () => { if (holding) stop(); });
  restoreBtn.addEventListener("click", restore);
  window.auraClearAll = { clearAll, restore, hasRestore: () => !!snap, holdMs: HOLD_MS };
})();
