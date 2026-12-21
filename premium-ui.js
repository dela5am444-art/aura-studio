"use strict";

(() => {
  const shell = document.querySelector(".studio");
  const find = selector => shell.querySelector(selector);
  const select = find("#episode-select");
  const header = find("#header-episode");
  const picture = find("#episode-art");
  const frame = find("#preview");
  const camera = find("#camera");
  const directionMode = find("#direction-mode");
  const timeline = find("#scene-timeline");
  const timelineItems = find("#timeline-items");
  const progress = find("#ui-progress");
  const thumbnails = new WeakMap();
  const proxies = [...shell.querySelectorAll("[data-ui-proxy]")];
  const panels = [...shell.querySelectorAll("[data-ui-panel]")];
  const directionButtons = [...shell.querySelectorAll("[data-ui-mode]")];
  let timelineCards = [];
  let optionsKey = "";
  let paintRequest = 0;

  function mirrorButton(button, target) {
    button.disabled = target.disabled;
    const pressed = target.type === "checkbox" ? String(target.checked) : target.getAttribute("aria-pressed");
    if (pressed !== null) button.setAttribute("aria-pressed", pressed);
  }

  for (const button of proxies) {
    const target = find(button.dataset.uiProxy);
    button.addEventListener("click", () => target.click());
    new MutationObserver(() => mirrorButton(button, target)).observe(target, {
      attributes: true, attributeFilter: ["disabled", "aria-pressed"]
    });
    target.addEventListener("input", () => mirrorButton(button, target));
    mirrorButton(button, target);
  }

  for (const button of panels) {
    const panel = document.getElementById(button.dataset.uiPanel);
    const reflect = () => button.setAttribute("aria-expanded", String(panel.open));
    button.setAttribute("aria-controls", panel.id);
    button.addEventListener("click", () => {
      panel.open = !panel.open;
      if (panel.open) panel.scrollIntoView({block:"nearest"});
    });
    panel.addEventListener("toggle", reflect);
    reflect();
  }

  function reflectDirection() {
    for (const button of directionButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.uiMode === directionMode.value || button.dataset.uiMode === "frame" && directionMode.value === "manual"));
    }
  }
  for (const button of directionButtons) {
    button.addEventListener("click", () => {
      directionMode.value = button.dataset.uiMode;
      directionMode.dispatchEvent(new Event("input", {bubbles:true}));
    });
  }
  directionMode.addEventListener("input", reflectDirection);
  reflectDirection();

  function syncEpisode() {
    const activeProject = imageMode.active ? imageMode.project : null;
    const choices = [...select.options].filter(option => !option.hidden);
    const key = JSON.stringify([activeProject?.name, choices.map(option => [option.value, option.textContent])]);
    if (key !== optionsKey) {
      const mode = activeProject && new Option(activeProject.name,"visual-image");
      if (mode) mode.disabled = true;
      header.replaceChildren(...choices.map(option => new Option(option.textContent, option.value)), ...(mode ? [mode] : []));
      optionsKey = key;
    }
    header.value = activeProject ? "visual-image" : select.value;
  }
  header.addEventListener("change", () => {
    select.value = header.value;
    select.dispatchEvent(new Event("change", {bubbles:true}));
  });

  async function makeThumbnail(blob) {
    const bitmap = await createImageBitmap(blob, {resizeWidth:280, resizeQuality:"high"});
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 280;
      canvas.height = 164;
      const width = Math.min(bitmap.width,bitmap.height * canvas.width / canvas.height);
      const height = width * canvas.height / canvas.width;
      const y = (bitmap.height - height) * .29;
      canvas.getContext("2d").drawImage(bitmap,(bitmap.width-width)/2,y,width,height,0,0,canvas.width,canvas.height);
      return canvas.toDataURL("image/webp",.84);
    } finally {
      bitmap.close();
    }
  }

  function sceneCard(scene, index) {
    const button = document.createElement("button");
    const img = new Image(140,82);
    const number = document.createElement("span");
    button.className = "timeline-item";
    button.type = "button";
    button.setAttribute("aria-label", "Escena " + (index+1) + ". " + scene.name);
    button.title = scene.name;
    img.alt = "";
    img.decoding = "async";
    number.textContent = index+1;
    button.append(img,number);
    button.addEventListener("click", () => {
      const scenes = find("#image-scene-list");
      scenes.value = scene.id;
      scenes.dispatchEvent(new Event("change", {bubbles:true}));
    });
    return {scene,button,img};
  }

  function syncTimeline() {
    if (!imageMode.active) {
      timeline.hidden = true;
      if (timelineCards.length) {
        timelineItems.replaceChildren();
        timelineCards = [];
      }
      return;
    }
    const {scenes,side} = imageMode.project;
    const selected = imageMode.scene;
    if (!selected) return;
    if (timelineCards.length !== scenes.length || timelineCards.some((card,index) => card.scene !== scenes[index])) {
      timelineCards = scenes.map(sceneCard);
      timelineItems.replaceChildren(...timelineCards.map(card => card.button));
    }
    for (const {scene,button,img} of timelineCards) {
      const selectedScene = scene === selected;
      button.setAttribute("aria-current", String(selectedScene));
      const blob = scene.sides[selectedScene ? side : 0].blob;
      if (img.sceneBlob === blob) continue;
      img.sceneBlob = blob;
      if (!thumbnails.has(blob)) thumbnails.set(blob, makeThumbnail(blob).catch(() => ""));
      thumbnails.get(blob).then(url => {
        if (url && img.isConnected && img.sceneBlob === blob) img.src = url;
      });
    }
    find("#timeline-count").textContent = scenes.length + (scenes.length === 1 ? " escena" : " escenas");
    timeline.hidden = false;
    const active = timelineCards.find(card => card.scene === selected).button;
    const left = active.offsetLeft;
    const current = timelineItems.scrollLeft;
    if (left < current) timelineItems.scrollLeft = left - 4;
    else if (left + active.offsetWidth > current + timelineItems.clientWidth) {
      timelineItems.scrollLeft = left + active.offsetWidth - timelineItems.clientWidth + 4;
    }
  }

  function syncProgress() {
    const [current,totalSteps] = find("#counter").value.split("/");
    const total = parseInt(totalSteps,10) || 0;
    const value = parseInt(current,10) || 0;
    const count = Math.min(total,32);
    if (count !== progress.children.length) {
      progress.replaceChildren(...Array.from({length:count}, () => document.createElement("span")));
    }
    const position = (value - Number(imageMode.active)) * count / Math.max(1,total);
    [...progress.children].forEach((segment,index) => {
      segment.toggleAttribute("data-passed", index < Math.floor(position));
      segment.toggleAttribute("data-current", index === Math.floor(position));
    });
  }

  function syncPortrait() {
    const doc = frame.contentDocument;
    const img = [...(doc?.images ?? [])].find(asset =>
      asset.naturalWidth >= 120 && asset.getClientRects().length && asset.getBoundingClientRect().width >= 65);
    if (img) {
      const src = img.currentSrc || img.src;
      if (picture.getAttribute("src") !== src) picture.src = src;
    }
    picture.hidden = !img;
  }

  function schedule() {
    if (paintRequest) return;
    paintRequest = requestAnimationFrame(() => {
      paintRequest = 0;
      syncEpisode();
      syncTimeline();
      syncProgress();
      syncPortrait();
      reflectDirection();
      for (const button of proxies) mirrorButton(button, find(button.dataset.uiProxy));
    });
  }
  const readout = find("#ui-zoom");
  new MutationObserver(() => {
    const value = +(/scale\(([^)]+)\)/.exec(camera.style.transform)?.[1] ?? 1);
    const label = Math.round(value * 100) + "%";
    if (readout.value !== label) readout.value = label;
  }).observe(camera, {attributes:true, attributeFilter:["style"]});

  const layoutObserver = new MutationObserver(schedule);
  for (const element of [select,find("#counter"),find("#product"),find("#error"),find("#image-scene-list")]) {
    layoutObserver.observe(element,{childList:true,characterData:true,subtree:true,attributes:element===select});
  }
  const watchedDocuments = new WeakSet();
  function watchPicture() {
    const doc = frame.contentDocument;
    if (!doc || watchedDocuments.has(doc)) return;
    watchedDocuments.add(doc);
    doc.addEventListener("load", event => {
      if (event.target.localName === "img") schedule();
    },true);
    schedule();
  }
  frame.addEventListener("load", watchPicture);
  watchPicture();
  schedule();
})();
