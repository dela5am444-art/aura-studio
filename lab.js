"use strict";

class AuraEpisodeLab {
  constructor(root, hooks) {
    this.root=root;
    this.hooks=hooks;
    this.input=id=>root.querySelector("#lab-"+id);
    this.cards=[];
    this.regions=new Set();
    this.fragments=new Set();
    this.saved=[];
    this.components={};
    this.busy=false;
    this.report="";
    this.input("operation").replaceChildren(...Object.entries({...AURA_OPERATION_LABELS,hide:"Ocultar",objection:"Asociar objeción",note:"Nota de dirección",thermal:"Zona térmica"})
      .map(([key,label])=>new Option(label,key)));
    this.input("edit").replaceChildren(...Object.entries({title:"Nombre",problem:"Problema",why:"Explicación",change:"Cambio",cue:"Frase del presentador",visual:"Indicación visual"})
      .map(([key,label])=>new Option(label,key)));
    root.addEventListener("click",event=>{
      const action=event.target.closest("[data-lab]")?.dataset.lab;
      if (action&&Object.hasOwn(this.actions,action)) this.task(()=>this.actions[action]());
    });
    for(const key of ["source","folder","file"]) this.input(key).addEventListener("change",event=>{
      const items=Episodes.pathsFor(event.target.files);
      event.target.value="";
      if(items.length) this.task(()=>key==="file"?this.ingest(items):this.source(items));
    });
    this.input("step").addEventListener("change",()=>this.renderStep());
    this.input("edit").addEventListener("change",()=>this.renderDetail());
    this.input("operation-index").addEventListener("change",()=>this.fillOperation());
    this.input("operation").addEventListener("change",()=>this.operationFields());
    hooks.direction.addEventListener("pick",event=>{
      if(!this.picking||event.defaultPrevented) return;
      event.preventDefault();
      this.picking=false;
      this.input("selector").value=avSelector(event.detail.node);
      this.status("Bloque seleccionado.");
    });
    this.ready=this.loadIndex();
    this.refresh();
  }

  actions={
    source:()=>this.input("source").click(),folder:()=>this.input("folder").click(),file:()=>this.input("file").click(),
    sample:async()=>this.source(await this.hooks.sample()),
    current:async()=>{const {files,draft}=await this.hooks.current();await this.source(files);this.record.draft=draft;},
    gemini:async()=>{
      this.captureFields();
      const record=this.require();
      record.raw.semanticMap=this.cards.filter(card=>this.regions.has(card.region)).map(({fragment,...card})=>card);
      const output=await labGemini(record,this.cards,this.regions,this.fragments);
      this.input("output").value=output;
      this.status(`Paquete listo · ${output.length.toLocaleString("es-AR")} caracteres`);
    },
    copy:()=>this.copy(this.input("output").value),export:()=>{
      const content=this.input("output").value;
      if(!content) throw new Error("Generá el paquete primero.");
      labDownload("aura-paquete-gemini.txt",content);
    },
    paste:()=>this.receive(JSON.parse(this.input("json").value)),
    validate:()=>this.open(),
    save:()=>this.save(),
    saved:()=>this.openSaved(),
    duplicate:async()=>{
      this.captureFields();
      this.captureLive();
      const previous=this.require();
      const next={...previous,key:labId(),name:previous.name+" · copia",
        raw:{...structuredClone(previous.raw),id:labId()},draft:structuredClone(previous.draft)};
      this.record=next;
      this.input("name").value=next.name;
      this.input("json").value=JSON.stringify(next.raw,null,2);
      await this.save(false);
      this.refresh();
    },
    backup:async()=>{
      this.captureFields();
      this.captureLive();
      const record=this.require();
      labDownload("aura-"+record.raw.id.replace(/[^a-z0-9-]/gi,"-")+".json",JSON.stringify(await labBackup(record)),"application/json");
    },
    report:()=>this.copy(this.report),
    pick:()=>{
      this.require();
      if(!this.hooks.isLive(this.record.raw.id)) throw new Error("Abrí el episodio para capturar un objetivo del lienzo. También podés usar los selectores del mapa.");
      this.picking=true;
      this.status("Hacé clic en el elemento de la ficha.");
    },
    earlier:()=>this.reorder(-1),later:()=>this.reorder(1),
    cloneStep:()=>this.manageStep("clone"),deleteStep:()=>this.manageStep("delete"),
    narrative:()=>this.saveNarrative(),saveEdit:()=>this.saveEdit(),
    deleteOperation:()=>this.removeOperation(),
    component:()=>this.component(),
    saveComponent:async()=>{
      const html=this.input("value").value.trim();
      if(!html.startsWith("<")) throw new Error("Escribí un fragmento HTML para guardar el componente.");
      const name=this.input("detail").value.trim()||`Componente ${Object.keys(this.components).length+1}`;
      this.components={...this.components,[name]:html};
      await StudioSession.lab("components",this.components);
      this.renderComponents();
      this.status(`Guardado: ${name}`);
    }
  };

