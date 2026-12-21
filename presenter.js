"use strict";

const $ = id => document.getElementById(id);
const engine = new AuraEngine();
const frame = $("preview");
const canvas = $("canvas");
const stage = canvas.parentElement;
let stagePro, directorPanel, hybrid;
const studio = document.querySelector(".studio");
const captureURL = new URL(location.href);
captureURL.searchParams.set("lienzo", "1");
let captureWindow = new URLSearchParams(location.search).get("lienzo") === "1";
const direction = new AuraDirection(canvas, frame);
auraSpotlightControl(direction);
AuraCameraControl.mount($("camera-control"), AuraCameraPlugin.cameraFor(direction));
const interventions = $("interventions");
const fields = ["hook", "script", "notes"];
const selector = $("episode-select");
const lastImport = selector.querySelector('option[value="imported"]');
const demoPaths = {
  nova: ["nova-studio/ficha.html", "nova-studio/studio.css", "nova-studio/episodio.json",
    "nova-studio/studio.webp", "nova-studio/frente.webp", "nova-studio/detalle.webp", "nova-studio/escritorio.webp"],
  atlas: ["atlas/ficha.html", "atlas/episodio.json", "atlas/recursos/ficha.css",
    "atlas/recursos/mochila.webp", "atlas/recursos/arena.webp", "atlas/recursos/textura.webp"]
};
const demoCache = new Map();
let activeSource;
let importedFiles;
let restoring = false;
const novaEdition = "studio-one";
let sessionState = { active: "nova", drafts: {}, novaEdition };
const framePolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; base-uri 'none'; form-action 'none'";
let viewportWidth = 390;
let rows = [];
let importRequest = 0;
const baseStyles = new WeakMap();
const preferences = motionPreferences($("motion-controls"));
const motion = new AuraMotion(preferences);
let shownIndex = 0;
let command = "";
let draining = false;
const queue = [];
const previewMarkup = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${framePolicy}"><title>Ficha de producto</title><style>:root{scrollbar-width:none!important}:root::-webkit-scrollbar{display:none!important}html[data-aura-cursor],html[data-aura-cursor] *{cursor:none!important}
html[data-aura-hand],html[data-aura-hand] *{cursor:grab!important;user-select:none!important}
html[data-aura-drag],html[data-aura-drag] *{cursor:grabbing!important}
html[data-aura-xray] :is(img,video,picture,canvas,svg,[role=img]){visibility:hidden!important}</style></head><body></body></html>`;
const comparison = new AuraComparison($("comparison"), engine, direction, preferences, frame, mountPreview, previewMarkup);
comparison.proposalSource = async episode => {
  const saved = episode && await StudioSession.lab("proposal:html:" + episode.id);
  return saved?.side?.blob ? imageMode.sideDocument(saved.side, saved.name) : null;
};
const avSettings=avPreferences();
const audioSettings=soundPreferences();
const sound=new AuraSoundEngine.AuraSoundV2(audioSettings,audioSettings.selection);
const soundControl=new AuraSoundControl($("sound-control"),sound);
soundControl.preparation.then(()=>{
  if (!engine.episode && !imageMode.active) return;
  $("record").disabled=$("fullscreen").disabled=false;
});
const visuals=new AuraVisuals(canvas,frame,direction,comparison,avSettings,sound);
new AuraThermalControl($("thermal-control"),visuals,avSettings,run);
visuals.auto=new AuraAutoThermal(visuals);
new AuraAutoThermalControl($("auto-thermal-ui"),visuals.auto);
window.auraAuto=visuals.auto;
const overlay=new AuraStudioOverlay(canvas,frame,direction,comparison,$("hook"));
const hotkeys=new AuraControls($("studio-bindings"),run,event=>sound.unlock(event));
const presenterLink=new AuraPresenterLink();
captureURL.searchParams.set("studio",presenterLink.key);
hotkeys.attach(studio);
canvas.addEventListener("mousedown",event=>{if(event.button===1) event.preventDefault();},true);
const avPanel=new AuraAVPanel($("av-controls"),visuals,avSettings,()=>saveDraft(),run);
const lab=new AuraEpisodeLab($("episode-lab"),{
  direction,markup:previewMarkup,mount:mountPreview,
  sample:()=>fetchEpisodeFiles(["lumina/ficha.html","lumina/episodio.json","lumina/compacta.css"]),
  current:async()=>({files:activeSource==="imported"?importedFiles:await fetchEpisodeFiles(demoPaths[activeSource]),draft:liveDraft()}),
  liveDraft,isLive:id=>engine.episode?.id===id,
  open:(paths,draft)=>openEpisode("imported",paths,undefined,{draft,validated:true})
});

const imageMode = new AuraImageMode($("image-mode"), {
  direction,comparison,ready:()=>frameReady,
  enter(project) {
    ++importRequest;
    comparison.close();
    compareButtons();
    queue.length=0;
    motion.cancel();
    sound.stop();
    overlay.clear();
    avPanel.cancelPick();
    lab.picking=false;
    studio.dataset.imageMode="";
    setTimeout(() => directorPanel?.refresh());
    comparison.imageSource=imageMode;
    visuals.imageSource=imageMode;
    visuals.load({thermal:[],interventions:[],objectionDetails:new Map()});
    avPanel.reflect();
    $("product").textContent=project.name;
    $("identity").textContent=project.source?"Demostración conceptual independiente · Shokz España"
      :project.origin?importOrigin(project.origin):"Proyecto local de imágenes";
    for (const field of fields) {
      $(field).value=project.copy?.[field]??"";
      $(field).disabled=false;
    }
    $("empty").hidden=true;
    frame.hidden=false;
    $("record").disabled=$("fullscreen").disabled=soundControl.loading;
    $("compare-toggle").disabled=$("compare-swap").disabled=false;
  },
  leave() {
    comparison.close();
    visuals.imageSource=null;
    comparison.imageSource=null;
    delete studio.dataset.imageMode;
    setTimeout(() => directorPanel?.refresh());
  },
  html() {
    if(imageMode.active) return openEpisode(activeSource??"nova");
  },
  render:renderImageScene,
  changed() {
    const project=imageMode.project, index=project.scenes.indexOf(imageMode.scene);
    $("counter").value=(index+1)+"/"+project.scenes.length+" · "+(project.side?"Propuesta":"Original");
    $("back").disabled=index===0&&!project.side;
    $("next").disabled=index===project.scenes.length-1&&(Boolean(project.side)||imageMode.sideCount<2);
    $("reset").disabled=false;
    $("objection").textContent="";
    presenterLink.publish();
  },
  thermal:()=>run("thermal"),
  cue:name=>sound.play(name)
});
const pen=new AuraPenPlugin({canvas,frame,comparison,imageMode,engine,direction,sound,hotkeys,session:StudioSession,panel:$("pen-control"),layer:$("pen-layer"),toggles:[$("pen-toggle")]});
window.auraPen=pen;
const audit=new AuraAudit({canvas,pen,direction,session:StudioSession,comparison,panel:$("audit-control"),toggle:$("audit-toggle")});
window.auraAudit=audit;
const auditPublisher=new AuraAuditPublisher({audit,engine,imageMode,remote:new AuraRemoteCapture(),session:StudioSession,panel:$("audit-control"),
  // Ficha ORIGINAL (estado 0) como documento estático y aislado: el mismo marcado y la misma política (sin scripts ni red) que usa el Studio.
  buildDocument() {
    const snapshot=engine.snapshot(0); if(!snapshot) return null;
    const shell=new DOMParser().parseFromString(previewMarkup,"text/html");
    mountPreview(shell,snapshot);
    return "<!doctype html>"+shell.documentElement.outerHTML;
  },
  // Modo imagen (Figma/imágenes): una sola imagen a ancho completo, igual que la escena.
  async imageDocument() {
    const side=imageMode.scene?.sides?.[Math.min(imageMode.project?.side??0,imageMode.scene.sides.length-1)]; if(!side) throw new Error("Abrí una escena antes de publicar.");
    const url=await new Promise((resolve,reject)=>{ const reader=new FileReader(); reader.onload=()=>resolve(reader.result); reader.onerror=()=>reject(reader.error); reader.readAsDataURL(side.blob); });
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#fff}img{display:block;width:100%;height:auto}</style></head><body><img alt="" src="${url}"></body></html>`;
  }});
