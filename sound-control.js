"use strict";

const soundControlKey="aura-studio-sound-control";
const soundFamilies=Object.keys(AuraSoundEngine.FAMILIES);
const soundTestSequence=[["select",0],["zoom",.6],["spot",1.9],["transform",3.3],["confirm",4.6],
  ["select",6.2],["remove",6.7],["thermal",8],["xray",9.6],["compare",11],["objection",12.1],["objconfirm",13.1],["out",14]];

function defaultSoundConfig() {
  return {enabled:true,volume:34,selection:soundByCue("A"),effects:soundByCue(75),active:soundByCue(true)};
}
function soundByCue(value) {
  return Object.fromEntries(AuraSoundEngine.CUES.map(cue=>[cue,value]));
}
function soundPreferences() {
  const defaults=defaultSoundConfig();
  try {
    const saved=JSON.parse(localStorage.getItem(soundControlKey));
    if (saved) return parseSoundConfig(saved,defaults);
    const old=JSON.parse(localStorage.getItem("aura-studio-av"));
    if (old) {
      if (typeof old.enabled==="boolean") defaults.enabled=old.enabled;
      if (validSoundLevel(old.volume)) defaults.volume=old.volume;
      for (const cue of AuraSoundEngine.CUES) {
        const value=old.effects?.[cue==="objconfirm"?"objection":cue];
        if (validSoundLevel(value)) defaults.effects[cue]=value;
      }
    }
  } catch {}
  return defaults;
}
function validSoundLevel(value) {
  return Number.isInteger(value)&&value>=0&&value<=100;
}
function parseSoundConfig(data, base) {
  if (data?.version!==1||!["aura-sound-control","aura-sound-selection"].includes(data.format)) {
    throw new Error("Elegí una configuración de Sound Control o una selección exportada por Sound Lab.");
  }
  const config=structuredClone(base);
  if (data.format==="aura-sound-control") {
    if (typeof data.enabled!=="boolean"||!validSoundLevel(data.volume)||
      ![data.selection,data.active,data.effects].every(value=>value&&typeof value==="object"&&!Array.isArray(value))) {
      throw new Error("La configuración general de sonido está incompleta.");
    }
    config.enabled=data.enabled;
    config.volume=data.volume;
  } else if (!data.selection||typeof data.selection!=="object"||Array.isArray(data.selection)) {
    throw new Error("La selección no contiene variantes.");
  }
  for (const cue of AuraSoundEngine.CUES) {
    const family=data.selection[cue];
    if (soundFamilies.includes(family)) config.selection[cue]=family;
    else if (data.format!=="aura-sound-selection"||family!=null) throw new Error(`Variante inválida para ${cue}.`);
    if (data.format==="aura-sound-selection") continue;
    if (!validSoundLevel(data.effects[cue])||typeof data.active[cue]!=="boolean") throw new Error(`Nivel o activación inválidos para ${cue}.`);
    config.effects[cue]=data.effects[cue];
    config.active[cue]=data.active[cue];
  }
  return config;
}

