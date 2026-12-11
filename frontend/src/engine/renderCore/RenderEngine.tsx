import React from "react";

import RenderMiscCanvas2D from "./RenderMiscCanvas2D.ts";

// const RenderMisc = new RenderMiscCanvas2D();
import RenderMiscWebGPU from "./RenderMiscWebGPU.ts";
const RenderMisc = RenderMiscWebGPU.getInstance();

const RenderDebug = new RenderMiscCanvas2D();


import { Canvas, CanvasData } from "./Canvas.tsx";

import { Animation } from "../engineComponents/Animation.ts"
import GraphObject from "../engineComponents/GraphObject.ts";
import RenList from "../engineComponents/RenList.ts";
import { KeyboardTrigger, Trigger } from "../engineComponents/Trigger.ts";

import { clipTextLines, decodeBase64Utf8, getStr, lambdaConverter, TextLine } from "../logic/Misc.ts";
import EngTexture from "./EngTexture.ts";
import { TextureAnim } from "../engineComponents/TextureAnim.ts";
import { CodedRoutine } from "../engineComponents/CodedRoutine.ts";
import ModelObject from "../engineComponents/ModelObject.ts";
import ModelManager from "./ModelManager.ts";
import { Chaos } from "../interpretators/ChaosInterpreter.ts";
import { generateCalculationOrder, generateRenderingOrderFromRefs } from "./RenderingOrder.ts";

import noImageTexture from "../resources/no-image.png";

import CollisionLayer, { ObjectRenderingData } from "../engineComponents/CollisionLayer.ts";
import { ExtendedObjects } from "../logic/ExtendedObjects.ts";
import ResourceLoader from "./ResourceLoader.ts";
import PointerCalculation from "./PointerCalculation.tsx";

import gsap from "gsap";
import { displayResolutionCalc, generateObjectsDisplayDimentions, SharedDisplayCalcs } from "./RenderingDimentions.ts";
import UI from "./UI.tsx";
import Actor from "../engineComponents/Actor.ts";
import { CameraData } from "./RenderEngine.d.tsx";
import { toast } from "../../tools/components/dialogs/dialogs.tsx";
import { Dictionary } from "../../global.ts";
import { RequestFile } from "../../backend.ts";
import StageMark from "../engineComponents/StageMark.ts";
import DialogManager from "../logic/DialogManager.ts";

