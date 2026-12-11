# Auditoría de consumo de GPU del motor

Fecha: 2026-12-09. Alcance: `frontend/src/engine` (renderer WebGPU) y las herramientas del editor que
usan la GPU.

**Estado (2026-12-10)**: corregidos los hallazgos 1, 2, 3, 4, 6, 7, 13, 14, 16, 17, 19 y 20, y en parte el 5 y el 8.
El resto sigue pendiente. El diagnóstico original se conserva debajo tal como se midió; sus números de
línea son anteriores a las correcciones.

## Correcciones aplicadas

| Escenario (MX110, 1196×673) | Antes | Después |
|---|---|---|
| Escena vacía o VN estática | 60 frames/s, 20-23 % de GPU | **0 frames/s**, ~7 % (nivel de reposo) |
| Con movimiento, límite de 60 / 30 / 24 FPS | 60 siempre | 60 / 30,6 / 24,6 (23 % / 13 % / 11 % de GPU) |
| Dos `resetEngine()` con movimiento | 180 frames/s | 60 frames/s |
| Motor desmontado | 180 frames/s | 0 frames/s, dispositivo destruido |
| 12 aperturas de la vista previa | 0 dispositivos destruidos | 12 destruidos; queda solo el del motor |
| Vista previa visible / oculta | 60 frames/s / seguía dibujando (por código) | 30 / 0 frames/s |
| Efectos activados y desactivados | +83 MB | 0 MB (se liberan a los ~2 s) |
| Máquina de escribir | 351 pases/s | 32 pases/s |
| VRAM de texturas en la escena VN de prueba | 292 MB | 47 MB (incluye ~25 MB fijos del motor) |

**Con movimiento continuo en una pantalla de 60 Hz el coste es el mismo que antes**: ahí solo ahorra
bajar `fps` o usar un monitor de más de 60 Hz.

- **Bucle** (`Canvas.tsx`): un solo `requestAnimationFrame` pendiente, con límite real. 60 FPS por
  defecto; `RenderEngine` acepta la prop `fps`. `rAF.ts` se ha eliminado.
- **Frames idénticos** (`FrameSignature.ts`, `WebGPUCanvas.render`): la lógica corre en cada frame, pero
  si lo que se va a dibujar es igual a lo anterior no se envía nada a la GPU. **Un ajuste gráfico
  nuevo debe sumarse a `WebGPUCanvas.frameUnchanged()`** (o subir `contentVersion`); si no, no se verá
  hasta que cambie otra cosa.
- **Arranque** (`WebGPUCanvas.warmUp`): la compilación de shaders (~1 s en la Intel integrada) ocurre
  antes de declarar listo el motor, para que no congele la primera animación del guion.
- **Liberación**: `WebGPUCanvas.destroy()` al desmontar el motor y al cerrar la vista previa, aunque
  se cierre mientras carga.
- **Texturas 2D** (`TextureManager.ts`): al arrancar se registra todo el índice con su resolución, pero en
  RAM solo queda el archivo comprimido. A la GPU suben las que nombra la escena y las de las escenas
  que esta puede lanzar; el resto, al dibujarse por primera vez (el objeto mantiene mientras tanto su
  imagen anterior). Al superar `gpuBudget` (256 MB) se liberan las que llevan más tiempo sin usarse,
  nunca las visibles. Los nombres de textura construidos al vuelo no se pueden adelantar: en un objeto
  recién creado pueden aparecer unos milisegundos tarde. Pendiente del hallazgo 5: tope de tamaño y
  compresión.
- **Texto**: sin mipmaps cuando está de frente; se conservan si se ve en ángulo. Sigue subiéndose una
  textura por carácter (parte pendiente del hallazgo 8).

### Comprobaciones

- Con el motor en reposo se cambia una cosa cada vez (posición, texto, luces, cada efecto, MSAA, tamaño,
  modelos...) y se comprueba que se dibuja un frame nuevo e igual a un redibujado forzado: **43 de 43**.
