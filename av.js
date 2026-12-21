"use strict";

const avDefaults = {speed:900,level:100,opacity:76,softness:62,spread:118,saturation:107,mono:92,variant:"studio",position:"auto",connector:true,confirm:true};
const avTypes = {clicks:"CLICS",scroll:"DESPLAZAMIENTO",gaze:"MIRADA"};
function avNormalize(raw) {
  const thermal = raw.thermal ?? [];
  const states = new Set(["original",...raw.interventions.map(step=>step.id)]);
  const seen = new Set();
  const text = value=>typeof value==="string" && Boolean(value.trim());
  const bounded = (value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
  if (!Array.isArray(thermal)) throw new Error("Los estados térmicos deben formar una lista.");
  for (const map of thermal) {
    if (!map || !states.has(map.state) || seen.has(map.state) || !Array.isArray(map.zones)) throw new Error("Estado térmico inválido.");
    seen.add(map.state);
    const ids = new Set();
    for (const zone of map.zones) {
      if (!zone || !text(zone.id) || ids.has(zone.id) || !text(zone.target) || !bounded(zone.x,0,1) || !bounded(zone.y,0,1)
        || !bounded(zone.intensity,0,1) || !bounded(zone.width,.25,3) || !bounded(zone.height,.25,3)) {
        throw new Error(`Zona térmica inválida en «${map.state}».`);
      }
      const {shape,foci,group}=zone;
      if ((shape!==undefined&&!["organic","ellipse","band","rect"].includes(shape)) ||
        (group!==undefined&&!text(group)) ||
        (foci!==undefined&&(!Array.isArray(foci)||foci.some(focus=>!focus || !bounded(focus.x,0,1) || !bounded(focus.y,0,1)
          || (focus.intensity!==undefined&&!bounded(focus.intensity,0,1))
          || [focus.width,focus.height].some(size=>size!==undefined&&(!bounded(size,0,3)||size===0)))))) {
        throw new Error(`Forma, focos o grupo inválidos para «${zone.id}» en el estado «${map.state}».`);
      }
      ids.add(zone.id);
    }
    if (map.measurement !== undefined && (!text(map.measurement?.source) || !text(map.measurement?.period)
      || !Object.hasOwn(avTypes,map.measurement.type))) throw new Error("Una medición requiere fuente, período y tipo.");
  }
  for (const detail of raw.objections) {
    if ((detail.kind !== undefined && !["hypothesis","documented"].includes(detail.kind))
      || (detail.kind==="documented" && !text(detail.source))
      || (detail.target !== undefined && !text(detail.target))
      || (detail.position !== undefined && !["auto","top","bottom"].includes(detail.position))
      || (detail.variant !== undefined && !["studio","message"].includes(detail.variant))) throw new Error("Metadatos de objeción inválidos.");
  }
  return {thermal, objectionDetails:new Map(raw.objections.map(detail=>[detail.id,detail]))};
}

function avTarget(doc, selector) {
  if (!doc?.body || !selector) return null;
  try {
    const nodes=doc.querySelectorAll(selector);
    return nodes.length===1 && doc.body.contains(nodes[0]) ? nodes[0] : null;
  } catch { return null; }
}

function avSelector(node) {
  const path=[];
  const doc=node.ownerDocument;
  while (node!==doc.body) {
    const key=directionKey(node);
    if (key && avTarget(doc,key)===node) return [key,...path].join(" > ");
    const siblings=[...node.parentElement.children].filter(item=>item.localName===node.localName);
    path.unshift(`${CSS.escape(node.localName)}:nth-of-type(${siblings.indexOf(node)+1})`);
    node=node.parentElement;
  }
  return ["body",...path].join(" > ");
}