//Keys typed into an input/textarea (editor panels) must not drive the game
function isTypingTarget(target: EventTarget | null): boolean {
  if(!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName == "INPUT" || target.tagName == "TEXTAREA" || target.tagName == "SELECT";
}

interface RenderEngineProps {
  aspectRatio?: string;
  showFps?: boolean;
  /** FPS limit (default 60) */
  fps?: number;
  developmentDeviceHeight?: number;
  avoidResizeBlackout?: boolean;
  setEngine?: (engine: RenderEngine,ExtendedObjects?:ExtendedObjects) => void;
}

interface RenderEngineState {
  engineDisplayRes: { width: number; height: number };
  isReady: boolean;
}

export class RenderEngine extends React.Component<RenderEngineProps, RenderEngineState>{
  id: string;
  aspectRatio: string;
  showFps: boolean;
  resizeTimeout: number;
  firstResizeTimeout = 0;
  mounted: boolean;
  canvasRef: CanvasData;
  renderMisc = RenderMisc;
  engineTime: number;
  engineSpeed: number;
  stopEngine: boolean;
  actualSceneId: string;
  chaosInstance: Chaos;
  uiInstance: UI;
  constructors: {
    graphObject: typeof GraphObject;
    animation: typeof Animation;
    textureAnim: typeof TextureAnim;
    trigger: typeof Trigger;
    keyboardTrigger: typeof KeyboardTrigger;
    codedRoutine: typeof CodedRoutine;
    actor: typeof Actor;
    stageMark: typeof StageMark;
    modelObject: typeof ModelObject;
  };
  //*Runtime information
  gameVars: Record<string, any>;
  graphArray: RenList<GraphObject>;
  anims: RenList<Animation>;
  triggers: RenList<Trigger>;
  
  actors:RenList<Actor>;
  stageMarks: RenList<StageMark>;
  
  //*Collisions stuff
  collisionLayer: CollisionLayer;
  //*Keyboard Triggers stuff
  inputManager: InputManager;
  //*Code-To-Run stuff
  codedRoutines: RenList<CodedRoutine>;
  routines: Array<Function>;
  routineNumber: number;
  resume: boolean;
  //*Dialog struff
  dialogManager: DialogManager;
  
  //*ScriptNode stuff
  nodes: Dictionary<string>;
  scenicPositions: RenList<any>;
  //*Rendering stuff
  developmentDeviceHeight: number;
  camera: CameraData;
  calculationOrder: Array<GraphObject>;
  dimentionsPack: Set<string>;
  renderingOrderById: Array<string>;
  renderingOrderRefs: Array<GraphObject>;
  
   mouse: { x: number; y: number; origin: any };
   worldRotationQuat: [number, number, number, number];
   //*Angulos Euler continuos (marco mundo, parametrizacion yaw-primero R = Rx * Ry):
   //worldYaw con wrap [-PI,PI], worldPitch libre 360 (sin fold). Son la fuente de
   //verdad; worldRotationQuat se reconstruye desde ellos (nunca al reves).
   worldYaw: number;
   worldPitch: number;
   private lastPublishedYaw: number;
   private lastPublishedPitch: number;
  //*Debug stuff
  noRenderedItemsCount: number;
  drawObjectLimits: boolean;
  drawCollisionsMatrix: boolean;
  drawTriggers: boolean;
  objectsToDebug: Set<string>;
  
  lambdaConverter: Function;
  getStr: Function;

  textureManager: TextureManager;

  audioManager: AudioManager;

  modelManager: ModelManager;
  
  displayObserver: ResizeObserver;
  
  private static instance: RenderEngine;
  
  static getInstance(){
    return RenderEngine.instance;
  }
  
  constructor(props: RenderEngineProps){
    super(props);
    //@ts-ignore
    window.engineRef = this;

    RenderEngine.instance = this;

    new SharedDisplayCalcs();

    this.id = "rengine" + String(window.performance.now()).replaceAll(".","");
    if(props){
      this.aspectRatio = props.aspectRatio ?? "16:9";
      this.showFps = props.showFps ?? false;
      this.developmentDeviceHeight = props.developmentDeviceHeight ?? window.screen.height*window.devicePixelRatio;
    }
    this.state = {
      engineDisplayRes: { width: 0, height: 0 },
      isReady: false
    };
    this.resizeTimeout = 0;
    this.mounted = false; //internal check

    this.actualSceneId = "";//Guardar esto

    this.constructors = {
      graphObject : GraphObject,
      animation : Animation,
      textureAnim : TextureAnim,
      trigger: Trigger,
      keyboardTrigger : KeyboardTrigger,
      codedRoutine : CodedRoutine,
      actor : Actor,
      stageMark : StageMark,
      modelObject : ModelObject
    }
    this.gameVars = {};//Y guardar esto tambien

    //*Texture Fallback
    this.textureManager = new TextureManager();
    this.audioManager = new AudioManager();
    this.modelManager = new ModelManager();

    //MOUSE
    this.mouse = {x:0,y:0,origin:null};
    this.worldRotationQuat = [0, 0, 0, 1];
    this.worldYaw = 0;
    this.worldPitch = 0;
    this.lastPublishedYaw = 0;
    this.lastPublishedPitch = 0;

    //Debug values
    this.noRenderedItemsCount = 0;

    this.drawObjectLimits = true;
    this.drawCollisionsMatrix = false;
    this.drawTriggers = false;

    this.lambdaConverter = lambdaConverter;
    this.getStr = getStr;

    //ScriptNode Stuff
    this.actors = new RenList();
    this.scenicPositions = new RenList();

    this.inputManager = new InputManager();

    this.dialogManager = new DialogManager();
    console.warn("Cleaning");
    this.dataCleaner();
  }
  
  componentDidMount(){
    window.debugContext = (document.getElementById("auxCanvas") as HTMLCanvasElement).getContext("2d") ?? null;
    RenderEngine.instance = this;
    if (!this.mounted) {
      this.uiInstance = UI.getInstance();
      this.mounted = true;
      //* ASPECT RATIO
      this.firstResizeTimeout = window.setTimeout(() => {
        this.displayResolutionCalc();
      }, 200);

      this.displayObserver = new ResizeObserver(() => {
        if(!("avoidResizeBlackout" in this.props)){
          gsap.to(document.getElementById("engineDisplay"+this.id), { opacity: 0, duration: 0 });
        }
        clearTimeout(this.resizeTimeout);
        this.resizeTimeout = window.setTimeout(
          () => {
            try {
              this.displayResolutionCalc();
            } catch (error) {
              this.displayObserver.disconnect();
            }

            if(!("avoidResizeBlackout" in this.props)){
              gsap.to(document.getElementById("engineDisplay"+this.id), { opacity: 1, duration: 0 });
            }
          }, 800);
      });

      this.displayObserver.observe(document.getElementById("display"+this.id) as Element)
    }
  }
  componentWillUnmount(){
    this.mounted = false;
    clearTimeout(this.resizeTimeout);
    clearTimeout(this.firstResizeTimeout);
    this.displayObserver?.disconnect();
    this.inputManager.destroy();
  }
  entryPoint(){
    this.loadScript(window.projectRoute + "main.txt");
  }
  loadScript(scriptRoute:string,sceneId = "gameEntrypoint"){
    this.dataCleaner();
    this.chaosInstance = new Chaos(); 
    //@ts-ignore
    window.h = this.chaosInstance;
    
    RequestFile(scriptRoute)
      .then(res => decodeBase64Utf8(res))
      //Returned so that interpretation errors also reach the catch below
      .then((scriptFile:string)=> this.chaosInstance.kreator(scriptFile))
      .then(()=>{
        this.runScript(sceneId);
      })
      .catch(err=>{ 
        console.error(err);
        console.warn("Running engine without main script");
        this.setState({ isReady: true });
      })
  }
  refreshChaosAndRunScene(sceneId:string){
    this.chaosInstance.wipeData();
    this.chaosInstance.listScripts().then(_=>{
      this.chaosInstance.loadScripts(false).then(_=>{
          this.runScript(sceneId);
      });
    });
  }
  runScript(sceneId:string,nodeId:string = ""){
    this.dataCleaner();
    try {
      if(Object.keys(this.chaosInstance.scenes).length == 0){
        console.error("Script is empty");
      }else{
        const commands = this.chaosInstance.scenes[sceneId].main;
        this.nodes = this.chaosInstance.scenes[sceneId].nodes;
        if(nodeId != ""){
          this.runNode(nodeId);
          return;
        }
        const commandsF = new Function ("engine","ExtendedObjects",commands);
        commandsF(this,ExtendedObjects);
      }
      this.setState({ isReady: true });
    } catch (error) {
      toast({ tone: "error", title: "Error al ejecutar el script", message: `${String(error?.message ?? error).slice(0, 200)}
Revisa la consola.`, timeout: 4000 });
      console.warn(this.chaosInstance.scenes);
      console.error(error.message);
      console.error(error.stack);
      throw error;
    }
  }
  runNode(nodeId: string){
    const routineNumber = this.routineNumber;
    const prevRoutines = this.routines.slice(0,routineNumber+1);
    const nextRoutines = this.routines.slice(routineNumber+1);

    this.routines = prevRoutines;
    const commandsF = new Function ("engine", "ExtendedObjects", this.nodes[nodeId]);
    commandsF(this,ExtendedObjects);
    this.routines = this.routines.concat(nextRoutines);
  }

  private displayResolutionCalc(aspectRatio:string = this.aspectRatio) {
    const w = document.getElementById("display"+this.id) as HTMLElement;
    const engDisplay = document.getElementById("engineDisplay"+this.id) as HTMLElement;

    const engineDisplayRes = displayResolutionCalc(aspectRatio,w);

    window.debugContext.canvas.width = engineDisplayRes.width;
    window.debugContext.canvas.height = engineDisplayRes.height;

    gsap.to(engDisplay, 
      { 
        duration: 0,
        width : engineDisplayRes.width + "px", 
        height : engineDisplayRes.height + "px"
      } 
    );

    this.setState({ engineDisplayRes });
  }

  getObject(id: string): GraphObject{
    return this.graphArray.fastGet(id);
  }

  componentDidCatch(error,info){
    console.error("RenderEngine several crash!!");
    console.warn(error);
    console.log(info);
  }
  private dataCleaner(){
    //reset values
    this.engineTime = 0;
    this.engineSpeed = 1;
    this.stopEngine = false; //Stop engine time

    this.graphArray = new RenList();//array de objetos, un objeto para cada imagen en pantalla
    this.anims = new RenList();
    this.triggers = new RenList();
    this.stageMarks = new RenList();
    //Actors point to GraphObjects of graphArray (body/emotions): they belong to the scene too.
    //Kept across scenes, an actor re-created with the same id was refused and the old one
    //animated objects that no longer exist (engine killed on "arrives").
    this.actors = new RenList();

    this.collisionLayer = new CollisionLayer();

    this.inputManager.cleaner();

    //Rendering-related stuff
    const handler = {
      get(target, prop:string) {
        return target[prop];
      },
      set(target, prop:string, value:any) {
        target[prop] = value;
        //globalBlur/globalRgbSplit/globalAnisotropy/globalLighting/globalLight/globalPointLights/globalToneMapping/globalExposure/globalBloom/globalAO/showGrid/showGridXZ/showGridXY/showGridYZ/gridSize/gridDivisions/gridColor/gridOpacity/showAxes son muestreo/visual: no invalidan el layout/colisiones (evita re-calc completo cada frame animado)
        if(prop != "globalBlur" && prop != "globalRgbSplit" && prop != "globalAnisotropy" && prop != "globalLighting" && prop != "globalLight" && prop != "globalPointLights"
          && prop != "globalToneMapping" && prop != "globalExposure" && prop != "globalBloom" && prop != "globalAO"
          && prop != "showGrid" && prop != "showGridXZ" && prop != "showGridXY" && prop != "showGridYZ" && prop != "gridSize" && prop != "gridDivisions" && prop != "gridColor" && prop != "gridOpacity" && prop != "showAxes")
          SharedDisplayCalcs.getInstance().recalculateAll = true;
        return true;
      }
    };

    const canvas = this.canvasRef;
    
    this.camera = new Proxy({
      id:"engineCamera",
      maxZ:10000,
      nearPlane:0.005,
      origin:new Proxy({x:.5,y:.5},handler),
      position:new Proxy({
        x:.5,
        y:.5,
        z:0,
        angle: canvas ? canvas.resolution.height/(this.camera.maxZ*canvas.resolution.width) : 0,
        pitch:0,
        yaw:0,
        roll:0}, handler),
      usePerspective:false,
      globalBlur:0,
      globalAnisotropy:2,
      globalLighting:0,
      globalLight:{ azim: 0.6, elev: 0.8, ambient: 0.35, shininess: 32, specStrength: 0.5, intensity: 1 },
      globalToneMapping:"none",
      globalExposure:1,
      globalBloom:{ enabled: false, threshold: 1, intensity: 0.6, radius: 4 },
      globalAO:{ enabled: false, radius: 0.05, intensity: 1, bias: 0.02, power: 1.5, debug: false },
      globalPointLights:[],
      //rgb split en reposo con defaults en ceros (un null aqui rompe el flatten
      //de ExtendedObjects al animar la camara: Object.keys(null) lanza)
      globalRgbSplit:{ channels: {}, maxMag: 0 },
      //grid 3D de ayuda: solo visual, apagado por defecto
      showGrid:false,
      showGridXZ:true,
      showGridXY:false,
      showGridYZ:false,
      gridSize:4,
      gridDivisions:16,
      gridColor:"#8a93a6",
      gridOpacity:0.5,
      showAxes:true
    }, handler);

    //La camara se recrea a identidad: el acumulador de rotacion debe reiniciarse
    //tambien (si no, el proximo drag con rueda haria snap a la orientacion vieja).
    this.worldRotationQuat = [0, 0, 0, 1];
    this.worldYaw = 0;
    this.worldPitch = 0;
    this.lastPublishedYaw = 0;
    this.lastPublishedPitch = 0;
    this.inputManager.resetMouseState();
    
    this.calculationOrder = [];

    this.dimentionsPack = new Set();
    this.renderingOrderById = [];
    this.renderingOrderRefs = [];

    this.objectsToDebug = new Set();//id of the object
 
    this.codedRoutines = new RenList();
    this.routines = new Array();
    this.routineNumber = -1;
    this.resume = true;
    //Dialogs
    this.dialogManager.cleaner();
    //ScriptNode stuff
    this.nodes = {};
  }
  renderScene(){
    return(
      <Canvas 
      displayResolution={this.state.engineDisplayRes}
      scale={1} 
      fps={this.props.fps}
      showFps={this.showFps}
      engine={this}
      renderGraphics={(canvas)=>{
        this.canvasRef = canvas;
        const startOrdA = performance.now();
        //TODO: Only recalculate order if some object have changed its parent
        this.calculationOrder = generateCalculationOrder(this.graphArray);
        
        const orderingTime = performance.now() - startOrdA;

        const renderingOrdA = performance.now();
        const dimentionsPack = generateObjectsDisplayDimentions(this.graphArray, this.calculationOrder, canvas.resolution, this.camera);

        this.dimentionsPack = dimentionsPack;

        let dimentionsObject:Dictionary<ObjectRenderingData> = {};
        const visibleRefs = SharedDisplayCalcs.getInstance().visibleRefs;
        for (let i = 0; i < visibleRefs.length; i++) {
          const ref = visibleRefs[i];
          //*Modelos 3D fuera de colisiones (decision D4): su bbox 2D es solo
          //aproximada y los triggers usan coordenadas de pantalla de sprites.
          if ((ref as any)._model != null) continue;
          dimentionsObject[ref.id] = ref.dimentionsPack;
        }

        this.renderingOrderById = generateRenderingOrderFromRefs(visibleRefs);
        this.renderingOrderRefs = visibleRefs;


        const renderingOrdTime = performance.now()-renderingOrdA;

        const resolution = canvas.resolution;

        RenderMisc.clearCanvas(canvas.context);
        canvas.object.beginOverlay(this.drawCollisionsMatrix || this.drawTriggers
          || (this.drawObjectLimits && this.objectsToDebug.size > 0));

        this.noRenderedItemsCount = 0;

        let infoAdjudicationTime = 0;
        let drawingTime = 0;
        let debugTime = 0;

        const availableIdsToRender = this.renderingOrderById;

        const objectsToRender = availableIdsToRender.length;

        let excludedIds:Dictionary<boolean> = {};

        const drawLoopPre = performance.now();
        const textureManager = this.textureManager;
        for (let index = 0; index < objectsToRender; index++) {
          const gObjectProxy = this.renderingOrderRefs[index];
          const gObject: any = (gObjectProxy as any)._rawSelf ?? gObjectProxy;

          const renderingData = gObject.dimentionsPack;

          const modelId: string | null = (gObject as any)._model ?? null;
          const texRef = modelId ? null : renderingData.solvedTexture ?? ( gObject._textureName ? textureManager.getTexture(gObject._textureName,this.engineTime) : null ); //Null works as false / not assigned
          //fitContent texts already carry their layout; only resolve the string when needed
          const strRef = (gObject._text == null || renderingData.text.value) ? null : getStr(gObject._text);

          if(gObject._opacity == 0){
            this.noRenderedItemsCount++;
            excludedIds[gObject._id] = true;
          }else{
              //*part one: global alpha
              //TODO: RenderMisc refactor
              if(gObject._opacity != 1)
                RenderMisc.setOpacity(canvas.context, gObject._opacity);
              let texts: Array<TextLine> = [];
              //Whether the object has text at all, even if none of it is revealed yet (box stays visible)
              let hasText = false;
              if(renderingData.text.value || strRef){
                const fontSize = renderingData.text.fontSize;
                //Layout is measured on the 2D context; the active renderer draws it
                RenderDebug.setFont(fontSize, gObject._font, window.debugContext);
                RenderMisc.setFont(fontSize, gObject._font, canvas.context);

                if(renderingData.text?.value){
                  texts = renderingData.text.value;
                }else{
                  texts = RenderDebug.wrapText(
                    strRef as string,
                    renderingData,
                    gObject._center,
                    gObject._verticalCenter,
                    window.debugContext);
                }
                hasText = texts.length > 0;
                //Typewriter: the layout is the complete text, only the revealed chars are drawn
                if(gObject._visibleChars != null && texts.length > 0){
                  texts = clipTextLines(texts, strRef ?? getStr(gObject._text), gObject._visibleChars);
                }
              }

              if(gObject.filterString != "none")
                RenderMisc.setFilter(canvas.context, gObject.filterString);//if the element to render have filtering values != of the previous element

              if(modelId){
                const meshPpu = renderingData.meshPpu ?? 0;
                if(meshPpu > 0)
                  RenderMisc.drawMesh(modelId, meshPpu, renderingData, canvas.context);
              }else if(texRef){
                if(gObject._repeatPattern){
                  RenderMisc.drawPattern(
                    texRef,
                    renderingData,
                    canvas.resolution.width,
                    canvas.resolution.height,
                    gObject._repeat,
                    canvas.context);
                }else{
                  RenderMisc.drawImage(
                    texRef,
                    renderingData,
                    canvas.context);
                }
              }

              if(renderingData.text.value || hasText){
                if(gObject._boxColor != "transparent")
                  RenderMisc.drawRectangle(renderingData, gObject._boxColor, canvas.context);
                //Queued right after its box: same depth and draw order, opacity/filter
                //come from the setOpacity/setFilter state set above
                RenderMisc.drawText(
                  renderingData,
                  texts,
                  gObject._color,
                  gObject._boxColor,
                  canvas.context);
              }

              //*part four: anullate globalalpha and filters
              if(gObject.filterString != "none")
                RenderMisc.setFilter(canvas.context, "none");
              if(gObject._opacity != 1)
                RenderMisc.setOpacity(canvas.context, 1);
          }

          //*DEBUG INFO
          if(this.objectsToDebug.has(gObject._id)){
            //*part five: draw object info
            if(this.drawObjectLimits){
              RenderDebug.drawObjectLimits(window.debugContext, renderingData, resolution, this.camera.position.z);
            }
          }
          if(this.drawCollisionsMatrix){
            RenderDebug.drawCollisionBox(window.debugContext, renderingData);
          }
          //* DRAW TRIGGERS
          if(this.drawTriggers){
            if(this.triggers.objects.filter(e => e.enabled).map(e=>e.relatedTo).indexOf(gObject._id) != -1){
              RenderDebug.drawTrigger(window.debugContext, renderingData);
            }
          }
        }
        drawingTime += performance.now()-drawLoopPre;
        //* DRAW COLLISION LAYER
        if(this.drawCollisionsMatrix){
          RenderDebug.drawCollisionsMatrix(window.debugContext, resolution);
        }

        let updatingColsTime = performance.now();
        this.collisionLayer.update(dimentionsObject,resolution.width,resolution.height,excludedIds);
        updatingColsTime = performance.now()-updatingColsTime;

        return [orderingTime,
                renderingOrdTime,
                infoAdjudicationTime,
                drawingTime,
                debugTime,
                objectsToRender,
                updatingColsTime,
                this.noRenderedItemsCount,
                performance.now()-startOrdA];
      }} 
      onLoad={(canvas)=>{
        this.canvasRef = canvas;
        //calc the perspective angle
        this.camera.position.angle = canvas.resolution.height/(this.camera.maxZ*canvas.resolution.width);
        //disable image smoothing

        //*LOAD GAME
        this.entryPoint();
        //*Cargar funcion externa
        this.setEngine();
      }}
      onResize={(canvas)=>{
        this.canvasRef = canvas;
        //calc the perspective angle
        this.camera.position.angle = canvas.resolution.height/(this.camera.maxZ*canvas.resolution.width);
        //disable image smoothing

        //prevents reescaling glitches
        SharedDisplayCalcs.getInstance().recalculateAll = true;
      }}
      events={()=>{this.inputManager.update(this)}}
      animateGraphics={(fps)=>{
        this.engineTime += (fps.delta * (this.stopEngine ? 0 : this.engineSpeed));
        for (let index = 0; index < this.anims.objects.length; index++) {
          const anim = this.anims.objects[index];
          if(anim.relatedTo != null){
            anim.updateState(this.engineTime,this);
          }
        }
        //Before the routines: an advance that closes the box resumes the script this same frame
        this.dialogManager.update(this, fps.delta);
        if(this.resume){
          if((this.routineNumber+1)<this.routines.length){
            this.routineNumber++;
            this.routines[this.routineNumber](this);
          }
        }
        this.codedRoutines.objects.forEach(element => {
          element.run(this);
        });
      }}
      />
    );
  }
  setEngine(){
    if(this.props.setEngine){
      const numberOfArguments = this.props.setEngine.length;
      if(numberOfArguments == 1){
        this.props.setEngine(this);
      }else if(numberOfArguments == 2){
        this.props.setEngine(this,ExtendedObjects);
      }
    }
  }

  private quatFromAxisAngle(axis: [number,number,number], angle: number): [number,number,number,number] {
    const half = angle * 0.5;
    const s = Math.sin(half);
    return [axis[0]*s, axis[1]*s, axis[2]*s, Math.cos(half)];
  }

  private quatMultiply(a: [number,number,number,number], b: [number,number,number,number]): [number,number,number,number] {
    return [
      a[3]*b[0] + a[0]*b[3] + a[1]*b[2] - a[2]*b[1],
      a[3]*b[1] - a[0]*b[2] + a[1]*b[3] + a[2]*b[0],
      a[3]*b[2] + a[0]*b[1] - a[1]*b[0] + a[2]*b[3],
      a[3]*b[3] - a[0]*b[0] - a[1]*b[1] - a[2]*b[2]
    ];
  }

  private quatNormalize(q: [number,number,number,number]): [number,number,number,number] {
    const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0]/len, q[1]/len, q[2]/len, q[3]/len];
  }

  private wrapPiAngle(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  private quatToEuler(q: [number,number,number,number]): {pitch:number, yaw:number, roll:number} {
    //Extraccion YXZ consistente con rotate3DJS (R = Rz * Rx * Ry):
    //  sinp = R21, yaw = atan2(-R20, R22), roll = atan2(-R01, R11).
    const nq = this.quatNormalize(q);
    const [x, y, z, w] = nq;
    const sinp = 2*(w*x + y*z);
    const clamped = Math.max(-1, Math.min(1, sinp));
    const pitch = Math.asin(clamped);
    let yaw: number, roll: number;
    if (Math.abs(sinp) >= 0.999999) {
      //Gimbal (pitch ~= +-90deg): yaw y roll quedan acoplados (solo su suma/
      //diferencia es observable). Fijar roll = 0 y resolver yaw = atan2(R02, R00).
      const r02 = 2*(x*z + w*y);
      const r00 = 1 - 2*(y*y + z*z);
      yaw = Math.atan2(r02, r00);
      roll = 0;
    } else {
      const siny = 2*(w*y - x*z);
      const cosy = 1 - 2*(x*x + y*y);
      const sinr = 2*(w*z - x*y);
      const cosr = 1 - 2*(x*x + z*z);
      yaw = Math.atan2(siny, cosy);
      roll = Math.atan2(sinr, cosr);
    }
    return { pitch, yaw, roll };
  }

  //Reconstruye el quat mundo desde angulos continuos (yaw-primero: q = qx * qy).
  //Es la UNICA via de escritura del acumulador: nunca se integra por premultiplicado
  //de deltas (eso generaba roll fantasma y deriva al proyectar a roll=0).
  private eulerToWorldQuat(yaw: number, pitch: number): [number,number,number,number] {
    const yawQuat = this.quatFromAxisAngle([0, 1, 0], yaw);
    const pitchQuat = this.quatFromAxisAngle([1, 0, 0], pitch);
    return this.quatNormalize(this.quatMultiply(pitchQuat, yawQuat));
  }

  //Escala de sensibilidad por ancho de display (misma velocidad angular a
  //distinta resolucion). 1.0 si no hay canvas/state (tests).
  private getRotationSensitivityScale(): number {
    const base = this.inputManager?.rotationScaleBaseWidth ?? 1280;
    const cssW = (this.state as any)?.engineDisplayRes?.width;
    if (typeof cssW === "number" && cssW > 0) return base / cssW;
    const bufW = (this.canvasRef as any)?.resolution?.width;
    if (typeof bufW === "number" && bufW > 0) {
      const dpr = (window as any)?.devicePixelRatio || 1;
      return base / (bufW / dpr);
    }
    return 1;
  }

  private syncWorldAnglesFromCamera() {
    const cam = this.camera?.position;
    if (!cam) return;
    const cy = cam.yaw ?? 0;
    const cp = cam.pitch ?? 0;
    if (Math.abs(cy - this.lastPublishedYaw) > 1e-12 || Math.abs(cp - this.lastPublishedPitch) > 1e-12) {
      this.worldYaw = this.wrapPiAngle(cy);
      this.worldPitch = cp;
      this.worldRotationQuat = this.eulerToWorldQuat(this.worldYaw, this.worldPitch);
      this.lastPublishedYaw = this.worldYaw;
      this.lastPublishedPitch = this.worldPitch;
    }
  }

  resetWorldRotation() {
    this.worldRotationQuat = [0, 0, 0, 1];
    this.worldYaw = 0;
    this.worldPitch = 0;
    this.lastPublishedYaw = 0;
    this.lastPublishedPitch = 0;
    if (this.camera?.position) {
      this.camera.position.pitch = 0;
      this.camera.position.yaw = 0;
      this.camera.position.roll = 0;
    }
  }

  applyWorldRotationFromMouse(deltaX: number, deltaY: number) {
    //FPS libre 360: yaw con wrap [-PI,PI], pitch sin clamp (loopings permitidos).
    //Yaw: -dx; pitch invertido: +dy (arrastrar abajo = bajar mirada).
    this.syncWorldAnglesFromCamera();
    const baseSens = this.inputManager?.rotationSensitivity ?? 0.005;
    const s = baseSens * this.getRotationSensitivityScale();
    this.worldYaw = this.wrapPiAngle(this.worldYaw - deltaX * s);
    this.worldPitch = this.worldPitch + deltaY * s;
    this.worldRotationQuat = this.eulerToWorldQuat(this.worldYaw, this.worldPitch);
    this.camera.position.pitch = this.worldPitch;
    this.camera.position.yaw = this.worldYaw;
    this.camera.position.roll = 0;
    this.lastPublishedYaw = this.worldYaw;
    this.lastPublishedPitch = this.worldPitch;
  }

  render(){
    return(
      <div className="relative w-full h-full mx-auto my-auto" id={'display'+this.id}>
        <div className="bg-black absolute w-full h-full flex">
          <div className="relative w-full h-full mx-auto my-auto" id={'engineDisplay'+this.id}>
            <div className="absolute w-full h-full bg-linear-to-b from-gray-900 to-gray-700 ">
              {this.renderScene()}
              <PointerCalculation/>
              <UI/>
            </div>
              <canvas
                width={1279}
                height={705}
                id="auxCanvas"
                className="absolute w-full h-full pointer-events-none"
              />
          </div>
        </div>
      </div>
    );
  }
}

