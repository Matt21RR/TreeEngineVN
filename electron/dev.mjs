// npm run dev: modo desarrollo del shell Electron en un solo comando.
// Compila el sidecar Go para este SO, arranca Vite (o reutiliza uno que ya
// este corriendo en el puerto) y abre Electron apuntando a el. Al cerrar
// Electron (o con Ctrl+C) se detiene todo.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(here, "..", "frontend");
const PORT = Number(process.env.VITE_PORT ?? 5173);
const DEV_URL = `http://127.0.0.1:${PORT}`; // vite.config.js fija host 127.0.0.1

//*El binario de Electron lo baja su postinstall, que npm a veces no ejecuta:
//si falta, se descarga aqui.
const require = createRequire(import.meta.url);
let electronBinary;
try {
  electronBinary = require("electron");
} catch {
  console.log("Falta el binario de Electron: descargandolo...");
  execFileSync(process.execPath, ["install.js"], { cwd: path.join(here, "node_modules", "electron"), stdio: "inherit" });
  delete require.cache[require.resolve("electron")];
  electronBinary = require("electron");
}
let shuttingDown = false;

function isUp(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(true); });
    req.on("error", () => resolve(false));
    req.setTimeout(1000, () => { req.destroy(); resolve(false); });
  });
}

async function waitFor(url, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await isUp(url)) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

execFileSync(process.execPath, [path.join(here, "build-sidecar.mjs")], { stdio: "inherit" });

let vite = null;
if (await isUp(DEV_URL)) {
  console.log(`Reutilizando el servidor de Vite en ${DEV_URL}`);
} else {
  const viteBin = path.join(frontendDir, "node_modules", "vite", "bin", "vite.js");
  vite = spawn(process.execPath, [viteBin, "--port", String(PORT), "--strictPort"], {
    cwd: frontendDir,
    stdio: "inherit",
  });
  vite.on("exit", (code) => {
    if (code && !shuttingDown) { console.error(`Vite termino (code=${code})`); process.exit(code); }
  });
  if (!(await waitFor(DEV_URL, 30000))) {
    console.error("Vite no respondio a tiempo");
    vite.kill();
    process.exit(1);
  }
}

//*Argumentos extra para Electron: npm run dev -- --remote-debugging-port=9333
const electron = spawn(electronBinary, [".", ...process.argv.slice(2)], {
  cwd: here,
  stdio: "inherit",
  env: { ...process.env, ELECTRON_DEV_URL: DEV_URL },
});

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!electron.killed && electron.exitCode === null) electron.kill();
  if (vite && vite.exitCode === null) vite.kill();
  process.exit(code ?? 0);
}

electron.on("exit", (code) => shutdown(code));
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
