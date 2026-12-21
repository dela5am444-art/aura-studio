"use strict";

class AuraImageMode {
  constructor(root, hooks) {
    this.root=root;
    this.hooks=hooks;
    this.detector=new AuraImageDetector();
    this.urls=new WeakMap();
    this.analyses=new WeakMap();
    this.projects=new Map();
    this.writes=Promise.resolve();
    this.version=0;
    this.$=id=>root.querySelector("#image-"+id);
    this.sceneList=this.$("scene-list");
    this.status=this.$("status");
    this.regionKind=this.$("role");
    this.regionKind.append(...Object.entries(auraImageRoles).map(([key,label])=>new Option(label,key)));
    root.addEventListener("click",event=>{
      const action=event.target.closest("[data-image-action]")?.dataset.imageAction;
      if(!action) return;
      this.execute(action).catch(error=>this.tell(error.message));
    });
    this.sceneList.onchange=()=>this.show(this.sceneList.value,0).catch(error=>this.tell(error.message));
    hooks.direction.addEventListener("pick",event=>{
      if(this.drawing||this.consumeClick) {
        this.consumeClick=false;
        event.preventDefault();
      }
    });
  }

  get active() { return Boolean(this.project?.scenes.length); }
  get scene() { return this.project?.scenes.find(scene=>scene.id===this.project.scene); }
  get side() { return this.scene?.sides[Math.min(this.project.side,this.scene.sides.length-1)]; }
  get sideCount() { return this.scene?.sides.length??0; }

  tell(message) { this.status.textContent=message; }

  async execute(action) {
    if(this.waiting && !["html","cancel"].includes(action)) return;
    if(action==="html") return this.hooks.html();
    if(action==="custom"||action==="shokz") return this.open(action);
    if(action==="add") return this.add();
    if(action==="cancel") return this.cancelEdit();
    if(!this.active) return;
    if(action==="thermal") return this.hooks.thermal();
    if(action==="original"||action==="proposal") return this.show(this.scene.id,Number(action==="proposal"));
    if(action==="previous"||action==="following") return this.jump(action==="following"?1:-1);
    if(action==="up"||action==="down") return this.reorder(action==="down"?1:-1);
    if(action==="save") {
      await this.persist();
      this.tell("Proyecto guardado en este navegador.");
      return;
    }
    if(action==="detect") return this.redetect();
    if(action==="new-region"||action==="redraw") {
      const selected=this.selected();
      if(action==="redraw"&&selected.length!==1) throw Error("Elegí una región para corregir su encuadre.");
      this.edit(action==="redraw"?selected[0]:null);
      return;
    }
    const selected=this.selected();
    if(!selected.length) throw Error("Marcá las regiones que querés editar.");
    if(action==="label") {
      if(selected.length!==1) throw Error("Elegí una sola región para cambiar su nombre.");
      Object.assign(selected[0],{role:this.regionKind.value,text:this.$("region-name").value.trim(),manual:true});
    } else {
      if(action==="merge"&&selected.length<2) throw Error("Elegí al menos dos regiones para unir.");
      this.side.regions=this.side.regions.filter(region=>!selected.includes(region));
      if(action==="merge") this.side.regions.push(this.makeRegion(imageUnion(selected),this.regionKind.value,this.$("region-name").value.trim()));
    }
    return this.refreshRegions();
  }

