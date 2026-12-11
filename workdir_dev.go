//go:build !production

package main

// setupWorkDir no hace nada fuera de produccion: en `wails dev` el CWD ya es
// la raiz del proyecto (donde esta ./game). Ver workdir_production.go.
func setupWorkDir() {}
