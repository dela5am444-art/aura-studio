"use strict";

const directionDefaults = Object.freeze({
  mode: "frame", zoom: 1.8, wheel: 100, speed: 450, margin: 3, stroke: 3.5, gap: 2,
  blur: 6, shade: 92, cursor: true, label: false, inspect: true,
  feather: 10, pad: 8, spotIn: 260, spotOut: 260, spotMulti: false, spotLead: 0, spotTight: true, spotAutoZoom: true
});
const directionFields = {
  mode: "direction-mode", stroke: "outline-width", gap: "outline-gap",
  blur: "blur-intensity", shade: "shade-intensity", cursor: "cursor-enabled",
  label: "label-enabled", inspect: "inspect-enabled",
  feather: "spot-feather", pad: "spot-pad", spotIn: "spot-in", spotOut: "spot-out", spotMulti: "spot-multi",
  spotLead: "spot-lead", spotTight: "spot-tight"
};
const directionStorage = "aura-studio-direction";
const directionUnits = { stroke: " px", gap: " px", blur: " px", shade: "%", feather: " px", pad: " px", spotIn: " ms", spotOut: " ms", spotLead: " %" };
const legacyCameraRanges = { zoom: [1.4, 2.2], wheel: [40, 220], speed: [180, 750], margin: [1, 18] };

