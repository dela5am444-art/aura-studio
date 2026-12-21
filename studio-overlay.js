"use strict";

class AuraStudioOverlay {
  constructor(canvas, frame, direction, comparison, hook) {
    Object.assign(this,{canvas,frame,direction,comparison,hook});
    this.fold=canvas.querySelector("#studio-fold");
    this.heading=canvas.querySelector("#studio-hook");
    this.layer=this.svg("svg");
    this.layer.classList.add("studio-xray");
    this.layer.setAttribute("aria-hidden","true");
    this.layer.setAttribute("hidden","");
    canvas.insertBefore(this.layer,canvas.querySelector("#spotlight"));
    this.dim=document.createElement("div");
    this.dim.className="studio-xray-dim";
    this.dim.hidden=true;
    canvas.insertBefore(this.dim,this.layer);
    direction.addEventListener("geometry",()=>this.paint());
    comparison.addEventListener("geometry",()=>this.paint());
  }

  svg(tag, attributes={}) {
    const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [name,value] of Object.entries(attributes)) node.setAttribute(name,value);
    return node;
  }

  toggle(action) {
    this[action+"Visible"]=!this[action+"Visible"];
    this.reflect();
    return true;
  }

  reflect() {
    for (const name of ["xray","fold","hook"]) {
      document.querySelector(`[data-studio-action=${name}]`).setAttribute("aria-pressed",String(Boolean(this[name+"Visible"])));
    }
    this.direction.observeStructure=Boolean(this.xrayVisible||this.foldVisible);
    this.paint();
  }

  clear() {
    const active=this.xrayVisible||this.foldVisible||this.hookVisible;
    this.xrayVisible=this.foldVisible=this.hookVisible=false;
    this.reflect();
    return active;
  }

  /* Entrada y salida cinematográficas (250–500 ms): opacidad de la capa de trazos y del fondo, sin efectos de escaneo. */
  show(active) {
    const ms=this.structural?.state.ms??350;
    this.layer.style.setProperty("--sx-ms",ms+"ms"); this.dim.style.setProperty("--sx-ms",ms+"ms");
    // con Spotlight activo el fondo de Rayos X se retira: la máscara de Spotlight ya oscurece y el componente queda nítido
    this.dim.toggleAttribute("data-on",active&&!this.direction.spotTarget&&this.dim.hasAttribute("data-ready"));
    if (active===this.shown) return;
    this.shown=active; clearTimeout(this.hideTimer);
    if (active) {
      this.layer.removeAttribute("hidden"); this.dim.hidden=false;
      requestAnimationFrame(()=>{ if(!this.shown) return; this.layer.setAttribute("data-on",""); this.dim.setAttribute("data-ready",""); this.dim.toggleAttribute("data-on",!this.direction.spotTarget); });
    } else {
      this.layer.removeAttribute("data-on"); this.dim.removeAttribute("data-on"); this.dim.removeAttribute("data-ready");
      this.hideTimer=setTimeout(()=>{ if(this.shown) return; this.layer.setAttribute("hidden",""); this.dim.hidden=true; },ms+40);
    }
  }

  foldPosition(frame) {
    const bounds=frame.getBoundingClientRect(), stage=this.canvas.getBoundingClientRect();
    return bounds.bottom-stage.top-frame.contentWindow.scrollY*bounds.height/frame.clientHeight;
  }

  paint() {
    const live=!this.comparison.active;
    const active=Boolean(this.xrayVisible&&live);
    this.show(active);
    if (!active) this.structural?.restoreFade();
    // Las imágenes ya no se ocultan: el fondo de Rayos X las atenúa y así los detectores siguen viéndolas (antes el héroe desaparecía del modelo).
    this.frame.contentDocument?.documentElement.removeAttribute("data-aura-xray");
    this.heading.hidden=!this.hookVisible||!this.hook.value.trim();
    this.heading.textContent=this.hook.value.trim();
    const width=this.canvas.clientWidth,height=this.canvas.clientHeight;
    const reference=live?this.frame:this.comparison.frames[this.comparison.mode==="proposal"?1:0];
    const position=this.foldPosition(reference);
    this.fold.hidden=!this.foldVisible||position<0||position>height+1;
    this.fold.style.top=Math.min(height-2,position)+"px";
    if (!active || !width || !height) return;

    const context0=framingContext(this.frame,this.canvas);
    const structural=this.structural&&this.structural.state.anatomy||this.structural?.state.wireframe||this.structural?.state.spacing||this.structural?.state.hierarchy
      ? this.structural.render(width,height,context0) : null;
    if (structural) {
      this.layer.setAttribute("viewBox",`0 0 ${width} ${height}`);
      this.layer.replaceChildren(...structural);
      return;
    }
    this.structural?.restoreFade();
    const doc=this.frame.contentDocument;
    if (this.body!==doc.body) {
      this.body=doc.body;
      this.blocks=[...this.body.querySelectorAll("main, section, article, div, header, footer, nav, aside, figure, img, h1,h2,h3,button,form,details,ul,[data-aura-role],[data-aura-id]")].map(framingDescriptor)
        .filter(({node,identified,group,native})=>identified||group||native||node.matches("main,form,details,ul")||node.children.length>1);
    }
    const selected=this.direction.zoomTarget?.node??this.direction.inspectionTarget?.node;
    const outlines=[], labels=[];
    const context=framingContext(this.frame,this.canvas);
    if(!context) return;
    const ratio=context.sy;
    const labeledRows=new Set();
    this.layer.setAttribute("viewBox",`0 0 ${width} ${height}`);
    if (position>0&&position<=height+1) outlines.push(this.svg("line",{class:"xray-fold",x1:0,x2:width,y1:position-1,y2:position-1}));
    for (const target of this.blocks) {
      const {node,group,identified,native,label}=target;
      const box=framingOverlay({node},this.frame,this.canvas,false,context);
      if (!box || box.bottom<=0||box.top>=height||box.right<=0||box.left>=width) continue;
      const w=box.right-box.left,h=box.bottom-box.top;
      if(w<9||h<9) continue;
      const rect=this.svg("rect",{x:box.left,y:box.top,width:w,height:h});
      rect.toggleAttribute("data-group",group||node.children.length>2);
      rect.toggleAttribute("data-selected",selected===node);
      rect.toggleAttribute("data-photo",native==="Imagen");
      outlines.push(rect);
      if(outlines.length>=120) break;
      const y=Math.max(12,box.top+12), row=Math.floor(y/19);
      if (box.top<0||y>height-5||w<70||h<21||labeledRows.has(row)||
        (!identified&&!group&&native!=="Imagen"&&node!==selected)) continue;
      labeledRows.add(row);
      const text=this.svg("text",{x:Math.max(3,box.left+4),y});
      text.textContent=`${label} · ${Math.round(h/ratio)} px`;
      labels.push(text);
    }
    this.layer.replaceChildren(...outlines,...labels);
  }
}

