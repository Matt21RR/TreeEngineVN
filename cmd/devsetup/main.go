// devsetup prepara el entorno de desarrollo de TreeEngineVN segun el SO:
// comprueba los programas necesarios, instala de forma desatendida lo que se
// pueda y prepara el proyecto (npm install, carpeta game/).
//
// Se lanza desde setup.ps1 / setup.cmd (Windows) o setup.sh (Linux/macOS),
// que antes se aseguran de que Go exista:
//
//	go run ./cmd/devsetup [--check] [--yes] [--skip-electron]
//
// Codigo de salida distinto de 0 si queda algun requisito obligatorio sin
// cumplir (sirve tambien para CI).
package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

// Estado de un requisito tras revisarlo.
type Status string

const (
	StatusOK        Status = "OK"
	StatusMissing   Status = "FALTA"
	StatusInstalled Status = "INSTALADO"
	StatusFailed    Status = "ERROR"
	StatusManual    Status = "MANUAL"
	StatusWarn      Status = "AVISO"
)

// Check es un requisito del entorno.
type Check struct {
	Name     string
	Optional bool                  // si falta, solo avisa (no cambia el codigo de salida)
	Probe    func() (bool, string) // ¿esta? + detalle (version, motivo)
	Install  func() error          // instalacion desatendida; nil si no hay
	Manual   func() string         // instrucciones si no se puede instalar solo
	status   Status
	detail   string
}

type options struct {
	checkOnly    bool
	yes          bool
	skipElectron bool
}

var opts options
var repoRoot string

func main() {
	flag.BoolVar(&opts.checkOnly, "check", false, "solo revisar, no instalar nada")
	flag.BoolVar(&opts.yes, "yes", false, "instalar sin preguntar")
	flag.BoolVar(&opts.skipElectron, "skip-electron", false, "no preparar el shell de Electron (electron/)")
	flag.Parse()

	var err error
	repoRoot, err = findRepoRoot()
	if err != nil {
		fatal(err.Error())
	}

	fmt.Printf("TreeEngineVN · preparacion del entorno (%s/%s)\n", runtime.GOOS, runtime.GOARCH)
	fmt.Println("Repositorio:", repoRoot)
	fmt.Println()

	checks := append(commonChecks(), platformChecks()...)
	for _, c := range checks {
		probe(c)
	}
	printTable(checks)

	pending := pendingInstalls(checks)
	if !opts.checkOnly && len(pending) > 0 {
		fmt.Println("\nSe va a instalar:")
		for _, c := range pending {
			fmt.Println("  -", c.Name)
		}
		if opts.yes || confirm("¿Continuar?") {
			for _, c := range pending {
				install(c)
			}
			fmt.Println()
			printTable(checks)
		}
	}

	projectOK := true
	if !opts.checkOnly {
		fmt.Println("\nPreparando el proyecto...")
		projectOK = setupProject()
	}

	failed := false
	for _, c := range checks {
		if !c.Optional && c.status != StatusOK && c.status != StatusInstalled {
			failed = true
		}
	}
	printManual(checks)

	fmt.Println()
	if failed || !projectOK {
		fmt.Println("✗ El entorno no esta completo (ver arriba).")
		os.Exit(1)
	}
	if opts.checkOnly {
		fmt.Println("✓ Requisitos del sistema OK. Ejecuta sin --check para preparar el proyecto (npm install).")
	} else {
		fmt.Println("✓ Entorno listo.")
	}
	printNextSteps()
}

// ---------- flujo ----------

func probe(c *Check) {
	ok, detail := c.Probe()
	c.detail = detail
	switch {
	case ok:
		c.status = StatusOK
	case c.Optional:
		c.status = StatusWarn
	default:
		c.status = StatusMissing
	}
}

func pendingInstalls(checks []*Check) []*Check {
	var out []*Check
	for _, c := range checks {
		if (c.status == StatusMissing || c.status == StatusWarn) && c.Install != nil {
			out = append(out, c)
		}
	}
	return out
}