- Texturas (escenario `textures`, 14 de 14): cambio de escena, de imagen y animación sin huecos, VRAM
  liberada de verdad, presupuesto respetado al recorrer las 37 texturas y cargas simultáneas sin duplicar.
- Las 32 capturas de referencia de `runmodelscene` no varían. `runmouserotate`, `runmodelengine`, tipos y
  lint dan lo mismo que antes, con los fallos que ya existían. `runblur` ya fallaba al arrancar (import
  circular), así que no comprueba nada.
- `rundialog`: 71 de 71 en 10 ejecuciones completas seguidas. Con el portátil en batería fallan a veces dos
  comprobaciones que dependen del tiempo (la captura tarda más que el texto en escribirse), también con el
  código anterior.
- Porcentajes de GPU medidos con el reloj alto (P0). En batería la MX110 se queda a 135 MHz, y el
  porcentaje sale más alto con la misma carga.
- **Sin comprobar**: la app Wails (WebView2) y la versión Linux (Electron).

## Resumen

El consumo excesivo se debe sobre todo a **cuántas veces se dibuja**, no a lo que se dibuja:

1. **El límite de FPS no funciona.** El motor está configurado para 24 FPS, pero dibuja en cada
   refresco del monitor (60 Hz aquí; 144 Hz o más en otros monitores). Medido: 60 frames/s.
2. **Dibuja aunque la escena no cambie.** Una escena vacía o estática cuesta lo mismo que una animada.
   Medido: escena **vacía** = 60 frames/s y un 23 % de GPU.
3. Simulando un límite de 24 FPS correcto, el uso de GPU cae del **20-25 % al 10-11 %**. Con el
   bucle parado en reposo (lo que daría un "dirty flag"), cae al nivel de la GPU **sin el navegador
   abierto** (~8-10 %).

Además hay fugas y duplicaciones que multiplican el problema: bucles de render duplicados que nunca
se detienen, un GPUDevice nuevo en cada vista previa de modelo, 290 MB de texturas subidas al
arrancar y VRAM de post-proceso que no se libera al apagar el efecto.

## Metodología

- **Equipo**: portátil híbrido, Intel UHD 620 + **NVIDIA GeForce MX110 (2 GB)**; pantalla de
  1366×768 a 60 Hz y DPR 1. Las pruebas corrieron en la MX110 (`adapter.info` = `nvidia/maxwell`).
- **Entorno**: Vite dev y Chrome visible (`--enable-unsafe-webgpu --force_high_performance_gpu`) con
  el `RenderEngine` real montado sin el backend Wails. Canvas del motor de 1196×673.
- **Instrumentación sin tocar el motor**: `frontend/src/dev/gpuProbe.ts` parchea los prototipos de
  WebGPU para contar dispositivos, VRAM viva (texturas y buffers creados y no destruidos, por
  dispositivo), presentaciones, submits, pases de render, subidas, `writeBuffer` y reasignaciones del
  backbuffer. En paralelo se muestrea `nvidia-smi` cada 200 ms (utilización, memoria, reloj y P-state).
- **Reproducir**: `node frontend/scripts-dev/rungpuaudit.mjs <escenarios>`, con los escenarios
  `smoke, loop, text, whatif, config, residual, models, viewer, lifecycle, rerender, motion, hidden,
  freeze, firstframe, textures`. La página es
  `frontend/src/dev/gpuaudit.html`. Los resultados JSON están en `perf/gpuaudit/`. Todo está en
  carpetas ignoradas por git.
- **Línea base** (MX110 sin el navegador): 9-11 % de utilización en P8.
- Nota: el % de utilización es relativo al reloj del momento (P0 ≈ 980 MHz y P5 ≈ 784 MHz). Para
  comparar configuraciones, usa también los pases por segundo y `gpuPassMs` (timestamp del pase
  principal).

## Resultados medidos

