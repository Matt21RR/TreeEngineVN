//*Adaptador del backend: una funcion por metodo de App (app.go), con la misma
//firma en todas las plataformas. Elige el transporte en cada llamada:
// - Stub de pruebas: window.go.main.App[metodo](...). Solo lo definen los
//   harnesses de src/dev/* (Wails v3 ya no expone window.go).
// - Electron (Linux): sidecar Go por HTTP (POST <baseUrl>/rpc/<metodo>), y
//   pantalla completa / abrir carpeta por el preload (electron/preload.js).
// - Wails v3 (Windows): Call.ByName("main.App.<metodo>") de @wailsio/runtime.
//   Se importa de forma dinamica para que Electron y vite puro no lo evaluen.
// - Ninguno (vite puro): la llamada de Wails falla y la promesa se rechaza.
//Si el metodo Go devuelve error, la promesa se rechaza con el mensaje (string)
//en todos los transportes.

interface TreeBackendBridge {
  baseUrl: string;
  toggleFullscreen(): Promise<void>;
  openPath(path: string): Promise<void>;
  pathForFile(file: File): string;
}

declare global {
  interface Window {
    go?: { main?: { App?: Record<string, (...args: unknown[]) => Promise<unknown>> } };
    treeBackend?: TreeBackendBridge;
  }
}

const testStub = () => window.go?.main?.App;

async function rpc<T>(bridge: TreeBackendBridge, method: string, args: unknown[]): Promise<T> {
  const response = await fetch(`${bridge.baseUrl}/rpc/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  const data = await response.json() as { result?: T; error?: string };
  if (data.error) { throw data.error; }
  return data.result as T;
}

async function wailsCall<T>(method: string, args: unknown[]): Promise<T> {
  const { Call } = await import("@wailsio/runtime");
  try {
    return await Call.ByName(`main.App.${method}`, ...args) as T;
  } catch (err) {
    if (err instanceof Call.RuntimeError) { throw err.message; }
    throw err;
  }
}

function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const stub = testStub();
  if (stub?.[method]) { return stub[method](...args) as Promise<T>; }
  const bridge = window.treeBackend;
  if (bridge) { return rpc<T>(bridge, method, args); }
  return wailsCall<T>(method, args);
}

//*Copia (en Go) archivos/carpetas del SO a dir. Devuelve los nombres copiados.
export function CopyFilesTo(paths: string[], dir: string): Promise<string[]> {
  return call("CopyFilesTo", paths, dir);
}

const DROP_TARGET_ATTRIBUTE = "data-file-drop-target";
const FILES_DROPPED_EVENT = "treeengine:files-dropped"; //*Igual que en main.go

//*Avisa cuando se sueltan archivos del SO sobre un elemento con el atributo
//data-file-drop-target, con sus rutas reales y el id de ese elemento.
// - Wails v3: Go recibe las rutas (EnableFileDrop) y las reenvia como evento.
// - Electron: las rutas salen del File del drop via webUtils (preload).
// - Stub de pruebas / vite puro: no hay rutas, no hace nada.
//Devuelve la funcion para cancelar la suscripcion.
export function onFilesDropped(cb: (paths: string[], targetId: string) => void): () => void {
  if (testStub()) { return () => {}; }
  const bridge = window.treeBackend;
  if (bridge) {
    const onDrop = (e: DragEvent) => {
      const target = (e.target as Element | null)?.closest?.(`[${DROP_TARGET_ATTRIBUTE}]`);
      const files = e.dataTransfer?.files;
      if (!target || !files || files.length == 0) { return; }
      const paths = [...files].map(f => bridge.pathForFile(f)).filter(p => p);
      if (paths.length > 0) { cb(paths, target.id); }
    };
    document.addEventListener("drop", onDrop);
    return () => document.removeEventListener("drop", onDrop);
  }
  let cancelled = false;
  let off: (() => void) | undefined;
  import("@wailsio/runtime").then(({ Events }) => {
    if (cancelled) { return; }
    off = Events.On(FILES_DROPPED_EVENT, (ev) => {
      const data = ev.data as { files?: string[]; targetId?: string } | undefined;
      if (data?.files?.length) { cb(data.files, data.targetId ?? ""); }
    });
  }).catch(() => {});
  return () => { cancelled = true; off?.(); };
}

export function FileExists(path: string): Promise<boolean> {
  return call("FileExists", path);
}

export function GetAssetBaseURL(): Promise<string> {
  return call("GetAssetBaseURL");
}

export function OpenFileExplorer(path: string): Promise<void> {
  if (!testStub() && window.treeBackend) { return window.treeBackend.openPath(path); }
  return call("OpenFileExplorer", path);
}

export function Request(request: Record<string, string>): Promise<any> {
  return call("Request", request);
}

export function RequestFile(path: string): Promise<string> {
  return call("RequestFile", path);
}

export function RequestFileWithMime(path: string): Promise<string> {
  return call("RequestFileWithMime", path);
}

export function ScanFiles(rootPath: string, typeFile: string): Promise<Record<string, string>> {
  return call("ScanFiles", rootPath, typeFile);
}

//*Sincronizacion de indices de assets (backend/ScanFiles/SyncIndex.go).
export type AssetIndexType = "texture" | "sound" | "model";
export type SyncStatus = "kept" | "added" | "removed" | "pathFixed" | "invalid";

export interface IndexEntry {
  key: string;
  path: string;
  raw?: unknown; //*Valor no string que se conserva tal cual
}

export interface SyncEntry extends IndexEntry {
  status: SyncStatus;
  prevPath?: string;
  wantedKey?: string;
  note?: string;
  candidates?: string[];
  suggested?: string;
}

export interface SyncReport {
  typeFile: AssetIndexType;
  dir: string;
  indexPath: string;
  indexExisted: boolean;
  scannedCount: number;
  entries: SyncEntry[];
  warnings: string[];
}

export function PlanAssetIndexSync(dir: string, typeFile: AssetIndexType): Promise<SyncReport> {
  return call("PlanAssetIndexSync", dir, typeFile);
}

export function ApplyAssetIndexSync(dir: string, typeFile: AssetIndexType, entries: IndexEntry[]): Promise<void> {
  return call("ApplyAssetIndexSync", dir, typeFile, entries);
}

export function ToggleFullscreen(): Promise<void> {
  if (!testStub() && window.treeBackend) { return window.treeBackend.toggleFullscreen(); }
  return call("ToggleFullscreen");
}
