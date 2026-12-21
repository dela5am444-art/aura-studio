"use strict";

const motionDefaults = { duration: 420, flash: 15, strike: false, sweep: 1700, auto: false, reverse: false };
const motionClipped = new WeakSet();
const motionDimensions = new WeakMap();
const motionEasing = "cubic-bezier(.22,.72,.24,1)";
const motionAppearance = ("color background-color border-top-color border-right-color border-bottom-color border-left-color "
  + "border-radius box-shadow opacity").split(" ");
const ghostAppearance = [...motionAppearance, "border-top-width", "border-right-width", "border-bottom-width",
  "border-left-width", "font-size", "font-weight", "letter-spacing", "line-height", "padding-top", "padding-right",
  "padding-bottom", "padding-left", "font-family", "font-style", "white-space", "text-align",
  "text-transform", "text-decoration", "vertical-align", "display", "flex-direction", "align-items",
  "justify-content", "gap", "grid-template-columns", "object-fit", "object-position", "border-style",
  "background-image", "background-size", "overflow"];

function motionPreferences(panel) {
  const inputs = [...panel.querySelectorAll("[data-motion-pref]")];
  const settings = { ...motionDefaults };
  try {
    const saved = JSON.parse(localStorage.getItem("aura-studio-motion"));
    for (const input of inputs) {
      const name = input.dataset.motionPref;
      const value = name==="auto"&&!saved?.revision ? undefined : saved?.[name];
      if (typeof value === "boolean" && input.type === "checkbox") settings[name] = value;
      if (input.type === "range" && Number.isFinite(value)) {
        settings[name] = Math.min(+input.max, Math.max(+input.min, value));
      }
    }
  } catch {}
  function render() {
    for (const input of inputs) {
      const value = settings[input.dataset.motionPref];
      if (input.type === "checkbox") input.checked = value;
      else {
        input.value = value;
        input.labels[0].querySelector("output").value = value + (input.dataset.motionPref === "flash" ? "%" : " ms");
      }
    }
    try { localStorage.setItem("aura-studio-motion", JSON.stringify({...settings,revision:1})); } catch {}
  }
  for (const input of inputs) input.addEventListener("input", () => {
    settings[input.dataset.motionPref] = input.type === "checkbox" ? input.checked : input.valueAsNumber;
    render();
  });
  panel.querySelector("button").addEventListener("click", () => {
    Object.assign(settings, motionDefaults);
    render();
  });
  render();
  return settings;
}

