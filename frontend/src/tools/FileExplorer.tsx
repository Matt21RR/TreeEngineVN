import React from 'react';
import $ from "jquery";
import { alertDialog, confirmDialog, errorDialog, isDialogOpen, promptDialog } from './components/dialogs/dialogs.tsx';
import Loading from './components/alerts.tsx';
import byteSize from 'byte-size';
import Multimedia from './Multimedia.tsx';
import { CopyFilesTo, onFilesDropped, OpenFileExplorer, Request, RequestFile } from "../backend.ts";
import { Button1, IconButton, MenuButton } from './components/Buttons.tsx';

type DirData = {
  index:number,
  name:string,
  type:string,
  route:string,
  content:Array<DirData|FileData>
}
type FileData = {
  index:number,
  name:string,
  type:string,
  mime:string,
  size:number,
  route:string,
}
export type SelectedFileProperties = {
  index:number,
  name:string,
  route:string,
  mime:string,
  src:string,
  show:boolean,
  actualContentLength:number
}

class FileExplorer extends React.Component<{engine?: any}>{
  gameContent
  fileIndexList
  fileIndexReverse
  numericalRoute: Array<number>
  actualRoute: string;
  actualContent
  contextMenuData
  mounted: boolean;
  selected: SelectedFileProperties;
  uploadProgress: {percentage:number, inStack:number}
  id: string;
  unsubscribeDrop?: () => void;
  //*Keyboard cursor: index in actualContent (-1 = none)
  cursor: number = -1;
  //*Name to put the cursor on after the next hierarchy refresh (e.g. after a rename)
  pendingCursorName: string | null = null;
  //*Inline rename in progress
  renaming: {index: number, value: string, error: string} | null = null;
  typeAhead = {text: "", time: 0};
  rootRef = React.createRef<HTMLDivElement>();
  constructor(props){
    super(props);
    this.gameContent=[];
    this.fileIndexList=[];
    this.fileIndexReverse={};
    this.numericalRoute = [];
    this.actualRoute = "./";
    this.actualContent = [];
    this.contextMenuData = {x:0,y:0,show:false,info:{}};
    this.mounted = false;
    this.selected = {name:"",route:"",mime:"",src:"",show:false,index:0,actualContentLength:0};
    this.uploadProgress = {percentage:100,inStack:0};
    this.id = "FileExplorer" + String(window.performance.now()).replaceAll(".","");
  }
  componentDidMount(){
    this.unsubscribeDrop = onFilesDropped((paths, targetId)=>{
      if(targetId === this.id) this.copyDropped(paths);
    });
    if(!this.mounted){
      this.mounted = true;
      this.getHierarchy();
    }
    this.focusRoot();
  }
  componentDidUpdate(){
    //*Keep the cursor row visible after keyboard moves
    if(this.cursor >= 0 && !this.selected.show){
      this.rootRef.current?.querySelector(`[data-idx="${this.cursor}"]`)?.scrollIntoView({block: "nearest"});
    }
  }
  focusRoot(){
    this.rootRef.current?.focus({preventScroll: true});
  }
  componentWillUnmount(){
    this.unsubscribeDrop?.();
    this.unsubscribeDrop = undefined;
  }
  backendRequest(data){
    return new Promise((resolve,reject)=>{
      Request( data )
      .then((res) => {
        console.log(res);
        if(!res){
          alertDialog({ title: "La operación falló", message: "Revisa los datos introducidos.", tone: "error" });
          reject(res);
          return;
        }
        this.getHierarchy();
        resolve(res);
      });
    })

  }
  getHierarchy(){
    Request({action: "getHierarchy"})
    .then(res =>{
      this.gameContent = [res];
      this.setActualContent();
      this.forceUpdate();
    });
  }
  /**
   * Copia a la carpeta actual los archivos/carpetas soltados desde el SO.
   * La copia la hace Go (CopyFilesTo) directamente desde sus rutas, sin pasar
   * el contenido por el webview.
   */
  copyDropped(paths: Array<string>){
    if(this.actualRoute == "./"){
      alertDialog({ title: "No se puede subir a la raíz", message: "Entra en una carpeta antes de soltar archivos.", tone: "warning" });
      return;
    }
    const uploadDir = this.actualRoute;
    this.uploadProgress.inStack = paths.length;
    this.forceUpdate();
    const done = () => {
      this.uploadProgress.inStack = 0;
      this.getHierarchy();
    };
    CopyFilesTo(paths, uploadDir)
      .then(copied => {
        done();
        this.autoIndexModels(uploadDir, copied);
      })
      .catch(err => {
        done();
        errorDialog("Algunos archivos no se pudieron copiar", err);
      });
  }
  /**
   * Registra automaticamente los .glb subidos a game/models en models.json
   * y los precarga en el motor en caliente (si hay engine). Asi un modelo
   * nuevo se comporta como los precargados en arranque (preview instantaneo
   * via cache del motor en vez de pipeline lento en cada apertura).
   */
  autoIndexModels(uploadDir: string, uploadedNames: Array<string>){
    const modelsDir = "./game/models";
    if(uploadDir.replace(/\/$/, "") !== modelsDir) return;
    const glbs = uploadedNames.filter(n => /\.glb$/i.test(n));
    if(glbs.length == 0) return;
    const indexRoute = modelsDir + "/models.json";
    RequestFile(indexRoute)
      .then(res => atob(res))
      .then(text => JSON.parse(text))
      .catch(() => ({}))
      .then((index: Record<string, string>) => {
        let changed = false;
        glbs.forEach(fn => {
          //*Misma convencion de claves que ScanFiles (sin extension).
          const key = fn.replace(/\.[^.]+$/, "");
          if(key in index){
            if(index[key] !== "./" + fn) console.warn(`[FileExplorer] '${key}' ya existe en models.json (${index[key]}), no se sobrescribe.`);
          }else{
            index[key] = "./" + fn;
            changed = true;
          }
        });
        if(!changed) return null;
        return Request({route: indexRoute, action: "update", content: JSON.stringify(index, null, "\t")});
      })
      .then((updated) => {
        if(!updated) return;
        console.info("[FileExplorer] models.json actualizado con: " + glbs.join(", "));
        const eng = (this.props as any).engine;
        if(eng?.modelManager){
          //registra las entradas nuevas (carga perezosa: se cargan al usarse;
          //con preloadAll se cargan ya)
          eng.modelManager.prepare(indexRoute)
            .then(()=>console.info("[FileExplorer] indice de modelos actualizado en caliente."))
            .catch((err: any)=>errorDialog("Error precargando modelos", err));
        }
      })
      .catch((err: any)=>errorDialog("Error registrando modelos", err));
  }
  rename(route:string, newName:string){
    let spl = route.split("/");
    console.log(spl);
    spl.pop();
    const newRoute = spl.join("/") + "/" + newName;
    this.backendRequest({action: "rename", oldRoute:route, newRoute:newRoute})
  }
  delete(dir:string, type:string){
    this.backendRequest({action: "delete", dir:dir, type:type})
  }
  download(dir:string, type:string){
    this.backendRequest({action: "download", dir, type})
      .then((res:string)=>{
      },(error)=>{
        console.error(error);
      });    
  }
  createFile(dir:string, filename:string){
    this.backendRequest({action: "createFile", dir:dir, filename:filename})
  }
  createDir(dir:string, folderName:string){
    this.backendRequest({action: "createDir", dir:dir, folderName:folderName})
  }
  setActualContent(){
    let res = this.gameContent;
    this.actualRoute = "./";
    for (let index = 0; index < this.numericalRoute.length; index++) {
      this.actualRoute = res[this.numericalRoute[index]].route;
      res = res[this.numericalRoute[index]].content ?? [];
    }
    this.actualContent = res;
    this.fileIndexList = [];
    this.fileIndexReverse = {};
    this.actualContent.filter(e=>{return e.type=="file"}).forEach((file,index)=>{
      this.fileIndexList.push(file.index);
      Object.assign(this.fileIndexReverse,{[file.index]:index});
    })
    if(this.pendingCursorName !== null){
      const found = this.actualContent.findIndex(e => e.name == this.pendingCursorName);
      if(found >= 0) this.cursor = found;
      this.pendingCursorName = null;
    }
    this.cursor = Math.min(this.cursor, this.actualContent.length - 1);
    this.forceUpdate();
  }
  enterDir(index: number){
    this.renaming = null;
    this.numericalRoute.push(index);
    this.cursor = 0;
    this.setActualContent();
  }
  goUp(){
    if(this.numericalRoute.length == 0) return;
    this.renaming = null;
    //*Land on the folder we came from
    this.cursor = this.numericalRoute.pop() as number;
    this.setActualContent();
  }
  openItem(index: number){
    const item = this.actualContent[index];
    if(!item) return;
    this.cursor = index;
    if(item.type == "dir") this.enterDir(index);
    else if(item.type == "file") this.setSelected(index);
  }
  moveCursor(to: number){
    const n = this.actualContent.length;
    if(n == 0) return;
    this.cursor = Math.max(0, Math.min(n - 1, to));
    this.forceUpdate();
  }
  confirmDelete(info: any){
    confirmDialog({
      title: `¿Borrar «${info.name}»?`,
      message: info.type == "dir" ? "Se borrará la carpeta con todo su contenido." : "El archivo se borrará del disco.",
      icon: info.type == "dir" ? "📁" : "📄",
      tone: "danger",
      confirmText: "Borrar",
      focusCancel: true,
    }).then((ok) => {
      if (ok) {
        this.delete(info.route,info.type);
      }
      this.focusRoot();
    });
  }
  /** Opens the context menu next to the cursor row (keyboard: Shift+F10 / Menu key). */
  openContextMenuAtCursor(){
    const item = this.actualContent[this.cursor];
    const row = this.rootRef.current?.querySelector(`[data-idx="${this.cursor}"]`);
    const root = this.rootRef.current;
    if(!item || !row || !root) return;
    const r = row.getBoundingClientRect();
    const o = root.getBoundingClientRect();
    this.contextMenuData = {x: r.left - o.left + 24, y: r.bottom - o.top, show: true, info: item};
    this.forceUpdate();
  }
  //*---- Inline rename ----
  startRename(index: number){
    const item = this.actualContent[index];
    if(!item) return;
    this.contextMenuData.show = false;
    this.cursor = index;
    this.renaming = {index, value: item.name, error: ""};
    this.forceUpdate();
  }
  validateName(index: number, value: string): string {
    const name = value.trim();
    if(name == "") return "El nombre no puede estar vacío";
    if(/[\/\\:*?"<>|]/.test(name)) return 'Caracteres no permitidos: / \\ : * ? " < > |';
    if(name == "." || name == "..") return "Nombre no válido";
    const clash = this.actualContent.some((e, i) => i != index && e.name.toLowerCase() == name.toLowerCase());
    if(clash) return "Ya existe un elemento con ese nombre";
    return "";
  }
  cancelRename(){
    if(!this.renaming) return;
    this.renaming = null;
    this.forceUpdate();
    this.focusRoot();
  }
  commitRename(){
    const r = this.renaming;
    if(!r) return;
    const item = this.actualContent[r.index];
    const name = r.value.trim();
    if(!item || name == item.name || this.validateName(r.index, name) != ""){
      this.cancelRename();
      return;
    }
    this.renaming = null;
    this.pendingCursorName = name;
    this.rename(item.route, name);
    this.forceUpdate();
    this.focusRoot();
  }
  renameInput(index: number){
    const r = this.renaming!;
    const isFile = this.actualContent[index]?.type == "file";
    return (
      <input
        className={'mx-2 my-auto grow min-w-0 bg-neutral-900 text-white px-1 outline-none border ' + (r.error ? "border-red-500" : "border-sky-400")}
        value={r.value}
        title={r.error}
        spellCheck={false}
        ref={el => {
          //*Focus + preselect once (files: name without extension, like Windows)
          if(el && !el.dataset.init){
            el.dataset.init = "1";
            el.focus();
            const dot = el.value.lastIndexOf(".");
            el.setSelectionRange(0, isFile && dot > 0 ? dot : el.value.length);
          }
        }}
        onClick={e => e.stopPropagation()}
        onDoubleClick={e => e.stopPropagation()}
        onContextMenu={e => e.stopPropagation()}
        onChange={e => {
          if(!this.renaming) return;
          this.renaming.value = e.target.value;
          this.renaming.error = this.validateName(index, e.target.value);
          this.forceUpdate();
        }}
        onKeyDown={e => {
          e.stopPropagation();
          if(e.key == "Enter"){ e.preventDefault(); if(!this.renaming?.error) this.commitRename(); }
          else if(e.key == "Escape"){ e.preventDefault(); this.cancelRename(); }
        }}
        onBlur={() => this.commitRename()}
      />
    );
  }
  //*---- Keyboard ----
  onKeyDown(e: React.KeyboardEvent){
    //*Viewer keys bubble up here: let the viewer own the keyboard while open
    if(this.selected.show || this.renaming || isDialogOpen()) return;
    const t = e.target as HTMLElement;
    if(t.tagName == "INPUT" || t.tagName == "TEXTAREA" || t.isContentEditable) return;
    if(e.ctrlKey || e.metaKey) return;
    const n = this.actualContent.length;
    let handled = true;
    if(this.contextMenuData.show){
      if(e.key == "Escape"){ this.contextMenuData.show = false; this.forceUpdate(); }
      else handled = false;
    }
    else if(e.altKey){
      if(e.key == "ArrowUp") this.goUp();
      else handled = false;
    }
    else switch(e.key){
      case "ArrowDown": this.moveCursor(this.cursor < 0 ? 0 : this.cursor + 1); break;
      case "ArrowUp": this.moveCursor(this.cursor < 0 ? 0 : this.cursor - 1); break;
      case "Home": this.moveCursor(0); break;
      case "End": this.moveCursor(n - 1); break;
      case "PageDown": this.moveCursor(this.cursor + 10); break;
      case "PageUp": this.moveCursor(this.cursor - 10); break;
      case "Enter": if(this.cursor >= 0) this.openItem(this.cursor); break;
      case "Backspace": this.goUp(); break;
      case "F2": if(this.cursor >= 0) this.startRename(this.cursor); break;
      case "Delete": if(this.actualContent[this.cursor]) this.confirmDelete(this.actualContent[this.cursor]); break;
      case "F5": this.getHierarchy(); break;
      case "ContextMenu": this.openContextMenuAtCursor(); break;
      case "F10": if(e.shiftKey) this.openContextMenuAtCursor(); else handled = false; break;
      default:
        //*Type-ahead: jump to the first name starting with what was typed
        if(e.key.length == 1 && /\S/.test(e.key)){
          const now = performance.now();
          this.typeAhead.text = (now - this.typeAhead.time > 700 ? "" : this.typeAhead.text) + e.key.toLowerCase();
          this.typeAhead.time = now;
          const prefix = this.typeAhead.text;
          const found = this.actualContent.findIndex(el => el.name.toLowerCase().startsWith(prefix));
          if(found >= 0) this.moveCursor(found);
        }else handled = false;
    }
    if(handled){ e.preventDefault(); e.stopPropagation(); }
  }
  upperControls(){
    return (
      <div className='flex flex-row'>
        <Button1 text="Reload" action={()=>{this.getHierarchy()}}/>
        <div className='mx-2 my-auto flex flex-row'>
          <div className='text-bold my-1 ml-2 mr-4 cursor-pointer' title="Subir (Backspace)" onClick={()=>{this.goUp();}}>{"<"}</div>
          <div className='border-2 border-gray-200 my-auto'>
            {this.actualRoute}
          </div>
        </div>
      </div>
    );
  }
  rightControls(){
    if(this.numericalRoute.length>0){
      const nDirs = this.actualContent.filter(e => {return e.type == "dir"}).length;
      const nFiles = this.actualContent.length - nDirs;
      return (
        <div className='w-64 h-full border-l pl-3 ml-3'>
          {this.actualRoute.split("/").at(-1)}
          <div className='text-xs'>
            Content: {nDirs} folders, {nFiles} files
          </div>
          <MenuButton 
            text={"Create file"}
            action={()=>{
              promptDialog({
                icon: "📄",
                title: "Nuevo archivo",
                subtitle: "En " + this.actualRoute,
                label: "Nombre del archivo",
                placeholder: "escena.txt",
                confirmText: "Crear",
                validate: v => this.validateName(-1, v) || null,
              }).then((name) => {
                if (name) this.createFile(this.actualRoute,name);
              });
            }}/>
          <MenuButton 
            text={"Create dir"}
            action={()=>{
              promptDialog({
                icon: "📁",
                title: "Nueva carpeta",
                subtitle: "En " + this.actualRoute,
                label: "Nombre de la carpeta",
                confirmText: "Crear",
                validate: v => this.validateName(-1, v) || null,
              }).then((name) => {
                if (name) this.createDir(this.actualRoute,name);
              });
            }}/>
          <MenuButton
            text='Show in explorer'
            action={()=>{
              OpenFileExplorer(this.actualRoute);
            }}
          />
        </div>
      )
    }
  }
  setSelected(index){
    const info = this.actualContent[index];
    const src = info.route.replace("./",window.workRoute);
    this.selected = {
      name:info.name,
      route:info.route,
      mime:info.mime.split("/")[0],
      src:src,
      show:true,
      index:this.fileIndexReverse[index],
      actualContentLength:this.fileIndexList.length};
    this.forceUpdate();
  }
  contextMenu(){
    if(this.contextMenuData.show){
      const info = this.contextMenuData.info;
      return(
        <div className='h-full w-full absolute' onClick={()=>{this.contextMenuData.show = false; this.forceUpdate(); this.focusRoot();}}>
          <div
            className='absolute bg-black bg-opacity-75 border p-1'
            style={{height:"auto",width:"250px",left:this.contextMenuData.x+"px",top:this.contextMenuData.y+"px"}}>
            <MenuButton
              text={"Rename (F2)"}
              action={()=>{
                //*Deferred: the overlay click closing the menu would steal focus from the input
                const idx = this.actualContent.indexOf(info);
                setTimeout(()=>this.startRename(idx), 0);
              }}/>
            <MenuButton text={"Copy"}/>
            <MenuButton text={"Cut"}/>
            <MenuButton text="Donwload"
              action={()=>{
                this.download(info.route,info.type);
              }}
            />
            <MenuButton text={"Delete (Supr)"}
            action={()=>{
              this.confirmDelete(info);
            }}/>
          </div>
        </div>
      );
    }
  }
  openContextMenu(e,resInfo){
    e.preventDefault();
    const offset = $("#"+this.id).offset();
    this.contextMenuData.x = e.clientX -=offset.left;
    this.contextMenuData.y = e.clientY -=offset.top;
    this.contextMenuData.show = true;
    this.contextMenuData.info = resInfo;
    this.forceUpdate();
  }
  res(resInfo,index:number){
    const isCursor = index == this.cursor;
    const isRenaming = this.renaming?.index == index;
    const rowClass = 'flex flex-row border-2 my-2 mr-3 h-9 cursor-pointer ' +
      (isCursor ? 'bg-sky-800/60 border-sky-400' : 'border-gray-200');
    const onContextMenu = (e: React.MouseEvent) => {
      if(isRenaming) return;
      this.cursor = index;
      this.openContextMenu(e,resInfo);
    };
    if(resInfo.type == "dir"){
      return (
        <div
          key={index}
          data-idx={index}
          className={rowClass}
          onContextMenu={onContextMenu}
          onClick={()=>{ if(!isRenaming) this.enterDir(index); }}>
          <IconButton icon="folder" style="flex-none h-6 w-6 m-1"/>
          {isRenaming ? this.renameInput(index) : <div className='mx-2 my-auto'>{resInfo.name}</div>}
        </div>
      )
    }
    if(resInfo.type == "file"){
      return(
        <div
          key={index}
          data-idx={index}
          className={rowClass}
          onClick={()=>{ if(!isRenaming){ this.cursor = index; this.setSelected(resInfo.index); } }}
          onContextMenu={onContextMenu}
          >
          <IconButton icon="file" style="flex-none h-6 w-6 m-1"/>
          {isRenaming ? this.renameInput(index) : <>
            <div className='mx-2 my-auto truncate'>{resInfo.name}</div>
            <div className='mx-2 my-auto grow'/>
          </>}
          <div className='mx-2 my-auto flex-none'>{byteSize(resInfo.size ?? 0).toString()}</div>
        </div>
      );
    }
  }
  shortcutsBar(){
    const kbd = (k: string) => <kbd className='px-1.5 py-px rounded border border-neutral-500 bg-neutral-800 text-neutral-200 font-mono text-[10px]'>{k}</kbd>;
    const items: Array<[string, string]> = this.renaming
      ? [["Enter", "guardar"], ["Esc", "cancelar"]]
      : [["↑↓", "mover"], ["Enter", "abrir"], ["⌫", "subir"], ["F2", "renombrar"], ["Supr", "borrar"], ["F5", "recargar"], ["a-z", "buscar"]];
    return (
      <div className='flex flex-row flex-wrap gap-x-3 gap-y-1 px-3 py-1 border-t border-neutral-700 text-[11px] text-neutral-400 select-none'>
        {items.map(([k, label]) => <span key={k} className='flex flex-row items-center gap-1'>{kbd(k)}{label}</span>)}
      </div>
    );
  }
  renderMultimedia(){
    if(this.selected.show){
      return(
        <Multimedia 
          key={this.selected.route}
          setSelected={(indexFiles:number)=>{
            this.selected.show = false;
            this.forceUpdate(()=>{
              this.setSelected(this.fileIndexList[indexFiles]);
              this.selected.show = true;
              this.forceUpdate();
            });
          }} 
          info={this.selected} 
          show={this.selected.show} 
          close={()=>{
            //*Cursor follows the last viewed file (Alt+←/→ may have changed it)
            const viewed = this.fileIndexList[this.selected.index];
            if(viewed !== undefined) this.cursor = viewed;
            this.selected.show = false;
            this.forceUpdate(()=>this.focusRoot());
          }}
        />
      );
    }
  }
  render(){
    return(
      <div
        className='text-white m-1 h-full flex flex-col relative overflow-hidden outline-none'
        id={this.id}
        ref={this.rootRef}
        tabIndex={-1}
        onKeyDown={(e)=>this.onKeyDown(e)}
        //*Zona de drop de archivos del SO: la copia la dispara onFilesDropped.
        data-file-drop-target
        onDragOver={(e)=>{e.preventDefault();}}
        onDrop={(e)=>{e.preventDefault();}}>
        {this.upperControls()}
        <div className='w-full h-1 border-t pt-1 mt-1'/>
        <div className='relative w-full overflow-hidden h-full'>
          <div className='flex flex-row grow h-full'>
            <div className='grow h-full overflow-y-auto ml-3'>
              {this.actualContent.map((el,index: number)=>{return this.res(el,index)})}
            </div>
            {this.rightControls()}
          </div>
        </div>
        {this.shortcutsBar()}
        {this.contextMenu()}
        <Loading 
          hide={this.uploadProgress.inStack <=1} 
          text={`Uploading progress: left ${this.uploadProgress.inStack}`}/>
        {this.renderMultimedia()}
      </div>
    );
  }
}
export {FileExplorer}