"use strict";

class AuraVisuals {
  constructor(canvas, frame, direction, comparison, settings, sound) {
    Object.assign(this,{canvas,direction,comparison,settings,sound});
    this.main=this.scene(frame,canvas,canvas.querySelector("#spotlight"));
    this.sides=comparison.frames.map(f=>this.scene(f,f.closest(".compare-side")));
    this.key=canvas.querySelector("#av-key");
    this.bubble=canvas.querySelector("#av-bubble");
    this.line=canvas.querySelector("#av-connector-line");
    this.revision=0;
    direction.addEventListener("geometry",()=>this.paint());
    comparison.addEventListener("geometry",()=>this.update());
  }
  scene(frame,parent,before=null) {
    const layer=document.createElement("div");
    layer.className="av-heat";
    layer.setAttribute("aria-hidden","true");
    parent.insertBefore(layer,before);
    return {frame,layer,field:new AuraThermalField(layer),map:null};
  }
  load(episode,draft) {
    this.episode=episode;
    this.maps=structuredClone(draft?.thermal ?? episode.thermal);
    this.edits=structuredClone(draft?.objections ?? {});
    this.reset();
  }
  draft() { return {thermal:this.maps,objections:this.edits}; }
  stateKey(index=this.index) { return index===0?"original":this.episode.interventions[index-1].id; }
  map(index) {
    for (let i=index;i>=0;i--) {
      const found=this.maps.find(map=>map.state===this.stateKey(i));
      if (found) return found;
    }
    return null;
  }
  objection() {
    const step=this.episode?.interventions[this.index];
    const raw=this.episode?.objectionDetails.get(step?.objectionId);
    if (!raw) return null;
    const edit=Object.hasOwn(this.edits,raw.id)?this.edits[raw.id]:null;
    const value={...raw,...edit};
    return {...value,documented:raw.kind==="documented"&&value.text===raw.text,
      target:value.target??step.operations.find(op=>typeof op?.selector==="string")?.selector};
  }
  reset() {
    this.revision++;
    this.index=0;
    this.heat=false;
    this.armed=false;
    this.suppressed=false;
    this.confirmation=null;
    this.update();
  }
  thermal(play=true) {
    if (!this.episode) return false;
    this.heat=!this.heat;
    this.update(this.heat&&play&&motionAllowed());
    if (this.heat&&play) this.sound.play("thermal");
    return true;
  }
  toggleObjection() {
    if (this.comparison.active || !this.objection()) return false;
    this.armed=!this.armed||this.suppressed;
    this.suppressed=false;
    this.confirmation=null;
    this.update();
    if (this.visibleObjection()) this.sound.play("objection");
    return true;
  }
  dismiss() {
    if (!this.heat && !this.visibleObjection() && !this.confirmation) return false;
    this.heat=false;
    this.armed=false;
    this.confirmation=null;
    this.update();
    return true;
  }
  visibleObjection() {
    return this.armed&&!this.suppressed&&!this.comparison.active&&this.objection();
  }
  step(index,forward) {
    const previous=forward&&this.visibleObjection();
    this.revision++;
    this.index=index;
    this.confirmation=previous&&this.settings.confirm?{detail:previous,done:false}:null;
    this.suppressed=forward&&this.armed;
    this.update();
    return this.confirmation?this.revision:null;
  }
  finish(revision) {
    if (revision!==this.revision || !this.confirmation) return false;
    this.confirmation.done=true;
    this.update();
    setTimeout(()=>{
      if (revision===this.revision && this.confirmation?.done) {
        this.confirmation=null;
        this.update();
      }
    },680);
    return true;
  }
  update(reveal=false) {
    if (!this.episode) return;
    const mode=this.comparison.mode;
    const visible=mode==="split"?this.comparison.splitVisible:this.comparison.isReveal?"both":mode;
    const scenes=[[this.main,mode?null:this.index],
      [this.sides[0],mode&&visible!=="proposal"?0:null],
      [this.sides[1],mode&&visible!=="original"?this.episode.interventions.length:null]];
    const labels=new Set(["HIPÓTESIS DE ATENCIÓN · NO MEDIDA"]);
    let missing=false,auto=false;
    for (const [scene,index] of scenes) {
      const active=this.heat&&index!==null;
      const side=this.imageSource?(scene===this.main?this.imageSource.project.side:Number(scene===this.sides[1])):null;
      const legacy=()=>this.imageSource?this.imageSource.map(side):this.map(index);
      const map=active?((this.auto?.resolve(scene,index,side,legacy))??legacy()):null;
      scene.frame.parentElement.classList.toggle("av-mono",active);
      scene.layer.classList.toggle("av-active",active);
      if (!active&&scene.active) scene.field.release();
      if ((!active||!this.imageSource)&&scene.imageState) {
        scene.imageState=null;
        for(const key of ["width","height","transform","transform-origin","will-change"]) scene.layer.style.removeProperty(key);
      }
      scene.map=map;
      scene.active=active;
      scene.frame.parentElement.style.setProperty("--av-grey",this.heatSettings.mono/100);
      scene.frame.parentElement.style.setProperty("--av-dark",1-this.heatSettings.mono*.0035);
      if (!active) continue;
      if (reveal) scene.field.reveal(this.heatSettings.speed);
      if (map?.auto) auto=true;
      if (!map?.zones.length) missing=true;
      const m=map?.measurement;
      if(m) labels.add(`REFERENCIA DECLARADA · ${avTypes[m.type]} · ${m.source} · ${m.period}`);
    }
    this.key.hidden=!this.heat||auto; // el análisis automático no escribe nada sobre el lienzo (la nota «estimado» vive en el panel)
    this.key.firstElementChild.textContent=[...labels].join(" / ");
    this.key.lastElementChild.hidden=!missing;
    const detail=!mode&&(this.confirmation?.detail||this.visibleObjection());
    this.bubble.hidden=!detail;
    this.line.hidden=!detail;
    if (detail) {
      const done=Boolean(this.confirmation?.done);
      const variant=detail.variant??this.settings.variant;
      this.bubble.dataset.variant=variant;
      this.bubble.toggleAttribute("data-confirm",done);
      this.bubble.querySelector("b").textContent=done?"INFORMACIÓN INCORPORADA":
        [variant==="message"?"SIMULACIÓN DE CONVERSACIÓN":"",detail.documented?"PREGUNTA DOCUMENTADA":"HIPÓTESIS DEL COMPRADOR"]
          .filter(Boolean).join(" · ");
      this.bubble.querySelector("p").textContent=detail.text;
      this.bubble.querySelector("small").textContent=!done&&detail.documented?detail.source:"";
    }
    this.direction.observeScene=Boolean(this.heat||detail);
    this.paint();
  }
  paint() {
    const {canvas}=this;
    if (this.heat) for (const scene of [this.main,...this.sides]) {
      const {frame,field,map,active}=scene;
      if (!active) continue;
      if (this.imageSource) {
        this.paintImage(scene);
        continue;
      }
      const zones=new Map();
      const context=framingContext(frame,canvas);
      for (const zone of map?.zones??[]) {
        const node=avTarget(frame.contentDocument,zone.target);
        const bounds=node&&framingOverlay({node},frame,canvas,false,context);
        if (!bounds) continue;
        const w=bounds.right-bounds.left,h=bounds.bottom-bounds.top;
        zones.set(zone.id,[bounds.left+zone.x*w,bounds.top+zone.y*h,
          clampDirection(w*zone.width,24,canvas.clientWidth*1.8),
          clampDirection(h*zone.height,20,canvas.clientHeight*1.2),zone.intensity,{
            box:[bounds.left,bounds.top,bounds.right,bounds.bottom],ax:zone.x,ay:zone.y,zw:zone.width,zh:zone.height,
            target:zone.target,shape:zone.shape,foci:zone.foci,group:zone.group
          }]);
      }
      if (field.paint({map,zones},this.heatSettings,canvas.clientWidth,canvas.clientHeight)) this.direction.queuePaint();
    }
    if (!this.bubble.hidden) this.placeBubble();
  }
  paintImage(scene) {
    const {frame,field,layer,map}=scene;
    const surface=frame.contentDocument?.querySelector("[data-aura-image-scene]");
    const box=surface&&framingOverlay({node:surface},frame,this.canvas,false);
    if(!box||!surface.clientWidth||!surface.clientHeight) return;
    // El campo vive en coordenadas de la imagen. Cámara y paneo solo cambian su proyección.
    const ratio=Math.min(1,960/Math.max(surface.clientWidth,surface.clientHeight));
    const width=Math.round(surface.clientWidth*ratio),height=Math.round(surface.clientHeight*ratio);
    const transform=`translate(${box.left}px,${box.top}px) scale(${(box.right-box.left)/width},${(box.bottom-box.top)/height})`;
    if(layer.style.transform!==transform) layer.style.transform=transform;
    const current=scene.imageState;
    if(!current||current.map!==map||current.settings!==this.heatSettings||current.width!==width||current.height!==height) {
      layer.style.width=width+"px";
      layer.style.height=height+"px";
      layer.style.transformOrigin="0 0";
      layer.style.willChange="transform";
      const zones=new Map();
      for(const zone of map?.zones??[]) {
        const {x,y,w,h}=zone.rect;
        const left=x*width,top=y*height,right=(x+w)*width,bottom=(y+h)*height;
        zones.set(zone.id,[(left+right)/2,(top+bottom)/2,Math.max(12,right-left),Math.max(12,bottom-top),
          zone.intensity,{box:[left,top,right,bottom],ax:.5,ay:.5,zw:1,zh:1,target:zone.target,shape:zone.shape,foci:zone.foci,group:zone.group}]);
      }
      scene.imageState={map,settings:this.heatSettings,width,height,zones,settled:false};
    }
    const state=scene.imageState;
    if(!state.settled) {
      state.settled=!field.paint(state,this.heatSettings,width,height);
      if(!state.settled) this.direction.queuePaint();
    }
  }
  placeBubble() {
    const detail=this.confirmation?.detail??this.objection();
    if (!detail) return;
    const {frame}=this.main;
    const node=avTarget(frame.contentDocument,detail.target);
    const box=node&&framingOverlay({node},frame,this.canvas);
    const w=this.bubble.offsetWidth,h=this.bubble.offsetHeight;
    const maxY=Math.max(8,this.canvas.clientHeight-h-(this.heat?this.key.offsetHeight+21:12));
    const above=box?box.top-h-10:-1, below=box?box.bottom+10:Infinity;
    const preferred=detail.position??this.settings.position;
    const canAbove=above>=8,canBelow=below<=maxY;
    const topHasMoreSpace=above-8>=maxY-below;
    const useTop=preferred==="bottom"
      ? !canBelow&&(canAbove||topHasMoreSpace)
      : canAbove||(!canBelow&&topHasMoreSpace);
    const center=box?(box.left+box.right)/2:this.canvas.clientWidth/2;
    const x=clampDirection(center-w/2,8,Math.max(8,this.canvas.clientWidth-w-8));
    const y=box?clampDirection(useTop?above:below,8,maxY):preferred==="bottom"?maxY:8;
    this.bubble.style.transform=`translate(${x}px,${y}px)`;
    const gap=box&&(useTop?box.top-y-h:y-box.bottom);
    this.line.hidden=!(this.settings.connector&&gap>=3&&gap<=44);
    if (!this.line.hidden) Object.assign(this.line.style,{left:`${center}px`,top:`${useTop?y+h:box.bottom}px`,height:`${gap}px`});
  }
}