| Escenario | Frames/s | Pases/s | GPU MX110 | Observación |
|---|---|---|---|---|
| Escena **vacía** (nada que dibujar) | 60 | 60 | 23 % | El coste no depende del contenido |
| VN estática (fondo + personaje + caja de texto), MSAA 4 | 60 | 60 | 20-22 % | `targetFps` es 24 |
| Ídem con MSAA 1 | 60 | 60 | 21 % | A esta resolución, MSAA casi no influye |
| Ídem simulando un **límite de 24 FPS** correcto | 20* | 20 | **10 %** | *60/3, cuantizado al vsync |
| Ídem simulando un límite de 30 FPS | 30 | 30 | 14 % | |
| Escena 3D (3 modelos + fondo), sin límite | 60 | 60 | 25 % | |
| Escena 3D simulando 24 FPS | 20 | 20 | 11 % | |
| **Bucle detenido** (reposo ideal) | 0 | 0 | 7,6 % | Igual que sin el navegador |
| Máquina de escribir a 40 caracteres/s | 60 | **351** | 24 % | 32 subidas de textura/s + mipmaps |
| VN + blur de 0,5 px (casi invisible) | 60 | 240 | 23 % | 4 pases por frame |
| VN + blur de 8 px | 60 | 960 | 25 % | 16 pases por frame |
| VN + bloom | 52 | 672 | 29 % | |
| VN + SSAO | 50 | 298 | 28 % | |
| VN con todo activo | 48 | 1194 | **47 %** | |
| 3D con todo activo | 60 | 1503 | **57 %** | |
| Motor + vista previa de modelo abierta | **120** | 120 | 25 % | 2 dispositivos, 2 bucles |
| Tras 1 llamada a `resetEngine()` | **120** | 120 | 23 % | Bucle duplicado |
| Tras 2 llamadas a `resetEngine()` | **180** | 180 | 27 % | Bucle triplicado |
| Motor **desmontado** | **180** | 180 | 16 % | Sigue dibujando en un canvas desconectado |

VRAM (contabilidad de la sonda):

| Situación | VRAM viva |
|---|---|
| Al cargar `textures.json` (37 texturas) | **292 MB** de texturas; 3 fondos de 4096×1743 a 36 MB cada uno |
| Tras activar y desactivar bloom, SSAO, blur y RGB split | **+83 MB** que no se liberan (a 1196×673; crece con la resolución) |
| 15 ciclos de cargar y descargar 5 modelos GLB | Vuelve exactamente al punto de partida (sin fuga) |
| 12 aperturas y cierres de la vista previa | 14 GPUDevice creados y **0 destruidos**; el driver retiene unos 120 MiB más hasta que actúa el GC |

## Hallazgos por prioridad

Estado: **Medido** = confirmado con las pruebas; **Código** = confirmado leyendo el código, sin medición
específica.

### Críticos (uso continuo de la GPU)

**1. El límite de FPS no hace nada.** *Medido.*
`engine/renderCore/Canvas.tsx:445-462` + `engine/logic/rAF.ts:32-51`. `draw()` guarda
`operativeTimeStartedAt = now` y llama enseguida a `rAF.modelFour(...)`. Por eso
`nextTime = interval - (now - prev)` siempre vale ≈ `interval` > 0, y el `else` programa un
`requestAnimationFrame` sin comprobar si ha pasado el intervalo. El bucle va al ritmo del monitor.
Además, `RenderEngine` no pasa `fps` a `Canvas` (`RenderEngine.tsx:457`), y la prop
`cyclesPerSecond={60}` de `windows/Test.jsx:33` no la lee nadie.
*Corrección*: en el callback de rAF, saltar el frame mientras `now - last < interval`. Exponer `fps`
como ajuste gráfico. Ahorro medido: alrededor de la mitad de la GPU.

**2. No hay renderizado bajo demanda.** *Medido.*
Cada tick recalcula el orden y las dimensiones, actualiza las colisiones y ejecuta
`WebGPUCanvas.render()` (`WebGPUCanvas.ts:1204-1340`): clear, pase MSAA, resolve y post-proceso,
aunque nada haya cambiado. En una novela visual la pantalla está quieta casi todo el tiempo.
*Corrección*: un "dirty flag" que activen las animaciones, las rutinas, la entrada, la máquina de
escribir, los cambios de cámara o de ajustes y los resize. Si no se ha activado, no se llama a
`render()`. Medido: con el bucle parado, la GPU vuelve al nivel de reposo.