  async open(kind, activate=true) {
    const ticket=++this.version;
    this.waiting=true;
    try {
      this.tell(kind==="shokz"?"Cargando las cuatro escenas de Shokz…":"Recuperando tu proyecto…");
      let project=this.projects.get(kind)??await StudioSession.lab("image:"+kind).catch(()=>null);
      if(!project && kind==="shokz") project=await this.loadDemo();
      if(ticket!==this.version) return;
      if(!project) {
        this.tell("Elegí una imagen original y una propuesta para crear tu proyecto.");
        return;
      }
      this.projects.set(kind,project);
      const scene=project.scenes.find(scene=>scene.id===project.scene)??project.scenes[0];
      await this.ready(scene);
      if(ticket!==this.version) return;
      if(!activate) return;
      await this.hooks.ready();
      if(ticket!==this.version) return;
      this.activate(kind,project);
      await this.show(scene.id,project.side??0,{first:true});
      this.tell(kind==="shokz"?"Demostración conceptual independiente. Los originales son capturas de Shokz.":"Proyecto recuperado.");
    } finally { if(ticket===this.version) this.waiting=false; }
  }

  /* Abre un proyecto ya construido (p. ej. desde un paquete AURA_EPISODE) sin tocar «Mi proyecto». */
  async adopt(kind,project) {
    const ticket=++this.version;
    this.waiting=true;
    try {
      this.tell("Preparando las escenas importadas…");
      for(const scene of project.scenes) await this.ready(scene);
      if(ticket!==this.version) return false;
      this.projects.set(kind,project);
      await this.hooks.ready();
      if(ticket!==this.version) return false;
      this.activate(kind,project);
      await this.show(project.scenes.find(scene=>scene.id===project.scene)?.id??project.scenes[0].id,project.side??0,{first:true});
      this.tell("Episodio importado: "+project.scenes.length+(project.scenes.length===1?" escena.":" escenas."));
      return true;
    } finally { if(ticket===this.version) this.waiting=false; }
  }

  /* still(): la restauración automática cede ante cualquier elección posterior del usuario (p. ej. abrir NOVA mientras
     se leía el modo guardado); antes podía terminar después y tapar el episodio elegido. */
  async restore(still=()=>true) {
    const mode=await StudioSession.lab("image:active").catch(()=>null);
    if(!still()) return;
    if(mode==="custom"||mode==="shokz"||/^pkg:/.test(mode??"")) await this.open(mode);
  }

  activate(kind,project) {
    this.onswitch?.(kind);
    this.kind=kind;
    this.project=project;
    this.hooks.enter(project);
  }

  leave() {
    this.onswitch?.(null);
    this.version++;
    this.waiting=false;
    this.cancelEdit();
    this.project=null;
    this.hooks.leave();
    this.updateControls();
    this.write("image:active",false).catch(()=>this.tell("No se pudo guardar el modo activo."));
  }

  async loadDemo() {
    const directory="examples/shokz/";
    const response=await fetch(directory+"scenes.json");
    if(!response.ok) throw Error("No se pudo cargar el caso Shokz.");
    const manifest=await response.json();
    const scenes=await Promise.all(manifest.scenes.map(async scene=>{
      const sides=await Promise.all(scene.sides.map(async entry=>{
        const image=await fetch(directory+entry.file);
        if(!image.ok) throw Error("Falta una captura del caso Shokz.");
        return {...entry,blob:await image.blob()};
      }));
      return {...scene,sides};
    }));
    return {...manifest,scenes,scene:scenes[0].id,side:0,copy:{}};
  }

  async importSide(file) {
    const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
    const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71;
    const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    const webp=String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP";
    if(!png&&!jpeg&&!webp) throw Error("Elegí una imagen PNG, JPG o WebP.");
    const blob=file.slice(0,file.size,png?"image/png":jpeg?"image/jpeg":"image/webp");
    return {blob,...await this.detector.scan(blob)};
  }

