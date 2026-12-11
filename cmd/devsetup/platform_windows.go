package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// GUID del runtime Evergreen de WebView2 (Microsoft lo documenta para detectar
// la instalacion: clave EdgeUpdate\Clients\<GUID>, valor "pv").
const webView2Key = `Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`

func platformChecks() []*Check {
	return []*Check{
		{
			Name: "winget",
			Probe: func() (bool, string) {
				if _, err := exec.LookPath("winget"); err != nil {
					return false, "no encontrado (se usa para instalar el resto)"
				}
				return true, "disponible"
			},
			Manual: func() string {
				return "Instala \"App Installer\" desde Microsoft Store (incluye winget)"
			},
		},
		wailsCheck(),
		{
			Name: "WebView2 Runtime",
			Probe: func() (bool, string) {
				if v := webView2Version(); v != "" {
					return true, v
				}
				return false, "no encontrado"
			},
			Install: func() error { return wingetInstall("Microsoft.EdgeWebView2Runtime") },
			Manual: func() string {
				return "https://developer.microsoft.com/microsoft-edge/webview2/ (Evergreen Bootstrapper)"
			},
		},
	}
}

func webView2Version() string {
	keys := []string{
		`HKLM\SOFTWARE\WOW6432Node\` + webView2Key,
		`HKLM\SOFTWARE\` + webView2Key,
		`HKCU\Software\` + webView2Key,
	}
	for _, key := range keys {
		out, err := output("reg", "query", key, "/v", "pv")
		if err != nil {
			continue
		}
		for _, line := range strings.Split(out, "\n") {
			fields := strings.Fields(line)
			if len(fields) == 3 && fields[0] == "pv" && fields[2] != "0.0.0.0" {
				return fields[2]
			}
		}
	}
	return ""
}

func wingetInstall(id string) error {
	if _, err := exec.LookPath("winget"); err != nil {
		return fmt.Errorf("winget no disponible")
	}
	return run("winget", "install", "-e", "--id", id, "--silent",
		"--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity")
}

func installNode() error {
	//*Linea 22 fija (la probada con Vite 8): "OpenJS.NodeJS.LTS" ya apunta a
	//versiones mas nuevas.
	if err := wingetInstall("OpenJS.NodeJS." + strconv.Itoa(nodeMajor)); err != nil {
		return err
	}
	//*winget no refresca el PATH de este proceso: se agrega la ruta por defecto.
	for _, dir := range []string{
		filepath.Join(os.Getenv("ProgramFiles"), "nodejs"),
		filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "nodejs"),
	} {
		if _, err := os.Stat(filepath.Join(dir, "node.exe")); err == nil {
			prependPath(dir)
			break
		}
	}
	return nil
}

func platformProjectSetup() bool { return true }

// nvm (Linux/macOS) no aplica en Windows; nvm-windows cambia el PATH global y
// se respeta tal cual (se usa el node del PATH).
func nvmDir() string                          { return "" }
func nvmNode() (bin, version string, ok bool) { return "", "", false }
func nvmVersionsList() string                 { return "" }