**3. Bucles de render duplicados que nunca se detienen.** *Medido.*
- `resetEngine()` (`Canvas.tsx:247-255`) pone `engineThreads = 0` y arranca otra cadena `draw`; la
  antigua sigue viva porque el guard de `Canvas.tsx:446` solo corta si hay más de un hilo. Cada
  llamada añade un bucle (60 → 120 → 180 frames/s). Lo llama el botón de reinicio de
  `tools/EngineTools.tsx:535-537`.
- Ni `Canvas` ni `RenderEngine` tienen `componentWillUnmount`. El bucle solo se corta cuando otro
  `Canvas` cambia `window.loopId`. Medido: con el motor desmontado, se siguen presentando 180
  frames/s sobre un canvas desconectado.
*Corrección*: guardar el id del rAF; en `resetEngine` y en `componentWillUnmount`, invalidar el
`loopId` y cancelar el frame. Desconectar también el `ResizeObserver` y los listeners de entrada.

**4. La vista previa de modelos crea un GPUDevice por apertura y nunca lo destruye.** *Medido.*
`tools/ModelViewer.tsx:107-158`. En cada montaje: `new WebGPUCanvas()` + `init()` →
`requestDevice()`, unos 11 MB de buffers de instancias, pipelines, targets MSAA 4x (ignora el ajuste
de MSAA) y su propio bucle rAF sin límite (un segundo bucle de 60 frames/s). El cleanup solo llama a
`unloadModel("preview")`. No existe ningún `device.destroy()` en el proyecto. Medido: 12
aperturas = 14 dispositivos vivos. Además:
- Sigue dibujando con la ventana del editor minimizada (`windows/Window.tsx:313-315` solo aplica
  `display:none`).
- Sube las texturas sin tope de tamaño (`decodeGlbImages` sin `maxTextureSize`, línea 116), a un
  segundo dispositivo fuera del presupuesto de `ModelManager`.
- Decodifica las imágenes dos veces (líneas 70 y 116).
- Sobrescribe `window.__GPU_DIAG`, lo que falsea los diagnósticos del motor.
*Corrección*: reutilizar el dispositivo del motor (o un dispositivo compartido para las vistas
previas), destruirlo en el cleanup, limitar los FPS, pausar cuando no sea visible
(`IntersectionObserver`) y pasar `maxTextureSize`.

### Altos (VRAM)

**5. Se suben todas las texturas del proyecto al arrancar, a resolución completa y con mipmaps.**
*Medido.*
- `ChaosInterpreter.ts:800` carga todo `textures.json` al entrar en `gameEntrypoint`, no solo lo que
  usa la escena.
- `ResourceLoader.ts:119-131` → `WebGPUCanvas.preloadImage` (787-803) crea `rgba8unorm` al tamaño
  original con la cadena completa de mips (+33 %), sin tope de tamaño.
- Medido: 292 MB para 37 texturas (el 14 % de una GPU de 2 GB), con 3 fondos de 4096×1743 a 36 MB
  cada uno que se muestran a 1196×673.
- Con anisotropía ≤ 1, el sampler fija `lodMaxClamp: 0` (`WebGPUCanvas.ts:443-449`): los mips se
  generan y ocupan memoria pero nunca se usan.
*Corrección*: cargar bajo demanda por escena; limitar el tamaño a la resolución de diseño
(`developmentDeviceHeight`); valorar la compresión BC7, que los modelos ya usan.

