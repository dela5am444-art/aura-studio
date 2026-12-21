"use strict";

const auraImageRoles = {
  image:"Fotografía", gallery:"Galería", title:"Título", subtitle:"Subtítulo",
  price:"Precio", button:"Botón", reviews:"Reseñas", benefits:"Beneficios",
  purchase:"Sección comercial", text:"Texto", block:"Bloque visual"
};
const attentionClamp = value => Math.max(0, Math.min(1, value));

function imageUnion(items) {
  const x = Math.min(...items.map(item => item.x)), y = Math.min(...items.map(item => item.y));
  return {x,y,w:Math.max(...items.map(item => item.x + item.w))-x,
    h:Math.max(...items.map(item => item.y + item.h))-y};
}

function imageOverlap(a,b) {
  const w=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x));
  const h=Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  return w*h / Math.min(a.w*a.h,b.w*b.h);
}

/* Alojamientos que solo publican archivos de texto/imagen no sirven los .gz: los modelos se leen de ocr/<idioma>.b64.txt
   y se depositan en la caché de Tesseract (IndexedDB), que el motor consulta antes de descargar. */
const AuraOcrData={
  async seed(path) {
    for(const lang of ["spa","eng"]) {
      try {
        const head=await fetch(path(lang+".traineddata.gz"),{method:"HEAD"}); if(head.ok&&!/html/i.test(head.headers.get("content-type")??"")) return;
      } catch {}
      const response=await fetch(path(lang+".b64.txt"));
      if(!response.ok) continue;
      const gz=Uint8Array.from(atob((await response.text()).trim()),c=>c.charCodeAt(0));
      const bytes=new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
      await this.put("./"+lang+".traineddata",bytes);
    }
  },
  put(key,bytes) {
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open("keyval-store");
      open.onupgradeneeded=()=>{ if(!open.result.objectStoreNames.contains("keyval")) open.result.createObjectStore("keyval"); };
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result;
        if(!db.objectStoreNames.contains("keyval")) { db.close(); const up=indexedDB.open("keyval-store",db.version+1); up.onupgradeneeded=()=>up.result.createObjectStore("keyval"); up.onsuccess=()=>{ up.result.close(); this.put(key,bytes).then(resolve,reject); }; up.onerror=()=>reject(up.error); return; }
        const tx=db.transaction("keyval","readwrite"); tx.objectStore("keyval").put(bytes,key);
        tx.oncomplete=()=>{ db.close(); resolve(); }; tx.onerror=()=>reject(tx.error);
      };
    });
  }
};

class AuraImageDetector {
  scan(blob,options) {
    const next=(this.pending??Promise.resolve()).then(()=>this.analyze(blob,options));
    this.pending=next.catch(()=>{});
    return next;
  }

  async analyze(blob,options) {
    const bitmap=await createImageBitmap(blob, {imageOrientation:"from-image"});
    try {
      const {width,height}=bitmap;
      const preview=this.canvas(bitmap,256);
      const context=preview.getContext("2d",{willReadFrequently:true});
      const grid=this.features(context.getImageData(0,0,preview.width,preview.height));
      const visual=this.visualGroups(grid);
      // Geometría estructurada (DOM o Figma): se conserva tal cual y se omite el OCR; la saliencia se calcula igual.
      const structured=Array.isArray(options?.regions)&&options.regions.length>0;
      const [recognition,faces]=await Promise.all([structured?{available:true,lines:[]}:this.cachedText(blob,bitmap),this.faces(bitmap)]);
      let regions;
      if(structured) regions=options.regions.map(region=>({...region}));
      else {
        const lines=this.textGroups(recognition.lines,visual);
        regions=[...lines,...visual.filter(region=>region.role!=="button" ||
          !lines.some(line=>line.role==="button"&&imageOverlap(region,line)>.8))];
        this.semanticGroups(regions);
      }
      for(const region of regions) {
        region.signal=this.salience(region,grid,faces);
        region.id=crypto.randomUUID();
      }
      const salience=grid.cells.map(cell=>this.salience(cell,grid,faces));
      return {width,height,regions:regions.slice(0,100),salience,cols:grid.cols,rows:grid.rows,ocr:recognition.available,faces:faces!==null,structured};
    } finally {
      bitmap.close();
    }
  }

