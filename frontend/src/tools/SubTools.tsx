import React, { useEffect, useReducer, useRef, useState } from 'react';

import GraphObject from "../engine/engineComponents/GraphObject.ts";
import ModelObject from "../engine/engineComponents/ModelObject.ts";
import { confirmDialog, promptDialog, selectDialog, textDialog } from './components/dialogs/dialogs.tsx';
import { RenderEngine } from '../engine/renderCore/RenderEngine.tsx';
import InputCheck from './components/inputs/InputCheck.tsx';
import InputText from './components/inputs/InputText.tsx';
import { Button1, MenuButton } from './components/Buttons.tsx';
import { Trigger } from '../engine/engineComponents/Trigger.ts';
import InputTextArea from './components/inputs/InputTextArea.tsx';

//*Modales compartidos por ObjectEditor y ObjectsE.
function askCloneId(eng: RenderEngine, sourceId: string){
  return promptDialog({
    icon: "⧉",
    title: `Clonar «${sourceId}»`,
    label: "Id del clon",
    defaultValue: sourceId + "_copy",
    monospace: true,
    confirmText: "Clonar",
    validate: v => eng.graphArray.exist(v) ? "Ya existe un objeto con ese id" : null,
  });
}
function cloneObject(eng: RenderEngine, sourceId: string){
  askCloneId(eng, sourceId).then(cloneId => {
    if(cloneId) eng.graphArray.push(eng.graphArray.get(sourceId).clone(cloneId));
  });
}
function confirmDeleteObject(id: string){
  return confirmDialog({
    title: `¿Borrar «${id}»?`,
    message: "El objeto se elimina de la escena actual.",
    tone: "danger",
    confirmText: "Borrar",
    focusCancel: true,
  });
}

interface PropertyProps {
  object:GraphObject,
  defaultValue:any,
  type:string,
  keyd:string
}

function Property (props: PropertyProps) {
  const [isNull, setIsNull] = useState(props.defaultValue == null);
  const [isFunction, setIsFunction] = useState(typeof props.defaultValue == "function");
  const [_, forceUpdate] = useReducer(x => x + 1, 0);
  const defaultValue = useRef(isFunction ? props.defaultValue?.toString() : props.defaultValue );

  const setDefaultValue = (e)=>{
    defaultValue.current = e;
    forceUpdate();
  }

  useEffect(()=>{
    try {
      setDefaultValue(props.defaultValue); 
    } catch (error) {
      setDefaultValue("err")
    }
  },[]);

  const object = props.object;
  const type = props.type;
  const key = props.keyd;

  const change = (e)=>{
    if(type.includes("number")){
      if(isNaN(e)){
        return;
      }
      e *= 1;
    }
    if(isFunction){
      try {
        object[key] = (new Function ("","return " + e))();  
      } catch (error) {
        object[key] = null;
      }
    }else{
      object[key] = e;
    }
    setDefaultValue(e);
  }

  const booleanTypeInput = ()=>{
    return <InputCheck
      checked={defaultValue.current}
      action={(e)=>{
        change(e);
      }}
      label={defaultValue.current}
    />
  }

  const numberTypeInput = ()=>{
    return <InputText 
      type={"number"}
      defaultValue={defaultValue.current}
      action={(e)=>{
        change(e);
        setIsNull(false);
      }}
    />
  }

  const anyTypeInput = ()=>{
    return <InputTextArea
      defaultValue={defaultValue.current}
      action={(e)=>{
          change(e);
          setIsNull(false);
      }}/>
  }

  const valueInput = ()=>{
    if(type == "boolean"){
      return booleanTypeInput();
    }
    if(type == "number"){
      return numberTypeInput();
    }
    return anyTypeInput();
  }
    
  return(
    <div className='flex'>
      <div className='w-48'>{key}</div>
      {valueInput()}
      {type.includes("null") ? 
        <InputCheck 
          label="isNull" 
          checked={defaultValue.current==null}
          action={(e)=>{
            if(e){
              setIsNull(true);
              change(null);
            }
          }}/>
      : <></>}

      {type.includes("function") ? 
        <InputCheck 
          label="isFunction" 
          checked={isFunction}
          action={(e)=>{
            setIsFunction(e)
          }}/>
      : <></>}
    </div>
  );
}