  async task(work) {
    if(this.busy) return;
    this.busy=true;
    this.root.setAttribute("aria-busy","true");
    try {await work();} catch(error) { this.status(error.message||String(error),true); }
    finally { this.busy=false;this.root.removeAttribute("aria-busy"); }
  }
  status(text,error=false) {
    this.input("status").textContent=text;
    this.input("status").toggleAttribute("data-error",error);
    if(error) {
      const issue=this.pending?.issue;
      const patch=issue&&this.pending.raw.interventions.find(step=>step.id===issue.interventionId);
      this.report="AURA Episode Lab · corrección localizada\n"+text;
      if (patch) {
        const {interventionId,operationIndex}=issue;
        const format={interventionId,operationIndex,operation:patch.operations[operationIndex]};
        this.report+="\nDevolvé solo este formato JSON. Cambiá únicamente operation. operationIndex comienza en 0.\n"+JSON.stringify(format);
      } else this.report+="\nCorregí solo el selector, recurso o dependencia indicado. Conservá el resto del JSON.";
    }
  }
  require() {
    if(!this.record) throw new Error("Cargá una ficha, un respaldo o un episodio guardado.");
    return this.record;
  }
  async copy(text) {
    if(!text) throw new Error("Todavía no hay contenido para copiar.");
    try { await navigator.clipboard.writeText(text); this.status("Copiado."); }
    catch {
      this.input("output").value=text;
      this.input("output").focus();
      this.input("output").select();
      this.status("El navegador bloqueó el portapapeles. El texto quedó seleccionado.");
    }
  }
  async loadIndex() {
    try {
      [this.saved,this.components]=await Promise.all([StudioSession.lab("index"),StudioSession.lab("components")]);
      this.saved ||= [];
      this.components ||= {};
      this.refresh();
    } catch {this.saved ||= [];this.components ||= {};this.status("El guardado local no está disponible.",true);}
  }
  async source(files, incoming) {
    const loaded=await Episodes.read(files,{draft:incoming,allowUnprepared:true});
    const raw=structuredClone(loaded.raw);
    if(!raw.interventions.length && raw.id==="ficha") raw.id=labId();
    const record={key:labId(),name:raw.product,audit:"",files,raw};
    await this.use(record,loaded);
  }
  async use(record,loaded) {
    const result=loaded??await Episodes.read(record.files,{draft:record.raw});
    const cards=await labMap(result,this.hooks.markup,this.hooks.mount);
    this.record=record;
    this.pending=null;
    this.dirtySequence=false;
    this.input("name").value=record.name;
    this.input("url").value=record.raw.url??"";
    this.input("audit").value=record.audit;
    this.cards=cards;
    this.regions=new Set(cards.map(card=>card.region));
    this.fragments.clear();
    this.input("output").value="";
    this.input("json").value=JSON.stringify(record.raw,null,2);
    this.refresh();
    const missing=[...result.assets.missing];
    this.status(missing.length?`Mapa listo. Recursos pendientes: ${missing.join(", ")}`:`Mapa listo · ${cards.length} elementos`);
  }
  async ingest(items) {
    if(items.length!==1) throw new Error("Elegí un archivo de instrucciones, un HTML preparado o un respaldo.");
    const [path,file]=items[0];
    if(/\.html?$/i.test(path)) {
      const current=this.record?.files.filter(([name])=>!/\.html?$|\.json$/i.test(name))??[];
      const files=[[path,file],...current];
      const loaded=await Episodes.read(files);
      return this.openPrepared({key:labId(),files,raw:loaded.raw,name:loaded.raw.product,audit:""});
    }
    const incoming=JSON.parse(await file.text());
    if(incoming.format==="aura-studio-episode") {
      const record=labUnpack(incoming);
      return this.openPrepared(record);
    }
    return this.receive(incoming);
  }
  async openPrepared(record) {
    this.pending=null;
    try {
      await labValidate(record.files,record.raw);
    } catch(error) {
      if (error instanceof AuraOperationError) this.pending={raw:record.raw,issue:error,key:this.record?.key,record};
      throw error;
    }
    await this.use(record);
    return this.open();
  }
  async receive(incoming) {
    if (incoming&&Object.hasOwn(incoming,"operationIndex")) return this.repair(incoming);
    this.pending=null;
    this.captureFields();
    const record=this.require();
    const raw={...incoming,generatedIds:incoming.generatedIds??record.raw.generatedIds,url:incoming.url??record.raw.url,
      semanticMap:incoming.semanticMap??record.raw.semanticMap};
    try {
      await labValidate(record.files,raw);
    } catch(error) {
      if (error instanceof AuraOperationError) this.pending={raw,issue:error,key:record.key};
      throw error;
    }
    this.record={...record,raw,draft:undefined,name:record.name||raw.product};
    this.renderSteps();
    this.input("json").value=JSON.stringify(raw,null,2);
    return this.open();
  }
  repair({interventionId,operationIndex,operation}) {
    const {pending}=this;
    if (!pending||pending.key!==this.record?.key||interventionId!==pending.issue.interventionId||
      operationIndex!==pending.issue.operationIndex||!operation||!labOperations.includes(operation.type)) {
      throw new Error("La corrección debe reemplazar exactamente la operación señalada en el último informe.");
    }
    const raw=structuredClone(pending.raw);
    raw.interventions.find(step=>step.id===interventionId).operations[operationIndex]=operation;
    return pending.record?this.openPrepared({...pending.record,raw}):this.receive(raw);
  }
  captureFields() {
    this.require();
    this.record.name=this.input("name").value.trim()||this.record.raw.product;
    this.record.audit=this.input("audit").value;
    this.record.raw.url=this.input("url").value.trim()||undefined;
  }
  captureLive() {
    const record=this.require();
    if(!this.dirtySequence&&this.liveKey===record.key&&this.hooks.isLive(record.raw.id)) record.draft=this.hooks.liveDraft();
  }
  async open() {
    this.captureFields();
    const record=this.require();
    await labValidate(record.files,record.raw);
    if(!await this.hooks.open(labDefinitionFiles(record.files,record.raw),record.draft)) throw new Error("No se pudo abrir el episodio en el estudio.");
    this.liveKey=record.key;
    this.dirtySequence=false;
    await this.save(false);
    this.status(`Validado y listo para grabar · ${record.raw.interventions.length} intervenciones`);
  }
  async save(capture=true) {
    this.captureFields();
    if(capture) this.captureLive();
    const record=this.require();
    const next=[...this.saved.filter(item=>item.key!==record.key),{key:record.key,name:record.name}];
    await StudioSession.lab("episode:"+record.key,record);
    await StudioSession.lab("index",next);
    this.saved=next;
    this.renderSaved();
    this.status("Episodio guardado.");
  }
  async openSaved() {
    const id=this.input("saved").value;
    const stored=id&&await StudioSession.lab("episode:"+id);
    if(!stored) throw new Error("Elegí un episodio guardado.");
    await this.use(stored);
    if(stored.raw.interventions.length) await this.open();
  }
  refresh() {
    this.renderSaved();
    this.renderSteps();
    this.renderComponents();
    this.renderMap();
    this.operationFields();
  }
  renderSaved() {
    const before=this.input("saved").value;
    this.input("saved").replaceChildren(new Option("Elegí un episodio",""),
      ...this.saved.map(item=>new Option(item.name,item.key)));
    this.input("saved").value=this.saved.some(item=>item.key===this.record?.key)?this.record.key:before;
  }
  renderMap() {
    const regions=new Map();
    for(const card of this.cards) if(!regions.has(card.region)) regions.set(card.region,card.label||card.role);
    const add=(id,items,selected)=>{
      this.input(id).replaceChildren(...items.map(([key,name])=>{
        const label=document.createElement("label");
        const input=document.createElement("input");
        input.type="checkbox";
        input.checked=selected.has(key);
        input.addEventListener("change",()=>input.checked?selected.add(key):selected.delete(key));
        label.append(input,` ${name}`);
        return label;
      }));
    };
    add("regions",[...regions],this.regions);
    add("targets",this.cards.map(card=>[card.target,`${card.role} · ${card.label||card.target}`]),this.fragments);
    this.input("selectors").replaceChildren(...this.cards.map(card=>new Option(`${card.role} · ${card.label}`,card.target)));
  }
  renderComponents() {
    this.input("component").replaceChildren(...Object.keys(labTemplates).map(name=>new Option(name,"preset:"+name)),
      ...Object.keys(this.components).map(name=>new Option(name,"saved:"+name)));
  }
  renderSteps(preferred=this.input("step").value) {
    const steps=this.record?.raw.interventions??[];
    this.input("step").replaceChildren(new Option("Nueva intervención",""),...steps.map((step,index)=>new Option(`${index+1}. ${step.title}`,step.id)));
    this.input("step").value=steps.some(step=>step.id===preferred)?preferred:"";
    this.renderStep();
  }
  selected(raw=this.record?.raw) {return raw?.interventions.find(step=>step.id===this.input("step").value);}
  renderStep() {
    const step=this.selected();
    this.input("operation-index").replaceChildren(new Option("Añadir operación",""),
      ...(step?.operations??[]).map((operation,index)=>new Option(`${index+1}. ${AURA_OPERATION_LABELS[operation.type]} · ${operation.selector}`,index)));
    this.renderDetail();
  }
  renderDetail() { this.input("detail").value=this.selected()?.[this.input("edit").value]??""; }
  operationFields() {
    const type=this.input("operation").value;
    this.input("property").disabled=!["style","move"].includes(type);
    this.input("position").disabled=!["insert","move"].includes(type);
    this.input("value").disabled=["remove","hide","move"].includes(type);
    this.input("property-label").textContent=type==="move"?"Selector de destino":"Propiedad CSS";
  }
  fillOperation() {
    const op=this.selected()?.operations[this.input("operation-index").value];
    if(!op) return;
    this.input("operation").value=op.type;
    this.input("selector").value=op.selector;
    this.input("property").value=op.property??op.destination??"";
    this.input("position").value=op.position??"append";
    this.input("value").value=op.value??"";
    this.operationFields();
  }
  component() {
    const [type,...parts]=this.input("component").value.split(":");
    const name=parts.join(":");
    const html=type==="saved"?this.components[name]:`<section data-aura-id="componente-${labId()}" style="font:inherit;color:inherit;background:transparent;border-top:1px solid currentColor;padding:1em 0">${labTemplates[name]}</section>`;
    this.input("operation").value="insert";
    this.input("value").value=html;
    this.operationFields();
  }
  editable() {
    this.captureLive();
    const record=this.require();
    const raw=structuredClone(record.raw);
    if(record.draft?.audiovisual?.thermal) raw.thermal=structuredClone(record.draft.audiovisual.thermal);
    return raw;
  }
  async commit(raw,step, message) {
    const record=this.require();
    if(raw.interventions.length) await labValidate(record.files,raw);
    record.raw=raw;
    this.dirtySequence=true;
    if(record.draft) {
      record.draft.index=0;
      if(record.draft.audiovisual) record.draft.audiovisual.thermal=structuredClone(raw.thermal??[]);
    }
    this.input("json").value=JSON.stringify(raw,null,2);
    this.renderSteps(step);
    this.status(message);
  }
  async saveNarrative() {
    const raw=this.editable();
    const step=this.selected(raw);
    if(!step) throw new Error("Elegí una intervención para guardar el detalle.");
    step[this.input("edit").value]=this.input("detail").value.trim();
    await this.commit(raw,step.id,"Detalle guardado.");
  }
  async saveEdit() {
    const raw=this.editable();
    let step=this.selected(raw);
    const type=this.input("operation").value;
    const selector=this.input("selector").value.trim();
    const property=this.input("property").value.trim();
    const value=this.input("value").value;
    const position=this.input("position").value;
    if(["objection","note","thermal"].includes(type)) {
      if(!step) throw new Error("Elegí una intervención existente para añadir dirección.");
      if(type==="note") step.visual=value;
      if(type==="objection") {
        if(!value.trim()) throw new Error("Escribí una hipótesis de objeción.");
        const id=labId();
        raw.objections.push({id,text:value,kind:"hypothesis",target:selector||undefined});
        step.objectionId=id;
      }
      if(type==="thermal") {
        const maps=raw.thermal??=[];
        let map=maps.find(item=>item.state===step.id);
        if(!map){map={state:step.id,zones:[]};maps.push(map);}
        delete map.measurement;
        const intensity=value.trim()?Number(value):.7;
        map.zones.push({id:labId(),target:selector,x:.5,y:.5,width:1.3,height:1.6,intensity});
      }
    } else {
      if(!selector) throw new Error("Elegí un selector para la operación.");
      if(!step) {
        step={id:labId(),title:this.input("detail").value.trim()||"Intervención visual",why:"Cambio preparado manualmente.",operations:[]};
        raw.interventions.push(step);
      }
      let op;
      if(type==="hide") op={type:"style",selector,property:"display",value:"none"};
      else if(type==="style") op={type,selector,property,value:value.trim()==="null"?null:value};
      else if(type==="move") op={type,selector,destination:property,position};
      else if(type==="insert") op={type,selector,value,position};
      else if(type==="remove") op={type,selector};
      else op={type,selector,value};
      const at=this.input("operation-index").value;
      if(at==="") step.operations.push(op); else step.operations[+at]=op;
    }
    await this.commit(raw,step.id,"Intervención validada.");
  }
  async removeOperation() {
    const raw=this.editable();
    const step=this.selected(raw);
    const at=this.input("operation-index").value;
    if(!step||at==="") throw new Error("Elegí la operación para eliminar.");
    if(step.operations.length===1) throw new Error("Eliminá la intervención completa si ya no necesita operaciones.");
    step.operations.splice(+at,1);
    await this.commit(raw,step.id,"Operación eliminada.");
  }
  async reorder(offset) {
    const raw=this.editable();
    const list=raw.interventions;
    const index=list.findIndex(step=>step.id===this.input("step").value);
    if(index<0||!list[index+offset]) return;
    [list[index],list[index+offset]]=[list[index+offset],list[index]];
    await this.commit(raw,list[index+offset].id,"Orden validado.");
  }
  async manageStep(action) {
    const raw=this.editable();
    const index=raw.interventions.findIndex(step=>step.id===this.input("step").value);
    if(index<0) return;
    const step=raw.interventions[index];
    if(action==="delete") {
      raw.interventions.splice(index,1);
      if(raw.thermal) raw.thermal=raw.thermal.filter(map=>map.state!==step.id);
      await this.commit(raw,"","Intervención eliminada.");
    } else {
      const copy={...structuredClone(step),id:labId(),title:step.title+" · copia"};
      raw.interventions.splice(index+1,0,copy);
      await this.commit(raw,copy.id,"Copia validada.");
    }
  }
}