window.auraAuditPublisher=auditPublisher;
$("audit-toggle").addEventListener("click",()=>audit.setArmed(!audit.armed));

const importHub = new AuraImportHub($("import-hub"), {
  imageMode,
  htmlEpisode: () => imageMode.active ? null : engine.episode,
  proposalChanged: () => { if (comparison.active) { comparison.close(); compareButtons(); } },
  store:(kind,project)=>project?imageMode.write("image:"+kind,project):Promise.resolve(),
  async saveHTML(files,name) {
    await lab.source(files);
    lab.record.name=name;
    await lab.save(false);
    return lab.record.key;
  },
  async openHTML(key,as) {
    const record=await StudioSession.lab("episode:"+key);
    if(!record) throw new Error("No se encontró la ficha HTML guardada de este episodio.");
    if(!await openEpisode("imported",record.files,undefined,{validated:true,as})) throw new Error("No se pudo abrir la ficha HTML en el estudio.");
  }
});

direction.addEventListener("cue",event=>sound.play(event.detail));
comparison.addEventListener("sweep",()=>sound.play("compare"));
comparison.addEventListener("geometry",()=>avPanel.reflect());
function armAudio(doc) {
  doc.addEventListener("click",event=>sound.unlock(event),true);
  doc.addEventListener("keydown",event=>{
    if (hotkeys.action(event.key)||event.key==="Escape") sound.unlock(event);
  },true);
}
armAudio(document);


