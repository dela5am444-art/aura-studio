"use strict";

/* AURA SPOTLIGHT PRO — máscara de aislamiento de AuraDirection (no es un segundo motor).
   La capa #spotlight conserva su geometría común (framingOverlay); aquí solo se resuelve el dibujo, en dos capas síncronas:
   · .spotlight-dark: un <canvas> negro con los huecos del protagonista recortados (borde suave con sombra desenfocada, que funciona
     también en Safari). Su opacidad es --spot-shade, así la rampa de AuraCamera sigue gobernando la intensidad.
   · .spotlight-shade: el desenfoque del entorno (backdrop-filter) recortado con clip-path evenodd; el corte duro queda escondido
     bajo la zona ya oscurecida del borde.
   Antes la máscara era un PNG en data URL dentro de mask-image, regenerado en cada fotograma: mientras el navegador lo decodificaba la
   capa quedaba sin máscara (parpadeo, o ningún oscurecimiento visible durante zoom, scroll y paneo). Ya no hay imágenes intermedias. */
class AuraSpotMask {
  constructor(spot, stage) {
    this.spot = spot;
    this.shade = spot.querySelector(".spotlight-shade");
    this.stage = stage;
    this.canvas = spot.querySelector(".spotlight-dark");
    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "spotlight-dark";
      this.shade.after(this.canvas);
    }
    this.context = this.canvas.getContext("2d");
    this.signature = "";
    this.display = null;
    this.tween = null;
    this.lastKey = "";
    this.draws = 0;
  }

  paint(rects, settings, key, duration) {
    const now = performance.now();
    const goal = rects.map(({ left, top, right, bottom, media }) => ({ left, top, right, bottom, media: Boolean(media) }));
    if (key !== this.lastKey) {
      const from = this.display;
      this.lastKey = key;
      this.tween = from && duration > 0 && from.length && goal.length
        ? { from, start: now, length: Math.min(320, settings.spotIn) } : null;
    }
    let shown = goal, animating = false;
    if (this.tween) {
      const t = Math.min(1, (now - this.tween.start) / this.tween.length), e = t * t * (3 - 2 * t);
      const { from } = this.tween;
      shown = goal.map((rect, i) => {
        const a = from[Math.min(i, from.length - 1)];
        return { ...Object.fromEntries(["left", "top", "right", "bottom"].map(side => [side, a[side] + (rect[side] - a[side]) * e])), media: rect.media };
      });
      if (t >= 1) this.tween = null; else animating = true;
    }
    this.display = shown;
    this.render(shown, settings);
    return animating;
  }

  /* Huecos en px del escenario: el borde que toca el lienzo se prolonga para no oscurecerlo. */
  /* Margen y borde proporcionales: en un elemento chico (una palabra, un selector de color) el margen completo dejaría un aro
     del fondo real de la página sin oscurecer, que se lee como halo. Se limitan a una fracción del lado menor del elemento. */
  static fit(r, pad, feather) {
    if (r.media) pad = 0;
    const side = Math.max(1, Math.min(r.right - r.left, r.bottom - r.top));
    return { pad: Math.min(pad, Math.max(2, side * .3)), feather: Math.min(feather, Math.max(3, side * .55)) };
  }

  holes(rects, width, height, grow, reach, radius) {
    return rects.map(r => {
      const g = grow(r), k = radius(r);
      const left = r.left <= 1 ? -reach : r.left - g, top = r.top <= 1 ? -reach : r.top - g;
      const right = r.right >= width - 1 ? width + reach : r.right + g, bottom = r.bottom >= height - 1 ? height + reach : r.bottom + g;
      return { left, top, right, bottom, feather: AuraSpotMask.fit(r, 0, this.feather).feather, radius: Math.max(0, Math.min((right - left) / 2, (bottom - top) / 2, k)) };
    });
  }

  static roundPath(r) {
    const { left: x0, top: y0, right: x1, bottom: y1 } = r, k = r.radius;
    const n = v => Math.round(v * 10) / 10;
    if (!k) return `M${n(x0)} ${n(y0)}H${n(x1)}V${n(y1)}H${n(x0)}Z`;
    return `M${n(x0 + k)} ${n(y0)}H${n(x1 - k)}A${n(k)} ${n(k)} 0 0 1 ${n(x1)} ${n(y0 + k)}V${n(y1 - k)}A${n(k)} ${n(k)} 0 0 1 ${n(x1 - k)} ${n(y1)}`
      + `H${n(x0 + k)}A${n(k)} ${n(k)} 0 0 1 ${n(x0)} ${n(y1 - k)}V${n(y0 + k)}A${n(k)} ${n(k)} 0 0 1 ${n(x0 + k)} ${n(y0)}Z`;
  }

  render(rects, { feather, pad }) {
    const width = this.stage.clientWidth, height = this.stage.clientHeight;
    if (!width || !height) return;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    // Con borde muy suave basta media resolución (el reescalado no se nota); con borde nítido se dibuja a resolución real.
    const scale = feather >= 10 ? .5 * dpr : dpr;
    const signature = [width, height, scale, feather, pad, ...rects.map(r => [r.left, r.top, r.right, r.bottom].map(v => v.toFixed(1)).concat(r.media ? "m" : ""))].join("|");
    if (signature === this.signature) return;
    this.signature = signature;
    const cw = Math.max(2, Math.round(width * scale)), ch = Math.max(2, Math.round(height * scale));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    const g = this.context, reach = feather * 2 + 12;
    this.feather = feather;
    const fit = r => AuraSpotMask.fit(r, pad, feather), radius = r => r.media ? 2 : 6 + fit(r).pad * .6;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetX = g.shadowOffsetY = 0;
    g.clearRect(0, 0, cw, ch);
    g.fillStyle = "#000";
    g.fillRect(0, 0, cw, ch);
    g.globalCompositeOperation = "destination-out";
    // El hueco se agranda medio borde: el centro del degradé queda a «margen» del elemento y el elemento nunca se oscurece.
    // En fotografías el centro del degradé queda casi sobre el borde: sin aro del fondo de la página (halo claro).
    const cut = this.holes(rects, width, height, r => { const f = fit(r); return r.media ? f.feather * .15 : f.pad + f.feather * .5; }, reach, radius);
    const offset = (cw + ch + 1000) * 4;
    for (const r of cut) {
      const soft = r.feather > 0;
      g.shadowColor = soft ? "#000" : "transparent"; g.shadowBlur = soft ? r.feather * scale : 0; g.shadowOffsetX = soft ? offset : 0;
      const x = r.left * scale - (soft ? offset : 0), y = r.top * scale, w = (r.right - r.left) * scale, h = (r.bottom - r.top) * scale;
      g.beginPath();
      if (g.roundRect) g.roundRect(x, y, w, h, r.radius * scale); else g.rect(x, y, w, h);
      g.fill();
    }
    g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetX = 0;
    g.globalCompositeOperation = "source-over";
    // Desenfoque del entorno: recorte con huecos un poco mayores que el borde suave, para que su corte quede bajo la sombra.
    const blurCut = this.holes(rects, width, height, r => { const f = fit(r); return r.media ? f.feather * .6 + 1 : f.pad + f.feather * 1.05 + 1; }, reach, r => radius(r) + fit(r).feather * .5);
    const outer = `M${-reach} ${-reach}H${width + reach}V${height + reach}H${-reach}Z`;
    this.shade.style.clipPath = `path(evenodd, "${outer}${blurCut.map(AuraSpotMask.roundPath).join("")}")`;
    this.shade.style.webkitMaskImage = this.shade.style.maskImage = "none";
    this.draws++;
  }
}

const auraSpotPresets = {
  deep: { shade: 98, blur: 4, feather: 8, pad: 8, spotIn: 220, spotOut: 220 },
  soft: { shade: 62, blur: 3, feather: 26, pad: 14, spotIn: 260, spotOut: 260 },
  cinematic: { shade: 92, blur: 10, feather: 18, pad: 10, spotIn: 340, spotOut: 340 }
};

/* Presets y botón «Limpiar» del panel Dirección visual; reutiliza directionFields y su persistencia. */
function auraSpotlightControl(direction) {
  document.addEventListener("click", ({ target }) => {
    const button = target.closest?.("[data-spot-preset],[data-spot-clear]");
    if (!button) return;
    if (button.hasAttribute("data-spot-clear")) { direction.clearSpot(); return; }
    Object.assign(direction.settings, auraSpotPresets[button.dataset.spotPreset]);
    direction.applySettings();
  });
}