interface ObjectEditorProps {
  engine: RenderEngine,
  selectedObject:string,
  setSelectedObject: (objId:string)=>void
}

class ObjectEditor  extends React.Component<ObjectEditorProps> {
  constructor(props){
    super(props);
  }
  cloneSelectedButton(){
    const eng = this.props.engine;
    return <Button1 
          text="clone"
          action={()=>{
            cloneObject(eng, this.props.selectedObject);
        }
      }
    />
  }
  deleteSelectedButton(){
    const eng = this.props.engine;
    return <Button1 
      text="delete"
      action={()=>{
        confirmDeleteObject(this.props.selectedObject).then((ok) => {
          if (ok) {
            eng.graphArray.remove(this.props.selectedObject);
            this.props.setSelectedObject("");
          }
        });
      }}
    />
  }

  listProperties(){
    if(this.props.selectedObject != ""){
      const engine = this.props.engine;
      const obj = engine.graphArray.get(this.props.selectedObject);
      let types;
      try {
        //*Tipos del constructor real: GraphObject no declara "model" y el
        //Property reventaba (types[key] undefined) al seleccionar un ModelObject.
        types = (obj as any).constructor?.dataTypes ?? GraphObject.dataTypes;
      } catch (error) {
        this.props.setSelectedObject("");
        return;
      }
      const objInfo = obj.dump();

      return(
        Object.keys(objInfo).map(key=>(
          <Property
            object={obj}
            key={Math.random()+window.performance.now()}
            keyd={key}
            type={types[key]}
            defaultValue={objInfo[key]}
          />
        ))
      );
    }
  }

  generateCreationScriptFromProperties(){
    const engine = this.props.engine;

    const obj = engine.graphArray.get(this.props.selectedObject);
    const isModel = obj instanceof ModelObject;
    const className = isModel ? "ModelObject" : "GraphObject";
    const defaultObjectValues = isModel ? new ModelObject().dump() : new GraphObject().dump();
    const objInfo = obj.dump();
    let script = `${obj.id} = new ${className}({\n`;
    Object.keys(objInfo).forEach(key=>{
      if(key != "id" && JSON.stringify(objInfo[key]) != JSON.stringify(defaultObjectValues[key])){ // Only include properties that are different from the default values
        let value = objInfo[key];
        if(typeof value == "string"){
          value = `"${value}"`;
        }else if(typeof value == "function"){
          value = value.toString();
        }
        script += `\t ${key} : ${value},\n`
      }
    });
    script += "})";
    return script;
  }

  GenerateCreationScriptButton(){
    return <Button1
              text="Generate creation script"
              action={()=>{
                textDialog({
                  icon: "📜",
                  title: `Script de creación de «${this.props.selectedObject}»`,
                  subtitle: "Solo incluye las propiedades que difieren de los valores por defecto.",
                  text: this.generateCreationScriptFromProperties(),
                  hint: "Copia y pega este script en tu proyecto para crear el objeto con sus valores actuales.",
                });
              }}
            />
  }
  
  render(){
    return <div className="h-full w-full max-w-full p-2 overflow-hidden flex flex-col">
            <div>
              Edit
            </div>
            <div className="h-full overflow-hidden text-sm flex flex-col">
              <div className='flex flex-row px-2'>
                {this.props.selectedObject == "" ? null : this.cloneSelectedButton()}
                {this.props.selectedObject == "" ? null : this.deleteSelectedButton()}
                {this.props.selectedObject == "" ? null : this.GenerateCreationScriptButton()}
              </div>
              <hr className="text-gray-200 my-1"/>
              <div className='overflow-auto w-auto px-2'>
                {this.listProperties()}
              </div>
            </div>
          </div>
  }
}

interface ObjectsEProps {
  engine:RenderEngine,
  selfRef:(el:ObjectsE)=>void,
  reRender:()=>void
}