const frameReady = new Promise(resolve => {
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    armAudio(doc);
    hotkeys.attach(doc);
    direction.attach(doc);
    doc.addEventListener("keydown", shortcuts);
    // K (Clean Output) y Z (guías) también con el foco dentro de la ficha: antes solo funcionaban fuera del iframe
    doc.addEventListener("keydown", event => stagePro?.key(event));
    doc.addEventListener("submit", event => event.preventDefault(), true);
    resolve();
  }, { once: true });
  frame.srcdoc = previewMarkup;
});

function setError(error) {
  $("error").textContent = error?.message || "";
  $("error").hidden = !error;
}

function importOrigin(origin) {
  const kind={url:"Captura de URL",figma:"Importación de Figma",files:"Imágenes importadas"}[origin.type]??"Importación";
  let where="";
  try { where=origin.url?" · "+new URL(origin.url).host:origin.fileKey?" · archivo "+origin.fileKey:""; } catch { where=""; }
  return kind+where;
}

function fitCanvas() {
  const style = getComputedStyle(stage);
  const width = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const height = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const viewportHeight = viewportWidth * 16 / 9;
  const maxScale = studio.classList.contains("capture-only") ? Infinity : 1.4;
  let scale = Math.max(0, Math.min(maxScale, width / viewportWidth, height / viewportHeight));
  if (hybrid?.on) { hybrid.layout(width, height, viewportWidth, scale); stagePro?.place(); return; }
  hybrid?.release();
  if (stagePro?.active) scale = stagePro.scale(scale, width, height, viewportWidth, viewportHeight);
  canvas.style.width = `${viewportWidth * scale}px`;
  canvas.style.height = `${viewportHeight * scale}px`;
  canvas.style.setProperty("--frame-width", `${viewportWidth}px`);
  canvas.style.setProperty("--frame-height", `${viewportHeight}px`);
  canvas.style.setProperty("--scale", scale);
  stagePro?.place();
}

function mountPreview(doc, snapshot) {
  for (const name of doc.documentElement.getAttributeNames()) doc.documentElement.removeAttribute(name);
  for (const { name, value } of snapshot.documentElement.attributes) doc.documentElement.setAttribute(name, value);
  if (!baseStyles.has(doc)) baseStyles.set(doc, doc.head.querySelector("style"));
  for (const style of doc.head.querySelectorAll("style")) {
    if (style !== baseStyles.get(doc)) style.remove();
  }
  for (const style of snapshot.head.querySelectorAll("style")) doc.head.append(doc.importNode(style, true));
  doc.body.replaceWith(doc.importNode(snapshot.body, true));
}

function renderImageScene(snapshot,preserve) {
  comparison.close();
  compareButtons();
  const doc=frame.contentDocument,view=frame.contentWindow;
  const current=direction.zoomTarget?.node, spot=direction.spotTarget?.node;
  const scroll=preserve?{left:view.scrollX,top:view.scrollY}:{left:0,top:0};
  const targets=new Map();
  if(preserve) {
    for(const node of new Set([current,spot])) {
      if(!node?.id) continue;
      const replacement=snapshot.getElementById(node.id);
      if(replacement) targets.set(node,replacement.id);
    }
  }
  direction.beforeRender(preserve);
  mountPreview(doc,snapshot);
  view.scrollTo({...scroll,behavior:"instant"});
  const matched=new Map([...targets].map(([node,id])=>[node,doc.getElementById(id)]));
  direction.afterRender(matched);
  direction.queuePaint();
  visuals.update();
  overlay.paint();
}