class TextureManager{
  texturesList: RenList<EngTexture>
  textureAnims: RenList<TextureAnim>

  noImageTexture: EngTexture;

  constructor(){
    this.texturesList = new RenList();
    this.textureAnims = new RenList();
    this.setFallbackTexture()
  }

  cleaner(){
    this.texturesList = new RenList();
  }


  private setFallbackTexture(){
    const fallbackImage = new Image();
    fallbackImage.crossOrigin = "Anonymous";
    fallbackImage.src = noImageTexture;
    fallbackImage.addEventListener('load',()=>{
      (new EngTexture())
        .instanceIt(fallbackImage,"engineNoImageTexture")
        .then((shader)=>{
          this.noImageTexture = shader;
        })
    });
  }

  loadTexture(indexPath:string, textureId=""){
    return new Promise((resolve, reject)=>{
      ResourceLoader.loadTexture(indexPath,textureId,this.texturesList.ids())
        .then(shaderList => {
          (shaderList as Array<any>).forEach(shaderExtructure => {
            this.texturesList.push(shaderExtructure)
          });
          resolve(null);
        })
        .catch(reject);
    });
  }

  isATextureAnim(id:string):boolean{
    return this.textureAnims.exist(id);
  }

  getTexture(id: string, engineTime?: number):EngTexture{
    if(this.textureAnims.exist(id)){
      id = this.textureAnims.get(id).getTexture(engineTime || 0);
    }
    if(id){
      return this.texturesList.get(id) ?? this.noImageTexture;
    }else{
      return this.noImageTexture;
    }
  }

