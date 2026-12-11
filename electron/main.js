// Shell de Electron para TreeEngineVN (pensado para Linux, donde WebKitGTK no
// expone WebGPU; en Windows se sigue usando Wails). Lanza el backend Go como
// sidecar (cmd/sidecar) y sirve frontend/dist por el protocolo app://.
const { app, BrowserWindow, protocol, net, ipcMain, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { pathToFileURL } = require("node:url");

const PLATFORM_DIR = { win32: "win", linux: "linux", darwin: "mac" }[process.platform];
const SIDECAR_NAME = process.platform === "win32" ? "treeengine-backend.exe" : "treeengine-backend";
const READY_PREFIX = "TREEENGINE_READY ";
const READY_TIMEOUT_MS = 10000;

//*Rutas: en desarrollo todo sale del repo; empaquetado, de resources/ y la
//carpeta del juego (./game) va junto al ejecutable (o junto al .AppImage).
const repoRoot = path.resolve(__dirname, "..");
const distDir = app.isPackaged ? path.join(process.resourcesPath, "dist") : path.join(repoRoot, "frontend", "dist");
const sidecarPath = app.isPackaged
  ? path.join(process.resourcesPath, SIDECAR_NAME)
  : path.join(__dirname, "resources", PLATFORM_DIR, SIDECAR_NAME);
const gameRoot = process.env.TREEENGINE_ROOT
  || (app.isPackaged
    ? path.dirname(process.env.APPIMAGE || process.execPath)
    : repoRoot);

//*WebGPU: en Linux Chromium lo trae tras flag y necesita Vulkan.
app.commandLine.appendSwitch("enable-unsafe-webgpu");
if (process.platform === "linux") {
  app.commandLine.appendSwitch("enable-features", "Vulkan");
}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let sidecar = null;
let backendUrl = null;
let mainWindow = null;

function startSidecar() {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(sidecarPath)) {
      reject(new Error(`No se encontro el backend: ${sidecarPath}\n(ejecuta "npm run sidecar" en electron/)`));
      return;
    }
    //*Un tar.gz generado en Windows no conserva el bit de ejecucion.
    if (process.platform !== "win32") {
      try { fs.accessSync(sidecarPath, fs.constants.X_OK); }
      catch { try { fs.chmodSync(sidecarPath, 0o755); } catch { /* sin permisos: fallara el spawn con mensaje claro */ } }
    }
    const child = spawn(sidecarPath, ["--root", gameRoot, "--exit-on-stdin-close"], {
      stdio: ["pipe", "pipe", "inherit"],
      windowsHide: true,
    });
    sidecar = child;

    const timer = setTimeout(() => reject(new Error("El backend no respondio a tiempo")), READY_TIMEOUT_MS);
    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      if (!backendUrl && line.startsWith(READY_PREFIX)) {
        backendUrl = line.slice(READY_PREFIX.length).trim();
        clearTimeout(timer);
        resolve(backendUrl);
        return;
      }
      console.log("[backend]", line);
    });
    child.on("error", (err) => { clearTimeout(timer); reject(err); });
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      sidecar = null;
      if (!backendUrl) {
        reject(new Error(`El backend termino al arrancar (code=${code}, signal=${signal})`));
      } else if (!app.isQuitting) {
        dialog.showErrorBox("TreeEngineVN", `El backend se detuvo inesperadamente (code=${code}).`);
        app.quit();
      }
    });
  });
}

function stopSidecar() {
  if (!sidecar) return;
  //*Cerrar stdin basta (--exit-on-stdin-close); kill por si acaso.
  sidecar.stdin.end();
  sidecar.kill();
  sidecar = null;
}

function registerAppProtocol() {
  protocol.handle("app", (request) => {
    const { pathname } = new URL(request.url);
    const requested = path.normalize(path.join(distDir, decodeURIComponent(pathname)));
    const insideDist = requested.startsWith(distDir + path.sep) || requested === distDir;
    const file = insideDist && fs.existsSync(requested) && fs.statSync(requested).isFile()
      ? requested
      : path.join(distDir, "index.html");
    return net.fetch(pathToFileURL(file).toString());
  });
}

function registerIpc() {
  ipcMain.on("backend-url", (event) => { event.returnValue = backendUrl; });
  ipcMain.handle("toggle-fullscreen", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) win.setFullScreen(!win.isFullScreen());
  });
  ipcMain.handle("open-path", async (_event, target) => {
    const resolved = path.resolve(gameRoot, String(target));
    //*En Linux shell.openPath no reporta rutas inexistentes: se comprueba antes.
    if (!fs.existsSync(resolved)) throw new Error(`No existe: ${resolved}`);
    const error = await shell.openPath(resolved);
    if (error) throw new Error(error);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: "TreeEngineVN",
    width: 800,
    height: 600,
    backgroundColor: "#1b2636",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const devUrl = process.env.ELECTRON_DEV_URL;
  mainWindow.loadURL(devUrl || "app://treeengine/index.html");
}

app.whenReady().then(async () => {
  try {
    await startSidecar();
  } catch (err) {
    dialog.showErrorBox("TreeEngineVN", `No se pudo iniciar el backend.\n\n${err.message}`);
    app.exit(1);
    return;
  }
  console.log("Backend:", backendUrl, "| juego:", gameRoot);
  registerAppProtocol();
  registerIpc();
  createWindow();
});

app.on("before-quit", () => { app.isQuitting = true; stopSidecar(); });
app.on("window-all-closed", () => app.quit());
process.on("exit", stopSidecar);
