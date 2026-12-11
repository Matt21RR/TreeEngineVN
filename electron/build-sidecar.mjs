// Compila el backend Go (cmd/sidecar) para el shell de Electron, sin CGO, asi
// que funciona en compilacion cruzada desde cualquier SO.
//   node build-sidecar.mjs            -> SO actual
//   node build-sidecar.mjs linux      -> resources/linux/treeengine-backend
//   node build-sidecar.mjs win        -> resources/win/treeengine-backend.exe
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");

const TARGETS = {
  linux: { goos: "linux", exe: "treeengine-backend" },
  win: { goos: "windows", exe: "treeengine-backend.exe" },
  mac: { goos: "darwin", exe: "treeengine-backend" },
};
const CURRENT = { win32: "win", linux: "linux", darwin: "mac" }[process.platform];

const target = process.argv[2] ?? CURRENT;
if (!TARGETS[target]) {
  console.error(`Destino desconocido: ${target} (usa: ${Object.keys(TARGETS).join(", ")})`);
  process.exit(1);
}
const goarch = process.env.GOARCH ?? (process.arch === "arm64" ? "arm64" : "amd64");
const output = path.join(here, "resources", target, TARGETS[target].exe);

console.log(`go build ./cmd/sidecar -> ${path.relative(repoRoot, output)} (${TARGETS[target].goos}/${goarch})`);
execFileSync("go", ["build", "-trimpath", "-ldflags=-s -w", "-o", output, "./cmd/sidecar"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, GOOS: TARGETS[target].goos, GOARCH: goarch, CGO_ENABLED: "0" },
});