  getSolvedTexture(id: string):EngTexture{
    if(id) return this.texturesList.get(id);
    return this.noImageTexture;
  }
}

class AudioManager {
  soundsList: RenList<any>;
 
  constructor() {
    this.soundsList = new RenList();
  }
 
  play(songId: string): void {
    this.soundsList.get(songId)?.sound?.play();
  }
 
  loadSound(indexPath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      ResourceLoader.loadSound(indexPath)
        .then((soundList) => {
          (soundList as Array<any>).forEach((soundEntry) => {
            this.soundsList.push(soundEntry);
          });
          resolve();
        })
        .catch(reject);
    });
  }
}

export class InputManager{
  //*Keyboard Triggers stuff
  keyboardTriggers: RenList<KeyboardTrigger>;
  pressedKeys: string[];

  private boundKeydown: (e: KeyboardEvent) => void;
  private boundKeyup: (e: KeyboardEvent) => void;

  //*Mouse rotation stuff (rueda pulsada = mirar alrededor, FPS libre 360)
  rotationSensitivity: number = 0.005; //rad por px a 1280px de ancho (ver rotationScaleBaseWidth)
  rotationScaleBaseWidth: number = 1280;
  //*Vuelo con rueda pulsada (WASD + Shift/Space). Unidades mundo por segundo.
  moveSpeed: number = 0.5;
  private lastMoveAt: number = NaN;
  private mouseState = {
    middleButton: false,
    lastX: 0, lastY: 0,
    deltaX: 0, deltaY: 0,
  };
  private boundMousedown: (e: MouseEvent) => void;
  private boundMouseup: (e: MouseEvent) => void;
  private boundMousemove: (e: MouseEvent) => void;
  private boundAuxclick: (e: MouseEvent) => void;
  private boundBlur: () => void;

