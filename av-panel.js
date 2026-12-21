"use strict";

function avPreferences() {
  const defaults={...avDefaults};
  try {
    const saved=JSON.parse(localStorage.getItem("aura-studio-av"))??{};
    for (const key of Object.keys(avDefaults)) {
      if (typeof saved[key]===typeof defaults[key]) defaults[key]=saved[key];
    }
  } catch {}
  return defaults;
}

class AuraAVPanel {
  constructor(panel,visuals,settings,save,run) {
    Object.assign(this,{panel,visuals,settings,save,run});
    this.id=id=>panel.querySelector("#av-"+id);
    const prefs={variant:"variant",
      position:"position",connector:"connector",confirm:"confirm"};
    this.preferences=Object.entries(prefs).map(([key,id])=>[this.id(id),key]);
    for (const [input,key] of this.preferences) input.addEventListener("input",()=>{
      settings[key]=input.type==="checkbox"?input.checked:input.type==="range"?input.valueAsNumber:input.value;
      this.applySettings();
    });
    this.id("reset").addEventListener("click",()=>{
      Object.assign(settings,avDefaults);
      this.applySettings();
    });
    this.id("thermal").addEventListener("click",()=>run("thermal"));
    this.id("objection").addEventListener("click",()=>run("objection"));
    this.id("state").addEventListener("change",()=>this.renderEditor());
    this.id("zone").addEventListener("change",()=>this.renderEditor());
    this.id("add").addEventListener("click",()=>this.startPick("zone"));
    this.id("link").addEventListener("click",()=>this.startPick("objection"));
    this.id("remove").addEventListener("click",()=>{
      const id=this.id("zone").value;
      this.changeMap(map=>{map.zones=map.zones.filter(zone=>zone.id!==id);});
    });
    this.id("text").addEventListener("input",()=>this.editObjection({text:this.id("text").value}));
    this.id("ob-position").addEventListener("change",()=>this.editObjection({position:this.id("ob-position").value||null}));
    for (const button of panel.querySelectorAll("[data-av-view]")) {
      button.addEventListener("click",()=>run(button.dataset.avView));
    }
    const fields={x:["Posición horizontal",0,1,.05],y:["Posición vertical",0,1,.05],
      intensity:["Intensidad de la mancha",0,1,.05],width:["Extensión horizontal",.25,3,.05],height:["Extensión vertical",.25,3,.05]};
    this.zoneFields=new Map();
    for (const [key,[label,min,max,step]] of Object.entries(fields)) {
      const block=document.createElement("label");
      block.innerHTML=`<span>${label} <output></output></span><input type="range" min="${min}" max="${max}" step="${step}">`;
      const input=block.querySelector("input");
      this.zoneFields.set(key,input);
      input.addEventListener("input",()=>{
        const id=this.id("zone").value;
        this.changeMap(map=>{map.zones.find(zone=>zone.id===id)[key]=input.valueAsNumber;},id);
      });
      this.id("parameters").append(block);
    }
    visuals.direction.addEventListener("pick",event=>{
      if (!this.pick) return;
      event.preventDefault();
      const kind=this.pick;
      this.cancelPick();
      const target=avSelector(event.detail.node);
      if (kind==="objection") this.editObjection({target});
      else {
        const id="zona-"+(globalThis.crypto?.randomUUID?.()??Date.now());
        this.changeMap(map=>map.zones.push({id,target,x:.5,y:.5,intensity:.72,width:1.4,height:1.7}),id);
      }
    });
    this.applySettings();
  }
  applySettings() {
    for (const [input,key] of this.preferences) {
      const value=this.settings[key];
      if (input.type==="checkbox") input.checked=value;
      else input.value=value;
      if (input.type==="range") input.labels[0].querySelector("output").value=value+(key==="speed"?" ms":"%");
    }
    try {localStorage.setItem("aura-studio-av",JSON.stringify(this.settings));} catch {}
    this.visuals.update();
  }
  activateEpisode() {
    this.cancelPick();
    const options=[new Option("Original","original"),...this.visuals.episode.interventions
      .map((step,index)=>new Option(`${index+1}. ${step.title}`,step.id))];
    this.id("state").replaceChildren(...options);
    this.followState();
  }
  followState() {
    this.id("state").value=this.visuals.stateKey();
    this.renderEditor();
    this.renderObjection();
  }
  startPick(kind) {
    if (!this.visuals.episode || this.visuals.comparison.active) {
      this.notice("Volvé a la ficha de trabajo para elegir un bloque.");
      return;
    }
    this.pick=kind;
    this.notice("Hacé clic en el bloque. Esc cancela la selección.");
  }
  cancelPick() {
    if (!this.pick) return false;
    this.pick=null;
    this.notice("");
    return true;
  }
  notice(text) {
    this.id("status").textContent=text;
    this.id("status").hidden=!text;
  }
  editorMap() {
    return this.visuals.map(this.id("state").selectedIndex);
  }
  changeMap(change,selected) {
    const state=this.id("state").value;
    const original=this.editorMap();
    const map={state,zones:structuredClone(original?.zones??[])};
    change(map);
    this.visuals.maps=this.visuals.maps.filter(entry=>entry.state!==state).concat(map);
    this.renderEditor(selected);
    this.visuals.update();
    this.save();
  }
  renderEditor(selected=this.id("zone").value) {
    const map=this.editorMap();
    this.id("zone").replaceChildren(...(map?.zones??[]).map(zone=>new Option(zone.target,zone.id)));
    if (selected&&[...this.id("zone").options].some(option=>option.value===selected)) this.id("zone").value=selected;
    const zone=map?.zones.find(item=>item.id===this.id("zone").value);
    this.id("add").disabled=!this.visuals.episode;
    this.id("remove").disabled=!zone;
    this.id("parameters").hidden=!zone;
    for (const [key,input] of this.zoneFields) if (zone) {
      input.value=zone[key];
      input.parentElement.querySelector("output").value=Math.round(zone[key]*100)+"%";
    }
  }
  renderObjection() {
    const detail=this.visuals.objection();
    for (const key of ["text","ob-position","link"]) this.id(key).disabled=!detail;
    this.id("objection").disabled=!detail||this.visuals.comparison.active;
    this.id("thermal").disabled=!this.visuals.episode;
    this.id("text").value=detail?.text??"";
    this.id("ob-position").value=detail?.position??"";
    this.reflect();
  }
  reflect() {
    this.id("thermal").setAttribute("aria-pressed",String(Boolean(this.visuals.heat)));
    document.getElementById("thermal-toggle").setAttribute("aria-pressed",String(Boolean(this.visuals.heat)));
    this.id("objection").setAttribute("aria-pressed",String(Boolean(this.visuals.visibleObjection())));
    this.id("objection").disabled=!this.visuals.objection()||this.visuals.comparison.active;
  }
  editObjection(patch) {
    const current=this.visuals.objection();
    if (!current) return;
    const edits=this.visuals.edits;
    this.visuals.edits={...edits,[current.id]:{...edits[current.id],...patch}};
    this.visuals.update();
    this.save();
  }
}
