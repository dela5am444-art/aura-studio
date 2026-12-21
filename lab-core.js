"use strict";

const labOperations = ["text","image","style","remove","move","insert","replace"];
const labPositions = ["append","prepend","before","after"];
const labTemplates = {
  "Beneficios": "<h3>Beneficios</h3><ul><li>[Beneficio respaldado]</li><li>[Detalle comprobado]</li></ul>",
  "Financiación": "<h3>Formas de pago</h3><p>[Condiciones verificadas y vigencia]</p>",
  "Entrega": "<h3>Entrega</h3><p>[Zonas, plazos y costos verificados]</p>",
  "Garantías y devoluciones": "<h3>Garantía y devoluciones</h3><p>[Política con fuente]</p>",
  "Confianza": "<h3>Información para comprar</h3><ul><li>[Prueba o información confirmada]</li></ul>",
  "Reseña destacada": "<h3>Experiencia de compra</h3><blockquote>[Cita autorizada con fuente]</blockquote>",
  "Comparación": "<h3>Comparar variantes</h3><table><thead><tr><th>Variante</th><th>Diferencia comprobada</th></tr></thead><tbody><tr><td>[Nombre]</td><td>[Detalle]</td></tr></tbody></table>",
  "Compatibilidad y talles": "<h3>Guía de compatibilidad</h3><p>[Medidas o criterios documentados]</p>"
};

function labId() { return (globalThis.crypto?.randomUUID?.() || Date.now()+"-"+Math.random().toString(36).slice(2)); }

function labAssertIds(doc, location) {
  for (const attr of ["id","data-aura-id","data-aura-key"]) {
    const seen=new Set();
    for (const node of doc.querySelectorAll(`[${attr}]`)) {
      const id=node.getAttribute(attr);
      if (!id || seen.has(id)) throw new Error(`${location}: ${attr} duplicado o vacío «${id}». Asigná un identificador único.`);
      seen.add(id);
    }
  }
}

function labCheckTarget(doc, selector, context) {
  if (!avTarget(doc,selector)) throw new Error(`${context}: «${selector}» no identifica un único elemento. Corregí el selector o el orden de los cambios.`);
}

async function labValidate(files, raw) {
  const loaded=await Episodes.read(files,{draft:raw});
  const trial=new AuraEngine();
  trial.strictResources=true;
  trial.load(loaded);
  const initial=trial.snapshot().documentElement.outerHTML;
  let current=trial.snapshot();
  const { episode }=loaded;
  if (!episode.interventions.length) throw new Error("Agregá al menos una intervención antes de abrir el episodio.");
  labAssertIds(current,"Original");
  if (loaded.assets.missing.size) throw new Error(`Original: faltan recursos «${[...loaded.assets.missing].join(", ")}». Incluí los archivos locales o corregí las rutas.`);
  const checks=(doc,id)=>{
    const map=episode.thermal.find(item=>item.state===id);
    for (const zone of map?.zones??[]) labCheckTarget(doc,zone.target,`Estado térmico ${id}, zona ${zone.id}`);
  };
  checks(current,"original");
  for (const step of episode.interventions) {
    const name=`Intervención ${trial.index+1} «${step.title}»`;
    const objection=episode.objectionDetails.get(step.objectionId);
    for (const target of step.targets??[]) {
      if (target.state!=="after") labCheckTarget(current,target.selector,name);
    }
    if (objection?.target) labCheckTarget(current,objection.target,name+" (objeción)");
    trial.next();
    current=trial.snapshot();
    labAssertIds(current,name);
    checks(current,step.id);
    if (loaded.assets.missing.size) throw new Error(`${name}: faltan recursos «${[...loaded.assets.missing].join(", ")}».`);
    for (const target of step.targets??[]) {
      if (target.state==="after") labCheckTarget(current,target.selector,name);
    }
  }
  while (trial.index) trial.back();
  if (trial.snapshot().documentElement.outerHTML!==initial) throw new Error("La reversión no recuperó el original.");
  return loaded.raw;
}

function labDefinitionFiles(files,raw) {
  return [...files.filter(([path])=>!/\.json$/i.test(path)),
    ["aura-preparado.json",new Blob([JSON.stringify(raw)],{type:"application/json"})]];
}

async function labBackup(record) {
  const resources=await Promise.all(record.files.map(async ([path,file])=>{
    const bytes=new Uint8Array(await file.arrayBuffer());
    let content="";
    for(let i=0;i<bytes.length;i+=16384) content+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return {path,type:file.type,data:btoa(content)};
  }));
  return {format:"aura-studio-episode",version:2,name:record.name,audit:record.audit,
    episode:record.raw,resources,draft:record.draft};
}

function labUnpack(backup) {
  if (backup?.format!=="aura-studio-episode" || backup.version!==2 || !Array.isArray(backup.resources) || !backup.episode) {
    throw new Error("El respaldo no usa el formato AURA Studio v2.");
  }
  const seen=new Set();
  const files=backup.resources.map(({path,type,data})=>{
    if (typeof path!=="string" || !path || /^(\/|[a-z]+:)|(?:^|\/)\.\.(?:\/|$)|\\/i.test(path) || seen.has(path)) {
      throw new Error(`Ruta duplicada o inválida: ${path}.`);
    }
    seen.add(path);
    return [path,new Blob([Uint8Array.from(atob(data),char=>char.charCodeAt(0))],{type})];
  });
  return {key:labId(),name:backup.name||backup.episode.product,audit:typeof backup.audit==="string"?backup.audit:"",
    raw:backup.episode,files,draft:backup.draft};
}

function labDownload(name,content,type="text/plain") {
  const anchor=document.createElement("a");
  const href=URL.createObjectURL(new Blob([content],{type}));
  anchor.href=href;
  anchor.download=name;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}
