import React from "react";
import { RenderEngine } from "./RenderEngine.tsx";
// const canvasType = "2d";
const canvasType = "webgpu";

import RenderMiscCanvas2D from "./RenderMiscCanvas2D.ts";
const RenderDebug = new RenderMiscCanvas2D();
// const RenderMisc = new RenderMiscCanvas2D();
import RenderMiscWebGPU from "./RenderMiscWebGPU.ts";
const RenderMisc = new RenderMiscWebGPU();

type CanvasData = {
  object:Canvas,
  // context:CanvasRenderingContext2D,
  context:GPUCanvasContext,
  resolution:{width:number,height:number,scale:number},
  fps:{promedio:number,delta:number}
}

interface CanvasProps{
  fps?:number;
  scale?:number;
  showFps?: boolean;

  engine:RenderEngine;

  renderGraphics : ( canvasData: CanvasData ) => Array<number>;
  animateGraphics : ( deltaData: {promedio:number,delta:number} ) => void;
  onLoad? : (canvasData: CanvasData) => void;
  onResize? : (canvasData: CanvasData) => void;
  afterEffects?:Function;

  events:Function;

  displayResolution:{
    width:number,
    height:number
  }
}

class Canvas extends React.Component<CanvasProps>{
  id:string;
  mounted:boolean;

  renderEngine:RenderEngine;

  windowHasFocus:boolean;

  targetFps:number;
  fpsCounter:number;
  scale:number;

  //*Render loop: a single pending requestAnimationFrame at any time
  private rafId = 0;
  private nextFrameAt = 0;
  private lastFrameAt = NaN;
  private fpsStats = {since:0, promedio:0, drawn:0, drawnBase:0};

  //*Debug overlay (auxCanvas): the FPS text is only rewritten a few times per second
  private overlayAt = 0;
  private overlayHadShapes = false;
  private overlayRefresh = true;

  resolutionHeight:number;
  resolutionWidth:number;

  element:React.RefObject<HTMLCanvasElement>;
  canvasContext = null;

  stopEngine:boolean;
  engineKilled:boolean;

  onLoad : (canvasData: CanvasData) => void;
  onResize : (canvasData: CanvasData) => void;

  showFps: boolean;
  animatingElapsed: number;
  renderingElapsed: number;
  totalEngineElapsedTime: number;
   