  constructor(){
    this.boundKeydown = this.onKeydown.bind(this);
    this.boundKeyup = this.onKeyup.bind(this);
    this.boundMousedown = this.onMousedown.bind(this);
    this.boundMouseup = this.onMouseup.bind(this);
    this.boundMousemove = this.onMousemove.bind(this);
    this.boundAuxclick = this.onAuxclick.bind(this);
    this.boundBlur = this.onBlurReset.bind(this);

    this.bind();
  }

  cleaner(){
    this.keyboardTriggers = new RenList();
    this.pressedKeys = [];
    this.resetMouseState();
  }

  onKeydown (e:KeyboardEvent){
    const keyCode = e.code;
    //Espacio con rueda pulsada = subir: evitar scroll del navegador.
    if(keyCode === "Space" && this.mouseState.middleButton){
      e.preventDefault();
    }
    const engine = RenderEngine.getInstance();
    if(this.pressedKeys.indexOf(keyCode) == -1){
      this.pressedKeys.push(keyCode);
      this.dialogAdvanceByKey(engine, e);
      const mix = this.pressedKeys.join(" ");
      if(this.keyboardTriggers.exist(mix)){
        // @ts-ignore
        this.keyboardTriggers.get(mix).check(engine,"onPress");
      }
      if(this.pressedKeys.length > 1){//Si hay mas de una tecla oprimiendose, comprobar la ultima tecla
        if(this.keyboardTriggers.exist(keyCode)){
          // @ts-ignore
          this.keyboardTriggers.get(keyCode).check(engine,"onPress");
        }
      }
    }
  }

