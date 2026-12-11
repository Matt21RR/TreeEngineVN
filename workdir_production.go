//go:build production

package main

import (
	"fmt"
	"os"
	"path/filepath"
)

// setupWorkDir fija el directorio de trabajo en la carpeta del ejecutable.
// Todo el backend usa rutas relativas (./game): sin esto, al lanzar el binario
// desde un acceso directo o un gestor de archivos (CWD = $HOME en Linux) no
// encontraria el juego. Solo en builds de produccion (`wails build` anade el
// tag "production"); en `wails dev` el CWD ya es la raiz del proyecto.
func setupWorkDir() {
	exe, err := os.Executable()
	if err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo obtener la ruta del ejecutable:", err)
		return
	}
	if real, err := filepath.EvalSymlinks(exe); err == nil {
		exe = real
	}
	if err := os.Chdir(filepath.Dir(exe)); err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo cambiar al directorio del ejecutable:", err)
	}
}
