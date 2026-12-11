import { Dictionary } from "../../global.ts"
import { getClassAttribs, lambdaConverter } from "../logic/Misc.ts"
import { RenderEngine } from "../renderCore/RenderEngine.tsx";
import { ObjectRenderingData } from "./CollisionLayer.ts";
import Proxificator from "./EventProxy.ts"

enum FiltersName {
  Brightness,
  Contrast,
  Grayscale,
  HueRotate,
  Invert,
  Blur,
  Saturate,
  Sepia
}


class GraphObjectDataType{
  static readonly dataTypes = {
    id: "string",
    enabled : "boolean",//requires recalculation

    text : ["function","string","null"],
    //chars of text shown (typewriter): the text is laid out complete and only this many are drawn
    visibleChars : ["number","null"],
    fitContent: "boolean",
    center : "boolean",
    verticalCenter: "boolean",
    color : "string",
    font : "string",
    fontSize : "number",
    boxColor : "string",
    horizontalMargin : "number",
    verticalMargin : "number",

    texture: ["string","null"],

    brightness : "number",
    contrast : "number",
    grayscale : "number",
    hueRotate : "number",
    invert : "number",
    saturate : "number",
    sepia : "number",

    blur : "number",

    opacity : "number",

    parent : "string",

    ignoreParallax : "boolean",//Requires recalculation
    useEngineUnits : "boolean",//Requires recalculation
    x : "number",//Requires recalculation
    y : "number",//Requires recalculation
    z : "number",//Requires recalculation
    scale : "number",//Requires recalculation
    repeat : "string",//Requires recalculation
    widthScale : "number",//Requires recalculation
    heightScale : "number",//Requires recalculation
    rotate : "number",
    pitch : "number",
    yaw : "number",
    roll : "number",
  }
}

class GraphObject extends GraphObjectDataType{
  _enabled:boolean;

  _text:Function|string|null;
  _visibleChars:number|null;
  _fitContent:boolean;
  _center:boolean;
  _verticalCenter:boolean;
  _color:string;
  _font:string;
  _fontSize:number;
  _boxColor:string;
  _horizontalMargin:number;
  _verticalMargin:number;

  _textureName:string|null;

  _id:string;
  _brightness:number;
  _contrast:number;
  _grayscale:number;
  _hueRotate:number;

  _blur:number;
  _invert:number;
  _saturate:number;
  _sepia:number;

  _filterStrings:Array<string> = [];
  private _cachedFilterString: string = "none";
  private _filterCacheDirty: boolean = true;

  _opacity:number;

  _x:number;
  _y:number;
  _z:number;

  _scale:number;
  _widthScale:number;
  _heightScale:number;
  _rotate:number;
  _pitch:number;
  _yaw:number;
  _repeat:string;
  _repeatPattern:boolean = false;

  _ignoreParallax:boolean;

  _pendingRenderingRecalculation:boolean = true;

  _useEngineUnits:boolean;

  _parent:string = "";
  _parentRef:GraphObject|null = null;
  _childsRefs:Map<string,GraphObject> = new Map();
  
  _accomulatedZ:number; //Engine related var, dont changeit through a gamescript
  _accomulatedScale:number = 1; // Jerarquia L4: escala propia x ancestros (1 = sin padre)

  _rawSelf:GraphObject; //unproxied reference assigned by Proxificator
  _renHandle:number = -1; //dense handle assigned by RenList
  _behindStamp:number = NaN; //last accumulatedZ that discarded this object behind the camera

  dimentionsPack:ObjectRenderingData = {
    id: "",
    solvedTexture: null,
    x: 0, y: 0, z: 0,
    corner: { x: 0, y: 0 },
    base: { x: 0, y: 0, z: 0 },
    repeatPattern: false,
    sizeInDisplay: 0,
    width: 0, height: 0,
    rotation: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    text: {
      fontSize: 0,
      margin: { horizontal: 0, vertical: 0 },
      value: null
    },
    ignoreWorldRotation: 0,
    perspDepth: { z: 0, p: 0 },
    meshPpu: 0,
    meshView: { x: 0, y: 0, z: 0, k: 0, s: 0 },
    meshScreenPx: 0,
    meshLodPx: 0
  };