function motionAllowed() {
  return typeof Element.prototype.animate === "function"
    && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

class AuraMotion {
  constructor(settings) {
    this.settings = settings;
    this.live = new Map();
    this.finished = Promise.resolve();
    this.animations = [];
  }

  capture(changes) {
    this.clearFlash();
    if (!changes || !motionAllowed()) return null;
    const captured = new Map();
    for (const [key, node] of this.live) {
      const rect = this.rect(node);
      if (!rect) continue;
      const kinds = changes.get(key);
      const view = node.ownerDocument.defaultView;
      const style = kinds && view.getComputedStyle(node);
      const visual = kinds?.has("style")
        ? Object.fromEntries(motionAppearance.map(property => [property, style.getPropertyValue(property)])) : null;
      const ghost = kinds && ["image", "text", "replace", "remove", "insert", "style"].some(type => kinds.has(type))
        ? this.copy(node, view) : null;
      captured.set(key, { rect, visual, ghost, node, opacity: style?.opacity ?? "1" });
    }
    return captured;
  }

  bind(snapshot, doc) {
    const originals = snapshotElements(snapshot.doc);
    const previous = this.live;
    this.live = new Map(snapshotElements(doc).map((node, index) => [snapshot.keys.get(originals[index]), node]));
    const matched = new Map();
    for (const [key, node] of previous) {
      if (this.live.has(key)) matched.set(node, this.live.get(key));
    }
    return matched;
  }

  rect(node) {
    if (!node?.isConnected || node === node.ownerDocument.body) return null;
    const rect = node.getBoundingClientRect();
    const view = node.ownerDocument.defaultView;
    if (rect.width < 1 || rect.height < 1 || rect.bottom < -100 || rect.right < -100
        || rect.top > view.innerHeight + 100 || rect.left > view.innerWidth + 100) return null;
    return rect;
  }

  copy(node, view) {
    if (node.matches("video, audio, canvas, iframe")) return null;
    const copy = node.cloneNode(true);
    const originals = [node, ...node.querySelectorAll("*")];
    const mapping = new Map();
    [copy, ...copy.querySelectorAll("*")].forEach((element, index) => {
      const original = originals[index];
      mapping.set(original, element);
      const style = view.getComputedStyle(original);
      element.removeAttribute("id");
      element.removeAttribute("data-aura-id");
      if (!element.style) return;
      for (const property of ghostAppearance) {
        element.style.setProperty(property, style.getPropertyValue(property), "important");
      }
      element.style.setProperty("animation", "none", "important");
      element.style.setProperty("transition", "none", "important");
    });
    return { copy, mapping };
  }

  overlay(doc) {
    if (!this.layer?.isConnected || this.layer.ownerDocument !== doc) {
      this.layer = doc.createElement("div");
      this.layer.dataset.auraMotion = "";
      this.layer.setAttribute("aria-hidden", "true");
      this.layer.inert = true;
      Object.assign(this.layer.style, { position: "fixed", inset: "0", overflow: "hidden",
        pointerEvents: "none", zIndex: "2147483646" });
      doc.documentElement.append(this.layer);
    }
    return this.layer;
  }

  place(node, rect) {
    const style = node.style;
    for (const [name, value] of Object.entries({ position: "absolute", top: rect.top + "px",
      left: rect.left + "px", width: rect.width + "px", height: rect.height + "px",
      margin: "0", "box-sizing": "border-box",
      "max-width": "none", "max-height": "none", "min-width": "0", "min-height": "0",
      "pointer-events": "none" })) style.setProperty(name, value, "important");
    this.overlay(node.ownerDocument).append(node);
  }

  plan(before, changes, forward) {
    const entries = [];
    const outgoing = new Map();
    if (!before) return { entries, outgoing, forward };
    for (const [key, node] of this.live) {
      const rect = this.rect(node);
      if (rect) entries.push({ node, rect, old: before.get(key), kinds: changes.get(key) });
    }
    for (const [key, old] of before) {
      const kinds = changes.get(key);
      const next = this.live.get(key);
      const rect = this.rect(next);
      const shrinks = rect && (rect.height + 2 < old.rect.height || rect.width + 2 < old.rect.width);
      if (old.ghost && kinds && (!next || (kinds.has("style") && shrinks)
        || ["text", "image", "replace"].some(type => kinds.has(type)))) {
        const shell = old.node.ownerDocument.createElement("div");
        this.place(shell, old.rect);
        const { copy } = old.ghost;
        Object.assign(copy.style, { position: "relative", inset: "auto", margin: "0",
          width: "100%", height: "100%", boxSizing: "border-box", transform: "none" });
        shell.append(copy);
        const item = { shell, old, next, kinds };
        outgoing.set(key, item);
      }
    }
    return { entries, outgoing, forward };
  }

  ghosts(plan) {
    const retained = new Map();
    for (const item of plan.outgoing.values()) {
      if (!item.next) for (const [old, copy] of item.old.ghost.mapping) retained.set(old, copy);
    }
    return retained;
  }

  animate(node, frames, options) {
    const effect = node.animate(frames, { duration: this.settings.duration, easing: motionEasing, ...options });
    if (frames.some(frame => frame.clipPath)) {
      motionClipped.add(node);
      effect.finished.then(() => motionClipped.delete(node), () => motionClipped.delete(node));
    }
    this.animations.push(effect);
    return effect;
  }

  play(plan) {
    if (!plan.entries.length && !plan.outgoing.size) return Promise.resolve();
    const visualRegions = [];
    const moved = new Map();
    const planned = plan.entries.flatMap(entry => {
      const { old, node, kinds } = entry;
      const rect = this.rect(node);
      if (!rect) return [];
      const view = node.ownerDocument.defaultView;
      const style = kinds ? view.getComputedStyle(node) : null;
      const appearance = [{}, {}];
      for (const [property, from] of Object.entries(old?.visual ?? {})) {
        const to = style?.getPropertyValue(property);
        if (to && from !== to) {
          const key = property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
          const start = from === "transparent" ? "rgba(0, 0, 0, 0)" : from;
          appearance[0][key] = start;
          appearance[1][key] = to;
        }
      }
      return { old, node, rect, kinds, appearance, opacity: style?.opacity ?? "1" };
    });
    for (const { old, node, rect, kinds, appearance, opacity } of planned) {
      let ancestor = node.parentElement;
      while (ancestor && !moved.has(ancestor)) ancestor = ancestor.parentElement;
      const parent = moved.get(ancestor) ?? { x: 0, y: 0 };
      if (old) {
        const delta = { x: old.rect.left - rect.left, y: old.rect.top - rect.top };
        const x = delta.x - parent.x, y = delta.y - parent.y;
        moved.set(node, delta);
        if (Math.abs(x) > .8 || Math.abs(y) > .8) {
          this.animate(node, [{ translate: `${x}px ${y}px` }, { translate: "0px 0px" }], { composite: "add" });
        }
      }
      if (!kinds) continue;
      visualRegions.push(node);
      if (Object.keys(appearance[0]).length) this.animate(node, appearance);
      const reveal = !old || ["text", "image", "replace"].some(type => kinds.has(type));
      if (reveal) {
        const cut = !old ? 96 : Math.max(0, 100 * (1 - old.rect.height / rect.height));
        const crop = kinds.has("image") ? 0 : cut;
        const frames = [{ opacity: 0, clipPath: `inset(0 0 ${crop}% 0)` }];
        if (old && !kinds.has("image")) frames.push({ opacity: 0, offset: .40 });
        frames.push({ opacity, clipPath: "inset(0 0 0% 0)" });
        const effect = this.animate(node, frames, old && !kinds.has("image") ? { easing: "linear" } : undefined);
        if (old && (old.rect.height > rect.height + 2 || old.rect.width > rect.width + 2)) {
          motionDimensions.set(node, { effect, x: Math.max(0, old.rect.width - rect.width),
            y: Math.max(0, old.rect.height - rect.height) });
          effect.finished.then(() => motionDimensions.delete(node), () => motionDimensions.delete(node));
        }
      } else if (kinds.has("style") && old && (rect.height - old.rect.height > 2 || rect.width - old.rect.width > 2)) {
        const bottom = Math.max(0, 100 * (1 - old.rect.height / rect.height));
        const right = Math.max(0, 100 * (1 - old.rect.width / rect.width));
        this.animate(node, [{ clipPath: `inset(0 ${right}% ${bottom}% 0)` }, { clipPath: "inset(0 0% 0% 0)" }]);
      }
    }
    for (const { shell, old, next, kinds } of plan.outgoing.values()) {
      const removed = !next;
      if (removed && plan.forward && this.settings.strike && kinds.has("remove")) {
        const line = shell.ownerDocument.createElement("div");
        Object.assign(line.style, { position: "absolute", left: "3%", right: "3%", top: "50%", height: "1px",
          background: "#fd4658", transformOrigin: "left", boxShadow: "0 0 5px #ad263a80" });
        shell.append(line);
        this.animate(line, [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: this.settings.duration * .52 });
      }
      const end = next ? planned.find(entry => entry.node === next)?.rect : null;
      const translation = end ? `translate(${end.left - old.rect.left}px,${end.top - old.rect.top}px)` : "none";
      const textSwap = !removed && !kinds.has("image") && (kinds.has("text") || kinds.has("replace"));
      const collapse = removed ? "inset(0 0 100% 0)" : "inset(0 0 0% 0)";
      const frames = [{ opacity: 1, clipPath: "inset(0 0 0% 0)", transform: "none" }];
      if (textSwap) frames.push({ opacity: 0, offset: .43 });
      else frames.push({ opacity: removed && this.settings.strike ? .88 : .62, offset: .26 });
      frames.push({ opacity: 0, clipPath: collapse, transform: translation });
      this.animate(shell, frames, textSwap ? { easing: "linear" } : undefined);
    }
    const batch = this.animations;
    const task = Promise.allSettled(batch.map(animation => animation.finished)).then(() => {
      if (this.animations !== batch) return;
      this.animations = [];
      for (const { shell } of plan.outgoing.values()) shell.remove();
      if (plan.forward) this.flash(visualRegions, plan.outgoing);
    });
    this.finished = task;
    return task;
  }

  flash(nodes, outgoing) {
    const level = this.settings.flash / 100;
    if (!level) return;
    const regions = nodes.map(node => [node, this.rect(node)]).filter(([, rect]) => rect);
    for (const { old, next } of outgoing.values()) {
      if (!next) regions.push([old.node, old.rect]);
    }
    if (!regions.length) return;
    this.flashes = regions.map(([node, rect]) => {
      const flash = node.ownerDocument.createElement("div");
      Object.assign(flash.style, { background: `rgb(59 229 152 / ${level * .24})`,
        boxShadow: `inset 0 0 0 1px rgb(133 255 183 / ${level * 2})`, borderRadius: "5px" });
      this.place(flash, rect);
      flash.animate([{ opacity: .9 }, { opacity: 0 }], { duration: 520, easing: "ease-out" })
        .finished.then(() => flash.remove(), () => flash.remove());
      return flash;
    });
  }

  clearFlash() {
    this.flashes?.forEach(node => node.remove());
    this.flashes = null;
  }

  cancel() {
    const batch = this.animations;
    this.animations = [];
    batch.forEach(animation => animation.cancel());
    this.clearFlash();
    this.layer?.remove();
    this.finished = Promise.resolve();
  }
}

// Restrict the semantic contour to the part of a live reveal or outgoing element that is still visible.
function visibleMotionRect(node, rect) {
  const dimensions = motionDimensions.get(node);
  const remaining = dimensions ? 1 - (dimensions.effect.effect.getComputedTiming().progress ?? 1) : 0;
  const sides = { left: rect.left, top: rect.top, right: rect.right + (dimensions?.x ?? 0) * remaining,
    bottom: rect.bottom + (dimensions?.y ?? 0) * remaining };
  for (let parent = node; parent; parent = parent.parentElement) {
    if (!motionClipped.has(parent) || (parent === node && dimensions)) continue;
    const clip = parent.ownerDocument.defaultView.getComputedStyle(parent).clipPath.match(/^inset\(([^)]+)\)$/);
    if (!clip) continue;
    const [top, right = top, bottom = top, left = right] = clip[1].split(" round ")[0].trim().split(/\s+/);
    const box = parent.getBoundingClientRect();
    const length = (value, basis) => value.endsWith("%") ? parseFloat(value) / 100 * basis : parseFloat(value);
    const limits = {
      left: box.left + length(left, box.width), top: box.top + length(top, box.height),
      right: box.right - length(right, box.width), bottom: box.bottom - length(bottom, box.height)
    };
    if (Object.values(limits).some(value => !Number.isFinite(value))) continue;
    sides.left = Math.max(sides.left, limits.left);
    sides.top = Math.max(sides.top, limits.top);
    sides.right = Math.min(sides.right, limits.right);
    sides.bottom = Math.min(sides.bottom, limits.bottom);
  }
  return sides;
}
