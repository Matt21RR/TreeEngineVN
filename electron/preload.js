// Puente minimo hacia el renderer (lo usa frontend/src/backend.ts).
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("treeBackend", {
  baseUrl: ipcRenderer.sendSync("backend-url"),
  toggleFullscreen: () => ipcRenderer.invoke("toggle-fullscreen"),
  openPath: (target) => ipcRenderer.invoke("open-path", target),
  // Ruta real de un File soltado desde el SO (para copiarlo en Go).
  pathForFile: (file) => webUtils.getPathForFile(file),
});