  onKeyup(e:KeyboardEvent){
    const keyCode = e.code;
    const engine = RenderEngine.getInstance();
    const mix = this.pressedKeys.join(" ");
    //indexOf == -1 (key pressed before the focus came) must not remove the last pressed key
    const pressedIndex = this.pressedKeys.indexOf(keyCode);
    if(pressedIndex != -1) this.pressedKeys.splice(pressedIndex,1);
    if(this.keyboardTriggers.exist(mix)){
      // @ts-ignore
      this.keyboardTriggers.get(mix).check(engine,"onRelease");
    }
    if(this.pressedKeys.length > 0){//Si habia mas de una tecla oprimiendose, comprobar la tecla que se soltó
      if(this.keyboardTriggers.exist(keyCode)){
        // @ts-ignore
        this.keyboardTriggers.get(keyCode).check(engine,"onRelease");
      }
    } 
  }

  onMousedown(e: MouseEvent){
    if(e.button === 1){
      this.mouseState.middleButton = true;
      this.mouseState.lastX = e.clientX;
      this.mouseState.lastY = e.clientY;
      //Evita el autoscroll del navegador con boton central.
      e.preventDefault();
    }
  }

  onMouseup(e: MouseEvent){
    if(e.button === 1) this.resetMouseState();
    if(e.button === 0) this.dialogAdvanceByClick(e);
  }