class AuraSoundControl {
  constructor(root,sound) {
    Object.assign(this,{root,sound,rows:new Map()});
    this.status=root.querySelector("[role=status]");
    this.master=root.querySelector("#sound-master");
    this.mute=root.querySelector("#sound-mute");
    const fragment=document.createDocumentFragment();
    for (const cue of AuraSoundEngine.CUES) {
      const name=AuraSoundEngine.LABELS[cue];
      const row=document.createElement("section");
      row.dataset.cue=cue;
      row.className="sound-row";
      row.innerHTML=`<header><h3>${name}<small>${cue}</small></h3><label><input type="checkbox" data-active> Activo</label></header>
        <div class="sound-variants">${soundFamilies.map(family=>`<div class="sound-cell" data-family="${family}">
          <label><input type="radio" name="sound-${cue}" value="${family}" aria-label="${AuraSoundEngine.FAMILIES[family]} para ${name}">${family} · ${AuraSoundEngine.FAMILIES[family]}</label>
          <canvas width="192" height="52" aria-label="Forma de onda ${family} de ${name}"></canvas>
          <small class="sound-stats"></small>
          <button type="button" data-preview="${family}" disabled aria-label="Preescuchar ${name} · ${AuraSoundEngine.FAMILIES[family]}">▶ Probar</button>
        </div>`).join("")}</div>
        <div class="sound-row-tools"><label>Volumen <input type="range" data-volume min="0" max="100" aria-label="Volumen de ${name}"><output></output></label>
          <button type="button" data-compare disabled aria-label="Comparar variantes de ${name}">A → B → C</button></div>`;
      this.rows.set(cue,row);
      fragment.append(row);
    }
    root.querySelector(".sound-rows").append(fragment);
    root.addEventListener("input",event=>this.change(event.target));
    root.addEventListener("click",event=>this.click(event));
    root.querySelector("#sound-file").addEventListener("change",event=>this.import(event.target));
    sound.addEventListener("prepared",event=>this.showWave(event.detail));
    this.save();
    this.loading=true;
    this.preparation=this.prepare().finally(()=>{this.loading=false;});
  }
  async prepare() {
    try {
      await this.sound.prepare();
      this.root.querySelector("#sound-sequence").disabled=false;
      for (const row of this.rows.values()) row.querySelector("[data-compare]").disabled=false;
      this.status.textContent="36 sonidos listos.";
    } catch {
      this.status.textContent="No se pudo preparar el audio en este navegador.";
      this.root.querySelector("#sound-retry").hidden=false;
    }
  }
  showWave({family,cue,buffer,stats}) {
    const cell=this.rows.get(cue).querySelector(`[data-family=${family}]`);
    const canvas=cell.querySelector("canvas");
    const g=canvas.getContext("2d"),d=buffer.getChannelData(0),w=canvas.width,h=canvas.height;
    g.clearRect(0,0,w,h);
    g.fillStyle=getComputedStyle(cell).color;
    const step=Math.max(1,Math.floor(d.length/w));
    for(let x=0;x<w;x++){
      let m=0;
      for(let i=x*step;i<(x+1)*step&&i<d.length;i++) m=Math.max(m,Math.abs(d[i]));
      const v=Math.min(1,m)*h/2;
      g.fillRect(x,h/2-v,1,Math.max(1,v*2));
    }
    const info=cell.querySelector(".sound-stats");
    info.textContent=`${stats.durationMs} ms`;
    info.title=`Pico ${stats.peakDb.toFixed(1)} dBFS · RMS ${stats.rmsDb.toFixed(1)} dBFS · mono ${stats.monoDeltaDb.toFixed(1)} dB`;
    cell.querySelector("button").disabled=false;
  }
  sync() {
    const s=this.sound.settings;
    this.master.value=s.volume;
    this.root.querySelector("#sound-master-value").value=s.volume+"%";
    this.mute.checked=!s.enabled;
    for (const [cue,row] of this.rows) {
      row.querySelector("[data-active]").checked=s.active[cue];
      row.querySelector("[data-volume]").value=s.effects[cue];
      row.querySelector("output").value=s.effects[cue]+"%";
      const family=s.selection[cue];
      row.querySelector(`input[value=${family}]`).checked=true;
      for (const cell of row.querySelectorAll(".sound-cell")) cell.toggleAttribute("data-selected",cell.dataset.family===family);
    }
  }
  save() {
    this.sound.applyLevels();
    try {localStorage.setItem(soundControlKey,JSON.stringify(this.exportConfig()));}
    catch {this.status.textContent="El navegador no pudo guardar las preferencias de audio.";}
    this.sync();
  }
  exportConfig() {
    return {format:"aura-sound-control",version:1,engine:AuraSoundEngine.VERSION,...this.sound.settings};
  }
  assign(config) {
    this.sound.stop();
    Object.assign(this.sound.settings,config);
    this.sound.selection=config.selection;
    this.save();
  }
  change(input) {
    const s=this.sound.settings;
    const cue=input.closest("[data-cue]")?.dataset.cue;
    if(input===this.master) s.volume=input.valueAsNumber;
    else if(input===this.mute) s.enabled=!input.checked;
    else if(cue&&input.matches("[data-active]")) s.active[cue]=input.checked;
    else if(cue&&input.matches("[data-volume]")) s.effects[cue]=input.valueAsNumber;
    else if(cue&&input.type==="radio") s.selection[cue]=input.value;
    else return;
    this.save();
  }
  click(event) {
    const button=event.target.closest("button");
    if(!button) return;
    const cue=button.closest("[data-cue]")?.dataset.cue;
    if (button.id==="sound-stop") this.sound.stop();
    else if (button.id==="sound-reset") this.assign(defaultSoundConfig());
    else if (button.id==="sound-retry") { button.hidden=true; this.prepare(); }
    else if (button.id==="sound-apply") {
      const family=this.root.querySelector("#sound-family").value;
      Object.assign(this.sound.selection,soundByCue(family));
      this.save();
    } else if(button.id==="sound-export") {
      labDownload("aura-sound-control.json",JSON.stringify(this.exportConfig(),null,2),"application/json");
    } else if(button.id==="sound-import") this.root.querySelector("#sound-file").click();
    else if (button.dataset.preview||button.hasAttribute("data-compare")||button.id==="sound-sequence") {
      if (!this.sound.settings.enabled) {
        this.status.textContent="Desactivá el silencio general para escuchar.";
        return;
      }
      this.sound.unlock(event);
      if (button.dataset.preview) this.sound.play(cue,true,button.dataset.preview);
      else if (cue) {
        let at=0;
        const clips=soundFamilies.map(family=>{
          const clip={family,cue,at,preview:true};
          at+=this.sound.bank.get(family+"/"+cue).buffer.duration+.55;
          return clip;
        });
        this.sound.sequence(clips);
      } else this.sound.sequence(soundTestSequence.map(([name,at])=>({family:this.sound.familyOf(name),cue:name,at})));
    }
  }
  async import(input) {
    const file=input.files[0];
    input.value="";
    if (!file) return;
    try {
      this.assign(parseSoundConfig(JSON.parse(await file.text()),this.sound.settings));
      this.status.textContent="Configuración aplicada.";
    } catch (error) {
      this.status.textContent=error instanceof SyntaxError?"El archivo no contiene JSON válido.":error.message;
    }
  }
}
