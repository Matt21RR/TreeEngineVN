//go:build linux || darwin

package main

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// installNode instala Node <nodeMajor> sin root:
//   - con nvm: `nvm install <major>` (no cambia el default de nvm; el repo
//     trae .nvmrc para `nvm use`).
//   - sin nvm: binario oficial en ~/.local/share/treeengine-vn/node y PATH en
//     ~/.profile. Los paquetes de muchas distros traen versiones viejas
//     (Ubuntu 24.04: Node 18), insuficientes para Vite 8.
func installNode() error {
	if dir := nvmDir(); dir != "" {
		cmd := fmt.Sprintf(`export NVM_DIR=%q; . "$NVM_DIR/nvm.sh" && nvm install --no-progress %d`, dir, nodeMajor)
		if err := run("bash", "-c", cmd); err != nil {
			return err
		}
		if bin, _, ok := nvmNode(); ok {
			prependPath(bin)
		}
		return nil
	}
	version, err := latestNodeRelease(nodeMajor)
	if err != nil {
		return err
	}
	arch := map[string]string{"amd64": "x64", "arm64": "arm64"}[runtime.GOARCH]
	if arch == "" {
		return fmt.Errorf("arquitectura no soportada: %s", runtime.GOARCH)
	}
	name := fmt.Sprintf("node-%s-%s-%s", version, runtime.GOOS, arch)
	url := fmt.Sprintf("https://nodejs.org/dist/%s/%s.tar.gz", version, name)

	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dest := filepath.Join(home, ".local", "share", "treeengine-vn", "node")
	fmt.Printf("  descargando %s\n  -> %s\n", url, dest)
	if err := os.RemoveAll(dest); err != nil {
		return err
	}
	if err := downloadTarGz(url, dest); err != nil {
		return err
	}

	bin := filepath.Join(dest, "bin")
	prependPath(bin)
	return addToProfile(bin)
}

// nvmDir devuelve el directorio de nvm si esta instalado ($NVM_DIR o ~/.nvm).
func nvmDir() string {
	dir := os.Getenv("NVM_DIR")
	if dir == "" {
		if home, err := os.UserHomeDir(); err == nil {
			dir = filepath.Join(home, ".nvm")
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "nvm.sh")); err != nil {
		return ""
	}
	return dir
}

func nvmVersions() []string {
	entries, err := os.ReadDir(filepath.Join(nvmDir(), "versions", "node"))
	if err != nil {
		return nil
	}
	var out []string
	for _, e := range entries {
		if e.IsDir() && strings.HasPrefix(e.Name(), "v") {
			out = append(out, e.Name())
		}
	}
	return out
}

func nvmVersionsList() string {
	if v := nvmVersions(); len(v) > 0 {
		return strings.Join(v, ", ")
	}
	return "ninguno"
}

// nvmNode: la version mas nueva de la linea nodeMajor instalada con nvm
// (>= minNode), con la ruta de su bin/.
func nvmNode() (bin, version string, ok bool) {
	for _, v := range nvmVersions() {
		p := parseVersion(v)
		if p[0] != nodeMajor || !versionAtLeast(v, minNode) {
			continue
		}
		if version == "" || versionAtLeast(v, version) {
			version = v
		}
	}
	if version == "" {
		return "", "", false
	}
	return filepath.Join(nvmDir(), "versions", "node", version, "bin"), strings.TrimPrefix(version, "v"), true
}

// latestNodeRelease devuelve la version mas reciente de la linea major dada.
func latestNodeRelease(major int) (string, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Get("https://nodejs.org/dist/index.json")
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	var releases []struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&releases); err != nil {
		return "", err
	}
	for _, r := range releases { // ordenado de mas nuevo a mas viejo
		if parseVersion(r.Version)[0] == major {
			return r.Version, nil
		}
	}
	return "", fmt.Errorf("no se encontro Node %d en nodejs.org", major)
}

// downloadTarGz extrae un .tar.gz en dest quitando el primer directorio.
func downloadTarGz(url, dest string) error {
	resp, err := http.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("descarga fallida: %s", resp.Status)
	}
	gz, err := gzip.NewReader(resp.Body)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		parts := strings.SplitN(hdr.Name, "/", 2)
		if len(parts) < 2 || parts[1] == "" {
			continue
		}
		target := filepath.Join(dest, filepath.FromSlash(parts[1]))
		if !strings.HasPrefix(target, filepath.Clean(dest)+string(os.PathSeparator)) {
			return fmt.Errorf("ruta invalida en el archivo: %s", hdr.Name)
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
		case tar.TypeSymlink:
			os.MkdirAll(filepath.Dir(target), 0o755)
			if err := os.Symlink(hdr.Linkname, target); err != nil {
				return err
			}
		case tar.TypeReg:
			os.MkdirAll(filepath.Dir(target), 0o755)
			f, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(hdr.Mode)&0o777)
			if err != nil {
				return err
			}
			if _, err := io.Copy(f, tr); err != nil {
				f.Close()
				return err
			}
			f.Close()
		}
	}
}

const profileMarker = "# treeengine-vn (setup)"

// addToProfile agrega dir al PATH en ~/.profile (y ~/.zprofile en macOS),
// una sola vez.
func addToProfile(dir string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	files := []string{".profile"}
	if runtime.GOOS == "darwin" {
		files = append(files, ".zprofile")
	}
	line := fmt.Sprintf("export PATH=\"%s:$PATH\" %s\n", dir, profileMarker)
	for _, name := range files {
		path := filepath.Join(home, name)
		data, _ := os.ReadFile(path)
		if strings.Contains(string(data), dir) {
			continue
		}
		f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
		if err != nil {
			return err
		}
		_, err = f.WriteString(line)
		f.Close()
		if err != nil {
			return err
		}
		fmt.Printf("  agregado %s al PATH en ~/%s (abre una terminal nueva o ejecuta: source ~/%s)\n", dir, name, name)
	}
	return nil
}
