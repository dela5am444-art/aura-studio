# AURA LIVE · herramientas de AURA encima de cualquier página

AURA LIVE pone una barra de herramientas de AURA encima de la página real. La página sigue funcionando: podés escribir, hacer clic y desplazarte como siempre.

## Instalación

1. Descargá https://dela5am444-art.github.io/aura-studio/extension.zip y descomprimilo.
2. En Chrome abrí `chrome://extensions` y activá **Modo de desarrollador**.
3. **Cargar descomprimida** → elegí la carpeta descomprimida. Si ya tenías una versión anterior, tocá **Quitar** antes, o el botón de recargar de la tarjeta.
4. Fijá el ícono de AURA (piezas de rompecabezas → pin).

## Activar y cerrar

- Clic en el ícono de AURA, o **Alt+Shift+A**: activa AURA LIVE en la pestaña. Otra vez lo quita.
- El ícono muestra **ON** en verde mientras está activo.
- Cerrar (botón ✕ o el ícono de nuevo) deja la página exactamente como estaba: sin nodos, estilos ni escuchas de AURA.

## Atajos

Los atajos de una letra no actúan si estás escribiendo en un campo de texto. Esc y los atajos con Alt funcionan siempre.

| Tecla | Acción |
|---|---|
| **I** | Inspector: etiqueta semántica al pasar; clic selecciona · Alt+clic sube al contenedor · Shift+clic toma la palabra |
| **Z** o doble clic | Zoom al elemento seleccionado o bajo el puntero · rueda ajusta · Esc vuelve |
| **S** | Spotlight (Deep, Soft, Cinematic) sobre el elemento |
| **P** | Lápiz: colores, grosor, «Se desvanece», «Sigue el scroll» |
| **Ctrl+Z** | Deshacer el último trazo |
| **C** | Cursor AURA con ondas al hacer clic |
| **L** | Limpiar trazos |
| **H** | Modo limpio: oculta la barra y los indicadores; quedan trazos, spotlight y zoom |
| **Esc** | Sale en orden: zoom → herramienta → spotlight → modo limpio → selección |
| **Alt+Shift+A** | Activar o quitar AURA LIVE |
| **Alt+Shift+S** | Transmitir la pestaña al Studio (igual que el botón «Al Studio») |

La barra se arrastra desde su borde izquierdo.

## Grabar en modo limpio

1. Activá AURA LIVE y elegí la herramienta (por ejemplo **S** sobre un elemento, o **P**).
2. Tocá **H**: la barra desaparece y sólo queda lo que querés mostrar.
3. Grabá con tu programa de siempre. Seguí usando los atajos (Z, S, P, Ctrl+Z, L).
4. **H** o **Esc** vuelve a mostrar la barra.

## En el Studio (extensión)

- **Abrir lienzo en otra ventana** abre un lienzo limpio que recibe la misma transmisión en vivo (también el congelado con Q y el recorte).
- En **Modo grabación** sólo se ocultan los paneles. Las herramientas quedan en una barra flotante mínima con el botón «Ocultar herramientas / Mostrar herramientas», y los atajos siguen funcionando.

## Reactivar al navegar

Desactivado por defecto. En las opciones de la extensión (clic derecho en el ícono → Opciones) podés activar «Reactivar AURA LIVE automáticamente». Chrome te pedirá permiso para todos los sitios; sin ese permiso AURA LIVE sólo se inyecta cuando tocás el ícono.

## Cómo está hecho

- Se inyecta sólo al tocar el ícono (`activeTab` + `scripting`). No hay content scripts globales ni permisos amplios.
- La capa es un elemento con Shadow DOM cerrado, en la capa superior del navegador (`popover`), con estilos propios (`adoptedStyleSheets`). No deja pasar clics salvo en la barra y en la herramienta activa.
- **Zoom:** `transform: translate() scale()` sobre `<html>` con transición de 300 ms. Al salir se restauran los estilos originales exactamente.
- **Spotlight:** el mismo dibujo que el spotlight del Studio (sombra con agujero suavizado + desenfoque recortado). Sigue al elemento si cambia de tamaño (ResizeObserver).
- **Lápiz:** perfect-freehand con los valores de marcador del Studio. Los trazos pueden quedar anclados al documento y siguen el scroll.
- Todas las escuchas se registran con un AbortController y se quitan juntas al cerrar.
- Funciona con SPA y re-renderizados (vuelve a encontrar el elemento por su ruta) y con iframes del mismo origen.

## Limitaciones

- El zoom escala también los elementos fijos (barras laterales, cabeceras fijas): se mueven con la página mientras dura el zoom.
- Si la página abre un diálogo propio en la capa superior después de activar AURA LIVE, ese diálogo queda por encima de la capa.
- Chrome no permite AURA LIVE en `chrome://`, la Chrome Web Store y otras páginas protegidas: el ícono muestra «!» y el aviso «Chrome no permite usar AURA LIVE en esta página.».
- Iframes de otro origen: el inspector los toma como un solo bloque.
- La ventana del lienzo recibe una copia del stream de la ventana principal; si cerrás el Studio principal, el lienzo se detiene.

## Pruebas

- Hechas en Chrome real con la extensión cargada (automatizado): `tools/test/aura-live-real.mjs` 11/11, `tools/test/extension-real.mjs` 11/11, `tools/test/extension-studio-real.mjs` 5/5.
- Pendientes en tu Chrome: el clic real en el ícono (las pruebas usan el mismo código por otra vía), ChatGPT real y sitios con CSP estricta.