  static atribsNames = [];

  _updateEnabled:(id:string,enabled:boolean)=>void; //semi-observer for enabled list update

  constructor(graphInfo: Dictionary = {}){
    super();
    const ctorDataTypes = (this.constructor as any).dataTypes ?? GraphObject.dataTypes;
    GraphObject.atribsNames = getClassAttribs(this,Object.keys(ctorDataTypes));//Todo: Consider do this once
    this._id =              graphInfo.id ?? "error";
    this._enabled =         graphInfo.enabled ?? false;//exclude from calculation and renderin

    this._text =            "text" in graphInfo ? graphInfo.text : null;
    this._visibleChars =    graphInfo.visibleChars ?? null;
    this._fitContent =      graphInfo.fitContent ?? false;
    this._center =          graphInfo.center ?? false;
    this._verticalCenter =  graphInfo.verticalCenter ?? false;
    this._color =           graphInfo.color ?? "gray";
    this._font =            graphInfo.font ?? "Arial";
    this._fontSize =        "fontSize" in graphInfo ? parseFloat(graphInfo.fontSize):18;
    this._boxColor =        graphInfo.boxColor ?? "transparent";
    this._horizontalMargin =     graphInfo.horizontalMargin ?? 0;
    this._verticalMargin =     graphInfo.verticalMargin ?? 0;

    this._textureName =     graphInfo.texture ?? null;
    //Properties of the graph
    this.brightness =      graphInfo.brightness ?? 1;
    this.contrast =        graphInfo.contrast ?? 1;
    this.grayscale =       graphInfo.grayscale ?? 0;
    this.hueRotate =       "hueRotate" in graphInfo ? parseFloat(graphInfo.hueRotate): 0;//deg
    //***SHADERS
    this.blur =            "blur" in graphInfo ? parseFloat(graphInfo.blur): 0;//px
    //***END SHADERS
    this.invert =          graphInfo.invert ?? 0;
    this.saturate =        graphInfo.saturate ?? 1;
    this.sepia =           graphInfo.sepia ?? 0;

    this.opacity =         graphInfo.opacity ?? 1;

    this.parent =          graphInfo.parent ?? "";

    this._x =               graphInfo.x ?? 0;
    this._y =               graphInfo.y ?? 0;
    this._z =               graphInfo.z ?? 0;
    //multipliers of canvasResolution
    //Resets the width and height scales
    this._scale =           graphInfo.scale ?? 1;
    //imageRotation
    this._rotate =          "rotate" in graphInfo ? parseFloat(graphInfo.rotate)*Math.PI/180 : 0;
    this._pitch =           "pitch" in graphInfo ? parseFloat(graphInfo.pitch)*Math.PI/180 : 0;
    this._yaw =             "yaw" in graphInfo ? parseFloat(graphInfo.yaw)*Math.PI/180 : 0;

    this.repeat =          graphInfo.repeat ?? "";


    //ignoreParallax forces the object to ignore the camera parallax movement
    this._ignoreParallax = !!graphInfo.ignoreParallax;
    //if one of these are defined(!=1), ignore the imageScale for the defined individual scale
    //Todo: force the engine to use this when it's a text object.
    this._widthScale =     graphInfo.widthScale ?? 1;
    this._heightScale =    graphInfo.heightScale ?? 1;

    this._useEngineUnits = "useEngineUnits" in graphInfo ? graphInfo.useEngineUnits : !("parent" in graphInfo); //for scale
  
    //Initialize a proxy to intercept property sets
    return Proxificator.proxify(this,[
      (target,property,value)=>{
        if (target[property] !== value) {
          target.pendingRenderingRecalculation = true;
        }
      }
    ])
  }

  //destructor for the graphObject, removes the reference to itself from the parent and childs
  destroy(){
    if(this._parentRef){
      this._parentRef.childsRefs.delete(this.id);
    }
    this._childsRefs.forEach((childRef)=>{
      childRef._parentRef = null;
    }
    );
    this._childsRefs.clear();
  }