  async add() {
    const originalInput=this.$("original-file"),proposalInput=this.$("proposal-file");
    const original=originalInput.files[0], proposal=proposalInput.files[0];
    if(!original||!proposal) throw Error("Elegí las dos imágenes de la escena.");
    const name=this.$("scene-name").value.trim()||original.name.replace(/\.[^.]+$/,"");
    const ticket=++this.version;
    this.waiting=true;
    this.tell("Detectando regiones en el original…");
    try {
      const a=await this.importSide(original);
      if(ticket!==this.version) return;
      this.tell("Detectando regiones en la propuesta…");
      const b=await this.importSide(proposal);
      if(ticket!==this.version) return;
      if(a.width!==b.width||a.height!==b.height) throw Error("Las imágenes deben tener las mismas dimensiones para compararlas.");
      let project=this.projects.get("custom")??await StudioSession.lab("image:custom").catch(()=>null);
      if(ticket!==this.version) return;
      project??={name:"Mi proyecto de imágenes",copy:{},scenes:[]};
      const scene={id:labId(),name,sides:[a,b]};
      await this.ready(scene);
      if(ticket!==this.version) return;
      project.scenes.push(scene);
      this.projects.set("custom",project);
      await this.hooks.ready();
      if(ticket!==this.version) return;
      const first=this.project!==project;
      if(first) this.activate("custom",project);
      await this.show(scene.id,0,{first});
      originalInput.value=proposalInput.value=this.$("scene-name").value="";
      this.tell(a.ocr&&b.ocr?"Escena guardada. Revisá las regiones detectadas."
        :"Escena guardada con detección visual. El OCR no estuvo disponible.");
    } finally { if(ticket===this.version) this.waiting=false; }
  }

  async redetect() {
    const side=this.side, ticket=++this.version;
    this.waiting=true;
    try {
      this.tell("Detectando regiones y saliencia…");
      const data=await this.detector.scan(side.blob);
      if(ticket!==this.version) return;
      const manual=side.regions.filter(region=>region.manual);
      Object.assign(side,data,{regions:[...data.regions.filter(region=>!manual.some(m=>m.role===region.role &&
        imageOverlap(m,region)>.85)),...manual]});
      if(side===this.side) await this.refreshRegions();
      else await this.persist();
      this.tell(data.ocr?"Detección actualizada. Se conservaron las regiones manuales."
        :"Detección visual actualizada. El OCR no estuvo disponible.");
    } finally { if(ticket===this.version) this.waiting=false; }
  }

