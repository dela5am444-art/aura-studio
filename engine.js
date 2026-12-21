"use strict";

const AURA_OPERATION_LABELS = Object.freeze({
  text: "Reemplazar texto", image: "Reemplazar imagen", style: "Modificar CSS",
  remove: "Eliminar", insert: "Insertar HTML", move: "Mover", replace: "Reemplazar sección"
});

class AuraOperationError extends Error {
  constructor(step, stepIndex, operation, operationIndex, cause) {
    const target=operation?.selector ? ` Objetivo: ${operation.selector}.` : "";
    super(`Intervención ${stepIndex + 1} «${step.title}», operación ${operationIndex + 1}. ${cause.message}${target}`,{cause});
    this.interventionId=step.id;
    this.operationIndex=operationIndex;
  }
}

class AuraEngine extends EventTarget {
  #states;
  #changes;
  #nextKey;
  #assets;
  #episode;
  #index = 0;

  get episode() { return this.#episode; }
  get index() { return this.#index; }
  get total() { return this.#episode?.interventions.length ?? 0; }

  load({ episode, doc, assets }) {
    this.#episode = episode;
    this.#assets = assets;
    const original = doc.cloneNode(true);
    this.#nextKey = 0;
    this.#changes = [];
    this.#states = [{ doc: original, keys: new WeakMap() }];
    for (const element of snapshotElements(original)) this.#key(this.#states[0].keys, element);
    this.#index = 0;
    this.#emit("episode");
  }

  next() {
    if (!this.#episode || this.#index >= this.total) return;

    this.#prepare(this.#index + 1);
    this.#index += 1;
    this.#emit("state");
  }

  back() {
    if (!this.#index) return;
    this.#index -= 1;
    this.#emit("state");
  }

  reset() {
    if (!this.#index) return;
    this.#index = 0;
    this.#emit("state");
  }

  snapshot(index = this.#index) {
    return this.view(index)?.doc;
  }

  view(index = this.#index) {
    if (!this.#episode || !Number.isInteger(index) || index < 0 || index > this.total) return;
    this.#prepare(index);
    return this.#clone(this.#states[index]);
  }

  changes(from, to) {
    return Math.abs(from - to) === 1 ? this.#changes[Math.min(from, to)] : undefined;
  }

  #key(keys, element) {
    if (!keys.has(element)) keys.set(element, ++this.#nextKey);
    return keys.get(element);
  }

  #clone(state) {
    const doc = state.doc.cloneNode(true);
    const original = snapshotElements(state.doc);
    const keys = new WeakMap();
    snapshotElements(doc).forEach((element, index) => keys.set(element, state.keys.get(original[index])));
    return { doc, keys };
  }

  #prepare(index) {
    while (this.#states.length <= index) {
      const stepIndex = this.#states.length - 1;
      const step = this.#episode.interventions[stepIndex];
      const draft = this.#clone(this.#states[stepIndex]);
      const changes = new Map();
      for (const [operationIndex, operation] of step.operations.entries()) {
        try {
          const checked=this.strictResources?this.#assets.missing.size:0;
          const { target, replacement, inserted } = applyOperation(draft.doc, operation, this.#assets);
          if (this.strictResources&&this.#assets.missing.size>checked) {
            const missing=[...this.#assets.missing].slice(checked).join(", ");
            throw new Error(`Faltan recursos locales «${missing}».`);
          }
          if (replacement) draft.keys.set(replacement, this.#key(draft.keys, target));
          const touched = inserted ?? [replacement ?? target];
          for (const element of touched) {
            const key = this.#key(draft.keys, element);
            if (!changes.has(key)) changes.set(key, new Set());
            changes.get(key).add(operation.type);
          }
        } catch (error) {
          throw new AuraOperationError(step,stepIndex,operation,operationIndex,error);
        }
      }
      for (const element of snapshotElements(draft.doc)) this.#key(draft.keys, element);
      this.#changes.push(changes);
      this.#states.push(draft);
    }
  }

  #emit(type) {
    this.dispatchEvent(new CustomEvent(type, { detail: { index: this.index, total: this.total } }));
  }
}

function snapshotElements(doc) {
  return [doc.body, ...doc.body.querySelectorAll("*")];
}

function selectTarget(doc, selector) {
  if (typeof selector !== "string" || !selector.trim()) throw new Error("Falta un selector CSS.");
  let matches;
  try {
    matches = doc.querySelectorAll(selector);
  } catch {
    throw new Error(`Selector CSS inválido «${selector}».`);
  }
  if (matches.length !== 1 || !doc.body.contains(matches[0])) {
    throw new Error(`«${selector}» debe identificar un único elemento de la ficha. Coincidencias: ${matches.length}.`);
  }
  return matches[0];
}

const relativePositions = new Set(["before", "after", "prepend", "append"]);

function place(doc, target, node, position) {
  if (!relativePositions.has(position)) throw new Error("Posición inválida.");
  if (position === "before" || position === "after") {
    if (target === doc.body) throw new Error("No podés colocar elementos fuera de la ficha.");
    target[position](node);
  } else {
    if (target.namespaceURI === "http://www.w3.org/1999/xhtml"
        && /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/.test(target.localName)) {
      throw new Error("El destino no puede contener elementos.");
    }
    target[position](node);
  }
}

function fragmentFor(doc, target, html, assets, inside = false) {
  if (typeof html !== "string" || !html.trim()) throw new Error("Falta el bloque HTML.");
  const range = doc.createRange();
  if (inside) range.selectNodeContents(target);
  else range.selectNode(target);
  const fragment = range.createContextualFragment(html);
  assets.clean(fragment);
  if (!fragment.childElementCount) throw new Error("El bloque debe incluir HTML visible.");
  return fragment;
}

function applyOperation(doc, operation, assets) {
  if (!operation || typeof operation.type !== "string" || !Object.hasOwn(AURA_OPERATION_LABELS, operation.type)) {
    throw new Error("Tipo de operación desconocido.");
  }
  const { type, selector, value, position } = operation;
  const target = selectTarget(doc, selector);

  if (target === doc.body && !["insert", "style"].includes(type)) {
    throw new Error("Seleccioná un elemento dentro de body para esta operación.");
  }

  switch (type) {
    case "text":
      if (typeof value !== "string") throw new Error("El nuevo texto debe ser una cadena.");
      if (/^(script|style|img|source|input|br|hr|video|audio|textarea|select)$/.test(target.localName)) {
        throw new Error("Elegí un elemento de texto.");
      }
      target.textContent = value;
      break;
    case "image": {
      const src = typeof value === "string" ? assets.resolve(value) : undefined;
      if (target.localName !== "img" || !src?.toLowerCase().startsWith("data:image/")
          || (operation.alt !== undefined && typeof operation.alt !== "string")) {
        throw new Error("Seleccioná un img y una imagen local o embebida válida.");
      }
      target.removeAttribute("srcset");
      target.removeAttribute("sizes");
      if (target.parentElement?.localName === "picture") {
        target.parentElement.querySelectorAll(":scope > source").forEach(source => source.remove());
      }
      target.src = src;
      if (operation.alt !== undefined) target.alt = operation.alt;
      break;
    }
    case "style": {
      const { property, important } = operation;
      if (!target.style || typeof property !== "string" || !/^(?:--[\w-]+|-?[a-z][a-z0-9-]*)$/.test(property)
          || (!property.startsWith("--") && !CSS.supports(property, "initial"))
          || (important !== undefined && typeof important !== "boolean")) {
        throw new Error("Propiedad CSS o prioridad inválida.");
      }
      if (value === null) {
        target.style.removeProperty(property);
        break;
      }
      const css = typeof value === "string" && assets.css(value);
      if (!css || !css.trim() || !CSS.supports(property, css)) {
        throw new Error(`Valor CSS inválido para «${property}».`);
      }
      target.style.setProperty(property, css, important ? "important" : "");
      break;
    }
    case "remove":
      target.remove();
      break;
    case "insert": {
      if (!relativePositions.has(position)) throw new Error("Posición inválida.");
      const inside = position === "append" || position === "prepend";
      const fragment = fragmentFor(doc, target, value, assets, inside);
      const inserted = [...fragment.children];
      place(doc, target, fragment, position);
      return { target, inserted };
    }
    case "move": {
      const destination = selectTarget(doc, operation.destination);
      if (target.contains(destination)) throw new Error("El destino está dentro del elemento que se quiere mover.");
      place(doc, destination, target, position);
      break;
    }
    case "replace": {
      const fragment = fragmentFor(doc, target, value, assets);
      if (fragment.childElementCount !== 1 || [...fragment.childNodes].some(node =>
        node.nodeType === Node.TEXT_NODE && node.textContent.trim())) {
        throw new Error("El reemplazo debe tener un único elemento raíz.");
      }
      const replacement = fragment.firstElementChild;
      target.replaceWith(fragment);
      return { target, replacement };
    }
  }
  return { target };
}