  set updateEnabled(x:(id:string,enabled:boolean)=>void){
    this._updateEnabled = x;
    this._updateEnabled(this.id,this.enabled);
  }

  get enabled() {return this._enabled}
  set enabled(x) {
    this._updateEnabled(this.id,x);
    this._enabled = x;
  }

  get text() {return this._text;}
  set text(x) {
    this._text = lambdaConverter(x);
  }

  get visibleChars() {return this._visibleChars;}
  set visibleChars(x:number|null) {this._visibleChars = x;}

  set fitContent(x:boolean){this._fitContent = x;}
  get fitContent(){return this._fitContent;}

  get center() {return this._center}
  set center(x:boolean) {this._center = x}

  get verticalCenter() {return this._verticalCenter}
  set verticalCenter(x:boolean) {this._verticalCenter = x}

  get color() {return this._color}
  set color(x) {this._color = typeof x == "string"? x : "gray"}

  get font() {return this._font}
  set font(x) {this._font = typeof x == "string" ? x: "Arial"}


  get fontSize():number {return this._fontSize;}
  set fontSize(x:string|number) {
    if(typeof x == "string"){
      x = parseFloat(x) || 0;
    }
    if(typeof x == "number"){
      if(x<0){
        this._fontSize = 0;
      }else{
        this._fontSize = x;
      }
    }
  }

  get fontSizeNumeric() {return this._fontSize;}
  set fontSizeNumeric(x:any) {this._fontSize = parseFloat(x) || 0;}

  get boxColor() {return this._boxColor}
  set boxColor(x) {this._boxColor = typeof x == "string"? x : "black"}
    
    
  get horizontalMargin() {return this._horizontalMargin;}
  set horizontalMargin(x:any) {this._horizontalMargin = parseFloat(x) || 0;}

  get verticalMargin() {return this._verticalMargin;}
  set verticalMargin(x:any) {this._verticalMargin = parseFloat(x) || 0;}
    
    
  get texture() { return this._textureName; }
  set texture(x) {
    const newName = (x != undefined) ? x : null;
    if (this._textureName !== newName) {
      this.dimentionsPack.solvedTexture = null;
      this._textureName = newName;
    }
  }
    
  get textureName() {return this._textureName;}
  set textureName(x) {
    this._textureName = x != undefined ? x : null;
  }
    
    
  get id() {return this._id;}
  set id(x) {this._id = x;}
    