**6. Las texturas 2D nunca se liberan.** *Código.*
`TextureManager.cleaner()` (`RenderEngine.tsx:843`) no se llama en ningún sitio y no existe ninguna
API para liberar una textura 2D. `EngTexture` guarda su `ImageBitmap` sin `close()`
(`EngTexture.ts:2,13`): es una segunda copia decodificada de cada textura.
*Corrección*: cerrar el bitmap tras subirlo; liberar las texturas que no use la escena nueva (o un
LRU con presupuesto, como `ModelManager`).

**7. Los targets de post-proceso no se liberan al apagar el efecto.** *Medido: +83 MB.*
- `setBloom(false)` solo libera una parte (de +53 MB baja a +29 MB).
- `setAmbientOcclusion(false)` deja el G-buffer MSAA de SSAO (`SSAO.ts:279-281`).
- Blur (`DualKawaseBlur`) y RGB split conservan sus targets. `RgbSplit.getSceneTarget` reserva
  siempre el intermedio aunque no haya blur (`RgbSplit.ts:159`).
- Solo se liberan al redimensionar. El coste escala con la resolución (en 1080p sería ~2,5 veces
  más).
*Corrección*: llamar a `destroyTargets()` de cada efecto cuando pasa a inactivo.

### Medios

**8. Máquina de escribir: textura nueva y mipmaps completos por carácter.** *Medido: 32
subidas/s y 351 pases/s.*
`TextRasterizer.ts:96-107` incluye el texto visible en `contentKey`, así que cada carácter revelado
vuelve a rasterizar la caja entera. `uploadDynamicTexture` (`WebGPUCanvas.ts:846-869`) hace
`copyExternalImageToTexture` y `generateMipmaps`, con un encoder, unos 9 pases y un submit aparte
por subida.
*Corrección*: no generar mips para el texto (se dibuja 1:1); rasterizar el texto completo una vez y
revelarlo recortando (scissor o UV) en lugar de volver a subirlo.

**9. Post-proceso caro incluso con valores imperceptibles.** *Medido.*
Cualquier `globalBlur > 0.05` activa la cadena Dual Kawase: 0,5 px son 4 pases por frame y 8 px
son 16 (`DualKawaseBlur.ts:313-392`, con dos cadenas en las mezclas). Todo activo: 25 pases por
frame y un 47-57 % de GPU.
*Corrección*: tratar los radios < ~1 px como apagado; con el punto 1 corregido, el coste baja en
proporción.

**10. MSAA 4x por defecto.** *Medido: no influye a 1196×673; Código: escala con la resolución.*
`RenderMiscWebGPU.preferredMsaa` = 4 (color + depth multisample a resolución física). En esta
pantalla apenas se nota, pero en 1440p o 4K multiplica el ancho de banda. Para sprites alineados aporta
poco.
*Corrección*: MSAA 1 por defecto en escenas 2D; 4 solo con modelos 3D.

**11. Sin límite de resolución ni escala de render.** *Código.*
`scale` está fijado a 1 (`RenderEngine.tsx:459`) y el DPR no tiene tope (`Canvas.tsx:205-211`). En
4K o HiDPI, todos los targets (MSAA, depth, blur, bloom, SSAO) van a resolución nativa. El
`ModelViewer` sí limita (dpr ≤ 2, 1600 px). No se pudo medir: la pantalla de pruebas es de
1366×768.
*Corrección*: ajuste de escala de render o resolución máxima.

**12. CSS que obliga a recomponer en cada frame sobre canvas vivos.** *Código, no medido (necesita
la app completa del editor).*
- `backdrop-blur-md` a pantalla completa (`tools/Multimedia.tsx:370`) y 4 `backdrop-blur-sm` sobre la
  vista previa (`:348-372`).
- `filter: opacity grayscale` en las ventanas inactivas (`windows/WindowsEnvironment.tsx:81-85`).
- `backdrop-blur-xs` sobre el canvas del motor (`engine/renderCore/UI.tsx:172`).
- Animación infinita de `stroke-dashoffset` en el grafo de scripts (`tools/scriptGraph/FlowView.tsx:288`),
  que repinta aunque la ventana esté minimizada.

