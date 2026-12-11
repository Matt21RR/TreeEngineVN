# TreeEngineVN

![TreeEngineVN Screenshot](docs/screenshots/presentation.png)

## About

TreeEngineVN is a game engine built on web technologies for making visual novels. Games made with it run as desktop applications, not as webpages. Rendering uses WebGPU and supports 2D sprites and 3D models. The engine interprets and runs its own scripting language for game logic, and that language can call JavaScript code. A Go backend manages the multimedia resources on disk.

Each platform uses a different desktop shell:
- **Windows:** [Wails v3](https://v3.wails.io) with WebView2, which keeps the executable much smaller than bundling a browser.
- **Linux:** Electron with the Go backend as a sidecar process, because WebKitGTK does not expose WebGPU (see [Why Linux uses Electron](#why-linux-uses-electron)).

## Features
- WebGPU renderer: 2D sprites on a world plane that the camera can rotate, anisotropic filtering, and post effects (SSAO, blur, RGB split)
- 3D models in GLB format, with LOD and loading in web workers
- Custom scripting language for game logic that can call JavaScript code
- Script Graph: a visual node editor for game scripts
- Development tools: file and multimedia explorer, texture, model and trigger editors, and an in-app guide
- Resource management for textures, scripts, sounds and models
- Windows (Wails v3) and Linux (Electron); macOS is untested

## Documentation
![Editor Screenshot](docs/screenshots/editor.png)

- [Scripting reference](docs/scriptingDoc.md): the engine's scripting language
- [First steps](docs/guide.md): project structure and how to set up a game
- [Wails 2 → 3 migration notes](docs/migracionWails3.md) (Spanish): how the Windows build was moved to Wails v3

## Setup
One command checks everything the project needs, installs whatever can be installed unattended, and prepares the project: it installs the dependencies of `frontend/` and `electron/` (skipping any `node_modules` that is already up to date), makes sure the Electron binary is downloaded, and creates the `game/` folder if it is missing:

| OS | Command |
|---|---|
| Windows | `.\setup.ps1` (or `setup.cmd` if PowerShell blocks scripts) |
| Linux / macOS | `sh ./setup.sh` |

Dependencies are installed with `npm ci`, which installs exactly the versions in `package-lock.json` and fails if the lockfile does not match `package.json`. To add or upgrade a dependency, run `npm install <pkg>` and commit the updated `package-lock.json`. If you regenerate the frontend lockfile, do it on Linux (`npm install --package-lock-only`): npm on Windows drops some optional WebAssembly packages from Tailwind (`@emnapi/*`, `@napi-rs/wasm-runtime`), and then `npm ci` fails on Linux. If you did run `npm install` on Windows, check `git diff frontend/package-lock.json` and restore any of those entries that disappeared.

Flags: `--check` (only report, install nothing), `--yes` (install without asking), `--skip-electron`. It is safe to run again, and it exits with a non-zero code when something required is still missing, so it also works in CI.

What it handles:
- **Windows:** Go, Node.js 22 and WebView2 through winget, and the Wails v3 CLI (`wails3`) through `go install`. The project needs Go 1.26; an older Go downloads it automatically (`GOTOOLCHAIN=auto`).
- **Linux:** Go and Node.js 22, without root. If you use nvm, Node is installed with `nvm install 22` and your nvm default is left alone; run `nvm use` inside the repo (it reads `.nvmrc`). Without nvm, Node goes in `~/.local`. It also installs Electron runtime libraries, FUSE 2 (AppImage) and Vulkan with the distro package manager (apt, dnf, pacman or zypper; it uses `sudo` and asks for the password once). It also configures `chrome-sandbox` when the kernel requires it.
- **macOS** (untested): Wails v3 CLI; it points you to `xcode-select --install`.

## Game folder
The game lives in `game/`. The entry point is `main.txt`. Each asset folder has a JSON index that maps resource names to file paths. The engine tools can generate these indexes.

```
game/
├── main.txt
├── textures/   textures.json + image files
├── scripts/    scripts.json  + script files
├── sounds/     sounds.json   + audio files
└── models/     models.json   + .glb files
```

See [First steps](docs/guide.md) for details.

## Project layout
```
main.go, app.go          Wails entry point and the App service (the methods the frontend calls)
workdir_*.go             production builds change to the executable's folder to find ./game
backend/                 Go backend shared by Wails and the sidecar (Api, Request, ScanFiles)
cmd/sidecar/             HTTP version of the backend for the Electron shell
cmd/devsetup/            environment setup run by setup.ps1 / setup.cmd / setup.sh
frontend/src/engine/     renderer, script interpreter and engine logic
frontend/src/tools/      development tools (explorers, editors, Script Graph, guide)
frontend/src/backend.ts  single entry point from the frontend to the Go backend
electron/                Linux shell (Electron + sidecar)
build/, Taskfile.yml     Wails v3 build configuration
docs/                    documentation
```

## Commands
| | Windows (Wails v3) | Linux (Electron) |
|---|---|---|
| Development | `wails3 dev` | `cd electron && npm run dev` (with nvm: `nvm use` first) |
| Production | `wails3 build` (installer: `wails3 package`) | `cd electron && npm run dist:linux` |

Production builds read `./game` relative to the executable. Copy the `game/` folder next to `bin/TreeEngineVN.exe` (Windows) or next to the `treeengine` executable (Linux). On Linux you can override the location with `TREEENGINE_ROOT=/path/to/root`.

## Windows build (Wails v3)
- `wails3 dev` starts Vite on `127.0.0.1:9245`, builds a development executable and runs `bin/TreeEngineVN.exe` from the repository root, so it uses the `game/` folder of the repo. It rebuilds and restarts the app when Go files change; frontend changes reload through Vite. `vite.config.js` pins the host to `127.0.0.1` because the Wails dev proxy only connects over IPv4.
- `wails3 build` runs `npm ci` (only when `package.json` or the lockfile changed), `vite build` and `go build -tags production`, and writes `bin/TreeEngineVN.exe`. The `production` tag makes the executable look for `./game` next to itself (`workdir_production.go`).
- `wails3 package` builds an NSIS installer. It needs `makensis` on the `PATH`, which the setup does not install.

The frontend calls Go by name with `Call.ByName("main.App.<Method>")` from `@wailsio/runtime` (see `frontend/src/backend.ts`), so the build does not generate `frontend/bindings`.

Configuration lives in `Taskfile.yml` and `build/` (Wails v3 has no `wails.json`). `build/config.yml` holds the application metadata; after changing it, run `wails3 task common:update:build-assets` to regenerate the files derived from it (`build/windows/info.json`, the Windows manifest, the NSIS helpers and the macOS plists). That command also recreates `build/ios/` and `build/linux/`, which this project does not use; delete them. The Windows icon is generated from `build/appicon.png`.

To debug the page with DevTools, start the app with `TREEENGINE_WEBVIEW2_ARGS=--remote-debugging-port=9222` (in PowerShell: `$env:TREEENGINE_WEBVIEW2_ARGS="--remote-debugging-port=9222"`) and open `http://127.0.0.1:9222` in Edge or Chrome. Tools like Playwright can attach with `connectOverCDP`. Wails v3 clears the standard `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` variable, so it has no effect.

## Why Linux uses Electron
On Linux, Wails uses WebKitGTK, which does not expose WebGPU. The Linux build therefore uses an Electron shell (`electron/`) that ships Chromium. The Go backend runs as a separate process (`cmd/sidecar`) that Electron launches and talks to over HTTP on `127.0.0.1`. The frontend reaches either backend through `frontend/src/backend.ts`. Any new backend method must be added to `app.go`, to the `dispatch` switch in `cmd/sidecar/main.go`, and to `backend.ts`.

- `npm run dev` in `electron/` builds the sidecar, starts Vite (or reuses a running one) and opens Electron. Closing the window stops everything. It also works on Windows, which is useful for testing the Linux shell.
- `npm run dist:linux` builds the frontend and the sidecar and produces `electron/dist/treeengine-vn-<version>.tar.gz`. The sidecar does not use CGO, so this also works from Windows.

Running the Linux package:
- **tar.gz:** extract it, put `game/` next to it, and run `sh ./TreeEngineVN.sh`. The launcher restores the executable bits (a tarball built on Windows loses them). On distros that restrict user namespaces (Ubuntu 24.04+), if `chrome-sandbox` is not set up, it starts with `--no-sandbox` and prints how to enable the sandbox: `sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.
- **AppImage:** run it directly; `game/` goes next to the `.AppImage`. Build it with `npm run dist:linux-appimage`, which only works on Linux/WSL because it needs symlinks.
- **WebGPU** on Linux needs working Vulkan drivers (`vulkaninfo --summary`).

## License
This project is licensed under the MIT License. See the LICENSE.txt file for details.

Vectors and icons by <a href="https://www.svgrepo.com" target="_blank">SVG Repo</a>