func install(c *Check) {
	fmt.Printf("\n→ Instalando %s\n", c.Name)
	if err := c.Install(); err != nil {
		fmt.Println("  error:", err)
		c.status = StatusFailed
		c.detail = err.Error()
		return
	}
	ok, detail := c.Probe()
	c.detail = detail
	if ok {
		c.status = StatusInstalled
	} else {
		c.status = StatusFailed
		c.detail = "se instalo pero no se detecta: " + detail
	}
}

func printTable(checks []*Check) {
	width := 0
	for _, c := range checks {
		if len(c.Name) > width {
			width = len(c.Name)
		}
	}
	for _, c := range checks {
		status := c.status
		if (status == StatusMissing || status == StatusWarn || status == StatusFailed) && c.Install == nil && c.Manual != nil {
			status = StatusManual
		}
		fmt.Printf("  %-10s %-*s  %s\n", "["+string(status)+"]", width, c.Name, c.detail)
	}
}

// printManual separa lo que el propio setup puede instalar (si no se instalo
// por --check o porque no se confirmo) de lo que requiere un paso manual.
func printManual(checks []*Check) {
	var auto, manual []*Check
	for _, c := range checks {
		if c.status == StatusOK || c.status == StatusInstalled {
			continue
		}
		if c.Install != nil && c.status != StatusFailed {
			auto = append(auto, c)
		} else if c.Manual != nil {
			manual = append(manual, c)
		}
	}
	if len(auto) > 0 {
		fmt.Println("\nEl setup puede instalarlo automaticamente (ejecuta sin --check, o con --yes):")
		for _, c := range auto {
			fmt.Println("  -", c.Name)
		}
	}
	if len(manual) > 0 {
		fmt.Println("\nPasos manuales:")
		for _, c := range manual {
			fmt.Printf("  - %s:\n      %s\n", c.Name, strings.ReplaceAll(c.Manual(), "\n", "\n      "))
		}
	}
}

func printNextSteps() {
	fmt.Println("\nComandos:")
	if nvmDir() != "" {
		fmt.Printf("  (nvm) En cada terminal nueva, dentro del repo:  nvm use   (lee .nvmrc -> Node %d)\n", nodeMajor)
		fmt.Printf("        Para no repetirlo: nvm alias default %d   (cambia el Node por defecto de todas tus terminales)\n", nodeMajor)
	}
	switch runtime.GOOS {
	case "linux":
		fmt.Println("  Desarrollo:  cd electron && npm run dev")
		fmt.Println("  Produccion:  cd electron && npm run dist:linux")
	default:
		fmt.Println("  Desarrollo:  wails3 dev")
		fmt.Println("  Produccion:  wails3 build")
		if !opts.skipElectron {
			fmt.Println("  Shell Linux (Electron) en este SO:  cd electron && npm run dev")
			fmt.Println("  Paquete Linux desde aqui:           cd electron && npm run dist:linux")
		}
	}
}

// ---------- proyecto ----------

func setupProject() bool {
	ok := true
	if !npmInstall(filepath.Join(repoRoot, "frontend")) {
		ok = false
	}
	if !opts.skipElectron {
		electronDir := filepath.Join(repoRoot, "electron")
		if !npmInstall(electronDir) || !ensureElectronBinary(electronDir) {
			ok = false
		}
	}
	game := filepath.Join(repoRoot, "game")
	if _, err := os.Stat(game); os.IsNotExist(err) {
		if err := os.Mkdir(game, 0o755); err != nil {
			fmt.Println("  no se pudo crear game/:", err)
			ok = false
		} else {
			fmt.Println("  creada la carpeta game/")
		}
	}
	if !opts.skipElectron && !platformProjectSetup() {
		ok = false
	}
	return ok
}

// npmInstall instala las dependencias de dir solo si node_modules falta o es
// mas viejo que package.json / package-lock.json (idempotente).
// Con lockfile usa `npm ci`: instala exactamente las versiones del lockfile
// (falla si no coincide con package.json en vez de resolver otras versiones).
func npmInstall(dir string) bool {
	name := filepath.Base(dir)
	marker := filepath.Join(dir, "node_modules", ".package-lock.json")
	lock := filepath.Join(dir, "package-lock.json")
	if mi, err := os.Stat(marker); err == nil && !newerThan(mi, filepath.Join(dir, "package.json"), lock) {
		fmt.Printf("  %s/node_modules al dia\n", name)
		return true
	}

	args := []string{"install", "--no-fund", "--no-audit"}
	if _, err := os.Stat(lock); err == nil {
		args[0] = "ci"
	}
	fmt.Printf("  npm %s en %s/\n", args[0], name)
	if err := runIn(dir, npmCommand(), args...); err != nil {
		fmt.Printf("  npm %s fallo en %s/: %v\n", args[0], name, err)
		if args[0] == "ci" {
			fmt.Printf("  (si cambiaste package.json, actualiza el lockfile con: cd %s && npm install)\n", name)
		}
		return false
	}
	return true
}