function renderPreview(preservePosition, changes, forward) {
  direction.beforeRender(preservePosition);
  const before = motion.capture(changes);
  const snapshot = engine.view();
  const doc = frame.contentDocument;
  const view = frame.contentWindow;
  const x = preservePosition ? view.scrollX : 0;
  const y = preservePosition ? view.scrollY : 0;
  const anchor = y && doc.elementFromPoint(22, 32)?.closest("[data-aura-id], [id]");
  const key = anchor && directionKey(anchor);
  const anchorTop = anchor && anchor.getBoundingClientRect().top;

  mountPreview(doc, snapshot.doc);
  const matched = motion.bind(snapshot, doc);
  direction.restorePreviewControls();
  const replacement = key && (matched.get(anchor) || doc.querySelector(key));
  const top = replacement ? replacement.getBoundingClientRect().top + view.scrollY - anchorTop : y;
  view.scrollTo({ left: x, top, behavior: "instant" });
  const plan = motion.plan(before, changes, forward);
  direction.afterRender(preservePosition ? matched : undefined, motion.ghosts(plan));
  if (before) {
    try {
      direction.watchMotion(motion.play(plan));
    } catch {
      motion.cancel();
      direction.finishMotion();
    }
  }
}

function makeElement(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function renderEpisode() {
  const episode = engine.episode;
  $("product").textContent = episode.product;
  $("identity").textContent = `${episode.store} · ${episode.id}`;
  for (const field of fields) {
    $(field).value = episode[field];
    $(field).disabled = false;
  }

  rows = episode.interventions.map((step, index) => {
    const row = makeElement("li");
    const details = makeElement("details");
    const summary = makeElement("summary");
    const status = makeElement("span", "", "status");
    summary.append(makeElement("span", `${index + 1}. ${step.title}`, "title"), status);
    const body = makeElement("div", undefined, "detail");
    body.append(makeElement("p", step.why));
    const operations = makeElement("ul");
    for (const operation of step.operations) {
      const { type, selector, value, property, destination, position, alt } = operation || {};
      const label = typeof type === "string" && Object.hasOwn(AURA_OPERATION_LABELS, type)
        ? AURA_OPERATION_LABELS[type] : "Operación inválida";
      const location = typeof selector === "string" ? ` · ${selector}` : "";
      const placement = [position, destination].filter(item => typeof item === "string").join(" · ");
      const entry = makeElement("li", [label + location, placement].filter(Boolean).join(" · "));
      if (value !== undefined) {
        const description = typeof value === "string"
          ? (/^data:/i.test(value) ? "Recurso embebido" : value)
          : JSON.stringify(value);
        const change = typeof property === "string" ? `${property} ${value === null ? "(quitar)" : "= " + description}` : description;
        entry.append(makeElement("p", typeof alt === "string" && alt ? `${change} · Alt: ${alt}` : change));
      }
      operations.append(entry);
    }
    body.append(operations);
    for (const id of step.evidenceIds || []) {
      const { label, reference } = episode.evidence.get(id);
      body.append(makeElement("p", `Evidencia · ${label} · ${reference}`));
    }
    details.append(summary, body);
    row.append(details);
    return { row, status };
  });
  interventions.replaceChildren(...rows.map(({ row }) => row));

  $("empty").hidden = true;
  frame.hidden = false;
  $("record").disabled = soundControl.loading;
  $("fullscreen").disabled = soundControl.loading;
  $("compare-toggle").disabled = false;
  $("compare-swap").disabled = false;
}

function showState(preservePosition) {
  const { index, total, episode } = engine;
  const changes = preservePosition && command !== "reset" ? engine.changes(shownIndex, index) : undefined;
  const forward=index>shownIndex;
  renderPreview(preservePosition, changes, forward);
  if (changes) {
    const alreadyVisible=Boolean(visuals.visibleObjection());
    const receipt=visuals.step(index,forward);
    const revision=visuals.revision;
    const removed=forward&&[...changes.values()].some(kinds=>kinds.has("remove"));
    const bubbleCue=receipt!==null&&sound.isEnabled("objconfirm");
    if (receipt!==null) motion.finished.then(()=>{
      if (visuals.finish(receipt)&&bubbleCue) sound.play("objconfirm");
    });
    if (!bubbleCue) {
      if (!forward&&!alreadyVisible&&visuals.visibleObjection()&&sound.isEnabled("objection")) sound.play("objection");
      else if (removed&&sound.isEnabled("remove")) sound.play("remove");
      else if (forward&&preferences.flash&&motion.animations.length&&sound.isEnabled("confirm")) {
        motion.finished.then(()=>{
          if (revision===visuals.revision) sound.play(motion.flashes?.length?"confirm":"transform");
        });
      } else sound.play("transform");
    }
  } else {
    visuals.index=index;
    visuals.update();
  }
  shownIndex = index;
  avPanel.followState();
  $("counter").value = `${index}/${total}`;
  $("back").disabled = !index;
  $("reset").disabled = false;
  $("next").disabled = index >= total;
  const nextStep = episode.interventions[index];
  const currentStep=episode.interventions[index-1];
  const narrative=(label,step)=>step&&[label+" · "+step.title,step.problem,step.cue,step.visual,
    step.targets?.map(target=>target.framing??target.selector).join(" · "),step.change,step.why,
    step.evidenceIds?.map(id=>episode.evidence.get(id)?.label).filter(Boolean).join(", ")].filter(Boolean).join(" · ");
  const directed=[currentStep,nextStep].some(step=>step&&(step.cue||step.problem||step.visual||step.targets?.length));
  $("lab-narrative").hidden=!directed;
  $("lab-current").textContent=narrative("Actual",currentStep)??"";
  $("lab-next").textContent=narrative("Siguiente",nextStep)??"";

  $("objection").textContent = nextStep
    ? visuals.objection()?.text || "Sin objeción asociada."
    : "Secuencia completa.";

  rows.forEach(({ row, status }, i) => {
    const current = i === index - 1;
    const next = i === index;
    row.toggleAttribute("data-done", i < index);
    row.toggleAttribute("data-current", current);
    row.toggleAttribute("data-next", next);
    if (current) row.setAttribute("aria-current", "step");
    else row.removeAttribute("aria-current");
    status.textContent = current ? "Actual" : i < index ? "Ejecutada" : next ? "Próxima" : "Pendiente";
  });
  overlay.paint();
  presenterLink.publish();
}

function storageUnavailable() {
  $("storage-status").textContent = "El navegador no pudo guardar la sesión en este dispositivo.";
  $("storage-status").hidden = false;
}

const sessionReady = StudioSession.read().then(({ state, imported }) => {
  if (state) sessionState = state;
  if (sessionState.novaEdition !== novaEdition) {
    delete sessionState.drafts.nova;
    sessionState.active = "nova";
    sessionState.novaEdition = novaEdition;
  }
  importedFiles = imported;
  lastImport.hidden = !imported;
}).catch(storageUnavailable);

function liveDraft() {
  return {...Object.fromEntries(fields.map(field=>[field,$(field).value])),
    index:engine.index,audiovisual:visuals.draft()};
}
function saveDraft(imported) {
  if(imageMode.active) {
    imageMode.project.copy=Object.fromEntries(fields.map(field=>[field,$(field).value]));
    imageMode.persist().catch(()=>{});
    overlay.paint();
    presenterLink.publish();
    return;
  }
  sessionState.active = activeSource;
  sessionState.drafts[activeSource] = liveDraft();
  const upcoming=visuals.objection();
  if (upcoming) $("objection").textContent=upcoming.text;
  StudioSession.write(sessionState, imported).catch(storageUnavailable);
  overlay.paint();
  presenterLink.publish();
}

function fetchEpisodeFiles(paths) {
  if(!paths) throw new Error("Primero abrí una ficha en el estudio.");
  return Promise.all(paths.map(async path=>{
    const response=await fetch(`examples/${path}`);
    if(!response.ok) throw new Error("No se pudo cargar el episodio.");
    return [path.slice(path.indexOf("/")+1),await response.blob()];
  }));
}
function demo(key) {
  if (!demoCache.has(key)) {
    const loading = fetchEpisodeFiles(demoPaths[key]).then(paths=>Episodes.read(paths)).catch(error => {
      demoCache.delete(key);
      throw error;
    });
    demoCache.set(key, loading);
  }
  return demoCache.get(key);
}

async function openEpisode(key, files, request = ++importRequest, options = {}) {
  setError();
  await sessionReady;
  const paths = files ?? importedFiles;
  try {
    const [loaded] = await Promise.all([
      key === "imported" ? (async()=>{
        if(!options.validated) await labValidate(paths);
        return Episodes.read(paths);
      })() : demo(key),
      frameReady
    ]);
    if (request !== importRequest) return;
    if (files) {
      importedFiles = files;
      lastImport.hidden = false;
      if (options.draft) sessionState.drafts.imported=options.draft;
      else delete sessionState.drafts.imported;
    }
    if(imageMode.active || imageMode.waiting) imageMode.leave();
    comparison.close();
    compareButtons();
    queue.length = 0;
    motion.cancel();
    sound.stop();
    lab.picking=false;
    activeSource = key;
    selector.value = options.as ?? key;
    if (key === "imported") sessionState.as = options.as ?? (files ? undefined : sessionState.as);
    const draft = sessionState.drafts[key];
    let replayError;
    restoring = true;
    try {
      engine.load(loaded);
      if (draft) {
        for (const field of fields) $(field).value = draft[field] ?? loaded.episode[field];
        const index = Math.min(draft.index, engine.total);
        while (engine.index < index) engine.next();
      }
    } catch (error) {
      replayError = error;
    } finally {
      restoring = false;
    }
    visuals.load(engine.episode,draft?.audiovisual);
    avPanel.activateEpisode();
    showState(false);
    saveDraft(files);
    if (replayError) setError(replayError);
    return true;
  } catch (error) {
    if (request !== importRequest) return;
    selector.value = activeSource || "nova";
    setError(error);
    if (!activeSource) $("empty").textContent = "Elegí una demostración o importá un episodio.";
    return false;
  }
}

/* Salida de una fuente efímera (pestaña en vivo): reanuda el episodio HTML que ya estaba cargado, sin releerlo del disco. */
function restoreHtml() {
  if (imageMode.active || imageMode.waiting) imageMode.leave();
  comparison.close();
  compareButtons();
  if (!engine.episode) { frame.hidden = true; $("empty").hidden = false; return; }
  $("empty").hidden = true;
  frame.hidden = false;
  renderEpisode();
  visuals.load(engine.episode, sessionState.drafts[activeSource]?.audiovisual);
  avPanel.activateEpisode();
  showState(false);
}

function importEpisode(input) {
  if (!input.files.length) return;
  const files = Episodes.pathsFor(input.files);
  input.value = "";
  openEpisode("imported", files);
}

function setRecording(recording) {
  if (recording) { sound.stop(); imageMode.cancelEdit(); avPanel.cancelPick(); lab.picking=false; }
  const button = $("record");
  $("presenter").hidden = recording;
  studio.classList.toggle("recording", recording);
  button.setAttribute("aria-pressed", String(recording));
  button.textContent = recording ? "Volver a preparación" : "Modo grabación";
  direction.setRecording(recording);
  stagePro?.sync(recording);
  hybrid?.sync(recording);
  if (recording) frame.contentWindow.focus();
  else button.focus();
}

function updateCaptureLayout() {
  const capture = captureWindow || (document.fullscreenElement === studio);
  studio.classList.toggle("capture-only", capture);
  if (capture) { imageMode.cancelEdit(); avPanel.cancelPick(); lab.picking=false; }
  direction.setRecording(capture || studio.classList.contains("recording"));
  fitCanvas();
}

async function requestCapture() {
  sound.stop();
  const alternative = $("capture-window");
  alternative.href = captureURL.href;
  try {
    if (!document.fullscreenEnabled || !studio.requestFullscreen) throw new Error();
    await studio.requestFullscreen();
    frame.contentWindow.focus();
  } catch {
    alternative.hidden = false;
    alternative.focus();
  }
}

function leaveCapture() {
  if (document.fullscreenElement === studio) {
    document.exitFullscreen()?.catch(() => {});
    return true;
  }
  if (!captureWindow) return false;
  captureWindow = false;
  const url = new URL(location.href);
  url.searchParams.delete("lienzo");
  history.replaceState(null, "", url.href);
  updateCaptureLayout();
  $("fullscreen").focus();
  return true;
}

async function start() {
  const request = ++importRequest;
  await sessionReady;
  if (request !== importRequest) return;
  if (location.protocol !== "file:" && await importHub.seed().catch(() => false)) {
    return;
  }
  const key = sessionState.active;
  if (location.protocol === "file:" && key !== "imported") {
    $("empty").textContent = "Importá un episodio para abrir la ficha.";
    await frameReady;
    await imageMode.restore().catch(setError);
    return;
  }
  const opened = await openEpisode(key, undefined, request, key === "imported" ? { validated: true, as: sessionState.as } : {});
  if (opened === false && key !== "nova") await openEpisode("nova");
  if (activeSource) demo(activeSource === "atlas" ? "nova" : "atlas").catch(() => {});
  const chosen = importRequest;
  if(!imageMode.active && !imageMode.waiting) await imageMode.restore(() => importRequest === chosen).catch(setError);
}

function compareButtons() {
  $("compare-toggle").setAttribute("aria-pressed", String(comparison.mode === "split" || comparison.isReveal));
  $("compare-swap").setAttribute("aria-pressed", String(comparison.active && comparison.mode !== "split" && !comparison.isReveal));
}

async function compareAction(action) {
  if (action === "compare" && comparison.isReveal) comparison.leave();
  else if (action === "swap" && comparison.isReveal) comparison.focusSwap();
  else if (action === "compare" && comparison.mode==="split") comparison.close();
  else {
    const mode = action === "compare" ? "split" : comparison.mode === "original" ? "proposal" : "original";
    await comparison.open(mode);
  }
  compareButtons();
}

async function drain() {
  if (draining) return;
  draining = true;
  try {
    while (queue.length) {
      const action = queue.shift();
      try {
        setError();
        if (action === "compare" || action === "swap") {
          imageMode.cancelEdit();
          await compareAction(action);
        }
        else if (action.startsWith("av")) {
          if (action==="avActual") comparison.close();
          else await comparison.open(action==="avOriginal"?"original":"proposal");
          if (!visuals.heat) visuals.thermal(false);
          compareButtons();
          avPanel.reflect();
        }
        else if (imageMode.active && !comparison.active) await imageMode.step(action);
        else if (!comparison.active) {
          command = action;
          engine[action]();
          await motion.finished;
        }
      } catch (error) {
        queue.length = 0;
        setError(error);
      }
    }
  } finally {
    command = "";
    draining = false;
  }
}

function run(action) {
  if (!engine.episode && !imageMode.active) return false;
  if (["xray","fold","hook"].includes(action)) {
    const changed=overlay.toggle(action);
    if (action==="xray"&&!overlay.layer.hasAttribute("hidden")) sound.play("xray");
    return changed;
  }
  if (action==="audit") { audit.setArmed(!audit.armed); return true; }
  if (action==="spot") return direction.toggleSpot();
  if (action==="sweep") {
    if (comparison.mode==="split") comparison.sweep();
    else return false;
    return true;
  }
  if (action==="thermal" || action==="objection") {
    const handled=action==="thermal"?visuals.thermal():visuals.toggleObjection();
    avPanel.reflect();
    return handled;
  }
  if (action === "reset") {
    avPanel.cancelPick();
    visuals.reset();
    overlay.clear();
    avPanel.followState();
    sound.stop();
    command = action;
    queue.length = 0;
    comparison.close();
    compareButtons();
    motion.cancel();
    direction.cancel();
    setError();
    if(imageMode.active) imageMode.step("reset").catch(setError);
    else engine.reset();
    command = "";
  } else {
    queue.push(action);
    drain();
  }
  return true;
}

function shortcuts(event) {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
  const target = event.composedPath()[0];
  if (target.isContentEditable || target.closest?.("textarea, select, input:not([type=range]):not([type=checkbox])")) return;
  if (!comparison.active && !target.matches?.("#camera-control input[type=range]") && direction.pan(event.key)) {
    event.preventDefault();
    return;
  }
  if (event.repeat) return;
  if (event.key === "Escape") {
    if (comparison.close()) {
      compareButtons();
      event.preventDefault();
    } else if (imageMode.cancelEdit()) {
      imageMode.tell("Dibujo cancelado.");
      event.preventDefault();
    } else if (lab.picking) {
      lab.picking=false;
      lab.status("Selección cancelada.");
      event.preventDefault();
    } else if (avPanel.cancelPick() || visuals.dismiss()) {
      avPanel.reflect();
      event.preventDefault();
    } else if (direction.cancel()) {
      sound.play("out");
      event.preventDefault();
    } else if (overlay.clear()) event.preventDefault();
    else if (stagePro?.exitClean()) event.preventDefault();
    else if (leaveCapture()) event.preventDefault();
    else if ($("record").getAttribute("aria-pressed") === "true") {
      setRecording(false);
      event.preventDefault();
    }
    return;
  }
  const action=hotkeys.action(event.key);
  if (typeof action === "string" && run(action)) event.preventDefault();
}

for (const action of ["next", "back", "reset"]) {
  $(action).addEventListener("click", () => run(action));
}
for (const input of ["files", "folder"]) {
  $(input).addEventListener("change", event => importEpisode(event.currentTarget));
  $(input === "files" ? "import-files" : "import-folder").addEventListener("click", () => $(input).click());
}
$("compare-toggle").addEventListener("click", () => run("compare"));
$("spot-toggle").addEventListener("click", () => { if (direction.toggleSpot()) return; setError(new Error("Spotlight: primero seleccioná un elemento (clic, o clic derecho con AURA PEN).")); setTimeout(() => setError(), 2600); });
direction.addEventListener("spotchange", () => $("spot-toggle").setAttribute("aria-pressed", String(Boolean(direction.spotTarget))));
$("compare-swap").addEventListener("click", () => run("swap"));
engine.addEventListener("episode", renderEpisode);
engine.addEventListener("state", () => {
  if (restoring) return;
  showState(true);
  saveDraft();
});
selector.addEventListener("change", () => (selector.value === "bo" ? importHub.openSeed().catch(setError) : openEpisode(selector.value)));
$("record").addEventListener("click", ({ currentTarget }) => {
  setRecording(currentTarget.getAttribute("aria-pressed") !== "true");
  if (currentTarget.getAttribute("aria-pressed") === "true") stagePro?.fullscreen(document.documentElement); else if (document.fullscreenElement) document.exitFullscreen?.();
});
for (const field of fields) $(field).addEventListener("input", () => saveDraft());
document.addEventListener("keydown", shortcuts);
$("viewport").addEventListener("input", ({ target }) => {
  if (!target.value || !target.validity.valid) return;
  viewportWidth = target.valueAsNumber;
  fitCanvas();
});
$("viewport").addEventListener("blur", ({ target }) => { target.value = viewportWidth; });
$("fullscreen").addEventListener("click", requestCapture);
$("capture-window").href=captureURL.href;
$("capture-window").addEventListener("click",()=>{sound.stop(); presenterLink.passive=true;});
$("presenter-window").addEventListener("click",()=>{
  if (!presenterLink.open()) setError(new Error("Habilitá las ventanas emergentes para abrir el guion."));
});
for(const button of document.querySelectorAll("[data-studio-action]")) {
  button.addEventListener("click",()=>run(button.dataset.studioAction));
}
comparison.addEventListener("geometry",()=>{
  document.querySelector('[data-studio-action="sweep"]').disabled=comparison.mode!=="split";
});
document.addEventListener("fullscreenchange", updateCaptureLayout);
stagePro = new AuraStagePro({studio, stage, canvas, direction, run, fitCanvas, setRecording, query: new URLSearchParams(location.search).get("lienzo")});
hybrid = new AuraHybrid({studio, canvas, stagePro, direction, fitCanvas, cleanWindow: new URLSearchParams(location.search).get("lienzo") === "1"});
stagePro.hybrid = hybrid;
window.auraLive = new AuraLiveTab({imageMode, frame, canvas, stage, studio, restore: restoreHtml, ready: () => Boolean(engine.episode) || imageMode.active});
engine.addEventListener("episode", () => setTimeout(() => window.auraLive.reflect(), 300));
fitCanvas();
overlay.structural = new AuraStructuralView(overlay);
overlay.structural.auto = visuals.auto;
new AuraStructuralControl($("structural-ui"), overlay.structural);
new AuraRevealControl($("reveal-ui"), comparison, {
  open: async mode => { imageMode.cancelEdit(); await comparison.open(mode); compareButtons(); },
  leave: () => { comparison.leave(); setTimeout(compareButtons, 600); }
});
directorPanel = new AuraDirectorPanel({host: stagePro.director ?? document.createElement("div"), episodeKey: () => pen.space.context()?.episode ?? null, run, direction, engine, imageMode, comparison, overlay, visuals});
engine.addEventListener("episode", () => directorPanel.refresh());
new ResizeObserver(fitCanvas).observe(stage);
updateCaptureLayout();
start();
