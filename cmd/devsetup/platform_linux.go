package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

// En Linux se usa el shell de Electron (WebKitGTK no expone WebGPU), asi que
// no hacen falta Wails ni GTK/WebKit de desarrollo: solo las librerias que
// necesita Chromium para ejecutarse, FUSE (AppImage) y Vulkan (WebGPU).

type pkgManager struct {
	name      string
	installed func(pkg string) bool
	available func(pkg string) bool
	install   []string // comando base; se agregan los paquetes
	groups    map[string][][]string
}

// Cada paquete es una lista de alternativas (la primera disponible gana),
// p.ej. Ubuntu 24.04 renombro libasound2 -> libasound2t64.
var managers = []pkgManager{
	{
		name: "apt-get",
		installed: func(p string) bool {
			out, err := output("dpkg-query", "-W", "-f=${Status}", p)
			return err == nil && strings.Contains(out, "install ok installed")
		},
		available: func(p string) bool {
			out, err := output("apt-cache", "show", "--no-all-versions", p)
			return err == nil && strings.Contains(out, "Package:")
		},
		install: []string{"env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "install", "-y", "--no-install-recommends"},
		groups: map[string][][]string{
			"electron": {{"libgtk-3-0t64", "libgtk-3-0"}, {"libnss3"}, {"libgbm1"}, {"libasound2t64", "libasound2"}, {"libxss1"}, {"libxtst6"}, {"xdg-utils"}},
			"fuse":     {{"libfuse2t64", "libfuse2"}},
			"vulkan":   {{"mesa-vulkan-drivers"}, {"vulkan-tools"}},
		},
	},
	{
		name:      "dnf",
		installed: rpmInstalled,
		available: func(string) bool { return true },
		install:   []string{"dnf", "install", "-y"},
		groups: map[string][][]string{
			"electron": {{"gtk3"}, {"nss"}, {"mesa-libgbm"}, {"alsa-lib"}, {"libXScrnSaver"}, {"libXtst"}, {"xdg-utils"}},
			"fuse":     {{"fuse-libs"}},
			"vulkan":   {{"mesa-vulkan-drivers"}, {"vulkan-tools"}},
		},
	},
	{
		name:      "pacman",
		installed: func(p string) bool { return exec.Command("pacman", "-Q", p).Run() == nil },
		available: func(string) bool { return true },
		install:   []string{"pacman", "-S", "--needed", "--noconfirm"},
		groups: map[string][][]string{
			"electron": {{"gtk3"}, {"nss"}, {"mesa"}, {"alsa-lib"}, {"libxss"}, {"libxtst"}, {"xdg-utils"}},
			"fuse":     {{"fuse2"}},
			"vulkan":   {{"vulkan-icd-loader"}, {"vulkan-tools"}},
		},
	},
	{
		name:      "zypper",
		installed: rpmInstalled,
		available: func(string) bool { return true },
		install:   []string{"zypper", "--non-interactive", "install"},
		groups: map[string][][]string{
			"electron": {{"libgtk-3-0"}, {"mozilla-nss"}, {"libgbm1"}, {"alsa"}, {"libXss1"}, {"libXtst6"}, {"xdg-utils"}},
			"fuse":     {{"libfuse2"}},
			"vulkan":   {{"libvulkan1"}, {"vulkan-tools"}},
		},
	},
}

func rpmInstalled(p string) bool { return exec.Command("rpm", "-q", p).Run() == nil }

func detectManager() *pkgManager {
	for i := range managers {
		if _, err := exec.LookPath(managers[i].name); err == nil {
			return &managers[i]
		}
	}
	return nil
}

func platformChecks() []*Check {
	pm := detectManager()
	if pm == nil {
		return []*Check{{
			Name:   "Gestor de paquetes",
			Probe:  func() (bool, string) { return false, "no se reconoce (apt, dnf, pacman, zypper)" },
			Manual: func() string { return "Instala las dependencias de ejecucion de Electron/Chromium de tu distro" },
		}}
	}
	return []*Check{
		packageCheck(pm, "Librerias de ejecucion de Electron", "electron", false),
		packageCheck(pm, "FUSE 2 (para generar/ejecutar AppImage)", "fuse", true),
		vulkanCheck(pm),
	}
}

// resolve elige, para cada paquete, la primera alternativa instalada o disponible.
func (pm *pkgManager) resolve(group string) (missing []string, all []string) {
	for _, alts := range pm.groups[group] {
		chosen := ""
		for _, p := range alts {
			if pm.installed(p) {
				chosen = p
				break
			}
		}
		if chosen != "" {
			all = append(all, chosen)
			continue
		}
		for _, p := range alts {
			if pm.available(p) {
				chosen = p
				break
			}
		}
		if chosen == "" {
			chosen = alts[0]
		}
		all = append(all, chosen)
		missing = append(missing, chosen)
	}
	return missing, all
}

func packageCheck(pm *pkgManager, name, group string, optional bool) *Check {
	return &Check{
		Name:     name,
		Optional: optional,
		Probe: func() (bool, string) {
			missing, _ := pm.resolve(group)
			if len(missing) == 0 {
				return true, "instaladas"
			}
			return false, "faltan: " + strings.Join(missing, " ")
		},
		Install: func() error {
			missing, _ := pm.resolve(group)
			return pm.runInstall(missing)
		},
		Manual: func() string {
			missing, _ := pm.resolve(group)
			return "sudo " + strings.Join(append(append([]string{}, pm.install...), missing...), " ")
		},
	}
}

func vulkanCheck(pm *pkgManager) *Check {
	return &Check{
		Name:     "Vulkan (necesario para WebGPU)",
		Optional: true,
		Probe: func() (bool, string) {
			out, err := output("vulkaninfo", "--summary")
			if err != nil {
				if _, lookErr := exec.LookPath("vulkaninfo"); lookErr != nil {
					return false, "vulkaninfo no instalado"
				}
				return false, "no hay dispositivo Vulkan usable (driver de GPU)"
			}
			for _, line := range strings.Split(out, "\n") {
				if _, device, found := strings.Cut(line, "deviceName"); found {
					_, device, _ = strings.Cut(device, "=")
					return true, strings.TrimSpace(device)
				}
			}
			return true, "disponible"
		},
		Install: func() error {
			missing, _ := pm.resolve("vulkan")
			if len(missing) == 0 {
				return fmt.Errorf("paquetes instalados, pero el driver de GPU no expone Vulkan")
			}
			return pm.runInstall(missing)
		},
		Manual: func() string {
			return "Instala el driver Vulkan de tu GPU (Mesa: mesa-vulkan-drivers; NVIDIA: driver propietario)"
		},
	}
}

var aptUpdated bool

func (pm *pkgManager) runInstall(pkgs []string) error {
	if len(pkgs) == 0 {
		return nil
	}
	prefix, err := privilegePrefix()
	if err != nil {
		return err
	}
	if pm.name == "apt-get" && !aptUpdated {
		args := append(append([]string{}, prefix...), "apt-get", "update")
		if err := run(args[0], args[1:]...); err != nil {
			return err
		}
		aptUpdated = true
	}
	args := append(append(append([]string{}, prefix...), pm.install...), pkgs...)
	return run(args[0], args[1:]...)
}

// privilegePrefix: root -> nada; sudo sin contraseña -> "sudo -n"; terminal
// interactiva -> "sudo" (pide la contraseña una vez); si no, error (MANUAL).
func privilegePrefix() ([]string, error) {
	if os.Geteuid() == 0 {
		return nil, nil
	}
	if _, err := exec.LookPath("sudo"); err != nil {
		return nil, fmt.Errorf("se necesita root y no hay sudo")
	}
	if exec.Command("sudo", "-n", "true").Run() == nil {
		return []string{"sudo", "-n"}, nil
	}
	if isTerminal() {
		return []string{"sudo"}, nil
	}
	return nil, fmt.Errorf("se necesita sudo con contraseña y no hay terminal interactiva")
}

// platformProjectSetup: si el kernel restringe los user namespaces sin
// privilegios (Ubuntu 23.10+ con AppArmor), Chromium necesita chrome-sandbox
// con setuid root; si no, Electron no arranca.
func platformProjectSetup() bool {
	if !userNamespacesRestricted() {
		return true
	}
	sandbox := filepath.Join(repoRoot, "electron", "node_modules", "electron", "dist", "chrome-sandbox")
	info, err := os.Stat(sandbox)
	if err != nil {
		fmt.Println("  no se encontro chrome-sandbox (¿fallo la descarga de Electron?):", sandbox)
		return false
	}
	if st, ok := info.Sys().(*syscall.Stat_t); ok && st.Uid == 0 && info.Mode()&os.ModeSetuid != 0 {
		fmt.Println("  chrome-sandbox ya configurado")
		return true
	}
	fmt.Println("  El kernel restringe los user namespaces: configurando chrome-sandbox (setuid root)")
	prefix, err := privilegePrefix()
	if err == nil {
		args := append(append([]string{}, prefix...), "chown", "root:root", sandbox)
		err = run(args[0], args[1:]...)
	}
	if err == nil {
		args := append(append([]string{}, prefix...), "chmod", "4755", sandbox)
		err = run(args[0], args[1:]...)
	}
	if err != nil {
		fmt.Printf("  no se pudo (%v). Ejecuta:\n      sudo chown root:root %s && sudo chmod 4755 %s\n", err, sandbox, sandbox)
		return false
	}
	return true
}

func userNamespacesRestricted() bool {
	if data, err := os.ReadFile("/proc/sys/kernel/apparmor_restrict_unprivileged_userns"); err == nil && strings.TrimSpace(string(data)) == "1" {
		return true
	}
	if data, err := os.ReadFile("/proc/sys/kernel/unprivileged_userns_clone"); err == nil && strings.TrimSpace(string(data)) == "0" {
		return true
	}
	return false
}