// newerThan: ¿alguno de los archivos es mas nuevo que ref?
func newerThan(ref os.FileInfo, paths ...string) bool {
	for _, p := range paths {
		if fi, err := os.Stat(p); err == nil && fi.ModTime().After(ref.ModTime()) {
			return true
		}
	}
	return false
}

// ensureElectronBinary: el binario de Electron lo descarga el postinstall del
// paquete, que npm a veces no ejecuta (p.ej. si el lockfile perdio la marca
// hasInstallScript). Si falta (path.txt), se ejecuta install.js a mano.
func ensureElectronBinary(electronDir string) bool {
	pkgDir := filepath.Join(electronDir, "node_modules", "electron")
	if _, err := os.Stat(filepath.Join(pkgDir, "path.txt")); err == nil {
		return true
	}
	fmt.Println("  falta el binario de Electron: descargandolo")
	if err := runIn(pkgDir, "node", "install.js"); err != nil {
		fmt.Println("  no se pudo descargar Electron:", err)
		return false
	}
	return true
}

// ---------- requisitos comunes ----------

// Node: minimo que exige Vite 8, y linea mayor que se instala si falta.
const (
	minNode   = "22.12.0"
	nodeMajor = 22
)

func commonChecks() []*Check {
	return []*Check{
		{
			Name: "Go >= 1.26",
			Probe: func() (bool, string) {
				//*setup.ps1/setup.sh ya garantizan Go; con GOTOOLCHAIN=auto, go.mod
				//descarga la version exacta si la instalada es mas vieja (Wails v3 pide 1.26).
				out, err := output("go", "env", "GOVERSION")
				if err != nil {
					return false, "no encontrado"
				}
				v := strings.TrimPrefix(strings.TrimSpace(out), "go")
				return versionAtLeast(v, "1.26.0"), v
			},
			Manual: func() string { return "Instala Go desde https://go.dev/dl/ (o vuelve a ejecutar setup)" },
		},
		{
			Name: "Node.js >= " + minNode + " + npm",
			Probe: func() (bool, string) {
				//*Con nvm, el Node que cuenta es el de nvm: en cada terminal
				//interactiva nvm se antepone al PATH (y el repo trae .nvmrc).
				if nvmDir() != "" {
					bin, v, ok := nvmNode()
					if !ok {
						return false, fmt.Sprintf("nvm sin Node %d (hay: %s)", nodeMajor, nvmVersionsList())
					}
					prependPath(bin)
					return true, v + " (nvm)"
				}
				v, err := nodeVersion()
				if err != nil {
					return false, "no encontrado"
				}
				if _, err := exec.LookPath(npmCommand()); err != nil {
					return false, v + " (sin npm)"
				}
				if !versionAtLeast(v, minNode) {
					return false, v + " (muy viejo)"
				}
				return true, v
			},
			Install: installNode,
			Manual:  func() string { return "Instala Node.js 22 LTS desde https://nodejs.org/" },
		},
	}
}

func nodeVersion() (string, error) {
	out, err := output("node", "--version")
	if err != nil {
		return "", err
	}
	return strings.TrimPrefix(strings.TrimSpace(out), "v"), nil
}

