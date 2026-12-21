"use strict";

const studioBindings = Object.freeze({
  next:["d","Avanzar"], back:["a","Retroceder"], reset:["0","Reiniciar"], thermal:["m","Mapa térmico"],
  xray:["x","Rayos X"], compare:["c","Comparar"], swap:["b","Alternar vistas"],
  objection:["o","Objeción"], fold:["f","Primer pantallazo"], hook:["h","Gancho en pantalla"],
  spot:["s","Spotlight manual"], audit:["u","Herramienta de auditoría"]
});

class AuraControls {
  constructor(panel, run, unlock) {
    Object.assign(this,{run,unlock,keys:{},reverse:false});
    let saved=null;
    try {
      saved=JSON.parse(localStorage.getItem("aura-studio-controls"));
      for (const action of Object.keys(studioBindings)) {
        if (/^[a-z0-9]$/.test(saved?.keys?.[action])) this.keys[action]=saved.keys[action];
      }
      this.reverse=saved?.reverse===true;
    } catch {}
    this.keys={...Object.fromEntries(Object.entries(studioBindings).map(([action,[key]])=>[action,key])),...this.keys};
    // Atajo nuevo (Spotlight): si la configuración guardada ya usa su tecla, toma una libre en vez de restablecer todo.
    for (const action of Object.keys(studioBindings)) {
      const taken=Object.entries(this.keys).some(([other,key])=>other!==action&&key===this.keys[action]);
      if (taken&&!saved?.keys?.[action]) this.keys[action]=[..."sjiuvwyrt123456789"].find(key=>!Object.values(this.keys).includes(key))??this.keys[action];
    }
    if (new Set(Object.values(this.keys)).size!==Object.keys(this.keys).length) this.defaults();
    const list=panel.querySelector(".key-bindings");
    this.fields=Object.fromEntries(Object.entries(studioBindings).map(([action,[,name]])=>{
      const label=document.createElement("label");
      const input=document.createElement("input");
      input.maxLength=1;
      input.autocomplete="off";
      input.setAttribute("aria-label",name);
      label.append(name,input);
      list.append(label);
      input.addEventListener("change",()=>{
        const key=input.value.toLowerCase();
        const status=panel.querySelector("[role=status]");
        if (!/^[a-z0-9]$/.test(key)||Object.entries(this.keys).some(([other,value])=>other!==action&&value===key)) {
          status.textContent="Elegí una letra o número que esté libre.";
          this.render();
          return;
        }
        this.keys[action]=key;
        status.textContent="";
        this.save();
      });
      return [action,input];
    }));
    this.flip=panel.querySelector('[type=checkbox]');
    this.flip.addEventListener("change",()=>{this.reverse=this.flip.checked;this.save();});
    panel.querySelector("button").addEventListener("click",()=>{
      this.defaults();
      panel.querySelector("[role=status]").textContent="";
      this.save();
    });
    this.render();
  }
  defaults() {
    this.keys=Object.fromEntries(Object.entries(studioBindings).map(([action,[key]])=>[action,key]));
    this.reverse=false;
  }
  render() {
    for (const [action,key] of Object.entries(this.keys)) this.fields[action].value=key.toUpperCase();
    for (const key of document.querySelectorAll("[data-hotkey]")) key.textContent=this.keys[key.dataset.hotkey].toUpperCase();
    this.flip.checked=this.reverse;
  }
  save() {
    try { localStorage.setItem("aura-studio-controls",JSON.stringify({keys:this.keys,reverse:this.reverse})); } catch {}
    this.render();
  }
  action(key) {
    return Object.keys(this.keys).find(action=>this.keys[action]===key.toLowerCase());
  }
  attach(surface) {
    surface.addEventListener("mousedown",event=>this.side(event),true);
    surface.addEventListener("auxclick",event=>this.side(event),true);
    surface.addEventListener("mouseup",event=>{
      if (event.button===3||event.button===4) event.preventDefault();
    },true);
  }
  side(event) {
    if (event.button!==3&&event.button!==4) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // One physical press dispatches both mousedown and auxclick in Chromium.
    if (event.type!=="mousedown") return;
    this.unlock(event);
    this.run((event.button===4)!==this.reverse?"next":"back");
  }
}