class ObjectsE extends React.Component<ObjectsEProps> {
  object: GraphObject
  selectedObject: string
  hoveredObject: string
  mounted: boolean
  hide: boolean
  showStates: boolean
  keys: number
  value: string
  blockMouseTriggerButton: boolean
  constructor(props){
    super(props);
    this.object = new GraphObject();
    this.selectedObject = "";
    this.hoveredObject = "";
    this.mounted = false;
    this.hide = false;
    this.showStates = false;
    this.keys = 0;
    this.value = "";

    this.blockMouseTriggerButton = false;
  }
  componentDidMount(){
    if(!this.mounted){
      this.mounted = true;
      this.props.selfRef(this);
      const engine = this.props.engine;
      engine.drawObjectLimits = true;
    }
  }
  objectsList(){
    const engine = this.props.engine;
    const reRender = this.props.reRender;
    let objects = engine.graphArray.objects;
    return(
      objects.map((graphObject)=>(
        <Button1 text={(graphObject instanceof ModelObject ? "◆ " : "") + graphObject.id} 
          color={graphObject.enabled ? undefined : "bg-orange-400"}
          action={()=>{
            engine.objectsToDebug.clear();
            engine.objectsToDebug.add(graphObject.id);
            reRender();
            this.selectedObject = graphObject.id;
            this.forceUpdate();
          }}
          enter={()=>{
            this.hoveredObject = graphObject.id;
            engine.objectsToDebug.clear();
            engine.objectsToDebug.add(this.selectedObject);
            engine.objectsToDebug.add(graphObject.id);
            reRender();
          }}
          leave={()=>{
            this.hoveredObject = "";
            engine.objectsToDebug.clear();
            engine.objectsToDebug.add(this.selectedObject);
            reRender();
          }}
        />
        ))
    );
  }
  listProperties(){
    if(this.selectedObject != ""){
      const engine = this.props.engine;
      const obj = engine.graphArray.get(this.selectedObject);
      let types;
      try {
        //*Tipos del constructor real (ver ObjectEditor.listProperties).
        types = (obj as any)?.constructor?.dataTypes ?? GraphObject.dataTypes;
      } catch (error) {
        this.selectedObject = "";
        return;
      }
      const objInfo = obj.dump();

      return(
        Object.keys(objInfo).map(key=>(
          <Property
            object={obj}
            key={Math.random()+window.performance.now()}
            keyd={key}
            type={types[key]}
            defaultValue={objInfo[key]}
          />
        ))
      );
    }
  }
  selectWithMouseButton(){
    const eng = this.props.engine;
    return <Button1
      text="Select with mouse"
      hide={this.blockMouseTriggerButton}
      action={()=>{
        this.blockMouseTriggerButton = true;
        this.forceUpdate();
        //*Fallback para ModelObject: no estan en collisionLayer (D4), se
        //prueba su bbox proyectada de atras hacia adelante (orden pintor).
        const pickModel = (eng: RenderEngine, mouse:any, resolution:{width:number,height:number}):string|null => {
          const mx = mouse.mX * resolution.width, my = mouse.mY * resolution.height;
          const models = eng.graphArray.objects.filter(o => (o as any)._model != null && o.enabled);
          for(let i = models.length - 1; i >= 0; i--){
            const p = (models[i] as any).dimentionsPack;
            if(!p || p.width <= 0) continue;
            if(mx >= p.corner.x && mx <= p.corner.x + p.width && my >= p.corner.y && my <= p.corner.y){
              return models[i].id;
            }
          }
          return null;
        };
        const triggerName = "dspTrg" + (performance.now()*Math.random()).toFixed(8).replaceAll(".","")
        const trigger = new Trigger({
          onMouseMove:(_,mouse)=>{
            let resolution = eng.canvasRef.resolution;
            const collisions = eng.collisionLayer.checkMouse(mouse.mX,mouse.mY,resolution);
            const top = collisions.at(-1) ?? pickModel(eng, mouse, resolution);
            eng.objectsToDebug.clear();
            eng.objectsToDebug.add(this.selectedObject);
            eng.objectsToDebug.add(top);
          },
          onRelease:(_,mouse)=>{
            this.blockMouseTriggerButton = false;
            this.forceUpdate();

            let resolution = eng.canvasRef.resolution;
            const collisions = eng.collisionLayer.checkMouse(mouse.mX,mouse.mY,resolution);
            const top = collisions.at(-1) ?? pickModel(eng, mouse, resolution);
            if(top){
              eng.objectsToDebug.clear();
              eng.objectsToDebug.add(top);
              this.selectedObject = top;
              this.forceUpdate();
            }
            eng.triggers.remove(triggerName);
          },
          id: triggerName
        }); 
        eng.triggers.push(
          trigger
        )
      }}
    />
  }
  creationButton(){
    const eng = this.props.engine;
    return <Button1
              text="create"
              action={()=>{
                selectDialog({
                  title: "Crear objeto",
                  subtitle: "Elige el tipo de objeto",
                  options: [
                    { value: "GraphObject", label: "GraphObject", description: "Objeto 2D: imágenes, texto, rectángulos", icon: "▭" },
                    { value: "ModelObject", label: "ModelObject", description: "Modelo 3D (GLB) del índice de modelos", icon: "🧊" },
                  ],
                }).then((typeResult) => {
                  if (!typeResult) return;
                  const className = typeResult === "ModelObject" ? "ModelObject" : "GraphObject";
                  promptDialog({
                    icon: className === "ModelObject" ? "🧊" : "▭",
                    title: `Nuevo ${className}`,
                    label: "Id del objeto",
                    monospace: true,
                    confirmText: "Crear",
                    validate: v => eng.graphArray.exist(v) ? "Ya existe un objeto con ese id" : null,
                  }).then((id) => {
                    if (id) {
                      const data = {id, enabled:true};
                      eng.graphArray.push(className === "ModelObject"
                        ? new ModelObject(data)
                        : new GraphObject(data));
                      this.forceUpdate();
                    }
                  });
                });
              }}
              />
  }
  cloneButton(){
    const eng = this.props.engine;
    return <Button1 
              text="clone"
              action={()=>{
                promptDialog({
                  icon: "⧉",
                  title: "Clonar objeto",
                  label: "Id del objeto a clonar",
                  monospace: true,
                  confirmText: "Siguiente",
                  validate: v => eng.graphArray.exist(v) ? null : "No existe un objeto con ese id",
                }).then((targetId) => {
                  if (targetId) cloneObject(eng, targetId);
                });
              }}
              />
  }
  cloneSelectedButton(){
    const eng = this.props.engine;
    return <Button1 
          text="clone"
          action={()=>{
            cloneObject(eng, this.selectedObject);
        }
      }
    />
  }
  deleteSelectedButton(){
    const eng = this.props.engine;
    return <Button1 
      text="delete"
      action={()=>{
        confirmDeleteObject(this.selectedObject).then((ok) => {
          if (ok) {
            eng.graphArray.remove(this.selectedObject);
          }
        });
      }}
    />
  }
  render(){
    const eng = this.props.engine;
      return(
        <div className='text-white grid grid-cols-[180px_auto_1fr] h-full w-full'>
          <div className="grid grid-rows-[auto_auto_auto_auto_1fr] h-full overflow-hidden p-2">
            <div>
              Objects List
            </div>
            {this.creationButton()}
            {this.cloneButton()}
            {this.selectWithMouseButton()}
            <MenuButton text="Unselect / Refresh" action={()=>{eng.objectsToDebug.clear();this.selectedObject=""; this.forceUpdate();}}/>
            <div className="relative w-full overflow-auto">
              {this.objectsList()}
            </div>
          </div>
          <div className="text-gray-200 w-0.5 h-full"/>
          <ObjectEditor engine={eng} selectedObject={this.selectedObject} setSelectedObject={(objId)=>{
            this.selectedObject = objId;
            this.forceUpdate();
          }}/>
        </div>
      )
  }
}

export { ObjectsE }