// wailsCheck: solo Windows/macOS (en Linux se usa Electron, no Wails).
// La CLI es wails3 (Wails v3), fijada a la version de go.mod.
func wailsCheck() *Check {
	want := wailsVersionFromGoMod()
	return &Check{
		Name: "Wails CLI " + want,
		Probe: func() (bool, string) {
			bin := wailsBinary()
			if bin == "" {
				return false, "no encontrado"
			}
			//*wails3 escribe la version en stderr (wails v2 lo hacia en stdout).
			raw, err := exec.Command(bin, "version").CombinedOutput()
			if err != nil {
				return false, "no responde"
			}
			out := string(raw)
			v := strings.TrimSpace(out)
			if fields := strings.Fields(v); len(fields) > 0 {
				v = fields[0]
			}
			if v != want {
				return false, v + " (se espera " + want + ")"
			}
			if _, err := exec.LookPath("wails3"); err != nil {
				return true, v + " (agrega " + filepath.Dir(bin) + " al PATH)"
			}
			return true, v
		},
		Install: func() error {
			return run("go", "install", "github.com/wailsapp/wails/v3/cmd/wails3@"+want)
		},
		Manual: func() string { return "go install github.com/wailsapp/wails/v3/cmd/wails3@" + want },
	}
}

func wailsBinary() string {
	if p, err := exec.LookPath("wails3"); err == nil {
		return p
	}
	gopath, err := output("go", "env", "GOPATH")
	if err != nil {
		return ""
	}
	name := "wails3"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	p := filepath.Join(strings.TrimSpace(gopath), "bin", name)
	if _, err := os.Stat(p); err == nil {
		return p
	}
	return ""
}

func wailsVersionFromGoMod() string {
	data, err := os.ReadFile(filepath.Join(repoRoot, "go.mod"))
	if err == nil {
		m := regexp.MustCompile(`github\.com/wailsapp/wails/v3\s+(v[0-9][^\s]*)`).FindSubmatch(data)
		if m != nil {
			return string(m[1])
		}
	}
	return "v3.1.0"
}

// ---------- utilidades ----------

func findRepoRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		//*Raiz = carpeta con go.mod y frontend/ (Wails v3 ya no usa wails.json).
		_, errMod := os.Stat(filepath.Join(dir, "go.mod"))
		_, errFront := os.Stat(filepath.Join(dir, "frontend", "package.json"))
		if errMod == nil && errFront == nil {
			return dir, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", fmt.Errorf("no se encontro la raiz del repositorio (go.mod + frontend/); ejecuta desde el proyecto")
		}
		dir = parent
	}
}

func npmCommand() string {
	if runtime.GOOS == "windows" {
		return "npm.cmd"
	}
	return "npm"
}

// run muestra y ejecuta un comando (sin shell), con la salida en la consola.
func run(name string, args ...string) error {
	return runIn("", name, args...)
}

func runIn(dir, name string, args ...string) error {
	fmt.Printf("  $ %s %s\n", name, strings.Join(args, " "))
	cmd := exec.Command(name, args...)
	cmd.Dir = dir
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Stdin = os.Stdin
	return cmd.Run()
}

func output(name string, args ...string) (string, error) {
	out, err := exec.Command(name, args...).Output()
	return string(out), err
}

func confirm(question string) bool {
	if !isTerminal() {
		fmt.Println(question, "(sin terminal interactiva: usa --yes para instalar)")
		return false
	}
	fmt.Print(question, " [s/N] ")
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil {
		//*Sin respuesta real (EOF, entrada cerrada): nunca se asume "si".
		fmt.Println()
		return false
	}
	line = strings.ToLower(strings.TrimSpace(line))
	return line == "s" || line == "si" || line == "sí" || line == "y" || line == "yes"
}

// prependPath agrega dir al PATH de este proceso (y de sus hijos).
func prependPath(dir string) {
	os.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
}

// versionAtLeast compara versiones tipo "22.12.0" / "1.24".
func versionAtLeast(have, want string) bool {
	h, w := parseVersion(have), parseVersion(want)
	for i := 0; i < 3; i++ {
		if h[i] != w[i] {
			return h[i] > w[i]
		}
	}
	return true
}

func parseVersion(v string) [3]int {
	var out [3]int
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	for i, part := range strings.SplitN(v, ".", 3) {
		digits := regexp.MustCompile(`^\d+`).FindString(part)
		out[i], _ = strconv.Atoi(digits)
	}
	return out
}

func fatal(msg string) {
	fmt.Fprintln(os.Stderr, "error:", msg)
	os.Exit(1)
}