**13. GPUDevice nuevo al remontar el motor.** *Medido.*
`RenderMisc` es un singleton de módulo (`Canvas.tsx:11`); cada montaje vuelve a llamar a `init` →
`requestDevice` sin destruir el anterior, y `textureCache` sigue apuntando al dispositivo viejo.
Afecta al HMR y a cualquier remontaje.

### Bajos

**14. Reasignación del backbuffer en cada re-render.** *Medido: 2 por `runScript`, 1 por
`forceUpdate`.* `Canvas.componentDidUpdate` (`Canvas.tsx:119-140`) reasigna `canvas.width/height`
sin comparar, y además fuerza `recalculateAll`. No es por frame.
**15. Timestamp queries siempre activas** (`WebGPUCanvas.ts:577-591, 1299-1337`): resolve + copia +
`mapAsync` por frame solo para diagnóstico. *Código.*
**16. `auxCanvas` limpiado por frame** (`RenderEngine.tsx:494`): 60 `clearRect`/s (medido) sobre una
capa 2D vacía. `showFps` (activo en `Test.jsx:31`) no mostró un coste apreciable (medido).
**17. Uniforms reescritos 7 veces por frame sin cambios** (`Canvas.tsx:355-386` →
`WebGPUCanvas.ts:242-296, 638-660`). *Código.*
**18. Swapchain `alphaMode: "premultiplied"`** con clear transparente (`WebGPUCanvas.ts:594-598`): impide
el overlay directo; `"opaque"` es más barato si no hace falta transparencia. *Código.*
**19. Uniform buffers de `DualKawaseBlur` recreados en cada resize** sin `destroy()`
(`DualKawaseBlur.ts:222-223, 288`). *Medido: +28 buffers por resize, que el GC recupera
después.* No es una fuga permanente.
**20. Cargas concurrentes de la misma textura**: `RenList.ids()` devuelve una copia
(`RenList.ts:187`), así que dos `loadTexture` simultáneos suben la misma imagen dos veces y el
`ImageBitmap` sobrante no se cierra. *Código.*
**21. Otros**: `AudioPlayer.tsx:62-77` añade un bucle rAF por cada evento `play`;
`requestAdapter()` sin `powerPreference` (en portátiles híbridos decide el navegador); el presupuesto
de VRAM para modelos es de 1,5 GB (`ModelManager.ts:30`), excesivo para tarjetas de 2 GB;
`fetch(..., {cache:"no-cache"})` revalida y vuelve a decodificar en cada carga.

## Qué funciona bien (medido)

- **Carga y descarga de modelos GLB**: 15 ciclos × 5 modelos vuelven exactamente a la VRAM inicial.
  `unloadModel` destruye los buffers y las texturas `mdl:*`; las cargas en curso se deduplican.
- No se crean pipelines ni bind groups por frame en el camino normal: 0 texturas nuevas por segundo
  en reposo.
- `TextureAnim` cambia de textura sin volver a subirla.

## Orden recomendado de corrección

1. Límite de FPS real (hallazgo 1) y renderizado bajo demanda (2). Juntos, de ~22 % a ~0 % extra en
   reposo.
2. Detener y cancelar los bucles en `resetEngine` y al desmontar (3); destruir o compartir el
   dispositivo de `ModelViewer` (4) y el del remontaje (13).
3. VRAM: cargar texturas por escena con tope de tamaño (5); liberar texturas 2D (6) y los targets de
   post-proceso (7).
4. Texto sin mipmaps y sin re-subidas por carácter (8); umbral de blur (9); MSAA y escala de
   resolución (10, 11).
5. El resto (12-21).

## No medido en esta sesión

- Pantallas HiDPI o 4K (el equipo es de 1366×768): los hallazgos 10, 11 y 18 son por código.
- Efectos CSS del editor completo y la ventana minimizada (12): requieren la app Wails o el editor
  con su backend.
- La minimización del navegador o de la ventana se comportará según el throttling de rAF de Chrome
  y WebView2. Las pruebas desactivaron ese throttling para medir el motor de forma estable.