function clampDirection(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function directionKey(element) {
  for (const attribute of ["data-aura-id", "id", "data-aura-key"]) {
    const value = element.getAttribute(attribute);
    if (value) return `[${attribute}="${CSS.escape(value)}"]`;
  }
}

function directionIdentity(element) {
  return [element.localName, element.getAttribute("alt") ?? element.getAttribute("name")
    ?? element.textContent.trim().slice(0, 90)].join("|");
}

function directionAnchor(element) {
  const identity = directionIdentity(element);
  const path = [];
  while (element !== element.ownerDocument.body) {
    const key = directionKey(element);
    if (key) return { key, path: path.reverse(), identity };
    const parent = element.parentElement;
    path.push(Array.from(parent.children).indexOf(element));
    element = parent;
  }
  return { path: path.reverse(), identity };
}

function resolveDirectionAnchor(doc, { key, path, identity }) {
  const matches = key ? doc.querySelectorAll(key) : [doc.body];
  let node = matches.length === 1 ? matches[0] : null;
  for (const index of path) node = node?.children[index];
  if (!node?.getClientRects().length) return null;
  const matchesIdentity = (key && !path.length) || directionIdentity(node) === identity;
  return matchesIdentity ? node : null;
}

/* Fotografías y medios: sin margen de aislamiento, para que el fondo de la página no quede como halo claro alrededor. */
function auraSpotMedia(node) {
  if (!node?.matches) return false;
  if (node.matches("img,picture,video,canvas,[data-aura-image-region],[data-aura-image-scene]")) return true;
  const view = node.ownerDocument.defaultView;
  if (/url\(/.test(view.getComputedStyle(node).backgroundImage)) return true;
  const media = node.querySelector("img,picture,video,canvas");
  if (!media) return false;
  const a = node.getBoundingClientRect(), b = media.getBoundingClientRect();
  return a.width * a.height > 0 && b.width * b.height / (a.width * a.height) > .82;
}

class AuraDirection extends EventTarget {
  constructor(canvas, frame) {
    super();
    this.canvas = canvas;
    this.frame = frame;
    this.camera = canvas.querySelector("#camera");
    this.spot = canvas.querySelector("#spotlight");
    this.label = canvas.querySelector("#spotlight-label");
    this.pointer = canvas.querySelector("#aura-pointer");
    this.inspection = canvas.querySelector("#inspection-edge");
    this.inputs = Object.fromEntries(Object.entries(directionFields).map(([key, id]) =>
      [key, document.getElementById(id)]));
    this.settings = { ...directionDefaults };
    this.targetAnimations = new Set();
    this.spotExtras = [];
    this.spotMask = new AuraSpotMask(this.spot, canvas);
    try {
      const saved = JSON.parse(localStorage.getItem(directionStorage));
      for (const [key, bounds] of Object.entries(legacyCameraRanges)) {
        if (Number.isFinite(saved?.[key])) this.settings[key] = clampDirection(saved[key], ...bounds);
      }
      for (const [key, input] of Object.entries(this.inputs)) {
        const value = saved?.[key];
        if (typeof value !== typeof directionDefaults[key]) continue;
        if (key === "inspect" && !saved.revision || key==="stroke" && saved.revision<3 && value===1 || key==="shade" && saved.revision<4 && value===70) continue;
        if (input.type === "range") this.settings[key] = clampDirection(value, +input.min, +input.max);
        else if (input.type === "checkbox" || Array.from(input.options).some(option => option.value === value)) {
          this.settings[key] = value;
        }
      }
    } catch {}
    for (const [key, input] of Object.entries(this.inputs)) {
      input.addEventListener("input", () => {
        if (input.type === "checkbox") this.settings[key] = input.checked;
        else this.settings[key] = input.type === "range" ? input.valueAsNumber : input.value;
        this.applySettings();
        if (key === "mode" && this.settings.mode === "spot") this.spotSelection();
      });
    }
    document.getElementById("direction-reset").addEventListener("click", () => {
      for (const key of Object.keys(directionFields)) this.settings[key] = directionDefaults[key];
      this.applySettings();
    });
    this.targetResize = new ResizeObserver(() => this.queuePaint());
    new ResizeObserver(() => this.queuePaint()).observe(canvas);
    this.applySettings();
  }

  get duration() {
    return matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : this.settings.speed;
  }

  attach(doc) {
    this.doc = doc;
    this.view = doc.defaultView;
    doc.documentElement.toggleAttribute("data-aura-cursor", this.settings.cursor);
    doc.addEventListener("click", event => this.click(event), true);
    doc.addEventListener("auxclick", event => event.preventDefault(), true);
    doc.addEventListener("mousedown", event => this.handButton(event), true);
    doc.addEventListener("pointerdown", event => this.startHand(event), true);
    doc.addEventListener("pointermove", event => this.moveHand(event), true);
    for (const type of ["pointerup","pointercancel","lostpointercapture"]) doc.addEventListener(type, () => this.endHand(), true);
    doc.addEventListener("pointermove", event => this.trackPointer(event), { passive: true });
    doc.documentElement.addEventListener("pointerleave", () => this.hidePointer());
    this.view.addEventListener("blur", () => { this.hidePointer(); this.endHand(); });
    this.view.addEventListener("resize", () => {
      if (this.zoomTarget) this.reframe();
      this.queuePaint();
    });
    doc.addEventListener("scroll", () => this.queuePaint(), { capture: true, passive: true });
    doc.addEventListener("wheel", event => this.wheelCamera(event), { passive: false });
    for (const type of ["transitionrun", "animationstart"]) {
      doc.addEventListener(type, ({ target }) => {
        if ([this.spotTarget, this.zoomTarget, this.inspectionTarget]
          .some(selection => selection && target.contains(selection.node))) this.trackAnimation(target);
      });
    }
    new MutationObserver(() => {
      if (this.spotTarget || this.zoomTarget || this.hoverPoint) this.queuePaint();
    }).observe(doc.documentElement, { attributes: true, childList: true, subtree: true });
  }

  applySettings() {
    for (const [key, input] of Object.entries(this.inputs)) {
      const value = this.settings[key];
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
      if (input.type === "range") input.labels[0].querySelector("output").value = value + directionUnits[key];
    }
    this.spot.style.setProperty("--spot-blur", `${this.settings.blur}px`);
    this.spot.style.setProperty("--spot-shade", `${this.settings.shade}%`);
    if (this.cam) this.cam.lastRamp = null;
    this.inspection.style.setProperty("--outline-width", `${this.settings.stroke}px`);
    this.inspection.style.setProperty("--outline-gap", `${this.settings.gap}px`);
    this.inspection.firstElementChild.hidden = !this.settings.label;
    this.label.hidden = !this.settings.label || this.spotTarget?.combined;
    this.doc?.documentElement.toggleAttribute("data-aura-cursor", this.settings.cursor);
    if (!this.settings.cursor) this.pointer.hidden = true;
    this.queuePaint();
    try { localStorage.setItem(directionStorage, JSON.stringify({ ...this.settings, revision: 4 })); } catch {}
  }

  click(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.button !== 0 || !event.detail || this.hand) return;
    const wordGesture = !event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey
      && this.settings.mode !== "spot" && !event.aura;
    if (wordGesture && event.detail > 1 && this.wordOnClick) return;
    this.clearWordClick?.();
    this.view.focus();
    this.trackPointer(event);
    if (this.settings.cursor && this.pointerPoint) this.ring(this.pointerPoint);
    if (event.ctrlKey && this.previewControl(event.target)) return;
    const target = frameTarget(event);
    if (!target) return;
    if (!this.dispatchEvent(new CustomEvent("pick", {detail:target,cancelable:true}))) {
      this.cue("select");
      return;
    }
    if (event.shiftKey) {
      this.spotClick(target, this.settings.spotMulti || event.ctrlKey || event.metaKey);
      return;
    }
    if (this.settings.mode === "spot") {
      const multi = this.settings.spotMulti || event.ctrlKey || event.metaKey;
      // Un objetivo chico (precio, etiqueta, icono) se aísla Y se acerca con zoom cinematográfico, centrado; lo grande no mueve la cámara.
      if (!multi && this.spotTarget?.node !== target.node && this.spotZoom(target, event)) return;
      // Un zoom manual (Ctrl+rueda) se conserva: aislar no debe hacer saltar la cámara.
      if (this.zoomTarget && !this.zoomTarget.manual) this.releaseZoom(true, false);
      this.spotClick(target, multi);
      return;
    }
    const word = wordGesture && this.rememberWord?.(event);
    if (word) {
      this.startWordClick(word, target, event);
      return;
    }
    this.focusClick(target, event);
  }

  spotList() { return this.spotTarget ? [...this.spotExtras, this.spotTarget] : []; }

  /* Selección desde otra capa (clic derecho o clic breve de AURA PEN): mismo flujo que un clic normal en la ficha.
     x, y en px CSS del documento del iframe. No usa la página completa como respaldo: sin elemento válido no hace nada. */
  pickAt(x, y, mods = {}) {
    if (!this.doc || !(x >= 0 && y >= 0 && x <= this.view.innerWidth && y <= this.view.innerHeight)) return false;
    const target = this.doc.elementFromPoint(x, y);
    if (!target || target === this.doc.documentElement || target === this.doc.body) return false;
    const before = [this.zoomTarget?.node, this.spotTarget?.node].join();
    this.click({ aura: "pen", button: 0, detail: 1, target, clientX: x, clientY: y, screenX: 0, screenY: 0,
      altKey: Boolean(mods.altKey), shiftKey: Boolean(mods.shiftKey), ctrlKey: Boolean(mods.ctrlKey), metaKey: Boolean(mods.metaKey),
      preventDefault() {}, stopImmediatePropagation() {} });
    return [this.zoomTarget?.node, this.spotTarget?.node].join() !== before;
  }

  /* Spotlight + zoom automático para objetivos chicos. Devuelve true si lo resolvió (zoom cinematográfico + aislamiento). */
  spotZoom(target, event) {
    if (this.zoomTarget?.manual || !this.spotWantsZoom?.(target)) return false;
    if (this.zoomTarget?.node !== target.node) this.focusClick(target, event, true);
    this.spotClick(target, false);
    return true;
  }

  /* Spotlight manual (tecla S, botón): aísla la selección actual o lo apaga. Si la selección es chica y la cámara no la
     está mostrando, también la acerca; lo que ya es grande no mueve la cámara. */
  toggleSpot() {
    if (this.spotTarget && !this.spotPendingClear) {
      this.setSpot(null);
      this.cue("out");
      return true;
    }
    const zoom = this.zoomTarget && !this.zoomTarget.manual ? this.zoomTarget : null;
    const target = zoom ?? (this.lastPick?.node?.isConnected && framingRect(this.lastPick) ? this.lastPick : null);
    if (!target) return false;
    const { node, label, native, group, identified, tight, union, word } = target;
    if (!this.zoomTarget && this.spotWantsZoom?.(target)) {
      const r = framingRect(target);
      this.focusClick(target, { clientX: (r.left + r.right) / 2, clientY: (r.top + r.bottom) / 2 }, true);
    }
    this.spotExtras = [];
    this.setSpot({ node, label, native, group, identified, tight, union, word });
    this.cue("spot");
    return true;
  }

  /* Aislamiento: un objetivo (alterna) o varios (acumula/quita con Shift+Ctrl+clic o con «Selección múltiple»). */
  spotClick(target, multi) {
    this.lastPick = target;
    const list = this.spotList(), index = list.findIndex(item => item.node === target.node);
    let next;
    if (multi && list.length && !this.spotTarget.combined) next = index >= 0 ? list.filter((_, i) => i !== index) : [...list, target];
    else next = this.spotTarget?.node === target.node ? [] : [target];
    this.spotExtras = next.slice(0, -1).map(item => ({ ...item, anchor: directionAnchor(item.node) }));
    this.setSpot(next.at(-1) ?? null);
    if (next.length && index < 0 || next.length === 1 && !multi) this.cue("spot");
  }

  clearSpot() { this.setSpot(null); }

  /* Activar Spotlight con un elemento ya seleccionado (marco rojo del encuadre) lo aísla en el acto, sin perder el zoom:
     el marco de selección y la máscara son cosas distintas, y el gesto natural es «selecciono → Spotlight». */
  spotSelection() {
    const target = this.zoomTarget;
    if (!target || target.manual || this.spotTarget?.node === target.node && !this.spotTarget.combined) return false;
    const { node, label, native, group, identified, tight, union } = target;
    this.spotExtras = [];
    this.setSpot({ node, label, native, group, identified, tight, union });
    this.cue("spot");
    return true;
  }

  focusClick(target, event, quiet = false) {
    if (this.zoomTarget?.node === target.node) {
      this.releaseZoom();
      this.cue("out");
      return;
    }

    const entering=!this.zoomTarget;
    this.returnScroll = null;
    const origin = this.zoomTarget?.origin ?? { x: this.view.scrollX, y: this.view.scrollY };
    const rect = framingRect(target);
    if (!rect) return;
    this.zoomTarget = {
      ...target, origin, anchor: directionAnchor(target.node),
      fractionX: clampDirection((event.clientX - rect.left) / rect.width, 0, 1),
      fractionY: clampDirection((event.clientY - rect.top) / rect.height, 0, 1)
    };
    this.lastPick = target;
    if (this.settings.mode === "cinematic") this.setSpot({ ...target, combined: true });
    else if (this.spotTarget?.combined) this.setSpot(null);
    else if (this.spotTarget && !this.spotExtras.length) {
      // Spotlight manual: el aislamiento acompaña a la nueva selección. Zoom normal: una selección nueva lo apaga.
      if (this.settings.mode === "manual") { const { node, label, native, group, identified, tight, union } = target; this.setSpot({ node, label, native, group, identified, tight, union }); }
      else this.setSpot(null);
    }
    this.observeTargets();
    this.reframe();
    if (!quiet) this.cue(entering ? "zoom" : "select");
  }

  cue(name) { this.dispatchEvent(new CustomEvent("cue",{detail:name})); }

  wheelCamera(event) {
    this.returnScroll = null;
    if (!this.zoomTarget || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.frame.clientHeight : 1;
    if (event.shiftKey) {
      this.view.scrollBy({ top: (event.deltaY || event.deltaX) * unit, behavior: "instant" });
      return;
    }
    this.wheelDelta = (this.wheelDelta || 0) + (event.deltaY || event.deltaX) * unit;
    this.queuePaint();
  }

  applyWheel() {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    if (!delta || !this.zoomTarget) return;
    const measure = this.measure();
    if (!measure) return;
    const old = this.zoomTarget.scale;
    const target = this.zoomTarget.manualScale = clampDirection(
      old * Math.exp(-clampDirection(delta, -180, 180) * this.settings.wheel / 72000), 1, 3.2);
    const x = clampDirection(this.cameraX + measure.x * old, .12, .88);
    const y = clampDirection(this.cameraY + measure.y * old, .12, .88);
    this.zoomTarget.scale = target;
    this.moveCamera(x - measure.x * target, y - measure.y * target, target, Math.min(this.duration, 220));
  }

  /* Botón central: mantenerlo apretado y arrastrar mueve la página en cualquier dirección (como Figma), aun con zoom manual.
     Un clic central corto (sin arrastrar) conserva el gesto anterior: activar/soltar la mano. */
  handButton(event) {
    if (event.button!==1) return;
    event.preventDefault();
    this.mid={x:event.screenX,y:event.screenY,moved:false,target:event.target,pointerId:event.pointerId??1};
    if (!this.midBound) {
      this.midBound=true;
      for (const root of [document,this.doc]) {
        root.addEventListener("pointermove",e=>this.midMove(e),true);
        root.addEventListener("pointerup",e=>this.midUp(e),true);
        root.addEventListener("mouseup",e=>this.midUp(e),true);
      }
    }
  }

  midMove(event) {
    const m=this.mid;
    if (!m || !(event.buttons&4)) { if (m && !(event.buttons&4)) this.midUp(event); return; }
    if (!m.moved) {
      if (Math.hypot(event.screenX-m.x,event.screenY-m.y)<5) return;
      m.moved=true;
      if (!this.zoomTarget && !this.beginManualZoom?.()) { this.mid=null; return; }
      m.wasHand=this.hand;
      if (!this.hand) this.setHand(true);
      this.startHand({button:0,screenX:m.x,screenY:m.y,target:m.target,pointerId:m.pointerId,preventDefault(){}});
    }
    event.preventDefault?.();
    this.moveHand(event);
  }

  midUp(event) {
    const m=this.mid;
    if (!m || event.type!=="pointermove" && event.button!==1) return;
    this.mid=null;
    if (m.moved) {
      this.endHand();
      if (!m.wasHand) this.setHand(false);
      return;
    }
    if (!this.zoomTarget) return;
    if (this.hand) {
      this.releaseZoom(true,false);
      this.cue("out");
    } else this.setHand(true);
  }

  setHand(active) {
    this.hand=active;
    if (!active) this.endHand();
    this.doc?.documentElement.toggleAttribute("data-aura-hand",active);
    this.hidePointer();
    this.queuePaint();
  }

  startHand(event) {
    if (!this.hand || event.button!==0) return;
    event.preventDefault();
    this.returnScroll=null;
    const matrix=new DOMMatrix(getComputedStyle(this.camera).transform);
    const {width,height}=this.canvas.getBoundingClientRect();
    this.drag={x:event.screenX,y:event.screenY,left:matrix.e/width,top:matrix.f/height,
      width,height,scale:matrix.a,scroll:this.view.scrollY};
    this.zoomTarget.manualScale=this.zoomTarget.scale=matrix.a;
    this.moveCamera(this.drag.left,this.drag.top,matrix.a,0);
    this.doc.documentElement.setAttribute("data-aura-drag","");
    event.target.setPointerCapture?.(event.pointerId);
  }

  moveHand(event) {
    if (!this.drag) return;
    const d=this.drag;
    const rawY=d.top+(event.screenY-d.y)/d.height;
    const y=clampDirection(rawY,1-d.scale,0);
    this.view.scrollTo({top:d.scroll+(y-rawY)*this.frame.clientHeight/d.scale,behavior:"instant"});
    this.moveCamera(d.left+(event.screenX-d.x)/d.width,y,d.scale,0);
  }

  endHand() {
    this.drag=null;
    this.doc?.documentElement.removeAttribute("data-aura-drag");
  }

  pan(key) {
    if (!this.zoomTarget) return false;
    const displacement = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[key];
    if (!displacement) return false;
    const [x, y] = displacement;
    this.returnScroll = null;
    const scale = this.zoomTarget.manualScale = this.zoomTarget.scale;
    this.moveCamera(this.cameraX + x * .08, this.cameraY + y * .08, scale, Math.min(this.duration, 130));
    return true;
  }

  previewControl(node) {
    const control = node.closest("[data-aura-preview-control]");
    if (control?.matches("summary") && control.parentElement.matches("details")) {
      control.parentElement.open = !control.parentElement.open;
      return true;
    }
    if (control?.matches("label") && control.control?.matches('input[type="radio"]') && !control.control.form) {
      control.control.checked = true;
      if (this.zoomTarget && !framingRect(this.zoomTarget)) this.releaseZoom();
      return true;
    }
    return false;
  }

  setSpot(target, anchor = target && directionAnchor(target.node)) {
    this.targetAnimations.clear();
    this.spotTarget = target ? { ...target, anchor } : null;
    if (!target || target.combined) this.spotExtras = [];
    this.spot.style.setProperty("--spot-ms", `${target ? this.settings.spotIn : this.settings.spotOut}ms`);
    if (target) {
      for (let ancestor = target.node; ancestor; ancestor = ancestor.parentElement) this.trackAnimation(ancestor);
      this.label.textContent = framingName(target);
    } else {
      this.spot.removeAttribute("data-active");
    }
    this.observeTargets();
    this.spot.toggleAttribute("data-combined", Boolean(target?.combined));
    this.label.hidden = !this.settings.label || Boolean(target?.combined);
    this.queuePaint();
    this.dispatchEvent(new Event("spotchange"));
  }

  observeTargets() {
    this.targetResize.disconnect();
    if (this.zoomTarget) this.targetResize.observe(this.zoomTarget.node);
    for (const item of this.spotList()) this.targetResize.observe(item.node);
    if (this.zoomTarget || this.spotTarget) this.targetResize.observe(this.doc.body);
  }

  setRecording(recording) {
    this.recording = recording;
    this.hidePointer();
  }

  trackAnimation(node) {
    for (const animation of node.getAnimations()) {
      if (animation.playState === "running") this.targetAnimations.add(animation);
    }
    this.queuePaint();
  }

  measure() {
    const target = this.zoomTarget;
    const rect = framingRect(target);
    if (!rect) return null;
    return framingMeasure(target, this.frame, this.view, {
      x: rect.left + rect.width * target.fractionX,
      y: rect.top + rect.height * target.fractionY
    });
  }

  reframe(previous) {
    const measure = this.measure();
    if (!measure) return;
    const padding = this.settings.margin / 100;
    // Encuadre híbrido: `safe` son insets (0..1) de la región visible; sin él, la geometría es la original.
    const sf = this.safe ?? { l: 0, t: 0, r: 0, b: 0 }, safeW = 1 - sf.l - sf.r, safeH = 1 - sf.t - sf.b;
    const scale = this.zoomTarget.manualScale ?? clampDirection(
      Math.min((safeW - 2 * padding) / measure.relativeWidth, (safeH - 2 * Math.max(padding, .04)) / measure.relativeHeight),
      1, this.settings.zoom);
    const preserve = Boolean(previous);
    const anchorX = preserve ? previous.x : (sf.l + 1 - sf.r) / 2;
    const anchorY = preserve ? previous.y : .47 + ((sf.t + 1 - sf.b) / 2 - .5);
    let scrollX = preserve ? this.view.scrollX : measure.scrollX;
    let scrollY = preserve ? this.view.scrollY : measure.scrollY;
    if (previous?.visible) {
      const root = this.doc.scrollingElement;
      const keepVisible = (center, future, size, anchor, offset, scroll, viewport, content) => {
        if (Math.abs(center - future) < .002) return scroll;
        const local = clampDirection((anchor - offset) / scale, size / 2, 1 - size / 2);
        return clampDirection(scroll + (center - local) * viewport, 0, Math.max(0, content - viewport));
      };
      scrollX = keepVisible(measure.x, measure.futureX, measure.relativeWidth, anchorX,
        this.cameraX, scrollX, this.frame.clientWidth, root.scrollWidth);
      scrollY = keepVisible(measure.y, measure.futureY, measure.relativeHeight, anchorY,
        this.cameraY, scrollY, this.frame.clientHeight, root.scrollHeight);
    }
    const dx = scrollX - this.view.scrollX;
    const dy = scrollY - this.view.scrollY;
    const centerX = measure.x - dx / this.frame.clientWidth;
    const centerY = measure.y - dy / this.frame.clientHeight;
    const fit = (center, size, anchor) => {
      const proposed = anchor - center * scale;
      const minimum = Math.max(1 - scale, -(center - size / 2) * scale);
      const maximum = Math.min(0, 1 - (center + size / 2) * scale);
      return minimum <= maximum ? clampDirection(proposed, minimum, maximum) : proposed;
    };
    this.zoomTarget.scale = scale;
    const duration = preserve ? Math.min(260, this.duration) : this.duration;
    // When an intervention moves a section far away, cut the layout scroll before paint
    // to keep the same visual subject instead of flying over unrelated content.
    const distantMove = preserve && Math.abs(dy) > this.frame.clientHeight * .7;
    this.scrollCamera(scrollX, scrollY, distantMove ? 0 : duration);
    this.moveCamera(fit(centerX, measure.relativeWidth, anchorX), fit(centerY, measure.relativeHeight, anchorY),
      scale, duration);
  }

  scrollCamera(toX, toY, duration) {
    const { scrollX: x, scrollY: y } = this.view;
    if (Math.abs(toX - x) < 1 && Math.abs(toY - y) < 1) return;
    if (duration) {
      this.returnScroll = { x, y, toX, toY, start: performance.now(), duration };
      this.queuePaint();
    } else {
      this.view.scrollTo({ left: toX, top: toY, behavior: "instant" });
    }
  }

  moveCamera(x, y, scale, duration = this.duration) {
    this.cameraX = clampDirection(x, 1 - scale, 0);
    this.cameraY = clampDirection(y, 1 - scale, 0);
    const end = `translate(${this.cameraX * 100}%, ${this.cameraY * 100}%) scale(${scale})`;
    if (this.camera.style.transform === end && duration) return;
    const transform = duration ? getComputedStyle(this.camera).transform : "";
    this.animation?.cancel();
    this.camera.style.transform = end;
    this.animation = duration ? this.camera.animate([{ transform }, { transform: end }],
      { duration, easing: "cubic-bezier(.45,0,.22,1)" }) : null;
    if (this.animation) this.animation.onfinish = () => this.queuePaint();
    this.queuePaint();
  }

  releaseZoom(animate = true, restoreScroll = true) {
    const target = this.zoomTarget;
    if (this.hand) this.setHand(false);
    this.zoomTarget = null;
    this.wheelDelta = 0;
    if (this.spotTarget?.combined) this.setSpot(null);
    else this.observeTargets();
    this.returnScroll = null;
    const duration = animate ? this.duration : 0;
    if (target && restoreScroll) this.scrollCamera(target.origin.x, target.origin.y, duration);
    this.moveCamera(0, 0, 1, duration);
  }

  cancel() {
    if (!this.zoomTarget && !this.spotTarget) return false;
    if (this.spotTarget) this.setSpot(null);
    if (this.zoomTarget) this.releaseZoom();
    return true;
  }

  beforeRender(preserve) {
    this.clearWordClick?.();
    this.controlStates = new Map();
    if (preserve) {
      for (const control of this.doc.querySelectorAll("[data-aura-preview-control]")) {
        const node = control.matches("summary") ? control.parentElement : control.control;
        if (node?.id && node.matches('details,input[type="radio"]')) {
          this.controlStates.set(node.id, node.matches("details") ? node.open : node.checked);
        }
      }
    }
    if (!preserve) {
      this.setSpot(null);
      this.releaseZoom(false, false);
      this.hidePointer();
    }
    const measure = this.zoomTarget && this.measure();
    const matrix = new DOMMatrix(getComputedStyle(this.camera).transform);
    this.previousCenter = measure && {
      x: matrix.e / this.canvas.clientWidth + measure.x * matrix.a,
      y: matrix.f / this.canvas.clientHeight + measure.y * matrix.d,
      visible: Boolean(framingOverlay(this.zoomTarget, this.frame, this.canvas))
    };
    this.returnScroll = null;
    this.inspectionTarget = null;
  }

  restorePreviewControls() {
    for (const [id, value] of this.controlStates) {
      const node = this.doc.getElementById(id);
      if (node?.matches("details")) node.open = value;
      if (node?.matches('input[type="radio"]')) node.checked = value;
    }
  }

  afterRender(matched, ghosts) {
    this.doc.documentElement.toggleAttribute("data-aura-cursor", this.settings.cursor);
    const resolve = target => {
      const node = matched?.get(target.node);
      return node?.getClientRects().length ? node : resolveDirectionAnchor(this.doc, target.anchor);
    };
    if (this.zoomTarget) {
      const node = resolve(this.zoomTarget);
      const ghost = !node && ghosts?.get(this.zoomTarget.node);
      if (node) {
        this.zoomTarget.node = node;
        this.zoomTarget.outgoing = false;
        this.zoomTarget.lockScale = undefined;
        this.reframe(this.previousCenter ?? { x: .5, y: .47 });
      } else if (ghost) {
        this.zoomTarget.node = ghost;
        this.zoomTarget.outgoing = true;
      } else {
        this.releaseZoom();
      }
    }
    if (this.spotTarget) {
      const { anchor } = this.spotTarget;
      const node = resolve(this.spotTarget);
      const ghost = !node && ghosts?.get(this.spotTarget.node);
      if (node || ghost) this.setSpot({ ...this.spotTarget, node: node || ghost, outgoing: Boolean(ghost) }, anchor);
      else this.setSpot(null);
      this.spotExtras = this.spotExtras.map(item => {
        const found = resolve(item);
        return found ? { ...item, node: found } : null;
      }).filter(Boolean);
      this.observeTargets();
    } else {
      this.observeTargets();
    }
  }

  watchMotion(task) {
    this.motionTask = task;
    this.queuePaint();
    task.finally(() => {
      if (this.motionTask === task) this.finishMotion();
    });
  }

  finishMotion() {
    this.motionTask = null;
    if (this.spotTarget?.outgoing) this.setSpot(null);
    if (this.zoomTarget?.outgoing) this.releaseZoom();
    this.queuePaint();
  }

  canvasPoint(event) {
    const frame = this.frame.getBoundingClientRect();
    const canvas = this.canvas.getBoundingClientRect();
    return {
      x: frame.left - canvas.left + event.clientX * frame.width / this.frame.clientWidth,
      y: frame.top - canvas.top + event.clientY * frame.height / this.frame.clientHeight
    };
  }

  trackPointer(event) {
    if (event.pointerType === "touch" || this.hand) return;
    this.hoverPoint = { ...this.canvasPoint(event), altKey: event.altKey };
    if (this.settings.cursor) {
      this.pointerPoint = this.hoverPoint;
      this.pointerDirty = true;
    }
    this.queuePaint();
  }

  hoverTarget() {
    if (!this.settings.inspect || this.spotTarget || !this.hoverPoint) return null;
    const frame = this.frame.getBoundingClientRect();
    const canvas = this.canvas.getBoundingClientRect();
    const { x, y, altKey } = this.hoverPoint;
    const clientX = (x + canvas.left - frame.left) * this.frame.clientWidth / frame.width;
    const clientY = (y + canvas.top - frame.top) * this.frame.clientHeight / frame.height;
    return frameTarget({ target: this.doc.elementFromPoint(clientX, clientY), clientX, clientY, altKey });
  }

  hidePointer() {
    this.pointerPoint = null;
    this.pointer.hidden = true;
    this.hoverPoint = null;
    if (!this.zoomTarget) this.inspection.hidden = true;
    this.queuePaint();
  }

  ring({ x, y }) {
    const ring = document.createElement("span");
    ring.className = "cursor-ring";
    ring.style.transform = `translate(${x - 14}px, ${y - 14}px)`;
    this.canvas.insertBefore(ring, this.pointer);
    if (!this.duration) {
      setTimeout(() => ring.remove(), 100);
      return;
    }
    const transform = ring.style.transform;
    ring.animate([{ transform: transform + " scale(.45)", opacity: .85 },
      { transform: transform + " scale(1.35)", opacity: 0 }], { duration: 240, easing: "ease-out" })
      .onfinish = () => ring.remove();
  }

  queuePaint() {
    if (this.paintRequest) return;
    this.paintRequest = requestAnimationFrame(now => this.paint(now));
  }

  paint(now) {
    this.paintRequest = 0;
    this.applyWheel();
    if (this.returnScroll) {
      const { x, y, toX, toY, start, duration } = this.returnScroll;
      const t = clampDirection((now - start) / duration, 0, 1);
      const progress = t * t * (3 - 2 * t);
      this.view.scrollTo({ left: x + (toX - x) * progress, top: y + (toY - y) * progress, behavior: "instant" });
      if (t === 1) this.returnScroll = null;
    }
    if (this.spotTarget) this.paintSpot();
    const target = this.zoomTarget ?? this.hoverTarget();
    const bounds = target && framingOverlay(target, this.frame, this.canvas);
    if (bounds) {
      this.positionOverlay(this.inspection, bounds);
      if (this.settings.label) {
        const name = framingName(target);
        if (this.inspection.firstElementChild.textContent !== name) this.inspection.firstElementChild.textContent = name;
      }
    }
    this.inspectionTarget = target;
    this.inspection.toggleAttribute("data-locked", Boolean(this.zoomTarget));
    // Con Spotlight sobre el mismo elemento, el marco de selección sobra: el protagonista ya está aislado.
    this.inspection.hidden = !bounds || Boolean(target && this.spotTarget && this.spotList().some(item => item.node === target.node));
    if (this.settings.cursor && this.pointerDirty && this.pointerPoint) {
      const { x, y } = this.pointerPoint;
      this.pointer.style.transform = `translate3d(${x}px,${y}px,0)`;
      this.pointer.hidden = false;
      this.pointerDirty = false;
    }
    for (const animation of this.targetAnimations) {
      if (animation.playState !== "running") this.targetAnimations.delete(animation);
    }
    if (this.observeScene || this.observeStructure) this.dispatchEvent(new Event("geometry"));
    const tracking = this.spotTarget || this.zoomTarget || this.inspectionTarget || this.observeScene || this.observeStructure;
    if (this.returnScroll || tracking
        && (this.motionTask || this.animation?.playState === "running" || this.targetAnimations.size)) this.queuePaint();
  }

  positionOverlay(overlay, bounds) {
    for (const [side, value] of Object.entries(bounds)) overlay.style.setProperty(`--spot-${side}`, `${value}px`);
  }

  paintSpot() {
    if (!framingRect(this.spotTarget)) {
      this.setSpot(null);
      return;
    }
    const rects = [];
    this.spotExtras = this.spotExtras.filter(item => framingRect(item));
    for (const item of this.spotList()) {
      const box = framingOverlay(item, this.frame, this.canvas);
      if (box) rects.push(this.settings.spotTight && auraSpotMedia(item.node) ? { ...box, media: true } : box);
    }
    const bounds = framingOverlay(this.spotTarget, this.frame, this.canvas);
    if (bounds) this.positionOverlay(this.spot, bounds);
    this.spot.toggleAttribute("data-multi", this.spotExtras.length > 0);
    this.spot.toggleAttribute("data-active", rects.length > 0);
    const key = this.spotList().map(item => item.node).join();
    if (this.spotMask.paint(rects, this.settings, key, this.duration)) this.queuePaint();
  }
}