  canvas(bitmap,max) {
    const scale=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));
    canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return canvas;
  }

  /* OCR con caché: el resultado (líneas normalizadas) se reutiliza mientras la imagen no cambie. */
  async cachedText(blob,bitmap) {
    let key=null;
    try {
      const digest=await crypto.subtle.digest("SHA-1",await blob.arrayBuffer());
      key="ocr:v3:"+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
    } catch { /* sin caché */ }
    this.memory??=new Map();
    if(key&&this.memory.has(key)) return this.memory.get(key);
    const stored=key&&window.StudioSession?await StudioSession.lab(key).catch(()=>null):null;
    if(stored?.lines) { this.memory.set(key,stored); return stored; }
    const result=await this.readText(bitmap);
    if(key&&result.available) {
      this.memory.set(key,result);
      if(window.StudioSession) StudioSession.lab(key,result).catch(()=>{});
    }
    return result;
  }

  /* Imágenes altas: se leen por franjas a resolución nativa (hasta 1900 px de ancho) en lugar de reducirlas enteras. */
  async readText(bitmap) {
    if(!this.worker) {
      this.worker=(async()=>{
        if(!window.Tesseract) await new Promise((resolve,reject)=>{
          const script=document.createElement("script");
          script.src="ocr/tesseract.min.js"; script.onload=resolve; script.onerror=reject;
          document.head.append(script);
        });
        const path=name=>new URL("ocr/"+name,location.href).href;
        await AuraOcrData.seed(path);
        return Tesseract.createWorker("spa+eng",1,{
          workerPath:path("worker.min.js"),corePath:path("tesseract-core-lstm.wasm.js"),
          langPath:path(""),workerBlobURL:false
        });
      })();
    }
    try {
      const worker=await this.worker;
      const scale=Math.min(1,1900/bitmap.width), width=Math.max(1,Math.round(bitmap.width*scale));
      const total=Math.max(1,Math.round(bitmap.height*scale)), band=1500, overlap=80;
      const lines=[];
      for(let top=0;top<total;top+=band-overlap) {
        const height=Math.min(band,total-top);
        const canvas=document.createElement("canvas");
        canvas.width=width; canvas.height=height;
        const ctx=canvas.getContext("2d");
        ctx.fillStyle="#fff"; ctx.fillRect(0,0,width,height);
        ctx.drawImage(bitmap,0,top/scale,bitmap.width,height/scale,0,0,width,height);
        const keepFrom=top===0?0:top+overlap/2, keepTo=top+height>=total?total:top+height-overlap/2;
        const collect=(data,minimum,avoid)=>{
          for(const block of data.blocks??[]) for(const paragraph of block.paragraphs??[]) {
            for(const line of paragraph.lines??[]) {
              const {x0,y0,x1,y1}=line.bbox, text=line.text.trim();
              const centre=top+(y0+y1)/2;
              if(text.length<2||line.confidence<minimum||x1<=x0||y1<=y0||centre<keepFrom||centre>=keepTo) continue;
              const box={x:x0/width,y:(top+y0)/total,w:(x1-x0)/width,h:(y1-y0)/total,text};
              if(avoid&&avoid.some(other=>imageOverlap(box,other)>.25||imageOverlap(other,box)>.25)) continue;
              lines.push(box);
            }
          }
        };
        const first=lines.length;
        await worker.setParameters({tessedit_pageseg_mode:"11"});   // texto disperso: precios, etiquetas, botones
        collect((await worker.recognize(canvas,{}, {text:true,blocks:true})).data,28);
        // Botones y etiquetas sobre fondo sólido oscuro: el análisis de página los trata como imagen y los omite,
        // así que se leen recortados (un bloque por caja) sin duplicar lo ya leído.
        const boxes=this.solidBoxes(canvas);
        if(boxes.length) await worker.setParameters({tessedit_pageseg_mode:"6"});
        for(const box of boxes.slice(0,24)) {
          const pad=10, crop=document.createElement("canvas");
          crop.width=box.w+2*pad; crop.height=box.h+2*pad;
          const cropContext=crop.getContext("2d");
          cropContext.fillStyle="#000"; cropContext.fillRect(0,0,crop.width,crop.height);
          cropContext.drawImage(canvas,box.x,box.y,box.w,box.h,pad,pad,box.w,box.h);
          const {data}=await worker.recognize(crop,{}, {text:true,blocks:true});
          const text=(data.text??"").trim().replace(/\s+/g," ");
          if(text.length<2||(data.confidence??0)<40) continue;
          const candidate={x:box.x/width,y:(top+box.y)/total,w:box.w/width,h:box.h/total,text};
          if(lines.slice(first).some(other=>imageOverlap(candidate,other)>.5)) continue;
          lines.push(candidate);
        }
        if(top+height>=total) break;
      }
      return {available:true,lines};
    } catch {
      return {available:false,lines:[]};
    }
  }

  /* Cajas rectangulares de color oscuro y sólido (botones, etiquetas) en coordenadas de la franja. */
  solidBoxes(canvas) {
    const cell=Math.max(4,Math.round(canvas.width/190)), cols=Math.ceil(canvas.width/cell), rows=Math.ceil(canvas.height/cell);
    const probe=document.createElement("canvas");
    probe.width=cols; probe.height=rows;
    const context=probe.getContext("2d",{willReadFrequently:true});
    context.drawImage(canvas,0,0,cols,rows);
    const {data}=context.getImageData(0,0,cols,rows), dark=new Uint8Array(cols*rows);
    for(let i=0;i<dark.length;i++) dark[i]=.2126*data[i*4]+.7152*data[i*4+1]+.0722*data[i*4+2]<85?1:0;
    const seen=new Uint8Array(dark.length), boxes=[];
    for(let start=0;start<dark.length;start++) {
      if(!dark[start]||seen[start]) continue;
      const stack=[start]; seen[start]=1;
      let x0=cols,y0=rows,x1=0,y1=0,count=0;
      while(stack.length) {
        const index=stack.pop(), x=index%cols, y=(index-x)/cols;
        count++; x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
        for(const next of [x>0&&index-1,x<cols-1&&index+1,y>0&&index-cols,y<rows-1&&index+cols]) {
          if(next!==false&&dark[next]&&!seen[next]) { seen[next]=1; stack.push(next); }
        }
      }
      const w=(x1-x0+1)*cell, h=(y1-y0+1)*cell;
      if(w<canvas.width*.12||h<22||h>canvas.height*.45||w>canvas.width*.96||count/((x1-x0+1)*(y1-y0+1))<.6) continue;
      boxes.push({x:x0*cell,y:y0*cell,w:Math.min(w,canvas.width-x0*cell),h:Math.min(h,canvas.height-y0*cell)});
    }
    return boxes;
  }

  async faces(bitmap) {
    if(typeof window.FaceDetector!=="function") return null;
    try {
      const result=await new FaceDetector({fastMode:true,maxDetectedFaces:8}).detect(bitmap);
      return result.map(({boundingBox:b})=>({x:b.x/bitmap.width,y:b.y/bitmap.height,
        w:b.width/bitmap.width,h:b.height/bitmap.height}));
    } catch { return null; }
  }

  features({data,width,height}) {
    const cols=Math.min(24,width), rows=Math.min(32,height), cells=[];
    const luminance=index=>(.2126*data[index]+.7152*data[index+1]+.0722*data[index+2])/255;
    let mean=0;
    for(let row=0;row<rows;row++) for(let col=0;col<cols;col++) {
      const x0=Math.floor(col*width/cols), y0=Math.floor(row*height/rows);
      const x1=Math.max(x0+1,Math.floor((col+1)*width/cols));
      const y1=Math.max(y0+1,Math.floor((row+1)*height/rows));
      let level=0, square=0, saturated=0, edges=0, count=0;
      for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++) {
        const i=4*(y*width+x), value=luminance(i);
        level+=value; square+=value*value; count++;
        saturated+=(Math.max(data[i],data[i+1],data[i+2])-Math.min(data[i],data[i+1],data[i+2]))/255;
        if(x>0) edges+=Math.abs(value-luminance(i-4));
        if(y>0) edges+=Math.abs(value-luminance(i-4*width));
      }
      const light=level/count;
      mean+=light;
      cells.push({x:col/cols,y:row/rows,w:1/cols,h:1/rows,col,row,light,
        color:saturated/count,edge:edges/(count*2),texture:Math.sqrt(Math.max(0,square/count-light*light))});
    }
    return {cols,rows,cells,mean:mean/cells.length};
  }

  visualGroups({cols,rows,cells}) {
    const marks=cells.map(c=>c.texture>.08 && (c.color>.09||c.edge>.095) ? "image"
      : c.color>.31 && c.texture<.09 ? "button" : "");
    const groups=[];
    for(let index=0;index<marks.length;index++) {
      const role=marks[index];
      if(!role) continue;
      const connected=[index];
      marks[index]="";
      for(let j=0;j<connected.length;j++) {
        const point=connected[j], {row,col}=cells[point];
        const adjacent=[col>0?point-1:-1,col+1<cols?point+1:-1,row>0?point-cols:-1,row+1<rows?point+cols:-1];
        for(const next of adjacent) if(marks[next]===role) {
          marks[next]=""; connected.push(next);
        }
      }
      const box=imageUnion(connected.map(i=>cells[i]));
      if(role==="image" && connected.length>=8 && box.w>.12 && box.h>.055 &&
        connected.length/(box.w*box.h*cols*rows)>.28) groups.push({...box,role});
      if(role==="button" && connected.length>=3 && box.w/box.h>2.1 && box.w>.12 &&
        box.h<.13 && box.w<.96) groups.push({...box,role});
    }
    return groups.sort((a,b)=>b.w*b.h-a.w*a.h).slice(0,24);
  }

  textGroups(lines,visual) {
    const heights=lines.map(line=>line.h).sort((a,b)=>a-b);
    const body=heights[Math.floor(heights.length*.5)]??.02;
    return lines.map(line=>{
      const text=line.text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
      const button=visual.find(region=>region.role==="button"&&imageOverlap(region,line)>.75);
      let role="text";
      if(/(?:[$€£]\s*\d|\d[\d., ]*\s*(?:€|usd|ars|mxn|clp|cop|eur)\b|\d\s*€)/i.test(text)) role="price";
      else if(/^(?:galeria|gallery)(?:\s|$)/i.test(text)) role="gallery";
      else if(/resenas?|opiniones|valoraciones|reviews?|\d[.,]\d\s*(?:\/\s*5|de\s*5)|[★⭐]{2,}/i.test(text)) role="reviews";
      else if(/^(?:anadir|agregar|comprar|elige|elegir|seleccionar|ver |find |shop |add to |buy |agotado|sin stock|disponibilidad|encontrar)/i.test(text)&&text.length<43||button) role="button";
      else if(/beneficios|ventajas|caracteristicas|hasta \d|resistencia|ideal para|diseno open-ear|duracion de la bateria/i.test(text)) role="benefits";
      else if(line.h>body*(line.y<.35?1.16:1.35)&&text.length<80) role="title";
      else if(line.h>body*1.12&&text.length<120) role="subtitle";
      return {...line,...(button&&role==="button"?{x:button.x,y:button.y,w:button.w,h:button.h}:{}),role};
    });
  }

  semanticGroups(regions) {
    const photos=regions.filter(region=>region.role==="image").filter(r=>r.w<.65&&r.h<.65);
    for(const photo of photos) {
      const cluster=photos.filter(r=>Math.abs(r.y-photo.y)<.09 && Math.abs(r.h-photo.h)<.13);
      if(cluster.length<2) continue;
      regions.unshift({...imageUnion(cluster),role:"gallery"});
      break;
    }
    const prices=regions.filter(region=>region.role==="price");
    const buttons=regions.filter(region=>region.role==="button");
    for(const price of prices) {
      const distance=region=>Math.abs(region.y-price.y)+.35*Math.abs(region.x-price.x);
      const candidates=buttons.filter(region=>region.y>=price.y-.06 && region.y-price.y<.43);
      const button=candidates.sort((a,b)=>distance(a)-distance(b))[0];
      if(button&&distance(button)<.45) regions.unshift({...imageUnion([price,button]),role:"purchase"});
    }
  }

  salience(region,{cells,mean},faces) {
    const samples=cells.filter(c=>c.x+c.w/2>=region.x&&c.x+c.w/2<=region.x+region.w &&
      c.y+c.h/2>=region.y&&c.y+c.h/2<=region.y+region.h);
    const cx=region.x+region.w/2, cy=region.y+region.h/2;
    const nearby=samples.length?samples:[cells.reduce((a,b)=>
      Math.abs(a.x-cx)+Math.abs(a.y-cy)<Math.abs(b.x-cx)+Math.abs(b.y-cy)?a:b)];
    const avg=fn=>nearby.reduce((sum,cell)=>sum+fn(cell),0)/nearby.length;
    const contrast=attentionClamp(avg(c=>Math.abs(c.light-mean)+c.texture)*2);
    const detail=attentionClamp(avg(c=>c.edge)*5.5);
    const color=attentionClamp(avg(c=>c.color)*2.2);
    const size=attentionClamp(Math.sqrt(region.w*region.h)*2);
    const position=attentionClamp(1-Math.hypot(cx-.5,cy-.44));
    const semantic={price:.86,button:1,title:.84,subtitle:.54,reviews:.61,image:.68,gallery:.45,
      benefits:.55,purchase:.48,text:.39,block:.25}[region.role]??0;
    const face=faces?.some(f=>imageOverlap(region,f)>.38)?1:0;
    return attentionClamp(.05+.27*contrast+.22*detail+.14*color+.10*size+.09*position+.11*semantic+.12*face);
  }
}