  get brightness() {return this._brightness;}
  set brightness(x) {
    if(!isNaN(x)){
      if(x <= 0){//min
        this._brightness = 0;
        this._filterStrings[FiltersName.Brightness] = "brightness(0)";
      } else if(x==1){//default
        this._brightness = 1;
        this._filterStrings[FiltersName.Brightness] = "";
      }
      else{
        this._brightness = x;
        this._filterStrings[FiltersName.Brightness] = `brightness(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }
  
  get contrast() {return this._contrast;}
  set contrast(x) {
    if(!isNaN(x)){
      if(x <= 0){//min
        this._contrast = 0;
        this._filterStrings[FiltersName.Contrast] = "contrast(0)";
      } else if(x==1){//default
        this._contrast = 1;
        this._filterStrings[FiltersName.Contrast] = "";
      }else{
        this._contrast = x;
        this._filterStrings[FiltersName.Contrast] = `contrast(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }

  get grayscale() {return this._grayscale;}
  set grayscale(x) {
    if(!isNaN(x)){
      if(x<=0){//default
        this._grayscale = 0;
        this._filterStrings[FiltersName.Grayscale] = "";
      }else if(x>1){
        this._grayscale = 1;
        this._filterStrings[FiltersName.Grayscale] = "grayscale(1)";
      }else{
        this._grayscale = x;
        this._filterStrings[FiltersName.Grayscale] = `grayscale(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }

  get hueRotate() {return this._hueRotate;}//? string with unit for css filter, checkit
  set hueRotate(x:number|string) {
    if(typeof x == "string"){
      this._hueRotate = parseFloat(x) % 360 || 0;
    }else if(typeof x == "number"){
      this._hueRotate = x;
    }
    if(this._hueRotate % 360 == 0){//default
      this._filterStrings[FiltersName.HueRotate] = "";
    }else{
      this._filterStrings[FiltersName.HueRotate] = `hue-rotate(${x}deg)`;
    }
    this._filterCacheDirty = true;
  }

  get blur() {return this._blur;}
  get blurPX() {return this._blur + "px";}
  set blur(x:any) {
    this._blur = parseFloat(x) || 0;
    if(this._blur <= 0){//default and min
      this._filterStrings[FiltersName.Blur] = "";
    }else{
      this._filterStrings[FiltersName.Blur] = `blur(${x}px)`;
    }
    this._filterCacheDirty = true;
  }

  get invert() {return this._invert;}
  set invert(x) {
    if(!isNaN(x)){
      if(x<=0){//default and min
        this._invert = 0;
        this._filterStrings[FiltersName.Invert] = "";
      }else if(x>=1){//max
        this._invert = 1;
        this._filterStrings[FiltersName.Invert] = "invert(1)";
      }else{
        this._invert = x;
        this._filterStrings[FiltersName.Invert] = `invert(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }

  get saturate() {return this._saturate;}
  set saturate(x) {
    if(!isNaN(x)){
      if(x<=0){ //min
        this._saturate = 0;
        this._filterStrings[FiltersName.Saturate] = "saturate(0)";
      }else if(x==1){ //default
        this._saturate = 1;
        this._filterStrings[FiltersName.Saturate] = "";
      }else{
        this._saturate = x;
        this._filterStrings[FiltersName.Saturate] = `saturate(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }

  get sepia() {return this._sepia;}
  set sepia(x) {
    if(!isNaN(x)){
      if(x<=0){ //default and min
        this._sepia = 0;
        this._filterStrings[FiltersName.Sepia] = "";
      }else if(x>=1){ //max
        this._sepia = 1;
        this._filterStrings[FiltersName.Sepia] = "sepia(1)";
      }else{
        this._sepia = x;
        this._filterStrings[FiltersName.Sepia] = `sepia(${x})`;
      }
      this._filterCacheDirty = true;
    }
  }
    
  get filterString() {
    if (this._filterCacheDirty) {
      this._cachedFilterString = this._filterStrings.join(" ").trim() || "none";
      this._filterCacheDirty = false;
    }
    return this._cachedFilterString;
  }

  get opacity() {return this._opacity;}
  set opacity(x) {
    if(!isNaN(x)){
      if(x<0){
        this._opacity = 0;
      }else if(x>1){
        this._opacity = 1;
      }else{
        this._opacity = x;
      }  
    }
  }
  
  get x() {return this._x;}
  set x(x:any) {
    this._x = parseFloat(x) || 0;
  }

  get y() {return this._y;}
  set y(x:any) {
    this._y = parseFloat(x) || 0;
  }

  get z() {return this._z;}
  set z(x:any) {
    this._z = parseFloat(x) || 0;
    this.bumpStructureVersion();
  }

  private bumpStructureVersion(){
    const engine = RenderEngine.getInstance();
    if(engine && engine.graphArray){
      engine.graphArray.bumpStructureVersion();
    }
  }

  get scale() {return this._scale;}
  set scale(x:any) {
    this._scale = parseFloat(x) || 0;
    this.bumpStructureVersion();
  }

  get rotate() {return (this._rotate*180)/Math.PI;}
  set rotate(x:any) {this._rotate = (parseFloat(x)*Math.PI/180) || 0;}
  set rotateRad(x) {this._rotate = x}
  get rotateRad() {return this._rotate;}

  get roll() {return this.rotate;}
  set roll(x:any) {this.rotate = x;}
  set rollRad(x:number) {this._rotate = x;}
  get rollRad() {return this._rotate;}

  get pitch() {return (this._pitch*180)/Math.PI;}
  set pitch(x:number) {this._pitch = (x*Math.PI/180) || 0;}
  set pitchRad(x:number) {this._pitch = x;}
  get pitchRad() {return this._pitch;}

  get yaw() {return (this._yaw*180)/Math.PI;}
  set yaw(x:number) {this._yaw = (x*Math.PI/180) || 0;}
  set yawRad(x:number) {this._yaw = x;}
  get yawRad() {return this._yaw;}

  private static readonly VALID_REPEAT_MODES = new Set(["repeat", "repeat-x", "repeat-y"]);

  get repeat(){ return this._repeat; }
  set repeat(x:string){
    if (this._repeat === x) return; // Early exit if unchanged
    this._repeat = x;
    const engine = RenderEngine.getInstance();
    const shader = engine.textureManager.getTexture(this.textureName);
    if (GraphObject.VALID_REPEAT_MODES.has(x) && shader) {
      this._repeatPattern = true
    } else {
      this._repeatPattern = false;
    }
  }

  get repeatPattern(){ return this._repeatPattern; }

  get ignoreParallax() {return this._ignoreParallax;}
  set ignoreParallax(x) {
    this._ignoreParallax = x;
  }

  get widthScale() {return this._widthScale;}
  set widthScale(x:any) {
    this._widthScale = parseFloat(x) || 0;
  }

  get heightScale() {return this._heightScale;}
  set heightScale(x:any) {
    this._heightScale = parseFloat(x) || 0;
  }

  get useEngineUnits() {return this._useEngineUnits}
  set useEngineUnits(x) {this._useEngineUnits = x}

  get pendingRenderingRecalculation() {return this._pendingRenderingRecalculation;}
  set pendingRenderingRecalculation(x) {this._pendingRenderingRecalculation = x;}

  get parent() {return this._parent;}
  set parent(x) {
    // Pendiente, esto es un caso improbable,
    // Si el objeto padre no se ha creado, se asigna la id del padre a este objeto
    // pero la referencia al padre no se asigna por que el padre no existe aun.
    // por lo tanto.

    //TODO: If the parent is created after it's child(s), the parentRef must be asigned to each child
    const engine = RenderEngine.getInstance();
    if(engine.graphArray.exist(x)){
      const newParent = engine.graphArray.fastGet(x);
      if(this._parentRef){
        this._parentRef.childsRefs.delete(this.id);
      }
      this._parentRef = newParent;
      this._parentRef.childsRefs.set(this.id, this);
    } else {
      // If the new parent doesn't exist, we set the parent reference to null and remove this object from the old parent's child references
      if(this._parentRef){
        this._parentRef.childsRefs.delete(this.id);
      }
    }
    this._parent = x;
    this.bumpStructureVersion();
  }

  get parentRef() {return this._parentRef;}
  get childsRefs() {return this._childsRefs;}

  get accomulatedZ() {return this._accomulatedZ;}
  set accomulatedZ(x) {this._accomulatedZ = x;}

  get accomulatedScale() {return this._accomulatedScale;}
  set accomulatedScale(x) {this._accomulatedScale = x;}


  /**
   * Create a deepclone of a graphObject
   * @param {string} cloneId The id for the clone of the original object
   */
  clone(cloneId:string){
    if(!cloneId)
      throw new Error("the id for the clonning operation that uses the object with id '"+this._id+"' is not defined");

    let graphData = new Object();
    const ctorDataTypes = (this.constructor as any).dataTypes ?? GraphObject.dataTypes;
    getClassAttribs(this,Object.keys(ctorDataTypes)).forEach(element => {
        Object.assign(graphData,{[element] : this[element]});
    });
    Object.assign(graphData,{id:cloneId});
    return new GraphObject(graphData);
  }

  dump(){
    let d:Dictionary = {};
    const ctorDataTypes = (this.constructor as any).dataTypes ?? GraphObject.dataTypes;
    getClassAttribs(this,Object.keys(ctorDataTypes)).map(key => {

      d[key] = this[key];
    });
    return d;
  }

}


export default GraphObject