  //*Advance of the dialogs/narration when the DialogManager drives them (config.driver "engine")
  private dialogAdvanceByKey(engine: RenderEngine, e: KeyboardEvent){
    const dialogManager = engine?.dialogManager;
    if(!dialogManager?.usesEngineDriver || !dialogManager.isActive) return;
    if(this.mouseState.middleButton || isTypingTarget(e.target)) return;
    if(engine.uiInstance?.isBlockingInput()) return;
    if(!dialogManager.config.advanceKeys.includes(e.code)) return;
    e.preventDefault();
    dialogManager.advance(engine);
  }

  private dialogAdvanceByClick(e: MouseEvent){
    const engine = RenderEngine.getInstance();
    const dialogManager = engine?.dialogManager;
    if(!dialogManager?.usesEngineDriver || !dialogManager.isActive || !dialogManager.config.advanceOnClick) return;
    if(engine.uiInstance?.isBlockingInput()) return;
    //Only clicks on the game display (not on the editor panels around it)
    const display = document.getElementById("engineDisplay" + engine.id);
    if(!display || !(e.target instanceof Node) || !display.contains(e.target)) return;
    dialogManager.advance(engine);
  }

  onAuxclick(e: MouseEvent){
    //Cinturon y tirantes contra el autoscroll / menu de boton central.
    if(e.button === 1) e.preventDefault();
  }