class AuraPresenterLink {
  constructor() {
    const query=new URLSearchParams(location.search);
    this.key=query.has("lienzo")&&query.get("studio")||labId();
    if (typeof BroadcastChannel==="function") this.channel=new BroadcastChannel("aura-presenter-"+this.key);
    if (!this.channel) return;
    this.channel.onmessage=({data})=>{
      if (data==="capture-closed"&&!query.has("lienzo")) this.passive=false;
      if (data==="ready"||data==="capture-closed") this.publish();
      if (!this.passive&&typeof data?.action==="string"&&(Object.hasOwn(studioBindings,data.action)||data.action==="sweep")) run(data.action);
    };
    if (query.has("lienzo")) window.addEventListener("pagehide",()=>this.channel.postMessage("capture-closed"));
  }
  open() {
    if (!this.channel) return false;
    return Boolean(window.open("guion.html?studio="+encodeURIComponent(this.key),"aura-guion-"+this.key,"popup,width=470,height=740"));
  }
  publish() {
    if(!this.channel||this.passive||(!engine.episode&&!imageMode.active)) return;
    this.channel.postMessage({product:$("product").textContent,counter:$("counter").value,
      hook:$("hook").value,script:$("script").value,notes:$("notes").value,
      current:imageMode.active?imageMode.scene.name:$("lab-current").textContent,
      next:imageMode.active?"":$("lab-next").textContent,
      objection:$("objection").textContent});
  }
}
