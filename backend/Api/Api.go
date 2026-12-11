// Package Api agrupa operaciones del backend que no dependen de Wails, para
// que las usen tanto el App de Wails (app.go) como el sidecar de Electron
// (cmd/sidecar).
package Api

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// FileExists indica si existe un archivo o directorio en path.
func FileExists(path string) bool {
	_, err := os.Stat(path)
	result := !os.IsNotExist(err)
	fmt.Println("Checking existence of:", path, "Exists:", result)
	return result
}

// OpenFileExplorer abre la carpeta en el gestor de archivos del SO. El
// frontend manda rutas con "/" (p.ej. "./game/x"): aqui se convierten al
// separador nativo y a ruta absoluta.
func OpenFileExplorer(path string) error {
	absPath, err := filepath.Abs(filepath.FromSlash(path))
	if err != nil {
		return err
	}
	fmt.Println("Opening file explorer at:", absPath)

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer", absPath)
	case "darwin":
		cmd = exec.Command("open", absPath)
	case "linux":
		if _, err := exec.LookPath("xdg-open"); err != nil {
			return fmt.Errorf("xdg-open not found: %w", err)
		}
		cmd = exec.Command("xdg-open", absPath)
	default:
		return fmt.Errorf("unsupported OS: %s", runtime.GOOS)
	}

	//*Sin Wait: explorer devuelve exit code 1 aunque abra bien.
	return cmd.Start()
}

// CopyFilesTo copia los archivos o carpetas de paths (rutas del SO, p. ej. las
// de un drag & drop) dentro de dir. Sobrescribe si ya existen y copia las
// carpetas de forma recursiva. Devuelve los nombres (base) de lo copiado; si
// algun elemento falla sigue con el resto y devuelve un error que los agrupa.
func CopyFilesTo(paths []string, dir string) ([]string, error) {
	dir = filepath.Clean(filepath.FromSlash(dir))
	if dir == "." {
		return nil, fmt.Errorf("don't upload on root")
	}
	info, err := os.Stat(dir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("%s is not a directory", dir)
	}

	copied := []string{}
	var errs []error
	for _, src := range paths {
		name := filepath.Base(src)
		dst := filepath.Join(dir, name)
		fmt.Println("Copying:", src, "->", dst)
		if err := copyPath(src, dst); err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", name, err))
			continue
		}
		copied = append(copied, name)
	}
	return copied, errors.Join(errs...)
}

// copyPath copia un archivo o una carpeta (recursiva) de src a dst.
func copyPath(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return copyFile(src, dst, info)
	}
	//*Soltar una carpeta sobre su carpeta padre: src == dst, nada que hacer.
	if dstInfo, err := os.Stat(dst); err == nil && os.SameFile(info, dstInfo) {
		return nil
	}
	//*No copiar una carpeta dentro de si misma (bucle infinito).
	absSrc, err1 := filepath.Abs(src)
	absDst, err2 := filepath.Abs(dst)
	if err1 == nil && err2 == nil {
		if rel, err := filepath.Rel(absSrc, absDst); err == nil && !strings.HasPrefix(rel, "..") {
			return fmt.Errorf("can't copy a folder into itself")
		}
	}
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0755)
		}
		fi, err := d.Info()
		if err != nil {
			return err
		}
		return copyFile(p, target, fi)
	})
}

// copyFile copia un archivo regular. Si src y dst son el mismo archivo no hace
// nada (abrir dst con os.Create lo truncaria antes de leerlo).
func copyFile(src, dst string, srcInfo os.FileInfo) error {
	if dstInfo, err := os.Stat(dst); err == nil && os.SameFile(srcInfo, dstInfo) {
		return nil
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}