  async ready(scene) {
    await Promise.all(scene.sides.map(side=>{
      if(!this.urls.has(side.blob)) this.urls.set(side.blob,new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error);
        reader.readAsDataURL(side.blob);
      }).then(async url=>{
        const image=new Image();
        image.src=url;
        await image.decode();
        this.urls.set(side.blob,url);
        return url;
      }).catch(error=>{
        this.urls.delete(side.blob);
        throw error;
      }));
      if(!Array.isArray(side.regions)&&!this.analyses.has(side.blob)) {
        this.analyses.set(side.blob,this.detector.scan(side.blob).then(data=>Object.assign(side,data))
          .finally(()=>this.analyses.delete(side.blob)));
      }
      return Promise.all([this.urls.get(side.blob),this.analyses.get(side.blob)]);
    }));
  }

  /* Documento de un lado suelto (p. ej. una propuesta de Penpot asociada a una ficha HTML), con el mismo marcado que una escena. */
  async sideDocument(side,name) {
    const scene={name,sides:[side,side]};
    await this.ready(scene);
    // Vista con su propia escena (la del modo imagen activo no se toca).
    return this.snapshot.call(Object.create(this,{scene:{value:scene}}),1);
  }

  async show(id,index,{first=false,quiet=false}={}) {
    const project=this.project;
    const target=project?.scenes.find(scene=>scene.id===id);
    if(!target) return false;
    const oldScene=this.scene,oldSide=project.side;
    index=Math.min(index,target.sides.length-1);
    const ticket=this.renderTicket=Symbol();
    const preparing=target.sides.some(side=>!Array.isArray(side.regions));
    if(preparing) this.tell("Preparando el encuadre y las regiones de la escena…");
    await this.ready(target);
    if(project!==this.project||this.renderTicket!==ticket) return false;
    this.cancelEdit();
    project.scene=id;
    project.side=index;
    this.hooks.render(this.snapshot(index),!first&&oldScene===target);
    this.updateControls();
    if(!quiet&&!first && (oldScene!==target||oldSide!==index)) this.hooks.cue("transform");
    await this.persist();
    if(preparing) this.tell("Escena lista. Podés revisar sus regiones.");
    return true;
  }

  jump(delta) {
    const index=this.project.scenes.indexOf(this.scene);
    const target=this.project.scenes[index+delta];
    return target?this.show(target.id,delta<0?this.project.side:0):false;
  }

  step(action) {
    const current=this.project.scenes.indexOf(this.scene);
    if(action==="reset") return this.show(this.scene.id,0,{first:true});
    if(action==="next") {
      if(!this.project.side&&this.sideCount>1) return this.show(this.scene.id,1);
      const next=this.project.scenes[current+1];
      return next?this.show(next.id,0):false;
    }
    if(this.project.side) return this.show(this.scene.id,0);
    const previous=this.project.scenes[current-1];
    return previous?this.show(previous.id,1):false;
  }

  async reorder(delta) {
    const {scenes}=this.project,index=scenes.indexOf(this.scene),other=scenes[index+delta];
    if(!other) return;
    [scenes[index],scenes[index+delta]]=[other,scenes[index]];
    this.updateControls();
    await this.persist();
  }

  write(key,value) {
    const operation=this.writes.then(()=>StudioSession.lab(key,value));
    this.writes=operation.catch(()=>{});
    return operation;
  }

  async persist() {
    if(!this.active||this.kind==="live") return; // la transmisión en vivo no se guarda: es efímera
    const kind=this.kind;
    const project=structuredClone(this.project);
    const save=this.write("image:"+kind,project);
    const marker=this.write("image:active",kind);
    try { await Promise.all([save,marker]); }
    catch(error) { this.tell("Los cambios quedaron abiertos, pero el navegador no pudo guardarlos."); throw error; }
  }

  updateControls() {
    if(!this.active) {
      this.$("workspace").hidden=true;
      return;
    }
    this.$("workspace").hidden=false;
    const {scenes,side}=this.project, index=scenes.indexOf(this.scene);
    this.sceneList.replaceChildren(...scenes.map((scene,i)=>new Option((i+1)+". "+scene.name,scene.id)));
    this.sceneList.value=this.scene.id;
    for(const [action,disabled] of Object.entries({previous:index===0,up:index===0,following:index===scenes.length-1,down:index===scenes.length-1})) {
      this.root.querySelector('[data-image-action="'+action+'"]').disabled=disabled;
    }
    this.root.querySelector('[data-image-action="original"]').setAttribute("aria-pressed",String(!side));
    this.root.querySelector('[data-image-action="proposal"]').setAttribute("aria-pressed",String(!!side));
    this.root.querySelector('[data-image-action="proposal"]').disabled=this.sideCount<2;
    const warning=this.scene.warnings?.[0];
    this.$("size").dataset.warning=warning??"";
    this.$("size").textContent=this.side.width+" × "+this.side.height+" px · "+this.side.regions.length+" regiones"
      +(this.sideCount<2?" · sin propuesta todavía":"")+(this.scene.warnings?.[0]?" · "+this.scene.warnings[0]:"");
    this.renderList();
    this.hooks.changed();
  }

  renderList() {
    this.$("regions").replaceChildren(...this.side.regions.map(region=>{
      const label=document.createElement("label"), input=document.createElement("input");
      input.type="checkbox";
      input.value=region.id;
      input.onchange=()=>{
        if(!input.checked||this.selected().length!==1) return;
        this.regionKind.value=region.role;
        this.$("region-name").value=region.text??"";
      };
      label.append(input,document.createTextNode(auraImageRoles[region.role]+(region.text?" · "+region.text:"")));
      return label;
    }));
  }

  selected() {
    const ids=new Set([...this.$("regions").querySelectorAll("input:checked")].map(input=>input.value));
    return this.side.regions.filter(region=>ids.has(region.id));
  }

  box(node,region) {
    Object.assign(node.style,{left:region.x*100+"%",top:region.y*100+"%",
      width:region.w*100+"%",height:region.h*100+"%"});
  }

  makeRegion(box,role,text) {
    const cx=box.x+box.w/2,cy=box.y+box.h/2;
    const index=Math.min(this.side.rows-1,Math.floor(cy*this.side.rows))*this.side.cols+
      Math.min(this.side.cols-1,Math.floor(cx*this.side.cols));
    return {...box,id:labId(),role,text,manual:true,signal:this.side.salience[index]??.25};
  }

  async refreshRegions() {
    await this.show(this.scene.id,this.project.side,{quiet:true});
    this.tell("Regiones actualizadas y guardadas.");
  }

  edit(region) {
    this.cancelEdit();
    const {direction,comparison}=this.hooks;
    if(comparison.active) throw Error("Cerrá el comparador antes de corregir regiones.");
    direction.cancel();
    this.drawing=new AbortController();
    const signal=this.drawing.signal,doc=direction.doc;
    const surface=doc.querySelector("[data-aura-image-scene]");
    if(!surface) { this.cancelEdit(); return; }
    surface.dataset.editing="";
    const marker=doc.createElement("span");
    marker.className="aura-image-drawing";
    surface.append(marker);
    this.tell("Dibujá el rectángulo en la ficha. Esc cancela.");
    const pos=event=>{
      const r=surface.getBoundingClientRect();
      return [attentionClamp((event.clientX-r.left)/r.width),attentionClamp((event.clientY-r.top)/r.height)];
    };
    let start,pointer;
    const bounds=end=>({x:Math.min(start[0],end[0]),y:Math.min(start[1],end[1]),
      w:Math.abs(start[0]-end[0]),h:Math.abs(start[1]-end[1])});
    surface.addEventListener("pointerdown",event=>{
      if(event.button!==0) return;
      event.preventDefault();
      start=pos(event); pointer=event.pointerId;
      if(event.isTrusted) surface.setPointerCapture(pointer);
    },{signal});
    surface.addEventListener("pointermove",event=>{
      if(start&&pointer===event.pointerId) this.box(marker,bounds(pos(event)));
    },{signal});
    surface.addEventListener("pointercancel",()=>this.cancelEdit(),{signal});
    surface.addEventListener("pointerup",event=>{
      if(!start||pointer!==event.pointerId) return;
      event.preventDefault();
      const box=bounds(pos(event));
      this.consumeClick=true;
      setTimeout(()=>{this.consumeClick=false;},0);
      if(box.w<.008||box.h<.008) {
        this.tell("Marcá un rectángulo más grande.");
        return;
      }
      if(region) Object.assign(region,box,{manual:true});
      else this.side.regions.push(this.makeRegion(box,this.regionKind.value,this.$("region-name").value.trim()));
      this.refreshRegions().catch(error=>this.tell(error.message));
    },{signal});
    signal.addEventListener("abort",()=>{
      delete surface.dataset.editing;
      marker.remove();
    },{once:true});
  }

  cancelEdit() {
    if(!this.drawing) return false;
    this.drawing.abort();
    this.drawing=null;
    return true;
  }

  thermalPoints(side) {
    const peaks=[];
    const candidates=side.salience.map((value,index)=>({value,index})).sort((a,b)=>b.value-a.value);
    for(const {value,index} of candidates) {
      if(value<.25||peaks.length>=8) break;
      const x=(index%side.cols+.5)/side.cols,y=(Math.floor(index/side.cols)+.5)/side.rows;
      if(peaks.some(p=>Math.hypot(p.x-x,p.y-y)<.12)) continue;
      peaks.push({x,y,w:.065,h:.055,id:"heat-"+index,signal:value,peak:true});
    }
    return peaks;
  }

  snapshot(index) {
    index=Math.min(index,this.scene.sides.length-1);
    const doc=document.implementation.createHTMLDocument("Escena de AURA Studio"), side=this.scene.sides[index];
    const style=doc.createElement("style");
    style.textContent=`body{margin:0;min-height:100vh;display:flex;align-items:center;background:#141414}
[data-aura-image-scene]{position:relative;width:100%;margin:0}
[data-aura-image-scene]>img,[data-aura-image-scene]>canvas{display:block;width:100%;height:auto}
[data-aura-image-scene]>[data-aura-live]{display:block;position:relative;width:100%;overflow:hidden}
[data-aura-live]>video{position:absolute;display:block;max-width:none;object-fit:fill}
[data-aura-image-region],.aura-image-drawing,.aura-image-heat{position:absolute}
.aura-image-heat,.aura-image-drawing{pointer-events:none}
[data-editing]{touch-action:none}
[data-editing] *{cursor:crosshair!important}
[data-editing] [data-aura-image-region]{outline:1px solid #fbecc4;box-shadow:0 0 0 1px #251a09}
.aura-image-drawing{outline:2px solid #ffcd69}
[data-aura-xray] [data-aura-image-scene]>img,[data-aura-xray] [data-aura-image-scene]>canvas,[data-aura-xray] [data-aura-image-scene]>[data-aura-live]{visibility:hidden}`;
    doc.head.append(style);
    // En vivo: <video> y no <canvas>. El iframe está aislado sin scripts (sandbox="allow-same-origin") y ahí Chrome no
    // pinta los <canvas> (muestra su contenido alternativo: lienzo negro); un <video> sí se ve.
    const surface=doc.createElement("figure"), raster=doc.createElement(side.live?"div":"img");
    surface.dataset.auraImageScene="";
    surface.style.aspectRatio=side.width+" / "+side.height;
    if(side.live) { // AuraLiveTab conecta el stream de la pestaña a este <video> y aplica el recorte
      raster.dataset.auraLive=""; raster.style.aspectRatio=side.width+" / "+side.height;
      const video=doc.createElement("video"); video.muted=true; video.autoplay=true; video.playsInline=true; video.setAttribute("aria-hidden","true");
      raster.append(video);
    }
    else raster.width=side.width, raster.height=side.height;
    if(!side.live) {
      raster.alt=this.scene.name+(index?" · Propuesta":" · Original");
      raster.src=this.urls.get(side.blob);
    }
    surface.append(raster);
    const regions=[...side.regions].sort((a,b)=>b.w*b.h-a.w*a.h);
    for(const item of [...regions,...this.thermalPoints(side)]) {
      const region=doc.createElement("span");
      region.id="image-region-"+item.id;
      this.box(region,item);
      if(item.peak) region.className="aura-image-heat";
      else {
        region.dataset.auraImageRegion=item.role;
        region.dataset.auraRole=item.role;
        region.dataset.auraLabel=auraImageRoles[item.role];
        region.setAttribute("aria-label",item.text||auraImageRoles[item.role]);
      }
      surface.append(region);
    }
    doc.body.append(surface);
    return doc;
  }

  map(index) {
    const side=this.scene?.sides[Math.min(index,(this.scene?.sides.length??1)-1)];
    if(!side) return null;
    const regions=side.regions.filter(item=>item.signal>=.25&&item.role!=="purchase"&&item.role!=="gallery")
      .sort((a,b)=>b.signal-a.signal).slice(0,7);
    const peaks=this.thermalPoints(side).filter(peak=>!regions.some(region=>imageOverlap(peak,region)>.7));
    return {state:index?"proposal":"original",zones:[...regions,...peaks].map(item=>({
      id:item.id,target:"#"+CSS.escape("image-region-"+item.id),x:.5,y:.5,
      intensity:item.signal,width:1,height:1,rect:{x:item.x,y:item.y,w:item.w,h:item.h}
    }))};
  }
}