  onBlurReset(){
    //Si la ventana pierde el foco con la rueda pulsada, el mouseup se pierde:
    //soltar aqui evita rotacion fantasma al volver.
    this.resetMouseState();
  }

  resetMouseState(){
    this.mouseState.middleButton = false;
    this.mouseState.deltaX = 0;
    this.mouseState.deltaY = 0;
  }

  onMousemove(e: MouseEvent){
    if(this.mouseState.middleButton){
      const dx = e.clientX - this.mouseState.lastX;
      const dy = e.clientY - this.mouseState.lastY;
      if(dx !== 0 || dy !== 0){
        this.mouseState.deltaX += dx;
        this.mouseState.deltaY += dy;
        this.mouseState.lastX = e.clientX;
        this.mouseState.lastY = e.clientY;
      }else if(typeof (e as any).movementX === "number"){
        //Fallback: mismo pixel pero con movimiento reportado (p.ej. captura de puntero).
        const mdx = (e as any).movementX || 0;
        const mdy = (e as any).movementY || 0;
        this.mouseState.deltaX += mdx;
        this.mouseState.deltaY += mdy;
      }
    }
  }

  bind(){
    console.log("binding");
    document.body.addEventListener("keydown", this.boundKeydown as EventListener);
    document.body.addEventListener("keyup", this.boundKeyup as EventListener);
    //Raton en window (no solo body): el mouseup fuera del body/canvas no debe
    //dejar el boton central atascado en true.
    window.addEventListener("mousedown", this.boundMousedown as EventListener);
    window.addEventListener("mouseup", this.boundMouseup as EventListener);
    window.addEventListener("mousemove", this.boundMousemove as EventListener);
    window.addEventListener("auxclick", this.boundAuxclick as EventListener);
    window.addEventListener("blur", this.boundBlur as EventListener);
  }

  destroy(){
    console.log("destroy");
    document.body.removeEventListener("keydown", this.boundKeydown as EventListener);
    document.body.removeEventListener("keyup", this.boundKeyup as EventListener);
    window.removeEventListener("mousedown", this.boundMousedown as EventListener);
    window.removeEventListener("mouseup", this.boundMouseup as EventListener);
    window.removeEventListener("mousemove", this.boundMousemove as EventListener);
    window.removeEventListener("auxclick", this.boundAuxclick as EventListener);
    window.removeEventListener("blur", this.boundBlur as EventListener);
  }

  update(engineRef: RenderEngine, dtOverrideMs?: number){
    const mix = this.pressedKeys.join(" ");
    if(this.keyboardTriggers.exist(mix) && (this.pressedKeys.length>1)){
      this.keyboardTriggers.get(mix).check(engineRef,"onHold");
    }
    this.pressedKeys.forEach(key => {
      if(this.keyboardTriggers.exist(key)){
        this.keyboardTriggers.get(key).check(engineRef,"onHold");
      }
    });

    if(this.mouseState.deltaX !== 0 || this.mouseState.deltaY !== 0){
      engineRef.applyWorldRotationFromMouse(this.mouseState.deltaX, this.mouseState.deltaY);
      this.mouseState.deltaX = 0;
      this.mouseState.deltaY = 0;
    }

    this.applyFlyMovement(engineRef, dtOverrideMs);
  }

  //*Traslacion FPS-fly, solo con rueda pulsada. Direcciones en mundo,
  //derivadas del mismo orden yaw->pitch->roll que rotate3DJS aplica al mundo:
  //  forward = (-sin yaw * cos pitch, sin pitch, cos yaw * cos pitch)
  //  right   = (cos yaw, 0, sin yaw)
  //Vertical de MUNDO: el motor es Y-down (+Y = abajo en pantalla), asi que
  //Space (subir en pantalla) RESTA y, y Shift (bajar) la suma.
  private applyFlyMovement(engineRef: RenderEngine, dtOverrideMs?: number){
    if(!this.mouseState.middleButton) return;
    const keys = this.pressedKeys;
    let f = 0, r = 0, u = 0; //adelante, derecha, arriba(pantalla)
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if(k === "KeyW") f += 1;
      else if(k === "KeyS") f -= 1;
      else if(k === "KeyD") r += 1;
      else if(k === "KeyA") r -= 1;
      else if(k === "Space") u += 1;
      else if(k === "ShiftLeft" || k === "ShiftRight") u -= 1;
    }
    if(f === 0 && r === 0 && u === 0) return;
    const now = window.performance.now();
    let dt: number;
    if(dtOverrideMs !== undefined){
      dt = dtOverrideMs;
      this.lastMoveAt = now;
    }else{
      dt = isNaN(this.lastMoveAt) ? 0 : now - this.lastMoveAt;
      this.lastMoveAt = now;
      if(dt > 100) dt = 100;
      if(dt <= 0) return;
    }
    const pos = engineRef.camera.position;
    const yaw = pos.yaw ?? 0;
    const pitch = pos.pitch ?? 0;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    let dx = (-sy * cp) * f + cy * r;
    let dy = sp * f - u;
    let dz = (cy * cp) * f + sy * r;
    //Normalizar para que las diagonales no vayan mas rapido:
    const len = Math.sqrt(dx*dx + dy*dy + dz*dz);
    if(!(len > 0)) return;
    const step = this.moveSpeed * (dt / 1000) / len;
    pos.x += dx * step;
    pos.y += dy * step;
    pos.z += dz * step;
  }
}