  constructor(props: CanvasProps){
    super(props);

    if(props){
      this.targetFps = (props.fps && props.fps > 0) ? props.fps : 60;
      this.scale = props.scale ?? 1;//suggested scale for animated canvas = 0.55 | static canvas = 1

      this.renderEngine = props.engine;

      this.onLoad = props.onLoad ?? ((canvas:CanvasData)=>{});//Do something after the canvas params have been set
      this.onResize = props.onResize ?? ((canvas:CanvasData)=>{});//Do something after the canvas have been resized

      this.showFps = props.showFps ?? false;
    }


    this.id = "canvas"+performance.now();
    this.mounted = false;

    this.windowHasFocus = true;

    this.fpsCounter = 0;

    this.resolutionHeight = Math.floor(window.innerHeight * this.scale *window.devicePixelRatio);
    this.resolutionWidth = Math.floor(window.innerWidth * this.scale *window.devicePixelRatio); 

    this.element = React.createRef() as React.RefObject<HTMLCanvasElement>;
  
    this.stopEngine = false;
    this.engineKilled = false;

    //*Debug
    this.animatingElapsed = 0;
    this.renderingElapsed = 0;
    this.totalEngineElapsedTime = 0;
  }

  
  componentDidUpdate(){
    if(this.engineKilled) return;
    const canvas = this.element.current;
    if(!canvas) return;
    const { width, height } = this.targetResolution();
    //Assigning width/height reallocates the backbuffer even with the same value: only on a real change
    const resized = canvas.width !== width || canvas.height !== height;
    if(resized){
      this.resolutionHeight = height;
      this.resolutionWidth = width;
      canvas.width = width;
      canvas.height = height;
      RenderMisc.invalidate();
    }
    this.fitToDevicePixels(canvas);
    if(resized){
      //set the reset function
      this.onResize({
        object:this,
        context:this.canvasContext,
        resolution:{width:this.resolutionWidth,height:this.resolutionHeight,scale:this.scale},
        fps:{promedio:0,delta:0}
      });
    }
  }
  componentWillUnmount(){
    this.mounted = false;
    this.stopLoop();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    RenderMisc.destroy();
  }
  //The browser may discard the presented image of a hidden page: draw again when it comes back
  private onVisibilityChange = () => {
    if(!document.hidden) RenderMisc.invalidate();
  }
  componentDidMount(){
    if (!this.mounted) { 
      this.mounted = true;
      const canvas = this.element.current;
      //set resolution
      const { width: resW, height: resH } = this.targetResolution();
      this.resolutionHeight = resH;
      this.resolutionWidth = resW;
      //set dimensions
      if(canvas){
        canvas.width = this.resolutionWidth;
        canvas.height = this.resolutionHeight;
        this.fitToDevicePixels(canvas);
      }

      let self = this;
      // $(window).off("blur");
      // $(window).on("blur", function (e) {
      //   if(self.windowHasFocus){
      //     self.renderEngine.pressedKeys = [];
      //     self.windowHasFocus = false;
      //   }
      // });
      // $(window).off("focus");
      // $(window).on("focus", function (e) {
      //   if(!self.engineKilled && !self.windowHasFocus){
      //     self.windowHasFocus = true;
      //   }
      // });
      //set the every graphic object data
      if(canvas){
        this.canvasContext = canvas.getContext(canvasType);
        RenderMisc.init(this.canvasContext)
        .then((ready)=>{
          if(!ready || !this.mounted) return; //unmounted while the device was being created
          console.log("Canvas loaded", this.canvasContext);
          this.onLoad({
            object:this,
            //I doubt it'll need to request the context again
            context:this.canvasContext,
            resolution:{width:this.resolutionWidth,height:this.resolutionHeight,scale:this.scale},
            fps:{promedio:0,delta:0}}
          );
          //call engine
          document.addEventListener("visibilitychange", this.onVisibilityChange);
          this.startLoop();
        });
      }else{
        console.error("Error on the canvas reference");
      }
    }
  }
  //*1 pixel of the buffer = 1 physical pixel. With a fractional devicePixelRatio (Windows
  //125%/150%) the old buffer, floor(css*dpr), was stretched over a box that measured a fraction
  //more and often started at a fractional physical position (16:9 display centered in the
  //window): the browser resampled the whole frame and the text looked blurry.
  //Buffer size: largest <= the physical size whose css size (size/dpr) the layout stores exactly
  //(it works in 1/64 px units): 1786 px at dpr 1.5 is 1190.666 css, stored as 1190.656 ->
  //1785.98 px on screen (filtered again); 1785 -> 1190 css exactly. Loses at most a few edge px.
  static exactCssSize(physical: number, dpr: number): number {
    for (let size = physical; size > physical - 64 && size > 0; size--) {
      const units = size * 64 / dpr;
      if (Math.abs(units - Math.round(units)) < 1e-6) return size;
    }
    return physical;
  }
  private targetResolution(): { width: number, height: number } {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.floor(this.props.displayResolution.width * this.scale * dpr);
    const height = Math.floor(this.props.displayResolution.height * this.scale * dpr);
    if (this.scale !== 1) return { width, height };
    return { width: Canvas.exactCssSize(width, dpr), height: Canvas.exactCssSize(height, dpr) };
  }
  //*Offset (css px, multiple of 1/64 so the layout keeps it exact) that moves an edge at physical
  //coordinate `physical` onto a whole physical pixel. A transform is not used: Chrome filters
  //transformed canvases even when they land on whole pixels.
  static pixelGridOffset(physical: number, dpr: number): number {
    let best = 0, bestError = Math.abs(physical - Math.round(physical));
    if (bestError < 1e-3) return 0;
    for (let target = Math.floor(physical) - 2; target <= Math.ceil(physical) + 2; target++) {
      const css = Math.round(((target - physical) / dpr) * 64) / 64;
      const landing = physical + css * dpr;
      const error = Math.abs(landing - Math.round(landing));
      if (error < bestError - 1e-6 || (Math.abs(error - bestError) <= 1e-6 && Math.abs(css) < Math.abs(best))) {
        best = css;
        bestError = error;
      }
    }
    return best;
  }
  //The element measures exactly buffer/dpr css px and starts on a whole physical pixel,
  //so the browser presents the buffer 1:1.
  private fitToDevicePixels(canvas: HTMLCanvasElement){
    if (this.scale !== 1) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.style.width = (canvas.width / dpr) + "px";
    canvas.style.height = (canvas.height / dpr) + "px";
    const snap = () => {
      canvas.style.left = "0px";
      canvas.style.top = "0px";
      const rect = canvas.getBoundingClientRect();
      canvas.style.left = Canvas.pixelGridOffset(rect.left * dpr, dpr) + "px";
      canvas.style.top = Canvas.pixelGridOffset(rect.top * dpr, dpr) + "px";
    };
    snap();
    //The parent may still be getting its final size/position this frame (gsap, flex centering)
    requestAnimationFrame(snap);
  }
  resetEngine(){
    this.stopEngine = false;
    this.engineKilled = false;
    const { width: resW, height: resH } = this.targetResolution();
    this.resolutionHeight = resH;
    this.resolutionWidth = resW;
    RenderMisc.invalidate();
    this.startLoop();
  }
  private pushEngineError(processName:string,error: Error){
    const log = ((window as any).__ENGINE_ERRORS ??= []);
    if(log.length < 50){
      log.push({process:processName, message:String(error?.message ?? error), stack:String(error?.stack ?? ""), at:new Date().toISOString()});
    }
  }
  private renderErrorLog(processName:string,error: Error){
    this.pushEngineError(processName, error);
    let errorData: Array<string> = [
      //@ts-ignore
      `Engine Killed due fatal error during ${processName} process in line: ${error.lineNumber}`,
      "-error message:",
      "  "+error,
      "-function executed when the engine crashed:",
      "============================================================================================================================="
    ];

    errorData = errorData.concat(error.stack.toString().split("\n"));
    errorData.push("=============================================================================================================================");

    RenderDebug.canvasWriter(errorData,{x:5,y:15},15,window.debugContext);

    this.stopEngine = true;
    this.engineKilled = true;
    console.error(`Engine Killed due fatal error during ${processName} process`,error);
    debugger;
  }
  //*Starts the loop, replacing the running one (there is never more than one)
  startLoop(){
    this.stopLoop();
    this.nextFrameAt = 0;
    this.lastFrameAt = NaN;
    this.fpsCounter = 0;
    this.fpsStats = {since:performance.now(), promedio:this.targetFps, drawn:0, drawnBase:RenderMisc.framesDrawn};
    this.rafId = requestAnimationFrame(this.tick);
  }
  stopLoop(){
    if(this.rafId !== 0) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }
  private tick = (vsync:number) => {
    this.rafId = 0;
    if(this.stopEngine) return;
    this.rafId = requestAnimationFrame(this.tick);

    //FPS limit. The due time advances by whole intervals, so 24 fps on a 60 Hz display averages 24
    //(not 60/3). The 2% margin keeps "60 fps" from dropping frames on a 60.05 Hz display.
    if(vsync < this.nextFrameAt - 1) return;
    this.nextFrameAt = Math.max(this.nextFrameAt + 1000 / (this.targetFps * 1.02), vsync);

    const now = performance.now();
    const delta = isNaN(this.lastFrameAt) ? 0 : now - this.lastFrameAt;
    this.lastFrameAt = now;

    const stats = this.fpsStats;
    if(now - stats.since > 1000){
      stats.since = now;
      stats.promedio = this.fpsCounter;
      this.fpsCounter = 0;
      stats.drawn = RenderMisc.framesDrawn - stats.drawnBase;
      stats.drawnBase = RenderMisc.framesDrawn;
    }

    if(this.windowHasFocus) this.totalEngineElapsedTime += delta;
    this.runFrame({promedio:stats.promedio, delta:this.windowHasFocus ? delta : 0});
  }
  //*Clears the debug overlay when its content has to change. `shapes`: there are debug shapes to
  //draw this frame (they follow the objects, so they are redrawn every frame).
  beginOverlay(shapes:boolean){
    const now = performance.now();
    this.overlayRefresh = !this.showFps || shapes || this.overlayHadShapes || now - this.overlayAt >= 250;
    this.overlayHadShapes = shapes;
    if(!this.overlayRefresh) return;
    this.overlayAt = now;
    RenderDebug.clearOverlay(window.debugContext);
  }
  // Runs one engine cycle: events, animation and render
  private runFrame(frameFps:{promedio:number,delta:number}) {
    const context = this.canvasContext;

    let checkEvents = (fps:{promedio:number,delta:number}) => {
      try {
        this.props.events();
        animator(fps);
      } catch (error) {//!Kill engine
        this.pushEngineError("events", error);
        this.stopEngine = true;
        this.engineKilled = true;
        console.error("Engine killed due an error in the events logic");
        console.error(error);
      }
    }

    let animator = (fps:{promedio:number,delta:number}) => {
      //*ANIMATE
      try {
        const animateStartAt = performance.now();
        this.props.animateGraphics(fps);
        this.animatingElapsed = performance.now()-animateStartAt;
      } catch (error) {//!KILL ENGINE
        this.renderErrorLog("animating", error);
        return;
      }
      //*RENDER
      try {
        if(this.windowHasFocus){
          const rendStart = performance.now();
          renderer(fps);
          const st = (window as any).__FRAME_STATS;
          if (st) { st.animateMs = this.animatingElapsed; st.rendererMs = performance.now() - rendStart; }
          this.fpsCounter++;
        }
      }
      catch (error) {//!KILL ENGINE
        this.renderErrorLog("rendering", error);
        return;
      }
    }
    let renderer = (fps:{promedio:number,delta:number}) => {
      const [
        orderingTime,
        renderingOrdTime,
        infoAdjudicationTime,
        drawingTime,
        debugTime,
        objectsToRender,
        updateColsTime,
        excludedObjects,
        total
      ] = this.props.renderGraphics({
        object:this,
        context:context,
        resolution:{width:this.resolutionWidth,height:this.resolutionHeight,scale:this.scale},
        fps:fps});

      const cam = this.renderEngine.camera;
      RenderMisc.setWorldRotation(
        cam.position.pitch ?? 0,
        cam.position.yaw ?? 0,
        cam.position.roll ?? 0
      );
      RenderMisc.setWorldCameraPos(cam.origin.x, cam.origin.y);
      //Mismo near que RenderingDimentions (NEAR_PLANE) para oclusion coherente CPU/GPU
      RenderMisc.setDepthRange(Math.max(cam.nearPlane ?? 0.005, 0.0001), cam.maxZ ?? 10000);
      RenderMisc.setGlobalBlur(context as any, cam.globalBlur ?? 0);
      RenderMisc.setGlobalRgbSplit(context as any, cam.globalRgbSplit ?? null);
      RenderMisc.setGlobalAnisotropy(context as any, cam.globalAnisotropy ?? 2);
      RenderMisc.setGlobalLighting(context as any, cam.globalLighting ?? 0);
      RenderMisc.setGlobalLightingParams(context as any, cam.globalLight ?? {});
      RenderMisc.setPointLights(context as any, cam.globalPointLights ?? []);
      RenderMisc.setGlobalToneMapping(context as any, cam.globalToneMapping ?? "none");
      RenderMisc.setGlobalExposure(context as any, cam.globalExposure ?? 1);
      RenderMisc.setGlobalBloom(context as any, cam.globalBloom ?? null);
      RenderMisc.setGlobalAO(context as any, cam.globalAO ?? null);
      //*Ojo de camara en mundo para V = normalize(eye - fragWorld): mismo
      //pivote que RenderingDimentions (perspectiva = ojo, orto = posicion).
      {
        const cx = -cam.position.x + 0.5;
        const cy = -cam.position.y + 0.5;
        const cz = -cam.position.z + 0.56;
        const resW = this.resolutionWidth ?? 0;
        const resH = this.resolutionHeight ?? 0;
        const halfAspect = resW > 0 && resH > 0 ? (resW / resH) / 2 : 0.88889;
        const eyeX = cam.usePerspective ? -cx + halfAspect : cam.position.x;
        const eyeY = cam.usePerspective ? -cy + (cam.origin?.y ?? 0.5) : cam.position.y;
        const eyeZ = cam.usePerspective ? -cz : cam.position.z;
        RenderMisc.setGlobalLightingEye(context as any, eyeX, eyeY, eyeZ);
      }
      //*Grid 3D de ayuda (WebGPU, anclado a mundo): snapshot de cámara por
      //frame para proyectar igual que los objetos. Apagado = no-op.
      RenderMisc.setGridState(context as any, {
        enabled: cam.showGrid ?? false,
        showXZ: (cam as any).showGridXZ !== false,
        showXY: !!(cam as any).showGridXY,
        showYZ: !!(cam as any).showGridYZ,
        size: cam.gridSize ?? 4,
        divisions: cam.gridDivisions ?? 16,
        color: (cam as any).gridColor ?? "#8a93a6",
        opacity: (cam as any).gridOpacity ?? 0.5,
        showAxes: (cam as any).showAxes !== false,
      }, {
        camX: cam.position.x, camY: cam.position.y, camZ: cam.position.z,
        originX: cam.origin?.x ?? 0.5, originY: cam.origin?.y ?? 0.5,
        pitch: cam.position.pitch ?? 0, yaw: cam.position.yaw ?? 0, roll: cam.position.roll ?? 0,
        fov: (cam as any).fov, maxZ: cam.maxZ ?? 10000,
        usePerspective: !!cam.usePerspective,
        width: this.resolutionWidth ?? 0, height: this.resolutionHeight ?? 0,
      });
      RenderMisc.render();
      //*Tiempos de CPU del frame para herramientas/benchmark (ms).
      (window as any).__FRAME_STATS = { cpuTotalMs: total, orderingTime, renderingOrdTime, infoAdjudicationTime, drawingTime };

      if(this.showFps && this.overlayRefresh){
        const mouse = this.renderEngine.mouse;

        const fpsData: Array<string> = [
          "FPS: "+fps.promedio+" (drawn: "+this.fpsStats.drawn+")",
          "Interval: "+fps.delta.toFixed(4),
          "Mouse: x:"+mouse.x.toFixed(2)+" ,y:"+mouse.y.toFixed(2),
          "Res: "+this.resolutionWidth+"x"+this.resolutionHeight,
          "EngTime: "+this.totalEngineElapsedTime.toFixed(2) + "ms",
          "Keys: "+this.renderEngine.inputManager.pressedKeys.join(" "),
          "GPU: "+(total | 0) + "ms" ,
          "CPU: "+(this.animatingElapsed | 0) + "ms" ,
          "cycle:"+(total+this.animatingElapsed | 0) + "ms" ,
          "OrderingTime: "+(orderingTime | 0) + "ms" ,
          "RenderingOrderingTime: "+(renderingOrdTime | 0) + "ms" ,
          "AdjuTime: "+(infoAdjudicationTime | 0) + "ms" ,
          "DrawTime: "+(drawingTime | 0) + "ms" ,
          "DebuTime: "+(debugTime | 0) + "ms" ,
          "",
          "UpdColsT: "+(updateColsTime | 0) + "ms",
          "Objects: "+ objectsToRender,
          "ExcludedObjects: "+ excludedObjects
        ];
        RenderDebug.canvasWriter(fpsData,{x:5,y:15},15,window.debugContext);
      }
    }
    checkEvents(frameFps);
  }
  render(){
    return(
      <canvas 
        id={this.id}
        ref={this.element}
        className="pointer-events-none absolute top-0 left-0">
      </canvas>
    );
  }
}
export {Canvas,CanvasData}