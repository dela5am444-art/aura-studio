"use strict";

const thermalControlKey="aura-studio-thermal-control";
const thermalDefaults={preset:"scientific",palette:null,level:100,opacity:76,softness:62,spread:118,
  saturation:107,mono:92,speed:900,transition:null};
const thermalSliders=[
  ["opacity","Opacidad",0,100,1],["level","Intensidad",30,160,1],["saturation","Saturación",40,200,1],
  ["softness","Suavizado",0,100,1],["spread","Extensión de campos",60,200,1],
  ["mono","Oscurecimiento del fondo",0,100,1],["speed","Duración del barrido",300,2500,50],
  ["transition","Duración de la transición",0,2500,10]
];

function thermalConfig(data,legacy={}) {
  const result={...thermalDefaults};
  if (!data) {
    for (const [key,,min,max] of thermalSliders) {
      if(Number.isFinite(legacy[key])) result[key]=clampDirection(legacy[key],min,max);
    }
    return result;
  }
  if (data.format!=="aura-thermal-config"||data.version!==1||!data.view||Array.isArray(data.view)) {
    throw new Error("Elegí un archivo compatible de AURA Thermal Control o Thermal Lab.");
  }
  const {preset="scientific",palette=null}=data.view;
  if (!Object.hasOwn(AURA_THERMAL_PRESETS,preset)||(palette!==null&&!Object.hasOwn(AURA_THERMAL_STOPS,palette))) {
    throw new Error("La configuración contiene un preset o una paleta desconocidos.");
  }
  Object.assign(result,{preset,palette});
  for (const [key,label,min,max] of thermalSliders) {
    if (!Object.hasOwn(data.view,key)||key==="transition"&&data.view[key]===null) continue;
    const value=data.view[key];
    if (!Number.isFinite(value)||value<min||value>max) throw new Error(`Valor inválido en «${label}».`);
    result[key]=value;
  }
  return result;
}

class AuraThermalControl {
  constructor(panel,visuals,legacy,run) {
    Object.assign(this,{panel,visuals,run,config:thermalConfig(null,legacy)});
    this.status=panel.querySelector("[role=status]");
    try {
      const saved=JSON.parse(localStorage.getItem(thermalControlKey));
      if(saved) this.config=thermalConfig(saved,legacy);
    } catch {}
    const host=panel.querySelector(".thermal-sliders");
    for (const [id,label,min,max,step] of thermalSliders) {
      const row=document.createElement("label");
      row.htmlFor="thermal-"+id;
      row.innerHTML=`${label} <output></output><input id="thermal-${id}" data-thermal="${id}" type="range" min="${min}" max="${max}" step="${step}">`;
      host.append(row);
    }
    this.usePresetTime=panel.querySelector("#thermal-preset-time");
    panel.addEventListener("input",({target})=>{
      if(target===this.usePresetTime) this.config.transition=target.checked?null:AURA_THERMAL_PRESETS[this.config.preset].transition;
      else if(target.dataset.thermal) this.config[target.dataset.thermal]=target.type==="range"?target.valueAsNumber:target.value||null;
      else return;
      this.save();
    });
    panel.addEventListener("click",event=>{
      const button=event.target.closest("button");
      if(!button) return;
      const id=button.id;
      if(id==="thermal-toggle") this.run("thermal");
      if(id==="thermal-reset") {this.config={...thermalDefaults};this.save();}
      if(id==="thermal-export") labDownload("aura-thermal-control.json",JSON.stringify(this.file(),null,2),"application/json");
      if(id==="thermal-import") panel.querySelector("#thermal-file").click();
    });
    panel.querySelector("#thermal-file").addEventListener("change",({target})=>this.import(target));
    this.save();
  }
  file() {
    return {format:"aura-thermal-config",version:1,engine:"AuraThermalField v2",view:this.config,...(this.visuals.auto&&{auto:this.visuals.auto.config})};
  }
  save() {
    const {preset,palette,transition,...view}=this.config;
    this.visuals.heatSettings={...view,thermalPreset:preset,thermal:{
      ...(palette&&{palette}), ...(transition!==null&&{transition})
    }};
    this.usePresetTime.checked=transition===null;
    for (const input of this.panel.querySelectorAll("[data-thermal]")) {
      const id=input.dataset.thermal;
      const value=this.config[id];
      if(input.type!=="range") {input.value=value??"";continue;}
      const shown=value??AURA_THERMAL_PRESETS[preset].transition;
      input.value=shown;
      input.disabled=id==="transition"&&transition===null;
      input.labels[0].querySelector("output").value=shown+(id==="speed"||id==="transition"?" ms":"%");
    }
    try {localStorage.setItem(thermalControlKey,JSON.stringify(this.file()));}
    catch {this.status.textContent="El navegador no pudo guardar la configuración.";}
    if(this.visuals.heat) this.visuals.update();
  }
  async import(input) {
    const file=input.files[0];
    input.value="";
    if(!file) return;
    try {
      const data=JSON.parse(await file.text());
      this.config=thermalConfig(data);
      if(data.auto&&this.visuals.auto&&typeof data.auto==="object") {
        const patch={};
        for(const key of Object.keys(auraAutoDefaults)) if(typeof data.auto[key]===typeof auraAutoDefaults[key]) patch[key]=data.auto[key];
        if(!Object.hasOwn(AURA_SCENARIOS,patch.scenario??"first")) delete patch.scenario;
        this.visuals.auto.set(patch);
      }
      this.save();
      this.status.textContent="Configuración térmica aplicada.";
    } catch(error) {
      this.status.textContent=error instanceof SyntaxError?"El archivo no contiene JSON válido.":error.message;
    }
  }
}
